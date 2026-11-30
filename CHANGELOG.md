# Changelog

Notable changes to Ecctrl are documented here.

## 2.0.4-beta.9 - 2026-11-30

- Removed attitude PD from WATER nozzle allocation because yaw is already applied as direct physical torque. Steering while reversing can no longer exceed the reverse cap or open the forward nozzle.

## 2.0.4-beta.8 - 2026-11-30

- Prevented WATER translation from activating opposing nozzles through aircraft anti-torque feed-forward. Forward boost and capped reverse now operate independently while buoyancy owns pitch and roll.
- Pinned the development Rapier runtime to 0.19.2 so React Rapier and Ecctrl share one collider type identity.

## 2.0.4-beta.7 - 2026-11-30

- Added WATER control with dry-gated analog thrust, submerged steering, 30 percent reverse, and forward-only boost.
- Added `WaterConfigType`, `WaterState`, and `EcctrlVehicleHandle.setWaterState`.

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
