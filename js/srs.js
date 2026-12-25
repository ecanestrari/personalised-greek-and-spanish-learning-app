// Spaced repetition: FSRS-4.5 with default parameters.
// Grades: 1 = again (wrong), 2 = hard (right with help / near-miss), 3 = good, 4 = easy.

const W = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474,
  0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
const DECAY = -0.5;
const FACTOR = 19 / 81;
export const TARGET_RETENTION = 0.9;
const DAY = 86400000;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function retrievability(card, now = Date.now()) {
  if (!card || !card.s) return 0;
  const t = Math.max(0, (now - card.last) / DAY);
  return Math.pow(1 + FACTOR * t / card.s, DECAY);
}

function intervalDays(s) {
  return (s / FACTOR) * (Math.pow(TARGET_RETENTION, 1 / DECAY) - 1);
}

const initD = g => clamp(W[4] - (g - 3) * W[5], 1, 10);

/** Return a new card state after a review. `card` may be undefined for a first review. */
export function review(card, grade, now = Date.now()) {
  grade = clamp(Math.round(grade), 1, 4);
  let s, d, lapses = card?.lapses || 0;
  if (!card || !card.s) {
    s = W[grade - 1];
    d = initD(grade);
  } else {
    const r = retrievability(card, now);
    const d0 = card.d;
    const dNew = d0 - W[6] * (grade - 3);
    d = clamp(W[7] * initD(4) + (1 - W[7]) * dNew, 1, 10);
    if (grade === 1) {
      lapses++;
      s = W[11] * Math.pow(d0, -W[12]) * (Math.pow(card.s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r));
      s = Math.min(s, card.s);
    } else {
      const hard = grade === 2 ? W[15] : 1;
      const easy = grade === 4 ? W[16] : 1;
      s = card.s * (Math.exp(W[8]) * (11 - d0) * Math.pow(card.s, -W[9]) *
        (Math.exp(W[10] * (1 - r)) - 1) * hard * easy + 1);
    }
  }
  s = Math.max(0.1, s);
  // Wrong answers come back in the next session (10 min); otherwise follow the interval.
  const due = grade === 1 ? now + 10 * 60000 : now + Math.max(1, Math.round(intervalDays(s))) * DAY;
  return { s, d, last: now, due, reps: (card?.reps || 0) + 1, lapses };
}

export const isDue = (card, now = Date.now()) => !!card && card.due <= now;

// A simple label for the library.
export function strength(card, now = Date.now()) {
  if (!card) return 'new';
  if (card.s >= 21) return 'strong';
  if (card.s >= 4) return 'growing';
  return 'fragile';
}
