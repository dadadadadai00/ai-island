// ============================================================================
// 【新土台 5/6：world.js】
// ・Three.js 3D空間描画（VoxelWorld単一配列ベース）
// ・初期正面1×1×1看板（BLOCK.SIGN）の3Dモデル描画＆確認後の消滅連動
// ・交換所（西端）／保管庫（東端）／1×1×1設置湧き水／地中宝石／ドロップ品描画
// ・キャラ2形態（boxサイコロ箱型 / stick 3D骨組み）＋5×5体格＋20種モーション＆移動補間
// ・3カメラ（地上全体・地下全体・キャラ視点FPV）＋体格連動FOV／目線高さ＋タッチ操作
// ・上部6ゲージUI更新（ゾーン機能ON/OFF連動・危険点滅・ダメージフラッシュ）
// ============================================================================
let scene, camera, renderer;
let terrainGroup, itemsGroup, facilityGroup, robotGroup;
let seaMesh, starsMesh, ambientLight, dirLight;
let sharedBulbMat = null;

let cameraMode = 'ground'; // 'ground' | 'ug' | 'fpv'
let cameraDirty = true;
let isDragging = false;
const activePointers = new Map();

const orbitState = {
  ground: { yaw: 0.52, pitch: 0.66, dist: 7.4, targetY: 0.1 },
  ug:     { yaw: 0.62, pitch: 0.48, dist: 9.2, targetY: -2.4 }
};
const fpvLookOffset = { yaw: 0, pitch: -0.14 };

let lastPinchDist = 0;
let lastSinglePos = { x: 0, y: 0 };

// キャラ3Dリグ参照
let robotBoxRoot = null;
let robotStickRoot = null;
let boxParts = {};
let stickParts = {};
let splashParticles = [];

// ターンモーション再生状態
const turnAnim = {
  active: false,
  steps: [],
  stepIdx: 0,
  stepT: 0,
  fromPos: { x: 0, y: 0, z: 0 },
  toPos: { x: 0, y: 0, z: 0 },
  fromRot: Math.PI,
  toRot: Math.PI,
  finalEmotion: 'normal',
  holdUntil: 0,
  keepEmotion: false
};

// 共通ジオメトリ・マテリアルキャッシュ
const sharedBoxGeo = new THREE.BoxGeometry(0.20, 0.20, 0.20);
const sharedLooseGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
const sharedGemGeo = new THREE.OctahedronGeometry(0.095, 0);
const voxelMaterials = {};

function getVoxelMaterial(blockId) {
  if (voxelMaterials[blockId]) return voxelMaterials[blockId];
  const VW = window.VoxelWorld;
  const B = VW.CONST.BLOCK;
  const hex = VW.CONST.BLOCK_COLOR[blockId] || 0xd4a373;
  if (blockId === B.GEM) {
    voxelMaterials[blockId] = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: 0xa21caf,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.35
    });
  } else {
    voxelMaterials[blockId] = new THREE.MeshLambertMaterial({ color: hex });
  }
  return voxelMaterials[blockId];
}

// ============================================================================
// 【テキストボード・木製看板テクスチャ生成】
// ============================================================================
function createCanvasSprite(lines, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = opts.width || 384;
  canvas.height = opts.height || 140;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = opts.bg || 'rgba(255,255,255,0.94)';
  ctx.strokeStyle = opts.border || '#f59e0b';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 22);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const stepY = (canvas.height - 28) / Math.max(1, lines.length);
  lines.forEach((line, idx) => {
    ctx.fillStyle = (idx === 0) ? (opts.titleColor || '#92400e') : (opts.subColor || '#1e293b');
    ctx.font = (idx === 0) ? '900 32px sans-serif' : '800 25px sans-serif';
    ctx.fillText(line, canvas.width / 2, 18 + stepY * (idx + 0.5));
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(opts.scaleX || 1.35, opts.scaleY || 0.48, 1);
  return sp;
}

function createSignFaceTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(0, 0, 128, 96);
  ctx.strokeStyle = '#92400e';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 120, 88);

  // 看板上の「！」と横罫線（文字内容は読んだときに伝わる演出）
  ctx.fillStyle = '#b45309';
  ctx.font = '900 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', 28, 48);

  ctx.fillStyle = '#78350f';
  ctx.fillRect(50, 24, 58, 8);
  ctx.fillRect(50, 44, 52, 8);
  ctx.fillRect(50, 64, 44, 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

let cachedSignFaceTex = null;

function buildSignMesh(wx, baseY, wz) {
  const g = new THREE.Group();
  g.position.set(wx, baseY, wz);

  const woodDarkMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
  const woodBoardMat = new THREE.MeshLambertMaterial({ color: 0xd97706 });
  if (!cachedSignFaceTex) cachedSignFaceTex = createSignFaceTexture();
  const faceMat = new THREE.MeshBasicMaterial({ map: cachedSignFaceTex });

  // 1×1×1（0.20×0.20×0.20）内に収まる立て看板
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.036), woodDarkMat);
  post.position.set(0, 0.055, 0);
  g.add(post);

  const board = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.115, 0.03), woodBoardMat);
  board.position.set(0, 0.135, 0);
  g.add(board);

  // 表（南：キャラ側）と裏（北）に文字面を貼る
  const frontFace = new THREE.Mesh(new THREE.PlaneGeometry(0.145, 0.092), faceMat);
  frontFace.position.set(0, 0.135, 0.016);
  g.add(frontFace);

  const backFace = new THREE.Mesh(new THREE.PlaneGeometry(0.145, 0.092), faceMat);
  backFace.position.set(0, 0.135, -0.016);
  backFace.rotation.y = Math.PI;
  g.add(backFace);

  return g;
}

// ============================================================================
// 【シーン初期化】
// ============================================================================
function initThreeScene() {
  const container = document.getElementById('canvas-container');
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0f1d36);

  camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.04, 160);

  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  ambientLight = new THREE.AmbientLight(0xffffff, 0.72);
  scene.add(ambientLight);

  dirLight = new THREE.DirectionalLight(0xfffbeb, 0.78);
  dirLight.position.set(7, 13, 8);
  scene.add(dirLight);

  // 星空
  const starPos = [];
  for (let i = 0; i < 420; i++) {
    const r = 42 + Math.random() * 22;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    starPos.push(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  starsMesh = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xf8fafc, size: 0.22, transparent: true, opacity: 0.7 }));
  scene.add(starsMesh);

  // 海面（島の周囲＋外洋）
  const seaGeo = new THREE.PlaneGeometry(9.4, 9.4);
  const seaMat = new THREE.MeshLambertMaterial({ color: 0x0284c7, transparent: true, opacity: 0.72, side: THREE.DoubleSide });
  seaMesh = new THREE.Mesh(seaGeo, seaMat);
  seaMesh.rotation.x = -Math.PI / 2;
  seaMesh.position.set(0, -0.40, 0);
  scene.add(seaMesh);

  terrainGroup = new THREE.Group();
  facilityGroup = new THREE.Group();
  itemsGroup = new THREE.Group();
  robotGroup = new THREE.Group();
  scene.add(terrainGroup);
  scene.add(facilityGroup);
  scene.add(itemsGroup);
  scene.add(robotGroup);

  buildRobotModels();

  // ActionEngine の状態ロード
  if (window.ActionEngine && typeof window.ActionEngine.loadState === 'function') {
    window.ActionEngine.loadState();
  }

  rebuildTerrainAndItems();
  syncRobot3DPosition(true);
  applyRobotBulbColor();
  updateEnvironmentAndUI();
  bindUIAndPointerEvents();

  window.addEventListener('resize', () => {
    if (!camera || !renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    cameraDirty = true;
  });

  requestAnimationFrame(animateLoop);
}

// ============================================================================
// 【ロボット3Dモデル構築（boxサイコロ箱型 / stick 3D骨組み）】
// ============================================================================
function buildRobotModels() {
  sharedBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xfacc15,
    emissiveIntensity: 0.45
  });

  // 1. サイコロ箱型（box）
  robotBoxRoot = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x0f172a });
  const limbMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.16), bodyMat);
  body.position.set(0, 0.11, 0);
  robotBoxRoot.add(body);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.02), darkMat);
  visor.position.set(0, 0.13, 0.082);
  robotBoxRoot.add(visor);

  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.01), eyeMat);
  eyeL.position.set(-0.036, 0.13, 0.094);
  robotBoxRoot.add(eyeL);

  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.01), eyeMat);
  eyeR.position.set(0.036, 0.13, 0.094);
  robotBoxRoot.add(eyeR);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 12), sharedBulbMat);
  bulb.position.set(0, 0.21, 0);
  robotBoxRoot.add(bulb);

  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.09, 0.038), limbMat);
  armL.position.set(-0.11, 0.10, 0);
  robotBoxRoot.add(armL);

  const armR = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.09, 0.038), limbMat);
  armR.position.set(0.11, 0.10, 0);
  robotBoxRoot.add(armR);

  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.06), darkMat);
  legL.position.set(-0.045, 0.025, 0);
  robotBoxRoot.add(legL);

  const legR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.06), darkMat);
  legR.position.set(0.045, 0.025, 0);
  robotBoxRoot.add(legR);

  boxParts = { body, armL, armR, legL, legR, bulb };
  robotGroup.add(robotBoxRoot);

  // 2. 3D骨組み（stick：◯関節と線）
  robotStickRoot = new THREE.Group();
  const jointMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });
  const boneMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
  const jGeo = new THREE.SphereGeometry(0.022, 10, 10);

  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.09, 0);
  robotStickRoot.add(pelvis);

  const torso = new THREE.Group();
  pelvis.add(torso);
  const spineMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.08, 8), boneMat);
  spineMesh.position.set(0, 0.04, 0);
  torso.add(spineMesh);

  const head = new THREE.Group();
  head.position.set(0, 0.095, 0);
  torso.add(head);
  const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 12), jointMat);
  head.add(headSphere);
  const stickBulb = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 10), sharedBulbMat);
  stickBulb.position.set(0, 0.052, 0);
  head.add(stickBulb);

  const makeArm = (side) => {
    const sh = new THREE.Group();
    sh.position.set(side * 0.045, 0.075, 0);
    torso.add(sh);
    sh.add(new THREE.Mesh(jGeo, jointMat));
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.05, 8), boneMat);
    upper.position.set(0, -0.025, 0);
    sh.add(upper);

    const el = new THREE.Group();
    el.position.set(0, -0.05, 0);
    sh.add(el);
    el.add(new THREE.Mesh(jGeo, jointMat));
    const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.048, 8), boneMat);
    lower.position.set(0, -0.024, 0);
    el.add(lower);
    return { sh, el };
  };

  const makeLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.028, 0, 0);
    pelvis.add(hip);
    hip.add(new THREE.Mesh(jGeo, jointMat));
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.045, 8), boneMat);
    thigh.position.set(0, -0.0225, 0);
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.045, 0);
    hip.add(knee);
    knee.add(new THREE.Mesh(jGeo, jointMat));
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.045, 8), boneMat);
    shin.position.set(0, -0.0225, 0);
    knee.add(shin);
    return { hip, knee };
  };

  const armLStick = makeArm(-1);
  const armRStick = makeArm(1);
  const legLStick = makeLeg(-1);
  const legRStick = makeLeg(1);

  stickParts = {
    pelvis, torso, head,
    shL: armLStick.sh, elL: armLStick.el,
    shR: armRStick.sh, elR: armRStick.el,
    hipL: legLStick.hip, kneeL: legLStick.knee,
    hipR: legRStick.hip, kneeR: legRStick.knee
  };
  robotGroup.add(robotStickRoot);
}

// ============================================================================
// 【地形・施設・看板・湧き水・アイテム再構築】
// ============================================================================
function clearGroup(grp) {
  if (!grp) return;
  while (grp.children.length > 0) {
    const ch = grp.children[0];
    grp.remove(ch);
  }
}

function rebuildTerrainAndItems() {
  const VW = window.VoxelWorld;
  if (!VW || !terrainGroup || !facilityGroup || !itemsGroup) return;
  const B = VW.CONST.BLOCK;
  const SUB = VW.CONST.SUB_SIZE;

  clearGroup(terrainGroup);
  clearGroup(facilityGroup);
  clearGroup(itemsGroup);

  // 1. 露出ボクセルをブロック種別ごとに InstancedMesh で高速描画
  const buckets = {};
  VW.forEachExposedVoxel((x, y, z, id, wx, wy, wz) => {
    if (!buckets[id]) buckets[id] = [];
    buckets[id].push({ wx, wy, wz });
  });

  const dummy = new THREE.Object3D();
  Object.keys(buckets).forEach(k => {
    const id = Number(k);
    const list = buckets[id];
    if (!list.length) return;
    const geo = (id === B.GEM) ? sharedGemGeo : (id === B.LOOSE_SOIL ? sharedLooseGeo : sharedBoxGeo);
    const mat = getVoxelMaterial(id);
    const inst = new THREE.InstancedMesh(geo, mat, list.length);
    for (let i = 0; i < list.length; i++) {
      dummy.position.set(list[i].wx, list[i].wy, list[i].wz);
      dummy.rotation.set(0, id === B.GEM ? 0.5 : 0, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    terrainGroup.add(inst);
  });

  // 2. 交換所（西端）
  const ex = VW.EXCHANGE_SPOT;
  const exRect = VW.getFootprintRect(ex.x, ex.z, ex.wRank);
  const exW = ex.wRank * SUB;
  const exH = ex.roofH * SUB;
  const exMesh = new THREE.Mesh(
    new THREE.BoxGeometry(exW, exH, exW),
    new THREE.MeshLambertMaterial({ color: 0xd97706 })
  );
  exMesh.position.set(exRect.centerWX, ex.baseY * SUB + exH * 0.5, exRect.centerWZ);
  facilityGroup.add(exMesh);

  const exTop = new THREE.Mesh(
    new THREE.BoxGeometry(exW + 0.04, 0.05, exW + 0.04),
    new THREE.MeshLambertMaterial({ color: 0xfef3c7 })
  );
  exTop.position.set(exRect.centerWX, ex.baseY * SUB + exH + 0.025, exRect.centerWZ);
  facilityGroup.add(exTop);

  // カウンター上の水ペットボトル＆おにぎり飾り
  const bottleDeco = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.032, 0.11, 10),
    new THREE.MeshLambertMaterial({ color: 0x38bdf8 })
  );
  bottleDeco.position.set(exRect.centerWX - 0.08, ex.baseY * SUB + exH + 0.10, exRect.centerWZ);
  facilityGroup.add(bottleDeco);

  const onigiriDeco = new THREE.Mesh(
    new THREE.ConeGeometry(0.05, 0.09, 3),
    new THREE.MeshLambertMaterial({ color: 0xf8fafc })
  );
  onigiriDeco.position.set(exRect.centerWX + 0.08, ex.baseY * SUB + exH + 0.09, exRect.centerWZ);
  facilityGroup.add(onigiriDeco);

  const depSoil = (window.ActionEngine && window.ActionEngine.state) ? (window.ActionEngine.state.exchangeSoilDeposited || 0) : 0;
  const exSprite = createCanvasSprite(
    [`🏪 交換所 (土${depSoil}/${ex.needSoil})`, '💧🍙:土5 / ⛲:💎1'],
    { border: '#f59e0b', titleColor: '#b45309' }
  );
  exSprite.position.set(exRect.centerWX, ex.baseY * SUB + exH + 0.48, exRect.centerWZ);
  facilityGroup.add(exSprite);

  // 3. 保管庫（東端）
  const stSpot = VW.STORAGE_SPOT;
  const stRect = VW.getFootprintRect(stSpot.x, stSpot.z, stSpot.wRank);
  const stW = stSpot.wRank * SUB;
  const stH = stSpot.roofH * SUB;
  const stMesh = new THREE.Mesh(
    new THREE.BoxGeometry(stW, stH, stW),
    new THREE.MeshLambertMaterial({ color: 0x475569 })
  );
  stMesh.position.set(stRect.centerWX, stSpot.baseY * SUB + stH * 0.5, stRect.centerWZ);
  facilityGroup.add(stMesh);

  const stLid = new THREE.Mesh(
    new THREE.BoxGeometry(stW + 0.04, 0.06, stW + 0.04),
    new THREE.MeshLambertMaterial({ color: 0x94a3b8 })
  );
  stLid.position.set(stRect.centerWX, stSpot.baseY * SUB + stH + 0.03, stRect.centerWZ);
  facilityGroup.add(stLid);

  const stSoil = (window.ActionEngine && window.ActionEngine.state?.storage) ? (window.ActionEngine.state.storage.soil || 0) : 0;
  const stGem  = (window.ActionEngine && window.ActionEngine.state?.storage) ? (window.ActionEngine.state.storage.gem || 0) : 0;
  const stSprite = createCanvasSprite(
    ['📦 保管庫 (無限)', `🟫:${stSoil}  💎:${stGem}`],
    { border: '#64748b', titleColor: '#1e293b' }
  );
  stSprite.position.set(stRect.centerWX, stSpot.baseY * SUB + stH + 0.48, stRect.centerWZ);
  facilityGroup.add(stSprite);

  // 4. 初期1×1×1看板（確認すると消滅）
  const signPos = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
  if (signPos) {
    const signMesh = buildSignMesh(
      VW.voxelToWorldX(signPos.x),
      signPos.y * SUB,
      VW.voxelToWorldZ(signPos.z)
    );
    facilityGroup.add(signMesh);
  }

  // 5. 1×1×1設置型湧き水
  const springMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.82 });
  const springTopMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
  VW.getPlacedSprings().forEach(sp => {
    const wx = VW.voxelToWorldX(sp.x);
    const wy = sp.y * SUB + 0.10;
    const wz = VW.voxelToWorldZ(sp.z);
    const box = new THREE.Mesh(sharedBoxGeo, springMat);
    box.position.set(wx, wy, wz);
    facilityGroup.add(box);

    const rim = new THREE.Mesh(new THREE.RingGeometry(0.035, 0.075, 16), springTopMat);
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(wx, sp.y * SUB + 0.205, wz);
    facilityGroup.add(rim);
  });

  // 6. 地面に置かれたアイテム（ドロップ品）
  (VW.items || []).forEach(it => {
    if (!it || it.count <= 0) return;
    const wx = VW.voxelToWorldX(it.x);
    const wy = it.y * SUB + 0.06;
    const wz = VW.voxelToWorldZ(it.z);
    let mesh;
    if (it.id === 'water_bottle') {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.10, 8), new THREE.MeshLambertMaterial({ color: 0x0ea5e9 }));
    } else if (it.id === 'onigiri') {
      mesh = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.09, 3), new THREE.MeshLambertMaterial({ color: 0xffffff }));
    } else if (it.id === 'gem') {
      mesh = new THREE.Mesh(sharedGemGeo, getVoxelMaterial(B.GEM));
    } else if (it.id === 'spring_item') {
      mesh = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), new THREE.MeshLambertMaterial({ color: 0x38bdf8 }));
    } else {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), new THREE.MeshLambertMaterial({ color: 0xf59e0b }));
    }
    mesh.position.set(wx, wy, wz);
    itemsGroup.add(mesh);
  });
}

// ============================================================================
// 【ロボット位置・体格同期＆ターンアニメーション】
// ============================================================================
function getRobotTargetWorldPos(posObj = null) {
  const VW = window.VoxelWorld;
  const p = posObj || (ROBOT && ROBOT.pos) || { x: 2, y: 0, z: 2 };
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const rect = VW.getFootprintRect(p.x, p.z, bSpec.reqWidth);
  const subY = (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.inWater && !posObj)
    ? (VW.CONST.SEA_SURFACE_Y - (window.ActionEngine.state.diveDepth || 0))
    : p.y;
  return { x: rect.centerWX, y: subY * VW.CONST.SUB_SIZE, z: rect.centerWZ };
}

function applyRobotBodyScale() {
  if (!robotGroup || !ROBOT) return;
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const isCrawl = (ROBOT.posture === 'crawl');

  const sy = (sSpec.subH * (isCrawl ? 0.65 : 1.0));
  const sx = bSpec.reqWidth * 0.92;
  const sz = bSpec.reqWidth * 0.92;
  robotGroup.scale.set(sx, sy, sz);

  if (robotBoxRoot) robotBoxRoot.visible = (ROBOT.rigType !== 'stick');
  if (robotStickRoot) robotStickRoot.visible = (ROBOT.rigType === 'stick');
}

function syncRobot3DPosition(immediate = false) {
  if (!robotGroup || !ROBOT) return;
  applyRobotBodyScale();
  const wp = getRobotTargetWorldPos();
  if (immediate || !turnAnim.active) {
    robotGroup.position.set(wp.x, wp.y, wp.z);
    robotGroup.rotation.y = Number.isFinite(ROBOT.rotY) ? ROBOT.rotY : Math.PI;
  }
  updateAllCamerasTransform();
}

function spawnWaterSplash(wx, wy, wz) {
  const mat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.9 });
  const geo = new THREE.SphereGeometry(0.035, 6, 6);
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(wx, wy + 0.04, wz);
    const ang = (Math.PI * 2 * i) / 8;
    scene.add(m);
    splashParticles.push({
      mesh: m,
      vx: Math.cos(ang) * 0.018,
      vy: 0.035 + Math.random() * 0.02,
      vz: Math.sin(ang) * 0.018,
      life: 1.0
    });
  }
}

window.playRobotTurnMotion = function(opts = {}) {
  const steps = Array.isArray(opts.stepPath) ? opts.stepPath : [];
  turnAnim.finalEmotion = opts.finalEmotion || 'normal';
  turnAnim.keepEmotion = Boolean(opts.keepEmotion);
  turnAnim.holdUntil = performance.now() + (Number(opts.holdMs) || 4500);
  ROBOT.emotion = turnAnim.finalEmotion;
  applyRobotBulbColor();

  if (!steps.length) {
    turnAnim.active = false;
    syncRobot3DPosition(true);
    return;
  }

  turnAnim.active = true;
  turnAnim.steps = steps;
  turnAnim.stepIdx = 0;
  turnAnim.stepT = 0;
  turnAnim.fromPos = { x: robotGroup.position.x, y: robotGroup.position.y, z: robotGroup.position.z };
  turnAnim.fromRot = robotGroup.rotation.y;
  const first = steps[0];
  turnAnim.toPos = getRobotTargetWorldPos({ x: first.x, y: first.y, z: first.z });
  turnAnim.toRot = Number.isFinite(first.rotY) ? first.rotY : ROBOT.rotY;
};

// ============================================================================
// 【カメラ管理（地上全体・地下全体・キャラ視点FPV）】
// ============================================================================
function getRobotFpvCameraParams() {
  const VW = window.VoxelWorld;
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const hRank = sSpec.subH || 1;
  const wRank = bSpec.reqWidth || 1;
  const isCrawl = (ROBOT.posture === 'crawl');
  const effH = isCrawl ? Math.max(1, sSpec.crawlH) : hRank;

  const eyeHeight = (effH * VW.CONST.SUB_SIZE) * 0.85 + 0.04;
  const fov = 56 + (wRank - 1) * 7.5;
  const basePitch = -0.06 - (hRank - 1) * 0.055;
  return { eyeHeight, fov, basePitch, hRank, wRank };
}
window.getRobotFpvCameraParams = getRobotFpvCameraParams;

function updateAllCamerasTransform() {
  if (!camera || !robotGroup) return;

  if (cameraMode === 'fpv') {
    const p = getRobotFpvCameraParams();
    if (Math.abs(camera.fov - p.fov) > 0.2) {
      camera.fov = p.fov;
      camera.updateProjectionMatrix();
    }
    const rotY = robotGroup.rotation.y + fpvLookOffset.yaw;
    const pitch = Math.max(-1.15, Math.min(0.85, p.basePitch + fpvLookOffset.pitch));
    const eyeX = robotGroup.position.x;
    const eyeY = robotGroup.position.y + p.eyeHeight;
    const eyeZ = robotGroup.position.z;

    // キャラ自身の少し後ろ（最大の引き）から視界を一致させる
    const backDist = 0.06 + (p.hRank - 1) * 0.02;
    camera.position.set(
      eyeX - Math.sin(rotY) * backDist,
      eyeY + 0.03,
      eyeZ - Math.cos(rotY) * backDist
    );
    const lookX = eyeX + Math.sin(rotY) * Math.cos(pitch) * 3.0;
    const lookY = eyeY + Math.sin(pitch) * 3.0;
    const lookZ = eyeZ + Math.cos(rotY) * Math.cos(pitch) * 3.0;
    camera.lookAt(lookX, lookY, lookZ);
    robotGroup.visible = false;
  } else {
    if (Math.abs(camera.fov - 48) > 0.2) {
      camera.fov = 48;
      camera.updateProjectionMatrix();
    }
    robotGroup.visible = true;
    const st = (cameraMode === 'ug') ? orbitState.ug : orbitState.ground;
    const cx = 0;
    const cy = st.targetY;
    const cz = 0;
    const horiz = st.dist * Math.cos(st.pitch);
    camera.position.set(
      cx + Math.sin(st.yaw) * horiz,
      cy + Math.sin(st.pitch) * st.dist,
      cz + Math.cos(st.yaw) * horiz
    );
    camera.lookAt(cx, cy, cz);
  }
  cameraDirty = false;
}

function setCameraMode(mode) {
  cameraMode = (mode === 'ug' || mode === 'fpv') ? mode : 'ground';
  if (cameraMode === 'fpv') {
    fpvLookOffset.yaw = 0;
    fpvLookOffset.pitch = 0;
  }
  const mapBtn = {
    ground: document.getElementById('cam-ground-btn'),
    ug:     document.getElementById('cam-ug-btn'),
    fpv:    document.getElementById('cam-fpv-btn')
  };
  Object.keys(mapBtn).forEach(k => {
    if (mapBtn[k]) mapBtn[k].classList.toggle('cam-active', k === cameraMode);
  });
  cameraDirty = true;
  updateAllCamerasTransform();
}

// ============================================================================
// 【上部6ゲージUI＆時間帯空色更新（ゾーンON/OFF対応）】
// ============================================================================
window.triggerHealthDamageFlash = function() {
  const box = document.getElementById('gauge-box-health');
  if (!box) return;
  box.classList.remove('health-hit-flash');
  void box.offsetWidth;
  box.classList.add('health-hit-flash');
};

function updateEnvironmentAndUI() {
  const st = life.getState();
  const tp = getTimePeriodInfo(TIME_STEP);

  if (scene && scene.background) scene.background.setHex(tp.skyHex);
  if (starsMesh && starsMesh.material) starsMesh.material.opacity = tp.starOpacity;

  const setGauge = (key, val, isHealth = false, isFulfill = false) => {
    const v = Math.max(0, Math.min(100, Math.round(val)));
    const info = getGaugeStatusInfo(v);
    const valEl = document.getElementById(`val-${key}`);
    const stgEl = document.getElementById(`stg-${key}`);
    const barEl = document.getElementById(`bar-${key}`);
    const boxEl = document.getElementById(`gauge-box-${key}`);

    if (valEl) valEl.innerText = String(v);
    if (barEl) barEl.style.width = `${v}%`;
    if (stgEl) {
      stgEl.innerText = (isFulfill && st.isZone) ? '🔥ゾーン' : info.label;
    }
    if (boxEl) {
      boxEl.classList.toggle('zone-active', Boolean(isFulfill && st.isZone));
      boxEl.classList.toggle('danger-blink', Boolean(!isHealth && !isFulfill && info.isLow));
      boxEl.classList.toggle('health-danger-blink', Boolean(isHealth && info.isLow));
    }
  };

  setGauge('health', st.health, true, false);
  setGauge('thirst', st.thirst, false, false);
  setGauge('hunger', st.hunger, false, false);
  setGauge('energy', st.energy, false, false);
  setGauge('fulfillment', st.fulfillment, false, true);

  const expValEl = document.getElementById('val-exp');
  const expStgEl = document.getElementById('stg-exp');
  const expBarEl = document.getElementById('bar-exp');
  if (expValEl) expValEl.innerText = String(st.totalExp);
  if (expStgEl) expStgEl.innerText = `当日+${st.expToday}`;
  if (expBarEl) expBarEl.style.width = `${Math.min(100, st.totalExp % 100)}%`;

  const dayEl = document.getElementById('ui-days');
  const timeEl = document.getElementById('ui-time');
  if (dayEl) dayEl.innerText = `🌱 ${GAME_DAY}日目`;
  if (timeEl) timeEl.innerText = `${tp.label} ${TIME_STEP + 1}/${TURNS_PER_DAY}`;
}

// ============================================================================
// 【アニメーションループ】
// ============================================================================
function animateLoop(nowMs) {
  requestAnimationFrame(animateLoop);
  const tSec = nowMs * 0.001;

  // 1. ターンステップ補間
  if (turnAnim.active && turnAnim.steps.length > 0) {
    const curStep = turnAnim.steps[turnAnim.stepIdx];
    turnAnim.stepT += 0.075;
    const u = Math.min(1, turnAnim.stepT);
    const rx = turnAnim.fromPos.x + (turnAnim.toPos.x - turnAnim.fromPos.x) * u;
    const rz = turnAnim.fromPos.z + (turnAnim.toPos.z - turnAnim.fromPos.z) * u;
    const arcLift = (curStep.stepKind === 'jump_step' || curStep.stepKind === 'arc_fall' || curStep.stepKind === 'scramble_climb')
      ? Math.sin(u * Math.PI) * 0.18
      : Math.sin(u * Math.PI) * 0.04;
    const ry = turnAnim.fromPos.y + (turnAnim.toPos.y - turnAnim.fromPos.y) * u + arcLift;

    robotGroup.position.set(rx, ry, rz);
    robotGroup.rotation.y = turnAnim.toRot;
    cameraDirty = true;

    if (u >= 1) {
      if (curStep.splash) spawnWaterSplash(turnAnim.toPos.x, turnAnim.toPos.y, turnAnim.toPos.z);
      turnAnim.stepIdx++;
      if (turnAnim.stepIdx >= turnAnim.steps.length) {
        turnAnim.active = false;
        syncRobot3DPosition(true);
      } else {
        turnAnim.stepT = 0;
        turnAnim.fromPos = Object.assign({}, turnAnim.toPos);
        const nxt = turnAnim.steps[turnAnim.stepIdx];
        turnAnim.toPos = getRobotTargetWorldPos({ x: nxt.x, y: nxt.y, z: nxt.z });
        turnAnim.toRot = Number.isFinite(nxt.rotY) ? nxt.rotY : ROBOT.rotY;
      }
    }
  } else if (turnAnim.holdUntil > 0 && !turnAnim.keepEmotion && nowMs > turnAnim.holdUntil) {
    turnAnim.holdUntil = 0;
    ROBOT.emotion = 'normal';
    applyRobotBulbColor();
  }

  // 2. 20種モーション姿勢アニメ
  const pose = POSE_TABLE[ROBOT.emotion] || POSE_TABLE.normal;
  const wave = Math.sin(tSec * (pose.spd || 3.5));

  if (robotBoxRoot && robotBoxRoot.visible) {
    const bounceY = Math.max(0, wave) * Math.max(0, pose.bounce || 0) * 0.28;
    robotBoxRoot.position.y = bounceY;
    if (boxParts.armL) boxParts.armL.rotation.x = (pose.shLX || 0) * 0.35 + wave * 0.22;
    if (boxParts.armR) boxParts.armR.rotation.x = (pose.shRX || 0) * 0.35 - wave * 0.22;
  }

  if (robotStickRoot && robotStickRoot.visible && stickParts.torso) {
    stickParts.pelvis.position.y = 0.09 + Math.max(0, wave) * Math.max(0, pose.bounce || 0) * 0.25;
    stickParts.torso.rotation.x = pose.bodyX || 0;
    stickParts.head.rotation.x = pose.headX || 0;
    stickParts.shL.rotation.x = (pose.shLX || 0) + wave * 0.18;
    stickParts.shL.rotation.z = pose.shLZ || 0;
    stickParts.elL.rotation.x = pose.elLX || 0;
    stickParts.shR.rotation.x = (pose.shRX || 0) - wave * 0.18;
    stickParts.shR.rotation.z = pose.shRZ || 0;
    stickParts.elR.rotation.x = pose.elRX || 0;
    stickParts.hipL.rotation.x = (pose.hipX || 0) + wave * 0.12;
    stickParts.kneeL.rotation.x = pose.kneeX || 0;
    stickParts.hipR.rotation.x = (pose.hipX || 0) - wave * 0.12;
    stickParts.kneeR.rotation.x = pose.kneeX || 0;
  }

  // 3. 水しぶきパーティクル更新
  for (let i = splashParticles.length - 1; i >= 0; i--) {
    const p = splashParticles[i];
    p.mesh.position.x += p.vx;
    p.mesh.position.y += p.vy;
    p.mesh.position.z += p.vz;
    p.vy -= 0.0022;
    p.life -= 0.04;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      splashParticles.splice(i, 1);
    } else {
      p.mesh.material.opacity = p.life;
    }
  }

  if (cameraDirty || cameraMode === 'fpv') updateAllCamerasTransform();
  if (renderer && scene && camera) renderer.render(scene, camera);
}

// ============================================================================
// 【ボタン＆タッチ／ポインター操作】
// ============================================================================
function bindUIAndPointerEvents() {
  const elSettings = document.getElementById('btn-settings');
  if (elSettings) elSettings.onclick = () => openModal('modal-settings');

  const elDiary = document.getElementById('diary-btn');
  if (elDiary) elDiary.onclick = () => openModal('modal-diary');

  const elGround = document.getElementById('cam-ground-btn');
  if (elGround) elGround.onclick = () => setCameraMode('ground');

  const elUg = document.getElementById('cam-ug-btn');
  if (elUg) elUg.onclick = () => setCameraMode('ug');

  const elFpv = document.getElementById('cam-fpv-btn');
  if (elFpv) elFpv.onclick = () => setCameraMode('fpv');

  const elPlus = document.getElementById('plus-main-btn');
  const fanWrap = document.getElementById('fan-menu-wrapper');
  if (elPlus && fanWrap) {
    elPlus.onclick = (e) => {
      e.stopPropagation();
      fanWrap.classList.toggle('open');
    };
  }

  setCameraMode('ground');

  const dom = renderer.domElement;
  dom.addEventListener('pointerdown', (e) => {
    closeFanMenu();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      isDragging = true;
      lastSinglePos = { x: e.clientX, y: e.clientY };
    } else if (activePointers.size === 2) {
      isDragging = false;
      const pts = Array.from(activePointers.values());
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  });

  dom.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1 && isDragging) {
      const dx = e.clientX - lastSinglePos.x;
      const dy = e.clientY - lastSinglePos.y;
      lastSinglePos = { x: e.clientX, y: e.clientY };

      if (cameraMode === 'fpv') {
        fpvLookOffset.yaw -= dx * 0.006;
        fpvLookOffset.pitch = Math.max(-0.9, Math.min(0.8, fpvLookOffset.pitch - dy * 0.005));
      } else {
        const st = (cameraMode === 'ug') ? orbitState.ug : orbitState.ground;
        st.yaw -= dx * 0.007;
        st.pitch = Math.max(-0.25, Math.min(1.42, st.pitch + dy * 0.006));
      }
      cameraDirty = true;
    } else if (activePointers.size === 2 && cameraMode !== 'fpv') {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist > 0) {
        const st = (cameraMode === 'ug') ? orbitState.ug : orbitState.ground;
        st.dist = Math.max(2.6, Math.min(18.0, st.dist * (lastPinchDist / Math.max(1, dist))));
        cameraDirty = true;
      }
      lastPinchDist = dist;
    }
  });

  const endPtr = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = 0;
    if (activePointers.size === 0) isDragging = false;
  };
  dom.addEventListener('pointerup', endPtr);
  dom.addEventListener('pointercancel', endPtr);
  dom.addEventListener('pointerleave', endPtr);

  dom.addEventListener('wheel', (e) => {
    if (cameraMode === 'fpv') return;
    const st = (cameraMode === 'ug') ? orbitState.ug : orbitState.ground;
    st.dist = Math.max(2.6, Math.min(18.0, st.dist + e.deltaY * 0.004));
    cameraDirty = true;
  }, { passive: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initThreeScene);
} else {
  initThreeScene();
}
