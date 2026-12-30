"use strict";

let lastStatsUpdate = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (contextLost) return;
  const dt = Math.min(0.05, (now - (frame.last || now)) / 1000);
  frame.last = now;

  if (!isPaused) {
    streamAccum += dt;
    if ((mouseDownLeft || mouseDownRight) && streamAccum >= 0.05) {
      streamAccum = 0;
      const hit = cpuRaycast(cam.pos, camBasis.forward, simParams.raycastRange);
      if (activeTool === 2 || activeTool === 3 || activeTool === 5 || mouseDownRight) useTool(mouseDownRight && !mouseDownLeft, hit);
    }
    stepPhysics(dt);
  }
  updateCamera(dt);

  const centerTx = Math.floor(cam.pos[0] / CHUNK_WORLD_X), centerTy = Math.floor(cam.pos[1] / CHUNK_WORLD_Y), centerTz = Math.floor(cam.pos[2] / CHUNK_WORLD_Z);
  syncChunkArrayTexture(centerTx, centerTy, centerTz);
  const viewProj = buildViewProj(canvas.width / canvas.height);
  const hit = cpuRaycast(cam.pos, camBasis.forward, simParams.raycastRange);

  dynLightPosData.fill(0); dynLightColData.fill(0); let numDynLights = 0;
  if (activeTool === 1 || activeTool === 2 || activeTool === 3 || activeTool === 5) {
    const toolCols = { 1:[1.0,0.45,0.14,0.95], 2:[1.0,0.56,0.16,1.55], 3:[0.22,0.72,1.0,1.05], 5:[1.0,0.34,0.06,1.65] };
    dynLightPosData[0] = cam.pos[0] + camBasis.forward[0] * 1.1 - camBasis.right[0] * 0.35;
    dynLightPosData[1] = cam.pos[1] + camBasis.forward[1] * 1.1 - 0.18;
    dynLightPosData[2] = cam.pos[2] + camBasis.forward[2] * 1.1 - camBasis.right[2] * 0.35;
    dynLightColData.set(toolCols[activeTool], 0); numDynLights++;
  }
  if (flashIntensity > 0.02 && numDynLights < MAX_DYN_LIGHTS) {
    dynLightPosData.set(lastBlastCenter, numDynLights * 3);
    dynLightColData.set([1.0, 0.48, 0.14, flashIntensity * 3.2], numDynLights * 4); numDynLights++;
  }
  if (lightningFlash > 0.02 && numDynLights < MAX_DYN_LIGHTS) {
    dynLightPosData.set([lightningStrikePos[0], lightningStrikePos[1] + 2.5, lightningStrikePos[2]], numDynLights * 3);
    dynLightColData.set([0.75, 0.90, 1.0, lightningFlash * 4.5], numDynLights * 4); numDynLights++;
  }
  for (let bId = 0; bId < nextFreeBrick && numDynLights < MAX_DYN_LIGHTS; bId++) {
    if (brickOwner[bId * 4 + 3] !== 1 || brickHeat[bId] < 8.5) continue;
    const tx = brickOwner[bId * 4], ty = brickOwnerY[bId], tz = brickOwner[bId * 4 + 1], cellIdx = brickOwner[bId * 4 + 2];
    const lx = cellIdx % CHUNK_X, cy = Math.floor(cellIdx / CHUNK_X) % CHUNK_Y, lz = Math.floor(cellIdx / (CHUNK_X * CHUNK_Y));
    dynLightPosData.set([(tx * CHUNK_X + lx + 0.5) * COARSE_SIZE, (ty * CHUNK_Y + cy + 0.5) * COARSE_SIZE, (tz * CHUNK_Z + lz + 0.5) * COARSE_SIZE], numDynLights * 3);
    dynLightColData.set([1.0, 0.42, 0.10, 1.25], numDynLights * 4); numDynLights++;
  }
  for (let i = 0; i < MAX_PARTICLES && numDynLights < MAX_DYN_LIGHTS; i++) {
    if (!pActive[i]) continue;
    const lp = pLightPower[i] * simParams.particleIntensity;
    if (lp <= 0.16) continue;
    const i3 = i * 3;
    dynLightPosData.set([pPos[i3], pPos[i3 + 1], pPos[i3 + 2]], numDynLights * 3);
    dynLightColData.set([pLightColor[i3], pLightColor[i3 + 1], pLightColor[i3 + 2], Math.min(1.1, lp * 0.55)], numDynLights * 4);
    numDynLights++;
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.ALWAYS);
  gl.useProgram(voxelProg);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, chunkArrayTex); gl.uniform1i(vLoc.uChunkArray, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, brickTex); gl.uniform1i(vLoc.uBrickAtlas, 1); gl.uniform3i(vLoc.uAtlasGrid, atlasBX, atlasBY, atlasBZ);
  gl.uniform3i(vLoc.uPlayerChunk, centerTx, centerTy, centerTz);
  gl.uniform1i(vLoc.uRenderDist, simParams.renderDistance);
  gl.uniform1i(vLoc.uRenderDistY, VERTICAL_RENDER_DIST);
  gl.uniform1i(vLoc.uNumChunks, activeChunkLayers);
  gl.uniform3i(vLoc.uChunkSize, CHUNK_X, CHUNK_Y, CHUNK_Z);
  gl.uniform2f(vLoc.uResolution, canvas.width, canvas.height);
  gl.uniform3fv(vLoc.uCamPos, cam.pos);
  gl.uniformMatrix3fv(vLoc.uCamMat, false, [...camBasis.right, ...camBasis.up, ...camBasis.forward]);
  gl.uniformMatrix4fv(vLoc.uViewProj, false, viewProj);
  gl.uniform3fv(vLoc.uSunDir, sunDir);
  gl.uniform1f(vLoc.uExposure, simParams.exposure);
  gl.uniform1f(vLoc.uBloomInt, simParams.bloomIntensity);
  gl.uniform1f(vLoc.uFogDensity, simParams.fogDensity);
  gl.uniform1f(vLoc.uWaterRefl, simParams.waterReflStrength);
  gl.uniform1f(vLoc.uSpecStrength, simParams.specularStrength);
  gl.uniform1f(vLoc.uAOStrength, simParams.aoStrength);
  gl.uniform1f(vLoc.uBumpStrength, simParams.bumpStrength);
  gl.uniform1f(vLoc.uDynLightInt, simParams.dynLightIntensity);
  gl.uniform1i(vLoc.uToneMapMode, simParams.toneMapMode);
  gl.uniform1i(vLoc.uNumDynLights, numDynLights);
  gl.uniform3fv(vLoc.uDynLightPos, dynLightPosData);
  gl.uniform4fv(vLoc.uDynLightCol, dynLightColData);
  gl.uniform1f(vLoc.uLightningAge, lightningAge);
  gl.uniform3fv(vLoc.uLightningVerts, lightningVerts);
  gl.uniform1i(vLoc.uShowGrid, simParams.showGrid ? 1 : 0);
  gl.uniform1f(vLoc.uTime, now * 0.001);
  gl.uniform1f(vLoc.uFovFocal, simParams.fovFocalLength);
  gl.uniform1i(vLoc.uMaxRaySteps, simParams.rayMaxSteps);
  gl.uniform1i(vLoc.uMaxShadowSteps, simParams.shadowMaxSteps);
  gl.uniform1i(vLoc.uHasHit, hit ? 1 : 0);
  if (hit) { gl.uniform3i(vLoc.uHitFine, hit.x, hit.y, hit.z); gl.uniform3i(vLoc.uHitNormal, hit.nx, hit.ny, hit.nz); }
  gl.uniform1i(vLoc.uLodEnabled, simParams.lodEnabled ? 1 : 0);
  gl.uniform1f(vLoc.uLodDist, simParams.lodDistance);
  gl.uniform1f(vLoc.uLodVoxelSize, simParams.lodVoxelSize);
  gl.uniform1f(vLoc.uWorldSeed, worldSeed);
  gl.uniform1f(vLoc.uRiverLevelY, simParams.riverLevelY);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.depthFunc(gl.LESS);

  let drawCount = 0;
  for (let i = 0; i < MAX_PARTICLES; i++) {
    if (!pActive[i]) continue;
    const i3 = i * 3, o = drawCount * 8, kind = pKind[i];
    const spec = LIGHT_FX_PALETTE[kind];
    const maxL = pMaxLife[i] || (spec ? spec.life : (simParams.particleMaxAge || 18.0));
    const fade = Math.max(0.0, 1.0 - pAge[i] / Math.max(0.05, maxL));
    const r = pLightColor[i3];
    const g = pLightColor[i3 + 1];
    const b = pLightColor[i3 + 2];
    const emissive = Math.min(0.85, Math.max(0.15, pLightPower[i] * fade * simParams.particleIntensity));
    instanceData.set([pPos[i3], pPos[i3+1], pPos[i3+2], pRadius[i], r, g, b, emissive], o);
    drawCount++;
  }
  if (drawCount > 0) {
    gl.useProgram(particleProg);
    gl.uniformMatrix4fv(pLoc.uViewProj, false, viewProj);
    gl.uniform3fv(pLoc.uSunDir, sunDir);
    gl.uniform3f(pLoc.uCamPos, cam.pos[0], cam.pos[1], cam.pos[2]);
    gl.uniform1f(pLoc.uExposure, simParams.exposure);
    gl.uniform1f(pLoc.uBloomInt, simParams.bloomIntensity);
    gl.uniform1f(pLoc.uFogDensity, simParams.fogDensity);
    gl.uniform1f(pLoc.uTime, now * 0.001);
    gl.uniform1i(pLoc.uToneMapMode, simParams.toneMapMode);
    gl.uniform1f(pLoc.uParticleInt, simParams.particleIntensity);
    gl.bindVertexArray(particleVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVBO);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instanceData.subarray(0, drawCount * 8));
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, drawCount);
  }

  if (!isPaused) {
    const t = now * 0.001;
    const bobX = Math.cos(vmWalkTime) * 0.018 + vmSwayX;
    const bobY = Math.abs(Math.sin(vmWalkTime)) * 0.024 + Math.sin(t * 2.2) * 0.008 + vmSwayY;
    const recoilZ = vmCast * 0.11, dropY = vmSwitch * 0.28;

    const handBase = [
      cam.pos[0] + camBasis.forward[0] * (0.68 - recoilZ) - camBasis.right[0] * (0.34 + bobX) + camBasis.up[0] * (-0.18 + bobY - dropY),
      cam.pos[1] + camBasis.forward[1] * (0.68 - recoilZ) - camBasis.right[1] * (0.34 + bobX) + camBasis.up[1] * (-0.18 + bobY - dropY),
      cam.pos[2] + camBasis.forward[2] * (0.68 - recoilZ) - camBasis.right[2] * (0.34 + bobX) + camBasis.up[2] * (-0.18 + bobY - dropY)
    ];
    let vmCount = 0;
    const pushVm = (lx, ly, lz, sx, sy, sz, r, g, b, em) => {
      if (vmCount >= 64) return;
      vmInstanceData.set([
        handBase[0] - camBasis.right[0] * lx + camBasis.up[0] * ly - camBasis.forward[0] * lz,
        handBase[1] - camBasis.right[1] * lx + camBasis.up[1] * ly - camBasis.forward[1] * lz,
        handBase[2] - camBasis.right[2] * lx + camBasis.up[2] * ly - camBasis.forward[2] * lz,
        sx, sy, sz, r, g, b, em
      ], vmCount * 10);
      vmCount++;
    };
    const spin = t * 3.4, pulse = 0.036 + Math.sin(t * 7.0) * 0.005 + vmCast * 0.018;
    if (activeTool === 0) { pushVm(-0.14,0,-0.18,0.028,0.028,0.028,0.56,0.72,0.84,0.35); pushVm(-0.14+Math.cos(spin)*0.05,Math.sin(spin)*0.05,-0.18,0.014,0.014,0.014,0.82,0.90,0.98,0.65); }
    else if (activeTool === 1) { pushVm(-0.14,0,-0.18,pulse,pulse,pulse,1.0,0.45,0.12,0.95); pushVm(-0.14,0.05,-0.18,0.018,0.018,0.018,1.0,0.88,0.32,1.0); }
    else if (activeTool === 2) { pushVm(-0.14,-0.02,-0.18,0.016,0.036,0.016,0.42,0.26,0.12,0.0); pushVm(-0.14+Math.sin(t*11)*0.008,0.035,-0.18,pulse*0.75,pulse*0.95,pulse*0.75,1.0,0.58,0.14,1.0); pushVm(-0.14,0.075+Math.sin(t*14)*0.01,-0.18,0.018,0.022,0.018,1.0,0.92,0.45,1.0); }
    else if (activeTool === 3) { pushVm(-0.14,0,-0.18,pulse,pulse,pulse,0.16,0.68,0.98,0.65); pushVm(-0.14+Math.cos(spin)*0.05,Math.sin(spin)*0.04,-0.18,0.015,0.015,0.015,0.58,0.90,1.0,0.85); }
    else if (activeTool === 4) { pushVm(-0.14,Math.sin(t*3)*0.016,-0.18,0.036,0.036,0.036,0.58,0.38,0.20,0.15); }
    else if (activeTool === 5) { pushVm(-0.14,0,-0.18,pulse,pulse,pulse,1.0,0.30,0.05,1.0); pushVm(-0.14+Math.sin(spin)*0.04,0.04+Math.cos(spin)*0.02,-0.18,0.016,0.016,0.016,1.0,0.72,0.14,1.0); }

    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(vmProg);
    gl.uniformMatrix4fv(vmLoc.uViewProj, false, viewProj);
    gl.uniformMatrix3fv(vmLoc.uCamMat, false, [...camBasis.right, ...camBasis.up, ...camBasis.forward]);
    gl.uniform3fv(vmLoc.uSunDir, sunDir);
    gl.uniform3f(vmLoc.uCamPos, cam.pos[0], cam.pos[1], cam.pos[2]);
    gl.uniform1f(vmLoc.uExposure, simParams.exposure);
    gl.uniform1f(vmLoc.uBloomInt, simParams.bloomIntensity);
    gl.uniform1i(vmLoc.uToneMapMode, simParams.toneMapMode);
    gl.bindVertexArray(vmVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, vmInstanceVBO);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vmInstanceData.subarray(0, vmCount * 10));
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, vmCount);
  }
  if (isPaused && now - lastStatsUpdate >= 250) { lastStatsUpdate = now; updateStatsUI(); }
}

syncAllControlsFromParams();
resetAtlasTexture();
syncChunkArrayTexture(0, 0, 0);
updateStatsUI();
requestAnimationFrame(frame);
