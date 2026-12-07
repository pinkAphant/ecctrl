import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { bakeCurveLUT, evaluateCurveLUT } from "../dist/curves.js";

const require = createRequire(import.meta.url);
const cjsCurves = require("../dist/curves.cjs");

test("ESM and CJS bundles export matching CurveLUT helpers", () => {
  assert.equal(typeof cjsCurves.bakeCurveLUT, "function");
  assert.equal(typeof cjsCurves.evaluateCurveLUT, "function");
});

test("bakeCurveLUT clamps sample count to at least 2 and produces finite samples", () => {
  const lut1 = bakeCurveLUT(
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    1
  );
  assert.equal(lut1.samples, 2);
  assert.equal(lut1.lut.length, 2);
  assert.equal(evaluateCurveLUT(0.5, lut1), 0.5);

  const lutZero = bakeCurveLUT(
    [
      { x: 0, y: 0.2 },
      { x: 1, y: 0.8 },
    ],
    0
  );
  assert.equal(lutZero.samples, 2);
  assert.ok(Math.abs(evaluateCurveLUT(0.5, lutZero) - 0.5) < 1e-6);
});

test("evaluateCurveLUT guards degenerate xMin === xMax ranges and non-finite inputs", () => {
  const flatRange = bakeCurveLUT(
    [
      { x: 0.5, y: 0.25 },
      { x: 0.5, y: 0.75 },
    ],
    10
  );
  assert.equal(evaluateCurveLUT(0.5, flatRange), flatRange.lut[0]);
  assert.equal(evaluateCurveLUT(Number.NaN, flatRange), flatRange.lut[0]);
  assert.equal(evaluateCurveLUT(Number.POSITIVE_INFINITY, flatRange), flatRange.lut[0]);
});

test("bakeCurveLUT and evaluateCurveLUT clamp endpoints and interpolate smoothly", () => {
  const curve = bakeCurveLUT(
    [
      { x: 1, y: 0.7, r_in: 0 },
      { x: 0, y: 0, r_out: 1.45 },
      { x: 0.25, y: 1, r_in: 0, r_out: 0 },
    ],
    50
  );
  assert.ok(Math.abs(evaluateCurveLUT(-1, curve) - 0) < 1e-6);
  assert.ok(Math.abs(evaluateCurveLUT(2, curve) - 0.7) < 1e-6);
  const peak = evaluateCurveLUT(0.25, curve);
  assert.ok(peak > 0.95 && peak <= 1.0001, `Expected peak near 1, got ${peak}`);
});
