// The eyes: reads the poll page and reports what is on screen. Decides nothing.
(() => {
  const WAITING = /waiting\s+for\s+[\s\S]+?presentation\s+to\s+start/i;
  const RESPONDING = /responding as/i;
  const BROKEN = /something went wrong|connection (was )?lost|reconnecting|you.re offline|page not found/i;

  function read() {
    const all = document.body ? document.body.innerText : '';
    if (WAITING.test(all)) return { kind: 'waiting', text: '' };
    const main = document.querySelector('main');
    let text = main ? main.innerText : all;
    const cut = text.search(RESPONDING);
    if (cut >= 0) text = text.slice(0, cut);
    text = text.replace(/\s+/g, ' ').trim();
    if (RESPONDING.test(all)) return { kind: 'question', text };
    if (!text || (text.length < 200 && BROKEN.test(text))) return { kind: 'empty', text: '' };
    return { kind: 'other', text };
  }

  let last = '', lastAt = 0, queued = false;
  const tell = message => {
    // Fails only if the extension was just updated or removed; the page then goes quiet
    try { chrome.runtime.sendMessage(message).catch(() => {}); } catch { observer.disconnect(); }
  };
  function report() {
    queued = false;
    lastAt = Date.now();
    const reading = read(), key = JSON.stringify(reading);
    if (key === last) return;
    last = key;
    tell({ type: 'reading', reading });
  }
  // At most once a second, but never postponed: the waiting dots change constantly
  function schedule() {
    if (queued) return;
    queued = true;
    setTimeout(report, Math.max(0, 1000 - (Date.now() - lastAt)));
  }
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.type === 'read') reply(read());
  });
  for (const name of ['pointerdown', 'keydown'])
    addEventListener(name, e => { if (e.isTrusted) tell({ type: 'touched' }); }, { capture: true, passive: true });
  schedule();
})();
