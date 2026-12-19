/**
 * Live-microphone frame gating thresholds — the one place to tune them.
 * Bad frames are rejected outright; pitch values are never smoothed or interpolated.
 */

/** YIN clarity a live frame needs (raised from the detector's 0.5 floor to skip noisy/aperiodic frames). */
export const MIC_MIN_CLARITY = 0.8;

/** Linear RMS floor (~-36 dBFS) below which a live frame counts as silence/background hiss. */
export const MIC_MIN_RMS = 0.015;

/** Jump from the previous accepted frame treated as a possible harmonic/noise spike until confirmed. */
export const MIC_OCTAVE_JUMP_SEMITONES = 5;

/** The next frame must stay within this many semitones of a jump to confirm it was a real note change. */
export const MIC_OCTAVE_CONFIRM_SEMITONES = 2;

/** Accepted frames a voiced run needs before any of them are kept; shorter isolated runs are dropped as blips. */
export const MIC_MIN_RUN_FRAMES = 3;

/** Gap in song time between kept frames that breaks the live line and live bars (~2.5 frame hops). */
export const MIC_GAP_SECONDS = 0.12;

export interface KeptFrame {
  midi: number;
  t: number;
}

/**
 * Sequence gating for live frames that already passed clarity/RMS/range checks:
 * rejects unconfirmed octave jumps and short isolated runs. Emits frames in order.
 */
export class FrameGate {
  private prev: number | null = null;
  private pending: KeptFrame | null = null;
  private run: KeptFrame[] = [];
  private posted = 0;

  /** Feed one frame (null = unvoiced/gap); returns frames ready to keep. */
  push(midi: number | null, t: number): KeptFrame[] {
    if (midi === null) {
      this.prev = null;
      this.pending = null;
      this.run = [];
      this.posted = 0;
      return [];
    }
    const out: KeptFrame[] = [];
    if (this.pending) {
      const held = this.pending;
      this.pending = null;
      const jumped = this.prev !== null && Math.abs(held.midi - this.prev) >= MIC_OCTAVE_JUMP_SEMITONES;
      if (!jumped || Math.abs(midi - held.midi) <= MIC_OCTAVE_CONFIRM_SEMITONES) {
        if (jumped) {
          // A confirmed jump starts a new run that must earn its own minimum length,
          // so a short spike far from the sung note is never drawn.
          this.run = [];
          this.posted = 0;
        }
        this.accept(held, out);
      }
    }
    if (this.prev !== null && Math.abs(midi - this.prev) >= MIC_OCTAVE_JUMP_SEMITONES) {
      this.pending = { midi, t };
    } else {
      this.accept({ midi, t }, out);
    }
    return out;
  }

  private accept(frame: KeptFrame, out: KeptFrame[]) {
    this.prev = frame.midi;
    this.run.push(frame);
    if (this.run.length >= MIC_MIN_RUN_FRAMES) {
      while (this.posted < this.run.length) out.push(this.run[this.posted++]);
    }
  }
}
