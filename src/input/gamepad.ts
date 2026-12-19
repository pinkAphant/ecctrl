/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

export type InputModality = "kbm" | "xbox" | "touch"

export type XboxButtonId =
  | "A"
  | "B"
  | "X"
  | "Y"
  | "LB"
  | "RB"
  | "LT"
  | "RT"
  | "View"
  | "Menu"
  | "LS"
  | "RS"
  | "DPadUp"
  | "DPadDown"
  | "DPadLeft"
  | "DPadRight"
  | "Guide"

export type XboxAxisToken = "LStick" | "RStick"
export type XboxInputToken = XboxButtonId | XboxAxisToken

export interface XboxButtonGlyphMeta {
  readonly id: XboxButtonId
  readonly index: number
  readonly label: string
  readonly shortLabel: string
  readonly kind: "abxy" | "bumper" | "trigger" | "stick" | "dpad" | "system"
  /** Verified physical Xbox Wireless Controller hardware color. */
  readonly color: string
}

export const INDEX_TO_XBOX_BUTTON: readonly XboxButtonId[] = [
  "A",
  "B",
  "X",
  "Y",
  "LB",
  "RB",
  "LT",
  "RT",
  "View",
  "Menu",
  "LS",
  "RS",
  "DPadUp",
  "DPadDown",
  "DPadLeft",
  "DPadRight",
  "Guide",
]

export const XBOX_BUTTON_INDEX: Readonly<Record<XboxButtonId, number>> = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  View: 8,
  Menu: 9,
  LS: 10,
  RS: 11,
  DPadUp: 12,
  DPadDown: 13,
  DPadLeft: 14,
  DPadRight: 15,
  Guide: 16,
}

export const XBOX_BUTTON_META: Readonly<Record<XboxButtonId, XboxButtonGlyphMeta>> = {
  A: { id: "A", index: 0, label: "A", shortLabel: "A", kind: "abxy", color: "#198038" },
  B: { id: "B", index: 1, label: "B", shortLabel: "B", kind: "abxy", color: "#DA291C" },
  X: { id: "X", index: 2, label: "X", shortLabel: "X", kind: "abxy", color: "#0078D4" },
  Y: { id: "Y", index: 3, label: "Y", shortLabel: "Y", kind: "abxy", color: "#D99B00" },
  LB: { id: "LB", index: 4, label: "LB", shortLabel: "LB", kind: "bumper", color: "#272a30" },
  RB: { id: "RB", index: 5, label: "RB", shortLabel: "RB", kind: "bumper", color: "#272a30" },
  LT: { id: "LT", index: 6, label: "LT", shortLabel: "LT", kind: "trigger", color: "#1f2228" },
  RT: { id: "RT", index: 7, label: "RT", shortLabel: "RT", kind: "trigger", color: "#1f2228" },
  View: { id: "View", index: 8, label: "View", shortLabel: "View", kind: "system", color: "#272a30" },
  Menu: { id: "Menu", index: 9, label: "Menu", shortLabel: "Menu", kind: "system", color: "#272a30" },
  LS: { id: "LS", index: 10, label: "Left Stick", shortLabel: "LS", kind: "stick", color: "#272a30" },
  RS: { id: "RS", index: 11, label: "Right Stick", shortLabel: "RS", kind: "stick", color: "#272a30" },
  DPadUp: { id: "DPadUp", index: 12, label: "D-Pad Up", shortLabel: "D-Up", kind: "dpad", color: "#272a30" },
  DPadDown: { id: "DPadDown", index: 13, label: "D-Pad Down", shortLabel: "D-Dn", kind: "dpad", color: "#272a30" },
  DPadLeft: { id: "DPadLeft", index: 14, label: "D-Pad Left", shortLabel: "D-Lt", kind: "dpad", color: "#272a30" },
  DPadRight: { id: "DPadRight", index: 15, label: "D-Pad Right", shortLabel: "D-Rt", kind: "dpad", color: "#272a30" },
  Guide: { id: "Guide", index: 16, label: "Xbox", shortLabel: "Xbox", kind: "system", color: "#107C10" },
}

/**
 * Scaled radial deadzone with power response curve.
 * Eliminates axial cross-snapping while keeping zero heap allocations when `out` is provided.
 */
export function applyRadialDeadzone(
  rawX: number,
  rawY: number,
  deadzone = 0.12,
  exponent = 1.3,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  const fx = Number.isFinite(rawX) ? rawX : 0
  const fy = Number.isFinite(rawY) ? rawY : 0
  const dz = Math.max(0, Math.min(0.85, Number.isFinite(deadzone) ? deadzone : 0.12))
  const mag = Math.hypot(fx, fy)
  if (mag <= dz || mag === 0) {
    out.x = 0
    out.y = 0
    return out
  }
  const norm = Math.min(1, (mag - dz) / (1 - dz))
  const exp = Number.isFinite(exponent) && exponent > 0 ? exponent : 1
  const scale = (exp === 1 ? norm : Math.pow(norm, exp)) / mag
  out.x = fx * scale
  out.y = fy * scale
  return out
}

export interface GamepadButtonLike {
  readonly pressed: boolean
  readonly value: number
}

export interface GamepadLike {
  readonly id: string
  readonly index: number
  readonly connected: boolean
  readonly mapping?: string
  readonly axes: readonly number[]
  readonly buttons: readonly GamepadButtonLike[]
}

export interface StandardGamepadSnapshot {
  connected: boolean
  index: number
  id: string
  mapping: string
  /** Left stick in Ecctrl coordinates (+X right, +Y forward/up). */
  leftStick: {
    x: number
    y: number
  }
  /** Right stick in Ecctrl coordinates (+X right, +Y up). */
  rightStick: {
    x: number
    y: number
  }
  rawLeftStick: {
    x: number
    y: number
  }
  rawRightStick: {
    x: number
    y: number
  }
  /** Left analog trigger [0, 1]. */
  lt: number
  /** Right analog trigger [0, 1]. */
  rt: number
  /** Net continuous vehicle throttle `rt - lt` in [-1, 1]. */
  throttle: number
  /** Bitmask of currently held buttons (bits 0..16). */
  buttonsDown: number
  /** Bitmask of buttons newly pressed on this poll frame. */
  buttonsPressed: number
  /** Bitmask of buttons newly released on this poll frame. */
  buttonsReleased: number
  /** True when buttons are pressed or raw stick/trigger exceeds wakeThreshold (for modality switch without drift flicker). */
  woke: boolean
}

export interface PollGamepadOptions {
  readonly deadzone?: number
  readonly exponent?: number
  readonly triggerThreshold?: number
  readonly wakeThreshold?: number
  readonly preferredIndex?: number
  readonly getGamepads?: () => ReadonlyArray<GamepadLike | null> | null
}

export function createGamepadSnapshot(): StandardGamepadSnapshot {
  return {
    connected: false,
    index: -1,
    id: "",
    mapping: "",
    leftStick: {
      x: 0,
      y: 0,
    },
    rightStick: {
      x: 0,
      y: 0,
    },
    rawLeftStick: {
      x: 0,
      y: 0,
    },
    rawRightStick: {
      x: 0,
      y: 0,
    },
    lt: 0,
    rt: 0,
    throttle: 0,
    buttonsDown: 0,
    buttonsPressed: 0,
    buttonsReleased: 0,
    woke: false,
  }
}

/**
 * Zero-allocation per-frame W3C Standard Gamepad (Xbox Bluetooth / USB) reader.
 * Negates W3C vertical stick axes (`axes[1]` and `axes[3]`) so `+Y` points forward/up, matching `Joystick`.
 */
export function pollStandardGamepad(
  snapshot: StandardGamepadSnapshot,
  options?: PollGamepadOptions,
): StandardGamepadSnapshot {
  const prevDown = snapshot.buttonsDown
  const deadzone = options?.deadzone ?? 0.12
  const exponent = options?.exponent ?? 1.3
  const triggerThreshold = options?.triggerThreshold ?? 0.45
  const wakeThreshold = options?.wakeThreshold ?? 0.22
  const reader =
    options?.getGamepads ??
    (typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
      ? () => navigator.getGamepads()
      : undefined)
  const pads = reader ? reader() : null
  let gp: GamepadLike | null = null
  if (pads) {
    const pref = options?.preferredIndex
    if (typeof pref === "number" && pref >= 0 && pads[pref]?.connected) gp = pads[pref]!
    else {
      for (let i = 0; i < pads.length; i++) {
        const candidate = pads[i]
        if (candidate && candidate.connected) {
          gp = candidate
          if (candidate.mapping === "standard") break
        }
      }
    }
  }
  if (!gp) {
    snapshot.connected = false
    snapshot.index = -1
    snapshot.id = ""
    snapshot.mapping = ""
    snapshot.leftStick.x = 0
    snapshot.leftStick.y = 0
    snapshot.rightStick.x = 0
    snapshot.rightStick.y = 0
    snapshot.rawLeftStick.x = 0
    snapshot.rawLeftStick.y = 0
    snapshot.rawRightStick.x = 0
    snapshot.rawRightStick.y = 0
    snapshot.lt = 0
    snapshot.rt = 0
    snapshot.throttle = 0
    snapshot.buttonsDown = 0
    snapshot.buttonsPressed = 0
    snapshot.buttonsReleased = prevDown
    snapshot.woke = false
    return snapshot
  }
  snapshot.connected = true
  snapshot.index = gp.index
  snapshot.id = gp.id
  snapshot.mapping = gp.mapping ?? ""
  const rawLX = gp.axes[0] ?? 0
  const rawLY = -(gp.axes[1] ?? 0)
  const rawRX = gp.axes[2] ?? 0
  const rawRY = -(gp.axes[3] ?? 0)
  snapshot.rawLeftStick.x = rawLX
  snapshot.rawLeftStick.y = rawLY
  snapshot.rawRightStick.x = rawRX
  snapshot.rawRightStick.y = rawRY
  applyRadialDeadzone(rawLX, rawLY, deadzone, exponent, snapshot.leftStick)
  applyRadialDeadzone(rawRX, rawRY, deadzone, exponent, snapshot.rightStick)
  const rawLt = gp.buttons[6]?.value ?? (gp.buttons[6]?.pressed ? 1 : 0)
  const rawRt = gp.buttons[7]?.value ?? (gp.buttons[7]?.pressed ? 1 : 0)
  const lt = rawLt < 0.03 ? 0 : Math.min(1, rawLt)
  const rt = rawRt < 0.03 ? 0 : Math.min(1, rawRt)
  snapshot.lt = lt
  snapshot.rt = rt
  snapshot.throttle = rt - lt
  let downMask = 0
  const maxBtn = Math.min(17, gp.buttons.length)
  for (let i = 0; i < maxBtn; i++) {
    const b = gp.buttons[i]
    if (!b) continue
    if (i === 6 || i === 7 ? b.value >= triggerThreshold || b.pressed : b.pressed || b.value >= 0.5) downMask |= 1 << i
  }
  snapshot.buttonsDown = downMask
  snapshot.buttonsPressed = downMask & ~prevDown
  snapshot.buttonsReleased = ~downMask & prevDown
  snapshot.woke =
    downMask !== 0 ||
    lt > wakeThreshold ||
    rt > wakeThreshold ||
    Math.hypot(rawLX, rawLY) > wakeThreshold ||
    Math.hypot(rawRX, rawRY) > wakeThreshold
  return snapshot
}

export function isXboxButtonDown(snapshot: Readonly<StandardGamepadSnapshot>, button: XboxButtonId): boolean {
  const idx = XBOX_BUTTON_INDEX[button]
  return (snapshot.buttonsDown & (1 << idx)) !== 0
}

export function isXboxButtonPressed(snapshot: Readonly<StandardGamepadSnapshot>, button: XboxButtonId): boolean {
  const idx = XBOX_BUTTON_INDEX[button]
  return (snapshot.buttonsPressed & (1 << idx)) !== 0
}

export function isXboxButtonReleased(snapshot: Readonly<StandardGamepadSnapshot>, button: XboxButtonId): boolean {
  const idx = XBOX_BUTTON_INDEX[button]
  return (snapshot.buttonsReleased & (1 << idx)) !== 0
}

export function firstPressedXboxButton(snapshot: Readonly<StandardGamepadSnapshot>): XboxButtonId | null {
  const mask = snapshot.buttonsPressed
  if (mask === 0) return null
  for (let i = 0; i < INDEX_TO_XBOX_BUTTON.length; i++) {
    if ((mask & (1 << i)) !== 0) return INDEX_TO_XBOX_BUTTON[i]!
  }
  return null
}
