// ============================================================================
// 【新土台 6/7：ai_camera.js】
// ・キャラ視点カメラ（world.js）とAI視点カメラ（180度パノラマ撮影）を分離
// ・キャラ視点カメラ：現行の画角・目線高さ・ズーム・見下ろしバランスを完全維持
// ・AI視点カメラ：左60°・正面60°・右60°の3面を歪みなく合成した前方180度パノラマ画像を生成
//   （action_engine.js の前方180度視界検知 LEFT/CENTER/RIGHT と完全一致）
// ============================================================================
(function initAiCameraModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state) return;

  const HEIGHT_RANK_MAP = { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 };
  const WIDTH_RANK_MAP  = { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 };

  // AI視点パノラマ専用カメラ（キャラ視点 innerRobotCam とは独立）
  const aiPanoramaCam = (typeof THREE !== 'undefined')
    ? new THREE.PerspectiveCamera(64, 1, 0.02, 180)
    : null;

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

  function getSpringBottomOffset() {
    return 0;
  }

  // 体格サイズ（極小:1 〜 巨大:5）に応じた目線高さ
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

  // 目の位置（キャラ自身の頭の中心位置に固定）
  function getSafeEyePosition(rx, ry, rz) {
    return {
      eyeX: rx,
      eyeY: ry + getSafeRobotEyeHeight(),
      eyeZ: rz
    };
  }

  // 正面基準の初期角度（高さが上がるほど自然に少し見下ろす）
  function getFaceLookOffsets(sizeKey, posture) {
    const { hRank } = getBodyRanks(sizeKey, null);
    const p = posture || ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.posture : 'stand');
    let pitch;
    if (p === 'crawl' || p === 'swim' || p === 'dive') {
      pitch = -0.03 - (hRank - 1) * 0.012;
    } else if (p === 'sit') {
      pitch = -0.04 - (hRank - 1) * 0.020;
    } else {
      pitch = -0.04 - (hRank - 1) * 0.030;
    }
    return { yawOff: 0, pitch, tag: '' };
  }

  // キャラ視点カメラ用：デフォルト縦画角（現行そのまま維持）
  function getUnifiedFpvBaseVFov(srcAspect, posture, sizeKey, bodyKey) {
    const asp = (Number.isFinite(srcAspect) && srcAspect > 0.1)
      ? srcAspect
      : (window.innerWidth / Math.max(1, window.innerHeight));
    const p = posture || ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.posture : 'stand');
    const { hRank, wRank } = getBodyRanks(sizeKey, bodyKey);
    const isCrawl = (p === 'crawl');
    const portraitBoost = asp < 0.75 ? 6 : 0;

    const widthBoost = (wRank - 1) * 3.5;
    const heightBalance = (hRank - 1) * 0.5;

    if (isCrawl) {
      const v = 80 + widthBoost + heightBalance + portraitBoost * 0.6;
      return Math.max(76, Math.min(106, v));
    }
    const v = 108 + widthBoost + heightBalance + portraitBoost;
    return Math.max(102, Math.min(128, v));
  }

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

  // AI視点カメラ専用：左60°・正面60°・右60°を合成した前方180度パノラマ画像を生成
  function captureRobotFirstPersonImage(isMoving = false, useLogicalPos = false) {
    if (typeof renderer === 'undefined' || typeof scene === 'undefined' || !aiPanoramaCam) return null;
    try {
      const prevRobotVisible = (typeof robotGroup !== 'undefined') ? robotGroup.visible : true;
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

      // 3面（左60° / 正面60° / 右60°）を横並び合成 → 計180°（720×260 + ヘッダー28）
      const panelW = 240;
      const panelH = 260;
      const outW = panelW * 3;
      const outH = panelH;
      const headerH = 28;
      const panelAspect = panelW / panelH;

      let cropX = 0, cropY = 0, cropW = srcW, cropH = srcH;
      if (srcAspect > panelAspect) {
        cropW = Math.max(1, Math.round(srcH * panelAspect));
        cropX = Math.floor((srcW - cropW) / 2);
      } else {
        cropH = Math.max(1, Math.round(srcW / panelAspect));
        cropY = Math.floor((srcH - cropH) / 2);
      }

      // renderer本体の縦横比(srcAspect)を維持したまま、切り抜き横幅が厳密に60°になる縦画角を逆算（歪みゼロ）
      const halfHFovRad = Math.PI / 6; // 30°（左右合わせて60°）
      const effectiveAspectForCropW = Math.min(srcAspect, panelAspect);
      const vFovRad = 2 * Math.atan(Math.tan(halfHFovRad) / Math.max(0.1, effectiveAspectForCropW));
      aiPanoramaCam.fov = (vFovRad * 180) / Math.PI;
      aiPanoramaCam.aspect = srcAspect;
      aiPanoramaCam.updateProjectionMatrix();

      const eye = getSafeEyePosition(rx, ry, rz);
      const cosP = Math.cos(pitch), sinP = Math.sin(pitch);

      if (typeof updateTransparencyAndOcclusion === 'function') {
        updateTransparencyAndOcclusion('robot_fpv', { x: eye.eyeX, y: eye.eyeY, z: eye.eyeZ }, rx, ry, rz, gridY);
      }

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH + headerH;
      const ctx = outCanvas.getContext('2d');
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, outW, outH + headerH);

      const panels = [
        { yaw: baseRot + Math.PI / 3, label: `左60° (${rotToShortDirName(baseRot + Math.PI / 3)})` },
        { yaw: baseRot,               label: `正面60° (${rotToShortDirName(baseRot)})` },
        { yaw: baseRot - Math.PI / 3, label: `右60° (${rotToShortDirName(baseRot - Math.PI / 3)})` }
      ];

      panels.forEach((p, idx) => {
        const lx = Math.sin(p.yaw);
        const lz = Math.cos(p.yaw);
        aiPanoramaCam.position.set(eye.eyeX, eye.eyeY, eye.eyeZ);
        aiPanoramaCam.lookAt(eye.eyeX + 20 * cosP * lx, eye.eyeY + 20 * sinP, eye.eyeZ + 20 * cosP * lz);
        renderer.render(scene, aiPanoramaCam);
        ctx.drawImage(renderer.domElement, cropX, cropY, cropW, cropH, idx * panelW, headerH, panelW, panelH);

        // 下部セクターラベル
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fillRect(idx * panelW + 6, headerH + panelH - 24, panelW - 12, 18);
        ctx.fillStyle = '#e0f2fe';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.label, idx * panelW + panelW * 0.5, headerH + panelH - 15);
      });

      // パネル境界線（左・正面・右の区切り）
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 2;
      [panelW, panelW * 2].forEach(bx => {
        ctx.beginPath();
        ctx.moveTo(bx, headerH);
        ctx.lineTo(bx, headerH + panelH);
        ctx.stroke();
      });

      // 上部タイトルバー
      const { sLabel, bLabel } = getBodyRanks();
      const leftDir = rotToShortDirName(baseRot + Math.PI / 3);
      const frontDir = rotToShortDirName(baseRot);
      const rightDir = rotToShortDirName(baseRot - Math.PI / 3);
      const titleText = `左(${leftDir}) ◀ 【AI180°パノラマ・${sLabel}×${bLabel}】正面(${frontDir}) ▶ 右(${rightDir})`;

      ctx.fillStyle = '#0c4a6e';
      ctx.fillRect(0, 0, outW, headerH);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(titleText, outW / 2, headerH / 2);

      const dataUrl = outCanvas.toDataURL('image/jpeg', 0.82);

      // ユーザー画面のカメラ表示を即座に復元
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
