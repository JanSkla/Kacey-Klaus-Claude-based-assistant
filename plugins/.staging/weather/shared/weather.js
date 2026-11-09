/* =========================================================================
   WEATHER — the pure half (server AND browser): WMO codes in Czech, the day
   in a few words, the one-line form. Copied from Kacey 1 weather.js.
   ========================================================================= */

/* WMO weather codes → Czech, from calmest to roughest. `rank` decides which
   code speaks for a part of the day: the roughest one does. */
const CODES = [
  { max: 0,  rank: 0, word: 'jasno' },
  { max: 2,  rank: 1, word: 'polojasno' },
  { max: 3,  rank: 2, word: 'zataženo' },
  { max: 48, rank: 3, word: 'mlha' },
  { max: 57, rank: 4, word: 'mrholení' },
  { max: 67, rank: 6, word: 'déšť' },
  { max: 77, rank: 7, word: 'sníh' },
  { max: 82, rank: 5, word: 'přeháňky' },
  { max: 86, rank: 7, word: 'sněhové přeháňky' },
  { max: 99, rank: 8, word: 'bouřky' },
];

export function codeWord(code) {
  const c = CODES.find((x) => code <= x.max);
  return c || CODES[CODES.length - 1];
}

const PARTS = [
  { word: 'dopoledne', from: 6, to: 12 },
  { word: 'odpoledne', from: 12, to: 18 },
  { word: 'večer', from: 18, to: 22 },
];

/**
 * The day in a few words, from Open-Meteo's hourly arrays. Pure.
 * Rain (or worse) in only one part of the day says when: "odpoledne
 * přeháňky"; otherwise the roughest weather of the day: "zataženo".
 * `temp_c` is the temperature at 08:00 — what the morning feels like.
 */
export function summarize(hourly, date) {
  const times = hourly?.time || [];
  const codes = hourly?.weather_code || hourly?.weathercode || [];
  const temps = hourly?.temperature_2m || [];
  const at = (h) => times.indexOf(`${date}T${String(h).padStart(2, '0')}:00`);
  const i8 = at(8);
  if (i8 < 0) return null;
  const roughest = (from, to) => {
    let best = null;
    for (let h = from; h < to; h++) {
      const i = at(h);
      if (i < 0 || codes[i] == null) continue;
      const c = codeWord(codes[i]);
      if (!best || c.rank > best.rank) best = c;
    }
    return best;
  };
  const day = roughest(6, 22);
  if (!day) return null;
  let summary = day.word;
  if (day.rank >= 4) {
    const wet = PARTS.filter((p) => { const c = roughest(p.from, p.to); return c && c.rank >= 4; });
    if (wet.length === 1) summary = `${wet[0].word} ${day.word}`;
  }
  const temp = temps[i8];
  return {
    temp_c: typeof temp === 'number' ? Math.round(temp) : null,
    summary_day: summary,
    summary_short: day.word,
  };
}

/** "11 °C, odpoledne přeháňky" — for the brief's input. */
export function weatherLine(w) {
  if (!w) return '';
  return [w.temp_c != null ? `${w.temp_c} °C` : null, w.summary_day].filter(Boolean).join(', ');
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
