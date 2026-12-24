// Verifies semantic non-text contrast tokens, >= 3:1 border/selected-pill contrast against
// composited CSS ancestor surfaces (not WebGL canvas pixels), zero selection layout shift,
// and distinct focus-visible styles across OLED Dark and Light themes.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings } from './helpers.mjs';

/**
 * Evaluates WCAG 2.2 non-text contrast of an element's top border against its composited
 * CSS ancestor backgroundColor chain (and its own composited interior fill) inside the browser.
 * Note: This only composites CSS backgroundColor layers and does not sample rendered WebGL
 * canvas pixels, so it cannot establish contrast of a floating control over every WebGL scene.
 */
async function measureBorderContrast(locator) {
  return locator.evaluate((el) => {
    const parseColor = (str) => {
      const m = str && str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    };
    const composite = (fg, bg) => {
      const a = fg.a;
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1,
      };
    };
    const luminance = ({ r, g, b }) => {
      const lin = (c) => {
        const s = c / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const ratio = (c1, c2) => {
      const l1 = luminance(c1);
      const l2 = luminance(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const compositeChain = (node) => {
      const chain = [];
      for (let cur = node; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0) chain.push(bg);
      }
      // Root canvas fallback if topmost color is still semi-transparent.
      let acc = { r: 0, g: 0, b: 0, a: 1 };
      for (let i = chain.length - 1; i >= 0; i--) {
        acc = composite(chain[i], acc);
      }
      return acc;
    };

    const style = getComputedStyle(el);
    const parentBg = compositeChain(el.parentElement);
    const fillBg = composite(parseColor(style.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 }, parentBg);
    const borderRaw = parseColor(style.borderTopColor);
    const borderRendered = composite(borderRaw, style.backgroundClip === 'border-box' ? fillBg : parentBg);
    const textRaw = parseColor(style.color);
    const textRendered = textRaw ? composite(textRaw, fillBg) : null;

    return {
      borderWidth: style.borderTopWidth,
      borderStyle: style.borderTopStyle,
      borderColor: style.borderTopColor,
      outlineColor: style.outlineColor,
      fillBg,
      parentBg,
      color: style.color,
      vsParent: ratio(borderRendered, parentBg),
      vsFill: ratio(borderRendered, fillBg),
      outlineVsParent: parseColor(style.outlineColor)
        ? ratio(composite(parseColor(style.outlineColor), parentBg), parentBg)
        : 0,
      textVsBg: textRendered ? ratio(textRendered, fillBg) : 0,
    };
  });
}

function contrastRatio(c1, c2) {
  const luminance = ({ r, g, b }) => {
    const lin = (c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const l1 = luminance(c1);
  const l2 = luminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('applies semantic non-text contrast tokens in OLED Dark and Light themes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoApp(page);

  // OLED Dark: true black canvas, accessible control borders, high-contrast toggles & muted icons.
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  if (await page.locator('.light-row:not(.on)').count() === 0) await page.locator('.light-row.on').first().click();

  await expect(page.locator('.sync-button')).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.38)');
  await expect(page.locator('.light-adjust:not([hidden])').first()).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.38)');
  await expect(page.locator('.room-tab.selected')).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.42)');
  await expect(page.locator('.device-filter.selected')).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.42)');
  await expect(page.locator('.light-row:not(.on) .light-icon').first()).toHaveCSS('color', 'rgba(240, 240, 243, 0.62)');
  await expect(page.locator('.light-row:not(.on) .toggle').first()).toHaveCSS('background-color', 'rgb(102, 108, 120)');
  await expect(page.locator('.light-row.on .toggle').first()).toHaveCSS('background-color', 'rgb(52, 199, 89)');
  await expect(page.locator('.light-row.on .toggle i').first()).toHaveCSS('background-color', 'rgb(11, 18, 14)');

  // Keyboard focus-visible switches the focused on-state toggle to deepened green + white knob on white card.
  await page.keyboard.press('Tab');
  await page.locator('.light-row.on').first().focus();
  await expect(page.locator('.light-row.on:focus-visible .toggle')).toHaveCSS('background-color', 'rgb(27, 127, 54)');
  await expect(page.locator('.light-row.on:focus-visible .toggle i')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  // Settings form inputs keep >= 3:1 border contrast in both themes while switching to Light.
  await openSettings(page);
  await expect(page.locator('.login-form input').first()).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.38)');
  await expect(page.locator('.appearance-option.selected')).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.42)');
  await page.locator('.appearance-option[data-appearance="light"]').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('day');
  await expect(page.locator('.login-form input').first()).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
  await expect(page.locator('.appearance-option.selected')).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
  await page.getByRole('button', { name: 'Back' }).click();

  // Light: deepened on-state toggle, muted icon, and light control surface on off-state climate .power.
  await expect(page.locator('.light-adjust:not([hidden])').first()).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
  await expect(page.locator('.room-tab.selected')).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
  await expect(page.locator('.device-filter.selected')).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
  await expect(page.locator('.light-row:not(.on) .light-icon').first()).toHaveCSS('color', 'rgba(29, 29, 31, 0.64)');
  await expect(page.locator('.light-row.on .toggle').first()).toHaveCSS('background-color', 'rgb(27, 127, 54)');
  await expect(page.locator('.light-row.on .toggle i').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  await page.locator('.device-filter[data-kind="acs"]').click();
  if (await page.locator('.climate-card:not(.on)').count() === 0) {
    await page.locator('.climate-card.on .power').first().click();
  }
  const offPower = page.locator('.climate-card:not(.on) .power').first();
  await expect(offPower).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.8)');
  await expect(offPower).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
});

for (const theme of [
  {
    name: 'OLED Dark',
    appearance: 'oled',
    dataset: 'oled',
    controlBorder: 'rgba(255, 255, 255, 0.38)',
    controlBorderActive: 'rgba(255, 255, 255, 0.64)',
    selectedBorder: 'rgba(255, 255, 255, 0.42)',
    focusBg: 'rgb(245, 245, 247)',
    focusColor: 'rgb(0, 0, 0)',
  },
  {
    name: 'Light',
    appearance: 'light',
    dataset: 'day',
    controlBorder: 'rgba(29, 29, 31, 0.58)',
    controlBorderActive: 'rgba(29, 29, 31, 0.72)',
    selectedBorder: 'rgba(29, 29, 31, 0.58)',
    focusBg: 'rgb(29, 29, 31)',
    focusColor: 'rgb(255, 255, 255)',
  },
]) {
  test(`meets >= 3:1 non-text contrast and zero selection layout shift in ${theme.name}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoApp(page);

    if (theme.appearance !== 'oled') {
      await openSettings(page);
      await page.locator(`.appearance-option[data-appearance="${theme.appearance}"]`).click();
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme.dataset);
      await page.getByRole('button', { name: 'Back' }).click();
    }

    // 1. Bordered controls on the main dashboard (>= 3.0:1 vs composited CSS ancestor background;
    // for .orbit-button this measures against the stage/body CSS background, not arbitrary WebGL frames).
    for (const selector of [
      '.sync-button',
      '.orbit-button',
      '.all-off',
      '.scene-button:not(.active)',
      '.light-adjust:not([hidden])',
    ]) {
      const control = page.locator(selector).first();
      await expect(control).toBeVisible();
      const m = await measureBorderContrast(control);
      expect(m.borderWidth, `${theme.name} ${selector} border-width`).toBe('1px');
      expect(m.borderColor, `${theme.name} ${selector} border-color`).toBe(theme.controlBorder);
      expect(m.vsParent, `${theme.name} ${selector} contrast vs parent`).toBeGreaterThanOrEqual(3.0);
    }

    // Hovering .light-adjust raises its border to --control-border-active.
    const lightAdjust = page.locator('.light-adjust:not([hidden])').first();
    await lightAdjust.hover();
    await expect(lightAdjust).toHaveCSS('border-top-color', theme.controlBorderActive);
    await page.mouse.move(0, 0);

    // 2. Selected room tab and device filter pills (>= 3.0:1 vs parent AND pill fill) + zero layout shift.
    await page.evaluate(() => document.activeElement?.blur());
    for (const [group, allSel, selectedSel] of [
      ['room-tab', '.room-tab', '.room-tab.selected'],
      ['device-filter', '.device-filter', '.device-filter.selected'],
    ]) {
      const selected = page.locator(selectedSel).first();
      const target = page.locator(allSel).nth(1);
      const m = await measureBorderContrast(selected);
      expect(m.borderWidth, `${theme.name} ${group} border-width`).toBe('1px');
      expect(m.borderStyle, `${theme.name} ${group} border-style`).toBe('solid');
      expect(m.borderColor, `${theme.name} ${group} border-color`).toBe(theme.selectedBorder);
      expect(m.vsParent, `${theme.name} ${group} contrast vs parent`).toBeGreaterThanOrEqual(3.0);
      expect(m.vsFill, `${theme.name} ${group} contrast vs fill`).toBeGreaterThanOrEqual(3.0);

      const beforeBox = await target.boundingBox();
      await target.click();
      await expect(target).toHaveClass(/\bselected\b/);
      const afterBox = await target.boundingBox();
      expect(Math.abs(afterBox.width - beforeBox.width), `${theme.name} ${group} width shift`).toBeLessThan(0.05);
      expect(Math.abs(afterBox.height - beforeBox.height), `${theme.name} ${group} height shift`).toBeLessThan(0.05);
    }

    // Keyboard :focus-visible stays visually distinct on selected and unselected pills.
    await page.keyboard.press('Tab');
    const selectedTab = page.locator('.room-tab.selected').first();
    await selectedTab.focus();
    await expect(selectedTab).toHaveCSS('background-color', theme.focusBg);
    await expect(selectedTab).toHaveCSS('color', theme.focusColor);
    const unselectedTab = page.locator('.room-tab:not(.selected)').first();
    await unselectedTab.focus();
    await expect(unselectedTab).toHaveCSS('background-color', theme.focusBg);
    await expect(unselectedTab).toHaveCSS('color', theme.focusColor);

    // 2b. Active .scene-button and .orbit-button use inverted colors (>= 3.0:1 vs inactive fill),
    // a non-color inset ring, zero bounding-box layout shift, and a visible :focus-visible outline.
    await page.evaluate(() => document.activeElement?.blur());
    const sceneLabel = await page.locator('.scene-button:not(.active)').first().getAttribute('aria-label');
    for (const [label, locator, reset] of [
      ['.scene-button', page.locator(`.scene-button[aria-label="${sceneLabel}"]`), false],
      ['.orbit-button', page.locator('.orbit-button'), true],
    ]) {
      await expect(locator).toBeVisible();
      const beforeMeasure = await measureBorderContrast(locator);
      const beforeBox = await locator.boundingBox();

      await locator.click();
      await expect(locator).toHaveClass(/\bactive\b/);
      await expect(locator).toHaveAttribute('aria-pressed', 'true');
      await page.evaluate(() => document.activeElement?.blur());

      const afterBox = await locator.boundingBox();
      expect(Math.abs(afterBox.width - beforeBox.width), `${theme.name} ${label} active width shift`).toBeLessThan(0.05);
      expect(Math.abs(afterBox.height - beforeBox.height), `${theme.name} ${label} active height shift`).toBeLessThan(0.05);

      await expect(locator).toHaveCSS('background-color', theme.focusBg);
      await expect(locator).toHaveCSS('color', theme.focusColor);
      await expect(locator).toHaveCSS('border-top-color', theme.focusBg);
      await expect(locator.locator('svg')).toHaveCSS('color', theme.focusColor);

      const afterMeasure = await measureBorderContrast(locator);
      expect(
        contrastRatio(afterMeasure.fillBg, beforeMeasure.fillBg),
        `${theme.name} ${label} active-to-inactive fill contrast`,
      ).toBeGreaterThanOrEqual(3.0);

      const boxShadow = await locator.evaluate((el) => getComputedStyle(el).boxShadow);
      expect(boxShadow, `${theme.name} ${label} active inset ring`).toContain('inset');

      // Keyboard :focus-visible remains distinct on active buttons even under reduced motion.
      await page.keyboard.press('Tab');
      await locator.focus();
      await expect(locator).toHaveCSS('outline-style', 'solid');
      await expect(locator).toHaveCSS('outline-width', '2px');
      await expect(locator).toHaveCSS('outline-color', theme.focusBg);
      await expect(locator).toHaveCSS('outline-offset', '3px');

      if (reset) {
        await locator.click();
        await expect(locator).toHaveAttribute('aria-pressed', 'false');
      }
    }

    // 3. Climate .step and off-state .power borders (>= 3.0:1 vs parent container),
    // plus focused on-state .power solid outline vs transparent outline on off-state .power.
    await page.locator('.room-tab').first().click();
    await page.locator('.device-filter[data-kind="acs"]').click();
    if (await page.locator('.climate-card:not(.on)').count() === 0) {
      await page.locator('.climate-card.on .power').first().click();
    }
    for (const selector of ['.climate-card .step', '.climate-card:not(.on) .power']) {
      const control = page.locator(selector).first();
      await expect(control).toBeVisible();
      const m = await measureBorderContrast(control);
      expect(m.borderColor, `${theme.name} ${selector} border-color`).toBe(theme.controlBorder);
      expect(m.vsParent, `${theme.name} ${selector} contrast vs parent`).toBeGreaterThanOrEqual(3.0);
    }
    await page.keyboard.press('Tab');
    const offClimatePower = page.locator('.climate-card:not(.on) .power').first();
    await offClimatePower.focus();
    await expect(offClimatePower).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
    if (await page.locator('.climate-card.on').count() === 0) {
      await offClimatePower.click();
    }
    const onClimatePower = page.locator('.climate-card.on .power').first();
    await page.keyboard.press('Tab');
    await onClimatePower.focus();
    await expect(onClimatePower).toHaveCSS('outline-style', 'solid');
    await expect(onClimatePower).toHaveCSS('outline-width', '2px');
    await expect(onClimatePower).toHaveCSS('outline-color', theme.focusBg);
    await expect(onClimatePower).toHaveCSS('outline-offset', '3px');
    expect((await measureBorderContrast(onClimatePower)).outlineVsParent, `${theme.name} .on .power outline contrast`).toBeGreaterThanOrEqual(3.0);

    // 4. Light modal .light-preset and .color-swatch borders (>= 3.0:1 vs parent container),
    // plus solid focus outlines on .light-power.on and .light-preset[aria-pressed="true"].
    await page.locator('.device-filter[data-kind="lights"]').click();
    await page.locator('.light-adjust:not([hidden])').first().click();
    await expect(page.locator('.light-modal')).toBeVisible();
    const lightPower = page.locator('.light-power');
    if (await lightPower.getAttribute('aria-pressed') !== 'true') {
      await lightPower.click();
    }
    await expect(lightPower).toHaveClass(/\bon\b/);
    await page.keyboard.press('Tab');
    await lightPower.focus();
    await expect(lightPower).toHaveCSS('outline-style', 'solid');
    await expect(lightPower).toHaveCSS('outline-width', '2px');
    await expect(lightPower).toHaveCSS('outline-color', theme.focusBg);
    await expect(lightPower).toHaveCSS('outline-offset', '3px');
    expect((await measureBorderContrast(lightPower)).outlineVsParent, `${theme.name} .light-power.on outline contrast`).toBeGreaterThanOrEqual(3.0);

    const preset = page.locator('.light-preset[aria-pressed="false"]').first();
    await expect(preset).toBeVisible();
    const presetMeasure = await measureBorderContrast(preset);
    expect(presetMeasure.borderColor, `${theme.name} .light-preset border-color`).toBe(theme.controlBorder);
    expect(presetMeasure.vsParent, `${theme.name} .light-preset contrast vs parent`).toBeGreaterThanOrEqual(3.0);

    await preset.click();
    const selectedPreset = page.locator('.light-preset[aria-pressed="true"]').first();
    await expect(selectedPreset).toBeVisible();
    await page.keyboard.press('Tab');
    await selectedPreset.focus();
    await expect(selectedPreset).toHaveCSS('outline-style', 'solid');
    await expect(selectedPreset).toHaveCSS('outline-width', '2px');
    await expect(selectedPreset).toHaveCSS('outline-color', theme.focusBg);
    await expect(selectedPreset).toHaveCSS('outline-offset', '3px');
    expect((await measureBorderContrast(selectedPreset)).outlineVsParent, `${theme.name} .light-preset[aria-pressed="true"] outline contrast`).toBeGreaterThanOrEqual(3.0);

    const unselectedSwatch = page.locator('.color-swatch[aria-pressed="false"]').first();
    await expect(unselectedSwatch).toBeVisible();
    const swatchColor = await unselectedSwatch.getAttribute('data-color');
    const swatch = page.locator(`.color-swatch[data-color="${swatchColor}"]`);
    const swatchMeasure = await measureBorderContrast(swatch);
    expect(swatchMeasure.borderWidth, `${theme.name} .color-swatch border-width`).toBe('2px');
    expect(swatchMeasure.borderStyle, `${theme.name} .color-swatch border-style`).toBe('solid');
    expect(swatchMeasure.borderColor, `${theme.name} .color-swatch border-color`).toBe(theme.controlBorder);
    expect(swatchMeasure.vsParent, `${theme.name} .color-swatch contrast vs parent`).toBeGreaterThanOrEqual(3.0);

    await swatch.hover();
    await expect(swatch).toHaveCSS('border-top-color', theme.controlBorderActive);
    await page.mouse.move(0, 0);

    const swatchBefore = await swatch.boundingBox();
    await swatch.click();
    await expect(swatch).toHaveAttribute('aria-pressed', 'true');
    const swatchAfter = await swatch.boundingBox();
    expect(Math.abs(swatchAfter.width - swatchBefore.width), `${theme.name} .color-swatch width shift`).toBeLessThan(0.05);
    expect(Math.abs(swatchAfter.height - swatchBefore.height), `${theme.name} .color-swatch height shift`).toBeLessThan(0.05);
    await page.locator('.light-modal .back-button').click();

    // 5. Settings .secondary buttons, .primary focus outline, and .appearance-option.selected pill + zero layout shift.
    await openSettings(page);
    const secondary = page.locator('.sync-panel .secondary').first();
    await expect(secondary).toBeVisible();
    const secondaryMeasure = await measureBorderContrast(secondary);
    expect(secondaryMeasure.borderColor, `${theme.name} .secondary border-color`).toBe(theme.controlBorder);
    expect(secondaryMeasure.vsParent, `${theme.name} .secondary contrast vs parent`).toBeGreaterThanOrEqual(3.0);

    await page.keyboard.press('Tab');
    await secondary.focus();
    await expect(secondary).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');

    const primary = page.locator('.sync-panel .primary').first();
    await expect(primary).toBeVisible();
    await primary.focus();
    await expect(primary).toHaveCSS('outline-style', 'solid');
    await expect(primary).toHaveCSS('outline-width', '2px');
    await expect(primary).toHaveCSS('outline-color', theme.focusBg);
    await expect(primary).toHaveCSS('outline-offset', '3px');
    expect((await measureBorderContrast(primary)).outlineVsParent, `${theme.name} .primary outline contrast`).toBeGreaterThanOrEqual(3.0);

    const selectedAppearance = page.locator('.appearance-option.selected');
    const appearanceMeasure = await measureBorderContrast(selectedAppearance);
    expect(appearanceMeasure.borderWidth, `${theme.name} .appearance-option border-width`).toBe('1px');
    expect(appearanceMeasure.borderColor, `${theme.name} .appearance-option border-color`).toBe(theme.selectedBorder);
    expect(appearanceMeasure.vsParent, `${theme.name} .appearance-option contrast vs parent`).toBeGreaterThanOrEqual(3.0);
    expect(appearanceMeasure.vsFill, `${theme.name} .appearance-option contrast vs fill`).toBeGreaterThanOrEqual(3.0);

    const autoOption = page.locator('.appearance-option[data-appearance="auto"]');
    const autoBefore = await autoOption.boundingBox();
    await autoOption.click();
    const autoAfter = await autoOption.boundingBox();
    expect(Math.abs(autoAfter.width - autoBefore.width), `${theme.name} .appearance-option width shift`).toBeLessThan(0.05);
    expect(Math.abs(autoAfter.height - autoBefore.height), `${theme.name} .appearance-option height shift`).toBeLessThan(0.05);
  });
}

test('meets >= 4.5:1 text contrast for Light theme .setup-error when boot fails', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('house-control:webos:theme:v1', 'light');
  });
  await page.route('**/plans/demo-loft.json', (route) => route.fulfill({ status: 500, body: 'boot error' }));
  await page.goto('/');

  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('day');
  const setupError = page.locator('.setup .setup-error');
  await expect(setupError).toBeVisible();
  await expect(setupError).toHaveText('The bundled demo plan could not be loaded.');
  await expect(setupError).toHaveCSS('color', 'rgb(138, 79, 0)');

  const amberColor = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--amber)';
    document.body.append(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    return computed;
  });
  expect(amberColor).toBe('rgb(138, 79, 0)');

  const m = await measureBorderContrast(setupError);
  expect(m.color).toBe('rgb(138, 79, 0)');
  expect(m.textVsBg, 'Light theme .setup-error contrast vs composited ancestor background').toBeGreaterThanOrEqual(4.5);
});
