# Changelog

Notable changes to Ecctrl are documented here.

## 2.0.4-beta.26

- Upgrade `EcctrlCameraControls` (`@pinkaphant/ecctrl/camera`) with first-class FPS character integration and unified viewport-height-invariant mouse look:
  - Auto-syncs `target.setLockForward(perspective === "fps")` (`syncCharacterLockForward`, default `true`) and carries camera yaw on rotating platforms via `target.turnOnYQuat` (`followCharacterPlatform`, default `true`) when targeting an `EcctrlHandle`.
  - Suppresses animated head `eyeSocket` by default on an on-foot `EcctrlHandle` (`useCharacterEyeSocket = false`) so standing idle breathing animations never wobble the first-person view, while keeping `eyeSocket` and neck-pivot shoulder checks live for `EcctrlVehicleHandle` and transition `Object3D` mounts.
  - Adds VIVERSE-style `hideModelInFirstPerson` ref visibility toggling, `pointerLockOnClick` (`boolean | "fps"`), `isPointerLocked`, `applyPixelLook`, and a multi-sample high-DPI Pointer Lock listener (`lockPointer()` / `unlockPointer()`) sharing one reactive `lookRadiansPerPixel` (`DEFAULT_LOOK_RADIANS_PER_PIXEL = 0.004 rad/px`) and transient `useInputStore` `lookSensitivity` / `invertY` across drag, Pointer Lock, and R3F viewport resizes.
- Add `<EcctrlOccupant>` (aliased as `<EcctrlDriver>`), `DoorTransition`, `resolveVehicleSeats`, and `resolveVehicleDriverSockets` (`@pinkaphant/ecctrl`) for zero-render `useFrame` multi-seat driver & passenger visual positioning across walking, cubic-Bezier door-open/threshold/latch transitions, and seated riding — keeping `<EcctrlVehicle>` autonomously drivable by AI/NPCs with zero human mounted, letting `"passenger"` occupants board/ride/exit through `FR`/`RL`/`RR` doors without interrupting an active AI or human driver, automatically switching `cameraTarget`, discovering canonical glTF sockets (`Socket_Seat_Driver`, `Socket_Seat_FR`, `Socket_DriverExit`, `Socket_Step_*`, `IK_DoorHandle_*`, `steering_wheel`, hand/pedal IK), visually spinning the steering wheel for the driver, and computing upright exit poses with `body.velocityAtPoint`.
- Add `<EcctrlBreakawayJoint>` (`"fixed" | "revolute" | "prismatic" | "spherical"`) and Jolt `GroupFilterTable` / cannon-es `collideConnected`-style multi-vehicle assembly filtering (`useAssemblyContactFilter`, `setAssemblyBodyRoot`, `shouldExcludeAssemblyWheelHit`, `scheduleWheelArchClearance`) in `@pinkaphant/ecctrl/vehicle` and `ShapeCastWheel`:
  - `useAssemblyContactFilter` suppresses contacts (`SolverFlags.EMPTY`) strictly within the same connected assembly root and returns `null` for cross-assembly pairs so multiple vehicles never overwrite or short-circuit `@react-three/rapier`'s `useFilterContactPair` chain.
  - `ShapeCastWheel` excludes only its own vehicle's connected assembly bodies (plus a `0.15 s` post-sever wheel-arch clearance window) so other vehicles' tires collide normally with attached doors and panels.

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
