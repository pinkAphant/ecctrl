import test from "node:test";
import assert from "node:assert/strict";
import { createRef } from "react";
import { RigidBody, CuboidCollider } from "@pinkaphant/react-three-rapier";
import { Ecctrl } from "../dist/index.js";
import {
  EcctrlAnimationStateController,
  resolveEcctrlAnimationState,
  useEcctrlAnimationStore,
} from "../dist/animation.js";
import { TimeControl } from "../dist/time.js";
import { createElement, mount, physics } from "./helpers/r3f.mjs";

function fakeHandle() {
  const state = { isOnGround: true, isFalling: false, isMoving: false, runActive: false, jumpActive: false };
  const handle = {};
  for (const key in state) {
    Object.defineProperty(handle, key, { get: () => state[key] });
  }
  return { handle, state };
}

test("animation: the default resolver walks the full ground/jump state machine", async () => {
  useEcctrlAnimationStore.getState().setAnimationState("IDLE");
  const { handle, state } = fakeHandle();
  const changes = [];
  const scene = await mount(
    createElement(EcctrlAnimationStateController, {
      ecctrl: { current: handle },
      onChange: (animationState) => changes.push(animationState),
    }),
  );
  const current = () => useEcctrlAnimationStore.getState().animationState;

  await scene.advance(1);
  assert.equal(current(), "IDLE");

  state.isMoving = true;
  state.runActive = true;
  await scene.advance(1);
  assert.equal(current(), "RUN");

  state.runActive = false;
  await scene.advance(1);
  assert.equal(current(), "WALK");

  state.isMoving = false;
  state.jumpActive = true;
  await scene.advance(1);
  assert.equal(current(), "JUMP_START");

  state.jumpActive = false;
  state.isOnGround = false;
  state.isFalling = true;
  await scene.advance(1);
  assert.equal(current(), "JUMP_FALL");

  state.isFalling = false;
  await scene.advance(1);
  assert.equal(current(), "JUMP_IDLE");

  state.isOnGround = true;
  await scene.advance(1);
  assert.equal(current(), "JUMP_LAND");

  await scene.advance(1);
  assert.equal(current(), "IDLE");

  assert.deepEqual(changes, ["RUN", "WALK", "JUMP_START", "JUMP_FALL", "JUMP_IDLE", "JUMP_LAND", "IDLE"]);
  assert.equal(resolveEcctrlAnimationState({ ...state, isOnGround: true, wasOnGround: true, isMoving: true, runActive: true, jumpActive: false }), "RUN");
  await scene.unmount();
});

test("animation: custom resolvers and setAnimationState accept user-defined state names", async () => {
  useEcctrlAnimationStore.getState().setAnimationState("IDLE");
  const { handle } = fakeHandle();
  const changes = [];
  const scene = await mount(
    createElement(EcctrlAnimationStateController, {
      ecctrl: { current: handle },
      resolver: () => "SWIM",
      onChange: (animationState, context) => changes.push({ animationState, handle: context.handle }),
    }),
  );
  await scene.advance(2);
  assert.equal(useEcctrlAnimationStore.getState().animationState, "SWIM");
  assert.equal(changes.length, 1, "onChange fires once per state change");
  assert.equal(changes[0].animationState, "SWIM");
  assert.equal(changes[0].handle, handle);

  useEcctrlAnimationStore.getState().setAnimationState("CLIMB");
  assert.equal(useEcctrlAnimationStore.getState().animationState, "CLIMB");
  await scene.unmount();
  useEcctrlAnimationStore.getState().setAnimationState("IDLE");
});

test("animation: EcctrlAnimationStateController resolves same-frame inputMagnitude and localMoveDir from live Ecctrl", async () => {
  useEcctrlAnimationStore.getState().setAnimationState("IDLE");
  const ecctrlRef = createRef();
  const observed = [];
  const scene = await mount(
    physics(
      [
        createElement(TimeControl, { paused: false, timeScale: 1 }),
        createElement(
          RigidBody,
          { type: "fixed", colliders: false, position: [0, -0.5, 0] },
          createElement(CuboidCollider, { args: [50, 0.5, 50] }),
        ),
        createElement(Ecctrl, { ref: ecctrlRef, lockForward: true }),
        createElement(EcctrlAnimationStateController, {
          ecctrl: ecctrlRef,
          resolver: (ctx) => {
            observed.push({
              mag: ctx.inputMagnitude,
              lx: ctx.localMoveDir.x,
              lz: ctx.localMoveDir.z,
              moving: ctx.isMoving,
            });
            if (!ctx.isMoving) return "IDLE";
            if (ctx.localMoveDir.z < -0.2) return "WALK_BACK";
            return ctx.inputMagnitude < 0.6 ? "CREEP" : "WALK";
          },
        }),
      ],
      { gravity: [0, -9.81, 0] },
    ),
  );

  await scene.advance(60);
  ecctrlRef.current.setMovement({ joystick: { x: 0, y: 0.4 } });
  await scene.advance(1);
  assert.equal(useEcctrlAnimationStore.getState().animationState, "CREEP", "same-frame resolver sees analog 0.4 magnitude on frame 1");
  assert.ok(Math.abs(observed.at(-1).mag - 0.4) < 1e-6);

  await scene.advance(45);
  ecctrlRef.current.setMovement({ joystick: { x: 0, y: -0.75 } });
  await scene.advance(1);
  assert.equal(useEcctrlAnimationStore.getState().animationState, "WALK_BACK", "lockForward negative Y produces negative localMoveDir.z");
  assert.ok(observed.at(-1).lz < -0.5, `expected negative localMoveDir.z, got ${observed.at(-1).lz}`);

  await scene.unmount();
  useEcctrlAnimationStore.getState().setAnimationState("IDLE");
});
