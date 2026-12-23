/* =========================================================================
   The routine's categories — shared by the browser and the server.

   The weekly planner paints with these, the calendar lane draws them, Kacey's
   tools paint with them, and the night routine's rules trigger on them
   (docs/DREAM.md §8). One list, so a new category cannot exist in one place
   and be refused in another.

   No DOM here, and no imports: server-side modules load this file as it is,
   like due.js. The colours are data, not tokens (DESIGN.md §2).
   ========================================================================= */

export var CATS = {
  routine: { label: 'Rutina', color: '#D99A1C' },
  gym:     { label: 'Pohyb',  color: '#E0609C' },
  work:    { label: 'Práce',  color: '#1D9E92' },
  study:   { label: 'Studium', color: '#8E6CF0' },
  free:    { label: 'Volno',  color: '#3F9E58' },
  commute: { label: 'Cesta',  color: '#8d8d8d' }
};

export var CATEGORY_KEYS = Object.keys(CATS);

/* A class's type, for a block from a school timetable: a tag at the top of the
   block's edge in the calendar (Claude Design "Kacey Desktop" / DayTimeline).
   Light tints, so they read against any category colour. */
export var KINDS = {
  pr:  { label: 'přednáška', color: '#fddc69', word: 'žlutá' },
  cv:  { label: 'cvičení',   color: '#a7f0ba', word: 'zelená' },
  lab: { label: 'laboratoř', color: '#a6c8ff', word: 'modrá' }
};

export var KIND_KEYS = Object.keys(KINDS);
