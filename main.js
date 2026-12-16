'use strict';
// Todo Island — tray reminder over the two Obsidian notes.
// Sources are only written on the owner's own clicks in the app (owner's hands), never in bulk by the AI.
const { app, Tray, Menu, BrowserWindow, ipcMain, nativeImage, screen, globalShortcut, nativeTheme, shell, clipboard, net, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { NoteFile, resolveDue, MONTHS, stampMs, fmtTime, parseDueText, subMeta } = require('./lib/parse.js');
// the due as the note writes it: "28 Sep", "28 Sep 2pm", or a bare "2pm" (= today) (#7)
const dueTextOf = t => [t.due ? `${t.due.d} ${t.due.m}` : null, t.time != null ? fmtTime(t.time) : null].filter(Boolean).join(' ') || null;
const { composeTask } = require('./lib/compose.js');
const { planSetup, NOTE_NAME } = require('./lib/setup.js');
const { makePngBuffer } = require('./lib/icon.js');
const { tapStep } = require('./lib/gesture.js');
const ATT = require('./lib/attach.js');
const BACKUP = require('./lib/backup.js');
const LINKS = require('./lib/links.js');
const ICONS = require('./lib/icons.js');
const { recentSessions, claudeTitle } = require('./lib/sessions.js');
const THEMES = require('./lib/themes.js'); // theme presets (owner 2026-10-18): defaults, validation, one-tile patches
const IMG = require('./lib/images.js'); // image link lines (owner 2026-11-12, E2a)

// test/dev isolation: point the app at a scratch userData (its own state.json → its own note paths).
// E2E runs use this so they never touch the owner's real notes.
const SANDBOX = !!process.env.TODO_ISLAND_USERDATA;
if (SANDBOX) app.setPath('userData', process.env.TODO_ISLAND_USERDATA);
const STATE_PATH = path.join(app.getPath('userData'), 'state.json'); // userData: writable in dev AND packaged (asar is read-only)
const IMG_DIR = path.join(app.getPath('userData'), 'images'); // pasted screenshots (owner 2026-11-12, E2a): the files; the note keeps only a link line
const LOGF = path.join(process.env.TEMP || __dirname, 'todo-island.log');
const LOG = m => { try { fs.appendFileSync(LOGF, `${new Date().toISOString()} ${m}\n`); } catch (e) {} };
// the owner's private diagnostic build only (2026-12-09): `npm run dist:diag` sets "diag": true in the packaged
// package.json. Public builds never carry it, so these lines never run for other users.
const DIAG = !!require('./package.json').diag;
const DLOG = m => { if (DIAG) LOG('DIAG ' + m); };

// where skipped/unpicked notes are created; a sandbox run keeps them inside its own userData (never the real Documents)
const DEFAULT_DIR = SANDBOX ? path.join(app.getPath('userData'), 'Documents', 'todos-island') : path.join(require('os').homedir(), 'Documents', 'todos-island');
const DEFAULT_SETTINGS = {
  // defaults = the owner's own tuned setup (2026-09-25) — every new install starts from it
  workIntervalMin: 60, offIntervalMin: 60, workRemindersOn: true, offRemindersOn: true,
  dayStart: '09:00', dayEnd: '17:00',
  dismissSec: 7, undoSec: 5, hoverSec: 1, shortcut: 'Control+`', focusByTime: true,
  splitBlocks: true, // offer to split blank-line blocks into several subtasks / a task with subtasks (owner 2026-11-15, P5)
  weekendAware: true, weekendDays: 'auto', // weekendDays: auto (the Windows region's) | sat-sun | fri-sat
  autoStart: true, soundOn: true, mode: 'both', uiLang: 'system', // mode: 'both' | 'work' | 'personal'; uiLang: 'system' | 'en' | 'ar'
  updateCheck: true, // one quiet GitHub check at startup + daily → a green "Update" pill, never a popup
  accent: 'blue', // owner default 2026-10-01 (back from teal) — theme color: blue | violet | teal | pink | graphite (tokens.css [data-accent])
  labelSize: 0, taskSize: 1, // text sizes 0–5 = small · default · large · larger · XXL · 3XL (UI.applyTheme → --ui-k / --task-k)
  appearance: 'system', // system | light | dark → nativeTheme.themeSource (every window follows)
  islandTheme: 'mist', // owner default 2026-10-01 (back from lagoon) — the picture under the island's glass: mist | dusk | lagoon | bloom | dune | dot | kraft (notebook paper, 2026-10-09)
  shareFmt: 'text', // Share + the island's quick Copy: 'text' (plain, WhatsApp-friendly) | 'md' (the note as written)
  hideFromCapture: true, // the island stays on your screen but Teams / OBS / screenshots can't see it (Windows "exclude from capture")
  material: 'liquid', // owner 2026-10-10: liquid (clear glass, specular light) | frosted (Apple's classic vibrancy: heavy blur, milky tint, hairline)
  glassLevel: 3, // frost: 0 = solid · 1–4 = 15/25/38/50 % of the theme shows through the island's glass
  ...THEMES.DEFAULTS, // paper knobs (owner 2026-10-18): hand font, Arabic hand, pattern, paper shades — the table in lib/themes.js
  workPath: path.join(DEFAULT_DIR, NOTE_NAME.work),
  personalPath: path.join(DEFAULT_DIR, NOTE_NAME.personal)
};
const migrateSettings = s => {
  if (s.intervalMin !== undefined && s.workIntervalMin === undefined) s.workIntervalMin = s.intervalMin; // v1.2 single interval → work interval
  delete s.intervalMin;
  delete s.tintLevel; // v1.7 Tint setting — removed with the live screen glass (v1.8)
  if (s.islandTheme === 'wallpaper') s.islandTheme = 'mist'; // the Wallpaper theme was removed in v1.11 (owner)
  if (THEMES.isPaper(s) && s.material === 'liquid') s.material = 'frosted'; // notebook themes are Frosted only (owner 2026-10-18)
  return s;
};
// settingsSavedAt (owner 2026-10-10): the status line said "Nothing saved yet" after every settings change, because it only
// knew note writes. Every path that changes settings (the form, reset, import, undo, tray, the island's toggle) ends in
// saveState, so the time is stamped HERE when the settings part differs from the last write. Memory only, like lastWrite.
let settingsSavedAt = null, lastSettingsJson = null;
const saveState = () => {
  const sj = JSON.stringify(state.settings);
  if (lastSettingsJson !== null && sj !== lastSettingsJson) settingsSavedAt = Date.now();
  lastSettingsJson = sj;
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
};
// onboarded: false only on a truly fresh install (no state.json) — existing installs never see the first-run setup
let state = { settings: { ...DEFAULT_SETTINGS }, lastShown: 0, onboarded: false };
try {
  const saved = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  state = { ...state, ...saved, settings: migrateSettings({ ...DEFAULT_SETTINGS, ...(saved.settings || {}) }) };
  delete state.activeId; delete state.activeFile; // dead since the * marker moved "active" into the notes
  if (saved.onboarded === undefined) state.onboarded = true; // pre-onboarding install
} catch (e) {
  // one-time migration: carry over a dev-era state.json that lived next to main.js — DEV ONLY.
  // A packaged build must never read one: v1.4.1 shipped the developer's state.json inside the asar,
  // so fresh installs adopted foreign note paths, skipped onboarding and opened on two "can't read" errors.
  const legacy = path.join(__dirname, 'state.json');
  if (!app.isPackaged && !SANDBOX && legacy !== STATE_PATH && fs.existsSync(legacy)) {
    try {
      const old = JSON.parse(fs.readFileSync(legacy, 'utf8'));
      state = { ...state, ...old, settings: migrateSettings({ ...DEFAULT_SETTINGS, ...(old.settings || {}) }) };
      delete state.activeId; delete state.activeFile;
      state.onboarded = true;
      saveState();
    } catch (e2) {}
  }
}

lastSettingsJson = JSON.stringify(state.settings); // the loaded settings are the baseline: only a later change counts as a save
let tray = null, island = null, mainWin = null;
// native chrome colors — must match tokens.css (--paper / --head / --muted) so the title bar blends in
const THEME = {
  light: { bg: '#f7f6f2', symbol: '#5c5a55' },
  dark: { bg: '#121211', symbol: '#a9a69e' }
};
const theme = () => THEME[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
// every window paints its own chrome (glass header over the theme scene, or paper), so the native controls always sit on a
// clear overlay. Height 50 = the header's (window.css): a floating glass header is 6 + 38 + 6, so the buttons center on it.
const overlay = () => ({ color: '#00000000', symbolColor: theme().symbol, height: 50 });
// in-memory undo log — one entry per interaction, tokened. Nothing on disk.
// entries leave on consume (undo-action) or by the lazy sweep in pushUndo (expires + UNDO_HOLD_MAX);
// undo-expire deletes nothing: two bubbles share one token, and one bubble ending must not kill the other's entry.
const undoLog = new Map();
const UNDO_HOLD_MAX = 10 * 60e3; // a hovered (paused) bubble keeps its entry up to 10 min past `expires`
function pushUndo(entry) {
  const now = Date.now();
  for (const [k, v] of undoLog) if (v.expires + UNDO_HOLD_MAX <= now) undoLog.delete(k); // lazy expiry — the only sweeper
  const token = now.toString(36) + Math.random().toString(36).slice(2, 7);
  undoLog.set(token, entry);
  return token;
}
function latestUndo() {
  const now = Date.now();
  let best = null, bestToken = null;
  for (const [k, v] of undoLog) if (v.expires > now && (!best || v.expires > best.expires)) { best = v; bestToken = k; }
  return best ? { token: bestToken, ...best } : null;
}

const noteOn = tag => { const m = state.settings.mode || 'both'; return m === 'both' || m === tag; };
function workFile() { return new NoteFile(state.settings.workPath, { doneHeading: '## Done', fileTag: 'work' }); }
function personalFile() { return new NoteFile(state.settings.personalPath, { fileTag: 'personal' }); }
// every write through fileFor() is recorded — the tasks window shows it ("wrote work-tasks.md · just now")
let lastWrite = null;
function fileFor(tag) {
  const f = tag === 'work' ? workFile() : personalFile();
  const save = f.save.bind(f);
  f.save = () => { save(); lastWrite = { file: path.basename(f.path), at: Date.now() }; };
  return f;
}

function inWorkday() {
  const now = new Date();
  if (state.settings.weekendAware && isWeekend(schedSettings(), now)) return false; // the weekend = off time
  const [sh, sm] = state.settings.dayStart.split(':').map(Number);
  const [eh, em] = state.settings.dayEnd.split(':').map(Number);
  const s = new Date(now); s.setHours(sh, sm, 0, 0);
  const e = new Date(now); e.setHours(eh, em, 0, 0);
  return now >= s && now <= e;
}

const { nextFireAt: scheduleNext, isWeekend, dueAlerts } = require('./lib/schedule.js');
// 'auto' weekend = the Windows region's: Friday + Saturday across most of the Arab world and a few others, else Sat + Sun
const FRI_SAT = new Set(['EG', 'SA', 'KW', 'QA', 'BH', 'OM', 'JO', 'IQ', 'DZ', 'LY', 'SD', 'SY', 'YE', 'PS', 'IL', 'BD', 'MV']);
const weekendDays = () => { const w = state.settings.weekendDays; if (w === 'sat-sun' || w === 'fri-sat') return w; let cc = ''; try { cc = app.getLocaleCountryCode(); } catch (e) {} return FRI_SAT.has(cc) ? 'fri-sat' : 'sat-sun'; };
const schedSettings = () => ({ ...state.settings, weekendDays: weekendDays() });
const nextFireAt = () => scheduleNext(schedSettings(), state.lastShown, Date.now());

const RANK = { '!!!': 3, '!!': 2, '!': 1 };
// the 📌 routine (owner 2026-11-28/29, T3 + T3-R): every top task tagged "#pin" is an item; items tick for TODAY only
// (pick A) — kept here in state.routine { day, done: [item task uids] }, never in the note, so the app never rewrites the note on its own each
// morning. A new day = an empty set: every item is back.
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const routineToday = () => (state.routine && state.routine.day === dayKey() ? new Set(state.routine.done || []) : new Set());
function routineToggle(uid) {
  const s = routineToday();
  if (s.has(uid)) s.delete(uid); else s.add(uid);
  state.routine = { day: dayKey(), done: [...s] }; saveState();
  return s.has(uid);
}
function snapshot() {
  // subtasks, open + done alike: ph = a first-level phase; under = the uid of the first-level subtask it sits under
  // (null = first-level itself). subInfo carries the note's nesting (owner 2026-10-29).
  const today = routineToday();
  const subSnap = (f, t) => f.subInfo(t).map(({ sub: s, under }) => { const sn = IMG.split(f.subNotesOf(t, s)); return { t: s.title, uid: s.uid || null, to: s.to || null, done: s.checked, p: s.priority || null, ph: !!s.phase, under: under ? (under.uid || null) : null, c: s.created || null, u: s.updated || null, n: sn.text, im: sn.images, i: (s.uid && (state.icons || {})[s.uid]) || null }; }); // t = the note's title = the address; n = its description text (N2); im = its image link names (E2a, never text); i = its picked icon
  const collect = (f, group) => f.topTasks().filter(t => !t.checked).map(t => ({
    id: f.id(t), uid: t.uid || null, file: group, title: t.title, // uid = the hidden id (references); raw: **bold** etc. render in the app (UI.inline)
    priority: t.priority, active: !!t.active && !t.pin, pin: !!t.pin, // pin = a 📌 routine item (T3-R): never Now, gathered into one block after the Now tasks
    pinDone: !!t.pin && !!t.uid && today.has(t.uid), // done TODAY (state.routine), never in the note
    dueText: dueTextOf(t), dueTime: t.time != null ? fmtTime(t.time) : null,
      dueTs: t.due || t.time != null ? resolveDue(t.due, t.time) : null,
      notes: IMG.split(f.notesOf(t)).text, imgs: IMG.split(f.notesOf(t)).images, // E2a: image link lines never reach a renderer as text
      subs: subSnap(f, t),
      created: t.created, updated: t.updated, updatedTs: stampMs(t.updated),
      lines: f.blockLines(t), // Share → Markdown: the block as the note has it, stamp stripped
      att: (state.attachments || {})[ATT.key(t.uid)] || [], // pointers (owner 2026-10-09): app state keyed by the hidden id, never the note
      alertOff: !!(t.uid && t.due && ((state.dueAlert || {}).stopped || {})[t.uid] === dueTextOf(t)), // 🔕 due alert stopped for THIS due (owner 2026-12-16)
      fromUid: t.from || null, // a promoted subtask's old parent (owner 2026-12-16): resolved to { title, id, file } below
      linked: (t.uid && (state.links || {})[t.uid]) || null, // also shown in that note (owner 2026-10-10, lib/links.js)
      icon: (t.uid && (state.icons || {})[t.uid]) || null // the picked icon (owner 2026-10-15, lib/icons.js): state, never the note
  }));
  const doneOf = (f, group) => f.topTasks().filter(t => t.checked).map(t => ({
    id: f.id(t), uid: t.uid || null, file: group, title: t.title, // uid = the hidden id (references); raw: **bold** etc. render in the app (UI.inline)
    priority: t.priority, dueText: dueTextOf(t),
    notes: IMG.split(f.notesOf(t)).text, imgs: IMG.split(f.notesOf(t)).images, // E2a: image link lines never reach a renderer as text
    subs: subSnap(f, t),
    lines: f.blockLines(t),
    created: t.created, updated: t.updated, updatedTs: stampMs(t.updated),
    icon: (t.uid && (state.icons || {})[t.uid]) || null // the picked icon (owner 2026-10-15, lib/icons.js): state, never the note
  }));
  const safe = (group, path) => {
    try {
      const f = group === 'work' ? workFile() : personalFile();
      return { file: group, items: collect(f, group), done: doneOf(f, group), error: null };
    }
    catch (e) { LOG('SOURCE-ERROR ' + group + ' ' + e.message); return { file: group, items: [], done: [], error: path }; }
  };
  // task mode: a disabled note is never read — no section, no error, no source
  const on = tag => noteOn(tag);
  const off = group => ({ file: group, items: [], done: [], error: null });
  const work = on('work') ? safe('work', state.settings.workPath) : off('work');
  const personal = on('personal') ? safe('personal', state.settings.personalPath) : off('personal');
  // ↳ from: the old parent of a promoted task, looked up in both notes (open or done) by its hidden id
  const byUid = new Map([work, personal].flatMap(r => [...r.items, ...r.done]).filter(t => t.uid && !t.shadow).map(t => [t.uid, t]));
  for (const t of [...work.items, ...personal.items]) if (t.fromUid && byUid.has(t.fromUid)) { const p = byUid.get(t.fromUid); t.from = { title: p.title, id: p.id, file: p.file, done: ![...work.items, ...personal.items].includes(p) }; }
  const errors = [work, personal].filter(r => r.error).map(r => ({ file: r.file, path: r.error, name: path.basename(r.error || '') }));
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const dec = t => !t.dueTs ? 'none' : t.dueTs < today0.getTime() ? 'overdue' : t.dueTs < today0.getTime() + 864e5 ? 'today' : 'future';
  const sort = arr => arr.sort((a, b) =>
    // order (owner, 2026-09-27): Now first, then due date (soonest; none last), then priority, then last edit (newest).
    // Ties (e.g. no stamps) keep the note's own order: Array.sort is stable.
    ((b.active ? 1 : 0) - (a.active ? 1 : 0)) ||
    ((b.pin ? 1 : 0) - (a.pin ? 1 : 0)) || // T3: Now → 📌 routine → the rest
    ((a.dueTs || Infinity) - (b.dueTs || Infinity)) ||
    ((RANK[b.priority] || 0) - (RANK[a.priority] || 0)) ||
    (b.updatedTs - a.updatedTs));
  sort(work.items).forEach(t => t.dueState = dec(t));
  sort(personal.items).forEach(t => t.dueState = dec(t));
  const sections = (inWorkday()
    ? [{ name: 'Work', items: work.items }, { name: 'Personal', items: personal.items }]
    : [{ name: 'Personal', items: personal.items }, { name: 'Work', items: work.items }]).filter(s => on(s.name.toLowerCase()));
  // linked ("shadow") tasks (owner 2026-10-10): a task linked to the other note also shows there (lib/links.js). The copy
  // keeps its HOME file + id, so every action writes the home note; sorted into the other list by the same order.
  const linked = LINKS.withShadows(sections, state.links).map(s => (s.items.some(t => t.shadow) ? { ...s, items: sort([...s.items]) } : s));
  sections.splice(0, sections.length, ...linked);
  const lu = latestUndo();
  const undo = lu
    ? { token: lu.token, kind: lu.kind, label: lu.label, starring: lu.kind === 'toggle' ? lu.prev === false : undefined, left: Math.max(0, Math.round((lu.expires - Date.now()) / 1000)) }
    : null;
  const sources = {};
  for (const tag of ['work', 'personal']) if (on(tag)) sources[tag] = path.basename(state.settings[tag + 'Path'] || '');
  // Done: newest done first (the u stamp = done date); unstamped done tasks keep note order after them.
  // Work notes already file each newly done task at the top of ## Done, so the note reads in the same order.
  const done = [...work.done, ...personal.done].sort((a, b) => b.updatedTs - a.updatedTs);
  return { sections, errors, sources, lastWrite, settingsSavedAt, done, workday: inWorkday(), nextFire: nextFireAt(), settings: state.settings, lang: uiLang(), undo, update, appVersion: curVersion(), lastCheck, timer: state.timer || null };
}

function sendSnap() { if (island) island.webContents.send('snapshot', snapshot()); }

// ---- updates (owner 2026-10-01: auto-update). One GET to GitHub's latest-release API at startup (+8 s), then daily, or
// on demand (Settings "Check now", tray "Check for updates"). With "Check for updates" ON, a newer release DOWNLOADS its
// installer in the background — this repo's own asset only, size + sha256 verified (lib/update.js pickAsset). Ready →
// the green pill reads "Restart to update", Settings → About says so, and ONE Windows notification. Install = the normal
// setup wizard, then the app quits. Not clicked? The next app start opens the wizard by itself, ONCE per version
// (pendingAction). While it downloads the pill stays hidden. Any failure → the pill opens the release page, as before.
const { pickUpdate, pickAsset, pendingAction, API: UPDATE_API, RELEASES } = require('./lib/update.js');
const crypto = require('crypto');
const { spawn } = require('child_process');
const UPD_DIR = path.join(app.getPath('userData'), 'updates');
const curVersion = () => (SANDBOX && process.env.TODO_ISLAND_FAKE_VERSION) || app.getVersion(); // E2E: pretend to be older
const updNet = () => !SANDBOX || !!process.env.TODO_ISLAND_UPDATE_REAL; // sandbox runs stay offline unless a test opts in
const mayInstall = () => !SANDBOX || !!process.env.TODO_ISLAND_UPDATE_INSTALL; // sandbox runs never start an installer
let update = null;    // { version, url, asset, status: 'available' | 'downloading' | 'ready' | 'failed', progress, file }
let lastCheck = null; // { at, result: 'uptodate' | 'available' | 'error', version }
let checking = null;
function pushUpdate() {
  sendSnap();
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('tasks-changed'); // the window re-reads its snapshot
}
function checkForUpdate(manual = false) {
  if (!checking) checking = runCheck(manual).finally(() => { checking = null; });
  return checking;
}
async function runCheck(manual) {
  const fake = process.env.TODO_ISLAND_UPDATE_TEST; // E2E: pretend this tag is the latest release (no network)
  if (!manual && !state.settings.updateCheck) return lastCheck;
  if (!fake && !updNet()) { if (manual) { lastCheck = { at: Date.now(), result: 'error' }; pushUpdate(); } return lastCheck; }
  try {
    let release;
    if (fake) release = { tag_name: fake, html_url: `${RELEASES}/tag/${fake}` };
    else {
      const r = await net.fetch(UPDATE_API, { headers: { 'User-Agent': 'todos-island/' + app.getVersion(), Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      release = await r.json();
    }
    const u = pickUpdate(release, curVersion());
    lastCheck = { at: Date.now(), result: u ? 'available' : 'uptodate', version: u ? u.version : curVersion() };
    LOG('UPDATE-CHECK ' + (u ? 'available ' + u.version : 'up to date ' + curVersion()));
    if (!u) { if (update && update.status !== 'ready') update = null; pushUpdate(); return lastCheck; }
    if (update && update.version === u.version && update.status !== 'failed') { pushUpdate(); return lastCheck; } // already on it
    update = { ...u, asset: pickAsset(release, u.version), status: 'available', progress: 0, file: null };
    pushUpdate();
    if (state.settings.updateCheck && update.asset) downloadUpdate(); // auto-download rides on the check switch (owner)
  } catch (e) {
    LOG('UPDATE-CHECK-FAIL ' + e.message);
    lastCheck = { at: Date.now(), result: 'error' };
    pushUpdate();
  }
  return lastCheck;
}
async function downloadUpdate() {
  const u = update;
  if (!u || !u.asset || u.status === 'downloading' || u.status === 'ready' || !updNet()) return;
  u.status = 'downloading'; u.progress = 0; pushUpdate();
  const file = path.join(UPD_DIR, u.asset.name), part = file + '.part';
  let fd = null;
  try {
    fs.mkdirSync(UPD_DIR, { recursive: true });
    const r = await net.fetch(u.asset.url, { headers: { 'User-Agent': 'todos-island/' + app.getVersion() } });
    if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
    const hash = crypto.createHash('sha256'), reader = r.body.getReader();
    fd = fs.openSync(part, 'w');
    let got = 0, shown = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      got += buf.length;
      if (got > u.asset.size) throw new Error('bigger than the release says');
      fs.writeSync(fd, buf); hash.update(buf);
      const pct = Math.floor(got * 100 / u.asset.size);
      if (pct >= shown + 2) { shown = pct; u.progress = pct; pushUpdate(); }
    }
    fs.closeSync(fd); fd = null;
    if (got !== u.asset.size) throw new Error(`size ${got} ≠ ${u.asset.size}`);
    if (hash.digest('hex') !== u.asset.sha256) throw new Error('sha256 mismatch');
    fs.rmSync(file, { force: true }); fs.renameSync(part, file);
    state.pendingUpdate = { version: u.version, file }; saveState();
    Object.assign(u, { status: 'ready', progress: 100, file });
    LOG(`UPDATE-READY ${u.version} ${got} bytes sha256-ok`);
    pushUpdate();
    notifyReady(u);
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e2) {} }
    try { fs.rmSync(part, { force: true }); } catch (e2) {}
    LOG('UPDATE-DOWNLOAD-FAIL ' + e.message);
    if (update === u) { u.status = 'failed'; pushUpdate(); }
  }
}
function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  if (onClick) n.on('click', onClick);
  n.show();
}
function notifyReady(u) { // ONE notification per version (owner)
  if (state.notifiedFor === u.version) return;
  state.notifiedFor = u.version; saveState();
  const L = uiLang();
  notify(tt(L, 'upd.n.readyTitle', { v: u.version }), tt(L, 'upd.n.readyBody'), installUpdate);
}
function startInstaller(file, why) {
  if (!mayInstall()) { LOG(`UPDATE-INSTALL-SANDBOX ${why} ${file}`); return false; }
  LOG(`UPDATE-INSTALL ${why} ${file}`);
  spawn(file, [], { detached: true, stdio: 'ignore' }).unref(); // the normal setup wizard (owner); it replaces the app's files
  app.quit();
  return true;
}
function installUpdate() {
  const u = update, file = u && u.file;
  if (!file || !fs.existsSync(file)) { if (u) shell.openExternal(u.url); return; }
  startInstaller(file, 'click');
}
// the pill, the Settings button and a notification click all mean "go": ready → install · found → download · else the page
function updateAction() {
  if (!update) return;
  if (update.status === 'ready') return installUpdate();
  if (update.status === 'available' && update.asset && updNet()) return downloadUpdate();
  if (update.status !== 'downloading') shell.openExternal(update.url);
}
// the Check-for-updates switch moved: off drops a found-but-not-downloaded update; on resumes / starts the check
function updateSwitchChanged() {
  if (!state.settings.updateCheck) { if (update && update.status === 'available') { update = null; pushUpdate(); } }
  else if (!update) checkForUpdate();
  else if (update.status === 'available' && update.asset) downloadUpdate();
}
ipcMain.handle('open-update', () => updateAction());
ipcMain.handle('check-update', () => checkForUpdate(true));
ipcMain.handle('open-about-link', (_e, kind) => { // fixed URLs only — the page never passes one in
  shell.openExternal(kind === 'notes' ? `${RELEASES}/tag/v${app.getVersion()}` : RELEASES.replace(/\/releases$/, ''));
});
// at startup: an installer downloaded earlier is installed ONCE by itself; after that the pill offers it; a spent one goes
function startupUpdate() {
  const p = state.pendingUpdate;
  const act = pendingAction(p, curVersion(), state.autoInstalledFor, !!(p && p.file && fs.existsSync(p.file)));
  try { // anything else in updates/ is stale (a cancelled .part, an older installer)
    for (const f of fs.readdirSync(UPD_DIR)) {
      const full = path.join(UPD_DIR, f);
      if (!((act === 'install' || act === 'offer') && full === p.file)) fs.rmSync(full, { force: true });
    }
  } catch (e) {}
  if (act === 'none' || act === 'drop') { if (p) { delete state.pendingUpdate; saveState(); } return false; }
  update = { version: p.version, url: `${RELEASES}/tag/v${p.version}`, asset: null, status: 'ready', progress: 100, file: p.file };
  if (act === 'offer') return false;
  state.autoInstalledFor = p.version; saveState(); // once per version: cancel the wizard and it won't come back by itself
  return startInstaller(p.file, 'startup');
}

// ---- island themes: the island paints its own picture under its glass (island.js). It no longer films the screen
// (owner, 2026-09-27: the live copy lagged behind scrolling and filmed the mouse pointer as a blurry ghost), so the
// island is an ordinary window again: it shows in screenshots and screen shares.
const SHOWCASE = !!process.env.TODO_ISLAND_SHOWCASE; // README screenshots: TODO_ISLAND_THEME forces light/dark
const applyAppearance = () => {
  const forced = SHOWCASE && /^(light|dark)$/.test(process.env.TODO_ISLAND_THEME || '') ? process.env.TODO_ISLAND_THEME : null;
  nativeTheme.themeSource = forced || (['light', 'dark'].includes(state.settings.appearance) ? state.settings.appearance : 'system');
};
applyAppearance();
async function showIsland(opts = {}) {
  if (!state.onboarded) { openOnboarding(); return; } // nothing to show until first-run setup picks the notes
  if (!island) return;
  // a Windows-startup (--hidden) boot finds the pop overdue and fired it 0.2 s in, before island.html had loaded: the
  // window showed but 'island-shown' / 'play-sound' were lost (owner bug 2026-12-09). Wait for the page, then show.
  if (!islandReady) { islandPending = opts; DLOG('show-wait'); return; } // createIsland's did-finish-load replays it
  const wasHidden = !island.isVisible();
  // focusable while shown: a non-focusable (WS_EX_NOACTIVATE) window that was hidden and shown again drops every real mouse
  // click on Windows — the island looked alive but ignored clicks after a timed pop (owner report, 2026-09-27; reproduced
  // with real OS clicks, CDP clicks never showed it). showInactive still never takes focus: only the user's own click does.
  sendSnap(); island.setFocusable(true); island.setSkipTaskbar(true); applyThrough(); island.showInactive();
  // owner bug 2026-12-09 (sound, no island, after hours): re-assert the top level (setFocusable rewrites the window's
  // extended styles) and ask for a fresh frame, so a window Windows stopped painting while hidden draws again
  island.setAlwaysOnTop(true, 'screen-saver'); island.moveTop(); island.webContents.invalidate();
  DLOG(`show auto=${!!opts.auto} focus=${!!opts.focus} wasHidden=${wasHidden} top=${island.isAlwaysOnTop()} b=${JSON.stringify(island.getBounds())}`);
  island.webContents.send('island-shown', { fresh: !wasHidden, auto: !!opts.auto, diag: DIAG }); // auto = the timed pop (T3: it peeks at what sits below) // always: resets renderer state (cancels stuck animations, replays drop-in)
  if (state.settings.soundOn) island.webContents.send('play-sound');
  // keyboard summon only: the island takes focus so arrows/Enter/Space work. Timed pops NEVER steal focus.
  if (opts.focus) { island.setFocusable(true); island.setSkipTaskbar(true); applyThrough(); island.focus(); island.webContents.send('island-focus'); }
}
// ⚠️ setFocusable re-creates the window's extended styles on Windows and DROPS skipTaskbar: the island turned up in the
// taskbar (with the Electron logo) after a show (owner report 2026-10-06). Re-assert it after every setFocusable.
function hideIsland() { if (dueOpen) dueOpen.hiddenAt = Date.now(); if (island) { island.hide(); island.setFocusable(false); island.setSkipTaskbar(true); islandThrough = true; applyThrough(); } }
// Soft shadow (owner 2026-10-10, "a light shadow like Mac apps"): the window is wider/taller than the pill by a transparent
// margin (ISLAND_SHADOW here, --sh-side / --sh-bottom in island.css) so the pill's outer shadow has room instead of
// clipping into a square. That margin must not eat clicks meant for the app underneath, so the island window is
// CLICK-THROUGH by default (setIgnoreMouseEvents + forward: moves still reach the renderer) and island.js turns clicks on
// only while the pointer is over the pill or one of its pop-ups ('island-through'). setFocusable re-creates the window's
// extended styles (like skipTaskbar), so applyThrough() re-asserts it after every setFocusable.
const ISLAND_SHADOW = 32; // side margin; must equal --sh-side in island.css
let islandThrough = true;
let islandReady = false, islandPending = null; // a show asked for before island.html loaded waits here (owner bug 2026-12-09)
function applyThrough() { if (island && !island.isDestroyed()) island.setIgnoreMouseEvents(islandThrough, islandThrough ? { forward: true } : undefined); }
ipcMain.on('island-through', (_e, on) => { if (!!on === islandThrough) return; islandThrough = !!on; applyThrough(); });

function createIsland() {
  const wa = screen.getPrimaryDisplay().workArea;
  const W = 576 + 2 * ISLAND_SHADOW; // the pill + the shadow margin on both sides
  island = new BrowserWindow({
    width: W, height: 120, x: wa.x + Math.round((wa.width - W) / 2), y: wa.y + 10,
    frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true,
    focusable: false, alwaysOnTop: true, hasShadow: false, thickFrame: false, show: false, icon: appIcon(),
    // no background throttling: a hidden/occluded island renderer had its timers + animations frozen, so a retract
    // never finished, the window stayed "visible" and the next shortcut press only dismissed it (needed twice)
    webPreferences: { preload: path.join(__dirname, 'island-preload.js'), backgroundThrottling: false }
  });
  island.setAlwaysOnTop(true, 'screen-saver');
  applyThrough();
  applyCaptureHide();
  lockZoom(island.webContents);
  islandReady = false;
  island.webContents.once('did-finish-load', () => {
    islandReady = true;
    if (islandPending) { const o = islandPending; islandPending = null; showIsland(o); }
    if (dueAlertPending) { const d = dueAlertPending; dueAlertPending = null; setTimeout(() => { if (island && !island.isDestroyed()) island.webContents.send('due-alert', d); }, 300); }
  });
  if (DIAG) {
    island.webContents.on('console-message', e => { const msg = String(e.message || ''); if (msg.startsWith('DIAG ')) LOG(msg); });
    island.webContents.on('render-process-gone', (_e, d) => DLOG(`island-gone ${d.reason}`));
  }
  island.loadFile('island.html');
}

// Hide from screen sharing (owner 2026-09-29): Windows' "exclude from capture" flag (SetWindowDisplayAffinity) —
// the island still pops on time on YOUR screen, but Teams, OBS, Zoom, screenshots and any future capture app see
// through it. Enforced by Windows, so no app detection. Island only: the tasks window is opened on purpose and may be
// shown. Showcase runs force it off so README captures keep the island.
function applyCaptureHide() {
  if (!island || island.isDestroyed()) return;
  const on = !!state.settings.hideFromCapture && !SHOWCASE;
  try { island.setContentProtection(on); } catch (e) { LOG('CAPTURE-HIDE-FAIL ' + e.message); }
}

let spellLangsSet = false; // the default session is shared — its spell languages are set once, not on every window open

function openWindow(tab) {
  if (typeof tab !== 'string') tab = null; // tray/menu callers pass event objects
  if (!state.onboarded) { openOnboarding(); return; }
  if (mainWin) {
    mainWin.show(); mainWin.focus();
    mainWin.webContents.send('window-opened'); // opening it again sorts it again (owner 2026-09-29); while open, rows stay put
    if (tab) mainWin.webContents.send('show-tab', tab);
    return;
  }
  // M7 (owner 2026-11-11, pick B): TRANSPARENT and frameless, so the page rounds its corners like the island (26 px,
  // window.css: html clip-path) and draws its own minimize / maximize / close. Electron 44 on Windows: a transparent
  // window is not natively resizable and can't maximize from the system menu or a double-click — so resizable and
  // maximizable are off and the page's edges resize it (win-resize) and its button maximizes it (win-ctl, the work area).
  mainWin = new BrowserWindow({
    width: 880, height: 660, minWidth: WIN_MIN_W, minHeight: WIN_MIN_H, // 880 by default (owner 2026-09-28: "slightly wider" — room for the side panel)
    transparent: true, backgroundColor: '#00000000', resizable: false, maximizable: false, thickFrame: false,
    autoHideMenuBar: true, show: false, icon: appIcon(), // the [★] tile, never the Electron logo (owner 2026-10-06)
    frame: false,
    webPreferences: { preload: path.join(__dirname, 'window-preload.js') }
  });
  mainWin.on('move', () => { // dragged away from a maximized state: it is a normal window again
    if (!winMaxPrev || winOwnMove || !mainWin || mainWin.isDestroyed()) return;
    const b = mainWin.getBounds(), wa = screen.getDisplayMatching(b).workArea;
    if (b.x !== wa.x || b.y !== wa.y || b.width !== wa.width || b.height !== wa.height) { winMaxPrev = null; winSendState(); }
  });
  lockZoom(mainWin.webContents);
  if (!spellLangsSet) {
    spellLangsSet = true;
    const avail = mainWin.webContents.session.availableSpellCheckerLanguages;
    const langs = ['en-US', 'ar'].filter(l => avail.includes(l)); // only what this build ships, so it never throws
    if (langs.length) mainWin.webContents.session.setSpellCheckerLanguages(langs);
    LOG('SPELL-LANGS ' + (langs.join(',') || 'none') + ' of [en-US,ar]; ar in list: ' + avail.includes('ar'));
  }
  mainWin.webContents.on('context-menu', (_e, params) => {
    if (!params.isEditable) return;
    const wc = mainWin.webContents, L = uiLang(), items = [];
    if (params.misspelledWord) {
      const sugg = params.dictionarySuggestions.slice(0, 5);
      if (!sugg.length) items.push({ label: tt(L, 'ctx.noSugg'), enabled: false });
      sugg.forEach(s => items.push({ label: s, click: () => wc.replaceMisspelling(s) }));
      items.push({ label: tt(L, 'ctx.addDict'), click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
      items.push({ type: 'separator' });
    }
    items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    Menu.buildFromTemplate(items).popup({ window: mainWin });
  });
  mainWin.webContents.on('console-message', (_e, _lvl, msg) => LOG('WIN-CONSOLE: ' + msg));
  mainWin.loadFile('window.html', tab ? { query: { tab } } : undefined);
  mainWin.once('ready-to-show', () => mainWin.show());
  if (SHOWCASE && process.env.TODO_ISLAND_SHOT) { // README screenshots: the window paints its own glass, so capturePage is exact
    mainWin.once('ready-to-show', () => setTimeout(async () => {
      if (!mainWin) return;
      fs.writeFileSync(process.env.TODO_ISLAND_SHOT, (await mainWin.webContents.capturePage()).toPNG()); LOG('SHOT ' + process.env.TODO_ISLAND_SHOT);
    }, 2500));
  }
  mainWin.on('render-process-gone', (_e, d) => LOG('WIN-GONE: ' + d.reason));
  mainWin.on('restore', () => mainWin.webContents.send('window-opened')); // un-minimized = opened again
  mainWin.on('closed', () => { mainWin = null; winMaxPrev = null; winRz = null; });
}

// Edit and Share are the tasks window's side panel (owner 2026-09-28: no popup windows). Callers outside the window
// (the island's ✎ Edit and Share) open the window and hand it the panel; a window still loading gets it once it's ready.
function sendPanel(p) {
  openWindow();
  if (!mainWin) return; // onboarding not done yet — openWindow showed the wizard instead
  const wc = mainWin.webContents;
  if (wc.isLoading()) wc.once('did-finish-load', () => setTimeout(() => wc.send('open-panel', p), 50));
  else wc.send('open-panel', p);
}
const openShare = () => sendPanel({ kind: 'share' });
const openEditor = (file, id) => sendPanel({ kind: 'edit', file: String(file), id: String(id) });
ipcMain.handle('open-share', () => openShare());
ipcMain.handle('export-md', async (_e, text) => {
  const { dialog } = require('electron');
  const d = new Date();
  const res = await dialog.showSaveDialog(mainWin || undefined, {
    title: 'Export progress as Markdown',
    defaultPath: path.join(require('os').homedir(), 'Downloads', `progress-${d.getDate()}-${MONTHS[d.getMonth()]}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false };
  let out = String(text || ''), images = 0;
  if (out.includes('{{images}}/')) { // Q6 (owner 2026-11-21): the .md carries the pictures — copies land in a folder next to it
    const base = path.basename(res.filePath).replace(/\.md$/i, '');
    const dir = path.join(path.dirname(res.filePath), base + '-images');
    const names = [...new Set([...out.matchAll(/\{\{images\}\}\/(img-[0-9a-z]{6})\.png/g)].map(m => m[1]))];
    fs.mkdirSync(dir, { recursive: true });
    for (const n of names) {
      try { fs.copyFileSync(path.join(IMG_DIR, n + '.png'), path.join(dir, n + '.png')); images++; }
      catch (e) { LOG('EXPORT-IMG-MISSING ' + n + ' ' + e.message); } // its link stays in the .md
    }
    out = out.split('{{images}}').join(encodeURIComponent(base + '-images'));
  }
  fs.writeFileSync(res.filePath, out, 'utf8');
  return { ok: true, path: res.filePath, images };
});

// a new note in the v3 format — 'wx' so an existing file is NEVER overwritten (throws EEXIST instead)
function createNote(p, isWork) {
  const today = `${new Date().getDate()} ${MONTHS[new Date().getMonth()]}`;
  const lines = [
    `# ${isWork ? 'Work Tasks' : 'Personal Todos'}`, '',
    '> Format: `- [ ] /now !! 24 Sep -- Task title` — `/now` = working on it now, `!` priority, `D Mon` due (all optional, any order).',
    `> ${isWork ? 'Done tasks move under ## Done.' : 'Tick tasks when done.'} Edit freely — the app reads whatever you write.`, '',
    ...(isWork ? ['## Open', ''] : []),
    `- [ ] ${isWork ? '! ' : ''}${today} -- My first ${isWork ? 'work task' : 'todo'}`, '',
    ...(isWork ? ['## Done', ''] : []),
    ''
  ];
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, lines.join('\n'), { flag: 'wx' });
}

// ---- first-run onboarding: 4 short screens → planSetup (lib/setup.js) → notes created/adopted → island pops ----
let onboardWin = null, onboardOpts = {};
// setup repair: an onboarded install whose EVERY enabled note is gone (moved, renamed, a foreign path) reopens setup
// instead of greeting the user with nothing but "can't read" errors. One missing note of two stays an honest error.
const missingNotes = () => ['work', 'personal'].filter(tag => noteOn(tag) && !fs.existsSync(state.settings[tag + 'Path'] || ''));
const needsRepair = () => { const on = ['work', 'personal'].filter(noteOn); return on.length > 0 && missingNotes().length === on.length; };
// opts: { rerun } — an existing install runs setup again (tray "Set up again…" or repair); Skip then just closes
function openOnboarding(opts = {}) {
  if (onboardWin && !onboardWin.isDestroyed()) { onboardWin.show(); onboardWin.focus(); return; }
  onboardOpts = { rerun: !!state.onboarded, repair: !!opts.repair };
  onboardWin = new BrowserWindow({
    width: 580, height: 700, resizable: false, maximizable: false, minimizable: false, center: true,
    backgroundColor: theme().bg,
    autoHideMenuBar: true, show: false, icon: appIcon(), frame: false, titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    webPreferences: { preload: path.join(__dirname, 'onboard-preload.js') }
  });
  lockZoom(onboardWin.webContents);
  onboardWin.webContents.on('console-message', (_e, _lvl, msg) => LOG('ONBOARD-CONSOLE: ' + msg));
  onboardWin.loadFile('onboard.html');
  onboardWin.once('ready-to-show', () => onboardWin.show());
  // closing mid-way = Skip, so the app is always usable afterwards
  onboardWin.on('closed', () => { onboardWin = null; if (!state.onboarded) { finishOnboarding({ skip: true }); setTimeout(showIsland, 400); } });
}
function finishOnboarding(answers) {
  const plan = planSetup(answers, { defaultDir: DEFAULT_DIR, exists: p => fs.existsSync(p) });
  const errors = [];
  for (const c of plan.create) {
    try { createNote(c.path, c.kind === 'work'); LOG('ONBOARD-CREATED ' + c.kind); }
    catch (e) { if (e.code !== 'EEXIST') errors.push({ kind: c.kind, message: e.message }); }
  }
  state.settings = { ...state.settings, ...plan.settings };
  state.onboarded = true;
  state.lastShown = Date.now(); // the next timed pop counts from the end of setup
  saveState();
  applyAutoStart(state.settings.autoStart);
  LOG('ONBOARD-DONE mode=' + state.settings.mode + (answers && answers.skip ? ' (skipped)' : ''));
  const name = p => path.basename(p);
  return {
    ok: !errors.length, errors, mode: state.settings.mode, shortcut: state.settings.shortcut,
    notes: [...plan.create.map(c => ({ kind: c.kind, name: name(c.path), path: c.path, created: true })),
      ...plan.adopt.map(c => ({ kind: c.kind, name: name(c.path), path: c.path, created: false }))]
  };
}
ipcMain.handle('onboard-defaults', () => ({
  lang: uiLang(), accent: state.settings.accent, rerun: onboardOpts.rerun,
  look: { accent: state.settings.accent, islandTheme: state.settings.islandTheme, glassLevel: state.settings.glassLevel, labelSize: state.settings.labelSize, taskSize: state.settings.taskSize }, repair: onboardOpts.repair, mode: state.settings.mode,
  missing: onboardOpts.repair ? missingNotes().map(tag => path.basename(state.settings[tag + 'Path'])) : [],
  defaultDir: DEFAULT_DIR, noteName: NOTE_NAME, shortcut: state.settings.shortcut,
  dayStart: state.settings.dayStart, dayEnd: state.settings.dayEnd,
  every: state.settings.workIntervalMin, offEvery: state.settings.offIntervalMin, autoStart: state.settings.autoStart
}));
ipcMain.handle('pick-path', async (_e, kind) => {
  // E2E: the native dialog can't be clicked by a script — a sandbox run hands the answer in
  if (SANDBOX && process.env.TODO_ISLAND_PICK) return { ok: true, path: process.env.TODO_ISLAND_PICK };
  const { dialog } = require('electron');
  const res = await dialog.showOpenDialog(onboardWin || mainWin || undefined, kind === 'folder'
    ? { title: 'Choose a folder for the note', properties: ['openDirectory', 'createDirectory'] }
    : { title: 'Choose your todo note', properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }] });
  if (res.canceled || !res.filePaths.length) return { ok: false };
  return { ok: true, path: res.filePaths[0] };
});
ipcMain.handle('inspect-path', (_e, kind, p, note) => {
  // what a pick resolves to — the same rule planSetup uses (folder → <folder>/<note name>)
  const target = kind === 'folder' ? path.join(String(p), NOTE_NAME[note] || NOTE_NAME.personal) : String(p);
  const out = { path: target, name: path.basename(target), exists: fs.existsSync(target), open: 0, error: null };
  if (out.exists) {
    try { const f = new NoteFile(target, { fileTag: note }); out.open = f.topTasks().filter(t => !t.checked).length; }
    catch (e) { out.error = 'Can’t read this file'; }
  }
  return out;
});
ipcMain.handle('onboard-finish', (_e, answers) => {
  const res = finishOnboarding(answers || {});
  sendSnap();
  setTimeout(showIsland, 700); // the real island drops in behind the Ready screen
  return res;
});
ipcMain.handle('onboard-close', (_e, then) => {
  if (onboardWin && !onboardWin.isDestroyed()) onboardWin.close();
  if (then === 'open') openWindow();
});

function lockZoom(wc) {
  wc.setZoomFactor(1);
  wc.on('zoom-changed', () => wc.setZoomFactor(1)); // accidental Ctrl+scroll/plus must never wreck the layout
}

// ---- the tasks window's own frame (M7, owner 2026-11-11): its buttons minimize / maximize / close it, its edges resize it
const WIN_MIN_W = 660, WIN_MIN_H = 540; // the tasks window's smallest size (our edges keep to it)
let winMaxPrev = null, winRz = null, winOwnMove = false; // winMaxPrev = the bounds to restore while "maximized" (= the work area)
// A transparent window at 125 % scaling lands 1 px taller than asked on EVERY setBounds (measured 2026-11-11: 700→701,
// 705→706, same for setSize / setContentBounds), so each maximize / restore / drag start grew it. winApply learns that
// offset from the first read-back and asks for (wanted − offset) from then on; a correct display learns 0.
let winFix = { w: 0, h: 0 };
function winApply(w, b) {
  const ask = () => w.setBounds({ x: b.x, y: b.y, width: b.width - winFix.w, height: b.height - winFix.h });
  ask();
  const g = w.getBounds();
  if (g.width !== b.width || g.height !== b.height) { winFix = { w: winFix.w + g.width - b.width, h: winFix.h + g.height - b.height }; ask(); }
}
const winSetBounds = (w, b) => { winOwnMove = true; winApply(w, b); setTimeout(() => { winOwnMove = false; }, 200); }; // our own move never reads as "dragged off max"
function winSendState() { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('win-state', { max: !!winMaxPrev }); }
ipcMain.on('win-ctl', (e, act) => {
  const w = mainWin;
  if (!w || w.isDestroyed() || BrowserWindow.fromWebContents(e.sender) !== w) return;
  if (act === 'min') w.minimize();
  else if (act === 'close') w.close();
  else if (act === 'max') {
    if (winMaxPrev) { const b = winMaxPrev; winMaxPrev = null; winSetBounds(w, b); }
    else { const b = w.getBounds(); winMaxPrev = b; winSetBounds(w, screen.getDisplayMatching(b).workArea); }
    winSendState();
  }
});
// a drag on an edge: the page sends the pointer's screen position; the new bounds = the start bounds + the delta,
// never under the window's minimum size (the opposite edge stays put)
ipcMain.on('win-resize', (e, phase, edge, x, y) => {
  const w = mainWin;
  if (!w || w.isDestroyed() || BrowserWindow.fromWebContents(e.sender) !== w || winMaxPrev) return;
  if (phase === 'start') { winRz = { edge: String(edge || ''), x: +x, y: +y, b: w.getBounds() }; return; }
  if (phase === 'end' || !winRz) { winRz = null; return; }
  const { b, edge: ed } = winRz, dx = Math.round(+x - winRz.x), dy = Math.round(+y - winRz.y);
  const minW = WIN_MIN_W, minH = WIN_MIN_H; // NOT getMinimumSize(): on this non-resizable window it reports the CURRENT size after a setBounds, so every shrink was blocked
  let L = b.x, T = b.y, W = b.width, H = b.height;
  if (ed.includes('e')) W = Math.max(minW, b.width + dx);
  if (ed.includes('s')) H = Math.max(minH, b.height + dy);
  if (ed.includes('w')) { W = Math.max(minW, b.width - dx); L = b.x + b.width - W; }
  if (ed.includes('n')) { H = Math.max(minH, b.height - dy); T = b.y + b.height - H; }
  winApply(w, { x: L, y: T, width: W, height: H });
});

function applyOverlay() { // Light/Dark switched: the onboarding window's caption symbols follow (the tasks window draws its own, M7)
  for (const w of [onboardWin]) {
    if (!w || w.isDestroyed()) continue;
    try { w.setTitleBarOverlay(overlay()); } catch (e) { LOG('OVERLAY-SKIP ' + e.message); }
  }
}
nativeTheme.on('updated', applyOverlay);

function registerShortcut() {
  globalShortcut.unregisterAll();
  const sc = (state.settings.shortcut || '').trim();
  if (!sc) return true;
  try {
    const ok = globalShortcut.register(sc, () => {
      // toggle: same key shows and dismisses — dismiss lets the pill retract (animated) via the renderer,
      // with a hard hide as backstop in case the renderer's animation promise dies silently
      if (island && island.isVisible() && dueHolding()) return; // a due alert holds the island for 10 min (owner 2026-12-16)
      if (island && island.isVisible()) { island.setFocusable(false); island.webContents.send('retract-island'); setTimeout(() => hideIsland(), 400); }
      else showIsland({ focus: true });
    });
    LOG(ok ? `SHORTCUT-OK ${sc}` : `SHORTCUT-FAILED ${sc}`);
    return !!ok;
  } catch (e) { LOG('SHORTCUT-ERROR ' + e.message); return false; }
}

// ONE startup entry (owner 2026-10-09, fix modeled on MudrikNow's normalizeStartupEntries): Electron names the HKCU Run
// value after the AppUserModelID, so older builds left `electron.app.Todos Island` (before the id was set) and dev runs
// left `electron.app.Electron` → Windows booted the app twice or more. Only the packaged app registers, always under
// AUMID; every start deletes any other Run value that points at us (the installed exe, or this dev checkout).
const AUMID = 'com.abdallahmagdy15.todos-island';
const RUN_KEY = 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run';
function cleanRunEntries() {
  const { execFileSync } = require('child_process');
  const opt = { encoding: 'utf-8', timeout: 2000, windowsHide: true };
  const devPath = app.isPackaged ? null : app.getAppPath().toLowerCase();
  let out = '';
  try { out = execFileSync('reg', ['query', RUN_KEY], opt); } catch (e) { return; } // no Run key: nothing to clean
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s{4}(.+?)\s{4}REG_(?:EXPAND_)?SZ\s{4}(.*)$/); // names may hold spaces ("electron.app.Todos Island")
    if (!m || m[1] === AUMID) continue;
    const data = m[2].toLowerCase();
    if (!data.includes('\\todos island.exe') && !(devPath && data.includes(devPath))) continue; // never another app's entry
    try { execFileSync('reg', ['delete', RUN_KEY, '/v', m[1], '/f'], opt); LOG(`AUTOSTART-CLEAN removed "${m[1]}"`); }
    catch (e) { LOG(`AUTOSTART-CLEAN failed "${m[1]}": ${e.message}`); }
  }
}
function applyAutoStart(on) {
  // --hidden marks a system launch (checked below) so boot stays quiet.
  if (SANDBOX) { LOG('AUTOSTART-SKIP sandbox ' + !!on); return; } // test runs must never rewrite the real login item
  if (process.platform !== 'win32') return;
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true, args: ['--hidden'], name: AUMID });
  else LOG('AUTOSTART-SKIP dev ' + !!on); // a dev run never registers itself (it left a second, electron.exe entry)
  cleanRunEntries();
}

const { resolveLang, t: tt } = require('./lib/i18n.js');
const uiLang = () => resolveLang(state.settings.uiLang, app.getLocale()); // 'system' follows the OS
function rebuildTrayMenu() {
  if (!tray) return;
  const L = uiLang();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tt(L, 'tray.version', { v: curVersion() }), enabled: false }, // About (owner 2026-10-01): the version up front
    { type: 'separator' },
    { label: tt(L, 'tray.show'), click: () => { state.lastShown = Date.now(); saveState(); showIsland(); } },
    { label: tt(L, 'tray.open'), click: openWindow },
    { label: tt(L, 'tray.setup'), click: () => openOnboarding() },
    { type: 'separator' },
    { label: tt(L, 'tray.check'), click: trayCheck },
    { label: tt(L, 'tray.about'), click: () => openWindow('about') },
    { type: 'separator' },
    { label: tt(L, 'tray.capture'), type: 'checkbox', checked: !!state.settings.hideFromCapture, click: item => {
      state.settings.hideFromCapture = item.checked; saveState(); applyCaptureHide(); sendSnap();
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('tasks-changed'); // the form's switch + status line follow
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('tasks-changed'); // Settings switch follows
    } },
    { type: 'separator' },
    { label: tt(L, 'tray.quit'), click: () => app.quit() }
  ]));
}
// tray → Check for updates: you asked, so it answers with ONE notification (owner 2026-10-01)
async function trayCheck() {
  const r = await checkForUpdate(true), L = uiLang();
  const title = tt(L, 'app.name');
  if (!r || r.result === 'error') return notify(title, tt(L, 'upd.n.error'));
  if (r.result === 'uptodate') return notify(title, tt(L, 'upd.n.latest', { v: curVersion() }));
  if (update && update.status === 'ready') return notify(tt(L, 'upd.n.readyTitle', { v: update.version }), tt(L, 'upd.n.readyBody'), installUpdate);
  if (update && update.status === 'downloading') return notify(title, tt(L, 'upd.n.downloading', { v: update.version }));
  notify(title, tt(L, 'upd.n.available', { v: r.version }), updateAction);
}
// tray glyph [★]: brackets in the taskbar's own ink (light or dark taskbar), one sharp bitmap per display scale
function trayImage() {
  const dark = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ?? nativeTheme.shouldUseDarkColors;
  const img = nativeImage.createEmpty();
  for (const [scaleFactor, px] of [[1, 16], [1.25, 20], [1.5, 24], [2, 32]]) img.addRepresentation({ scaleFactor, buffer: makePngBuffer(px, { tray: true, dark }) });
  return img;
}
// the app's own [★] tile for every window's taskbar / title icon (a dev run otherwise shows the Electron logo)
let appIconImg = null;
function appIcon() {
  if (appIconImg) return appIconImg;
  appIconImg = nativeImage.createEmpty();
  for (const [scaleFactor, px] of [[1, 32], [1.25, 40], [1.5, 48], [2, 64]]) appIconImg.addRepresentation({ scaleFactor, buffer: makePngBuffer(px) });
  return appIconImg;
}
// Touchpad hold + double tap (owner 2026-10-10: one finger rests, another taps twice; replaced the top-edge peek and then
// the three-finger double tap, whose first tap opened Windows Search) → the island shows. lib/touchpad.js
// reads the raw touchpad reports into the island window (it lives as long as the app), lib/gesture.js decides. Never while
// onboarding or while the island is already up. No touchpad / no koffi = no gesture, nothing else changes.
let tapState = null;
function startTouchpad() {
  if (process.platform !== 'win32') return;
  require('./lib/touchpad.js').start(island, fingers => {
    const r = tapStep(tapState, fingers, Date.now());
    tapState = r.state;
    if (r.fire && state.onboarded && island && !island.isDestroyed() && !island.isVisible()) { LOG('TAP-SHOW'); showIsland(); }
  }, LOG);
}
// Due alerts (owner 2026-12-16, picks A + A): lib/schedule.js dueAlerts decides; ONE island card lists what rings now
// (main sends 'due-alert' after showIsland, like the timer end). state.dueAlert = { stopped: { uid: due as written },
// rung: { uid: last ring key } } — app state, never the note. Done tasks are not in the snapshot: they never ring.
function dueTick() {
  if (!state.onboarded) return;
  let snap; try { snap = snapshot(); } catch (e) { LOG('DUE-ERROR ' + e.message); return; }
  const items = snap.sections.flatMap(s => s.items).filter(t => !t.shadow && t.uid && t.dueTs);
  const mem = state.dueAlert = state.dueAlert || { stopped: {}, rung: {} };
  mem.stopped = mem.stopped || {}; mem.rung = mem.rung || {};
  const list = dueAlerts(schedSettings(), items.map(t => ({ uid: t.uid, file: t.file, dueTs: t.dueTs, hasTime: !!t.dueTime, sig: t.dueText })), mem, Date.now());
  if (!list.length) return;
  const open = new Set(items.map(t => t.uid));
  for (const k of Object.keys(mem.rung)) if (!open.has(k)) delete mem.rung[k]; // gone / done tasks drop out
  for (const a of list) mem.rung[a.uid] = a.key;
  saveState();
  const byUid = new Map(items.map(t => [t.uid, t]));
  const fresh = list.map(a => { const t = byUid.get(a.uid); return { uid: a.uid, kind: a.kind, days: a.days, id: t.id, file: t.file, title: t.title, due: t.dueText }; });
  const keep = dueOpen ? dueOpen.list.filter(x => !fresh.some(f => f.uid === x.uid)) : []; // a card still up keeps its rows
  dueOpen = { list: [...keep, ...fresh], since: Date.now(), hiddenAt: 0 };
  LOG('DUE-ALERT ' + fresh.length);
  sendDue();
}
// The hold (owner 2026-12-16, after the bulk test: "it rang, then vanished after a few seconds"): for DUE_HOLD_MS the
// card can only be closed by OK or by stopping every row; the shortcut / Esc / × / the dismiss timer do nothing, and
// a hidden island (View) comes back with the card after DUE_BACK_MS. The island rings once a minute for that time.
const DUE_HOLD_MS = 10 * 60e3, DUE_BACK_MS = 60e3;
let dueOpen = null; // { list, since, hiddenAt } — the card that is up (or held) right now
const dueHolding = () => !!(dueOpen && Date.now() - dueOpen.since < DUE_HOLD_MS);
function sendDue() {
  showIsland();
  const d = { list: dueOpen.list, since: dueOpen.since, hold: DUE_HOLD_MS };
  dueAlertPending = d;
  if (island && islandReady) { island.webContents.send('due-alert', d); dueAlertPending = null; }
}
function dueBack() { // in the tray tick: a held card whose island was hidden comes back after a minute
  if (dueHolding() && island && !island.isVisible() && dueOpen.hiddenAt && Date.now() - dueOpen.hiddenAt >= DUE_BACK_MS) { LOG('DUE-BACK'); sendDue(); }
}
ipcMain.handle('due-ok', () => { dueOpen = null; return { ok: true }; }); // OK, or the last row stopped
let dueAlertPending = null; // a ring asked for before island.html loaded waits for it (see islandReady)
ipcMain.handle('due-stop', (_e, uid, on) => { // 🔕 Stop alert (on = true) / turn it back on, for this task's current due
  const t = snapshot().sections.flatMap(s => s.items).find(x => x.uid === uid && !x.shadow);
  if (!t || !t.dueText) return { ok: false };
  state.dueAlert = state.dueAlert || { stopped: {}, rung: {} };
  state.dueAlert.stopped = state.dueAlert.stopped || {};
  if (on) state.dueAlert.stopped[uid] = t.dueText; else delete state.dueAlert.stopped[uid];
  if (on && dueOpen) { dueOpen.list = dueOpen.list.filter(x => x.uid !== uid); if (!dueOpen.list.length) dueOpen = null; }
  saveState(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true };
});
function createTray() {
  tray = new Tray(trayImage());
  nativeTheme.on('updated', () => { if (tray && !tray.isDestroyed()) tray.setImage(trayImage()); }); // taskbar theme switched
  rebuildTrayMenu();
  tray.on('click', () => showIsland());
  const tick = () => {
    const nf = new Date(nextFireAt());
    const time = `${String(nf.getHours()).padStart(2, '0')}:${String(nf.getMinutes()).padStart(2, '0')}`;
    tray.setToolTip(tt(uiLang(), 'tray.tip', { t: time, sc: state.settings.shortcut }));
    if (state.onboarded && Date.now() >= nextFireAt()) { state.lastShown = Date.now(); saveState(); showIsland({ auto: true }); }
    dueTick(); dueBack();
  };
  tick();
  setInterval(tick, 15000);
}

ipcMain.on('island-size', (_e, h, top = 0) => {
  if (!island) return;
  // island flush with screen top (wa.y), grows DOWN; hover cards may borrow space above via `top` (clamped to screen)
  const wa = screen.getPrimaryDisplay().workArea;
  const height = Math.max(70, Math.min(960, Math.round(h)));
  const topExtra = Math.max(0, Math.round(top || 0));
  const y = Math.max(wa.y, wa.y + 10 - topExtra);
  const b = island.getBounds();
  island.setBounds({ x: b.x, y, width: b.width, height });
});
ipcMain.on('hide-island', hideIsland);
ipcMain.on('open-window', (_e, tab) => openWindow(tab));
ipcMain.handle('toggle-active', (_e, id, file) => {
  const f = fileFor(file);
  const t = f.findById(id);
  if (!t || t.pin) return; // a 📌 routine is never Now (T3)
  const prev = t.active, prevU = t.updated;
  const label = t.title.replace(/\*\*/g, '');
  f.toggleActive(id); f.save();
  const token = pushUndo({ kind: 'toggle', file, id, prev, prevU, label, expires: Date.now() + state.settings.undoSec * 1000 });
  sendSnap(); pushUndoToWindow(token);
  if (mainWin) mainWin.webContents.send('tasks-changed');
});
// the 📌 routine (owner 2026-11-29, T3-R pick B): EVERY task tagged #pin is one item; a note's items gather into one
// block after the Now tasks. A tick = done TODAY (state.routine, by the task's hidden uid) — the note never changes.
// The window ticks through routine-tick; the island's block reuses the Now card's subtask list, so its ticks arrive as
// toggle-subtask with parentId '@pins' and the item's title.
function routineTick(file, id) {
  const f = fileFor(file);
  let t = f.findById(id);
  if (!t || !t.pin) return { ok: false };
  if (!t.uid) { f.ensureIds(otherUids(file)); f.save(); t = f.findById(id); } // a hand-typed line gets its hidden id first
  const on = routineToggle(t.uid);
  sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true, changed: true, today: on };
}
ipcMain.handle('routine-tick', (_e, file, id) => routineTick(file, id));
ipcMain.handle('toggle-subtask', (_e, file, parentId, subTitle, session) => {
  if (String(parentId).startsWith('@pins')) { // the island's 📌 block (T3-R): parent "@pins:<file>", the title = the item
    const f = fileFor(file), t = f.topTasks().find(x => x.pin && !x.checked && x.title === subTitle);
    return t ? routineTick(file, f.id(t)) : { ok: false };
  }
  return subtaskWrite(file, parentId, session, g => g.toggleSubtask(parentId, subTitle));
});
// pin / unpin a task as a 📌 routine item (owner 2026-11-28, T3): the editor's ⋯ menu, inside its session (one Undo)
// The id carries the pin, so it changes: the new one comes back (found by the hidden uid) and the editor adopts it.
ipcMain.handle('pin-set', (_e, file, id, on, session) => {
  const f0 = fileFor(file), t0 = f0.findById(id);
  if (!t0) return { ok: false };
  if (!t0.uid) { f0.ensureIds(otherUids(file)); f0.save(); }
  const uid = fileFor(file).findById(id).uid;
  const r = subtaskWrite(file, id, session, f => f.setPin(id, on));
  const f1 = fileFor(file), t1 = f1.topTasks().find(x => x.uid === uid);
  return { ...r, id: t1 ? f1.id(t1) : id };
});
// a 📌 item → a real task (targetId null: "Task") or into a task ("Sub" in the window, the editor's Routine list / Tab
// suggestion). The item stays pinned. It brings its priority, description and icon, and its subtasks — the template
// (as a new task also a COPY of its attachments; subtasks hold none, so "Sub" has none to bring):
// as a new task they keep their shape (phases + steps); inside a target the item becomes a PHASE and every subtask of
// it a step under it. Image lines never copy (a removed image deletes its file, which the 📌 still needs).
ipcMain.handle('routine-add', (_e, file, itemId, targetId, session, targetFile) => { // targetFile: the target's note when it is the other one
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const f = fileFor(file), p = f.findById(itemId);
  if (!p || !p.pin) return { ok: false };
  const icons = state.icons || {}, iconOf = x => (x.uid ? icons[x.uid] || null : null);
  const subs = f.subInfo(p).map(({ sub: s, under }) => ({ line: (s.priority ? s.priority + ' ' : '') + s.title, title: s.title, notes: IMG.split(f.subNotesOf(p, s)).text, icon: iconOf(s), ph: !!s.phase, under: under ? under.title : null }));
  const head = { line: (p.priority ? p.priority + ' ' : '') + p.title, title: p.title, notes: IMG.split(f.notesOf(p)).text, icon: iconOf(p) };
  const iconTo = (uid, name) => { if (uid && name) { state.icons = state.icons || {}; state.icons[uid] = name; return true; } return false; };
  const iconSubs = (g, parentId, list) => { const t = g.findById(parentId), all = t ? g.subtasksOf(t) : []; let any = false; for (const s of list) any = iconTo((all.filter(x => x.title === s.title).pop() || {}).uid, s.icon) || any; return any; };
  if (!targetId) { // a new task in the same note, where the composer adds one — the same shape as the pinned one
    // filled under a UNIQUE temporary title: ids follow titles, and an earlier copy still open would take its subtasks
    const t = f.addTask({ title: p.title + ' \u2063' + Date.now().toString(36), priority: p.priority || null });
    if (!t) return { ok: false };
    const tmp = f.id(t);
    if (head.notes.length) f.setNotes(tmp, head.notes);
    for (const s of subs) { f.addSubtask(tmp, s.line, s.under, s.notes); if (s.ph) f.setPhase(tmp, s.title, true); } // note order: a phase lands before its steps
    const iconed = iconSubs(f, tmp, subs);
    t.title = p.title; t.dirty = true; f._index();
    const nid = f.id(t);
    f.save();
    const attFrom = p.uid && t.uid && state.attachments && state.attachments[ATT.key(p.uid)]; // its attachments come along as a COPY (the item keeps its own)
    if (attFrom && attFrom.length) state.attachments[ATT.key(t.uid)] = JSON.parse(JSON.stringify(attFrom));
    if (iconTo(t.uid, head.icon) | iconed | !!(attFrom && attFrom.length)) saveState();
    sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
    return { ok: true, id: nid };
  }
  const add = g => {
    g.addSubtask(targetId, head.line, null, head.notes);
    if (subs.length) { g.setPhase(targetId, head.title, true); for (const s of subs) g.addSubtask(targetId, s.line, head.title, s.notes); }
  };
  const tf = targetFile === 'work' || targetFile === 'personal' ? targetFile : file;
  let r;
  if (session) r = subtaskWrite(tf, targetId, session, add);
  else { const g = fileFor(tf); if (!g.findById(targetId)) return { ok: false }; add(g); g.save(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed'); r = { ok: true, changed: true }; }
  if (r && r.ok && (head.icon || subs.some(s => s.icon)) && iconSubs(fileFor(tf), targetId, [head, ...subs])) { saveState(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed'); }
  return r;
});
ipcMain.handle('subtask-priority', (_e, file, parentId, subTitle, p, session) => subtaskWrite(file, parentId, session, f => f.setSubtaskPriority(parentId, subTitle, p)));
ipcMain.handle('rename-subtask', (_e, file, parentId, subTitle, newTitle, session, notes) => subtaskWrite(file, parentId, session, f => {
  const renamed = f.renameSubtask(parentId, subTitle, newTitle);
  if (notes === undefined) return renamed; // no notes sent (N2): a plain rename
  // the title may have just changed (or normalized to the same): address the subtask by what it is called now
  const changed = f.setSubNotes(parentId, renamed ? subMeta(newTitle).title : subTitle, notes);
  return renamed || changed;
}));
// phases (owner 2026-10-29): mark/unmark a phase, Tab/Shift+Tab nest/unnest, drag onto a phase — all subtaskWrite, so
// the editor's session undo covers them like every other subtask change
ipcMain.handle('subtask-phase', (_e, file, parentId, subTitle, on, session) => subtaskWrite(file, parentId, session, f => f.setPhase(parentId, subTitle, on)));
ipcMain.handle('subtask-nest', (_e, file, parentId, subTitle, dir, session) => subtaskWrite(file, parentId, session, f => (dir === 1 ? f.nestSubtask(parentId, subTitle) : f.unnestSubtask(parentId, subTitle))));
  ipcMain.handle('subtask-under', (_e, file, parentId, subTitle, phaseTitle, session) => subtaskWrite(file, parentId, session, f => f.moveUnderPhase(parentId, subTitle, phaseTitle)));
  ipcMain.handle('subtask-reorder', (_e, file, parentId, subTitle, beforeTitle, underTitle, session) => subtaskWrite(file, parentId, session, f => f.reorderSubtask(parentId, subTitle, beforeTitle || null, underTitle || null)));
function pushUndoToWindow(token) {
  const e = token && undoLog.get(token);
  if (mainWin && e) {
    mainWin.webContents.send('show-undo', {
      token,
      kind: e.kind, // without kind the window's Undo button picked the wrong channel — that bug is dead
      label: e.label,
      starring: e.kind === 'toggle' ? e.prev === false : undefined,
      left: Math.max(0, Math.round((e.expires - Date.now()) / 1000))
    });
  }
}
ipcMain.handle('complete', (_e, id, file) => {
  const f = fileFor(file);
  const cap = f.captureBlock(id);
  const t = f.findById(id);
  f.complete(id); f.save();
  if (cap) {
    const token = pushUndo({ kind: 'complete', file, cap, label: (t ? t.title.replace(/\*\*/g, '') : 'task'), expires: Date.now() + state.settings.undoSec * 1000 });
    pushUndoToWindow(token);
  }
  saveState(); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
});
// one-shot undo: each popup knows its token; rollback is exact (captured lines back at the captured index)
ipcMain.handle('undo-action', (_e, token) => {
  const e = undoLog.get(token);
  // the bubble's countdown is the clock (R3, 2026-10-30): hovering it pauses the ring, so a press after `expires` is still
  // in time — the bubble fires undo-expire when it really ends. HOLD_MAX only guards an entry whose bubble never reported.
  if (!e || Date.now() > e.expires + UNDO_HOLD_MAX) { undoLog.delete(token); return { ok: false }; }
  undoLog.delete(token); // one-time — consumed
  if (e.kind === 'link' || e.kind === 'unlink') { // state only: the link goes back to what it was
    state.links = state.links || {};
    if (e.prev) state.links[e.uid] = e.prev; else delete state.links[e.uid];
    saveState(); sendSnap();
    if (mainWin) mainWin.webContents.send('tasks-changed');
    return { ok: true };
  }
  if (e.kind === 'clear' || e.kind === 'move-sub') {
    if (e.link) { state.links = state.links || {}; state.links[e.link.uid] = e.link.target; saveState(); } // a moved task's link comes back
    // whole-file rollback, but only if nobody touched the note since the clear — never clobber edits made in Obsidian
    const changed = [];
    for (const c of e.caps) {
      let now = null;
      try { now = fs.readFileSync(c.path, 'utf8'); } catch (err) {}
      if (now !== c.after) { changed.push(path.basename(c.path)); continue; }
      writeNoteText(c.path, c.before);
      lastWrite = { file: path.basename(c.path), at: Date.now() };
    }
    if (!changed.length && e.prevState) { // task-into (owner 2026-10-29): the moved attachments / timer / dropped link go back with the note
      state.attachments = e.prevState.attachments;
      state.links = e.prevState.links;
      state.timer = e.prevState.timer;
      if (e.prevState.icons) state.icons = e.prevState.icons; // subtask-promote copied the icon to its pointer
      saveState();
    }
    sendSnap();
    if (mainWin) mainWin.webContents.send('tasks-changed');
    return changed.length ? { ok: false, reason: 'changed', files: changed } : { ok: true };
  }
  if (e.kind === 'settings' || e.kind === 'import' || e.kind === 'theme') { // undo a reset / import: the captured settings (+ attachments) go back
    const cur = state.settings;
    state.settings = e.prev;
    if (e.prevAtt) state.attachments = e.prevAtt;
    if (e.prevLinks) state.links = e.prevLinks;
    if (e.prevIcons) state.icons = e.prevIcons;
    saveState();
    applySettingsSideEffects(cur);
    return { ok: true };
  }
  const f = fileFor(e.file);
  if (e.kind === 'toggle') {
    const t = f.findById(e.id);
    if (t) { t.active = e.prev; if (e.prevU !== undefined) t.updated = e.prevU; t.dirty = true; f.save(); } // exact rollback, stamp included
  } else if (e.kind === 'edit') { // the edited task (current title) goes; the block as the panel found it comes back in place
    f.removeByTitle(e.curTitle); f.insertBlockAt(e.cap.index, e.cap.lines); f.save();
  } else {
    f.restoreBlock(e.cap); f.save(); // complete / delete / reorder all roll back via the captured block
  }
  sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true };
});
ipcMain.handle('undo-expire', () => {}); // no-op, channel kept for renderers: two bubbles share one token — one ending must not kill the other's entry; the lazy sweep in pushUndo removes it at expires + UNDO_HOLD_MAX
ipcMain.handle('get-snapshot', () => snapshot());
ipcMain.handle('open-editor', (_e, file, id) => openEditor(file, id));
// View (owner 2026-11-22, the island's View | Edit pill): the tasks window comes forward and shows that task unfolded
ipcMain.handle('view-task', (_e, file, id) => {
  const fresh = !mainWin; // a brand-new window runs its own start (last tab, first render) — let it settle first
  openWindow();
  if (!mainWin) return; // onboarding not done yet
  const wc = mainWin.webContents, go = () => wc.send('reveal-task', { file: String(file), id: String(id) });
  if (wc.isLoading()) wc.once('did-finish-load', () => setTimeout(go, 400)); else setTimeout(go, fresh ? 400 : 60);
});
ipcMain.handle('save-settings', (e, s) => {
  const r = saveSettings(s);
  // a change from elsewhere (the island's capture toggle, its copy-format pick) → the tasks window re-reads: form switch + status line
  if (mainWin && !mainWin.isDestroyed() && e.sender !== mainWin.webContents) mainWin.webContents.send('tasks-changed');
  return r;
});
function saveSettings(s) { // the ONE settings write (the Settings form and an import): checks every value, then applies it
  const clean = Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined));
  const result = { ok: true, errors: {} };
  if (clean.shortcut !== undefined && clean.shortcut !== state.settings.shortcut) {
    const prev = state.settings.shortcut;
    state.settings.shortcut = clean.shortcut;
    if (!registerShortcut()) {
      state.settings.shortcut = prev; registerShortcut();
      result.ok = false; result.errors.shortcut = 'set.err.shortcut';
    }
  }
  if (clean.autoStart !== undefined && clean.autoStart !== state.settings.autoStart) {
    applyAutoStart(clean.autoStart);
  }
  for (const k of ['workPath', 'personalPath']) {
    if (clean[k] !== undefined && !fs.existsSync(clean[k])) {
      result.ok = false; result.errors[k] = 'set.err.file';
      delete clean[k];
    }
  }
  if (clean.mode !== undefined && !['both', 'work', 'personal'].includes(clean.mode)) delete clean.mode;
  if (clean.updateCheck !== undefined) clean.updateCheck = !!clean.updateCheck;
  if (clean.hideFromCapture !== undefined) clean.hideFromCapture = !!clean.hideFromCapture;
  if (clean.shareFmt !== undefined && !['text', 'md'].includes(clean.shareFmt)) delete clean.shareFmt;
  if (clean.accent !== undefined && !['blue', 'violet', 'teal', 'pink', 'graphite'].includes(clean.accent)) delete clean.accent;
  for (const k of ['labelSize', 'taskSize']) if (clean[k] !== undefined) { const v = Math.round(+clean[k]); if (v >= 0 && v <= 5) clean[k] = v; else delete clean[k]; }
  delete clean.tintLevel; // removed in v1.8
  for (const k of ['dayStart', 'dayEnd']) if (clean[k] !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(clean[k])) delete clean[k]; // the scheduler splits HH:MM
  if (clean.weekendDays !== undefined && !['auto', 'sat-sun', 'fri-sat'].includes(clean.weekendDays)) delete clean.weekendDays;
  if (clean.appearance !== undefined && !['system', 'light', 'dark'].includes(clean.appearance)) delete clean.appearance;
  if (clean.islandTheme !== undefined && !['mist', 'dusk', 'lagoon', 'bloom', 'dune', 'dot', 'kraft'].includes(clean.islandTheme)) delete clean.islandTheme;
  if (clean.material !== undefined && !['liquid', 'frosted'].includes(clean.material)) delete clean.material;
  for (const [k, list] of Object.entries(THEMES.OPTIONS)) if (clean[k] !== undefined && !list.includes(clean[k])) delete clean[k]; // paper knobs (owner 2026-10-18)
  if (THEMES.isPaper({ ...state.settings, ...clean })) clean.material = 'frosted'; // notebook = Frosted only, never glossy
  if (clean.glassLevel !== undefined) { const g = Math.round(+clean.glassLevel); if (g >= 0 && g <= 4) clean.glassLevel = g; else delete clean.glassLevel; }
  const wasOn = { work: noteOn('work'), personal: noteOn('personal') };
  state.settings = { ...state.settings, ...clean };
  // switching a note ON creates it when its file doesn't exist yet (the user's own click — owner's hands)
  for (const tag of ['work', 'personal']) {
    const p = state.settings[tag + 'Path'];
    if (!wasOn[tag] && noteOn(tag) && p && !fs.existsSync(p)) {
      try { createNote(p, tag === 'work'); LOG('SEEDED ' + p); }
      catch (e) { result.ok = false; result.errors[tag + 'Path'] = 'set.err.create'; }
    }
  }
  saveState();
  updateSwitchChanged();
  applyAppearance(); // Light/Dark may have changed
  applyCaptureHide();
  rebuildTrayMenu(); // the tray's "Hide from screen sharing" tick follows the setting
  if (clean.uiLang !== undefined && clean.uiLang !== state.settings.uiLang) {
    // language switch: tray re-labels (above), every live window re-applies its chrome, island re-renders via snapshot
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('lang-changed', uiLang());
  }
  sendSnap();
  return result;
}
// ---- settings export / import (owner 2026-10-10): one .json = every setting + the attachments (lib/backup.js) ----
// Import = the normal settings save (a note path missing on this PC is refused, the rest lands) + the attachments merged
// in by hidden id; ONE Undo puts both back (kind 'import'). Sandbox runs take the path from TODO_ISLAND_PICK.
ipcMain.handle('export-settings', async () => {
  let p = SANDBOX ? path.join(app.getPath('userData'), BACKUP.fileName()) : null;
  if (!p) {
    const { dialog } = require('electron');
    const res = await dialog.showSaveDialog(mainWin || undefined, { defaultPath: path.join(app.getPath('documents'), BACKUP.fileName()), filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    p = res.filePath;
  }
  try { fs.writeFileSync(p, JSON.stringify(BACKUP.makeBackup(state, curVersion()), null, 2)); } catch (e) { LOG('EXPORT-FAIL ' + e.message); return { ok: false }; }
  LOG('SETTINGS-EXPORT ' + p);
  return { ok: true, name: path.basename(p) };
});
ipcMain.handle('import-settings', async () => {
  let p = SANDBOX && process.env.TODO_ISLAND_PICK;
  if (!p) {
    const { dialog } = require('electron');
    const res = await dialog.showOpenDialog(mainWin || undefined, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    p = res.filePaths[0];
  }
  let b;
  try { b = BACKUP.readBackup(JSON.parse(fs.readFileSync(p, 'utf8')), DEFAULT_SETTINGS); } catch (e) { b = { error: 'not-ours' }; }
  if (b.error) return { ok: false, reason: b.error };
  const prev = { ...state.settings }, prevAtt = JSON.parse(JSON.stringify(state.attachments || {})), prevLinks = { ...(state.links || {}) }, prevIcons = { ...(state.icons || {}) };
  const result = saveSettings(b.settings);
  state.attachments = { ...(state.attachments || {}), ...b.attachments };
  state.links = { ...(state.links || {}), ...b.links };
  state.icons = { ...(state.icons || {}), ...b.icons };
  saveState(); sendSnap();
  const token = pushUndo({ kind: 'import', prev, prevAtt, prevLinks, prevIcons, label: null, expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token);
  LOG('SETTINGS-IMPORT ' + p + ' errors=' + Object.keys(result.errors).join(','));
  return { ok: true, errors: result.errors };
});
// ---- settings reset + setup re-run ----
// side effects shared by reset and its undo — everything EXCEPT file work. The reset itself writes
// state.json ONLY: no note file is ever created, deleted, or modified (owner's iron rule, 2026-09-27).
function applySettingsSideEffects(prev) {
  if (state.settings.shortcut !== prev.shortcut && !registerShortcut()) LOG('RESET-SHORTCUT-FAIL');
  if (state.settings.autoStart !== prev.autoStart) applyAutoStart(state.settings.autoStart);
  updateSwitchChanged();
  applyAppearance();
  applyCaptureHide();
  rebuildTrayMenu();
  if (uiLang() !== resolveLang(prev.uiLang, app.getLocale())) {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('lang-changed', uiLang());
  }
  sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
}
ipcMain.handle('reset-settings', () => {
  const prev = state.settings;
  state.settings = { ...DEFAULT_SETTINGS }; // paths revert to the default folder; the files on disk stay exactly where they were
  delete state.waRoute; delete state.waPwa; // the remembered WhatsApp route is found afresh on the next share
  saveState();
  applySettingsSideEffects(prev);
  const token = pushUndo({ kind: 'settings', prev, label: null, expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token);
  LOG('SETTINGS-RESET');
  return { ok: true };
});
// a theme tile in Settings → Look (owner 2026-10-18): one pick writes the whole look. Undoable like Reset —
// kind 'settings' puts every previous knob back through the same applySettingsSideEffects.
ipcMain.handle('apply-theme', (_e, id) => {
  const patch = THEMES.patchFor(id);
  if (!patch) return { ok: false };
  const prev = state.settings;
  state.settings = { ...state.settings, ...patch };
  saveState();
  applySettingsSideEffects(prev);
  const token = pushUndo({ kind: 'theme', prev, label: (THEMES.byId(id) || {}).en || id, expires: Date.now() + state.settings.undoSec * 1000 }); // "Theme changed: Dot Journal"; rolls back like 'settings'
  pushUndoToWindow(token);
  LOG('THEME ' + id);
  return { ok: true };
});
ipcMain.handle('open-onboarding', () => openOnboarding()); // Settings button = the tray's "Set up again…": merge-over, never a wipe
// The side-panel editor saves itself (owner 2026-09-28), so every save carries its panel `session`. The FIRST save of a
// session captures the task block as it was; each later save re-issues ONE undo bubble holding that same capture, so a
// single Undo rolls back everything changed since the panel opened (kind 'edit' in undo-action). A no-op save (the
// formatted block didn't change) writes nothing and shows nothing.
const editSessions = new Map(); // session → live undo token
function sessionWrite(f, file, t, session, before) { // after a REAL change: save + (re)issue the session's one undo bubble
  f.save();
  const prevTok = editSessions.get(session), prev = prevTok && undoLog.get(prevTok);
  if (prev) undoLog.delete(prevTok); // the old bubble's token dies; its capture (the task as the session found it) carries over
  const token = pushUndo({ kind: 'edit', file, cap: prev ? prev.cap : before, curTitle: t.title, label: t.title.replace(/\*\*/g, ''), expires: Date.now() + state.settings.undoSec * 1000 });
  editSessions.set(session, token);
  pushUndoToWindow(token);
  sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
}
// subtask changes (tick / add / delete / rename) with a session are undoable like edits; callers without a panel
// (the list's [ ], the island) pass a one-off session per click, so every subtask write gets its own Undo
function subtaskWrite(file, parentId, session, mutate) {
  const f = fileFor(file);
  const t = f.findById(parentId);
  if (!t) return { ok: false };
  const before = session ? f.captureBlock(parentId) : null, textBefore = f.text();
  mutate(f);
  if (f.text() === textBefore) return { ok: true, changed: false };
  if (session) sessionWrite(f, file, t, session, before);
  else { f.save(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed'); }
  return { ok: true, changed: true };
}
// "28 Sep 2pm" / "28 Sep" / "" → { due, time } for the note; 31 Feb clamps to 28/29 Feb; a bare time gets today's date
function dueFromText(text) {
  const r = parseDueText(text);
  if (r.due) {
    const mi = MONTHS.indexOf(r.due.m) + 1;
    r.due.d = Math.min(r.due.d, new Date(new Date().getFullYear(), mi, 0).getDate());
  } else if (r.time != null) { const n = new Date(); r.due = { d: n.getDate(), m: MONTHS[n.getMonth()] }; }
  return { due: r.due, time: r.due ? r.time : null };
}
ipcMain.handle('update-task', (_e, file, id, patch) => {
  const f = fileFor(file);
  const before = patch.session ? f.captureBlock(id) : null, textBefore = patch.session ? f.text() : null;
  let due = undefined, time = undefined;
  if (patch.dueText !== undefined) ({ due, time } = dueFromText(patch.dueText));
  const t = f.findById(id);
  const starToggled = t && patch.active !== undefined && !!patch.active !== !!t.active; // editor's ★ path counts as a star interaction
  f.update(id, { title: patch.title, priority: patch.priority, due, time, active: patch.active });
  if (t && state.timer && state.timer.file === file && state.timer.id === id) { state.timer.id = f.id(t); state.timer.title = t.title; saveState(); } // the timer follows an edited task
  if (patch.desc !== undefined) f.setNotes(id, patch.desc);
  if (patch.session && t) {
    const changed = f.text() !== textBefore; // captureBlock holds RAW lines (re-serialized only on save) — compare the real output
    if (!changed) return { id: f.id(t), changed: false };
    sessionWrite(f, file, t, patch.session, before);
    return { id: f.id(t), changed: true };
  }
  f.save();
  if (starToggled && t) {
    const token = pushUndo({ kind: 'toggle', file, id: f.id(t), prev: !patch.active, label: t.title.replace(/\*\*/g, ''), expires: Date.now() + state.settings.undoSec * 1000 });
    pushUndoToWindow(token);
  }
  sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return t ? { id: f.id(t) } : { id: null }; // id may change — editor adopts the new one
});
ipcMain.handle('compose-task', (_e, data) => composeTask(data || {})); // live "will write" preview — same serializer the note uses
ipcMain.handle('add-task', (_e, file, data) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const f = fileFor(file);
  const { due, time } = dueFromText(data.dueText);
  const t = f.addTask({ title: data.title, priority: data.priority || null, active: !!data.active, due, time });
  if (t) {
    const tid = f.id(t);
    if (data.desc && data.desc.length) f.setNotes(tid, data.desc);
    // the composer's block split (owner 2026-11-15, P3): every later block = one subtask of the new task, one save
    for (const s of data.subs || []) if (s && String(s.title || '').trim()) f.addSubtask(tid, s.title, null, s.notes || []);
  }
  f.save(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: !!t, id: t ? f.id(t) : null };
});
// extra (owner 2026-11-28, T1): the new-subtask field's tabs — { phase: true } makes it a phase in the SAME write (one Undo);
// { icon } lands in state.icons by its fresh hidden id, like icon-set (icons live outside the note, so outside Undo too)
ipcMain.handle('add-subtask', (_e, file, parentId, title, session, under, notes, extra) => { // under = a phase title → a step of it; notes = its description lines (N2)
  const name = subMeta(title).title, ph = !!(extra && extra.phase) && !under, icon = extra && ICONS.cleanName(extra.icon);
  const add = f => { f.addSubtask(parentId, title, under, notes); if (ph) f.setPhase(parentId, name, true); };
  let r;
  if (session) r = subtaskWrite(file, parentId, session, add);
  else { const f = fileFor(file); add(f); f.save(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed'); r = { ok: true, changed: true }; }
  if (icon && r && r.ok) {
    const f = fileFor(file), t = f.findById(parentId), sub = t && f.subtasksOf(t).filter(s => s.title === name).pop();
    if (sub && sub.uid) { state.icons = state.icons || {}; state.icons[sub.uid] = icon; saveState(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed'); }
  }
  return r;
});
ipcMain.handle('add-subtasks', (_e, file, parentId, items, session, under) => // several subtasks / steps from blank-line blocks (owner 2026-11-15, P2): ONE write, the session's one Undo
  subtaskWrite(file, parentId, session, f => { for (const s of items || []) if (s && String(s.title || '').trim()) f.addSubtask(parentId, s.title, under || null, s.notes || []); }));
ipcMain.handle('delete-task', (_e, id, file) => {
  const f = fileFor(file);
  const cap = f.deleteTask(id); // cap captured BEFORE the splice — exact rollback material
  if (!cap) return;
  const token = pushUndo({ kind: 'delete', file, cap, label: (cap.title || 'task').replace(/\*\*/g, ''), expires: Date.now() + state.settings.undoSec * 1000 });
  f.save(); sendSnap(); pushUndoToWindow(token);
  if (mainWin) mainWin.webContents.send('tasks-changed');
});
// move a subtask to another task (owner 2026-10-09: drag in the tasks window, "Move to…" in the Edit panel), also from
// one note to the other. One Undo puts both notes back exactly, only if neither changed since (the Clear-done rollback)
ipcMain.handle('move-subtasks', (_e, fromFile, fromId, subTitles, toFile, toId, toPhase) => {
  if (![fromFile, toFile].every(f => f === 'work' || f === 'personal')) return { ok: false };
  if (fromFile === toFile && fromId === toId && !toPhase) return { ok: true, changed: false };
  const src = fileFor(fromFile), dst = fromFile === toFile ? src : fileFor(toFile);
  const target = dst.findById(toId);
  if (!target) return { ok: false };
  const files = src === dst ? [src] : [src, dst];
  const before = files.map(f => fs.readFileSync(f.path, 'utf8'));
  const want = new Set([].concat(subTitles || []).map(String)), parent = src.findById(fromId);
  const subs = parent ? src.subtasksOf(parent) : [];
  const phaseTitles = new Set(subs.filter(s => s.phase).map(s => s.title));
  // the note's own order; into a phase (toPhase), a phase never goes — skip it BEFORE taking
  const titles = subs.map(x => x.title).filter(x => want.has(x) && !(toPhase && phaseTitles.has(x)));
  const taken = titles.map(x => src.takeSubtask(fromId, x)).filter(Boolean);
  if (!taken.length) return { ok: false };
  for (const t of taken) dst.putSubtask(toId, t, toPhase);
  files.forEach(f => f.save());
  const caps = files.map((f, i) => ({ path: f.path, before: before[i], after: fs.readFileSync(f.path, 'utf8') }));
  const token = pushUndo({ kind: 'move-sub', caps, label: `${taken.length === 1 ? titles[0] : taken.length + ' subtasks'} → ${target.title}`.replace(/\*\*/g, ''), expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true, changed: true };
});
ipcMain.handle('delete-subtask', (_e, file, parentId, title, session) => subtaskWrite(file, parentId, session, f => f.deleteSubtask(parentId, title)));
ipcMain.handle('uncomplete-task', (_e, id, file) => {
  const f = fileFor(file);
  f.uncomplete(id); f.save(); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
});
ipcMain.handle('move-task', (_e, file, id, dir) => {
  const f = fileFor(file);
  f.moveTask(id, dir); f.save(); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
});
ipcMain.handle('reorder-task', (_e, file, id, beforeId) => {
  const f = fileFor(file);
  const cap = f.captureBlock(id); // previous position + lines — rollback material for the reorder
  f.reorderTask(id, beforeId || null); f.save(); sendSnap();
  if (cap) {
    const token = pushUndo({ kind: 'reorder', file, cap, label: cap.title.replace(/\*\*/g, ''), expires: Date.now() + state.settings.undoSec * 1000 });
    pushUndoToWindow(token);
  }
  if (mainWin) mainWin.webContents.send('tasks-changed');
});
function writeNoteText(p, text) { // same atomic write NoteFile.save uses
  try { fs.writeFileSync(p + '.tmp', text); fs.renameSync(p + '.tmp', p); }
  catch (e) { fs.writeFileSync(p, text); }
}
// Clear all done tasks in both notes — undoable (whole-file capture, restored only if the note is unchanged since)
ipcMain.handle('clear-done-all', () => {
  const caps = []; let n = 0;
  for (const tag of ['work', 'personal']) {
    try {
      const f = fileFor(tag);
      const before = f.text();
      const c = f.clearDone();
      if (!c) continue;
      f.save(); n += c;
      caps.push({ path: f.path, before, after: fs.readFileSync(f.path, 'utf8') });
    } catch (e) { LOG('CLEAR-DONE-ERR ' + tag + ' ' + e.message); }
  }
  if (n) {
    const token = pushUndo({ kind: 'clear', caps, label: `${n} done task${n === 1 ? '' : 's'}`, expires: Date.now() + state.settings.undoSec * 1000 });
    pushUndoToWindow(token);
  }
  sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
  return n;
});
// Share → WhatsApp (owner 2026-09-29): the installed app first (whatsapp://send → its contact / group picker), else
// WhatsApp Web (wa.me). Only these two URL shapes are ever opened; the text is also on the clipboard (a very long
// message can be cut by the link, pasting always works).
// Share → WhatsApp opens WhatsApp DIRECTLY (owner 2026-10-01; lib/whatsapp.js): the remembered route (state.waRoute)
// first, else desktop app → WhatsApp Web installed as a Chrome/Edge app → the browser at web.whatsapp.com (never the
// wa.me landing page). The first route that launches is remembered — never 'web', so a later install gets found.
const { openNow, routeOrder, waUrl, pwaArgs, WEB: WA_WEB } = require('./lib/whatsapp.js');
// what is open right now (owner 2026-10-01, "go with titles"): the desktop app's process + the open windows' TITLES.
// desktopCapturer is asked for names only — a 0×0 thumbnail and no icons, so no pixels are ever captured.
async function waOpenNow() {
  if (process.platform !== 'win32') return null;
  const { desktopCapturer } = require('electron');
  const { execFile } = require('child_process');
  const [titles, running] = await Promise.all([
    desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false })
      .then(list => list.map(x => x.name), () => []),
    new Promise(res => execFile('tasklist', ['/fi', 'imagename eq whatsapp*', '/fo', 'csv', '/nh'], { windowsHide: true },
      (e, out) => res(!e && /"whatsapp[^"]*\.exe"/i.test(String(out || ''))))) // WhatsApp.exe (classic) · WhatsApp.Root.exe (Store)
  ]);
  return openNow(titles, running);
}
function waPwaLink() { // the browser app's Start Menu shortcut → { p, link } or null
  if (process.platform !== 'win32') return null;
  const read = p => { try { const link = shell.readShortcutLink(p); return pwaArgs(link, WA_WEB) && fs.existsSync(link.target) ? { p, link } : null; } catch { return null; } };
  const saved = state.waPwa && read(state.waPwa);
  if (saved) return saved;
  const found = [];
  const walk = (dir, depth) => {
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 2) walk(p, depth + 1); } else if (/whatsapp.*\.lnk$/i.test(e.name)) found.push(p);
    }
  };
  walk(path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'), 0);
  for (const p of found) { const r = read(p); if (r) return r; }
  return null;
}
const spawnOk = (file, args) => new Promise(res => {
  try { const c = spawn(file, args, { detached: true, stdio: 'ignore' }); c.once('spawn', () => { c.unref(); res(true); }); c.once('error', () => res(false)); }
  catch { res(false); }
});
async function openWhatsApp(text, dry) { // dry = only say which route and link it would use
  const open = await waOpenNow();
  for (const route of routeOrder(state.waRoute, open)) {
    const url = waUrl(route, text);
    let launch, pwa = null;
    // Windows answers an unknown protocol with a "find an app" prompt instead of an error — ask first who handles it
    if (route === 'app') { if (!app.getApplicationNameForProtocol('whatsapp://')) continue; launch = () => shell.openExternal(url).then(() => true, () => false); }
    else if (route === 'pwa') { pwa = waPwaLink(); if (!pwa) continue; launch = () => spawnOk(pwa.link.target, pwaArgs(pwa.link, url)); }
    else launch = () => shell.openExternal(url).then(() => true, () => false);
    // an open WhatsApp Web window only gets FOCUSED (Chrome drops the message) → the user pastes; the desktop app takes it
    const paste = open === 'web' && route !== 'app';
    if (dry) return { route, url, open, paste, shortcut: pwa && pwa.p };
    if (!(await launch())) { LOG('WHATSAPP-FAIL ' + route); continue; }
    const keep = route === 'web' ? {} : { waRoute: route, waPwa: pwa ? pwa.p : state.waPwa };
    if (state.waRoute !== keep.waRoute || state.waPwa !== keep.waPwa) {
      delete state.waRoute; delete state.waPwa; Object.assign(state, keep); saveState();
    }
    if (paste) { const L = uiLang(); notify(tt(L, 'wa.n.title'), tt(L, 'wa.n.body')); }
    return { ok: true, via: route, paste };
  }
  return { ok: false };
}
ipcMain.handle('open-whatsapp', async (_e, text) => {
  const body = String(text || '');
  await clipboard.writeText(body);
  if (SANDBOX || process.env.TODO_ISLAND_UNDO_TEST) { // tests never open apps — they only log the route it would take
    const plan = await openWhatsApp(body, true);
    LOG('WHATSAPP-SANDBOX chars=' + body.length + ' open=' + plan.open + ' route=' + plan.route + ' paste=' + plan.paste + (plan.shortcut ? ' shortcut=' + path.basename(plan.shortcut) : ''));
    return { ok: true, via: 'sandbox' };
  }
  return openWhatsApp(body);
});
// ---- focus timer (owner 2026-10-05, tasks #10 + #6): "work on this task for the next N minutes" ----
// App state only (state.json), never the note: it isn't a task attribute. ONE timer at a time (a new one replaces it).
// When it ends the island pops ONCE (showInactive: never steals focus), pinned, with a chime, and the task gets the gel
// highlight. Nothing else: no repeat, no auto-switch — the user switches tasks by hand. The night guard doesn't apply
// (the user set it). It survives a restart: boot re-arms it, and a timer that ended while the app was closed is dropped.
let timerT = null;
function armTimer() {
  clearTimeout(timerT); timerT = null;
  const t = state.timer;
  if (!t) return;
  const left = t.endsAt - Date.now();
  if (left <= -60000) { state.timer = null; saveState(); return; } // ended long ago (app was closed): stale, drop it quietly
  timerT = setTimeout(left > 2 ** 31 - 1 ? armTimer : timerEnded, Math.min(Math.max(0, left), 2 ** 31 - 1));
}
function timerEnded() {
  const t = state.timer;
  state.timer = null; saveState();
  if (!t) return;
  LOG(`TIMER-END ${t.title}`);
  showIsland();
  if (island) island.webContents.send('timer-ended', { id: t.id, file: t.file, title: t.title });
  if (mainWin) mainWin.webContents.send('tasks-changed');
}
ipcMain.handle('timer-start', (_e, file, id, title, minutes) => {
  const min = Number(minutes);
  if (!['work', 'personal'].includes(file) || !(min > 0 && min <= 12 * 60)) return { ok: false };
  // E2E: TODO_ISLAND_TIMER_SEC shortens every timer to that many seconds, so a run can watch one end
  const sec = process.env.TODO_ISLAND_TIMER_SEC || (process.env.TODO_ISLAND_UNDO_TEST ? 2 : 0);
  const ms = sec ? +sec * 1000 : min * 60000;
  state.timer = { file, id: String(id), title: String(title || ''), endsAt: Date.now() + ms, total: ms };
  saveState(); armTimer(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true, timer: state.timer };
});
ipcMain.handle('timer-stop', () => {
  state.timer = null; saveState(); armTimer(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true };
});
ipcMain.handle('copy-text', async (_e, text) => { await clipboard.writeText(String(text || '')); return true; }); // Electron 44 clipboard is async — await so the invoke resolves after the write
ipcMain.handle('open-note', (_e, file) => {
  shell.openPath(file === 'work' ? state.settings.workPath : state.settings.personalPath);
});
// open subtasks first, physically in the note (owner 2026-10-09, an exception to "writes only on the user's clicks"):
// every app start puts each task's open subtasks above its done ones. Only notes that need it are written; no undo bubble
// (nothing is on screen yet). A missing / unreadable note is skipped (the snapshot shows its honest error).
// Hidden ids (owner 2026-10-10, same exception): every task and subtask line without one gets one here, unique across
// both notes (lib/parse.js ensureIds: the id is appended in the line's hidden comment, nothing else changes). Then the
// old "<note>|<title>" attachment keys move onto those ids, once.
function sortNoteSubtasks() {
  const seen = new Set();
  for (const tag of ['work', 'personal']) {
    if (!noteOn(tag)) continue;
    try {
      const f = fileFor(tag), sorted = f.sortSubtasks(), ided = f.ensureIds(seen);
      if (sorted || ided) { f.save(); LOG(`NOTE-TIDY ${tag} sorted=${sorted} ids=${ided}`); }
    } catch (e) { LOG('NOTE-TIDY-SKIP ' + tag + ' ' + e.message); }
  }
  pruneTaskLinks();
  pruneTaskIcons();
  pruneImages(15e3); // pasted images no note names any more (deleted tasks / subtasks, a quit app) — E2, owner 2026-11-12
  if (state.attachments && ATT.migrateKeys(state.attachments, (tag, title) => {
    try { const t = noteOn(tag) && fileFor(tag).topTasks().find(x => x.title === title); return (t && t.uid) || null; } catch (e) { return null; }
  })) saveState();
}
// links whose task is gone, done, or already lives in its target note are dropped (a note that can't be read keeps its links)
function pruneTaskLinks() {
  if (!state.links || !Object.keys(state.links).length) return;
  const open = {};
  for (const tag of LINKS.NOTES) { try { open[tag] = noteOn(tag) ? new Set(fileFor(tag).topTasks().filter(t => !t.checked).map(t => t.uid).filter(Boolean)) : null; } catch (e) { open[tag] = null; } }
  const next = LINKS.pruneLinks(state.links, open);
  if (Object.keys(next).length !== Object.keys(state.links).length) { LOG('LINKS-PRUNED ' + (Object.keys(state.links).length - Object.keys(next).length)); state.links = next; saveState(); }
}
// icons whose task/subtask is gone from every readable note are dropped (an unreadable or switched-off note keeps
// its icons — they may still be there, like links). known = every uid in the notes, open AND done, tasks AND subtasks.
function pruneTaskIcons() {
  if (!state.icons || !Object.keys(state.icons).length) return;
  let known = new Set(), blind = false;
  for (const tag of ['work', 'personal']) {
    try {
      if (!noteOn(tag)) { blind = true; continue; }
      const f = fileFor(tag);
      for (const t of f.topTasks()) { if (t.uid) known.add(t.uid); for (const s of f.subtasksOf(t)) if (s.uid) known.add(s.uid); }
    } catch (e) { blind = true; }
  }
  const next = ICONS.pruneIcons(state.icons, blind ? null : known);
  if (Object.keys(next).length !== Object.keys(state.icons).length) { LOG('ICONS-PRUNED ' + (Object.keys(state.icons).length - Object.keys(next).length)); state.icons = next; saveState(); }
}
// a task's hidden id, given one now if it has none yet (a task added by hand since startup); null = no such task
function uidOf(file, id) {
  const f = fileFor(file), t = f.findById(id);
  if (!t) return null;
  if (!t.uid) { f.ensureIds(otherUids(file)); f.save(); }
  return t.uid;
}
// Link / unlink (owner 2026-10-10): "also show this task in the other note" — state.json only, one Undo (kind link/unlink)
ipcMain.handle('link-task', (_e, file, id, on) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const uid = uidOf(file, id), t = uid && fileFor(file).findById(id);
  if (!uid) return { ok: false };
  state.links = state.links || {};
  const prev = state.links[uid] || null, next = on ? LINKS.otherNote(file) : null;
  if (prev === next) return { ok: true, changed: false };
  if (next) state.links[uid] = next; else delete state.links[uid];
  saveState(); sendSnap();
  const token = pushUndo({ kind: next ? 'link' : 'unlink', uid, prev, label: t.title.replace(/\*\*/g, ''), expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token);
  if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true, changed: true };
});
// Move a whole task to the other note (owner 2026-10-10): its block moves file to file (lib/parse.js takeTask/putTask),
// ids + stamps travel, so attachments follow. Undo = the both-files rollback of a subtask move (kind move-sub); a link
// that would now point at the task's own note is dropped and comes back with the Undo.
ipcMain.handle('move-task-note', (_e, file, id) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const to = LINKS.otherNote(file);
  if (!noteOn(to)) return { ok: false };
  const src = fileFor(file), dst = fileFor(to), t = src.findById(id);
  if (!t || t.checked) return { ok: false };
  const uid = uidOf(file, id), title = t.title;
  const before = [src, dst].map(f => fs.readFileSync(f.path, 'utf8'));
  if (!dst.putTask(src.takeTask(id))) return { ok: false };
  src.save(); dst.save();
  const caps = [src, dst].map((f, i) => ({ path: f.path, before: before[i], after: fs.readFileSync(f.path, 'utf8') }));
  const link = uid && state.links && state.links[uid] === to ? { uid, target: to } : null;
  if (link) { delete state.links[uid]; saveState(); }
  const token = pushUndo({ kind: 'move-sub', caps, link, label: `${title.replace(/\*\*/g, '')} → ${to === 'work' ? 'Work' : 'Personal'}`, expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
  const moved = dst.topTasks().find(x => uid ? x.uid === uid : x.title === title);
  return { ok: true, file: to, id: moved ? dst.id(moved) : null };
});
// Drag a task INTO another task of the same note (owner 2026-10-29): the dragged task becomes a first-level subtask of
// the target (lib/parse.js taskToSubtask — its subtasks follow flattened, due / time / Now drop). App state moves with
// it: attachments onto the target's uid (30 cap), a running timer onto the target, its link to the other note is
// dropped; the icon stays (the uid did not change). ONE Undo (kind move-sub): the whole-file rollback + prevState puts
// the app state back, but only if the note was not touched since.
ipcMain.handle('task-into', (_e, file, id, targetId) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const f = fileFor(file);
  const t = f.findById(id), target = f.findById(targetId);
  if (!t || !target) return { ok: false };
  const before = fs.readFileSync(f.path, 'utf8');
  const uid = t.uid;
  const prevState = { attachments: JSON.parse(JSON.stringify(state.attachments || {})), links: { ...(state.links || {}) }, timer: state.timer ? { ...state.timer } : null };
  if (!f.taskToSubtask(id, targetId)) return { ok: false };
  f.save();
  const nt = f.findById(targetId); // the target after the change — its id is read fresh
  if (uid && nt && nt.uid && state.attachments && state.attachments[ATT.key(uid)]) {
    const A = state.attachments, from = A[ATT.key(uid)];
    A[ATT.key(nt.uid)] = [...(A[ATT.key(nt.uid)] || []), ...from].slice(0, 30); // append, the 30 cap used everywhere
    delete A[ATT.key(uid)];
  }
  if (state.timer && state.timer.file === file && state.timer.id === id && nt) { state.timer.id = f.id(nt); state.timer.title = nt.title; }
  if (uid && state.links && state.links[uid]) delete state.links[uid];
  saveState();
  const caps = [{ path: f.path, before, after: fs.readFileSync(f.path, 'utf8') }];
  const token = pushUndo({ kind: 'move-sub', caps, prevState, label: `${t.title.replace(/\*\*/g, '')} → ${target.title.replace(/\*\*/g, '')}`, expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
  return nt ? { ok: true, id: f.id(nt) } : { ok: true };
});
// promote a subtask to its own task (owner 2026-12-16, picks A + A; NoteFile.promoteSubtask): the task lands right
// under its parent with from:<parent uid>, the parent keeps a to: pointer that ticks with it. The hidden id travels, so
// the icon follows; the pointer gets the same icon. ONE Undo (the whole-file rollback, kind move-sub + prevState).
ipcMain.handle('subtask-promote', (_e, file, parentId, subTitle) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const f = fileFor(file);
  const before = fs.readFileSync(f.path, 'utf8');
  const prevState = { attachments: JSON.parse(JSON.stringify(state.attachments || {})), links: { ...(state.links || {}) }, timer: state.timer ? { ...state.timer } : null, icons: { ...(state.icons || {}) } };
  const r = f.promoteSubtask(parentId, subTitle);
  if (!r) return { ok: false };
  f.save();
  const icon = (state.icons || {})[r.task.uid];
  if (icon && r.pointer.uid) { state.icons[r.pointer.uid] = icon; saveState(); }
  const caps = [{ path: f.path, before, after: fs.readFileSync(f.path, 'utf8') }];
  const token = pushUndo({ kind: 'move-sub', caps, prevState, label: `${r.task.title.replace(/\*\*/g, '')} → Task`, expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true, id: f.id(r.task), file };
});
// × on "↳ from: parent": the link goes both ways in every readable note (the task forgets it, its pointers turn plain)
ipcMain.handle('task-unlink', (_e, uid) => {
  if (!uid || typeof uid !== 'string') return { ok: false };
  const caps = [];
  for (const tag of ['work', 'personal']) {
    if (!noteOn(tag)) continue;
    let f; try { f = fileFor(tag); } catch { continue; }
    const before = fs.readFileSync(f.path, 'utf8');
    if (!f.unlink(uid)) continue;
    f.save(); caps.push({ path: f.path, before, after: fs.readFileSync(f.path, 'utf8') });
  }
  if (!caps.length) return { ok: false };
  const token = pushUndo({ kind: 'move-sub', caps, label: 'Unlink', expires: Date.now() + state.settings.undoSec * 1000 });
  pushUndoToWindow(token); sendSnap();
  if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true };
});
// the ids in use in the OTHER note (a note's own ids must not count as duplicates when it is ensureIds'd alone)
const otherUids = mine => { const s = new Set(); for (const tag of ['work', 'personal']) { if (tag === mine) continue; try { if (noteOn(tag)) for (const e of fileFor(tag).doc) if (e.type === 'task' && e.task.uid) s.add(e.task.uid); } catch (e) {} } return s; };
// ---- task attachments (owner 2026-10-09): pointers kept in state.attachments[<task hidden id>], never in the note.
// The editor sets them (att-set); the island + tasks window only open one by its index (att-open): main looks it up and
// runs lib/attach.js plan(), so no renderer ever hands main a path or a command to run.
ipcMain.handle('att-sessions', (_e, tool) => recentSessions(tool, require('os').homedir()));
ipcMain.handle('att-pick', async (_e, kind) => { // the native picker: 'file' | 'folder'
  const { dialog } = require('electron');
  const res = await dialog.showOpenDialog(mainWin || undefined, { properties: [kind === 'folder' ? 'openDirectory' : 'openFile'] });
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
});
ipcMain.handle('att-set', (_e, file, id, list) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const f = fileFor(file), t = f.findById(id);
  if (!t) return { ok: false };
  const clean = (Array.isArray(list) ? list : []).map(a => { // a dropped / picked path: file or folder is what the disk says
    if (a && (a.type === 'file' || a.type === 'folder') && a.path) { try { a = { ...a, type: fs.statSync(a.path).isDirectory() ? 'folder' : 'file' }; } catch (e) { return null; } }
    return ATT.clean(a);
  }).filter(Boolean).slice(0, 30);
  state.attachments = state.attachments || {};
  if (!t.uid) { f.ensureIds(otherUids(file)); f.save(); } // a task added by hand since startup gets its id now
  if (clean.length) state.attachments[ATT.key(t.uid)] = clean; else delete state.attachments[ATT.key(t.uid)];
  saveState(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true, att: clean };
});
// ---- per-task / per-subtask icons (owner 2026-10-15): state.icons[<hidden id>] = icon name — never the note.
// The editor's picker sets them (icon-set); subTitle = the subtask's title, or anything else = the top task.
ipcMain.handle('icon-set', (_e, file, id, subTitle, name) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  name = ICONS.cleanName(name); // null = remove the icon
  const f = fileFor(file), t = f.findById(id);
  if (!t) return { ok: false };
  const target = typeof subTitle === 'string' ? f.subtasksOf(t).find(s => s.title === subTitle) : t;
  if (!target) return { ok: false };
  if (!target.uid) { f.ensureIds(otherUids(file)); f.save(); } // a hand-typed line since startup gets its id now
  state.icons = state.icons || {};
  if (name) state.icons[target.uid] = name; else delete state.icons[target.uid];
  saveState(); sendSnap(); if (mainWin) mainWin.webContents.send('tasks-changed');
  return { ok: true, icon: name };
});
let codexAppId = null; // the ChatGPT / Codex desktop app has no link scheme: start it by its Windows app id
function startCodexApp() {
  const go = idv => { if (idv) require('child_process').spawn('explorer.exe', ['shell:AppsFolder\\' + idv], { detached: true, stdio: 'ignore' }).unref(); };
  if (codexAppId) return go(codexAppId);
  require('child_process').execFile('powershell.exe', ['-NoProfile', '-Command', "(Get-StartApps | Where-Object { $_.AppID -like 'OpenAI.Codex*' } | Select-Object -First 1).AppID"],
    { windowsHide: true, timeout: 15000 }, (err, out) => { codexAppId = String(out || '').trim() || null; go(codexAppId); });
}
ipcMain.handle('att-open', async (_e, file, id, index) => {
  if (file !== 'work' && file !== 'personal') return { ok: false };
  const t = fileFor(file).findById(id);
  const a = t && ((state.attachments || {})[ATT.key(t.uid)] || [])[index];
  const p = a && ATT.plan(ATT.clean(a) || {});
  if (!p) return { ok: false };
  // a Claude Desktop attachment copies the session's CURRENT name (owner 2026-10-29): renames since attaching win, and
  // the stored name follows. Before the sandbox return, so the E2E log shows the fresh name too.
  if (a.type === 'session' && a.tool === 'claude' && a.mode === 'desktop') {
    const nm = claudeTitle(require('os').homedir(), a.id);
    if (nm) {
      if (nm !== a.name) { a.name = nm; saveState(); }
      p.copy = nm;
    }
  }
  if (SANDBOX) { LOG('ATT-OPEN-SANDBOX ' + JSON.stringify(p)); return { ok: true, copied: p.copy || null }; } // E2E never opens anything
  try {
    if (p.open) { const err = await shell.openPath(p.open); if (err) return { ok: false, reason: 'missing' }; }
    else if (p.external) await shell.openExternal(p.external);
    else if (p.cmd) require('child_process').spawn('cmd.exe', [p.cmd], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else if (p.app) {
      await clipboard.writeText(p.copy || '');
      if (p.app === 'codex') startCodexApp(); else await shell.openExternal(p.app + '://');
      return { ok: true, copied: p.copy };
    }
  } catch (err) { LOG('ATT-OPEN-FAIL ' + err.message); return { ok: false }; }
  return { ok: true };
});
// ---- image attachments (owner 2026-11-12, E2a): a pasted screenshot = a FILE in <userData>/images plus ONE Markdown
// link line under its subtask (or task) — "[🖼 img-…](file:///…/img-….png)". The app reads only the NAME from that line
// and finds the file in ITS folder, never the path in the note. img-save writes the file (no note); img-attach /
// img-remove rewrite the line through subtaskWrite (the session Undo); the FILE is never deleted, so an Undo that brings
// the line back finds its image still there.
// the clipboard's picture as a NativeImage (empty when none). Electron 44's clipboard is the W3C shape — there is no
// readImage(): read() the items and take the first PNG (else JPEG) blob (owner 2026-11-22: the old call threw here)
async function clipImage() {
  const items = await clipboard.read();
  const it = items.find(i => i.types.includes('image/png')) || items.find(i => i.types.includes('image/jpeg'));
  if (!it) return nativeImage.createEmpty();
  const blob = await it.getType(it.types.includes('image/png') ? 'image/png' : 'image/jpeg');
  return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
}
ipcMain.handle('img-save', async (_e, bytes) => {
  try {
    const img = bytes ? nativeImage.createFromBuffer(Buffer.from(bytes)) : await clipImage();
    if (img.isEmpty()) return { ok: false, reason: 'empty' };
    const png = img.toPNG();
    if ((bytes ? bytes.byteLength : png.length) > 25 * 1024 * 1024) return { ok: false, reason: 'big' };
    fs.mkdirSync(IMG_DIR, { recursive: true });
    const name = IMG.newName(n => fs.existsSync(path.join(IMG_DIR, n + '.png')));
    fs.writeFileSync(path.join(IMG_DIR, name + '.png'), png);
    heldImgs.add(name); // pending until a note names it (pruneImages never takes a held one)
    LOG('IMG-SAVE ' + name);
    return { ok: true, name, line: IMG.imageLine(name, IMG_DIR) };
  } catch (err) { LOG('IMG-SAVE-FAIL ' + err.message); return { ok: false, reason: 'error' }; }
});
ipcMain.handle('img-attach', (_e, file, parentId, subTitle, name, session) => {
  if (!IMG.NAME_RE.test(name || '')) return { ok: false };
  heldImgs.delete(name); // it is in the note now
  return subtaskWrite(file, parentId, session, f => f.addImageLine(parentId, subTitle || null, IMG.imageLine(name, IMG_DIR)));
});
ipcMain.handle('img-remove', (_e, file, parentId, subTitle, name, session) => {
  if (!IMG.NAME_RE.test(name || '')) return { ok: false };
  const r = subtaskWrite(file, parentId, session, f => f.removeImageLine(parentId, subTitle || null, name));
  if (r && r.changed) pruneImages((state.settings.undoSec + 1) * 1000); // the FILE goes too, once no Undo can bring the line back
  return r;
});
// a pending image's × (pasted into a field, never written to the note): its file goes now — unless a note names it
ipcMain.handle('img-discard', (_e, name) => {
  if (!IMG.NAME_RE.test(name || '')) return { ok: false };
  heldImgs.delete(name);
  const named = imgsInNotes();
  if (!named || named.has(name)) return { ok: true, kept: true };
  try { fs.unlinkSync(path.join(IMG_DIR, name + '.png')); LOG('IMG-DISCARD ' + name); } catch (e) {}
  return { ok: true };
});
// Deleting a pasted image deletes its FILE (owner 2026-11-12) — but never while an Undo could still bring its line back
// (any undo entry still counting, + IMG_UNDO_GRACE for a bubble paused by a hover), and only files NO note line names.
// ⚠️ A bubble hovered for longer than the grace and THEN undone brings the line back without its file ("missing"). Pending
// images (`heldImgs`: saved by img-save, not yet in a note) are skipped until they land or their × discards them.
// Runs after a remove and at startup (orphans of deleted tasks / subtasks, a quit app). Never when a note can't be read.
const heldImgs = new Set();
const IMG_UNDO_GRACE = 30e3;
function imgsInNotes() { // every img-<id> the enabled notes mention, or null when one of them can't be read
  const named = new Set();
  for (const [tag, p] of [['work', state.settings.workPath], ['personal', state.settings.personalPath]]) {
    if (!p || (!noteOn(tag) && !fs.existsSync(p))) continue;
    let txt; try { txt = fs.readFileSync(p, 'utf8'); } catch (e) { LOG('IMG-PRUNE-SKIP ' + tag + ' ' + e.message); return null; }
    for (const m of txt.match(/img-[0-9a-z]{6}/g) || []) named.add(m);
  }
  return named;
}
let imgPruneT = null;
function pruneImages(delay = 0) {
  clearTimeout(imgPruneT);
  imgPruneT = setTimeout(() => {
    imgPruneT = null;
    const now = Date.now();
    if ([...undoLog.values()].some(v => v.expires + IMG_UNDO_GRACE > now)) { pruneImages(10e3); return; } // an Undo may still need a file
    let files; try { files = fs.readdirSync(IMG_DIR).filter(f => /^img-[0-9a-z]{6}\.png$/.test(f)); } catch (e) { return; }
    const named = files.length ? imgsInNotes() : null;
    if (!named) return;
    for (const f of files) {
      const n = f.slice(0, -4);
      if (named.has(n)) { heldImgs.delete(n); continue; } // landed through add-subtask: no longer pending
      if (heldImgs.has(n)) continue;
      try { fs.unlinkSync(path.join(IMG_DIR, f)); LOG('IMG-PRUNE ' + n); } catch (e) {}
    }
  }, delay);
}
ipcMain.handle('img-open', async (_e, name) => {
  if (!IMG.NAME_RE.test(name || '')) return { ok: false };
  const p = path.join(IMG_DIR, name + '.png');
  if (!fs.existsSync(p)) return { ok: false, reason: 'missing' };
  if (SANDBOX) { LOG('IMG-OPEN-SANDBOX ' + name); return { ok: true }; } // E2E never opens anything
  const err = await shell.openPath(p);
  return err ? { ok: false, reason: 'error' } : { ok: true };
});
// the editor's "Export" beside Attachments (owner 2026-11-22): every image of the task → a folder the owner picks, each
// file named "NN <its subtask / Task>.png" (the img-xxxxxx name means nothing outside the app); then the folder opens
ipcMain.handle('img-export', async (_e, names, labels) => {
  const list = [].concat(names || []).map(String);
  const good = list.map((n, i) => ({ n, label: String((labels || [])[i] || n) })).filter(x => IMG.NAME_RE.test(x.n) && fs.existsSync(path.join(IMG_DIR, x.n + '.png')));
  if (!good.length) return { ok: false, reason: 'missing' };
  const { dialog } = require('electron');
  const res = await dialog.showOpenDialog(mainWin || undefined, { title: 'Export images to a folder', properties: ['openDirectory', 'createDirectory'] });
  if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, reason: 'cancel' };
  const dir = res.filePaths[0], pad = String(good.length).length;
  const safe = s => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'image';
  let n = 0;
  good.forEach((x, i) => {
    let file = path.join(dir, `${String(i + 1).padStart(pad, '0')} ${safe(x.label)}.png`);
    for (let k = 2; fs.existsSync(file); k++) file = path.join(dir, `${String(i + 1).padStart(pad, '0')} ${safe(x.label)} (${k}).png`); // never overwrite
    try { fs.copyFileSync(path.join(IMG_DIR, x.n + '.png'), file); n++; } catch (err) { LOG('IMG-EXPORT-FAIL ' + x.n + ' ' + err.message); }
  });
  if (n && !SANDBOX) shell.openPath(dir);
  return n ? { ok: true, n, dir } : { ok: false, reason: 'fail' };
});
// Q6b (owner 2026-11-21): the picked images go to the clipboard for a paste into the chat — ONE as the picture itself,
// SEVERAL as files (like Ctrl+C on files in Explorer). Only names the app itself coined.
// ⚠️ Electron 44 rebuilt the clipboard on the W3C API: no writeImage / writeBuffer — clipboard.write([ClipboardItem]).
// 'text/uri-list' (file:// URIs, CRLF-separated) maps to the OS file list (CF_HDROP on Windows), so no shell is needed.
ipcMain.handle('img-copy', async (_e, names) => {
  const good = [...new Set([].concat(names || []).map(String))].filter(n => IMG.NAME_RE.test(n) && fs.existsSync(path.join(IMG_DIR, n + '.png')));
  if (!good.length) return { ok: false, reason: 'missing' };
  const { ClipboardItem } = require('electron');
  const paths = good.map(n => path.join(IMG_DIR, n + '.png'));
  try {
    const item = good.length === 1
      ? { 'image/png': new Blob([fs.readFileSync(paths[0])], { type: 'image/png' }) }
      : { 'text/uri-list': paths.map(p => require('url').pathToFileURL(p).href).join('\r\n') };
    await clipboard.write([new ClipboardItem(item)]);
    return { ok: true, n: good.length };
  } catch (err) { LOG('IMG-COPY-FAIL ' + err.message); return { ok: false, reason: 'fail' }; }
});
// tasks-window folds (owner 2026-10-09): every row starts folded at app start; the rows you open stay open while the app
// runs. Kept here because the tasks window is destroyed on close. Memory only: a restart folds everything again.
const openRows = new Set();
ipcMain.handle('fold-get', () => [...openRows]);
ipcMain.handle('fold-set', (_e, keys, open) => { for (const k of [].concat(keys)) open ? openRows.add(String(k)) : openRows.delete(String(k)); });

// Windows toasts need the installed shortcut's app id (electron-builder appId); a dev run has no shortcut, so skip it there
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId(AUMID);
if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => { openWindow(); });
  app.whenReady().then(() => {
    LOG('APP-START');
    if (DIAG) { // private build: the events that can leave a window unpainted (owner bug 2026-12-09)
      const { powerMonitor } = require('electron');
      powerMonitor.on('suspend', () => DLOG('suspend'));
      powerMonitor.on('resume', () => DLOG('resume'));
      powerMonitor.on('unlock-screen', () => DLOG('unlock'));
      app.on('child-process-gone', (_e, d) => DLOG(`child-gone ${d.type} ${d.reason}`));
      screen.on('display-metrics-changed', () => DLOG('display-changed'));
    }
    if (startupUpdate()) return; // a downloaded update installs itself once at startup (the wizard takes over)
    // self-heal: a default-folder note that went missing is re-created (enabled notes only; onboarding creates the rest)
    if (state.onboarded) {
      for (const tag of ['work', 'personal']) {
        const p = state.settings[tag + 'Path'];
        if (noteOn(tag) && p && p.startsWith(DEFAULT_DIR) && !fs.existsSync(p)) {
          try { createNote(p, tag === 'work'); LOG('SEEDED ' + p); } catch (e) { LOG('SEED-ERR ' + e.message); }
        }
      }
    }
    createIsland();
    createTray();
    startTouchpad();
    armTimer(); // a focus timer from before a restart keeps running
    registerShortcut();
    setTimeout(checkForUpdate, 8000); setInterval(checkForUpdate, 24 * 3600e3); // after boot settles; a tray app runs for days
    if (state.onboarded) applyAutoStart(state.settings.autoStart); // self-heal every start: ONE entry under AUMID, leftovers removed
    if (state.onboarded) sortNoteSubtasks();
    LOG('TRAY-READY');
    // one shakedown pop at launch — manual launches only; a system (--hidden) boot stays quiet
    const quietBoot = process.argv.includes('--hidden');
    if (!state.onboarded) openOnboarding(); // fresh install: first-run setup instead of the launch pop
    // every note gone → setup again (manual launches only: at login a synced folder may simply not be mounted yet)
    else if (!quietBoot && needsRepair()) { LOG('ONBOARD-REPAIR ' + missingNotes().join(',')); openOnboarding({ repair: true }); }
    else if (!quietBoot) setTimeout(showIsland, 1500);
    if (process.env.TODO_ISLAND_UNDO_TEST) {
      setTimeout(async () => {
        try {
          openWindow();
          await new Promise(r => setTimeout(r, 1800));
          const step = (name, js) => mainWin.webContents.executeJavaScript(js)
            .then(r => LOG(`UTEST ${name}: ${r}`)).catch(e => LOG(`UTEST ${name} ERR: ${e.message.slice(0, 120)}`));
          const undoClick = `const b=document.querySelector('#undo-toast [data-undo]'); if(!b) return 'no-toast'; b.click();`;
          await step('force-work-tab', `(async()=>{ document.getElementById('tab-work').click(); await new Promise(r=>setTimeout(r,400)); return document.querySelectorAll('.wrow').length + ' rows'; })()`);
          await step('complete+undo', `(async()=>{ const c=document.querySelector('.wrow .chk'); if(!c) return 'no-chk'; c.click(); await new Promise(r=>setTimeout(r,800)); ${undoClick} await new Promise(r=>setTimeout(r,800)); return 'ok'; })()`);
          // tasks window rest (owner 2026-09-28): 200 ms, then Edit + Delete tabs; nothing on a quicker pass
          await step('rest-edit-tab', `(async()=>{ const r=document.querySelector('#task-list .wrow:not(.done)'); if(!r) return 'no-row'; r.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); await new Promise(z=>setTimeout(z,80)); const early=!!document.querySelector('.etab.on')||r.classList.contains('dwelt'); await new Promise(z=>setTimeout(z,750)); const t=!!document.querySelector('.etab.on:not(.etab-del)'), d=!!document.querySelector('.etab-del.on'); r.dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.body})); await new Promise(z=>setTimeout(z,150)); const gone=!document.querySelector('.etab.on'); return (early?'SHOWN-TOO-EARLY ':'quiet-pass ')+(t?'tab-after-rest ':'NO-TAB ')+(d?'del-tab ':'NO-DEL-TAB ')+(gone?'leave-hides':'TAB-STUCK'); })()`);
          await step('delete+undo', `(async()=>{ const r=document.querySelector('#task-list .wrow:not(.done)'); if(!r) return 'no-row'; r.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); await new Promise(z=>setTimeout(z,750)); const d=document.querySelector('.etab-del.on'); if(!d) return 'no-del-tab'; const n0=document.querySelectorAll('#task-list .wrow').length; d.click(); await new Promise(z=>setTimeout(z,800)); const n1=document.querySelectorAll('#task-list .wrow').length; ${undoClick} await new Promise(z=>setTimeout(z,800)); return 'rows '+n0+'→'+n1+'→'+document.querySelectorAll('#task-list .wrow').length; })()`);
          // row click folds/unfolds its details; the subtask text opens the editor, its [ ] ticks (owner 2026-09-28)
          await step('row-click-toggles', `(async()=>{ const r=document.querySelector('#task-list .wrow.has-detail'); if(!r) return 'no-detail-row'; const id=r.dataset.id, o0=r.classList.contains('open'); r.querySelector('.tt').click(); await new Promise(z=>setTimeout(z,300)); const r1=[...document.querySelectorAll('#task-list .wrow')].find(x=>x.dataset.id===id); const o1=r1.classList.contains('open'); r1.querySelector('.tt').click(); await new Promise(z=>setTimeout(z,300)); const o2=[...document.querySelectorAll('#task-list .wrow')].find(x=>x.dataset.id===id).classList.contains('open'); return 'open '+o0+'→'+o1+'→'+o2+(document.querySelector('.wexp')?' OLD-EXPAND-BTN':''); })()`);
          // owner 2026-09-29: the ☆ tab stages Now and the row STAYS where it is (order frozen while open); the side panel's
          // frost takes the clicks meant for the list. Both undone/closed after.
          await step('star-tab-stays+frost', `(async()=>{ const rows=[...document.querySelectorAll('#task-list .wrow:not(.is-now)')]; const r=rows[rows.length-1]; if(!r) return 'no-row'; const id=r.dataset.id, i0=[...document.querySelectorAll('#task-list .wrow')].indexOf(r); r.scrollIntoView({block:'center'}); r.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); await new Promise(z=>setTimeout(z,750)); const st=document.querySelector('.etab-star.on'); if(!st) return 'no-star-tab'; st.click(); await new Promise(z=>setTimeout(z,900)); const all=[...document.querySelectorAll('#task-list .wrow')]; const r1=all.find(x=>x.dataset.id===id); const out='idx '+i0+'→'+all.indexOf(r1)+' now='+r1.classList.contains('is-now'); await window.api.toggleActive(id, r1.dataset.file); await new Promise(z=>setTimeout(z,600)); document.getElementById('btn-share').click(); await new Promise(z=>setTimeout(z,700)); const r2=[...document.querySelectorAll('#task-list .wrow')].find(x=>x.dataset.id===id)||r1; const b=r2.getBoundingClientRect(); const hit=document.elementFromPoint(b.left+20,b.top+b.height/2); const frost=hit&&hit.id; window.Panels.close(); await new Promise(z=>setTimeout(z,500)); return out+' hitUnderPanel='+frost; })()`);
          const panelKind = () => mainWin.webContents.executeJavaScript('window.Panels.kind'); // the side panel that's open (null = none)
          const closePanel = () => mainWin.webContents.executeJavaScript('window.Panels.close()');
          LOG('UTEST row-click-opened-editor: ' + ((await panelKind()) ? 'UNEXPECTED' : 'no (correct)'));
          await step('subtask-text-edits', `(async()=>{ if(!document.querySelector('#task-list .wsubrow')){ const h=document.querySelector('#task-list .wrow.has-detail .tt'); if(h){ h.click(); await new Promise(z=>setTimeout(z,300)); } } const s=document.querySelector('#task-list .wsubrow'); if(!s) return 'no-subtask'; const was=s.querySelector('.sb').textContent; s.querySelector('.st').click(); await new Promise(z=>setTimeout(z,900)); const again=[...document.querySelectorAll('#task-list .wsubrow')].find(x=>x.dataset.sub===s.dataset.sub); return 'bracket '+was+'→'+(again?again.querySelector('.sb').textContent:'gone'); })()`);
          LOG('UTEST subtask-text-edits(main): panel=' + (await panelKind()));
          await closePanel(); await new Promise(z => setTimeout(z, 500));
          await step('subtask-bracket-ticks', `(async()=>{ if(!document.querySelector('#task-list .wsubrow')){ const h=document.querySelector('#task-list .wrow.has-detail .tt'); if(h){ h.click(); await new Promise(z=>setTimeout(z,300)); } } const s=document.querySelector('#task-list .wsubrow'); if(!s) return 'no-subtask'; const was=s.querySelector('.sb').textContent; s.querySelector('.sb').click(); await new Promise(z=>setTimeout(z,900)); const again=[...document.querySelectorAll('#task-list .wsubrow')].find(x=>x.dataset.sub===s.dataset.sub); const now=again?again.querySelector('.sb').textContent:'gone'; if(again) again.querySelector('.sb').click(); await new Promise(z=>setTimeout(z,800)); const back=[...document.querySelectorAll('#task-list .wsubrow')].find(x=>x.dataset.sub===s.dataset.sub); return 'bracket '+was+'→'+now+'→'+(back?back.querySelector('.sb').textContent:'gone'); })()`);
          await step('open-note-btn', `(async()=>{ const b=document.getElementById('btn-open-note'); const onWork=!b.hidden; document.getElementById('tab-done').click(); await new Promise(z=>setTimeout(z,300)); const onDone=!b.hidden; document.getElementById('tab-work').click(); await new Promise(z=>setTimeout(z,300)); return 'work='+(onWork?'shown':'HIDDEN')+' done='+(onDone?'SHOWN':'hidden')+' title='+b.title; })()`);
          const iStep = (name, js) => island.webContents.executeJavaScript(js)
            .then(r => LOG(`UTEST ${name}: ${r}`)).catch(e => LOG(`UTEST ${name} ERR: ${e.message.slice(0, 120)}`));
          await iStep('island-click-stages+undo', `(async()=>{ const t=document.querySelector('#body .row .rtitle'); if(!t) return 'no-row'; t.dispatchEvent(new MouseEvent('click',{bubbles:true})); await new Promise(r=>setTimeout(r,900)); const bar=document.getElementById('undo-bar'); const b=bar.querySelector('[data-undo]'); if(!b||bar.hidden) return 'NO-WRITE'; const lbl=bar.querySelector('.undo-label').textContent; b.click(); await new Promise(r=>setTimeout(r,900)); return 'ok ['+lbl+']'; })()`); // row click = stage as Now (owner 2026-09-25)
          LOG('UTEST island-click-opened-editor: ' + ((await panelKind()) ? 'UNEXPECTED' : 'no (correct)'));
          // corner Edit tab (owner pick D): nothing on a quick pass; after resting hoverSec the tab lands, and its click hands off to the editor
          await iStep('island-edit-handoff', `(async()=>{ const r0=document.querySelector('#body .row'); if(!r0) return 'no-row'; const sec=(snap&&snap.settings.hoverSec)||1; r0.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); await new Promise(z=>setTimeout(z,250)); if(document.querySelector('.etab.on')) return 'SHOWN-TOO-EARLY'; await new Promise(z=>setTimeout(z,sec*1000+300)); const t=document.querySelector('.etab.on'); if(!t) return 'NO-TAB-AFTER-REST'; t.click(); await new Promise(z=>setTimeout(z,900)); return 'tab after rest, clicked'; })()`);
          LOG('UTEST edit-handoff(main): panel=' + (await panelKind()) + ' main=' + !!(mainWin && !mainWin.isDestroyed() && mainWin.isVisible()) + ' islandVisible=' + (island ? island.isVisible() : 'n/a') + ' windows=' + BrowserWindow.getAllWindows().length);
          await closePanel(); await new Promise(z => setTimeout(z, 500));
          { // toggle-cycle: the shortcut's exact sequence through the real functions
            showIsland({ focus: true });
            await new Promise(r => setTimeout(r, 500));
            const v1 = island && island.isVisible();
            island.setFocusable(false); island.webContents.send('retract-island');
            setTimeout(() => hideIsland(), 400); // the backstop, same as the shortcut handler arms
            await new Promise(r => setTimeout(r, 700));
            const v2 = island && island.isVisible();
            showIsland({ focus: true });
            await new Promise(r => setTimeout(r, 500));
            const v3 = island && island.isVisible();
            LOG(`UTEST toggle-cycle: show=${v1} dismissed=${!v2} reshow=${v3}`);
          }
          await iStep('island-share', `(async()=>{ const b=document.getElementById('btn-share'); if(!b) return 'no-btn'; b.click(); await new Promise(r=>setTimeout(r,800)); return 'clicked'; })()`);
          LOG('UTEST island-share(main): panel=' + (await panelKind()) + ' islandVisible=' + (island ? island.isVisible() : 'n/a'));
          await closePanel(); await new Promise(z => setTimeout(z, 500));
          await iStep('island-check+undo', `(async()=>{ const r=document.querySelector('#body .row'); if(!r) return 'no-row'; if(r.querySelector('[data-chk]')) return 'row-still-has-chk'; r.focus(); r.dispatchEvent(new KeyboardEvent('keydown',{key:'x',bubbles:true})); await new Promise(r=>setTimeout(r,1200)); const b=document.querySelector('#undo-bar [data-undo]'); if(!b) return 'no-bar'; b.click(); await new Promise(r=>setTimeout(r,900)); return 'ok'; })()`);
          // more on scroll (owner 2026-09-28, round 2): 5 at first, a wheel-down loads up to 10 + a line to the tasks window; the undo bar never changes the island's height
          await iStep('island-scroll-more', `(async()=>{ const b=document.getElementById('body'); const n0=b.querySelectorAll('.row').length; const hint=b.classList.contains('has-more'); const pill=!!document.querySelector('.more-pill'); b.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true})); await new Promise(z=>setTimeout(z,300)); const n1=b.querySelectorAll('.row').length; const rest=document.querySelector('[data-open-tasks]'); return 'rows '+n0+'→'+n1+(n0<=5?' few':' TOO-MANY')+(n1<=10?' capped':' OVER-CAP')+' fade='+hint+(pill?' OLD-PILL':'')+(rest?' rest-line='+rest.textContent.trim():' no-rest-line'); })()`);
          await iStep('island-undo-height', `(async()=>{ const h0=document.getElementById('wrap').offsetHeight; const r=document.querySelector('#body .row'); if(!r) return 'no-row'; r.focus(); r.dispatchEvent(new KeyboardEvent('keydown',{key:'x',bubbles:true})); await new Promise(z=>setTimeout(z,1300)); const bar=document.getElementById('undo-bar'); const shown=!bar.hidden; const h1=document.getElementById('wrap').offsetHeight; const b=bar.querySelector('[data-undo]'); if(b) b.click(); await new Promise(z=>setTimeout(z,900)); return 'bar='+shown+' pos='+getComputedStyle(bar).position+' height '+h0+'→'+h1+' (the completed row folds away; the bar adds nothing)'; })()`);
          showIsland({ focus: false }); await new Promise(z => setTimeout(z, 600));
          await iStep('island-reshow-few', `(async()=>{ return 'rows='+document.querySelectorAll('#body .row').length; })()`);
          await step('reorder+undo', `(async()=>{ const rows=document.querySelectorAll('.wrow'); if(rows.length<2) return 'need-2-rows'; const a=rows[0].getBoundingClientRect(), b=rows[1].getBoundingClientRect(), o={bubbles:true,pointerId:1,button:0,pointerType:'mouse',clientX:a.left+60}; rows[0].dispatchEvent(new PointerEvent('pointerdown',{...o,clientY:a.top+a.height/2})); window.dispatchEvent(new PointerEvent('pointermove',{...o,clientY:b.top+3})); window.dispatchEvent(new PointerEvent('pointerup',{...o,clientY:b.top+3})); await new Promise(r=>setTimeout(r,800)); ${undoClick} await new Promise(r=>setTimeout(r,800)); return 'ok'; })()`);
          await step('glass-window', `(async()=>{ const h=getComputedStyle(document.querySelector('header')); const t=getComputedStyle(document.getElementById('undo-toast')); return 'glassOn='+document.documentElement.classList.contains('glass-on')+' headerBackdrop='+h.backdropFilter+' toastBackdrop='+t.backdropFilter+' ambient='+getComputedStyle(document.querySelector('.ambient')).display; })()`);
          LOG('UTEST glass-level(main): ' + state.settings.glassLevel);
          await iStep('island-glass', `(async()=>{ const p=document.getElementById('pill'); const cs=getComputedStyle(p); const outer=cs.boxShadow.split(/,(?![^(]*[)])/).filter(x=>x.trim()!=='none'&&!x.includes('inset')).length; return 'mode='+document.body.dataset.glass+' outerShadows='+outer+' liveFrame='+document.body.classList.contains('gl-ready')+' alpha='+p.style.getPropertyValue('--g-alpha'); })()`);
          const wait = ms => `await new Promise(r=>setTimeout(r,${ms}));`;
          const key = k => `document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}));`;
          await step('kbd-roving+priority', `(async()=>{ document.getElementById('tab-work').click(); ${wait(300)} const rows=[...document.querySelectorAll('#task-list .wrow')]; rows[0].focus(); ${key('ArrowDown')} const moved=document.activeElement===rows[1]; const stops=rows.filter(r=>r.tabIndex===0).length; ${key('3')} ${wait(700)} const b1=document.activeElement.querySelector('.wmeta .bang').textContent; ${key('0')} ${wait(700)} const b2=document.activeElement.querySelector('.wmeta .bang').textContent; return 'moved='+moved+' tabstops='+stops+' after3=['+b1+'] after0=['+b2+'] role='+document.querySelector('#task-list .fold').getAttribute('role'); })()`);
          { // clickable priority (owner 2026-10-01): window mark cycles, the row stays, Undo restores the note byte for byte
            const before = fs.readFileSync(state.settings.workPath, 'utf8');
            await step('prio-click+undo', `(async()=>{ const w=ms=>new Promise(r=>setTimeout(r,ms)); document.getElementById('tab-work').click(); await w(300); const rows=[...document.querySelectorAll('#task-list .wrow')]; const r=rows[Math.min(2,rows.length-1)]; if(!r) return 'no-row'; const title=r.querySelector('.tt').textContent, i0=rows.indexOf(r); const bang=r.querySelector('.wmeta .bang'); const p0=bang.dataset.prio; bang.click(); await w(900); const r1=document.querySelectorAll('#task-list .wrow')[i0]; const p1=r1.querySelector('.wmeta .bang').dataset.prio; const stayed=r1.querySelector('.tt').textContent===title; const toast=!document.getElementById('undo-toast').hidden; ${undoClick} await w(900); return 'prio ['+p0+']→['+p1+'] stayed='+stayed+' toast='+toast; })()`);
            LOG('UTEST prio-click-roundtrip: ' + (fs.readFileSync(state.settings.workPath, 'utf8') === before ? 'byte-identical' : 'CHANGED'));
          }
          { // the island: the mark cycles, the order stays FROZEN while shown (the row never moves), its undo bar restores
            const bw = fs.readFileSync(state.settings.workPath, 'utf8'), bp = fs.readFileSync(state.settings.personalPath, 'utf8');
            showIsland({ focus: false }); await new Promise(z => setTimeout(z, 800));
            await iStep('island-prio-click', `(async()=>{ const w=ms=>new Promise(r=>setTimeout(r,ms)); const rows=[...document.querySelectorAll('.row')]; const r=rows[rows.length-1]; if(!r) return 'no-row'; const title=r.querySelector('.tt').textContent, i0=rows.indexOf(r); const b=r.querySelector('[data-prio]'); const p0=b.dataset.prio; b.click(); await w(400); const r1=[...document.querySelectorAll('.row')][i0]; const p1=r1.querySelector('[data-prio]').dataset.prio; const b2=r1.querySelector('[data-prio]'); b2.click(); await w(400); const r2=[...document.querySelectorAll('.row')][i0]; const p2=r2.querySelector('[data-prio]').dataset.prio; const stayed=r2.querySelector('.tt').textContent===title; const bar=!document.getElementById('undo-bar').hidden; return 'prio ['+p0+']→['+p1+']→['+p2+'] stayed='+stayed+' undoBar='+bar+' nowUnchanged='+!r2.closest('.active-card'); })()`);
            // undo both clicks (each is its own one-off session) — newest first
            for (let k = 0; k < 2; k++) { const lu = latestUndo(); if (lu) { await iStep('island-prio-undo-' + k, `(async()=>{ const u=document.querySelector('#undo-bar [data-undo]'); if(!u) return 'no-undo-btn'; u.click(); await new Promise(r=>setTimeout(r,700)); return 'undone'; })()`); } }
            LOG('UTEST island-prio-roundtrip: ' + (fs.readFileSync(state.settings.workPath, 'utf8') === bw && fs.readFileSync(state.settings.personalPath, 'utf8') === bp ? 'byte-identical' : 'CHANGED'));
          }
          showIsland({ focus: true });
          await iStep('island-kbd-summon', `(async()=>{ await new Promise(r=>setTimeout(r,600)); const a=document.activeElement; const onNav=!!(a&&a.hasAttribute&&a.hasAttribute('data-nav')); a.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})); const moved=document.activeElement!==a && document.activeElement.hasAttribute('data-nav'); const tab=document.querySelector('.etab.on'); return 'focused-nav='+onNav+' arrow-moved='+moved+(tab?' STRAY-EDIT-TAB':' no-stray-tab'); })()`);
          LOG('UTEST island-focusable-after-summon: ' + island.isFocusable());
          await step('kbd-complete+undo',`(async()=>{ const r=document.querySelector('#task-list .wrow'); r.focus(); const t=r.querySelector('.tt').textContent; ${key('x')} ${wait(900)} const gone=![...document.querySelectorAll('#task-list .tt')].some(e=>e.textContent===t); ${undoClick} ${wait(900)} const back=[...document.querySelectorAll('#task-list .tt')].some(e=>e.textContent===t); return 'gone='+gone+' back='+back+' live='+document.getElementById('undo-toast').getAttribute('aria-live'); })()`);
          await step('composer-empty-add',`(async()=>{ document.getElementById('new-title').value=''; document.getElementById('btn-add').click(); ${wait(300)} return 'hint=' + document.getElementById('new-hint').textContent; })()`);
          await step('composer-typed-add', `(async()=>{ const ta=document.getElementById('new-title'); ta.value='!! 26 Sep E2E composed task'; ta.dispatchEvent(new Event('input',{bubbles:true})); ${wait(400)} const sel=[...document.querySelectorAll('#new-prio .pchip.sel')].map(c=>c.dataset.p).join(); document.getElementById('btn-add').click(); ${wait(700)} const row=[...document.querySelectorAll('.wrow')].find(r=>r.textContent.includes('E2E composed task')); return 'chip=' + sel + ' row=' + (row ? row.querySelector('.bang').textContent + '|' + (row.querySelector('.wdue')||{}).textContent : 'MISSING'); })()`);
          LOG('UTEST composer-opens-editor: panel=' + (await panelKind()) + ' focus=' + (await mainWin.webContents.executeJavaScript('document.activeElement && document.activeElement.id'))); // owner 2026-10-01: a new task opens in the editor, cursor in add-subtask
          await closePanel(); await new Promise(z => setTimeout(z, 500));
          await step('done-tab+clear+undo', `(async()=>{ document.getElementById('tab-done').click(); ${wait(400)} const n0=document.querySelectorAll('.wrow.done').length; document.getElementById('btn-clear-done').click(); ${wait(700)} const n1=document.querySelectorAll('.wrow.done').length; ${undoClick} ${wait(900)} const n2=document.querySelectorAll('.wrow.done').length; return n0+'→'+n1+'→'+n2; })()`);
          await step('settings-autosave', `(async()=>{ document.getElementById('tab-settings').click(); ${wait(500)} if(document.getElementById('set-advanced').hidden) document.getElementById('adv-toggle').click(); const d=document.getElementById('set-dismiss'); d.value='3'; d.dispatchEvent(new Event('input',{bubbles:true})); ${wait(300)} const typedSaved=(await window.api.getSnapshot()).settings.dismissSec; d.dispatchEvent(new Event('change',{bubbles:true})); ${wait(700)} const fs=document.querySelector('.fstat[data-for=set-dismiss]').textContent; const stored=(await window.api.getSnapshot()).settings.dismissSec; return 'typedSaved='+typedSaved+' clamp=['+fs+'] stored='+stored+' guard='+!!document.getElementById('dirty-guard'); })()`);
          { // hide from screen sharing (owner 2026-09-29): the switch flips Windows' exclude-from-capture flag on the island, both ways
            const prot = () => (typeof island.isContentProtected === 'function' ? island.isContentProtected() : 'n/a');
            const was = state.settings.hideFromCapture;
            await step('capture-hide', `(async()=>{ const c=document.getElementById('set-capture'); c.checked=!c.checked; c.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(z=>setTimeout(z,700)); return 'stored=' + (await window.api.getSnapshot()).settings.hideFromCapture; })()`);
            LOG('UTEST capture-hide(main): setting=' + state.settings.hideFromCapture + ' protected=' + prot());
            await step('capture-hide-back', `(async()=>{ const c=document.getElementById('set-capture'); c.checked=!c.checked; c.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(z=>setTimeout(z,700)); return 'stored=' + (await window.api.getSnapshot()).settings.hideFromCapture; })()`);
            LOG('UTEST capture-hide-back(main): setting=' + state.settings.hideFromCapture + ' protected=' + prot() + ' restored=' + (state.settings.hideFromCapture === was));
          }
          // time wheel (owner 2026-09-28): a click on the start time opens two wheels; turning the hour commits + autosaves; Esc closes. The start time is restored after.
          { const startWas = state.settings.dayStart;
            await step('time-wheel', `(async()=>{ if(document.getElementById('view-settings').hidden) document.getElementById('tab-settings').click(); await new Promise(z=>setTimeout(z,500)); const inp=document.getElementById('set-start'); inp.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); await new Promise(z=>setTimeout(z,300)); const pop=document.querySelector('.twheel'); if(!pop) return 'NO-WHEEL'; const [hc]=pop.querySelectorAll('.tw-col'); const items=hc.querySelectorAll('.tw-item').length; hc.scrollTo({top:7*32,behavior:'instant'}); hc.dispatchEvent(new Event('scrollend')); await new Promise(z=>setTimeout(z,700)); const v=inp.value; const curl=getComputedStyle(hc.querySelector('.tw-item')).animationName; document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await new Promise(z=>setTimeout(z,400)); const unit=getComputedStyle(document.querySelector('.unit-field .unit')).position; return 'wheel=yes hours='+items+' value='+v+' curl='+curl+' closed='+(!document.querySelector('.twheel.on'))+' unitInside='+unit; })()`);
            LOG('UTEST time-wheel(saved): dayStart=' + state.settings.dayStart);
            state.settings.dayStart = startWas; saveState();
            await step('time-wheel-restore', `(async()=>{ await loadSettings(); return document.getElementById('set-start').value; })()`);
          }
          { // reset + undo: settings revert to defaults, the note FILES on disk are never touched, undo restores
            const workBefore = state.settings.workPath, personalBefore = state.settings.personalPath;
            await step('reset-settings', `(async()=>{ document.getElementById('tab-settings').click(); ${wait(400)} const b=document.getElementById('btn-reset-settings'); if(!b) return 'no-btn'; b.click(); await new Promise(r=>setTimeout(r,1200)); const wp=document.getElementById('set-work').value; const g=document.querySelector('#glass-steps .step.sel'); const lang=document.querySelector('#lang-seg .seg-btn.sel'); const t=document.getElementById('undo-toast'); return 'reset='+(wp!==${JSON.stringify(workBefore)})+' glass='+(g?g.dataset.glass:'none')+' lang='+(lang?lang.dataset.lang:'none')+' toast='+!t.hidden; })()`);
            LOG('UTEST reset-files-intact(main): workExists=' + fs.existsSync(workBefore) + ' personalExists=' + fs.existsSync(personalBefore) + ' pathChanged=' + (state.settings.workPath !== workBefore));
            await step('reset-undo', `(async()=>{ const b=document.querySelector('#undo-toast [data-undo]'); if(!b) return 'no-toast'; b.click(); await new Promise(r=>setTimeout(r,1200)); const wp=document.getElementById('set-work').value; return 'restored='+(wp===${JSON.stringify(workBefore)}); })()`);
          }
          { // run setup again: the wizard opens in rerun mode; cancelling changes nothing
            await step('rerun-setup', `(async()=>{ const b=document.getElementById('btn-rerun-setup'); if(!b) return 'no-btn'; b.click(); await new Promise(r=>setTimeout(r,1200)); return 'clicked'; })()`);
            LOG('UTEST rerun-setup(main): wizard=' + !!(onboardWin && !onboardWin.isDestroyed()) + ' rerunFlag=' + onboardOpts.rerun);
            if (onboardWin && !onboardWin.isDestroyed()) onboardWin.close();
            await new Promise(r => setTimeout(r, 500));
            LOG('UTEST rerun-cancel(main): workStill=[' + state.settings.workPath + ']');
          }
          await step('lang-switch',`(async()=>{ document.getElementById('tab-settings').click(); ${wait(600)} const ar=document.querySelector('#lang-seg [data-lang=ar]'); if(!ar) return 'no-seg'; ar.click(); ${wait(1400)} const dir=document.documentElement.dir, hl=document.documentElement.lang; const tabW=document.getElementById('tab-work').textContent.trim(); const lbls=[...document.querySelectorAll('[data-i18n]')].slice(0,3).map(e=>e.textContent.trim()).join('|'); const saveBtn=document.querySelector('[data-i18n="set.h.look"]').textContent; const back=document.querySelector('#lang-seg [data-lang=system]'); back.click(); ${wait(1400)} return 'dir='+dir+' htmlLang='+hl+' tabWork=['+tabW+'] first3=['+lbls+'] lookHead=['+saveBtn+'] backDir='+document.documentElement.dir; })()`);
          { // side-panel editor (owner 2026-09-28): opens inside the window, saves itself, one Undo rolls the session back
            await step('force-work-tab-2', `(async()=>{ document.getElementById('tab-work').click(); await new Promise(z=>setTimeout(z,300)); return 'ok'; })()`);
            const t0 = snapshot().sections.flatMap(s => s.items).find(t => t.file === 'work');
            const before = fs.readFileSync(state.settings.workPath, 'utf8');
            const q = JSON.stringify;
            await step('panel-edit-noop', `(async()=>{ window.Panels.edit(${q(t0.file)}, ${q(t0.id)}); await new Promise(z=>setTimeout(z,700)); const open=document.getElementById('side').classList.contains('open'); const pv=document.getElementById('ed-title').value; document.getElementById('ed-more').click(); const menu=!document.getElementById('ed-menu').hidden; document.getElementById('ed-more').click(); const save=!!document.getElementById('ed-save'); document.getElementById('side-close').click(); await new Promise(z=>setTimeout(z,700)); return 'open='+open+' preview=['+pv+'] menu='+menu+' saveBtn='+(save?'STILL-THERE':'gone')+' closedByX='+!document.getElementById('side').classList.contains('open'); })()`);
            LOG('UTEST panel-noop-roundtrip: ' + (fs.readFileSync(state.settings.workPath, 'utf8') === before ? 'byte-identical' : 'CHANGED'));
            await step('panel-autosave', `(async()=>{ window.Panels.edit(${q(t0.file)}, ${q(t0.id)}); await new Promise(z=>setTimeout(z,700)); const ta=document.getElementById('ed-title'); const lines=ta.value.split('\\n'); lines[0]+=' E2E-auto'; ta.value=lines.join('\\n'); ta.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(z=>setTimeout(z,1500)); const p3=[...document.querySelectorAll('#ed-prio .chip')].find(c=>c.textContent.trim()==='!!!'); if(p3) p3.click(); await new Promise(z=>setTimeout(z,900)); return 'toast='+!document.getElementById('undo-toast').hidden+' saved=['+document.getElementById('ed-saved').textContent+']'; })()`);
            const mid = fs.readFileSync(state.settings.workPath, 'utf8');
            LOG('UTEST panel-autosave(note): title=' + mid.includes('E2E-auto') + ' prio=' + /- \[ \][^\n]*!!![^\n]*E2E-auto/.test(mid));
            await step('panel-undo-session', `(async()=>{ const b=document.querySelector('#undo-toast [data-undo]'); if(!b) return 'no-toast'; b.click(); await new Promise(z=>setTimeout(z,900)); return 'undone'; })()`);
            LOG('UTEST panel-undo-roundtrip: ' + (fs.readFileSync(state.settings.workPath, 'utf8') === before ? 'byte-identical' : 'CHANGED'));
            await step('panel-dismiss', `(async()=>{ const side=document.getElementById('side'); const isOpen=()=>side.classList.contains('open'); const out=[]; window.Panels.edit(${q(t0.file)}, ${q(t0.id)}); await new Promise(z=>setTimeout(z,600)); document.querySelector('header .logo').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0})); await new Promise(z=>setTimeout(z,600)); out.push('outside='+(!isOpen()?'closes':'STAYS')); window.Panels.edit(${q(t0.file)}, ${q(t0.id)}); await new Promise(z=>setTimeout(z,600)); document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await new Promise(z=>setTimeout(z,600)); out.push('esc='+(!isOpen()?'closes':'STAYS')); document.getElementById('btn-share').click(); await new Promise(z=>setTimeout(z,600)); const sh=window.Panels.kind; document.getElementById('side-close').click(); await new Promise(z=>setTimeout(z,600)); out.push('share='+sh+' x='+(!isOpen()?'closes':'STAYS')); return out.join(' '); })()`);
            // panel subtasks (owner 2026-09-28): [ ] ticks, the text renames in place; ONE Undo rolls back both. The panel floats OVER the list at 70 % of the window.
            const withSubs = snapshot().sections.flatMap(s => s.items).find(t => t.file === 'work' && t.subs.length >= 1);
            if (withSubs) {
              const before2 = fs.readFileSync(state.settings.workPath, 'utf8');
              await step('panel-subtasks', `(async()=>{ const mainW0=document.querySelector('main').getBoundingClientRect().width; window.Panels.edit(${q(withSubs.file)}, ${q(withSubs.id)}); await new Promise(z=>setTimeout(z,800)); const side=document.getElementById('side').getBoundingClientRect(); const mainW1=document.querySelector('main').getBoundingClientRect().width; const li=document.querySelector('#ed-subs li[data-sub]'); if(!li) return 'no-sub'; li.querySelector('.st').click(); await new Promise(z=>setTimeout(z,100)); const inp=document.querySelector('#ed-subs .sub-edit'); if(!inp) return 'NO-RENAME-FIELD'; inp.value='E2E renamed sub'; inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await new Promise(z=>setTimeout(z,900)); const li2=[...document.querySelectorAll('#ed-subs li[data-sub]')].find(x=>x.dataset.sub==='E2E renamed sub'); if(!li2) return 'RENAME-NOT-SHOWN'; const was=li2.querySelector('.sb').textContent; li2.querySelector('[data-subtick]').click(); await new Promise(z=>setTimeout(z,900)); const li3=[...document.querySelectorAll('#ed-subs li[data-sub]')].find(x=>x.dataset.sub==='E2E renamed sub'); return 'wide70='+(Math.abs(side.width-Math.max(340,innerWidth*0.7))<4?'yes':'NO('+Math.round(side.width)+'/'+innerWidth+')')+' overlay='+(Math.abs(mainW1-mainW0)<2?'yes':'SHRANK')+' renamed=yes tick '+was+'→'+(li3?li3.querySelector('.sb').textContent:'gone')+' toast='+!document.getElementById('undo-toast').hidden; })()`);
              const mid2 = fs.readFileSync(state.settings.workPath, 'utf8');
              LOG('UTEST panel-subtasks(note): renamed=' + mid2.includes('E2E renamed sub'));
              await step('panel-subtasks-undo', `(async()=>{ const b=document.querySelector('#undo-toast [data-undo]'); if(!b) return 'no-toast'; const lbl=document.querySelector('#undo-toast .undo-label').textContent; b.click(); await new Promise(z=>setTimeout(z,900)); window.Panels.close(); await new Promise(z=>setTimeout(z,500)); return 'undone ['+lbl+']'; })()`);
              LOG('UTEST panel-subtasks-roundtrip: ' + (fs.readFileSync(state.settings.workPath, 'utf8') === before2 ? 'byte-identical' : 'CHANGED'));
            }
          }
          // the tab lens (owner: "correct, not buggy"): it lands exactly under the active tab, moves on PRESS, and snaps back when a press slides off
          await step('tab-lens', `(async()=>{ const cur=document.querySelector('.tab-cursor'); const fit=t=>{ const a=cur.getBoundingClientRect(), b=t.getBoundingClientRect(); return Math.abs((a.left+a.width/2)-(b.left+b.width/2))<1.5 && Math.abs(a.width-b.width)<b.width*0.08; }; const out=[]; document.getElementById('tab-personal').click(); await new Promise(z=>setTimeout(z,700)); out.push('personal='+(fit(document.getElementById('tab-personal'))?'fits':'OFF')); const done=document.getElementById('tab-done'); done.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0})); await new Promise(z=>setTimeout(z,700)); out.push('press-moves='+(fit(done)?'yes':'NO')); window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); await new Promise(z=>setTimeout(z,700)); out.push('slide-off-snaps-back='+(fit(document.getElementById('tab-personal'))?'yes':'NO')); await refresh(); await new Promise(z=>setTimeout(z,80)); out.push('refresh-no-slide='+(fit(document.getElementById('tab-personal'))?'yes':'NO')); document.getElementById('tab-work').click(); await new Promise(z=>setTimeout(z,700)); out.push('work='+(fit(document.getElementById('tab-work'))?'fits':'OFF')); const a=cur.getBoundingClientRect(), b=document.getElementById('tab-work').getBoundingClientRect(); out.push('vis='+document.visibilityState+' cur='+Math.round(a.left)+'/'+Math.round(a.width)+' tab='+Math.round(b.left)+'/'+Math.round(b.width)); return out.join(' '); })()`);
          await step('open-share',`(async()=>{ document.getElementById('btn-share').click(); await new Promise(z=>setTimeout(z,900)); return 'panel='+window.Panels.kind+' windows-stay-one'; })()`);
          LOG('UTEST open-share(main): windows=' + BrowserWindow.getAllWindows().length);
          const shStep = step;
          await shStep('share-pick+copy-wa', `(async()=>{ const rows=document.querySelectorAll('.sh-row'); if(rows.length<2) return 'need-2-rows:'+rows.length; rows[0].click(); await new Promise(r=>setTimeout(r,150)); rows[rows.length-1].click(); await new Promise(r=>setTimeout(r,150)); document.getElementById('btn-copy').click(); await new Promise(r=>setTimeout(r,500)); return document.querySelectorAll('.sh-row.sel').length + ' selected'; })()`);
          LOG('CLIP-WA: ' + String((await clipboard.readText()) || '').split('\\n').join(' | ').slice(0, 160));
          await shStep('share-fmt-md+copy', `(async()=>{ document.querySelector('#fmt-seg .seg-btn[data-fmt=md]').click(); await new Promise(r=>setTimeout(r,150)); document.getElementById('btn-copy').click(); await new Promise(r=>setTimeout(r,500)); return 'ok'; })()`);
          // Share pages (owner 2026-09-29): pick on Work/Open, switch to Work/Done, pick there → ONE selection, one message
          await shStep('share-pages-one-selection', `(async()=>{ const w=ms=>new Promise(r=>setTimeout(r,ms)); document.getElementById('sel-clear-all').click(); await w(150); const pg=document.querySelector('#sh-page [data-page=work]'); if(pg) pg.click(); document.querySelector('#sh-sub [data-sub=open]').click(); await w(200); const o=document.querySelector('#share-list .sh-row'); if(!o) return 'no-open-row'; o.click(); document.querySelector('#sh-sub [data-sub=done]').click(); await w(200); const d=document.querySelector('#share-list .sh-row'); if(d) d.click(); await w(100); const hint=document.getElementById('sel-hint').textContent; const subCnt=[...document.querySelectorAll('#sh-sub .cnt')].map(c=>c.textContent).join('/'); document.querySelector('#fmt-seg [data-fmt=text]').click(); document.getElementById('btn-wa').click(); await w(500); document.querySelector('#sh-sub [data-sub=open]').click(); return 'hint=['+hint+'] openDone='+subCnt+' doneRow='+!!d; })()`);
          await shStep('share-day-filter', `(async()=>{ const w=ms=>new Promise(r=>setTimeout(r,ms)); const off=()=>document.querySelectorAll('#share-list .sh-row.off').length; const def=document.querySelector('#sh-day .seg-btn.sel').dataset.day; document.querySelector('#sh-day [data-day=all]').click(); await w(150); const offAll=off(); document.querySelector('#sh-day [data-day=today]').click(); await w(150); return 'default='+def+' offAll='+offAll+' offToday='+off()+' rows='+document.querySelectorAll('#share-list .sh-row').length; })()`);
          await shStep('timer-start', `(async()=>{ const r=document.querySelector('#task-list .wrow'); if(!r) return 'no-row'; const res=await window.api.timerStart(r.dataset.file, r.dataset.id, 'e2e', 30); return 'ok='+res.ok; })()`);
          await new Promise(r => setTimeout(r, 3200));
          LOG('UTEST timer-end-pop: timer=' + (state.timer ? 'STILL RUNNING' : 'ended') + ' island=' + (island && island.isVisible() ? 'shown' : 'hidden'));
          LOG('CLIP-MD: ' + String((await clipboard.readText()) || '').split('\\n').join(' | ').slice(0, 160));
          await closePanel();
          if (process.env.TODO_ISLAND_USERDATA) { // sandbox only: a vanished note must be admitted honestly, in both surfaces
            const wp = state.settings.workPath;
            fs.renameSync(wp, wp + '.gone');
            try {
              await step('missing-note-window', `(async()=>{ document.getElementById('tab-work').click(); await refresh(); await new Promise(r=>setTimeout(r,300)); return 'strip=' + !document.getElementById('err-strip').hidden + ' tab=' + document.getElementById('tab-work').textContent + ' mark=' + document.getElementById('mark').textContent + ' empty=' + (document.querySelector('#task-list .empty')||{}).textContent; })()`);
              sendSnap();
              await iStep('missing-note-island', `(async()=>{ await new Promise(r=>setTimeout(r,400)); const b=document.querySelector('.err-banner'); return 'mark=' + document.getElementById('mark').textContent + ' banner=' + (b ? b.textContent.replace(/\\s+/g,' ').trim() : 'NONE') + ' pinned=' + document.body.classList.contains('pinned'); })()`);
            } finally { fs.renameSync(wp + '.gone', wp); sendSnap(); }
          }
          LOG('UTEST-END undoLogSize=' + undoLog.size);
          if (process.env.TODO_ISLAND_USERDATA) app.quit(); // sandboxed runs clean up after themselves
        } catch (e) { LOG('UTEST-FATAL ' + (e && e.message)); }
        if (process.env.TODO_ISLAND_USERDATA) app.quit(); // sandbox runs ALWAYS clean up — even after a fatal step
      }, 2500);
    }
  });
  app.on('window-all-closed', e => e.preventDefault()); // tray keeps living
  app.on('will-quit', () => globalShortcut.unregisterAll());
}
