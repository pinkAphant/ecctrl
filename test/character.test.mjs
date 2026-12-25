import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import { Ecctrl } from "../dist/index.js";
import { EcctrlVehicle, ShapeCastWheel } from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";
import { RigidBody, CuboidCollider } from "@react-three/rapier";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

test("character: resetMovement clears input and stops a moving character on real Rapier", async () => {
  const ref = createRef();
  const scene = await mount(
    physics(
      [
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [50, 0.5, 50] }),
        ),
        createElement(Ecctrl, { ref }),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );
  await scene.advance(90);
  const handle = ref.current;
  assert.ok(handle, "Ecctrl exposes its handle");
  assert.equal(typeof handle.resetMovement, "function", "resetMovement is on the handle");
  assert.equal(handle.isOnGround, true);

  handle.setMovement({ forward: true, run: true, joystick: { x: 0.5, y: 0.5 } });
  assert.equal(handle.input.forward, true);
  assert.equal(handle.input.run, true);
  assert.equal(handle.input.joystick.x, 0.5);
  const start = handle.currPos.clone();
  await scene.advance(90);
  assert.ok(handle.currPos.distanceTo(start) > 1, "the character runs under real Rapier");
  assert.ok(handle.currLinVel.length() > 1, "and carries speed");

  handle.resetMovement();
  assert.deepEqual(
    {
      forward: handle.input.forward,
      backward: handle.input.backward,
      leftward: handle.input.leftward,
      rightward: handle.input.rightward,
      joystickX: handle.input.joystick.x,
      joystickY: handle.input.joystick.y,
      run: handle.input.run,
      jump: handle.input.jump,
    },
    {
      forward: false,
      backward: false,
      leftward: false,
      rightward: false,
      joystickX: 0,
      joystickY: 0,
      run: false,
      jump: false,
    },
  );
  await scene.advance(90);
  assert.ok(handle.currLinVel.length() < 0.2, "the character comes to rest after resetMovement");
  await scene.unmount();
});

test("character: standing on a dynamic platform pushes it downward instead of pulling it upward", async () => {
  const charRef = createRef();
  const raftRef = createRef();
  const scene = await mount(
    physics(
      [
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { ref: raftRef, type: "dynamic", colliders: false, position: [0, 0, 0], gravityScale: 0, linearDamping: 2 },
          createElement(CuboidCollider, { args: [3, 0.25, 3], density: 0.2 }),
        ),
        createElement(Ecctrl, { ref: charRef, position: [0, 2, 0] }),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );
  await scene.advance(90);
  assert.ok(raftRef.current.translation().y < -0.05, "character weight pushes zero-G dynamic platform downward");
  await scene.unmount();
});

test("vehicle: resetMovement synchronously clears vehicle input and wheel demands", async () => {
  const ref = createRef();
  const scene = await mount(
    physics(
      [
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [50, 0.5, 50] }),
        ),
        createElement(
          EcctrlVehicle,
          { ref, position: [0, 1.5, 0] },
          createElement(CuboidCollider, { args: [1, 0.4, 2] }),
          createElement(ShapeCastWheel, { position: [0.9, 0, 1.5], driveWheel: true, steerWheel: true, brakeWheel: true, showWheelModel: false, debug: false }),
          createElement(ShapeCastWheel, { position: [-0.9, 0, 1.5], driveWheel: true, steerWheel: true, brakeWheel: true, showWheelModel: false, debug: false }),
          createElement(ShapeCastWheel, { position: [0.9, 0, -1.5], driveWheel: true, brakeWheel: true, showWheelModel: false, debug: false }),
          createElement(ShapeCastWheel, { position: [-0.9, 0, -1.5], driveWheel: true, brakeWheel: true, showWheelModel: false, debug: false }),
        ),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );
  await scene.advance(30);
  const handle = ref.current;
  handle.setMovement({ forward: true, boost: true, steerLeft: true, joystickL: { x: -0.6, y: 0.8 }, joystickR: { x: 0.3, y: -0.4 } });
  await scene.advance(10);
  assert.equal(handle.input.forward, true);
  assert.equal(handle.input.boost, true);
  handle.resetMovement();
  assert.equal(handle.input.forward, false);
  assert.equal(handle.input.boost, false);
  assert.equal(handle.input.steerLeft, false);
  assert.equal(handle.input.joystickL.x, 0);
  assert.equal(handle.input.joystickL.y, 0);
  assert.equal(handle.input.joystickR.x, 0);
  assert.equal(handle.input.joystickR.y, 0);
  await scene.unmount();
});
