// The rules of the app, as pure functions. No DOM, no storage, no clock of its own.
//
// doc    = what belongs to the person, and will sync later:
//   items  confessions      { id, text, ref, made, updatedAt, gone }
//   said   each time spoken { id, item, at, updatedAt, gone }
//   focus  Today            { slots: [item id | null, ...], updatedAt }
// device = what stays on this device:
//   reminders [{ id, time: 'HH:MM', days: [Mon..Sun booleans], on, since }], text
//
// Removed records stay behind as blank markers (gone: true), so a merge never brings them back.

import { DEFAULT_SLOTS, DEFAULT_TEXT, MAX_SLOTS } from './config.js';

const DAY = 86_400_000;
const EARLIEST = Date.UTC(2000, 0, 1);
export const MAX_TEXT = 2000;
export const MAX_REF = 200;

export const newDoc = () => ({ items: [], said: [], focus: { slots: Array(DEFAULT_SLOTS).fill(null), updatedAt: 0 } });
export const newDevice = () => ({ reminders: [], text: DEFAULT_TEXT });

const uid = () => crypto.randomUUID();
const bump = (rec, now) => Math.max(now, (rec.updatedAt ?? 0) + 1);
const change = (list, id, fields, now) =>
  list.map((r) => (r.id === id ? { ...r, ...fields, updatedAt: bump(r, now) } : r));
const withSlots = (doc, slots, now) => ({ ...doc, focus: { slots, updatedAt: bump(doc.focus, now) } });

// ---------- confessions

export const liveItems = (doc) => doc.items.filter((x) => !x.gone);
export const getItem = (doc, id) => doc.items.find((x) => x.id === id && !x.gone) ?? null;

/** A new confession goes straight into Today when there is an open place. */
export function addItem(doc, { text, ref = '' }, now, id = uid()) {
  const item = { id, text, ref, made: now, updatedAt: now, gone: false };
  const next = { ...doc, items: [...doc.items, item] };
  const open = slotsOf(doc).indexOf(null);
  return { doc: open < 0 ? next : setSlot(next, open, id, now), id, slot: open };
}

export const editItem = (doc, id, { text, ref }, now) => ({ ...doc, items: change(doc.items, id, { text, ref }, now) });

/** Deleting a confession deletes its history too. */
export function deleteItem(doc, id, now) {
  const slots = slotsOf(doc);
  const next = {
    ...doc,
    items: change(doc.items, id, { text: '', ref: '', gone: true }, now),
    said: doc.said.map((s) => (s.item === id && !s.gone ? { ...s, gone: true, updatedAt: bump(s, now) } : s)),
  };
  return slots.includes(id) ? withSlots(next, slots.map((s) => (s === id ? null : s)), now) : next;
}

// ---------- Today

/** The places in Today. A place whose confession no longer exists counts as open. */
export const slotsOf = (doc) => doc.focus.slots.map((id) => (id && getItem(doc, id) ? id : null));
export const setSlot = (doc, i, id, now) =>
  withSlots(doc, slotsOf(doc).map((s, k) => (k === i ? id : s === id ? null : s)), now);
export const addSlot = (doc, now) => (doc.focus.slots.length < MAX_SLOTS ? withSlots(doc, [...slotsOf(doc), null], now) : doc);
export const removeSlot = (doc, i, now) =>
  doc.focus.slots.length > 1 ? withSlots(doc, slotsOf(doc).filter((_, k) => k !== i), now) : doc;

/** Does the search text appear in the words or the reference? */
export const matches = (x, q) => `${x.text} ${x.ref}`.toLowerCase().includes(q.trim().toLowerCase());

/** Confessions not in Today, least recently spoken first. */
export function resting(doc) {
  const inFocus = new Set(slotsOf(doc));
  const stats = statsOf(doc);
  const last = (x) => stats.get(x.id)?.last ?? 0;
  return liveItems(doc).filter((x) => !inFocus.has(x.id)).sort((a, b) => last(a) - last(b) || a.made - b.made);
}

/** A random confession that is not in Today. Squaring the roll favours the ones not spoken recently. */
export function surprise(doc, random = Math.random) {
  const list = resting(doc);
  return list.length ? list[Math.floor(random() ** 2 * list.length)].id : null;
}

// ---------- speaking

/** Map of confession id -> { count, last }. */
export function statsOf(doc) {
  const m = new Map();
  for (const s of doc.said) {
    if (s.gone) continue;
    const x = m.get(s.item) ?? { count: 0, last: 0 };
    m.set(s.item, { count: x.count + 1, last: Math.max(x.last, s.at) });
  }
  return m;
}

export const speak = (doc, item, now, id = uid()) => ({
  ...doc,
  said: [...doc.said, { id, item, at: now, updatedAt: now, gone: false }],
});
/** Take back what was marked in this round. */
export const unspeak = (doc, item, since, now) => ({
  ...doc,
  said: doc.said.map((s) => (s.item === item && !s.gone && s.at >= since ? { ...s, gone: true, updatedAt: bump(s, now) } : s)),
});
export const spokenSince = (doc, since) => new Set(doc.said.filter((s) => !s.gone && s.at >= since).map((s) => s.item));

// ---------- reminders and rounds

const weekday = (date) => (date.getDay() + 6) % 7; // Monday = 0
const atTime = (now, addDays, time) => {
  const [h, m] = time.split(':').map(Number);
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + addDays, h, m);
};

/**
 * When the current round began: midnight, or the latest reminder since then.
 * A reminder only counts from the moment it was set (`since`), so adding one for
 * earlier today does not wipe what was already spoken.
 */
export function roundStart(reminders, now) {
  const d = new Date(now);
  let start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  for (const r of reminders) {
    const t = atTime(now, 0, r.time);
    if (r.on && r.days[weekday(t)] && t <= now && t >= (r.since ?? 0) && t > start) start = t.getTime();
  }
  return start;
}

/** The next time a reminder goes off, or null. */
export function nextReminder(reminders, now) {
  let best = null;
  for (const r of reminders) {
    if (!r.on) continue;
    for (let i = 0; i <= 7; i++) {
      const t = atTime(now, i, r.time);
      if (t <= now || !r.days[weekday(t)]) continue;
      if (!best || t < best) best = t;
      break;
    }
  }
  return best;
}

export const newReminder = (now, id = uid()) => ({ id, time: '07:00', days: Array(7).fill(true), on: true, since: now });

/** One weekly alarm per reminder and weekday. Two reminders at the same moment give one alarm. */
export function alarmsFor(reminders) {
  const seen = new Map();
  for (const r of reminders) {
    if (!r.on) continue;
    const [hour, minute] = r.time.split(':').map(Number);
    r.days.forEach((on, i) => {
      // Android counts Sunday as 1. The id is the minute of the week, so it is stable and unique.
      if (on) seen.set(i * 1440 + hour * 60 + minute + 1, { weekday: ((i + 1) % 7) + 1, hour, minute, second: 0 });
    });
  }
  return [...seen].map(([id, on]) => ({ id, on }));
}

// ---------- undo

/** Go back to `prev`, written as new edits so that an undo also wins when devices merge. */
export function revert(cur, prev, now) {
  const back = (a, b) => {
    const old = new Map(b.map((r) => [r.id, r]));
    return a.map((r) => {
      const o = old.get(r.id);
      if (o === r) return r;
      return o ? { ...o, updatedAt: bump(r, now) } : { ...r, gone: true, updatedAt: bump(r, now) };
    });
  };
  return {
    items: back(cur.items, prev.items),
    said: back(cur.said, prev.said),
    focus: cur.focus === prev.focus ? cur.focus : { slots: prev.focus.slots, updatedAt: bump(cur.focus, now) },
  };
}

// ---------- export, import and merge: the latest edit of each record wins

const newer = (x, y) => x.updatedAt > y.updatedAt || (x.updatedAt === y.updatedAt && x.gone && !y.gone);
function mergeList(a, b) {
  const byId = new Map(a.map((r) => [r.id, r]));
  for (const r of b) if (!byId.has(r.id) || newer(r, byId.get(r.id))) byId.set(r.id, r);
  return [...byId.values()];
}
export const mergeDocs = (a, b) => ({
  items: mergeList(a.items, b.items),
  said: mergeList(a.said, b.said),
  focus: b.focus.updatedAt > a.focus.updatedAt ? b.focus : a.focus,
});

/** Do both hold the same records in the same state? */
export function sameDocs(a, b) {
  const same = (x, y) => {
    const byId = new Map(x.map((r) => [r.id, r]));
    return x.length === y.length && y.every((r) => byId.get(r.id)?.updatedAt === r.updatedAt && byId.get(r.id).gone === r.gone);
  };
  return same(a.items, b.items) && same(a.said, b.said) && a.focus.updatedAt === b.focus.updatedAt
    && JSON.stringify(a.focus.slots) === JSON.stringify(b.focus.slots);
}

/** What goes to Drive: like an export, but with the markers of deleted records. */
export const syncFile = (doc, now) => ({ app: 'homologo', version: 1, savedAt: new Date(now).toISOString(), ...doc });

export const exportDoc = (doc, now) => ({
  app: 'homologo',
  version: 1,
  savedAt: new Date(now).toISOString(),
  items: liveItems(doc),
  said: doc.said.filter((s) => !s.gone),
  focus: { ...doc.focus, slots: slotsOf(doc) },
});

/** Check a file from outside. Returns a clean doc, or null when it is not a HomoLogo file. */
export function readDoc(raw, now) {
  if (raw?.app !== 'homologo' || !Array.isArray(raw.items) || !Array.isArray(raw.said)) return null;
  const okId = (s) => typeof s === 'string' && /^[\w-]{1,100}$/.test(s);
  const okTime = (t) => Number.isFinite(t) && t >= EARLIEST && t <= now + DAY;
  const items = [];
  for (const x of raw.items) {
    if (!okId(x?.id) || !okTime(x.made)) continue;
    const gone = x.gone === true;
    const text = typeof x.text === 'string' ? x.text.trim().slice(0, MAX_TEXT) : '';
    if (!gone && !text) continue;
    items.push({
      id: x.id,
      text: gone ? '' : text,
      ref: gone || typeof x.ref !== 'string' ? '' : x.ref.trim().slice(0, MAX_REF),
      made: x.made,
      updatedAt: okTime(x.updatedAt) ? x.updatedAt : x.made,
      gone,
    });
  }
  const said = raw.said
    .filter((s) => okId(s?.id) && okId(s.item) && okTime(s.at))
    .map((s) => ({ id: s.id, item: s.item, at: s.at, updatedAt: okTime(s.updatedAt) ? s.updatedAt : s.at, gone: s.gone === true }));
  const slots = Array.isArray(raw.focus?.slots) ? raw.focus.slots.slice(0, MAX_SLOTS).map((s) => (okId(s) ? s : null)) : [];
  return {
    items,
    said,
    focus: slots.length ? { slots, updatedAt: okTime(raw.focus.updatedAt) ? raw.focus.updatedAt : 0 } : newDoc().focus,
  };
}

/** Is version a newer than version b? ("1.2.0", with or without a leading v) */
export function isNewer(a, b) {
  const p = (v) => String(v).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
