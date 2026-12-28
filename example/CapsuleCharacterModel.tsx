import * as THREE from 'three/webgpu'
import { useEffect, useMemo } from 'react'
import { useGLTF } from '@react-three/drei/webgpu'
import { type GLTF } from 'three-stdlib'
import { type ThreeElements } from '@react-three/fiber'
import { createTslWorldGridMaterial } from './tslMaterials'

export function CapsuleCahracterModel(props: ThreeElements['group']) {
  const { nodes, materials } = useGLTF('/capsule.glb') as unknown as GLTFResult
  const capsuleMaterial = useMemo(
    () => createTslWorldGridMaterial(materials.GridTexture, '#ffffff', { gridScale: 2.0 }),
    [materials.GridTexture]
  )
  useEffect(() => () => capsuleMaterial.dispose(), [capsuleMaterial])

  return (
    <group {...props} dispose={null}>
      <mesh castShadow receiveShadow geometry={nodes.Capsule.geometry} material={capsuleMaterial} />
    </group>
  )
}

useGLTF.preload('/capsule.glb')

type GLTFResult = GLTF & {
  nodes: {
    Capsule: THREE.Mesh
  }
  materials: {
    GridTexture: THREE.MeshStandardMaterial
  }
}