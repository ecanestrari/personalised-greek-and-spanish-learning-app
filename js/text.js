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

// A rough phonetic skeleton so "Greeklish" input ("me lene ezekiel") can be matched.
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

/**
 * Compare a typed answer with the accepted answers.
 * Returns { verdict: 'exact'|'accents'|'greeklish'|'typo'|'order'|'wrong', expected, detail }
 */
export function checkTyped(input, accepted, { fuzzy = true } = {}) {
  const inp = clean(input);
  if (!inp) return { verdict: 'wrong', expected: accepted[0], detail: 'No answer given.' };
  for (const a of accepted) if (clean(a) === inp) return { verdict: 'exact', expected: a };
  for (const a of accepted) {
    if (stripAccents(clean(a)) === stripAccents(inp)) {
      return { verdict: 'accents', expected: a, detail: 'Right words. Check the stress marks.' };
    }
  }
  for (const a of accepted) {
    const wa = words(a).map(stripAccents).sort().join(' ');
    const wi = words(inp).map(stripAccents).sort().join(' ');
    if (wa === wi && words(a).length > 1) {
      return { verdict: 'order', expected: a, detail: 'Right words, different order. Greek word order is flexible, so this may be fine, but this is the most natural order.' };
    }
  }
  if (!fuzzy) return { verdict: 'wrong', expected: accepted[0], detail: wordDiff(inp, accepted[0]) };
  const greek = isGreek(inp);
  for (const a of accepted) {
    const sa = skeleton(a), si = skeleton(inp);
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
