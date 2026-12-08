// ============================================================================
// 【新土台 6/8：ai_camera.js】
// ・キャラ視点カメラ（world.js）とAI視点カメラ（モニター撮影）の位置・角度・画角の単一情報源
// ・VoxelWorld と ROBOT.pos.{x, y, z} のみに完全準拠（旧 sx/sz/lv 参照を全撤去）
// ・後方引き下がりなし：キャラ自身の頭の中心位置にピタッと固定（壁裏はみ出しゼロ）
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

  // 本来の目の位置（後ろへ引かず、キャラ自身の頭の中心位置に固定）
  function getSafeEyePosition(rx, ry, rz) {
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

  // VoxelWorld / ActionEngine 基準の論理座標（地上・地下・屋根・湧き水浅瀬・海上すべて単一計算）
  function getLogicalRobotWorldPos() {
    const VW = window.VoxelWorld;
    const AE = window.ActionEngine;
    const sSpec = (typeof SIZE_SPECS !== 'undefined' && SIZE_SPECS[ROBOT.sizeLevel]) || { scaleY: 0.20 };
    const bSpec = (typeof BODY_SPECS !== 'undefined' && BODY_SPECS[ROBOT.bodyType]) || { reqWidth: 1 };

    if (VW && AE && typeof AE.getRobotPos === 'function') {
      const pos = AE.getRobotPos();
      const rect = VW.getFootprintRect(pos.x, pos.z, bSpec.reqWidth);
      const inWater = Boolean(AE.state && AE.state.inWater);
      const inSpring = !inWater && Boolean(AE.state && AE.state.inSpring);
      const ry = inWater
        ? (pos.y * 0.20 - 0.10)
        : (inSpring ? (pos.y * 0.20 + getSpringBottomOffset(sSpec.scaleY)) : (pos.y * 0.20));
      return { rx: rect.centerWX, ry, rz: rect.centerWZ, gridY: pos.y };
    }

    const rx = (typeof robotGroup !== 'undefined' && robotGroup) ? robotGroup.position.x : 0;
    const ry = (typeof robotGroup !== 'undefined' && robotGroup) ? robotGroup.position.y : 0;
    const rz = (typeof robotGroup !== 'undefined' && robotGroup) ? robotGroup.position.z : 0;
    return { rx, ry, rz, gridY: (ROBOT && ROBOT.pos && Number.isFinite(ROBOT.pos.y)) ? ROBOT.pos.y : 0 };
  }

  function captureRobotFirstPersonImage(isMoving = SYS.state.lastTurnWasMoving, useLogicalPos = false, alwaysPanorama = true) {
    if (typeof renderer === 'undefined' || typeof scene === 'undefined' || typeof innerRobotCam === 'undefined') return null;
    try {
      const prevRobotVisible = (typeof robotGroup !== 'undefined') ? robotGroup.visible : true;
      const prevFov = innerRobotCam.fov;
      const prevAspect = innerRobotCam.aspect;
      const face = getFaceLookOffsets();
      const baseRot = (ROBOT.rotY || 0) + face.yawOff;
      const pitch = face.pitch;

      const lp = getLogicalRobotWorldPos();
      const rx = useLogicalPos ? lp.rx : ((typeof robotGroup !== 'undefined') ? robotGroup.position.x : lp.rx);
      const ry = useLogicalPos ? lp.ry : ((typeof robotGroup !== 'undefined') ? robotGroup.position.y : lp.ry);
      const rz = useLogicalPos ? lp.rz : ((typeof robotGroup !== 'undefined') ? robotGroup.position.z : lp.rz);
      const gridY = lp.gridY;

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

      const vFovDeg = getUnifiedFpvBaseVFov(srcAspect, ROBOT.posture);
      innerRobotCam.fov = vFovDeg;
      innerRobotCam.aspect = srcAspect;
      innerRobotCam.updateProjectionMatrix();

      const eye = getSafeEyePosition(rx, ry, rz);
      const lx = Math.sin(baseRot), lz = Math.cos(baseRot);
      const cosP = Math.cos(pitch), sinP = Math.sin(pitch);

      innerRobotCam.position.set(eye.eyeX, eye.eyeY, eye.eyeZ);
      innerRobotCam.lookAt(eye.eyeX + 20 * cosP * lx, eye.eyeY + 20 * sinP, eye.eyeZ + 20 * cosP * lz);

      if (typeof updateTransparencyAndOcclusion === 'function') {
        updateTransparencyAndOcclusion('robot_fpv', innerRobotCam.position, rx, ry, rz, gridY);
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
      const modeTag = narrowMode ? '走行視野' : '広角視野';
      const titleText = `左(${leftDir})  ◀  【${modeTag}】正面(${frontDir})  ▶  右(${rightDir})`;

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
})();
