import type { RGB, RGBA } from './types';

export const clampChannel = (value: number): number => Math.max(0, Math.min(255, value));
export const clampAlpha = (value: number): number => Math.max(0, Math.min(1, value));

export const over = (fg: RGBA, bg: RGB): RGB => {
  const a = clampAlpha(fg[3]);
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
};

export const luminance = (rgb: RGB): number => {
  const linear = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
};

export const contrastBetween = (left: RGB, right: RGB): number => {
  const a = luminance(left);
  const b = luminance(right);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

export const channelDiff = (left: RGB, right: RGB): number =>
  Math.max(
    Math.abs(left[0] - right[0]),
    Math.abs(left[1] - right[1]),
    Math.abs(left[2] - right[2]),
  );

/** Parse an `rgb(...)`/`rgba(...)` CSS colour string (the form the probe's fast path handles). */
export const parseRgbColor = (key: string): RGBA => {
  const inner = /^rgba?\(([^)]+)\)$/.exec(key)?.[1] ?? '';
  const parts = inner.split(/[\s,/]+/).filter(Boolean);
  const r = parseFloat(parts[0] ?? '0');
  const g = parseFloat(parts[1] ?? '0');
  const b = parseFloat(parts[2] ?? '0');
  const rawAlpha = parts[3];
  const a =
    rawAlpha === undefined
      ? 1
      : rawAlpha.endsWith('%')
        ? parseFloat(rawAlpha) / 100
        : parseFloat(rawAlpha);
  return [clampChannel(r), clampChannel(g), clampChannel(b), clampAlpha(a)];
};

/** Minimum contrast ratio for a text size/weight: large text is 3:1, otherwise 4.5:1. */
export const contrastThreshold = (fontSize: number, fontWeight: number): number =>
  fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700) ? 3 : 4.5;
