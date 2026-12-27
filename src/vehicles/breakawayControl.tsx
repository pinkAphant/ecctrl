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
  useMemo,
  useRef,
  type RefObject,
} from "react";
import { useFrame } from "@react-three/fiber";
import {
  useAfterPhysicsStep,
  useFilterContactPair,
  useRapier,
  type ContactForcePayload,
  type RapierCollider,
  type RapierRigidBody,
} from "@react-three/rapier";
import type RAPIER from "@dimforge/rapier3d-compat";
import type { ForwardRefComponent } from "../shared/types";

/**
 * Jolt `GroupFilterTable` / cannon-es `collideConnected: false` / Havok constraint-impulse inspired
 * world-scoped connected-assembly table and breakaway `ImpulseJoint` controller for Rapier.
 *
 * Why this lives in `@pinkaphant/ecctrl/vehicle`:
 * 1. Multi-vehicle contact filtering: `@react-three/rapier`'s `useFilterContactPair` runs hooks until the
 *    first hook returns non-`null`. If Car 1 returns `COMPUTE_IMPULSE` whenever `!(a && b)`, Car 2..N never
 *    run and slam their own doors/windows into their own chassis. Returning `SolverFlags.EMPTY` ONLY when
 *    `groupA === groupB` (and `null` for all cross-assembly pairs) lets N vehicles coexist cleanly.
 * 2. Per-vehicle ShapeCastWheel exclusion: connected doors/panels/bumpers attached to Car A are skipped ONLY
 *    by Car A's own `ShapeCastWheel` queries (never via global `excludeVehicleRay: true`), so Car B's tires
 *    still collide with and climb Car A's doors/hood while attached — and Car A's own tires can run over its
 *    severed panel after `wheelRayClearDelaySec` (`0.15 s` arch clearance).
 * 3. Real Rapier `ImpulseJoint` breakaways (`JointData.fixed`, `revolute`, `prismatic`, `spherical`):
 *    both hinged panels (unlatch -> sever) and fixed breakaway panels (bumpers, fenders) use real Rapier
 *    impulse joints severed outside `world.step()` via `world.removeImpulseJoint(joint, true)` — zero React
 *    collider unmounting/remounting and zero `setDensity(0)` mass-property surgery.
 */

export interface AssemblyWorldRegistry {
  /** Maps `RapierRigidBody.handle` -> current connected root `BodyHandle`. */
  readonly rootByBody: Map<number, number>;
  /** Temporary post-sever wheel-arch grace map: `"${chassisHandle}:${partHandle}"` -> simulation `expiresAtSec`. */
  readonly wheelArchGraceUntil: Map<string, number>;
  /** Monotonic simulated time in seconds for this Rapier world. */
  simTimeSec: number;
  /** Number of active `useAssemblyContactFilter` subscribers mounted in this world. */
  hookSubscribers: number;
}

const _worldRegistries = new WeakMap<object, AssemblyWorldRegistry>();

export function getAssemblyWorldRegistry(world: RAPIER.World): AssemblyWorldRegistry {
  const key = world as unknown as object;
  let reg = _worldRegistries.get(key);
  if (!reg) {
    reg = {
      rootByBody: new Map(),
      wheelArchGraceUntil: new Map(),
      simTimeSec: 0,
      hookSubscribers: 0,
    };
    _worldRegistries.set(key, reg);
  }
  return reg;
}

function graceKey(chassisHandle: number, partHandle: number): string {
  return `${chassisHandle}:${partHandle}`;
}

/**
 * Registers `bodyHandle` as belonging to connected assembly `rootBodyHandle` in `world`.
 * Pass `rootBodyHandle = bodyHandle` (or call `unregisterAssemblyBody`) when a part severs into an independent body.
 */
export function setAssemblyBodyRoot(
  world: RAPIER.World,
  bodyHandle: number,
  rootBodyHandle: number
): void {
  getAssemblyWorldRegistry(world).rootByBody.set(bodyHandle, rootBodyHandle);
}

export function unregisterAssemblyBody(world: RAPIER.World, bodyHandle: number): void {
  const reg = getAssemblyWorldRegistry(world);
  reg.rootByBody.delete(bodyHandle);
}

/**
 * Temporarily suppresses `ShapeCastWheel` hits from `chassisHandle` against a newly severed `partHandle`
 * for `delaySec` simulated seconds so a bumper/fender/door clearing the wheel arch does not pop the tire.
 */
export function scheduleWheelArchClearance(
  world: RAPIER.World,
  chassisHandle: number,
  partHandle: number,
  delaySec = 0.15
): void {
  if (!(delaySec > 0)) return;
  const reg = getAssemblyWorldRegistry(world);
  reg.wheelArchGraceUntil.set(graceKey(chassisHandle, partHandle), reg.simTimeSec + delaySec);
}

/**
 * Returns `true` when `hitBodyHandle` is currently part of the same connected assembly as `vehicleBodyHandle`
 * (or within its post-sever `wheelArchGraceUntil` window), while returning `false` for every OTHER vehicle's parts.
 */
export function shouldExcludeAssemblyWheelHit(
  world: RAPIER.World,
  vehicleBodyHandle: number,
  hitBodyHandle: number
): boolean {
  if (vehicleBodyHandle === hitBodyHandle) return true;
  const reg = _worldRegistries.get(world as unknown as object);
  if (!reg) return false;

  const vehRoot = reg.rootByBody.get(vehicleBodyHandle) ?? vehicleBodyHandle;
  const hitRoot = reg.rootByBody.get(hitBodyHandle);
  if (hitRoot !== undefined && hitRoot === vehRoot) {
    return true;
  }

  if (reg.wheelArchGraceUntil.size > 0) {
    const key = graceKey(vehRoot, hitBodyHandle);
    const until = reg.wheelArchGraceUntil.get(key);
    if (until !== undefined) {
      if (reg.simTimeSec < until) return true;
      reg.wheelArchGraceUntil.delete(key);
    }
  }
  return false;
}

/**
 * Enables `ActiveHooks.FILTER_CONTACT_PAIRS` (and optionally `ActiveEvents.CONTACT_FORCE_EVENTS`)
 * on a `RapierCollider` so Rapier invokes `useAssemblyContactFilter` for intra-assembly pairs.
 */
export function enableAssemblyColliderHooks(
  rapier: typeof RAPIER,
  collider: RapierCollider,
  options?: {
    readonly contactForceThreshold?: number;
  }
): void {
  collider.setActiveHooks(collider.activeHooks() | rapier.ActiveHooks.FILTER_CONTACT_PAIRS);
  if (options?.contactForceThreshold !== undefined) {
    collider.setActiveEvents(collider.activeEvents() | rapier.ActiveEvents.CONTACT_FORCE_EVENTS);
    collider.setContactForceEventThreshold(options.contactForceThreshold);
  }
}

/**
 * Safe multi-vehicle connected-assembly contact filter hook.
 * Suppresses contacts (`SolverFlags.EMPTY`) ONLY when `body1` and `body2` belong to the exact same
 * connected assembly root, and returns `null` for all cross-vehicle / world contacts so multiple
 * vehicles never clobber each other in `@react-three/rapier`'s `filterContactPairHooks` chain.
 */
export function useAssemblyContactFilter(): AssemblyWorldRegistry {
  const { world, rapier } = useRapier();
  const registry = useMemo(() => getAssemblyWorldRegistry(world), [world]);
  const isPrimaryClockRef = useRef(false);

  useEffect(() => {
    registry.hookSubscribers += 1;
    if (registry.hookSubscribers === 1) {
      isPrimaryClockRef.current = true;
    }
    return () => {
      registry.hookSubscribers = Math.max(0, registry.hookSubscribers - 1);
      isPrimaryClockRef.current = false;
    };
  }, [registry]);

  useAfterPhysicsStep((steppedWorld) => {
    if (!isPrimaryClockRef.current) return;
    if (steppedWorld.timestep > 0) {
      registry.simTimeSec += steppedWorld.timestep;
    }
  });

  useFilterContactPair((_c1, _c2, body1, body2) => {
    const root1 = registry.rootByBody.get(body1);
    if (root1 === undefined) return null;
    const root2 = registry.rootByBody.get(body2);
    if (root2 === undefined) return null;
    return root1 === root2 ? rapier.SolverFlags.EMPTY : null;
  });

  return registry;
}

/** Converts Rapier's `totalForceMagnitude` (`N`) and step `dt` (`s`) into physical impulse (`N*s`). */
export function contactForceImpulseNs(totalForceMagnitude: number, dt: number): number {
  if (!Number.isFinite(totalForceMagnitude) || !Number.isFinite(dt) || totalForceMagnitude <= 0 || dt <= 0) {
    return 0;
  }
  return totalForceMagnitude * dt;
}

export type BreakawayJointKind = "fixed" | "revolute" | "prismatic" | "spherical";

export type Vec3Array = readonly [number, number, number];
export type QuatArray = readonly [number, number, number, number];

export interface BreakawayMotorDrive {
  readonly mode?: "acceleration" | "force";
  readonly positionTarget?: number;
  readonly velocityTarget?: number;
  readonly stiffness?: number;
  readonly damping?: number;
}

export interface EcctrlBreakawayJointProps {
  /** Parent / chassis rigid body ref (typically `vehicleRef.current.body` or a `RefObject<RapierRigidBody>`). */
  parentBody: RefObject<RapierRigidBody | null>;
  /** Detachable / hinged part rigid body ref (`type="dynamic"`). */
  childBody: RefObject<RapierRigidBody | null>;
  /** Optional assembly root rigid body ref for multi-hop chains (defaults to `parentBody`). */
  assemblyRootBody?: RefObject<RapierRigidBody | null>;
  /** Rapier `ImpulseJoint` constraint type (`"fixed"`, `"revolute"`, `"prismatic"`, or `"spherical"`). */
  kind: BreakawayJointKind;
  /** Anchor point `[x, y, z]` in `parentBody` local coordinates (`default: [0, 0, 0]`). */
  anchorA?: Vec3Array;
  /** Anchor point `[x, y, z]` in `childBody` local coordinates (`default: [0, 0, 0]`). */
  anchorB?: Vec3Array;
  /** Local frame quaternion `[x, y, z, w]` in `parentBody` (`"fixed"` joints; `default: [0, 0, 0, 1]`). */
  frameA?: QuatArray;
  /** Local frame quaternion `[x, y, z, w]` in `childBody` (`"fixed"` joints; `default: [0, 0, 0, 1]`). */
  frameB?: QuatArray;
  /** Joint axis `[x, y, z]` for `"revolute"` / `"prismatic"` joints (`default: [0, 1, 0]`). */
  axis?: Vec3Array;
  /** Optional `[min, max]` joint limits in radians (`"revolute"`) or meters (`"prismatic"`). */
  limits?: readonly [number, number];
  /** Start a `"revolute"` / `"prismatic"` panel latched shut at `[0, 0]` limits (`default: false`). */
  initiallyLatched?: boolean;
  /** Optional motor drive config for `"revolute"` / `"prismatic"` joints. */
  drive?: BreakawayMotorDrive;
  /** Enable direct Rapier solver contacts between `parentBody` and `childBody` while joined (`default: false`). */
  contactsEnabled?: boolean;
  /** Impulse threshold (`N*s`) that pops a latched `"revolute"` / `"prismatic"` panel open without severing the hinge. */
  latchImpulseNs?: number;
  /** Impulse threshold (`N*s`) that severs the Rapier `ImpulseJoint` completely (`Infinity` = unbreakable). */
  breakImpulseNs?: number;
  /** Initial settling grace period in simulated seconds during which contact forces do not unlatch or break (`default: 0.5`). */
  damageGraceSec?: number;
  /** Simulated seconds to keep `parentBody`'s `ShapeCastWheel` rays ignoring `childBody` after severing (`default: 0.15`). */
  wheelRayClearDelaySec?: number;
  /** Automatically configure `FILTER_CONTACT_PAIRS` and `CONTACT_FORCE_EVENTS` on `childBody` colliders (`default: true`). */
  configureChildColliders?: boolean;
  /** Optional veto / listener fired before unlatching; return `false` to prevent unlatching. */
  onUnlatch?: (impulseNs: number) => boolean | void;
  /** Optional veto / listener fired before severing; return `false` to prevent severing. */
  onBreak?: (impulseNs: number, worldNormal: THREE.Vector3) => boolean | void;
}

export interface EcctrlBreakawayJointHandle {
  readonly joint: RAPIER.ImpulseJoint | null;
  readonly isLatched: boolean;
  readonly isUnlatched: boolean;
  readonly isSevered: boolean;
  /** Latches (`shut = true`, limits `[0, 0]`) or unlocks (`shut = false`, authored `limits`) a live revolute/prismatic joint. */
  setLatched: (shut: boolean) => void;
  /** Drives a revolute/prismatic joint motor toward `target` (radians or meters) with `(stiffness, damping)`. */
  drivePosition: (target: number, stiffness?: number, damping?: number, latched?: boolean) => void;
  /** Queues or immediately pops the latch open so the hinged panel swings freely inside its authored `limits`. */
  unlatch: () => void;
  /** Queues a clean outside-`world.step()` sever of this `ImpulseJoint` with an optional world separation impulse `[ix, iy, iz]`. */
  sever: (separationImpulseWorld?: Vec3Array) => void;
  /** Evaluates an impact `(impulseNs, worldNormal)` against `latchImpulseNs` / `breakImpulseNs` (usable from weapon raycasts or `onContactForce`). */
  applyImpact: (impulseNs: number, worldNormal?: Vec3Array | THREE.Vector3) => void;
  /** `onContactForce` handler ready to attach to `<RigidBody onContactForce={jointRef.current?.handleContactForce}>` or `<Collider>`. */
  handleContactForce: (payload: ContactForcePayload) => void;
}

type QueuedBreakOp =
  | { readonly type: "unlatch" }
  | { readonly type: "sever"; readonly impulse: [number, number, number] };

const _contactNormal = new THREE.Vector3();
const _selfPos = new THREE.Vector3();
const _otherPos = new THREE.Vector3();

function isBodyLive(world: RAPIER.World, body: RapierRigidBody | null | undefined): body is RapierRigidBody {
  if (!body) return false;
  try {
    return world.getRigidBody(body.handle) != null;
  } catch {
    return false;
  }
}

/**
 * First-class breakaway & latchable Rapier `ImpulseJoint` controller (`"fixed" | "revolute" | "prismatic" | "spherical"`).
 * Registers with `useAssemblyContactFilter()` so connected panels never self-collide with their own chassis
 * or own `ShapeCastWheel`s, while still colliding normally with every other vehicle in the scene.
 */
export const EcctrlBreakawayJoint: ForwardRefComponent<
  EcctrlBreakawayJointProps,
  EcctrlBreakawayJointHandle
> = /* @__PURE__ */ forwardRef<EcctrlBreakawayJointHandle, EcctrlBreakawayJointProps>(
  (
    {
      parentBody,
      childBody,
      assemblyRootBody,
      kind,
      anchorA = [0, 0, 0],
      anchorB = [0, 0, 0],
      frameA = [0, 0, 0, 1],
      frameB = [0, 0, 0, 1],
      axis = [0, 1, 0],
      limits,
      initiallyLatched = false,
      drive,
      contactsEnabled = false,
      latchImpulseNs,
      breakImpulseNs = Infinity,
      damageGraceSec = 0.5,
      wheelRayClearDelaySec = 0.15,
      configureChildColliders = true,
      onUnlatch,
      onBreak,
    },
    forwardedRef
  ) => {
    const { rapier, world } = useRapier();
    const registry = useAssemblyContactFilter();

    const jointRef = useRef<RAPIER.ImpulseJoint | null>(null);
    const latchedRef = useRef<boolean>(initiallyLatched);
    const unlatchedByImpactRef = useRef<boolean>(false);
    const severedRef = useRef<boolean>(false);
    const mountedAtSimSecRef = useRef<number>(registry.simTimeSec);
    const pendingOpRef = useRef<QueuedBreakOp | null>(null);

    const latestRef = useRef({
      parentBody,
      childBody,
      assemblyRootBody,
      limits,
      drive,
      latchImpulseNs,
      breakImpulseNs,
      damageGraceSec,
      wheelRayClearDelaySec,
      onUnlatch,
      onBreak,
    });
    latestRef.current.parentBody = parentBody;
    latestRef.current.childBody = childBody;
    latestRef.current.assemblyRootBody = assemblyRootBody;
    latestRef.current.limits = limits;
    latestRef.current.drive = drive;
    latestRef.current.latchImpulseNs = latchImpulseNs;
    latestRef.current.breakImpulseNs = breakImpulseNs;
    latestRef.current.damageGraceSec = damageGraceSec;
    latestRef.current.wheelRayClearDelaySec = wheelRayClearDelaySec;
    latestRef.current.onUnlatch = onUnlatch;
    latestRef.current.onBreak = onBreak;

    const setLatched = useCallback(
      (shut: boolean) => {
        const joint = jointRef.current;
        if (!joint || severedRef.current) return;
        const lim = latestRef.current.limits;
        if (
          lim &&
          (joint instanceof rapier.RevoluteImpulseJoint || joint instanceof rapier.PrismaticImpulseJoint)
        ) {
          if (shut && lim[0] <= 0 && lim[1] >= 0) {
            joint.setLimits(0, 0);
            latchedRef.current = true;
          } else {
            joint.setLimits(lim[0], lim[1]);
            latchedRef.current = false;
          }
        }
      },
      [rapier]
    );

    const drivePosition = useCallback(
      (target: number, stiffness = 1300, damping = 56, latched = false) => {
        const joint = jointRef.current;
        if (!joint || severedRef.current) return;
        if (
          !(joint instanceof rapier.RevoluteImpulseJoint || joint instanceof rapier.PrismaticImpulseJoint)
        ) {
          return;
        }
        const lim = latestRef.current.limits;
        if (latched) {
          setLatched(true);
          joint.configureMotorPosition(0, 0, 0);
        } else {
          if (lim) {
            joint.setLimits(lim[0], lim[1]);
            latchedRef.current = false;
          }
          const clampedTarget = lim ? Math.max(lim[0], Math.min(lim[1], target)) : target;
          joint.configureMotorPosition(clampedTarget, stiffness, damping);
        }
        const p = latestRef.current.parentBody.current;
        const c = latestRef.current.childBody.current;
        if (isBodyLive(world, p)) p.wakeUp();
        if (isBodyLive(world, c)) c.wakeUp();
      },
      [rapier, setLatched, world]
    );

    const executeUnlatch = useCallback(() => {
      const joint = jointRef.current;
      if (!joint || severedRef.current) return;
      unlatchedByImpactRef.current = true;
      latchedRef.current = false;
      const lim = latestRef.current.limits;
      if (
        lim &&
        (joint instanceof rapier.RevoluteImpulseJoint || joint instanceof rapier.PrismaticImpulseJoint)
      ) {
        joint.setLimits(lim[0], lim[1]);
        const drv = latestRef.current.drive;
        joint.configureMotor(0, 0, 0, (drv?.damping ?? 1.2) * 0.15);
      }
      const p = latestRef.current.parentBody.current;
      const c = latestRef.current.childBody.current;
      if (isBodyLive(world, p)) p.wakeUp();
      if (isBodyLive(world, c)) c.wakeUp();
    }, [rapier, world]);

    const executeSever = useCallback(
      (separationImpulse: Vec3Array) => {
        if (severedRef.current) return;
        severedRef.current = true;
        latchedRef.current = false;
        unlatchedByImpactRef.current = true;

        const joint = jointRef.current;
        jointRef.current = null;
        if (joint) {
          try {
            world.removeImpulseJoint(joint, true);
          } catch {
            // Joint already removed during world teardown
          }
        }

        const p = latestRef.current.parentBody.current;
        const c = latestRef.current.childBody.current;
        const root = latestRef.current.assemblyRootBody?.current ?? p;

        if (c && isBodyLive(world, c)) {
          // Promote the severed part to its own independent assembly root so it now collides with its former chassis
          setAssemblyBodyRoot(world, c.handle, c.handle);
          if (root && isBodyLive(world, root)) {
            scheduleWheelArchClearance(
              world,
              root.handle,
              c.handle,
              latestRef.current.wheelRayClearDelaySec
            );
          }
          c.wakeUp();
          if (
            separationImpulse[0] !== 0 ||
            separationImpulse[1] !== 0 ||
            separationImpulse[2] !== 0
          ) {
            c.applyImpulse(
              { x: separationImpulse[0], y: separationImpulse[1], z: separationImpulse[2] },
              true
            );
          }
        }
        if (p && isBodyLive(world, p)) {
          p.wakeUp();
        }
      },
      [world]
    );

    const unlatch = useCallback(() => {
      if (severedRef.current || unlatchedByImpactRef.current) return;
      pendingOpRef.current = { type: "unlatch" };
    }, []);

    const sever = useCallback((separationImpulseWorld: Vec3Array = [0, 0, 0]) => {
      if (severedRef.current) return;
      pendingOpRef.current = {
        type: "sever",
        impulse: [separationImpulseWorld[0], separationImpulseWorld[1], separationImpulseWorld[2]],
      };
    }, []);

    const applyImpact = useCallback(
      (impulseNs: number, worldNormal?: Vec3Array | THREE.Vector3) => {
        if (severedRef.current || !(impulseNs > 0)) return;
        const latest = latestRef.current;

        if (worldNormal instanceof THREE.Vector3) {
          _contactNormal.copy(worldNormal);
        } else if (worldNormal) {
          _contactNormal.set(worldNormal[0], worldNormal[1], worldNormal[2]);
        } else {
          _contactNormal.set(0, 1, 0);
        }
        if (_contactNormal.lengthSq() < 1e-8) _contactNormal.set(0, 1, 0);
        else _contactNormal.normalize();

        if (impulseNs >= latest.breakImpulseNs) {
          if (latest.onBreak?.(impulseNs, _contactNormal) === false) return;
          const kickMag = Math.min(28, Math.max(3.5, impulseNs * 0.004));
          pendingOpRef.current = {
            type: "sever",
            impulse: [
              -_contactNormal.x * kickMag * 0.5,
              Math.max(1.5, Math.abs(kickMag * 0.3)),
              -_contactNormal.z * kickMag * 0.5,
            ],
          };
          return;
        }

        if (
          latest.latchImpulseNs !== undefined &&
          impulseNs >= latest.latchImpulseNs &&
          !unlatchedByImpactRef.current &&
          pendingOpRef.current?.type !== "sever"
        ) {
          if (latest.onUnlatch?.(impulseNs) === false) return;
          pendingOpRef.current = { type: "unlatch" };
        }
      },
      []
    );

    const handleContactForce = useCallback(
      (payload: ContactForcePayload) => {
        if (severedRef.current) return;
        const latest = latestRef.current;
        if (registry.simTimeSec - mountedAtSimSecRef.current < latest.damageGraceSec) {
          return;
        }
        const impulseNs = contactForceImpulseNs(payload.totalForceMagnitude, world.timestep);
        if (!(impulseNs > 0)) return;

        const dir = payload.maxForceDirection;
        if (dir && (dir.x !== 0 || dir.y !== 0 || dir.z !== 0)) {
          _contactNormal.set(dir.x, dir.y, dir.z);
        } else {
          const st = payload.target.collider.translation();
          const ot = payload.other.collider.translation();
          _selfPos.set(st.x, st.y, st.z);
          _otherPos.set(ot.x, ot.y, ot.z);
          _contactNormal.subVectors(_otherPos, _selfPos);
        }
        applyImpact(impulseNs, _contactNormal);
      },
      [applyImpact, registry, world]
    );

    // Create the real Rapier `ImpulseJoint` and register both bodies in the world's assembly group table
    useEffect(() => {
      const p = parentBody.current;
      const c = childBody.current;
      if (!isBodyLive(world, p) || !isBodyLive(world, c)) return;

      severedRef.current = false;
      unlatchedByImpactRef.current = false;
      latchedRef.current = initiallyLatched;
      pendingOpRef.current = null;
      mountedAtSimSecRef.current = registry.simTimeSec;

      const root = assemblyRootBody?.current ?? p;
      const rootHandle = isBodyLive(world, root) ? root.handle : p.handle;
      setAssemblyBodyRoot(world, rootHandle, rootHandle);
      setAssemblyBodyRoot(world, p.handle, rootHandle);
      setAssemblyBodyRoot(world, c.handle, rootHandle);

      if (configureChildColliders) {
        const minThreshold = Math.min(
          latchImpulseNs ?? Infinity,
          Number.isFinite(breakImpulseNs) ? breakImpulseNs : Infinity
        );
        // Set force threshold to 0 when breakable so variable timesteps never miss a short high-impulse spike
        const forceThreshold = Number.isFinite(minThreshold) ? 0 : undefined;
        for (let i = 0; i < p.numColliders(); i++) {
          enableAssemblyColliderHooks(rapier, p.collider(i));
        }
        for (let i = 0; i < c.numColliders(); i++) {
          enableAssemblyColliderHooks(rapier, c.collider(i), {
            contactForceThreshold: forceThreshold,
          });
        }
      }

      const aPos = { x: anchorA[0], y: anchorA[1], z: anchorA[2] };
      const bPos = { x: anchorB[0], y: anchorB[1], z: anchorB[2] };
      const aRot = { x: frameA[0], y: frameA[1], z: frameA[2], w: frameA[3] };
      const bRot = { x: frameB[0], y: frameB[1], z: frameB[2], w: frameB[3] };
      const axVec = new THREE.Vector3(axis[0], axis[1], axis[2]);
      if (axVec.lengthSq() > 1e-12) axVec.normalize();
      else axVec.set(0, 1, 0);

      let jointData: RAPIER.JointData;
      if (kind === "fixed") {
        jointData = rapier.JointData.fixed(aPos, aRot, bPos, bRot);
      } else if (kind === "spherical") {
        jointData = rapier.JointData.spherical(aPos, bPos);
      } else if (kind === "prismatic") {
        jointData = rapier.JointData.prismatic(aPos, bPos, { x: axVec.x, y: axVec.y, z: axVec.z });
      } else {
        jointData = rapier.JointData.revolute(aPos, bPos, { x: axVec.x, y: axVec.y, z: axVec.z });
      }

      const joint = world.createImpulseJoint(jointData, p, c, true);
      joint.setContactsEnabled(contactsEnabled);

      if (
        joint instanceof rapier.RevoluteImpulseJoint ||
        joint instanceof rapier.PrismaticImpulseJoint
      ) {
        if (limits) {
          if (initiallyLatched && limits[0] <= 0 && limits[1] >= 0) {
            joint.setLimits(0, 0);
          } else {
            joint.setLimits(limits[0], limits[1]);
          }
        }
        if (drive) {
          joint.configureMotorModel(
            drive.mode === "force"
              ? rapier.MotorModel.ForceBased
              : rapier.MotorModel.AccelerationBased
          );
          joint.configureMotor(
            drive.positionTarget ?? 0,
            drive.velocityTarget ?? 0,
            drive.stiffness ?? 0,
            drive.damping ?? 0
          );
        }
      }

      jointRef.current = joint;
      const pHandle = p.handle;
      const cHandle = c.handle;

      return () => {
        if (jointRef.current === joint) {
          jointRef.current = null;
          try {
            world.removeImpulseJoint(joint, true);
          } catch {
            // World already freed
          }
        }
        unregisterAssemblyBody(world, cHandle);
        if (registry.rootByBody.get(pHandle) === pHandle) {
          // Keep root entry if other parts still point to it; harmless O(1) entry otherwise
        }
      };
    }, [
      parentBody,
      childBody,
      assemblyRootBody,
      kind,
      anchorA[0],
      anchorA[1],
      anchorA[2],
      anchorB[0],
      anchorB[1],
      anchorB[2],
      frameA[0],
      frameA[1],
      frameA[2],
      frameA[3],
      frameB[0],
      frameB[1],
      frameB[2],
      frameB[3],
      axis[0],
      axis[1],
      axis[2],
      limits?.[0],
      limits?.[1],
      initiallyLatched,
      drive?.mode,
      drive?.positionTarget,
      drive?.velocityTarget,
      drive?.stiffness,
      drive?.damping,
      contactsEnabled,
      configureChildColliders,
      latchImpulseNs,
      breakImpulseNs,
      rapier,
      registry,
      world,
    ]);

    // Flush queued unlatch / sever operations cleanly outside `world.step()`
    useFrame(() => {
      const op = pendingOpRef.current;
      if (!op) return;
      pendingOpRef.current = null;
      if (op.type === "sever") {
        executeSever(op.impulse);
      } else {
        executeUnlatch();
      }
    });

    useImperativeHandle(
      forwardedRef,
      () => ({
        get joint() {
          return jointRef.current;
        },
        get isLatched() {
          return latchedRef.current && !severedRef.current;
        },
        get isUnlatched() {
          return unlatchedByImpactRef.current && !severedRef.current;
        },
        get isSevered() {
          return severedRef.current;
        },
        setLatched,
        drivePosition,
        unlatch,
        sever,
        applyImpact,
        handleContactForce,
      }),
      [applyImpact, drivePosition, handleContactForce, setLatched, sever, unlatch]
    );

    return null;
  }
);

export default React.memo(EcctrlBreakawayJoint);
