// The local copy: one record in IndexedDB, and the same thing in memory.

import { newDevice, newDoc } from './model.js';

let db = null;
let last = Promise.resolve();
export let doc = newDoc();
export let device = newDevice();

const run = (mode, fn) =>
  new Promise((resolve, reject) => {
    const tx = db.transaction('state', mode);
    const req = fn(tx.objectStore('state'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });

export async function open() {
  db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('homologo', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('state');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await reload();
}

/** Read the stored copy again. Resolves to true when it differs, as when another tab changed it. */
export async function reload() {
  await last;
  const s = await run('readonly', (o) => o.get('all'));
  if (!s || JSON.stringify(s) === JSON.stringify({ doc, device })) return false;
  doc = { ...newDoc(), ...s.doc };
  device = { ...newDevice(), ...s.device };
  return true;
}

function save() {
  const all = { doc, device };
  last = last.catch(() => {}).then(() => run('readwrite', (o) => o.put(all, 'all')));
  return last;
}
export function setDoc(next) {
  doc = next;
  return save();
}
export function setDevice(fields) {
  device = { ...device, ...fields };
  return save();
}
