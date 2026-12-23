/* =========================================================================
   tasks — client entry (Kacey 1: public/js/views/tasks.js, ui/runwins.js,
   the tasks / task / focus sections of index.html).

   - views: tasks (the list; nav entry Úkoly with the badge of open tasks
     for today), task (the phone's checklist runner), focus;
   - block: today (Dnešní úkoly — the home rail's slot and any layout cell);
   - overlay: runwins (a task's checklist as floating windows, desktop);
   - client service tasks.v1 for the shell's not-yet-ported views (calendar
     lane, brief, main, morning): { tasks, toggleTask, whenText, taskSummary,
     timedTasksOn, openWhen, openRunner, openFocus }.

   Data: the legacy app sections tasks / checklists / taskTags / tasksRev
   through the kit's store (GET /api/app, PUT /api/app/:section with base_rev
   and origin) — owned by this plugin's server.
   ========================================================================= */

import { store, due } from '/js/sdk/kit.js';
import {
  initTasks, disposeTasks, mountToday, unmountToday, renderToday, renderTasks,
  tasks, toggleTask, whenText, taskSummary, timedTasksOn, openWhen, openRunner, openFocus, openNewTask, openMenu
} from './tasks.js';
import { setOverlayHost } from './runwins.js';

export default function register(k) {
  var views = [
    k.view({
      id: 'tasks', template: './view.html', css: './view.css', className: 'view--wide view--fit',
      actions: [{ icon: 'plus', label: 'Nový úkol', onClick: openNewTask }, { icon: 'more', label: 'Další volby úkolů', onClick: openMenu }]
    }),
    k.view({ id: 'task', template: './task.html', className: 'view--full' }),
    k.view({ id: 'focus', template: './focus.html', className: 'view--full view--bleed' })
  ];

  k.overlay({
    id: 'runwins',
    mount: function (node) { setOverlayHost(node); }
  });

  k.provide('tasks.v1', {
    tasks: tasks,
    toggleTask: toggleTask,
    whenText: whenText,
    taskSummary: taskSummary,
    timedTasksOn: timedTasksOn,
    openWhen: openWhen,
    openRunner: openRunner,
    openFocus: openFocus
  });

  k.block({
    id: 'today',
    css: './view.css',
    mount: function (host) {
      // In the home rail's slot the host is the card itself; in a layout cell, a card inside it.
      var card = host.classList.contains('card') ? host : host.appendChild(document.createElement('section'));
      card.classList.add('card');
      mountToday(card);
    },
    unmount: function (host) {
      var card = host.classList.contains('card') ? host : host.querySelector('section.card');
      unmountToday(card);
    }
  });

  /* The nav's badge: "2/5", how many of today's (and the overdue) are done. */
  function badge() {
    var today = tasks().filter(function (t) { var b = due.bucketOf(t); return b === 'today' || b === 'overdue'; });
    k.nav.badge('tasks', today.length ? today.filter(function (t) { return t.done; }).length + '/' + today.length : '');
  }

  Promise.all(views.map(function (v) { return v && v.mounted; })).then(function () {
    initTasks(k);
    renderToday();
    renderTasks();
    badge();
  });
  store.onChange(function () { if (k.alive()) badge(); });
  k.events.on('clock', badge);
  var timer = setInterval(function () { if (k.alive()) badge(); }, 60000);
  k.onDispose(function () { clearInterval(timer); disposeTasks(); });
}
