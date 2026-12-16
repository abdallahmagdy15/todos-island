'use strict';
// window.UI — helpers + small components shared by every window (one copy, no drift).
(() => {
  let LANG = 'en'; // set by each window on snapshot/boot via UI.setLang
  const T = (k, prm) => window.I18N.t(LANG, k, prm);
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const bangCls = p => ({ '!!!': 'p3', '!!': 'p2', '!': 'p1' }[p] || 'p0');
  const dueOf = dt => ({ d: dt.getDate(), m: MONTHS[dt.getMonth()] });
  // due time (#7, owner 2026-10-05): minutes after midnight, written 12 h like the note ("2pm", "2:30pm")
  const fmtTime = min => { if (min == null) return ''; const h = Math.floor(min / 60), mi = min % 60; return `${h % 12 || 12}${mi ? ':' + String(mi).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`; };
  const timeMin = s => { const t = normTime(s); return t ? +t.slice(0, 2) * 60 + +t.slice(3, 5) : null; };
  const dueText = d => (d ? `${d.d} ${d.m}${d.time != null ? ' ' + fmtTime(d.time) : ''}` : null);
  const parseDueText = s => {
    const m = String(s || '').match(/^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?(?:\s+(.+))?$/);
    if (!m) return null;
    const time = m[3] ? timeMin(m[3]) : null;
    return { d: +m[1], m: m[2][0].toUpperCase() + m[2].slice(1).toLowerCase(), ...(time != null ? { time } : {}) };
  };
  // a typed time → "HH:MM" (24 h, Western digits) or null: "9" · "930" · "0930" · "9:30" · "09.30" · Arabic-Indic digits
  // also "2pm" · "2:30 pm" · "12am" (the due-time field shows the note's 12 h form)
  function normTime(s) {
    const w = String(s || '').trim().replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 0xF));
    const ap = w.match(/^(\d{1,2})(?:[:.](\d{2}))?\s?([ap])\.?m\.?$/i);
    if (ap) {
      const h12 = +ap[1], mi12 = ap[2] === undefined ? 0 : +ap[2];
      if (h12 < 1 || h12 > 12 || mi12 > 59) return null;
      const h24 = h12 % 12 + (ap[3].toLowerCase() === 'p' ? 12 : 0);
      return `${String(h24).padStart(2, '0')}:${String(mi12).padStart(2, '0')}`;
    }
    const m = w.match(/^(\d{1,2})(?:[:.]?(\d{2}))?$/);
    if (!m) return null;
    const h = +m[1], mi = m[2] === undefined ? 0 : +m[2];
    return h < 24 && mi < 60 ? `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}` : null;
  }
  const sameDue = (a, b) => !!a && !!b && a.d === b.d && a.m === b.m;
  const iso = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const dayOffset = n => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + n); };

  // ---- ONE icon set for the whole app (owner 2026-10-05: "unified design"): Lucide (ISC licence, lucide.dev) path
  // data, 24×24, stroke = currentColor, so every window draws the same family. UI.icon(name) → an <svg class="ic">;
  // static markup writes <svg class="ic" data-icon="name" viewBox="0 0 24 24"></svg> and UI.hydrateIcons() fills it.
  const ICONS = {
    winMin: '<path d="M5 12h14"/>', // the tasks window's own frame (M7): Lucide minus · square · two squares (restore)
    winMax: '<rect width="16" height="16" x="4" y="4" rx="3"/>',
    winRestore: '<rect width="13" height="13" x="4" y="7" rx="2.5"/><path d="M8 7V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-1"/>',
    iconAdd: '<path d="M22 11v1a10 10 0 1 1-9-10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/><path d="M16 5h6"/><path d="M19 2v6"/>', // smile-plus: pick a task icon
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>', // Copy ID (owner 2026-12-09), Lucide "hash"
    screenShare: '<path d="M13 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3"/><path d="M8 21h8"/><path d="M12 17v4"/><path d="m17 8 5-5"/><path d="M17 3h5v5"/>',
    screenShareOff: '<path d="M13 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3"/><path d="M8 21h8"/><path d="M12 17v4"/><path d="m17 8 5-5"/><path d="M17 3h5v5"/><path d="m2 2 20 20"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    share: '<path d="M12 2v13"/><path d="m16 6-4-4-4 4"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>',
    tasks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>', // View (owner 2026-11-22)
    pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    timer: '<path d="M10 2h4"/><path d="m12 14 3-3"/><circle cx="12" cy="14" r="8"/>',
    star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronsUpDown: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    arrowUpRight: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
    more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
    swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    moveTo: '<path d="m15 10 5 5-5 5"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>', // corner-down-right: a subtask's "Move to…"
    // task attachments (owner 2026-10-09)
    paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>', // pasted-image attachments (owner 2026-11-12, E2b)
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>', // due alerts (owner 2026-12-16): Lucide bell · bell-off
    bellOff: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/>',
    cornerDownRight: '<path d="m15 10 5 5-5 5"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>', // ↳ from: a promoted task's parent (Lucide corner-down-right)
    terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    // the copy wheel's petals (#5): open subtasks / all subtasks · today / all days · Markdown / plain text
    subsOpen: '<rect x="3" y="4" width="6" height="6" rx="1.5"/><rect x="3" y="14" width="6" height="6" rx="1.5"/><path d="M13 7h8"/><path d="M13 17h8"/>',
    subsAll: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
    today: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><circle cx="12" cy="15.5" r="1.6" fill="currentColor" stroke="none"/>',
    allDays: '<path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.33-6 4Z"/>',
    markdown: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 15V9l3 3 3-3v6"/><path d="M17 9v6"/><path d="m14.5 12.5 2.5 2.5 2.5-2.5"/>',
    text: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>'
  };
  // task icons (owner 2026-10-15; 76 icons + a searchable picker, 2026-10-17): the ONE set lives in lib/task-icons.js
  // (Lucide v0.460.0, ISC; en/ar names, search words, svg), loaded by the windows right before this file. TASK_ICONS
  // stays { n: svg } over every icon, so taskIcon(name) is unchanged.
  const TASK_ICON_SET = window.TASK_ICON_SET || [];
  const TASK_ICON_FLAT = TASK_ICON_SET.flatMap(g => g.icons); // M6: the flat list ICON_SUGGEST scores over
  const TASK_ICONS = Object.fromEntries(TASK_ICON_FLAT.map(i => [i.n, i.svg]));
  const TASK_ICON_BY = new Map(TASK_ICON_FLAT.map(i => [i.n, i])); // M6: a name → its icon (the quick rows' labels)
  const taskIcon = name => TASK_ICONS[name] ? `<svg class="ic tic" viewBox="0 0 24 24" aria-hidden="true">${TASK_ICONS[name]}</svg>` : '';
  const icon = (name, cls = '') => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  function hydrateIcons(root = document) {
    root.querySelectorAll('svg[data-icon]').forEach(el => { if (!el.childElementCount) { el.innerHTML = ICONS[el.dataset.icon] || ''; el.setAttribute('aria-hidden', 'true'); } });
  }

  // Priority chips — each chip wears its own bang hue (never the accent). onPick(p) fires on user clicks only.
  function prioChips(el, { onPick } = {}) {
    let value = null;
    el.setAttribute('role', 'radiogroup');
    el.innerHTML = [['', T('prio.none')], ['!', T('prio.low')], ['!!', T('prio.medium')], ['!!!', T('prio.high')]].map(([p, name]) =>
      `<button class="chip pchip ${bangCls(p)}" data-p="${p}" type="button" role="radio" aria-label="${esc(T('prio.aria', { name }))}" title="${esc(name)}">${p || '—'}</button>`).join('');
    const paint = () => el.querySelectorAll('.pchip').forEach(c => {
      const on = (c.dataset.p || null) === value;
      c.classList.toggle('sel', on); c.setAttribute('aria-checked', on);
    });
    el.addEventListener('click', e => {
      const c = e.target.closest('.pchip');
      if (!c) return;
      value = c.dataset.p || null; paint();
      if (onPick) onPick(value);
    });
    paint();
    return { get value() { return value; }, set(p) { value = p || null; paint(); } };
  }

  // Due control — one route: No date / Today / Tomorrow / Pick… (native calendar, so "31 Feb" can't happen).
  function dueControl(el, { onPick } = {}) {
    let value = null;
    el.setAttribute('role', 'radiogroup');
    el.innerHTML = `
      <button class="chip dchip" data-due="none" type="button" role="radio">${T('dc.none')}</button>
      <button class="chip dchip" data-due="today" type="button" role="radio">${T('dc.today')}</button>
      <button class="chip dchip" data-due="tomorrow" type="button" role="radio">${T('dc.tomorrow')}</button>
      <span class="pick-wrap">
        <button class="chip dchip dpick" data-due="pick" type="button" role="radio" aria-label="${esc(T('dc.pickAria'))}">${T('dc.pick')}</button>
        <input class="date-proxy" type="date" tabindex="-1" aria-hidden="true">
      </span>
      <input class="time-in dtime" type="text" inputmode="numeric" lang="en" dir="ltr" placeholder="${esc(T('dc.time'))}" aria-label="${esc(T('dc.timeAria'))}" title="${esc(T('dc.timeAria'))}">`;
    const proxy = el.querySelector('.date-proxy');
    // optional time (#7): typed ("2pm", "14:30") or the time wheel; no date yet → today (owner: a time alone means today)
    const tf = el.querySelector('.dtime');
    timeWheel(tf);
    tf.addEventListener('change', () => {
      const raw = tf.value.trim();
      const tm = raw ? timeMin(raw) : null;
      if (raw && tm == null) { tf.value = value && value.time != null ? fmtTime(value.time) : ''; return; }
      const base = value ? { d: value.d, m: value.m } : (tm != null ? dueOf(dayOffset(0)) : null);
      set(base ? (tm != null ? { ...base, time: tm } : base) : null, true);
    });
    const kindOf = v => (!v ? 'none' : sameDue(v, dueOf(dayOffset(0))) ? 'today' : sameDue(v, dueOf(dayOffset(1))) ? 'tomorrow' : 'pick');
    const paint = () => {
      const k = kindOf(value);
      if (document.activeElement !== tf) tf.value = value && value.time != null ? fmtTime(value.time) : '';
      el.querySelectorAll('.dchip').forEach(c => { const on = c.dataset.due === k; c.classList.toggle('sel', on); c.setAttribute('aria-checked', on); });
      const pick = el.querySelector('.dpick');
      pick.textContent = k === 'pick' ? dueText(value) : T('dc.pick');
      pick.classList.toggle('mono', k === 'pick');
    };
    const set = (v, user) => { value = v; paint(); if (user && onPick) onPick(value); };
    el.addEventListener('click', e => {
      const c = e.target.closest('.dchip');
      if (!c) return;
      const k = c.dataset.due;
      const keep = d => (value && value.time != null ? { ...d, time: value.time } : d); // a new day keeps the chosen time
      if (k === 'none') return set(null, true);
      if (k === 'today') return set(keep(dueOf(dayOffset(0))), true);
      if (k === 'tomorrow') return set(keep(dueOf(dayOffset(1))), true);
      proxy.min = iso(dayOffset(-45)); // the note infers the year: >45 days back would read as next year
      if (value) { const mi = MONTHS.indexOf(value.m); if (mi >= 0) proxy.value = iso(new Date(new Date().getFullYear(), mi, value.d)); }
      try { proxy.showPicker(); } catch (err) { proxy.focus(); proxy.click(); }
    });
    proxy.addEventListener('change', () => {
      if (!proxy.value) return;
      const [y, m, d] = proxy.value.split('-').map(Number);
      set(value && value.time != null ? { ...dueOf(new Date(y, m - 1, d)), time: value.time } : dueOf(new Date(y, m - 1, d)), true);
    });
    paint();
    return { get value() { return value; }, set: v => set(v || null, false) };
  }

  // one vocabulary everywhere: the * state is "Now" (★); clearing it is "Not now"; children are "subtasks"
  const undoVerb = u => u.kind === 'delete' ? T('u.deleted')
    : u.kind === 'toggle' ? (u.starring ? T('u.markedNow') : T('u.clearedNow'))
    : u.kind === 'reorder' || u.kind === 'move-sub' ? T('u.moved')
    : u.kind === 'clear' ? T('u.cleared')
    : u.kind === 'settings' ? T('u.reset')
    : u.kind === 'theme' ? T('u.theme')
    : u.kind === 'import' ? T('u.imported')
    : u.kind === 'link' ? T('u.linked')
    : u.kind === 'unlink' ? T('u.unlinked')
    : u.kind === 'edit' ? T('u.edited')
    : T('u.completed');
  const undoText = u => u.label ? `${undoVerb(u)}: ${u.label}` : undoVerb(u); // a settings reset has no task label

  // Countdown hairline (M7): drains with transform scaleX, never width. It is a chain of linear SEGMENTS
  // (from → 0 over dur ms); pause freezes the bar exactly where it is (from × the part of the segment not yet run) and
  // resume drains THAT fraction over the time left, so the speed never changes and the bar never jumps (owner 2026-10-08).
  function countdown(fill) {
    let from = 1, dur = 0, startedAt = 0, left = 0, running = false;
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const paint = (f, ms) => {
      fill.style.transition = 'none';
      fill.style.transform = `scaleX(${f})`;
      if (reduced() || ms <= 0) return; // no motion: the seconds counter still tells the time
      void fill.offsetWidth; // commit the start frame before transitioning
      fill.style.transition = `transform ${ms}ms linear`;
      fill.style.transform = 'scaleX(0)';
    };
    const run = (f, ms) => { from = f; dur = left = ms; startedAt = Date.now(); running = ms > 0; paint(f, ms); };
    return {
      start(ms) { run(1, ms); },                     // full bar draining over ms; start(0) = held full, no motion
      pause() {
        if (!running) return;
        // what the user SEES is the truth: read the bar's live scale (a transition can start late, e.g. on a window that
        // was still hidden); the time left follows from it at the segment's speed. Reduced motion: from the clock.
        const rate = from / dur, m = getComputedStyle(fill).transform;
        let f = m && m.startsWith('matrix(') ? parseFloat(m.slice(7)) : NaN;
        if (reduced() || !(f >= 0 && f <= from)) f = from * Math.max(0, 1 - (Date.now() - startedAt) / dur);
        from = f; left = rate > 0 ? f / rate : 0; running = false;
        paint(from, 0);
      },
      resume(minMs = 0) { if (!running) run(from, Math.max(left, minMs)); }, // the frozen fraction drains over what's left
      get running() { return running; },
      get remaining() { return running ? Math.max(0, left - (Date.now() - startedAt)) : left; }
    };
  }

  // Undo bubble — one component for the window toast and the island bar.
  // d = { token, kind, label, starring, left }; the entry is released (onExpire) when the countdown ends.
  // THE undo bubble (owner 2026-10-06, pick T1 "title swap", as in the demo): it lives IN the top bar — the bar's own
  // content (title, mark, count, buttons) slides out and "Deleted: X · ring · Undo" slides into the same line for its
  // seconds (the parent gets .undo-on; CSS does the swap), so it never covers a row. The ring drains; hovering the bubble pauses it (best practice), and so
  // does pause(true) (the island holds it while tucked away). Ctrl+Z clicks [data-undo] (island.js / window.js).
  function mountUndo(el, d, { onUndo, onExpire } = {}) {
    if (el._undo) el._undo.dispose();
    clearTimeout(el._outT); el.classList.remove('out');
    const R = 7.5, LEN = 2 * Math.PI * R, total = Math.max(1, d.left) * 1000;
    const txt = undoText(d), at = d.label ? txt.indexOf(d.label) : -1; // the task's name in bold, like the demo
    const label = at < 0 ? esc(txt) : esc(txt.slice(0, at)) + '<b>' + esc(d.label) + '</b>' + esc(txt.slice(at + d.label.length));
    el.innerHTML = `<span class="undo-label">${label}</span>
      <svg class="undo-ring" viewBox="0 0 20 20" aria-hidden="true"><circle class="bg" cx="10" cy="10" r="${R}"/><circle class="fg" cx="10" cy="10" r="${R}" stroke-dasharray="${LEN.toFixed(2)}"/></svg>
      <button class="undo-btn" data-undo type="button" title="${esc(T('u.undoTitle'))}">${T('u.undo')}</button>
      <button class="undo-x" data-undo-x type="button" title="${esc(T('u.dismiss'))}" aria-label="${esc(T('u.dismiss'))}">${icon('x')}</button>`;
    el.hidden = false;
    el.classList.add('on');
    if (el.parentElement) el.parentElement.classList.add('undo-on');
    const fg = el.querySelector('.undo-ring .fg');
    let left = total, prev = performance.now(), hover = false, held = false, raf = 0, gone = false;
    const frame = now => {
      if (gone) return;
      if (!hover && !held) left -= now - prev;
      prev = now;
      fg.style.strokeDashoffset = (LEN * (1 - Math.max(0, left) / total)).toFixed(2);
      if (left <= 0) { dispose(); swapBack(); if (onExpire) onExpire(d.token); return; }
      raf = requestAnimationFrame(frame);
    };
    // rAF stops in a hidden window: a timer keeps the clock honest there (it only drains when not held)
    const backstop = setInterval(() => { if (document.hidden) frame(performance.now()); }, 500);
    raf = requestAnimationFrame(frame);
    const enter = () => { hover = true; }, leave = () => { hover = false; };
    el.addEventListener('pointerenter', enter); el.addEventListener('pointerleave', leave);
    const dispose = () => { gone = true; cancelAnimationFrame(raf); clearInterval(backstop); el.removeEventListener('pointerenter', enter); el.removeEventListener('pointerleave', leave); el._undo = null; };
    // the swap back: the undo line slides away and the bar's own content returns
    const swapBack = () => {
      el.classList.remove('on'); el.classList.add('out');
      if (el.parentElement) el.parentElement.classList.remove('undo-on');
      el._outT = setTimeout(() => { el.hidden = true; el.classList.remove('out'); }, 180);
    };
    el.querySelector('[data-undo]').addEventListener('click', () => { dispose(); swapBack(); if (onUndo) onUndo(d.token); });
    // ✕ (owner 2026-10-09): dismiss now = the ring ran out early; the change stays, the undo entry is dropped
    el.querySelector('[data-undo-x]').addEventListener('click', () => { dispose(); swapBack(); if (onExpire) onExpire(d.token); });
    el._undo = { dispose, pause: on => { held = !!on; prev = performance.now(); } };
    return el._undo;
  }
  // Ctrl+Z (owner 2026-10-06): undoes what the bubble offers, while it is up; a text field keeps its own Ctrl+Z
  function undoKey(e, el) {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return false;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return false;
    const b = !el.hidden && el.querySelector('[data-undo]');
    if (!b) return false;
    e.preventDefault(); b.click(); return true;
  }

  // Overdue due date (owner, 2026-09-28): the date and its "Nd late" share ONE slot and swap every 2 s (tokens.css .flip2),
  // so the late hint never costs the title any width. Reduced motion shows the late hint only (the title attr has both).
  // ---- inline formatting (owner 2026-09-29) — the note keeps plain Markdown: **bold** · _italic_ (or *italic*) ·
  // ~~strike~~ · <u>underline</u> (Markdown has no underline; Obsidian and GitHub render the tag). The lists and the island
  // SHOW it; aria labels and other plain-text spots use plain().
  const EDGE = '(^|[\\s(\\[{"\'])', END = '(?=$|[\\s).,!?:;\\]}"\'])';
  const RX_EM_U = new RegExp(EDGE + '_(?!\\s)(.+?)(?<!\\s)_' + END, 'g'); // _x_ only as a whole word — snake_case stays
  const RX_EM_S = new RegExp(EDGE + '\\*(?![\\s*])(.+?)(?<![\\s*])\\*' + END, 'g');
  // an Arabic run (R6, owner 2026-10-30) — letters, with the spaces / digits / marks between them — wears lang="ar", so the
  // paper themes drop their letter air + ink stroke on it (tokens.css: both tear the joined script in an English UI)
  const AR = '\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF';
  const RX_AR = new RegExp(`[${AR}]+(?:[\\s\\d.,:!?()\\-]+[${AR}]+)*`, 'g');
  const arRuns = html => html.split(/(<[^>]+>)/).map(p => (p[0] === '<' ? p : p.replace(RX_AR, '<span lang="ar">$&</span>'))).join('');
  function inline(text) {
    return arRuns(esc(text)
      .replace(/\*\*(?!\s)(.+?)(?<!\s)\*\*/g, '<strong>$1</strong>')
      .replace(/~~(?!\s)(.+?)(?<!\s)~~/g, '<s>$1</s>')
      .replace(/&lt;u&gt;(.+?)&lt;\/u&gt;/g, '<u>$1</u>')
      .replace(RX_EM_U, '$1<em>$2</em>')
      .replace(RX_EM_S, '$1<em>$2</em>'));
  }
  const plain = text => String(text || '')
    .replace(/\*\*(?!\s)(.+?)(?<!\s)\*\*/g, '$1').replace(/~~(?!\s)(.+?)(?<!\s)~~/g, '$1').replace(/<u>(.+?)<\/u>/g, '$1')
    .replace(RX_EM_U, '$1$2').replace(RX_EM_S, '$1$2');

  // ---- focus timer (owner 2026-10-05, tasks #10 + #6; demo pick C "arc dial") ----
  const TIMER_IC = icon('timer');
  // remaining time as notation: "1:42" (h:mm) from an hour up, "42m" below, "<1m" at the end
  function timerLeft(timer, now = Date.now()) {
    const ms = Math.max(0, timer.endsAt - now), m = Math.ceil(ms / 60000);
    if (ms < 60000) return '<1m';
    return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : `${m}m`;
  }
  const fmtMin = m => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`);
  // a small ring chip: ⏱ + the time left; the ring drains as the timer runs
  function timerChip(timer) {
    const k = Math.max(0, Math.min(1, (timer.endsAt - Date.now()) / (timer.total || 1))), c = 2 * Math.PI * 5.5;
    return `<svg class="tring" viewBox="0 0 14 14" aria-hidden="true"><circle class="bg" cx="7" cy="7" r="5.5"/><circle class="fg" cx="7" cy="7" r="5.5" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - k)).toFixed(2)}"/></svg><span class="tleft">${timerLeft(timer)}</span>`;
  }
  // The arc dial: a half circle you drag around, 1 minute to 5 hours. Evenly spaced steps (owner 2026-10-17): 1m · 20m · 1h · 2h · 5h each a quarter of the arc, log-linear inside a quarter.
  // Drag rounds to whole minutes below 10, nearest 5 up to 60, nearest 15 above, and it STAYS where it is let go (owner
  // 2026-11-15, T1: a release snap to 1·2·5·10·15·30·45… within 6 % of the arc turned 20 into 15 and 25 into 30). Mouse
  // wheel / arrow keys step on the same grid (1 min to 10, 5 min to 60, 15 min above), so 20 and 25 are reachable. The
  // sweep animates the FRACTION 0 → value, so it reads smooth on the log scale. Enter starts. host = the positioned
  // container; anchor = the ⏱ tab it grows out of.
  const DIAL_MIN = 1, DIAL_MAX = 300, DIAL_STOPS = [[0, 1], [0.25, 20], [0.5, 60], [0.75, 120], [1, 300]];
  // one wheel / arrow step from m on the drag's grid: up uses the grid of the value it leaves, down the grid it lands in
  const dialStep = (m, d) => {
    const v = Math.max(DIAL_MIN, Math.min(DIAL_MAX, m < 10 ? Math.round(m) : m <= 60 ? Math.round(m / 5) * 5 : Math.round(m / 15) * 15));
    if (d > 0) { const g = v < 10 ? 1 : v < 60 ? 5 : 15; return Math.min(DIAL_MAX, Math.floor(v / g) * g + g); }
    const g = v <= 10 ? 1 : v <= 60 ? 5 : 15; return Math.max(DIAL_MIN, Math.ceil(v / g) * g - g);
  };
  const toFrac = m => { m = Math.max(DIAL_MIN, Math.min(DIAL_MAX, m)); for (let i = 1; i < DIAL_STOPS.length; i++) { const [f0, m0] = DIAL_STOPS[i - 1], [f1, m1] = DIAL_STOPS[i]; if (m <= m1) return f0 + (f1 - f0) * Math.log(m / m0) / Math.log(m1 / m0); } return 1; };
  const fromFrac = f => { f = Math.max(0, Math.min(1, f)); for (let i = 1; i < DIAL_STOPS.length; i++) { const [f0, m0] = DIAL_STOPS[i - 1], [f1, m1] = DIAL_STOPS[i]; if (f <= f1) return m0 * Math.pow(m1 / m0, (f - f0) / (f1 - f0)); } return DIAL_MAX; };
  let dialOpen = null;
  const dialIsOpen = () => !!(dialOpen && dialOpen.el.isConnected);
  function arcDial(host, anchor, { minutes = 120, running = false, onStart, onStop, onClose } = {}) {
    if (dialOpen) dialOpen.close();
    const W = 210, cx = 105, cy = 104, r = 82;
    const pt = m => { const a = Math.PI + toFrac(m) * Math.PI; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
    const path = m => { const [x, y] = pt(Math.max(DIAL_MIN, m)); return `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}`; };
    const ticks = DIAL_STOPS.map(([, m]) => [m, fmtMin(m)]).map(([m, l]) => { const a = Math.PI + toFrac(m) * Math.PI; return `<text class="tk" x="${(cx + (r + 15) * Math.cos(a)).toFixed(1)}" y="${(cy + (r + 15) * Math.sin(a) + 3).toFixed(1)}" text-anchor="middle">${l}</text>`; }).join('');
    const el = document.createElement('div');
    el.className = 'arcdial'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', T('timer.aria'));
    el.innerHTML = `<svg viewBox="0 -16 ${W} 128" class="ad-svg" tabindex="0" role="slider" aria-valuemin="${DIAL_MIN}" aria-valuemax="${DIAL_MAX}" aria-label="${esc(T('timer.aria'))}"><path class="ad-trk" d="${path(DIAL_MAX)}"/><path class="ad-val"/>${ticks}<circle class="ad-knob" r="9"/></svg>
      <div class="ad-read" aria-live="polite"></div>
      <div class="ad-acts">${running ? `<button class="ad-btn ad-stop" type="button">${esc(T('timer.stop'))}</button>` : ''}<button class="ad-btn ad-go" type="button">${esc(T('timer.start'))}</button></div>`;
    host.appendChild(el);
    const svg = el.querySelector('.ad-svg'), val = el.querySelector('.ad-val'), knob = el.querySelector('.ad-knob'), read = el.querySelector('.ad-read');
    let value = Math.max(DIAL_MIN, Math.min(DIAL_MAX, minutes));
    const stepRound = m => Math.max(DIAL_MIN, Math.min(DIAL_MAX, m < 10 ? Math.round(m) : m <= 60 ? Math.round(m / 5) * 5 : Math.round(m / 15) * 15));
    const stepSnap = d => dialStep(value, d);
    const set = m => {
      value = m; val.setAttribute('d', path(m)); const [x, y] = pt(m); knob.setAttribute('cx', x.toFixed(1)); knob.setAttribute('cy', y.toFixed(1));
      read.textContent = fmtMin(Math.round(m)); svg.setAttribute('aria-valuenow', Math.round(m)); svg.setAttribute('aria-valuetext', fmtMin(Math.round(m)));
    };
    // place it under the anchor, end-aligned (RTL: start-aligned), inside the host
    const hb = host.getBoundingClientRect(), ab = anchor.getBoundingClientRect(), rtl = getComputedStyle(host).direction === 'rtl';
    el.style.top = (ab.bottom - hb.top + host.scrollTop + 6) + 'px';
    if (rtl) el.style.left = Math.max(6, ab.left - hb.left) + 'px'; else el.style.right = Math.max(6, hb.right - ab.right) + 'px';
    // the sweep: 0 → value, critically damped (no motion when reduced); the FRACTION animates, so it is smooth on the log scale
    const target = value, tf = toFrac(target);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) set(target);
    else { let t0 = 0; requestAnimationFrame(function step(ts) { if (!el.isConnected) return; t0 = t0 || ts; const k = Math.min(1, (ts - t0) / 520), e = 1 - Math.pow(1 - k, 3); set(fromFrac(tf * e)); if (k < 1) requestAnimationFrame(step); else set(target); }); }
    const snapTo = () => set(stepRound(value)); // the rounded spot you let go at — never a jump to another stop (T1)
    const fromEvt = e => {
      const b = svg.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * W, y = (e.clientY - b.top) / b.height * 128 - 16;
      let a = Math.atan2(y - cy, x - cx); // -π..π; the dial is the upper half (a in -π..0)
      if (a > 0) a = x < cx ? -Math.PI : 0;
      return stepRound(fromFrac((a + Math.PI) / Math.PI));
    };
    let dragging = false;
    svg.addEventListener('pointerdown', e => {
      e.preventDefault(); svg.setPointerCapture(e.pointerId); set(fromEvt(e)); dragging = true;
      const mv = ev => set(fromEvt(ev));
      svg.addEventListener('pointermove', mv);
      svg.addEventListener('pointerup', ev => { svg.removeEventListener('pointermove', mv); snapTo(); dragging = false; if (!el.contains(document.elementFromPoint(ev.clientX, ev.clientY))) away({ relatedTarget: null }); }, { once: true });
    });
    svg.addEventListener('wheel', e => { e.preventDefault(); set(stepSnap(e.deltaY < 0 ? 1 : -1)); }, { passive: false });
    el.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); set(stepSnap(1)); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); set(stepSnap(-1)); }
      else if (e.key === 'Enter') { e.preventDefault(); el.querySelector('.ad-go').click(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(); }
    });
    el.querySelector('.ad-go').addEventListener('click', e => { e.stopPropagation(); const m = Math.round(value); api.close(); if (onStart) onStart(m); });
    const stop = el.querySelector('.ad-stop');
    if (stop) stop.addEventListener('click', e => { e.stopPropagation(); api.close(); if (onStop) onStop(); });
    const outside = e => { if (!el.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) api.close(); };
    // hover out → it dismisses itself after 1 s (owner 2026-10-05); coming back (dial or its tab) within that second keeps it
    let leaveT = null;
    const inside = n => !!n && (el.contains(n) || anchor.contains(n));
    const away = e => { if (dragging || inside(e.relatedTarget)) return; clearTimeout(leaveT); leaveT = setTimeout(() => api.close(), 1000); };
    const back = () => clearTimeout(leaveT);
    el.addEventListener('pointerleave', away); anchor.addEventListener('pointerleave', away);
    el.addEventListener('pointerenter', back); anchor.addEventListener('pointerenter', back);
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    const api = {
      el,
      close() {
        if (!el.isConnected) return;
        document.removeEventListener('pointerdown', outside, true);
        clearTimeout(leaveT); anchor.removeEventListener('pointerleave', away); anchor.removeEventListener('pointerenter', back);
        el.classList.add('out');
        setTimeout(() => el.remove(), 140);
        if (dialOpen === api) dialOpen = null;
        if (onClose) onClose();
      }
    };
    dialOpen = api;
    svg.focus({ preventScroll: true });
    return api;
  }
  // the end alert (#6): a soft gel bounce + an accent wash on the task's row / card (owner pick "gel bounce")
  function gelHit(el) {
    if (!el) return;
    el.classList.remove('gel-hit'); void el.offsetWidth; el.classList.add('gel-hit');
    const wash = document.createElement('span'); wash.className = 'gel-wash'; wash.setAttribute('aria-hidden', 'true'); el.appendChild(wash);
    setTimeout(() => { el.classList.remove('gel-hit'); wash.remove(); }, 2600);
  }

  // the Share panel's Include options for a format (owner 2026-09-30) from its localStorage 'share.opts' (same origin in every
  // window); the defaults mirror panels.js (Markdown: all on; plain text: subtasks only)
  function shareIncludes(fmt) {
    const o = fmt === 'md' ? { subs: 'all', prio: true, dates: true } : { subs: 'all', prio: false, dates: false };
    try {
      const s = JSON.parse(localStorage.getItem('share.opts') || '{}');
      if (s.md || s.text) Object.assign(o, s[fmt] || {});
      else if (fmt === 'text') Object.assign(o, { prio: !!s.prio, dates: !!s.dates, subs: s.subs !== false }); // pre-2026-09-30 shape
    } catch (e) {}
    return o;
  }
  // the wheel's remembered choices: subtasks + day per viewer (localStorage), the format = the Share setting (shareFmt)
  function copyPrefs(getFmt, saveFmt) {
    let o = { subs: 'all', day: 'all' };
    try { o = { ...o, ...JSON.parse(localStorage.getItem('copy.wheel') || '{}') }; } catch (e) {}
    return {
      get: () => ({ ...o, fmt: getFmt() }),
      set: (k, v) => { if (k === 'fmt') { saveFmt(v); return; } o[k] = v; try { localStorage.setItem('copy.wheel', JSON.stringify(o)); } catch (e) {} },
      // one task → the text the wheel's choices ask for ('' = nothing left, e.g. nothing changed today)
      text: (t, fmtNow) => {
        const f = (fmtNow || getFmt()) === 'md' ? 'md' : 'text', inc = shareIncludes(f);
        return window.ShareText.taskText(t, f, { withSubs: o.subs, withPrio: inc.prio, withDates: inc.dates, day: o.day === 'today' ? window.ShareText.dayRange(new Date()) : null });
      }
    };
  }

  // ---- popovers that hang under a row tab: the copy list (#5) and the running-timer pill (#10) ----
  // Both: solid (no backdrop-filter, perf rule), centred under their tab and kept inside the host, close 1 s after the
  // pointer leaves the pop AND its tab (coming back keeps it), on Esc, or on a click outside.
  function underTab(host, tab, el, kind, onClose) {
    const hb = host.getBoundingClientRect(), tb = tab.getBoundingClientRect();
    host.appendChild(el);
    const w = el.offsetWidth;
    el.style.top = (tb.bottom - hb.top + host.scrollTop + 6) + 'px';
    el.style.left = Math.max(6, Math.min(hb.width - w - 6, tb.left - hb.left + tb.width / 2 - w / 2)) + 'px';
    el.style.transformOrigin = `${Math.round(tb.left - hb.left + tb.width / 2 - parseFloat(el.style.left))}px 0`;
    let t = null, done = false;
    const api = {
      el, kind,
      hold() { clearTimeout(t); },
      later() { clearTimeout(t); t = setTimeout(() => api.close(true), 1000); },
      close(fromLeave) {
        if (done) return; done = true; clearTimeout(t);
        document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true);
        el.classList.add('out'); setTimeout(() => el.remove(), 140);
        if (onClose) onClose(fromLeave);
      }
    };
    const outside = e => { if (!el.contains(e.target) && !tab.contains(e.target)) api.close(); };
    const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); api.close(); } };
    setTimeout(() => { if (!done) { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', esc, true); } }, 0);
    el.addEventListener('pointerenter', () => api.hold());
    el.addEventListener('pointerleave', e => { if (!tab.contains(e.relatedTarget)) api.later(); });
    return api;
  }
  const COPY_GROUPS = [['subs', 'cw.grp.subs', [['open', 'subsOpen', 'cw.subsOpen'], ['all', 'subsAll', 'cw.subsAll']]],
    ['day', 'cw.grp.day', [['today', 'today', 'cw.today'], ['all', 'allDays', 'cw.allDays']]],
    ['fmt', 'cw.grp.fmt', [['md', 'markdown', 'cw.md'], ['text', 'text', 'cw.text']]]];
  function copyListOpen(host, tab, { opts, onPick, onClose }) {
    const el = document.createElement('div');
    el.className = 'clist'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', T('etab.copy'));
    // the choices only (owner 2026-10-06, C1): the Copy TAB above copies with them — no button of its own
    el.innerHTML = COPY_GROUPS.map(([k, g, two]) => `<div class="cl-grp">${esc(T(g))}</div><div class="cl-seg" role="radiogroup" data-k="${k}">${
      two.map(([v, ic, lb]) => `<button type="button" role="radio" data-v="${v}" class="${opts[k] === v ? 'sel' : ''}" aria-checked="${opts[k] === v}">${icon(ic)}<span>${esc(T(lb))}</span></button>`).join('')}</div>`).join('');
    const api = underTab(host, tab, el, 'copy', onClose);
    el.addEventListener('click', e => {
      e.stopPropagation();
      const b = e.target.closest('.cl-seg button');
      if (!b) return;
      const k = b.parentElement.dataset.k;
      b.parentElement.querySelectorAll('button').forEach(x => { const on = x === b; x.classList.toggle('sel', on); x.setAttribute('aria-checked', on); });
      onPick(k, b.dataset.v);
    });
    return api;
  }
  function timerPill(host, tab, tm, { onStop, onClose }) {
    const r = 9, len = 2 * Math.PI * r;
    const el = document.createElement('div');
    el.className = 'tpill'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', T('timer.on'));
    el.innerHTML = `<svg class="tp-ring" viewBox="0 0 24 24" aria-hidden="true"><circle class="bg" cx="12" cy="12" r="${r}"/><circle class="fg" cx="12" cy="12" r="${r}" stroke-dasharray="${len.toFixed(2)}"/></svg>
      <div class="tp-txt"><div class="tp-left"></div><div class="tp-of"></div></div>
      <button class="tp-stop" type="button">${icon('x')}<span>${esc(T('timer.stop'))}</span></button>`;
    const paint = () => {
      const k = Math.max(0, Math.min(1, (tm.endsAt - Date.now()) / (tm.total || 1)));
      el.querySelector('.fg').style.strokeDashoffset = (len * (1 - k)).toFixed(2);
      el.querySelector('.tp-left').textContent = timerLeft(tm);
      el.querySelector('.tp-of').textContent = T('timer.leftOf', { t: fmtMin(Math.round((tm.total || 0) / 60000)) });
    };
    paint();
    const iv = setInterval(paint, 1000);
    const api = underTab(host, tab, el, 'pill', fromLeave => { clearInterval(iv); if (onClose) onClose(fromLeave); });
    el.querySelector('.tp-stop').addEventListener('click', e => { e.stopPropagation(); api.close(); if (onStop) onStop(); });
    return api;
  }

  // ---- task attachments (owner 2026-10-09): the 📎 mark beside priority + date, always folded; a CLICK drops the list
  // under it (underTab: closes 1 s after leaving, on Esc, on a click outside); a click on an item opens it in main
  // (by index — main holds the paths). A desktop session copies its name: the item says so for a moment.
  const ATT_TOOL = { claude: 'Claude Code', codex: 'Codex', opencode: 'opencode' };
  const attIcon = a => a.type === 'session' ? (a.mode === 'terminal' ? 'terminal' : 'monitor') : { file: 'file', folder: 'folder', link: 'link' }[a.type] || 'file';
  const attHint = a => a.type === 'session' ? `${ATT_TOOL[a.tool] || a.tool} · ${T(a.mode === 'terminal' ? 'att.cmd' : 'att.app')}` : T('att.t.' + a.type);
  const imgCount = t => (t.imgs || []).length + (t.subs || []).reduce((n, s) => n + ((s.im && s.im.length) || 0), 0); // pasted images (E2b): the task's own + its subtasks'
  const attClipHtml = t => { const n = (t.att ? t.att.length : 0) + imgCount(t); return n ? `<button class="aclip" type="button" data-attclip="${esc(t.id)}" data-file="${t.file}" title="${esc(T('att.title'))}" aria-label="${esc(T('att.aria', { n }))}" aria-expanded="false">${icon('paperclip')}<span>${n}</span></button>` : ''; };
  // Copy on an attachment (owner 2026-11-08, N1): the subtask Copy's icon and 1 s rest (.scopy), at the end of the row.
  // It copies a file / folder path, a link's URL, a terminal session's resume command, a desktop session's name.
  // Only text goes to the clipboard here; opening still goes through main by index (lib/attach.js).
  const ATT_RESUME = { claude: id => `claude --resume ${id}`, codex: id => `codex resume ${id}`, opencode: id => `opencode . -s ${id}` };
  const attCopyText = a => a.type === 'link' ? a.url
    : a.type === 'session' ? (a.mode === 'terminal' && ATT_RESUME[a.tool] ? ATT_RESUME[a.tool](a.id) : a.name)
    : a.path;
  const attCopyKey = a => 'att.copy.' + (a.type === 'session' ? (a.mode === 'terminal' ? 'cmd' : 'app') : a.type === 'link' ? 'link' : 'path');
  const attCopyHtml = (a, i) => `<button class="scopy" type="button" data-attcopy="${i}" title="${esc(T(attCopyKey(a)))}" aria-label="${esc(T(attCopyKey(a)))}">${icon('copy')}</button>`;
  function copyFlash(btn) { // a Copy icon turns into a check for 1.1 s (subtask + attachment Copy)
    btn.innerHTML = icon('check'); btn.classList.add('done');
    setTimeout(() => { btn.innerHTML = icon('copy'); btn.classList.remove('done'); }, 1100);
  }
  // ---- pasted-image attachments (owner 2026-11-12, E2b): the same quiet language as the 📎 — a chip on the subtask
  // row, and a click drops the image list under it (underTab, like attPeek); a click opens the file in main.
  const subImgHtml = s => (s && s.im && s.im.length ? `<button class="simg" type="button" data-simg title="${esc(T('img.sub'))}" aria-label="${esc(T('img.aria', { n: s.im.length }))}">${icon('paperclip')}<span>${s.im.length}</span></button>` : '');
  const imgItemsOf = t => [...(t.imgs || []).map(name => ({ name, label: T('img.task') })),
    ...(t.subs || []).flatMap(s => (s.im || []).map(name => ({ name, label: plain(s.t) })))]; // the task's own, then each subtask's
  const imgRowHtml = (it, del, copy) => `<div class="arow" role="none"><button type="button" role="menuitem" data-img="${esc(it.name)}">${icon('image')}<span class="an">${esc(it.label)}</span><span class="ah">${esc(T('img.hint'))}</span></button>${copy ? `<button class="scopy" type="button" data-imgcopy="${esc(it.name)}" title="${esc(T('img.copy'))}" aria-label="${esc(T('img.copy'))}">${icon('copy')}</button>` : ''}${del ? `<button class="sub-del" type="button" data-imgdel="${esc(it.name)}" aria-label="${esc(T('img.del'))}">&times;</button>` : ''}</div>`;
  function imgPeek(host, anchor, items, { open, remove, copy, onClose } = {}) {
    const el = document.createElement('div');
    el.className = 'clist apop'; el.setAttribute('role', 'menu'); el.setAttribute('aria-label', T('img.sub'));
    el.innerHTML = items.map(it => imgRowHtml(it, !!remove, !!copy)).join('');
    anchor.setAttribute('aria-expanded', 'true');
    const api = underTab(host, anchor, el, 'att', fromLeave => { anchor.setAttribute('aria-expanded', 'false'); if (onClose) onClose(fromLeave); });
    el.addEventListener('click', async e => {
      e.stopPropagation();
      const c = e.target.closest('[data-imgcopy]'); // Q6b: that image → the clipboard (the editor's peek only)
      if (c) { if (copy) { const r = await copy(c.dataset.imgcopy); if (r && r.ok) copyFlash(c); else c.classList.add("bad"); } return; }
      const d = e.target.closest('[data-imgdel]');
      if (d) {
        await remove(d.dataset.imgdel);
        const row = d.closest('.arow'); if (row) row.remove();
        if (!el.querySelector('.arow')) api.close();
        return;
      }
      const b = e.target.closest('button[data-img]');
      if (!b) return;
      const r = await open(b.dataset.img), hint = b.querySelector('.ah');
      if (r && r.ok) api.close();
      else { b.classList.add('bad'); hint.textContent = T(r && r.reason === 'missing' ? 'img.missing' : 'att.fail'); }
    });
    setTimeout(() => { const f = el.querySelector('button[data-img]'); if (f && anchor.matches(':focus-visible')) f.focus(); }, 0);
    return api;
  }
  function attPeek(host, clip, t, { open, copy, openImg, onClose }) {
    const el = document.createElement('div');
    el.className = 'clist apop'; el.setAttribute('role', 'menu'); el.setAttribute('aria-label', T('att.title'));
    el.innerHTML = (t.att || []).map((a, i) => `<div class="arow" role="none"><button type="button" role="menuitem" data-i="${i}" title="${esc(a.name)}">${icon(attIcon(a))}<span class="an">${esc(a.name)}</span><span class="ah">${esc(attHint(a))}</span></button>${attCopyHtml(a, i)}</div>`).join('')
      + imgItemsOf(t).map(it => imgRowHtml(it)).join(''); // the task's images + its subtasks' follow the attachments (E2b)
    clip.setAttribute('aria-expanded', 'true');
    const api = underTab(host, clip, el, 'att', fromLeave => { clip.setAttribute('aria-expanded', 'false'); if (onClose) onClose(fromLeave); });
    el.addEventListener('click', async e => {
      e.stopPropagation();
      const c = e.target.closest('[data-attcopy]');
      if (c) { const a = t.att[+c.dataset.attcopy]; if (a && copy) { await copy(attCopyText(a)); copyFlash(c); } return; }
      const gi = e.target.closest('button[data-img]'); // an image row (E2b): opens the file, same feedback
      if (gi) {
        const r = openImg ? await openImg(gi.dataset.img) : null, hint = gi.querySelector('.ah');
        if (r && r.ok) api.close();
        else if (r) { gi.classList.add('bad'); hint.textContent = T(r.reason === 'missing' ? 'img.missing' : 'att.fail'); }
        return;
      }
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      const r = await open(+b.dataset.i);
      const hint = b.querySelector('.ah');
      if (r && r.copied) { b.classList.add('ok'); hint.textContent = T('att.copied'); setTimeout(() => api.close(), 1400); }
      else if (r && r.ok) api.close();
      else { b.classList.add('bad'); hint.textContent = T('att.fail'); }
    });
    setTimeout(() => { const f = el.querySelector('button[data-i]'); if (f && clip.matches(':focus-visible')) f.focus(); }, 0);
    return api;
  }

  // the subtask Copy button (owner 2026-10-05, pick D2; replaced copy-on-rest): an icon at the end of each subtask row
  const subCopyHtml = () => `<button class="scopy" type="button" data-subcopy title="${esc(T('sub.copy'))}" aria-label="${esc(T('sub.copy'))}">${icon('copy')}</button>`;
  // promote a subtask (owner 2026-12-16): ↥ on an open, unlinked subtask row; a pointer (to:) shows 🔗 = "now its own
  // task" (a click opens it); the promoted task shows "↳ from: parent" (a click opens the parent, × unlinks — editor only)
  const subUpHtml = s => (s.done || s.to ? '' : `<button class="sup" type="button" data-subup title="${esc(T('sub.promote'))}" aria-label="${esc(T('sub.promote'))}: ${esc(plain(s.t))}">${icon('arrowUpRight')}</button>`);
  const ptrMarkHtml = s => (s.to ? `<button class="sptr" type="button" data-ptr="${esc(s.to)}" title="${esc(T('sub.ptr'))}" aria-label="${esc(T('sub.ptr'))}">${icon('link')}</button>` : '');
  const fromHtml = (t, unlink) => (t.from ? `<span class="from-line"><button class="from-go" type="button" data-fromopen="${esc(t.from.id)}" data-file="${esc(t.from.file)}" title="${esc(T('from.open'))}">${icon('cornerDownRight')}<span class="from-t">${esc(T('from.label'))} ${inline(t.from.title)}</span></button>${unlink ? `<button class="from-x" type="button" data-unlink="${esc(t.uid || '')}" title="${esc(T('from.unlink'))}" aria-label="${esc(T('from.unlink'))}">${icon('x')}</button>` : ''}</span>` : '');
  // a subtask's description (owner 2026-11-08, N2): small muted italic lines right under its title, inside .st
  const subNotesHtml = s => (s && s.n && s.n.length ? s.n.map(n => `<span class="snote">${inline(n)}</span>`).join('') : '');
  // a click on it: copy that subtask as plain words (no bangs, no ** _ ~~ marks; its description lines follow the
  // title), the icon turns into a check
  async function subCopyClick(btn, copy) {
    const row = btn.closest('[data-sub]');
    if (!row) return;
    const notes = [...row.querySelectorAll('.snote')].map(n => n.textContent);
    await copy(notes.length ? [plain(row.dataset.sub), ...notes].join('\n') : plain(row.dataset.sub));
    copyFlash(btn);
  }
  // a subtask field that takes MULTIPLE lines (owner 2026-11-08, N2): Enter commits, Shift+Enter breaks the line, the
  // field grows with its text up to maxLines then scrolls inside. grow() also resets it after a programmatic clear.
  function multiField(ta, { onEnter, maxLines = 3 } = {}) {
    const grow = () => {
      const cs = getComputedStyle(ta), lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25; // 'normal' → NaN: never let it
      const max = lh * maxLines + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
    };
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onEnter(); } });
    ta.addEventListener('input', grow);
    grow();
    return { grow };
  }
  // multiline typed text → a subtask (N2): the first non-blank line (whitespace collapsed) is the title, the rest its description
  function splitSub(v) {
    const lines = String(v || '').split('\n').map(l => l.trim());
    const at = lines.findIndex(l => l);
    return { title: at < 0 ? '' : lines[at].replace(/\s+/g, ' ').trim(), notes: at < 0 ? [] : lines.slice(at + 1).filter(Boolean) };
  }

  // The formatting pop-up: select text in a task field → a small bar (B · I · S · U) above the selection; the same
  // marks on Ctrl+B / Ctrl+I / Ctrl+U / Ctrl+Shift+X. A mark toggles: applying it again removes it. Every change fires
  // 'input', so previews, autosave and auto-grow follow as if typed.
  const MARKS = { b: ['**', '**'], i: ['_', '_'], s: ['~~', '~~'], u: ['<u>', '</u>'] };
  function toggleMark(el, k) {
    const [open, close] = MARKS[k];
    let a = el.selectionStart, b = el.selectionEnd;
    const v = el.value;
    while (a < b && /\s/.test(v[a])) a++; // a mark hugs the words, never the spaces around them
    while (b > a && /\s/.test(v[b - 1])) b--;
    if (a === b) return false;
    const sel = v.slice(a, b);
    if (sel.length >= open.length + close.length && sel.startsWith(open) && sel.endsWith(close)) {
      const inner = sel.slice(open.length, sel.length - close.length);
      el.setRangeText(inner, a, b, 'select');
    } else if (v.slice(a - open.length, a) === open && v.slice(b, b + close.length) === close) {
      el.setRangeText(sel, a - open.length, b + close.length, 'select');
    } else {
      el.setRangeText(open + sel + close, a, b, 'end');
      el.setSelectionRange(a + open.length, b + open.length);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  let bar = null, barFor = null;
  function fmtBarEl() {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.className = 'fmtbar'; bar.setAttribute('role', 'toolbar'); bar.hidden = true;
    bar.innerHTML = [['b', '<b>B</b>'], ['i', '<i>I</i>'], ['s', '<s>S</s>'], ['u', '<u>U</u>']]
      .map(([k, g]) => `<button type="button" data-mark="${k}" tabindex="-1">${g}</button>`).join('');
    bar.addEventListener('pointerdown', e => e.preventDefault()); // keep the field's focus and selection
    bar.addEventListener('click', e => { const b = e.target.closest('[data-mark]'); if (b && barFor) { toggleMark(barFor, b.dataset.mark); place(barFor); } });
    document.body.appendChild(bar);
    return bar;
  }
  let lastPt = null;
  function place(el, pt) {
    const b = fmtBarEl();
    if (document.activeElement !== el || el.selectionStart === el.selectionEnd) { b.hidden = true; return; }
    barFor = el;
    const labels = { b: T('fmt.bold'), i: T('fmt.italic'), s: T('fmt.strike'), u: T('fmt.underline') };
    b.querySelectorAll('[data-mark]').forEach(x => { x.title = labels[x.dataset.mark]; x.setAttribute('aria-label', labels[x.dataset.mark]); });
    b.hidden = false;
    const r = el.getBoundingClientRect(), w = b.offsetWidth, h = b.offsetHeight;
    const p = pt || lastPt;
    let x = p && p.el === el ? p.x - w / 2 : r.left + 12;
    let y = p && p.el === el ? p.y - h - 12 : r.top - h - 6;
    if (y < 4) y = (p && p.el === el ? p.y : r.bottom) + 14; // no room above → below
    b.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
    b.style.top = y + 'px';
  }
  function fmtBar(el) {
    if (!el || el._fmt) return;
    el._fmt = true;
    el.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const mark = !e.shiftKey && k === 'b' ? 'b' : !e.shiftKey && k === 'i' ? 'i' : !e.shiftKey && k === 'u' ? 'u' : e.shiftKey && k === 'x' ? 's' : null;
      if (!mark) return;
      e.preventDefault();
      if (toggleMark(el, mark)) place(el);
    });
    el.addEventListener('pointerup', e => { lastPt = { el, x: e.clientX, y: e.clientY }; setTimeout(() => place(el, lastPt), 0); });
    el.addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift' || (e.ctrlKey && e.key.toLowerCase() === 'a')) { lastPt = null; place(el); } else if (!e.ctrlKey && !['Control', 'Meta', 'Alt'].includes(e.key)) fmtBarEl().hidden = true; }); // letting go of Ctrl after Ctrl+Shift+← must not hide the bar
    el.addEventListener('input', () => { if (el.selectionStart === el.selectionEnd) fmtBarEl().hidden = true; });
    el.addEventListener('blur', () => { if (barFor === el) fmtBarEl().hidden = true; });
    el.addEventListener('scroll', () => { if (barFor === el) fmtBarEl().hidden = true; });
  }

  function lateFlip(dateText, dueTs) {
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const late = T('isl.due.late', { n: Math.round((today0.getTime() - (dueTs - 12 * 3600e3)) / 864e5) });
    return `<span class="flip2" title="${esc(dateText + ' · ' + late)}"><span class="f-a">${esc(dateText)}</span><span class="f-b">${esc(late)}</span></span>`;
  }

  // Corner edit tab (owner pick "D", 2026-09-28): ONE floating "✎ Edit" tab per list. The caller shows it on the row the
  // pointer has RESTED on (its hoverSec dwell), so passing over rows on the way to another shows nothing. It floats over
  // the row's top edge, outside the row's own box, so it never takes layout width and never gets clipped by the row.
  // onDelete (tasks window only — the island never deletes) adds a trash tab beside Edit, same glass, same rest
  // Row tabs (owner 2026-10-05, demo pick A2): icon + WORD again, a little closer together, a darker shadow under
  // each so they read clearly over any row. Delete stays an icon (its word is the tooltip). Placed from the row's corner
  // inward: Now · Copy · Timer · Edit · Delete in the tasks window, Copy · Timer · Edit in the island.
  function editTab(host, { onEdit, onView, onStar, onDelete, onCopy, onCopyId, copyLabel, copyOpts, onTimer, timerOf, onTimerStop, onLeave, onEnter, onPrio, prioOf }) {
    const mk = (cls, html) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'etab ' + cls; b.tabIndex = -1; b.innerHTML = html; host.appendChild(b); return b; };
    // View │ Edit (owner 2026-11-22, the island): ONE pill — one surface, one shadow, one rim — holding two halves that
    // share the job (open this task: read it in the tasks window, or edit it), a hairline between them; only the half
    // under the pointer lights. Without onView, Edit is the usual single tab.
    let pair = null, tab, view = null;
    if (onView) {
      pair = document.createElement('div'); pair.className = 'etab etab-pair'; host.appendChild(pair);
      const half = (cls, ic) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ep ' + cls; b.tabIndex = -1; b.innerHTML = icon(ic) + '<span class="etab-t"></span>'; return b; };
      view = half('ep-view', 'eye'); tab = half('ep-edit', 'pencil');
      const sep = document.createElement('span'); sep.className = 'ep-sep'; sep.setAttribute('aria-hidden', 'true');
      pair.append(view, sep, tab);
    } else tab = mk('etab-edit', icon('pencil') + '<span class="etab-t"></span>');
    const del = onDelete ? mk('etab-ic etab-del', icon('trash')) : null;
    const star = onStar ? mk('etab-star', icon('star', 'etab-g') + '<span class="etab-t"></span>') : null; // quick Now (owner 2026-09-29)
    const copy = onCopy ? mk('etab-copy', '<span class="cw-fill" aria-hidden="true"></span>' + icon('copy') + '<span class="etab-t"></span>') : null;
    const timer = onTimer ? mk('etab-timer', icon('timer') + '<span class="etab-t"></span>') : null; // focus timer (#10)
    // Priority (owner 2026-11-11, the island): the word stays, the current bang rides beside it; a click steps ! → !! → !!! → none
    const prio = onPrio ? mk('etab-prio', '<span class="etab-t"></span><span class="etab-b"></span>') : null;
    const idTab = onCopyId ? mk('etab-id', icon('hash') + '<span class="etab-t"></span>') : null; // Copy ID (owner 2026-12-09, the tasks window)
    const tabs = [del, pair || tab, timer, copy, idTab, prio, star].filter(Boolean);
    const word = (b, w) => { b.querySelector('.etab-t').textContent = w; };
    let row = null, pop = null, hiddenAt = 0; // pop = the copy list or the running-timer pill hanging under a tab
    const place = () => {
      if (!row || !row.isConnected) { api.hide(); return; }
      const h = host.getBoundingClientRect(), b = row.getBoundingClientRect(), rtl = getComputedStyle(host).direction === 'rtl';
      // a row that isn't laid out yet (or scrolled out of the host) gets no tab — never park it somewhere else
      if (!b.height || b.bottom < h.top || b.top > h.bottom) { tabs.forEach(t => t.classList.remove('on')); return; }
      let edge = rtl ? b.left - h.left + 14 : h.right - b.right + 14;
      for (const t of tabs) { // the first sits at the corner; the rest line up just inside it
        t.style.top = Math.max(2, b.top - h.top - 12) + 'px';
        t.style.right = rtl ? '' : edge + 'px';
        t.style.left = rtl ? edge + 'px' : '';
        edge += t.offsetWidth + 4;
      }
    };
    const paintTimer = () => {
      if (!timer || !row) return;
      const tm = timerOf ? timerOf(row) : null;
      timer.classList.toggle('timing', !!tm);
      word(timer, tm ? timerLeft(tm) : T('etab.timer')); // a running timer shows its time left on the tab
      const tl = tm ? T('timer.chipTitle', { t: '', left: timerLeft(tm) }).replace(/^\W+/, '') : T('etab.timerTitle');
      timer.title = tm ? T('timer.on') : T('etab.timerTitle'); timer.setAttribute('aria-label', tm ? T('timer.on') : tl);
    };
    const closePop = () => { if (pop) { const p = pop; pop = null; p.close(); } };
    const api = {
      show(r, label) {
        if (row !== r) closePop();
        row = r;
        word(tab, T('etab.label')); tab.title = label; tab.setAttribute('aria-label', label);
        if (view) { word(view, T('etab.view')); view.title = T('etab.viewTitle'); view.setAttribute('aria-label', T('etab.viewTitle')); }
        if (del) { const dl = T('etab.del'); del.title = dl; del.setAttribute('aria-label', dl); }
        if (star) api.setNow(r.classList.contains('is-now'));
        paintTimer();
        if (prio) { const p = (prioOf && prioOf(r)) || ''; word(prio, T('etab.prio')); const b = prio.querySelector('.etab-b'); b.textContent = p; b.className = 'etab-b' + (p ? ' ' + bangCls(p) : ''); prio.title = T('prio.click'); prio.setAttribute('aria-label', T('prio.click')); }
        if (copy) { word(copy, T('etab.copy')); const cl = copyLabel ? copyLabel() : T('etab.copy'); copy.title = cl; copy.setAttribute('aria-label', cl); }
        if (idTab) { word(idTab, T('etab.id')); idTab.title = T('ed.copyId'); idTab.setAttribute('aria-label', T('ed.copyId')); }
        tabs.forEach(t => t.classList.add('on')); place();
      },
      hide() { closePop(); if (row) hiddenAt = performance.now(); row = null; tabs.forEach(t => t.classList.remove('on')); },
      // the click guard (owner 2026-10-06, H6): a click this soon after the tabs hid was meant for a tab, not the row
      justHid: () => performance.now() - hiddenAt < 300,
      // lock (owner pick H-B): while a pop (copy list, timer pill or dial) is open, other rows can't take the hover
      busy: () => !!pop || dialIsOpen(),
      place,
      setNow(now) {
        if (!star) return;
        star.querySelector('.etab-g').classList.toggle('filled', now); // ★ filled = it is Now, ☆ outline = make it Now
        word(star, T(now ? 'etab.notNow' : 'etab.now'));
        star.classList.toggle('now', now);
      },
      get row() { return row; },
      get timerTab() { return timer; },
      owns: el => !!el && el.nodeType === 1 && (tabs.some(t => t.contains(el)) || !!(pop && pop.el.contains(el)))
    };
    const leftAll = n => !(row && row.contains(n)) && !api.owns(n);
    let openPill = () => {};
    const popClosed = () => { pop = null; if (row && !row.matches(':hover') && onLeave) onLeave(); };
    // ---- Copy (#5, owner pick E1; C1 2026-10-06): rest on the tab — L2 "in" 0.5 s, the accent fills it meanwhile — and a
    // small list drops below it: Subtasks (open only · all) · Day (today · all days) · Format (Markdown · plain). The list only
    // sets the choices; the TAB copies (a click, with the list open or not).
    const L2_IN = 500;
    if (copy && copyOpts) {
      let inT = null;
      copy.addEventListener('pointerenter', () => {
        if (pop && pop.kind === 'copy') { pop.hold(); return; }
        if (!row) return;
        copy.classList.remove('filling'); void copy.offsetWidth; copy.classList.add('filling');
        clearTimeout(inT);
        inT = setTimeout(() => { copy.classList.remove('filling'); if (row && !(pop && pop.kind === 'copy')) { closePop(); pop = copyListOpen(host, copy, { opts: copyOpts.get(), onPick: (k, v) => copyOpts.set(k, v), onClose: popClosed }); } }, L2_IN);
      });
      copy.addEventListener('pointerleave', e => { clearTimeout(inT); copy.classList.remove('filling'); if (pop && pop.kind === 'copy' && !pop.el.contains(e.relatedTarget)) pop.later(); });
    }
    const flashCopied = () => {
      const swap = n => { const old = copy.querySelector('svg.ic'); if (old) old.outerHTML = icon(n); };
      swap('check'); word(copy, T('etab.copied').replace(/\s*✓$/, '')); copy.classList.add('done'); place(); // the icon is the check already; re-line the tabs for the new width
      setTimeout(() => { swap('copy'); word(copy, T('etab.copy')); copy.classList.remove('done'); if (row) place(); }, 1100);
    };
    const doCopy = async r => { const ok = await onCopy(r); if (ok !== false && copy) flashCopied(); return ok; };
    // ---- Timer: not running → a click opens the arc dial; running → hovering (or clicking) the tab shows the pill
    // (ring · time left · Stop), owner pick F1. Both close 1 s after the pointer leaves.
    if (timer) {
      let inT = null;
      openPill = () => {
        const tm = row && timerOf ? timerOf(row) : null;
        if (!tm || (pop && pop.kind === 'pill')) return;
        closePop();
        pop = timerPill(host, timer, tm, { onStop: () => onTimerStop && onTimerStop(), onClose: popClosed });
      };
      timer.addEventListener('pointerenter', () => {
        if (pop && pop.kind === 'pill') { pop.hold(); return; }
        clearTimeout(inT); inT = setTimeout(openPill, L2_IN); // L2 "in", like Copy
      });
      timer.addEventListener('pointerleave', e => { clearTimeout(inT); if (pop && pop.kind === 'pill' && !pop.el.contains(e.relatedTarget)) pop.later(); });
    }
    tab.addEventListener('click', e => { e.stopPropagation(); if (row) onEdit(row); });
    if (view) {
      view.addEventListener('click', e => { e.stopPropagation(); if (row) onView(row); });
      // the pill's hit skirt (Q7) belongs to the pill, not a half: a click there goes to the nearer half
      pair.addEventListener('click', e => {
        if (e.target !== pair || !row) return;
        e.stopPropagation();
        const v = view.getBoundingClientRect();
        (getComputedStyle(pair).direction === 'rtl' ? e.clientX >= v.left : e.clientX <= v.right) ? onView(row) : onEdit(row);
      });
    }
    if (prio) prio.addEventListener('click', e => { e.stopPropagation(); if (row) onPrio(row); });
    if (del) del.addEventListener('click', e => { e.stopPropagation(); if (row) onDelete(row); });
    if (star) star.addEventListener('click', e => { e.stopPropagation(); if (row) onStar(row); });
    if (timer) timer.addEventListener('click', e => {
      e.stopPropagation();
      if (!row) return;
      if (timerOf && timerOf(row)) { openPill(); return; } // running: the pill, not a new dial
      closePop(); onTimer(row, timer);
    });
    // H2 fix (2026-10-06): take the row BEFORE closing the list — closing it can hide the tabs and drop the row
    if (copy) copy.addEventListener('click', async e => { e.stopPropagation(); const r = row; if (!r) return; const p = pop && pop.kind === 'copy' ? pop : null; const ok = await doCopy(r); if (ok === false) copy.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(0)' }], { duration: 240 }); else if (p) setTimeout(() => p.close(), 380); });
    if (idTab) idTab.addEventListener('click', async e => {
      e.stopPropagation();
      const r = row; if (!r) return;
      if (await onCopyId(r) === false) { idTab.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(0)' }], { duration: 240 }); return; }
      word(idTab, T('etab.copied').replace(/\s*✓$/, '')); idTab.classList.add('done'); place();
      setTimeout(() => { word(idTab, T('etab.id')); idTab.classList.remove('done'); if (row) place(); }, 1100);
    });
    tabs.forEach(t => t.addEventListener('mouseleave', e => { if (row && leftAll(e.relatedTarget) && !pop && onLeave) onLeave(); }));
    tabs.forEach(t => t.addEventListener('mouseenter', () => { if (onEnter) onEnter(); })); // back on the tabs: the row's grace stops
    return api;
  }


  // Apple-style time wheel (owner 2026-09-28: "interactive, not only typing"). Clicking an HH:MM text field opens a
  // small popover with two snapping wheels (hours 00–23 · minutes 00–59) under it; the field stays typeable (a valid
  // typed time turns the wheels). The 3-D curl is a scroll-driven animation (compositor, no JS per frame); a wheel settling
  // commits: the field gets the value + 'input' and 'change' (settings autosave / onboarding listen to those). Esc, Enter,
  // a click outside or leaving the field closes it.
  // Owner 2026-10-10: the wheels LOOP (… 58 59 00 01 …) and scroll faster. Each column holds TW_COPIES copies of its
  // numbers; after a settle it jumps (instantly, same picture) back to the middle copy, so it never reaches an end. The
  // mouse wheel moves a TARGET row: deltas add up (TW_DELTA per row, so a mouse notch ≈ 2 rows and a touchpad glides),
  // and notches that come fast (under TW_FAST ms apart) count double.
  const TW_ROW = 32, TW_COPIES = 5, TW_DELTA = 50, TW_FAST = 90;
  let twOpen = null; // the one open wheel: { input, pop, close }
  function timeWheel(input) {
    if (!input || input.dataset.wheel) return;
    input.dataset.wheel = '1';
    input.setAttribute('aria-haspopup', 'dialog');
    const col = (n, label) => `<div class="tw-col" tabindex="0" role="listbox" aria-label="${label}" data-n="${n}"><div class="tw-pad"></div>${
      Array.from({ length: n * TW_COPIES }, (_, i) => `<div class="tw-item" role="option" data-i="${i}">${String(i % n).padStart(2, '0')}</div>`).join('')}<div class="tw-pad"></div></div>`;
    function open() {
      if (twOpen && twOpen.input === input) return;
      if (twOpen) twOpen.close();
      const pop = document.createElement('div');
      pop.className = 'twheel'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', T('tw.aria'));
      pop.innerHTML = `<div class="tw-band" aria-hidden="true"></div>${col(24, T('tw.hours'))}<span class="tw-sep" aria-hidden="true">:</span>${col(60, T('tw.minutes'))}`;
      document.body.appendChild(pop);
      const [hc, mc] = pop.querySelectorAll('.tw-col');
      // anchor to the field (the popover grows out of it): below, or above when there's no room; end-aligned
      const rc = input.getBoundingClientRect(), ph = pop.offsetHeight, pw = pop.offsetWidth;
      const below = rc.bottom + 6 + ph <= innerHeight - 8;
      pop.style.top = (below ? rc.bottom + 6 : Math.max(8, rc.top - 6 - ph)) + 'px';
      pop.style.left = Math.max(8, Math.min(innerWidth - pw - 8, rc.right - pw)) + 'px';
      pop.style.transformOrigin = (below ? 'top ' : 'bottom ') + (rc.right - pw >= 8 ? 'right' : 'left');
      const cur = normTime(input.value) || '09:00';
      const N = c => +c.dataset.n, rowOf = c => Math.round(c.scrollTop / TW_ROW);
      const goRow = (c, i, smooth) => { c._tw = Math.max(0, Math.min(N(c) * TW_COPIES - 1, i)); c.scrollTo({ top: c._tw * TW_ROW, behavior: smooth ? 'smooth' : 'instant' }); };
      // the row showing value v nearest to where the column is now (so typing 00 after 59 turns forward, not 59 rows back)
      const setCol = (c, v, smooth) => { const n = N(c), at = c._tw != null ? c._tw : 2 * n + v; goRow(c, at + (((v - at) % n) + n + Math.floor(n / 2)) % n - Math.floor(n / 2), smooth); };
      goRow(hc, 2 * 24 + +cur.slice(0, 2)); goRow(mc, 2 * 60 + +cur.slice(3, 5));
      const recenter = c => { const n = N(c), i = rowOf(c); if (i < n || i >= (TW_COPIES - 1) * n) goRow(c, 2 * n + (i % n)); else c._tw = i; };
      const commit = () => {
        recenter(hc); recenter(mc);
        const v = String(rowOf(hc) % 24).padStart(2, '0') + ':' + String(rowOf(mc) % 60).padStart(2, '0');
        if (v === normTime(input.value)) return;
        input.value = v;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      for (const c of [hc, mc]) {
        c.addEventListener('scrollend', commit);
        let acc = 0, lastWheel = 0;
        c.addEventListener('wheel', e => {
          e.preventDefault();
          const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; // line mode → pixels
          acc += px * (e.timeStamp - lastWheel < TW_FAST ? 2 : 1); lastWheel = e.timeStamp;
          const steps = Math.trunc(acc / TW_DELTA);
          if (!steps) return;
          acc -= steps * TW_DELTA;
          goRow(c, (c._tw != null ? c._tw : rowOf(c)) + steps, true);
        }, { passive: false });
        c.addEventListener('click', e => { const it = e.target.closest('.tw-item'); if (it) goRow(c, +it.dataset.i, true); });
        c.addEventListener('keydown', e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); goRow(c, (c._tw != null ? c._tw : rowOf(c)) + (e.key === 'ArrowDown' ? 1 : -1), true); }
          else if (e.key === 'ArrowRight' && c === hc) { e.preventDefault(); mc.focus(); }
          else if (e.key === 'ArrowLeft' && c === mc) { e.preventDefault(); hc.focus(); }
        });
      }
      const onType = () => { const v = normTime(input.value); if (v) { setCol(hc, +v.slice(0, 2), true); setCol(mc, +v.slice(3, 5), true); } };
      input.addEventListener('input', onType);
      const outside = e => { if (!pop.contains(e.target) && e.target !== input) close(); };
      const keys = e => { if (e.key === 'Escape' || e.key === 'Enter') { if (e.key === 'Escape') e.stopPropagation(); close(); if (document.activeElement !== input) input.focus(); } };
      const leave = () => setTimeout(() => { if (!pop.contains(document.activeElement) && document.activeElement !== input) close(); }, 0);
      document.addEventListener('pointerdown', outside, true);
      pop.addEventListener('keydown', keys); input.addEventListener('keydown', keys);
      pop.addEventListener('focusout', leave); input.addEventListener('blur', leave);
      requestAnimationFrame(() => pop.classList.add('on'));
      function close() {
        if (!twOpen || twOpen.pop !== pop) return;
        twOpen = null;
        document.removeEventListener('pointerdown', outside, true);
        input.removeEventListener('input', onType); input.removeEventListener('keydown', keys); input.removeEventListener('blur', leave);
        input.setAttribute('aria-expanded', 'false');
        pop.classList.remove('on');
        setTimeout(() => pop.remove(), 200); // leaves the way it came (scale back into the field)
      }
      twOpen = { input, pop, close };
      input.setAttribute('aria-expanded', 'true');
    }
    input.addEventListener('pointerdown', () => { if (!input.disabled) open(); });
    input.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); open(); } });
  }

  // the green Update pill (island + tasks window): shown only while a newer release exists; tooltip names the version
  // the green pill (owner 2026-10-01): hidden while the new version downloads; "Restart to update" once it's ready
  function renderUpdate(btn, update) {
    if (!btn) return;
    btn.hidden = !update || update.status === 'downloading';
    if (btn.hidden) return;
    const ready = update.status === 'ready';
    const label = btn.querySelector('[data-i18n]') || btn;
    label.textContent = T(ready ? 'upd.restart' : 'upd.label');
    const tip = T(ready ? 'upd.readyTitle' : 'upd.title', { v: update.version });
    btn.title = tip; btn.setAttribute('aria-label', tip);
  }
  // theme color + text sizes from settings (every window calls this with each snapshot's settings)
  const ACCENTS = ['blue', 'violet', 'teal', 'pink', 'graphite'], BG_THEMES = ['mist', 'dusk', 'lagoon', 'bloom', 'dune', 'dot', 'kraft'], PAPER = ['dot', 'kraft'], SIZE_K = [0.78, 0.85, 0.94, 1.02, 1.15, 1.28]; // owner 2026-10-18: every step one notch smaller (×0.85; was 0.92…1.5)
  function applyTheme(s) {
    if (!s) return;
    const r = document.documentElement, a = ACCENTS.includes(s.accent) ? s.accent : 'blue';
    if (a === 'blue') delete r.dataset.accent; else r.dataset.accent = a;
    r.dataset.bg = BG_THEMES.includes(s.islandTheme) ? s.islandTheme : 'mist'; // island theme → the tasks window's color field too
    // Paper knobs (owner 2026-10-18): THEMES.attrs → data-hand / data-hand-ar / data-pattern / data-shade-l / data-shade-d
    // (tokens.css); null = a glass theme: none of them apply.
    const ta = window.THEMES ? window.THEMES.attrs(s) : null;
    if (ta) {
      r.dataset.hand = ta.hand; r.dataset.handAr = ta.handAr; r.dataset.pattern = ta.pattern;
      if (ta.shadeL === 'alt') r.dataset.shadeL = 'alt'; else delete r.dataset.shadeL;
      if (ta.shadeD === 'alt') r.dataset.shadeD = 'alt'; else delete r.dataset.shadeD;
    } else { delete r.dataset.hand; delete r.dataset.handAr; delete r.dataset.pattern; delete r.dataset.shadeL; delete r.dataset.shadeD; }
    // Material (owner 2026-10-10): frosted = Apple's classic vibrancy (tokens.css / window.css / island.css [data-material]).
    // Notebook paper wears it too (owner 2026-10-10): no glass there, but the flat Apple controls apply — and paper is never glossy.
    if (s.material === 'frosted' || ta) r.dataset.material = 'frosted'; else delete r.dataset.material;
    r.style.setProperty('--ui-k', SIZE_K[s.labelSize] ?? 1);
    r.style.setProperty('--task-k', SIZE_K[s.taskSize] ?? 1);
    // Glass (0 = solid, 1–4): the scene + glass panels in every window that paints a scene (.ambient: tasks, editor, share).
    // The chrome never goes as clear as the island's — it sits over text you read.
    const g = Number.isInteger(s.glassLevel) ? s.glassLevel : 3;
    r.classList.toggle('glass-on', g > 0 && !!document.querySelector('.ambient') && !PAPER.includes(r.dataset.bg)); // paper is never glass
    const paper = PAPER.includes(r.dataset.bg); // notebook paper: the panels are solid paper too
    r.style.setProperty('--g-chrome', paper ? 1 : [1, 0.8, 0.66, 0.54, 0.42][g] ?? 0.54);
    // the reading panels follow the same Glass steps as the island (Solid · 20 · 35 · 50 · 65 % of the scene through);
    // the last value = tokens.css --sheet, the contrast gate's worst case
    r.style.setProperty('--g-sheet', paper ? 1 : [1, 0.76, 0.62, 0.5, 0.38][g] ?? 0.5);
    // the scene behind the window follows the same steps (owner 2026-09-28: "relative to the transparency selected"):
    // the clearest step shows --scene-a in full (what the contrast gate checks), frostier steps show less of it
    r.style.setProperty('--scene-k', [0, 0.55, 0.7, 0.85, 1][g] ?? 0.85);
  }
  // linked ("shadow") task mark (owner 2026-10-10): a link icon on the shadow AND on the linked original; the tooltip says
  // where it lives and where else it shows. Glyph only (core #8).
  function linkMarkHtml(t) {
    const home = t.shadow ? t.home : t.file, also = t.shadow ? (home === 'work' ? 'personal' : 'work') : t.linked;
    if (!also) return '';
    const name = n => T(n === 'work' ? 'win.tab.work' : 'win.tab.personal'), tip = T('link.mark', { n: name(also), h: name(home) });
    return `<span class="lmark" title="${esc(tip)}" aria-label="${esc(tip)}">${icon('link')}</span>`;
  }
  // The task icon picker (owner 2026-10-15; 76 icons + search, 2026-10-17; 146 since 2026-11-11): a solid grid (the copy list’s material)
  // under the anchor — groups from lib/task-icons.js, a live search field on top, "No icon" at the bottom. One click
  // picks; the field’s Enter picks the first visible icon, arrows move over the VISIBLE icons (6 columns, ArrowUp
  // from the first row returns to the field), Esc / a click outside closes. It lives inside the side panel (when the
  // anchor is in it), so the panel never reads a pick as a click outside.
  let pickOpen = null, recentMem = null; // recentMem: in-memory Recent fallback when localStorage is blocked (M6)
  const readRecent = () => { try { return JSON.parse(localStorage.getItem('icons.recent')) || null; } catch (e) { return null; } };
  const writeRecent = s => { try { localStorage.setItem('icons.recent', JSON.stringify(s)); } catch (e) {} };
  function iconPicker(anchor, { current = null, onPick, title = '', usedIcons = null } = {}) {
    if (pickOpen) pickOpen.close();
    const host = anchor.closest('#side') || document.body;
    const el = document.createElement('div');
    el.className = 'clist ipick'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', T('ti.pick'));
    const label = i => esc(i[LANG === 'ar' ? 'ar' : 'en']);
    // Suggested + Recent (owner 2026-11-11): everything here is computed ONCE, on open — never per keystroke.
    // Recent lives in localStorage ('icons.recent' = { list, counts }); missing → seeded from the icons already in
    // use; broken / blocked storage → memory (recentMem). No ICON_SUGGEST (window that didn't load it) → no rows.
    let st = readRecent() || recentMem;
    if (!st && window.ICON_SUGGEST) { st = window.ICON_SUGGEST.seed(usedIcons || []); recentMem = st; writeRecent(st); }
    const sug = window.ICON_SUGGEST ? window.ICON_SUGGEST.suggest(title, TASK_ICON_FLAT, { counts: (st && st.counts) || {}, recent: (st && st.list) || [], n: 3 }) : [];
    const rec = ((st && st.list) || []).filter(n => TASK_ICON_BY.has(n)); // only names still in the set
    const qRow = (names, key) => `<div class="ip-row"><span class="ip-rl">${esc(T(key))}</span>${names.map(n => {
      const l = label(TASK_ICON_BY.get(n));
      return `<button type="button" class="ip-b ip-qb${n === current ? ' sel' : ''}" data-pick="${n}" title="${l}" aria-label="${l}" aria-pressed="${n === current}">${taskIcon(n)}</button>`;
    }).join('')}</div>`;
    const topHtml = (sug.length || rec.length) ? `<div class="ip-top">${sug.length ? qRow(sug, 'ti.suggested') : ''}${rec.length ? qRow(rec, 'ti.recent') : ''}</div>` : '';
    el.innerHTML = `<input type="text" class="ip-q" spellcheck="false" autocomplete="off" placeholder="${esc(T('ti.search'))}" aria-label="${esc(T('ti.search'))}">` + topHtml // search stays on top (owner 2026-11-11), then Suggested / Recent
      + `<div class="ip-list">${TASK_ICON_SET.map(g => `<div class="ip-g"><div class="ip-h">${esc(g[LANG === 'ar' ? 'ar' : 'en'])}</div><div class="ip-grid">${g.icons.map(i =>
        `<button type="button" class="ip-b${i.n === current ? ' sel' : ''}" data-pick="${i.n}" data-hay="${esc((i.n + ' ' + i.en + ' ' + i.ar + ' ' + i.k).toLowerCase())}" title="${label(i)}" aria-label="${label(i)}" aria-pressed="${i.n === current}">${taskIcon(i.n)}</button>`).join('')}</div></div>`).join('')}`
        + `<div class="ip-empty" hidden>${esc(T('ti.noMatch'))}</div></div>`
      + `<button type="button" class="ip-none" data-pick=""${current ? '' : ' disabled'}>${esc(T('ti.none'))}</button>`;
    host.appendChild(el);
    // under the anchor (above it when there is no room below), kept inside the host; RTL lines up with the anchor’s right edge
    const hb = host === document.body ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : host.getBoundingClientRect();
    const ab = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, rtl = getComputedStyle(host).direction === 'rtl';
    let x = rtl ? ab.right - w : ab.left; x = Math.max(hb.left + 8, Math.min(hb.right - w - 8, x));
    let y = ab.bottom + 6; if (y + h > hb.bottom - 8) y = Math.max(hb.top + 8, ab.top - h - 6);
    el.style.left = (x - hb.left) + 'px'; el.style.top = (y - hb.top) + 'px';
    if (host === document.body) el.style.position = 'fixed';
    const q = el.querySelector('.ip-q'), empty = el.querySelector('.ip-empty'), ipTop = el.querySelector('.ip-top');
    // grid buttons only: the quick rows' .ip-b never join the filter or the 6-column arrow navigation (M6)
    const btns = [...el.querySelectorAll('.ip-grid .ip-b')], groups = [...el.querySelectorAll('.ip-g')];
    // live search: every typed word (split on spaces, case-insensitive; Arabic compared as typed) hits n + en + ar + k
    const filter = () => {
      const words = q.value.toLowerCase().split(' ').filter(Boolean);
      if (ipTop) ipTop.hidden = q.value !== ''; // typing hides Suggested / Recent; clearing the field brings them back
      let any = false;
      for (const b of btns) { const on = words.every(w => b.dataset.hay.includes(w)); b.hidden = !on; if (on) any = true; }
      for (const g of groups) g.hidden = !g.querySelector('.ip-b:not([hidden])');
      empty.hidden = any;
    };
    q.addEventListener('input', filter);
    q.focus({ preventScroll: true });
    anchor.setAttribute('aria-expanded', 'true');
    const outside = e => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
    function close() {
      if (!el.isConnected) return;
      document.removeEventListener('pointerdown', outside, true);
      anchor.setAttribute('aria-expanded', 'false'); pickOpen = null;
      el.classList.add('out'); setTimeout(() => el.remove(), 140);
    }
    document.addEventListener('pointerdown', outside, true);
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-pick]');
      if (!b || b.disabled) return;
      e.stopPropagation(); close(); anchor.focus({ preventScroll: true });
      const nm = b.dataset.pick;
      if (nm && window.ICON_SUGGEST) { st = window.ICON_SUGGEST.remember(st, nm); recentMem = st; writeRecent(st); } // a real pick feeds Recent
      if (onPick) onPick(nm || null);
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus({ preventScroll: true }); return; }
      const vis = btns.filter(b => !b.hidden), i = vis.indexOf(document.activeElement);
      if (document.activeElement === q) {
        if (e.key === 'Enter') { e.preventDefault(); if (vis[0]) vis[0].click(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); if (vis[0]) vis[0].focus(); }
        return;
      }
      const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 6, ArrowUp: -6 }[e.key];
      if (i >= 0 && step) {
        e.preventDefault();
        if (e.key === 'ArrowUp' && i < 6) q.focus();
        else vis[Math.max(0, Math.min(vis.length - 1, i + step))].focus();
      }
    });
    pickOpen = { el, close };
    return pickOpen;
  }

  // phases (owner 2026-10-29): a #phase subtask (s.ph) keeps its steps (s.under = its uid) right under it. Snapshot subs
  // (note order) → units [{ head, steps }]; a step whose phase is gone stands as its own unit. `order` sorts the heads
  // and the steps of each unit (stable), so every window keeps its own rule (island: importance, editor: open first).
  function subUnits(subs, order = a => a) {
    const units = [], byUid = new Map();
    for (const s of subs || []) {
      const u = s.under && byUid.get(s.under);
      if (u) u.steps.push(s);
      else { const unit = { head: s, steps: [] }; units.push(unit); if (s.uid) byUid.set(s.uid, unit); }
    }
    for (const u of units) u.steps = order(u.steps);
    const heads = order(units.map(u => u.head));
    return heads.map(h => units.find(u => u.head === h));
  }
  // the classes a subtask row wears: ph = a phase (its own hue), substep = sits under one (indented)
  const subCls = s => (s.ph ? ' ph' : '') + (s.under ? ' substep' : '');

  // ---- subtask reorder (R5, owner 2026-10-30: "the position decides") ----
  // rows = ONE task's subtask rows in screen order (each has data-sub and the subCls classes); target = the row under
  // the pointer; drag = { title, ph }. Returns where it lands — { before, under, mark } for reorderSubtask (before = the
  // title it lands in front of, null = end of its group; under = the phase it joins, null = first level) — or null.
  // A gap between a phase's steps = a step there; between first-level rows = first level. A phase's lower part (below
  // 35 %) = the end of that phase; a dragged phase only ever lands between first-level units (it carries its steps).
  function subDropPlan(rows, target, y, drag) {
    const i = rows.indexOf(target);
    if (i < 0 || !drag) return null;
    const isPh = el => el.classList.contains('ph'), isStep = el => el.classList.contains('substep');
    const r = target.getBoundingClientRect(), f = (y - r.top) / (r.height || 1);
    if (isPh(target) && !drag.ph && f >= 0.35) return target.dataset.sub === drag.title ? null : { before: null, under: target.dataset.sub, mark: { row: target, side: 'into' } };
    let k = f < (isPh(target) && !drag.ph ? 0.35 : 0.5) ? i : i + 1; // the gap: it lands in front of rows[k]
    if (drag.ph) while (k < rows.length && isStep(rows[k])) k++;
    const next = rows[k] || null;
    let under = null;
    if (!drag.ph && next && isStep(next)) { for (let j = k; j >= 0; j--) if (isPh(rows[j])) { under = rows[j].dataset.sub; break; } }
    return { before: next ? next.dataset.sub : null, under, mark: next ? { row: next, side: 'above' } : { row: rows[rows.length - 1], side: 'below' } };
  }
  function paintSubMark(prev, mark) { // the reorder line (above / below a row) or the phase light; returns what to clear next time
    if (prev) prev.row.classList.remove('sub-above', 'sub-below', 'drop-into');
    if (mark) mark.row.classList.add(mark.side === 'into' ? 'drop-into' : 'sub-' + mark.side);
    return mark;
  }

  // ---- done glide (R8, owner 2026-10-30, pick B "Glide to its place", demo design-demos/done-motion.html) ----
  // A ticked subtask: its [x] lands and a pen line crosses it (200 ms), `work()` writes + re-renders, then every subtask
  // row in `scope` slides from where it was to where the new order put it (280 ms) — a done step glides to the end of
  // its phase, a done row to the end of the list. Rows are matched by key (task + title + nth), never by element:
  // renderers morph or replace rows. A row that went out of sight (the island's folded "N done") leaves as a ghost that
  // slides onto `fold()` (the element it went into) and fades. `scope` must outlive the re-render. Reduced motion: no pen sweep, no glide — the re-render alone.
  const subKey = el => { const host = el.closest('[data-id], [data-card]'); return (el.dataset.parent || (host && (host.dataset.id || host.dataset.card)) || '') + '\u0001' + el.dataset.sub; };
  function keyedRows(scope, sel) {
    const seen = new Map(), out = new Map();
    for (const el of scope.querySelectorAll(sel)) { const k = subKey(el), n = seen.get(k) || 0; seen.set(k, n + 1); out.set(k + '\u0001' + n, el); }
    return out;
  }
  async function glideTick(scope, row, work, { sel = '[data-sub]', fold = null, gone = el => !el.offsetParent } = {}) {
    const M = window.Motion, still = M.reduced;
    const before = keyedRows(scope, sel), first = new Map();
    let mine = null;
    for (const [k, el] of before) { if (!gone(el)) first.set(k, el.getBoundingClientRect()); if (el === row) mine = k; }
    const ticking = !row.classList.contains('done');
    let ghost = null;
    if (ticking && !still) {
      const sb = row.querySelector('.sb'); if (sb) sb.textContent = '[x]';
      const st = row.querySelector('.st');
      if (st) { st.classList.add('striking'); await M.play(st, [{ backgroundSize: '0% 1.5px' }, { backgroundSize: '100% 1.5px' }], { duration: 200 }); }
      if (fold) { ghost = row.cloneNode(true); ghost.removeAttribute('data-sub'); } // in case it folds out of sight
    }
    await work();
    if (still) return;
    const after = keyedRows(scope, sel);
    for (const [k, el] of after) {
      const f = first.get(k);
      if (gone(el)) continue;
      if (!f) { M.play(el, [{ opacity: 0 }, { opacity: getComputedStyle(el).opacity }], { duration: 200, fill: 'none' }); continue; }
      const dy = f.top - el.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) M.play(el, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 280, easing: M.EASE_IN_OUT, fill: 'none' });
    }
    const land = mine && after.get(mine), onto = fold && fold();
    if (ghost && onto && first.get(mine) && (!land || gone(land))) { // gone into the fold: a ghost slides onto it
      const f = first.get(mine), to = onto.getBoundingClientRect();
      ghost.style.cssText = `position:fixed;left:${f.left}px;top:${f.top}px;width:${f.width}px;margin:0;pointer-events:none;z-index:40;opacity:.42`;
      document.body.appendChild(ghost);
      await M.play(ghost, [{ transform: 'none', opacity: 0.42 }, { transform: `translateY(${to.top - f.top}px)`, opacity: 0 }], { duration: 280, easing: M.EASE_IN_OUT });
      ghost.remove();
    }
  }

  // ---- pointer drag (R1, 2026-10-30) ----
  // Native HTML5 drag was cancelled by the Windows drag loop on the owner's PC unless it started on a button; pointer
  // events never enter that loop. Press, move 5 px, and a lifted copy of the row (.drag-ghost) follows the pointer.
  // opts: start(el) → the row element to carry (or null: no drag), over(el, x, y), drop(el, x, y) → promise,
  // clean() (always last), scroller (edge-scrolls while held near its top/bottom; default el), wrap (a class for an
  // element around the copy, so container-scoped styles like `.subs-list li` still dress it), skip (no drag from here).
  function pointerDrag(el, opts) {
    const START_PX = 5, EDGE = 44, scroller = opts.scroller || el;
    let press = null, ghost = null, src = null, off = null, last = null, raf = 0, eatClick = false;
    const blank = n => { n.removeAttribute('id'); for (const a of ['data-id', 'data-sub', 'data-chk', 'data-key', 'tabindex', 'draggable']) n.removeAttribute(a); };
    function lift() {
      src = opts.start(press.el);
      if (!src) return false;
      const r = src.getBoundingClientRect();
      // the copy hangs just BELOW the pointer (same x grip), so the landing line under the pointer stays in view
      off = { x: press.x - r.left, y: -12 };
      const sel = window.getSelection && window.getSelection(); if (sel) sel.removeAllRanges(); // the press may have begun a text selection
      const copy = src.cloneNode(true);
      blank(copy); copy.querySelectorAll('*').forEach(blank); copy.classList.remove('dwelt', 'open', 'dragging');
      ghost = document.createElement('div');
      ghost.className = 'drag-ghost' + (opts.ghostCls ? ' ' + opts.ghostCls(src) : '');
      ghost.style.width = r.width + 'px';
      if (opts.wrap) { const w = document.createElement(opts.wrap.tag || 'div'); w.className = opts.wrap.cls; w.appendChild(copy); ghost.appendChild(w); } else ghost.appendChild(copy);
      document.body.appendChild(ghost);
      src.classList.add('dragging');
      document.body.classList.add('pdrag');
      return true;
    }
    const place = (x, y) => { ghost.style.transform = `translate(${Math.round(x - off.x)}px, ${Math.round(y - off.y)}px)`; };
    function tick() { // edge scroll while held near the top / bottom, then re-test what is under the pointer
      raf = 0;
      if (!ghost || !last) return;
      const lr = scroller.getBoundingClientRect();
      const d = last.y < lr.top + EDGE ? -1 : last.y > lr.bottom - EDGE ? 1 : 0;
      if (d) { scroller.scrollTop += d * 12; opts.over(document.elementFromPoint(last.x, last.y), last.x, last.y); raf = requestAnimationFrame(tick); }
    }
    function end(drop) {
      const at = last, carried = src;
      if (ghost) { ghost.remove(); ghost = null; }
      document.body.classList.remove('pdrag');
      cancelAnimationFrame(raf); raf = 0;
      press = null; last = null; src = null;
      eatClick = true; // the click that follows the release is not a fold / tick / rename
      const target = drop && at ? document.elementFromPoint(at.x, at.y) : null;
      Promise.resolve(drop && at ? opts.drop(target, at.x, at.y) : null).finally(() => { if (carried) carried.classList.remove('dragging'); opts.clean(); });
    }
    el.addEventListener('dragstart', e => e.preventDefault()); // links / images inside a row: no native drag either
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.pointerType === 'touch' || press || ghost) return;
      if (e.target.closest('input, textarea, select, [contenteditable]' + (opts.skip ? ', ' + opts.skip : ''))) return;
      press = { x: e.clientX, y: e.clientY, el: e.target, id: e.pointerId };
    });
    window.addEventListener('pointermove', e => {
      if (!press || e.pointerId !== press.id) return;
      if (!(e.buttons & 1)) { if (ghost) end(false); else press = null; return; } // let go outside the window
      last = { x: e.clientX, y: e.clientY };
      if (!ghost) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < START_PX) return;
        if (!lift()) { press = null; return; }
      }
      e.preventDefault();
      place(e.clientX, e.clientY);
      opts.over(document.elementFromPoint(e.clientX, e.clientY), e.clientX, e.clientY);
      if (!raf) raf = requestAnimationFrame(tick);
    });
    window.addEventListener('pointerup', e => { if (press && e.pointerId === press.id) { if (ghost) end(true); else press = null; } });
    window.addEventListener('pointercancel', () => { if (ghost) end(false); else press = null; });
    // no cancel on window blur: an island pop takes focus mid-drag
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ghost) { e.preventDefault(); e.stopPropagation(); end(false); } }, true);
    document.addEventListener('click', e => { if (eatClick) { eatClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
    document.addEventListener('pointerdown', () => { eatClick = false; }, true); // a release that made no click must not eat the next real one
    return { active: () => !!ghost };
  }

  // The blank-line-block confirm (owner 2026-11-15, P2/P4): a small card like the drag-into one, ABOVE its field when
  // there is room, else below. Enter = yes (it has the focus), Esc or a pointerdown outside = no; the keydown is caught
  // on document so the field / panel below never acts on that Enter / Esc. Only one card at a time: a new one closes
  // the old as "no". Returns { close } (close = "no").
  let splitCard = null;
  function splitAsk(anchor, { q, yes, no, preview, onYes, onNo } = {}) {
    if (splitCard) splitCard.close();
    const card = document.createElement('div');
    card.className = 'split-ask'; card.setAttribute('role', 'alertdialog');
    const shown = Array.isArray(preview) ? preview.slice(0, 2).join(' · ') + (preview.length > 2 ? ' …' : '') : String(preview || '');
    card.innerHTML = `<div class="iq">${esc(q)}</div><div class="iw">${esc(shown)}</div>
      <div class="ib"><span class="ik">Enter · Esc</span><button class="btn-soft sm" type="button" data-sp="no">${esc(no)}</button><button class="btn-accent sm" type="button" data-sp="yes">${esc(yes)}</button></div>`;
    document.body.appendChild(card);
    const rr = anchor.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight;
    const above = rr.top - 6 - h >= 8;
    card.style.top = (above ? rr.top - 6 - h : Math.min(innerHeight - h - 8, rr.bottom + 6)) + 'px';
    card.style.left = Math.max(8, Math.min(innerWidth - w - 8, rr.left + rr.width / 2 - w / 2)) + 'px';
    const done = ok => {
      card.remove();
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', out, true);
      if (splitCard === api) splitCard = null;
      if (ok) onYes && onYes(); else onNo && onNo();
    };
    const key = e => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      done(e.key === 'Enter');
    };
    const out = e => { if (!card.contains(e.target)) done(false); };
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', out, true);
    card.addEventListener('click', e => { const b = e.target.closest('[data-sp]'); if (b) done(b.dataset.sp === 'yes'); });
    card.querySelector('[data-sp="yes"]').focus({ preventScroll: true });
    const api = { close: () => done(false) };
    splitCard = api;
    return api;
  }

  window.UI = { subUnits, subCls, subDropPlan, paintSubMark, pointerDrag, glideTick, taskIcon, iconPicker, TASK_ICONS, linkMarkHtml, setLang: l => { LANG = l || 'en'; }, MONTHS, esc, icon, copyPrefs, shareIncludes, hydrateIcons, ICONS, fmtTime, timerLeft, timerChip, arcDial, gelHit, TIMER_IC, inline, plain, fmtBar, toggleMark, bangCls, dueText, parseDueText, normTime, prioChips, dueControl, undoText, countdown, mountUndo, undoKey, editTab, subCopyHtml, subUpHtml, ptrMarkHtml, fromHtml, subNotesHtml, subCopyClick, multiField, splitSub, splitAsk, attClipHtml, attPeek, imgCount, subImgHtml, imgPeek, attIcon, attHint, attCopyHtml, attCopyText, copyFlash, lateFlip, renderUpdate, applyTheme, timeWheel, ACCENTS, BG_THEMES, PAPER };
})();
