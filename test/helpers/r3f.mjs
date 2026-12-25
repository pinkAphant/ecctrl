globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.self ??= globalThis;
globalThis.ProgressEvent ??= class ProgressEvent extends Event {
  constructor(type, init = {}) {
    super(type);
    Object.assign(this, init);
  }
};
globalThis.DOMRect ??= class DOMRect {
  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.top = y;
    this.left = x;
    this.right = x + width;
    this.bottom = y + height;
  }
};

import { registerHooks } from "node:module";
import { act, createElement } from "react";
import { create } from "@react-three/test-renderer";
import { Physics } from "@react-three/rapier";
import RAPIER from "@dimforge/rapier3d-compat";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "leva/plugin") {
      return nextResolve("leva/plugin/dist/leva-plugin.cjs.js", context);
    }
    return nextResolve(specifier, context);
  },
});

await RAPIER.init();

let physicsSuspendedCacheWarmed = false;

export function physics(children, props = {}) {
  return createElement(
    Physics,
    { gravity: [0, -9.81, 0], paused: true, timeStep: "vary", ...props },
    ...children,
  );
}

export async function mount(element) {
  if (!physicsSuspendedCacheWarmed) {
    physicsSuspendedCacheWarmed = true;
    const warm = await create(createElement(Physics, { paused: true }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
    await warm.unmount();
  }
  const renderer = await create(element);
  return {
    renderer,
    // advanceFrames runs every subscriber for `frames` before the next subscriber,
    // so step one frame at a time to keep TimeControl / controllers interleaved like a real render loop.
    advance: async (frames, delta = 1 / 60) => {
      await act(async () => {
        for (let i = 0; i < frames; i++) await renderer.advanceFrames(1, delta);
      });
    },
    update: next => renderer.update(next),
    unmount: () => renderer.unmount(),
  };
}

export { createElement };
