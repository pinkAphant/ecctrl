/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import { clamp } from "three/src/math/MathUtils.js";
import { resolveThrottleCommand, inputAxis } from "./input";
import type { VehicleInput } from "./types";

export type WaterConfigType = {
    /** Disk immersion [0, 1] at and below which water thrust is zero (dry/ventilated). */
    minSubmersion: number;
    /** Disk immersion [0, 1] at and above which full water thrust is reached. */
    fullSubmersion: number;
    /** Thrust fraction in pure air (0 = marine screw/waterjet; > 0 = amphibious air-water mixer). */
    airThrustScale: number;
    /** Reverse thrust multiplier relative to forward thrust. */
    reverseThrustScale: number;
    /** Hull submersion [0, 1] required before helm steering engages. */
    steeringSubmersion: number;
    /** Maximum helm yaw rate in rad/s. */
    maxYawRate: number;
    /** Helm yaw-rate PD velocity gain. */
    YAW_VEL_P: number;
    /** Hydrodynamic lateral keel grip factor damping sideways drift when submerged. */
    lateralDragFactor: number;
    /** Longitudinal water brake drag factor when `input.brake` is active. */
    brakeDragFactor: number;
};

export interface WaterState {
    /** Hull submerged volume fraction in [0, 1]. */
    submergedFraction: number;
    /** Default propulsion disk/nozzle immersion in [0, 1] (defaults to `submergedFraction`). */
    nozzleSubmerged?: number;
    /** Optional per-propeller immersion in [0, 1], keyed by ThrustPropeller `name` or `id`. */
    nozzleSubmergedByName?: Readonly<Record<string, number>>;
}

export const DEFAULT_WATER_CONFIG: WaterConfigType = {
    minSubmersion: 0.02,
    fullSubmersion: 0.25,
    airThrustScale: 0,
    reverseThrustScale: 0.3,
    steeringSubmersion: 0.02,
    maxYawRate: 1.5,
    YAW_VEL_P: 4,
    lateralDragFactor: 3.2,
    brakeDragFactor: 0.7,
};

export function submersionGate(submergedFraction: number, config: Partial<WaterConfigType> = DEFAULT_WATER_CONFIG): number {
    if (!(submergedFraction > 0)) return 0;
    const min = Math.max(0, config.minSubmersion ?? DEFAULT_WATER_CONFIG.minSubmersion);
    const full = Math.max(min + 1e-6, config.fullSubmersion ?? DEFAULT_WATER_CONFIG.fullSubmersion);
    const t = clamp((submergedFraction - min) / (full - min), 0, 1);
    return t * t * (3 - 2 * t);
}

export function waterMediumGain(submergedFraction: number, config: Partial<WaterConfigType> = DEFAULT_WATER_CONFIG): number {
    return waterGainFromGate(submersionGate(submergedFraction, config), config);
}

export function waterGainFromGate(wet: number, config: Partial<WaterConfigType>): number {
    const air = clamp(config.airThrustScale ?? DEFAULT_WATER_CONFIG.airThrustScale, 0, 1);
    return air + (1 - air) * wet;
}

/**
 * Parabolic surface-piercing disk asymmetry `4 * s * (1 - s)`:
 * 0 in pure air (`s = 0`) or fully submerged (`s = 1`), peaking at `1` when half-submerged (`s = 0.5`).
 */
export function surfacePaddleFactor(submergedFraction: number): number {
    const s = clamp(submergedFraction, 0, 1);
    return 4 * s * (1 - s);
}

export function waterDriveDemand(signed: number, config: Partial<WaterConfigType>): number {
    if (signed >= 0) return signed;
    const reverseScale = Math.max(0, config.reverseThrustScale ?? DEFAULT_WATER_CONFIG.reverseThrustScale);
    return signed * reverseScale;
}

export function waterThrottle(input: VehicleInput, nozzleSubmerged: number, config: Partial<WaterConfigType> = DEFAULT_WATER_CONFIG): number {
    const demand = waterDriveDemand(resolveThrottleCommand(input), config);
    return demand * waterMediumGain(nozzleSubmerged, config);
}

export function waterYawError(
    input: VehicleInput,
    currentYawRate: number,
    submergedFraction: number,
    config: Partial<WaterConfigType> = DEFAULT_WATER_CONFIG,
): number {
    const steeringSubmersion = config.steeringSubmersion ?? DEFAULT_WATER_CONFIG.steeringSubmersion;
    if (!(submergedFraction > steeringSubmersion)) return 0;
    const steerIn = inputAxis(input.steerLeft || input.yawLeft, input.steerRight || input.yawRight, -(input.joystickL?.x ?? 0));
    const authority = clamp(submergedFraction * 4, 0, 1);
    return (steerIn * (config.maxYawRate ?? DEFAULT_WATER_CONFIG.maxYawRate) * authority - currentYawRate) * authority;
}

export function hasWaterWakeInput(input: VehicleInput): boolean {
    if (!input.brake && resolveThrottleCommand(input) !== 0) return true;
    return inputAxis(input.steerLeft || input.yawLeft, input.steerRight || input.yawRight, -(input.joystickL?.x ?? 0)) !== 0;
}
