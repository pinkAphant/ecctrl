/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import React, { useRef, useCallback, useEffect, useLayoutEffect } from "react"
import { useJoystickStore } from "./stores/useJoystickStore";

// Default styles for the joystick wrapper (interactive area)
const defaultJoystickWrapperStyle: React.CSSProperties = {
    userSelect: "none",
    MozUserSelect: "none",
    WebkitUserSelect: "none",
    msUserSelect: "none",
    touchAction: "none",
    overscrollBehavior: "none",
    position: 'fixed',
    zIndex: '10',
    height: '200px',
    width: '200px',
    borderRadius: "50%",
}
// Default styles for the joystick base and knob
const defaultJoystickBaseStyle: React.CSSProperties = {
    width: "100px",
    height: "100px",
    background: "rgba(0, 0, 0, 0.1)",
    border: "2px solid white",
    borderRadius: "50%",
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    touchAction: "none",
}
// Default styles for the joystick knob
const defaultJoystickKnobStyle: React.CSSProperties = {
    width: "70px",
    height: "70px",
    background: "rgba(255, 255, 255, 0.8)",
    borderRadius: "50%",
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    transition: "transform 0.2s cubic-bezier(0.25, 1.5, 0.5, 1)",
    willChange: "transform",
    pointerEvents: "none",
}

const Joystick = ({
    id,
    joystickMaxRadius = 50,
    joystickWrapperStyle: wrapperStyleProp,
    joystickBaseStyle: baseStyleProp,
    joystickKnobStyle: knobStyleProp,
    floating = false,
    axis = "both",
    sprintLockRatio,
    onSprintLockChange,
    onMove,
    style: inlineStyleProp,
    props: _innerProps,
    ...rest
}: JoystickProps) => {
    // Refs for the joystick base and knob elements
    const baseRef = useRef<HTMLDivElement>(null);
    const knobRef = useRef<HTMLDivElement>(null);
    const activePointerIdRef = useRef<number | null>(null);
    const centerRef = useRef<{ x: number; y: number } | null>(null);
    const knobOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
    const floatingBasePosRef = useRef<{ left: string; top: string } | null>(null);
    const releaseTransitionRef = useRef("");
    const sprintLockedRef = useRef(false);

    // Zustand store hooks for joystick state management
    const setJoystick = useJoystickStore((state) => state.setJoystick)
    const resetJoystick = useJoystickStore((state) => state.resetJoystick)

    // Styles for the joystick wrapper
    const joystickWrapperStyle: React.CSSProperties = {
        ...defaultJoystickWrapperStyle,
        ...inlineStyleProp,
        ...wrapperStyleProp,
    }
    // Style for the joystick base
    const joystickBaseStyle: React.CSSProperties = {
        ...defaultJoystickBaseStyle,
        ...baseStyleProp,
    }
    // Style for the joystick knob
    const joystickKnobStyle: React.CSSProperties = {
        ...defaultJoystickKnobStyle,
        ...knobStyleProp,
    }

    const updateSprintLock = useCallback((locked: boolean) => {
        if (sprintLockedRef.current === locked) return;
        sprintLockedRef.current = locked;
        onSprintLockChange?.(locked);
    }, [onSprintLockChange]);

    /**
     * Function to handle joystick movement
     */
    const moveFunction = useCallback((x: number, y: number) => {
        // Check if refs are available
        if (!knobRef.current || !centerRef.current) return;

        // Calculate the difference from the center
        let dx = axis === "y" ? 0 : x - centerRef.current.x;
        let dy = axis === "x" ? 0 : y - centerRef.current.y;
        const rawDistance = Math.hypot(dx, dy);
        const holdRatio = sprintLockRatio !== undefined ? Math.min(sprintLockRatio, 0.65) : undefined;
        const locked =
            sprintLockRatio !== undefined &&
            dy < 0 &&
            rawDistance >= joystickMaxRadius * (sprintLockedRef.current ? holdRatio! : sprintLockRatio);
        updateSprintLock(locked);

        // If the distance exceeds the maximum radius, scale down the movement
        if (rawDistance > joystickMaxRadius) {
            dx *= joystickMaxRadius / rawDistance;
            dy *= joystickMaxRadius / rawDistance;
        }

        // Update the knob position
        knobOffsetRef.current.dx = dx;
        knobOffsetRef.current.dy = dy;
        knobRef.current.style.transition = "none";
        knobRef.current.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        // Update the joystick state in the store
        const nx = dx / joystickMaxRadius;
        const ny = -dy / joystickMaxRadius;
        setJoystick(nx, ny, id);
        onMove?.(nx, ny, locked);
    }, [setJoystick, id, joystickMaxRadius, axis, sprintLockRatio, updateSprintLock, onMove]);

    // Preserve active knob drag transform/transition and floating base coordinates across parent re-renders while held
    useLayoutEffect(() => {
        if (activePointerIdRef.current === null) return;
        if (knobRef.current) {
            const { dx, dy } = knobOffsetRef.current;
            knobRef.current.style.transition = "none";
            knobRef.current.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        }
        if (floating && baseRef.current && floatingBasePosRef.current) {
            baseRef.current.style.left = floatingBasePosRef.current.left;
            baseRef.current.style.top = floatingBasePosRef.current.top;
        }
    });

    /**
     * Function to reset the joystick state
     */
    const resetFunction = useCallback((pointerId: number) => {
        if (activePointerIdRef.current !== pointerId) return;

        activePointerIdRef.current = null;
        centerRef.current = null;
        knobOffsetRef.current.dx = 0;
        knobOffsetRef.current.dy = 0;
        floatingBasePosRef.current = null;
        if (knobRef.current) {
            knobRef.current.style.transition = releaseTransitionRef.current;
            knobRef.current.style.transform = 'translate(-50%, -50%)';
        }
        if (floating && baseRef.current) {
            baseRef.current.style.left = String(joystickBaseStyle.left ?? "50%");
            baseRef.current.style.top = String(joystickBaseStyle.top ?? "50%");
        }
        updateSprintLock(false);
        resetJoystick(id);
        onMove?.(0, 0, false);
    }, [resetJoystick, id, floating, joystickBaseStyle.left, joystickBaseStyle.top, updateSprintLock, onMove])

    // Reset joystick when this component unmounts
    useEffect(() => () => {
        resetJoystick(id);
        updateSprintLock(false);
    }, [resetJoystick, id, updateSprintLock]);

    const suffix = id ? `-${id}` : "";

    return (
        <div
            {...rest}
            id={`ecctrl-joystick${suffix}`}
            style={joystickWrapperStyle}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();

                if (activePointerIdRef.current !== null) return;

                const base = baseRef.current;
                const knob = knobRef.current;
                if (!base || !knob) return;

                if (floating) {
                    const wrapperRect = e.currentTarget.getBoundingClientRect();
                    const left = `${e.clientX - wrapperRect.left}px`;
                    const top = `${e.clientY - wrapperRect.top}px`;
                    floatingBasePosRef.current = { left, top };
                    base.style.left = left;
                    base.style.top = top;
                    centerRef.current = { x: e.clientX, y: e.clientY };
                } else {
                    const rect = base.getBoundingClientRect();
                    centerRef.current = {
                        x: rect.left + rect.width / 2,
                        y: rect.top + rect.height / 2,
                    };
                }

                activePointerIdRef.current = e.pointerId;
                releaseTransitionRef.current =
                    joystickKnobStyle.transition !== undefined
                        ? String(joystickKnobStyle.transition)
                        : knob.style.transition;
                knob.style.transition = "none";
                e.currentTarget.setPointerCapture(e.pointerId);
                moveFunction(e.clientX, e.clientY)
            }}
            onPointerMove={(e) => {
                if (activePointerIdRef.current === e.pointerId) {
                    moveFunction(e.clientX, e.clientY)
                }
            }}
            onPointerUp={(e) => resetFunction(e.pointerId)}
            onPointerCancel={(e) => resetFunction(e.pointerId)}
            onLostPointerCapture={(e) => resetFunction(e.pointerId)}
        >
            <div id={`joystick-base${suffix}`} style={joystickBaseStyle} ref={baseRef} >
                <div id={`joystick-knob${suffix}`} style={joystickKnobStyle} ref={knobRef} />
            </div>
        </div>
    )
}

export default React.memo(Joystick)
export interface JoystickProps extends React.HTMLAttributes<HTMLDivElement> {
    id?: string;
    joystickMaxRadius?: number;
    joystickWrapperStyle?: React.CSSProperties;
    joystickBaseStyle?: React.CSSProperties;
    joystickKnobStyle?: React.CSSProperties;
    floating?: boolean;
    axis?: "both" | "x" | "y";
    sprintLockRatio?: number;
    onSprintLockChange?: (locked: boolean) => void;
    onMove?: (x: number, y: number, sprintLocked: boolean) => void;
    props?: React.HTMLAttributes<HTMLDivElement>;
}
