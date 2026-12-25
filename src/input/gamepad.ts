/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

export type InputModality = "kbm" | "gamepad" | "xbox" | "touch"

export type GamepadFamily = "standard" | "symbols" | "east-confirm"
export type GamepadControllerFamily = GamepadFamily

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

export type GamepadButtonId = XboxButtonId
export type GamepadAxisToken = XboxAxisToken
export type GamepadInputToken = XboxInputToken

export interface XboxButtonGlyphMeta {
  readonly id: XboxButtonId
  readonly index: number
  readonly label: string
  readonly shortLabel: string
  readonly kind: "abxy" | "bumper" | "trigger" | "stick" | "dpad" | "system"
  /** Verified physical controller hardware color. */
  readonly color: string
}

export interface GamepadButtonGlyphMeta {
  readonly id: GamepadInputToken
  readonly family: GamepadFamily
  readonly index: number
  readonly label: string
  readonly shortLabel: string
  readonly kind: "abxy" | "bumper" | "trigger" | "stick" | "dpad" | "system"
  readonly color: string
  readonly borderColor: string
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
  Guide: { id: "Guide", index: 16, label: "Home", shortLabel: "Home", kind: "system", color: "#272a30" },
}

export const INDEX_TO_GAMEPAD_BUTTON = INDEX_TO_XBOX_BUTTON
export const GAMEPAD_BUTTON_INDEX = XBOX_BUTTON_INDEX
export const GAMEPAD_BUTTON_META = XBOX_BUTTON_META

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
 * Zero-allocation per-frame W3C Standard Gamepad reader.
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

export const isGamepadButtonDown = isXboxButtonDown
export const isGamepadButtonPressed = isXboxButtonPressed
export const isGamepadButtonReleased = isXboxButtonReleased
export const firstPressedGamepadButton = firstPressedXboxButton

/**
 * Classifies a W3C `Gamepad.id` string into a brand-neutral controller family:
 * - `"standard"`: ABXY positional face layout (south = A, east = B, west = X, north = Y)
 * - `"symbols"`: Geometric symbol face layout (`✕`, `◯`, `▢`, `△`)
 * - `"east-confirm"`: Positional east-confirm layout (south = B, east = A, west = Y, north = X)
 */
export function detectGamepadFamily(gamepadId = ""): GamepadFamily {
  const id = (gamepadId ?? "").toLowerCase()
  if (!id || id.includes("045e") || id.includes("xbox") || id.includes("xinput")) {
    return "standard"
  }
  if (
    id.includes("054c") ||
    id.includes("dualsense") ||
    id.includes("dualshock") ||
    id.includes("playstation") ||
    /\bps[345]\b/.test(id)
  ) {
    return "symbols"
  }
  if (
    id.includes("057e") ||
    id.includes("pro controller") ||
    id.includes("joy-con") ||
    id.includes("joycon") ||
    id.includes("nintendo") ||
    /\bswitch\b/.test(id)
  ) {
    return "east-confirm"
  }
  return "standard"
}

function buildFamilyMetaTable(
  family: GamepadFamily,
  overrides: Partial<Record<GamepadInputToken, Partial<Omit<GamepadButtonGlyphMeta, "id" | "family">>>>,
): Readonly<Record<GamepadInputToken, GamepadButtonGlyphMeta>> {
  const baseTokens: readonly GamepadInputToken[] = [...INDEX_TO_XBOX_BUTTON, "LStick", "RStick"]
  const record = {} as Record<GamepadInputToken, GamepadButtonGlyphMeta>
  for (let i = 0; i < baseTokens.length; i++) {
    const token = baseTokens[i]!
    const std =
      token === "LStick"
        ? { index: -1, label: "Left Stick", shortLabel: "L-Stick", kind: "stick" as const, color: "#272a30" }
        : token === "RStick"
          ? { index: -1, label: "Right Stick", shortLabel: "R-Stick", kind: "stick" as const, color: "#272a30" }
          : token === "Guide"
            ? { index: 16, label: "Home", shortLabel: "Home", kind: "system" as const, color: "#272a30" }
            : token === "View"
              ? { index: 8, label: "Select", shortLabel: "Select", kind: "system" as const, color: "#272a30" }
              : XBOX_BUTTON_META[token]
    const defaultBorder =
      token === "A"
        ? "#4ade80"
        : token === "B"
          ? "#f87171"
          : token === "X"
            ? "#60a5fa"
            : token === "Y"
              ? "#fbbf24"
              : "#64748b"
    const ov = overrides[token]
    record[token] = Object.freeze({
      id: token,
      family,
      index: ov?.index ?? std.index,
      label: ov?.label ?? std.label,
      shortLabel: ov?.shortLabel ?? std.shortLabel,
      kind: ov?.kind ?? std.kind,
      color: ov?.color ?? std.color,
      borderColor: ov?.borderColor ?? defaultBorder,
    })
  }
  return Object.freeze(record)
}

const GAMEPAD_META_BY_FAMILY: Readonly<Record<GamepadFamily, Readonly<Record<GamepadInputToken, GamepadButtonGlyphMeta>>>> =
  Object.freeze({
    standard: buildFamilyMetaTable("standard", {}),
    symbols: buildFamilyMetaTable("symbols", {
      A: { label: "Cross", shortLabel: "✕", color: "#2563eb", borderColor: "#60a5fa" },
      B: { label: "Circle", shortLabel: "◯", color: "#dc2626", borderColor: "#f87171" },
      X: { label: "Square", shortLabel: "▢", color: "#db2777", borderColor: "#f472b6" },
      Y: { label: "Triangle", shortLabel: "△", color: "#059669", borderColor: "#34d399" },
      LB: { label: "L1", shortLabel: "L1" },
      RB: { label: "R1", shortLabel: "R1" },
      LT: { label: "L2", shortLabel: "L2" },
      RT: { label: "R2", shortLabel: "R2" },
      View: { label: "Create", shortLabel: "Create" },
      Menu: { label: "Options", shortLabel: "Options" },
      LS: { label: "Left Stick", shortLabel: "L3" },
      RS: { label: "Right Stick", shortLabel: "R3" },
    }),
    "east-confirm": buildFamilyMetaTable("east-confirm", {
      A: { label: "B", shortLabel: "B", color: "#d97706", borderColor: "#fbbf24" },
      B: { label: "A", shortLabel: "A", color: "#dc2626", borderColor: "#f87171" },
      X: { label: "Y", shortLabel: "Y", color: "#198038", borderColor: "#4ade80" },
      Y: { label: "X", shortLabel: "X", color: "#0078D4", borderColor: "#60a5fa" },
      LB: { label: "L", shortLabel: "L" },
      RB: { label: "R", shortLabel: "R" },
      LT: { label: "ZL", shortLabel: "ZL" },
      RT: { label: "ZR", shortLabel: "ZR" },
      View: { label: "Minus", shortLabel: "-" },
      Menu: { label: "Plus", shortLabel: "+" },
    }),
  })

/**
 * Resolves brand-neutral glyph metadata (label, short symbol, physical face color, and border color)
 * for any W3C standard positional button or stick token against the connected `gamepadId`.
 */
export function resolveGamepadButtonMeta(
  buttonId: GamepadInputToken,
  gamepadId = "",
): GamepadButtonGlyphMeta {
  const family = detectGamepadFamily(gamepadId)
  const table = GAMEPAD_META_BY_FAMILY[family]
  return table[buttonId] ?? table.A
}

export interface VirtualAxisOptions {
  readonly sensitivity?: number
  readonly gravity?: number
  readonly snap?: boolean
}

export const VIRTUAL_AXIS_DEFAULTS = Object.freeze({
  sensitivity: 3.2,
  gravity: 5.5,
  snap: true,
})

/**
 * Zero-allocation virtual analog axis ramp (`[-1, 1]`) for digital keys (e.g. `WASD`):
 * - Ramps toward `targetDir` (`-1`, `0`, or `+1`) at `sensitivity` units/sec.
 * - Decays back to `0` on release (`targetDir === 0`) at `gravity` units/sec.
 * - Immediately zeroes opposing momentum on direction reversal when `snap` is `true`.
 */
export function stepVirtualAxis(
  current: number,
  targetDir: number,
  dt: number,
  options?: VirtualAxisOptions,
): number {
  const clampedDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0
  if (clampedDt === 0) return Math.max(-1, Math.min(1, Number.isFinite(current) ? current : 0))
  const sensitivity = options?.sensitivity ?? VIRTUAL_AXIS_DEFAULTS.sensitivity
  const gravity = options?.gravity ?? VIRTUAL_AXIS_DEFAULTS.gravity
  const snap = options?.snap ?? VIRTUAL_AXIS_DEFAULTS.snap
  let val = Number.isFinite(current) ? current : 0
  const dir = targetDir > 0 ? 1 : targetDir < 0 ? -1 : 0

  if (dir === 0) {
    const step = Math.max(0, gravity) * clampedDt
    if (Math.abs(val) <= step) return 0
    return Math.max(-1, Math.min(1, val - Math.sign(val) * step))
  }

  if (snap && ((dir > 0 && val < 0) || (dir < 0 && val > 0))) {
    val = 0
  }
  const next = val + dir * Math.max(0, sensitivity) * clampedDt
  return Math.max(-1, Math.min(1, next))
}
