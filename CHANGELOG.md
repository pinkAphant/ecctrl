# Changelog

Notable changes to Ecctrl are documented here.

## 2.0.4-beta.28

- Target React Three Fiber 10 (`WebGPURenderer` default), Drei 11, and Three.js `>=0.188.0` (`three/webgpu` + `three/tsl`): move all runtime and example imports off legacy `three` / `three/src/math/MathUtils.js`, replace `Ecctrl`, `ShapeCastWheel`, and `ThrustPropeller` debug meshes with TSL `MeshBasicNodeMaterial` shaders (`createDebugSolidNodeMaterial`, `createDebugTranslucentNodeMaterial`), and upgrade the example playground to screen-derivative (`fwidth`) TSL world-grid `MeshStandardNodeMaterial`s and a procedural TSL atmospheric sky dome.
- Declare `@pinkaphant/rapier3d-simd-compat >=0.21.1`, `@pinkaphant/react-three-rapier >=2.2.2`, `@react-three/fiber ^10.0.0-alpha.0 || ^10.0.0-beta.0 || >=10.0.0`, `@react-three/drei ^11.0.0-alpha.0 || ^11.0.0-beta.0 || >=11.0.0`, and `three >=0.188.0` in `peerDependencies`, switch all runtime/example/test imports off `@dimforge/rapier3d-compat` and `@react-three/rapier`, and align `repository.url` with `pinkAphant/ecctrl` for npm OIDC Trusted Publishing.

## 2.0.4-beta.27

- Step `EcctrlVehicle`, `ShapeCastWheel`, and `ThrustPropeller` in a single priority-`0` `useFrame` pass: refresh vehicle pose and `gravityMag`, refresh propeller potentials (including sleeping spawns and late-mounted propellers), dispatch transmission and current-frame drive/steer/brake demands before each wheel solves steering, cast, suspension, rebound-clamped friction ellipse, free-rolling inertia, and platform counter-impulses, and clear disabled wheel/propeller telemetry synchronously.
- Focus `EcctrlCameraControls` (`@pinkaphant/ecctrl/camera`) on a direct `CameraControls` subclass preserving $S^2$ geodesic parallel-transport holonomy across `setUp` (including 180-degree antiparallel flips) and `updateCameraUp()`, `setEyePosition` / `clearEyePosition` eye lock across `update()`, and headless Node DOM guards.
- Scope `@pinkaphant/ecctrl/input` to `Joystick`, `VirtualButton`, `useJoystickStore`, `useButtonStore`, allocation-free W3C Standard Gamepad polling (`pollStandardGamepad`, `createGamepadSnapshot`, `applyRadialDeadzone`, `detectGamepadFamily`, `resolveGamepadButtonMeta`), and `stepVirtualAxis`.
- Harden `CurveLUT` (`±π/2` tangent asymptote clamp, sample count floor, `NaN` / degenerate span guard), `createSlerpVec3` unit normalization, `remap` equal-bound guard, `ShapeCastWheel` zero-radius / zero-inertia guards and `steerWheel` mid-turn unwind, and `Ecctrl` frame-1 zero-gravity `autoBalance` order, tumbling-platform horizontal facing, and inactive impulse clearing.
- Align documentation and examples on idiomatic React Three Fiber priority-`0` `ref`-in-`useFrame` updates with `<Physics paused timeStep="vary">` and `<TimeControl />`, and fix the `Samples` label typo and `±1.56` tangent range documentation for `CurveEditorPlugin`.

## 2.0.4-beta.25

- Add brand-neutral W3C Standard Gamepad helpers (`GAMEPAD_BUTTON_*`, `detectGamepadFamily`, `resolveGamepadButtonMeta`, `pollStandardGamepad`), `stepVirtualAxis` analog ramp/snap/decay, `"gamepad"` / `"look"` bindings in `useInputStore` (with automatic `"xbox"` storage migration), `Joystick` mid-drag transform preservation + `0.65 * R` sprint-lock hysteresis, and `VirtualButton` HTML attribute forwarding in `@pinkaphant/ecctrl/input`.
- Preserve proportional `0..1` analog stick magnitude (`inputMagnitude`) and body-local movement direction (`localMoveDir`) on `Ecctrl` and `EcctrlAnimationStateContext`, sync `lockForward` and `gravityScale` reactively, wake sleeping `lockForward` characters on look-yaw changes, and clear latched toggle-run and jump state in `resetMovement()`.
- Add wheeled car `joystickL.y` analog throttle and wake detection (`hasCarWakeInput`), symmetric reverse speed evaluation on `ShapeCastWheel` `steerAngleCurve`, fixed-wing `yawLeft` / `yawRight` nosewheel taxi steering, `ThrustPropeller` `debug = false` default, zero-allocation default `useCustomGravity` vector reuse, and `TimeControl` `world.timestep = 0` pause guard.
- Extend `EcctrlCameraControls` (`@pinkaphant/ecctrl/camera`) with 180-degree antiparallel `setUp` safety, `setEyePosition` / `clearEyePosition` zero-lag eye lock across `update()`, and native `"fps"` / `"tps"` target-follow props (`perspective`, `zoomToFirstPerson`, `target`, `eyeSocket` neck-pivot orbit, VRM `firstPersonLayer` / `thirdPersonOnlyLayer`, and vehicle cockpit delta-yaw / chase heading).

## 2.0.4-beta.24

- **Breaking change from beta.23.** Remove `VehicleInput.throttle`. Use the left stick Y axis and direction buttons for [vehicle input](./readme.md#vehicle-input). Fixed-wing throttle stays in engine state, and centering the stick holds that setting.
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
