// The whole extension in a real Chromium, against a fake quiz page and a fake ntfy.
import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const EXTENSION = fileURLToPath(new URL('../extension', import.meta.url));
const TOPIC = 'test-topic';
const WAITING = `<main><h1>Waiting for lecturer’s presentation to Start<i id="dots"></i></h1></main>
  <script>setInterval(() => { const d = document.getElementById('dots'); if (d) d.textContent = d.textContent.length > 2 ? '' : d.textContent + '.'; }, 300)</script>`;
const question = text => `<main><h2>${text}</h2><p>one two three four</p><p>Responding as Guest</p></main>`;

const sleep = ms => new Promise(done => setTimeout(done, ms));
async function eventually(check, what, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200))
    if (await Promise.resolve().then(check).catch(() => false)) return;
  assert.fail('Never happened: ' + what);
}

test('extension', { timeout: 240_000 }, async t => {
  // ---- Fake servers ----
  const dir = mkdtempSync(join(tmpdir(), 'page-alarm-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test',
    '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  const sent = [];
  let ntfyDown = false;
  const server = https.createServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }, (req, res) => {
    req.resume();
    if (!req.headers.host.startsWith('ntfy.sh')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><body>' + WAITING);
    }
    if (!ntfyDown) sent.push({ method: req.method, url: req.url, ...req.headers });
    res.writeHead(ntfyDown ? 500 : 200).end('{}');
  });
  await new Promise(done => server.listen(0, done));
  const local = '127.0.0.1:' + server.address().port;

  // ---- Browser ----
  const browser = await chromium.launchPersistentContext(join(dir, 'profile'), {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true,
    viewport: null, // a fixed viewport would un-minimize the quiz window
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--ignore-certificate-errors',
      '--no-proxy-server', `--host-resolver-rules=MAP pe.app ${local}, MAP ntfy.sh ${local}`],
  });
  t.after(async () => { await browser.close(); server.close(); });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${worker.url().split('/')[2]}/popup.html`);

  const settings = () => worker.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  const setLectures = lectures => popup.evaluate(async lectures => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, lectures } });
    await chrome.runtime.sendMessage({ type: 'settings' });
  }, lectures);
  const tick = () => popup.evaluate(() => chrome.runtime.sendMessage({ type: 'settings' }));
  const quiz = () => browser.pages().find(page => page.url().startsWith('https://pe.app'));
  const show = html => quiz().evaluate(html => { document.body.innerHTML = html; }, html);
  const count = title => sent.filter(alert => alert.title === title).length;
  const quizWindow = () => worker.evaluate(async () => {
    const { state } = await chrome.storage.session.get('state');
    const { state: size, focused } = await chrome.windows.get((await chrome.tabs.get(state.tabId)).windowId);
    return { size, focused };
  });
  const setIdle = value => worker.evaluate(value => { chrome.idle.queryState = async () => value; }, value);

  await t.test('settings are checked and saved', async () => {
    await eventually(async () => /^poll-[0-9a-f]{24}$/.test((await settings()).topic), 'random topic');
    await popup.fill('#url', 'example.com/x');
    await popup.press('#url', 'Tab');
    assert.match(await popup.textContent('#url-error'), /Not saved/);
    await popup.fill('#url', 'pe.app/lecturer');
    await popup.press('#url', 'Tab');
    await popup.fill('#topic', TOPIC);
    await popup.press('#topic', 'Tab');
    await eventually(async () => { const s = await settings(); return s.url === 'https://pe.app/lecturer' && s.topic === TOPIC; }, 'saved');
  });

  await t.test('an edit is saved before leaving the field', async () => {
    // A closing popup never fires "change", so saving must not depend on it
    await popup.fill('#topic', 'edited-topic');
    await eventually(async () => (await settings()).topic === 'edited-topic', 'edit saved');
    await popup.fill('#topic', 'not a topic');
    await sleep(300);
    assert.equal((await settings()).topic, 'edited-topic');
    await popup.fill('#topic', TOPIC);
    await popup.press('#topic', 'Tab');
    await eventually(async () => (await settings()).topic === TOPIC, 'topic restored');
  });

  await t.test('watch hours use 24-hour time', async () => {
    await popup.click('#add');
    const [start, end] = [popup.locator('.row input').nth(0), popup.locator('.row input').nth(1)];
    await end.fill('4:30 PM');
    await end.press('Tab');
    assert.match(await popup.textContent('#lectures-error'), /24-hour/);
    await end.fill('1830');
    await end.press('Tab');
    await start.fill('16:30');
    await start.press('Tab');
    assert.equal(await end.inputValue(), '18:30');
    await eventually(async () => { const [l] = (await settings()).lectures; return l.start === '16:30' && l.end === '18:30'; }, 'hours saved');
  });

  await t.test('opens a minimized window and arms', async () => {
    await setLectures([0, 1, 2, 3, 4, 5, 6].map(day => ({ day, start: '00:00', end: '23:59' })));
    await eventually(() => count('Quiz Alert Armed') === 1, 'armed alert');
    assert.equal((await quizWindow()).size, 'minimized');
    const heartbeat = sent.find(alert => alert.title === 'Quiz Watcher Stopped');
    assert.equal(heartbeat.in, '8m');
    assert.equal(heartbeat.url, `/${TOPIC}/quiz-heartbeat`);
  });

  await t.test('reopens after being closed, without a second alert', async () => {
    await quiz().close();
    await tick();
    await eventually(() => quiz(), 'window reopened');
    await sleep(1500);
    assert.equal(count('Quiz Alert Armed'), 1);
  });

  await t.test('pops up at once and delivers the alert when ntfy is back', async () => {
    ntfyDown = true;
    await show(question('What is the Fourier transform of a box'));
    await eventually(async () => { const w = await quizWindow(); return w.size === 'normal' && w.focused; }, 'window popped up');
    assert.ok(await worker.evaluate(() => chrome.offscreen.hasDocument()), 'chime player is open');
    await sleep(1000);
    assert.equal(count('Quiz Open'), 0);
    ntfyDown = false;
    await tick();
    await eventually(() => count('Quiz Open') === 1, 'alert delivered');
    await tick();
    assert.equal(count('Quiz Open'), 1);
    const alert = sent.find(a => a.title === 'Quiz Open');
    assert.equal(alert.priority, 'urgent');
    assert.equal(alert.click, 'https://pe.app/lecturer');
  });

  await t.test('clicking the quiz stops the chime', async () => {
    await popup.evaluate(() => chrome.runtime.onMessage.addListener(m => { if (m.type === 'stop') window.stopped = true; }));
    await quiz().click('h2');
    await eventually(() => popup.evaluate(() => window.stopped), 'stop message');
  });

  await t.test('a second question alerts again', async () => {
    await show(question('Is that system causal and also stable'));
    await eventually(() => count('Quiz Open') === 2, 'second alert');
  });

  await t.test('an unfamiliar screen after waiting alerts too', async () => {
    await show(WAITING);
    await sleep(1500);
    await show('<main>Enter your name please</main>');
    await eventually(() => count('Quiz Probably Open') === 1, 'probably open');
  });

  await t.test('a page that stays blank is reported', async () => {
    await show('');
    await eventually(() => count('Error - Check The Poll') === 1, 'error alert', 90);
  });

  await t.test('after the lecture it closes only when unused', async () => {
    await quiz().bringToFront();
    await setIdle('active');
    await setLectures([]);
    assert.ok(quiz(), 'stays open while in use');
    assert.ok(sent.some(alert => alert.method === 'DELETE'), 'stopped alert cancelled');
    await setIdle('idle');
    await tick();
    await eventually(() => !quiz(), 'window closed');
  });

  await t.test('Test Everything reports each part', async () => {
    await popup.click('#test');
    await eventually(async () => await popup.textContent('#result') === 'Alert sent to ntfy. Chime played. Quiz window opened.', 'all parts work');
  });
});
