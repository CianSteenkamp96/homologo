// Clicks through the real app in a browser, once as the web version and once with a
// stand-in for Android, so that reminders and rounds can be tested with a clock we control.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html');
  try {
    const body = await readFile(new URL(`../www${path}`, import.meta.url));
    res.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] ?? 'text/plain' }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(0);
const url = `http://localhost:${server.address().port}/`;
const shots = process.env.SHOTS;

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];

async function open({ release = 'v9.0.0', drive = null, android = false, dark = false, start = '2026-12-23T06:30:00' } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, colorScheme: dark ? 'dark' : 'light', hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (c) => c.type() === 'error' && !/Failed to load resource/.test(c.text()) && errors.push(c.text()));
  await page.clock.install({ time: new Date(start) });
  if (android) {
    await page.route('https://api.github.com/**', (r) => r.fulfill({ json: { tag_name: release } }));
    await page.addInitScript(() => {
      const t = (window.fake = { scheduled: [], permission: 'prompt', answer: 'granted', on: {} });
      window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: {
          LocalNotifications: {
            checkPermissions: async () => ({ display: t.permission }),
            requestPermissions: async () => ({ display: (t.permission = t.answer) }),
            getPending: async () => ({ notifications: t.scheduled }),
            cancel: async ({ notifications: n }) => { t.scheduled = t.scheduled.filter((x) => !n.some((y) => y.id === x.id)); },
            schedule: async ({ notifications: n }) => { t.scheduled.push(...n); },
            removeAllDeliveredNotifications: async () => { t.cleared = (t.cleared ?? 0) + 1; },
            createChannel: async () => {},
            addListener: (name, fn) => { t.on[name] = fn; },
          },
          Updater: {
            addListener: async (name, fn) => { t.percent = fn; return { remove: () => { t.percent = null; } }; },
            install: ({ url }) => new Promise((_, no) => { t.url = url; t.fail = (code) => no(Object.assign(new Error(code), { code })); }),
          },
          App: { addListener: (name, fn) => { t.on[name] = fn; }, minimizeApp: () => { t.minimized = true; } },
        },
      };
    });
  }
  if (drive) await useDrive(page, drive);
  else await page.route(/google(apis)?\.com/, (r) => r.abort()); // tests never reach the real Google
  await page.goto(url);
  await page.waitForSelector('#main > *'); // the first screen is drawn once the saved data is read
  const p = {
    page,
    text: (s) => page.locator(s).innerText(),
    tap: (action, n = 0) => page.locator(`[data-do=${action}]`).nth(n).click(),
    tab: (t) => page.click(`[data-tab=${t}]`),
    async write(text, ref = '') {
      if (await page.locator('.empty').count()) await p.tap('new');
      else await page.locator('header [data-do=new]').click();
      await page.fill('#words', text);
      await page.fill('#ref', ref);
      await p.tap('save');
    },
    slots: () => page.$$eval('.day', (l) => l.map((d) => d.querySelector('.say')?.textContent ?? null)),
    shot: (name) => shots && page.screenshot({ path: `${shots}/${name}.png` }),
    close: () => context.close(),
  };
  return p;
}
/** Wait a moment for the text to match. */
async function has(p, s, re) {
  for (let i = 0; i < 40; i++) {
    if (re.test(await p.text(s))) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.match(await p.text(s), re);
}

async function web() {
  const a = await open();
  await has(a, '.empty', /Write your first confession/);
  await a.write('The Lord is my shepherd. I have everything I need today.', 'Ps 23:1');
  await a.write('<b>Not markup</b> & "quotes"');
  await a.write('I am a new creation in Christ.', '2 Cor 5:17, and others');
  await a.write('His mercies are new this morning.', 'Lam 3');
  await has(a, '#toast', /Added to your library/);
  assert.deepEqual((await a.slots()).slice(1), ['<b>Not markup</b> & "quotes"', 'I am a new creation in Christ.']);
  await has(a, '#stat', /^0 of 3 spoken$/);

  // speak, move on by itself, take it back
  await a.page.locator('.dots button').first().click();
  await a.page.clock.runFor(600);
  await a.page.waitForFunction(() => document.querySelector('#pan').scrollLeft < 2);
  await a.tap('speak');
  await has(a, '#stat', /^1 of 3 spoken$/);
  await a.page.clock.runFor(5000);
  await a.page.waitForFunction(() => Math.round(document.querySelector('#pan').scrollLeft) === 390);
  await a.page.evaluate(() => document.querySelector('#pan').scrollTo({ left: 0, behavior: 'instant' }));
  await a.tap('speak');
  await has(a, '#stat', /^0 of 3 spoken$/);

  // swap: random, undo, dismiss, choose
  await a.tap('swap');
  await a.tap('surprise');
  assert.equal((await a.slots())[0], 'His mercies are new this morning.');
  await a.tap('undo');
  assert.match((await a.slots())[0], /shepherd/);
  await a.tap('swap');
  await a.tap('dismiss');
  assert.equal((await a.slots())[0], null);
  await a.page.locator('.day').first().locator('[data-do=pick]').click();
  // the chooser searches words and references, and only what is not in Today
  const choices = a.page.locator('#choices .row');
  assert.equal(await choices.count(), 2);
  await a.page.evaluate(() => Promise.all(document.querySelector('#sheet').getAnimations().map((x) => x.finished)));
  const top = (await a.page.locator('#find').boundingBox()).y;
  await a.page.fill('#find', ' PS 23 ');
  assert.equal(await choices.count(), 1);
  assert.match(await choices.innerText(), /shepherd/);
  assert.equal((await a.page.locator('#find').boundingBox()).y, top);
  await a.shot('choose-search');
  await a.page.fill('#find', 'new creation');
  assert.equal(await choices.count(), 0);
  await has(a, '#choices', /No confession matches that/);
  await a.page.fill('#find', '');
  assert.equal(await choices.count(), 2);
  await a.page.fill('#find', 'MERCIES');
  await a.page.locator('#sheet .row', { hasText: 'mercies' }).click();
  assert.equal((await a.slots())[0], 'His mercies are new this morning.');

  // unsaved words survive one stray tap
  await a.page.locator('header [data-do=new]').click();
  await a.page.fill('#words', 'half a thought');
  await a.page.mouse.click(200, 60);
  assert.equal(await a.page.inputValue('#words'), 'half a thought');
  await a.page.mouse.click(200, 150);
  assert.equal(await a.page.locator('#words').count(), 0);

  // library: search, delete, undo
  await a.tab('library');
  await has(a, '#stat', /^4 confessions$/);
  await a.page.fill('#q', 'ps 23');
  assert.equal(await a.page.locator('#list .row').count(), 1);
  await a.page.locator('#list .row').click();
  await a.tap('delete');
  await has(a, '#stat', /^3 confessions$/);
  await a.tap('undo');
  await has(a, '#stat', /^4 confessions$/);

  // settings: fewer places asks which one leaves; no reminders in a browser
  await a.tab('settings');
  await has(a, '.scr', /Reminders need the Android app/);
  await a.tap('less');
  await a.tap('cut', 1);
  assert.equal(await a.text('#count'), '2');

  // export, then import on a clean device
  const [file] = await Promise.all([a.page.waitForEvent('download'), a.tap('export')]);
  const path = await file.path();
  const b = await open();
  await b.tab('settings');
  await b.page.setInputFiles('#file', path);
  await has(b, '#toast', /4 confessions added/);
  await b.page.setInputFiles('#file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
  await b.page.waitForFunction(() => /not a HomoLogo/.test(document.querySelector('#toast').innerText));
  await b.tab('today');
  assert.equal((await b.slots()).length, 2);

  // everything is still there after closing the app
  await a.page.reload();
  await a.page.waitForSelector('.day');
  assert.equal((await a.slots()).length, 2);
  await a.close();
  await b.close();
}

async function android() {
  const p = await open({ android: true });
  await p.write('I am not anxious about anything.', 'Phil 4:6');
  await p.write('God has given me power, love and a sound mind.');
  await p.tab('settings');
  await has(p, '.scr', /Version 9\.0\.0 is ready/);
  await p.tap('update');
  await p.page.waitForFunction(() => window.fake.fail);
  assert.match(await p.page.evaluate(() => window.fake.url), /\/homologo\/releases\/latest\/download\/homologo\.apk$/);
  await p.page.evaluate(() => window.fake.percent({ percent: 40 }));
  await has(p, '#updating', /40%/);
  await p.shot('update');
  assert.ok(await p.page.locator('[data-do=update]').isDisabled(), 'one download at a time');
  await p.page.evaluate(() => window.fake.fail('ALLOW'));
  await has(p, '#toast', /install updates/);
  assert.ok(await p.page.locator('[data-do=update]').isEnabled(), 'it can be tried again');
  assert.equal(await p.page.locator('.days').count(), 0, 'no reminders until you add one');
  await p.tap('remAdd');
  await p.page.waitForFunction(() => window.fake.scheduled.length === 7);
  await p.tap('remAdd');
  await p.page.locator('[data-time]').nth(1).fill('20:00');
  await p.page.locator('[data-time]').nth(1).blur();
  await p.page.waitForFunction(() => window.fake.scheduled.length === 14);
  await p.page.locator('.box').nth(1).locator('.days button').nth(6).click(); // not on Sundays
  await p.page.waitForFunction(() => window.fake.scheduled.length === 13);
  await p.page.fill('#text', 'Say it again');
  await p.page.locator('#text').blur();
  await p.page.waitForFunction(() => window.fake.scheduled.length === 13 && window.fake.scheduled.every((n) => n.title === 'Say it again'));

  // finish a round at 07:05, and the 20:00 reminder makes everything ready again
  const speakAll = async () => {
    for (const i of [0, 1]) {
      await p.page.evaluate((k) => { const e = document.querySelector('#pan'); e.scrollTo({ left: k * e.clientWidth, behavior: 'instant' }); }, i);
      await p.page.locator('.day').nth(i).locator('[data-do=speak]').click();
    }
  };
  await p.tab('today');
  await p.page.clock.setFixedTime(new Date('2026-12-23T07:05:00'));
  await p.page.clock.runFor(11_000);
  await speakAll();
  await has(p, '#stat', /That’s all for now\. Next reminder today at (20:00|08:00 PM)/);
  await p.page.clock.setFixedTime(new Date('2026-12-23T19:59:00'));
  await p.page.clock.runFor(11_000);
  await has(p, '#stat', /That’s all/);
  await p.page.clock.setFixedTime(new Date('2026-12-23T20:00:01'));
  await p.page.clock.runFor(11_000);
  await has(p, '#stat', /^0 of 3 spoken$|^0 of 2 spoken$/);
  await speakAll();
  await p.tab('library');
  await has(p, '#list', /Spoken 2 times, last today/);

  const cleared = await p.page.evaluate(async () => { const n = window.fake.cleared; window.fake.on.resume(); return window.fake.cleared - n; });
  assert.equal(cleared, 1, 'coming back to the app removes the reminder that is showing');

  // Android's back button: sheet, then Today, then leave
  await p.page.locator('#list .row').first().click();
  const back = () => p.page.evaluate(() => { window.fake.on.backButton(); });
  await back();
  assert.ok(await p.page.locator('#shade').isHidden());
  await back();
  assert.equal(await p.page.locator('main.today').count(), 1);
  assert.ok(!(await p.page.evaluate(() => window.fake.minimized)));
  await back();
  assert.ok(await p.page.evaluate(() => window.fake.minimized));
  await p.close();

  // notifications refused: say so, and do not pretend
  const q = await open({ android: true, release: 'v1.0.0' });
  await q.page.evaluate(() => { window.fake.answer = 'denied'; });
  await q.tab('settings');
  await q.tap('remAdd');
  await q.page.waitForSelector('.box.warn >> text=Android is blocking');
  assert.equal(await q.page.evaluate(() => window.fake.scheduled.length), 0);
  await q.tap('checkUpdate');
  await has(q, '#toast', /newest version/);
  await q.close();
}

/** A pretend Google: one file per account, and a sign-in that picks `drive.next`. */
async function useDrive(page, drive) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('**/js/config.js', async (r) => {
    const body = await readFile(new URL('../www/js/config.js', import.meta.url), 'utf8');
    r.fulfill({ contentType: 'text/javascript', body: body.replace(/GOOGLE_CLIENT_ID = '.*'/, "GOOGLE_CLIENT_ID = 'test'") });
  });
  await page.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: `
    window.google = { accounts: { oauth2: { initTokenClient: (o) => ({ requestAccessToken: async (q) => {
      const who = q.login_hint ?? await (await fetch('https://www.googleapis.com/next')).text();
      o.callback({ access_token: who, expires_in: 3600 });
    } }) } } };` }));
  await page.route('https://www.googleapis.com/**', (r) => {
    const req = r.request();
    const at = new URL(req.url());
    const send = (x, status = 200) => r.fulfill({ status, headers: cors, body: typeof x === 'string' ? x : JSON.stringify(x) });
    if (req.method() === 'OPTIONS') return send('');
    if (at.pathname === '/next') return send(drive.next);
    if (drive.down) return send({}, 500);
    const who = req.headers().authorization?.replace('Bearer ', '');
    if (!who || drive.expired) return send({}, 401);
    if (at.pathname.endsWith('/about')) return send({ user: { emailAddress: who } });
    if (at.pathname === '/drive/v3/files') return send({ files: drive[who] ? [{ id: who }] : [] });
    if (req.method() === 'POST') { drive[who] = req.postData().split('\r\n\r\n')[2].split('\r\n--')[0]; return send({ id: who }); }
    if (req.method() === 'PATCH') { drive.writes = (drive.writes ?? 0) + 1; drive[who] = req.postData(); return send({ id: who }); }
    return drive[who] ? send(drive[who]) : send({}, 404);
  });
}
async function driveSync() {
  const drive = { next: 'me@example.com' };
  const inDrive = (who = 'me@example.com') => JSON.parse(drive[who]);
  const sync = async (p) => { await p.tab('settings'); await p.tap('syncNow'); await has(p, '#sync', /^Synced at/); };

  // the first device creates the file
  const a = await open({ drive, start: '2026-12-23T08:00:00' });
  await a.write('From the first device', 'Ps 1');
  await a.write('Second one');
  await a.tab('settings');
  await a.tap('signIn');
  await has(a, '#sync', /^Synced at/);
  assert.equal(inDrive().items.length, 2);
  await a.page.locator('#sync').scrollIntoViewIfNeeded();
  await a.shot('sync');

  // the second device has its own words; both end up on both, and Today comes from Drive
  const b = await open({ drive, start: '2026-12-23T09:00:00' });
  await b.write('From the second device');
  await b.tab('settings');
  await b.tap('signIn');
  await has(b, '#sync', /^Synced at/);
  await b.tab('today');
  assert.deepEqual(await b.slots(), ['From the first device', 'Second one', null]);
  await b.tab('library');
  await has(b, '#stat', /^3 confessions$/);

  // a change syncs by itself after a moment; a deletion travels and stays gone
  await b.page.locator('#list .row', { hasText: 'Second one' }).click();
  await b.tap('delete');
  await b.page.clock.runFor(2500);
  await b.page.waitForFunction(() => true);
  for (let i = 0; i < 40 && inDrive().items.filter((x) => !x.gone).length !== 2; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(inDrive().items.filter((x) => !x.gone).length, 2);
  assert.ok(!drive['me@example.com'].includes('Second one'), 'the words of a deleted confession leave Drive');
  await a.page.clock.setFixedTime(new Date('2026-12-23T09:10:00'));
  await sync(a);
  await a.tab('library');
  await has(a, '#stat', /^2 confessions$/);

  // nothing new: Drive is not written again
  const writes = drive.writes;
  await sync(a);
  assert.equal(drive.writes, writes);

  // Drive is down, then access has run out: say so, lose nothing
  drive.down = true;
  await a.tap('syncNow');
  await has(a, '#sync', /error 500/);
  drive.down = false;
  drive.expired = true;
  await a.tap('syncNow');
  await has(a, '#sync', /Paused/);
  assert.equal(await a.page.locator('nav .new').count(), 1);
  drive.expired = false;
  await a.tap('syncNow');
  await has(a, '#sync', /^Synced at/);

  // a file this version cannot read is left alone
  const good = drive['me@example.com'];
  drive['me@example.com'] = '{"app":"homologo","version":2,"items":[],"said":[]}';
  await a.tap('syncNow');
  await has(a, '#sync', /newer version/);
  assert.match(drive['me@example.com'], /"version":2/);
  drive['me@example.com'] = good;

  // another account: asks first, and can start clean
  await a.tap('signOut');
  await a.tap('leave');
  drive.next = 'you@example.com';
  await a.tap('signIn');
  await has(a, '#sheet', /synced with me@example\.com/);
  await a.tap('freshAccount');
  await has(a, '#sync', /^Synced at/);
  assert.equal(inDrive('you@example.com').items.length, 0);
  assert.equal(inDrive().items.filter((x) => !x.gone).length, 2);
  await a.close();
  await b.close();
}

async function look(dark) {
  const p = await open({ android: true, dark });
  const n = dark ? 'dark' : 'light';
  await p.page.evaluate(() => document.fonts.ready);
  await p.shot(`${n}-1`);
  await p.write('The Lord is my shepherd. I have everything I need today.', 'Ps 23:1');
  await p.write('I am chosen, forgiven and deeply loved. I am not what I did yesterday and I am not what others say about me. I am a child of God, bought at a price, sealed by His Spirit, and I walk today in what He has already prepared for me to do. I will not be shaken.', 'Eph 1');
  await p.page.evaluate(() => { document.querySelector('#toast').hidden = true; });
  await p.shot(`${n}-3`);
  await p.page.evaluate(() => document.querySelector('#pan').scrollTo({ left: 0, behavior: 'instant' }));
  await p.tap('speak');
  await p.page.waitForTimeout(700);
  await p.shot(`${n}-2`);
  await p.tap('swap');
  await p.page.waitForTimeout(350);
  await p.shot(`${n}-4`);
  await p.tap('edit');
  await p.page.waitForTimeout(350);
  await p.shot(`${n}-5`);
  await p.page.keyboard.press('Escape');
  await p.tab('library');
  await p.shot(`${n}-6`);
  await p.tab('settings');
  await p.tap('remAdd');
  await p.page.waitForSelector('.days');
  await p.shot(`${n}-7`);
  assert.equal(await p.page.evaluate(() => document.documentElement.scrollWidth), 390);
  await p.close();
}

const results = await Promise.allSettled([web(), android(), driveSync(), look(false), look(true)]);
await browser.close();
server.close();
const failed = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
failed.forEach((e) => console.error(e));
errors.forEach((e) => console.error('page error:', e));
if (failed.length || errors.length) process.exit(1);
console.log('ui ok');
