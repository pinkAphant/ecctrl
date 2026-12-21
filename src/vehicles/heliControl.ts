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
import type { WheelInfoType } from "./components/ShapeCastWheel";

export type HeliRotorRole = "main" | "tail" | "aux" | "ignore";

export type HeliConfigType = {
    /** Maximum commanded yaw rate in rad/s. */
    maxYawRate: number;
    /** Maximum horizontal translational speed in m/s. */
    maxHorizSpeed: number;
    /** Maximum climb speed in m/s (descent scales by `descentSpeedScale`). */
    maxVertSpeed: number;
    /** Descent speed ratio relative to `maxVertSpeed`. */
    descentSpeedScale: number;
    /** Maximum cyclic tilt angle in radians. */
    maxTiltAngle: number;
    /** Linear aerodynamic fuselage drag per unit mass (1/s). */
    airDragFactor: number;
    /** Uncompensated fuselage/fin yaw damping rate (1/s) when anti-torque tail rotor is offline. */
    tailOutYawDrag: number;
    /** First-order main-rotor collective spool rate (1/s). */
    spoolRate: number;
    /** Reverse pitch thrust fraction available on variable-pitch tail rotors [0, 1]. */
    reverseTailScale: number;
    /** Extra dynamic mass (kg) carried by jointed sub-bodies not merged into the chassis rigid body. */
    extraMassKg: number;
    /** Cyclic attitude proportional gain (1/s^2 per rad). */
    TILT_P: number;
    /** Cyclic attitude derivative gain (1/s). */
    TILT_D: number;
    /** Anti-torque yaw-rate proportional gain (1/s). */
    YAW_VEL_P: number;
    /** Outer-loop horizontal velocity proportional gain (1/s). */
    HORIZ_VEL_P: number;
    /** Collective vertical velocity proportional gain (1/s). */
    VERT_VEL_P: number;
    /** Optional explicit rotor role map keyed by ThrustPropeller `name` or `id`. */
    rotorRoles?: Readonly<Record<string, HeliRotorRole>>;
};

export interface HeliState {
    airborne: boolean;
    collective: number;
    tailThrottle: number;
}

export const DEFAULT_HELI_CONFIG: HeliConfigType = {
    maxYawRate: 2.4,
    maxHorizSpeed: 28,
    maxVertSpeed: 10,
    descentSpeedScale: 0.72,
    maxTiltAngle: 0.45,
    airDragFactor: 0.16,
    tailOutYawDrag: 0.42,
    spoolRate: 22,
    reverseTailScale: 0.5,
    extraMassKg: 0,
    TILT_P: 34,
    TILT_D: 11,
    YAW_VEL_P: 5.5,
    HORIZ_VEL_P: 1.5,
    VERT_VEL_P: 2.6,
};

export function createHeliState(): HeliState {
    return {
        airborne: false,
        collective: 0,
        tailThrottle: 0,
    };
}

export function hasHeliInput(input: VehicleInput): boolean {
    return Boolean(
        input.throttleUp ||
        input.throttleDown ||
        input.boost ||
        input.brake ||
        (input.throttle !== undefined && Math.abs(input.throttle) > 1e-4) ||
        input.yawLeft ||
        input.yawRight ||
        input.steerLeft ||
        input.steerRight ||
        input.pitchForward ||
        input.pitchBackward ||
        input.forward ||
        input.backward ||
        input.rollLeft ||
        input.rollRight ||
        Math.abs(input.joystickL?.x ?? 0) > 1e-4 ||
        Math.abs(input.joystickL?.y ?? 0) > 1e-4 ||
        Math.abs(input.joystickR?.x ?? 0) > 1e-4 ||
        Math.abs(input.joystickR?.y ?? 0) > 1e-4
    );
}

/**
 * Classifies a `ThrustPropeller` into `"main"` (vertical collective lift),
 * `"tail"` (lateral anti-torque yaw), or `"aux"` (forward compound thruster).
 */
export function classifyHeliRotor(
    info: Pick<PropellerInfoType, "id" | "name" | "thrustDir" | "thrustPos" | "torqueDir" | "torqueRatio">,
    localCom: THREE.Vector3,
    rotorRoles?: Readonly<Record<string, HeliRotorRole>>,
): HeliRotorRole {
    const explicit = (info.name ? rotorRoles?.[info.name] : undefined) ?? rotorRoles?.[info.id];
    if (explicit) return explicit;
    const lower = (info.name ?? "").toLowerCase();
    if (lower.includes("tail")) return "tail";
    if (lower.includes("main")) return "main";

    if (info.thrustDir.y > 0.5) return "main";

    // Check yaw moment arm around body +Y relative to CoM: ((r - com) x thrustDir).y
    const rx = info.thrustPos.x - localCom.x;
    const rz = info.thrustPos.z - localCom.z;
    const yawArmY = rz * info.thrustDir.x - rx * info.thrustDir.z + info.torqueDir.y * (info.torqueRatio ?? 0);
    if (Math.abs(info.thrustDir.y) <= 0.5 && Math.abs(info.thrustDir.x) >= Math.abs(info.thrustDir.z) && Math.abs(yawArmY) > 0.05) {
        return "tail";
    }
    if (Math.abs(info.thrustDir.z) > 0.5) return "aux";
    return Math.abs(yawArmY) > 0.05 ? "tail" : "ignore";
}

// Pre-allocated module scratch vectors (zero GC inside 60-120 Hz physics loop)
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _invQuat = new THREE.Quaternion();
const _linVel = new THREE.Vector3();
const _angVel = new THREE.Vector3();
const _angVelLocal = new THREE.Vector3();
const _localCom = new THREE.Vector3();
const _lever = new THREE.Vector3();
const _cross = new THREE.Vector3();
const _bodyX = new THREE.Vector3();
const _bodyY = new THREE.Vector3();
const _bodyZ = new THREE.Vector3();
const _up = new THREE.Vector3();
const _worldLeft = new THREE.Vector3();
const _worldFwd = new THREE.Vector3();
const _horizVel = new THREE.Vector3();
const _targetHorizVel = new THREE.Vector3();
const _horizAcc = new THREE.Vector3();
const _trimAcc = new THREE.Vector3();
const _targetUp = new THREE.Vector3();
const _tiltErrWorld = new THREE.Vector3();
const _tiltErrLocal = new THREE.Vector3();
const _cyclicTorqueLocal = new THREE.Vector3();
const _cyclicTorqueWorld = new THREE.Vector3();
const _wThrustDir = new THREE.Vector3();
const _wThrustPos = new THREE.Vector3();
const _wTorqueDir = new THREE.Vector3();
const _dragImp = new THREE.Vector3();
const _yawDragTorque = new THREE.Vector3();

const _mainRotors: PropellerInfoType[] = [];
const _tailRotors: PropellerInfoType[] = [];
const _auxRotors: PropellerInfoType[] = [];

export interface StepHeliParams {
    propellers: ReadonlyMap<string, React.RefObject<PropellerInfoType>>;
    wheels: ReadonlyMap<string, React.RefObject<Readonly<WheelInfoType>>>;
    body: RapierRigidBody;
    input: VehicleInput;
    upAxis: THREE.Vector3;
    gravityMag: number;
    dt: number;
    enableCustomGravity: boolean;
    config: HeliConfigType;
    state: HeliState;
}

export function stepHeliControl({
    propellers,
    wheels,
    body,
    input,
    upAxis,
    gravityMag,
    dt,
    enableCustomGravity,
    config,
    state,
}: StepHeliParams): void {
    if (!body || !(dt > 0) || propellers.size === 0) return;

    if (body.isSleeping()) {
        if (!hasHeliInput(input)) return;
        body.wakeUp();
        if (enableCustomGravity) return;
    }

    const tPos = body.translation();
    const tRot = body.rotation();
    const tLin = body.linvel();
    const tAng = body.angvel();
    const wCom = body.worldCom();

    _pos.set(tPos.x, tPos.y, tPos.z);
    _quat.set(tRot.x, tRot.y, tRot.z, tRot.w).normalize();
    _invQuat.copy(_quat).invert();
    _linVel.set(tLin.x, tLin.y, tLin.z);
    _angVel.set(tAng.x, tAng.y, tAng.z);
    _localCom.set(wCom.x - tPos.x, wCom.y - tPos.y, wCom.z - tPos.z).applyQuaternion(_invQuat);

    _bodyX.set(1, 0, 0).applyQuaternion(_quat);
    _bodyY.set(0, 1, 0).applyQuaternion(_quat);
    _bodyZ.set(0, 0, 1).applyQuaternion(_quat);

    const zeroG = gravityMag < 0.01;
    if (zeroG) {
        _up.copy(_bodyY);
    } else {
        _up.copy(upAxis);
        if (_up.lengthSq() < 1e-6) _up.set(0, 1, 0);
        else _up.normalize();
    }

    _mainRotors.length = 0;
    _tailRotors.length = 0;
    _auxRotors.length = 0;

    let sumMainMaxThrust = 0;
    propellers.forEach((ref) => {
        const info = ref.current;
        if (info.enable === false || info.thrustDir.lengthSq() < 0.05) {
            info.finalThrottle = 0;
            info.thrustImpulse.set(0, 0, 0);
            info.torqueImpulse.set(0, 0, 0);
            info.setThrottle?.(0);
            return;
        }
        const role = classifyHeliRotor(info, _localCom, config.rotorRoles);
        if (role === "main") {
            _mainRotors.push(info);
            sumMainMaxThrust += Math.max(0, info.maxThrust ?? 0);
        } else if (role === "tail") {
            _tailRotors.push(info);
        } else if (role === "aux") {
            _auxRotors.push(info);
        }
    });

    if (_mainRotors.length === 0 || sumMainMaxThrust <= 0) return;

    let grounded = false;
    for (const w of wheels.values()) {
        if (w.current.rayHit !== null) {
            grounded = true;
            break;
        }
    }

    // Pilot controls: collective, pedals (yaw), cyclic pitch & roll
    const collectiveIn = clamp(
        input.throttle !== undefined
            ? input.throttle
            : (input.throttleUp ? 1 : 0) - (input.throttleDown ? 1 : 0) + (input.joystickL?.y ?? 0),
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

    const totalMass = Math.max(1e-3, body.mass() + Math.max(0, config.extraMassKg));
    const pInertia = body.principalInertia();
    const IxEff = Math.max(pInertia.x, totalMass * 0.4);
    const IyEff = Math.max(pInertia.y, totalMass * 0.5);
    const IzEff = Math.max(pInertia.z, totalMass * 0.35);

    _angVelLocal.copy(_angVel).applyQuaternion(_invQuat);

    // 0g vacuum flight: direct collective thrust + rate-damped attitude control
    if (zeroG) {
        const mainThrottle = clamp(collectiveIn, 0, 1);
        state.airborne = mainThrottle > 0.01;
        state.collective = mainThrottle;

        let mainShaftTorqueY = 0;
        for (let i = 0; i < _mainRotors.length; i++) {
            const m = _mainRotors[i]!;
            const thrustN = (m.maxThrust ?? 0) * mainThrottle;
            const reactMag = thrustN * (m.torqueRatio ?? 0);
            mainShaftTorqueY += m.torqueDir.y * reactMag;

            _wThrustDir.copy(m.thrustDir).applyQuaternion(_quat).normalize();
            _wThrustPos.copy(m.thrustPos).applyQuaternion(_quat).add(_pos);
            _wTorqueDir.copy(m.torqueDir).applyQuaternion(_quat).normalize();
            m.worldThrustDir.copy(_wThrustDir);
            m.worldThrustPos.copy(_wThrustPos);
            m.worldTorqueDir.copy(_wTorqueDir);
            m.finalThrottle = mainThrottle;
            m.setThrottle?.(mainThrottle);
            if (thrustN > 1e-4) {
                m.thrustImpulse.copy(_wThrustDir).multiplyScalar(thrustN * dt);
                m.torqueImpulse.copy(_wTorqueDir).multiplyScalar(reactMag * dt);
                body.applyImpulseAtPoint(m.thrustImpulse, m.worldThrustPos, false);
                body.applyTorqueImpulse(m.torqueImpulse, false);
            } else {
                m.thrustImpulse.set(0, 0, 0);
                m.torqueImpulse.set(0, 0, 0);
            }
        }

        _cyclicTorqueLocal.set(
            clamp((pitchIn * 1.8 - _angVelLocal.x) * 4.5 * IxEff, -IxEff * 8, IxEff * 8),
            0,
            clamp((rollIn * 2.2 - _angVelLocal.z) * 4.5 * IzEff, -IzEff * 10, IzEff * 10),
        );
        _cyclicTorqueWorld.copy(_cyclicTorqueLocal).applyQuaternion(_quat).multiplyScalar(dt);
        if (_cyclicTorqueWorld.lengthSq() > 1e-10) body.applyTorqueImpulse(_cyclicTorqueWorld, false);

        applyTailAntiTorque(body, config, state, IyEff, yawIn, _angVelLocal.y, mainShaftTorqueY, dt, _trimAcc);
        return;
    }

    // 1g atmospheric flight: ground-skid latch & collective hover/climb
    const vertVel = _linVel.dot(_up);
    if (collectiveIn > 0.02) {
        state.airborne = true;
    } else if (grounded && collectiveIn < -0.05 && vertVel <= 0.45) {
        state.airborne = false;
    } else if (!grounded && wheels.size === 0 && hasHeliInput(input)) {
        state.airborne = true;
    }

    if (!state.airborne) {
        state.collective = 0;
        state.tailThrottle = 0;
        for (let i = 0; i < _mainRotors.length; i++) {
            const m = _mainRotors[i]!;
            m.finalThrottle = 0;
            m.thrustImpulse.set(0, 0, 0);
            m.torqueImpulse.set(0, 0, 0);
            m.setThrottle?.(0);
        }
        for (let i = 0; i < _tailRotors.length; i++) {
            const t = _tailRotors[i]!;
            t.finalThrottle = 0;
            t.thrustImpulse.set(0, 0, 0);
            t.torqueImpulse.set(0, 0, 0);
            t.setThrottle?.(0);
        }
        return;
    }

    // 1. Collective lift with bank/pitch 1/cos(tilt) compensation
    const weight = totalMass * gravityMag;
    const cosTilt = clamp(_bodyY.dot(_up), 0.48, 1.0);
    const targetVertVel =
        collectiveIn >= 0
            ? collectiveIn * config.maxVertSpeed
            : collectiveIn * config.maxVertSpeed * config.descentSpeedScale;
    const vertAccCmd = clamp((targetVertVel - vertVel) * config.VERT_VEL_P, -gravityMag * 0.85, gravityMag * 1.45);
    const desiredLiftN = Math.max(0, (weight + totalMass * vertAccCmd) / cosTilt);
    const rawCollective = clamp(desiredLiftN / sumMainMaxThrust, 0.05, 1.0);
    const spoolAlpha = 1 - Math.exp(-Math.max(1, config.spoolRate) * dt);
    state.collective += (rawCollective - state.collective) * spoolAlpha;
    const mainThrottle = state.collective;

    // 2. Main rotor lift impulse + physical mast shaft reaction torque
    let mainShaftTorqueY = 0;
    for (let i = 0; i < _mainRotors.length; i++) {
        const m = _mainRotors[i]!;
        const boostMul = input.boost ? Math.max(1, m.boostMultiplier ?? 1) : 1;
        const effThrottle = clamp(mainThrottle * boostMul, 0, boostMul);
        const thrustN = (m.maxThrust ?? 0) * effThrottle;
        const reactMag = thrustN * (m.torqueRatio ?? 0);
        mainShaftTorqueY += m.torqueDir.y * reactMag;

        _wThrustDir.copy(m.thrustDir).applyQuaternion(_quat).normalize();
        _wThrustPos.copy(m.thrustPos).applyQuaternion(_quat).add(_pos);
        _wTorqueDir.copy(m.torqueDir).applyQuaternion(_quat).normalize();
        m.worldThrustDir.copy(_wThrustDir);
        m.worldThrustPos.copy(_wThrustPos);
        m.worldTorqueDir.copy(_wTorqueDir);
        m.finalThrottle = effThrottle;
        m.setThrottle?.(Math.min(1, Math.max(0.3, effThrottle)));
        m.thrustImpulse.copy(_wThrustDir).multiplyScalar(thrustN * dt);
        m.torqueImpulse.copy(_wTorqueDir).multiplyScalar(reactMag * dt);
        body.applyImpulseAtPoint(m.thrustImpulse, m.worldThrustPos, false);
        if (reactMag !== 0) body.applyTorqueImpulse(m.torqueImpulse, false);
    }

    // 3. Anti-torque tail rotor mixer (or uncompensated shaft-torque spin on tail failure)
    applyTailAntiTorque(body, config, state, IyEff, yawIn, _angVelLocal.y, mainShaftTorqueY, dt, _trimAcc);
    _trimAcc.divideScalar(totalMass);

    // 4. Compound auxiliary forward thrusters (when boost is engaged)
    const auxThrottle = input.boost ? 1 : 0;
    for (let i = 0; i < _auxRotors.length; i++) {
        const a = _auxRotors[i]!;
        a.finalThrottle = auxThrottle;
        a.setThrottle?.(auxThrottle);
        if (auxThrottle > 0) {
            _wThrustDir.copy(a.thrustDir).applyQuaternion(_quat).normalize();
            _wThrustPos.copy(a.thrustPos).applyQuaternion(_quat).add(_pos);
            a.worldThrustDir.copy(_wThrustDir);
            a.worldThrustPos.copy(_wThrustPos);
            a.thrustImpulse.copy(_wThrustDir).multiplyScalar((a.maxThrust ?? 0) * auxThrottle * dt);
            body.applyImpulseAtPoint(a.thrustImpulse, a.worldThrustPos, false);
        } else {
            a.thrustImpulse.set(0, 0, 0);
            a.torqueImpulse.set(0, 0, 0);
        }
    }

    // 5. Swashplate cyclic pitch/roll + feed-forward translating-tendency cancellation
    _worldLeft.copy(_bodyX).projectOnPlane(_up);
    if (_worldLeft.lengthSq() < 1e-6) _worldLeft.set(1, 0, 0);
    else _worldLeft.normalize();

    _worldFwd.copy(_bodyZ).projectOnPlane(_up);
    if (_worldFwd.lengthSq() < 1e-6) _worldFwd.set(0, 0, 1);
    else _worldFwd.normalize();

    _horizVel.copy(_linVel).addScaledVector(_up, -vertVel);
    _targetHorizVel
        .set(0, 0, 0)
        .addScaledVector(_worldFwd, pitchIn * config.maxHorizSpeed)
        .addScaledVector(_worldLeft, -rollIn * config.maxHorizSpeed);

    const maxTilt = clamp(config.maxTiltAngle, 0.1, 1.0);
    const maxHorizAcc = gravityMag * Math.tan(maxTilt);
    _horizAcc
        .subVectors(_targetHorizVel, _horizVel)
        .multiplyScalar(config.HORIZ_VEL_P)
        .add(_trimAcc.projectOnPlane(_up))
        .clampLength(0, maxHorizAcc);

    _targetUp.copy(_up).multiplyScalar(gravityMag).add(_horizAcc).normalize();
    _tiltErrWorld.crossVectors(_bodyY, _targetUp);
    if (_bodyY.dot(_targetUp) < 0) {
        if (_tiltErrWorld.lengthSq() > 1e-6) _tiltErrWorld.normalize();
        else _tiltErrWorld.copy(_worldLeft);
    }
    _tiltErrLocal.copy(_tiltErrWorld).applyQuaternion(_invQuat);

    const alphaPitch = config.TILT_P * _tiltErrLocal.x - config.TILT_D * _angVelLocal.x;
    const alphaRoll = config.TILT_P * 1.15 * _tiltErrLocal.z - config.TILT_D * 1.1 * _angVelLocal.z;
    const cyclicAuthority = clamp(0.55 + 0.45 * mainThrottle, 0.55, 1.0);
    const maxPitchTorque = IxEff * 12 * cyclicAuthority;
    const maxRollTorque = IzEff * 15 * cyclicAuthority;

    _cyclicTorqueLocal.set(
        clamp(alphaPitch * IxEff, -maxPitchTorque, maxPitchTorque),
        0,
        clamp(alphaRoll * IzEff, -maxRollTorque, maxRollTorque),
    );
    _cyclicTorqueWorld.copy(_cyclicTorqueLocal).applyQuaternion(_quat).multiplyScalar(dt);
    body.applyTorqueImpulse(_cyclicTorqueWorld, false);

    // 6. Aerodynamic fuselage linear drag
    if (config.airDragFactor > 0) {
        _dragImp.copy(_linVel).multiplyScalar(-config.airDragFactor * totalMass * dt);
        body.applyImpulse(_dragImp, false);
    }
}

function applyTailAntiTorque(
    body: RapierRigidBody,
    config: HeliConfigType,
    state: HeliState,
    IyEff: number,
    yawIn: number,
    currYawRate: number,
    mainShaftTorqueY: number,
    dt: number,
    outCancelForceWorld: THREE.Vector3,
): void {
    outCancelForceWorld.set(0, 0, 0);

    let sumAbsYawAuthority = 0;
    for (let i = 0; i < _tailRotors.length; i++) {
        const t = _tailRotors[i]!;
        _lever.subVectors(t.thrustPos, _localCom);
        _cross.crossVectors(_lever, t.thrustDir);
        const yawPerN = _cross.y + t.torqueDir.y * (t.torqueRatio ?? 0);
        sumAbsYawAuthority += Math.abs(yawPerN) * Math.max(0, t.maxThrust ?? 0);
    }

    if (_tailRotors.length === 0 || sumAbsYawAuthority <= 1e-3) {
        state.tailThrottle = 0;
        if (config.tailOutYawDrag > 0) {
            _yawDragTorque.copy(_bodyY).multiplyScalar(-currYawRate * IyEff * config.tailOutYawDrag * dt);
            body.applyTorqueImpulse(_yawDragTorque, false);
        }
        return;
    }

    const desiredNetYawTorque = IyEff * config.YAW_VEL_P * (yawIn * config.maxYawRate - currYawRate);
    const requiredTailYawTorque = desiredNetYawTorque - mainShaftTorqueY;
    const revScale = clamp(config.reverseTailScale, 0, 1);

    let peakTailThrottle = 0;
    for (let i = 0; i < _tailRotors.length; i++) {
        const t = _tailRotors[i]!;
        const maxT = Math.max(0, t.maxThrust ?? 0);
        _lever.subVectors(t.thrustPos, _localCom);
        _cross.crossVectors(_lever, t.thrustDir);
        const yawPerN = _cross.y + t.torqueDir.y * (t.torqueRatio ?? 0);
        const share = (Math.abs(yawPerN) * maxT) / sumAbsYawAuthority;
        const tailForceN =
            Math.abs(yawPerN) > 1e-3
                ? clamp((requiredTailYawTorque * share) / yawPerN, -revScale * maxT, maxT)
                : 0;

        const absThrottle = maxT > 0 ? clamp(Math.abs(tailForceN) / maxT, 0, 1) : 0;
        peakTailThrottle = Math.max(peakTailThrottle, absThrottle);

        _wThrustDir.copy(t.thrustDir).applyQuaternion(_quat).normalize();
        _wThrustPos.copy(t.thrustPos).applyQuaternion(_quat).add(_pos);
        _wTorqueDir.copy(t.torqueDir).applyQuaternion(_quat).normalize();
        t.worldThrustDir.copy(_wThrustDir);
        t.worldThrustPos.copy(_wThrustPos);
        t.worldTorqueDir.copy(_wTorqueDir);
        t.finalThrottle = absThrottle;
        t.setThrottle?.(Math.max(0.32, absThrottle));

        t.thrustImpulse.copy(_wThrustDir).multiplyScalar(tailForceN * dt);
        t.torqueImpulse.copy(_wTorqueDir).multiplyScalar(Math.abs(tailForceN) * (t.torqueRatio ?? 0) * dt);
        if (Math.abs(tailForceN) > 1e-4) {
            body.applyImpulseAtPoint(t.thrustImpulse, t.worldThrustPos, false);
            if ((t.torqueRatio ?? 0) !== 0) body.applyTorqueImpulse(t.torqueImpulse, false);
            // Opposite world horizontal force needed from main-rotor tilt to cancel translating tendency
            outCancelForceWorld.addScaledVector(_wThrustDir, -clamp(tailForceN, -maxT * 0.35, maxT * 0.35));
        }
    }
    state.tailThrottle = peakTailThrottle;
}
