"use strict";

let audioCtx = null;
let noiseBuffer = null;

function ensureAudioCtx() {
  if (!simParams.soundEnabled) return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
    const len = audioCtx.sampleRate * 2.0;
    noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const ch = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  }
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playNoiseBurst(duration, startFreq, endFreq, qVal, peakGain, delay = 0) {
  const ctx = ensureAudioCtx();
  if (!ctx || !noiseBuffer) return;
  const t0 = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = qVal;
  filter.frequency.setValueAtTime(Math.max(30, startFreq), t0);
  filter.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + duration);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(Math.min(0.6, peakGain), t0 + Math.min(0.03, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(t0, Math.random() * 1.0, duration + 0.05);
}

function playTone(freqStart, freqEnd, duration, type, peakGain, delay = 0) {
  const ctx = ensureAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(25, freqStart), t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(25, freqEnd), t0 + duration);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(Math.min(0.45, peakGain), t0 + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

let lastStreamSfxTime = 0;
function playToolSound(kind, scale = 1.0) {
  if (!simParams.soundEnabled) return;
  const now = performance.now();
  if (kind === "excavate") {
    if (now - lastStreamSfxTime < 65) return;
    lastStreamSfxTime = now;
    playNoiseBurst(0.11, 680 + Math.random() * 260, 180, 1.4, 0.14 * scale);
    playTone(150 + Math.random() * 40, 75, 0.09, "triangle", 0.10 * scale);
  } else if (kind === "blast") {
    playNoiseBurst(0.85, 420, 48, 0.7, 0.42 * Math.min(1.5, scale));
    playTone(115, 28, 0.65, "sine", 0.36 * Math.min(1.5, scale));
  } else if (kind === "torch") {
    if (now - lastStreamSfxTime < 75) return;
    lastStreamSfxTime = now;
    playNoiseBurst(0.14, 1400 + Math.random() * 500, 520, 1.1, 0.11);
  } else if (kind === "hydro") {
    if (now - lastStreamSfxTime < 75) return;
    lastStreamSfxTime = now;
    playNoiseBurst(0.13, 2100 + Math.random() * 600, 850, 1.8, 0.11);
  } else if (kind === "build") {
    playTone(210, 340, 0.09, "triangle", 0.15);
    playNoiseBurst(0.07, 900, 450, 2.0, 0.09);
  } else if (kind === "lava") {
    if (now - lastStreamSfxTime < 85) return;
    lastStreamSfxTime = now;
    playNoiseBurst(0.18, 1900, 620, 2.5, 0.13);
    playTone(95, 62, 0.16, "sawtooth", 0.07);
  } else if (kind === "lightning") {
    const g = Math.min(1.6, 0.28 + scale * 0.14);
    playNoiseBurst(0.28, 3600, 420, 0.9, g, 0);
    playTone(180, 34, 0.55, "sawtooth", g * 0.7, 0.02);
    playNoiseBurst(1.45, 240, 52, 0.65, g * 0.85, 0.14);
    playNoiseBurst(1.2, 160, 40, 0.55, g * 0.6, 0.45);
  }
}

/* ============================================================================
 * 2. CHUNKS (INFINITE 3D CUBIC) & INFINITE UPWARD SKY LANDMASSES
 * ============================================================================ */
