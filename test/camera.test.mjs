import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { act, createRef } from "react";
import { useThree } from "@react-three/fiber";
import { RigidBody, CuboidCollider } from "@react-three/rapier";
import { createElement, mount, physics } from "./helpers/r3f.mjs";
import { Ecctrl } from "../dist/index.js";
import { DEFAULT_LOOK_RADIANS_PER_PIXEL, EcctrlCameraControls } from "../dist/camera.js";
import { useInputStore } from "../dist/input.js";
import { EcctrlVehicle, ShapeCastWheel } from "../dist/vehicle.js";
import { TimeControl } from "../dist/time.js";

function createMockDomElement(width = 1280, height = 720) {
  const target = new EventTarget();
  const docTarget = new EventTarget();
  const el = {
    style: {},
    clientWidth: width,
    clientHeight: height,
    setAttribute() {},
    removeAttribute() {},
    getAttribute() {
      return null;
    },
    focus() {},
    getBoundingClientRect() {
      return {
        left: 0,
        top: 0,
        width: el.clientWidth,
        height: el.clientHeight,
        right: el.clientWidth,
        bottom: el.clientHeight,
        x: 0,
        y: 0,
      };
    },
    requestPointerLock() {
      doc.pointerLockElement = el;
      doc.dispatchEvent(new Event("pointerlockchange"));
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    ownerDocument: null,
  };
  const doc = {
    pointerLockElement: null,
    exitPointerLock() {
      doc.pointerLockElement = null;
      doc.dispatchEvent(new Event("pointerlockchange"));
    },
    addEventListener: docTarget.addEventListener.bind(docTarget),
    removeEventListener: docTarget.removeEventListener.bind(docTarget),
    dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
  };
  el.ownerDocument = doc;
  return el;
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

test("camera: native FPS + TPS rig auto-syncs character lockForward, shields standing FPS from idle head-bob while keeping seated eyeSocket + neck-pivot orbit, VRM layers, zoomToFirstPerson, and vehicle cockpit delta-yaw", async () => {
  const charRef = createRef();
  const vehicleRef = createRef();
  const camControlsRef = createRef();
  const seatMountRef = createRef();
  const headBoneRef = createRef();
  const eyeSocketRef = createRef();
  const modelVisualRef = createRef();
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
    useCharacterEyeSocket = false,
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
          createElement("group", { ref: modelVisualRef, name: "AvatarModel" }),
        ),
        createElement(
          "group",
          { ref: seatMountRef, position: [0, 1.2, 0] },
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
          useCharacterEyeSocket,
          eyeOffset: 0.62,
          hideModelInFirstPerson: modelVisualRef,
          firstPersonLayer: 9,
          thirdPersonOnlyLayer: 10,
          colliderMeshes: [new THREE.Mesh()],
          onPerspectiveChange: (next) => perspectiveChanges.push(next),
        }),
      ],
      { gravity: [0, -9.81, 0] },
    );
  }

  // 1. Mount in FPS mode on character (`EcctrlHandle`)
  const scene = await mount(rigScene({ perspective: "fps", targetRef: charRef }));
  await scene.advance(45);
  const controls = camControlsRef.current;

  assert.equal(charRef.current.lockForward, true, "FPS auto-syncs target.setLockForward(true) on EcctrlHandle");
  assert.equal(modelVisualRef.current.visible, false, "hideModelInFirstPerson hides character model in FPS");
  assert.ok(controls.minDistance >= 1e-4, `FPS minDistance stays >= 1e-4 (got ${controls.minDistance})`);
  assert.ok(controls._spherical.radius >= 1e-4, `FPS _spherical.radius stays >= 1e-4 (got ${controls._spherical.radius})`);
  assert.equal(controls.smoothTime, 0, "FPS sets smoothTime = 0 for zero translation lag");
  assert.equal(controls.colliderMeshes.length, 0, "FPS suppresses colliderMeshes");
  assert.equal(controls.touches.two, 0, "FPS suppresses 2-finger dolly/truck");
  assert.ok(camera.layers.isEnabled(0) && camera.layers.isEnabled(9), "FPS enables layer 0 and firstPersonLayer (9)");
  assert.equal(camera.layers.isEnabled(10), false, "FPS disables thirdPersonOnlyLayer (10)");
  assert.equal(camera.layers.test(firstPersonBodyMesh.layers), true, "FPS renders headless firstPersonLayer mesh");
  assert.equal(camera.layers.test(thirdPersonHeadMesh.layers), false, "FPS culls thirdPersonOnlyLayer head mesh");

  // Standing FPS idle stability: oscillate animated Head bone by +/-0.05 m while eyeSocket is passed —
  // on-foot camera must stay pinned to capsule origin + up * eyeOffset with 0.000 m animation wobble.
  const settledCapsuleT = charRef.current.body.translation();
  const expectedFootEye = new THREE.Vector3(settledCapsuleT.x, settledCapsuleT.y + 0.62, settledCapsuleT.z);
  headBoneRef.current.position.set(0.04, 0.59, -0.03);
  await scene.advance(1);
  assert.ok(
    camera.position.distanceTo(expectedFootEye) < 1e-4,
    `on-foot FPS ignores animated head eyeSocket wobble and holds exact capsule + eyeOffset (err=${camera.position.distanceTo(expectedFootEye)})`,
  );
  headBoneRef.current.position.set(0, 0.55, 0);

  // Target Object3D seat mount (transition/seated rig): eyeSocket + neck-pivot shoulder-check orbit are live
  await scene.update(rigScene({ perspective: "fps", targetRef: seatMountRef }));
  await scene.advance(2);
  controls.rotateTo(Math.PI, Math.PI / 2, false);
  await scene.advance(1);
  const eyeWorld = new THREE.Vector3();
  eyeSocketRef.current.updateWorldMatrix(true, false);
  eyeSocketRef.current.getWorldPosition(eyeWorld);
  controls.update(1 / 60);
  assert.ok(
    camera.position.distanceTo(eyeWorld) < 1e-6,
    `seated Object3D FPS camera stays locked to exact 0.000 m eyeSocket world pos across controls.update(dt) (err=${camera.position.distanceTo(eyeWorld)})`,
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

  // 2. Switch to TPS mode on character: verify lockForward auto-clears, model restores visible, layers toggle, and boom distance restores
  await scene.update(rigScene({ perspective: "tps", targetRef: charRef }));
  await scene.advance(5);
  assert.equal(charRef.current.lockForward, false, "TPS auto-syncs target.setLockForward(false) on EcctrlHandle");
  assert.equal(modelVisualRef.current.visible, true, "hideModelInFirstPerson restores character model visible in TPS");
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
  assert.equal(charRef.current.lockForward, true, "dolly-into-FPS auto-syncs lockForward=true");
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
  assert.equal(charRef.current.lockForward, false, "wheel-out to TPS auto-syncs lockForward=false");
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

test("camera: unified lookRadiansPerPixel across Pointer Lock + drag, multi-event pointermove accumulation, resize invariance, useInputStore lookSensitivity/invertY, and rotating platform follow", async () => {
  useInputStore.getState().resetBindings();
  const mockDom = createMockDomElement(1280, 720);
  const camControlsRef = createRef();
  const charRef = createRef();
  const platformRef = createRef();
  let r3fSetSize = null;
  function GrabSetSize() {
    r3fSetSize = useThree((s) => s.setSize);
    return null;
  }

  const scene = await mount(
    physics(
      [
        createElement(GrabSetSize),
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          {
            ref: platformRef,
            type: "kinematicVelocity",
            colliders: false,
            position: [0, -0.5, 0],
          },
          createElement(CuboidCollider, { args: [50, 0.5, 50] }),
        ),
        createElement(Ecctrl, { ref: charRef, position: [0, 1.0, 0] }),
        createElement(EcctrlCameraControls, {
          ref: camControlsRef,
          domElement: mockDom,
          makeDefault: true,
          perspective: "fps",
          target: charRef,
          pointerLockOnClick: "fps",
        }),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );

  await scene.advance(30);
  const controls = camControlsRef.current;
  controls.rotateTo(0, Math.PI / 2, false);
  await scene.advance(1);

  // 1. Click canvas in FPS -> auto locks pointer; 3 intra-frame pointermove events accumulate without dropping samples
  await act(async () => {
    const click = new Event("click");
    click.button = 0;
    mockDom.dispatchEvent(click);
  });
  assert.equal(controls.isPointerLocked, true, "pointerLockOnClick='fps' locks pointer on primary canvas click");

  const startAz = controls.azimuthAngle;
  const startPol = controls.polarAngle;
  for (let i = 0; i < 3; i++) {
    const ev = new Event("pointermove");
    ev.movementX = 50; // total +150 px right -> -150 * 0.004 = -0.6 rad azimuth
    ev.movementY = 20; // total +60 px down -> +60 * 0.004 = +0.24 rad polar (pitches downward in Three.js spherical phi!)
    mockDom.ownerDocument.dispatchEvent(ev);
  }
  await scene.advance(1);
  const expectedAzDelta = -150 * DEFAULT_LOOK_RADIANS_PER_PIXEL;
  const expectedPolDelta = 60 * DEFAULT_LOOK_RADIANS_PER_PIXEL;
  assert.ok(
    Math.abs((controls.azimuthAngle - startAz) - expectedAzDelta) < 1e-5,
    `3 intra-frame pointermove events accumulate exact horizontal rad/px (got ${controls.azimuthAngle - startAz}, expected ${expectedAzDelta})`,
  );
  assert.ok(
    Math.abs((controls.polarAngle - startPol) - expectedPolDelta) < 1e-5,
    `equal horizontal & vertical sensitivity (got ${controls.polarAngle - startPol}, expected ${expectedPolDelta})`,
  );

  // 2. Resize R3F viewport from 720 px -> 1440 px height: drag _rotateInternal & pointer lock stay invariant in rad/px
  // Note: `camera-controls` defines `_rotateInternal(deltaX, deltaY)` with `deltaX = lastDrag.x - current.x`,
  // so moving mouse RIGHT (+100 px) produces `deltaX = -100`, rotating `theta` by `-100 * rad/px` —
  // whereas moving mouse DOWN (+50 px) produces `deltaY = -50`, which in Three.js spherical `phi` (0 at +Y top pole, PI at -Y bottom pole)
  // INCREASES `phi` (`+50 * rad/px` to pitch downward, or `-50 * rad/px` when `invertY` is true).
  act(() => {
    mockDom.clientHeight = 1440;
    r3fSetSize(2560, 1440);
  });
  await scene.advance(2);
  const azBeforeResizeCheck = controls.azimuthAngle;
  controls._rotateInternal(-100, 0);
  await scene.advance(1);
  const dragDelta = controls.azimuthAngle - azBeforeResizeCheck;
  assert.ok(
    Math.abs(dragDelta - -100 * DEFAULT_LOOK_RADIANS_PER_PIXEL) < 1e-5,
    `native drag _rotateInternal matches exact ${DEFAULT_LOOK_RADIANS_PER_PIXEL} rad/px after 2x viewport resize (got ${dragDelta})`,
  );

  // 3. Transient `useInputStore` `lookSensitivity` (2.0) and `invertY` (true) apply immediately with zero re-renders
  useInputStore.getState().setTuning({ lookSensitivity: 2.0, invertY: true });
  const azBeforeTune = controls.azimuthAngle;
  const polBeforeTune = controls.polarAngle;
  const tunedEv = new Event("pointermove");
  tunedEv.movementX = 25;
  tunedEv.movementY = 25;
  mockDom.ownerDocument.dispatchEvent(tunedEv);
  await scene.advance(1);
  assert.ok(
    Math.abs((controls.azimuthAngle - azBeforeTune) - (-25 * DEFAULT_LOOK_RADIANS_PER_PIXEL * 2)) < 1e-5,
    "useInputStore lookSensitivity=2 doubles horizontal rad/px transiently",
  );
  assert.ok(
    Math.abs((controls.polarAngle - polBeforeTune) - (-25 * DEFAULT_LOOK_RADIANS_PER_PIXEL * 2)) < 1e-5,
    "useInputStore invertY=true flips vertical pitch sign transiently",
  );
  useInputStore.getState().resetBindings();
  controls.unlockPointer();
  assert.equal(controls.isPointerLocked, false, "unlockPointer exits pointer lock cleanly");

  // 4. Rotating kinematic platform carries FPS camera yaw automatically via `followCharacterPlatform`
  const azBeforeSpin = controls.azimuthAngle;
  platformRef.current.setAngvel({ x: 0, y: 1.0, z: 0 }, true);
  await scene.advance(30); // 0.5 s at 1.0 rad/s -> +0.5 rad platform rotation
  assert.ok(
    Math.abs((controls.azimuthAngle - azBeforeSpin) - 0.5) < 0.06,
    `standing on rotating platform carries FPS camera yaw by turnOnYQuat (delta=${(controls.azimuthAngle - azBeforeSpin).toFixed(3)} rad)`,
  );

  await scene.unmount();
});
