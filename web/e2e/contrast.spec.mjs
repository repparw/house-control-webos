// Concise WCAG 2.2 SC 1.4.11 (>= 3:1) non-text contrast checks across OLED Dark and Light themes.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings } from './helpers.mjs';

const MIN = 3.0;

/** Measures WCAG 2.2 contrast ratios for alpha-composited pairs inside the page. */
async function contrastOf(page, checks) {
  return page.evaluate((items) => {
    const rgba = (v) => (v.match(/[\d.]+/g) || []).map(Number);
    const over = ([r, g, b, a = 1], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a)];
    const lum = (rgb) => rgb.reduce((s, c, i) => {
      const n = c / 255;
      return s + [0.2126, 0.7152, 0.0722][i] * (n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
    }, 0);
    const ratio = (a, b) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const bgOf = (el) => {
      const layers = [];
      for (let cur = el; cur?.nodeType === 1; cur = cur.parentElement) {
        const c = rgba(getComputedStyle(cur).backgroundColor);
        if (c.length >= 3 && (c[3] ?? 1) > 0) layers.push(c);
      }
      const base = document.documentElement.dataset.theme === 'day' ? [233, 234, 237] : [0, 0, 0];
      return layers.reverse().reduce((acc, c) => over(c, acc), base);
    };
    return Object.fromEntries(items.map(([key, sel, kind]) => {
      const el = document.querySelector(sel);
      if (!el) return [key, 0];
      const cs = getComputedStyle(el);
      if (kind === 'border') return [key, ratio(over(rgba(cs.borderTopColor), bgOf(el)), bgOf(el.parentElement))];
      if (kind === 'color') return [key, ratio(over(rgba(cs.color), bgOf(el)), bgOf(el))];
      return [key, ratio(bgOf(el), bgOf(el.parentElement))];
    }));
  }, checks);
}

async function assertDashboardContrast(page, label) {
  await page.locator('.room-tab').first().focus();
  const base = await contrastOf(page, [
    ['buttonBorder', '.sync-button', 'border'],
    ['offIcon', '.light-row:not(.on) .light-icon', 'color'],
    ['offTrack', '.light-row:not(.on) .toggle', 'bg'],
    ['offKnob', '.light-row:not(.on) .toggle i', 'bg'],
    ['onTrack', '.light-row.on .toggle', 'bg'],
    ['onKnob', '.light-row.on .toggle i', 'bg'],
  ]);
  for (const [k, v] of Object.entries(base)) {
    expect(v, `${label} ${k}`).toBeGreaterThanOrEqual(MIN);
  }

  // Trigger keyboard modality so :focus-visible rules apply to the focused on-state toggle.
  await page.keyboard.press('Tab');
  await page.locator('.light-row.on').first().focus();
  const focused = await contrastOf(page, [
    ['focusedOnTrack', '.light-row.on:focus-visible .toggle', 'bg'],
    ['focusedOnKnob', '.light-row.on:focus-visible .toggle i', 'bg'],
  ]);
  for (const [k, v] of Object.entries(focused)) {
    expect(v, `${label} ${k}`).toBeGreaterThanOrEqual(MIN);
  }
}

test('meets 3:1 non-text contrast in OLED Dark and Light themes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoApp(page);

  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  if (await page.locator('.light-row:not(.on)').count() === 0) await page.locator('.light-row.on').first().click();
  await assertDashboardContrast(page, 'OLED Dark');

  // Verify settings input border in both themes while switching from OLED Dark to Light.
  await openSettings(page);
  expect((await contrastOf(page, [['input', '.login-form input', 'border']])).input, 'OLED Dark input').toBeGreaterThanOrEqual(MIN);
  await page.locator('.appearance-option[data-appearance="light"]').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('day');
  expect((await contrastOf(page, [['input', '.login-form input', 'border']])).input, 'Light input').toBeGreaterThanOrEqual(MIN);
  await page.getByRole('button', { name: 'Back' }).click();

  await assertDashboardContrast(page, 'Light');

  // Verify off-state climate .power button icon and border (overrides dark .icon-button fill in Light).
  await page.locator('.device-filter[data-kind="acs"]').click();
  if (await page.locator('.climate-card:not(.on)').count() === 0) {
    await page.locator('.climate-card.on .power').first().click();
  }
  const climate = await contrastOf(page, [
    ['powerIcon', '.climate-card:not(.on) .power', 'color'],
    ['powerBorder', '.climate-card:not(.on) .power', 'border'],
  ]);
  expect(climate.powerIcon, 'Light off .power icon').toBeGreaterThanOrEqual(MIN);
  expect(climate.powerBorder, 'Light off .power border').toBeGreaterThanOrEqual(MIN);
});
