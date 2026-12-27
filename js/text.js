// Answer normalisation and comparison for typed Greek (or Greeklish) answers.

const PUNCT = /[\u037e\u0387.,;:!?¡¿·«»"“”'’()\-–—…]/g;

export function stripAccents(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
}

// Lowercase, unify final sigma, drop punctuation and extra spaces. Keeps accents.
export function clean(s) {
  return (s || '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(PUNCT, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function words(s) {
  return clean(s).split(' ').filter(Boolean);
}

const isGreek = s => /[\u0370-\u03ff\u1f00-\u1fff]/.test(s);

// A rough phonetic skeleton so "Greeklish" input ("me lene nikifore") can be matched.
const GR_DIGRAPHS = [
  ['ου', 'u'], ['αι', 'e'], ['ει', 'i'], ['οι', 'i'], ['υι', 'i'],
  ['μπ', 'b'], ['ντ', 'd'], ['γκ', 'g'], ['γγ', 'g'], ['τσ', 'ts'], ['τζ', 'tz'],
  ['αυ', 'av'], ['ευ', 'ev']
];
const GR_LETTERS = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k',
  λ: 'l', μ: 'm', ν: 'n', ξ: 'ks', ο: 'o', π: 'p', ρ: 'r', σ: 's', τ: 't', υ: 'i',
  φ: 'f', χ: 'h', ψ: 'ps', ω: 'o'
};

export function skeleton(s) {
  let t = stripAccents(clean(s));
  if (isGreek(t)) {
    for (const [a, b] of GR_DIGRAPHS) t = t.split(a).join(b);
    t = [...t].map(c => GR_LETTERS[c] ?? c).join('');
  } else {
    t = t
      .replace(/ou/g, 'u').replace(/ai/g, 'e').replace(/ei|oi|y/g, 'i')
      .replace(/ch|kh|x(?=[aeiou])/g, 'h').replace(/x/g, 'ks')
      .replace(/w/g, 'o').replace(/mp/g, 'b').replace(/nt/g, 'd').replace(/c/g, 'k')
      .replace(/8/g, 'th').replace(/3/g, 'ks').replace(/9/g, 'th');
  }
  // collapse doubled letters: παππούς ~ papus
  return t.replace(/(.)\1+/g, '$1').replace(/\s+/g, ' ').trim();
}

export function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// Spellings and habits that are equally correct, so they never count as mistakes:
// την/τη, δεν/δε, χτες/χθες, Μ' αρέσει / Μου αρέσει.
function canon(s) {
  return (' ' + clean(s) + ' ')
    .replace(/ μ (?=αρ[εέ]σ)/g, ' μου ')
    .replace(/ (σ?τη|δε|μη)ν(?= )/g, ' $1')
    .replace(/ χτεσ(?= )/g, ' χθεσ')
    .trim();
}
// Subject pronouns are optional at the start: (Yo) hablé, (Εγώ) μένω.
const PRON = /^(εγώ|εγω|εσύ|εσυ|εμείσ|εμεισ|εσείσ|εσεισ|yo|vos|nosotros|nosotras|ustedes) (?=\S)/;
const dropPronoun = s => s.replace(PRON, '');

// Little words that belong to a neighbour. Word order is flexible in both languages, but
// these cannot move on their own: «Με λένε» never becomes «Λένε με», nor "Me llamo" "Llamo me".
const BOUND = new Set(('ο η οι τα το τη τον τησ του των τουσ τισ στο στη στα στον στουσ με σε για δε μη να θα μου σου μασ σασ ' +
  'πολυ λιγο λιγα πιο τι πωσ ποτε που και κι ' +
  'me te se lo la le los las les nos no el un una unos unas mi tu su al del de en con a por para muy mas re que como cuando donde y').split(' '));
function orderOk(we, wi) {
  if (we.length < 2 || [...we].sort().join(' ') !== [...wi].sort().join(' ')) return false;
  const pairs = new Set(wi.slice(1).map((w, k) => wi[k] + ' ' + w));
  return we.every((w, k) => !BOUND.has(w) || pairs.has(k + 1 < we.length ? w + ' ' + we[k + 1] : we[k - 1] + ' ' + w));
}

// Spanish accents that change the meaning: a stressed final vowel marks vos (pasás / pasas),
// the past (trabajé / trabaje, trabajó / trabajo) or a different word (está / esta).
const NOT_KEY = new Set(['mamá', 'papá', 'bebé', 'café', 'quizás', 'además', 'jamás', 'inglés', 'acá', 'allá', 'allí', 'aquí', 'así']);
const isKey = w => w.length >= 4 && /[áéíó]s?$/.test(w) && !NOT_KEY.has(w);
function accentMiss(we, wi) {
  for (const w of we) {
    if (wi.includes(w)) continue;
    const got = wi.find(x => stripAccents(x) === stripAccents(w));
    if (got && (isKey(w) || isKey(got))) return { want: w, got };
  }
  return null;
}
const accentDetail = ({ want, got }) => want === 'estás' ? `It's “${want}”, with the accent.`
  : /ás$/.test(want) ? `The accent matters: “${want}” is the vos form. “${got}” is the tú form used elsewhere.`
  : /[éí]s$/.test(want) ? `The accent is what marks the vos form: “${want}”, not “${got}”.`
  : `The accent matters here: it's “${want}”, not “${got}”.`;

/**
 * Compare a typed answer with the accepted answers.
 * Returns { verdict: 'exact'|'accents'|'accent-key'|'greeklish'|'typo'|'order'|'wrong', expected, detail }
 * 'accent-key' = right letters, but a missing accent changes the meaning.
 */
export function checkTyped(input, accepted, { fuzzy = true } = {}) {
  if (!clean(input)) return { verdict: 'wrong', expected: accepted[0], detail: 'No answer given.' };
  const inp = dropPronoun(canon(input)), wi = inp.split(' ');
  const cands = accepted.map(a => ({ a, c: dropPronoun(canon(a)) }));
  for (const { a, c } of cands) if (c === inp) return { verdict: 'exact', expected: a };
  for (const { a, c } of cands) {
    if (stripAccents(c) === stripAccents(inp)) {
      const miss = accentMiss(c.split(' '), wi);
      return miss ? { verdict: 'accent-key', expected: a, detail: accentDetail(miss) }
        : { verdict: 'accents', expected: a, detail: 'Right words. Check the accent marks.' };
    }
  }
  for (const { a, c } of cands) {
    if (orderOk(stripAccents(c).split(' '), stripAccents(inp).split(' '))) {
      const miss = accentMiss(c.split(' '), wi);
      return miss ? { verdict: 'accent-key', expected: a, detail: accentDetail(miss) }
        : { verdict: 'order', expected: a, detail: 'Your order works too. This is the more usual one.' };
    }
  }
  if (!fuzzy) return { verdict: 'wrong', expected: accepted[0], detail: wordDiff(inp, accepted[0]) };
  const greek = isGreek(inp);
  for (const { a, c } of cands) {
    const sa = skeleton(c), si = skeleton(inp);
    if (sa === si) return { verdict: greek ? 'typo' : 'greeklish', expected: a, detail: greek ? 'Spelling slip, but it sounds right.' : 'Accepted in Latin letters. Here is the Greek spelling.' };
    if (closeEnough(sa, si)) return { verdict: 'typo', expected: a, detail: 'Close: a small spelling difference.' };
  }
  return { verdict: 'wrong', expected: accepted[0], detail: wordDiff(inp, accepted[0]) };
}

// Typo tolerance that never forgives grammar: short words (με/μου, τον/την) must match
// exactly, and word endings (κάνει/κάνεις, -ετε/-εις) must match. One slip is allowed
// only inside the stem of a longer word.
function closeEnough(a, b) {
  const wa = a.split(' '), wb = b.split(' ');
  if (wa.length !== wb.length) return false;
  let slips = 0;
  for (let i = 0; i < wa.length; i++) {
    if (wa[i] === wb[i]) continue;
    if (wa[i].length < 5 || wa[i].slice(-3) !== wb[i].slice(-3) || levenshtein(wa[i], wb[i]) > 1) return false;
    slips++;
  }
  return slips <= 1;
}

// Point to the words that differ, in plain language.
export function wordDiff(input, expected) {
  const wi = words(input).map(stripAccents), we = words(expected).map(stripAccents);
  const missing = words(expected).filter((w, i) => !wi.includes(we[i]));
  const extra = words(input).filter((w, i) => !we.includes(wi[i]));
  const parts = [];
  if (missing.length) parts.push('Missing or different: ' + missing.join(', '));
  if (extra.length) parts.push('Not expected: ' + extra.join(', '));
  return parts.join('. ') || 'Not quite.';
}

// Split a sentence into tiles, keeping trailing punctuation off.
export function tiles(sentence) {
  return sentence.replace(/[.,;!?¡¿]/g, '').split(/\s+/).filter(Boolean);
}
