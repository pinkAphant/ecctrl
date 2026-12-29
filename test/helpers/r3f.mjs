globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (cb) => {
  const timer = setTimeout(() => cb(performance.now()), 16);
  return timer.unref?.() ?? timer;
};
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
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
import { getScheduler } from "@react-three/fiber";
import { Physics } from "@pinkaphant/react-three-rapier";
import RAPIER from "@pinkaphant/rapier3d-simd-compat";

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
  await act(async () => {});
  const scheduler = getScheduler();
  let clockMs = (scheduler.loopState.lastTime ?? 0) + 1000;
  let seededRoots = false;
  return {
    renderer,
    // Step the R3F 10 scheduler one exact frame at a time: seed root.lastTickTime on the
    // first call so frame 1 receives the real `delta` instead of a 0-dt warmup tick.
    advance: async (frames, delta = 1 / 60) => {
      await act(async () => {
        scheduler.loopState.lastTime = clockMs;
        if (!seededRoots) {
          seededRoots = true;
          for (const root of scheduler.roots.values()) {
            if (root.lastTickTime === null) root.lastTickTime = clockMs;
          }
        }
        for (let i = 0; i < frames; i++) {
          const dt = Array.isArray(delta) ? (delta[i] ?? delta.at(-1)) : delta;
          clockMs += dt * 1000;
          scheduler.step(clockMs);
        }
      });
    },
    update: next => renderer.update(next),
    unmount: () => renderer.unmount(),
  };
}

export { createElement };
