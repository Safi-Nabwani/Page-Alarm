import { DAYS, parseTime, pollUrl, validTopic, validLecture, nextLecture } from './core.js';

const $ = id => document.getElementById(id);
let settings, state;

async function load() {
  ({ settings, state } = await chrome.runtime.sendMessage({ type: 'get' }));
}
// Stores every valid keystroke. A popup can close at any moment, and a field
// still being edited then never fires "change".
function keep(changes) {
  Object.assign(settings, changes);
  chrome.storage.local.set({ settings });
}
async function save(changes) {
  Object.assign(settings, changes);
  await chrome.storage.local.set({ settings });
  showStatus();
  await chrome.runtime.sendMessage({ type: 'settings' });
  await load();
  showStatus();
}
// How long until a lecture that starts on this weekday, in words
function away({ day, start }, now) {
  const [h, m] = start.split(':').map(Number), at = new Date(now);
  at.setHours(h, m, 0, 0);
  at.setDate(at.getDate() + (day - now.getDay() + 7) % 7);
  if (at <= now) at.setDate(at.getDate() + 7);
  const minutes = Math.ceil((at - now) / 60000);
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day'];
  return `in ${n} ${unit}${n === 1 ? '' : 's'}`;
}
function describe() {
  const now = new Date(), next = nextLecture(settings.lectures, now), { watch } = state;
  if (!settings.enabled) return ['off', 'Off', 'Turn it on to watch your lectures.'];
  if (!settings.url) return ['', 'Add your quiz page', 'Then it knows what to watch.'];
  if (!next) return ['', 'Add your watch hours', 'Then it knows when to watch.'];
  if (state.lecture !== null && !state.closing) {
    if (watch.problem) return ['alert', 'Error - Check The Poll', 'The quiz page is not loading properly.'];
    if (watch.question !== null) return ['alert', watch.kind === 'question' ? 'Quiz Open' : 'Quiz Probably Open', 'Go answer it!'];
    return watch.armed ? ['live', 'Watching now', 'Your phone rings when a quiz opens.'] : ['live', 'Opening the quiz page...', 'This takes a few seconds.'];
  }
  return ['', 'Ready', `Next: ${DAYS[next.day]} ${next.start}, ${away(next, now)}`];
}
function showStatus() {
  const [tone, title, detail] = describe(), [b, span] = $('status').children;
  $('card').className = 'card ' + tone;
  if (b.textContent !== title) b.textContent = title;
  if (span.textContent !== detail) span.textContent = detail;
}
function drawLectures(rows) {
  $('lectures').replaceChildren(...rows.map((l, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    const day = document.createElement('select');
    day.setAttribute('aria-label', 'Day');
    day.append(...DAYS.map((name, n) => new Option(name, n, false, n === l.day)));
    // Plain text, because the browser's own time field shows AM/PM in some languages
    const time = (value, label) => Object.assign(document.createElement('input'),
      { type: 'text', value, ariaLabel: label + ', 24-hour time', placeholder: '16:30' });
    const start = time(l.start, 'From'), end = time(l.end, 'Until');
    const remove = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', ariaLabel: 'Remove' });
    row.append(day, start, end, remove);
    row.oninput = () => {
      const rows = readRows().map(l => ({ ...l, start: parseTime(l.start), end: parseTime(l.end) }));
      if (rows.every(l => l.start && l.end && validLecture(l))) keep({ lectures: rows });
    };
    row.onchange = e => {
      if (e.target !== day) e.target.value = parseTime(e.target.value) ?? e.target.value;
      saveLectures();
    };
    remove.onclick = () => { drawLectures(readRows().filter((_, n) => n !== i)); saveLectures(); };
    return row;
  }));
}
const readRows = () => [...$('lectures').children].map(row => {
  const [day, start, end] = row.children;
  return { day: Number(day.value), start: start.value, end: end.value };
});
function saveLectures() {
  const rows = readRows(), good = rows.every(validLecture);
  const readable = rows.every(l => parseTime(l.start) && parseTime(l.end));
  $('lectures-error').textContent = good ? '' : readable
    ? 'Not saved: the end must be after the start.' : 'Not saved: use 24-hour times like 16:30.';
  if (good) save({ lectures: rows });
}

await load();
$('enabled').checked = settings.enabled;
$('url').value = settings.url;
$('topic').value = settings.topic;
drawLectures(settings.lectures);
showStatus();
// Keep the status fresh while the popup stays open. Only the state, so typing is never undone
setInterval(async () => {
  const fresh = await chrome.runtime.sendMessage({ type: 'get' }).catch(() => null);
  if (fresh) { state = fresh.state; showStatus(); }
}, 2000);

$('enabled').onchange = e => save({ enabled: e.target.checked });
$('url').oninput = e => { const url = pollUrl(e.target.value); if (url) keep({ url }); };
$('url').onchange = e => {
  const url = pollUrl(e.target.value);
  $('url-error').textContent = url ? '' : 'Not saved: use a link like pe.app/lecturer';
  if (url) { e.target.value = url; save({ url }); }
};
$('topic').oninput = e => { const topic = e.target.value.trim(); if (validTopic(topic)) keep({ topic }); };
$('topic').onchange = e => {
  const topic = e.target.value.trim(), good = validTopic(topic);
  $('topic-error').textContent = good ? '' : 'Not saved: use 1 to 64 letters, digits, - or _';
  if (good) { e.target.value = topic; save({ topic }); }
};
$('add').onclick = () => { drawLectures([...readRows(), { day: 0, start: '10:00', end: '12:00' }]); saveLectures(); };
$('copy').onclick = async () => {
  await navigator.clipboard.writeText(settings.topic);
  $('copy').textContent = 'Copied';
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500);
};
$('test').onclick = async () => {
  $('test').disabled = true;
  $('result').textContent = 'Testing...';
  const r = await chrome.runtime.sendMessage({ type: 'test' });
  $('result').textContent = r.error ? 'Test failed: ' + r.error
    : [r.phone ? 'Alert sent to ntfy.' : 'Could not reach ntfy, retrying.',
       r.sound ? 'Chime played.' : 'The chime could not play.',
       r.window ? 'Quiz window opened.' : 'Add a quiz page to test the window.'].join(' ');
  $('test').disabled = false;
};
