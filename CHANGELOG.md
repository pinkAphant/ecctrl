# Changelog

Notable changes to Ecctrl are documented here.

## 2.0.4-beta.6 - 2026-11-28

- Fixed `ThrustPropeller` render-time `vehicleValue.body.current === null` mount bug by reading `vehicleValue.body.current` inside `useFrame` (matching `ShapeCastWheel`) and defaulting `debug = false`.
- Computed `ThrustPropeller` leverage torque (`localPos × thrustForce`) relative to `body.localCom()`, added `idleSpin` + `boostMultiplier`, and cleared disabled (`enable={false}`) rotor authority immediately.
- Generalized `EcctrlVehicle` mixer to handle symmetric multirotors, single-main-rotor + anti-torque tail-rotor helicopters (spinning out physically when the tail rotor is disabled/detached), `"FLIGHT"` aircraft (aerodynamic lift/drag + bank-to-turn rate controller), and `"6DOF"` vacuum spacecraft (`hoverThrottle === 0` headroom desaturation).

## 2.0.4-beta.5 - 2026-11-26

- Restored canonical `ad6ee7f` (`pmndrs/ecctrl@2.0.2` + 1-line `return` after `body.wakeUp()` in `EcctrlVehicle` so sleeping vehicles skip wheel impulses on the wake frame when gravity was skipped).

## 2.0.2 - 2026-09-06

- Fixed a bug where ground information only refreshed after releasing and pressing a movement key again.

## 2.0.1 - 2026-08-16

- Improved joystick tracking and removed drag jitter on lower-frame-rate touch devices.
- Added reliable pointer capture, cancellation, and multi-touch handling to the joystick and virtual buttons.
- Reduced touch-control renders, layout reads, and redundant store updates.
