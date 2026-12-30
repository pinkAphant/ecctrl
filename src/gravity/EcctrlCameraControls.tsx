/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import * as THREE from "three/webgpu";
import React, { forwardRef } from "react";
import {
  CameraControls,
  CameraControlsImpl as RawCameraControlsImpl,
  type CameraControlsProps,
} from "@pinkaphant/drei/core/CameraControls.js";
import type { ForwardRefComponent } from "../shared/types";

// Handle Node ESM CJS-interop where `camera-controls` default export may wrap as `{ default: class CameraControls }`.
const ResolvedCameraControlsImpl = (
  typeof RawCameraControlsImpl === "function"
    ? RawCameraControlsImpl
    : ((RawCameraControlsImpl as unknown as { default: typeof RawCameraControlsImpl }).default ?? RawCameraControlsImpl)
) as typeof RawCameraControlsImpl;

/**
 * Custom CameraControls class preserving S^2 parallel-transport holonomy across dynamic
 * up-axis updates (including exact 180-degree flips), optional zero-lag eye position lock
 * during `update()`, and headless Node connect/disconnect safety.
 */
class EcctrlCameraControlsImpl extends ResolvedCameraControlsImpl {
  declare private _oldUp: THREE.Vector3;
  declare private _newUp: THREE.Vector3;
  declare private _pivotXAxis: THREE.Vector3;
  declare private _rotX: THREE.Quaternion;
  declare private _eyeOverride: THREE.Vector3;
  declare private _hasEyeOverride: boolean;

  constructor(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    domElement?: HTMLElement
  ) {
    // Normalize `camera.up` before `super(camera)` because `CameraControls` passes
    // `this._camera.up` directly into `Quaternion.setFromUnitVectors(camera.up, +Y)`.
    if (camera.up.lengthSq() > 1e-12) {
      camera.up.normalize();
    } else {
      camera.up.set(0, 1, 0);
    }
    super(camera, domElement && typeof domElement.setAttribute === "function" ? domElement : undefined);
    this._yAxisUpSpace.normalize();
    this._yAxisUpSpaceInverse.copy(this._yAxisUpSpace).invert();
    this._oldUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this._yAxisUpSpaceInverse).normalize();
    this._newUp = this._oldUp.clone();
    this._pivotXAxis = new THREE.Vector3();
    this._rotX = new THREE.Quaternion();
    this._eyeOverride = new THREE.Vector3();
    this._hasEyeOverride = false;
  }

  /**
   * Route `updateCameraUp()` through incremental geodesic parallel transport (`setUp`)
   * instead of `super.updateCameraUp()` (`setFromUnitVectors(camera.up, +Y)`), which
   * resets accumulated spherical holonomy back to the +Y single-chord gauge.
   */
  override updateCameraUp(): void {
    this.setUp(this._camera.up);
  }

  override connect(domElement: HTMLElement) {
    if (!domElement || typeof domElement.setAttribute !== "function") return;
    super.connect(domElement);
  }

  override disconnect() {
    const el = (this as unknown as { _domElement?: { removeAttribute?: unknown } })._domElement;
    if (el && typeof el.removeAttribute !== "function") return;
    super.disconnect();
  }

  /**
   * Locks `camera.position` to an exact eye/cockpit world point at the end of every
   * `update(delta)` call (including Drei's internal `-1` `useFrame` pass) while preserving
   * spherical orientation. Pass `null` or call `clearEyePosition()` to return to orbit mode.
   */
  setEyePosition(xOrVec: number | THREE.Vector3 | null, y?: number, z?: number): void {
    if (xOrVec === null) {
      this._hasEyeOverride = false;
      return;
    }
    if (typeof xOrVec === "number") {
      this._eyeOverride.set(xOrVec, y ?? 0, z ?? 0);
    } else {
      this._eyeOverride.copy(xOrVec);
    }
    this._hasEyeOverride = true;
    this._camera.position.copy(this._eyeOverride);
  }

  clearEyePosition(): void {
    this._hasEyeOverride = false;
  }

  override update(delta: number): boolean {
    const updated = super.update(delta);
    if (this._hasEyeOverride) {
      this._camera.position.copy(this._eyeOverride);
    }
    return updated;
  }

  /**
   * Parallel-transports `_yAxisUpSpaceInverse` along the minimal S^2 geodesic from its
   * current world +Y image to `newUp` (with deterministic orthogonal pivot selection on
   * exact 180-degree antiparallel flips) and keeps `camera.up` unit-synchronized for `lookAt()`.
   */
  setUp(newUp: THREE.Vector3) {
    if (newUp.lengthSq() < 1e-12) return;
    this._newUp.copy(newUp).normalize();
    this._camera.up.copy(this._newUp);

    // Read current frame up directly from _yAxisUpSpaceInverse * (+Y) so _oldUp can never drift from the SO(3) frame.
    this._oldUp.set(0, 1, 0).applyQuaternion(this._yAxisUpSpaceInverse).normalize();

    const angleBetween = this._newUp.angleTo(this._oldUp);
    if (angleBetween > 1e-6) {
      this._pivotXAxis.crossVectors(this._oldUp, this._newUp);
      if (this._pivotXAxis.lengthSq() < 1e-10) {
        if (this._oldUp.dot(this._newUp) > 0) {
          return;
        }
        // 180-degree antiparallel fallback: pick a deterministic unit axis orthogonal to _oldUp
        if (Math.abs(this._oldUp.z) < 0.9) {
          this._pivotXAxis.set(0, 0, 1).cross(this._oldUp);
        } else {
          this._pivotXAxis.set(1, 0, 0).cross(this._oldUp);
        }
      }
      this._pivotXAxis.normalize();
      this._rotX.setFromAxisAngle(this._pivotXAxis, angleBetween);
      this._yAxisUpSpaceInverse.premultiply(this._rotX).normalize();
      this._yAxisUpSpace.copy(this._yAxisUpSpaceInverse).invert();
      this._oldUp.set(0, 1, 0).applyQuaternion(this._yAxisUpSpaceInverse).normalize();
      (this as unknown as { _needsUpdate: boolean })._needsUpdate = true;
    }
  }
}

export type EcctrlCameraControlsProps = CameraControlsProps;

export const EcctrlCameraControls: ForwardRefComponent<
  CameraControlsProps,
  EcctrlCameraControlsImpl
> = /* @__PURE__ */ forwardRef<EcctrlCameraControlsImpl, CameraControlsProps>((props, ref) => {
  return <CameraControls {...props} ref={ref} impl={EcctrlCameraControlsImpl} />;
});

export type EcctrlCameraControls = EcctrlCameraControlsImpl;
