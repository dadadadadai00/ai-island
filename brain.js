// ============================================================================
// 【新土台 3/8：brain.js】
// ・20種モーション・5×5体格定義・新6ゲージ5段階管理・統合ローカルセーブ基盤
// ・座標は VoxelWorld と完全共通の分割整数 { x, y, z } 一本のみ（二重座標・天井ワープ根絶）
// ・外部通信はGroq APIのみ（Firebase・住人・ガチャ・エリア切替の干渉コードを完全撤去）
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
  fat5:    { label: 'でぶっちょ', reqWidth: 5, scaleX: 1.82, scaleZ: 1.75 },
  fat4:    { label: 'ちょいでぶ', reqWidth: 4, scaleX: 1.45, scaleZ: 1.40 },
  normal3: { label: '標準',       reqWidth: 3, scaleX: 1.08, scaleZ: 1.05 },
  slim2:   { label: 'ちょいやせ', reqWidth: 2, scaleX: 0.72, scaleZ: 0.72 },
  slim1:   { label: 'やせっちょ', reqWidth: 1, scaleX: 0.38, scaleZ: 0.38 }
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
const WORLD_SAVE_KEY = 'ais_island_voxel_save_v1';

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

const safeStorage = {
  getItem(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  setItem(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  removeItem(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

// Groq使用モデルの手動固定管理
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
  if (typeof showToast === 'function') showToast(`🧠 モデル固定：${map[chosen]}`);
};

window.isResidentsVisible = function() { return false; };

// ============================================================================
// 【基本6ゲージ5段階状態判定（70〜100良好 / 40〜69普通 / 20〜39注意 / 1〜19危険 / 0限界）】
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
let DIARY_LOGS = ['🌱 1日目：3Dボクセル土台・特徴0・裏ゲージ0からスタート！'];

function createZeroRobotState() {
  return {
    unitModel: 1,
    gen: 1,
    rigType: 'box',
    pos: { x: 2, y: 0, z: 2 }, // 分割ボクセル座標（島中央 = x:2, y:0, z:2）
    rotY: Math.PI,
    sizeLevel: 'tiny',
    bodyType: 'slim1',
    posture: 'stand',
    emotion: 'normal',
    bulbEmotion: null,
    traits: { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    hiddenParams: { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    failStreaks:  { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    failDebt:     { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    longTermMemory: { goal: '', personality: '', learnings: '' },
    diaryPages: []
  };
}

let ROBOT = createZeroRobotState();

function getEffectiveParams() {
  const t = ROBOT.traits || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  const h = ROBOT.hiddenParams || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  return {
    adventure: Math.max(0, Math.min(200, (t.adventure || 0) + (h.adventure || 0))),
    art:       Math.max(0, Math.min(200, (t.art || 0) + (h.art || 0))),
    power:     Math.max(0, Math.min(200, (t.power || 0) + (h.power || 0))),
    kindness:  Math.max(0, Math.min(200, (t.kindness || 0) + (h.kindness || 0))),
    wisdom:    Math.max(0, Math.min(200, (t.wisdom || 0) + (h.wisdom || 0)))
  };
}

function applyRobotBulbColor() {
  if (typeof sharedBulbMat !== 'undefined' && sharedBulbMat) {
    const key = ROBOT.bulbEmotion || ROBOT.emotion || 'normal';
    sharedBulbMat.color.setHex(getExpressionSpec(key).bulb);
  }
}

// 体格変更時：現在位置 y を変えず（天井ワープ禁止）、天井クリアランスだけで立ち/しゃがみを判定
function syncPostureForCurrentCell() {
  if (!ROBOT || !ROBOT.pos) return;
  if (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.inWater) {
    ROBOT.posture = (window.ActionEngine.state.diveDepth || 0) > 0 ? 'dive' : 'swim';
    return;
  }
  const VW = window.VoxelWorld;
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  if (VW && typeof VW.getCeilingClearance === 'function') {
    const clear = VW.getCeilingClearance(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z, bSpec.reqWidth);
    if (ROBOT.posture === 'stand' && clear < sSpec.standH && clear >= sSpec.crawlH) {
      ROBOT.posture = 'crawl';
    }
  }
}

// ============================================================================
// 【統合ローカルセーブ／ロード／初期化】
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
  if (d.voxelWorld && window.VoxelWorld && typeof window.VoxelWorld.importState === 'function') {
    window.VoxelWorld.importState(d.voxelWorld);
  }
  if (Array.isArray(d.logs) && d.logs.length) DIARY_LOGS = d.logs;
  GAME_DAY = Math.max(1, Number(d.day) || 1);
  TIME_STEP = Math.max(0, Math.min(TURNS_PER_DAY - 1, Number(d.time) || 0));

  if (d.actionState && window.ActionEngine && typeof window.ActionEngine.importState === 'function') {
    window.ActionEngine.importState(d.actionState);
  }

  if (d.robot && d.robot.pos) {
    ROBOT = Object.assign(createZeroRobotState(), d.robot);
    ROBOT.rigType = (d.robot.rigType === 'stick') ? 'stick' : 'box';
    ROBOT.sizeLevel = normalizeSizeKey(d.robot.sizeLevel);
    ROBOT.bodyType = normalizeBodyKey(d.robot.bodyType);
    ROBOT.emotion = POSE_TABLE[d.robot.emotion] ? d.robot.emotion : 'normal';
    ROBOT.bulbEmotion = null;
    ROBOT.pos = {
      x: Math.round(Number(d.robot.pos.x) || 2),
      y: Math.round(Number(d.robot.pos.y) || 0),
      z: Math.round(Number(d.robot.pos.z) || 2)
    };
    ROBOT.traits = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.traits || {});
    ROBOT.hiddenParams = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.hiddenParams || {});
    ROBOT.failStreaks = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.failStreaks || {});
    ROBOT.failDebt = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.failDebt || {});
    ROBOT.longTermMemory = Object.assign({ goal: '', personality: '', learnings: '' }, d.robot.longTermMemory || {});
    ROBOT.diaryPages = Array.isArray(d.robot.diaryPages) ? d.robot.diaryPages.slice(-5) : [];
    syncPostureForCurrentCell();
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
    const raw = safeStorage.getItem(WORLD_SAVE_KEY);
    if (!raw) return;
    applyLoadedWorldData(JSON.parse(raw));
  } catch (e) {}
})();

function saveWorldState() {
  const msgEl = document.getElementById('message-box');
  const actEl = document.getElementById('history-action');
  const actionState = (window.ActionEngine && typeof window.ActionEngine.exportState === 'function')
    ? window.ActionEngine.exportState()
    : (window.ActionEngine && window.ActionEngine.state ? window.ActionEngine.state : null);
  const voxelWorld = (window.VoxelWorld && typeof window.VoxelWorld.exportState === 'function')
    ? window.VoxelWorld.exportState() : null;

  const payload = {
    life: life.exportSave(),
    robot: ROBOT,
    customWords: CUSTOM_WORDS_MAP,
    voxelWorld,
    logs: DIARY_LOGS.slice(-50),
    day: GAME_DAY,
    time: TIME_STEP,
    lastMessage: msgEl ? msgEl.innerText : '',
    lastAction: actEl ? actEl.innerText : '',
    actionState
  };
  safeStorage.setItem(WORLD_SAVE_KEY, JSON.stringify(payload));
  if (window.ActionEngine && typeof window.ActionEngine.saveState === 'function') {
    window.ActionEngine.saveState();
  }
}

function resetGameDirectly() {
  [
    WORLD_SAVE_KEY,
    'ais_island_v30_core',
    'ais_island_action_state_v1',
    'ais_island_action_state_v2',
    'ais_island_action_state_v3',
    'ais_island_timemachine_v1',
    'ais_island_timemachine_v2',
    'island_spacecore_v15',
    'rules_dig_state_v7_0_clean',
    'island_sky_time_v19'
  ].forEach(k => safeStorage.removeItem(k));
  location.reload();
}

// ============================================================================
// 【位置ラベル・UI表示ヘルパー】
// ============================================================================
function getRobotHeightLevel() {
  if (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.inWater) return -99;
  const VW = window.VoxelWorld;
  if (VW && !VW.isLandXZ(ROBOT.pos.x, ROBOT.pos.z)) return -99;
  return Number.isFinite(ROBOT.pos.y) ? ROBOT.pos.y : 0;
}

function formatHeightText(yVal) {
  if (yVal === -99) {
    const d = (window.ActionEngine && window.ActionEngine.state) ? (window.ActionEngine.state.diveDepth || 0) : 0;
    return d > 0 ? `海中(深さ${d})` : '海面(泳ぎ)';
  }
  if (yVal > 0) return `地上+${yVal}段`;
  if (yVal === 0) return '地表(高さ0)';
  return `地下${yVal}段`;
}

function getActiveBrainBadgeText() {
  const on = (safeStorage.getItem('ai_comm_enabled') === '1');
  if (on && (safeStorage.getItem('api_groq') || '').trim()) return '🔄 輪っか稼働(実通信)';
  if (on) return '⚠️ Groqキー未設定';
  return '⏸️ 通信OFF(輪っか停止)';
}

async function executeTurn() {
  showToast('⏸️ 通信コア読込待機中または通信OFFです');
}

// ============================================================================
// 📖 日記帳・キャラの特徴・基本表現モーダル・補助ボタン
// ============================================================================
function setTinySlimPreset() {
  ROBOT.sizeLevel = 'tiny';
  ROBOT.bodyType = 'slim1';
  syncPostureForCurrentCell();
  ROBOT.emotion = 'joy';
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
  syncPostureForCurrentCell();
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
  syncPostureForCurrentCell();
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

function cancelExpressionModal() { closeModal('modal-expressions'); }

function cycleBodyAndCrawlTest() {
  const sizeOrder = ['tiny', 'small', 'medium', 'large', 'giant'];
  const bodyOrder = ['slim1', 'slim2', 'normal3', 'fat4', 'fat5'];
  const nextIdx = (sizeOrder.indexOf(ROBOT.sizeLevel) + 1) % sizeOrder.length;
  ROBOT.sizeLevel = sizeOrder[nextIdx];
  ROBOT.bodyType = bodyOrder[nextIdx];
  syncPostureForCurrentCell();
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

function quickDropApple() {
  const VW = window.VoxelWorld;
  if (!VW || !VW.isLandXZ(ROBOT.pos.x, ROBOT.pos.z)) {
    showToast('海上にはリンゴを置けません');
    closeFanMenu();
    return;
  }
  VW.addItem('apple', ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z, 1);
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  saveWorldState();
  closeFanMenu();
  showToast('🍎 足元にリンゴを1個置きました');
}

function quickStackSubStep() {
  const VW = window.VoxelWorld;
  if (!VW || !VW.isLandXZ(ROBOT.pos.x, ROBOT.pos.z)) {
    showToast('海上には積めません');
    closeFanMenu();
    return;
  }
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  if (VW.isSpringOverlap(ROBOT.pos.x, ROBOT.pos.z, bSpec.reqWidth)) {
    showToast('湧き水の上には積めません');
    closeFanMenu();
    return;
  }
  const clear = VW.getCeilingClearance(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z, bSpec.reqWidth);
  if (clear <= sSpec.standH || ROBOT.pos.y >= VW.CONST.MAX_Y - 1) {
    showToast('頭上に余裕がないため積めません');
    closeFanMenu();
    return;
  }
  const { minOff, maxOff } = VW.getFootprintBounds(bSpec.reqWidth);
  for (let ox = minOff; ox <= maxOff; ox++) {
    for (let oz = minOff; oz <= maxOff; oz++) {
      const tx = ROBOT.pos.x + ox, tz = ROBOT.pos.z + oz;
      if (VW.isLandXZ(tx, tz) && !VW.isSolid(tx, ROBOT.pos.y, tz)) {
        VW.set(tx, ROBOT.pos.y, tz, VW.CONST.BLOCK.LOOSE_SOIL);
      }
    }
  }
  ROBOT.pos.y += 1;
  syncPostureForCurrentCell();
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  closeFanMenu();
  showToast('🪜 足元に分割1ブロックを積みました');
}

function openModal(id) {
  if (typeof activePointers !== 'undefined') activePointers.clear();
  if (typeof isDragging !== 'undefined') isDragging = false;
  if (id === 'modal-diary') renderDiaryModal();
  if (id === 'modal-settings') {
    if (typeof window.switchSettingsTab === 'function') window.switchSettingsTab('chara');
    syncGroqModelSelectUI();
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
  document.getElementById('diary-robo-height').innerText = `現在：${formatHeightText(getRobotHeightLevel())} (${ROBOT.pos.x},${ROBOT.pos.y},${ROBOT.pos.z}) / 高さ：${sSpec.label}(${sSpec.subH}) / 太さ：${bSpec.label}(${bSpec.reqWidth})`;
  document.getElementById('diary-step-rule').innerText = `👣 1T歩数:${stepMax}分割 / 🪜 階段:${sSpec.stairMax} / ✋ 素手掘り:${digQuota}個(リーチ${sSpec.subH}段)${metaNote}`;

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
    dpEl.innerText = `🍎 西端交換所：土 ${exDep}/5個`;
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
    if (!ltm.goal && !ltm.personality && !ltm.learnings) {
      ltmEl.innerHTML = '（まだ白紙です。眠る・休むを選ぶと今日の体験からAI自身が要約して記憶を育てます）';
    } else {
      ltmEl.innerHTML = [
        `<b>🎯 今の目標：</b>${ltm.goal || 'なし'}`,
        `<b>🌱 育った個性：</b>${ltm.personality || 'なし'}`,
        `<b>📚 体験と学び：</b>${ltm.learnings || 'なし'}`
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
  const modelSel = document.getElementById('setting-groq-model');
  const modelMap = getGroqModelLabelMap();
  if (modelSel && modelMap[modelSel.value]) {
    safeStorage.setItem(GROQ_MANUAL_MODEL_STORAGE_KEY, modelSel.value);
    syncGroqModelSelectUI();
  }
  ROBOT.sizeLevel = normalizeSizeKey(document.getElementById('setting-size-level').value);
  ROBOT.bodyType = normalizeBodyKey(document.getElementById('setting-body-type').value);
  syncPostureForCurrentCell();
  safeStorage.setItem('api_groq', document.getElementById('setting-groq-key').value.trim());

  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  closeModal('modal-settings');
  showToast('⚙️ 設定を保存しました');
}

function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.innerText = msg;
  t.style.opacity = '1';
  setTimeout(() => { t.style.opacity = '0'; }, 2400);
}
