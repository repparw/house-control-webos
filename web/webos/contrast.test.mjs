import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compositeOver, contrastRatio, parseColor, relativeLuminance } from '../e2e/contrast.mjs';

const approx = (actual, expected, tolerance = 1e-3) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
};

test('parseColor parses hex, rgb/rgba, transparent, and RGBA objects', () => {
  assert.deepEqual(parseColor('#000'), { r: 0, g: 0, b: 0, a: 1 });
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#0f80'), { r: 0, g: 255, b: 136, a: 0 });
  assert.deepEqual(parseColor('#1a2b3c'), { r: 0x1a, g: 0x2b, b: 0x3c, a: 1 });
  assert.deepEqual(parseColor('#1a2b3c80'), { r: 0x1a, g: 0x2b, b: 0x3c, a: 0x80 / 255 });
  assert.deepEqual(parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 });

  assert.deepEqual(parseColor('rgb(16, 32, 48)'), { r: 16, g: 32, b: 48, a: 1 });
  assert.deepEqual(parseColor('rgba(16, 32, 48, 0.5)'), { r: 16, g: 32, b: 48, a: 0.5 });
  assert.deepEqual(parseColor('rgb(16 32 48 / 25%)'), { r: 16, g: 32, b: 48, a: 0.25 });
  assert.deepEqual(parseColor('rgb(100%, 0%, 50%)'), { r: 255, g: 0, b: 127.5, a: 1 });
  assert.deepEqual(parseColor({ r: 10, g: 20, b: 30 }), { r: 10, g: 20, b: 30, a: 1 });

  assert.throws(() => parseColor('not-a-color'));
  assert.throws(() => parseColor('#12345'));
  assert.throws(() => parseColor('rgb(1, 2)'));
});

test('compositeOver alpha-blends foreground over background', () => {
  assert.deepEqual(compositeOver('rgba(255, 255, 255, 0.5)', '#000000'), { r: 127.5, g: 127.5, b: 127.5, a: 1 });
  assert.deepEqual(compositeOver('transparent', '#123456'), { r: 0x12, g: 0x34, b: 0x56, a: 1 });
  assert.deepEqual(compositeOver('#abcdef', '#000000'), { r: 0xab, g: 0xcd, b: 0xef, a: 1 });
  assert.deepEqual(compositeOver('transparent', 'transparent'), { r: 0, g: 0, b: 0, a: 0 });

  const stacked = compositeOver('rgba(255, 0, 0, 0.5)', 'rgba(0, 0, 255, 0.5)');
  approx(stacked.a, 0.75);
  approx(stacked.r, 170, 0.5);
  approx(stacked.g, 0);
  approx(stacked.b, 85, 0.5);
});

test('relativeLuminance matches WCAG 2.x reference values', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.equal(relativeLuminance('#ffffff'), 1);
  approx(relativeLuminance('#ff0000'), 0.2126);
  approx(relativeLuminance('#00ff00'), 0.7152);
  approx(relativeLuminance('#0000ff'), 0.0722);
  approx(relativeLuminance('#767676'), 0.1812);
});

test('contrastRatio computes WCAG ratios including alpha compositing', () => {
  assert.equal(contrastRatio('#ffffff', '#000000'), 21);
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(contrastRatio('#3b82f6', '#3b82f6'), 1);
  approx(contrastRatio('#767676', '#ffffff'), 4.54, 0.02);

  // 50% white over black composites to rgb(127.5, 127.5, 127.5) -> ~5.28:1 against black.
  const blended = contrastRatio('rgba(255, 255, 255, 0.5)', '#000000');
  approx(blended, contrastRatio({ r: 127.5, g: 127.5, b: 127.5, a: 1 }, '#000000'));
  assert.ok(blended > 5.2 && blended < 5.4);
});
