"use strict";

const canvas = document.getElementById("glcanvas");
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
if (!gl) { showFatalError("WebGL2 is required."); throw new Error("WebGL2 not supported"); }
const max3DSize = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) || 2048;
hardwareMaxBricks = Math.floor(max3DSize / BRICK_RES) ** 3;

let contextLost = false;
canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); contextLost = true; showFatalError("WebGL2 context lost."); });
canvas.addEventListener("webglcontextrestored", () => {
  contextLost = false; document.getElementById("error-banner").style.display = "none";
  allocatedLayers = 0; lastCenterTx = 1e9; resetAtlasTexture();
  syncChunkArrayTexture(
    Math.floor(cam.pos[0] / CHUNK_WORLD_X),
    Math.floor(cam.pos[1] / CHUNK_WORLD_Y),
    Math.floor(cam.pos[2] / CHUNK_WORLD_Z)
  );
});

function createProgram(vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

const VOXEL_VS = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0,-1.0), vec2(3.0,-1.0), vec2(-1.0,3.0));
out vec2 vUV;
void main() { vUV = POS[gl_VertexID] * 0.5 + 0.5; gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0); }`;

const VOXEL_FS = `#version 300 es
precision highp float;
precision highp usampler3D;
precision highp usampler2DArray;
in vec2 vUV;
out vec4 fragColor;

uniform usampler2DArray uChunkArray;
uniform usampler3D uBrickAtlas;
uniform ivec3 uAtlasGrid;
uniform ivec3 uPlayerChunk;
uniform int uRenderDist, uRenderDistY, uNumChunks, uHasHit, uShowGrid, uMaxRaySteps, uMaxShadowSteps;
uniform ivec3 uChunkSize, uHitFine, uHitNormal;
uniform vec2 uResolution;
uniform vec3 uCamPos, uSunDir;
uniform mat3 uCamMat;
uniform float uTime, uFovFocal;
uniform float uExposure, uBloomInt, uFogDensity, uWaterRefl, uSpecStrength, uAOStrength, uBumpStrength, uDynLightInt;
uniform int uToneMapMode, uNumDynLights;
uniform vec3 uDynLightPos[6];
uniform vec4 uDynLightCol[6];
uniform float uLightningAge;
uniform vec3 uLightningVerts[9];
uniform mat4 uViewProj;
uniform int uLodEnabled;
uniform float uLodDist, uLodVoxelSize, uWorldSeed, uRiverLevelY;

const float COARSE_SIZE = 2.0, FINE_SIZE = 0.5;
const int BRICK_RES = 4;

vec3 acesFilm(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 applyToneMap(vec3 col) {
  col *= uExposure;
  if (uToneMapMode == 0) return acesFilm(col);
  if (uToneMapMode == 1) return col / (col + vec3(1.0));
  return clamp(col, 0.0, 1.0);
}
float distToSegment(vec3 p, vec3 a, vec3 b) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

float hash2S(vec2 p, float seed) {
  return fract(sin(dot(p, vec2(127.1, 311.7)) + seed * 74.7) * 43758.5453123);
}
float smoothNoiseS(vec2 p, float seed) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash2S(i, seed);
  float b = hash2S(i + vec2(1.0, 0.0), seed);
  float c = hash2S(i + vec2(0.0, 1.0), seed);
  float d = hash2S(i + vec2(1.0, 1.0), seed);
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
float getRiverCenterXS(float gz) {
  float phase = hash2S(vec2(3.1, 7.9), uWorldSeed) * 6.2831853;
  float amp = 7.5 + hash2S(vec2(11.3, 2.7), uWorldSeed) * 4.5;
  return sin(gz * 0.11 + phase) * amp + (smoothNoiseS(vec2(0.5, gz * 0.08), uWorldSeed + 31.0) - 0.5) * 4.0;
}
float sampleGroundHeightWorld(vec2 wxz, out float riverFactor, out float n1, out float n2) {
  vec2 g = wxz / COARSE_SIZE;
  n1 = smoothNoiseS(g * 0.08, uWorldSeed);
  n2 = smoothNoiseS(g * 0.22, uWorldSeed + 19.0);
  float ridge = smoothNoiseS(g * 0.04, uWorldSeed + 71.0);
  float cliff = pow(smoothNoiseS(g * 0.055, uWorldSeed + 137.0), 2.2) * 4.5;
  float distRiver = abs(g.x - getRiverCenterXS(g.y));
  float riverHalfW = 3.4 + n2 * 1.8;
  riverFactor = max(0.0, 1.0 - distRiver / riverHalfW);
  float maxH = clamp(floor(3.8 + ridge * 5.8 + cliff + n1 * 2.5 + n2 * 1.2 - riverFactor * riverFactor * 6.0), 1.0, 13.0);
  return (maxH + 1.0) * COARSE_SIZE;
}
void sampleSkySlabWorldLayer(vec2 wxz, int layerIdx, out float botY, out float topY, out float mask, out float detail) {
  if (layerIdx < 1) { botY = 1e6; topY = -1e6; mask = 0.0; detail = 0.0; return; }
  float fi = float(layerIdx - 1);
  vec2 offset = vec2(fi * 173.5, fi * 317.1);
  float seedOff = fi * 131.0;
  vec2 g = wxz / COARSE_SIZE;
  float continent = smoothNoiseS((g + offset) * 0.022, uWorldSeed + 503.0 + seedOff);
  detail = smoothNoiseS((g + offset) * 0.072, uWorldSeed + 521.0 + seedOff);
  float ridge = smoothNoiseS((g + offset) * 0.036, uWorldSeed + 541.0 + seedOff);
  mask = continent * 0.72 + detail * 0.28;
  if (mask <= 0.46) { botY = 1e6; topY = -1e6; return; }
  float t = (mask - 0.46) / 0.54;
  float chunkWorldY = float(uChunkSize.y) * COARSE_SIZE;
  float layerBaseY = float(layerIdx) * chunkWorldY;
  float baseCenterY = layerBaseY + 16.0 + (ridge - 0.5) * 8.0;
  topY = baseCenterY + (pow(t, 0.7) * 8.4 + detail * 2.8);
  botY = baseCenterY - (2.4 + pow(t, 0.85) * 10.4 + detail * 2.4);
}

int findChunkLayer(ivec3 tc) {
  int span = uRenderDist * 2 + 1;
  int spanY = uRenderDistY * 2 + 1;
  ivec3 rel = tc - (uPlayerChunk - ivec3(uRenderDist, uRenderDistY, uRenderDist));
  if (any(lessThan(rel, ivec3(0))) || rel.x >= span || rel.y >= spanY || rel.z >= span) return -1;
  int layer = (rel.y * span + rel.z) * span + rel.x;
  return (layer >= 0 && layer < uNumChunks) ? layer : -1;
}
bool inLoadedChunkBounds(vec3 p) {
  ivec3 minC = (uPlayerChunk - ivec3(uRenderDist, uRenderDistY, uRenderDist)) * uChunkSize;
  ivec3 maxC = (uPlayerChunk + ivec3(uRenderDist, uRenderDistY, uRenderDist) + ivec3(1)) * uChunkSize;
  vec3 bMin = vec3(minC) * COARSE_SIZE;
  vec3 bMax = vec3(maxC) * COARSE_SIZE;
  return all(greaterThanEqual(p, bMin)) && all(lessThanEqual(p, bMax));
}
uvec2 fetchCoarse(ivec3 cPos) {
  ivec3 tc = ivec3(floor(vec3(cPos) / vec3(uChunkSize)));
  int layer = findChunkLayer(tc);
  if (layer < 0) return uvec2(0u);
  ivec3 lc = cPos - tc * uChunkSize;
  return texelFetch(uChunkArray, ivec3(lc.x, lc.y + lc.z * uChunkSize.y, layer), 0).rg;
}
ivec3 brickOrigin(uint b) {
  int id = int(b);
  return ivec3((id % uAtlasGrid.x) * BRICK_RES, ((id / uAtlasGrid.x) % uAtlasGrid.y) * BRICK_RES, (id / (uAtlasGrid.x * uAtlasGrid.y)) * BRICK_RES);
}
float hash31(vec3 p) {
  p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z);
}
vec3 getMaterialColor(uint id, vec3 pos) {
  float h = hash31(floor(pos * 8.0));
  float grain = (h - 0.5) * 0.08;
  if (id == 1u) { float strata = sin(pos.y * 5.2 + sin(pos.x * 0.9 + pos.z * 0.7) * 0.6) * 0.045; return vec3(0.46, 0.48, 0.52) + strata + grain * 0.9; }
  if (id == 2u) { float mortar = smoothstep(0.0, 0.08, abs(fract(pos.x * 1.5) - 0.5)) * smoothstep(0.0, 0.08, abs(fract(pos.z * 1.5) - 0.5)); return mix(vec3(0.36, 0.36, 0.35), vec3(0.62, 0.60, 0.57) + grain, mortar); }
  if (id == 3u) { float ripple = sin(pos.x * 3.8 + pos.z * 2.4 + sin(pos.z * 1.5) * 0.8) * 0.04; return vec3(0.79, 0.66, 0.45) + ripple + grain * 0.8; }
  if (id == 4u) return vec3(0.43, 0.28, 0.17) + grain * 1.1;
  if (id == 5u) return vec3(0.34, 0.27, 0.21) + grain * 0.7;
  if (id == 6u) { float ring = sin((pos.x * 8.0 + sin(pos.z * 2.5) * 1.2 + pos.y * 2.0)) * 0.055; return vec3(0.56, 0.36, 0.19) + ring + grain * 0.4; }
  if (id == 7u) return vec3(0.13, 0.12, 0.12) + grain * 0.4;
  if (id == 8u) { float caustic = sin(pos.x * 4.2 + uTime * 3.1) * cos(pos.z * 3.8 - uTime * 2.6); return mix(vec3(0.08, 0.40, 0.74), vec3(0.28, 0.72, 0.92), smoothstep(0.55, 0.98, caustic) * 0.45); }
  if (id == 9u) { float v1 = sin(pos.x * 4.8 + uTime * 1.7 + cos(pos.z * 4.1 - uTime * 1.2)); float v2 = cos(pos.z * 5.6 - uTime * 1.4 + sin(pos.x * 3.9 + uTime * 1.1)); return mix(vec3(0.18, 0.05, 0.02), vec3(1.0, 0.68, 0.12), pow(0.5 + 0.5 * v1 * v2, 2.2)); }
  if (id == 10u) return vec3(0.09, 0.06, 0.14) + grain * 0.25;
  if (id == 11u) return vec3(0.42, 0.51, 0.19) + grain * 1.25;
  if (id == 12u) return vec3(0.15, 0.16, 0.18) + sin(pos.y * 7.0 + pos.x * 3.0) * 0.03 + grain * 0.5;
  if (id == 13u) return vec3(0.12, 0.09, 0.07) + grain * 0.2;
  if (id == 14u) return vec3(0.72, 0.92, 0.98) + grain * 0.15;
  if (id == 15u) return vec3(0.56, 0.56, 0.58) + grain * 0.6;
  if (id == 16u) return vec3(0.24, 0.17, 0.11) + grain * 0.5;
  return vec3(1.0, 0.0, 1.0);
}
bool isFineSolid(ivec3 fp) {
  uvec2 cell = fetchCoarse(fp >> 2);
  if (cell.r == 0u) return false;
  return cell.r != 255u ? true : texelFetch(uBrickAtlas, brickOrigin(cell.g) + (fp & 3), 0).r > 0u;
}
float computeAO(ivec3 fp, ivec3 norm) {
  float occ = 0.0;
  for (int dz = -1; dz <= 1; dz++) for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    if (dx == 0 && dy == 0 && dz == 0) continue;
    vec3 o = vec3(dx, dy, dz);
    if (dot(o, vec3(norm)) > 0.0 && isFineSolid(fp + ivec3(dx, dy, dz))) occ += 1.0 / (0.65 + dot(o, o) * 0.35);
  }
  return clamp(1.0 - occ * 0.105 * uAOStrength, 0.28, 1.0);
}
vec3 computeMaterialNormal(uint id, ivec3 fp, vec3 fallbackNorm, vec3 worldPos) {
  if (id == 8u) {
    float w1 = cos(worldPos.x * 3.4 + uTime * 3.2) * sin(worldPos.z * 2.9 - uTime * 2.3);
    float w2 = sin(worldPos.x * 5.8 - uTime * 2.1) * cos(worldPos.z * 5.1 + uTime * 2.9);
    return normalize(fallbackNorm + vec3(w1 * 0.14 + w2 * 0.06, 0.0, w2 * 0.14 - w1 * 0.06) * uBumpStrength);
  }
  if (id == 9u) {
    return normalize(fallbackNorm + vec3(sin(worldPos.x * 4.5 + uTime * 1.4) * 0.10, 0.0, cos(worldPos.z * 4.5 - uTime * 1.2) * 0.10) * uBumpStrength);
  }
  vec3 grad = vec3(0.0);
  for (int dz = -1; dz <= 1; dz++) for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    if (dx == 0 && dy == 0 && dz == 0) continue;
    vec3 o = vec3(dx, dy, dz);
    grad -= o * ((isFineSolid(fp + ivec3(dx, dy, dz)) ? 1.0 : 0.0) / max(dot(o, o), 1.0));
  }
  float micro = (id == 3u) ? sin(worldPos.x * 6.0 + worldPos.z * 4.0) * 0.09 : sin(worldPos.x * 5.6 + worldPos.z * 4.1) * cos(worldPos.y * 6.8) * 0.11;
  vec3 n = length(grad) > 0.05 ? normalize(mix(fallbackNorm, normalize(grad), 0.72 * clamp(uBumpStrength, 0.0, 1.35))) : fallbackNorm;
  return normalize(n + vec3(micro, micro * 0.35, -micro) * uBumpStrength);
}
bool traceBrick(vec3 roLocal, vec3 rd, uint brickId, ivec3 coarsePos, out ivec3 outFine, out ivec3 outNorm, out uint outMat, out float outDistLocal) {
  ivec3 origin = brickOrigin(brickId);
  vec3 p = clamp(roLocal, vec3(0.0005), vec3(3.9995));
  ivec3 mapPos = ivec3(floor(p));
  vec3 deltaDist = abs(1.0 / max(abs(rd), vec3(1e-6)));
  ivec3 rayStep = ivec3(sign(rd));
  vec3 sideDist = (sign(rd) * (vec3(mapPos) - p) + (sign(rd) * 0.5) + 0.5) * deltaDist;
  bvec3 mask = bvec3(false);
  for (int i = 0; i < 16; i++) {
    if (any(lessThan(mapPos, ivec3(0))) || any(greaterThanEqual(mapPos, ivec3(4)))) return false;
    uint v = texelFetch(uBrickAtlas, origin + mapPos, 0).r;
    if (v > 0u) {
      outFine = (coarsePos << 2) + mapPos; outMat = v;
      if (mask.x) { outNorm = ivec3(-rayStep.x,0,0); outDistLocal = sideDist.x - deltaDist.x; }
      else if (mask.y) { outNorm = ivec3(0,-rayStep.y,0); outDistLocal = sideDist.y - deltaDist.y; }
      else if (mask.z) { outNorm = ivec3(0,0,-rayStep.z); outDistLocal = sideDist.z - deltaDist.z; }
      else { outNorm = ivec3(0,1,0); outDistLocal = 0.0; }
      return true;
    }
    if (sideDist.x < sideDist.y) {
      if (sideDist.x < sideDist.z) { sideDist.x += deltaDist.x; mapPos.x += rayStep.x; mask = bvec3(true,false,false); }
      else { sideDist.z += deltaDist.z; mapPos.z += rayStep.z; mask = bvec3(false,false,true); }
    } else {
      if (sideDist.y < sideDist.z) { sideDist.y += deltaDist.y; mapPos.y += rayStep.y; mask = bvec3(false,true,false); }
      else { sideDist.z += deltaDist.z; mapPos.z += rayStep.z; mask = bvec3(false,false,true); }
    }
  }
  return false;
}
bool traceWorld(vec3 ro, vec3 rd, int maxSteps, out ivec3 hitFine, out ivec3 hitNorm, out uint hitMat, out float hitDist, out int hitLevel) {
  if (maxSteps <= 0) return false;
  float maxRayDist = float(uRenderDist) * float(uChunkSize.x) * COARSE_SIZE * 1.45;
  vec3 pCoarse = ro / COARSE_SIZE;
  ivec3 mapPos = ivec3(floor(pCoarse));
  vec3 deltaDist = abs(1.0 / max(abs(rd), vec3(1e-6)));
  ivec3 rayStep = ivec3(sign(rd));
  vec3 sideDist = (sign(rd) * (vec3(mapPos) - pCoarse) + (sign(rd) * 0.5) + 0.5) * deltaDist;
  bvec3 mask = bvec3(false);
  float lastT = 0.0;
  for (int i = 0; i < maxSteps; i++) {
    if (lastT > maxRayDist) break;
    uvec2 cell = fetchCoarse(mapPos);
    if (cell.r > 0u) {
      float tEnter = 0.0; ivec3 enterNorm = ivec3(0,1,0);
      if (mask.x) { enterNorm = ivec3(-rayStep.x,0,0); tEnter = sideDist.x - deltaDist.x; }
      else if (mask.y) { enterNorm = ivec3(0,-rayStep.y,0); tEnter = sideDist.y - deltaDist.y; }
      else if (mask.z) { enterNorm = ivec3(0,0,-rayStep.z); tEnter = sideDist.z - deltaDist.z; }
      float worldEnter = max(0.0, tEnter * COARSE_SIZE);
      if (cell.r == 255u) {
        vec3 pLocal = ((ro + rd * worldEnter) - vec3(mapPos) * COARSE_SIZE) / FINE_SIZE;
        ivec3 bFine, bNorm; uint bMat; float bDistLocal;
        if (traceBrick(pLocal, rd, cell.g, mapPos, bFine, bNorm, bMat, bDistLocal)) {
          hitFine = bFine; hitNorm = (bDistLocal <= 0.0001) ? enterNorm : bNorm;
          hitMat = bMat; hitDist = worldEnter + bDistLocal * FINE_SIZE; hitLevel = 1;
          return true;
        }
      } else {
        hitFine = ivec3(floor(((ro + rd * worldEnter) - vec3(enterNorm) * 0.01) / FINE_SIZE));
        hitNorm = enterNorm; hitMat = cell.r; hitDist = worldEnter; hitLevel = 0;
        return true;
      }
    }
    if (sideDist.x < sideDist.y) {
      if (sideDist.x < sideDist.z) { lastT = sideDist.x * COARSE_SIZE; sideDist.x += deltaDist.x; mapPos.x += rayStep.x; mask = bvec3(true,false,false); }
      else { lastT = sideDist.z * COARSE_SIZE; sideDist.z += deltaDist.z; mapPos.z += rayStep.z; mask = bvec3(false,false,true); }
    } else {
      if (sideDist.y < sideDist.z) { lastT = sideDist.y * COARSE_SIZE; sideDist.y += deltaDist.y; mapPos.y += rayStep.y; mask = bvec3(false,true,false); }
      else { lastT = sideDist.z * COARSE_SIZE; sideDist.z += deltaDist.z; mapPos.z += rayStep.z; mask = bvec3(false,false,true); }
    }
  }
  return false;
}

bool traceLodWorld(vec3 ro, vec3 rd, float startT, float maxT, out float hitDist, out vec3 hitNormal, out vec3 hitColor, out bool isWater) {
  isWater = false;
  float t = max(1.0, startT);
  float wl = (floor(uRiverLevelY / COARSE_SIZE) + 1.0) * COARSE_SIZE;
  float chunkWorldY = float(uChunkSize.y) * COARSE_SIZE;
  float vox = max(0.5, uLodVoxelSize);

  for (int i = 0; i < 160; i++) {
    float step = clamp(t * 0.03, max(1.0, vox * 0.65), 10.0);
    float prevT = t;
    t += step;
    if (t > maxT) break;
    vec3 p = ro + rd * t;
    if (inLoadedChunkBounds(p)) continue;

    vec3 qp = (floor(p / vox) + 0.5) * vox;
    float rf, n1, n2, smask, sdet;
    float gh = sampleGroundHeightWorld(qp.xz, rf, n1, n2);
    float effH = max(gh, rf > 0.2 ? wl : -100.0);

    if (qp.y <= effH) {
      float a = prevT, b = t;
      for (int r = 0; r < 5; r++) {
        float m = 0.5 * (a + b);
        vec3 mp = ro + rd * m;
        vec3 qmp = (floor(mp / vox) + 0.5) * vox;
        float mgh = sampleGroundHeightWorld(qmp.xz, rf, n1, n2);
        float meff = max(mgh, rf > 0.2 ? wl : -100.0);
        if (qmp.y <= meff) b = m; else a = m;
      }
      hitDist = b;
      vec3 hp = ro + rd * b;
      if (inLoadedChunkBounds(hp)) continue;
      vec3 qhp = (floor(hp / vox) + 0.5) * vox;
      float hgh = sampleGroundHeightWorld(qhp.xz, rf, n1, n2);
      if (rf > 0.2 && hgh < wl - 0.1) {
        isWater = true;
        hitNormal = vec3(0.0, 1.0, 0.0);
        hitColor = getMaterialColor(8u, qhp);
      } else {
        float eps = max(2.0, vox);
        float hx = sampleGroundHeightWorld(qhp.xz + vec2(eps, 0.0), rf, n1, n2);
        float hz = sampleGroundHeightWorld(qhp.xz + vec2(0.0, eps), rf, n1, n2);
        hitNormal = normalize(vec3(hgh - hx, eps, hgh - hz));
        uint mat = (rf > 0.15) ? 3u : ((hgh > wl + 8.0) ? 1u : (n1 > 0.56 ? 11u : 4u));
        hitColor = getMaterialColor(mat, qhp);
      }
      return true;
    }

    int layerIdx = int(floor(qp.y / chunkWorldY));
    if (layerIdx >= 1) {
      float sBot, sTop;
      sampleSkySlabWorldLayer(qp.xz, layerIdx, sBot, sTop, smask, sdet);
      if (sTop > sBot && qp.y >= sBot && qp.y <= sTop) {
        float a = prevT, b = t;
        for (int r = 0; r < 5; r++) {
          float m = 0.5 * (a + b);
          vec3 mp = ro + rd * m;
          vec3 qmp = (floor(mp / vox) + 0.5) * vox;
          int mLayer = int(floor(qmp.y / chunkWorldY));
          float mb, mt, mm, md;
          sampleSkySlabWorldLayer(qmp.xz, mLayer, mb, mt, mm, md);
          if (mt > mb && qmp.y >= mb && qmp.y <= mt) b = m; else a = m;
        }
        hitDist = b;
        vec3 lp = ro + rd * b;
        if (inLoadedChunkBounds(lp)) continue;
        vec3 qlp = (floor(lp / vox) + 0.5) * vox;
        int hitLayer = int(floor(qlp.y / chunkWorldY));
        sampleSkySlabWorldLayer(qlp.xz, hitLayer, sBot, sTop, smask, sdet);
        if (qlp.y > sTop - max(1.5, vox * 0.75)) hitNormal = vec3(0.0, 1.0, 0.0);
        else if (qlp.y < sBot + max(1.5, vox * 0.75)) hitNormal = vec3(0.0, -1.0, 0.0);
        else {
          float eps = max(2.0, vox);
          float b1, t1, m1, d1;
          sampleSkySlabWorldLayer(qlp.xz + vec2(eps, 0.0), hitLayer, b1, t1, m1, d1);
          float b2, t2, m2, d2;
          sampleSkySlabWorldLayer(qlp.xz + vec2(0.0, eps), hitLayer, b2, t2, m2, d2);
          hitNormal = normalize(vec3(smask - m1, 0.15, smask - m2));
        }
        uint mat = (hitNormal.y > 0.6) ? (sdet > 0.62 ? 3u : 11u) : ((hitNormal.y < -0.5) ? 2u : 1u);
        hitColor = getMaterialColor(mat, qlp);
        return true;
      }
    }
  }
  return false;
}

vec3 skyColor(vec3 rd) {
  float sunAmt = max(dot(rd, uSunDir), 0.0);
  vec3 horizonCol = mix(vec3(0.70, 0.80, 0.90), vec3(0.98, 0.82, 0.62), pow(sunAmt, 4.0) * 0.45);
  vec3 zenithCol = vec3(0.14, 0.36, 0.72);
  vec3 sky = mix(horizonCol, zenithCol, pow(max(rd.y, 0.0), 0.55));
  float sunDisc = smoothstep(0.9965, 0.9992, sunAmt) * 6.5 * uBloomInt;
  float sunHalo = (pow(sunAmt, 42.0) * 0.85 + pow(sunAmt, 8.0) * 0.22) * (0.4 + 0.6 * uBloomInt);
  return sky + vec3(1.0, 0.90, 0.72) * (sunHalo + sunDisc);
}
void writeDepth(vec3 p) {
  vec4 c = uViewProj * vec4(p, 1.0);
  gl_FragDepth = clamp((c.z / c.w) * 0.5 + 0.5, 0.0, 1.0);
}
void main() {
  vec2 ndc = vUV * 2.0 - 1.0;
  ndc.x *= uResolution.x / uResolution.y;
  vec3 rd = normalize(uCamMat * normalize(vec3(ndc, uFovFocal)));
  ivec3 hitFine, hitNorm; uint hitMat; float hitDist; int hitLevel;
  bool hitSolid = traceWorld(uCamPos, rd, uMaxRaySteps, hitFine, hitNorm, hitMat, hitDist, hitLevel);
  float voxelEdgeDist = float(uRenderDist) * float(uChunkSize.x) * COARSE_SIZE * 0.98;
  float maxFogDist = uLodEnabled == 1 ? max(uLodDist, voxelEdgeDist * 1.5) : voxelEdgeDist * 1.45;

  if (hitSolid) {
    vec3 hitPoint = uCamPos + rd * hitDist;
    vec3 flatN = vec3(hitNorm);
    vec3 N = computeMaterialNormal(hitMat, hitFine, flatN, hitPoint);
    vec3 albedo = pow(max(getMaterialColor(hitMat, hitPoint), vec3(0.0)), vec3(2.2));
    float ao = computeAO(hitFine, hitNorm);
    ivec3 shFine, shNorm; uint shMat; float shDist; int shLvl;
    bool inShadow = traceWorld(hitPoint + flatN * 0.05, uSunDir, uMaxShadowSteps, shFine, shNorm, shMat, shDist, shLvl);
    float diff = max(dot(N, uSunDir), 0.0);
    float hemi = 0.5 + 0.5 * N.y;
    vec3 ambient = mix(vec3(0.20, 0.18, 0.22), vec3(0.38, 0.54, 0.78), hemi) * 0.78 * ao;
    float fresnel = pow(1.0 - max(dot(N, -rd), 0.0), 3.6);
    vec3 col = albedo * (ambient + vec3(1.0, 0.93, 0.80) * diff * (inShadow ? 0.16 : 1.0) * 1.32) + vec3(0.45, 0.62, 0.86) * fresnel * 0.09 * ao;
    if (uDynLightInt > 0.001) {
      for (int li = 0; li < 6; li++) {
        if (li >= uNumDynLights) break;
        float lInt = uDynLightCol[li].a * uDynLightInt;
        if (lInt < 0.01) continue;
        vec3 tl = uDynLightPos[li] - hitPoint;
        float att = lInt / (1.0 + dot(tl, tl) * 0.055);
        col += albedo * uDynLightCol[li].rgb * (0.28 + 0.72 * max(dot(N, normalize(tl)), 0.0)) * att * 2.2;
      }
    }
    if (hitMat == 9u) col = albedo * (1.85 * (0.45 + 0.55 * uBloomInt));
    if (hitMat == 8u) {
      float spec = pow(max(dot(reflect(-uSunDir, N), -rd), 0.0), 72.0);
      col = mix(col, skyColor(reflect(rd, N)), clamp(uWaterRefl + fresnel * (0.35 + uWaterRefl * 0.5), 0.0, 0.90)) + vec3(1.0, 0.98, 0.95) * spec * 1.35 * uSpecStrength;
    } else if (hitMat == 10u || hitMat == 13u || hitMat == 14u) {
      float shin = (hitMat == 14u) ? 96.0 : ((hitMat == 10u) ? 64.0 : 38.0);
      float spec = pow(max(dot(reflect(-uSunDir, N), -rd), 0.0), shin);
      float rMix = (hitMat == 14u) ? 0.52 : ((hitMat == 10u) ? 0.44 : 0.22);
      col = mix(col, skyColor(reflect(rd, N)), fresnel * rMix) + vec3(0.88, 0.92, 1.0) * spec * (hitMat == 14u ? 1.45 : (hitMat == 10u ? 0.85 : 0.35)) * uSpecStrength;
    }
    if (uShowGrid == 1) {
      vec3 g = fract(hitPoint / (COARSE_SIZE * float(uChunkSize.x)));
      if (step(0.985, g.x) + step(0.985, g.z) > 0.0) col = mix(col, vec3(1.0, 0.75, 0.2), 0.45);
      else if (hitLevel == 1) col = mix(col, vec3(0.1, 0.85, 1.0), 0.22);
    }
    if (uHasHit == 1 && hitFine == uHitFine && hitNorm == uHitNormal) col = mix(col, vec3(0.45, 0.88, 1.0), 0.32);
    float fog = clamp(hitDist / maxFogDist, 0.0, 1.0);
    col = mix(col, skyColor(rd), clamp(1.0 - exp(-fog * fog * 2.1 * uFogDensity), 0.0, 0.92));
    if (uLightningAge < 0.42) {
      float fade = (1.0 - uLightningAge / 0.42), minBoltD = 1e6;
      for (int s = 0; s < 8; s++) {
        vec3 mid = 0.5 * (uLightningVerts[s] + uLightningVerts[s + 1]);
        float tMid = dot(mid - uCamPos, rd);
        if (tMid > 0.0 && tMid < hitDist + 2.0) minBoltD = min(minBoltD, distToSegment(uCamPos + rd * tMid, uLightningVerts[s], uLightningVerts[s + 1]));
      }
      col += vec3(0.75, 0.90, 1.0) * (exp(-minBoltD * 3.8) * 5.0 + exp(-minBoltD * 0.55) * 1.2 * uBloomInt) * fade * fade;
    }
    fragColor = vec4(pow(applyToneMap(col), vec3(1.0 / 2.2)), 1.0);
    writeDepth(hitPoint);
  } else {
    vec3 col = skyColor(rd);
    bool lodHit = false;
    float lodDist = 1e6;
    if (uLodEnabled == 1) {
      vec3 lodN, lodAlbedo; bool lodWater;
      lodHit = traceLodWorld(uCamPos, rd, 2.0, uLodDist, lodDist, lodN, lodAlbedo, lodWater);
      if (lodHit) {
        vec3 hp = uCamPos + rd * lodDist;
        vec3 alb = pow(max(lodAlbedo, vec3(0.0)), vec3(2.2));
        float diff = max(dot(lodN, uSunDir), 0.0);
        float hemi = 0.5 + 0.5 * lodN.y;
        vec3 ambient = mix(vec3(0.20, 0.18, 0.22), vec3(0.38, 0.54, 0.78), hemi) * 0.80;
        vec3 lcol = alb * (ambient + vec3(1.0, 0.93, 0.80) * diff * 1.25);
        if (lodWater) {
          float fres = pow(1.0 - max(dot(lodN, -rd), 0.0), 3.6);
          lcol = mix(lcol, skyColor(reflect(rd, lodN)), clamp(uWaterRefl + fres * 0.4, 0.0, 0.88));
        }
        float fog = clamp(lodDist / uLodDist, 0.0, 1.0);
        col = mix(lcol, skyColor(rd), clamp(1.0 - exp(-fog * fog * 2.1 * uFogDensity), 0.0, 0.95));
        writeDepth(hp);
      }
    }
    if (uLightningAge < 0.42) {
      float fade = (1.0 - uLightningAge / 0.42), minBoltD = 1e6;
      for (int s = 0; s < 8; s++) {
        vec3 mid = 0.5 * (uLightningVerts[s] + uLightningVerts[s + 1]);
        float tMid = dot(mid - uCamPos, rd);
        if (tMid > 0.0) minBoltD = min(minBoltD, distToSegment(uCamPos + rd * tMid, uLightningVerts[s], uLightningVerts[s + 1]));
      }
      col += vec3(0.75, 0.90, 1.0) * (exp(-minBoltD * 3.4) * 5.5 + exp(-minBoltD * 0.5) * 1.35 * uBloomInt) * fade * fade;
    }
    fragColor = vec4(pow(applyToneMap(col), vec3(1.0 / 2.2)), 1.0);
    if (!lodHit) gl_FragDepth = 1.0;
  }
}`;

const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aVert; layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec4 aPosRad; layout(location = 3) in vec4 aColHeat;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uParticleInt;
out vec3 vNorm; out vec4 vColHeat; out vec3 vWorldPos; out vec3 vLocalDir;
void main() {
  float seed = float(gl_InstanceID) * 1.6180339;
  float ca = cos(seed * 6.2831), sa = sin(seed * 6.2831);
  mat3 rot = mat3(ca, 0.0, sa, 0.0, 1.0, 0.0, -sa, 0.0, ca);
  vec3 dir = normalize(aVert);
  float auraScale = 1.0 + clamp(aColHeat.a, 0.0, 1.0) * 0.14;
  float wobble = 0.86 + 0.20 * sin(dir.x * 4.5 + seed * 3.1) * cos(dir.y * 3.8 + dir.z * 3.2);
  vec3 worldPos = aPosRad.xyz + (rot * (dir * wobble)) * aPosRad.w * auraScale * clamp(uParticleInt, 0.0, 1.5);
  vWorldPos = worldPos;
  vNorm = normalize(rot * mix(aNorm, dir, 0.82));
  vLocalDir = dir;
  vColHeat = aColHeat;
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}`;

const PARTICLE_FS = `#version 300 es
precision highp float;
in vec3 vNorm; in vec4 vColHeat; in vec3 vWorldPos; in vec3 vLocalDir;
uniform vec3 uSunDir, uCamPos; uniform float uExposure, uBloomInt, uFogDensity, uTime, uParticleInt; uniform int uToneMapMode;
out vec4 fragColor;
vec3 acesFilm(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 applyToneMap(vec3 col) { col *= uExposure; return uToneMapMode == 0 ? acesFilm(col) : (uToneMapMode == 1 ? col / (col + vec3(1.0)) : clamp(col, 0.0, 1.0)); }
void main() {
  if (uParticleInt <= 0.001) discard;
  vec3 N = normalize(vNorm), V = normalize(uCamPos - vWorldPos);
  float ndotv = max(dot(N, V), 0.0);
  float shimmer = 0.92 + 0.08 * sin(uTime * 9.0 + vWorldPos.x * 7.0 + vWorldPos.y * 9.0);
  float glow = clamp(vColHeat.a, 0.0, 1.0) * shimmer * uParticleInt;

  float coreMask = smoothstep(0.25, 0.88, ndotv);
  float haloMask = pow(ndotv, 1.65) * 0.75 + pow(1.0 - ndotv, 2.4) * 0.45 * glow;

  vec3 baseLightCol = vColHeat.rgb;
  vec3 coreCol = mix(baseLightCol, vec3(1.0, 0.97, 0.90), clamp(coreMask * 0.25 * glow, 0.0, 0.35));
  vec3 litSurface = baseLightCol * (0.45 + 0.55 * max(dot(N, uSunDir), 0.0));
  vec3 emission = coreCol * (0.65 + 0.75 * uBloomInt) * (coreMask + haloMask * 0.25) * glow;

  vec3 col = mix(litSurface, emission, clamp(0.45 + glow * 0.55, 0.0, 1.0));
  col += vec3(0.85, 0.92, 1.0) * pow(1.0 - ndotv, 3.0) * 0.14;
  float dist = length(vWorldPos - uCamPos);
  col = mix(col, vec3(0.62, 0.74, 0.86), clamp(1.0 - exp(-dist * dist * 0.00018 * uFogDensity), 0.0, 0.85));
  fragColor = vec4(pow(applyToneMap(col), vec3(1.0 / 2.2)), 1.0);
}`;

const VM_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aVert; layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aCenter; layout(location = 3) in vec3 aScale; layout(location = 4) in vec4 aColHeat;
uniform mat4 uViewProj; uniform mat3 uCamMat;
out vec3 vNorm; out vec4 vColHeat; out vec3 vWorldPos;
void main() {
  vec3 worldPos = aCenter + uCamMat * (aVert * aScale);
  vWorldPos = worldPos; vNorm = normalize(uCamMat * aNorm); vColHeat = aColHeat;
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}`;
const VM_FS = `#version 300 es
precision highp float;
in vec3 vNorm; in vec4 vColHeat; in vec3 vWorldPos;
uniform vec3 uSunDir, uCamPos; uniform float uExposure, uBloomInt; uniform int uToneMapMode;
out vec4 fragColor;
vec3 acesFilm(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 applyToneMap(vec3 col) { col *= uExposure; return uToneMapMode == 0 ? acesFilm(col) : (uToneMapMode == 1 ? col / (col + vec3(1.0)) : clamp(col, 0.0, 1.0)); }
void main() {
  vec3 N = normalize(vNorm), V = normalize(uCamPos - vWorldPos);
  vec3 lit = vColHeat.rgb * (vec3(0.68, 0.58, 0.50) + vec3(1.0, 0.94, 0.86) * (max(dot(N, uSunDir), 0.0) * 0.45 + max(dot(N, normalize(vec3(-0.4, 0.7, 0.6))), 0.0) * 0.40)) + vColHeat.rgb * pow(1.0 - max(dot(N, V), 0.0), 2.5) * 0.18;
  vec3 col = mix(lit, vColHeat.rgb * (1.2 + 1.4 * uBloomInt), clamp(vColHeat.a, 0.0, 1.0));
  fragColor = vec4(pow(applyToneMap(col), vec3(1.0 / 2.2)), 1.0);
}`;

const voxelProg = createProgram(VOXEL_VS, VOXEL_FS);
const particleProg = createProgram(PARTICLE_VS, PARTICLE_FS);
const vmProg = createProgram(VM_VS, VM_FS);

const vLoc = Object.fromEntries(["uChunkArray","uBrickAtlas","uAtlasGrid","uPlayerChunk","uRenderDist","uRenderDistY","uNumChunks","uChunkSize","uResolution","uCamPos","uCamMat","uSunDir","uHitFine","uHitNormal","uHasHit","uShowGrid","uTime","uFovFocal","uMaxRaySteps","uMaxShadowSteps","uViewProj","uExposure","uBloomInt","uFogDensity","uWaterRefl","uSpecStrength","uAOStrength","uBumpStrength","uDynLightInt","uToneMapMode","uNumDynLights","uDynLightPos","uDynLightCol","uLightningAge","uLightningVerts","uLodEnabled","uLodDist","uLodVoxelSize","uWorldSeed","uRiverLevelY"].map(k => [k, gl.getUniformLocation(voxelProg, k)]));
const pLoc = Object.fromEntries(["uViewProj","uSunDir","uCamPos","uExposure","uBloomInt","uFogDensity","uTime","uToneMapMode","uParticleInt"].map(k => [k, gl.getUniformLocation(particleProg, k)]));
const vmLoc = Object.fromEntries(["uViewProj","uCamMat","uSunDir","uCamPos","uExposure","uBloomInt","uToneMapMode"].map(k => [k, gl.getUniformLocation(vmProg, k)]));

const CUBE_VERTS = new Float32Array([
  -1,-1,1,0,0,1, 1,-1,1,0,0,1, 1,1,1,0,0,1, -1,-1,1,0,0,1, 1,1,1,0,0,1, -1,1,1,0,0,1,
  1,-1,-1,0,0,-1, -1,-1,-1,0,0,-1, -1,1,-1,0,0,-1, 1,-1,-1,0,0,-1, -1,1,-1,0,0,-1, 1,1,-1,0,0,-1,
  1,-1,1,1,0,0, 1,-1,-1,1,0,0, 1,1,-1,1,0,0, 1,-1,1,1,0,0, 1,1,-1,1,0,0, 1,1,1,1,0,0,
  -1,-1,-1,-1,0,0, -1,-1,1,-1,0,0, -1,1,1,-1,0,0, -1,-1,-1,-1,0,0, -1,1,1,-1,0,0, -1,1,-1,-1,0,0,
  -1,1,1,0,1,0, 1,1,1,0,1,0, 1,1,-1,0,1,0, -1,1,1,0,1,0, 1,1,-1,0,1,0, -1,1,-1,0,1,0,
  -1,-1,-1,0,-1,0, 1,-1,-1,0,-1,0, 1,-1,1,0,-1,0, -1,-1,-1,0,-1,0, 1,-1,1,0,-1,0, -1,-1,1,0,-1,0
]);

const particleVAO = gl.createVertexArray();
gl.bindVertexArray(particleVAO);
const cubeVBO = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, cubeVBO);
gl.bufferData(gl.ARRAY_BUFFER, CUBE_VERTS, gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
const instanceData = new Float32Array(MAX_PARTICLES * 8);
const instanceVBO = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, instanceVBO);
gl.bufferData(gl.ARRAY_BUFFER, instanceData.byteLength, gl.DYNAMIC_DRAW);
gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(2, 1);
gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(3, 1);
gl.bindVertexArray(null);

const vmInstanceData = new Float32Array(64 * 10);
const vmVAO = gl.createVertexArray();
gl.bindVertexArray(vmVAO);
gl.bindBuffer(gl.ARRAY_BUFFER, cubeVBO);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
const vmInstanceVBO = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, vmInstanceVBO);
gl.bufferData(gl.ARRAY_BUFFER, vmInstanceData.byteLength, gl.DYNAMIC_DRAW);
gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 40, 0); gl.vertexAttribDivisor(2, 1);
gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 40, 12); gl.vertexAttribDivisor(3, 1);
gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 40, 24); gl.vertexAttribDivisor(4, 1);
gl.bindVertexArray(null);

function makeTex(target, wrapR = false) {
  const t = gl.createTexture();
  gl.bindTexture(target, t);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (wrapR) gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  return t;
}
const chunkArrayTex = makeTex(gl.TEXTURE_2D_ARRAY);
let brickTex = makeTex(gl.TEXTURE_3D, true);

let allocatedLayers = 0, lastCenterTx = 1e9, lastCenterTy = 1e9, lastCenterTz = 1e9, lastRenderDist = -1, activeChunkLayers = 0;

function syncChunkArrayTexture(centerTx, centerTy, centerTz) {
  const span = simParams.renderDistance * 2 + 1;
  const spanY = VERTICAL_RENDER_DIST * 2 + 1;
  const totalLayers = span * span * spanY, height = CHUNK_Y * CHUNK_Z;
  const layoutChanged = allocatedLayers !== totalLayers || centerTx !== lastCenterTx || centerTy !== lastCenterTy || centerTz !== lastCenterTz || simParams.renderDistance !== lastRenderDist;
  if (allocatedLayers !== totalLayers) {
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, chunkArrayTex);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RG32UI, CHUNK_X, height, totalLayers, 0, gl.RG_INTEGER, gl.UNSIGNED_INT, null);
    allocatedLayers = totalLayers;
  }
  let layer = 0;
  for (let dy = -VERTICAL_RENDER_DIST; dy <= VERTICAL_RENDER_DIST; dy++) {
    for (let dz = -simParams.renderDistance; dz <= simParams.renderDistance; dz++) {
      for (let dx = -simParams.renderDistance; dx <= simParams.renderDistance; dx++) {
        const ch = getChunk(centerTx + dx, centerTy + dy, centerTz + dz, true);
        if (ch.dirty || layoutChanged) {
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, chunkArrayTex);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, CHUNK_X, height, 1, gl.RG_INTEGER, gl.UNSIGNED_INT, ch.coarseData);
          if (ch.dirty) massLedger.voxelEdits++;
          ch.dirty = false;
        }
        layer++;
      }
    }
  }
  if (layoutChanged && chunks.size > totalLayers * 3) {
    const keepDist = simParams.renderDistance + 3;
    const keepDistY = VERTICAL_RENDER_DIST + 2;
    for (const [key, ch] of chunks) {
      if (Math.abs(ch.tx - centerTx) > keepDist || Math.abs(ch.ty - centerTy) > keepDistY || Math.abs(ch.tz - centerTz) > keepDist) {
        let hasBrick = false;
        for (let i = 0; i < ch.coarseData.length; i += 2) {
          if (ch.coarseData[i] === SUBDIVIDED_FLAG) { hasBrick = true; break; }
        }
        if (!hasBrick) chunks.delete(key);
      }
    }
  }
  activeChunkLayers = totalLayers; lastCenterTx = centerTx; lastCenterTy = centerTy; lastCenterTz = centerTz; lastRenderDist = simParams.renderDistance;
}

function uploadBrick(brickId) {
  const [ox, oy, oz] = brickOrigin(brickId);
  gl.bindTexture(gl.TEXTURE_3D, brickTex);
  gl.texSubImage3D(gl.TEXTURE_3D, 0, ox, oy, oz, BRICK_RES, BRICK_RES, BRICK_RES, gl.RED_INTEGER, gl.UNSIGNED_BYTE, brickAtlasData.subarray(brickId * 64, brickId * 64 + 64));
  massLedger.voxelEdits++;
}
function rebuildBrickTexture(bx, by, bz, data = brickAtlasData) {
  const tex = makeTex(gl.TEXTURE_3D, true);
  if (!tex) return false;
  while (gl.getError() !== gl.NO_ERROR) {}
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8UI, bx*BRICK_RES, by*BRICK_RES, bz*BRICK_RES, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, null);
  if (gl.getError() !== gl.NO_ERROR) { gl.deleteTexture(tex); gl.bindTexture(gl.TEXTURE_3D, brickTex); return false; }
  const slice = bx*by;
  for (let id=0; id<nextFreeBrick; id++) {
    if (brickOwner[id*4+3] !== 1) continue;
    const x=(id%bx)*BRICK_RES, y=(Math.floor(id/bx)%by)*BRICK_RES, z=Math.floor(id/slice)*BRICK_RES;
    gl.texSubImage3D(gl.TEXTURE_3D,0,x,y,z,BRICK_RES,BRICK_RES,BRICK_RES,gl.RED_INTEGER,gl.UNSIGNED_BYTE,data.subarray(id*64,id*64+64));
  }
  if (gl.getError() !== gl.NO_ERROR) { gl.deleteTexture(tex); gl.bindTexture(gl.TEXTURE_3D,brickTex); return false; }
  gl.deleteTexture(brickTex); brickTex=tex;
  atlasBX=bx; atlasBY=by; atlasBZ=bz; atlasDepth=bz*BRICK_RES;
  return true;
}
function resetAtlasTexture() {
  if (!rebuildBrickTexture(atlasBX,atlasBY,atlasBZ)) throw new Error("Unable to allocate brick atlas");
}

/* ============================================================================
 * 5. RAYCAST, TOOLS, LIGHTNING & CELLULAR AUTOMATA
 * ============================================================================ */
