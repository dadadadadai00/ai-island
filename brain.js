// ============================================================================
// 【コア①：20種モーション・5×5体格定義・新6ゲージ5段階管理・統合セーブ基盤】
// ・本番3D骨組みリグ（stickRigGroup）＆20種モーション定義を完全保持
// ・旧BAG / 未使用残骸 / 重複地面高さ計算を排除し、ActionEngineを単一情報源化
// ・ローカル＆Firestore統合セーブ／ロード／初期化（sky_time含む）
// ============================================================================
const DEFAULT_EXPRESSIONS = [
  { key: 'normal',   icon: '🙂', label: '通常',           bulb: 0xfacc15, words: '立つ、待つ、見守る、落ち着く、通常、階段' },
  { key: 'joy',      icon: '😆', label: '喜ぶ',           bulb: 0xf472b6, words: 'バンザイ、成功、リンゴ、食べた、嬉しい、ゾーン' },
  { key: 'anger',    icon: '😡', label: '怒る',           bulb: 0xef4444, words: '地団駄、つかえた、悔しい、プンプン、怒る' },
  { key: 'sad',      icon: '😭', label: '悲しむ',         bulb: 0x38bdf8, words: 'うなだれる、失敗、お腹すいた、しょんぼり、泣く' },
  { key: 'fun',      icon: '🎵', label: '楽しむ',         bulb: 0x34d399, words: 'ダンス、鼻歌、ごきげん、ステップ、踊る、遊ぶ' },
  { key: 'fear',     icon: '😰', label: '怖がる',         bulb: 0x8b5cf6, words: '後ずさり、ビクビク、高い崖、滝、怯える' },
  { key: 'shiver',   icon: '🥶', label: '震える',         bulb: 0x60a5fa, words: '寒い、ガタガタ、武者震い、冷たい、水の中' },
  { key: 'hot',      icon: '🥵', label: '暑がる',         bulb: 0xf97316, words: 'あおぐ、バテる、汗、熱い、疲れた、喉が渇いた' },
  { key: 'think',    icon: '💡', label: '考える',         bulb: 0xfef08a, words: 'ひらめく、悩む、作戦会議、腕組み、思考、迷う' },
  { key: 'surprise', icon: '😲', label: '驚く',           bulb: 0xf87171, words: 'びっくり、飛び上がる、発見、ハッとする、海' },
  { key: 'wave',     icon: '👋', label: '挨拶',           bulb: 0x4ade80, words: '手を振る、ヤッホー、呼ぶ、お礼、バイバイ、挨拶' },
  { key: 'sleep',    icon: '💤', label: '居眠り',         bulb: 0x94a3b8, words: '寝る、船をこぐ、休憩、お昼寝、ひとやすみ' },
  { key: 'swing_v',  icon: '✋', label: '縦に振る・掘る', bulb: 0xfb923c, words: '素手掘り、叩く、削る、下に掘る', tool: false },
  { key: 'swing_h',  icon: '🌊', label: '横に払う・泳ぐ', bulb: 0x2dd4bf, words: '泳ぐ、潜る、水をかく、払う', tool: false },
  { key: 'pickup',   icon: '🤲', label: '拾う・置く',     bulb: 0xa3e635, words: 'しゃがむ、拾う、置く、着地ポーズ' },
  { key: 'carry',    icon: '🎁', label: '抱える・渡す',   bulb: 0xfbbf24, words: '運ぶ、積む、差し出す、渡す、交換' },
  { key: 'push',     icon: '🦵', label: '押す・蹴る',     bulb: 0xf87171, words: '押す、蹴る、どかす、突っ張る' },
  { key: 'run',      icon: '🏃', label: '走る・急ぐ',     bulb: 0x38bdf8, words: 'ダッシュ、急ぐ、運動、駆け足、走る' },
  { key: 'peek',     icon: '🔍', label: 'のぞき込む',     bulb: 0xc084fc, words: '下を見る、観察、キョロキョロ、探す' },
  { key: 'struggle', icon: '🌀', label: '模索・奮闘する', bulb: 0xf43f5e, words: 'よじ登る、試行錯誤、ジタバタ挑戦、未知' }
];

const SIZE_SPECS = {
  giant:  { label: '巨大', subH: 5, scaleY: 1.00, standH: 5, crawlH: 3, stairMax: 2 },
  large:  { label: '大',   subH: 4, scaleY: 0.80, standH: 4, crawlH: 2, stairMax: 2 },
  medium: { label: '標準', subH: 3, scaleY: 0.60, standH: 3, crawlH: 2, stairMax: 1 },
  small:  { label: '小',   subH: 2, scaleY: 0.40, standH: 2, crawlH: 1, stairMax: 1 },
  tiny:   { label: '極小', subH: 1, scaleY: 0.20, standH: 1, crawlH: 1, stairMax: 0 }
};

const BODY_SPECS = {
  fat5:    { label: 'でぶっちょ', reqWidth: 5, scaleX: 1.82, scaleZ: 1.75, wallOffsetSub: 0.00 },
  fat4:    { label: 'ちょいでぶ', reqWidth: 4, scaleX: 1.45, scaleZ: 1.40, wallOffsetSub: 0.22 },
  normal3: { label: '標準',       reqWidth: 3, scaleX: 1.08, scaleZ: 1.05, wallOffsetSub: 0.65 },
  slim2:   { label: 'ちょいやせ', reqWidth: 2, scaleX: 0.72, scaleZ: 0.72, wallOffsetSub: 1.15 },
  slim1:   { label: 'やせっちょ', reqWidth: 1, scaleX: 0.38, scaleZ: 0.38, wallOffsetSub: 1.68 }
};

const POSE_TABLE = {
  normal:   { spd: 3.5, bounce: 0.01, bodyX: 0.00, headX: 0.00, shLX: 0.05,  shLZ: 0.05, elLX: -0.20, shRX: -0.05, shRZ: -0.05, elRX: -0.20, hipX: -0.05, kneeX: 0.10, mode: 'breath' },
  joy:      { spd: 7.5, bounce: 0.22, bodyX: -0.10, headX: -0.20, shLX: -2.65, shLZ: 0.35, elLX: -0.35, shRX: -2.65, shRZ: -0.35, elRX: -0.35, hipX: -0.35, kneeX: 0.70, mode: 'jump' },
  anger:    { spd: 16,  bounce: 0.04, bodyX: 0.18, headX: 0.12, shLX: -0.90, shLZ: 0.35, elLX: -1.35, shRX: -0.90, shRZ: -0.35, elRX: -1.35, hipX: -0.85, kneeX: 1.30, mode: 'stomp' },
  sad:      { spd: 2.2, bounce: -0.11, bodyX: 0.35, headX: 0.35, shLX: -0.45, shLZ: 0.10, elLX: -0.85, shRX: -0.45, shRZ: -0.10, elRX: -0.85, hipX: -1.40, kneeX: 0.80, mode: 'sit' },
  fun:      { spd: 6.0, bounce: 0.07, bodyX: 0.00, headX: -0.08, shLX: -0.30, shLZ: 0.85, elLX: -0.75, shRX: -0.30, shRZ: -0.85, elRX: -0.75, hipX: -0.30, kneeX: 0.60, mode: 'dance' },
  fear:     { spd: 24,  bounce: -0.04, bodyX: -0.22, headX: 0.20, shLX: -1.45, shLZ: -0.25, elLX: -1.15, shRX: -1.45, shRZ: 0.25, elRX: -1.15, hipX: -0.35, kneeX: 0.65, mode: 'tremor' },
  shiver:   { spd: 36,  bounce: -0.05, bodyX: 0.28, headX: 0.25, shLX: -0.85, shLZ: -0.45, elLX: -1.45, shRX: -0.85, shRZ: 0.45, elRX: -1.45, hipX: -0.45, kneeX: 0.85, mode: 'tremor' },
  hot:      { spd: 11,  bounce: -0.03, bodyX: 0.20, headX: 0.22, shLX: 0.15,  shLZ: 0.15, elLX: -0.15, shRX: -1.35, shRZ: -0.35, elRX: -1.10, hipX: -0.25, kneeX: 0.45, mode: 'fan' },
  think:    { spd: 2.8, bounce: 0.00, bodyX: 0.05, headX: 0.10, shLX: -0.75, shLZ: -0.45, elLX: -1.35, shRX: -1.25, shRZ: 0.25, elRX: -1.55, hipX: -0.08, kneeX: 0.15, mode: 'think' },
  surprise: { spd: 8.5, bounce: 0.17, bodyX: -0.26, headX: -0.25, shLX: -2.25, shLZ: 0.55, elLX: -0.20, shRX: -2.25, shRZ: -0.55, elRX: -0.20, hipX: 0.15,  kneeX: 0.20, mode: 'jump' },
  wave:     { spd: 11,  bounce: 0.02, bodyX: 0.00, headX: -0.05, shLX: 0.10,  shLZ: 0.15, elLX: -0.25, shRX: -2.40, shRZ: -0.45, elRX: -0.40, hipX: -0.08, kneeX: 0.15, mode: 'wave' },
  sleep:    { spd: 1.8, bounce: -0.11, bodyX: 0.28, headX: 0.35, shLX: -0.25, shLZ: 0.10, elLX: -0.65, shRX: -0.25, shRZ: -0.10, elRX: -0.65, hipX: -1.40, kneeX: 0.80, mode: 'sleep' },
  swing_v:  { spd: 9.5, bounce: 0.03, bodyX: 0.22, headX: 0.10, shLX: -0.60, shLZ: 0.20, elLX: -0.80, shRX: -1.75, shRZ: -0.10, elRX: -0.75, hipX: -0.35, kneeX: 0.65, mode: 'swing_v' },
  swing_h:  { spd: 8.5, bounce: 0.02, bodyX: 0.18, headX: 0.12, shLX: -0.85, shLZ: 0.35, elLX: -0.65, shRX: -1.10, shRZ: -0.65, elRX: -0.55, hipX: -0.30, kneeX: 0.55, mode: 'swing_h' },
  pickup:   { spd: 5.0, bounce: -0.10, bodyX: 0.50, headX: 0.25, shLX: -1.25, shLZ: 0.10, elLX: -0.45, shRX: -1.25, shRZ: -0.10, elRX: -0.45, hipX: -0.95, kneeX: 1.65, mode: 'pickup' },
  carry:    { spd: 4.5, bounce: -0.04, bodyX: -0.12, headX: -0.15, shLX: -2.45, shLZ: 0.20, elLX: -0.55, shRX: -2.45, shRZ: -0.20, elRX: -0.55, hipX: -0.45, kneeX: 0.85, mode: 'carry' },
  push:     { spd: 7.0, bounce: -0.05, bodyX: 0.42, headX: -0.15, shLX: -1.55, shLZ: 0.10, elLX: -0.65, shRX: -1.55, shRZ: -0.10, elRX: -0.65, hipX: -0.65, kneeX: 1.10, mode: 'push' },
  run:      { spd: 14,  bounce: 0.06, bodyX: 0.25, headX: -0.10, shLX: -0.85, shLZ: 0.15, elLX: -1.25, shRX: 0.65,  shRZ: -0.15, elRX: -1.25, hipX: -0.85, kneeX: 1.25, mode: 'run' },
  peek:     { spd: 3.2, bounce: -0.04, bodyX: 0.45, headX: 0.38, shLX: -0.45, shLZ: 0.25, elLX: -1.10, shRX: -1.35, shRZ: 0.20, elRX: -1.20, hipX: -0.40, kneeX: 0.70, mode: 'peek' },
  struggle: { spd: 15,  bounce: 0.11, bodyX: 0.22, headX: -0.18, shLX: -1.85, shLZ: 0.55, elLX: -0.95, shRX: -1.45, shRZ: -0.65, elRX: -1.15, hipX: -0.95, kneeX: 1.35, mode: 'struggle' }
};

let CUSTOM_WORDS_MAP = {};
DEFAULT_EXPRESSIONS.forEach(item => { CUSTOM_WORDS_MAP[item.key] = item.words; });

let currentDiaryTab = 'base';
const TURNS_PER_DAY = 25;

function getTimePeriodInfo(step = TIME_STEP) {
  const s = Math.max(0, Math.min(TURNS_PER_DAY - 1, Math.floor(Number(step) || 0)));
  if (s < 5)  return { label: '☀️ 朝',   short: '朝',   phaseIdx: 0, skyHex: 0x0f1d36, starOpacity: 0.55 };
  if (s < 10) return { label: '🌤️ 昼',   short: '昼',   phaseIdx: 1, skyHex: 0x152c52, starOpacity: 0.40 };
  if (s < 15) return { label: '🌇 夕方', short: '夕方', phaseIdx: 2, skyHex: 0x1e1638, starOpacity: 0.78 };
  if (s < 20) return { label: '🌙 夜',   short: '夜',   phaseIdx: 3, skyHex: 0x070d19, starOpacity: 0.95 };
  return             { label: '🌌 深夜', short: '深夜', phaseIdx: 4, skyHex: 0x030712, starOpacity: 1.00 };
}

function getExpressionSpec(key) {
  return DEFAULT_EXPRESSIONS.find(e => e.key === key) || DEFAULT_EXPRESSIONS[0];
}

function normalizeSizeKey(k) { return SIZE_SPECS[k] ? k : 'tiny'; }
function normalizeBodyKey(k) {
  if (BODY_SPECS[k]) return k;
  if (k === 'fat') return 'fat4';
  if (k === 'normal') return 'normal3';
  if (k === 'slim') return 'slim2';
  return 'slim1';
}

// ============================================================================
// 【保存基盤（Firebase Firestore ＆ localStorage）】
// ============================================================================
const firebaseConfig = {
  apiKey: "AIzaSyAE7E42I361W4i" + "-I6CD4NEgydMSbAiDDOE",
  authDomain: "lifecore-5c9bf.firebaseapp.com",
  projectId: "lifecore-5c9bf",
  storageBucket: "lifecore-5c9bf.firebasestorage.app",
  messagingSenderId: "527921811555",
  appId: "1:527921811555:web:8c31f3a7ede3f700e42856"
};

let firestoreDocRef = null;
try {
  if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
  const db = firebase.firestore();
  firestoreDocRef = db.collection('lifecore_saves').doc('ais_island_v30_core');
} catch (e) {}

const safeStorage = {
  getItem(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  setItem(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  removeItem(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

// 🧠 Groq使用モデルの手動固定管理（ai_api.jsの MODEL_CONFIGS と一元連動）
const GROQ_MANUAL_MODEL_STORAGE_KEY = 'groq_manual_model_v1';
const FALLBACK_GROQ_MODEL_LABELS = {
  'openai/gpt-oss-120b': 'openai/gpt-oss-120b（主人公向き）',
  'openai/gpt-oss-20b':  'openai/gpt-oss-20b（シンプルキャラ・敵向き）',
  'qwen/qwen3.8-27b':    'qwen/qwen3.8-27b（会話・住人・店員向き）'
};

function getGroqModelLabelMap() {
  if (window.AI_SYS && window.AI_SYS.api && typeof window.AI_SYS.api.getModelLabelMap === 'function') {
    return window.AI_SYS.api.getModelLabelMap();
  }
  return FALLBACK_GROQ_MODEL_LABELS;
}

function getSelectedGroqModelId() {
  if (window.AI_SYS && window.AI_SYS.api && typeof window.AI_SYS.api.getTargetModelId === 'function') {
    return window.AI_SYS.api.getTargetModelId();
  }
  const map = getGroqModelLabelMap();
  const saved = (safeStorage.getItem(GROQ_MANUAL_MODEL_STORAGE_KEY) || '').trim();
  return map[saved] ? saved : 'openai/gpt-oss-120b';
}

function syncGroqModelSelectUI() {
  const sel = document.getElementById('setting-groq-model');
  if (!sel) return;
  const map = getGroqModelLabelMap();
  const curId = getSelectedGroqModelId();
  const keys = Object.keys(map);
  if (sel.options.length !== keys.length) {
    sel.innerHTML = keys.map(id => `<option value="${id}">${map[id]}</option>`).join('');
  }
  sel.value = curId;
}
window.syncGroqModelSelectUI = syncGroqModelSelectUI;

window.onGroqModelChange = function(modelId) {
  const map = getGroqModelLabelMap();
  const chosen = map[modelId] ? modelId : 'openai/gpt-oss-120b';
  safeStorage.setItem(GROQ_MANUAL_MODEL_STORAGE_KEY, chosen);
  syncGroqModelSelectUI();
  if (typeof showToast === 'function') {
    showToast(`🧠 モデル固定：${map[chosen]}`);
  }
};

// 🏝️ 他の住人（ミント・ルカ）の表示フラグ（デフォルト非表示：false）
window.SHOW_RESIDENTS = (safeStorage.getItem('show_residents_v1') === '1');
window.isResidentsVisible = function() {
  return Boolean(window.SHOW_RESIDENTS);
};

function syncResidentsToggleUI() {
  const isOn = Boolean(window.SHOW_RESIDENTS);
  const chk = document.getElementById('setting-show-residents');
  if (chk) chk.checked = isOn;
  const lbl = document.getElementById('residents-toggle-label');
  if (lbl) {
    lbl.innerText = isOn
      ? '🏝️ 他の住人（ミント・ルカ）：表示 ON'
      : '🏝️ 他の住人（ミント・ルカ）：非表示（デフォルト）';
  }
}

window.toggleShowResidents = function(isOn) {
  window.SHOW_RESIDENTS = Boolean(isOn);
  safeStorage.setItem('show_residents_v1', window.SHOW_RESIDENTS ? '1' : '0');
  syncResidentsToggleUI();
  if (typeof renderResidents3D === 'function') renderResidents3D();
  if (typeof updateAreaAndPetBadgeUI === 'function') updateAreaAndPetBadgeUI();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  if (typeof showToast === 'function') {
    showToast(window.SHOW_RESIDENTS ? '🏝️ 他の住人を表示しました' : '🏝️ 他の住人を非表示にしました（1体検証）');
  }
};

// ============================================================================
// 【新・基本6ゲージ5段階状態判定（70〜100良好 / 40〜69普通 / 20〜39注意 / 1〜19危険 / 0限界）】
// ============================================================================
function getGaugeStatusInfo(val) {
  const v = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
  if (v >= 70) return { level: 5, label: '良好', isLow: false, isLimit: false };
  if (v >= 40) return { level: 4, label: '普通', isLow: false, isLimit: false };
  if (v >= 20) return { level: 3, label: '注意', isLow: false, isLimit: false };
  if (v >= 1)  return { level: 2, label: '危険', isLow: true,  isLimit: false };
  return              { level: 1, label: '限界', isLow: true,  isLimit: true  };
}

class LifeCore {
  constructor(save = null) {
    this.health       = (save && Number.isFinite(Number(save.health)))       ? Number(save.health)       : 100;
    this.thirst       = (save && Number.isFinite(Number(save.thirst)))       ? Number(save.thirst)       : 100;
    this.hunger       = (save && Number.isFinite(Number(save.hunger)))       ? Number(save.hunger)       : 100;
    this.energy       = (save && Number.isFinite(Number(save.energy)))       ? Number(save.energy)       : 100;
    this.fulfillment  = (save && Number.isFinite(Number(save.fulfillment)))  ? Number(save.fulfillment)  : 60;
    this.expConfirmed = (save && Number.isFinite(Number(save.expConfirmed))) ? Number(save.expConfirmed) : 0;
    this.expToday     = (save && Number.isFinite(Number(save.expToday)))     ? Number(save.expToday)     : 0;
    this.isZone       = Boolean(this.fulfillment >= 85);
  }
  clamp() {
    this.health       = Math.max(0, Math.min(100, Math.round(this.health)));
    this.thirst       = Math.max(0, Math.min(100, Math.round(this.thirst)));
    this.hunger       = Math.max(0, Math.min(100, Math.round(this.hunger)));
    this.energy       = Math.max(0, Math.min(100, Math.round(this.energy)));
    this.fulfillment  = Math.max(0, Math.min(100, Math.round(this.fulfillment)));
    this.expConfirmed = Math.max(0, Math.round(this.expConfirmed));
    this.expToday     = Math.max(0, Math.round(this.expToday));
    this.isZone       = (this.fulfillment >= 85);
  }
  getTotalExp() {
    this.clamp();
    return this.expConfirmed + this.expToday;
  }
  commitTodayExpToConfirmed() {
    this.clamp();
    this.expConfirmed += this.expToday;
    this.expToday = 0;
  }
  getState() {
    this.clamp();
    return {
      health: this.health,
      thirst: this.thirst,
      hunger: this.hunger,
      energy: this.energy,
      fulfillment: this.fulfillment,
      expConfirmed: this.expConfirmed,
      expToday: this.expToday,
      totalExp: this.expConfirmed + this.expToday,
      isZone: this.isZone,
      mode: this.health <= 0 ? 'DEAD' : 'ALIVE'
    };
  }
  exportSave() {
    this.clamp();
    return {
      health: this.health,
      thirst: this.thirst,
      hunger: this.hunger,
      energy: this.energy,
      fulfillment: this.fulfillment,
      expConfirmed: this.expConfirmed,
      expToday: this.expToday
    };
  }
}

// ============================================================================
// 【5×5×5空間データ・水際保護壁・キャラ0スタート状態】
// ============================================================================
const AREA1_MAX_GROUND_LV = 5;
const AREA1_MIN_UNDER_LV  = -4;
const WATER_SURFACE_Y     = -0.40;

const SPACE_COLORS = {
  pastelGreenTop: 0xa7f3d0,
  pastelGreenMid: 0x86efac,
  dryPastelSoil:  0xd4a373,
  wetSoilLv2:     0xb07d56,
  wetSoilLv3:     0x9c6644,
  wetSoilLv4:     0x7f5539,
  wetSoilLv5:     0x603813
};

function getSubVoxelColorHex(lv, sy) {
  if (lv >= 0) {
    if (sy === 4) return SPACE_COLORS.pastelGreenTop;
    if (sy === 3) return SPACE_COLORS.pastelGreenMid;
    return SPACE_COLORS.dryPastelSoil;
  }
  if (lv === -1) return SPACE_COLORS.wetSoilLv2;
  if (lv === -2) return SPACE_COLORS.wetSoilLv3;
  if (lv === -3) return SPACE_COLORS.wetSoilLv4;
  return SPACE_COLORS.wetSoilLv5;
}

function isWaterFacingOuterSubVoxel(gx, gz, lv, sx, sy, sz) {
  if (lv > 0) return false;
  if (lv === 0 && sy >= 3) return false;
  if (gx === -2 && sx === 0) return true;
  if (gx === 2  && sx === 4) return true;
  if (gz === -2 && sz === 0) return true;
  if (gz === 2  && sz === 4) return true;
  return false;
}

function enforceOuterWaterWallIntegrity() {
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      const isEdgeCell = (x === -2 || x === 2 || z === -2 || z === 2);
      if (!isEdgeCell) continue;
      const k = `${x},${z}`;
      const curTop = HEIGHT_MAP[k] ?? 0;
      if (curTop < 0) {
        for (let lv = curTop + 1; lv <= 0; lv++) {
          const ck = `${x},${z},${lv}`;
          if (!CHIP_MAP[ck]) CHIP_MAP[ck] = {};
          for (let sy = 0; sy < 5; sy++) for (let sx = 0; sx < 5; sx++) for (let sz = 0; sz < 5; sz++) {
            if (!isWaterFacingOuterSubVoxel(x, z, lv, sx, sy, sz)) CHIP_MAP[ck][`${sx},${sy},${sz}`] = 1;
            else delete CHIP_MAP[ck][`${sx},${sy},${sz}`];
          }
        }
        HEIGHT_MAP[k] = 0;
      }
      for (let lv = AREA1_MIN_UNDER_LV; lv <= 0; lv++) {
        const ck = `${x},${z},${lv}`;
        if (!CHIP_MAP[ck]) continue;
        for (let sy = 0; sy < 5; sy++) for (let sx = 0; sx < 5; sx++) for (let sz = 0; sz < 5; sz++) {
          if (isWaterFacingOuterSubVoxel(x, z, lv, sx, sy, sz)) delete CHIP_MAP[ck][`${sx},${sy},${sz}`];
        }
      }
    }
  }
}

const ALL_DIRS = [
  { name: '北',         dx: 0,  dz: -1, rot: Math.PI,          isDiag: false },
  { name: '南',         dx: 0,  dz: 1,  rot: 0,                isDiag: false },
  { name: '東',         dx: 1,  dz: 0,  rot: Math.PI / 2,      isDiag: false },
  { name: '西',         dx: -1, dz: 0,  rot: -Math.PI / 2,     isDiag: false },
  { name: '北西(斜め)', dx: -1, dz: -1, rot: -Math.PI * 0.75,  isDiag: true },
  { name: '北東(斜め)', dx: 1,  dz: -1, rot: Math.PI * 0.75,   isDiag: true },
  { name: '南西(斜め)', dx: -1, dz: 1,  rot: -Math.PI * 0.25,  isDiag: true },
  { name: '南東(斜め)', dx: 1,  dz: 1,  rot: Math.PI * 0.25,   isDiag: true }
];

function getDirNameFromRot(rotY) {
  let best = ALL_DIRS[0], minDiff = 999;
  ALL_DIRS.forEach(d => {
    const diff = Math.abs(Math.atan2(Math.sin(rotY - d.rot), Math.cos(rotY - d.rot)));
    if (diff < minDiff) { minDiff = diff; best = d; }
  });
  return best.name;
}

let life = new LifeCore(), GAME_DAY = 1, TIME_STEP = 0;
let DIARY_LOGS = ['🌱 1日目：特徴0・裏ゲージ0・長期記憶白紙からスタート！'];
let CAM_VISUAL_STYLE = safeStorage.getItem('cam_visual_style_v15') || 'hide';
let HEIGHT_MAP = {}, CHIP_MAP = {};

function createZeroRobotState() {
  return {
    unitModel: 1,
    gen: 1,
    rigType: 'box',
    pos: { x: 0, z: 0, lv: 0, sx: 2, sz: 2, subY: 0 },
    rotY: Math.PI,
    speed: 3,
    sizeLevel: 'tiny',
    bodyType: 'slim1',
    posture: 'stand',
    emotion: 'normal',
    bulbEmotion: null,
    traits: { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    hiddenParams: { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    failStreaks:  { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    failDebt:     { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    longTermMemory: { goal: '', personality: '', learnings: '', residents: {} },
    diaryPages: []
  };
}

let ROBOT = createZeroRobotState();
let WORLD_ITEMS = [{ type: 'apple', x: -1, z: -1 }];

function getEffectiveParams() {
  const t = ROBOT.traits || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  const h = ROBOT.hiddenParams || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  const adv = Math.max(0, Math.min(200, (t.adventure || 0) + (h.adventure || 0)));
  const art = Math.max(0, Math.min(200, (t.art || 0) + (h.art || 0)));
  const pow = Math.max(0, Math.min(200, (t.power || 0) + (h.power || 0)));
  const knd = Math.max(0, Math.min(200, (t.kindness || 0) + (h.kindness || 0)));
  const wis = Math.max(0, Math.min(200, (t.wisdom || 0) + (h.wisdom || 0)));
  return { adventure: adv, art, power: pow, kindness: knd, wisdom: wis };
}

function applyRobotBulbColor() {
  if (typeof sharedBulbMat !== 'undefined' && sharedBulbMat) {
    const key = ROBOT.bulbEmotion || ROBOT.emotion || 'normal';
    sharedBulbMat.color.setHex(getExpressionSpec(key).bulb);
  }
}

function clampCharSubPosForBodySize() {
  if (!ROBOT || !ROBOT.pos) return;
  ROBOT.pos.sx = Math.max(0, Math.min(4, Math.round(Number.isFinite(ROBOT.pos.sx) ? ROBOT.pos.sx : 2)));
  ROBOT.pos.sz = Math.max(0, Math.min(4, Math.round(Number.isFinite(ROBOT.pos.sz) ? ROBOT.pos.sz : 2)));
  if (window.ActionEngine && typeof window.ActionEngine.computeFootprintFloorSubY === 'function') {
    const AE = window.ActionEngine;
    if (!AE.state || !AE.state.inWater) {
      const stats = AE.getBodyStats();
      const { absX, absZ } = AE.getRobotAbsPos();
      if (AE.isInsideLandAbs(absX, absZ)) {
        ROBOT.pos.subY = AE.computeFootprintFloorSubY(absX, absZ, stats.wRank, 20);
      }
    }
  }
}

function carveCrawlTunnelBlock(gx, gz, lv, tunnelWidth = 3, tunnelHeight = 2) {
  const key = `${gx},${gz},${lv}`;
  if (!CHIP_MAP[key]) CHIP_MAP[key] = {};
  const startS = Math.floor((5 - tunnelWidth) / 2);
  const endS = startS + tunnelWidth - 1;
  for (let sy = 0; sy < tunnelHeight; sy++) for (let sx = 0; sx < 5; sx++) for (let sz = 0; sz < 5; sz++) {
    if (isWaterFacingOuterSubVoxel(gx, gz, lv, sx, sy, sz)) continue;
    if ((sx >= startS && sx <= endS) || (sz >= startS && sz <= endS)) CHIP_MAP[key][`${sx},${sy},${sz}`] = 1;
  }
}

function carveTopSubLayers(gx, gz, lv, remainingSubHeight) {
  const ck = `${gx},${gz},${lv}`;
  if (!CHIP_MAP[ck]) CHIP_MAP[ck] = {};
  for (let sy = remainingSubHeight; sy < 5; sy++) for (let sx = 0; sx < 5; sx++) for (let sz = 0; sz < 5; sz++) {
    if (!isWaterFacingOuterSubVoxel(gx, gz, lv, sx, sy, sz)) CHIP_MAP[ck][`${sx},${sy},${sz}`] = 1;
  }
}

function initDefaultSpaceCore() {
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) HEIGHT_MAP[`${x},${z}`] = 0;
  HEIGHT_MAP['0,-1'] = 1;
  HEIGHT_MAP['0,-2'] = 1;
  CHIP_MAP = {};
  CHIP_MAP['0,-1,1'] = {};
  for (let sz = 4; sz >= 1; sz--) {
    for (let sy = 5 - sz; sy < 5; sy++) {
      for (let sx = 0; sx < 5; sx++) CHIP_MAP['0,-1,1'][`${sx},${sy},${sz}`] = 1;
    }
  }
  enforceOuterWaterWallIntegrity();
}
initDefaultSpaceCore();

// ============================================================================
// 【統合セーブ／ロード／初期化（ActionEngine・Entities・Firestoreを一括管理）】
// ============================================================================
window._PENDING_LOADED_WORLD_DATA = null;

function applyLoadedWorldData(d) {
  if (!d || typeof d !== 'object') return;
  window._PENDING_LOADED_WORLD_DATA = d;

  if (d.life) life = new LifeCore(d.life);
  if (d.customWords && typeof d.customWords === 'object') {
    DEFAULT_EXPRESSIONS.forEach(item => {
      if (typeof d.customWords[item.key] === 'string') CUSTOM_WORDS_MAP[item.key] = d.customWords[item.key];
    });
  }
  if (d.heightMap) {
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) {
      const k = `${x},${z}`;
      if (d.heightMap[k] !== undefined) {
        HEIGHT_MAP[k] = Math.max(AREA1_MIN_UNDER_LV, Math.min(AREA1_MAX_GROUND_LV, Number(d.heightMap[k]) || 0));
      }
    }
  }
  if (d.chipMap && typeof d.chipMap === 'object') CHIP_MAP = d.chipMap;
  enforceOuterWaterWallIntegrity();

  if (Array.isArray(d.items)) WORLD_ITEMS = d.items;
  if (Array.isArray(d.logs) && d.logs.length) DIARY_LOGS = d.logs;
  GAME_DAY = Math.max(1, Number(d.day) || 1);
  TIME_STEP = Math.max(0, Math.min(TURNS_PER_DAY - 1, Number(d.time) || 0));

  if (d.actionState && window.ActionEngine && typeof window.ActionEngine.importState === 'function') {
    window.ActionEngine.importState(d.actionState);
  }
  if (window.EntitiesModule && typeof window.EntitiesModule.importState === 'function') {
    window.EntitiesModule.importState(d.entitiesState || {
      areaId: d.areaId,
      homeSave: d.homeSave,
      residents: d.residents
    });
  }

  if (d.robot && d.robot.pos) {
    ROBOT = Object.assign(createZeroRobotState(), d.robot);
    ROBOT.rigType = (d.robot.rigType === 'stick') ? 'stick' : 'box';
    ROBOT.sizeLevel = normalizeSizeKey(d.robot.sizeLevel);
    ROBOT.bodyType = normalizeBodyKey(d.robot.bodyType);
    ROBOT.emotion = POSE_TABLE[d.robot.emotion] ? d.robot.emotion : 'normal';
    ROBOT.bulbEmotion = null;
    ROBOT.traits = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.traits || {});
    ROBOT.hiddenParams = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.hiddenParams || {});
    ROBOT.failStreaks = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.failStreaks || {});
    ROBOT.failDebt = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.failDebt || {});
    ROBOT.longTermMemory = Object.assign({ goal: '', personality: '', learnings: '', residents: {} }, d.robot.longTermMemory || {});
    ROBOT.diaryPages = Array.isArray(d.robot.diaryPages) ? d.robot.diaryPages.slice(-5) : [];
    clampCharSubPosForBodySize();
  }

  if (d.lastMessage && typeof d.lastMessage === 'string') {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = d.lastMessage;
  }
  if (d.lastAction && typeof d.lastAction === 'string') {
    const actEl = document.getElementById('history-action');
    if (actEl) actEl.innerText = d.lastAction;
  }
}

(function loadLocalWorldState() {
  try {
    const raw = safeStorage.getItem('ais_island_v30_core');
    if (!raw) return;
    applyLoadedWorldData(JSON.parse(raw));
  } catch (e) {}
})();

async function loadCloudWorldState() {
  if (!firestoreDocRef) return;
  try {
    const snap = await firestoreDocRef.get();
    if (!snap.exists) return;
    const docData = snap.data();
    const parsed = docData && docData.stateJson ? JSON.parse(docData.stateJson) : docData;
    if (parsed) {
      applyLoadedWorldData(parsed);
      safeStorage.setItem('ais_island_v30_core', JSON.stringify(parsed));
      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
      applyRobotBulbColor();
      if (typeof cameraDirty !== 'undefined') cameraDirty = true;
      if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    }
  } catch (e) {}
}

function saveWorldState() {
  enforceOuterWaterWallIntegrity();
  if (window.EntitiesModule && typeof window.EntitiesModule.syncHomeSnapshot === 'function') {
    window.EntitiesModule.syncHomeSnapshot();
  }
  const msgEl = document.getElementById('message-box');
  const actEl = document.getElementById('history-action');
  const actionState = (window.ActionEngine && typeof window.ActionEngine.exportState === 'function')
    ? window.ActionEngine.exportState()
    : (window.ActionEngine && window.ActionEngine.state ? window.ActionEngine.state : null);
  const entitiesState = (window.EntitiesModule && typeof window.EntitiesModule.exportState === 'function')
    ? window.EntitiesModule.exportState()
    : null;

  const payload = {
    life: life.exportSave(),
    robot: ROBOT,
    customWords: CUSTOM_WORDS_MAP,
    heightMap: HEIGHT_MAP,
    chipMap: CHIP_MAP,
    items: WORLD_ITEMS,
    logs: DIARY_LOGS.slice(-50),
    day: GAME_DAY,
    time: TIME_STEP,
    lastMessage: msgEl ? msgEl.innerText : '',
    lastAction: actEl ? actEl.innerText : '',
    actionState,
    entitiesState
  };
  const jsonStr = JSON.stringify(payload);
  safeStorage.setItem('ais_island_v30_core', jsonStr);
  if (window.ActionEngine && typeof window.ActionEngine.saveState === 'function') {
    window.ActionEngine.saveState();
  }
  if (firestoreDocRef) {
    firestoreDocRef.set({ stateJson: jsonStr, day: GAME_DAY, time: TIME_STEP, updatedAt: Date.now() }).catch(() => {});
  }
}

async function resetGameDirectly() {
  safeStorage.removeItem('ais_island_v30_core');
  safeStorage.removeItem('ais_island_action_state_v1');
  safeStorage.removeItem('ais_island_action_state_v2');
  safeStorage.removeItem('island_spacecore_v15');
  safeStorage.removeItem('rules_dig_state_v7_0_clean');
  safeStorage.removeItem('island_sky_time_v19');
  if (window.SkyTimeModule && typeof window.SkyTimeModule.resetTurns === 'function') {
    window.SkyTimeModule.resetTurns();
  }
  if (firestoreDocRef) {
    try { await firestoreDocRef.delete(); } catch (e) {}
  }
  location.reload();
}

// ============================================================================
// 【空間・座標・体格ヘルパー（高さ判定はActionEngineへ委譲して一本化）】
// ============================================================================
function getEffectiveClearanceSpecs() {
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  return { reqWidth: bSpec.reqWidth, subH: sSpec.subH, stairMax: sSpec.stairMax, standH: sSpec.standH, crawlH: sSpec.crawlH };
}

function getSurfaceYAt(gx, gz, lvOverride = null, reqWidth = 1) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) {
    const dive = (window.ActionEngine && window.ActionEngine.state) ? (window.ActionEngine.state.diveDepth || 0) : 0;
    return WATER_SURFACE_Y - dive * 0.25;
  }
  if (window.ActionEngine && typeof window.ActionEngine.computeFootprintFloorSubY === 'function') {
    const hintSubY = (lvOverride !== null && Number.isFinite(lvOverride)) ? (lvOverride * 5) : 30;
    const subY = window.ActionEngine.computeFootprintFloorSubY(gx * 5 + 2, gz * 5 + 2, reqWidth, hintSubY);
    return subY * 0.20;
  }
  return (HEIGHT_MAP[`${gx},${gz}`] ?? 0) * 1.0;
}

function getSafePostureAt(gx, gz, lv) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) return 'swim';
  const topLv = HEIGHT_MAP[`${gx},${gz}`] ?? 0;
  if (lv >= topLv) return 'stand';
  const eff = getEffectiveClearanceSpecs();
  const chip = CHIP_MAP[`${gx},${gz},${lv + 1}`];
  if (!chip) return 'stand';
  let openHeight = 0;
  for (let sy = 0; sy < 5; sy++) {
    let carved = 0;
    for (let sx = 0; sx < 5; sx++) for (let sz = 0; sz < 5; sz++) if (chip[`${sx},${sy},${sz}`]) carved++;
    if (carved > 0) openHeight = sy + 1;
    else break;
  }
  return (openHeight > 0 && openHeight < eff.standH) ? 'crawl' : 'stand';
}

function addSubStepFootholdAt(gx, gz, addSubCount = 1) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) return false;
  const topLv = HEIGHT_MAP[`${gx},${gz}`] ?? 0;
  const ck = `${gx},${gz},${topLv}`;
  const chip = CHIP_MAP[ck];
  if (chip && Object.keys(chip).length > 0) {
    let curSyTop = -1;
    for (let sy = 4; sy >= 0; sy--) if (!chip[`2,${sy},2`]) { curSyTop = sy; break; }
    const nextSyTop = Math.min(4, curSyTop + addSubCount);
    for (let sy = 0; sy <= nextSyTop; sy++) for (let sx = 0; sx < 5; sx++) for (let sz = 0; sz < 5; sz++) delete chip[`${sx},${sy},${sz}`];
    if (nextSyTop === 4) delete CHIP_MAP[ck];
    return true;
  }
  if (topLv >= AREA1_MAX_GROUND_LV) return false;
  const newLv = topLv + 1;
  HEIGHT_MAP[`${gx},${gz}`] = newLv;
  carveTopSubLayers(gx, gz, newLv, Math.min(5, addSubCount));
  ROBOT.pos.lv = newLv;
  return true;
}

function hasSubVoxel(gx, gz, lv, sx, sy, sz) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) return false;
  const topLv = HEIGHT_MAP[`${gx},${gz}`] ?? 0;
  if (lv < AREA1_MIN_UNDER_LV || lv > topLv) return false;
  const chip = CHIP_MAP[`${gx},${gz},${lv}`];
  if (chip && chip[`${sx},${sy},${sz}`]) return false;
  return true;
}

function isExposedSubVoxel(gx, gz, lv, sx, sy, sz) {
  const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  for (let i = 0; i < 6; i++) {
    let nsx = sx + dirs[i][0], nsy = sy + dirs[i][1], nsz = sz + dirs[i][2];
    let ngx = gx, ngz = gz, nlv = lv;
    if (nsx < 0) { ngx--; nsx = 4; } else if (nsx > 4) { ngx++; nsx = 0; }
    if (nsz < 0) { ngz--; nsz = 4; } else if (nsz > 4) { ngz++; nsz = 0; }
    if (nsy < 0) { nlv--; nsy = 4; } else if (nsy > 4) { nlv++; nsy = 0; }
    if (ngx !== gx || ngz !== gz || nlv !== lv) return true;
    if (!hasSubVoxel(ngx, ngz, nlv, nsx, nsy, nsz)) return true;
  }
  return false;
}

function isAdjacentToCarvedCavity(chippedSet, sx, sy, sz) {
  if (!chippedSet) return false;
  const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  for (let i = 0; i < 6; i++) {
    const nsx = sx + dirs[i][0], nsy = sy + dirs[i][1], nsz = sz + dirs[i][2];
    if (nsx >= 0 && nsx <= 4 && nsy >= 0 && nsy <= 4 && nsz >= 0 && nsz <= 4) {
      if (chippedSet[`${nsx},${nsy},${nsz}`]) return true;
    }
  }
  return false;
}

function getRobotHeightLevel() {
  if (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.inWater) return -99;
  const { x, z } = ROBOT.pos;
  if (x < -2 || x > 2 || z < -2 || z > 2) return -99;
  return Number.isFinite(ROBOT.pos.lv) ? ROBOT.pos.lv : (HEIGHT_MAP[`${x},${z}`] ?? 0);
}

function formatHeightText(lv) {
  if (lv === -99) {
    const d = (window.ActionEngine && window.ActionEngine.state) ? (window.ActionEngine.state.diveDepth || 0) : 0;
    return d > 0 ? `海中(深さ${d})` : '海面(泳ぎ)';
  }
  if (lv >= 1) return `地上${lv}段目`;
  if (lv === 0) return '地下1層目(地表)';
  return `地下${Math.abs(lv) + 1}層目`;
}

function getActiveBrainBadgeText() {
  const on = (safeStorage.getItem('ai_comm_enabled') === '1');
  if (on && (safeStorage.getItem('api_groq') || '').trim()) return '🔄 輪っか稼働(実通信)';
  if (on) return '⚠️ Groqキー未設定';
  return '⏸️ 通信OFF(輪っか停止)';
}

function getStyleShortName() {
  if (CAM_VISUAL_STYLE === 'hide') return '観察窓くっきり';
  if (CAM_VISUAL_STYLE === 'glass_line') return '観察窓＋5×5線';
  return '観察窓ガラス';
}

async function executeTurn() {
  showToast('⏸️ 通信コア読込待機中または通信OFFです');
}

// ============================================================================
// 📖 日記帳・キャラの特徴（0スタート）・基本表現モーダル・補助ボタン
// ============================================================================
function setTinySlimPreset() {
  ROBOT.sizeLevel = 'tiny';
  ROBOT.bodyType = 'slim1';
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  ROBOT.emotion = 'joy';
  clampCharSubPosForBodySize();
  const sSel = document.getElementById('setting-size-level');
  const bSel = document.getElementById('setting-body-type');
  if (sSel) sSel.value = 'tiny';
  if (bSel) bSel.value = 'slim1';
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  renderDiaryModal();
  showToast('🧚 極小(高1)×やせっちょ(幅1) に切り替えました');
}

function changeRobotSizeFromDiary(sizeKey) {
  if (!SIZE_SPECS[sizeKey]) return;
  ROBOT.sizeLevel = sizeKey;
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  clampCharSubPosForBodySize();
  const sSel = document.getElementById('setting-size-level');
  if (sSel) sSel.value = sizeKey;
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  renderDiaryModal();
}

function changeRobotBodyFromDiary(bodyKey) {
  if (!BODY_SPECS[bodyKey]) return;
  ROBOT.bodyType = bodyKey;
  clampCharSubPosForBodySize();
  const bSel = document.getElementById('setting-body-type');
  if (bSel) bSel.value = bodyKey;
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  renderDiaryModal();
}

function switchDiaryParamTab(tabKey) {
  currentDiaryTab = (tabKey === 'hidden') ? 'hidden' : 'base';
  document.getElementById('tab-diary-base').className = 'rig-tab-btn' + (currentDiaryTab === 'base' ? ' active' : '');
  document.getElementById('tab-diary-hidden').className = 'rig-tab-btn' + (currentDiaryTab === 'hidden' ? ' active-danger' : '');
  document.getElementById('diary-panel-base').style.display = (currentDiaryTab === 'base') ? 'flex' : 'none';
  document.getElementById('diary-panel-hidden').style.display = (currentDiaryTab === 'hidden') ? 'flex' : 'none';
  renderDiaryModal();
}

function onTraitSliderInput(traitKey, val) {
  const num = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
  if (!ROBOT.traits) ROBOT.traits = { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  ROBOT.traits[traitKey] = num;
  const valEl = document.getElementById(`val-param-${traitKey}`);
  if (valEl) valEl.innerText = `${num} / 100`;
  updateHiddenParamsUI();
  saveWorldState();
}

function updateHiddenParamsUI() {
  const t = ROBOT.traits || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  const h = ROBOT.hiddenParams || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  const s = ROBOT.failStreaks || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };

  ['adventure', 'art', 'power', 'kindness', 'wisdom'].forEach(k => {
    const tVal = Math.max(0, Math.min(100, Math.round(t[k] || 0)));
    const hVal = Math.max(-100, Math.min(100, Math.round(h[k] || 0)));
    const sumVal = tVal + hVal;
    const barEl = document.getElementById(`eff-bar-${k}`);
    const valEl = document.getElementById(`eff-val-${k}`);
    if (barEl) {
      barEl.style.width = `${Math.max(0, Math.min(100, hVal))}%`;
      barEl.className = 'eff-bar-fill' + (hVal > 0 ? ' up' : (hVal < 0 ? ' down' : ''));
    }
    if (valEl) {
      const streakNote = (s[k] || 0) > 0 ? ` 連敗${s[k]}` : '';
      valEl.innerText = `裏${hVal} (計${sumVal}/200)${streakNote}`;
    }
  });

  const advTotal = Math.max(0, (t.adventure || 0)) + Math.max(0, (h.adventure || 0));
  const advBadge = document.getElementById('adv-total-badge');
  if (advBadge) {
    advBadge.innerText = advTotal >= 200 ? '🌊 冒険MAX 200/200（滝落下解放）' : `冒険合計 ${advTotal}/200`;
  }
}

let tempRigType = 'box';
let tempEmotionKey = 'normal';

function openExpressionModalFromSettings() {
  closeModal('modal-settings');
  tempRigType = (ROBOT.rigType === 'stick') ? 'stick' : 'box';
  tempEmotionKey = POSE_TABLE[ROBOT.emotion] ? ROBOT.emotion : 'normal';
  renderExpressionModalList();
  openModal('modal-expressions');
}

function selectTempRigTab(rigKey) {
  tempRigType = (rigKey === 'stick') ? 'stick' : 'box';
  document.getElementById('tab-rig-box').classList.toggle('active', tempRigType === 'box');
  document.getElementById('tab-rig-stick').classList.toggle('active', tempRigType === 'stick');
}

function selectTempExpressionRow(emoKey) {
  tempEmotionKey = emoKey;
  DEFAULT_EXPRESSIONS.forEach(item => {
    const row = document.getElementById(`expr-row-${item.key}`);
    if (row) row.classList.toggle('selected', item.key === tempEmotionKey);
  });
}

function renderExpressionModalList() {
  document.getElementById('tab-rig-box').classList.toggle('active', tempRigType === 'box');
  document.getElementById('tab-rig-stick').classList.toggle('active', tempRigType === 'stick');
  const listEl = document.getElementById('expr-list-container');
  listEl.innerHTML = '';
  DEFAULT_EXPRESSIONS.forEach(item => {
    const row = document.createElement('div');
    row.className = 'expr-row' + (item.key === tempEmotionKey ? ' selected' : '');
    row.id = `expr-row-${item.key}`;

    const leftBtn = document.createElement('button');
    leftBtn.type = 'button';
    leftBtn.className = 'expr-left-btn';
    leftBtn.innerHTML = `<span class="expr-icon">${item.icon}</span><span>${item.label}</span>`;
    leftBtn.onclick = () => selectTempExpressionRow(item.key);

    const rightInput = document.createElement('input');
    rightInput.type = 'text';
    rightInput.className = 'expr-right-input';
    rightInput.id = `expr-words-${item.key}`;
    rightInput.value = CUSTOM_WORDS_MAP[item.key] || item.words;
    rightInput.onfocus = () => selectTempExpressionRow(item.key);

    row.appendChild(leftBtn);
    row.appendChild(rightInput);
    listEl.appendChild(row);
  });
}

function confirmExpressionModal() {
  DEFAULT_EXPRESSIONS.forEach(item => {
    const inp = document.getElementById(`expr-words-${item.key}`);
    if (inp && inp.value.trim()) CUSTOM_WORDS_MAP[item.key] = inp.value.trim();
  });
  ROBOT.rigType = tempRigType;
  ROBOT.emotion = tempEmotionKey;
  ROBOT.bulbEmotion = null;
  closeModal('modal-expressions');
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  showToast(ROBOT.rigType === 'stick' ? '🦴 3D骨組みリグへ切り替えました' : '🎲 サイコロ箱型へ切り替えました');
}

function cancelExpressionModal() {
  closeModal('modal-expressions');
}

function cycleBodyAndCrawlTest() {
  const sizeOrder = ['tiny', 'small', 'medium', 'large', 'giant'];
  const bodyOrder = ['slim1', 'slim2', 'normal3', 'fat4', 'fat5'];
  const nextIdx = (sizeOrder.indexOf(ROBOT.sizeLevel) + 1) % sizeOrder.length;
  ROBOT.sizeLevel = sizeOrder[nextIdx];
  ROBOT.bodyType = bodyOrder[nextIdx];
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  clampCharSubPosForBodySize();
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel];
  const bSpec = BODY_SPECS[ROBOT.bodyType];
  showToast(`📏 体格切替：${sSpec.label}(高${sSpec.subH}) × ${bSpec.label}(幅${bSpec.reqWidth})`);
}

function closeFanMenu() {
  const fanWrapper = document.getElementById('fan-menu-wrapper');
  if (fanWrapper) fanWrapper.classList.remove('open');
}

// 1個だけ足元に置く（旧二重追加バグを解消）
function quickDropApple() {
  const AE = window.ActionEngine;
  if (AE && AE.state && typeof AE.getRobotAbsPos === 'function') {
    const { absX, absZ } = AE.getRobotAbsPos();
    const areaId = (typeof getCurrentAreaDef === 'function' && getCurrentAreaDef()) ? getCurrentAreaDef().id : 'home';
    const floorSubY = AE.getRobotBaseSubY();
    AE.state.droppedItems.push({ id: 'apple', areaId, absX, absZ, floorSubY, count: 1 });
    AE.saveState();
  } else {
    WORLD_ITEMS.push({ type: 'apple', x: ROBOT.pos.x, z: ROBOT.pos.z });
  }
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  saveWorldState();
  closeFanMenu();
  showToast('🍎 足元にリンゴを1個置きました');
}

function quickStackSubStep() {
  const { x, z } = ROBOT.pos;
  if (x < -2 || x > 2 || z < -2 || z > 2) return;
  if (!addSubStepFootholdAt(x, z, 1)) { showToast('ここは地上上限（5段目）です'); closeFanMenu(); return; }
  clampCharSubPosForBodySize();
  ROBOT.posture = getSafePostureAt(x, z, ROBOT.pos.lv);
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  saveWorldState();
  closeFanMenu();
  showToast('🪜 足元に分割1ブロックの段差を積みました');
}

function openModal(id) {
  if (typeof activePointers !== 'undefined') activePointers.clear();
  if (typeof isDragging !== 'undefined') isDragging = false;
  if (id === 'modal-diary') renderDiaryModal();
  if (id === 'modal-settings') {
    if (typeof window.switchSettingsTab === 'function') window.switchSettingsTab('chara');
    syncResidentsToggleUI();
    syncGroqModelSelectUI();
    const camSel = document.getElementById('setting-cam-style');
    if (camSel) camSel.value = CAM_VISUAL_STYLE;
    const sizeSel = document.getElementById('setting-size-level');
    if (sizeSel) sizeSel.value = ROBOT.sizeLevel;
    const bodySel = document.getElementById('setting-body-type');
    if (bodySel) bodySel.value = ROBOT.bodyType;
    const groqInp = document.getElementById('setting-groq-key');
    if (groqInp) groqInp.value = safeStorage.getItem('api_groq') || '';
  }
  const el = document.getElementById(id);
  if (el) {
    el.style.display = 'flex';
    el.classList.add('active');
    const mc = el.querySelector('.modal-content');
    if (mc) mc.scrollTop = 0;
  }
}

function closeModal(id) {
  if (typeof activePointers !== 'undefined') activePointers.clear();
  if (typeof isDragging !== 'undefined') isDragging = false;
  const el = document.getElementById(id);
  if (el) { el.classList.remove('active'); el.style.display = 'none'; }
}

function renderDiaryModal() {
  const st = life.getState();
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const eSpec = getExpressionSpec(ROBOT.emotion);
  const rigName = ROBOT.rigType === 'stick' ? '🦴3D骨組み' : '🎲サイコロ箱型';
  const bStats = window.ActionEngine ? window.ActionEngine.getBodyStats() : null;
  const digQuota = bStats ? bStats.digQuota : (sSpec.subH * bSpec.reqWidth);
  const stepMax = bStats ? bStats.moveStep : (6 - bSpec.reqWidth);
  const metaNote = bStats
    ? ` / 基礎消費(水-${bStats.baseThirstDrain}・食-${bStats.baseHungerDrain}・元-${bStats.baseEnergyDrain}) / 回復(食+${bStats.eatHungerGain}・水+${bStats.drinkThirstGain})`
    : '';

  document.getElementById('diary-emo-icon').innerText = eSpec.icon;
  document.getElementById('diary-robo-name').innerText = `${ROBOT.unitModel}号機（${rigName}・生存 ${GAME_DAY}日目 ${TIME_STEP + 1}/${TURNS_PER_DAY}T）`;
  document.getElementById('diary-robo-height').innerText = `現在：${formatHeightText(getRobotHeightLevel())} / 高さ：${sSpec.label}(${sSpec.subH}) / 太さ：${bSpec.label}(${bSpec.reqWidth})`;
  document.getElementById('diary-step-rule').innerText = `👣 1T歩数:${stepMax}分割 / 🪜 階段:${sSpec.stairMax} / ✋ 素手掘り:${digQuota}個(到達${sSpec.subH + 1}段)${metaNote}`;

  const sixGrid = document.getElementById('diary-six-grid');
  if (sixGrid) {
    const hInf = getGaugeStatusInfo(st.health);
    const tInf = getGaugeStatusInfo(st.thirst);
    const uInf = getGaugeStatusInfo(st.hunger);
    const eInf = getGaugeStatusInfo(st.energy);
    const fInf = getGaugeStatusInfo(st.fulfillment);
    sixGrid.innerHTML = [
      `<div class="diary-six-cell">❤️ 体力：${st.health}<span class="diary-six-sub">${hInf.label} (${hInf.level}/5)</span></div>`,
      `<div class="diary-six-cell">💧 水分：${st.thirst}<span class="diary-six-sub">${tInf.label} (${tInf.level}/5)</span></div>`,
      `<div class="diary-six-cell">🍙 空腹：${st.hunger}<span class="diary-six-sub">${uInf.label} (${uInf.level}/5)</span></div>`,
      `<div class="diary-six-cell">⚡ 元気：${st.energy}<span class="diary-six-sub">${eInf.label} (${eInf.level}/5)</span></div>`,
      `<div class="diary-six-cell">✨ 充実：${st.fulfillment}${st.isZone ? '🔥' : ''}<span class="diary-six-sub">${st.isZone ? 'ゾーン(良好)' : `${fInf.label} (${fInf.level}/5)`}</span></div>`,
      `<div class="diary-six-cell">🎓 経験：${st.totalExp}<span class="diary-six-sub">確定${st.expConfirmed}＋当日${st.expToday}</span></div>`
    ].join('');
  }

  const dpEl = document.getElementById('diary-pet-label');
  if (dpEl) {
    const exDep = (window.ActionEngine && window.ActionEngine.state) ? (window.ActionEngine.state.exchangeSoilDeposited || 0) : 0;
    const exText = `🍎 西端交換所：土 ${exDep}/5個`;
    if (window.isResidentsVisible() && window.ACTIVE_ENTITIES && Array.isArray(window.ACTIVE_ENTITIES.residents) && window.ACTIVE_ENTITIES.residents.length) {
      const resStr = window.ACTIVE_ENTITIES.residents.map(r => {
        const g = r.gauges || { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 60 };
        return `${r.icon}${r.name}(体${g.health}/水${g.thirst}/食${g.hunger}/元${g.energy})`;
      }).join(' ／ ');
      dpEl.innerText = `${resStr} ｜ ${exText}`;
    } else {
      dpEl.innerText = `🏝️ 単独観察中（住人非表示） ｜ ${exText}`;
    }
  }

  const t = ROBOT.traits || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  ['adventure', 'art', 'power', 'kindness', 'wisdom'].forEach(k => {
    const sl = document.getElementById(`param-${k}`);
    const vl = document.getElementById(`val-param-${k}`);
    if (sl) sl.value = t[k] ?? 0;
    if (vl) vl.innerText = `${t[k] ?? 0} / 100`;
  });
  updateHiddenParamsUI();

  const ltm = ROBOT.longTermMemory || {};
  const ltmEl = document.getElementById('diary-long-memory');
  if (ltmEl) {
    const resKeys = Object.keys(ltm.residents || {});
    const resLines = resKeys.length ? resKeys.map(rk => `・${rk}：${ltm.residents[rk]}`).join('<br>') : 'なし';
    if (!ltm.goal && !ltm.personality && !ltm.learnings && !resKeys.length) {
      ltmEl.innerHTML = '（まだ白紙です。眠る・休むを選ぶと今日の体験からAI自身が要約して記憶を育てます）';
    } else {
      ltmEl.innerHTML = [
        `<b>🎯 今の目標：</b>${ltm.goal || 'なし'}`,
        `<b>🌱 育った個性：</b>${ltm.personality || 'なし'}`,
        `<b>📚 体験と学び：</b>${ltm.learnings || 'なし'}`,
        `<b>🤝 住人の印象：</b>${resLines}`
      ].join('<br>');
    }
  }

  ['giant', 'large', 'medium', 'small', 'tiny'].forEach(k => {
    const chip = document.getElementById(`size-chip-${k}`);
    if (chip) chip.classList.toggle('active', ROBOT.sizeLevel === k);
  });
  ['fat5', 'fat4', 'normal3', 'slim2', 'slim1'].forEach(k => {
    const chip = document.getElementById(`body-chip-${k}`);
    if (chip) chip.classList.toggle('active', ROBOT.bodyType === k);
  });

  const aeBag = (window.ActionEngine && window.ActionEngine.state && Array.isArray(window.ActionEngine.state.bag))
    ? window.ActionEngine.state.bag : [];
  const iconMap = { soil: '🟫', apple: '🍎', flower: '🌸', stone: '🪨', wood: '🪵', oil: '🧴', grass: '🌿' };
  const grid = document.getElementById('bag-grid');
  grid.innerHTML = '';
  for (let i = 0; i < 10; i++) {
    const slot = document.createElement('div');
    const item = aeBag[i];
    slot.className = 'bag-slot' + (item ? ' filled' : '');
    slot.innerText = iconMap[item] || '';
    grid.appendChild(slot);
  }

  const pages = Array.isArray(ROBOT.diaryPages) ? ROBOT.diaryPages : [];
  const fivePageHtml = [
    `<div style="font-weight:900;color:#92400e;margin-bottom:4px;">📖 一時記憶（${pages.length}/5ページ・睡眠時に長期記憶へ定着）</div>`,
    pages.length === 0
      ? `<div style="color:#64748b;margin-bottom:6px;">（まだ白紙です）</div>`
      : pages.map((p, idx) => `<div style="background:#fefce8;border-left:3px solid #eab308;padding:3px 6px;margin-bottom:3px;border-radius:4px;"><b>${idx + 1}P(${p.time || ''}):</b> ${p.text}</div>`).join(''),
    `<hr style="border:0;border-top:1px dashed #cbd5e1;margin:5px 0;">`
  ].join('');

  document.getElementById('diary-logs').innerHTML = fivePageHtml + DIARY_LOGS.slice().reverse().map(l => `<div>・${l}</div>`).join('');
}

function saveSettings() {
  const jumpEl = document.getElementById('setting-jump-area');
  const jumpId = jumpEl ? jumpEl.value : '';
  if (jumpEl) jumpEl.value = '';

  const resChk = document.getElementById('setting-show-residents');
  if (resChk) {
    window.SHOW_RESIDENTS = Boolean(resChk.checked);
    safeStorage.setItem('show_residents_v1', window.SHOW_RESIDENTS ? '1' : '0');
    syncResidentsToggleUI();
  }
  const modelSel = document.getElementById('setting-groq-model');
  const modelMap = getGroqModelLabelMap();
  if (modelSel && modelMap[modelSel.value]) {
    safeStorage.setItem(GROQ_MANUAL_MODEL_STORAGE_KEY, modelSel.value);
    syncGroqModelSelectUI();
  }
  CAM_VISUAL_STYLE = document.getElementById('setting-cam-style').value || 'hide';
  safeStorage.setItem('cam_visual_style_v15', CAM_VISUAL_STYLE);
  ROBOT.sizeLevel = normalizeSizeKey(document.getElementById('setting-size-level').value);
  ROBOT.bodyType = normalizeBodyKey(document.getElementById('setting-body-type').value);
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  clampCharSubPosForBodySize();
  safeStorage.setItem('api_groq', document.getElementById('setting-groq-key').value.trim());

  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  if (typeof updateAreaAndPetBadgeUI === 'function') updateAreaAndPetBadgeUI();
  saveWorldState();
  closeModal('modal-settings');

  if (jumpId && typeof window.switchAreaById === 'function') {
    window.switchAreaById(jumpId, true);
  } else {
    showToast('⚙️ 設定を保存しました');
  }
}

function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.innerText = msg;
  t.style.opacity = '1';
  setTimeout(() => { t.style.opacity = '0'; }, 2400);
}
