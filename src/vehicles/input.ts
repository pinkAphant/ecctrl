/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import { clamp } from "three/src/math/MathUtils.js";
import type { VehicleInput } from "./types";

// One signed axis per command. Keyboard and stick input can reinforce or cancel.
export function inputAxis(positive: boolean | undefined, negative: boolean | undefined, stick = 0): number {
    return clamp((positive ? 1 : 0) - (negative ? 1 : 0) + stick, -1, 1);
}

export function resolveThrottleCommand(input: VehicleInput): number {
    return inputAxis(input.throttleUp || input.forward, input.throttleDown || input.backward, input.joystickL?.y);
}

// Keep initialization, partial updates, reset and wake detection on the same button set.
export const releasedButtons: Required<Omit<VehicleInput, "joystickL" | "joystickR">> = {
    forward: false, backward: false, steerLeft: false, steerRight: false,
    brake: false, boost: false, throttleUp: false, throttleDown: false,
    yawLeft: false, yawRight: false, pitchForward: false, pitchBackward: false,
    rollLeft: false, rollRight: false,
};

export const buttonKeys = Object.keys(releasedButtons) as (keyof typeof releasedButtons)[];

export function hasVehicleInput(input: VehicleInput): boolean {
    if (input.joystickL?.x || input.joystickL?.y || input.joystickR?.x || input.joystickR?.y) return true;
    for (const key of buttonKeys) {
        if (input[key]) return true;
    }
    return false;
}

export function hasCarWakeInput(input: VehicleInput): boolean {
    return Boolean(
        input.forward ||
        input.backward ||
        input.steerLeft ||
        input.steerRight ||
        Math.abs(input.joystickL?.x ?? 0) > 1e-4 ||
        Math.abs(input.joystickL?.y ?? 0) > 1e-4,
    );
}
