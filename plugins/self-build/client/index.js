/* =========================================================================
   self-build — client. (Kacey 1: public/js/views/upgrade.js, its markup in
   public/index.html — #upChipWrap, the #upgrade section, #upModal / #upToast /
   #upSwitch — and its rules in public/styles.css; protocol.js's `upgrade`
   case and noteVersion on `ready`; app.js initUpgrade().)

     chip     self-build.job       the core job in the header
     overlay  self-build.dialogs   the toasts, the switch screen
     view     upgrade              Porovnání of the whole app (#upgrade, no nav entry)
     chip     self-build.build     the plugin builds: state, or "úprava: …"
     view     builds               Vylepšení: what is being built, both lanes (#builds, builds.js)
     view     compare              Porovnání of a plugin's two versions (#compare, no nav entry)

   A copy of the app framed in the comparison (?embed=1) shows none of it, as
   in Kacey 1. The server pushes nothing on connect: the job is fetched at
   load and on every reconnect (net:ready), and a different server version
   there means a switch happened → the page reloads into it.
   ========================================================================= */

import { EMBED, MOCK } from '/js/sdk/kit.js';
import {
  mountChip, mountOverlay, unmountOverlay, mountView, unmountView, enterView, leaveView,
  receiveUpgrade, noteVersion, refresh,
} from './upgrade.js';
import * as builds from './builds.js';

export default function register(k) {
  if (EMBED) return;

  k.view({
    id: 'upgrade',
    className: 'view--wide',
    template: './view.html',
    css: './view.css',
    mount: function () { mountView(); },
    enter: function () { enterView(); },
    leave: function () { leaveView(); },
    unmount: function () { unmountView(); },
  });

  k.headerChip({ id: 'job', order: 10, mount: mountChip });
  k.overlay({
    id: 'dialogs',
    mount: function (node) { mountOverlay(node); },
    unmount: unmountOverlay,
  });

  builds.init(k);
  k.view({ id: 'builds', className: 'view--wide', mount: builds.mountView, enter: builds.enterView, leave: builds.leaveView, unmount: builds.leaveView });
  k.view({ id: 'compare', className: 'view--wide', mount: builds.mountCompare, enter: builds.enterCompare, leave: builds.leaveCompare, unmount: builds.leaveCompare });
  k.headerChip({ id: 'build', order: 11, mount: builds.mountChip });
  k.provide('builds.v1', { list: builds.list });            // the page Pluginy: a tile for what is being built
  k.on('builds', builds.receive);
  k.turnContext(builds.turnContext);

  k.on('upgrade', function (msg) { receiveUpgrade(msg); });
  k.events.on('net:ready', function (info) {
    /* ?mock=1: the scripted `ready` carries a made-up version, never the
       server's — comparing it reloaded the page in a loop. */
    if (!MOCK) noteVersion(info && typeof info.version === 'string' ? info.version : '');
    refresh();
    builds.refresh();
  });
  // The version this page met first (the plugins may load after the first `ready`).
  fetch('/api/system').then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { if (d && typeof d.version === 'string') noteVersion(d.version); }, function () {});
  refresh();
  builds.refresh();
}
