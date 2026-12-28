'use strict';
// Share text builder (owner 2026-09-29). Pure: picked tasks in → the message out. Dual-mode: window.ShareText
// (tasks window, panels.js) or require() from tests.
//
// groups = [{ name: 'Work', done: [task], now: [task], open: [task] }, …] — always Work before Personal, each its own block.
// A task carries: title, priority, dueText, notes [string], subs [{ t, done, p }], lines [string] (the note's block).
//
// Markdown: every task EXACTLY as the note has it (lines = its block, hidden stamp already stripped), done → Now → open.
// WhatsApp: no emoji; WhatsApp's own marks: *bold* section headings, ~strike~ for done. WhatsApp drops leading spaces, so
// nesting is shown by shape (owner 2026-09-29): each task is ONE line "# Task", its note lines follow unmarked and indented
// (U+2800 + em spaces, owner 2026-11-29, T4), its subtasks as "* sub" bullets; a blank line between tasks. Priority / dates
// only on request.
(() => {
  // image link lines (owner 2026-11-12, E2a): dropped from every share text — the note keeps them, the message never
  const IMGL = typeof window !== 'undefined' && window.ImgLines ? window.ImgLines : require('./images.js');
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  // the note's Markdown marks → WhatsApp's own: **bold** → *bold*, *italic* → _italic_, ~~strike~~ → ~strike~, <u>x</u> → x
  const waMarks = s => clean(s)
    .replace(/<u>(.+?)<\/u>/g, '$1')
    .replace(/(^|[\s(])\*(?![\s*])(.+?)(?<![\s*])\*(?=$|[\s).,!?:;])/g, '$1_$2_')
    .replace(/\*\*(?!\s)(.+?)(?<!\s)\*\*/g, '*$1*')
    .replace(/~~(?!\s)(.+?)(?<!\s)~~/g, '~$1~');

  // a description line in plain text (E1): no mark, indented under its owner (owner 2026-11-29, T4) — U+2800 first because
  // WhatsApp trims leading whitespace, then `depth` em spaces (task 2 · subtask 4 · step 6)
  const describe = (n, depth) => '\u2800' + '\u2003'.repeat(depth) + waMarks(n);

  const SUB_LINE = /^(\t| {2,})\s*- \[[ xX]\]/; // an indented checkbox line = a subtask in the note's block
  // Markdown toggles (owner 2026-09-30): Priority / Dates off → those tokens leave the line's LEADING meta; the rest of the
  // line is untouched, and with everything on nothing is touched (the note as written, byte for byte)
  const MON = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
  const TOKEN = new RegExp(`\\/now|\\*|!{1,3}|\\d{1,2} ${MON}`, 'gi');
  const META = new RegExp(`^(\\s*- \\[[ xX]\\] )((?:(?:\\/now|\\*|!{1,3}|\\d{1,2} ${MON})(?:\\s+|$))+)(?:(--|—|-)(?:\\s+|$))?`, 'i');
  function stripMeta(line, o) {
    if (o.withPrio !== false && o.withDates !== false) return line;
    const m = META.exec(line);
    if (!m) return line;
    const all = m[2].match(TOKEN) || [];
    const keep = all.filter(t => !(/^!+$/.test(t) && o.withPrio === false) && !(/^\d/.test(t) && o.withDates === false));
    if (keep.length === all.length) return line; // nothing to drop: the line stays as written
    const rest = line.slice(m[0].length);
    return keep.length ? `${m[1]}${keep.join(' ')} ${m[3] ? m[3] + ' ' : ''}${rest}` : m[1] + rest; // never adds a separator
  }
  // Subtasks (owner 2026-09-30): a mode — 'all' | 'open' (done ones left out) | 'off'; legacy true / false = all / off.
  // 'phases': a task shows its phases WITH the steps under them; the quick subtasks outside any phase are left out.
  // Whatever is shown lists OPEN subtasks first, then done ones; each group newest first (owner 2026-10-06: by the sub's
  // hidden stamp, created or updated; unstamped ones after them in the note's order).
  const subMode = v => (v === false || v === 'off' ? 'off' : v === 'open' ? 'open' : v === 'phases' ? 'phases' : 'all');
  function phaseSubs(subs) { // the subtasks 'phases' mode shows, in note order
    const heads = new Set((subs || []).filter(s => s.ph && !s.under).map(s => s.uid));
    return (subs || []).filter(s => (s.under ? heads.has(s.under) : s.ph));
  }
  const DONE_SUB = /^(\t| {2,})\s*- \[[xX]\]/;
  const stampTs = v => (v ? new Date(v).getTime() || 0 : 0); // 'YYYY-MM-DDTHH:MM' = local time
  const subTs = x => (x ? Math.max(stampTs(x.u), stampTs(x.c)) : 0);
  // newest first, ties (e.g. no stamps) keep their order
  const byNewest = (arr, ts) => arr.map((x, i) => [x, i, ts(x)]).sort((a, b) => (b[2] - a[2]) || (a[1] - b[1])).map(x => x[0]);
  // a task's activity (owner 2026-10-06): its newest stamp, created or updated, its own or any subtask's
  const activity = t => Math.max(t.updatedTs || 0, stampTs(t.updated), stampTs(t.created), ...(t.subs || []).map(subTs));
  // a task's block: filter its subtask lines by mode, then open before done, each newest first (subs[k] = the k-th sub line)
  // The "#phase" tag never reaches the share text: it is stripped from every subtask line (owner 2026-10-29).
  const PHASE_TAG = /\s+#phase\s*$/i;
  function subLines(lines, mode, subs = [], imgDir = null) {
    const wOf = l => l.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    let k = -1, lastSub = null;
    const rows = [], inPhase = new Set(phaseSubs(subs));
    for (let l of lines) {
      if (IMGL.isImageLine(l)) {
        // Q6 (owner 2026-11-21): with an imgDir (Export only, '{{images}}' until main names the folder) the line becomes a
        // relative ![🖼 …]() link that then flows like any plain line — a subtask's image travels with its subtask through
        // the sort and the filters, exactly like its description. Without one it never shows (E2a).
        if (!imgDir) continue;
        const name = IMGL.imageName(l);
        l = `${l.match(/^\s*/)[0]}![🖼 ${name}](${imgDir}/${name}.png)`;
      }
      if (SUB_LINE.test(l)) {
        const s = subs[++k] || {};
        lastSub = { l: l.replace(PHASE_TAG, ''), sub: true, ts: subTs(s), phase: inPhase.has(s), under: s.under || null, notes: [] };
        rows.push(lastSub);
        continue;
      }
      // a plain line indented deeper than the subtask line right above it = THAT subtask's description (N2, owner
      // 2026-11-08): it travels with the subtask through the sort and leaves with it in every filter. Task description
      // lines (never deeper than a subtask) stay where they are.
      if (lastSub && l.trim() !== '' && wOf(l) > wOf(lastSub.l)) { lastSub.notes.push(l); continue; }
      rows.push({ l, sub: false });
    }
    const kept = rows.filter(r => !(r.sub && (mode === 'off' || (mode === 'open' && DONE_SUB.test(r.l))
      || (mode === 'phases' && !r.phase))));
    const slots = [], ss = [];
    kept.forEach((r, i) => { if (r.sub) { slots.push(i); ss.push(r); } });
    const order = arr => [...byNewest(arr.filter(r => !DONE_SUB.test(r.l)), r => r.ts), ...byNewest(arr.filter(r => DONE_SUB.test(r.l)), r => r.ts)];
    // a step (under a phase) never drifts away from it: units (a first-level line + its steps) sort by their head, and
    // the steps of each unit sort among themselves (owner 2026-10-29)
    const units = [];
    for (const r of ss) { if (r.under && units.length) units[units.length - 1].steps.push(r); else units.push({ head: r, steps: [] }); }
    const sorted = order(units.map(u => u.head)).flatMap(h => { const u = units.find(x => x.head === h); return [h, ...order(u.steps)]; });
    slots.forEach((at, j) => { kept[at] = sorted[j]; });
    return kept.flatMap(r => (r.sub ? [r.l, ...r.notes] : [r.l]));
  }
  // ---- the day filter ----
  // day = { from, to } (ms, inclusive whole local days) or null = every day. OPEN is the present: an open task always
  // comes along, however old; a done task only when it was done in the range (updatedTs).
  // Two users, two depths:
  // - the Share panel (buildShare) filters TASKS; a task that stays brings every subtask, unless rangeSubs(task) says to
  //   filter that task's finished subtasks too (trimSubs).
  // - the copy list's Today (taskText → trimTask) copies ONE task, so there the day always picks its done subtasks.
  // trimSubs: OPEN subtasks always stay; a done one only when ticked in the range (its u stamp) — in subs AND in the
  // Markdown lines (the k-th subtask line = subs[k]).
  const inDay = (ts, day) => ts >= day.from && ts <= day.to;
  const taskInDay = (t, day) => !day || !t.isDone || inDay(t.updatedTs || 0, day);
  function trimTask(t, { day = null } = {}) {
    if (!day) return t;
    if (t.isDone) return taskInDay(t, day) ? t : null;
    return trimSubs(t, day);
  }
  function trimSubs(t, day) {
    const all = t.subs || [];
    const kept = all.map(x => !x.done || inDay(stampTs(x.u), day));
    // a step that stays keeps the subtask it sits under, so it never prints without its phase
    const hosts = new Set(all.filter((x, i) => kept[i] && x.under).map(x => x.under));
    all.forEach((x, i) => { if (!x.under && x.uid && hosts.has(x.uid)) kept[i] = true; });
    if (kept.every(Boolean)) return t;
    // a dropped subtask takes its description (the plain lines indented deeper right under it, N2) along, so they can't
    // land under the subtask above it
    const wOf = l => l.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    let k = -1, dropW = null;
    const lines = t.lines && t.lines.length ? t.lines.filter((l, i) => {
      if (i === 0) return true;
      if (SUB_LINE.test(l)) { const keep = kept[++k]; dropW = keep ? null : wOf(l); return keep; }
      if (dropW !== null && l.trim() && wOf(l) > dropW) return false;
      dropW = null; return true;
    }) : t.lines;
    return { ...t, subs: all.filter((x, i) => kept[i]), lines };
  }
  // a whole local day (or a span of days) → { from, to } in ms
  function dayRange(a, b = a) {
    const s = new Date(Math.min(+a, +b)), e = new Date(Math.max(+a, +b));
    return { from: new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime(), to: new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1).getTime() - 1 };
  }

  function md(groups, date, o = {}) {
    const mode = subMode(o.withSubs);
    const block = t => (t.lines && t.lines.length ? subLines(t.lines, mode, t.subs, o.imgDir).map(l => stripMeta(l, o)) : [`- [${t.isDone ? 'x' : ' '}] ${t.title}`]).join('\n');
    return groups.map(g => {
      const tasks = [...g.done, ...g.now, ...g.open];
      if (!tasks.length) return null;
      // a blank line after each main task (owner 2026-09-30): readable as plain text and in any Markdown viewer
      return [`## ${g.name} · ${date}`, ...tasks.map(block)].join('\n\n');
    }).filter(Boolean).join('\n\n') + '\n';
  }

  // ONE task in plain text (the WhatsApp-friendly shape): "# Task", indented notes, "* sub" bullets, done struck.
  // Steps (owner 2026-10-29) print right after the first-level subtask they sit under as "◦ step" — no indent
  // (WhatsApp drops one); a phase's steps: open first, then done, each by newest like the bullets themselves.
  // Q5 (owner 2026-11-21, screenshot): WhatsApp draws "* " lines as an INDENTED list, so a flat "◦" read shallower than
  // its own phase. STEP = U+2800 (braille blank: not whitespace, so WhatsApp keeps it and the em spaces after it) +
  // 3 × U+2003 em space, then "◦ " → steps sit deeper than the bullets. A step's note is indented one level deeper (T4).
  const STEP = '\u2800\u2003\u2003\u2003\u25E6 ';
  function plainTask(t, done, o = {}) {
    const extra = (p, due) => [o.withPrio && p ? p : null, o.withDates && due ? due : null].filter(Boolean).map(x => ' · ' + x).join('');
    const strike = s => (s ? `~${s.replace(/~/g, '')}~` : s); // a struck line can't hold its own strike marks
    const out = [`# ${done ? strike(waMarks(t.title)) : waMarks(t.title)}${extra(t.priority, t.dueText)}`];
    // a description line = unmarked, indented under its owner, its text untouched (owner 2026-11-12, E1: it was wrapped in
    // _…_ with every inner "_" deleted, so BankFile_OtherEarning arrived as BankFileOtherEarning_; owner 2026-11-29, T4: the
    // "> " quote mark is gone, the indent shows the owner)
    for (const n of t.notes || []) if (clean(n) && !IMGL.isImageLine(n)) out.push(describe(n, 2));
    const mode = subMode(o.withSubs), subs = t.subs || [];
    if (mode === 'off') return out.join('\n');
    const firsts = [], steps = new Map(); // firsts in note order; each first's steps under it
    const byUid = new Map(subs.filter(f => !f.under).map(f => [f.uid, f]));
    for (const s of subs) {
      const host = s.under ? byUid.get(s.under) : null;
      if (!host) firsts.push(s); // an orphan step (its phase left by the day filter) prints flat, like a quick subtask
      else { if (!steps.has(host)) steps.set(host, []); steps.get(host).push(s); }
    }
    const group = arr => [...byNewest(arr.filter(s => !s.done), subTs), ...(mode === 'phases' || mode === 'all' ? byNewest(arr.filter(s => s.done), subTs) : [])];
    const noteLines = (arr, depth) => (arr || []).filter(n => clean(n) && !IMGL.isImageLine(n)).map(n => describe(n, depth)); // N2: a sub's description, like task notes (4 under a subtask, 6 under a step); image lines never (E2a)
    for (const s of mode === 'phases' ? firsts.filter(s => s.ph) : group(firsts)) {
      out.push(`* ${done || s.done ? strike(waMarks(s.t)) : waMarks(s.t)}${extra(s.p, null)}`);
      out.push(...noteLines(s.n, 4));
      for (const st of group(steps.get(s) || [])) {
        out.push(`${STEP}${done || st.done ? strike(waMarks(st.t)) : waMarks(st.t)}${extra(st.p, null)}`);
        out.push(...noteLines(st.n, 6));
      }
    }
    return out.join('\n');
  }

  function wa(groups, date, o) {
    // no *Done* / *In progress* / *Next* heading lines (owner 2026-10-29): the group header, then every task done →
    // now → open, one blank line between tasks
    const part = (arr, done) => arr.map(t => plainTask(t, done, o));
    return groups.map(g => {
      const tasks = [...part(g.done, true), ...part(g.now), ...part(g.open)];
      return tasks.length ? [`*${g.name} · ${date}*`, ...tasks].join('\n\n') : null;
    }).filter(Boolean).join('\n\n');
  }

  // fmt: 'md' | 'text' (plain text = the WhatsApp-friendly shape; legacy 'wa' = text); date: the notation date ("29 Sep").
  // Include toggles (owner 2026-09-30) work in BOTH formats;
  // left unset they default per format: Markdown keeps priority + dates (the note as written), plain text leaves them out;
  // subtasks default to 'all' in both
  // day: the day filter ({ from, to } or null); rangeSubs(task) → true = that task's finished subtasks obey the day too; imgDir (Q6): only 'md' uses it — plain text / WhatsApp never show images
  function buildShare({ groups, fmt = 'text', withPrio, withDates, withSubs = true, date = '', day = null, rangeSubs = null, imgDir = null } = {}) {
    const pick = arr => (arr || []).filter(t => taskInDay(t, day)).map(t => (day && rangeSubs && rangeSubs(t) ? trimSubs(t, day) : t));
    const gs = (groups || []).map(g => ({ name: g.name, done: pick(g.done), now: pick(g.now), open: pick(g.open) }));
    return fmt === 'md'
      ? md(gs, date, { withSubs, withPrio: withPrio !== false, withDates: withDates !== false, imgDir })
      : wa(gs, date, { withPrio: !!withPrio, withDates: !!withDates, withSubs });
  }

  // the island's quick Copy (owner 2026-09-29): ONE task as Markdown (its block exactly as the note has it) or plain text
  // o = the Share panel's Include options for that format (owner 2026-09-30: the island copy matches them); unset = the
  // same per-format defaults as buildShare
  // o.day (the copy list's Today, #5) trims the task first; nothing changed that day → ''
  // o.imgDir (owner 2026-11-22, the editor's Share this task): Markdown only, like buildShare — the Export passes '{{images}}'
  function taskText(t0, fmt = 'text', o = {}) {
    const t = trimTask(t0, { day: o.day || null });
    if (!t) return '';
    if (fmt === 'md') {
      const mo = { withSubs: o.withSubs, withPrio: o.withPrio !== false, withDates: o.withDates !== false };
      return (t.lines && t.lines.length ? subLines(t.lines, subMode(mo.withSubs), t.subs, o.imgDir || null).map(l => stripMeta(l, mo)) : [`- [${t.isDone ? 'x' : ' '}] ${t.title}`]).join('\n') + '\n';
    }
    return plainTask(t, !!t.isDone, { withSubs: o.withSubs, withPrio: !!o.withPrio, withDates: !!o.withDates });
  }

  const ShareText = { buildShare, taskText, trimTask, trimSubs, phaseSubs, taskInDay, dayRange, activity };
  if (typeof window !== 'undefined') window.ShareText = ShareText;
  if (typeof module !== 'undefined') module.exports = ShareText;
})();
