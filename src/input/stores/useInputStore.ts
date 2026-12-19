/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import { create } from "zustand"
import { subscribeWithSelector } from "zustand/middleware"
import type { InputModality, XboxInputToken } from "../gamepad"

export type TouchVehicleControlMode = "split" | "stick" | "slider"

export interface ActionBinding {
  readonly kbm: string
  readonly xbox: XboxInputToken
}

export interface InputTuning {
  readonly deadzone: number
  readonly deadzoneExponent: number
  readonly lookSensitivity: number
  readonly invertY: boolean
  readonly touchVehicleMode: TouchVehicleControlMode
}

export const DEFAULT_INPUT_TUNING: InputTuning = {
  deadzone: 0.12,
  deadzoneExponent: 1.3,
  lookSensitivity: 1,
  invertY: false,
  touchVehicleMode: "split",
}

export const DEFAULT_INPUT_BINDINGS: Readonly<Record<string, ActionBinding>> = {
  "foot.jump": { kbm: "Space", xbox: "A" },
  "foot.run": { kbm: "ShiftLeft", xbox: "LS" },
  "foot.crouch": { kbm: "ControlLeft", xbox: "B" },
  "foot.board": { kbm: "KeyE", xbox: "Y" },
  "foot.use": { kbm: "KeyF", xbox: "RT" },
  "foot.altUse": { kbm: "Mouse2", xbox: "LT" },
  "foot.cycleMode": { kbm: "KeyZ", xbox: "X" },
  "foot.freeze": { kbm: "KeyX", xbox: "RS" },
  "vehicle.throttle": { kbm: "KeyW", xbox: "RT" },
  "vehicle.reverse": { kbm: "KeyS", xbox: "LT" },
  "vehicle.steerLeft": { kbm: "KeyA", xbox: "DPadLeft" },
  "vehicle.steerRight": { kbm: "KeyD", xbox: "DPadRight" },
  "vehicle.handbrake": { kbm: "Space", xbox: "B" },
  "vehicle.boost": { kbm: "ShiftLeft", xbox: "X" },
  "vehicle.exit": { kbm: "KeyE", xbox: "Y" },
  "vehicle.reset": { kbm: "KeyR", xbox: "RS" },
  "vehicle.doors": { kbm: "KeyG", xbox: "LS" },
  "vehicle.hood": { kbm: "KeyT", xbox: "DPadUp" },
  "vehicle.camera": { kbm: "KeyV", xbox: "DPadDown" },
  "flight.collectiveUp": { kbm: "Space", xbox: "RT" },
  "flight.collectiveDown": { kbm: "ControlLeft", xbox: "LT" },
  "flight.pitchForward": { kbm: "KeyW", xbox: "RStick" },
  "flight.pitchBackward": { kbm: "KeyS", xbox: "RStick" },
  "flight.boost": { kbm: "ShiftLeft", xbox: "X" },
  "flight.exit": { kbm: "KeyE", xbox: "Y" },
  "hud.slotPrev": { kbm: "BracketLeft", xbox: "LB" },
  "hud.slotNext": { kbm: "BracketRight", xbox: "RB" },
  "hud.vault": { kbm: "KeyB", xbox: "View" },
  "hud.menu": { kbm: "Escape", xbox: "Menu" },
}

const DEFAULT_STORAGE_KEY = "ecctrl:input-config:v1"

function getBindingContextPrefix(actionId: string): string {
  const dot = actionId.indexOf(".")
  return dot > 0 ? actionId.slice(0, dot) : ""
}

export type BindingDevice = "kbm" | "xbox"

export interface InputStoreState {
  modality: InputModality
  gamepadConnected: boolean
  gamepadId: string
  tuning: InputTuning
  bindings: Record<string, ActionBinding>
  customDefaults: Record<string, ActionBinding>
  setModality: (modality: InputModality) => void
  setGamepadStatus: (connected: boolean, id?: string) => void
  setTuning: (partial: Partial<InputTuning>) => void
  registerBindings: (defs: Record<string, ActionBinding>, overwrite?: boolean) => void
  setBinding: (actionId: string, device: BindingDevice, token: string) => void
  swapBinding: (actionA: string, actionB: string, device: BindingDevice) => void
  findConflict: (actionId: string, device: BindingDevice, token: string, scopeActions?: readonly string[]) => string | null
  resetBindings: (actionIds?: readonly string[]) => void
  saveToStorage: (storageKey?: string) => void
  loadFromStorage: (storageKey?: string) => boolean
}

export const useInputStore = /* @__PURE__ */ create(
  /* @__PURE__ */ subscribeWithSelector<InputStoreState>((set, get) => ({
    modality: "kbm",
    gamepadConnected: false,
    gamepadId: "",
    tuning: { ...DEFAULT_INPUT_TUNING },
    bindings: { ...DEFAULT_INPUT_BINDINGS },
    customDefaults: { ...DEFAULT_INPUT_BINDINGS },
    setModality: (modality) => set((state) => (state.modality === modality ? state : { modality })),
    setGamepadStatus: (connected, id = "") =>
      set((state) =>
        state.gamepadConnected === connected && state.gamepadId === id
          ? state
          : {
              gamepadConnected: connected,
              gamepadId: id,
            },
      ),
    setTuning: (partial) =>
      set((state) => ({
        tuning: {
          ...state.tuning,
          ...partial,
        },
      })),
    registerBindings: (defs, overwrite = false) =>
      set((state) => {
        const nextDefaults = {
          ...state.customDefaults,
          ...defs,
        }
        const nextBindings = { ...state.bindings }
        let changed = false
        for (const [k, v] of Object.entries(defs)) {
          if (overwrite || !(k in nextBindings)) {
            nextBindings[k] = v
            changed = true
          }
        }
        return changed
          ? {
              customDefaults: nextDefaults,
              bindings: nextBindings,
            }
          : { customDefaults: nextDefaults }
      }),
    setBinding: (actionId, device, token) =>
      set((state) => {
        const existing = state.bindings[actionId] ?? DEFAULT_INPUT_BINDINGS[actionId]
        if (!existing) return state
        if (existing[device] === token) return state
        const updated =
          device === "kbm"
            ? {
                ...existing,
                kbm: token,
              }
            : {
                ...existing,
                xbox: token as XboxInputToken,
              }
        return {
          bindings: {
            ...state.bindings,
            [actionId]: updated,
          },
        }
      }),
    swapBinding: (actionA, actionB, device) =>
      set((state) => {
        const bindA = state.bindings[actionA]
        const bindB = state.bindings[actionB]
        if (!bindA || !bindB || actionA === actionB) return state
        const nextA =
          device === "kbm"
            ? {
                ...bindA,
                kbm: bindB.kbm,
              }
            : {
                ...bindA,
                xbox: bindB.xbox,
              }
        const nextB =
          device === "kbm"
            ? {
                ...bindB,
                kbm: bindA.kbm,
              }
            : {
                ...bindB,
                xbox: bindA.xbox,
              }
        return {
          bindings: {
            ...state.bindings,
            [actionA]: nextA,
            [actionB]: nextB,
          },
        }
      }),
    findConflict: (actionId, device, token, scopeActions) => {
      const { bindings } = get()
      const scopeSet = scopeActions ? new Set(scopeActions) : null
      const prefix = getBindingContextPrefix(actionId)
      for (const [otherId, bind] of Object.entries(bindings)) {
        if (otherId === actionId) continue
        if (scopeSet) {
          if (!scopeSet.has(otherId)) continue
        } else {
          const otherPrefix = getBindingContextPrefix(otherId)
          if (otherPrefix !== prefix && otherPrefix !== "hud" && prefix !== "hud") continue
        }
        if (bind[device] === token) return otherId
      }
      return null
    },
    resetBindings: (actionIds) =>
      set((state) => {
        if (!actionIds || actionIds.length === 0) {
          return {
            bindings: { ...state.customDefaults },
            tuning: { ...DEFAULT_INPUT_TUNING },
          }
        }
        const next = { ...state.bindings }
        for (const id of actionIds) {
          if (state.customDefaults[id]) next[id] = { ...state.customDefaults[id] }
        }
        return { bindings: next }
      }),
    saveToStorage: (storageKey = DEFAULT_STORAGE_KEY) => {
      if (typeof window === "undefined" || !window.localStorage) return
      try {
        const { bindings, tuning } = get()
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({
            bindings,
            tuning,
          }),
        )
      } catch {
        // Storage can be unavailable in private browsing or restricted iframes.
      }
    },
    loadFromStorage: (storageKey = DEFAULT_STORAGE_KEY) => {
      if (typeof window === "undefined" || !window.localStorage) return false
      try {
        const raw = window.localStorage.getItem(storageKey)
        if (!raw) return false
        const parsed = JSON.parse(raw)
        const validBindings: Record<string, ActionBinding> = {}
        if (parsed && typeof parsed.bindings === "object" && parsed.bindings !== null) {
          for (const [id, b] of Object.entries(parsed.bindings)) {
            if (b && typeof (b as ActionBinding).kbm === "string" && typeof (b as ActionBinding).xbox === "string") {
              validBindings[id] = {
                kbm: (b as ActionBinding).kbm,
                xbox: (b as ActionBinding).xbox,
              }
            }
          }
        }
        const validTuning: { -readonly [Key in keyof InputTuning]?: InputTuning[Key] } = {}
        const pt = parsed?.tuning
        if (pt && typeof pt === "object") {
          if (typeof pt.deadzone === "number" && Number.isFinite(pt.deadzone)) validTuning.deadzone = pt.deadzone
          if (typeof pt.deadzoneExponent === "number" && Number.isFinite(pt.deadzoneExponent)) {
            validTuning.deadzoneExponent = pt.deadzoneExponent
          }
          if (typeof pt.lookSensitivity === "number" && Number.isFinite(pt.lookSensitivity)) {
            validTuning.lookSensitivity = pt.lookSensitivity
          }
          if (typeof pt.invertY === "boolean") validTuning.invertY = pt.invertY
          if (pt.touchVehicleMode === "split" || pt.touchVehicleMode === "stick" || pt.touchVehicleMode === "slider") {
            validTuning.touchVehicleMode = pt.touchVehicleMode
          }
        }
        set((state) => ({
          bindings: {
            ...state.bindings,
            ...validBindings,
          },
          tuning: {
            ...state.tuning,
            ...validTuning,
          },
        }))
        return true
      } catch {
        return false
      }
    },
  })),
)
