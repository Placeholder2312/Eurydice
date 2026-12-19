import { describe, expect, it } from 'vitest';
import { buildBlocks, type PitchFrame } from './blocks';

const HOP = 0.0464;

function seq(values: number[], start = 0): PitchFrame[] {
  return values.map((midi, i) => ({ time: start + i * HOP, midi }));
}

const steady = (midi: number, n: number) => Array.from({ length: n }, () => midi);

/** The block builder as it was before the drift rule, kept to prove ordinary input is unchanged. */
function previousBuildBlocks(frames: PitchFrame[], minFrames: number) {
  const out: { midi: number; count: number }[] = [];
  let cur: { sum: number; count: number; last: number; end: number } | null = null;
  const close = () => {
    if (cur && cur.count >= minFrames) out.push({ midi: Math.round(cur.sum / cur.count), count: cur.count });
    cur = null;
  };
  for (const f of frames) {
    if (!cur || f.time - cur.end > HOP * 2.5 || Math.abs(f.midi - cur.last) > 0.8) {
      close();
      cur = { sum: f.midi, count: 1, last: f.midi, end: f.time + HOP / 2 };
    } else {
      cur.sum += f.midi;
      cur.count++;
      cur.last = f.midi;
      cur.end = f.time + HOP / 2;
    }
  }
  close();
  return out;
}

const summary = (frames: PitchFrame[]) => buildBlocks(frames, HOP, 3).map((b) => ({ midi: b.midi, count: b.curve.length }));

describe('buildBlocks', () => {
  it('keeps a steady note with ±0.5 semitone vibrato as one block', () => {
    const vib = Array.from({ length: 60 }, (_, i) => 60 + 0.5 * Math.sin((2 * Math.PI * 5.5 * i * HOP)));
    expect(summary(seq(vib))).toEqual([{ midi: 60, count: 60 }]);
  });

  it('splits two notes joined by a slide that moves under 0.8 semitones per frame', () => {
    const slide = [...steady(60, 20), 60.5, 61, 61.5, 62, ...steady(62, 20)];
    const blocks = summary(seq(slide));
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks[0].midi).toBe(60);
    expect(blocks[blocks.length - 1].midi).toBe(62);
  });

  it('splits a one-semitone slide too', () => {
    const slide = [...steady(60, 20), 60.25, 60.5, 60.75, 61, ...steady(61, 20)];
    const blocks = summary(seq(slide));
    expect(blocks[0].midi).toBe(60);
    expect(blocks[blocks.length - 1].midi).toBe(61);
  });

  it.each([
    ['hard steps', [...steady(60, 10), ...steady(62, 10), ...steady(65, 10)]],
    ['a gap', [...steady(60, 10)]],
    ['small wobble', Array.from({ length: 40 }, (_, i) => 57 + (i % 2 ? 0.3 : -0.3))],
  ])('gives the same blocks as before for %s', (_name, values) => {
    const frames = seq(values);
    expect(summary(frames)).toEqual(previousBuildBlocks(frames, 3));
  });

  it('gives the same blocks as before across a gap', () => {
    const frames = [...seq(steady(60, 10)), ...seq(steady(60, 10), 10 * HOP + 0.5)];
    expect(summary(frames)).toEqual(previousBuildBlocks(frames, 3));
  });
});
