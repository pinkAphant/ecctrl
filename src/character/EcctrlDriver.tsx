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
  useImperativeHandle,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { useFrame, type ThreeElements } from "@react-three/fiber";
import { useRapier } from "@react-three/rapier";
import type { EcctrlHandle } from "./Ecctrl";
import type { EcctrlVehicleHandle } from "../vehicles/EcctrlVehicle";
import type { EcctrlCameraTarget } from "../gravity/EcctrlCameraControls";
import type { ForwardRefComponent } from "../shared/types";

export const DEFAULT_DOOR_OPEN_TIME = 0.22;
export const DEFAULT_DOOR_STEP_TIME = 0.7;
export const DEFAULT_DOOR_CLOSE_TIME = 0.28;
export const DEFAULT_DOOR_ANGLE = Math.PI / 3;

export type DoorTransitionDirection = "enter" | "exit";
export type DoorTransitionPhase = "opening" | "sliding" | "closing" | "latched";
export type EcctrlSeatRole = "driver" | "passenger";
export type Vec3Tuple = readonly [number, number, number];

export interface DoorTransitionTiming {
  readonly openTime?: number;
  readonly stepTime?: number;
  readonly closeTime?: number;
  readonly maxAngle?: number;
}

/** Smooth cubic Hermite `3t^2 - 2t^3` clamped to `[0, 1]`. */
export function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Canonical glTF / Three.js scene socket names recognized on a vehicle visual root.
 */
export const CANONICAL_VEHICLE_SOCKET_NAMES = Object.freeze({
  driverSeat: ["Socket_Seat_Driver", "Socket_DriverSeat", "Seat_Driver", "Socket_Seat_FL"] as const,
  driverExit: ["Socket_DriverExit", "Socket_Exit_Driver", "Socket_Exit_FL"] as const,
  doorStep: ["Socket_Step_FL", "Socket_DoorStep_FL"] as const,
  doorHandle: ["IK_DoorHandle_FL", "Socket_Handle_FL", "Socket_DoorHandle_FL"] as const,
  steeringWheel: ["steering_wheel", "SteeringWheel", "Socket_SteeringWheel"] as const,
  handLeft: ["IK_Hand_Steer_L", "IK_Hand_Yoke_L", "IK_Hand_Throttle_L"] as const,
  handRight: ["IK_Hand_Steer_R", "IK_Hand_Yoke_R"] as const,
  footLeft: ["IK_Foot_L", "Socket_Pedal_Brake"] as const,
  footRight: ["IK_Foot_R", "Socket_Pedal_Throttle"] as const,
});

export interface VehicleSeatDescriptor {
  /** Logical seat id (e.g. `"driver"`, `"passenger_fr"`, `"passenger_rl"`, `"passenger_rr"`). */
  readonly id: string;
  /** `"driver"` owns vehicle controls & steering/pedal IK; `"passenger"` rides without disturbing AI or another driver. */
  readonly role: EcctrlSeatRole;
  /** Canonical door suffix associated with this seat (`"FL"`, `"FR"`, `"RL"`, `"RR"`). */
  readonly doorCode: string;
  readonly seatNode: THREE.Object3D | null;
  readonly exitNode: THREE.Object3D | null;
  readonly stepNode: THREE.Object3D | null;
  readonly handleNode: THREE.Object3D | null;
  readonly seatOffset: [number, number, number];
  readonly exitOffset: [number, number, number];
  readonly stepOffset: [number, number, number] | undefined;
  readonly handleOffset: [number, number, number] | undefined;
}

export interface ResolvedVehicleDriverSockets {
  readonly driverSeat: THREE.Object3D | null;
  readonly driverExit: THREE.Object3D | null;
  readonly doorStep: THREE.Object3D | null;
  readonly doorHandle: THREE.Object3D | null;
  readonly steeringWheel: THREE.Object3D | null;
  readonly handLeft: THREE.Object3D | null;
  readonly handRight: THREE.Object3D | null;
  readonly footLeft: THREE.Object3D | null;
  readonly footRight: THREE.Object3D | null;
  /** Seat offset in vehicle-root local coordinates (defaults to `[0, 0.35, 0]` when no seat socket exists). */
  readonly seatOffset: [number, number, number];
  /** Exit offset in vehicle-root local coordinates (defaults to `[1.45, 0, 0]` when no exit socket exists). */
  readonly exitOffset: [number, number, number];
  /** Optional door threshold step point in vehicle-root local coordinates. */
  readonly stepOffset: [number, number, number] | undefined;
  /** Optional door handle point in vehicle-root local coordinates. */
  readonly handleOffset: [number, number, number] | undefined;
  /** All discovered seats on the vehicle (`driver` first, followed by any `Socket_Seat_*` passenger seats). */
  readonly seats: readonly VehicleSeatDescriptor[];
}

const _socketWorld = new THREE.Vector3();
const _rootInvMat = new THREE.Matrix4();

function findFirstNamedNode(
  roots: readonly THREE.Object3D[],
  candidates: readonly string[]
): THREE.Object3D | null {
  for (let c = 0; c < candidates.length; c++) {
    const name = candidates[c]!;
    for (let r = 0; r < roots.length; r++) {
      const found = roots[r]!.getObjectByName(name);
      if (found) return found;
    }
  }
  return null;
}

function nodeOffsetInRoot(
  node: THREE.Object3D | null,
  referenceRoot: THREE.Object3D
): [number, number, number] | undefined {
  if (!node) return undefined;
  referenceRoot.updateWorldMatrix(true, false);
  node.updateWorldMatrix(true, false);
  _rootInvMat.copy(referenceRoot.matrixWorld).invert();
  node.getWorldPosition(_socketWorld).applyMatrix4(_rootInvMat);
  return [_socketWorld.x, _socketWorld.y, _socketWorld.z];
}

function inferDoorCode(seatName: string, seatOffset: Vec3Tuple): string {
  const m = /_(FL|FR|RL|RR|L|R)$/i.exec(seatName);
  if (m) {
    const up = m[1]!.toUpperCase();
    if (up === "L") return seatOffset[2] < -0.15 ? "RL" : "FL";
    if (up === "R") return seatOffset[2] < -0.15 ? "RR" : "FR";
    return up;
  }
  const leftSide = seatOffset[0] >= 0;
  const rear = seatOffset[2] < -0.15;
  return rear ? (leftSide ? "RL" : "RR") : (leftSide ? "FL" : "FR");
}

function normalizeSeatId(nodeName: string, role: EcctrlSeatRole, doorCode: string): string {
  if (role === "driver") return "driver";
  const cleaned = nodeName
    .replace(/^Socket_Seat_/i, "")
    .replace(/^Socket_/i, "")
    .replace(/^Seat_/i, "")
    .toLowerCase();
  if (!cleaned || cleaned === "driver" || cleaned === "driverseat") {
    return `passenger_${doorCode.toLowerCase()}`;
  }
  return cleaned.startsWith("passenger") ? cleaned : `passenger_${cleaned}`;
}

/**
 * Discovers all driver and passenger seats (`Socket_Seat_Driver`, `Socket_Seat_FR`, `Socket_Seat_RL`,
 * `Socket_Seat_RR`, or any `Socket_Seat_*` / `Seat_*` glTF `Object3D` node) along with each seat's
 * matching exit, threshold step, and door-handle sockets.
 */
export function resolveVehicleSeats(
  primaryRoot: THREE.Object3D,
  extraRoots: readonly THREE.Object3D[] = [],
  defaults?: {
    readonly seatOffset?: Vec3Tuple;
    readonly exitOffset?: Vec3Tuple;
  }
): readonly VehicleSeatDescriptor[] {
  const roots = extraRoots.length > 0 ? [primaryRoot, ...extraRoots] : [primaryRoot];
  const discoveredNodes: THREE.Object3D[] = [];
  const seen = new Set<THREE.Object3D>();

  const driverNode = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.driverSeat);
  if (driverNode) {
    seen.add(driverNode);
    discoveredNodes.push(driverNode);
  }

  const seatPattern = /^(?:Socket_Seat_|Seat_|Socket_PassengerSeat)/i;
  for (let r = 0; r < roots.length; r++) {
    roots[r]!.traverse((obj) => {
      if (seen.has(obj)) return;
      if (seatPattern.test(obj.name)) {
        seen.add(obj);
        discoveredNodes.push(obj);
      }
    });
  }

  const defSeat = defaults?.seatOffset ?? [0, 0.35, 0];
  const defExit = defaults?.exitOffset ?? [1.45, 0, 0];

  if (discoveredNodes.length === 0) {
    const exitNode = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.driverExit);
    const stepNode = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.doorStep);
    const handleNode = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.doorHandle);
    const seatOff: [number, number, number] = [defSeat[0], defSeat[1], defSeat[2]];
    const exitOff = nodeOffsetInRoot(exitNode, primaryRoot) ?? [defExit[0], defExit[1], defExit[2]];
    return [
      {
        id: "driver",
        role: "driver",
        doorCode: inferDoorCode("driver", seatOff),
        seatNode: null,
        exitNode,
        stepNode,
        handleNode,
        seatOffset: seatOff,
        exitOffset: exitOff,
        stepOffset: nodeOffsetInRoot(stepNode, primaryRoot),
        handleOffset: nodeOffsetInRoot(handleNode, primaryRoot),
      },
    ];
  }

  const seats: VehicleSeatDescriptor[] = [];
  let assignedDriver = false;

  for (let i = 0; i < discoveredNodes.length; i++) {
    const node = discoveredNodes[i]!;
    const isDriverNode =
      !assignedDriver &&
      (node === driverNode || /driver/i.test(node.name));
    const role: EcctrlSeatRole = isDriverNode ? "driver" : "passenger";
    if (isDriverNode) assignedDriver = true;

    const seatOffset = nodeOffsetInRoot(node, primaryRoot) ?? [defSeat[0], defSeat[1], defSeat[2]];
    const doorCode = inferDoorCode(node.name, seatOffset);
    const sideSign = seatOffset[0] < -0.05 || doorCode.endsWith("R") ? -1 : 1;

    const exitCandidates =
      role === "driver"
        ? [
            ...CANONICAL_VEHICLE_SOCKET_NAMES.driverExit,
            `Socket_Exit_${doorCode}`,
          ]
        : [
            `Socket_Exit_${doorCode}`,
            `Socket_PassengerExit_${doorCode}`,
            ...(sideSign > 0 ? ["Socket_Exit_FL", "Socket_DriverExit"] : ["Socket_Exit_FR"]),
          ];
    const stepCandidates = [
      `Socket_Step_${doorCode}`,
      `Socket_DoorStep_${doorCode}`,
      ...(role === "driver" ? CANONICAL_VEHICLE_SOCKET_NAMES.doorStep : []),
    ];
    const handleCandidates = [
      `IK_DoorHandle_${doorCode}`,
      `Socket_Handle_${doorCode}`,
      `Socket_DoorHandle_${doorCode}`,
      ...(role === "driver" ? CANONICAL_VEHICLE_SOCKET_NAMES.doorHandle : []),
    ];

    const exitNode = findFirstNamedNode(roots, exitCandidates);
    const stepNode = findFirstNamedNode(roots, stepCandidates);
    const handleNode = findFirstNamedNode(roots, handleCandidates);
    const fallbackExit: [number, number, number] = [
      Math.abs(defExit[0]) * sideSign,
      defExit[1],
      seatOffset[2],
    ];
    const exitOffset =
      nodeOffsetInRoot(exitNode, primaryRoot) ??
      (role === "driver" ? [defExit[0], defExit[1], defExit[2]] : fallbackExit);

    seats.push({
      id: normalizeSeatId(node.name, role, doorCode),
      role,
      doorCode,
      seatNode: node,
      exitNode,
      stepNode,
      handleNode,
      seatOffset,
      exitOffset,
      stepOffset: nodeOffsetInRoot(stepNode, primaryRoot),
      handleOffset: nodeOffsetInRoot(handleNode, primaryRoot),
    });
  }

  return seats;
}

/**
 * Discovers canonical glTF driver & passenger seats, exit, step, door-handle, steering-wheel, hand-IK,
 * and pedal-IK `Object3D` nodes directly from one or more vehicle scene subtrees.
 */
export function resolveVehicleDriverSockets(
  primaryRoot: THREE.Object3D,
  extraRoots: readonly THREE.Object3D[] = [],
  defaults?: {
    readonly seatOffset?: Vec3Tuple;
    readonly exitOffset?: Vec3Tuple;
  }
): ResolvedVehicleDriverSockets {
  const roots = extraRoots.length > 0 ? [primaryRoot, ...extraRoots] : [primaryRoot];
  const seats = resolveVehicleSeats(primaryRoot, extraRoots, defaults);
  const primarySeat = seats.find((s) => s.role === "driver") ?? seats[0]!;

  const steeringWheel = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.steeringWheel);
  const handLeft = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.handLeft);
  const handRight = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.handRight);
  const footLeft = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.footLeft);
  const footRight = findFirstNamedNode(roots, CANONICAL_VEHICLE_SOCKET_NAMES.footRight);

  return {
    driverSeat: primarySeat.seatNode,
    driverExit: primarySeat.exitNode,
    doorStep: primarySeat.stepNode,
    doorHandle: primarySeat.handleNode,
    steeringWheel,
    handLeft,
    handRight,
    footLeft,
    footRight,
    seatOffset: primarySeat.seatOffset,
    exitOffset: primarySeat.exitOffset,
    stepOffset: primarySeat.stepOffset,
    handleOffset: primarySeat.handleOffset,
    seats,
  };
}

/**
 * Deterministic zero-GC simulation clock and cubic-Bezier threshold sampler for
 * vehicle door open -> character step-in / slide -> door close & latch transitions.
 * Symmetrically supports both left-hand (`+X`) and right-hand (`-X`) driver and passenger doors.
 */
export class DoorTransition {
  declare elapsed: number;
  declare readonly outside: THREE.Vector3;
  declare readonly facing: THREE.Quaternion;
  declare readonly step: THREE.Vector3;
  declare readonly hip: THREE.Vector3;
  declare readonly rotation: THREE.Quaternion;

  declare readonly direction: DoorTransitionDirection;
  declare readonly openTime: number;
  declare readonly stepTime: number;
  declare readonly closeTime: number;
  declare readonly maxAngle: number;

  declare private readonly _doorway: THREE.Quaternion;
  declare private readonly _identity: THREE.Quaternion;
  declare private readonly _up: THREE.Vector3;

  constructor(
    direction: DoorTransitionDirection,
    exit: Vec3Tuple,
    seat: Vec3Tuple,
    handle?: Vec3Tuple,
    step?: Vec3Tuple,
    timing?: DoorTransitionTiming
  ) {
    this.elapsed = 0;
    this.outside = new THREE.Vector3();
    this.facing = new THREE.Quaternion();
    this.step = new THREE.Vector3();
    this.hip = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this._doorway = new THREE.Quaternion();
    this._identity = new THREE.Quaternion();
    this._up = new THREE.Vector3(0, 1, 0);
    this.direction = direction;
    this.openTime = timing?.openTime ?? DEFAULT_DOOR_OPEN_TIME;
    this.stepTime = timing?.stepTime ?? DEFAULT_DOOR_STEP_TIME;
    this.closeTime = timing?.closeTime ?? DEFAULT_DOOR_CLOSE_TIME;
    this.maxAngle = timing?.maxAngle ?? DEFAULT_DOOR_ANGLE;

    this.outside.set(exit[0], exit[1], exit[2]);
    if (step) {
      this.step.set(step[0], step[1], step[2]);
    } else {
      const sideSign = exit[0] < 0 ? -1 : 1;
      this.step.set(
        handle?.[0] ?? seat[0] + 0.62 * sideSign,
        seat[1],
        handle?.[2] ?? seat[2] - 0.28
      );
    }
  }

  get totalDuration(): number {
    return this.openTime + this.stepTime + this.closeTime;
  }

  get phase(): DoorTransitionPhase {
    if (this.elapsed < this.openTime) return "opening";
    if (this.elapsed < this.openTime + this.stepTime) return "sliding";
    if (this.elapsed < this.totalDuration) return "closing";
    return "latched";
  }

  get done(): boolean {
    return this.phase === "latched";
  }

  /** Normalized `0..1` seated progress (`0` = outside standing, `1` = fully seated). */
  get progress(): number {
    const t = smoothstep01((this.elapsed - this.openTime) / Math.max(1e-6, this.stepTime));
    return this.direction === "enter" ? t : 1 - t;
  }

  /** Target door hinge angle in radians (`0` when latched shut, peaks at `maxAngle` while crossing). */
  get targetDoorAngle(): number {
    if (this.done) return 0;
    const leadOpen = Math.max(0.04, this.openTime * (0.08 / DEFAULT_DOOR_OPEN_TIME));
    const leadClose = Math.max(0.04, this.closeTime * (0.11 / DEFAULT_DOOR_CLOSE_TIME));
    return (
      this.maxAngle *
      smoothstep01(this.elapsed / leadOpen) *
      (1 - smoothstep01((this.elapsed - this.openTime - this.stepTime) / leadClose))
    );
  }

  /** Continuous `0..1` hand reach weight toward the door handle during pull-open and pull-shut. */
  get handleReachWeight(): number {
    if (this.progress >= 0.5) return 0;
    const pull =
      smoothstep01(this.elapsed / 0.12) *
      (1 - smoothstep01((this.elapsed - 0.28) / 0.32));
    const closeStart = this.openTime + this.stepTime - 0.19;
    const close =
      smoothstep01((this.elapsed - closeStart) / 0.2) *
      (1 - smoothstep01((this.elapsed - (closeStart + 0.27)) / 0.2));
    return Math.max(pull, close);
  }

  advance(dt: number): void {
    if (Number.isFinite(dt) && dt > 0) {
      this.elapsed += dt;
    }
  }

  /**
   * Samples the occupant mount position (`this.hip`) and local orientation (`this.rotation`)
   * in vehicle-chassis local coordinates without heap allocation.
   */
  sample(seat: Vec3Tuple, standingOffset: THREE.Vector3): THREE.Vector3 {
    const t = this.progress;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;

    const sideSign = this.outside.x < 0 ? -1 : 1;
    const yaw = Math.atan2(this.step.x - this.outside.x, this.step.z - this.outside.z);
    this._doorway.setFromAxisAngle(this._up, yaw);
    const approach =
      this.direction === "enter" ? this.elapsed : this.totalDuration - this.elapsed;
    this.rotation
      .copy(this.facing)
      .slerp(this._doorway, smoothstep01(approach / Math.max(1e-6, this.openTime)))
      .slerp(this._identity, smoothstep01((t - 0.1) / 0.82));

    this.hip.copy(standingOffset).applyQuaternion(this.facing).add(this.outside).multiplyScalar(a);
    this.hip.x += b * (this.step.x + 0.55 * sideSign) + c * this.step.x + d * seat[0];
    this.hip.y += b * (seat[1] + 0.07) + c * (seat[1] - 0.04) + d * seat[1];
    this.hip.z += b * this.step.z + c * seat[2] + d * seat[2];
    return this.hip;
  }
}

export type EcctrlOccupantMode = "foot" | "entering" | "seated" | "exiting";
export type EcctrlDriverMode = EcctrlOccupantMode;

export interface EcctrlOccupantExitSpawn {
  readonly position: [number, number, number];
  readonly quaternion: [number, number, number, number];
  readonly linearVelocity: [number, number, number];
}
export type EcctrlDriverExitSpawn = EcctrlOccupantExitSpawn;

export interface EcctrlOccupantVisualState {
  /** Current possession phase (`"foot"`, `"entering"`, `"seated"`, or `"exiting"`). */
  mode: EcctrlOccupantMode;
  /** Active seat role (`"driver"` or `"passenger"`). Passengers never override AI or another driver's controls. */
  role: EcctrlSeatRole;
  /** Active seat id (`"driver"`, `"passenger_fr"`, `"passenger_rl"`, `"passenger_rr"`, etc., or `null` on foot). */
  seatId: string | null;
  /** `0` when standing outside, `1` when fully seated in the vehicle. */
  seatedProgress: number;
  /** Smoothly eased `0..1` blend weight for seated posture / sitting animation clip. */
  seatedBlend: number;
  /** Smoothly eased `0..1` reach weight for steering wheel / yoke and pedal IK (`0` when `role === "passenger"`). */
  controlsReachWeight: number;
  /** `0..1` door-handle reach weight while pulling this seat's door open or shut. */
  doorHandleWeight: number;
  /** Target door hinge angle in radians (`0` when shut/latched). */
  doorAngle: number;
  /** Mean steering wheel angle in radians sampled live from `vehicle.wheelsInfo`. */
  steerAngle: number;
  /** Normalized `[0, 1]` throttle pedal depression (`0` for passengers). */
  throttlePedal: number;
  /** Normalized `[0, 1]` brake pedal depression (`0` for passengers). */
  brakePedal: number;
  /** Live outer mount `THREE.Group` positioned in world space. */
  mount: THREE.Group;
  /** Live inner visual `THREE.Group` offset by `modelOffset`. */
  model: THREE.Group;
  /** Active vehicle handle during `"entering" | "seated" | "exiting"`, or `null` on foot. */
  vehicle: EcctrlVehicleHandle | null;
  /** Active character handle while on foot, or `null` when unmounted inside a vehicle. */
  character: EcctrlHandle | null;
  /** Simulation timestep in seconds for this frame (`world.timestep` or R3F delta fallback). */
  dt: number;
}
export type EcctrlDriverVisualState = EcctrlOccupantVisualState;

export interface BoardVehicleOptions {
  /**
   * Seat selector: `"driver"` (default), `"passenger"`, a specific seat id (`"passenger_fr"`, `"passenger_rl"`),
   * or a numeric seat index (`0` = driver, `1` = front passenger, …).
   */
  readonly seat?: string | number;
  /** Explicit role override (`"driver"` claims vehicle controls & steering wheel; `"passenger"` rides without touching `vehicle.setMovement`). */
  readonly role?: EcctrlSeatRole;
  /** Explicit seat offset in vehicle local coordinates (`[x, y, z]`). Overrides discovered socket when passed. */
  readonly seatOffset?: Vec3Tuple;
  /** Explicit exit offset in vehicle local coordinates (`[x, y, z]`). Overrides discovered socket when passed. */
  readonly exitOffset?: Vec3Tuple;
  /** Door threshold step offset in vehicle local coordinates. */
  readonly stepOffset?: Vec3Tuple;
  /** Door handle offset in vehicle local coordinates. */
  readonly handleOffset?: Vec3Tuple;
  /** Optional vehicle visual root(s) scanned via `resolveVehicleDriverSockets` for canonical glTF seats, doors & steering wheel. */
  readonly vehicleScene?: THREE.Object3D | readonly THREE.Object3D[];
  /** Optional callback invoked each frame during door transitions `(angleRad, latchedShut, doorCode)` to drive this seat's physical Rapier door joint. */
  readonly setDoorAngle?: (angleRad: number, latched: boolean, doorCode: string) => void;
  /** Steering wheel column spin multiplier relative to tire `steerAngle` (`default: 2.2`, active only when `role === "driver"`). */
  readonly steeringWheelRatio?: number;
  /** Local rotation axis on the steering wheel node (`default: [0, 0, 1]`). */
  readonly steeringWheelAxis?: Vec3Tuple;
  /** Door transition durations; pass `{ immediate: true }` to snap straight into the seat without a door animation. */
  readonly timing?: DoorTransitionTiming & { readonly immediate?: boolean };
}

export interface ExitVehicleOptions {
  readonly exitOffset?: Vec3Tuple;
  readonly timing?: DoorTransitionTiming & { readonly immediate?: boolean };
}

export interface EcctrlOccupantHandle {
  readonly mode: EcctrlOccupantMode;
  readonly role: EcctrlSeatRole;
  readonly seatId: string | null;
  readonly activeSeat: VehicleSeatDescriptor | null;
  readonly vehicle: EcctrlVehicleHandle | null;
  readonly sockets: ResolvedVehicleDriverSockets | null;
  readonly transition: DoorTransition | null;
  readonly mount: THREE.Group | null;
  readonly model: THREE.Group | null;
  /** True while `"entering"` or `"exiting"` door crossing is in progress. */
  readonly isTransitioning: boolean;
  /** True only when `role === "driver"` and `mode === "seated"` (ready to send driving commands to `vehicle.setMovement`). */
  readonly canDriveVehicle: boolean;
  /** Last computed world-space exit spawn (`position`, `quaternion`, `linearVelocity` via `body.velocityAtPoint`). */
  readonly lastExitSpawn: EcctrlOccupantExitSpawn | null;
  /** Live visual telemetry object mutated in place every `useFrame` (zero allocations). */
  readonly visualState: Readonly<EcctrlOccupantVisualState>;
  /** Boards `vehicle` into a driver or passenger seat (`role === "passenger"` never resets an AI or human driver's movement!). */
  boardVehicle: (vehicle: EcctrlVehicleHandle, options?: BoardVehicleOptions) => EcctrlOccupantMode;
  /** Exits `vehicle` from the occupied seat (only resets `vehicle` movement if `role === "driver"`). */
  exitVehicle: (options?: ExitVehicleOptions) => EcctrlOccupantExitSpawn | null;
}
export type EcctrlDriverHandle = EcctrlOccupantHandle;

export type EcctrlOccupantProps = Omit<ThreeElements["group"], "ref" | "children"> & {
  children?: ReactNode;
  /** Default seat role when `boardVehicle` omits `role`/`seat` (`default: "driver"`). */
  defaultRole?: EcctrlSeatRole;
  /** Live ref to the walking `<Ecctrl>` handle (may unmount while seated in a vehicle). */
  character?: RefObject<EcctrlHandle | null>;
  /** Optional `Object3D` anchor inside `<Ecctrl>` (when omitted, reads `character.current.body` + `footOffset`). */
  footAnchor?: RefObject<THREE.Object3D | null>;
  /** Local offset from `<Ecctrl>` capsule center to the character mount origin when `footAnchor` is omitted (`default: [0, 0, 0]`). */
  footOffset?: Vec3Tuple;
  /** Local offset applied to the inner model group (e.g. negated hip offset; `default: [0, 0, 0]`). */
  modelOffset?: Vec3Tuple;
  /**
   * Optional `EcctrlCameraControls` `target` ref automatically switched in `useFrame` with zero render lag:
   * - On foot: `EcctrlHandle`
   * - Entering / Exiting door: `mount` `THREE.Group`
   * - Seated `"driver"`: `EcctrlVehicleHandle` (or `mount` for `"passenger"` so passengers ride at their own seat offset!)
   */
  cameraTarget?: RefObject<EcctrlCameraTarget | null>;
  /** Pauses `DoorTransition` clock advancement when `true` (`default: false`). */
  paused?: boolean;
  /** Fired on possession mode edges (`"foot" -> "entering" -> "seated" -> "exiting" -> "foot"`). */
  onModeChange?: (
    mode: EcctrlOccupantMode,
    vehicle: EcctrlVehicleHandle | null,
    seat: VehicleSeatDescriptor | null
  ) => void;
  /** Fired when an exit completes with the exact upright world pose and `body.velocityAtPoint` linear velocity for remounting `<Ecctrl>`. */
  onExitComplete?: (spawn: EcctrlOccupantExitSpawn, vehicle: EcctrlVehicleHandle) => void;
  /**
   * Idiomatic zero-React-render `useFrame` visual hook called after positioning the occupant
   * (and spinning the steering wheel when `role === "driver"`). Use this for `AnimationMixer`, IK, or UIKit signals.
   */
  onVisualUpdate?: (state: Readonly<EcctrlOccupantVisualState>) => void;
};
export type EcctrlDriverProps = EcctrlOccupantProps;

function pickSeatDescriptor(
  seats: readonly VehicleSeatDescriptor[],
  seatSelector: string | number | undefined,
  explicitRole: EcctrlSeatRole | undefined,
  defaultRole: EcctrlSeatRole
): VehicleSeatDescriptor | null {
  if (seats.length === 0) return null;
  if (typeof seatSelector === "number") {
    const idx = Math.max(0, Math.min(seats.length - 1, Math.floor(seatSelector)));
    return seats[idx] ?? null;
  }
  if (typeof seatSelector === "string") {
    const lower = seatSelector.toLowerCase();
    const exact = seats.find(
      (s) =>
        s.id.toLowerCase() === lower ||
        s.seatNode?.name.toLowerCase() === lower ||
        s.doorCode.toLowerCase() === lower
    );
    if (exact) return exact;
    if (lower === "passenger") {
      return seats.find((s) => s.role === "passenger") ?? seats[1] ?? seats[0]!;
    }
    if (lower === "driver") {
      return seats.find((s) => s.role === "driver") ?? seats[0]!;
    }
  }
  const wantRole = explicitRole ?? defaultRole;
  if (wantRole === "passenger") {
    return seats.find((s) => s.role === "passenger") ?? seats[1] ?? seats[0]!;
  }
  return seats.find((s) => s.role === "driver") ?? seats[0]!;
}

/**
 * First-class multi-seat character occupant & vehicle possession rig for `@pinkaphant/ecctrl`.
 *
 * - `<EcctrlVehicle>` stays an independent physics controller that AI, NPCs, network peers, or human drivers can drive directly via `setMovement()` (even with zero human visual mounted).
 * - `<EcctrlOccupant>` (aliased as `<EcctrlDriver>`) mounts any human/NPC visual into either the `"driver"` seat (claiming vehicle reset + steering wheel / pedal visual drive) or any `"passenger"` seat (`Socket_Seat_FR`, `Socket_Seat_RL`, `Socket_Seat_RR`, etc.) without interrupting an AI or human driver.
 */
export const EcctrlOccupant: ForwardRefComponent<EcctrlOccupantProps, EcctrlOccupantHandle> =
  /* @__PURE__ */ forwardRef<EcctrlOccupantHandle, EcctrlOccupantProps>(
    (
      {
        children,
        defaultRole = "driver",
        character,
        footAnchor,
        footOffset,
        modelOffset,
        cameraTarget,
        paused = false,
        onModeChange,
        onExitComplete,
        onVisualUpdate,
        ...groupProps
      },
      forwardedRef
    ) => {
      const { world } = useRapier();
      const mountRef = useRef<THREE.Group>(null);
      const modelRef = useRef<THREE.Group>(null);

      // Keep latest callbacks/props in a ref so `useFrame` and imperative methods never churn closures
      const latestRef = useRef({
        defaultRole,
        character,
        footAnchor,
        footOffset,
        modelOffset,
        cameraTarget,
        paused,
        onModeChange,
        onExitComplete,
        onVisualUpdate,
      });
      latestRef.current.defaultRole = defaultRole;
      latestRef.current.character = character;
      latestRef.current.footAnchor = footAnchor;
      latestRef.current.footOffset = footOffset;
      latestRef.current.modelOffset = modelOffset;
      latestRef.current.cameraTarget = cameraTarget;
      latestRef.current.paused = paused;
      latestRef.current.onModeChange = onModeChange;
      latestRef.current.onExitComplete = onExitComplete;
      latestRef.current.onVisualUpdate = onVisualUpdate;

      const sessionRef = useRef({
        mode: "foot" as EcctrlOccupantMode,
        role: defaultRole as EcctrlSeatRole,
        seatId: null as string | null,
        doorCode: "FL",
        activeSeat: null as VehicleSeatDescriptor | null,
        vehicle: null as EcctrlVehicleHandle | null,
        sockets: null as ResolvedVehicleDriverSockets | null,
        seatOffset: [0, 0.35, 0] as [number, number, number],
        exitOffset: [1.45, 0, 0] as [number, number, number],
        stepOffset: undefined as [number, number, number] | undefined,
        handleOffset: undefined as [number, number, number] | undefined,
        transition: null as DoorTransition | null,
        setDoorAngle: undefined as ((angleRad: number, latched: boolean, doorCode: string) => void) | undefined,
        steeringWheelBaseQuat: null as THREE.Quaternion | null,
        steeringWheelRatio: 2.2,
        steeringWheelAxis: new THREE.Vector3(0, 0, 1),
        lastExitSpawn: null as EcctrlOccupantExitSpawn | null,
      });

      const scratch = useRef({
        vehPos: new THREE.Vector3(),
        vehQuat: new THREE.Quaternion(),
        invVehQuat: new THREE.Quaternion(),
        charPos: new THREE.Vector3(),
        charQuat: new THREE.Quaternion(),
        standingOffset: new THREE.Vector3(),
        exitWorldPos: new THREE.Vector3(),
        exitWorldVel: new THREE.Vector3(),
        exitUp: new THREE.Vector3(0, 1, 0),
        exitFwd: new THREE.Vector3(0, 0, 1),
        exitRight: new THREE.Vector3(1, 0, 0),
        exitMat: new THREE.Matrix4(),
        exitQuat: new THREE.Quaternion(),
        steerSpinQuat: new THREE.Quaternion(),
      });

      const visualStateRef = useRef<EcctrlOccupantVisualState>({
        mode: "foot",
        role: defaultRole,
        seatId: null,
        seatedProgress: 0,
        seatedBlend: 0,
        controlsReachWeight: 0,
        doorHandleWeight: 0,
        doorAngle: 0,
        steerAngle: 0,
        throttlePedal: 0,
        brakePedal: 0,
        mount: null as unknown as THREE.Group,
        model: null as unknown as THREE.Group,
        vehicle: null,
        character: null,
        dt: 0,
      });

      const setMode = useCallback(
        (
          nextMode: EcctrlOccupantMode,
          nextVeh: EcctrlVehicleHandle | null,
          nextSeat: VehicleSeatDescriptor | null
        ) => {
          const s = sessionRef.current;
          const changed =
            s.mode !== nextMode || s.vehicle !== nextVeh || s.activeSeat !== nextSeat;
          s.mode = nextMode;
          s.vehicle = nextVeh;
          s.activeSeat = nextSeat;
          visualStateRef.current.mode = nextMode;
          visualStateRef.current.vehicle = nextVeh;
          visualStateRef.current.role = s.role;
          visualStateRef.current.seatId = s.seatId;
          if (changed) {
            latestRef.current.onModeChange?.(nextMode, nextVeh, nextSeat);
          }
        },
        []
      );

      const computeExitSpawn = useCallback(
        (veh: EcctrlVehicleHandle, exitLocal: Vec3Tuple): EcctrlOccupantExitSpawn => {
          const sc = scratch.current;
          const body = veh.body;
          if (body) {
            const t = body.translation();
            const r = body.rotation();
            sc.vehPos.set(t.x, t.y, t.z);
            sc.vehQuat.set(r.x, r.y, r.z, r.w);
          } else {
            sc.vehPos.copy(veh.currPos);
            sc.vehQuat.copy(veh.currQuat);
          }

          if (veh.upAxis && veh.upAxis.lengthSq() > 1e-8) {
            sc.exitUp.copy(veh.upAxis).normalize();
          } else {
            sc.exitUp.set(0, 1, 0);
          }

          sc.exitWorldPos
            .set(exitLocal[0], exitLocal[1], exitLocal[2])
            .applyQuaternion(sc.vehQuat)
            .add(sc.vehPos);

          sc.exitFwd.set(0, 0, 1).applyQuaternion(sc.vehQuat).projectOnPlane(sc.exitUp);
          if (sc.exitFwd.lengthSq() < 1e-8) {
            sc.exitFwd.set(1, 0, 0).applyQuaternion(sc.vehQuat).projectOnPlane(sc.exitUp);
          }
          sc.exitFwd.normalize();
          sc.exitRight.crossVectors(sc.exitUp, sc.exitFwd).normalize();
          sc.exitMat.makeBasis(sc.exitRight, sc.exitUp, sc.exitFwd);
          sc.exitQuat.setFromRotationMatrix(sc.exitMat);

          if (body && typeof body.velocityAtPoint === "function") {
            const vp = body.velocityAtPoint(sc.exitWorldPos);
            sc.exitWorldVel.set(vp.x, vp.y, vp.z);
          } else {
            sc.exitWorldVel.copy(veh.currLinVel);
          }

          return {
            position: [sc.exitWorldPos.x, sc.exitWorldPos.y, sc.exitWorldPos.z],
            quaternion: [sc.exitQuat.x, sc.exitQuat.y, sc.exitQuat.z, sc.exitQuat.w],
            linearVelocity: [sc.exitWorldVel.x, sc.exitWorldVel.y, sc.exitWorldVel.z],
          };
        },
        []
      );

      const restoreSteeringWheelRest = useCallback(() => {
        const s = sessionRef.current;
        if (s.role === "driver" && s.sockets?.steeringWheel && s.steeringWheelBaseQuat) {
          s.sockets.steeringWheel.quaternion.copy(s.steeringWheelBaseQuat);
        }
        s.steeringWheelBaseQuat = null;
      }, []);

      const boardVehicle = useCallback(
        (vehicle: EcctrlVehicleHandle, options?: BoardVehicleOptions): EcctrlOccupantMode => {
          const s = sessionRef.current;
          const sc = scratch.current;
          const charHandle = latestRef.current.character?.current ?? null;

          // Always clear the walking character's own outgoing movement
          charHandle?.resetMovement();
          if (s.vehicle && s.vehicle !== vehicle) {
            if (s.role === "driver") s.vehicle.resetMovement();
            s.setDoorAngle?.(0, true, s.doorCode);
          }
          restoreSteeringWheelRest();

          // Discover canonical glTF seats & sockets when `vehicleScene` is provided
          let sockets: ResolvedVehicleDriverSockets | null = null;
          if (options?.vehicleScene) {
            const roots = Array.isArray(options.vehicleScene)
              ? options.vehicleScene
              : [options.vehicleScene as THREE.Object3D];
            if (roots.length > 0 && roots[0]) {
              sockets = resolveVehicleDriverSockets(roots[0], roots.slice(1), {
                seatOffset: options.seatOffset,
                exitOffset: options.exitOffset,
              });
            }
          }
          s.sockets = sockets;

          const pickedSeat = sockets
            ? pickSeatDescriptor(
                sockets.seats,
                options?.seat,
                options?.role,
                latestRef.current.defaultRole
              )
            : null;

          const resolvedRole: EcctrlSeatRole =
            options?.role ??
            pickedSeat?.role ??
            (options?.seat === "passenger" || (typeof options?.seat === "number" && options.seat > 0)
              ? "passenger"
              : latestRef.current.defaultRole);

          // ONLY reset vehicle movement when claiming the `"driver"` role — passengers never interrupt an AI or human driver!
          if (resolvedRole === "driver") {
            vehicle.resetMovement();
          }

          const defaultSideSign = resolvedRole === "passenger" ? -1 : 1;
          const seat =
            options?.seatOffset ??
            pickedSeat?.seatOffset ??
            [0.35 * defaultSideSign, 0.35, 0];
          const exit =
            options?.exitOffset ??
            pickedSeat?.exitOffset ??
            [1.45 * defaultSideSign, 0, seat[2]];

          s.role = resolvedRole;
          s.doorCode = pickedSeat?.doorCode ?? inferDoorCode(String(options?.seat ?? resolvedRole), seat);
          s.seatId =
            pickedSeat?.id ??
            (typeof options?.seat === "string"
              ? options.seat
              : resolvedRole === "driver"
                ? "driver"
                : `passenger_${s.doorCode.toLowerCase()}`);

          const resolvedDescriptor: VehicleSeatDescriptor = pickedSeat ?? {
            id: s.seatId,
            role: resolvedRole,
            doorCode: s.doorCode,
            seatNode: null,
            exitNode: null,
            stepNode: null,
            handleNode: null,
            seatOffset: [seat[0], seat[1], seat[2]],
            exitOffset: [exit[0], exit[1], exit[2]],
            stepOffset: options?.stepOffset
              ? [options.stepOffset[0], options.stepOffset[1], options.stepOffset[2]]
              : undefined,
            handleOffset: options?.handleOffset
              ? [options.handleOffset[0], options.handleOffset[1], options.handleOffset[2]]
              : undefined,
          };

          s.seatOffset = [seat[0], seat[1], seat[2]];
          s.exitOffset = [exit[0], exit[1], exit[2]];
          s.stepOffset = options?.stepOffset
            ? [options.stepOffset[0], options.stepOffset[1], options.stepOffset[2]]
            : pickedSeat?.stepOffset;
          s.handleOffset = options?.handleOffset
            ? [options.handleOffset[0], options.handleOffset[1], options.handleOffset[2]]
            : pickedSeat?.handleOffset;
          s.setDoorAngle = options?.setDoorAngle;
          s.steeringWheelRatio = options?.steeringWheelRatio ?? 2.2;
          const ax = options?.steeringWheelAxis ?? [0, 0, 1];
          s.steeringWheelAxis.set(ax[0], ax[1], ax[2]);
          if (s.steeringWheelAxis.lengthSq() > 1e-8) s.steeringWheelAxis.normalize();
          else s.steeringWheelAxis.set(0, 0, 1);
          s.steeringWheelBaseQuat =
            resolvedRole === "driver" && sockets?.steeringWheel
              ? sockets.steeringWheel.quaternion.clone()
              : null;

          if (options?.timing?.immediate) {
            s.transition = null;
            s.setDoorAngle?.(0, true, s.doorCode);
            if (latestRef.current.cameraTarget) {
              latestRef.current.cameraTarget.current = vehicle;
            }
            setMode("seated", vehicle, resolvedDescriptor);
            return "seated";
          }

          const transition = new DoorTransition(
            "enter",
            s.exitOffset,
            s.seatOffset,
            s.handleOffset,
            s.stepOffset,
            options?.timing
          );

          const vBody = vehicle.body;
          if (vBody) {
            const vt = vBody.translation();
            const vr = vBody.rotation();
            sc.vehPos.set(vt.x, vt.y, vt.z);
            sc.vehQuat.set(vr.x, vr.y, vr.z, vr.w);
          } else {
            sc.vehPos.copy(vehicle.currPos);
            sc.vehQuat.copy(vehicle.currQuat);
          }
          sc.invVehQuat.copy(sc.vehQuat).invert();

          if (charHandle?.body) {
            const ct = charHandle.body.translation();
            const cr = charHandle.body.rotation();
            sc.charPos.set(ct.x, ct.y, ct.z);
            sc.charQuat.set(cr.x, cr.y, cr.z, cr.w);
            transition.outside.copy(sc.charPos).sub(sc.vehPos).applyQuaternion(sc.invVehQuat);
            transition.facing.copy(sc.charQuat).premultiply(sc.invVehQuat);
          } else if (mountRef.current) {
            mountRef.current.getWorldPosition(sc.charPos);
            mountRef.current.getWorldQuaternion(sc.charQuat);
            transition.outside.copy(sc.charPos).sub(sc.vehPos).applyQuaternion(sc.invVehQuat);
            transition.facing.copy(sc.charQuat).premultiply(sc.invVehQuat);
          }

          s.transition = transition;
          if (latestRef.current.cameraTarget && mountRef.current) {
            latestRef.current.cameraTarget.current = mountRef.current;
          }
          setMode("entering", vehicle, resolvedDescriptor);
          return "entering";
        },
        [restoreSteeringWheelRest, setMode]
      );

      const finishExit = useCallback(
        (veh: EcctrlVehicleHandle, exitLocal: Vec3Tuple): EcctrlOccupantExitSpawn => {
          const s = sessionRef.current;
          s.setDoorAngle?.(0, true, s.doorCode);
          restoreSteeringWheelRest();
          s.transition = null;
          s.sockets = null;
          s.setDoorAngle = undefined;
          s.seatId = null;
          const spawn = computeExitSpawn(veh, exitLocal);
          s.lastExitSpawn = spawn;
          setMode("foot", null, null);
          if (latestRef.current.cameraTarget) {
            latestRef.current.cameraTarget.current =
              latestRef.current.character?.current ?? mountRef.current;
          }
          latestRef.current.onExitComplete?.(spawn, veh);
          return spawn;
        },
        [computeExitSpawn, restoreSteeringWheelRest, setMode]
      );

      const exitVehicle = useCallback(
        (options?: ExitVehicleOptions): EcctrlOccupantExitSpawn | null => {
          const s = sessionRef.current;
          const veh = s.vehicle;
          if (!veh) return null;

          // Only release vehicle controls when the driver exits — a passenger hopping out leaves an AI/human driver driving!
          if (s.role === "driver") {
            veh.resetMovement();
          }
          const exitLocal: [number, number, number] = options?.exitOffset
            ? [options.exitOffset[0], options.exitOffset[1], options.exitOffset[2]]
            : s.exitOffset;
          s.exitOffset = exitLocal;

          if (options?.timing?.immediate) {
            return finishExit(veh, exitLocal);
          }

          const transition = new DoorTransition(
            "exit",
            exitLocal,
            s.seatOffset,
            s.handleOffset,
            s.stepOffset,
            options?.timing
          );
          s.transition = transition;
          if (latestRef.current.cameraTarget && mountRef.current) {
            latestRef.current.cameraTarget.current = mountRef.current;
          }
          setMode("exiting", veh, s.activeSeat);
          return null;
        },
        [finishExit, setMode]
      );

      useImperativeHandle(
        forwardedRef,
        () => ({
          get mode() {
            return sessionRef.current.mode;
          },
          get role() {
            return sessionRef.current.role;
          },
          get seatId() {
            return sessionRef.current.seatId;
          },
          get activeSeat() {
            return sessionRef.current.activeSeat;
          },
          get vehicle() {
            return sessionRef.current.vehicle;
          },
          get sockets() {
            return sessionRef.current.sockets;
          },
          get transition() {
            return sessionRef.current.transition;
          },
          get mount() {
            return mountRef.current;
          },
          get model() {
            return modelRef.current;
          },
          get isTransitioning() {
            const m = sessionRef.current.mode;
            return m === "entering" || m === "exiting";
          },
          get canDriveVehicle() {
            return (
              sessionRef.current.role === "driver" &&
              sessionRef.current.mode === "seated" &&
              sessionRef.current.vehicle !== null
            );
          },
          get lastExitSpawn() {
            return sessionRef.current.lastExitSpawn;
          },
          get visualState() {
            return visualStateRef.current;
          },
          boardVehicle,
          exitVehicle,
        }),
        [boardVehicle, exitVehicle]
      );

      useFrame((_, rawDelta) => {
        const mount = mountRef.current;
        const model = modelRef.current;
        if (!mount || !model) return;

        const latest = latestRef.current;
        const s = sessionRef.current;
        const sc = scratch.current;
        const vs = visualStateRef.current;

        const stepDt =
          latest.paused
            ? 0
            : world.timestep > 0
              ? world.timestep
              : Number.isFinite(rawDelta) && rawDelta > 0
                ? Math.min(rawDelta, 0.1)
                : 0;

        const mOff = latest.modelOffset;
        if (mOff) model.position.set(mOff[0], mOff[1], mOff[2]);
        else model.position.set(0, 0, 0);

        const fOff = latest.footOffset;
        if (fOff) sc.standingOffset.set(fOff[0], fOff[1], fOff[2]);
        else sc.standingOffset.set(0, 0, 0);

        let transition = s.transition;
        if (transition && s.vehicle) {
          if (stepDt > 0) {
            transition.advance(stepDt);
          }
          const angle = transition.targetDoorAngle;
          const done = transition.done;
          s.setDoorAngle?.(angle, done, s.doorCode);

          if (done) {
            if (transition.direction === "enter") {
              s.transition = null;
              transition = null;
              setMode("seated", s.vehicle, s.activeSeat);
            } else {
              finishExit(s.vehicle, s.exitOffset);
              transition = null;
            }
          }
        }

        const veh = s.vehicle;
        const charHandle = latest.character?.current ?? null;
        const isDriver = s.role === "driver";

        // Both seated drivers and seated passengers follow `veh` on `EcctrlCameraControls`
        // so cockpit delta-yaw & TPS chase heading work identically (while `eyeSocket` on the occupant's head places their exact seat view).
        if (latest.cameraTarget) {
          if (transition) {
            latest.cameraTarget.current = mount;
          } else if (veh) {
            latest.cameraTarget.current = veh;
          } else if (charHandle) {
            latest.cameraTarget.current = charHandle;
          }
        }

        let meanSteerAngle = 0;
        let throttlePedal = 0;
        let brakePedal = 0;

        if (veh) {
          const vBody = veh.body;
          if (vBody) {
            const vt = vBody.translation();
            const vr = vBody.rotation();
            sc.vehPos.set(vt.x, vt.y, vt.z);
            sc.vehQuat.set(vr.x, vr.y, vr.z, vr.w);
          } else {
            sc.vehPos.copy(veh.currPos);
            sc.vehQuat.copy(veh.currQuat);
          }

          mount.quaternion.copy(sc.vehQuat);
          if (transition) {
            mount.position.copy(transition.sample(s.seatOffset, sc.standingOffset));
          } else {
            mount.position.set(s.seatOffset[0], s.seatOffset[1], s.seatOffset[2]);
          }
          mount.position.applyQuaternion(sc.vehQuat).add(sc.vehPos);
          if (transition) {
            mount.quaternion.multiply(transition.rotation);
          }

          // Sample live steering angle from `EcctrlVehicleHandle`
          let steerCount = 0;
          for (const w of veh.wheelsInfo.values()) {
            if (w.current.steerWheel) {
              meanSteerAngle += w.current.steerAngle;
              steerCount += 1;
            }
          }
          if (steerCount > 0) meanSteerAngle /= steerCount;

          if (isDriver) {
            const vin = veh.input;
            const stickY = vin.joystickL?.y ?? 0;
            const fwdDigital =
              (vin.forward || vin.throttleUp ? 1 : 0) -
              (vin.backward || vin.throttleDown ? 1 : 0);
            throttlePedal = Math.min(1, Math.abs(Math.max(-1, Math.min(1, fwdDigital + stickY))));
            brakePedal = vin.brake ? 1 : 0;

            if (s.sockets?.steeringWheel && s.steeringWheelBaseQuat) {
              sc.steerSpinQuat.setFromAxisAngle(
                s.steeringWheelAxis,
                -meanSteerAngle * s.steeringWheelRatio
              );
              s.sockets.steeringWheel.quaternion
                .copy(s.steeringWheelBaseQuat)
                .multiply(sc.steerSpinQuat);
              s.sockets.steeringWheel.updateMatrixWorld();
            }
          }
        } else {
          const anchor = latest.footAnchor?.current ?? null;
          if (anchor) {
            anchor.updateWorldMatrix(true, false);
            anchor.getWorldPosition(mount.position);
            anchor.getWorldQuaternion(mount.quaternion);
          } else if (charHandle?.body) {
            const ct = charHandle.body.translation();
            const cr = charHandle.body.rotation();
            mount.quaternion.set(cr.x, cr.y, cr.z, cr.w);
            mount.position
              .copy(sc.standingOffset)
              .applyQuaternion(mount.quaternion)
              .add(sc.charPos.set(ct.x, ct.y, ct.z));
          } else if (charHandle) {
            mount.quaternion.copy(charHandle.currQuat);
            mount.position
              .copy(sc.standingOffset)
              .applyQuaternion(mount.quaternion)
              .add(charHandle.currPos);
          }
        }

        mount.updateMatrixWorld(true);

        const progress = veh ? (transition ? transition.progress : 1) : 0;
        vs.mode = s.mode;
        vs.role = s.role;
        vs.seatId = s.seatId;
        vs.seatedProgress = progress;
        vs.seatedBlend = smoothstep01((progress - 0.05) / 0.8);
        vs.controlsReachWeight = isDriver ? smoothstep01((progress - 0.55) / 0.45) : 0;
        vs.doorHandleWeight = transition ? transition.handleReachWeight : 0;
        vs.doorAngle = transition ? transition.targetDoorAngle : 0;
        vs.steerAngle = meanSteerAngle;
        vs.throttlePedal = throttlePedal;
        vs.brakePedal = brakePedal;
        vs.mount = mount;
        vs.model = model;
        vs.vehicle = veh;
        vs.character = charHandle;
        vs.dt = stepDt;

        latest.onVisualUpdate?.(vs);
      });

      const defaultMemoProps = useMemo(() => groupProps, [groupProps]);

      return (
        <group ref={mountRef} {...defaultMemoProps}>
          <group ref={modelRef}>{children}</group>
        </group>
      );
    }
  );

export const MemoizedEcctrlOccupant = React.memo(EcctrlOccupant);
/** Convenience alias for `<EcctrlOccupant>` (`defaultRole="driver"`). */
export const EcctrlDriver = MemoizedEcctrlOccupant;

export default MemoizedEcctrlOccupant;
