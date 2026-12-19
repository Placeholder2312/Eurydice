import type { NoteBlock } from './blocks';
import { pitchClassName } from './note';

export type KeyMode = 'major' | 'minor';

export interface KeyGuess {
  /** Tonic pitch class, 0 = C ... 11 = B, before any key shift. */
  tonic: number;
  mode: KeyMode;
}

export interface KeyEstimate {
  best: KeyGuess;
  runnerUp: KeyGuess;
  /** Correlation of the best key minus the runner-up's; small means the call is shaky. */
  margin: number;
}

/**
 * Krumhansl-Schmuckler key-finding profiles, index 0 = tonic.
 * Values as published in the Krumhansl-Schmuckler key-finding references
 * (checked against two independent code listings).
 */
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Scale steps above the tonic. Minor is natural minor. */
export const SCALE_STEPS: Record<KeyMode, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

/** Below this much total note time the guess is not trustworthy. */
export const MIN_NOTE_SECONDS = 5;
/** A pitch class only counts as "used" above this share of the total note time. */
const USED_SHARE = 0.03;
/** At least this many distinct pitch classes must be used. */
export const MIN_PITCH_CLASSES = 4;

function pearson(a: readonly number[], b: readonly number[]): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

/**
 * Estimates the key of the guide: a pitch-class histogram correlated with the
 * 24 rotated key profiles. It counts the raw pitch frames inside each block
 * (each frame rounded to the nearest semitone, worth `hopSeconds`) rather than
 * the block's own note, because the guide analysis can merge consecutive notes
 * into one block when the voice slides between them.
 * Returns null when there is too little melody to say anything.
 */
export function detectKey(notes: readonly NoteBlock[], hopSeconds: number): KeyEstimate | null {
  const hist = new Array<number>(12).fill(0);
  let total = 0;
  for (const n of notes) {
    for (const f of n.curve) {
      hist[(((Math.round(f.midi) % 12) + 12) % 12)] += hopSeconds;
      total += hopSeconds;
    }
  }
  if (total < MIN_NOTE_SECONDS) return null;
  if (hist.filter((v) => v / total >= USED_SHARE).length < MIN_PITCH_CLASSES) return null;

  const scored: { guess: KeyGuess; score: number }[] = [];
  for (const mode of ['major', 'minor'] as const) {
    const profile = mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE;
    for (let tonic = 0; tonic < 12; tonic++) {
      const rotated = profile.map((_, pc) => profile[(pc - tonic + 12) % 12]);
      scored.push({ guess: { tonic, mode }, score: pearson(hist, rotated) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return { best: scored[0].guess, runnerUp: scored[1].guess, margin: scored[0].score - scored[1].score };
}

/** The guess moved by a key shift in semitones. */
export function shiftKey(key: KeyGuess, semitones: number): KeyGuess {
  return { tonic: (((key.tonic + semitones) % 12) + 12) % 12, mode: key.mode };
}

export function keyName(key: KeyGuess): string {
  return `${pitchClassName(key.tonic)} ${key.mode}`;
}
