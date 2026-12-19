export interface PitchFrame {
  time: number;
  midi: number;
}

export interface NoteBlock {
  start: number;
  end: number;
  midi: number;
  curve: PitchFrame[];
}

const GAP_HOPS = 2.5;
const PITCH_TOLERANCE = 0.8;
/** A frame this far from the block's running mean starts a new block, so slow slides between notes can't chain into one bar. */
const DRIFT_TOLERANCE = 0.9;

/**
 * Turns pitch frames (in time order, one per hop) into semitone-snapped note blocks.
 * A new block starts on a pitch change over 0.8 semitones, a drift over 0.9 semitones
 * from the block's mean, or a gap over 2.5 hops;
 * runs with fewer than `minFrames` frames are dropped. The curve keeps the raw pitches.
 */
export function buildBlocks(frames: PitchFrame[], hopSeconds: number, minFrames: number): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let cur: { start: number; end: number; sum: number; count: number; curve: PitchFrame[] } | null = null;

  const close = () => {
    if (cur && cur.curve.length >= minFrames) {
      blocks.push({ start: cur.start, end: cur.end, midi: Math.round(cur.sum / cur.count), curve: cur.curve });
    }
    cur = null;
  };

  for (const f of frames) {
    if (
      !cur ||
      f.time - cur.end > hopSeconds * GAP_HOPS ||
      Math.abs(f.midi - cur.curve[cur.curve.length - 1].midi) > PITCH_TOLERANCE ||
      Math.abs(f.midi - cur.sum / cur.count) > DRIFT_TOLERANCE
    ) {
      close();
      cur = { start: f.time - hopSeconds / 2, end: f.time + hopSeconds / 2, sum: f.midi, count: 1, curve: [f] };
    } else {
      cur.end = f.time + hopSeconds / 2;
      cur.sum += f.midi;
      cur.count++;
      cur.curve.push(f);
    }
  }
  close();
  return blocks;
}
