import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import { RigidBody, CuboidCollider } from "@pinkaphant/react-three-rapier";
import { TimeControl } from "../dist/time.js";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

function dropTree(timeProps = {}, ref = createRef()) {
  return physics([
    createElement(TimeControl, { paused: false, timeScale: 1, ...timeProps }),
    createElement(
      RigidBody,
      { ref, position: [0, 10, 0], colliders: false },
      createElement(CuboidCollider, { args: [0.5, 0.5, 0.5] }),
    ),
  ]);
}

test("TimeControl pause freezes Rapier stepping and unpausing resumes it", async () => {
  const ref = createRef();
  const scene = await mount(dropTree({ paused: true }, ref));
  await scene.advance(60);
  assert.equal(ref.current.translation().y, 10, "paused TimeControl never steps Rapier");
  await scene.update(dropTree({ paused: false }, ref));
  await scene.advance(60);
  assert.ok(ref.current.translation().y < 9.5, "physics resumes after unpausing");
  await scene.unmount();
});

test("TimeControl timeScale 0.5 moves a free-falling Rapier body one quarter as far as timeScale 1", async () => {
  async function drop(timeScale) {
    const ref = createRef();
    const scene = await mount(physics([
      createElement(TimeControl, { paused: false, timeScale }),
      createElement(
        RigidBody,
        { ref, position: [0, 10, 0], colliders: false },
        createElement(CuboidCollider, { args: [0.5, 0.5, 0.5] }),
      ),
    ]));
    await scene.advance(60);
    const y = ref.current.translation().y;
    await scene.unmount();
    return 10 - y;
  }
  const full = await drop(1);
  const half = await drop(0.5);
  assert.ok(full > 0.5, "full speed falls");
  const ratio = half / full;
  assert.ok(Math.abs(ratio - 0.25) < 0.01, `expected 0.25 of the drop, got ${ratio}`);
});

test("TimeControl reads a live timeScale ref without re-rendering", async () => {
  const ref = createRef();
  const timeScale = createRef();
  timeScale.current = 0;
  const scene = await mount(physics([
    createElement(TimeControl, { paused: false, timeScale }),
    createElement(
      RigidBody,
      { ref, position: [0, 10, 0], colliders: false },
      createElement(CuboidCollider, { args: [0.5, 0.5, 0.5] }),
    ),
  ]));
  await scene.advance(30);
  assert.equal(ref.current.translation().y, 10, "timeScale ref 0 holds the body");
  timeScale.current = 1;
  await scene.advance(30);
  assert.ok(ref.current.translation().y < 9, "raising the ref resumes the fall");
  await scene.unmount();
});
