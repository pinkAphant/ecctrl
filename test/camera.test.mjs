import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createRef } from "react";
import { useThree } from "@react-three/fiber";
import { createElement, mount } from "./helpers/r3f.mjs";
import { EcctrlCameraControls } from "../dist/camera.js";

test("camera: <EcctrlCameraControls makeDefault /> preserves priority-0 R3F loop, locks exact eye via setEyePosition across update(), and handles 180-degree antiparallel setUp without NaN", async () => {
  const camControlsRef = createRef();
  let camera = null;
  let r3fPriority = -1;
  function GrabCamera() {
    camera = useThree((s) => s.camera);
    r3fPriority = useThree((s) => s.internal.priority);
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
  assert.equal(r3fPriority, 0, "EcctrlCameraControls leaves R3F internal priority at 0");
  const initialLayerMask = camera.layers.mask;

  // setEyePosition(x, y, z) and setEyePosition(Vector3) keep camera.position locked across controls.update(dt)
  controls.setEyePosition(1.25, 1.62, -3.5);
  controls.update(1 / 60);
  assert.ok(
    camera.position.distanceTo(new THREE.Vector3(1.25, 1.62, -3.5)) < 1e-6,
    "setEyePosition(x, y, z) preserves exact eye coordinates across controls.update(dt)",
  );

  const vecEye = new THREE.Vector3(-2.1, 1.75, 4.0);
  controls.setEyePosition(vecEye);
  controls.update(1 / 60);
  assert.ok(
    camera.position.distanceTo(vecEye) < 1e-6,
    "setEyePosition(Vector3) preserves exact eye coordinates across controls.update(dt)",
  );

  controls.clearEyePosition();
  controls.setPosition(0, 2, 5, false);
  controls.setTarget(0, 0, 0, false);
  controls.update(1 / 60);
  assert.ok(
    camera.position.distanceTo(new THREE.Vector3(0, 2, 5)) < 1e-4,
    "clearEyePosition restores standard CameraControls orbit positioning",
  );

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

  // Flip 180 degrees along Z-aligned and diagonal axes to cover both orthogonal fallback branches
  const zUp = new THREE.Vector3(0, 0, 1);
  controls.setUp(zUp);
  controls.setUp(new THREE.Vector3(0, 0, -1));
  controls.update(1 / 60);
  const afterZFlip = new THREE.Vector3(0, 1, 0).applyQuaternion(controls._yAxisUpSpaceInverse);
  assert.ok(
    afterZFlip.distanceTo(new THREE.Vector3(0, 0, -1)) < 1e-5,
    "180-degree Z-axis setUp preserves exact inverted up axis",
  );

  const diagUp = new THREE.Vector3(1, -1, 1).normalize();
  controls.setUp(diagUp);
  controls.setUp(diagUp.clone().negate());
  controls.update(1 / 60);
  const afterDiagFlip = new THREE.Vector3(0, 1, 0).applyQuaternion(controls._yAxisUpSpaceInverse);
  assert.ok(
    afterDiagFlip.distanceTo(diagUp.clone().negate()) < 1e-5,
    "arbitrary 180-degree diagonal setUp preserves exact inverted up axis",
  );
  assert.equal(camera.layers.mask, initialLayerMask, "EcctrlCameraControls never mutates camera.layers");

  // Verify unit-norm preservation of _yAxisUpSpaceInverse across 5,000 continuous planetary setUp steps
  const orbitUp = new THREE.Vector3();
  for (let i = 0; i < 5000; i++) {
    const theta = i * 0.031;
    const phi = 0.4 + 0.35 * Math.sin(i * 0.017);
    orbitUp.set(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)).normalize();
    controls.setUp(orbitUp);
  }
  assert.ok(
    Math.abs(controls._yAxisUpSpaceInverse.length() - 1) < 1e-12,
    `_yAxisUpSpaceInverse stays unit-normalized after 5,000 setUp steps (len=${controls._yAxisUpSpaceInverse.length()})`,
  );

  // Verify non-+Y (and non-unit mid-lerp) initial camera.up mount alignment
  const tiltedCam = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  tiltedCam.up.set(0, 0, 0.37); // deliberately non-unit (e.g. mid camera.up.lerp)
  tiltedCam.position.set(0, -5, 2);
  const tiltedRef = createRef();
  const tiltedScene = await mount(
    createElement(EcctrlCameraControls, { ref: tiltedRef, camera: tiltedCam }),
  );
  await tiltedScene.advance(1);
  assert.ok(Math.abs(tiltedCam.up.length() - 1) < 1e-6, "constructor unit-normalizes non-unit camera.up");
  tiltedRef.current.setUp(new THREE.Vector3(0, 0, 1));
  const mappedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(tiltedRef.current._yAxisUpSpaceInverse);
  assert.ok(
    mappedUp.distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-5,
    `mounting EcctrlCameraControls on a Z-up camera does not double-rotate setUp((0,0,1)) (got ${mappedUp.toArray()})`,
  );

  // Gauss-Bonnet S^2 parallel-transport holonomy across octant triangle (+Y -> +X -> +Z -> +Y, solid angle pi/2):
  // Transporting around the octant must rotate the horizontal tangent frame by pi/2 rad (90 deg) around +Y,
  // and calling updateCameraUp() must preserve that accumulated holonomy instead of snapping back to 0.
  const holoCam = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  holoCam.up.set(0, 1, 0);
  holoCam.position.set(0, 2, 5);
  const holoRef = createRef();
  const holoScene = await mount(
    createElement(EcctrlCameraControls, { ref: holoRef, camera: holoCam }),
  );
  await holoScene.advance(1);
  const hc = holoRef.current;
  const xBefore = new THREE.Vector3(1, 0, 0).applyQuaternion(hc._yAxisUpSpaceInverse);
  hc.setUp(new THREE.Vector3(1, 0, 0));
  hc.setUp(new THREE.Vector3(0, 0, 1));
  hc.setUp(new THREE.Vector3(0, 1, 0));
  hc.updateCameraUp(); // must NOT wipe accumulated parallel-transport holonomy
  const xAfter = new THREE.Vector3(1, 0, 0).applyQuaternion(hc._yAxisUpSpaceInverse);
  assert.ok(
    Math.abs(xBefore.angleTo(xAfter) - Math.PI / 2) < 1e-5,
    `octant loop (+Y -> +X -> +Z -> +Y) preserves pi/2 Gauss-Bonnet holonomy across updateCameraUp() (got ${xBefore.angleTo(xAfter)})`,
  );
  assert.ok(
    holoCam.up.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6,
    "setUp() keeps camera.up unit-synchronized even when called standalone",
  );
  await holoScene.unmount();
  await tiltedScene.unmount();

  await scene.unmount();
});
