// Optional sync through the person's own Google Drive: one file in a hidden folder that only
// this app can see. There is no server. On Android, Google Play services hands out access;
// in a browser, Google's sign-in script does, for an hour at a time.

import { GOOGLE_CLIENT_ID } from './config.js';
import { mergeDocs, readDoc, sameDocs, syncFile } from './model.js';
import * as native from './native.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const NAME = 'homologo.json';

export const configured = Boolean(GOOGLE_CLIENT_ID);

const read = (k) => { try { return JSON.parse(localStorage.getItem(`drive.${k}`)); } catch { return null; } };
const write = (k, v) => (v == null ? localStorage.removeItem(`drive.${k}`) : localStorage.setItem(`drive.${k}`, JSON.stringify(v)));

/** email: null when signed out. status: idle, syncing, tap (Google wants a tap) or error. */
export const state = { email: read('email'), status: 'idle', last: read('last'), error: '' };
let onChange = () => {};
export const watch = (fn) => { onChange = fn; };
const set = (fields) => { Object.assign(state, fields); onChange(); };

/** The account this device last synced with. It outlives a sign-out, so two people's confessions never mix by accident. */
export const lastAccount = () => read('lastAccount');
export const forgetLastAccount = () => write('lastAccount', null);

const needTap = (message) => Object.assign(new Error(message), { code: 'TAP' });

// ---------- access

let script = null;
/** Load Google's script early, so that a tap can open its window straight away. */
export function prepare() {
  if (native.isApp || !configured) return Promise.resolve();
  script ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve;
    s.onerror = () => { script = null; s.remove(); reject(new Error('Google sign-in could not load. Are you offline?')); };
    document.head.append(s);
  });
  return script;
}
async function browserToken(email, interactive) {
  const t = read('token');
  if (email && t && t.until > Date.now() + 60_000) return t.value;
  if (!interactive) throw needTap('Tap to continue');
  await prepare();
  return new Promise((resolve, reject) => {
    window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback(r) {
        if (r.error) return reject(needTap(r.error_description || 'Google gave no access'));
        write('token', { value: r.access_token, until: Date.now() + (Number(r.expires_in) || 3600) * 1000 });
        resolve(r.access_token);
      },
      error_callback: (e) => reject(needTap(e?.type === 'popup_failed_to_open' ? 'The browser blocked Google’s window. Allow pop-ups and try again.' : 'Sign-in cancelled')),
    }).requestAccessToken(email ? { prompt: '', login_hint: email } : { prompt: 'select_account' });
  });
}
const token = (email, interactive) => (native.isApp ? native.driveToken(email, interactive) : browserToken(email, interactive));

/** Call Drive. When Google says the access has run out, get new access once and try again. */
async function call(access, url, init = {}) {
  const send = () => fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${access.token}` } });
  let res = await send();
  if (res.status === 401) {
    if (native.isApp) await native.clearDriveToken(access.token);
    else write('token', null);
    access.token = await token(access.email, false);
    res = await send();
  }
  if (!res.ok) throw Object.assign(new Error(`Google Drive answered with error ${res.status}`), { status: res.status });
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Call from a tap. Resolves to the email address; nothing is synced yet. */
export async function signIn() {
  const access = { token: await token(null, true), email: null };
  const about = await call(access, 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
  const email = about?.user?.emailAddress;
  if (!email) throw new Error('Google did not say which account this is');
  write('file', null);
  return email;
}
/** Start syncing with this account. */
export function connect(email) {
  write('email', email);
  set({ email, status: 'idle', error: '' });
}
export function signOut() {
  ['email', 'token', 'file', 'last'].forEach((k) => write(k, null));
  set({ email: null, status: 'idle', last: null, error: '' });
}

// ---------- sync

async function find(access) {
  const q = encodeURIComponent(`name='${NAME}' and trashed=false`);
  const r = await call(access, `${FILES}?spaces=appDataFolder&q=${q}&orderBy=createdTime&fields=files(id)`);
  return r?.files?.[0]?.id ?? null;
}
async function create(access, body) {
  const b = `homologo${crypto.randomUUID()}`;
  const part = (x) => `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${x}\r\n`;
  const r = await call(access, `${UPLOAD}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${b}` },
    body: `${part(JSON.stringify({ name: NAME, parents: ['appDataFolder'] }))}${part(body)}--${b}--`,
  });
  return r.id;
}

/**
 * Fetch, merge record by record, and send back what Drive did not have yet.
 * Resolves to the merged doc, or null when there is nothing to do. Never throws; see state.
 */
export async function sync(getDoc, interactive = false) {
  if (!configured || !state.email || state.status === 'syncing') return null;
  const email = state.email;
  set({ status: 'syncing' });
  try {
    const access = { email, token: await token(email, interactive) };
    let id = read('file') ?? (await find(access));
    let remote = null;
    if (id) {
      try {
        const raw = await call(access, `${FILES}/${id}?alt=media`);
        remote = readDoc(raw, Date.now());
        // Never write over a file we cannot read; a newer version of the app may have made it.
        if (!remote || raw.version > 1) throw new Error('The copy in Google Drive needs a newer version of HomoLogo');
      } catch (e) {
        if (e.status !== 404) throw e;
        id = null; // it was removed from Drive: make a new one
      }
    }
    let doc = getDoc();
    // The first time on this device, Today comes from Drive if there is one.
    if (remote?.focus.slots.some(Boolean) && lastAccount() !== email) doc = { ...doc, focus: { ...doc.focus, updatedAt: 0 } };
    const merged = remote ? mergeDocs(doc, remote) : doc;
    const body = JSON.stringify(syncFile(merged, Date.now()));
    if (!id) id = await create(access, body);
    else if (!sameDocs(merged, remote)) {
      await call(access, `${UPLOAD}/${id}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    }
    if (state.email !== email) return null; // signed out meanwhile
    write('file', id);
    write('last', Date.now());
    const first = lastAccount() !== email;
    write('lastAccount', email);
    set({ status: 'idle', last: read('last'), error: '' });
    return { doc: merged, first };
  } catch (e) {
    if (state.email !== email) return null;
    const offline = e instanceof TypeError || navigator.onLine === false;
    set({ status: e.code === 'TAP' ? 'tap' : 'error', error: offline ? 'No connection. It will try again later.' : e.message });
    return null;
  }
}
