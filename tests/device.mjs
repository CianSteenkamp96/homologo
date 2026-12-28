// Runs on an Android emulator (see .github/workflows/android.yml) with the debug APK installed.
// It sets a real reminder two minutes ahead and waits for Android to show it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { _android } from 'playwright';

const PKG = 'io.github.ciansteenkamp96.homologo';
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 64e6 });
const sh = (c) => adb('shell', c).toString().trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync('shots', { recursive: true });
const shot = (n) => writeFileSync(`shots/${n}.png`, adb('exec-out', 'screencap', '-p'));

sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
let device, page;
/** Start the app and take hold of its page, once `sign` can be seen. */
async function start(sign) {
  // Connecting while the page is still loading can leave us holding a page that is gone, so give
  // the app time to start. Connecting again to the same page does not help, so restart the app
  // if its first screen cannot be seen.
  for (let attempt = 1; ; attempt++) {
    sh(`am start -n ${PKG}/.MainActivity`);
    await wait(8000);
    try {
      [device] = await _android.devices({ omitDriverInstall: true });
      page = await (await device.webView({ pkg: PKG }, { timeout: 60_000 })).page();
      page.setDefaultTimeout(20_000);
      await page.waitForSelector(sign, { timeout: 10_000 });
      return;
    } catch (e) {
      if (attempt === 3) throw e;
      console.log('starting again:', e.message.split('\n')[0]);
      await device?.close().catch(() => {});
      sh(`am force-stop ${PKG}`);
    }
  }
}
await start('.empty');
await wait(1500);
shot('1-empty');

await page.click('[data-do=new]');
await page.fill('#words', 'The Lord is my shepherd. I have everything I need today.');
await page.fill('#ref', 'Ps 23:1');
await page.click('[data-do=save]');
await page.locator('[data-do=speak]').first().click();
await page.waitForFunction(() => /That’s all/.test(document.querySelector('#stat').textContent));
await wait(4000);
shot('2-spoken');

await page.click('[data-tab=settings]');
await page.click('[data-do=remAdd]');
await page.waitForSelector('[data-time]'); // it is drawn once it has been saved
const time = await page.evaluate(() => {
  const d = new Date(Date.now() + 2 * 60_000);
  const el = document.querySelector('[data-time]');
  el.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value;
});
await wait(1500);
shot('3-settings');
const pending = await page.evaluate(async () => (await window.Capacitor.Plugins.LocalNotifications.getPending()).notifications.length);
assert.equal(pending, 7, 'one alarm for each weekday');
assert.equal(await page.locator('.box.warn').count(), 0, 'no permission warning');

// Google sign-in cannot be tested without an account, but the bridge to it must be there and must not open a screen by itself
const auth = await page.evaluate(() => window.Capacitor.Plugins.DriveAuth.authorize({ interactive: false }).then(() => 'token', (e) => e.code ?? e.message));
assert.match(auth, /^(TAP|FAILED)$/, 'Drive access answers');

sh('input keyevent KEYCODE_HOME');
// only what is showing now, not the history that Android also prints
const shown = () => new RegExp(`\\|${PKG}\\|`).test(sh('cmd notification list'));
assert.ok(!shown(), 'not before its time');
let at = null;
for (let i = 0; i < 100 && !at; i++) {
  await wait(2000);
  if (shown()) at = sh('date +%H:%M');
}
assert.equal(at, time, 'the reminder shows in the minute it was set for');
sh('cmd statusbar expand-notifications');
await wait(2000);
shot('4-reminder');
sh('cmd statusbar collapse');

sh(`am start -n ${PKG}/.MainActivity`);
await wait(2000);
await page.click('[data-tab=today]');
assert.equal(await page.textContent('#stat'), '0 of 1 spoken', 'the reminder started a fresh round');
shot('5-fresh-round');
assert.ok(!shown(), 'the reminder is gone once the app is open');
console.log('reminder at', at);

// Update the app from inside the app, to the same build with a higher version number.
const version = () => sh(`dumpsys package ${PKG}`).match(/versionName=(\S+)/)[1];
const install = (url) => page.evaluate((u) => window.Capacitor.Plugins.Updater.install({ url: u }).then(() => 'done', (e) => e.code), url);
sh(`appops set ${PKG} REQUEST_INSTALL_PACKAGES allow`);
assert.equal(await install('file:///no/such.apk'), 'DOWNLOAD', 'a failed download is reported');
adb('push', process.env.UPDATE_APK, '/data/local/tmp/update.apk');
sh(`run-as ${PKG} cp /data/local/tmp/update.apk cache/update.apk`);
const old = version();
install(`file:///data/data/${PKG}/cache/update.apk`).then((r) => console.log('install answered:', r), () => {}); // the app closes
for (let i = 0; i < 30 && version() === old; i++) await wait(2000);
shot('6-updating');
assert.equal(version(), '99.0.0', `updated from ${old}`);
await device.close().catch(() => {});
await start('.day .say');
assert.match(await page.textContent('.day .say'), /my shepherd/, 'the confessions are still there');
shot('7-updated');
console.log('device ok, updated from', old, 'to', version());
await device.close();
