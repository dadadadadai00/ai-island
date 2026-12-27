// ============================================================================
// 【新土台 5/9：brain.js（#1空の水ボトル・#3入出庫バグチェック視覚化対応版）】
// ・20種モーション・新6ゲージ5段階管理・統合ローカルセーブ基盤（v4）
// ・#1 [I13]空の水ボトルのアイコン定義を追加
// ・#3 入出庫バグチェック（デフォルトOFF・設定でON/OFF）による
//   1行検算バー(緑/黄/赤)＋マス色枠・増減バッジ・反対側所持数表示を共通化
// ・resetGameDirectly() でアクション・ワールド・タイムマシンキーを動的・完全消去
//   （Groq APIキー・モデル選択・通信ON/OFFは保持）
// ・日記帳3タブ・宝箱ウィンドウ・交換所＆保管庫3秒点滅連動を維持
// ============================================================================
const DEFAULT_EXPRESSIONS = [
  { key: 'normal',   icon: '🙂', label: '通常',           bulb: 0xfacc15 },
  { key: 'joy',      icon: '😆', label: '喜ぶ',           bulb: 0xf472b6 },
  { key: 'anger',    icon: '😡', label: '怒る',           bulb: 0xef4444 },
  { key: 'sad',      icon: '😭', label: '悲しむ',         bulb: 0x38bdf8 },
  { key: 'fun',      icon: '🎵', label: '楽しむ',         bulb: 0x34d399 },
  { key: 'fear',     icon: '😰', label: '怖がる',         bulb: 0x8b5cf6 },
  { key: 'shiver',   icon: '🥶', label: '震える',         bulb: 0x60a5fa },
  { key: 'hot',      icon: '🥵', label: '暑がる',         bulb: 0xf97316 },
  { key: 'think',    icon: '💡', label: '考える',         bulb: 0xfef08a },
  { key: 'surprise', icon: '😲', label: '驚く',           bulb: 0xf87171 },
  { key: 'wave',     icon: '👋', label: '挨拶',           bulb: 0x4ade80 },
  { key: 'sleep',    icon: '💤', label: '居眠り',         bulb: 0x94a3b8 },
  { key: 'swing_v',  icon: '✋', label: '縦に振る・掘る', bulb: 0xfb923c, tool: false },
  { key: 'swing_h',  icon: '🌊', label: '横に払う・泳ぐ', bulb: 0x2dd4bf, tool: false },
  { key: 'pickup',   icon: '🤲', label: '拾う・置く',     bulb: 0xa3e635 },
  { key: 'carry',    icon: '🎁', label: '抱える・渡す',   bulb: 0xfbbf24 },
  { key: 'push',     icon: '🦵', label: '押す・蹴る',     bulb: 0xf87171 },
  { key: 'run',      icon: '🏃', label: '走る・急ぐ',     bulb: 0x38bdf8 },
  { key: 'peek',     icon: '🔍', label: 'のぞき込む',     bulb: 0xc084fc },
  { key: 'struggle', icon: '🌀', label: '模索・奮闘する', bulb: 0xf43f5e }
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

// キャラの特徴・裏ゲージはテスト土台で一時停止
const TRAITS_SYSTEM_LOCKED = window.TRAITS_SYSTEM_LOCKED = true;

let currentDiaryMainTab = 'report';
const TURNS_PER_DAY = 25;
const CALENDAR_CONFIG = window.CALENDAR_CONFIG = {
  TURNS_PER_DAY: 25,
  DAYS_PER_MONTH: 5,
  MONTHS_PER_YEAR: 12,
  DAYS_PER_YEAR: 60,     // 5日×12ヶ月＝1年60日
  START_MONTH: 3,        // 3月1日（春）スタート
  LIFESPAN_AGE_MAX: 100  // 1年（60日＝1500ターン）で100歳に到達する土台
};
const WORLD_SAVE_KEY = 'ais_island_voxel_save_v4';
const ZONE_FEATURE_STORAGE_KEY = 'ais_island_zone_enabled_v1';
const RANGE_OVERLAY_STORAGE_KEY = 'ais_island_range_overlay_v1';
const TRANSFER_AUDIT_STORAGE_KEY = 'ais_island_transfer_audit_v1';

const MEMORY_LIMITS = window.MEMORY_LIMITS = {
  RECENT: 5,
  IMPORTANT: 3,
  OUTCOMES: 2
};

function createEmptyMemoryReport() {
  return {
    recent: [],
    important: [],
    outcomes: []
  };
}

function normalizeMemoryReport(raw) {
  const base = createEmptyMemoryReport();
  if (!raw || typeof raw !== 'object') return base;
  if (Array.isArray(raw.recent)) {
    base.recent = raw.recent.filter(Boolean).slice(-MEMORY_LIMITS.RECENT);
  }
  if (Array.isArray(raw.important)) {
    base.important = raw.important.filter(Boolean).slice(-MEMORY_LIMITS.IMPORTANT);
  }
  if (Array.isArray(raw.outcomes)) {
    base.outcomes = raw.outcomes.filter(Boolean).slice(-MEMORY_LIMITS.OUTCOMES);
  }
  return base;
}

function getSeasonInfoByMonth(month) {
  const m = ((Math.floor(Number(month) || 1) - 1) % 12 + 12) % 12 + 1;
  if (m >= 3 && m <= 5)  return { key: 'spring', label: '春', icon: '🌸', en: 'SPRING' };
  if (m >= 6 && m <= 8)  return { key: 'summer', label: '夏', icon: '☀️', en: 'SUMMER' };
  if (m >= 9 && m <= 11) return { key: 'autumn', label: '秋', icon: '🍂', en: 'AUTUMN' };
  return                        { key: 'winter', label: '冬', icon: '❄️', en: 'WINTER' };
}
window.getSeasonInfoByMonth = getSeasonInfoByMonth;

function getCalendarInfo(day = GAME_DAY, step = TIME_STEP) {
  const cfg = CALENDAR_CONFIG;
  const safeDay = Math.max(1, Math.floor(Number(day) || 1));
  const safeStep = Math.max(0, Math.min(cfg.TURNS_PER_DAY - 1, Math.floor(Number(step) || 0)));
  const elapsedDays = safeDay - 1;
  const year = Math.floor(elapsedDays / cfg.DAYS_PER_YEAR) + 1;
  const totalMonthsFromStart = Math.floor(elapsedDays / cfg.DAYS_PER_MONTH);
  const month = ((cfg.START_MONTH - 1 + totalMonthsFromStart) % cfg.MONTHS_PER_YEAR) + 1;
  const dayOfMonth = (elapsedDays % cfg.DAYS_PER_MONTH) + 1;
  const season = getSeasonInfoByMonth(month);
  const totalTurns = elapsedDays * cfg.TURNS_PER_DAY + safeStep;
  const yearTurns = cfg.DAYS_PER_YEAR * cfg.TURNS_PER_DAY;
  const rawAge = (totalTurns / yearTurns) * cfg.LIFESPAN_AGE_MAX;
  const age = Math.max(0, Math.min(cfg.LIFESPAN_AGE_MAX, Math.floor(rawAge)));
  const ageExact = Math.max(0, Math.min(cfg.LIFESPAN_AGE_MAX, Number(rawAge.toFixed(1))));
  const dateLabel = `${month}月${dayOfMonth}日`;
  const fullDateLabel = `${year}年目 ${dateLabel}(${season.label})`;
  const shortHeaderLabel = `${season.icon} ${dateLabel}(${season.label}) ${age}歳`;
  return {
    day: safeDay,
    step: safeStep,
    elapsedDays,
    year,
    month,
    dayOfMonth,
    seasonKey: season.key,
    seasonLabel: season.label,
    seasonIcon: season.icon,
    seasonEn: season.en,
    totalTurns,
    age,
    ageExact,
    lifespanMax: cfg.LIFESPAN_AGE_MAX,
    dateLabel,
    fullDateLabel,
    shortHeaderLabel
  };
}
window.getCalendarInfo = getCalendarInfo;

function getTimePeriodInfo(step = TIME_STEP) {
  const s = Math.max(0, Math.min(TURNS_PER_DAY - 1, Math.floor(Number(step) || 0)));
  if (s < 5)  return { label: '☀️ 朝',   short: '朝',   en: 'MORNING',    phaseIdx: 0, skyHex: 0x0f1d36, starOpacity: 0.55 };
  if (s < 10) return { label: '🌤️ 昼',   short: '昼',   en: 'NOON',       phaseIdx: 1, skyHex: 0x152c52, starOpacity: 0.40 };
  if (s < 15) return { label: '🌇 夕方', short: '夕方', en: 'EVENING',    phaseIdx: 2, skyHex: 0x1e1638, starOpacity: 0.78 };
  if (s < 20) return { label: '🌙 夜',   short: '夜',   en: 'NIGHT',      phaseIdx: 3, skyHex: 0x070d19, starOpacity: 0.95 };
  return             { label: '🌌 深夜', short: '深夜', en: 'LATE_NIGHT', phaseIdx: 4, skyHex: 0x030712, starOpacity: 1.00 };
}

function getExpressionSpec(key) {
  return DEFAULT_EXPRESSIONS.find(e => e.key === key) || DEFAULT_EXPRESSIONS[0];
}

// キャラテスト統一：極小(tiny)×やせっちょ(slim1)の1×1×1に固定
function normalizeSizeKey() { return 'tiny'; }
function normalizeBodyKey() { return 'slim1'; }

const safeStorageMem = Object.create(null);
const safeStorage = {
  getItem(k) {
    try {
      const v = localStorage.getItem(k);
      return v !== null ? v : (Object.prototype.hasOwnProperty.call(safeStorageMem, k) ? safeStorageMem[k] : null);
    } catch (e) {
      return Object.prototype.hasOwnProperty.call(safeStorageMem, k) ? safeStorageMem[k] : null;
    }
  },
  setItem(k, v) {
    const str = String(v);
    safeStorageMem[k] = str;
    try { localStorage.setItem(k, str); } catch (e) {}
  },
  removeItem(k) {
    delete safeStorageMem[k];
    try { localStorage.removeItem(k); } catch (e) {}
  }
};

function isZoneFeatureEnabled() {
  return safeStorage.getItem(ZONE_FEATURE_STORAGE_KEY) === '1';
}
window.isZoneFeatureEnabled = isZoneFeatureEnabled;

function syncZoneFeatureToggleUI() {
  const on = isZoneFeatureEnabled();
  const chk = document.getElementById('setting-zone-toggle');
  if (chk) chk.checked = on;
  const lbl = document.getElementById('zone-toggle-label');
  if (lbl) {
    lbl.innerText = on
      ? '🔥 ゾーン機能 ON（充実85以上で発動）'
      : '⏸️ ゾーン機能 OFF（デフォルト）';
  }
}
window.syncZoneFeatureToggleUI = syncZoneFeatureToggleUI;

window.toggleZoneFeature = function(isOn) {
  const on = Boolean(isOn);
  safeStorage.setItem(ZONE_FEATURE_STORAGE_KEY, on ? '1' : '0');
  if (typeof life !== 'undefined' && life && typeof life.clamp === 'function') life.clamp();
  syncZoneFeatureToggleUI();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  if (typeof saveWorldState === 'function') saveWorldState();
  if (typeof showToast === 'function') {
    showToast(on ? '🔥 ゾーン機能をONにしました' : '⏸️ ゾーン機能をOFFにしました');
  }
};

function isRangeOverlayEnabled() {
  return safeStorage.getItem(RANGE_OVERLAY_STORAGE_KEY) === '1';
}
window.isRangeOverlayEnabled = isRangeOverlayEnabled;

function syncRangeOverlayToggleUI() {
  const on = isRangeOverlayEnabled();
  const chk = document.getElementById('setting-range-overlay-toggle');
  if (chk) chk.checked = on;
  const lbl = document.getElementById('range-overlay-toggle-label');
  if (lbl) {
    lbl.innerText = on
      ? '🗺️ 行動範囲の可視化 ON（到達外を暗転）'
      : '🗺️ 行動範囲の可視化 OFF（デフォルト）';
  }
}
window.syncRangeOverlayToggleUI = syncRangeOverlayToggleUI;

window.toggleRangeOverlay = function(isOn) {
  const on = Boolean(isOn);
  safeStorage.setItem(RANGE_OVERLAY_STORAGE_KEY, on ? '1' : '0');
  syncRangeOverlayToggleUI();
  if (typeof window.updateReachableRangeVisual === 'function') {
    window.updateReachableRangeVisual(true);
  }
  if (typeof showToast === 'function') {
    showToast(on ? '🗺️ 行動範囲の可視化をONにしました' : '🗺️ 行動範囲の可視化をOFFにしました');
  }
};

// #3 入出庫バグチェック（デフォルトOFF・設定でON/OFF）
function isTransferAuditDebugEnabled() {
  return safeStorage.getItem(TRANSFER_AUDIT_STORAGE_KEY) === '1';
}
window.isTransferAuditDebugEnabled = isTransferAuditDebugEnabled;

function syncTransferAuditToggleUI() {
  const on = isTransferAuditDebugEnabled();
  const cb = document.getElementById('setting-debug-transfer-audit');
  if (cb && cb.checked !== on) cb.checked = on;
}
window.syncTransferAuditToggleUI = syncTransferAuditToggleUI;

window.setTransferAuditDebugEnabled = function(flag) {
  const on = Boolean(flag);
  safeStorage.setItem(TRANSFER_AUDIT_STORAGE_KEY, on ? '1' : '0');
  syncTransferAuditToggleUI();
  syncRobotBagUI();
  if (typeof window.updateReachableRangeVisual === 'function') {
    window.updateReachableRangeVisual(true);
  }
};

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

function getGaugeStatusInfo(val) {
  const v = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
  if (v >= 70) return { level: 5, label: '良好', en: 'GOOD',     isLow: false, isLimit: false };
  if (v >= 50) return { level: 4, label: '普通', en: 'OK',       isLow: false, isLimit: false };
  if (v >= 30) return { level: 3, label: '注意', en: 'WARN',     isLow: false, isLimit: false };
  if (v >= 1)  return { level: 2, label: '危険', en: 'DANGER',   isLow: true,  isLimit: false };
  return              { level: 1, label: '限界', en: 'CRITICAL', isLow: true,  isLimit: true  };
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
    this.isZone       = Boolean(isZoneFeatureEnabled() && this.fulfillment >= 85);
  }
  clamp() {
    this.health       = Math.max(0, Math.min(100, Math.round(this.health)));
    this.thirst       = Math.max(0, Math.min(100, Math.round(this.thirst)));
    this.hunger       = Math.max(0, Math.min(100, Math.round(this.hunger)));
    this.energy       = Math.max(0, Math.min(100, Math.round(this.energy)));
    this.fulfillment  = Math.max(0, Math.min(100, Math.round(this.fulfillment)));
    this.expConfirmed = Math.max(0, Math.round(this.expConfirmed));
    this.expToday     = Math.max(0, Math.round(this.expToday));
    this.isZone       = Boolean(isZoneFeatureEnabled() && this.fulfillment >= 85);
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
  { name: '北',         en: 'N',  dx: 0,  dz: -1, rot: Math.PI,          isDiag: false },
  { name: '南',         en: 'S',  dx: 0,  dz: 1,  rot: 0,                isDiag: false },
  { name: '東',         en: 'E',  dx: 1,  dz: 0,  rot: Math.PI / 2,      isDiag: false },
  { name: '西',         en: 'W',  dx: -1, dz: 0,  rot: -Math.PI / 2,     isDiag: false },
  { name: '北西(斜め)', en: 'NW', dx: -1, dz: -1, rot: -Math.PI * 0.75,  isDiag: true },
  { name: '北東(斜め)', en: 'NE', dx: 1,  dz: -1, rot: Math.PI * 0.75,   isDiag: true },
  { name: '南西(斜め)', en: 'SW', dx: -1, dz: 1,  rot: -Math.PI * 0.25,  isDiag: true },
  { name: '南東(斜め)', en: 'SE', dx: 1,  dz: 1,  rot: Math.PI * 0.25,   isDiag: true }
];

function getDirObjFromRot(rotY) {
  let best = ALL_DIRS[0], minDiff = 999;
  ALL_DIRS.forEach(d => {
    const diff = Math.abs(Math.atan2(Math.sin(rotY - d.rot), Math.cos(rotY - d.rot)));
    if (diff < minDiff) { minDiff = diff; best = d; }
  });
  return best;
}

function getDirNameFromRot(rotY) { return getDirObjFromRot(rotY).name; }
function getDirEnFromRot(rotY) { return getDirObjFromRot(rotY).en; }

let life = new LifeCore(), GAME_DAY = 1, TIME_STEP = 0;
let DIARY_LOGS = ['🌸 1年目 3月1日(春)：新しい朝が始まった。'];

function createZeroRobotState() {
  return {
    unitModel: 1,
    gen: 1,
    rigType: 'box',
    pos: { x: 2, y: 0, z: 2 },
    rotY: Math.PI,
    sizeLevel: 'tiny',
    bodyType: 'slim1',
    posture: 'stand',
    emotion: 'normal',
    bulbEmotion: null,
    sleepTurnsLeft: 0,
    isResting: false,
    insideBuildingId: null,
    traits: { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    hiddenParams: { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    failStreaks:  { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    failDebt:     { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 },
    diaryPages: [],
    memoryReport: createEmptyMemoryReport()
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

function syncPostureForCurrentCell() {
  if (!ROBOT || !ROBOT.pos) return;
  if (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.inWater) {
    ROBOT.posture = (window.ActionEngine.state.diveDepth || 0) > 0 ? 'dive' : 'swim';
    return;
  }
  const VW = window.VoxelWorld;
  const bIn = (VW && typeof VW.getBuildingAt === 'function')
    ? VW.getBuildingAt(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z) : null;
  ROBOT.insideBuildingId = bIn ? bIn.id : null;
  if (bIn) return;

  const sSpec = SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS.slim1;
  if (VW && typeof VW.getCeilingClearance === 'function') {
    const clear = VW.getCeilingClearance(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z, bSpec.reqWidth);
    if (ROBOT.posture === 'stand' && clear < sSpec.standH && clear >= sSpec.crawlH) {
      ROBOT.posture = 'crawl';
    }
  }
}

window._PENDING_LOADED_WORLD_DATA = null;

function applyLoadedWorldData(d) {
  if (!d || typeof d !== 'object') return;
  window._PENDING_LOADED_WORLD_DATA = d;

  if (d.life) life = new LifeCore(d.life);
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
    delete ROBOT.longTermMemory;
    ROBOT.rigType = (d.robot.rigType === 'stick') ? 'stick' : 'box';
    ROBOT.sizeLevel = 'tiny';
    ROBOT.bodyType = 'slim1';
    ROBOT.emotion = POSE_TABLE[d.robot.emotion] ? d.robot.emotion : 'normal';
    ROBOT.bulbEmotion = null;
    ROBOT.sleepTurnsLeft = Math.max(0, Math.floor(Number(d.robot.sleepTurnsLeft) || 0));
    ROBOT.isResting = Boolean(d.robot.isResting);
    ROBOT.insideBuildingId = d.robot.insideBuildingId ? String(d.robot.insideBuildingId) : null;
    ROBOT.pos = {
      x: Math.round(Number(d.robot.pos.x) || 2),
      y: Math.round(Number(d.robot.pos.y) || 0),
      z: Math.round(Number(d.robot.pos.z) || 2)
    };
    ROBOT.traits = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.traits || {});
    ROBOT.hiddenParams = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.hiddenParams || {});
    ROBOT.failStreaks = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.failStreaks || {});
    ROBOT.failDebt = Object.assign({ adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }, d.robot.failDebt || {});
    ROBOT.memoryReport = normalizeMemoryReport(d.robot.memoryReport);
    ROBOT.diaryPages = Array.isArray(d.robot.diaryPages) ? d.robot.diaryPages.slice(-MEMORY_LIMITS.RECENT) : [];
    if (!ROBOT.memoryReport.recent.length && ROBOT.diaryPages.length) {
      ROBOT.memoryReport.recent = ROBOT.diaryPages.slice(-MEMORY_LIMITS.RECENT);
    }
    syncPostureForCurrentCell();
  }

  if (d.lastMessage && typeof d.lastMessage === 'string') {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = d.lastMessage;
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
  const actionState = (window.ActionEngine && typeof window.ActionEngine.exportState === 'function')
    ? window.ActionEngine.exportState()
    : (window.ActionEngine && window.ActionEngine.state ? window.ActionEngine.state : null);
  const voxelWorld = (window.VoxelWorld && typeof window.VoxelWorld.exportState === 'function')
    ? window.VoxelWorld.exportState() : null;

  const payload = {
    life: life.exportSave(),
    robot: ROBOT,
    voxelWorld,
    logs: DIARY_LOGS.slice(-50),
    day: GAME_DAY,
    time: TIME_STEP,
    lastMessage: msgEl ? msgEl.innerText : '',
    actionState
  };
  safeStorage.setItem(WORLD_SAVE_KEY, JSON.stringify(payload));
  if (window.ActionEngine && typeof window.ActionEngine.saveState === 'function') {
    window.ActionEngine.saveState();
  }
}

function resetGameDirectly() {
  if (typeof cancelBagAcquireModalAnimation === 'function') cancelBagAcquireModalAnimation(true);
  const keysToRemove = new Set([
    WORLD_SAVE_KEY,
    'ais_island_voxel_save_v3',
    'ais_island_voxel_save_v2',
    'ais_island_voxel_save_v1',
    'ais_island_v30_core',
    'ais_island_action_state_v1',
    'ais_island_action_state_v2',
    'ais_island_action_state_v3',
    'ais_island_action_state_v4',
    'ais_island_action_state_v5',
    'ais_island_action_state_v6',
    'ais_island_action_state_v7',
    'ais_island_timemachine_v1',
    'ais_island_timemachine_v2',
    'ais_island_timemachine_v3',
    'ais_island_timemachine_v4',
    'ais_island_timemachine_v5',
    'ais_island_timemachine_v6',
    'island_spacecore_v15',
    'rules_dig_state_v7_0_clean',
    'island_sky_time_v19'
  ]);

  if (window.ActionEngine && window.ActionEngine.CONST && window.ActionEngine.CONST.STORAGE_KEY) {
    keysToRemove.add(window.ActionEngine.CONST.STORAGE_KEY);
  }
  try {
    if (typeof localStorage !== 'undefined') {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (
          k.startsWith('ais_island_action_state_')
          || k.startsWith('ais_island_voxel_save_')
          || k.startsWith('ais_island_timemachine_')
        )) {
          keysToRemove.add(k);
        }
      }
    }
  } catch (e) {}

  keysToRemove.forEach(k => safeStorage.removeItem(k));
  window._PENDING_LOADED_WORLD_DATA = null;
  if (window.AICommCore && typeof window.AICommCore.clearTimeMachine === 'function') {
    window.AICommCore.clearTimeMachine();
  }
  location.reload();
}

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
// 🎒 持ち物・🧰 宝箱（横並び5枠）・🏪 交換所・📦 保管庫 UI共通描画＆#3検算バー
// ============================================================================
const BAG_ICON_MAP = {
  soil:               { icon: '🟫', label: '土' },
  water_bottle:       { icon: '💧', label: '水ボトル' },
  empty_water_bottle: { icon: '🧴', label: '空の水ボトル' },
  onigiri:            { icon: '🍙', label: 'おにぎり' },
  gem:                { icon: '💎', label: '宝石' },
  spring_item:        { icon: '⛲', label: '湧き水のもと' },
  seed:               { icon: '🌱', label: '種' },
  apple:              { icon: '🍎', label: 'リンゴ' },
  flower:             { icon: '🌸', label: '花' },
  stone:              { icon: '🪨', label: '石' },
  wood:               { icon: '🪵', label: '木' },
  oil:                { icon: '🛢️', label: 'オイル' },
  grass:              { icon: '🌿', label: '草' },
  coconut:            { icon: '🥥', label: 'ヤシの実' },
  branch:             { icon: '🪵', label: '枝' },
  fiber:              { icon: '🧵', label: '繊維' },
  fishing_rod:        { icon: '🎣', label: '釣り竿' },
  fish:               { icon: '🐟', label: '魚' },
  large_leaf:         { icon: '🍃', label: '大きな葉' },
  clay:               { icon: '🧱', label: '粘土' },
  driftwood:          { icon: '🪵', label: '流木' }
};

let currentChestModalId = null;
let chestAutoCloseTimer = null;

const facilityFlashState = {
  exchangeKey: null,
  exchangeExpiresAt: 0,
  exchangeTimer: null,
  storageItemId: null,
  storageExpiresAt: 0,
  storageTimer: null
};

function isModalVisibleById(id) {
  const el = document.getElementById(id);
  return Boolean(el && (el.classList.contains('active') || el.style.display === 'flex'));
}

function clearExchangeFlash() {
  if (facilityFlashState.exchangeTimer) {
    clearTimeout(facilityFlashState.exchangeTimer);
    facilityFlashState.exchangeTimer = null;
  }
  facilityFlashState.exchangeKey = null;
  facilityFlashState.exchangeExpiresAt = 0;
}

function clearStorageFlash() {
  if (facilityFlashState.storageTimer) {
    clearTimeout(facilityFlashState.storageTimer);
    facilityFlashState.storageTimer = null;
  }
  facilityFlashState.storageItemId = null;
  facilityFlashState.storageExpiresAt = 0;
}

function triggerExchangeFlash(key = 'deposit', durationMs = 3000) {
  if (!isModalVisibleById('modal-exchange')) return;
  clearExchangeFlash();
  const dur = Math.max(500, Number(durationMs) || 3000);
  facilityFlashState.exchangeKey = String(key || 'deposit');
  facilityFlashState.exchangeExpiresAt = performance.now() + dur;
  renderExchangeModal();
  facilityFlashState.exchangeTimer = setTimeout(() => {
    clearExchangeFlash();
    if (isModalVisibleById('modal-exchange')) renderExchangeModal();
  }, dur);
}
window.triggerExchangeFlash = triggerExchangeFlash;

function triggerStorageFlash(itemId = null, durationMs = 3000) {
  if (!isModalVisibleById('modal-storage')) return;
  clearStorageFlash();
  const dur = Math.max(500, Number(durationMs) || 3000);
  facilityFlashState.storageItemId = itemId ? String(itemId) : '__all__';
  facilityFlashState.storageExpiresAt = performance.now() + dur;
  renderStorageModal();
  facilityFlashState.storageTimer = setTimeout(() => {
    clearStorageFlash();
    if (isModalVisibleById('modal-storage')) renderStorageModal();
  }, dur);
}
window.triggerStorageFlash = triggerStorageFlash;

function clearChestAutoCloseTimer() {
  if (chestAutoCloseTimer) {
    clearTimeout(chestAutoCloseTimer);
    chestAutoCloseTimer = null;
  }
}

function findChestObjById(chestId) {
  const VW = window.VoxelWorld;
  if (!VW || typeof VW.getChests !== 'function') return null;
  const list = VW.getChests();
  if (!list.length) return null;
  if (chestId) {
    const hit = list.find(c => c && c.id === chestId);
    if (hit) return hit;
  }
  return list[0];
}

// #3 共通1行検算バー描画（モーダル内に要素がなければ自動生成して先頭ヘッダー直下へ挿入）
function getActiveTransferAudit() {
  if (!isTransferAuditDebugEnabled()) return null;
  const AE = window.ActionEngine;
  return (AE && typeof AE.getLastTransferAudit === 'function') ? AE.getLastTransferAudit() : null;
}

function ensureTransferAuditBar(modalId, barId) {
  let bar = document.getElementById(barId);
  if (bar) return bar;
  const modal = document.getElementById(modalId);
  if (!modal) return null;
  const content = modal.querySelector('.modal-content');
  const header = modal.querySelector('.mini-modal-header');
  if (!content || !header) return null;
  bar = document.createElement('div');
  bar.id = barId;
  bar.className = 'transfer-audit-bar';
  bar.style.display = 'none';
  header.insertAdjacentElement('afterend', bar);
  return bar;
}

function renderTransferAuditBar(modalId, barId, containerType, containerId = null) {
  const bar = ensureTransferAuditBar(modalId, barId);
  if (!bar) return null;
  if (!isTransferAuditDebugEnabled()) {
    bar.style.display = 'none';
    return null;
  }
  const audit = getActiveTransferAudit();
  bar.style.display = 'block';
  bar.classList.remove('audit-green', 'audit-yellow', 'audit-red', 'audit-idle');

  if (!audit) {
    bar.classList.add('audit-idle');
    bar.textContent = '🟢 検算待機中｜入出庫を実行すると位置・向き・増減・API一致を自動表示';
    return null;
  }

  const matched = (containerType === 'bag')
    || (audit.containerType === containerType && (!containerId || audit.containerId === containerId));
  const statusCls = audit.status === 'red' ? 'audit-red' : (audit.status === 'yellow' ? 'audit-yellow' : 'audit-green');
  bar.classList.add(matched ? statusCls : 'audit-idle');
  bar.textContent = matched
    ? audit.barText
    : `ℹ️ 直前の入出庫(${audit.containerName}): ${audit.barText}`;
  return matched ? audit : null;
}

function decorateSlotWithAudit(slotEl, itemId, audit, viewSide) {
  if (!slotEl || !itemId || !audit || !Array.isArray(audit.movedItems)) return;
  const hit = audit.movedItems.find(m => m && m.id === itemId);
  if (!hit) return;
  const cls = audit.status === 'red' ? 'audit-slot-red' : (audit.status === 'yellow' ? 'audit-slot-yellow' : 'audit-slot-green');
  slotEl.classList.add(cls);

  const delta = (viewSide === 'bag') ? hit.deltaBag : hit.deltaContainer;
  if (delta !== 0) {
    const badge = document.createElement('span');
    badge.className = 'slot-audit-delta ' + (delta > 0 ? 'plus' : 'minus');
    badge.textContent = delta > 0 ? `+${delta}` : `${delta}`;
    slotEl.appendChild(badge);
  }

  const oppPrefix = (viewSide === 'bag')
    ? (audit.containerType === 'chest' ? '箱' : (audit.containerType === 'exchange' ? '交' : '庫'))
    : '袋';
  const oppVal = (viewSide === 'bag') ? hit.containerAfter : hit.bagAfter;
  const oppTag = document.createElement('span');
  oppTag.className = 'slot-audit-opp';
  oppTag.textContent = `${oppPrefix}:${oppVal}`;
  slotEl.appendChild(oppTag);
}

function renderChestModal(chestId = currentChestModalId) {
  const chest = findChestObjById(chestId);
  const titleEl = document.getElementById('chest-modal-title');
  const badgeEl = document.getElementById('chest-modal-badge');
  const gridEl  = document.getElementById('chest-modal-grid');
  if (!gridEl) return;

  const audit = renderTransferAuditBar('modal-chest', 'audit-bar-chest', 'chest', chest ? chest.id : null);

  const CHEST_SLOTS = 5;
  const rawLoot = (chest && Array.isArray(chest.loot)) ? chest.loot.filter(e => e && e.id && Number(e.count) > 0) : [];
  if (titleEl) titleEl.innerText = `🧰 ${(chest && chest.code) ? `[${chest.code}]` : ''}${(chest && chest.name) ? chest.name : '宝箱'}の中身`;
  if (badgeEl) badgeEl.innerText = `${Math.min(CHEST_SLOTS, rawLoot.length)} / ${CHEST_SLOTS}枠`;

  gridEl.innerHTML = '';
  for (let i = 0; i < CHEST_SLOTS; i++) {
    const slotEl = document.createElement('div');
    const entry = rawLoot[i];
    const info = entry ? resolveBagSlotDisplayInfo(entry) : null;
    slotEl.className = 'bag-slot' + (entry ? ' chest-filled' : '');
    if (entry && info) {
      slotEl.innerHTML = `<span>${info.icon}</span><span class="slot-qty">${Math.floor(Number(entry.count))}</span>`;
      slotEl.title = `${info.label} ×${Math.floor(Number(entry.count))}`;
      if (info.accentColor) slotEl.style.borderColor = info.accentColor;
      if (audit) decorateSlotWithAudit(slotEl, entry.id, audit, 'container');
    }
    gridEl.appendChild(slotEl);
  }
}

function openChestModal(chestId = null, opts = {}) {
  closeFanMenu();
  clearChestAutoCloseTimer();

  const chest = findChestObjById(chestId);
  if (!chest) return;
  currentChestModalId = chest.id || null;
  renderChestModal(currentChestModalId);

  const autoMs = Number(opts && opts.autoCloseMs) || 0;
  const noteEl = document.getElementById('chest-auto-note');
  const footEl = document.getElementById('chest-modal-footer');
  if (autoMs > 0) {
    if (noteEl) {
      const sec = Math.max(1, Math.round(autoMs / 1000));
      noteEl.innerText = `⏱️ ${sec}秒後に自動で閉じます`;
      noteEl.style.display = 'block';
    }
    if (footEl) footEl.style.display = 'none';
  } else {
    if (noteEl) noteEl.style.display = 'none';
    if (footEl) footEl.style.display = 'block';
  }

  openModal('modal-chest');

  if (autoMs > 0) {
    chestAutoCloseTimer = setTimeout(() => {
      chestAutoCloseTimer = null;
      closeChestModal();
    }, autoMs);
  }
}
window.openChestModal = openChestModal;

function closeChestModal() {
  clearChestAutoCloseTimer();
  closeModal('modal-chest');
}
window.closeChestModal = closeChestModal;

const bagAcquireAnimState = {
  active: false,
  autoOpened: false,
  phase: 'idle',
  displaySlots: null,
  deltaMap: null,
  noteText: '',
  switchTimer: null,
  closeTimer: null
};

const CRAFT_SHAPE_ICON_MAP = {
  pole: '🪄',
  rod: '🎣',
  hammer: '🔨',
  shovel: '⛏️',
  blade: '🔪',
  scoop: '🥅',
  tool: '🛠️',
  food: '🍱'
};

function resolveBagSlotDisplayInfo(entry) {
  if (!entry || !entry.id) return null;
  if (entry.isCrafted) {
    const craftKind = (entry.craftKind === 'food') ? 'food' : 'tool';
    const shape = (entry.design && entry.design.shape) ? String(entry.design.shape) : (craftKind === 'food' ? 'food' : 'tool');
    const rawColor = (entry.design && entry.design.color) ? String(entry.design.color) : '';
    const accentColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '#8b5a2b';
    return {
      icon: craftKind === 'food' ? '🍱' : (CRAFT_SHAPE_ICON_MAP[shape] || '🛠️'),
      label: String(entry.name || (craftKind === 'food' ? '手作り料理' : '手作り道具')),
      accentColor
    };
  }
  return BAG_ICON_MAP[entry.id] || { icon: '📦', label: entry.id };
}

function cloneBagSlotForUI(entry) {
  if (!entry || !entry.id) return null;
  const cnt = Math.floor(Number(entry.count) || 0);
  if (cnt <= 0) return null;
  const out = { id: String(entry.id), count: entry.isCrafted ? 1 : cnt };
  if (entry.isCrafted) {
    out.isCrafted = true;
    out.craftKind = (entry.craftKind === 'food') ? 'food' : 'tool';
    if (entry.name) out.name = String(entry.name);
    if (entry.intent) out.intent = String(entry.intent);
    if (Array.isArray(entry.toolTags)) out.toolTags = entry.toolTags.slice();
    if (Array.isArray(entry.materials)) out.materials = entry.materials.slice();
    if (out.craftKind === 'food') {
      if (Number.isFinite(Number(entry.recoveryTier))) {
        out.recoveryTier = Math.max(1, Math.min(5, Math.floor(Number(entry.recoveryTier))));
      }
      if (Number.isFinite(Number(entry.obtainedDay))) {
        out.obtainedDay = Math.max(1, Math.floor(Number(entry.obtainedDay)));
      }
    }
    if (Number.isFinite(Number(entry.craftedDay))) {
      out.craftedDay = Math.max(1, Math.floor(Number(entry.craftedDay)));
    }
    if (entry.design && typeof entry.design === 'object') {
      out.design = {
        shape: out.craftKind === 'food' ? 'food' : String(entry.design.shape || 'tool'),
        color: String(entry.design.color || '#8b5a2b')
      };
    }
  }
  return out;
}

function getNormalizedBagSlots() {
  const raw = (window.ActionEngine && window.ActionEngine.state && Array.isArray(window.ActionEngine.state.bag))
    ? window.ActionEngine.state.bag : [];
  const slots = [];
  raw.forEach(entry => {
    if (!entry) return;
    if (typeof entry === 'string') {
      const hit = slots.find(s => !s.isCrafted && s.id === entry && s.count < 125);
      if (hit) hit.count++;
      else slots.push({ id: entry, count: 1 });
    } else if (entry.id && Number(entry.count) > 0) {
      const cloned = cloneBagSlotForUI(entry);
      if (cloned) slots.push(cloned);
    }
  });
  return slots;
}

function captureNormalizedBagSlots() {
  return getNormalizedBagSlots().map(s => cloneBagSlotForUI(s)).filter(Boolean);
}
window.captureNormalizedBagSlots = captureNormalizedBagSlots;

function computeBagAcquireDiff(beforeSlots, afterSlots) {
  const beforeMap = Object.create(null);
  const afterMap = Object.create(null);
  (Array.isArray(beforeSlots) ? beforeSlots : []).forEach(s => {
    if (s && s.id && Number(s.count) > 0) {
      beforeMap[s.id] = (beforeMap[s.id] || 0) + Math.floor(Number(s.count));
    }
  });
  (Array.isArray(afterSlots) ? afterSlots : []).forEach(s => {
    if (s && s.id && Number(s.count) > 0) {
      afterMap[s.id] = (afterMap[s.id] || 0) + Math.floor(Number(s.count));
    }
  });
  const deltaMap = Object.create(null);
  const gainedIds = [];
  Object.keys(afterMap).forEach(id => {
    const diff = (afterMap[id] || 0) - (beforeMap[id] || 0);
    if (diff > 0) {
      deltaMap[id] = diff;
      gainedIds.push(id);
    }
  });
  return { hasGain: gainedIds.length > 0, deltaMap, gainedIds };
}

function hasAnyOtherModalOpen(excludeId = 'modal-bag') {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false;
  const overlays = document.querySelectorAll('.modal-overlay');
  for (let i = 0; i < overlays.length; i++) {
    const el = overlays[i];
    if (!el || el.id === excludeId) continue;
    if (el.classList.contains('active') || el.style.display === 'flex') return true;
  }
  return false;
}

function clearBagAcquireTimers() {
  if (bagAcquireAnimState.switchTimer) {
    clearTimeout(bagAcquireAnimState.switchTimer);
    bagAcquireAnimState.switchTimer = null;
  }
  if (bagAcquireAnimState.closeTimer) {
    clearTimeout(bagAcquireAnimState.closeTimer);
    bagAcquireAnimState.closeTimer = null;
  }
}

function cancelBagAcquireModalAnimation(closeIfAuto = false) {
  clearBagAcquireTimers();
  const wasActive = bagAcquireAnimState.active;
  const wasAutoOpened = bagAcquireAnimState.autoOpened;
  bagAcquireAnimState.active = false;
  bagAcquireAnimState.autoOpened = false;
  bagAcquireAnimState.phase = 'idle';
  bagAcquireAnimState.displaySlots = null;
  bagAcquireAnimState.deltaMap = null;
  bagAcquireAnimState.noteText = '';

  const noteEl = (typeof document !== 'undefined') ? document.getElementById('bag-auto-note') : null;
  if (noteEl) {
    noteEl.style.display = 'none';
    noteEl.innerText = '';
  }

  if (closeIfAuto && wasAutoOpened && isModalVisibleById('modal-bag')) {
    closeModal('modal-bag');
  } else if (wasActive && isModalVisibleById('modal-bag')) {
    renderRobotBagModal();
  }
}
window.cancelBagAcquireModalAnimation = cancelBagAcquireModalAnimation;

function playBagAcquireModalAnimation(beforeSlots, afterSlots, opts = {}) {
  const diff = computeBagAcquireDiff(beforeSlots, afterSlots);
  if (!diff.hasGain) return false;
  if (hasAnyOtherModalOpen('modal-bag')) return false;

  const alreadyOpenManually = isModalVisibleById('modal-bag') && !bagAcquireAnimState.autoOpened;
  clearBagAcquireTimers();

  const switchDelayMs = Math.max(150, Number(opts && opts.switchDelayMs) || 700);
  const autoCloseMs = Math.max(switchDelayMs + 800, Number(opts && opts.autoCloseMs) || 3000);
  const isFishingRodCraft = Boolean(opts && opts.craftedItemId === 'fishing_rod');
  const freeCraftName = (!isFishingRodCraft && opts && opts.craftedItemId && opts.craftedItemName)
    ? String(opts.craftedItemName)
    : '';

  const beforeNote = isFishingRodCraft
    ? '🎒 素材が揃いました…'
    : (freeCraftName ? '🛠️ 道具を作っています…' : '🎒 アイテムを入手しました…');
  const afterNote = alreadyOpenManually
    ? (isFishingRodCraft ? '🎣 釣り竿が完成しました！' : (freeCraftName ? `🛠️ ${freeCraftName}が完成しました！` : '✨ 新しいアイテムが入りました！'))
    : (isFishingRodCraft ? '🎣 釣り竿が完成しました！（まもなく自動で閉じます）' : (freeCraftName ? `🛠️ ${freeCraftName}が完成しました！（まもなく自動で閉じます）` : '⏱️ まもなく自動で閉じます'));

  const safeBefore = Array.isArray(beforeSlots)
    ? beforeSlots.map(s => cloneBagSlotForUI(s)).filter(Boolean)
    : [];
  const safeAfter = Array.isArray(afterSlots)
    ? afterSlots.map(s => cloneBagSlotForUI(s)).filter(Boolean)
    : captureNormalizedBagSlots();

  bagAcquireAnimState.active = true;
  bagAcquireAnimState.autoOpened = !alreadyOpenManually;
  bagAcquireAnimState.phase = 'before';
  bagAcquireAnimState.displaySlots = safeBefore;
  bagAcquireAnimState.deltaMap = null;
  bagAcquireAnimState.noteText = beforeNote;

  if (!alreadyOpenManually) {
    closeFanMenu();
    openModal('modal-bag');
  } else {
    renderRobotBagModal();
  }

  bagAcquireAnimState.switchTimer = setTimeout(() => {
    bagAcquireAnimState.switchTimer = null;
    if (!bagAcquireAnimState.active) return;
    bagAcquireAnimState.phase = 'after';
    bagAcquireAnimState.displaySlots = safeAfter;
    bagAcquireAnimState.deltaMap = diff.deltaMap;
    bagAcquireAnimState.noteText = afterNote;
    renderRobotBagModal();
  }, switchDelayMs);

  bagAcquireAnimState.closeTimer = setTimeout(() => {
    bagAcquireAnimState.closeTimer = null;
    if (!bagAcquireAnimState.active) return;
    cancelBagAcquireModalAnimation(!alreadyOpenManually);
  }, autoCloseMs);

  return true;
}
window.playBagAcquireModalAnimation = playBagAcquireModalAnimation;

function getBagSlotCapacity() {
  if (window.ActionEngine && typeof window.ActionEngine.getBodyStats === 'function') {
    const bs = window.ActionEngine.getBodyStats();
    if (Number.isFinite(bs.bagSlots) && bs.bagSlots > 0) return bs.bagSlots;
  }
  return 10;
}

function renderBagGridInto(gridEl, audit = null, animOpt = null) {
  if (!gridEl) return;
  const slots = (animOpt && Array.isArray(animOpt.slotsOverride))
    ? animOpt.slotsOverride
    : getNormalizedBagSlots();
  const deltaMap = (animOpt && animOpt.deltaMap && typeof animOpt.deltaMap === 'object')
    ? animOpt.deltaMap
    : null;
  const cap = getBagSlotCapacity();
  const totalSlots = Math.max(10, Math.min(25, Math.max(cap, slots.length)));
  const badgedDeltaIds = Object.create(null);

  gridEl.innerHTML = '';
  for (let i = 0; i < totalSlots; i++) {
    const slotEl = document.createElement('div');
    const entry = slots[i];
    const info = entry ? resolveBagSlotDisplayInfo(entry) : null;
    const gainDelta = (entry && deltaMap && Number(deltaMap[entry.id]) > 0) ? Math.floor(Number(deltaMap[entry.id])) : 0;
    slotEl.className = 'bag-slot' + (entry ? ' filled' : '') + (gainDelta > 0 ? ' flash-active' : '');
    if (i >= cap && !entry) slotEl.style.opacity = '0.38';
    if (entry && info) {
      slotEl.innerHTML = `<span>${info.icon}</span><span class="slot-qty">${entry.count}</span>`;
      slotEl.title = `${info.label} ×${entry.count}`;
      if (info.accentColor) {
        slotEl.style.borderColor = info.accentColor;
        slotEl.style.boxShadow = `inset 0 -3px 0 ${info.accentColor}`;
      }
      if (audit) decorateSlotWithAudit(slotEl, entry.id, audit, 'bag');
      if (gainDelta > 0 && !badgedDeltaIds[entry.id]) {
        badgedDeltaIds[entry.id] = true;
        const hasExistingDelta = Boolean(slotEl.querySelector && slotEl.querySelector('.slot-audit-delta'));
        if (!hasExistingDelta) {
          const badge = document.createElement('span');
          badge.className = 'slot-audit-delta plus';
          badge.textContent = `+${gainDelta}`;
          slotEl.appendChild(badge);
        }
      }
    }
    gridEl.appendChild(slotEl);
  }
}

function renderRobotBagModal() {
  const audit = renderTransferAuditBar('modal-bag', 'audit-bar-bag', 'bag', null);
  const animActive = Boolean(bagAcquireAnimState.active && Array.isArray(bagAcquireAnimState.displaySlots));
  const slots = animActive ? bagAcquireAnimState.displaySlots : getNormalizedBagSlots();
  const cap = getBagSlotCapacity();
  const cntEl = document.getElementById('bag-modal-count');
  if (cntEl) cntEl.innerText = `${slots.length} / ${cap}枠`;
  const noteEl = document.getElementById('bag-auto-note');
  if (noteEl) {
    if (animActive && bagAcquireAnimState.noteText) {
      noteEl.innerText = bagAcquireAnimState.noteText;
      noteEl.style.display = 'block';
    } else {
      noteEl.style.display = 'none';
      noteEl.innerText = '';
    }
  }
  renderBagGridInto(
    document.getElementById('bag-modal-grid'),
    animActive ? null : audit,
    animActive ? { slotsOverride: slots, deltaMap: bagAcquireAnimState.deltaMap } : null
  );
}

function formatShortExchangeLabel(name) {
  const s = String(name || '');
  if (s === '土の塊') return '土';
  if (s === 'ペットボトルの水') return '水';
  if (s === '湧き水(設置用)' || s === '湧き水のもと') return '湧き水';
  return s;
}

function renderExchangeModal() {
  renderTransferAuditBar('modal-exchange', 'audit-bar-exchange', 'exchange', 'exchange');
  const listEl = document.getElementById('exchange-trade-list');
  const badgeEl = document.getElementById('exchange-deposit-badge');
  const dep = (window.ActionEngine && window.ActionEngine.state && Number.isFinite(window.ActionEngine.state.exchangeSoilDeposited))
    ? window.ActionEngine.state.exchangeSoilDeposited : 0;
  const needSoil = (window.VoxelWorld && window.VoxelWorld.EXCHANGE_SPOT) ? (window.VoxelWorld.EXCHANGE_SPOT.needSoil || 5) : 5;

  const isFlashOn = Boolean(facilityFlashState.exchangeKey && performance.now() < facilityFlashState.exchangeExpiresAt);
  const flashKey = isFlashOn ? facilityFlashState.exchangeKey : null;

  if (badgeEl) {
    badgeEl.innerText = `預け土 ${dep} / ${needSoil}`;
    badgeEl.classList.toggle('flash-active', flashKey === 'deposit');
  }
  if (!listEl) return;

  const trades = (window.ActionEngine && Array.isArray(window.ActionEngine.EXCHANGE_TRADES))
    ? window.ActionEngine.EXCHANGE_TRADES
    : [
        { id: 'water',   giveIcon: '🟫', giveName: '土',   giveQty: needSoil, getIcon: '💧', getName: '水',       getQty: 1, desc: '水分 +50 回復' },
        { id: 'onigiri', giveIcon: '🟫', giveName: '土',   giveQty: needSoil, getIcon: '🍙', getName: 'おにぎり', getQty: 1, desc: '空腹 +50 回復' },
        { id: 'spring',  giveIcon: '💎', giveName: '宝石', giveQty: 1,        getIcon: '⛲', getName: '湧き水',   getQty: 1, desc: '1×1×1設置・水分+50(何度でも可)' }
      ];

  listEl.innerHTML = trades.map(tr => {
    const giveName = formatShortExchangeLabel(tr.giveName);
    const getName = formatShortExchangeLabel(tr.getName);
    const rowFlash = (flashKey && tr.id && flashKey === tr.id) ? ' flash-active' : '';
    return `
      <div class="exchange-trade-row${rowFlash}" data-trade-id="${tr.id || ''}">
        <div class="exchange-trade-side">
          <span>${tr.giveIcon} ${giveName} ×${tr.giveQty}</span>
        </div>
        <div class="exchange-trade-arrow">➡</div>
        <div class="exchange-trade-side" style="text-align:right;">
          <span>${tr.getIcon} ${getName} ×${tr.getQty}</span>
          <span class="exchange-trade-sub">${tr.desc || ''}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderStorageModal() {
  const audit = renderTransferAuditBar('modal-storage', 'audit-bar-storage', 'storage', null);
  const gridEl = document.getElementById('storage-modal-grid');
  const sumEl = document.getElementById('storage-modal-summary');
  if (!gridEl) return;

  const stObj = (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.storage)
    ? window.ActionEngine.state.storage : {};

  const knownKeys = Object.keys(BAG_ICON_MAP);
  const allKeys = Array.from(new Set([...knownKeys, ...Object.keys(stObj)]));
  const entries = [];
  let totalQty = 0;
  allKeys.forEach(id => {
    const qty = Math.max(0, Math.floor(Number(stObj[id]) || 0));
    if (qty > 0) {
      entries.push({ id, count: qty });
      totalQty += qty;
    }
  });

  const isFlashOn = Boolean(facilityFlashState.storageItemId && performance.now() < facilityFlashState.storageExpiresAt);
  const flashId = isFlashOn ? facilityFlashState.storageItemId : null;
  let matchedSlot = false;

  if (sumEl) {
    sumEl.innerText = `${entries.length}種 / 計${totalQty}個`;
    sumEl.classList.toggle('flash-active', isFlashOn);
  }

  gridEl.innerHTML = '';
  const TOTAL_STORAGE_SLOTS = 25;
  for (let i = 0; i < TOTAL_STORAGE_SLOTS; i++) {
    const slotEl = document.createElement('div');
    const entry = entries[i];
    const info = entry ? resolveBagSlotDisplayInfo(entry) : null;
    const isHitSlot = Boolean(isFlashOn && entry && flashId && (flashId === '__all__' || entry.id === flashId));
    if (isHitSlot) matchedSlot = true;
    slotEl.className = 'bag-slot' + (entry ? ' storage-filled' : '') + (isHitSlot ? ' flash-active' : '');
    if (entry && info) {
      slotEl.dataset.itemId = entry.id;
      slotEl.innerHTML = `<span>${info.icon}</span><span class="slot-qty">${entry.count}</span>`;
      slotEl.title = `${info.label} ×${entry.count}（上限なし）`;
      if (audit) decorateSlotWithAudit(slotEl, entry.id, audit, 'container');
    }
    gridEl.appendChild(slotEl);
  }

  // 出庫で0個になり枠から消えた場合は保管庫グリッド枠全体を点滅させる
  gridEl.classList.toggle('flash-active', Boolean(isFlashOn && !matchedSlot));
}

function syncRobotBagUI() {
  renderRobotBagModal();
  if (isModalVisibleById('modal-diary')) renderDiaryModal();
  if (isModalVisibleById('modal-exchange')) renderExchangeModal();
  if (isModalVisibleById('modal-storage')) renderStorageModal();
  if (isModalVisibleById('modal-chest')) renderChestModal(currentChestModalId);
}
window.syncRobotBagUI = syncRobotBagUI;

function openRobotBagModal() {
  closeFanMenu();
  cancelBagAcquireModalAnimation(false);
  renderRobotBagModal();
  openModal('modal-bag');
}
window.openRobotBagModal = openRobotBagModal;

function openExchangeModal() {
  closeFanMenu();
  renderExchangeModal();
  openModal('modal-exchange');
}
window.openExchangeModal = openExchangeModal;

function openStorageModal() {
  closeFanMenu();
  renderStorageModal();
  openModal('modal-storage');
}
window.openStorageModal = openStorageModal;

// ============================================================================
// 📖 日記帳（3タブ：レポート / 今の状態 / キャラの特徴）＆基本表現モーダル
// ============================================================================
function switchDiaryMainTab(tabKey) {
  currentDiaryMainTab = (tabKey === 'status' || tabKey === 'traits') ? tabKey : 'report';
  ['report', 'status', 'traits'].forEach(k => {
    const btn = document.getElementById(`tab-diary-${k}`);
    const panel = document.getElementById(`diary-tab-panel-${k}`);
    if (btn) btn.classList.toggle('active', k === currentDiaryMainTab);
    if (panel) panel.style.display = (k === currentDiaryMainTab) ? 'flex' : 'none';
  });
  const body = document.getElementById('diary-scroll-body');
  if (body) body.scrollTop = 0;
  renderDiaryModal();
}
window.switchDiaryMainTab = switchDiaryMainTab;

// キャラの特徴スライダーはテスト土台で停止中（誤操作防止）
function onTraitSliderInput() { return; }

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
    advBadge.innerText = `冒険合計 ${advTotal}/200（停止中）`;
  }
}

function formatMemoryLineForUI(item) {
  if (!item) return '';
  if (typeof item === 'string') return item;
  const act = String(item.actionText || item.action || '').trim();
  const res = String(item.resultText || item.result || item.text || '').trim();
  const base = act ? `${act} → ${res}` : res;
  const rep = Math.max(1, Math.floor(Number(item.repeatCount) || 1));
  return rep > 1 ? `${base}（${rep}回連続）` : base;
}

function renderMemoryListInto(listEl, countEl, items, maxCount, emptyText) {
  const arr = Array.isArray(items) ? items.slice(-maxCount) : [];
  if (countEl) countEl.innerText = `${arr.length} / ${maxCount}件`;
  if (!listEl) return;
  listEl.innerHTML = '';
  if (!arr.length) {
    const empty = document.createElement('div');
    empty.style.color = '#64748b';
    empty.textContent = emptyText;
    listEl.appendChild(empty);
    return;
  }
  arr.forEach(entry => {
    const txt = formatMemoryLineForUI(entry);
    if (!txt) return;
    const row = document.createElement('div');
    row.textContent = `・${txt}`;
    listEl.appendChild(row);
  });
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

    row.appendChild(leftBtn);
    listEl.appendChild(row);
  });
}

function confirmExpressionModal() {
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

function closeFanMenu() {
  const fanWrapper = document.getElementById('fan-menu-wrapper');
  if (fanWrapper) fanWrapper.classList.remove('open');
}

function openModal(id) {
  if (typeof activePointers !== 'undefined') activePointers.clear();
  if (typeof isDragging !== 'undefined') isDragging = false;
  if (id === 'modal-diary') switchDiaryMainTab(currentDiaryMainTab || 'report');
  if (id === 'modal-bag') renderRobotBagModal();
  if (id === 'modal-exchange') renderExchangeModal();
  if (id === 'modal-storage') renderStorageModal();
  if (id === 'modal-chest') renderChestModal(currentChestModalId);
  if (id === 'modal-settings') {
    if (typeof window.switchSettingsTab === 'function') window.switchSettingsTab('chara');
    syncGroqModelSelectUI();
    syncZoneFeatureToggleUI();
    syncRangeOverlayToggleUI();
    syncTransferAuditToggleUI();
    const sizeSel = document.getElementById('setting-size-level');
    if (sizeSel) { sizeSel.value = 'tiny'; sizeSel.disabled = true; }
    const bodySel = document.getElementById('setting-body-type');
    if (bodySel) { bodySel.value = 'slim1'; bodySel.disabled = true; }
    const groqInp = document.getElementById('setting-groq-key');
    if (groqInp) groqInp.value = safeStorage.getItem('api_groq') || '';
  }
  const el = document.getElementById(id);
  if (el) {
    el.style.display = 'flex';
    el.classList.add('active');
    const mc = el.querySelector('.modal-content');
    if (mc) mc.scrollTop = 0;
    const dBody = document.getElementById('diary-scroll-body');
    if (id === 'modal-diary' && dBody) dBody.scrollTop = 0;
  }
}

function closeModal(id) {
  if (id === 'modal-chest') clearChestAutoCloseTimer();
  if (id === 'modal-bag') cancelBagAcquireModalAnimation(false);
  if (id === 'modal-exchange') clearExchangeFlash();
  if (id === 'modal-storage') clearStorageFlash();
  if (typeof activePointers !== 'undefined') activePointers.clear();
  if (typeof isDragging !== 'undefined') isDragging = false;
  const el = document.getElementById(id);
  if (el) { el.classList.remove('active'); el.style.display = 'none'; }
}

function renderDiaryModal() {
  const st = life.getState();
  ROBOT.memoryReport = normalizeMemoryReport(ROBOT.memoryReport);

  // タブ1：レポート（記憶10件＋行動日記）
  renderMemoryListInto(
    document.getElementById('diary-mem-recent'),
    document.getElementById('cnt-mem-recent'),
    ROBOT.memoryReport.recent,
    MEMORY_LIMITS.RECENT,
    '（まだ最近の記憶はありません）'
  );
  renderMemoryListInto(
    document.getElementById('diary-mem-important'),
    document.getElementById('cnt-mem-important'),
    ROBOT.memoryReport.important,
    MEMORY_LIMITS.IMPORTANT,
    '（まだ重要な記憶はありません）'
  );
  renderMemoryListInto(
    document.getElementById('diary-mem-outcome'),
    document.getElementById('cnt-mem-outcome'),
    ROBOT.memoryReport.outcomes,
    MEMORY_LIMITS.OUTCOMES,
    '（まだ失敗・成功の経験はありません）'
  );

  const logEl = document.getElementById('diary-action-logs');
  if (logEl) {
    logEl.innerHTML = '';
    const logs = Array.isArray(DIARY_LOGS) ? DIARY_LOGS.slice(-30).reverse() : [];
    if (!logs.length) {
      const empty = document.createElement('div');
      empty.style.color = '#64748b';
      empty.textContent = '（まだ行動記録はありません）';
      logEl.appendChild(empty);
    } else {
      logs.forEach(line => {
        const row = document.createElement('div');
        row.textContent = `・${line}`;
        logEl.appendChild(row);
      });
    }
  }

  // タブ2：今の状態（カレンダー・年齢＋6ゲージ＋持ち物）
  const sixGrid = document.getElementById('diary-six-grid');
  if (sixGrid) {
    const cal = getCalendarInfo(GAME_DAY, TIME_STEP);
    let calBar = document.getElementById('diary-calendar-summary');
    if (!calBar && sixGrid.parentElement) {
      calBar = document.createElement('div');
      calBar.id = 'diary-calendar-summary';
      calBar.style.cssText = 'font-size:11px;font-weight:800;color:#0f172a;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:6px 8px;flex-shrink:0;';
      sixGrid.parentElement.insertBefore(calBar, sixGrid);
    }
    if (calBar) {
      const tpNow = getTimePeriodInfo(TIME_STEP);
      calBar.textContent = `${cal.seasonIcon} ${cal.fullDateLabel} ${tpNow.short}（通算${cal.day}日目・${TIME_STEP + 1}/${TURNS_PER_DAY}T）｜🎂 年齢：${cal.age}歳 / ${cal.lifespanMax}歳`;
    }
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
  renderBagGridInto(document.getElementById('bag-grid'), getActiveTransferAudit());

  // タブ3：キャラの特徴（暗転・使用停止中）
  const t = ROBOT.traits || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
  ['adventure', 'art', 'power', 'kindness', 'wisdom'].forEach(k => {
    const sl = document.getElementById(`param-${k}`);
    const vl = document.getElementById(`val-param-${k}`);
    if (sl) { sl.value = t[k] ?? 0; sl.disabled = true; }
    if (vl) vl.innerText = `${t[k] ?? 0} / 100`;
  });
  updateHiddenParamsUI();
}

function saveSettings() {
  const modelSel = document.getElementById('setting-groq-model');
  const modelMap = getGroqModelLabelMap();
  if (modelSel && modelMap[modelSel.value]) {
    safeStorage.setItem(GROQ_MANUAL_MODEL_STORAGE_KEY, modelSel.value);
    syncGroqModelSelectUI();
  }
  const zoneChk = document.getElementById('setting-zone-toggle');
  if (zoneChk) {
    safeStorage.setItem(ZONE_FEATURE_STORAGE_KEY, zoneChk.checked ? '1' : '0');
    life.clamp();
    syncZoneFeatureToggleUI();
  }
  const rangeChk = document.getElementById('setting-range-overlay-toggle');
  if (rangeChk) {
    safeStorage.setItem(RANGE_OVERLAY_STORAGE_KEY, rangeChk.checked ? '1' : '0');
    syncRangeOverlayToggleUI();
  }
  const auditChk = document.getElementById('setting-debug-transfer-audit');
  if (auditChk) {
    safeStorage.setItem(TRANSFER_AUDIT_STORAGE_KEY, auditChk.checked ? '1' : '0');
    syncTransferAuditToggleUI();
  }
  ROBOT.sizeLevel = 'tiny';
  ROBOT.bodyType = 'slim1';
  syncPostureForCurrentCell();
  safeStorage.setItem('api_groq', document.getElementById('setting-groq-key').value.trim());

  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  if (typeof window.updateReachableRangeVisual === 'function') window.updateReachableRangeVisual(true);
  syncRobotBagUI();
  saveWorldState();
  closeModal('modal-settings');
  const activeModelId = getSelectedGroqModelId();
  showToast(`⚙️ 設定を保存しました（次ターン: ${activeModelId}）`);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.innerText = msg;
  t.style.opacity = '1';
  setTimeout(() => { t.style.opacity = '0'; }, 2400);
}

syncZoneFeatureToggleUI();
syncRangeOverlayToggleUI();
syncTransferAuditToggleUI();
