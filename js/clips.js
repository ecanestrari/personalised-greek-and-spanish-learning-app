// Native-speaker recordings, stored only on this device (IndexedDB).
// They can be shared as a "voice pack" file with another phone, never uploaded anywhere.
const DB = 'kouventa-audio', STORE = 'clips';

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await Promise.race([open(), new Promise((_, rej) => setTimeout(() => rej(new Error('Storage did not respond.')), 5000))]);
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), st = t.objectStore(STORE);
    if (mode === 'readwrite') rev++;
    let out; const r = fn(st); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => { db.close(); res(out); };
    t.onerror = t.onabort = () => { db.close(); rej(t.error); };
  });
}
const key = (course, text) => `${course}|${text.trim()}`;
let rev = 0;                 // bumps on every change to recordings
export const revision = () => rev;

export async function all(course) {
  try {
    const rows = (await tx('readonly', st => st.getAll())) || [];
    return rows.filter(r => r.course === course);
  } catch { return []; }
}

/** Map of text -> object URL, for the audio manager. */
export async function urls(course) {
  const m = new Map();
  for (const r of await all(course)) m.set(r.text, URL.createObjectURL(new Blob([r.buf], { type: r.type })));
  return m;
}

export async function put(course, text, blob) {
  const buf = await blob.arrayBuffer();
  await tx('readwrite', st => st.put({ key: key(course, text), course, text: text.trim(), type: blob.type || 'audio/mp4', buf, at: Date.now() }));
}

export async function remove(course, text) { await tx('readwrite', st => st.delete(key(course, text))); }

// ---- voice packs: a JSON file with base64 audio ----
const b64 = buf => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;

export async function exportPack(course) {
  const rows = await all(course);
  const json = JSON.stringify({ kouventaVoice: 1, course, clips: rows.map(r => ({ text: r.text, type: r.type, data: b64(r.buf) })) });
  return new File([json], `kouventa-voices-${course}.json`, { type: 'application/json' });
}

export async function importPack(text) {
  const d = JSON.parse(text);
  if (d?.kouventaVoice !== 1 || !Array.isArray(d.clips)) throw new Error('This is not a Kouventa voice pack.');
  for (const c of d.clips) {
    if (typeof c.text !== 'string' || typeof c.data !== 'string' || !/^audio\//.test(c.type || '')) continue;
    const buf = unb64(c.data);
    await tx('readwrite', st => st.put({ key: key(d.course, c.text), course: d.course, text: c.text.trim(), type: c.type, buf, at: Date.now() }));
  }
  return { course: d.course, n: d.clips.length };
}

// ---- full-backup helpers (all courses) ----
export async function dumpAll() {
  try {
    const rows = (await tx('readonly', st => st.getAll())) || [];
    return rows.map(r => ({ course: r.course, text: r.text, type: r.type, data: b64(r.buf) }));
  } catch { return []; }
}
export async function putEncoded(v) {
  if (typeof v?.text !== 'string' || typeof v.data !== 'string' || typeof v.course !== 'string' || !/^audio\//.test(v.type || '')) return false;
  await tx('readwrite', st => st.put({ key: key(v.course, v.text), course: v.course, text: v.text.trim(), type: v.type, buf: unb64(v.data), at: Date.now() }));
  return true;
}
