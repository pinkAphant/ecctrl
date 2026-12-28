/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

export { default as Joystick } from "./input/Joystick";
export type { JoystickProps } from "./input/Joystick";

export { default as VirtualButton } from "./input/VirtualButton";
export type { VirtualButtonProps } from "./input/VirtualButton";

export { useJoystickStore } from "./input/stores/useJoystickStore";
export type { JoystickState, JoystickStoreState } from "./input/stores/useJoystickStore";

export { useButtonStore } from "./input/stores/useButtonStore";
export type { ButtonStoreState } from "./input/stores/useButtonStore";

export {
  GAMEPAD_BUTTON_INDEX,
  GAMEPAD_BUTTON_META,
  INDEX_TO_GAMEPAD_BUTTON,
  VIRTUAL_AXIS_DEFAULTS,
  applyRadialDeadzone,
  createGamepadSnapshot,
  detectGamepadFamily,
  firstPressedGamepadButton,
  isGamepadButtonDown,
  isGamepadButtonPressed,
  isGamepadButtonReleased,
  pollStandardGamepad,
  resolveGamepadButtonMeta,
  stepVirtualAxis,
} from "./input/gamepad";
export type {
  GamepadAxisToken,
  GamepadButtonGlyphMeta,
  GamepadButtonId,
  GamepadButtonLike,
  GamepadFamily,
  GamepadInputToken,
  GamepadLike,
  PollGamepadOptions,
  StandardGamepadSnapshot,
  VirtualAxisOptions,
} from "./input/gamepad";
