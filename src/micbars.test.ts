import { describe, expect, it } from 'vitest';
import { appendMicBar, type MicBar, type MicPoint } from './graph';
import { MIC_GAP_SECONDS } from './mic';

const frame = (time: number, midi: number): MicPoint => ({ time, midi, note: Math.round(midi) });

function barsOf(frames: MicPoint[]): MicBar[] {
  const bars: MicBar[] = [];
  for (const f of frames) appendMicBar(bars, f);
  return bars;
}

describe('appendMicBar', () => {
  it('extends only the last bar for the same stored note and freezes earlier bars', () => {
    const frames = [
      frame(0.1, 56.8),
      frame(0.15, 57.1),
      frame(0.2, 58.4),
      frame(0.25, 58.1),
    ];
    const bars = barsOf(frames);
    expect(bars).toEqual([{ start: 0.1, end: 0.2, note: 57 }, { start: 0.2, end: 0.25, note: 58 }]);
    const frozen = JSON.stringify(bars[0]);
    appendMicBar(bars, frame(0.3, 58.0));
    expect(bars[0]).toEqual({ start: 0.1, end: 0.2, note: 57 });
    expect(JSON.stringify(bars[0])).toBe(frozen);
    expect(bars[1]).toEqual({ start: 0.2, end: 0.3, note: 58 });
  });

  it('ends the previous bar at the frame time when the note changes', () => {
    const bars = barsOf([frame(0.1, 57), frame(0.15, 57), frame(0.2, 58)]);
    expect(bars).toEqual([{ start: 0.1, end: 0.2, note: 57 }, { start: 0.2, end: 0.2, note: 58 }]);
  });

  it('splits same-note bars across a gap longer than MIC_GAP_SECONDS', () => {
    const gap = MIC_GAP_SECONDS + 0.01;
    const bars = barsOf([frame(0.1, 57), frame(0.1 + gap, 57)]);
    expect(bars).toEqual([
      { start: 0.1, end: 0.1, note: 57 },
      { start: 0.1 + gap, end: 0.1 + gap, note: 57 },
    ]);
  });

  it('keeps stored notes and earlier bars when a new take truncates frames from T', () => {
    const frames = [frame(0.1, 57), frame(0.2, 57), frame(0.3, 58), frame(0.4, 58), frame(0.5, 58)];
    const before = barsOf(frames);
    const kept = frames.filter((p) => p.time < 0.35);
    const after = barsOf(kept);
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual({ start: 0.3, end: 0.3, note: 58 });
    expect(kept.map((p) => p.note)).toEqual([57, 57, 58]);
  });
});
