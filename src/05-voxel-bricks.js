"use strict";

let brickCapacity = 1024;
let atlasDepth = Math.ceil(brickCapacity / BRICKS_PER_SLICE) * BRICK_RES;
let atlasBX = 16, atlasBY = 8, atlasBZ = 8;
let hardwareMaxBricks = Infinity;
let brickLimitReason = "";
let brickAtlasData = new Uint8Array(brickCapacity * 64);
let brickHeat = new Float32Array(brickCapacity);
let brickFuel = new Float32Array(brickCapacity);
let brickOwner = new Int32Array(brickCapacity * 4);
let brickOwnerY = new Int32Array(brickCapacity);
let brickAge = new Float32Array(brickCapacity);
const freeBrickIds = [];
let nextFreeBrick = 0, activeBrickCount = 0, burningBrickCount = 0;

const brickOrigin = (id) => [
  (id % atlasBX) * BRICK_RES,
  (Math.floor(id / atlasBX) % atlasBY) * BRICK_RES,
  Math.floor(id / (atlasBX * atlasBY)) * BRICK_RES
];
const brickVoxelOffset = (id, lx, ly, lz) => id * 64 + lx + BRICK_RES * (ly + BRICK_RES * lz);

function atlasLayout(capacity) {
  let x = 16, y = 8, z = 8;
  const limit = Math.floor(max3DSize / BRICK_RES);
  while (x * y * z < capacity) {
    const axes = [[x,0],[y,1],[z,2]].filter(([v]) => v < limit).sort((a,b) => a[0]-b[0]);
    if (!axes.length) return null;
    const axis = axes[0][1];
    if (axis === 0) x = Math.min(limit, x * 2);
    else if (axis === 1) y = Math.min(limit, y * 2);
    else z = Math.min(limit, z * 2);
  }
  return [x,y,z];
}
function growBrickPool(minNeeded) {
  if (minNeeded <= brickCapacity) return true;
  const layout = atlasLayout(minNeeded);
  if (!layout) { brickLimitReason = "GPU 3D texture dimension limit reached"; return false; }
  const maxCapacity = layout[0]*layout[1]*layout[2];
  const newCap = Math.min(maxCapacity, Math.max(minNeeded, brickCapacity * 2));
  let arrays;
  try {
    const grow = (old, C, stride) => { const next = new C(newCap*stride); next.set(old); return next; };
    arrays = [grow(brickAtlasData,Uint8Array,64),grow(brickHeat,Float32Array,1),grow(brickFuel,Float32Array,1),grow(brickOwner,Int32Array,4),grow(brickOwnerY,Int32Array,1),grow(brickAge,Float32Array,1)];
  } catch (e) { brickLimitReason = "CPU memory allocation failed"; return false; }
  if (!rebuildBrickTexture(...layout, arrays[0])) { brickLimitReason = "GPU memory allocation failed"; return false; }
  [brickAtlasData,brickHeat,brickFuel,brickOwner,brickOwnerY,brickAge] = arrays;
  brickCapacity = newCap;
  brickLimitReason = "";
  return true;
}

function getFineVoxel(fx, fy, fz) {
  const { tx, ty, tz, lx, cy, lz } = coarseCoordsFromFine(fx, fy, fz);
  const ch = getChunk(tx, ty, tz, false);
  if (!ch) return 0;
  const ci = (lx + CHUNK_X * (cy + CHUNK_Y * lz)) * 2;
  const flag = ch.coarseData[ci];
  return flag === SUBDIVIDED_FLAG ? brickAtlasData[brickVoxelOffset(ch.coarseData[ci + 1], fx & 3, fy & 3, fz & 3)] : flag;
}
const getVoxelAtWorld = (wx, wy, wz) => getFineVoxel(Math.floor(wx / FINE_SIZE), Math.floor(wy / FINE_SIZE), Math.floor(wz / FINE_SIZE));

function ensureSubdivided(tx, ty, tz, lx, cy, lz, isAutonomous = false) {
  const ch = getChunk(tx, ty, tz, true);
  const cellIdx = lx + CHUNK_X * (cy + CHUNK_Y * lz), ci = cellIdx * 2;
  if (ch.coarseData[ci] === SUBDIVIDED_FLAG) return ch.coarseData[ci + 1];
  const baseMat = ch.coarseData[ci];
  if (baseMat === 0) return -1;
  let brickId = freeBrickIds.length > 0 ? freeBrickIds.pop() : (nextFreeBrick >= brickCapacity && !growBrickPool(nextFreeBrick + 1) ? -1 : nextFreeBrick++);
  if (brickId < 0) return -1;
  brickAtlasData.fill(baseMat, brickId * 64, brickId * 64 + 64);
  brickAge[brickId] = 0; brickHeat[brickId] = ch.heatGrid[cellIdx]; brickFuel[brickId] = MATERIALS[baseMat].flammable * 14.0;
  brickOwner.set([tx, tz, cellIdx, 1], brickId * 4);
  brickOwnerY[brickId] = ty;
  ch.coarseData[ci] = SUBDIVIDED_FLAG; ch.coarseData[ci + 1] = brickId; ch.dirty = true;
  activeBrickCount++;
  if (isAutonomous) massLedger.autoSubdividedBricks++;
  const m = MATERIALS[baseMat].density * COARSE_VOLUME;
  massLedger.solidCoarseMass -= m; massLedger.solidFineMass += m;
  return brickId;
}

function ensureSubdividedAllowEmpty(tx, ty, tz, lx, cy, lz) {
  const ch = getChunk(tx, ty, tz, true);
  const cellIdx = lx + CHUNK_X * (cy + CHUNK_Y * lz), ci = cellIdx * 2;
  if (ch.coarseData[ci] === SUBDIVIDED_FLAG) return ch.coarseData[ci + 1];
  const baseMat = ch.coarseData[ci];
  let brickId = freeBrickIds.length > 0 ? freeBrickIds.pop() : (nextFreeBrick >= brickCapacity && !growBrickPool(nextFreeBrick + 1) ? -1 : nextFreeBrick++);
  if (brickId < 0) return -1;
  brickAtlasData.fill(baseMat, brickId * 64, brickId * 64 + 64);
  brickAge[brickId] = 0; brickHeat[brickId] = ch.heatGrid[cellIdx]; brickFuel[brickId] = baseMat > 0 ? MATERIALS[baseMat].flammable * 14.0 : 0;
  brickOwner.set([tx, tz, cellIdx, 1], brickId * 4);
  brickOwnerY[brickId] = ty;
  ch.coarseData[ci] = SUBDIVIDED_FLAG; ch.coarseData[ci + 1] = brickId; ch.dirty = true;
  activeBrickCount++;
  if (baseMat > 0) {
    const m = MATERIALS[baseMat].density * COARSE_VOLUME;
    massLedger.solidCoarseMass -= m; massLedger.solidFineMass += m;
  }
  return brickId;
}

function setFineVoxel(fx, fy, fz, matId, touchedBricks) {
  const { tx, ty, tz, lx, cy, lz } = coarseCoordsFromFine(fx, fy, fz);
  const bId = matId > 0 ? ensureSubdividedAllowEmpty(tx, ty, tz, lx, cy, lz) : ensureSubdivided(tx, ty, tz, lx, cy, lz, false);
  if (bId < 0) return false;
  brickAtlasData[brickVoxelOffset(bId, fx & 3, fy & 3, fz & 3)] = matId;
  brickAge[bId] = 0;
  if (touchedBricks) touchedBricks.add(bId);
  return true;
}

const matCountsScratch = new Int32Array(MATERIALS.length);
function consolidateBrickToFullVoxel(tx, ty, tz, cellIdx, forceDecay = false) {
  const ch = getChunk(tx, ty, tz, false);
  if (!ch) return false;
  const ci = cellIdx * 2;
  if (ch.coarseData[ci] !== SUBDIVIDED_FLAG) return false;
  const brickId = ch.coarseData[ci + 1], base = brickId * 64;
  matCountsScratch.fill(0);
  let fineMass = 0, solidCount = 0, isUniform = true;
  const firstMat = brickAtlasData[base];
  for (let i = 0; i < 64; i++) {
    const m = brickAtlasData[base + i];
    if (m !== firstMat) isUniform = false;
    matCountsScratch[m]++;
    if (m > 0) { solidCount++; fineMass += MATERIALS[m].density * FINE_VOLUME; }
  }
  if ((!isUniform && !forceDecay) || brickHeat[brickId] > 0.35) return false;
  let targetMat = 0;
  if (isUniform) targetMat = firstMat;
  else if (solidCount >= simParams.consolidateMinSolid) {
    let bestCount = -1;
    for (let m = 1; m < MATERIALS.length; m++) if (matCountsScratch[m] > bestCount) { bestCount = matCountsScratch[m]; targetMat = m; }
  }
  massLedger.solidFineMass -= fineMass;
  if (targetMat > 0) { massLedger.solidCoarseMass += MATERIALS[targetMat].density * COARSE_VOLUME; massLedger.decayedToFullVoxels++; }
  ch.coarseData[ci] = targetMat; ch.coarseData[ci + 1] = 0;
  ch.impactStress[cellIdx] = 0; ch.heatGrid[cellIdx] = 0; ch.dirty = true;
  brickAge[brickId] = 0; brickHeat[brickId] = 0; brickFuel[brickId] = 0; brickOwner[brickId * 4 + 3] = 0;
  freeBrickIds.push(brickId); activeBrickCount = Math.max(0, activeBrickCount - 1); massLedger.reclaimedBricks++;
  return true;
}

/* ============================================================================
 * 3. LIGHT-EMITTING PARTICLE POOL
 * ============================================================================ */
