import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/vendor/three/world.js';
import { TV_RENDERER_OPTIONS } from '../src/vendor/three/tv.js';

test('TV adapter delegates to the shared renderer with a TV budget', () => {
  assert.equal(typeof createWorld, 'function');
  assert.equal(TV_RENDERER_OPTIONS.effects, false);
  assert.equal(TV_RENDERER_OPTIONS.lampShadows, false);
  assert.equal(TV_RENDERER_OPTIONS.staticWalls, true);
  assert.equal(TV_RENDERER_OPTIONS.allowPan, false);
  assert.equal(TV_RENDERER_OPTIONS.orbitLimit, 40);
});
