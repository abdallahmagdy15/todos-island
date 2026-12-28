'use strict';
// Share text self-check: node lib/share.test.js
const assert = require('assert');
const { buildShare, taskText } = require('./share.js');
const IMG = require('./images.js');
const S = '\u2800\u2003\u2003\u2003\u25E6 '; // a step line's prefix in plain text (Q5: braille blank + 3 em spaces, so WhatsApp indents it)
// a description line's prefix in plain text (owner 2026-11-29, T4): no "> " mark; braille blank + em spaces by depth (task 2 · subtask 4 · step 6)
const N2 = '\u2800\u2003\u2003', N4 = '\u2800' + '\u2003'.repeat(4), N6 = '\u2800' + '\u2003'.repeat(6);
let pass = 0, fail = 0;
const ok = (name, fn) => { try { fn(); pass++; console.log('  ✓ ' + name); } catch (e) { fail++; console.log('  ✗ ' + name + '\n    ' + e.message); } };

const fix = {
  title: 'Fix the sync bug', priority: '!!', dueText: '30 Sep', notes: ['Sometimes fails on retry'],
  subs: [{ t: 'Reproduce', done: true, p: null }, { t: 'Add a test', done: false, p: '!' }],
  lines: ['- [ ] * !! 30 Sep — Fix the sync bug', '\tSometimes fails on retry', '\t- [x] Reproduce', '\t- [ ] ! — Add a test']
};
const report = { title: 'Send the report', priority: '!', dueText: null, notes: [], subs: [], lines: ['- [x] ! — Send the report'], isDone: true };
const plan = { title: 'Plan the sprint', priority: null, dueText: '2 Oct', notes: [], subs: [], lines: ['- [ ] 2 Oct — Plan the sprint'] };
const gym = { title: 'Gym', priority: null, dueText: null, notes: [], subs: [], lines: ['- [ ] Gym'] };
const groups = [
  { name: 'Work', done: [report], now: [fix], open: [plan] },
  { name: 'Personal', done: [], now: [], open: [gym] }
];

console.log('share — WhatsApp');
ok('each task one "# " line, notes unmarked and indented (U+2800 + em spaces), subtasks "* " bullets, no space-indent, no priority/dates by default, no section headings', () => {
  assert.strictEqual(buildShare({ groups: [{ ...groups[0], open: [plan, gym] }, groups[1]], fmt: 'wa', date: '29 Sep' }), [
    '*Work · 29 Sep*', '',
    '# ~Send the report~', '',
    '# Fix the sync bug', N2 + 'Sometimes fails on retry', '* Add a test', '* ~Reproduce~', '',
    '# Plan the sprint', '', '# Gym', '',
    '*Personal · 29 Sep*', '',
    '# Gym'
  ].join('\n'));
  assert.ok(!/^ +\S/m.test(buildShare({ groups, fmt: 'wa', date: '29 Sep' })), 'no indented lines (WhatsApp drops them)');
});
ok('priority and dates only when asked for', () => {
  const t = buildShare({ groups: [groups[0]], fmt: 'wa', date: '29 Sep', withPrio: true, withDates: true });
  assert.ok(t.includes('# ~Send the report~ · !'), t);
  assert.ok(t.includes('# Fix the sync bug · !! · 30 Sep'), t);
  assert.ok(t.includes('\n* Add a test · !'), t);
  assert.ok(t.includes('# Plan the sprint · 2 Oct'), t);
  const d = buildShare({ groups: [groups[0]], fmt: 'wa', date: '29 Sep', withDates: true });
  assert.ok(!d.includes('!!'), d);
});
ok('no Markdown syntax and no emoji in WhatsApp', () => {
  const t = buildShare({ groups, fmt: 'wa', date: '29 Sep', withPrio: true, withDates: true });
  assert.ok(!/\[[ x]\]|^##/m.test(t), t);
  assert.ok(!/\p{Extended_Pictographic}/u.test(t), t);
});
ok('empty groups and sections are left out', () => {
  assert.strictEqual(buildShare({ groups: [{ name: 'Work' }, groups[1]], fmt: 'wa', date: '1 Oct' }), '*Personal · 1 Oct*\n\n# Gym');
});

ok('the note\'s formatting becomes WhatsApp formatting', () => {
  const t = { title: 'Ship **the API** now', notes: ['check *this* and <u>that</u>'], subs: [{ t: '~~old~~ plan', done: false }, { t: 'call **Sam**', done: true }], lines: [] };
  const out = buildShare({ groups: [{ name: 'Work', now: [t] }], fmt: 'wa', date: '1 Oct' });
  assert.ok(out.includes('# Ship *the API* now'), out);
  assert.ok(out.includes('\n' + N2 + 'check _this_ and that'), out); // the note's own *italic* stays italic in the description (E1)
  assert.ok(out.includes('\n* ~old~ plan'), out);
  assert.ok(out.includes('\n* ~call *Sam*~'), out);
  const d = buildShare({ groups: [{ name: 'Work', done: [{ title: 'a ~~b~~ c', lines: [] }] }], fmt: 'wa', date: '1 Oct' });
  assert.ok(d.includes('# ~a b c~'), d);
});

console.log('share — Markdown');
ok('each task as the note has it (open subtasks first), a blank line after each task, Work then Personal, done → Now → open', () => {
  assert.strictEqual(buildShare({ groups, fmt: 'md', date: '29 Sep' }), [
    '## Work · 29 Sep', '',
    '- [x] ! — Send the report', '',
    '- [ ] * !! 30 Sep — Fix the sync bug', '\tSometimes fails on retry', '\t- [ ] ! — Add a test', '\t- [x] Reproduce', '',
    '- [ ] 2 Oct — Plan the sprint',
    '',
    '## Personal · 29 Sep', '',
    '- [ ] Gym', ''
  ].join('\n'));
});
ok('Markdown keeps priority + dates unless turned off; off strips only those leading tokens', () => {
  assert.strictEqual(buildShare({ groups, fmt: 'md', date: '29 Sep', withPrio: true, withDates: true }), buildShare({ groups, fmt: 'md', date: '29 Sep' }));
  const g = [{ name: 'Work', done: [report], now: [fix], open: [plan, gym] }];
  const noPrio = buildShare({ groups: g, fmt: 'md', date: '1 Oct', withPrio: false });
  assert.ok(noPrio.includes('- [x] Send the report') && noPrio.includes('- [ ] * 30 Sep — Fix the sync bug') && noPrio.includes('\t- [ ] Add a test'), noPrio);
  const noDates = buildShare({ groups: g, fmt: 'md', date: '1 Oct', withDates: false });
  assert.ok(noDates.includes('- [ ] * !! — Fix the sync bug') && noDates.includes('- [ ] Plan the sprint') && noDates.includes('\t- [ ] ! — Add a test'), noDates);
  const bare = buildShare({ groups: g, fmt: 'md', date: '1 Oct', withPrio: false, withDates: false });
  assert.ok(bare.includes('- [ ] * — Fix the sync bug') && bare.includes('- [ ] Gym') && bare.includes('\tSometimes fails on retry'), bare);
  const noSep = { title: 'N', lines: ['- [ ] !! 3 Oct Bare line', '\t- [ ] !! old sub'] };
  const ns = buildShare({ groups: [{ name: 'W', open: [noSep] }], fmt: 'md', date: '1 Oct', withDates: false });
  assert.ok(ns.includes('- [ ] !! Bare line') && ns.includes('\t- [ ] !! old sub\n'), ns); // no separator invented, untouched sub
  const v3 = { title: 'T', lines: ['- [ ] /now !!! 3 Oct -- Ship **it**'] };
  assert.ok(buildShare({ groups: [{ name: 'W', now: [v3] }], fmt: 'md', date: '1 Oct', withPrio: false, withDates: false }).includes('- [ ] /now -- Ship **it**'));
});

console.log('share — subtasks toggle');
ok('withSubs off drops subtasks in both formats; notes and tasks stay; default is on', () => {
  const g = [{ name: 'Work', now: [fix] }];
  const text = buildShare({ groups: g, fmt: 'text', date: '1 Oct', withSubs: false });
  assert.ok(!/^\* /m.test(text) && text.includes('# Fix the sync bug') && text.includes(N2 + 'Sometimes fails on retry'), text);
  const mdOff = buildShare({ groups: g, fmt: 'md', date: '1 Oct', withSubs: false });
  assert.ok(!/^[\t ]+- \[[ x]\]/m.test(mdOff) && mdOff.includes(fix.lines[0]), mdOff);
  assert.strictEqual(buildShare({ groups: g, fmt: 'md', date: '1 Oct' }), buildShare({ groups: g, fmt: 'md', date: '1 Oct', withSubs: true }));
  assert.ok(/^\* /m.test(buildShare({ groups: g, fmt: 'text', date: '1 Oct' })));
});

ok('subtasks "open" leaves done ones out in both formats; "all" lists open before done in note order', () => {
  const t = { title: 'Mixed', notes: [], lines: ['- [ ] Mixed', '\t- [x] a done', '\t- [ ] b open', '\t- [x] c done', '\t- [ ] d open'],
    subs: [{ t: 'a done', done: true }, { t: 'b open', done: false }, { t: 'c done', done: true }, { t: 'd open', done: false }] };
  const g = [{ name: 'W', open: [t] }];
  assert.ok(buildShare({ groups: g, fmt: 'md', date: '1 Oct' }).includes('- [ ] Mixed\n\t- [ ] b open\n\t- [ ] d open\n\t- [x] a done\n\t- [x] c done'));
  assert.ok(buildShare({ groups: g, fmt: 'text', date: '1 Oct' }).includes('# Mixed\n* b open\n* d open\n* ~a done~\n* ~c done~'));
  const mdOpen = buildShare({ groups: g, fmt: 'md', date: '1 Oct', withSubs: 'open' });
  assert.ok(mdOpen.includes('- [ ] Mixed\n\t- [ ] b open\n\t- [ ] d open\n') && !mdOpen.includes('done'), mdOpen);
  const txOpen = buildShare({ groups: g, fmt: 'text', date: '1 Oct', withSubs: 'open' });
  assert.ok(txOpen.endsWith('# Mixed\n* b open\n* d open') && !txOpen.includes('done'), txOpen);
  assert.strictEqual(buildShare({ groups: g, fmt: 'md', date: '1 Oct', withSubs: 'off' }), buildShare({ groups: g, fmt: 'md', date: '1 Oct', withSubs: false }));
});

console.log('share — one task (island quick copy)');
ok('taskText: Markdown = the block as written, plain = the "# " shape', () => {
  assert.strictEqual(taskText(fix, 'md'), [fix.lines[0], fix.lines[1], fix.lines[3], fix.lines[2]].join('\n') + '\n'); // open subtask first
  assert.strictEqual(taskText(fix, 'text'), '# Fix the sync bug\n' + N2 + 'Sometimes fails on retry\n* Add a test\n* ~Reproduce~');
  assert.strictEqual(taskText(report, 'text'), '# ~Send the report~');
  assert.strictEqual(buildShare({ groups, fmt: 'wa', date: '1 Oct' }), buildShare({ groups, fmt: 'text', date: '1 Oct' })); // legacy name
  // the island copy follows the Share options (owner 2026-09-30)
  assert.strictEqual(taskText(fix, 'text', { withSubs: 'open', withPrio: true, withDates: true }), '# Fix the sync bug · !! · 30 Sep\n' + N2 + 'Sometimes fails on retry\n* Add a test · !');
  assert.strictEqual(taskText(fix, 'md', { withSubs: 'off', withDates: false }), '- [ ] * !! — Fix the sync bug\n\tSometimes fails on retry\n');
});

console.log('share — day filter (#12, and the copy list\'s Today #5)');
const { trimTask, dayRange } = require('./share.js');
const day5 = dayRange(new Date(2026, 9, 5)), day4 = dayRange(new Date(2026, 9, 4));
const sync = {
  title: 'Fix the sync bug', priority: '!!', dueText: null, notes: [], updatedTs: new Date(2026, 9, 5, 14, 2).getTime(),
  subs: [{ t: 'Reproduce', done: true, c: '2026-10-01T09:00', u: '2026-10-05T11:40' }, { t: 'Add a test', done: false, c: '2026-10-05T09:12', u: '2026-10-05T09:12' },
    { t: 'Root-cause note', done: false, c: '2026-10-03T10:00', u: '2026-10-03T10:00' }, { t: 'Old', done: false, c: null, u: null }],
  lines: ['- [ ] !! -- Fix the sync bug', '\tSometimes fails', '\t- [x] Reproduce', '\t- [ ] Add a test', '\t- [ ] Root-cause note', '\t- [ ] Old']
};
const idle = { title: 'Idle task', notes: [], subs: [{ t: 'x', done: false, c: '2026-09-01T09:00', u: '2026-09-01T09:00' }], updatedTs: new Date(2026, 8, 1).getTime(), lines: ['- [ ] Idle task', '\t- [ ] x'] };
const doneOld = { title: 'Ship v1', isDone: true, notes: [], subs: [], updatedTs: new Date(2026, 9, 3, 12).getTime(), lines: ['- [x] Ship v1'] };
const doneToday = { ...doneOld, title: 'Ship v2', updatedTs: new Date(2026, 9, 5, 16).getTime(), lines: ['- [x] Ship v2'] };
ok('day filter: OPEN is the present — an open task and its open subtasks always stay, however old (owner 2026-10-06)', () => {
  assert.strictEqual(trimTask(idle, { day: day5 }), idle);
  const t = trimTask(sync, { day: day5 });
  assert.deepStrictEqual(t.subs.map(s => s.t), ['Reproduce', 'Add a test', 'Root-cause note', 'Old']); // Reproduce ticked on 5 Oct
  assert.strictEqual(trimTask(sync, {}), sync); // no filter = untouched
});
ok('day filter: done subtasks only when ticked in the range; done tasks only when done in the range', () => {
  const t = trimTask(sync, { day: day4 });
  assert.deepStrictEqual(t.subs.map(s => s.t), ['Add a test', 'Root-cause note', 'Old']); // Reproduce was ticked on the 5th
  assert.deepStrictEqual(t.lines, ['- [ ] !! -- Fix the sync bug', '\tSometimes fails', '\t- [ ] Add a test', '\t- [ ] Root-cause note', '\t- [ ] Old']);
  assert.strictEqual(trimTask(doneOld, { day: day5 }), null);
  assert.strictEqual(trimTask(doneToday, { day: day5 }), doneToday);
  assert.strictEqual(trimTask(doneOld, { day: dayRange(new Date(2026, 9, 3), new Date(2026, 9, 5)) }), doneOld);
});
ok('buildShare with a day filters TASKS only: a task that stays brings every subtask, whenever it was ticked', () => {
  const g = [{ name: 'Work', done: [doneOld, doneToday], now: [sync], open: [idle] }];
  const out = buildShare({ groups: g, fmt: 'text', date: '4 Oct', day: day4 });
  assert.ok(!out.includes('Ship') && out.includes('* ~Reproduce~') && out.includes('# Idle task') && out.includes('* Add a test'), out); // Reproduce was ticked on the 5th
  const v3 = { ...doneToday, title: 'Ship v3', subs: [{ t: 'Early step', done: true, u: '2026-09-20T10:00' }], lines: ['- [x] Ship v3', '\t- [x] Early step'] };
  for (const fmt of ['text', 'md']) assert.ok(buildShare({ groups: [{ name: 'Work', done: [v3], now: [], open: [] }], fmt, date: '5 Oct', day: day5 }).includes('Early step'), fmt);
  const md = buildShare({ groups: g, fmt: 'md', date: '5 Oct', day: day5 });
  assert.ok(md.includes('Ship v2') && !md.includes('Ship v1') && md.includes('Idle task') && md.includes('\t- [x] Reproduce'), md);
});
ok('buildShare: rangeSubs filters the finished subtasks of the tasks it names, open tasks and open subtasks never', () => {
  const two = { ...sync, title: 'Second task', lines: ['- [ ] -- Second task', ...sync.lines.slice(1)] };
  const old = { ...idle, title: 'Created long before', subs: [{ t: 'Old open step', done: false, c: '2026-01-02T09:00', u: '2026-01-02T09:00' }], lines: ['- [ ] Created long before', '\t- [ ] Old open step'] };
  const day6 = dayRange(new Date(2026, 9, 6)); // nothing at all happened on the 6th
  for (const fmt of ['text', 'md']) {
    const out = buildShare({ groups: [{ name: 'Work', done: [], now: [sync], open: [two, old] }], fmt, date: '6 Oct', day: day6, rangeSubs: t => t !== two });
    assert.strictEqual(out.split('Reproduce').length - 1, 1, out); // only the task left out of rangeSubs keeps it
    for (const s of ['Fix the sync bug', 'Second task', 'Created long before', 'Old open step']) assert.ok(out.includes(s), fmt + ': ' + s);
    assert.strictEqual(out.split('Add a test').length - 1, 2, out);
  }
  assert.ok(buildShare({ groups: [{ name: 'Work', done: [], now: [sync], open: [] }], day: null, rangeSubs: () => true }).includes('Reproduce')); // no day = no trimming
});
ok('subtasks: open first, then done, each newest first (unstamped after, in note order)', () => {
  assert.strictEqual(taskText(sync, 'text'), '# Fix the sync bug\n* Add a test\n* Root-cause note\n* Old\n* ~Reproduce~');
  const t = { title: 'T', notes: [], lines: ['- [ ] T', '\t- [ ] a', '\t- [ ] b', '\t- [x] c', '\t- [ ] d'],
    subs: [{ t: 'a', done: false, c: '2026-10-01T09:00' }, { t: 'b', done: false, c: '2026-10-04T09:00', u: '2026-10-05T09:00' }, { t: 'c', done: true, u: '2026-10-05T10:00' }, { t: 'd', done: false }] };
  assert.strictEqual(taskText(t, 'md'), '- [ ] T\n\t- [ ] b\n\t- [ ] a\n\t- [ ] d\n\t- [x] c\n');
  assert.strictEqual(taskText(t, 'text', { withSubs: 'open' }), '# T\n* b\n* a\n* d');
});
ok('activity = the newest created/updated time of the task or any subtask', () => {
  const { activity } = require('./share.js');
  assert.strictEqual(activity(idle), new Date(2026, 8, 1, 9).getTime());
  assert.strictEqual(activity(sync), new Date(2026, 9, 5, 14, 2).getTime());
  assert.strictEqual(activity({ updatedTs: 0, subs: [{ u: '2026-10-06T08:00' }] }), new Date(2026, 9, 6, 8).getTime());
  assert.strictEqual(activity({ subs: [] }), 0);
});
ok('taskText: open subtasks only (withSubs), and a day', () => {
  assert.strictEqual(taskText(sync, 'text', { withSubs: 'open' }), '# Fix the sync bug\n* Add a test\n* Root-cause note\n* Old');
  assert.strictEqual(taskText(sync, 'text', { withSubs: 'open', day: day5 }), '# Fix the sync bug\n* Add a test\n* Root-cause note\n* Old');
  assert.strictEqual(taskText(idle, 'text', { day: day5 }), '# Idle task\n* x');
  assert.strictEqual(taskText(doneOld, 'text', { day: day5 }), '');
});

console.log('share — subtask phases (owner 2026-10-29)');
{
  const deploy = {
    title: 'Deploy CRM plugin', priority: null, dueText: null, notes: [],
    subs: [
      { t: 'ask Ahmed about the key', done: false, p: null, ph: false, under: null, uid: 'aaa111' },
      { t: 'Build the plugin', done: false, p: null, ph: true, under: null, uid: 'bbb222' },
      { t: 'unit tests', done: false, p: null, ph: false, under: 'bbb222' },
      { t: 'fix typo in readme', done: true, p: null, ph: false, under: 'bbb222' },
      { t: 'Release to staging', done: true, p: null, ph: true, under: null, uid: 'ccc333' }
    ],
    lines: ['- [ ] Deploy CRM plugin', '\t- [ ] ask Ahmed about the key', '\t- [ ] Build the plugin #phase',
      '\t\t- [ ] unit tests', '\t\t- [x] fix typo in readme', '\t- [x] Release to staging #phase']
  };
  ok('WhatsApp all: steps "⠀  ◦" (Q5 indent) right after their phase; first-levels keep the open→done rule', () => {
    const out = buildShare({ groups: [{ name: 'Work', now: [deploy] }], fmt: 'text', date: '4 Nov' });
    assert.strictEqual(out, ['*Work · 4 Nov*', '', '# Deploy CRM plugin', '* ask Ahmed about the key', '* Build the plugin',
      S + 'unit tests', S + '~fix typo in readme~', '* ~Release to staging~'].join('\n'));
    assert.ok(!/^ +\S/m.test(out), 'no indented lines (WhatsApp drops them)');
  });
  ok('WhatsApp phases: each phase with its steps — quick subtasks outside a phase left out', () => {
    assert.strictEqual(buildShare({ groups: [{ name: 'Work', now: [deploy] }], fmt: 'text', date: '4 Nov', withSubs: 'phases' }),
      ['*Work · 4 Nov*', '', '# Deploy CRM plugin', '* Build the plugin', S + 'unit tests', S + '~fix typo in readme~', '* ~Release to staging~'].join('\n'));
  });
  ok('Markdown: "#phase" stripped everywhere, the block otherwise as written; phases mode keeps the phases + their steps', () => {
    const md = taskText(deploy, 'md');
    assert.strictEqual(md, ['- [ ] Deploy CRM plugin', '\t- [ ] ask Ahmed about the key', '\t- [ ] Build the plugin',
      '\t\t- [ ] unit tests', '\t\t- [x] fix typo in readme', '\t- [x] Release to staging'].join('\n') + '\n');
    assert.ok(!md.includes('#phase'), md);
    assert.strictEqual(taskText(deploy, 'md', { withSubs: 'phases' }),
      ['- [ ] Deploy CRM plugin', '\t- [ ] Build the plugin', '\t\t- [ ] unit tests', '\t\t- [x] fix typo in readme', '\t- [x] Release to staging'].join('\n') + '\n');
  });
  ok('day filter: a step is just a subtask — done steps and done phases drop out, open steps stay under their phase', () => {
    const t = trimTask(deploy, { day: dayRange(new Date(2026, 10, 4)) }); // nothing was ticked that day
    assert.deepStrictEqual(t.subs.map(s => s.t), ['ask Ahmed about the key', 'Build the plugin', 'unit tests']);
    assert.strictEqual(taskText(t, 'text'), '# Deploy CRM plugin\n* ask Ahmed about the key\n* Build the plugin\n' + S + 'unit tests');
    assert.strictEqual(taskText(t, 'text', { withSubs: 'phases' }), '# Deploy CRM plugin\n* Build the plugin\n' + S + 'unit tests');
  });
  ok('day filter: a finished phase stays when one of its steps stays — a step never prints without its phase', () => {
    const t = { title: 'T', notes: [], subs: [{ t: 'Phase', done: true, ph: true, under: null, uid: 'p1', u: '2026-11-01T10:00' }, { t: 'late step', done: false, ph: false, under: 'p1' }],
      lines: ['- [ ] T', '\t- [x] Phase #phase', '\t\t- [ ] late step'] };
    const day = dayRange(new Date(2026, 10, 4));
    for (const withSubs of ['all', 'phases']) assert.strictEqual(taskText(t, 'text', { day, withSubs }), '# T\n* ~Phase~\n' + S + 'late step');
  });
}

console.log('share — subtask descriptions (N2, owner 2026-11-08)');
{
  const ship = {
    title: 'Ship', priority: null, dueText: null, notes: ['task note'],
    subs: [
      { t: 'Done sub', done: true, p: null, ph: false, under: null, n: ['gone note'] },
      { t: 'Live sub', done: false, p: null, ph: false, under: null, n: ['live note'] },
      { t: 'A step', done: false, p: null, ph: false, under: 'u1', n: ['step note'] }
    ],
    lines: ['- [ ] Ship', '\ttask note', '\t- [x] Done sub', '\t\tgone note', '\t- [ ] Live sub', '\t\tlive note']
  };
  ok('Markdown: a sub\'s description moves with it through the sort (open before done)', () => {
    assert.strictEqual(taskText(ship, 'md'), ['- [ ] Ship', '\ttask note', '\t- [ ] Live sub', '\t\tlive note',
      '\t- [x] Done sub', '\t\tgone note'].join('\n') + '\n');
  });
  ok('Markdown: a filtered-out sub drops its description with it; the task\'s own notes stay', () => {
    assert.strictEqual(taskText(ship, 'md', { withSubs: 'open' }), ['- [ ] Ship', '\ttask note',
      '\t- [ ] Live sub', '\t\tlive note'].join('\n') + '\n');
    assert.ok(!taskText(ship, 'md', { withSubs: 'open' }).includes('gone note'));
  });
  ok('plain text: a task / sub / step description prints unmarked, indented 2 / 4 / 6 em spaces right after its line (T4)', () => {
    const t = { title: 'Ship', priority: null, dueText: null, notes: ['task note'],
      subs: [{ t: 'Phase', done: false, p: null, ph: true, under: null, uid: 'u1', n: ['ph note', ''] },
             { t: 'A step', done: false, p: null, ph: false, under: 'u1', n: ['step note'] }], lines: [] };
    const out = buildShare({ groups: [{ name: 'W', open: [t] }], fmt: 'text', date: '8 Nov' });
    assert.ok(out.includes('# Ship\n' + N2 + 'task note\n* Phase\n' + N4 + 'ph note\n' + S + 'A step\n' + N6 + 'step note'), out);
    assert.ok(!out.includes('> '), 'no quote mark anywhere');
  });
  ok('plain text: a description keeps every character (no _…_ wrap, inner underscores stay) — E1', () => {
    const t = { title: 'Bank file', priority: null, dueText: null, notes: ['* الاستحقاقات ← BankFile_OtherEarning'],
      subs: [{ t: 'Export', done: false, p: null, n: ['use a_b and c_d'] }], lines: [] };
    assert.strictEqual(taskText(t, 'text'), '# Bank file\n' + N2 + '* الاستحقاقات ← BankFile_OtherEarning\n* Export\n' + N4 + 'use a_b and c_d');
  });
  ok('day filter: a dropped done sub takes its description along (it never lands under the sub above)', () => {
    const t = { title: 'Ship', priority: null, dueText: null, notes: [],
      subs: [{ t: 'First', done: false, n: [] }, { t: 'Done sub', done: true, n: ['gone note'] }, { t: 'Live sub', done: false, n: [] }],
      lines: ['- [ ] Ship', '\t- [ ] First', '\t- [x] Done sub', '\t\tgone note', '\t- [ ] Live sub'] };
    const tr = trimTask(t, { day: dayRange(new Date(2026, 10, 4)) });
    assert.deepStrictEqual(tr.lines, ['- [ ] Ship', '\t- [ ] First', '\t- [ ] Live sub']);
  });
}

console.log('share — image link lines never show (E2a, owner 2026-11-12)');
{
  const dir = 'C:\\Users\\Me X\\AppData\\Roaming\\todos-island\\images';
  ok('Markdown: a task image line and a sub image line are dropped, the rest of the block byte-identical', () => {
    const withImg = { title: 'Fix the sync bug', priority: null, dueText: null, notes: [], subs: [{ t: 'Add a test', done: false, p: null }],
      lines: ['- [ ] Fix the sync bug', '\t' + IMG.imageLine('img-aaa111', dir), '\tsometimes fails', '\t- [ ] Add a test', '\t\t' + IMG.imageLine('img-bbb222', dir)] };
    const without = { title: 'Fix the sync bug', priority: null, dueText: null, notes: [], subs: [{ t: 'Add a test', done: false, p: null }],
      lines: ['- [ ] Fix the sync bug', '\tsometimes fails', '\t- [ ] Add a test'] };
    const a = buildShare({ groups: [{ name: 'Work', now: [withImg] }], fmt: 'md', date: '12 Nov' });
    const b = buildShare({ groups: [{ name: 'Work', now: [without] }], fmt: 'md', date: '12 Nov' });
    assert.strictEqual(a, b);
    assert.ok(!a.includes('🖼') && !a.includes('img-aaa111') && !a.includes('img-bbb222'), a);
  });
  ok('plain text: an image line in the notes and in a sub\'s description never shows', () => {
    const t = { title: 'Fix the sync bug', priority: null, dueText: null,
      notes: ['sometimes fails', IMG.imageLine('img-aaa111', dir)],
      subs: [{ t: 'Add a test', done: false, p: null, n: [IMG.imageLine('img-bbb222', dir), 'sub note'] }], lines: [] };
    const out = buildShare({ groups: [{ name: 'Work', now: [t] }], fmt: 'text', date: '12 Nov' });
    assert.ok(!out.includes('🖼') && !out.includes('img-aaa111') && !out.includes('img-bbb222'), out);
    assert.ok(out.includes(N2 + 'sometimes fails') && out.includes('* Add a test') && out.includes(N4 + 'sub note'), out);
  });
}

console.log('share — Markdown can carry the images (Q6, owner 2026-11-21: Export only)');
{
  const dir = 'C:\\Users\\Me X\\AppData\\Roaming\\todos-island\\images';
  const t = { title: 'T', priority: null, dueText: null, notes: [], subs: [{ t: 's', done: false, p: null }],
    lines: ['- [ ] T', '\t- [ ] s', '\t\t' + IMG.imageLine('img-abc123', dir)] };
  ok('no imgDir: the image line is still dropped from md (E2a unchanged)', () => {
    const out = buildShare({ groups: [{ name: 'Work', open: [t] }], fmt: 'md', date: '21 Nov' });
    assert.ok(!out.includes('🖼') && !out.includes('img-abc123') && out.includes('\t- [ ] s'), out);
  });
  ok('imgDir "{{images}}": the link sits right under its subtask, keeping its indent', () => {
    const out = buildShare({ groups: [{ name: 'Work', open: [t] }], fmt: 'md', date: '21 Nov', imgDir: '{{images}}' });
    assert.ok(out.includes('- [ ] T\n\t- [ ] s\n\t\t![🖼 img-abc123]({{images}}/img-abc123.png)'), out);
  });
  ok('subs off: the subtask\'s image is gone with it', () => {
    const out = buildShare({ groups: [{ name: 'Work', open: [t] }], fmt: 'md', date: '21 Nov', imgDir: '{{images}}', withSubs: 'off' });
    assert.ok(!out.includes('img-abc123') && out.includes('- [ ] T'), out);
  });
  ok('plain text never shows it, even with imgDir', () => {
    const out = buildShare({ groups: [{ name: 'Work', open: [t] }], fmt: 'text', date: '21 Nov', imgDir: '{{images}}' });
    assert.ok(!out.includes('🖼') && !out.includes('img-abc123'), out);
  });
}

ok('taskText md + imgDir: one task keeps its image link under its subtask; text never shows it', () => {
  const t1 = { title: 'T', isDone: false, subs: [{ t: 's', done: false }], lines: ['- [ ] T', '\t- [ ] s', '\t\t' + IMG.imageLine('img-abc123', 'C:\\x')] };
  assert.strictEqual(taskText(t1, 'md', { imgDir: '{{images}}' }), '- [ ] T\n\t- [ ] s\n\t\t![🖼 img-abc123]({{images}}/img-abc123.png)\n');
  assert.strictEqual(taskText(t1, 'md'), '- [ ] T\n\t- [ ] s\n');
  assert.ok(!/img-abc123/.test(taskText(t1, 'text', { imgDir: '{{images}}' })));
});

console.log(`\nshare: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
