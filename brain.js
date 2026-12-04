// ============================================================================
// 【コア①：第1段階 自律生活コア（裏5ゲージ・3層記憶コア・20種表現・5×5空間）】
// ・見た目（3D島・20種モーション・5×5体格）は維持し、裏側コアをシンプルに刷新
// ・裏5ゲージ（健康・空腹・水分・エネルギー・生活充実）
// ・ハイブリッド3層記憶（キャラ願い± ＋ 一時記憶5P ＋ 睡眠時長期記憶）
// ・病気／ケガ／トラウマ／お化け／世代交代／掘削／ダミー行動を完全廃止
// ============================================================================
const DEFAULT_EXPRESSIONS = [
  { key: 'normal',   icon: '🙂', label: '通常',           bulb: 0xfacc15, words: '立つ、待つ、見守る、落ち着く、通常' },
  { key: 'joy',      icon: '😆', label: '喜ぶ',           bulb: 0xf472b6, words: 'バンザイ、成功、リンゴ、食べた、飲んだ、嬉しい' },
  { key: 'anger',    icon: '😡', label: '怒る',           bulb: 0xef4444, words: '地団駄、悔しい、プンプン、怒る、不満' },
  { key: 'sad',      icon: '😭', label: '悲しむ',         bulb: 0x38bdf8, words: 'うなだれる、失敗、おなかすいた、のどかわいた、しょんぼり' },
  { key: 'fun',      icon: '🎵', label: '楽しむ',         bulb: 0x34d399, words: 'ダンス、鼻歌、ごきげん、ステップ、踊る、遊ぶ、散歩' },
  { key: 'fear',     icon: '😰', label: '怖がる',         bulb: 0x8b5cf6, words: '後ずさり、ビクビク、不安、慎重' },
  { key: 'shiver',   icon: '🥶', label: '震える',         bulb: 0x60a5fa, words: '寒い、ガタガタ、冷たい、足がすくむ' },
  { key: 'hot',      icon: '🥵', label: '暑がる',         bulb: 0xf97316, words: 'あおぐ、バテる、汗、熱い、疲れた' },
  { key: 'think',    icon: '💡', label: '考える',         bulb: 0xfef08a, words: 'ひらめく、悩む、作戦、腕組み、思考、迷う' },
  { key: 'surprise', icon: '😲', label: '驚く',           bulb: 0xf87171, words: 'びっくり、飛び上がる、発見、ハッとする' },
  { key: 'wave',     icon: '👋', label: '挨拶',           bulb: 0x4ade80, words: '手を振る、ヤッホー、呼ぶ、会話、交流、挨拶' },
  { key: 'sleep',    icon: '💤', label: '居眠り',         bulb: 0x94a3b8, words: '寝る、休憩、お昼寝、ひとやすみ、眠い' },
  { key: 'swing_v',  icon: '⛏️', label: '縦に振りかざす', bulb: 0xfb923c, words: '振る、叩く、合図、ジェスチャー', tool: false },
  { key: 'swing_h',  icon: '🧹', label: '横に払う・掃く', bulb: 0x2dd4bf, words: '払う、なでる、掃除、手を広げる', tool: false },
  { key: 'pickup',   icon: '🤲', label: '拾う・置く',     bulb: 0xa3e635, words: 'しゃがむ、拾う、飲む、水をすくう、調べる' },
  { key: 'carry',    icon: '📦', label: '持ち上げる',     bulb: 0xfbbf24, words: '持ち上げる、掲げる、運ぶ、見せる' },
  { key: 'push',     icon: '👐', label: '前に押す',       bulb: 0xf87171, words: '押す、触る、確かめる' },
  { key: 'run',      icon: '🏃', label: '走る・急ぐ',     bulb: 0x38bdf8, words: 'ダッシュ、急ぐ、運動、駆け足、走る' },
  { key: 'peek',     icon: '🔍', label: 'のぞき込む',     bulb: 0xc084fc, words: '見る、観察、キョロキョロ、探す' },
  { key: 'struggle', icon: '🌀', label: '模索・奮闘する', bulb: 0xf43f5e, words: '試行錯誤、挑戦、ジタバタ、工夫' }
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

let OBS_MODE = 'wild'; // 'wild' | 'rescue'
let AI_MEMORY = [];

function updateModeUI() {
  const btnApple = document.getElementById('fan-btn-apple');
  if (btnApple) {
    btnApple.style.display = (OBS_MODE === 'rescue') ? 'flex' : 'none';
  }
  const titleEl = document.getElementById('panel-header-title');
  if (titleEl) {
    const titles = {
      wild: '💭 1号機のきもち【第1段階・自律生活コア】',
      rescue: '🍎 1号機のきもち【おすそわけ観察モード】'
    };
    titleEl.innerText = titles[OBS_MODE] || titles.wild;
  }
}

function getCurrentDreamTitle() {
  const eff = getEffectiveParams();
  const entries = [
    { key: 'curiosity', title: '🧭 探検家・勇者', val: eff.curiosity ?? 50 },
    { key: 'cautionLimiter', title: '🎶 音楽家・アーティスト', val: eff.cautionLimiter ?? 50 },
    { key: 'logic', title: '👓 学者・発明家', val: eff.logic ?? 50 },
    { key: 'power', title: '🔨 たのもしい大工さん', val: eff.power ?? 50 },
    { key: 'eco', title: '🌷 優しいお花屋さん', val: eff.eco ?? 50 }
  ];
  entries.sort((a, b) => b.val - a.val);
  return `『${entries[0].title}』`;
}

function getExpressionSpec(key) {
  return DEFAULT_EXPRESSIONS.find(e => e.key === key) || DEFAULT_EXPRESSIONS[0];
}

function matchExpressionFromText(text, fallbackKey = 'normal') {
  if (!text) return fallbackKey;
  for (let i = 0; i < DEFAULT_EXPRESSIONS.length; i++) {
    const k = DEFAULT_EXPRESSIONS[i].key;
    const rawWords = CUSTOM_WORDS_MAP[k] || DEFAULT_EXPRESSIONS[i].words;
    const wordList = rawWords.split(/[、,，\s]+/).filter(Boolean);
    for (let w of wordList) {
      if (w.length >= 1 && text.includes(w)) return k;
    }
  }
  return fallbackKey;
}

function normalizeSizeKey(k) { return SIZE_SPECS[k] ? k : 'tiny'; }
function normalizeBodyKey(k) {
  if (BODY_SPECS[k]) return k;
  if (k === 'fat') return 'fat4';
  if (k === 'normal') return 'normal3';
  if (k === 'slim') return 'slim2';
  return 'slim1';
}

function escapeHtmlLite(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
  if (typeof firebase !== 'undefined') {
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    const db = firebase.firestore();
    firestoreDocRef = db.collection('lifecore_saves').doc('island_phase1_core_v1');
  }
} catch (e) {
  console.warn('Firebase init error:', e);
}

const safeStorage = {
  getItem(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  setItem(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  removeItem(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

// ============================================================================
// 【裏5ゲージコア（LifeCore）：判断材料専用・強制命令や死亡なし】
// ・health      : 健康（0〜100）
// ・hunger      : 空腹／満腹度（0〜100：高いほど満腹）
// ・thirst      : 水分（0〜100：高いほど潤い）
// ・vitality    : エネルギー／元気（0〜100）
// ・fulfillment : 生活充実（0〜100）
// ※表3枠UI（たいりょく・おなか・ごきげん）とは getState() および互換アクセサで接続
// ============================================================================
class LifeCore {
  constructor(save = null) {
    if (save && typeof save === 'object' && typeof save.health === 'number') {
      this.health      = save.health;
      this.hunger      = (typeof save.hunger === 'number') ? save.hunger : 100;
      this.thirst      = (typeof save.thirst === 'number') ? save.thirst : 100;
      this.vitality    = (typeof save.vitality === 'number') ? save.vitality : 100;
      this.fulfillment = (typeof save.fulfillment === 'number') ? save.fulfillment : 100;
    } else if (save && typeof save === 'object') {
      // 旧3ゲージデータからの安全な移行
      this.health      = 100;
      this.hunger      = (typeof save.energy === 'number') ? save.energy : 100;
      this.thirst      = 100;
      this.vitality    = (typeof save.stamina === 'number') ? save.stamina : 100;
      this.fulfillment = (typeof save.mental === 'number') ? save.mental : 100;
    } else {
      this.health = 100;
      this.hunger = 100;
      this.thirst = 100;
      this.vitality = 100;
      this.fulfillment = 100;
    }
    this.clamp();
  }

  // 旧コード互換アクセサ（Step 3〜5移行中も安全に連動）
  get stamina() { return this.vitality; }
  set stamina(v) { this.vitality = Number(v) || 0; }
  get energy() { return this.hunger; }
  set energy(v) { this.hunger = Number(v) || 0; }
  get mental() { return this.fulfillment; }
  set mental(v) { this.fulfillment = Number(v) || 0; }

  clamp() {
    this.health      = Math.max(0, Math.min(100, Math.round(this.health)));
    this.hunger      = Math.max(0, Math.min(100, Math.round(this.hunger)));
    this.thirst      = Math.max(0, Math.min(100, Math.round(this.thirst)));
    this.vitality    = Math.max(0, Math.min(100, Math.round(this.vitality)));
    this.fulfillment = Math.max(0, Math.min(100, Math.round(this.fulfillment)));
  }

  getFiveGauges() {
    this.clamp();
    return {
      health: this.health,
      hunger: this.hunger,
      thirst: this.thirst,
      vitality: this.vitality,
      fulfillment: this.fulfillment
    };
  }

  // 表3枠（たいりょく・おなか・ごきげん）＋裏5ゲージを返す（第1段階はDEADなし）
  getState() {
    this.clamp();
    return {
      health: this.health,
      hunger: this.hunger,
      thirst: this.thirst,
      vitality: this.vitality,
      fulfillment: this.fulfillment,
      stamina: Math.round((this.health + this.vitality) / 2),
      energy: Math.round((this.hunger + this.thirst) / 2),
      mental: this.fulfillment,
      mode: 'ALIVE'
    };
  }

  exportSave() {
    this.clamp();
    return {
      health: this.health,
      hunger: this.hunger,
      thirst: this.thirst,
      vitality: this.vitality,
      fulfillment: this.fulfillment
    };
  }
}

// ============================================================================
// 【ハイブリッド3層「心と記憶」コア管理（追加API通信ゼロ設計）】
// ① キャラ願い（ROBOT.params）
// ② 一時記憶（海馬・最大5ページ：ROBOT.diaryPages）
// ③ 長期記憶（大脳・固定コンパクト枠：ROBOT.longMemory、「寝る・休む」時のみ更新）
// ============================================================================
function createEmptyLongMemory() {
  return {
    goal: '',          // 今の目標（1行）
    personality: '',   // 育った個性・こだわり（1〜2行）
    learnings: [],     // 大事な体験と学び（最大4行）
    impressions: {}    // 他の住人への印象（相手名ごとに1行）
  };
}

function normalizeLongMemory(raw) {
  const base = createEmptyLongMemory();
  if (!raw || typeof raw !== 'object') return base;
  if (typeof raw.goal === 'string') base.goal = raw.goal.trim().slice(0, 80);
  if (typeof raw.personality === 'string') base.personality = raw.personality.trim().slice(0, 120);
  if (Array.isArray(raw.learnings)) {
    base.learnings = raw.learnings
      .map(s => String(s || '').trim().slice(0, 70))
      .filter(Boolean)
      .slice(-4);
  }
  if (raw.impressions && typeof raw.impressions === 'object') {
    Object.keys(raw.impressions).slice(0, 8).forEach(k => {
      const name = String(k || '').trim().slice(0, 24);
      const val = String(raw.impressions[k] || '').trim().slice(0, 70);
      if (name && val) base.impressions[name] = val;
    });
  }
  return base;
}

function addShortMemoryPage(turnNo, text) {
  if (!Array.isArray(ROBOT.diaryPages)) ROBOT.diaryPages = [];
  const tStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  ROBOT.diaryPages.push({
    turn: Number(turnNo) || 0,
    time: tStr,
    text: String(text || '').trim().slice(0, 160)
  });
  while (ROBOT.diaryPages.length > 5) ROBOT.diaryPages.shift();
}

function applyLongMemoryUpdate(updateObj) {
  if (!updateObj || typeof updateObj !== 'object') return false;
  if (!ROBOT.longMemory) ROBOT.longMemory = createEmptyLongMemory();
  const lm = ROBOT.longMemory;
  let updated = false;

  if (typeof updateObj.goal === 'string' && updateObj.goal.trim() && updateObj.goal.trim().toLowerCase() !== 'none') {
    lm.goal = updateObj.goal.trim().slice(0, 80);
    updated = true;
  }
  if (typeof updateObj.personality === 'string' && updateObj.personality.trim() && updateObj.personality.trim().toLowerCase() !== 'none') {
    lm.personality = updateObj.personality.trim().slice(0, 120);
    updated = true;
  }
  if (typeof updateObj.learning === 'string' && updateObj.learning.trim() && updateObj.learning.trim().toLowerCase() !== 'none') {
    const item = updateObj.learning.trim().slice(0, 70);
    if (!lm.learnings.includes(item)) {
      lm.learnings.push(item);
      while (lm.learnings.length > 4) lm.learnings.shift();
      updated = true;
    }
  } else if (Array.isArray(updateObj.learnings) && updateObj.learnings.length) {
    lm.learnings = updateObj.learnings
      .map(s => String(s || '').trim().slice(0, 70))
      .filter(s => s && s.toLowerCase() !== 'none')
      .slice(-4);
    updated = true;
  }
  if (updateObj.impressions && typeof updateObj.impressions === 'object') {
    Object.keys(updateObj.impressions).forEach(k => {
      const name = String(k || '').trim().slice(0, 24);
      const val = String(updateObj.impressions[k] || '').trim().slice(0, 70);
      if (name && val && val.toLowerCase() !== 'none') {
        lm.impressions[name] = val;
        updated = true;
      }
    });
  }
  ROBOT.longMemory = normalizeLongMemory(lm);
  return updated;
}

function formatLongMemoryForPrompt() {
  const lm = normalizeLongMemory(ROBOT.longMemory);
  const impKeys = Object.keys(lm.impressions);
  return [
    `・今の目標: ${lm.goal || 'まだ決めていない'}`,
    `・育った個性・こだわり: ${lm.personality || 'まだこれから育つ'}`,
    `・大事な体験と学び: ${lm.learnings.length ? lm.learnings.join(' / ') : 'まだない'}`,
    `・他の住人への印象: ${impKeys.length ? impKeys.map(k => `${k}=${lm.impressions[k]}`).join(' / ') : 'まだ交流していない'}`
  ].join('\n');
}

function formatFiveGaugesText() {
  const g = life.getFiveGauges();
  return `健康:${g.health}/100, 空腹(満腹度):${g.hunger}/100, 水分:${g.thirst}/100, エネルギー:${g.vitality}/100, 生活充実:${g.fulfillment}/100`;
}

// ============================================================================
// 【空間データ・5×5地形＆移動判定コア】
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
          for (let sy = 0; sy < 5; sy++) {
            for (let sx = 0; sx < 5; sx++) {
              for (let sz = 0; sz < 5; sz++) {
                if (!isWaterFacingOuterSubVoxel(x, z, lv, sx, sy, sz)) {
                  CHIP_MAP[ck][`${sx},${sy},${sz}`] = 1;
                } else {
                  delete CHIP_MAP[ck][`${sx},${sy},${sz}`];
                }
              }
            }
          }
        }
        HEIGHT_MAP[k] = 0;
      }
      for (let lv = AREA1_MIN_UNDER_LV; lv <= 0; lv++) {
        const ck = `${x},${z},${lv}`;
        if (!CHIP_MAP[ck]) continue;
        for (let sy = 0; sy < 5; sy++) {
          for (let sx = 0; sx < 5; sx++) {
            for (let sz = 0; sz < 5; sz++) {
              if (isWaterFacingOuterSubVoxel(x, z, lv, sx, sy, sz)) {
                delete CHIP_MAP[ck][`${sx},${sy},${sz}`];
              }
            }
          }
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
let BAG = ['apple', 'apple', 'water'];
let DIARY_LOGS = ['🌱 1日目：第1段階・自律生活コアでパステル島での暮らしが始まった！'];
let CAM_VISUAL_STYLE = safeStorage.getItem('cam_visual_style_v15') || 'hide';
let HEIGHT_MAP = {}, CHIP_MAP = {}, WATER_MAP = {};
let currentDiaryTab = 'base';

let ROBOT = {
  unitModel: 1,
  gen: 1,
  rigType: 'box',
  pos: { x: 0, z: 0, lv: 0, sx: 2, sz: 2 },
  rotY: Math.PI,
  speed: 3,
  sizeLevel: 'tiny',
  bodyType: 'slim1',
  posture: 'stand',
  emotion: 'normal',
  bulbEmotion: null,
  params: {
    curiosity: 50,
    cautionLimiter: 50,
    power: 50,
    eco: 50,
    logic: 50,
    loyalty: 50
  },
  expParams: {
    curiosity: 0,
    cautionLimiter: 0,
    power: 0,
    eco: 0,
    logic: 0
  },
  diaryPages: [],
  longMemory: createEmptyLongMemory(),
  // 互換用（第1段階では常にfalse・空）
  isInjured: false,
  isSick: false,
  ghostNear: false,
  traumas: []
};

// マイホーム初期配置（リンゴ2個＋湧き水スポット1か所）
let WORLD_ITEMS = [
  { type: 'apple', x: -1, z: 1 },
  { type: 'apple', x: 1, z: 0 },
  { type: 'water', x: -1, z: -1 }
];

// ============================================================================
// 【第1段階の自然消費・体験ポイント（強制命令・ケガ・病気・死亡なし）】
// ============================================================================
function addExpPoint(paramKey, basePts = 1) {
  if (!ROBOT.expParams) {
    ROBOT.expParams = { curiosity: 0, cautionLimiter: 0, power: 0, eco: 0, logic: 0 };
  }
  if (typeof ROBOT.expParams[paramKey] !== 'number') return;
  const mult = (life && life.fulfillment >= 70) ? 2 : 1;
  ROBOT.expParams[paramKey] = Math.min(100, ROBOT.expParams[paramKey] + basePts * mult);
}

function applyTurnVitalsAndConditions() {
  const b = life.getFiveGauges();

  life.hunger      = Math.max(0, life.hunger - 5);
  life.thirst      = Math.max(0, life.thirst - 6);
  life.vitality    = Math.max(0, life.vitality - 4);
  life.fulfillment = Math.max(0, life.fulfillment - 2);

  // 健康は生活バランスに応じて緩やかに変化（強制ペナルティなし）
  if (life.hunger <= 20 || life.thirst <= 20 || life.vitality <= 20) {
    life.health = Math.max(10, life.health - 2);
  } else if (life.hunger >= 60 && life.thirst >= 60 && life.vitality >= 50) {
    life.health = Math.min(100, life.health + 1);
  }
  life.clamp();
  const a = life.getFiveGauges();

  return {
    summary: `健康${b.health}→${a.health}, 空腹${b.hunger}→${a.hunger}, 水分${b.thirst}→${a.thirst}, 元気${b.vitality}→${a.vitality}, 充実${b.fulfillment}→${a.fulfillment}`
  };
}

function applyRobotBulbColor() {
  if (typeof sharedBulbMat !== 'undefined' && sharedBulbMat) {
    const key = ROBOT.bulbEmotion || ROBOT.emotion || 'normal';
    sharedBulbMat.color.setHex(getExpressionSpec(key).bulb);
  }
}

// 旧モジュール移行期用の安全スタブ（第1段階では発症させない）
function addTraumaById() { return false; }
function hasTrauma() { return false; }

function getEffectiveParams() {
  const base = ROBOT.params || { curiosity: 50, cautionLimiter: 50, power: 50, eco: 50, logic: 50, loyalty: 50 };
  const exp  = ROBOT.expParams || { curiosity: 0, cautionLimiter: 0, power: 0, eco: 0, logic: 0 };
  const eff = {
    curiosity: (base.curiosity ?? 50) + (exp.curiosity ?? 0),
    cautionLimiter: (base.cautionLimiter ?? 50) + (exp.cautionLimiter ?? 0),
    power: (base.power ?? 50) + (exp.power ?? 0),
    eco: (base.eco ?? 50) + (exp.eco ?? 0),
    logic: (base.logic ?? 50) + (exp.logic ?? 0),
    loyalty: 50
  };
  ['curiosity', 'cautionLimiter', 'power', 'eco', 'logic'].forEach(k => {
    eff[k] = Math.max(0, Math.min(100, Math.round(eff[k])));
  });
  return eff;
}

function clampCharSubPosForBodySize() {
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const maxOff = bSpec.wallOffsetSub ?? 0.65;
  const curSx = Number.isFinite(ROBOT.pos.sx) ? ROBOT.pos.sx : 2;
  const curSz = Number.isFinite(ROBOT.pos.sz) ? ROBOT.pos.sz : 2;
  ROBOT.pos.sx = Math.max(2 - maxOff, Math.min(2 + maxOff, curSx));
  ROBOT.pos.sz = Math.max(2 - maxOff, Math.min(2 + maxOff, curSz));
}

function carveCrawlTunnelBlock(gx, gz, lv, tunnelWidth = 3, tunnelHeight = 2) {
  const key = `${gx},${gz},${lv}`;
  if (!CHIP_MAP[key]) CHIP_MAP[key] = {};
  const startS = Math.floor((5 - tunnelWidth) / 2);
  const endS = startS + tunnelWidth - 1;
  for (let sy = 0; sy < tunnelHeight; sy++) {
    for (let sx = 0; sx < 5; sx++) {
      for (let sz = 0; sz < 5; sz++) {
        if (isWaterFacingOuterSubVoxel(gx, gz, lv, sx, sy, sz)) continue;
        if ((sx >= startS && sx <= endS) || (sz >= startS && sz <= endS)) {
          CHIP_MAP[key][`${sx},${sy},${sz}`] = 1;
        }
      }
    }
  }
}

function carveTopSubLayers(gx, gz, lv, remainingSubHeight) {
  const ck = `${gx},${gz},${lv}`;
  if (!CHIP_MAP[ck]) CHIP_MAP[ck] = {};
  for (let sy = remainingSubHeight; sy < 5; sy++) {
    for (let sx = 0; sx < 5; sx++) {
      for (let sz = 0; sz < 5; sz++) {
        if (!isWaterFacingOuterSubVoxel(gx, gz, lv, sx, sy, sz)) {
          CHIP_MAP[ck][`${sx},${sy},${sz}`] = 1;
        }
      }
    }
  }
}

function initDefaultSpaceCore() {
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) HEIGHT_MAP[`${x},${z}`] = 0;
  HEIGHT_MAP['1,2'] = 1;
  HEIGHT_MAP['0,0'] = 0;
  CHIP_MAP = {};
  WATER_MAP = {};
  enforceOuterWaterWallIntegrity();
}
initDefaultSpaceCore();

function applyLoadedWorldData(d) {
  if (!d || typeof d !== 'object') return;
  if (d.obsMode) {
    OBS_MODE = (d.obsMode === 'rescue') ? 'rescue' : 'wild';
    const obsSel = document.getElementById('setting-obs-mode');
    if (obsSel) obsSel.value = OBS_MODE;
  }
  if (Array.isArray(d.aiMemory)) AI_MEMORY = d.aiMemory;
  if (d.life) life = new LifeCore(d.life);
  if (d.customWords && typeof d.customWords === 'object') {
    DEFAULT_EXPRESSIONS.forEach(item => {
      if (typeof d.customWords[item.key] === 'string') {
        CUSTOM_WORDS_MAP[item.key] = d.customWords[item.key];
      }
    });
  }
  if (d.robot && d.robot.pos) {
    ROBOT.unitModel = Number(d.robot.unitModel) || 1;
    ROBOT.gen = 1;
    ROBOT.rigType = (d.robot.rigType === 'stick') ? 'stick' : 'box';
    ROBOT.pos.x = Number.isFinite(d.robot.pos.x) ? Math.max(-2, Math.min(2, d.robot.pos.x)) : 0;
    ROBOT.pos.z = Number.isFinite(d.robot.pos.z) ? Math.max(-2, Math.min(2, d.robot.pos.z)) : 0;
    ROBOT.pos.lv = Number.isFinite(d.robot.pos.lv) ? d.robot.pos.lv : (HEIGHT_MAP[`${ROBOT.pos.x},${ROBOT.pos.z}`] ?? 0);
    ROBOT.pos.sx = Number.isFinite(d.robot.pos.sx) ? d.robot.pos.sx : 2;
    ROBOT.pos.sz = Number.isFinite(d.robot.pos.sz) ? d.robot.pos.sz : 2;
    ROBOT.rotY = Number.isFinite(d.robot.rotY) ? d.robot.rotY : Math.PI;
    ROBOT.speed = Number(d.robot.speed) || 3;
    ROBOT.sizeLevel = normalizeSizeKey(d.robot.sizeLevel);
    ROBOT.bodyType = normalizeBodyKey(d.robot.bodyType);
    ROBOT.posture = d.robot.posture === 'crawl' ? 'crawl' : 'stand';
    ROBOT.emotion = POSE_TABLE[d.robot.emotion] ? d.robot.emotion : 'normal';
    ROBOT.bulbEmotion = POSE_TABLE[d.robot.bulbEmotion] ? d.robot.bulbEmotion : null;
    ROBOT.isInjured = false;
    ROBOT.isSick = false;
    ROBOT.ghostNear = false;
    ROBOT.traumas = [];
    if (Array.isArray(d.robot.diaryPages)) {
      ROBOT.diaryPages = d.robot.diaryPages.slice(-5);
    }
    ROBOT.longMemory = normalizeLongMemory(d.robot.longMemory);
    clampCharSubPosForBodySize();
    if (d.robot.params && typeof d.robot.params === 'object') {
      ['curiosity', 'cautionLimiter', 'power', 'eco', 'logic'].forEach(k => {
        if (typeof d.robot.params[k] === 'number') {
          ROBOT.params[k] = Math.max(0, Math.min(100, Math.round(d.robot.params[k])));
        }
      });
    }
    if (d.robot.expParams && typeof d.robot.expParams === 'object') {
      ['curiosity', 'cautionLimiter', 'power', 'eco', 'logic'].forEach(k => {
        if (typeof d.robot.expParams[k] === 'number') {
          ROBOT.expParams[k] = Math.max(0, Math.min(100, Math.round(d.robot.expParams[k])));
        }
      });
    }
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

  if (Array.isArray(d.items)) {
    WORLD_ITEMS = d.items.filter(it => it && (it.type === 'apple' || it.type === 'water'));
    if (!WORLD_ITEMS.some(it => it.type === 'water')) {
      WORLD_ITEMS.push({ type: 'water', x: -1, z: -1 });
    }
  }
  if (Array.isArray(d.bag)) {
    BAG = d.bag.filter(k => k === 'apple' || k === 'water').slice(0, 10);
  }
  if (Array.isArray(d.logs) && d.logs.length) DIARY_LOGS = d.logs;
  GAME_DAY = Math.max(1, Number(d.day) || 1);
  TIME_STEP = Math.max(0, Math.min(19, Number(d.time) || 0));
  if (d.lastMessage && typeof d.lastMessage === 'string') {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = d.lastMessage;
  }
  if (d.lastAction && typeof d.lastAction === 'string') {
    const actEl = document.getElementById('history-action');
    if (actEl) actEl.innerText = d.lastAction;
  }
  updateModeUI();
}

(function loadLocalWorldState() {
  try {
    const raw = safeStorage.getItem('island_phase1_core_v1') || safeStorage.getItem('island_spacecore_v15');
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
      safeStorage.setItem('island_phase1_core_v1', JSON.stringify(parsed));
      const obsSel = document.getElementById('setting-obs-mode');
      if (obsSel) obsSel.value = OBS_MODE;
      const sz = document.getElementById('setting-size-level');
      const bd = document.getElementById('setting-body-type');
      const sp = document.getElementById('setting-speed');
      if (sz) sz.value = ROBOT.sizeLevel;
      if (bd) bd.value = ROBOT.bodyType;
      if (sp) sp.value = String(ROBOT.speed || 3);
      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
      applyRobotBulbColor();
      if (typeof cameraDirty !== 'undefined') cameraDirty = true;
      if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      showToast('☁️ クラウドからデータを復元したよ');
    }
  } catch (e) {
    console.warn('Firestore load error:', e);
  }
}

function saveWorldState() {
  enforceOuterWaterWallIntegrity();
  const msgEl = document.getElementById('message-box');
  const actEl = document.getElementById('history-action');
  const payload = {
    obsMode: OBS_MODE,
    aiMemory: AI_MEMORY.slice(-20),
    life: life.exportSave(),
    robot: ROBOT,
    customWords: CUSTOM_WORDS_MAP,
    heightMap: HEIGHT_MAP,
    chipMap: CHIP_MAP,
    items: WORLD_ITEMS,
    bag: BAG,
    logs: DIARY_LOGS.slice(-50),
    day: GAME_DAY,
    time: TIME_STEP,
    lastMessage: msgEl ? msgEl.innerText : '',
    lastAction: actEl ? actEl.innerText : ''
  };
  const jsonStr = JSON.stringify(payload);
  safeStorage.setItem('island_phase1_core_v1', jsonStr);
  safeStorage.setItem('island_spacecore_v15', jsonStr);

  if (firestoreDocRef) {
    firestoreDocRef.set({
      stateJson: jsonStr,
      day: GAME_DAY,
      time: TIME_STEP,
      life: payload.life,
      lastMessage: payload.lastMessage,
      logs: payload.logs,
      updatedAt: Date.now()
    }).catch(e => {
      console.warn('Firestore save error:', e);
    });
  }
}

async function resetGameDirectly() {
  safeStorage.removeItem('island_phase1_core_v1');
  safeStorage.removeItem('island_spacecore_v15');
  safeStorage.removeItem('island_spacecore_v14');
  safeStorage.removeItem('rules_dig_state_v7_0_clean');
  if (firestoreDocRef) {
    try { await firestoreDocRef.delete(); } catch (e) {}
  }
  location.reload();
}

function getEffectiveClearanceSpecs() {
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  return {
    reqWidth: bSpec.reqWidth,
    subH: sSpec.subH,
    stairMax: sSpec.stairMax,
    standH: sSpec.standH,
    crawlH: sSpec.crawlH
  };
}

function getSurfaceSubUnitsForChar(gx, gz, reqWidth = 1, lvOverride = null) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) return -3;
  const topLv = HEIGHT_MAP[`${gx},${gz}`] ?? 0;
  const startLv = (lvOverride !== null && lvOverride < topLv) ? lvOverride : topLv;
  const startS = Math.floor((5 - reqWidth) / 2), endS = startS + reqWidth - 1;

  for (let lv = startLv; lv >= AREA1_MIN_UNDER_LV; lv--) {
    const chip = CHIP_MAP[`${gx},${gz},${lv}`];
    if (!chip) return lv * 5;
    for (let sy = 4; sy >= 0; sy--) {
      let hasFoothold = false;
      for (let sx = startS; sx <= endS; sx++) {
        for (let sz = startS; sz <= endS; sz++) {
          if (!chip[`${sx},${sy},${sz}`]) { hasFoothold = true; break; }
        }
        if (hasFoothold) break;
      }
      if (hasFoothold) return (lv - 1) * 5 + (sy + 1);
    }
  }
  return (AREA1_MIN_UNDER_LV - 1) * 5;
}

function getSurfaceYAt(gx, gz, lvOverride = null, reqWidth = 1) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) return -0.55;
  return getSurfaceSubUnitsForChar(gx, gz, reqWidth, lvOverride) * 0.20;
}

function getSurfaceSubUnits(gx, gz, lvOverride = null) {
  const eff = getEffectiveClearanceSpecs();
  return getSurfaceSubUnitsForChar(gx, gz, eff.reqWidth, lvOverride);
}

function evaluateBlockPassage(gx, gz, lv) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) return { openWidth: 5, openHeight: 5, hasCeiling: false };
  const topLv = HEIGHT_MAP[`${gx},${gz}`] ?? 0;
  if (lv >= topLv) return { openWidth: 5, openHeight: 5, hasCeiling: false };
  const blockLv = lv + 1;
  const chip = CHIP_MAP[`${gx},${gz},${blockLv}`];
  if (!chip) return { openWidth: 0, openHeight: 0, hasCeiling: true };

  let openHeight = 0, minWidthAtOpenLayers = 5;
  for (let sy = 0; sy < 5; sy++) {
    let carvedCount = 0;
    for (let sx = 0; sx < 5; sx++) for (let sz = 0; sz < 5; sz++) {
      if (chip[`${sx},${sy},${sz}`]) carvedCount++;
    }
    const approxWidth = Math.min(5, Math.floor(Math.sqrt(carvedCount)));
    if (approxWidth >= 1) {
      openHeight = sy + 1;
      minWidthAtOpenLayers = Math.min(minWidthAtOpenLayers, approxWidth);
    } else break;
  }
  const hasCeiling = (openHeight < 5) || (topLv > blockLv);
  return { openWidth: openHeight > 0 ? minWidthAtOpenLayers : 0, openHeight, hasCeiling };
}

function getSafePostureAt(gx, gz, lv) {
  if (gx < -2 || gx > 2 || gz < -2 || gz > 2) return 'stand';
  const eff = getEffectiveClearanceSpecs();
  const pass = evaluateBlockPassage(gx, gz, lv);
  if (pass.hasCeiling && pass.openHeight > 0 && pass.openHeight < eff.standH) {
    return 'crawl';
  }
  return 'stand';
}

function checkMoveAndPosture(gx, gz, curLv, dir) {
  const nx = gx + dir.dx, nz = gz + dir.dz;
  if (nx < -2 || nx > 2 || nz < -2 || nz > 2) {
    return { canMove: false, posture: ROBOT.posture, targetLv: curLv, reason: 'sea_edge', stepDiff: 0 };
  }
  const eff = getEffectiveClearanceSpecs();

  if (dir.isDiag) {
    const cornerA = evaluateBlockPassage(gx + dir.dx, gz, curLv);
    const cornerB = evaluateBlockPassage(gx, gz + dir.dz, curLv);
    const passA = (cornerA.openWidth >= eff.reqWidth) && (!cornerA.hasCeiling || cornerA.openHeight >= eff.crawlH);
    const passB = (cornerB.openWidth >= eff.reqWidth) && (!cornerB.hasCeiling || cornerB.openHeight >= eff.crawlH);
    if (!passA && !passB) {
      return { canMove: false, posture: ROBOT.posture, targetLv: curLv, reason: 'blocked_by_corner', stepDiff: 0 };
    }
  }

  const destTopLv = HEIGHT_MAP[`${nx},${nz}`] ?? 0;
  const curSubH = getSurfaceSubUnitsForChar(gx, gz, eff.reqWidth, curLv);
  const destSubH = getSurfaceSubUnitsForChar(nx, nz, eff.reqWidth, destTopLv);
  const diffSub = destSubH - curSubH;

  const safeDestPosture = getSafePostureAt(nx, nz, destTopLv);
  if (diffSub > 5) {
    return { canMove: false, posture: ROBOT.posture, targetLv: curLv, reason: 'too_high_step', stepDiff: diffSub };
  }
  return {
    canMove: true,
    posture: safeDestPosture,
    targetLv: destTopLv,
    reason: diffSub > 0 ? 'step_up' : (diffSub < 0 ? 'step_down' : 'open'),
    stepDiff: diffSub
  };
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
  const { x, z } = ROBOT.pos;
  if (x < -2 || x > 2 || z < -2 || z > 2) return -99;
  return Number.isFinite(ROBOT.pos.lv) ? ROBOT.pos.lv : (HEIGHT_MAP[`${x},${z}`] ?? 0);
}

function formatHeightText(lv) {
  if (lv === -99) return '海の白波';
  if (lv >= 1) return `地上${lv}段目`;
  if (lv === 0) return '島サーフェス(地上)';
  return `地下${Math.abs(lv)}層目`;
}

function getActiveBrainBadgeText() {
  const commOn = Boolean(window.AI_COMM_ENABLED);
  const hasKey = Boolean((safeStorage.getItem('api_groq') || '').trim());
  if (commOn && hasKey) return '🟪 Groq稼働中';
  if (commOn) return '⚠️ Groqキー未設定';
  return '⏸️ 通信OFF（停止中）';
}

function getStyleShortName() {
  if (CAM_VISUAL_STYLE === 'hide') return '観察窓くっきり';
  if (CAM_VISUAL_STYLE === 'glass_line') return '観察窓＋5×5線';
  return '観察窓ガラス';
}

// ============================================================================
// 【未接続時の安全停止（ダミー行動は一切行わない）】
// ※通常は ai_core.js が window.executeTurn を上書きしてGroq実通信を行う
// ============================================================================
async function executeTurn() {
  const actEl = document.getElementById('history-action');
  const msgEl = document.getElementById('message-box');
  if (actEl) actEl.innerText = '❌ 通信コア未接続（停止）';
  if (msgEl) msgEl.innerText = '❌ AI通信コア（ai_core.js）が未接続のため停止しました。ダミー行動は行いません。';
  showToast('❌ AI通信コア未接続のため停止しました');
}

// ============================================================================
// 📖 手帳・基本表現モーダル・クイック操作制御
// ============================================================================
function setTinySlimPreset() {
  ROBOT.sizeLevel = 'tiny';
  ROBOT.bodyType = 'slim1';
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  ROBOT.emotion = 'joy';
  ROBOT.bulbEmotion = null;
  clampCharSubPosForBodySize();
  const sz = document.getElementById('setting-size-level');
  const bd = document.getElementById('setting-body-type');
  if (sz) sz.value = 'tiny';
  if (bd) bd.value = 'slim1';
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  renderDiaryModal();
  showToast('🧚 極小(高1)×やせっちょ(幅1)に切り替えました');
}

function changeRobotSizeFromDiary(sizeKey) {
  if (!SIZE_SPECS[sizeKey]) return;
  ROBOT.sizeLevel = sizeKey;
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  clampCharSubPosForBodySize();
  const sz = document.getElementById('setting-size-level');
  if (sz) sz.value = sizeKey;
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  renderDiaryModal();
  const s = SIZE_SPECS[sizeKey];
  showToast(`📏 大きさを「${s.label}（分割${s.subH}ブロック高）」に変更`);
}

function changeRobotBodyFromDiary(bodyKey) {
  if (!BODY_SPECS[bodyKey]) return;
  ROBOT.bodyType = bodyKey;
  clampCharSubPosForBodySize();
  const bd = document.getElementById('setting-body-type');
  if (bd) bd.value = bodyKey;
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  renderDiaryModal();
  const b = BODY_SPECS[bodyKey];
  showToast(`🐛 太さを「${b.label}（分割${b.reqWidth}ブロック幅）」に変更`);
}

function switchDiaryParamTab(tabKey) {
  currentDiaryTab = (tabKey === 'hidden') ? 'hidden' : 'base';
  const tBase = document.getElementById('tab-diary-base');
  const tHid  = document.getElementById('tab-diary-hidden');
  const pBase = document.getElementById('diary-panel-base');
  const pHid  = document.getElementById('diary-panel-hidden');
  if (tBase) tBase.className = 'rig-tab-btn' + (currentDiaryTab === 'base' ? ' active' : '');
  if (tHid)  tHid.className  = 'rig-tab-btn' + (currentDiaryTab === 'hidden' ? ' active-danger' : '');
  if (pBase) pBase.style.display = (currentDiaryTab === 'base') ? 'flex' : 'none';
  if (pHid)  pHid.style.display  = (currentDiaryTab === 'hidden') ? 'flex' : 'none';
  renderDiaryModal();
}

function onParamSliderInput(paramKey, val) {
  const num = Math.max(0, Math.min(100, Number(val) || 0));
  if (!ROBOT.params) ROBOT.params = { curiosity: 50, cautionLimiter: 50, power: 50, eco: 50, logic: 50, loyalty: 50 };
  ROBOT.params[paramKey] = num;
  const valEl = document.getElementById(`val-param-${paramKey}`);
  const expVal = (ROBOT.expParams && typeof ROBOT.expParams[paramKey] === 'number') ? ROBOT.expParams[paramKey] : 0;
  if (valEl) valEl.innerText = `${num}+${expVal}`;
  const dreamEl = document.getElementById('diary-dream-title');
  if (dreamEl) dreamEl.innerText = getCurrentDreamTitle();
  updateHiddenParamsUI();
  saveWorldState();
}

function updateHiddenParamsUI() {
  const base = ROBOT.params || { curiosity: 50, cautionLimiter: 50, power: 50, eco: 50, logic: 50 };
  const exp  = ROBOT.expParams || { curiosity: 0, cautionLimiter: 0, power: 0, eco: 0, logic: 0 };
  const eff  = getEffectiveParams();
  ['curiosity', 'cautionLimiter', 'power', 'eco', 'logic'].forEach(k => {
    const bVal = base[k] ?? 50;
    const xVal = exp[k] ?? 0;
    const eVal = eff[k] ?? 50;
    const diff = eVal - bVal;
    const barEl = document.getElementById(`eff-bar-${k}`);
    const valEl = document.getElementById(`eff-val-${k}`);
    if (barEl) {
      barEl.style.width = `${eVal}%`;
      barEl.className = 'eff-bar-fill' + (diff > 0 ? ' up' : (diff < 0 ? ' down' : ''));
    }
    if (valEl) {
      valEl.innerHTML = diff > 0
        ? `${eVal} <span class="diff-plus">(体験+${xVal})</span>`
        : `${eVal} <span class="diff-zero">(体験+${xVal})</span>`;
    }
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
  const b = document.getElementById('tab-rig-box');
  const s = document.getElementById('tab-rig-stick');
  if (b) b.classList.toggle('active', tempRigType === 'box');
  if (s) s.classList.toggle('active', tempRigType === 'stick');
}

function selectTempExpressionRow(emoKey) {
  tempEmotionKey = emoKey;
  DEFAULT_EXPRESSIONS.forEach(item => {
    const row = document.getElementById(`expr-row-${item.key}`);
    if (row) row.classList.toggle('selected', item.key === tempEmotionKey);
  });
}

function renderExpressionModalList() {
  selectTempRigTab(tempRigType);
  const listEl = document.getElementById('expr-list-container');
  if (!listEl) return;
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
    rightInput.placeholder = 'AI連想ワード（カンマ区切り）';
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
  const topLv = HEIGHT_MAP[`${ROBOT.pos.x},${ROBOT.pos.z}`] ?? 0;
  ROBOT.pos.lv = topLv;
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, topLv);

  if (typeof manualCameraMode !== 'undefined' && manualCameraMode !== 'robot' && typeof activeCamera !== 'undefined' && typeof robotGroup !== 'undefined') {
    const dx = activeCamera.position.x - robotGroup.position.x;
    const dz = activeCamera.position.z - robotGroup.position.z;
    if (Math.hypot(dx, dz) > 0.1) ROBOT.rotY = Math.atan2(dx, dz);
  }

  const eSpec = getExpressionSpec(ROBOT.emotion);
  const rigLabel = ROBOT.rigType === 'stick' ? '🦴3D骨組み' : '🎲サイコロ箱型';
  const msgEl = document.getElementById('message-box');
  const actEl = document.getElementById('history-action');
  if (msgEl) msgEl.innerText = `✅【確定反映】${rigLabel} ×「${eSpec.icon}${eSpec.label}」を反映しました`;
  if (actEl) actEl.innerText = `🎭 表現確定：${eSpec.icon} ${eSpec.label}`;

  closeModal('modal-expressions');
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  showToast(`✅ ${rigLabel} ×「${eSpec.icon}${eSpec.label}」を反映`);
}

function cancelExpressionModal() {
  closeModal('modal-expressions');
  showToast('変更をキャンセルしました');
}

function cycleBodyAndCrawlTest() {
  const sizeOrder = ['tiny', 'small', 'medium', 'large', 'giant'];
  const bodyOrder = ['slim1', 'slim2', 'normal3', 'fat4', 'fat5'];
  const curIdx = sizeOrder.indexOf(ROBOT.sizeLevel);
  const nextIdx = (curIdx + 1) % sizeOrder.length;
  ROBOT.sizeLevel = sizeOrder[nextIdx];
  ROBOT.bodyType = bodyOrder[nextIdx];
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  clampCharSubPosForBodySize();

  const sSpec = SIZE_SPECS[ROBOT.sizeLevel];
  const bSpec = BODY_SPECS[ROBOT.bodyType];
  if (typeof manualCameraMode !== 'undefined' && manualCameraMode === 'robot' && typeof resetFpvToRobotFront === 'function') resetFpvToRobotFront();
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  showToast(`📏 ${sSpec.label}(高${sSpec.subH}) × ${bSpec.label}(幅${bSpec.reqWidth})`);
}

function closeFanMenu() {
  const fanWrapper = document.getElementById('fan-menu-wrapper');
  if (fanWrapper) fanWrapper.classList.remove('open');
}

function quickDropApple() {
  WORLD_ITEMS.push({ type: 'apple', x: ROBOT.pos.x, z: ROBOT.pos.z });
  if (BAG.length < 10) BAG.push('apple');
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  saveWorldState();
  closeFanMenu();
  showToast('🍎 リンゴを島と持ち物に追加しました');
}

function openModal(id) {
  if (typeof activePointers !== 'undefined') activePointers.clear();
  if (typeof isDragging !== 'undefined') isDragging = false;
  if (id === 'modal-diary') {
    renderDiaryModal();
  }
  if (id === 'modal-settings') {
    if (typeof window.switchSettingsTab === 'function') window.switchSettingsTab('chara');
    const obsSel = document.getElementById('setting-obs-mode');
    if (obsSel) obsSel.value = OBS_MODE;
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
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const eSpec = getExpressionSpec(ROBOT.emotion);
  const rigName = ROBOT.rigType === 'stick' ? '🦴3D骨組み' : '🎲サイコロ箱型';
  const g5 = life.getFiveGauges();

  const emoEl = document.getElementById('diary-emo-icon');
  const nameEl = document.getElementById('diary-robo-name');
  const heightEl = document.getElementById('diary-robo-height');
  const ruleEl = document.getElementById('diary-step-rule');
  if (emoEl) emoEl.innerText = eSpec.icon;
  if (nameEl) nameEl.innerText = `${ROBOT.unitModel}号機（${rigName}・${GAME_DAY}日目）`;
  if (heightEl) heightEl.innerText = `現在：${formatHeightText(getRobotHeightLevel())} / 高さ：${sSpec.label}(${sSpec.subH}) / 太さ：${bSpec.label}(${bSpec.reqWidth})`;
  if (ruleEl) ruleEl.innerText = `🧠 一時記憶(海馬:${(ROBOT.diaryPages || []).length}/5P) ＋ 睡眠時長期記憶`;

  // 裏5ゲージの正確な数値を反映
  const g5Map = {
    'g5-health': g5.health,
    'g5-hunger': g5.hunger,
    'g5-thirst': g5.thirst,
    'g5-energy': g5.vitality,
    'g5-fulfill': g5.fulfillment
  };
  Object.keys(g5Map).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerText = String(g5Map[id]);
  });

  const dreamEl = document.getElementById('diary-dream-title');
  if (dreamEl) dreamEl.innerText = getCurrentDreamTitle();

  const p = ROBOT.params || { curiosity: 50, cautionLimiter: 50, power: 50, eco: 50, logic: 50 };
  const exp = ROBOT.expParams || { curiosity: 0, cautionLimiter: 0, power: 0, eco: 0, logic: 0 };
  ['curiosity', 'cautionLimiter', 'power', 'eco', 'logic'].forEach(k => {
    const sl = document.getElementById(`param-${k}`);
    const vl = document.getElementById(`val-param-${k}`);
    if (sl) sl.value = p[k] ?? 50;
    if (vl) vl.innerText = `${p[k] ?? 50}+${exp[k] ?? 0}`;
  });

  // 長期記憶（大脳）の表示
  const lmBox = document.getElementById('diary-long-memory-box');
  if (lmBox) {
    const lm = normalizeLongMemory(ROBOT.longMemory);
    const impKeys = Object.keys(lm.impressions);
    const learnHtml = lm.learnings.length
      ? lm.learnings.map(s => `<div>・${escapeHtmlLite(s)}</div>`).join('')
      : '<div style="color:#64748b;">（まだありません。「寝る・休む」で定着します）</div>';
    const impHtml = impKeys.length
      ? impKeys.map(k => `<div>・<b>${escapeHtmlLite(k)}</b>：${escapeHtmlLite(lm.impressions[k])}</div>`).join('')
      : '<div style="color:#64748b;">（まだ交流していません）</div>';
    lmBox.innerHTML = `
      <div><strong>🎯 今の目標：</strong>${escapeHtmlLite(lm.goal || 'まだ未設定')}</div>
      <div><strong>✨ 育った個性・こだわり：</strong>${escapeHtmlLite(lm.personality || '体験を重ねると変化します')}</div>
      <div><strong>📌 大事な体験と学び（最大4件）：</strong>${learnHtml}</div>
      <div><strong>🧑‍🤝‍🧑 他の住人への印象：</strong>${impHtml}</div>
    `;
  }

  updateHiddenParamsUI();

  ['giant', 'large', 'medium', 'small', 'tiny'].forEach(k => {
    const chip = document.getElementById(`size-chip-${k}`);
    if (chip) chip.classList.toggle('active', ROBOT.sizeLevel === k);
  });
  ['fat5', 'fat4', 'normal3', 'slim2', 'slim1'].forEach(k => {
    const chip = document.getElementById(`body-chip-${k}`);
    if (chip) chip.classList.toggle('active', ROBOT.bodyType === k);
  });

  const grid = document.getElementById('bag-grid');
  if (grid) {
    grid.innerHTML = '';
    for (let i = 0; i < 10; i++) {
      const slot = document.createElement('div'), item = BAG[i];
      slot.className = 'bag-slot' + (item ? ' filled' : '');
      slot.innerText = item === 'apple' ? '🍎' : (item === 'water' ? '💧' : '');
      if (item) slot.onclick = () => useBagItem(i);
      grid.appendChild(slot);
    }
  }

  const pages = Array.isArray(ROBOT.diaryPages) ? ROBOT.diaryPages : [];
  const fivePageHtml = [
    `<div style="margin-bottom:4px;"><strong style="color:#92400e;">📖 一時記憶（海馬・${pages.length}/5ページ）</strong></div>`,
    pages.length === 0
      ? `<div style="color:#64748b;margin-bottom:6px;">（まだ白紙です。実通信成功時に直近5件が記録されます）</div>`
      : pages.map((p, idx) => `<div style="background:#fefce8;border-left:3px solid #eab308;padding:3px 6px;margin-bottom:3px;border-radius:4px;"><b>${idx + 1}P(${escapeHtmlLite(p.time || '')}):</b> ${escapeHtmlLite(p.text)}</div>`).join(''),
    `<hr style="border:0;border-top:1px dashed #cbd5e1;margin:5px 0;">`
  ].join('');

  const logsEl = document.getElementById('diary-logs');
  if (logsEl) {
    logsEl.innerHTML = fivePageHtml + DIARY_LOGS.slice().reverse().map(l => `<div>・${escapeHtmlLite(l)}</div>`).join('');
  }
}

function useBagItem(index) {
  const item = BAG[index];
  if (!item) return;
  if (item === 'apple') {
    BAG.splice(index, 1);
    life.hunger = Math.min(100, life.hunger + 45);
    life.fulfillment = Math.min(100, life.fulfillment + 8);
    addExpPoint('eco', 1);
    ROBOT.emotion = 'joy';
    showToast('🍎 リンゴを食べて空腹+45・充実+8');
  } else if (item === 'water') {
    BAG.splice(index, 1);
    life.thirst = Math.min(100, life.thirst + 50);
    life.health = Math.min(100, life.health + 5);
    addExpPoint('eco', 1);
    ROBOT.emotion = 'joy';
    showToast('💧 みずを飲んで水分+50・健康+5');
  }
  life.clamp();
  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
  applyRobotBulbColor();
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  saveWorldState();
  renderDiaryModal();
}

function saveSettings() {
  const obsSel = document.getElementById('setting-obs-mode');
  if (obsSel) {
    OBS_MODE = (obsSel.value === 'rescue') ? 'rescue' : 'wild';
    updateModeUI();
  }
  const camSel = document.getElementById('setting-cam-style');
  CAM_VISUAL_STYLE = (camSel && camSel.value) ? camSel.value : 'hide';
  safeStorage.setItem('cam_visual_style_v15', CAM_VISUAL_STYLE);

  const szSel = document.getElementById('setting-size-level');
  const bdSel = document.getElementById('setting-body-type');
  if (szSel) ROBOT.sizeLevel = normalizeSizeKey(szSel.value);
  if (bdSel) ROBOT.bodyType = normalizeBodyKey(bdSel.value);
  ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, getRobotHeightLevel());
  clampCharSubPosForBodySize();

  safeStorage.setItem('ai_type', 'groq');
  const groqInp = document.getElementById('setting-groq-key');
  if (groqInp && groqInp.value.trim()) {
    safeStorage.setItem('api_groq', groqInp.value.trim());
  }
  const spSel = document.getElementById('setting-speed');
  ROBOT.speed = (spSel ? Number(spSel.value) : 3) || 3;

  if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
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

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', updateModeUI);
} else {
  updateModeUI();
}
