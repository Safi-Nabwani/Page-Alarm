// ==UserScript==
// @name         Page Alarm
// @namespace    page-alarm
// @version      4.0
// @description  Alerts your phone through ntfy when a Poll Everywhere question opens, or when the watcher stops working
// @match        https://pe.app/*
// @match        https://pollev.com/*
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      ntfy.sh
// ==/UserScript==

(() => {
  'use strict';

  // ---- Settings -----------------------------------------------------------
  // day: 0 = Sunday, 1 = Monday ... 6 = Saturday (your computer's local time)
  const LECTURES = [
    // Example hours: replace them with your own
    { day: 2, start: '10:00', end: '12:00' },
    { day: 4, start: '14:00', end: '16:00' },
  ];
  const SERVER = 'https://ntfy.sh';
  const SEC = 1000, MIN = 60 * SEC;
  const CHECK_GAP = 1 * SEC;      // at most one check per second
  const TICK = 5 * SEC;           // safety check even if the page is silent
  const CONFIRM = 4 * SEC;        // how long an unfamiliar screen must stay
  const PROBLEM_AFTER = 45 * SEC; // blank or error page for this long = problem
  const MINOR_GAP = 2 * MIN;      // limit for "question changed slightly" alerts
  const BEAT_EVERY = 3 * MIN;     // heartbeat during lectures
  const BEAT_DELAY = '8m';        // silence this long = "watcher stopped" alert
  const REFRESH = 10 * MIN;       // refresh a waiting page, in case it went stale
  const RETRY_FOR = 10 * MIN;     // keep retrying an undelivered alert this long

  // Only a presenter page such as pe.app/name, not the site's home page
  if (!/^\/[^/]+\/?$/.test(location.pathname)) return;

  // ---- Private topic, stored in Tampermonkey and never in this file --------
  function randomTopic() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return 'poll-' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let topic = GM_getValue('topic', '');
  if (!topic) {
    topic = randomTopic();
    GM_setValue('topic', topic);
    showTopic();
  }
  function showTopic() {
    prompt('Subscribe to this private topic in the ntfy app on your phone:', topic);
  }
  function changeTopic() {
    const answer = prompt('New ntfy topic. Make it long and hard to guess: anyone who knows it can read and send alerts.', topic);
    if (answer === null) return;
    const next = answer.trim();
    if (next === topic) return;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(next)) {
      alert('Topic not changed. Use 1 to 64 letters, digits, - or _ with no spaces.');
      return;
    }
    // Cancel the "watcher stopped" alert waiting on the old topic
    if (saved.active) request('DELETE', '/watcher-heartbeat', {}, undefined, true);
    topic = next;
    GM_setValue('topic', topic);
    save({ beat: 0 });
    alertPhone('Topic changed', 'Alerts now arrive on this topic', 'default');
    heartbeat();
  }

  // ---- State that survives a refresh of this tab ---------------------------
  const KEY = 'page-alarm:' + location.pathname;
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { /* start fresh */ }
  function save(changes) {
    Object.assign(saved, changes);
    try { sessionStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* memory only */ }
  }

  // ---- Sending, with retries -----------------------------------------------
  let pending = 0;
  function request(method, path, headers, body, retry) {
    const began = Date.now();
    const url = SERVER + '/' + topic + path; // fixed now, so retries keep their topic
    let wait = 5 * SEC;
    if (retry) pending++;
    const finish = () => { if (retry) pending--; };
    const failed = why => {
      console.warn('[poll alarm] ntfy failed:', why);
      if (!retry || Date.now() - began > RETRY_FOR) return finish();
      setTimeout(attempt, wait);
      wait = Math.min(wait * 2, MIN);
    };
    const attempt = () => GM_xmlhttpRequest({
      method, url, headers, data: body, timeout: 15 * SEC,
      onload: r => (r.status >= 200 && r.status < 300) ? finish() : failed('HTTP ' + r.status),
      onerror: () => failed('network error'),
      ontimeout: () => failed('timeout'),
    });
    attempt();
  }
  function alertPhone(title, body, priority) {
    request('POST', '', { Title: title, Priority: priority, Click: location.href }, body, true);
  }

  // ---- "Watcher stopped" alert: ntfy holds it, each heartbeat postpones it --
  const minutes = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
  function inLecture(now = new Date()) {
    const t = now.getHours() * 60 + now.getMinutes();
    return LECTURES.some(l => l.day === now.getDay() && t >= minutes(l.start) && t < minutes(l.end));
  }
  function heartbeat() {
    const active = inLecture();
    if (active && !saved.active) {
      save({ active: true, beat: 0 });
      alertPhone('Lecture watch started', 'The poll page is being watched', 'default');
    } else if (!active && saved.active) {
      save({ active: false });
      request('DELETE', '/watcher-heartbeat', {}, undefined, true);
    }
    if (active && Date.now() - (saved.beat || 0) >= BEAT_EVERY) {
      save({ beat: Date.now() });
      request('POST', '/watcher-heartbeat',
        { Title: 'Poll watcher stopped', Priority: 'urgent', In: BEAT_DELAY, Click: location.href },
        'No sign of life from your laptop. Open the poll page yourself.', false);
    }
  }

  // ---- Reading the page ----------------------------------------------------
  const WAITING = /waiting\s+for\s+[\s\S]+?presentation\s+to\s+start/i;
  const RESPONDING = /responding as/i;
  const BROKEN = /something went wrong|connection (was )?lost|reconnecting|you.re offline|page not found/i;

  function readPage() {
    const all = document.body.innerText;
    if (WAITING.test(all)) return { kind: 'waiting' };
    const at = all.search(RESPONDING);
    const main = document.querySelector('main');
    let text = main ? main.innerText : all;
    const cut = text.search(RESPONDING);
    if (cut >= 0) text = text.slice(0, cut);
    text = text.replace(/\s+/g, ' ').trim();
    if (at >= 0) return { kind: 'question', text, sure: true };
    if (!text || (text.length < 200 && BROKEN.test(text))) return { kind: 'problem' };
    // The waiting screen was replaced by something unfamiliar, e.g. a name prompt
    return saved.sawWaiting ? { kind: 'question', text, sure: false } : { kind: 'problem' };
  }

  // Same words apart from numbers = probably the same question with a live counter
  const words = s => new Set(s.toLowerCase().match(/\p{L}+/gu) || []);
  function similar(a, b) {
    const x = words(a), y = words(b);
    if (!x.size && !y.size) return true;
    let both = 0;
    for (const w of x) if (y.has(w)) both++;
    return both / (x.size + y.size - both) >= 0.7;
  }

  // ---- Deciding what to send -----------------------------------------------
  const loadedAt = Date.now();
  let kind = '', since = 0, problemSent = false, lastCheck = 0, queued = false;

  function check() {
    lastCheck = Date.now();
    const page = readPage();
    if (page.kind !== kind) { kind = page.kind; since = lastCheck; }
    const lasted = lastCheck - since;

    if (kind === 'waiting') {
      problemSent = false;
      if (!saved.sawWaiting || saved.question !== undefined) save({ sawWaiting: true, question: undefined });
      if (lastCheck - loadedAt >= REFRESH && pending === 0) location.reload();
      return;
    }
    if (kind === 'problem') {
      if (lasted >= PROBLEM_AFTER && !problemSent) {
        problemSent = true;
        alertPhone('Check the poll tab', 'No waiting screen or question found', 'high');
      }
      return;
    }
    problemSent = false;
    if (!page.sure && lasted < CONFIRM) return;
    if (saved.question === undefined || !similar(saved.question, page.text)) {
      save({ question: page.text, asked: lastCheck });
      alertPhone(page.sure ? 'Poll question open' : 'Poll probably open',
        page.sure ? 'A new question is on screen' : 'The waiting screen is gone', 'urgent');
    } else if (saved.question !== page.text && lastCheck - saved.asked >= MINOR_GAP) {
      save({ question: page.text, asked: lastCheck });
      alertPhone('Poll screen changed slightly', 'Maybe a new question, maybe only a counter', 'default');
    }
  }

  // Runs at most once a second but is never postponed: the waiting screen's
  // moving dots change the page constantly, which would keep resetting a debounce.
  function schedule() {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; check(); }, Math.max(0, CHECK_GAP - (Date.now() - lastCheck)));
  }

  // ---- Start ---------------------------------------------------------------
  GM_registerMenuCommand('Send a test alert', () =>
    alertPhone('Test alert', 'ntfy is working', 'urgent'));
  GM_registerMenuCommand('Show my ntfy topic', showTopic);
  GM_registerMenuCommand('Change my ntfy topic', changeTopic);

  new MutationObserver(schedule)
    .observe(document.body, { childList: true, subtree: true, characterData: true });
  setInterval(() => { heartbeat(); schedule(); }, TICK);

  if (!saved.armed) {
    save({ armed: true });
    alertPhone('Poll alarm armed', 'Leave this tab open', 'default');
  }
  heartbeat();
  schedule();
})();
