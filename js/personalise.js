// Fill a course's {me}/{child} placeholders from the learner's own settings, and pick
// gendered forms. Names live only on the device; the course files stay generic.
const EN = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three'.split(' ');
const ES = 'cero un dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiún veintidós veintitrés'.split(' ');
const EL = 'μηδέν ενός δύο τριών τεσσάρων πέντε έξι επτά οκτώ εννιά δέκα έντεκα δώδεκα δεκατριών δεκατεσσάρων δεκαπέντε δεκαέξι δεκαεπτά δεκαοκτώ δεκαεννιά είκοσι'.split(' ').concat(['είκοσι ενός', 'είκοσι δύο', 'είκοσι τριών']);

/** The baby's age in words, from a birth month ('2026-06'): months up to 23 (one year at 12), then years. */
export function age(born, now = new Date()) {
  const m = /^(\d{4})-(\d\d)$/.exec(born || '');
  let n = m ? (now.getFullYear() - m[1]) * 12 + now.getMonth() + 1 - m[2] : 6;
  if (!(n >= 1 && n < 240)) n = 6;
  const years = n === 12 || n >= 24, k = years ? Math.floor(n / 12) : n;
  return { en: `${EN[k]} ${years ? 'year' : 'month'}${k === 1 ? '' : 's'}`,
    es: `${ES[k]} ${years ? 'año' : 'mes'}${k === 1 ? '' : years ? 's' : 'es'}`,
    el: years ? (k === 1 ? 'ενός έτους' : `${EL[k]} χρονών`) : k === 1 ? 'ενός μηνός' : `${EL[k]} μηνών` };
}

export function personalise(raw, p) {
  const st = p?.settings || {};
  const d = raw.defaults || {};
  const a = age(st.born);
  const names = {
    '{me}': st.nameT || p?.name || 'Alex',
    '{ME}': p?.name || 'Alex',
    '{child}': st.childT || st.child || d.child || 'Leo',
    '{CHILD}': st.child || d.childEn || 'Leo',
    '{age}': raw.lang === 'el' ? a.el : a.es, '{ageEs}': a.es, '{AGE}': a.en
  };
  const fill = s => typeof s === 'string' ? s.replace(/\{(me|ME|child|CHILD|age|ageEs|AGE)\}/g, m => names[m]) : s;
  const deep = v => Array.isArray(v) ? v.map(deep) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : fill(v);
  const c = deep(raw);
  if (st.gender === 'm') for (const i of [...c.items, ...(c.mix || []), ...c.dialogues.flatMap(d => d.lines)]) if (i.tm) i.t = i.tm;
  // Corrections made on this phone by a native speaker replace the course wording.
  const fx = p?.flags || {};
  for (const i of [...c.items, ...(c.mix || [])]) if (fx[i.id]?.fix) { i.t = fx[i.id].fix; delete i.alt; }
  for (const d of c.dialogues) d.lines.forEach((l, k) => { const f = fx[`${d.id}:${k}`]; if (f?.fix) l.t = f.fix; });
  // The learner's own phrases join the course as unit "mine" (reviewed like any other).
  for (const m of p?.custom || []) if (m?.t && m.course === raw.id) c.items.push({ id: m.id, unit: 'mine', t: m.t, en: m.en, note: m.note, tags: [], custom: true });
  // Words that keep their capital letter in sentence-building tiles.
  c.proper = new Set([names['{me}'], names['{child}'], ...(raw.properNouns || [])]
    .flatMap(n => n.split(/\s+/)));
  return c;
}
