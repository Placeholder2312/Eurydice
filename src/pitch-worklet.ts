import { NOTE_MAX, NOTE_MIN, hzToMidi } from './note';
import { detectPitch } from './pitch';

declare const sampleRate: number;

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

const FRAME = 2048;
const HOP = 512;

/** Runs the same YIN detector as the guide analysis, decimated to ~11 kHz. */
class PitchProcessor extends AudioWorkletProcessor {
  private factor = Math.max(1, Math.round(sampleRate / 11025));
  private rate = sampleRate / this.factor;
  private buffer = new Float32Array(FRAME + 512);
  private length = 0;
  private count = 0;
  private sum = 0;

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

    while (this.length >= FRAME) {
      const p = detectPitch(this.buffer.subarray(0, FRAME), this.rate);
      if (p) {
        const midi = hzToMidi(p.freq);
        if (midi >= NOTE_MIN - 1 && midi <= NOTE_MAX + 1) {
          this.port.postMessage({ midi });
        }
      }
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
