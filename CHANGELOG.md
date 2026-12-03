# Changelog

Notable changes to Ecctrl are documented here.

## 2.0.4-beta.13 - 2026-12-03

- Added first-class `waterConfig` and `setWaterState` to `EcctrlVehicle` with continuous air-water disk immersion mixing (`waterThrottle`, `waterMediumGain`), `boostMultiplier` on `ThrustPropeller`, `torqueRatio * 4 * s * (1 - s)` surface-piercing paddle bite, hydrodynamic keel grip, and helm yaw PD.
- Added `WATER BASIN / 04` and an amphibious twin-screw 4x4 (`Vehicle 4`) to the Speedway example map.

## 2.0.2 - 2026-09-06

- Fixed a bug where ground information only refreshed after releasing and pressing a movement key again.

## 2.0.1 - 2026-08-16

- Improved joystick tracking and removed drag jitter on lower-frame-rate touch devices.
- Added reliable pointer capture, cancellation, and multi-touch handling to the joystick and virtual buttons.
- Reduced touch-control renders, layout reads, and redundant store updates.
