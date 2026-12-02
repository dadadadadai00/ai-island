// ============================================================================
// 【分割AI通信モジュール 2/4：ai_camera.js】
// ・体格サイズ(極小〜巨大)ごとの目線高さ差を維持しつつ、壁めり込みを防止
// ・3分割の台形歪みを廃止し、1ブロック手前・左右・上下の敵まで見渡せる広角1人称撮影
// ・顔の向き(上/下/左/右/正面)連動の視線制御
// ============================================================================
(function initAiCameraModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state) return;

  let savedDefaultFov = null;

  // 体格サイズ（極小:0.20 〜 巨大:1.00）に応じて目線の高さが明確に変わる計算
  function getSafeRobotEyeHeight() {
    const sSpec = (typeof SIZE_SPECS !== 'undefined' && SIZE_SPECS[ROBOT.sizeLevel]) || { scaleY: 0.20 };
    const sy = Number.isFinite(sSpec.scaleY) ? sSpec.scaleY : 0.20;
    if (ROBOT.posture === 'crawl') {
      return Math.max(0.11, Math.min(0.24, 0.18 * sy + 0.07));
    }
    // 極小(0.20)→0.17m、標準(0.60)→0.49m、巨大(1.00)→0.82m
    return Math.max(0.17, Math.min(0.86, 0.01 + 0.81 * sy));
  }

  // 壁ベタ付け（レンズめり込み）を防ぐための安全な後方オフセット計算
  function getSafeEyePosition(rx, ry, rz, lookYaw) {
    const eyeY = ry + getSafeRobotEyeHeight();
    const backX = -Math.sin(lookYaw);
    const backZ = -Math.cos(lookYaw);
    const maxPull = 0.13; // 半分割強だけ後ろへ引いて目の前1ブロック全体を収める
    let safePull = 0;

    for (let step = 1; step <= 4; step++) {
      const d = (maxPull * step) / 4;
      const tx = rx + backX * d;
      const tz = rz + backZ * d;
      if (tx < -2.38 || tx > 2.38 || tz < -2.38 || tz > 2.38) break;

      if (window.DIG && window.DIG.core) {
        const C = window.DIG.core;
        const absX = Math.round(tx / 0.2 + 2);
        const absZ = Math.round(tz / 0.2 + 2);
        const subY = Math.floor(eyeY / 0.2);
        if (C.hasSolidTerrainAtAbsSubY(absX, subY, absZ)) break;
      }
      safePull = d;
    }

    return {
      eyeX: rx + backX * safePull,
      eyeY,
      eyeZ: rz + backZ * safePull
    };
  }

  function getFaceLookOffsets() {
    const f = (window.DIG && window.DIG.move && typeof window.DIG.move.getFaceDir === 'function')
      ? window.DIG.move.getFaceDir() : 'front';
    if (f === 'left')  return { yawOff:  Math.PI / 2, pitch: -0.06, tag: '顔:左' };
    if (f === 'right') return { yawOff: -Math.PI / 2, pitch: -0.06, tag: '顔:右' };
    if (f === 'up')    return { yawOff:  0,           pitch:  0.54, tag: '顔:上' };
    if (f === 'down')  return { yawOff:  0,           pitch: -0.62, tag: '顔:下' };
    return { yawOff: 0, pitch: -0.08, tag: '' };
  }

  if (typeof updateTransparencyAndOcclusion === 'function') {
    const _origUpdateTransparency = updateTransparencyAndOcclusion;
    updateTransparencyAndOcclusion = function(modeType, refCamPos, focusX, focusY, focusZ, targetFloorLv, lookDirX = 0, lookDirZ = 0) {
      if (modeType === 'robot_fpv') {
        const showLines = (typeof CAM_VISUAL_STYLE !== 'undefined' && CAM_VISUAL_STYLE === 'glass_line');
        if (typeof macroOutlineGroup !== 'undefined') macroOutlineGroup.visible = showLines;
        const inUndergroundFpv = (targetFloorLv < 0 || ROBOT.posture === 'crawl');
        if (typeof waterfallMesh !== 'undefined') waterfallMesh.visible = !inUndergroundFpv;
        if (typeof seaMesh !== 'undefined') seaMesh.visible = !inUndergroundFpv;
        if (typeof glassDepthMesh !== 'undefined') glassDepthMesh.visible = false;
        if (typeof glassSubMesh !== 'undefined') glassSubMesh.visible = false;

        let opaqueChanged = false;
        if (typeof subVoxelsMeta !== 'undefined' && typeof applyVoxelVisState === 'function') {
          for (let i = 0; i < subVoxelsMeta.length; i++) {
            if (applyVoxelVisState(subVoxelsMeta[i], 0, false)) opaqueChanged = true;
          }
        }
        if (typeof lastAppliedFrostedState !== 'undefined') lastAppliedFrostedState = false;
        if (opaqueChanged && typeof opaqueSubMesh !== 'undefined') {
          opaqueSubMesh.instanceMatrix.needsUpdate = true;
        }
        return;
      }
      return _origUpdateTransparency.apply(this, arguments);
    };
  }

  if (typeof updateAllCamerasTransform === 'function') {
    const _origUpdateAllCams = updateAllCamerasTransform;
    updateAllCamerasTransform = function() {
      _origUpdateAllCams.apply(this, arguments);
      if (typeof innerRobotCam !== 'undefined' && typeof robotGroup !== 'undefined') {
        if (savedDefaultFov === null) savedDefaultFov = innerRobotCam.fov;
        if (typeof manualCameraMode !== 'undefined' && manualCameraMode === 'robot') {
          const rot = ROBOT.rotY || 0;
          const face = getFaceLookOffsets();
          const lookYaw = rot + face.yawOff + (typeof fpvYawOffset === 'number' ? fpvYawOffset : 0);
          const manualPitch = (typeof fpvPitch === 'number' && Math.abs(fpvPitch + 0.06) > 0.02) ? fpvPitch : face.pitch;
          const lx = Math.sin(lookYaw), lz = Math.cos(lookYaw);
          const eye = getSafeEyePosition(robotGroup.position.x, robotGroup.position.y, robotGroup.position.z, lookYaw);

          if (Math.abs(innerRobotCam.fov - 94) > 0.5) {
            innerRobotCam.fov = 94;
            innerRobotCam.updateProjectionMatrix();
          }
          innerRobotCam.position.set(eye.eyeX, eye.eyeY, eye.eyeZ);
          innerRobotCam.lookAt(
            eye.eyeX + 20 * Math.cos(manualPitch) * lx,
            eye.eyeY + 20 * Math.sin(manualPitch),
            eye.eyeZ + 20 * Math.cos(manualPitch) * lz
          );
        } else if (savedDefaultFov !== null && Math.abs(innerRobotCam.fov - savedDefaultFov) > 0.5) {
          innerRobotCam.fov = savedDefaultFov;
          innerRobotCam.updateProjectionMatrix();
        }
      }
    };
  }

  function rotToShortDirName(rot) {
    const x = Math.sin(rot), z = Math.cos(rot);
    const dirs = [
      { name: '北', x: 0, z: -1 }, { name: '北東', x: 0.7071, z: -0.7071 },
      { name: '東', x: 1, z: 0 }, { name: '南東', x: 0.7071, z: 0.7071 },
      { name: '南', x: 0, z: 1 }, { name: '南西', x: -0.7071, z: 0.7071 },
      { name: '西', x: -1, z: 0 }, { name: '北西', x: -0.7071, z: -0.7071 }
    ];
    let best = dirs[0], maxDot = -99;
    dirs.forEach(d => {
      const dot = d.x * x + d.z * z;
      if (dot > maxDot) { maxDot = dot; best = d; }
    });
    return best.name;
  }

  function getLogicalRobotWorldPos() {
    const sx = Number.isFinite(ROBOT.pos.sx) ? ROBOT.pos.sx : 2;
    const sz = Number.isFinite(ROBOT.pos.sz) ? ROBOT.pos.sz : 2;
    const rx = ROBOT.pos.x + (sx - 2) * 0.2;
    const rz = ROBOT.pos.z + (sz - 2) * 0.2;
    const bSpec = (typeof BODY_SPECS !== 'undefined' && BODY_SPECS[ROBOT.bodyType]) || { reqWidth: 1 };
    const ry = (typeof getSurfaceYAt === 'function')
      ? getSurfaceYAt(ROBOT.pos.x, ROBOT.pos.z, ROBOT.pos.lv, bSpec.reqWidth)
      : ((typeof robotGroup !== 'undefined') ? robotGroup.position.y : 0);
    return { rx, ry, rz };
  }

  function captureRobotFirstPersonImage(isMoving = SYS.state.lastTurnWasMoving, useLogicalPos = false, alwaysPanorama = true) {
    if (typeof renderer === 'undefined' || typeof scene === 'undefined' || typeof innerRobotCam === 'undefined') return null;
    try {
      const prevRobotVisible = (typeof robotGroup !== 'undefined') ? robotGroup.visible : true;
      const prevFov = innerRobotCam.fov;
      const prevAspect = innerRobotCam.aspect;
      const h = (typeof getRobotHeightLevel === 'function') ? getRobotHeightLevel() : (ROBOT.pos.lv || 0);
      const face = getFaceLookOffsets();
      const baseRot = (ROBOT.rotY || 0) + face.yawOff;
      const pitch = face.pitch;

      let rx = (typeof robotGroup !== 'undefined') ? robotGroup.position.x : ROBOT.pos.x;
      let ry = (typeof robotGroup !== 'undefined') ? robotGroup.position.y : 0;
      let rz = (typeof robotGroup !== 'undefined') ? robotGroup.position.z : ROBOT.pos.z;
      if (useLogicalPos) {
        const lp = getLogicalRobotWorldPos();
        rx = lp.rx; ry = lp.ry; rz = lp.rz;
      }

      const srcW = renderer.domElement.width || 360;
      const srcH = renderer.domElement.height || 640;
      const srcAspect = srcW / Math.max(1, srcH);
      if (typeof robotGroup !== 'undefined') robotGroup.visible = false;

      // 3分割の継ぎ目歪みを廃止し、1枚の広角ワイド画面で目の前1ブロック＆左右・上下まで一気に撮影
      const narrowMode = (!alwaysPanorama && isMoving);
      const outW = narrowMode ? 520 : 660;
      const outH = narrowMode ? 340 : 360;
      const headerH = 26;
      const outAspect = outW / outH;
      const targetHFovRad = (narrowMode ? 96 : 118) * (Math.PI / 180);

      let cropX = 0, cropY = 0, cropW = srcW, cropH = srcH;
      if (srcAspect > outAspect) {
        cropW = Math.max(1, Math.round(srcH * outAspect));
        cropX = Math.floor((srcW - cropW) / 2);
      } else {
        cropH = Math.max(1, Math.round(srcW / outAspect));
        cropY = Math.floor((srcH - cropH) / 2);
      }

      const fullHalfTanX = Math.tan(targetHFovRad / 2) * (srcW / cropW);
      const vFovDeg = Math.min(126, Math.max(55, 2 * Math.atan(fullHalfTanX / srcAspect) * (180 / Math.PI)));

      innerRobotCam.fov = vFovDeg;
      innerRobotCam.aspect = srcAspect;
      innerRobotCam.updateProjectionMatrix();

      const eye = getSafeEyePosition(rx, ry, rz, baseRot);
      const lx = Math.sin(baseRot), lz = Math.cos(baseRot);
      const cosP = Math.cos(pitch), sinP = Math.sin(pitch);

      innerRobotCam.position.set(eye.eyeX, eye.eyeY, eye.eyeZ);
      innerRobotCam.lookAt(eye.eyeX + 20 * cosP * lx, eye.eyeY + 20 * sinP, eye.eyeZ + 20 * cosP * lz);

      if (typeof updateTransparencyAndOcclusion === 'function') {
        updateTransparencyAndOcclusion('robot_fpv', innerRobotCam.position, rx, ry, rz, h, lx, lz);
      }
      renderer.render(scene, innerRobotCam);

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH + headerH;
      const ctx = outCanvas.getContext('2d');
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, outW, outH + headerH);

      ctx.drawImage(renderer.domElement, cropX, cropY, cropW, cropH, 0, headerH, outW, outH);

      const leftDir = rotToShortDirName(baseRot + Math.PI / 3);
      const frontDir = rotToShortDirName(baseRot);
      const rightDir = rotToShortDirName(baseRot - Math.PI / 3);
      const fSuffix = face.tag ? `/${face.tag}` : '';
      const modeTag = narrowMode ? '移動広角' : '広角視野';
      const titleText = `左(${leftDir})  ◀  【${modeTag}】正面(${frontDir}${fSuffix})  ▶  右(${rightDir})`;

      ctx.fillStyle = '#0c4a6e';
      ctx.fillRect(0, 0, outW, headerH);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(titleText, outW / 2, headerH / 2);

      const dataUrl = outCanvas.toDataURL('image/jpeg', 0.82);
      innerRobotCam.fov = prevFov;
      innerRobotCam.aspect = prevAspect;
      innerRobotCam.updateProjectionMatrix();
      if (typeof robotGroup !== 'undefined') robotGroup.visible = prevRobotVisible;
      if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
      if (typeof activeCamera !== 'undefined') renderer.render(scene, activeCamera);
      return dataUrl;
    } catch (e) {
      console.warn('captureRobotFirstPersonImage error:', e);
      return null;
    }
  }

  SYS.camera = { getSafeRobotEyeHeight, getFaceLookOffsets, rotToShortDirName, getLogicalRobotWorldPos, captureRobotFirstPersonImage };
  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_camera.js');
})();
