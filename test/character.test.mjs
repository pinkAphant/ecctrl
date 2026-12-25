import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import { useThree } from "@react-three/fiber";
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

test("character: proportional 0..1 analog locomotion, localMoveDir strafe/backpedal axes, and complete resetMovement (toggle run + jump + magnitude)", async () => {
  async function measureSteadyWalkSpeed(stickY) {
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
          createElement(Ecctrl, { ref, maxWalkVel: 4, maxRunVel: 8, lockForward: true }),
        ],
        { gravity: [0, -9.81, 0] },
      ),
    );
    await scene.advance(45);
    ref.current.setMovement({ joystick: { x: 0, y: stickY } });
    await scene.advance(90);
    const speed = ref.current.moveSpeed;
    const mag = ref.current.inputMagnitude;
    const localZ = ref.current.localMoveDir.z;
    await scene.unmount();
    return { speed, mag, localZ };
  }

  const creep = await measureSteadyWalkSpeed(0.35);
  const full = await measureSteadyWalkSpeed(1.0);
  assert.ok(Math.abs(creep.mag - 0.35) < 1e-6, `inputMagnitude preserves 0.35 (got ${creep.mag})`);
  assert.ok(Math.abs(full.mag - 1.0) < 1e-6, `inputMagnitude preserves 1.0 (got ${full.mag})`);
  assert.ok(creep.speed > 0.8 && creep.speed < 1.8, `analog 0.35 walks proportionally (~1.4 m/s, got ${creep.speed})`);
  assert.ok(full.speed > 3.5, `full stick reaches ~4.0 m/s (got ${full.speed})`);
  assert.ok(
    Math.abs(creep.speed / full.speed - 0.35) < 0.06,
    `steady Rapier walk speed scales linearly with 0.35 stick magnitude (ratio=${(creep.speed / full.speed).toFixed(3)})`,
  );
  assert.ok(creep.localZ > 0.3, `forward stick produces positive localMoveDir.z (${creep.localZ})`);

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
        createElement(Ecctrl, { ref, enableToggleRun: true, lockForward: true }),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );
  await scene.advance(45);
  const h = ref.current;
  h.setMovement({ run: true, rightward: true });
  await scene.advance(2);
  h.setMovement({ run: false });
  await scene.advance(10);
  assert.equal(h.runActive, true, "toggle-run latched ON");
  assert.ok(Math.abs(h.localMoveDir.x) > 0.85, `strafe populates localMoveDir.x (${h.localMoveDir.x})`);

  const forwardFacingBeforeBackpedal = h.bodyZAxis.clone();
  h.setMovement({ rightward: false, backward: true });
  await scene.advance(15);
  assert.ok(h.localMoveDir.z < -0.85, `lockForward backpedal populates negative localMoveDir.z (${h.localMoveDir.z})`);
  assert.ok(
    h.bodyZAxis.angleTo(forwardFacingBeforeBackpedal) < 0.25,
    "lockForward backpedal walks backward without spinning character 180 degrees",
  );

  h.setMovement({ jump: true });
  await scene.advance(1);
  assert.equal(h.jumpActive, true, "jumpActive is true during jump window");

  h.resetMovement();
  assert.equal(h.runActive, false, "resetMovement clears latched toggle-run");
  assert.equal(h.jumpActive, false, "resetMovement clears jumpActive");
  assert.equal(h.inputMagnitude, 0, "resetMovement clears inputMagnitude");
  assert.equal(h.localMoveDir.lengthSq(), 0, "resetMovement clears localMoveDir");
  assert.equal(h.isMoving, false, "resetMovement clears isMoving");
  await scene.advance(5);
  assert.equal(h.runActive, false, "toggle-run stays cleared on subsequent frames");
  await scene.unmount();
});

test("character: reactive lockForward prop syncs and wakes sleeping FPS character on camera yaw turn", async () => {
  const ref = createRef();
  let sceneCamera = null;
  function CameraGrabber() {
    sceneCamera = useThree((s) => s.camera);
    return null;
  }
  const tree = (lockForward) =>
    physics(
      [
        createElement(CameraGrabber),
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [50, 0.5, 50] }),
        ),
        createElement(Ecctrl, { ref, lockForward }),
      ],
      { gravity: [0, -9.81, 0] },
    );

  const scene = await mount(tree(false));
  await scene.advance(45);
  assert.equal(ref.current.lockForward, false);

  await scene.update(tree(true));
  await scene.advance(30);
  assert.equal(ref.current.lockForward, true, "lockForward prop updates reactively");

  ref.current.body.sleep();
  await scene.advance(10);
  assert.equal(ref.current.body.isSleeping(), true, "FPS character stays asleep while camera heading is steady");

  const beforeZ = ref.current.bodyZAxis.clone();
  sceneCamera.rotation.y += Math.PI / 2;
  sceneCamera.updateMatrixWorld();
  await scene.advance(1);
  assert.equal(ref.current.body.isSleeping(), false, "FPS camera yaw turn automatically wakes sleeping character");
  await scene.advance(60);
  assert.ok(ref.current.bodyZAxis.angleTo(beforeZ) > 0.8, "woken FPS character turns in place toward new camera heading");

  ref.current.body.sleep();
  await scene.advance(10);
  assert.equal(ref.current.body.isSleeping(), true, "aligned FPS character stays asleep without wake-looping");
  await scene.unmount();
});
