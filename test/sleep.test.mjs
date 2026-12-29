import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { act, createRef } from "react";
import { RigidBody, CuboidCollider, CylinderCollider } from "@pinkaphant/react-three-rapier";
import { EcctrlVehicle, ShapeCastWheel, ThrustPropeller } from "../dist/vehicle.js";
import { useCustomGravity } from "../dist/gravity.js";
import { TimeControl } from "../dist/time.js";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

const wheelProps = {
  rayShapeR: 0.5, rayShapeH: 0.15, rayLength: 0.5,
  springK: 38000, dampingC: 4000,
  maxBrakeTorque: 3000, rollingResistanceCoef: 0.007,
  lowVelThreshold: 0.4, tireGripFactor: 1.3,
  showWheelModel: false, debug: false,
};

const carConfig = {
  engineHorsepower: 600, engineMaxRPM: 6000, finalDriveRatio: 1,
  transmissionMode: "auto", shiftUpRPM: 5200, shiftDownRPM: 2200,
  reverseTorqueScale: 1, reverseRPMScale: 0.5,
  steerRate: Math.PI * 2, maxSteerAngle: Math.PI / 6,
  engineTorqueCurveData: { points: [{ x: 0, y: 1, r_out: 0 }, { x: 1, y: 0, r_in: 0 }], samples: 50 },
  steerAngleCurveData: { points: [{ x: 0, y: 1, r_out: 0 }, { x: 0.2, y: 1, r_in: 0, r_out: 0 }, { x: 1, y: 0.4, r_in: 0 }], samples: 50 },
};

const offset = { x: 0.9, y: 0, z: 1.8 };
const DEFAULT_CAR_POS = [0, 1.5, 0];
const PLATFORM_CAR_POS = [0, 2.5, 0];
const DRONE_POS = [0, 3, 0];
const WRAPPER_DRONE_POS = [0, 3, -55];
const WRAPPER_DRONE_ROT = [0, Math.PI, 0];

function carTree(ref, enableCustomGravity, extraChildren = [], carPos = DEFAULT_CAR_POS) {
  const wheel = (extra, position) =>
    createElement(ShapeCastWheel, { ...wheelProps, driveWheel: true, brakeWheel: true, ...extra, position });
  return physics([
    createElement(TimeControl, { paused: false, timeScale: 1 }),
    createElement(
      RigidBody,
      { type: "fixed" },
      createElement(CuboidCollider, { args: [500, 0.5, 500], position: [0, -0.5, 0], friction: 0.8 }),
    ),
    ...extraChildren,
    createElement(
      EcctrlVehicle,
      { ref, position: carPos, canSleep: true, carConfig, enableCustomGravity },
      createElement(CuboidCollider, { args: [1, 0.4, 2.4], position: [0, 0.1, 0], density: 200 }),
      wheel({ steerWheel: true }, [offset.x, offset.y, offset.z]),
      wheel({ steerWheel: true }, [-offset.x, offset.y, offset.z]),
      wheel({}, [offset.x, offset.y, -offset.z]),
      wheel({}, [-offset.x, offset.y, -offset.z]),
    ),
  ], { gravity: enableCustomGravity ? [0, 0, 0] : [0, -9.81, 0] });
}

for (const enableCustomGravity of [true, false]) {
  test(`sleep: wheeled car sleeps naturally, stays asleep without creep, and wakes on drive input without upward kick (customGravity=${enableCustomGravity})`, async () => {
    const ref = createRef();
    const scene = await mount(carTree(ref, enableCustomGravity));
    const handle = ref.current;

    await scene.advance(90);
    handle.setMovement({ forward: true });
    await scene.advance(120);
    handle.setMovement({ forward: false });
    assert.ok(handle.body.linvel().z > 1, "car is moving before coasting");

    let sleptAt = -1;
    for (let i = 0; i < 3600; i++) {
      await scene.advance(1);
      if (handle.body.isSleeping()) { sleptAt = i; break; }
    }
    assert.ok(sleptAt >= 0, "car naturally falls asleep after coasting to rest");

    const rest = handle.body.translation();
    await scene.advance(180);
    assert.equal(handle.body.isSleeping(), true, "car stays asleep instead of being re-woken by wheel spin");
    const after = handle.body.translation();
    assert.ok(
      Math.abs(after.x - rest.x) < 1e-5 &&
      Math.abs(after.y - rest.y) < 1e-5 &&
      Math.abs(after.z - rest.z) < 1e-5,
      "sleeping car does not creep or bump",
    );
    for (const wheel of handle.wheelsInfo.values()) {
      assert.equal(wheel.current.wheelLinVel, 0, "wheels are frozen while the body sleeps");
    }

    handle.setMovement({ brake: true });
    await scene.advance(30);
    assert.equal(handle.body.isSleeping(), true, "holding brake on a sleeping car does not wake or pop it");
    handle.setMovement({ brake: false, forward: true });
    await scene.advance(1);
    assert.equal(handle.body.isSleeping(), false, "driver input wakes the car");
    assert.ok(Math.abs(handle.body.linvel().y) < 1e-4, "wake frame does not kick the chassis upward");
    await scene.advance(30);
    assert.ok(handle.body.linvel().z > 0.5, "car accelerates again after waking");
    await scene.unmount();
  });
}

test("sleep: car parked on a kinematic platform stays awake across stops and rides platform motion", async () => {
  const carRef = createRef();
  const platRef = createRef();
  const platform = createElement(
    RigidBody,
    { ref: platRef, type: "kinematicPosition", position: [0, 0.5, 0], colliders: false },
    createElement(CuboidCollider, { args: [8, 0.5, 8], friction: 0.9 }),
  );
  const scene = await mount(carTree(carRef, false, [platform], PLATFORM_CAR_POS));
  await scene.advance(120);

  carRef.current.body.sleep();
  await scene.advance(3);
  assert.equal(carRef.current.body.isSleeping(), false, "car on non-fixed platform does not stay asleep");

  const startX = carRef.current.body.translation().x;
  for (let i = 1; i <= 60; i++) {
    platRef.current.setNextKinematicTranslation({ x: i * 0.05, y: 0.5, z: 0 });
    await scene.advance(1);
  }
  assert.ok(carRef.current.body.translation().x > startX + 2.0, "car rides the moving platform");
  await scene.unmount();
});

test("sleep: mid-air sleeping drone keeps hover throttle, wakes on throttleDown, and stays asleep on ground without scoot", async () => {
  const droneRef = createRef();
  function droneTree(controlMode) {
    const prop = (position, invertTorque) =>
      createElement(ThrustPropeller, { position, maxThrust: 120, invertTorque, showPropellerModel: false, debug: false });
    return physics([
      createElement(TimeControl, { paused: false, timeScale: 1 }),
      createElement(
        RigidBody,
        { type: "fixed" },
        createElement(CuboidCollider, { args: [100, 0.5, 100], position: [0, -0.5, 0] }),
      ),
      createElement(
        EcctrlVehicle,
        {
          ref: droneRef,
          position: DRONE_POS,
          canSleep: true,
          enableCustomGravity: true,
          droneConfig: { controlMode },
        },
        createElement(CuboidCollider, { args: [0.4, 0.15, 0.4], density: 10.4 }),
        prop([-0.4, 0.1, 0.4], false),
        prop([0.4, 0.1, 0.4], true),
        prop([-0.4, 0.1, -0.4], true),
        prop([0.4, 0.1, -0.4], false),
      ),
    ], { gravity: [0, 0, 0] });
  }

  const scene = await mount(droneTree("POSITION"));
  droneRef.current.setTarget(new THREE.Vector3(0, 3, 0), new THREE.Vector3(0, 0, 1));
  await scene.advance(90);
  assert.ok(
    [...droneRef.current.propellersInfo.values()].every((p) => p.current.throttle > 0),
    "hovering drone runs non-zero hover throttle",
  );

  droneRef.current.body.sleep();
  await scene.advance(30);
  assert.equal(droneRef.current.body.isSleeping(), true, "hovering drone stays asleep while target is unchanged");
  for (const prop of droneRef.current.propellersInfo.values()) {
    assert.ok(prop.current.throttle > 0, "mid-air sleeping drone keeps its hover throttle");
    assert.equal(prop.current.thrustImpulse.lengthSq(), 0, "sleeping drone reports zero applied thrust impulse");
  }

  await scene.update(droneTree("VELOCITY"));
  droneRef.current.setMovement({ throttleDown: true });
  await scene.advance(1);
  assert.equal(droneRef.current.body.isSleeping(), false, "throttleDown wakes a mid-air sleeping drone");
  assert.ok(Math.abs(droneRef.current.body.linvel().y) < 1e-4, "wake frame does not kick the drone before gravity runs");

  droneRef.current.setMovement({ throttleDown: false });
  await scene.advance(30);
  droneRef.current.body.sleep();
  await scene.advance(5);
  assert.equal(droneRef.current.body.isSleeping(), true);
  droneRef.current.setTarget(new THREE.Vector3(0, 4.5, 0), new THREE.Vector3(0, 0, 1));
  await scene.update(droneTree("POSITION"));
  await scene.advance(1);
  assert.equal(droneRef.current.body.isSleeping(), false, "entering POSITION mode with new target wakes sleeping drone");
  await scene.advance(60);
  assert.ok(droneRef.current.body.translation().y > 3.2, "drone climbs toward target position");

  // Dynamic custom-gravity magnitude change wakes a settled mid-air sleeping drone even when target is unchanged
  droneRef.current.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
  droneRef.current.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
  droneRef.current.setTarget(new THREE.Vector3().copy(droneRef.current.body.translation()), new THREE.Vector3(0, 0, 1));
  await scene.advance(30);
  droneRef.current.body.sleep();
  await scene.advance(5);
  assert.equal(droneRef.current.body.isSleeping(), true, "settled hovering drone stays asleep under steady gravity");
  const savedGravityField = useCustomGravity.getState().gravityField;
  const weakG = new THREE.Vector3(0, -2.5, 0);
  try {
    await act(async () => {
      useCustomGravity.getState().setGravityField(() => weakG);
    });
    await scene.advance(1);
    assert.equal(
      droneRef.current.body.isSleeping(),
      false,
      "changing dynamic custom-gravity field wakes mid-air sleeping drone",
    );
  } finally {
    await act(async () => {
      useCustomGravity.getState().setGravityField(savedGravityField);
    });
  }
  await scene.unmount();
});

test("sleep: drone descending into ground while holding throttleDown (S) does not bump or scoot", async () => {
  const droneRef = createRef();
  function wrapperDroneTree(controlMode) {
    const prop = (position, invertTorque) =>
      createElement(ThrustPropeller, { position, maxThrust: 5000, torqueRatio: 0.6, invertTorque, showPropellerModel: false, debug: false });
    return physics([
      createElement(TimeControl, { paused: false, timeScale: 1 }),
      createElement(
        RigidBody,
        { type: "fixed", colliders: false, position: [0, -1, 0] },
        createElement(CuboidCollider, { args: [80, 1, 110] }),
      ),
      createElement(
        EcctrlVehicle,
        {
          ref: droneRef,
          position: WRAPPER_DRONE_POS,
          rotation: WRAPPER_DRONE_ROT,
          canSleep: true,
          enableCustomGravity: true,
          droneConfig: {
            controlMode,
            maxYawRate: 2,
            maxHorizSpeed: 20,
            maxVertSpeed: 8,
            maxTiltAngle: Math.PI / 4,
            airDragFactor: 0.2,
            TILT_P: 15,
            TILT_D: 3,
            YAW_VEL_P: 4,
            VERT_POS_P: 900,
            VERT_POS_D: 700,
            HORIZ_POS_P: 500,
            HORIZ_POS_D: 550,
            HORIZ_VEL_P: 1,
            VERT_VEL_P: 2,
          },
        },
        createElement(CuboidCollider, { args: [0.4, 0.2, 1.5], density: 200 }),
        createElement(CylinderCollider, { args: [0.05, 0.65], position: [1, -0.15, 1], density: 200 }),
        createElement(CylinderCollider, { args: [0.05, 0.65], position: [1, -0.15, -1], density: 200 }),
        createElement(CylinderCollider, { args: [0.05, 0.65], position: [-1, -0.15, 1], density: 200 }),
        createElement(CylinderCollider, { args: [0.05, 0.65], position: [-1, -0.15, -1], density: 200 }),
        prop([1, -0.15, 1], true),
        prop([-1, -0.15, 1], false),
        prop([1, -0.15, -1], false),
        prop([-1, -0.15, -1], true),
      ),
    ], { gravity: [0, 0, 0] });
  }

  const scene = await mount(wrapperDroneTree("POSITION"));
  droneRef.current.setTarget(new THREE.Vector3(0, 3, -55), new THREE.Vector3(0, 0, 1));
  await scene.advance(95);

  await scene.update(wrapperDroneTree("VELOCITY"));
  droneRef.current.setMovement({ throttleDown: true });

  await scene.advance(90);
  const settled = { ...droneRef.current.body.translation() };

  let maxDriftXZ = 0;
  let maxBumpY = 0;
  let sleptAt = -1;
  let asleepPos = null;
  let maxDriftAfterSleep = 0;
  for (let f = 0; f < 300; f++) {
    await scene.advance(1);
    const p = droneRef.current.body.translation();
    if (droneRef.current.body.isSleeping()) {
      if (sleptAt < 0) {
        sleptAt = f;
        asleepPos = { x: p.x, y: p.y, z: p.z };
      } else {
        maxDriftAfterSleep = Math.max(maxDriftAfterSleep, Math.hypot(p.x - asleepPos.x, p.z - asleepPos.z));
      }
    }
    maxDriftXZ = Math.max(maxDriftXZ, Math.hypot(p.x - settled.x, p.z - settled.z));
    maxBumpY = Math.max(maxBumpY, Math.abs(p.y - settled.y));
  }

  assert.ok(sleptAt >= 0, "drone sleeps once pressed flat on the ground with zero thrust");
  assert.equal(droneRef.current.body.isSleeping(), true, "drone remains asleep while throttleDown is held");
  assert.equal(maxDriftAfterSleep, 0, "drone never moves once asleep while holding throttleDown");
  assert.ok(maxDriftXZ < 0.002, `holding throttleDown on the ground must not scoot sideways (got ${maxDriftXZ})`);
  assert.ok(maxBumpY < 0.002, `holding throttleDown on the ground must not bump upward (got ${maxBumpY})`);

  droneRef.current.setMovement({ throttleDown: false, throttleUp: true });
  await scene.advance(1);
  assert.equal(droneRef.current.body.isSleeping(), false, "throttleUp wakes the grounded drone");
  assert.ok(Math.abs(droneRef.current.body.linvel().y) < 1e-4, "wake frame does not kick upward before custom gravity runs");
  await scene.advance(30);
  assert.ok(droneRef.current.body.translation().y > settled.y + 0.5, "drone takes off smoothly");
  await scene.unmount();
});
