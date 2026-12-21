import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import * as THREE from "three";
import { RigidBody, CuboidCollider } from "@react-three/rapier";
import {
  EcctrlVehicle,
  ShapeCastWheel,
  ThrustPropeller,
  classifyHeliRotor,
  evaluateWingLiftCoef,
  DEFAULT_FLIGHT_CONFIG,
} from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

function makeHeliTree(ref, { tailEnabled = true } = {}) {
  // ~960 kg scout helicopter: main rotor (+Y lift, shaft reaction torque) + lateral tail rotor at z = -3.6 m
  return physics(
    [
      createElement(TimeControl, { paused: false, timeScale: 1 }),
      createElement(
        RigidBody,
        { type: "fixed" },
        createElement(CuboidCollider, { args: [500, 0.5, 500], position: [0, -0.5, 0], friction: 0.8 }),
      ),
      createElement(
        EcctrlVehicle,
        {
          ref,
          position: [0, 1.0, 0],
          canSleep: true,
          heliConfig: { maxHorizSpeed: 26, maxVertSpeed: 10 },
        },
        createElement(CuboidCollider, { args: [0.75, 0.6, 1.6], position: [0, 0, 0], density: 100 }),
        createElement(ThrustPropeller, {
          name: "main_rotor",
          position: [0, 1.35, 0],
          maxThrust: 18000,
          torqueRatio: 0.22,
          debug: false,
          showPropellerModel: false,
        }),
        createElement(ThrustPropeller, {
          name: "tail_rotor",
          enable: tailEnabled,
          position: [0, 0.45, -3.6],
          // Local +Y rotated -90 deg around Z -> points along +X (sideways tail thrust)
          rotation: [0, 0, -Math.PI / 2],
          maxThrust: 3200,
          torqueRatio: 0,
          debug: false,
          showPropellerModel: false,
        }),
      ),
    ],
    { gravity: [0, -9.81, 0] },
  );
}

function makePlaneTree(ref) {
  const gearWheel = (extra, position) =>
    createElement(ShapeCastWheel, {
      rayShapeR: 0.32,
      rayShapeH: 0.1,
      rayLength: 0.35,
      springK: 22000,
      dampingC: 2600,
      rollingResistanceCoef: 0.004,
      tireGripFactor: 1.2,
      showWheelModel: false,
      debug: false,
      ...extra,
      position,
    });

  // ~690 kg STOL prop plane with nose propeller pointing +Z (local +Y rotated +90 deg around X)
  return physics(
    [
      createElement(TimeControl, { paused: false, timeScale: 1 }),
      createElement(
        RigidBody,
        { type: "fixed" },
        createElement(CuboidCollider, { args: [2000, 0.5, 2000], position: [0, -0.5, 0], friction: 0.6 }),
      ),
      createElement(
        EcctrlVehicle,
        {
          ref,
          position: [0, 1.1, 0],
          canSleep: true,
          flightConfig: {
            wingArea: 15.5,
            wingSpan: 10.4,
            liftZeroAoA: 0.34,
            liftSlope: 5.2,
            parasiticDragCoef: 0.03,
            aeroCenterOffset: [0, 0.06, -0.05],
          },
        },
        createElement(CuboidCollider, { args: [0.6, 0.45, 1.6], position: [0, 0, 0], density: 200 }),
        gearWheel({ steerWheel: true, brakeWheel: true }, [0, -0.25, 1.35]),
        gearWheel({ brakeWheel: true }, [0.85, -0.25, -0.18]),
        gearWheel({ brakeWheel: true }, [-0.85, -0.25, -0.18]),
        createElement(ThrustPropeller, {
          name: "nose_prop",
          position: [0, 0, 1.85],
          rotation: [Math.PI / 2, 0, 0],
          maxThrust: 5200,
          torqueRatio: 0.015,
          debug: false,
          showPropellerModel: false,
        }),
      ),
    ],
    { gravity: [0, -9.81, 0] },
  );
}

test("heli & flight pure math: rotor role classification and continuous post-stall wing lift", () => {
  const com = new THREE.Vector3(0, 0, 0);
  assert.equal(
    classifyHeliRotor({
      id: "1",
      name: "rotor_a",
      thrustDir: new THREE.Vector3(0, 1, 0),
      thrustPos: new THREE.Vector3(0, 1.2, 0),
      torqueDir: new THREE.Vector3(0, 1, 0),
      torqueRatio: 0.2,
    }, com),
    "main",
  );
  assert.equal(
    classifyHeliRotor({
      id: "2",
      name: "rotor_b",
      thrustDir: new THREE.Vector3(1, 0, 0),
      thrustPos: new THREE.Vector3(0, 0.4, -3.4),
      torqueDir: new THREE.Vector3(1, 0, 0),
      torqueRatio: 0,
    }, com),
    "tail",
  );

  const clZero = evaluateWingLiftCoef(0, DEFAULT_FLIGHT_CONFIG);
  const clPreStall = evaluateWingLiftCoef(0.22, DEFAULT_FLIGHT_CONFIG);
  const clPostStall = evaluateWingLiftCoef(0.65, DEFAULT_FLIGHT_CONFIG);
  assert.ok(clZero > 0.2, "cambered wing produces positive lift at 0 deg AoA");
  assert.ok(clPreStall > clZero, "lift increases linearly up to stall angle");
  assert.ok(clPostStall < clPreStall && clPostStall > 0, "lift rolls off smoothly past stall without sign flip at 37 deg");
});

test("heli mixer: single-main-rotor + tail-rotor climbs, cancels yaw & side-drift in hover, and flies forward on cyclic", async () => {
  const ref = createRef();
  const scene = await mount(makeHeliTree(ref, { tailEnabled: true }));
  const h = ref.current;

  await scene.advance(30);
  // Collective climb
  h.setMovement({ throttleUp: true });
  await scene.advance(120);
  const climbY = h.body.translation().y;
  assert.ok(climbY > 6, `helicopter climbed off ground (y=${climbY.toFixed(2)})`);
  assert.ok(h.heliState.tailThrottle > 0.05, "tail rotor actively applies anti-torque");

  // Hands-off hover: should hold altitude, cancel shaft yaw, and cancel tail translating tendency
  h.setMovement({ throttleUp: false });
  await scene.advance(150);
  const hoverPos = h.body.translation();
  const hoverVel = h.body.linvel();
  const hoverAng = h.body.angvel();
  assert.ok(hoverPos.y > 7, `holds altitude in hands-off hover (y=${hoverPos.y.toFixed(2)})`);
  assert.ok(Math.abs(hoverVel.y) < 0.6, `vertical velocity settles near 0 (vy=${hoverVel.y.toFixed(3)})`);
  assert.ok(Math.abs(hoverAng.y) < 0.08, `tail rotor cancels main-rotor shaft torque (yawRate=${hoverAng.y.toFixed(4)})`);
  assert.ok(Math.abs(hoverVel.x) < 0.5, `cyclic trim cancels tail-rotor side drift (vx=${hoverVel.x.toFixed(3)})`);

  // Cyclic forward pitch -> accelerates forward (+Z) without losing hover lift
  h.setMovement({ pitchForward: true });
  await scene.advance(120);
  assert.ok(h.body.linvel().z > 5, `cyclic pitch drives forward flight (vz=${h.body.linvel().z.toFixed(2)})`);
  assert.ok(h.body.translation().y > 5, `bank/pitch 1/cos(tilt) compensation preserves altitude (y=${h.body.translation().y.toFixed(2)})`);

  await scene.unmount();
});

test("heli mixer: disabling tail_rotor leaves main-rotor shaft torque uncompensated and spins the fuselage", async () => {
  const ref = createRef();
  const scene = await mount(makeHeliTree(ref, { tailEnabled: false }));
  const h = ref.current;

  await scene.advance(20);
  h.setMovement({ throttleUp: true });
  await scene.advance(120);
  const yawRate = Math.abs(h.body.angvel().y);
  assert.ok(yawRate > 1.2, `tail-rotor failure causes realistic uncompensated yaw spin (|angvel.y|=${yawRate.toFixed(2)} rad/s)`);

  await scene.unmount();
});

test("heli mixer: dynamically toggling tail_rotor enable from true -> false mid-flight immediately cuts anti-torque", async () => {
  const ref = createRef();
  const scene = await mount(makeHeliTree(ref, { tailEnabled: true }));
  const h = ref.current;

  await scene.advance(20);
  h.setMovement({ throttleUp: true });
  await scene.advance(90);
  assert.ok(Math.abs(h.body.angvel().y) < 0.15, `tail rotor holds yaw steady while enabled (yawRate=${h.body.angvel().y.toFixed(3)})`);

  scene.update(makeHeliTree(ref, { tailEnabled: false }));
  await scene.advance(90);
  const yawRateAfter = Math.abs(h.body.angvel().y);
  assert.ok(yawRateAfter > 0.9, `disabling tail_rotor mid-flight spins fuselage (|angvel.y|=${yawRateAfter.toFixed(2)} rad/s)`);

  await scene.unmount();
});

test("flight mixer: wheeled fixed-wing prop plane accelerates down runway, lifts off on wing aerodynamics, climbs, banks, and glides", async () => {
  const ref = createRef();
  const scene = await mount(makePlaneTree(ref));
  const h = ref.current;

  await scene.advance(30);
  const runwayY = h.body.translation().y;

  // Full forward throttle takeoff roll to V_R, then elevator rotation into climb
  h.setMovement({ throttle: 1 });
  await scene.advance(160);
  h.setMovement({ throttle: 1, joystickR: { x: 0, y: -0.6 } });
  await scene.advance(110);

  const airPos = h.body.translation();
  const airVel = h.body.linvel();
  assert.ok(airVel.z > 18, `nose propeller accelerates aircraft forward without quadcopter hover bug (vz=${airVel.z.toFixed(2)})`);
  assert.ok(h.flightState.liftForceN > 4000, `3D wing generates real aerodynamic lift (${h.flightState.liftForceN.toFixed(0)} N)`);
  assert.ok(airPos.y > runwayY + 2.5, `aircraft lifted off runway into flight (y=${airPos.y.toFixed(2)} vs runway ${runwayY.toFixed(2)})`);

  // Aileron right bank (measured around aircraft body +Z roll axis) + engine-off glide stability
  h.setMovement({ throttle: 0, joystickR: { x: 0, y: 0 }, rollRight: true });
  await scene.advance(35);
  const localRollRate = new THREE.Vector3().copy(h.body.angvel()).dot(h.bodyZAxis);
  assert.ok(localRollRate > 0.5, `aileron command banks aircraft right around body roll axis (localRollRate=${localRollRate.toFixed(2)})`);

  h.setMovement({ throttle: 0, rollRight: false });
  await scene.advance(90);
  const glideVel = h.body.linvel();
  assert.ok(Number.isFinite(glideVel.x) && Number.isFinite(glideVel.y) && Number.isFinite(glideVel.z), "engine-off glide stays numerically finite");
  assert.ok(glideVel.z > 10, `aircraft maintains forward glide airspeed (vz=${glideVel.z.toFixed(2)})`);

  await scene.unmount();
});
