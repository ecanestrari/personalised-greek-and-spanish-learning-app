// "What's new", shown once per phone after an update that changes something the learner will notice.
// Add an entry only for visible changes; releases with fixes alone need none, so no window appears.
// `course` limits a line to one course. Never put names or personal details here: this file is public.
export const NEWS = [
  { v: '0.8.0', items: [
    { h: 'Twelve new units', t: 'Questions, family, time, plans, the house, the baby, health, cooking, shopping, stories, opinions and celebrations. Your progress carries on from where it was.' },
    { h: 'Practise together', t: 'On Today. One phone, two people: your partner reads the other part and you answer from memory.' },
    { h: 'What you can use', t: 'Today shows how many words you can produce without help, and how many more than last week.' },
    { h: 'Look through a unit', t: 'On Course, open any unit to read it, study it next, or let a native speaker correct a phrase.' }
  ] },
  { v: '0.7.0', items: [
    { h: 'Cheat sheet', t: 'On Today. Last week\'s phrases and grammar on one page: hide a side to test yourself, play them all, or rehearse.' },
    { h: 'Back button', t: 'The arrow at the top of a session goes back a step. Answers are never marked twice.' },
    { h: 'More speaking', t: 'Say a phrase or your line in a conversation first, then see it and mark yourself.' },
    { h: 'Accents count when they change the meaning', t: 'Trabajo is ‘I work’, trabajó is ‘he worked’. You get one chance to fix it.', course: 'es-AR' }
  ] }
];

const num = v => String(v || '0').split('.').reduce((n, x) => n * 1000 + (+x || 0), 0);
export const newer = (a, b) => num(a) > num(b);

/** Entries this phone hasn't shown yet, newest first, for this course. */
export function unseen(seen, course, list = NEWS) {
  return list.filter(e => newer(e.v, seen))
    .map(e => ({ v: e.v, items: e.items.filter(i => !i.course || i.course === course) }))
    .filter(e => e.items.length).sort((a, b) => num(b.v) - num(a.v));
}

const KEY = 'kouventa.news';
export const seenVersion = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const markSeen = v => { try { localStorage.setItem(KEY, v); } catch {} };
