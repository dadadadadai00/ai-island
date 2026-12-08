// ============================================================================
// 【分割AI通信モジュール 2/4：ai_camera.js】
// ・キャラ視点カメラ（world.js）とAI視点カメラ（モニター撮影）の目線・角度・画角の単一情報源
// ・デフォルト画角（getUnifiedFpvBaseVFov）を完全統一し、ズーム倍率・距離感のズレをゼロ化
// ・後方引き下がりを廃止し、本来キャラがいる目の中心位置を両カメラで共用
// ============================================================================
(function initAiCameraModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state) return;

  // 湧き水（浅瀬）内での底面オフセット（world.js と完全一致）
  function getSpringBottomOffset(scaleY) {
    const sy = Number.isFinite(scaleY) ? scaleY : 0.20;
    return Math.max(0, 0.055 - sy * 0.10);
  }

  // 体格サイズ（極小:0.20 〜 巨大:1.00）に応じた目線高さ（キャラ視点・AI視点共通）
  function getSafeRobotEyeHeight() {
    const sSpec = (typeof SIZE_SPECS !== 'undefined' && SIZE_SPECS[ROBOT.sizeLevel]) || { scaleY: 0.20 };
    const sy = Number.isFinite(sSpec.scaleY) ? sSpec.scaleY : 0.20;
    if (ROBOT.posture === 'crawl') {
      return Math.max(0.11, Math.min(0.24, 0.18 * sy + 0.07));
    }
    if (ROBOT.posture === 'sit') {
      return Math.max(0.13, Math.min(0.68, 0.01 + 0.62 * sy));
    }
    return Math.max(0.16, Math.min(0.86, 0.01 + 0.80 * sy));
  }

  // 本来の目の位置（後ろへ引かず、キャラ自身の頭の中心位置に固定＝壁裏はみ出しゼロ）
  function getSafeEyePosition(rx, ry, rz, lookYaw) {
    return {
      eyeX: rx,
      eyeY: ry + getSafeRobotEyeHeight(),
      eyeZ: rz
    };
  }

  // 正面基準の初期角度（キャラ視点・AI視点共通）
  function getFaceLookOffsets() {
    return { yawOff: 0, pitch: (ROBOT.posture === 'crawl') ? -0.04 : -0.08, tag: '' };
  }

  // デフォルトの縦画角（vFov）をキャラ視点カメラとAI視点カメラで完全統一
  function getUnifiedFpvBaseVFov(srcAspect, posture) {
    const asp = (Number.isFinite(srcAspect) && srcAspect > 0.1)
      ? srcAspect
      : (window.innerWidth / Math.max(1, window.innerHeight));
    const p = posture || (typeof ROBOT !== 'undefined' && ROBOT ? ROBOT.posture : 'stand');
    const isCrawl = (p === 'crawl');
    const portraitBoost = asp < 0.75 ? 10 : 0;
    return isCrawl ? (68 + portraitBoost * 0.6) : (98 + portraitBoost);
  }

  function rotToShortDirName(rot) {
    const x = Math.sin(rot), z = Math.cos(rot);
    const dirs = [
      { name: '北',   x: 0,       z: -1 },
      { name: '北東', x: 0.7071,  z: -0.7071 },
      { name: '東',   x: 1,       z: 0 },
      { name: '南東', x: 0.7071,  z: 0.7071 },
      { name: '南',   x: 0,       z: 1 },
      { name: '南西', x: -0.7071, z: 0.7071 },
      { name: '西',   x: -1,      z: 0 },
      { name: '北西', x: -0.7071, z: -0.7071 }
    ];
    let best = dirs[0], maxDot = -99;
    dirs.forEach(d => {
      const dot = d.x * x + d.z * z;
      if (dot > maxDot) { maxDot = dot; best = d; }
    });
    return best.name;
  }

  // ActionEngine 基準の論理座標（散らばり土・建物屋根・湧き水浅瀬・海上すべて統一）
  function getLogicalRobotWorldPos() {
    const AE = window.ActionEngine;
    const sSpec = (typeof SIZE_SPECS !== 'undefined' && SIZE_SPECS[ROBOT.sizeLevel]) || { scaleY: 0.20 };
    if (AE && typeof AE.getFootprintRect === 'function' && typeof AE.getRobotAbsPos === 'function') {
      const stats = AE.getBodyStats();
      const { absX, absZ } = AE.getRobotAbsPos();
      const rect = AE.getFootprintRect(absX, absZ, stats.wRank);
      const baseSubY = AE.getRobotBaseSubY();
      const inWater = Boolean(AE.state && AE.state.inWater);
      const inSpring = !inWater && Boolean(AE.state && AE.state.inSpring);
      const ry = inWater
        ? (baseSubY * 0.20 - 0.10)
        : (inSpring ? (baseSubY * 0.20 + getSpringBottomOffset(sSpec.scaleY)) : (baseSubY * 0.20));
      return { rx: rect.centerWX, ry, rz: rect.centerWZ };
    }
    const sx = Number.isFinite(ROBOT.pos.sx) ? ROBOT.pos.sx : 2;
    const sz = Number.isFinite(ROBOT.pos.sz) ? ROBOT.pos.sz : 2;
    const rx = ROBOT.pos.x + (sx - 2) * 0.2;
    const rz = ROBOT.pos.z + (sz - 2) * 0.2;
    const ry = (typeof robotGroup !== 'undefined' && robotGroup) ? robotGroup.position.y : 0;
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

      const narrowMode = (!alwaysPanorama && isMoving);
      const outW = narrowMode ? 520 : 660;
      const outH = narrowMode ? 340 : 360;
      const headerH = 26;
      const outAspect = outW / outH;

      let cropX = 0, cropY = 0, cropW = srcW, cropH = srcH;
      if (srcAspect > outAspect) {
        cropW = Math.max(1, Math.round(srcH * outAspect));
        cropX = Math.floor((srcW - cropW) / 2);
      } else {
        cropH = Math.max(1, Math.round(srcW / outAspect));
        cropY = Math.floor((srcH - cropH) / 2);
      }

      // キャラ視点カメラ（デフォルト・ズーム1.0）と完全に同じ画角を使用
      const vFovDeg = getUnifiedFpvBaseVFov(srcAspect, ROBOT.posture);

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
      const modeTag = narrowMode ? '走行視野' : '広角視野';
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

  SYS.camera = {
    getSpringBottomOffset,
    getSafeRobotEyeHeight,
    getSafeEyePosition,
    getFaceLookOffsets,
    getUnifiedFpvBaseVFov,
    rotToShortDirName,
    getLogicalRobotWorldPos,
    captureRobotFirstPersonImage
  };
  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_camera.js');
})();
