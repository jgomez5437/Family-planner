import type { MiniGolfSoundKind } from "./miniGolfPhysics";

const MUTE_STORAGE_KEY = "family-planner:minigolf-muted";

let sharedCtx: AudioContext | null = null;
let sharedOut: AudioNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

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
  const state = sharedCtx.state as string;
  if (state === "suspended" || state === "interrupted") {
    void sharedCtx.resume().catch(() => {});
  }
  return { ctx: sharedCtx, out: sharedOut || sharedCtx.destination };
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const len = Math.floor(ctx.sampleRate * 0.25);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buf;
  return buf;
}

export function loadMiniGolfMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveMiniGolfMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
  } catch {
    /* ignore storage errors */
  }
}

export function primeMiniGolfAudio(): void {
  getAudioContext();
}

export function playMiniGolfSound(
  kind: MiniGolfSoundKind | "celebrate",
  intensity: number,
  muted: boolean
): void {
  if (muted) return;
  const audio = getAudioContext();
  if (!audio || audio.ctx.state !== "running") return;
  const { ctx, out } = audio;
  const now = ctx.currentTime;
  const amp = Math.max(0.05, Math.min(1, intensity));

  if (kind === "putt") {
    // Crisp putter-face tock
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(520 + amp * 260, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.045);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32 * amp, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.06);

    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1900, now);
    bp.Q.setValueAtTime(2.2, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.18 * amp, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.014);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(out);
    src.start(now);
    src.stop(now + 0.018);
    return;
  }

  if (kind === "wall") {
    // Warm cedar timber knock
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(240 + amp * 90, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.06);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28 * amp, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.075);
    return;
  }

  if (kind === "bumper") {
    // Playful rubber bumper boing
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(520 + amp * 160, now + 0.045);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32 * amp, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.17);
    return;
  }

  if (kind === "ball") {
    // Crisp urethane ball-to-ball click
    const pitch = 0.96 + Math.random() * 0.08;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(2550 * pitch + amp * 350, now);
    osc.frequency.exponentialRampToValueAtTime(1600 * pitch, now + 0.03);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28 * amp, now + 0.001);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.04);
    return;
  }

  if (kind === "sand") {
    // Soft sand bunker swish
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1100, now);
    bp.Q.setValueAtTime(0.9, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.14 * amp, now + 0.02);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(out);
    src.start(now);
    src.stop(now + 0.2);
    return;
  }

  if (kind === "water") {
    // Bubbly plop + filtered splash noise
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(125, now + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.26, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.16);

    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = "bandpass";
    lp.frequency.setValueAtTime(950, now);
    lp.frequency.exponentialRampToValueAtTime(420, now + 0.22);
    lp.Q.setValueAtTime(0.8, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.24, now + 0.02);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(out);
    src.start(now);
    src.stop(now + 0.25);
    return;
  }

  if (kind === "cup") {
    // Hollow plastic cup drop + secondary rattle bounce
    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(340, now);
    osc1.frequency.exponentialRampToValueAtTime(130, now + 0.08);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.001, now);
    g1.gain.linearRampToValueAtTime(0.3, now + 0.004);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc1.connect(g1);
    g1.connect(out);
    osc1.start(now);
    osc1.stop(now + 0.11);

    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(520, now + 0.085);
    osc2.frequency.exponentialRampToValueAtTime(210, now + 0.145);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.001, now + 0.085);
    g2.gain.linearRampToValueAtTime(0.18, now + 0.09);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc2.connect(g2);
    g2.connect(out);
    osc2.start(now + 0.085);
    osc2.stop(now + 0.17);
    return;
  }

  if (kind === "celebrate") {
    // Bright C6 -> E6 -> G6 chime
    const notes = [1046.5, 1318.5, 1568.0];
    notes.forEach((freq, i) => {
      const start = now + i * 0.08;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.16, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.34);
      osc.connect(g);
      g.connect(out);
      osc.start(start);
      osc.stop(start + 0.36);
    });
  }
}
