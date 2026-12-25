/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import React, { useRef, useCallback, useEffect, useLayoutEffect } from "react"
import { useButtonStore } from "./stores/useButtonStore";

// Default style for the virtual button wrapper
const defaultButtonWrapperStyle: React.CSSProperties = {
    userSelect: "none",
    MozUserSelect: "none",
    WebkitUserSelect: "none",
    msUserSelect: "none",
    touchAction: "none",
    overscrollBehavior: "none",
    position: 'fixed',
    zIndex: '10',
    height: '60px',
    width: '60px',
    background: "rgba(0, 0, 0, 0.1)",
    borderRadius: "50%",
}
// Default style for the virtual button cap
const defaultButtonCapStyle: React.CSSProperties = {
    width: "45px",
    height: "45px",
    background: "rgba(255, 255, 255, 0.8)",
    borderRadius: "50%",
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    transition: "transform 0.2s cubic-bezier(0.25, 1.5, 0.5, 1)",
    willChange: "transform",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    fontSize: '12px',
    fontWeight: 'bold',
    fontFamily: 'Arial, sans-serif',
    color: 'LightGray',
    userSelect: 'none',
    pointerEvents: "none",
}

const VirtualButton = ({
    id,
    label,
    mode = "hold",
    pressScale = 1.3,
    activeOpacity = 0.5,
    activeCapStyle,
    onDragDelta,
    onActiveChange,
    buttonWrapperStyle: wrapperStyleProp,
    buttonCapStyle: capStyleProp,
    style: inlineStyleProp,
    onContextMenu,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    props: _innerProps,
    ...rest
}: VirtualButtonProps) => {
    // Reference to the button cap element for style manipulation
    const capRef = useRef<HTMLDivElement>(null);
    const activePointerIdRef = useRef<number | null>(null);
    const lastDragPosRef = useRef<{ x: number; y: number } | null>(null);
    const toggledRef = useRef(false);
    // Zustand store for managing button states
    const setButtonActive = useButtonStore((state) => state.setButtonActive)

    // Styles for the button wrapper
    const buttonWrapperStyle: React.CSSProperties = {
        ...defaultButtonWrapperStyle,
        ...inlineStyleProp,
        ...wrapperStyleProp,
    }
    // Styles for the button cap
    const buttonCapStyle: React.CSSProperties = {
        ...defaultButtonCapStyle,
        ...capStyleProp,
    }

    const applyCapVisual = useCallback((active: boolean) => {
        if (!capRef.current) return;
        if (active) {
            capRef.current.style.transform = `translate(-50%, -50%) scale(${pressScale})`;
            capRef.current.style.opacity = String(activeOpacity);
            if (activeCapStyle) Object.assign(capRef.current.style, activeCapStyle);
        } else {
            const style = capRef.current.style;
            if (activeCapStyle) {
                for (const key of Object.keys(activeCapStyle)) {
                    (style as unknown as Record<string, string>)[key] = "";
                }
                Object.assign(style, defaultButtonCapStyle, capStyleProp);
            }
            style.transform = "translate(-50%, -50%) scale(1)";
            style.opacity = "1";
        }
    }, [pressScale, activeOpacity, activeCapStyle, capStyleProp]);

    // Preserve active cap visuals across parent re-renders while held or toggled
    useLayoutEffect(() => {
        const isActive = mode === "toggle" ? toggledRef.current : activePointerIdRef.current !== null;
        if (isActive) applyCapVisual(true);
    });

    /**
     * Function to handle button press, setting the button active state
     */
    const pressFunction = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();

        if (activePointerIdRef.current !== null) return;

        activePointerIdRef.current = e.pointerId;
        lastDragPosRef.current = { x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);

        if (mode === "toggle") {
            const next = !toggledRef.current;
            toggledRef.current = next;
            setButtonActive(id, next);
            applyCapVisual(next);
            onActiveChange?.(next);
            return;
        }

        setButtonActive(id, true);
        applyCapVisual(true);
        onActiveChange?.(true);
    }, [setButtonActive, id, onActiveChange, mode, applyCapVisual])

    /**
     * Drag-through: streams pointer deltas while the button is held
     */
    const moveFunction = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== e.pointerId || !lastDragPosRef.current) return;
        const dx = e.clientX - lastDragPosRef.current.x;
        const dy = e.clientY - lastDragPosRef.current.y;
        lastDragPosRef.current.x = e.clientX;
        lastDragPosRef.current.y = e.clientY;
        if (dx !== 0 || dy !== 0) onDragDelta?.(dx, dy, e);
    }, [onDragDelta]);

    /**
     * Function to reset the button state for the active pointer
     */
    const resetFunction = useCallback((pointerId: number) => {
        if (activePointerIdRef.current !== pointerId) return;

        activePointerIdRef.current = null;
        lastDragPosRef.current = null;
        if (mode === "toggle") return;
        setButtonActive(id, false);
        applyCapVisual(false);
        onActiveChange?.(false);
    }, [setButtonActive, id, onActiveChange, mode, applyCapVisual]);

    const applyCapVisualRef = useRef(applyCapVisual);
    useEffect(() => {
        applyCapVisualRef.current = applyCapVisual;
    }, [applyCapVisual]);

    // Reset only this button when it unmounts or its id changes
    useEffect(() => () => {
        activePointerIdRef.current = null;
        lastDragPosRef.current = null;
        toggledRef.current = false;
        setButtonActive(id, false);
        applyCapVisualRef.current(false);
    }, [setButtonActive, id]);

    return (
        <div
            {...rest}
            id={`ecctrl-virtual-button-${id}`}
            style={buttonWrapperStyle}
            onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu?.(e);
            }}
            onPointerDown={(e) => {
                pressFunction(e);
                onPointerDown?.(e);
            }}
            onPointerMove={
                onDragDelta || onPointerMove
                    ? (e) => {
                          if (onDragDelta) moveFunction(e);
                          onPointerMove?.(e);
                      }
                    : undefined
            }
            onPointerUp={(e) => {
                resetFunction(e.pointerId);
                onPointerUp?.(e);
            }}
            onPointerCancel={(e) => {
                resetFunction(e.pointerId);
                onPointerCancel?.(e);
            }}
            onLostPointerCapture={(e) => {
                resetFunction(e.pointerId);
                onLostPointerCapture?.(e);
            }}
        >
            <div id={`virtual-button-cap-${id}`} style={buttonCapStyle} ref={capRef}>
                {label}
            </div>
        </div>
    )
}

export default React.memo(VirtualButton)
export interface VirtualButtonProps extends React.HTMLAttributes<HTMLDivElement> {
    id: string;
    label?: React.ReactNode;
    mode?: "hold" | "toggle";
    pressScale?: number;
    activeOpacity?: number;
    activeCapStyle?: React.CSSProperties;
    /** Simultaneous drag-through callback: streams (dx, dy) pointer deltas while button is held. */
    onDragDelta?: (dx: number, dy: number, e: React.PointerEvent<HTMLDivElement>) => void;
    onActiveChange?: (active: boolean) => void;
    buttonWrapperStyle?: React.CSSProperties;
    buttonCapStyle?: React.CSSProperties;
    props?: React.HTMLAttributes<HTMLDivElement>;
}
