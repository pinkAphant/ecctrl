# `@pinkaphant/ecctrl` (`ecctrl`) — Agent & Contributor Guide

- **Canonical Source Contract (`2.0.4-beta.13`)**: `src/` is `pmndrs/ecctrl` extended with `waterConfig` + `setWaterState` on `EcctrlVehicle` (air-water immersion mixing, `4*s*(1-s)` paddle bite, keel grip, helm yaw PD), `boostMultiplier` on `ThrustPropeller`, and the Mile High Speedway example (`example/map/SpeedwayMap.tsx` with `WATER BASIN / 04`, `'98 Crown Vic`, and `Amphibious Twin-Screw` `Vehicle 4`). Do NOT revert these additions.
- **Target Runtime Stack**: `"@dimforge/rapier3d-compat": "0.19.2"`, `"@react-three/rapier": "^2.2.0"`, `"@react-three/fiber": "^9.6.1"`, and `"three": "0.184.0"`.
- **Build & OIDC Publishing**: Run `npm run typecheck && npm run build` (`vite build && tsc`) and publish via GitHub Actions OIDC Trusted Publishing ([.github/workflows/publish.yml](./.github/workflows/publish.yml)).
