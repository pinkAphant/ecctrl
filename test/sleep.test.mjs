import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import { RigidBody, CuboidCollider } from "@react-three/rapier";
import { EcctrlVehicle, ShapeCastWheel } from "../dist/vehicle.js";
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

function carTree(ref, enableCustomGravity) {
  const wheel = (extra, position) =>
    createElement(ShapeCastWheel, { ...wheelProps, driveWheel: true, brakeWheel: true, ...extra, position });
  return physics([
    createElement(TimeControl, { paused: false, timeScale: 1 }),
    createElement(
      RigidBody,
      { type: "fixed" },
      createElement(CuboidCollider, { args: [500, 0.5, 500], position: [0, -0.5, 0], friction: 0.8 }),
    ),
    createElement(
      EcctrlVehicle,
      { ref, position: [0, 1.5, 0], canSleep: true, carConfig, enableCustomGravity },
      createElement(CuboidCollider, { args: [1, 0.4, 2.4], position: [0, 0.1, 0], density: 200 }),
      wheel({ steerWheel: true }, [offset.x, offset.y, offset.z]),
      wheel({ steerWheel: true }, [-offset.x, offset.y, offset.z]),
      wheel({}, [offset.x, offset.y, -offset.z]),
      wheel({}, [-offset.x, offset.y, -offset.z]),
    ),
  ], { gravity: enableCustomGravity ? [0, 0, 0] : [0, -9.81, 0] });
}

for (const enableCustomGravity of [true, false]) {
  test(`sleep: wheeled car sleeps once and stays asleep, then wakes on drive input (customGravity=${enableCustomGravity})`, async () => {
    const ref = createRef();
    const scene = await mount(carTree(ref, enableCustomGravity));
    const handle = ref.current;

    await scene.advance(90);
    handle.setMovement({ forward: true });
    await scene.advance(120);
    handle.resetMovement();
    assert.ok(handle.body.linvel().z > 1, "car is moving before coasting");

    // Rapier sleeps bodies under 0.4 m/s for 2 s; the coast takes a while with default rolling resistance.
    let sleptAt = -1;
    for (let i = 0; i < 3600; i++) {
      await scene.advance(1);
      if (handle.body.isSleeping()) { sleptAt = i; break; }
    }
    assert.ok(sleptAt >= 0, "car eventually falls asleep");

    const rest = handle.body.translation();
    await scene.advance(180);
    assert.equal(handle.body.isSleeping(), true, "body stays asleep instead of being re-woken by spinning wheels");
    const after = handle.body.translation();
    assert.ok(Math.abs(after.x - rest.x) < 1e-5 && Math.abs(after.y - rest.y) < 1e-5 && Math.abs(after.z - rest.z) < 1e-5, "sleeping car does not creep or bump");
    for (const wheel of handle.wheelsInfo.values()) {
      assert.equal(wheel.current.wheelLinVel, 0, "wheels are frozen while the body sleeps");
    }

    handle.setMovement({ forward: true });
    await scene.advance(30);
    assert.equal(handle.body.isSleeping(), false, "driver input wakes the car");
    assert.ok(handle.body.linvel().z > 0.5, "car drives again after waking");
    await scene.unmount();
  });
}
