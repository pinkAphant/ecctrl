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
import type { PropellerInfoType, ThrusterRegime } from "./components/ThrustPropeller";

type TransmissionMode = "auto" | "manual"
export type DroneControlMode = "VELOCITY" | "POSITION" | "FLIGHT" | "6DOF"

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
    // Aerodynamics (SI units; set airDensity: 0 for pure vacuum)
    wingArea: 14,
    aspectRatio: 6.5,
    liftSlope: 5.2,
    zeroLiftDrag: 0.028,
    inducedDragFactor: 1.0,
    sideForceSlope: 1.4,
    stallAngle: 0.32, // ~18.3 deg
    airDensity: 1.225,
    aeroCenterOffset: [0, 0, -0.15] as [number, number, number],
    // Flight / 6DOF rate controller
    maxPitchRate: 2.2,
    maxRollRate: 3.2,
    maxYawRate: 1.6,
    rateP: 6.5,
    turnCoordGain: 0.45,
    controlAuthorityTorque: 1.0, // dynamic control surface authority scaling with dynamic pressure q
    baseControlTorque: 0.0, // optional baseline torque when q=0 if no off-axis RCS boosters exist
    throttleRate: 1.2,
    autoThrottleDecay: false,
    linearDamping6DOF: 0.0,
}

const getDriveRatio = (gearRatios: number[], gearIndex: number, finalDriveRatio: number) => (gearRatios[gearIndex] ?? gearRatios[0] ?? 0) * finalDriveRatio
const getMaxWheelAngVel = (engineMaxRPM: number, driveRatio: number) => driveRatio !== 0 ? (engineMaxRPM / driveRatio) * (2 * Math.PI / 60) : 0

export type WheelsInfoType = ReadonlyMap<string, React.RefObject<Readonly<WheelInfoType>>>;
export type PropellersInfoType = ReadonlyMap<string, React.RefObject<Readonly<PropellerInfoType>>>;
type MutableWheelsInfoType = Map<string, React.RefObject<Readonly<WheelInfoType>>>;
type MutablePropellersInfoType = Map<string, React.RefObject<PropellerInfoType>>;
export const VehicleContext = createContext<{
    body: React.RefObject<RapierRigidBody | null>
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
    const activeAirMode: DroneControlMode = flightControlConfig.controlMode ?? droneControlConfig.controlMode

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
     * Drone / Flight / 6DOF controller preset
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
    const airDragImpulse = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroForceBody = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroForceWorld = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroWorldPos = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroCtrlTorqueBody = useRef<THREE.Vector3>(new THREE.Vector3())
    const aeroCtrlTorqueWorld = useRef<THREE.Vector3>(new THREE.Vector3())
    const bodyLinVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const bodyAngVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldThrustDir = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldThrustPos = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldTorqueDir = useRef<THREE.Vector3>(new THREE.Vector3())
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
    const upAxis = useRef<THREE.Vector3>(new THREE.Vector3());
    const referenceGravity = useRef<THREE.Vector3>(new THREE.Vector3());
    const referenceGravityMag = useRef<number>(0);
    const referenceGravityDir = useRef<THREE.Vector3>(new THREE.Vector3());
    const gravityDir = useRef<THREE.Vector3>(new THREE.Vector3());
    const slerpRef = useRef(createSlerpVec3());

    /**
     * User controls setup
     */
    const movementState = useRef<VehicleInput>({
        // Car preset
        forward: false,
        backward: false,
        steerLeft: false,
        steerRight: false,
        brake: false,
        // Drone / Flight / 6DOF preset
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
        // Joystick preset
        joystickL: { x: 0, y: 0 },
        joystickR: { x: 0, y: 0 },
    })

    /**
     * Vehicle collider/model preset
     */
    const vehicleRef = useRef<RapierRigidBody>(null)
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
    }), [setGear, setMovement, setTarget]);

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
     * Propulsion / Drone / Flight / 6DOF control logics
     */
    const propellerPotential = useRef({
        sumLX: 0, sumLY: 0, sumLZ: 0,
        posLX: 0, negLX: 0,
        posLY: 0, negLY: 0,
        posLZ: 0, negLZ: 0,
        sumAX: 0, sumAY: 0, sumAZ: 0,
    })

    const computePropellerPotential = useCallback((propellers: PropellersInfoType) => {
        let sumLX = 0, sumLY = 0, sumLZ = 0
        let posLX = 0, negLX = 0
        let posLY = 0, negLY = 0
        let posLZ = 0, negLZ = 0
        let sumAX = 0, sumAY = 0, sumAZ = 0
        propellers.forEach(p => {
            const { lx, ly, lz, ax, ay, az } = p.current
            sumLX += lx
            sumLY += ly
            sumLZ += lz
            if (lx > 0) posLX += lx; else negLX -= lx
            if (ly > 0) posLY += ly; else negLY -= ly
            if (lz > 0) posLZ += lz; else negLZ -= lz
            sumAX += Math.abs(ax)
            sumAY += Math.abs(ay)
            sumAZ += Math.abs(az)
        })
        const pot = propellerPotential.current
        pot.sumLX = sumLX; pot.sumLY = sumLY; pot.sumLZ = sumLZ
        pot.posLX = posLX; pot.negLX = negLX
        pot.posLY = posLY; pot.negLY = negLY
        pot.posLZ = posLZ; pot.negLZ = negLZ
        pot.sumAX = sumAX; pot.sumAY = sumAY; pot.sumAZ = sumAZ
    }, [])

    const positionBasedDroneControl = useCallback((weight: number, sumWorldLY: number) => {
        posError.current.subVectors(targetPosition.current, vehiclePos.current);
        const vertPosErrorMag = posError.current.dot(upAxis.current);
        horizPosError.current.copy(posError.current).projectOnPlane(upAxis.current)

        const vertLinVelMag = vehicleLinVel.current.dot(upAxis.current);
        horizLinVel.current.copy(vehicleLinVel.current).projectOnPlane(upAxis.current)

        const vertControl = clamp(vertPosErrorMag * droneControlConfig.VERT_POS_P, -droneControlConfig.VERT_POS_D * droneControlConfig.maxVertSpeed, droneControlConfig.VERT_POS_D * droneControlConfig.maxVertSpeed);
        const vertForceMag = weight + vertControl - vertLinVelMag * droneControlConfig.VERT_POS_D;
        hoverThrottle.current = Math.max(0, vertForceMag / (sumWorldLY || 1))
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

    const velocityBasedDroneControl = useCallback((input: VehicleInput, body: RapierRigidBody, weight: number, sumWorldLY: number) => {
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
        hoverThrottle.current = Math.max(0, verticalForceMag / (sumWorldLY || 1));
        transDemandBody.current.set(0, 0, 0)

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

    /**
     * Flight Turn Controller ("FLIGHT" mode: Prop planes, jets, spaceplanes)
     * Body-frame rate controller (bank-to-turn + pitch + coordinated yaw) + aerodynamic lift/drag curve.
     */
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

        // Body-frame attitude inputs:
        // pitchIn > 0 => nose UP (-X body axis when +X=left, +Y=up, +Z=forward: right-hand rule around +X rotates +Y toward +Z => nose DOWN! Wait: let's verify Three.js right-hand rule!)
        // Check Three.js right-hand rule:
        // Basis: +X = left, +Y = up, +Z = forward: cross(+X, +Y) = (1,0,0) x (0,1,0) = (0,0,1) = +Z!
        // Right-hand curl around +X: fingers curl from +Y toward +Z (nose pitches DOWN).
        // Right-hand curl around +Y: fingers curl from +Z toward +X (nose yaws LEFT).
        // Right-hand curl around +Z: fingers curl from +X toward +Y (left wing goes UP => rolls RIGHT).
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

        // Banked turn coordination: when banked sideways around world up, add gentle coordinated yaw into the bank
        // Roll right => left wing up (+X dots +upAxis > 0) => nose turns right (-Y yaw)
        const bankSin = clamp(vehicleXAxis.current.dot(upAxis.current), -1, 1)
        const coordYawRate = speed > 2 && referenceGravityMag.current > 1e-4
            ? -(referenceGravityMag.current / Math.max(speed, 6)) * bankSin * flightControlConfig.turnCoordGain
            : 0

        const targetWx = -pitchUpIn * flightControlConfig.maxPitchRate
        const targetWy = yawLeftIn * flightControlConfig.maxYawRate + coordYawRate
        const targetWz = rollRightIn * flightControlConfig.maxRollRate

        const errWx = targetWx - bodyAngVel.current.x
        const errWy = targetWy - bodyAngVel.current.y
        const errWz = targetWz - bodyAngVel.current.z

        hoverThrottle.current = 0
        // Forward thrust demand along +Z (and optional VTOL lift if throttleUp + ascend)
        const vtolUp = (input.ascend ? 1 : 0) - (input.descend ? 1 : 0)
        transDemandBody.current.set(0, vtolUp, flightThrottle.current)

        const pI = body.principalInertia()
        // Normalized torque demand for booster/RCS mixer AND scaled physical torque for aerodynamic control surfaces
        torqueBody.current.set(
            errWx * flightControlConfig.rateP * pI.x,
            errWy * flightControlConfig.rateP * pI.y,
            errWz * flightControlConfig.rateP * pI.z,
        )

        // Aerodynamic lift, induced + parasitic drag, side-slip damping, and dynamic-pressure control surface authority
        const rho = Math.max(0, flightControlConfig.airDensity)
        if (rho > 0 && speed > 0.05 && !body.isSleeping()) {
            const q = 0.5 * rho * speedSq
            const S = flightControlConfig.wingArea
            const alpha = Math.atan2(-vy, Math.max(Math.abs(vz), 0.1)) * (vz >= -0.5 ? 1 : -1)
            const beta = Math.atan2(vx, Math.max(Math.abs(vz), 0.1))
            const stall = Math.max(0.05, flightControlConfig.stallAngle)

            // Smooth post-stall lift curve: linear up to stallAngle, smooth decay into flat-plate sin(2*alpha)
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

            // Wind axes in body space: drag opposes bodyLinVel; lift is perpendicular to bodyLinVel in the Y-Z plane
            const invSpd = 1 / speed
            const ux = vx * invSpd, uy = vy * invSpd, uz = vz * invSpd
            const dragMag = q * S * cd
            const liftMag = q * S * cl
            const sideMag = q * S * cy

            // Lift direction in Y-Z plane orthogonal to forward flow: (0, uz, -uy) normalized
            const yzLen = Math.hypot(uy, uz)
            const lyDir = yzLen > 1e-4 ? uz / yzLen : 1
            const lzDir = yzLen > 1e-4 ? -uy / yzLen : 0

            aeroForceBody.current.set(
                -ux * dragMag + sideMag,
                -uy * dragMag + lyDir * liftMag,
                -uz * dragMag + lzDir * liftMag,
            )
            // Clamp aerodynamic impulse for numerical passivity at extreme speeds / large dt
            const maxPassivityImpulse = body.mass() * Math.max(speed, 20) * 0.85
            aeroForceWorld.current.copy(aeroForceBody.current).applyQuaternion(vehicleQuat.current).multiplyScalar(dt)
            if (aeroForceWorld.current.length() > maxPassivityImpulse) {
                aeroForceWorld.current.setLength(maxPassivityImpulse)
            }

            const [acx, acy, acz] = flightControlConfig.aeroCenterOffset
            aeroWorldPos.current.set(acx, acy, acz).applyQuaternion(vehicleQuat.current).add(vehiclePos.current)
            body.applyImpulseAtPoint(aeroForceWorld.current, aeroWorldPos.current, false)

            // Aerodynamic control surfaces (aileron / elevator / rudder authority proportional to dynamic pressure, smoothly saturating)
            const qFactor = clamp(q / 180, 0, 2.5) * flightControlConfig.controlAuthorityTorque + flightControlConfig.baseControlTorque
            if (qFactor > 1e-5) {
                aeroCtrlTorqueBody.current.copy(torqueBody.current).multiplyScalar(qFactor * dt)
                aeroCtrlTorqueWorld.current.copy(aeroCtrlTorqueBody.current).applyQuaternion(vehicleQuat.current)
                body.applyTorqueImpulse(aeroCtrlTorqueWorld.current, false)
            }
        } else if (flightControlConfig.baseControlTorque > 1e-5 && !body.isSleeping()) {
            aeroCtrlTorqueBody.current.copy(torqueBody.current).multiplyScalar(flightControlConfig.baseControlTorque * dt)
            aeroCtrlTorqueWorld.current.copy(aeroCtrlTorqueBody.current).applyQuaternion(vehicleQuat.current)
            body.applyTorqueImpulse(aeroCtrlTorqueWorld.current, false)
        }
    }, [flightControlConfig, world])

    /**
     * 6DOF Spacecraft / RCS Pod Controller ("6DOF" mode)
     * Direct 3-axis translation demand (lx, ly, lz) + 3-axis body rate PD (ax, ay, az) with zero horizon lock.
     */
    const sixDofModeControl = useCallback((input: VehicleInput, body: RapierRigidBody) => {
        const dt = world.timestep
        // Forward/back translation: forward/backward or throttleUp/throttleDown or joystickL.y or explicit throttle
        const fwdIn = input.throttle !== undefined
            ? clamp(input.throttle, -1, 1)
            : clamp(
                (input.forward || input.throttleUp ? 1 : 0) -
                (input.backward || input.throttleDown ? 1 : 0) +
                (input.joystickL?.y ?? 0),
                -1,
                1,
            )
        // Lateral translation (+X = left, -X = right)
        const leftIn = clamp((input.strafeLeft ? 1 : 0) - (input.strafeRight ? 1 : 0), -1, 1)
        // Vertical body translation (+Y = dorsal up, -Y = ventral down)
        const upIn = clamp((input.ascend ? 1 : 0) - (input.descend ? 1 : 0), -1, 1)

        // Body attitude rates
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

        // Optional inertial brake (`brake: true`) damps linear velocity along available booster axes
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
            (targetWx - bodyAngVel.current.x) * flightControlConfig.rateP * pI.x,
            (targetWy - bodyAngVel.current.y) * flightControlConfig.rateP * pI.y,
            (targetWz - bodyAngVel.current.z) * flightControlConfig.rateP * pI.z,
        )

        if (flightControlConfig.baseControlTorque > 1e-5 && !body.isSleeping()) {
            aeroCtrlTorqueBody.current.copy(torqueBody.current).multiplyScalar(flightControlConfig.baseControlTorque * dt)
            aeroCtrlTorqueWorld.current.copy(aeroCtrlTorqueBody.current).applyQuaternion(vehicleQuat.current)
            body.applyTorqueImpulse(aeroCtrlTorqueWorld.current, false)
        }
        if (flightControlConfig.linearDamping6DOF > 1e-5 && !body.isSleeping()) {
            airDragImpulse.current.copy(vehicleLinVel.current).multiplyScalar(-flightControlConfig.linearDamping6DOF * dt)
            body.applyImpulse(airDragImpulse.current, false)
        }
    }, [flightControlConfig, world])

    /**
     * Compute raw un-clamped throttle demand for a single propeller/booster.
     */
    const computeRawThrusterMix = useCallback((propeller: Readonly<PropellerInfoType>, isFlightOr6Dof: boolean) => {
        const pot = propellerPotential.current
        const rotMix =
            (torqueBody.current.x * propeller.ax) / (pot.sumAX || 1) +
            (torqueBody.current.z * propeller.az) / (pot.sumAZ || 1) +
            (torqueBody.current.y * propeller.ay) / (pot.sumAY || 1)

        if (!isFlightOr6Dof) {
            return hoverThrottle.current + rotMix
        }

        // Directional translation projection: fire thrusters aligned with commanded body translation vector
        let transMix = 0
        const maxT = propeller.maxThrust || 1
        const dx = transDemandBody.current.x
        const dy = transDemandBody.current.y
        const dz = transDemandBody.current.z
        if (dx > 0 && propeller.lx > 0) transMix += dx * (propeller.lx / maxT)
        else if (dx < 0 && propeller.lx < 0) transMix += (-dx) * (-propeller.lx / maxT)
        if (dy > 0 && propeller.ly > 0) transMix += dy * (propeller.ly / maxT)
        else if (dy < 0 && propeller.ly < 0) transMix += (-dy) * (-propeller.ly / maxT)
        if (dz > 0 && propeller.lz > 0) transMix += dz * (propeller.lz / maxT)
        else if (dz < 0 && propeller.lz < 0) transMix += (-dz) * (-propeller.lz / maxT)

        return hoverThrottle.current + transMix + rotMix
    }, [])

    /**
     * Headroom-desaturated mixer + ambient/on/max regime resolver.
     * Fixes hoverThrottle===0 / 0g attitude starvation while preserving hover altitude in 1g drones.
     */
    const applyMixerImpulse = useCallback((propellers: MutablePropellersInfoType, body: RapierRigidBody, input: VehicleInput) => {
        const isFlightOr6Dof = activeAirMode === "FLIGHT" || activeAirMode === "6DOF"
        const boostActive = Boolean(input.boost)

        // Pass 1: compute raw throttle demands & headroom desaturation shift so attitude authority works at 0 hoverThrottle & 0g
        const buf = rawThrottleBuf.current
        buf.length = 0
        let maxRaw = -Infinity
        let minRaw = Infinity
        let idx = 0
        propellers.forEach((propeller) => {
            const raw = computeRawThrusterMix(propeller.current, isFlightOr6Dof)
            buf[idx++] = raw
            if (raw > maxRaw) maxRaw = raw
            if (raw < minRaw) minRaw = raw
        })

        // Headroom shift for symmetric multirotors: if maxRaw > 1 and we have bottom headroom, shift down;
        // if minRaw < 0 and hoverThrottle > 0, only shift when symmetric vertical rotors would lose differential torque.
        let headroomShift = 0
        if (!isFlightOr6Dof && propellers.size > 1) {
            if (maxRaw > 1 && minRaw > 0) {
                headroomShift = -Math.min(maxRaw - 1, minRaw)
            } else if (minRaw < 0 && maxRaw < 1 && hoverThrottle.current > 1e-3) {
                headroomShift = Math.min(-minRaw, 1 - maxRaw)
            }
        }

        // Wake up check: wake when any thruster has active command or changed throttle
        if (body.isSleeping()) {
            let shouldWake = false
            let i = 0
            for (const propeller of propellers.values()) {
                const info = propeller.current
                const boostCap = boostActive ? Math.max(1, info.boostMultiplier ?? 1) : 1
                const rawCmd = clamp(buf[i++] + headroomShift, 0, 1) * boostCap
                if (rawCmd > 1e-4 || Math.abs(rawCmd - info.throttle) > 1e-4) {
                    shouldWake = true
                    break
                }
            }
            // Also wake in FLIGHT/6DOF when attitude torque is commanded
            if (!shouldWake && isFlightOr6Dof && torqueBody.current.lengthSq() > 1e-5) {
                shouldWake = true
            }

            if (!shouldWake) return
            body.wakeUp()
        }

        let k = 0
        propellers.forEach((propeller) => {
            const info = propeller.current
            const idle = clamp(info.idleThrottle ?? 0, 0, 1)
            const boostMult = Math.max(1, info.boostMultiplier ?? 1)
            const baseThrottle = clamp(buf[k++] + headroomShift, 0, 1)
            const finalThrottle = boostActive && baseThrottle > 1e-3
                ? baseThrottle * boostMult
                : baseThrottle

            // Resolve clean 4-stage propulsion regime: off -> ambient (non-boosting visual idle) -> on -> max (boost)
            let regime: ThrusterRegime
            if (boostActive && finalThrottle > 1.001) {
                regime = "max"
            } else if (finalThrottle > Math.max(1e-3, idle * 0.25)) {
                regime = "on"
            } else if (idle > 1e-4 && info.enable !== false) {
                regime = "ambient"
            } else {
                regime = "off"
            }

            info.regime = regime
            info.finalThrottle = finalThrottle
            if (info.setThrottle) info.setThrottle(finalThrottle);

            // Store world-space telemetry so app/example VFX emitters can render flames/sparks/trails with zero engine bloat
            worldThrustDir.current.copy(info.thrustDir).applyQuaternion(vehicleQuat.current).normalize();
            worldThrustPos.current.copy(info.thrustPos).applyQuaternion(vehicleQuat.current).add(vehiclePos.current);
            worldTorqueDir.current.copy(info.torqueDir).applyQuaternion(vehicleQuat.current).normalize();
            info.worldThrustDir.copy(worldThrustDir.current)
            info.worldThrustPos.copy(worldThrustPos.current)
            info.worldTorqueDir.copy(worldTorqueDir.current)
            info.thrustImpulse.copy(worldThrustDir.current).multiplyScalar(info.maxThrust! * finalThrottle * world.timestep)
            info.torqueImpulse.copy(worldTorqueDir.current).multiplyScalar(info.maxThrust! * finalThrottle * world.timestep * info.torqueRatio!)

            // Ambient regime is strictly non-boosting (finalThrottle === 0 when uncommanded); only apply physics when non-zero
            if (finalThrottle > 0) {
                body.applyImpulseAtPoint(info.thrustImpulse, info.worldThrustPos, false);
                if (info.torqueRatio !== 0) {
                    body.applyTorqueImpulse(info.torqueImpulse, false);
                }
            }
        })
    }, [activeAirMode, computeRawThrusterMix, world])

    const applyAirDrag = useCallback((body: RapierRigidBody) => {
        if (droneControlConfig.airDragFactor <= 0 || body.isSleeping()) return
        airDragImpulse.current.copy(vehicleLinVel.current).multiplyScalar(-droneControlConfig.airDragFactor * world.timestep)
        body.applyImpulse(airDragImpulse.current, false)
    }, [droneControlConfig.airDragFactor, world])

    const ensurePropellersInitialized = useCallback((propellers: MutablePropellersInfoType, body: RapierRigidBody) => {
        // Ensure newly mounted propellers/boosters compute localPos/thrustDir before frame-1 mixer runs,
        // regardless of child vs parent useFrame registration order.
        propellers.forEach((p) => {
            const info = p.current
            if (info.thrustDir.lengthSq() === 0 && info.maxThrust && info.maxThrust > 0) {
                // Fallback only if child useFrame hasn't run yet on frame 1; ThrustPropeller overwrites on its own tick
                info.thrustDir.set(0, info.invertThrust ? -1 : 1, 0)
                info.torqueDir.set(0, info.invertTorque ? -1 : 1, 0)
                info.ly = info.thrustDir.y * info.maxThrust
                info.ay = info.torqueDir.y * info.maxThrust * (info.torqueRatio ?? 0)
            }
        })
        void body
    }, [])

    const applyDroneControl = useCallback((propellers: MutablePropellersInfoType, body: RapierRigidBody, input: VehicleInput) => {
        if (!body) return;

        ensurePropellersInitialized(propellers, body);
        computePropellerPotential(propellers);

        const sumWorldLY =
            propellerPotential.current.sumLX * vehicleXAxis.current.dot(upAxis.current) +
            propellerPotential.current.sumLY * vehicleYAxis.current.dot(upAxis.current) +
            propellerPotential.current.sumLZ * vehicleZAxis.current.dot(upAxis.current);
        const weight = body.mass() * referenceGravityMag.current

        switch (activeAirMode) {
            case "POSITION":
                positionBasedDroneControl(weight, sumWorldLY);
                applyMixerImpulse(propellers, body, input);
                applyAirDrag(body);
                break;
            case "VELOCITY":
                velocityBasedDroneControl(input, body, weight, sumWorldLY);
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
        }
    }, [
        activeAirMode,
        applyAirDrag,
        applyMixerImpulse,
        computePropellerPotential,
        ensurePropellersInitialized,
        flightModeControl,
        positionBasedDroneControl,
        sixDofModeControl,
        velocityBasedDroneControl,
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
                {children}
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
}
