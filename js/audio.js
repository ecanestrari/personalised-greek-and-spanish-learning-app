// One audio manager for the whole app. Only one sound plays at a time, and every
// play is cancellable, so a screen change can never leave audio stuck or doubled.
//
// Order of preference:
//   1. A pre-generated recording listed in audio/index.json (neural voice or family recording)
//   2. The device's own voice for the course language via speechSynthesis, guarded by a watchdog because
//      iOS sometimes never fires `onend`.

let index = {};          // text -> url (files shipped with the app)
let local = new Map();   // text -> object URL (native-speaker recordings on this device)
let el = null;           // single reused <audio>
let token = 0;           // increments on every play/stop; stale callbacks check it
let listeners = new Set();
let voice = null;
let voicesReady = null;
let voicesLoaded = false;

export async function init(base = '.') {
  try {
    const r = await fetch(`${base}/audio/index.json`, { cache: 'no-cache' });
    if (r.ok) {
      const map = await r.json();
      for (const [text, file] of Object.entries(map)) index[norm(text)] = `${base}/audio/${file}`;
    }
  } catch { /* no recordings yet: device voice only */ }
}

let lang = 'el-GR';
export function setLang(l) {
  if (l === lang && voicesReady) return;
  lang = l; voice = null; voicesLoaded = false;
  voicesReady = loadVoices();
}

function loadVoices() {
  return new Promise(resolve => {
    const ss = globalThis.speechSynthesis;
    if (!ss) return resolve(null);
    const pick = () => {
      const base = lang.split('-')[0].toLowerCase();
      const vs = ss.getVoices().filter(v => v.lang.replace('_', '-').toLowerCase().split('-')[0] === base);
      // Prefer enhanced/premium voices where the user has downloaded them.
      vs.sort((a, b) => score(b) - score(a));
      voice = vs[0] || null;
      return voice;
    };
    if (pick()) { voicesLoaded = true; return resolve(voice); }
    const done = () => { pick(); voicesLoaded = true; resolve(voice); };
    ss.addEventListener?.('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}
const score = v => (v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase() ? 5 : 0) + (/premium/i.test(v.name) ? 3 : 0) + (/enhanced|βελτιωμ/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0);

export const hasRecording = text => local.has(norm(text)) || !!index[norm(text)];
export function setLocalClips(map) { for (const u of local.values()) URL.revokeObjectURL(u); local = map; }
export const localCount = () => local.size;
// Does the device voice actually match the course's accent (e.g. es-AR, not es-ES)?
export const voiceKnown = () => voicesLoaded;
export const voiceMatches = () => !!voice && voice.lang.replace('_', '-').toLowerCase() === lang.toLowerCase();
const norm = t => t.trim();

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = (playing, text) => listeners.forEach(f => { try { f(playing, text); } catch {} });

export function stop() {
  token++;
  try { if (el) { el.pause(); el.removeAttribute('src'); el.load(); } } catch {}
  try { globalThis.speechSynthesis?.cancel(); } catch {}
  emit(false, null);
}

/** Play text. Resolves when finished, stopped or failed. Never rejects. */
export async function play(text, { rate = 1 } = {}) {
  stop();
  const my = ++token;
  emit(true, text);
  const finish = ok => { if (my === token) emit(false, null); return ok; };

  const url = local.get(norm(text)) || index[norm(text)];
  if (url) {
    try {
      el ||= new Audio();
      el.preload = 'auto';
      el.src = url;
      el.playbackRate = rate;
      el.preservesPitch = true;
      await el.play();
      await new Promise(res => {
        const end = () => { el.onended = el.onerror = el.onpause = null; res(); };
        el.onended = end; el.onerror = end; el.onpause = end;
      });
      return finish(true);
    } catch { if (my !== token) return false; /* fall through to device voice */ }
  }
  return finish(await speak(text, rate, my));
}

async function speak(text, rate, my) {
  const ss = globalThis.speechSynthesis;
  if (!ss || !globalThis.SpeechSynthesisUtterance) return false;
  // Stay synchronous when possible: iOS only allows speech started inside the tap itself.
  if (!voicesLoaded) { await voicesReady; if (my !== token) return false; }
  return new Promise(resolve => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = 0.92 * rate;   // device voices run fast for learners
    let settled = false;
    const done = ok => { if (settled) return; settled = true; clearTimeout(dog); resolve(ok); };
    u.onend = () => done(true);
    u.onerror = () => done(false);
    // Watchdog: iOS can drop onend. Estimate a generous duration and move on.
    const dog = setTimeout(() => { try { ss.cancel(); } catch {} done(true); }, 2500 + text.length * 110 / rate);
    try { ss.cancel(); ss.resume?.(); ss.speak(u); } catch { done(false); }
  });
}

export async function voiceStatus() {
  await voicesReady;
  const rec = local.size ? `${local.size} native recordings, otherwise ` : '';
  if (voice) return { kind: 'device', label: `${rec}device voice: ${voice.name} (${voice.lang})${voiceMatches() ? '' : ' (not the course accent)'}` };
  if (globalThis.speechSynthesis) return { kind: 'none', label: 'No voice for this language found on this device' };
  return { kind: 'none', label: 'Audio not available here' };
}

// ---- Recording for shadowing (microphone only while recording) ----

export const canRecord = () =>
  !!(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder) && window.top === window.self;

// Recording is defensive because iOS can (a) take a long time to open the microphone,
// (b) never fire MediaRecorder's "stop" event. Every wait has a time limit, the microphone
// is always released, and the caller is told if the recording auto-stopped.
const within = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
const MIME = () => ['audio/mp4', 'audio/webm', ''].find(t => !t || MediaRecorder.isTypeSupported?.(t));

export async function record({ maxMs = 12000, onAutoStop } = {}) {
  stop();                                   // never record over our own playback
  const stream = await within(navigator.mediaDevices.getUserMedia({ audio: true }), 30000, 'The microphone did not start.');
  const release = () => stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
  let rec;
  try {
    const type = MIME();
    rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  } catch (e) { release(); throw e; }
  const chunks = [];
  rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
  const stopped = new Promise(res => { rec.onstop = res; rec.onerror = res; });
  rec.start(250);                           // collect data as we go, so a lost "stop" event loses nothing
  let finished = null;
  const finish = async () => {
    finished ||= (async () => {
      clearTimeout(timer);
      try { if (rec.state !== 'inactive') { rec.requestData?.(); rec.stop(); } } catch {}
      await Promise.race([stopped, new Promise(r => setTimeout(r, 2500))]);
      release();                            // microphone off immediately
      if (!chunks.length) throw new Error('Nothing was recorded. Try again.');
      const blob = new Blob(chunks, { type: rec.mimeType || chunks[0].type || 'audio/mp4' });
      return { url: URL.createObjectURL(blob), blob };
    })();
    return finished;
  };
  const timer = setTimeout(() => { finish().then(r => onAutoStop?.(r), e => onAutoStop?.(null, e)); }, maxMs);
  return { stop: finish };
}

export async function playUrl(url) {
  stop();
  const my = ++token;
  emit(true, url);
  try {
    el ||= new Audio();
    el.src = url; el.playbackRate = 1;
    await el.play();
    await new Promise(res => { el.onended = el.onerror = el.onpause = () => res(); setTimeout(res, 15000); });
  } catch {}
  if (my === token) emit(false, null);
}
