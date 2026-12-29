// The extension's decisions, tested without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentLecture, nextLecture, parseTime, pollUrl, freshWatch, step } from '../extension/core.js';

const lectures = [
  { day: 3, start: '09:20', end: '11:40' },
  { day: 4, start: '09:20', end: '11:40' },
];
const at = (date, hour, minute) => new Date(2027, 0, date, hour, minute); // Jan 6 is a Wednesday

// Feeds [second, kind, text] readings through step() and lists the events
function events(...readings) {
  let watch = freshWatch();
  const out = [];
  for (const [second, kind, text = ''] of readings) {
    const result = step(watch, { kind, text }, second * 1000);
    watch = result.watch;
    out.push(...result.events);
  }
  return out;
}

test('watches only during lecture hours', () => {
  assert.equal(currentLecture(lectures, at(6, 9, 19)), null);
  assert.ok(currentLecture(lectures, at(6, 9, 20)));
  assert.ok(currentLecture(lectures, at(7, 11, 39)));
  assert.equal(currentLecture(lectures, at(7, 11, 40)), null);
  assert.equal(currentLecture(lectures, at(5, 10, 0)), null);
});

test('finds the next lecture', () => {
  assert.equal(nextLecture(lectures, at(6, 12, 0)).day, 4);
  assert.equal(nextLecture(lectures, at(7, 12, 0)).day, 3);
});

test('reads 24-hour times', () => {
  for (const [typed, time] of [['16:30', '16:30'], ['1630', '16:30'], ['930', '09:30'], ['9:05', '09:05'], ['16', '16:00'], ['00:00', '00:00']])
    assert.equal(parseTime(typed), time, typed);
  for (const bad of ['', '24:00', '16:60', '4:30 PM', 'abc', '16:3']) assert.equal(parseTime(bad), null, bad);
});

test('accepts only presenter pages', () => {
  for (const good of ['pe.app/x', 'https://pe.app/x/', 'http://PollEv.com/x?y=1']) assert.ok(pollUrl(good), good);
  for (const bad of ['', 'pe.app', 'example.com/x', 'pe.app/a/b', 'javascript:alert(1)']) assert.equal(pollUrl(bad), null, bad);
});

test('alerts once per question and ignores live counters', () => {
  assert.deepEqual(events(
    [1, 'waiting'],
    [2, 'question', 'What is a filter 0'],
    [3, 'question', 'What is a filter 5'],
    [9, 'question', 'Is this system causal'],
  ), ['armed', 'open', 'open']);
});

test('alerts again when the same question reopens', () => {
  assert.deepEqual(events([1, 'waiting'], [2, 'question', 'Same'], [9, 'waiting'], [12, 'question', 'Same']), ['armed', 'open', 'open']);
});

test('an unfamiliar screen counts only if it stays', () => {
  assert.deepEqual(events([1, 'waiting'], [2, 'other', 'Your name'], [3, 'waiting']), ['armed']);
  assert.deepEqual(events([1, 'waiting'], [2, 'other', 'Your name'], [7, 'other', 'Your name']), ['armed', 'maybe-open']);
});

test('reports a broken page once, then its recovery', () => {
  assert.deepEqual(events([1, 'waiting'], [2, 'unreachable'], [30, 'empty'], [50, 'unreachable'], [90, 'empty'], [95, 'waiting']),
    ['armed', 'problem', 'recovered']);
});
