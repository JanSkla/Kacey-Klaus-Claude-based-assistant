/* SHIM until plugins/routine/test/routine-days.mjs stops importing the repo
   root's rules.js (it previews a rule over an altered day). The night's rules
   engine is the night-and-morning plugin's: plugins/night-and-morning/server/rules.js.
   Nothing in the app imports this file; delete it with that test's import
   (note: plugins/.staging/routine/NOTES.md). */
export * from './plugins/night-and-morning/server/rules.js';
