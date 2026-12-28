/*!
 * Ecctrl
 * https://github.com/pmndrs/ecctrl
 *
 * SPDX-FileCopyrightText: 2023-2026 Erdong Chen
 * SPDX-License-Identifier: MIT
 */

import type * as THREE from "three/webgpu";
import type { EcctrlHandle } from "../Ecctrl";

/** States emitted by the default resolver. */
export type EcctrlDefaultAnimationState =
  | "IDLE"
  | "WALK"
  | "RUN"
  | "JUMP_START"
  | "JUMP_IDLE"
  | "JUMP_FALL"
  | "JUMP_LAND";

/** Any state name. The default resolver emits EcctrlDefaultAnimationState; custom resolvers may return any string. */
export type EcctrlAnimationState = EcctrlDefaultAnimationState | (string & {});

export interface EcctrlAnimationStateContext {
  readonly handle: EcctrlHandle;
  readonly isOnGround: boolean;
  readonly wasOnGround: boolean;
  readonly isFalling: boolean;
  readonly isMoving: boolean;
  readonly inputMagnitude: number;
  readonly localMoveDir: THREE.Vector3;
  readonly runActive: boolean;
  readonly jumpActive: boolean;
}

export type EcctrlAnimationStateResolver = (
  context: EcctrlAnimationStateContext
) => EcctrlAnimationState;
