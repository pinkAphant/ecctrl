import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import { bakeCurveLUT, evaluateCurveLUT } from "../dist/curves.js";
import { remap, createSlerpVec3 } from "../dist/utils.js";

test("bakeCurveLUT clamps ±π/2 vertical tangents to finite values", () => {
  const lut = bakeCurveLUT(
    [
      { x: 0, y: 0, r_out: Math.PI / 2 },
      { x: 1, y: 1, r_in: -Math.PI / 2 },
    ],
    20,
  );
  assert.equal(lut.samples, 20);
  for (let i = 0; i < lut.lut.length; i++) {
    assert.ok(
      Number.isFinite(lut.lut[i]) && Math.abs(lut.lut[i]) < 1000,
      `lut[${i}] should be bounded away from tan(π/2)=1.63e16 blowup, got ${lut.lut[i]}`,
    );
  }
  const nanSamplesLut = bakeCurveLUT([{ x: 0, y: 0 }, { x: 1, y: 1 }], Number.NaN);
  assert.equal(nanSamplesLut.samples, 50);
  assert.equal(nanSamplesLut.lut.length, 50);
});

test("bakeCurveLUT clamps samples < 2 and floors fractional samples", () => {
  const minLut = bakeCurveLUT(
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    1,
  );
  assert.equal(minLut.samples, 2);
  assert.equal(minLut.lut.length, 2);
  assert.ok(Number.isFinite(minLut.lut[0]));
  assert.ok(Number.isFinite(minLut.lut[1]));

  const fracLut = bakeCurveLUT(
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    2.7,
  );
  assert.equal(fracLut.samples, 2);
  assert.equal(fracLut.lut.length, 2);
});

test("evaluateCurveLUT returns finite value when xMax === xMin or x is NaN", () => {
  const flatLut = bakeCurveLUT(
    [
      { x: 0.5, y: 0.25 },
      { x: 0.5, y: 0.75 },
    ],
    5,
  );
  assert.equal(evaluateCurveLUT(0.5, flatLut), 0.25);

  const normalLut = bakeCurveLUT(
    [
      { x: 0, y: 0.2 },
      { x: 1, y: 0.8 },
    ],
    10,
  );
  assert.ok(Number.isFinite(evaluateCurveLUT(Number.NaN, normalLut)));
  assert.equal(evaluateCurveLUT(Number.NaN, normalLut), normalLut.lut[0]);
});

test("remap guards against inMax === inMin division by zero", () => {
  assert.equal(remap(5, 2, 2, 10, 20), 10);
  assert.equal(remap(0.5, 0, 1, 10, 20), 15);
});

test("createSlerpVec3 handles zero, non-unit, identical, and 180° antiparallel vectors", () => {
  const slerp = createSlerpVec3();

  // Zero vector
  const z = slerp(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0), 0.5);
  assert.equal(z.lengthSq(), 0);

  // Non-unit vectors
  const nu = slerp(new THREE.Vector3(5, 0, 0), new THREE.Vector3(0, 10, 0), 0.5);
  assert.ok(Math.abs(nu.length() - 1) < 1e-6);
  assert.ok(Math.abs(nu.x - Math.SQRT1_2) < 1e-5);
  assert.ok(Math.abs(nu.y - Math.SQRT1_2) < 1e-5);

  // Identical vectors
  const id = slerp(new THREE.Vector3(0, 3, 0), new THREE.Vector3(0, 7, 0), 0.5);
  assert.ok(Math.abs(id.length() - 1) < 1e-6);
  assert.ok(Math.abs(id.y - 1) < 1e-6);

  // 180° antiparallel vectors
  const opp = slerp(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), 0.5);
  assert.ok(Math.abs(opp.length() - 1) < 1e-6);
  assert.ok(Math.abs(opp.y) < 1e-5);
});
