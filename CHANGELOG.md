# Changelog

Notable changes to Ecctrl are documented here.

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
