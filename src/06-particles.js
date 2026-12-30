"use strict";

const pActive = new Uint8Array(MAX_PARTICLES), pKind = new Uint8Array(MAX_PARTICLES), pMat = new Uint8Array(MAX_PARTICLES);
const pPos = new Float32Array(MAX_PARTICLES * 3), pVel = new Float32Array(MAX_PARTICLES * 3);
const pRadius = new Float32Array(MAX_PARTICLES), pMass = new Float32Array(MAX_PARTICLES), pHeat = new Float32Array(MAX_PARTICLES);
const pSettleTimer = new Float32Array(MAX_PARTICLES), pAge = new Float32Array(MAX_PARTICLES), pMaxLife = new Float32Array(MAX_PARTICLES);
const pLightPower = new Float32Array(MAX_PARTICLES), pLightColor = new Float32Array(MAX_PARTICLES * 3);
let activeParticleCount = 0, freeParticleHint = 0, recycleCursor = 0;

function acquireParticleSlot() {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const idx = (freeParticleHint + i) % MAX_PARTICLES;
    if (!pActive[idx]) { freeParticleHint = (idx + 1) % MAX_PARTICLES; return idx; }
  }
  massLedger.particleOverflows++;
  if (simParams.particleOverflowMode !== "recycle") return -1;
  let oldest = recycleCursor, maxAge = -1;
  const sampleCount = Math.min(MAX_PARTICLES, 256);
  for (let s = 0; s < sampleCount; s++) {
    const idx = (recycleCursor + s) % MAX_PARTICLES;
    if (pAge[idx] > maxAge) { maxAge = pAge[idx]; oldest = idx; }
  }
  recycleCursor = (recycleCursor + sampleCount) % MAX_PARTICLES;
  if (pKind[oldest] === PK_DEBRIS && pMass[oldest] > 0) {
    massLedger.activeParticleMass -= pMass[oldest];
    massLedger.solidFineMass += pMass[oldest];
    massLedger.reintegratedMass += pMass[oldest];
  }
  pActive[oldest] = 0; activeParticleCount--; massLedger.particleRecycled++;
  return oldest;
}

function configureParticleLight(slot, kind, matId, radius, heat) {
  const spec = LIGHT_FX_PALETTE[kind];
  const i3 = slot * 3;
  if (spec) {
    pMaxLife[slot] = spec.life * (0.8 + Math.random() * 0.4);
    pRadius[slot] = radius > 0 ? radius : spec.rad;
    pLightPower[slot] = spec.power + Math.max(0, heat - 6.0) * 0.025;
    pLightColor.set(spec.col, i3);
    return;
  }
  const c = MATERIALS[matId]?.color || [0.7, 0.7, 0.7];
  const hot = heat > 6.0 ? Math.min(1.0, (heat - 6.0) / 14.0) : 0.0;
  pMaxLife[slot] = simParams.particleMaxAge > 0 ? simParams.particleMaxAge : 18.0;
  pRadius[slot] = radius > 0 ? radius : 0.07;
  pLightPower[slot] = hot > 0.05 ? 0.25 + hot * 0.45 : 0.12;
  pLightColor.set([
    c[0] * (1.0 - hot * 0.35) + hot * 1.0,
    c[1] * (1.0 - hot * 0.45) + hot * 0.45,
    c[2] * (1.0 - hot * 0.75) + hot * 0.10
  ], i3);
}

function spawnFxParticle(kind, matId, x, y, z, vx, vy, vz, radius, massKg, heat) {
  if (simParams.particleIntensity <= 0.005 && kind === PK_DEBRIS && massKg > 0) {
    if (simParams.particleOverflowMode === "reintegrate") { massLedger.solidFineMass += massKg; massLedger.reintegratedMass += massKg; }
    else massLedger.droppedMass += massKg;
    return -1;
  }
  if (simParams.particleIntensity <= 0.005 && kind !== PK_DEBRIS) return -1;
  const slot = acquireParticleSlot();
  if (slot === -1) {
    if (kind === PK_DEBRIS && massKg > 0) {
      if (simParams.particleOverflowMode === "reintegrate") { massLedger.solidFineMass += massKg; massLedger.reintegratedMass += massKg; }
      else massLedger.droppedMass += massKg;
    }
    return -1;
  }
  const i3 = slot * 3;
  pActive[slot] = 1; pKind[slot] = kind; pMat[slot] = matId; pAge[slot] = 0;
  pPos.set([x, y, z], i3); pVel.set([vx, vy, vz], i3);
  pMass[slot] = massKg; pHeat[slot] = heat; pSettleTimer[slot] = 0;
  configureParticleLight(slot, kind, matId, radius, heat);
  if (kind === PK_DEBRIS) massLedger.activeParticleMass += massKg;
  activeParticleCount++;
  return slot;
}

function spawnFragmentsFromFineVoxel(fx, fy, fz, matId, center, force, heat = 0) {
  const mat = MATERIALS[matId];
  if (!mat || matId === 0 || matId === MAT_WATER || matId === MAT_LAVA) return;
  const voxelMass = mat.density * FINE_VOLUME;
  const cx = (fx + 0.5) * FINE_SIZE, cy = (fy + 0.5) * FINE_SIZE, cz = (fz + 0.5) * FINE_SIZE;
  let dx = cx - center[0], dy = cy - center[1], dz = cz - center[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len; dy /= len; dz /= len;
  const count = (MAX_PARTICLES - activeParticleCount) > 400 ? 2 : 1;
  const pieceMass = voxelMass / count;
  const r = Math.max(0.04, Math.min(0.11, Math.cbrt((3 * pieceMass) / (4 * Math.PI * mat.density)) * 0.65));
  for (let k = 0; k < count; k++) {
    const speed = force * (0.35 + Math.random() * 0.55);
    spawnFxParticle(PK_DEBRIS, matId,
      cx + (Math.random() - 0.5) * 0.25, cy + (Math.random() - 0.5) * 0.25, cz + (Math.random() - 0.5) * 0.25,
      dx * speed, dy * speed + 1.5, dz * speed, r, pieceMass, heat);
  }
}

/* ============================================================================
 * 4. WEBGL2 PIPELINE (Infinite Sky Landmasses + Voxel-Grid LOD)
 * ============================================================================ */
