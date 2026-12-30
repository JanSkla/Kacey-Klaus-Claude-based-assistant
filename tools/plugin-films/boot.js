import './kit.js';
const q = new URLSearchParams(location.search);
const film = (await import(`./films/${q.get('film')}.js`)).default;
const frame = await film.build();
await document.fonts.ready; await Promise.all(['600 40px Handjet', '500 26px "Instrument Sans"', '600 26px "Instrument Sans"'].map((f) => document.fonts.load(f)));
window.film = { seconds: film.seconds, poster: film.poster }; window.seek = (t) => { frame(t % film.seconds); };
seek(Number(q.get('t') || film.poster));
if (q.has('play')) { const go = (ms) => { seek(ms / 1000); requestAnimationFrame(go); }; requestAnimationFrame(go); }
window.ready = true;
