import './style.css';
import {
  createElement as icon,
  ChevronDown,
  Eraser,
  FastForward,
  FileAudio,
  Flag,
  FolderOpen,
  Mic,
  MicOff,
  Minus,
  Music,
  Pause,
  Plus,
  Play,
  Repeat,
  RepeatOff,
  Rewind,
  Save,
  SkipBack,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  X,
  type IconNode,
} from 'lucide';
import SignalsmithStretch, { type StretchNode, type StretchSchedule } from 'signalsmith-stretch';
import { GUIDE_HOP_SECONDS, analyzeGuide, decodeMp3, type Analysis } from './audio';
import { detectKey, keyName, shiftKey, type KeyEstimate } from './key';
import { appendMicBar, drawRoll, pixelsPerSecond, type MicBar, type MicPoint } from './graph';
import { addPreset, listPresets, removePreset, type Preset } from './presets';
import pitchWorkletUrl from './pitch-worklet?worker&url';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('roll');
const stage = $('stage');
const hint = $('hint');
const statusEl = $('status');
const keyChip = $<HTMLButtonElement>('key-chip');
const keyChipMain = $('key-chip-main');
const keyChipAlt = $('key-chip-alt');
const guideInput = $<HTMLInputElement>('guide-input');
const backingInput = $<HTMLInputElement>('backing-input');
const guideLabel = $('guide-label');
const backingLabel = $('backing-label');
const playBtn = $<HTMLButtonElement>('play');
const rewindBtn = $<HTMLButtonElement>('rewind');
const back5Btn = $<HTMLButtonElement>('back5');
const fwd5Btn = $<HTMLButtonElement>('fwd5');
const micBtn = $<HTMLButtonElement>('mic');
const guideVolume = $<HTMLInputElement>('guide-volume');
const backingVolume = $<HTMLInputElement>('backing-volume');
const guideMuteBtn = $<HTMLButtonElement>('guide-mute');
const backingMuteBtn = $<HTMLButtonElement>('backing-mute');
const keyDownBtn = $<HTMLButtonElement>('key-down');
const keyUpBtn = $<HTMLButtonElement>('key-up');
const keyResetBtn = $<HTMLButtonElement>('key-reset');
const keyValue = $<HTMLOutputElement>('key-value');
const loopABtn = $<HTMLButtonElement>('loop-a');
const loopBBtn = $<HTMLButtonElement>('loop-b');
const loopToggleBtn = $<HTMLButtonElement>('loop-toggle');
const loopClearBtn = $<HTMLButtonElement>('loop-clear');
const controlsToggle = $<HTMLButtonElement>('controls-toggle');
const moreControls = $('more-controls');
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
setIconRaw(back5Btn, Rewind);
setIconRaw(fwd5Btn, FastForward);
setIconRaw(keyDownBtn, Minus);
setIconRaw(keyUpBtn, Plus);
loopABtn.querySelector('.ico')?.append(icon(Flag));
loopBBtn.querySelector('.ico')?.append(icon(Flag));
loopClearBtn.querySelector('.ico')?.append(icon(Eraser));
controlsToggle.querySelector('.ico')?.append(icon(SlidersHorizontal));
controlsToggle.querySelector('.chev')?.append(icon(ChevronDown));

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
let guideKeyEstimate: KeyEstimate | null = null;
let scaleHighlight = readScalePref();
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
let raf = 0;

const CLOCK_UPDATE_SECONDS = 0.02;
const MAX_KEY_SHIFT = 12;

interface StretchTrack {
  node: StretchNode;
  latency: number;
  /** Schedule calls still waiting for their echo, so their time updates are ignored. */
  pending: number;
}

let guideTrack: StretchTrack | null = null;
let backingTrack: StretchTrack | null = null;
let clockTrack: StretchTrack | null = null;
let clockSong = 0;
let clockAt = 0;
let clockReady = false;
let clockPrevSample = 0;

let loopA: number | null = null;
let loopB: number | null = null;
let loopOn = false;
let loopEngaged = false;
let loopRegion: { start: number; end: number } | null = null;
let loopWrapOffset = 0;
let loopPassStartCtx = -Infinity;

let micOn = false;
let micBusy = false;
let micWorkletReady = false;
let micStream: MediaStream | null = null;
let micSource: MediaStreamAudioSourceNode | null = null;
let micNode: AudioWorkletNode | null = null;
let micMute: GainNode | null = null;
let micPoints: MicPoint[] = [];
let micBars: MicBar[] = [];

let audioTask: Promise<void> | null = null;
let playPending = false;

let presets: Preset[] = [];

interface TrackSettings {
  guideVolume: number;
  backingVolume: number;
  guideMuted: boolean;
  backingMuted: boolean;
  keyShift: number;
}

const DEFAULT_TRACK_SETTINGS: TrackSettings = {
  guideVolume: 100,
  backingVolume: 100,
  guideMuted: false,
  backingMuted: false,
  keyShift: 0,
};

let trackSettings: TrackSettings = { ...DEFAULT_TRACK_SETTINGS };
let guideGain: GainNode | null = null;
let backingGain: GainNode | null = null;

function trackGainValue(track: 'guide' | 'backing'): number {
  const volume = track === 'guide' ? trackSettings.guideVolume : trackSettings.backingVolume;
  const muted = track === 'guide' ? trackSettings.guideMuted : trackSettings.backingMuted;
  return muted ? 0 : Math.max(0, Math.min(1, volume / 100));
}

function ensureTrackGains(c: AudioContext) {
  if (!guideGain) {
    guideGain = c.createGain();
    guideGain.gain.value = trackGainValue('guide');
    guideGain.connect(c.destination);
  }
  if (!backingGain) {
    backingGain = c.createGain();
    backingGain.gain.value = trackGainValue('backing');
    backingGain.connect(c.destination);
  }
}

/** Ramps a track gain over ~20 ms so volume and mute changes do not click. */
function applyTrackGain(track: 'guide' | 'backing', immediate = false) {
  if (!ctx) return;
  ensureTrackGains(ctx);
  const gain = track === 'guide' ? guideGain : backingGain;
  if (!gain) return;
  const now = ctx.currentTime;
  gain.gain.cancelScheduledValues(now);
  if (immediate) {
    gain.gain.setValueAtTime(trackGainValue(track), now);
  } else {
    gain.gain.setTargetAtTime(trackGainValue(track), now, 0.02);
  }
}

function readVolume(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value)))
    : 100;
}

function readKeyShift(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(-MAX_KEY_SHIFT, Math.min(MAX_KEY_SHIFT, Math.round(value)))
    : 0;
}

/** Identity of the loaded song, so each guide/backing pair remembers its own mix. */
function songSettingsKey(): string | null {
  if (!guideName && !backingName) return null;
  const guideDuration = guideBuffer ? guideBuffer.duration.toFixed(1) : '0';
  const backingDuration = backingBuffer ? backingBuffer.duration.toFixed(1) : '0';
  return `eurydice:mix:${guideName}|${guideDuration}|${backingName}|${backingDuration}`;
}

function loadTrackSettings() {
  let next: TrackSettings = { ...DEFAULT_TRACK_SETTINGS };
  const key = songSettingsKey();
  if (key) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<TrackSettings>;
        next = {
          guideVolume: readVolume(parsed.guideVolume),
          backingVolume: readVolume(parsed.backingVolume),
          guideMuted: parsed.guideMuted === true,
          backingMuted: parsed.backingMuted === true,
          keyShift: readKeyShift(parsed.keyShift),
        };
      }
    } catch {
      // Settings are a convenience; ignore unavailable or corrupt storage.
    }
  }
  trackSettings = next;
  syncMixerControls();
  syncKeyControls();
  applyTrackGain('guide', true);
  applyTrackGain('backing', true);
}

function saveTrackSettings() {
  const key = songSettingsKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(trackSettings));
  } catch {
    // Private mode or full storage: keep the in-memory setting.
  }
}

function syncMixerControls() {
  guideVolume.value = String(trackSettings.guideVolume);
  backingVolume.value = String(trackSettings.backingVolume);
  setIconRaw(guideMuteBtn, trackSettings.guideMuted ? VolumeX : Volume2);
  setIconRaw(backingMuteBtn, trackSettings.backingMuted ? VolumeX : Volume2);
  guideMuteBtn.setAttribute('aria-pressed', String(trackSettings.guideMuted));
  backingMuteBtn.setAttribute('aria-pressed', String(trackSettings.backingMuted));
  guideMuteBtn.setAttribute('aria-label', trackSettings.guideMuted ? 'Unmute vocals' : 'Mute vocals');
  backingMuteBtn.setAttribute('aria-label', trackSettings.backingMuted ? 'Unmute backing' : 'Mute backing');
  guideMuteBtn.classList.toggle('muted', trackSettings.guideMuted);
  backingMuteBtn.classList.toggle('muted', trackSettings.backingMuted);
}

function syncKeyControls() {
  const key = trackSettings.keyShift;
  keyValue.textContent = key > 0 ? `+${key}` : String(key);
  keyDownBtn.disabled = key <= -MAX_KEY_SHIFT;
  keyUpBtn.disabled = key >= MAX_KEY_SHIFT;
  keyResetBtn.disabled = key === 0;
  updateKeyChip();
}

function formantFor(kind: 'guide' | 'backing'): Pick<StretchSchedule, 'formantCompensation' | 'formantBaseHz'> {
  return kind === 'guide'
    ? { formantCompensation: true, formantBaseHz: 0 }
    : { formantCompensation: false, formantBaseHz: 0 };
}

function scheduleTrack(track: StretchTrack, change: StretchSchedule) {
  track.pending++;
  void track.node
    .schedule(change)
    .catch((err) => console.error(err))
    .finally(() => {
      track.pending = Math.max(0, track.pending - 1);
    });
}

/** Applies a key change to the playing nodes without restarting playback. */
function scheduleKeyChange() {
  if (!ctx) return;
  const output = Math.max(ctx.currentTime + 0.03, startedAt + 0.02);
  for (const [kind, track] of [
    ['guide', guideTrack],
    ['backing', backingTrack],
  ] as const) {
    if (!track) continue;
    scheduleTrack(track, {
      output,
      semitones: trackSettings.keyShift,
      ...formantFor(kind),
    });
  }
}

function setKeyShift(next: number) {
  const key = readKeyShift(next);
  if (key === trackSettings.keyShift) return;
  trackSettings.keyShift = key;
  syncKeyControls();
  if (playing) scheduleKeyChange();
  saveTrackSettings();
  if (!playing) requestRender();
}

function shorterTrackDuration(): number {
  let limit = Infinity;
  if (guideBuffer) limit = Math.min(limit, guideBuffer.duration);
  if (backingBuffer) limit = Math.min(limit, backingBuffer.duration);
  return Number.isFinite(limit) ? limit : 0;
}

function effectiveLoopRegion(): { start: number; end: number } | null {
  if (loopA === null || loopB === null) return null;
  const start = Math.max(0, Math.min(duration, loopA));
  const end = Math.min(Math.max(0, Math.min(duration, loopB)), shorterTrackDuration());
  if (!(end > start)) return null;
  return { start, end };
}

function updateLoopAvailability(now = songTime()) {
  const region = effectiveLoopRegion();
  const shorter = shorterTrackDuration();
  loopABtn.disabled = duration <= 0;
  loopToggleBtn.disabled = region === null && !loopOn;
  loopClearBtn.disabled = loopA === null && loopB === null && !loopOn;
  loopBBtn.disabled =
    loopA === null || now <= loopA + 1e-3 || loopA >= shorter - 1e-3;
}

function syncLoopControls() {
  setIconRaw(loopToggleBtn, loopOn ? Repeat : RepeatOff);
  loopToggleBtn.setAttribute('aria-pressed', String(loopOn));
  loopToggleBtn.setAttribute('aria-label', loopOn ? 'Turn loop off' : 'Turn loop on');
  loopToggleBtn.classList.toggle('active', loopOn);
  loopABtn.classList.toggle('set', loopA !== null);
  loopBBtn.classList.toggle('set', loopB !== null);
  updateLoopAvailability();
}

function resetLoopState() {
  loopA = null;
  loopB = null;
  loopOn = false;
  loopEngaged = false;
  loopRegion = null;
  loopWrapOffset = 0;
  loopPassStartCtx = -Infinity;
  syncLoopControls();
}

function applyLoopChange() {
  if (!playing || !ctx) return;
  const region = effectiveLoopRegion();
  const now = songTime();
  const shouldEngage = loopOn && region !== null && now <= region.end;
  const output = Math.max(ctx.currentTime + 0.03, startedAt + 0.02);
  const wasEngaged = loopEngaged;
  if (shouldEngage && region) {
    loopEngaged = true;
    loopRegion = region;
    for (const track of [guideTrack, backingTrack]) {
      if (!track) continue;
      scheduleTrack(track, { output, loopStart: region.start, loopEnd: region.end });
    }
  } else {
    loopEngaged = false;
    loopRegion = null;
    if (wasEngaged) {
      for (const track of [guideTrack, backingTrack]) {
        if (!track) continue;
        scheduleTrack(track, { output, loopStart: 0, loopEnd: 0 });
      }
    }
  }
}

function setLoopA() {
  if (duration <= 0) return;
  loopA = clampTime(songTime());
  if (loopB !== null && loopB <= loopA) loopB = null;
  if (effectiveLoopRegion() === null) loopOn = false;
  syncLoopControls();
  if (playing) applyLoopChange();
  requestRender();
}

function setLoopB() {
  if (duration <= 0 || loopA === null) return;
  const pos = clampTime(songTime());
  if (!(pos > loopA)) return;
  loopB = pos;
  if (effectiveLoopRegion() === null) loopOn = false;
  syncLoopControls();
  if (playing) applyLoopChange();
  requestRender();
}

function toggleLoop() {
  if (loopOn) {
    loopOn = false;
  } else if (effectiveLoopRegion() !== null) {
    loopOn = true;
  } else {
    return;
  }
  syncLoopControls();
  if (playing) applyLoopChange();
  requestRender();
}

function clearLoop() {
  if (loopA === null && loopB === null && !loopOn) return;
  loopA = null;
  loopB = null;
  loopOn = false;
  syncLoopControls();
  if (playing) {
    applyLoopChange();
  } else {
    loopEngaged = false;
    loopRegion = null;
  }
  requestRender();
}

function onNodeTime(track: StretchTrack, value: number) {
  if (!playing || !ctx) return;
  if (track !== clockTrack || track.pending > 0) return;
  const song = value - track.latency;
  if (!Number.isFinite(song)) return;
  if (!clockReady) {
    // Ignore pre-roll reports until playback actually reaches the take offset.
    if (song < offset - 0.001) return;
    clockReady = true;
    clockPrevSample = song;
    clockSong = Math.max(0, Math.min(duration, song));
    clockAt = ctx.currentTime;
    return;
  }
  if (song < clockPrevSample - 1e-4) {
    const region = loopRegion;
    if (loopEngaged && region) {
      // A backwards jump is Stretch wrapping at the loop end: start a clean take at A.
      const length = region.end - region.start;
      if (length > 0) {
        loopWrapOffset += length;
        micPoints = micPoints.filter((p) => p.time < region.start);
        rebuildMicBars();
        loopPassStartCtx = ctx.currentTime;
      }
      clockPrevSample = song;
      clockSong = Math.max(0, Math.min(duration, song));
      clockAt = ctx.currentTime;
    }
    return;
  }
  clockPrevSample = song;
  clockSong = Math.max(0, Math.min(duration, song));
  clockAt = ctx.currentTime;
}

function songTime(): number {
  if (!playing || !ctx) return offset;
  const elapsed = Math.max(0, ctx.currentTime - clockAt);
  let time = clockSong + elapsed;
  if (loopEngaged && loopRegion) {
    const length = loopRegion.end - loopRegion.start;
    if (length > 0 && time >= loopRegion.end) {
      time = loopRegion.start + ((time - loopRegion.start) % length);
    }
  }
  return Math.max(0, Math.min(duration, time));
}

function setStatus(text: string) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
}

const SCALE_PREF_KEY = 'eurydice:scale-highlight';

function readScalePref(): boolean {
  try {
    return localStorage.getItem(SCALE_PREF_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Shows the estimated key of the guide, transposed by the current key shift. */
function updateKeyChip() {
  if (!analysis) {
    keyChip.hidden = true;
    return;
  }
  keyChip.hidden = false;
  if (!guideKeyEstimate) {
    keyChipMain.textContent = 'Not enough notes to tell';
    keyChipAlt.textContent = '';
    keyChip.disabled = true;
    keyChip.removeAttribute('aria-label');
    keyChip.setAttribute('aria-pressed', 'false');
    return;
  }
  const shift = trackSettings.keyShift;
  keyChip.disabled = false;
  keyChipMain.textContent = keyName(shiftKey(guideKeyEstimate.best, shift));
  keyChipAlt.textContent = `or ${keyName(shiftKey(guideKeyEstimate.runnerUp, shift))}`;
  keyChip.setAttribute('aria-label', `Scale ${keyChipMain.textContent}, ${keyChipAlt.textContent}. Tap to show or hide it on the graph.`);
  keyChip.setAttribute('aria-pressed', String(scaleHighlight));
}

keyChip.addEventListener('click', () => {
  scaleHighlight = !scaleHighlight;
  try {
    localStorage.setItem(SCALE_PREF_KEY, scaleHighlight ? 'on' : 'off');
  } catch {
    // Per-viewer convenience only.
  }
  updateKeyChip();
  requestRender();
});

function render() {
  const now = songTime();
  const region = effectiveLoopRegion();
  drawRoll(canvas, {
    analysis,
    currentTime: now,
    mic: micPoints,
    micBars,
    keyShift: trackSettings.keyShift,
    scale: scaleHighlight && guideKeyEstimate ? shiftKey(guideKeyEstimate.best, trackSettings.keyShift) : null,
    loop: loopA === null ? null : { start: loopA, end: region?.end ?? null, enabled: loopOn },
  });
  updateLoopAvailability(now);
}

function rebuildMicBars() {
  micBars = [];
  for (const p of micPoints) appendMicBar(micBars, p);
}

let renderQueued = false;

/** Redraw on the next frame; used for every paused-state change (seeks, resize, resume). */
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function updateControls() {
  setIconRaw(playBtn, playing ? Pause : Play);
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  setIconRaw(micBtn, micOn ? Mic : MicOff);
  micBtn.setAttribute('aria-label', micOn ? 'Turn microphone off' : 'Turn microphone on');
  micBtn.setAttribute('aria-pressed', String(micOn));
  micBtn.classList.toggle('mic-on', micOn);
}

new ResizeObserver(() => requestRender()).observe(stage);
window.addEventListener('resize', requestRender);
window.addEventListener('orientationchange', requestRender);
window.addEventListener('pageshow', requestRender);
// Browsers may discard a canvas backing store while the tab is hidden; repaint on return.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) requestRender();
});

function disposeTrack(track: StretchTrack | null) {
  if (!track) return;
  try {
    void track.node.stop().catch(() => {});
  } catch {
    // already stopped
  }
  try {
    track.node.disconnect();
  } catch {
    // already disconnected
  }
  try {
    void track.node.dropBuffers().catch(() => {});
  } catch {
    // ignore
  }
}

async function createStretchTrack(kind: 'guide' | 'backing', buffer: AudioBuffer): Promise<StretchTrack> {
  const c = getCtx();
  ensureTrackGains(c);
  const node = await SignalsmithStretch(c);
  let connected = false;
  try {
    const track: StretchTrack = { node, latency: 0, pending: 0 };
    track.latency = await node.latency();
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) channels.push(buffer.getChannelData(ch));
    await node.addBuffers(channels);
    const gain = kind === 'guide' ? guideGain : backingGain;
    if (!gain) throw new Error('Track gain is unavailable');
    node.connect(gain);
    connected = true;
    await node.setUpdateInterval(CLOCK_UPDATE_SECONDS, (value) => onNodeTime(track, value));
    return track;
  } catch (err) {
    if (!connected) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
    try {
      void node.stop().catch(() => {});
    } catch {
      // already stopped
    }
    try {
      void node.dropBuffers().catch(() => {});
    } catch {
      // ignore
    }
    throw err;
  }
}

function stopTracks() {
  for (const track of [guideTrack, backingTrack]) {
    if (!track) continue;
    track.pending++;
    void track.node
      .stop()
      .catch(() => {})
      .finally(() => {
        track.pending = Math.max(0, track.pending - 1);
      });
  }
}

function startPlayback() {
  if (!guideTrack && !backingTrack) return;
  const c = getCtx();
  if (offset >= duration - 0.03) offset = 0;
  stopTracks();
  const when = c.currentTime + 0.08;
  startedAt = when;
  playing = true;
  drag = null;
  let at = offset;
  const region = effectiveLoopRegion();
  let engageLoop = false;
  if (loopOn && region && at <= region.end) {
    // Starting right on B enters the loop at A; starting past B plays on outside it.
    if (at >= region.end - 1e-6) at = region.start;
    engageLoop = true;
  }
  if (at !== offset) offset = at;
  loopEngaged = engageLoop;
  loopRegion = engageLoop ? region : null;
  loopWrapOffset = 0;
  loopPassStartCtx = -Infinity;
  // A new take replaces the stored live frames from its starting point onward.
  if (micPoints.length > 0) {
    micPoints = micPoints.filter((p) => p.time < at);
    rebuildMicBars();
  }
  clockTrack = guideTrack ?? backingTrack;
  clockSong = at;
  clockAt = when;
  clockPrevSample = at;
  clockReady = false;
  const loopPoints =
    engageLoop && region
      ? { loopStart: region.start, loopEnd: region.end }
      : { loopStart: 0, loopEnd: 0 };
  for (const [kind, track] of [
    ['guide', guideTrack],
    ['backing', backingTrack],
  ] as const) {
    if (!track) continue;
    scheduleTrack(track, {
      active: true,
      output: when,
      input: at,
      rate: 1,
      semitones: trackSettings.keyShift,
      ...loopPoints,
      ...formantFor(kind),
    });
  }
  updateControls();
  startLoop();
}

function pause() {
  if (!playing) return;
  offset = songTime();
  stopTracks();
  playing = false;
  loopEngaged = false;
  loopRegion = null;
  updateControls();
  render();
}

function finish() {
  stopTracks();
  playing = false;
  offset = 0;
  loopEngaged = false;
  loopRegion = null;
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
  stopTracks();
  playing = false;
  offset = 0;
  micPoints = [];
  micBars = [];
  resetLoopState();
  updateControls();
}

function rewind() {
  const wasPlaying = playing;
  stopTracks();
  playing = false;
  offset = 0;
  loopEngaged = false;
  loopRegion = null;
  updateControls();
  if (wasPlaying) startPlayback();
  else render();
}

async function togglePlay() {
  if (playing) {
    pause();
    return;
  }
  if (playPending) return;
  if (!guideBuffer && !backingBuffer && !audioTask) {
    setStatus('Pick a Vocals MP3 first.');
    return;
  }
  playPending = true;
  try {
    // Resume inside the gesture, then wait for any decode/analysis in flight so the
    // first take includes the guide instead of starting with the backing alone.
    const c = getCtx();
    const resuming = c.resume().catch(() => {
      // keep going; playback will stay silent until the browser allows audio
    });
    if (audioTask) await audioTask;
    await resuming;
    if (playing) return;
    if (!guideBuffer && !backingBuffer) {
      setStatus('Pick a Vocals MP3 first.');
      return;
    }
    startPlayback();
  } finally {
    playPending = false;
  }
}

playBtn.addEventListener('click', () => void togglePlay());
rewindBtn.addEventListener('click', rewind);
back5Btn.addEventListener('click', () => seekBy(-5));
fwd5Btn.addEventListener('click', () => seekBy(5));
micBtn.addEventListener('click', () => {
  unlockAudio();
  void toggleMic();
});

guideVolume.addEventListener('input', () => {
  trackSettings.guideVolume = readVolume(Number(guideVolume.value));
  applyTrackGain('guide');
  saveTrackSettings();
});
backingVolume.addEventListener('input', () => {
  trackSettings.backingVolume = readVolume(Number(backingVolume.value));
  applyTrackGain('backing');
  saveTrackSettings();
});
guideMuteBtn.addEventListener('click', () => {
  trackSettings.guideMuted = !trackSettings.guideMuted;
  syncMixerControls();
  applyTrackGain('guide');
  saveTrackSettings();
});
backingMuteBtn.addEventListener('click', () => {
  trackSettings.backingMuted = !trackSettings.backingMuted;
  syncMixerControls();
  applyTrackGain('backing');
  saveTrackSettings();
});
keyDownBtn.addEventListener('click', () => setKeyShift(trackSettings.keyShift - 1));
keyUpBtn.addEventListener('click', () => setKeyShift(trackSettings.keyShift + 1));
keyResetBtn.addEventListener('click', () => setKeyShift(0));
loopABtn.addEventListener('click', setLoopA);
loopBBtn.addEventListener('click', setLoopB);
loopToggleBtn.addEventListener('click', toggleLoop);
loopClearBtn.addEventListener('click', clearLoop);
controlsToggle.addEventListener('click', () => {
  const expanded = moreControls.hidden;
  moreControls.hidden = !expanded;
  controlsToggle.setAttribute('aria-expanded', String(expanded));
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
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    seekBy(-5);
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    seekBy(5);
  }
});

function onMicMessage(midi: number, t: number) {
  // Frames carry the AudioContext time of the frame centre; ignore frames from before this take.
  if (!playing || !ctx || t < startedAt) return;
  // A frame from the pass that just wrapped belongs to the discarded take.
  if (loopEngaged && t < loopPassStartCtx) return;
  const time = Math.max(0, Math.min(duration, t - startedAt + offset - loopWrapOffset));
  const point: MicPoint = {
    time,
    midi,
    note: Math.round(midi),
  };
  micPoints.push(point);
  appendMicBar(micBars, point);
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
      node.port.onmessage = (e: MessageEvent<{ midi: number; t: number }>) =>
        onMicMessage(e.data.midi, e.data.t);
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
  disposeTrack(guideTrack);
  guideTrack = null;
  guideBuffer = null;
  analysis = null;
  guideKeyEstimate = null;
  updateKeyChip();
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
    const track = await createStretchTrack('guide', buffer);
    if (job !== guideJob) {
      disposeTrack(track);
      return;
    }
    guideBuffer = buffer;
    guideTrack = track;
    analysis = result;
    guideKeyEstimate = detectKey(result.notes, GUIDE_HOP_SECONDS);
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
  loadTrackSettings();
  render();
}

async function setBacking(name: string, blob: Blob) {
  stopPlayback();
  disposeTrack(backingTrack);
  backingTrack = null;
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
    const track = await createStretchTrack('backing', buffer);
    if (job !== backingJob) {
      disposeTrack(track);
      return;
    }
    backingBuffer = buffer;
    backingTrack = track;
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
  loadTrackSettings();
  render();
}

function trackAudio(p: Promise<void>) {
  const done = p.then(
    () => {},
    () => {},
  );
  audioTask = done;
  void done.then(() => {
    if (audioTask === done) audioTask = null;
  });
}

guideInput.addEventListener('change', () => {
  const file = guideInput.files?.[0];
  guideInput.value = '';
  if (!file) return;
  unlockAudio();
  trackAudio(setGuide(file.name, file));
});

backingInput.addEventListener('change', () => {
  const file = backingInput.files?.[0];
  backingInput.value = '';
  if (!file) return;
  unlockAudio();
  trackAudio(setBacking(file.name, file));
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
    presetMessage('Load a Vocals MP3 and a backing MP3 first.');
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
  trackAudio(
    (async () => {
      await setBacking(preset.backingName, preset.backing);
      await setGuide(preset.guideName, preset.guide);
    })(),
  );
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

function clampTime(t: number): number {
  return Math.max(0, Math.min(duration, t));
}

function seekBy(delta: number) {
  if (duration <= 0) return;
  const next = clampTime(offset + delta);
  if (next === offset) return;
  offset = next;
  if (playing) startPlayback();
  else requestRender();
}

let drag: { id: number; startX: number; startTime: number } | null = null;

// While paused, dragging horizontally scrubs: the graph moves under the fixed playhead.
canvas.addEventListener('pointerdown', (e) => {
  if (playing || e.button !== 0 || duration <= 0) return;
  drag = { id: e.pointerId, startX: e.clientX, startTime: offset };
  canvas.setPointerCapture(e.pointerId);
  e.preventDefault();
});

canvas.addEventListener('pointermove', (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const pps = pixelsPerSecond(canvas);
  if (pps <= 0) return;
  const next = clampTime(drag.startTime - (e.clientX - drag.startX) / pps);
  if (next === offset) return;
  offset = next;
  requestRender();
});

function endDrag(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  drag = null;
  if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

syncMixerControls();
syncKeyControls();
syncLoopControls();
updateControls();
render();
