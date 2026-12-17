// WCAG 2.2 Level AA SC 1.4.11 non-text contrast verification across OLED Dark
// and Light themes at 1920x1080. Measures alpha-composited colors for active
// controls, toggles (default + :focus-visible), climate power/step buttons,
// off-state light icons, settings inputs/buttons, and light modal presets.
import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

const MIN_NON_TEXT_CONTRAST = 3.0;

/**
 * Evaluate effective RGBA colors and WCAG 2.2 contrast ratios inside the browser.
 * Walks ancestor backgrounds to alpha-composite translucent surfaces accurately.
 */
async function measureControl(page, selector, mode) {
  return page.evaluate(({ selector, mode }) => {
    function parseRgba(value) {
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(value || '');
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    }
    function blend(fg, bg) {
      const a = fg[3] ?? 1;
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    }
    function srgb(c) {
      c /= 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
    function luminance([r, g, b]) {
      return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
    }
    function contrast(a, b) {
      const la = luminance(a);
      const lb = luminance(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }
    function effectiveBackground(el) {
      const layers = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0) layers.push(bg);
        cur = cur.parentElement;
      }
      const theme = document.documentElement.dataset.theme;
      let acc = theme === 'day' ? [233, 234, 237, 1] : [0, 0, 0, 1];
      for (let i = layers.length - 1; i >= 0; i--) {
        acc = blend(layers[i], acc);
      }
      return acc;
    }

    const el = document.querySelector(selector);
    if (!el) return { found: false, selector };
    const style = getComputedStyle(el);

    if (mode === 'border-vs-parent') {
      const parentBg = effectiveBackground(el.parentElement);
      const ownBg = effectiveBackground(el);
      const borderRaw = parseRgba(style.borderTopColor);
      // In CSS background-clip:border-box (default), translucent borders composite over ownBg.
      const borderColor = blend(borderRaw, ownBg);
      return {
        found: true,
        ratio: contrast(borderColor, parentBg),
        insideRatio: contrast(borderColor, ownBg),
        borderRaw: style.borderTopColor,
      };
    }

    if (mode === 'color-vs-bg') {
      const bg = effectiveBackground(el);
      const fgRaw = parseRgba(style.color);
      const fg = blend(fgRaw, bg);
      return {
        found: true,
        ratio: contrast(fg, bg),
        color: style.color,
        bg: style.backgroundColor,
      };
    }

    if (mode === 'toggle') {
      const track = el.querySelector('.toggle');
      const knob = el.querySelector('.toggle i');
      if (!track || !knob) return { found: false, selector };
      const rowBg = effectiveBackground(el);
      const trackBg = effectiveBackground(track);
      const knobBg = effectiveBackground(knob);
      return {
        found: true,
        trackToRow: contrast(trackBg, rowBg),
        knobToTrack: contrast(knobBg, trackBg),
        focusVisible: el.matches(':focus-visible'),
      };
    }

    throw new Error(`Unknown mode: ${mode}`);
  }, { selector, mode });
}

/** Focuses a locator via keyboard modality so :focus-visible matches in Chromium. */
async function focusVisible(page, locator) {
  await page.keyboard.press('Tab');
  await locator.focus();
  await expect(locator).toBeFocused();
}

async function selectTheme(page, appearance, expectedTheme) {
  await page.getByRole('button', { name: 'Sync & connect' }).click();
  const option = page.locator(`.appearance-option[data-appearance="${appearance}"]`);
  await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(expectedTheme);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
}

for (const { appearance, theme, label } of [
  { appearance: 'oled', theme: 'oled', label: 'OLED Dark' },
  { appearance: 'light', theme: 'day', label: 'Light' },
]) {
  test(`meets 3:1 WCAG 2.2 SC 1.4.11 non-text contrast in ${label} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoApp(page);
    await selectTheme(page, appearance, theme);

    if (theme === 'oled') {
      const canvasBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(canvasBg).toBe('rgb(0, 0, 0)');
    }

    // Main dashboard bordered controls
    for (const selector of ['.sync-button', '.orbit-button', '.all-off', '.scene-button']) {
      const result = await measureControl(page, selector, 'border-vs-parent');
      expect(result.found, `${selector} should exist`).toBe(true);
      expect(result.ratio, `${label} ${selector} border vs parent`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    }

    // Ensure we have both an off light row and an on light row to test
    if (await page.locator('.light-row:not(.on)').count() === 0) {
      await page.locator('.light-row.on').first().click();
    }
    if (await page.locator('.light-row.on').count() === 0) {
      await page.locator('.light-row:not(.on)').first().click();
    }
    await expect(page.locator('.light-row:not(.on)').first()).toBeVisible();
    await expect(page.locator('.light-row.on').first()).toBeVisible();

    // Off-state light icon contrast
    const offIcon = await measureControl(page, '.light-row:not(.on) .light-icon', 'color-vs-bg');
    expect(offIcon.found).toBe(true);
    expect(offIcon.ratio, `${label} off .light-icon`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    // Toggle default states (off and on)
    // Move focus away from light rows first so we measure default unfocused state
    await page.locator('.room-tab').first().focus();
    const offToggle = await measureControl(page, '.light-row:not(.on)', 'toggle');
    expect(offToggle.trackToRow, `${label} off toggle track-to-row`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    expect(offToggle.knobToTrack, `${label} off toggle knob-to-track`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    const onToggle = await measureControl(page, '.light-row.on', 'toggle');
    expect(onToggle.trackToRow, `${label} on toggle track-to-row`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    expect(onToggle.knobToTrack, `${label} on toggle knob-to-track`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    // Toggle :focus-visible states (off and on)
    await focusVisible(page, page.locator('.light-row:not(.on)').first());
    const focusedOffToggle = await measureControl(page, '.light-row:not(.on):focus-visible', 'toggle');
    expect(focusedOffToggle.found, `${label} focused off row should match :focus-visible`).toBe(true);
    expect(focusedOffToggle.trackToRow, `${label} focused off toggle track-to-row`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    expect(focusedOffToggle.knobToTrack, `${label} focused off toggle knob-to-track`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    await focusVisible(page, page.locator('.light-row.on').first());
    const focusedOnToggle = await measureControl(page, '.light-row.on:focus-visible', 'toggle');
    expect(focusedOnToggle.found, `${label} focused on row should match :focus-visible`).toBe(true);
    expect(focusedOnToggle.trackToRow, `${label} focused on toggle track-to-row`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    expect(focusedOnToggle.knobToTrack, `${label} focused on toggle knob-to-track`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    // Light modal controls (.light-preset) via keyboard long-press on first light row
    const firstLight = page.locator('.light-row').first();
    await focusVisible(page, firstLight);
    await page.keyboard.down('Enter');
    await page.waitForTimeout(550);
    await page.keyboard.up('Enter');
    await expect(page.locator('.light-modal')).toBeVisible();
    await page.locator('.light-modal .back-button').focus();
    const presetBorder = await measureControl(page, '.light-preset:not([aria-pressed="true"])', 'border-vs-parent');
    expect(presetBorder.found).toBe(true);
    expect(presetBorder.ratio, `${label} .light-preset border`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    await page.locator('.light-modal .back-button').click();
    await expect(page.locator('.light-modal')).toHaveCount(0);

    // Climate controls: off-state .power icon + border, and .step border
    await page.locator('.device-filter[data-kind="acs"]').click();
    await expect(page.locator('.climate-card').first()).toBeVisible();
    if (await page.locator('.climate-card:not(.on)').count() === 0) {
      await page.locator('.climate-card.on .power').first().click();
    }
    await expect(page.locator('.climate-card:not(.on) .power').first()).toBeVisible();
    await page.locator('.room-tab').first().focus();

    const powerIcon = await measureControl(page, '.climate-card:not(.on) .power', 'color-vs-bg');
    expect(powerIcon.found).toBe(true);
    expect(powerIcon.ratio, `${label} off .power icon`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    const powerBorder = await measureControl(page, '.climate-card:not(.on) .power', 'border-vs-parent');
    expect(powerBorder.ratio, `${label} off .power border`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    const stepBorder = await measureControl(page, '.climate-card .step:not(:disabled)', 'border-vs-parent');
    expect(stepBorder.found).toBe(true);
    expect(stepBorder.ratio, `${label} .step border`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    // Settings modal: .login-form input and .secondary borders
    await page.getByRole('button', { name: 'Sync & connect' }).click();
    await expect(page.locator('.login-form input').first()).toBeVisible();
    await page.getByRole('button', { name: 'Back' }).focus();

    const inputBorder = await measureControl(page, '.login-form input', 'border-vs-parent');
    expect(inputBorder.found).toBe(true);
    expect(inputBorder.ratio, `${label} .login-form input border`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);

    const secondaryBorder = await measureControl(page, '.sync-panel .secondary', 'border-vs-parent');
    expect(secondaryBorder.found).toBe(true);
    expect(secondaryBorder.ratio, `${label} .secondary border`).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
  });
}
