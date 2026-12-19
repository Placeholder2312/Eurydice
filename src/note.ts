export const A4_MIDI = 69;
export const A4_HZ = 440;

/** Lowest and highest MIDI notes drawn on the roll: C2 to C6. */
export const NOTE_MIN = 36;
export const NOTE_MAX = 84;

export function hzToMidi(hz: number): number {
  return A4_MIDI + 12 * Math.log2(hz / A4_HZ);
}

export function midiToHz(midi: number): number {
  return A4_HZ * 2 ** ((midi - A4_MIDI) / 12);
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(midi: number): string {
  const m = Math.round(midi);
  const pitchClass = ((m % 12) + 12) % 12;
  const octave = Math.floor(m / 12) - 1;
  return `${NAMES[pitchClass]}${octave}`;
}

export function pitchClassName(pitchClass: number): string {
  return NAMES[((Math.round(pitchClass) % 12) + 12) % 12];
}
