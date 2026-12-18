import './style.css';
import { createElement as icon, FileAudio } from 'lucide';
import { analyzeGuide, decodeMp3, type Analysis } from './audio';
import { drawRoll } from './graph';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('roll');
const stage = $('stage');
const hint = $('hint');
const statusEl = $('status');
const guideInput = $<HTMLInputElement>('guide-input');
const guideLabel = $('guide-label');

guideLabel.prepend(icon(FileAudio));

const ctx = new AudioContext();

let analysis: Analysis | null = null;
let currentTime = 0;

function setStatus(text: string) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
}

function render() {
  drawRoll(canvas, { analysis, currentTime });
}

new ResizeObserver(render).observe(stage);

guideInput.addEventListener('change', async () => {
  const file = guideInput.files?.[0];
  if (!file) return;
  hint.hidden = true;
  analysis = null;
  currentTime = 0;
  guideLabel.classList.add('active');
  setStatus(`Analyzing ${file.name}…`);
  render();
  try {
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const buffer = await decodeMp3(ctx, await file.arrayBuffer());
    analysis = await analyzeGuide(buffer);
    setStatus(`${file.name} · ${analysis.notes.length} notes · C2–C6`);
  } catch (err) {
    console.error(err);
    hint.hidden = false;
    setStatus('Could not analyze that file.');
  }
  render();
});

render();
