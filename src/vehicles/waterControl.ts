import type { VehicleInput } from "./types"

export interface WaterConfigType {
    /** Maximum commanded yaw rate in radians per second. */
    maxYawRate: number
    /** Yaw-rate error gain used for the physical steering torque. */
    yawResponse: number
    /** Reverse demand multiplier relative to forward thrust. */
    reverseThrustScale: number
    /** Nozzle submersion at and below which thrust is zero. */
    minSubmersion: number
    /** Nozzle submersion at and above which thrust is unrestricted. */
    fullSubmersion: number
    /** Hull submersion required for full steering authority. */
    steeringSubmersion: number
}

export interface WaterState {
    /** Total hull submerged fraction, used for steering and drag authority. */
    submergedFraction: number
    /** Propulsion nozzle submerged fraction. Defaults to submergedFraction. */
    nozzleSubmerged?: number
    /** Per-propeller submersion, keyed by ThrustPropeller name. Missing names use nozzleSubmerged. */
    nozzleSubmergedByName?: Readonly<Record<string, number>>
}

export const DEFAULT_WATER_CONFIG: WaterConfigType = {
    maxYawRate: 1.5,
    yawResponse: 4,
    reverseThrustScale: 0.3,
    minSubmersion: 0.02,
    fullSubmersion: 0.08,
    steeringSubmersion: 0.02,
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

export function submersionGate(submergedFraction: number, config: WaterConfigType): number {
    const min = Math.max(0, config.minSubmersion)
    const full = Math.max(min + 1e-6, config.fullSubmersion)
    const linear = clamp01((submergedFraction - min) / (full - min))
    return linear * linear * (3 - 2 * linear)
}

export function waterThrottle(input: VehicleInput, nozzleSubmerged: number, config: WaterConfigType): number {
    const raw = input.throttle !== undefined
        ? input.throttle
        : (input.forward || input.throttleUp ? 1 : 0) - (input.backward || input.throttleDown ? 1 : 0) + (input.joystickL?.y ?? 0)
    const signed = Math.max(-1, Math.min(1, raw))
    const scaled = signed < 0 ? signed * Math.max(0, config.reverseThrustScale) : signed
    return scaled * submersionGate(nozzleSubmerged, config)
}

export function waterYawRate(input: VehicleInput, currentYawRate: number, submergedFraction: number, config: WaterConfigType): number {
    const inputRate = Math.max(-1, Math.min(1,
        (input.steerLeft || input.yawLeft ? 1 : 0) -
        (input.steerRight || input.yawRight ? 1 : 0) -
        (input.joystickL?.x ?? 0),
    ))
    const authority = submergedFraction <= config.steeringSubmersion ? 0 : clamp01(submergedFraction)
    const target = inputRate * config.maxYawRate * authority
    return target - currentYawRate * authority
}
