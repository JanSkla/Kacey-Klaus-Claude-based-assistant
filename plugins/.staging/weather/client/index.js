/* =========================================================================
   weather — client. One block, "Počasí" (weather.now): the logical day's
   kept forecast in the morning's words ("11 °C" / "odpoledne přeháňky"),
   the place, and Obnovit. Kacey 1 showed the weather only on the morning
   screen and in the Brief (both night-and-morning's); this block is new and
   built from existing components (.card, .big, .muted, .btn) — design: pending.

   Data: GET /p/weather/day (fetches once when nothing is kept), POST
   /p/weather/refresh. Follows the server event 'weather.changed' (a newer
   forecast, e.g. the night run's or the T−5 rewrite's) and 'clock.day'.
   ========================================================================= */

import { el, fill } from '/js/sdk/kit.js';
import { weatherLine } from '../shared/weather.js';

export default function register(k) {
  var mounted = new Set();

  function render(host, data, busy) {
    var w = data && data.weather;
    var place = (data && data.place) || '';
    var refresh = el('button.btn.btn--sm.push', {
      type: 'button',
      disabled: busy || (data && data.enabled === false) ? true : null,
      title: data && data.enabled === false ? 'Předpověď je vypnutá v nastavení pluginu.' : 'Stáhnout novou předpověď',
      onclick: function () { refreshNow(host); }
    }, busy ? 'Stahuji…' : 'Obnovit');

    var body;
    if (!data) body = [el('p.muted-3', 'Načítám…')];
    else if (data.error) body = [el('p.muted-3', data.error)];
    else if (!w) body = [el('p.muted-3', data.enabled === false ? 'Předpověď je vypnutá.' : 'Předpověď na dnešek zatím nemám.')];
    else {
      body = [
        w.temp_c != null ? el('p.big.num.weather__temp', w.temp_c + ' °C') : null,
        el('p.muted.weather__sum', w.summary_day || weatherLine(w))
      ];
    }

    fill(host, el('section.card.weather', { 'data-plugin': 'weather' }, [
      el('div.card__head', [
        el('h2.card__title', ['Počasí', place ? el('span.card__meta', ' · ' + place) : null]),
        refresh
      ]),
      el('div.card__body.weather__body', body)
    ]));
  }

  function load(host) {
    return k.api.json('day').then(function (data) {
      if (!mounted.has(host)) return;
      if (data && data.ok) host.__weather = data;
      render(host, data && data.ok ? data : { error: (data && data.error) || 'Předpověď se nenačetla.' });
    }).catch(function () {
      if (mounted.has(host)) render(host, { error: 'Jsem offline — předpověď se nenačetla.' });
    });
  }

  function refreshNow(host) {
    render(host, host.__weather || { weather: null }, true);
    return k.api.json('refresh', { method: 'POST', body: {} }).then(function (data) {
      if (!mounted.has(host)) return;
      if (!data || !data.ok) {
        k.ui.toast((data && data.error) || 'Předpověď se nestáhla.');
        return load(host);
      }
      if (!data.fresh) k.ui.toast('Novou předpověď se nepodařilo stáhnout — ukazuji uloženou.');
      var shown = Object.assign({ enabled: true }, data);
      host.__weather = shown;
      render(host, shown);
    }).catch(function () {
      k.ui.toast('Jsem offline — předpověď se nestáhla.');
      load(host);
    });
  }

  k.block({
    id: 'now',
    css: './view.css',
    mount: function (host) {
      mounted.add(host);
      render(host, null);
      load(host);
    },
    unmount: function (host) { mounted.delete(host); }
  });

  function reloadAll() { mounted.forEach(function (h) { load(h); }); }
  k.events.on('weather.changed', reloadAll);
  k.events.on('clock.day', reloadAll);
}
