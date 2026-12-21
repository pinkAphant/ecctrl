/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import * as THREE from "three";
import { clamp } from "three/src/math/MathUtils.js";
import type { RapierRigidBody } from "@react-three/rapier";
import type { VehicleInput } from "./types";
import type { PropellerInfoType } from "./components/ThrustPropeller";

export type FlightConfigType = {
    /** Atmospheric density in kg/m^3 (set 0 for vacuum/spaceflight). */
    airDensity: number;
    /** Main wing reference planform area S in m^2. */
    wingArea: number;
    /** Wingspan b in meters (used for aspect ratio & roll/yaw damping). */
    wingSpan: number;
    /** Mean aerodynamic chord c in meters (used for pitch torque scaling). */
    wingChord: number;
    /** Zero-AoA camber lift coefficient C_L0 (positive gives lift in level attitude). */
    liftZeroAoA: number;
    /** Linear lift curve slope dC_L/d(alpha) per radian (~4.8 - 5.7 for finite wings). */
    liftSlope: number;
    /** Critical stall angle of attack in radians (~0.28 rad = 16 deg). */
    stallAngle: number;
    /** Maximum clamped |C_L| across pre/post-stall regimes. */
    maxLiftCoef: number;
    /** Zero-lift parasitic drag coefficient C_D0. */
    parasiticDragCoef: number;
    /** Oswald span efficiency factor e in induced drag C_L^2 / (pi * AR * e). */
    oswaldEfficiency: number;
    /** Lateral fuselage/fin sideslip force slope C_Ybeta. */
    sideForceSlope: number;
    /** Aerodynamic center offset [x, y, z] in body coordinates relative to rigid-body origin. */
    aeroCenterOffset: readonly [number, number, number];
    /** Reference airspeed (m/s) at which control surfaces reach 50% dynamic-pressure authority. */
    controlRefSpeed: number;
    /** Propwash dynamic-pressure fraction coupling forward propeller thrust over tail surfaces. */
    propwashAuthority: number;
    /** Elevator pitch torque authority (N*m at full dynamic-pressure saturation, or scaled by I_x). */
    pitchAuthority: number;
    /** Aileron roll torque authority (rad/s^2 scaled by I_z). */
    rollAuthority: number;
    /** Rudder yaw torque authority (rad/s^2 scaled by I_y). */
    yawAuthority: number;
    /** Static longitudinal pitch weathervane stability stiffness (rad/s^2 per rad AoA). */
    pitchStability: number;
    /** Static directional yaw weathervane stability stiffness (rad/s^2 per rad sideslip). */
    yawStability: number;
    /** Dihedral / sideslip roll-restoring stiffness (rad/s^2 per rad sideslip). */
    dihedralStability: number;
    /** Aerodynamic angular-rate damping [pitch, yaw, roll] (1/s). */
    angularDampingRates: readonly [number, number, number];
    /** Sticky throttle slew rate (1/s) when holding `throttleUp` / `throttleDown`. */
    throttleSlewRate: number;
    /** Airbrake additional parasitic drag multiplier when `input.brake` is held airborne. */
    airbrakeDragCoef: number;
};

export interface FlightState {
    throttle: number;
    aoaRad: number;
    sideslipRad: number;
    airspeed: number;
    liftForceN: number;
}

export const DEFAULT_FLIGHT_CONFIG: FlightConfigType = {
    airDensity: 1.225,
    wingArea: 14.0,
    wingSpan: 9.8,
    wingChord: 1.45,
    liftZeroAoA: 0.28,
    liftSlope: 5.1,
    stallAngle: 0.29,
    maxLiftCoef: 1.65,
    parasiticDragCoef: 0.032,
    oswaldEfficiency: 0.8,
    sideForceSlope: 0.85,
    aeroCenterOffset: [0, 0.05, -0.08],
    controlRefSpeed: 18,
    propwashAuthority: 0.22,
    pitchAuthority: 7.5,
    rollAuthority: 11.0,
    yawAuthority: 4.5,
    pitchStability: 6.0,
    yawStability: 5.5,
    dihedralStability: 3.0,
    angularDampingRates: [3.8, 2.8, 4.6],
    throttleSlewRate: 0.85,
    airbrakeDragCoef: 0.14,
};

export function createFlightState(): FlightState {
    return {
        throttle: 0,
        aoaRad: 0,
        sideslipRad: 0,
        airspeed: 0,
        liftForceN: 0,
    };
}

/**
 * Smooth finite-wing lift curve C_L(alpha):
 * - Linear pre-stall slope `C_L0 + C_La * alpha` inside `[-stallAngle, +stallAngle]`.
 * - Smooth C^0 blend into post-stall flat-plate `sin(2 * alpha)` past `stallAngle`
 *   so high-AoA maneuvers stall nose-down cleanly without discontinuous force snaps.
 */
export function evaluateWingLiftCoef(aoaRad: number, config: FlightConfigType = DEFAULT_FLIGHT_CONFIG): number {
    const stall = Math.max(0.08, config.stallAngle);
    const absA = Math.abs(aoaRad);
    const linearPeakPos = Math.min(config.maxLiftCoef, config.liftZeroAoA + config.liftSlope * stall);
    const linearPeakNeg = Math.max(-config.maxLiftCoef, config.liftZeroAoA - config.liftSlope * stall);

    if (absA <= stall) {
        return clamp(config.liftZeroAoA + config.liftSlope * aoaRad, -config.maxLiftCoef, config.maxLiftCoef);
    }

    const plate = 1.05 * Math.sin(2 * aoaRad);
    const blendWidth = 0.22;
    const t = clamp((absA - stall) / blendWidth, 0, 1);
    const smooth = t * t * (3 - 2 * t);
    const preStall = aoaRad >= 0 ? linearPeakPos : linearPeakNeg;
    return clamp(preStall * (1 - smooth) + plate * smooth, -config.maxLiftCoef, config.maxLiftCoef);
}

export function hasFlightInput(input: VehicleInput, currentThrottle: number): boolean {
    return Boolean(
        currentThrottle > 1e-4 ||
        input.throttleUp ||
        input.throttleDown ||
        input.forward ||
        input.backward ||
        input.boost ||
        input.brake ||
        (input.throttle !== undefined && Math.abs(input.throttle) > 1e-4) ||
        input.yawLeft ||
        input.yawRight ||
        input.steerLeft ||
        input.steerRight ||
        input.pitchForward ||
        input.pitchBackward ||
        input.rollLeft ||
        input.rollRight ||
        Math.abs(input.joystickL?.x ?? 0) > 1e-4 ||
        Math.abs(input.joystickL?.y ?? 0) > 1e-4 ||
        Math.abs(input.joystickR?.x ?? 0) > 1e-4 ||
        Math.abs(input.joystickR?.y ?? 0) > 1e-4
    );
}

// Pre-allocated scratch math objects (zero allocations per tick)
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _invQuat = new THREE.Quaternion();
const _linVel = new THREE.Vector3();
const _localVel = new THREE.Vector3();
const _localVelHat = new THREE.Vector3();
const _angVel = new THREE.Vector3();
const _angVelLocal = new THREE.Vector3();
const _xLocal = new THREE.Vector3(1, 0, 0);
const _liftDirLocal = new THREE.Vector3();
const _aeroForceLocal = new THREE.Vector3();
const _aeroForceWorld = new THREE.Vector3();
const _aeroPosWorld = new THREE.Vector3();
const _torqueLocal = new THREE.Vector3();
const _torqueWorld = new THREE.Vector3();
const _wThrustDir = new THREE.Vector3();
const _wThrustPos = new THREE.Vector3();
const _wTorqueDir = new THREE.Vector3();

export interface StepFlightParams {
    propellers: ReadonlyMap<string, React.RefObject<PropellerInfoType>>;
    body: RapierRigidBody;
    input: VehicleInput;
    dt: number;
    enableCustomGravity: boolean;
    config: FlightConfigType;
    state: FlightState;
}

export function stepFlightControl({
    propellers,
    body,
    input,
    dt,
    enableCustomGravity,
    config,
    state,
}: StepFlightParams): void {
    if (!body || !(dt > 0)) return;

    if (body.isSleeping()) {
        if (!hasFlightInput(input, state.throttle)) return;
        body.wakeUp();
        if (enableCustomGravity) return;
    }

    // 1. Update forward engine throttle state
    if (input.throttle !== undefined) {
        state.throttle = clamp(input.throttle, 0, 1);
    } else {
        const slew =
            (input.throttleUp || input.forward ? 1 : 0) -
            (input.throttleDown ? 1 : 0) +
            (input.joystickL?.y ?? 0);
        if (Math.abs(slew) > 1e-3) {
            state.throttle = clamp(state.throttle + slew * config.throttleSlewRate * dt, 0, 1);
        }
        if (input.brake && state.throttle > 0 && !input.throttleUp && !input.forward) {
            state.throttle = Math.max(0, state.throttle - config.throttleSlewRate * 1.5 * dt);
        }
    }

    const tPos = body.translation();
    const tRot = body.rotation();
    const tLin = body.linvel();
    const tAng = body.angvel();

    _pos.set(tPos.x, tPos.y, tPos.z);
    _quat.set(tRot.x, tRot.y, tRot.z, tRot.w).normalize();
    _invQuat.copy(_quat).invert();
    _linVel.set(tLin.x, tLin.y, tLin.z);
    _angVel.set(tAng.x, tAng.y, tAng.z);

    // 2. Apply forward propulsion across axial/vectored thrusters (never quadcopter hoverThrottle!)
    let totalForwardThrustN = 0;
    let sumMaxForwardThrustN = 0;
    propellers.forEach((ref) => {
        const info = ref.current;
        if (info.enable === false || info.thrustDir.lengthSq() < 0.05) {
            info.finalThrottle = 0;
            info.thrustImpulse.set(0, 0, 0);
            info.torqueImpulse.set(0, 0, 0);
            info.setThrottle?.(0);
            return;
        }
        const maxT = Math.max(0, info.maxThrust ?? 0);
        const boostMul = input.boost ? Math.max(1, info.boostMultiplier ?? 1) : 1;
        const finalThrottle = state.throttle > 1e-4 ? state.throttle * boostMul : 0;
        const thrustN = maxT * finalThrottle;

        if (info.thrustDir.z > 0.25) {
            totalForwardThrustN += thrustN * info.thrustDir.z;
            sumMaxForwardThrustN += maxT * info.thrustDir.z;
        }

        _wThrustDir.copy(info.thrustDir).applyQuaternion(_quat).normalize();
        _wThrustPos.copy(info.thrustPos).applyQuaternion(_quat).add(_pos);
        _wTorqueDir.copy(info.torqueDir).applyQuaternion(_quat).normalize();
        info.worldThrustDir.copy(_wThrustDir);
        info.worldThrustPos.copy(_wThrustPos);
        info.worldTorqueDir.copy(_wTorqueDir);
        info.finalThrottle = finalThrottle;
        info.setThrottle?.(Math.min(1, finalThrottle));

        if (thrustN > 1e-4) {
            const torqueRatio = info.torqueRatio ?? 0;
            info.thrustImpulse.copy(_wThrustDir).multiplyScalar(thrustN * dt);
            info.torqueImpulse.copy(_wTorqueDir).multiplyScalar(thrustN * torqueRatio * dt);
            body.applyImpulseAtPoint(info.thrustImpulse, info.worldThrustPos, false);
            if (torqueRatio !== 0) body.applyTorqueImpulse(info.torqueImpulse, false);
        } else {
            info.thrustImpulse.set(0, 0, 0);
            info.torqueImpulse.set(0, 0, 0);
        }
    });

    // 3. 3D Fixed-Wing Aerodynamics (Lift, Induced + Parasitic Drag, Sideslip)
    _localVel.copy(_linVel).applyQuaternion(_invQuat);
    const speedSq = _localVel.lengthSq();
    const speed = Math.sqrt(speedSq);
    state.airspeed = speed;

    const rho = Math.max(0, config.airDensity);
    const area = Math.max(0.01, config.wingArea);
    const span = Math.max(0.1, config.wingSpan);
    const aspectRatio = (span * span) / area;
    const dynPressure = 0.5 * rho * speedSq;

    let aoa = 0;
    let sideslip = 0;
    if (speed > 0.25 && rho > 0) {
        const horizPlaneSpeed = Math.sqrt(_localVel.y * _localVel.y + _localVel.z * _localVel.z);
        // Only generate cambered airfoil lift in forward airflow; reverse rollout only feels parasitic drag
        const forwardFlowFactor = clamp(_localVel.z / Math.max(speed * 0.35, 0.5), 0, 1);
        aoa = Math.atan2(-_localVel.y, Math.max(_localVel.z, 0.25));
        sideslip = Math.atan2(_localVel.x, Math.max(horizPlaneSpeed, 0.25));
        state.aoaRad = aoa;
        state.sideslipRad = sideslip;

        const cl = evaluateWingLiftCoef(aoa, config) * forwardFlowFactor;
        const inducedDrag = (cl * cl) / Math.max(Math.PI * aspectRatio * Math.max(0.1, config.oswaldEfficiency), 0.5);
        const airbrakeCd = input.brake ? Math.max(0, config.airbrakeDragCoef) : 0;
        const cd = Math.max(0, config.parasiticDragCoef) + inducedDrag + airbrakeCd;
        const cy = -config.sideForceSlope * sideslip;

        _localVelHat.copy(_localVel).divideScalar(speed);
        // Strictly orthogonal to airflow in symmetry plane: v_hat x (+X_local) -> +Y_local at level flight
        _liftDirLocal.crossVectors(_localVelHat, _xLocal);
        if (_liftDirLocal.lengthSq() > 1e-8) _liftDirLocal.normalize();
        else _liftDirLocal.set(0, 1, 0);

        const liftN = dynPressure * area * cl;
        const dragN = dynPressure * area * cd;
        const sideN = dynPressure * area * cy;
        state.liftForceN = liftN;

        _aeroForceLocal
            .set(sideN, 0, 0)
            .addScaledVector(_liftDirLocal, liftN)
            .addScaledVector(_localVelHat, -dragN);

        _aeroForceWorld.copy(_aeroForceLocal).applyQuaternion(_quat).multiplyScalar(dt);
        _aeroPosWorld
            .set(config.aeroCenterOffset[0], config.aeroCenterOffset[1], config.aeroCenterOffset[2])
            .applyQuaternion(_quat)
            .add(_pos);
        body.applyImpulseAtPoint(_aeroForceWorld, _aeroPosWorld, false);
    } else {
        state.aoaRad = 0;
        state.sideslipRad = 0;
        state.liftForceN = 0;
    }

    // 4. Control Surfaces (Elevator / Aileron / Rudder) + Static Weathervane Stability & Aero Damping
    const pitchIn = clamp(
        (input.pitchForward ? 1 : 0) - (input.pitchBackward ? 1 : 0) + (input.joystickR?.y ?? 0),
        -1,
        1,
    );
    const rollIn = clamp(
        (input.rollRight ? 1 : 0) - (input.rollLeft ? 1 : 0) + (input.joystickR?.x ?? 0),
        -1,
        1,
    );
    const yawIn = clamp(
        (input.yawLeft || input.steerLeft ? 1 : 0) -
            (input.yawRight || input.steerRight ? 1 : 0) -
            (input.joystickL?.x ?? 0),
        -1,
        1,
    );

    const refQ = 0.5 * Math.max(rho, 1.225) * Math.max(1, config.controlRefSpeed * config.controlRefSpeed);
    const aeroQAuthority = rho > 0 ? dynPressure / (dynPressure + refQ) : 0;
    const propwashFrac =
        sumMaxForwardThrustN > 0
            ? clamp(totalForwardThrustN / sumMaxForwardThrustN, 0, 1) * clamp(config.propwashAuthority, 0, 1)
            : 0;
    // In 0g vacuum (rho === 0), allow RCS-like attitude authority; in atmosphere, scale by dynamic pressure + propwash
    const surfaceAuthority = rho === 0 ? 0.65 : clamp(aeroQAuthority + propwashFrac * (1 - aeroQAuthority), 0, 1);

    const mass = Math.max(1e-3, body.mass());
    const pInertia = body.principalInertia();
    const Ix = Math.max(pInertia.x, mass * 0.4);
    const Iy = Math.max(pInertia.y, mass * 0.5);
    const Iz = Math.max(pInertia.z, mass * 0.35);

    _angVelLocal.copy(_angVel).applyQuaternion(_invQuat);

    // Sign verification in +X left, +Y up, +Z forward right-handed body frame:
    // +X torque = nose DOWN (pitchForward > 0); -X torque = nose UP (pitchBackward > 0).
    // +Y torque = nose LEFT (yawLeft > 0);      -Y torque = nose RIGHT (yawRight > 0).
    // +Z torque = bank RIGHT (rollRight > 0);   -Z torque = bank LEFT (rollLeft > 0).
    // Weathervane restoring signs:
    // - aoa > 0 (nose above flight path) -> +X (nose-down) restoring pitch moment.
    // - sideslip > 0 (v_x > 0, wind from left) -> +Y (nose-left into wind) yaw & +Z (roll-right away from wind) dihedral.
    const dampScale = rho === 0 ? 0.5 : clamp(0.15 + 0.85 * aeroQAuthority, 0.15, 1.0);
    const pitchAlpha =
        pitchIn * config.pitchAuthority * surfaceAuthority +
        aoa * config.pitchStability * aeroQAuthority -
        _angVelLocal.x * config.angularDampingRates[0] * dampScale;
    const yawAlpha =
        yawIn * config.yawAuthority * surfaceAuthority +
        sideslip * config.yawStability * aeroQAuthority -
        _angVelLocal.y * config.angularDampingRates[1] * dampScale;
    const rollAlpha =
        rollIn * config.rollAuthority * surfaceAuthority +
        sideslip * config.dihedralStability * aeroQAuthority -
        _angVelLocal.z * config.angularDampingRates[2] * dampScale;

    _torqueLocal.set(pitchAlpha * Ix, yawAlpha * Iy, rollAlpha * Iz);
    _torqueWorld.copy(_torqueLocal).applyQuaternion(_quat).multiplyScalar(dt);
    if (_torqueWorld.lengthSq() > 1e-12) {
        body.applyTorqueImpulse(_torqueWorld, false);
    }
}
