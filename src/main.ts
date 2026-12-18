import './style.css';
import {
  createElement as icon,
  FileAudio,
  FolderOpen,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  Save,
  SkipBack,
  Trash2,
  X,
  type IconNode,
} from 'lucide';
import { analyzeGuide, decodeMp3, type Analysis } from './audio';
import { drawRoll, type MicPoint } from './graph';
import { addPreset, listPresets, removePreset, type Preset } from './presets';
import pitchWorkletUrl from './pitch-worklet?worker&url';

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
const micBtn = $<HTMLButtonElement>('mic');
const presetsBtn = $<HTMLButtonElement>('presets-open');
const sheet = $('presets');
const presetsCloseBtn = $<HTMLButtonElement>('presets-close');
const presetNameInput = $<HTMLInputElement>('preset-name');
const presetSaveBtn = $<HTMLButtonElement>('preset-save');
const presetMsg = $('preset-msg');
const presetList = $<HTMLUListElement>('preset-list');

guideLabel.prepend(icon(FileAudio));
backingLabel.prepend(icon(Music));
presetsBtn.prepend(icon(FolderOpen));
presetsCloseBtn.querySelector('.ico')?.append(icon(X));
presetSaveBtn.querySelector('.ico')?.append(icon(Save));
setIconRaw(rewindBtn, SkipBack);

function setIconRaw(btn: HTMLButtonElement, node: IconNode) {
  const holder = btn.querySelector('.ico');
  if (holder) holder.replaceChildren(icon(node));
}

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
let guideName = '';
let guideBlob: Blob | null = null;
let backingName = '';
let backingBlob: Blob | null = null;
let guideJob = 0;
let backingJob = 0;
let duration = 0;
let offset = 0; // song position at last pause / seek
let startedAt = 0; // AudioContext time that corresponds to `offset`
let playing = false;
let sources: AudioBufferSourceNode[] = [];
let raf = 0;

let micOn = false;
let micBusy = false;
let micWorkletReady = false;
let micStream: MediaStream | null = null;
let micSource: MediaStreamAudioSourceNode | null = null;
let micNode: AudioWorkletNode | null = null;
let micMute: GainNode | null = null;
let micPoints: MicPoint[] = [];

let presets: Preset[] = [];

function songTime(): number {
  if (!playing || !ctx) return offset;
  return Math.max(0, Math.min(duration, ctx.currentTime - startedAt + offset));
}

function setStatus(text: string) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
}

function render() {
  drawRoll(canvas, { analysis, currentTime: songTime(), mic: micPoints });
}

function updateControls() {
  setIconRaw(playBtn, playing ? Pause : Play);
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  setIconRaw(micBtn, micOn ? Mic : MicOff);
  micBtn.setAttribute('aria-label', micOn ? 'Turn microphone off' : 'Turn microphone on');
  micBtn.setAttribute('aria-pressed', String(micOn));
  micBtn.classList.toggle('mic-on', micOn);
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
  micPoints = [];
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
  micPoints = [];
  updateControls();
  render();
}

function finish() {
  stopSources();
  playing = false;
  offset = 0;
  micPoints = [];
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
  micPoints = [];
  updateControls();
}

function rewind() {
  const wasPlaying = playing;
  stopSources();
  playing = false;
  offset = 0;
  micPoints = [];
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
micBtn.addEventListener('click', () => {
  unlockAudio();
  void toggleMic();
});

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

function onMicMessage(midi: number) {
  if (!playing) return;
  const now = songTime();
  micPoints.push({ time: now, midi });
  const cutoff = now - 5;
  while (micPoints.length > 0 && micPoints[0].time < cutoff) micPoints.shift();
}

async function startMic() {
  if (micBusy || micOn) return;
  micBusy = true;
  try {
    if (!window.isSecureContext) {
      setStatus('Microphone needs HTTPS or localhost.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Microphone is not supported in this browser.');
      return;
    }
    const c = getCtx();
    if (!c.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      setStatus('AudioWorklet is not supported in this browser, so the mic overlay is unavailable.');
      return;
    }

    const resume = c.resume().catch(() => {});
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setStatus('Microphone permission was denied. Allow it in the browser to use the mic overlay.');
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setStatus('No microphone was found.');
      } else {
        setStatus('Could not start the microphone.');
      }
      return;
    }

    try {
      await resume;
      if (!micWorkletReady) {
        await c.audioWorklet.addModule(pitchWorkletUrl);
        micWorkletReady = true;
      }
      const source = c.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(c, 'pitch-processor');
      const mute = c.createGain();
      mute.gain.value = 0;
      node.port.onmessage = (e: MessageEvent<{ midi: number }>) => onMicMessage(e.data.midi);
      source.connect(node);
      node.connect(mute);
      mute.connect(c.destination);
      micStream = stream;
      micSource = source;
      micNode = node;
      micMute = mute;
      micOn = true;
      setStatus('Mic on. Use headphones.');
      updateControls();
    } catch (err) {
      console.error(err);
      stream.getTracks().forEach((t) => t.stop());
      setStatus('The mic overlay is not supported in this browser.');
    }
  } finally {
    micBusy = false;
  }
}

function stopMic() {
  if (micNode) {
    micNode.port.onmessage = null;
    micNode.port.close();
    micNode.disconnect();
    micNode = null;
  }
  micSource?.disconnect();
  micSource = null;
  micMute?.disconnect();
  micMute = null;
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  micOn = false;
  micPoints = [];
  updateControls();
  render();
}

async function toggleMic() {
  if (micBusy) return;
  if (micOn) {
    stopMic();
    return;
  }
  await startMic();
}

async function setGuide(name: string, blob: Blob) {
  stopPlayback();
  guideBuffer = null;
  analysis = null;
  guideName = '';
  guideBlob = null;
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
    guideName = name;
    guideBlob = blob;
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
  backingName = '';
  backingBlob = null;
  duration = guideBuffer?.duration ?? 0;
  backingLabel.classList.add('active');
  const job = ++backingJob;
  setStatus(`Loading ${name}…`);
  render();
  try {
    const buffer = await decodeMp3(getCtx(), await blob.arrayBuffer());
    if (job !== backingJob) return;
    backingBuffer = buffer;
    backingName = name;
    backingBlob = blob;
    duration = Math.max(guideBuffer?.duration ?? 0, buffer.duration);
    setStatus(`Backing: ${name}`);
  } catch (err) {
    if (job !== backingJob) return;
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

function presetMessage(text: string) {
  presetMsg.textContent = text;
  presetMsg.hidden = !text;
}

function storageError(action: string, err: unknown): string {
  const quota =
    err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
  return quota
    ? `Could not ${action}: browser storage is full.`
    : `Could not ${action}: browser storage is unavailable.`;
}

function renderPresets() {
  presetList.replaceChildren();
  if (presets.length === 0) {
    const li = document.createElement('li');
    li.className = 'preset-empty';
    li.textContent = 'No presets saved yet.';
    presetList.append(li);
    return;
  }
  for (const preset of presets) {
    const li = document.createElement('li');
    li.className = 'preset-item';

    const meta = document.createElement('div');
    meta.className = 'preset-meta';
    const title = document.createElement('strong');
    title.textContent = preset.name;
    const sub = document.createElement('span');
    sub.textContent = `${preset.guideName} · ${preset.backingName}`;
    meta.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'preset-actions';
    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'btn';
    load.textContent = 'Load';
    load.setAttribute('aria-label', `Load preset ${preset.name}`);
    load.addEventListener('click', () => void loadPreset(preset));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn icon-only';
    del.setAttribute('aria-label', `Delete preset ${preset.name}`);
    del.append(icon(Trash2));
    del.addEventListener('click', () => void deletePreset(preset));
    actions.append(load, del);

    li.append(meta, actions);
    presetList.append(li);
  }
}

async function refreshPresets() {
  try {
    presets = await listPresets();
  } catch (err) {
    console.error(err);
    presets = [];
    presetMessage('Could not read presets from this browser’s storage.');
  }
  renderPresets();
}

function openPresets() {
  sheet.hidden = false;
  presetMessage('');
  presetNameInput.value = '';
  void refreshPresets();
  presetNameInput.focus();
}

function closePresets() {
  sheet.hidden = true;
}

async function savePreset() {
  const name = presetNameInput.value.trim();
  if (!name) {
    presetMessage('Enter a preset name.');
    presetNameInput.focus();
    return;
  }
  if (!guideBlob || !backingBlob) {
    presetMessage('Load a guide MP3 and a backing MP3 first.');
    return;
  }
  presetSaveBtn.disabled = true;
  try {
    await addPreset({ name, guideName, backingName, guide: guideBlob, backing: backingBlob });
  } catch (err) {
    console.error(err);
    presetMessage(storageError('save the preset', err));
    return;
  } finally {
    presetSaveBtn.disabled = false;
  }
  presetNameInput.value = '';
  await refreshPresets();
  presetMessage('Preset saved.');
}

async function deletePreset(preset: Preset) {
  if (preset.id === undefined) return;
  try {
    await removePreset(preset.id);
  } catch (err) {
    console.error(err);
    presetMessage(storageError('delete the preset', err));
    return;
  }
  await refreshPresets();
  presetMessage('Preset deleted.');
}

async function loadPreset(preset: Preset) {
  closePresets();
  stopPlayback();
  await setBacking(preset.backingName, preset.backing);
  await setGuide(preset.guideName, preset.guide);
}

presetsBtn.addEventListener('click', openPresets);
presetsCloseBtn.addEventListener('click', closePresets);
presetSaveBtn.addEventListener('click', () => void savePreset());
presetNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void savePreset();
  }
});

updateControls();
render();
