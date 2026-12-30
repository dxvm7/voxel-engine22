"use strict";

const chunks = new Map();
const chunkKey = (tx, ty, tz) => `${tx},${ty},${tz}`;

function hash2(x, z, seed = worldSeed) {
  const n = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}
function smoothNoise(x, z, seed = worldSeed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function getRiverCenterX(globalCz) {
  const phase = hash2(3.1, 7.9, worldSeed) * Math.PI * 2;
  const amp = 7.5 + hash2(11.3, 2.7, worldSeed) * 4.5;
  return Math.sin(globalCz * 0.11 + phase) * amp + (smoothNoise(0.5, globalCz * 0.08, worldSeed + 31) - 0.5) * 4.0;
}

// Per-layer staggered Sky Landmass noise so every ty >= 1 layer has distinct island layouts
function sampleSkyLandmass(gx, gz, ty = 1) {
  const fi = Math.max(0, ty - 1);
  const ox = fi * 173.5;
  const oz = fi * 317.1;
  const s = fi * 131;
  const continent = smoothNoise((gx + ox) * 0.022, (gz + oz) * 0.022, worldSeed + 503 + s);
  const detail = smoothNoise((gx + ox) * 0.072, (gz + oz) * 0.072, worldSeed + 521 + s);
  const ridge = smoothNoise((gx + ox) * 0.036, (gz + oz) * 0.036, worldSeed + 541 + s);
  const mask = continent * 0.72 + detail * 0.28;
  return { mask, detail, ridge };
}

function addChunkMass(chunk, idx, mat) {
  const prev = chunk.coarseData[idx * 2];
  if (prev > 0) {
    const pm = MATERIALS[prev].density * COARSE_VOLUME;
    massLedger.initialSolidMass -= pm;
    massLedger.solidCoarseMass -= pm;
  }
  chunk.coarseData[idx * 2] = mat;
  chunk.coarseData[idx * 2 + 1] = 0;
  if (mat > 0) {
    const m = MATERIALS[mat].density * COARSE_VOLUME;
    massLedger.initialSolidMass += m;
    massLedger.solidCoarseMass += m;
  }
}

function createChunk(tx, ty, tz) {
  const size = CHUNK_X * CHUNK_Y * CHUNK_Z;
  const chunk = {
    tx, ty, tz, key: chunkKey(tx, ty, tz),
    coarseData: new Uint32Array(size * 2),
    impactStress: new Float32Array(size),
    heatGrid: new Float32Array(size),
    dirty: true
  };
  const baseX = tx * CHUNK_X, baseY = ty * CHUNK_Y, baseZ = tz * CHUNK_Z;

  // Underground chunks (ty < 0): Infinite 3D caverns
  if (ty < 0) {
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const gz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const gx = baseX + lx;
        for (let cy = 0; cy < CHUNK_Y; cy++) {
          const gy = baseY + cy;
          const nA = smoothNoise(gx * 0.09 + gy * 0.13, gz * 0.09 - gy * 0.11, worldSeed + 401);
          const nB = smoothNoise(gx * 0.17 - gy * 0.19, gz * 0.17 + gy * 0.15, worldSeed + 409);
          const cavern = nA * 0.65 + nB * 0.35;
          if (cavern > 0.66) continue;
          let mat = 1;
          if (cavern > 0.61) mat = 2;
          else if (nB > 0.78) mat = MAT_COAL;
          else if (nA > 0.76 && gy < -6) mat = MAT_LAVA;
          else if (nA < 0.24 && gy < -4) mat = MAT_OBSIDIAN;
          addChunkMass(chunk, lx + CHUNK_X * (cy + CHUNK_Y * lz), mat);
        }
      }
    }
    chunks.set(chunk.key, chunk);
    return chunk;
  }

  // Sky chunks (ty >= 1): Infinite upward floating Sky Landmasses across every positive vertical chunk layer
  if (ty >= 1) {
    const surfaceGrid = new Int32Array(CHUNK_X * CHUNK_Z).fill(-1);
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const gz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const gx = baseX + lx;
        const { mask, detail, ridge } = sampleSkyLandmass(gx, gz, ty);
        if (mask > 0.46) {
          const t = (mask - 0.46) / 0.54;
          const baseCenterG = baseY + 8.0 + (ridge - 0.5) * 4.0;
          const topG = Math.floor(baseCenterG + Math.pow(t, 0.7) * 4.2 + detail * 1.4);
          const botG = Math.floor(baseCenterG - 1.2 - Math.pow(t, 0.85) * 5.2 - detail * 1.2);
          const localTop = Math.min(CHUNK_Y - 1, topG - baseY);
          const localBot = Math.max(0, botG - baseY);
          if (localTop >= localBot) {
            surfaceGrid[lx + lz * CHUNK_X] = localTop;
            for (let cy = localBot; cy <= localTop; cy++) {
              const gy = baseY + cy;
              let mat = 1;
              if (gy === topG) mat = (detail > 0.62) ? MAT_SAND : MAT_BRUSH;
              else if (gy === topG - 1) mat = (detail > 0.72) ? 2 : 4;
              else if (gy === botG) mat = (detail > 0.65) ? MAT_OBSIDIAN : 2;
              addChunkMass(chunk, lx + CHUNK_X * (cy + CHUNK_Y * lz), mat);
            }
          }
        }
      }
    }
    for (let t = 0; t < 3; t++) {
      const tlx = 2 + Math.floor(hash2(tx + t * 5.1, tz - t * 2.3, worldSeed + 601 + ty * 37) * (CHUNK_X - 4));
      const tlz = 2 + Math.floor(hash2(tz + t * 3.7, tx + t * 4.1, worldSeed + 613 + ty * 37) * (CHUNK_Z - 4));
      const ly = surfaceGrid[tlx + tlz * CHUNK_X];
      if (ly < 0 || ly >= CHUNK_Y - 4) continue;
      for (let h = 1; h <= 2; h++) addChunkMass(chunk, tlx + CHUNK_X * ((ly + h) + CHUNK_Y * tlz), 6);
      const cy = ly + 3;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const cx = tlx + dx, cz = tlz + dz;
        if (cx >= 0 && cx < CHUNK_X && cz >= 0 && cz < CHUNK_Z) {
          const idx = cx + CHUNK_X * (cy + CHUNK_Y * cz);
          if (chunk.coarseData[idx * 2] === 0) addChunkMass(chunk, idx, MAT_BRUSH);
        }
      }
    }
    chunks.set(chunk.key, chunk);
    return chunk;
  }

  // Surface chunks (ty === 0): Terrain, rivers, bridges, trees & ruins
  const hasBridge = (Math.abs(tz) % 2 === 0);
  const bridgeZ = baseZ + 8, bridgeCenterX = Math.round(getRiverCenterX(bridgeZ));
  const hasRuin = !hasBridge && hash2(tx * 17.3, tz * 29.1, worldSeed + 91) > 0.50;
  const ruinX = baseX + 4 + Math.floor(hash2(tx, tz, worldSeed + 5) * 8);
  const ruinZ = baseZ + 4 + Math.floor(hash2(tz, tx, worldSeed + 9) * 8);
  const waterLevelCoarse = Math.max(0, Math.min(CHUNK_Y - 3, Math.floor(simParams.riverLevelY / COARSE_SIZE)));
  const surfaceHeights = new Int32Array(CHUNK_X * CHUNK_Z);

  for (let lz = 0; lz < CHUNK_Z; lz++) {
    const gz = baseZ + lz, riverCX = getRiverCenterX(gz);
    for (let lx = 0; lx < CHUNK_X; lx++) {
      const gx = baseX + lx;
      const n1 = smoothNoise(gx * 0.08, gz * 0.08, worldSeed);
      const n2 = smoothNoise(gx * 0.22, gz * 0.22, worldSeed + 19);
      const ridge = smoothNoise(gx * 0.04, gz * 0.04, worldSeed + 71);
      const cliff = Math.pow(smoothNoise(gx * 0.055, gz * 0.055, worldSeed + 137), 2.2) * 4.5;
      const distRiver = Math.abs(gx - riverCX);
      const riverHalfW = 3.4 + n2 * 1.8;
      const riverFactor = Math.max(0, 1.0 - distRiver / riverHalfW);
      const maxH = Math.max(1, Math.min(CHUNK_Y - 3, Math.floor(3.8 + ridge * 5.8 + cliff + n1 * 2.5 + n2 * 1.2 - riverFactor * riverFactor * 6.0)));
      surfaceHeights[lx + lz * CHUNK_X] = maxH;
      const isBed = distRiver < riverHalfW * 0.85;
      const inRiverValley = distRiver < riverHalfW + 0.9;
      const isSteep = maxH > waterLevelCoarse + 4;

      for (let cy = 0; cy <= maxH; cy++) {
        let mat;
        if (cy === 0) mat = 1;
        else if (cy < maxH - 2) {
          const oreN = smoothNoise(gx * 0.19 + cy * 0.31, gz * 0.19 - cy * 0.23, worldSeed + 211);
          if (cy <= 2 && oreN > 0.82 && !isBed) mat = MAT_LAVA;
          else if (cy <= 3 && oreN > 0.78 && !isBed) mat = MAT_OBSIDIAN;
          else mat = (oreN > 0.74 && cy < maxH - 3) ? MAT_COAL : (n2 > 0.70 ? 2 : 1);
        }
        else if (isBed) mat = (cy === maxH) ? MAT_SAND : 5;
        else if (cy === maxH && distRiver < riverHalfW + 1.6) mat = (n2 > 0.78) ? MAT_OIL : MAT_SAND;
        else if (isSteep && cy >= maxH - 1) mat = (n2 > 0.62) ? 2 : 1;
        else mat = (cy === maxH && n1 > 0.56) ? MAT_BRUSH : 4;
        addChunkMass(chunk, lx + CHUNK_X * (cy + CHUNK_Y * lz), mat);
      }

      if (inRiverValley && maxH < waterLevelCoarse) {
        for (let cy = maxH + 1; cy <= waterLevelCoarse; cy++) {
          addChunkMass(chunk, lx + CHUNK_X * (cy + CHUNK_Y * lz), MAT_WATER);
        }
      }

      if (hasBridge && Math.abs(gz - bridgeZ) <= 1 && Math.abs(gx - bridgeCenterX) <= Math.ceil(riverHalfW + 2)) {
        const spanT = (gx - bridgeCenterX) / (riverHalfW + 2);
        const deckY = Math.max(waterLevelCoarse + 1, Math.round(4.8 + (1.0 - spanT * spanT) * 1.4));
        if (deckY < CHUNK_Y) addChunkMass(chunk, lx + CHUNK_X * (deckY + CHUNK_Y * lz), Math.abs(gz - bridgeZ) === 0 ? 6 : 2);
        if (Math.abs(gx - bridgeCenterX) === Math.ceil(riverHalfW)) {
          for (let py = maxH + 1; py < Math.min(deckY, CHUNK_Y); py++) addChunkMass(chunk, lx + CHUNK_X * (py + CHUNK_Y * lz), 2);
        }
      }
    }
  }

  const treeCount = 2 + Math.floor(hash2(tx * 7.1, tz * 13.7, worldSeed + 53) * 4);
  for (let t = 0; t < treeCount; t++) {
    const tlx = 2 + Math.floor(hash2(tx + t * 3.1, tz - t * 1.7, worldSeed + 301) * (CHUNK_X - 4));
    const tlz = 2 + Math.floor(hash2(tz + t * 2.3, tx + t * 5.9, worldSeed + 317) * (CHUNK_Z - 4));
    const gX = baseX + tlx, gZ = baseZ + tlz;
    if (Math.abs(gX - getRiverCenterX(gZ)) < 4.8) continue;
    if (hasBridge && Math.abs(gZ - bridgeZ) <= 3) continue;
    if (hasRuin && tlx >= (ruinX - baseX - 1) && tlx <= (ruinX - baseX + 5) && tlz >= (ruinZ - baseZ - 1) && tlz <= (ruinZ - baseZ + 5)) continue;
    const gY = surfaceHeights[tlx + tlz * CHUNK_X];
    if (gY <= waterLevelCoarse || gY >= CHUNK_Y - 5) continue;
    const groundMat = chunk.coarseData[(tlx + CHUNK_X * (gY + CHUNK_Y * tlz)) * 2];
    if (groundMat !== 4 && groundMat !== MAT_BRUSH) continue;
    const trunkH = 2 + Math.floor(hash2(gX, gZ, worldSeed + 331) * 2);
    for (let ty0 = 1; ty0 <= trunkH; ty0++) {
      addChunkMass(chunk, tlx + CHUNK_X * ((gY + ty0) + CHUNK_Y * tlz), 6);
    }
    const crownY = gY + trunkH;
    for (let dy = 0; dy <= 1; dy++) {
      const r = dy === 0 ? 1 : 0;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const cx = tlx + dx, cz = tlz + dz, cy = crownY + dy;
        if (cx < 0 || cx >= CHUNK_X || cz < 0 || cz >= CHUNK_Z || cy >= CHUNK_Y) continue;
        const idx = cx + CHUNK_X * (cy + CHUNK_Y * cz);
        if (chunk.coarseData[idx * 2] === 0) addChunkMass(chunk, idx, MAT_BRUSH);
      }
    }
  }

  if (hasRuin) {
    const rlx0 = ruinX - baseX, rlz0 = ruinZ - baseZ;
    if (rlx0 >= 0 && rlx0 + 4 < CHUNK_X && rlz0 >= 0 && rlz0 + 4 < CHUNK_Z) {
      let groundY = 4;
      for (let cy = CHUNK_Y - 3; cy >= 1; cy--) {
        const v = chunk.coarseData[((rlx0 + 2) + CHUNK_X * (cy + CHUNK_Y * (rlz0 + 2))) * 2];
        if (v > 0 && v !== MAT_WATER) { groundY = cy + 1; break; }
      }
      for (let dz = 0; dz <= 4; dz++) for (let dx = 0; dx <= 4; dx++) {
        const fIdx = (rlx0 + dx) + CHUNK_X * ((groundY - 1) + CHUNK_Y * (rlz0 + dz));
        if (chunk.coarseData[fIdx * 2] === 0) addChunkMass(chunk, fIdx, 2);
        if ((dx !== 0 && dx !== 4 && dz !== 0 && dz !== 4) || (dz === 0 && dx === 2)) continue;
        const wallH = 2 + Math.floor(hash2(baseX + dx, baseZ + dz, worldSeed + 41) * 3);
        for (let wy = 0; wy < wallH; wy++) {
          const cy = groundY + wy;
          if (cy >= CHUNK_Y - 1) continue;
          const idx = (rlx0 + dx) + CHUNK_X * (cy + CHUNK_Y * (rlz0 + dz));
          if (chunk.coarseData[idx * 2] === 0) {
            addChunkMass(chunk, idx, wy === wallH - 1 ? 6 : (hash2(dx, dz, worldSeed) > 0.7 ? MAT_COAL : 2));
          }
        }
      }
    }
  }
  chunks.set(chunk.key, chunk);
  return chunk;
}

const getChunk = (tx, ty, tz, create = false) => chunks.get(chunkKey(tx, ty, tz)) || (create ? createChunk(tx, ty, tz) : null);

function coarseCoordsFromFine(fx, fy, fz) {
  const gcx = fx >> 2, gcy = fy >> 2, gcz = fz >> 2;
  const tx = Math.floor(gcx / CHUNK_X), ty = Math.floor(gcy / CHUNK_Y), tz = Math.floor(gcz / CHUNK_Z);
  return {
    tx, ty, tz,
    lx: ((gcx % CHUNK_X) + CHUNK_X) % CHUNK_X,
    cy: ((gcy % CHUNK_Y) + CHUNK_Y) % CHUNK_Y,
    lz: ((gcz % CHUNK_Z) + CHUNK_Z) % CHUNK_Z
  };
}

