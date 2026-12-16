'use strict';
let snap = null, currentTab = 'work';

const { esc, bangCls, inline, plain } = window.UI;
const $ = id => document.getElementById(id);

function taskRows() {
  if (!snap) return [];
  if (currentTab === 'done') return (snap.done || []).filter(d => d.file === doneNote()); // newest done first (snapshot order)
  const sec = snap.sections.find(s => (currentTab === 'work' ? s.name === 'Work' : s.name === 'Personal'));
  if (!sec) return [];
  return ordered(sec.items, currentTab).filter(t => !t.pin); // 📌 items are not rows: they gather in one block (pinItems, T3-R)
}
// the 📌 routine items of the shown note (owner 2026-11-29, T3-R pick B): every task tagged #pin, in the snapshot order
function pinItems() {
  if (!snap || currentTab === 'done') return [];
  const sec = snap.sections.find(s => (currentTab === 'work' ? s.name === 'Work' : s.name === 'Personal'));
  return sec ? sec.items.filter(t => t.pin && !t.shadow) : [];
}
// ORDER STAYS PUT (owner 2026-09-29): the list is sorted (Now → due → priority → last edit) when the window OPENS
// (a fresh window, the tray / island bringing it forward, or un-minimizing). While it stays open, edits, Now, subtask
// ticks and folding never move a row. A new task slots in after its neighbour in the fresh sort; a gone one drops out.
const order = { work: null, personal: null }; // ids in their frozen order, per tab
function resort() { order.work = null; order.personal = null; }
function ordered(items, tab) {
  const known = order[tab];
  if (!known) { order[tab] = items.map(t => t.id); return items; }
  const pos = new Map(known.map((id, i) => [id, i]));
  const out = items.filter(t => pos.has(t.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
  items.forEach((t, i) => {
    if (pos.has(t.id)) return;
    let at = 0; // new (or renamed without notice): right after the task that precedes it in the fresh sort
    for (let k = i - 1; k >= 0; k--) { const j = out.indexOf(items[k]); if (j !== -1) { at = j + 1; break; } }
    out.splice(at, 0, t);
  });
  order[tab] = out.map(t => t.id);
  return out;
}
// a task's id follows its title/priority/due — an edit renames it in place (panels.js / the 0–3 keys announce it)
function renameId(from, to) {
  if (!from || !to || from === to) return;
  for (const k of ['work', 'personal']) if (order[k]) order[k] = order[k].includes(to) ? order[k].filter(i => i !== from) : order[k].map(i => (i === from ? to : i));
  if (openRows.has(from)) { setOpen(from, false); setOpen(to, true); }
  if (focusId === from) focusId = to;
  if (restId === from) restId = to;
}
window.addEventListener('task-id', e => renameId(e.detail.from, e.detail.to));
window.addEventListener('task-moved', e => { if (currentTab !== e.detail.file) showTab(e.detail.file); refresh(); }); // Move to the other note: follow it
window.api.onWindowOpened(() => { resort(); refresh(); });
// View (owner 2026-11-22): the island's View lands here — the task's own tab, no search; EVERY other task folds, this one
// opens with its subtasks and every phase's steps, scrolls to the middle, takes the focus and is lit for a moment.
// The window may be brand new or just re-sorting (window-opened → resort + refresh), and either can re-render after us —
// so the scroll is checked again once things settle (owner 2026-11-22: "it only showed the window, on the first task").
let revealGen = 0;
window.api.onRevealTask(async ({ file, id }) => {
  const gen = ++revealGen;
  if (window.Panels && window.Panels.kind) await window.Panels.close();
  await refresh(); // the snapshot the window shows after it came forward
  if (gen !== revealGen) return; // a newer View won
  if (currentTab !== file || !$('view-settings').hidden) showTab(file);
  if ($('search').value) { $('search').value = ''; onSearch(); }
  const t = snap && snap.sections.flatMap(x => x.items).find(x => x.id === id && x.file === file);
  if (!t) return;
  const keysOf = x => [ck(x.id), ...foldPlan(x, false).filter(u => u.key).map(u => u.key)];
  setOpen(foldable(taskRows()).filter(x => x.id !== t.id).flatMap(keysOf), false); // everything else folds
  setOpen(keysOf(t), true); // this one opens whole
  renderList();
  const rowNow = () => document.querySelector('#task-list .wrow[data-id="' + CSS.escape(id) + '"]');
  const land = (smooth, lit) => {
    const row = rowNow();
    if (!row) return;
    const b = row.getBoundingClientRect(), inView = b.top >= 60 && b.bottom <= innerHeight - 40;
    if (!inView || smooth) row.scrollIntoView({ block: 'center', behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
    if (!row.hasAttribute('tabindex')) row.tabIndex = -1; // focusable from code, never a Tab stop
    if (document.activeElement !== row) row.focus({ preventScroll: true });
    if (lit && !row.classList.contains('viewed')) { row.classList.add('viewed'); setTimeout(() => { const r = rowNow(); if (r) r.classList.remove('viewed'); }, 2200); }
  };
  requestAnimationFrame(() => requestAnimationFrame(() => land(true, true)));
  for (const ms of [450, 1000]) setTimeout(() => { if (gen === revealGen) land(false, true); }, ms); // after a late re-render
});


// the list is patched per row (owner 2026-09-29: "everything in place while I'm editing"): a refresh, a Now toggle or a
// fold only replaces the rows whose markup changed, so focus, hover and scroll stay where they are.
// A changed row is MORPHED, not replaced (owner 2026-10-01: a priority click or an edit "looked like a re-render"): only
// the nodes that differ change, so the rest state, the Edit tabs, hover and running CSS animations stay. A row whose id
// changed (title / priority / due are part of it) takes over the element it had, at the same place.
function patchList(parts) { // parts = [{ key, html }], each html ONE root element
  const list = $('task-list'), cur = [...list.children];
  const make = p => { const tpl = document.createElement('template'); tpl.innerHTML = p.html.trim(); const n = tpl.content.firstElementChild; n.dataset.key = p.key; n._html = p.html; return n; };
  const byKey = new Map(cur.map(el => [el.dataset.key, el])), want = new Set(parts.map(p => p.key));
  const next = parts.map((p, i) => {
    let el = byKey.get(p.key);
    if (!el && cur[i] && !want.has(cur[i].dataset.key)) el = cur[i]; // renamed: its old key is gone
    if (!el) return make(p);
    if (el._html === p.html && el.dataset.key === p.key) return el;
    const n = make(p);
    if (n.nodeName !== el.nodeName) return n;
    morph(el, n); el._html = p.html;
    return el;
  });
  if (next.length !== cur.length || next.some((el, i) => el !== cur[i])) list.replaceChildren(...next);
}
const KEEP_CLS = ['dwelt', 'fresh', 'dragging', 'drop-above', 'drop-into']; // JS-only row states the markup never carries
function morph(a, b) { // make live node `a` look like fresh node `b`, touching only what differs
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) { a.replaceWith(b); return; }
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
  for (const { name, value } of [...b.attributes]) {
    if (a.getAttribute(name) === value) continue;
    const keep = name === 'class' ? KEEP_CLS.filter(c => a.classList.contains(c)) : [];
    a.setAttribute(name, value);
    if (keep.length) a.classList.add(...keep);
  }
  const ac = [...a.childNodes], bc = [...b.childNodes];
  bc.forEach((n, i) => (i < ac.length ? morph(ac[i], n) : a.appendChild(n)));
  ac.slice(bc.length).forEach(n => n.remove());
}

// rows start FOLDED (owner 2026-10-09; was open by default): these were opened. Main keeps a copy, so they stay open while
// the app runs, across closing the window; an app restart folds everything again
const openRows = new Set();
function setOpen(keys, open) { [].concat(keys).forEach(k => (open ? openRows.add(k) : openRows.delete(k))); window.api.foldSet(keys, open); }
let freshFrom = null; // ids present before an add/undo — rows not in it get the "fresh ink" settle
let animating = 0, refreshPending = false; // a refresh mid-animation waits — re-rendering would kill the moving row
const fileErr = tag => (snap && snap.errors || []).find(e => e.file === tag);
function matches(t, q) {
  return !q || t.title.toLowerCase().includes(q)
    || t.subs.some(s => s.t.toLowerCase().includes(q) || (s.n || []).some(n => n.toLowerCase().includes(q)))
    || (t.notes || []).some(n => n.toLowerCase().includes(q));
}
// Done tab (owner 2026-10-06 D2 → 2026-10-08): a done task is NOT gone, it's just done, so it reads like an open row:
// [x] · title · priority · date, notes + subtasks folded like every row, the same search and Expand / Collapse all.
// VIEW ONLY: nothing ticks, edits, stages Now or takes a priority click; Restore + delete stay, and the subtask Copy
// button (a read) works. A Work · Personal switch (both-notes mode only, no "All") picks whose done list shows.
let doneFilter = null; // 'work' | 'personal'; null = follow the last note tab you were on
let lastNoteTab = 'work';
const doneNote = () => { const en = enabledNotes(); const f = doneFilter || lastNoteTab; return en.includes(f) ? f : en[0]; };
// closed (folded) state: open rows key by id; done rows by "d:file:id" so a done twin of an open title never shares it
const ck = id => (currentTab === 'done' ? 'd:' + doneNote() + ':' + id : id);
function doneHead() {
  const all = snap.done || [], en = enabledNotes(), seg = $('done-seg'), cur = doneNote();
  seg.hidden = en.length < 2;
  seg.querySelectorAll('.seg-btn').forEach(b => {
    const f = b.dataset.df; b.classList.toggle('sel', f === cur); b.setAttribute('aria-checked', f === cur);
    b.querySelector('.n').textContent = all.filter(d => d.file === f).length;
  });
  const mine = all.filter(d => d.file === cur).length;
  $('done-count').textContent = mine ? `· ${mine}` : '';
  $('btn-clear-done').hidden = !all.length;
}
function doneRowHtml(d) {
  const subs = d.subs || [], notes = d.notes || [];
  const hasDetail = !!(notes.length || subs.length), open = hasDetail && (openRows.has(ck(d.id)));
  const body = open ? `<div class="wexp-body"><div class="wexp-inner">
    ${notes.map(n => `<div class="wdesc">${inline(n)}</div>`).join('')}
    ${subRowsHtml(d, !!$('search').value.trim(), true)}
  </div></div>` : '';
  return `
  <div class="fold" role="listitem"><div class="fold-in"><div class="wrow done${open ? ' open' : ''}${hasDetail ? ' has-detail' : ''}" data-id="${esc(d.id)}" data-file="${d.file}" tabindex="-1" aria-label="Done: ${esc(plain(d.title))}"${hasDetail ? ` aria-expanded="${open}"` : ''}>
    <span class="chk checked view" aria-hidden="true"></span>
    <div class="wrow-main">
      <span class="wtitle"><span class="tt">${window.UI.taskIcon(d.icon)}${inline(d.title)}</span></span>
      ${body}
      ${!open && subs.length ? `<div class="wsub">${subs.filter(s => s.done).length}/${subs.length} subtasks</div>` : ''}
    </div>
    <span class="wmeta">${d.priority ? `<span class="bang ${bangCls(d.priority)}">${esc(d.priority)}</span>` : ''}${d.dueText ? `<span class="wdue">${esc(d.dueText)}</span>` : ''}<button class="btn-soft sm" data-restore="${esc(d.id)}" data-file="${d.file}" type="button">Restore</button><span class="wacts"><button class="wtrash" data-del="${esc(d.id)}" data-file="${d.file}" type="button" title="Delete" aria-label="Delete completed task">${window.UI.icon('trash')}</button></span></span>
  </div>${hasDetail && !open ? WEDGE : ''}</div></div>`;
}
// subtasks open first (owner 2026-10-30, R8 — was note order): a done step sits at the end of its phase, a done
// first-level row (a phase with its steps) at the end of the list — the editor's order (panels.js)
const openFirst = a => [...a.filter(x => !x.done), ...a.filter(x => x.done)];
// E3 (owner pick C): two thin card edges UNDER a folded row with details, shown on hover. A sibling of the row (never
// inside it), so the row's own frame / Now tint never wraps them (owner 2026-11-12: inside the row it read wrong).
const WEDGE = '<span class="wedge" aria-hidden="true"><i></i><i></i></span>';
// E3 (owner 2026-11-12, demo design-demos/fold-hint.html): a PHASE with steps folds them. Phases start folded (like
// rows); the key lives in openRows / fold-set with the row keys. While the search has text every phase renders OPEN —
// a match inside a step must stay visible — without touching the saved state.
const phKey = (t, s) => ck('ph:' + (s.uid || t.id + '|' + s.t));
// the rows to render: each unit { s }, a phase-with-steps { s, key, open, steps } (its steps render only while open)
function foldPlan(t, searching, order) {
  const out = [];
  for (const u of window.UI.subUnits(t.subs || [], order)) {
    if (u.head.ph && u.steps.length) {
      const key = phKey(t, u.head), open = searching || openRows.has(key);
      out.push({ s: u.head, key, open, steps: u.steps });
    } else out.push({ s: u.head });
  }
  return out;
}
// one row emitter for both lists — view = the Done tab (no data-sub / ticking; data-si = the row's index in the note's
// order, so E2b's image chips find their subtask even when folded phases hide steps). A phase row carries data-phase /
// data-phkey; folded, it shows its step count (.phcnt) on hover; open, its steps sit in .wsteps and unfold like the body.
function subRowsHtml(t, searching, view) {
  const subs = t.subs || [];
  const row = (s, attrs = '', cls = '', after = '') => `<div class="wsubrow${view ? ' view' : ''} ${s.done ? 'done' : ''}${window.UI.subCls(s)}${cls}"${view ? ` data-si="${subs.indexOf(s)}"` : ` data-sub="${esc(s.t)}" data-file="${t.file}" data-parent="${esc(t.id)}" draggable="false"`}${attrs}><span class="sb"${view ? '' : ' data-subtick'}>${s.done ? '[x]' : '[ ]'}</span>${s.p ? `<span class="bang sbang ${bangCls(s.p)}">${esc(s.p)}</span>` : ''}<span class="st">${window.UI.taskIcon(s.i)}${inline(s.t)}${window.UI.subNotesHtml(s)}</span>${after}${view ? '' : window.UI.ptrMarkHtml(s)}${window.UI.subImgHtml(s)}${view ? '' : window.UI.subUpHtml(s)}${window.UI.subCopyHtml()}</div>`;
  return foldPlan(t, searching, view ? undefined : openFirst).map(u => {
    if (u.key == null) return row(u.s);
    const head = row(u.s, ` data-phase data-phkey="${esc(u.key)}" aria-expanded="${u.open}"`, u.open ? ' ph-open' : '', u.open ? '' : `<span class="phcnt" aria-hidden="true">${u.steps.length}</span>`);
    return u.open ? head + `<div class="wsteps"><div class="wsteps-in">${u.steps.map(s => row(s)).join('')}</div></div>` : head;
  }).join('');
}
// the 📌 block (owner 2026-11-29, T3-R pick B, warm tint, compact, no bar): every pinned task of the note is ONE item.
// [ ] = done TODAY (state, never the note; back tomorrow) · the title opens its editor (that is where items are edited)
// · "N steps" = its subtasks, the template · hover: Task (a real task from it) · Sub (into another task). Open first.
function pinBlockHtml(items) {
  const done = items.filter(t => t.pinDone), open = items.filter(t => !t.pinDone);
  const one = t => `<div class="pb-item${t.pinDone ? ' done' : ''}" data-pitem="${esc(t.id)}" data-file="${t.file}">
      <button type="button" class="pb-tick" data-rtick title="${esc(T('pin.tick'))}" aria-label="${esc(T('pin.tick'))}: ${esc(plain(t.title))}">${t.pinDone ? '[x]' : '[ ]'}</button>
      ${t.priority ? `<span class="bang ${bangCls(t.priority)}">${esc(t.priority)}</span>` : ''}<span class="pb-t">${window.UI.taskIcon(t.icon)}${inline(t.title)}</span>${t.subs.length ? `<span class="pb-n">${esc(T('pin.steps', { n: t.subs.length }))}</span>` : ''}
      <span class="pb-meta">${t.dueText ? `<span class="wdue ${t.dueState === 'today' ? 'today' : t.dueState === 'overdue' ? 'overdue' : ''}">${dueHtml(t)}</span>` : ''}${window.UI.attClipHtml(t)}${window.UI.linkMarkHtml(t)}</span>
      <span class="racts"><button type="button" class="ract" data-redit title="${esc(T('pin.editTitle'))}">${window.UI.icon('pencil')}${esc(T('pin.edit'))}</button><button type="button" class="ract" data-radd title="${esc(T('pin.addTaskTitle'))}">${window.UI.icon('plus')}${esc(T('pin.addTask'))}</button><button type="button" class="ract" data-rsub title="${esc(T('pin.addSubTitle'))}">${window.UI.icon('plus')}${esc(T('pin.addSub'))}</button></span>
    </div>`;
  return `<div class="fold" role="listitem"><div class="fold-in"><div class="pin-block">
    <div class="pb-head">${window.UI.icon('pin')}<span class="pb-title">${esc(T(currentTab === 'work' ? 'pin.blockWork' : 'pin.blockPersonal'))}</span><span class="pin-cnt" title="${esc(T('pin.todayTitle'))}">${esc(T('pin.today', { a: done.length, b: items.length }))}</span></div>
    ${[...open, ...done].map(one).join('')}
  </div></div></div>`;
}
function rowHtml(t) {
  const timed = !!(snap && snap.timer && snap.timer.id === t.id); // focus timer (#10) running on this task
  if (currentTab === 'done') return doneRowHtml(t);
  const hasDetail = !!((t.notes || []).length || t.subs.length), open = hasDetail && (openRows.has(t.id));
  const searching = !!$('search').value.trim(); // E3: phases render open while searching — a hit inside a step must be visible
  const expandBody = open ? `<div class="wexp-body"><div class="wexp-inner">
    ${(t.notes || []).map(n => `<div class="wdesc">${inline(n)}</div>`).join('')}
    ${subRowsHtml(t, searching, false)}
  </div></div>` : '';
  return `
  <div class="fold" role="listitem"><div class="fold-in"><div class="wrow ${open ? 'open' : ''} ${t.active ? 'is-now' : ''} ${hasDetail ? 'has-detail' : ''}${timed ? ' timed' : ''}" data-id="${esc(t.id)}" data-file="${t.file}" tabindex="-1" aria-label="${esc(rowLabel(t))}"${hasDetail ? ` aria-expanded="${open}"` : ''} ${t.shadow ? 'data-shadow ' : ''}draggable="false">
    <button class="chk" data-chk="${esc(t.id)}" data-file="${t.file}" type="button" tabindex="-1" aria-label="Complete: ${esc(plain(t.title))}"></button>
    <div class="wrow-main">
      <span class="wtitle"><span class="tt">${window.UI.taskIcon(t.icon)}${inline(t.title)}<span class="pen" aria-hidden="true">✎</span></span></span>
      ${t.from ? `<div class="wfrom">${window.UI.fromHtml(t, false)}</div>` : ''}
      ${expandBody}
      ${!open && t.subs.length ? `<div class="wsub" data-exp="${esc(t.id)}">${t.subs.filter(s => !s.done).length}/${t.subs.length} subtasks</div>` : ''}
    </div>
    <span class="wmeta">${timed ? `<span class="tmark" title="${esc(T('timer.chipTitle', { t: plain(t.title), left: window.UI.timerLeft(snap.timer) }))}">${window.UI.icon('timer')}${esc(window.UI.timerLeft(snap.timer))}</span>` : ''}<span class="bang ${t.priority ? bangCls(t.priority) : 'ghost'}" data-prio="${esc(t.priority || '')}" role="button" title="${esc(T('prio.click'))}">${t.priority ? esc(t.priority) : ''}</span>${t.dueText ? `<span class="wdue ${t.dueState === 'today' ? 'today' : t.dueState === 'overdue' ? 'overdue' : ''}">${dueHtml(t)}</span>` : ''}${t.active ? '<span class="wstar">&#9733;</span>' : ''}${window.UI.attClipHtml(t)}${window.UI.linkMarkHtml(t)}</span>
  </div>${hasDetail && !open ? WEDGE : ''}</div></div>`;
}
function renderList() {
  if (!snap) return; // first snapshot not in yet (tab restore runs before refresh resolves)
  const q = $('search').value.trim().toLowerCase();
  const isDone = currentTab === 'done';
  $('done-head').hidden = !isDone;
  $('composer').hidden = isDone; // nothing to add to the Done list
  const hadFocus = $('task-list').contains(document.activeElement);
  // Open note: the shown tab's own .md in the default editor (owner 2026-09-28); on Done, the note picked in its switch
  const openBtn = $('btn-open-note');
  const noteTab = isDone ? doneNote() : currentTab; // on Done: the note whose done list is shown
  openBtn.hidden = false;
  openBtn.title = T('win.openNoteTitle', { f: (snap.sources || {})[noteTab] || noteTab });
  if (isDone) doneHead();
  const all = taskRows();
  const rows = all.filter(t => matches(t, q));
  $('search-count').textContent = q ? `${rows.length} / ${all.length}` : '';
  const entries = rows.map(t => ({ key: currentTab + ':' + t.id, html: rowHtml(t) }));
  const pins = pinItems().filter(t => matches(t, q)); // T3-R: one 📌 block after the Now rows (the frozen order never moves it)
  if (pins.length) { let at = 0; while (at < rows.length && rows[at].active) at++; entries.splice(at, 0, { key: currentTab + ':📌', html: pinBlockHtml(pins) }); }
  patchList(entries.length ? entries : [{ key: 'empty', html: isDone ? `<p class="empty">${q ? T('win.search.none') : T('win.empty.done')}</p>` : emptyState(q) }]);
  markFresh();
  settleFocus(hadFocus);
  restRestore();
  foldAllLabel(rows);
}
// ---- rest on a row: the corner Edit + Delete tabs (owner pick "D", 2026-09-28) and the full title arrive together.
// The tasks window is where you edit, so the rest is short (REST_MS, owner 2026-09-28); the island keeps hoverSec.
const REST_MS = 600; // owner 2026-09-30: was 200 — the tabs / peek / full title came too eagerly
let restRow = null, restT = null, restId = null, restTab = null;
// ONE hover rule (owner 2026-10-06, pick H-B, same as the island): leaving the rested row keeps its tabs L1_GRACE; passing
// over another row only starts that row's rest (restCand), the old row keeps its tabs until it lands; a pop open = lock.
const L1_GRACE = 1000;
let restCand = null, restGraceT = null;
function restGraceLater() {
  clearTimeout(restGraceT);
  restGraceT = setTimeout(() => { if (editTabEl().busy()) { restGraceLater(); return; } restClear(); }, L1_GRACE);
}
const editTabEl = () => restTab || (restTab = window.UI.editTab(document.querySelector('.list-sheet'), {
  onEdit: r => window.Panels.edit(r.dataset.file, r.dataset.id),
  onStar: r => toggleNow(r.dataset.id, r.dataset.file, r),
  onDelete: async r => { window.SFX.play('delete'); restClear(); await window.api.deleteTask(r.dataset.id, r.dataset.file); await refresh(); },
  onTimer: (r, tab) => openDial(r, tab),
  // quick Copy + the copy wheel (#5): the island's tab, now in the tasks window too (owner 2026-10-05)
  onCopy: async r => {
    const t = snap && snap.sections.flatMap(x => x.items).find(x => x.id === r.dataset.id);
    const text = t && copyPrefs.text(t);
    if (!text) return false;
    await window.api.copyText(text); window.SFX.play('tick'); return true;
  },
  copyOpts: { get: () => copyPrefs.get(), set: (k, v) => copyPrefs.set(k, v) },
  onCopyId: async r => { // Copy ID (owner 2026-12-09): "id:<uid>", the task line's hidden id — to point an AI at this task
    const t = snap && snap.sections.flatMap(x => x.items).find(x => x.id === r.dataset.id);
    if (!t || !t.uid) return false;
    await window.api.copyText('id:' + t.uid); window.SFX.play('tick'); return true;
  },
  timerOf: r => (snap && snap.timer && snap.timer.id === r.dataset.id ? snap.timer : null),
  onTimerStop: async () => { window.SFX.play('starOff'); await window.api.timerStop(); await refresh(); },
  copyLabel: () => T('etab.copyTitle', { f: snap && snap.settings.shareFmt === 'md' ? 'Markdown' : T('sh.fmt.text') }),
  onLeave: () => restGraceLater(), // off the tabs / a closed pop: the same L1 grace as leaving the row
  onEnter: () => { clearTimeout(restGraceT); clearTimeout(restT); restCand = null; }
}));
const copyPrefs = window.UI.copyPrefs(() => (snap && snap.settings.shareFmt === 'md' ? 'md' : 'text'), f => { if (snap) snap.settings.shareFmt = f; window.api.saveSettings({ shareFmt: f }); });
// focus timer (#10): the ⏱ tab opens the arc dial (UI.arcDial) under the tab, inside the list sheet
function openDial(r, tab) {
  const id = r.dataset.id, file = r.dataset.file;
  const t = snap && snap.sections.flatMap(x => x.items).find(x => x.id === id);
  if (!t) return;
  let last = 120; try { last = +localStorage.getItem('timer.last') || 120; } catch (e) {}
  const running = !!(snap.timer && snap.timer.id === id);
  window.UI.arcDial(document.querySelector('.list-sheet'), tab, {
    minutes: running ? Math.round(snap.timer.total / 60000) : last, running,
    onStart: async m => { try { localStorage.setItem('timer.last', String(m)); } catch (e) {} window.SFX.play('starOn'); await window.api.timerStart(file, id, t.title, m); await refresh(); },
    onStop: async () => { window.SFX.play('starOff'); await window.api.timerStop(); await refresh(); }
  });
}
function restClear() {
  clearTimeout(restT); clearTimeout(restGraceT); restCand = null;
  document.querySelectorAll('.wrow.dwelt').forEach(r => r.classList.remove('dwelt'));
  restRow = null; restId = null;
  editTabEl().hide();
}
function restOn(row) {
  row.classList.add('dwelt'); restRow = row; restId = row.dataset.id;
  if (!row.classList.contains('done')) editTabEl().show(row, T('isl.btn.editAria', { t: row.querySelector('.tt').textContent.replace(/✎$/, '') }));
}
function restRestore() { // a re-render keeps the rested task (same id) rested
  if (!restId) return;
  const again = restRow && restRow.isConnected ? restRow // morphed in place (an edit may have renamed it)
    : [...document.querySelectorAll('#task-list .wrow')].find(r => r.dataset.id === restId);
  if (again) restOn(again); else restClear();
}
// overdue never relies on color alone: "2 Sep · 23d late"
function daysLate(t) {
  if (!t.dueTs) return 0;
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  return Math.round((today0.getTime() - (t.dueTs - 12 * 3600e3)) / 864e5); // dueTs is noon of the due day
}
// the meta shows the SHORT form only (owner 2026-09-28): today = "today", overdue = the date ⇄ "Nd late" in one slot
const dueHtml = t => t.dueState === 'overdue' && t.dueTs ? window.UI.lateFlip(t.dueText, t.dueTs) : esc(t.dueState === 'today' ? (t.dueTime ? 'today ' + t.dueTime : 'today') : t.dueText);
const dueLabel = t => (t.dueState === 'overdue' ? `${t.dueText} \u00B7 ${daysLate(t)}d late` : t.dueState === 'today' ? `${t.dueText} \u00B7 today` : t.dueText);
const PRIO_NAME = { '!!!': 'high', '!!': 'medium', '!': 'low' };
const rowLabel = t => [plain(t.title), t.priority && `${PRIO_NAME[t.priority]} priority`, t.dueText && `due ${dueLabel(t)}`, t.active && 'Now'].filter(Boolean).join(', ');

// roving focus: ONE tab stop for the whole list; arrows move inside it
let focusId = null;
const rowEls = () => [...document.querySelectorAll('#task-list .wrow')];
function settleFocus(hadFocus) {
  const rows = rowEls();
  if (!rows.length) return;
  let cur = rows.find(r => r.dataset.id === focusId);
  if (!cur) cur = rows[Math.min(focusIndex, rows.length - 1)] || rows[0];
  rows.forEach(r => r.tabIndex = -1);
  cur.tabIndex = 0;
  if (hadFocus) cur.focus({ preventScroll: false });
}
let focusIndex = 0;
function focusRow(row) {
  if (!row) return;
  rowEls().forEach(r => r.tabIndex = -1);
  row.tabIndex = 0; row.focus();
  focusId = row.dataset.id; focusIndex = rowEls().indexOf(row);
}
$('task-list').addEventListener('focusin', e => {
  const row = e.target.closest('.wrow');
  if (row) { focusId = row.dataset.id; focusIndex = rowEls().indexOf(row); }
});

function emptyState(q) { // honest: a missing note is "unavailable", never "Nice."
  if (q) return `<p class="empty">${T('win.search.none')}</p>`;
  const err = fileErr(currentTab);
  if (err) return `<p class="empty bad">${T('win.empty.err', { sec: T(currentTab === 'work' ? 'win.tab.work' : 'win.tab.personal'), f: esc(err.name || err.path) })}</p>`;
  return `<p class="empty">${T('win.empty.open')}</p>`;
}
function markFresh() { // M5 — rows that just appeared (after add / undo) settle in with a fading highlight
  if (!freshFrom) return;
  const before = freshFrom; freshFrom = null;
  document.querySelectorAll('#task-list .wrow').forEach(r => { if (!before.has(r.dataset.id)) r.classList.add('fresh'); });
}
const visibleIds = () => new Set([...document.querySelectorAll('#task-list .wrow')].map(r => r.dataset.id));

// task mode: a one-note setup hides the other note's tab; the composer always targets a visible tab
const enabledNotes = () => { const m = (snap && snap.settings.mode) || 'both'; return m === 'both' ? ['work', 'personal'] : [m]; };
function applyMode() {
  const on = enabledNotes();
  for (const tag of ['work', 'personal']) $('tab-' + tag).hidden = !on.includes(tag);
  document.querySelectorAll('[data-note-row]').forEach(el => {
    const off = !on.includes(el.dataset.noteRow);
    if (el.classList.contains('path-edit')) { if (off) el.hidden = true; } // path editors open only on "Change path"
    else el.hidden = off;
  });
  if ((currentTab === 'work' || currentTab === 'personal') && !on.includes(currentTab)) {
    currentTab = on[0];
    if ($('view-settings').hidden) showTab(on[0]);
  }
}
let LANG = 'en'; // resolved language from the snapshot; notation/dates/numerals never translate
window.UI.hydrateIcons(); // one icon set (ui-shared.js ICONS) for every window
// Q3 (owner 2026-11-21): the small description under each setting is hidden (.shint, window.css); it lives on as the
// label row's tooltip. Re-run after every applyDoc: a language change rewrites the hint text
function hintTips() {
  document.querySelectorAll('.shint:not(.file-name)').forEach(h => { const host = h.parentElement; if (host) host.title = h.textContent.trim(); });
}
const applyDoc = lang => { window.I18N.applyDoc(lang); hintTips(); };
applyDoc(LANG); // placeholders/titles/aria have no inline fallback — apply once at load, not only on a language change
const T = (k, prm) => window.I18N.t(LANG, k, prm);
function updateTabCounts() {
  if (!snap) return;
  // sections are keyed by their ENGLISH name ('Work' / 'Personal'), never the translated label (Arabic read 0 — fixed 2026-09-30)
  const n = tag => { const s = snap.sections.find(x => x.name.toLowerCase() === tag); return s ? s.items.filter(t => !t.shadow && !t.pin).length : 0; }; // a shadow counts in its home tab only; a 📌 routine item is not one of your tasks (T3-R, like the island)
  // counts in mono; a broken source never reads as 0 — it reads "!"
  const label = (tag, name) => fileErr(tag) ? `${name}<span class="cnt bad" title="${T('win.tab.err')}">!</span>` : `${name}<span class="cnt">${n(tag)}</span>`;
  $('tab-work').innerHTML = label('work', T('win.tab.work'));
  $('tab-personal').innerHTML = label('personal', T('win.tab.personal'));
  $('tab-done').innerHTML = `${T('win.tab.done')}<span class="cnt">${(snap.done || []).length}</span>`;
  $('tab-settings').textContent = T('win.tab.settings'); // it never had a translation hook
  moveTabCursor(false);
}
// the liquid lens behind the active tab (owner 2026-09-28: "correct, not buggy"). It answers the PRESS: on pointer-down
// it moves under the pressed tab and squeezes a touch; the click then commits (showTab), a press that slides off
// snaps it back. slide = true only for a real tab change — the first placement, a count update, a language or window
// size change JUMP, so the lens never slides in from the left edge or re-animates on every snapshot.
let lensTab = null;
function moveTabCursor(slide = false, to = null) {
  const cur = document.querySelector('.tab-cursor'), act = to || document.querySelector('nav .tab.active');
  if (!cur || !act || !act.offsetWidth) return;
  const jump = !slide || !lensTab;
  if (jump) cur.classList.add('jump');
  cur.style.width = act.offsetWidth + 'px';
  cur.style.setProperty('--x', act.offsetLeft + 'px');
  lensTab = act;
  if (jump) { void cur.offsetWidth; cur.classList.remove('jump'); }
}
window.addEventListener('resize', () => moveTabCursor(false));
{
  const nav = document.querySelector('header nav'), cur = document.querySelector('.tab-cursor');
  nav.addEventListener('pointerdown', e => {
    const t = e.target.closest('.tab');
    if (!t || e.button !== 0) return;
    cur.classList.add('press');
    moveTabCursor(true, t); // respond on press, not on release
  });
  const release = () => {
    if (!cur.classList.contains('press')) return;
    cur.classList.remove('press');
    setTimeout(() => moveTabCursor(true), 0); // after the click (if any) set the active tab — a press that slid off snaps back
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  window.addEventListener('blur', release);
}
function renderChrome() { // status mark, error strip, status line — the notes-are-the-state layer
  const errs = snap.errors || [];
  const nowCount = snap.sections.flatMap(s => s.items).filter(t => t.active && !t.shadow).length; // a linked Now task counts once
  const mark = $('mark');
  mark.textContent = errs.length ? '[!]' : nowCount ? '[\u2605]' : '[ ]';
  mark.className = 'mark' + (errs.length ? ' err' : nowCount ? ' now' : '');
  mark.title = errs.length ? T('win.mark.err') : nowCount ? T(nowCount === 1 ? 'win.mark.nowS' : 'win.mark.nowP', { n: nowCount }) : T('win.mark.none');
  const strip = $('err-strip');
  strip.hidden = !errs.length;
  strip.innerHTML = errs.map(e => `<span>${T('isl.err.banner', { f: esc(e.name || e.path) })}</span>`).join('') +
    (errs.length ? `<button class="btn-soft sm" data-retry type="button">${T('win.retry')}</button><button class="btn-accent sm" data-open-settings type="button">${T('isl.err.open')}</button>` : '');
  const src = snap.sources || {};
  $('st-src').innerHTML = enabledNotes().map(tag =>
    `<span class="${fileErr(tag) ? 'bad' : ''}">${esc(src[tag] || tag)}</span>`).join(' \u00B7 ');
  renderLastWrite();
}
// status line in plain words: "Saved work-tasks.md at 14:05" (an older day adds its date) · "Nothing saved yet".
// Times are notation: 24 h, Western digits, never translated.
const hhmm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const whenText = at => { const d = new Date(at); return d.toDateString() === new Date().toDateString() ? hhmm(d) : `${d.getDate()} ${window.UI.MONTHS[d.getMonth()]} ${hhmm(d)}`; };
let lastSeenWrite = 0;
function renderLastWrite() {
  const lw = snap && snap.lastWrite, sa = snap && snap.settingsSavedAt;
  const el = $('st-write');
  // the NEWER of a note write and a settings save (owner 2026-10-10: settings changes left "Nothing saved yet")
  if (sa && (!lw || sa > lw.at)) { el.textContent = T('win.st.settings', { t: whenText(sa) }); return; }
  if (!lw) { el.textContent = T('win.st.none'); return; }
  el.textContent = T('win.st.last', { f: lw.file, t: whenText(lw.at) });
  if (lw.at !== lastSeenWrite) { // M8-style flash: a write just landed in the note
    const first = !lastSeenWrite; lastSeenWrite = lw.at;
    if (!first) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  }
}
setInterval(() => { if (snap) renderLastWrite(); }, 30e3);

async function refresh() {
  if (animating) { refreshPending = true; return; }
  snap = await window.api.getSnapshot();
  if (snap && snap.lang && snap.lang !== LANG) { LANG = snap.lang; window.UI.setLang(LANG); applyDoc(LANG); }
  if (snap && snap.settings) { window.SFX.enabled = !!snap.settings.soundOn; window.UI.applyTheme(snap.settings); $('set-capture').checked = !!snap.settings.hideFromCapture; } // the tray can flip it too
  applyMode();
  updateTabCounts();
  renderChrome();
  window.UI.renderUpdate($('btn-update'), snap && snap.update);
  renderAbout();
  renderList();
}
window.addEventListener('focus', refresh); // no file watcher: coming back to the window re-reads the notes

// ---- About + updates (owner 2026-10-01): version, links, Check now, and the live update status ----
let checkingNow = false;
function renderAbout() {
  if (!snap) return;
  $('about-ver').textContent = snap.appVersion || '';
  const u = snap.update, c = snap.lastCheck, act = $('about-action');
  const hhmm = ts => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  let text = '', btn = '';
  if (checkingNow) text = T('about.checking');
  else if (u && u.status === 'ready') { text = T('about.ready', { v: u.version }); btn = T('upd.restart'); }
  else if (u && u.status === 'downloading') text = T('about.downloading', { v: u.version, p: u.progress || 0 });
  else if (u && u.status === 'failed') { text = T('about.failed', { v: u.version }); btn = T('about.openPage'); }
  else if (u) { text = T('about.available', { v: u.version }); btn = T('upd.label'); }
  else if (c && c.result === 'uptodate') text = T('about.uptodate', { t: hhmm(c.at) });
  else if (c && c.result === 'error') text = T('about.error');
  $('about-status-text').textContent = text;
  act.hidden = !btn; act.textContent = btn;
  act.classList.toggle('btn-accent', !!(u && u.status === 'ready')); act.classList.toggle('btn-soft', !(u && u.status === 'ready'));
  $('btn-check-now').disabled = checkingNow || !!(u && u.status === 'downloading');
}
$('btn-check-now').addEventListener('click', async () => {
  checkingNow = true; renderAbout(); window.SFX.play('tick');
  try { await window.api.checkUpdate(); } finally { checkingNow = false; await refresh(); }
});
$('about-action').addEventListener('click', () => { window.SFX.play('tick'); window.api.openUpdate(); });
$('about-notes').addEventListener('click', () => window.api.openAboutLink('notes'));
$('about-repo').addEventListener('click', () => window.api.openAboutLink('repo'));
function openAbout() { // tray → About…: Settings, scrolled to the About section
  $('tab-settings').click();
  setTimeout(() => $('set-about').scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
}

// M1 — ink strike: checkbox ticks, a pen line crosses the title, the row folds. Parallel to the write, never before it.
async function completeWithInk(chk) {
  const row = chk.closest('.wrow'), fold = row.closest('.fold'), tt = row.querySelector('.tt');
  window.SFX.play('complete');
  animating++;
  chk.classList.add('checked');
  try {
    await Promise.all([
      window.api.complete(chk.dataset.chk, chk.dataset.file),
      (async () => {
        tt.classList.add('striking');
        await window.Motion.play(tt, [{ backgroundSize: '0% 1.5px' }, { backgroundSize: '100% 1.5px' }], { duration: 220, delay: 120 });
        await window.Motion.play(fold, [{ gridTemplateRows: '1fr', opacity: 1 }, { gridTemplateRows: '0fr', opacity: 0 }], { duration: 180, easing: window.Motion.EASE_IN });
      })()
    ]);
  } catch (err) {
    fold.getAnimations().forEach(a => a.cancel()); tt.getAnimations().forEach(a => a.cancel());
    tt.classList.remove('striking'); chk.classList.remove('checked');
    notice("Couldn't complete — the note isn't reachable.", 'bad');
  } finally {
    animating--;
    if (!animating) { refreshPending = false; await refresh(); }
  }
}

$('task-list').addEventListener('click', onListAction);
// Expand all / Collapse all (owner 2026-09-28): one toggle above the list; it says what it will do
const foldable = rows => rows.filter(t => (t.notes || []).length || t.subs.length);
function foldAllLabel(rows) {
  const f = foldable(rows), btn = $('btn-fold-all');
  btn.hidden = !f.length;
  const anyOpen = f.some(t => openRows.has(ck(t.id)));
  btn.dataset.mode = anyOpen ? 'collapse' : 'expand';
  btn.querySelector('.fold-t').textContent = T(anyOpen ? 'win.fold.collapse' : 'win.fold.expand');
}
$('btn-fold-all').addEventListener('click', () => {
  window.SFX.play('tick');
  const f = foldable(taskRows());
  // E3: every phase-with-steps of those rows folds too — one toggle reaches the whole list
  setOpen(f.flatMap(t => [ck(t.id), ...foldPlan(t, false).filter(u => u.key).map(u => u.key)]), $('btn-fold-all').dataset.mode !== 'collapse');
  renderList();
});
$('task-list').addEventListener('mouseover', e => {
  const row = e.target.closest('.wrow');
  if (!row) return;
  if (row === restRow) { clearTimeout(restGraceT); if (restCand && restCand !== row) { clearTimeout(restT); restCand = null; } return; }
  if (row === restCand) return;
  if (editTabEl().busy()) return; // lock: a pop is open
  clearTimeout(restT);
  if (restRow) restGraceLater();
  restCand = row; // resting starts now; restOn lands after REST_MS
  const id = row.dataset.id;
  restT = setTimeout(() => { // a refresh during the rest re-renders the rows: follow the same task, not the old element
    const r = row.isConnected ? row : [...document.querySelectorAll('#task-list .wrow')].find(x => x.dataset.id === id);
    restCand = null;
    if (!r) return;
    if (restRow && restRow !== r) restClear();
    restOn(r);
  }, REST_MS);
});
$('task-list').addEventListener('mouseout', e => {
  const row = e.target.closest('.wrow');
  if (!row || row.contains(e.relatedTarget) || editTabEl().owns(e.relatedTarget)) return;
  if (row === restCand) { clearTimeout(restT); restCand = null; return; } // left before the rest landed
  if (row === restRow) restGraceLater();
});
$('task-list').addEventListener('scroll', () => editTabEl().place());
// keyboard focus is intent: the focused row rests at once
$('task-list').addEventListener('focusin', e => { const row = e.target.closest('.wrow'); if (row && row === e.target && row.matches(':focus-visible') && row !== restRow) { restClear(); restOn(row); } });
$('task-list').addEventListener('keydown', async e => {
  const row = e.target.closest('.wrow');
  if (!row || e.target !== row || e.ctrlKey || e.altKey || e.metaKey) return; // buttons inside keep their native keys
  const rows = rowEls(), i = rows.indexOf(row);
  const id = row.dataset.id, file = row.dataset.file, done = row.classList.contains('done');
  const k = e.key;
  if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Home' || k === 'End') {
    e.preventDefault();
    focusRow(k === 'Home' ? rows[0] : k === 'End' ? rows[rows.length - 1] : rows[Math.max(0, Math.min(rows.length - 1, i + (k === 'ArrowDown' ? 1 : -1)))]);
    return;
  }
  if (k === 'Delete') { e.preventDefault(); focusIndex = i; window.SFX.play('delete'); await window.api.deleteTask(id, file); await refresh(); return; }
  if (done) { if (k === 'r' || k === 'Enter') { e.preventDefault(); window.SFX.play('add'); await window.api.uncomplete(id, file); await refresh(); } return; }
  if (k === 'Enter') { e.preventDefault(); window.Panels.edit(file, id); return; }
  if (k === ' ' || k === 'x') { e.preventDefault(); focusIndex = i; const chk = row.querySelector('.chk'); if (!chk.classList.contains('checked')) completeWithInk(chk); return; }
  if (k === '*' || k === 's') { e.preventDefault(); await toggleNow(id, file, row); return; }
  if (['0', '1', '2', '3'].includes(k)) { e.preventDefault(); await setPriority(file, id, ['', '!', '!!', '!!!'][+k] || null); }
});
// priority from a key (0–3) or a click on the mark: a one-off session makes it undoable like every write (it wasn't before)
const PRIO_NEXT = { '': '!', '!': '!!', '!!': '!!!', '!!!': '' };
async function setPriority(file, id, priority) {
  const res = await window.api.updateTask(file, id, { priority, session: 'wprio' + Date.now() });
  if (res && res.id) renameId(id, res.id); // id changes with priority — keep its place and focus
  window.SFX.play('tick');
  await refresh();
}
function toggleRow(id) { // a click pins a row open / folded
  window.SFX.play('tick');
  setOpen(ck(id), !openRows.has(ck(id)));
  rowInPlace(id);
}
// fold / unfold IN PLACE: the row element stays (focus, hover and the Edit tab stay with it)
function rowInPlace(id) {
  const t = taskRows().find(x => x.id === id);
  const fold = [...$('task-list').children].find(el => el.dataset.key === currentTab + ':' + id);
  const row = fold && fold.querySelector('.wrow');
  if (!t || !row) { renderList(); return; }
  const html = rowHtml(t), tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  const fresh = tpl.content.querySelector('.wrow');
  const keep = ['dwelt', 'fresh'].filter(c => row.classList.contains(c));
  row.className = fresh.className; row.classList.add(...keep);
  row.setAttribute('aria-expanded', fresh.getAttribute('aria-expanded'));
  row.querySelector('.wrow-main').replaceWith(fresh.querySelector('.wrow-main'));
  // E3: the stacked edges (the row's next sibling, under the card) follow the fold
  const wedge = tpl.content.querySelector('.wedge'), nx = row.nextElementSibling, had = nx && nx.classList.contains('wedge') ? nx : null;
  if (wedge) had ? had.replaceWith(wedge) : row.after(wedge);
  else if (had) had.remove();
  fold._html = html; // the next refresh sees this row as already current
  foldAllLabel(taskRows().filter(x => matches(x, $('search').value.trim().toLowerCase())));
  editTabEl().place();
}
async function toggleNow(id, file, row) { // the ☆ tab and the * / s keys: the row stays where it is (the order is frozen)
  window.SFX.play(row && row.classList.contains('is-now') ? 'starOff' : 'starOn');
  await window.api.toggleActive(id, file);
  await refresh();
}
// the 📎 mark (owner 2026-10-09): the same folded list as the island; a second click closes it. The task's images and
// its subtasks' images list there too (E2b) — the clip shows whenever attachments OR images exist.
let attPop = null, imgPop = null;
// + Sub on a 📌 item (owner 2026-11-29, T3): the note's other open tasks in a small menu under the button; a pick adds
// the item there (a phase brings its steps) and opens that task so you see it landed
let rMenu = null;
function routineMenuClose() { if (rMenu) { rMenu.remove(); rMenu = null; } }
function routineInto(btn, file, itemId) {
  const was = rMenu && rMenu._btn === btn;
  routineMenuClose();
  if (was) return;
  const sheet = document.querySelector('.list-sheet'), item = pinItems().find(t => t.id === itemId);
  const targets = taskRows().filter(t => !t.shadow);
  const m = document.createElement('div');
  m.className = 'menu rsub-menu'; m.setAttribute('role', 'menu'); m._btn = btn; rMenu = m;
  m.innerHTML = `<div class="rsub-h">${esc(T('pin.addSubTo', { t: plain(item ? item.title : '') }))}</div>` + (targets.length
    ? targets.map(t => `<button role="menuitem" type="button" data-rto="${esc(t.id)}">${window.UI.taskIcon(t.icon)}${inline(t.title)}</button>`).join('')
    : `<div class="rsub-none">${esc(T('pin.noTargets'))}</div>`);
  sheet.appendChild(m);
  const h = sheet.getBoundingClientRect(), b = btn.getBoundingClientRect(), rtl = getComputedStyle(sheet).direction === 'rtl';
  m.style.top = (b.bottom - h.top + sheet.scrollTop + 4) + 'px';
  if (rtl) m.style.left = Math.max(8, b.left - h.left) + 'px'; else m.style.right = Math.max(8, h.right - b.right) + 'px';
  m.addEventListener('click', async e => {
    const to = e.target.closest('[data-rto]');
    if (!to) return;
    routineMenuClose();
    window.SFX.play('add');
    const r = await window.api.routineAdd(file, itemId, to.dataset.rto);
    if (r && r.ok) setOpen(to.dataset.rto, true);
    await refresh();
    flashRow(to.dataset.rto);
  });
  const first = m.querySelector('[data-rto]'); if (first) first.focus({ preventScroll: true });
  m.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); routineMenuClose(); btn.focus({ preventScroll: true }); return; }
    const items = [...m.querySelectorAll('[data-rto]')], i = items.indexOf(document.activeElement);
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  });
}
document.addEventListener('pointerdown', e => { if (rMenu && !rMenu.contains(e.target) && !e.target.closest('[data-rsub]')) routineMenuClose(); }, true);
// a task that just got something from the 📌: scrolled into view and lit for a moment (the View tab's light, R3)
function flashRow(id) {
  const r = [...document.querySelectorAll('#task-list .wrow[data-id]')].find(x => x.dataset.id === id);
  if (!r) return;
  r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  r.classList.remove('viewed'); void r.offsetWidth; r.classList.add('viewed');
  setTimeout(() => r.classList.remove('viewed'), 1900);
}
async function onListAction(e) {
  const clip = e.target.closest('[data-attclip]');
  if (clip) {
    const was = attPop && attPop.clip === clip;
    if (attPop) attPop.close();
    if (was) return;
    const t = [...taskRows(), ...pinItems()].find(x => x.id === clip.dataset.attclip && x.file === clip.dataset.file); // + the 📌 items (not rows)
    if (!t || (!(t.att || []).length && !window.UI.imgCount(t))) return;
    window.SFX.play('tick');
    const pop = window.UI.attPeek(document.querySelector('.list-sheet'), clip, t, { open: i => window.api.attOpen(t.file, t.id, i), copy: async s => { await window.api.copyText(s); window.SFX.play('tick'); }, openImg: n => window.api.imgOpen(n), onClose: () => { if (attPop === pop) attPop = null; } });
    pop.clip = clip; attPop = pop;
    return;
  }
  const sg = e.target.closest('[data-simg]'); // a subtask's image chip (E2b): its images drop under it — never a tick, an editor or a fold
  if (sg) {
    e.stopPropagation();
    const was = imgPop && imgPop.anchor === sg;
    if (imgPop) imgPop.close();
    if (was) return;
    const row = sg.closest('.wrow');
    const t = row && taskRows().find(x => x.id === row.dataset.id && x.file === row.dataset.file);
    if (!t) return;
    // open rows carry data-sub; done rows (view only) carry their index in the note's order (data-si) — folded phases
    // hide steps, so counting rendered rows no longer finds them (E3)
    const srow = sg.closest('[data-sub]'), siRow = srow ? null : sg.closest('[data-si]');
    const s = srow ? t.subs.find(x => x.t === srow.dataset.sub) : siRow ? t.subs[+siRow.dataset.si] : t.subs[[...row.querySelectorAll('.wsubrow')].indexOf(sg.closest('.wsubrow'))];
    if (!s || !s.im || !s.im.length) return;
    window.SFX.play('tick');
    const pop = window.UI.imgPeek(document.querySelector('.list-sheet'), sg, s.im.map((n, k) => ({ name: n, label: T('img.n', { n: k + 1 }) })), { open: n => window.api.imgOpen(n), onClose: () => { if (imgPop === pop) imgPop = null; } });
    pop.anchor = sg; imgPop = pop;
    return;
  }
  const chk = e.target.closest('[data-chk]');
  if (chk) { if (!chk.classList.contains('checked')) completeWithInk(chk); return; }
  const pr = e.target.closest('[data-prio]'); // the clickable priority mark (owner 2026-10-01): ! → !! → !!! → none
  if (pr) { const row = pr.closest('.wrow'); await setPriority(row.dataset.file, row.dataset.id, PRIO_NEXT[pr.dataset.prio] || null); return; }
  const exp = e.target.closest('[data-exp]');
  if (exp) { toggleRow(exp.dataset.exp); return; }
  const pit = e.target.closest('[data-pitem]'); // the 📌 block (T3-R)
  if (pit) {
    const file = pit.dataset.file, id = pit.dataset.pitem;
    if (e.target.closest('[data-radd]')) { // → a real task in this note; the item stays pinned
      window.SFX.play('add');
      const r = await window.api.routineAdd(file, id, null);
      await refresh();
      if (r && r.ok && r.id) flashRow(r.id);
      return;
    }
    if (e.target.closest('[data-rsub]')) { routineInto(e.target.closest('[data-rsub]'), file, id); return; } // → into another task
    if (e.target.closest('[data-redit]')) { window.Panels.edit(file, id); return; } // its editor (owner 2026-11-29: a visible Edit)
    if (e.target.closest('[data-rtick]')) { window.SFX.play(pit.classList.contains('done') ? 'starOff' : 'tick'); await window.api.routineTick(file, id); await refresh(); return; }
    window.Panels.edit(file, id); // the item itself: its editor (rename, steps, priority, Unpin)
    return;
  }
  const fo = e.target.closest('[data-fromopen]'); // ↳ from: parent (owner 2026-12-16) → the parent's editor
  if (fo) { window.SFX.play('tick'); window.Panels.edit(fo.dataset.file, fo.dataset.fromopen); return; }
  // subtask: its [ ] bracket ticks; the text opens the task's editor (owner 2026-09-28: the window is for editing)
  const sub = e.target.closest('[data-sub]');
  if (sub) {
    const up = e.target.closest('[data-subup]'); // ↥ make it its own task: it lands under its parent, the editor opens it
    if (up) { window.SFX.play('tick'); const r = await window.api.promoteSubtask(sub.dataset.file, sub.dataset.parent, sub.dataset.sub); await refresh(); if (r && r.ok) window.Panels.edit(r.file, r.id); return; }
    const pt = e.target.closest('[data-ptr]'); // 🔗 a pointer: open the task it became
    if (pt) { const to = snap && snap.sections.flatMap(x => x.items).find(x => x.uid === pt.dataset.ptr && !x.shadow); if (to) { window.SFX.play('tick'); window.Panels.edit(to.file, to.id); } return; }
    const sc = e.target.closest('[data-subcopy]'); // the subtask Copy button (pick D2): copy, don't open the editor
    if (sc) { window.UI.subCopyClick(sc, async t => { await window.api.copyText(t); window.SFX.play('tick'); }); return; }
    if (e.target.closest('[data-subtick]')) { // a one-off session = its own Undo; the row glides to its new place (R8)
      window.SFX.play('tick');
      await window.UI.glideTick($('task-list'), sub, async () => { await window.api.toggleSubtask(sub.dataset.file, sub.dataset.parent, sub.dataset.sub, 'win' + Date.now()); await refresh(); }, { sel: '.wsubrow[data-sub]' });
    }
    else if (sub.hasAttribute('data-phase')) { // E3: a phase row folds / unfolds its steps (a phase with none edits, as before)
      window.SFX.play('tick');
      setOpen(sub.dataset.phkey, !openRows.has(sub.dataset.phkey));
      rowInPlace(sub.dataset.parent);
    }
    else window.Panels.edit(sub.dataset.file, sub.dataset.parent);
    return;
  }
  const del = e.target.closest('[data-del]');
  if (del) { window.SFX.play('delete'); await window.api.deleteTask(del.dataset.del, del.dataset.file); await refresh(); return; }
  const res = e.target.closest('[data-restore]');
  if (res) { window.SFX.play('add'); await window.api.uncomplete(res.dataset.restore, res.dataset.file); await refresh(); return; }
  const dph = e.target.closest('[data-phkey]'); // E3: a DONE phase row (no data-sub there) folds its steps — view only
  if (dph) { window.SFX.play('tick'); setOpen(dph.dataset.phkey, !openRows.has(dph.dataset.phkey)); rowInPlace(dph.closest('.wrow').dataset.id); return; }
  // row click = open / fold its notes + subtasks (the ⌄ button is gone); a row with nothing to open goes to the editor
  const row = e.target.closest('.wrow');
  if (row && row.classList.contains('done')) { if (row.classList.contains('has-detail')) toggleRow(row.dataset.id); return; } // view only: a click just folds
  if (!row) return;
  if (editTabEl().justHid()) return; // a click meant for a tab that just hid (H6)
  if (e.target.closest('.tt')) { window.Panels.edit(row.dataset.file, row.dataset.id); return; } // E3: the title is the edit route
  if (row.classList.contains('has-detail')) { toggleRow(row.dataset.id); return; }
  window.Panels.edit(row.dataset.file, row.dataset.id);
}

$('btn-share').addEventListener('click', () => { window.SFX.play('tick'); window.Panels.share(); });
$('btn-open-note').addEventListener('click', () => { const f = currentTab === 'done' ? doneNote() : currentTab; if (f === 'work' || f === 'personal') window.api.openNote(f); });
$('btn-update').addEventListener('click', () => window.api.openUpdate());
$('btn-rerun-setup').addEventListener('click', () => { window.SFX.play('tick'); window.api.openOnboard(); }); // the wizard merges over current settings — cancel changes nothing
$('btn-reset-settings').addEventListener('click', async () => { // settings only: note files are never created, deleted, or modified
  window.SFX.play('delete');
  await window.api.resetSettings();
  await loadSettings(); // the form shows the defaults immediately; the undo bubble is the safety net
});
$('btn-export-settings').addEventListener('click', async () => {
  window.SFX.play('tick');
  const r = await window.api.exportSettings();
  if (r.ok) statusFlash(T('set.backup.saved', { name: r.name })); else if (!r.canceled) statusFlash(T('set.backup.fail'), 'bad');
});
$('btn-import-settings').addEventListener('click', async () => { // undoable like Reset — no native confirm
  window.SFX.play('tick');
  const r = await window.api.importSettings();
  if (r.canceled) return;
  if (!r.ok) return notice(T(r.reason === 'empty' ? 'set.backup.empty' : 'set.backup.notOurs'), 'bad');
  await loadSettings();
  if (Object.keys(r.errors || {}).length) notice(T('set.backup.partial'), 'bad');
});
$('err-strip').addEventListener('click', e => {
  if (e.target.closest('[data-retry]')) refresh();
  if (e.target.closest('[data-open-settings]')) $('tab-settings').click();
});
$('done-seg').addEventListener('click', e => { const b = e.target.closest('[data-df]'); if (!b || b.dataset.df === doneNote()) return; window.SFX.play('tick'); restClear(); doneFilter = b.dataset.df; renderList(); });
$('btn-clear-done').addEventListener('click', async () => { // undoable — no native confirm
  window.SFX.play('delete');
  const n = await window.api.clearDoneAll();
  if (!n) notice('Nothing to clear.');
  await refresh();
});

// drag & drop reorder — hold a row, drop it on another (inserts before the target).
// A dragged SUBTASK (owner 2026-10-09) drops INTO another task instead (folded or open): it moves there, one Undo.
// Among its OWN task's subtask rows it reorders (R5, owner 2026-10-30): the place it is let go decides its level
// (UI.subDropPlan) — between a phase's steps = a step there, between first-level rows = first level.
// POINTER drag, not the browser's (R1, 2026-10-30): on the owner's PC a native HTML5 drag that started anywhere but the
// [ ] was cancelled by the Windows drag loop ~20 ms in (never in a sandbox on the same PC). UI.pointerDrag never enters
// that loop: press, move 5 px, and a lifted copy of the row (.drag-ghost) follows the pointer. Rows are draggable="false".
let dragId = null, dragSub = null, lastOver = null, subMark = null;
const subTarget = over => (over && !over.classList.contains('done') && over.dataset.id !== dragSub.parent ? over : null);
// a subtask dropped on a PHASE row of ANOTHER task (owner 2026-10-29) goes under that phase; its own task's phases are
// part of the reorder plan
const phaseTarget = el => {
  const ph = el && el.closest('.wsubrow.ph[data-sub]');
  if (!ph || !dragSub || dragSub.ph) return null;
  return ph.dataset.parent === dragSub.parent && ph.dataset.file === dragSub.file ? null : ph;
};
// the dragged subtask over a row of its OWN task: where it would land
const ownPlan = el => {
  const sr = dragSub && el && el.closest('#task-list .wsubrow[data-sub]');
  if (!sr || sr.dataset.parent !== dragSub.parent || sr.dataset.file !== dragSub.file) return null;
  const rows = [...document.querySelectorAll('#task-list .wsubrow[data-sub]')].filter(r => r.dataset.parent === dragSub.parent && r.dataset.file === dragSub.file);
  return { sr, rows };
};
// a TASK dragged over another task (owner 2026-10-29, Item 2 pick A): the top ~35 % of the row = reorder above it (the
// line, as before); the rest = INTO it — it becomes a subtask there, after a quick confirm. Not into a linked row (shadow).
// An OPEN row measures on its title line only (owner 2026-11-28, T6 pick B): 35 % of the whole tall row covered the
// title, so aiming at an expanded task never gave INTO. Over its subtasks = no place (null → the drop does nothing).
const taskZone = (row, y) => {
  if (!row) return null;
  const r = row.getBoundingClientRect(), tl = row.classList.contains('open') && row.querySelector('.wtitle');
  const bottom = tl ? tl.getBoundingClientRect().bottom + 6 : r.bottom;
  if (y > bottom) return null;
  return row.hasAttribute('data-shadow') || y - r.top < (bottom - r.top) * 0.35 ? 'drop-above' : 'drop-into';
};
// a task let go in the small gap between rows lands above the next row down, not at the list's end
const rowNear = (el, y) => (el && el.closest('#task-list .wrow')) || (el && el.closest('#task-list') ? [...document.querySelectorAll('#task-list .wrow[data-id]')].find(r => r.getBoundingClientRect().bottom > y) || null : null);
function dragOver(el, y) { // el = what is under the pointer (the ghost never is: pointer-events none)
  const own = ownPlan(el), plan = own && window.UI.subDropPlan(own.rows, own.sr, y, dragSub);
  subMark = window.UI.paintSubMark(subMark, plan && plan.mark);
  const over = dragSub ? (own ? null : el && el.closest('#task-list .wrow')) : rowNear(el, y);
  let target = dragSub ? (own ? null : phaseTarget(el) || subTarget(over)) : over && over.dataset.id !== dragId ? over : null;
  const zone = dragSub ? 'drop-into' : taskZone(target, y);
  if (!zone) target = null; // over an open task's subtasks: no line, no light (T6)
  if (target === lastOver && (!target || target.classList.contains(zone))) return; // moves fire constantly — touch the DOM only on a change
  if (lastOver) { lastOver.classList.remove('drop-above', 'drop-into'); delete lastOver.dataset.intoLabel; }
  if (target) { target.classList.add(zone); if (!dragSub && zone === 'drop-into') target.dataset.intoLabel = T('dr.label'); }
  lastOver = target;
}
async function dragDrop(el, y) {
  if (dragSub) {
    const s = dragSub, own = ownPlan(el);
    if (own) {
      const plan = window.UI.subDropPlan(own.rows, own.sr, y, s);
      dragSub = null;
      if (!plan) return;
      const ok = await window.api.subtaskReorder(s.file, s.parent, s.title, plan.before, plan.under, 'win' + Date.now());
      if (ok && ok.changed) window.SFX.play('tick');
      await refresh();
      return;
    }
    const ph = phaseTarget(el), to = subTarget(el && el.closest('#task-list .wrow'));
    dragSub = null;
    if (ph) {
      window.SFX.play('tick');
      await window.api.moveSubtask(s.file, s.parent, s.title, ph.dataset.file, ph.dataset.parent, ph.dataset.sub);
      await refresh();
      return;
    }
    if (!to) return;
    window.SFX.play('tick');
    const r = await window.api.moveSubtask(s.file, s.parent, s.title, to.dataset.file, to.dataset.id);
    if (r && r.ok) setOpen(to.dataset.id, true); // open where it landed, so you see it there
    await refresh();
    return;
  }
  const over = rowNear(el, y), inList = el && el.closest('#task-list');
  if (!dragId || !inList) { dragId = null; return; } // dropped outside the list: nothing moves
  if (over && over.hasAttribute('data-shadow')) { dragId = null; return; } // a linked task from the other note: not a place in this one
  const zone = over && over.dataset.id !== dragId ? taskZone(over, y) : 'self';
  if (!zone) { dragId = null; return; } // let go over an open task's subtasks: nothing moves (T6)
  if (zone === 'drop-into') { const id = dragId; dragId = null; confirmInto(id, over); return; }
  if (over && over.dataset.id === dragId) { dragId = null; return; } // back on itself
  const beforeId = over ? over.dataset.id : null; // the list's empty end = move to end
  window.SFX.play('tick');
  const ids = order[currentTab]; // the open list's order is frozen (ORDER STAYS PUT) — move the row in it too, or it snaps back (R1)
  if (ids) { const k = ids.indexOf(dragId); if (k !== -1) { ids.splice(k, 1); const b = beforeId ? ids.indexOf(beforeId) : -1; ids.splice(b === -1 ? ids.length : b, 0, dragId); } }
  const id = dragId; dragId = null;
  await window.api.reorderTask(currentTab, id, beforeId);
  await refresh();
}
function dragClean() {
  dragId = null; dragSub = null;
  subMark = window.UI.paintSubMark(subMark, null);
  document.querySelectorAll('#task-list .wrow.drop-above, #task-list .wrow.drop-into, #task-list .wsubrow.drop-into').forEach(r => { if (intoAsk && r === intoAsk.row) return; r.classList.remove('drop-above', 'drop-into'); delete r.dataset.intoLabel; }); // the row asked about keeps its light
  lastOver = null;
}
window.UI.pointerDrag($('task-list'), {
  skip: '.wexp a',
  start(el) { // same start rules as the old dragstart
    const sub = el.closest('.wsubrow[data-sub]'), row = el.closest('.wrow');
    if (sub) dragSub = { file: sub.dataset.file, parent: sub.dataset.parent, title: sub.dataset.sub, ph: sub.classList.contains('ph') };
    else if (row && !row.classList.contains('done') && !row.hasAttribute('data-shadow')) dragId = row.dataset.id;
    else return null;
    restClear(); // the Edit/Delete tabs step aside while a row is carried
    return sub || row;
  },
  ghostCls: src => (src.classList.contains('wsubrow') ? 'sub' : ''),
  over: (el, x, y) => dragOver(el, y),
  drop: (el, x, y) => dragDrop(el, y),
  clean: dragClean
});

// the quick confirm (owner 2026-10-29, demo design-demos/drag-confirm.html): a small card under the target row — never a
// window. Two lines say what moves; an amber line says what a subtask can't keep. Enter = Make subtask (it has the
// focus), Esc or a click anywhere else = Cancel. Then the usual Undo bubble.
let intoAsk = null;
function confirmInto(id, row) {
  closeInto(false);
  const all = (snap && snap.sections || []).flatMap(s => s.items), t = all.find(x => x.id === id), to = all.find(x => x.id === row.dataset.id);
  if (!t || !to) return;
  const n = (t.subs || []).length;
  const lost = [t.dueText ? T('dr.due', { d: t.dueText }) : null, t.active ? T('dr.now') : null, t.linked ? T('dr.link') : null].filter(Boolean);
  const card = document.createElement('div');
  card.className = 'into-ask'; card.setAttribute('role', 'alertdialog'); card.setAttribute('aria-labelledby', 'into-q');
  card.innerHTML = `<div class="iq" id="into-q">${T('dr.q', { a: '<b>' + inline(t.title) + '</b>', b: '<b>' + inline(to.title) + '</b>' })}</div>
    <div class="iw">${esc(n ? T('dr.whatN', { n }) : T('dr.what'))}</div>${lost.length ? `<div class="il">${esc(T('dr.drops', { x: lost.join(' · ') }))}</div>` : ''}
    <div class="ib"><span class="ik">Enter · Esc</span><button class="btn-soft sm" type="button" data-into="no">${esc(T('dr.no'))}</button><button class="btn-accent sm" type="button" data-into="yes">${esc(T('dr.yes'))}</button></div>`;
  document.body.appendChild(card);
  row.classList.add('drop-into');
  const rr = row.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight;
  const below = rr.bottom + 6 + h <= innerHeight - 8;
  card.style.top = (below ? rr.bottom + 6 : Math.max(8, rr.top - 6 - h)) + 'px';
  card.style.left = Math.max(8, Math.min(innerWidth - w - 8, rr.left + rr.width / 2 - w / 2)) + 'px';
  intoAsk = { id, to: row.dataset.id, row, card };
  card.addEventListener('click', e => { const b = e.target.closest('[data-into]'); if (b) closeInto(b.dataset.into === 'yes'); });
  card.querySelector('[data-into="yes"]').focus({ preventScroll: true });
}
async function closeInto(ok) {
  if (!intoAsk) return;
  const a = intoAsk; intoAsk = null;
  a.card.remove(); a.row.classList.remove('drop-into');
  if (!ok) return;
  window.SFX.play('tick');
  const r = await window.api.taskInto(currentTab, a.id, a.to);
  if (r && r.ok && r.id) setOpen(r.id, true); // open where it landed, so you see it there
  await refresh();
}
document.addEventListener('keydown', e => {
  if (!intoAsk) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeInto(false); }
  else if (e.key === 'Enter') { e.preventDefault(); closeInto(true); }
}, true);
document.addEventListener('pointerdown', e => { if (intoAsk && !intoAsk.card.contains(e.target)) closeInto(false); }, true);

// ---- composer: type the task like you'd write it in the note; chips are the click route; preview shows the exact line ----
const composer = { prio: undefined, due: undefined, result: null, seq: 0 }; // undefined = no chip chosen (typed tokens win)
const prioCtl = window.UI.prioChips($('new-prio'), { onPick: p => { composer.prio = p; updatePreview(); } });
const dueCtl = window.UI.dueControl($('new-due'), { onPick: d => { composer.due = d; updatePreview(); } });
let pvT = null;
async function updatePreview() {
  clearTimeout(pvT);
  const my = ++composer.seq;
  const r = await window.api.composeTask({ text: $('new-title').value, priority: composer.prio, due: composer.due });
  if (my !== composer.seq) return r; // a newer keystroke already asked
  composer.result = r;
  prioCtl.set(r.priority); dueCtl.set(r.due ? { ...r.due, time: r.time } : null); // chips mirror the final truth: typed token unless a chip was clicked
  return r;
}
function resetComposer() {
  $('new-title').value = ''; autoGrow($('new-title'));
  composer.prio = undefined; composer.due = undefined; composer.result = null;
  prioCtl.set(null); dueCtl.set(null);
}
let hintT = null;
function composerHint(msg) {
  $('new-hint').textContent = msg;
  clearTimeout(hintT);
  if (msg) hintT = setTimeout(() => { $('new-hint').textContent = ''; }, 3000);
}

function onSearch() { $('search-clear').hidden = !$('search').value; renderList(); }
$('search').addEventListener('input', onSearch);
$('search').addEventListener('keydown', e => { if (e.key === 'Escape' && $('search').value) { e.stopPropagation(); $('search').value = ''; onSearch(); } });
$('search-clear').addEventListener('click', () => { $('search').value = ''; onSearch(); $('search').focus(); });
document.addEventListener('keydown', e => {
  if (window.UI.undoKey(e, $('undo-toast'))) return; // Ctrl+Z = the bubble's Undo (a text field keeps its own)
  if (e.key === 'Escape' && !$('keys-pop').hidden) { toggleKeys(false); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && !$('view-settings').hidden) {
    e.preventDefault(); $('set-q').focus(); $('set-q').select(); return; // Q2: Ctrl+F finds settings; the tasks view keeps its own
  }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target.closest('input, textarea, select, [contenteditable], .recorder')) return;
  if (e.key === '?') { e.preventDefault(); toggleKeys(); return; }
  if ($('view-tasks').hidden) return;
  if (e.key === '/') { e.preventDefault(); $('search').focus(); }
  else if (e.key === 'n' && !$('composer').hidden) { e.preventDefault(); $('new-title').focus(); }
});
function toggleKeys(force) {
  const open = force === undefined ? $('keys-pop').hidden : force;
  $('keys-pop').hidden = !open;
  $('st-keys').setAttribute('aria-expanded', open);
}
$('st-keys').addEventListener('click', () => toggleKeys());
document.addEventListener('click', e => { if (!$('keys-pop').hidden && !e.target.closest('#keys-pop, #st-keys')) toggleKeys(false); });
const MAX_LINES = 6; // the composer grows with each line up to 6, then scrolls inside
function autoGrow(ta) {
  const cs = getComputedStyle(ta), max = parseFloat(cs.lineHeight) * MAX_LINES + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
}
$('new-title').addEventListener('input', () => {
  autoGrow($('new-title'));
  $('new-title').classList.remove('invalid'); composerHint('');
  clearTimeout(pvT); pvT = setTimeout(updatePreview, 80);
});
window.UI.fmtBar($('new-title')); // select text → B · I · S · U, or Ctrl+B / I / U / Shift+X (owner 2026-09-29)
// ---- blank-line blocks (owner 2026-11-15, P1–P4): composer text with blank-line-separated parts can become a task +
// its subtasks after a small confirm — NEVER several tasks. Setting: Advanced "splitBlocks" (P5). ----
const splitOn = () => ((snap && snap.settings) || {}).splitBlocks !== false;
function splitBadge(text) { // the ✂ +N hint on Add, 400 ms after the last keystroke
  const btn = $('btn-add'), old = btn.querySelector('.split-badge');
  if (old) old.remove();
  if (text) { const b = document.createElement('span'); b.className = 'split-badge'; b.textContent = text; btn.appendChild(b); }
}
let splitT = null;
$('new-title').addEventListener('input', () => {
  const f = $('new-title');
  if (!f.value.trim() && f.dataset.oneItem) delete f.dataset.oneItem; // the "as one" mark leaves with the text
  clearTimeout(splitT);
  splitT = setTimeout(() => splitBadge(splitOn() && !f.dataset.oneItem && window.Blocks.count(f.value) >= 2 ? '✂ +' + (window.Blocks.count(f.value) - 1) : null), 400);
});
$('new-title').addEventListener('paste', e => {
  if (!splitOn() || [...((e.clipboardData && e.clipboardData.items) || [])].some(i => i.kind === 'file' && /^image\//.test(i.type))) return; // image pastes are not ours
  const f = $('new-title'), text = e.clipboardData.getData('text/plain');
  if (window.Blocks.count(f.value.slice(0, f.selectionStart) + text + f.value.slice(f.selectionEnd)) < 2) return; // one part: the native paste (and its Ctrl+Z)
  e.preventDefault();
  f.setRangeText(text, f.selectionStart, f.selectionEnd, 'end');
  f.dispatchEvent(new Event('input', { bubbles: true })); // grow / preview / the ✂ hint follow
  if (window.Blocks.count(f.value) >= 2) askComposer('paste');
});
function askComposer(mode) {
  const f = $('new-title'), n = window.Blocks.count(f.value) - 1;
  const { taskText, subs } = window.Blocks.taskAndSubs(f.value);
  window.UI.splitAsk(f, {
    q: T('sp.q.task', { n }), yes: T('sp.yes.task', { n }), no: T(mode === 'paste' ? 'sp.no.paste' : 'sp.no.add'),
    preview: [taskText.split('\n')[0].trim(), ...subs.map(s => s.title)],
    onYes: () => splitComposer(),
    onNo: () => { f.dataset.oneItem = '1'; f.focus({ preventScroll: true }); } // "as one": the text stays, the next Add never asks
  });
}
async function splitComposer() { // the first block = the task (chips apply to it), every later block = one subtask
  const f = $('new-title'), { taskText, subs } = window.Blocks.taskAndSubs(f.value);
  const r = await window.api.composeTask({ text: taskText, priority: composer.prio, due: composer.due });
  if (!r || !r.ok) { // the same invalid hint the Add handler shows
    f.classList.add('invalid');
    composerHint(T('win.hint.title'));
    window.Motion.nudge(f);
    f.focus();
    return;
  }
  let res = null;
  try { res = await window.api.addTask(currentTab, { title: r.title, priority: r.priority, desc: r.desc, dueText: r.dueText, active: r.active, subs }); } catch (err) {}
  if (!res || !res.ok) { composerHint(T('win.hint.addFail')); return; }
  afterComposerAdd(res);
}
async function afterComposerAdd(res) { // the success tail Add and the block split share
  window.SFX.play('add');
  freshFrom = visibleIds();
  delete $('new-title').dataset.oneItem; splitBadge(null);
  resetComposer();
  await refresh();
  // the new task opens in the editor at once, cursor in "add subtask" — keep breaking it down (owner 2026-10-01)
  if (res.id) window.Panels.edit(currentTab, res.id, { focus: 'sub' }); else $('new-title').focus();
}
$('new-title').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('btn-add').click(); } // Enter adds, Shift+Enter newlines
});
$('btn-add').addEventListener('click', async () => {
  if (splitOn() && !$('new-title').dataset.oneItem && window.Blocks.count($('new-title').value) >= 2) { askComposer('add'); return; } // P4b: re-checks the text itself
  const r = await updatePreview();
  if (!r || !r.ok) { // M9 — say why instead of silently doing nothing
    $('new-title').classList.add('invalid');
    composerHint(T('win.hint.title'));
    window.Motion.nudge($('new-title'));
    $('new-title').focus();
    return;
  }
  let res = null;
  try { res = await window.api.addTask(currentTab, { title: r.title, priority: r.priority, desc: r.desc, dueText: r.dueText, active: r.active }); } catch (err) {}
  if (!res || !res.ok) { composerHint(T('win.hint.addFail')); return; }
  afterComposerAdd(res);
});

// ---- tabs ----
// Shared axis (owner 2026-11-28, T7, demo design-demos/tab-switch.html; was a paper-only rotateY "page turn" where the text
// squeezed while the paper stood still): the old list steps 12 px out toward the tab you left, the new one steps in from
// the tab you picked. Every theme; mirrored in RTL; none under reduced motion. Only a tab CLICK animates (moved = true) —
// View / Move / startup render at once, so a caller that touches the rows right after showTab still finds them.
const TAB_ORDER = ['work', 'personal', 'done'];
let tabSwap = 0;
function showTab(tab, moved) {
  const prev = currentTab, wasList = !$('view-tasks').hidden;
  if (tab === 'work' || tab === 'personal') { lastNoteTab = tab; doneFilter = null; } // Done opens on the note you came from
  currentTab = tab;
  localStorage.setItem('ti-tab', tab); // remember where you left off
  document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
  $('tab-' + tab).classList.add('active');
  moveTabCursor(true);
  $('view-tasks').hidden = false; $('view-settings').hidden = true;
  const l = $('task-list'), a = TAB_ORDER.indexOf(prev), b = TAB_ORDER.indexOf(tab), my = ++tabSwap;
  l.getAnimations().forEach(x => x.cancel()); // a fast second click: the running swap stops where it is
  if (!moved || !wasList || a === b || matchMedia('(prefers-reduced-motion: reduce)').matches) { renderList(); return; }
  const d = (b > a ? 1 : -1) * (document.documentElement.dir === 'rtl' ? -1 : 1);
  l.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-12 * d}px)`, opacity: 0 }], { duration: 90, easing: 'cubic-bezier(.55,0,1,.45)', fill: 'forwards' }).finished.then(() => {
    if (my !== tabSwap) return; // another switch took over
    renderList();
    l.getAnimations().forEach(x => x.cancel());
    l.animate([{ transform: `translateX(${12 * d}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)' });
  }, () => {});
}
for (const tab of ['work', 'personal', 'done']) $('tab-' + tab).addEventListener('click', () => showTab(tab, true));
{ // restore last tab (or the one the island asked for)
  const asked = new URLSearchParams(location.search).get('tab');
  const saved = localStorage.getItem('ti-tab');
  if (asked === 'settings') setTimeout(() => $('tab-settings').click(), 0);
  else if (asked === 'about') setTimeout(openAbout, 0);
  else if (/^new-(work|personal)$/.test(asked || '')) setTimeout(() => openNew(asked.slice(4)), 0);
  else if (saved === 'personal' || saved === 'done') showTab(saved);
}
// "new-work" / "new-personal" (island +): open that tab and put the cursor in the composer
function openNew(tag) {
  const b = $('tab-' + tag);
  if (b && !b.hidden) b.click();
  setTimeout(() => { if (!$('composer').hidden) $('new-title').focus(); }, 60);
}
window.api.onShowTab(tab => {
  if (tab === 'settings') $('tab-settings').click();
  else if (tab === 'about') openAbout();
  else if (/^new-(work|personal)$/.test(tab)) openNew(tab.slice(4));
  else if (['work', 'personal', 'done'].includes(tab)) $('tab-' + tab).click();
});

// ---- settings save themselves (owner, v1.11 — no Save button): picks (switches, steps, swatches, segments, selects)
// save at once; typed fields save when committed (Enter / leaving the field), so a half-typed number or path never
// saves. Every error and clamp is shown at its own field; the status line says "Settings saved". ----
let langSel = 'system';
let saveChain = Promise.resolve();
const autoSave = () => { saveChain = saveChain.then(saveSettings, saveSettings); return saveChain; }; // one write at a time, in order
for (const b of document.querySelectorAll('#lang-seg .seg-btn')) b.addEventListener('click', () => {
  langSel = b.dataset.lang;
  document.querySelectorAll('#lang-seg .seg-btn').forEach(x => {
    const on = x === b;
    x.classList.toggle('sel', on);
    x.setAttribute('aria-checked', on);
  });
  autoSave();
});
// Glass (frost) + text sizes: clickable stages that fill like a bar. Arrows move them (RTL-aware).
function stepper(id) {
  const steps = [...document.querySelectorAll('#' + id + ' .step')];
  const api = { value: 0, set(v) {
    api.value = v;
    steps.forEach(b => {
      const n = +b.dataset.glass, on = n === v;
      b.classList.toggle('sel', on); b.classList.toggle('fill', n <= v);
      b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1;
    });
  } };
  steps.forEach(b => b.addEventListener('click', () => { api.set(+b.dataset.glass); autoSave(); }));
  $(id).addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const rtl = document.documentElement.dir === 'rtl' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft');
    const v = Math.max(0, Math.min(steps.length - 1, api.value + (rtl ? -d : d)));
    api.set(v); steps[v].focus(); autoSave();
  });
  return api;
}
const glassStep = stepper('glass-steps');
const labelStep = stepper('label-size-steps'), taskStep = stepper('task-size-steps');
// Theme color: one swatch per accent — a radiogroup (one tab stop, arrows move it, RTL-aware)
const swatches = [...document.querySelectorAll('#accent-sw .swatch')];
let accentSel = 'blue';
function setAccent(a) {
  accentSel = a;
  swatches.forEach(b => { const on = b.dataset.accent === a; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; });
}
swatches.forEach(b => b.addEventListener('click', () => { setAccent(b.dataset.accent); autoSave(); }));
$('accent-sw').addEventListener('keydown', e => {
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const rtl = document.documentElement.dir === 'rtl' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft');
  const i = swatches.findIndex(b => b.dataset.accent === accentSel), n = (i + (rtl ? -d : d) + swatches.length) % swatches.length;
  setAccent(swatches[n].dataset.accent); swatches[n].focus(); autoSave();
});
// Theme: one tile per island theme, a radiogroup like the swatches
const bgTiles = [...document.querySelectorAll('#bg-sw .bgsw')];
let bgSel = 'mist';
function setBg(t) {
  bgSel = t;
  bgTiles.forEach(b => { const on = b.dataset.bg === t; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; });
}
bgTiles.forEach(b => b.addEventListener('click', () => { setBg(b.dataset.bg); autoSave(); }));
$('bg-sw').addEventListener('keydown', e => {
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const rtl = document.documentElement.dir === 'rtl' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft');
  const i = bgTiles.findIndex(b => b.dataset.bg === bgSel), n = (i + (rtl ? -d : d) + bgTiles.length) % bgTiles.length;
  setBg(bgTiles[n].dataset.bg); bgTiles[n].focus(); autoSave();
});
// Appearance: System / Light / Dark for every window (main sets nativeTheme.themeSource on save)
let matSel = 'liquid';
function setMat(v) {
  matSel = v === 'frosted' ? 'frosted' : 'liquid';
  document.querySelectorAll('#mat-seg .seg-btn').forEach(b => { const on = b.dataset.mat === matSel; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); });
}
document.querySelectorAll('#mat-seg .seg-btn').forEach(b => b.addEventListener('click', () => { setMat(b.dataset.mat); autoSave(); }));
let appearSel = 'system';
function setAppear(v) {
  appearSel = v;
  document.querySelectorAll('#appear-seg .seg-btn').forEach(b => { const on = b.dataset.appear === v; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); });
}
document.querySelectorAll('#appear-seg .seg-btn').forEach(b => b.addEventListener('click', () => { setAppear(b.dataset.appear); autoSave(); }));
// ---- theme presets (owner 2026-10-18): a tile = the whole look in one pick (apply-theme writes the patch, ONE Undo).
// The tiles always mirror the settings (THEMES.themeOf, derived); any knob off a theme reads Custom, Back returns to the last one. ----
let lastThemeId = 'mist';
try { lastThemeId = localStorage.getItem('look.lastTheme') || 'mist'; } catch (e) {}
const themeName = t => LANG === 'ar' ? t.ar : t.en;
function renderThemeTiles(selId) {
  $('theme-tiles').innerHTML = window.THEMES.THEMES.map(t =>
    `<button class="ttile${t.id === selId ? ' sel' : ''}" type="button" role="radio" data-theme="${t.id}" title="${esc(themeName(t))}" aria-checked="${t.id === selId}"><span class="tt-pv" data-pv="${t.v.islandTheme}" data-hand="${t.v.paperHand || ''}" data-pattern="${t.v.paperPattern || ''}" aria-hidden="true"><span class="tt-aa">Aa</span><span class="tt-ab">أب</span></span><span class="tt-nm"><span class="tt-dot" data-acc="${t.v.accent}"></span><span>${esc(themeName(t))}</span></span></button>`).join('');
  [...$('theme-tiles').children].forEach((b, i) => b.tabIndex = (selId ? b.dataset.theme === selId : i === 0) ? 0 : -1);
}
function updateThemeRow(s) {
  const cur = window.THEMES.themeOf(s);
  if (cur) { lastThemeId = cur.id; try { localStorage.setItem('look.lastTheme', lastThemeId); } catch (e) {} }
  renderThemeTiles(cur ? cur.id : null);
  $('theme-custom').hidden = !!cur;
  if (!cur) {
    const t = window.THEMES.byId(lastThemeId) || window.THEMES.THEMES[0];
    $('theme-from').textContent = T('set.theme.from', { t: themeName(t) });
    $('theme-back').textContent = T('set.theme.back', { t: themeName(t) });
  }
}
async function applyThemePreset(id) {
  window.SFX.play('tick');
  const r = await window.api.applyTheme(id);
  if (r && r.ok) await loadSettings(); // re-read what main now stores (the form + tiles follow)
}
$('theme-tiles').addEventListener('click', e => { const b = e.target.closest('.ttile'); if (b) applyThemePreset(b.dataset.theme); });
$('theme-back').addEventListener('click', () => applyThemePreset(lastThemeId));
$('theme-tiles').addEventListener('keydown', e => { // a roving radiogroup, like the island-theme tiles
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const tiles = [...$('theme-tiles').children];
  const rtl = document.documentElement.dir === 'rtl' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft');
  const i = tiles.indexOf(document.activeElement), n = (i + (rtl ? -d : d) + tiles.length) % tiles.length;
  tiles[n].focus(); // arrows only move; Enter / Space applies (one theme switch = one Undo, not one per arrow press)
});
// "Customize theme" drawer (owner 2026-10-18): every knob of the look, like the Advanced drawer
function setLookAdvanced(open) {
  $('look-advanced').hidden = !open; $('look-adv-toggle').setAttribute('aria-expanded', String(open));
  const st = $('look-adv-state'); st.dataset.i18n = open ? 'set.adv.hide' : 'set.adv.show'; st.textContent = T(st.dataset.i18n);
  try { localStorage.setItem('ti-look-adv-open', open ? '1' : '0'); } catch (e) {}
}
$('look-adv-toggle').addEventListener('click', () => setLookAdvanced($('look-advanced').hidden));
try { setLookAdvanced(localStorage.getItem('ti-look-adv-open') === '1'); } catch (e) { setLookAdvanced(false); }
// the paper knobs (owner 2026-10-18): segments inside Customize theme; the shade options follow the paper
const paperSel = { ...window.THEMES.DEFAULTS };
const SHADES = {
  kraft: { light: [['light', 'set.shade.light', '#dcc39f'], ['lighter', 'set.shade.lighter', '#d3b68e']], dark: null }, // kraft dark has one shade
  dot: { light: [['warm', 'set.shade.warm', '#f7f5ef'], ['today', 'set.shade.today', '#efeeea']],
    dark: [['slate', 'set.shade.slate', '#2a2d33'], ['today', 'set.shade.today', '#232326']] },
};
const SHADE_KEYS = { kraft: { light: 'kraftShadeLight' }, dot: { light: 'dotShadeLight', dark: 'dotShadeDark' } };
function markSeg(id, val) { document.querySelectorAll('#' + id + ' .seg-btn').forEach(b => { const on = b.dataset.v === val; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); }); }
function renderShadeSegs(s) {
  const paper = window.THEMES.isPaper(s);
  $('paper-rows').hidden = !paper;
  $('glass-row').hidden = paper; // paper is solid: no frost level
  document.querySelector('#mat-seg [data-mat="liquid"]').disabled = paper; // notebook = Frosted only
  $('mat-note').hidden = !paper;
  if (paper) setMat('frosted'); // main forces it; the segment shows it
  for (const which of ['light', 'dark']) {
    const list = paper && SHADES[s.islandTheme] ? SHADES[s.islandTheme][which] : null;
    $('shade-' + which + '-row').hidden = !list;
    if (!list) continue;
    const key = SHADE_KEYS[s.islandTheme][which], cur = paperSel[key];
    $('shade-' + which + '-seg').innerHTML = list.map(([v, k, c]) =>
      `<button class="seg-btn${cur === v ? ' sel' : ''}" type="button" role="radio" data-v="${v}" data-key="${key}" aria-checked="${cur === v}"><span class="shade-dot" style="background:${c}"></span>${T(k)}</button>`).join('');
  }
}
for (const id of ['shade-light-seg', 'shade-dark-seg']) $(id).addEventListener('click', e => {
  const b = e.target.closest('.seg-btn'); if (!b) return;
  paperSel[b.dataset.key] = b.dataset.v; autoSave();
});
for (const [id, key] of [['pattern-seg', 'paperPattern'], ['hand-seg', 'paperHand'], ['hand-ar-seg', 'paperHandAr']])
  document.querySelectorAll('#' + id + ' .seg-btn').forEach(b => b.addEventListener('click', () => { paperSel[key] = b.dataset.v; autoSave(); }));
function syncPaperForm(s) { // the form follows stored settings: knobs (normalized), tiles, and the paper/glass state
  const ns = window.THEMES.normalize(s);
  for (const k of Object.keys(paperSel)) paperSel[k] = ns[k];
  markSeg('pattern-seg', paperSel.paperPattern); markSeg('hand-seg', paperSel.paperHand); markSeg('hand-ar-seg', paperSel.paperHandAr);
  updateThemeRow(s); renderShadeSegs(s);
}
// Advanced settings: collapsed by default; the open/closed choice is remembered per viewer (a convenience only)
function setAdvanced(open) {
  $('set-advanced').hidden = !open; $('adv-toggle').setAttribute('aria-expanded', String(open));
  const st = $('adv-state'); st.dataset.i18n = open ? 'set.adv.hide' : 'set.adv.show'; st.textContent = T(st.dataset.i18n); // the pill says what a click does
  try { localStorage.setItem('ti-adv-open', open ? '1' : '0'); } catch (e) {}
}
$('adv-toggle').addEventListener('click', () => setAdvanced($('set-advanced').hidden));
try { setAdvanced(localStorage.getItem('ti-adv-open') === '1'); } catch (e) { setAdvanced(false); }
// Q2 (owner 2026-11-21): Settings search — filter in place. Haystacks carry English AND Arabic whatever the
// UI language, so "dark" and "داكن" both work. Highlights use the CSS Custom Highlight API (no DOM wrapping —
// applyDoc would destroy it). A hit inside a closed drawer opens it; clearing restores the pre-search state.
const setNorm = s => String(s || '').toLowerCase()
  .replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const setI18nTexts = root => [...root.querySelectorAll('[data-i18n]')].map(el =>
  window.I18N.t('en', el.dataset.i18n) + ' ' + window.I18N.t('ar', el.dataset.i18n) + ' ' + el.textContent).join(' ');
let setHay = null, setSearchOpen = null, setQT = null;
function buildSetHay() { // lazy, once per search session (a language change drops it)
  setHay = new Map();
  for (const row of document.querySelectorAll('#settings-form .srow')) {
    let hay = setI18nTexts(row);
    for (let el = row.previousElementSibling; el; el = el.previousElementSibling) // the nearest heading above
      if (el.matches('h2.md-h, h3.md-h')) { hay += ' ' + setI18nTexts(el); break; }
    const drawer = row.closest('.adv'), tog = drawer ? document.querySelector(`.adv-toggle[aria-controls="${drawer.id}"]`) : null;
    if (tog) hay += ' ' + setI18nTexts(tog); // rows in a drawer also answer to the drawer's own name
    const card = row.closest('.sgroup'), cardH = card && card.querySelector(':scope > h2.md-h');
    if (cardH) hay += ' ' + setI18nTexts(cardH);
    setHay.set(row, setNorm(hay));
  }
}
function setHL(tokens) {
  if (!(window.CSS && CSS.highlights)) return;
  if (!tokens.length) { CSS.highlights.delete('set-hit'); return; }
  const ranges = [], walker = document.createTreeWalker($('settings-form'), NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.parentElement && n.parentElement.closest('.srow') && n.parentElement.matches('label, .lbl') ? 1 : 2 });
  let n;
  while ((n = walker.nextNode())) {
    if (n.parentElement.closest('.srow').classList.contains('set-out') || n.parentElement.closest('.srow').hidden) continue;
    let txt = ''; const map = [];
    for (let i = 0; i < n.data.length; i++) { // per-char normalize, keeping a map back to source offsets
      const norm = setNorm(n.data[i].toLowerCase());
      for (const c of norm) { txt += c; map.push(i); }
    }
    for (const tk of tokens) {
      let at = txt.indexOf(tk);
      while (at !== -1) {
        const r = document.createRange();
        r.setStart(n, map[at]); r.setEnd(n, map[at + tk.length - 1] + 1);
        ranges.push(r);
        at = txt.indexOf(tk, at + tk.length);
      }
    }
  }
  CSS.highlights.set('set-hit', new Highlight(...ranges));
}
function runSetSearch() {
  const tokens = setNorm($('set-q').value).split(/\s+/).filter(Boolean);
  const form = $('settings-form');
  $('set-q-x').hidden = !$('set-q').value;
  if (!tokens.length) { // back to the full form, drawers as they were before the search
    form.querySelectorAll('.set-out').forEach(el => el.classList.remove('set-out'));
    if (setSearchOpen) { setAdvanced(setSearchOpen.adv); setLookAdvanced(setSearchOpen.look); setSearchOpen = null; }
    $('set-q-none').hidden = true;
    setHL([]);
    return;
  }
  if (!setHay) buildSetHay();
  if (!setSearchOpen) setSearchOpen = { adv: !$('set-advanced').hidden, look: !$('look-advanced').hidden };
  const vis = row => !row.classList.contains('set-out') && !row.hidden; // a row the app itself hid ([hidden]) never counts
  for (const [row, hay] of setHay) row.classList.toggle('set-out', !tokens.every(t => hay.includes(t)));
  const holds = [...form.querySelectorAll('.sgroup, .adv, #paper-rows')]; // things that contain rows
  for (const c of holds) c.classList.toggle('set-out', ![...c.querySelectorAll('.srow')].some(vis));
  for (const c of holds) [...c.children].forEach(ch => {
    if (ch.matches('.srow, h2.md-h, h3.md-h') || holds.includes(ch)) return;
    if (ch.matches('.adv-toggle')) { // the toggle stays iff its drawer has a hit (and then opens below)
      const dr = $(ch.getAttribute('aria-controls'));
      ch.classList.toggle('set-out', !dr || dr.classList.contains('set-out'));
      return;
    }
    if ([...ch.querySelectorAll('.srow')].some(vis)) return; // a wrapper that holds a hit stays (Claude review)
    ch.classList.add('set-out'); // notes, path editors, the About block — not matches themselves
  });
  if (!$('set-advanced').classList.contains('set-out')) setAdvanced(true);
  if (!$('look-advanced').classList.contains('set-out')) setLookAdvanced(true);
  for (const c of holds) { // a heading stays iff a visible row follows it before the next heading
    const kids = [...c.children];
    kids.forEach((ch, i) => {
      if (!ch.matches('h2.md-h, h3.md-h')) return;
      let seen = false;
      for (let j = i + 1; j < kids.length && !kids[j].matches('h2.md-h, h3.md-h'); j++)
        if ((kids[j].matches('.srow') ? [kids[j]] : [...kids[j].querySelectorAll('.srow')]).some(vis)) { seen = true; break; } // rows may sit in a wrapper
      ch.classList.toggle('set-out', !seen);
    });
  }
  $('set-q-none').hidden = [...form.querySelectorAll('.srow')].some(vis); // shows only when NOTHING matches (Claude review: was inverted)
  setHL(tokens);
}
$('set-q').addEventListener('input', () => { $('set-q-x').hidden = !$('set-q').value; clearTimeout(setQT); setQT = setTimeout(runSetSearch, 120); });
$('set-q').addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  e.preventDefault(); e.stopPropagation();
  if ($('set-q').value) { $('set-q').value = ''; runSetSearch(); } else $('set-q').blur();
});
$('set-q-x').addEventListener('click', () => { $('set-q').value = ''; runSetSearch(); $('set-q').focus(); });
window.api.onLangChanged(lang => { LANG = lang; window.UI.setLang(LANG); applyDoc(LANG); if (snap && snap.settings) syncPaperForm(snap.settings); refresh(); setHay = null; if ($('set-q').value.trim()) runSetSearch(); }); // rebuild haystacks in the new language, keep the filter
function fstat(id, msg, kind) {
  const el = document.querySelector(`.fstat[data-for="${id}"]`);
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'fstat' + (kind ? ' ' + kind : '');
}
const baseName = p => String(p || '').split(/[\\/]/).pop();
async function loadSettings() {
  const s = (await window.api.getSnapshot()).settings;
  glassStep.set(Number.isInteger(s.glassLevel) ? s.glassLevel : 3);
  labelStep.set(Number.isInteger(s.labelSize) ? s.labelSize : 1); taskStep.set(Number.isInteger(s.taskSize) ? s.taskSize : 1);
  setAccent(window.UI.ACCENTS.includes(s.accent) ? s.accent : 'blue');
  setBg(window.UI.BG_THEMES.includes(s.islandTheme) ? s.islandTheme : 'mist');
  setAppear(s.appearance || 'system');
  setMat(s.material);
  syncPaperForm(s); // theme tiles + paper knobs + the paper/glass drawer state
  $('set-work-rem').checked = s.workRemindersOn !== false; $('set-work-interval').value = s.workIntervalMin;
  $('set-off-rem').checked = s.offRemindersOn !== false; $('set-off-interval').value = s.offIntervalMin;
  $('set-work-interval').disabled = !$('set-work-rem').checked; $('set-off-interval').disabled = !$('set-off-rem').checked;
  $('set-start').value = s.dayStart; $('set-end').value = s.dayEnd;
  $('set-dismiss').value = s.dismissSec; $('set-undo').value = s.undoSec; $('set-hover').value = s.hoverSec;
  setShortcut(s.shortcut);
  $('set-work').value = s.workPath; $('set-personal').value = s.personalPath;
  $('work-name').textContent = baseName(s.workPath); $('work-name').title = s.workPath;
  $('personal-name').textContent = baseName(s.personalPath); $('personal-name').title = s.personalPath;
  $('set-weekend').checked = !!s.weekendAware; $('set-weekend-days').value = s.weekendDays || 'auto'; $('set-autostart').checked = !!s.autoStart; $('set-sound').checked = !!s.soundOn; $('set-update').checked = s.updateCheck !== false; $('set-capture').checked = !!s.hideFromCapture;
  $('set-focus').checked = !!s.focusByTime;
  $('set-split').checked = s.splitBlocks !== false;
  $('set-mode').value = s.mode || 'both';
  langSel = s.uiLang || 'system';
  document.querySelectorAll('#lang-seg .seg-btn').forEach(b => {
    const on = b.dataset.lang === langSel;
    b.classList.toggle('sel', on);
    b.setAttribute('aria-checked', on);
  });
  document.querySelectorAll('.fstat').forEach(el => { el.textContent = ''; el.className = 'fstat'; });
  document.querySelectorAll('#settings-form .invalid').forEach(el => el.classList.remove('invalid'));
}
$('tab-settings').addEventListener('click', async () => {
  document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
  $('tab-settings').classList.add('active');
  moveTabCursor(true);
  $('view-tasks').hidden = true; $('view-settings').hidden = false;
  await saveChain; await loadSettings(); // a save still in flight lands first, then the form shows what is stored
});
// 'change' = a switch/select flipped, or a typed field committed (Enter / leaving it) — never per keystroke
$('settings-form').addEventListener('change', () => autoSave());
// a schedule's interval input greys out while its toggle is off
for (const [t, i] of [['set-work-rem', 'set-work-interval'], ['set-off-rem', 'set-off-interval']]) {
  $(t).addEventListener('change', () => { $(i).disabled = !$(t).checked; });
}
document.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
  const box = $('edit-' + b.dataset.edit);
  box.hidden = !box.hidden;
  b.setAttribute('aria-expanded', !box.hidden);
  if (!box.hidden) box.querySelector('input').focus();
}));
for (const id of ['set-start', 'set-end']) window.UI.timeWheel($(id)); // Apple-style wheels; the committed value fires 'change' → autosave
$('btn-open-work').addEventListener('click', () => window.api.openNote('work'));
$('btn-open-personal').addEventListener('click', () => window.api.openNote('personal'));

// shortcut recorder — press the combo instead of typing Electron accelerator syntax
let shortcutValue = '', recording = false;
function setShortcut(v) { shortcutValue = v || ''; $('set-shortcut').textContent = shortcutValue || T('set.shortcut.none'); $('set-shortcut').classList.remove('rec'); recording = false; }
const KEYMAP = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', '+': 'Plus' };
$('set-shortcut').addEventListener('click', () => {
  recording = true;
  $('set-shortcut').textContent = T('set.shortcut.rec');
  $('set-shortcut').classList.add('rec');
  fstat('set-shortcut', '');
});
$('set-shortcut').addEventListener('blur', () => { if (recording) setShortcut(shortcutValue); });
$('set-shortcut').addEventListener('keydown', e => {
  if (!recording) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === 'Escape') { setShortcut(shortcutValue); return; }
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return; // wait for the real key
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  const key = KEYMAP[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  if (!mods.length && !/^F\d{1,2}$/.test(key)) { fstat('set-shortcut', T('set.shortcut.ctrl'), 'warn'); return; }
  setShortcut([...mods, key].join('+'));
  autoSave();
});

function readNumber(id, min, max, fallback) { // clamps are announced at the field, never silent
  // a plain text field (a native number input draws the OS locale's digits): typed Arabic-Indic digits / separator read too
  const raw = $(id).value.trim().replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 0xF)).replace(/[٫,]/g, '.');
  const n = raw === '' ? NaN : +raw;
  const v = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  if (!Number.isFinite(n)) fstat(id, T('set.clamp.empty', { v }), 'warn');
  else if (v !== n) fstat(id, T(v === min ? 'set.clamp.min' : 'set.clamp.max', { v }), 'warn');
  $(id).value = v;
  return v;
}
function readTime(id, fallback) { // "930" / "9:30" / Arabic-Indic digits → "09:30"; an unreadable time keeps the old one, said at the field
  const v = window.UI.normTime($(id).value);
  if (!v) fstat(id, T('set.time.bad', { v: fallback }), 'warn');
  $(id).value = v || fallback;
  return v || fallback;
}
async function saveSettings() {
  document.querySelectorAll('.fstat').forEach(el => { el.textContent = ''; el.className = 'fstat'; });
  document.querySelectorAll('#settings-form .invalid').forEach(el => el.classList.remove('invalid'));
  const res = await window.api.saveSettings({
    workIntervalMin: readNumber('set-work-interval', 5, 240, 60),
    offIntervalMin: readNumber('set-off-interval', 5, 240, 60),
    workRemindersOn: $('set-work-rem').checked, offRemindersOn: $('set-off-rem').checked,
    dayStart: readTime('set-start', (snap && snap.settings.dayStart) || '09:00'), dayEnd: readTime('set-end', (snap && snap.settings.dayEnd) || '17:00'),
    dismissSec: readNumber('set-dismiss', 5, 600, 7),
    undoSec: readNumber('set-undo', 3, 120, 5), // owner 2026-10-09: 3 s is allowed
    hoverSec: readNumber('set-hover', 0.5, 10, 1),
    shortcut: shortcutValue || 'Control+`',
    weekendAware: $('set-weekend').checked, weekendDays: $('set-weekend-days').value, autoStart: $('set-autostart').checked, soundOn: $('set-sound').checked, updateCheck: $('set-update').checked, hideFromCapture: $('set-capture').checked,
    focusByTime: $('set-focus').checked,
    splitBlocks: $('set-split').checked,
    mode: $('set-mode').value,
    uiLang: langSel,
    glassLevel: glassStep.value, accent: accentSel, islandTheme: bgSel, appearance: appearSel, material: matSel, labelSize: labelStep.value, taskSize: taskStep.value,
    ...paperSel, // the paper knobs (Customize theme, owner 2026-10-18)
    workPath: $('set-work').value.trim() || undefined,
    personalPath: $('set-personal').value.trim() || undefined
  });
  await refresh(); // a Tasks mode change shows/hides tabs right away
  if (res && !res.ok) { // every error at once, each at its own field
    const idMap = { shortcut: 'set-shortcut', workPath: 'set-work', personalPath: 'set-personal' };
    const keys = Object.keys(res.errors);
    for (const k of keys) {
      const id = idMap[k];
      if (!id) continue;
      $(id).classList.add('invalid');
      fstat(id, /^set\.err\./.test(res.errors[k]) ? T(res.errors[k]) : res.errors[k], 'bad');
      if (k === 'workPath') $('edit-work').hidden = false;
      if (k === 'personalPath') $('edit-personal').hidden = false;
    }
    if (res.errors.shortcut) setShortcut((await window.api.getSnapshot()).settings.shortcut);
    statusFlash(T('set.save.partial'), 'bad'); // everything else was saved; the bad fields say why
    return false;
  }
  const s = (await window.api.getSnapshot()).settings;
  syncPaperForm(s); // a knob that left its theme turns the tiles Custom; the paper/glass state follows
  $('work-name').textContent = baseName(s.workPath); $('work-name').title = s.workPath;
  $('personal-name').textContent = baseName(s.personalPath); $('personal-name').title = s.personalPath;
  statusFlash(T('set.save.saved'));
  return true;
}
// a short message in the status line's write slot, then back to the last note write
let flashT = null;
function statusFlash(msg, kind) {
  const el = $('st-write');
  clearTimeout(flashT);
  el.textContent = msg; el.classList.toggle('bad', kind === 'bad');
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  flashT = setTimeout(() => { el.classList.remove('bad'); renderLastWrite(); }, 2200);
}

// ---- small notices (honest one-liners: "Can't undo — note changed", etc.) ----
let noticeT = null;
function notice(msg, kind) {
  const el = $('notice');
  el.textContent = msg;
  el.className = 'notice' + (kind ? ' ' + kind : '');
  el.hidden = false;
  clearTimeout(noticeT);
  noticeT = setTimeout(() => { el.hidden = true; }, 4000);
}

// #1: keep floating bubbles above the composer — --dock-h = distance from the window's bottom to the composer's top
// (or the status line's top when the composer is hidden: Done tab, Settings)
function dockHeight() {
  const c = $('composer'), st = $('statusline');
  const top = c && !c.hidden && c.offsetParent ? c.getBoundingClientRect().top : st ? st.getBoundingClientRect().top : innerHeight - 36;
  document.documentElement.style.setProperty('--dock-h', Math.max(0, Math.round(innerHeight - top)) + 'px');
}
new ResizeObserver(dockHeight).observe($('composer'));
addEventListener('resize', dockHeight);
new MutationObserver(dockHeight).observe($('composer'), { attributes: true, attributeFilter: ['hidden'] });

// undo toast — shared UndoUI component; each action carries its own token, countdown end releases the entry
window.api.onShowUndo(d => {
  window.UI.mountUndo($('undo-toast'), d, {
    onExpire: token => window.api.undoExpire(token),
    onUndo: async token => {
      window.SFX.play('undo');
      freshFrom = visibleIds();
      const r = await window.api.undoAction(token);
      if (r && !r.ok) {
        freshFrom = null;
        notice(r.reason === 'changed' ? `Can't undo — ${r.files.join(', ')} changed since.` : 'Undo expired.', 'bad');
      }
      if (r && r.ok && (d.kind === 'settings' || d.kind === 'theme')) { await loadSettings(); } // a settings reset came back — re-fill the form
    }
  });
});

// a file dropped anywhere but the editor must never navigate the window to it (Chromium's default); the editor's
// Attachments take drops (panels.js)
for (const ev of ['dragover', 'drop']) document.addEventListener(ev, e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
window.api.onTasksChanged(refresh);
window.api.foldGet().then(keys => keys.forEach(k => openRows.add(k)), () => {}).then(refresh); // the folds first, then the first render

// ---- the window's own frame (M7, owner 2026-11-11, pick B): a transparent window with the island's corners, so its
// minimize / maximize / close are ours (main.js win-ctl) and so are its resize edges (.rz → win-resize: the page sends
// the pointer's SCREEN position, main moves the edges). Maximized = the work area, square corners, no edges.
$('win-min').addEventListener('click', () => window.api.winCtl('min'));
$('win-max').addEventListener('click', () => window.api.winCtl('max'));
$('win-close').addEventListener('click', () => window.api.winCtl('close'));
window.api.onWinState(s => {
  document.documentElement.classList.toggle('maxed', !!s.max);
  const b = $('win-max'), k = s.max ? 'win.ctl.restore' : 'win.ctl.max';
  b.innerHTML = window.UI.icon(s.max ? 'winRestore' : 'winMax'); b.title = T(k); b.setAttribute('aria-label', T(k));
});
{
  let rz = null, raf = 0, last = null; // rz = the edge being dragged (its pointer is captured)
  document.addEventListener('pointerdown', e => {
    const h = e.target.closest && e.target.closest('.rz');
    if (!h || e.button !== 0) return;
    e.preventDefault(); h.setPointerCapture(e.pointerId); rz = h;
    window.api.winResize('start', h.dataset.edge, e.screenX, e.screenY);
  });
  document.addEventListener('pointermove', e => {
    if (!rz || !rz.hasPointerCapture(e.pointerId)) return;
    last = [e.screenX, e.screenY];
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (rz && last) window.api.winResize('move', rz.dataset.edge, last[0], last[1]); }); // one move per frame
  });
  const end = e => { if (!rz) return; try { rz.releasePointerCapture(e.pointerId); } catch (err) {} rz = null; last = null; window.api.winResize('end'); };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
}
