# `@pinkaphant/ecctrl` (`ecctrl`) — Agent & Contributor Guide

- **Canonical Source Contract (`2.0.4-beta.14`)**: `src/` is `pmndrs/ecctrl` extended with `waterConfig` + `setWaterState` on `EcctrlVehicle` (air-water immersion mixing, `4*s*(1-s)` paddle bite, keel grip, helm yaw PD), `boostMultiplier` on `ThrustPropeller`, controller/wheel/propeller/curve bug fixes, and the Mile High Speedway example (`example/map/SpeedwayMap.tsx` with `WATER BASIN / 04`, `'98 Crown Vic`, and `Amphibious Twin-Screw` `Vehicle 4`). Do NOT revert these additions.
- **Physics Timestep Contract**: Always pair Ecctrl controllers with `<Physics timeStep="vary">` (and `paused` when using `TimeControl`) because controllers run in R3F's `useFrame` and scale impulses using `world.timestep`.
- **Target Runtime Stack**: `"@dimforge/rapier3d-compat": "0.19.2"`, `"@react-three/rapier": "^2.2.0"`, `"@react-three/fiber": "^9.6.1"`, and `"three": "0.184.0"`.
- **Build & OIDC Publishing**: Run `npm run typecheck && npm run build` (`vite build && tsc`) and publish via GitHub Actions OIDC Trusted Publishing ([.github/workflows/publish.yml](./.github/workflows/publish.yml)).
