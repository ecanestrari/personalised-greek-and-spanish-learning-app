// Course model and the session builder. Pure functions: easy to test, no DOM.
import { retrievability, review } from './srs.js';
import { tiles as split } from './text.js';

// Tiles are shown in lower case so the capital letter doesn't give away the first word.
const tilesFor = (course, s) => split(s).map(w => course.proper?.has(w) ? w : w.toLocaleLowerCase(course.lang));

export function indexCourse(c) {
  const byId = Object.fromEntries(c.items.map(i => [i.id, i]));
  const grammar = Object.fromEntries(c.grammar.map(g => [g.id, g]));
  return { ...c, byId, grammarById: grammar };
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
  return course.units.find(u => !unitProgress(course, p, u.id).introduced) || course.units[course.units.length - 1];
}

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

function distractors(course, item, field, rnd, n = 3) {
  const same = course.items.filter(i => i.id !== item.id && i.kind === item.kind && i[field] !== item[field]);
  const near = same.filter(i => i.unit === item.unit);
  const pool = near.length >= n ? near : same;
  return pickN(pool, n, rnd).map(i => i[field]);
}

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
      return { ...base, type: 'dictation', prompt: item.t, answer: item.t, accepted: [item.t, ...(item.alt || [])] };
    const listen = mode === 'audio' && rnd() < 0.5;
    return { ...base, type: listen ? 'listen' : 'meaning', prompt: item.t, answer: item.en,
      options: shuffle([item.en, ...distractors(course, item, 'en', rnd)], rnd) };
  }
  // production: tiles while fragile, typing once it is growing
  if (!card || card.s < 3 || rnd() < 0.3) {
    const t = tilesFor(course, item.t);
    const extra = pickN(course.items.filter(i => i.id !== item.id && i.kind !== 'read').flatMap(i => tilesFor(course, i.t))
      .filter(w => !t.includes(w)), Math.min(3, Math.max(2, t.length - 1)), rnd);
    return { ...base, type: 'build', prompt: item.en, answer: item.t, tiles: shuffle([...t, ...extra], rnd) };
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
  const items = shuffle(course.items.filter(i => i.unit === unitId && i.kind !== 'read' && !i.custom), rnd);
  const steps = [];
  const nEar = mode === 'audio' ? 2 : 0;
  for (const i of items.slice(0, 8)) {
    const ear = steps.length < nEar;
    steps.push({ kind: 'exercise', ex: ear
      ? { id: `${i.id}:rec`, item: i.id, skill: 'rec', tags: i.tags || [], type: 'dictation', prompt: i.t, answer: i.t, accepted: [i.t, ...(i.alt || [])] }
      : { id: `${i.id}:prod`, item: i.id, skill: 'prod', tags: i.tags || [], type: 'type', prompt: i.en, answer: i.t, accepted: [i.t, ...(i.alt || [])] } });
  }
  const u = course.units.find(x => x.id === unitId);
  const drills = drillPool(course, new Set(u.grammar), new Set([unitId]), rnd);
  for (const d of pickN(drills, 3, rnd)) steps.push({ kind: 'exercise', ex: drillExercise(d, rnd) });
  return shuffle(steps, rnd);
}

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
  const dueAll = Object.entries(p.cards)
    .filter(([id, c]) => c.due <= now && !id.startsWith('drill:') && course.byId[id.split(':')[0]])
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

  // 2. New material from the current unit.
  const unit = currentUnit(course, p);
  const fresh = course.items.filter(i => i.unit === unit.id && !p.seen[i.id]);
  const room = budget - reviewSteps.length;
  let newCount = Math.max(0, Math.min(fresh.length, minutes <= 5 ? 2 : Math.floor(room / 4), 6));
  if (pauseNew) newCount = 0; else if (slowNew) newCount = Math.min(newCount, 2);
  const newItems = fresh.slice(0, newCount);
  const newSteps = [];
  const lessonsShown = new Set();
  for (const item of newItems) {
    for (const tag of item.tags || []) {
      const g = course.grammarById[tag];
      if (g && !p.seen[tag] && !lessonsShown.has(tag) && g.unit === item.unit) {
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
  const unlockedUnits = new Set(course.units.slice(0, course.units.indexOf(unit) + 1).map(u => u.id));
  const drills = drillPool(course, activeTags, unlockedUnits, rnd);
  const drillDue = drills.filter(d => { const c = p.cards[`drill:${d.id}`]; return !c || c.due <= now; });
  const nDrills = Math.min(drillDue.length, minutes <= 5 ? 1 : minutes <= 15 ? 4 : 7);
  // Weak areas first (one drill each), then the rest at random.
  const weak = weakTags(p), first = [];
  for (const t of weak) { const d = shuffle(drillDue.filter(x => x.tag === t && !first.includes(x)), rnd)[0]; if (d) first.push(d); }
  const chosen = [...first, ...shuffle(drillDue.filter(d => !first.includes(d)), rnd)].slice(0, nDrills);
  const drillSteps = chosen.map(d => ({ kind: 'exercise', ex: drillExercise(d, rnd) }));

  // Assemble: new material first (teach, then check), reviews interleaved with drills,
  // then production of today's new items, so recall is spaced within the session.
  const mid = shuffle([...reviewSteps, ...drillSteps], rnd);
  steps.push(...newSteps.slice(0, Math.ceil(newSteps.length)));
  steps.push(...mid);
  steps.push(...lateSteps);

  // 4. Dialogue once the unit's phrases have all been met (including today's).
  const allMet = course.items.filter(i => i.unit === unit.id).every(i => p.seen[i.id] || newItems.includes(i));
  const dl = course.dialogues.find(d => d.unit === unit.id);
  if (dl && allMet && !p.seen[dl.id]) steps.push({ kind: 'dialogue', dialogue: dl.id });
  if (allMet && unit.mission && !p.missions[unit.id]) steps.push({ kind: 'mission', unit: unit.id });

  // Trim to budget, never cutting an intro away from its exercise.
  const out = trim(steps, budget + 6);
  out.info = { backlog, newPaused: pauseNew, newSlowed: slowNew && !pauseNew };
  return out;
}

/** How many reviews are waiting, and whether new material is paused, for the home screen. */
export function backlogInfo(course, p, minutes = 15, now = Date.now()) {
  const budget = minutes <= 5 ? 10 : minutes <= 15 ? 28 : 52;
  const n = Object.entries(p.cards).filter(([id, c]) => c.due <= now && !id.startsWith('drill:') && course.byId[id.split(':')[0]]).length;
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
  p.cards[ex.id] = review(p.cards[ex.id], grade, now);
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
