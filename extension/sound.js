// Chime: a four-note tune with a soft echo, repeated for the chosen length.
const EVERY = 2.5;
let context, master;

function note(freq, at, length, gain) {
  const osc = context.createOscillator(), env = context.createGain(), t = context.currentTime + 0.05 + at;
  osc.frequency.value = freq;
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(env).connect(master);
  osc.start(t);
  osc.stop(t + length + 0.02);
}
function stop() {
  master?.disconnect();
  master = null;
}
async function play({ seconds, volume }) {
  context ??= new AudioContext();
  await context.resume();
  stop();
  master = context.createGain();
  master.gain.value = volume;
  master.connect(context.destination);
  for (let i = 0; i < Math.max(1, Math.round(seconds / EVERY)); i++)
    [659.25, 783.99, 987.77, 1318.5].forEach((freq, n) => {
      note(freq, i * EVERY + n * 0.22, 1, 0.35);
      note(freq, i * EVERY + n * 0.22 + 0.35, 0.7, 0.09);
    });
  return context.state === 'running';
}
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.type === 'stop') stop();
  if (message.type !== 'play') return;
  play(message).then(ok => reply({ ok }), () => reply({ ok: false }));
  return true;
});
