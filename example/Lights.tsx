import * as THREE from "three/webgpu";
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { createTslSkyDomeMaterial } from "./tslMaterials";

const SUN_OFFSET = new THREE.Vector3(42, 84, 32);
const SUN_DIR = SUN_OFFSET.clone().normalize();
const LIGHT_UP = new THREE.Vector3(0, 1, 0);
const FRUSTUM_HALF = 28;
const SHADOW_MAP_SIZE = 2048;
const TEXEL_WORLD_SIZE = (FRUSTUM_HALF * 2) / SHADOW_MAP_SIZE;

const _lightRight = new THREE.Vector3().crossVectors(LIGHT_UP, SUN_DIR).normalize();
const _lightOrthoUp = new THREE.Vector3().crossVectors(SUN_DIR, _lightRight).normalize();
const _focus = new THREE.Vector3();
const _forward = new THREE.Vector3();

export default function Lights() {
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const camera = useThree((s) => s.camera);
  const skyMaterial = useMemo(() => createTslSkyDomeMaterial(SUN_DIR), []);
  useEffect(() => () => skyMaterial.dispose(), [skyMaterial]);

  useFrame(() => {
    const light = lightRef.current;
    if (!light) return;

    // Center shadow frustum slightly ahead of the camera and snap to light-space texel grid so shadow edges never swim.
    camera.getWorldDirection(_forward);
    _focus.copy(camera.position).addScaledVector(_forward, 6);

    const u = Math.round(_focus.dot(_lightRight) / TEXEL_WORLD_SIZE) * TEXEL_WORLD_SIZE;
    const v = Math.round(_focus.dot(_lightOrthoUp) / TEXEL_WORLD_SIZE) * TEXEL_WORLD_SIZE;
    const w = Math.round(_focus.dot(SUN_DIR) / 0.5) * 0.5;

    _focus
      .set(0, 0, 0)
      .addScaledVector(_lightRight, u)
      .addScaledVector(_lightOrthoUp, v)
      .addScaledVector(SUN_DIR, w);

    light.target.position.copy(_focus);
    light.target.updateMatrixWorld();
    light.position.copy(_focus).add(SUN_OFFSET);
  });

  return (
    <>
      <directionalLight
        ref={lightRef}
        castShadow
        position={[42, 84, -28]}
        intensity={2.2}
        shadow-mapSize={[SHADOW_MAP_SIZE, SHADOW_MAP_SIZE]}
        shadow-bias={-0.00015}
        shadow-normalBias={0.025}
      >
        <orthographicCamera
          attach="shadow-camera"
          args={[-FRUSTUM_HALF, FRUSTUM_HALF, FRUSTUM_HALF, -FRUSTUM_HALF, 5, 180]}
        />
      </directionalLight>
      <hemisphereLight intensity={1.15} groundColor="#d9e7ff" color="#ffffff" />
      <mesh scale={650} frustumCulled={false} renderOrder={-1}>
        <sphereGeometry args={[1, 32, 20]} />
        <primitive object={skyMaterial} attach="material" />
      </mesh>
    </>
  );
}
