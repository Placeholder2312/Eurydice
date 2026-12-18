import { describe, expect, it } from 'vitest';
import { hzToMidi, midiToHz, midiToName } from './note';

describe('note math', () => {
  it('maps A4 (440 Hz) to MIDI 69', () => {
    expect(hzToMidi(440)).toBeCloseTo(69, 6);
    expect(midiToHz(69)).toBeCloseTo(440, 6);
    expect(midiToName(69)).toBe('A4');
  });

  it('maps C3 (130.81 Hz) to MIDI 48', () => {
    expect(hzToMidi(130.81)).toBeCloseTo(48, 2);
    expect(midiToHz(48)).toBeCloseTo(130.81, 2);
    expect(midiToName(48)).toBe('C3');
  });

  it('maps G#2 (103.83 Hz) to MIDI 44', () => {
    expect(hzToMidi(103.83)).toBeCloseTo(44, 2);
    expect(midiToHz(44)).toBeCloseTo(103.83, 2);
    expect(midiToName(44)).toBe('G#2');
  });
});
