import type { ShuffleboardSoundKind } from "./shuffleboardPhysics";

const MUTE_STORAGE_KEY = "family-planner:shuffleboard-muted";

let sharedCtx: AudioContext | null = null;
let sharedOut: AudioNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

// Continuous velocity-tracked wax-glide whisper state
let slideSource: AudioBufferSourceNode | null = null;
let slideFilter: BiquadFilterNode | null = null;
let slideGain: GainNode | null = null;

function getAudioContext(): { ctx: AudioContext; out: AudioNode } | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
      if (typeof sharedCtx.createDynamicsCompressor === "function") {
        const comp = sharedCtx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-10, sharedCtx.currentTime);
        comp.knee.setValueAtTime(12, sharedCtx.currentTime);
        comp.ratio.setValueAtTime(8, sharedCtx.currentTime);
        comp.attack.setValueAtTime(0.002, sharedCtx.currentTime);
        comp.release.setValueAtTime(0.08, sharedCtx.currentTime);
        comp.connect(sharedCtx.destination);
        sharedOut = comp;
      } else {
        sharedOut = sharedCtx.destination;
      }
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === "suspended") {
    void sharedCtx.resume().catch(() => {});
  }
  return { ctx: sharedCtx, out: sharedOut || sharedCtx.destination };
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  // 1.2s loopable noise buffer for both transients and silky wax-glide loop
  const len = Math.floor(ctx.sampleRate * 1.2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buf;
  return buf;
}

export function loadShuffleboardMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveShuffleboardMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
  } catch {
    /* ignore storage errors */
  }
}

/** Unlocks AudioContext on the first user touch/click gesture. */
export function primeShuffleboardAudio(): void {
  getAudioContext();
}

export function stopWaxSlideAudio(): void {
  if (slideGain && sharedCtx) {
    try {
      slideGain.gain.cancelScheduledValues(sharedCtx.currentTime);
      slideGain.gain.setTargetAtTime(0, sharedCtx.currentTime, 0.03);
    } catch {
      /* ignore teardown race */
    }
  }
  if (slideSource) {
    const src = slideSource;
    slideSource = null;
    slideFilter = null;
    slideGain = null;
    try {
      src.stop(sharedCtx ? sharedCtx.currentTime + 0.08 : 0);
    } catch {
      /* already stopped */
    }
  }
}

/** Gently modulates a continuous silicone-wax whisper while pucks glide across maple. */
export function updateWaxSlideAudio(maxActiveSpeed: number, muted: boolean): void {
  if (muted || maxActiveSpeed < 16) {
    if (slideGain && sharedCtx) {
      slideGain.gain.setTargetAtTime(0, sharedCtx.currentTime, 0.04);
    }
    return;
  }
  const audio = getAudioContext();
  if (!audio || audio.ctx.state !== "running") return;
  const { ctx, out } = audio;

  if (!slideSource || !slideFilter || !slideGain) {
    try {
      const src = ctx.createBufferSource();
      src.buffer = getNoiseBuffer(ctx);
      src.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1250, ctx.currentTime);
      bp.Q.setValueAtTime(1.1, ctx.currentTime);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, ctx.currentTime);

      src.connect(bp);
      bp.connect(g);
      g.connect(out);
      src.start();

      slideSource = src;
      slideFilter = bp;
      slideGain = g;
    } catch {
      return;
    }
  }

  const ratio = Math.max(0, Math.min(1, maxActiveSpeed / 920));
  const targetFreq = 900 + ratio * 1350;
  const targetGain = ratio * 0.09;
  slideFilter.frequency.setTargetAtTime(targetFreq, ctx.currentTime, 0.035);
  slideGain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.035);
}

export function playShuffleboardSound(
  kind: ShuffleboardSoundKind | "round_score" | "foul",
  intensity: number,
  muted: boolean
): void {
  if (muted) return;
  const audio = getAudioContext();
  if (!audio || audio.ctx.state !== "running") return;
  const { ctx, out } = audio;

  const now = ctx.currentTime;
  const amp = Math.max(0.05, Math.min(1, intensity));

  if (kind === "clack") {
    // Authentic heavy chrome-steel puck clack: crisp metallic ring + steel body + transient
    const pitchJitter = 0.96 + Math.random() * 0.08;

    const partials: Array<[number, number, number, OscillatorType]> = [
      [1480 * pitchJitter, 0.14 * amp, 0.055, "triangle"],
      [2850 * pitchJitter + amp * 260, 0.28 * amp, 0.075, "sine"],
      [4920 * pitchJitter, 0.15 * amp, 0.042, "sine"],
    ];
    for (const [freq, peak, dur, type] of partials) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0007, now + dur);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + dur + 0.005);
    }

    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(4200, now);
    bp.Q.setValueAtTime(3.2, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.24 * amp, now);
    ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.012);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(out);
    src.start(now);
    src.stop(now + 0.016);
    return;
  }

  if (kind === "gutter") {
    // Padded saddle-leather & walnut trough thud + soft secondary settle bump
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(145 + amp * 30, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32 * amp, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.14);

    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(98, now + 0.09);
    osc2.frequency.exponentialRampToValueAtTime(48, now + 0.17);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.001, now + 0.09);
    g2.gain.linearRampToValueAtTime(0.14 * amp, now + 0.095);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc2.connect(g2);
    g2.connect(out);
    osc2.start(now + 0.09);
    osc2.stop(now + 0.19);
    return;
  }

  if (kind === "hanger") {
    // Warm tasteful antique-brass chime for a 4-point hanger
    const notes = [784, 1175];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.07;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.18 * Math.max(0.5, amp), t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.42);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.45);
    });
    return;
  }

  if (kind === "round_score") {
    // Warm 2-note major chime when round points are awarded
    const notes = [523.25, 659.25];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.09;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.16 * Math.max(0.5, amp), t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.34);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.36);
    });
    return;
  }

  if (kind === "foul") {
    // Soft low muted wooden tap when a short puck is removed
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16 * amp, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.12);
  }
}
