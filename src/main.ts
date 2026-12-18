import './style.css';
import {
  createElement as icon,
  FileAudio,
  Music,
  Pause,
  Play,
  SkipBack,
  type IconNode,
} from 'lucide';
import { analyzeGuide, decodeMp3, type Analysis } from './audio';
import { drawRoll } from './graph';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('roll');
const stage = $('stage');
const hint = $('hint');
const statusEl = $('status');
const guideInput = $<HTMLInputElement>('guide-input');
const backingInput = $<HTMLInputElement>('backing-input');
const guideLabel = $('guide-label');
const backingLabel = $('backing-label');
const playBtn = $<HTMLButtonElement>('play');
const rewindBtn = $<HTMLButtonElement>('rewind');

guideLabel.prepend(icon(FileAudio));
backingLabel.prepend(icon(Music));

let ctx: AudioContext | null = null;

function getCtx(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

function unlockAudio() {
  const c = getCtx();
  if (c.state === 'suspended') c.resume().catch(() => {});
}

let analysis: Analysis | null = null;
let guideBuffer: AudioBuffer | null = null;
let backingBuffer: AudioBuffer | null = null;
let guideJob = 0;
let duration = 0;
let offset = 0; // song position at last pause / seek
let startedAt = 0; // AudioContext time that corresponds to `offset`
let playing = false;
let sources: AudioBufferSourceNode[] = [];
let raf = 0;

function songTime(): number {
  if (!playing || !ctx) return offset;
  return Math.max(0, Math.min(duration, ctx.currentTime - startedAt + offset));
}

function setStatus(text: string) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
}

function render() {
  drawRoll(canvas, { analysis, currentTime: songTime(), mic: [] });
}

function setIcon(btn: HTMLButtonElement, node: IconNode) {
  const holder = btn.querySelector('.ico');
  if (holder) holder.replaceChildren(icon(node));
}

function updateControls() {
  setIcon(playBtn, playing ? Pause : Play);
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
}

new ResizeObserver(render).observe(stage);
window.addEventListener('resize', render);
window.addEventListener('orientationchange', render);

function stopSources() {
  for (const s of sources) {
    try {
      s.stop();
    } catch {
      // already stopped
    }
    s.disconnect();
  }
  sources = [];
}

function startPlayback() {
  if (!guideBuffer && !backingBuffer) return;
  const c = getCtx();
  if (offset >= duration - 0.03) offset = 0;
  stopSources();
  const when = c.currentTime + 0.08;
  startedAt = when;
  playing = true;
  const at = offset;
  for (const buffer of [guideBuffer, backingBuffer]) {
    if (!buffer) continue;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.connect(c.destination);
    src.start(when, at);
    sources.push(src);
  }
  updateControls();
  startLoop();
}

function pause() {
  if (!playing) return;
  offset = songTime();
  stopSources();
  playing = false;
  updateControls();
  render();
}

function finish() {
  stopSources();
  playing = false;
  offset = 0;
  updateControls();
}

function frame() {
  raf = 0;
  if (playing && songTime() >= duration) finish();
  render();
  if (playing) raf = requestAnimationFrame(frame);
}

function startLoop() {
  if (!raf) raf = requestAnimationFrame(frame);
}

function stopPlayback() {
  stopSources();
  playing = false;
  offset = 0;
  updateControls();
}

function rewind() {
  const wasPlaying = playing;
  stopSources();
  playing = false;
  offset = 0;
  updateControls();
  if (wasPlaying) startPlayback();
  else render();
}

async function togglePlay() {
  if (playing) {
    pause();
    return;
  }
  if (!guideBuffer && !backingBuffer) {
    setStatus('Pick a guide MP3 first.');
    return;
  }
  const c = getCtx();
  try {
    await c.resume();
  } catch {
    // keep going; playback will stay silent until the browser allows audio
  }
  startPlayback();
}

playBtn.addEventListener('click', () => void togglePlay());
rewindBtn.addEventListener('click', rewind);

window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  const tag = t?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return;
  if (e.code === 'Space') {
    if (tag === 'BUTTON') return;
    e.preventDefault();
    void togglePlay();
  } else if (e.code === 'Home') {
    e.preventDefault();
    rewind();
  }
});

async function setGuide(name: string, blob: Blob) {
  stopPlayback();
  guideBuffer = null;
  analysis = null;
  duration = backingBuffer?.duration ?? 0;
  guideLabel.classList.add('active');
  hint.hidden = true;
  const job = ++guideJob;
  setStatus(`Analyzing ${name}…`);
  render();
  try {
    const buffer = await decodeMp3(getCtx(), await blob.arrayBuffer());
    if (job !== guideJob) return;
    const result = await analyzeGuide(buffer, () => job !== guideJob);
    if (!result || job !== guideJob) return;
    guideBuffer = buffer;
    analysis = result;
    duration = Math.max(buffer.duration, backingBuffer?.duration ?? 0);
    setStatus(`${name} · ${result.notes.length} notes · C2–C6`);
  } catch (err) {
    if (job !== guideJob) return;
    console.error(err);
    guideLabel.classList.remove('active');
    setStatus(`Could not analyze “${name}”. Try another audio file.`);
  }
  render();
}

async function setBacking(name: string, blob: Blob) {
  stopPlayback();
  backingBuffer = null;
  duration = guideBuffer?.duration ?? 0;
  backingLabel.classList.add('active');
  setStatus(`Loading ${name}…`);
  render();
  try {
    const buffer = await decodeMp3(getCtx(), await blob.arrayBuffer());
    backingBuffer = buffer;
    duration = Math.max(guideBuffer?.duration ?? 0, buffer.duration);
    setStatus(`Backing: ${name}`);
  } catch (err) {
    console.error(err);
    backingLabel.classList.remove('active');
    setStatus(`Could not read “${name}”. Try another audio file.`);
  }
  render();
}

guideInput.addEventListener('change', () => {
  const file = guideInput.files?.[0];
  guideInput.value = '';
  if (!file) return;
  unlockAudio();
  void setGuide(file.name, file);
});

backingInput.addEventListener('change', () => {
  const file = backingInput.files?.[0];
  backingInput.value = '';
  if (!file) return;
  unlockAudio();
  void setBacking(file.name, file);
});

setIcon(rewindBtn, SkipBack);
updateControls();
render();
