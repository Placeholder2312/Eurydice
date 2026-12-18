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
const TOTAL_SEMITONES = NOTE_MAX - NOTE_MIN + 1;
const ORANGE = '#f08a1c';
const CYAN = '#38bdf8';
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export function drawRoll(canvas: HTMLCanvasElement, state: RollState) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w === 0 || h === 0) return;
  const dpr = window.devicePixelRatio || 1;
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

  const gutter = Math.min(GUTTER, w * 0.16);
  const graphW = w - gutter;

  // Visible pitch range shrinks with canvas height so each label stays readable.
  // At the default tall portrait size this is C2-C6 (all 49 semitones).
  const span = Math.max(12, Math.min(TOTAL_SEMITONES, Math.floor(h / 14)));
  const rowH = h / span;
  let lo = NOTE_MIN;
  if (span < TOTAL_SEMITONES) {
    let center = 60; // C4 when there is no guide yet
    const notes = state.analysis?.notes;
    if (notes && notes.length > 0) {
      let mn = Infinity;
      let mx = -Infinity;
      for (const n of notes) {
        if (n.midi < mn) mn = n.midi;
        if (n.midi > mx) mx = n.midi;
      }
      center = (mn + mx) / 2;
    }
    lo = Math.round(center - span / 2);
    lo = Math.max(NOTE_MIN, Math.min(NOTE_MAX - span + 1, lo));
  }
  const hi = lo + span - 1;

  const playheadX = gutter + graphW * PLAYHEAD;
  const pps = graphW / VISIBLE_SECONDS;
  const yOf = (midi: number) => (hi - midi + 0.5) * rowH;
  const xOf = (time: number) => playheadX + (time - state.currentTime) * pps;
  const tMin = state.currentTime - (playheadX - gutter) / pps;
  const tMax = state.currentTime + (w - playheadX) / pps;

  // Semitone rows and note labels
  const fontPx = Math.max(8, Math.min(12, rowH * 0.78));
  ctx.font = `600 ${fontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < span; i++) {
    const midi = hi - i;
    const y = i * rowH;
    const pc = ((midi % 12) + 12) % 12;
    if (BLACK_KEYS.has(pc) || pc === 0) {
      ctx.fillStyle = pc === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(255,255,255,0.022)';
      ctx.fillRect(gutter, y, graphW, rowH);
    }
    ctx.strokeStyle = pc === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(gutter, Math.round(y + rowH) + 0.5);
    ctx.lineTo(w, Math.round(y + rowH) + 0.5);
    ctx.stroke();
    ctx.fillStyle = pc === 0 ? '#f1f3f5' : '#8d97a5';
    ctx.fillText(midiToName(midi), gutter / 2, y + rowH / 2 + 0.5);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(gutter + 0.5, 0);
  ctx.lineTo(gutter + 0.5, h);
  ctx.stroke();

  // Guide notes (only the visible time window)
  ctx.save();
  ctx.beginPath();
  ctx.rect(gutter, 0, graphW, h);
  ctx.clip();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const notes = state.analysis?.notes ?? [];
  for (const note of notes) {
    if (note.start > tMax) break;
    if (note.end < tMin || note.midi < lo || note.midi > hi) continue;

    const x1 = Math.max(gutter - 4, xOf(note.start));
    const x2 = Math.min(w + 4, xOf(note.end));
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
      if (p.time < tMin - 0.2 || p.time > tMax + 0.2) continue;
      const px = xOf(p.time);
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
      const px = xOf(p.time);
      const py = yOf(p.midi);
      const gap = prev ? p.time - prev.time : 0;
      if (!started || gap > 0.3) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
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
