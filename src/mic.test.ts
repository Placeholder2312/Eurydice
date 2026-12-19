import { describe, expect, it } from 'vitest';
import { FrameGate, type KeptFrame } from './mic';

const mids = (frames: KeptFrame[]) => frames.map((f) => f.midi);

describe('FrameGate', () => {
  it('holds back a run until it reaches 3 frames, then emits it and later frames', () => {
    const g = new FrameGate();
    expect(g.push(57, 0.1)).toEqual([]);
    expect(g.push(57, 0.15)).toEqual([]);
    expect(mids(g.push(57, 0.2))).toEqual([57, 57, 57]);
    expect(g.push(57, 0.25)).toEqual([{ midi: 57, t: 0.25 }]);
  });

  it('drops isolated runs shorter than 3 frames at a gap', () => {
    const g = new FrameGate();
    g.push(57, 0.1);
    g.push(57, 0.15);
    expect(g.push(null, 0.2)).toEqual([]);
    expect(g.push(57, 0.25)).toEqual([]);
    expect(g.push(57, 0.3)).toEqual([]);
    expect(mids(g.push(57, 0.35))).toEqual([57, 57, 57]);
  });

  it('rejects an unconfirmed octave jump', () => {
    const g = new FrameGate();
    g.push(57, 0.1);
    g.push(57, 0.15);
    g.push(57, 0.2);
    expect(g.push(69, 0.25)).toEqual([]);
    expect(mids(g.push(57.5, 0.3))).toEqual([57.5]);
    expect(mids(g.push(57.5, 0.35))).toEqual([57.5]);
  });

  it('keeps a jump only after the new note lasts the minimum run', () => {
    const g = new FrameGate();
    g.push(57, 0.1);
    g.push(57, 0.15);
    g.push(57, 0.2);
    expect(g.push(69, 0.25)).toEqual([]);
    expect(g.push(69, 0.3)).toEqual([]);
    expect(g.push(69, 0.35)).toEqual([
      { midi: 69, t: 0.25 },
      { midi: 69, t: 0.3 },
      { midi: 69, t: 0.35 },
    ]);
    expect(mids(g.push(69, 0.4))).toEqual([69]);
  });

  it('drops a two-frame spike far from the sung note', () => {
    const g = new FrameGate();
    g.push(57, 0.1);
    g.push(57, 0.15);
    g.push(57, 0.2);
    expect(g.push(66, 0.25)).toEqual([]);
    expect(g.push(66, 0.3)).toEqual([]);
    expect(g.push(57, 0.35)).toEqual([]);
  });
});
