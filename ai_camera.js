// ============================================================================
// 【新土台 5/7：ai_camera.js】
// ・キャラ視点カメラ（world.js）とAI視点カメラ（モニター撮影）の位置・角度・画角の単一情報源
// ・従来の「最大の引き」をデフォルト(zoom=1.0)に設定
// ・体格差バランス：太さ(やせっちょ1〜でぶっちょ5)ほど広角、高さ(極小1〜巨大5)ほど高目線＋自然な見下ろし
// ・後方引き下がりなし：キャラ自身の頭の中心位置にピタッと固定（壁裏はみ出しゼロ）
// ============================================================================
(function initAiCameraModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state) return;

  const HEIGHT_RANK_MAP = { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 };
  const WIDTH_RANK_MAP  = { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 };

  function getBodyRanks(sizeKey, bodyKey) {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const sk = sizeKey || r.sizeLevel || 'tiny';
    const bk = bodyKey || r.bodyType || 'slim1';
    const sSpec = (typeof SIZE_SPECS !== 'undefined' && SIZE_SPECS[sk]) || { scaleY: 0.20, subH: 1, label: '極小' };
    const bSpec = (typeof BODY_SPECS !== 'undefined' && BODY_SPECS[bk]) || { reqWidth: 1, label: 'やせっちょ' };
    const hRank = HEIGHT_RANK_MAP[sk] || sSpec.subH || 1;
    const wRank = WIDTH_RANK_MAP[bk] || bSpec.reqWidth || 1;
    const scaleY = Number.isFinite(sSpec.scaleY) ? sSpec.scaleY : (hRank * 0.20);
    return { hRank, wRank, scaleY, sLabel: sSpec.label || sk, bLabel: bSpec.label || bk };
  }

  // 互換用（初期浅瀬湧き水廃止につき0固定）
  function getSpringBottomOffset() {
    return 0;
  }

  // 体格サイズ（極小:1 〜 巨大:5）に応じた目線高さ（キャラ視点・AI視点共通）
  function getSafeRobotEyeHeight(sizeKey, posture) {
    const { scaleY } = getBodyRanks(sizeKey, null);
    const p = posture || ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.posture : 'stand');
    if (p === 'crawl' || p === 'swim' || p === 'dive') {
      return Math.max(0.11, Math.min(0.26, 0.08 + 0.18 * scaleY));
    }
    if (p === 'sit') {
      return Math.max(0.14, Math.min(0.66, 0.02 + 0.63 * scaleY));
    }
    return Math.max(0.17, Math.min(0.84, 0.01 + 0.82 * scaleY));
  }

  // 本来の目の位置（後ろへ引かず、キャラ自身の頭の中心位置に固定）
  function getSafeEyePosition(rx, ry, rz) {
    return {
      eyeX: rx,
      eyeY: ry + getSafeRobotEyeHeight(),
      eyeZ: rz
    };
  }

  // 正面基準の初期角度（高さが上がるほど自然に少し見下ろす・キャラ視点＆AI視点完全共通）
  function getFaceLookOffsets(sizeKey, posture) {
    const { hRank } = getBodyRanks(sizeKey, null);
    const p = posture || ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.posture : 'stand');
    let pitch;
    if (p === 'crawl' || p === 'swim' || p === 'dive') {
      pitch = -0.03 - (hRank - 1) * 0.012; // -0.03(極小) 〜 -0.078(巨大)
    } else if (p === 'sit') {
      pitch = -0.04 - (hRank - 1) * 0.020; // -0.04(極小) 〜 -0.12(巨大)
    } else {
      pitch = -0.04 - (hRank - 1) * 0.030; // -0.04(極小) 〜 -0.16(巨大)
    }
    return { yawOff: 0, pitch, tag: '' };
  }

  // デフォルト縦画角（vFov）：
  // ・従来の「最大の引き」相当をデフォルト基準にする
  // ・でぶっちょ(幅5)ほど広角、やせっちょ(幅1)ほど引き締まった視野に調整
  // ・キャラ視点カメラとAI視点カメラで100%同じ値を参照
  function getUnifiedFpvBaseVFov(srcAspect, posture, sizeKey, bodyKey) {
    const asp = (Number.isFinite(srcAspect) && srcAspect > 0.1)
      ? srcAspect
      : (window.innerWidth / Math.max(1, window.innerHeight));
    const p = posture || ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.posture : 'stand');
    const { hRank, wRank } = getBodyRanks(sizeKey, bodyKey);
    const isCrawl = (p === 'crawl');
    const portraitBoost = asp < 0.75 ? 6 : 0;

    // 太さ差：1段階ごとに +3.5°（やせっちょ1〜でぶっちょ5で計14°の広角差）
    const widthBoost = (wRank - 1) * 3.5;
    // 高さ差：極小〜巨大の見え方バランス微補正（+0°〜+2°）
    const heightBalance = (hRank - 1) * 0.5;

    if (isCrawl) {
      const v = 80 + widthBoost + heightBalance + portraitBoost * 0.6;
      return Math.max(76, Math.min(106, v));
    }
    const v = 108 + widthBoost + heightBalance + portraitBoost;
    return Math.max(102, Math.min(128, v));
  }

  // デフォルト(1.0)＝最大の引き。ピンチインで拡大(0.45まで)可能
  function getFpvZoomBounds() {
    return { min: 0.45, defaultZoom: 1.0, max: 1.0 };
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

  // VoxelWorld / ActionEngine 基準の論理座標
  function getLogicalRobotWorldPos() {
    const VW = window.VoxelWorld;
    const AE = window.ActionEngine;
    const bSpec = (typeof BODY_SPECS !== 'undefined' && BODY_SPECS[ROBOT.bodyType]) || { reqWidth: 1 };

    if (VW && AE && typeof AE.getRobotPos === 'function') {
      const pos = AE.getRobotPos();
      const rect = VW.getFootprintRect(pos.x, pos.z, bSpec.reqWidth);
      const inWater = Boolean(AE.state && AE.state.inWater);
      const ry = inWater ? (pos.y * 0.20 - 0.10) : (pos.y * 0.20);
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

      // キャラ視点カメラのデフォルト表示と完全一致する画角・目線位置・角度で撮影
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

      const { sLabel, bLabel } = getBodyRanks();
      const leftDir = rotToShortDirName(baseRot + Math.PI / 3);
      const frontDir = rotToShortDirName(baseRot);
      const rightDir = rotToShortDirName(baseRot - Math.PI / 3);
      const modeTag = narrowMode ? '走行視野' : `${sLabel}×${bLabel}`;
      const titleText = `左(${leftDir}) ◀ 【${modeTag}】正面(${frontDir}) ▶ 右(${rightDir})`;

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
    getBodyRanks,
    getSpringBottomOffset,
    getSafeRobotEyeHeight,
    getSafeEyePosition,
    getFaceLookOffsets,
    getUnifiedFpvBaseVFov,
    getFpvZoomBounds,
    rotToShortDirName,
    getLogicalRobotWorldPos,
    captureRobotFirstPersonImage
  };
})();
