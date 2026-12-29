import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three/webgpu";
import { CuboidCollider } from "@pinkaphant/react-three-rapier";
import { createElement, mount, physics } from "./helpers/r3f.mjs";
import { Ecctrl } from "../dist/index.js";
import { TimeControl } from "../dist/time.js";
import { EcctrlVehicle, ShapeCastWheel, ThrustPropeller } from "../dist/vehicle.js";
import {
  createDebugSolidNodeMaterial,
  createDebugTranslucentNodeMaterial,
} from "../dist/utils.js";

test("TSL debug NodeMaterials initialize colorNode/opacityNode and mount cleanly on R3F 10 WebGPU", async () => {
  const solid = createDebugSolidNodeMaterial(0x00ffff, THREE.DoubleSide);
  const translucent = createDebugTranslucentNodeMaterial(0xaa44ff, 0.5, THREE.DoubleSide);

  assert.ok(solid instanceof THREE.MeshBasicNodeMaterial);
  assert.ok(translucent instanceof THREE.MeshBasicNodeMaterial);
  assert.ok(solid.colorNode !== null);
  assert.ok(translucent.colorNode !== null);
  assert.ok(translucent.opacityNode !== null);
  assert.equal(translucent.transparent, true);

  solid.dispose();
  translucent.dispose();

  const h = await mount(
    physics([
      createElement(TimeControl, { key: "tc" }),
      createElement(Ecctrl, { key: "char", debug: true, position: [0, 2, 0] }),
      createElement(
        EcctrlVehicle,
        { key: "veh", debug: true, position: [4, 2, 0] },
        createElement(CuboidCollider, { args: [0.5, 0.25, 1.0] }),
        createElement(ShapeCastWheel, { debug: true, position: [0.5, -0.2, 0.8] }),
        createElement(ThrustPropeller, { debug: true, position: [0, 0.3, 0] })
      ),
    ])
  );

  await h.advance(3);

  let nodeMatCount = 0;
  function walk(item) {
    if (!item) return;
    const inst = item.instance;
    if (inst?.material instanceof THREE.MeshBasicNodeMaterial) {
      nodeMatCount++;
      assert.ok(inst.material.colorNode !== null);
    }
    for (const child of item.allChildren ?? []) walk(child);
  }
  for (const top of h.renderer.scene.allChildren ?? []) walk(top);
  assert.ok(nodeMatCount >= 6, `expected >= 6 TSL MeshBasicNodeMaterials, found ${nodeMatCount}`);

  await h.unmount();
});
