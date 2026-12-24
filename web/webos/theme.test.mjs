import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPEARANCE_LABELS,
  APPEARANCE_MODES,
  APPEARANCE_STORAGE_KEY,
  applyAppearance,
  createAppearanceSelector,
  getAppearanceMode,
  normalizeAppearanceMode,
  resolveAppearance,
  setAppearanceMode,
} from '../src/webos-theme.js';
import { createDocument } from './fake-dom.mjs';
import { createFakeStorage } from './fake-storage.mjs';

test('appearance modes and labels are stable', () => {
  assert.deepEqual(APPEARANCE_MODES, ['oled', 'light', 'auto']);
  assert.equal(Object.isFrozen(APPEARANCE_MODES), true);
  assert.equal(APPEARANCE_STORAGE_KEY, 'house-control:webos:theme:v1');
  assert.deepEqual(APPEARANCE_LABELS, {
    oled: 'OLED Dark',
    light: 'Light',
    auto: 'Auto',
  });
  assert.equal(normalizeAppearanceMode('unknown'), 'oled');
  assert.equal(normalizeAppearanceMode(null), 'oled');
});

test('appearance mode defaults to OLED Dark for empty or invalid storage', () => {
  assert.equal(getAppearanceMode(createFakeStorage()), 'oled');
  assert.equal(getAppearanceMode(createFakeStorage({ [APPEARANCE_STORAGE_KEY]: 'invalid' })), 'oled');
});

test('appearance mode persists all supported choices', () => {
  for (const mode of APPEARANCE_MODES) {
    const storage = createFakeStorage();
    assert.equal(setAppearanceMode(mode, storage), mode);
    assert.equal(storage.getItem(APPEARANCE_STORAGE_KEY), mode);
    assert.equal(getAppearanceMode(storage), mode);
  }
});

test('appearance storage failures are tolerated', () => {
  const storage = {
    getItem() {
      throw new Error('unavailable');
    },
    setItem() {
      throw new Error('unavailable');
    },
  };

  assert.equal(setAppearanceMode('light', storage), 'light');
  assert.equal(getAppearanceMode(storage), 'oled');
});

test('appearance resolution covers every mode and system preference', () => {
  assert.equal(resolveAppearance('oled', false), 'oled');
  assert.equal(resolveAppearance('oled', true), 'oled');
  assert.equal(resolveAppearance('light', false), 'day');
  assert.equal(resolveAppearance('light', true), 'day');
  assert.equal(resolveAppearance('auto', false), 'oled');
  assert.equal(resolveAppearance('auto', true), 'day');
});

test('appearance application updates the document and world', () => {
  const document = createDocument();
  const calls = [];
  const world = {
    setDaylight(day, instant) {
      calls.push([day, instant]);
    },
  };

  assert.deepEqual(applyAppearance({
    mode: 'oled',
    world,
    document,
    matchMedia: () => ({ matches: false }),
  }), { mode: 'oled', theme: 'oled', day: false });
  assert.equal(document.documentElement.dataset.theme, 'oled');
  assert.equal(document.documentElement.dataset.appearance, 'oled');
  assert.equal(document.themeColor.getAttribute('content'), '#000000');
  assert.deepEqual(calls, [[false, false]]);

  assert.deepEqual(applyAppearance({
    mode: 'light',
    world,
    document,
    matchMedia: () => ({ matches: false }),
  }), { mode: 'light', theme: 'day', day: true });
  assert.equal(document.documentElement.dataset.theme, 'day');
  assert.equal(document.documentElement.dataset.appearance, 'light');
  assert.equal(document.themeColor.getAttribute('content'), '#e9eaed');
  assert.deepEqual(calls.at(-1), [true, false]);

  applyAppearance({
    mode: 'auto',
    world,
    document,
    matchMedia: () => ({ matches: true }),
    instant: true,
  });
  assert.equal(document.documentElement.dataset.theme, 'day');
  assert.equal(document.documentElement.dataset.appearance, 'auto');
  assert.equal(document.themeColor.getAttribute('content'), '#e9eaed');
  assert.deepEqual(calls.at(-1), [true, true]);
});

test('appearance selector renders, changes, and synchronizes', () => {
  const document = createDocument();
  const changes = [];
  const selector = createAppearanceSelector({
    mode: 'light',
    onChange: mode => changes.push(mode),
    document,
  });

  assert.equal(selector.element.className, 'appearance-control');
  assert.equal(selector.element.getAttribute('role'), 'group');
  assert.equal(selector.element.getAttribute('aria-label'), 'Appearance');

  const options = selector.element.children[0];
  assert.equal(options.className, 'device-filters appearance-options');
  assert.equal(options.children.length, 3);
  assert.deepEqual(options.children.map(button => button.textContent), ['OLED Dark', 'Light', 'Auto']);
  assert.deepEqual(options.children.map(button => button.dataset.appearance), ['oled', 'light', 'auto']);
  assert.deepEqual(options.children.map(button => button.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  assert.deepEqual(options.children.map(button => button.classList.contains('selected')), [false, true, false]);

  options.children[0].click();
  assert.deepEqual(changes, ['oled']);
  assert.deepEqual(options.children.map(button => button.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  assert.deepEqual(options.children.map(button => button.classList.contains('selected')), [true, false, false]);

  selector.sync('auto');
  assert.deepEqual(options.children.map(button => button.getAttribute('aria-pressed')), ['false', 'false', 'true']);
  assert.deepEqual(options.children.map(button => button.classList.contains('selected')), [false, false, true]);
});

test('muted theme tokens meet contrast minimums and .about-link is not overridden', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const block = selector => {
    const match = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css);
    assert.ok(match, `Expected CSS block for ${selector}`);
    return match[1];
  };
  const alpha = (rules, token) => {
    const match = new RegExp(`${token}:\\s*rgba\\([^,]+,[^,]+,[^,]+,\\s*([\\d.]+)\\)`).exec(rules);
    assert.ok(match, `Expected ${token} rgba() token`);
    return Number(match[1]);
  };

  const oled = block(':root,:root[data-theme=oled],:root[data-theme=night]');
  assert.match(oled, /--canvas:\s*#000000\b/);
  assert.ok(alpha(oled, '--text-3') >= 0.56);
  assert.ok(alpha(oled, '--text-2') > alpha(oled, '--text-3'));

  const day = block(':root[data-theme=day]');
  assert.ok(alpha(day, '--text-3') >= 0.65);
  assert.ok(alpha(day, '--text-2') >= 0.76);
  assert.ok(alpha(day, '--text-2') > alpha(day, '--text-3'));

  assert.doesNotMatch(css, /\.about-links\s+li>span(?!:not\(\.about-link\))/);
});
