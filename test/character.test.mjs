import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createRef } from "react";
import { useThree } from "@react-three/fiber";
import { Ecctrl } from "../dist/index.js";
import { EcctrlVehicle, ShapeCastWheel, ThrustPropeller, hasCarWakeInput } from "../dist/vehicle.js";
import { useCustomGravity } from "../dist/gravity.js";
import { TimeControl } from "../dist/time.js";
import { RigidBody, CuboidCollider, useRapier } from "@react-three/rapier";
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
          createElement(CuboidCollider, { args: [1, 0.4, 2], density: 200 }),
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

test("vehicle & step safety: wheeled car analog joystickL.y throttle + wake, reverse steering curve symmetry, priority-0 R3F loop, timestep<=0 guard, and zero-alloc default gravity", async () => {
  // 1. Pure hasCarWakeInput check
  assert.equal(hasCarWakeInput({}), false);
  assert.equal(hasCarWakeInput({ brake: true }), false);
  assert.equal(hasCarWakeInput({ joystickL: { x: 0, y: 1e-6 } }), false, "ignores sub-1e-4 float noise");
  assert.equal(hasCarWakeInput({ joystickL: { x: 0, y: 0.25 } }), true, "analog throttle wakes sleeping car");
  assert.equal(hasCarWakeInput({ joystickL: { x: -0.2, y: 0 } }), true, "analog steer wakes sleeping car");

  // 2. Zero-allocation default useCustomGravity vector reuse
  const pos = new THREE.Vector3(1, 2, 3);
  const g1 = useCustomGravity.getState().gravityField(pos);
  g1.set(99, 99, 99);
  const g2 = useCustomGravity.getState().gravityField(pos);
  assert.equal(g1, g2, "default gravityField reuses module vector with zero heap allocation");
  assert.equal(g2.y, -9.81, "default gravityField resets (0, -9.81, 0) safely even after caller mutation");

  // 3. Priority-0 R3F loop + analog wheeled car throttle + reverse steer curve + paused TimeControl world.timestep=0 guard
  const carRef = createRef();
  const charRef = createRef();
  const droneRef = createRef();
  let r3fPriority = -1;
  let rapierWorld = null;
  function Probe() {
    r3fPriority = useThree((s) => s.internal.priority);
    rapierWorld = useRapier().world;
    return null;
  }

  function makeScene(paused = false) {
    const wheel = (extra, position) =>
      createElement(ShapeCastWheel, {
        rayShapeR: 0.5,
        rayShapeH: 0.15,
        rayLength: 0.5,
        springK: 25000,
        dampingC: 3200,
        driveWheel: true,
        brakeWheel: true,
        showWheelModel: false,
        debug: false,
        ...extra,
        position,
      });
    return physics(
      [
        createElement(Probe),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [100, 0.5, 100] }),
        ),
        createElement(Ecctrl, { ref: charRef, position: [-5, 1.5, 0] }),
        createElement(
          EcctrlVehicle,
          {
            ref: carRef,
            position: [0, 1.2, 0],
            carConfig: {
              engineHorsepower: 120,
              steerRate: Math.PI * 10,
              maxSteerAngle: Math.PI / 6,
              steerAngleCurveData: {
                points: [
                  { x: 0, y: 1, r_out: 0 },
                  { x: 1, y: 0.25, r_in: 0 },
                ],
                samples: 50,
              },
            },
          },
          createElement(CuboidCollider, { args: [1, 0.4, 2], density: 200 }),
          wheel({ steerWheel: true }, [0.9, 0, 1.5]),
          wheel({ steerWheel: true }, [-0.9, 0, 1.5]),
          wheel({}, [0.9, 0, -1.5]),
          wheel({}, [-0.9, 0, -1.5]),
        ),
        createElement(
          EcctrlVehicle,
          { ref: droneRef, position: [5, 2, 0] },
          createElement(CuboidCollider, { args: [0.4, 0.15, 0.4] }),
          createElement(ThrustPropeller, { maxThrust: 50, showPropellerModel: false }),
        ),
        createElement(TimeControl, { paused, timeScale: 1 }),
      ],
      { gravity: [0, -9.81, 0] },
    );
  }

  const scene = await mount(makeScene(false));
  await scene.advance(45);
  assert.equal(r3fPriority, 0, "all ecctrl useFrame callbacks stay at default priority 0");

  // Proportional Rapier wheeled car throttle: joystickL.y = 0.35 vs 1.0 over 35 frames from identical dead-stop wheels
  const car = carRef.current;
  async function measureThrottleRun(stickY) {
    car.setMovement({ brake: true, joystickL: { x: 0, y: 0 } });
    car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    await scene.advance(30);
    car.resetMovement();
    car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    car.body.wakeUp();
    car.setMovement({ joystickL: { x: 0, y: stickY } });
    await scene.advance(3);
    const launchTorque = [...car.wheelsInfo.values()][0].current.driveTorque;
    await scene.advance(55);
    return { vz: car.body.linvel().z, launchTorque };
  }
  const partialRun = await measureThrottleRun(0.35);
  const fullRun = await measureThrottleRun(1.0);
  assert.ok(partialRun.vz > 0.25, `partial joystickL.y=0.35 accelerates wheeled car (vz=${partialRun.vz.toFixed(3)})`);
  assert.ok(
    Math.abs(partialRun.launchTorque / fullRun.launchTorque - 0.35) < 0.03 && fullRun.vz > partialRun.vz * 1.4,
    `full joystickL.y=1.0 produces ~2.85x launch torque and higher Rapier speed than 0.35 (torque ${partialRun.launchTorque.toFixed(1)} -> ${fullRun.launchTorque.toFixed(1)}, vz ${partialRun.vz.toFixed(2)} -> ${fullRun.vz.toFixed(2)})`,
  );

  // Reverse speed evaluates speed-sensitive steerAngleCurve symmetrically via Math.abs(v_z)
  const frontWheel = [...car.wheelsInfo.values()].find((w) => w.current.steerWheel);
  car.resetMovement();
  car.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  car.body.setLinvel({ x: 0, y: 0, z: 12 }, true);
  car.setMovement({ steerLeft: true });
  await scene.advance(10);
  const fwdSteer = frontWheel.current.steerAngle;

  car.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  car.body.setLinvel({ x: 0, y: 0, z: -12 }, true);
  await scene.advance(10);
  const revSteer = frontWheel.current.steerAngle;
  assert.ok(
    fwdSteer < Math.PI / 6 - 0.05 && Math.abs(fwdSteer - revSteer) < 0.03,
    `reverse speed evaluates speed-sensitive steer curve symmetrically (fwd=${fwdSteer.toFixed(3)}, rev=${revSteer.toFixed(3)})`,
  );

  // Sleeping car wakes on analog joystickL.y alone
  car.resetMovement();
  car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  await scene.advance(10);
  car.body.sleep();
  assert.equal(car.body.isSleeping(), true);
  car.setMovement({ joystickL: { x: 0, y: 0.3 } });
  await scene.advance(1);
  assert.equal(car.body.isSleeping(), false, "analog joystickL.y wakes sleeping car");

  // Paused TimeControl zeroes world.timestep and controllers guard !(world.timestep > 0) cleanly
  await scene.update(makeScene(true));
  await scene.advance(3);
  assert.equal(rapierWorld.timestep, 0, "paused TimeControl zeroes world.timestep");
  const carVel = car.body.linvel();
  const charVel = charRef.current.body.linvel();
  const droneVel = droneRef.current.body.linvel();
  assert.ok(Number.isFinite(carVel.x) && Number.isFinite(carVel.y) && Number.isFinite(carVel.z), "car velocity finite at timestep=0");
  assert.ok(Number.isFinite(charVel.x) && Number.isFinite(charVel.y) && Number.isFinite(charVel.z), "character velocity finite at timestep=0");
  assert.ok(Number.isFinite(droneVel.x) && Number.isFinite(droneVel.y) && Number.isFinite(droneVel.z), "drone velocity finite at timestep=0");
  for (const w of car.wheelsInfo.values()) {
    assert.ok(Number.isFinite(w.current.driveTorque) && Number.isFinite(w.current.floatImp.y), "wheel impulses finite at timestep=0");
  }

  await scene.unmount();
});
