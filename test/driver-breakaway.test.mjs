import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createRef } from "react";
import { CuboidCollider, RigidBody } from "@react-three/rapier";
import { createElement, mount, physics } from "./helpers/r3f.mjs";
import {
  DoorTransition,
  Ecctrl,
  EcctrlDriver,
  EcctrlOccupant,
  resolveVehicleDriverSockets,
  resolveVehicleSeats,
} from "../dist/index.js";
import { EcctrlCameraControls } from "../dist/camera.js";
import {
  EcctrlBreakawayJoint,
  EcctrlVehicle,
  ShapeCastWheel,
} from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";

test("driver: resolveVehicleDriverSockets reads canonical glTF Object3D nodes directly without sidecar JSON pose tables", () => {
  const carRoot = new THREE.Group();
  carRoot.name = "VehicleScene";

  const seat = new THREE.Object3D();
  seat.name = "Socket_Seat_Driver";
  seat.position.set(0.38, 0.42, 0.15);

  const exit = new THREE.Object3D();
  exit.name = "Socket_DriverExit";
  exit.position.set(1.42, 0.05, 0.12);

  const step = new THREE.Object3D();
  step.name = "Socket_Step_FL";
  step.position.set(0.86, 0.36, 0.04);

  const handle = new THREE.Object3D();
  handle.name = "IK_DoorHandle_FL";
  handle.position.set(0.95, 0.78, 0.44);

  const wheel = new THREE.Object3D();
  wheel.name = "steering_wheel";
  wheel.position.set(0.38, 0.72, 0.58);
  const handL = new THREE.Object3D();
  handL.name = "IK_Hand_Steer_L";
  handL.position.set(0.18, 0, 0);
  const handR = new THREE.Object3D();
  handR.name = "IK_Hand_Steer_R";
  handR.position.set(-0.18, 0, 0);
  wheel.add(handL, handR);

  carRoot.add(seat, exit, step, handle, wheel);

  const sockets = resolveVehicleDriverSockets(carRoot);
  assert.equal(sockets.driverSeat, seat);
  assert.equal(sockets.driverExit, exit);
  assert.equal(sockets.doorStep, step);
  assert.equal(sockets.doorHandle, handle);
  assert.equal(sockets.steeringWheel, wheel);
  assert.equal(sockets.handLeft, handL);
  assert.equal(sockets.handRight, handR);
  assert.ok(Math.abs(sockets.seatOffset[0] - 0.38) < 1e-6);
  assert.ok(Math.abs(sockets.exitOffset[0] - 1.42) < 1e-6);
  assert.ok(Math.abs(sockets.stepOffset[0] - 0.86) < 1e-6);
  assert.ok(Math.abs(sockets.handleOffset[2] - 0.44) < 1e-6);

  // DoorTransition smoothly opens door -> crosses threshold -> latches shut at 0 rad
  const dt = new DoorTransition("enter", sockets.exitOffset, sockets.seatOffset, sockets.handleOffset, sockets.stepOffset);
  assert.equal(dt.phase, "opening");
  dt.advance(0.15);
  assert.ok(dt.targetDoorAngle > 0.7, `door opens ahead of step-in (${dt.targetDoorAngle})`);
  assert.ok(dt.handleReachWeight > 0.3, `right hand reaches toward door handle (${dt.handleReachWeight})`);
  dt.advance(0.45);
  assert.equal(dt.phase, "sliding");
  assert.ok(dt.progress > 0.3 && dt.progress < 0.9);
  dt.advance(0.75);
  assert.equal(dt.done, true);
  assert.equal(dt.targetDoorAngle, 0);
  assert.equal(dt.progress, 1);
});

test("driver: <EcctrlDriver> coordinates foot -> door-open/threshold/latch -> seated steering wheel visual spin -> moving exit velocityAtPoint in useFrame", async () => {
  const charRef = createRef();
  const vehRef = createRef();
  const driverRef = createRef();
  const camControlsRef = createRef();
  const cameraTargetRef = createRef();

  // Build vehicle visual subtree with canonical sockets + steering_wheel
  const vehicleVisual = new THREE.Group();
  const seatSocket = new THREE.Object3D();
  seatSocket.name = "Socket_Seat_Driver";
  seatSocket.position.set(0.35, 0.45, 0.2);
  const exitSocket = new THREE.Object3D();
  exitSocket.name = "Socket_DriverExit";
  exitSocket.position.set(1.5, 0.2, 0.1);
  const steerWheel = new THREE.Object3D();
  steerWheel.name = "steering_wheel";
  steerWheel.position.set(0.35, 0.75, 0.65);
  vehicleVisual.add(seatSocket, exitSocket, steerWheel);

  const modeEdges = [];
  const doorSamples = [];
  let visualCallbacks = 0;
  let exitSpawnResult = null;

  function makeTree(mountWalkingChar) {
    const wheel = (extra, pos) =>
      createElement(ShapeCastWheel, {
        rayShapeR: 0.4,
        rayShapeH: 0.12,
        rayLength: 0.4,
        springK: 20000,
        dampingC: 2400,
        driveWheel: true,
        brakeWheel: true,
        showWheelModel: false,
        debug: false,
        ...extra,
        position: pos,
      });

    return physics(
      [
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [100, 0.5, 100] }),
        ),
        mountWalkingChar
          ? createElement(Ecctrl, {
              key: "walking-char",
              ref: charRef,
              position: exitSpawnResult ? exitSpawnResult.position : [1.8, 1.0, 0.1],
            })
          : null,
        createElement(
          EcctrlVehicle,
          {
            key: "car",
            ref: vehRef,
            position: [0, 1.0, 0],
            carConfig: { engineHorsepower: 350, steerRate: Math.PI * 6, maxSteerAngle: Math.PI / 6 },
          },
          createElement(CuboidCollider, { args: [0.9, 0.35, 1.9], density: 80 }),
          createElement("primitive", { object: vehicleVisual }),
          wheel({ steerWheel: true }, [0.85, 0, 1.35]),
          wheel({ steerWheel: true }, [-0.85, 0, 1.35]),
          wheel({}, [0.85, 0, -1.35]),
          wheel({}, [-0.85, 0, -1.35]),
        ),
        createElement(
          EcctrlDriver,
          {
            key: "driver",
            ref: driverRef,
            character: charRef,
            footOffset: [0, -0.3, 0],
            modelOffset: [0, -0.85, 0],
            cameraTarget: cameraTargetRef,
            onModeChange: (m) => modeEdges.push(m),
            onExitComplete: (spawn) => {
              exitSpawnResult = spawn;
            },
            onVisualUpdate: () => {
              visualCallbacks += 1;
            },
          },
          createElement("group", { name: "PilotMesh" }),
        ),
        createElement(EcctrlCameraControls, {
          key: "cam",
          ref: camControlsRef,
          makeDefault: true,
          perspective: "fps",
          target: cameraTargetRef,
        }),
      ],
      { gravity: [0, -9.81, 0] },
    );
  }

  const scene = await mount(makeTree(true));
  await scene.advance(30);
  const driver = driverRef.current;
  assert.equal(driver.mode, "foot");
  assert.equal(cameraTargetRef.current, charRef.current, "on foot cameraTarget points to EcctrlHandle");
  assert.ok(visualCallbacks >= 25, "onVisualUpdate runs in useFrame without React re-renders");

  // Give character active movement, then board vehicle: movement resets synchronously and door crossing begins
  charRef.current.setMovement({ forward: true, run: true });
  const enteredMode = driver.boardVehicle(vehRef.current, {
    vehicleScene: vehicleVisual,
    setDoorAngle: (angle, latched) => doorSamples.push({ angle, latched }),
  });
  assert.equal(enteredMode, "entering");
  assert.equal(charRef.current.input.forward, false, "boardVehicle resets outgoing character movement synchronously");
  assert.equal(driver.isTransitioning, true);

  // Unmount walking <Ecctrl> while inside the vehicle (just like the ecctrl example & Kolmo)
  await scene.update(makeTree(false));
  await scene.advance(15);
  assert.equal(cameraTargetRef.current, driver.mount, "during door crossing cameraTarget tracks the moving driver mount");
  assert.ok(doorSamples.some((s) => s.angle > 0.6 && s.latched === false), "door swings open during entry");

  // Complete entry transition (1.20 s total = 72 frames -> advance 65 more frames)
  await scene.advance(65);
  assert.equal(driver.mode, "seated");
  assert.equal(driver.isTransitioning, false);
  assert.equal(cameraTargetRef.current, vehRef.current, "once seated cameraTarget hands off to EcctrlVehicleHandle");
  assert.equal(doorSamples.at(-1).latched, true, "door latches shut on entry completion");

  // Drive and steer left: verify <EcctrlDriver> seats the character at Socket_Seat_Driver and spins steering_wheel visually
  vehRef.current.setMovement({ forward: true, steerLeft: true });
  await scene.advance(25);
  assert.ok(driver.visualState.steerAngle > 0.15, `live steerAngle telemetry sampled (${driver.visualState.steerAngle})`);
  assert.equal(driver.visualState.throttlePedal, 1);
  assert.ok(
    Math.abs(steerWheel.quaternion.z) > 0.15,
    `steering_wheel visual spins around column +Z from live wheelsInfo (qz=${steerWheel.quaternion.z.toFixed(3)})`,
  );
  const expectedSeatWorld = new THREE.Vector3(0.35, 0.45, 0.2)
    .applyQuaternion(vehRef.current.currQuat)
    .add(vehRef.current.currPos);
  assert.ok(
    driver.mount.position.distanceTo(expectedSeatWorld) < 0.02,
    `character mount tracks moving vehicle Socket_Seat_Driver in world space (err=${driver.mount.position.distanceTo(expectedSeatWorld)})`,
  );

  // Give the vehicle forward + yaw velocity and trigger exitVehicle: carries real body.velocityAtPoint
  vehRef.current.body.setLinvel({ x: 0, y: 0, z: 6 }, true);
  vehRef.current.body.setAngvel({ x: 0, y: 0.8, z: 0 }, true);
  driver.exitVehicle();
  assert.equal(driver.mode, "exiting");
  assert.equal(vehRef.current.input.forward, false, "exitVehicle synchronously clears vehicle throttle/steer");
  await scene.advance(80);

  assert.equal(driver.mode, "foot");
  assert.ok(exitSpawnResult, "onExitComplete fired with world exit spawn");
  // v_point = v_cm + omega x r = (0,0,6) + (0, 0.8, 0) x (1.5, *, *) -> vz ~ 6 - 1.2 = 4.8 (moving!)
  const exitSpeed = Math.hypot(
    exitSpawnResult.linearVelocity[0],
    exitSpawnResult.linearVelocity[1],
    exitSpawnResult.linearVelocity[2],
  );
  assert.ok(exitSpeed > 2.0, `exit spawn carries live Rapier velocityAtPoint (${exitSpeed.toFixed(2)} m/s)`);
  assert.deepEqual(modeEdges, ["entering", "seated", "exiting", "foot"]);

  await scene.unmount();
});

test("occupant: AI/NPC drives <EcctrlVehicle> autonomously while a human/NPC <EcctrlOccupant> boards, rides shotgun (Socket_Seat_FR / door FR), and exits mid-drive without zeroing AI throttle or steering", async () => {
  const vehRef = createRef();
  const passengerRef = createRef();

  const vehicleVisual = new THREE.Group();
  const driverSeat = new THREE.Object3D();
  driverSeat.name = "Socket_Seat_Driver";
  driverSeat.position.set(0.38, 0.45, 0.2);
  const shotgunSeat = new THREE.Object3D();
  shotgunSeat.name = "Socket_Seat_FR";
  shotgunSeat.position.set(-0.38, 0.45, 0.2);
  const shotgunExit = new THREE.Object3D();
  shotgunExit.name = "Socket_Exit_FR";
  shotgunExit.position.set(-1.45, 0.2, 0.2);
  const steerWheel = new THREE.Object3D();
  steerWheel.name = "steering_wheel";
  steerWheel.position.set(0.38, 0.75, 0.65);
  vehicleVisual.add(driverSeat, shotgunSeat, shotgunExit, steerWheel);

  const seats = resolveVehicleSeats(vehicleVisual);
  assert.equal(seats.length, 2, "discovers both driver and FR passenger seats");
  assert.equal(seats[0].role, "driver");
  assert.equal(seats[1].role, "passenger");
  assert.equal(seats[1].doorCode, "FR");

  const doorEvents = [];
  let passengerExitSpawn = null;
  const wheel = (extra, pos) =>
    createElement(ShapeCastWheel, {
      rayShapeR: 0.4,
      rayShapeH: 0.12,
      rayLength: 0.4,
      springK: 20000,
      dampingC: 2400,
      driveWheel: true,
      brakeWheel: true,
      showWheelModel: false,
      debug: false,
      ...extra,
      position: pos,
    });

  const scene = await mount(
    physics(
      [
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [200, 0.5, 200] }),
        ),
        // Autonomous AI car — zero driver <EcctrlOccupant> required to drive!
        createElement(
          EcctrlVehicle,
          {
            ref: vehRef,
            position: [0, 1.0, 0],
            carConfig: { engineHorsepower: 350, steerRate: Math.PI * 6, maxSteerAngle: Math.PI / 6 },
          },
          createElement(CuboidCollider, { args: [0.9, 0.35, 1.9], density: 80 }),
          createElement("primitive", { object: vehicleVisual }),
          wheel({ steerWheel: true }, [0.85, 0, 1.35]),
          wheel({ steerWheel: true }, [-0.85, 0, 1.35]),
          wheel({}, [0.85, 0, -1.35]),
          wheel({}, [-0.85, 0, -1.35]),
        ),
        createElement(
          EcctrlOccupant,
          {
            ref: passengerRef,
            defaultRole: "passenger",
            onExitComplete: (spawn) => {
              passengerExitSpawn = spawn;
            },
          },
          createElement("group", { name: "PassengerMesh" }),
        ),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );

  await scene.advance(30);
  // AI starts driving the car with zero human mounted
  vehRef.current.setMovement({ forward: true, joystickL: { x: -0.25, y: 0.9 } });
  await scene.advance(45);
  assert.ok(vehRef.current.currLinVel.length() > 0.5, `AI drives <EcctrlVehicle> autonomously with zero human driver mounted (v=${vehRef.current.currLinVel.length().toFixed(2)} m/s)`);

  // Passenger hops into right-hand shotgun seat (`seat: "passenger_fr"`) while AI is actively driving!
  passengerRef.current.boardVehicle(vehRef.current, {
    seat: "passenger_fr",
    vehicleScene: vehicleVisual,
    setDoorAngle: (angle, latched, doorCode) => doorEvents.push({ angle, latched, doorCode }),
  });
  assert.equal(passengerRef.current.role, "passenger");
  assert.equal(passengerRef.current.canDriveVehicle, false, "passenger never claims vehicle driving authority");
  assert.equal(vehRef.current.input.forward, true, "boarding as passenger does NOT reset AI driver's forward throttle");
  assert.equal(vehRef.current.input.joystickL.y, 0.9, "boarding as passenger preserves AI driver's analog stick");

  await scene.advance(80);
  assert.equal(passengerRef.current.mode, "seated");
  assert.equal(passengerRef.current.visualState.controlsReachWeight, 0, "passenger does not reach for steering wheel");
  assert.ok(doorEvents.every((e) => e.doorCode === "FR"), "passenger opens/latches right-hand FR door, not driver FL door");

  // Verify passenger rides at right-side Socket_Seat_FR (-0.38, 0.45, 0.2) in moving vehicle world space
  const expectedShotgunWorld = new THREE.Vector3(-0.38, 0.45, 0.2)
    .applyQuaternion(vehRef.current.currQuat)
    .add(vehRef.current.currPos);
  assert.ok(
    passengerRef.current.mount.position.distanceTo(expectedShotgunWorld) < 0.03,
    `passenger tracks right-side Socket_Seat_FR in world space (err=${passengerRef.current.mount.position.distanceTo(expectedShotgunWorld)})`,
  );

  // Passenger bails out mid-drive -> AI keeps driving uninterrupted, passenger inherits right-side velocityAtPoint
  passengerRef.current.exitVehicle();
  assert.equal(vehRef.current.input.forward, true, "passenger exiting does NOT cut AI driver's throttle");
  await scene.advance(80);
  assert.equal(passengerRef.current.mode, "foot");
  assert.ok(passengerExitSpawn, "passenger exit spawn computed on right-hand FR side");
  assert.ok(
    Math.hypot(...passengerExitSpawn.linearVelocity) > 2.0,
    "bailing passenger inherits live right-door velocityAtPoint while AI car keeps rolling",
  );

  await scene.unmount();
});

test("breakaway & multi-vehicle assembly filter: 3 vehicles coexist without clobbering useFilterContactPair, Car B wheels hit Car A doors while Car A wheels ignore own doors, and hinged unlatch + fixed/hinged sever work on real Rapier ImpulseJoints", async () => {
  const carARef = createRef();
  const carADoorBodyRef = createRef();
  const carABumperBodyRef = createRef();
  const carADoorJointRef = createRef();
  const carABumperJointRef = createRef();

  const carBRef = createRef();
  const carBDoorBodyRef = createRef();
  const carBDoorJointRef = createRef();

  const carCRef = createRef();
  const carCDoorBodyRef = createRef();
  const carCDoorJointRef = createRef();

  function makeCar({
    pos,
    vehRef,
    doorBodyRef,
    doorJointRef,
    bumperBodyRef,
    bumperJointRef,
  }) {
    const wheel = (wPos) =>
      createElement(ShapeCastWheel, {
        position: wPos,
        rayShapeR: 0.4,
        rayShapeH: 0.12,
        rayLength: 0.5,
        springK: 18000,
        dampingC: 2200,
        driveWheel: true,
        brakeWheel: true,
        showWheelModel: false,
        debug: false,
      });

    const vehicleBodyProxy = {
      get current() {
        return vehRef.current?.body ?? null;
      },
    };

    return createElement(
      "group",
      null,
      createElement(
        EcctrlVehicle,
        { ref: vehRef, position: pos },
        createElement(CuboidCollider, { args: [0.9, 0.35, 1.8], density: 150 }),
        // Place front-left wheel overlapping the door's X/Z region so self-ray exclusion is directly exercised
        wheel([0.9, 0, 0.8]),
        wheel([-0.9, 0, 0.8]),
        wheel([0.9, 0, -1.2]),
        wheel([-0.9, 0, -1.2]),
      ),
      // Intentional overlap with chassis collider (x=0.85 overlaps chassis half-width 0.9):
      // if useFilterContactPair were clobbered by another vehicle, this overlapping door would explode the car!
      createElement(
        RigidBody,
        {
          ref: doorBodyRef,
          type: "dynamic",
          colliders: false,
          position: [pos[0] + 0.85, pos[1] + 0.1, pos[2] + 0.3],
          onContactForce: (payload) => doorJointRef.current?.handleContactForce(payload),
        },
        createElement(CuboidCollider, { args: [0.25, 0.3, 0.7], density: 40 }),
      ),
      createElement(EcctrlBreakawayJoint, {
        ref: doorJointRef,
        parentBody: vehicleBodyProxy,
        childBody: doorBodyRef,
        kind: "revolute",
        anchorA: [0.85, 0.1, 1.0],
        anchorB: [0, 0, 0.7],
        axis: [0, 1, 0],
        limits: [-0.01, 1.1],
        initiallyLatched: true,
        latchImpulseNs: 120,
        breakImpulseNs: 450,
        damageGraceSec: 0.1,
        wheelRayClearDelaySec: 0.15,
      }),
      bumperBodyRef &&
        createElement(
          RigidBody,
          {
            ref: bumperBodyRef,
            type: "dynamic",
            colliders: false,
            position: [pos[0], pos[1] - 0.05, pos[2] + 1.85],
            onContactForce: (payload) => bumperJointRef.current?.handleContactForce(payload),
          },
          createElement(CuboidCollider, { args: [0.9, 0.2, 0.2], density: 35 }),
        ),
      bumperBodyRef &&
        createElement(EcctrlBreakawayJoint, {
          ref: bumperJointRef,
          parentBody: vehicleBodyProxy,
          childBody: bumperBodyRef,
          kind: "fixed",
          anchorA: [0, -0.05, 1.85],
          anchorB: [0, 0, 0],
          breakImpulseNs: 300,
          damageGraceSec: 0.1,
          wheelRayClearDelaySec: 0.15,
        }),
    );
  }

  const scene = await mount(
    physics(
      [
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [100, 0.5, 100] }),
        ),
        makeCar({
          pos: [0, 1.0, 0],
          vehRef: carARef,
          doorBodyRef: carADoorBodyRef,
          doorJointRef: carADoorJointRef,
          bumperBodyRef: carABumperBodyRef,
          bumperJointRef: carABumperJointRef,
        }),
        makeCar({
          pos: [6, 1.0, 0],
          vehRef: carBRef,
          doorBodyRef: carBDoorBodyRef,
          doorJointRef: carBDoorJointRef,
        }),
        makeCar({
          pos: [-6, 1.0, 0],
          vehRef: carCRef,
          doorBodyRef: carCDoorBodyRef,
          doorJointRef: carCDoorJointRef,
        }),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );

  // 1. Settle all 3 multi-body vehicles: NONE of the 3 cars may blow apart from overlapping intra-assembly doors/bumpers
  await scene.advance(45);
  for (const [label, ref] of [
    ["Car A", carARef],
    ["Car B", carBRef],
    ["Car C", carCRef],
  ]) {
    const v = ref.current.currLinVel.length();
    assert.ok(
      v < 0.15,
      `${label} settled cleanly with zero intra-assembly self-collision clobbering across 3 cars (speed=${v.toFixed(3)} m/s)`,
    );
    // Own wheels never raycast-hit own overlapping door
    for (const w of ref.current.wheelsInfo.values()) {
      assert.notEqual(
        w.current.rayHitBody?.handle,
        carADoorBodyRef.current.handle,
        `${label} wheel does not hit Car A's attached door`,
      );
    }
  }

  // 2. Position Car B directly above Car A's attached door: Car B's ShapeCastWheels MUST hit Car A's door (no global excludeVehicleRay!)
  carBRef.current.body.setTranslation({ x: 0.0, y: 1.55, z: -0.45 }, true);
  carBRef.current.body.wakeUp();
  await scene.advance(3);
  const carBFLWheel = [...carBRef.current.wheelsInfo.values()][0].current;
  assert.equal(
    carBFLWheel.rayHitBody?.handle,
    carADoorBodyRef.current.handle,
    "Car B's ShapeCastWheel collides with Car A's attached door (per-assembly wheel exclusion, not global)",
  );
  // Move Car B back to its lane
  carBRef.current.body.setTranslation({ x: 6, y: 1.0, z: 0 }, true);
  carBRef.current.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  carBRef.current.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

  // 3. Moderate 180 N*s impact on Car A's latched revolute door -> unlatches without severing
  assert.equal(carADoorJointRef.current.isLatched, true);
  carADoorJointRef.current.applyImpact(180, [-1, 0, 0]);
  await scene.advance(2);
  assert.equal(carADoorJointRef.current.isUnlatched, true, "180 N*s pops door latch open");
  assert.equal(carADoorJointRef.current.isSevered, false, "hinge stays attached below breakImpulseNs");

  // 4. Heavy 380 N*s impact on Car A's fixed front bumper -> severs fixed ImpulseJoint cleanly outside world.step()
  assert.equal(carABumperJointRef.current.isSevered, false);
  carABumperJointRef.current.applyImpact(380, [0, 0, -1]);
  await scene.advance(30);
  assert.equal(carABumperJointRef.current.isSevered, true, "380 N*s severs fixed bumper ImpulseJoint");
  assert.equal(carABumperJointRef.current.joint, null);
  const bumperDist = new THREE.Vector3()
    .copy(carABumperBodyRef.current.translation())
    .distanceTo(carARef.current.currPos);
  assert.ok(bumperDist > 1.92, `severed fixed bumper separates as independent Rapier dynamic body (dist=${bumperDist.toFixed(2)} m)`);

  // 5. Heavy 600 N*s impact on Car A's revolute door -> severs hinge, keeps 0.15 s arch clearance, then allows own wheels to run over it
  carADoorJointRef.current.applyImpact(600, [-1, 0, 0]);
  await scene.advance(2);
  assert.equal(carADoorJointRef.current.isSevered, true, "600 N*s severs revolute door ImpulseJoint");

  // Advance past 0.15 s (12 frames at 60 Hz) and place severed door flat under Car A's front-left wheel
  await scene.advance(14);
  const flWheelPos = [...carARef.current.wheelsInfo.values()][0].current.rayPos;
  carADoorBodyRef.current.setTranslation({ x: flWheelPos.x, y: flWheelPos.y - 0.35, z: flWheelPos.z }, true);
  carADoorBodyRef.current.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  carARef.current.body.wakeUp();
  await scene.advance(2);
  assert.equal(
    [...carARef.current.wheelsInfo.values()][0].current.rayHitBody?.handle,
    carADoorBodyRef.current.handle,
    "after 0.15 s arch clearance, Car A's own ShapeCastWheels can run right over its severed door",
  );

  await scene.unmount();
});
