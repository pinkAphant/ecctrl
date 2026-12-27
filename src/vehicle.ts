/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

export { default as EcctrlVehicle } from "./vehicles/EcctrlVehicle";
export type {
  CarConfigType,
  DroneConfigType,
  EcctrlVehicleHandle,
  EcctrlVehicleProps,
  PropellersInfoType,
  WheelsInfoType,
} from "./vehicles/EcctrlVehicle";

export { default as ShapeCastWheel } from "./vehicles/components/ShapeCastWheel";
export type {
  DriveWheelConfigType,
  ShapeCastWheelProps,
  SteerWheelConfigType,
  WheelInfoType,
} from "./vehicles/components/ShapeCastWheel";

export { default as ThrustPropeller } from "./vehicles/components/ThrustPropeller";
export type {
  PropellerInfoType,
  ThrustPropellerProps,
} from "./vehicles/components/ThrustPropeller";

export {
  EcctrlBreakawayJoint,
  contactForceImpulseNs,
  enableAssemblyColliderHooks,
  getAssemblyWorldRegistry,
  scheduleWheelArchClearance,
  setAssemblyBodyRoot,
  shouldExcludeAssemblyWheelHit,
  unregisterAssemblyBody,
  useAssemblyContactFilter,
} from "./vehicles/breakawayControl";
export type {
  AssemblyWorldRegistry,
  BreakawayJointKind,
  BreakawayMotorDrive,
  EcctrlBreakawayJointHandle,
  EcctrlBreakawayJointProps,
  QuatArray,
  Vec3Array,
} from "./vehicles/breakawayControl";

export type { ReadonlyVehicleInput, VehicleInput } from "./vehicles/types";
export { hasCarWakeInput, resolveThrottleCommand } from "./vehicles/input";
export {
  DEFAULT_WATER_CONFIG,
  submersionGate,
  surfacePaddleFactor,
  waterMediumGain,
  waterThrottle,
  waterYawError,
} from "./vehicles/waterControl";
export type { WaterConfigType, WaterState } from "./vehicles/waterControl";
export {
  DEFAULT_HELI_CONFIG,
  classifyHeliRotor,
  createHeliState,
  hasHeliInput,
  stepHeliControl,
} from "./vehicles/heliControl";
export type { HeliConfigType, HeliRotorRole, HeliState, StepHeliParams } from "./vehicles/heliControl";
export {
  DEFAULT_FLIGHT_CONFIG,
  createFlightState,
  evaluateWingLiftCoef,
  hasFlightInput,
  stepFlightControl,
} from "./vehicles/flightControl";
export type { FlightConfigType, FlightState, StepFlightParams } from "./vehicles/flightControl";
