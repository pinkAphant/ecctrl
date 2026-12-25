/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";

export interface JoystickState {
  active: boolean;
  x: number;
  y: number;
}

export interface JoystickStoreState {
  joysticks: Record<string, JoystickState>;
  setJoystick: (x: number, y: number, id?: string) => void;
  resetJoystick: (id?: string) => void;
}

const DEFAULT_ID = "default";
const EMPTY: JoystickState = { active: false, x: 0, y: 0 };
export const useJoystickStore = /* @__PURE__ */ create(
  /* @__PURE__ */ subscribeWithSelector<JoystickStoreState>((set) => ({
    joysticks: { [DEFAULT_ID]: { ...EMPTY } },
    setJoystick: (x: number, y: number, id?: string) =>
      set((state) => {
        const key = id ?? DEFAULT_ID;
        const nx = x === 0 ? 0 : x;
        const ny = y === 0 ? 0 : y;
        const active = !(nx === 0 && ny === 0);
        const prev = state.joysticks[key];
        if (prev && prev.active === active && Object.is(prev.x, nx) && Object.is(prev.y, ny)) {
          return state;
        }
        return {
          joysticks: { ...state.joysticks, [key]: { active, x: nx, y: ny } },
        };
      }),
    resetJoystick: (id?: string) =>
      set((state) => {
        const key = id ?? DEFAULT_ID;
        const prev = state.joysticks[key];
        if (prev && !prev.active && prev.x === 0 && prev.y === 0) {
          return state;
        }
        return {
          joysticks: { ...state.joysticks, [key]: { ...EMPTY } },
        };
      }),
  }))
);
