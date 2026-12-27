// Fill a course's {me}/{child} placeholders from the learner's own settings, and pick
// gendered forms. Names live only on the device; the course files stay generic.
export function personalise(raw, p) {
  const st = p?.settings || {};
  const d = raw.defaults || {};
  const names = {
    '{me}': st.nameT || p?.name || 'Alex',
    '{ME}': p?.name || 'Alex',
    '{child}': st.childT || st.child || d.child || 'Leo',
    '{CHILD}': st.child || d.childEn || 'Leo'
  };
  const fill = s => typeof s === 'string' ? s.replace(/\{(me|ME|child|CHILD)\}/g, m => names[m]) : s;
  const deep = v => Array.isArray(v) ? v.map(deep) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : fill(v);
  const c = deep(raw);
  if (st.gender === 'm') for (const i of [...c.items, ...(c.mix || []), ...c.dialogues.flatMap(d => d.lines)]) if (i.tm) i.t = i.tm;
  // The learner's own phrases join the course as unit "mine" (reviewed like any other).
  for (const m of p?.custom || []) if (m?.t && m.course === raw.id) c.items.push({ id: m.id, unit: 'mine', t: m.t, en: m.en, note: m.note, tags: [], custom: true });
  // Words that keep their capital letter in sentence-building tiles.
  c.proper = new Set([names['{me}'], names['{child}'], ...(raw.properNouns || [])]
    .flatMap(n => n.split(/\s+/)));
  return c;
}
