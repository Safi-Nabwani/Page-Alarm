# Page Alarm

A Tampermonkey script that watches a Poll Everywhere page and alerts your phone through [ntfy](https://ntfy.sh) when a question opens. It only sends alerts; it never answers a poll.

## Why

I learn best by studying on my own rather than in lectures. Then one of my courses added pop quizzes that open at arbitrary times, with no alert when they do.

So I wrote a small browser script that watches the quiz page and notifies my phone. It worked, but it moved the problem: now I had to remember to open the tab and make sure it stayed alive. An alarm you have to keep checking isn't much of an alarm.

That shaped the project in two steps:

1. **Now:** the script watches itself too, and warns my phone if it stops working.
2. **Next:** a Chromium extension that opens the page on schedule, so there is no tab to remember.

## How it works

```
Poll page in a browser tab
        |  waiting screen gone, or a new question
        v
ntfy -> phone alert -> tap to open the poll
```

- **New questions:** alerts once per question and ignores live counters.
- **Lost connection:** retries undelivered alerts for up to 10 minutes.
- **Watcher stopped:** during lecture hours, a delayed ntfy alert is postponed every 3 minutes. If the laptop sleeps or the tab closes, that alert reaches you within about 8 minutes.
- **Stale page:** refreshes the waiting screen every 10 minutes.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) and add `page-alarm.user.js` as a new script.
2. Set your own hours in `LECTURES`, near the top of the script.
3. Open the poll page and subscribe to the topic it shows you in the ntfy app.
4. In the Tampermonkey menu, choose **Send a test alert**.

Keep the poll tab open and the computer awake during the lecture.

## Privacy

The ntfy topic is random and stored in Tampermonkey, not in this code. Anyone who knows a topic can read and send its alerts, so treat it like a password. Alerts contain a link to the poll page, but no question text.

## Limits

- Tested on a simulated poll page, not yet on a live question.
- Recognizes the English version of the waiting screen only.

## Tests

```
npm install
npx playwright install chromium
npm test
```
