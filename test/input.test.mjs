import test from "node:test";
import assert from "node:assert/strict";
import {
  INDEX_TO_XBOX_BUTTON,
  XBOX_BUTTON_INDEX,
  XBOX_BUTTON_META,
  applyRadialDeadzone,
  createGamepadSnapshot,
  firstPressedXboxButton,
  isXboxButtonDown,
  isXboxButtonPressed,
  isXboxButtonReleased,
  pollStandardGamepad,
  DEFAULT_INPUT_BINDINGS,
  DEFAULT_INPUT_TUNING,
  useInputStore,
} from "../dist/input.js";

const close = (actual, expected, eps, msg) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${msg}: expected ${expected} +/- ${eps}, got ${actual}`);

function makePad(overrides = {}) {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  return {
    id: "Xbox Wireless Controller",
    index: 0,
    connected: true,
    mapping: "standard",
    axes: [0, 0, 0, 0],
    buttons,
    ...overrides,
  };
}

test("gamepad: radial deadzone is radial, scaled by the response curve, and allocation-free with out", () => {
  assert.deepEqual(applyRadialDeadzone(0.05, 0.05), { x: 0, y: 0 });
  // 0.1 on each axis is under a per-axis deadzone but over the radial one.
  const diagonal = applyRadialDeadzone(0.1, 0.1);
  assert.ok(Math.hypot(diagonal.x, diagonal.y) > 0, "diagonal is not killed by a per-axis deadzone");
  close(diagonal.x, diagonal.y, 1e-12, "direction preserved");
  const full = applyRadialDeadzone(0.6, 0.8);
  close(full.x, 0.6, 1e-9, "full deflection x");
  close(full.y, 0.8, 1e-9, "full deflection y");
  const out = { x: 1, y: 1 };
  const returned = applyRadialDeadzone(0, 0, 0.12, 1.3, out);
  assert.equal(returned, out, "out object is reused");
  assert.deepEqual(out, { x: 0, y: 0 });
  const nan = applyRadialDeadzone(NaN, 0.5);
  assert.equal(nan.x, 0, "NaN axis is treated as zero");
  assert.ok(nan.y > 0, "the other axis still responds");
});

test("gamepad: pollStandardGamepad maps axes, triggers, button masks and edge transitions", () => {
  const pad = makePad({ axes: [0.5, -0.5, -0.25, 0.75] });
  pad.buttons[0] = { pressed: true, value: 1 }; // A
  pad.buttons[6] = { pressed: false, value: 0.25 }; // LT
  pad.buttons[7] = { pressed: true, value: 0.9 }; // RT
  const snapshot = pollStandardGamepad(createGamepadSnapshot(), { getGamepads: () => [pad] });
  assert.equal(snapshot.connected, true);
  assert.equal(snapshot.rawLeftStick.y, 0.5, "W3C Y is negated to +Y forward");
  assert.equal(snapshot.rawRightStick.y, -0.75);
  assert.ok(snapshot.leftStick.y > 0 && snapshot.leftStick.x > 0, "deadzone keeps the stick direction");
  close(snapshot.lt, 0.25, 1e-12, "left trigger");
  close(snapshot.rt, 0.9, 1e-12, "right trigger");
  close(snapshot.throttle, 0.65, 1e-12, "net throttle rt - lt");
  assert.ok(isXboxButtonDown(snapshot, "A"));
  assert.ok(isXboxButtonPressed(snapshot, "A"), "A pressed on the first frame");
  assert.ok(!isXboxButtonDown(snapshot, "B"));
  assert.equal(firstPressedXboxButton(snapshot), "A");
  assert.equal(snapshot.woke, true);

  const held = pollStandardGamepad(snapshot, { getGamepads: () => [pad] });
  assert.equal(held.buttonsPressed, 0, "held button is not re-pressed");
  assert.equal(held.buttonsReleased, 0);

  const releasedPad = makePad();
  const released = pollStandardGamepad(held, { getGamepads: () => [releasedPad] });
  assert.ok(isXboxButtonReleased(released, "A"), "A released edge");
  assert.ok(!isXboxButtonDown(released, "A"));
  assert.equal(firstPressedXboxButton(released), null);

  const gone = pollStandardGamepad(released, { getGamepads: () => [null] });
  assert.equal(gone.connected, false);
  assert.equal(gone.throttle, 0);
  assert.equal(gone.woke, false);
});

test("gamepad: preferredIndex picks a specific controller and metadata tables stay consistent", () => {
  const a = makePad({ index: 0, id: "Pad A" });
  const b = makePad({ index: 1, id: "Pad B" });
  const picked = pollStandardGamepad(createGamepadSnapshot(), {
    preferredIndex: 1,
    getGamepads: () => [null, b, a],
  });
  assert.equal(picked.id, "Pad B");
  assert.equal(picked.index, 1);

  assert.equal(INDEX_TO_XBOX_BUTTON.length, 17);
  for (const [id, index] of Object.entries(XBOX_BUTTON_INDEX)) {
    assert.equal(XBOX_BUTTON_META[id].index, index);
    assert.equal(INDEX_TO_XBOX_BUTTON[index], id);
  }
});

test("input store: bindings, conflicts, swaps and reset behave like the default config", () => {
  const store = useInputStore.getState();
  assert.deepEqual(store.tuning, DEFAULT_INPUT_TUNING);
  assert.equal(DEFAULT_INPUT_TUNING.touchVehicleMode, "split");
  assert.equal(DEFAULT_INPUT_BINDINGS["vehicle.throttle"].kbm, "KeyW");
  assert.equal(DEFAULT_INPUT_BINDINGS["flight.collectiveUp"].xbox, "RT");

  store.setBinding("vehicle.throttle", "kbm", "KeyI");
  assert.equal(useInputStore.getState().bindings["vehicle.throttle"].kbm, "KeyI");
  assert.equal(useInputStore.getState().findConflict("vehicle.reverse", "kbm", "KeyI"), "vehicle.throttle");
  assert.equal(useInputStore.getState().findConflict("foot.jump", "kbm", "KeyI"), null, "other contexts do not conflict");
  assert.equal(useInputStore.getState().findConflict("vehicle.reverse", "kbm", "BracketLeft"), "hud.slotPrev", "hud conflicts globally");

  useInputStore.getState().swapBinding("vehicle.throttle", "vehicle.reverse", "kbm");
  assert.equal(useInputStore.getState().bindings["vehicle.throttle"].kbm, "KeyS");
  assert.equal(useInputStore.getState().bindings["vehicle.reverse"].kbm, "KeyI");

  useInputStore.getState().registerBindings(
    { "vehicle.lights": { kbm: "KeyL", xbox: "DPadUp" } },
    false,
  );
  assert.equal(useInputStore.getState().bindings["vehicle.lights"].kbm, "KeyL");
  useInputStore.getState().registerBindings(
    { "vehicle.lights": { kbm: "KeyK", xbox: "DPadUp" } },
    false,
  );
  assert.equal(useInputStore.getState().bindings["vehicle.lights"].kbm, "KeyL", "no overwrite by default");
  useInputStore.getState().registerBindings(
    { "vehicle.lights": { kbm: "KeyK", xbox: "DPadUp" } },
    true,
  );
  assert.equal(useInputStore.getState().bindings["vehicle.lights"].kbm, "KeyK", "overwrite when asked");

  useInputStore.getState().resetBindings();
  assert.equal(useInputStore.getState().bindings["vehicle.throttle"].kbm, "KeyW");
  assert.equal(useInputStore.getState().bindings["vehicle.lights"].kbm, "KeyK", "custom defaults survive reset");
  useInputStore.getState().setModality("xbox");
  useInputStore.getState().setGamepadStatus(true, "Xbox Pad");
  assert.equal(useInputStore.getState().modality, "xbox");
  assert.equal(useInputStore.getState().gamepadId, "Xbox Pad");
});

test("input store: tuning and bindings round-trip through localStorage and reject junk", () => {
  const memory = new Map();
  const previousWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (key) => (memory.has(key) ? memory.get(key) : null),
      setItem: (key, value) => memory.set(key, value),
      removeItem: (key) => memory.delete(key),
    },
  };
  try {
    useInputStore.getState().setTuning({ ...DEFAULT_INPUT_TUNING, lookSensitivity: 2, touchVehicleMode: "stick" });
    useInputStore.getState().saveToStorage("ecctrl:test");
    useInputStore.getState().setTuning({ ...DEFAULT_INPUT_TUNING });
    assert.equal(useInputStore.getState().loadFromStorage("ecctrl:test"), true);
    assert.equal(useInputStore.getState().tuning.lookSensitivity, 2);
    assert.equal(useInputStore.getState().tuning.touchVehicleMode, "stick");

    memory.set("ecctrl:test", "not json");
    assert.equal(useInputStore.getState().loadFromStorage("ecctrl:test"), false);

    memory.set("ecctrl:test", JSON.stringify({ bindings: { bad: { kbm: 5 } }, tuning: { deadzone: "x" } }));
    assert.equal(useInputStore.getState().loadFromStorage("ecctrl:test"), true);
    assert.equal(useInputStore.getState().tuning.lookSensitivity, 2, "invalid fields are ignored");
  } finally {
    useInputStore.getState().setTuning({ ...DEFAULT_INPUT_TUNING });
    globalThis.window = previousWindow;
  }
});
