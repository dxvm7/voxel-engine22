"use strict";

const cam = {
  pos: new Float32Array([8.0, 14.0, 10.0]),
  yaw: 0.0, pitch: -0.18, velY: 0.0,
  grounded: false, flying: false, gliding: false, lastJumpTime: 0
};
const camBasis = { forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] };
const keys = {};
let isPaused = true, mouseDownLeft = false, mouseDownRight = false, streamAccum = 0;
let vmWalkTime = 0, vmCast = 0, vmSwitch = 0, vmSwayX = 0, vmSwayY = 0;

function setActiveTool(t) {
  const next = ((t % TOOL_NAMES.length) + TOOL_NAMES.length) % TOOL_NAMES.length;
  if (next !== activeTool) vmSwitch = 1.0;
  activeTool = next;
  document.querySelectorAll(".tool-pill").forEach((el, idx) => el.classList.toggle("active", idx === activeTool));
  document.getElementById("hint-tool-name").textContent = TOOL_NAMES[activeTool];
}
document.querySelectorAll(".tool-pill").forEach(el => el.addEventListener("click", () => setActiveTool(+el.dataset.tool)));

function playerCollides(px, py, pz) {
  const s = simParams.playerSize, rad = 0.42 * s, eye = 1.55 * s, h = 1.75 * s;
  for (let fy = Math.floor((py - eye) / FINE_SIZE); fy <= Math.floor((py - eye + h) / FINE_SIZE); fy++)
  for (let fz = Math.floor((pz - rad) / FINE_SIZE); fz <= Math.floor((pz + rad) / FINE_SIZE); fz++)
  for (let fx = Math.floor((px - rad) / FINE_SIZE); fx <= Math.floor((px + rad) / FINE_SIZE); fx++) {
    const v = getFineVoxel(fx, fy, fz);
    if (v > 0 && v !== MAT_WATER && v !== MAT_LAVA) return true;
  }
  return false;
}

function tryMoveHorizontalWithAutoStep(dx, dz) {
  const maxStep = Math.max(FINE_SIZE * 1.1, COARSE_SIZE * 0.55) * simParams.playerSize;
  const nx = cam.pos[0] + dx, nz = cam.pos[2] + dz;
  if (!playerCollides(nx, cam.pos[1], nz)) { cam.pos[0] = nx; cam.pos[2] = nz; return; }
  for (let sh = FINE_SIZE * 0.5; sh <= maxStep; sh += FINE_SIZE * 0.5) {
    if (!playerCollides(nx, cam.pos[1] + sh, nz) && !playerCollides(cam.pos[0], cam.pos[1] + sh, cam.pos[2])) {
      cam.pos[0] = nx; cam.pos[2] = nz; cam.pos[1] += sh; cam.velY = Math.max(0, cam.velY); cam.grounded = true; return;
    }
  }
  if (dx !== 0 && !playerCollides(cam.pos[0] + dx, cam.pos[1], cam.pos[2])) cam.pos[0] += dx;
  if (dz !== 0 && !playerCollides(cam.pos[0], cam.pos[1], cam.pos[2] + dz)) cam.pos[2] += dz;
}

function updateCamera(dt) {
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
  const f = [sy * cp, sp, cy * cp], r = [cy, 0, -sy];
  camBasis.forward = f; camBasis.right = r; camBasis.up = [f[1]*r[2]-f[2]*r[1], f[2]*r[0]-f[0]*r[2], f[0]*r[1]-f[1]*r[0]];
  vmCast = Math.max(0, vmCast - dt * 4.2); vmSwitch = Math.max(0, vmSwitch - dt * 3.8);
  vmSwayX *= Math.max(0, 1 - dt * 10.0); vmSwayY *= Math.max(0, 1 - dt * 10.0);
  if (!isPaused && dt > 0) {
    const shiftHeld = keys["ShiftLeft"] || keys["ShiftRight"];
    const descendHeld = keys["ControlLeft"] || keys["KeyC"];
    let speed = shiftHeld ? simParams.sprintSpeed : simParams.walkSpeed;

    cam.gliding = !cam.flying && !cam.grounded && shiftHeld && cam.velY < 0;
    if (cam.flying) {
      speed = shiftHeld ? simParams.sprintSpeed * 1.4 : simParams.walkSpeed * 1.3;
    } else if (cam.gliding) {
      speed = simParams.sprintSpeed * 1.15;
    }

    let mx = 0, mz = 0;
    if (keys["KeyW"]) { mx += f[0]; mz += f[2]; }
    if (keys["KeyS"]) { mx -= f[0]; mz -= f[2]; }
    if (keys["KeyD"]) { mx += r[0]; mz += r[2]; }
    if (keys["KeyA"]) { mx -= r[0]; mz -= r[2]; }
    const len = Math.hypot(mx, mz);
    if (len > 0) {
      vmWalkTime += dt * (speed > simParams.walkSpeed ? 11.5 : 8.0);
      tryMoveHorizontalWithAutoStep((mx / len) * speed * dt, (mz / len) * speed * dt);
    }

    if (cam.flying) {
      let vy = 0;
      if (keys["Space"]) vy += speed * 0.85;
      if (descendHeld) vy -= speed * 0.85;
      cam.velY = vy;
    } else if (cam.gliding) {
      cam.velY = Math.max(cam.velY - simParams.playerGravity * 0.2 * dt, -2.4);
    } else {
      cam.velY -= simParams.playerGravity * dt;
    }

    const ny = cam.pos[1] + cam.velY * dt;
    if (!playerCollides(cam.pos[0], ny, cam.pos[2])) {
      cam.pos[1] = ny;
      cam.grounded = false;
    } else {
      if (cam.velY < 0) {
        cam.grounded = true;
        cam.gliding = false;
      }
      cam.velY = 0;
    }
  }
  const badge = document.getElementById("hud-badge-text");
  if (badge) {
    const mode = cam.flying ? "FLYING" : (cam.gliding ? "GLIDING" : (simParams.lodEnabled ? "LOD + SKY" : "3D INFINITE"));
    badge.textContent = `VOXEL ENGINE · ${mode}`;
  }
}

function buildViewProj(aspect) {
  const { forward: f, right: r, up: u } = camBasis, px = cam.pos[0], py = cam.pos[1], pz = cam.pos[2];
  const fov = 1 / Math.tan(Math.atan(1 / simParams.fovFocalLength)), near = 0.2, far = 3200.0, nf = 1 / (near - far);
  const v = [r[0],u[0],-f[0],0, r[1],u[1],-f[1],0, r[2],u[2],-f[2],0, -(r[0]*px+r[1]*py+r[2]*pz), -(u[0]*px+u[1]*py+u[2]*pz), (f[0]*px+f[1]*py+f[2]*pz), 1];
  const p = [fov/aspect,0,0,0, 0,fov,0,0, 0,0,(far+near)*nf,-1, 0,0,(2*far*near)*nf,0];
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) out[c*4+row] = p[row]*v[c*4] + p[4+row]*v[c*4+1] + p[8+row]*v[c*4+2] + p[12+row]*v[c*4+3];
  return out;
}

