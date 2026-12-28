'use strict';
// Side panel (owner 2026-09-28): Edit and Share open INSIDE the tasks window, never in a new window.
// One <aside id="side">: it slides in from the end edge and leaves the same way; ✕, Esc or a click outside closes it.
// The editor SAVES ITSELF (owner 2026-09-28, exception to "Save writes what the preview says"): chips save at once,
// typed text after a short pause or when you leave the field. The "will write" line still shows the exact note line,
// and one Undo (the window's toast) rolls back everything changed since the panel opened (main.js 'edit' undo kind).
(() => {
  const { esc, bangCls, inline, plain, parseDueText, MONTHS } = window.UI;
  const $ = id => document.getElementById(id);
  let LANG = 'en';
  const T = (k, prm) => window.I18N.t(LANG, k, prm);
  const side = $('side');
  let kind = null, returnFocus = null;

  // ---------- panel shell ----------
  function show(k) {
    if (kind !== k) returnFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : returnFocus;
    kind = k;
    $('side-edit').hidden = k !== 'edit';
    $('side-share').hidden = k !== 'share';
    $('side-title').textContent = T(k === 'edit' ? 'ed.title' : 'sh.header');
    $('ed-badge').hidden = k !== 'edit';
    $('ed-mark').hidden = k !== 'edit';
    $('ed-share').hidden = k !== 'edit'; // Share THIS task (owner 2026-11-22), beside the ✕
    $('ed-copyid').hidden = k !== 'edit'; // Copy ID (owner 2026-12-09), beside Share
    side.setAttribute('aria-hidden', 'false');
    side.classList.add('open');
    document.body.classList.add('side-open');
  }
  async function close() {
    if (!kind) return;
    toggleMenu(false); closeWiz(); endMove(); closeShareView();
    await saveNow(); // a pending edit lands before the panel goes
    kind = null;
    side.classList.remove('open');
    document.body.classList.remove('side-open');
    side.setAttribute('aria-hidden', 'true');
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }
  $('side-close').addEventListener('click', () => { window.SFX.play('tick'); close(); });
  // a click outside closes it. What OPENS a panel (the Edit tab, Share, a subtask's text, a row with nothing to unfold)
  // and the floating layers above it (undo toast, notices) don't count as outside — they switch or act on the panel.
  document.addEventListener('pointerdown', e => {
    if (!kind || e.button !== 0) return;
    // .fmtbar (B/I/S/U), .twheel (the due time wheel) and .split-ask (the blank-line split card, P2) live on <body>,
    // outside #side, but act on its fields
    if (e.target.closest('#side, .etab, #btn-share, #undo-toast, #notice, #keys-pop, .fmtbar, .twheel, .split-ask')) return;
    if (e.target.closest('.wsubrow .st') || (e.target.closest('.wrow:not(.has-detail):not(.done)') && !e.target.closest('.chk'))) return;
    close();
  }, true);
  document.addEventListener('keydown', e => {
    if (!kind) return;
    if (e.key === 'Escape') {
      if (!$('ed-menu').hidden) { toggleMenu(false); $('ed-more').focus(); return; }
      if (selecting) { e.preventDefault(); setSelecting(false); $('ed-sub-move').focus(); return; } // Esc leaves the selection first
      e.preventDefault(); close(); return;
    }
    if (kind === 'edit' && e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); saveNow(); }
  });

  // ---------- editor ----------
  let FILE = 'work', ID = '', session = '', activeState = false;
  const touched = {}; // fields the user set with a control since the panel opened — those override typed notation
  const prioCtl = window.UI.prioChips($('ed-prio'), { onPick: () => { touched.priority = true; schedulePreview(0); queueSave(0); } });
  const dueCtl = window.UI.dueControl($('ed-due'), { onPick: () => { touched.due = true; schedulePreview(0); queueSave(0); } });
  const MAX_TA = 212; // ≈ 10 lines, then the field scrolls inside
  function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, MAX_TA) + 'px'; }

  // opts.focus = 'sub': a task just added from the composer opens with the cursor in "add subtask" (owner 2026-10-01)
  async function edit(file, id, opts = {}) {
    if (kind === 'edit' && (file !== FILE || id !== ID)) await saveNow(); // switching tasks: the old one lands first
    const same = kind === 'edit' && file === FILE && id === ID;
    FILE = file; ID = id;
    if (!same) { session = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); for (const k of Object.keys(touched)) delete touched[k]; closeWiz(); endMove(); closeShareView(); subHide(); discardPending('sub'); discardPending('step'); } // E2b: pending images never cross tasks
    show('edit');
    await load(!same);
    if (!same) { const sc = $('side-edit').querySelector('.side-scroll'); sc.scrollTop = 0; } // a new task always opens at its top (owner 2026-12-09 guard)
    if (opts.focus === 'sub') setTimeout(() => $('ed-sub').focus({ preventScroll: true }), 80);
    else if (!same) setTimeout(() => { const ta = $('ed-title'); ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length); }, 80);
  }
  async function load(full) {
    const s = await window.api.getSnapshot();
    if (s && s.lang && s.lang !== LANG) setLang(s.lang);
    if (s && s.settings) splitOn = s.settings.splitBlocks !== false; // P5 (owner 2026-11-15): read live from every snapshot
    const t = s.sections.flatMap(x => x.items).find(x => x.id === ID) || null;
    $('ed-missing').hidden = !!t;
    $('ed-form').hidden = !t || wizOpen || moveOpen || shareOpen; // the Attach steps / Move to / Share this task keep the view until they close
    $('ed-foot').hidden = !t || wizOpen || moveOpen || shareOpen;
    if (!t) return;
    curTask = t; // saveAtt repaints from it when only the attachment list changed
    $('ed-badge').textContent = T(t.file === 'work' ? 'win.st.file.work' : 'win.st.file.personal');
    if (full) {
      $('ed-title').value = [t.title, ...(t.notes || [])].join('\n');
      autoGrow($('ed-title'));
      activeState = !!t.active; paintActive();
      prioCtl.set(t.priority); dueCtl.set(parseDueText(t.dueText));
      $('ed-saved').textContent = '';
      updatePreview();
    }
    paintIcon(t.icon);
    $('ed-from').innerHTML = window.UI.fromHtml(t, true); $('ed-from').hidden = !t.from; // ↳ from: parent (owner 2026-12-16)
    $('ed-alert').hidden = !t.dueText || !t.uid; // 🔕 the due alert for THIS due (owner 2026-12-16)
    $('ed-alert').innerHTML = window.UI.icon(t.alertOff ? 'bell' : 'bellOff') + `<span>${esc(T(t.alertOff ? 'ed.alertOn' : 'ed.alertOff'))}</span>`;
    $('ed-alert').classList.toggle('off', !!t.alertOff);
    paintAtt(t);
    paintNoteMenu(t, s.settings && s.settings.mode);
    paintPin(t);
    routines = s.sections.flatMap(x => x.items).filter(x => x.pin && !x.shadow && x.id !== ID); // T2 / T3-R: every pinned task is an item the 📌 Routine list offers
    curSubTitles = new Set(t.subs.map(x => x.t));
    paintAddTabs();
    if (subEditing) return; // a subtask being renamed keeps its field — the list refreshes once it commits
    // a subtask (owner 2026-09-28): its [ ] ticks it; its TEXT is editable (click → a field; Enter / leaving saves, Esc cancels)
    subIcons = Object.fromEntries(t.subs.filter(x => x.i).map(x => [x.t, x.i]));
    subNotesMap = Object.fromEntries(t.subs.filter(x => x.n && x.n.length).map(x => [x.t, x.n])); // N2: .sub-edit opens with them
    subImgsMap = Object.fromEntries(t.subs.filter(x => x.im && x.im.length).map(x => [x.t, x.im])); // E2b: the chip's image names
    // open first (owner 2026-09-30); the note keeps its order. Phases (owner 2026-10-29): a phase's steps stay right under it
    const openFirst = arr => [...arr.filter(x => !x.done), ...arr.filter(x => x.done)];
    const units = window.UI.subUnits(t.subs, openFirst), subs = units.flatMap(u => [u.head, ...u.steps]);
    const stepField = ph => `<li class="substep step-add"><textarea rows="1" class="sub-edit step-in" data-under="${esc(ph)}" spellcheck="true" placeholder="${esc(T('ed.sub.stepPh', { t: plain(ph) }))}" aria-label="${esc(T('ed.sub.stepPh', { t: plain(ph) }))}"></textarea><button class="btn-soft step-go" type="button" data-stepadd>${esc(T('win.btn.add'))}</button><div class="img-pend" data-pendstep hidden></div></li>`; // E2b: pasted images waiting for the step field
    // the ONE field goes after the open phase's last row — found by the phase's unit, never by a row title (two rows may
    // share a title: R2, 2026-10-30, the field showed twice)
    const atUnit = stepAt ? units.find(u => u.head.ph && u.head.t === stepAt) : null;
    if (!atUnit) stepAt = null; // that phase is gone
    const fieldAfter = atUnit ? atUnit.steps[atUnit.steps.length - 1] || atUnit.head : null;
    const keep = document.querySelector('#ed-subs .step-in'), keepVal = keep ? keep.value : '', keepFocus = !!keep && document.activeElement === keep;
    stepRender = true;
    $('ed-subs').innerHTML = subs.map(x =>
      `<li class="${x.done ? 'done' : ''}${window.UI.subCls(x)}${mvPicked.has(x.t) ? ' picked' : ''}" draggable="false" data-sub="${esc(x.t)}" data-p="${x.p || ''}"${x.to ? ` data-to="${esc(x.to)}"` : ''}><button class="sb" type="button" data-subtick aria-label="${esc(T(x.done ? 'ed.sub.untick' : 'ed.sub.tick', { t: plain(x.t) }))}">${x.done ? '[x]' : '[ ]'}</button><span class="st" tabindex="0" role="button" title="${esc(T('ed.sub.rename'))}">${x.p ? `<span class="bang sbang ${bangCls(x.p)}">${esc(x.p)}</span>` : ''}${window.UI.taskIcon(x.i)}${inline(x.t)}${window.UI.subNotesHtml(x)}</span>${window.UI.ptrMarkHtml(x)}${window.UI.subImgHtml(x)}</li>${x === fieldAfter ? stepField(stepAt) : ''}`).join('')
      || `<li class="none-yet">${esc(T('ed.sub.none'))}</li>`;
    stepRender = false;
    const sf = document.querySelector('#ed-subs .step-in');
    if (sf) { sf.value = keepVal; window.UI.multiField(sf, { onEnter: () => addStep(sf, true), maxLines: 6 }); if (keepFocus || stepFocus) sf.focus({ preventScroll: true }); }
    stepFocus = false;
    // the row tabs (M3): after a re-render they re-attach to the same subtask while the pointer (or a focused tab)
    // never left it, so Priority can be clicked again right away; Delete and + Step hid them already
    if (subRow) {
      const again = [...$('ed-subs').querySelectorAll('li[data-sub]')].find(x => x.dataset.sub === subRow.dataset.sub);
      if (again && !subBlocked() && (again.matches(':hover') || subBtns.some(b => b.matches(':hover') || b.contains(document.activeElement)))) subShow(again);
      else subHide();
    }
    if (selecting) { for (const k of [...mvPicked]) if (!subs.some(x => x.t === k)) mvPicked.delete(k); } // a picked one that is gone
    paintSel();
    if (!stepAt && pendingImgs.step.length) discardPending('step'); // the step field is gone: its waiting images go with it
    paintPending();
  }
  function paintActive() {
    $('ed-active').classList.toggle('sel', activeState);
    $('ed-active').setAttribute('aria-pressed', activeState);
    $('ed-mark').textContent = activeState ? '[★]' : '[ ]';
    $('ed-mark').classList.toggle('now', activeState);
  }
  // compose — the exact line the note gets (same serializer as the note; typed notation is honored). It syncs the chips with
  // typed tokens and guards the title; the visible "will write" row was removed (owner 2026-09-30)
  let pvT = null, pvSeq = 0;
  function schedulePreview(ms = 80) { clearTimeout(pvT); pvT = setTimeout(updatePreview, ms); }
  async function updatePreview() {
    clearTimeout(pvT);
    const my = ++pvSeq;
    const r = await window.api.composeTask({
      text: $('ed-title').value,
      priority: touched.priority ? prioCtl.value : undefined,
      due: touched.due ? dueCtl.value : undefined,
      active: touched.active ? activeState : undefined,
      fallback: { priority: prioCtl.value, due: dueCtl.value, active: activeState }
    });
    if (my !== pvSeq) return r;
    prioCtl.set(r.priority); dueCtl.set(r.due ? { ...r.due, time: r.time } : null);
    if (r.active !== activeState) { activeState = r.active; paintActive(); }
    $('ed-title').classList.toggle('invalid', !r.ok); // an empty title: the field turns red; the save flash says why
    return r;
  }
  // autosave: one save at a time, in order; typed text waits for a pause, picks save at once
  let saveT = null, dirty = false, chain = Promise.resolve(), savedT = null;
  function queueSave(ms) { dirty = true; clearTimeout(saveT); saveT = setTimeout(saveNow, ms); }
  function saveNow() {
    clearTimeout(saveT);
    if (!dirty || kind !== 'edit') return chain;
    dirty = false;
    chain = chain.then(doSave).catch(() => {});
    return chain;
  }
  async function doSave() {
    const r = await updatePreview();
    if (!r || !r.ok) { flashSaved(T('ed.noTitle'), true); return; } // never save an empty title — the line says why
    const res = await window.api.updateTask(FILE, ID, { title: r.title, priority: r.priority, active: r.active, desc: r.desc, dueText: r.dueText, session });
    if (res && res.id && res.id !== ID) { // the id follows title/priority/due — adopt it or the panel loses the task
      window.dispatchEvent(new CustomEvent('task-id', { detail: { from: ID, to: res.id } })); // the list keeps the row in place
      ID = res.id;
    }
    if (res && res.changed) flashSaved(T('set.save.saved'));
  }
  function flashSaved(text, bad = false) {
    const el = $('ed-saved');
    el.textContent = text; el.classList.toggle('bad', bad);
    clearTimeout(savedT); savedT = setTimeout(() => { el.textContent = ''; }, 1600);
  }
  window.UI.fmtBar($('ed-title')); window.UI.fmtBar($('ed-sub')); // the formatting pop-up + shortcuts
  $('ed-title').addEventListener('input', () => { autoGrow($('ed-title')); schedulePreview(); queueSave(700); });
  $('ed-title').addEventListener('blur', () => { if (dirty) saveNow(); });
  $('ed-active').addEventListener('click', () => {
    activeState = !activeState; touched.active = true;
    window.SFX.play(activeState ? 'starOn' : 'starOff');
    paintActive(); schedulePreview(0); queueSave(0);
  });
  // subtasks: every change joins the panel's session, so the one Undo covers them too
  let subEditing = null;
  // phases (owner 2026-10-29): + on a phase opens ONE field for a new step under it; Enter adds and keeps it open for the
  // next; Esc, a click elsewhere or leaving it closes it (typed text is added, like the editor's autosave)
  let stepAt = null, stepFocus = false, stepRender = false;
  let subNotesMap = {}; // title → description lines (N2), refreshed on load for .sub-edit
  let subImgsMap = {}; // title → its image names (E2b), refreshed on load for the chip's peek
  function openStep(ph) { stepAt = ph; stepFocus = true; load(false); }
  async function addStep(input, keepOpen) {
    if (splitOn && !input.dataset.oneItem && window.Blocks.count(input.value) >= 2) { askSplit(input, 'add', () => addStep(input, keepOpen)); return; } // P4b (owner 2026-11-15): blank-line blocks ask first
    const { title, notes } = window.UI.splitSub(input.value), ph = input.dataset.under;
    input.value = '';
    delete input.dataset.oneItem;
    splitBadge(input, null);
    if (!keepOpen) stepAt = null;
    if (title) { await saveNow(); window.SFX.play('tick'); await window.api.addSubtask(FILE, ID, title, session, ph, [...notes, ...pendingImgs.step.map(p => p.line)]); pendingImgs.step = []; } // E2b: its waiting images land with it
    if (keepOpen) stepFocus = true;
    load(false);
  }
  $('ed-subs').addEventListener('click', async e => {
    const sg = e.target.closest('[data-simg]'); // the subtask's image chip (E2b): its images drop under it — never a rename; while selecting, the row's click picks instead
    if (sg && !selecting) { subImgPeek(sg); return; }
    const pt = e.target.closest('[data-ptr]'); // 🔗 a pointer (owner 2026-12-16): open the task it became
    if (pt && !selecting) { const s = await window.api.getSnapshot(), to = s.sections.flatMap(x => x.items).find(x => x.uid === pt.dataset.ptr && !x.shadow); if (to) { window.SFX.play('tick'); await edit(to.file, to.id); } return; }
    const li = e.target.closest('li[data-sub]');
    if (li && selecting) { // selection mode: a click picks / unpicks, nothing else
      mvPicked.has(li.dataset.sub) ? mvPicked.delete(li.dataset.sub) : mvPicked.add(li.dataset.sub);
      li.classList.toggle('picked', mvPicked.has(li.dataset.sub)); window.SFX.play('tick'); paintSel();
      return;
    }
    const sa = e.target.closest('[data-stepadd]'); // the step field's Add (M1): same as Enter, the field stays open
    if (sa) { const sf = $('ed-subs').querySelector('.step-in'); if (sf) addStep(sf, true); return; }
    if (!li || e.target.closest('.sub-edit')) return;
    if (e.target.closest('.st')) { startSubEdit(li); return; }
    await saveNow();
    if (e.target.closest('[data-subtick]')) { // the row glides to its new place (R8, owner 2026-10-30)
      window.SFX.play('tick');
      await window.UI.glideTick($('ed-subs'), li, async () => { await window.api.toggleSubtask(FILE, ID, li.dataset.sub, session); await load(false); }, { sel: 'li[data-sub]' });
    }
  });
  // ---- pasted images (owner 2026-11-12, E2b): a chip on a subtask row; a click lists its images (open · × = the note
  // line leaves, the FILE stays — Undo brings it back). The peek lives inside #side, so the panel never reads a click
  // on it as "outside".
  let imgPop = null;
  function subImgPeek(btn) {
    const was = imgPop && imgPop.anchor === btn;
    if (imgPop) imgPop.close();
    if (was) return;
    const title = btn.closest('li[data-sub]').dataset.sub;
    const im = subImgsMap[title] || [];
    if (!im.length) return;
    window.SFX.play('tick');
    const pop = window.UI.imgPeek(side, btn, im.map((n, k) => ({ name: n, label: T('img.n', { n: k + 1 }) })), {
      open: n => window.api.imgOpen(n),
      copy: n => window.api.imgCopy([n]), // Q6b: one image → the clipboard, straight from the peek
      remove: async n => { await saveNow(); await window.api.imgRemove(FILE, ID, title, n, session); await load(false); },
      onClose: () => { if (imgPop === pop) imgPop = null; }
    });
    pop.anchor = btn; imgPop = pop;
  }
  $('ed-subs').addEventListener('keydown', async e => {
    if (e.target.classList.contains('step-in')) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.value = ''; stepAt = null; load(false); } // Esc closes the field, not the panel
      return; // Enter = the field's own multiField (Shift+Enter breaks the line, N2)
    }
    const st = e.target.closest('.st');
    if (st && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); startSubEdit(st.closest('li')); return; }
    // Tab = under the nearest phase above, Shift+Tab = back out (owner 2026-10-29); anywhere else Tab moves focus as usual
    const li = st && st.closest('li[data-sub]');
    if (!li || e.key !== 'Tab' || selecting) return;
    const items = [...$('ed-subs').querySelectorAll('li[data-sub]')];
    const phaseAbove = items.slice(0, items.indexOf(li)).some(x => x.classList.contains('ph'));
    const dir = e.shiftKey ? (li.classList.contains('substep') ? -1 : 0) : (!li.classList.contains('substep') && !li.classList.contains('ph') && phaseAbove ? 1 : 0);
    if (!dir) return;
    e.preventDefault();
    await saveNow(); window.SFX.play('tick');
    const title = li.dataset.sub;
    await window.api.subtaskNest(FILE, ID, title, dir, session);
    await load(false);
    const back = [...$('ed-subs').querySelectorAll('li[data-sub]')].find(x => x.dataset.sub === title);
    if (back) back.querySelector('.st').focus({ preventScroll: true });
  });
  // pressing the step field's Add must not blur the field first (focusout would add AND close it before the click)
  $('ed-subs').addEventListener('mousedown', e => { if (e.target.closest('[data-stepadd]')) e.preventDefault(); });
  $('ed-subs').addEventListener('focusout', e => {
    if (!e.target.classList.contains('step-in') || stepRender) return;
    const input = e.target;
    setTimeout(() => { if (input.isConnected && document.activeElement !== input && stepAt && !askOpen) addStep(input, false); }, 0); // leaving it closes it (a split card open owns the field)
  });
  // drag a subtask to reorder it (R5, owner 2026-10-30): the place it is let go decides its level (UI.subDropPlan) — a
  // phase's lower part = under that phase (owner 2026-10-29), between steps = a step, between first-level rows = first
  // level; a phase carries its steps. Pointer drag (UI.pointerDrag), never the browser's: see R1 in window.js.
  let edDrag = null, edMark = null;
  const edPlan = (el, y) => { const li = el && el.closest('#ed-subs li[data-sub]'); return li && edDrag ? window.UI.subDropPlan([...$('ed-subs').querySelectorAll('li[data-sub]')], li, y, edDrag) : null; };
  window.UI.pointerDrag($('ed-subs'), {
    skip: '.step-in, .sub-edit',
    scroller: $('side-edit'),
    wrap: { tag: 'ul', cls: 'subs-list' }, // `.subs-list li` dresses the lifted copy like the row it came from
    start(el) {
      const li = el.closest('li[data-sub]');
      if (!li || selecting || subEditing) return null;
      subHide(); // the tabs never ride a drag (M3)
      edDrag = { title: li.dataset.sub, ph: li.classList.contains('ph') };
      return li;
    },
    over: (el, x, y) => { const p = edPlan(el, y); edMark = window.UI.paintSubMark(edMark, p && p.mark); },
    async drop(el, x, y) {
      const p = edPlan(el, y), title = edDrag && edDrag.title;
      if (!p || !title) return;
      await saveNow();
      const ok = await window.api.subtaskReorder(FILE, ID, title, p.before, p.under, session);
      if (ok && ok.changed) window.SFX.play('tick');
      load(false);
    },
    clean: () => { edDrag = null; edMark = window.UI.paintSubMark(edMark, null); }
  });
  // ---- the subtask row tabs (M3, owner 2026-11-11): the per-row controls (× · Phase · + Step · Icon · priority) moved
  // out of the row into ONE floating group with the tasks window's tab look (.etab in tokens.css) and behaviour: a
  // SUB_REST_MS rest on a row shows it, a quick pass shows nothing, leaving keeps it SUB_GRACE, and another row's rest
  // swaps it only once it lands. Host = the .field that holds #ed-subs (position: relative), so the group scrolls with
  // the list and survives load()'s innerHTML re-render. The row itself reads clean: [ ] · its bang (a mark, not a
  // button) · its icon · the title. UI.editTab is NOT touched — that one is the task tabs' component.
  const SUB_REST_MS = 600, SUB_GRACE = 1000;
  const subHost = $('ed-subs').closest('.field');
  let subRow = null, subCand = null, subRestT = null, subGraceT = null;
  const subMk = cls => { const b = document.createElement('button'); b.type = 'button'; b.className = 'etab ' + cls; b.tabIndex = -1; subHost.appendChild(b); return b; }; // invisible until .on (the .etab look); only Phase / + Step use hidden
  const subBDel = subMk('etab-ic etab-del'), subBPh = subMk('etab-ph'), subBStep = subMk('etab-step'), subBIco = subMk('etab-ico'), subBCopy = subMk('etab-copy'), subBPrio = subMk('etab-prio'), subBUp = subMk('etab-up');
  const subBtns = [subBDel, subBPh, subBStep, subBIco, subBCopy, subBPrio, subBUp]; // the first sits at the row's inline-end corner, the rest line up inside it
  subBDel.innerHTML = window.UI.icon('trash');
  subBCopy.innerHTML = '<span class="cpi">' + window.UI.icon('copy') + '</span><span class="etab-t"></span>'; // P6 (owner 2026-11-15): the editor had no subtask Copy
  subBStep.innerHTML = window.UI.icon('plus') + '<span class="etab-t"></span>';
  subBUp.innerHTML = window.UI.icon('arrowUpRight') + '<span class="etab-t"></span>'; // ↥ its own task (owner 2026-12-16)
  subBIco.innerHTML = '<span class="icw"></span><span class="etab-t"></span>';
  subBPh.innerHTML = '<span class="etab-t"></span>';
  subBPrio.innerHTML = '<span class="etab-t"></span><span class="etab-b"></span>';
  subBIco.setAttribute('aria-haspopup', 'dialog');
  function subPlace() { // UI.editTab's place(): over the row's top edge (clamped at the host's top), inline-end aligned — never over the [ ], which sits at the inline START
    if (!subRow || !subRow.isConnected) { if (subRow) subHide(); return; }
    const h = subHost.getBoundingClientRect(), b = subRow.getBoundingClientRect(), rtl = getComputedStyle(subHost).direction === 'rtl';
    if (!b.height || b.bottom < h.top || b.top > h.bottom) { subBtns.forEach(t => t.classList.remove('on')); return; } // scrolled out: never parked elsewhere
    let edge = rtl ? b.left - h.left + 14 : h.right - b.right + 14;
    for (const t of subBtns) {
      if (t.hidden) continue;
      t.style.top = Math.max(2, b.top - h.top - 12) + 'px';
      t.style.right = rtl ? '' : edge + 'px';
      t.style.left = rtl ? edge + 'px' : '';
      edge += t.offsetWidth + 4;
    }
  }
  function subHide() {
    clearTimeout(subRestT); clearTimeout(subGraceT); subCand = null;
    if (subRow) { subRow.classList.remove('sub-hot'); subRow = null; }
    subBtns.forEach(b => b.classList.remove('on'));
  }
  function subGraceLater() { // off the row and its tabs: they stay SUB_GRACE; coming back (row or tab) cancels it
    clearTimeout(subGraceT);
    subGraceT = setTimeout(() => {
      if (subRow && (subRow.matches(':hover') || subBtns.some(b => b.matches(':hover')))) { subGraceLater(); return; } // back on something: re-check until it really leaves
      subHide();
    }, SUB_GRACE);
  }
  function subShow(li) {
    if (subRow && subRow !== li) subRow.classList.remove('sub-hot');
    subRow = li; li.classList.add('sub-hot');
    const t = li.dataset.sub, p = li.dataset.p || '', first = !li.classList.contains('substep');
    const del = T('ed.sub.del', { t: plain(t) });
    subBDel.title = del; subBDel.setAttribute('aria-label', del);
    subBPh.hidden = !first; // first-level rows only — a step is never a phase
    if (first) {
      const on = li.classList.contains('ph');
      subBPh.classList.toggle('on-ph', on);
      subBPh.setAttribute('aria-pressed', String(on));
      subBPh.querySelector('.etab-t').textContent = T('ed.sub.phase');
      subBPh.title = T(on ? 'ed.sub.phaseOff' : 'ed.sub.phaseOn');
    }
    subBStep.hidden = !(li.classList.contains('ph') && !li.classList.contains('done'));
    const sf = T('ed.sub.stepFor', { t: plain(t) });
    subBStep.querySelector('.etab-t').textContent = T('ed.sub.tabStep');
    subBStep.title = sf; subBStep.setAttribute('aria-label', sf);
    subBIco.querySelector('.icw').innerHTML = window.UI.taskIcon(curSubIcon(t)) || window.UI.icon('iconAdd');
    subBIco.querySelector('.etab-t').textContent = T('ed.sub.tabIcon');
    subBIco.title = T('ti.pick'); subBIco.setAttribute('aria-label', T('ti.pickFor', { t: plain(t) }));
    subBCopy.querySelector('.etab-t').textContent = T('etab.copy');
    subBCopy.title = T('sub.copy'); subBCopy.setAttribute('aria-label', T('sub.copy'));
    subBPrio.querySelector('.etab-t').textContent = T('ed.sub.tabPrio'); // the word stays (owner 2026-11-11); the bang rides beside it
    subBPrio.querySelector('.etab-b').textContent = p; subBPrio.querySelector('.etab-b').className = 'etab-b' + (p ? ' ' + bangCls(p) : '');
    subBPrio.className = 'etab etab-prio';
    subBPrio.title = T('ed.sub.prio');
    subBUp.hidden = li.classList.contains('done') || !!li.dataset.to; // an open, unlinked subtask only
    subBUp.querySelector('.etab-t').textContent = T('ed.sub.tabPromote');
    subBUp.title = T('sub.promote'); subBUp.setAttribute('aria-label', T('sub.promote') + ': ' + plain(t));
    subBtns.forEach(b => b.classList.toggle('on', !b.hidden));
    subPlace();
  }
  // the actions the tabs run — the same code the old in-row buttons ran, as named functions (M3)
  async function subPrioClick(li) { // one click steps the importance: none → ! → !! → !!! → none (owner 2026-09-29)
    await saveNow();
    const next = { '': '!', '!': '!!', '!!': '!!!', '!!!': null }[li.dataset.p || ''];
    window.SFX.play('tick'); await window.api.subtaskPriority(FILE, ID, li.dataset.sub, next, session);
    load(false);
  }
  async function subPhaseClick(li) {
    await saveNow();
    window.SFX.play('tick'); await window.api.subtaskPhase(FILE, ID, li.dataset.sub, !li.classList.contains('ph'), session);
    load(false);
  }
  async function subDelClick(li) {
    await saveNow();
    window.SFX.play('delete'); await window.api.deleteSubtask(FILE, ID, li.dataset.sub, session);
    load(false);
  }
  // the tabs hide: the step field takes over. That row stays muted until the pointer leaves it, or a fresh rest (the
  // pointer is still on it) would bring the group back over the field being typed in
  let subMute = null;
  function subStepClick(li) { window.SFX.play('tick'); subHide(); subMute = li.dataset.sub; openStep(li.dataset.sub); }
  subBDel.addEventListener('click', () => { if (subRow) subDelClick(subRow); });
  subBPh.addEventListener('click', () => { if (subRow) subPhaseClick(subRow); });
  subBStep.addEventListener('click', () => { if (subRow) subStepClick(subRow); });
  subBIco.addEventListener('click', () => { if (subRow) pickIcon(subBIco, subRow.dataset.sub, curSubIcon(subRow.dataset.sub)); });
  subBPrio.addEventListener('click', () => { if (subRow) subPrioClick(subRow); });
  subBUp.addEventListener('click', async () => { // the subtask lands under this task as its own task; the editor opens it (focus on it)
    if (!subRow) return;
    const title = subRow.dataset.sub;
    await saveNow(); subHide(); window.SFX.play('tick');
    const r = await window.api.promoteSubtask(FILE, ID, title);
    if (r && r.ok) await edit(r.file, r.id); else load(false);
  });
  // Copy (P6): the same plain text as the island / tasks-window subtask Copy — the title, then its description lines
  let copyT = null;
  subBCopy.addEventListener('click', async () => {
    if (!subRow) return;
    const t = subRow.dataset.sub, notes = subNotesMap[t] || [];
    await window.api.copyText([plain(t), ...notes].join('\n'));
    window.SFX.play('tick');
    subBCopy.querySelector('.cpi').innerHTML = window.UI.icon('check'); subBCopy.classList.add('done');
    clearTimeout(copyT); copyT = setTimeout(() => { subBCopy.querySelector('.cpi').innerHTML = window.UI.icon('copy'); subBCopy.classList.remove('done'); }, 1100);
  });
  // leaving the group itself (not back onto its row or another tab) starts the same grace as leaving the row
  subBtns.forEach(b => b.addEventListener('mouseleave', e => { if (subRow && !subRow.contains(e.relatedTarget) && !subBtns.some(x => x.contains(e.relatedTarget))) subGraceLater(); }));
  const subBlocked = () => selecting || !!subEditing || !!edDrag; // never while picking, renaming or dragging
  $('ed-subs').addEventListener('mouseover', e => {
    const li = e.target.closest('li[data-sub]');
    if (!li || subBlocked() || li.dataset.sub === subMute) return;
    if (li === subRow) { clearTimeout(subGraceT); if (subCand && subCand !== li) { clearTimeout(subRestT); subCand = null; } return; }
    if (li === subCand) return;
    clearTimeout(subRestT);
    if (subRow) subGraceLater(); // the old row keeps its tabs until the new rest lands
    subCand = li;
    const title = li.dataset.sub;
    subRestT = setTimeout(() => {
      const r = li.isConnected ? li : [...$('ed-subs').querySelectorAll('li[data-sub]')].find(x => x.dataset.sub === title);
      subCand = null;
      if (r && !subBlocked()) subShow(r);
    }, SUB_REST_MS);
  });
  $('ed-subs').addEventListener('mouseout', e => {
    const li = e.target.closest('li[data-sub]');
    if (!li || li.contains(e.relatedTarget) || subBtns.some(b => b.contains(e.relatedTarget))) return;
    if (li.dataset.sub === subMute) subMute = null; // left the row the step field opened from: it may rest again
    if (li === subCand) { clearTimeout(subRestT); subCand = null; return; } // left before the rest landed
    if (li === subRow) subGraceLater();
  });
  // keyboard focus is intent, like the tasks window: the focused row's tabs show at once, and hide when focus leaves them
  $('ed-subs').addEventListener('focusin', e => {
    const li = e.target.closest('.st') && e.target.closest('li[data-sub]');
    if (li && !subBlocked() && e.target.matches(':focus-visible') && li !== subRow) subShow(li);
  });
  $('ed-subs').addEventListener('focusout', () => {
    setTimeout(() => {
      if (!subRow) return;
      const a = document.activeElement;
      if (subRow.contains(a) || subBtns.some(b => b.contains(a)) || subRow.matches(':hover') || subBtns.some(b => b.matches(':hover'))) return;
      subHide();
    });
  });
  $('side-edit').addEventListener('scroll', () => subPlace());
  window.addEventListener('resize', () => subPlace());
  function startSubEdit(li) {
    if (subEditing) return;
    subHide(); // a rename field takes the row — the tabs step out (M3)
    const old = li.dataset.sub, st = li.querySelector('.st'), oldNotes = subNotesMap[old] || [];
    const input = document.createElement('textarea');
    input.rows = 1; input.className = 'sub-edit'; input.value = [old, ...oldNotes].join('\n'); input.spellcheck = true; // N2: title + description
    input.setAttribute('aria-label', T('ed.sub.rename'));
    st.replaceWith(input);
    window.UI.fmtBar(input);
    subEditing = old;
    input.focus(); input.select();
    let done = false;
    const finish = async commit => {
      if (done) return; done = true;
      const { title, notes } = window.UI.splitSub(input.value);
      subEditing = null;
      if (commit && title && (title !== old || notes.join('\n') !== oldNotes.join('\n'))) {
        await saveNow();
        const res = await window.api.renameSubtask(FILE, ID, old, title, session, notes);
        if (res && res.changed) { window.SFX.play('tick'); flashSaved(T('set.save.saved')); }
      }
      load(false);
    };
    window.UI.multiField(input, { onEnter: () => finish(true) });
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } // Esc cancels the rename, not the panel
    });
    input.addEventListener('blur', () => finish(true));
  }
  // ---- attachments (owner 2026-10-09): POINTERS on the task (a path, a link, an AI session to reopen), kept in app
  // state by main, never in the note. Added, edited and removed only here (and so while adding: Add opens this editor).
  // Attach → a type → for an AI session: the tool, Terminal or Desktop, then one of its recent sessions on this PC.
  // Files / folders also come by dropping them on the panel.
  // task / subtask icons (owner 2026-10-15): picked here only, kept in app state by the hidden id (never the note).
  // The title's icon sits inside the title field's start; each subtask has an icon slot before its text.
  let iconNow = null, subIcons = {};
  function paintIcon(name) {
    iconNow = name || null;
    const b = $('ed-icon');
    b.innerHTML = window.UI.taskIcon(iconNow) || window.UI.icon('iconAdd');
    b.classList.toggle('has', !!iconNow);
  }
  const curSubIcon = title => subIcons[title] || null;
  // M6 (owner 2026-11-11): the picker suggests from the title — the task's live first line (even mid-typing) or the
  // subtask's own — and seeds Recent on first run from every icon already on tasks / subtasks. The snapshot is fetched
  // ONLY when there is no saved 'icons.recent' yet, so opens stay snappy afterwards.
  async function pickIcon(anchor, subTitle, current) {
    window.SFX.play('tick');
    const title = subTitle != null ? subTitle : ($('ed-title').value.split('\n')[0] || '').trim();
    let usedIcons = null, has = false;
    try { has = localStorage.getItem('icons.recent') != null; } catch (e) {}
    if (!has) {
      usedIcons = [];
      const snap = await window.api.getSnapshot();
      for (const sec of (snap && snap.sections) || []) for (const t of sec.items || []) {
        if (t.icon) usedIcons.push(t.icon);
        for (const s of t.subs || []) if (s.i) usedIcons.push(s.i);
      }
    }
    window.UI.iconPicker(anchor, { current, title, usedIcons, onPick: async name => {
      await saveNow(); // a pending title edit lands first: the task is found by its current id
      const r = await window.api.iconSet(FILE, ID, subTitle, name);
      if (r && r.ok) { window.SFX.play(name ? 'starOn' : 'tick'); await load(false); flashSaved(T('set.save.saved')); } else flashSaved(T('ti.fail'), true);
    } });
  }
  $('ed-icon').addEventListener('click', () => pickIcon($('ed-icon'), null, iconNow));
  let att = [];
  let curTask = {}; // the loaded task (E2b): saveAtt repaints its images alongside a fresh attachment list
  let attOpen = false; try { attOpen = localStorage.getItem('ed.attOpen') === '1'; } catch (e) {} // folded by default, remembered per viewer
  function paintAttFold() {
    $('ed-att-fold').setAttribute('aria-expanded', String(attOpen));
    $('ed-att').hidden = !attOpen;
  }
  function paintAtt(t) {
    att = t.att || [];
    // the task's own images + its subtasks' (E2b), the same labels as the 📎 peek: "Task" / the subtask's title
    const imgRows = [...(t.imgs || []).map(n => ({ name: n, sub: null, label: T('img.task') })),
      ...(t.subs || []).flatMap(s => (s.im || []).map(n => ({ name: n, sub: s.t, label: plain(s.t) })))];
    const total = att.length + imgRows.length;
    $('ed-att-field').hidden = !total; // the block shows only when something is attached
    $('ed-att-count').textContent = total ? '· ' + total : '';
    paintAttFold();
    $('ed-att').innerHTML = att.map((a, i) => `<li data-i="${i}" tabindex="0" role="button" title="${esc(a.path || a.url || a.dir || '')}">${window.UI.icon(window.UI.attIcon(a))}<span class="an">${esc(a.name)}</span><span class="ah">${esc(window.UI.attHint(a))}</span>${window.UI.attCopyHtml(a, i)}<button class="sub-del" type="button" data-attdel="${i}" aria-label="${esc(T('att.del', { t: a.name }))}">&times;</button></li>`).join('')
      + imgRows.map(m => `<li data-img="${esc(m.name)}" tabindex="0" role="button">${window.UI.icon('image')}<span class="an">${esc(m.label)}</span><span class="ah">${esc(T('img.hint'))}</span><button class="scopy" type="button" data-imgcopy="${esc(m.name)}" title="${esc(T('img.copy'))}" aria-label="${esc(T('img.copy'))}">${window.UI.icon('copy')}</button><button class="sub-del" type="button" data-imgdel="${esc(m.name)}" data-imgsub="${esc(m.sub || '')}" aria-label="${esc(T('img.del'))}">&times;</button></li>`).join('');
    imgNames = imgRows.map(m => m.name); imgLabels = imgRows.map(m => m.label); // the header's Copy all / Export (owner 2026-11-22)
    $('ed-img-acts').hidden = !imgRows.length;
    $('ed-img-copy').querySelector('.att-act-t').textContent = T('img.copyAll', { n: imgRows.length });
    $('ed-img-export').querySelector('.att-act-t').textContent = T('img.export');
    $('ed-img-export').title = T('img.exportTitle');
  }
  async function saveAtt(list) {
    await saveNow(); // a pending title edit lands first: attachments are filed under the task's title
    const r = await window.api.attSet(FILE, ID, list);
    if (r && r.ok) { paintAtt({ ...curTask, att: r.att }); flashSaved(T('set.save.saved')); } else flashSaved(T('att.fail'), true); // the images didn't change — keep the task's
  }
  async function openAtt(li, i) { // same feedback as the peek: copied says so, a failure turns the hint red
    const r = await window.api.attOpen(FILE, ID, i);
    const hint = li.querySelector('.ah');
    if (r && r.copied) {
      li.classList.add('ok'); hint.textContent = T('att.copied');
      setTimeout(() => { li.classList.remove('ok'); if (att[i]) hint.textContent = window.UI.attHint(att[i]); }, 1400);
    } else if (!r || !r.ok) { li.classList.add('bad'); setTimeout(() => li.classList.remove('bad'), 1400); }
  }
  // the images' bulk actions sit on the Attachments line (owner 2026-11-22: "beside the Attachments word, and Export too")
  let imgNames = [], imgLabels = [];
  const actFlash = (b, text, bad) => { const t = b.querySelector('.att-act-t'), old = t.textContent; t.textContent = text; b.classList.toggle('bad', !!bad); b.classList.toggle('ok', !bad); setTimeout(() => { t.textContent = old; b.classList.remove('ok', 'bad'); }, 1400); };
  $('ed-img-copy').addEventListener('click', async () => { // every image of the task → the clipboard (one picture / several as files)
    const r = await window.api.imgCopy(imgNames);
    if (r && r.ok) { window.SFX.play('tick'); actFlash($('ed-img-copy'), T('sh.imgsCopied', { n: r.n })); } else actFlash($('ed-img-copy'), T('img.copyFail'), true);
  });
  $('ed-img-export').addEventListener('click', async () => { // every image → a folder the owner picks, named after its subtask
    const r = await window.api.imgExport(imgNames, imgLabels);
    if (r && r.ok) { window.SFX.play('tick'); actFlash($('ed-img-export'), T('img.exported', { n: r.n })); } else if (r && r.reason !== 'cancel') actFlash($('ed-img-export'), T('img.copyFail'), true);
  });
  $('ed-att').addEventListener('click', async e => {
    const gd = e.target.closest('[data-imgdel]'); // an image's × (E2b): the note line leaves, the FILE stays — Undo brings it back
    if (gd) { window.SFX.play('delete'); await saveNow(); await window.api.imgRemove(FILE, ID, gd.dataset.imgsub || null, gd.dataset.imgdel, session); load(false); return; }
    const d = e.target.closest('[data-attdel]');
    if (d) { window.SFX.play('delete'); saveAtt(att.filter((_, i) => i !== +d.dataset.attdel)); return; }
    const c = e.target.closest('[data-attcopy]'); // N1: copy its path / link / command / name, open nothing
    if (c) { const a = att[+c.dataset.attcopy]; if (a) window.api.copyText(window.UI.attCopyText(a)).then(() => { window.SFX.play('tick'); window.UI.copyFlash(c); }); return; }
    const ic = e.target.closest('[data-imgcopy]'); // Q6b: that image → the clipboard (one picture / several as files)
    if (ic) {
      const r = await window.api.imgCopy([ic.dataset.imgcopy]);
      if (r && r.ok) { window.SFX.play('tick'); window.UI.copyFlash(ic); }
      else { ic.closest('li').classList.add('bad'); setTimeout(() => { const li = ic.closest('li'); if (li) li.classList.remove('bad'); }, 1400); }
      return;
    }
    const gi = e.target.closest('li[data-img]'); // an image row (E2b): open it, same feedback as the peek
    if (gi) {
      const r = await window.api.imgOpen(gi.dataset.img), h = gi.querySelector('.ah');
      if (!r || !r.ok) { gi.classList.add('bad'); h.textContent = T(r && r.reason === 'missing' ? 'img.missing' : 'att.fail'); setTimeout(() => { gi.classList.remove('bad'); h.textContent = T('img.hint'); }, 1400); }
      return;
    }
    const li = e.target.closest('li[data-i]');
    if (li) openAtt(li, +li.dataset.i);
  });
  $('ed-att').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('button')) return; // the × keeps its own click
    const gi = e.target.closest('li[data-img]');
    if (gi) { e.preventDefault(); gi.click(); return; }
    const li = e.target.closest('li[data-i]');
    if (li) { e.preventDefault(); openAtt(li, +li.dataset.i); }
  });
  $('ed-att-fold').addEventListener('click', () => {
    attOpen = !attOpen;
    try { localStorage.setItem('ed.attOpen', attOpen ? '1' : '0'); } catch (e) {}
    window.SFX.play('tick');
    paintAttFold();
  });
  // the Attach steps take over the WHOLE editor view (owner 2026-10-09); the task's name stays on top. Back steps back,
  // and from the first step (or Esc, or once something is attached) the normal editor returns.
  const wiz = $('ed-att-wiz');
  let draft = {}, wizOpen = false;
  const choice = (data, ic, label, small) => `<button class="chip" type="button" ${data}>${ic ? window.UI.icon(ic) : ''}<span>${esc(label)}</span>${small ? `<small>${esc(small)}</small>` : ''}</button>`;
  function openWiz() {
    wizOpen = true; draft = {};
    $('att-task').textContent = $('ed-title').value.split('\n')[0];
    $('ed-form').hidden = true; $('ed-foot').hidden = true; $('ed-att-view').hidden = false;
    wizStep('type');
    $('ed-att-view').closest('.side-scroll').scrollTop = 0;
  }
  function closeWiz() {
    if (!wizOpen) return;
    wizOpen = false; draft = {}; wiz.innerHTML = '';
    $('ed-att-view').hidden = true; $('ed-form').hidden = false; $('ed-foot').hidden = false;
  }
  function stepBack() {
    if (draft.mode != null) { delete draft.mode; wizStep('mode'); }
    else if (draft.tool) { delete draft.tool; wizStep('tool'); }
    else if (draft.type) { draft = {}; wizStep('type'); }
    else { closeWiz(); $('ed-att-add').focus(); }
  }
  function paintSessions() {
    const q = ($('att-q') ? $('att-q').value : '').trim().toLowerCase(), list = draft.list || [];
    const hits = list.map((s, i) => [s, i]).filter(([s]) => !q || s.name.toLowerCase().includes(q) || s.dir.toLowerCase().includes(q));
    wiz.querySelector('.att-sess').innerHTML = !list.length ? `<div class="att-none">${esc(T('att.noSess'))}</div>`
      : hits.length ? hits.map(([s, i]) => `<button type="button" data-s="${i}"><span class="sn">${esc(s.name)}</span><span class="sd" dir="ltr">${esc(s.dir)}</span></button>`).join('')
      : `<div class="att-none">${esc(T('att.noMatch'))}</div>`;
  }
  async function wizStep(n) {
    if (n === 'type') {
      wiz.innerHTML = `<div class="att-step">${esc(T('att.q.type'))}</div><div class="att-choices">${[
        ['session', 'terminal'], ['file', 'file'], ['folder', 'folder'], ['link', 'link']
      ].map(([k, ic]) => choice(`data-type="${k}"`, ic, T('att.t.' + k))).join('')}<button class="chip" type="button" disabled>${window.UI.icon('file')}<span>${esc(T('att.t.email'))}</span><small>${esc(T('att.later'))}</small></button></div>`;
    } else if (n === 'tool') {
      wiz.innerHTML = `<div class="att-step">${esc(T('att.q.tool'))}</div><div class="att-choices">${[['claude', 'Claude Code'], ['codex', 'Codex'], ['opencode', 'opencode']].map(([k, v]) => choice(`data-tool="${k}"`, null, v)).join('')}</div>`;
    } else if (n === 'mode') {
      wiz.innerHTML = `<div class="att-step">${esc(T('att.q.mode'))}</div><div class="att-choices">${choice('data-mode="terminal"', 'terminal', T('att.cmd'), T('att.cmd.hint'))}${choice('data-mode="desktop"', 'monitor', T('att.app'), T('att.app.hint'))}</div>`;
    } else if (n === 'session') {
      // searchable (owner 2026-10-09): by name or folder
      wiz.innerHTML = `<div class="att-step">${esc(T('att.q.session'))}</div><input type="text" id="att-q" class="att-q" spellcheck="false" autocomplete="off" placeholder="${esc(T('att.q.find'))}" aria-label="${esc(T('att.q.find'))}"><div class="att-sess"><div class="att-none">${esc(T('att.loading'))}</div></div>`;
      $('att-q').addEventListener('input', paintSessions);
      setTimeout(() => $('att-q') && $('att-q').focus(), 30);
      const tool = draft.tool, list = await window.api.attSessions(tool);
      if (!wizOpen || draft.tool !== tool || draft.mode == null) return; // closed or moved on meanwhile
      draft.list = list; paintSessions();
    } else if (n === 'link') {
      wiz.innerHTML = `<div class="att-step">${esc(T('att.q.link'))}</div><div class="addsub"><input type="text" id="att-url" placeholder="https://…" dir="ltr" spellcheck="false"><button type="button" data-addlink>${esc(T('win.btn.add'))}</button></div>`;
      setTimeout(() => $('att-url').focus(), 30);
    }
  }
  $('ed-att-add').addEventListener('click', () => { window.SFX.play('tick'); openWiz(); });
  $('att-back').addEventListener('click', () => { window.SFX.play('tick'); stepBack(); });
  wiz.addEventListener('click', async e => {
    const el = k => e.target.closest(`[data-${k}]`);
    if (el('type')) {
      const k = el('type').dataset.type;
      if (k === 'session' || k === 'link') { draft = { type: k }; wizStep(k === 'session' ? 'tool' : 'link'); return; }
      const p = await window.api.attPick(k);
      if (!p) return;
      closeWiz(); saveAtt([...att, { type: k, path: p }]);
      return;
    }
    if (el('tool')) { draft.tool = el('tool').dataset.tool; wizStep('mode'); return; }
    if (el('mode')) { draft.mode = el('mode').dataset.mode; wizStep('session'); return; }
    if (el('s')) {
      const s = draft.list[+el('s').dataset.s];
      const a = { type: 'session', tool: draft.tool, mode: draft.mode, id: s.id, dir: s.dir, name: s.name };
      closeWiz(); saveAtt([...att, a]);
      return;
    }
    if (el('addlink')) {
      const v = $('att-url').value.trim();
      if (!/^https?:\/\/\S+$/i.test(v)) { window.Motion.nudge($('att-url')); $('att-url').focus(); return; }
      closeWiz(); saveAtt([...att, { type: 'link', url: v }]);
    }
  });
  $('ed-att-view').addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeWiz(); $('ed-att-add').focus(); }
    else if (e.key === 'Enter' && e.target.id === 'att-url') { e.preventDefault(); wiz.querySelector('[data-addlink]').click(); }
    else if (e.key === 'Enter' && e.target.id === 'att-q') { e.preventDefault(); const f = wiz.querySelector('[data-s]'); if (f) f.click(); }
  });
  // drop files / folders from Explorer anywhere on the editor
  $('side-edit').addEventListener('dragover', e => { if (kind === 'edit' && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); $('ed-form').classList.add('drop-on'); } });
  $('side-edit').addEventListener('dragleave', e => { if (!$('side-edit').contains(e.relatedTarget)) $('ed-form').classList.remove('drop-on'); });
  $('side-edit').addEventListener('drop', e => {
    $('ed-form').classList.remove('drop-on');
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
    if (kind !== 'edit' || !files.length) return;
    e.preventDefault();
    const add = files.map(f => window.api.pathOf(f)).filter(Boolean).map(p => ({ type: 'file', path: p })); // main tells file from folder
    if (add.length) { window.SFX.play('tick'); saveAtt([...att, ...add]); }
  });
  // ---- paste an image (owner 2026-11-12, E2b): Ctrl+V in the editor → a file + ONE link line under the subtask you
  // are on — focus first (a field that ADDS a subtask keeps the image pending until that subtask lands; a rename field
  // targets the renamed subtask), then the row under the pointer, then the floating tabs' row, else the task itself.
  const pendingImgs = { sub: [], step: [] }; // { name, line } waiting for the field that adds the subtask
  function paintPending() {
    const chip = (p, i, which) => `<span class="img-pending" title="${esc(T('img.pending'))}">${window.UI.icon('image')}<span>${esc(T('img.n', { n: i + 1 }))}</span><button class="sub-del" type="button" data-pendx="${which}" data-i="${i}" aria-label="${esc(T('img.del'))}">&times;</button></span>`;
    const fill = (el, list, which) => { if (!el) return; el.innerHTML = list.map((p, i) => chip(p, i, which)).join(''); el.hidden = !list.length; };
    fill($('ed-pend'), pendingImgs.sub, 'sub');
    if (pendingImgs.sub.length && selecting) $('ed-pend').hidden = true; // the add row hides while selecting — its chips follow
    fill(document.querySelector('[data-pendstep]'), pendingImgs.step, 'step');
  }
  // a waiting image that won't land (its ×, another task, the step field closing) deletes its FILE too (owner 2026-11-12)
  function discardPending(which, i = null) {
    const gone = i === null ? pendingImgs[which].splice(0) : pendingImgs[which].splice(i, 1);
    gone.forEach(p => window.api.imgDiscard(p.name));
  }
  side.addEventListener('click', e => { // a chip's ×: it leaves the list and its file is deleted
    const x = e.target.closest('[data-pendx]');
    if (!x || kind !== 'edit') return;
    e.stopPropagation();
    discardPending(x.dataset.pendx, +x.dataset.i);
    paintPending();
  });
  $('side-edit').addEventListener('paste', async e => {
    if (kind !== 'edit') return;
    const item = [...((e.clipboardData && e.clipboardData.items) || [])].find(i => i.kind === 'file' && /^image\//.test(i.type));
    if (!item) return; // no image on the clipboard: a normal text paste
    e.preventDefault();
    const f = item.getAsFile(); // read NOW — clipboard items die with the event
    const r = f && await window.api.imgSave(new Uint8Array(await f.arrayBuffer()));
    if (!r || !r.ok) { flashSaved(T(r && r.reason === 'big' ? 'img.big' : 'img.fail'), true); return; }
    const ae = document.activeElement;
    if (ae === $('ed-sub') || (ae && ae.classList.contains('step-in'))) { // the field adds a subtask: the image waits for it
      pendingImgs[ae === $('ed-sub') ? 'sub' : 'step'].push({ name: r.name, line: r.line });
      paintPending();
      return;
    }
    let subTitle = null;
    const renaming = ae && ae.classList.contains('sub-edit'); // the rename field (a step-in was caught above)
    const hovered = document.querySelector('#ed-subs li[data-sub]:hover');
    if (renaming) subTitle = (ae.closest('li[data-sub]') || {}).dataset?.sub || null;
    else if (hovered) subTitle = hovered.dataset.sub;
    else if (subRow) subTitle = subRow.dataset.sub; // the floating tab group is showing for that row
    await saveNow();
    await window.api.imgAttach(FILE, ID, subTitle, r.name, session);
    window.SFX.play('tick');
    await load(false);
    flashSaved(T(subTitle ? 'img.attachedTo' : 'img.attached', { t: plain(subTitle || '') }));
  });

  // Move subtasks (owner 2026-10-09, like WhatsApp's forward; replaced the per-subtask ↳ picker): Move… turns the list
  // into a selection (click subtasks to pick them), "Move to" opens the other OPEN tasks of both notes as the whole editor
  // view (no subtasks shown, searchable), one click moves every mvPicked subtask there (main 'move-subtasks', one Undo)
  // and the normal editor returns. Back = to the selection; Cancel / Esc = out of it.
  let selecting = false, moveOpen = false;
  const mvPicked = new Set();
  function setSelecting(on) {
    selecting = on; mvPicked.clear();
    if (on) subHide(); // picking takes the rows — the tabs step out (M3)
    $('ed-subs').classList.toggle('selecting', on);
    $('ed-subs').querySelectorAll('li.picked').forEach(li => li.classList.remove('picked'));
    paintSel();
  }
  function paintSel() {
    $('ed-move-bar').hidden = !selecting; $('ed-addsub-row').hidden = selecting; $('ed-sub-move').hidden = selecting || !$('ed-subs').querySelector('li[data-sub]');
    $('mv-count').textContent = mvPicked.size ? T('ed.mv.count', { n: mvPicked.size }) : T('ed.mv.hint');
    $('mv-count').classList.toggle('none', !mvPicked.size);
    $('mv-next').disabled = !mvPicked.size;
  }
  // one list at a time, like Share (owner 2026-10-09): the note (Work · Personal, hidden with one note) and Open · Done;
  // it opens on this task's note, Open. Every row carries its own file (snapshot sections are named, not filed).
  let mvSnap = null, mvPage = 'work', mvSub = 'open';
  function paintMoveList() {
    if (!mvSnap) return;
    const w = $('mv-q').value.trim().toLowerCase();
    const pool = mvSub === 'done' ? (mvSnap.done || []) : mvSnap.sections.flatMap(x => x.items).filter(x => !x.shadow); // a linked task once
    const its = pool.filter(t => t.file === mvPage && !(t.file === FILE && t.id === ID) && (!w || plain(t.title).toLowerCase().includes(w)));
    for (const [seg, k, v] of [['mv-page', 'page', mvPage], ['mv-sub', 'sub', mvSub]])
      $(seg).querySelectorAll('.seg-btn').forEach(b => { const on = b.dataset[k] === v; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); });
    $('mv-list').innerHTML = its.map(t => `<button class="mv-opt" type="button" role="option" data-file="${t.file}" data-id="${esc(t.id)}">${inline(t.title)}</button>`).join('')
      || `<div class="mv-none">${esc(T(w ? 'ed.mv.noMatch' : 'ed.mv.none'))}</div>`;
  }
  async function openMoveView() {
    moveOpen = true;
    $('mv-title').textContent = T('ed.mv.title', { n: mvPicked.size });
    $('ed-form').hidden = true; $('ed-foot').hidden = true; $('ed-move-view').hidden = false;
    $('mv-q').value = ''; mvPage = FILE; mvSub = 'open';
    $('ed-move-view').closest('.side-scroll').scrollTop = 0;
    mvSnap = await window.api.getSnapshot();
    const mode = mvSnap.settings && mvSnap.settings.mode;
    $('mv-page').hidden = !!mode && mode !== 'both';
    paintMoveList();
    $('mv-q').focus();
  }
  $('mv-page').addEventListener('click', e => { const b = e.target.closest('[data-page]'); if (b && b.dataset.page !== mvPage) { window.SFX.play('tick'); mvPage = b.dataset.page; paintMoveList(); } });
  $('mv-sub').addEventListener('click', e => { const b = e.target.closest('[data-sub]'); if (b && b.dataset.sub !== mvSub) { window.SFX.play('tick'); mvSub = b.dataset.sub; paintMoveList(); } });
  function closeMoveView() {
    if (!moveOpen) return;
    moveOpen = false;
    $('ed-move-view').hidden = true; $('ed-form').hidden = false; $('ed-foot').hidden = false;
  }
  function endMove() { closeMoveView(); if (selecting) setSelecting(false); }
  $('ed-sub-move').addEventListener('click', () => { window.SFX.play('tick'); setSelecting(true); });
  $('mv-cancel').addEventListener('click', () => { window.SFX.play('tick'); setSelecting(false); });
  $('mv-next').addEventListener('click', () => { if (mvPicked.size) { window.SFX.play('tick'); openMoveView(); } });
  $('mv-back').addEventListener('click', () => { window.SFX.play('tick'); closeMoveView(); $('mv-next').focus(); });
  $('mv-q').addEventListener('input', paintMoveList);
  $('ed-move-view').addEventListener('keydown', e => {
    const o = [...$('mv-list').querySelectorAll('.mv-opt')], i = o.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMoveView(); $('mv-next').focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (o.length) o[i === -1 ? (e.key === 'ArrowDown' ? 0 : o.length - 1) : (i + (e.key === 'ArrowDown' ? 1 : o.length - 1)) % o.length].focus(); }
    else if (e.key === 'Enter' && e.target.id === 'mv-q' && o[0]) { e.preventDefault(); o[0].click(); }
  });
  $('mv-list').addEventListener('click', async e => {
    const o = e.target.closest('.mv-opt');
    if (!o) return;
    const titles = [...mvPicked];
    await saveNow();
    window.SFX.play('tick');
    const r = await window.api.moveSubtasks(FILE, ID, titles, o.dataset.file, o.dataset.id);
    endMove();
    flashSaved(r && r.ok ? T('ed.mv.done') : T('att.fail'), !(r && r.ok));
    load(false);
  });
  // ---- Share THIS task (owner 2026-11-22): the Share panel's choices for the open task only — format, Subtasks,
  // Priority / Dates / Images — with a live preview and Copy · Copy images · Export .md · WhatsApp, as a view inside the
  // editor like Attach / Move to. The options ARE the Share panel's (opts / saveOpts, per format, remembered), so both
  // places stay in step. The ✕-side share icon opens it; Back or Esc returns to the editor.
  let shareOpen = false, esFmt = 'text';
  const esTask = () => (curTask && curTask.id === ID ? curTask : null);
  const esText = imgDir => {
    const t = esTask(), o = opts[esFmt];
    return t ? window.ShareText.taskText(t, esFmt, { withSubs: o.subs, withPrio: o.prio, withDates: o.dates, imgDir: esFmt === 'md' ? imgDir : null }) : '';
  };
  function esImgs() { // the task's images + its subtasks' as the current Subtasks option shows them (like the Share panel's)
    const t = esTask(), mode = opts[esFmt].subs, out = [];
    if (!t) return out;
    const add = ns => { for (const n of ns || []) if (!out.includes(n)) out.push(n); };
    add(t.imgs);
    if (mode !== 'off') for (const s of mode === 'phases' ? window.ShareText.phaseSubs(t.subs) : t.subs || []) {
      if (mode === 'open' && s.done) continue;
      add(s.im);
    }
    return out;
  }
  function paintShareView() {
    const o = opts[esFmt];
    $('es-fmt').querySelectorAll('[data-fmt]').forEach(b => { const on = b.dataset.fmt === esFmt; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); });
    $('es-subs').querySelectorAll('[data-subs]').forEach(b => { const on = b.dataset.subs === o.subs; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); });
    for (const [id, k] of [['es-prio', 'prio'], ['es-dates', 'dates'], ['es-imgs', 'imgs']]) { const v = !!o[k]; $(id).classList.toggle('on', v); $(id).setAttribute('aria-pressed', v); }
    $('es-imgs').disabled = esFmt === 'text'; // Images is Markdown-only (Q6): text can't carry pictures
    $('es-imgs').title = T(esFmt === 'text' ? 'sh.opt.imgsOnlyMd' : 'sh.opt.imgsTitle');
    $('es-prev').textContent = esText(null); // what Copy gives
    const n = esImgs().length;
    $('es-copyimgs').hidden = !n;
    if (n) $('es-copyimgs').textContent = T('sh.imgs', { n });
  }
  async function openShareView() {
    if (shareOpen) { closeShareView(); return; } // the icon toggles the view
    closeWiz(); endMove(); subHide(); toggleMenu(false);
    await saveNow(); // a pending edit lands first, so the text is the note as it is now
    shareOpen = true;
    esFmt = fmtFrom(await window.api.getSnapshot()); // the Share setting's format, like the Share panel
    await load(false); // fresh curTask (and the form stays hidden while shareOpen)
    $('es-title').textContent = $('ed-title').value.split('\n')[0];
    $('es-note').textContent = '';
    $('ed-form').hidden = true; $('ed-foot').hidden = true; $('ed-share-view').hidden = false; $('es-foot').hidden = false; // its actions sit in their own pinned foot
    $('ed-share').classList.add('on');
    paintShareView();
    $('ed-share-view').closest('.side-scroll').scrollTop = 0;
    $('es-copy').focus();
  }
  function closeShareView() {
    if (!shareOpen) return;
    shareOpen = false;
    $('ed-share').classList.remove('on');
    $('ed-share-view').hidden = true; $('es-foot').hidden = true; $('ed-form').hidden = false; $('ed-foot').hidden = false;
  }
  const esFlash = (b, text) => { const old = b.textContent; b.textContent = text; setTimeout(() => { b.textContent = old; }, 1200); };
  $('ed-share').addEventListener('click', () => { window.SFX.play('tick'); openShareView(); });
  // Copy ID (owner 2026-12-09): "id:<uid>" — the task line's hidden id, stable across renames — to hand to an AI
  $('ed-alert').addEventListener('click', async () => {
    if (!curTask || !curTask.uid) return;
    await saveNow(); window.SFX.play(curTask.alertOff ? 'tick' : 'starOff');
    await window.api.dueStop(curTask.uid, !curTask.alertOff); load(false);
  });
  $('ed-from').addEventListener('click', async e => { // ↳ from: open the parent · × unlink (both ways, one Undo)
    const go = e.target.closest('[data-fromopen]'), x = e.target.closest('[data-unlink]');
    if (go) { window.SFX.play('tick'); await edit(go.dataset.file, go.dataset.fromopen); }
    else if (x && x.dataset.unlink) { await saveNow(); window.SFX.play('delete'); await window.api.unlinkTask(x.dataset.unlink); load(false); }
  });
  $('ed-copyid').addEventListener('click', async () => {
    const b = $('ed-copyid');
    if (!curTask || !curTask.uid) { window.Motion.nudge(b); return; }
    await window.api.copyText('id:' + curTask.uid); window.SFX.play('tick');
    b.classList.add('on'); flashSaved(T('etab.copied'));
    setTimeout(() => b.classList.remove('on'), 900);
  });
  $('es-back').addEventListener('click', () => { window.SFX.play('tick'); closeShareView(); $('ed-share').focus(); });
  for (const el of [$('ed-share-view'), $('es-foot')]) // the view AND its pinned foot: Esc steps back to the editor, never closes the panel
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeShareView(); $('ed-share').focus(); } });
  $('es-fmt').addEventListener('click', e => { const b = e.target.closest('[data-fmt]'); if (b && b.dataset.fmt !== esFmt) { window.SFX.play('tick'); esFmt = b.dataset.fmt; paintShareView(); } });
  $('es-subs').addEventListener('click', e => { const b = e.target.closest('[data-subs]'); if (b && b.dataset.subs !== opts[esFmt].subs) { window.SFX.play('tick'); opts[esFmt].subs = b.dataset.subs; saveOpts(); paintShareView(); } });
  for (const [id, k] of [['es-prio', 'prio'], ['es-dates', 'dates'], ['es-imgs', 'imgs']])
    $(id).addEventListener('click', () => { opts[esFmt][k] = !opts[esFmt][k]; window.SFX.play('tick'); saveOpts(); paintShareView(); });
  $('es-copy').addEventListener('click', async () => { await window.api.copyText(esText(null)); window.SFX.play('tick'); esFlash($('es-copy'), T('sh.copied')); });
  $('es-copyimgs').addEventListener('click', async () => {
    const r = await window.api.imgCopy(esImgs());
    if (r && r.ok) { window.SFX.play('tick'); esFlash($('es-copyimgs'), T('sh.imgsCopied', { n: r.n })); } else $('es-note').textContent = T('img.copyFail');
  });
  $('es-wa').addEventListener('click', async () => { // WhatsApp is always plain text, like the Share panel's
    const o = opts.text, t = esTask();
    const res = t && await window.api.openWhatsApp(window.ShareText.taskText(t, 'text', { withSubs: o.subs, withPrio: o.prio, withDates: o.dates }));
    window.SFX.play('tick');
    $('es-note').textContent = !(res && res.ok) ? T('sh.wa.fail') : res.paste ? T('sh.wa.paste') : T('sh.wa.opened');
  });
  $('es-export').addEventListener('click', async () => { // always Markdown (the Markdown options), like the Share panel's Export
    const t = esTask(), o = opts.md;
    if (!t) return;
    const res = await window.api.exportMd(window.ShareText.taskText(t, 'md', { withSubs: o.subs, withPrio: o.prio, withDates: o.dates, imgDir: o.imgs ? '{{images}}' : null }));
    if (res && res.ok) { window.SFX.play('tick'); $('es-note').textContent = T('sh.savedFile', { f: res.path.split(/[\\/]/).pop() }); $('es-note').title = res.path; }
  });
  const edSubField = window.UI.multiField($('ed-sub'), { onEnter: () => $('ed-addsub').click(), maxLines: 6 }); // N2: Enter adds, Shift+Enter a description line; grows to 6 lines (owner 2026-11-28, T1)
  // ---- the new-subtask field's tabs (owner 2026-11-28, T1 pick B, demo design-demos/subtask-add-options.html): the row
  // tabs' look (.etab) for Priority · Phase · Icon, risen over the field's top edge while you type in it. They set what the
  // NEXT Add creates, then reset. Pressing a tab never takes the field's focus.
  const addOpt = { p: '', ph: false, icon: null };
  const addTabs = document.createElement('div'); addTabs.className = 'add-tabs';
  const addMk = cls => { const b = document.createElement('button'); b.type = 'button'; b.className = 'etab ' + cls; b.tabIndex = -1; addTabs.appendChild(b); return b; };
  const addBPrio = addMk('etab-prio'), addBPh = addMk('etab-ph'), addBIco = addMk('etab-ico');
  addTabs.appendChild(Object.assign(document.createElement('span'), { className: 'add-sp' })); // the 📌 Routine tab sits at the END of the line (owner 2026-11-29, T2)
  const addBRout = addMk('etab-rout');
  addBRout.innerHTML = window.UI.icon('pin') + '<span class="etab-t"></span>';
  let routines = [], curSubTitles = new Set();
  addBPrio.innerHTML = '<span class="etab-t"></span><span class="etab-b"></span>';
  addBPh.innerHTML = '<span class="etab-t"></span>';
  addBIco.innerHTML = '<span class="icw"></span><span class="etab-t"></span>';
  $('ed-addsub-row').appendChild(addTabs);
  let addIcoOpen = false;
  function paintAddTabs() {
    addBPrio.querySelector('.etab-t').textContent = T('ed.sub.tabPrio'); addBPrio.title = T('ed.sub.prio');
    const b = addBPrio.querySelector('.etab-b'); b.textContent = addOpt.p; b.className = 'etab-b' + (addOpt.p ? ' ' + bangCls(addOpt.p) : '');
    addBPh.querySelector('.etab-t').textContent = T('ed.sub.phase'); addBPh.classList.toggle('on-ph', addOpt.ph);
    addBPh.setAttribute('aria-pressed', String(addOpt.ph)); addBPh.title = T(addOpt.ph ? 'ed.sub.phaseOff' : 'ed.sub.phaseOn');
    addBIco.querySelector('.icw').innerHTML = window.UI.taskIcon(addOpt.icon) || window.UI.icon('iconAdd');
    addBIco.querySelector('.etab-t').textContent = T('ed.sub.tabIcon'); addBIco.title = T('ti.pick');
    addBRout.querySelector('.etab-t').textContent = T('pin.routine'); addBRout.title = T('pin.routineTitle');
    addBRout.hidden = !routines.length;
  }
  const addTabsOn = on => [addBPrio, addBPh, addBIco, addBRout].forEach(x => x.classList.toggle('on', on));
  function addReset() { addOpt.p = ''; addOpt.ph = false; addOpt.icon = null; paintAddTabs(); }
  addTabs.addEventListener('mousedown', e => e.preventDefault()); // the field keeps its focus (and the tabs stay up)
  addBPrio.addEventListener('click', () => { addOpt.p = { '': '!', '!': '!!', '!!': '!!!', '!!!': '' }[addOpt.p]; window.SFX.play('tick'); paintAddTabs(); });
  addBPh.addEventListener('click', () => { addOpt.ph = !addOpt.ph; window.SFX.play('tick'); paintAddTabs(); });
  // ---- the 📌 Routine list (owner 2026-11-29, T2 pick B): search · one group per routine · 4 items a group, then
  // "··· N more" (a search shows every match) · an item with steps shows how many. Click = add it to THIS task (a phase
  // brings its steps); Shift+click keeps the list open; Esc closes. One editor session = one Undo, like any subtask add.
  const R_CAP = 4;
  let rPick = null, rMore = false;
  function rPickClose() { if (rPick) { rPick.remove(); rPick = null; addBRout.classList.remove('on-rout'); } }
  async function routineTake(itemFile, itemId, keep) {
    await saveNow();
    window.SFX.play('add');
    await window.api.routineAdd(itemFile, itemId, ID, session, FILE); // a pinned task with subtasks lands as a phase with them as steps
    sugg.hidden = true;
    await load(false);
    if (keep && rPick) paintRPick(); else { rPickClose(); $('ed-sub').focus({ preventScroll: true }); }
  }
  function paintRPick() {
    const q = rPick.querySelector('input').value.trim().toLowerCase();
    const list = rPick.querySelector('.rp-list');
    list.innerHTML = ['work', 'personal'].map(f => { // one group per note: its pinned tasks
      const all = routines.filter(p => p.file === f && (!q || p.title.toLowerCase().includes(q)));
      if (!all.length) return '';
      const shown = q || rMore ? all : all.slice(0, R_CAP), hid = all.length - shown.length;
      return `<div class="rp-g">${window.UI.icon('pin')}${esc(T(f === 'work' ? 'pin.blockWork' : 'pin.blockPersonal'))}</div>` + shown.map(p => { const n = p.subs.length, had = curSubTitles.has(p.title);
        return `<button type="button" class="rp-i${had ? ' had' : ''}" data-rpf="${p.file}" data-rpid="${esc(p.id)}">${p.priority ? `<span class="bang ${bangCls(p.priority)}">${esc(p.priority)}</span>` : ''}<span class="rp-t">${window.UI.taskIcon(p.icon)}${inline(p.title)}</span><span class="rp-n">${esc(had ? T('pin.added') : n ? T('pin.steps', { n }) : '')}</span></button>`; }).join('')
        + (hid ? `<button type="button" class="rp-more" data-rpmore>${esc(T('pin.more', { n: hid }))}</button>` : '');
    }).join('') || `<div class="rp-none">${esc(T(routines.length ? 'pin.noMatch' : 'pin.none'))}</div>`;
  }
  addBRout.addEventListener('click', () => {
    if (rPick) { rPickClose(); $('ed-sub').focus({ preventScroll: true }); return; }
    window.SFX.play('tick'); rMore = false;
    rPick = document.createElement('div'); rPick.className = 'rpick'; rPick.setAttribute('role', 'dialog'); rPick.setAttribute('aria-label', T('pin.routineTitle'));
    rPick.innerHTML = `<input type="text" class="rp-q" spellcheck="false" autocomplete="off" placeholder="${esc(T('pin.search'))}"><div class="rp-list"></div><div class="rp-foot">${esc(T('pin.foot'))}</div>`;
    $('ed-addsub-row').appendChild(rPick); addBRout.classList.add('on-rout');
    paintRPick();
    const qf = rPick.querySelector('input');
    qf.addEventListener('input', paintRPick);
    qf.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); rPickClose(); $('ed-sub').focus({ preventScroll: true }); }
      else if (e.key === 'Enter') { e.preventDefault(); const f = rPick.querySelector('.rp-i'); if (f) routineTake(f.dataset.rpf, f.dataset.rpid, e.shiftKey); }
    });
    rPick.addEventListener('mousedown', e => { if (!e.target.closest('input')) e.preventDefault(); });
    rPick.addEventListener('click', e => {
      if (e.target.closest('[data-rpmore]')) { rMore = true; paintRPick(); return; }
      const b = e.target.closest('.rp-i'); if (b) routineTake(b.dataset.rpf, b.dataset.rpid, e.shiftKey);
    });
    qf.focus({ preventScroll: true });
  });
  // the typing suggestion (T2): two letters that match a routine item show it at the END of the field; Tab (or a click)
  // takes it, more typing / Esc lets it go. Only the first line counts (a description never suggests).
  const sugg = document.createElement('button');
  sugg.type = 'button'; sugg.className = 'rsugg'; sugg.hidden = true; sugg.tabIndex = -1;
  $('ed-addsub-row').appendChild(sugg);
  function suggest() {
    const v = $('ed-sub').value.split('\n')[0].trim().toLowerCase();
    let hit = null;
    if (v.length >= 2) hit = routines.find(p => p.title.toLowerCase().includes(v)) || null;
    sugg.hidden = !hit;
    if (!hit) return;
    const n = hit.subs.length;
    sugg.dataset.rpf = hit.file; sugg.dataset.rpid = hit.id;
    sugg.innerHTML = `${window.UI.icon('pin')}<span class="rs-t">${inline(hit.title)}${n ? ' · ' + esc(T('pin.steps', { n })) : ''}</span><kbd>Tab</kbd>`;
    sugg.title = T('pin.suggTitle');
    const ta = $('ed-sub'), row = $('ed-addsub-row').getBoundingClientRect(), tb = ta.getBoundingClientRect(), rtl = getComputedStyle(ta).direction === 'rtl';
    sugg.style.top = (tb.top - row.top + 4) + 'px';
    if (rtl) { sugg.style.left = (tb.left - row.left + 4) + 'px'; sugg.style.right = ''; } else { sugg.style.right = (row.right - tb.right + 4) + 'px'; sugg.style.left = ''; }
  }
  const takeSugg = async () => { const d = sugg.dataset; $('ed-sub').value = ''; edSubField.grow(); await routineTake(d.rpf, d.rpid, false); };
  $('ed-sub').addEventListener('input', suggest);
  $('ed-sub').addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.shiftKey && !sugg.hidden) { e.preventDefault(); takeSugg(); }
    else if (e.key === 'Escape' && !sugg.hidden) { e.preventDefault(); e.stopPropagation(); sugg.hidden = true; }
  });
  sugg.addEventListener('mousedown', e => e.preventDefault());
  sugg.addEventListener('click', takeSugg);
  addBIco.addEventListener('click', () => {
    addIcoOpen = true;
    window.UI.iconPicker(addBIco, { current: addOpt.icon, title: $('ed-sub').value.split('\n')[0].trim(), onPick: name => { addOpt.icon = name || null; addIcoOpen = false; paintAddTabs(); $('ed-sub').focus({ preventScroll: true }); } });
  });
  $('ed-sub').addEventListener('focus', () => { paintAddTabs(); addTabsOn(true); });
  $('ed-sub').addEventListener('blur', () => setTimeout(() => { // a pick in the icon / routine list keeps them; anywhere else hides them
    if (document.activeElement === $('ed-sub') || (addIcoOpen && document.querySelector('.ipick')) || rPick) return;
    addIcoOpen = false; addTabsOn(false);
  }, 0));
  // the icon list left open, then a press anywhere else: no blur fires on the field any more, so this one hides them
  document.addEventListener('pointerdown', e => {
    if (!addBPrio.classList.contains('on') || e.target.closest('#ed-sub, .add-tabs, .ipick, .rpick, .rsugg')) return;
    addIcoOpen = false; rPickClose(); addTabsOn(false);
  }, true);
  // ---- blank-line blocks (owner 2026-11-15, P1–P4): text whose parts are separated by blank lines can become several
  // subtasks — steps under that phase for the step field — after a small confirm, NEVER several tasks. ONE helper serves
  // both subtask fields; pending images of the field land with the FIRST item (E2b). Setting: Advanced "splitBlocks". ----
  let splitOn = true; // load() refreshes it from every snapshot (P5)
  let splitT = null, askOpen = false; // askOpen: a card is up — it owns the field's Add / focusout
  const splitBtn = field => {
    if (field === $('ed-sub')) return $('ed-addsub');
    const li = field.closest('li');
    return li ? li.querySelector('.step-go') : null;
  };
  function splitBadge(field, text) { // the ✂ N hint on the field's Add button, 400 ms after the last keystroke (P4a)
    const btn = splitBtn(field), old = btn && btn.querySelector('.split-badge');
    if (old) old.remove();
    if (btn && text) { const b = document.createElement('span'); b.className = 'split-badge'; b.textContent = text; btn.appendChild(b); }
  }
  function splitHint(e) {
    const field = e.target;
    clearTimeout(splitT);
    if (!field.value.trim() && field.dataset.oneItem) delete field.dataset.oneItem; // the "as one" mark leaves with the text
    splitT = setTimeout(() => {
      const n = field.isConnected ? window.Blocks.count(field.value) : 0;
      splitBadge(field, splitOn && !field.dataset.oneItem && n >= 2 ? '✂ ' + n : null);
    }, 400);
  }
  function splitPaste(e) { // P2: the paste lands first, then a 2+ block value asks
    const field = e.target;
    if (!splitOn || [...((e.clipboardData && e.clipboardData.items) || [])].some(i => i.kind === 'file' && /^image\//.test(i.type))) return; // image pastes belong to E2
    const text = e.clipboardData.getData('text/plain');
    if (window.Blocks.count(field.value.slice(0, field.selectionStart) + text + field.value.slice(field.selectionEnd)) < 2) return; // one part: the native paste (and its Ctrl+Z)
    e.preventDefault();
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true })); // multiField grow / the ✂ hint follow
    if (window.Blocks.count(field.value) >= 2) askSplit(field, 'paste');
  }
  function askSplit(field, mode, run) {
    if (askOpen) return;
    const n = window.Blocks.count(field.value);
    askOpen = true;
    window.UI.splitAsk(field, {
      q: T('sp.q.subs', { n }), yes: T('sp.yes.subs', { n }), no: T(mode === 'paste' ? 'sp.no.paste' : 'sp.no.add'),
      preview: window.Blocks.items(field.value).map(i => i.title),
      onYes: () => { askOpen = false; splitSubs(field); },
      onNo: () => {
        askOpen = false;
        field.dataset.oneItem = '1'; // the next Add of this text does not ask again
        splitBadge(field, null);
        if (run) run(); // "Add as one": today's add, unchanged
        else field.focus({ preventScroll: true }); // "Paste as one": the text simply stays
      }
    });
  }
  async function splitSubs(field) { // the split path: N subtasks in ONE write, the session's one Undo
    const which = field === $('ed-sub') ? 'sub' : 'step';
    const items = window.Blocks.items(field.value);
    items[0].notes = [...items[0].notes, ...pendingImgs[which].map(p => p.line)]; // its waiting images land with the first (E2b)
    pendingImgs[which] = [];
    await saveNow();
    await window.api.addSubtasks(FILE, ID, items, session, which === 'step' ? field.dataset.under : undefined);
    field.value = '';
    delete field.dataset.oneItem;
    splitBadge(field, null);
    if (which === 'sub') edSubField.grow(); else stepFocus = true; // a step field stays open after a split, like Enter
    await load(false);
    flashSaved(T('sp.done', { n: items.length }));
    window.SFX.play('tick');
  }
  $('ed-sub').addEventListener('input', splitHint);
  $('ed-subs').addEventListener('input', e => { if (e.target.classList.contains('step-in')) splitHint(e); }); // the step field re-renders: delegate
  $('ed-sub').addEventListener('paste', splitPaste);
  $('ed-subs').addEventListener('paste', e => { if (e.target.classList.contains('step-in')) splitPaste(e); });
  async function addSubNow() { // today's add, unchanged (P4b: "Add as one" runs it too)
    const field = $('ed-sub');
    const { title, notes } = window.UI.splitSub(field.value);
    if (!title) { window.Motion.nudge(field); field.focus(); return; } // empty field: its waiting images keep waiting (E2b)
    await saveNow();
    window.SFX.play('tick');
    await window.api.addSubtask(FILE, ID, (addOpt.p ? addOpt.p + ' ' : '') + title, session, undefined, [...notes, ...pendingImgs.sub.map(p => p.line)], { phase: addOpt.ph, icon: addOpt.icon }); // E2b: its waiting images land with it; T1: the tabs' choices
    pendingImgs.sub = [];
    addReset(); // T1: the next subtask starts clean
    sugg.hidden = true;
    field.value = '';
    delete field.dataset.oneItem;
    splitBadge(field, null);
    edSubField.grow();
    load(false);
  }
  $('ed-addsub').addEventListener('click', async () => {
    const field = $('ed-sub');
    if (splitOn && !field.dataset.oneItem && window.Blocks.count(field.value) >= 2) { askSplit(field, 'add', addSubNow); return; } // P4b: re-checks the text itself
    await addSubNow();
  });
  // ⋯ menu — the rare, structural actions live here, out of the way
  function toggleMenu(open) {
    const m = $('ed-menu');
    open = open === undefined ? m.hidden : open;
    m.hidden = !open;
    $('ed-more').setAttribute('aria-expanded', open);
    if (open) m.querySelector('[role=menuitem]').focus();
  }
  $('ed-more').addEventListener('click', () => toggleMenu());
  document.addEventListener('click', e => { if (!$('ed-menu').hidden && !e.target.closest('.menu-wrap')) toggleMenu(false); });
  $('ed-menu').addEventListener('keydown', e => {
    const items = [...$('ed-menu').querySelectorAll('[role=menuitem]')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  });
  $('ed-up').addEventListener('click', async () => { toggleMenu(false); await saveNow(); window.SFX.play('tick'); await window.api.moveTask(FILE, ID, 'up'); load(false); });
  $('ed-down').addEventListener('click', async () => { toggleMenu(false); await saveNow(); window.SFX.play('tick'); await window.api.moveTask(FILE, ID, 'down'); load(false); });
  // linked / moved between notes (owner 2026-10-10). Link = also SHOW this task in the other note (app state, the other
  // .md never changes); Move = the whole task block really moves into the other note. Both one Undo. Hidden when the
  // other note is switched off (one-note mode).
  let linkedTo = null;
  function paintNoteMenu(t, mode) {
    const other = t.file === 'work' ? 'personal' : 'work', note = T(other === 'work' ? 'win.tab.work' : 'win.tab.personal');
    const both = !mode || mode === 'both';
    linkedTo = t.linked || null;
    $('ed-link').hidden = $('ed-move-note').hidden = !both;
    $('ed-link').textContent = T(linkedTo ? 'ed.unlink' : 'ed.link', { n: note });
    $('ed-move-note').textContent = T('ed.moveNote', { n: note });
  }
  // the 📌 routine (owner 2026-11-28/29, T3): Pin / Unpin in the ⋯ menu (one Undo, the session's). A pinned task is never
  // Now and never completes — its items tick for today — so those two controls step aside while it is pinned
  let pinNow = false;
  function paintPin(t) {
    pinNow = !!t.pin;
    $('ed-pin').textContent = T(pinNow ? 'ed.unpin' : 'ed.pin');
    $('ed-active').hidden = pinNow; $('ed-complete').hidden = pinNow;
  }
  $('ed-pin').addEventListener('click', async () => {
    toggleMenu(false); await saveNow(); window.SFX.play(pinNow ? 'starOff' : 'starOn');
    const r = await window.api.pinSet(FILE, ID, !pinNow, session);
    if (r && r.id && r.id !== ID) { window.dispatchEvent(new CustomEvent('task-id', { detail: { from: ID, to: r.id } })); ID = r.id; } // the id carries the pin (T3-R)
    load(false);
  });
  $('ed-link').addEventListener('click', async () => {
    toggleMenu(false); await saveNow(); window.SFX.play('tick');
    await window.api.linkTask(FILE, ID, !linkedTo); load(false);
  });
  $('ed-move-note').addEventListener('click', async () => {
    toggleMenu(false); await saveNow(); window.SFX.play('tick');
    const r = await window.api.moveTaskNote(FILE, ID);
    if (!r || !r.ok || !r.id) return load(false);
    window.dispatchEvent(new CustomEvent('task-moved', { detail: { file: r.file, id: r.id } })); // the window shows that tab
    dirty = false; edit(r.file, r.id); // the editor follows the task
  });
  $('ed-delete').addEventListener('click', async () => {
    toggleMenu(false); await saveNow();
    window.SFX.play('delete'); await window.api.deleteTask(ID, FILE); // undo lives in the window's toast
    dirty = false; close();
  });
  // Complete — the sound plays with the write, then the panel slides away (the preview-line strike went with the row)
  $('ed-complete').addEventListener('click', async () => {
    await saveNow();
    window.SFX.play('complete');
    try { await window.api.complete(ID, FILE); close(); } catch (err) { updatePreview(); }
  });

  // ---------- share ----------
  // Owner 2026-09-29: a page per note (Work · Personal), each with Open (Now + open, two foldable sections) and Done
  // lists — never mixed. ONE selection across every page and list; the foot counts it and builds ONE message
  // (lib/share.js: a Work block, then a Personal block). A search filters the list you're on (picks elsewhere stay).
  // Long lists render a first batch and load more as you scroll.
  let shSnap = null, fmt = 'text', page = 'work', sub = 'open', query = '';
  const sel = new Set(); // keys: 'o:<id>' open, 'd:<id>' done — picks survive page switches while the app runs
  const folded = { now: false, open: false };
  // day filter (#12, owner 2026-10-05): All · Today · Yesterday · Pick… (a day or a range). Every opening starts on
  // All; a filter ON shows on the Day chip (accent + a × back to All). It filters tasks, never their subtasks
  // (lib/share.js taskInDay). Yesterday or one picked day = from that day UNTIL NOW; only a second click sets an earlier end.
  let dayMode = 'all', pickA = null, pickB = null, calMonth = null;
  const DAY = 864e5;
  const midnight = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  function dayFilter() {
    const R = window.ShareText.dayRange, t0 = midnight();
    if (dayMode === 'today') return R(t0);
    if (dayMode === 'yday') return R(new Date(t0.getTime() - DAY), t0);
    if (dayMode === 'pick' && pickA) return R(pickA, pickB || t0);
    return null;
  }
  const dShort = d => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  function dayLabel() { // the message header's date: the day (or span) the message covers
    const f = dayFilter();
    if (!f) return dShort(new Date());
    const a = new Date(f.from), b = new Date(f.to);
    return midnight(a).getTime() === midnight(b).getTime() ? dShort(a) : `${dShort(a)} – ${dShort(b)}`;
  }
  // Finished subtasks under a day filter: a general choice (Day menu: All · In range, remembered) + exceptions — a click on
  // a row's counter flips that one task (kept while the app runs; changing the general choice clears them). Open subtasks
  // always stay.
  let rangeSubs = false; try { rangeSubs = localStorage.getItem('share.daySubs') === 'range'; } catch (e) {}
  const flipped = new Set(); // keyOf(task)
  const trims = t => !!dayFilter() && window.ShareText.taskInDay(t, dayFilter()) && flipped.has(keyOf(t)) !== rangeSubs;
  const inMessage = t => (trims(t) ? window.ShareText.trimSubs(t, dayFilter()) : t); // the task as the message shows it
  const STEP = 30;
  let limit = STEP;
  // Include toggles (owner 2026-09-30): Subtasks · Priority · Dates in BOTH formats, remembered PER format — Markdown starts
  // with all on (the note as written), plain text with subtasks only
  // subs is a MODE: 'all' | 'open' (done subtasks left out) | 'off' — the mini switch in the Subtasks part (owner 2026-09-30)
  const opts = { md: { subs: 'all', prio: true, dates: true, imgs: false }, text: { subs: 'all', prio: false, dates: false } };
  const asMode = v => (v === false || v === 'off' ? 'off' : v === 'open' ? 'open' : v === 'phases' ? 'phases' : 'all'); // earlier builds stored true / false; phases = owner 2026-10-29
  try { // per-viewer conveniences only
    const saved = JSON.parse(localStorage.getItem('share.opts') || '{}');
    if (saved.md || saved.text) { for (const f of ['md', 'text']) Object.assign(opts[f], saved[f] || {}); }
    else Object.assign(opts.text, { prio: !!saved.prio, dates: !!saved.dates, subs: saved.subs !== false }); // pre-2026-09-30 shape
    for (const f of ['md', 'text']) opts[f].subs = asMode(opts[f].subs);
  } catch (e) {}
  const saveOpts = () => { try { localStorage.setItem('share.opts', JSON.stringify(opts)); } catch (e) {} };
  const INC = [['sh-prio', 'prio'], ['sh-dates', 'dates'], ['sh-imgs', 'imgs']]; // imgs = Q6: the .md export carries the pictures
  // the format is a setting (shareFmt: 'text' | 'md'), so the island's quick Copy uses the same pick (owner 2026-09-29)
  const fmtFrom = snap => (snap && snap.settings && snap.settings.shareFmt === 'md' ? 'md' : 'text');

  async function share() {
    if (kind === 'share') { close(); return; } // the Share button toggles its panel
    if (kind === 'edit') await saveNow();
    show('share');
    shSnap = await window.api.getSnapshot();
    if (shSnap && shSnap.lang && shSnap.lang !== LANG) setLang(shSnap.lang);
    fmt = fmtFrom(shSnap);
    dayMode = 'all'; pickA = pickB = null; closePops();
    limit = STEP; $('share-list').scrollTop = 0;
    paintControls(); renderShare();
  }
  const notesOn = () => { const m = (shSnap && shSnap.settings.mode) || 'both'; return m === 'both' ? ['work', 'personal'] : [m]; };
  // newest activity first (owner 2026-10-06): a task's newest created/updated stamp, its own or any subtask's; ties keep order
  const byUpdate = arr => arr.map((t, i) => [t, i, window.ShareText.activity(t)]).sort((x, y) => (y[2] - x[2]) || (x[1] - y[1])).map(x => x[0]);
  const keyOf = t => (t.isDone ? 'd:' : 'o:') + t.id;
  function lists(tag) {
    const sec0 = shSnap.sections.find(s => s.name === (tag === 'work' ? 'Work' : 'Personal'));
    const sec = sec0 && { ...sec0, items: sec0.items.filter(t => !t.shadow) }; // Share reports a task in its HOME note only (owner 2026-10-10)
    const items = sec ? sec.items : [];
    return {
      now: byUpdate(items.filter(t => t.active)),
      open: byUpdate(items.filter(t => !t.active)),
      done: byUpdate((shSnap.done || []).filter(d => d.file === tag).map(d => ({ ...d, isDone: true })))
    };
  }
  const hit = t => !query || [t.title, ...(t.notes || []), ...(t.subs || []).map(s => s.t)].some(x => String(x).toLowerCase().includes(query));
  const pickedIn = arr => arr.filter(t => sel.has(keyOf(t))).length;
  // the counter = done/total of the subtasks that go into the message. Under a day filter, a task with finished subtasks
  // outside the range gets a button: the click flips whether they come along
  function countHtml(t, off) {
    const all = t.subs || [], subs = inMessage(t).subs || [], f = dayFilter();
    if (!all.length) return '';
    const n = `${subs.filter(s => s.done).length}/${subs.length}`, mode = opts[fmt].subs;
    const older = f && !off && (mode === 'all' || mode === 'phases') ? all.length - (window.ShareText.trimSubs(t, f).subs || []).length : 0;
    if (!older) return `<span class="tag">${n}</span>`;
    const on = trims(t), tip = T(on ? 'sh.cnt.range' : 'sh.cnt.all', { n: older });
    return `<button class="tag cnt-flip" type="button" data-flip aria-pressed="${on}" title="${esc(tip)}" aria-label="${esc(n + ' — ' + tip)}">${window.UI.icon(on ? 'today' : 'allDays')}${n}</button>`;
  }
  function rowHtml(t) {
    const off = !window.ShareText.taskInDay(t, dayFilter()); // done outside the range: dimmed, still pickable
    return `<div class="sh-row ${sel.has(keyOf(t)) ? 'sel' : ''}${off ? ' off' : ''}" data-key="${esc(keyOf(t))}"${off ? ` title="${esc(T('sh.day.off'))}"` : ''}>
      <span class="sh-chk" aria-hidden="true"></span>
      <span class="shtitle">${inline(t.title)}</span>
      ${countHtml(t, off)}
      ${t.dueText ? `<span class="tag">${esc(t.dueText)}</span>` : ''}
    </div>`;
  }
  function renderShare() {
    if (!shSnap) return;
    const on = notesOn();
    if (!on.includes(page)) page = on[0];
    const L = lists(page);
    let budget = limit, more = false;
    const take = arr => { const out = arr.slice(0, Math.max(0, budget)); budget -= out.length; if (out.length < arr.length) more = true; return out; };
    let html = '';
    if (sub === 'open') {
      for (const [k, label] of [['now', T('sh.sec.nowOpen')], ['open', T('sh.open')]]) {
        const arr = L[k].filter(hit);
        if (!arr.length) continue;
        html += `<button class="sh-sec" type="button" data-fold="${k}" aria-expanded="${!folded[k]}">${window.UI.icon('chevronDown', 'chev')}<span class="hash">##</span> ${esc(label)} <span class="cnt">${arr.length}</span></button>`;
        if (!folded[k]) html += take(arr).map(rowHtml).join('');
      }
    } else {
      html = take(L.done.filter(hit)).map(rowHtml).join('');
    }
    $('share-list').innerHTML = html || `<p class="empty">${esc(T(query ? 'win.search.none' : sub === 'done' ? 'sh.none.done' : 'sh.none'))}</p>`;
    $('share-list').dataset.more = more ? '1' : '';
    syncShare();
  }
  function paintControls() {
    const on = notesOn();
    $('sh-page').hidden = on.length < 2; // a one-note setup has no page switch
    $('sh-page').querySelectorAll('.seg-btn').forEach(b => { const s = b.dataset.page === page; b.classList.toggle('sel', s); b.setAttribute('aria-checked', s); });
    $('sh-sub').querySelectorAll('.seg-btn').forEach(b => { const s = b.dataset.sub === sub; b.classList.toggle('sel', s); b.setAttribute('aria-checked', s); });
    $('fmt-seg').querySelectorAll('.seg-btn').forEach(x => x.classList.toggle('sel', x.dataset.fmt === fmt));
    $('sh-day').querySelectorAll('.seg-btn').forEach(b => { const s = b.dataset.day === dayMode; b.classList.toggle('sel', s); b.setAttribute('aria-checked', s); });
    $('sh-day').querySelector('.pick-l').textContent = dayMode === 'pick' && pickA ? dayLabel() : T('sh.day.pick');
    $('sh-day-val').textContent = dayMode === 'pick' && pickA ? dayLabel() : T({ all: 'sh.day.all', today: 'sh.day.today', yday: 'sh.day.yday' }[dayMode] || 'sh.day.today');
    $('sh-day-btn').classList.toggle('on', dayMode !== 'all'); // a filter ON: the chip wears the accent + a × (owner 2026-10-29)
    $('sh-day-x').hidden = dayMode === 'all';
    $('sh-daysubs').querySelectorAll('[data-daysubs]').forEach(b => { const s = (b.dataset.daysubs === 'range') === rangeSubs; b.classList.toggle('sel', s); b.setAttribute('aria-checked', s); });
    for (const [id, k] of INC) { const v = !!opts[fmt][k]; $(id).classList.toggle('on', v); $(id).setAttribute('aria-pressed', v); }
    // Q6: Images is Markdown-only — text can't carry pictures; the title says what the tick does
    $('sh-imgs').disabled = fmt === 'text';
    $('sh-imgs').title = T(fmt === 'text' ? 'sh.opt.imgsOnlyMd' : 'sh.opt.imgsTitle');
    const m = opts[fmt].subs;
    $('sh-subs').classList.toggle('on', m !== 'off');
    $('sh-subs').querySelectorAll('[data-subs]').forEach(b => { const s = b.dataset.subs === m; b.classList.toggle('sel', s); b.setAttribute('aria-checked', s); });
    // the options button names the setup in marks: "Plain text · [ ] · !! · 28 Sep" (glyphs over words)
    const g = (cls, x) => `<span class="opt-g ${cls}">${esc(x)}</span>`;
    $('sh-opt-sum').innerHTML = [esc(fmt === 'md' ? 'Markdown' : T('sh.fmt.text')),
      m === 'all' ? g('', '[ ]') : m === 'open' ? g('', '[ ]') + ' ' + esc(T('sh.subs.open')) : m === 'phases' ? g('ph', '[ ]') + ' ' + esc(T('sh.subs.phases')) : '',
      opts[fmt].prio ? g('p', '!!') : '', opts[fmt].dates ? g('d', '28 Sep') : ''].filter(Boolean).join(' · ');
  }
  let pickedImgs = []; // Q6b: the picked tasks' image names (as the current format's Subtasks option shows them)
  function syncShare() { // counts on every page / list + the total; zero selection: the buttons say so
    const on = notesOn(), all = {};
    for (const tag of on) { const L = lists(tag); all[tag] = { open: pickedIn(L.now) + pickedIn(L.open), done: pickedIn(L.done) }; }
    const n = on.reduce((a, tag) => a + all[tag].open + all[tag].done, 0);
    const cnt = (el, v) => { el.querySelector('.cnt').textContent = v ? String(v) : ''; };
    $('sh-page').querySelectorAll('.seg-btn').forEach(b => cnt(b, all[b.dataset.page] ? all[b.dataset.page].open + all[b.dataset.page].done : 0));
    $('sh-sub').querySelectorAll('.seg-btn').forEach(b => cnt(b, all[page] ? all[page][b.dataset.sub] : 0));
    $('btn-copy').disabled = !n; $('btn-export').disabled = !n; $('btn-wa').disabled = !n;
    // Q6b (owner 2026-11-21): "Copy images (N)" — the picked tasks' own images + their subtasks' as the Subtasks
    // option shows them ('off' → none, 'open' → open subs only, 'phases' → phases + their steps), de-duplicated, in order
    const mode = opts[fmt].subs;
    pickedImgs = [];
    const seen = new Set();
    const add = names => { for (const x of names || []) if (!seen.has(x)) { seen.add(x); pickedImgs.push(x); } };
    if (n) for (const tag of on) {
      const L = lists(tag);
      for (const t of [...L.now, ...L.open, ...L.done].filter(x => sel.has(keyOf(x)))) {
        add(t.imgs);
        const subs = inMessage(t).subs || [];
        for (const s of mode === 'phases' ? window.ShareText.phaseSubs(subs) : subs) {
          if (mode === 'off') break;
          if (mode === 'open' && s.done) continue;
          add(s.im);
        }
      }
    }
    $('btn-imgs').hidden = !pickedImgs.length;
    if (pickedImgs.length) $('btn-imgs').textContent = T('sh.imgs', { n: pickedImgs.length });
    $('sel-hint').textContent = n ? T('sh.selN', { n }) : ''; // owner 2026-09-30: no "select tasks" hint — the disabled buttons say it
    $('sel-clear-all').hidden = !n;
  }
  function buildText(k, imgDir) { // imgDir (Q6): only the Export button passes it ('{{images}}' when the tick is on) — Copy / WhatsApp never
    const today = `${new Date().getDate()} ${MONTHS[new Date().getMonth()]}`;
    const groups = notesOn().map(tag => {
      const L = lists(tag), p = arr => arr.filter(t => sel.has(keyOf(t)));
      return { name: T(tag === 'work' ? 'win.tab.work' : 'win.tab.personal'), done: p(L.done), now: p(L.now), open: p(L.open) };
    });
    return window.ShareText.buildShare({ groups, fmt: k, withPrio: opts[k].prio, withDates: opts[k].dates, withSubs: opts[k].subs, date: dayFilter() ? dayLabel() : today, day: dayFilter(), rangeSubs: trims, imgDir: imgDir || null });
  }
  const picked = () => notesOn().some(tag => { const L = lists(tag); return pickedIn(L.now) + pickedIn(L.open) + pickedIn(L.done); });
  $('share-list').addEventListener('click', e => {
    const f = e.target.closest('[data-fold]');
    if (f) { folded[f.dataset.fold] = !folded[f.dataset.fold]; window.SFX.play('tick'); renderShare(); return; }
    const row = e.target.closest('.sh-row');
    if (!row) return;
    const k = row.dataset.key;
    if (e.target.closest('[data-flip]')) { // the counter: this task's finished subtasks, all ⇄ in range; never picks the row
      flipped.has(k) ? flipped.delete(k) : flipped.add(k);
      window.SFX.play('tick'); renderShare();
      const b = [...$('share-list').querySelectorAll('.sh-row')].find(r => r.dataset.key === k)?.querySelector('[data-flip]');
      if (b) b.focus({ preventScroll: true });
      return;
    }
    sel.has(k) ? sel.delete(k) : sel.add(k);
    row.classList.toggle('sel', sel.has(k)); // the row's [ ] / [x] is drawn from .sel
    syncShare();
  });
  $('share-list').addEventListener('scroll', () => { // more on scroll (owner 2026-09-29)
    const el = $('share-list');
    if (el.dataset.more && el.scrollTop + el.clientHeight > el.scrollHeight - 120) { limit += STEP; renderShare(); }
  });
  const reList = () => { limit = STEP; $('share-list').scrollTop = 0; paintControls(); renderShare(); };
  $('sh-page').addEventListener('click', e => { const b = e.target.closest('.seg-btn'); if (!b || b.dataset.page === page) return; page = b.dataset.page; window.SFX.play('tick'); reList(); });
  $('sh-sub').addEventListener('click', e => { const b = e.target.closest('.seg-btn'); if (!b || b.dataset.sub === sub) return; sub = b.dataset.sub; window.SFX.play('tick'); reList(); });
  $('sh-search').addEventListener('input', () => { query = $('sh-search').value.trim().toLowerCase(); $('sh-search-clear').hidden = !query; limit = STEP; renderShare(); });
  $('sh-search').addEventListener('keydown', e => { if (e.key === 'Escape' && $('sh-search').value) { e.stopPropagation(); $('sh-search-clear').click(); } });
  $('sh-search-clear').addEventListener('click', () => { $('sh-search').value = ''; query = ''; $('sh-search-clear').hidden = true; limit = STEP; renderShare(); $('sh-search').focus(); });
  // Select all / Clear act on the list you're looking at (what the search shows); Clear all empties every page
  const shown = () => { const L = lists(page); return (sub === 'open' ? [...L.now, ...L.open] : L.done).filter(hit); };
  $('sel-all').addEventListener('click', () => { for (const t of shown()) sel.add(keyOf(t)); renderShare(); });
  $('sel-clear').addEventListener('click', () => { for (const t of shown()) sel.delete(keyOf(t)); renderShare(); });
  $('sel-clear-all').addEventListener('click', () => { sel.clear(); window.SFX.play('tick'); renderShare(); });
  $('fmt-seg').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn');
    if (!b) return;
    fmt = b.dataset.fmt === 'md' ? 'md' : 'text'; paintControls();
    window.api.saveSettings({ shareFmt: fmt });
  });
  // ---- day filter: segments + the small calendar (dots = days something changed; future days disabled) ----
  function changedDays() {
    const keys = new Set(), add = ts => { if (ts) { const d = new Date(ts); keys.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`); } };
    const all = [...shSnap.sections.flatMap(x => x.items).filter(x => !x.shadow), ...(shSnap.done || [])];
    for (const t of all) { add(t.updatedTs); for (const x of t.subs || []) { add(x.u ? new Date(x.u).getTime() : 0); add(x.c ? new Date(x.c).getTime() : 0); } }
    return keys;
  }
  function drawCal() {
    const pop = $('day-pop'), m = calMonth, today = midnight().getTime(), has = changedDays();
    const first = new Date(m.getFullYear(), m.getMonth(), 1), lead = (first.getDay() + 6) % 7, dim = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    const f = dayFilter() && dayMode === 'pick' ? dayFilter() : null;
    const wd = [1, 2, 3, 4, 5, 6, 0].map(i => new Date(2026, 9, 4 + i).toLocaleDateString(LANG === 'ar' ? 'ar' : 'en', { weekday: 'narrow' }));
    let cells = wd.map(x => `<span class="wd">${esc(x)}</span>`).join('') + '<span></span>'.repeat(lead);
    for (let d = 1; d <= dim; d++) {
      const ts = new Date(m.getFullYear(), m.getMonth(), d).getTime();
      const cls = [f && ts >= f.from && ts <= f.to ? (ts === midnight(new Date(f.from)).getTime() || ts === midnight(new Date(f.to)).getTime() ? 'end' : 'in') : '',
        has.has(`${m.getFullYear()}-${m.getMonth()}-${d}`) ? 'has' : ''].join(' ').trim();
      cells += `<button type="button" data-ts="${ts}" class="${cls}"${ts > today ? ' disabled' : ''}>${d}</button>`;
    }
    const nextOff = new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime() > today;
    pop.innerHTML = `<div class="dcal-head"><button class="dcal-nav" data-nav="-1" type="button" aria-label="${esc(T('sh.day.prev'))}">‹</button><span>${esc(m.toLocaleDateString(LANG === 'ar' ? 'ar' : 'en', { month: 'long', year: 'numeric' }).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) & 0xF)))}</span><button class="dcal-nav" data-nav="1" type="button" aria-label="${esc(T('sh.day.next'))}"${nextOff ? ' disabled' : ''}>›</button></div><div class="dcal">${cells}</div><div class="dcal-hint">${esc(T('sh.day.hint'))}</div>`;
  }
  // ---- the two pops (layout A): the Day chip's menu drops below the filter bar, the options pop rises above the foot ----
  const POPS = [['sh-day-btn', 'day-menu'], ['sh-opt-btn', 'sh-opt-pop']];
  function setPop(btnId, open) {
    const [b, pop] = [$(btnId), $(POPS.find(p => p[0] === btnId)[1])];
    pop.hidden = !open; b.setAttribute('aria-expanded', open);
    if (!open && btnId === 'sh-day-btn') $('day-pop').hidden = true; // the calendar lives inside the day menu
  }
  function closePops() { for (const [b] of POPS) setPop(b, false); }
  // the × inside the Day chip clears the filter (owner 2026-10-29); registered BEFORE the menu toggle below, and
  // stopImmediatePropagation keeps that toggle from opening the menu
  $('sh-day-btn').addEventListener('click', e => {
    if (!e.target.closest('#sh-day-x')) return;
    e.stopImmediatePropagation();
    setPop('sh-day-btn', false);
    dayMode = 'all'; pickA = pickB = null; window.SFX.play('tick'); applyDay();
  });
  for (const [b, p] of POPS) $(b).addEventListener('click', () => { const open = $(p).hidden; closePops(); setPop(b, open); });
  document.addEventListener('pointerdown', e => {
    for (const [b, p] of POPS) if (!$(p).hidden && !e.target.closest(`#${b}, #${p}`)) setPop(b, false);
  });
  document.addEventListener('keydown', e => {
    const open = POPS.find(([, p]) => !$(p).hidden);
    if (e.key === 'Escape' && open) { e.stopPropagation(); setPop(open[0], false); $(open[0]).focus(); }
  }, true);
  let anchorTs = null;
  const applyDay = () => { paintControls(); renderShare(); };
  $('sh-day').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn');
    if (!b) return;
    if (b.dataset.day === 'pick') {
      const pop = $('day-pop');
      if (!pop.hidden) { pop.hidden = true; return; }
      calMonth = midnight(pickA || new Date()); calMonth.setDate(1); anchorTs = null;
      drawCal(); pop.hidden = false; return;
    }
    setPop('sh-day-btn', false); // a quick day closes the menu
    if (b.dataset.day === dayMode) return;
    dayMode = b.dataset.day; window.SFX.play('tick'); applyDay();
  });
  $('day-pop').addEventListener('click', e => {
    const nav = e.target.closest('[data-nav]');
    if (nav) { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + +nav.dataset.nav, 1); drawCal(); return; }
    const d = e.target.closest('.dcal button[data-ts]');
    if (!d) return;
    const ts = +d.dataset.ts;
    if (anchorTs === null) { anchorTs = ts; pickA = new Date(ts); pickB = null; } // first click: from that day until now
    else { pickA = new Date(Math.min(anchorTs, ts)); pickB = new Date(Math.max(anchorTs, ts)); anchorTs = null; } // second: the span (the same day twice = that day only)
    dayMode = 'pick'; window.SFX.play('tick'); drawCal(); applyDay();
    if (anchorTs === null) setTimeout(() => setPop('sh-day-btn', false), 380); // a finished span closes the menu
  });
  for (const [id, k] of INC) $(id).addEventListener('click', () => { opts[fmt][k] = !opts[fmt][k]; window.SFX.play('tick'); saveOpts(); paintControls(); });
  $('sh-daysubs').addEventListener('click', e => { // the menu stays open: the rows behind it show the effect
    const b = e.target.closest('[data-daysubs]');
    if (!b || (b.dataset.daysubs === 'range') === rangeSubs) return;
    rangeSubs = !rangeSubs; flipped.clear();
    try { localStorage.setItem('share.daySubs', rangeSubs ? 'range' : 'all'); } catch (err) {}
    window.SFX.play('tick'); applyDay();
  });
  $('sh-subs').addEventListener('click', e => {
    const b = e.target.closest('[data-subs]');
    if (!b || b.dataset.subs === opts[fmt].subs) return;
    opts[fmt].subs = b.dataset.subs; window.SFX.play('tick'); saveOpts(); applyDay(); // the rows too: Open / Off have no finished subtasks to flip
  });
  const flashBtn = (b, text) => { const old = b.textContent; b.textContent = text; setTimeout(() => { b.textContent = old; }, 1200); };
  $('btn-copy').addEventListener('click', async () => {
    if (!picked()) return;
    await window.api.copyText(buildText(fmt));
    window.SFX.play('tick');
    flashBtn($('btn-copy'), T('sh.copied'));
  });
  // WhatsApp: always the WhatsApp format; the app (or WhatsApp Web) opens with the message ready for a contact / group
  $('btn-wa').addEventListener('click', async () => {
    if (!picked()) return;
    const res = await window.api.openWhatsApp(buildText('text'));
    window.SFX.play('tick');
    $('share-note').textContent = !(res && res.ok) ? T('sh.wa.fail') : res.paste ? T('sh.wa.paste') : T('sh.wa.opened');
    $('share-note').title = '';
  });
  $('btn-imgs').addEventListener('click', async () => { // Q6b: the images reach the chat by paste — one picture, several as files
    if (!pickedImgs.length) return;
    const r = await window.api.imgCopy(pickedImgs);
    if (r && r.ok) { window.SFX.play('tick'); flashBtn($('btn-imgs'), T('sh.imgsCopied', { n: r.n })); }
    else $('share-note').textContent = T('img.copyFail');
  });
  $('btn-export').addEventListener('click', async () => {
    if (!picked()) return;
    const res = await window.api.exportMd(buildText('md', opts.md.imgs ? '{{images}}' : null));
    if (res && res.ok) {
      window.SFX.play('tick');
      $('share-note').textContent = T('sh.savedFile', { f: res.path.split(/[\\/]/).pop() }); // file name only — full path on hover
      $('share-note').title = res.path;
    }
  });

  // ---------- live data + language ----------
  window.api.onTasksChanged(async () => {
    if (kind === 'edit') load(false);
    else if (kind === 'share') { shSnap = await window.api.getSnapshot(); renderShare(); }
  });
  function setLang(lang) {
    LANG = lang;
    if (kind) $('side-title').textContent = T(kind === 'edit' ? 'ed.title' : 'sh.header');
    if (kind === 'share') { paintControls(); renderShare(); }
  }
  window.api.onLangChanged(setLang);
  // the island's ✎ Edit and Share arrive here (main.js sendPanel)
  window.api.onOpenPanel(p => { if (p && p.kind === 'edit') edit(p.file, p.id); else if (p && p.kind === 'share') { if (kind !== 'share') share(); } });

  window.Panels = { edit, share, close, get kind() { return kind; }, get editing() { return kind === 'edit' ? { file: FILE, id: ID } : null } };
})();
