# Changelog

Notable changes to Ecctrl are documented here.

## 2.0.4-beta.18 - 2026-12-08

### Fixed

- **Example**: Removed a leftover `<Html>` block that crashed `CanvasImpl` with `ReferenceError: Html is not defined`. The existing Leva `physicsDebug` control remains the collider-debug path.

## 2.0.4-beta.17 - 2026-12-08

### Fixed

- **Wheels (`ShapeCastWheel`)**: Use `worldCom()` for wheel-contact and moving-platform velocity lever arms. This keeps angular contact velocity correct when a body's center of mass differs from its origin.

## 2.0.4-beta.16 - 2026-12-08

### Changed

- Published the beta.16 package version with the prepack library build.

## 2.0.4-beta.15 - 2026-12-07

### Fixed

- **Wheels (`ShapeCastWheel`)**: Drop the floating impulse on the wake frame. Wheel velocity is zero that step, so `springK` times full compression was an upward punch. The next step holds the car.

## 2.0.4-beta.14 - 2026-12-06

### Fixed

- **Character & Camera (`src/`)**:
  - Initialized `upAxis`, `gravityDir`, and `referenceGravityDir` on mount in `Ecctrl` so pre-step reads and frame-0 behavior are valid even when `world.timestep === 0`.
  - Added missing `referenceUpAxis` dependency to `Ecctrl` `useImperativeHandle`, synced dynamic `lockForward` and `gravityScale` props, normalized `forwardDirection` during camera projection, and normalized `lastInputDir` on rotating platforms.
  - Synced `useEcctrlAnimationStore` on the first valid frame of `EcctrlAnimationStateController` so remounting after exiting a vehicle never leaves stale animation state.
  - Guarded `EcctrlCameraControls.setUp` against 180-degree antipodal up-axis flips that produced zero-length cross products.
- **Vehicles, Wheels & Propellers (`src/`)**:
  - Honored `enable={false}` consistently across `ShapeCastWheel`, `ThrustPropeller`, and `EcctrlVehicle` (clearing stale hit/impulse/throttle state and skipping disabled components in transmission, control, mixer, and wake checks).
  - Synced mutable `wheelInfo` and `propellerInfo` prop fields on update, fixed `ShapeCastWheel` `updateWheelModel` hook dependencies, and added `propellerId` to `ThrustPropeller` registration dependencies.
  - Added `id` fallback for `waterState.nozzleSubmergedByName` lookups in `EcctrlVehicle`, and made water hull lateral/brake drag strictly passive across arbitrary `dt` and drag factors.
- **Curves & Leva (`src/`)**:
  - Clamped `bakeCurveLUT` sample count to `>= 2` and guarded `evaluateCurveLUT` against degenerate `xMax <= xMin` ranges and non-finite inputs.
  - Fixed `"Smaples"` label typo in `CurveEditorPlugin`.
- **Example (`example/`)**:
  - Refreshed camera collision meshes when switching maps, cloned exit transforms instead of storing mutable refs in React state, slept/woke all four vehicles on `visibilitychange` with cleaned timeouts, fixed `useCameraForward` / `useCharacterUpForForward` / drone `YAW_POS_P` & `YAW_VEL_P` Leva bindings, and made camera up-lerp and vehicle follow rotation framerate-independent.
- **Documentation**:
  - Documented the `<Physics timeStep="vary">` requirement and fixed-timestep mismatch warning across `readme.md`, `docs/api-reference.md`, `AGENTS.md`, and `CLAUDE.md`.

## 2.0.4-beta.13 - 2026-12-03

- Added first-class `waterConfig` and `setWaterState` to `EcctrlVehicle` with continuous air-water disk immersion mixing (`waterThrottle`, `waterMediumGain`), `boostMultiplier` on `ThrustPropeller`, `torqueRatio * 4 * s * (1 - s)` surface-piercing paddle bite, hydrodynamic keel grip, and helm yaw PD.
- Added `WATER BASIN / 04` and an amphibious twin-screw 4x4 (`Vehicle 4`) to the Speedway example map.

## 2.0.2 - 2026-09-06

- Fixed a bug where ground information only refreshed after releasing and pressing a movement key again.

## 2.0.1 - 2026-08-16

- Improved joystick tracking and removed drag jitter on lower-frame-rate touch devices.
- Added reliable pointer capture, cancellation, and multi-touch handling to the joystick and virtual buttons.
- Reduced touch-control renders, layout reads, and redundant store updates.
