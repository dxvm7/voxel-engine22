
"use strict";

/* ============================================================================
 * 1. CONSTANTS & MATERIALS
 * ============================================================================ */
const CHUNK_X = 16, CHUNK_Y = 16, CHUNK_Z = 16;
const COARSE_SIZE = 2.0;
const CHUNK_WORLD_X = CHUNK_X * COARSE_SIZE;
const CHUNK_WORLD_Y = CHUNK_Y * COARSE_SIZE;
const CHUNK_WORLD_Z = CHUNK_Z * COARSE_SIZE;
const VERTICAL_RENDER_DIST = 1;

const BRICK_RES = 4;
const FINE_SIZE = COARSE_SIZE / BRICK_RES;
const FINE_VOLUME = FINE_SIZE ** 3;
const COARSE_VOLUME = COARSE_SIZE ** 3;

const ATLAS_BX = 16, ATLAS_BY = 8;
const BRICKS_PER_SLICE = ATLAS_BX * ATLAS_BY;
const ATLAS_W = ATLAS_BX * BRICK_RES;
const ATLAS_H = ATLAS_BY * BRICK_RES;

const MAX_PARTICLES = 3600;
const SUBDIVIDED_FLAG = 255;
const OVERFLOW_MODES = new Set(["reintegrate", "recycle", "drop"]);

const TOOL_NAMES = [
  "Excavate",
  "Blast Charge",
  "Incendiary Torch",
  "Hydro Jet",
  "Build / Repulsor",
  "Lava Pour"
];

// Light-emitting & effect particle kinds
const PK_DEBRIS = 0, PK_FIRE = 1, PK_WATER = 2, PK_STEAM = 3;
const PK_GLOW = 4, PK_SPARK = 5, PK_PLASMA = 6, PK_EMBER = 7, PK_WISP = 8;

const MAT_SAND = 3, MAT_DIRT = 4, MAT_CHAR = 7, MAT_WATER = 8, MAT_LAVA = 9, MAT_OBSIDIAN = 10, MAT_BRUSH = 11, MAT_COAL = 12, MAT_OIL = 13, MAT_GLASS = 14, MAT_ASH = 15, MAT_MUD = 16;

const MATERIALS = [
  { id: 0,  name: "Air",         density: 0,    cohesion: 0,    friction: 0,    lifespanMult: 0,    flammable: 0,    color: [0,0,0] },
  { id: 1,  name: "Stone",       density: 2700, cohesion: 0.72, friction: 0.68, lifespanMult: 1.35, flammable: 0,    color: [0.46, 0.48, 0.52] },
  { id: 2,  name: "Cobble",      density: 2400, cohesion: 0.64, friction: 0.62, lifespanMult: 1.15, flammable: 0,    color: [0.60, 0.59, 0.56] },
  { id: 3,  name: "River Sand",  density: 1850, cohesion: 0.28, friction: 0.54, lifespanMult: 0.70, flammable: 0.05, color: [0.78, 0.65, 0.44] },
  { id: 4,  name: "Dirt",        density: 1650, cohesion: 0.55, friction: 0.58, lifespanMult: 0.90, flammable: 0.15, color: [0.44, 0.29, 0.18] },
  { id: 5,  name: "Silt / Clay", density: 1950, cohesion: 0.82, friction: 0.48, lifespanMult: 1.05, flammable: 0,    color: [0.34, 0.27, 0.21] },
  { id: 6,  name: "Timber",      density: 720,  cohesion: 0.60, friction: 0.60, lifespanMult: 1.25, flammable: 1.0,  color: [0.56, 0.37, 0.20] },
  { id: 7,  name: "Char",        density: 540,  cohesion: 0.35, friction: 0.72, lifespanMult: 0.85, flammable: 0.35, color: [0.14, 0.13, 0.13] },
  { id: 8,  name: "Water",       density: 1000, cohesion: 0.10, friction: 0.08, lifespanMult: 1.60, flammable: 0,    color: [0.12, 0.52, 0.86] },
  { id: 9,  name: "Lava",        density: 2600, cohesion: 0.18, friction: 0.22, lifespanMult: 2.00, flammable: 0,    color: [1.00, 0.36, 0.06] },
  { id: 10, name: "Obsidian",    density: 2500, cohesion: 0.96, friction: 0.78, lifespanMult: 2.20, flammable: 0,    color: [0.12, 0.09, 0.16] },
  { id: 11, name: "Brushwood",   density: 420,  cohesion: 0.35, friction: 0.62, lifespanMult: 0.80, flammable: 1.8,  color: [0.46, 0.52, 0.22] },
  { id: 12, name: "Coal Seam",   density: 1350, cohesion: 0.70, friction: 0.66, lifespanMult: 1.20, flammable: 1.4,  color: [0.18, 0.19, 0.21] },
  { id: 13, name: "Oil / Tar",   density: 880,  cohesion: 0.22, friction: 0.18, lifespanMult: 1.10, flammable: 2.2,  color: [0.16, 0.12, 0.09] },
  { id: 14, name: "Glass",       density: 2500, cohesion: 0.88, friction: 0.24, lifespanMult: 2.00, flammable: 0,    color: [0.70, 0.90, 0.96] },
  { id: 15, name: "Ash",         density: 480,  cohesion: 0.20, friction: 0.65, lifespanMult: 0.65, flammable: 0,    color: [0.56, 0.56, 0.58] },
  { id: 16, name: "Mud",         density: 1900, cohesion: 0.72, friction: 0.42, lifespanMult: 1.10, flammable: 0,    color: [0.24, 0.17, 0.11] }
];

const LIGHT_FX_PALETTE = {
  [PK_FIRE]:   { col: [1.00, 0.54, 0.14], power: 0.42, life: 0.65, rad: 0.08 },
  [PK_STEAM]:  { col: [0.76, 0.88, 1.00], power: 0.18, life: 1.05, rad: 0.11 },
  [PK_WATER]:  { col: [0.22, 0.76, 1.00], power: 0.25, life: 1.40, rad: 0.07 },
  [PK_GLOW]:   { col: [0.35, 0.92, 1.00], power: 0.45, life: 0.75, rad: 0.08 },
  [PK_SPARK]:  { col: [1.00, 0.84, 0.36], power: 0.55, life: 0.45, rad: 0.05 },
  [PK_PLASMA]: { col: [0.66, 0.42, 1.00], power: 0.55, life: 0.65, rad: 0.07 },
  [PK_EMBER]:  { col: [1.00, 0.34, 0.08], power: 0.45, life: 0.85, rad: 0.06 },
  [PK_WISP]:   { col: [0.42, 1.00, 0.68], power: 0.38, life: 0.95, rad: 0.07 }
};

