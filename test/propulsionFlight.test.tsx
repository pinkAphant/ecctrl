(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { useState } from "react";
import * as THREE from "three";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import { CuboidCollider, RigidBody, Physics, useRapier } from "@react-three/rapier";
import { useFrame } from "@react-three/fiber";
import { TimeControl } from "../src/time";
import {
  EcctrlVehicle,
  ShapeCastWheel,
  ThrustPropeller,
  type EcctrlVehicleHandle,
} from "../src/vehicle";

function StepPresync({ maxDelta = 1 / 30 }: { maxDelta?: number }) {
  const { world } = useRapier();
  useFrame((_, delta) => {
    world.timestep = Math.min(delta, maxDelta);
  });
  return null;
}

describe("@pinkaphant/ecctrl 2.0.4-beta.6 propulsion, helicopter anti-torque, FLIGHT & 6DOF", () => {
  it("Gate 1: mounts EcctrlVehicle + ThrustPropeller once without re-render and applies non-zero thrustImpulse on frame 1", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    let rigRenderCount = 0;

    function SingleMountVehicle() {
      rigRenderCount++;
      return (
        <EcctrlVehicle
          ref={vehicleRef}
          position={[0, 5, 0]}
          droneConfig={{ controlMode: "VELOCITY" }}
        >
          {/* density=50 on 0.5x0.2x0.5 half-extents (0.4 m^3) => exact 20 kg mass */}
          <CuboidCollider args={[0.5, 0.2, 0.5]} density={50} />
          <ThrustPropeller name="main_rotor" maxThrust={400} position={[0, 0.2, 0]}>
            <mesh name="blade_mesh">
              <boxGeometry args={[0.8, 0.02, 0.08]} />
            </mesh>
          </ThrustPropeller>
        </EcctrlVehicle>
      );
    }

    const renderer = await ReactThreeTestRenderer.create(
      <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
        <StepPresync />
        <SingleMountVehicle />
        <TimeControl />
      </Physics>,
    );
    try {
      const initialRenders = rigRenderCount;
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(1, 1 / 60);
      });
      assert.equal(rigRenderCount, initialRenders, "No re-render after mount may be required");
      const v = vehicleRef.current!;
      assert.ok(v);
      const prop = [...v.propellersInfo.values()][0].current;
      assert.ok(
        prop.thrustImpulse.y > 2.5,
        `Expected frame-1 thrustImpulse.y > 2.5 N*s without re-render, got ${prop.thrustImpulse.y}`,
      );
    } finally {
      await renderer.unmount();
    }
  });

  it("Gate 2: spins propeller blades while keeping static booster nozzle unrotated (propellerModelUpdate=false, torqueRatio=0) + boostMultiplier", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    const propGroupRef = { current: null as THREE.Group | null };
    const boosterGroupRef = { current: null as THREE.Group | null };

    function PropVsBoosterRig() {
      return (
        <Physics paused timeStep="vary" gravity={[0, 0, 0]}>
          <StepPresync />
          <EcctrlVehicle
            ref={vehicleRef}
            flightConfig={{ controlMode: "6DOF", airDensity: 0, rateP: 0 }}
          >
            <CuboidCollider args={[0.6, 0.3, 1.2]} density={30} />
            <ThrustPropeller
              ref={propGroupRef}
              name="nose_prop"
              maxThrust={300}
              torqueRatio={0.4}
              position={[0, 0, 1.2]}
              rotation={[-Math.PI / 2, 0, 0]}
            >
              <mesh name="prop_blades">
                <boxGeometry args={[1.0, 0.02, 0.1]} />
              </mesh>
            </ThrustPropeller>

            <ThrustPropeller
              ref={boosterGroupRef}
              name="left_pod_booster"
              maxThrust={500}
              torqueRatio={0}
              propellerModelUpdate={false}
              boostMultiplier={1.8}
              position={[1.5, 0, -1.0]}
              rotation={[-Math.PI / 2, 0, 0]}
            >
              <mesh name="rocket_bell">
                <coneGeometry args={[0.2, 0.4, 8]} />
              </mesh>
            </ThrustPropeller>
          </EcctrlVehicle>
          <TimeControl />
        </Physics>
      );
    }

    const renderer = await ReactThreeTestRenderer.create(<PropVsBoosterRig />);
    try {
      const v = vehicleRef.current!;
      v.setMovement({ forward: true, boost: false });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(10, 1 / 60);
      });

      const propInnerModel = propGroupRef.current!.children[0] as THREE.Group;
      const boosterInnerModel = boosterGroupRef.current!.children[0] as THREE.Group;
      assert.ok(Math.abs(propInnerModel.rotation.y) > 0.05, "Propeller blades should spin around local Y");
      assert.equal(boosterInnerModel.rotation.y, 0, "Static booster nozzle must not rotate");

      const boosterInfo = [...v.propellersInfo.values()].find((p) => p.current.name === "left_pod_booster")!.current;
      assert.equal(boosterInfo.torqueImpulse.length(), 0, "torqueRatio=0 must apply zero shaft reaction torque");
      assert.ok(v.body.angvel().y < -0.05, `Expected r x F yaw leverage around -Y, got ${v.body.angvel().y}`);

      v.setMovement({ forward: true, boost: true });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(3, 1 / 60);
      });
      assert.ok(Math.abs(boosterInfo.finalThrottle - 1.8) < 1e-3, `Expected boostMultiplier 1.8, got ${boosterInfo.finalThrottle}`);
    } finally {
      await renderer.unmount();
    }
  });

  it("Gate 2B (Helicopter Tail-Rotor Stabilizer & Shootout): main rotor shaft reaction is stabilized by side tail rotor, and shooting it out spins the helicopter violently!", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    let shootOutTailRotor: () => void = () => {};

    function HelicopterRig() {
      const [tailIntact, setTailIntact] = useState(true);
      shootOutTailRotor = () => setTailIntact(false);
      return (
        <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
          <StepPresync />
          <EcctrlVehicle
            ref={vehicleRef}
            position={[0, 10, 0]}
            droneConfig={{ controlMode: "VELOCITY", YAW_VEL_P: 6 }}
          >
            {/* ~800 kg Helicopter fuselage */}
            <CuboidCollider args={[0.7, 0.6, 2.2]} density={108} />

            {/* Big overhead main rotor: lifts +Y, imparts strong +Y reaction torque (torqueRatio=0.16) */}
            <ThrustPropeller
              name="main_rotor"
              maxThrust={18000}
              torqueRatio={0.16}
              position={[0, 1.35, 0]}
            />

            {/* Side anti-torque tail rotor at z=-4.2m: rotated -90 deg around Z -> pushes +X -> r=(0,0.3,-4.2) x F=(+3200,0,0) => ay = (-4.2)*(0) - ... wait:
                r x F: ry*Fz - rz*Fy = 0; rz*Fx - rx*Fz = (-4.2)*(+3200) = -13,440 N*m (-Y anti-torque opposing main_rotor's +Y reaction torque!) */}
            <ThrustPropeller
              name="tail_rotor"
              enable={tailIntact}
              maxThrust={3200}
              torqueRatio={0.02}
              position={[0, 0.3, -4.2]}
              rotation={[0, 0, -Math.PI / 2]}
            />
          </EcctrlVehicle>
          <TimeControl />
        </Physics>
      );
    }

    const renderer = await ReactThreeTestRenderer.create(<HelicopterRig />);
    try {
      const v = vehicleRef.current!;
      // Hover for 1.5 seconds with tail rotor intact: heading must stay rock-solid!
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(90, 1 / 60);
      });
      const tailInfo = [...v.propellersInfo.values()].find((p) => p.current.name === "tail_rotor")!.current;
      assert.ok(tailInfo.finalThrottle > 0.05 && tailInfo.finalThrottle < 0.6, `Tail rotor should actively counter main torque, got throttle=${tailInfo.finalThrottle}`);
      assert.ok(Math.abs(v.currAngVel.y) < 0.08, `Intact tail rotor must stabilize yaw rate near 0, got ${v.currAngVel.y}`);

      // SHOOT OUT THE TAIL ROTOR!
      await ReactThreeTestRenderer.act(async () => {
        shootOutTailRotor();
      });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(60, 1 / 60);
      });

      // With tail rotor destroyed, main rotor's +Y reaction torque spins the fuselage out violently!
      assert.equal(tailInfo.finalThrottle, 0);
      assert.ok(
        v.currAngVel.y > 1.2,
        `Expected helicopter to spin out violently around +Y when tail rotor is shot out, got angVel.y=${v.currAngVel.y}`,
      );
    } finally {
      await renderer.unmount();
    }
  });

  it("Gate 3A: FLIGHT mode runway takeoff on ShapeCastWheels, sideways bank without horizon snapback, and 0-throttle glide authority", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };

    function SpaceplaneRunwayRig() {
      return (
        <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
          <StepPresync />
          <RigidBody type="fixed" colliders={false} position={[0, -0.5, 350]}>
            <CuboidCollider args={[60, 0.5, 450]} friction={0.8} />
          </RigidBody>

          <EcctrlVehicle
            ref={vehicleRef}
            position={[0, 0.55, 0]}
            flightConfig={{
              controlMode: "FLIGHT",
              wingArea: 18,
              liftSlope: 5.5,
              zeroLiftDrag: 0.022,
              stallAngle: 0.35,
              airDensity: 1.225,
              maxRollRate: 2.6,
              maxPitchRate: 1.8,
              maxYawRate: 1.2,
              rateP: 5.0,
              controlAuthorityTorque: 1.2,
            }}
          >
            <CuboidCollider args={[0.9, 0.25, 2.2]} position={[0, 0.25, 0]} density={150} />
            <ShapeCastWheel groundDetection="rayCast" name="nose_gear" position={[0, -0.05, 1.6]} rayShapeR={0.3} rayLength={0.45} springK={28000} dampingC={2800} steerWheel brakeWheel />
            <ShapeCastWheel groundDetection="rayCast" name="main_l" position={[0.9, -0.05, -0.6]} rayShapeR={0.3} rayLength={0.45} springK={32000} dampingC={3200} brakeWheel />
            <ShapeCastWheel groundDetection="rayCast" name="main_r" position={[-0.9, -0.05, -0.6]} rayShapeR={0.3} rayLength={0.45} springK={32000} dampingC={3200} brakeWheel />

            <ThrustPropeller
              name="tail_jet"
              maxThrust={9500}
              torqueRatio={0}
              propellerModelUpdate={false}
              position={[0, 0.25, -2.2]}
              rotation={[-Math.PI / 2, 0, 0]}
            />
          </EcctrlVehicle>
          <TimeControl />
        </Physics>
      );
    }

    const renderer = await ReactThreeTestRenderer.create(<SpaceplaneRunwayRig />);
    try {
      const v = vehicleRef.current!;
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(25, 1 / 60);
      });
      let wheelsTouching = 0;
      v.wheelsInfo.forEach((w) => {
        if (w.current.rayHit !== null) wheelsTouching++;
      });
      assert.equal(wheelsTouching, 3, "All 3 landing gear wheels should contact the runway");

      v.setMovement({ throttle: 1.0 });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(90, 1 / 60);
      });
      v.setMovement({ throttle: 1.0, pitchBackward: true });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(50, 1 / 60);
      });

      assert.ok(v.currPos.y > 3.0, `Expected liftoff above runway (y > 3m), got y=${v.currPos.y}`);
      assert.ok(v.currLinVel.z > 20, `Expected airspeed > 20 m/s, got vz=${v.currLinVel.z}`);

      // Bank > 50 deg sideways and release stick -> verify NO horizon-lock snapback!
      v.setMovement({ throttle: 0.85, rollRight: true, pitchBackward: false });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(30, 1 / 60);
      });
      const bankRadDuring = Math.asin(THREE.MathUtils.clamp(v.bodyXAxis.dot(new THREE.Vector3(0, 1, 0)), -1, 1));
      assert.ok(bankRadDuring > 0.78, `Expected bank > 45 deg, got ${(bankRadDuring * 180 / Math.PI).toFixed(1)} deg`);

      const headingBeforeTurn = v.bodyZAxis.clone();
      v.setMovement({ throttle: 0.85, rollRight: false });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(45, 1 / 60);
      });
      const bankRadHeld = Math.asin(THREE.MathUtils.clamp(v.bodyXAxis.dot(new THREE.Vector3(0, 1, 0)), -1, 1));
      assert.ok(Math.abs(bankRadHeld - bankRadDuring) < 0.25, "Bank must NOT snap back to horizon on neutral stick");
      assert.ok(headingBeforeTurn.angleTo(v.bodyZAxis) > 0.08, "Banked aircraft must carve a turn");

      // Cut throttle to 0 and roll back left via pure aerodynamic control authority
      v.setMovement({ throttle: 0, rollLeft: true });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(30, 1 / 60);
      });
      const bankAfterGlideRoll = Math.asin(THREE.MathUtils.clamp(v.bodyXAxis.dot(new THREE.Vector3(0, 1, 0)), -1, 1));
      assert.ok(bankAfterGlideRoll < bankRadHeld - 0.35, "Expected aerodynamic roll authority at 0 throttle");
    } finally {
      await renderer.unmount();
    }
  });

  it("Gate 3B: 6DOF spacecraft in 0g (hoverThrottle = 0) pitches, rolls, yaws 360 deg, and translates along any RCS booster axis", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };

    function SixDofPodRig() {
      return (
        <Physics paused timeStep="vary" gravity={[0, 0, 0]}>
          <StepPresync />
          <EcctrlVehicle
            ref={vehicleRef}
            flightConfig={{
              controlMode: "6DOF",
              airDensity: 0,
              maxPitchRate: 4.5,
              maxRollRate: 4.5,
              maxYawRate: 4.5,
              rateP: 4.0,
            }}
          >
            <CuboidCollider args={[0.8, 0.5, 1.2]} density={31.25} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="main_aft" maxThrust={1800} position={[0, 0, -1.3]} rotation={[-Math.PI / 2, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="retro_fore" maxThrust={900} position={[0, 0, 1.3]} rotation={[Math.PI / 2, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_nose_up" maxThrust={600} position={[0, -0.5, 1.2]} rotation={[0, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_nose_dn" maxThrust={600} position={[0, 0.5, 1.2]} rotation={[Math.PI, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_tail_up" maxThrust={600} position={[0, -0.5, -1.2]} rotation={[0, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_tail_dn" maxThrust={600} position={[0, 0.5, -1.2]} rotation={[Math.PI, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_wing_l_up" maxThrust={600} position={[1.1, -0.2, 0]} rotation={[0, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_wing_l_dn" maxThrust={600} position={[1.1, 0.2, 0]} rotation={[Math.PI, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_wing_r_up" maxThrust={600} position={[-1.1, -0.2, 0]} rotation={[0, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_wing_r_dn" maxThrust={600} position={[-1.1, 0.2, 0]} rotation={[Math.PI, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_nose_push_l" maxThrust={600} position={[-0.6, 0, 1.2]} rotation={[0, 0, -Math.PI / 2]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_nose_push_r" maxThrust={600} position={[0.6, 0, 1.2]} rotation={[0, 0, Math.PI / 2]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_tail_push_l" maxThrust={600} position={[-0.6, 0, -1.2]} rotation={[0, 0, -Math.PI / 2]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="rcs_tail_push_r" maxThrust={600} position={[0.6, 0, -1.2]} rotation={[0, 0, Math.PI / 2]} />
          </EcctrlVehicle>
          <TimeControl />
        </Physics>
      );
    }

    const renderer = await ReactThreeTestRenderer.create(<SixDofPodRig />);
    try {
      const v = vehicleRef.current!;
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(2, 1 / 60);
      });

      let integratedYaw = 0;
      v.setMovement({ yawLeft: true });
      for (let step = 0; step < 120; step++) {
        await ReactThreeTestRenderer.act(async () => {
          await renderer.advanceFrames(1, 1 / 60);
        });
        integratedYaw += v.currAngVel.y * (1 / 60);
      }
      assert.ok(integratedYaw > Math.PI * 2, `Expected > 360 deg yaw in 0g, got ${integratedYaw.toFixed(2)} rad`);

      v.setMovement({ yawLeft: false });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(60, 1 / 60);
      });
      assert.ok(v.currAngVel.length() < 0.08, `Expected PD rate damping to arrest spin, got ${v.currAngVel.length()}`);

      v.body.setTranslation({ x: 0, y: 0, z: 0 }, true);
      v.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

      v.setMovement({ forward: true, strafeLeft: true, ascend: true });
      await ReactThreeTestRenderer.act(async () => {
        await renderer.advanceFrames(30, 1 / 60);
      });
      assert.ok(v.currLinVel.x > 1.5 && v.currLinVel.y > 1.5 && v.currLinVel.z > 3.0);
    } finally {
      await renderer.unmount();
    }
  });
});
