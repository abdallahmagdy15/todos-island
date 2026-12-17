'use strict';
let snap = null, expanded = false, pinned = false, belowLeft = 0; // belowLeft: tasks not listed yet (the T3 bottom hint)
// few first, more on scroll (owner 2026-09-28, round 2 — the "N more" pill is gone): every appearance lists ISLAND_FEW
// tasks; scrolling down (wheel, or ↓ past the last row) loads up to ISLAND_CAP; past that, one line to the tasks window.
const ISLAND_FEW = 5, ISLAND_CAP = 10;
let dismissT = null;
let islandHovered = false; // pointer anywhere on the island window → the timer sits FULL, whatever you click
let counting = false; // a dismiss countdown is running (re-renders never restart or pause it)
let animating = 0, pendingSnap = null; // a snapshot arriving mid-animation waits — re-rendering would kill the moving row

const { esc, bangCls, inline, plain } = window.UI;
const $ = id => document.getElementById(id);
let LANG = 'en';
window.UI.hydrateIcons(); // one icon set (ui-shared.js ICONS) for every window
window.I18N.applyDoc(LANG); // placeholders/titles/aria have no inline fallback — apply once at load, not only on a language change
const T = (k, prm) => window.I18N.t(LANG, k, prm);

function dueHtml(t) {
  if (!t.dueText) return '';
  const cls = t.dueState === 'today' ? 'due today' : t.dueState === 'overdue' ? 'due overdue' : 'due';
  // overdue never relies on color alone: the date and "Nd late" swap in one slot (UI.lateFlip)
  if (t.dueState === 'overdue' && t.dueTs) return `<span class="${cls}">${window.UI.lateFlip(t.dueText, t.dueTs)}</span>`;
  return `<span class="${cls}">${esc(t.dueState === 'today' ? T('isl.due.today') + (t.dueTime ? ' ' + t.dueTime : '') : t.dueText)}</span>`;
}
// subtasks: the note's own [ ] / [x] brackets (like the parent task). Open ones always show; done ones fold behind
// one quiet "[x] N done" line and unfold while the pointer rests on it (owner, 2026-09-27).
const RANK_SUB = { '!!!': 3, '!!': 2, '!': 1 };
const subBang = s => s.p ? `<span class="bang sbang ${bangCls(s.p)}">${esc(s.p)}</span>` : '';
let sdOpen = new Set(); // open folds, by "file:id|more" / "…|done" (see the fold handlers below)
const OPEN_SHOW = 3; // owner 2026-10-06: 3 open subtasks show, the rest fold
function subsHtml(subs, attrs = '', key = '') {
  const one = (s, i) => `<div class="sub${s.done ? ' done' : ''}${s.ph ? ' ph' : ''}${s.under && !s.done ? ' substep' : ''}" style="--i:${Math.min(i, 6)}" data-sub="${esc(s.t)}"${attrs}><span class="sb">${s.done ? '[x]' : '[ ]'}</span>${subBang(s)}<span class="st">${window.UI.taskIcon(s.i)}${inline(s.t)}${window.UI.subNotesHtml(s)}</span>${window.UI.subImgHtml(s)}${s.pt ? window.UI.attClipHtml(s.pt) : ''}${window.UI.subCopyHtml()}${s.ed ? `<button class="sedit" type="button" data-pedit="${esc(s.ed)}" title="${esc(T('pin.edit'))}" aria-label="${esc(T('pin.edit'))}: ${esc(plain(s.t))}">${window.UI.icon('pencil')}</button>` : ''}</div>`; // ed = a 📌 item's task id: its Edit (owner 2026-11-29)
  // open subtasks lead with the most important (owner 2026-09-29): !!! → !! → ! → none; ties keep note order (stable)
  // phases (owner 2026-10-29): an open step stays right under its phase; the units sort by their head, steps inside
  const byRank = arr => [...arr].sort((a, b) => (RANK_SUB[b.p] || 0) - (RANK_SUB[a.p] || 0));
  // (a done phase that still has open steps stays up with them, faded); every other done one folds below
  const open = window.UI.subUnits(subs, byRank).flatMap(u => { const st = u.steps.filter(x => !x.done); return !u.head.done || st.length ? [u.head, ...st] : []; });
  const done = subs.filter(x => x.done && !open.includes(x));
  // a fold remembers it is open across re-renders (sdOpen, keyed by task + fold), so ticking a subtask inside it never
  // snaps it shut (owner 2026-10-08); `now` = painted open at once, no reveal again
  const foldOf = (arr, lk, kind) => {
    if (!arr.length) return '';
    const fk = key + '|' + kind, on = sdOpen.has(fk);
    return `<div class="subs-done${on ? ' open now' : ''}" data-fold="${esc(fk)}"><div class="sd-sum"><span class="cw-fill" aria-hidden="true"></span><span>${esc(T(lk, { n: arr.length }))}</span>${window.UI.icon('chevronDown', 'sd-ch')}</div><div class="sd-wrap"><div class="sd-in">${arr.map(one).join('')}</div></div></div>`;
  };
  // a task never eats the island (owner 2026-10-06: "I need to see the top 3"): the first OPEN_SHOW open subtasks show,
  // the rest fold behind one "[ ] N more" line that opens on a rest — the same fold as the done ones
  return open.slice(0, OPEN_SHOW).map(one).join('') + foldOf(open.slice(OPEN_SHOW), 'isl.sub.moreN', 'more') + foldOf(done, 'isl.sub.doneN', 'done');
}
// priority sits on the right with the date, as a MARK only (owner 2026-11-11): it changes from the row's floating
// Priority tab (UI.editTab onPrio), ! → !! → !!! → none, undoable. No priority → nothing.
const PRIO_NEXT = { '': '!', '!': '!!', '!!': '!!!', '!!!': '' };
const bangHtml = t => (t.priority ? `<span class="bang ${bangCls(t.priority)}">${esc(t.priority)}</span>` : '');
// the island's order is FROZEN while it is shown (owner 2026-10-01, again 2026-11-11: "no live reorder"): a priority
// change never moves, re-sorts or scrolls anything; the next appearance sorts fresh. Keyed by the task's hidden uid:
// the id carries the priority, so keying by id dropped a re-prioritised row to the bottom until its rank was re-mapped.
let frozenOrder = null;
const keyOf = t => t.uid || t.id;
const freezeSort = items => !frozenOrder ? items : items.map((t, i) => [t, frozenOrder.has(keyOf(t)) ? frozenOrder.get(keyOf(t)) : 1e9 + i])
  .sort((a, b) => a[1] - b[1]).map(x => x[0]);
// a fresh appearance (owner 2026-11-11): Now first, then PRIORITY (above the due date), then due (soonest; none last),
// then last edit — the island only; the tasks window keeps the snapshot's order. Array.sort is stable.
const RANK_T = { '!!!': 3, '!!': 2, '!': 1 };
const islandSort = items => [...items].sort((a, b) => ((b.active ? 1 : 0) - (a.active ? 1 : 0))
  || ((RANK_T[b.priority] || 0) - (RANK_T[a.priority] || 0))
  || ((a.dueTs || Infinity) - (b.dueTs || Infinity))
  || ((b.updatedTs || 0) - (a.updatedTs || 0)));
function rowHtml(t) {
  const subsBadge = t.subs.length ? `<span class="row-sub">${T('isl.sub.badge', { a: t.subs.filter(s => !s.done).length, b: t.subs.length })}</span>` : '';
  const notes = (t.notes || []).map((n, i) => `<div class="rd-note" style="--i:${Math.min(i, 6)}">${inline(n)}</div>`).join('');
  const detail = notes || t.subs.length ? `<div class="rd-wrap"><div class="rd-inner">${notes}${subsHtml(t.subs, '', t.file + ':' + t.id)}</div></div>` : '';
  const timed = snap && snap.timer && snap.timer.id === t.id;
  return `<div class="fold"><div class="fold-in"><div class="row${timed ? ' timed' : ''}" data-id="${esc(t.id)}" data-uid="${esc(t.uid || '')}" data-file="${t.file}" data-nav tabindex="-1" aria-label="${esc(plain(t.title))}" ${t.shadow ? 'data-shadow draggable="false"' : 'draggable="true"'}>
    <div class="row-main"><span class="rtitle"><span class="tt">${window.UI.taskIcon(t.icon)}${inline(t.title)}</span></span>${detail}</div>
    <span class="meta">${timed ? `<span class="tmark" title="${esc(T('timer.on'))}">${window.UI.icon('timer')}</span>` : ''}${subsBadge}${bangHtml(t)}${dueHtml(t)}${window.UI.attClipHtml(t)}${window.UI.linkMarkHtml(t)}</span>
  </div></div></div>`;
}

// Dismiss timer. ONE rule, applied by armDismiss() after anything that could matter (render, hover, pin, show):
//   pinned / broken note → no timer, held full
//   otherwise it COUNTS from the moment the island shows (owner 2026-10-06: timed pop, shortcut and touchpad tap alike;
//   keyboard mode no longer holds it) · the pointer on the island PAUSES it · leaving RESUMES from where it was (never a
//   restart; at least 1.5 s left so it doesn't vanish under a leaving pointer) · re-renders never restart or pause it.
let dismissBar = null, paused = false;
const bar = () => { // the glass's own top highlight is the clock (owner pick 'D'): the arc and its blue core shrink to the center
  if (!dismissBar) {
    const core = window.UI.countdown($('progress-fill')), arc = window.UI.countdown($('gl-arc'));
    dismissBar = { start: t => { core.start(t); arc.start(t); }, pause: () => { core.pause(); arc.pause(); },
      resume: m => { core.resume(m); arc.resume(m); }, get remaining() { return core.remaining; } };
  }
  return dismissBar;
};
const dismissMs = () => ((snap && snap.settings.dismissSec) || 7) * 1000;
const dismissAfter = ms => { clearTimeout(dismissT); dismissT = setTimeout(() => { counting = false; if (!pinned && !hasErrors()) retract(); }, ms); };
function scheduleDismiss(ms) {
  bar().start(ms);
  counting = true; paused = false;
  dismissAfter(ms);
}
function pauseDismiss() {
  if (!counting) { if (!paused) bar().start(0); return; } // not started yet (hovered from the first frame): painted full
  clearTimeout(dismissT);
  bar().pause(); // the bar freezes exactly where it is; its remaining time is the clock's truth
  counting = false; paused = true;
}
// Leaving resumes from the SAME spot at the SAME speed (owner 2026-10-08). Only the last MIN_LEFT ms stretch a
// little, so a leaving pointer never sees the island vanish in a blink.
const MIN_LEFT = 600;
function resumeDismiss() {
  bar().resume(MIN_LEFT);
  counting = true; paused = false;
  dismissAfter(bar().remaining);
}
function holdFull() { clearTimeout(dismissT); counting = false; paused = false; bar().start(0); } // start(0) = painted full, no motion
function armDismiss() {
  if (pinned || hasErrors()) { holdFull(); return; }
  if (islandHovered) { pauseDismiss(); return; }
  if (counting) return;
  if (paused) { resumeDismiss(); return; }
  scheduleDismiss(dismissMs());
}
const hasErrors = () => !!(snap && snap.errors && snap.errors.length);

function renderUndo() {
  const bar = $('undo-bar');
  if (!snap.undo) { if (bar._undo) bar._undo.dispose(); if (!bar.hidden && !bar.classList.contains('out')) { bar.classList.remove('on'); bar.parentElement.classList.remove('undo-on'); bar.hidden = true; } bar.dataset.token = ''; return; }
  if (bar.dataset.token === snap.undo.token && !bar.hidden) return; // same bubble — keep its countdown running
  bar.dataset.token = snap.undo.token;
  window.UI.mountUndo(bar, snap.undo, {
    onExpire: token => window.api.undoExpire(token), // bubble gone (main keeps the entry for the other view's bubble)
    onUndo: token => { window.SFX.play('undo'); window.api.undoAction(token); }
  });
}

// one resize timer — unfold/fold transitions finish first, stacked timeouts never pile up
let resizeT = null;
// the window's height: the pill, or further down while the timer dial hangs below it
let dial = null;
const islandH = () => {
  // the copy list / running-timer pill can hang below the pill too
  const pops = [...$('wrap').querySelectorAll(':scope > .clist, :scope > .tpill')].map(el => el.offsetTop + el.offsetHeight + 12);
  return Math.max($('wrap').offsetHeight, dial && dial.el.isConnected ? dial.el.offsetTop + dial.el.offsetHeight + 12 : 0, ...pops);
};
new MutationObserver(() => scheduleResize(0)).observe($('wrap'), { childList: true }); // a wheel / dial came or went
function scheduleResize(delay = 0) {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => window.api.resize(islandH(), 0), delay);
}

// cold start: the pill can appear before the first snapshot lands — Facebook-style shimmer rows,
// never an empty "stock" island. Skeleton swaps for real content the moment a snapshot arrives.
function renderSkeleton() {
  $('head-title').textContent = T('app.name');
  $('head-count').textContent = '';
  const row = i => `<div class="sk-row" style="--i:${i}"><span class="sk sk-bang"></span><span class="sk sk-title" style="--w:${58 + (i * 13) % 30}%"></span><span class="sk sk-due"></span></div>`;
  $('body').innerHTML = row(0) + row(1) + row(2);
  document.body.classList.remove('expanded');
  requestAnimationFrame(() => window.api.resize(islandH()));
}
// the note header; with focus-by-time it is the peek switch (⇄ = flip to the other note for this showing)
let peekOther = false;
function secHtml(name, peek) {
  const label = esc(name === 'Work' ? T('isl.sec.work') : T('isl.sec.personal'));
  if (!peek) return `<div class="sec"><span class="hash">##</span> ${label}</div>`;
  const other = name === 'Work' ? T('isl.sec.personal') : T('isl.sec.work');
  return `<button class="sec sec-peek${peekOther ? ' peeking' : ''}" data-peek type="button" title="${esc(T('isl.peek.title', { n: other }))}" aria-label="${esc(T('isl.peek.title', { n: other }))}"><span class="hash">##</span> ${label} <span class="swap" aria-hidden="true">${window.UI.icon('swap')}</span></button>`;
}
// ---- focus timer (#10 + #6): the ⏱ tab opens the arc dial; the top bar shows ⏱ + time left (click = stop) ----
let timerIv = null;
function paintTimer() {
  const t = snap && snap.timer, chip = $('timer-chip');
  chip.hidden = !t;
  clearInterval(timerIv); timerIv = null;
  if (!t) return;
  const paint = () => {
    chip.innerHTML = window.UI.timerChip(t);
    const tip = T('timer.chipTitle', { t: plain(t.title), left: window.UI.timerLeft(t) });
    chip.title = tip; chip.setAttribute('aria-label', tip);
  };
  paint(); timerIv = setInterval(paint, 15000);
}
$('timer-chip').addEventListener('click', async () => { window.SFX.play('tick'); await window.api.timerStop(); });
function openDial(r, anchor) {
  const id = r.dataset.id || r.dataset.card, file = r.dataset.file;
  const t = snap && snap.sections.flatMap(x => x.items).find(x => x.id === id);
  if (!t) return;
  let last = 120; try { last = +localStorage.getItem('timer.last') || 120; } catch (e) {}
  const running = !!(snap.timer && snap.timer.id === id);
  dial = window.UI.arcDial($('wrap'), anchor, {
    minutes: running ? Math.round(snap.timer.total / 60000) : last, running,
    onStart: async m => { try { localStorage.setItem('timer.last', String(m)); } catch (e) {} window.SFX.play('starOn'); await window.api.timerStart(file, id, t.title, m); },
    onStop: async () => { window.SFX.play('starOff'); await window.api.timerStop(); },
    onClose: () => { dial = null; scheduleResize(160); }
  });
  scheduleResize(0); armDismiss();
}
// The end (#6; owner 2026-10-06 picks S3 + A2): the island drops in, pins, and a breathing "Time's up" line with a ring
// and a Stop button shows above the list. A soft warm pulse (SFX 'alarm', gated by the sound setting like every sound)
// repeats every ALARM_EVERY until Stop; after ALARM_FOR it stops by itself and the island tucks away. Closing the island
// stops it too.
const ALARM_EVERY = 4000, ALARM_FOR = 60000;
let alarm = null; // { el, rep, ring, end, wasPinned }
function stopAlarm(how) { // how: 'stop' (Stop clicked → normal dismiss countdown) · 'timeout' (→ tuck away) · 'quiet' (the island is leaving)
  if (!alarm) return;
  const a = alarm; alarm = null;
  clearInterval(a.rep); clearInterval(a.ring); clearTimeout(a.end);
  a.el.classList.add('out'); setTimeout(() => { a.el.remove(); scheduleResize(0); }, 180);
  pinned = a.wasPinned; document.body.classList.toggle('pinned', pinned || hasErrors()); $('btn-pin').classList.toggle('pinned', pinned);
  if (how === 'timeout') retract();
  else if (how === 'stop') { counting = false; paused = false; armDismiss(); }
}
window.api.onTimerEnded(d => {
  // time's up: the island is already dropping in (main showIsland); pin it and give the task the gel highlight
  stopAlarm('quiet');
  const wasPinned = pinned;
  pinned = true;
  if (snap) render();
  setTimeout(() => {
    const el = $('body').querySelector(`[data-card="${CSS.escape(d.id)}"], .row[data-id="${CSS.escape(d.id)}"]`);
    window.UI.gelHit(el);
    const R = 8, LEN = 2 * Math.PI * R;
    const b = document.createElement('div');
    b.className = 'time-up'; b.setAttribute('role', 'alert');
    b.innerHTML = `<svg class="tu-ring" viewBox="0 0 22 22" aria-hidden="true"><circle class="bg" cx="11" cy="11" r="${R}"/><circle class="fg" cx="11" cy="11" r="${R}" stroke-dasharray="${LEN.toFixed(2)}"/></svg>
      <span class="tu-t">${esc(T('timer.ended', { t: plain(d.title) }))}</span>
      <button class="tu-stop" type="button">${esc(T('timer.stop'))}</button>`;
    $('alerts').prepend(b); scheduleResize(0);
    const t0 = Date.now(), fg = b.querySelector('.fg');
    window.SFX.play('alarm');
    alarm = {
      el: b, wasPinned,
      rep: setInterval(() => window.SFX.play('alarm'), ALARM_EVERY),
      ring: setInterval(() => { fg.style.strokeDashoffset = (LEN * Math.min(1, (Date.now() - t0) / ALARM_FOR)).toFixed(2); }, 250),
      end: setTimeout(() => stopAlarm('timeout'), ALARM_FOR)
    };
    b.querySelector('.tu-stop').addEventListener('click', e => { e.stopPropagation(); window.SFX.play('tick'); stopAlarm('stop'); });
  }, 420);
});

// Due alert (owner 2026-12-16, picks A + A): the timer-end look — the island drops in and pins, the warm pulse plays
// once a minute for the hold, and ONE card lists every task that rings now: its title, "Due now" / "N days late", View (the task
// in the tasks window) and 🔕 Stop alert (silent for this due; a new due re-arms it). The card stays until OK, the last
// row is stopped, or the island closes — the sound stops on its own, the card does not (an away user still sees it).
// The hold (owner 2026-12-16, after the bulk test): for `hold` ms from `since` (main: 10 min) the card rings once a
// minute and nothing but OK / stopping every row closes it — retract() refuses (Esc, ×, the shortcut, the dismiss timer);
// View may hide the island, and main brings the card back after a minute. After the hold: silent, closes normally.
const DUE_RING_EVERY = 60e3;
let dueBox = null; // { el, rep, wasPinned, until }
const dueHolding = () => !!(dueBox && Date.now() < dueBox.until);
function closeDue(how) { // how: 'ok' (→ normal dismiss countdown) · 'quiet' (the island is leaving)
  if (!dueBox) return;
  const a = dueBox; dueBox = null;
  clearInterval(a.rep);
  if (how === 'ok' || Date.now() >= a.until) window.api.dueOk(); // done with it; a held card hidden by View stays open in main (it comes back)
  a.el.classList.add('out'); setTimeout(() => { a.el.remove(); scheduleResize(0); }, 180);
  pinned = a.wasPinned; document.body.classList.toggle('pinned', pinned || hasErrors()); $('btn-pin').classList.toggle('pinned', pinned);
  if (how === 'ok') { counting = false; paused = false; armDismiss(); }
}
window.api.onDueAlert(d => {
  const list = d && d.list;
  if (!Array.isArray(list) || !list.length) return;
  closeDue('quiet');
  const wasPinned = pinned;
  pinned = true; document.body.classList.add('pinned'); $('btn-pin').classList.add('pinned');
  if (snap) render();
  setTimeout(() => {
    const b = document.createElement('div');
    b.className = 'time-up due-up'; b.setAttribute('role', 'alert');
    const tag = a => (a.kind === 'late' ? T('due.late', { n: a.days }) : T('due.now'));
    b.innerHTML = `<div class="du-head"><span class="du-bell" aria-hidden="true">${window.UI.icon('bell')}</span><span class="tu-t">${esc(list.length === 1 ? T('due.one') : T('due.many', { n: list.length }))}</span>
        <button class="tu-stop du-ok" type="button">${esc(T('due.ok'))}</button></div>
      ${list.map(a => `<div class="du-row${a.kind === 'late' ? ' late' : ''}" data-uid="${esc(a.uid)}" data-id="${esc(a.id)}" data-file="${esc(a.file)}">
        <span class="du-t">${inline(a.title)}</span><span class="du-tag">${esc(tag(a))}</span>
        <button class="du-b du-view" type="button">${esc(T('due.view'))}</button>
        <button class="du-b du-stop" type="button" title="${esc(T('due.stopTitle'))}">${window.UI.icon('bellOff')}${esc(T('due.stop'))}</button></div>`).join('')}`;
    $('alerts').prepend(b); scheduleResize(0);
    const until = (d.since || Date.now()) + (d.hold || 0);
    window.SFX.play('alarm');
    const rep = setInterval(() => { if (Date.now() >= until) { clearInterval(rep); return; } window.SFX.play('alarm'); }, DUE_RING_EVERY);
    dueBox = { el: b, wasPinned, rep, until };
    b.addEventListener('click', async e => {
      e.stopPropagation();
      if (e.target.closest('.du-ok')) { window.SFX.play('tick'); closeDue('ok'); return; }
      const row = e.target.closest('.du-row');
      if (!row) return;
      if (e.target.closest('.du-view')) { window.SFX.play('tick'); retract(true); await window.api.viewTask(row.dataset.file, row.dataset.id); return; } // held: main brings the card back in a minute
      if (e.target.closest('.du-stop')) {
        window.SFX.play('starOff');
        await window.api.dueStop(row.dataset.uid, true);
        row.remove();
        if (!b.querySelector('.du-row')) closeDue('ok'); else scheduleResize(0);
      }
    });
  }, 420);
});

// card flip (owner pick A): the list turns on a horizontal hinge, the other note comes up on its back, a small overshoot
async function flipPeek() {
  if (animating) return;
  const body = $('body');
  animating++;
  window.SFX.play('tick');
  try {
    await window.Motion.play(body, [{ transform: 'perspective(900px) rotateX(0)', opacity: 1 }, { transform: 'perspective(900px) rotateX(-90deg)', opacity: 0.6 }], { duration: 170, easing: window.Motion.EASE_IN });
    peekOther = !peekOther;
    render();
    await window.Motion.play(body, [{ transform: 'perspective(900px) rotateX(90deg)', opacity: 0.6 }, { transform: 'perspective(900px) rotateX(-8deg)', opacity: 1, offset: 0.7 }, { transform: 'perspective(900px) rotateX(0)', opacity: 1 }], { duration: 380, easing: window.Motion.EASE_OUT });
  } finally {
    body.getAnimations().forEach(a => a.cancel()); // never leave a filled transform on the list
    animating--;
    flush();
  }
}
function render() {
  if (!snap) { renderSkeleton(); return; }
  const hoverRowUid = hoverRow ? (hoverRow.dataset.uid || hoverRow.dataset.id) : null; // by uid: a priority change renames the id
  const tabUid = etab.row ? (etab.row.dataset.uid || etab.row.dataset.id || etab.row.dataset.card) : null;
  // keyboard mode: remember the TASK that had focus, by uid (the id carries the priority); focus on a tab / the top bar is left alone
  const focusNav = kbdActive && document.activeElement && document.activeElement.closest ? document.activeElement.closest('#body [data-nav]') : null;
  const focusedUid = focusNav ? (focusNav.dataset.uid || focusNav.dataset.id || focusNav.dataset.card) : null;
  const focusLost = kbdActive && (!document.activeElement || document.activeElement === document.body);
  clearTimeout(hoverT); hoverRow = null;
  // focus by time: the pill mirrors the clock — work tasks in the workday, personal outside (toggle in Settings).
  // snapshot keeps both sections, so the tasks/share windows are never filtered — this is island-only.
  let sections = snap.sections;
  // focus-by-time only makes sense with both notes — a one-note user would get an empty island half the day
  const focus = snap.settings.focusByTime && (snap.settings.mode || 'both') === 'both';
  // peek (owner 2026-10-05, task #9): a click on the "## Work/Personal" header flips to the OTHER note for this showing
  const timeNote = snap.workday ? 'Work' : 'Personal';
  if (focus) sections = sections.filter(s => s.name === (peekOther ? (timeNote === 'Work' ? 'Personal' : 'Work') : timeNote));
  // a linked ("shadow") task shows in the other note — but never twice: when its home note is on screen too, the home row wins
  const shownNotes = new Set(sections.map(s => s.name.toLowerCase()));
  sections = sections.map(s => ({ ...s, items: s.items.filter(t => !t.shadow || !shownNotes.has(t.home)) }));
  sections = sections.map(s => ({ ...s, items: frozenOrder ? freezeSort(s.items) : islandSort(s.items) }));
  const flat = sections.flatMap(s => s.items);
  if (!frozenOrder) frozenOrder = new Map(flat.map((t, i) => [keyOf(t), i]));
  const total = flat.filter(t => !t.pin).length; // a 📌 routine is not one of your tasks (T3)
  const actives = flat.filter(t => t.active);
  const errs = hasErrors();
  document.body.classList.toggle('expanded', expanded);
  document.body.classList.toggle('pinned', pinned || errs); // a broken source keeps the pill up until you've seen it
  $('btn-pin').classList.toggle('pinned', pinned);
  $('head-title').textContent = T('app.name'); // the Now task lives in its card below — echoing it up here was a distraction (owner)
  window.UI.renderUpdate($('btn-update'), snap.update);
  $('head-count').textContent =
    actives.length ? T('isl.head.active', { n: actives.length, m: total }) : T('isl.head.count', { m: total });
  paintTimer();
  const mark = $('mark'); // live status mark, not decoration: [!] broken source · [★] something is Now · [ ] idle
  mark.textContent = errs ? '[!]' : actives.length ? '[★]' : '[ ]';
  mark.className = 'mark' + (errs ? ' err' : actives.length ? ' now' : '');

  let html = '';
  if (errs) {
    html += snap.errors.map(e =>
      `<div class="err-banner" role="alert"><span>${esc(T('isl.err.banner', { f: e.name || e.path }))}</span><button data-open-settings type="button">${T('isl.err.open')}</button></div>`).join('');
  }
  // owner 2026-10-06: the note's "## Work / ## Personal" header leads, ABOVE its Now card(s); then that note's rows
  const cardHtml = a => {
    const subs = a.subs.length ? `<div class="ac-subs">${subsHtml(a.subs, ` data-parent="${esc(a.id)}" data-file="${a.file}"`, a.file + ':' + a.id)}</div>` : '';
    return `<div class="fold"><div class="fold-in"><div class="active-card rim${snap.timer && snap.timer.id === a.id ? ' timed' : ''}" data-card="${esc(a.id)}" data-uid="${esc(a.uid || '')}" data-file="${a.file}" data-nav tabindex="-1" aria-label="${esc(T('isl.cardAria', { t: a.title }))}">
        <div class="ac-head">
          <button class="rchk" data-done="${esc(a.id)}" data-file="${a.file}" type="button" title="${esc(T('isl.btn.complete'))}" aria-label="${esc(T('isl.btn.completeAria', { t: a.title }))}">[ ]</button>
          <span class="ac-title" data-unstar="${esc(a.id)}" data-file="${a.file}"><span class="tt">${window.UI.taskIcon(a.icon)}${inline(a.title)}</span></span>
          <span class="meta">${snap.timer && snap.timer.id === a.id ? `<span class="tmark" title="${esc(T('timer.on'))}">${window.UI.icon('timer')}</span>` : ''}${bangHtml(a)}${dueHtml(a)}${window.UI.attClipHtml(a)}${window.UI.linkMarkHtml(a)}<button class="star" data-unstar="${esc(a.id)}" data-file="${a.file}" type="button" title="${esc(T('isl.btn.notNow'))}" aria-label="${esc(T('isl.btn.notNowAria', { t: a.title }))}">&#9733;</button></span>
        </div>
        ${subs}
      </div></div></div>`;
  };
  // the 📌 block (owner 2026-11-29, T3-R pick B): a note's pinned tasks, under its Now card(s), above the rows — warm
  // tint, compact. The items render through the Now card's subtask list (3 open + "N more", the done ones fold into
  // "N done"); a tick goes out as toggle-subtask with parent "@pins:<file>" and main marks that task done TODAY. Every item
  // done (or none pinned) = the island leaves the block out; the tasks window always shows it.
  const pinBlock = (file, name, pins) => {
    if (!pins.some(p => !p.pinDone)) return '';
    const items = pins.map(p => ({ t: p.title, uid: p.uid, done: !!p.pinDone, p: p.priority, ph: false, under: null, n: [], im: [], i: p.icon, ed: p.id, pt: p }));
    const key = '@pins:' + file, d = items.filter(s => s.done).length;
    return `<div class="fold"><div class="fold-in"><div class="pin-card" data-pinid="${key}" data-file="${file}">
        <div class="pc-head">${window.UI.icon('pin', 'pc-pin')}<span class="pc-title">${esc(T(name === 'Work' ? 'pin.blockWork' : 'pin.blockPersonal'))}</span><span class="pc-cnt" title="${esc(T('pin.todayTitle'))}">${esc(T('pin.today', { a: d, b: items.length }))}</span></div>
        <div class="ac-subs">${subsHtml(items, ` data-parent="${key}" data-file="${file}"`, key)}</div>
      </div></div></div>`;
  };
  const hint = actives.length ? '' : !total && !errs
    ? `<div class="hint">${focus ? (snap.workday ? T('isl.hint.emptyWork') : T('isl.hint.emptyPersonal')) : T('isl.hint.empty')}</div>`
    : total ? `<div class="hint">${esc(T('isl.hint.star')).replace(/\[ \]/g, '<span class="kbd">[ ]</span>')}</div>` : '';

  // collapsed: ISLAND_FEW tasks in all; expanded (you scrolled): ISLAND_CAP, scrolling inside #body's cap
  let budget = expanded ? ISLAND_CAP : ISLAND_FEW, shown = 0, hinted = false;
  for (const sec of sections) {
    const acts = sec.items.filter(t => t.active), pins = sec.items.filter(t => t.pin && !t.shadow);
    const items = sec.items.filter(t => !t.active && !t.pin).slice(0, budget);
    budget -= items.length; shown += items.length;
    const block = pins.length ? pinBlock(pins[0].file, sec.name, pins) : '';
    if (!acts.length && !block && !items.length && !focus) continue;
    html += secHtml(sec.name, focus);
    if (!hinted) { html += hint; hinted = true; }
    html += acts.map(cardHtml).join('') + block + items.map(rowHtml).join('');
  }
  if (!hinted) html += hint;
  // no button: a collapsed list with more behind it fades at its bottom edge (the hint), and scrolling loads the rest
  const hiddenCount = flat.filter(t => !t.active && !t.pin).length - shown;
  belowLeft = hiddenCount; // the bottom hint counts these too (T3)
  $('body').classList.toggle('has-more', !expanded && hiddenCount > 0);
  if (expanded && hiddenCount > 0) html += `<div class="more-rest" data-open-tasks role="button">${esc(T('isl.expand.rest', { n: hiddenCount }))}${window.UI.icon('arrowUpRight')}</div>`;
  const scrollWas = $('body').scrollTop; // a re-render never moves the list (owner 2026-11-11)
  $('body').innerHTML = html + '<button type="button" class="below" id="below" hidden></button>'; // T3: the bottom hint, always last
  $('body').scrollTop = scrollWas;
  paintBelow();
  const byUid = u => [...$('body').querySelectorAll('.row, .active-card')].find(n => (n.dataset.uid || n.dataset.id || n.dataset.card) === u);
  if (hoverRowUid) { // hover-unfold survives snapshot re-renders (re-applied to the same task)
    const again = byUid(hoverRowUid);
    if (again && again.matches('.row')) { again.classList.add('hovered'); hoverRow = again; showEdit(again); }
  }
  if (etab.row && !etab.row.isConnected) { // the rested card/row was re-rendered: its tabs follow the same task (a Priority click), else hide
    const again = tabUid && byUid(tabUid);
    if (again) showEdit(again); else etab.hide();
  }
  // keyboard mode survives re-renders: focus returns to the same task; only a LOST focus falls back to the first one.
  // Never scrolls (owner 2026-11-11): the fallback to the first task + focus() used to jump a scrolled list to the top
  // after a Priority click (the click left focus on the tab, so no task matched).
  if (focusedUid || focusLost) {
    const again = (focusedUid && byUid(focusedUid)) || (focusLost && $('body').querySelector('[data-nav]'));
    if (again) again.focus({ preventScroll: true });
  }
  renderUndo();

  requestAnimationFrame(() => window.api.resize(islandH()));
  armDismiss();
}

function flush() {
  if (animating || !pendingSnap) return;
  snap = pendingSnap; pendingSnap = null;
  render();
}

// M1 — ink strike: the literal checkbox ticks, a pen line crosses the title, the row folds away.
// Runs in parallel with the write (never before it) and is timed to the 'complete' arpeggio.
async function inkStrike(fold, tt, chk) {
  if (chk) { chk.textContent = '[x]'; chk.classList.add('checked'); }
  if (tt) tt.classList.add('striking');
  await window.Motion.play(tt, [{ backgroundSize: '0% 1.5px' }, { backgroundSize: '100% 1.5px' }], { duration: 220, delay: 120 });
  await window.Motion.play(fold, [{ gridTemplateRows: '1fr', opacity: 1 }, { gridTemplateRows: '0fr', opacity: 0 }], { duration: 180, easing: window.Motion.EASE_IN });
}
async function completeWithInk(id, file, fold, tt, chk) {
  window.SFX.play('complete');
  animating++;
  try {
    await Promise.all([window.api.complete(id, file), inkStrike(fold, tt, chk)]);
  } catch (err) {
    fold.getAnimations().forEach(a => a.cancel());
    if (tt) { tt.classList.remove('striking'); tt.getAnimations().forEach(a => a.cancel()); }
    if (chk) { chk.textContent = '[ ]'; chk.classList.remove('checked'); }
    showNotice("Couldn't complete — the note isn't reachable.");
  } finally {
    animating--;
    flush();
    scheduleResize(0);
  }
}
function showNotice(msg) {
  const el = document.createElement('div');
  el.className = 'err-banner'; el.setAttribute('role', 'alert'); el.textContent = msg;
  $('body').prepend(el);
  scheduleResize(0);
  setTimeout(() => { el.remove(); scheduleResize(0); }, 4000);
}

// ---- dwell → unfold → settle: rest on a row; a hairline charges for hoverSec, then the row itself unfolds ----
// The same rest shows the corner Edit tab (owner pick "D", 2026-09-28) on rows AND the Now card: passing over rows on the
// way to another one shows nothing, so the tab never flickers across the list.
let hoverT = null, hoverRow = null;
// the copy list's choices (#5): subtasks + day per viewer, the format = the Share setting (saved through save-settings);
// priority + dates still follow the Share panel's Include options for that format
const copyPrefs = window.UI.copyPrefs(() => (snap && snap.settings.shareFmt === 'md' ? 'md' : 'text'), f => { if (snap) snap.settings.shareFmt = f; window.api.saveShareFmt(f); });
// the snapshot item behind a rested row / Now card
const itemOf = r => { const id = r.dataset.id || r.dataset.card; return snap && snap.sections.flatMap(s => s.items).find(x => x.id === id); };
const etab = window.UI.editTab($('wrap'), {
  onEdit: r => editFromIsland(r.dataset.file, r.dataset.id || r.dataset.card),
  onView: r => viewFromIsland(r.dataset.file, r.dataset.id || r.dataset.card), // the View half of the View | Edit pill
  // quick Copy (owner 2026-09-29): the task in the Share format (Settings shareFmt: plain text or Markdown); no note write
  onCopy: async r => {
    const id = r.dataset.id || r.dataset.card;
    const t = snap && snap.sections.flatMap(s => s.items).find(x => x.id === id);
    if (!t) return false;
    const text = copyPrefs.text(t);
    if (!text) return false; // the wheel's "today" with nothing changed today
    await window.api.copyText(text);
    window.SFX.play('tick');
    return true;
  },
  copyOpts: { get: () => copyPrefs.get(), set: (k, v) => copyPrefs.set(k, v) },
  timerOf: r => (snap && snap.timer && snap.timer.id === (r.dataset.id || r.dataset.card) ? snap.timer : null),
  onTimerStop: async () => { window.SFX.play('starOff'); await window.api.timerStop(); },
  onTimer: (r, tab) => openDial(r, tab),
  // Priority (owner 2026-11-11): moved from the row's mark to a tab; ! → !! → !!! → none — never stages Now; one-off
  // session = its own Undo. Nothing re-sorts or scrolls: the order is frozen by uid, the tabs re-attach after the re-render.
  prioOf: r => { const t = itemOf(r); return t ? t.priority || '' : ''; },
  onPrio: r => {
    const t = itemOf(r);
    if (!t) return;
    window.SFX.play('tick');
    window.api.updateTask(t.file, t.id, { priority: PRIO_NEXT[t.priority || ''] || null, session: 'islp' + Date.now() });
  },
  copyLabel: () => T('etab.copyTitle', { f: snap && snap.settings.shareFmt === 'md' ? 'Markdown' : T('sh.fmt.text') }),
  onLeave: () => graceLater(), // off the tabs / a closed pop: the same L1 grace as leaving the row
  onEnter: () => { clearTimeout(graceT); cancelCand(); }
});
const showEdit = r => etab.show(r, T('isl.btn.editAria', { t: r.querySelector('.tt').textContent }));
const TAB_REST_MS = 800; // owner 2026-09-30: the Edit / Copy tabs arrive after 0.8 s (or sooner if hoverSec is shorter)
// ONE hover rule (owner 2026-10-06, pick H-B): L1 = rest on a row → its tabs (and the unfold). Leaving keeps them for
// L1_GRACE (back on the row, its tabs or a pop cancels it); passing over another row only STARTS that row's rest — the
// old row keeps its tabs and its unfold until the new rest lands (no shift under the pointer); while a pop is open
// (copy list, timer pill, dial) other rows can't take the hover at all (lock).
const L1_GRACE = 1000;
let tabT = null, graceT = null, candRow = null, overRow = null;
function clearHover() {
  clearTimeout(hoverT); clearTimeout(tabT); clearTimeout(graceT);
  $('body').querySelectorAll('.hovered, .dwelling').forEach(r => r.classList.remove('hovered', 'dwelling'));
  hoverRow = null; candRow = null;
  etab.hide();
  scheduleResize(300);
}
function graceLater() {
  clearTimeout(graceT);
  graceT = setTimeout(() => { if (etab.busy()) { graceLater(); return; } clearHover(); }, L1_GRACE);
}
function cancelCand() {
  if (candRow && candRow !== hoverRow) candRow.classList.remove('dwelling');
  clearTimeout(hoverT); clearTimeout(tabT); candRow = null;
}
function promote(row) { // the new rest landed: it takes the tabs, the old row folds now (the pointer is already elsewhere)
  clearTimeout(graceT);
  if (hoverRow && hoverRow !== row) { hoverRow.classList.remove('hovered', 'dwelling'); scheduleResize(300); }
  hoverRow = row;
  showEdit(row);
}
$('body').addEventListener('scroll', () => etab.place());
$('body').addEventListener('mouseover', e => {
  const row = e.target.closest('.row, .active-card');
  if (!row) return;
  overRow = row;
  if (row === hoverRow) { clearTimeout(graceT); if (candRow && candRow !== row) cancelCand(); return; }
  if (row === candRow) return;
  if (etab.busy()) return; // lock
  cancelCand();
  if (hoverRow) graceLater();
  candRow = row;
  const sec = Math.max(0.2, (snap && snap.settings.hoverSec) || 1);
  if (row.matches('.row') && (row.querySelector('.rd-wrap') || row.querySelector('.rtitle').scrollHeight > row.querySelector('.rtitle').clientHeight + 1)) {
    row.style.setProperty('--dwell', sec + 's');
    requestAnimationFrame(() => { if (candRow === row) row.classList.add('dwelling'); }); // M3 — the charge is visible, so the unfold never surprises
  }
  tabT = setTimeout(() => { if (candRow === row && overRow === row) promote(row); }, Math.min(TAB_REST_MS, sec * 1000));
  hoverT = setTimeout(() => {
    if (candRow !== row || overRow !== row) return;
    if (hoverRow !== row) promote(row);
    row.classList.remove('dwelling');
    row.classList.add('hovered');
    showEdit(row); // re-places the tabs on the unfolded row
    scheduleResize(300);
  }, sec * 1000);
});
// The folds ("[ ] N more" / "[x] N done"; owner picks F2 + 2026-10-08): a 0.5 s rest on the line fills it with the
// Copy tab's accent sweep (.cw-fill), then the line steps aside and its subtasks take its place. They stay while the
// pointer is anywhere on that task's subtasks, and fold back 1 s after it leaves them. The open state lives here, not in
// :hover, so a re-render (a subtask tick) keeps it open.
const SD_IN = 500, SD_GRACE = 1000, SD_REVEAL = 480, SD_FOLD = 260; // keep equal to island.css (.subs-done)
let sdOpenT = null, sdOpenEl = null;
const sdClose = new Map(); // fold key → its grace timer
const foldEls = k => document.querySelectorAll(`.subs-done[data-fold="${CSS.escape(k)}"]`);
const scopeOf = el => el && el.closest && el.closest('.rd-inner, .ac-subs'); // the task's subtask list
const scopeKey = sc => { const f = sc && sc.querySelector('.subs-done[data-fold]'); return f ? f.dataset.fold.replace(/\|(more|done)$/, '') : null; };
function sdSet(k, on) {
  clearTimeout(sdClose.get(k)); sdClose.delete(k);
  if (on) sdOpen.add(k); else sdOpen.delete(k);
  foldEls(k).forEach(el => { el.classList.remove('filling', 'now'); el.classList.toggle('open', on); });
  scheduleResize(on ? SD_REVEAL + 20 : SD_FOLD + 20);
}
function sdCancelFill() { clearTimeout(sdOpenT); sdOpenT = null; if (sdOpenEl) sdOpenEl.classList.remove('filling'); sdOpenEl = null; }
function sdResetAll() { sdCancelFill(); sdClose.forEach(t => clearTimeout(t)); sdClose.clear(); sdOpen = new Set(); }
// every pointer move re-checks: open folds of the task under the pointer stay; any other open fold starts its grace
function sdTrack(target) {
  const here = scopeKey(scopeOf(target));
  sdOpen.forEach(k => {
    const mine = here && k.startsWith(here + '|');
    if (mine) { clearTimeout(sdClose.get(k)); sdClose.delete(k); }
    else if (!sdClose.has(k)) sdClose.set(k, setTimeout(() => sdSet(k, false), SD_GRACE));
  });
}
$('body').addEventListener('mouseover', e => {
  sdTrack(e.target);
  const sd = e.target.closest('.subs-done');
  if (!sd || sd.classList.contains('open') || sd === sdOpenEl) return;
  sdCancelFill();
  sdOpenEl = sd; sd.classList.add('filling');
  const k = sd.dataset.fold;
  sdOpenT = setTimeout(() => { sdOpenT = null; sdOpenEl = null; sdSet(k, true); }, SD_IN);
});
$('body').addEventListener('mouseout', e => {
  const sd = e.target.closest('.subs-done');
  if (sd && sd === sdOpenEl && !sd.contains(e.relatedTarget)) sdCancelFill(); // left before the rest landed
  if (!e.relatedTarget || !$('body').contains(e.relatedTarget)) sdTrack(null); // left the list: every open fold starts its grace
});
$('body').addEventListener('mouseout', e => {
  const row = e.target.closest('.row, .active-card');
  if (!row || row.contains(e.relatedTarget)) return;
  if (overRow === row) overRow = null;
  if (etab.owns(e.relatedTarget)) return; // onto its tabs / pop: nothing changes
  if (row === candRow && row !== hoverRow) { cancelCand(); return; } // left before the rest landed
  if (row === hoverRow) graceLater();
});

// "↓ N more below" (owner 2026-11-29, T3): the Now card(s) and the 📌 routine can push your tasks out of sight. A small
// pill sticks to the island's bottom edge while any task is below it — rows past the visible part, plus the ones not
// listed yet — and leaves once you reach the end. A click scrolls (and first lists the rest, like a wheel-down).
function paintBelow() {
  const body = $('body'), b = $('below');
  if (!b) return;
  const edge = body.getBoundingClientRect().bottom - 6;
  const under = [...body.querySelectorAll('.row')].filter(r => r.getBoundingClientRect().top > edge - 8).length;
  const n = under + (expanded ? 0 : belowLeft);
  b.hidden = !n;
  if (n) { b.textContent = T('isl.below', { n }); b.title = T('isl.belowTitle'); }
  body.classList.toggle('below-on', !!n);
}
$('body').addEventListener('scroll', () => paintBelow(), { passive: true });
// it acts on the PRESS (owner 2026-11-29: a click did nothing but squeeze the island — a re-render between press and
// release loses the click); a real button, so the pill's gel squeeze leaves it alone
document.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !e.target.closest('#below')) return;
  e.preventDefault(); e.stopPropagation();
  window.SFX.play('tick');
  showMore();
  const body = $('body');
  requestAnimationFrame(() => body.scrollBy({ top: Math.max(80, body.clientHeight * 0.7), behavior: 'smooth' }));
}, true);
// the peek (owner 2026-11-29, T3): a TIMED pop that has tasks hidden under the Now card(s) / the 📌 routine scrolls down
// to the end of them, rests, and glides back to the top — so you remember there is more. Never on a summon you asked
// for; never when everything already shows; a pointer on the island cancels the way back (you are reading).
let peekT = null;
function peekBelow() {
  clearTimeout(peekT);
  const body = $('body');
  const lead = [...body.querySelectorAll('.active-card, .pin-card')].pop();
  if (!lead || !body.querySelector('.row') || body.scrollHeight <= body.clientHeight + 4) return;
  const bb = body.getBoundingClientRect(), lb = lead.getBoundingClientRect();
  // to the END of the Now card(s) + the 📌: their last line rises near the top, the tasks under them fill the view
  const to = Math.min(body.scrollHeight - body.clientHeight, lb.bottom - bb.top + body.scrollTop - 40);
  if (to < 24) return; // nothing worth a peek
  peekT = setTimeout(() => {
    body.scrollTo({ top: to, behavior: 'smooth' });
    peekT = setTimeout(() => { if (!islandHovered) body.scrollTo({ top: 0, behavior: 'smooth' }); }, 1400);
  }, 700);
}
// scroll = more: the collapsed list is short enough not to scroll, so a wheel-down on it is the ask
function showMore() {
  if (expanded || !$('body').classList.contains('has-more')) return false;
  expanded = true; render();
  return true;
}
$('body').addEventListener('wheel', e => { if (e.deltaY > 0) showMore(); }, { passive: true });

// drag & drop reorder — same semantics as the main window (drop on a row = insert before it)
let dragId = null, lastOver = null;
$('body').addEventListener('dragstart', e => {
  const row = e.target.closest('.row');
  if (!row) { e.preventDefault(); return; }
  dragId = row.dataset.id;
  row.classList.add('dragging');
  if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); }
});
$('body').addEventListener('dragover', e => {
  if (!dragId) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  const over = e.target.closest('.row');
  const target = over && over.dataset.id !== dragId ? over : null;
  if (target === lastOver) return; // dragover fires constantly — touch the DOM only when the target changes
  if (lastOver) lastOver.classList.remove('drop-above');
  if (target) target.classList.add('drop-above');
  lastOver = target;
});
$('body').addEventListener('drop', async e => {
  e.preventDefault();
  const over = e.target.closest('.row');
  const beforeId = over && over.dataset.id !== dragId ? over.dataset.id : null;
  if (dragId && over && !over.hasAttribute('data-shadow')) { // a linked task from the other note: not a place in this one
    const file = over.dataset.file; // rows within one section reorder in that section's file
    window.SFX.play('tick');
    await window.api.reorderTask(file, dragId, beforeId);
  }
  dragId = null;
});
$('body').addEventListener('dragend', () => {
  dragId = null;
  document.querySelectorAll('.row.dragging, .row.drop-above').forEach(r => r.classList.remove('dragging', 'drop-above'));
  lastOver = null;
});

// clicks never write as a side effect of looking: row = open the editor; explicit [ ] / ☆ / Done / Not now controls write
// the 📎 mark (owner 2026-10-09): a click drops the task's attachments under it; a second click closes it. Its images
// and its subtasks' images list there too (E2b) — the clip shows whenever attachments OR images exist.
let attPop = null, imgPop = null;
document.addEventListener('click', e => {
  const clip = e.target.closest('[data-attclip]');
  if (clip) {
    e.stopPropagation();
    const was = attPop && attPop.clip === clip;
    if (attPop) attPop.close();
    if (was) return;
    const t = snap && snap.sections.flatMap(x => x.items).find(x => x.id === clip.dataset.attclip && x.file === clip.dataset.file);
    if (!t || (!(t.att || []).length && !window.UI.imgCount(t))) return;
    window.SFX.play('tick');
    const pop = window.UI.attPeek($('wrap'), clip, t, { open: i => window.api.attOpen(t.file, t.id, i), copy: async s => { await window.api.copyText(s); window.SFX.play('tick'); }, openImg: n => window.api.imgOpen(n), onClose: () => { if (attPop === pop) attPop = null; } });
    pop.clip = clip; attPop = pop;
    return;
  }
  const sg = e.target.closest('[data-simg]'); // a subtask's image chip (E2b): its images drop under it; never a tick or a stage-Now
  if (sg) {
    e.stopPropagation();
    const was = imgPop && imgPop.anchor === sg;
    if (imgPop) imgPop.close();
    if (was) return;
    const sub = sg.closest('[data-sub]');
    if (!sub) return;
    const row = sub.closest('.row');
    const file = row ? row.dataset.file : sub.dataset.file;
    const parent = row ? row.dataset.id : sub.dataset.parent;
    const t = snap && snap.sections.flatMap(x => x.items).find(x => x.id === parent && x.file === file);
    const s = t && t.subs.find(x => x.t === sub.dataset.sub);
    if (!s || !s.im || !s.im.length) return;
    window.SFX.play('tick');
    const pop = window.UI.imgPeek($('wrap'), sg, s.im.map((n, k) => ({ name: n, label: T('img.n', { n: k + 1 }) })), { open: n => window.api.imgOpen(n), onClose: () => { if (imgPop === pop) imgPop = null; } });
    pop.anchor = sg; imgPop = pop;
    return;
  }
  const sc = e.target.closest('[data-subcopy]');
  if (sc) { e.stopPropagation(); window.UI.subCopyClick(sc, async t => { await window.api.copyText(t); window.SFX.play('tick'); }); return; }
  if (e.target.closest('[data-peek]')) { flipPeek(); return; }
  if (e.target.closest('[data-open-tasks]')) { window.SFX.play('tick'); window.api.openWindow(); retract(); return; }
  if (e.target.closest('[data-open-settings]')) { window.api.openWindow('settings'); return; }
  const ped = e.target.closest('[data-pedit]'); // a 📌 item's Edit (owner 2026-11-29): its editor in the tasks window
  if (ped) { e.stopPropagation(); window.SFX.play('tick'); editFromIsland(ped.closest('[data-file]').dataset.file, ped.dataset.pedit); return; }
  const sub = e.target.closest('[data-sub]');
  if (sub) { // tick a subtask — works in hover-unfold rows AND in Now cards
    e.stopPropagation();
    window.SFX.play('tick');
    const row = sub.closest('.row');
    const file = row ? row.dataset.file : sub.dataset.file;
    const parent = row ? row.dataset.id : sub.dataset.parent;
    // a one-off session: every subtask tick gets its own Undo. The row glides to its new place — a done one into the
    // task's folded "N done" (R8, owner 2026-10-30); the snapshot the write pushes waits (animating) and lands in flush()
    const host = () => document.querySelector(`.row[data-id="${CSS.escape(parent)}"], [data-card="${CSS.escape(parent)}"], [data-pinid="${CSS.escape(parent)}"]`);
    window.UI.glideTick(document.body, sub, async () => {
      animating++;
      try { await window.api.toggleSubtask(file, parent, sub.dataset.sub, 'isl' + Date.now()); await new Promise(r => setTimeout(r, 30)); }
      finally { animating--; }
      flush();
    }, { sel: '.sub[data-sub]', gone: el => !el.offsetParent || !!el.closest('.subs-done:not(.open)'), fold: () => { const h = host(); const f = h && [...h.querySelectorAll('.subs-done')].pop(); return f && f.querySelector('.sd-sum'); } });
    return;
  }
  const edit = e.target.closest('[data-edit]');
  if (edit) {
    const row = edit.closest('.row, .active-card');
    editFromIsland(row.dataset.file, row.dataset.id || row.dataset.card);
    return;
  }
  const done = e.target.closest('[data-done]');
  if (done) {
    const card = done.closest('.active-card');
    completeWithInk(done.dataset.done, done.dataset.file, card.closest('.fold'), card.querySelector('.tt'), done);
    return;
  }
  const unstar = e.target.closest('[data-unstar]');
  if (unstar) { window.SFX.play('starOff'); window.api.toggleActive(unstar.dataset.unstar, unstar.dataset.file); return; }
  const row = e.target.closest('.row');
  if (row) { if (etab.justHid()) return; window.SFX.play('starOn'); window.api.toggleActive(row.dataset.id, row.dataset.file); return; } // row click = stage as Now (not a click meant for a tab that just hid)
});


$('btn-add').addEventListener('click', () => {
  const mode = (snap && snap.settings.mode) || 'both';
  const tag = mode !== 'both' ? mode : snap && snap.workday ? 'work' : 'personal';
  retract();
  window.SFX.play('tick');
  window.api.openWindow('new-' + tag);
});
// Hide from screen sharing, one click from the top bar (owner 2026-10-10; the same setting as Settings + the tray).
// Screen-share icon with a block slash = hidden from Teams / OBS / screenshots; without the slash = it shows in them.
// No highlight in either state (owner): only the icon changes.
let captureHidden = true;
function paintCapture(on) {
  captureHidden = on;
  const b = $('btn-capture'), tip = T(on ? 'isl.cap.hidden' : 'isl.cap.shown');
  b.innerHTML = window.UI.icon(on ? 'screenShareOff' : 'screenShare');
  b.title = tip; b.setAttribute('aria-label', tip); b.setAttribute('aria-pressed', String(on));
}
$('btn-capture').addEventListener('click', () => { window.SFX.play('tick'); paintCapture(!captureHidden); window.api.setCaptureHide(captureHidden); });
$('btn-pin').addEventListener('click', () => {
  pinned = !pinned;
  window.SFX.play('pin');
  if (pinned) {
    document.body.classList.add('pinned');
    $('btn-pin').classList.add('pinned');
  } else {
    document.body.classList.toggle('pinned', hasErrors());
    $('btn-pin').classList.remove('pinned');
  }
  armDismiss(); // hovering the pin = still on the island → held full
});

// M4 — the pill retracts upward instead of vanishing; the drop-in entry replays on every show
let retracting = false;
function retract(force) {
  if (retracting) return;
  if (!force && dueHolding()) { window.UI.gelHit(dueBox.el); return; } // the due card holds the island (owner 2026-12-16): only OK / Stop close it
  retracting = true;
  peekOther = false; // a peek lasts one showing: the next pop is the time-based note again
  islandHovered = false; overSolid = false; counting = false; paused = false; // a hidden window never gets its mouseleave
  clearHover(); // …so the rested row and its Edit tab reset too
  sdResetAll(); // and every fold closes
  stopAlarm('quiet'); // closing the island silences the timer alarm
  closeDue('quiet'); // …and the due alert
  if ($('undo-bar')._undo) $('undo-bar')._undo.pause(true); // a tuck holds the undo: its ring waits for the next show
  clearTimeout(dismissT);
  const anim = window.Motion.play($('pill'), [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-8px)', opacity: 0 }], { duration: 180, easing: window.Motion.EASE_IN });
  // backstop: the window must really hide even if the animation stalls, or the next shortcut press only "dismisses"
  Promise.race([anim, new Promise(r => setTimeout(r, 320))]).then(() => { if (retracting) { window.api.hide(); retracting = false; } });
}
// edit hand-off: the pill steps aside, the tasks window takes over, the editor opens on top for that task
function viewFromIsland(file, id) { // View (owner 2026-11-22): read it in the tasks window, unfolded
  retract();
  window.SFX.play('tick');
  window.api.viewTask(file, id);
}
function editFromIsland(file, id) {
  retract();
  window.SFX.play('tick');
  window.api.openWindow();
  window.api.openEditor(file, id);
}
window.api.onShown(info => {
  retracting = false;
  const pill = $('pill');
  // FIRST: retract's fade holds the pill at opacity 0 (fill: forwards). It used to be cancelled after render(), so any
  // render error left the island "shown" but invisible while the chime still played (owner bug 2026-12-09).
  pill.getAnimations().forEach(a => a.cancel());
  if ($('undo-bar')._undo) $('undo-bar')._undo.pause(false);
  peekOther = false; // a peek lasts one showing
  expanded = false; frozenOrder = null; // each appearance starts with the few (owner 2026-09-28), freshly sorted (2026-10-01)
  if (snap) { try { render(); } catch (e) { console.error('DIAG render-error ' + (e && e.stack || e)); } } // a bad render never hides the pill
  $('body').scrollTop = 0;
  // hover is only trusted if the island was already up; a fresh pop starts un-hovered and counts down at once
  overSolid = info.fresh && !!document.querySelector('#wrap > *:hover'); islandHovered = overSolid;
  window.api.through(!overSolid);
  counting = false; paused = false; armDismiss(); // every show: a fresh full countdown at once (paused only while the pointer is on it)
  gelDrop(pill);
  clearTimeout(peekT);
  if (info.auto) peekBelow(); // T3: a timed pop peeks at what sits below
  // private diag build only: did the pill really end up visible?
  if (info.diag) setTimeout(() => console.log(`DIAG shown auto=${!!info.auto} op=${getComputedStyle(pill).opacity} vis=${document.visibilityState} pillH=${pill.offsetHeight}`), 1500);
});

// ---- glass over a drawn theme ----
// The island no longer films the screen (owner, 2026-09-27: the live copy lagged behind scrolling and filmed the
// mouse pointer as a blurry ghost). Instead it paints its chosen theme into the #gl-bd canvas — a soft mesh
// gradient — and every glass layer stays on top: the lens bends it at the edges, the frost (--g-alpha) covers it at
// the chosen level, the rim, arc and inner shading give it thickness.
// Painted only when something changes (size, theme, light/dark); nothing runs per frame.
// Softer (owner 2026-09-28): every step frosts thicker than before (was .8/.65/.5/.35) and the picture is desaturated
// (island.css .gl-bd saturate(--isl-sat)). The clearest step is now .5 — exactly what the contrast gate checks.
const GLASS_ALPHA = [1, 0.85, 0.75, 0.62, 0.5]; // Frost (Settings → Glass): 0 = solid · 1–4 = 15/25/38/50 % of the theme shows
// Frosted material (owner 2026-10-10): Apple's vibrancy tint is milkier — every step a little thicker than liquid's,
// so the contrast gate's liquid worst case (.5) still bounds it
const GLASS_ALPHA_FROST = [1, 0.88, 0.82, 0.76, 0.7];
const FROST_BLUR = 30; // px: the one heavy blur of the theme picture (frosted), drawn once per paint by the canvas
const frosted = () => document.documentElement.dataset.material === 'frosted';
const GL_PAD = 16; // the backdrop canvas overhangs the pill so the blur never pulls in transparent edges
// mesh gradients: four soft color points over a base, as fractions of the pill box ([color, x, y, rx, ry]).
// Colors are tokens (--bg-<theme>-0..4, light + dark in tokens.css, gated by contrast.js).
const MESH = {
  mist: [[4, 0.3, 0.9, 0.35, 0.6], [3, 0.7, 0.95, 0.4, 0.7], [2, 0.88, 0.1, 0.45, 0.8], [1, 0.12, 0.2, 0.4, 0.7]],
  dusk: [[2, 0.3, 1, 0.4, 0.7], [3, 0.92, 0.55, 0.45, 0.8], [4, 0.55, 0.05, 0.4, 0.7], [1, 0.08, 0.15, 0.45, 0.75]],
  lagoon: [[4, 0.9, 0.95, 0.35, 0.6], [2, 0.5, 0.1, 0.4, 0.7], [3, 0.85, 0.2, 0.4, 0.7], [1, 0.15, 0.85, 0.45, 0.8]],
  bloom: [[4, 0.25, 0.95, 0.35, 0.6], [2, 0.6, 1, 0.4, 0.7], [3, 0.1, 0.3, 0.4, 0.7], [1, 0.9, 0.15, 0.45, 0.8]],
  dune: [[3, 0.95, 0.95, 0.35, 0.6], [2, 0.35, 1, 0.4, 0.7], [1, 0.8, 0.25, 0.4, 0.7], [4, 0.1, 0.1, 0.45, 0.8]]
};
let glassLevel = 3, bgTheme = 'mist', material = 'liquid', haveFrame = false;
// the one hover truth = the pointer over the pill or one of its pop-ups (anything in #wrap but #wrap itself), NOT the
// window: the window carries a transparent, click-through shadow margin (owner 2026-10-10). Over something solid → the
// window takes clicks and the dismiss timer pauses; over the margin or gone → clicks fall through to the app beneath.
let overSolid = false;
const solidAt = el => !!(el instanceof Element && el.closest('#wrap > *'));
function setSolid(on) {
  if (on === overSolid) return;
  overSolid = on; window.api.through(!on);
  islandHovered = on; armDismiss(); // leave → it resumes where it paused
}
document.addEventListener('mousemove', e => setSolid(solidAt(e.target)));
document.documentElement.addEventListener('mouseleave', () => setSolid(false));
function applyGlass() {
  const lens = glassLevel > 0;
  document.body.dataset.glass = lens ? 'lens' : 'solid';
  document.body.classList.toggle('gl-ready', haveFrame);
  $('pill').style.setProperty('--g-alpha', lens ? (frosted() ? GLASS_ALPHA_FROST : GLASS_ALPHA)[glassLevel].toFixed(2) : '1');
  if (lens) { const c = $('gl-bd'); c.width = 0; sizeCanvas(); } // width 0 forces sizeCanvas to reallocate + paint (theme / level change)
}
function sizeCanvas() {
  const pill = $('pill'), c = $('gl-bd'), w = pill.clientWidth + 2 * GL_PAD, h = pill.clientHeight + 2 * GL_PAD;
  if (w > 2 * GL_PAD && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; paint(); } // resizing clears — repaint now
}
function paintMesh(ctx, w, h) {
  const cs = getComputedStyle(document.documentElement), t = MESH[bgTheme] ? bgTheme : 'mist';
  const col = i => cs.getPropertyValue(`--bg-${t}-${i}`).trim() || '#888';
  const pw = w - 2 * GL_PAD, ph = h - 2 * GL_PAD;
  ctx.fillStyle = col(0); ctx.fillRect(0, 0, w, h);
  for (const [i, x, y, rx, ry] of MESH[t]) { // an ellipse = a unit circle gradient under a scaled transform
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    const c = col(i); // fade to the same color at 0 alpha — canvas gradients to 'transparent' pass through grey
    g.addColorStop(0, c); g.addColorStop(0.7, c.length === 7 ? c + '00' : 'transparent');
    ctx.save(); ctx.translate(GL_PAD + x * pw, GL_PAD + y * ph); ctx.scale(rx * pw, ry * ph);
    ctx.fillStyle = g; ctx.fillRect(-10, -10, 20, 20); ctx.restore();
  }
}
// PERF (owner 2026-09-28: "laggy, heavy"): the lens used to be a CSS `filter: url(#isl-lens)` (3 SVG displacement passes).
// Chromium re-ran it EVERY frame — idle 72 fps and scroll 48 fps on a 144 Hz screen, measured. Now the lens and the
// softening are BAKED into the canvas pixels once per paint (same math as feDisplacementMap: sample at
// p + scale·(map − .5), one scale per color channel), so the page shows a plain static bitmap: 0 per-frame cost.
const LENS_SCALES = [110, 123, 136]; // R, G, B bend by slightly different amounts (the old filter's chromatic split)
let lensCache = { key: '', idx: null };
function lensIndex(w, h) { // per pixel, per channel: WHERE to sample (a source byte offset) — cached per size, so a repaint is lookups only
  const key = w + 'x' + h;
  if (lensCache.key === key) return lensCache.idx;
  const r = 25, bezel = 34, idx = [new Int32Array(w * h), new Int32Array(w * h), new Int32Array(w * h)];
  const iw = w - 2 * GL_PAD, ih = h - 2 * GL_PAD, hx = iw / 2 - r, hy = ih / 2 - r;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2, ax = Math.abs(px), ay = Math.abs(py);
    const qx = ax - hx, qy = ay - hy;
    let dist, nx = 0, ny = 0;
    if (qx > 0 && qy > 0) { const L = Math.hypot(qx, qy) || 1; dist = r - L; nx = Math.sign(px) * qx / L; ny = Math.sign(py) * qy / L; }
    else if (qx > qy) { dist = iw / 2 - ax; nx = Math.sign(px); }
    else { dist = ih / 2 - ay; ny = Math.sign(py); }
    const t = Math.min(1, Math.max(0, 1 - dist / bezel)), m = t * t * t, i = y * w + x;
    const vx = -nx * m * 127 / 255, vy = -ny * m * 127 / 255; // pixels near the edge sample from further in
    for (let k = 0; k < 3; k++) {
      const sx = Math.min(w - 1, Math.max(0, Math.round(x + LENS_SCALES[k] * vx))), sy = Math.min(h - 1, Math.max(0, Math.round(y + LENS_SCALES[k] * vy)));
      idx[k][i] = (sy * w + sx) * 4 + k; // nearest sample, clamped to the canvas (the pad keeps it off the visible edge)
    }
  }
  lensCache = { key, idx };
  return idx;
}
function paint() {
  const c = $('gl-bd');
  if (!c.width) return;
  const w = c.width, h = c.height;
  const src = document.createElement('canvas'); src.width = w; src.height = h;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  paintMesh(sctx, w, h);
  if (frosted()) { // Apple vibrancy: no lens bend — the picture, saturation-boosted and blurred hard, in one canvas filter
    const ctx = c.getContext('2d'), sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--isl-sat')) || 1;
    ctx.filter = 'none'; ctx.drawImage(src, 0, 0); // the sharp picture underneath: the blur's soft edges never go see-through
    ctx.filter = `blur(${FROST_BLUR}px) saturate(${sat})`; ctx.drawImage(src, 0, 0); ctx.filter = 'none';
    haveFrame = true; document.body.classList.add('gl-ready');
    return;
  }
  const sd = sctx.getImageData(0, 0, w, h).data, ctx = c.getContext('2d'), out = ctx.createImageData(w, h), od = out.data;
  const [i0, i1, i2] = lensIndex(w, h);
  const sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--isl-sat')) || 1; // CSS saturate() matrix
  const a = 0.213 + 0.787 * sat, b = 0.715 - 0.715 * sat, cc = 0.072 - 0.072 * sat, d = 0.213 - 0.213 * sat, e = 0.715 + 0.285 * sat, f = 0.072 + 0.928 * sat;
  for (let i = 0, n = w * h; i < n; i++) {
    const R = sd[i0[i]], G = sd[i1[i]], B = sd[i2[i]], o = i * 4;
    od[o] = a * R + b * G + cc * B; od[o + 1] = d * R + e * G + cc * B; od[o + 2] = d * R + b * G + f * B; od[o + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  haveFrame = true; document.body.classList.add('gl-ready');
}
const repaint = () => { if (glassLevel > 0) { sizeCanvas(); paint(); } };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', repaint); // Light/Dark switched: new token colors
// PERF: while the pill resizes (a hover unfold animates its height every frame) the canvas is NOT reallocated per
// frame — the last bitmap simply stretches with the pill (it's sized in CSS, a free GPU scale) and ONE repaint runs
// once the size has settled. (Repainting inside the ResizeObserver cost a 49 ms hitch per unfold, measured.)
let resizePaintT = null;
new ResizeObserver(() => {
  if (document.body.dataset.glass !== 'lens') return;
  clearTimeout(resizePaintT);
  resizePaintT = setTimeout(sizeCanvas, 140);
}).observe($('pill'));
// gel drop-in: the pill falls from the screen edge on a spring, X and Y settling on their own springs,
// so it lands like a drop of liquid. No light sweep (owner: distracting). Reduced motion: no motion.
function gelDrop(pill) {
  const M = window.Motion;
  if (M.reduced) return;
  const H = pill.offsetHeight + 16;
  const fy = M.spring({ bounce: 0.2, response: 0.5 }), fx = M.spring({ bounce: 0.3, response: 0.55 }), fs = M.spring({ bounce: 0.3, response: 0.45 });
  const lerp = (a, b, p) => a + (b - a) * p;
  const T = 950, N = 57, frames = [];
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * T / 1000;
    frames.push({ translate: `0 ${lerp(-H, 0, fy(t)).toFixed(2)}px`, scale: `${lerp(0.55, 1, fx(t)).toFixed(4)} ${lerp(0.4, 1, fs(t)).toFixed(4)}`, opacity: Math.min(1, t / 0.12) });
  }
  frames[N] = { translate: '0 0', scale: '1 1', opacity: 1 };
  pill.animate(frames, { duration: T, easing: 'linear', fill: 'none' });
}
// gel press: the glass squishes under a press and wobbles back from wherever it is (buttons keep their own press)
(() => {
  const pill = $('pill'), M = window.Motion;
  let held = false, pressAnim = null;
  const cur = () => { const v = getComputedStyle(pill).scale; if (!v || v === 'none') return [1, 1]; const p = v.split(' ').map(Number); return [p[0], p[1] ?? p[0]]; };
  pill.addEventListener('pointerdown', e => {
    if (M.reduced || e.button !== 0 || e.target.closest('button, input, textarea')) return;
    held = true;
    const [x, y] = cur();
    if (pressAnim) pressAnim.cancel();
    pressAnim = pill.animate([{ scale: `${x} ${y}` }, { scale: '1.008 0.978' }], { duration: 130, easing: M.EASE_OUT, fill: 'forwards' });
  });
  const release = () => {
    if (!held) return;
    held = false;
    const [x, y] = cur();
    if (pressAnim) pressAnim.cancel();
    const fx = M.spring({ bounce: 0.5, response: 0.36 }), fy = M.spring({ bounce: 0.45, response: 0.32 }), frames = [];
    for (let i = 0; i <= 40; i++) { const t = i / 40 * 0.7; frames.push({ scale: `${(x + (1 - x) * fx(t)).toFixed(4)} ${(y + (1 - y) * fy(t)).toFixed(4)}` }); }
    frames[40] = { scale: '1 1' };
    pressAnim = pill.animate(frames, { duration: 700, easing: 'linear', fill: 'none' });
  };
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) pill.addEventListener(ev, release);
})();

$('btn-update').addEventListener('click', () => { window.api.openUpdate(); retract(); });
$('btn-share').addEventListener('click', () => { window.SFX.play('tick'); window.api.openShare(); retract(); }); // pill steps aside, share window takes over
$('btn-gear').addEventListener('click', () => { window.api.openWindow(); retract(); });
$('btn-close').addEventListener('click', () => retract());
// ---- keyboard (only reachable when summoned by the shortcut — the window is focusable just then) ----
let kbdActive = false;
window.api.onRetract(() => retract()); // shortcut toggle: dismiss side
window.api.onFocusRequest(() => {
  kbdActive = true;
  armDismiss();
  const first = $('body').querySelector('[data-nav]');
  if (first) first.focus(); else $('btn-close').focus();
});
window.addEventListener('blur', () => {
  if (!kbdActive) return;
  kbdActive = false;
  armDismiss();
});
document.addEventListener('keydown', e => {
  if (window.UI.undoKey(e, $('undo-bar'))) return; // Ctrl+Z = the bubble's Undo
  if (e.key === 'Escape') { retract(); return; }
  const el = document.activeElement && document.activeElement.closest ? document.activeElement.closest('[data-nav]') : null;
  if (!el || e.target !== el) return;
  const navs = [...$('body').querySelectorAll('[data-nav]')], i = navs.indexOf(el);
  const k = e.key;
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    e.preventDefault();
    if (k === 'ArrowDown' && i === navs.length - 1 && showMore()) { const m = [...$('body').querySelectorAll('[data-nav]')]; if (m[i + 1]) m[i + 1].focus(); return; } // ↓ past the last row = scroll for more
    const n = navs[i + (k === 'ArrowDown' ? 1 : -1)]; if (n) n.focus(); return;
  }
  const isCard = el.classList.contains('active-card');
  const id = isCard ? el.dataset.card : el.dataset.id, file = el.dataset.file;
  if (k === 'Enter') { e.preventDefault(); editFromIsland(file, id); return; }
  if (k === ' ' || k === 'x') { e.preventDefault(); if (isCard) el.querySelector('[data-done]').click(); else completeWithInk(id, file, el.closest('.fold'), el.querySelector('.tt'), null); return; }
  if (k === '*' || k === 's') {
    e.preventDefault();
    if (isCard) el.querySelector('[data-unstar]').click();
    else { window.SFX.play('starOn'); window.api.toggleActive(id, file); } // row click semantics
  }
});

// soft blip when the island shows — synthesized in sfx.js, gated by the soundOn setting
window.api.onPlaySound(() => window.SFX.play('show'));

function handleSnap(s) {
  if (s && s.lang && s.lang !== LANG) { LANG = s.lang; window.UI.setLang(LANG); window.I18N.applyDoc(LANG); }
  if (s && s.settings) {
    window.SFX.enabled = !!s.settings.soundOn;
    window.UI.applyTheme(s.settings);
    paintCapture(!!s.settings.hideFromCapture);
    const g = Number.isInteger(s.settings.glassLevel) ? s.settings.glassLevel : 3;
    const t = window.UI.BG_THEMES.includes(s.settings.islandTheme) ? s.settings.islandTheme : 'mist';
    const gl = window.UI.PAPER.includes(t) ? 0 : g; // a notebook theme is solid paper: no glass canvas at all
    const m = s.settings.material === 'frosted' ? 'frosted' : 'liquid';
    if (gl !== glassLevel || t !== bgTheme || m !== material) { glassLevel = gl; bgTheme = t; material = m; applyGlass(); }
  }
  if (!snap) expanded = false;
  if (animating) { pendingSnap = s; return; }
  snap = s;
  render();
}
window.api.onSnapshot(handleSnap);
// main's first sendSnap can beat this renderer's listeners — fetch once so the skeleton never sticks
(async () => { try { const s = await window.api.getSnapshot(); if (s && !snap) handleSnap(s); } catch (e) {} })();
applyGlass();
render(); // skeleton until the first snapshot lands
