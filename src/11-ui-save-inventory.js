"use strict";

const SLIDER_META = [
  ["sl-render-dist","val-render-dist","renderDistance",v=>`${v} (${v*2+1}×${v*2+1})`],
  ["sl-lod-dist","val-lod-dist","lodDistance",v=>`${v} m`],
  ["sl-lod-voxel-size","val-lod-voxel-size","lodVoxelSize",v=>`${v.toFixed(1)} m`],
  ["sl-river-level","val-river-level","riverLevelY",v=>v.toFixed(1)],
  ["sl-ray-steps","val-ray-steps","rayMaxSteps",v=>String(v)],
  ["sl-shadow-steps","val-shadow-steps","shadowMaxSteps",v=>String(v)],
  ["sl-sun-elev","val-sun-elev","sunElevation",v=>`${v}°`],
  ["sl-sun-azim","val-sun-azim","sunAzimuth",v=>`${v}°`],
  ["sl-dpr-cap","val-dpr-cap","dprCap",v=>`${v.toFixed(2)}×`],
  ["sl-exposure","val-exposure","exposure",v=>v.toFixed(2)],
  ["sl-bloom","val-bloom","bloomIntensity",v=>v.toFixed(2)],
  ["sl-fog-density","val-fog-density","fogDensity",v=>v.toFixed(2)],
  ["sl-water-refl","val-water-refl","waterReflStrength",v=>v.toFixed(2)],
  ["sl-specular","val-specular","specularStrength",v=>v.toFixed(2)],
  ["sl-ao-strength","val-ao-strength","aoStrength",v=>v.toFixed(2)],
  ["sl-bump-strength","val-bump-strength","bumpStrength",v=>v.toFixed(2)],
  ["sl-dyn-light","val-dyn-light","dynLightIntensity",v=>v.toFixed(2)],
  ["sl-particle-int","val-particle-int","particleIntensity",v=>v.toFixed(2)],
  ["sl-lightning-dev","val-lightning-dev","lightningDevastation",v=>`${v.toFixed(1)}×`],
  ["sl-storm-freq","val-storm-freq","stormFreq",v=>v<=0.01?"0.0 (Off)":`${v.toFixed(1)}×`],
  ["sl-blast-power","val-blast-power","blastPower",v=>`${v.toFixed(1)}×`],
  ["sl-fire-spread","val-fire-spread","fireSpreadRate",v=>`${v.toFixed(1)}×`],
  ["sl-ca-rate","val-ca-rate","caRateHz",v=>`${v} Hz`],
  ["sl-lifespan","val-lifespan","subVoxelLifespan",v=>`${v.toFixed(1)} s`],
  ["sl-force","val-force","forceMult",v=>`${v.toFixed(1)}×`],
  ["sl-cohesion","val-cohesion","cohesionMult",v=>`${v.toFixed(1)}×`],
  ["sl-p-grav","val-p-grav","particleGravity",v=>v.toFixed(1)],
  ["sl-p-bounce","val-p-bounce","particleBounce",v=>v.toFixed(2)],
  ["sl-radius","val-radius","toolRadius",v=>`${v} sub`],
  ["sl-player-size","val-player-size","playerSize",v=>`${v.toFixed(1)}×`],
  ["sl-walk","val-walk","walkSpeed",v=>v.toFixed(1)],
  ["sl-sprint","val-sprint","sprintSpeed",v=>v.toFixed(1)],
  ["sl-jump","val-jump","jumpVelocity",v=>v.toFixed(1)],
  ["sl-sens","val-sens","mouseSensitivity",v=>v.toFixed(4)],
  ["sl-fov","val-fov","fovFocalLength",v=>v.toFixed(2)],
  ["sl-reach","val-reach","raycastRange",v=>`${v} m`]
];
const SLIDER_BY_KEY = new Map(SLIDER_META.map(m => [m[2], m]));
function syncSliderLabel(meta) {
  const [id, valId, key, fmt] = meta;
  const inp = document.getElementById(id), valEl = document.getElementById(valId);
  if (inp) {
    inp.value = simParams[key];
    const outside = simParams[key] < Number(inp.min) || simParams[key] > Number(inp.max);
    inp.title = outside ? `JSON override: ${simParams[key]} (slider range ${inp.min}–${inp.max})` : "";
  }
  if (valEl) valEl.textContent = fmt(simParams[key]);
  if (key === "toolRadius") { const h = document.getElementById("hint-radius"); if (h) h.textContent = simParams[key]; }
}
function syncAllControlsFromParams() {
  for (const m of SLIDER_META) syncSliderLabel(m);
  document.getElementById("sel-tonemap").value = String(simParams.toneMapMode);
  document.getElementById("sel-p-overflow").value = simParams.particleOverflowMode;
  document.getElementById("chk-lod").checked = !!simParams.lodEnabled;
  document.getElementById("chk-grid").checked = !!simParams.showGrid;
  document.getElementById("chk-sound").checked = !!simParams.soundEnabled;
  document.getElementById("chk-ca-enabled").checked = !!simParams.caEnabled;
  document.getElementById("chk-auto-sub").checked = !!simParams.autoSubdivideEnabled;
  document.getElementById("chk-cohesion").checked = !!simParams.cohesionEnabled;
  updateSunDir(); resizeCanvas();
}
for (const m of SLIDER_META) {
  document.getElementById(m[0]).addEventListener("input", (e) => {
    simParams[m[2]] = +e.target.value; syncSliderLabel(m);
    if (m[2] === "sunElevation" || m[2] === "sunAzimuth") updateSunDir();
    if (m[2] === "dprCap") resizeCanvas();
  });
}
document.getElementById("sel-tonemap").addEventListener("change", (e) => { simParams.toneMapMode = Number(e.target.value) || 0; });
document.getElementById("btn-lightning").addEventListener("click", () => triggerLightningStrike());
document.getElementById("sel-p-overflow").addEventListener("change", (e) => { simParams.particleOverflowMode = OVERFLOW_MODES.has(e.target.value) ? e.target.value : "reintegrate"; });
document.getElementById("chk-lod").addEventListener("change", (e) => { simParams.lodEnabled = e.target.checked; });
document.getElementById("chk-grid").addEventListener("change", (e) => { simParams.showGrid = e.target.checked; });
document.getElementById("chk-sound").addEventListener("change", (e) => {
  simParams.soundEnabled = e.target.checked;
  if (simParams.soundEnabled) ensureAudioCtx();
});
document.getElementById("chk-ca-enabled").addEventListener("change", (e) => { simParams.caEnabled = e.target.checked; });
document.getElementById("chk-auto-sub").addEventListener("change", (e) => { simParams.autoSubdivideEnabled = e.target.checked; });
document.getElementById("chk-cohesion").addEventListener("change", (e) => { simParams.cohesionEnabled = e.target.checked; });

function setToolRadius(r) { simParams.toolRadius = Math.max(1, r); syncSliderLabel(SLIDER_BY_KEY.get("toolRadius")); }
function updateStatsUI() {
  const accounted = massLedger.solidCoarseMass + massLedger.solidFineMass + massLedger.activeParticleMass + massLedger.droppedMass;
  const errPct = massLedger.initialSolidMass > 0 ? Math.abs(accounted - massLedger.initialSolidMass) / massLedger.initialSolidMass * 100 : 0;
  let fxCount = 0; for (let i = 0; i < MAX_PARTICLES; i++) if (pActive[i] && pKind[i] !== PK_DEBRIS) fxCount++;
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set("stat-seed", String(worldSeed));
  set("stat-chunks", `${activeChunkLayers} / ${chunks.size}`);
  set("stat-player-chunk", `${Math.floor(cam.pos[0] / CHUNK_WORLD_X)}, ${Math.floor(cam.pos[1] / CHUNK_WORLD_Y)}, ${Math.floor(cam.pos[2] / CHUNK_WORLD_Z)}`);
  set("stat-flight", cam.flying ? "Flying" : (cam.gliding ? "Gliding" : (cam.grounded ? "Grounded" : "Airborne")));
  set("stat-ca-moves", `${massLedger.sandMoves} / ${massLedger.waterMoves} / ${massLedger.lavaMoves}`);
  set("stat-obsidian", String(massLedger.obsidianFormed));
  set("stat-new-states", `${massLedger.lightningStrikes} / ${massLedger.glassFused} / ${massLedger.mudFormed} / ${massLedger.ashCreated}`);
  set("stat-burning", `${burningBrickCount} / ${fxCount} FX`);
  set("stat-fire-stats", `${massLedger.extinguishedCount} / ${massLedger.charredCount}`);
  set("stat-solid-coarse", `${Math.round(massLedger.solidCoarseMass).toLocaleString()} kg`);
  set("stat-solid-fine", `${Math.round(massLedger.solidFineMass).toLocaleString()} kg`);
  set("stat-particle", `${Math.round(massLedger.activeParticleMass).toLocaleString()} kg`);
  set("stat-dropped", `${Math.round(massLedger.droppedMass).toLocaleString()} kg`);
  set("stat-particle-pool", `${activeParticleCount}/${MAX_PARTICLES}`);
  set("stat-error", `${errPct.toFixed(4)}%`);
  set("stat-bricks", `${activeBrickCount} active / ${brickCapacity}`);
}

function setPaused(p) {
  isPaused = p; mouseDownLeft = false; mouseDownRight = false;
  document.getElementById("pause-menu").classList.toggle("hidden", !p);
  if (p) { updateStatsUI(); if (document.pointerLockElement === canvas) document.exitPointerLock(); }
  else { ensureAudioCtx(); try { canvas.requestPointerLock()?.catch?.(() => {}); } catch (_) {} }
}

function regenerateWorld(newSeed) {
  worldSeed = Math.floor(Number(newSeed)) || 1337;
  document.getElementById("inp-seed").value = worldSeed;
  chunks.clear(); brickAtlasData.fill(0); brickAge.fill(0); brickHeat.fill(0); brickFuel.fill(0); brickOwner.fill(0); brickOwnerY.fill(0);
  freeBrickIds.length = 0; nextFreeBrick = 0; activeBrickCount = 0; burningBrickCount = 0;
  pActive.fill(0); activeParticleCount = 0;
  Object.assign(massLedger, { initialSolidMass:0, solidCoarseMass:0, solidFineMass:0, activeParticleMass:0, droppedMass:0, reintegratedMass:0, voxelEdits:0, compactionCycles:0, extinguishedCount:0, charredCount:0, sandMoves:0, waterMoves:0, lavaMoves:0, obsidianFormed:0, lightningStrikes:0, glassFused:0, mudFormed:0, ashCreated:0 });
  cam.pos.set([8.0, 15.0, 10.0]); cam.velY = 0; cam.flying = false; cam.gliding = false;
  resetAtlasTexture(); syncChunkArrayTexture(0, 0, 0); updateStatsUI();
}

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, simParams.dprCap);
  canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
}
window.addEventListener("resize", resizeCanvas);
document.querySelectorAll(".tab-btn").forEach((btn) => btn.addEventListener("click", () => {
  document.querySelectorAll(".tab-btn, .tab-pane").forEach(el => el.classList.remove("active"));
  btn.classList.add("active"); document.getElementById(btn.dataset.tab).classList.add("active");
}));

const jsonFile=document.getElementById("json-file"), jsonText=document.getElementById("json-text"), jsonEditor=document.getElementById("json-editor"), jsonStatus=document.getElementById("json-status");
function settingsJSON() { return JSON.stringify(simParams,null,2); }
function applySettingsJSON(text) {
  const data=JSON.parse(text);
  if (!data || typeof data!=="object" || Array.isArray(data)) throw new Error("Expected a JSON object");
  const next={...simParams};
  for (const [key,value] of Object.entries(data)) {
    if (!Object.hasOwn(DEFAULT_PARAMS,key)) throw new Error("Unknown setting: "+key);
    if (typeof value!==typeof DEFAULT_PARAMS[key] || (typeof value==="number" && !Number.isFinite(value))) throw new Error("Invalid value: "+key);
    next[key]=value;
  }
  // Structural constraints only: these are required by integer uniforms,
  // voxel addressing or positive divisors, not by the UI slider ranges.
  for (const key of ["renderDistance", "rayMaxSteps", "shadowMaxSteps", "toolRadius"]) {
    if (!Number.isSafeInteger(next[key]) || next[key] < 0) throw new Error(key + " must be a non-negative safe integer");
  }
  for (const key of ["dprCap", "lodVoxelSize", "fovFocalLength"]) {
    if (next[key] <= 0) throw new Error(key + " must be greater than zero");
  }
  if (next.renderDistance < 1 || next.toolRadius < 1) throw new Error("renderDistance and toolRadius must be at least 1");
  const span = next.renderDistance * 2 + 1;
  const layers = span * span * (VERTICAL_RENDER_DIST * 2 + 1);
  const maxLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS);
  if (!Number.isSafeInteger(layers) || layers > maxLayers) throw new Error("renderDistance exceeds this GPU's texture-array layer limit (" + maxLayers + ")");
  if (![0,1,2].includes(next.toneMapMode)) throw new Error("Invalid toneMapMode");
  if (!OVERFLOW_MODES.has(next.particleOverflowMode)) throw new Error("Invalid particleOverflowMode");
  Object.assign(simParams,next); syncAllControlsFromParams(); jsonText.value=settingsJSON();
}
function jsonMessage(msg,error=false) { jsonStatus.textContent=msg; jsonStatus.style.color=error?"var(--danger)":"var(--ok)"; }
document.getElementById("json-edit").onclick=()=>{jsonText.value=settingsJSON();jsonEditor.hidden=false;jsonText.focus();};
document.getElementById("json-close").onclick=()=>{jsonEditor.hidden=true;};
document.getElementById("json-apply").onclick=()=>{try{applySettingsJSON(jsonText.value);jsonMessage("Settings applied. Advanced values may impact performance.");}catch(e){jsonMessage(e.message,true);}};
document.getElementById("json-export").onclick=()=>{const url=URL.createObjectURL(new Blob([settingsJSON()],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="voxel-settings.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);jsonMessage("Settings exported");};
document.getElementById("json-import").onclick=()=>jsonFile.click();
jsonFile.onchange=async()=>{try{if(!jsonFile.files[0])return;applySettingsJSON(await jsonFile.files[0].text());jsonMessage("Settings imported");}catch(e){jsonMessage(e.message,true);}finally{jsonFile.value="";}};

document.getElementById("btn-resume").addEventListener("click", () => setPaused(false));
document.getElementById("btn-new-seed").addEventListener("click", () => regenerateWorld((worldSeed * 1664525 + 1013904223) % 99991 + 100));
document.getElementById("btn-apply-seed").addEventListener("click", () => regenerateWorld(document.getElementById("inp-seed").value));
document.getElementById("btn-reset").addEventListener("click", () => regenerateWorld(worldSeed));
document.getElementById("btn-defaults").addEventListener("click", () => { Object.assign(simParams, DEFAULT_PARAMS); syncAllControlsFromParams(); });
document.addEventListener("pointerlockchange", () => { if (document.pointerLockElement !== canvas && !isPaused) setPaused(true); });

window.addEventListener("keydown", (e) => {
  if (document.activeElement && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
  keys[e.code] = true;
  if (e.code === "KeyP" || e.code === "Escape") { e.preventDefault(); setPaused(!isPaused); }
  if (e.code === "Space" && !e.repeat && !isPaused) {
    const nowMs = performance.now();
    if (nowMs - cam.lastJumpTime < 300) {
      cam.flying = !cam.flying;
      cam.gliding = false;
      cam.velY = 0;
      cam.lastJumpTime = 0;
    } else {
      cam.lastJumpTime = nowMs;
      if (cam.grounded && !cam.flying) {
        cam.velY = simParams.jumpVelocity;
        cam.grounded = false;
      }
    }
  }
  if (!isPaused && e.code === "KeyF") useTool(true, cpuRaycast(cam.pos, camBasis.forward, simParams.raycastRange));
  if (e.code === "KeyL") triggerLightningStrike();
  if (e.code === "KeyQ") setActiveTool(activeTool - 1);
  if (e.code === "KeyE") setActiveTool(activeTool + 1);
  if (/^Digit[1-6]$/.test(e.code)) setActiveTool(Number(e.code[5]) - 1);
});
window.addEventListener("keyup", (e) => { keys[e.code] = false; });
window.addEventListener("mousemove", (e) => {
  if (isPaused || document.pointerLockElement !== canvas) return;
  cam.yaw += e.movementX * simParams.mouseSensitivity;
  cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch - e.movementY * simParams.mouseSensitivity));
  vmSwayX = Math.max(-0.08, Math.min(0.08, vmSwayX - e.movementX * 0.00055));
  vmSwayY = Math.max(-0.08, Math.min(0.08, vmSwayY + e.movementY * 0.00055));
});
canvas.addEventListener("mousedown", (e) => {
  if (isPaused) return;
  ensureAudioCtx();
  const hit = cpuRaycast(cam.pos, camBasis.forward, simParams.raycastRange);
  if (e.button === 0) { mouseDownLeft = true; useTool(false, hit); }
  if (e.button === 2) { mouseDownRight = true; useTool(true, hit); }
});
window.addEventListener("mouseup", (e) => {
  if (e.button === 0) mouseDownLeft = false;
  if (e.button === 2) mouseDownRight = false;
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("wheel", (e) => { if (!isPaused) setToolRadius(simParams.toolRadius + (e.deltaY < 0 ? 1 : -1)); });

