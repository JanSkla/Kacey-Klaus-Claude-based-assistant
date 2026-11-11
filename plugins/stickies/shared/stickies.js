/* stickies — pure helpers shared by the server and the page. */

/** At most this many notes: more would cover the screen they are meant to help with. */
export const MAX = 12;
export const TEXT_MAX = 2000;
export const SIZE = { w: 240, h: 180, minW: 180, minH: 110, max: 2000 };
export const POS_MAX = 10000;
export const KEEP_DELETED_MS = 24 * 3600 * 1000;

export const int = (v, lo, hi) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : Math.min(hi, Math.max(lo, Math.round(+v))));
export const cleanText = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').slice(0, TEXT_MAX);

/** "1 lísteček", "3 lístečky", "5 lístečků". */
export function count(n) { return n === 1 ? '1 lísteček' : n < 5 ? n + ' lístečky' : n + ' lístečků'; }
