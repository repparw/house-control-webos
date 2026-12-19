// TV adapter for the shared @house-control/visuals renderer.
//
// The shared package owns the scene, camera rig, picking and animation loop. This file
// only supplies the webOS budget, so the TV build does not maintain a second copy of
// the renderer.
import { createWorld as createSharedWorld } from '@house-control/visuals';
import { batchStatic } from './batch.js';
import { TV_RENDERER_OPTIONS } from './tv.js';

/** @param {Record<string, any>} [options] */
export function createWorld(canvas, config, store, options = {}) {
  const { batchStatic: batch = batchStatic, ...rest } = options;
  return createSharedWorld(canvas, config, store, {
    ...TV_RENDERER_OPTIONS,
    ...rest,
    renderer: { ...TV_RENDERER_OPTIONS.renderer, ...rest.renderer },
    batchStatic: batch,
  });
}
