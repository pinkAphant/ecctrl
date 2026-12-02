/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import * as THREE from "three"
import React, { useRef, useMemo, type ReactNode, forwardRef, useImperativeHandle, useCallback, createContext, useEffect } from "react";
import { type RapierRigidBody, RigidBody, useRapier, type RigidBodyProps } from "@react-three/rapier"
import { useFrame } from "@react-three/fiber";
import { clamp } from "three/src/math/MathUtils.js";
import { useCustomGravity } from "../gravity/useCustomGravity";
import { createSlerpVec3 } from "../shared/Math";
import type { ForwardRefComponent } from "../shared/types";
import { bakeCurveLUT, type CurveData } from "../curves/CurveLUT";
import type { ReadonlyVehicleInput, VehicleInput } from "./types";
import type { DriveWheelConfigType, SteerWheelConfigType, WheelInfoType } from "./components/ShapeCastWheel";
import type { PropellerInfoType } from "./components/ThrustPropeller";
import {
    DEFAULT_WATER_CONFIG,
    waterThrottle,
    waterYawRate,
    type WaterConfigType,
    type WaterState,
} from "./waterControl"

type TransmissionMode = "auto" | "manual"
export type DroneControlMode = "VELOCITY" | "POSITION" | "FLIGHT" | "6DOF" | "WATER"

const DEFAULT_CAR_CONFIG = {
    controlMode: "VELOCITY", // "VELOCITY"|"POSITION"
    // Engine and drive train
    engineHorsepower: 6, // HP
    engineMaxRPM: 6000, // RPM
    gearRatios: [10],
    finalDriveRatio: 1,
    transmissionMode: "auto" as TransmissionMode,
    shiftUpRPM: 5200,
    shiftDownRPM: 2200,
    shiftCooldown: 0.35,
    // Steering
    steerRate: Math.PI * 2,
    maxSteerAngle: Math.PI / 6, // 30 degree in radian
    // Reverse
    reverseTorqueScale: 1,
    reverseRPMScale: 0.3,
    // Curves
    engineTorqueCurveData: { points: [{ x: 0, y: 1, r_out: 0 }, { x: 1, y: 0, r_in: 0 },], samples: 50 },
    steerAngleCurveData: { points: [{ x: 0, y: 1, r_out: 0 }, { x: 0.2, y: 1, r_in: 0, r_out: 0 }, { x: 1, y: 0.4, r_in: 0 },], samples: 50 }
}

const DEFAULT_DRONE_CONFIG = {
    controlMode: "VELOCITY" as DroneControlMode, // "VELOCITY"|"POSITION"|"FLIGHT"|"6DOF"
    maxYawRate: 2,
    maxHorizSpeed: 30,
    maxVertSpeed: 8,
    maxTiltAngle: Math.PI / 4, // 45 degree in radian
    airDragFactor: 0.2,
    // PD controller setups
    TILT_P: 15,
    TILT_D: 3,
    YAW_POS_P: 6,
    YAW_VEL_P: 4,
    // Position based config
    VERT_POS_P: 9,
    VERT_POS_D: 7,
    HORIZ_POS_P: 5,
    HORIZ_POS_D: 5.5,
    // Velocity based config
    HORIZ_VEL_P: 1,
    VERT_VEL_P: 2,
}

const DEFAULT_FLIGHT_CONFIG = {
    controlMode: undefined as DroneControlMode | undefined,
    wingArea: 14,
    aspectRatio: 6.5,
    liftSlope: 5.2,
    zeroLiftDrag: 0.028,
    inducedDragFactor: 1.0,
    sideForceSlope: 1.4,
    stallAngle: 0.32,
    airDensity: 1.225,
    aeroCenterOffset: [0, 0, -0.15] as [number, number, number],
    maxPitchRate: 2.2,
    maxRollRate: 3.2,
    maxYawRate: 1.6,
    rateP: 5.0,
    turnCoordGain: 0.9,
    controlAuthorityTorque: 1.0,
    baseControlTorque: 0.0,
    throttleRate: 1.2,
    autoThrottleDecay: false,
    linearDamping6DOF: 0.0,
}

/** Models main-rotor cyclic as body pitch/roll torque; shaft yaw remains with the tail rotor. */
export function singleMainRotorCyclicImpulse(
    torqueBody: Readonly<{ x: number; y: number; z: number }>,
    principalInertia: Readonly<{ x: number; y: number; z: number }>,
    dt: number,
    out: THREE.Vector3,
): THREE.Vector3 {
    return out.set(
        torqueBody.x * principalInertia.x * dt,
        0,
        torqueBody.z * principalInertia.z * dt,
    )
}

const getDriveRatio = (gearRatios: number[], gearIndex: number, finalDriveRatio: number) => (gearRatios[gearIndex] ?? gearRatios[0] ?? 0) * finalDriveRatio
const getMaxWheelAngVel = (engineMaxRPM: number, driveRatio: number) => driveRatio !== 0 ? (engineMaxRPM / driveRatio) * (2 * Math.PI / 60) : 0

export type WheelsInfoType = ReadonlyMap<string, React.RefObject<Readonly<WheelInfoType>>>;
export type PropellersInfoType = ReadonlyMap<string, React.RefObject<Readonly<PropellerInfoType>>>;
type MutableWheelsInfoType = Map<string, React.RefObject<Readonly<WheelInfoType>>>;
type MutablePropellersInfoType = Map<string, React.RefObject<PropellerInfoType>>;
export const VehicleContext = createContext<{
    body: React.RefObject<RapierRigidBody | null>
    bodyGroup: React.RefObject<THREE.Group | null>
    upAxis: React.RefObject<THREE.Vector3>
    gravityDir: React.RefObject<THREE.Vector3>
    gravityMag: React.RefObject<number>
    currPos: React.RefObject<THREE.Vector3>
    currQuat: React.RefObject<THREE.Quaternion>
    currLinvel: React.RefObject<THREE.Vector3>
    currAngvel: React.RefObject<THREE.Vector3>
    bodyXAxis: React.RefObject<THREE.Vector3>
    bodyYAxis: React.RefObject<THREE.Vector3>
    bodyZAxis: React.RefObject<THREE.Vector3>
    movementState: React.RefObject<VehicleInput>
    wheelsInfo: React.RefObject<MutableWheelsInfoType>
    propellersInfo: React.RefObject<MutablePropellersInfoType>
    regWheel: (info: React.RefObject<Readonly<WheelInfoType>>) => void
    unregWheel: (id: string) => void
    regPropeller: (info: React.RefObject<PropellerInfoType>) => void
    unregPropeller: (id: string) => void
} | null>(null)

const EcctrlVehicle: ForwardRefComponent<EcctrlVehicleProps, EcctrlVehicleHandle> = /* @__PURE__ */ forwardRef<
    EcctrlVehicleHandle,
    EcctrlVehicleProps
>(({
    children,
    // Global control setups
    enable = true,
    // Car control setups
    carConfig = {},
    // Drone control setups
    droneConfig = {},
    // Flight / 6DOF control setups
    flightConfig = {},
    // Watercraft control setups
    waterConfig = {},
    // Gravity setups
    enableCustomGravity = false,
    gravityDirLerpSpeed = 6,
    // Other rigibody props from parent
    ...props
}, ref) => {
    /**
     * Rapier preset
     */
    const { world } = useRapier();

    /**
     * Vehicle controls preset
     */
    const carControlConfig = useMemo(() => ({ ...DEFAULT_CAR_CONFIG, ...carConfig }), [carConfig])
    const droneControlConfig = useMemo(() => ({ ...DEFAULT_DRONE_CONFIG, ...droneConfig }), [droneConfig])
    const flightControlConfig = useMemo(() => ({ ...DEFAULT_FLIGHT_CONFIG, ...flightConfig }), [flightConfig])
    const waterControlConfig = useMemo(() => ({ ...DEFAULT_WATER_CONFIG, ...waterConfig }), [waterConfig])
    const activeAirMode: DroneControlMode = flightControlConfig.controlMode ?? (Object.keys(waterConfig).length > 0 ? "WATER" : droneControlConfig.controlMode)
    const waterState = useRef<WaterState>({ submergedFraction: 0, nozzleSubmerged: 0 })
    const setWaterState = useCallback((state: WaterState) => {
        waterState.current.submergedFraction = Math.max(0, Math.min(1, state.submergedFraction))
        waterState.current.nozzleSubmerged = Math.max(0, Math.min(1, state.nozzleSubmerged ?? state.submergedFraction))
        waterState.current.nozzleSubmergedByName = state.nozzleSubmergedByName
    }, [])

    /**
     * Car controller preset
     */
    const engineMaxTorque = useRef(0)
    engineMaxTorque.current = carControlConfig.engineMaxRPM !== 0 ? carControlConfig.engineHorsepower * 7022 / carControlConfig.engineMaxRPM : 0
    const gearRatios = Array.isArray(carControlConfig.gearRatios) && carControlConfig.gearRatios.length > 0 ? carControlConfig.gearRatios : DEFAULT_CAR_CONFIG.gearRatios
    const gearIndex = useRef(0)
    gearIndex.current = clamp(Math.floor(gearIndex.current), 0, gearRatios.length - 1)
    const driveRatio = useRef(getDriveRatio(gearRatios, gearIndex.current, carControlConfig.finalDriveRatio))
    driveRatio.current = getDriveRatio(gearRatios, gearIndex.current, carControlConfig.finalDriveRatio)
    const engineRPM = useRef(0)
    const shiftCooldownTimer = useRef(0)
    const engineTorqueCurve = useMemo(() => bakeCurveLUT(carControlConfig.engineTorqueCurveData.points, carControlConfig.engineTorqueCurveData.samples ?? 50), [carControlConfig.engineTorqueCurveData]);
    const steerAngleCurve = useMemo(() => bakeCurveLUT(carControlConfig.steerAngleCurveData.points || [], carControlConfig.steerAngleCurveData.samples ?? 50), [carControlConfig.steerAngleCurveData]);
    const maxWheelAngVel = useRef(getMaxWheelAngVel(carControlConfig.engineMaxRPM, driveRatio.current))
    maxWheelAngVel.current = getMaxWheelAngVel(carControlConfig.engineMaxRPM, driveRatio.current)
    const driveWheelConfig = useRef<DriveWheelConfigType>({
        maxDriveTorque: 0,
        maxWheelAngVel: maxWheelAngVel.current,
        engineTorqueCurve,
        reverseTorqueScale: carControlConfig.reverseTorqueScale,
        reverseRPMScale: carControlConfig.reverseRPMScale,
        driveRatio: driveRatio.current,
    })
    driveWheelConfig.current.maxWheelAngVel = maxWheelAngVel.current
    driveWheelConfig.current.engineTorqueCurve = engineTorqueCurve
    driveWheelConfig.current.reverseTorqueScale = carControlConfig.reverseTorqueScale
    driveWheelConfig.current.reverseRPMScale = carControlConfig.reverseRPMScale
    driveWheelConfig.current.driveRatio = driveRatio.current
    const steerWheelConfig = useRef<SteerWheelConfigType>({
        steerAngleCurve,
        steerRate: carControlConfig.steerRate,
        maxSteerAngle: carControlConfig.maxSteerAngle,
        maxWheelAngVel: maxWheelAngVel.current,
    })
    steerWheelConfig.current.steerAngleCurve = steerAngleCurve
    steerWheelConfig.current.steerRate = carControlConfig.steerRate
    steerWheelConfig.current.maxSteerAngle = carControlConfig.maxSteerAngle
    steerWheelConfig.current.maxWheelAngVel = maxWheelAngVel.current
    const syncTransmissionConfig = useCallback(() => {
        driveRatio.current = getDriveRatio(gearRatios, gearIndex.current, carControlConfig.finalDriveRatio)
        maxWheelAngVel.current = getMaxWheelAngVel(carControlConfig.engineMaxRPM, driveRatio.current)
        driveWheelConfig.current.driveRatio = driveRatio.current
        driveWheelConfig.current.maxWheelAngVel = maxWheelAngVel.current
        steerWheelConfig.current.maxWheelAngVel = maxWheelAngVel.current
    }, [carControlConfig.engineMaxRPM, carControlConfig.finalDriveRatio, gearRatios])

    /**
     * Drone / Helicopter / Flight / 6DOF controller preset
     */
    const maxTiltTan = useMemo(() => Math.tan(droneControlConfig.maxTiltAngle), [droneControlConfig.maxTiltAngle])
    const hoverThrottle = useRef<number>(0)
    const flightThrottle = useRef<number>(0)
    const targetUp = useRef<THREE.Vector3>(new THREE.Vector3())
    const tiltError = useRef<THREE.Vector3>(new THREE.Vector3())
    const tiltAngVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const torqueWorld = useRef<THREE.Vector3>(new THREE.Vector3())
    const torqueBody = useRef<THREE.Vector3>(new THREE.Vector3())
    const transDemandBody = useRef<THREE.Vector3>(new THREE.Vector3())
    const baseInducedTorque = useRef<THREE.Vector3>(new THREE.Vector3())
    const airDragImpulse = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroForceBody = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroForceWorld = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroWorldPos = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroCtrlTorqueBody = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroCtrlTorqueWorld = useRef<THREE.Vector3>(new THREE.Vector3())
    const cyclicTorqueBody = useRef<THREE.Vector3>(new THREE.Vector3())
    const cyclicTorqueWorld = useRef<THREE.Vector3>(new THREE.Vector3())
    const bodyLinVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const bodyAngVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldThrustDir = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldThrustPos = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldTorqueDir = useRef<THREE.Vector3>(new THREE.Vector3())
    const baseThrottleBuf = useRef<number[]>([])
    const rawThrottleBuf = useRef<number[]>([])
    // Position based preset
    const targetPosition = useRef<THREE.Vector3>(new THREE.Vector3());
    const targetHeading = useRef<THREE.Vector3>(new THREE.Vector3());
    const targetFwd = useRef<THREE.Vector3>(new THREE.Vector3())
    const currentFwd = useRef<THREE.Vector3>(new THREE.Vector3())
    const posError = useRef<THREE.Vector3>(new THREE.Vector3())
    const horizPosError = useRef<THREE.Vector3>(new THREE.Vector3())
    const horizLinVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const horizForce = useRef<THREE.Vector3>(new THREE.Vector3())
    // Velocity based preset
    const worldXAxis = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldZAxis = useRef<THREE.Vector3>(new THREE.Vector3())
    const vertAccCmd = useRef<number>(0)
    const horizAccCmd = useRef<THREE.Vector3>(new THREE.Vector3())
    const targetLinVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const linVelError = useRef<THREE.Vector3>(new THREE.Vector3())

    /**
     * Gravity controls preset
     */
    const gravityField = useCustomGravity((state) => state.gravityField)
    const applyGravityField = useCustomGravity((state) => state.applyGravityField)
    const upAxis = useRef<THREE.Vector3>(new THREE.Vector3(0, 1, 0));
    const referenceGravity = useRef<THREE.Vector3>(new THREE.Vector3(world.gravity.x, world.gravity.y, world.gravity.z));
    const referenceGravityMag = useRef<number>(Math.hypot(world.gravity.x, world.gravity.y, world.gravity.z));
    const referenceGravityDir = useRef<THREE.Vector3>(
        referenceGravityMag.current > 1e-6
            ? new THREE.Vector3(world.gravity.x, world.gravity.y, world.gravity.z).normalize()
            : new THREE.Vector3(0, -1, 0),
    );
    const gravityDir = useRef<THREE.Vector3>(referenceGravityDir.current.clone());
    const slerpRef = useRef(createSlerpVec3());

    /**
     * User controls setup
     */
    const movementState = useRef<VehicleInput>({
        forward: false,
        backward: false,
        steerLeft: false,
        steerRight: false,
        brake: false,
        throttleUp: false,
        throttleDown: false,
        yawLeft: false,
        yawRight: false,
        pitchForward: false,
        pitchBackward: false,
        rollLeft: false,
        rollRight: false,
        strafeLeft: false,
        strafeRight: false,
        ascend: false,
        descend: false,
        boost: false,
        throttle: undefined,
        joystickL: { x: 0, y: 0 },
        joystickR: { x: 0, y: 0 },
    })

    /**
     * Vehicle collider/model preset
     */
    const vehicleRef = useRef<RapierRigidBody>(null)
    const vehicleGroupRef = useRef<THREE.Group>(null)
    const vehiclePos = useRef<THREE.Vector3>(new THREE.Vector3())
    const vehicleQuat = useRef<THREE.Quaternion>(new THREE.Quaternion())
    const vehicleInvertQuat = useRef<THREE.Quaternion>(new THREE.Quaternion())
    const vehicleLinVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const vehicleAngVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const vehicleXAxis = useRef<THREE.Vector3>(new THREE.Vector3())
    const vehicleYAxis = useRef<THREE.Vector3>(new THREE.Vector3())
    const vehicleZAxis = useRef<THREE.Vector3>(new THREE.Vector3())
    const setMovement = useCallback((movement: VehicleInput) => {
        if (movement.forward !== undefined) movementState.current.forward = movement.forward;
        if (movement.backward !== undefined) movementState.current.backward = movement.backward;
        if (movement.steerLeft !== undefined) movementState.current.steerLeft = movement.steerLeft;
        if (movement.steerRight !== undefined) movementState.current.steerRight = movement.steerRight;
        if (movement.brake !== undefined) movementState.current.brake = movement.brake;
        if (movement.throttleUp !== undefined) movementState.current.throttleUp = movement.throttleUp
        if (movement.throttleDown !== undefined) movementState.current.throttleDown = movement.throttleDown
        if (movement.yawLeft !== undefined) movementState.current.yawLeft = movement.yawLeft
        if (movement.yawRight !== undefined) movementState.current.yawRight = movement.yawRight
        if (movement.pitchForward !== undefined) movementState.current.pitchForward = movement.pitchForward
        if (movement.pitchBackward !== undefined) movementState.current.pitchBackward = movement.pitchBackward
        if (movement.rollLeft !== undefined) movementState.current.rollLeft = movement.rollLeft
        if (movement.rollRight !== undefined) movementState.current.rollRight = movement.rollRight
        if (movement.strafeLeft !== undefined) movementState.current.strafeLeft = movement.strafeLeft
        if (movement.strafeRight !== undefined) movementState.current.strafeRight = movement.strafeRight
        if (movement.ascend !== undefined) movementState.current.ascend = movement.ascend
        if (movement.descend !== undefined) movementState.current.descend = movement.descend
        if (movement.boost !== undefined) movementState.current.boost = movement.boost
        if ("throttle" in movement) movementState.current.throttle = movement.throttle
        if (movement.joystickL) {
            movementState.current.joystickL!.x = movement.joystickL.x
            movementState.current.joystickL!.y = movement.joystickL.y
        }
        if (movement.joystickR) {
            movementState.current.joystickR!.x = movement.joystickR.x
            movementState.current.joystickR!.y = movement.joystickR.y
        }
    }, [])
    const setTarget = useCallback((pos?: THREE.Vector3, dir?: THREE.Vector3) => {
        if (pos) targetPosition.current.copy(pos)
        if (dir) targetHeading.current.copy(dir)
    }, [])

    /**
     * Register/unregister wheels information
     */
    const wheelsInfo = useRef<MutableWheelsInfoType>(new Map())
    const syncWheelConfig = useCallback(() => {
        let totalDriveTorqueWeight = 0
        wheelsInfo.current.forEach((wheelInfo) => {
            if (!wheelInfo.current.driveWheel) return
            totalDriveTorqueWeight += Math.max(0, wheelInfo.current.driveTorqueWeight ?? 1)
        })
        wheelsInfo.current.forEach((wheelInfo) => {
            if (wheelInfo.current.driveWheel) {
                const driveTorqueWeight = Math.max(0, wheelInfo.current.driveTorqueWeight ?? 1)
                wheelInfo.current.setDriveWheelConfig?.({
                    ...driveWheelConfig.current,
                    maxDriveTorque: totalDriveTorqueWeight > 0
                        ? engineMaxTorque.current * driveTorqueWeight / totalDriveTorqueWeight
                        : 0,
                })
            }
            if (wheelInfo.current.steerWheel) wheelInfo.current.setSteerWheelConfig?.(steerWheelConfig.current)
        })
    }, [])
    const regWheel = useCallback((wheelInfo: React.RefObject<Readonly<WheelInfoType>>) => {
        const id = wheelInfo.current.id
        if (!wheelsInfo.current.has(id)) {
            wheelsInfo.current.set(id, wheelInfo)
            syncWheelConfig()
        }
    }, [syncWheelConfig])
    const unregWheel = useCallback((id: string) => {
        if (wheelsInfo.current.delete(id)) syncWheelConfig()
    }, [syncWheelConfig])
    const setGear = useCallback((index: number) => {
        const nextGearIndex = clamp(Math.floor(index), 0, gearRatios.length - 1)
        if (gearIndex.current === nextGearIndex) return
        gearIndex.current = nextGearIndex
        shiftCooldownTimer.current = carControlConfig.shiftCooldown
        syncTransmissionConfig()
        syncWheelConfig()
    }, [carControlConfig.shiftCooldown, gearRatios.length, syncTransmissionConfig, syncWheelConfig])

    useEffect(() => {
        syncTransmissionConfig()
        syncWheelConfig()
    }, [
        carControlConfig.engineHorsepower,
        carControlConfig.engineMaxRPM,
        carControlConfig.finalDriveRatio,
        carControlConfig.maxSteerAngle,
        carControlConfig.reverseRPMScale,
        carControlConfig.reverseTorqueScale,
        carControlConfig.steerRate,
        engineTorqueCurve,
        gearRatios,
        steerAngleCurve,
        syncTransmissionConfig,
        syncWheelConfig,
    ])

    /**
     * Register/unregister propellers information
     */
    const propellersInfo = useRef<MutablePropellersInfoType>(new Map())
    const regPropeller = useCallback((propellerInfo: React.RefObject<PropellerInfoType>) => {
        const id = propellerInfo.current.id
        if (!propellersInfo.current.has(id)) propellersInfo.current.set(id, propellerInfo)
    }, [])
    const unregPropeller = useCallback((id: string) => propellersInfo.current.delete(id), [])

    /**
     * Expose vehicle info and control functions to children via ref and context
     */
    useImperativeHandle(ref, () => ({
        get body() { return vehicleRef.current! },
        get upAxis() { return upAxis.current },
        get gravityDir() { return gravityDir.current },
        get gravityMag() { return referenceGravityMag.current },
        get currPos() { return vehiclePos.current },
        get currQuat() { return vehicleQuat.current },
        get currLinVel() { return vehicleLinVel.current },
        get currAngVel() { return vehicleAngVel.current },
        get bodyXAxis() { return vehicleXAxis.current },
        get bodyYAxis() { return vehicleYAxis.current },
        get bodyZAxis() { return vehicleZAxis.current },
        get targetPos() { return targetPosition.current },
        get targetFwd() { return targetHeading.current },
        get input() { return movementState.current },
        get wheelsInfo() { return wheelsInfo.current },
        get propellersInfo() { return propellersInfo.current },
        get gearIndex() { return gearIndex.current },
        get driveRatio() { return driveRatio.current },
        get engineRPM() { return engineRPM.current },
        get flightThrottle() { return flightThrottle.current },
        setMovement,
        setTarget,
        setGear,
        setWaterState,
    }), [setGear, setMovement, setTarget, setWaterState]);

    /**
     * Update vehicle info function
     */
    const updateVehicleInfo = useCallback((body: RapierRigidBody) => {
        vehiclePos.current.copy(body.translation())
        vehicleQuat.current.copy(body.rotation())
        vehicleInvertQuat.current.copy(vehicleQuat.current).invert()
        vehicleLinVel.current.copy(body.linvel())
        vehicleAngVel.current.copy(body.angvel())
        vehicleYAxis.current.set(0, 1, 0).applyQuaternion(vehicleQuat.current);
        vehicleXAxis.current.set(1, 0, 0).applyQuaternion(vehicleQuat.current);
        vehicleZAxis.current.set(0, 0, 1).applyQuaternion(vehicleQuat.current);
    }, [])

    /**
     * Update gravity/upAxis direction and value
     */
    const updateGravityInfo = useCallback((body: RapierRigidBody) => {
        if (enableCustomGravity) {
            referenceGravity.current.copy(gravityField(vehiclePos.current))
            applyGravityField(body, world.timestep)
        } else {
            referenceGravity.current.copy(world.gravity)
        }

        referenceGravityMag.current = referenceGravity.current.length()
        referenceGravityDir.current.copy(referenceGravity.current).normalize()
        if (referenceGravityDir.current.lengthSq() === 0) referenceGravityDir.current.copy(vehicleYAxis.current).negate()
        gravityDir.current.copy(slerpRef.current(gravityDir.current, referenceGravityDir.current, 1 - Math.exp(-gravityDirLerpSpeed * world.timestep), vehicleZAxis.current))
        upAxis.current.copy(gravityDir.current).negate()
    }, [enableCustomGravity, gravityDirLerpSpeed, gravityField, applyGravityField, world])

    /**
     * Car overall control logics
     */
    const updateTransmission = useCallback((wheels: WheelsInfoType) => {
        let totalWheelRPM = 0
        let totalDriveTorqueWeight = 0
        wheels.forEach((wheel) => {
            if (!wheel.current.driveWheel) return
            const driveTorqueWeight = Math.max(0, wheel.current.driveTorqueWeight ?? 1)
            totalWheelRPM += Math.abs(wheel.current.wheelAngVel) * 60 / (Math.PI * 2) * driveTorqueWeight
            totalDriveTorqueWeight += driveTorqueWeight
        })

        const averageWheelRPM = totalDriveTorqueWeight > 0 ? totalWheelRPM / totalDriveTorqueWeight : 0
        engineRPM.current = averageWheelRPM * Math.abs(driveRatio.current)
        if (carControlConfig.transmissionMode !== "auto" || gearRatios.length <= 1) return

        if (shiftCooldownTimer.current > 0) {
            shiftCooldownTimer.current = Math.max(0, shiftCooldownTimer.current - world.timestep)
            return
        }

        if (engineRPM.current > carControlConfig.shiftUpRPM && gearIndex.current < gearRatios.length - 1) {
            setGear(gearIndex.current + 1)
        } else if (engineRPM.current < carControlConfig.shiftDownRPM && gearIndex.current > 0) {
            setGear(gearIndex.current - 1)
        }
    }, [carControlConfig.shiftDownRPM, carControlConfig.shiftUpRPM, carControlConfig.transmissionMode, gearRatios.length, setGear, world.timestep])

    const velocityBasedCarControl = useCallback((input: VehicleInput, wheels: WheelsInfoType) => {
        const driveIn = clamp((input.forward ? 1 : 0) - (input.backward ? 1 : 0), -1, 1);
        const steerIn = clamp((input.steerLeft ? 1 : 0) - (input.steerRight ? 1 : 0) - (input.joystickL?.x ?? 0), -1, 1);
        const brakeIn = input.brake ? 1 : 0

        wheels.forEach((wheel) => {
            if (wheel.current.driveWheel && wheel.current.setDriveDemand) wheel.current.setDriveDemand(driveIn)
            if (wheel.current.brakeWheel && wheel.current.setBrakeDemand) wheel.current.setBrakeDemand(brakeIn)
            if (wheel.current.steerWheel && wheel.current.setSteerDemand) wheel.current.setSteerDemand(steerIn)
        })
    }, []);

    const applyWheelImpulse = useCallback((wheels: WheelsInfoType, body: RapierRigidBody) => {
        if (!body) return

        // wake up check: only wake up when any wheel has contact and non-zero velocity surface
        if (body.isSleeping()) {
            let shouldWake = false
            for (const wheel of wheels.values()) {
                const w = wheel.current
                if (!w.rayHit) continue
                if (w.isOnPlatform || Math.abs(w.wheelLinVel) > 1e-4) {
                    shouldWake = true
                    break
                }
            }

            if (!shouldWake) return
            body.wakeUp()
            // Gravity was skipped this frame while asleep, so apply no wheel impulse either (no bump on wake)
            return
        }

        wheels.forEach((wheel) => {
            if (!wheel.current.rayHit) return
            // Apply suspension at the support point to avoid contact-patch jacking during steering.
            body.applyImpulseAtPoint(wheel.current.floatImp, wheel.current.supPos, false)
            body.applyImpulseAtPoint(wheel.current.lngFricImp, wheel.current.rayHitPos, false)
            body.applyImpulseAtPoint(wheel.current.latFricImp, wheel.current.rayHitPos, false)
        })
    }, [])

    const applyCarControl = useCallback((wheels: WheelsInfoType, body: RapierRigidBody, input: VehicleInput) => {
        if (!body) return;
        updateTransmission(wheels)
        velocityBasedCarControl(input, wheels)
        applyWheelImpulse(wheels, body)
    }, [applyWheelImpulse, updateTransmission, velocityBasedCarControl])

    /**
     * Propulsion / Drone / Helicopter / Flight / 6DOF control logics
     */
    const propellerPotential = useRef({
        sumLX: 0, sumLY: 0, sumLZ: 0,
        posLY: 0,
        sumAX: 0, sumAY: 0, sumAZ: 0,
        posAX: 0, negAX: 0,
        posAY: 0, negAY: 0,
        posAZ: 0, negAZ: 0,
    })

    const computePropellerPotential = useCallback((propellers: PropellersInfoType) => {
        let sumLX = 0, sumLY = 0, sumLZ = 0, posLY = 0
        let sumAX = 0, sumAY = 0, sumAZ = 0
        let posAX = 0, negAX = 0, posAY = 0, negAY = 0, posAZ = 0, negAZ = 0
        propellers.forEach(p => {
            if (p.current.enable === false) return
            const { lx, ly, lz, ax, ay, az } = p.current
            sumLX += lx; sumLY += ly; sumLZ += lz
            if (ly > 0) posLY += ly
            sumAX += Math.abs(ax); sumAY += Math.abs(ay); sumAZ += Math.abs(az)
            if (ax > 0) posAX += ax; else negAX -= ax
            if (ay > 0) posAY += ay; else negAY -= ay
            if (az > 0) posAZ += az; else negAZ -= az
        })
        const pot = propellerPotential.current
        pot.sumLX = sumLX; pot.sumLY = sumLY; pot.sumLZ = sumLZ
        pot.posLY = posLY
        pot.sumAX = sumAX; pot.sumAY = sumAY; pot.sumAZ = sumAZ
        pot.posAX = posAX; pot.negAX = negAX
        pot.posAY = posAY; pot.negAY = negAY
        pot.posAZ = posAZ; pot.negAZ = negAZ
    }, [])

    const positionBasedDroneControl = useCallback((weight: number, liftWorldLY: number) => {
        posError.current.subVectors(targetPosition.current, vehiclePos.current);
        const vertPosErrorMag = posError.current.dot(upAxis.current);
        horizPosError.current.copy(posError.current).projectOnPlane(upAxis.current)

        const vertLinVelMag = vehicleLinVel.current.dot(upAxis.current);
        horizLinVel.current.copy(vehicleLinVel.current).projectOnPlane(upAxis.current)

        const vertControl = clamp(vertPosErrorMag * droneControlConfig.VERT_POS_P, -droneControlConfig.VERT_POS_D * droneControlConfig.maxVertSpeed, droneControlConfig.VERT_POS_D * droneControlConfig.maxVertSpeed);
        const vertForceMag = weight + vertControl - vertLinVelMag * droneControlConfig.VERT_POS_D;
        hoverThrottle.current = Math.max(0, vertForceMag / (liftWorldLY || 1))
        transDemandBody.current.set(0, 0, 0)

        const effectiveWeight = Math.max(weight, 1e-4)
        horizForce.current.set(0, 0, 0).addScaledVector(horizPosError.current, droneControlConfig.HORIZ_POS_P).addScaledVector(horizLinVel.current, -droneControlConfig.HORIZ_POS_D).clampLength(0, droneControlConfig.HORIZ_POS_D * droneControlConfig.maxHorizSpeed);
        targetUp.current.copy(upAxis.current).multiplyScalar(effectiveWeight).add(horizForce.current.clampLength(0, effectiveWeight * maxTiltTan)).normalize()
        tiltError.current.crossVectors(vehicleYAxis.current, targetUp.current);
        tiltAngVel.current.copy(vehicleAngVel.current).projectOnPlane(upAxis.current)

        targetFwd.current.copy(targetHeading.current).projectOnPlane(upAxis.current).normalize();
        currentFwd.current.copy(vehicleZAxis.current).projectOnPlane(upAxis.current).normalize();
        const yawError = targetFwd.current.angleTo(currentFwd.current) * Math.sign(currentFwd.current.cross(targetFwd.current).dot(upAxis.current));
        const currentYawRate = vehicleAngVel.current.dot(upAxis.current)
        const targetYawRate = clamp(yawError * droneControlConfig.YAW_POS_P, -droneControlConfig.maxYawRate, droneControlConfig.maxYawRate);
        const yawRateError = targetYawRate - currentYawRate

        torqueWorld.current.set(0, 0, 0)
            .addScaledVector(tiltError.current, droneControlConfig.TILT_P)
            .addScaledVector(tiltAngVel.current, -droneControlConfig.TILT_D)
            .addScaledVector(upAxis.current, yawRateError * droneControlConfig.YAW_VEL_P)
        torqueBody.current.copy(torqueWorld.current).applyQuaternion(vehicleInvertQuat.current);
    }, [droneControlConfig, maxTiltTan]);

    const velocityBasedDroneControl = useCallback((input: VehicleInput, body: RapierRigidBody, weight: number, liftWorldLY: number) => {
        const throttleIn = clamp((input.throttleUp ? 1 : 0) - (input.throttleDown ? 1 : 0) + (input.joystickL?.y ?? 0), -1, 1);
        const yawIn = clamp((input.yawLeft ? 1 : 0) - (input.yawRight ? 1 : 0) - (input.joystickL?.x ?? 0), -1, 1);
        const pitchIn = clamp((input.pitchForward ? 1 : 0) - (input.pitchBackward ? 1 : 0) + (input.joystickR?.y ?? 0), -1, 1);
        const rollIn = clamp((input.rollRight ? 1 : 0) - (input.rollLeft ? 1 : 0) + (input.joystickR?.x ?? 0), -1, 1);

        worldXAxis.current.copy(vehicleXAxis.current).projectOnPlane(upAxis.current).normalize()
        worldZAxis.current.copy(vehicleZAxis.current).projectOnPlane(upAxis.current).normalize()

        targetLinVel.current.set(0, 0, 0)
            .addScaledVector(worldXAxis.current, -rollIn * droneControlConfig.maxHorizSpeed)
            .addScaledVector(worldZAxis.current, pitchIn * droneControlConfig.maxHorizSpeed)
            .addScaledVector(upAxis.current, throttleIn * droneControlConfig.maxVertSpeed)
        linVelError.current.subVectors(targetLinVel.current, vehicleLinVel.current);

        const refG = referenceGravityMag.current > 1e-4 ? referenceGravityMag.current : 9.81
        vertAccCmd.current = clamp(linVelError.current.dot(upAxis.current) * droneControlConfig.VERT_VEL_P, -refG, refG)
        horizAccCmd.current.copy(linVelError.current).projectOnPlane(upAxis.current).multiplyScalar(droneControlConfig.HORIZ_VEL_P).clampLength(0, refG * maxTiltTan)

        const verticalForceMag = weight + vertAccCmd.current * body.mass();
        hoverThrottle.current = Math.max(0, verticalForceMag / (liftWorldLY || 1));
        // Optional forward pusher rotor / jet on compound heli
        const fwdBoost = (input.forward ? 1 : 0) - (input.backward ? 1 : 0)
        transDemandBody.current.set(0, 0, Math.max(0, fwdBoost))

        targetUp.current.copy(upAxis.current).multiplyScalar(refG).add(horizAccCmd.current).normalize();
        tiltError.current.crossVectors(vehicleYAxis.current, targetUp.current);
        tiltAngVel.current.copy(vehicleAngVel.current).projectOnPlane(upAxis.current)

        const currentYawRate = vehicleAngVel.current.dot(upAxis.current);
        const targetYawRate = yawIn * droneControlConfig.maxYawRate;
        const yawRateError = targetYawRate - currentYawRate;

        torqueWorld.current.set(0, 0, 0)
            .addScaledVector(tiltError.current, droneControlConfig.TILT_P)
            .addScaledVector(tiltAngVel.current, -droneControlConfig.TILT_D)
            .addScaledVector(upAxis.current, yawRateError * droneControlConfig.YAW_VEL_P)
        torqueBody.current.copy(torqueWorld.current).applyQuaternion(vehicleInvertQuat.current);
    }, [droneControlConfig, maxTiltTan]);

    const waterModeControl = useCallback((input: VehicleInput, body: RapierRigidBody) => {
        const state = waterState.current
        const nozzleSubmerged = state.nozzleSubmerged ?? state.submergedFraction
        const forward = input.brake ? 0 : waterThrottle(input, nozzleSubmerged, waterControlConfig)
        hoverThrottle.current = 0
        flightThrottle.current = forward
        transDemandBody.current.set(0, 0, forward)

        // Only yaw is controlled. Pitch and roll remain entirely governed by the water solver and rigid body.
        const currentYawRate = vehicleAngVel.current.dot(upAxis.current)
        const yawAcceleration = waterYawRate(input, currentYawRate, state.submergedFraction, waterControlConfig) * waterControlConfig.yawResponse
        torqueBody.current.set(0, yawAcceleration, 0)
        if (Math.abs(yawAcceleration) > 1e-5 && !body.isSleeping()) {
            const inertia = body.principalInertia()
            torqueWorld.current.copy(vehicleYAxis.current).multiplyScalar(inertia.y * yawAcceleration * world.timestep)
            body.applyTorqueImpulse(torqueWorld.current, false)
        }
    }, [waterControlConfig, world])

    const flightModeControl = useCallback((input: VehicleInput, body: RapierRigidBody) => {
        const dt = world.timestep
        if (input.throttle !== undefined) {
            flightThrottle.current = clamp(input.throttle, 0, 1)
        } else {
            const dThr = (input.throttleUp ? 1 : 0) - (input.throttleDown ? 1 : 0) + (input.joystickL?.y ?? 0)
            if (Math.abs(dThr) > 1e-4) {
                flightThrottle.current = clamp(flightThrottle.current + dThr * flightControlConfig.throttleRate * dt, 0, 1)
            } else if (flightControlConfig.autoThrottleDecay) {
                flightThrottle.current = Math.max(0, flightThrottle.current - flightControlConfig.throttleRate * 0.5 * dt)
            }
        }

        const pitchUpIn = clamp((input.pitchBackward ? 1 : 0) - (input.pitchForward ? 1 : 0) - (input.joystickR?.y ?? 0), -1, 1)
        const rollRightIn = clamp((input.rollRight ? 1 : 0) - (input.rollLeft ? 1 : 0) + (input.joystickR?.x ?? 0), -1, 1)
        const yawLeftIn = clamp((input.yawLeft ? 1 : 0) - (input.yawRight ? 1 : 0) - (input.joystickL?.x ?? 0), -1, 1)

        bodyLinVel.current.copy(vehicleLinVel.current).applyQuaternion(vehicleInvertQuat.current)
        bodyAngVel.current.copy(vehicleAngVel.current).applyQuaternion(vehicleInvertQuat.current)

        const vx = bodyLinVel.current.x
        const vy = bodyLinVel.current.y
        const vz = bodyLinVel.current.z
        const speedSq = vx * vx + vy * vy + vz * vz
        const speed = Math.sqrt(speedSq)

        const rho = Math.max(0, flightControlConfig.airDensity)
        // Right bank (`rollRight > 0` => right wing `-X` drops, left wing `+X` rises => `bodyXAxis.dot(upAxis) > 0` => `bankSin > 0`)
        const bankSin = clamp(vehicleXAxis.current.dot(upAxis.current), -1, 1)
        const coordYawWorldRate = rho > 0 && speed > 2 && referenceGravityMag.current > 1e-4
            ? -(referenceGravityMag.current / Math.max(speed, 6)) * bankSin * flightControlConfig.turnCoordGain
            : 0
        const bodyUpX = upAxis.current.dot(vehicleXAxis.current)
        const bodyUpY = upAxis.current.dot(vehicleYAxis.current)
        const bodyUpZ = upAxis.current.dot(vehicleZAxis.current)

        const targetWx = -pitchUpIn * flightControlConfig.maxPitchRate + bodyUpX * coordYawWorldRate
        const targetWy = yawLeftIn * flightControlConfig.maxYawRate + bodyUpY * coordYawWorldRate
        const targetWz = rollRightIn * flightControlConfig.maxRollRate + bodyUpZ * coordYawWorldRate

        hoverThrottle.current = 0
        const vtolUp = (input.ascend ? 1 : 0) - (input.descend ? 1 : 0)
        transDemandBody.current.set(0, vtolUp, flightThrottle.current)

        torqueBody.current.set(
            (targetWx - bodyAngVel.current.x) * flightControlConfig.rateP,
            (targetWy - bodyAngVel.current.y) * flightControlConfig.rateP,
            (targetWz - bodyAngVel.current.z) * flightControlConfig.rateP,
        )

        const pI = body.principalInertia()
        if (rho > 0 && speed > 0.05 && !body.isSleeping()) {
            const q = 0.5 * rho * speedSq
            const S = flightControlConfig.wingArea
            const alpha = Math.atan2(-vy, Math.max(Math.abs(vz), 0.1)) * (vz >= -0.5 ? 1 : -1)
            const beta = Math.atan2(vx, Math.max(Math.abs(vz), 0.1))
            const stall = Math.max(0.05, flightControlConfig.stallAngle)

            let cl: number
            const absA = Math.abs(alpha)
            if (absA <= stall) {
                cl = flightControlConfig.liftSlope * alpha
            } else {
                const peak = flightControlConfig.liftSlope * stall * Math.sign(alpha)
                const post = Math.min(1, (absA - stall) / stall)
                const flatPlate = 1.15 * Math.sin(2 * alpha)
                cl = peak * (1 - post) + flatPlate * post
            }

            const ar = Math.max(1, flightControlConfig.aspectRatio)
            const cdInduced = (cl * cl) / (Math.PI * ar * 0.8) * flightControlConfig.inducedDragFactor
            const cd = flightControlConfig.zeroLiftDrag + cdInduced + 0.6 * Math.sin(beta) * Math.sin(beta)
            const cy = -flightControlConfig.sideForceSlope * beta

            const invSpd = 1 / speed
            const ux = vx * invSpd, uy = vy * invSpd, uz = vz * invSpd
            const dragMag = q * S * cd
            const liftMag = q * S * cl
            const sideMag = q * S * cy

            const yzLen = Math.hypot(uy, uz)
            const lyDir = yzLen > 1e-4 ? uz / yzLen : 1
            const lzDir = yzLen > 1e-4 ? -uy / yzLen : 0

            aeroForceBody.current.set(
                -ux * dragMag + sideMag,
                -uy * dragMag + lyDir * liftMag,
                -uz * dragMag + lzDir * liftMag,
            )
            const maxPassivityImpulse = body.mass() * Math.max(speed, 20) * 0.85
            aeroForceWorld.current.copy(aeroForceBody.current).applyQuaternion(vehicleQuat.current).multiplyScalar(dt)
            if (aeroForceWorld.current.length() > maxPassivityImpulse) {
                aeroForceWorld.current.setLength(maxPassivityImpulse)
            }

            const [acx, acy, acz] = flightControlConfig.aeroCenterOffset
            aeroWorldPos.current.set(acx, acy, acz).applyQuaternion(vehicleQuat.current).add(vehiclePos.current)
            body.applyImpulseAtPoint(aeroForceWorld.current, aeroWorldPos.current, false)

            const qFactor = clamp(q / 180, 0, 2.5) * flightControlConfig.controlAuthorityTorque + flightControlConfig.baseControlTorque
            if (qFactor > 1e-5) {
                aeroCtrlTorqueBody.current.set(
                    torqueBody.current.x * pI.x * qFactor * dt,
                    torqueBody.current.y * pI.y * qFactor * dt,
                    torqueBody.current.z * pI.z * qFactor * dt,
                )
                aeroCtrlTorqueWorld.current.copy(aeroCtrlTorqueBody.current).applyQuaternion(vehicleQuat.current)
                body.applyTorqueImpulse(aeroCtrlTorqueWorld.current, false)
            }
        } else if (flightControlConfig.baseControlTorque > 1e-5 && !body.isSleeping()) {
            aeroCtrlTorqueBody.current.set(
                torqueBody.current.x * pI.x * flightControlConfig.baseControlTorque * dt,
                torqueBody.current.y * pI.y * flightControlConfig.baseControlTorque * dt,
                torqueBody.current.z * pI.z * flightControlConfig.baseControlTorque * dt,
            )
            aeroCtrlTorqueWorld.current.copy(aeroCtrlTorqueBody.current).applyQuaternion(vehicleQuat.current)
            body.applyTorqueImpulse(aeroCtrlTorqueWorld.current, false)
        }
    }, [flightControlConfig, world])

    const sixDofModeControl = useCallback((input: VehicleInput, body: RapierRigidBody) => {
        const dt = world.timestep
        const fwdIn = input.throttle !== undefined
            ? clamp(input.throttle, -1, 1)
            : clamp(
                (input.forward || input.throttleUp ? 1 : 0) -
                (input.backward || input.throttleDown ? 1 : 0) +
                (input.joystickL?.y ?? 0),
                -1,
                1,
            )
        const leftIn = clamp((input.strafeLeft ? 1 : 0) - (input.strafeRight ? 1 : 0), -1, 1)
        const upIn = clamp((input.ascend ? 1 : 0) - (input.descend ? 1 : 0), -1, 1)

        const pitchUpIn = clamp((input.pitchBackward ? 1 : 0) - (input.pitchForward ? 1 : 0) - (input.joystickR?.y ?? 0), -1, 1)
        const rollRightIn = clamp((input.rollRight ? 1 : 0) - (input.rollLeft ? 1 : 0) + (input.joystickR?.x ?? 0), -1, 1)
        const yawLeftIn = clamp(
            (input.yawLeft || input.steerLeft ? 1 : 0) -
            (input.yawRight || input.steerRight ? 1 : 0) -
            (input.joystickL?.x ?? 0),
            -1,
            1,
        )

        bodyLinVel.current.copy(vehicleLinVel.current).applyQuaternion(vehicleInvertQuat.current)
        bodyAngVel.current.copy(vehicleAngVel.current).applyQuaternion(vehicleInvertQuat.current)

        let cmdX = leftIn
        let cmdY = upIn
        let cmdZ = fwdIn
        if (input.brake) {
            cmdX = clamp(-bodyLinVel.current.x * 0.35, -1, 1)
            cmdY = clamp(-bodyLinVel.current.y * 0.35, -1, 1)
            cmdZ = clamp(-bodyLinVel.current.z * 0.35, -1, 1)
        }

        hoverThrottle.current = 0
        transDemandBody.current.set(cmdX, cmdY, cmdZ)

        const targetWx = -pitchUpIn * flightControlConfig.maxPitchRate
        const targetWy = yawLeftIn * flightControlConfig.maxYawRate
        const targetWz = rollRightIn * flightControlConfig.maxRollRate

        const pI = body.principalInertia()
        torqueBody.current.set(
            (targetWx - bodyAngVel.current.x) * flightControlConfig.rateP,
            (targetWy - bodyAngVel.current.y) * flightControlConfig.rateP,
            (targetWz - bodyAngVel.current.z) * flightControlConfig.rateP,
        )

        if (flightControlConfig.baseControlTorque > 1e-5 && !body.isSleeping()) {
            aeroCtrlTorqueBody.current.set(
                torqueBody.current.x * pI.x * flightControlConfig.baseControlTorque * dt,
                torqueBody.current.y * pI.y * flightControlConfig.baseControlTorque * dt,
                torqueBody.current.z * pI.z * flightControlConfig.baseControlTorque * dt,
            )
            aeroCtrlTorqueWorld.current.copy(aeroCtrlTorqueBody.current).applyQuaternion(vehicleQuat.current)
            body.applyTorqueImpulse(aeroCtrlTorqueWorld.current, false)
        }
        if (flightControlConfig.linearDamping6DOF > 1e-5 && !body.isSleeping()) {
            airDragImpulse.current.copy(vehicleLinVel.current).multiplyScalar(-flightControlConfig.linearDamping6DOF * dt)
            body.applyImpulse(airDragImpulse.current, false)
        }
    }, [flightControlConfig, world])

    /**
     * Unified 6-DOF Wrench & Anti-Torque Mixer:
     * 1. Allocates base throttle only to thrusters aligned with lift (`hoverThrottle * ly/maxThrust`) or translation (`transDemandBody`).
     *    -> A helicopter's side tail rotor (`ly === 0`) does NOT needlessly spin at `hoverThrottle`.
     * 2. Measures exact uncompensated torque `Σ (base_i * a_i)` induced by those lifting/translating rotors!
     *    -> On a symmetric quadcopter, `Σ (base_i * ay_i) === 0`.
     *    -> On a single-main-rotor helicopter (`mainRotor.ay = +maxThrust * torqueRatio`), `baseInducedTorque.y` equals the exact
     *       Newton-meter shaft reaction torque trying to spin the fuselage, so the side tail rotor (`tail.ay < 0`) automatically fires
     *       at the exact feed-forward throttle `baseInducedTorque.y / (-tail.ay)` + yaw PD trim to lock heading!
     *    -> If the tail rotor is shot out (`enable={false}` or unregistered), `negAY === 0`, nothing can oppose the main rotor's
     *       `torqueImpulse`, and the helicopter spins out violently from real Rapier WASM torque!
     */
    const applyMixerImpulse = useCallback((propellers: MutablePropellersInfoType, body: RapierRigidBody, input: VehicleInput) => {
        const isFlightOr6Dof = activeAirMode === "FLIGHT" || activeAirMode === "6DOF"
        const boostActive = Boolean(input.boost) && (activeAirMode !== "WATER" || transDemandBody.current.z > 0)
        const pot = propellerPotential.current

        const baseBuf = baseThrottleBuf.current
        const rawBuf = rawThrottleBuf.current
        baseBuf.length = 0
        rawBuf.length = 0

        let indX = 0, indY = 0, indZ = 0
        let liftRotorCountGuess = 0
        let idx = 0
        const dx = transDemandBody.current.x
        const dy = transDemandBody.current.y
        const dz = transDemandBody.current.z

        propellers.forEach((propeller) => {
            const p = propeller.current
            if (p.enable === false) {
                baseBuf[idx++] = 0
                return
            }
            const maxT = p.maxThrust || 1
            if (p.ly > maxT * 0.5) liftRotorCountGuess++
            let base = 0
            if (hoverThrottle.current > 0 && p.ly > 0) {
                base += hoverThrottle.current * (p.ly / maxT)
            }
            if (dx > 0 && p.lx > 0) base += dx * (p.lx / maxT)
            else if (dx < 0 && p.lx < 0) base += (-dx) * (-p.lx / maxT)
            if (dy > 0 && p.ly > 0) base += dy * (p.ly / maxT)
            else if (dy < 0 && p.ly < 0) base += (-dy) * (-p.ly / maxT)
            const localSubmersion = p.name === undefined ? undefined : waterState.current.nozzleSubmergedByName?.[p.name]
            const propDz = activeAirMode === "WATER" && localSubmersion !== undefined
                ? (input.brake ? 0 : waterThrottle(input, localSubmersion, waterControlConfig))
                : dz
            if (propDz > 0 && p.lz > 0) base += propDz * (p.lz / maxT)
            else if (propDz < 0 && p.lz < 0) base += (-propDz) * (-p.lz / maxT)

            base = clamp(base, 0, 1)
            baseBuf[idx++] = base
            indX += base * p.ax
            indY += base * p.ay
            indZ += base * p.az
        })
        baseInducedTorque.current.set(indX, indY, indZ)

        // Pass 2: combine feed-forward anti-torque (-ind) + attitude PD demand (torqueBody)
        let maxLiftRaw = -Infinity
        let minLiftRaw = Infinity
        let liftRotorCount = 0
        let j = 0
        propellers.forEach((propeller) => {
            const p = propeller.current
            if (p.enable === false) {
                rawBuf[j++] = 0
                return
            }
            const base = baseBuf[j]

            // Aircraft cancel induced torque with opposing actuators. Watercraft leave pitch and roll
            // free for buoyancy; using the reverse nozzle as an attitude actuator fights propulsion.
            let ffMix = 0
            if (activeAirMode !== "WATER") {
                if (indX > 1e-3 && p.ax < 0 && pot.negAX > 1e-4) ffMix += indX / pot.negAX
                else if (indX < -1e-3 && p.ax > 0 && pot.posAX > 1e-4) ffMix += (-indX) / pot.posAX
                if (indY > 1e-3 && p.ay < 0 && pot.negAY > 1e-4) ffMix += indY / pot.negAY
                else if (indY < -1e-3 && p.ay > 0 && pot.posAY > 1e-4) ffMix += (-indY) / pot.posAY
                if (indZ > 1e-3 && p.az < 0 && pot.negAZ > 1e-4) ffMix += indZ / pot.negAZ
                else if (indZ < -1e-3 && p.az > 0 && pot.posAZ > 1e-4) ffMix += (-indZ) / pot.posAZ
            }

            const isLiftRotor = p.ly > (p.maxThrust || 1) * 0.5
            let pdMix: number
            if (activeAirMode === "WATER") {
                // Yaw is already applied as a physical torque by waterModeControl. No nozzle has
                // meaningful attitude PD authority merely because its leverage sign is nonzero.
                pdMix = 0
            } else if (!isFlightOr6Dof && liftRotorCountGuess <= 1) {
                if (isLiftRotor) {
                    // Collective stays independent of cyclic. A centered rotor has no lateral lever,
                    // so its pitch/roll torque is applied explicitly after throttle allocation.
                    pdMix = 0
                } else {
                    // Dedicated anti-torque tail rotor (`ly ~ 0`): `torqueBody.y` is yaw rate error * YAW_VEL_P,
                    // scaled cleanly onto `p.ay` without lifting-rotor pitch/roll cross-talk (`p.ax`, `p.az`) zeroing it out!
                    pdMix = (torqueBody.current.y * Math.sign(p.ay)) * 0.25
                }
            } else {
                pdMix =
                    (torqueBody.current.x * p.ax) / (pot.sumAX || 1) +
                    (torqueBody.current.z * p.az) / (pot.sumAZ || 1) +
                    (torqueBody.current.y * p.ay) / (pot.sumAY || 1)
            }

            const raw = base + ffMix + pdMix
            rawBuf[j++] = raw
            if (p.ly > (p.maxThrust || 1) * 0.5) {
                liftRotorCount++
                if (raw > maxLiftRaw) maxLiftRaw = raw
                if (raw < minLiftRaw) minLiftRaw = raw
            }
        })

        // Symmetric multirotor headroom desaturation so quadcopters keep roll/pitch authority at 0 or full collective
        let liftHeadroomShift = 0
        if (!isFlightOr6Dof && liftRotorCount > 1) {
            if (maxLiftRaw > 1 && minLiftRaw > 0) {
                liftHeadroomShift = -Math.min(maxLiftRaw - 1, minLiftRaw)
            } else if (minLiftRaw < 0 && maxLiftRaw < 1 && hoverThrottle.current > 1e-3) {
                liftHeadroomShift = Math.min(-minLiftRaw, 1 - maxLiftRaw)
            }
        }

        const hasSingleMainRotor = activeAirMode !== "WATER" && !isFlightOr6Dof && liftRotorCountGuess === 1
        const cyclicDemandSq = torqueBody.current.x * torqueBody.current.x + torqueBody.current.z * torqueBody.current.z
        if (body.isSleeping()) {
            let shouldWake = false
            let i = 0
            for (const propeller of propellers.values()) {
                const info = propeller.current
                const shift = info.ly > (info.maxThrust || 1) * 0.5 ? liftHeadroomShift : 0
                const boostCap = boostActive ? Math.max(1, info.boostMultiplier ?? 1) : 1
                const cmd = info.enable === false ? 0 : clamp(rawBuf[i] + shift, 0, 1) * boostCap
                i++
                if (cmd > 1e-4 || Math.abs(cmd - info.throttle) > 1e-4) {
                    shouldWake = true
                    break
                }
            }
            if (!shouldWake && ((isFlightOr6Dof && torqueBody.current.lengthSq() > 1e-5) || (hasSingleMainRotor && cyclicDemandSq > 1e-5))) {
                shouldWake = true
            }
            if (!shouldWake) return
            body.wakeUp()
        }

        if (hasSingleMainRotor && cyclicDemandSq > 1e-10) {
            singleMainRotorCyclicImpulse(torqueBody.current, body.principalInertia(), world.timestep, cyclicTorqueBody.current)
            cyclicTorqueWorld.current.copy(cyclicTorqueBody.current).applyQuaternion(vehicleQuat.current)
            body.applyTorqueImpulse(cyclicTorqueWorld.current, false)
        }

        let k = 0
        propellers.forEach((propeller) => {
            const info = propeller.current
            if (info.enable === false) {
                k++
                info.finalThrottle = 0
                info.setThrottle?.(0)
                info.thrustImpulse.set(0, 0, 0)
                info.torqueImpulse.set(0, 0, 0)
                return
            }
            const shift = info.ly > (info.maxThrust || 1) * 0.5 ? liftHeadroomShift : 0
            const boostMult = Math.max(1, info.boostMultiplier ?? 1)
            const baseClamped = clamp(rawBuf[k++] + shift, 0, 1)
            const finalThrottle = boostActive && baseClamped > 1e-3 ? baseClamped * boostMult : baseClamped

            info.finalThrottle = finalThrottle
            if (info.setThrottle) info.setThrottle(finalThrottle);

            worldThrustDir.current.copy(info.thrustDir).applyQuaternion(vehicleQuat.current).normalize();
            worldThrustPos.current.copy(info.thrustPos).applyQuaternion(vehicleQuat.current).add(vehiclePos.current);
            worldTorqueDir.current.copy(info.torqueDir).applyQuaternion(vehicleQuat.current).normalize();
            info.worldThrustDir.copy(worldThrustDir.current)
            info.worldThrustPos.copy(worldThrustPos.current)
            info.worldTorqueDir.copy(worldTorqueDir.current)
            info.thrustImpulse.copy(worldThrustDir.current).multiplyScalar(info.maxThrust! * finalThrottle * world.timestep)
            info.torqueImpulse.copy(worldTorqueDir.current).multiplyScalar(info.maxThrust! * finalThrottle * world.timestep * info.torqueRatio!)

            if (finalThrottle > 0) {
                body.applyImpulseAtPoint(info.thrustImpulse, info.worldThrustPos, false);
                if (info.torqueRatio !== 0) {
                    body.applyTorqueImpulse(info.torqueImpulse, false);
                }
            }
        })
    }, [activeAirMode, waterControlConfig, world])

    const applyAirDrag = useCallback((body: RapierRigidBody) => {
        if (droneControlConfig.airDragFactor <= 0 || body.isSleeping()) return
        airDragImpulse.current.copy(vehicleLinVel.current).multiplyScalar(-droneControlConfig.airDragFactor * world.timestep)
        body.applyImpulse(airDragImpulse.current, false)
    }, [droneControlConfig.airDragFactor, world])

    const syncAllPropellers = useCallback((propellers: MutablePropellersInfoType) => {
        propellers.forEach((p) => {
            p.current.sync?.()
        })
    }, [])

    const applyDroneControl = useCallback((propellers: MutablePropellersInfoType, body: RapierRigidBody, input: VehicleInput) => {
        if (!body) return;

        syncAllPropellers(propellers);
        computePropellerPotential(propellers);

        // Positive vertical lifting capacity in world up direction (excludes sideways tail rotors / aft pushers)
        const liftWorldLY = Math.max(
            0,
            propellerPotential.current.posLY * vehicleYAxis.current.dot(upAxis.current),
        ) || (
            propellerPotential.current.sumLX * vehicleXAxis.current.dot(upAxis.current) +
            propellerPotential.current.sumLY * vehicleYAxis.current.dot(upAxis.current) +
            propellerPotential.current.sumLZ * vehicleZAxis.current.dot(upAxis.current)
        );
        const weight = body.mass() * referenceGravityMag.current

        switch (activeAirMode) {
            case "POSITION":
                positionBasedDroneControl(weight, liftWorldLY);
                applyMixerImpulse(propellers, body, input);
                applyAirDrag(body);
                break;
            case "VELOCITY":
                velocityBasedDroneControl(input, body, weight, liftWorldLY);
                applyMixerImpulse(propellers, body, input);
                applyAirDrag(body);
                break;
            case "FLIGHT":
                flightModeControl(input, body);
                applyMixerImpulse(propellers, body, input);
                break;
            case "6DOF":
                sixDofModeControl(input, body);
                applyMixerImpulse(propellers, body, input);
                break;
            case "WATER":
                waterModeControl(input, body);
                applyMixerImpulse(propellers, body, input);
                break;
        }
    }, [
        activeAirMode,
        applyAirDrag,
        applyMixerImpulse,
        computePropellerPotential,
        flightModeControl,
        positionBasedDroneControl,
        sixDofModeControl,
        syncAllPropellers,
        velocityBasedDroneControl,
        waterModeControl,
    ]);

    useFrame(() => {
        if (!enable || !vehicleRef.current) return

        if (!vehicleRef.current.isSleeping()) {
            updateVehicleInfo(vehicleRef.current)
            updateGravityInfo(vehicleRef.current)
        }

        if (wheelsInfo.current.size > 0) applyCarControl(wheelsInfo.current, vehicleRef.current, movementState.current)
        if (propellersInfo.current.size > 0) applyDroneControl(propellersInfo.current, vehicleRef.current, movementState.current)
    })

    const vehicleContextValue = useMemo(() => ({
        body: vehicleRef,
        bodyGroup: vehicleGroupRef,
        upAxis: upAxis,
        gravityDir: gravityDir,
        gravityMag: referenceGravityMag,
        currPos: vehiclePos,
        currQuat: vehicleQuat,
        currLinvel: vehicleLinVel,
        currAngvel: vehicleAngVel,
        bodyXAxis: vehicleXAxis,
        bodyYAxis: vehicleYAxis,
        bodyZAxis: vehicleZAxis,
        movementState,
        wheelsInfo,
        propellersInfo,
        regWheel,
        unregWheel,
        regPropeller,
        unregPropeller,
    }), [regWheel, unregWheel, regPropeller, unregPropeller])

    return (
        <VehicleContext.Provider value={vehicleContextValue}>
            <RigidBody
                colliders={false}
                ref={vehicleRef}
                {...props}
            >
                <group ref={vehicleGroupRef}>
                    {children}
                </group>
            </RigidBody>
        </VehicleContext.Provider>
    )
})

export default React.memo(EcctrlVehicle);

export type CarConfigType = {
    controlMode?: "VELOCITY" | "POSITION",
    // Engine and drive train
    engineHorsepower?: number,
    engineMaxRPM?: number,
    gearRatios?: number[],
    finalDriveRatio?: number,
    transmissionMode?: TransmissionMode,
    shiftUpRPM?: number,
    shiftDownRPM?: number,
    shiftCooldown?: number,
    // Steering
    steerRate?: number,
    maxSteerAngle?: number,
    // Reverse
    reverseTorqueScale?: number,
    reverseRPMScale?: number,
    // Curves
    engineTorqueCurveData?: CurveData,
    steerAngleCurveData?: CurveData,
};

export type DroneConfigType = {
    controlMode?: DroneControlMode,
    maxYawRate?: number,
    maxHorizSpeed?: number,
    maxVertSpeed?: number,
    maxTiltAngle?: number,
    airDragFactor?: number,
    // PD controller setups
    TILT_P?: number,
    TILT_D?: number,
    YAW_POS_P?: number,
    YAW_VEL_P?: number,
    // Position based config
    VERT_POS_P?: number,
    VERT_POS_D?: number,
    HORIZ_POS_P?: number,
    HORIZ_POS_D?: number,
    // Velocity based config
    HORIZ_VEL_P?: number,
    VERT_VEL_P?: number,
};

export type FlightConfigType = {
    controlMode?: DroneControlMode,
    wingArea?: number,
    aspectRatio?: number,
    liftSlope?: number,
    zeroLiftDrag?: number,
    inducedDragFactor?: number,
    sideForceSlope?: number,
    stallAngle?: number,
    airDensity?: number,
    aeroCenterOffset?: [number, number, number],
    maxPitchRate?: number,
    maxRollRate?: number,
    maxYawRate?: number,
    rateP?: number,
    turnCoordGain?: number,
    controlAuthorityTorque?: number,
    baseControlTorque?: number,
    throttleRate?: number,
    autoThrottleDecay?: boolean,
    linearDamping6DOF?: number,
};

export interface EcctrlVehicleProps extends RigidBodyProps {
    children?: ReactNode
    // Global control setups
    enable?: boolean
    // Car control setups
    carConfig?: Partial<CarConfigType>
    // Drone control setups
    droneConfig?: Partial<DroneConfigType>
    // Flight / 6DOF control setups
    flightConfig?: Partial<FlightConfigType>
    // Watercraft control setups. Supplying this selects WATER unless flightConfig overrides it.
    waterConfig?: Partial<WaterConfigType>
    // Gravity setups
    enableCustomGravity?: boolean
    gravityDirLerpSpeed?: number
    // Other rigibody props from parent
    props?: RigidBodyProps;
}

export interface EcctrlVehicleHandle {
    body: RapierRigidBody
    readonly upAxis: THREE.Vector3
    readonly gravityDir: THREE.Vector3
    readonly gravityMag: number
    readonly currPos: THREE.Vector3
    readonly currQuat: THREE.Quaternion
    readonly currLinVel: THREE.Vector3
    readonly currAngVel: THREE.Vector3
    readonly bodyXAxis: THREE.Vector3
    readonly bodyYAxis: THREE.Vector3
    readonly bodyZAxis: THREE.Vector3
    readonly targetPos: THREE.Vector3
    readonly targetFwd: THREE.Vector3
    readonly input: ReadonlyVehicleInput
    readonly wheelsInfo: WheelsInfoType
    readonly propellersInfo: PropellersInfoType
    readonly gearIndex: number
    readonly driveRatio: number
    readonly engineRPM: number
    readonly flightThrottle: number
    setMovement: (state: VehicleInput) => void
    setTarget: (pos?: THREE.Vector3, dir?: THREE.Vector3) => void
    setGear: (gearIndex: number) => void
    setWaterState: (state: WaterState) => void
}
