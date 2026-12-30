"use strict";

let caAccum = 0, caScanCursor = 0;
const DIAG_DIRS = [[1,0],[-1,0],[0,1],[0,-1]];
const ALL_DIRS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];

function stepCellularVoxels(dt) {
  if (!simParams.caEnabled || nextFreeBrick === 0) return;
  const interval = 1.0 / Math.max(1, simParams.caRateHz);
  caAccum += dt;
  if (caAccum < interval) return;
  caAccum = Math.min(caAccum - interval, interval);
  const touchedBricks = new Set(), budget = Math.min(nextFreeBrick, Math.max(192, Math.ceil(nextFreeBrick * 0.35))), flip = Math.random() < 0.5 ? 1 : -1;

  for (let s = 0; s < budget; s++) {
    const bId = (caScanCursor + s) % nextFreeBrick;
    if (brickOwner[bId * 4 + 3] !== 1) continue;
    const tx = brickOwner[bId * 4], ty = brickOwnerY[bId], tz = brickOwner[bId * 4 + 1], cellIdx = brickOwner[bId * 4 + 2], ch = getChunk(tx, ty, tz, false);
    if (!ch || ch.coarseData[cellIdx * 2] !== SUBDIVIDED_FLAG || ch.coarseData[cellIdx * 2 + 1] !== bId) continue;
    const lxC = cellIdx % CHUNK_X, cyC = Math.floor(cellIdx / CHUNK_X) % CHUNK_Y, lzC = Math.floor(cellIdx / (CHUNK_X * CHUNK_Y));
    const baseFx = (tx * CHUNK_X + lxC) << 2, baseFy = (ty * CHUNK_Y + cyC) << 2, baseFz = (tz * CHUNK_Z + lzC) << 2;

    for (let ly = 0; ly < 4; ly++) for (let lz = 0; lz < 4; lz++) for (let lx = 0; lx < 4; lx++) {
      const mat = brickAtlasData[brickVoxelOffset(bId, lx, ly, lz)];
      if (mat !== MAT_SAND && mat !== MAT_CHAR && mat !== MAT_WATER && mat !== MAT_LAVA && mat !== MAT_ASH && mat !== MAT_MUD) continue;
      const fx = baseFx + lx, fy = baseFy + ly, fz = baseFz + lz;
      if (mat === MAT_LAVA || mat === MAT_WATER) {
        const opp = mat === MAT_LAVA ? MAT_WATER : MAT_LAVA;
        let reacted = false;
        for (const [ox, oy, oz] of ALL_DIRS) {
          const nbMat = getFineVoxel(fx + ox, fy + oy, fz + oz);
          if (nbMat === opp) {
            setFineVoxel(fx, fy, fz, MAT_OBSIDIAN, touchedBricks); setFineVoxel(fx + ox, fy + oy, fz + oz, MAT_OBSIDIAN, touchedBricks);
            massLedger.obsidianFormed += 2;
            spawnFxParticle(PK_GLOW, 0, (fx + 0.5) * FINE_SIZE, (fy + 0.8) * FINE_SIZE, (fz + 0.5) * FINE_SIZE, 0, 4.2, 0, 0.08, 0, 12.0);
            reacted = true; break;
          }
          if (mat === MAT_WATER && nbMat === MAT_DIRT && Math.random() < 0.08) { setFineVoxel(fx + ox, fy + oy, fz + oz, MAT_MUD, touchedBricks); massLedger.mudFormed++; }
          if (mat === MAT_LAVA && nbMat === MAT_SAND && Math.random() < 0.06) { setFineVoxel(fx + ox, fy + oy, fz + oz, MAT_GLASS, touchedBricks); massLedger.glassFused++; }
        }
        if (reacted) continue;
      }
      if (mat === MAT_SAND || mat === MAT_CHAR || mat === MAT_ASH || (mat === MAT_MUD && Math.random() < 0.25)) {
        const below = getFineVoxel(fx, fy - 1, fz);
        if (below === 0 || below === MAT_WATER) { setFineVoxel(fx, fy - 1, fz, mat, touchedBricks); setFineVoxel(fx, fy, fz, below, touchedBricks); massLedger.sandMoves++; continue; }
        const start = (Math.random() * 4) | 0;
        for (let d = 0; d < 4; d++) {
          const [ox, oz] = DIAG_DIRS[(start + d * flip + 4) & 3], nb = getFineVoxel(fx + ox, fy - 1, fz + oz);
          if (nb === 0 || nb === MAT_WATER) { setFineVoxel(fx + ox, fy - 1, fz + oz, mat, touchedBricks); setFineVoxel(fx, fy, fz, nb, touchedBricks); massLedger.sandMoves++; break; }
        }
      } else if (mat === MAT_WATER || (mat === MAT_LAVA && Math.random() < 0.45)) {
        if (getFineVoxel(fx, fy - 1, fz) === 0) { setFineVoxel(fx, fy - 1, fz, mat, touchedBricks); setFineVoxel(fx, fy, fz, 0, touchedBricks); if (mat === MAT_WATER) massLedger.waterMoves++; else massLedger.lavaMoves++; continue; }
        let moved = false; const start = (Math.random() * 4) | 0;
        for (let d = 0; d < 4; d++) {
          const [ox, oz] = DIAG_DIRS[(start + d) & 3];
          if (getFineVoxel(fx + ox, fy - 1, fz + oz) === 0) { setFineVoxel(fx + ox, fy - 1, fz + oz, mat, touchedBricks); setFineVoxel(fx, fy, fz, 0, touchedBricks); if (mat === MAT_WATER) massLedger.waterMoves++; else massLedger.lavaMoves++; moved = true; break; }
        }
        if (moved) continue;
        for (let d = 0; d < 4; d++) {
          const [ox, oz] = DIAG_DIRS[(start + d * flip + 4) & 3];
          if (getFineVoxel(fx + ox, fy, fz + oz) === 0) { setFineVoxel(fx + ox, fy, fz + oz, mat, touchedBricks); setFineVoxel(fx, fy, fz, 0, touchedBricks); if (mat === MAT_WATER) massLedger.waterMoves++; else massLedger.lavaMoves++; break; }
        }
      }
    }
  }
  caScanCursor = (caScanCursor + budget) % nextFreeBrick;
  for (const bId of touchedBricks) uploadBrick(bId);
}

let cohesionAccum = 0, brickScanCursor = 0;
function stepAutonomousAndLifespan(dt) {
  cohesionAccum += dt * Math.max(0.25, simParams.cycleRate);
  if (cohesionAccum < 0.35) return;
  const interval = 0.35; cohesionAccum -= interval; massLedger.compactionCycles++;
  const touchedBricks = new Set(), toConsolidate = [], budget = Math.min(nextFreeBrick, Math.max(256, Math.ceil(nextFreeBrick * 0.25)));
  burningBrickCount = 0;
  for (let s = 0; s < budget; s++) {
    const bId = (brickScanCursor + s) % nextFreeBrick;
    if (brickOwner[bId * 4 + 3] !== 1) continue;
    const tx = brickOwner[bId * 4], ty = brickOwnerY[bId], tz = brickOwner[bId * 4 + 1], cellIdx = brickOwner[bId * 4 + 2], ch = getChunk(tx, ty, tz, false);
    if (!ch || ch.coarseData[cellIdx * 2] !== SUBDIVIDED_FLAG || ch.coarseData[cellIdx * 2 + 1] !== bId) continue;
    let moved = false, dominantMat = 1, hasFlammable = false;
    for (let i = 0; i < 64; i++) { const m = brickAtlasData[bId * 64 + i]; if (m > 0) { dominantMat = m; if (MATERIALS[m].flammable > 0.2) hasFlammable = true; } }
    if (brickHeat[bId] > 8.0 && hasFlammable && simParams.fireSpreadRate > 0) {
      burningBrickCount++; brickFuel[bId] -= interval * simParams.fireSpreadRate;
      const lx = cellIdx % CHUNK_X, cy = Math.floor(cellIdx / CHUNK_X) % CHUNK_Y, lz = Math.floor(cellIdx / (CHUNK_X * CHUNK_Y));
      const wx = (tx * CHUNK_X + lx + 0.5) * COARSE_SIZE, wy = (ty * CHUNK_Y + cy + 0.5) * COARSE_SIZE, wz = (tz * CHUNK_Z + lz + 0.5) * COARSE_SIZE;
      if (Math.random() < 0.22) spawnFxParticle(PK_FIRE, 0, wx + (Math.random()-0.5), wy + 0.8, wz + (Math.random()-0.5), (Math.random()-0.5)*1.5, 3.2 + Math.random()*2.5, (Math.random()-0.5)*1.5, 0.06, 0, 20.0);
      if (brickFuel[bId] <= 0) {
        for (let i = 0; i < 64; i++) {
          const m = brickAtlasData[bId * 64 + i];
          if (m === 6 || m === 4 || m === MAT_BRUSH) {
            const nextM = Math.random() < 0.45 ? MAT_ASH : MAT_CHAR;
            massLedger.solidFineMass += (MATERIALS[nextM].density - MATERIALS[m].density) * FINE_VOLUME;
            brickAtlasData[bId * 64 + i] = nextM; moved = true;
            if (nextM === MAT_ASH) massLedger.ashCreated++; else massLedger.charredCount++;
          } else if (m === MAT_COAL || m === MAT_OIL || m === MAT_CHAR) {
            massLedger.solidFineMass += (MATERIALS[MAT_ASH].density - MATERIALS[m].density) * FINE_VOLUME;
            brickAtlasData[bId * 64 + i] = MAT_ASH; moved = true; massLedger.ashCreated++;
          }
        }
        brickHeat[bId] = 0;
      }
    } else brickHeat[bId] = Math.max(0, brickHeat[bId] - 1.1);
    if (simParams.cohesionEnabled && simParams.cycleRate > 0) {
      brickAge[bId] += interval * simParams.cycleRate;
      if (brickAge[bId] >= simParams.subVoxelLifespan * MATERIALS[dominantMat].lifespanMult * (0.7 + 0.3 * simParams.cohesionMult) && dominantMat !== MAT_WATER && dominantMat !== MAT_LAVA) {
        toConsolidate.push({ tx, ty, tz, cellIdx, forceDecay: true });
      }
    }
    if (moved) touchedBricks.add(bId);
  }
  if (nextFreeBrick > 0) brickScanCursor = (brickScanCursor + budget) % nextFreeBrick;
  for (const bId of touchedBricks) uploadBrick(bId);
  for (const item of toConsolidate) consolidateBrickToFullVoxel(item.tx, item.ty, item.tz, item.cellIdx, item.forceDecay);
}

function stepPhysics(dt) {
  blastWaveAge += dt; lightningAge += dt;
  lightningFlash = Math.max(0, lightningFlash - dt * 2.8);
  flashIntensity = Math.max(0, flashIntensity - dt * 3.2);
  if (simParams.stormFreq > 0.01) {
    stormAccum += dt * simParams.stormFreq;
    if (stormAccum >= 5.5 + Math.random() * 4.5) { stormAccum = 0; triggerLightningStrike(); }
  }
  for (let i = 0; i < MAX_PARTICLES; i++) {
    if (!pActive[i]) continue;
    pAge[i] += dt; const kind = pKind[i], i3 = i * 3, r = pRadius[i];
    const spec = LIGHT_FX_PALETTE[kind];
    if (spec) {
      const life = pMaxLife[i] || spec.life;
      if (pAge[i] >= life) { pActive[i] = 0; activeParticleCount--; continue; }
      const t = pAge[i] / life;
      if (kind === PK_FIRE || kind === PK_EMBER) {
        pVel[i3 + 1] += (kind === PK_FIRE ? 5.2 : 2.6) * dt;
        pVel[i3] *= 0.96; pVel[i3 + 2] *= 0.96;
        pRadius[i] = Math.max(0.02, pRadius[i] * (1.0 - 0.35 * dt));
      } else if (kind === PK_STEAM) {
        pVel[i3 + 1] += 3.0 * dt;
        pVel[i3] *= 0.95; pVel[i3 + 2] *= 0.95;
        pRadius[i] += 0.05 * dt;
      } else if (kind === PK_SPARK || kind === PK_PLASMA) {
        pVel[i3 + 1] -= simParams.particleGravity * 0.45 * dt;
        pVel[i3] *= 0.94; pVel[i3 + 2] *= 0.94;
      } else if (kind === PK_GLOW || kind === PK_WISP) {
        pVel[i3] += Math.sin(pAge[i] * 7.0 + i) * 2.5 * dt;
        pVel[i3 + 1] += (2.2 + Math.cos(pAge[i] * 5.5 + i) * 1.8) * dt;
        pVel[i3 + 2] += Math.cos(pAge[i] * 6.5 + i) * 2.5 * dt;
        pVel[i3] *= 0.95; pVel[i3 + 2] *= 0.95;
      } else if (kind === PK_WATER) {
        if (getVoxelAtWorld(pPos[i3], pPos[i3 + 1], pPos[i3 + 2]) === MAT_WATER) { pActive[i] = 0; activeParticleCount--; continue; }
        pVel[i3 + 1] -= simParams.particleGravity * 0.85 * dt;
      }
      pPos[i3] += pVel[i3] * dt;
      pPos[i3 + 1] += pVel[i3 + 1] * dt;
      pPos[i3 + 2] += pVel[i3 + 2] * dt;
      pLightPower[i] = spec.power * (1.0 - t * 0.75);
      continue;
    }
    if (simParams.particleMaxAge > 0 && pAge[i] >= simParams.particleMaxAge) {
      massLedger.activeParticleMass -= pMass[i]; massLedger.solidFineMass += pMass[i]; massLedger.reintegratedMass += pMass[i];
      pActive[i] = 0; activeParticleCount--; continue;
    }
    pVel[i3 + 1] -= simParams.particleGravity * dt;
    pPos[i3] += pVel[i3] * dt;
    pPos[i3 + 1] += pVel[i3 + 1] * dt;
    pPos[i3 + 2] += pVel[i3 + 2] * dt;
    if (getVoxelAtWorld(pPos[i3], pPos[i3 + 1] - r, pPos[i3 + 2]) > 0) {
      pPos[i3 + 1] = (Math.floor((pPos[i3 + 1] - r) / FINE_SIZE) + 1) * FINE_SIZE + r;
      if (pVel[i3 + 1] < 0) pVel[i3 + 1] = -pVel[i3 + 1] * simParams.particleBounce;
      pVel[i3] *= 0.72; pVel[i3 + 2] *= 0.72;
    }
  }
  stepCellularVoxels(dt);
  stepAutonomousAndLifespan(dt);
}

/* ============================================================================
 * 6. CAMERA, CONTROLS & RENDER LOOP
 * ============================================================================ */
