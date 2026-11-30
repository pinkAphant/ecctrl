(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { useState } from "react";
import * as THREE from "three";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import { CuboidCollider, RigidBody, Physics, useRapier } from "@react-three/rapier";
import { useFrame, useThree } from "@react-three/fiber";
import { TimeControl } from "../src/time";
import {
  EcctrlVehicle,
  ShapeCastWheel,
  ThrustPropeller,
  type EcctrlVehicleHandle,
} from "../src/vehicle";
import * as vehicleMath from "../src/vehicles/EcctrlVehicle";

function StepPresync({ maxDelta = 1 / 30 }: { maxDelta?: number }) {
  const { world } = useRapier();
  const scene = useThree((s) => s.scene);
  useFrame((_, delta) => {
    scene.updateMatrixWorld(true);
    world.timestep = Math.min(delta, maxDelta);
  });
  return null;
}

async function createPhysicsScene(ui: React.ReactElement) {
  const renderer = await ReactThreeTestRenderer.create(ui);
  await ReactThreeTestRenderer.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return renderer;
}

async function stepFrames(renderer: Awaited<ReturnType<typeof ReactThreeTestRenderer.create>>, n: number, dt = 1 / 60) {
  await ReactThreeTestRenderer.act(async () => {
    for (let i = 0; i < n; i++) {
      await renderer.advanceFrames(1, dt);
    }
  });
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
          {/* 2x1x2 half-extents => 4x2x4 = 32 m^3 * default density 1 = 32 kg! */}
          <CuboidCollider args={[2, 1, 2]} />
          <ThrustPropeller name="main_rotor" maxThrust={600} position={[0, 0.2, 0]}>
            <mesh name="blade_mesh">
              <boxGeometry args={[0.8, 0.02, 0.08]} />
            </mesh>
          </ThrustPropeller>
        </EcctrlVehicle>
      );
    }

    const renderer = await createPhysicsScene(
      <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
        <StepPresync />
        <SingleMountVehicle />
        <TimeControl />
      </Physics>,
    );
    try {
      const rendersAfterPhysicsInit = rigRenderCount;
      await stepFrames(renderer, 1, 1 / 60);
      const v = vehicleRef.current!;
      assert.ok(v);
      assert.equal(rigRenderCount, rendersAfterPhysicsInit, "No re-render after mount may be required");
      const prop = [...v.propellersInfo.values()][0].current;
      assert.ok(
        prop.thrustImpulse.y > 4.0,
        `Expected frame-1 thrustImpulse.y > 4.0 N*s without re-render, got ${prop.thrustImpulse.y}`,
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
            <CuboidCollider args={[1, 0.5, 2]} />
            {/* Local +Y rotated +90 deg around +X -> (0, cos 90, sin 90) = (0, 0, +1) = +Z forward thrust! */}
            <ThrustPropeller
              ref={propGroupRef}
              name="nose_prop"
              maxThrust={300}
              torqueRatio={0.4}
              position={[0, 0, 1.2]}
              rotation={[Math.PI / 2, 0, 0]}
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
              rotation={[Math.PI / 2, 0, 0]}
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

    const renderer = await createPhysicsScene(<PropVsBoosterRig />);
    try {
      const v = vehicleRef.current!;
      v.setMovement({ forward: true, boost: false });
      await stepFrames(renderer, 12, 1 / 60);

      const propInnerModel = propGroupRef.current!.children[0] as THREE.Group;
      const boosterInnerModel = boosterGroupRef.current!.children[0] as THREE.Group;
      assert.ok(Math.abs(propInnerModel.rotation.y) > 0.05, `Propeller blades should spin around local Y, got ${propInnerModel.rotation.y}`);
      assert.equal(boosterInnerModel.rotation.y, 0, "Static booster nozzle must not rotate");

      const boosterInfo = [...v.propellersInfo.values()].find((p) => p.current.name === "left_pod_booster")!.current;
      assert.equal(boosterInfo.torqueImpulse.length(), 0, "torqueRatio=0 must apply zero shaft reaction torque");
      assert.ok(v.body.angvel().y < -0.05, `Expected r x F yaw leverage around -Y, got ${v.body.angvel().y}`);

      v.setMovement({ forward: true, boost: true });
      await stepFrames(renderer, 3, 1 / 60);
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
            {/* 2x1.6x6 = 19.2 m^3 * density=25 => 480 kg helicopter fuselage (weight ~ 4,709 N) */}
            <CuboidCollider args={[1, 0.8, 3]} density={25} />

            {/* Big overhead main rotor: lifts +Y, imparts strong +Y reaction torque (torqueRatio=0.35) */}
            <ThrustPropeller
              name="main_rotor"
              maxThrust={9500}
              torqueRatio={0.35}
              position={[0, 1.35, 0]}
            />

            {/* Side anti-torque tail rotor at z=-4.2m: rotated -90 deg around Z -> pushes +X -> ay = (-4.2)*(+1400) = -5880 N*m */}
            <ThrustPropeller
              name="tail_rotor"
              enable={tailIntact}
              maxThrust={1400}
              torqueRatio={0.02}
              position={[0, 0.3, -4.2]}
              rotation={[0, 0, -Math.PI / 2]}
            />
          </EcctrlVehicle>
          <TimeControl />
        </Physics>
      );
    }

    const renderer = await createPhysicsScene(<HelicopterRig />);
    try {
      const v = vehicleRef.current!;
      await stepFrames(renderer, 90, 1 / 60);
      const tailInfo = [...v.propellersInfo.values()].find((p) => p.current.name === "tail_rotor")!.current;
      assert.ok(tailInfo.finalThrottle > 0.05 && tailInfo.finalThrottle < 0.65, `Tail rotor should actively counter main torque, got throttle=${tailInfo.finalThrottle}`);
      assert.ok(Math.abs(v.currAngVel.y) < 0.08, `Intact tail rotor must stabilize yaw rate near 0, got ${v.currAngVel.y}`);

      // SHOOT OUT THE TAIL ROTOR!
      await ReactThreeTestRenderer.act(async () => {
        shootOutTailRotor();
      });
      await stepFrames(renderer, 90, 1 / 60);

      assert.equal(tailInfo.finalThrottle, 0);
      assert.ok(
        v.currAngVel.y > 1.2,
        `Expected helicopter to spin out violently around +Y when tail rotor is shot out, got angVel.y=${v.currAngVel.y}`,
      );
    } finally {
      await renderer.unmount();
    }
  });

  it("single-main-rotor cyclic math produces pitch and roll without yaw coupling", () => {
    const cyclic = (vehicleMath as unknown as {
      singleMainRotorCyclicImpulse?: (
        torque: THREE.Vector3,
        inertia: THREE.Vector3,
        dt: number,
        out: THREE.Vector3,
      ) => THREE.Vector3;
    }).singleMainRotorCyclicImpulse;
    assert.equal(typeof cyclic, "function", "centered main rotors need an explicit cyclic torque path");
    const out = cyclic!(new THREE.Vector3(2, 7, -3), new THREE.Vector3(400, 500, 600), 1 / 60, new THREE.Vector3());
    assert.ok(Math.abs(out.x - 2 * 400 / 60) < 1e-9);
    assert.equal(out.y, 0, "cyclic must not bypass the tail-rotor yaw path");
    assert.ok(Math.abs(out.z - -3 * 600 / 60) < 1e-9);
  });

  it("Gate 2C: a centered helicopter main rotor rolls physically without introducing yaw", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    const renderer = await createPhysicsScene(
      <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
        <StepPresync />
        <EcctrlVehicle ref={vehicleRef} position={[0, 10, 0]} droneConfig={{ controlMode: "VELOCITY", YAW_VEL_P: 6 }}>
          <CuboidCollider args={[1, 0.8, 3]} density={25} />
          <ThrustPropeller name="main_rotor" maxThrust={9500} torqueRatio={0.35} position={[0, 1.35, 0]} />
          <ThrustPropeller name="tail_rotor" maxThrust={1400} torqueRatio={0.02} position={[0, 0.3, -4.2]} rotation={[0, 0, -Math.PI / 2]} />
        </EcctrlVehicle>
        <TimeControl />
      </Physics>,
    );
    try {
      const v = vehicleRef.current!;
      await stepFrames(renderer, 10, 1 / 60);
      v.setMovement({ rollRight: true });
      await stepFrames(renderer, 24, 1 / 60);
      assert.ok(v.currAngVel.z > 0.1, `roll input must create physical roll rate, got ${v.currAngVel.z}`);
      assert.ok(Math.abs(v.currAngVel.y) < 0.12, `cyclic roll must not couple into yaw, got ${v.currAngVel.y}`);
    } finally {
      await renderer.unmount();
    }
  });

  it("Gate 3A: FLIGHT mode runway takeoff on ShapeCastWheels, sideways bank without horizon snapback, and 0-throttle glide authority", async () => {
    const vehicleRef: React.RefObject<EcctrlVehicleHandle | null> = { current: null };
    const noseWheelRef = { current: null as THREE.Group | null };

    function HeadlessRigidBodySync() {
      const scene = useThree((s) => s.scene);
      useFrame(() => {
        const v = vehicleRef.current;
        const rbObj = noseWheelRef.current?.parent?.parent;
        if (v?.body && rbObj) {
          const t = v.body.translation();
          const r = v.body.rotation();
          rbObj.position.set(t.x, t.y, t.z);
          rbObj.quaternion.set(r.x, r.y, r.z, r.w);
          scene.updateMatrixWorld(true);
        }
      });
      return null;
    }

    function SpaceplaneRunwayRig() {
      return (
        <Physics paused timeStep="vary" gravity={[0, -9.81, 0]}>
          <HeadlessRigidBodySync />
          <StepPresync />
          <RigidBody type="fixed" colliders={false}>
            {/* Runway surface top at y = -0.52 so chassis collider bottom (+0.15) is clear and wheels at y=+0.10 settle smoothly onto runway! */}
            <CuboidCollider args={[60, 0.5, 450]} position={[0, -1.02, 350]} friction={0.8} />
          </RigidBody>

          <EcctrlVehicle
            ref={vehicleRef}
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
            {/* 4x0.6x6 = 14.4 m^3 * density 20 => 288 kg aircraft (weight ~ 2,825 N), positioned safely above runway! */}
            <CuboidCollider args={[2, 0.3, 3]} position={[0, 0.45, 0]} density={20} />
            <ShapeCastWheel ref={noseWheelRef} name="nose_gear" position={[0, 0.1, 1.8]} rayShapeR={0.3} rayLength={0.55} springK={14000} dampingC={1800} rollingResistanceCoef={0.0002} steerWheel brakeWheel />
            <ShapeCastWheel name="main_l" position={[1.1, 0.1, -0.35]} rayShapeR={0.3} rayLength={0.55} springK={16000} dampingC={2000} rollingResistanceCoef={0.0002} brakeWheel />
            <ShapeCastWheel name="main_r" position={[-1.1, 0.1, -0.35]} rayShapeR={0.3} rayLength={0.55} springK={16000} dampingC={2000} rollingResistanceCoef={0.0002} brakeWheel />

            <ThrustPropeller
              name="tail_jet"
              maxThrust={8500}
              torqueRatio={0}
              propellerModelUpdate={false}
              position={[0, 0.45, -2.2]}
              rotation={[Math.PI / 2, 0, 0]}
            />
          </EcctrlVehicle>
          <TimeControl />
        </Physics>
      );
    }

    const renderer = await createPhysicsScene(<SpaceplaneRunwayRig />);
    try {
      const v = vehicleRef.current!;
      await stepFrames(renderer, 25, 1 / 60);
      let wheelsTouching = 0;
      const debugWheels: string[] = [];
      v.wheelsInfo.forEach((w) => {
        debugWheels.push(`${w.current.name}:rayPosY=${w.current.rayPos.y.toFixed(3)},hit=${Boolean(w.current.rayHit)}`);
        if (w.current.rayHit !== null) wheelsTouching++;
      });
      assert.equal(wheelsTouching, 3, `All 3 landing gear wheels should contact the runway (bodyY=${v.body.translation().y.toFixed(3)}, ${debugWheels.join("; ")})`);

      v.setMovement({ throttle: 1.0 });
      await stepFrames(renderer, 110, 1 / 60);
      v.setMovement({ throttle: 1.0, pitchBackward: true });
      await stepFrames(renderer, 35, 1 / 60);
      v.setMovement({ throttle: 1.0, pitchBackward: false });
      await stepFrames(renderer, 45, 1 / 60);

      assert.ok(v.currPos.y > 2.2, `Expected liftoff above runway (y > 2.2m above initial 0), got y=${v.currPos.y}`);
      assert.ok(v.currLinVel.length() > 18, `Expected airspeed > 18 m/s, got speed=${v.currLinVel.length()}`);

      v.setMovement({ throttle: 0.6, rollRight: true, pitchBackward: false });
      await stepFrames(renderer, 36, 1 / 60);
      // True Euler roll angle around body +Z (immune to climb pitch angle!)
      const computeRollAngle = () => {
        const horizRight = new THREE.Vector3(0, 1, 0).cross(v.bodyZAxis).normalize();
        const horizUp = v.bodyZAxis.clone().cross(horizRight).normalize();
        return Math.atan2(-v.bodyYAxis.dot(horizRight), v.bodyYAxis.dot(horizUp));
      };
      const bankRadDuring = computeRollAngle();
      assert.ok(bankRadDuring > 0.78, `Expected bank > 45 deg, got ${(bankRadDuring * 180 / Math.PI).toFixed(1)} deg`);

      const headingBeforeTurn = v.bodyZAxis.clone();
      v.setMovement({ throttle: 0.6, rollRight: false });
      await stepFrames(renderer, 60, 1 / 60);
      const bankRadHeld = computeRollAngle();
      assert.ok(Math.abs(bankRadHeld - bankRadDuring) < 0.28, "Bank must NOT snap back to horizon on neutral stick");
      assert.ok(headingBeforeTurn.angleTo(v.bodyZAxis) > 0.08, "Banked aircraft must carve a turn");

      v.setMovement({ throttle: 0, rollLeft: true });
      await stepFrames(renderer, 30, 1 / 60);
      const bankAfterGlideRoll = computeRollAngle();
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
            <CuboidCollider args={[1.5, 1.0, 2.0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="main_aft" maxThrust={1800} position={[0, 0, -1.3]} rotation={[Math.PI / 2, 0, 0]} />
            <ThrustPropeller torqueRatio={0} propellerModelUpdate={false} name="retro_fore" maxThrust={900} position={[0, 0, 1.3]} rotation={[-Math.PI / 2, 0, 0]} />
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

    const renderer = await createPhysicsScene(<SixDofPodRig />);
    try {
      const v = vehicleRef.current!;
      await stepFrames(renderer, 2, 1 / 60);

      let integratedYaw = 0;
      v.setMovement({ yawLeft: true });
      for (let step = 0; step < 120; step++) {
        await stepFrames(renderer, 1, 1 / 60);
        integratedYaw += v.currAngVel.y * (1 / 60);
      }
      assert.ok(integratedYaw > Math.PI * 2, `Expected > 360 deg yaw in 0g, got ${integratedYaw.toFixed(2)} rad`);

      v.setMovement({ yawLeft: false });
      await stepFrames(renderer, 60, 1 / 60);
      assert.ok(v.currAngVel.length() < 0.08, `Expected PD rate damping to arrest spin, got ${v.currAngVel.length()}`);

      v.body.setTranslation({ x: 0, y: 0, z: 0 }, true);
      v.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

      v.setMovement({ forward: true, strafeLeft: true, ascend: true });
      await stepFrames(renderer, 30, 1 / 60);
      assert.ok(v.currLinVel.x > 1.5 && v.currLinVel.y > 1.5 && v.currLinVel.z > 3.0);
    } finally {
      await renderer.unmount();
    }
  });
});
