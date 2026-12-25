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
  INDEX_TO_XBOX_BUTTON,
  VIRTUAL_AXIS_DEFAULTS,
  XBOX_BUTTON_INDEX,
  XBOX_BUTTON_META,
  applyRadialDeadzone,
  createGamepadSnapshot,
  detectGamepadFamily,
  firstPressedGamepadButton,
  firstPressedXboxButton,
  isGamepadButtonDown,
  isGamepadButtonPressed,
  isGamepadButtonReleased,
  isXboxButtonDown,
  isXboxButtonPressed,
  isXboxButtonReleased,
  pollStandardGamepad,
  resolveGamepadButtonMeta,
  stepVirtualAxis,
} from "./input/gamepad";
export type {
  GamepadAxisToken,
  GamepadButtonGlyphMeta,
  GamepadButtonId,
  GamepadButtonLike,
  GamepadControllerFamily,
  GamepadFamily,
  GamepadInputToken,
  GamepadLike,
  InputModality,
  PollGamepadOptions,
  StandardGamepadSnapshot,
  VirtualAxisOptions,
  XboxAxisToken,
  XboxButtonGlyphMeta,
  XboxButtonId,
  XboxInputToken,
} from "./input/gamepad";

export { DEFAULT_INPUT_BINDINGS, DEFAULT_INPUT_TUNING, useInputStore } from "./input/stores/useInputStore";
export type {
  ActionBinding,
  BindingDevice,
  InputStoreState,
  InputTuning,
  NormalizedActionBinding,
  TouchVehicleControlMode,
} from "./input/stores/useInputStore";
