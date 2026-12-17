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

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(...names) {
    for (const name of names) this.values.add(name);
  }

  contains(name) {
    return this.values.has(name);
  }

  toggle(name, force) {
    if (force === undefined) {
      if (this.values.has(name)) this.values.delete(name);
      else this.values.add(name);
      return this.values.has(name);
    }
    if (force) this.values.add(name);
    else this.values.delete(name);
    return force;
  }
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.dataset = {};
    this.classList = new FakeClassList();
    this.listeners = new Map();
    this.textContent = '';
  }

  setAttribute(name, value) {
    const text = String(value);
    this.attributes.set(name, text);
    if (name === 'class') {
      this.classList = new FakeClassList();
      for (const item of text.split(/\s+/).filter(Boolean)) this.classList.add(item);
    }
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  append(...children) {
    for (const child of children) {
      child.parentElement = this;
      this.children.push(child);
    }
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  click() {
    for (const listener of this.listeners.get('click') ?? []) listener();
  }
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement('html', this);
    this.head = new FakeElement('head', this);
    this.body = new FakeElement('body', this);
    this.documentElement.append(this.head, this.body);
    this.themeColor = new FakeElement('meta', this);
    this.themeColor.setAttribute('name', 'theme-color');
    this.themeColor.setAttribute('content', '#000000');
    this.head.append(this.themeColor);
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  querySelector(selector) {
    if (selector !== 'meta[name="theme-color"]') return null;
    return this.themeColor;
  }
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };
}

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
  assert.equal(getAppearanceMode(memoryStorage()), 'oled');
  assert.equal(getAppearanceMode(memoryStorage({ [APPEARANCE_STORAGE_KEY]: 'invalid' })), 'oled');
});

test('appearance mode persists all supported choices', () => {
  for (const mode of APPEARANCE_MODES) {
    const storage = memoryStorage();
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
  const document = new FakeDocument();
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
  const document = new FakeDocument();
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

function parseColor(value) {
  const trimmed = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hex) {
    const digits = hex[1].length === 3
      ? [...hex[1]].map(ch => ch + ch).join('')
      : hex[1];
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(trimmed);
  if (rgba) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  throw new Error(`Unsupported CSS color: ${value}`);
}

function composite(fg, bg) {
  const alpha = fg.a;
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  };
}

function relativeLuminance({ r, g, b }) {
  const linearize = channel => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractThemeVars(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `Expected CSS rule for ${selector}`);
  const vars = new Map();
  for (const decl of match[1].split(';')) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    const name = decl.slice(0, idx).trim();
    const val = decl.slice(idx + 1).trim();
    if (name.startsWith('--')) vars.set(name, val);
  }
  return vars;
}

test('theme text tokens meet WCAG 2.2 SC 1.4.3 4.5:1 contrast across all surfaces', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const themes = [
    ['oled', ':root,:root[data-theme=oled],:root[data-theme=night]'],
    ['day', ':root[data-theme=day]'],
  ];

  for (const [name, selector] of themes) {
    const vars = extractThemeVars(css, selector);
    const canvas = parseColor(vars.get('--canvas'));
    const panel = composite(parseColor(vars.get('--panel')), canvas);
    const solid = composite(parseColor(vars.get('--solid')), canvas);
    const glass = parseColor(vars.get('--glass'));

    const surfaces = {
      canvas,
      panel,
      solid,
      'glass-over-canvas': composite(glass, canvas),
      'glass-over-panel': composite(glass, panel),
      'glass-over-solid': composite(glass, solid),
    };

    const solidRatios = {};
    for (const token of ['--text', '--text-2', '--text-3']) {
      const fg = parseColor(vars.get(token));
      for (const [surfaceName, bg] of Object.entries(surfaces)) {
        const ratio = contrastRatio(composite(fg, bg), bg);
        if (surfaceName === 'solid') solidRatios[token] = ratio;
        assert.ok(
          ratio >= 4.5,
          `${name} ${token} on ${surfaceName} has contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }

    assert.ok(
      solidRatios['--text'] > solidRatios['--text-2'] && solidRatios['--text-2'] > solidRatios['--text-3'],
      `${name} text contrast hierarchy must descend from --text to --text-2 to --text-3`
    );
  }

  assert.doesNotMatch(
    css,
    /\.about-links\s+li>span(?!:not\(\.about-link\))/,
    '.about-links li>span must be scoped with :not(.about-link) so .about-link keeps --text color'
  );
});
