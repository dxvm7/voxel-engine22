"use strict";

function cpuRaycast(ro, rd, maxDist) {
  let fx = Math.floor(ro[0] / FINE_SIZE), fy = Math.floor(ro[1] / FINE_SIZE), fz = Math.floor(ro[2] / FINE_SIZE);
  const dx = Math.abs(rd[0]) < 1e-6 ? 1e6 : Math.abs(1 / rd[0]);
  const dy = Math.abs(rd[1]) < 1e-6 ? 1e6 : Math.abs(1 / rd[1]);
  const dz = Math.abs(rd[2]) < 1e-6 ? 1e6 : Math.abs(1 / rd[2]);
  const stepX = rd[0] < 0 ? -1 : 1, stepY = rd[1] < 0 ? -1 : 1, stepZ = rd[2] < 0 ? -1 : 1;
  let sideX = (rd[0] < 0 ? ro[0] / FINE_SIZE - fx : fx + 1 - ro[0] / FINE_SIZE) * dx;
  let sideY = (rd[1] < 0 ? ro[1] / FINE_SIZE - fy : fy + 1 - ro[1] / FINE_SIZE) * dy;
  let sideZ = (rd[2] < 0 ? ro[2] / FINE_SIZE - fz : fz + 1 - ro[2] / FINE_SIZE) * dz;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < Math.ceil((maxDist / FINE_SIZE) * 2); i++) {
    if (getFineVoxel(fx, fy, fz) > 0) return { x: fx, y: fy, z: fz, nx, ny, nz };
    if (sideX < sideY) {
      if (sideX < sideZ) { sideX += dx; fx += stepX; nx = -stepX; ny = 0; nz = 0; }
      else { sideZ += dz; fz += stepZ; nx = 0; ny = 0; nz = -stepZ; }
    } else {
      if (sideY < sideZ) { sideY += dy; fy += stepY; nx = 0; ny = -stepY; nz = 0; }
      else { sideZ += dz; fz += stepZ; nx = 0; ny = 0; nz = -stepZ; }
    }
  }
  return null;
}

const touchedBricksScratch = new Set(), touchedCellsScratch = new Map();

function excavateAt(hit, opts = {}) {
  if (!hit) return;
  const r = simParams.toolRadius + (opts.radiusBoost || 0);
  const force = (opts.forceBase || 5.8) * simParams.forceMult;
  const heatInject = opts.heatInject || 0, igniteChance = opts.igniteChance || 0;
  const center = [(hit.x + 0.5) * FINE_SIZE, (hit.y + 0.5) * FINE_SIZE, (hit.z + 0.5) * FINE_SIZE];
  touchedBricksScratch.clear(); touchedCellsScratch.clear();

  for (let fz = hit.z - r; fz <= hit.z + r; fz++)
  for (let fy = hit.y - r; fy <= hit.y + r; fy++)
  for (let fx = hit.x - r; fx <= hit.x + r; fx++) {
    const d = Math.hypot(fx - hit.x, fy - hit.y, fz - hit.z);
    if (d <= r + Math.sin(fx * 1.7 + fy * 1.1) * Math.cos(fz * 1.5 - fy * 0.9) * 0.65) {
      const { tx, ty, tz, lx, cy, lz } = coarseCoordsFromFine(fx, fy, fz);
      const cellIdx = lx + CHUNK_X * (cy + CHUNK_Y * lz);
      const ch = getChunk(tx, ty, tz, true);
      ch.impactStress[cellIdx] += force / (1.0 + d * 0.35);
      ch.heatGrid[cellIdx] = Math.max(ch.heatGrid[cellIdx], heatInject / (1.0 + d * 0.3));
      const matId = getFineVoxel(fx, fy, fz);
      if (matId > 0) {
        const brickId = ensureSubdivided(tx, ty, tz, lx, cy, lz, false);
        if (brickId >= 0) {
          brickHeat[brickId] = Math.max(brickHeat[brickId], heatInject);
          if (igniteChance > 0 && MATERIALS[matId].flammable > 0 && Math.random() < igniteChance * MATERIALS[matId].flammable) {
            brickFuel[brickId] = Math.max(brickFuel[brickId], 12.0);
            brickHeat[brickId] = Math.max(brickHeat[brickId], 16.0);
          }
          brickAtlasData[brickVoxelOffset(brickId, fx & 3, fy & 3, fz & 3)] = 0;
          brickAge[brickId] = 0;
          massLedger.solidFineMass -= MATERIALS[matId].density * FINE_VOLUME;
          spawnFragmentsFromFineVoxel(fx, fy, fz, matId, center, force, heatInject * 0.7);
          touchedBricksScratch.add(brickId);
          touchedCellsScratch.set(`${tx},${ty},${tz}:${cellIdx}`, { tx, ty, tz, cellIdx });
        }
      }
    }
  }
  for (const bId of touchedBricksScratch) uploadBrick(bId);
  for (const item of touchedCellsScratch.values()) consolidateBrickToFullVoxel(item.tx, item.ty, item.tz, item.cellIdx, false);
}

function triggerExplosion(hit) {
  const power = simParams.blastPower;
  const center = hit ? [(hit.x + 0.5) * FINE_SIZE, (hit.y + 0.5) * FINE_SIZE, (hit.z + 0.5) * FINE_SIZE] : [cam.pos[0] + camBasis.forward[0] * 14, cam.pos[1] + camBasis.forward[1] * 14, cam.pos[2] + camBasis.forward[2] * 14];
  lastBlastCenter.set(center); blastWaveAge = 0; flashIntensity = 0.85;
  playToolSound("blast", power);
  if (hit) excavateAt(hit, { radiusBoost: Math.round(2 * power), forceBase: 17.5 * power, heatInject: 20.0 * power, igniteChance: 0.75 });
  const fxCount = Math.min(36, Math.floor(18 * power));
  for (let k = 0; k < fxCount; k++) {
    const theta = Math.random() * Math.PI * 2, phi = Math.acos(2 * Math.random() - 1), spd = (5 + Math.random() * 19) * power;
    const rPick = Math.random();
    const kind = rPick < 0.36 ? PK_SPARK : (rPick < 0.68 ? PK_PLASMA : (rPick < 0.88 ? PK_FIRE : PK_GLOW));
    spawnFxParticle(kind, 0, center[0], center[1] + 0.4, center[2],
      Math.sin(phi) * Math.cos(theta) * spd, Math.abs(Math.cos(phi)) * spd + 3.0, Math.sin(phi) * Math.sin(theta) * spd,
      0.05 + Math.random() * 0.05, 0, 22.0);
  }
}

function fireTorchStream(hit) {
  playToolSound("torch");
  const origin = [cam.pos[0] + camBasis.forward[0] * 1.1 - camBasis.right[0] * 0.28, cam.pos[1] + camBasis.forward[1] * 1.1 - 0.15, cam.pos[2] + camBasis.forward[2] * 1.1 - camBasis.right[2] * 0.28];
  for (let k = 0; k < 2; k++) {
    const dx = camBasis.forward[0] + (Math.random() - 0.5) * 0.13, dy = camBasis.forward[1] + (Math.random() - 0.5) * 0.13 + 0.04, dz = camBasis.forward[2] + (Math.random() - 0.5) * 0.13;
    const len = Math.hypot(dx, dy, dz) || 1, spd = 17 + Math.random() * 9;
    const kind = Math.random() < 0.32 ? PK_SPARK : (Math.random() < 0.75 ? PK_FIRE : PK_GLOW);
    spawnFxParticle(kind, 0, origin[0], origin[1], origin[2], dx / len * spd, dy / len * spd, dz / len * spd, 0.05 + Math.random() * 0.04, 0, 24.0);
  }
  if (hit) {
    const { tx, ty, tz, lx, cy, lz } = coarseCoordsFromFine(hit.x, hit.y, hit.z);
    const ch = getChunk(tx, ty, tz, true), cellIdx = lx + CHUNK_X * (cy + CHUNK_Y * lz);
    ch.heatGrid[cellIdx] = Math.min(35, ch.heatGrid[cellIdx] + 6.5);
    const matId = getFineVoxel(hit.x, hit.y, hit.z);
    if (MATERIALS[matId].flammable > 0.15) {
      const bId = ensureSubdivided(tx, ty, tz, lx, cy, lz, false);
      if (bId >= 0) { brickHeat[bId] = Math.max(brickHeat[bId], 18.0 * MATERIALS[matId].flammable); brickFuel[bId] = Math.max(brickFuel[bId], 12.0 * MATERIALS[matId].flammable); }
    }
  }
}

function fireHydroJet(hit) {
  playToolSound("hydro");
  const origin = [cam.pos[0] + camBasis.forward[0] * 1.1 + camBasis.right[0] * 0.28, cam.pos[1] + camBasis.forward[1] * 1.1 - 0.15, cam.pos[2] + camBasis.forward[2] * 1.1 + camBasis.right[2] * 0.28];
  for (let k = 0; k < 2; k++) {
    const dx = camBasis.forward[0] + (Math.random() - 0.5) * 0.08, dy = camBasis.forward[1] + (Math.random() - 0.5) * 0.08 + 0.02, dz = camBasis.forward[2] + (Math.random() - 0.5) * 0.08;
    const len = Math.hypot(dx, dy, dz) || 1, spd = 22 + Math.random() * 6;
    const kind = Math.random() < 0.35 ? PK_GLOW : PK_WATER;
    spawnFxParticle(kind, 0, origin[0], origin[1], origin[2], dx / len * spd, dy / len * spd, dz / len * spd, 0.05, 0.4, 14.0);
  }
  if (hit) {
    const wx = hit.x + hit.nx, wy = hit.y + hit.ny, wz = hit.z + hit.nz, touched = new Set();
    if (getFineVoxel(hit.x, hit.y, hit.z) === MAT_LAVA) {
      setFineVoxel(hit.x, hit.y, hit.z, MAT_OBSIDIAN, touched); massLedger.obsidianFormed++;
      spawnFxParticle(PK_GLOW, 0, (hit.x + 0.5) * FINE_SIZE, (hit.y + 0.8) * FINE_SIZE, (hit.z + 0.5) * FINE_SIZE, 0, 4.5, 0, 0.09, 0, 12.0);
    } else if (getFineVoxel(wx, wy, wz) === 0) {
      setFineVoxel(wx, wy, wz, MAT_WATER, touched);
      massLedger.initialSolidMass += MATERIALS[MAT_WATER].density * FINE_VOLUME; massLedger.solidFineMass += MATERIALS[MAT_WATER].density * FINE_VOLUME;
    }
    for (const bId of touched) uploadBrick(bId);
  }
}

function pourLava(hit) {
  if (!hit) return;
  playToolSound("lava");
  const wx = hit.x + hit.nx, wy = hit.y + hit.ny, wz = hit.z + hit.nz, touched = new Set(), target = getFineVoxel(wx, wy, wz);
  if (target === MAT_WATER) {
    setFineVoxel(wx, wy, wz, MAT_OBSIDIAN, touched); massLedger.obsidianFormed++;
    spawnFxParticle(PK_GLOW, 0, (wx + 0.5) * FINE_SIZE, (wy + 0.8) * FINE_SIZE, (wz + 0.5) * FINE_SIZE, 0, 5.0, 0, 0.09, 0, 14.0);
  } else if (target === 0) {
    setFineVoxel(wx, wy, wz, MAT_LAVA, touched);
    massLedger.initialSolidMass += MATERIALS[MAT_LAVA].density * FINE_VOLUME; massLedger.solidFineMass += MATERIALS[MAT_LAVA].density * FINE_VOLUME;
  }
  for (const bId of touched) uploadBrick(bId);
}

function placeBuildVoxel(hit) {
  if (!hit) return;
  const px = hit.x + hit.nx, py = hit.y + hit.ny, pz = hit.z + hit.nz;
  if (getFineVoxel(px, py, pz) !== 0) return;
  playToolSound("build");
  const touched = new Set(); setFineVoxel(px, py, pz, 6, touched);
  massLedger.initialSolidMass += MATERIALS[6].density * FINE_VOLUME; massLedger.solidFineMass += MATERIALS[6].density * FINE_VOLUME;
  for (const bId of touched) uploadBrick(bId);
}

function applyRepulsor(hit) {
  playToolSound("build", 1.2);
  const center = hit ? [(hit.x + 0.5) * FINE_SIZE, (hit.y + 0.5) * FINE_SIZE, (hit.z + 0.5) * FINE_SIZE] : [cam.pos[0] + camBasis.forward[0] * 10, cam.pos[1] + camBasis.forward[1] * 10, cam.pos[2] + camBasis.forward[2] * 10];
  for (let i = 0; i < MAX_PARTICLES; i++) {
    if (!pActive[i]) continue;
    const i3 = i * 3, dx = pPos[i3] - center[0], dy = pPos[i3 + 1] - center[1], dz = pPos[i3 + 2] - center[2], dist = Math.hypot(dx, dy, dz);
    if (dist < 10.0 && dist > 0.01) {
      const f = (1.0 - dist / 10.0) * 26.0 * simParams.forceMult;
      pVel[i3] += (dx / dist) * f; pVel[i3 + 1] += (dy / dist) * f + 5.0; pVel[i3 + 2] += (dz / dist) * f; pSettleTimer[i] = 0;
    }
  }
}

function useTool(isAlt, hit) {
  vmCast = 1.0;
  if (isAlt) { if (activeTool === 4) applyRepulsor(hit); else triggerExplosion(hit); return; }
  if (activeTool === 0) { playToolSound("excavate"); excavateAt(hit, { forceBase: 5.8 }); }
  else if (activeTool === 1) triggerExplosion(hit);
  else if (activeTool === 2) fireTorchStream(hit);
  else if (activeTool === 3) fireHydroJet(hit);
  else if (activeTool === 4) placeBuildVoxel(hit);
  else if (activeTool === 5) pourLava(hit);
}

function triggerLightningStrike(targetPos = null) {
  const dev = simParams.lightningDevastation;
  let sx, sz;
  if (targetPos) { sx = targetPos[0]; sz = targetPos[2]; }
  else {
    const aimHit = cpuRaycast(cam.pos, camBasis.forward, simParams.raycastRange);
    if (aimHit) { sx = (aimHit.x + 0.5) * FINE_SIZE; sz = (aimHit.z + 0.5) * FINE_SIZE; }
    else { const dist = 16; sx = cam.pos[0] + camBasis.forward[0] * dist; sz = cam.pos[2] + camBasis.forward[2] * dist; }
  }
  const hit = cpuRaycast([sx, cam.pos[1] + CHUNK_WORLD_Y * 0.9, sz], [0, -1, 0], CHUNK_WORLD_Y * 2.0);
  const sy = hit ? (hit.y + 1) * FINE_SIZE : cam.pos[1] - 4.0;
  lightningStrikePos.set([sx, sy, sz]); lightningAge = 0; lightningFlash = Math.min(2.5, 1.0 * Math.sqrt(dev)); massLedger.lightningStrikes++;
  playToolSound("lightning", dev);
  const topY = sy + 36.0;
  for (let i = 0; i <= LIGHTNING_SEGS; i++) {
    const t = i / LIGHTNING_SEGS, jitter = (i === 0 || i === LIGHTNING_SEGS) ? 0.0 : (2.6 + dev * 0.8) * (1.0 - Math.abs(t - 0.5));
    lightningVerts[i * 3] = sx + (Math.random() - 0.5) * jitter;
    lightningVerts[i * 3 + 1] = topY * (1 - t) + sy * t;
    lightningVerts[i * 3 + 2] = sz + (Math.random() - 0.5) * jitter;
  }
  const fxCount = Math.min(36, Math.round(16 * dev));
  for (let k = 0; k < fxCount; k++) {
    const theta = Math.random() * Math.PI * 2, spd = (3 + Math.random() * 14) * Math.sqrt(dev), kind = k < fxCount * 0.4 ? PK_SPARK : (k < fxCount * 0.75 ? PK_PLASMA : PK_GLOW);
    spawnFxParticle(kind, 0, sx, sy + 0.4, sz, Math.cos(theta) * spd, (4 + Math.random() * 11) * Math.sqrt(dev), Math.sin(theta) * spd, 0.05 + Math.random() * 0.04, 0, 26.0);
  }
  if (hit) {
    const touched = new Set(), r = Math.min(10, Math.max(2, Math.round(4 * Math.pow(dev, 0.55))));
    const blastR = Math.min(7.5, 2.2 * Math.pow(dev, 0.5));
    for (let fz = hit.z - r; fz <= hit.z + r; fz++)
    for (let fy = hit.y - r; fy <= hit.y + r; fy++)
    for (let fx = hit.x - r; fx <= hit.x + r; fx++) {
      const d = Math.hypot(fx - hit.x, fy - hit.y, fz - hit.z);
      if (d > r) continue;
      const mat = getFineVoxel(fx, fy, fz);
      if (mat === MAT_SAND) { setFineVoxel(fx, fy, fz, MAT_GLASS, touched); massLedger.glassFused++; }
      else if (mat === MAT_WATER) { setFineVoxel(fx, fy, fz, 0, touched); spawnFxParticle(PK_GLOW, 0, (fx + 0.5) * FINE_SIZE, (fy + 0.6) * FINE_SIZE, (fz + 0.5) * FINE_SIZE, (Math.random()-0.5)*2, 5.5, (Math.random()-0.5)*2, 0.09, 0, 12.0); }
      else if (MATERIALS[mat].flammable > 0.15) {
        const c = coarseCoordsFromFine(fx, fy, fz), bId = ensureSubdivided(c.tx, c.ty, c.tz, c.lx, c.cy, c.lz, false);
        if (bId >= 0) { brickHeat[bId] = Math.max(brickHeat[bId], 28.0 * Math.sqrt(dev)); brickFuel[bId] = Math.max(brickFuel[bId], mat === MAT_COAL ? 24.0 : 12.0); }
      } else if (d <= blastR && mat > 0) { setFineVoxel(fx, fy, fz, 0, touched); spawnFragmentsFromFineVoxel(fx, fy, fz, mat, lightningStrikePos, 11.0 * Math.sqrt(dev), 14.0); }
    }
    for (const bId of touched) uploadBrick(bId);
  }
}

