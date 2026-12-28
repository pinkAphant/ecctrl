import * as THREE from "three/webgpu";
import {
  abs,
  clamp,
  color,
  dot,
  float,
  fract,
  fwidth,
  max,
  mix,
  normalWorld,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uv,
  vec3,
} from "three/tsl";

/**
 * Upgrades a standard GLTF surface material into a `MeshStandardNodeMaterial` layered with
 * a world-space, screen-derivative (`fwidth`) anti-aliased metric grid in TSL.
 */
export function createTslWorldGridMaterial(
  source: THREE.MeshStandardMaterial,
  tintHex: THREE.ColorRepresentation,
  options?: {
    transparent?: boolean;
    opacity?: number;
    gridScale?: number;
    lineContrast?: number;
  }
): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.side = THREE.FrontSide;
  mat.roughness = source.roughness ?? 0.65;
  mat.metalness = source.metalness ?? 0.08;
  if (options?.transparent) {
    mat.transparent = true;
    mat.opacity = options.opacity ?? 1;
  }

  const tint = color(new THREE.Color(tintHex));
  const baseSample = source.map ? texture(source.map, uv()).rgb.mul(tint) : tint;

  // Triplanar-style world-axis selection so vertical walls & ramps keep crisp 1m / 5m TSL grid lines.
  const nAbs = abs(normalWorld);
  const useXZ = nAbs.y.greaterThanEqual(max(nAbs.x, nAbs.z));
  const useXY = nAbs.z.greaterThanEqual(nAbs.x);
  const planarUV = useXZ.select(
    positionWorld.xz,
    useXY.select(positionWorld.xy, positionWorld.yz)
  );

  const scale = float(options?.gridScale ?? 1.0);
  const pMinor = planarUV.mul(scale);
  const fwMinor = max(fwidth(pMinor), float(1e-4));
  const distMinor = abs(fract(pMinor.sub(0.5)).sub(0.5)).div(fwMinor);
  const lineMinor = float(1.0).sub(
    clamp( distMinor.x.min(distMinor.y), 0.0, 1.0 )
  );

  const pMajor = pMinor.mul(0.2);
  const fwMajor = max(fwidth(pMajor), float(1e-4));
  const distMajor = abs(fract(pMajor.sub(0.5)).sub(0.5)).div(fwMajor);
  const lineMajor = float(1.0).sub(
    clamp( distMajor.x.min(distMajor.y), 0.0, 1.0 )
  );

  const contrast = float(options?.lineContrast ?? 0.16);
  const gridFactor = clamp(
    lineMinor.mul(0.45).max(lineMajor).mul(contrast),
    0.0,
    0.45
  );

  mat.colorNode = mix(baseSample, baseSample.mul(0.52), gridFactor);
  mat.roughnessNode = clamp(
    float(mat.roughness).sub(lineMajor.mul(0.12)),
    0.15,
    1.0
  );
  return mat;
}

/**
 * Procedural TSL atmospheric sky dome (`MeshBasicNodeMaterial`, `BackSide`) with Rayleigh-style
 * zenith/horizon gradient, ground bounce tint, and soft solar disc + Mie halo.
 */
export function createTslSkyDomeMaterial(
  sunDirection: THREE.Vector3
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.depthWrite = false;

  const dir = positionWorld.normalize();
  const sunDir = vec3(sunDirection.x, sunDirection.y, sunDirection.z).normalize();

  const upFactor = clamp(dir.y, -1.0, 1.0);
  const zenith = color("#4d84d8");
  const horizon = color("#dbeafe");
  const nadir = color("#b6c6dc");

  const upperSky = mix(
    horizon,
    zenith,
    pow(clamp(upFactor, 0.0, 1.0), float(0.55))
  );
  const baseSky = mix(
    nadir,
    upperSky,
    smoothstep(float(-0.22), float(0.06), upFactor)
  );

  const sunCos = clamp(dot(dir, sunDir), 0.0, 1.0);
  const mieHalo = pow(sunCos, float(18.0)).mul(0.28);
  const sunDisc = smoothstep(float(0.9985), float(0.9997), sunCos).mul(0.85);

  mat.colorNode = baseSky.add(color("#fff5d6").mul(mieHalo.add(sunDisc)));
  return mat;
}
