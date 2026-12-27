/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import * as THREE from "three";
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  CameraControls,
  CameraControlsImpl as RawCameraControlsImpl,
  type CameraControlsProps,
} from "@react-three/drei/core/CameraControls.js";
import type { EcctrlHandle } from "../character/Ecctrl";
import type { EcctrlVehicleHandle } from "../vehicles/EcctrlVehicle";
import type { ForwardRefComponent } from "../shared/types";

// Handle Node ESM CJS-interop where `camera-controls` default export may wrap as `{ default: class CameraControls }`.
const ResolvedCameraControlsImpl = (
  typeof RawCameraControlsImpl === "function"
    ? RawCameraControlsImpl
    : ((RawCameraControlsImpl as unknown as { default: typeof RawCameraControlsImpl }).default ?? RawCameraControlsImpl)
) as typeof RawCameraControlsImpl;

/**
 * `camera-controls` requires `minDistance > EPSILON` (`1e-5`) so `_spherical.radius`
 * never collapses `theta`/`phi` or `camera.lookAt(_target)`. In `"fps"` mode we keep
 * `_spherical.radius = 1e-4` for spherical orientation and snap `camera.position`
 * directly to the exact eye/socket position inside `EcctrlCameraControlsImpl.update()`
 * (so Drei's internal `-1` `useFrame` tick never kicks the lens backward behind the eye).
 */
const FPS_SPHERICAL_RADIUS = 1e-4;
const ACTION = ResolvedCameraControlsImpl.ACTION;
const MANUAL_LOOK_COOLDOWN_SEC = 1.2;
const MAX_HEAD_PIVOT_RADIUS_SQ = 0.25; // (0.5 m)^2: distinguishes head/neck bones from body/scene roots
const EMPTY_COLLIDER_MESHES: THREE.Object3D[] = [];

export type EcctrlCameraPerspective = "tps" | "fps";

export type EcctrlCameraTarget =
  | EcctrlHandle
  | EcctrlVehicleHandle
  | THREE.Object3D;

export type EcctrlCameraControlsProps = CameraControlsProps & {
  /** Camera perspective mode (`"tps"` orbit boom or `"fps"` eye/socket rig). */
  perspective?: EcctrlCameraPerspective;
  /** Fired when `zoomToFirstPerson` crosses `firstPersonThreshold` or wheels back out to `"tps"`. */
  onPerspectiveChange?: (next: EcctrlCameraPerspective) => void;
  /** Enable seamless TPS <-> FPS transitions when dollying across `firstPersonThreshold`. */
  zoomToFirstPerson?: boolean;
  /** Distance threshold in meters below which `zoomToFirstPerson` switches into `"fps"` (default `0.55`). */
  firstPersonThreshold?: number;
  /** Optional follow target ref (`EcctrlHandle`, `EcctrlVehicleHandle`, or `THREE.Object3D`). */
  target?: RefObject<EcctrlCameraTarget | null>;
  /** Suppress `TRUCK` panning so pinching or right-dragging cannot drift off the target (defaults to `Boolean(target)`). */
  lockTarget?: boolean;
  /** Optional eye/head socket `Object3D` ref for exact `"fps"` placement and neck-pivot shoulder-check orbit. */
  eyeSocket?: RefObject<THREE.Object3D | null>;
  /** Vertical offset in meters along `upAxis` for `"fps"` when `eyeSocket` is absent (default `0.6`). */
  eyeOffset?: number;
  /** Vertical offset in meters along `upAxis` for `"tps"` orbit pivot (default `0.5` on foot, `1.0` in vehicle). */
  tpsOffset?: number;
  /** Orbit boom distance in meters restored when entering `"tps"` or switching targets (default `3.2` on foot, `8.0` in vehicle). */
  tpsDistance?: number;
  /** Minimum `"tps"` dolly distance in meters restored on wheel-out from `"fps"` (default `1.5` on foot, `5.0` in vehicle). */
  tpsMinDistance?: number;
  /** Align camera with a turning `EcctrlVehicleHandle` (cockpit delta-yaw in `"fps"`, smooth chase heading in `"tps"`; default `true`). */
  followVehicleHeading?: boolean;
  /** Optional Three.js layer index for headless first-person meshes (e.g. VRM `FirstPersonOnly` layer `9`). */
  firstPersonLayer?: number;
  /** Optional Three.js layer index for full head-inclusive third-person meshes (e.g. VRM `ThirdPersonOnly` layer `10`). */
  thirdPersonOnlyLayer?: number;
};

/**
 * Custom CameraControls class allowing dynamic up-axis changes (including 180-degree flips),
 * exact zero-lag FPS eye placement during `update()`, headless Node connect safety, and FPS wheel-out notification.
 */
class EcctrlCameraControlsImpl extends ResolvedCameraControlsImpl {
  declare private _oldUp: THREE.Vector3;
  declare private _newUp: THREE.Vector3;

  declare private _pivotXAxis: THREE.Vector3;
  declare private _pivotYAxis: THREE.Vector3;
  declare private _pivotZAxis: THREE.Vector3;
  declare private _rotZ: THREE.Quaternion;
  declare private _rotX: THREE.Quaternion;
  declare private _eyeOverride: THREE.Vector3;
  declare private _hasEyeOverride: boolean;

  /** @internal */
  declare _onFpsDollyOut: (() => void) | null;

  constructor(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    domElement?: HTMLElement
  ) {
    super(camera, domElement && typeof domElement.setAttribute === "function" ? domElement : undefined);
    this._onFpsDollyOut = null;
    this._oldUp = new THREE.Vector3(0, 1, 0);
    this._newUp = new THREE.Vector3(0, 1, 0);
    this._pivotXAxis = new THREE.Vector3();
    this._pivotYAxis = new THREE.Vector3();
    this._pivotZAxis = new THREE.Vector3();
    this._rotZ = new THREE.Quaternion();
    this._rotX = new THREE.Quaternion();
    this._eyeOverride = new THREE.Vector3();
    this._hasEyeOverride = false;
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

  override dolly(distance: number, enableTransition = false): Promise<void> {
    if (distance < 0 && this._onFpsDollyOut) {
      this._onFpsDollyOut();
      return Promise.resolve();
    }
    return super.dolly(distance, enableTransition);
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
   * Updates the camera control up axis for custom-gravity scenes without `NaN`
   * degeneracy even on an exact 180-degree antiparallel gravity flip.
   */
  setUp(newUp: THREE.Vector3) {
    if (newUp.lengthSq() < 1e-12) return;
    this._newUp.copy(newUp).normalize();

    const angleBetween = this._newUp.angleTo(this._oldUp);
    if (angleBetween > 1e-6) {
      this._pivotYAxis.copy(this._oldUp);
      this._pivotXAxis.crossVectors(this._oldUp, this._newUp);
      if (this._pivotXAxis.lengthSq() < 1e-10) {
        if (this._oldUp.dot(this._newUp) > 0) {
          this._oldUp.copy(this._newUp);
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
      this._pivotZAxis.crossVectors(this._pivotXAxis, this._pivotYAxis).normalize();
      this._rotX.setFromAxisAngle(this._pivotXAxis, angleBetween);
      this._yAxisUpSpaceInverse.premultiply(this._rotX);
      this._yAxisUpSpace.copy(this._yAxisUpSpaceInverse).invert();
      this._oldUp.copy(this._newUp);
    }
  }
}

function isObject3DTarget(value: EcctrlCameraTarget | null | undefined): value is THREE.Object3D {
  return Boolean(value && (value as THREE.Object3D).isObject3D);
}

function isVehicleTarget(value: EcctrlCameraTarget | null | undefined): value is EcctrlVehicleHandle {
  return Boolean(
    value &&
      !isObject3DTarget(value) &&
      "wheelsInfo" in value &&
      "propellersInfo" in value
  );
}

function readTargetPose(
  target: EcctrlCameraTarget,
  outOrigin: THREE.Vector3,
  outUp: THREE.Vector3,
  outForward: THREE.Vector3,
  useWheeledUp: boolean,
  wheelNormalScratch: THREE.Vector3,
  quatScratch: THREE.Quaternion,
): boolean {
  if (isObject3DTarget(target)) {
    target.updateWorldMatrix(true, false);
    target.getWorldPosition(outOrigin);
    target.getWorldQuaternion(quatScratch);
    outUp.set(0, 1, 0);
    outForward.set(0, 0, 1).applyQuaternion(quatScratch);
    return true;
  }

  let hasPose = false;
  const body = target.body;
  if (body) {
    try {
      const t = body.translation();
      const q = body.rotation();
      outOrigin.set(t.x, t.y, t.z);
      quatScratch.set(q.x, q.y, q.z, q.w);
      outForward.set(0, 0, 1).applyQuaternion(quatScratch);
      hasPose = true;
    } catch {
      hasPose = false;
    }
  }

  if (!hasPose) {
    if (!target.currPos || !target.currQuat) return false;
    outOrigin.copy(target.currPos);
    quatScratch.copy(target.currQuat);
    outForward.set(0, 0, 1).applyQuaternion(quatScratch);
  }

  if (target.upAxis && target.upAxis.lengthSq() > 1e-8) {
    outUp.copy(target.upAxis).normalize();
  } else {
    outUp.set(0, 1, 0);
  }

  if (useWheeledUp && isVehicleTarget(target)) {
    wheelNormalScratch.set(0, 0, 0);
    let contacts = 0;
    for (const wheel of target.wheelsInfo.values()) {
      if (!wheel.current.rayHit) continue;
      wheelNormalScratch.add(wheel.current.rayHitNormal);
      contacts += 1;
    }
    if (contacts > 0 && wheelNormalScratch.lengthSq() > 1e-8) {
      wheelNormalScratch.normalize();
      outUp.multiplyScalar(0.2).addScaledVector(wheelNormalScratch, 0.8).normalize();
    }
  }

  return true;
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export const EcctrlCameraControls: ForwardRefComponent<
  EcctrlCameraControlsProps,
  EcctrlCameraControlsImpl
> = /* @__PURE__ */ forwardRef<EcctrlCameraControlsImpl, EcctrlCameraControlsProps>(
  (
    {
      perspective: perspectiveProp,
      onPerspectiveChange,
      zoomToFirstPerson = false,
      firstPersonThreshold = 0.55,
      target,
      lockTarget,
      eyeSocket,
      eyeOffset = 0.6,
      tpsOffset,
      tpsDistance,
      tpsMinDistance,
      followVehicleHeading = true,
      firstPersonLayer,
      thirdPersonOnlyLayer,
      ...cameraProps
    },
    forwardedRef
  ) => {
    const controlsRef = useRef<EcctrlCameraControlsImpl | null>(null);
    useImperativeHandle(forwardedRef, () => controlsRef.current!, []);

    const defaultCamera = useThree((s) => s.camera);
    const defaultDomElement = useThree((s) => s.events.connected || s.gl.domElement);
    const activeCamera = cameraProps.camera ?? defaultCamera;
    const activeDomElement = cameraProps.domElement ?? (defaultDomElement as HTMLElement | undefined);

    const uncontrolledPerspectiveRef = useRef<EcctrlCameraPerspective>(perspectiveProp ?? "tps");
    const [uncontrolledPerspective, setUncontrolledPerspective] = useState<EcctrlCameraPerspective>(
      perspectiveProp ?? "tps"
    );
    if (perspectiveProp !== undefined) {
      uncontrolledPerspectiveRef.current = perspectiveProp;
    }
    useEffect(() => {
      if (perspectiveProp !== undefined) {
        uncontrolledPerspectiveRef.current = perspectiveProp;
        setUncontrolledPerspective((prev) => (prev === perspectiveProp ? prev : perspectiveProp));
      }
    }, [perspectiveProp]);
    const activePerspective: EcctrlCameraPerspective = perspectiveProp ?? uncontrolledPerspective;

    const rigEnabled =
      perspectiveProp !== undefined ||
      target !== undefined ||
      zoomToFirstPerson ||
      lockTarget !== undefined;
    const shouldLockTarget = lockTarget ?? target !== undefined;

    const pendingExitFpsDistanceRef = useRef<number | null>(null);
    // Optional VRM FirstPersonOnly / ThirdPersonOnly camera.layers toggling
    const savedLayerMaskRef = useRef<number | null>(null);
    const hasLayerManagement =
      firstPersonLayer !== undefined || thirdPersonOnlyLayer !== undefined;
    const applyCameraLayers = useCallback(
      (mode: EcctrlCameraPerspective) => {
        if (!hasLayerManagement) return;
        if (savedLayerMaskRef.current === null) {
          savedLayerMaskRef.current = activeCamera.layers.mask;
        }
        activeCamera.layers.enable(0);
        if (mode === "fps") {
          if (firstPersonLayer !== undefined) activeCamera.layers.enable(firstPersonLayer);
          if (thirdPersonOnlyLayer !== undefined) activeCamera.layers.disable(thirdPersonOnlyLayer);
        } else {
          if (thirdPersonOnlyLayer !== undefined) activeCamera.layers.enable(thirdPersonOnlyLayer);
          if (firstPersonLayer !== undefined) activeCamera.layers.disable(firstPersonLayer);
        }
      },
      [activeCamera, firstPersonLayer, thirdPersonOnlyLayer, hasLayerManagement]
    );

    const requestPerspectiveChange = useCallback(
      (next: EcctrlCameraPerspective) => {
        if (perspectiveProp === undefined) {
          uncontrolledPerspectiveRef.current = next;
          setUncontrolledPerspective((prev) => (prev === next ? prev : next));
          applyCameraLayers(next);
        }
        onPerspectiveChange?.(next);
      },
      [applyCameraLayers, onPerspectiveChange, perspectiveProp]
    );

    useIsomorphicLayoutEffect(() => {
      applyCameraLayers(activePerspective);
    }, [activePerspective, applyCameraLayers]);

    useEffect(() => {
      return () => {
        if (savedLayerMaskRef.current !== null) {
          activeCamera.layers.mask = savedLayerMaskRef.current;
          savedLayerMaskRef.current = null;
        }
      };
    }, [activeCamera]);

    // Wheel-out exit from FPS when zoomToFirstPerson is enabled
    const triggerFpsExit = useCallback(() => {
      const currentTarget = target?.current ?? null;
      const isVeh = isVehicleTarget(currentTarget);
      pendingExitFpsDistanceRef.current =
        tpsMinDistance ?? cameraProps.minDistance ?? (isVeh ? 5 : 1.5);
      requestPerspectiveChange("tps");
    }, [cameraProps.minDistance, requestPerspectiveChange, target, tpsMinDistance]);

    const syncFpsDollyOutHook = useCallback(
      (mode: EcctrlCameraPerspective) => {
        const controls = controlsRef.current;
        if (!controls) return;
        if (zoomToFirstPerson && mode === "fps") {
          controls._onFpsDollyOut = () => {
            if (controls.enabled === false) return;
            triggerFpsExit();
          };
        } else {
          controls._onFpsDollyOut = null;
        }
      },
      [triggerFpsExit, zoomToFirstPerson]
    );

    useEffect(() => {
      syncFpsDollyOutHook(activePerspective);
      return () => {
        if (controlsRef.current) controlsRef.current._onFpsDollyOut = null;
      };
    }, [activePerspective, syncFpsDollyOutHook]);

    useEffect(() => {
      if (!zoomToFirstPerson || activePerspective !== "fps") return;
      const el = activeDomElement;
      if (!el || typeof el.addEventListener !== "function") return;
      const onWheel = (event: WheelEvent) => {
        const controls = controlsRef.current;
        if (!controls || controls.enabled === false || controls.mouseButtons.wheel !== ACTION.DOLLY) return;
        if (event.deltaY > 0) {
          triggerFpsExit();
        }
      };
      el.addEventListener("wheel", onWheel, { passive: true });
      return () => {
        el.removeEventListener("wheel", onWheel);
      };
    }, [activeDomElement, activePerspective, triggerFpsExit, zoomToFirstPerson]);

    // Reusable zero-allocation scratch math objects for the per-frame follow/perspective rig
    const scratch = useRef({
      origin: new THREE.Vector3(),
      pivot: new THREE.Vector3(),
      eyePos: new THREE.Vector3(),
      headCenter: new THREE.Vector3(),
      up: new THREE.Vector3(0, 1, 0),
      forward: new THREE.Vector3(0, 0, 1),
      wheelNormal: new THREE.Vector3(),
      camDir: new THREE.Vector3(),
      camWant: new THREE.Vector3(),
      camCross: new THREE.Vector3(),
      prevVehicleZ: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      wasFps: activePerspective === "fps",
      wasFpsVehicle: false,
      rigInitialized: false,
      prevTarget: null as EcctrlCameraTarget | null,
      lastEndAngles: null as { theta: number; phi: number } | null,
      manualLookUntil: -Infinity,
      clockSec: 0,
    });

    useFrame((_, rawDelta) => {
      if (!rigEnabled) return;
      const controls = controlsRef.current;
      if (!controls) return;

      const s = scratch.current;
      const dt = Number.isFinite(rawDelta) && rawDelta > 0 ? Math.min(rawDelta, 0.1) : 0;
      s.clockSec += dt;

      const currentTarget = target?.current ?? null;
      const isVehicle = isVehicleTarget(currentTarget);
      let fps = (perspectiveProp ?? uncontrolledPerspectiveRef.current) === "fps";

      // Check zoomToFirstPerson dolly-in threshold while in TPS (skip on the exact frame we just exited FPS)
      if (
        zoomToFirstPerson &&
        !fps &&
        !s.wasFps &&
        s.rigInitialized &&
        controls.distance < firstPersonThreshold
      ) {
        requestPerspectiveChange("fps");
        if (perspectiveProp === undefined) {
          fps = true;
        }
      }

      const targetChanged = s.prevTarget !== currentTarget;
      const enteredVehicle = targetChanged && isVehicle;
      if (targetChanged) {
        s.wasFpsVehicle = false;
      }

      // Detect active user look drag (either via CameraControls gesture or external rotateTo/rotate on _sphericalEnd,
      // ignoring smoothTime damping of _spherical toward an unchanged _sphericalEnd).
      const sphericalEnd = (controls as unknown as { _sphericalEnd?: THREE.Spherical })._sphericalEnd;
      const endTheta = sphericalEnd ? sphericalEnd.theta : controls.azimuthAngle;
      const endPhi = sphericalEnd ? sphericalEnd.phi : controls.polarAngle;
      const externalAngleChange =
        s.lastEndAngles !== null &&
        (Math.abs(endTheta - s.lastEndAngles.theta) > 1e-5 ||
          Math.abs(endPhi - s.lastEndAngles.phi) > 1e-5);
      const isDraggingLook = controls.currentAction !== ACTION.NONE || externalAngleChange;
      if (targetChanged) {
        s.manualLookUntil = -Infinity;
      } else if (isDraggingLook) {
        s.manualLookUntil = s.clockSec + MANUAL_LOOK_COOLDOWN_SEC;
      }
      const inManualCooldown = s.clockSec < s.manualLookUntil;

      // Configure CameraControls distance, smoothing, touches, mouseButtons, and colliders
      const callerProps = cameraProps as Record<string, unknown>;
      const resolvedTpsMin =
        tpsMinDistance ?? cameraProps.minDistance ?? (isVehicle ? 5 : 1.5);
      const resolvedTpsMax = cameraProps.maxDistance ?? 14;
      const resolvedTpsDist =
        tpsDistance ?? (isVehicle ? 8 : 3.2);

      if (fps) {
        syncFpsDollyOutHook("fps");
        controls.smoothTime = 0;
        controls.draggingSmoothTime = cameraProps.draggingSmoothTime ?? 0.0001;
        controls.minDistance = FPS_SPHERICAL_RADIUS;
        controls.maxDistance = FPS_SPHERICAL_RADIUS;
        if (controls.colliderMeshes !== EMPTY_COLLIDER_MESHES) {
          controls.colliderMeshes = EMPTY_COLLIDER_MESHES;
        }
        controls.dollyTo(FPS_SPHERICAL_RADIUS, false);
      } else {
        controls.clearEyePosition();
        syncFpsDollyOutHook("tps");
        controls.smoothTime = cameraProps.smoothTime ?? 0.08;
        controls.draggingSmoothTime = cameraProps.draggingSmoothTime ?? 0.025;
        const effectiveMin = zoomToFirstPerson
          ? Math.max(FPS_SPHERICAL_RADIUS, Math.min(cameraProps.minDistance ?? 0.1, firstPersonThreshold * 0.5))
          : Math.max(FPS_SPHERICAL_RADIUS, resolvedTpsMin);
        controls.minDistance = effectiveMin;
        controls.maxDistance = Math.max(effectiveMin, resolvedTpsMax);
        const nextColliders = cameraProps.colliderMeshes as THREE.Object3D[] | undefined;
        if (nextColliders !== undefined && controls.colliderMeshes !== nextColliders) {
          controls.colliderMeshes = nextColliders;
        }

        if (s.wasFps || !s.rigInitialized || targetChanged) {
          const exitDist = pendingExitFpsDistanceRef.current;
          pendingExitFpsDistanceRef.current = null;
          const nextDist = exitDist ?? (s.wasFps || targetChanged ? resolvedTpsDist : Math.max(controls.distance, resolvedTpsMin));
          controls.dollyTo(nextDist, false);
        } else if (!zoomToFirstPerson && controls.distance < resolvedTpsMin) {
          controls.dollyTo(resolvedTpsMin, true);
        }
      }

      if (shouldLockTarget || fps) {
        const callerTouchOne =
          (callerProps["touches-one"] as typeof controls.touches.one | undefined) ??
          cameraProps.touches?.one;
        const callerTouchTwo =
          (callerProps["touches-two"] as typeof controls.touches.two | undefined) ??
          cameraProps.touches?.two;
        const callerTouchThree =
          (callerProps["touches-three"] as typeof controls.touches.three | undefined) ??
          cameraProps.touches?.three;
        controls.touches.one = callerTouchOne ?? ACTION.TOUCH_ROTATE;
        controls.touches.two = fps ? ACTION.NONE : (callerTouchTwo ?? ACTION.TOUCH_DOLLY);
        controls.touches.three = fps ? ACTION.NONE : (callerTouchThree ?? ACTION.NONE);
        const callerMouseRight =
          (callerProps["mouseButtons-right"] as typeof controls.mouseButtons.right | undefined) ??
          cameraProps.mouseButtons?.right;
        if (shouldLockTarget && callerMouseRight === undefined && controls.mouseButtons.right === ACTION.TRUCK) {
          controls.mouseButtons.right = ACTION.ROTATE;
        }
      }

      // Follow target pose & heading alignment
      if (currentTarget) {
        const eye = fps ? (eyeSocket?.current ?? null) : null;
        const hasPose = readTargetPose(
          currentTarget,
          s.origin,
          s.up,
          s.forward,
          !(fps && eye),
          s.wheelNormal,
          s.quat
        );

        if (hasPose) {
          if (fps) {
            if (eye) {
              eye.updateWorldMatrix(true, false);
              eye.getWorldPosition(s.eyePos);
            } else {
              s.eyePos.copy(s.origin).addScaledVector(s.up, eyeOffset);
            }
            s.pivot.copy(s.eyePos);
            activeCamera.up.copy(s.up);
          } else {
            const resolvedTpsOffset = tpsOffset ?? (isVehicle ? 1.0 : 0.5);
            s.pivot.copy(s.origin).addScaledVector(s.up, resolvedTpsOffset);
            if (dt > 0) {
              activeCamera.up.lerp(s.up, 1 - Math.exp(-dt / 0.15)).normalize();
            } else {
              activeCamera.up.copy(s.up);
            }
          }

          controls.moveTo(s.pivot.x, s.pivot.y, s.pivot.z, false);
          controls.setUp(activeCamera.up);

          if (followVehicleHeading && isVehicle) {
            if (enteredVehicle && !isDraggingLook) {
              activeCamera.getWorldDirection(s.camDir).projectOnPlane(s.up).normalize();
              s.camWant.copy(s.forward).projectOnPlane(s.up).normalize();
              if (s.camDir.lengthSq() > 1e-6 && s.camWant.lengthSq() > 1e-6) {
                s.camCross.crossVectors(s.camDir, s.camWant);
                const dot = THREE.MathUtils.clamp(s.camDir.dot(s.camWant), -1, 1);
                const angle = Math.atan2(s.camCross.dot(s.up), dot);
                if (Math.abs(angle) > 1e-6) controls.rotate(angle, 0, false);
              }
            }

            if (fps) {
              if (!s.wasFpsVehicle) {
                s.prevVehicleZ.copy(s.forward);
                s.wasFpsVehicle = true;
              } else {
                // Always carry the cockpit seat frame by the chassis delta-yaw, even while freelooking inside the cab
                s.camDir.copy(s.prevVehicleZ).projectOnPlane(s.up).normalize();
                s.camWant.copy(s.forward).projectOnPlane(s.up).normalize();
                if (s.camDir.lengthSq() > 1e-6 && s.camWant.lengthSq() > 1e-6) {
                  s.camCross.crossVectors(s.camDir, s.camWant);
                  const dot = THREE.MathUtils.clamp(s.camDir.dot(s.camWant), -1, 1);
                  const angle = Math.atan2(s.camCross.dot(s.up), dot);
                  if (Math.abs(angle) > 1e-6) controls.rotate(angle, 0, false);
                }
                s.prevVehicleZ.copy(s.forward);
              }
            } else {
              s.wasFpsVehicle = false;
              if (
                !enteredVehicle &&
                controls.currentAction === ACTION.NONE &&
                !isDraggingLook &&
                !inManualCooldown &&
                dt > 0
              ) {
                activeCamera.getWorldDirection(s.camDir).projectOnPlane(s.up).normalize();
                s.camWant.copy(s.forward).projectOnPlane(s.up).normalize();
                if (s.camDir.lengthSq() > 1e-6 && s.camWant.lengthSq() > 1e-6) {
                  s.camCross.crossVectors(s.camDir, s.camWant);
                  const dot = THREE.MathUtils.clamp(s.camDir.dot(s.camWant), -1, 1);
                  const angle = Math.atan2(s.camCross.dot(s.up), dot);
                  if (Math.abs(angle) > 1e-6) {
                    controls.rotate(angle * (1 - Math.exp(-5 * dt)), 0, false);
                  }
                }
              }
            }
          } else {
            s.wasFpsVehicle = false;
          }

          controls.update(0);

          if (fps) {
            // Neck-pivot shoulder-check orbit when eyeSocket has a local head/neck parent bone
            if (eye && eye.parent && !(eye.parent as THREE.Scene).isScene) {
              eye.parent.getWorldPosition(s.headCenter);
              const pivotDistSq = s.eyePos.distanceToSquared(s.headCenter);
              if (pivotDistSq > 1e-8 && pivotDistSq < MAX_HEAD_PIVOT_RADIUS_SQ) {
                s.camDir.copy(s.forward).projectOnPlane(s.up).normalize();
                activeCamera.getWorldDirection(s.camWant).projectOnPlane(s.up).normalize();
                if (s.camDir.lengthSq() > 1e-6 && s.camWant.lengthSq() > 1e-6) {
                  s.camCross.crossVectors(s.camDir, s.camWant);
                  const dot = THREE.MathUtils.clamp(s.camDir.dot(s.camWant), -1, 1);
                  const yaw = Math.atan2(s.camCross.dot(s.up), dot);
                  s.eyePos.sub(s.headCenter).applyAxisAngle(s.up, yaw).add(s.headCenter);
                }
              }
            }
            controls.setEyePosition(s.eyePos);
            activeCamera.updateMatrixWorld();
          }
        }
      } else if (fps) {
        controls.update(0);
        controls.getTarget(s.eyePos);
        controls.setEyePosition(s.eyePos);
        activeCamera.updateMatrixWorld();
      } else if (s.wasFps) {
        controls.clearEyePosition();
        controls.update(0);
      }

      s.prevTarget = currentTarget;
      s.wasFps = fps;
      s.rigInitialized = true;
      const finalEnd = (controls as unknown as { _sphericalEnd?: THREE.Spherical })._sphericalEnd;
      s.lastEndAngles = {
        theta: finalEnd ? finalEnd.theta : controls.azimuthAngle,
        phi: finalEnd ? finalEnd.phi : controls.polarAngle,
      };
    });

    return <CameraControls {...cameraProps} ref={controlsRef} impl={EcctrlCameraControlsImpl} />;
  }
);

export type EcctrlCameraControls = EcctrlCameraControlsImpl;
