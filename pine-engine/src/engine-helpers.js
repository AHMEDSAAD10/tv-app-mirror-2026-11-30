// Small helpers re-exported by index.js.
import { parseHex } from './colors.js';

export function fromCssSafe(css) {
  try { return parseHex(css); } catch { return null; }
}
