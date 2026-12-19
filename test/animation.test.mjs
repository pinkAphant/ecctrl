import test from "node:test";
import assert from "node:assert/strict";
import {
  EcctrlAnimationStateController,
  resolveEcctrlAnimationState,
  useEcctrlAnimationStore,
} from "../dist/animation.js";
import { createElement, mount } from "./helpers/r3f.mjs";

function fakeHandle() {
  const state = { isOnGround: true, isFalling: false, isMoving: false, runActive: false, jumpActive: false };
  const handle = {};
  for (const key of Object.keys(state)) {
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
