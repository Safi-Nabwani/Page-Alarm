// Pure decisions: no browser calls here, so everything can be tested directly.

export const SEC = 1000;
export const MIN = 60 * SEC;
export const CONFIRM = 4 * SEC;        // an unfamiliar screen must stay this long
export const PROBLEM_AFTER = 45 * SEC; // blank, broken or unreachable this long = problem
export const MINOR_GAP = 2 * MIN;      // limit for "screen changed" alerts

const HOSTS = ['pe.app', 'pollev.com', 'www.pollev.com'];
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// "pe.app/name" -> "https://pe.app/name", or null if it isn't a presenter page
export function pollUrl(input) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : 'https://' + input.trim()); }
  catch { return null; }
  const name = url.pathname.split('/').filter(Boolean);
  if (!HOSTS.includes(url.hostname) || name.length !== 1) return null;
  return 'https://' + url.hostname + '/' + name[0];
}

export function samePoll(a, b) {
  const x = pollUrl(a || ''), y = pollUrl(b || '');
  return !!x && !!y && x.split('/').pop().toLowerCase() === y.split('/').pop().toLowerCase();
}

export const validTopic = t => /^[A-Za-z0-9_-]{1,64}$/.test(t);

export function randomTopic() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return 'poll-' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

// "16:30", "1630", "930" or "16" -> "16:30" style 24-hour time, or null
export function parseTime(input) {
  const [, h, m = '0'] = input.trim().match(/^(\d{1,2})(?::?(\d{2}))?$/) || [];
  if (h === undefined || h > 23 || m > 59) return null;
  return h.padStart(2, '0') + ':' + m.padStart(2, '0');
}
const minutes = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const validLecture = l => l.day >= 0 && l.day <= 6 &&
  parseTime(l.start) === l.start && parseTime(l.end) === l.end && minutes(l.start) < minutes(l.end);

// A key naming the lecture happening now, or null. Overlapping rows count as one.
export function currentLecture(lectures, now) {
  const t = now.getHours() * 60 + now.getMinutes();
  const on = lectures.some(l => validLecture(l) && l.day === now.getDay() && t >= minutes(l.start) && t < minutes(l.end));
  if (!on) return null;
  const first = lectures.filter(l => validLecture(l) && l.day === now.getDay() && t >= minutes(l.start) && t < minutes(l.end))
    .map(l => l.start).sort()[0];
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${first}`;
}

export function nextLecture(lectures, now) {
  const t = now.getHours() * 60 + now.getMinutes();
  const away = l => { const d = (l.day - now.getDay() + 7) % 7 * 1440 + minutes(l.start) - t; return d > 0 ? d : d + 10080; };
  return lectures.filter(validLecture).sort((a, b) => away(a) - away(b))[0] || null;
}

// Mostly the same words, ignoring numbers = the same question with a live counter
const words = s => new Set(s.toLowerCase().match(/\p{L}+/gu) || []);
export function similar(a, b) {
  const x = words(a), y = words(b);
  if (!x.size && !y.size) return true;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both) >= 0.7;
}

export const freshWatch = () => ({ kind: '', since: 0, armed: false, sawWaiting: false, question: null, asked: 0, problem: false });

// One look at the page. Returns the new watch state and the events to act on.
// reading.kind: waiting | question | other | empty | unreachable
export function step(old, reading, now) {
  const w = { ...old }, events = [];
  const kind = reading.kind === 'waiting' ? 'waiting'
    : reading.kind === 'question' ? 'question'
    : reading.kind === 'other' && w.sawWaiting ? 'maybe' : 'problem';
  if (kind !== w.kind) { w.kind = kind; w.since = now; }
  const lasted = now - w.since;

  if (kind === 'problem') {
    if (lasted >= PROBLEM_AFTER && !w.problem) { w.problem = true; events.push('problem'); }
    return { watch: w, events };
  }
  if (kind === 'maybe' && lasted < CONFIRM) return { watch: w, events };

  if (kind === 'waiting') {
    if (!w.armed) events.push('armed');
    else if (w.problem) events.push('recovered');
    Object.assign(w, { armed: true, sawWaiting: true, question: null, problem: false });
    return { watch: w, events };
  }
  w.armed = true;
  w.problem = false;
  if (w.question === null || !similar(w.question, reading.text)) {
    Object.assign(w, { question: reading.text, asked: now });
    events.push(kind === 'question' ? 'open' : 'maybe-open');
  } else if (w.question !== reading.text && now - w.asked >= MINOR_GAP) {
    Object.assign(w, { question: reading.text, asked: now });
    events.push('changed');
  }
  return { watch: w, events };
}
