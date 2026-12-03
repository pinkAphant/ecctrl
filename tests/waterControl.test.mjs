import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  DEFAULT_WATER_CONFIG,
  submersionGate,
  surfacePaddleFactor,
  waterMediumGain,
  waterThrottle,
  waterYawError,
} from "../dist/vehicle.js";

const require = createRequire(import.meta.url);
const cjsVehicle = require("../dist/vehicle.cjs");

test("ESM and CJS bundles export matching water propulsion primitives", () => {
  assert.equal(typeof cjsVehicle.waterThrottle, "function");
  assert.deepEqual(cjsVehicle.DEFAULT_WATER_CONFIG, DEFAULT_WATER_CONFIG);
});

test("waterThrottle dry-gates marine screws in air, ramps cleanly, and caps reverse", () => {
  assert.equal(waterThrottle({ throttle: 1 }, 0, DEFAULT_WATER_CONFIG), 0);
  assert.equal(waterThrottle({ throttle: 1 }, 0.01, DEFAULT_WATER_CONFIG), 0);
  assert.equal(waterThrottle({ throttle: 1 }, 1, DEFAULT_WATER_CONFIG), 1);
  assert.equal(waterThrottle({ throttle: -1 }, 1, DEFAULT_WATER_CONFIG), -0.3);

  const mid = waterThrottle({ forward: true }, 0.135, DEFAULT_WATER_CONFIG);
  assert.ok(mid > 0.45 && mid < 0.55, `Expected ~0.5 mid-ramp throttle, got ${mid}`);
});

test("air-water hybrid mixer blends airThrustScale smoothly with disk submersion", () => {
  const hybrid = { ...DEFAULT_WATER_CONFIG, airThrustScale: 0.25 };
  assert.equal(waterMediumGain(0, hybrid), 0.25);
  assert.equal(waterMediumGain(1, hybrid), 1.0);
  const halfWet = submersionGate(0.135, hybrid);
  assert.ok(Math.abs(waterMediumGain(0.135, hybrid) - (0.25 + 0.75 * halfWet)) < 1e-9);
});

test("surfacePaddleFactor vanishes in pure air or full immersion and peaks at s = 0.5", () => {
  assert.equal(surfacePaddleFactor(0), 0);
  assert.equal(surfacePaddleFactor(1), 0);
  assert.equal(surfacePaddleFactor(0.5), 1);
  assert.ok(Math.abs(surfacePaddleFactor(0.25) - surfacePaddleFactor(0.75)) < 1e-12);
});

test("waterYawError is zero out of water and tracks helm steer when submerged", () => {
  assert.equal(waterYawError({ steerLeft: true }, 0, 0, DEFAULT_WATER_CONFIG), 0);
  const posErr = waterYawError({ steerLeft: true }, 0, 0.5, DEFAULT_WATER_CONFIG);
  assert.ok(posErr > 1.4 && posErr <= 1.5);
  const damped = waterYawError({ steerLeft: false }, 1.0, 0.5, DEFAULT_WATER_CONFIG);
  assert.equal(damped, -1.0);
});
