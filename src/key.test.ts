import { describe, expect, it } from 'vitest';
import type { NoteBlock } from './blocks';
import { detectKey, keyName, shiftKey } from './key';

const HOP = 0.05;

/** Pitch frames for one held note. */
function frames(midi: number, start: number, seconds: number) {
  return Array.from({ length: Math.round(seconds / HOP) }, (_, i) => ({ time: start + i * HOP, midi }));
}

/** One block per [midi, seconds] pair, laid end to end, with a raw pitch frame every HOP. */
function melody(parts: [number, number][]): NoteBlock[] {
  let t = 0;
  return parts.map(([midi, seconds]) => {
    const block: NoteBlock = { start: t, end: t + seconds, midi, curve: frames(midi, t, seconds) };
    t += seconds;
    return block;
  });
}

// C major scale degrees (C D E F G A B) with the tonic and fifth held longest.
const cMajor: [number, number][] = [
  [60, 2], [62, 1], [64, 1.5], [65, 1], [67, 2], [69, 1], [71, 0.7], [72, 1.5],
];
// A natural minor (A B C D E F G) with the tonic and fifth held longest.
const aMinor: [number, number][] = [
  [57, 2.5], [59, 1], [60, 1], [62, 1.2], [64, 2], [65, 1], [67, 0.8], [69, 1.5],
];

describe('detectKey', () => {
  it('finds C major from a C major melody', () => {
    const est = detectKey(melody(cMajor), HOP);
    expect(est && keyName(est.best)).toBe('C major');
  });

  it('finds A minor from an A minor melody', () => {
    const est = detectKey(melody(aMinor), HOP);
    expect(est && keyName(est.best)).toBe('A minor');
  });

  it('puts the relative major or minor in the runner-up slot for C major', () => {
    const est = detectKey(melody(cMajor), HOP);
    expect(est && keyName(est.runnerUp)).toMatch(/^(A minor|G major|F major)$/);
  });

  it('moves the tonic up with a transposed melody', () => {
    const up2 = cMajor.map(([m, s]) => [m + 2, s] as [number, number]);
    const est = detectKey(melody(up2), HOP);
    expect(est && keyName(est.best)).toBe('D major');
  });

  it('still finds the key when the analysis merged every note into one block', () => {
    const merged = melody(cMajor);
    const one: NoteBlock = {
      start: merged[0].start,
      end: merged[merged.length - 1].end,
      midi: 66,
      curve: merged.flatMap((b) => b.curve),
    };
    const est = detectKey([one], HOP);
    expect(est && keyName(est.best)).toBe('C major');
  });

  it('returns null for a single held note or too little melody', () => {
    expect(detectKey(melody([[60, 30]]), HOP)).toBeNull();
    expect(detectKey(melody([[60, 1], [62, 1], [64, 1]]), HOP)).toBeNull();
    expect(detectKey([], HOP)).toBeNull();
  });

  it('shifts a key by semitones, wrapping around the octave', () => {
    expect(keyName(shiftKey({ tonic: 10, mode: 'minor' }, 3))).toBe('C# minor');
    expect(keyName(shiftKey({ tonic: 0, mode: 'major' }, -1))).toBe('B major');
  });
});
