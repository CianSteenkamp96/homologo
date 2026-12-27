import { APP_VERSION, DEFAULT_TEXT, MAX_SLOTS, REPO } from './config.js';
import * as m from './model.js';
import * as store from './store.js';
import * as native from './native.js';
import * as drive from './drive.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const DAY = 86_400_000;
const PRIVACY = 'https://ciansteenkamp96.github.io/homologo/privacy.html';
const now = () => Date.now();

// What is on screen. The confessions themselves live in the store.
const ui = { tab: 'today', cur: 0, q: '', sort: 'new', perm: 'granted', update: null, updating: null };
let round = 0; // when the current round began
let undoTo = null;
let toastTimer, moveOn;
let pendingStart = () => {};

// ---------- small helpers

/** h('p', { class: 'x', 'data-i': 1 }, 'text', child): text is always text, never markup. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'value') el.value = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
const svg = (markup) => {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstChild;
};
const PATHS = {
  today: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
  library: 'M5 4h4v16H5zM9 4h4v16H9zM13.5 5l4-1 3.5 15-4 1z',
  settings: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  plus: 'M12 5v14M5 12h14',
  swap: 'M4 8h14l-3-3M20 16H6l3 3',
  dice: 'M5 5h14v14H5zM9 9v.01M15 15v.01M12 12v.01M15 9v.01M9 15v.01',
  list: 'M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01',
  out: 'M6 12h12',
  pen: 'M4 20l1-4L16 5l3 3L8 19z',
  x: 'M6 6l12 12M18 6 6 18',
};
const icon = (n) =>
  svg(`<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[n]}"/></svg>`);
const hills = () =>
  svg('<svg class="hills" viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true"><path class="far" d="M0 92C70 40 130 48 200 84s130 26 200-24v200H0z"/><path class="near" d="M0 128c90-46 170-34 240-6s110 14 160-12v150H0z"/></svg>');

const btn = (label, action, props = {}) => h('button', { type: 'button', 'data-do': action, ...props }, label);
const iconBtn = (name, label, action, props = {}) => btn(icon(name), action, { class: 'ic', 'aria-label': label, ...props });
const clock = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);

function history(id, stats) {
  const s = stats.get(id);
  if (!s) return 'Not spoken yet';
  const d = Math.round((dayStart(now()) - dayStart(s.last)) / DAY);
  const last = d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 7 ? `on ${new Date(s.last).toLocaleDateString('en', { weekday: 'long' })}` : `${d} days ago`;
  return `Spoken ${s.count === 1 ? 'once' : `${s.count} times`}, last ${last}`;
}
function nextText() {
  const t = native.isApp && ui.perm === 'granted' ? m.nextReminder(store.device.reminders, now()) : null;
  if (!t) return 'That’s all for now.';
  const d = Math.round((dayStart(t) - dayStart(now())) / DAY);
  const day = d < 1 ? 'today' : d < 2 ? 'tomorrow' : t.toLocaleDateString('en', { weekday: 'long' });
  return `That’s all for now. Next reminder ${day} at ${clock(t)}.`;
}
const fontSize = (t) => (t.length > 150 ? 21 : t.length > 85 ? 26 : t.length > 62 ? 30 : 34);
const speakTime = (t) => Math.max(1400, Math.min(4500, t.length * 26));
// Rounds follow the reminders only where reminders can go off.
const currentRound = () => m.roundStart(native.isApp ? store.device.reminders : [], now());
const spoken = () => m.spokenSince(store.doc, round);

// ---------- screens

const header = (title, sub, add = true) =>
  h('header', {}, h('div', {}, h('h1', {}, title), sub === null ? null : h('p', { id: 'stat' }, sub)), add ? iconBtn('plus', 'Write a new confession', 'new') : null);

const openPlace = (i) =>
  h('div', { class: 'hole' },
    h('p', {}, 'This place is open.'),
    h('div', {},
      m.resting(store.doc).length ? [btn('Choose one', 'pick', { class: 'ghost', 'data-i': i }), btn('Surprise me', 'surprise', { class: 'ghost', 'data-i': i })] : null,
      btn('Write one', 'new', { class: 'ghost' })));

function todayScreen() {
  if (!m.liveItems(store.doc).length) {
    return [h('div', { class: 'empty' },
      h('h1', {}, 'HomoLogo'),
      h('p', {}, 'To speak the same thing. Write down what God has said, in your own words, then say it out loud each day.'),
      btn('Write your first confession', 'new', { class: 'main' }))];
  }
  const slots = m.slotsOf(store.doc);
  return [
    header('Today', ''),
    h('div', { id: 'pan' }, slots.map((id, i) => {
      const x = id && m.getItem(store.doc, id);
      return h('section', {
        class: x && x.text.length > 150 ? 'day long' : 'day',
        'data-id': id ?? '',
        style: `--dur:${x ? speakTime(x.text) : 0}ms`,
        'aria-label': `Confession ${i + 1} of ${slots.length}`,
      },
      h('div', { class: 'sun' }), hills(),
      h('div', { class: 'txt' }, x ? [h('p', { class: 'say', style: `font-size:${fontSize(x.text)}px` }, h('span', {}, x.text)), x.ref ? h('p', { class: 'ref' }, x.ref) : null] : openPlace(i)),
      h('div', { class: 'act' }, x ? [btn('Spoken', 'speak', { class: 'main', 'data-i': i }), iconBtn('swap', 'Swap or edit this confession', 'swap', { 'data-i': i })] : null));
    })),
    slots.length > 1 ? h('div', { class: 'dots' }, slots.map((_, i) => btn(h('i'), 'go', { 'data-i': i, 'aria-label': `Go to confession ${i + 1}` }))) : null,
  ];
}

function libraryRows() {
  const stats = m.statsOf(store.doc);
  const inToday = new Set(m.slotsOf(store.doc));
  const last = (x) => stats.get(x.id)?.last ?? 0;
  const all = m.liveItems(store.doc);
  const list = all
    .filter((x) => m.matches(x, ui.q))
    .sort((a, b) => (ui.sort === 'new' ? b.made - a.made : last(a) - last(b) || a.made - b.made));
  if (!list.length) return [none(all.length ? NO_MATCH : 'Your library is empty. Write your first confession with the plus button.')];
  return list.map((x) => row(x, stats, 'edit', { 'data-id': x.id }, inToday.has(x.id)));
}
/** What can go into place i of Today, narrowed by the search. */
function choiceRows(i, q) {
  const stats = m.statsOf(store.doc);
  const list = m.resting(store.doc).filter((x) => m.matches(x, q));
  return list.length ? list.map((x) => row(x, stats, 'take', { 'data-i': i, 'data-id': x.id })) : [none(NO_MATCH)];
}
const NO_MATCH = 'No confession matches that.';
const none = (text) => h('p', { class: 'hint', style: 'padding:24px 0' }, text);
const row = (x, stats, action, props, today = false) =>
  btn([h('span', { class: 'say' }, x.text), h('small', {}, h('span', {}, `${x.ref ? `${x.ref} · ` : ''}${history(x.id, stats)}`), today ? h('span', { class: 'tag' }, 'Today') : null)], action, { class: 'row', ...props });

function libraryScreen() {
  const n = m.liveItems(store.doc).length;
  return [
    header('Library', `${n} confession${n === 1 ? '' : 's'}`),
    h('div', { class: 'scr' },
      h('div', { class: 'find' },
        h('input', { class: 'f', id: 'q', type: 'search', placeholder: 'Search', 'aria-label': 'Search', value: ui.q }),
        h('select', { class: 'f', id: 'sort', 'aria-label': 'Sort' },
          h('option', { value: 'new', selected: ui.sort === 'new' }, 'Newest'),
          h('option', { value: 'old', selected: ui.sort === 'old' }, 'Least recent'))),
      h('div', { id: 'list' }, libraryRows())),
  ];
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function reminderSettings() {
  if (!native.isApp) return [h('p', { class: 'hint' }, 'Reminders need the Android app. ', h('a', { href: '../' }, 'Get it here'), '.')];
  const { reminders, text } = store.device;
  const blocked = ui.perm !== 'granted' && reminders.some((r) => r.on);
  return [
    blocked ? h('div', { class: 'box warn' }, h('p', {}, 'Android is blocking these reminders. Allow notifications for HomoLogo in your phone’s settings.'), btn('Ask again', 'allow', { class: 'ghost' })) : null,
    reminders.map((r) => h('div', { class: 'box' },
      h('div', { class: 'set' },
        h('input', { type: 'time', 'data-time': r.id, value: r.time, 'aria-label': 'Reminder time' }),
        btn('', 'remOn', { class: 'sw', role: 'switch', 'aria-checked': String(r.on), 'aria-label': `Reminder at ${r.time}`, 'data-id': r.id }),
        iconBtn('x', `Remove the reminder at ${r.time}`, 'remDel', { 'data-id': r.id })),
      h('div', { class: 'days' }, DAYS.map((d, i) => btn(d, 'remDay', { 'data-id': r.id, 'data-i': i, 'aria-pressed': String(r.days[i]) }))))),
    btn('Add a reminder', 'remAdd', { class: 'ghost' }),
    h('p', { class: 'hint' }, 'Each reminder starts a fresh round, so every confession is ready to speak again.'),
    h('h2', {}, 'Reminder text'),
    h('input', { class: 'f', id: 'text', maxlength: 80, 'aria-label': 'Reminder text', placeholder: DEFAULT_TEXT, value: text }),
  ];
}
function syncSettings() {
  if (!drive.configured) return null;
  const { email, status, error, last } = drive.state;
  if (!email) {
    return [
      h('h2', {}, 'Sync'),
      btn('Sign in with Google', 'signIn', { class: 'ghost' }),
      h('p', { class: 'hint' }, 'Keeps your confessions the same on all your devices, through your own Google Drive. The app can only see its own hidden file there. ', h('a', { href: PRIVACY, target: '_blank', rel: 'noopener' }, 'Privacy')),
    ];
  }
  const text = {
    syncing: 'Syncing…',
    tap: 'Paused. Google wants you to confirm that it’s you.',
    error: error || 'The last sync did not work.',
    idle: last ? `Synced ${dayStart(last) === dayStart(now()) ? `at ${clock(new Date(last))}` : `on ${new Date(last).toLocaleDateString('en', { day: 'numeric', month: 'long' })}`}` : 'Not synced yet',
  }[status];
  return [
    h('h2', {}, 'Sync'),
    h('div', { class: 'box warn' },
      h('div', {}, h('div', { style: 'overflow-wrap:anywhere' }, email), h('p', { class: 'hint', id: 'sync' }, text)),
      h('div', { class: 'btns' }, btn(status === 'tap' ? 'Continue' : 'Sync now', 'syncNow', { class: 'ghost' }), btn('Sign out', 'signOut'))),
  ];
}
const UPDATE_HINT = 'The app closes to finish. Open it again afterwards; everything stays as it is.';
const settingsScreen = () => [
  header('Settings', null, false),
  h('div', { class: 'scr' },
    ui.update ? h('div', { class: 'box warn' },
      h('div', {}, h('p', {}, `Version ${ui.update} is ready.`), h('p', { class: 'hint', id: 'updating' }, ui.updating ?? UPDATE_HINT)),
      btn('Update', 'update', { class: 'ghost', disabled: ui.updating !== null })) : null,
    h('h2', {}, 'Today'),
    h('div', { class: 'set' },
      h('div', {}, 'Confessions in focus', h('p', { class: 'hint' }, 'They stay until you swap them.')),
      h('div', { class: 'step' },
        btn('−', 'less', { class: 'ic', 'aria-label': 'Fewer', disabled: store.doc.focus.slots.length <= 1 }),
        h('b', { id: 'count' }, String(store.doc.focus.slots.length)),
        btn('+', 'more', { class: 'ic', 'aria-label': 'More', disabled: store.doc.focus.slots.length >= MAX_SLOTS }))),
    h('h2', {}, 'Reminders'),
    reminderSettings(),
    syncSettings(),
    h('h2', {}, 'Backup'),
    h('div', { class: 'btns' }, btn('Export', 'export', { class: 'ghost' }), btn('Import', 'import', { class: 'ghost' })),
    h('input', { type: 'file', id: 'file', accept: '.json,application/json', hidden: true }),
    h('p', { class: 'hint' }, drive.state.email ? 'You can also export a copy to keep yourself.' : 'Your confessions are kept only on this device. Export a copy now and then, or to move them to another one.'),
    h('p', { class: 'hint' }, `HomoLogo ${APP_VERSION}`),
    native.isApp && !ui.update ? btn('Check for updates', 'checkUpdate', { class: 'ghost' }) : null),
];

/** Is sync waiting for the person? Then the Settings tab gets a dot. */
const needsLook = () => drive.configured && drive.state.status === 'tap';
const SCREENS = { today: todayScreen, library: libraryScreen, settings: settingsScreen };
function render() {
  clearTimeout(moveOn);
  const main = $('#main');
  const scroll = main.className === ui.tab ? $('.scr')?.scrollTop : 0;
  main.className = `${ui.tab} still`;
  main.replaceChildren(...SCREENS[ui.tab]().filter(Boolean));
  if (scroll) $('.scr').scrollTop = scroll;
  $('#nav').replaceChildren(...Object.keys(SCREENS).map((t) =>
    h('button', { type: 'button', 'data-tab': t, 'aria-current': ui.tab === t ? 'page' : null, class: t === 'settings' && (ui.update || needsLook()) ? 'new' : null }, icon(t), t[0].toUpperCase() + t.slice(1))));
  const pan = $('#pan');
  if (pan) {
    ui.cur = Math.min(ui.cur, m.slotsOf(store.doc).length - 1);
    pan.scrollLeft = ui.cur * pan.clientWidth;
    pan.addEventListener('scroll', () => {
      const c = Math.round(pan.scrollLeft / pan.clientWidth);
      if (c !== ui.cur) { ui.cur = c; paint(); }
    }, { passive: true });
  }
  paint();
  void main.offsetWidth; // settle first, so that only real changes animate
  main.classList.remove('still');
}

/** Update Today in place, so that the sun, the sky and the words can animate. */
function paint() {
  if (!$('#pan')) return;
  const done = spoken();
  const slots = m.slotsOf(store.doc);
  const ids = slots.filter(Boolean);
  const count = ids.filter((id) => done.has(id)).length;
  $$('.day').forEach((el) => {
    const on = done.has(el.dataset.id);
    el.classList.toggle('on', on);
    el.querySelector('[data-do=speak]')?.setAttribute('aria-pressed', String(on));
  });
  $('#main').classList.toggle('lit', done.has(slots[ui.cur]));
  $('#stat').textContent = !ids.length ? 'Nothing in focus' : count === ids.length ? nextText() : `${count} of ${ids.length} spoken`;
  $$('.dots button').forEach((el, i) => {
    el.classList.toggle('sp', done.has(slots[i]));
    if (i === ui.cur) el.setAttribute('aria-current', 'true');
    else el.removeAttribute('aria-current');
  });
}
function go(i) {
  const pan = $('#pan');
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  pan?.scrollTo({ left: i * pan.clientWidth, behavior: calm ? 'auto' : 'smooth' });
}

// ---------- sheet and message

function openSheet(...kids) {
  $('#sheet').replaceChildren(...kids.flat().filter(Boolean));
  $('#shade').hidden = false;
  $('#toast').hidden = true;
  $('#sheet').scrollTop = 0;
  $('#sheet').focus({ preventScroll: true });
}
function closeSheet() {
  const was = !$('#shade').hidden;
  $('#shade').hidden = true;
  $('#sheet').replaceChildren();
  if (stale) { stale = false; render(); }
  return was;
}
function toast(text, undo = false) {
  $('#toast').replaceChildren(h('span', {}, text), ...(undo ? [btn('Undo', 'undo')] : []));
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 6000);
}
const failed = (e) => { console.error(e); toast('That could not be saved. Please try again.'); };
function setDoc(d) {
  syncSoon();
  if (undoTo) { undoTo = null; $('#toast').hidden = true; } // undo only ever takes back the last thing
  store.setDoc(d).catch(failed);
}

/** Make a change that can be undone, and show the result. */
function commit(next, message) {
  const before = store.doc;
  setDoc(next);
  undoTo = before;
  closeSheet();
  render();
  toast(message, true);
}
const option = (ic, label, hint, action, props) =>
  btn([ic ? icon(ic) : null, h('span', {}, label, hint ? h('small', {}, hint) : null)].filter(Boolean), action, { class: 'opt', ...props });

function editor(x) {
  const stats = m.statsOf(store.doc);
  openSheet(
    h('h2', {}, x ? 'Edit confession' : 'New confession'),
    h('textarea', { class: 'f', id: 'words', maxlength: m.MAX_TEXT, 'aria-label': 'Your words', placeholder: 'In your own words', value: x?.text ?? '' }),
    h('label', { for: 'ref' }, 'Reference (optional)'),
    h('input', { class: 'f', id: 'ref', maxlength: m.MAX_REF, placeholder: 'Any way you like to write it', value: x?.ref ?? '' }),
    x ? h('p', { class: 'hint', style: 'margin-top:12px' }, history(x.id, stats)) : null,
    h('div', { class: 'end' },
      h('div', {}, x ? [btn('Delete', 'delete', { 'data-id': x.id }), m.slotsOf(store.doc).includes(x.id) ? null : btn('Put in Today', 'use', { 'data-id': x.id })] : btn('Cancel', 'close')),
      btn('Save', 'save', { class: 'main', 'data-id': x?.id ?? '' })));
  if (!x) $('#words').focus();
}
/** Unsaved words in the editor? Then a stray tap outside must not throw them away. */
const unsaved = () => {
  const words = $('#words');
  if (!words) return false;
  const x = m.getItem(store.doc, $('[data-do=save]').dataset.id);
  return words.value.trim() !== (x?.text ?? '') || $('#ref').value.trim() !== (x?.ref ?? '');
};

/** Close the sheet, but ask for a second try when that would lose words. */
let warned = 0;
function tryClose() {
  if (unsaved() && now() - warned > 5000) {
    warned = now();
    toast('Not saved yet. Do that again to discard it.');
    return true;
  }
  return closeSheet();
}

function put(i, id, message) {
  ui.cur = i;
  ui.tab = 'today';
  commit(m.setSlot(store.doc, i, id, now()), message);
}

function speak(i) {
  clearTimeout(moveOn);
  refreshRound();
  const slots = m.slotsOf(store.doc);
  const id = slots[i];
  if (!id) return;
  if (spoken().has(id)) {
    setDoc(m.unspeak(store.doc, id, round, now()));
    return paint();
  }
  setDoc(m.speak(store.doc, id, now()));
  navigator.vibrate?.(18);
  paint();
  const done = spoken();
  const next = slots.map((_, k) => (i + k) % slots.length).find((k) => slots[k] && !done.has(slots[k]));
  if (next === undefined) return;
  moveOn = setTimeout(() => { if (ui.tab === 'today' && ui.cur === i && $('#shade').hidden) go(next); }, speakTime(m.getItem(store.doc, id).text) + 800);
}

// ---------- reminders

async function setReminders(reminders) {
  await store.setDevice({ reminders }).catch(failed);
  if (ui.perm !== 'granted' && reminders.some((r) => r.on)) ui.perm = await native.permission(true);
  round = currentRound();
  render();
  await native.syncAlarms(store.device).catch(failed);
}
const changeReminder = (id, fn) =>
  setReminders(store.device.reminders.map((r) => (r.id === id ? { ...r, ...fn(r), since: now() } : r)));

/** Has midnight or a reminder started a new round? Then show every card as ready. */
function refreshRound() {
  const r = currentRound();
  if (r === round) return false;
  round = r;
  return true;
}
function tick() {
  if (refreshRound() && ui.tab === 'today') { ui.cur = 0; render(); }
}

// ---------- sync

let syncTimer;
let again = false;
let stale = false; // something arrived while a sheet was open
function syncSoon(delay = 2000) {
  if (!drive.configured || !drive.state.email) return;
  again = true;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), delay);
}
async function syncNow(interactive = false) {
  if (drive.state.status === 'syncing') return; // `again` makes it run once more
  clearTimeout(syncTimer);
  again = false;
  const result = await drive.sync(() => store.doc, interactive);
  if (result) {
    // Merge once more: the person may have tapped something while Google was answering.
    const mine = result.first && result.doc.focus.slots.some(Boolean) ? { ...store.doc, focus: result.doc.focus } : store.doc;
    const next = m.mergeDocs(mine, result.doc);
    if (!m.sameDocs(next, store.doc)) {
      await store.setDoc(next).catch(failed);
      if ($('#shade').hidden) render();
      else stale = true;
    }
  }
  if (again && drive.state.status === 'idle') syncSoon(300);
}
drive.watch(() => {
  if (ui.tab === 'settings' && $('#shade').hidden && document.activeElement?.tagName !== 'INPUT') render();
  $('#nav [data-tab=settings]')?.classList.toggle('new', Boolean(ui.update) || needsLook());
});

// ---------- what the buttons do

const ACTIONS = {
  new: () => editor(null),
  edit: ({ id }) => editor(m.getItem(store.doc, id)),
  close: closeSheet,
  go: ({ i }) => go(i),
  speak: ({ i }) => speak(i),
  swap({ i }) {
    clearTimeout(moveOn);
    const x = m.getItem(store.doc, m.slotsOf(store.doc)[i]);
    const more = m.resting(store.doc).length > 0;
    openSheet(
      h('h2', {}, 'Swap this one?'),
      h('p', { class: 'say quote' }, x.text),
      more ? option('dice', 'Surprise me', 'One you haven’t spoken in a while', 'surprise', { 'data-i': i }) : null,
      more ? option('list', 'Choose from your library', '', 'pick', { 'data-i': i }) : null,
      option('out', 'Dismiss', 'Leave its place open', 'dismiss', { 'data-i': i }),
      option('pen', 'Edit the words', '', 'edit', { 'data-id': x.id }));
  },
  surprise({ i }) {
    const id = m.surprise(store.doc);
    if (id) put(i, id, 'A new one is in Today');
  },
  pick({ i }) {
    openSheet(
      h('h2', {}, 'Choose one'),
      h('input', { class: 'f', id: 'find', type: 'search', placeholder: 'Search words or reference', 'aria-label': 'Search words or reference', 'data-i': i }),
      h('div', { id: 'choices' }, choiceRows(i, '')));
  },
  take: ({ i, id }) => put(i, id, 'Moved into Today'),
  dismiss: ({ i }) => put(i, null, 'Back in your library'),
  use({ id }) {
    const slots = m.slotsOf(store.doc);
    const open = slots.indexOf(null);
    if (open >= 0) return put(open, id, 'Moved into Today');
    openSheet(h('h2', {}, 'Which one makes room?'), slots.map((s, i) => option('', m.getItem(store.doc, s).text, '', 'take', { 'data-i': i, 'data-id': id })));
  },
  save({ id }) {
    const text = $('#words').value.trim();
    const ref = $('#ref').value.trim();
    if (!text) return $('#words').focus();
    if (id) return commit(m.editItem(store.doc, id, { text, ref }, now()), 'Saved');
    const added = m.addItem(store.doc, { text, ref }, now());
    if (added.slot >= 0) ui.cur = added.slot;
    commit(added.doc, added.slot >= 0 ? 'Added to Today' : 'Added to your library');
  },
  delete: ({ id }) => commit(m.deleteItem(store.doc, id, now()), 'Deleted'),
  undo() {
    if (undoTo) setDoc(m.revert(store.doc, undoTo, now()));
    $('#toast').hidden = true;
    render();
  },
  more() { setDoc(m.addSlot(store.doc, now())); render(); },
  less() {
    const slots = m.slotsOf(store.doc);
    const open = slots.lastIndexOf(null);
    if (open >= 0) { setDoc(m.removeSlot(store.doc, open, now())); return render(); }
    openSheet(h('h2', {}, 'Which one goes back to the library?'), slots.map((s, i) => option('', m.getItem(store.doc, s).text, '', 'cut', { 'data-i': i })));
  },
  cut: ({ i }) => commit(m.removeSlot(store.doc, i, now()), 'Back in your library'),
  remAdd: () => setReminders([...store.device.reminders, m.newReminder(now())]),
  remOn: ({ id }) => changeReminder(id, (r) => ({ on: !r.on })),
  remDay: ({ id, i }) => changeReminder(id, (r) => ({ days: r.days.map((d, k) => (k === i ? !d : d)) })),
  remDel: ({ id }) => setReminders(store.device.reminders.filter((r) => r.id !== id)),
  async allow() {
    ui.perm = await native.permission(true);
    render();
    if (ui.perm === 'granted') native.syncAlarms(store.device).catch(failed);
  },
  async signIn() {
    try {
      const email = await drive.signIn();
      const before = drive.lastAccount();
      const start = () => { drive.connect(email); return syncNow(); };
      if (!before || before === email || !m.liveItems(store.doc).length) return start();
      pendingStart = start;
      openSheet(
        h('h2', {}, 'A different account'),
        h('p', {}, `The confessions on this device were synced with ${before}. What should happen with them?`),
        option('', `Add them to ${email}`, '', 'joinAccount'),
        option('', 'Remove them from this device', `They stay in the Drive of ${before}`, 'freshAccount'),
        option('', 'Cancel', '', 'close'));
    } catch (e) { toast(e.message); }
  },
  joinAccount() { closeSheet(); pendingStart(); },
  async freshAccount() {
    closeSheet();
    drive.forgetLastAccount();
    await store.setDoc(m.newDoc()).catch(failed);
    pendingStart();
  },
  syncNow: () => syncNow(true),
  signOut: () => openSheet(
    h('h2', {}, 'Sign out?'),
    h('p', {}, 'Your copy in Google Drive stays, and your other devices keep syncing.'),
    option('', 'Sign out, keep my confessions here', '', 'leave'),
    option('', 'Sign out and remove them from this device', drive.state.status === 'idle' ? '' : 'The last sync did not finish, so recent changes may be lost', 'leaveClean'),
    option('', 'Cancel', '', 'close')),
  leave() { clearTimeout(syncTimer); drive.signOut(); closeSheet(); render(); },
  async leaveClean() {
    clearTimeout(syncTimer);
    drive.signOut();
    drive.forgetLastAccount();
    undoTo = null;
    await store.setDoc(m.newDoc()).catch(failed);
    closeSheet();
    render();
  },
  export: () =>
    native.giveFile(`homologo-${new Date().toLocaleDateString('sv')}.json`, JSON.stringify(m.exportDoc(store.doc, now()), null, 1))
      .catch(() => toast('The export did not work. Please try again.')),
  import: () => $('#file').click(),
  async checkUpdate() {
    const reached = await checkUpdate(true);
    if (!ui.update) toast(reached ? 'You have the newest version.' : 'GitHub can’t be reached. Please try again later.');
  },
  async update() {
    const say = (text) => { ui.updating = text; const p = $('#updating'); if (p) p.textContent = text; };
    say('Downloading…');
    render();
    let problem = null;
    try {
      await native.update(`https://github.com/${REPO}/releases/latest/download/homologo.apk`, (n) => say(n < 100 ? `Downloading… ${n}%` : 'Installing…'));
    } catch (e) {
      problem = {
        ALLOW: 'Android has to let HomoLogo install updates. Tap Update again and switch it on.',
        CANCELLED: 'The update was cancelled.',
        DOWNLOAD: 'The download did not work. Please try again.',
      }[e.code] ?? 'Android could not install the update.';
    }
    ui.updating = null;
    if (ui.tab === 'settings' && $('#shade').hidden) render();
    if (problem) toast(problem);
  },
};

async function importFile(file) {
  let doc = null;
  try { doc = m.readDoc(JSON.parse(await file.text()), now()); } catch { /* not JSON */ }
  if (!doc) return toast('That is not a HomoLogo export.');
  const before = m.liveItems(store.doc).length;
  const next = m.mergeDocs(store.doc, doc);
  const n = m.liveItems(next).length - before;
  commit(next, n > 0 ? `${n} confession${n === 1 ? '' : 's'} added` : 'Everything in that file was already here');
}

document.addEventListener('click', (e) => {
  if (e.target.id === 'shade') return tryClose();
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tab) {
    ui.tab = b.dataset.tab;
    refreshRound();
    if (ui.tab === 'settings') drive.prepare().catch(() => {});
    return render();
  }
  ACTIONS[b.dataset.do]?.({ id: b.dataset.id, i: Number(b.dataset.i) });
});
document.addEventListener('input', ({ target: t }) => {
  if (t.id === 'q') ui.q = t.value;
  if (t.id === 'sort') ui.sort = t.value;
  if (t.id === 'q' || t.id === 'sort') $('#list').replaceChildren(...libraryRows());
  if (t.id === 'find') {
    $('#choices').replaceChildren(...choiceRows(Number(t.dataset.i), t.value));
    $('#choices').scrollTop = 0;
  }
});
document.addEventListener('change', ({ target: t }) => {
  if (t.dataset.time && t.value) changeReminder(t.dataset.time, () => ({ time: t.value }));
  if (t.id === 'text') {
    store.setDevice({ text: t.value.trim() || DEFAULT_TEXT }).catch(failed);
    t.value = store.device.text;
    native.syncAlarms(store.device).catch(failed);
  }
  if (t.id === 'file' && t.files[0]) { importFile(t.files[0]); t.value = ''; }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') tryClose();
  if (ui.tab !== 'today' || !$('#shade').hidden || !$('#pan')) return;
  if (e.key === 'ArrowRight') go(Math.min(ui.cur + 1, $$('.day').length - 1));
  if (e.key === 'ArrowLeft') go(Math.max(ui.cur - 1, 0));
});
addEventListener('resize', () => { const p = $('#pan'); if (p) p.scrollLeft = ui.cur * p.clientWidth; });

// ---------- updates of the app itself

/** Once a day, or when asked, the Android app gets the newest version number from GitHub. Nothing about you is sent. True when it is known. */
async function checkUpdate(force = false) {
  if (!native.isApp) return false;
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem('update')) ?? {}; } catch { /* first time */ }
  if (force || !(now() - seen.at < DAY)) {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`);
      if (!res.ok) return false;
      seen = { at: now(), tag: (await res.json()).tag_name };
      localStorage.setItem('update', JSON.stringify(seen));
    } catch { return false; } // offline: try again next time
  }
  if (!seen.tag || !m.isNewer(seen.tag, APP_VERSION)) return true;
  ui.update = seen.tag.replace(/^v/, '');
  if ($('#shade').hidden) render();
  return true;
}

/** The app is on screen again, perhaps hours later. */
async function resume() {
  native.clearShown();
  if (native.isApp) {
    const p = await native.permission();
    if (p !== ui.perm) {
      ui.perm = p;
      native.syncAlarms(store.device).catch(failed);
      if (ui.tab === 'settings') render();
    }
  }
  if (await store.reload().catch(() => false)) {
    refreshRound();
    render();
  } else tick();
  checkUpdate();
  syncSoon(300);
}

async function init() {
  await store.open();
  round = currentRound();
  await native.start({
    onReminder() { ui.tab = 'today'; ui.cur = 0; refreshRound(); if (!unsaved()) closeSheet(); render(); },
    onBack() {
      if (tryClose()) return true;
      if (ui.tab === 'today') return false;
      ui.tab = 'today';
      render();
      return true;
    },
    onResume: resume,
  });
  if (native.isApp) ui.perm = await native.permission();
  render();
  setInterval(tick, 10_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resume();
    else if (again) syncNow(); // send the last changes before Android puts the app to sleep
  });
  native.clearShown();
  native.syncAlarms(store.device).catch(failed);
  checkUpdate();
  syncSoon(300);
  addEventListener('online', () => syncSoon(300));
  navigator.storage?.persist?.().catch(() => {});
  if (!native.isApp && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
init().catch((e) => { document.body.textContent = `HomoLogo could not start: ${e.message}`; });
