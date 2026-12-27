// Course model and the session builder. Pure functions: easy to test, no DOM.
import { retrievability, review } from './srs.js';
import { tiles as split } from './text.js';

// Tiles are shown in lower case so the capital letter doesn't give away the first word.
const tilesFor = (course, s) => split(s).map(w => course.proper?.has(w) ? w : w.toLocaleLowerCase(course.lang));

export function indexCourse(c) {
  // "mix" sentences recombine known words. They are never introduced, only met cold.
  const mix = (c.mix || []).map(m => ({ ...m, kind: 'mix' }));
  const byId = Object.fromEntries([...c.items, ...mix].map(i => [i.id, i]));
  const grammar = Object.fromEntries(c.grammar.map(g => [g.id, g]));
  // The right answer is written first in the course file: shuffle, the same way every time.
  const dialogues = c.dialogues.map((d, n) => ({ ...d, questions: d.questions.map((q, k) => {
    const options = shuffle(q.options, rng(n * 31 + k * 7 + 11));
    return { ...q, options, answer: options.indexOf(q.options[q.answer]) };
  }) }));
  return { ...c, dialogues, mix, byId, grammarById: grammar };
}

const cardId = (item, skill) => `${item.id}:${skill}`;
export const skillsFor = item => item.kind === 'read' ? ['read'] : ['rec', 'prod'];

// --- Progress helpers ---
export function unitProgress(course, p, unitId) {
  const items = course.items.filter(i => i.unit === unitId);
  const seen = items.filter(i => p.seen[i.id]).length;
  const cards = items.flatMap(i => skillsFor(i).map(s => p.cards[cardId(i, s)])).filter(Boolean);
  const solid = cards.filter(c => c.s >= 4).length;
  const total = items.reduce((n, i) => n + skillsFor(i).length, 0);
  return { seen, total: items.length, mastery: total ? solid / total : 0, introduced: seen === items.length };
}

export function currentUnit(course, p) {
  // "Study this next": a unit picked out of order goes first until all its phrases have been met.
  const f = p.settings?.focus && course.units.find(u => u.id === p.settings.focus);
  if (f && !unitProgress(course, p, f.id).introduced) return f;
  return course.units.find(u => !unitProgress(course, p, u.id).introduced) || course.units[course.units.length - 1];
}

const wordsOf = s => s.toLowerCase().match(/\p{L}+/gu) || [];
/** Distinct words the learner can produce: those in phrases whose speaking or writing card is solid. */
export function usableWords(course, p) {
  const out = new Set();
  for (const i of Object.values(course.byId)) if (p.cards[cardId(i, 'prod')]?.s >= 4) wordsOf(i.t).forEach(w => out.add(w));
  return out.size;
}
export const courseWords = course => new Set([...course.items, ...course.mix].flatMap(i => wordsOf(i.t))).size;

/** Units whose aims the learner has shown they can do: unit check passed, or most of it solid. */
export const canDo = (course, p) => course.units.filter(u => (p.checks?.[u.id]?.best || 0) >= 0.8 || unitProgress(course, p, u.id).mastery >= 0.7);

/** Conversations two people can act out: units fully met, newest first. */
export const actable = (course, p) => course.dialogues.filter(d => unitProgress(course, p, d.unit).introduced)
  .sort((a, b) => course.units.findIndex(u => u.id === b.unit) - course.units.findIndex(u => u.id === a.unit)
    || (p.duos || []).filter(x => x.d === a.id).length - (p.duos || []).filter(x => x.d === b.id).length);

export function weakTags(p, n = 3) {
  return Object.entries(p.tags)
    .filter(([, t]) => t.n >= 3)
    .map(([tag, t]) => [tag, (t.wrong + 1) / (t.n + 2)])
    .filter(([, r]) => r > 0.25)
    .sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
}

// --- Exercise generation ---
const shuffle = (a, rnd) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pickN = (arr, n, rnd) => shuffle(arr, rnd).slice(0, n);

// Wrong options that look like the right one (shared words, same unit), so an answer
// can't be picked by elimination.
function distractors(course, item, field, rnd, n = 3) {
  const isRead = i => i.kind === 'read';
  const w = i => new Set(tilesFor(course, i.t));
  const mine = w(item), taken = new Set([item[field]]);
  const pool = shuffle(course.items.filter(i => i.id !== item.id && isRead(i) === isRead(item) && i[field]), rnd)
    .filter(i => !taken.has(i[field]) && taken.add(i[field]))
    .map(i => ({ v: i[field], s: [...w(i)].filter(x => mine.has(x)).length + (i.unit === item.unit ? 0.5 : 0) }))
    .sort((a, b) => b.s - a.s);
  return pickN(pool.slice(0, Math.max(n * 2, 6)), n, rnd).map(x => x.v);
}

const sayExercise = (item, base) => ({ ...base, type: 'say', prompt: item.en, answer: item.t });

function makeExercise(course, item, skill, mode, p, rnd) {
  const card = p.cards[cardId(item, skill)];
  const base = { id: cardId(item, skill), item: item.id, skill, tags: item.tags || [] };
  if (skill === 'read') {
    return { ...base, type: 'read', prompt: item.t, answer: item.tr,
      options: shuffle([item.tr, ...distractors(course, item, 'tr', rnd)], rnd) };
  }
  if (skill === 'rec') {
    // Once a phrase is well known, sometimes ask for it by ear: listen and write it down.
    if (mode === 'audio' && card && card.s >= 3 && rnd() < 0.35)
      return { ...base, type: 'dictation', prompt: item.t, answer: item.t, accepted: [item.t] };
    const listen = mode === 'audio' && rnd() < 0.5;
    return { ...base, type: listen ? 'listen' : 'meaning', prompt: item.t, answer: item.en,
      options: shuffle([item.en, ...distractors(course, item, 'en', rnd)], rnd) };
  }
  // production: tiles while fragile, then from memory, aloud or typed
  if (mode === 'audio' && (card ? rnd() < 0.5 : item.kind === 'mix')) return sayExercise(item, base);
  if (!card || card.s < 3 || rnd() < 0.3) {
    const t = tilesFor(course, item.t);
    const extra = pickN(course.items.filter(i => i.id !== item.id && i.kind !== 'read').flatMap(i => tilesFor(course, i.t))
      .filter(w => !t.includes(w)), Math.min(3, Math.max(2, t.length - 1)), rnd);
    return { ...base, type: 'build', prompt: item.en, answer: item.t, accepted: [item.t, ...(item.alt || [])], tiles: shuffle([...t, ...extra], rnd) };
  }
  return { ...base, type: 'type', prompt: item.en, answer: item.t, accepted: [item.t, ...(item.alt || [])] };
}

/**
 * A verb-form drill, generated from a verb table: pick a person, offer that form
 * and three other forms of the same verb. Every wrong option explains itself.
 */
export function verbDrill(course, v, rnd) {
  const P = course.persons;
  const k = Math.floor(rnd() * v.forms.length);
  const right = v.forms[k];
  const others = [...new Set(v.forms.filter(f => f !== right))];
  const who = f => { const j = v.forms.indexOf(f); return `${P[j].t} (${P[j].en})`; };
  return { id: v.id, unit: v.unit, tag: v.tag, prompt: `${P[k].t} ___`,
    hint: `${v.verb} (${v.en}), ${v.tense}: ‘${P[k].en}’`,
    options: [{ t: right, ok: true, why: `${P[k].t}: ${right}. The full set: ${v.forms.join(', ')}.` },
      ...pickN(others, 3, rnd).map(f => ({ t: f, why: `That's the form for ${who(f)}.` }))] };
}

/** Hand-written drills plus generated verb drills, for the given tags and units. */
export function drillPool(course, tags, units, rnd) {
  return [...course.drills.filter(d => tags.has(d.tag) && units.has(d.unit)),
    ...(course.verbs || []).filter(v => tags.has(v.tag) && units.has(v.unit)).map(v => verbDrill(course, v, rnd))];
}

/**
 * End-of-unit check: production without hints or tiles, some by ear, plus grammar.
 * No second tries; the score is what you can do now.
 */
export function unitCheck(course, p, unitId, mode, rnd = rng()) {
  // Half new combinations of known words, so memorising the phrase list isn't enough.
  const mixes = shuffle(course.mix.filter(i => i.unit === unitId), rnd).sort((a, b) => !!p.seen[a.id] - !!p.seen[b.id]).slice(0, 4);
  const items = shuffle([...mixes, ...pickN(course.items.filter(i => i.unit === unitId && i.kind !== 'read' && !i.custom), 8 - mixes.length, rnd)], rnd);
  const steps = [];
  const nEar = mode === 'audio' ? 2 : 0;
  for (const i of items.slice(0, 8)) {
    const ear = steps.length < nEar;
    steps.push({ kind: 'exercise', ex: ear
      ? { id: `${i.id}:rec`, item: i.id, skill: 'rec', tags: i.tags || [], type: 'dictation', prompt: i.t, answer: i.t, accepted: [i.t] }
      : { id: `${i.id}:prod`, item: i.id, skill: 'prod', tags: i.tags || [], type: 'type', prompt: i.en, answer: i.t, accepted: [i.t, ...(i.alt || [])] } });
  }
  const u = course.units.find(x => x.id === unitId);
  const drills = drillPool(course, new Set(u.grammar), new Set([unitId]), rnd);
  for (const d of pickN(drills, 3, rnd)) steps.push({ kind: 'exercise', ex: drillExercise(d, rnd) });
  return shuffle(steps, rnd);
}

/** Speak-from-memory steps for the cheat sheet's "Rehearse". */
export const rehearseSteps = items => items.filter(i => i.kind !== 'read').map(i => ({ kind: 'exercise',
  ex: sayExercise(i, { id: `${i.id}:prod`, item: i.id, skill: 'prod', tags: i.tags || [] }) }));

export const canCheck = (course, p, unitId) => {
  const items = course.items.filter(i => i.unit === unitId);
  return items.some(i => i.kind !== 'read') && items.every(i => p.seen[i.id]);
};

export function drillExercise(d, rnd) {
  return { id: `drill:${d.id}`, type: 'drill', drill: d.id, tags: [d.tag], prompt: d.prompt, hint: d.hint,
    options: shuffle(d.options, rnd) };
}

// Deterministic PRNG so tests are reproducible.
export function rng(seed = Date.now()) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Build a session plan.
 * minutes: 5 | 15 | 30   mode: 'audio' | 'silent'
 * Returns an array of steps. Step kinds: lesson, intro, exercise, dialogue, mission, shadow.
 */
export function buildSession(course, p, { minutes = 15, mode = 'audio', now = Date.now(), seed } = {}) {
  const rnd = rng(seed ?? now);
  const budget = minutes <= 5 ? 10 : minutes <= 15 ? 28 : 52;   // ~30 s per step
  const steps = [];
  const used = new Set();

  // 1. Due reviews, weakest first. A large backlog pauses new material, so a few missed
  //    days never snowball: you catch up first, then new phrases resume.
  const dueAll = dueCards(course, p, now)
    .map(([id, c]) => ({ id, r: retrievability(c, now) }))
    .sort((a, b) => a.r - b.r);
  const backlog = dueAll.length;
  const pauseNew = backlog > budget, slowNew = backlog > budget * 0.5;
  const due = dueAll.slice(0, Math.round(budget * (pauseNew ? 0.85 : 0.5)));
  const reviewSteps = [];
  for (const { id } of due) {
    const [itemId, skill] = id.split(':');
    const item = course.byId[itemId];
    if (!item) continue;
    reviewSteps.push({ kind: 'exercise', ex: makeExercise(course, item, skill, mode, p, rnd) });
    used.add(itemId);
  }

  // Phrases met in a session that was cut short, and so never produced: pick them up now.
  const orphans = course.items.filter(i => i.kind !== 'read' && p.seen[i.id] && !used.has(i.id) && !p.cards[cardId(i, 'prod')]).slice(0, 6);
  for (const i of orphans) { reviewSteps.push({ kind: 'exercise', ex: makeExercise(course, i, 'prod', mode, p, rnd) }); used.add(i.id); }

  // 2. New material from the current unit.
  const unit = currentUnit(course, p);
  const fresh = course.items.filter(i => i.unit === unit.id && !p.seen[i.id]);
  const room = budget - reviewSteps.length;
  let newCount = Math.max(0, Math.min(fresh.length, minutes <= 5 ? 2 : Math.floor(room / 4), 6));
  if (pauseNew) newCount = 0; else if (slowNew) newCount = Math.min(newCount, 2);
  const newItems = fresh.slice(0, newCount);
  const newSteps = [];
  const order = id => course.units.findIndex(u => u.id === id);
  const lessonsShown = new Set();
  for (const item of newItems) {
    for (const tag of item.tags || []) {
      const g = course.grammarById[tag];
      if (g && !p.seen[tag] && !lessonsShown.has(tag) && order(g.unit) <= order(item.unit)) {
        newSteps.push({ kind: 'lesson', lesson: tag });
        lessonsShown.add(tag);
      }
    }
    newSteps.push({ kind: 'intro', item: item.id });
    newSteps.push({ kind: 'exercise', ex: makeExercise(course, item, skillsFor(item)[0], mode, p, rnd) });
    used.add(item.id);
  }
  // Unit 0: first visit always opens with the sounds lesson.
  const sl = course.soundsLesson;
  if (sl && unit.id === course.units[0].id && !p.seen[sl] && !lessonsShown.has(sl)) newSteps.unshift({ kind: 'lesson', lesson: sl });

  // The very first session opens with three things to say, before any alphabet or theory.
  if (course.starter && !Object.keys(course.byId).some(id => p.seen[id])) {
    const first = course.starter.map(id => course.byId[id]);
    newSteps.unshift(...first.flatMap(i => [{ kind: 'intro', item: i.id }, ...(mode === 'audio' ? [{ kind: 'shadow', item: i.id }] : [])]),
      ...first.map(i => ({ kind: 'exercise', ex: mode === 'audio' ? sayExercise(i, { id: cardId(i, 'prod'), item: i.id, skill: 'prod', tags: [] })
        : makeExercise(course, i, 'rec', mode, p, rnd) })));
    for (const i of first) used.add(i.id);
  }

  // Later in the session: produce what was just introduced.
  const lateSteps = newItems.filter(i => i.kind !== 'read')
    .map(i => ({ kind: 'exercise', ex: makeExercise(course, i, 'prod', mode, p, rnd) }));
  if (mode === 'audio') {
    const s = newItems.filter(i => i.kind !== 'read').slice(0, 2);
    for (const i of s) lateSteps.push({ kind: 'shadow', item: i.id });
  }

  // 3. Grammar drills: tags in play now, plus the learner's weakest areas.
  const activeTags = new Set([...newItems, ...[...used].map(id => course.byId[id])].flatMap(i => i?.tags || []));
  for (const t of weakTags(p)) activeTags.add(t);
  const unlockedUnits = new Set(course.units.filter(u => u.id === unit.id || course.items.some(i => i.unit === u.id && p.seen[i.id])).map(u => u.id));
  const drills = drillPool(course, activeTags, unlockedUnits, rnd);
  const drillDue = drills.filter(d => { const c = p.cards[`drill:${d.id}`]; return !c || c.due <= now; });
  const nDrills = Math.min(drillDue.length, minutes <= 5 ? 1 : minutes <= 15 ? 4 : 7);
  // Weak areas first (one drill each), then the rest at random.
  const weak = weakTags(p), first = [];
  for (const t of weak) { const d = shuffle(drillDue.filter(x => x.tag === t && !first.includes(x)), rnd)[0]; if (d) first.push(d); }
  const chosen = [...first, ...shuffle(drillDue.filter(d => !first.includes(d)), rnd)].slice(0, nDrills);
  const drillSteps = chosen.map(d => ({ kind: 'exercise', ex: drillExercise(d, rnd) }));

  // 4. Units whose phrases have all been met (including today's) unlock three things:
  //    new combinations of known words, conversations and a family mission. These are looked
  //    up across all units, so leaving a session early never loses them.
  const met = i => p.seen[i.id] || newItems.includes(i);
  const done = course.units.filter(u => { const its = course.items.filter(i => i.unit === u.id); return its.some(i => i.kind !== 'read') && its.every(met); });
  const doneIds = new Set(done.map(u => u.id));
  const freshMix = shuffle(course.mix.filter(m => doneIds.has(m.unit) && !p.seen[m.id]), rnd)
    .slice(0, pauseNew ? 0 : minutes <= 5 ? 1 : minutes <= 15 ? 4 : 7);
  const mixSteps = freshMix.map(m => ({ kind: 'exercise', ex: makeExercise(course, m, rnd() < 0.4 ? 'rec' : 'prod', mode, p, rnd) }));

  const talks = course.dialogues.filter(d => doneIds.has(d.unit));
  const talkDue = talks.map(d => ({ d, c: p.cards[`dlg:${d.id}`] })).filter(x => x.c && x.c.due <= now).sort((a, b) => a.c.due - b.c.due)[0]?.d;
  const talk = talks.find(d => !p.seen[d.id]) || talkDue;

  // Assemble: new material first (teach, then check), reviews interleaved with drills and
  // new combinations, then production of today's new items, so recall is spaced within the session.
  const mid = shuffle([...reviewSteps, ...drillSteps, ...mixSteps], rnd);
  // Quiet day? Top up with the phrases closest to being forgotten, said or built from memory.
  const low = Math.round(budget * 0.5) - newSteps.length - mid.length - lateSteps.length;
  if (low > 0) {
    const inUse = new Set([...mid, ...lateSteps].map(x => x.ex?.id));
    const extra = Object.entries(p.cards)
      .filter(([id, c]) => id.endsWith(':prod') && course.byId[id.slice(0, -5)] && !inUse.has(id) && c.due > now && now - c.last > 12 * 3600000)
      .map(([id, c]) => ({ id, r: retrievability(c, now) })).sort((a, b) => a.r - b.r).slice(0, low);
    mid.push(...extra.map(x => ({ kind: 'exercise', ex: makeExercise(course, course.byId[x.id.slice(0, -5)], 'prod', mode, p, rnd) })));
  }

  const planned = Object.values(p.missions).some(m => m.status === 'planned');
  const mu = course.units.find(u => u.mission && !p.missions[u.id] && (doneIds.has(u.id)
    || (u.id === unit.id && u.id !== course.placement && course.items.filter(i => i.unit === u.id).every(met))));
  // The conversation sits mid-session, not last, so it isn't what gets skipped on a busy day.
  const half = Math.ceil(mid.length / 2), centre = [];
  if (talk) centre.push({ kind: 'dialogue', dialogue: talk.id, review: !!p.seen[talk.id] });
  if (mu && !planned) centre.push({ kind: 'mission', unit: mu.id });
  // A conversation that uses a phrase introduced today must wait until it has been introduced: newSteps come first.
  steps.push(...newSteps, ...mid.slice(0, half), ...centre, ...mid.slice(half), ...lateSteps);

  // Trim to budget, never cutting an intro away from its exercise.
  const out = trim(steps, budget + 6);
  out.info = { backlog, newPaused: pauseNew, newSlowed: slowNew && !pauseNew };
  return out;
}

// Saying a phrase from memory also shows you understand it, so recognition rides along with
// production, except that every phrase is still heard or read on its own at least monthly.
const MONTH = 30 * 86400000;
const dueCards = (course, p, now) => Object.entries(p.cards).filter(([id, c]) => {
  if (c.due > now || id.startsWith('drill:') || !course.byId[id.split(':')[0]]) return false;
  const prod = p.cards[id.slice(0, -3) + 'prod'];
  return !(id.endsWith(':rec') && now - c.last < MONTH && prod?.due <= now && prod.s >= 3);   // while fragile, ask both ways
});

/** How many reviews are waiting, and whether new material is paused, for the home screen. */
export function backlogInfo(course, p, minutes = 15, now = Date.now()) {
  const budget = minutes <= 5 ? 10 : minutes <= 15 ? 28 : 52;
  const n = dueCards(course, p, now).length;
  return { due: n, paused: n > budget, limit: budget };
}

function trim(steps, max) {
  if (steps.length <= max) return steps;
  const out = [];
  for (const s of steps) {
    if (out.length >= max && s.kind !== 'dialogue' && s.kind !== 'mission') continue;
    out.push(s);
  }
  return out;
}

/** Apply a graded answer to the profile (mutates). */
export function recordAnswer(p, ex, grade, now = Date.now()) {
  // Right answers minutes after first seeing a phrase prove little: bring it back tomorrow.
  if (grade > 2 && !p.cards[ex.id] && ex.item && now - (p.seen[ex.item] || 0) < 12 * 3600000) grade = 2;
  p.cards[ex.id] = review(p.cards[ex.id], grade, now);
  if (grade > 1 && ex.id.endsWith(':prod')) {
    const rec = p.cards[ex.id.slice(0, -4) + 'rec'], prod = p.cards[ex.id];
    if (rec && rec.due < prod.due && now - rec.last < MONTH) rec.due = Math.min(prod.due, rec.last + MONTH);
  }
  for (const t of ex.tags || []) {
    const s = (p.tags[t] ||= { n: 0, wrong: 0 });
    s.n++; if (grade === 1) s.wrong++;
    // keep the stats recent: halve old counts once they get large
    if (s.n > 40) { s.n = Math.round(s.n / 2); s.wrong = Math.round(s.wrong / 2); }
  }
}

/** Placement for unit 0: mark the reading items as known. */
export function skipReading(course, p, now = Date.now()) {
  for (const i of course.items.filter(i => i.unit === course.placement)) {
    p.seen[i.id] ||= now;
    p.cards[`${i.id}:read`] = review(review(undefined, 3, now - 5 * 86400000), 3, now);
  }
  p.seen[course.soundsLesson] ||= now;
}
