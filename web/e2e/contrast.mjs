// Minimal, dependency-free WCAG 2.x color parsing, alpha compositing,
// relative luminance, and contrast ratio helpers for E2E accessibility checks.

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function parseChannel(raw) {
  if (raw.endsWith('%')) {
    const pct = Number(raw.slice(0, -1));
    if (!Number.isFinite(pct)) return NaN;
    return clamp((pct / 100) * 255, 0, 255);
  }
  const value = Number(raw);
  return Number.isFinite(value) ? clamp(value, 0, 255) : NaN;
}

function parseAlpha(raw) {
  if (raw === undefined) return 1;
  if (raw.endsWith('%')) {
    const pct = Number(raw.slice(0, -1));
    if (!Number.isFinite(pct)) return NaN;
    return clamp(pct / 100, 0, 1);
  }
  const value = Number(raw);
  return Number.isFinite(value) ? clamp(value, 0, 1) : NaN;
}

/** Parses a hex, rgb/rgba, or 'transparent' CSS color (or RGBA object) into { r, g, b, a }. */
export function parseColor(input) {
  if (input && typeof input === 'object') {
    const { r, g, b, a = 1 } = input;
    if ([r, g, b, a].every(Number.isFinite)) {
      return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) };
    }
    throw new Error(`Invalid color object: ${JSON.stringify(input)}`);
  }
  if (typeof input !== 'string') throw new Error(`Unsupported color: ${String(input)}`);

  const text = input.trim().toLowerCase();
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

  if (text.startsWith('#')) {
    const hex = text.slice(1);
    if (/^[0-9a-f]{3,4}$/.test(hex)) {
      const [r, g, b, a = 'ff'] = hex.split('').map(ch => ch + ch);
      return {
        r: parseInt(r, 16),
        g: parseInt(g, 16),
        b: parseInt(b, 16),
        a: parseInt(a, 16) / 255,
      };
    }
    if (/^[0-9a-f]{6}(?:[0-9a-f]{2})?$/.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
    throw new Error(`Invalid hex color: ${input}`);
  }

  const fn = /^rgba?\(\s*([^)]+)\s*\)$/.exec(text);
  if (fn) {
    const body = fn[1].trim();
    const parts = body.includes(',')
      ? body.split(/\s*,\s*/)
      : body.replace(/\s*\/\s*/, ' ').split(/\s+/);
    if (parts.length === 3 || parts.length === 4) {
      const r = parseChannel(parts[0]);
      const g = parseChannel(parts[1]);
      const b = parseChannel(parts[2]);
      const a = parseAlpha(parts[3]);
      if ([r, g, b, a].every(Number.isFinite)) return { r, g, b, a };
    }
  }

  throw new Error(`Unsupported CSS color: ${input}`);
}

/** Alpha-composites foreground over background using Porter-Duff source-over. */
export function compositeOver(foreground, background) {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  const a = fg.a + bg.a * (1 - fg.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
    a,
  };
}

function linearize(channel) {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Computes WCAG 2.x relative luminance (0 for black, 1 for white). */
export function relativeLuminance(color) {
  const { r, g, b } = parseColor(color);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/** Computes WCAG 2.x contrast ratio (1..21), compositing semi-transparent foregrounds over background. */
export function contrastRatio(foreground, background) {
  const bg = parseColor(background);
  const fgRaw = parseColor(foreground);
  const fg = fgRaw.a < 1 ? compositeOver(fgRaw, bg) : fgRaw;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
