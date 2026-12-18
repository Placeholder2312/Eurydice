import { NOTE_MAX, NOTE_MIN, hzToMidi } from './note';
import { detectPitch } from './pitch';

export interface GuideCurvePoint {
  time: number;
  midi: number;
}

export interface GuideNote {
  start: number;
  end: number;
  midi: number;
  curve: GuideCurvePoint[];
}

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

  const hopTime = HOP / SAMPLE_RATE;
  const notes: GuideNote[] = [];
  let cur: { start: number; end: number; sum: number; count: number; curve: GuideCurvePoint[] } | null = null;

  const close = () => {
    if (cur && cur.curve.length >= 3) {
      notes.push({ start: cur.start, end: cur.end, midi: Math.round(cur.sum / cur.count), curve: cur.curve });
    }
    cur = null;
  };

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

    const time = (offset + FRAME / 2) / SAMPLE_RATE;
    if (!cur || time - cur.end > hopTime * 2.5 || Math.abs(midi - cur.curve[cur.curve.length - 1].midi) > 0.8) {
      close();
      cur = {
        start: time - hopTime / 2,
        end: time + hopTime / 2,
        sum: midi,
        count: 1,
        curve: [{ time, midi }],
      };
    } else {
      cur.end = time + hopTime / 2;
      cur.sum += midi;
      cur.count++;
      cur.curve.push({ time, midi });
    }
  }
  close();

  return { duration: buffer.duration, notes };
}
