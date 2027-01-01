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

// Step 6：体格5段階共通テーブル（高さ1〜5 × 太さ1〜5）
// Phase 1 土台では Tier 1×1（極小 tiny × やせっちょ slim1・1×1×1）を正式固定仕様とし、
// 既存 SIZE_SPECS / BODY_SPECS と数値を単一情報源として共有する
const PHYSIQUE_LOCKED_TO_TIER_1 = true;

const BODY_HEIGHT_TIER_TABLE = Object.freeze({
  1: Object.freeze({ tier: 1, key: 'tiny',   label: '極小', subH: 1, scaleY: 0.20, standH: 1, crawlH: 1, stairMax: 0 }),
  2: Object.freeze({ tier: 2, key: 'small',  label: '小',   subH: 2, scaleY: 0.40, standH: 2, crawlH: 1, stairMax: 1 }),
  3: Object.freeze({ tier: 3, key: 'medium', label: '標準', subH: 3, scaleY: 0.60, standH: 3, crawlH: 2, stairMax: 1 }),
  4: Object.freeze({ tier: 4, key: 'large',  label: '大',   subH: 4, scaleY: 0.80, standH: 4, crawlH: 2, stairMax: 2 }),
  5: Object.freeze({ tier: 5, key: 'giant',  label: '巨大', subH: 5, scaleY: 1.00, standH: 5, crawlH: 3, stairMax: 2 })
});

const BODY_WIDTH_TIER_TABLE = Object.freeze({
  1: Object.freeze({ tier: 1, key: 'slim1',   label: 'やせっちょ', reqWidth: 1, scaleX: 0.38, scaleZ: 0.38 }),
  2: Object.freeze({ tier: 2, key: 'slim2',   label: 'ちょいやせ', reqWidth: 2, scaleX: 0.72, scaleZ: 0.72 }),
  3: Object.freeze({ tier: 3, key: 'normal3', label: '標準',       reqWidth: 3, scaleX: 1.08, scaleZ: 1.05 }),
  4: Object.freeze({ tier: 4, key: 'fat4',    label: 'ちょいでぶ', reqWidth: 4, scaleX: 1.45, scaleZ: 1.40 }),
  5: Object.freeze({ tier: 5, key: 'fat5',    label: 'でぶっちょ', reqWidth: 5, scaleX: 1.82, scaleZ: 1.75 })
});

const SIZE_SPECS = Object.freeze({
  giant:  BODY_HEIGHT_TIER_TABLE[5],
  large:  BODY_HEIGHT_TIER_TABLE[4],
  medium: BODY_HEIGHT_TIER_TABLE[3],
  small:  BODY_HEIGHT_TIER_TABLE[2],
  tiny:   BODY_HEIGHT_TIER_TABLE[1]
});

const BODY_SPECS = Object.freeze({
  fat5:    BODY_WIDTH_TIER_TABLE[5],
  fat4:    BODY_WIDTH_TIER_TABLE[4],
  normal3: BODY_WIDTH_TIER_TABLE[3],
  slim2:   BODY_WIDTH_TIER_TABLE[2],
  slim1:   BODY_WIDTH_TIER_TABLE[1]
});

function resolveBodyHeightEntry(tierOrKey) {
  if (typeof tierOrKey === 'number' && Number.isFinite(tierOrKey)) {
    const t = Math.floor(tierOrKey);
    if (t === tierOrKey && BODY_HEIGHT_TIER_TABLE[t]) return BODY_HEIGHT_TIER_TABLE[t];
    return BODY_HEIGHT_TIER_TABLE[1];
  }
  if (typeof tierOrKey === 'string') {
    const k = tierOrKey.trim();
    if (SIZE_SPECS[k]) return SIZE_SPECS[k];
    if (/^[1-5]$/.test(k)) return BODY_HEIGHT_TIER_TABLE[Number(k)];
  }
  return BODY_HEIGHT_TIER_TABLE[1];
}

function resolveBodyWidthEntry(tierOrKey) {
  if (typeof tierOrKey === 'number' && Number.isFinite(tierOrKey)) {
    const t = Math.floor(tierOrKey);
    if (t === tierOrKey && BODY_WIDTH_TIER_TABLE[t]) return BODY_WIDTH_TIER_TABLE[t];
    return BODY_WIDTH_TIER_TABLE[1];
  }
  if (typeof tierOrKey === 'string') {
    const k = tierOrKey.trim();
    if (BODY_SPECS[k]) return BODY_SPECS[k];
    if (/^[1-5]$/.test(k)) return BODY_WIDTH_TIER_TABLE[Number(k)];
  }
  return BODY_WIDTH_TIER_TABLE[1];
}

function getBodyPhysiqueState(opts = null) {
  const o = (opts && typeof opts === 'object') ? opts : null;
  const isLocked = PHYSIQUE_LOCKED_TO_TIER_1 && !(o && o.unlock === true);
  let hEntry = BODY_HEIGHT_TIER_TABLE[1];
  let wEntry = BODY_WIDTH_TIER_TABLE[1];
  if (!isLocked) {
    const rawH = (o && o.heightTier !== undefined)
      ? o.heightTier
      : ((o && o.sizeLevel !== undefined)
        ? o.sizeLevel
        : ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.sizeLevel : 1));
    const rawW = (o && o.widthTier !== undefined)
      ? o.widthTier
      : ((o && o.bodyType !== undefined)
        ? o.bodyType
        : ((typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT.bodyType : 1));
    hEntry = resolveBodyHeightEntry(rawH);
    wEntry = resolveBodyWidthEntry(rawW);
  }
  return {
    locked: isLocked,
    heightTier: hEntry.tier,
    widthTier: wEntry.tier,
    sizeLevel: hEntry.key,
    bodyType: wEntry.key,
    sizeSpec: hEntry,
    bodySpec: wEntry,
    hRank: hEntry.tier,
    wRank: wEntry.tier,
    slimRank: 6 - wEntry.tier,
    sizeAvg: Math.round(((hEntry.tier + wEntry.tier) / 2) * 100) / 100,
    standH: hEntry.standH,
    crawlH: hEntry.crawlH,
    stairMax: hEntry.stairMax,
    reqWidth: wEntry.reqWidth
  };
}
if (typeof window !== 'undefined') {
  window.PHYSIQUE_LOCKED_TO_TIER_1 = PHYSIQUE_LOCKED_TO_TIER_1;
  window.BODY_HEIGHT_TIER_TABLE = BODY_HEIGHT_TIER_TABLE;
  window.BODY_WIDTH_TIER_TABLE = BODY_WIDTH_TIER_TABLE;
  window.getBodyPhysiqueState = getBodyPhysiqueState;
}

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

// 能力値の器（実能力 = 裏ゲージ[自動蓄積] + 表ゲージ[願い枠・合計100上限]）
const ABILITY_KEYS = window.ABILITY_KEYS = Object.freeze(['forage', 'stamina', 'craft', 'recovery']);
const WISH_TOTAL_CAP = window.WISH_TOTAL_CAP = 100;
const WISH_STEP = window.WISH_STEP = 5;
const ABILITY_LIMITS = window.ABILITY_LIMITS = Object.freeze({
  HIDDEN_MIN: 0,
  HIDDEN_MAX: 100,
  WISH_MIN: 0,
  WISH_MAX: 100,
  WISH_TOTAL_CAP,
  WISH_STEP,
  EFFECTIVE_MIN: 0,
  EFFECTIVE_MAX: 200
});

function createZeroAbilityMap() {
  return { forage: 0, stamina: 0, craft: 0, recovery: 0 };
}

function createZeroAbilityState() {
  return {
    hidden: createZeroAbilityMap(),
    wish: createZeroAbilityMap()
  };
}

function clampAbilityPart(val, minVal, maxVal) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(minVal, Math.min(maxVal, n));
}

function normalizeAbilityState(raw) {
  const out = createZeroAbilityState();
  const src = (raw && typeof raw === 'object') ? raw : {};
  const rawHidden = (src.hidden && typeof src.hidden === 'object') ? src.hidden : {};
  const rawWish = (src.wish && typeof src.wish === 'object') ? src.wish : {};
  let remainingWish = ABILITY_LIMITS.WISH_TOTAL_CAP;
  ABILITY_KEYS.forEach(k => {
    // 裏ゲージ（hidden）は4項目それぞれ独立して 0〜100 を維持（合計上限カットなし）
    out.hidden[k] = clampAbilityPart(rawHidden[k], ABILITY_LIMITS.HIDDEN_MIN, ABILITY_LIMITS.HIDDEN_MAX);
    // 表ゲージ（wish）は 0〜100 の有限整数へ丸め、先頭優先で総枠100以内に収める
    const clampedWish = Math.floor(clampAbilityPart(rawWish[k], ABILITY_LIMITS.WISH_MIN, ABILITY_LIMITS.WISH_MAX));
    const assignedWish = Math.max(0, Math.min(clampedWish, remainingWish));
    out.wish[k] = assignedWish;
    remainingWish = Math.max(0, remainingWish - assignedWish);
  });
  return out;
}
window.createZeroAbilityState = createZeroAbilityState;
window.normalizeAbilityState = normalizeAbilityState;

let currentDiaryMainTab = 'report';
const TURNS_PER_DAY = 24;
const CALENDAR_CONFIG = window.CALENDAR_CONFIG = {
  TURNS_PER_DAY: 24,
  START_HOUR: 6,         // 1日の起点時刻（TIME_STEP=0 が朝6:00・1ターン＝1時間）
  DAYS_PER_MONTH: 5,
  MONTHS_PER_YEAR: 12,
  DAYS_PER_YEAR: 60,     // 5日×12ヶ月＝1年60日
  START_MONTH: 3,        // 3月1日（春）スタート
  LIFESPAN_AGE_MAX: 100  // 1年（60日＝1440ターン）で100歳に到達する土台
};
const WORLD_SAVE_KEY = 'ais_island_voxel_save_v4';
const ZONE_FEATURE_STORAGE_KEY = 'ais_island_zone_enabled_v1';
const RANGE_OVERLAY_STORAGE_KEY = 'ais_island_range_overlay_v1';
const TRANSFER_AUDIT_STORAGE_KEY = 'ais_island_transfer_audit_v1';
const INVENTION_DEX_STORAGE_KEY = 'ai_island_invention_dex_v1';
const INVENTION_DEX_MAX_ITEMS = 100;

let CURRENT_ISLAND_RUN_ID = '';

function sanitizeIslandRunId(raw) {
  const s = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return s;
}

function generateIslandRunId() {
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 6);
  return `run_${ts}_${rnd}`;
}

function ensureIslandRunId() {
  if (!CURRENT_ISLAND_RUN_ID) {
    CURRENT_ISLAND_RUN_ID = generateIslandRunId();
  }
  return CURRENT_ISLAND_RUN_ID;
}
window.getCurrentIslandRunId = ensureIslandRunId;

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

const LONG_TERM_MEMO_LIMITS = window.LONG_TERM_MEMO_LIMITS = {
  MAX_LINES: 5,
  MAX_CHARS: 45
};

function normalizeLongTermMemo(raw) {
  let rawLines = [];
  if (Array.isArray(raw)) {
    rawLines = raw;
  } else if (typeof raw === 'string') {
    rawLines = raw.split(/\r\n|\r|\n/);
  } else {
    return [];
  }
  const out = [];
  for (let i = 0; i < rawLines.length; i++) {
    const item = rawLines[i];
    if (item == null || typeof item === 'object') continue;
    const cleaned = String(item)
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, LONG_TERM_MEMO_LIMITS.MAX_CHARS)
      .trim();
    if (!cleaned) continue;
    out.push(cleaned);
    if (out.length >= LONG_TERM_MEMO_LIMITS.MAX_LINES) break;
  }
  return out;
}
window.normalizeLongTermMemo = normalizeLongTermMemo;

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
  const startHour = (CALENDAR_CONFIG && Number.isFinite(CALENDAR_CONFIG.START_HOUR)) ? CALENDAR_CONFIG.START_HOUR : 6;
  const hour = (startHour + s) % 24;
  const clockText = `${hour}:00`;
  if (s < 5)  return { label: '☀️ 朝',   short: '朝',   en: 'MORNING',    phaseIdx: 0, hour, clockText, skyHex: 0x0f1d36, starOpacity: 0.55 };
  if (s < 10) return { label: '🌤️ 昼',   short: '昼',   en: 'NOON',       phaseIdx: 1, hour, clockText, skyHex: 0x152c52, starOpacity: 0.40 };
  if (s < 13) return { label: '🌇 夕方', short: '夕方', en: 'EVENING',    phaseIdx: 2, hour, clockText, skyHex: 0x1e1638, starOpacity: 0.78 };
  if (s < 18) return { label: '🌙 夜',   short: '夜',   en: 'NIGHT',      phaseIdx: 3, hour, clockText, skyHex: 0x070d19, starOpacity: 0.95 };
  return             { label: '🌌 深夜', short: '深夜', en: 'LATE_NIGHT', phaseIdx: 4, hour, clockText, skyHex: 0x030712, starOpacity: 1.00 };
}

// 天候サイクル（単一情報源：sunny / cloudy / rain）
const WEATHER_KEYS = window.WEATHER_KEYS = Object.freeze(['sunny', 'cloudy', 'rain']);
const WEATHER_CATALOG = window.WEATHER_CATALOG = Object.freeze({
  sunny:  Object.freeze({ key: 'sunny',  label: '晴れ',   short: '晴', icon: '☀️' }),
  cloudy: Object.freeze({ key: 'cloudy', label: 'くもり', short: '曇', icon: '☁️' }),
  rain:   Object.freeze({ key: 'rain',   label: '雨',     short: '雨', icon: '☔' })
});
const WEATHER_SEASON_WEIGHTS = window.WEATHER_SEASON_WEIGHTS = Object.freeze({
  spring: Object.freeze({ sunny: 0.55, cloudy: 0.25, rain: 0.20 }),
  summer: Object.freeze({ sunny: 0.50, cloudy: 0.20, rain: 0.30 }),
  autumn: Object.freeze({ sunny: 0.55, cloudy: 0.25, rain: 0.20 }),
  winter: Object.freeze({ sunny: 0.45, cloudy: 0.35, rain: 0.20 })
});

let WORLD_WEATHER = 'sunny';

function normalizeWeatherKey(raw) {
  const k = (typeof raw === 'string') ? raw.trim().toLowerCase() : '';
  return Object.prototype.hasOwnProperty.call(WEATHER_CATALOG, k) ? k : 'sunny';
}

function getWeatherKey() {
  WORLD_WEATHER = normalizeWeatherKey(WORLD_WEATHER);
  return WORLD_WEATHER;
}

function getWeatherInfo(key = null) {
  const k = (key === null || key === undefined) ? getWeatherKey() : normalizeWeatherKey(key);
  return WEATHER_CATALOG[k] || WEATHER_CATALOG.sunny;
}

function setWeatherKey(key) {
  const prevWeather = WORLD_WEATHER;
  WORLD_WEATHER = normalizeWeatherKey(key);
  if (prevWeather !== WORLD_WEATHER && typeof window.emitWorldEvent === 'function') {
    window.emitWorldEvent('weather_changed', { from: prevWeather, to: WORLD_WEATHER });
  }
  return WORLD_WEATHER;
}

function cycleWeatherKey() {
  const cur = getWeatherKey();
  const idx = WEATHER_KEYS.indexOf(cur);
  const next = WEATHER_KEYS[(idx + 1) % WEATHER_KEYS.length] || 'sunny';
  return setWeatherKey(next);
}

function rollWeatherForNewDay(day = GAME_DAY, randFn = Math.random) {
  const d = Math.max(1, Math.floor(Number(day) || 1));
  if (d <= 1) return setWeatherKey('sunny');
  const cal = getCalendarInfo(d, 0);
  const weights = (cal && WEATHER_SEASON_WEIGHTS[cal.seasonKey])
    ? WEATHER_SEASON_WEIGHTS[cal.seasonKey]
    : WEATHER_SEASON_WEIGHTS.spring;
  const rRaw = (typeof randFn === 'function') ? Number(randFn()) : Math.random();
  const r = Number.isFinite(rRaw) ? Math.max(0, Math.min(0.999999, rRaw)) : 0;
  let acc = 0;
  for (let i = 0; i < WEATHER_KEYS.length; i++) {
    const k = WEATHER_KEYS[i];
    acc += Number(weights[k]) || 0;
    if (r < acc) return setWeatherKey(k);
  }
  return setWeatherKey('sunny');
}

window.normalizeWeatherKey = normalizeWeatherKey;
window.getWeatherKey = getWeatherKey;
window.getWeatherInfo = getWeatherInfo;
window.setWeatherKey = setWeatherKey;
window.cycleWeatherKey = cycleWeatherKey;
window.rollWeatherForNewDay = rollWeatherForNewDay;

// ============================================================================
// 島の「北＝-Z」単一窓口（ALL_DIRS と厳密一致：北=-Z / 東=+X / 南=+Z / 西=-X）
// ============================================================================
const ISLAND_CARDINAL_AXES = window.ISLAND_CARDINAL_AXES = Object.freeze({
  N: Object.freeze({ key: 'N', name: '北', dx: 0,  dy: 0, dz: -1, rot: Math.PI }),
  E: Object.freeze({ key: 'E', name: '東', dx: 1,  dy: 0, dz: 0,  rot: Math.PI / 2 }),
  S: Object.freeze({ key: 'S', name: '南', dx: 0,  dy: 0, dz: 1,  rot: 0 }),
  W: Object.freeze({ key: 'W', name: '西', dx: -1, dy: 0, dz: 0,  rot: -Math.PI / 2 })
});

function getIslandNorthVector() {
  const n = ISLAND_CARDINAL_AXES.N;
  return { x: n.dx, y: n.dy, z: n.dz, dx: n.dx, dz: n.dz, key: n.key, name: n.name };
}

function getIslandCardinalVector(key = 'N') {
  const k = String(key || 'N').trim().toUpperCase();
  const c = ISLAND_CARDINAL_AXES[k] || ISLAND_CARDINAL_AXES.N;
  return { x: c.dx, y: c.dy, z: c.dz, dx: c.dx, dz: c.dz, key: c.key, name: c.name };
}

window.getIslandNorthVector = getIslandNorthVector;
window.getIslandCardinalVector = getIslandCardinalVector;

// 環境の基本（5段階統一：温度 1〜5・風 1〜5・風向き8方位）＆単一窓口 getEnvironmentState(opts)
// Step 8-1：温度 1〜5・風 1〜5 全段階実稼働、WIND_DIR_TABLE は ISLAND_CARDINAL_AXES（北=0°/東=90°/南=180°/西=270°）と厳密一致
// 符号規約：windDir＝風が吹いてくる方角（風上）、windVec＝雨や木が流される方向（風下＝風上の反転）
const TEMPERATURE_TIER_TABLE = window.TEMPERATURE_TIER_TABLE = Object.freeze({
  1: Object.freeze({ tier: 1, key: 'freezing',    label: '極寒', active: true }),
  2: Object.freeze({ tier: 2, key: 'cold',        label: '寒い', active: true }),
  3: Object.freeze({ tier: 3, key: 'comfortable', label: '快適', active: true }),
  4: Object.freeze({ tier: 4, key: 'hot',         label: '暑い', active: true }),
  5: Object.freeze({ tier: 5, key: 'scorching',   label: '猛暑', active: true })
});
const WIND_TIER_TABLE = window.WIND_TIER_TABLE = Object.freeze({
  1: Object.freeze({ tier: 1, key: 'calm',   label: '無風',     active: true }),
  2: Object.freeze({ tier: 2, key: 'breeze', label: 'そよ風',   active: true }),
  3: Object.freeze({ tier: 3, key: 'windy',  label: 'やや強風', active: true }),
  4: Object.freeze({ tier: 4, key: 'strong', label: '強風',     active: true }),
  5: Object.freeze({ tier: 5, key: 'gale',   label: '暴風',     active: true })
});
const WIND_DIR_KEYS = window.WIND_DIR_KEYS = Object.freeze(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
const WIND_DIAG_UNIT = Math.SQRT1_2;
const WIND_DIR_TABLE = window.WIND_DIR_TABLE = Object.freeze({
  N:  Object.freeze({ key: 'N',  name: '北',   deg: 0,   fromDx: 0,              fromDz: -1,             vec: Object.freeze({ dx: 0,              dz: 1 }) }),
  NE: Object.freeze({ key: 'NE', name: '北東', deg: 45,  fromDx: WIND_DIAG_UNIT, fromDz: -WIND_DIAG_UNIT, vec: Object.freeze({ dx: -WIND_DIAG_UNIT, dz: WIND_DIAG_UNIT }) }),
  E:  Object.freeze({ key: 'E',  name: '東',   deg: 90,  fromDx: 1,              fromDz: 0,              vec: Object.freeze({ dx: -1,             dz: 0 }) }),
  SE: Object.freeze({ key: 'SE', name: '南東', deg: 135, fromDx: WIND_DIAG_UNIT, fromDz: WIND_DIAG_UNIT,  vec: Object.freeze({ dx: -WIND_DIAG_UNIT, dz: -WIND_DIAG_UNIT }) }),
  S:  Object.freeze({ key: 'S',  name: '南',   deg: 180, fromDx: 0,              fromDz: 1,              vec: Object.freeze({ dx: 0,              dz: -1 }) }),
  SW: Object.freeze({ key: 'SW', name: '南西', deg: 225, fromDx: -WIND_DIAG_UNIT, fromDz: WIND_DIAG_UNIT, vec: Object.freeze({ dx: WIND_DIAG_UNIT,  dz: -WIND_DIAG_UNIT }) }),
  W:  Object.freeze({ key: 'W',  name: '西',   deg: 270, fromDx: -1,             fromDz: 0,              vec: Object.freeze({ dx: 1,              dz: 0 }) }),
  NW: Object.freeze({ key: 'NW', name: '北西', deg: 315, fromDx: -WIND_DIAG_UNIT, fromDz: -WIND_DIAG_UNIT, vec: Object.freeze({ dx: WIND_DIAG_UNIT, dz: WIND_DIAG_UNIT }) })
});
const WIND_WEATHER_WEIGHTS = Object.freeze({
  sunny:  Object.freeze({ 1: 0.35, 2: 0.35, 3: 0.20, 4: 0.08, 5: 0.02 }),
  cloudy: Object.freeze({ 1: 0.25, 2: 0.35, 3: 0.25, 4: 0.12, 5: 0.03 }),
  rain:   Object.freeze({ 1: 0.05, 2: 0.20, 3: 0.35, 4: 0.30, 5: 0.10 })
});

let WORLD_WIND_TIER = 1;
let WORLD_WIND_DIR = null;

function normalizeWindTier(raw) {
  if (raw === null || raw === undefined || raw === '') return 1;
  const n = Math.floor(Number(raw));
  return (Number.isFinite(n) && n >= 1 && n <= 5) ? n : 1;
}

function normalizeWindDir(raw) {
  if (typeof raw !== 'string') return null;
  const k = raw.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(WIND_DIR_TABLE, k) ? k : null;
}

function getWindState() {
  WORLD_WIND_TIER = normalizeWindTier(WORLD_WIND_TIER);
  const info = WIND_TIER_TABLE[WORLD_WIND_TIER] || WIND_TIER_TABLE[1];
  if (info.tier <= 1) {
    WORLD_WIND_DIR = null;
    return {
      tier: 1,
      key: info.key,
      label: info.label,
      dir: null,
      deg: null,
      vec: { dx: 0, dz: 0 }
    };
  }
  const safeDir = normalizeWindDir(WORLD_WIND_DIR) || 'N';
  WORLD_WIND_DIR = safeDir;
  const dirInfo = WIND_DIR_TABLE[safeDir];
  return {
    tier: info.tier,
    key: info.key,
    label: info.label,
    dir: dirInfo.key,
    deg: dirInfo.deg,
    vec: { dx: dirInfo.vec.dx, dz: dirInfo.vec.dz }
  };
}

function setWindState(tier, dir = null) {
  const safeTier = normalizeWindTier(tier);
  const prevWindTier = WORLD_WIND_TIER;
  WORLD_WIND_TIER = safeTier;
  if (safeTier <= 1) {
    WORLD_WIND_DIR = null;
  } else {
    WORLD_WIND_DIR = normalizeWindDir(dir) || 'N';
  }
  if (prevWindTier !== safeTier && typeof window.emitWorldEvent === 'function') {
    window.emitWorldEvent('wind_changed', { fromTier: prevWindTier, toTier: safeTier });
  }
  return getWindState();
}

function rollWindForNewDay(day = GAME_DAY, weatherKey = null, randFn = Math.random) {
  const d = Math.max(1, Math.floor(Number(day) || 1));
  if (d <= 1) return setWindState(1, null);
  const wKey = (typeof weatherKey === 'string' && weatherKey.trim())
    ? normalizeWeatherKey(weatherKey)
    : getWeatherKey();
  const weights = WIND_WEATHER_WEIGHTS[wKey] || WIND_WEATHER_WEIGHTS.sunny;
  const pickRand = () => {
    const rRaw = (typeof randFn === 'function') ? Number(randFn()) : Math.random();
    return Number.isFinite(rRaw) ? Math.max(0, Math.min(0.999999, rRaw)) : 0;
  };
  const rTier = pickRand();
  let acc = 0;
  let pickedTier = 1;
  for (let t = 1; t <= 5; t++) {
    acc += Number(weights[t]) || 0;
    if (rTier < acc) {
      pickedTier = t;
      break;
    }
  }
  if (pickedTier <= 1) return setWindState(1, null);
  const rDir = pickRand();
  const dirIdx = Math.min(WIND_DIR_KEYS.length - 1, Math.floor(rDir * WIND_DIR_KEYS.length));
  return setWindState(pickedTier, WIND_DIR_KEYS[dirIdx] || 'N');
}

window.normalizeWindTier = normalizeWindTier;
window.normalizeWindDir = normalizeWindDir;
window.getWindState = getWindState;
window.setWindState = setWindState;
window.rollWindForNewDay = rollWindForNewDay;

const ENV_SEASON_LABELS = Object.freeze({
  spring: '春',
  summer: '夏',
  autumn: '秋',
  winter: '冬'
});

function normalizeEnvSeasonKey(raw) {
  const k = (typeof raw === 'string') ? raw.trim().toLowerCase() : '';
  return Object.prototype.hasOwnProperty.call(ENV_SEASON_LABELS, k) ? k : '';
}

function resolveTemperatureTier(step = TIME_STEP, seasonKey = null, weatherKey = null, windTierOverride = null) {
  const safeStep = (step !== null && step !== undefined && step !== '' && Number.isFinite(Number(step)))
    ? Math.max(0, Math.min(TURNS_PER_DAY - 1, Math.floor(Number(step))))
    : Math.max(0, Math.min(TURNS_PER_DAY - 1, Math.floor(Number(TIME_STEP) || 0)));
  const tp = getTimePeriodInfo(safeStep);
  const phaseIdx = tp ? Number(tp.phaseIdx) : 0;
  const sk = normalizeEnvSeasonKey(seasonKey) || getCalendarInfo(GAME_DAY, safeStep).seasonKey || 'spring';
  const wk = (typeof weatherKey === 'string' && weatherKey.trim()) ? normalizeWeatherKey(weatherKey) : getWeatherKey();
  const wt = (windTierOverride !== null && windTierOverride !== undefined && windTierOverride !== '' && Number.isFinite(Number(windTierOverride)))
    ? normalizeWindTier(windTierOverride)
    : getWindState().tier;

  if (sk === 'winter') {
    if (phaseIdx >= 4) return 1; // 冬の深夜＝極寒
    if (phaseIdx === 1 && wk === 'sunny' && wt <= 2) return 3; // 冬の穏やかな晴れの昼＝快適
    return 2; // 冬の朝・夕方・夜・くもり/雨/強風の日中＝寒い
  }
  if (sk === 'summer') {
    if (phaseIdx >= 4) return 2; // 深夜は年中冷える
    if (phaseIdx === 1) {
      if (wk === 'rain') return 3;
      if (wk === 'sunny' && wt <= 2) return 5; // 夏の晴れの昼（弱風）＝猛暑
      return 4; // 夏の昼（くもり・強風）＝暑い
    }
    if ((phaseIdx === 0 || phaseIdx === 2) && wk === 'sunny') return 4; // 夏の晴れ朝夕＝暑い
    return 3;
  }
  // 春・秋
  if (phaseIdx >= 4) return 2;
  return 3;
}

function resolveWindTier(_step = TIME_STEP, _seasonKey = null, _weatherKey = null, windTierOverride = null) {
  if (windTierOverride !== null && windTierOverride !== undefined && windTierOverride !== '' && Number.isFinite(Number(windTierOverride))) {
    return normalizeWindTier(windTierOverride);
  }
  return getWindState().tier;
}

// ============================================================================
// Step 9-1：自然災害（地震・津波・噴火：規模 1〜5）＆風化（規模 1〜5）の共通契約・単一窓口
// ・自然災害（activeHazard）と日跨ぎ風化（lastWeathering）を明確に分離し、災害スロットを塞がない
// ・独立保存キー ai_hazard_enabled_v1（既定 true・WORLD_SAVE_KEY / タイムマシン非干渉）
// ============================================================================
const HAZARD_ENABLED_STORAGE_KEY = window.HAZARD_ENABLED_STORAGE_KEY = 'ai_hazard_enabled_v1';
const HAZARD_KIND_KEYS = window.HAZARD_KIND_KEYS = Object.freeze(['quake', 'tsunami', 'eruption']);
const HAZARD_KIND_TABLE = window.HAZARD_KIND_TABLE = Object.freeze({
  quake:    Object.freeze({ key: 'quake',    label: '地震', icon: '🪨', active: true }),
  tsunami:  Object.freeze({ key: 'tsunami',  label: '津波', icon: '🌊', active: true }),
  eruption: Object.freeze({ key: 'eruption', label: '噴火', icon: '🌋', active: true })
});
const HAZARD_SCALE_TABLE = window.HAZARD_SCALE_TABLE = Object.freeze({
  1: Object.freeze({ scale: 1, key: 'minor',    label: 'ごく小さい', activeTurns: 1, healthDamageMax: 0 }),
  2: Object.freeze({ scale: 2, key: 'small',    label: '小さい',     activeTurns: 2, healthDamageMax: 0 }),
  3: Object.freeze({ scale: 3, key: 'moderate', label: '中くらい',   activeTurns: 2, healthDamageMax: 0 }),
  4: Object.freeze({ scale: 4, key: 'large',    label: '大きい',     activeTurns: 3, healthDamageMax: 5 }),
  5: Object.freeze({ scale: 5, key: 'severe',   label: 'とても大きい', activeTurns: 3, healthDamageMax: 10 })
});
const WEATHERING_SCALE_TABLE = window.WEATHERING_SCALE_TABLE = Object.freeze({
  1: Object.freeze({ scale: 1, key: 'gentle', label: 'ごく穏やか', maxSoilCollapse: 1, maxItemDecay: 0 }),
  2: Object.freeze({ scale: 2, key: 'mild',   label: '穏やか',     maxSoilCollapse: 1, maxItemDecay: 1 }),
  3: Object.freeze({ scale: 3, key: 'steady', label: 'やや強め',   maxSoilCollapse: 2, maxItemDecay: 1 }),
  4: Object.freeze({ scale: 4, key: 'strong', label: '強め',       maxSoilCollapse: 2, maxItemDecay: 2 }),
  5: Object.freeze({ scale: 5, key: 'harsh',  label: '激しい',     maxSoilCollapse: 3, maxItemDecay: 2 })
});
const HAZARD_DEFAULT_COOLDOWN_DAYS = 4;

function normalizeHazardEnabledFlag(raw) {
  if (raw === false || raw === 0) return false;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === '0' || s === 'false' || s === 'off' || s === 'no') return false;
    if (s === '1' || s === 'true' || s === 'on' || s === 'yes') return true;
  }
  return true;
}

function getHazardEnabled() {
  try {
    const raw = safeStorage.getItem(HAZARD_ENABLED_STORAGE_KEY);
    if (raw === null || raw === undefined || raw === '') return true;
    return normalizeHazardEnabledFlag(raw);
  } catch (e) {
    return true;
  }
}

const HAZARD_SAFE_START_DAYS = window.HAZARD_SAFE_START_DAYS = 5;
const HAZARD_DAILY_TRIGGER_CHANCE = window.HAZARD_DAILY_TRIGGER_CHANCE = 0.22;
const HAZARD_SCALE_WEIGHTS = Object.freeze({ 1: 0.25, 2: 0.30, 3: 0.25, 4: 0.14, 5: 0.06 });

function resolveHazardDurations(kind, scale = 1) {
  const k = normalizeHazardKind(kind) || 'quake';
  const s = normalizeHazardScale(scale) || 1;
  if (k === 'tsunami') {
    return {
      omenTurns: s >= 4 ? 3 : 2,
      activeTurns: s >= 4 ? 2 : 1,
      cooldownDays: s >= 4 ? 5 : (s >= 3 ? 4 : 3)
    };
  }
  if (k === 'eruption') {
    return {
      omenTurns: 2,
      activeTurns: s <= 2 ? 2 : (s <= 4 ? 3 : 4),
      cooldownDays: s >= 4 ? 5 : (s >= 3 ? 4 : 3)
    };
  }
  // quake
  return {
    omenTurns: 1,
    activeTurns: s <= 1 ? 1 : (s <= 3 ? 2 : 3),
    cooldownDays: s >= 4 ? 5 : (s >= 3 ? 4 : 3)
  };
}

function syncHazardEnabledToggleUI() {
  const enabled = getHazardEnabled();
  const chk = (typeof document !== 'undefined' && document) ? document.getElementById('setting-hazard-enabled-toggle') : null;
  if (chk) chk.checked = enabled;
  const lbl = (typeof document !== 'undefined' && document) ? document.getElementById('hazard-enabled-toggle-label') : null;
  if (lbl) lbl.innerText = enabled ? '🌋 自然災害 ON（6日目以降）' : '🌋 自然災害 OFF（平常維持）';
}

function setHazardEnabled(flag) {
  const safe = normalizeHazardEnabledFlag(flag);
  try {
    safeStorage.setItem(HAZARD_ENABLED_STORAGE_KEY, safe ? '1' : '0');
  } catch (e) {}
  if (!safe) {
    clearHazardState();
  }
  syncHazardEnabledToggleUI();
  if (typeof updateEnvironmentAndUI === 'function') {
    updateEnvironmentAndUI();
  } else if (typeof window !== 'undefined' && typeof window.updateEnvironmentAndUI === 'function') {
    window.updateEnvironmentAndUI();
  }
  return safe;
}

window.toggleHazardEnabled = function(flag) {
  const enabled = setHazardEnabled(flag);
  if (!enabled && typeof saveWorldState === 'function') {
    saveWorldState();
  }
  if (typeof showToast === 'function') {
    showToast(enabled ? '🌋 自然災害 ON（6日目以降）' : '🌋 自然災害 OFF（発生中の災害も解除しました）');
  }
};

// Step 11-3：敵対キャラ ON/OFF 独立設定（WORLD_SAVE_KEY / タイムマシン非干渉・OFF時は敵対を即時退去）
const HOSTILE_ENTITIES_ENABLED_STORAGE_KEY = window.HOSTILE_ENTITIES_ENABLED_STORAGE_KEY = 'ai_hostile_entities_enabled_v1';

function normalizeHostileEntitiesEnabledFlag(raw) {
  if (raw === false || raw === 0) return false;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === '0' || s === 'false' || s === 'off' || s === 'no') return false;
    if (s === '1' || s === 'true' || s === 'on' || s === 'yes') return true;
  }
  return true;
}

function getHostileEntitiesEnabled() {
  try {
    const raw = safeStorage.getItem(HOSTILE_ENTITIES_ENABLED_STORAGE_KEY);
    if (raw === null || raw === undefined || raw === '') return true;
    return normalizeHostileEntitiesEnabledFlag(raw);
  } catch (e) {
    return true;
  }
}
window.getHostileEntitiesEnabled = getHostileEntitiesEnabled;

function syncHostileEntitiesToggleUI() {
  const enabled = getHostileEntitiesEnabled();
  const chk = (typeof document !== 'undefined' && document) ? document.getElementById('setting-hostile-entities-toggle') : null;
  if (chk) chk.checked = enabled;
  const lbl = (typeof document !== 'undefined' && document) ? document.getElementById('hostile-entities-toggle-label') : null;
  if (lbl) lbl.innerText = enabled ? '👾 敵対キャラ ON（6日目以降・夜）' : '👾 敵対キャラ OFF（出現なし）';
}
window.syncHostileEntitiesToggleUI = syncHostileEntitiesToggleUI;

function removeAllHostileEntitiesNow() {
  const VW = window.VoxelWorld;
  if (!VW || typeof VW.getEntities !== 'function' || typeof VW.removeEntity !== 'function') return 0;
  const hostiles = VW.getEntities().filter(e => e && e.faction === 'hostile');
  let removed = 0;
  for (let i = 0; i < hostiles.length; i++) {
    if (VW.removeEntity(hostiles[i].id)) removed++;
  }
  if (removed > 0 && typeof window !== 'undefined' && typeof window.syncEntitiesVisual === 'function') {
    try { window.syncEntitiesVisual(); } catch (e) {}
  }
  return removed;
}
window.removeAllHostileEntitiesNow = removeAllHostileEntitiesNow;

function setHostileEntitiesEnabled(flag) {
  const safe = normalizeHostileEntitiesEnabledFlag(flag);
  try {
    safeStorage.setItem(HOSTILE_ENTITIES_ENABLED_STORAGE_KEY, safe ? '1' : '0');
  } catch (e) {}
  if (!safe) {
    removeAllHostileEntitiesNow();
  }
  syncHostileEntitiesToggleUI();
  if (typeof updateEnvironmentAndUI === 'function') {
    updateEnvironmentAndUI();
  } else if (typeof window !== 'undefined' && typeof window.updateEnvironmentAndUI === 'function') {
    window.updateEnvironmentAndUI();
  }
  return safe;
}
window.setHostileEntitiesEnabled = setHostileEntitiesEnabled;

function toggleHostileEntitiesEnabled(flag) {
  const enabled = setHostileEntitiesEnabled(flag);
  if (!enabled && typeof saveWorldState === 'function') {
    saveWorldState();
  }
  if (typeof showToast === 'function') {
    showToast(enabled ? '👾 敵対キャラ ON（6日目以降・夜）' : '👾 敵対キャラ OFF（今いる敵対キャラも退去させました）');
  }
  return enabled;
}
window.toggleHostileEntitiesEnabled = toggleHostileEntitiesEnabled;

function createDefaultHazardState() {
  return {
    kind: null,
    scale: 0,
    phase: 'none',
    remainingTurns: 0,
    cooldownUntilDay: 0,
    lastRollDay: 0,
    impactApplied: false,
    aftermathApplied: false
  };
}

function normalizeHazardKind(raw) {
  if (typeof raw !== 'string') return null;
  const k = raw.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(HAZARD_KIND_TABLE, k) ? k : null;
}

function normalizeHazardScale(raw) {
  if (raw === null || raw === undefined || raw === '') return 0;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.min(5, n));
}

function normalizeHazardState(raw) {
  const base = createDefaultHazardState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const cooldownUntilDay = Number.isFinite(Number(raw.cooldownUntilDay))
    ? Math.max(0, Math.floor(Number(raw.cooldownUntilDay)))
    : 0;
  const lastRollDay = Number.isFinite(Number(raw.lastRollDay))
    ? Math.max(0, Math.floor(Number(raw.lastRollDay)))
    : 0;
  const kind = normalizeHazardKind(raw.kind);
  if (!kind) {
    return {
      kind: null,
      scale: 0,
      phase: 'none',
      remainingTurns: 0,
      cooldownUntilDay,
      lastRollDay,
      impactApplied: false,
      aftermathApplied: false
    };
  }
  const scale = normalizeHazardScale(raw.scale) || 1;
  const rawPhase = (typeof raw.phase === 'string') ? raw.phase.trim().toLowerCase() : '';
  const phase = (rawPhase === 'omen' || rawPhase === 'active') ? rawPhase : (rawPhase === 'none' ? 'none' : 'active');
  const remainingTurns = Number.isFinite(Number(raw.remainingTurns))
    ? Math.max(0, Math.floor(Number(raw.remainingTurns)))
    : 0;
  if (phase === 'none' || remainingTurns <= 0) {
    return {
      kind: null,
      scale: 0,
      phase: 'none',
      remainingTurns: 0,
      cooldownUntilDay,
      lastRollDay,
      impactApplied: false,
      aftermathApplied: false
    };
  }
  return {
    kind,
    scale,
    phase,
    remainingTurns,
    cooldownUntilDay,
    lastRollDay,
    impactApplied: Boolean(raw.impactApplied),
    aftermathApplied: Boolean(raw.aftermathApplied)
  };
}

let WORLD_HAZARD_STATE = createDefaultHazardState();

function getHazardState() {
  WORLD_HAZARD_STATE = normalizeHazardState(WORLD_HAZARD_STATE);
  return Object.assign({}, WORLD_HAZARD_STATE);
}

function setHazardState(next) {
  WORLD_HAZARD_STATE = normalizeHazardState(next);
  return getHazardState();
}

function clearHazardState(opts = null) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const resetAll = Boolean(o.resetAll);
  const prev = getHazardState();
  WORLD_HAZARD_STATE = {
    kind: null,
    scale: 0,
    phase: 'none',
    remainingTurns: 0,
    cooldownUntilDay: resetAll ? 0 : prev.cooldownUntilDay,
    lastRollDay: resetAll ? 0 : prev.lastRollDay,
    impactApplied: false,
    aftermathApplied: false
  };
  return getHazardState();
}

function rollDailyHazard(day = GAME_DAY, opts = null) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const curDay = Number.isFinite(Number(day))
    ? Math.max(1, Math.floor(Number(day)))
    : Math.max(1, Math.floor(Number(typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1) || 1));
  const cur = getHazardState();

  if (!getHazardEnabled()) {
    return { rolled: false, triggered: false, reason: 'disabled', hazard: cur };
  }
  const forceTrigger = Boolean(o.forceTrigger);
  if (!forceTrigger && curDay <= HAZARD_SAFE_START_DAYS) {
    return { rolled: false, triggered: false, reason: 'safe_start', hazard: cur };
  }
  if (cur.kind && cur.phase !== 'none') {
    return { rolled: false, triggered: false, reason: 'already_active', hazard: cur };
  }
  if (!forceTrigger && cur.lastRollDay === curDay) {
    return { rolled: false, triggered: false, reason: 'idempotent', hazard: cur };
  }
  if (!forceTrigger && !o.ignoreCooldown && curDay < (cur.cooldownUntilDay || 0)) {
    return { rolled: false, triggered: false, reason: 'cooldown', hazard: cur };
  }

  const pickRand = () => {
    const rRaw = (typeof o.randFn === 'function') ? Number(o.randFn()) : Math.random();
    return Number.isFinite(rRaw) ? Math.max(0, Math.min(0.999999, rRaw)) : 0;
  };
  const chance = Number.isFinite(Number(o.chance))
    ? Math.max(0, Math.min(1, Number(o.chance)))
    : HAZARD_DAILY_TRIGGER_CHANCE;

  const rTrig = forceTrigger ? 0 : pickRand();
  if (!forceTrigger && rTrig >= chance) {
    const stayed = setHazardState(Object.assign({}, cur, { lastRollDay: curDay }));
    return { rolled: true, triggered: false, reason: 'miss', hazard: stayed };
  }

  let kind = normalizeHazardKind(o.forceKind);
  if (!kind) {
    const rKind = pickRand();
    const kIdx = Math.min(HAZARD_KIND_KEYS.length - 1, Math.floor(rKind * HAZARD_KIND_KEYS.length));
    kind = HAZARD_KIND_KEYS[kIdx] || 'quake';
  }
  let scale = normalizeHazardScale(o.forceScale);
  if (!scale) {
    const rScale = pickRand();
    let acc = 0;
    scale = 1;
    for (let s = 1; s <= 5; s++) {
      acc += Number(HAZARD_SCALE_WEIGHTS[s]) || 0;
      if (rScale < acc) {
        scale = s;
        break;
      }
    }
  }
  const dur = resolveHazardDurations(kind, scale);
  const omenTurns = Number.isFinite(Number(o.omenTurns))
    ? Math.max(1, Math.floor(Number(o.omenTurns)))
    : dur.omenTurns;
  const started = setHazardState({
    kind,
    scale,
    phase: 'omen',
    remainingTurns: omenTurns,
    cooldownUntilDay: cur.cooldownUntilDay || 0,
    lastRollDay: curDay,
    impactApplied: false,
    aftermathApplied: false
  });
  return { rolled: true, triggered: true, reason: 'triggered', hazard: started };
}

function advanceHazardTurn(opts = null) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const cur = getHazardState();
  if (!cur.kind || cur.phase === 'none') {
    return { changed: false, transition: 'none', prev: cur, current: cur };
  }
  const nextRem = Math.max(0, cur.remainingTurns - 1);
  if (nextRem > 0) {
    const updated = setHazardState(Object.assign({}, cur, { remainingTurns: nextRem }));
    return { changed: true, transition: 'tick', prev: cur, current: updated };
  }
  const dur = resolveHazardDurations(cur.kind, cur.scale);
  if (cur.phase === 'omen') {
    const activeTurns = Number.isFinite(Number(o.activeTurns))
      ? Math.max(1, Math.floor(Number(o.activeTurns)))
      : dur.activeTurns;
    const updated = setHazardState(Object.assign({}, cur, {
      phase: 'active',
      remainingTurns: activeTurns,
      impactApplied: false,
      aftermathApplied: false
    }));
    return { changed: true, transition: 'omen_to_active', prev: cur, current: updated };
  }
  const curDay = Number.isFinite(Number(o.day))
    ? Math.max(1, Math.floor(Number(o.day)))
    : Math.max(1, Math.floor(Number(typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1) || 1));
  const cooldownDays = Number.isFinite(Number(o.cooldownDays))
    ? Math.max(0, Math.floor(Number(o.cooldownDays)))
    : dur.cooldownDays;
  const updated = setHazardState({
    kind: null,
    scale: 0,
    phase: 'none',
    remainingTurns: 0,
    cooldownUntilDay: Math.max(cur.cooldownUntilDay || 0, curDay + cooldownDays),
    lastRollDay: cur.lastRollDay || curDay,
    impactApplied: false,
    aftermathApplied: false
  });
  return { changed: true, transition: 'ended', prev: cur, current: updated };
}

function createDefaultWeatheringState() {
  return {
    day: 0,
    scale: 0,
    collapsedCount: 0,
    decayedItemCount: 0
  };
}

function normalizeWeatheringState(raw) {
  const base = createDefaultWeatheringState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const day = Number.isFinite(Number(raw.day)) ? Math.max(0, Math.floor(Number(raw.day))) : 0;
  if (day <= 0) return base;
  const rawScale = Number.isFinite(Number(raw.scale)) ? Math.floor(Number(raw.scale)) : 0;
  const scale = rawScale <= 0 ? 0 : Math.max(1, Math.min(5, rawScale));
  const collapsedCount = Number.isFinite(Number(raw.collapsedCount))
    ? Math.max(0, Math.floor(Number(raw.collapsedCount)))
    : 0;
  const decayedItemCount = Number.isFinite(Number(raw.decayedItemCount))
    ? Math.max(0, Math.floor(Number(raw.decayedItemCount)))
    : 0;
  return { day, scale, collapsedCount, decayedItemCount };
}

let WORLD_WEATHERING_STATE = createDefaultWeatheringState();

function getLastWeatheringState() {
  WORLD_WEATHERING_STATE = normalizeWeatheringState(WORLD_WEATHERING_STATE);
  return Object.assign({}, WORLD_WEATHERING_STATE);
}

function setLastWeatheringState(next) {
  WORLD_WEATHERING_STATE = normalizeWeatheringState(next);
  return getLastWeatheringState();
}

function clearLastWeatheringState() {
  WORLD_WEATHERING_STATE = createDefaultWeatheringState();
  return getLastWeatheringState();
}

window.resolveHazardDurations = resolveHazardDurations;
window.syncHazardEnabledToggleUI = syncHazardEnabledToggleUI;
window.getHazardEnabled = getHazardEnabled;
window.setHazardEnabled = setHazardEnabled;
window.normalizeHazardKind = normalizeHazardKind;
window.normalizeHazardScale = normalizeHazardScale;
window.normalizeHazardState = normalizeHazardState;
window.getHazardState = getHazardState;
window.setHazardState = setHazardState;
window.clearHazardState = clearHazardState;
window.rollDailyHazard = rollDailyHazard;
window.advanceHazardTurn = advanceHazardTurn;
window.normalizeWeatheringState = normalizeWeatheringState;
window.getLastWeatheringState = getLastWeatheringState;
window.setLastWeatheringState = setLastWeatheringState;
window.clearLastWeatheringState = clearLastWeatheringState;

function getEnvironmentState(opts = null) {
  const o = (opts && typeof opts === 'object') ? opts : null;
  const hasNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  const day = hasNum(o && o.day)
    ? Math.max(1, Math.floor(Number(o.day)))
    : Math.max(1, Math.floor(Number(typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1) || 1));
  const step = hasNum(o && o.step)
    ? Math.max(0, Math.min(TURNS_PER_DAY - 1, Math.floor(Number(o.step))))
    : Math.max(0, Math.min(TURNS_PER_DAY - 1, Math.floor(Number(typeof TIME_STEP !== 'undefined' ? TIME_STEP : 0) || 0)));
  const tp = getTimePeriodInfo(step);
  const cal = getCalendarInfo(day, step);
  const optSeasonKey = (o && typeof o.seasonKey === 'string') ? normalizeEnvSeasonKey(o.seasonKey) : '';
  const seasonKey = optSeasonKey || (cal && cal.seasonKey) || 'spring';
  const seasonLabel = ENV_SEASON_LABELS[seasonKey] || (cal && cal.seasonLabel) || '春';
  const weatherKey = (o && typeof o.weatherKey === 'string' && o.weatherKey.trim())
    ? normalizeWeatherKey(o.weatherKey)
    : getWeatherKey();
  const wInf = getWeatherInfo(weatherKey);

  const curWind = getWindState();
  const hasOptWindTier = hasNum(o && o.windTier);
  const windTier = resolveWindTier(step, seasonKey, wInf.key, hasOptWindTier ? o.windTier : null);
  const windInfo = WIND_TIER_TABLE[windTier] || WIND_TIER_TABLE[1];
  let windDir = null;
  let windDeg = null;
  let windVec = { dx: 0, dz: 0 };
  if (windInfo.tier >= 2) {
    const optDir = (o && typeof o.windDir === 'string') ? normalizeWindDir(o.windDir) : null;
    const resolvedDir = optDir || curWind.dir || 'N';
    const dirInfo = WIND_DIR_TABLE[resolvedDir] || WIND_DIR_TABLE.N;
    windDir = dirInfo.key;
    windDeg = dirInfo.deg;
    windVec = { dx: dirInfo.vec.dx, dz: dirInfo.vec.dz };
  }

  const temperatureTier = resolveTemperatureTier(step, seasonKey, wInf.key, windInfo.tier);
  const tempInfo = TEMPERATURE_TIER_TABLE[temperatureTier] || TEMPERATURE_TIER_TABLE[3];

  const hazardRaw = (o && o.hazard !== undefined) ? normalizeHazardState(o.hazard) : getHazardState();
  const hazardKindInfo = hazardRaw.kind ? (HAZARD_KIND_TABLE[hazardRaw.kind] || null) : null;
  const hazard = Object.assign({}, hazardRaw, {
    label: hazardKindInfo ? hazardKindInfo.label : '',
    icon: hazardKindInfo ? hazardKindInfo.icon : '',
    isOmen: Boolean(hazardRaw.kind && hazardRaw.phase === 'omen'),
    isActive: Boolean(hazardRaw.kind && hazardRaw.phase === 'active')
  });

  const weatheringRaw = (o && o.weathering !== undefined) ? normalizeWeatheringState(o.weathering) : getLastWeatheringState();
  const weathering = Object.assign({}, weatheringRaw, {
    isToday: Boolean(weatheringRaw.day === day && (weatheringRaw.collapsedCount > 0 || weatheringRaw.decayedItemCount > 0))
  });

  return {
    day,
    step,
    hour: tp.hour,
    clockText: tp.clockText,
    phaseIdx: tp.phaseIdx,
    timeShort: tp.short,
    timeLabel: tp.label,
    seasonKey,
    seasonLabel,
    weatherKey: wInf.key,
    weatherLabel: wInf.label,
    isRain: wInf.key === 'rain',
    temperatureTier: tempInfo.tier,
    temperatureKey: tempInfo.key,
    temperatureLabel: tempInfo.label,
    isCold: tempInfo.tier <= 2,
    isHot: tempInfo.tier >= 4,
    windTier: windInfo.tier,
    windKey: windInfo.key,
    windLabel: windInfo.label,
    isWindy: windInfo.tier >= 4,
    windDir,
    windDeg,
    windVec,
    hazard,
    weathering
  };
}

window.resolveTemperatureTier = resolveTemperatureTier;
window.resolveWindTier = resolveWindTier;
window.getEnvironmentState = getEnvironmentState;

// ============================================================================
// 空・太陽の表現（5段階の器・見た目専用／コンパス・時刻表示とは軸分離）
// ============================================================================
const SKY_VISUAL_TIER_STORAGE_KEY = 'ai_sky_visual_tier_v1';
const COMPASS_RING_STORAGE_KEY = 'ai_compass_ring_enabled_v1';
const CLOCK_DISPLAY_STORAGE_KEY = 'ai_clock_display_enabled_v1';

const SKY_VISUAL_TIER_TABLE = window.SKY_VISUAL_TIER_TABLE = Object.freeze({
  1: Object.freeze({
    tier: 1,
    key: 'toon_face',
    label: 'Tier 1：顔つき太陽とお月さま（アニメ空）',
    shortLabel: '顔つき太陽（アニメ空）',
    renderMode: 'toon',
    active: true,
    fallbackTier: 1
  }),
  2: Object.freeze({
    tier: 2,
    key: 'orbital_simple',
    label: 'Tier 2：シンプル太陽・月の24時間軌道',
    shortLabel: '24時間軌道（シンプル空）',
    renderMode: 'orbital',
    active: true,
    fallbackTier: 2
  }),
  3: Object.freeze({
    tier: 3,
    key: 'atmospheric_horizon',
    label: 'Tier 3：朝焼け・夕焼けグラデ空',
    shortLabel: '朝夕グラデ空',
    renderMode: 'gradient',
    active: true,
    fallbackTier: 3
  }),
  4: Object.freeze({
    tier: 4,
    key: 'realistic_constellation',
    label: 'Tier 4：リアル空（季節高度差＆星座）',
    shortLabel: 'リアル空＋星座',
    renderMode: 'realistic',
    active: true,
    fallbackTier: 4
  }),
  5: Object.freeze({
    tier: 5,
    key: 'realtime_sensor',
    label: 'Tier 5：実機コンパス連動（AndroidCompass）',
    shortLabel: '実機コンパス連動',
    renderMode: 'realistic',
    active: true,
    fallbackTier: 4
  })
});

// ============================================================================
// Step 10-D：AndroidCompass 本接続（単一受け口・ポーリング＆プッシュ両対応・純粋関数）
// ============================================================================
const NATIVE_COMPASS_POLL_INTERVAL_MS = 100;
const NATIVE_COMPASS_DEADBAND_DEG = 1.5;

function normalizeCompassHeadingDeg(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const norm = ((n % 360) + 360) % 360;
  return norm === 360 || Object.is(norm, -0) ? 0 : norm;
}

function shortestCompassAngleDiffDeg(targetDeg, currentDeg) {
  const t = normalizeCompassHeadingDeg(targetDeg);
  const c = normalizeCompassHeadingDeg(currentDeg);
  if (t === null || c === null) return 0;
  let diff = (t - c) % 360;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return Object.is(diff, -0) ? 0 : diff;
}

function stepSmoothedCompassHeadingDeg(currentDeg, targetDeg, opts = null) {
  const target = normalizeCompassHeadingDeg(targetDeg);
  if (target === null) return normalizeCompassHeadingDeg(currentDeg);
  const current = normalizeCompassHeadingDeg(currentDeg);
  if (current === null) return target;
  const o = (opts && typeof opts === 'object') ? opts : {};
  const deadband = Number.isFinite(Number(o.deadbandDeg)) ? Math.max(0, Number(o.deadbandDeg)) : NATIVE_COMPASS_DEADBAND_DEG;
  const dt = Number.isFinite(Number(o.dtSec)) ? Math.min(0.1, Math.max(0.004, Number(o.dtSec))) : 0.016;
  const smoothRate = Number.isFinite(Number(o.smoothRate)) ? Math.max(0.5, Number(o.smoothRate)) : 8.5;
  const maxStep = Number.isFinite(Number(o.maxStepDeg)) ? Math.max(1, Number(o.maxStepDeg)) : 40;

  const diff = shortestCompassAngleDiffDeg(target, current);
  if (Math.abs(diff) < deadband) return current;
  const clampedDiff = Math.max(-maxStep, Math.min(maxStep, diff));
  const alpha = 1 - Math.exp(-smoothRate * dt);
  return normalizeCompassHeadingDeg(current + clampedDiff * alpha);
}

function compassAzimuthDegToCamTheta(azDeg) {
  const norm = normalizeCompassHeadingDeg(azDeg);
  if (norm === null) return 0;
  const rad = -(norm * Math.PI) / 180;
  return Object.is(rad, -0) ? 0 : rad;
}

function formatCompassDirectionLabel(azDeg, useFourCardinals = false) {
  const norm = normalizeCompassHeadingDeg(azDeg);
  if (norm === null) return '—';
  if (useFourCardinals) {
    const dirs4 = ['北', '東', '南', '西'];
    return dirs4[Math.round(norm / 90) % 4];
  }
  const dirs8 = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
  return dirs8[Math.round(norm / 45) % 8];
}

function createDefaultNativeCompassState() {
  return {
    connected: false,
    source: 'none',
    rawHeading: null,
    kidHeading: null,
    kidSnapped: false,
    isUpright: false,
    accuracy: null,
    lowAccuracy: false,
    gps: {
      available: false,
      lat: null,
      lon: null
    },
    updatedAt: 0
  };
}

let nativeCompassState = createDefaultNativeCompassState();
let nativeCompassPollTimerId = null;

function isAndroidCompassBridgeAvailable() {
  return Boolean(
    typeof window !== 'undefined'
    && window.AndroidCompass
    && typeof window.AndroidCompass.getSensorJson === 'function'
  );
}

function getNativeCompassState() {
  return {
    connected: Boolean(nativeCompassState.connected),
    bridgeAvailable: isAndroidCompassBridgeAvailable(),
    pollingActive: nativeCompassPollTimerId !== null,
    source: nativeCompassState.source,
    rawHeading: nativeCompassState.rawHeading,
    kidHeading: nativeCompassState.kidHeading,
    kidSnapped: Boolean(nativeCompassState.kidSnapped),
    isUpright: Boolean(nativeCompassState.isUpright),
    accuracy: nativeCompassState.accuracy,
    lowAccuracy: Boolean(nativeCompassState.lowAccuracy),
    gps: {
      available: Boolean(nativeCompassState.gps && nativeCompassState.gps.available),
      lat: nativeCompassState.gps ? nativeCompassState.gps.lat : null,
      lon: nativeCompassState.gps ? nativeCompassState.gps.lon : null
    },
    updatedAt: nativeCompassState.updatedAt
  };
}

function syncNativeCompassSettingsStatusUI() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
  const el = document.getElementById('sky-tier5-sensor-status');
  if (!el) return;
  const tier = getSkyVisualTier();
  const st = getNativeCompassState();
  if (tier !== 5) {
    el.style.display = 'none';
    return;
  }
  el.style.display = 'block';
  if (!st.connected) {
    el.className = 'sky-sensor-status-line is-fallback';
    el.textContent = '🌐 センサー未接続（通常ブラウザ：Tier 4相当で表示中）';
    return;
  }
  const accLabels = ['要補正(0)', '低(1)', '中(2)', '高(3)'];
  const accText = (st.accuracy !== null && accLabels[st.accuracy]) ? accLabels[st.accuracy] : '—';
  const gpsText = st.gps.available ? 'GPS取得済' : 'GPS未取得';
  const postureText = st.isUpright ? '立て持ち' : '寝かせ持ち';
  const dirText = formatCompassDirectionLabel(st.kidSnapped ? st.kidHeading : st.rawHeading, st.kidSnapped);
  const degText = (st.rawHeading !== null) ? `${Math.round(st.rawHeading)}°` : '—';
  el.className = st.lowAccuracy ? 'sky-sensor-status-line is-warn' : 'sky-sensor-status-line is-connected';
  el.textContent = `🧭 接続済：${dirText} ${degText}｜${postureText}｜精度:${accText}｜${gpsText}`;
}

function notifyNativeCompassUiUpdated() {
  syncNativeCompassSettingsStatusUI();
  if (typeof window !== 'undefined' && typeof window.syncNativeCompassHudUI === 'function') {
    window.syncNativeCompassHudUI();
  }
}

function setNativeCompassHeading(payload, opts = null) {
  let data = payload;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) return false;
    try {
      data = JSON.parse(trimmed);
    } catch (e) {
      return false;
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

  const rawP = normalizeCompassHeadingDeg(
    data.p !== undefined ? data.p : (data.rawHeading !== undefined ? data.rawHeading : data.heading)
  );
  const rawK = normalizeCompassHeadingDeg(
    data.k !== undefined ? data.k : data.kidHeading
  );
  if (rawP === null && rawK === null) return false;

  const nextRaw = rawP !== null ? rawP : rawK;
  const nextKid = rawK !== null ? rawK : nextRaw;
  const nextKs = (data.ks !== undefined)
    ? (data.ks === 1 || data.ks === true || data.ks === '1')
    : (data.kidSnapped !== undefined ? Boolean(data.kidSnapped) : false);
  const nextUp = (data.up !== undefined)
    ? (data.up === 1 || data.up === true || data.up === '1')
    : (data.isUpright !== undefined ? Boolean(data.isUpright) : false);

  let nextAcc = nativeCompassState.accuracy;
  const accRaw = (data.acc !== undefined) ? data.acc : data.accuracy;
  if (accRaw !== undefined && accRaw !== null && accRaw !== '') {
    const accNum = Number(accRaw);
    if (Number.isFinite(accNum)) {
      nextAcc = Math.max(0, Math.min(3, Math.round(accNum)));
    }
  }
  const nextLowAcc = (nextAcc !== null && nextAcc <= 1);

  let nextGps = {
    available: Boolean(nativeCompassState.gps && nativeCompassState.gps.available),
    lat: nativeCompassState.gps ? nativeCompassState.gps.lat : null,
    lon: nativeCompassState.gps ? nativeCompassState.gps.lon : null
  };
  if (data.gps !== undefined) {
    const gpsOn = (data.gps === 1 || data.gps === true || data.gps === '1');
    const latNum = Number(data.lat);
    const lonNum = Number(data.lon);
    if (gpsOn && Number.isFinite(latNum) && Number.isFinite(lonNum) && latNum >= -90 && latNum <= 90 && lonNum >= -180 && lonNum <= 180) {
      nextGps = {
        available: true,
        lat: Number(latNum.toFixed(5)),
        lon: Number(lonNum.toFixed(5))
      };
    } else if (!gpsOn) {
      nextGps = { available: false, lat: null, lon: null };
    }
  }

  const wasConnected = nativeCompassState.connected;
  nativeCompassState = {
    connected: true,
    source: (opts && typeof opts.source === 'string' && opts.source) ? opts.source : 'push',
    rawHeading: nextRaw,
    kidHeading: nextKid,
    kidSnapped: nextKs,
    isUpright: nextUp,
    accuracy: nextAcc,
    lowAccuracy: nextLowAcc,
    gps: nextGps,
    updatedAt: Date.now()
  };

  notifyNativeCompassUiUpdated();
  if (!wasConnected && getSkyVisualTier() === 5) {
    if (typeof updateEnvironmentAndUI === 'function') {
      updateEnvironmentAndUI();
    } else if (typeof window !== 'undefined' && typeof window.updateEnvironmentAndUI === 'function') {
      window.updateEnvironmentAndUI();
    }
  }
  return true;
}

function pollNativeCompassOnce() {
  if (!isAndroidCompassBridgeAvailable()) return false;
  try {
    const raw = window.AndroidCompass.getSensorJson();
    if (raw === null || raw === undefined || raw === '') return false;
    return setNativeCompassHeading(raw, { source: 'android_bridge' });
  } catch (e) {
    return false;
  }
}

function stopNativeCompassPolling() {
  if (nativeCompassPollTimerId !== null) {
    clearInterval(nativeCompassPollTimerId);
    nativeCompassPollTimerId = null;
  }
  return false;
}

function syncNativeCompassPollingLifecycle() {
  const tier = getSkyVisualTier();
  const isHidden = Boolean(typeof document !== 'undefined' && document.hidden === true);
  if (tier !== 5 || isHidden || !isAndroidCompassBridgeAvailable()) {
    stopNativeCompassPolling();
    notifyNativeCompassUiUpdated();
    return false;
  }
  if (nativeCompassPollTimerId !== null) {
    notifyNativeCompassUiUpdated();
    return true;
  }
  pollNativeCompassOnce();
  nativeCompassPollTimerId = setInterval(() => {
    if (getSkyVisualTier() !== 5 || (typeof document !== 'undefined' && document.hidden === true) || !isAndroidCompassBridgeAvailable()) {
      stopNativeCompassPolling();
      notifyNativeCompassUiUpdated();
      return;
    }
    pollNativeCompassOnce();
  }, NATIVE_COMPASS_POLL_INTERVAL_MS);
  notifyNativeCompassUiUpdated();
  return true;
}

function resetNativeCompassState() {
  stopNativeCompassPolling();
  nativeCompassState = createDefaultNativeCompassState();
  notifyNativeCompassUiUpdated();
  return getNativeCompassState();
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopNativeCompassPolling();
    else syncNativeCompassPollingLifecycle();
  });
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => {
    stopNativeCompassPolling();
  });
}

function normalizeSkyVisualTier(raw) {
  if (raw === null || raw === undefined || raw === '') return 1;
  const n = Number(typeof raw === 'string' ? raw.trim() : raw);
  if (Number.isInteger(n) && n >= 1 && n <= 5) return n;
  return 1;
}

function getSkyVisualTier() {
  const saved = (typeof safeStorage !== 'undefined' && safeStorage && typeof safeStorage.getItem === 'function')
    ? safeStorage.getItem(SKY_VISUAL_TIER_STORAGE_KEY)
    : null;
  return normalizeSkyVisualTier(saved);
}

function syncSkyVisualTierSelectUI() {
  const sel = document.getElementById('setting-sky-visual-tier');
  if (sel) sel.value = String(getSkyVisualTier());
  syncNativeCompassSettingsStatusUI();
}

function setSkyVisualTier(tier) {
  const chosen = normalizeSkyVisualTier(tier);
  if (typeof safeStorage !== 'undefined' && safeStorage && typeof safeStorage.setItem === 'function') {
    safeStorage.setItem(SKY_VISUAL_TIER_STORAGE_KEY, String(chosen));
  }
  syncSkyVisualTierSelectUI();
  syncNativeCompassPollingLifecycle();
  if (typeof updateEnvironmentAndUI === 'function') {
    updateEnvironmentAndUI();
  } else if (typeof window !== 'undefined' && typeof window.updateEnvironmentAndUI === 'function') {
    window.updateEnvironmentAndUI();
  }
  return chosen;
}

window.onSkyVisualTierChange = function(tier) {
  const chosen = setSkyVisualTier(tier);
  const info = SKY_VISUAL_TIER_TABLE[chosen] || SKY_VISUAL_TIER_TABLE[1];
  if (typeof showToast === 'function') {
    showToast(`☀️ 空・太陽の表現：Tier ${chosen}（${info.shortLabel}）`);
  }
};

// 軸②：方位コンパス・時刻併記の独立トグル（見た目 Tier 1〜5 と完全分離・既定 false）
function normalizeBooleanToggleFlag(raw) {
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    return s === '1' || s === 'true';
  }
  return false;
}

function getCompassRingEnabled() {
  const saved = (typeof safeStorage !== 'undefined' && safeStorage && typeof safeStorage.getItem === 'function')
    ? safeStorage.getItem(COMPASS_RING_STORAGE_KEY)
    : null;
  return normalizeBooleanToggleFlag(saved);
}

function syncCompassRingToggleUI() {
  const enabled = getCompassRingEnabled();
  const chk = document.getElementById('setting-compass-ring-toggle');
  if (chk) chk.checked = enabled;
  const lbl = document.getElementById('compass-ring-toggle-label');
  if (lbl) lbl.innerText = enabled ? '🧭 3Dコンパス表示 ON' : '🧭 3Dコンパス表示 OFF（デフォルト）';
}

function setCompassRingEnabled(flag) {
  const enabled = normalizeBooleanToggleFlag(flag);
  if (typeof safeStorage !== 'undefined' && safeStorage && typeof safeStorage.setItem === 'function') {
    safeStorage.setItem(COMPASS_RING_STORAGE_KEY, enabled ? '1' : '0');
  }
  syncCompassRingToggleUI();
  if (typeof updateEnvironmentAndUI === 'function') {
    updateEnvironmentAndUI();
  } else if (typeof window !== 'undefined' && typeof window.updateEnvironmentAndUI === 'function') {
    window.updateEnvironmentAndUI();
  }
  return enabled;
}

window.toggleCompassRing = function(flag) {
  const enabled = setCompassRingEnabled(flag);
  if (typeof showToast === 'function') {
    showToast(enabled ? '🧭 3Dコンパス表示 ON' : '🧭 3Dコンパス表示 OFF');
  }
};

function getClockDisplayEnabled() {
  const saved = (typeof safeStorage !== 'undefined' && safeStorage && typeof safeStorage.getItem === 'function')
    ? safeStorage.getItem(CLOCK_DISPLAY_STORAGE_KEY)
    : null;
  return normalizeBooleanToggleFlag(saved);
}

function syncClockDisplayToggleUI() {
  const enabled = getClockDisplayEnabled();
  const chk = document.getElementById('setting-clock-display-toggle');
  if (chk) chk.checked = enabled;
  const lbl = document.getElementById('clock-display-toggle-label');
  if (lbl) lbl.innerText = enabled ? '🕒 上部に時刻を表示 ON' : '🕒 上部に時刻を表示 OFF（デフォルト）';
}

function setClockDisplayEnabled(flag) {
  const enabled = normalizeBooleanToggleFlag(flag);
  if (typeof safeStorage !== 'undefined' && safeStorage && typeof safeStorage.setItem === 'function') {
    safeStorage.setItem(CLOCK_DISPLAY_STORAGE_KEY, enabled ? '1' : '0');
  }
  syncClockDisplayToggleUI();
  if (typeof updateEnvironmentAndUI === 'function') {
    updateEnvironmentAndUI();
  } else if (typeof window !== 'undefined' && typeof window.updateEnvironmentAndUI === 'function') {
    window.updateEnvironmentAndUI();
  }
  return enabled;
}

window.toggleClockDisplay = function(flag) {
  const enabled = setClockDisplayEnabled(flag);
  if (typeof showToast === 'function') {
    showToast(enabled ? '🕒 上部に時刻を表示 ON' : '🕒 上部に時刻を表示 OFF');
  }
};

function blendHexColorLinear(baseHex, targetHex, ratio) {
  const t = Math.max(0, Math.min(1, Number(ratio) || 0));
  const br = (baseHex >> 16) & 0xff, bg = (baseHex >> 8) & 0xff, bb = baseHex & 0xff;
  const tr = (targetHex >> 16) & 0xff, tg = (targetHex >> 8) & 0xff, tb = targetHex & 0xff;
  const r = Math.round(br + (tr - br) * t);
  const g = Math.round(bg + (tg - bg) * t);
  const b = Math.round(bb + (tb - bb) * t);
  return (r << 16) | (g << 8) | b;
}

function computeSkyColorForState(renderMode, hour, phaseIdx, weatherKey) {
  let baseHex = 0x152c52;
  if (renderMode === 'toon') {
    if (phaseIdx === 0) baseHex = 0x5fb8ff;      // 朝：親しみやすい明るい青空
    else if (phaseIdx === 1) baseHex = 0x3b9eff; // 昼：くっきり青空
    else if (phaseIdx === 2) baseHex = 0xe88d5a; // 夕方：あたたかい夕焼け
    else if (phaseIdx === 3) baseHex = 0x132245; // 夜：深い紺色の夜空
    else baseHex = 0x091126;                     // 深夜：静かな星空
  } else {
    // Tier 2〜5（24時間時刻に応じた天頂ベース空色）
    if (hour === 5) baseHex = 0x1a2744;
    else if (hour === 6) baseHex = 0x3d6fa3;
    else if (hour >= 7 && hour <= 10) baseHex = 0x2a69b0;
    else if (hour >= 11 && hour <= 15) baseHex = 0x1d4e89;
    else if (hour >= 16 && hour <= 17) baseHex = 0x7b4c64;
    else if (hour === 18) baseHex = 0x3b234a;
    else if (hour === 19) baseHex = 0x181c3a;
    else if (hour >= 20 && hour <= 23) baseHex = 0x070d19;
    else baseHex = 0x030712;
  }
  if (weatherKey === 'cloudy') return blendHexColorLinear(baseHex, 0x475569, 0.38);
  if (weatherKey === 'rain') return blendHexColorLinear(baseHex, 0x1e293b, 0.58);
  return baseHex;
}

function getSeasonalSouthTiltDeg(seasonKey, effectiveTier) {
  if (effectiveTier < 4) return 28;
  if (seasonKey === 'summer') return 14;  // 夏：南中高度が最も高い（約76°）
  if (seasonKey === 'winter') return 46;  // 冬：南中高度が最も低い（約44°）
  return 28;                              // 春・秋：中間（約62°）
}

function computeHorizonGradientState(effectiveTier, hour, weatherKey, skyHex) {
  if (effectiveTier < 3) {
    return {
      active: false,
      kind: 'none',
      intensity: 0,
      zenithColorHex: skyHex,
      horizonColorHex: skyHex
    };
  }
  let kind = 'none';
  let baseIntensity = 0;
  let warmHex = skyHex;
  if (hour === 5 || hour === 6 || hour === 7) {
    kind = 'dawn';
    baseIntensity = (hour === 6) ? 0.92 : 0.58;
    warmHex = (hour === 6) ? 0xfdba74 : 0xfed7aa;
  } else if (hour === 17 || hour === 18 || hour === 19) {
    kind = 'dusk';
    baseIntensity = (hour === 18) ? 0.95 : 0.60;
    warmHex = (hour === 18) ? 0xfb7185 : 0xfb923c;
  }
  if (kind === 'none' || baseIntensity <= 0) {
    return {
      active: false,
      kind: 'none',
      intensity: 0,
      zenithColorHex: skyHex,
      horizonColorHex: skyHex
    };
  }
  const weatherFactor = (weatherKey === 'rain') ? 0.22 : (weatherKey === 'cloudy' ? 0.45 : 1.0);
  const intensity = Number((baseIntensity * weatherFactor).toFixed(3));
  const horizonColorHex = (weatherKey === 'rain')
    ? blendHexColorLinear(warmHex, 0x334155, 0.55)
    : (weatherKey === 'cloudy' ? blendHexColorLinear(warmHex, 0x64748b, 0.35) : warmHex);
  return {
    active: intensity > 0,
    kind,
    intensity,
    zenithColorHex: skyHex,
    horizonColorHex
  };
}

function getSkyVisualState(opts = null) {
  const o = (opts && typeof opts === 'object') ? opts : null;
  const env = getEnvironmentState(o);
  const hasTierOverride = Boolean(o && o.visualTier !== undefined && o.visualTier !== null && o.visualTier !== '');
  const visualTier = hasTierOverride ? normalizeSkyVisualTier(o.visualTier) : getSkyVisualTier();
  const tierInfo = SKY_VISUAL_TIER_TABLE[visualTier] || SKY_VISUAL_TIER_TABLE[1];
  const nativeCompass = getNativeCompassState();
  const sensorConnected = Boolean(nativeCompass && nativeCompass.connected);
  const isRealtimeTier = (visualTier === 5);
  const isRealtimeFallback = Boolean(isRealtimeTier && !sensorConnected);
  const effectiveTier = isRealtimeTier
    ? (sensorConnected ? 5 : (tierInfo.fallbackTier || 4))
    : (tierInfo.active ? tierInfo.tier : (tierInfo.fallbackTier || 4));
  const renderMode = tierInfo.renderMode || (effectiveTier === 1 ? 'toon' : 'orbital');

  const compassRingEnabled = (o && o.compassRingEnabled !== undefined)
    ? normalizeBooleanToggleFlag(o.compassRingEnabled)
    : getCompassRingEnabled();
  const clockDisplayEnabled = (o && o.clockDisplayEnabled !== undefined)
    ? normalizeBooleanToggleFlag(o.clockDisplayEnabled)
    : getClockDisplayEnabled();

  const hour = Number(env.hour);
  const phaseIdx = Number(env.phaseIdx);
  const weatherKey = env.weatherKey || 'sunny';
  const seasonKey = env.seasonKey || 'spring';

  // 座標規約：北=-Z, 東=+X, 南=+Z, 西=-X（ISLAND_CARDINAL_AXES と厳密一致）
  const eastAxis = ISLAND_CARDINAL_AXES.E;
  const southAxis = ISLAND_CARDINAL_AXES.S;
  const orbitRadius = 36;
  const horizonBaseY = 3.2;
  const southTiltDeg = getSeasonalSouthTiltDeg(seasonKey, effectiveTier);
  const southTiltRad = (southTiltDeg * Math.PI) / 180; // 南中時の南(+Z)寄り傾き

  // 太陽軌道：6:00=0(東昇り) → 12:00=π/2(南中) → 18:00=π(西沈み) → 0:00=3π/2(地平下)
  const sunAngleRad = ((hour - 6) / 24) * Math.PI * 2;
  const sunSin = Math.sin(sunAngleRad);
  const sunCos = Math.cos(sunAngleRad);
  const sunPos = {
    x: Number((orbitRadius * sunCos * eastAxis.dx).toFixed(3)),
    y: Number((horizonBaseY + orbitRadius * sunSin * Math.cos(southTiltRad)).toFixed(3)),
    z: Number((orbitRadius * sunSin * Math.sin(southTiltRad) * southAxis.dz).toFixed(3))
  };
  const sunElevationDeg = Number(
    (Math.asin(Math.max(-1, Math.min(1, sunSin * Math.cos(southTiltRad)))) * (180 / Math.PI)).toFixed(1)
  );
  const sunVisible = (hour >= 6 && hour <= 18);

  // 月軌道：太陽と180度対向（18:00東昇り → 0:00南中 → 6:00西沈み、夜間 phaseIdx>=3 で表示）
  const moonAngleRad = ((hour - 18) / 24) * Math.PI * 2;
  const moonSin = Math.sin(moonAngleRad);
  const moonCos = Math.cos(moonAngleRad);
  const moonPos = {
    x: Number((orbitRadius * moonCos * eastAxis.dx).toFixed(3)),
    y: Number((horizonBaseY + orbitRadius * moonSin * Math.cos(southTiltRad)).toFixed(3)),
    z: Number((orbitRadius * moonSin * Math.sin(southTiltRad) * southAxis.dz).toFixed(3))
  };
  const moonElevationDeg = Number(
    (Math.asin(Math.max(-1, Math.min(1, moonSin * Math.cos(southTiltRad)))) * (180 / Math.PI)).toFixed(1)
  );
  const moonVisible = !sunVisible;

  // 天気による減衰係数（晴れ1.0 / くもり0.42 / 雨0.18）
  const weatherAttenuation = (weatherKey === 'rain') ? 0.18 : (weatherKey === 'cloudy' ? 0.42 : 1.0);
  const sunOpacity = sunVisible ? weatherAttenuation : 0;
  const moonOpacity = moonVisible ? weatherAttenuation : 0;

  // 空色・朝夕グラデ・星の濃さ・星座ライン
  const skyHex = computeSkyColorForState(renderMode, hour, phaseIdx, weatherKey);
  const horizonGradient = computeHorizonGradientState(effectiveTier, hour, weatherKey, skyHex);
  const tp = getTimePeriodInfo(env.step);
  let starOpacity = (tp && Number.isFinite(Number(tp.starOpacity))) ? Number(tp.starOpacity) : 0.55;
  if (renderMode === 'toon' && sunVisible) {
    starOpacity = Math.max(0, starOpacity - 0.35);
  }
  const starBoost = (o && Number.isFinite(Number(o.starBoost))) ? Number(o.starBoost) : 0;
  if (starBoost > 0) starOpacity = Math.min(1.0, starOpacity + starBoost);
  if (weatherKey === 'cloudy') starOpacity *= 0.35;
  else if (weatherKey === 'rain') starOpacity *= 0.12;
  starOpacity = Number(Math.max(0, Math.min(1, starOpacity)).toFixed(3));

  // Tier 4+（Tier 5 フォールバック含む）夜間星座ライン可視性
  const constellationActive = Boolean(effectiveTier >= 4 && !sunVisible);
  const constellationWeatherFactor = (weatherKey === 'rain') ? 0.12 : (weatherKey === 'cloudy' ? 0.35 : 1.0);
  const constellationBase = (phaseIdx >= 4) ? 0.58 : 0.44;
  const constellationOpacity = constellationActive
    ? Number((constellationBase * constellationWeatherFactor).toFixed(3))
    : 0;

  // 既存3灯（WORLD_LIGHTING）向けの向き・色・強さ係数
  let ambientColor = 0xffffff;
  let ambientIntensity = 0.82;
  let keyColor = 0xffffff;
  let keyIntensity = 0.24;
  let fillColor = 0xffffff;
  let fillIntensity = 0.14;
  let keyPosition = { x: 8, y: 16, z: 10 };

  if (renderMode !== 'toon') {
    if (phaseIdx === 0) {
      ambientColor = 0xfff7ed; ambientIntensity = 0.78;
      keyColor = 0xffedd5; keyIntensity = 0.26;
    } else if (phaseIdx === 1) {
      ambientColor = 0xffffff; ambientIntensity = 0.84;
      keyColor = 0xfffbeb; keyIntensity = 0.30;
    } else if (phaseIdx === 2) {
      ambientColor = 0xfed7aa; ambientIntensity = 0.72;
      keyColor = 0xfdba74; keyIntensity = 0.24;
    } else if (phaseIdx === 3) {
      ambientColor = 0xcbd5e1; ambientIntensity = 0.64;
      keyColor = 0x93c5fd; keyIntensity = 0.14;
    } else {
      ambientColor = 0x94a3b8; ambientIntensity = 0.58;
      keyColor = 0x93c5fd; keyIntensity = 0.12;
    }
    if (effectiveTier >= 3 && horizonGradient.active) {
      ambientColor = blendHexColorLinear(ambientColor, horizonGradient.horizonColorHex, 0.22);
      keyColor = blendHexColorLinear(keyColor, horizonGradient.horizonColorHex, 0.35);
    }
    const activeBodyPos = sunVisible ? sunPos : moonPos;
    const scaleLight = 0.5;
    keyPosition = {
      x: Number((activeBodyPos.x * scaleLight).toFixed(2)),
      y: Number(Math.max(5.0, activeBodyPos.y * scaleLight).toFixed(2)),
      z: Number((activeBodyPos.z * scaleLight).toFixed(2))
    };
  }

  if (weatherKey === 'cloudy') {
    ambientColor = blendHexColorLinear(ambientColor, 0xe2e8f0, 0.6);
    ambientIntensity = Number((ambientIntensity * 0.90).toFixed(3));
    keyIntensity = Number((keyIntensity * 0.50).toFixed(3));
  } else if (weatherKey === 'rain') {
    ambientColor = blendHexColorLinear(ambientColor, 0xcbd5e1, 0.75);
    ambientIntensity = Number((ambientIntensity * 0.80).toFixed(3));
    keyIntensity = Number((keyIntensity * 0.34).toFixed(3));
  }

  const sunColorHex = (phaseIdx === 2 || hour === 6 || hour === 18) ? 0xffb347 : 0xffe066;
  const moonColorHex = (renderMode === 'toon') ? 0xfef08a : 0xe2e8f0;
  const sunGlowScale = (effectiveTier >= 3)
    ? (horizonGradient.active ? 11.4 : 9.8)
    : 8.8;
  const sunGlowOpacity = sunVisible
    ? Number((sunOpacity * (effectiveTier >= 3 ? (horizonGradient.active ? 0.92 : 0.80) : 0.72)).toFixed(3))
    : 0;

  return {
    visualTier,
    effectiveTier,
    isRealtimeFallback,
    sensorConnected,
    nativeCompass,
    tierKey: tierInfo.key,
    tierLabel: tierInfo.label,
    tierShortLabel: tierInfo.shortLabel,
    renderMode,
    compassRingEnabled,
    clockDisplayEnabled,
    day: env.day,
    step: env.step,
    hour,
    clockText: env.clockText,
    phaseIdx,
    timeShort: env.timeShort,
    timeLabel: env.timeLabel,
    weatherKey,
    weatherLabel: env.weatherLabel,
    seasonKey,
    seasonLabel: env.seasonLabel,
    seasonalTiltDeg: southTiltDeg,
    weatherAttenuation,
    cardinalNorth: getIslandNorthVector(),
    skyHex,
    starOpacity,
    horizonGradient,
    constellations: {
      visible: constellationActive && constellationOpacity > 0,
      opacity: constellationOpacity,
      northPoleDirection: getIslandNorthVector()
    },
    sun: {
      visible: sunVisible,
      opacity: sunOpacity,
      angleRad: Number(sunAngleRad.toFixed(4)),
      elevationDeg: sunElevationDeg,
      pos: sunPos,
      colorHex: sunColorHex,
      scale: renderMode === 'toon' ? 7.6 : 1.0,
      glowScale: sunGlowScale,
      glowOpacity: sunGlowOpacity
    },
    moon: {
      visible: moonVisible,
      opacity: moonOpacity,
      angleRad: Number(moonAngleRad.toFixed(4)),
      elevationDeg: moonElevationDeg,
      pos: moonPos,
      colorHex: moonColorHex,
      scale: renderMode === 'toon' ? 6.2 : 1.0
    },
    lighting: {
      ambientColor,
      ambientIntensity,
      keyColor,
      keyIntensity,
      keyPosition,
      fillColor,
      fillIntensity
    }
  };
}

window.SKY_VISUAL_TIER_STORAGE_KEY = SKY_VISUAL_TIER_STORAGE_KEY;
window.COMPASS_RING_STORAGE_KEY = COMPASS_RING_STORAGE_KEY;
window.CLOCK_DISPLAY_STORAGE_KEY = CLOCK_DISPLAY_STORAGE_KEY;
window.normalizeSkyVisualTier = normalizeSkyVisualTier;
window.getSkyVisualTier = getSkyVisualTier;
window.setSkyVisualTier = setSkyVisualTier;
window.syncSkyVisualTierSelectUI = syncSkyVisualTierSelectUI;
window.getCompassRingEnabled = getCompassRingEnabled;
window.setCompassRingEnabled = setCompassRingEnabled;
window.syncCompassRingToggleUI = syncCompassRingToggleUI;
window.getClockDisplayEnabled = getClockDisplayEnabled;
window.setClockDisplayEnabled = setClockDisplayEnabled;
window.syncClockDisplayToggleUI = syncClockDisplayToggleUI;
window.getSkyVisualState = getSkyVisualState;
window.normalizeCompassHeadingDeg = normalizeCompassHeadingDeg;
window.shortestCompassAngleDiffDeg = shortestCompassAngleDiffDeg;
window.stepSmoothedCompassHeadingDeg = stepSmoothedCompassHeadingDeg;
window.compassAzimuthDegToCamTheta = compassAzimuthDegToCamTheta;
window.formatCompassDirectionLabel = formatCompassDirectionLabel;
window.isAndroidCompassBridgeAvailable = isAndroidCompassBridgeAvailable;
window.setNativeCompassHeading = setNativeCompassHeading;
window.getNativeCompassState = getNativeCompassState;
window.pollNativeCompassOnce = pollNativeCompassOnce;
window.stopNativeCompassPolling = stopNativeCompassPolling;
window.syncNativeCompassPollingLifecycle = syncNativeCompassPollingLifecycle;
window.resetNativeCompassState = resetNativeCompassState;
window.syncNativeCompassSettingsStatusUI = syncNativeCompassSettingsStatusUI;

function getExpressionSpec(key) {
  return DEFAULT_EXPRESSIONS.find(e => e.key === key) || DEFAULT_EXPRESSIONS[0];
}

// キャラテスト統一：極小(tiny)×やせっちょ(slim1)の1×1×1に固定
function normalizeSizeKey() { return 'tiny'; }
function normalizeBodyKey() { return 'slim1'; }

const safeStorageMem = Object.create(null);
const safeStorageQuotaHandlers = [];
let safeStorageHandlingQuota = false;
let safeStorageLastQuotaWarnAt = 0;
let pendingSaveWarningMessage = '';

function isQuotaExceededError(err) {
  if (!err || typeof err !== 'object') return false;
  const name = String(err.name || '');
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (err.code === 22 || err.code === 1014) return true;
  return false;
}

function setPendingSaveWarning(msg) {
  const text = String(msg || '').trim();
  if (!text) return;
  pendingSaveWarningMessage = text;
}

function flushPendingSaveWarningToast() {
  if (!pendingSaveWarningMessage) return false;
  const text = pendingSaveWarningMessage;
  if (typeof showToast === 'function') {
    pendingSaveWarningMessage = '';
    try { showToast(text); } catch (e) {}
    return true;
  }
  return false;
}

function notifyQuotaWarningOnce(msg) {
  const now = Date.now();
  if (now - safeStorageLastQuotaWarnAt < 10000) return false;
  safeStorageLastQuotaWarnAt = now;
  const text = String(msg || '⚠️ 保存容量がいっぱいのため、一時記憶のみで続行します');
  if (typeof showToast === 'function') {
    try { showToast(text); } catch (e) {}
  } else {
    setPendingSaveWarning(text);
  }
  return true;
}

const safeStorage = {
  getItem(k) {
    try {
      const v = localStorage.getItem(k);
      return v !== null ? v : (Object.prototype.hasOwnProperty.call(safeStorageMem, k) ? safeStorageMem[k] : null);
    } catch (e) {
      return Object.prototype.hasOwnProperty.call(safeStorageMem, k) ? safeStorageMem[k] : null;
    }
  },
  setItem(k, v, opts = null) {
    const key = String(k);
    const str = String(v);
    const skipRecovery = Boolean(opts && opts.skipRecovery);
    safeStorageMem[key] = str;
    try {
      localStorage.setItem(key, str);
      return true;
    } catch (e) {
      const isQuota = isQuotaExceededError(e);
      if (isQuota && !skipRecovery && !safeStorageHandlingQuota) {
        safeStorageHandlingQuota = true;
        try {
          for (let i = 0; i < safeStorageQuotaHandlers.length; i++) {
            const fn = safeStorageQuotaHandlers[i];
            if (typeof fn !== 'function') continue;
            try { fn(key); } catch (_he) {}
          }
          try {
            localStorage.setItem(key, str);
            return true;
          } catch (_e2) {}
        } finally {
          safeStorageHandlingQuota = false;
        }
      }
      if (isQuota && !skipRecovery) {
        notifyQuotaWarningOnce();
      }
      return false;
    }
  },
  removeItem(k) {
    const key = String(k);
    delete safeStorageMem[key];
    try { localStorage.removeItem(key); } catch (e) {}
  },
  registerQuotaRecoveryHandler(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!safeStorageQuotaHandlers.includes(fn)) {
      safeStorageQuotaHandlers.push(fn);
    }
    return function unregisterQuotaRecoveryHandler() {
      const idx = safeStorageQuotaHandlers.indexOf(fn);
      if (idx >= 0) safeStorageQuotaHandlers.splice(idx, 1);
    };
  },
  getPendingSaveWarning() {
    return pendingSaveWarningMessage;
  },
  clearPendingSaveWarning() {
    pendingSaveWarningMessage = '';
  },
  resetQuotaWarnCooldown() {
    safeStorageLastQuotaWarnAt = 0;
  }
};
window.isQuotaExceededError = isQuotaExceededError;
window.flushPendingSaveWarningToast = flushPendingSaveWarningToast;
window.safeStorage = safeStorage;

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

const MEMORY_MODE_STORAGE_KEY = 'ai_memory_mode_v1';
const MEMORY_MODE_LABELS = {
  rolling:   '回転式（標準・記憶10件のみ）',
  long_term: '長期記憶（AI白紙メモあり・最大5行）'
};
const MEMORY_MODE_SHORT_LABELS = {
  rolling:   '回転式',
  long_term: '長期記憶'
};

function normalizeAiMemoryMode(mode) {
  return String(mode || '').trim() === 'long_term' ? 'long_term' : 'rolling';
}

function getAiMemoryMode() {
  const saved = (safeStorage.getItem(MEMORY_MODE_STORAGE_KEY) || '').trim();
  return normalizeAiMemoryMode(saved);
}
window.getAiMemoryMode = getAiMemoryMode;

function getAiMemoryModeLabel(mode) {
  const m = normalizeAiMemoryMode(mode || getAiMemoryMode());
  return MEMORY_MODE_LABELS[m] || MEMORY_MODE_LABELS.rolling;
}
window.getAiMemoryModeLabel = getAiMemoryModeLabel;

function getAiMemoryModeShortLabel(mode) {
  const m = normalizeAiMemoryMode(mode || getAiMemoryMode());
  return MEMORY_MODE_SHORT_LABELS[m] || MEMORY_MODE_SHORT_LABELS.rolling;
}
window.getAiMemoryModeShortLabel = getAiMemoryModeShortLabel;

function syncMemoryModeSelectUI() {
  const sel = document.getElementById('setting-memory-mode');
  if (!sel) return;
  sel.value = getAiMemoryMode();
}
window.syncMemoryModeSelectUI = syncMemoryModeSelectUI;

window.onMemoryModeChange = function(mode) {
  const chosen = normalizeAiMemoryMode(mode);
  safeStorage.setItem(MEMORY_MODE_STORAGE_KEY, chosen);
  syncMemoryModeSelectUI();
  if (typeof isModalVisibleById === 'function' && isModalVisibleById('modal-diary') && typeof renderDiaryModal === 'function') {
    renderDiaryModal();
  }
  if (typeof showToast === 'function') {
    showToast(`🗒️ 記憶モード：${MEMORY_MODE_SHORT_LABELS[chosen]}（次ターンから反映）`);
  }
};

// ============================================================================
// Step 10-A1：操作モード（'ai' / 'human'）単一窓口＆独立保存キー
// ・島セーブ本体（WORLD_SAVE_KEY）やタイムマシンとは完全独立
// ・切替時は進行中のAI通信・1.4秒思考待ち・自動ループを必ず安全中断する
// ============================================================================
const CONTROL_MODE_STORAGE_KEY = window.CONTROL_MODE_STORAGE_KEY = 'ai_control_mode_v1';
const CONTROL_MODE_LABELS = Object.freeze({
  ai:    '🤖 AI自律モード（通信で思考）',
  human: '👤 人間操作モード（自分で操作）'
});

function normalizeControlMode(mode) {
  return String(mode || '').trim().toLowerCase() === 'human' ? 'human' : 'ai';
}
window.normalizeControlMode = normalizeControlMode;

function getControlMode() {
  try {
    const saved = safeStorage.getItem(CONTROL_MODE_STORAGE_KEY);
    return normalizeControlMode(saved);
  } catch (e) {
    return 'ai';
  }
}
window.getControlMode = getControlMode;

function isHumanControlMode() {
  return getControlMode() === 'human';
}
window.isHumanControlMode = isHumanControlMode;

function syncControlModeSelectUI() {
  const sel = (typeof document !== 'undefined' && document) ? document.getElementById('setting-control-mode') : null;
  if (sel) sel.value = getControlMode();
}
window.syncControlModeSelectUI = syncControlModeSelectUI;

function setControlMode(mode, opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const prev = getControlMode();
  const next = normalizeControlMode(mode);
  try {
    safeStorage.setItem(CONTROL_MODE_STORAGE_KEY, next);
  } catch (e) {}

  if (!o.skipInterrupt) {
    if (window.AICommCore && typeof window.AICommCore.cancelPendingTurnStages === 'function') {
      window.AICommCore.cancelPendingTurnStages('操作モード切替');
    }
    if (window.AI_SYS && window.AI_SYS.ui && typeof window.AI_SYS.ui.stopAutoPlay === 'function') {
      window.AI_SYS.ui.stopAutoPlay('操作モード切替');
    }
  }

  syncControlModeSelectUI();
  if (typeof window.syncHumanControlModeUI === 'function') {
    window.syncHumanControlModeUI(next);
  }
  if (typeof window.syncDebugManualPadPosition === 'function') {
    window.syncDebugManualPadPosition();
  }
  if (typeof window.syncRobotBagUI === 'function') {
    window.syncRobotBagUI();
  }
  if (o.toast && prev !== next && typeof showToast === 'function') {
    showToast(next === 'human' ? '👤 人間操作モードに切り替えました' : '🤖 AI自律モードに切り替えました');
  }
  return next;
}
window.setControlMode = setControlMode;

window.onControlModeChange = function(mode) {
  setControlMode(mode, { toast: true });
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
  const phys = getBodyPhysiqueState();
  return {
    unitModel: 1,
    gen: 1,
    rigType: 'box',
    pos: { x: 2, y: 0, z: 2 },
    rotY: Math.PI,
    sizeLevel: phys.sizeLevel,
    bodyType: phys.bodyType,
    posture: 'stand',
    emotion: 'normal',
    bulbEmotion: null,
    sleepTurnsLeft: 0,
    isResting: false,
    insideBuildingId: null,
    abilities: createZeroAbilityState(),
    diaryPages: [],
    memoryReport: createEmptyMemoryReport(),
    longTermMemo: []
  };
}

let ROBOT = createZeroRobotState();

function ensureRobotAbilities(robotObj) {
  const target = robotObj || (typeof ROBOT !== 'undefined' ? ROBOT : null);
  if (!target || typeof target !== 'object') return createZeroAbilityState();
  target.abilities = normalizeAbilityState(target.abilities);
  return target.abilities;
}

function getEffectiveAbility(key, robotObj) {
  if (!ABILITY_KEYS.includes(key)) return 0;
  const ab = ensureRobotAbilities(robotObj);
  const sum = (Number(ab.hidden[key]) || 0) + (Number(ab.wish[key]) || 0);
  return Math.max(ABILITY_LIMITS.EFFECTIVE_MIN, Math.min(ABILITY_LIMITS.EFFECTIVE_MAX, sum));
}

function getEffectiveAbilities(robotObj) {
  const ab = ensureRobotAbilities(robotObj);
  const out = {};
  ABILITY_KEYS.forEach(k => {
    const sum = (Number(ab.hidden[k]) || 0) + (Number(ab.wish[k]) || 0);
    out[k] = Math.max(ABILITY_LIMITS.EFFECTIVE_MIN, Math.min(ABILITY_LIMITS.EFFECTIVE_MAX, sum));
  });
  return out;
}

function getAbilityDebugSummary(robotObj) {
  const ab = ensureRobotAbilities(robotObj);
  const eff = getEffectiveAbilities(robotObj);
  return ABILITY_KEYS.map(k => {
    const h = Math.round((Number(ab.hidden[k]) || 0) * 100) / 100;
    const w = Math.round((Number(ab.wish[k]) || 0) * 100) / 100;
    const e = Math.round((Number(eff[k]) || 0) * 100) / 100;
    return `${k}:${e}(裏${h}+表${w})`;
  }).join(' / ');
}
window.ensureRobotAbilities = ensureRobotAbilities;
window.getEffectiveAbility = getEffectiveAbility;
window.getEffectiveAbilities = getEffectiveAbilities;
window.getAbilityDebugSummary = getAbilityDebugSummary;

// 表ゲージ（願い枠）操作の単一窓口関数群
function getWishTotal(robotObj) {
  const ab = ensureRobotAbilities(robotObj);
  return ABILITY_KEYS.reduce((sum, k) => sum + (Number(ab.wish[k]) || 0), 0);
}

function getWishRemaining(robotObj) {
  return Math.max(0, ABILITY_LIMITS.WISH_TOTAL_CAP - getWishTotal(robotObj));
}

function setWishAbility(key, value, robotObj) {
  if (!ABILITY_KEYS.includes(key)) return false;
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return false;
  const rawNum = Number(value);
  if (!Number.isFinite(rawNum)) return false;

  const targetRobot = robotObj || (typeof ROBOT !== 'undefined' ? ROBOT : null);
  if (!targetRobot || typeof targetRobot !== 'object') return false;

  const ab = ensureRobotAbilities(targetRobot);
  const prev = Number(ab.wish[key]) || 0;
  const otherSum = ABILITY_KEYS.reduce((sum, k) => sum + (k === key ? 0 : (Number(ab.wish[k]) || 0)), 0);
  const maxAllowed = Math.max(
    ABILITY_LIMITS.WISH_MIN,
    Math.min(ABILITY_LIMITS.WISH_MAX, ABILITY_LIMITS.WISH_TOTAL_CAP - otherSum)
  );
  const next = Math.max(ABILITY_LIMITS.WISH_MIN, Math.min(maxAllowed, Math.floor(rawNum)));
  if (next === prev) return false;

  ab.wish[key] = next;
  if (!robotObj || robotObj === ROBOT) {
    saveWorldState();
    if (typeof renderWishModal === 'function') renderWishModal();
  }
  return true;
}

function adjustWishAbility(key, delta, robotObj) {
  if (!ABILITY_KEYS.includes(key)) return false;
  if (delta === null || delta === undefined || delta === '' || typeof delta === 'boolean') return false;
  const d = Number(delta);
  if (!Number.isFinite(d) || d === 0) return false;

  const targetRobot = robotObj || (typeof ROBOT !== 'undefined' ? ROBOT : null);
  if (!targetRobot || typeof targetRobot !== 'object') return false;

  const ab = ensureRobotAbilities(targetRobot);
  const cur = Number(ab.wish[key]) || 0;
  return setWishAbility(key, cur + d, robotObj);
}

function resetWishAbilities(robotObj) {
  const targetRobot = robotObj || (typeof ROBOT !== 'undefined' ? ROBOT : null);
  if (!targetRobot || typeof targetRobot !== 'object') return false;

  const ab = ensureRobotAbilities(targetRobot);
  const hadAny = ABILITY_KEYS.some(k => (Number(ab.wish[k]) || 0) > 0);
  if (!hadAny) return false;

  ABILITY_KEYS.forEach(k => { ab.wish[k] = 0; });
  if (!robotObj || robotObj === ROBOT) {
    saveWorldState();
    if (typeof renderWishModal === 'function') renderWishModal();
    if (typeof showToast === 'function') showToast('🌟 願いをすべて0に戻しました');
  }
  return true;
}
window.getWishTotal = getWishTotal;
window.getWishRemaining = getWishRemaining;
window.setWishAbility = setWishAbility;
window.adjustWishAbility = adjustWishAbility;
window.resetWishAbilities = resetWishAbilities;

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

  const phys = getBodyPhysiqueState();
  const sSpec = phys.sizeSpec;
  const bSpec = phys.bodySpec;
  if (VW && typeof VW.getCeilingClearance === 'function') {
    const clear = VW.getCeilingClearance(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z, bSpec.reqWidth);
    if (ROBOT.posture === 'stand' && clear < sSpec.standH && clear >= sSpec.crawlH) {
      ROBOT.posture = 'crawl';
    }
  }
}

// ============================================================================
// 自然環境土台 Step A：envState 単一参照枠・世界イベント空フック
// ・getEnvState() は既存の天気/風/季節/時間から毎回計算する読み取り窓口（旧キーは不変）
// ・新規保存は islandMoisture / vegetationDensity の2値のみ（saveVersion 2 の envState）
// ・AIへのプロンプト（ネタバレゼロ）には一切載せない
// ============================================================================
const ENV_SLOT_DEFAULTS = Object.freeze({ islandMoisture: 50, vegetationDensity: 0.5 });
let WORLD_ENV_SLOTS = { islandMoisture: ENV_SLOT_DEFAULTS.islandMoisture, vegetationDensity: ENV_SLOT_DEFAULTS.vegetationDensity };

function normalizeEnvSlots(raw) {
  const o = (raw && typeof raw === 'object') ? raw : {};
  const m = Number(o.islandMoisture);
  const v = Number(o.vegetationDensity);
  return {
    islandMoisture: (o.islandMoisture !== undefined && o.islandMoisture !== null && o.islandMoisture !== '' && Number.isFinite(m))
      ? Math.max(0, Math.min(100, m)) : ENV_SLOT_DEFAULTS.islandMoisture,
    vegetationDensity: (o.vegetationDensity !== undefined && o.vegetationDensity !== null && o.vegetationDensity !== '' && Number.isFinite(v))
      ? Math.max(0, Math.min(1, v)) : ENV_SLOT_DEFAULTS.vegetationDensity
  };
}

function setEnvSlots(raw) {
  WORLD_ENV_SLOTS = normalizeEnvSlots(raw);
  return Object.assign({}, WORLD_ENV_SLOTS);
}

function getEnvState() {
  const wind = getWindState();
  let seasonKey = 'spring';
  try {
    const cal = getCalendarInfo(GAME_DAY, TIME_STEP);
    if (cal && cal.seasonKey) seasonKey = cal.seasonKey;
  } catch (e) {}
  return {
    weather: getWeatherKey(),
    windSpeed: Math.max(0, Math.min(1, ((Number(wind.tier) || 1) - 1) / 4)),
    windDir: (wind.deg === null || wind.deg === undefined) ? 0 : ((Math.round(Number(wind.deg)) % 360) + 360) % 360,
    season: seasonKey,
    timeStep: TIME_STEP,
    islandMoisture: WORLD_ENV_SLOTS.islandMoisture,
    vegetationDensity: WORLD_ENV_SLOTS.vegetationDensity
  };
}

// 世界イベント：購読者がいなくても、購読者が例外を投げても本体は止めない（空フック）
function emitWorldEvent(type, payload) {
  const t = String(type || '').trim();
  if (!t) return 0;
  const list = Array.isArray(window.__worldEventListeners) ? window.__worldEventListeners : [];
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    try { list[i](t, payload || {}); n++; } catch (e) {}
  }
  try {
    if ((t === 'weather_changed' || t === 'wind_changed')
      && window.IslandAudio && typeof window.IslandAudio.updateAmbience === 'function') {
      window.IslandAudio.updateAmbience(getEnvState());
    }
  } catch (e) {}
  return n;
}
function onWorldEvent(fn) {
  if (typeof fn !== 'function') return false;
  if (!Array.isArray(window.__worldEventListeners)) window.__worldEventListeners = [];
  window.__worldEventListeners.push(fn);
  return true;
}
window.normalizeEnvSlots = normalizeEnvSlots;
window.setEnvSlots = setEnvSlots;
window.getEnvState = getEnvState;
window.emitWorldEvent = emitWorldEvent;
window.onWorldEvent = onWorldEvent;

const WORLD_SAVE_SCHEMA_VERSION = 2;
const LEGACY_ACTION_STATE_STORAGE_KEY = 'ais_island_action_state_v7';
window.WORLD_SAVE_SCHEMA_VERSION = WORLD_SAVE_SCHEMA_VERSION;
window._PENDING_LOADED_WORLD_DATA = null;

function migrateWorldSaveData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const migrated = Object.assign({}, raw);
  const rawVer = Number(migrated.saveVersion);
  let ver = (Number.isInteger(rawVer) && rawVer >= 1) ? rawVer : 0;

  // v0 (saveVersion 未設定の旧セーブ) -> v1
  if (ver < 1) {
    migrated.saveVersion = 1;
    ver = 1;
  }
  // v1 -> v2（自然環境土台 Step A）：envState（islandMoisture / vegetationDensity）を既定補完
  if (ver < 2) {
    migrated.envState = normalizeEnvSlots(migrated.envState);
    ver = 2;
  }
  // 将来の v3 移行はここへ段階的に追加する: if (ver < 3) { ... ver = 3; }
  migrated.envState = normalizeEnvSlots(migrated.envState);

  migrated.saveVersion = Math.max(ver, WORLD_SAVE_SCHEMA_VERSION);
  return migrated;
}
window.migrateWorldSaveData = migrateWorldSaveData;

function applyLoadedWorldData(d) {
  const migrated = migrateWorldSaveData(d);
  if (!migrated) return false;
  window._PENDING_LOADED_WORLD_DATA = migrated;

  const loadedRunId = sanitizeIslandRunId(migrated.islandRunId);
  if (loadedRunId) {
    CURRENT_ISLAND_RUN_ID = loadedRunId;
  } else {
    CURRENT_ISLAND_RUN_ID = ensureIslandRunId();
    migrated.islandRunId = CURRENT_ISLAND_RUN_ID;
  }

  if (migrated.life) life = new LifeCore(migrated.life);
  if (migrated.voxelWorld && window.VoxelWorld && typeof window.VoxelWorld.importState === 'function') {
    window.VoxelWorld.importState(migrated.voxelWorld);
  }
  if (Array.isArray(migrated.logs) && migrated.logs.length) DIARY_LOGS = migrated.logs;
  GAME_DAY = Math.max(1, Number(migrated.day) || 1);
  TIME_STEP = Math.max(0, Math.min(TURNS_PER_DAY - 1, Number(migrated.time) || 0));
  setWeatherKey(migrated.weather);
  setWindState(migrated.windTier, migrated.windDir);
  setEnvSlots(migrated.envState);
  setHazardState(migrated.hazard);
  setLastWeatheringState(migrated.lastWeathering);

  if (migrated.actionState && window.ActionEngine && typeof window.ActionEngine.importState === 'function') {
    window.ActionEngine.importState(migrated.actionState);
  }

  if (migrated.robot && migrated.robot.pos) {
    ROBOT = Object.assign(createZeroRobotState(), migrated.robot);
    delete ROBOT.longTermMemory;
    ROBOT.rigType = (migrated.robot.rigType === 'stick') ? 'stick' : 'box';
    const loadedPhys = getBodyPhysiqueState({ sizeLevel: migrated.robot.sizeLevel, bodyType: migrated.robot.bodyType });
    ROBOT.sizeLevel = loadedPhys.sizeLevel;
    ROBOT.bodyType = loadedPhys.bodyType;
    ROBOT.emotion = POSE_TABLE[migrated.robot.emotion] ? migrated.robot.emotion : 'normal';
    ROBOT.bulbEmotion = null;
    ROBOT.sleepTurnsLeft = Math.max(0, Math.floor(Number(migrated.robot.sleepTurnsLeft) || 0));
    ROBOT.isResting = Boolean(migrated.robot.isResting);
    ROBOT.insideBuildingId = migrated.robot.insideBuildingId ? String(migrated.robot.insideBuildingId) : null;
    ROBOT.pos = {
      x: Math.round(Number(migrated.robot.pos.x) || 2),
      y: Math.round(Number(migrated.robot.pos.y) || 0),
      z: Math.round(Number(migrated.robot.pos.z) || 2)
    };
    delete ROBOT.traits;
    delete ROBOT.hiddenParams;
    delete ROBOT.failStreaks;
    delete ROBOT.failDebt;
    ROBOT.abilities = normalizeAbilityState(migrated.robot.abilities);
    ROBOT.memoryReport = normalizeMemoryReport(migrated.robot.memoryReport);
    ROBOT.longTermMemo = normalizeLongTermMemo(migrated.robot.longTermMemo);
    ROBOT.diaryPages = Array.isArray(migrated.robot.diaryPages) ? migrated.robot.diaryPages.slice(-MEMORY_LIMITS.RECENT) : [];
    if (!ROBOT.memoryReport.recent.length && ROBOT.diaryPages.length) {
      ROBOT.memoryReport.recent = ROBOT.diaryPages.slice(-MEMORY_LIMITS.RECENT);
    }
    syncPostureForCurrentCell();
  }

  if (migrated.lastMessage && typeof migrated.lastMessage === 'string') {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = migrated.lastMessage;
  }
  return true;
}

let lastWorldLoadResult = { ok: true, empty: true, corrupted: false, saveVersion: WORLD_SAVE_SCHEMA_VERSION };

function loadLocalWorldState() {
  try {
    const raw = safeStorage.getItem(WORLD_SAVE_KEY);
    if (!raw) {
      ensureIslandRunId();
      lastWorldLoadResult = { ok: true, empty: true, corrupted: false };
      return lastWorldLoadResult;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (_parseErr) {
      safeStorage.removeItem(WORLD_SAVE_KEY);
      window._PENDING_LOADED_WORLD_DATA = null;
      setPendingSaveWarning('⚠️ 破損したセーブデータを読み込めなかったため、初期状態で開始しました');
      ensureIslandRunId();
      lastWorldLoadResult = { ok: false, empty: false, corrupted: true };
      return lastWorldLoadResult;
    }
    const migrated = migrateWorldSaveData(parsed);
    if (!migrated) {
      safeStorage.removeItem(WORLD_SAVE_KEY);
      window._PENDING_LOADED_WORLD_DATA = null;
      setPendingSaveWarning('⚠️ 破損したセーブデータを読み込めなかったため、初期状態で開始しました');
      ensureIslandRunId();
      lastWorldLoadResult = { ok: false, empty: false, corrupted: true };
      return lastWorldLoadResult;
    }
    const hadRunId = Boolean(sanitizeIslandRunId(parsed.islandRunId));
    const hadVersion = Number.isInteger(Number(parsed.saveVersion)) && Number(parsed.saveVersion) >= WORLD_SAVE_SCHEMA_VERSION;
    applyLoadedWorldData(migrated);
    if (!hadRunId || !hadVersion) {
      migrated.islandRunId = ensureIslandRunId();
      safeStorage.setItem(WORLD_SAVE_KEY, JSON.stringify(migrated));
    }
    lastWorldLoadResult = { ok: true, empty: false, corrupted: false, saveVersion: migrated.saveVersion };
    return lastWorldLoadResult;
  } catch (e) {
    ensureIslandRunId();
    lastWorldLoadResult = { ok: false, empty: false, corrupted: false };
    return lastWorldLoadResult;
  }
}
window.loadLocalWorldState = loadLocalWorldState;
loadLocalWorldState();

function saveWorldState() {
  const msgEl = document.getElementById('message-box');
  const actionState = (window.ActionEngine && typeof window.ActionEngine.exportState === 'function')
    ? window.ActionEngine.exportState()
    : (window.ActionEngine && window.ActionEngine.state ? window.ActionEngine.state : null);
  const voxelWorld = (window.VoxelWorld && typeof window.VoxelWorld.exportState === 'function')
    ? window.VoxelWorld.exportState() : null;

  const payload = {
    saveVersion: WORLD_SAVE_SCHEMA_VERSION,
    islandRunId: ensureIslandRunId(),
    life: life.exportSave(),
    robot: ROBOT,
    voxelWorld,
    logs: DIARY_LOGS.slice(-50),
    day: GAME_DAY,
    time: TIME_STEP,
    weather: getWeatherKey(),
    windTier: getWindState().tier,
    windDir: getWindState().dir,
    envState: { islandMoisture: WORLD_ENV_SLOTS.islandMoisture, vegetationDensity: WORLD_ENV_SLOTS.vegetationDensity },
    hazard: getHazardState(),
    lastWeathering: getLastWeatheringState(),
    lastMessage: msgEl ? msgEl.innerText : '',
    actionState
  };
  const savedOk = safeStorage.setItem(WORLD_SAVE_KEY, JSON.stringify(payload));
  if (savedOk) {
    const legacyKey = (window.ActionEngine && window.ActionEngine.CONST && window.ActionEngine.CONST.STORAGE_KEY)
      ? window.ActionEngine.CONST.STORAGE_KEY
      : LEGACY_ACTION_STATE_STORAGE_KEY;
    if (legacyKey && safeStorage.getItem(legacyKey) !== null) {
      safeStorage.removeItem(legacyKey);
    }
  }
  if (window.ActionEngine && typeof window.ActionEngine.saveState === 'function') {
    window.ActionEngine.saveState();
  }
  return savedOk;
}

function syncWorldAfterMutation(opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const result = {
    rebuiltTerrain: false,
    syncedRobot: false,
    syncedBulb: false,
    markedCameraDirty: false,
    updatedUI: false,
    updatedRange: false,
    updatedAudit: false,
    syncedBag: false,
    updatedDebugPad: false,
    saved: null
  };

  if (o.rebuildTerrain) {
    const fn = (typeof rebuildTerrainAndItems === 'function')
      ? rebuildTerrainAndItems
      : (typeof window.rebuildTerrainAndItems === 'function' ? window.rebuildTerrainAndItems : null);
    if (fn) {
      fn();
      result.rebuiltTerrain = true;
    }
  }
  if (o.syncRobot) {
    const fn = (typeof syncRobot3DPosition === 'function')
      ? syncRobot3DPosition
      : (typeof window.syncRobot3DPosition === 'function' ? window.syncRobot3DPosition : null);
    if (fn) {
      if (o.immediateRobot) fn(true);
      else fn();
      result.syncedRobot = true;
    }
  }
  if (o.syncBulb) {
    const fn = (typeof applyRobotBulbColor === 'function')
      ? applyRobotBulbColor
      : (typeof window.applyRobotBulbColor === 'function' ? window.applyRobotBulbColor : null);
    if (fn) {
      fn();
      result.syncedBulb = true;
    }
  }
  if (o.markCameraDirty) {
    if (typeof window.markCameraDirty === 'function') {
      window.markCameraDirty();
      result.markedCameraDirty = true;
    } else if (typeof cameraDirty !== 'undefined') {
      cameraDirty = true;
      result.markedCameraDirty = true;
    }
  }
  if (o.updateUI !== false) {
    const fn = (typeof updateEnvironmentAndUI === 'function')
      ? updateEnvironmentAndUI
      : (typeof window.updateEnvironmentAndUI === 'function' ? window.updateEnvironmentAndUI : null);
    if (fn) {
      fn();
      result.updatedUI = true;
    }
  }
  if (o.updateRange) {
    const fn = (typeof window.updateReachableRangeVisual === 'function')
      ? window.updateReachableRangeVisual
      : (typeof updateReachableRangeVisual === 'function' ? updateReachableRangeVisual : null);
    if (fn) {
      fn(true, true);
      result.updatedRange = true;
    }
  }
  if (o.updateAudit !== false) {
    const fn = (typeof window.updateCommandAuditPanel === 'function')
      ? window.updateCommandAuditPanel
      : (typeof updateCommandAuditPanel === 'function' ? updateCommandAuditPanel : null);
    if (fn) {
      fn();
      result.updatedAudit = true;
    }
  }
  if (o.syncBag !== false) {
    const fn = (typeof window.syncRobotBagUI === 'function')
      ? window.syncRobotBagUI
      : (typeof syncRobotBagUI === 'function' ? syncRobotBagUI : null);
    if (fn) {
      fn();
      result.syncedBag = true;
    }
  }
  if (o.updateDebugPad) {
    const fn = (typeof window.updateDebugManualPadStatus === 'function')
      ? window.updateDebugManualPadStatus
      : (typeof updateDebugManualPadStatus === 'function' ? updateDebugManualPadStatus : null);
    if (fn) {
      fn();
      result.updatedDebugPad = true;
    }
  }
  if (o.save !== false && typeof saveWorldState === 'function') {
    result.saved = saveWorldState();
  }
  return result;
}
window.syncWorldAfterMutation = syncWorldAfterMutation;

function resetGameDirectly(opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const skipReload = Boolean(o.skipReload);

  if (window.AICommCore && typeof window.AICommCore.cancelPendingTurnStages === 'function') {
    window.AICommCore.cancelPendingTurnStages('初期化リセット');
  } else if (window.AI_SYS && window.AI_SYS.api && typeof window.AI_SYS.api.abortActiveRequest === 'function') {
    window.AI_SYS.api.abortActiveRequest('初期化リセット');
  }
  if (window.AI_SYS && window.AI_SYS.ui && typeof window.AI_SYS.ui.stopAutoPlay === 'function') {
    window.AI_SYS.ui.stopAutoPlay();
  }
  if (typeof window.stopHumanAutoSleep === 'function') {
    window.stopHumanAutoSleep('初期化リセット');
  }
  if (typeof cancelBagAcquireModalAnimation === 'function') cancelBagAcquireModalAnimation(true);
  if (typeof closeDetailModal === 'function') closeDetailModal();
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
  pendingSaveWarningMessage = '';
  lastWorldLoadResult = { ok: true, empty: true, corrupted: false };
  clearHazardState({ resetAll: true });
  clearLastWeatheringState();
  window._PENDING_LOADED_WORLD_DATA = null;
  CURRENT_ISLAND_RUN_ID = generateIslandRunId();
  if (window.AICommCore && typeof window.AICommCore.clearTimeMachine === 'function') {
    window.AICommCore.clearTimeMachine();
  }

  if (!skipReload) {
    location.reload();
    return { ok: true, reloaded: true };
  }

  // Step 10-B1: タイトル画面からの新規開始時は再読み込みせず1日目の初期状態へ安全に再構築する
  if (window.VoxelWorld && typeof window.VoxelWorld.initWorld === 'function') {
    window.VoxelWorld.initWorld();
  }
  if (typeof life !== 'undefined' && life) {
    life.health = 100;
    life.thirst = 100;
    life.hunger = 100;
    life.energy = 100;
    life.fulfillment = 60;
    life.expConfirmed = 0;
    life.expToday = 0;
    life.isZone = false;
  }
  GAME_DAY = 1;
  TIME_STEP = 0;
  DIARY_LOGS.length = 0;
  setWeatherKey('sunny');
  setWindState(1, null);
  if (typeof ROBOT !== 'undefined' && ROBOT) {
    ROBOT.pos = { x: 2, y: 0, z: 2 };
    ROBOT.rotY = 0;
    ROBOT.posture = 'stand';
    ROBOT.emotion = 'normal';
    ROBOT.sleepTurnsLeft = 0;
    ROBOT.isResting = false;
    ROBOT.insideBuildingId = null;
    ROBOT.carriedChest = null;
    ROBOT.diaryPages = [];
    ROBOT.memoryReport = { recent: [], important: [], outcomes: [] };
    ROBOT.longTermMemo = [];
    ROBOT.abilities = createZeroAbilityState();
  }
  if (window.ActionEngine && typeof window.ActionEngine.resetState === 'function') {
    window.ActionEngine.resetState();
  }
  if (window.AICommCore && typeof window.AICommCore.resetPhysicalHistory === 'function') {
    window.AICommCore.resetPhysicalHistory();
  }
  const msgEl = document.getElementById('message-box');
  if (msgEl) {
    msgEl.innerText = '⚙️設定の通信トグルをONにするとGroqと通信して自由に動き始めるよ！';
  }
  syncWorldAfterMutation({
    rebuildTerrain: true,
    syncRobot: true,
    immediateRobot: true,
    syncBulb: true,
    markCameraDirty: true,
    updateUI: true,
    updateRange: true,
    updateAudit: true,
    syncBag: true,
    updateDebugPad: true,
    save: false
  });
  return { ok: true, reloaded: false };
}
window.resetGameDirectly = resetGameDirectly;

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
  if (id === 'modal-dex') {
    const diaryEl = document.getElementById('modal-diary');
    const isDiaryOpen = Boolean(diaryEl && (diaryEl.classList.contains('active') || diaryEl.style.display === 'flex'));
    return Boolean(isDiaryOpen && currentDiaryMainTab === 'dex');
  }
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

function resolveEquipSlotIcon(slotKey) {
  const k = (typeof slotKey === 'string') ? slotKey.trim().toLowerCase() : '';
  const slots = (window.ActionEngine && window.ActionEngine.EQUIPMENT_SLOTS) ? window.ActionEngine.EQUIPMENT_SLOTS : null;
  if (slots && slots[k] && slots[k].icon) return slots[k].icon;
  if (k === 'mobility') return '👟';
  if (k === 'wear') return '🧥';
  if (k === 'tool') return '🛠️';
  return '';
}

function resolveBagSlotDisplayInfo(entry) {
  if (!entry || !entry.id) return null;
  if (entry.isCrafted) {
    const craftKind = (entry.craftKind === 'food') ? 'food' : 'tool';
    const shape = (entry.design && entry.design.shape) ? String(entry.design.shape) : (craftKind === 'food' ? 'food' : 'tool');
    const rawColor = (entry.design && entry.design.color) ? String(entry.design.color) : '';
    const accentColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '#8b5a2b';
    const eqSlot = (typeof entry.equipSlot === 'string') ? entry.equipSlot.trim().toLowerCase() : '';
    const eqIcon = eqSlot ? resolveEquipSlotIcon(eqSlot) : '';
    const icon = craftKind === 'food'
      ? '🍱'
      : (eqIcon || CRAFT_SHAPE_ICON_MAP[shape] || '🛠️');
    return {
      icon,
      label: String(entry.name || (craftKind === 'food' ? '手作り料理' : '手作り道具')),
      accentColor
    };
  }
  const rawEq = (typeof entry.equipSlot === 'string') ? entry.equipSlot.trim().toLowerCase() : '';
  const eqIcon = rawEq ? resolveEquipSlotIcon(rawEq) : '';
  if (eqIcon) {
    return {
      icon: eqIcon,
      label: String(entry.name || entry.id)
    };
  }
  return BAG_ICON_MAP[entry.id] || { icon: '📦', label: entry.id };
}

function cloneBagSlotForUI(entry) {
  if (!entry || !entry.id) return null;
  const cnt = Math.floor(Number(entry.count) || 0);
  if (cnt <= 0) return null;
  const rawEqSlot = (typeof entry.equipSlot === 'string') ? entry.equipSlot.trim().toLowerCase() : '';
  const hasEqSlot = (rawEqSlot === 'mobility' || rawEqSlot === 'wear' || rawEqSlot === 'tool');
  const out = { id: String(entry.id), count: (entry.isCrafted || hasEqSlot) ? 1 : cnt };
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
  } else if (hasEqSlot && entry.name) {
    out.name = String(entry.name);
  }
  if (hasEqSlot && (!entry.isCrafted || out.craftKind !== 'food')) {
    out.equipSlot = rawEqSlot;
    if (entry.moveTier !== undefined && entry.moveTier !== null && entry.moveTier !== '') {
      const mt = Number(entry.moveTier);
      if (Number.isInteger(mt) && mt >= 1 && mt <= 5) {
        out.moveTier = mt;
      }
    }
    if (entry.wearTier !== undefined && entry.wearTier !== null && entry.wearTier !== '') {
      const wt = Number(entry.wearTier);
      if (Number.isInteger(wt) && wt >= 1 && wt <= 5) {
        out.wearTier = wt;
      }
    }
    if (Array.isArray(entry.wearProtections)) {
      out.wearProtections = entry.wearProtections.filter(p => typeof p === 'string' && p.trim()).map(p => p.trim().toLowerCase());
    }
    if (Number.isFinite(Number(entry.wearUseCount))) {
      out.wearUseCount = Math.max(0, Math.floor(Number(entry.wearUseCount)));
    }
  }
  if ((entry.isCrafted && out.craftKind !== 'food') || hasEqSlot) {
    const rawDur = entry.durability;
    out.durability = (rawDur !== undefined && rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)))
      ? Math.max(1, Math.min(5, Math.floor(Number(rawDur))))
      : 5;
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

let selectedHumanBagSlotIdx = -1;

function canHumanEatBagItem(entry) {
  if (!entry || !entry.id) return false;
  if (entry.craftKind === 'food') return true;
  if (window.ActionEngine && typeof window.ActionEngine.isFullGaugeFoodItem === 'function') {
    if (window.ActionEngine.isFullGaugeFoodItem(entry)) return true;
  }
  return ['apple', 'coconut', 'fish', 'onigiri'].includes(entry.id);
}

function canHumanThrowBagItem(entry) {
  if (!entry || !entry.id) return false;
  if (entry.id === 'fishing_rod') return false;
  if (entry.crafted || entry.craftKind === 'tool' || entry.craftKind === 'food' || entry.equipSlot) return false;
  return true;
}

function canHumanDeconstructBagItem(entry) {
  if (!entry || !entry.id) return false;
  return Boolean(entry.crafted || entry.craftKind === 'tool' || entry.equipSlot);
}

function triggerHumanBagDecision(decision) {
  const core = window.AICommCore;
  if (!core || typeof core.executeTurnDecision !== 'function') return;
  if (typeof closeModal === 'function') closeModal('modal-bag');
  const resolvedDir = (typeof window.resolveHumanAutoDir === 'function' && (!decision.dir || decision.dir === 'auto'))
    ? window.resolveHumanAutoDir(decision.action, decision.target)
    : (decision.dir || 'なし');
  core.executeTurnDecision(Object.assign({}, decision, { dir: resolvedDir }), {
    source: 'human',
    skipThoughtPause: true
  });
}

function renderHumanBagActionSheet(slots, animActive) {
  const box = (typeof document !== 'undefined' && document) ? document.getElementById('bag-human-actions') : null;
  if (!box) return;
  const humanOn = (typeof isHumanControlMode === 'function') ? isHumanControlMode() : false;
  if (animActive) {
    selectedHumanBagSlotIdx = -1;
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }

  const AE = window.ActionEngine;
  const eqState = (AE && typeof AE.getEquipmentState === 'function') ? AE.getEquipmentState() : null;
  const equippedEntries = [];
  if (eqState && typeof eqState === 'object') {
    ['mobility', 'wear', 'tool'].forEach(slotKey => {
      const eq = eqState[slotKey];
      if (eq && eq.id) {
        const info = resolveBagSlotDisplayInfo(eq);
        equippedEntries.push({ slotKey, item: eq, label: info.label, icon: info.icon });
      }
    });
  }

  // AI観察モード時：装着中装備（あれば）＋持ち物タップで 🔍 詳細表示できる案内のみ表示
  if (!humanOn) {
    selectedHumanBagSlotIdx = -1;
    if (!equippedEntries.length && (!Array.isArray(slots) || !slots.length)) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    box.style.display = 'flex';
    box.innerHTML = '';
    if (equippedEntries.length > 0) {
      const eqRow = document.createElement('div');
      eqRow.className = 'bag-human-eq-row';
      equippedEntries.forEach(eq => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bag-human-act-btn eq';
        btn.textContent = `🔍 ${eq.icon} ${eq.label}（装備中）`;
        btn.onclick = (e) => {
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
          if (typeof openDetailModal === 'function') openDetailModal('item', eq.item);
        };
        eqRow.appendChild(btn);
      });
      box.appendChild(eqRow);
    }
    if (Array.isArray(slots) && slots.length > 0) {
      const hint = document.createElement('div');
      hint.className = 'bag-human-hint';
      hint.textContent = '🔍 持ち物をタップすると詳しい性能を見られます';
      box.appendChild(hint);
    }
    return;
  }

  if (selectedHumanBagSlotIdx >= slots.length) selectedHumanBagSlotIdx = -1;
  const entry = (selectedHumanBagSlotIdx >= 0 && slots[selectedHumanBagSlotIdx]) ? slots[selectedHumanBagSlotIdx] : null;
  const isSleeping = Boolean(AE && AE.state && AE.state.sleepTurnsLeft > 0);
  const isBusy = Boolean(window.AICommCore && typeof window.AICommCore.isTurnBusy === 'function' && window.AICommCore.isTurnBusy());
  const locked = isSleeping || isBusy;

  box.style.display = 'flex';
  box.innerHTML = '';

  if (equippedEntries.length > 0) {
    const eqRow = document.createElement('div');
    eqRow.className = 'bag-human-eq-row';
    equippedEntries.forEach(eq => {
      const wrap = document.createElement('span');
      wrap.className = 'bag-human-eq-chip';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bag-human-act-btn eq';
      btn.disabled = locked;
      btn.textContent = `${eq.icon} ${eq.label}を外す`;
      btn.onclick = () => triggerHumanBagDecision({ action: 'interact', dir: 'なし', n: 1, target: eq.label });
      wrap.appendChild(btn);

      const detBtn = document.createElement('button');
      detBtn.type = 'button';
      detBtn.className = 'bag-detail-mini-btn';
      detBtn.title = `${eq.label}のくわしい情報`;
      detBtn.setAttribute('aria-label', `${eq.label}のくわしい情報`);
      detBtn.textContent = '🔍';
      detBtn.onclick = (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof openDetailModal === 'function') openDetailModal('item', eq.item);
      };
      wrap.appendChild(detBtn);

      eqRow.appendChild(wrap);
    });
    box.appendChild(eqRow);
  }

  if (!entry) {
    const hint = document.createElement('div');
    hint.className = 'bag-human-hint';
    hint.textContent = isSleeping
      ? '💤 睡眠中は持ち物を使えません（起きたら使えます）'
      : '👆 持ち物をタップすると、使う・置く・装備・くわしく見るボタンが出ます';
    box.appendChild(hint);
    return;
  }

  const info = resolveBagSlotDisplayInfo(entry);
  const title = document.createElement('div');
  title.className = 'bag-human-selected-title';
  title.textContent = `${info.icon} ${info.label}（×${entry.count}）`;
  box.appendChild(title);

  const btnRow = document.createElement('div');
  btnRow.className = 'bag-human-btn-row';
  const addBtn = (text, cls, decision) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `bag-human-act-btn ${cls}`;
    b.disabled = locked;
    b.textContent = text;
    b.onclick = () => triggerHumanBagDecision(decision);
    btnRow.appendChild(b);
  };

  if (canHumanEatBagItem(entry)) {
    addBtn('🍎 食べる', 'primary', { action: 'eat', dir: 'なし', n: 1, target: info.label });
  }
  if (entry.id === 'water_bottle') {
    addBtn('💧 飲む', 'primary', { action: 'drink', dir: 'なし', n: 1, target: info.label });
  }
  if (entry.equipSlot === 'mobility' || entry.equipSlot === 'wear') {
    const eqIcon = entry.equipSlot === 'wear' ? '🧥' : '👟';
    addBtn(`${eqIcon} 身につける`, 'eq', { action: 'interact', dir: 'なし', n: 1, target: info.label });
  }
  addBtn('📦 置く', 'sub', { action: 'place', dir: 'auto', n: 1, target: info.label });
  if (canHumanThrowBagItem(entry)) {
    addBtn('🎯 投げる', 'sub', { action: 'throw', dir: 'auto', n: 1, target: info.label });
  }
  if (canHumanDeconstructBagItem(entry)) {
    addBtn('🔧 分解', 'danger', { action: 'interact', dir: 'なし', n: 1, target: `${info.label}を分解` });
  }

  const detailBtn = document.createElement('button');
  detailBtn.type = 'button';
  detailBtn.className = 'bag-human-act-btn sub';
  detailBtn.textContent = '🔍 くわしく';
  detailBtn.onclick = (e) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    if (typeof openDetailModal === 'function') openDetailModal('item', entry);
  };
  btnRow.appendChild(detailBtn);

  box.appendChild(btnRow);
}

function renderBagGridInto(gridEl, audit = null, animOpt = null) {
  if (!gridEl) return;
  const slots = (animOpt && Array.isArray(animOpt.slotsOverride))
    ? animOpt.slotsOverride
    : getNormalizedBagSlots();
  const deltaMap = (animOpt && animOpt.deltaMap && typeof animOpt.deltaMap === 'object')
    ? animOpt.deltaMap
    : null;
  const interactiveHuman = Boolean(animOpt && animOpt.interactiveHuman);
  const detailOnTap = Boolean(animOpt && animOpt.detailOnTap);
  const cap = getBagSlotCapacity();
  const totalSlots = Math.max(10, Math.min(25, Math.max(cap, slots.length)));
  const badgedDeltaIds = Object.create(null);

  gridEl.innerHTML = '';
  for (let i = 0; i < totalSlots; i++) {
    const slotEl = document.createElement('div');
    const entry = slots[i];
    const info = entry ? resolveBagSlotDisplayInfo(entry) : null;
    const gainDelta = (entry && deltaMap && Number(deltaMap[entry.id]) > 0) ? Math.floor(Number(deltaMap[entry.id])) : 0;
    const isSel = Boolean(interactiveHuman && entry && i === selectedHumanBagSlotIdx);
    slotEl.className = 'bag-slot' + (entry ? ' filled' : '') + (gainDelta > 0 ? ' flash-active' : '') + (isSel ? ' human-selected' : '');
    if (i >= cap && !entry) slotEl.style.opacity = '0.38';
    if (entry && info) {
      slotEl.innerHTML = `<span>${info.icon}</span><span class="slot-qty">${entry.count}</span>`;
      slotEl.title = `${info.label} ×${entry.count}`;
      if (info.accentColor) {
        slotEl.style.borderColor = info.accentColor;
        slotEl.style.boxShadow = `inset 0 -3px 0 ${info.accentColor}`;
      }
      if (interactiveHuman) {
        slotEl.style.cursor = 'pointer';
        slotEl.onclick = () => {
          selectedHumanBagSlotIdx = (selectedHumanBagSlotIdx === i) ? -1 : i;
          renderRobotBagModal();
        };
      } else if (detailOnTap) {
        slotEl.style.cursor = 'pointer';
        slotEl.onclick = (e) => {
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
          if (typeof openDetailModal === 'function') openDetailModal('item', entry);
        };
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
  const interactiveHuman = Boolean(!animActive && typeof isHumanControlMode === 'function' && isHumanControlMode());
  renderBagGridInto(
    document.getElementById('bag-modal-grid'),
    animActive ? null : audit,
    animActive
      ? { slotsOverride: slots, deltaMap: bagAcquireAnimState.deltaMap }
      : { interactiveHuman, detailOnTap: !interactiveHuman }
  );
  renderHumanBagActionSheet(slots, animActive);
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
// 📖 日記帳（3タブ：レポート / 今の状態 / 図鑑）＆基本表現モーダル
// ============================================================================
function switchDiaryMainTab(tabKey) {
  currentDiaryMainTab = (tabKey === 'status' || tabKey === 'dex') ? tabKey : 'report';
  ['report', 'status', 'dex'].forEach(k => {
    const btn = document.getElementById(`tab-diary-${k}`);
    const panel = document.getElementById(`diary-tab-panel-${k}`);
    if (btn) btn.classList.toggle('active', k === currentDiaryMainTab);
    if (panel) panel.style.display = (k === currentDiaryMainTab) ? 'flex' : 'none';
  });
  const body = document.getElementById('diary-scroll-body');
  if (body) body.scrollTop = 0;
  renderDiaryModal();
  return currentDiaryMainTab;
}
window.switchDiaryMainTab = switchDiaryMainTab;
window.getCurrentDiaryMainTab = () => currentDiaryMainTab;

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
  if (id === 'modal-dex') {
    currentDiaryMainTab = 'dex';
    return openModal('modal-diary');
  }
  if (typeof activePointers !== 'undefined') activePointers.clear();
  if (typeof isDragging !== 'undefined') isDragging = false;
  if (id === 'modal-diary') switchDiaryMainTab(currentDiaryMainTab || 'report');
  if (id === 'modal-wish') renderWishModal();
  if (id === 'modal-bag') renderRobotBagModal();
  if (id === 'modal-exchange') renderExchangeModal();
  if (id === 'modal-storage') renderStorageModal();
  if (id === 'modal-chest') renderChestModal(currentChestModalId);
  if (id === 'modal-settings') {
    if (typeof window.switchSettingsTab === 'function') window.switchSettingsTab('chara');
    syncGroqModelSelectUI();
    syncMemoryModeSelectUI();
    syncSkyVisualTierSelectUI();
    syncCompassRingToggleUI();
    syncClockDisplayToggleUI();
    syncHazardEnabledToggleUI();
    syncHostileEntitiesToggleUI();
    syncZoneFeatureToggleUI();
    if (window.IslandAudio && typeof window.IslandAudio.syncUI === 'function') {
      window.IslandAudio.syncUI();
    }
    syncRangeOverlayToggleUI();
    syncTransferAuditToggleUI();
    const phys = getBodyPhysiqueState();
    const sizeSel = document.getElementById('setting-size-level');
    if (sizeSel) { sizeSel.value = phys.sizeLevel; sizeSel.disabled = phys.locked; }
    const bodySel = document.getElementById('setting-body-type');
    if (bodySel) { bodySel.value = phys.bodyType; bodySel.disabled = phys.locked; }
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
    const wishBody = document.getElementById('wish-scroll-body');
    if (id === 'modal-wish' && wishBody) wishBody.scrollTop = 0;
  }
}

function closeModal(id) {
  if (id === 'modal-dex') {
    return closeModal('modal-diary');
  }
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
  ROBOT.longTermMemo = normalizeLongTermMemo(ROBOT.longTermMemo);

  // タブ1：レポート（記憶10件＋長期メモ＋行動日記）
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

  const memoListEl = document.getElementById('diary-longterm-memo');
  const memoCntEl = document.getElementById('cnt-longterm-memo');
  const memMode = getAiMemoryMode();
  const memoLines = ROBOT.longTermMemo;
  if (memoCntEl) {
    const stateLabel = memMode === 'long_term' ? '稼働中・長期記憶' : '停止中・回転式';
    memoCntEl.textContent = `${memoLines.length} / ${LONG_TERM_MEMO_LIMITS.MAX_LINES}行（${stateLabel}）`;
  }
  if (memoListEl) {
    memoListEl.innerHTML = '';
    if (!memoLines.length) {
      const empty = document.createElement('div');
      empty.style.color = '#64748b';
      empty.textContent = '（まだ記入はありません）';
      memoListEl.appendChild(empty);
    } else {
      memoLines.forEach((line, idx) => {
        const row = document.createElement('div');
        row.textContent = `${idx + 1}. ${line}`;
        memoListEl.appendChild(row);
      });
    }
  }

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
      const wNow = getWeatherInfo();
      calBar.textContent = `${cal.seasonIcon} ${cal.fullDateLabel} ${tpNow.short}（通算${cal.day}日目・${TIME_STEP + 1}/${TURNS_PER_DAY}T）｜${wNow.icon} ${wNow.label}｜🎂 年齢：${cal.age}歳 / ${cal.lifespanMax}歳`;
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
  renderBagGridInto(document.getElementById('bag-grid'), getActiveTransferAudit(), { detailOnTap: true });
  if (currentDiaryMainTab === 'dex' && typeof renderInventionDexModal === 'function') {
    renderInventionDexModal();
  }
}

function saveSettings() {
  const modelSel = document.getElementById('setting-groq-model');
  const modelMap = getGroqModelLabelMap();
  if (modelSel && modelMap[modelSel.value]) {
    safeStorage.setItem(GROQ_MANUAL_MODEL_STORAGE_KEY, modelSel.value);
    syncGroqModelSelectUI();
  }
  const memModeSel = document.getElementById('setting-memory-mode');
  if (memModeSel) {
    safeStorage.setItem(MEMORY_MODE_STORAGE_KEY, normalizeAiMemoryMode(memModeSel.value));
    syncMemoryModeSelectUI();
  }
  const skyTierSel = document.getElementById('setting-sky-visual-tier');
  if (skyTierSel) {
    safeStorage.setItem(SKY_VISUAL_TIER_STORAGE_KEY, String(normalizeSkyVisualTier(skyTierSel.value)));
    syncSkyVisualTierSelectUI();
    syncNativeCompassPollingLifecycle();
  }
  const compassChk = document.getElementById('setting-compass-ring-toggle');
  if (compassChk) {
    safeStorage.setItem(COMPASS_RING_STORAGE_KEY, compassChk.checked ? '1' : '0');
    syncCompassRingToggleUI();
  }
  const clockChk = document.getElementById('setting-clock-display-toggle');
  if (clockChk) {
    safeStorage.setItem(CLOCK_DISPLAY_STORAGE_KEY, clockChk.checked ? '1' : '0');
    syncClockDisplayToggleUI();
  }
  const hazardChk = document.getElementById('setting-hazard-enabled-toggle');
  if (hazardChk) {
    setHazardEnabled(hazardChk.checked);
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
  const phys = getBodyPhysiqueState();
  ROBOT.sizeLevel = phys.sizeLevel;
  ROBOT.bodyType = phys.bodyType;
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

// ============================================================================
// 📘 Step C-2：AI図面・発明図鑑（独立保存・他セーブ持ち越し・観賞専用）
// ※AIプロンプト・物理判定・島ローカルセーブとは完全分離（ネタバレゼロ）
// ============================================================================
const DEX_ALLOWED_CATEGORIES = new Set(['build', 'tool', 'food']);
const DEX_ALLOWED_STRUCT_TYPES = new Set(['bed', 'shelter', 'hut', 'step', 'marker']);
const DEX_ALLOWED_TOOL_SHAPES = new Set(['pole', 'rod', 'hammer', 'shovel', 'blade', 'scoop', 'tool', 'food']);
const DEX_STRUCT_TYPE_LABELS = {
  bed: '寝床',
  shelter: '囲い',
  hut: '小屋',
  step: '足場',
  marker: '目印'
};
const DEX_TOOL_TAG_LABELS = {
  reach: '高所採取',
  fish: '海釣り',
  cut: '切断',
  smash: '粉砕',
  dig: '掘削',
  scoop: 'すくう'
};
const DEX_DEFAULT_COLOR = '#8b5a2b';

let currentInventionDexTab = 'all';

function sanitizeDexColor(rawColor, fallback = DEX_DEFAULT_COLOR) {
  const s = String(rawColor || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

function sanitizeDexText(raw, maxLen = 16, fallback = '') {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeDexStringArray(rawList, maxItems = 12, maxLen = 32) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let i = 0; i < rawList.length && out.length < maxItems; i++) {
    const s = String(rawList[i] ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
    if (s) out.push(s);
  }
  return out;
}

function sanitizeInventionDexEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawCat = String(raw.category || '').trim().toLowerCase();
  if (!DEX_ALLOWED_CATEGORIES.has(rawCat)) return null;

  const key = String(raw.key || '').trim().replace(/[^a-zA-Z0-9_:-]/g, '').slice(0, 96);
  if (!key) return null;

  const runId = sanitizeIslandRunId(raw.runId) || 'run_legacy';
  const sourceId = String(raw.sourceId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const code = (rawCat === 'build')
    ? String(raw.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
    : '';

  const defaultName = rawCat === 'build'
    ? '建築図面'
    : (rawCat === 'food' ? '手作り料理' : '手作り道具');
  const name = sanitizeDexText(raw.name, 16, defaultName);
  const intent = sanitizeDexText(raw.intent, 24, '');
  const color = sanitizeDexColor(raw.color, DEX_DEFAULT_COLOR);

  const rawStructType = String(raw.structureType || 'marker').trim().toLowerCase();
  const structureType = DEX_ALLOWED_STRUCT_TYPES.has(rawStructType) ? rawStructType : 'marker';
  const rawPlannedType = String(raw.plannedType || structureType).trim().toLowerCase();
  const plannedType = DEX_ALLOWED_STRUCT_TYPES.has(rawPlannedType) ? rawPlannedType : structureType;
  const buildState = (rawCat === 'build' && String(raw.buildState || '').trim().toLowerCase() === 'building')
    ? 'building'
    : 'built';

  const rawShape = String(raw.shape || (rawCat === 'food' ? 'food' : 'tool')).trim().toLowerCase();
  const shape = DEX_ALLOWED_TOOL_SHAPES.has(rawShape)
    ? rawShape
    : (rawCat === 'food' ? 'food' : 'tool');

  const rawDurTier = Math.floor(Number(raw.durabilityTier) || 1);
  const durabilityTier = (rawCat === 'build')
    ? (buildState === 'building' ? 0 : Math.max(1, Math.min(5, rawDurTier)))
    : 0;

  const rawSleepTier = Math.floor(Number(raw.sleepTier) || 0);
  const sleepTier = (rawCat === 'build' && buildState === 'built' && rawSleepTier >= 2 && rawSleepTier <= 4)
    ? rawSleepTier
    : 0;

  const climbable = (rawCat === 'build' && buildState === 'built') ? Boolean(raw.climbable) : false;

  const rawRecTier = Math.floor(Number(raw.recoveryTier) || 0);
  const recoveryTier = (rawCat === 'food')
    ? Math.max(1, Math.min(5, rawRecTier || 1))
    : 0;

  const toolTags = (rawCat === 'tool') ? sanitizeDexStringArray(raw.toolTags, 6, 20) : [];
  const materials = sanitizeDexStringArray(raw.materials, 12, 32);

  // Step 10-C1：移動装備・防具/衣服メタ（任意・旧v1エントリ後方互換）
  const rawEquipSlot = (rawCat === 'tool' && typeof raw.equipSlot === 'string')
    ? raw.equipSlot.trim().toLowerCase()
    : '';
  const equipSlot = (rawEquipSlot === 'mobility' || rawEquipSlot === 'wear') ? rawEquipSlot : '';
  const rawMoveTier = Math.floor(Number(raw.moveTier) || 0);
  const moveTier = (equipSlot === 'mobility' && rawMoveTier >= 2 && rawMoveTier <= 5) ? rawMoveTier : 0;
  const rawWearTier = Math.floor(Number(raw.wearTier) || 0);
  const wearTier = (equipSlot === 'wear' && rawWearTier >= 1 && rawWearTier <= 5) ? rawWearTier : 0;
  const allowedWearProt = new Set(['rain', 'cold', 'heat', 'wind']);
  const wearProtections = (equipSlot === 'wear' && Array.isArray(raw.wearProtections))
    ? Array.from(new Set(raw.wearProtections.map(p => String(p || '').trim().toLowerCase()).filter(p => allowedWearProt.has(p))))
    : [];

  const createdDay = Math.max(1, Math.floor(Number(raw.createdDay) || 1));
  const updatedDay = Math.max(createdDay, Math.floor(Number(raw.updatedDay) || createdDay));
  const nowFallback = Date.now();
  const createdAt = (Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0)
    ? Math.floor(Number(raw.createdAt))
    : nowFallback;
  const updatedAt = (Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) >= createdAt)
    ? Math.floor(Number(raw.updatedAt))
    : createdAt;

  const normalized = {
    key,
    runId,
    category: rawCat,
    sourceId,
    code,
    name,
    intent,
    color,
    shape,
    structureType,
    plannedType,
    buildState,
    durabilityTier,
    sleepTier,
    climbable,
    recoveryTier,
    toolTags,
    materials,
    createdDay,
    updatedDay,
    createdAt,
    updatedAt
  };
  if (equipSlot) {
    normalized.equipSlot = equipSlot;
    if (equipSlot === 'mobility' && moveTier > 0) normalized.moveTier = moveTier;
    if (equipSlot === 'wear') {
      if (wearTier > 0) normalized.wearTier = wearTier;
      if (wearProtections.length) normalized.wearProtections = wearProtections;
    }
  }
  return normalized;
}

function loadInventionDexEntries() {
  try {
    const raw = safeStorage.getItem(INVENTION_DEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const rawItems = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray(parsed.items) ? parsed.items : []);
    const seen = new Set();
    const cleaned = [];
    for (let i = 0; i < rawItems.length; i++) {
      const item = sanitizeInventionDexEntry(rawItems[i]);
      if (!item || seen.has(item.key)) continue;
      seen.add(item.key);
      cleaned.push(item);
    }
    cleaned.sort((a, b) => (b.updatedAt - a.updatedAt) || (b.createdAt - a.createdAt));
    return cleaned.slice(0, INVENTION_DEX_MAX_ITEMS);
  } catch (e) {
    return [];
  }
}

function loadDiscoveredEntityKindsFromDex() {
  try {
    const raw = safeStorage.getItem(INVENTION_DEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list = (parsed && typeof parsed === 'object' && Array.isArray(parsed.discoveredEntities))
      ? parsed.discoveredEntities
      : [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const k = String(list[i] || '').trim().slice(0, 32);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(k);
    }
    return out;
  } catch (e) {
    return [];
  }
}

function isEntityKindDiscoveredInDex(entityKind) {
  const k = String(entityKind || '').trim();
  if (!k) return false;
  return loadDiscoveredEntityKindsFromDex().includes(k);
}
window.isEntityKindDiscoveredInDex = isEntityKindDiscoveredInDex;

function recordEntityDiscoveredToDex(entityKind) {
  const k = String(entityKind || '').trim().slice(0, 32);
  if (!k) return false;
  const curKinds = loadDiscoveredEntityKindsFromDex();
  if (curKinds.includes(k)) return false;
  curKinds.push(k);
  const items = loadInventionDexEntries();
  try {
    safeStorage.setItem(INVENTION_DEX_STORAGE_KEY, JSON.stringify({
      version: 1,
      items,
      discoveredEntities: curKinds
    }));
  } catch (e) {}
  return true;
}
window.recordEntityDiscoveredToDex = recordEntityDiscoveredToDex;

function saveInventionDexEntries(list) {
  const safeList = (Array.isArray(list) ? list : [])
    .map(sanitizeInventionDexEntry)
    .filter(Boolean);
  safeList.sort((a, b) => (b.updatedAt - a.updatedAt) || (b.createdAt - a.createdAt));
  const trimmed = safeList.slice(0, INVENTION_DEX_MAX_ITEMS);
  const discoveredEntities = loadDiscoveredEntityKindsFromDex();
  try {
    const payload = {
      version: 1,
      items: trimmed
    };
    if (discoveredEntities.length > 0) {
      payload.discoveredEntities = discoveredEntities;
    }
    safeStorage.setItem(INVENTION_DEX_STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {}
  return trimmed;
}

function recordInventionToDex(input = {}) {
  if (!input || typeof input !== 'object') return null;
  const act = String(input.action || '').trim().toLowerCase();
  const res = input.actionRes;
  if (!res || !res.ok) return null;

  const runId = ensureIslandRunId();
  const dayNow = Math.max(1, Math.floor(Number(input.day) || (typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1)));
  let candidate = null;

  if (act === 'craft') {
    const rec = (res.craftedRecord && typeof res.craftedRecord === 'object') ? res.craftedRecord : null;
    const sourceId = String((rec && rec.id) || res.craftedItemId || '').trim();
    if (!sourceId) return null;
    const isFood = (rec && rec.craftKind === 'food') || res.craftedKind === 'food';
    const equipSlot = (!isFood && ((rec && rec.equipSlot) || res.craftedEquipSlot))
      ? String((rec && rec.equipSlot) || res.craftedEquipSlot).trim().toLowerCase()
      : '';
    candidate = {
      key: `${runId}:craft:${sourceId}`,
      runId,
      category: isFood ? 'food' : 'tool',
      sourceId,
      code: '',
      name: (rec && rec.name) || res.craftedItemName || (isFood ? '手作り料理' : '手作り道具'),
      intent: (rec && rec.intent) || '',
      color: (rec && rec.design && rec.design.color) || DEX_DEFAULT_COLOR,
      shape: isFood ? 'food' : ((rec && rec.design && rec.design.shape) || 'tool'),
      recoveryTier: isFood ? ((rec && rec.recoveryTier) || res.craftedRecoveryTier || 1) : 0,
      toolTags: isFood ? [] : ((rec && Array.isArray(rec.toolTags)) ? rec.toolTags : (Array.isArray(res.craftedToolTags) ? res.craftedToolTags : [])),
      equipSlot,
      moveTier: (equipSlot === 'mobility') ? ((rec && rec.moveTier) || res.craftedMoveTier || 0) : 0,
      wearTier: (equipSlot === 'wear') ? ((rec && rec.wearTier) || res.craftedWearTier || 0) : 0,
      wearProtections: (equipSlot === 'wear')
        ? ((rec && Array.isArray(rec.wearProtections)) ? rec.wearProtections : (Array.isArray(res.craftedWearProtections) ? res.craftedWearProtections : []))
        : [],
      materials: (rec && Array.isArray(rec.materials)) ? rec.materials : [],
      createdDay: (rec && rec.craftedDay) || dayNow,
      updatedDay: dayNow
    };
  } else if (act === 'build') {
    let st = (res.builtStructure && typeof res.builtStructure === 'object') ? res.builtStructure : null;
    if (!st && res.builtStructureId && window.VoxelWorld && typeof window.VoxelWorld.findStructureByTarget === 'function') {
      st = window.VoxelWorld.findStructureByTarget(res.builtStructureId);
    }
    const sourceId = String((st && st.id) || res.builtStructureId || '').trim();
    if (!sourceId) return null;
    const mats = (st && Array.isArray(st.investedMaterials) && st.investedMaterials.length)
      ? st.investedMaterials
      : ((st && Array.isArray(st.materials)) ? st.materials : []);
    candidate = {
      key: `${runId}:build:${sourceId}`,
      runId,
      category: 'build',
      sourceId,
      code: (st && st.code) || res.builtStructureCode || '',
      name: (st && st.name) || res.builtStructureName || '建築図面',
      intent: (st && st.intent) || '',
      color: (st && st.design && st.design.color) || DEX_DEFAULT_COLOR,
      structureType: (st && st.structureType) || res.builtStructureType || 'marker',
      plannedType: (st && st.plannedType) || (st && st.structureType) || res.builtStructureType || 'marker',
      buildState: (st && st.buildState) || res.builtBuildState || 'built',
      durabilityTier: (st && st.durabilityTier) || res.builtDurabilityTier || 1,
      sleepTier: (st && st.sleepTier) || res.builtSleepTier || 0,
      climbable: Boolean((st && st.climbable) || res.builtClimbable),
      materials: mats,
      createdDay: (st && st.builtDay) || dayNow,
      updatedDay: dayNow
    };
  } else {
    return null;
  }

  const list = loadInventionDexEntries();
  const maxUpdatedAt = list.reduce((mx, item) => Math.max(mx, item.updatedAt || 0), 0);
  const nowTs = Math.max(Date.now(), maxUpdatedAt + 1);
  const existingIdx = list.findIndex(item => item.key === candidate.key);

  if (existingIdx >= 0) {
    const prev = list[existingIdx];
    candidate.createdDay = Math.min(prev.createdDay, candidate.createdDay || prev.createdDay);
    candidate.updatedDay = Math.max(prev.updatedDay, dayNow);
    candidate.createdAt = prev.createdAt;
    candidate.updatedAt = nowTs;
    list.splice(existingIdx, 1);
  } else {
    candidate.createdAt = nowTs;
    candidate.updatedAt = nowTs;
  }

  const safeEntry = sanitizeInventionDexEntry(candidate);
  if (!safeEntry) return null;

  list.unshift(safeEntry);
  saveInventionDexEntries(list);

  if (isModalVisibleById('modal-dex')) {
    renderInventionDexModal();
  }
  return safeEntry;
}
window.recordInventionToDex = recordInventionToDex;
window.loadInventionDexEntries = loadInventionDexEntries;
window.sanitizeInventionDexEntry = sanitizeInventionDexEntry;

function summarizeDexMaterials(materials) {
  const counts = Object.create(null);
  const order = [];
  (Array.isArray(materials) ? materials : []).forEach(mid => {
    const id = String(mid || '').trim();
    if (!id) return;
    if (!counts[id]) {
      counts[id] = 0;
      order.push(id);
    }
    counts[id] += 1;
  });
  return order.map(id => {
    const info = BAG_ICON_MAP[id] || { icon: '📦', label: id };
    return { id, icon: info.icon, label: info.label, count: counts[id] };
  });
}

function buildDexMiniSvg(entry) {
  const c = sanitizeDexColor(entry && entry.color, DEX_DEFAULT_COLOR);
  const cat = entry ? entry.category : 'tool';

  if (cat === 'build') {
    if (entry.buildState === 'building') {
      const matCount = Array.isArray(entry.materials) ? entry.materials.length : 0;
      if (matCount <= 1) {
        // 建設中（1個）：杭とロープ枠
        return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
          + `<rect x="7" y="13" width="34" height="24" rx="3" fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="4 3"/>`
          + `<rect x="5" y="10" width="4" height="10" rx="1" fill="${c}"/><rect x="39" y="10" width="4" height="10" rx="1" fill="${c}"/>`
          + `<rect x="5" y="29" width="4" height="10" rx="1" fill="${c}"/><rect x="39" y="29" width="4" height="10" rx="1" fill="${c}"/>`
          + `<circle cx="24" cy="25" r="4" fill="${c}" opacity="0.85"/>`
          + `</svg>`;
      }
      // 建設中（2個以上）：土台と柱
      return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
        + `<rect x="6" y="34" width="36" height="8" rx="2" fill="${c}"/>`
        + `<rect x="10" y="14" width="5" height="21" rx="1.5" fill="${c}" opacity="0.9"/>`
        + `<rect x="33" y="14" width="5" height="21" rx="1.5" fill="${c}" opacity="0.9"/>`
        + `<rect x="9" y="12" width="30" height="4" rx="1.5" fill="#cbd5e1" stroke="${c}" stroke-width="1.2"/>`
        + `</svg>`;
    }

    const st = entry.structureType || 'marker';
    if (st === 'bed') {
      return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
        + `<rect x="6" y="26" width="36" height="11" rx="3" fill="${c}"/>`
        + `<rect x="8" y="22" width="12" height="7" rx="3" fill="#f8fafc" stroke="${c}" stroke-width="1.5"/>`
        + `<rect x="20" y="23" width="20" height="6" rx="2" fill="#e2e8f0"/>`
        + `<rect x="8" y="36" width="4" height="5" fill="#475569"/><rect x="36" y="36" width="4" height="5" fill="#475569"/>`
        + `</svg>`;
    }
    if (st === 'shelter') {
      return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
        + `<rect x="7" y="16" width="34" height="24" rx="3" fill="${c}" opacity="0.22" stroke="${c}" stroke-width="3"/>`
        + `<rect x="7" y="13" width="34" height="6" rx="2" fill="${c}"/>`
        + `<rect x="19" y="25" width="10" height="15" rx="2" fill="#f8fafc" stroke="${c}" stroke-width="1.5"/>`
        + `</svg>`;
    }
    if (st === 'hut') {
      return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
        + `<polygon points="24,6 5,22 43,22" fill="${c}"/>`
        + `<rect x="10" y="21" width="28" height="20" rx="2" fill="#f8fafc" stroke="${c}" stroke-width="2.5"/>`
        + `<rect x="20" y="27" width="8" height="14" rx="1.5" fill="${c}" opacity="0.85"/>`
        + `</svg>`;
    }
    if (st === 'step') {
      return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
        + `<rect x="6" y="29" width="36" height="11" rx="2" fill="${c}"/>`
        + `<rect x="16" y="18" width="26" height="11" rx="2" fill="${c}" opacity="0.82" stroke="#ffffff" stroke-width="1"/>`
        + `<rect x="26" y="9" width="16" height="9" rx="2" fill="${c}" opacity="0.65" stroke="#ffffff" stroke-width="1"/>`
        + `</svg>`;
    }
    // marker（目印）
    return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
      + `<rect x="21" y="12" width="5" height="29" rx="2" fill="#475569"/>`
      + `<polygon points="26,12 41,18 26,25" fill="${c}"/>`
      + `<rect x="14" y="38" width="19" height="4" rx="2" fill="${c}" opacity="0.85"/>`
      + `</svg>`;
  }

  if (cat === 'food') {
    return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
      + `<path d="M16 14 Q14 10 17 7 M24 13 Q22 9 25 6 M32 14 Q30 10 33 7" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round"/>`
      + `<ellipse cx="24" cy="24" rx="14" ry="6" fill="${c}" opacity="0.88"/>`
      + `<path d="M9 24 C9 35 16 39 24 39 C32 39 39 35 39 24 Z" fill="#f8fafc" stroke="${c}" stroke-width="2.5"/>`
      + `</svg>`;
  }

  // tool（道具7形状）
  const shape = entry.shape || 'tool';
  if (shape === 'rod') {
    return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
      + `<line x1="9" y1="39" x2="34" y2="11" stroke="${c}" stroke-width="3.5" stroke-linecap="round"/>`
      + `<path d="M34 11 Q39 20 35 30" fill="none" stroke="#64748b" stroke-width="1.8"/>`
      + `<circle cx="35" cy="32" r="3" fill="${c}"/>`
      + `</svg>`;
  }
  if (shape === 'pole') {
    return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
      + `<line x1="10" y1="38" x2="38" y2="10" stroke="${c}" stroke-width="4.5" stroke-linecap="round"/>`
      + `<circle cx="38" cy="10" r="3.5" fill="#f59e0b"/>`
      + `</svg>`;
  }
  if (shape === 'hammer') {
    return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
      + `<line x1="12" y1="38" x2="30" y2="20" stroke="#64748b" stroke-width="4" stroke-linecap="round"/>`
      + `<rect x="22" y="10" width="16" height="10" rx="2.5" transform="rotate(45 30 15)" fill="${c}"/>`
      + `</svg>`;
  }
  if (shape === 'shovel' || shape === 'scoop') {
    return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
      + `<line x1="11" y1="37" x2="29" y2="19" stroke="#64748b" stroke-width="3.5" stroke-linecap="round"/>`
      + `<path d="M26 16 L36 8 C40 12 40 18 35 23 L29 22 Z" fill="${c}"/>`
      + `</svg>`;
  }
  if (shape === 'blade') {
    return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
      + `<line x1="10" y1="38" x2="19" y2="29" stroke="#475569" stroke-width="4.5" stroke-linecap="round"/>`
      + `<polygon points="18,28 38,9 34,24 22,31" fill="${c}"/>`
      + `</svg>`;
  }
  return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">`
    + `<circle cx="24" cy="24" r="14" fill="${c}" opacity="0.18" stroke="${c}" stroke-width="2.5"/>`
    + `<line x1="15" y1="33" x2="33" y2="15" stroke="${c}" stroke-width="4" stroke-linecap="round"/>`
    + `<circle cx="33" cy="15" r="3.5" fill="#475569"/>`
    + `</svg>`;
}

// Step 10-C1：人間UI専用・単一詳細ViewModel窓口（ActionEngine単一窓口の薄いラッパー）
function getItemDetailViewModel(itemOrId) {
  const AE = window.ActionEngine;
  if (!AE || typeof AE.getItemDetailViewModel !== 'function') return null;
  const vm = AE.getItemDetailViewModel(itemOrId);
  if (!vm) return null;
  if (!vm.icon) {
    const info = BAG_ICON_MAP[vm.id] || null;
    if (info && info.icon) vm.icon = info.icon;
  }
  return vm;
}
function getStructureDetailViewModel(structOrDexEntry) {
  const AE = window.ActionEngine;
  if (!AE || typeof AE.getStructureDetailViewModel !== 'function') return null;
  return AE.getStructureDetailViewModel(structOrDexEntry);
}
function getNatureDetailViewModel(natureObjOrTypeId, opts = null) {
  const AE = window.ActionEngine;
  if (!AE || typeof AE.getNatureDetailViewModel !== 'function') return null;
  return AE.getNatureDetailViewModel(natureObjOrTypeId, opts);
}
function getEntityDetailViewModel(entityOrKind, opts = null) {
  const AE = window.ActionEngine;
  if (!AE || typeof AE.getEntityDetailViewModel !== 'function') return null;
  return AE.getEntityDetailViewModel(entityOrKind, opts);
}
window.getItemDetailViewModel = getItemDetailViewModel;
window.getStructureDetailViewModel = getStructureDetailViewModel;
window.getNatureDetailViewModel = getNatureDetailViewModel;
window.getEntityDetailViewModel = getEntityDetailViewModel;

function getNatureDexViewModels() {
  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;
  if (!VW || !AE || typeof AE.getNatureDetailViewModel !== 'function') return [];
  const objs = (typeof VW.getNatureObjects === 'function') ? VW.getNatureObjects().filter(Boolean) : [];
  if (objs.length) {
    return objs.map(o => AE.getNatureDetailViewModel(o)).filter(Boolean);
  }
  const cat = VW.NATURE_CATALOG || {};
  return Object.keys(cat).map(k => AE.getNatureDetailViewModel(k)).filter(Boolean);
}

function getEntityDexViewModels() {
  const AE = window.ActionEngine;
  if (!AE || typeof AE.getEntityDetailViewModel !== 'function') return [];
  const cat = AE.ENTITY_CATALOG || {};
  return Object.keys(cat).map(k => AE.getEntityDetailViewModel(k)).filter(Boolean);
}

function buildDexStatusBadges(entry) {
  const badges = [];
  if (entry.category === 'build') {
    const vm = getStructureDetailViewModel(entry);
    if (vm) {
      if (vm.buildState === 'building') {
        badges.push({ text: `建設中（素材${vm.investedCount}/${vm.completeMinMaterials}）`, cls: 'dex-badge building' });
        badges.push({ text: `予定：${vm.plannedTypeLabel}`, cls: 'dex-badge neutral' });
      } else {
        badges.push({ text: `完成 Lv${vm.durabilityTier}（耐久${vm.durability.max}）`, cls: 'dex-badge built' });
        badges.push({ text: vm.structureTypeLabel, cls: 'dex-badge type' });
        if (vm.sleep) {
          badges.push({ text: `睡眠 ${vm.sleep.turns}T×+${vm.sleep.gainPerTurn}`, cls: 'dex-badge accent' });
        } else if (vm.climbable) {
          badges.push({ text: '登れる足場', cls: 'dex-badge accent' });
        }
        if (vm.protections && vm.protections.labels.length) {
          badges.push({ text: vm.protections.labels.join('・'), cls: 'dex-badge nature' });
        }
      }
      return badges;
    }
    const typeLabel = DEX_STRUCT_TYPE_LABELS[entry.structureType] || '目印';
    badges.push({ text: typeLabel, cls: 'dex-badge type' });
    return badges;
  }

  const vm = getItemDetailViewModel(entry);
  if (entry.category === 'food') {
    if (vm && vm.recovery) {
      badges.push({ text: `${vm.recovery.targetLabel}+${vm.recovery.amount}`, cls: 'dex-badge food' });
    } else {
      badges.push({ text: '回復料理', cls: 'dex-badge food' });
    }
    if (vm && vm.expiryDays) {
      badges.push({ text: `消費期限 ${vm.expiryDays}日`, cls: 'dex-badge neutral' });
    }
    return badges;
  }

  if (vm && vm.equipSlot === 'mobility' && vm.mobility) {
    badges.push({ text: '👟 移動装備', cls: 'dex-badge tool' });
    badges.push({ text: `最大${vm.mobility.maxStep}歩`, cls: 'dex-badge accent' });
  } else if (vm && vm.equipSlot === 'wear' && vm.wear) {
    badges.push({ text: '🧥 防具・衣服', cls: 'dex-badge tool' });
    vm.wear.protectionLabels.forEach(lbl => {
      badges.push({ text: lbl, cls: 'dex-badge nature' });
    });
  } else {
    badges.push({ text: '道具', cls: 'dex-badge tool' });
    const tagLabels = (vm && Array.isArray(vm.toolTagLabels) && vm.toolTagLabels.length)
      ? vm.toolTagLabels
      : (Array.isArray(entry.toolTags) ? entry.toolTags.map(t => DEX_TOOL_TAG_LABELS[t] || t) : []);
    tagLabels.forEach(lbl => {
      badges.push({ text: lbl, cls: 'dex-badge accent' });
    });
  }
  if (vm && vm.durability && vm.durability.hasDurability) {
    badges.push({ text: `耐久 ${vm.durability.max}`, cls: 'dex-badge neutral' });
  }
  return badges;
}

// ============================================================================
// 🔍 Step 10-C2：虫めがね詳細ウィンドウ（人間UI専用・手書き数値ゼロ・親モーダル保持）
// ============================================================================
let detailModalState = { open: false, kind: null, viewModel: null };

function isDetailModalOpen() {
  if (typeof document !== 'undefined' && document) {
    const el = document.getElementById('modal-detail');
    if (el) {
      return Boolean(el.classList.contains('active') || el.style.display === 'flex');
    }
  }
  return Boolean(detailModalState.open);
}

function getLastDetailModalState() {
  return {
    open: isDetailModalOpen(),
    kind: detailModalState.kind,
    viewModel: detailModalState.viewModel
  };
}

function closeDetailModal() {
  detailModalState = { open: false, kind: null, viewModel: null };
  if (typeof document !== 'undefined' && document) {
    const el = document.getElementById('modal-detail');
    if (el) {
      el.classList.remove('active');
      el.style.display = 'none';
    }
  }
  return true;
}

function buildDetailSpecRow(label, value) {
  const row = document.createElement('div');
  row.className = 'detail-spec-row';
  const lbl = document.createElement('span');
  lbl.className = 'detail-spec-label';
  lbl.textContent = label;
  const val = document.createElement('span');
  val.className = 'detail-spec-val';
  val.textContent = value;
  row.appendChild(lbl);
  row.appendChild(val);
  return row;
}

function renderDetailModalContent(kind, vm) {
  if (typeof document === 'undefined' || !document) return;
  const iconEl = document.getElementById('detail-modal-icon');
  const titleEl = document.getElementById('detail-modal-title');
  const subEl = document.getElementById('detail-modal-sub');
  const bodyEl = document.getElementById('detail-modal-body');
  if (!bodyEl) return;

  bodyEl.innerHTML = '';
  bodyEl.scrollTop = 0;

  if (kind === 'nature') {
    if (iconEl) {
      iconEl.textContent = vm.icon || (vm.masked ? '❓' : '🌿');
      iconEl.style.borderColor = vm.masked ? '#cbd5e1' : '#34d399';
    }
    if (titleEl) titleEl.textContent = vm.code ? `[${vm.code}] ${vm.name}` : vm.name;
    if (subEl) subEl.textContent = vm.masked ? '未発見の自然物' : `${vm.category || '自然'} ／ ${vm.accessModeLabel || ''}`;

    if (vm.masked) {
      const maskBox = document.createElement('div');
      maskBox.className = 'detail-masked-box';
      maskBox.textContent = vm.summaryText || 'まだ見つけていません';
      bodyEl.appendChild(maskBox);
      return;
    }

    const specBox = document.createElement('div');
    specBox.className = 'detail-spec-list';
    if (vm.accessModeLabel) specBox.appendChild(buildDetailSpecRow('行き方', vm.accessModeLabel));
    if (vm.growth) {
      specBox.appendChild(buildDetailSpecRow('成長段階', `${vm.growth.stage} / ${vm.growth.maxStage}（${vm.growth.label}）`));
    }
    if (vm.harvest) {
      specBox.appendChild(buildDetailSpecRow('いまの実', `${vm.harvest.itemName} ${vm.harvest.stockCount} / ${vm.harvest.maxStock}個`));
      const boostTxt = (Array.isArray(vm.harvest.boostMonths) && vm.harvest.boostMonths.length)
        ? `（${vm.harvest.boostMonths[0]}〜${vm.harvest.boostMonths[vm.harvest.boostMonths.length - 1]}月は最大${vm.harvest.boostQty}個）`
        : '';
      specBox.appendChild(buildDetailSpecRow('再実り周期', `${vm.harvest.intervalDays}日ごと${boostTxt}`));
    }
    if (specBox.children.length) bodyEl.appendChild(specBox);

    if (Array.isArray(vm.effects) && vm.effects.length) {
      const effBox = document.createElement('div');
      effBox.className = 'detail-section-box';
      const effTitle = document.createElement('div');
      effTitle.className = 'detail-section-title';
      effTitle.textContent = '✨ 特徴・できること';
      effBox.appendChild(effTitle);
      const ul = document.createElement('ul');
      ul.className = 'detail-effect-list';
      vm.effects.forEach(txt => {
        const li = document.createElement('li');
        li.textContent = txt;
        ul.appendChild(li);
      });
      effBox.appendChild(ul);
      bodyEl.appendChild(effBox);
    }
    return;
  }

  if (kind === 'structure') {
    if (iconEl) {
      iconEl.textContent = vm.buildState === 'building' ? '🚧' : (vm.climbable ? '🪜' : '🏠');
      iconEl.style.borderColor = vm.color || '#60a5fa';
    }
    if (titleEl) titleEl.textContent = vm.code ? `[${vm.code}] ${vm.name}` : vm.name;
    if (subEl) subEl.textContent = `${vm.structureTypeLabel} ／ ${vm.buildStateLabel}`;

    const specBox = document.createElement('div');
    specBox.className = 'detail-spec-list';
    if (vm.buildState === 'building') {
      specBox.appendChild(buildDetailSpecRow('建設状況', `建設中（素材 ${vm.investedCount} / ${vm.completeMinMaterials}個）`));
      specBox.appendChild(buildDetailSpecRow('完成予定', vm.plannedTypeLabel));
    } else {
      specBox.appendChild(buildDetailSpecRow('耐久', `Lv${vm.durabilityTier}（${vm.durability.current} / ${vm.durability.max}・${vm.durability.conditionLabel}）`));
      if (vm.sleep) {
        specBox.appendChild(buildDetailSpecRow('睡眠回復', `${vm.sleep.turns}T × +${vm.sleep.gainPerTurn}（計+${vm.sleep.totalGain}）`));
      }
      if (vm.protections && vm.protections.labels.length) {
        specBox.appendChild(buildDetailSpecRow('保護効果', vm.protections.labels.join('・')));
      }
      if (vm.climbable) {
        specBox.appendChild(buildDetailSpecRow('足場効果', '1段登れる足場'));
      }
      if (vm.investedCount > 0) {
        specBox.appendChild(buildDetailSpecRow('投入素材数', `${vm.investedCount} / ${vm.maxInvestedMaterials}個`));
      }
    }
    bodyEl.appendChild(specBox);

    if (vm.intent) {
      const intentBox = document.createElement('div');
      intentBox.className = 'detail-section-box';
      const t = document.createElement('div');
      t.className = 'detail-section-title';
      t.textContent = '📝 つくったねらい';
      const p = document.createElement('div');
      p.className = 'dex-card-intent';
      p.textContent = vm.intent;
      intentBox.appendChild(t);
      intentBox.appendChild(p);
      bodyEl.appendChild(intentBox);
    }

    const mats = summarizeDexMaterials(vm.materials);
    if (mats.length) {
      const matBox = document.createElement('div');
      matBox.className = 'detail-section-box';
      const t = document.createElement('div');
      t.className = 'detail-section-title';
      t.textContent = '🧱 使った素材';
      matBox.appendChild(t);
      const row = document.createElement('div');
      row.className = 'dex-mat-row';
      mats.forEach(m => {
        const chip = document.createElement('span');
        chip.className = 'dex-mat-chip';
        chip.textContent = `${m.icon}${m.label}×${m.count}`;
        row.appendChild(chip);
      });
      matBox.appendChild(row);
      bodyEl.appendChild(matBox);
    }
    return;
  }

  if (kind === 'entity') {
    if (iconEl) {
      iconEl.textContent = vm.icon || (vm.masked ? '❓' : '🐾');
      iconEl.style.borderColor = vm.masked ? '#cbd5e1' : (vm.color || '#38bdf8');
    }
    if (titleEl) titleEl.textContent = vm.masked ? '？？？' : vm.name;
    if (subEl) subEl.textContent = vm.masked ? '未発見' : (vm.category || '生き物');

    if (vm.masked) {
      const box = document.createElement('div');
      box.className = 'detail-section-box';
      const p = document.createElement('div');
      p.className = 'dex-card-intent';
      p.textContent = vm.summaryText || 'まだ出会っていません';
      box.appendChild(p);
      bodyEl.appendChild(box);
      return;
    }

    const specBox = document.createElement('div');
    specBox.className = 'detail-spec-list';
    if (vm.habitatLabel) specBox.appendChild(buildDetailSpecRow('よくいる場所', vm.habitatLabel));
    if (vm.stateText) specBox.appendChild(buildDetailSpecRow('ようす', vm.stateText));
    if (Array.isArray(vm.giftItemNames) && vm.giftItemNames.length) {
      specBox.appendChild(buildDetailSpecRow('お礼の品', vm.giftItemNames.join('・')));
    }
    if (specBox.children.length) bodyEl.appendChild(specBox);

    if (vm.summaryText || vm.behaviorHint) {
      const descBox = document.createElement('div');
      descBox.className = 'detail-section-box';
      const t = document.createElement('div');
      t.className = 'detail-section-title';
      t.textContent = '🐾 特徴・関わり方';
      descBox.appendChild(t);
      if (vm.summaryText) {
        const p1 = document.createElement('div');
        p1.className = 'dex-card-intent';
        p1.textContent = vm.summaryText;
        descBox.appendChild(p1);
      }
      if (vm.behaviorHint) {
        const p2 = document.createElement('div');
        p2.className = 'dex-card-intent';
        p2.textContent = vm.behaviorHint;
        descBox.appendChild(p2);
      }
      bodyEl.appendChild(descBox);
    }
    return;
  }

  // kind === 'item'
  if (iconEl) {
    iconEl.textContent = vm.icon || '📦';
    iconEl.style.borderColor = vm.color || '#94a3b8';
  }
  if (titleEl) titleEl.textContent = vm.name;
  if (subEl) {
    const qtyTxt = (vm.count !== null && vm.count !== undefined) ? ` ／ 所持 ×${vm.count}` : '';
    subEl.textContent = `${vm.categoryLabel}${qtyTxt}`;
  }

  const specBox = document.createElement('div');
  specBox.className = 'detail-spec-list';
  if (vm.recovery) {
    specBox.appendChild(buildDetailSpecRow('回復効果', `${vm.recovery.targetLabel} +${vm.recovery.amount}`));
  }
  if (vm.mobility) {
    specBox.appendChild(buildDetailSpecRow('移動性能', `1ターン最大 ${vm.mobility.maxStep}歩（${vm.mobility.label}）`));
  }
  if (vm.wear) {
    specBox.appendChild(buildDetailSpecRow('保護効果', vm.wear.protectionLabels.join('・')));
    specBox.appendChild(buildDetailSpecRow('消耗ペース', `${vm.wear.usesPerDurability}回ごとに耐久-1`));
  }
  if (Array.isArray(vm.toolTagLabels) && vm.toolTagLabels.length) {
    specBox.appendChild(buildDetailSpecRow('道具の働き', vm.toolTagLabels.join('・')));
  }
  if (vm.durability) {
    if (vm.durability.hasDurability) {
      specBox.appendChild(buildDetailSpecRow('耐久', `${vm.durability.current} / ${vm.durability.max}（${vm.durability.conditionLabel}）`));
    } else if (vm.durability.infinite && vm.durability.conditionLabel) {
      specBox.appendChild(buildDetailSpecRow('耐久', vm.durability.conditionLabel));
    }
  }
  if (vm.expiryDays) {
    specBox.appendChild(buildDetailSpecRow('消費期限', `${vm.expiryDays}日`));
  }
  if (specBox.children.length) bodyEl.appendChild(specBox);

  if (vm.intent) {
    const intentBox = document.createElement('div');
    intentBox.className = 'detail-section-box';
    const t = document.createElement('div');
    t.className = 'detail-section-title';
    t.textContent = '📝 つくったねらい';
    const p = document.createElement('div');
    p.className = 'dex-card-intent';
    p.textContent = vm.intent;
    intentBox.appendChild(t);
    intentBox.appendChild(p);
    bodyEl.appendChild(intentBox);
  }

  const mats = summarizeDexMaterials(vm.materials);
  if (mats.length) {
    const matBox = document.createElement('div');
    matBox.className = 'detail-section-box';
    const t = document.createElement('div');
    t.className = 'detail-section-title';
    t.textContent = '🧱 使った素材';
    matBox.appendChild(t);
    const row = document.createElement('div');
    row.className = 'dex-mat-row';
    mats.forEach(m => {
      const chip = document.createElement('span');
      chip.className = 'dex-mat-chip';
      chip.textContent = `${m.icon}${m.label}×${m.count}`;
      row.appendChild(chip);
    });
    matBox.appendChild(row);
    bodyEl.appendChild(matBox);
  }
}

function openDetailModal(kind, payload) {
  const k = String(kind || '').trim().toLowerCase();
  if (k !== 'item' && k !== 'structure' && k !== 'nature' && k !== 'entity') return null;

  let vm = null;
  if (k === 'item') vm = getItemDetailViewModel(payload);
  else if (k === 'structure') vm = getStructureDetailViewModel(payload);
  else if (k === 'nature') vm = getNatureDetailViewModel(payload);
  else if (k === 'entity') vm = getEntityDetailViewModel(payload);

  if (!vm) return null;

  detailModalState = { open: true, kind: k, viewModel: vm };
  renderDetailModalContent(k, vm);

  if (typeof document !== 'undefined' && document) {
    const el = document.getElementById('modal-detail');
    if (el) {
      el.style.display = 'flex';
      el.classList.add('active');
    }
  }
  return vm;
}

window.openDetailModal = openDetailModal;
window.closeDetailModal = closeDetailModal;
window.isDetailModalOpen = isDetailModalOpen;
window.getLastDetailModalState = getLastDetailModalState;

function renderNatureDexCard(vm) {
  const card = document.createElement('div');
  card.className = 'dex-card clickable' + (vm.masked ? ' masked' : '');
  const openNatureDetail = (e) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    openDetailModal('nature', vm.id || vm.typeId);
  };
  card.onclick = openNatureDetail;

  const thumb = document.createElement('div');
  thumb.className = 'dex-thumb';
  thumb.style.borderColor = vm.masked ? '#cbd5e1' : '#34d399';
  thumb.textContent = vm.icon || (vm.masked ? '❓' : '🌿');

  const body = document.createElement('div');
  body.className = 'dex-card-body';

  const topRow = document.createElement('div');
  topRow.className = 'dex-card-top';
  const nameEl = document.createElement('div');
  nameEl.className = 'dex-card-name';
  nameEl.textContent = vm.code ? `[${vm.code}] ${vm.name}` : vm.name;
  topRow.appendChild(nameEl);

  const detBtn = document.createElement('button');
  detBtn.type = 'button';
  detBtn.className = 'dex-detail-btn';
  detBtn.title = 'くわしく見る';
  detBtn.setAttribute('aria-label', 'くわしく見る');
  detBtn.textContent = '🔍';
  detBtn.onclick = openNatureDetail;
  topRow.appendChild(detBtn);
  body.appendChild(topRow);

  const badgeRow = document.createElement('div');
  badgeRow.className = 'dex-badge-row';
  const addBadge = (text, cls) => {
    const sp = document.createElement('span');
    sp.className = cls;
    sp.textContent = text;
    badgeRow.appendChild(sp);
  };

  if (vm.masked) {
    addBadge('未発見', 'dex-badge neutral');
  } else {
    addBadge(vm.category || '自然', 'dex-badge nature');
    if (vm.accessModeLabel) addBadge(vm.accessModeLabel, 'dex-badge neutral');
    if (vm.growth) addBadge(`成長 ${vm.growth.stage}/${vm.growth.maxStage}（${vm.growth.label}）`, 'dex-badge built');
    if (vm.harvest) addBadge(`実 ${vm.harvest.stockCount}/${vm.harvest.maxStock}個`, 'dex-badge food');
  }
  body.appendChild(badgeRow);

  const descEl = document.createElement('div');
  descEl.className = 'dex-card-intent';
  descEl.textContent = vm.masked
    ? vm.summaryText
    : (vm.effects && vm.effects.length ? vm.effects.join(' ／ ') : vm.summaryText);
  body.appendChild(descEl);

  card.appendChild(thumb);
  card.appendChild(body);
  return card;
}

function renderEntityDexCard(vm) {
  const card = document.createElement('div');
  card.className = 'dex-card clickable' + (vm.masked ? ' masked' : '');
  const openEntityDetail = (e) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    openDetailModal('entity', vm.entityKind || vm.id);
  };
  card.onclick = openEntityDetail;

  const thumb = document.createElement('div');
  thumb.className = 'dex-thumb';
  thumb.style.borderColor = vm.masked ? '#cbd5e1' : (vm.color || '#38bdf8');
  thumb.textContent = vm.icon || (vm.masked ? '❓' : '🐾');

  const body = document.createElement('div');
  body.className = 'dex-card-body';

  const topRow = document.createElement('div');
  topRow.className = 'dex-card-top';
  const nameEl = document.createElement('div');
  nameEl.className = 'dex-card-name';
  nameEl.textContent = vm.masked ? '？？？' : vm.name;
  topRow.appendChild(nameEl);

  const detBtn = document.createElement('button');
  detBtn.type = 'button';
  detBtn.className = 'dex-detail-btn';
  detBtn.title = 'くわしく見る';
  detBtn.setAttribute('aria-label', 'くわしく見る');
  detBtn.textContent = '🔍';
  detBtn.onclick = openEntityDetail;
  topRow.appendChild(detBtn);
  body.appendChild(topRow);

  const badgeRow = document.createElement('div');
  badgeRow.className = 'dex-badge-row';
  const addBadge = (text, cls) => {
    const sp = document.createElement('span');
    sp.className = cls;
    sp.textContent = text;
    badgeRow.appendChild(sp);
  };
  if (vm.masked) {
    addBadge('未発見', 'dex-badge neutral');
  } else {
    addBadge(vm.category || '生き物', 'dex-badge nature');
    if (vm.habitatLabel) addBadge(vm.habitatLabel, 'dex-badge neutral');
  }
  body.appendChild(badgeRow);

  const descEl = document.createElement('div');
  descEl.className = 'dex-card-intent';
  descEl.textContent = vm.masked ? (vm.summaryText || 'まだ出会っていません') : (vm.summaryText || vm.behaviorHint || '');
  body.appendChild(descEl);

  card.appendChild(thumb);
  card.appendChild(body);
  return card;
}

function renderInventionDexModal() {
  const listEl = document.getElementById('dex-card-list');
  const countEl = document.getElementById('dex-total-badge');
  const natureBadgeEl = document.getElementById('dex-nature-badge');
  const clearBtn = document.getElementById('dex-clear-btn');
  if (!listEl) return;

  const allEntries = loadInventionDexEntries();
  const natureVms = getNatureDexViewModels();
  const entityVms = getEntityDexViewModels();
  const natureDiscovered = natureVms.filter(v => v && v.discovered).length;
  const buildCount = allEntries.filter(e => e.category === 'build').length;
  const toolCount = allEntries.filter(e => e.category === 'tool').length;
  const foodCount = allEntries.filter(e => e.category === 'food').length;

  if (natureBadgeEl) {
    natureBadgeEl.textContent = `自然 ${natureDiscovered} / ${natureVms.length}`;
  }
  if (countEl) {
    countEl.textContent = `発明 ${allEntries.length} / ${INVENTION_DEX_MAX_ITEMS}件`;
  }
  if (clearBtn) {
    clearBtn.disabled = allEntries.length === 0;
  }

  const tabCounts = {
    all: natureVms.length + entityVms.length + allEntries.length,
    nature: natureVms.length,
    entity: entityVms.length,
    build: buildCount,
    tool: toolCount,
    food: foodCount
  };
  const tabLabels = { all: 'すべて', nature: '自然', entity: '🐾 いきもの', build: '建築', tool: '道具・装備', food: '回復' };
  ['all', 'nature', 'entity', 'build', 'tool', 'food'].forEach(tab => {
    const btn = document.getElementById(`tab-dex-${tab}`);
    if (btn) {
      btn.classList.toggle('active', tab === currentInventionDexTab);
      btn.textContent = `${tabLabels[tab]}(${tabCounts[tab]})`;
    }
  });

  const showNature = (currentInventionDexTab === 'all' || currentInventionDexTab === 'nature');
  const showEntity = (currentInventionDexTab === 'all' || currentInventionDexTab === 'entity');
  const filteredInventions = (currentInventionDexTab === 'nature' || currentInventionDexTab === 'entity')
    ? []
    : ((currentInventionDexTab === 'all')
      ? allEntries
      : allEntries.filter(e => e.category === currentInventionDexTab));

  listEl.innerHTML = '';

  const hasAny = (showNature && natureVms.length > 0) || (showEntity && entityVms.length > 0) || filteredInventions.length > 0;
  if (!hasAny) {
    const empty = document.createElement('div');
    empty.className = 'dex-empty-box';
    empty.textContent = allEntries.length === 0
      ? 'まだ記録がありません。AIやプレイヤーが道具・装備・料理の作成や建築を行うと、自動で図鑑に保存されます（島を初期化しても残ります）。'
      : 'この分類にはまだ記録がありません。';
    listEl.appendChild(empty);
    return;
  }

  const currentRun = ensureIslandRunId();

  filteredInventions.forEach(entry => {
    const card = document.createElement('div');
    card.className = 'dex-card clickable';
    const openEntryDetail = (e) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      openDetailModal(entry.category === 'build' ? 'structure' : 'item', entry);
    };
    card.onclick = openEntryDetail;

    const thumb = document.createElement('div');
    thumb.className = 'dex-thumb';
    thumb.style.borderColor = entry.color;
    thumb.innerHTML = buildDexMiniSvg(entry);

    const swatch = document.createElement('span');
    swatch.className = 'dex-color-dot';
    swatch.style.backgroundColor = entry.color;
    thumb.appendChild(swatch);

    const body = document.createElement('div');
    body.className = 'dex-card-body';

    const topRow = document.createElement('div');
    topRow.className = 'dex-card-top';

    const nameEl = document.createElement('div');
    nameEl.className = 'dex-card-name';
    nameEl.textContent = entry.code ? `[${entry.code}] ${entry.name}` : entry.name;
    topRow.appendChild(nameEl);

    const topActions = document.createElement('div');
    topActions.className = 'dex-top-actions';
    if (entry.runId && entry.runId !== currentRun) {
      const carryTag = document.createElement('span');
      carryTag.className = 'dex-carry-tag';
      carryTag.textContent = '別周回';
      topActions.appendChild(carryTag);
    }
    const detBtn = document.createElement('button');
    detBtn.type = 'button';
    detBtn.className = 'dex-detail-btn';
    detBtn.title = 'くわしく見る';
    detBtn.setAttribute('aria-label', 'くわしく見る');
    detBtn.textContent = '🔍';
    detBtn.onclick = openEntryDetail;
    topActions.appendChild(detBtn);
    topRow.appendChild(topActions);
    body.appendChild(topRow);

    const badgeRow = document.createElement('div');
    badgeRow.className = 'dex-badge-row';
    buildDexStatusBadges(entry).forEach(b => {
      const sp = document.createElement('span');
      sp.className = b.cls;
      sp.textContent = b.text;
      badgeRow.appendChild(sp);
    });
    body.appendChild(badgeRow);

    if (entry.intent) {
      const intentEl = document.createElement('div');
      intentEl.className = 'dex-card-intent';
      intentEl.textContent = `ねらい：${entry.intent}`;
      body.appendChild(intentEl);
    }

    const matSummary = summarizeDexMaterials(entry.materials);
    if (matSummary.length) {
      const matWrap = document.createElement('div');
      matWrap.className = 'dex-mat-row';
      matSummary.forEach(m => {
        const chip = document.createElement('span');
        chip.className = 'dex-mat-chip';
        chip.textContent = `${m.icon}${m.label}×${m.count}`;
        matWrap.appendChild(chip);
      });
      body.appendChild(matWrap);
    }

    const metaEl = document.createElement('div');
    metaEl.className = 'dex-card-meta';
    const createdCal = getCalendarInfo(entry.createdDay, 0);
    if (entry.updatedDay > entry.createdDay) {
      const updatedCal = getCalendarInfo(entry.updatedDay, 0);
      metaEl.textContent = `作成：${createdCal.fullDateLabel} ／ 更新：${updatedCal.fullDateLabel}`;
    } else {
      metaEl.textContent = `作成：${createdCal.fullDateLabel}`;
    }
    body.appendChild(metaEl);

    card.appendChild(thumb);
    card.appendChild(body);
    listEl.appendChild(card);
  });

  if (showEntity) {
    entityVms.forEach(vm => {
      listEl.appendChild(renderEntityDexCard(vm));
    });
  }

  if (showNature) {
    natureVms.forEach(vm => {
      listEl.appendChild(renderNatureDexCard(vm));
    });
  }
}
window.renderInventionDexModal = renderInventionDexModal;

function switchInventionDexTab(tabName) {
  currentInventionDexTab = ['all', 'nature', 'entity', 'build', 'tool', 'food'].includes(tabName) ? tabName : 'all';
  renderInventionDexModal();
  const scrollBody = document.getElementById('diary-scroll-body');
  if (scrollBody) scrollBody.scrollTop = 0;
  return currentInventionDexTab;
}
window.switchInventionDexTab = switchInventionDexTab;

function openInventionDexModal() {
  closeFanMenu();
  if (typeof cancelBagAcquireModalAnimation === 'function') {
    cancelBagAcquireModalAnimation(true);
  }
  currentDiaryMainTab = 'dex';
  openModal('modal-diary');
}
window.openInventionDexModal = openInventionDexModal;

function clearInventionDex(skipConfirm = false) {
  const current = loadInventionDexEntries();
  if (!current.length) return false;
  if (!skipConfirm && typeof confirm === 'function') {
    const ok = confirm('📘 AI図面・発明図鑑の記録をすべて消去しますか？\n（島のセーブデータは消えません）');
    if (!ok) return false;
  }
  safeStorage.removeItem(INVENTION_DEX_STORAGE_KEY);
  renderInventionDexModal();
  showToast('🗑️ 図鑑を空にしました');
  return true;
}
window.clearInventionDex = clearInventionDex;

// ============================================================================
// 🌟 表ゲージ（願い枠）人間用UIモーダル（裏ゲージ・合算値は完全非表示）
// ============================================================================
const WISH_ABILITY_META = Object.freeze([
  { key: 'forage',   icon: '🌿', label: '採取・観察', desc: '見つけやすさ・採取の手ぎわ' },
  { key: 'stamina',  icon: '🦵', label: '足腰・体力', desc: '長距離歩行の疲れにくさ・足腰の力' },
  { key: 'craft',    icon: '🛠️', label: '手先・工作', desc: 'ものづくり・建築の手ぎわと疲れにくさ' },
  { key: 'recovery', icon: '🌙', label: '休養・適応', desc: '眠ったときの回復のしやすさ' }
]);

function renderWishModal() {
  if (typeof document === 'undefined') return;
  const listEl = document.getElementById('wish-card-list');
  const badgeEl = document.getElementById('wish-remaining-badge');
  const resetBtn = document.getElementById('wish-reset-btn');
  if (!listEl && !badgeEl && !resetBtn) return;

  const ab = ensureRobotAbilities();
  const total = getWishTotal();
  const remaining = getWishRemaining();

  if (badgeEl) {
    badgeEl.textContent = `残り ${remaining} / ${ABILITY_LIMITS.WISH_TOTAL_CAP}`;
  }
  if (resetBtn) {
    resetBtn.disabled = (total <= 0);
  }
  if (!listEl) return;

  listEl.innerHTML = '';
  WISH_ABILITY_META.forEach(item => {
    const val = Math.max(ABILITY_LIMITS.WISH_MIN, Math.min(ABILITY_LIMITS.WISH_MAX, Number(ab.wish[item.key]) || 0));

    const card = document.createElement('div');
    card.className = 'wish-card';
    card.dataset.wishKey = item.key;

    const topRow = document.createElement('div');
    topRow.className = 'wish-card-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'wish-card-title';
    titleWrap.textContent = `${item.icon} ${item.label}`;

    const valEl = document.createElement('div');
    valEl.className = 'wish-card-val';
    valEl.textContent = String(val);

    topRow.appendChild(titleWrap);
    topRow.appendChild(valEl);

    const descEl = document.createElement('div');
    descEl.className = 'wish-card-desc';
    descEl.textContent = item.desc;

    card.appendChild(topRow);
    card.appendChild(descEl);

    if (item.note) {
      const noteEl = document.createElement('div');
      noteEl.className = 'wish-card-note';
      noteEl.textContent = item.note;
      card.appendChild(noteEl);
    }

    const barBg = document.createElement('div');
    barBg.className = 'wish-bar-bg';
    const barFill = document.createElement('div');
    barFill.className = 'wish-bar-fill';
    barFill.style.width = `${Math.max(0, Math.min(100, val))}%`;
    barBg.appendChild(barFill);
    card.appendChild(barBg);

    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'wish-ctrl-row';

    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'wish-step-btn minus';
    minusBtn.textContent = `－${ABILITY_LIMITS.WISH_STEP}`;
    minusBtn.disabled = (val <= ABILITY_LIMITS.WISH_MIN);
    minusBtn.onclick = () => adjustWishAbility(item.key, -ABILITY_LIMITS.WISH_STEP);

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'wish-step-btn plus';
    plusBtn.textContent = `＋${ABILITY_LIMITS.WISH_STEP}`;
    plusBtn.disabled = (val >= ABILITY_LIMITS.WISH_MAX || remaining <= 0);
    plusBtn.onclick = () => adjustWishAbility(item.key, ABILITY_LIMITS.WISH_STEP);

    ctrlRow.appendChild(minusBtn);
    ctrlRow.appendChild(plusBtn);
    card.appendChild(ctrlRow);

    listEl.appendChild(card);
  });
}
window.renderWishModal = renderWishModal;

function openWishModal() {
  closeFanMenu();
  if (typeof cancelBagAcquireModalAnimation === 'function') {
    cancelBagAcquireModalAnimation(true);
  }
  openModal('modal-wish');
}
window.openWishModal = openWishModal;

syncZoneFeatureToggleUI();
syncRangeOverlayToggleUI();
syncTransferAuditToggleUI();

// ============================================================================
// Step 10-B1：タイトル画面オーバーレイ・セーブ有無判定・安全導線の単一窓口
// ============================================================================
const TITLE_SCREEN_CONFIG = Object.freeze({
  badgeText: '🏝️ 自律思考ボクセル箱庭',
  title: '箱庭AI（AIs-Island）',
  subtitle: '小さな島で芽生える、自律思考の箱庭',
  continueLabel: '▶ つづきから',
  newGameLabel: '🌱 はじめから',
  newGameConfirmText: '今の島の記録を消して、1日目から新しく始めますか？（図鑑は残ります）'
});
window.TITLE_SCREEN_CONFIG = TITLE_SCREEN_CONFIG;

let titleScreenOpen = true;

function parseValidSavedWorldData() {
  try {
    const raw = safeStorage.getItem(WORLD_SAVE_KEY);
    if (!raw || typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw);
    const migrated = migrateWorldSaveData(parsed);
    return migrated || null;
  } catch (e) {
    return null;
  }
}

function hasSavedWorld() {
  return Boolean(parseValidSavedWorldData());
}
window.hasSavedWorld = hasSavedWorld;

function getInitialSaveSummary() {
  const saved = parseValidSavedWorldData();
  const hasSave = Boolean(saved);
  const day = hasSave
    ? Math.max(1, Math.floor(Number(saved.day) || 1))
    : Math.max(1, Math.floor(Number(GAME_DAY) || 1));
  const step = hasSave
    ? Math.max(0, Math.floor(Number(saved.time) || 0))
    : Math.max(0, Math.floor(Number(TIME_STEP) || 0));
  const weatherKey = hasSave
    ? normalizeWeatherKey(saved.weather)
    : getWeatherKey();
  const cal = getCalendarInfo(day, step);
  const seasonLabel = (cal && (cal.seasonLabel || cal.seasonName)) ? String(cal.seasonLabel || cal.seasonName) : '春';
  const weatherInfo = getWeatherInfo(weatherKey);
  const weatherLabel = (weatherInfo && weatherInfo.label) ? String(weatherInfo.label) : '晴れ';
  const weatherIcon = (weatherInfo && weatherInfo.icon) ? String(weatherInfo.icon) : '☀️';
  const corruptedRecovered = Boolean(lastWorldLoadResult && lastWorldLoadResult.corrupted);
  const summaryText = hasSave ? `${day}日目・${seasonLabel} ${weatherIcon}${weatherLabel}` : '';
  return {
    hasSave,
    corruptedRecovered,
    day,
    step,
    seasonLabel,
    weatherKey,
    weatherLabel,
    weatherIcon,
    summaryText
  };
}
window.getInitialSaveSummary = getInitialSaveSummary;

function isTitleScreenOpen() {
  return Boolean(titleScreenOpen);
}
window.isTitleScreenOpen = isTitleScreenOpen;

function closeAllOpenModalsForTitle() {
  if (typeof closeFanMenu === 'function') closeFanMenu();
  if (typeof closeDetailModal === 'function') closeDetailModal();
  if (typeof cancelBagAcquireModalAnimation === 'function') {
    cancelBagAcquireModalAnimation(true);
  }
  try {
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      const overlays = document.querySelectorAll('.modal-overlay');
      overlays.forEach((el) => {
        if (!el) return;
        if (el.classList && typeof el.classList.remove === 'function') el.classList.remove('active');
        if (el.style) el.style.display = 'none';
      });
    }
  } catch (e) {}
}

function syncTitleScreenUI() {
  const isOpen = Boolean(titleScreenOpen);
  if (typeof document === 'undefined') return;
  if (document.body && document.body.classList) {
    document.body.classList.toggle('title-screen-open', isOpen);
  }
  const overlay = document.getElementById('title-screen-overlay');
  if (overlay) {
    if (overlay.classList) overlay.classList.toggle('active', isOpen);
    if (overlay.style) overlay.style.display = isOpen ? 'flex' : 'none';
  }
  const badgeEl = document.getElementById('title-screen-badge');
  if (badgeEl && TITLE_SCREEN_CONFIG.badgeText) badgeEl.textContent = TITLE_SCREEN_CONFIG.badgeText;
  const titleEl = document.getElementById('title-screen-main-title');
  if (titleEl) titleEl.textContent = TITLE_SCREEN_CONFIG.title;
  const subEl = document.getElementById('title-screen-subtitle');
  if (subEl) subEl.textContent = TITLE_SCREEN_CONFIG.subtitle;

  const summary = getInitialSaveSummary();
  const contBtn = document.getElementById('btn-title-continue');
  const newBtn = document.getElementById('btn-title-newgame');
  const noticeEl = document.getElementById('title-save-notice');

  if (contBtn) {
    if (summary.hasSave) {
      contBtn.style.display = 'flex';
      contBtn.textContent = summary.summaryText
        ? `${TITLE_SCREEN_CONFIG.continueLabel}（${summary.summaryText}）`
        : TITLE_SCREEN_CONFIG.continueLabel;
    } else {
      contBtn.style.display = 'none';
    }
  }
  if (newBtn) {
    newBtn.textContent = TITLE_SCREEN_CONFIG.newGameLabel;
    if (newBtn.classList) {
      newBtn.classList.toggle('title-btn-primary', !summary.hasSave);
      newBtn.classList.toggle('title-btn-sub', summary.hasSave);
    }
  }
  if (noticeEl) {
    if (summary.corruptedRecovered && pendingSaveWarningMessage) {
      noticeEl.textContent = '⚠️ 前回の破損データを初期状態へ復旧しました';
      noticeEl.style.display = 'block';
    } else {
      noticeEl.textContent = '';
      noticeEl.style.display = 'none';
    }
  }
}
window.syncTitleScreenUI = syncTitleScreenUI;

function openTitleScreen(opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const reason = String(o.reason || 'タイトルへ戻る');
  if (window.AICommCore && typeof window.AICommCore.cancelPendingTurnStages === 'function') {
    window.AICommCore.cancelPendingTurnStages(reason);
  } else if (window.AI_SYS && window.AI_SYS.api && typeof window.AI_SYS.api.abortActiveRequest === 'function') {
    window.AI_SYS.api.abortActiveRequest(reason);
  }
  if (window.AI_SYS && window.AI_SYS.ui && typeof window.AI_SYS.ui.stopAutoPlay === 'function') {
    window.AI_SYS.ui.stopAutoPlay();
  }
  if (typeof window.stopHumanAutoSleep === 'function') {
    window.stopHumanAutoSleep(reason);
  }
  closeAllOpenModalsForTitle();
  titleScreenOpen = true;
  syncTitleScreenUI();
  if (typeof window.onTitleScreenStateChange === 'function') {
    window.onTitleScreenStateChange(true);
  }
  return { ok: true, open: true, hasSave: hasSavedWorld(), summary: getInitialSaveSummary() };
}
window.openTitleScreen = openTitleScreen;

function closeTitleScreen(opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  titleScreenOpen = false;
  syncTitleScreenUI();
  if (typeof window.onTitleScreenStateChange === 'function') {
    window.onTitleScreenStateChange(false);
  }
  if (o.flushWarning !== false && typeof flushPendingSaveWarningToast === 'function') {
    flushPendingSaveWarningToast();
  }
  return { ok: true, open: false };
}
window.closeTitleScreen = closeTitleScreen;

function continueGameFromTitle() {
  if (window.IslandAudio && typeof window.IslandAudio.unlockAndSync === 'function') {
    window.IslandAudio.unlockAndSync();
  }
  return closeTitleScreen({ flushWarning: true });
}
window.continueGameFromTitle = continueGameFromTitle;

function startNewGameFromTitle(opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const hadSave = hasSavedWorld();
  if (hadSave) {
    if (!o.skipConfirm) {
      const ok = (typeof window !== 'undefined' && typeof window.confirm === 'function')
        ? window.confirm(TITLE_SCREEN_CONFIG.newGameConfirmText)
        : true;
      if (!ok) return { ok: false, cancelled: true };
    }
    resetGameDirectly({ skipReload: true });
    if (window.IslandAudio && typeof window.IslandAudio.unlockAndSync === 'function') {
      window.IslandAudio.unlockAndSync();
    }
    closeTitleScreen({ flushWarning: false });
    return { ok: true, reset: true, open: false };
  }
  if (window.IslandAudio && typeof window.IslandAudio.unlockAndSync === 'function') {
    window.IslandAudio.unlockAndSync();
  }
  closeTitleScreen({ flushWarning: true });
  return { ok: true, reset: false, open: false };
}
window.startNewGameFromTitle = startNewGameFromTitle;

syncTitleScreenUI();

// ============================================================================
// Step 10-B2：BGM単一窓口（IslandAudio）・独立保存・自動再生制限＆フォールバック
// ・WORLD_SAVE_KEY / タイムマシン / resetGameDirectly() と完全独立
// ・起動直後は絶対に自動再生せず、ユーザー操作を起点に unlockAndSync() で解禁
// ・音源未配置 / play() reject 時は無限リトライせず1回で軽量 Web Audio 環境音へ移行
// ============================================================================
(function initIslandAudioManager() {
  const BGM_ENABLED_STORAGE_KEY = 'ai_bgm_enabled_v1';
  const BGM_VOLUME_STORAGE_KEY = 'ai_bgm_volume_v1';
  const BGM_SOURCE_PATH = 'assets/bgm/island_main.mp3';
  const DEFAULT_BGM_ENABLED = true;
  const DEFAULT_BGM_VOLUME = 50;

  // やさしいペンタトニック環境メロディ（Hz：C4, D4, E4, G4, A4, C5, D5, E5）
  const SYNTH_MELODY_HZ = [261.63, 329.63, 392.00, 329.63, 293.66, 392.00, 440.00, 392.00, 523.25, 440.00, 392.00, 329.63];

  function parseBgmEnabled(raw) {
    if (raw === null || raw === undefined || raw === '') return DEFAULT_BGM_ENABLED;
    const s = String(raw).trim().toLowerCase();
    if (s === '1' || s === 'true') return true;
    if (s === '0' || s === 'false') return false;
    return DEFAULT_BGM_ENABLED;
  }

  function normalizeBgmVolume(val) {
    if (val === null || val === undefined || val === '') return DEFAULT_BGM_VOLUME;
    if (typeof val === 'boolean') return DEFAULT_BGM_VOLUME;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0 || n > 100) return DEFAULT_BGM_VOLUME;
    return Math.round(n);
  }

  let bgmEnabled = parseBgmEnabled(safeStorage.getItem(BGM_ENABLED_STORAGE_KEY));
  let bgmVolume = normalizeBgmVolume(safeStorage.getItem(BGM_VOLUME_STORAGE_KEY));
  let unlocked = false;
  let backgroundPaused = false;
  let isPlaying = false;
  let mode = 'idle'; // 'idle' | 'file' | 'synth'
  let fileFailed = false;
  let htmlAudio = null;
  let audioCtx = null;
  let masterGain = null;
  let synthTimerId = null;
  let synthStepIdx = 0;
  let playbackSeq = 0;

  function shouldPlayNow() {
    return Boolean(unlocked && !backgroundPaused && bgmEnabled && bgmVolume > 0);
  }

  function stopHtmlAudioOnly() {
    if (!htmlAudio) return;
    try {
      if (typeof htmlAudio.pause === 'function') htmlAudio.pause();
    } catch (e) {}
  }

  function stopSynthOnly() {
    if (synthTimerId !== null) {
      try { clearInterval(synthTimerId); } catch (e) {}
      synthTimerId = null;
    }
    if (masterGain && audioCtx && audioCtx.currentTime !== undefined) {
      try {
        masterGain.gain.setValueAtTime(0, audioCtx.currentTime);
      } catch (e) {}
    }
    if (audioCtx && typeof audioCtx.suspend === 'function' && audioCtx.state === 'running') {
      try {
        const p = audioCtx.suspend();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) {}
    }
  }

  function stopAllPlayback() {
    playbackSeq += 1;
    stopHtmlAudioOnly();
    stopSynthOnly();
    isPlaying = false;
    mode = 'idle';
  }

  function applyLiveVolume() {
    const vol01 = Math.max(0, Math.min(1, bgmVolume / 100));
    if (htmlAudio) {
      try { htmlAudio.volume = vol01; } catch (e) {}
    }
    if (masterGain && audioCtx) {
      try {
        const target = vol01 * 0.22;
        if (masterGain.gain && typeof masterGain.gain.setTargetAtTime === 'function') {
          masterGain.gain.setTargetAtTime(target, audioCtx.currentTime || 0, 0.04);
        } else if (masterGain.gain && typeof masterGain.gain.setValueAtTime === 'function') {
          masterGain.gain.setValueAtTime(target, audioCtx.currentTime || 0);
        } else if (masterGain.gain) {
          masterGain.gain.value = target;
        }
      } catch (e) {}
    }
  }

  function playOneSynthNote() {
    if (!shouldPlayNow() || mode !== 'synth' || !audioCtx || !masterGain) return;
    try {
      const now = Number(audioCtx.currentTime) || 0;
      const freq = SYNTH_MELODY_HZ[synthStepIdx % SYNTH_MELODY_HZ.length];
      synthStepIdx = (synthStepIdx + 1) % SYNTH_MELODY_HZ.length;

      const osc = audioCtx.createOscillator();
      const env = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.65, now + 0.08);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);

      osc.connect(env);
      env.connect(masterGain);
      osc.start(now);
      osc.stop(now + 1.3);
    } catch (e) {}
  }

  function startSynthFallback() {
    if (!shouldPlayNow()) {
      stopAllPlayback();
      return false;
    }
    stopHtmlAudioOnly();
    if (mode === 'synth' && isPlaying) {
      applyLiveVolume();
      return true;
    }
    const AudioCtxCtor = (typeof window !== 'undefined')
      ? (window.AudioContext || window.webkitAudioContext || null)
      : null;

    mode = 'synth';
    isPlaying = true;

    if (!AudioCtxCtor) {
      // AudioContext 非対応環境（Nodeテスト等）でも例外を投げず安全にフォールバック状態を維持
      return true;
    }
    try {
      if (!audioCtx) {
        audioCtx = new AudioCtxCtor();
        masterGain = audioCtx.createGain();
        masterGain.connect(audioCtx.destination);
      }
      if (typeof audioCtx.resume === 'function' && audioCtx.state === 'suspended') {
        const rp = audioCtx.resume();
        if (rp && typeof rp.catch === 'function') rp.catch(() => {});
      }
      applyLiveVolume();
      if (synthTimerId === null) {
        playOneSynthNote();
        synthTimerId = setInterval(() => {
          if (!shouldPlayNow() || mode !== 'synth') {
            stopSynthOnly();
            return;
          }
          playOneSynthNote();
        }, 1400);
      }
      return true;
    } catch (e) {
      stopSynthOnly();
      mode = 'synth';
      isPlaying = true;
      return true;
    }
  }

  function handleHtmlAudioFailure(seq) {
    fileFailed = true;
    stopHtmlAudioOnly();
    if (seq !== playbackSeq) return;
    if (shouldPlayNow()) {
      startSynthFallback();
      syncUI();
    } else {
      isPlaying = false;
      mode = 'idle';
      syncUI();
    }
  }

  function startFileOrFallback() {
    if (!shouldPlayNow()) {
      stopAllPlayback();
      return false;
    }
    if (fileFailed) {
      return startSynthFallback();
    }
    if (mode === 'file' && isPlaying && htmlAudio) {
      applyLiveVolume();
      return true;
    }
    const AudioCtor = (typeof Audio === 'function')
      ? Audio
      : ((typeof window !== 'undefined' && typeof window.Audio === 'function') ? window.Audio : null);
    if (!AudioCtor) {
      fileFailed = true;
      return startSynthFallback();
    }

    stopSynthOnly();
    const mySeq = ++playbackSeq;
    try {
      if (!htmlAudio) {
        htmlAudio = new AudioCtor(BGM_SOURCE_PATH);
        htmlAudio.loop = true;
        htmlAudio.preload = 'none';
        htmlAudio.onerror = () => { handleHtmlAudioFailure(mySeq); };
      }
      applyLiveVolume();
      mode = 'file';
      isPlaying = true;
      const playRet = (typeof htmlAudio.play === 'function') ? htmlAudio.play() : null;
      if (playRet && typeof playRet.then === 'function') {
        playRet.catch(() => { handleHtmlAudioFailure(mySeq); });
      }
      return true;
    } catch (e) {
      handleHtmlAudioFailure(mySeq);
      return isPlaying;
    }
  }

  function syncPlayback() {
    if (!shouldPlayNow()) {
      stopAllPlayback();
      syncUI();
      return false;
    }
    const ok = startFileOrFallback();
    syncUI();
    return ok;
  }

  function syncUI() {
    if (typeof document === 'undefined') return;
    const isAudible = Boolean(bgmEnabled && bgmVolume > 0);
    const icon = isAudible ? '🔊' : '🔇';
    const labelText = isAudible ? `🎵 BGM ON（音量 ${bgmVolume}%）` : '🔇 BGM OFF（ミュート中）';

    const miniBtn = document.getElementById('btn-bgm-mini');
    if (miniBtn) {
      miniBtn.textContent = icon;
      miniBtn.title = isAudible ? 'BGM ON（タップでミュート）' : 'BGM OFF（タップでON）';
      if (miniBtn.classList) miniBtn.classList.toggle('bgm-muted', !isAudible);
    }
    const titleBtn = document.getElementById('btn-title-bgm');
    if (titleBtn) {
      titleBtn.textContent = icon;
      titleBtn.title = isAudible ? 'BGM ON（タップでミュート）' : 'BGM OFF（タップでON）';
      if (titleBtn.classList) titleBtn.classList.toggle('bgm-muted', !isAudible);
    }
    const chk = document.getElementById('setting-bgm-enabled-toggle');
    if (chk) chk.checked = Boolean(bgmEnabled);
    const lbl = document.getElementById('bgm-toggle-label');
    if (lbl) lbl.textContent = labelText;
    const slider = document.getElementById('setting-bgm-volume');
    if (slider) slider.value = String(bgmVolume);
    const volVal = document.getElementById('setting-bgm-volume-val');
    if (volVal) volVal.textContent = `${bgmVolume}%`;
  }

  function getBgmEnabled() {
    return Boolean(bgmEnabled);
  }

  function setBgmEnabled(flag, opts = {}) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    bgmEnabled = Boolean(flag);
    safeStorage.setItem(BGM_ENABLED_STORAGE_KEY, bgmEnabled ? '1' : '0');
    if (o.fromUser) unlocked = true;
    syncPlayback();
    return bgmEnabled;
  }

  function getBgmVolume() {
    return bgmVolume;
  }

  function setBgmVolume(vol, opts = {}) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    bgmVolume = normalizeBgmVolume(vol);
    safeStorage.setItem(BGM_VOLUME_STORAGE_KEY, String(bgmVolume));
    if (o.fromUser) unlocked = true;
    if (bgmVolume === 0) {
      stopAllPlayback();
      syncUI();
    } else {
      syncPlayback();
    }
    return bgmVolume;
  }

  function toggleBgmMute() {
    unlocked = true;
    if (bgmEnabled && bgmVolume === 0) {
      bgmVolume = DEFAULT_BGM_VOLUME;
      safeStorage.setItem(BGM_VOLUME_STORAGE_KEY, String(bgmVolume));
      bgmEnabled = true;
    } else {
      bgmEnabled = !bgmEnabled;
    }
    safeStorage.setItem(BGM_ENABLED_STORAGE_KEY, bgmEnabled ? '1' : '0');
    syncPlayback();
    return bgmEnabled;
  }

  function unlockAndSync() {
    unlocked = true;
    backgroundPaused = (typeof document !== 'undefined' && Boolean(document.hidden));
    syncPlayback();
    return getAudioStatus();
  }

  function pauseForBackground() {
    backgroundPaused = true;
    stopAllPlayback();
    syncUI();
    return getAudioStatus();
  }

  function resumeFromBackground() {
    backgroundPaused = false;
    if (shouldPlayNow()) {
      syncPlayback();
    } else {
      syncUI();
    }
    return getAudioStatus();
  }

  function getAudioStatus() {
    return {
      unlocked,
      enabled: bgmEnabled,
      volume: bgmVolume,
      isPlaying,
      mode,
      backgroundPaused,
      fileFailed,
      sourcePath: BGM_SOURCE_PATH
    };
  }

  // 環境音の空フック（Step A：何もしない。将来、風・雨・水辺の環境音連動をここへ差し込む）
  function updateAmbience(_envSummary) {
    return false;
  }

  function playSe(key) {
    return { ok: false, noop: true, key: String(key || '') };
  }

  function reloadSettingsFromStorage() {
    bgmEnabled = parseBgmEnabled(safeStorage.getItem(BGM_ENABLED_STORAGE_KEY));
    bgmVolume = normalizeBgmVolume(safeStorage.getItem(BGM_VOLUME_STORAGE_KEY));
    syncPlayback();
    return getAudioStatus();
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) pauseForBackground();
      else resumeFromBackground();
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => { pauseForBackground(); });
  }

  const audioApi = Object.freeze({
    BGM_SOURCE_PATH,
    BGM_ENABLED_STORAGE_KEY,
    BGM_VOLUME_STORAGE_KEY,
    getBgmEnabled,
    setBgmEnabled,
    getBgmVolume,
    setBgmVolume,
    toggleBgmMute,
    unlockAndSync,
    pauseForBackground,
    resumeFromBackground,
    getAudioStatus,
    playSe,
    updateAmbience,
    syncUI,
    reloadSettingsFromStorage
  });
  window.IslandAudio = audioApi;
  syncUI();
})();
