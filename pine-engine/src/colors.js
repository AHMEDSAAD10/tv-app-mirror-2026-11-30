// Pine color model. A color is a plain number 0xAARRGGBB (alpha 255 =
// opaque). Pine's `transp` (0..100, 100 = fully transparent) maps to
// alpha = round(255 * (100 - transp) / 100).
export const NA_COLOR = NaN;

export function packColor(r, g, b, a = 255) {
  return ((a & 255) * 0x1000000 + (r & 255) * 0x10000 + (g & 255) * 0x100 + (b & 255)) >>> 0;
}
export function unpackColor(c) {
  return { a: (c >>> 24) & 255, r: (c >>> 16) & 255, g: (c >>> 8) & 255, b: c & 255 };
}
export function parseHex(s) {
  const m = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(String(s).trim());
  if (!m) throw new Error('Invalid color literal: ' + s);
  const h = m[1];
  if (h.length === 6) return (0xFF000000 + parseInt(h.slice(0, 2), 16) * 0x10000 + parseInt(h.slice(2, 4), 16) * 0x100 + parseInt(h.slice(4, 6), 16)) >>> 0;
  // #RRGGBBAA: Pine's 8-digit form puts alpha last; convert to 0xAARRGGBB.
  const a = parseInt(h.slice(6, 8), 16);
  return a * 0x1000000 + parseInt(h.slice(0, 2), 16) * 0x10000 + parseInt(h.slice(2, 4), 16) * 0x100 + parseInt(h.slice(4, 6), 16);
}
export function toCss(c) {
  if (typeof c !== 'number' || Number.isNaN(c)) return null;
  const u = unpackColor(c);
  return u.a >= 255 ? `rgb(${u.r}, ${u.g}, ${u.b})` : `rgba(${u.r}, ${u.g}, ${u.b}, ${(u.a / 255).toFixed(3)})`;
}
export function colorNew(c, transp) {
  const t = Math.max(0, Math.min(100, transp | 0));
  const a = Math.round(255 * (100 - t) / 100);
  return (a * 0x1000000 + (c & 0xFFFFFF)) >>> 0;
}
export function colorRgb(r, g, b, transp = 0) {
  const a = 255 - Math.round(255 * Math.max(0, Math.min(100, transp | 0)) / 100);
  return packColor(r, g, b, a);
}
export function lerp(a, b, t) { return a + (b - a) * t; }
export function colorFromGradient(value, bottomValue, bottomColor, topValue, topColor) {
  const t = (value - bottomValue) / (topValue - bottomValue);
  if (!Number.isFinite(t)) return bottomColor;
  const cl = Math.max(0, Math.min(1, t));
  const c1 = unpackColor(bottomColor), c2 = unpackColor(topColor);
  return packColor(Math.round(lerp(c1.r, c2.r, cl)), Math.round(lerp(c1.g, c2.g, cl)),
    Math.round(lerp(c1.b, c2.b, cl)), Math.round(lerp(c1.a, c2.a, cl)));
}

// Pine's named colors (same values as the CSS extended keyword set Pine uses).
const NAMED = {
  aqua: 0xFF00FFFF, black: 0xFF000000, blue: 0xFF0000FF, fuchsia: 0xFFFF00FF,
  gray: 0xFF808080, green: 0xFF008000, lime: 0xFF00FF00, maroon: 0xFF800000,
  navy: 0xFF000080, olive: 0xFF808000, orange: 0xFFFFA500, purple: 0xFF800080,
  red: 0xFFFF0000, silver: 0xFFC0C0C0, teal: 0xFF008080, white: 0xFFFFFFFF,
  yellow: 0xFFFFFF00,
};
export function namedColor(name) {
  const v = NAMED[name];
  if (v === undefined) throw new Error('Unknown color name: ' + name);
  return v;
}
export const NAMED_COLORS = NAMED;
