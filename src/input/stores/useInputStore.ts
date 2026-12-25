/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import { create } from "zustand"
import { subscribeWithSelector } from "zustand/middleware"
import type { GamepadInputToken, InputModality } from "../gamepad"

export type TouchVehicleControlMode = "look" | "split" | "stick" | "slider"

export interface NormalizedActionBinding {
  readonly kbm: string
  readonly gamepad: GamepadInputToken
  /** Backwards-compatible alias mirroring `gamepad`. */
  readonly xbox: GamepadInputToken
}

export type ActionBinding = {
  readonly kbm: string
  readonly gamepad?: GamepadInputToken
  readonly xbox?: GamepadInputToken
}

function normalizeActionBinding(binding: ActionBinding): NormalizedActionBinding {
  const pad = (binding.gamepad ?? binding.xbox ?? "A") as GamepadInputToken
  return {
    kbm: binding.kbm,
    gamepad: pad,
    xbox: pad,
  }
}

function normalizeBindingMap(
  defs: Readonly<Record<string, ActionBinding>>,
): Record<string, NormalizedActionBinding> {
  const out: Record<string, NormalizedActionBinding> = {}
  for (const [id, b] of Object.entries(defs)) {
    if (!b) continue
    out[id] = normalizeActionBinding(b)
  }
  return out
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

export const DEFAULT_INPUT_BINDINGS: Readonly<Record<string, NormalizedActionBinding>> = Object.freeze(
  normalizeBindingMap({
    "foot.jump": { kbm: "Space", gamepad: "A" },
    "foot.run": { kbm: "ShiftLeft", gamepad: "LS" },
    "foot.crouch": { kbm: "ControlLeft", gamepad: "B" },
    "foot.board": { kbm: "KeyE", gamepad: "Y" },
    "foot.use": { kbm: "KeyF", gamepad: "RT" },
    "foot.altUse": { kbm: "Mouse2", gamepad: "LT" },
    "foot.cycleMode": { kbm: "KeyZ", gamepad: "X" },
    "foot.freeze": { kbm: "KeyX", gamepad: "RS" },
    "vehicle.throttle": { kbm: "KeyW", gamepad: "RT" },
    "vehicle.reverse": { kbm: "KeyS", gamepad: "LT" },
    "vehicle.steerLeft": { kbm: "KeyA", gamepad: "DPadLeft" },
    "vehicle.steerRight": { kbm: "KeyD", gamepad: "DPadRight" },
    "vehicle.handbrake": { kbm: "Space", gamepad: "B" },
    "vehicle.boost": { kbm: "ShiftLeft", gamepad: "X" },
    "vehicle.exit": { kbm: "KeyE", gamepad: "Y" },
    "vehicle.reset": { kbm: "KeyR", gamepad: "RS" },
    "vehicle.doors": { kbm: "KeyG", gamepad: "LS" },
    "vehicle.hood": { kbm: "KeyT", gamepad: "DPadUp" },
    "vehicle.camera": { kbm: "KeyV", gamepad: "DPadDown" },
    "flight.collectiveUp": { kbm: "Space", gamepad: "RT" },
    "flight.collectiveDown": { kbm: "ControlLeft", gamepad: "LT" },
    "flight.pitchForward": { kbm: "KeyW", gamepad: "RStick" },
    "flight.pitchBackward": { kbm: "KeyS", gamepad: "RStick" },
    "flight.boost": { kbm: "ShiftLeft", gamepad: "X" },
    "flight.exit": { kbm: "KeyE", gamepad: "Y" },
    "hud.slotPrev": { kbm: "BracketLeft", gamepad: "LB" },
    "hud.slotNext": { kbm: "BracketRight", gamepad: "RB" },
    "hud.vault": { kbm: "KeyB", gamepad: "View" },
    "hud.menu": { kbm: "Escape", gamepad: "Menu" },
  }),
)

const DEFAULT_STORAGE_KEY = "ecctrl:input-config:v1"

function getBindingContextPrefix(actionId: string): string {
  const dot = actionId.indexOf(".")
  return dot > 0 ? actionId.slice(0, dot) : ""
}

export type BindingDevice = "kbm" | "gamepad" | "xbox"

function readDeviceToken(binding: NormalizedActionBinding, device: BindingDevice): string {
  return device === "kbm" ? binding.kbm : binding.gamepad
}

export interface InputStoreState {
  modality: InputModality
  gamepadConnected: boolean
  gamepadId: string
  tuning: InputTuning
  bindings: Record<string, NormalizedActionBinding>
  customDefaults: Record<string, NormalizedActionBinding>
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
        const normalizedDefs = normalizeBindingMap(defs)
        const nextDefaults = {
          ...state.customDefaults,
          ...normalizedDefs,
        }
        const nextBindings = { ...state.bindings }
        let changed = false
        for (const [k, v] of Object.entries(normalizedDefs)) {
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
        if (readDeviceToken(existing, device) === token) return state
        const updated: NormalizedActionBinding =
          device === "kbm"
            ? {
                kbm: token,
                gamepad: existing.gamepad,
                xbox: existing.gamepad,
              }
            : {
                kbm: existing.kbm,
                gamepad: token as GamepadInputToken,
                xbox: token as GamepadInputToken,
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
        const nextA: NormalizedActionBinding =
          device === "kbm"
            ? {
                kbm: bindB.kbm,
                gamepad: bindA.gamepad,
                xbox: bindA.gamepad,
              }
            : {
                kbm: bindA.kbm,
                gamepad: bindB.gamepad,
                xbox: bindB.gamepad,
              }
        const nextB: NormalizedActionBinding =
          device === "kbm"
            ? {
                kbm: bindA.kbm,
                gamepad: bindB.gamepad,
                xbox: bindB.gamepad,
              }
            : {
                kbm: bindB.kbm,
                gamepad: bindA.gamepad,
                xbox: bindA.gamepad,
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
        if (readDeviceToken(bind, device) === token) return otherId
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
        const compactBindings: Record<string, { kbm: string; gamepad: GamepadInputToken }> = {}
        for (const [id, b] of Object.entries(bindings)) {
          compactBindings[id] = { kbm: b.kbm, gamepad: b.gamepad }
        }
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({
            bindings: compactBindings,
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
        const validBindings: Record<string, NormalizedActionBinding> = {}
        if (parsed && typeof parsed.bindings === "object" && parsed.bindings !== null) {
          for (const [id, b] of Object.entries(parsed.bindings)) {
            if (!b || typeof b !== "object") continue
            const rec = b as Record<string, unknown>
            const kbm = rec.kbm
            // Accept persisted `"gamepad"` field as well as legacy `"xbox"` storage payloads.
            const pad = typeof rec.gamepad === "string" ? rec.gamepad : rec.xbox
            if (typeof kbm === "string" && typeof pad === "string") {
              validBindings[id] = normalizeActionBinding({
                kbm,
                gamepad: pad as GamepadInputToken,
              })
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
          if (
            pt.touchVehicleMode === "look" ||
            pt.touchVehicleMode === "split" ||
            pt.touchVehicleMode === "stick" ||
            pt.touchVehicleMode === "slider"
          ) {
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
