import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import { CuboidCollider } from "@react-three/rapier";
import { EcctrlVehicle, ThrustPropeller, DEFAULT_WATER_CONFIG, waterThrottle, submersionGate } from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

const close = (actual, expected, eps, msg) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${msg}: expected ${expected} +/- ${eps}, got ${actual}`);

function waterTree(vehicleRef, { waterConfig = {}, propellerProps = {}, paused = false, timeScale = 1, gravity = [0, 0, 0] } = {}) {
  return physics([
    createElement(TimeControl, { paused, timeScale }),
    createElement(
      EcctrlVehicle,
      { ref: vehicleRef, waterConfig, canSleep: true },
      createElement(CuboidCollider, { args: [1, 0.5, 2] }),
      createElement(ThrustPropeller, {
        position: [0, 0, -2],
        rotation: [Math.PI / 2, 0, 0],
        maxThrust: 4000,
        debug: false,
        ...propellerProps,
      }),
    ),
  ], { gravity });
}

test("water: pure helpers agree with the documented submersion curve", () => {
  assert.equal(DEFAULT_WATER_CONFIG.airThrustScale, 0);
  assert.equal(submersionGate(0), 0);
  assert.equal(submersionGate(0.02), 0);
  assert.equal(submersionGate(0.25), 1);
  assert.equal(submersionGate(1), 1);
  assert.equal(waterThrottle({ forward: true }, 0), 0, "dry screw produces no thrust");
  close(waterThrottle({ forward: true }, 1), 1, 1e-12, "submerged full forward");
  close(waterThrottle({ backward: true }, 1), -0.3, 1e-12, "reverse scale");
  close(waterThrottle({ joystickL: { x: 0, y: 0.5 } }, 1), 0.5, 1e-12, "analog joystickL.y throttle");
});

test("water: a submerged propeller accelerates the real Rapier body along its thrust axis; a dry one does not", async () => {
  const ref = createRef();
  const scene = await mount(waterTree(ref));
  const handle = ref.current;
  assert.ok(handle, "EcctrlVehicle exposes its handle");
  assert.equal(handle.propellersInfo.size, 1, "ThrustPropeller registered on the vehicle");

  handle.setMovement({ forward: true });
  handle.setWaterState({ submergedFraction: 0, nozzleSubmerged: 0 });
  await scene.advance(5);
  const dry = handle.body.linvel();
  close(dry.z, 0, 1e-6, "dry thrust leaves velocity at zero");

  handle.setWaterState({ submergedFraction: 1, nozzleSubmerged: 1 });
  await scene.advance(5);
  const wet = handle.body.linvel();
  assert.ok(wet.z > 0.5, `submerged thrust moves the body +Z (got ${wet.z})`);
  assert.ok(Math.abs(wet.y) < 1e-6, "thrust stays on the propeller axis");
  await scene.unmount();
});

test("water: boostMultiplier scales propeller impulse only while boost is held", async () => {
  async function run(movement, boostMultiplier) {
    const ref = createRef();
    const scene = await mount(waterTree(ref, { propellerProps: { boostMultiplier } }));
    const handle = ref.current;
    handle.setWaterState({ submergedFraction: 1, nozzleSubmerged: 1 });
    handle.setMovement(movement);
    await scene.advance(2);
    const velocity = handle.body.linvel().z;
    await scene.unmount();
    return velocity;
  }
  const base = await run({ joystickL: { x: 0, y: 0.5 } }, 1);
  const boosted = await run({ joystickL: { x: 0, y: 0.5 }, boost: true }, 2);
  assert.ok(base > 0, "baseline thrust");
  close(boosted, base * 2, 1e-5, "boost doubles the impulse");
});

test("water: brake drag and helm steering act on the real Rapier body when submerged", async () => {
  const ref = createRef();
  const scene = await mount(waterTree(ref));
  const handle = ref.current;
  handle.setWaterState({ submergedFraction: 1, nozzleSubmerged: 1 });
  handle.body.setLinvel({ x: 0, y: 0, z: 4 }, true);
  handle.setMovement({ brake: true });
  await scene.advance(10);
  assert.ok(handle.body.linvel().z < 4, "water brake slows forward speed");
  assert.ok(handle.body.linvel().z > 0, "brake drag is gradual, not a full stop");

  handle.setMovement({ brake: false, steerLeft: true });
  handle.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  await scene.advance(5);
  assert.ok(Math.abs(handle.body.angvel().y) > 1e-4, "helm steering applies yaw torque");
  await scene.unmount();
});

test("water: idle submerged boat stays asleep until throttle or steering input", async () => {
  const ref = createRef();
  const scene = await mount(waterTree(ref));
  const handle = ref.current;
  handle.setWaterState({ submergedFraction: 0.6, nozzleSubmerged: 1 });
  await scene.advance(10);
  handle.body.sleep();
  await scene.advance(30);
  assert.equal(handle.body.isSleeping(), true, "idle submerged boat remains asleep");

  handle.setMovement({ brake: true });
  await scene.advance(10);
  assert.equal(handle.body.isSleeping(), true, "holding water brake on a sleeping boat does not wake it");

  handle.setMovement({ brake: false, forward: true });
  await scene.advance(1);
  assert.equal(handle.body.isSleeping(), false, "throttle input wakes the sleeping boat");
  await scene.unmount();
});

test("water: disabled propeller produces zero thrust", async () => {
  const ref = createRef();
  const scene = await mount(waterTree(ref, { propellerProps: { enable: false } }));
  const handle = ref.current;
  handle.setWaterState({ submergedFraction: 1, nozzleSubmerged: 1 });
  handle.setMovement({ forward: true });
  await scene.advance(6);
  close(handle.body.linvel().z, 0, 1e-6, "disabled propeller stays silent");
  await scene.unmount();
});

test("drone mode still hovers when waterConfig is absent (real Rapier, no water state)", async () => {
  const ref = createRef();
  const scene = await mount(physics([
    createElement(TimeControl, { paused: false, timeScale: 1 }),
    createElement(
      EcctrlVehicle,
      { ref },
      createElement(CuboidCollider, { args: [0.5, 0.2, 0.5] }),
      createElement(ThrustPropeller, { maxThrust: 500, debug: false }),
      createElement(ThrustPropeller, { maxThrust: 500, debug: false, invertTorque: true }),
    ),
  ], { gravity: [0, -9.81, 0] }));
  const handle = ref.current;
  assert.equal(handle.propellersInfo.size, 2);
  const startY = handle.body.translation().y;
  await scene.advance(90);
  const endY = handle.body.translation().y;
  close(endY, startY, 0.05, "hovering drone holds altitude");
  await scene.unmount();
});
