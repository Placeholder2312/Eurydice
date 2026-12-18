import { NOTE_MAX, NOTE_MIN, hzToMidi } from './note';
import { detectPitch } from './pitch';
import { FrameGate, MIC_MIN_CLARITY, MIC_MIN_RMS } from './mic';

declare const sampleRate: number;
declare const currentFrame: number;
declare const currentTime: number;

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

const FRAME = 2048;
const HOP = 512;
const QUANTUM = 128;

/**
 * Runs the same YIN detector as the guide analysis on decimated mic frames, then
 * rejects bad frames (clarity/RMS floor, FrameGate: octave jumps, short runs).
 * Kept frames are posted with the AudioContext time of the frame centre.
 */
class PitchProcessor extends AudioWorkletProcessor {
  private factor = Math.max(1, Math.round(sampleRate / 11025));
  private rate = sampleRate / this.factor;
  private buffer = new Float32Array(FRAME + 512);
  private length = 0;
  private count = 0;
  private sum = 0;
  private gate = new FrameGate();

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0]?.[0];
    if (input) {
      for (let i = 0; i < input.length; i++) {
        this.sum += input[i];
        if (++this.count >= this.factor) {
          if (this.length < this.buffer.length) this.buffer[this.length++] = this.sum / this.factor;
          this.sum = 0;
          this.count = 0;
        }
      }
    }

    const frameNow = typeof currentFrame === 'number' ? currentFrame : Math.round(currentTime * sampleRate);
    const newest = (frameNow + (input ? input.length : QUANTUM)) / sampleRate;
    while (this.length >= FRAME) {
      const t = newest - (this.length - FRAME) / this.rate - FRAME / 2 / this.rate;
      const frame = this.buffer.subarray(0, FRAME);
      const p = detectPitch(frame, this.rate);
      let midi: number | null = null;
      if (p && p.clarity >= MIC_MIN_CLARITY) {
        let energy = 0;
        for (let i = 0; i < FRAME; i++) energy += frame[i] * frame[i];
        const rms = Math.sqrt(energy / FRAME);
        const m = hzToMidi(p.freq);
        if (rms >= MIC_MIN_RMS && m >= NOTE_MIN - 1 && m <= NOTE_MAX + 1) midi = m;
      }
      for (const kept of this.gate.push(midi, t)) this.port.postMessage(kept);
      this.buffer.copyWithin(0, HOP, this.length);
      this.length -= HOP;
    }

    // The node feeds a muted gain so the graph pulls it; this output stays silent.
    const out = outputs[0]?.[0];
    if (out) out.fill(0);
    return true;
  }
}

registerProcessor('pitch-processor', PitchProcessor);
