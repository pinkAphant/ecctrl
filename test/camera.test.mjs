import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { act, createRef } from "react";
import { useThree } from "@react-three/fiber";
import { RigidBody, CuboidCollider } from "@react-three/rapier";
import { createElement, mount, physics } from "./helpers/r3f.mjs";
import { Ecctrl } from "../dist/index.js";
import { EcctrlCameraControls } from "../dist/camera.js";
import { EcctrlVehicle, ShapeCastWheel } from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";

function createMockDomElement() {
  const target = new EventTarget();
  return {
    style: {},
    clientWidth: 1280,
    clientHeight: 720,
    setAttribute() {},
    removeAttribute() {},
    getAttribute() {
      return null;
    },
    focus() {},
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720, x: 0, y: 0 };
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    ownerDocument: {
      pointerLockElement: null,
      addEventListener() {},
      removeEventListener() {},
    },
  };
}

test("camera: bare <EcctrlCameraControls makeDefault /> stays backwards-compatible, setEyePosition holds exact eye across update(), and setUp handles 180-degree flips without NaN", async () => {
  const camControlsRef = createRef();
  let camera = null;
  function GrabCamera() {
    camera = useThree((s) => s.camera);
    return null;
  }

  const scene = await mount(
    createElement(
      "group",
      null,
      createElement(GrabCamera),
      createElement(EcctrlCameraControls, { ref: camControlsRef, makeDefault: true }),
    ),
  );
  await scene.advance(2);
  const controls = camControlsRef.current;
  assert.ok(controls, "EcctrlCameraControls exposes handle ref");
  const initialLayerMask = camera.layers.mask;

  // setEyePosition keeps camera.position locked across subsequent controls.update(dt) ticks
  controls.setEyePosition(1.25, 1.62, -3.5);
  controls.update(1 / 60);
  assert.ok(
    camera.position.distanceTo(new THREE.Vector3(1.25, 1.62, -3.5)) < 1e-6,
    "setEyePosition preserves exact eye coordinates across controls.update(dt)",
  );
  controls.clearEyePosition();

  // Exact 180-degree antiparallel gravity flip: (0, 1, 0) -> (0, -1, 0) -> (0, 1, 0) + diagonal flip
  controls.setUp(new THREE.Vector3(0, -1, 0));
  controls.update(1 / 60);
  assert.ok(
    Number.isFinite(camera.position.x) &&
      Number.isFinite(camera.position.y) &&
      Number.isFinite(camera.position.z) &&
      Number.isFinite(camera.quaternion.x) &&
      Number.isFinite(camera.quaternion.y) &&
      Number.isFinite(camera.quaternion.z) &&
      Number.isFinite(camera.quaternion.w),
    "180-degree antiparallel setUp produces finite camera pose with zero NaNs",
  );
  const worldUpFromControlSpace = new THREE.Vector3(0, 1, 0).applyQuaternion(controls._yAxisUpSpaceInverse);
  assert.ok(
    worldUpFromControlSpace.distanceTo(new THREE.Vector3(0, -1, 0)) < 1e-5,
    `180-degree setUp maps control +Y to world -Y (got ${worldUpFromControlSpace.toArray()})`,
  );

  // Flip 180 degrees along an arbitrary diagonal axis
  const diagUp = new THREE.Vector3(1, -1, 1).normalize();
  controls.setUp(diagUp);
  controls.setUp(diagUp.clone().negate());
  controls.update(1 / 60);
  const afterDiagFlip = new THREE.Vector3(0, 1, 0).applyQuaternion(controls._yAxisUpSpaceInverse);
  assert.ok(
    afterDiagFlip.distanceTo(diagUp.clone().negate()) < 1e-5,
    "arbitrary 180-degree diagonal setUp preserves exact inverted up axis",
  );
  assert.equal(camera.layers.mask, initialLayerMask, "bare EcctrlCameraControls leaves camera.layers untouched");

  await scene.unmount();
});

test("camera: native FPS + TPS rig handles eyeSocket + neck-pivot orbit, VRM layers, zoomToFirstPerson, and vehicle cockpit delta-yaw (even while freelooking) / TPS chase", async () => {
  const charRef = createRef();
  const vehicleRef = createRef();
  const camControlsRef = createRef();
  const headBoneRef = createRef();
  const eyeSocketRef = createRef();
  const mockDom = createMockDomElement();
  const firstPersonBodyMesh = new THREE.Mesh();
  firstPersonBodyMesh.layers.set(9);
  const thirdPersonHeadMesh = new THREE.Mesh();
  thirdPersonHeadMesh.layers.set(10);
  let camera = null;
  function GrabCamera() {
    camera = useThree((s) => s.camera);
    return null;
  }

  const perspectiveChanges = [];
  function rigScene({
    perspective,
    targetRef = charRef,
    zoomToFirstPerson = false,
  } = {}) {
    return physics(
      [
        createElement(GrabCamera),
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [100, 0.5, 100] }),
        ),
        createElement(
          Ecctrl,
          { ref: charRef, position: [0, 1.2, 0] },
          createElement(
            "group",
            { ref: headBoneRef, name: "Head", position: [0, 0.55, 0] },
            createElement("group", { ref: eyeSocketRef, name: "DriverEye", position: [0, 0.03, 0.12] }),
          ),
        ),
        createElement(
          EcctrlVehicle,
          { ref: vehicleRef, position: [8, 1.2, 0] },
          createElement(CuboidCollider, { args: [1, 0.4, 2] }),
          createElement(ShapeCastWheel, { position: [0.9, 0, 1.5], driveWheel: true, steerWheel: true, showWheelModel: false, debug: false }),
          createElement(ShapeCastWheel, { position: [-0.9, 0, 1.5], driveWheel: true, steerWheel: true, showWheelModel: false, debug: false }),
          createElement(ShapeCastWheel, { position: [0.9, 0, -1.5], driveWheel: true, showWheelModel: false, debug: false }),
          createElement(ShapeCastWheel, { position: [-0.9, 0, -1.5], driveWheel: true, showWheelModel: false, debug: false }),
        ),
        createElement(EcctrlCameraControls, {
          ref: camControlsRef,
          domElement: mockDom,
          makeDefault: true,
          perspective,
          zoomToFirstPerson,
          firstPersonThreshold: 0.55,
          tpsDistance: 3.2,
          tpsMinDistance: 1.6,
          target: targetRef,
          eyeSocket: eyeSocketRef,
          firstPersonLayer: 9,
          thirdPersonOnlyLayer: 10,
          colliderMeshes: [new THREE.Mesh()],
          onPerspectiveChange: (next) => perspectiveChanges.push(next),
        }),
      ],
      { gravity: [0, -9.81, 0] },
    );
  }

  // 1. Mount in FPS mode on character
  const scene = await mount(rigScene({ perspective: "fps", targetRef: charRef }));
  await scene.advance(30);
  const controls = camControlsRef.current;

  assert.ok(controls.minDistance >= 1e-4, `FPS minDistance stays >= 1e-4 (got ${controls.minDistance})`);
  assert.ok(controls._spherical.radius >= 1e-4, `FPS _spherical.radius stays >= 1e-4 (got ${controls._spherical.radius})`);
  assert.equal(controls.smoothTime, 0, "FPS sets smoothTime = 0 for zero translation lag");
  assert.equal(controls.colliderMeshes.length, 0, "FPS suppresses colliderMeshes");
  assert.equal(controls.touches.two, 0, "FPS suppresses 2-finger dolly/truck");
  assert.ok(camera.layers.isEnabled(0) && camera.layers.isEnabled(9), "FPS enables layer 0 and firstPersonLayer (9)");
  assert.equal(camera.layers.isEnabled(10), false, "FPS disables thirdPersonOnlyLayer (10)");
  assert.equal(camera.layers.test(firstPersonBodyMesh.layers), true, "FPS renders headless firstPersonLayer mesh");
  assert.equal(camera.layers.test(thirdPersonHeadMesh.layers), false, "FPS culls thirdPersonOnlyLayer head mesh");

  // Align camera look with character +Z and verify exact 0.000 m eyeSocket placement even after controls.update(1/60)
  controls.rotateTo(Math.PI, Math.PI / 2, false);
  await scene.advance(1);
  const eyeWorld = new THREE.Vector3();
  eyeSocketRef.current.updateWorldMatrix(true, false);
  eyeSocketRef.current.getWorldPosition(eyeWorld);
  controls.update(1 / 60);
  assert.ok(
    camera.position.distanceTo(eyeWorld) < 1e-6,
    `FPS camera stays locked to exact 0.000 m eyeSocket world pos even across controls.update(dt) (err=${camera.position.distanceTo(eyeWorld)})`,
  );

  // Rotate look 90 degrees left (shoulder check): camera position orbits around Head bone center
  const headWorld = new THREE.Vector3();
  headBoneRef.current.getWorldPosition(headWorld);
  controls.rotateTo(Math.PI + Math.PI / 2, Math.PI / 2, false);
  await scene.advance(1);
  const offsetFromHead = camera.position.clone().sub(headWorld);
  assert.ok(
    Math.abs(offsetFromHead.x - 0.12) < 0.01 && Math.abs(offsetFromHead.z) < 0.01,
    `90-deg shoulder check orbits eye around head pivot (offset=${offsetFromHead.toArray().map((n) => n.toFixed(3))})`,
  );

  // 2. Switch to TPS mode: verify layers toggle, TOUCH_DOLLY enabled (no TRUCK), and orbit boom distance
  await scene.update(rigScene({ perspective: "tps", targetRef: charRef }));
  await scene.advance(5);
  assert.ok(camera.layers.isEnabled(0) && camera.layers.isEnabled(10), "TPS enables layer 0 and thirdPersonOnlyLayer (10)");
  assert.equal(camera.layers.isEnabled(9), false, "TPS disables firstPersonLayer (9)");
  assert.equal(camera.layers.test(thirdPersonHeadMesh.layers), true, "TPS renders full thirdPersonOnlyLayer mesh");
  assert.equal(camera.layers.test(firstPersonBodyMesh.layers), false, "TPS culls headless firstPersonLayer mesh");
  assert.equal(controls.touches.two, 1024, "TPS uses TOUCH_DOLLY (no TRUCK drift)");
  assert.ok(controls.distance > 3.0, `TPS restores orbit boom distance (${controls.distance})`);

  // 3. Uncontrolled zoomToFirstPerson: dolly below firstPersonThreshold -> FPS, wheel-out exits to TPS
  await scene.update(rigScene({ perspective: undefined, targetRef: charRef, zoomToFirstPerson: true }));
  await scene.advance(2);
  controls.dollyTo(0.3, false);
  await scene.advance(2);
  assert.equal(perspectiveChanges.at(-1), "fps", "dollying below firstPersonThreshold transitions to fps");
  assert.equal(camera.layers.isEnabled(9), true);

  const ACTION = controls.constructor.ACTION;
  controls.mouseButtons.wheel = ACTION.NONE;
  await act(async () => {
    const wheelIgnored = new Event("wheel");
    wheelIgnored.deltaY = 120;
    mockDom.dispatchEvent(wheelIgnored);
  });
  await scene.advance(2);
  assert.equal(perspectiveChanges.at(-1), "fps", "wheel-out is ignored when mouseButtons.wheel === ACTION.NONE");

  controls.mouseButtons.wheel = ACTION.DOLLY;
  await act(async () => {
    const wheelOut = new Event("wheel");
    wheelOut.deltaY = 120;
    mockDom.dispatchEvent(wheelOut);
  });
  await scene.advance(2);
  assert.equal(perspectiveChanges.at(-1), "tps", "DOM wheel-out transitions back to tps when mouseButtons.wheel === ACTION.DOLLY");
  assert.ok(controls.distance >= 1.55, `wheel-out restores tpsMinDistance (${controls.distance})`);

  // Programmatic dolly(-1) in fps transitions back to tps
  controls.dollyTo(0.3, false);
  await scene.advance(2);
  assert.equal(perspectiveChanges.at(-1), "fps");
  await act(async () => {
    await controls.dolly(-1, false);
  });
  await scene.advance(2);
  assert.equal(perspectiveChanges.at(-1), "tps", "programmatic dolly(-1) in fps transitions back to tps");

  // 4. Vehicle FPS delta-yaw cockpit follow carries seat frame even while driver freelooks simultaneously
  await scene.update(rigScene({ perspective: "fps", targetRef: vehicleRef }));
  await scene.advance(5);
  const azBeforeTurn = controls.azimuthAngle;
  // Simultaneous +15 deg driver freelook AND +30 deg vehicle chassis yaw -> total +45 deg
  controls.rotate(Math.PI / 12, 0, false);
  const yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 6);
  vehicleRef.current.body.setRotation(yawQuat, true);
  await scene.advance(1);
  assert.ok(
    Math.abs((controls.azimuthAngle - azBeforeTurn) - (Math.PI / 12 + Math.PI / 6)) < 0.02,
    `FPS vehicle cockpit delta-yaw carries seat frame even during simultaneous freelook (delta=${controls.azimuthAngle - azBeforeTurn})`,
  );

  // Switch to TPS on the rotated vehicle; idle chase alignment pulls toward vehicle heading after manual cooldown
  await scene.update(rigScene({ perspective: "tps", targetRef: vehicleRef }));
  await scene.advance(2);
  controls.rotateTo(controls.azimuthAngle + 1.0, 1.3, false);
  await scene.advance(110);
  const camFwd = camera.getWorldDirection(new THREE.Vector3());
  camFwd.y = 0;
  camFwd.normalize();
  const vehFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(yawQuat);
  assert.ok(
    camFwd.angleTo(vehFwd) < 0.2,
    `TPS idle chase alignment converges behind vehicle heading (remaining angle=${camFwd.angleTo(vehFwd).toFixed(3)} rad)`,
  );

  await scene.unmount();
  assert.equal(camera.layers.mask, 1, "unmounting EcctrlCameraControls restores original camera.layers.mask");
});
