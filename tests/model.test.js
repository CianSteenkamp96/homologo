import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as m from '../www/js/model.js';
import { APP_VERSION } from '../www/js/config.js';

// 2026-12-23 is a Wednesday. Local times throughout.
const at = (h, min = 0, d = 23) => new Date(2026, 11, d, h, min).getTime();
const all = Array(7).fill(true);
const rem = (time, o = {}) => ({ id: time, time, days: all, on: true, since: 0, ...o });
const make = (n, now = at(6)) => {
  let doc = m.newDoc();
  for (let i = 1; i <= n; i++) doc = m.addItem(doc, { text: `c${i}` }, now + i, `c${i}`).doc;
  return doc;
};

test('version is the same everywhere', () => {
  assert.equal(APP_VERSION, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
});

test('starts empty, with three open places', () => {
  assert.deepEqual(m.liveItems(m.newDoc()), []);
  assert.deepEqual(m.slotsOf(m.newDoc()), [null, null, null]);
});

test('new confessions fill Today first, then go to the library', () => {
  const doc = make(5);
  assert.deepEqual(m.slotsOf(doc), ['c1', 'c2', 'c3']);
  assert.deepEqual(m.resting(doc).map((x) => x.id), ['c4', 'c5']);
});

test('swap, dismiss and moving within Today', () => {
  let doc = m.setSlot(make(5), 1, 'c4', at(8));
  assert.deepEqual(m.slotsOf(doc), ['c1', 'c4', 'c3']);
  doc = m.setSlot(doc, 0, null, at(8));
  assert.deepEqual(m.slotsOf(doc), [null, 'c4', 'c3']);
  doc = m.setSlot(doc, 0, 'c3', at(8));
  assert.deepEqual(m.slotsOf(doc), ['c3', 'c4', null], 'never in two places');
});

test('search looks in the words and the reference', () => {
  const x = { text: 'The Lord is my shepherd', ref: 'Ps 23:1' };
  for (const q of ['', ' SHEPHERD ', 'ps 23']) assert.equal(m.matches(x, q), true);
  assert.equal(m.matches(x, 'mercy'), false);
});

test('surprise never picks from Today and favours the least recently spoken', () => {
  let doc = make(6);
  doc = m.speak(doc, 'c4', at(7));
  assert.equal(m.surprise(doc, () => 0), 'c5');
  assert.equal(m.surprise(doc, () => 0.999), 'c4');
  const hits = {};
  for (let i = 0; i < 1000; i++) {
    const id = m.surprise(doc, () => i / 1000);
    hits[id] = (hits[id] ?? 0) + 1;
  }
  assert.ok(hits.c5 > hits.c6 && hits.c6 > hits.c4);
  assert.equal(m.surprise(make(3)), null);
});

test('number of places: grows with an open one, shrinks by the chosen one, stays within 1 and 20', () => {
  let doc = m.addSlot(make(3), at(8));
  assert.deepEqual(m.slotsOf(doc), ['c1', 'c2', 'c3', null]);
  doc = m.removeSlot(doc, 0, at(8));
  assert.deepEqual(m.slotsOf(doc), ['c2', 'c3', null]);
  for (let i = 0; i < 5; i++) doc = m.removeSlot(doc, 0, at(8));
  assert.equal(m.slotsOf(doc).length, 1);
  for (let i = 0; i < 40; i++) doc = m.addSlot(doc, at(8));
  assert.equal(m.slotsOf(doc).length, 20);
});

test('a round starts at midnight and at every reminder', () => {
  const r = [rem('07:00'), rem('20:00')];
  assert.equal(m.roundStart(r, at(6)), at(0));
  assert.equal(m.roundStart(r, at(7)), at(7));
  assert.equal(m.roundStart(r, at(19, 59)), at(7));
  assert.equal(m.roundStart(r, at(23)), at(20));
  assert.equal(m.roundStart([], at(23)), at(0));
});

test('a reminder that is off, on another day, or set later does not start a round', () => {
  const thursday = all.map((_, i) => i === 3);
  assert.equal(m.roundStart([rem('07:00', { on: false })], at(9)), at(0));
  assert.equal(m.roundStart([rem('07:00', { days: thursday })], at(9)), at(0));
  assert.equal(m.roundStart([rem('07:00', { days: thursday })], at(9, 0, 24)), at(7, 0, 24));
  assert.equal(m.roundStart([rem('07:00', { since: at(8) })], at(9)), at(0));
});

test('the second reminder makes every card ready again, and both rounds count', () => {
  const r = [rem('07:00'), rem('20:00')];
  let doc = m.speak(make(3), 'c1', at(7, 5));
  assert.ok(m.spokenSince(doc, m.roundStart(r, at(12))).has('c1'));
  assert.equal(m.spokenSince(doc, m.roundStart(r, at(20))).size, 0);
  doc = m.speak(doc, 'c1', at(20, 5));
  assert.deepEqual(m.statsOf(doc).get('c1'), { count: 2, last: at(20, 5) });
  doc = m.unspeak(doc, 'c1', m.roundStart(r, at(21)), at(21));
  assert.deepEqual(m.statsOf(doc).get('c1'), { count: 1, last: at(7, 5) }, 'only this round is taken back');
});

test('next reminder', () => {
  const r = [rem('07:00'), rem('20:00', { days: [true, true, true, true, true, false, false] })];
  assert.equal(+m.nextReminder(r, at(12)), at(20));
  assert.equal(+m.nextReminder(r, at(20)), at(7, 0, 24));
  assert.equal(+m.nextReminder([rem('07:00', { days: all.map((_, i) => i === 2) })], at(8)), at(7, 0, 30), 'same weekday next week');
  assert.equal(m.nextReminder([rem('07:00', { on: false })], at(8)), null);
});

test('alarms use Android weekdays and never collide', () => {
  const sun = all.map((_, i) => i === 6);
  assert.deepEqual(m.alarmsFor([rem('07:30', { days: sun })]).map((a) => a.on), [{ weekday: 1, hour: 7, minute: 30, second: 0 }]);
  const list = m.alarmsFor([rem('07:00'), rem('20:00'), rem('07:00', { id: 'twin' }), rem('09:00', { on: false })]);
  assert.equal(list.length, 14);
  assert.equal(new Set(list.map((a) => a.id)).size, 14);
  assert.ok(list.every((a) => a.id > 0));
});

test('deleting removes the words, the history and the place in Today; undo brings all back', () => {
  const before = m.speak(make(4), 'c2', at(7));
  const after = m.deleteItem(before, 'c2', at(8));
  assert.equal(m.getItem(after, 'c2'), null);
  assert.equal(after.items.find((x) => x.id === 'c2').text, '');
  assert.equal(m.statsOf(after).has('c2'), false);
  assert.deepEqual(m.slotsOf(after), ['c1', null, 'c3']);
  const back = m.revert(after, before, at(8, 1));
  assert.equal(m.getItem(back, 'c2').text, 'c2');
  assert.equal(m.statsOf(back).get('c2').count, 1);
  assert.deepEqual(m.slotsOf(back), ['c1', 'c2', 'c3']);
  assert.equal(m.getItem(m.mergeDocs(after, back), 'c2').text, 'c2', 'the undo wins a merge');
});

test('undo of a new confession removes it', () => {
  const before = make(2);
  const { doc } = m.addItem(before, { text: 'new' }, at(8), 'n');
  const back = m.revert(doc, before, at(8, 1));
  assert.equal(m.getItem(back, 'n'), null);
  assert.deepEqual(m.slotsOf(back), ['c1', 'c2', null]);
});

test('export and import give the same confessions, and importing twice changes nothing', () => {
  const doc = m.speak(make(4), 'c1', at(7));
  const file = JSON.parse(JSON.stringify(m.exportDoc(doc, at(9))));
  const once = m.mergeDocs(m.newDoc(), m.readDoc(file, at(9)));
  assert.deepEqual(m.liveItems(once), m.liveItems(doc));
  assert.deepEqual(m.slotsOf(once), m.slotsOf(doc));
  assert.equal(m.statsOf(once).get('c1').count, 1);
  assert.deepEqual(m.mergeDocs(once, m.readDoc(file, at(9))), once);
});

test('a broken or foreign file is refused or cleaned', () => {
  for (const bad of [null, {}, [], 'x', { app: 'gaindrain', items: [], said: [] }]) assert.equal(m.readDoc(bad, at(9)), null);
  const doc = m.readDoc({
    app: 'homologo',
    items: [{ id: '<b>', text: 'x', made: at(1) }, { id: 'ok', text: ' hi ', ref: 5, made: at(1), updatedAt: 9e15 }, { id: 'blank', text: ' ', made: at(1) }, null],
    said: [{ id: 's', item: 'ok', at: 'soon' }, null],
    focus: { slots: ['ok', { a: 1 }] },
  }, at(9));
  assert.deepEqual(doc.items, [{ id: 'ok', text: 'hi', ref: '', made: at(1), updatedAt: at(1), gone: false }]);
  assert.deepEqual(doc.said, []);
  assert.deepEqual(doc.focus.slots, ['ok', null]);
});

test('version comparison', () => {
  assert.ok(m.isNewer('v1.10.0', '1.9.9'));
  assert.ok(!m.isNewer('1.0.0', '1.0.0'));
  assert.ok(!m.isNewer('0.9', '1.0.0'));
});
