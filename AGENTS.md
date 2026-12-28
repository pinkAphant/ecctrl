# ecctrl development

Keep `@pinkaphant/ecctrl` aligned with upstream `pmndrs/ecctrl` (Erdong Chen / Poimandres) as modular React Three Fiber 10 (`WebGPURenderer`), `three/webgpu` + `three/tsl` (`NodeMaterial`), and `@react-three/rapier` physics controllers across subpath exports (`.`, `./vehicle`, `./input`, `./animation`, `./gravity`, `./camera`, `./time`, `./curves`, `./leva`, `./utils`, `./all`).

Step physics through `<Physics paused timeStep="vary">` with `<TimeControl />` mounted ahead of controllers, and read or mutate per-frame inputs, handles, and Three.js scratch vectors through refs inside default priority-`0` `useFrame` callbacks. Mount `<EcctrlAnimationStateController />` as a sibling immediately after `<Ecctrl />`.

Keep `EcctrlCameraControls` as a direct Drei `CameraControls` subclass preserving $S^2$ geodesic parallel-transport holonomy across `setUp` and `updateCameraUp()` plus `setEyePosition` / `clearEyePosition` across `update()`. Keep `@pinkaphant/ecctrl/input` scoped to `Joystick`, `VirtualButton`, `useJoystickStore`, `useButtonStore`, brand-neutral W3C Standard Gamepad helpers, and `stepVirtualAxis`.

Run `npm run typecheck`, `npm test`, `npm run build:example`, and `npm run pack:dry` from the repository root before finishing changes.
