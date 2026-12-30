"use strict";

const DEFAULT_PARAMS = {
  renderDistance: 2, lodEnabled: true, lodDistance: 960, lodVoxelSize: 2.0, riverLevelY: 6.2,
  rayMaxSteps: 175, shadowMaxSteps: 48,
  sunElevation: 46, sunAzimuth: 53, dprCap: 2.0, showGrid: false,
  exposure: 1.0, toneMapMode: 0, bloomIntensity: 1.0, fogDensity: 0.55,
  waterReflStrength: 0.35, specularStrength: 1.0, aoStrength: 1.0,
  bumpStrength: 1.0, dynLightIntensity: 1.0, particleIntensity: 0.35, stormFreq: 0.0,
  lightningDevastation: 1.0, soundEnabled: true,
  blastPower: 1.0, fireSpreadRate: 1.3, caEnabled: true, caRateHz: 14,
  subVoxelLifespan: 10.0, forceMult: 1.0, cohesionMult: 1.0, cycleRate: 1.0,
  particleGravity: 19.6, particleBounce: 0.22, particleSettleTime: 1.2,
  particleMaxAge: 18.0, particleOverflowMode: "reintegrate",
  stressThreshold: 14.0, stressDecay: 0.85, consolidateMinSolid: 16,
  autoSubdivideEnabled: true, cohesionEnabled: true,
  toolRadius: 3, playerSize: 1.0, walkSpeed: 7.2, sprintSpeed: 12.5,
  jumpVelocity: 9.2, playerGravity: 22.0, mouseSensitivity: 0.0022,
  fovFocalLength: 1.55, raycastRange: 64.0
};

const simParams = { ...DEFAULT_PARAMS };

const massLedger = {
  initialSolidMass: 0, solidCoarseMass: 0, solidFineMass: 0,
  activeParticleMass: 0, droppedMass: 0, reintegratedMass: 0, voxelEdits: 0,
  compactionCycles: 0, compactedVoxels: 0, reclaimedBricks: 0,
  decayedToFullVoxels: 0, autoSubdividedBricks: 0,
  particleOverflows: 0, particleRecycled: 0,
  extinguishedCount: 0, charredCount: 0,
  sandMoves: 0, waterMoves: 0, lavaMoves: 0, obsidianFormed: 0,
  lightningStrikes: 0, glassFused: 0, mudFormed: 0, ashCreated: 0
};

let worldSeed = 1337;
let activeTool = 0;
let flashIntensity = 0;
const lastBlastCenter = new Float32Array([0, -100, 0]);
let blastWaveAge = 999;

const LIGHTNING_SEGS = 8;
const lightningVerts = new Float32Array((LIGHTNING_SEGS + 1) * 3);
const lightningStrikePos = new Float32Array([0, -100, 0]);
let lightningAge = 999;
let lightningFlash = 0;
let stormAccum = 0;

const MAX_DYN_LIGHTS = 6;
const dynLightPosData = new Float32Array(MAX_DYN_LIGHTS * 3);
const dynLightColData = new Float32Array(MAX_DYN_LIGHTS * 4);

const sunDir = new Float32Array([0.55, 0.78, 0.42]);
function updateSunDir() {
  const el = (simParams.sunElevation * Math.PI) / 180;
  const az = (simParams.sunAzimuth * Math.PI) / 180;
  const ce = Math.cos(el);
  sunDir[0] = Math.cos(az) * ce;
  sunDir[1] = Math.sin(el);
  sunDir[2] = Math.sin(az) * ce;
}
updateSunDir();

function showFatalError(msg) {
  const el = document.getElementById("error-banner");
  el.style.display = "block";
  el.textContent = msg;
}

/* ============================================================================
 * 1B. PROCEDURAL WEB AUDIO SOUND SYNTHESIZER
 * ============================================================================ */
