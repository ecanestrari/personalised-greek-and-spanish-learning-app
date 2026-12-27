import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { checkTyped, tiles } from '../js/text.js';
import { review, retrievability } from '../js/srs.js';
import { indexCourse, buildSession, recordAnswer, currentUnit, skipReading, rng } from '../js/course.js';
import { personalise } from '../js/personalise.js';

const raw = id => JSON.parse(readFileSync(new URL(`../content/${id}.json`, import.meta.url)));
const course = indexCourse(personalise(raw('el'), { name: 'Sam', settings: { nameT: 'Σαμ' } }));
const spanish = indexCourse(personalise(raw('es-AR'), { name: 'Jo', settings: { child: 'Leo', gender: 'm' } }));
const blank = () => ({ cards: {}, seen: {}, tags: {}, missions: {}, log: [], settings: {} });

for (const [label, C] of [['el', course], ['es-AR', spanish]]) test('content integrity ' + label, () => { const course = C;
  const ids = new Set();
  assert.ok(!JSON.stringify(course).match(/\{\w+\}/), 'unfilled placeholder');
  for (const k of ['lang', 'speech', 'langName', 'compare', 'variants', 'greetings', 'praise', 'typeHint', 'defaults']) assert.ok(course[k], k);
  for (const dl of course.dialogues) assert.ok(dl.lines.some(l => l.me), dl.id + ' needs a learner line');
  for (const i of course.items) { assert.ok(!ids.has(i.id), 'dup ' + i.id); ids.add(i.id);
    assert.ok(course.units.some(u => u.id === i.unit), 'unit ' + i.id);
    for (const t of i.tags || []) assert.ok(course.grammarById[t], `tag ${t} on ${i.id}`); }
  for (const d of course.drills) { assert.equal(d.options.filter(o => o.ok).length, 1, d.id); assert.ok(d.prompt.includes('___'), d.id);
    for (const o of d.options) assert.ok(o.why, d.id + ' needs why'); }
  for (const u of course.units) for (const g of u.grammar) assert.ok(course.grammarById[g], g);
  for (const dl of course.dialogues) for (const q of dl.questions) assert.ok(q.answer < q.options.length);
});

test('typed answers: tolerance', () => {
  const acc = ['Με λένε Νικηφόρε.'];
  assert.equal(checkTyped('Με λένε Νικηφόρε', acc).verdict, 'exact');
  assert.equal(checkTyped('με λενε νικηφορε', acc).verdict, 'accents');
  assert.equal(checkTyped('me lene nikifore', acc).verdict, 'greeklish');
  assert.equal(checkTyped('Λένε με Νικηφόρε', acc).verdict, 'wrong');   // clitics cannot move
  assert.equal(checkTyped('Μου λένε Νικηφόρε', acc).verdict, 'wrong');   // a real grammar error must not pass
  assert.equal(checkTyped('Τι κάνετε;', ['Τι κάνετε;']).verdict, 'exact');
  assert.equal(checkTyped('Τι κάνετε\u037e', ['Τι κάνετε;']).verdict, 'exact');  // Greek question mark
  assert.equal(checkTyped('Ti kanete', ['Τι κάνετε;']).verdict, 'greeklish');
  assert.equal(checkTyped('Τι κάνεις', ['Τι κάνετε;']).verdict, 'wrong');      // familiar vs polite matters
});

test('tiles strip punctuation', () => {
  assert.deepEqual(tiles('Καλά, ευχαριστώ. Εσείς;'), ['Καλά', 'ευχαριστώ', 'Εσείς']);
});

test('FSRS: good grows, again shrinks', () => {
  const t0 = Date.UTC(2026, 0, 1);
  let c = review(undefined, 3, t0);
  assert.ok(c.s > 3 && c.s < 4.5);
  const later = c.due;
  const c2 = review(c, 3, later);
  assert.ok(c2.s > c.s * 1.8, 'stability should grow on a timely good review');
  const c3 = review(c2, 1, c2.due);
  assert.ok(c3.s < c2.s && c3.lapses === 1);
  assert.ok(c3.due - c2.due <= 15 * 60000);
  assert.ok(Math.abs(retrievability(c, c.due) - 0.9) < 0.05);
});

test('session: the first one starts with three things to say, then the sounds, and stays in budget', () => {
  const p = blank();
  const s = buildSession(course, p, { minutes: 15, mode: 'audio', seed: 1 });
  assert.deepEqual(s.filter(x => x.kind === 'intro').slice(0, 3).map(x => x.item), course.starter);
  assert.ok(course.starter.every(id => course.byId[id].tr), 'nobody can read Greek yet');
  assert.equal(s.find(x => x.kind === 'lesson').lesson, 'g-sounds');
  assert.ok(s.length <= 34 && s.length >= 6, 'len ' + s.length);
  // every intro is followed later by an exercise on that item
  for (const [k, st] of s.entries()) if (st.kind === 'intro') assert.ok(s.slice(k).some(x => x.ex?.item === st.item));
});

test('session: silent mode never includes listening or shadowing', () => {
  const p = blank(); skipReading(course, p);
  for (let seed = 1; seed < 30; seed++) {
    const s = buildSession(course, p, { minutes: 30, mode: 'silent', seed });
    assert.ok(!s.some(x => x.kind === 'shadow' || x.ex?.type === 'listen'));
  }
});

test('progression: placement skip moves to unit 1, weak tags get drills', () => {
  const p = blank(); skipReading(course, p);
  assert.equal(currentUnit(course, p).id, 'u1');
  const s = buildSession(course, p, { minutes: 15, mode: 'audio', seed: 3 });
  assert.ok(s.some(x => x.kind === 'lesson' && x.lesson === 'g-formal'));
  // simulate repeated errors on negation
  for (let k = 0; k < 6; k++) recordAnswer(p, { id: 'drill:d03', tags: ['g-negation'] }, 1);
  for (const i of course.items.filter(i => i.unit === 'u1')) p.seen[i.id] = 1;
  const s2 = buildSession(course, p, { minutes: 15, mode: 'audio', seed: 4, now: Date.now() + 86400000 });
  assert.ok(s2.some(x => x.ex?.type === 'drill' && x.ex.tags.includes('g-negation')));
});

test('dialogue and mission appear when a unit is complete', () => {
  const p = blank(); skipReading(course, p);
  const u1 = course.items.filter(i => i.unit === 'u1');
  u1.slice(0, -2).forEach(i => p.seen[i.id] = 1);
  const s = buildSession(course, p, { minutes: 15, mode: 'audio', seed: 5 });
  assert.ok(s.some(x => x.kind === 'dialogue' && x.dialogue === 'dl1'));
  assert.ok(s.some(x => x.kind === 'mission' && x.unit === 'u1'));
});

test('typo tolerance never forgives grammar', () => {
  assert.equal(checkTyped('Τι κάνει', ['Τι κάνετε;']).verdict, 'wrong');
  assert.equal(checkTyped('Τον λένε Μανώλη', ['Την λένε Μανώλη.']).verdict, 'wrong');
  assert.equal(checkTyped('Δεν καταλαβένω', ['Δεν καταλαβαίνω.']).verdict, 'typo'); // αι/ε same sound
  assert.equal(checkTyped('Δεν καταλβαίνω', ['Δεν καταλαβαίνω.']).verdict, 'typo');  // one stem slip
});

test('personalisation fills names and gender, leaves the raw course untouched', () => {
  assert.ok(course.byId.a05.t.includes('Σαμ'));
  assert.ok(course.byId.a05.t.startsWith('Με λένε'));
  assert.equal(spanish.byId.sa04.t, 'Encantado.');
  assert.equal(spanish.byId.sc02.en, 'His name is Leo.');
  assert.ok(raw('es-AR').items.find(i => i.id === 'sa03').t.includes('{me}'));
  // the learner's name keeps its capital in tiles
  const p = blank(); skipReading(course, p);
  const s = buildSession(course, p, { minutes: 30, mode: 'silent', seed: 9 });
  for (const st of s) if (st.ex?.type === 'build' && st.ex.item === 'a05') assert.ok(st.ex.tiles.includes('Σαμ'));
});

test('Spanish: no placement, sessions start with sounds, typing is strict about vos', () => {
  const p = blank();
  assert.equal(spanish.placement, null);
  const s = buildSession(spanish, p, { minutes: 15, mode: 'audio', seed: 2 });
  assert.equal(s.find(x => x.kind === 'lesson').lesson, 's-sounds');
  assert.equal(checkTyped('queres mas', ['¿Querés más?']).verdict, 'accent-key');
  assert.equal(checkTyped('¿Quieres más?', ['¿Querés más?'], { fuzzy: false }).verdict, 'wrong');   // tú form is not vos
  assert.equal(checkTyped('estoy lleno', ['No, gracias, estoy llena.']).verdict, 'wrong');
});

test('review backlog pauses, then slows, new material', () => {
  const p = blank(); skipReading(course, p);
  const now = Date.now();
  const ids = course.items.filter(i => ['u1', 'u2'].includes(i.unit)).map(i => `${i.id}:prod`);
  for (const id of ids.slice(0, 20)) p.cards[id] = { s: 2, d: 5, last: now - 9e8, due: now - 1e8, reps: 2, lapses: 0 };
  for (const i of course.items.filter(i => i.unit === 'u1')) p.seen[i.id] = 1;
  const s15 = buildSession(course, p, { minutes: 15, mode: 'audio', seed: 7, now });
  assert.equal(s15.info.backlog, 20);
  assert.ok(s15.info.newSlowed && s15.filter(x => x.kind === 'intro').length <= 2);
  const s5 = buildSession(course, p, { minutes: 5, mode: 'audio', seed: 7, now });
  assert.ok(s5.info.newPaused);
  assert.equal(s5.filter(x => x.kind === 'intro').length, 0);
});

test('backup files: both formats parse, junk is rejected', async () => {
  const { parse } = await import('../js/backup.js');
  const prof = { id: 'p1', name: 'A', course: 'el', cards: {}, seen: {}, log: [] };
  assert.equal(parse(JSON.stringify({ kouventa: 1, profile: prof })).profiles[0].id, 'p1');
  const v2 = parse(JSON.stringify({ kouventaBackup: 2, exported: '2026-12-25T00:00:00Z', profiles: [prof], voices: [{ course: 'el', text: 'x', type: 'audio/mp4', data: 'AA==' }] }));
  assert.equal(v2.voices.length, 1);
  assert.throws(() => parse('{"hello":1}'), /not a Kouventa backup/);
  assert.throws(() => parse('not json'), /not a Kouventa backup/);
});

test('own phrases join reviews and only their own course', async () => {
  const now = Date.now();
  const p = blank();
  p.custom = [{ id: 'mx1', course: 'el', t: 'Ευχαριστώ για το φαγητό', en: 'Thanks for the food' },
              { id: 'mx2', course: 'es-AR', t: '¡Qué lindo!', en: 'How lovely!' }];
  p.seen.mx1 = now; p.cards['mx1:rec'] = p.cards['mx1:prod'] = { s: 0.5, d: 5, last: now, due: now, reps: 0, lapses: 0 };
  const c = indexCourse(personalise(raw('el'), p));
  assert.ok(c.byId.mx1 && !c.byId.mx2);
  const s = buildSession(c, p, { minutes: 5, mode: 'silent', seed: 3, now });
  const mine = s.filter(x => x.ex?.item === 'mx1').map(x => x.ex.type);
  assert.ok(mine.includes('build') && mine.includes('meaning'), mine.join());
});

test('verb tables and generated verb drills are well formed', async () => {
  const { verbDrill, rng } = await import('../js/course.js');
  for (const C of [course, spanish]) {
    assert.ok(C.verbs.length >= 10 && C.persons.length >= 5);
    for (const v of C.verbs) {
      assert.equal(v.forms.length, C.persons.length, v.id);
      assert.ok(C.grammarById[v.tag] && C.units.some(u => u.id === v.unit), v.id);
      for (let seed = 1; seed < 8; seed++) {
        const d = verbDrill(C, v, rng(seed));
        assert.equal(d.options.filter(o => o.ok).length, 1, v.id);
        assert.equal(new Set(d.options.map(o => o.t)).size, d.options.length, v.id + ' duplicate options');
        assert.ok(d.options.length >= 3 && d.options.every(o => o.why) && d.prompt.includes('___'));
      }
    }
  }
});

test('dictation only in audio mode, only for well-known phrases; unit check shape', async () => {
  const { unitCheck, canCheck } = await import('../js/course.js');
  const p = blank(); skipReading(course, p);
  const u1 = course.items.filter(i => i.unit === 'u1');
  const now = Date.now();
  for (const i of u1) { p.seen[i.id] = 1; p.cards[`${i.id}:rec`] = { s: 10, d: 4, last: now - 20 * 864e5, due: now - 1, reps: 3, lapses: 0 }; }
  const types = mode => [1, 2, 3, 4, 5, 6].flatMap(seed => buildSession(course, p, { minutes: 30, mode, seed, now })).map(x => x.ex?.type);
  assert.ok(types('audio').includes('dictation'));
  assert.ok(!types('silent').includes('dictation'));
  assert.ok(canCheck(course, p, 'u1') && !canCheck(course, p, 'u2') && !canCheck(course, p, 'u0'));
  const chk = unitCheck(course, p, 'u1', 'audio', rng(9));
  assert.equal(chk.length, 11);
  assert.equal(chk.filter(x => x.ex.type === 'dictation').length, 2);
  assert.equal(chk.filter(x => x.ex.type === 'drill').length, 3);
  assert.equal(unitCheck(course, p, 'u1', 'silent', rng(9)).filter(x => x.ex.type === 'dictation').length, 0);
});

test('answer checking: grammar is never waved through, equal alternatives are', () => {
  const es = (i, a) => checkTyped(i, [a], { fuzzy: false }).verdict, el = (i, a) => checkTyped(i, [a]).verdict;
  assert.equal(es('Me pasas el pan', '¿Me pasás el pan?'), 'accent-key');
  assert.equal(es('Ayer trabajo mucho', 'Ayer trabajé mucho.'), 'wrong');
  assert.equal(es('Ayer trabaje mucho', 'Ayer trabajé mucho.'), 'accent-key');
  assert.equal(es('Trabaje mucho ayer', 'Ayer trabajé mucho.'), 'accent-key');
  assert.equal(es('hable con mi mama', 'Hablé con mi mamá.'), 'accent-key');
  assert.equal(es('Hablé con mi mama', 'Hablé con mi mamá.'), 'accents');
  assert.equal(es('Yo hablé con mi mamá', 'Hablé con mi mamá.'), 'exact');
  assert.equal(es('Trabajé mucho ayer', 'Ayer trabajé mucho.'), 'order');
  assert.equal(es('Llamo me Jo', 'Me llamo Jo.'), 'wrong');
  assert.equal(el('καταλαβαίνω δεν', 'Δεν καταλαβαίνω.'), 'wrong');
  assert.equal(el('Τώρα κοιμάται', 'Κοιμάται τώρα.'), 'order');
  assert.equal(el("Μ' αρέσει πολύ", 'Μου αρέσει πολύ.'), 'exact');
  assert.equal(el('Μίλησα με την μαμά μου', 'Μίλησα με τη μαμά μου.'), 'exact');
  assert.equal(el('Χτες δούλεψα πολύ', 'Χθες δούλεψα πολύ.'), 'exact');
});

test('every accepted alternative and answer passes its own check', () => {
  for (const C of [course, spanish]) for (const i of [...C.items, ...C.mix]) for (const a of [i.t, ...(i.alt || [])])
    assert.equal(checkTyped(a, [i.t, ...(i.alt || [])], { fuzzy: C.fuzzy !== false }).verdict, 'exact', a);
});

test('new-combination sentences use only words already taught', () => {
  const words = s => s.toLowerCase().match(/[^\W\d_]+|[\u0370-\u03ff\u1f00-\u1fff\u00c0-\u017f\w]+/gu) || [];
  for (const C of [course, spanish]) {
    const known = new Set();
    for (const u of C.units) {
      const add = o => words(JSON.stringify(o)).forEach(w => known.add(w)), mine = l => l.filter(x => x.unit === u.id);
      mine(C.items).forEach(i => add(i.t)); mine(C.verbs).forEach(v => add(v.forms)); mine(C.grammar).forEach(g => add(g.body));
      mine(C.drills).forEach(d => add([d.prompt, d.options.map(o => o.t)])); mine(C.dialogues).filter(d => !d.id.endsWith('b')).forEach(d => add(d.lines.map(l => l.t)));
      for (const m of mine(C.mix)) for (const w of words(m.t)) assert.ok(known.has(w), `${m.id}: ${w}`);
      if (C.items.some(i => i.unit === u.id && i.kind !== 'read')) assert.ok(mine(C.mix).length >= 8, u.id);
    }
  }
});

test('every grammar lesson is reachable, and leaving early never loses a conversation or production', () => {
  for (const [C, id] of [[course, 'el'], [spanish, 'es-AR']]) {
    const p = blank(); if (C.placement) skipReading(C, p, Date.UTC(2027, 0, 1));
    const talks = new Set(), lessons = new Set(), missions = new Set();
    for (let d = 0; d < 330; d++) {
      const now = Date.UTC(2027, 0, 1, 8) + d * 864e5;
      const full = buildSession(C, p, { minutes: 15, mode: 'audio', now, seed: d + 1 });
      for (const x of d % 3 ? full.slice(0, Math.ceil(full.length * 0.8)) : full) {   // two days out of three, leaves early
        if (x.kind === 'lesson') { p.seen[x.lesson] = now; lessons.add(x.lesson); }
        if (x.kind === 'intro') p.seen[x.item] = now;
        if (x.kind === 'dialogue') { p.seen[x.dialogue] = now; talks.add(x.dialogue); recordAnswer(p, { id: 'dlg:' + x.dialogue }, 2, now); }
        if (x.kind === 'mission') { p.missions[x.unit] = { status: 'done' }; missions.add(x.unit); }
        if (x.kind === 'exercise') { recordAnswer(p, x.ex, 3, now); if (x.ex.item) p.seen[x.ex.item] ||= now; }
      }
    }
    assert.equal(talks.size, C.dialogues.length, id + ' dialogues');
    assert.deepEqual(C.grammar.map(g => g.id).filter(g => !lessons.has(g) && g !== C.soundsLesson), [], id + ' lessons');
    for (const i of C.items.filter(i => i.kind !== 'read')) assert.ok(p.cards[i.id + ':prod'], i.id + ' never produced');
    assert.ok(missions.size >= 16, id + ' missions');
  }
});

test('offline cache lists every script and course file', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const d of ['js', 'content', 'css']) for (const f of readdirSync(new URL(`../${d}/`, import.meta.url))) assert.ok(sw.includes(`'${d}/${f}'`), f);
  const v = readFileSync(new URL('../js/diag.js', import.meta.url), 'utf8').match(/VERSION = '([^']+)'/)[1];
  assert.ok(sw.includes(`kouventa-${v}'`), 'cache version must match app version');
});

test("what's new: shown for unseen versions only, right course, never from the future", async () => {
  const { NEWS, unseen } = await import('../js/news.js');
  const v = readFileSync(new URL('../js/diag.js', import.meta.url), 'utf8').match(/VERSION = '([^']+)'/)[1];
  assert.deepEqual(unseen(v, 'el'), [], 'an entry is newer than the app version');
  assert.ok(unseen(null, 'el').length && unseen('0.6.2', 'el').length);
  const list = [{ v: '0.9.0', items: [{ h: 'a' }] }, { v: '0.10.0', items: [{ h: 'b', course: 'es-AR' }] }];
  assert.deepEqual(unseen('0.9.0', 'es-AR', list).map(e => e.v), ['0.10.0']);
  assert.deepEqual(unseen('0.9.0', 'el', list), []);
  for (const e of NEWS) assert.ok(e.items.length <= 4, 'keep it short');
});

test('every unit is complete: phrases, drills, two conversations, questions to ask, words only for pictures', () => {
  for (const C of [course, spanish]) {
    assert.equal(C.units.length, 17);
    for (const u of C.units.slice(1)) {
      const n = k => C[k].filter(x => x.unit === u.id).length;
      assert.ok(n('items') >= 12 && n('drills') >= 3 && n('dialogues') === 2, u.id);
      assert.ok(u.emoji && u.talk.length === 3 && u.mission && u.objectives.length >= 2 && u.objectives.length <= 3, u.id);
      for (const g of u.grammar) assert.ok(C.items.some(i => i.unit === u.id && i.tags.includes(g)), g + ' is never introduced');
    }
    const all = [...C.items, ...C.mix], en = all.map(i => i.en), t = all.map(i => i.t);
    assert.equal(new Set(t).size, t.length, 'duplicate phrase'); assert.equal(new Set(en).size, en.length, 'ambiguous English');
    for (const id of [...C.drills, ...C.verbs].map(d => d.id).entries()) assert.equal([...C.drills, ...C.verbs].findIndex(d => d.id === id[1]), id[0], 'dup ' + id[1]);
  }
});

test('conversation questions: the right answer is not always first', () => {
  for (const [C, id] of [[course, 'el'], [spanish, 'es-AR']]) {
    const src = raw(id).dialogues, pos = [0, 0, 0, 0];
    C.dialogues.forEach((d, n) => d.questions.forEach((q, k) => { pos[q.answer]++; assert.ok(q.options[q.answer].length && src[n].questions[k].options.length === q.options.length); }));
    assert.ok(Math.max(...pos) < pos.reduce((a, b) => a + b) * 0.55, pos.join());
  }
});

test('the baby gets older: age in words from the birth month', async () => {
  const { age } = await import('../js/personalise.js');
  const at = (y, m) => new Date(y, m - 1, 15);
  assert.deepEqual(age('2026-06', at(2026, 12)), { en: 'six months', es: 'seis meses', el: 'έξι μηνών' });
  assert.deepEqual(age('2026-06', at(2027, 6)), { en: 'one year', es: 'un año', el: 'ενός έτους' });
  assert.equal(age('2026-06', at(2027, 9)).el, 'δεκαπέντε μηνών');
  assert.deepEqual(age('2026-06', at(2029, 7)), { en: 'three years', es: 'tres años', el: 'τριών χρονών' });
  assert.equal(age('', at(2027, 1)).en, 'six months'); assert.equal(age('2030-01', at(2027, 1)).en, 'six months');
});

test('study this next: a chosen unit goes first, then the course resumes', () => {
  const p = blank(); skipReading(course, p); p.settings.focus = 'u6';
  assert.equal(currentUnit(course, p).id, 'u6');
  const s = buildSession(course, p, { minutes: 15, mode: 'audio', seed: 3 });
  assert.ok(s.filter(x => x.kind === 'intro').every(x => course.byId[x.item].unit === 'u6'));
  assert.ok(s.some(x => x.kind === 'lesson' && x.lesson === 'g-accusative'), 'an earlier lesson it relies on is taught too');
  for (const i of course.items.filter(i => i.unit === 'u6')) p.seen[i.id] = 1;
  assert.equal(currentUnit(course, p).id, 'u1');
});

test('words you can use, conversations to act out, native corrections', async () => {
  const { usableWords, actable, canDo } = await import('../js/course.js');
  const p = blank(); skipReading(spanish, p);
  assert.equal(usableWords(spanish, p), 0); assert.equal(actable(spanish, p).length, 0); assert.equal(canDo(spanish, p).length, 0);
  p.cards['sa02:prod'] = { s: 5, d: 5, last: 1, due: 2 }; assert.equal(usableWords(spanish, p), 3);   // Bien, ¿y vos?
  for (const i of spanish.items.filter(i => i.unit === 's1')) p.seen[i.id] = 1;
  assert.deepEqual(actable(spanish, p).map(d => d.unit), ['s1', 's1']);
  p.flags = { sb02: { fix: 'Está re rico.' }, 'sdl1:0': { fix: '¡Hola!' } };
  const c = indexCourse(personalise(raw('es-AR'), p));
  assert.equal(c.byId.sb02.t, 'Está re rico.'); assert.equal(c.dialogues.find(d => d.id === 'sdl1').lines[0].t, '¡Hola!');
});

test('saying a phrase counts as recognising it, but it is still heard monthly', () => {
  const now = Date.now(), day = 864e5, p = blank();
  p.cards['a05:rec'] = { s: 2, d: 5, last: now - 5 * day, due: now - 1, reps: 1, lapses: 0 };
  p.cards['a05:prod'] = { s: 8, d: 5, last: now - 8 * day, due: now - 1, reps: 3, lapses: 0 };
  recordAnswer(p, { id: 'a05:prod', item: 'a05' }, 3, now);
  assert.ok(p.cards['a05:rec'].due > now + 5 * day && p.cards['a05:rec'].due <= now + 25 * day);
  p.cards['a05:rec'].due = now - 1; p.cards['a05:rec'].last = now - 40 * day;
  recordAnswer(p, { id: 'a05:prod', item: 'a05' }, 3, now);
  assert.equal(p.cards['a05:rec'].due, now - 1);
});
