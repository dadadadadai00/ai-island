// ============================================================================
// 【新土台 7/9：ai_camera.js】
// ・キャラ視点カメラ（world.js）の画角・目線・ズーム仕様を完全維持
// ・AI視点カメラ：撮影時のみ人間用3Dラベルを非表示にし、前方180°(左/正面/右)＋真上・真下を生成
// ・プレビュー表記は相対方向のみ（東西南北なし・将来のVision生画像送信にも対応）
// ============================================================================
(function initAiCameraModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state) return;

  const HEIGHT_RANK_MAP = { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 };
  const WIDTH_RANK_MAP  = { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 };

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

  function getSpringBottomOffset() { return 0; }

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

  function getSafeEyePosition(rx, ry, rz) {
    return { eyeX: rx, eyeY: ry + getSafeRobotEyeHeight(), eyeZ: rz };
  }

  function getFaceLookOffsets(sizeKey, posture) {
    const { hRank } = getBodyRanks(sizeKey, null);
    const p = posture || ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.posture : 'stand');
    let pitch;
    if (p === 'crawl' || p === 'swim' || p === 'dive') pitch = -0.03 - (hRank - 1) * 0.012;
    else if (p === 'sit') pitch = -0.04 - (hRank - 1) * 0.020;
    else pitch = -0.04 - (hRank - 1) * 0.030;
    return { yawOff: 0, pitch, tag: '' };
  }

  function getUnifiedFpvBaseVFov(srcAspect, posture, sizeKey, bodyKey) {
    const asp = (Number.isFinite(srcAspect) && srcAspect > 0.1)
      ? srcAspect
      : (window.innerWidth / Math.max(1, window.innerHeight));
    const p = posture || ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.posture : 'stand');
    const { hRank, wRank } = getBodyRanks(sizeKey, bodyKey);
    const portraitBoost = asp < 0.75 ? 6 : 0;
    const widthBoost = (wRank - 1) * 3.5;
    const heightBalance = (hRank - 1) * 0.5;

    if (p === 'crawl') {
      return Math.max(76, Math.min(106, 80 + widthBoost + heightBalance + portraitBoost * 0.6));
    }
    return Math.max(102, Math.min(128, 108 + widthBoost + heightBalance + portraitBoost));
  }

  function getFpvZoomBounds() {
    return { min: 0.45, defaultZoom: 1.0, max: 1.0 };
  }

  function rotToShortDirName(rot) {
    const x = Math.sin(rot), z = Math.cos(rot);
    const dirs = [
      { name: '北', x: 0, z: -1 },
      { name: '北東', x: 0.7071, z: -0.7071 },
      { name: '東', x: 1, z: 0 },
      { name: '南東', x: 0.7071, z: 0.7071 },
      { name: '南', x: 0, z: 1 },
      { name: '南西', x: -0.7071, z: 0.7071 },
      { name: '西', x: -1, z: 0 },
      { name: '北西', x: -0.7071, z: -0.7071 }
    ];
    let best = dirs[0], maxDot = -99;
    dirs.forEach(d => {
      const dot = d.x * x + d.z * z;
      if (dot > maxDot) { maxDot = dot; best = d; }
    });
    return best.name;
  }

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

  function calcCropRect(srcW, srcH, targetAspect) {
    const srcAspect = srcW / Math.max(1, srcH);
    let cropX = 0, cropY = 0, cropW = srcW, cropH = srcH;
    if (srcAspect > targetAspect) {
      cropW = Math.max(1, Math.round(srcH * targetAspect));
      cropX = Math.floor((srcW - cropW) / 2);
    } else {
      cropH = Math.max(1, Math.round(srcW / targetAspect));
      cropY = Math.floor((srcH - cropH) / 2);
    }
    return { cropX, cropY, cropW, cropH, srcAspect };
  }

  function calcVFovDegForHFov(halfHFovRad, srcAspect, panelAspect) {
    const effAspect = Math.min(srcAspect, panelAspect);
    const vFovRad = 2 * Math.atan(Math.tan(halfHFovRad) / Math.max(0.1, effAspect));
    return Math.max(25, Math.min(135, (vFovRad * 180) / Math.PI));
  }

  // AI視点撮影（前方180°＋将来用 真上・真下プレビュー／人間用3Dラベル非表示）
  function capturePanorama(options = {}) {
    if (typeof renderer === 'undefined' || typeof scene === 'undefined' || !aiPanoramaCam) return null;

    const useLogicalPos = Boolean(options.useLogicalPos);
    const hideHumanLabels = options.hideHumanLabels !== false;
    const includeTopBottom = options.includeTopBottom !== false;
    const showLabels = options.showLabels !== false;

    const prevRobotVisible = (typeof robotGroup !== 'undefined') ? robotGroup.visible : true;

    try {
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

      if (typeof robotGroup !== 'undefined') robotGroup.visible = false;
      if (hideHumanLabels && typeof window.setHumanLabelsVisible === 'function') {
        window.setHumanLabelsVisible(false);
      }

      const eye = getSafeEyePosition(rx, ry, rz);
      if (typeof updateTransparencyAndOcclusion === 'function') {
        updateTransparencyAndOcclusion('robot_fpv', { x: eye.eyeX, y: eye.eyeY, z: eye.eyeZ }, rx, ry, rz, gridY);
      }

      const panelW = 240;
      const panelH = 220;
      const outW = panelW * 3; // 720
      const headerH = showLabels ? 26 : 0;
      const tbH = includeTopBottom ? 176 : 0;
      const tbGap = includeTopBottom ? 4 : 0;
      const outH = headerH + panelH + tbGap + tbH;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const ctx = outCanvas.getContext('2d');
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, outW, outH);

      // --- 上段：前方180°（左60° / 正面60° / 右60°） ---
      const frontAspect = panelW / panelH;
      const fc = calcCropRect(srcW, srcH, frontAspect);
      aiPanoramaCam.up.set(0, 1, 0);
      aiPanoramaCam.fov = calcVFovDegForHFov(Math.PI / 6, fc.srcAspect, frontAspect);
      aiPanoramaCam.aspect = fc.srcAspect;
      aiPanoramaCam.updateProjectionMatrix();

      const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
      const frontPanels = [
        { yaw: baseRot + Math.PI / 3, label: '左60°' },
        { yaw: baseRot,               label: '正面60°' },
        { yaw: baseRot - Math.PI / 3, label: '右60°' }
      ];

      frontPanels.forEach((p, idx) => {
        const lx = Math.sin(p.yaw), lz = Math.cos(p.yaw);
        aiPanoramaCam.position.set(eye.eyeX, eye.eyeY, eye.eyeZ);
        aiPanoramaCam.lookAt(eye.eyeX + 20 * cosP * lx, eye.eyeY + 20 * sinP, eye.eyeZ + 20 * cosP * lz);
        renderer.render(scene, aiPanoramaCam);
        ctx.drawImage(renderer.domElement, fc.cropX, fc.cropY, fc.cropW, fc.cropH, idx * panelW, headerH, panelW, panelH);

        if (showLabels) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.fillRect(idx * panelW + 6, headerH + panelH - 22, panelW - 12, 17);
          ctx.fillStyle = '#e0f2fe';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(p.label, idx * panelW + panelW * 0.5, headerH + panelH - 13);
        }
      });

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 2;
      [panelW, panelW * 2].forEach(bx => {
        ctx.beginPath();
        ctx.moveTo(bx, headerH);
        ctx.lineTo(bx, headerH + panelH);
        ctx.stroke();
      });

      // --- 下段（将来用）：真上・真下（左右反転しないようup軸を正面基準へ設定） ---
      if (includeTopBottom) {
        const tbW = outW / 2; // 360
        const tbY = headerH + panelH + tbGap;
        const tbAspect = tbW / tbH;
        const tc = calcCropRect(srcW, srcH, tbAspect);
        aiPanoramaCam.fov = calcVFovDegForHFov(Math.PI / 4, tc.srcAspect, tbAspect); // 横90°相当
        aiPanoramaCam.aspect = tc.srcAspect;
        aiPanoramaCam.updateProjectionMatrix();

        const fwdX = Math.sin(baseRot);
        const fwdZ = Math.cos(baseRot);

        // 真上：頭を後ろへ傾けた自然な向き（up = -forward）
        aiPanoramaCam.up.set(-fwdX, 0, -fwdZ);
        aiPanoramaCam.position.set(eye.eyeX, eye.eyeY, eye.eyeZ);
        aiPanoramaCam.lookAt(eye.eyeX, eye.eyeY + 20, eye.eyeZ);
        renderer.render(scene, aiPanoramaCam);
        ctx.drawImage(renderer.domElement, tc.cropX, tc.cropY, tc.cropW, tc.cropH, 0, tbY, tbW, tbH);

        // 真下：頭を前へ傾けた自然な向き（up = +forward）
        aiPanoramaCam.up.set(fwdX, 0, fwdZ);
        aiPanoramaCam.position.set(eye.eyeX, eye.eyeY, eye.eyeZ);
        aiPanoramaCam.lookAt(eye.eyeX, eye.eyeY - 20, eye.eyeZ);
        renderer.render(scene, aiPanoramaCam);
        ctx.drawImage(renderer.domElement, tc.cropX, tc.cropY, tc.cropW, tc.cropH, tbW, tbY, tbW, tbH);

        aiPanoramaCam.up.set(0, 1, 0);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tbW, tbY);
        ctx.lineTo(tbW, tbY + tbH);
        ctx.stroke();

        if (showLabels) {
          ['真上（頭上・空）', '真下（足元・地面）'].forEach((lbl, idx) => {
            ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
            ctx.fillRect(idx * tbW + 8, tbY + tbH - 22, tbW - 16, 17);
            ctx.fillStyle = '#fef08a';
            ctx.font = 'bold 11px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(lbl, idx * tbW + tbW * 0.5, tbY + tbH - 13);
          });
        }
      }

      if (showLabels) {
        const { sLabel, bLabel } = getBodyRanks();
        ctx.fillStyle = '#0c4a6e';
        ctx.fillRect(0, 0, outW, headerH);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`AI視点プレビュー（前方180°＋真上・真下 ／ ${sLabel}×${bLabel}）`, outW / 2, headerH / 2);
      }

      return outCanvas.toDataURL('image/jpeg', 0.80);
    } catch (e) {
      console.warn('capturePanorama error:', e);
      return null;
    } finally {
      if (aiPanoramaCam) aiPanoramaCam.up.set(0, 1, 0);
      if (hideHumanLabels && typeof window.setHumanLabelsVisible === 'function') {
        window.setHumanLabelsVisible(true);
      }
      if (typeof robotGroup !== 'undefined') robotGroup.visible = prevRobotVisible;
      if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
      if (typeof activeCamera !== 'undefined' && typeof renderer !== 'undefined' && typeof scene !== 'undefined') {
        renderer.render(scene, activeCamera);
      }
    }
  }

  // 互換ラッパー
  function captureRobotFirstPersonImage(isMoving = false, useLogicalPos = false) {
    return capturePanorama({ useLogicalPos, hideHumanLabels: true, includeTopBottom: true, showLabels: true });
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
    capturePanorama,
    captureRobotFirstPersonImage
  };
})();
