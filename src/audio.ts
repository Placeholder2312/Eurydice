import { buildBlocks, type NoteBlock, type PitchFrame } from './blocks';
import { NOTE_MAX, NOTE_MIN, hzToMidi } from './note';
import { detectPitch } from './pitch';

export type GuideCurvePoint = PitchFrame;
export type GuideNote = NoteBlock;

export interface Analysis {
  duration: number;
  notes: GuideNote[];
}

/** Analysis runs at a lower rate to keep offline YIN fast enough on phones. */
const SAMPLE_RATE = 11025;
const FRAME = 2048;
const HOP = 512;
const MIN_CLARITY = 0.6;
const FRAMES_PER_YIELD = 12;

/** Seconds between consecutive guide pitch frames. */
export const GUIDE_HOP_SECONDS = HOP / SAMPLE_RATE;

export async function decodeMp3(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return ctx.decodeAudioData(data);
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function analyzeGuide(buffer: AudioBuffer, cancelled?: () => boolean): Promise<Analysis | null> {
  const length = Math.max(1, Math.ceil(buffer.duration * SAMPLE_RATE));
  const offline = new OfflineAudioContext(1, length, SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  if (cancelled?.()) return null;
  const samples = rendered.getChannelData(0);

  const hopTime = GUIDE_HOP_SECONDS;
  const frames: GuideCurvePoint[] = [];

  let pending = 0;
  for (let offset = 0; offset + FRAME <= samples.length; offset += HOP) {
    if (++pending >= FRAMES_PER_YIELD) {
      pending = 0;
      await yieldToMain();
      if (cancelled?.()) return null;
    }
    const p = detectPitch(samples.subarray(offset, offset + FRAME), SAMPLE_RATE);
    if (!p || p.clarity < MIN_CLARITY) continue;
    const midi = hzToMidi(p.freq);
    if (midi < NOTE_MIN - 0.5 || midi > NOTE_MAX + 0.5) continue;
    frames.push({ time: (offset + FRAME / 2) / SAMPLE_RATE, midi });
  }

  const notes = buildBlocks(frames, hopTime, 3);
  return { duration: buffer.duration, notes };
}
