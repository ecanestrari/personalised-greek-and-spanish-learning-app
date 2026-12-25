// One backup file with everything: every learner on this phone and every native recording.
// Saved through the iPhone share sheet (Files, iCloud Drive, AirDrop, Mail...). Never uploaded by the app.
import * as store from './store.js';
import * as clips from './clips.js';
import { VERSION } from './diag.js';

export async function makeFile() {
  const st = store.load();
  const voices = await clips.dumpAll();
  const data = { kouventaBackup: 2, app: VERSION, exported: new Date().toISOString(), active: st.active, profiles: st.profiles, voices };
  const day = store.todayKey();
  return new File([JSON.stringify(data)], `kouventa-backup-${day}.json`, { type: 'application/json' });
}

/** Offer the file through the share sheet, or download it. Resolves true if handed over. */
export async function save(file) {
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Kouventa backup' }); return true; }
  } catch (err) { if (err?.name === 'AbortError') return false; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  return true;
}

/** Read a backup: the full v2 file, or the older single-learner text from "Copy backup". */
export function parse(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('This file is not a Kouventa backup.'); }
  if (d?.kouventaBackup === 2 && Array.isArray(d.profiles)) return { exported: d.exported, profiles: d.profiles, voices: d.voices || [], active: d.active };
  if (d?.kouventa === 1 && d.profile?.cards) return { exported: d.exported, profiles: [d.profile], voices: [], active: d.profile.id };
  throw new Error('This file is not a Kouventa backup.');
}

export function describe(b) {
  const st = store.load();
  return b.profiles.map(p => {
    const here = st.profiles.find(x => x.id === p.id);
    const last = p.log?.length ? p.log[p.log.length - 1].day : 'never';
    return { name: p.name, course: p.course, last, replaces: !!here, hereLast: here?.log?.length ? here.log[here.log.length - 1].day : null };
  });
}

export async function restore(b) {
  for (const p of b.profiles) store.putProfile(p);
  if (b.active && b.profiles.some(p => p.id === b.active)) store.setActive(b.active);
  let n = 0;
  for (const v of b.voices) { if (await clips.putEncoded(v)) n++; }
  return { learners: b.profiles.length, voices: n };
}
