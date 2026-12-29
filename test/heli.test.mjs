import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import * as THREE from "three";
import { RigidBody, CuboidCollider } from "@pinkaphant/react-three-rapier";
import {
  EcctrlVehicle,
  ThrustPropeller,
  classifyHeliRotor,
} from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

const FLOOR_POS = [0, -0.5, 0];
const HELI_SPAWN = [0, 1.0, 0];
const MAIN_ROTOR_POS = [0, 1.35, 0];
const TAIL_ROTOR_POS = [0, 0.45, -3.6];
const TAIL_ROTOR_ROT = [0, 0, -Math.PI / 2];

function makeHeliTree(ref, { tailEnabled = true, gravity = [0, -9.81, 0], spawn = HELI_SPAWN } = {}) {
  return physics(
    [
      createElement(TimeControl, { paused: false, timeScale: 1 }),
      createElement(
        RigidBody,
        { type: "fixed" },
        createElement(CuboidCollider, { args: [500, 0.5, 500], position: FLOOR_POS, friction: 0.8 }),
      ),
      createElement(
        EcctrlVehicle,
        {
          ref,
          position: spawn,
          canSleep: true,
          heliConfig: { maxHorizSpeed: 26, maxVertSpeed: 10 },
        },
        createElement(CuboidCollider, { args: [0.75, 0.6, 1.6], density: 100 }),
        createElement(ThrustPropeller, {
          name: "main_rotor",
          position: MAIN_ROTOR_POS,
          maxThrust: 18000,
          torqueRatio: 0.22,
          debug: false,
          showPropellerModel: false,
        }),
        createElement(ThrustPropeller, {
          name: "tail_rotor",
          enable: tailEnabled,
          position: TAIL_ROTOR_POS,
          rotation: TAIL_ROTOR_ROT,
          maxThrust: 3200,
          torqueRatio: 0,
          debug: false,
          showPropellerModel: false,
        }),
      ),
    ],
    { gravity },
  );
}

test("heli pure math: rotor role classification", () => {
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
});

test("heli mixer: single-main-rotor + tail-rotor climbs, cancels yaw & side-drift in hover, and flies forward on cyclic", async () => {
  const ref = createRef();
  const scene = await mount(makeHeliTree(ref, { tailEnabled: true }));
  const h = ref.current;

  await scene.advance(30);
  h.setMovement({ throttleUp: true });
  await scene.advance(120);
  const climbY = h.body.translation().y;
  assert.ok(climbY > 6, `helicopter climbed off ground (y=${climbY.toFixed(2)})`);
  assert.ok(h.heliState.tailThrottle > 0.05, "tail rotor actively applies anti-torque");

  h.setMovement({ throttleUp: false });
  await scene.advance(150);
  const hoverPos = h.body.translation();
  const hoverVel = h.body.linvel();
  const hoverAng = h.body.angvel();
  assert.ok(hoverPos.y > 7, `holds altitude in hands-off hover (y=${hoverPos.y.toFixed(2)})`);
  assert.ok(Math.abs(hoverVel.y) < 0.6, `vertical velocity settles near 0 (vy=${hoverVel.y.toFixed(3)})`);
  assert.ok(Math.abs(hoverAng.y) < 0.08, `tail rotor cancels main-rotor shaft torque (yawRate=${hoverAng.y.toFixed(4)})`);
  assert.ok(Math.abs(hoverVel.x) < 0.5, `cyclic trim cancels tail-rotor side drift (vx=${hoverVel.x.toFixed(3)})`);

  h.setMovement({ pitchForward: true });
  await scene.advance(120);
  assert.ok(h.body.linvel().z > 5, `cyclic pitch drives forward flight (vz=${h.body.linvel().z.toFixed(2)})`);
  assert.ok(h.body.translation().y > 5, `bank/pitch compensation preserves altitude (y=${h.body.translation().y.toFixed(2)})`);

  await scene.unmount();
});

test("heli mixer: weak and zero gravity hold zero collective without an uncommanded 5% floor climb", async () => {
  const ref = createRef();
  const scene = await mount(makeHeliTree(ref, { tailEnabled: true, gravity: [0, 0, 0], spawn: [0, 5, 0] }));
  const h = ref.current;

  h.setMovement({ pitchForward: true });
  await scene.advance(30);
  assert.equal(h.heliState.airborne, true, "helicopter enters flight in zero gravity");
  assert.ok(h.heliState.collective < 1e-4, `zero-G collective stays at 0 instead of clamping to a 5% floor (got ${h.heliState.collective})`);
  assert.ok(Math.abs(h.body.linvel().y) < 0.01, `zero-G helicopter does not climb on a minimum collective floor`);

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

  await scene.update(makeHeliTree(ref, { tailEnabled: false }));
  await scene.advance(90);
  const yawRateAfter = Math.abs(h.body.angvel().y);
  assert.ok(yawRateAfter > 0.9, `disabling tail_rotor mid-flight spins fuselage (|angvel.y|=${yawRateAfter.toFixed(2)} rad/s)`);

  await scene.unmount();
});
