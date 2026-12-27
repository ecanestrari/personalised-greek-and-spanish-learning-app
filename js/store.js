// Local-first storage. Everything stays on this device. No accounts, no server.
const KEY = 'kouventa.v1';

let mem = null;      // in-memory copy (also the fallback if storage is unavailable)
let persistOK = true;
let readFailed = false;   // if saved data couldn't be read, never overwrite it

const blankProfile = (name, course) => ({
  id: 'p' + Math.random().toString(36).slice(2, 9),
  name, course,
  created: Date.now(),
  cards: {},          // cardId -> FSRS state
  seen: {},           // itemId / lessonId / dialogueId -> first-seen timestamp
  tags: {},           // grammar tag -> { n, wrong }
  missions: {},       // unitId -> { status, note, at }
  log: [],            // [{ day, ms, n, right }]
  settings: { compare: true, rate: 1, variants: true, gender: 'f' }
});

function defaults() {
  return { version: 1, active: null, profiles: [] };
}

export function load() {
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(KEY);
    mem = raw ? JSON.parse(raw) : defaults();
  } catch {
    persistOK = false; readFailed = true;
    mem = defaults();
  }
  if (!mem.profiles) { readFailed = true; mem = defaults(); }
  mem.profiles.forEach(migrate);
  return mem;
}

// Settings from v0.1 used language-specific names.
function migrate(p) {
  const s = p.settings ||= {};
  if ('spanish' in s) { s.compare ??= s.spanish; delete s.spanish; }
  if ('cypriot' in s) { s.variants ??= s.cypriot; delete s.cypriot; }
  s.compare ??= true; s.variants ??= true; s.rate ??= 1; s.gender ??= 'f';
  p.cards ||= {}; p.seen ||= {}; p.tags ||= {}; p.missions ||= {}; p.log ||= [];
  p.custom ||= []; p.gaps ||= []; p.checks ||= {}; p.familyChecks ||= []; p.duos ||= []; p.flags ||= {}; p.checkedBy ||= {};
  return p;
}

let rev = 0;                 // bumps on every save: lets a prepared backup know it's stale
export const revision = () => rev;

export function save() {
  if (!mem) return;
  rev++;
  if (readFailed) {
    // Keep the unreadable original under a second key before anything is written over it.
    try { const old = localStorage.getItem(KEY); if (old && !localStorage.getItem(KEY + '.rescue')) localStorage.setItem(KEY + '.rescue', old); } catch {}
    readFailed = false;
  }
  try { localStorage.setItem(KEY, JSON.stringify(mem)); persistOK = true; }
  catch { persistOK = false; }
}

export const storageWorks = () => persistOK;

export function requestPersistence() {
  try { navigator.storage?.persist?.().catch(() => {}); } catch {}
}

export function profile() {
  const st = load();
  const p = st.profiles.find(p => p.id === st.active) || st.profiles[0] || null;
  if (p && st.active !== p.id) st.active = p.id;   // never show the welcome screen while a learner exists
  return p;
}

export function addProfile(name, course) {
  const st = load();
  const p = migrate(blankProfile(name, course));
  st.profiles.push(p);
  st.active = p.id;
  save();
  return p;
}

export function setActive(id) { load().active = id; save(); }

export function removeProfile(id) {
  const st = load();
  st.profiles = st.profiles.filter(p => p.id !== id);
  if (st.active === id) st.active = st.profiles[0]?.id || null;
  save();
}

export const todayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** `words`: how many words the learner can use today, kept per day to show weekly growth. */
export function logSession(p, ms, n, right, words) {
  const day = todayKey();
  const e = p.log.find(x => x.day === day);
  if (e) { e.ms += ms; e.n += n; e.right += right; }
  else p.log.push({ day, ms, n, right });
  if (words !== undefined) p.log.find(x => x.day === day).w = words;
  if (p.log.length > 400) p.log.splice(0, p.log.length - 400);
  save();
}

export function putProfile(p) {
  const st = load();
  migrate(p);
  const i = st.profiles.findIndex(x => x.id === p.id);
  if (i >= 0) st.profiles[i] = p; else st.profiles.push(p);
  if (!st.active) st.active = p.id;
  save();
}

// Backup bookkeeping (device-wide, not per learner)
export function markBackup() { load().lastBackup = Date.now(); save(); }
export const lastBackup = () => load().lastBackup || 0;
export function backupDue(now = Date.now(), days = 7) {
  const st = load();
  const practised = st.profiles.reduce((n, p) => n + (p.log?.length || 0), 0);
  return practised >= 1 && now - (st.lastBackup || 0) > days * 86400000;
}

export function exportProfile(p) {
  return JSON.stringify({ kouventa: 1, exported: new Date().toISOString(), profile: p });
}

export function importProfile(text) {
  const data = JSON.parse(text);
  if (!data || data.kouventa !== 1 || !data.profile?.cards) throw new Error('This is not a Kouventa backup.');
  const st = load();
  const p = migrate(data.profile);
  const i = st.profiles.findIndex(x => x.id === p.id);
  if (i >= 0) st.profiles[i] = p; else st.profiles.push(p);
  st.active = p.id;
  save();
  return p;
}

// For tests
export function _reset(state) { mem = state || defaults(); }
