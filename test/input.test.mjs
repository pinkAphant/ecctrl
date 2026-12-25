import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_INPUT_BINDINGS,
  DEFAULT_INPUT_TUNING,
  GAMEPAD_BUTTON_INDEX,
  INDEX_TO_GAMEPAD_BUTTON,
  Joystick,
  VirtualButton,
  applyRadialDeadzone,
  createGamepadSnapshot,
  detectGamepadFamily,
  firstPressedGamepadButton,
  isGamepadButtonDown,
  isGamepadButtonPressed,
  isGamepadButtonReleased,
  pollStandardGamepad,
  resolveGamepadButtonMeta,
  stepVirtualAxis,
  useButtonStore,
  useInputStore,
  useJoystickStore,
} from "../dist/input.js";
import { mount } from "./helpers/r3f.mjs";

function makePad(overrides = {}) {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  return {
    id: "Wireless Gamepad (STANDARD GAMEPAD)",
    index: 0,
    connected: true,
    mapping: "standard",
    axes: [0, 0, 0, 0],
    buttons,
    ...overrides,
  };
}

test("input: Joystick and VirtualButton render unique DOM IDs, ReactNode labels, and HTML/ARIA attributes", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      "div",
      null,
      React.createElement(Joystick, { id: "left", floating: true, axis: "x", "aria-label": "Steer" }),
      React.createElement(Joystick, { id: "right", floating: true, "aria-label": "Look" }),
      React.createElement(VirtualButton, {
        id: "fire",
        mode: "hold",
        className: "hud-btn",
        "data-testid": "fire-btn",
        "aria-label": "Fire weapon",
        label: React.createElement("svg", { "data-icon": "reticle" }),
      }),
      React.createElement(VirtualButton, {
        id: "crouch",
        mode: "toggle",
        "aria-label": "Toggle crouch",
        label: "C",
      }),
    ),
  );

  assert.ok(html.includes('id="ecctrl-joystick-left"'), "left joystick has unique wrapper id");
  assert.ok(html.includes('id="ecctrl-joystick-right"'), "right joystick has unique wrapper id");
  assert.ok(html.includes('id="ecctrl-virtual-button-fire"'), "fire button has unique wrapper id");
  assert.ok(html.includes('id="virtual-button-cap-fire"'), "fire button has unique cap id");
  assert.ok(html.includes('data-icon="reticle"'), "VirtualButton renders ReactNode SVG label");
  assert.ok(html.includes('aria-label="Fire weapon"'), "VirtualButton forwards aria-label");
  assert.ok(html.includes('class="hud-btn"'), "VirtualButton forwards className");
  assert.ok(html.includes('data-testid="fire-btn"'), "VirtualButton forwards data-* attributes");
});

test("input: useJoystickStore and useButtonStore isolate state by id and reset cleanly", () => {
  const joy = useJoystickStore.getState();
  joy.setJoystick(0.4, -0.7, "left");
  joy.setJoystick(-0.2, 0.9, "right");
  assert.deepEqual(useJoystickStore.getState().joysticks.left, { active: true, x: 0.4, y: -0.7 });
  assert.deepEqual(useJoystickStore.getState().joysticks.right, { active: true, x: -0.2, y: 0.9 });
  joy.resetJoystick("left");
  assert.deepEqual(useJoystickStore.getState().joysticks.left, { active: false, x: 0, y: 0 });
  assert.deepEqual(useJoystickStore.getState().joysticks.right, { active: true, x: -0.2, y: 0.9 });
  joy.resetJoystick("right");

  const btn = useButtonStore.getState();
  btn.setButtonActive("fire", true);
  btn.setButtonActive("jump", true);
  assert.equal(useButtonStore.getState().buttons.fire, true);
  assert.equal(useButtonStore.getState().buttons.jump, true);
  btn.setButtonActive("fire", false);
  assert.equal(useButtonStore.getState().buttons.fire, false);
  assert.equal(useButtonStore.getState().buttons.jump, true);
  btn.resetAllButtons();
  assert.deepEqual(useButtonStore.getState().buttons, {});
});

test("gamepad: W3C Standard Gamepad 17-button edge masks, triggers, radial deadzone, brand-neutral badges, and virtual axis ramp/snap/decay", () => {
  const out = { x: 1, y: 1 };
  assert.equal(applyRadialDeadzone(0.05, -0.04, 0.12, 1.3, out), out, "reuses output object without allocation");
  assert.deepEqual(out, { x: 0, y: 0 });

  applyRadialDeadzone(0.56, 0, 0.12, 1.0, out);
  assert.ok(Math.abs(out.x - (0.56 - 0.12) / (1 - 0.12)) < 1e-6 && out.y === 0, `linear radial scaling outside deadzone (got ${out.x})`);
  applyRadialDeadzone(1.2, 1.2, 0.12, 1.3, out);
  assert.ok(Math.abs(Math.hypot(out.x, out.y) - 1) < 1e-6, "clamps outer magnitude onto unit circle");

  const snap = createGamepadSnapshot();
  const pad = makePad({ axes: [0, -1, 0.5, 0] });
  for (let i = 0; i < 17; i++) {
    pad.buttons[i] = { pressed: true, value: i === GAMEPAD_BUTTON_INDEX.RT ? 0.75 : i === GAMEPAD_BUTTON_INDEX.LT ? 0.25 : 1 };
  }

  pollStandardGamepad(snap, { getGamepads: () => [pad] });
  assert.equal(snap.connected, true);
  assert.equal(snap.leftStick.y, 1, "negates W3C vertical stick axis so +Y is forward/up");
  assert.equal(snap.rt, 0.75);
  assert.equal(snap.lt, 0.25);
  assert.equal(snap.throttle, 0.5, "computes rt - lt net throttle");
  assert.equal(snap.buttonsDown, (1 << 17) - 1, "all 17 W3C buttons set bits 0..16 in buttonsDown");
  assert.equal(snap.buttonsPressed, (1 << 17) - 1, "all 17 W3C buttons set rising-edge bits 0..16 in buttonsPressed");
  assert.equal(snap.buttonsReleased, 0);
  for (const btnId of INDEX_TO_GAMEPAD_BUTTON) {
    assert.equal(isGamepadButtonDown(snap, btnId), true, `${btnId} is down`);
    assert.equal(isGamepadButtonPressed(snap, btnId), true, `${btnId} rising edge`);
  }
  assert.equal(firstPressedGamepadButton(snap), "A");

  for (let i = 0; i < 16; i++) {
    pad.buttons[i] = { pressed: false, value: 0 };
  }
  pollStandardGamepad(snap, { getGamepads: () => [pad] });
  assert.equal(snap.buttonsDown, 1 << 16, "only Guide bit 16 stays down");
  assert.equal(snap.buttonsPressed, 0, "held Guide does not re-trigger rising edge");
  assert.equal(snap.buttonsReleased, (1 << 16) - 1, "released buttons 0..15 populate buttonsReleased mask");
  assert.ok(!isGamepadButtonDown(snap, "A") && isGamepadButtonReleased(snap, "A"));
  assert.ok(isGamepadButtonDown(snap, "Guide") && !isGamepadButtonReleased(snap, "Guide"));

  assert.equal(detectGamepadFamily("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)"), "symbols");
  assert.equal(resolveGamepadButtonMeta("A", "Wireless Controller (Vendor: 054c)").shortLabel, "✕");
  assert.equal(resolveGamepadButtonMeta("B", "Wireless Controller (Vendor: 054c)").shortLabel, "◯");
  assert.equal(detectGamepadFamily("Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)"), "east-confirm");
  assert.equal(resolveGamepadButtonMeta("A", "Pro Controller (Vendor: 057e)").shortLabel, "B");
  assert.equal(resolveGamepadButtonMeta("Guide", "").shortLabel, "Home", "brand-neutral Home label");
  assert.equal(INDEX_TO_GAMEPAD_BUTTON.length, 17);

  const ramped = stepVirtualAxis(0, 1, 0.1, { sensitivity: 3.0 });
  assert.ok(Math.abs(ramped - 0.3) < 1e-6, `ramps toward +1 at sensitivity * dt (got ${ramped})`);
  const snapped = stepVirtualAxis(0.6, -1, 0.05, { snap: true, sensitivity: 2.0 });
  assert.ok(Math.abs(snapped - -0.1) < 1e-6, `snaps through 0 on direction reversal (got ${snapped})`);
  const decayed = stepVirtualAxis(0.5, 0, 0.05, { gravity: 4.0 });
  assert.ok(Math.abs(decayed - 0.3) < 1e-6, `decays toward 0 at gravity * dt on release (got ${decayed})`);
  assert.equal(stepVirtualAxis(0.1, 0, 0.05, { gravity: 4.0 }), 0, "clamps cleanly to 0 without overshooting");
});

test("input store: brand-neutral gamepad bindings, conflicts, swaps, reset, and storage migration", () => {
  const store = useInputStore.getState();
  store.resetBindings();
  assert.deepEqual(useInputStore.getState().tuning, DEFAULT_INPUT_TUNING);
  assert.equal(DEFAULT_INPUT_BINDINGS["vehicle.throttle"].kbm, "KeyW");
  assert.equal(DEFAULT_INPUT_BINDINGS["flight.collectiveUp"].gamepad, "RT");

  store.setBinding("vehicle.throttle", "kbm", "KeyI");
  assert.equal(useInputStore.getState().bindings["vehicle.throttle"].kbm, "KeyI");
  assert.equal(useInputStore.getState().findConflict("vehicle.reverse", "kbm", "KeyI"), "vehicle.throttle");
  assert.equal(useInputStore.getState().findConflict("foot.jump", "kbm", "KeyI"), null);

  useInputStore.getState().swapBinding("vehicle.throttle", "vehicle.reverse", "kbm");
  assert.equal(useInputStore.getState().bindings["vehicle.throttle"].kbm, "KeyS");
  assert.equal(useInputStore.getState().bindings["vehicle.reverse"].kbm, "KeyI");

  useInputStore.getState().setModality("gamepad");
  useInputStore.getState().setGamepadStatus(true, "Standard Wireless Controller");
  assert.equal(useInputStore.getState().modality, "gamepad");
  assert.equal(useInputStore.getState().gamepadId, "Standard Wireless Controller");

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
    useInputStore.getState().resetBindings();
    useInputStore.getState().setTuning({ lookSensitivity: 2, touchVehicleMode: "stick" });
    useInputStore.getState().saveToStorage("ecctrl:test");
    useInputStore.getState().resetBindings();
    assert.equal(useInputStore.getState().loadFromStorage("ecctrl:test"), true);
    assert.equal(useInputStore.getState().tuning.lookSensitivity, 2);
    assert.equal(useInputStore.getState().tuning.touchVehicleMode, "stick");

    memory.set("ecctrl:test", JSON.stringify({ bindings: { "foot.jump": { kbm: "KeyJ", xbox: "Y" } } }));
    assert.equal(useInputStore.getState().loadFromStorage("ecctrl:test"), true);
    assert.equal(useInputStore.getState().bindings["foot.jump"].gamepad, "Y");
  } finally {
    useInputStore.getState().resetBindings();
    useInputStore.getState().setModality("kbm");
    useInputStore.getState().setGamepadStatus(false, "");
    globalThis.window = previousWindow;
  }
});

test("input: useJoystickStore short-circuits no-op setJoystick/resetJoystick, useInputStore persists 'look' mode, and Joystick preserves mid-drag styles + sprint-lock hysteresis", async () => {
  const { act } = await import("react");
  const { extend } = await import("@react-three/fiber");

  const joy = useJoystickStore.getState();
  joy.setJoystick(0.3, -0.5, "noopCheck");
  let notifications = 0;
  const unsub = useJoystickStore.subscribe(() => {
    notifications += 1;
  });
  const s1 = useJoystickStore.getState();
  joy.setJoystick(0.3, -0.5, "noopCheck");
  assert.equal(useJoystickStore.getState(), s1, "unchanged setJoystick preserves store state reference");
  assert.equal(notifications, 0, "unchanged setJoystick fires zero notifications");
  joy.resetJoystick("noopCheck");
  assert.equal(notifications, 1);
  const s2 = useJoystickStore.getState();
  joy.resetJoystick("noopCheck");
  joy.setJoystick(0, -0, "noopCheck");
  assert.equal(useJoystickStore.getState(), s2, "redundant resetJoystick / zero setJoystick preserves store state reference");
  assert.equal(notifications, 1, "redundant resetJoystick fires zero notifications");
  unsub();

  const memory = new Map();
  const prevWin = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (memory.has(k) ? memory.get(k) : null),
      setItem: (k, v) => memory.set(k, v),
    },
  };
  try {
    const store = useInputStore.getState();
    store.setTuning({ touchVehicleMode: "look" });
    store.saveToStorage("ecctrl:test-look");
    store.setTuning({ touchVehicleMode: "slider" });
    assert.equal(store.loadFromStorage("ecctrl:test-look"), true);
    assert.equal(useInputStore.getState().tuning.touchVehicleMode, "look");
    assert.equal(useInputStore.getState().bindings["foot.jump"].xbox, useInputStore.getState().bindings["foot.jump"].gamepad);
  } finally {
    useInputStore.getState().resetBindings();
    globalThis.window = prevWin;
  }

  class MockDiv {
    constructor() {
      this.isObject3D = true;
      this.id = "";
      this.parent = null;
      this.children = [];
      this._style = {};
    }
    add(...objs) {
      for (const obj of objs) {
        obj.parent = this;
        this.children.push(obj);
      }
      return this;
    }
    remove(...objs) {
      for (const obj of objs) {
        const idx = this.children.indexOf(obj);
        if (idx >= 0) {
          this.children.splice(idx, 1);
          obj.parent = null;
        }
      }
      return this;
    }
    removeFromParent() {
      if (this.parent) this.parent.remove(this);
      return this;
    }
    dispatchEvent() {}
    traverse(cb) {
      cb(this);
      for (const c of this.children) c.traverse?.(cb);
    }
    updateMatrixWorld() {}
    set style(next) {
      if (next && typeof next === "object" && next !== this._style) {
        this._style = { ...next };
      }
    }
    get style() {
      return this._style;
    }
    getBoundingClientRect() {
      return { left: 10, top: 20, width: 200, height: 200 };
    }
    setPointerCapture() {}
  }
  extend({ Div: MockDiv });

  const moves = [];
  const renderJoy = (cls) =>
    React.createElement(Joystick, {
      id: "hyst",
      floating: true,
      joystickMaxRadius: 50,
      sprintLockRatio: 1.1,
      className: cls,
      onMove: (x, y, locked) => moves.push({ x, y, locked }),
    });

  const scene = await mount(renderJoy("v1"));
  const wrapperNode = scene.renderer.scene.children[0];
  const wrapperInst = wrapperNode.instance;
  const baseInst = wrapperInst.children[0];
  const knobInst = baseInst.children[0];
  const ev = (clientX, clientY) => ({
    pointerId: 3,
    clientX,
    clientY,
    currentTarget: wrapperInst,
    preventDefault() {},
    stopPropagation() {},
  });

  await act(async () => {
    wrapperNode.props.onPointerDown(ev(80, 120));
    wrapperNode.props.onPointerMove(ev(80, 120 - 58));
  });
  assert.equal(moves.at(-1).locked, true, "latches above sprintLockRatio * R");

  await act(async () => {
    wrapperNode.props.onPointerMove(ev(80, 120 - 34));
  });
  assert.equal(moves.at(-1).locked, true, "holds sprint lock down to 0.65 * R");
  const heldTransform = knobInst.style.transform;

  await scene.update(renderJoy("v2"));
  assert.equal(knobInst.style.transition, "none", "preserves transition=none across re-render while held");
  assert.equal(knobInst.style.transform, heldTransform, "preserves knob transform across re-render while held");
  assert.equal(baseInst.style.left, "70px", "preserves floating left across re-render while held");
  assert.equal(baseInst.style.top, "100px", "preserves floating top across re-render while held");

  await act(async () => {
    wrapperNode.props.onPointerMove(ev(80, 120 - 25));
  });
  assert.equal(moves.at(-1).locked, false, "releases sprint lock below 0.65 * R");

  await act(async () => {
    wrapperNode.props.onPointerUp(ev(80, 95));
  });
  await scene.unmount();
});
