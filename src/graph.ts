import type { Analysis } from './audio';
import { NOTE_MAX, NOTE_MIN, midiToName } from './note';

export interface MicPoint {
  time: number;
  midi: number;
}

export interface RollState {
  analysis: Analysis | null;
  currentTime: number;
  mic?: MicPoint[];
}

const GUTTER = 46;
const PLAYHEAD = 0.32;
const VISIBLE_SECONDS = 8;
const ORANGE = '#f08a1c';
const CYAN = '#38bdf8';
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export function drawRoll(canvas: HTMLCanvasElement, state: RollState) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w === 0 || h === 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const count = NOTE_MAX - NOTE_MIN + 1;
  const rowH = h / count;
  const graphW = w - GUTTER;
  const playheadX = GUTTER + graphW * PLAYHEAD;
  const pps = graphW / VISIBLE_SECONDS;
  const yOf = (midi: number) => (NOTE_MAX - midi + 0.5) * rowH;
  const xOf = (time: number) => playheadX + (time - state.currentTime) * pps;

  // Semitone rows and labels (linear MIDI pitch, C6 at the top)
  ctx.font = `600 ${Math.max(7, Math.min(11, rowH * 0.82))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < count; i++) {
    const midi = NOTE_MAX - i;
    const y = i * rowH;
    const pc = ((midi % 12) + 12) % 12;
    if (BLACK_KEYS.has(pc) || pc === 0) {
      ctx.fillStyle = pc === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(255,255,255,0.022)';
      ctx.fillRect(GUTTER, y, graphW, rowH);
    }
    ctx.strokeStyle = pc === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(GUTTER, Math.round(y + rowH) + 0.5);
    ctx.lineTo(w, Math.round(y + rowH) + 0.5);
    ctx.stroke();
    ctx.fillStyle = pc === 0 ? '#f1f3f5' : '#8d97a5';
    ctx.fillText(midiToName(midi), GUTTER / 2, y + rowH / 2 + 0.5);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(GUTTER + 0.5, 0);
  ctx.lineTo(GUTTER + 0.5, h);
  ctx.stroke();

  // Guide notes
  ctx.save();
  ctx.beginPath();
  ctx.rect(GUTTER, 0, graphW, h);
  ctx.clip();
  const notes = state.analysis?.notes ?? [];
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const note of notes) {
    const x1 = xOf(note.start);
    const x2 = xOf(note.end);
    if (x2 < GUTTER - 4 || x1 > w + 4) continue;

    const yc = yOf(note.midi);
    const bh = Math.max(3, rowH * 0.72);
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.roundRect(x1, yc - bh / 2, Math.max(1, x2 - x1), bh, Math.min(3, rowH * 0.2));
    ctx.fill();

    ctx.strokeStyle = '#fff4e0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (const p of note.curve) {
      const px = xOf(p.time);
      if (px < GUTTER - 40 || px > w + 40) continue;
      const py = yOf(p.midi);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
  }

  // Live mic overlay
  const mic = state.mic ?? [];
  if (mic.length > 0) {
    ctx.strokeStyle = CYAN;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    let started = false;
    let prev: MicPoint | null = null;
    for (const p of mic) {
      const gap = prev ? p.time - prev.time : 0;
      if (!started || gap > 0.3) {
        ctx.moveTo(xOf(p.time), yOf(p.midi));
        started = true;
      } else {
        ctx.lineTo(xOf(p.time), yOf(p.midi));
      }
      prev = p;
    }
    ctx.stroke();
  }
  ctx.restore();

  // Fixed playhead
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(playheadX, 0);
  ctx.lineTo(playheadX, h);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.moveTo(playheadX - 5, 0);
  ctx.lineTo(playheadX + 5, 0);
  ctx.lineTo(playheadX, 7);
  ctx.closePath();
  ctx.fill();
}
