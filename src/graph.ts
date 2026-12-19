import type { Analysis } from './audio';
import type { NoteBlock } from './blocks';
import { MIC_GAP_SECONDS } from './mic';
import { SCALE_STEPS, type KeyGuess } from './key';
import { NOTE_MAX, NOTE_MIN, midiToName } from './note';

export interface MicPoint {
  time: number;
  midi: number;
  /** Semitone row assigned once when the frame arrives; never reassigned. */
  note: number;
}

export interface MicBar {
  start: number;
  end: number;
  note: number;
}

/**
 * Extends the live bars with one stored frame: same note with no gap continues
 * the growing last bar; a note change ends the previous bar at this frame's
 * time and starts a new bar in the new row. Earlier bars are left untouched.
 */
export function appendMicBar(bars: MicBar[], p: MicPoint) {
  const last = bars[bars.length - 1];
  if (last && p.time - last.end <= MIC_GAP_SECONDS) {
    if (last.note === p.note) {
      last.end = p.time;
      return;
    }
    if (p.time > last.end) last.end = p.time;
  }
  bars.push({ start: p.time, end: p.time, note: p.note });
}

export interface LoopRegion {
  /** Loop start in song seconds. */
  start: number;
  /** Loop end in song seconds, or null until B is set. */
  end: number | null;
  /** Whether the loop is currently switched on. */
  enabled: boolean;
}

export interface RollState {
  analysis: Analysis | null;
  currentTime: number;
  mic?: MicPoint[];
  micBars?: MicBar[];
  /** Semitones the guide is shifted by; applied when drawing, not to stored analysis. */
  keyShift?: number;
  loop?: LoopRegion | null;
  /** Key (already shifted by keyShift) whose scale rows are tinted; null or missing for none. */
  scale?: KeyGuess | null;
}

const GUTTER = 46;
const PLAYHEAD = 0.32;
const VISIBLE_SECONDS = 8;
const TOTAL_SEMITONES = NOTE_MAX - NOTE_MIN + 1;
const MAX_KEY_SHIFT = 12;
// Shifted guide pitch frames can sit half a semitone beyond the analysed range.
const GRAPH_NOTE_MIN = NOTE_MIN - MAX_KEY_SHIFT - 1;
const GRAPH_NOTE_MAX = NOTE_MAX + MAX_KEY_SHIFT + 1;
const ORANGE = '#f08a1c';
const CYAN = '#38bdf8';
const CYAN_BLOCK = 'rgba(56, 189, 248, 0.6)';
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

/** Pixels per second of song time, matching the drawing scale. */
export function pixelsPerSecond(canvas: HTMLCanvasElement): number {
  const w = canvas.clientWidth;
  const gutter = Math.min(GUTTER, w * 0.16);
  return (w - gutter) / VISIBLE_SECONDS;
}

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
  const notes = state.analysis?.notes ?? [];
  const keyShift = Math.max(-MAX_KEY_SHIFT, Math.min(MAX_KEY_SHIFT, Math.round(state.keyShift ?? 0)));
  const baseSpan = Math.max(12, Math.min(TOTAL_SEMITONES, Math.floor(h / 14)));
  let span = baseSpan;
  let lo = NOTE_MIN;

  if (keyShift === 0) {
    if (span < TOTAL_SEMITONES && notes.length > 0) {
      // Pick the pitch window that shows the most guide time, preferring a centred one on ties.
      const weights = new Float64Array(TOTAL_SEMITONES);
      let totalW = 0;
      let weighted = 0;
      for (const n of notes) {
        const idx = Math.max(0, Math.min(TOTAL_SEMITONES - 1, n.midi - NOTE_MIN));
        const w = Math.max(0.05, n.end - n.start);
        weights[idx] += w;
        totalW += w;
        weighted += w * idx;
      }
      const target = totalW > 0 ? weighted / totalW : TOTAL_SEMITONES / 2;
      const maxLo = NOTE_MAX - span + 1;
      let bestLo = NOTE_MIN;
      let bestW = -1;
      let bestDist = Infinity;
      let win = 0;
      for (let i = 0; i < span; i++) win += weights[i];
      for (let candidate = NOTE_MIN; candidate <= maxLo; candidate++) {
        const idx = candidate - NOTE_MIN;
        if (idx > 0) win += weights[idx + span - 1] - weights[idx - 1];
        const dist = Math.abs(idx - (target - span / 2));
        if (win > bestW + 1e-9 || (Math.abs(win - bestW) <= 1e-9 && dist < bestDist)) {
          bestW = win;
          bestLo = candidate;
          bestDist = dist;
        }
      }
      lo = bestLo;
    } else if (span < TOTAL_SEMITONES) {
      lo = Math.round(60 - span / 2);
      lo = Math.max(NOTE_MIN, Math.min(NOTE_MAX - span + 1, lo));
    }
  } else {
    // Shifted guide notes may leave the original C2-C6 window; include all of them
    // and extend the range when the shift pushes them past its edges.
    let gMin = Infinity;
    let gMax = -Infinity;
    let totalW = 0;
    let weighted = 0;
    for (const n of notes) {
      const midi = n.midi + keyShift;
      const w = Math.max(0.05, n.end - n.start);
      totalW += w;
      weighted += midi * w;
      gMin = Math.min(gMin, Math.floor(midi));
      gMax = Math.max(gMax, Math.ceil(midi));
      for (const p of n.curve) {
        const shifted = p.midi + keyShift;
        gMin = Math.min(gMin, Math.floor(shifted));
        gMax = Math.max(gMax, Math.ceil(shifted));
      }
    }
    if (notes.length > 0 && Number.isFinite(gMin) && Number.isFinite(gMax)) {
      gMin = Math.max(GRAPH_NOTE_MIN, gMin);
      gMax = Math.min(GRAPH_NOTE_MAX, gMax);
      const needSpan = gMax - gMin + 1;
      span = Math.min(GRAPH_NOTE_MAX - GRAPH_NOTE_MIN + 1, Math.max(baseSpan, needSpan));
      const target = totalW > 0 ? weighted / totalW : (gMin + gMax) / 2;
      const minLo = Math.max(GRAPH_NOTE_MIN, gMax - span + 1);
      const maxLo = Math.min(gMin, GRAPH_NOTE_MAX - span + 1);
      const centred = Math.round(target - (span - 1) / 2);
      lo = Math.max(minLo, Math.min(maxLo, centred));
    } else {
      lo = Math.round(60 - span / 2);
      lo = Math.max(NOTE_MIN, Math.min(NOTE_MAX - span + 1, lo));
    }
  }
  const rowH = h / span;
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
  const scaleSteps = state.scale ? new Set(SCALE_STEPS[state.scale.mode]) : null;
  const scaleTonic = state.scale?.tonic ?? 0;
  for (let i = 0; i < span; i++) {
    const midi = hi - i;
    const y = i * rowH;
    const pc = ((midi % 12) + 12) % 12;
    if (BLACK_KEYS.has(pc) || pc === 0) {
      ctx.fillStyle = pc === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(255,255,255,0.022)';
      ctx.fillRect(gutter, y, graphW, rowH);
    }
    if (scaleSteps) {
      const step = (pc - scaleTonic + 12) % 12;
      if (scaleSteps.has(step)) {
        ctx.fillStyle = step === 0 ? 'rgba(240, 138, 28, 0.17)' : 'rgba(240, 138, 28, 0.07)';
        ctx.fillRect(gutter, y, graphW, rowH);
      }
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

  // Note blocks (guide orange, live mic cyan), only in the visible time window
  ctx.save();
  ctx.beginPath();
  ctx.rect(gutter, 0, graphW, h);
  ctx.clip();

  // Loop region sits behind the notes so it never hides pitch information.
  const loop = state.loop;
  if (loop && loop.end !== null && loop.end > loop.start) {
    const loopX1 = xOf(loop.start);
    const loopX2 = xOf(loop.end);
    ctx.fillStyle = loop.enabled ? 'rgba(240, 138, 28, 0.11)' : 'rgba(232, 234, 237, 0.055)';
    ctx.fillRect(loopX1, 0, loopX2 - loopX1, h);
  }

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const barH = Math.max(3, rowH * 0.72);
  const barRadius = Math.min(3, rowH * 0.2);
  const paintBlocks = (blocks: NoteBlock[], fill: string, line: string, lineWidth: number, shift: number) => {
    for (const block of blocks) {
      if (block.start > tMax) break;
      const midi = block.midi + shift;
      if (block.end < tMin || midi < lo || midi > hi) continue;

      const x1 = Math.max(gutter - 4, xOf(block.start));
      const x2 = Math.min(w + 4, xOf(block.end));
      const yc = yOf(midi);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(x1, yc - barH / 2, Math.max(1, x2 - x1), barH, barRadius);
      ctx.fill();

      ctx.strokeStyle = line;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      let started = false;
      for (const p of block.curve) {
        if (p.time < tMin - 0.2 || p.time > tMax + 0.2) continue;
        const px = xOf(p.time);
        const py = yOf(p.midi + shift);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    }
  };

  paintBlocks(notes, ORANGE, '#fff4e0', 2, keyShift);

  // Live mic bars: one rounded bar per frame's stored semitone row, never regrouped.
  ctx.fillStyle = CYAN_BLOCK;
  for (const bar of state.micBars ?? []) {
    if (bar.start > tMax) break;
    if (bar.end < tMin || bar.note < lo || bar.note > hi) continue;
    const x1 = Math.max(gutter - 4, xOf(bar.start));
    const x2 = Math.min(w + 4, xOf(bar.end));
    const yc = yOf(bar.note);
    ctx.beginPath();
    ctx.roundRect(x1, yc - barH / 2, Math.max(1, x2 - x1), barH, barRadius);
    ctx.fill();
  }

  // Live mic pitch line (raw detected frames)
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
      if (!started || gap > MIC_GAP_SECONDS) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
      prev = p;
    }
    ctx.stroke();
  }

  if (loop) {
    const boundary = (x: number, dashed: boolean) => {
      ctx.save();
      ctx.strokeStyle = loop.enabled ? 'rgba(240, 138, 28, 0.78)' : 'rgba(232, 234, 237, 0.36)';
      ctx.lineWidth = 1.5;
      if (dashed) ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.restore();
    };
    boundary(xOf(loop.start), loop.end === null);
    if (loop.end !== null && loop.end > loop.start) boundary(xOf(loop.end), false);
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
