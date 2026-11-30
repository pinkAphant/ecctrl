(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import { CuboidCollider, Physics, useRapier } from "@react-three/rapier";
import { useFrame, useThree } from "@react-three/fiber";
import { TimeControl } from "../src/time";
import { EcctrlVehicle, ThrustPropeller, type EcctrlVehicleHandle } from "../src/vehicle";
import {
  DEFAULT_WATER_CONFIG,
  waterThrottle,
  waterYawRate,
  type WaterConfigType,
} from "../src/vehicles/waterControl";

const config: WaterConfigType = { ...DEFAULT_WATER_CONFIG };

function StepPresync() {
  const { world } = useRapier();
  const scene = useThree((state) => state.scene);
  useFrame((_, delta) => {
    scene.updateMatrixWorld(true);
    world.timestep = Math.min(delta, 1 / 30);
  });
  return null;
}

async function stepFrames(
  renderer: Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>,
  count: number,
) {
  await ReactThreeTestRenderer.act(async () => {
    for (let i = 0; i < count; i++) await renderer.advanceFrames(1, 1 / 60);
  });
}

describe("Ecctrl WATER controls", () => {
  it("gates dry thrust and limits reverse without affecting forward demand", () => {
    assert.equal(waterThrottle({ throttle: 1 }, 0, config), 0);
    assert.equal(waterThrottle({ throttle: 1 }, 0.02, config), 0);
    assert.equal(waterThrottle({ throttle: 1 }, 1, config), 1);
    assert.equal(waterThrottle({ throttle: -1 }, 1, config), -0.3);
    assert.equal(waterThrottle({ forward: true }, 1, config), 1);
    assert.equal(waterThrottle({ backward: true }, 1, config), -0.3);
  });

  it("ramps submersion smoothly and computes yaw-rate error", () => {
    assert.ok(waterThrottle({ throttle: 1 }, 0.05, config) > 0);
    assert.ok(waterThrottle({ throttle: 1 }, 0.05, config) < 1);
    assert.ok(Math.abs(waterYawRate({ steerLeft: true }, 0, 0.8, config) - 1.2) < 1e-12);
    assert.equal(waterYawRate({ steerRight: true }, 0, 1, config), -1.5);
    assert.equal(waterYawRate({ steerLeft: true }, 1.5, 1, config), 0);
    assert.equal(waterYawRate({ steerLeft: true }, 0, 0, config), 0);
  });

  it("applies real forward and reverse propeller impulses with boost only forward", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    const renderer = await ReactThreeTestRenderer.create(
      <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
        <StepPresync />
        <EcctrlVehicle ref={vehicleRef} waterConfig={config}>
          <CuboidCollider args={[0.7, 0.3, 1.6]} />
          <ThrustPropeller
            name="water_forward"
            maxThrust={1000}
            torqueRatio={0}
            boostMultiplier={1.8}
            propellerModelUpdate={false}
            rotation={[Math.PI / 2, 0, 0]}
          />
          <ThrustPropeller
            name="water_reverse"
            maxThrust={1000}
            torqueRatio={0}
            propellerModelUpdate={false}
            rotation={[-Math.PI / 2, 0, 0]}
          />
        </EcctrlVehicle>
        <TimeControl />
      </Physics>,
    );
    await ReactThreeTestRenderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    try {
      const vehicle = vehicleRef.current!;
      assert.ok(vehicle, "vehicle handle mounts before stepping");
      vehicle.setWaterState({ submergedFraction: 0.8, nozzleSubmerged: 0 });
      vehicle.setMovement({ throttle: 1 });
      await stepFrames(renderer, 3);
      const props = () => [...vehicle.propellersInfo.values()].map((entry) => entry.current);
      assert.ok(props().every((prop) => prop.thrustImpulse.length() === 0), "dry nozzles must not thrust");

      vehicle.setWaterState({ submergedFraction: 0.8, nozzleSubmerged: 1 });
      await stepFrames(renderer, 3);
      assert.ok(Math.abs(props()[0].finalThrottle - 1) < 1e-5);
      assert.ok(props()[0].thrustImpulse.z > 0);

      vehicle.setMovement({ throttle: 1, boost: true });
      await stepFrames(renderer, 3);
      assert.ok(Math.abs(props()[0].finalThrottle - 1.8) < 1e-5);

      vehicle.setMovement({ throttle: -1, boost: true });
      await stepFrames(renderer, 3);
      assert.ok(Math.abs(props()[0].finalThrottle) < 1e-5);
      assert.ok(Math.abs(props()[1].finalThrottle - 0.3) < 1e-5);
      assert.ok(props()[1].thrustImpulse.z < 0);
    } finally {
      await renderer.unmount();
    }
  });

  it("gates each named forward nozzle by its own submersion", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    const renderer = await ReactThreeTestRenderer.create(
      <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
        <StepPresync />
        <EcctrlVehicle ref={vehicleRef} waterConfig={config}>
          <CuboidCollider args={[0.7, 0.3, 1.6]} />
          <ThrustPropeller name="forward-port" maxThrust={1000} torqueRatio={0} position={[-0.65, -0.2, -1.5]} rotation={[Math.PI / 2, 0, 0]} />
          <ThrustPropeller name="forward-starboard" maxThrust={1000} torqueRatio={0} position={[0.65, -0.2, -1.5]} rotation={[Math.PI / 2, 0, 0]} />
        </EcctrlVehicle>
        <TimeControl />
      </Physics>,
    );
    await ReactThreeTestRenderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    try {
      const vehicle = vehicleRef.current!;
      vehicle.setWaterState({
        submergedFraction: 1,
        nozzleSubmerged: 1,
        nozzleSubmergedByName: { "forward-port": 1, "forward-starboard": 0 },
      });
      vehicle.setMovement({ throttle: 1 });
      await stepFrames(renderer, 4);
      const props = [...vehicle.propellersInfo.values()].map((entry) => entry.current);
      const port = props.find((prop) => prop.name === "forward-port")!;
      const starboard = props.find((prop) => prop.name === "forward-starboard")!;
      assert.ok(Math.abs(port.finalThrottle - 1) < 1e-5);
      assert.ok(port.thrustImpulse.length() > 0, "wet nozzle must thrust");
      assert.equal(starboard.finalThrottle, 0, "dry twin must remain closed");
      assert.equal(starboard.thrustImpulse.length(), 0, "dry twin must not apply impulse");
    } finally {
      await renderer.unmount();
    }
  });
});


describe("WATER mixer pitch freedom", () => {
  it("does not fire the opposite nozzle to cancel translational pitch torque", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    const renderer = await ReactThreeTestRenderer.create(
      <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
        <StepPresync />
        <EcctrlVehicle ref={vehicleRef} waterConfig={config}>
          <CuboidCollider args={[0.7, 0.3, 1.6]} />
          <ThrustPropeller name="forward" maxThrust={1000} torqueRatio={0} boostMultiplier={1.8} position={[0.01, -0.2, -1.5]} rotation={[Math.PI / 2, 0, 0]} />
          <ThrustPropeller name="reverse" maxThrust={1000} torqueRatio={0} position={[0.01, -0.2, -1.5]} rotation={[-Math.PI / 2, 0, 0]} />
        </EcctrlVehicle>
        <TimeControl />
      </Physics>,
    );
    await ReactThreeTestRenderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    try {
      const vehicle = vehicleRef.current!;
      vehicle.setWaterState({ submergedFraction: 1, nozzleSubmerged: 1 });
      vehicle.setMovement({ throttle: 1, boost: true });
      await stepFrames(renderer, 4);
      const props = [...vehicle.propellersInfo.values()].map((entry) => entry.current);
      const forward = props.find((prop) => prop.name === "forward")!;
      const reverse = props.find((prop) => prop.name === "reverse")!;
      assert.ok(forward.finalThrottle > 1.7);
      assert.equal(reverse.finalThrottle, 0, "reverse nozzle must not fight forward propulsion");
      vehicle.setMovement({ throttle: -1, boost: true, steerLeft: true });
      await stepFrames(renderer, 4);
      assert.equal(forward.finalThrottle, 0, "forward nozzle must be closed in reverse");
      assert.ok(Math.abs(reverse.finalThrottle - 0.3) < 1e-5);
    } finally {
      await renderer.unmount();
    }
  });
});
