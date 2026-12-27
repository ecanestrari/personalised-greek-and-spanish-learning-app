import * as store from './store.js';
import * as audio from './audio.js';
import * as clips from './clips.js';
import * as diag from './diag.js';
import * as backup from './backup.js';
import * as news from './news.js';
import { personalise } from './personalise.js';
import { usableWords, courseWords, canDo, actable, backlogInfo, unitCheck, canCheck, drillPool, rehearseSteps } from './course.js';
import { indexCourse, buildSession, recordAnswer, unitProgress, currentUnit, weakTags, skipReading, skillsFor, rng } from './course.js';
import { checkTyped, clean, stripAccents } from './text.js';
import { strength, isDue } from './srs.js';

// ---------- tiny helpers ----------
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = name => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const COURSES = {
  el: { file: 'content/el.json', label: 'Greek', note: 'Standard Modern Greek, with Cypriot notes. Explanations compare with Spanish.' },
  'es-AR': { file: 'content/es-AR.json', label: 'Argentinian Spanish', note: 'Rioplatense Spanish with vos. Explanations in English.' }
};
let course = null;
const ui = { screen: 'home', tab: 'home', modal: null, libQuery: '', libUnit: 'all' };
let S = null;   // active session state

const P = () => store.profile();

// ---------- boot ----------
async function boot() {
  diag.install();
  store.load();
  store.requestPersistence();
  await audio.init('.');
  const p = P();
  if (!p) { news.markSeen(diag.VERSION); ui.screen = 'onboard'; render(); return; }   // nothing is "new" to a new learner
  await loadCourse(p.course);
  // Marked as seen only when closed, so a reload in between cannot swallow it.
  const fresh = news.unseen(news.seenVersion(), course.id);
  if (fresh.length) ui.modal = { kind: 'news', list: fresh }; else news.markSeen(diag.VERSION);
  render();
  if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window.self) {
    // A new version was downloaded in the background: switch to it at once if nothing is in progress.
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (had && ui.screen === 'home' && !ui.modal && !document.activeElement?.matches('input, textarea')) location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch(err => diag.log('error', 'offline cache: ' + err.message));
  }
}

let rawCourse = null;
async function loadCourse(id) {
  if (rawCourse?.id !== id) {
    const r = await fetch(COURSES[id].file);
    if (!r.ok) throw new Error('Could not load the course (' + r.status + ')');
    rawCourse = await r.json();
  }
  course = indexCourse(personalise(rawCourse, P()));
  document.documentElement.lang = 'en';
  audio.setLang(course.speech);
  audio.setLocalClips(await clips.urls(course.id));
}
// Re-personalise after a settings change (names, gender), keeping the session engine pure.
function refreshCourse() { if (rawCourse) course = indexCourse(personalise(rawCourse, P())); }

// ---------- rendering ----------
function render() {
  audio.stop();
  const p = P();
  let html = '';
  switch (ui.screen) {
    case 'onboard': html = viewOnboard(); break;
    case 'session': html = viewSession(); break;
    case 'lesson': html = viewLessonPage(ui.lesson); break;
    case 'studio': html = viewStudio(); break;
    case 'phrase': html = viewPhrase(); break;
    case 'family': html = viewFamily(); break;
    case 'cheat': html = viewCheat(p); break;
    case 'unit': html = viewUnit(p); break;
    case 'duo': html = viewDuo(p); break;
    default: html = shell(p);
  }
  $app.innerHTML = html + (ui.modal ? modal(ui.modal) : '');
  // New screen or new session step: start at the top. Taps within a step keep their place.
  const where = ui.screen === 'session' ? 'session:' + S?.i : ui.screen === 'unit' ? 'unit:' + ui.unit : ui.screen === 'duo' ? `duo:${ui.duo.d}:${ui.duo.i}` : ui.screen + ':' + ui.tab;
  if (where !== lastWhere) { window.scrollTo(0, 0); lastWhere = where; }
  afterRender();
}
let lastWhere = '';

// Runs after every draw, including redraws that keep the scroll position.
function settle() {
  const atSummary = ui.screen === 'session' && S && !S.steps[S.i];
  if ((ui.screen === 'home' && (ui.tab === 'me' || (P() && store.backupDue()))) || (atSummary && store.backupDue())) prepareFiles();
  const ps = document.getElementById('persist');
  if (ps) (navigator.storage?.persisted?.() || Promise.resolve(undefined)).then(v => { ps.textContent = v === true ? 'storage protected from automatic clearing' : v === false ? 'storage not protected (add to home screen and use the app regularly)' : 'storage status unknown'; }).catch(() => {});
  const v = document.getElementById('voice');
  if (v && ui.tab === 'me') audio.voiceStatus().then(x => { v.textContent = x.label; }).catch(() => {});
}

function afterRender() {
  settle();
  const auto = $app.querySelector('[data-autoplay]');
  if (auto && S?.mode === 'audio' && ui.screen === 'session' && S.autoplayed !== S.i) {
    S.autoplayed = S.i;
    audio.play(auto.dataset.autoplay, { rate: P()?.settings.rate || 1 });
  }
  const f = $app.querySelector('[data-focus]');
  if (f) setTimeout(() => f.focus({ preventScroll: true }), 50);
}

function shell(p) {
  const body = { home: viewHome, course: viewCourse, library: viewLibrary, grammar: viewGrammar, me: viewMe }[ui.tab](p);
  const tabs = [['home', 'Today', 'sun'], ['course', 'Course', 'path'], ['library', 'Phrases', 'book'], ['grammar', 'Grammar', 'grammar'], ['me', 'Me', 'me']];
  return `<main class="screen">${body}</main>
  <nav class="tabbar">${tabs.map(([id, l, ic]) =>
    `<button data-act="tab" data-tab="${id}" class="${ui.tab === id ? 'on' : ''}" aria-label="${l}">${icon(ic)}<span>${l}</span></button>`).join('')}</nav>`;
}

// ---------- onboarding ----------
function viewOnboard() {
  const st = store.load();
  return `<main class="screen onboard">
    <div class="hero">${heroArt()}<h1>Κουβέντα</h1><p>Conversation-first language practice. Everything stays on this phone.</p></div>
    <form class="card" data-form="newprofile">
      <label for="pname">Learner's name</label>
      <input id="pname" name="name" autocomplete="given-name" required maxlength="30" placeholder="Name">
      <fieldset class="choice"><legend>Learning</legend>
        ${Object.entries(COURSES).map(([id, c], k) => `<label><input type="radio" name="course" value="${id}" ${k ? '' : 'checked'}> <b>${c.label}</b> <small>${c.note}</small></label>`).join('')}
      </fieldset>
      <details class="more"><summary>Personalise example sentences (optional)</summary>
        <label for="nameT">Your name as written in the language you're learning</label>
        <input id="nameT" name="nameT" maxlength="30" placeholder="e.g. Νίκος">
        <label for="child">Your baby's name</label>
        <input id="child" name="child" maxlength="30" placeholder="e.g. Mateo">
        <label for="childT">Baby's name as written in that language</label>
        <input id="childT" name="childT" maxlength="30" placeholder="e.g. Ματέο">
        <fieldset class="choice"><legend>When describing yourself (Spanish: encantada / encantado)</legend>
          <label><input type="radio" name="gender" value="f" checked> Feminine forms</label>
          <label><input type="radio" name="gender" value="m"> Masculine forms</label>
        </fieldset>
        <p class="small muted">Stored only on this phone. Change any time under Me.</p>
      </details>
      <button class="primary" type="submit">Start</button>
    </form>
    <label class="secondary filebtn center-btn">Restore from a backup file<input type="file" accept=".json,application/json" data-file="backup" hidden></label>
    <button class="link center" data-act="import">or paste a backup copied from the old preview</button>
    ${st.profiles.length ? `<button class="link" data-act="cancel-onboard">Back to ${esc(P()?.name || 'app')}</button>` : ''}
    ${!store.storageWorks() ? `<p class="warn">This browser is not letting the app save progress. Add it to your home screen to keep your progress.</p>` : ''}
  </main>`;
}

// ---------- home ----------
function greeting() { const h = new Date().getHours(), g = course.greetings; return h < 12 ? g[0] : h < 19 ? g[1] : g[2]; }

function viewHome(p) {
  const now = Date.now();
  const bl = backlogInfo(course, p, ui.len || 15, now);
  const due = bl.due;
  const unit = currentUnit(course, p);
  const up = unitProgress(course, p, unit.id);
  const last7 = lastDays(p, 7);
  const mins = Math.round(last7.reduce((a, d) => a + d.ms, 0) / 60000);
  const pendingMission = Object.entries(p.missions).find(([, m]) => m.status === 'planned' && Date.now() - (m.snoozed || 0) > 3 * 86400000);
  const firstRun = !Object.keys(p.seen).length;
  const len = ui.len || 15, mode = ui.mode || 'audio';
  return `
  <header class="band">
    ${heroArt()}
    <h1>${greeting()}, ${esc(p.name)}</h1>
    <p>${due ? `${due} phrase${due === 1 ? '' : 's'} ready for review` : firstRun ? 'Your first session takes about 10 minutes' : 'Nothing due. Time for new material'}</p>
    ${bl.paused ? `<p class="small">Catching up first: new phrases pause until fewer than ${bl.limit} reviews are waiting.</p>` : ''}
  </header>
  ${!store.storageWorks() ? `<section class="card warnbox"><b>Progress isn't being saved</b><p class="small">This phone refused to store data. Save a backup file now (Me → Backup), and open the app from the home-screen icon rather than Safari.</p></section>` : ''}
  ${store.backupDue() ? `<section class="card backup-due"><b>Time for a backup</b><p class="small">${store.lastBackup() ? `Last backup ${fmtDay(store.lastBackup())}.` : 'No backup yet.'} Tap, then Save to Files and Save. It holds all progress and recordings.</p>
    <button class="primary" data-act="backup-save">Save backup</button></section>`
    : familyDue(p) ? `<section class="card backup-due"><b>Time for a family check</b><p class="small">Five minutes of real conversation, scored by the family. It's the best measure of progress.</p>
    <button class="secondary" data-act="fc-open">Do it now</button></section>` : ''}
  <section class="card start">
    <div class="seg" role="group" aria-label="Session length">
      ${[5, 15, 30].map(m => `<button data-act="len" data-len="${m}" class="${len === m ? 'on' : ''}">${m} min</button>`).join('')}
    </div>
    <div class="seg" role="group" aria-label="Mode">
      <button data-act="mode" data-mode="audio" class="${mode === 'audio' ? 'on' : ''}">${icon('headphones')} Listening and speaking</button>
      <button data-act="mode" data-mode="silent" class="${mode === 'silent' ? 'on' : ''}">${icon('mute')} Silent</button>
    </div>
    ${firstRun && course.placement && unit.id === course.placement
      ? `<button class="primary" data-act="placement">Check my reading first (1 min)</button>
         <button class="secondary" data-act="start">Start from the sounds</button>`
      : `<button class="primary" data-act="start">Start session</button>`}
  </section>
  ${firstRun ? '' : `<button class="card cheat-link" data-act="cheat"><span>${icon('book')}</span><div><b>Cheat sheet</b><p class="small muted">Last week's phrases and grammar on one page, to look over or rehearse</p></div></button>`}
  ${actable(course, p).length ? `<button class="card cheat-link" data-act="duo"><span aria-hidden="true" class="num">💬</span><div><b>Practise together</b><p class="small muted">Act out a conversation with someone, on one phone</p></div></button>` : ''}
  ${accentBanner()}
  ${pendingMission ? missionDebrief(pendingMission[0]) : ''}
  <section class="card unit-now">
    <p class="eyebrow">Now learning</p>
    <h2>${esc(unit.title)}</h2>
    <p class="muted">${esc(unit.subtitle)}</p>
    ${bar(up.seen / up.total)}
    <p class="small">${up.seen} of ${up.total} phrases met · ${Math.round(up.mastery * 100)}% solid</p>
    <ul class="goals">${unit.objectives.map(o => `<li>${esc(o)}</li>`).join('')}</ul>
  </section>
  <section class="card week">
    <h3>This week</h3>
    ${firstRun ? '' : wordsLine(p)}
    <div class="days">${last7.map(d => `<div class="day"><div class="col" style="--h:${Math.min(100, d.ms / 600000 * 100)}%"></div><span>${d.label}</span></div>`).join('')}</div>
    <p class="small">${mins} minutes practised. Aim for 15 most days. Missing a day costs nothing.</p>
  </section>`;
}

// Words the learner can produce unaided, against the count a week ago.
function wordsLine(p) {
  const n = usableWords(course, p), weekAgo = store.todayKey(new Date(Date.now() - 7 * 86400000));
  const before = p.log.filter(x => x.w !== undefined && x.day <= weekAgo).at(-1)?.w;
  const can = canDo(course, p).slice(-1).flatMap(u => u.objectives);
  return `<p class="words"><b>${n}</b> <span>${n === 1 ? 'word' : 'words'} you can use without help${before !== undefined && n > before ? `, <b class="up">${n - before} more</b> than a week ago` : ''}. The course has about ${Math.round(courseWords(course) / 50) * 50}.</span></p>
    ${n ? '' : '<p class="small muted">Words count once you have produced them correctly over several days.</p>'}
    ${can.length ? `<p class="small"><b>You can now:</b></p><ul class="ticks">${can.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}`;
}

function missionDebrief(unitId) {
  const u = course.units.find(x => x.id === unitId);
  return `<section class="card mission">
    <p class="eyebrow">Family mission</p>
    <p>${esc(u.mission)}</p>
    <p class="small">How did it go?</p>
    <div class="row">
      <button class="secondary" data-act="mission-done" data-unit="${unitId}" data-r="done">Did it</button>
      <button class="secondary" data-act="mission-done" data-unit="${unitId}" data-r="hard">Tried, struggled</button>
      <button class="secondary" data-act="mission-done" data-unit="${unitId}" data-r="later">Not yet</button>
    </div></section>`;
}

function lastDays(p, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = store.todayKey(d);
    const e = p.log.find(x => x.day === k);
    out.push({ label: 'SMTWTFS'[d.getDay()], ms: e?.ms || 0 });
  }
  return out;
}

const bar = f => `<div class="bar"><i style="width:${Math.round(Math.max(0, Math.min(1, f)) * 100)}%"></i></div>`;

// ---------- course ----------
const UNCHECKED = 'Written by an AI and checked by software, not yet by a native speaker.';
function viewCourse(p) {
  const cur = currentUnit(course, p);
  const open = ui.unitOpen === undefined ? cur.id : ui.unitOpen;
  return `<header class="top"><h1>Course</h1><p class="muted">${esc(course.title)}</p></header>
  ${course.units.map((u, i) => {
    const up = unitProgress(course, p, u.id), c = p.checks[u.id], m = p.missions[u.id];
    const state = u.id === cur.id ? 'now' : up.introduced ? 'done' : 'later', on = open === u.id;
    const status = up.introduced ? `${Math.round(up.mastery * 100)}% solid${c?.best >= PASS ? ' · check passed' : ''}` : up.seen ? `${up.seen} of ${up.total} met` : `${up.total} phrases`;
    return `<section class="card unit ${state}">
      <button class="unit-h" data-act="unit-open" data-u="${u.id}" aria-expanded="${on}"><span class="num" aria-hidden="true">${u.emoji || i}</span>
        <span class="ut"><b>${esc(u.title)}</b><small>Unit ${i} · ${status}${state === 'now' ? ' · learning now' : ''}</small></span><span class="chev" aria-hidden="true"></span></button>
      ${up.seen ? bar(up.mastery) : ''}
      ${on ? `<div class="unit-body"><p class="muted">${esc(u.subtitle)}</p>
      <ul class="goals">${u.objectives.map(o => `<li>${esc(o)}</li>`).join('')}</ul>
      <div class="chips">${u.grammar.map(g => `<button class="chip" data-act="lesson" data-id="${g}">${esc(course.grammarById[g].title)}</button>`).join('')}</div>
      ${m ? `<p class="small muted">Family mission: ${{ planned: 'planned', done: 'done', hard: 'tried', later: 'not yet' }[m.status]}</p>` : ''}
      ${canCheck(course, p, u.id) ? `<div class="checkrow">
        ${c ? `<span class="small ${c.best >= PASS ? 'pass' : ''}">Unit check: best ${Math.round(c.best * 100)}%${c.best >= PASS ? ' · passed' : ''}</span>` : '<span class="small muted">Ready for the unit check</span>'}
        <button class="secondary" data-act="unit-check" data-u="${u.id}">${c ? 'Retake' : 'Take the check'}</button></div>` : ''}
      <div class="row"><button class="secondary" data-act="unit-look" data-u="${u.id}">Look through it</button>
        ${state === 'later' ? `<button class="secondary" data-act="unit-focus" data-u="${u.id}">Study this next</button>` : ''}</div></div>` : ''}
    </section>`;
  }).join('')}
  ${familyCard(p)}`;
}

// ---------- look through a unit ----------
// Everything a unit teaches on one page, so a native speaker can read it and correct it.
function unitTexts(u) {
  return { phrases: course.items.filter(i => i.unit === u).map(i => ({ k: i.id, t: i.t, en: i.kind === 'read' ? i.tr + ' · ' + i.en : i.en, v: i.variant })),
    talks: course.dialogues.filter(d => d.unit === u).map(d => ({ title: d.title, lines: d.lines.map((l, k) => ({ k: `${d.id}:${k}`, t: l.t, en: l.en, who: l.who })) })),
    extra: course.mix.filter(m => m.unit === u).map(m => ({ k: m.id, t: m.t, en: m.en })) };
}
// Copied corrections leave the phone, so names go back to placeholders first.
const noNames = (p, s) => [[p.settings.nameT, '{me}'], [p.name, '{me}'], [p.settings.childT, '{child}'], [p.settings.child, '{child}']]
  .reduce((t, [n, h]) => n ? t.replaceAll(n, h) : t, s);
const textByKey = k => { const [id, n] = k.split(':'); return n === undefined ? course.byId[id] : course.dialogues.find(d => d.id === id)?.lines[n]; };
function viewUnit(p) {
  const u = course.units.find(x => x.id === ui.unit), n = course.units.indexOf(u), x = unitTexts(u.id);
  const row = l => { const f = p.flags[l.k];
    return `<li class="${f ? 'flagged' : ''}"><button class="play-s" data-act="play" data-text="${esc(l.t)}" aria-label="Play">${icon('play')}</button>
      <div><p class="el" lang="${course.lang}">${esc(l.t)}</p><p class="muted">${l.who ? esc(l.who) + ': ' : ''}${esc(l.en)}</p>
      ${l.v && p.settings.variants ? `<p class="cy" lang="${course.lang}">${esc(course.variants.short)}: ${esc(l.v.t)}</p>` : ''}
      ${f ? `<p class="small flagnote">${f.fix ? 'Corrected on this phone' : 'Marked as odd'}${f.note ? ': ' + esc(f.note) : ''}</p>` : ''}</div>
      <button class="link" data-act="flag" data-k="${l.k}" aria-label="Correct this phrase">${f ? 'Edit' : 'Fix'}</button></li>`; };
  const list = l => `<ul class="lib">${l.map(row).join('')}</ul>`;
  const flags = Object.keys(p.flags).length, ok = p.checkedBy[u.id];
  return `<main class="screen"><header class="top row"><button class="icon" data-act="unit-close" aria-label="Back">${icon('back')}</button><h1>${esc(u.title)}</h1></header>
  <section class="card"><p class="small">${ok ? `Checked by a native speaker on ${esc(fmtDay(ok))}.` : UNCHECKED + ' If you are one, tap Fix on anything you would never say, then mark the unit as checked.'}</p>
    <div class="row"><button class="secondary" data-act="unit-ok" data-u="${u.id}">${ok ? 'Undo' : 'Mark as checked'}</button>
    ${flags ? `<button class="secondary" data-act="flags-copy">Copy ${flags} correction${flags === 1 ? '' : 's'}</button>` : ''}</div></section>
  <h3>Phrases</h3>${list(x.phrases)}
  ${x.talks.map(t => `<h3>Conversation: ${esc(t.title)}</h3>${list(t.lines)}`).join('')}
  ${x.extra.length ? `<h3>Extra sentences</h3>${list(x.extra)}` : ''}
  <div class="row">${n ? `<button class="secondary" data-act="unit-look" data-u="${course.units[n - 1].id}">Previous unit</button>` : ''}${n < course.units.length - 1 ? `<button class="secondary" data-act="unit-look" data-u="${course.units[n + 1].id}">Next unit</button>` : ''}</div></main>`;
}

// ---------- practise together ----------
// One phone, two people. The partner holds it, reads the other part aloud and sees the learner's answers.
function viewDuo(p) {
  const x = ui.duo, me = esc(p.name);
  const head = (t, act = 'duo-close') => `<header class="top row"><button class="icon" data-act="${act}" aria-label="Back">${icon('back')}</button><h1>${t}</h1></header>`;
  if (!x.d) {
    const all = actable(course, p), last = id => (p.duos || []).filter(y => y.d === id).at(-1);
    return `<main class="screen duo">${head('Practise together')}
    <section class="card"><p>One phone, two people. <b>Your partner holds it</b> and reads the other part aloud. You answer from memory, without looking.</p>
      <p class="small muted">Your partner needs no ${esc(course.langName)}: every line has a play button and the English.</p></section>
    ${all.length ? `<h3>Choose a conversation</h3><div class="duo-list">${all.map((d, k) => { const l = last(d.id), u = course.units.find(y => y.id === d.unit);
      return `<button class="card duo-pick" data-act="duo-start" data-id="${d.id}"><span class="num" aria-hidden="true">${u.emoji || '💬'}</span><span class="ut"><b>${esc(d.title)}</b><small>${esc(u.title)}${l ? ` · last time ${l.ok} of ${l.n} from memory` : k ? '' : ' · start here'}</small></span></button>`; }).join('')}</div>`
      : `<p class="empty">Conversations open here once you've met every phrase in a unit. The first one is “${esc(course.dialogues[0].title)}”.</p>`}</main>`;
  }
  const d = course.dialogues.find(y => y.id === x.d), u = course.units.find(y => y.id === d.unit), qs = u.talk || [];
  const total = d.lines.length + qs.length;
  if (x.i >= total) {
    return `<main class="screen duo">${head(esc(d.title))}
    <section class="card summary"><h2>${x.ok} of ${x.n} lines from memory</h2><p class="lead">${x.ok === x.n ? 'Now try it without the phone.' : 'This conversation will come back in your sessions. These lines needed help:'}</p>
      ${x.missed.length ? `<ul class="nailed">${x.missed.map(l => `<li>${playBtn(l.t)}<div><p class="el" lang="${course.lang}">${esc(l.t)}</p><p class="small muted">${esc(l.en)}</p></div></li>`).join('')}</ul>` : ''}</section>
    <section class="card"><h3>Something you wanted to say and couldn't?</h3>
      <form data-form="gap" class="gapform"><input id="gapin" placeholder="I wanted to say…" maxlength="160" autocomplete="off"><button class="secondary" type="submit">Note it</button></form>
      <p class="small muted">${x.noted ? 'Saved under Phrases, ready to turn into a phrase of your own.' : 'It waits under Phrases until you find out how to say it.'}</p></section>
    <button class="primary wide" data-act="duo-close">Done</button></main>`;
  }
  const l = d.lines[x.i], q = l ? null : qs[x.i - d.lines.length];
  const say = (t, en) => `<p class="el big" lang="${course.lang}">${esc(t)}</p><p class="muted">${esc(en)}</p><div class="row">${playBtn(t)}</div>`;
  return `<main class="screen duo">${head(esc(d.title), 'duo-quit')}${bar(x.i / total)}
    ${l && !l.me ? `<section class="card partner"><p class="eyebrow">You are ${esc(course.roles?.[l.who] || l.who)}. Read this to ${me}</p>${say(l.t, l.en)}</section>
        <button class="primary wide" data-act="duo-next">Next</button>`
      : l ? `<section class="card learner"><p class="eyebrow">${me} answers. Keep the phone hidden</p><p class="prompt">Tell ${me}: “${esc(l.en)}”</p>
          <p class="small muted">What they should say:</p>${say(l.t, 'Close is fine, as long as you would understand it.')}</section>
        <div class="row"><button class="secondary" data-act="duo-rate" data-ok="0">Needed help</button><button class="primary" data-act="duo-rate" data-ok="1">Said it</button></div>`
      : `<section class="card partner"><p class="eyebrow">No script now. Ask ${me}</p>${say(q.t, q.en)}
          <p class="small muted">Any answer counts, even two words. Ask a follow-up if you can.</p></section>
        <button class="primary wide" data-act="duo-next">${x.i < total - 1 ? 'Next question' : 'Finish'}</button>`}</main>`;
}
function finishDuo() {
  const p = P(), x = ui.duo;
  if (x.saved) return;
  x.saved = true;
  const now = Date.now();
  p.duos.push({ at: now, course: course.id, d: x.d, ok: x.ok, n: x.n }); p.duos = p.duos.slice(-200);
  p.seen[x.d] ||= now;
  recordAnswer(p, { id: 'dlg:' + x.d }, x.ok >= x.n * 0.6 ? 3 : 1);
  store.logSession(p, now - x.started, x.n, x.ok, usableWords(course, p));
  diag.log('duo', `${x.d} ${x.ok}/${x.n}`);
}

// ---------- cheat sheet ----------
function cheatData(p) {
  const c = ui.cheat, day = 86400000, now = Date.now();
  const met = course.items.filter(i => p.seen[i.id]);
  const within = (ts, a, b) => ts && now - ts >= a * day && now - ts < b * day;
  const weakest = i => Math.min(...skillsFor(i).map(s => p.cards[`${i.id}:${s}`]?.s ?? 99));
  if (c.range === 'week' || c.range === 'last') {
    const [a, b] = c.range === 'week' ? [0, 7] : [7, 14];
    return { items: met.filter(i => within(p.seen[i.id], a, b)), grammar: course.grammar.filter(g => within(p.seen[g.id], a, b)) };
  }
  if (c.range === 'hard') return { items: met.filter(i => weakest(i) < 4).sort((x, y) => weakest(x) - weakest(y)).slice(0, 20), grammar: weakTags(p).map(t => course.grammarById[t]).filter(Boolean) };
  return { items: met.filter(i => i.unit === c.range), grammar: course.grammar.filter(g => g.unit === c.range && p.seen[g.id]) };
}
function openCheat(p) {
  ui.cheat = { range: 'last', hide: '', open: {} };
  if (!cheatData(p).items.length) ui.cheat.range = 'week';
  if (!cheatData(p).items.length) ui.cheat.range = currentUnit(course, p).id;
}
function viewCheat(p) {
  const c = ui.cheat, { items, grammar } = cheatData(p);
  const ranges = [['last', 'Last week'], ['week', 'This week'], ['hard', 'Trickiest'], ...course.units.map((u, i) => [u.id, 'Unit ' + i]).filter(([id]) => course.items.some(i => i.unit === id && p.seen[i.id]))];
  const hides = [['', 'Show both'], ['t', `Hide ${course.langName === 'Greek' ? 'Greek' : 'Spanish'}`], ['en', 'Hide English']];
  const sayable = items.filter(i => i.kind !== 'read');
  return `<main class="screen"><header class="top row"><button class="icon" data-act="cheat-close" aria-label="Back">${icon('back')}</button><h1>Cheat sheet</h1></header>
  <div class="filters"><div class="seg small">${ranges.map(([id, l]) => `<button data-act="cheat-range" data-r="${id}" class="${c.range === id ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="seg small" role="group" aria-label="Hide one side">${hides.map(([id, l]) => `<button data-act="cheat-hide" data-h="${id}" class="${c.hide === id ? 'on' : ''}">${esc(l)}</button>`).join('')}</div></div>
  ${items.length ? `<div class="row">${sayable.length ? `<button class="primary" data-act="cheat-rehearse">Rehearse ${Math.min(20, sayable.length)}</button>` : ''}
    <button class="secondary" data-act="cheat-play">${icon(c.playing ? 'stop' : 'play')} ${c.playing ? 'Stop' : 'Play all'}</button></div>` : ''}
  ${grammar.length ? `<section class="card cheat-g"><h3>Grammar to remember</h3>${grammar.map(g => `<button class="gitem" data-act="lesson-modal" data-id="${g.id}"><div><b>${esc(g.title)}</b><p class="muted">${esc(g.summary)}</p></div></button>`).join('')}</section>` : ''}
  ${items.length ? `<ul class="lib cheat">${items.map(i => {
    const hid = c.hide && !c.open[i.id];
    const t = hid && c.hide === 't' ? '<span class="cover">Tap to check</span>' : esc(i.t);
    const en = i.kind === 'read' ? i.tr + ' · ' + i.en : i.en;
    return `<li><button class="play-s" data-act="play" data-text="${esc(i.t)}" aria-label="Play">${icon('play')}</button>
      <div ${c.hide ? `data-act="cheat-open" data-id="${i.id}" role="button" tabindex="0"` : ''}><p class="el" lang="${course.lang}">${t}</p>
      <p class="muted">${hid && c.hide === 'en' ? '<span class="cover">Tap to check</span>' : esc(en)}</p></div></li>`; }).join('')}</ul>`
    : `<p class="empty">${{ week: 'Nothing new in the last seven days.', last: 'Nothing new the week before.', hard: 'Nothing shaky right now.' }[c.range] || "You haven't met any phrases from this unit yet."}</p>`}
  </main>`;
}
// Plays the list with a gap after each phrase to repeat it. Any other tap stops it.
let playRun = 0;
async function playAll(texts, rate) {
  const run = ++playRun;
  let lock = null;
  navigator.wakeLock?.request('screen').then(l => { if (run === playRun) lock = l; else l.release(); }).catch(() => {});
  for (const t of texts) {
    if (run !== playRun) break;
    await audio.play(t, { rate });
    await new Promise(r => setTimeout(r, 1200 + t.length * 60));
  }
  lock?.release().catch(() => {});
  if (run === playRun && ui.cheat) { ui.cheat.playing = false; if (ui.screen === 'cheat') renderKeep(); }
}

// ---------- library ----------
function viewLibrary(p) {
  const q = stripAccents(clean(ui.libQuery));
  const items = course.items.filter(i => p.seen[i.id])
    .filter(i => ui.libUnit === 'all' || i.unit === ui.libUnit)
    .filter(i => !q || stripAccents(clean(i.t + ' ' + i.en + ' ' + (i.es || ''))).includes(q));
  const total = course.items.filter(i => p.seen[i.id]).length;
  const gaps = p.gaps.filter(g => g.course === course.id);
  return `<header class="top"><h1>Phrases</h1><p class="muted">${total} phrase${total === 1 ? '' : 's'} so far</p></header>
  <section class="card mine">
    <button class="primary" data-act="phrase-new">Add my own phrase</button>
    <p class="small muted">Something the family always says, or something you wanted to say. It joins your reviews like any course phrase.</p>
    <form data-form="gap" class="gapform"><input id="gapin" placeholder="I wanted to say…" maxlength="160" autocomplete="off"><button class="secondary" type="submit">Note it</button></form>
    ${gaps.length ? `<p class="small"><b>Wanted to say</b>. Ask a native speaker how, then make it a phrase:</p>
      <ul class="gaps">${gaps.map(g => `<li><span>${esc(g.text)}</span><button class="link" data-act="phrase-new" data-gap="${g.id}">Make phrase</button><button class="link danger" data-act="gap-del" data-id="${g.id}" aria-label="Remove">✕</button></li>`).join('')}</ul>` : ''}
  </section>
  <div class="filters">
    <input type="search" id="libq" placeholder="Search ${esc(course.langName)} or English" value="${esc(ui.libQuery)}" data-input="libq" autocomplete="off">
    <div class="seg small">${[['all', 'All'], ['mine', 'Mine'], ...course.units.map((u, i) => [u.id, 'Unit ' + i]).filter(([id]) => course.items.some(i => i.unit === id && p.seen[i.id]))].map(([id, l]) =>
      `<button data-act="libunit" data-u="${id}" class="${ui.libUnit === id ? 'on' : ''}">${l}</button>`).join('')}</div>
  </div>
  ${items.length ? `<ul class="lib">${items.map(i => {
    const c = skillsFor(i).map(s => p.cards[`${i.id}:${s}`]).filter(Boolean);
    const st = c.length ? strength(c.reduce((a, b) => (a.s < b.s ? a : b))) : 'new';
    return `<li><button class="play-s" data-act="play" data-text="${esc(i.t)}" aria-label="Play">${icon('play')}</button>
      <div><p class="el" lang="${course.lang}">${esc(i.t)}</p><p class="muted">${esc(i.kind === 'read' ? i.tr + ' · ' + i.en : i.en)}</p>
      ${i.variant && p.settings.variants ? `<p class="cy" lang="${course.lang}">${esc(course.variants.short)}: ${esc(i.variant.t)}</p>` : ''}</div>
      ${i.note && i.custom ? `<p class="cy">${esc(i.note)}</p>` : ''}</div>
      ${i.custom ? `<button class="link" data-act="phrase-edit" data-id="${i.id}">Edit</button>` : ''}
      <span class="dot ${st}" title="${st}">${st}</span></li>`;
  }).join('')}</ul>` : `<p class="empty">${total ? 'No matches.' : 'Phrases appear here as you meet them in sessions.'}</p>`}`;
}

// ---------- own phrases ----------
function viewPhrase() {
  const f = ui.phrase;
  const canRec = audio.canRecord();
  return `<main class="screen"><header class="top row"><button class="icon" data-act="phrase-close" aria-label="Back">${icon('back')}</button><h1>${f.id ? 'Edit phrase' : 'Add a phrase'}</h1></header>
  <form class="card" data-form="phrase">
    <label for="ph-t">In ${esc(course.langName)}</label>
    <input id="ph-t" lang="${course.lang}" required maxlength="160" value="${esc(f.t)}" autocomplete="off" autocapitalize="sentences" placeholder="${course.id === 'el' ? 'e.g. Έλα να φας!' : 'e.g. ¡Qué lindo día!'}">
    <label for="ph-en">Meaning</label>
    <input id="ph-en" required maxlength="160" value="${esc(f.en)}" autocomplete="off" placeholder="e.g. Come and eat!">
    <label for="ph-note">Note (optional)</label>
    <input id="ph-note" maxlength="200" value="${esc(f.note)}" autocomplete="off" placeholder="Who says it, when, what it really means">
    <p class="small muted">Not sure of the spelling? Ask a native speaker to type it. A wrong spelling would be drilled into you.</p>
    ${canRec ? `<div class="recrow">
      ${f.recording === 'starting' ? `<button type="button" class="rec" disabled>Starting microphone…</button>`
        : f.recording ? `<button type="button" class="rec on" data-act="ph-stop">${icon('stop')} Stop</button>`
        : `<button type="button" class="rec" data-act="ph-rec">${icon('mic')} ${f.take || f.hasRec ? 'Re-record' : 'Record it'}</button>`}
      ${f.take ? `<button type="button" class="secondary" data-act="ph-play">${icon('play')} Listen</button>` : ''}</div>
      <p class="small muted">Optional: have a native speaker say it, so you hear it in their voice.</p>` : ''}
    <button class="primary wide" type="submit">${f.id ? 'Save changes' : 'Add to my phrases'}</button>
    ${f.id ? `<button type="button" class="link danger" data-act="phrase-del">Delete this phrase</button>` : ''}
  </form></main>`;
}

function keepFc() {
  const f = ui.fc; if (!f) return;
  for (const [k, id] of [['who', 'fc-who'], ['note', 'fc-note']]) { const el = document.getElementById(id); if (el) f[k] = el.value; }
}
// Re-rendering rebuilds the form, so copy what was typed into state first.
function keepPhraseFields() {
  const f = ui.phrase; if (!f) return;
  for (const [k, id] of [['t', 'ph-t'], ['en', 'ph-en'], ['note', 'ph-note']]) { const el = document.getElementById(id); if (el) f[k] = el.value; }
}

function savePhrase() {
  const p = P(), f = ui.phrase;
  const t = document.getElementById('ph-t').value.trim().replace(/\s+/g, ' ');
  const en = document.getElementById('ph-en').value.trim();
  const note = document.getElementById('ph-note').value.trim();
  if (!t || !en) return;
  const now = Date.now();
  let m = f.id && p.custom.find(x => x.id === f.id);
  if (m) Object.assign(m, { t, en, note, edited: now });
  else {
    m = { id: 'm' + now.toString(36) + Math.random().toString(36).slice(2, 5), course: course.id, t, en, note, at: now };
    p.custom.push(m);
    p.seen[m.id] = now;
    // Due straight away, so it turns up in the next session.
    for (const sk of ['rec', 'prod']) p.cards[`${m.id}:${sk}`] = { s: 0.5, d: 5, last: now, due: now, reps: 0, lapses: 0 };
  }
  if (f.gap) p.gaps = p.gaps.filter(g => g.id !== f.gap);
  store.save();
  refreshCourse();
  const take = f.take;
  ui.phrase = null; ui.screen = 'home'; ui.tab = 'library'; ui.libUnit = 'mine';
  (take ? clips.put(course.id, t, take.blob).then(reloadClips) : Promise.resolve()).then(() => render());
}

// ---------- grammar ----------
function viewGrammar(p) {
  return `<header class="top"><h1>Grammar</h1><p class="muted">Short explanations. ${esc(course.compare.lessonLabel)} where it helps.</p></header>
  ${course.units.map((u, i) => `<section class="glist"><h3>Unit ${i} · ${esc(u.title)}</h3>
    ${u.grammar.map(g => { const G = course.grammarById[g]; const t = p.tags[g];
      const rate = t && t.n >= 3 ? Math.round((1 - t.wrong / t.n) * 100) : null;
      return `<button class="gitem" data-act="lesson" data-id="${g}"><div><b>${esc(G.title)}</b><p class="muted">${esc(G.summary)}</p></div>
        ${rate !== null ? `<span class="pct ${rate < 70 ? 'low' : ''}">${rate}%</span>` : p.seen[g] ? '' : '<span class="tag">not yet</span>'}</button>`; }).join('')}
  </section>`).join('')}`;
}

function lessonBody(g, p) {
  const blocks = g.body.map(b => b.p ? `<p>${esc(b.p)}</p>` :
    b.table ? `<div class="scroll"><table><thead><tr>${b.table[0].map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${b.table.slice(1).map(r => `<tr>${r.map(c => `<td lang="${course.lang}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '').join('');
  const cmp = g[course.compare.lesson];
  const es = p.settings.compare && cmp?.length ? `<aside class="es"><h4>${esc(course.compare.lessonLabel)}</h4><ul>${cmp.map(s => `<li>${esc(s)}</li>`).join('')}</ul></aside>` : '';
  return `<p class="lead">${esc(g.summary)}</p>${blocks}${es}`;
}

function viewLessonPage(id) {
  const g = course.grammarById[id];
  return `<main class="screen"><header class="top row"><button class="icon" data-act="back" aria-label="Back">${icon('back')}</button><h1>${esc(g.title)}</h1></header>
    <article class="card lesson">${lessonBody(g, P())}</article>
    <button class="secondary wide" data-act="practise-tag" data-tag="${id}">Practise this now</button></main>`;
}

// ---------- me ----------
function viewMe(p) {
  const st = store.load();
  const cards = Object.entries(p.cards).filter(([k]) => !k.startsWith('drill:'));
  const solid = cards.filter(([, c]) => c.s >= 4).length;
  const allLog = p.log.reduce((a, d) => ({ ms: a.ms + d.ms, n: a.n + d.n, r: a.r + d.right }), { ms: 0, n: 0, r: 0 });
  const weak = weakTags(p);
  return `<header class="top"><h1>${esc(p.name)}</h1><p class="muted">${esc(COURSES[p.course].label)} · started ${new Date(p.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</p></header>
  <section class="card stats">
    <div><b>${Math.round(allLog.ms / 60000)}</b><span>minutes</span></div>
    <div><b>${Object.keys(p.seen).filter(k => course.byId[k]).length}</b><span>phrases met</span></div>
    <div><b>${solid}</b><span>solid skills</span></div>
    <div><b>${allLog.n ? Math.round(allLog.r / allLog.n * 100) : 0}%</b><span>accuracy</span></div>
  </section>
  ${weak.length ? `<section class="card"><h3>Focus areas</h3><p class="small muted">Where your mistakes cluster. Sessions add extra practice here automatically.</p>
    <div class="chips">${weak.map(t => `<button class="chip warn" data-act="lesson" data-id="${t}">${esc(course.grammarById[t]?.title || t)}</button>`).join('')}</div></section>` : ''}
  <section class="card settings">
    <h3>Settings</h3>
    <label class="toggle"><input type="checkbox" data-set="compare" ${p.settings.compare ? 'checked' : ''}> ${esc(course.compare.settingLabel)}</label>
    <label class="toggle"><input type="checkbox" data-set="variants" ${p.settings.variants ? 'checked' : ''}> ${esc(course.variants.setting)}</label>
    <label for="s-nameT">Your name in ${esc(course.langName)}</label><input id="s-nameT" data-pset="nameT" value="${esc(p.settings.nameT || '')}" placeholder="${esc(p.name)}" maxlength="30">
    <label for="s-child">Baby's name</label><input id="s-child" data-pset="child" value="${esc(p.settings.child || '')}" placeholder="${esc(course.defaults.childEn)}" maxlength="30">
    <label for="s-childT">Baby's name in ${esc(course.langName)}</label><input id="s-childT" data-pset="childT" value="${esc(p.settings.childT || '')}" placeholder="${esc(course.defaults.child)}" maxlength="30">
    <label for="s-born">Baby's birth month, so the app gives the right age</label><input id="s-born" type="month" data-pset="born" value="${esc(p.settings.born || '')}">
    <div class="seg small" role="group" aria-label="Forms for describing yourself">${[['f', 'Feminine forms'], ['m', 'Masculine forms']].map(([g, l]) => `<button data-act="gender" data-g="${g}" class="${(p.settings.gender || 'f') === g ? 'on' : ''}">${l}</button>`).join('')}</div>
    <label for="rate">Voice speed</label>
    <div class="seg small" id="rate">${[[0.75, 'Slow'], [1, 'Normal']].map(([r, l]) => `<button data-act="rate" data-r="${r}" class="${p.settings.rate === r ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="small muted" id="voice">Checking voice…</p>
    <details><summary>Get a better ${esc(course.langName)} voice on iPhone</summary>
      <p class="small">${esc(course.voiceTip)} Choose an “Enhanced” or “Premium” version if offered. The app picks the best installed voice automatically.</p></details>
  </section>
  <section class="card">
    <h3>Native voice</h3>
    <p class="small">Have a native speaker record the course phrases once. The app then plays their voice instead of the phone's. Recordings stay on this phone; you can send them to another phone as a file.</p>
    <details><summary>Recording for someone else's phone</summary>
      <p class="small">Under Learners on this device, add a learner with <b>their</b> course, and spell their name, the baby's name and the feminine or masculine choice exactly as on their phone. Record, tap Send recordings, and on their phone save the file and use Add recordings. Their progress is not touched, and you can send again after recording more.</p></details>
    ${bar(studioDone() / studioTexts().length)}
    <p class="small">${studioDone()} of ${studioTexts().length} phrases recorded</p>
    <button class="primary" data-act="studio">Record phrases</button>
    <div class="row" style="margin-top:10px"><button class="secondary" data-act="voice-share" ${studioDone() ? '' : 'disabled'}>Send recordings</button>
      <label class="secondary filebtn">Add recordings<input type="file" accept=".json,application/json" data-file="voicepack" hidden></label></div>
  </section>
  <section class="card">
    <h3>Learners on this device</h3>
    ${st.profiles.map(x => `<div class="prow"><span>${esc(x.name)} · ${esc(COURSES[x.course]?.label || x.course)}</span>
      ${x.id === p.id ? '<span class="tag">active</span>' : `<button class="link" data-act="switch" data-id="${x.id}">Switch</button>`}</div>`).join('')}
    <button class="secondary" data-act="add-profile">Add a learner</button>
  </section>
  <section class="card">
    <h3>Backup</h3>
    <p class="small">Progress lives only on this phone: no account, nothing sent anywhere. A backup file holds every learner on this phone and all recordings. Save it to Files or iCloud Drive; to move to a new phone, open the app there and restore it.</p>
    <p class="small"><b>Last backup:</b> ${store.lastBackup() ? fmtDay(store.lastBackup()) : 'never'} · <span id="persist">checking storage…</span></p>
    <button class="primary" data-act="backup-save">Save backup file</button>
    <div class="row" style="margin-top:10px"><label class="secondary filebtn">Restore from file<input type="file" accept=".json,application/json" data-file="backup" hidden></label></div>
    <button class="link" data-act="import">Paste an old text backup</button>
  </section>
  <section class="card">
    <h3>Diagnostics</h3>
    <p class="small">If something misbehaves, copy this report and paste it to Claude. It contains no names, phrases or progress, only app events and error messages.</p>
    <p class="small">${diag.count() ? `${diag.count()} problem${diag.count() === 1 ? '' : 's'} logged.` : 'No problems logged.'}</p>
    <div class="row"><button class="secondary" data-act="diag-show">Show report</button><button class="secondary" data-act="diag-clear">Clear log</button></div>
  </section>
  <section class="card"><h3>Privacy</h3><p class="small">No account, no tracking, no analytics. The microphone is on only while you record. Recordings and progress never leave this phone unless you send a backup or recording file yourself.</p>
    <button class="link danger" data-act="reset">Delete this learner's progress</button></section>
  <p class="small center muted">Kouventa ${diag.VERSION} · <button class="link small" data-act="news">What's new</button></p>`;
}

// ---------- session ----------
function startSession(opts = {}) {
  const p = P();
  const mode = ui.mode || 'audio';
  let steps = opts.steps || buildSession(course, p, { minutes: ui.len || 15, mode });
  if (!steps.length) steps = [{ kind: 'empty' }];
  diag.log('session', `start ${mode} ${ui.len || 15}min ${steps.length} steps${steps.info?.newPaused ? ' (new paused)' : ''}`);
  S = { steps, i: 0, mode, started: Date.now(), n: 0, right: 0, missed: {}, nailed: [], retried: new Set(), state: {}, hist: {}, placement: !!opts.placement, check: opts.check || null, words: usableWords(course, p) };
  ui.screen = 'session';
  render();
}

function viewSession() {
  const step = S.steps[S.i];
  const prog = S.i / S.steps.length;
  const head = `<header class="shead"><button class="icon" data-act="${step ? 'quit' : 'finish'}" aria-label="End session">${icon('close')}</button>
    ${step ? `<button class="icon" data-act="step-back" aria-label="Previous step" ${S.i ? '' : 'disabled'}>${icon('back')}</button>` : ''}
    ${bar(step ? prog : 1)}<span class="small">${step ? `${S.i + 1}/${S.steps.length}` : ''}</span></header>`;
  if (!step) return `<main class="session enter">${head}${viewSummary()}</main>`;
  let body = '', foot = '';
  switch (step.kind) {
    case 'lesson': ({ body, foot } = stepLesson(step)); break;
    case 'intro': ({ body, foot } = stepIntro(step)); break;
    case 'exercise': ({ body, foot } = stepExercise(step)); break;
    case 'shadow': ({ body, foot } = stepShadow(step)); break;
    case 'dialogue': ({ body, foot } = stepDialogue(step)); break;
    case 'mission': ({ body, foot } = stepMission(step)); break;
    default: body = `<div class="ex"><h2>All caught up</h2><p>Nothing to review and no new material in this unit. Come back tomorrow.</p></div>`;
      foot = `<button class="primary" data-act="next">Finish</button>`;
  }
  const enter = S.drawn !== S.i ? 'enter' : '';   // animate only when the step changes
  S.drawn = S.i;
  return `<main class="session ${S.mode} ${enter}">${head}<section class="sbody">${body}</section><footer class="sfoot">${foot}</footer></main>`;
}

const playBtn = (text, big = false, label = 'Play') =>
  `<button class="play ${big ? 'big' : ''}" data-act="play" data-text="${esc(text)}" aria-label="${label}">${icon('play')}${big ? '' : ''}</button>`;

function stepLesson(step) {
  const g = course.grammarById[step.lesson];
  return { body: `<div class="ex"><p class="eyebrow">Grammar</p><h2>${esc(g.title)}</h2>${lessonBody(g, P())}</div>`,
    foot: `<button class="primary" data-act="seen-next" data-id="${step.lesson}">Got it</button>` };
}

function stepIntro(step) {
  const it = course.byId[step.item];
  const p = P();
  const audioOn = S.mode === 'audio';
  return { body: `<div class="ex intro">
      <p class="eyebrow">New ${it.kind === 'read' || it.pic ? 'word' : 'phrase'}</p>
      ${it.pic ? `<p class="pic" aria-hidden="true">${it.pic}</p>` : ''}
      <div class="phrase" ${audioOn && !(it.kind === 'read' && accentWrong() && !audio.hasRecording(it.t)) ? `data-autoplay="${esc(it.t)}"` : ''}>
        <p class="el big" lang="${course.lang}">${esc(it.t)}</p>${audioOn ? playBtn(it.t) : ''}</div>
      ${it.tr ? `<p class="tr">${esc(it.tr)}</p>${accentNote(it.t)}` : ''}
      <p class="en">${esc(it.en)}</p>
      ${it.lit ? `<p class="lit"><span>Word for word</span> ${esc(it.lit)}</p>` : ''}
      ${course.compare.item && it[course.compare.item] && p.settings.compare ? `<p class="es-line"><span>${esc(course.compare.itemLabel)}</span> ${esc(it[course.compare.item])}</p>` : ''}
      ${it.note ? `<p class="note">${esc(it.note)}</p>` : ''}
      ${it.variant && p.settings.variants ? `<div class="cy-box"><p><span>${esc(course.variants.label)}</span> <b lang="${course.lang}">${esc(it.variant.t)}</b></p><p class="small">${esc(it.variant.note)}${course.variants.verify ? ` <i>${esc(course.variants.verify)}</i>` : ''}</p></div>` : ''}
    </div>`, foot: `<button class="primary" data-act="seen-next" data-id="${it.id}">Continue</button>` };
}

function stepExercise(step) {
  const ex = step.ex, st = S.state;
  const audioOn = S.mode === 'audio';
  let body = '', foot = '';
  const opts = (list, val = o => o, lang = '') => `<div class="opts">${list.map((o, k) => {
    const v = val(o);
    let cls = '';
    if (st.done) { if (k === st.correctIdx) cls = 'right'; else if (k === st.chosen) cls = 'wrong'; else cls = 'dim'; }
    return `<button class="opt ${cls}" data-act="choose" data-k="${k}" ${st.done ? 'disabled' : ''} ${lang ? `lang="${lang}"` : ''}>${esc(v)}</button>`;
  }).join('')}</div>`;

  switch (ex.type) {
    case 'meaning':
      body = `<p class="eyebrow">What does this mean?</p>
        <div class="phrase">${`<p class="el big" lang="${course.lang}">${esc(ex.prompt)}</p>`}${audioOn ? playBtn(ex.prompt) : ''}</div>
        ${opts(ex.options)}`; break;
    case 'listen':
      body = `<p class="eyebrow">Listen. What does it mean?</p>
        <div class="phrase listen" data-autoplay="${esc(ex.prompt)}">${playBtn(ex.prompt, true)}
        <button class="link" data-act="play-slow" data-text="${esc(ex.prompt)}">Slower</button></div>
        ${st.done || st.reveal ? `<p class="el center" lang="${course.lang}">${esc(ex.prompt)}</p>` : `<button class="link center" data-act="reveal">Can't listen now? Show the text</button>`}
        ${opts(ex.options)}`; break;
    case 'read':
      body = `<p class="eyebrow">How is this pronounced?</p>
        <div class="phrase"><p class="el big" lang="${course.lang}">${esc(ex.prompt)}</p></div>${accentNote(ex.prompt)}
        ${opts(ex.options)}`; break;
    case 'drill': {
      const [a, b] = ex.prompt.split('___');
      const fill = st.done ? `<u class="${st.ok ? 'right' : 'wrong'}">${esc(ex.options[st.chosen].t)}</u>` : '<u class="gap">   </u>';
      body = `<p class="eyebrow">Fill the gap</p><p class="hint">${esc(ex.hint)}</p>
        <p class="el big" lang="${course.lang}">${esc(a)}${fill}${esc(b ?? '')}</p>
        ${opts(ex.options, o => o.t, course.lang)}`; break;
    }
    case 'build': {
      const chosen = st.chosen || [];
      body = `<p class="eyebrow">Say it in ${esc(course.langName)}</p><p class="prompt">${esc(ex.prompt)}</p>
        <div class="answer-line" lang="${course.lang}">${chosen.length ? chosen.map((t, k) => `<button class="tile" data-act="untile" data-k="${k}" ${st.done ? 'disabled' : ''}>${esc(ex.tiles[t])}</button>`).join('') : '<span class="muted">Tap the words in order</span>'}</div>
        <div class="bank" lang="${course.lang}">${ex.tiles.map((t, k) => `<button class="tile ${chosen.includes(k) ? 'used' : ''}" data-act="tile" data-k="${k}" ${chosen.includes(k) || st.done ? 'disabled' : ''}>${esc(t)}</button>`).join('')}</div>`;
      if (!st.done) foot = `<button class="primary" data-act="check-build" ${chosen.length ? '' : 'disabled'}>Check</button>`;
      break;
    }
    case 'dictation':
      body = `<p class="eyebrow">Listen and write what you hear</p>
        <div class="phrase listen" ${st.done ? '' : `data-autoplay="${esc(ex.prompt)}"`}>${playBtn(ex.prompt, true)}
        <button class="link" data-act="play-slow" data-text="${esc(ex.prompt)}">Slower</button></div>
        <form data-form="typed"><input id="typed" lang="${course.lang}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
          value="${esc(st.input || '')}" ${st.done ? 'disabled' : 'data-focus'} placeholder="${esc(course.typeHint)}"></form>${typeHelp(st)}`;
      if (!st.done) foot = `<button class="primary" data-act="check-typed">Check</button>`;
      break;
    case 'type':
      body = `<p class="eyebrow">Write it in ${esc(course.langName)}</p><p class="prompt">${esc(ex.prompt)}</p>
        <form data-form="typed"><input id="typed" lang="${course.lang}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
          value="${esc(st.input || '')}" ${st.done ? 'disabled' : 'data-focus'} placeholder="${esc(course.typeHint)}"></form>${typeHelp(st)}
        <p class="small muted">${esc(course.typeNote)}</p>`;
      if (!st.done) foot = `<button class="primary" data-act="check-typed">Check</button>`;
      break;
  }
  if (ex.type === 'say') ({ body, foot } = saySteps(ex, st, audioOn));
  else if (st.done) foot = feedback(ex, st);
  const pic = ['say', 'build', 'type'].includes(ex.type) && course.byId[ex.item]?.pic;
  if (pic) body = `<p class="pic small-pic" aria-hidden="true">${pic}</p>${body}`;
  if (course.byId[ex.item]?.kind === 'mix') body = `<p class="newmix">New sentence, words you know</p>${body}`;
  return { body: `<div class="ex">${body}</div>`, foot };
}

const typeHelp = st => (st.nudge && !st.done ? `<p class="nudge" role="alert">Nearly. ${esc(st.nudge)} Fix it and check again.</p>` : '')
  + (course.accentKeys && !st.done ? `<div class="keys">${[...course.accentKeys].map(c => `<button type="button" data-act="ins" data-ch="${c}" aria-label="Insert ${c}">${c}</button>`).join('')}</div>` : '');

// Speaking from memory: say it first, then see and hear it, then mark yourself.
function saySteps(ex, st, audioOn) {
  const it = course.byId[ex.item];
  const rec = audioOn && audio.canRecord();
  let body = `<p class="eyebrow">${audioOn ? `Say it out loud in ${esc(course.langName)}` : `Say it in your head, in ${esc(course.langName)}`}</p><p class="prompt big-prompt">${esc(ex.prompt)}</p>`;
  if (!st.reveal) {
    body += `<p class="small muted">Say the whole thing before you look. Getting stuck and then seeing it is what makes it stick.</p>`;
    if (rec) body += `<div class="recrow">${recButton(st)}</div>`;
    return { body, foot: `<button class="primary" data-act="say-reveal">Show me</button>` };
  }
  body += `<div class="phrase"><p class="el big" lang="${course.lang}">${esc(ex.answer)}</p>${playBtn(ex.answer)}</div>
    ${it?.tr ? `<p class="tr">${esc(it.tr)}</p>` : ''}
    ${st.mine ? `<button class="secondary" data-act="play-mine">${icon('play')} Play yours</button>` : ''}
    ${it?.alt?.length ? `<p class="small">Also fine: ${it.alt.map(a => `<span lang="${course.lang}">${esc(a)}</span>`).join(' · ')}</p>` : ''}
    ${it?.lit ? `<p class="small"><span class="muted">Word for word:</span> ${esc(it.lit)}</p>` : ''}
    ${it?.note ? `<p class="note">${esc(it.note)}</p>` : ''}`;
  if (st.done) return { body, foot: `<button class="primary" data-act="next">Continue</button>` };
  return { body, foot: `<p class="small center muted">How close were you?</p><div class="row rate3">
    <button class="secondary" data-act="say-rate" data-g="1">Not yet</button>
    <button class="secondary" data-act="say-rate" data-g="2">Nearly</button>
    <button class="primary" data-act="say-rate" data-g="3">Got it</button></div>` };
}
const recButton = st => st.recording === 'starting' ? `<button class="rec" disabled>Starting microphone…</button>`
  : st.recording ? `<button class="rec on" data-act="rec-stop">${icon('stop')} Stop</button>`
  : `<button class="rec" data-act="rec-start">${icon('mic')} ${st.mine ? 'Record again' : 'Record yourself (optional)'}</button>`;

function feedback(ex, st) {
  const p = P();
  const it = ex.item ? course.byId[ex.item] : null;
  let title = st.ok ? (st.partial ? 'Accepted' : 'Correct') : 'Not quite';
  let lines = [];
  if (ex.type === 'drill') {
    const chosen = ex.options[st.chosen], right = ex.options[st.correctIdx];
    if (!st.ok) lines.push(`<p><b lang="${course.lang}">${esc(chosen.t)}</b>: ${esc(chosen.why)}</p>`);
    lines.push(`<p><b lang="${course.lang}">${esc(right.t)}</b>: ${esc(right.why)}</p>`);
    lines.push(`<button class="link" data-act="lesson-modal" data-id="${ex.tags[0]}">Read: ${esc(course.grammarById[ex.tags[0]]?.title)}</button>`);
  } else if (it) {
    if (!st.ok || st.partial) {
      if (ex.type === 'meaning' || ex.type === 'listen') {
        const wrongItem = course.items.find(i => i.en === ex.options[st.chosen]);
        lines.push(`<p><b lang="${course.lang}">${esc(it.t)}</b> means “${esc(it.en)}”.</p>`);
        if (wrongItem && !st.ok) lines.push(`<p class="small">“${esc(wrongItem.en)}” would be <b lang="${course.lang}">${esc(wrongItem.t)}</b>.</p>`);
      } else if (ex.type === 'read') {
        lines.push(`<p><b lang="${course.lang}">${esc(it.t)}</b> is pronounced <b>${esc(it.tr)}</b>.</p>`);
        lines.push(`<button class="link" data-act="lesson-modal" data-id="${course.soundsLesson}">Review the sounds table</button>`);
      } else {
        lines.push(`<p class="el" lang="${course.lang}">${esc(it.t)}</p>`);
        if (ex.type === 'dictation') lines.push(`<p class="small">${esc(it.en)}</p>`);
        if (st.detail) lines.push(`<p class="small">${esc(st.detail)}</p>`);
      }
      if (it.lit) lines.push(`<p class="small"><span class="muted">Word for word:</span> ${esc(it.lit)}</p>`);
      if (it.note && !st.ok) lines.push(`<p class="small">${esc(it.note)}</p>`);
      const tag = (it.tags || [])[0];
      if (!st.ok && tag && course.grammarById[tag]) lines.push(`<button class="link" data-act="lesson-modal" data-id="${tag}">Read: ${esc(course.grammarById[tag].title)}</button>`);
    } else {
      lines.push(`<p><b lang="${course.lang}">${esc(it.t)}</b> · ${esc(it.kind === 'read' ? it.tr + ' · ' + it.en : it.en)}</p>`);
    }
    if (S.mode === 'audio') lines.unshift(`<div class="row">${playBtn(it.t)}</div>`);
  }
  const override = ex.type === 'type' && !st.ok ? `<button class="link" data-act="override">I was right</button>` : '';
  return `<div class="fb ${st.ok ? 'ok' : 'no'}" role="status"><h3>${title}</h3>${lines.join('')}${override}</div>
    <button class="primary" data-act="next" data-focus>Continue</button>`;
}

function stepShadow(step) {
  const it = course.byId[step.item], st = S.state;
  const rec = audio.canRecord();
  return { body: `<div class="ex"><p class="eyebrow">Say it aloud</p>
    <p class="prompt">Listen, then say it out loud${rec ? ' and compare yourself' : ''}. Copy the rhythm and the stressed syllable.</p>
    <div class="phrase" data-autoplay="${esc(it.t)}"><p class="el big" lang="${course.lang}">${esc(it.t)}</p>${playBtn(it.t)}</div>
    <p class="en">${esc(it.en)}</p>
    ${rec ? `<div class="recrow">
      ${st.recording === 'starting' ? `<button class="rec" disabled>Starting microphone…</button>`
        : st.recording ? `<button class="rec on" data-act="rec-stop">${icon('stop')} Stop</button>`
        : `<button class="rec" data-act="rec-start">${icon('mic')} ${st.mine ? 'Record again' : 'Record yourself'}</button>`}
      ${st.mine ? `<button class="secondary" data-act="play-mine">${icon('play')} Play yours</button>` : ''}
    </div><p class="small muted center">The microphone is on only while you record. Nothing leaves your phone.</p>` : ''}
  </div>`, foot: `<button class="primary" data-act="next">Done</button>` };
}

function stepDialogue(step) {
  const d = course.dialogues.find(x => x.id === step.dialogue);
  const st = S.state;
  st.shown ??= 1;
  const qi = st.q ?? -1;
  if (qi < 0) {
    const audioOn = S.mode === 'audio';
    const lines = d.lines.slice(0, st.shown), last = st.shown - 1;
    const told = k => !d.lines[k].me || k < last || st.told === k;
    // Second time round, in audio mode, the other person's lines are heard rather than read.
    const hide = k => step.review && audioOn && !d.lines[k].me && !st.txt?.[k];
    const waiting = !told(last);
    return { body: `<div class="ex dialogue"><p class="eyebrow">Conversation</p><h2>${esc(d.title)}</h2>
      ${st.shown === 1 ? `<p class="small muted">You play ${esc(P().name)}. When it's your turn, say your line before you look.${step.review ? ' This time, listen rather than read.' : ''}</p>` : ''}
      <ol class="chat" ${audioOn && st.shown === 1 && !d.lines[0].me ? `data-autoplay="${esc(d.lines[0].t)}"` : ''}>${lines.map((l, k) => `<li class="${l.me ? 'me' : ''}">
        <span class="who" lang="${course.lang}">${esc(l.who)}</span>
        ${!told(k) ? `<p class="turn">Your turn. Say: “${esc(l.en)}”</p>`
          : hide(k) ? `<p>${playBtn(l.t)}<button class="link small" data-act="line-txt" data-k="${k}">Show the words</button></p>`
          : `<p lang="${course.lang}">${esc(l.t)} ${audioOn ? playBtn(l.t) : ''}</p>
        ${st.en?.[k] || l.me ? `<p class="small muted">${esc(l.en)}</p>` : `<button class="link small" data-act="line-en" data-k="${k}">Translate</button>`}`}
      </li>`).join('')}</ol></div>`,
      foot: waiting ? `<button class="primary" data-act="line-tell" data-k="${last}">Show my line</button>`
        : st.shown < d.lines.length
        ? `<button class="primary" data-act="line-next" ${audioOn && !d.lines[st.shown].me ? `data-text="${esc(d.lines[st.shown].t)}"` : ''}>Next line</button>`
        : `<button class="primary" data-act="dl-questions">Questions</button>` };
  }
  const q = d.questions[qi];
  return { body: `<div class="ex"><p class="eyebrow">About the conversation · ${qi + 1}/${d.questions.length}</p><p class="prompt">${esc(q.q)}</p>
    <div class="opts">${q.options.map((o, k) => {
      let cls = st.done ? (k === q.answer ? 'right' : k === st.chosen ? 'wrong' : 'dim') : '';
      return `<button class="opt ${cls}" data-act="dl-choose" data-k="${k}" ${st.done ? 'disabled' : ''}>${esc(o)}</button>`; }).join('')}</div></div>`,
    foot: st.done ? `<div class="fb ${st.chosen === q.answer ? 'ok' : 'no'}"><h3>${st.chosen === q.answer ? 'Correct' : 'Not quite'}</h3><p>${esc(q.why)}</p></div>
      <button class="primary" data-act="dl-next">Continue</button>` : '' };
}

function stepMission(step) {
  const u = course.units.find(x => x.id === step.unit);
  return { body: `<div class="ex mission-step"><p class="eyebrow">Family mission</p><h2>Try it for real</h2>
    <p class="lead">${esc(u.mission)}</p>
    <p class="small muted">A two-minute real exchange teaches more than a week of exercises. The app will ask how it went.</p></div>`,
    foot: `<button class="primary" data-act="mission-plan" data-unit="${u.id}">I'll try it</button>` };
}

function viewSummary() {
  if (S.check) return viewCheckResult();
  const mins = Math.max(1, Math.round((Date.now() - S.started) / 60000));
  const missed = Object.entries(S.missed).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return `<section class="sbody"><div class="ex summary">${heroArt()}
    <h2>${S.n && S.right / S.n < 0.6 ? 'A tough one, and useful' : esc(course.praise)}</h2>
    ${S.n && S.right / S.n < 0.6 ? '<p class="lead">What you missed comes back soon. Struggling to remember is what builds memory.</p>' : ''}
    <div class="stats inline"><div><b>${mins}</b><span>min</span></div><div><b>${S.n}</b><span>answers</span></div><div><b>${S.n ? Math.round(S.right / S.n * 100) : 100}%</b><span>right first time</span></div></div>
    <p class="center small">${(n => `You can now use <b>${n}</b> ${n === 1 ? 'word' : 'words'} without help${n > S.words ? `, <b class="up">${n - S.words} more</b> than before this session` : ''}.`)(usableWords(course, P()))}</p>
    ${S.nailed.length ? `<h3>You produced these yourself</h3><ul class="nailed">${S.nailed.slice(-4).map(id => course.byId[id]).map(i => `<li>${playBtn(i.t)}<div><p class="el" lang="${course.lang}">${esc(i.t)}</p><p class="small muted">${esc(i.en)}</p></div></li>`).join('')}</ul>` : ''}
    ${missed.length ? `<h3>Worth another look</h3><div class="chips">${missed.map(([t]) => course.grammarById[t] ? `<button class="chip warn" data-act="lesson-modal" data-id="${t}">${esc(course.grammarById[t].title)}</button>` : '').join('')}</div>` : ''}
  </div>${backupPrompt()}</section><footer class="sfoot"><button class="primary" data-act="finish">Done</button></footer>`;
}

// Weekly, at the end of a session: the backup file is already prepared, so one tap opens the share sheet.
function backupPrompt() {
  if (!store.backupDue()) return '';
  const last = store.lastBackup();
  return `<div class="card backup-due weekly"><b>Weekly backup</b>
    <p class="small">${last ? `Last one ${esc(fmtDay(last))}.` : 'No backup yet on this phone.'} Tap below, then <b>Save to Files</b> and <b>Save</b>. The iPhone remembers the folder.</p>
    <button class="primary" data-act="backup-save">Back up now</button></div>`;
}

const PASS = 0.8;
function viewCheckResult() {
  const p = P(), u = course.units.find(x => x.id === S.check);
  const score = S.n ? S.right / S.n : 0, pct = Math.round(score * 100);
  if (!S.checkSaved) {
    S.checkSaved = true;
    const c = (p.checks[u.id] ||= { best: 0, history: [] });
    c.best = Math.max(c.best, score); c.history.push({ at: Date.now(), score }); c.history = c.history.slice(-10);
    store.save(); diag.log('check', `${u.id} ${pct}%`);
  }
  const missed = Object.entries(S.missed).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return `<section class="sbody"><div class="ex summary">
    <p class="eyebrow">Unit check · ${esc(u.title)}</p>
    <h2>${S.right} of ${S.n} · ${pct}%</h2>
    <p class="lead">${score >= PASS ? 'Passed. You can produce this unit without help.' : 'Not yet. That\'s useful to know: keep doing daily sessions and try again in a few days.'}</p>
    ${missed.length ? `<h3>${score >= PASS ? 'Still worth a look' : 'Focus on'}</h3><div class="chips">${missed.map(([t]) => course.grammarById[t] ? `<button class="chip warn" data-act="lesson-modal" data-id="${t}">${esc(course.grammarById[t].title)}</button>` : '').join('')}</div>` : ''}
  </div>${backupPrompt()}</section><footer class="sfoot"><button class="primary" data-act="finish">Done</button></footer>`;
}

// ---------- family check ----------
const FC_QS = ['I understood what they said', 'They understood me', 'I kept going without switching to English'];
const fcAvg = c => c.r.reduce((a, b) => a + b, 0) / c.r.length;
function familyDue(p) {
  const days = p.log?.length || 0, last = p.familyChecks.at(-1)?.at || 0;
  return days >= 7 && Date.now() - last > 30 * 86400000;
}
function viewFamily() {
  const p = P(), f = ui.fc || {};
  return `<main class="screen"><header class="top row"><button class="icon" data-act="fc-close" aria-label="Back">${icon('back')}</button><h1>Family check</h1></header>
  <section class="card">
    <p>Talk for five minutes with someone in the family, only in ${esc(course.langName)}, about anything from your current unit. Then ask them to score you honestly. Hand them the phone if that's easier.</p>
  </section>
  <form class="card" data-form="fc">
    <label for="fc-who">Who did you talk to? (optional)</label>
    <input id="fc-who" maxlength="60" autocomplete="off" value="${esc(f.who || '')}">
    ${FC_QS.map((q, k) => `<fieldset class="rate"><legend>${esc(q)}</legend><div class="seg">${[1, 2, 3, 4, 5].map(n =>
      `<button type="button" data-act="fc-rate" data-q="${k}" data-n="${n}" class="${f.r?.[k] === n ? 'on' : ''}" aria-label="${n} of 5">${n}</button>`).join('')}</div>
      <p class="small muted rate-ends"><span>Hardly</span><span>Easily</span></p></fieldset>`).join('')}
    <label for="fc-note">What was hard? (optional)</label>
    <input id="fc-note" maxlength="200" autocomplete="off" value="${esc(f.note || '')}">
    <button class="primary wide" type="submit" ${f.r && f.r.filter(Boolean).length === 3 ? '' : 'disabled'}>Save</button>
  </form></main>`;
}
function familyCard(p) {
  const list = p.familyChecks.filter(c => c.course === course.id);
  return `<section class="card family">
    <h2>Family check</h2>
    <p class="small">Once a month: five minutes of real conversation, scored by the family. This is the number that matters.</p>
    ${list.length ? `<ul class="fc-list">${list.slice(-6).reverse().map(c => `<li><span>${esc(fmtDay(c.at))}${c.who ? ` · ${esc(c.who)}` : ''}</span>
      <span class="fc-bar"><i style="width:${fcAvg(c) / 5 * 100}%"></i></span><b>${fcAvg(c).toFixed(1)}</b></li>`).join('')}</ul>
      <p class="small muted">Out of 5: understanding them, being understood, and keeping going.</p>` : ''}
    <button class="secondary" data-act="fc-open">Do a family check</button>
  </section>`;
}

const fmtDay = t => t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

// iOS only opens the share sheet straight from a tap, so files are prepared in advance:
// by the time you tap "Save backup", the file is ready and the sheet opens at once.
const prep = { backup: null, voice: null, key: '', building: '' };
const dataKey = () => `${store.revision()}|${clips.revision()}|${course?.id}`;
function prepareFiles() {
  const k = dataKey();
  if (prep.key === k || prep.building === k) return;
  prep.building = k;
  Promise.all([backup.makeFile(), course ? clips.exportPack(course.id) : null]).then(([b, v]) => {
    if (dataKey() !== k) return;          // data changed while building: never keep a stale file
    prep.backup = b; prep.voice = v; prep.key = k;
  }).catch(err => diag.log('error', 'backup prepare: ' + err.message)).finally(() => { if (prep.building === k) prep.building = ''; });
}
async function saveBackupNow() {
  if (prep.key !== dataKey() || !prep.backup) {
    // Not ready (or out of date): build it now, then ask for one more tap so iOS allows the share sheet.
    const k = dataKey();
    const file = await backup.makeFile();
    if (dataKey() === k) { prep.backup = file; prep.key = k; }
    ui.modal = { kind: 'ready', title: 'Your backup is ready', text: 'Tap Save, then choose Save to Files (iCloud Drive is a good place).' };
    renderKeep(); return;
  }
  const ok = await backup.save(prep.backup);
  if (ok) {
    store.markBackup(); diag.log('backup', 'saved');
    ui.modal = { kind: 'info', title: 'Backup saved', text: 'Next reminder in a week. To restore on a new phone: open the app and tap Restore from a backup file.' };
    renderKeep();
  }
}

// ---------- native voice ----------
function accentWrong() { return course.accentWarning && audio.voiceKnown() && !audio.voiceMatches(); }
function accentNote(text) {
  return accentWrong() && !audio.hasRecording(text) && S?.mode !== 'silent'
    ? `<p class="small warnbox">${esc(course.accentWarning)}</p>` : '';
}
function accentBanner() {
  if (!accentWrong() || audio.localCount() >= studioTexts().length * 0.8) return '';
  return `<section class="card warnbox"><b>The phone's voice isn't ${esc(course.accentName || 'the right accent')}</b>
    <p class="small">${esc(course.accentWarning)}</p><button class="link" data-act="studio">Record a native speaker</button></section>`;
}
// Every sentence the app can play, unit by unit, so the units being learned get recorded first.
function studioTexts() {
  const seen = new Set(), out = [];
  const add = (t, en, unit) => { const k = t.trim(); if (!seen.has(k)) { seen.add(k); out.push({ t: k, en, unit }); } };
  for (const u of course.units) {
    for (const i of course.items.filter(i => i.unit === u.id)) add(i.t, i.kind === 'read' ? i.en + ' (' + i.tr + ')' : i.en, u.title);
    for (const d of course.dialogues.filter(d => d.unit === u.id)) for (const l of d.lines) add(l.t, l.en, u.title + ' · conversation');
    for (const m of course.mix.filter(m => m.unit === u.id)) add(m.t, m.en, u.title + ' · extra sentence');
  }
  return out;
}
const studioDone = () => studioTexts().filter(x => audio.hasRecording(x.t)).length;

function viewStudio() {
  const list = studioTexts();
  const st = ui.studio ||= { i: Math.max(0, list.findIndex(x => !audio.hasRecording(x.t))) };
  if (st.i >= list.length) st.i = list.length - 1;
  const x = list[st.i];
  const saved = audio.hasRecording(x.t);
  const canRec = audio.canRecord();
  return `<main class="screen studio"><header class="top row"><button class="icon" data-act="studio-close" aria-label="Back">${icon('back')}</button><h1>Record phrases</h1></header>
    ${bar(studioDone() / list.length)}<p class="small muted">${studioDone()} of ${list.length} recorded · phrase ${st.i + 1}</p>
    <section class="card">
      <p class="eyebrow">${esc(x.unit)}</p>
      <p class="el big" lang="${course.lang}">${esc(x.t)}</p>
      <p class="muted">${esc(x.en)}</p>
      ${!canRec ? `<p class="warnbox small">Recording works in the app added to your home screen, not inside Claude.</p>` :
        st.recording === 'starting' ? `<button class="rec wide" disabled>Starting microphone…</button>` :
        st.recording ? `<button class="rec on wide" data-act="studio-stop">${icon('stop')} Stop</button>` :
        st.take ? `<div class="row"><button class="secondary" data-act="studio-play-take">${icon('play')} Listen</button><button class="secondary" data-act="studio-rec">Redo</button></div>
                   <button class="primary wide" data-act="studio-keep">Keep and next</button>` :
        `<button class="rec wide" data-act="studio-rec">${icon('mic')} ${saved ? 'Record again' : 'Record'}</button>
         ${saved ? `<div class="row"><button class="secondary" data-act="play" data-text="${esc(x.t)}">${icon('play')} Play saved</button><button class="secondary" data-act="studio-del">Delete</button></div>` : ''}`}
      <p class="small muted">Speak naturally, at normal speed. Leave a short pause before and after.</p>
    </section>
    <div class="row"><button class="secondary" data-act="studio-prev" ${st.i ? '' : 'disabled'}>Previous</button>
      <button class="secondary" data-act="studio-next" ${st.i < list.length - 1 ? '' : 'disabled'}>${saved ? 'Next' : 'Skip'}</button></div>
    <button class="link center" data-act="studio-next-missing">Jump to the next unrecorded phrase</button></main>`;
}

function micError(err) {
  diag.log('mic', `${err?.name || 'Error'}: ${err?.message || err}`);
  const denied = /NotAllowed|Permission/i.test(err?.name + ' ' + err?.message);
  ui.modal = { kind: 'info', title: denied ? 'Microphone not allowed' : 'Recording didn\'t work',
    text: denied ? 'Allow the microphone for this app: iPhone Settings → Apps → Safari → Microphone, or remove and re-add the app to be asked again.'
      : (err?.message || 'Something went wrong.') + ' Nothing is stuck: just try again.' };
  renderKeep();
}
// Last line of defence: an unexpected error leaves the app usable, never frozen.
function recover(err) {
  console.error(err);
  diag.log('error', (err?.message || err) + ' ' + (err?.stack || '').split('\n')[1]?.trim());
  if (ui.studio) { ui.studio.rec = null; ui.studio.recording = false; }
  if (S?.state) S.state.recording = false;
  ui.modal = { kind: 'info', title: 'Something went wrong', text: (err?.message || 'Unexpected error') + '. You can carry on.' };
  try { renderKeep(); } catch {}
}

async function reloadClips() { audio.setLocalClips(await clips.urls(course.id)); }

// ---------- modal ----------
function modal(m) {
  let inner = '';
  if (m.kind === 'lesson') {
    const g = course.grammarById[m.id];
    inner = `<h2>${esc(g.title)}</h2>${lessonBody(g, P())}<button class="primary" data-act="close-modal">Close</button>`;
  } else if (m.kind === 'confirm') {
    inner = `<h2>${esc(m.title)}</h2><p>${esc(m.text)}</p><div class="row"><button class="secondary" data-act="close-modal">Cancel</button><button class="primary ${m.danger ? 'danger' : ''}" data-act="confirm-yes">${esc(m.yes)}</button></div>`;
  } else if (m.kind === 'import') {
    inner = `<h2>Restore a backup</h2><p class="small">Paste the backup text you copied earlier.</p><textarea id="imp" rows="6"></textarea>
      <p class="warn small" id="imperr"></p><div class="row"><button class="secondary" data-act="close-modal">Cancel</button><button class="primary" data-act="import-go">Restore</button></div>`;
  } else if (m.kind === 'info') {
    inner = `<h2>${esc(m.title)}</h2><p>${esc(m.text)}</p>${m.copy ? `<textarea id="copytext" readonly rows="8">${esc(m.copy)}</textarea>
      <button class="secondary" data-act="copy-text">Copy</button>` : ''}<button class="primary" data-act="close-modal">OK</button>`;
  } else if (m.kind === 'flag') {
    const x = textByKey(m.k), f = P().flags[m.k] || {};
    inner = `<h2>Correct this phrase</h2><p class="muted">${esc(x.en)}</p><label for="fix">How would you say it?</label><textarea id="fix" rows="2" lang="${course.lang}" maxlength="200" autocapitalize="off" spellcheck="false">${esc(x.t)}</textarea>
      <label for="fixnote">Why, in a few words (optional)</label><input id="fixnote" maxlength="120" value="${esc(f.note || '')}" autocomplete="off">
      <p class="small muted">The app uses your wording from now on, on this phone. Leave it unchanged to mark it as odd.</p>
      <div class="row"><button class="secondary" data-act="${P().flags[m.k] ? 'flag-undo' : 'close-modal'}">${P().flags[m.k] ? 'Undo correction' : 'Cancel'}</button><button class="primary" data-act="flag-save">Save</button></div>`;
  } else if (m.kind === 'news') {
    inner = `<h2>What's new</h2><ul class="news">${m.list.flatMap(e => e.items).map(i => `<li><b>${esc(i.h)}</b><p class="small">${esc(i.t)}</p></li>`).join('')}</ul>
      <button class="primary" data-act="close-modal">Got it</button>`;
  } else if (m.kind === 'ready') {
    inner = `<h2>${esc(m.title)}</h2><p>${esc(m.text)}</p><div class="row"><button class="secondary" data-act="close-modal">Cancel</button><button class="primary" data-act="backup-save">Save</button></div>`;
  } else if (m.kind === 'restore') {
    inner = `<h2>Restore this backup?</h2><p class="small">Saved ${esc(fmtDay(Date.parse(m.b.exported)) || 'at an unknown date')}. ${m.b.voices.length} recording${m.b.voices.length === 1 ? '' : 's'}.</p>
      <ul class="small">${m.desc.map(x => `<li><b>${esc(x.name)}</b> (${esc(COURSES[x.course]?.label || x.course)}), last practised ${esc(x.last)}${x.replaces ? `: <b>replaces</b> the copy on this phone (last practised ${esc(x.hereLast || 'never')})` : ': new on this phone'}</li>`).join('')}</ul>
      <div class="row"><button class="secondary" data-act="close-modal">Cancel</button><button class="primary" data-act="restore-go">Restore</button></div>`;
  }
  return `<div class="modal-bg" data-act="close-modal-bg"><div class="modal" role="dialog" aria-modal="true">${inner}</div></div>`;
}

// ---------- answer handling ----------
function grade(ex, g) {
  const p = P();
  if (course.byId[ex.item]?.kind === 'mix') p.seen[ex.item] ||= Date.now();
  recordAnswer(p, ex, g);
  S.n++;
  if (g >= 2 && !S.retried.has(ex.id)) S.right++;
  if (g === 3 && !S.retried.has(ex.id) && ['say', 'type', 'dictation', 'build'].includes(ex.type) && course.byId[ex.item] && !S.nailed.includes(ex.item)) S.nailed.push(ex.item);
  if (g === 1) {
    for (const t of ex.tags || []) S.missed[t] = (S.missed[t] || 0) + 1;
    // Re-ask once, a few steps later, in a fresh form.
    if (!S.retried.has(ex.id) && !S.check) {
      S.retried.add(ex.id);
      const at = Math.min(S.steps.length, S.i + 4);
      const retry = ex.type === 'drill' ? { ...ex, options: [...ex.options].reverse() }
        : ex.type === 'build' ? { ...ex, tiles: [...ex.tiles].reverse() } : { ...ex, options: ex.options && [...ex.options].reverse() };
      S.steps.splice(at, 0, { kind: 'exercise', ex: retry });
    }
  }
  store.save();
}

// Each step keeps its state, so going back shows it exactly as you left it
// (answered questions stay answered and are never marked twice).
function goTo(i) {
  audio.stop();
  if (S.rec) { S.rec.stop().catch(() => {}); S.rec = null; S.state.recording = false; }
  S.hist[S.i] = S.state;
  S.i = i; S.state = S.hist[i] || {};
}
const toEnd = () => window.scrollTo(0, document.body.scrollHeight);
function next() {
  goTo(S.i + 1);
  if (S.i >= S.steps.length && !S.logged) {
    S.logged = true;
    store.logSession(P(), Date.now() - S.started, S.n, S.right, usableWords(course, P()));
    if (S.placement) finishPlacement();
  }
  render();
}

function finishPlacement() {
  const p = P();
  if (S.n >= 8 && S.right >= 7) {
    skipReading(course, p);
    store.save();
    ui.modal = { kind: 'info', title: 'You can read Greek', text: `Reading check passed. Starting at Unit 1: ${course.units[1].title}.` };
  } else {
    ui.modal = { kind: 'info', title: "Let's refresh the sounds", text: 'A few letters need a refresher. Your first sessions will start with the reading unit. It goes quickly.' };
  }
}

function placementSteps() {
  const r = rng(Date.now());
  const items = course.items.filter(i => i.unit === course.placement).sort(() => r() - 0.5).slice(0, 8);
  const pool = course.items.filter(i => i.unit === course.placement);
  return items.map(it => {
    const others = pool.filter(x => x.id !== it.id).sort(() => r() - 0.5).slice(0, 3).map(x => x.tr);
    return { kind: 'exercise', ex: { id: `${it.id}:read`, item: it.id, skill: 'read', type: 'read', tags: it.tags, prompt: it.t, answer: it.tr,
      options: [it.tr, ...others].sort(() => r() - 0.5) } };
  });
}

// ---------- events (one delegated listener; no per-render listeners, so no duplicates) ----------
let busy = false;
$app.addEventListener('click', async e => {
  const t = e.target.closest('[data-act]');
  if (!t || busy) return;
  const act = t.dataset.act;
  if (act === 'close-modal-bg' && e.target !== t) return;
  busy = true;
  const guard = setTimeout(() => { busy = false; }, 6000);   // a stuck await can never lock the screen
  try { await handle(act, t); }
  catch (err) { recover(err); }
  finally { clearTimeout(guard); busy = false; }
});

// Tapping an accent key must not close the keyboard.
$app.addEventListener('mousedown', e => { if (e.target.closest?.('[data-act=ins]')) e.preventDefault(); });

$app.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (f.dataset.form === 'newprofile') {
    const fd = new FormData(f);
    const name = String(fd.get('name') || '').trim();
    if (!name) return;
    const p = store.addProfile(name, fd.get('course'));
    for (const k of ['nameT', 'child', 'childT']) { const v = String(fd.get(k) || '').trim(); if (v) p.settings[k] = v; }
    p.settings.gender = fd.get('gender') || 'f';
    store.save();
    await loadCourse(P().course);
    ui.screen = 'home'; ui.tab = 'home'; render();
  } else if (f.dataset.form === 'fc') {
    keepFc();
    const fc = ui.fc;
    if (fc.r.filter(Boolean).length === 3) {
      P().familyChecks.push({ at: Date.now(), course: course.id, who: fc.who.trim(), r: fc.r, note: fc.note.trim() });
      store.save(); diag.log('family', 'check saved');
      ui.fc = null; ui.screen = 'home'; ui.tab = 'course';
      ui.modal = { kind: 'info', title: 'Saved', text: 'Do another in about a month. If something was hard, note it under Phrases → I wanted to say, and turn it into a phrase.' };
      render();
    }
  } else if (f.dataset.form === 'phrase') {
    savePhrase();
  } else if (f.dataset.form === 'gap') {
    const v = document.getElementById('gapin').value.trim();
    if (v) { P().gaps.push({ id: 'g' + Date.now().toString(36), course: course.id, text: v, at: Date.now() }); store.save(); if (ui.screen === 'duo') ui.duo.noted = true; render(); }
  } else if (f.dataset.form === 'typed') {
    handle('check-typed');
  }
});

$app.addEventListener('input', e => {
  if (e.target.dataset.input === 'libq') {
    ui.libQuery = e.target.value;
    const pos = e.target.selectionStart;
    const html = viewLibrary(P());
    $app.querySelector('main.screen').innerHTML = html;
    const inp = document.getElementById('libq'); inp.focus(); inp.setSelectionRange(pos, pos);
  }
});

$app.addEventListener('change', e => {
  const k = e.target.dataset.set;
  if (k) { P().settings[k] = e.target.checked; store.save(); }
  if (e.target.dataset.file === 'backup' && e.target.files?.[0]) {
    e.target.files[0].text().then(text => {
      const b = backup.parse(text);
      ui.modal = { kind: 'restore', b, desc: backup.describe(b) }; renderKeep();
    }).catch(err => { ui.modal = { kind: 'info', title: 'Could not read that file', text: err.message }; renderKeep(); });
    e.target.value = '';
    return;
  }
  if (e.target.dataset.file === 'voicepack' && e.target.files?.[0]) {
    e.target.files[0].text().then(clips.importPack).then(async r => {
      if (r.course !== course.id) { ui.modal = { kind: 'info', title: 'Different course', text: `These recordings are for the ${COURSES[r.course]?.label || r.course} course. Switch to a learner on that course and add them again.` }; render(); return; }
      await reloadClips();
      ui.modal = { kind: 'info', title: 'Recordings added', text: `${r.n} recordings received. ${studioDone()} of the ${studioTexts().length} phrases on this phone now play a recorded voice.` }; render();
    }).catch(err => { ui.modal = { kind: 'info', title: 'Could not add recordings', text: err.message }; render(); });
    e.target.value = '';
    return;
  }
  const ps = e.target.dataset.pset;
  if (ps) { const v = e.target.value.trim(); if (v) P().settings[ps] = v; else delete P().settings[ps]; store.save(); refreshCourse(); }
});

async function handle(act, t = {}) {
  const p = P();
  const d = t.dataset || {};
  const ex = S?.steps[S.i]?.ex;
  if (ui.cheat?.playing) { playRun++; audio.stop(); ui.cheat.playing = false; if (act === 'cheat-play') { renderKeep(); return; } }
  switch (act) {
    case 'unit-open': ui.unitOpen = (ui.unitOpen === undefined ? currentUnit(course, p).id : ui.unitOpen) === d.u ? null : d.u; renderKeep(); break;
    case 'unit-look': ui.unit = d.u; ui.screen = 'unit'; render(); break;
    case 'unit-close': ui.screen = 'home'; ui.tab = 'course'; ui.unitOpen = ui.unit; render(); break;
    case 'unit-focus': {
      const u = course.units.find(x => x.id === d.u);
      p.settings.focus = u.id; store.save(); ui.unitOpen = undefined;
      ui.modal = { kind: 'info', title: `Next: ${u.title}`, text: 'Your sessions teach this unit first, then return to the one you left. It builds on earlier units, so expect some words you have not met.' };
      renderKeep(); break;
    }
    case 'unit-ok': if (p.checkedBy[d.u]) delete p.checkedBy[d.u]; else p.checkedBy[d.u] = Date.now(); store.save(); renderKeep(); break;
    case 'flag': ui.modal = { kind: 'flag', k: d.k }; renderKeep(); break;
    case 'flag-save': {
      const k = ui.modal.k, x = textByKey(k), v = document.getElementById('fix').value.trim(), old = p.flags[k];
      const was = old?.was || x.t;
      p.flags[k] = { was, en: x.en, note: document.getElementById('fixnote').value.trim(), at: Date.now(), ...(v && v !== was ? { fix: v } : {}) };
      store.save(); refreshCourse(); ui.modal = null; renderKeep(); break;
    }
    case 'flag-undo': delete p.flags[ui.modal.k]; store.save(); refreshCourse(); ui.modal = null; renderKeep(); break;
    case 'flags-copy': ui.modal = { kind: 'info', title: 'Corrections', text: 'Copy this and paste it to Claude, so the course is fixed on every phone.',
      copy: noNames(p, Object.entries(p.flags).map(([k, f]) => `${course.id} ${k}: ${f.was} → ${f.fix || '(sounds odd)'}${f.note ? ` (${f.note})` : ''}`).join('\n')) }; renderKeep(); break;
    case 'duo': ui.duo = {}; ui.screen = 'duo'; render(); break;
    case 'duo-start': ui.duo = { d: d.id, i: 0, ok: 0, n: 0, missed: [], started: Date.now() }; render(); break;
    case 'duo-rate': {
      const x = ui.duo, l = course.dialogues.find(y => y.id === x.d).lines[x.i], ok = d.ok === '1';
      x.n++; if (ok) x.ok++; else x.missed.push(l);
      const it = course.items.find(i => i.t === l.t && p.seen[i.id]);
      if (it) recordAnswer(p, { id: `${it.id}:prod`, item: it.id, tags: it.tags }, ok ? 3 : 1);
      store.save();
    } // falls through
    case 'duo-next': {
      const x = ui.duo, dl = course.dialogues.find(y => y.id === x.d);
      x.i++;
      if (x.i >= dl.lines.length + (course.units.find(u => u.id === dl.unit).talk || []).length) finishDuo();
      render(); break;
    }
    case 'duo-quit': ui.duo = {}; render(); break;
    case 'duo-close': if (ui.duo.d) ui.duo = {}; else { ui.screen = 'home'; ui.duo = null; } render(); break;
    case 'cheat': openCheat(p); ui.screen = 'cheat'; render(); window.scrollTo(0, 0); break;
    case 'cheat-close': ui.screen = 'home'; render(); break;
    case 'cheat-range': ui.cheat.range = d.r; ui.cheat.open = {}; renderKeep(); break;
    case 'cheat-hide': ui.cheat.hide = d.h; ui.cheat.open = {}; renderKeep(); break;
    case 'cheat-open': ui.cheat.open[d.id] = !ui.cheat.open[d.id]; renderKeep(); break;
    case 'cheat-play': ui.cheat.playing = true; renderKeep(); playAll(cheatData(p).items.map(i => i.t), p.settings.rate); break;
    case 'cheat-rehearse': {
      const list = cheatData(p).items.filter(i => i.kind !== 'read').sort(() => Math.random() - 0.5).slice(0, 20);
      startSession({ steps: rehearseSteps(list) }); break;
    }
    case 'tab': ui.tab = d.tab; ui.screen = 'home'; render(); window.scrollTo(0, 0);
      if (d.tab === 'me') audio.voiceStatus().then(v => { const el = document.getElementById('voice'); if (el) el.textContent = v.label; });
      break;
    case 'len': ui.len = +d.len; render(); break;
    case 'mode': ui.mode = d.mode; render(); break;
    case 'start': startSession(); break;
    case 'placement': startSession({ steps: placementSteps(), placement: true }); break;
    case 'practise-tag': {
      const r = rng();
      const drills = drillPool(course, new Set([d.tag]), new Set(course.units.map(u => u.id)), r).slice(0, 8);
      const items = course.items.filter(i => (i.tags || []).includes(d.tag) && p.seen[i.id]).slice(0, 4);
      const steps = [...drills.map(x => ({ kind: 'exercise', ex: { id: `drill:${x.id}`, type: 'drill', drill: x.id, tags: [x.tag], prompt: x.prompt, hint: x.hint, options: [...x.options].sort(() => r() - 0.5) } })),
        ...buildSession(course, p, { minutes: 5, mode: ui.mode || 'audio' }).filter(s => s.kind === 'exercise' && items.some(i => i.id === s.ex.item))];
      startSession({ steps: steps.length ? steps : undefined });
      break;
    }
    case 'play': audio.play(d.text, { rate: p.settings.rate }); break;
    case 'play-slow': audio.play(d.text, { rate: 0.7 }); break;
    case 'reveal': S.state.reveal = true; render(); break;
    case 'say-reveal':
      if (S.rec) { const st = S.state, r = S.rec; S.rec = null; st.recording = false; r.stop().then(x => { st.mine = x.url; if (S?.state === st) renderKeep(); }).catch(() => {}); }
      S.state.reveal = true; render();
      if (S.mode === 'audio') audio.play(ex.answer, { rate: p.settings.rate });
      break;
    case 'say-rate':
      if (S.state.done) break;
      S.state.done = true; S.state.ok = +d.g > 1;
      grade(ex, +d.g); next(); break;
    case 'seen-next': p.seen[d.id] ||= Date.now(); store.save(); next(); break;
    case 'next': next(); break;
    case 'step-back': if (S && S.i > 0 && S.i < S.steps.length) { goTo(S.i - 1); render(); } break;
    case 'choose': {
      if (S.state.done) break;
      const k = +d.k;
      const correctIdx = ex.type === 'drill' ? ex.options.findIndex(o => o.ok) : ex.options.indexOf(ex.answer);
      const ok = k === correctIdx;
      S.state = { ...S.state, done: true, chosen: k, correctIdx, ok };
      grade(ex, ok ? 3 : 1);
      if (ex.item) p.seen[ex.item] ||= Date.now();
      render();
      const said = ex.item && course.byId[ex.item].t;
      const misleading = ex.type === 'read' && accentWrong() && !audio.hasRecording(said);
      if (S.mode === 'audio' && ex.item && ex.type !== 'listen' && !misleading) audio.play(said, { rate: p.settings.rate });
      break;
    }
    case 'tile': (S.state.chosen ||= []).push(+d.k); render(); break;
    case 'untile': S.state.chosen.splice(+d.k, 1); render(); break;
    case 'check-build': {
      const ans = (S.state.chosen || []).map(k => ex.tiles[k]).join(' ');
      const res = checkTyped(ans, ex.accepted || [ex.answer], { fuzzy: false });
      const ok = res.verdict !== 'wrong' && res.verdict !== 'accent-key';
      S.state = { ...S.state, done: true, ok, partial: ok && res.verdict !== 'exact' && res.verdict !== 'accents', detail: res.detail };
      grade(ex, res.verdict === 'exact' ? 3 : ok ? 2 : 1);
      render();
      if (S.mode === 'audio') audio.play(ex.answer, { rate: p.settings.rate });
      break;
    }
    case 'check-typed': {
      if (S.state.done) break;
      const input = document.getElementById('typed')?.value || '';
      const res = checkTyped(input, ex.accepted, { fuzzy: course.fuzzy !== false });
      const ok = res.verdict !== 'wrong' && res.verdict !== 'accent-key';
      if (res.verdict === 'accent-key' && !S.state.nudge && !S.check) {
        S.state = { ...S.state, input, nudge: res.detail };
        renderKeep(); document.getElementById('typed')?.focus({ preventScroll: true });
        break;
      }
      const g = S.state.nudge && ok ? 2 : { exact: 3, accents: 3, greeklish: 2, typo: 2, order: 2, wrong: 1, 'accent-key': 1 }[res.verdict];
      S.state = { ...S.state, done: true, ok, input, partial: ok && res.verdict !== 'exact', detail: res.detail };
      grade(ex, g);
      render();
      if (S.mode === 'audio') audio.play(ex.answer, { rate: p.settings.rate });
      break;
    }
    case 'ins': {
      const inp = document.getElementById('typed'); if (!inp || inp.disabled) break;
      inp.setRangeText(d.ch, inp.selectionStart, inp.selectionEnd, 'end'); inp.focus({ preventScroll: true });
      break;
    }
    case 'override': {
      p.cards[ex.id] && (recordAnswer(p, ex, 2), store.save());
      S.right++; S.state.ok = true; S.state.partial = true; S.state.detail = 'Marked as right by you.';
      const at = S.steps.findIndex((s, k) => k > S.i && s.ex?.id === ex.id);
      if (at > 0) S.steps.splice(at, 1);
      render(); break;
    }
    case 'rec-start': {
      S.state.recording = 'starting'; renderKeep();
      try {
        S.rec = await audio.record({ onAutoStop: r => { if (S?.rec) { S.rec = null; S.state.recording = false; if (r) S.state.mine = r.url; renderKeep(); } } });
        S.state.recording = true; renderKeep();
      } catch (err) { S.rec = null; S.state.recording = false; micError(err); }
      break;
    }
    case 'rec-stop': {
      const r = S.rec; S.rec = null; S.state.recording = false;
      try { if (r) { S.state.mine = (await r.stop()).url; } renderKeep(); if (S.state.mine) audio.playUrl(S.state.mine); }
      catch (err) { micError(err); }
      break;
    }
    case 'play-mine': if (S.state.mine) audio.playUrl(S.state.mine); break;
    case 'line-next': S.state.shown++; render(); toEnd(); if (d.text) audio.play(d.text, { rate: p.settings.rate }); break;
    case 'line-tell': {
      const l = course.dialogues.find(x => x.id === S.steps[S.i].dialogue).lines[+d.k];
      S.state.told = +d.k; renderKeep(); toEnd();
      if (S.mode === 'audio') audio.play(l.t, { rate: p.settings.rate });
      break;
    }
    case 'line-txt': (S.state.txt ||= {})[d.k] = true; renderKeep(); break;
    case 'line-en': (S.state.en ||= {})[d.k] = true; render(); break;
    case 'dl-questions': S.dlWrong = false; S.state = { q: 0, shown: 99 }; render(); break;
    case 'dl-choose': {
      const dl = course.dialogues.find(x => x.id === S.steps[S.i].dialogue);
      const q = dl.questions[S.state.q];
      S.state.done = true; S.state.chosen = +d.k; S.n++; if (+d.k === q.answer) S.right++; else S.dlWrong = true;
      render(); break;
    }
    case 'dl-next': {
      const dl = course.dialogues.find(x => x.id === S.steps[S.i].dialogue);
      if (S.state.q + 1 < dl.questions.length) { S.state = { q: S.state.q + 1, shown: 99 }; render(); }
      else {
        if (!S.steps[S.i].counted) {        // conversations come back for review like phrases do
          S.steps[S.i].counted = true;
          recordAnswer(p, { id: `dlg:${dl.id}`, tags: [] }, S.dlWrong ? 1 : 2);
          S.dlWrong = false;
        }
        p.seen[dl.id] = Date.now(); store.save(); next();
      }
      break;
    }
    case 'mission-plan': p.missions[d.unit] = { status: 'planned', at: Date.now() }; store.save(); next(); break;
    case 'mission-done': p.missions[d.unit] = { status: d.r === 'later' ? 'planned' : d.r, at: Date.now() };
      if (d.r === 'later') { p.missions[d.unit].snoozed = Date.now(); }
      store.save(); render(); break;
    case 'quit':
      ui.modal = { kind: 'confirm', title: 'End this session?', text: 'Everything you have answered so far is saved.', yes: 'End session', then: 'quit' }; render(); break;
    case 'finish': ui.screen = 'home'; S = null; render(); window.scrollTo(0, 0); break;
    case 'lesson': ui.screen = 'lesson'; ui.lesson = d.id; render(); window.scrollTo(0, 0); break;
    case 'lesson-modal': ui.modal = { kind: 'lesson', id: d.id }; renderKeep(); break;
    case 'back': ui.screen = 'home'; render(); break;
    case 'close-modal': case 'close-modal-bg':
      if (ui.modal?.kind === 'news') news.markSeen(diag.VERSION);
      ui.modal = null; renderKeep(); break;
    case 'news': ui.modal = { kind: 'news', list: news.unseen('0', course.id).slice(0, 3) }; renderKeep(); break;
    case 'confirm-yes': {
      const then = ui.modal.then; ui.modal = null;
      if (then === 'quit') { if (S && !S.logged) { S.logged = true; store.logSession(p, Date.now() - S.started, S.n, S.right, usableWords(course, p)); } S = null; ui.screen = 'home'; render(); }
      if (then === 'phrase-del') {
        const id = ui.phrase?.id, m = p.custom.find(x => x.id === id);
        if (m) {
          p.custom = p.custom.filter(x => x.id !== id);
          for (const k of Object.keys(p.cards)) if (k.startsWith(id + ':')) delete p.cards[k];
          delete p.seen[id]; store.save(); refreshCourse();
          clips.remove(course.id, m.t).then(reloadClips).catch(() => {});
        }
        ui.phrase = null; ui.screen = 'home'; ui.tab = 'library'; render();
      }
      if (then === 'reset') { store.removeProfile(p.id); course = null; S = null; if (!P()) ui.screen = 'onboard'; else await loadCourse(P().course); render(); }
      break;
    }
    case 'rate': p.settings.rate = +d.r; store.save(); render(); audio.voiceStatus().then(v => { const el = document.getElementById('voice'); if (el) el.textContent = v.label; }); break;
    case 'switch': store.setActive(d.id); await loadCourse(P().course); render(); break;
    case 'add-profile': ui.screen = 'onboard'; render(); break;
    case 'cancel-onboard': ui.screen = 'home'; render(); break;
    case 'export': {
      const text = store.exportProfile(p);
      let copied = false;
      try { await navigator.clipboard.writeText(text); copied = true; } catch {}
      ui.modal = { kind: 'info', title: copied ? 'Backup copied' : 'Backup', text: copied ? 'Paste it into a note or a message to yourself to keep it safe.' : 'Copy this text and keep it somewhere safe.', copy: copied ? '' : text };
      render(); break;
    }
    case 'import': ui.modal = { kind: 'import' }; render(); break;
    case 'backup-save': if (ui.modal?.kind === 'ready') ui.modal = null; await saveBackupNow(); break;
    case 'restore-go': {
      const b = ui.modal.b; ui.modal = null;
      const r = await backup.restore(b);
      diag.log('backup', `restored ${r.learners} learners, ${r.voices} recordings`);
      await loadCourse(P().course);
      ui.screen = 'home'; ui.tab = 'home';
      ui.modal = { kind: 'info', title: 'Restored', text: `${r.learners} learner${r.learners === 1 ? '' : 's'} and ${r.voices} recording${r.voices === 1 ? '' : 's'} restored.` };
      render(); break;
    }
    case 'diag-show': {
      const st = store.load();
      const v = await audio.voiceStatus().catch(() => ({ label: '?' }));
      const text = await diag.report({ learners: st.profiles.length, courses: st.profiles.map(x => x.course).join(', '), voice: v.label, 'last backup': store.lastBackup() ? new Date(store.lastBackup()).toISOString() : 'never' });
      ui.modal = { kind: 'info', title: 'Diagnostics report', text: 'Tap Copy, then paste it to Claude.', copy: text }; render(); break;
    }
    case 'diag-clear': diag.clear(); render(); break;
    case 'copy-text': {
      const ta = document.getElementById('copytext');
      try { await navigator.clipboard.writeText(ta.value); t.textContent = 'Copied'; }
      catch { ta.focus(); ta.select(); t.textContent = 'Select all and copy'; }
      break;
    }
    case 'import-go':
      try { store.importProfile(document.getElementById('imp').value); await loadCourse(P().course); ui.modal = null; ui.screen = 'home'; ui.tab = 'home'; render(); }
      catch (err) { document.getElementById('imperr').textContent = err.message || 'Could not read that backup.'; }
      break;
    case 'reset': ui.modal = { kind: 'confirm', title: `Delete ${p.name}'s progress?`, text: 'This removes this learner and all their progress from this device. It cannot be undone unless you have a backup.', yes: 'Delete', danger: true, then: 'reset' }; render(); break;
    case 'libunit': ui.libUnit = d.u; render(); break;
    case 'unit-check': startSession({ steps: unitCheck(course, p, d.u, ui.mode || 'audio'), check: d.u }); break;
    case 'fc-open': ui.fc = { r: [] }; ui.screen = 'family'; render(); break;
    case 'fc-close': ui.fc = null; ui.screen = 'home'; ui.tab = 'course'; render(); break;
    case 'fc-rate': keepFc(); ui.fc.r[+d.q] = +d.n; renderKeep(); break;
    case 'phrase-new': {
      const g = d.gap && p.gaps.find(x => x.id === d.gap);
      ui.phrase = { t: '', en: g ? g.text : '', note: '', gap: g?.id }; ui.screen = 'phrase'; render(); break;
    }
    case 'phrase-edit': {
      const m = p.custom.find(x => x.id === d.id); if (!m) break;
      ui.phrase = { id: m.id, t: m.t, en: m.en, note: m.note || '', hasRec: audio.hasRecording(m.t) }; ui.screen = 'phrase'; render(); break;
    }
    case 'phrase-close': ui.phrase?.rec?.stop().catch(() => {}); ui.phrase = null; ui.screen = 'home'; ui.tab = 'library'; render(); break;
    case 'phrase-del':
      ui.modal = { kind: 'confirm', title: 'Delete this phrase?', text: 'It will be removed from your phrases and reviews.', yes: 'Delete', danger: true, then: 'phrase-del' }; renderKeep(); break;
    case 'gap-del': p.gaps = p.gaps.filter(g => g.id !== d.id); store.save(); render(); break;
    case 'ph-rec': {
      const f = ui.phrase; keepPhraseFields(); f.take = null; f.recording = 'starting'; renderKeep();
      try {
        f.rec = await audio.record({ onAutoStop: r => { if (ui.phrase === f && f.rec) { f.rec = null; f.recording = false; f.take = r; keepPhraseFields(); renderKeep(); } } });
        f.recording = true; renderKeep();
      } catch (err) { f.rec = null; f.recording = false; micError(err); }
      break;
    }
    case 'ph-stop': {
      const f = ui.phrase, r = f.rec; f.rec = null; f.recording = false; keepPhraseFields();
      try { if (r) { f.take = await r.stop(); renderKeep(); audio.playUrl(f.take.url); } else renderKeep(); }
      catch (err) { f.take = null; micError(err); }
      break;
    }
    case 'ph-play': if (ui.phrase?.take) audio.playUrl(ui.phrase.take.url); break;
    case 'studio': ui.screen = 'studio'; ui.studio = null; render(); break;
    case 'studio-close': ui.studio?.rec?.stop().catch(() => {}); ui.studio = null; ui.screen = 'home'; ui.tab = 'me'; render(); break;
    case 'studio-rec': {
      const st = ui.studio; st.take = null; st.recording = 'starting'; renderKeep();
      try {
        st.rec = await audio.record({ onAutoStop: r => { if (ui.studio === st && st.rec) { st.rec = null; st.recording = false; st.take = r; renderKeep(); } } });
        st.recording = true; renderKeep();
      } catch (err) { st.rec = null; st.recording = false; micError(err); }
      break;
    }
    case 'studio-stop': {
      const st = ui.studio, r = st.rec; st.rec = null; st.recording = false;
      try { if (r) { st.take = await r.stop(); renderKeep(); audio.playUrl(st.take.url); } else renderKeep(); }
      catch (err) { st.take = null; micError(err); }
      break;
    }
    case 'studio-play-take': audio.playUrl(ui.studio.take.url); break;
    case 'studio-keep': {
      if (!ui.studio?.take) break;
      const list = studioTexts();
      await clips.put(course.id, list[ui.studio.i].t, ui.studio.take.blob);
      await reloadClips();
      ui.studio.take = null;
      const nxt = list.findIndex((x, k) => k > ui.studio.i && !audio.hasRecording(x.t));
      ui.studio.i = nxt >= 0 ? nxt : Math.min(list.length - 1, ui.studio.i + 1);
      render(); break;
    }
    case 'studio-del': await clips.remove(course.id, studioTexts()[ui.studio.i].t); await reloadClips(); renderKeep(); break;
    case 'studio-prev': ui.studio = { i: ui.studio.i - 1 }; render(); break;
    case 'studio-next': ui.studio = { i: ui.studio.i + 1 }; render(); break;
    case 'studio-next-missing': { const list = studioTexts(); const n = list.findIndex((x, k) => k > ui.studio.i && !audio.hasRecording(x.t)); const m = n >= 0 ? n : list.findIndex(x => !audio.hasRecording(x.t)); if (m >= 0) ui.studio = { i: m }; render(); break; }
    case 'voice-share': {
      const file = prep.key === dataKey() && prep.voice ? prep.voice : await clips.exportPack(course.id);
      try {
        if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Kouventa voices' }); break; }
      } catch (err) { if (err?.name === 'AbortError') break; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
      break;
    }
    case 'gender': p.settings.gender = d.g; store.save(); refreshCourse(); render(); break;
  }
}

// Re-render without stopping audio or resetting scroll (used for modals over a session).
function renderKeep() {
  const y = window.scrollY;
  const p = P();
  const html = ui.screen === 'session' ? viewSession() : ui.screen === 'studio' ? viewStudio() : ui.screen === 'phrase' ? viewPhrase() : ui.screen === 'family' ? viewFamily() : ui.screen === 'cheat' ? viewCheat(p) : ui.screen === 'unit' ? viewUnit(p) : ui.screen === 'duo' ? viewDuo(p) : ui.screen === 'lesson' ? viewLessonPage(ui.lesson) : ui.screen === 'onboard' ? viewOnboard() : shell(p);
  $app.innerHTML = html + (ui.modal ? modal(ui.modal) : '');
  window.scrollTo(0, y);
  settle();
}

function heroArt() {
  return `<svg class="art" viewBox="0 0 320 120" aria-hidden="true">
    <circle cx="250" cy="44" r="26" class="sun"/>
    <path d="M0 78 Q40 66 80 78 T160 78 T240 78 T320 78 V120 H0Z" class="sea1"/>
    <path d="M0 92 Q40 82 80 92 T160 92 T240 92 T320 92 V120 H0Z" class="sea2"/>
    <path d="M30 78 L30 52 L58 40 L86 52 L86 78Z" class="house"/><rect x="50" y="60" width="14" height="18" class="door"/>
    <path d="M26 54 L58 38 L90 54" class="roof"/>
  </svg>`;
}

// Highlight whichever play button is sounding.
audio.onChange((playing, text) => {
  document.querySelectorAll('[data-act="play"]').forEach(b => b.classList.toggle('playing', !!playing && b.dataset.text === text)); });

window.addEventListener('pagehide', () => audio.stop());
document.addEventListener('visibilitychange', () => { if (document.hidden) audio.stop(); });

boot().catch(err => {
  $app.innerHTML = `<main class="screen"><div class="card"><h2>Something went wrong loading the course</h2><p class="small">${esc(err.message)}</p><button class="primary" onclick="location.reload()">Try again</button></div></main>`;
});
