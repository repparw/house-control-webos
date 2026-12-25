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

test('stacked header visits wrapped room rows before Sync and preserves wide TV Left/Right', () => {
  // Stacked header with 2 wrapped room rows: [all, living] / [kitchen, bedroom], Sync below, Lighting below.
  const stacked = createHarness([
    { match: ['[data-room]', '[data-room="all"]'], rect: { x: 10, y: 60, width: 90, height: 34 } },
    { match: ['[data-room]', '[data-room="living"]'], rect: { x: 106, y: 60, width: 100, height: 34 } },
    { match: ['[data-room]', '[data-room="kitchen"]'], rect: { x: 10, y: 100, width: 85, height: 34 } },
    { match: ['[data-room]', '[data-room="bedroom"]'], rect: { x: 101, y: 100, width: 95, height: 34 } },
    { match: ['.sync-button'], rect: { x: 10, y: 146, width: 130, height: 36 } },
    { match: ['[data-kind]', '[data-kind="lights"]'], rect: { x: 10, y: 200, width: 100, height: 36 } },
    { match: ['#orbit'], rect: { x: 10, y: 250, width: 100, height: 36 } },
  ]);
  const [all, living, kitchen, bedroom, sync, filter, orbit] = stacked.nodes;

  stacked.doc.activeElement = all;
  stacked.nav.navigate('ArrowDown');
  assert.equal(stacked.doc.activeElement, kitchen);
  stacked.nav.navigate('ArrowDown');
  assert.equal(stacked.doc.activeElement, sync);
  stacked.nav.navigate('ArrowLeft');
  assert.equal(stacked.doc.activeElement, sync);
  stacked.nav.navigate('ArrowDown');
  assert.equal(stacked.doc.activeElement, filter);
  stacked.nav.navigate('ArrowUp');
  assert.equal(stacked.doc.activeElement, sync);
  stacked.nav.navigate('ArrowUp');
  assert.equal(stacked.doc.activeElement, kitchen);
  stacked.nav.navigate('ArrowUp');
  assert.equal(stacked.doc.activeElement, all);
  stacked.nav.navigate('ArrowUp');
  assert.equal(stacked.doc.activeElement, all);

  stacked.doc.activeElement = bedroom;
  stacked.nav.navigate('ArrowRight');
  assert.equal(stacked.doc.activeElement, bedroom);
  stacked.nav.navigate('ArrowUp');
  assert.equal(stacked.doc.activeElement, living);

  stacked.doc.activeElement = orbit;
  stacked.nav.navigate('ArrowUp');
  assert.equal(stacked.doc.activeElement, sync);

  // Wide TV single-row header: rooms and Sync share one row.
  const wide = createHarness([
    { match: ['[data-room]', '[data-room="all"]'], rect: { x: 200, y: 20, width: 100, height: 38 } },
    { match: ['[data-room]', '[data-room="living"]'], rect: { x: 306, y: 20, width: 110, height: 38 } },
    { match: ['.sync-button'], rect: { x: 1680, y: 18, width: 160, height: 42 } },
    { match: ['[data-kind]', '[data-kind="lights"]'], rect: { x: 1200, y: 110, width: 120, height: 40 } },
  ]);
  const [wAll, wLiving, wSync, wFilter] = wide.nodes;

  wide.doc.activeElement = wLiving;
  wide.nav.navigate('ArrowRight');
  assert.equal(wide.doc.activeElement, wSync);
  wide.nav.navigate('ArrowUp');
  assert.equal(wide.doc.activeElement, wSync);
  wide.nav.navigate('ArrowLeft');
  assert.equal(wide.doc.activeElement, wLiving);
  wide.nav.navigate('ArrowDown');
  assert.equal(wide.doc.activeElement, wFilter);
  wide.nav.navigate('ArrowUp');
  assert.equal(wide.doc.activeElement, wAll);
});
