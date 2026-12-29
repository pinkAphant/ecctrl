import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import * as THREE from "three";
import { RigidBody, CuboidCollider } from "@pinkaphant/react-three-rapier";
import {
  EcctrlVehicle,
  ShapeCastWheel,
  ThrustPropeller,
  evaluateWingLiftCoef,
  DEFAULT_FLIGHT_CONFIG,
} from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

const RUNWAY_POS = [0, -0.5, 0];
const PLANE_SPAWN = [0, 1.1, 0];
const NOSE_WHEEL_POS = [0, -0.25, 1.35];
const LEFT_WHEEL_POS = [0.85, -0.25, -0.18];
const RIGHT_WHEEL_POS = [-0.85, -0.25, -0.18];
const NOSE_PROP_POS = [0, 0, 1.85];
const NOSE_PROP_ROT = [Math.PI / 2, 0, 0];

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

  return physics(
    [
      createElement(TimeControl, { paused: false, timeScale: 1 }),
      createElement(
        RigidBody,
        { type: "fixed" },
        createElement(CuboidCollider, { args: [2000, 0.5, 2000], position: RUNWAY_POS, friction: 0.6 }),
      ),
      createElement(
        EcctrlVehicle,
        {
          ref,
          position: PLANE_SPAWN,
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
        createElement(CuboidCollider, { args: [0.6, 0.45, 1.6], density: 200 }),
        gearWheel({ steerWheel: true, brakeWheel: true }, NOSE_WHEEL_POS),
        gearWheel({ brakeWheel: true }, LEFT_WHEEL_POS),
        gearWheel({ brakeWheel: true }, RIGHT_WHEEL_POS),
        createElement(ThrustPropeller, {
          name: "nose_prop",
          position: NOSE_PROP_POS,
          rotation: NOSE_PROP_ROT,
          maxThrust: 5200,
          torqueRatio: 0.015,
          showPropellerModel: false,
        }),
      ),
    ],
    { gravity: [0, -9.81, 0] },
  );
}

test("flight pure math: continuous post-stall wing lift curve", () => {
  const clZero = evaluateWingLiftCoef(0, DEFAULT_FLIGHT_CONFIG);
  const clPreStall = evaluateWingLiftCoef(0.22, DEFAULT_FLIGHT_CONFIG);
  const clPostStall = evaluateWingLiftCoef(0.65, DEFAULT_FLIGHT_CONFIG);
  assert.ok(clZero > 0.2, "cambered wing produces positive lift at 0 deg AoA");
  assert.ok(clPreStall > clZero, "lift increases linearly up to stall angle");
  assert.ok(clPostStall < clPreStall && clPostStall > 0, "lift rolls off smoothly past stall without sign flip at 37 deg");
});

test("flight mixer: slew throttle holds when centered, plane accelerates down runway, lifts off, banks, and glides", async () => {
  const ref = createRef();
  const scene = await mount(makePlaneTree(ref));
  const h = ref.current;

  await scene.advance(30);
  const runwayY = h.body.translation().y;

  // Slew throttle up to 1.0 using throttleUp, then release stick/button and verify retained throttle
  h.setMovement({ throttleUp: true });
  await scene.advance(90);
  assert.equal(h.flightState.throttle, 1, "engine throttle slews to full");
  h.setMovement({ throttleUp: false });
  await scene.advance(110);
  assert.equal(h.flightState.throttle, 1, "centering throttle input retains current engine throttle");

  // Elevator nose-up rotation into climb
  h.setMovement({ joystickR: { x: 0, y: -0.6 } });
  await scene.advance(110);

  const airPos = h.body.translation();
  const airVel = h.body.linvel();
  assert.ok(airVel.z > 18, `nose propeller accelerates aircraft forward (vz=${airVel.z.toFixed(2)})`);
  assert.ok(h.flightState.liftForceN > 4000, `3D wing generates aerodynamic lift (${h.flightState.liftForceN.toFixed(0)} N)`);
  assert.ok(airPos.y > runwayY + 2.5, `aircraft lifted off runway into flight (y=${airPos.y.toFixed(2)} vs runway ${runwayY.toFixed(2)})`);

  // Cut throttle via throttleDown + brake rapid cut, bank right on ailerons
  h.setMovement({ throttleDown: true, brake: true, joystickR: { x: 0, y: 0 }, rollRight: true });
  await scene.advance(35);
  assert.equal(h.flightState.throttle, 0, "throttleDown + brake rapidly cuts engine throttle to 0");
  const localRollRate = new THREE.Vector3().copy(h.body.angvel()).dot(h.bodyZAxis);
  assert.ok(localRollRate > 0.5, `aileron command banks aircraft right around body roll axis (localRollRate=${localRollRate.toFixed(2)})`);

  h.setMovement({ throttleDown: false, brake: false, rollRight: false });
  await scene.advance(90);
  const glideVel = h.body.linvel();
  assert.ok(Number.isFinite(glideVel.x) && Number.isFinite(glideVel.y) && Number.isFinite(glideVel.z), "engine-off glide stays numerically finite");
  assert.ok(glideVel.z > 10, `aircraft maintains forward glide airspeed (vz=${glideVel.z.toFixed(2)})`);

  await scene.unmount();
});

test("flight taxi: yawLeft and yawRight steer fixed-wing landing gear and turn the rolling aircraft during ground taxi", async () => {
  const ref = createRef();
  const scene = await mount(makePlaneTree(ref));
  const h = ref.current;
  await scene.advance(20);

  const noseProp = [...h.propellersInfo.values()][0].current;
  assert.equal(noseProp.debug, false, "ThrustPropeller defaults to debug = false");

  const getSteerWheel = () => [...h.wheelsInfo.values()].find((w) => w.current.steerWheel).current;

  h.setMovement({ yawLeft: true });
  await scene.advance(15);
  assert.ok(getSteerWheel().steerAngle > 0.1, `yawLeft turns nosewheel left (steerAngle=${getSteerWheel().steerAngle})`);

  // Apply low taxi throttle and hold yawRight so nosewheel tire lateral friction turns the aircraft right on the runway
  h.setMovement({ yawLeft: false, throttleUp: true });
  await scene.advance(20);
  h.setMovement({ throttleUp: false, yawRight: true });
  const startHeading = h.bodyZAxis.clone();
  const startX = h.body.translation().x;
  await scene.advance(75);
  assert.ok(getSteerWheel().steerAngle < -0.1, `yawRight turns nosewheel right (steerAngle=${getSteerWheel().steerAngle})`);
  assert.ok(h.body.translation().y < 2.0, `aircraft stays on runway during ground taxi (y=${h.body.translation().y.toFixed(2)})`);
  assert.ok(
    h.bodyZAxis.angleTo(startHeading) > 0.12 && h.body.translation().x < startX - 0.15,
    `nosewheel taxi steering turns rolling Rapier aircraft right across runway (dx=${(h.body.translation().x - startX).toFixed(3)}, dYaw=${h.bodyZAxis.angleTo(startHeading).toFixed(3)} rad)`,
  );

  await scene.unmount();
});
