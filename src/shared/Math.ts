/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import * as THREE from "three/webgpu";

export const clamp = THREE.MathUtils.clamp;

export const remap = (
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number
) => {
  if (inMax === inMin) return outMin;
  return ((value - inMin) * (outMax - outMin)) / (inMax - inMin) + outMin;
};

export const dynamicCurve = (
  a: number,
  b: number,
  c: number,
  d: number,
  t: number
) => {
  return (x: number) => a * Math.exp(-Math.pow((x + c) / d, t)) + b;
};

export const createSlerpVec3 = () => {
  const startUnit = new THREE.Vector3();
  const endUnit = new THREE.Vector3();
  const startClone = new THREE.Vector3();
  const relativeVec = new THREE.Vector3();
  const resultVec3 = new THREE.Vector3();

  return (
    start: THREE.Vector3,
    end: THREE.Vector3,
    percent: number,
    refAxis?: THREE.Vector3
  ) => {
    if (start.lengthSq() === 0 || end.lengthSq() === 0) {
      return resultVec3.set(0, 0, 0);
    }
    startUnit.copy(start).normalize();
    endUnit.copy(end).normalize();
    const dot = clamp(startUnit.dot(endUnit), -1, 1);

    if (dot > 0.99999999) {
      return resultVec3.copy(startUnit);
    }

    // When vectors are nearly opposite, find a stable perpendicular vector
    if (Math.abs(dot + 1) < 0.001) {
      // Choose a stable perpendicular axis
      if (refAxis && refAxis.lengthSq() > 0) {
        relativeVec.copy(refAxis).normalize();
        if (Math.abs(relativeVec.dot(startUnit)) >= 0.99) {
          if (Math.abs(startUnit.y) > 0.99) {
            relativeVec.set(1, 0, 0);
          } else if (Math.abs(startUnit.x) > 0.99) {
            relativeVec.set(0, 1, 0);
          } else {
            relativeVec.set(0, 0, 1);
          }
        }
      } else {
        if (Math.abs(startUnit.y) > 0.99) {
          relativeVec.set(1, 0, 0);
        } else if (Math.abs(startUnit.x) > 0.99) {
          relativeVec.set(0, 1, 0);
        } else {
          relativeVec.set(0, 0, 1);
        }
      }
      // Compute orthogonal vector
      relativeVec.cross(startUnit).normalize();
      const theta = Math.PI * percent;
      resultVec3
        .copy(startUnit)
        .multiplyScalar(Math.cos(theta))
        .addScaledVector(relativeVec, Math.sin(theta));
    } else {
      const theta = Math.acos(dot) * percent;
      relativeVec
        .copy(endUnit)
        .sub(startClone.copy(startUnit).multiplyScalar(dot))
        .normalize();
      resultVec3
        .copy(startUnit)
        .multiplyScalar(Math.cos(theta))
        .addScaledVector(relativeVec, Math.sin(theta));
    }

    return resultVec3.normalize();
  };
};
