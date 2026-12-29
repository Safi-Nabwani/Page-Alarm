<img src="docs/icon.svg" width="72" alt="">

# Page Alarm

A Chromium extension that opens your Poll Everywhere page during lectures and alerts your phone when a quiz opens. It only sends alerts; it never answers a quiz.

![Simulated demo: the quiz page opens minimized, then a quiz triggers a phone alert and a pop-up](docs/demo.gif)

## Why

As a self-learner, I'd rather learn on my own through recordings, books and articles than go to live lectures. Then one of my courses added pop quizzes that open at arbitrary times, with no alert when they do.

So I wrote a small browser script that watches the quiz page and notifies my phone. That helped, but I still had to open the tab myself and make sure it stayed on, or I'd miss the quiz.

The extension fixes that: it opens the page and watches it for me.

## How it works

```
Lecture starts -> quiz page opens, minimized
Quiz opens     -> phone alert + chime + window pops up
Lecture ends   -> window closes, unless you're using it
```

- **Closed by accident?** The window reopens itself.
- **No internet?** Alerts are kept and retried for 10 minutes.
- **Laptop died?** ntfy sends a "Quiz Watcher Stopped" alert after about 8 minutes of silence.

## Install

1. Clone this repo.
2. Open your browser's extensions page, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder.
3. Click the Page Alarm icon and add your quiz page and watch hours.
4. Subscribe to the topic it shows in the [ntfy](https://ntfy.sh) app. On Android, turn on **Instant delivery** for it.
5. Click **Test Everything**.

Keep the browser open and the laptop awake during lectures.

## Privacy

Your settings stay in your browser. Alerts go through ntfy and contain a link to the quiz page, but no question text. Anyone who knows your topic can read its alerts, so treat it like a password.

## Limits

- Tested on a simulated quiz page, not yet on a live quiz.
- Recognizes the English waiting screen only.

## Tests

`npm install`, `npx playwright install chromium`, then `npm test`. They run the extension in a real Chromium against a fake quiz page and a fake ntfy server.

## Also here

`page-alarm.user.js` is the original Tampermonkey script, for anyone who prefers a single file.

## Credits

Designed and directed by Safi Nabwani. Code written with [Claude](https://claude.ai), Anthropic's AI assistant.
