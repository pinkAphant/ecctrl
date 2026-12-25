import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as inputModule from "../dist/input.js";
import { Joystick, VirtualButton, useButtonStore, useJoystickStore } from "../dist/input.js";

test("input: exports only Joystick, VirtualButton, useJoystickStore, and useButtonStore without vendor gamepad bloat", () => {
  assert.deepEqual(
    Object.keys(inputModule).sort(),
    ["Joystick", "VirtualButton", "useButtonStore", "useJoystickStore"],
  );
});

test("input: Joystick and VirtualButton render unique DOM IDs, ReactNode labels, and ARIA attributes", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      "div",
      null,
      React.createElement(Joystick, { id: "left", floating: true, axis: "x", "aria-label": "Steer" }),
      React.createElement(Joystick, { id: "right", floating: true, "aria-label": "Look" }),
      React.createElement(VirtualButton, {
        id: "fire",
        mode: "hold",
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
