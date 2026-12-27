# Changelog

Notable changes to Ecctrl are documented here.

## 2.0.4-beta.25

- Add brand-neutral W3C Standard Gamepad helpers (`GAMEPAD_BUTTON_*`, `detectGamepadFamily`, `resolveGamepadButtonMeta`, `pollStandardGamepad`), `stepVirtualAxis` analog ramp/snap/decay, `"gamepad"` / `"look"` bindings in `useInputStore` (with automatic `"xbox"` storage migration), `Joystick` mid-drag transform preservation + `0.65 * R` sprint-lock hysteresis, and `VirtualButton` HTML attribute forwarding in `@pinkaphant/ecctrl/input`.
- Preserve proportional `0..1` analog stick magnitude (`inputMagnitude`) and body-local movement direction (`localMoveDir`) on `Ecctrl` and `EcctrlAnimationStateContext`, sync `lockForward` and `gravityScale` reactively, wake sleeping `lockForward` characters on look-yaw changes, and clear latched toggle-run and jump state in `resetMovement()`.
- Add wheeled car `joystickL.y` analog throttle and wake detection (`hasCarWakeInput`), symmetric reverse speed evaluation on `ShapeCastWheel` `steerAngleCurve`, fixed-wing `yawLeft` / `yawRight` nosewheel taxi steering, `ThrustPropeller` `debug = false` default, zero-allocation default `useCustomGravity` vector reuse, and `TimeControl` `world.timestep = 0` pause guard.
- Extend `EcctrlCameraControls` (`@pinkaphant/ecctrl/camera`) with 180-degree antiparallel `setUp` safety, `setEyePosition` / `clearEyePosition` zero-lag eye lock across `update()`, and native `"fps"` / `"tps"` target-follow props (`perspective`, `zoomToFirstPerson`, `target`, `eyeSocket` neck-pivot orbit, VRM `firstPersonLayer` / `thirdPersonOnlyLayer`, and vehicle cockpit delta-yaw / chase heading).

## 2.0.4-beta.24

- **Breaking change from beta.23.** Remove `VehicleInput.throttle`. Use the left stick Y axis and direction buttons for [vehicle input](./readme.md#beta24-vehicle-input). Fixed-wing throttle stays in engine state, and centering the stick holds that setting.
- Wake the vehicle once and resume wheel and propulsion impulses together on the next frame under either gravity mode. An idle boat can sleep while submerged.
- Clear stale contact impulses when a wheel is disabled.
- Use the same helicopter controller through weak and zero gravity. Remove the automatic mode change at 0.01 m/s² and the minimum 5% collective.
- Ship the [API reference](./docs/api-reference.md) at `@pinkaphant/ecctrl/docs/api-reference.md`.

## 2.0.2 - 2026-09-06

- Fixed a bug where ground information only refreshed after releasing and pressing a movement key again.

## 2.0.1 - 2026-08-16

- Improved joystick tracking and removed drag jitter on lower-frame-rate touch devices.
- Added reliable pointer capture, cancellation, and multi-touch handling to the joystick and virtual buttons.
- Reduced touch-control renders, layout reads, and redundant store updates.
