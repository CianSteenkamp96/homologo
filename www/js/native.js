// Everything that only exists in the Android app. In a browser these do nothing.
// Capacitor puts its plugins on window, so no build step is needed.

import { alarmsFor } from './model.js';

const cap = window.Capacitor;
export const isApp = cap?.isNativePlatform?.() === true;
const P = cap?.Plugins ?? {};

/** 'granted', 'denied' or 'prompt'. With ask, Android may show its question. */
export async function permission(ask = false) {
  if (!isApp) return 'denied';
  const r = await (ask ? P.LocalNotifications.requestPermissions() : P.LocalNotifications.checkPermissions());
  return r.display === 'prompt-with-rationale' ? 'prompt' : r.display;
}

let queue = Promise.resolve();
/** Make Android's alarms match the reminders. */
export function syncAlarms({ reminders, text }) {
  if (!isApp) return queue;
  const list = alarmsFor(reminders).map(({ id, on }) => ({
    id,
    title: text,
    body: '',
    channelId: 'reminders',
    schedule: { on, allowWhileIdle: true },
  }));
  queue = queue.catch(() => {}).then(async () => {
    const N = P.LocalNotifications;
    const { notifications } = await N.getPending();
    if (notifications.length) await N.cancel({ notifications: notifications.map(({ id }) => ({ id })) });
    if (list.length && (await permission()) === 'granted') await N.schedule({ notifications: list });
  });
  return queue;
}

/** Remove reminders that are still showing; the app is open, so they did their job. */
export const clearShown = () => isApp && P.LocalNotifications.removeAllDeliveredNotifications().catch(() => {});

export async function start({ onReminder, onBack, onResume }) {
  if (!isApp) return;
  P.LocalNotifications.addListener('localNotificationActionPerformed', onReminder);
  P.App.addListener('resume', onResume);
  P.App.addListener('backButton', () => onBack() || P.App.minimizeApp());
  P.SystemBars?.setStyle({ style: 'DARK', bar: 'NavigationBar' }); // light icons on the dark hills
  await P.LocalNotifications.createChannel({ id: 'reminders', name: 'Reminders', importance: 4, visibility: 1 });
}

/** Access to the app's own folder in Google Drive. An error with code TAP means: ask again from a tap. */
export const driveToken = async (email, interactive) => (await P.DriveAuth.authorize({ email, interactive })).token;
export const clearDriveToken = (token) => P.DriveAuth.clearToken({ token }).catch(() => {});

/** Download the newest version and let Android install it over this one. Android closes the app when it works. */
export async function update(url, onPercent) {
  const listener = await P.Updater.addListener('progress', ({ percent }) => onPercent(percent));
  try { await P.Updater.install({ url }); } finally { listener.remove(); }
}

/** Hand a text file to the person: Android's share menu, or a download in a browser. */
export async function giveFile(name, data) {
  if (isApp) {
    const { uri } = await P.Filesystem.writeFile({ path: name, data, directory: 'CACHE', encoding: 'utf8' });
    await P.Share.share({ title: name, files: [uri] }).catch(() => {}); // closing the menu counts as an error
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
