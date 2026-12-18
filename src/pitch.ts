export interface PitchSample {
  freq: number;
  clarity: number;
}

/**
 * YIN monophonic pitch detector for one time-domain frame.
 * Returns null for quiet frames, unclear frames, or pitches outside the vocal range.
 */
export function detectPitch(buf: Float32Array, sampleRate: number): PitchSample | null {
  const n = buf.length;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += buf[i] * buf[i];
  const rms = Math.sqrt(energy / n);
  if (rms < 0.006) return null;

  const minTau = Math.max(2, Math.floor(sampleRate / 1150));
  const maxTau = Math.min(Math.floor(n / 2), Math.floor(sampleRate / 60));
  if (maxTau <= minTau + 2) return null;

  const w = n - maxTau;
  const diff = new Float32Array(maxTau + 2);
  for (let tau = minTau; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < w; j++) {
      const d = buf[j] - buf[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference
  const cmnd = new Float32Array(maxTau + 2);
  let running = 0;
  for (let tau = minTau; tau <= maxTau; tau++) {
    running += diff[tau];
    cmnd[tau] = running > 0 ? (diff[tau] * (tau - minTau + 1)) / running : 1;
  }

  const threshold = 0.15;
  let tau = -1;
  for (let t = minTau + 1; t < maxTau; t++) {
    if (cmnd[t] < threshold && cmnd[t] <= cmnd[t - 1]) {
      while (t + 1 <= maxTau && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    let best = minTau + 1;
    for (let t = minTau + 2; t < maxTau; t++) {
      if (cmnd[t] < cmnd[best]) best = t;
    }
    while (best + 1 <= maxTau && cmnd[best + 1] < cmnd[best]) best++;
    tau = best;
  }

  const clarity = 1 - cmnd[tau];
  if (clarity < 0.5) return null;

  let refined = tau;
  if (tau > minTau && tau < maxTau) {
    const a = cmnd[tau - 1];
    const b = cmnd[tau];
    const c = cmnd[tau + 1];
    const denom = a - 2 * b + c;
    if (denom > 0) refined = tau + (0.5 * (a - c)) / denom;
  }

  const freq = sampleRate / refined;
  if (freq < 60 || freq > 1100) return null;
  return { freq, clarity };
}
