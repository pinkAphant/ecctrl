/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

export { default as Ecctrl } from "./character/Ecctrl";
export type { EcctrlProps, EcctrlHandle } from "./character/Ecctrl";
export {
  CANONICAL_VEHICLE_SOCKET_NAMES,
  DEFAULT_DOOR_ANGLE,
  DEFAULT_DOOR_CLOSE_TIME,
  DEFAULT_DOOR_OPEN_TIME,
  DEFAULT_DOOR_STEP_TIME,
  DoorTransition,
  EcctrlDriver,
  MemoizedEcctrlOccupant as EcctrlOccupant,
  resolveVehicleDriverSockets,
  resolveVehicleSeats,
  smoothstep01,
} from "./character/EcctrlDriver";
export type {
  BoardVehicleOptions,
  DoorTransitionDirection,
  DoorTransitionPhase,
  DoorTransitionTiming,
  EcctrlDriverExitSpawn,
  EcctrlDriverHandle,
  EcctrlDriverMode,
  EcctrlDriverProps,
  EcctrlDriverVisualState,
  EcctrlOccupantExitSpawn,
  EcctrlOccupantHandle,
  EcctrlOccupantMode,
  EcctrlOccupantProps,
  EcctrlOccupantVisualState,
  EcctrlSeatRole,
  ExitVehicleOptions,
  ResolvedVehicleDriverSockets,
  Vec3Tuple,
  VehicleSeatDescriptor,
} from "./character/EcctrlDriver";
export * from "./character/animation";
export type { MovementInput, ReadonlyMovementInput } from "./character/types";
export type { EcctrlUserDataType } from "./shared/types";
