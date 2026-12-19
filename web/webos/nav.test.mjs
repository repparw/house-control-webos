// Unit tests for deferred focusable scanning and cached rects in src/webos-nav.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachNavigation } from '../src/webos-nav.js';

function createHarness(specs) {
  const doc = {
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    querySelector: (s) => nodes.find(n => n.matches(s)) ?? null,
    querySelectorAll: (s) => nodes.filter(n => n.matches(s)),
  };
  const nodes = specs.map(({ match = [], rect }) => {
    const set = new Set(match);
    const node = {
      reads: 0,
      matches: (s) => set.has(s),
      focus() { doc.activeElement = node; },
      scrollIntoView() {},
      getBoundingClientRect() {
        node.reads += 1;
        return rect;
      },
    };
    return node;
  });
  const nav = attachNavigation(
    /** @type {any} */ ({
      app: { querySelectorAll: () => nodes },
      modal: null,
      sceneNodes: new Map(),
      room: 'all',
      deviceKind: 'lights',
      orbiting: false,
    }),
    /** @type {any} */ ({ document: doc, window: { close() {} } }),
  );
  return { doc, nodes, nav };
}

test('explicit D-pad fast paths perform zero getBoundingClientRect calls', () => {
  const { doc, nodes, nav } = createHarness([
    { match: ['[data-room]', '[data-room="all"]'], rect: { x: 0, y: 0, width: 100, height: 40 } },
    { match: ['[data-kind]', '[data-kind="lights"]'], rect: { x: 0, y: 60, width: 100, height: 40 } },
    { match: ['#all-off'], rect: { x: 0, y: 120, width: 100, height: 40 } },
    { match: ['#orbit'], rect: { x: 0, y: 180, width: 100, height: 40 } },
  ]);
  const [room, filter, allOff, orbit] = nodes;
  doc.activeElement = room;

  nav.navigate('ArrowDown');
  assert.equal(doc.activeElement, filter);
  nav.navigate('ArrowDown');
  assert.equal(doc.activeElement, allOff);
  nav.navigate('ArrowLeft');
  assert.equal(doc.activeElement, orbit);
  assert.deepEqual(nodes.map(n => n.reads), [0, 0, 0, 0]);
});

test('geometric fallback reads each control once, skips hidden nodes, and handles missing/empty focus', () => {
  const { doc, nodes, nav } = createHarness([
    { match: ['#all-off'], rect: { x: 0, y: 0, width: 100, height: 40 } },
    { rect: { x: 110, y: 0, width: 0, height: 0 } },
    { rect: { x: 160, y: 0, width: 100, height: 40 } },
  ]);
  const [allOff, , rightTarget] = nodes;
  doc.activeElement = allOff;

  nav.navigate('ArrowRight');
  assert.equal(doc.activeElement, rightTarget);
  assert.deepEqual(nodes.map(n => n.reads), [1, 1, 1]);

  doc.activeElement = null;
  nav.navigate('ArrowDown');
  assert.equal(doc.activeElement, allOff);
  assert.deepEqual(nodes.map(n => n.reads), [2, 2, 2]);

  const empty = createHarness([]);
  empty.nav.navigate('ArrowDown');
  assert.equal(empty.doc.activeElement, null);
});
