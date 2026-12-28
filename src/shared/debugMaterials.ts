/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import * as THREE from "three/webgpu";
import {
  abs,
  clamp,
  color,
  dot,
  float,
  mix,
  normalView,
  positionView,
  pow,
} from "three/tsl";

/**
 * Unlit TSL `MeshBasicNodeMaterial` for opaque debug indicators (compiled to WGSL on
 * `WebGPURenderer` and GLSL3 on its WebGL2 fallback).
 */
export function createDebugSolidNodeMaterial(
  hex: THREE.ColorRepresentation,
  side: THREE.Side = THREE.FrontSide
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = side;
  mat.colorNode = color(new THREE.Color(hex));
  return mat;
}

/**
 * Translucent TSL `MeshBasicNodeMaterial` with a subtle view-space Fresnel rim accent so
 * 3D raycast, capsule, wheel, and thrust debug volumes remain readable against bright geometry.
 */
export function createDebugTranslucentNodeMaterial(
  hex: THREE.ColorRepresentation,
  opacity: number,
  side: THREE.Side = THREE.FrontSide
): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = side;
  mat.transparent = true;
  mat.depthWrite = opacity >= 1;

  const baseColor = color(new THREE.Color(hex));
  const ndotv = clamp(abs(dot(normalView, positionView.normalize())), 0.0, 1.0);
  const rim = pow(float(1.0).sub(ndotv), float(2.0));

  mat.colorNode = mix(baseColor, color(0xffffff), rim.mul(float(0.28)));
  mat.opacityNode = clamp(
    float(opacity).add(rim.mul(float((1 - opacity) * 0.35))),
    0.0,
    1.0
  );
  return mat;
}
