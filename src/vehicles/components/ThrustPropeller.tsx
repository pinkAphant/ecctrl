/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import * as THREE from "three"
import * as COLOR from "../../shared/constants/Color";
import React, { useCallback, useContext, useEffect, useMemo, useRef, forwardRef, type ReactNode, useImperativeHandle } from "react"
import { VehicleContext } from "../EcctrlVehicle"
import { type RapierRigidBody, useRapier } from "@react-three/rapier"
import { useFrame, type ThreeElements } from "@react-three/fiber"
import { clamp, generateUUID, lerp } from "three/src/math/MathUtils.js"
import type { ForwardRefComponent } from "../../shared/types"

export type ThrusterKind = "propeller" | "booster"
export type ThrusterRegime = "off" | "ambient" | "on" | "max"

export interface ThrusterTelemetry {
    readonly id: string
    readonly name: string
    readonly kind: ThrusterKind
    readonly regime: ThrusterRegime
    readonly throttle: number
    readonly finalThrottle: number
    readonly idleThrottle: number
    readonly boostMultiplier: number
    readonly maxThrust: number
    readonly thrustPos: THREE.Vector3
    readonly thrustDir: THREE.Vector3
    readonly worldThrustPos: THREE.Vector3
    readonly worldThrustDir: THREE.Vector3
    readonly thrustImpulse: THREE.Vector3
    readonly torqueImpulse: THREE.Vector3
}

const ThrustPropeller: ForwardRefComponent<ThrustPropellerProps, THREE.Group> = /* @__PURE__ */ forwardRef<
    THREE.Group,
    ThrustPropellerProps
>(({
    children,
    debug = false,
    enable = true,
    name = "",
    kind = "propeller",

    // Base setups
    maxThrust = 500,
    torqueRatio: torqueRatioProp,
    invertThrust = false,
    invertTorque = false,
    idleThrottle = 0,
    boostMultiplier = 1,

    // Propeller model setups
    showPropellerModel = true,
    propellerModelUpdate: propellerModelUpdateProp,
    propellerModelMaxSpin = 50,
    propellerModelLerpSpinRate = 10,

    // Generic imperative telemetry emitter hook (zero visual opinions)
    onTelemetry,

    // Debugger setups
    debuggerScale = 1,
    debuggerArrowScale = 35,

    // Other group props from parent
    ...props
}, ref) => {
    const torqueRatio = torqueRatioProp ?? (kind === "booster" ? 0 : 0.6)
    const propellerModelUpdate = propellerModelUpdateProp ?? (kind !== "booster")

    /**
     * Rapier preset
     */
    const { world } = useRapier();

    /**
     * Retrieve context object from ecctrl vehicle
     */
    const vehicleValue = useContext(VehicleContext)
    const vehiclePos = useRef<THREE.Vector3>(new THREE.Vector3())
    const vehicleQuat = useRef<THREE.Quaternion>(new THREE.Quaternion())
    const vehicleInvertQuat = useRef<THREE.Quaternion>(new THREE.Quaternion())
    const vehicleLinVel = useRef<THREE.Vector3>(new THREE.Vector3())
    const vehicleAngVel = useRef<THREE.Vector3>(new THREE.Vector3())

    /**
     * Control preset
     */
    const localPos = useRef<THREE.Vector3>(new THREE.Vector3())
    const localQuat = useRef<THREE.Quaternion>(new THREE.Quaternion())
    const worldPos = useRef<THREE.Vector3>(new THREE.Vector3())
    const worldQuat = useRef<THREE.Quaternion>(new THREE.Quaternion())
    const thrustDir = useRef<THREE.Vector3>(new THREE.Vector3())
    const thrustForce = useRef<THREE.Vector3>(new THREE.Vector3())
    const leverageTorque = useRef<THREE.Vector3>(new THREE.Vector3())
    const reactionTorque = useRef<THREE.Vector3>(new THREE.Vector3())
    const reactionTorqueDir = useRef<THREE.Vector3>(new THREE.Vector3())
    const torqueInfluence = useRef<THREE.Vector3>(new THREE.Vector3())
    const throttle = useRef<number>(0)
    const onTelemetryRef = useRef(onTelemetry)
    onTelemetryRef.current = onTelemetry
    const maxCapRef = useRef(Math.max(1, boostMultiplier))
    maxCapRef.current = Math.max(1, boostMultiplier)
    const setThrottle = useCallback((value: number) => {
        throttle.current = clamp(value, 0, maxCapRef.current)
    }, [])

    /**
     * Refs and handles
     */
    const thrustPropellerRef = useRef<THREE.Group>(null)
    useImperativeHandle(ref, () => thrustPropellerRef.current!, []);

    /**
     * Propeller model preset
     */
    const modelRef = useRef<THREE.Group>(null)
    const modelSpinVel = useRef<number>(0)

    /**
     * Register propeller information
     */
    const propellerId = useMemo(() => String(props.id ?? generateUUID()), [props.id]);
    const propellerInfo = useRef<PropellerInfoType>({
        // propeller base info
        id: propellerId,
        name,
        enable,
        debug,
        kind,

        // Base setups
        maxThrust,
        torqueRatio,
        debuggerScale,
        invertThrust,
        invertTorque,
        idleThrottle,
        boostMultiplier,

        // Updated values
        thrustPos: new THREE.Vector3(),
        thrustDir: new THREE.Vector3(),
        thrustPot: new THREE.Vector3(),
        torqueDir: new THREE.Vector3(),
        torquePot: new THREE.Vector3(),
        worldThrustPos: new THREE.Vector3(),
        worldThrustDir: new THREE.Vector3(),
        worldTorqueDir: new THREE.Vector3(),
        thrustImpulse: new THREE.Vector3(),
        torqueImpulse: new THREE.Vector3(),
        finalThrottle: 0,
        throttle: throttle.current,
        regime: idleThrottle > 1e-4 ? "ambient" : "off",
        setThrottle,

        // Max potential impulse
        lx: 0,
        ly: 0,
        lz: 0,
        ax: 0,
        ay: 0,
        az: 0,
    })
    propellerInfo.current.name = name
    propellerInfo.current.enable = enable
    propellerInfo.current.debug = debug
    propellerInfo.current.kind = kind
    propellerInfo.current.maxThrust = maxThrust
    propellerInfo.current.torqueRatio = torqueRatio
    propellerInfo.current.debuggerScale = debuggerScale
    propellerInfo.current.invertThrust = invertThrust
    propellerInfo.current.invertTorque = invertTorque
    propellerInfo.current.idleThrottle = idleThrottle
    propellerInfo.current.boostMultiplier = boostMultiplier

    useEffect(() => {
        vehicleValue?.regPropeller(propellerInfo)
        return () => vehicleValue?.unregPropeller(propellerId)
    }, [vehicleValue, propellerId])

    /**
     * Debug indicators preset
     */
    const xAxisPointRef = useRef<THREE.Mesh>(null)
    const yAxisPointRef = useRef<THREE.Mesh>(null)
    const zAxisPointRef = useRef<THREE.Mesh>(null)
    const currThrustArrowRef = useRef<THREE.ArrowHelper>(null)
    const currTorqueArrowRef = useRef<THREE.ArrowHelper>(null)

    const debugAssets = useMemo(() => {
        if (!debug) return null;

        return {
            thrustRingGeo: new THREE.RingGeometry(debuggerScale * 0.5, debuggerScale * 0.55, 12, 1, 0, -Math.PI * 1),
            thrustRingMat: new THREE.MeshBasicMaterial({ color: COLOR.EC_AZURE, side: THREE.DoubleSide }),
            thrustPointerGeo: new THREE.ConeGeometry(debuggerScale * 0.06, debuggerScale * 0.5, 8, 1, true),
            thrustIndicatorMat: new THREE.MeshBasicMaterial({ color: COLOR.EC_MED_PURPLE, side: THREE.DoubleSide, transparent: true, opacity: 0.3 }),

            axisPointGeo: new THREE.OctahedronGeometry(debuggerScale * 0.05, 3),
            xAxisPointMat: new THREE.MeshBasicMaterial({ color: COLOR.EC_GREEN, transparent: true, opacity: 1 }),
            yAxisPointMat: new THREE.MeshBasicMaterial({ color: COLOR.EC_BLUE, transparent: true, opacity: 1 }),
            zAxisPointMat: new THREE.MeshBasicMaterial({ color: COLOR.EC_RED, transparent: true, opacity: 1 }),
        };
    }, [debug, debuggerScale]);

    useEffect(() => {
        return () => {
            if (!debugAssets) return;
            for (const key in debugAssets) {
                const item = debugAssets[key as keyof typeof debugAssets];
                if ("dispose" in item && typeof item.dispose === "function") {
                    item.dispose();
                }
            }
        };
    }, [debugAssets]);

    /**
     * Update vehicle info function
     */
    const updateVehicleInfo = useCallback((body: RapierRigidBody) => {
        vehiclePos.current.copy(body.translation());
        vehicleQuat.current.copy(body.rotation())
        vehicleLinVel.current.copy(body.linvel())
        vehicleAngVel.current.copy(body.angvel())
    }, [])

    /**
     * Update propeller info function
     */
    const updatePropellerInfo = useCallback(() => {
        if (!thrustPropellerRef.current) return

        thrustPropellerRef.current.updateWorldMatrix(true, false);
        thrustPropellerRef.current.getWorldPosition(worldPos.current);
        thrustPropellerRef.current.getWorldQuaternion(worldQuat.current);
        vehicleInvertQuat.current.copy(vehicleQuat.current).invert()

        localPos.current.subVectors(worldPos.current, vehiclePos.current).applyQuaternion(vehicleInvertQuat.current);
        localQuat.current.multiplyQuaternions(vehicleInvertQuat.current, worldQuat.current);

        thrustDir.current.set(0, invertThrust ? -1 : 1, 0).applyQuaternion(localQuat.current);
        thrustForce.current.copy(thrustDir.current).multiplyScalar(maxThrust);

        // Compute leverage torque around actual rigid-body Center of Mass (body.localCom())
        const com = vehicleValue?.body.current?.localCom()
        if (com) {
            leverageTorque.current.set(
                localPos.current.x - com.x,
                localPos.current.y - com.y,
                localPos.current.z - com.z,
            ).cross(thrustForce.current);
        } else {
            leverageTorque.current.crossVectors(localPos.current, thrustForce.current);
        }
        reactionTorqueDir.current.set(0, invertTorque ? -1 : 1, 0).applyQuaternion(localQuat.current);
        reactionTorque.current.copy(reactionTorqueDir.current).multiplyScalar(maxThrust * torqueRatio)
        torqueInfluence.current.copy(leverageTorque.current).add(reactionTorque.current);

        propellerInfo.current.lx = thrustForce.current.x;
        propellerInfo.current.ly = thrustForce.current.y;
        propellerInfo.current.lz = thrustForce.current.z;
        propellerInfo.current.ax = torqueInfluence.current.x;
        propellerInfo.current.ay = torqueInfluence.current.y;
        propellerInfo.current.az = torqueInfluence.current.z;

        propellerInfo.current.thrustPos = localPos.current
        propellerInfo.current.thrustDir = thrustDir.current
        propellerInfo.current.thrustPot = thrustForce.current
        propellerInfo.current.torqueDir = reactionTorqueDir.current
        propellerInfo.current.torquePot = torqueInfluence.current
        propellerInfo.current.throttle = throttle.current
    }, [invertThrust, invertTorque, maxThrust, torqueRatio, vehicleValue])

    /**
     * Update propeller model function
     */
    const updatePropellerModel = useCallback((frameRateCorrection: number) => {
        if (!modelRef.current) return
        const effSpinThrottle = Math.max(idleThrottle, throttle.current)
        const targetVel = effSpinThrottle * propellerModelMaxSpin * (invertTorque ? -1 : 1);
        modelSpinVel.current = lerp(modelSpinVel.current, targetVel, 1 - Math.exp(-propellerModelLerpSpinRate * world.timestep))
        modelRef.current.rotateY(modelSpinVel.current * frameRateCorrection)
    }, [idleThrottle, propellerModelMaxSpin, propellerModelLerpSpinRate, invertTorque, world])

    /**
     * Update debug indicators
     */
    const updateDebugger = useCallback(() => {
        if (currThrustArrowRef.current) currThrustArrowRef.current.setLength(throttle.current * debuggerArrowScale)
        if (currTorqueArrowRef.current) currTorqueArrowRef.current.setLength(throttle.current * debuggerArrowScale * torqueRatio)
    }, [debuggerArrowScale, torqueRatio])

    useFrame((_, delta) => {
        if (!vehicleValue || !enable) return
        const vehicleBody = vehicleValue.body.current
        if (!vehicleBody) return

        const frameRateCorrection = 60 * world.timestep

        updateVehicleInfo(vehicleBody)
        updatePropellerInfo()

        if (propellerModelUpdate) updatePropellerModel(frameRateCorrection)
        updateDebugger()

        if (onTelemetryRef.current) {
            const p = propellerInfo.current
            onTelemetryRef.current(
                {
                    id: p.id,
                    name: p.name ?? "",
                    kind: p.kind ?? "propeller",
                    regime: p.regime,
                    throttle: p.throttle,
                    finalThrottle: p.finalThrottle,
                    idleThrottle: p.idleThrottle ?? 0,
                    boostMultiplier: p.boostMultiplier ?? 1,
                    maxThrust: p.maxThrust ?? 0,
                    thrustPos: p.thrustPos,
                    thrustDir: p.thrustDir,
                    worldThrustPos: p.worldThrustPos,
                    worldThrustDir: p.worldThrustDir,
                    thrustImpulse: p.thrustImpulse,
                    torqueImpulse: p.torqueImpulse,
                },
                delta,
            )
        }
    })

    return (
        <>
            <group ref={thrustPropellerRef} {...props}>
                {showPropellerModel && (
                    <group ref={modelRef}>
                        {children}
                    </group>
                )}

                {/* Debug indicators */}
                {debug && debugAssets &&
                    <group>
                        {/* Thrust direction indicator */}
                        <group>
                            <mesh rotation-x={invertThrust ? Math.PI : 0} position={[0, debuggerScale * 0.25 * (invertThrust ? -1 : 1), 0]} geometry={debugAssets.thrustPointerGeo} material={debugAssets.thrustIndicatorMat} />
                        </group>
                        {/* Torque direction indicator */}
                        <group>
                            <mesh rotation-x={Math.PI / 2} position={[debuggerScale * 0.53 * (invertTorque ? 1 : -1), 0, debuggerScale * 0.25]} geometry={debugAssets.thrustPointerGeo} material={debugAssets.thrustRingMat} />
                            <mesh rotation-x={Math.PI / 2} geometry={debugAssets.thrustRingGeo} material={debugAssets.thrustRingMat} />
                        </group>
                        {/* Axis pointers indicator */}
                        <group>
                            <mesh ref={xAxisPointRef} position={[debuggerScale, 0, 0]} geometry={debugAssets.axisPointGeo} material={debugAssets.xAxisPointMat} />
                            <mesh ref={yAxisPointRef} position={[0, debuggerScale, 0]} geometry={debugAssets.axisPointGeo} material={debugAssets.yAxisPointMat} />
                            <mesh ref={zAxisPointRef} position={[0, 0, debuggerScale]} geometry={debugAssets.axisPointGeo} material={debugAssets.zAxisPointMat} />
                        </group>
                        {/* Arrow debugger */}
                        <group>
                            {/* Current thrust arrow debugger */}
                            <arrowHelper ref={currThrustArrowRef} args={[new THREE.Vector3(0, invertThrust ? -1 : 1, 0), undefined, 0, COLOR.EC_BLUE]} />
                            {/* Current torque arrow debugger */}
                            <arrowHelper ref={currTorqueArrowRef} args={[new THREE.Vector3(0, invertTorque ? -1 : 1, 0), undefined, 0, COLOR.EC_RED]} />
                        </group>
                    </group>
                }
            </group>
        </>
    );
})

const MemoThrustPropeller = React.memo(ThrustPropeller)

export const ThrustBooster: ForwardRefComponent<ThrustPropellerProps, THREE.Group> = /* @__PURE__ */ forwardRef<
    THREE.Group,
    ThrustPropellerProps
>(({
    kind = "booster",
    torqueRatio = 0,
    propellerModelUpdate = false,
    idleThrottle = 0.04,
    boostMultiplier = 1.5,
    ...props
}, ref) => (
    <MemoThrustPropeller
        ref={ref}
        kind={kind}
        torqueRatio={torqueRatio}
        propellerModelUpdate={propellerModelUpdate}
        idleThrottle={idleThrottle}
        boostMultiplier={boostMultiplier}
        {...props}
    />
))

export const MemoThrustBooster = React.memo(ThrustBooster)
export const PropulsionMotor = MemoThrustBooster

export default MemoThrustPropeller

export interface PropellerInfoType extends Omit<ThrustPropellerProps, 'id' | 'onTelemetry'> {
    id: string

    // Local potential values in vehicle space.
    thrustPos: THREE.Vector3
    thrustDir: THREE.Vector3
    thrustPot: THREE.Vector3
    torqueDir: THREE.Vector3
    torquePot: THREE.Vector3

    // Actual mixer output in world space.
    worldThrustPos: THREE.Vector3
    worldThrustDir: THREE.Vector3
    worldTorqueDir: THREE.Vector3
    thrustImpulse: THREE.Vector3
    torqueImpulse: THREE.Vector3
    finalThrottle: number
    throttle: number
    regime: ThrusterRegime
    setThrottle?: (value: number) => void

    // Max potential impulse
    lx: number,
    ly: number,
    lz: number,
    ax: number,
    ay: number,
    az: number,
}

export type ThrustPropellerProps = ThreeElements['group'] & {
    children?: ReactNode
    debug?: boolean
    enable?: boolean
    name?: string
    kind?: ThrusterKind

    // Base setups
    maxThrust?: number,
    torqueRatio?: number,
    invertThrust?: boolean,
    invertTorque?: boolean,
    idleThrottle?: number,
    boostMultiplier?: number,

    // Propeller model setups
    showPropellerModel?: boolean
    propellerModelUpdate?: boolean,
    propellerModelMaxSpin?: number
    propellerModelLerpSpinRate?: number

    // Imperative telemetry callback for user-space VFX / audio
    onTelemetry?: (telemetry: ThrusterTelemetry, delta: number) => void

    // Debugger setups
    debuggerScale?: number,
    debuggerArrowScale?: number,
}
