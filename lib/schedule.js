'use strict';
// Pure scheduling brain — when should the island next pop?
// Three modes for "now":
//   night — before today's dayStart (any day): quiet till dayStart; midnight caps evening reminders, so no 3 AM pops
//   off   — after dayEnd, or a weekend when weekendAware (weekend = personal time)
//   work  — inside dayStart..dayEnd; weekends count as workdays only when weekendAware is off
// weekend days (JS getDay: 0 = Sun … 6 = Sat). settings.weekendDays is already resolved by main ('auto' → the region's).
const WEEKENDS = { 'sat-sun': [6, 0], 'fri-sat': [5, 6] };
const isWeekend = (settings, date) => (WEEKENDS[settings.weekendDays] || WEEKENDS['sat-sun']).includes(date.getDay());
function nextFireAt(settings, lastShown, now) {
  const d = now instanceof Date ? now : new Date(now);
  const [sh, sm] = String(settings.dayStart).split(':').map(Number);
  const [eh, em] = String(settings.dayEnd).split(':').map(Number);
  const s = new Date(d); s.setHours(sh, sm, 0, 0);
  const e = new Date(d); e.setHours(eh, em, 0, 0);
  if (d < s) return s.getTime(); // night → next event is the day starting
  const weekend = settings.weekendAware && isWeekend(settings, d);
  if (weekend || d > e) {
    if (settings.offRemindersOn !== false) {
      const nf = Math.max(lastShown + settings.offIntervalMin * 60000, d.getTime());
      const nd = new Date(nf);
      if (nd.getDate() !== d.getDate() || nd.getMonth() !== d.getMonth()) {
        // crossed midnight — evening is over; resume at tomorrow's dayStart (no 00:00 pops or bogus tooltips)
        const t = new Date(s); t.setDate(t.getDate() + 1);
        return t.getTime();
      }
      return nf;
    }
    // off reminders disabled → sleep till the next real workday start (e.g. Fri eve → Mon, or Thu eve → Sun)
    const t = new Date(s); t.setDate(t.getDate() + 1);
    if (settings.weekendAware) while (isWeekend(settings, t)) t.setDate(t.getDate() + 1);
    return t.getTime();
  }
  if (settings.workRemindersOn !== false) {
    return Math.max(lastShown + settings.workIntervalMin * 60000, d.getTime());
  }
  return e.getTime(); // work reminders off but off-hours on → transition exactly at dayEnd
}

// Due alerts (owner 2026-12-16, picks A + A; replaces the 2026-10-05 "no alert from a due time" rule): which open tasks
// ring NOW. tasks = [{ uid, file, dueTs, hasTime, sig }] (sig = the due as written, e.g. "28 Sep 2pm": a new due re-arms
// a stopped alert). mem = { stopped: { uid: sig }, rung: { uid: key } } (state.json, never the note).
//   due today WITH a time → rings once at that time (key at:<sig>)
//   due today, no time    → rings once at day start (key day:<date>)
//   overdue (an earlier day) → rings once a day at day start until stopped (key day:<date>)
// Night guard: nothing before dayStart. A weekend (weekendAware) holds work tasks until the next workday; personal ring.
// Returns [{ uid, kind: 'now' | 'late', days, key }]; the caller stores rung[uid] = key and shows them in ONE card.
const dk = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function dueAlerts(settings, tasks, mem, now) {
  const d = now instanceof Date ? now : new Date(now);
  const [sh, sm] = String(settings.dayStart).split(':').map(Number);
  const s = new Date(d); s.setHours(sh, sm, 0, 0);
  if (d < s) return [];
  const today = new Date(d); today.setHours(0, 0, 0, 0);
  const weekend = settings.weekendAware && isWeekend(settings, d);
  const stopped = (mem && mem.stopped) || {}, rung = (mem && mem.rung) || {};
  const out = [];
  for (const t of tasks) {
    if (!t.uid || !t.dueTs || stopped[t.uid] === t.sig) continue;
    if (weekend && t.file === 'work') continue;
    const day = new Date(t.dueTs); day.setHours(0, 0, 0, 0);
    const days = Math.round((today - day) / 864e5); // DST-safe: whole days between local midnights
    let key = null;
    if (days > 0) key = 'day:' + dk(d);
    else if (days === 0) key = t.hasTime ? (d.getTime() >= t.dueTs ? 'at:' + t.sig : null) : 'day:' + dk(d);
    if (!key || rung[t.uid] === key) continue;
    out.push({ uid: t.uid, kind: days > 0 ? 'late' : 'now', days: Math.max(0, days), key });
  }
  return out;
}

module.exports = { nextFireAt, isWeekend, WEEKENDS, dueAlerts };
