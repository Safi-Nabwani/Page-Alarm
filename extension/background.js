// The manager: opens and closes the quiz window, and sends the alerts.
import { SEC, MIN, CONFIRM, pollUrl, samePoll, validTopic, randomTopic, currentLecture, freshWatch, step } from './core.js';

const SERVER = 'https://ntfy.sh';
const BEAT_EVERY = 3 * MIN;    // during lectures ntfy holds a "stopped" alert,
const BEAT_DELAY = '8m';       // and each heartbeat postpones it
const REFRESH = 5 * MIN;       // refresh a waiting page, in case it went stale
const RETRY_LOAD = MIN;        // reload a broken page at most this often
const KEEP_TRYING = 10 * MIN;  // how long an undelivered alert is retried
const UNUSED_AFTER = 5 * 60;   // seconds without mouse or keyboard = not in use
const SOUND = { seconds: 7, volume: 1 };

const ALERTS = {
  armed: ['Quiz Alert Armed', 'The quiz page is being watched', 'default'],
  recovered: ['Quiz Alert Working Again', 'The waiting screen is back', 'default'],
  open: ['Quiz Open', 'A new question is on screen', 'urgent'],
  'maybe-open': ['Quiz Probably Open', 'The waiting screen is gone', 'urgent'],
  changed: ['Quiz Screen Changed', 'Maybe a new question, maybe only a counter', 'default'],
  problem: ['Error - Check The Poll', 'The quiz page is not loading properly', 'high'],
};

// ---- One job at a time, so two events never overwrite each other's state ---
let line = Promise.resolve();
function inTurn(job) {
  const result = line.then(job);
  line = result.catch(e => console.error('[page alarm]', e));
  return result;
}

let creating = null; // shared, so two callers on first run can't make two topics
async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  if (settings) return settings;
  creating ??= (async () => {
    const first = { enabled: true, url: '', topic: randomTopic(), lectures: [] };
    await chrome.storage.local.set({ settings: first });
    return first;
  })();
  return creating;
}
// Cleared when the browser closes, like the window it describes
const EMPTY = { lecture: null, closing: false, tabId: null, url: null, loadedAt: 0, watch: freshWatch(), beatAt: 0, beatTopic: null };
const getState = async () => ({ ...EMPTY, ...(await chrome.storage.session.get('state')).state });
const setState = state => chrome.storage.session.set({ state });

// ---- Phone alerts: stored until ntfy confirms them ------------------------
async function publish(method, topic, path, headers, body) {
  const r = await fetch(`${SERVER}/${topic}${path}`, { method, headers, body, signal: AbortSignal.timeout(10 * SEC) });
  if (!r.ok) throw Error('ntfy answered ' + r.status);
}
async function queueAlert(settings, [title, body, priority]) {
  const { outbox = [] } = await chrome.storage.local.get('outbox');
  outbox.push({ topic: settings.topic, title, body, priority, click: pollUrl(settings.url), until: Date.now() + KEEP_TRYING });
  await chrome.storage.local.set({ outbox });
}
async function deliver() {
  const { outbox = [] } = await chrome.storage.local.get('outbox');
  if (!outbox.length) return true;
  const left = [];
  for (const a of outbox) {
    if (Date.now() > a.until) continue;
    try {
      await publish('POST', a.topic, '', { Title: a.title, Priority: a.priority, ...(a.click && { Click: a.click }) }, a.body);
    } catch (e) { console.warn('[page alarm]', e.message); left.push(a); }
  }
  await chrome.storage.local.set({ outbox: left });
  return left.length === 0;
}

// ---- Sound -----------------------------------------------------------------
let making = null;
async function playSound() {
  try {
    if (!(await chrome.offscreen.hasDocument())) {
      making ??= chrome.offscreen.createDocument({
        url: 'sound.html', reasons: ['AUDIO_PLAYBACK'], justification: 'Play a chime when a quiz opens',
      }).finally(() => { making = null; });
      await making;
    }
    const r = await chrome.runtime.sendMessage({ type: 'play', ...SOUND });
    return !!r?.ok;
  } catch (e) { console.error('[page alarm] sound', e); return false; }
}
async function stopSound() {
  if (await chrome.offscreen?.hasDocument()) await chrome.runtime.sendMessage({ type: 'stop' }).catch(() => {});
}

// ---- The quiz window ---------------------------------------------------------
const getTab = id => id === null ? null : chrome.tabs.get(id).catch(() => null);

async function openWindow(state, url) {
  // Take over a quiz window left from before a browser or extension restart
  for (const tab of await chrome.tabs.query({ url: ['https://pe.app/*', 'https://*.pollev.com/*'] })) {
    if (!samePoll(tab.url, url)) continue;
    const win = await chrome.windows.get(tab.windowId, { populate: true });
    if (win.tabs.length !== 1) continue;
    state.tabId = tab.id;
    await chrome.tabs.reload(tab.id);
    break;
  }
  if (!(await getTab(state.tabId))) {
    const win = await chrome.windows.create({ url, state: 'minimized', focused: false });
    state.tabId = win.tabs[0].id;
  }
  await chrome.tabs.update(state.tabId, { autoDiscardable: false });
  Object.assign(state, { url, loadedAt: Date.now() });
}
async function popUp(state) {
  const tab = await getTab(state.tabId);
  if (!tab) return;
  const win = await chrome.windows.get(tab.windowId);
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(win.id, win.state === 'minimized' ? { state: 'normal', focused: true } : { focused: true });
  // Windows can refuse to bring it to the front; then the taskbar icon blinks
  if (!(await chrome.windows.get(win.id)).focused) await chrome.windows.update(win.id, { drawAttention: true });
}
async function inUse(tab) {
  const win = await chrome.windows.get(tab.windowId);
  return win.focused && tab.active && (await chrome.idle.queryState(UNUSED_AFTER)) === 'active';
}

// ---- Acting on what the page shows -------------------------------------------
async function handleReading(settings, state, reading) {
  const { watch, events } = step(state.watch, reading, Date.now());
  state.watch = watch;
  await setState(state); // first, so a crash below can't repeat the alert
  for (const event of events) {
    if (event === 'open' || event === 'maybe-open') {
      playSound(); // the laptop reacts at once, without waiting for the network
      await popUp(state).catch(e => console.error('[page alarm] pop-up', e));
    }
    await queueAlert(settings, ALERTS[event]);
  }
  if (events.length) await deliver();
  if (watch.kind === 'maybe' && watch.question === null) setTimeout(() => inTurn(tick), CONFIRM + 200);
  await showBadge(state);
}
async function showBadge(state) {
  const on = state.lecture !== null && !state.closing;
  const bad = on && state.watch.problem;
  await chrome.action.setBadgeBackgroundColor({ color: bad ? '#d9382c' : '#6b4ee6' });
  await chrome.action.setBadgeText({ text: bad ? '!' : on ? 'ON' : '' });
}

async function cancelBeat(state) {
  if (!state.beatTopic) return;
  // If this fails, beatTopic stays set and the next tick tries again
  await publish('DELETE', state.beatTopic, '/quiz-heartbeat').then(() => { state.beatTopic = null; state.beatAt = 0; }, () => {});
}

// ---- Runs every 30 seconds, and after any change -------------------------------
async function tick() {
  const settings = await getSettings();
  const state = await getState();
  const url = pollUrl(settings.url);
  const ready = settings.enabled && url && validTopic(settings.topic);
  const lecture = ready ? currentLecture(settings.lectures, new Date()) : null;

  if (lecture) await watchLecture(settings, state, url, lecture);
  else await finishLecture(state);
  await deliver();
}

async function watchLecture(settings, state, url, lecture) {
  if (state.lecture !== lecture || state.closing || state.url !== url) {
    if (state.url && state.url !== url && await getTab(state.tabId)) await chrome.tabs.update(state.tabId, { url });
    Object.assign(state, { lecture, closing: false, url, watch: freshWatch(), loadedAt: Date.now() });
  }
  chrome.power.requestKeepAwake('system');
  if (state.beatTopic && state.beatTopic !== settings.topic) await cancelBeat(state);

  const tab = await getTab(state.tabId);
  if (!tab) await openWindow(state, url);
  await setState(state);

  if (tab) {
    const onPage = samePoll(tab.url, url);
    const reading = onPage && await chrome.tabs.sendMessage(tab.id, { type: 'read' }).catch(() => null);
    const busy = await inUse(tab);
    // Someone signing in inside the quiz window is not a problem
    if (onPage || !busy) await handleReading(settings, state, reading || { kind: 'unreachable', text: '' });
    const age = Date.now() - state.loadedAt;
    const { kind } = state.watch;
    if (!busy && ((kind === 'waiting' && age >= REFRESH) || (kind === 'problem' && age >= RETRY_LOAD))) {
      state.loadedAt = Date.now();
      await chrome.tabs.update(tab.id, { url });
    }
  }
  if (Date.now() - state.beatAt >= BEAT_EVERY) {
    await publish('POST', settings.topic, '/quiz-heartbeat',
      { Title: 'Quiz Watcher Stopped', Priority: 'urgent', In: BEAT_DELAY, Click: url },
      'No sign of life from your laptop. Open the quiz page yourself.')
      .then(() => { state.beatAt = Date.now(); state.beatTopic = settings.topic; }, e => console.warn('[page alarm]', e.message));
  }
  await setState(state);
  await showBadge(state);
}

async function finishLecture(state) {
  if (state.lecture === null && state.tabId === null && !state.beatTopic) return;
  chrome.power.releaseKeepAwake();
  await cancelBeat(state);
  state.closing = true;
  const tab = await getTab(state.tabId);
  if (tab && await inUse(tab)) { await setState(state); return showBadge(state); }
  if (tab) await chrome.tabs.remove(tab.id);
  await setState({ ...EMPTY, beatTopic: state.beatTopic });
  await showBadge(EMPTY);
}

// "Test Everything" from the popup: the same steps as a real quiz
async function testAll() {
  const settings = await getSettings();
  const state = await getState();
  const url = pollUrl(settings.url);
  await queueAlert(settings, ['Test Alert', 'Your phone alerts work', 'urgent']);
  const sound = await playSound();
  if (url) {
    if (!(await getTab(state.tabId))) { await openWindow(state, url); state.closing = state.lecture === null; }
    await setState(state);
    await popUp(state);
  }
  return { sound, phone: await deliver(), window: !!url };
}

// ---- Events ----------------------------------------------------------------------
async function start() {
  await chrome.alarms.create('tick', { periodInMinutes: 0.5 });
  await inTurn(tick);
}
chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);
chrome.alarms.onAlarm.addListener(() => { inTurn(tick); });

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'reading' && sender.tab) {
    inTurn(async () => {
      const state = await getState();
      if (sender.tab.id !== state.tabId || state.lecture === null || state.closing) return;
      if (!samePoll(sender.url, state.url)) return;
      await handleReading(await getSettings(), state, message.reading);
    });
  } else if (message.type === 'touched') {
    stopSound();
  } else if (message.type === 'settings') {
    inTurn(tick).finally(() => reply({}));
    return true;
  } else if (message.type === 'test') {
    inTurn(testAll).then(reply, e => reply({ error: e.message }));
    return true;
  } else if (message.type === 'get') {
    Promise.all([getSettings(), getState()]).then(([settings, state]) => reply({ settings, state }));
    return true;
  }
});
