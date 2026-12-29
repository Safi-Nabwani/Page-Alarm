// Chime: a four-note tune with a soft echo, repeated for the chosen length.
const EVERY = 2.5;
const BOOST = 3.5; // the limiter below keeps this loud without distortion
let context, limiter, master;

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
  if (!context) {
    context = new AudioContext();
    limiter = new DynamicsCompressorNode(context, { threshold: -6, knee: 0, ratio: 20, attack: 0.002, release: 0.1 });
    limiter.connect(context.destination);
  }
  await context.resume();
  stop();
  master = context.createGain();
  master.gain.value = volume * BOOST;
  master.connect(limiter);
  for (let i = 0; i < Math.max(1, Math.round(seconds / EVERY)); i++)
    [659.25, 783.99, 987.77, 1318.5].forEach((freq, n) => {
      note(freq, i * EVERY + n * 0.22, 1, 0.35);
      note(freq, i * EVERY + n * 0.22 + 0.35, 0.7, 0.09);
      // Overtones, which small laptop speakers play more clearly
      note(freq * 2, i * EVERY + n * 0.22, 0.8, 0.14);
      note(freq * 3, i * EVERY + n * 0.22, 0.5, 0.07);
    });
  return context.state === 'running';
}
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.type === 'stop') stop();
  if (message.type !== 'play') return;
  play(message).then(ok => reply({ ok }), () => reply({ ok: false }));
  return true;
});
