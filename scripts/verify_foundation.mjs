#!/usr/bin/env node
// ============================================================================
// 箱庭AI（AIs-Island）Phase 1 土台ベース 常設回帰テスト
// 実行: node scripts/verify_foundation.mjs
// ・外部パッケージ不要（Node.js 標準モジュールのみ）
// ・全件 PASS で終了コード 0、1件でも FAIL で終了コード 1
// ・Phase 1（Step 1〜6）＋ Phase 1.5（優先度1〜3）回帰テスト一式
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const CORE_JS_FILES = [
  'voxel_world.js',
  'brain.js',
  'action_engine.js',
  'world.js',
  'ai_input.js',
  'ai_api.js',
  'ai_camera.js',
  'ai_core.js',
  'ai_monitor_ui.js'
];

// world.js は Three.js / WebGL 依存のため、構文検証＋純粋関数抽出で検証し、
// 残り8ファイルをブラウザ互換サンドボックスへロードして実動作を検証する
const HEADLESS_LOAD_FILES = [
  'voxel_world.js',
  'brain.js',
  'action_engine.js',
  'ai_input.js',
  'ai_api.js',
  'ai_camera.js',
  'ai_core.js',
  'ai_monitor_ui.js'
];

let passCount = 0;
let failCount = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passCount += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failCount += 1;
    const msg = err && err.stack ? err.stack : String(err);
    failures.push({ name, msg });
    console.error(`  FAIL  ${name}\n        ${err && err.message ? err.message : err}`);
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    passCount += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failCount += 1;
    const msg = err && err.stack ? err.stack : String(err);
    failures.push({ name, msg });
    console.error(`  FAIL  ${name}\n        ${err && err.message ? err.message : err}`);
  }
}

function createStorageStub() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); }
  };
}

function createElementStub(tag = 'div', id = '') {
  const attrs = new Map();
  const classes = new Set();
  const children = [];
  const el = {
    tagName: String(tag).toUpperCase(),
    id,
    value: '',
    checked: false,
    disabled: false,
    innerText: '',
    textContent: '',
    innerHTML: '',
    title: '',
    dataset: {},
    style: {},
    children,
    options: [],
    parentNode: null,
    classList: {
      add(...cs) { cs.forEach(c => classes.add(c)); },
      remove(...cs) { cs.forEach(c => classes.delete(c)); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) { classes.delete(c); return false; }
          classes.add(c); return true;
        }
        if (force) classes.add(c); else classes.delete(c);
        return Boolean(force);
      },
      contains(c) { return classes.has(c); }
    },
    setAttribute(k, v) { attrs.set(String(k), String(v)); },
    getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
    appendChild(child) {
      if (child) {
        child.parentNode = el;
        children.push(child);
        if (child.tagName === 'OPTION') el.options.push(child);
      }
      return child;
    },
    insertBefore(child, ref) {
      if (child) {
        child.parentNode = el;
        const idx = children.indexOf(ref);
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
      }
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {},
    click() {},
    getContext() {
      return {
        clearRect() {}, fillRect() {}, strokeRect() {},
        beginPath() {}, arc() {}, fill() {}, stroke() {},
        fillText() {}, strokeText() {}, ellipse() {},
        createRadialGradient() { return { addColorStop() {} }; },
        createLinearGradient() { return { addColorStop() {} }; }
      };
    }
  };
  return el;
}

function createHeadlessSandbox() {
  const localStorage = createStorageStub();
  const elements = new Map();
  const document = {
    body: createElementStub('body'),
    head: createElementStub('head'),
    getElementById(id) {
      const key = String(id);
      if (!elements.has(key)) elements.set(key, createElementStub('div', key));
      return elements.get(key);
    },
    createElement(tag) { return createElementStub(tag); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };

  const sandbox = {
    console,
    Math, Date, JSON, Array, Object, Number, String, Boolean, RegExp, Error, TypeError,
    Set, Map, Promise, Float32Array, Int32Array, Uint8Array, AbortController,
    parseInt, parseFloat, isNaN, isFinite,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    navigator: { userAgent: 'node-verify', clipboard: null },
    performance: { now: () => Date.now() },
    location: { reload() {} },
    localStorage,
    document,
    addEventListener() {},
    removeEventListener() {},
    showToast() {},
    updateEnvironmentAndUI() {},
    rebuildTerrainAndItems() {},
    syncRobot3DPosition() {},
    applyRobotBulbColor() {},
    updateCommandAuditPanel() {},
    updateReachableRangeVisual() {},
    updateDebugManualPadStatus() {},
    renderDiary() {},
    openModal() {},
    closeModal() {},
    closeFanMenu() {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  for (const file of HEADLESS_LOAD_FILES) {
    const fullPath = path.join(REPO_ROOT, file);
    const code = fs.readFileSync(fullPath, 'utf8');
    vm.runInContext(code, ctx, { filename: file });
  }
  return ctx;
}

function getLex(ctx) {
  return vm.runInContext('({ life, ROBOT, SIZE_SPECS, BODY_SPECS, get GAME_DAY() { return GAME_DAY; }, set GAME_DAY(v) { GAME_DAY = v; }, get TIME_STEP() { return TIME_STEP; }, set TIME_STEP(v) { TIME_STEP = v; } })', ctx);
}

function resetSandboxWorld(ctx) {
  vm.runInContext(`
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
    if (typeof window.setWeatherKey === 'function') window.setWeatherKey('sunny');
    if (typeof window.setWindState === 'function') window.setWindState(1, null);
    if (typeof window.clearHazardState === 'function') window.clearHazardState({ resetAll: true });
    if (typeof window.clearLastWeatheringState === 'function') window.clearLastWeatheringState();
    if (typeof window.onMemoryModeChange === 'function') window.onMemoryModeChange('rolling');
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.pos = { x: 2, y: 0, z: 2 };
      ROBOT.rotY = 0;
      ROBOT.posture = 'stand';
      ROBOT.emotion = 'normal';
      ROBOT.sleepTurnsLeft = 0;
      ROBOT.isResting = false;
      ROBOT.insideBuildingId = null;
      ROBOT.carriedChest = null;
      ROBOT.longTermMemo = [];
      ROBOT.abilities = {
        hidden: { forage: 0, stamina: 0, craft: 0, recovery: 0 },
        wish: { forage: 0, stamina: 0, craft: 0, recovery: 0 }
      };
    }
    if (window.ActionEngine && typeof window.ActionEngine.resetState === 'function') {
      window.ActionEngine.resetState();
    }
    if (typeof window.closeTitleScreen === 'function') {
      window.closeTitleScreen({ flushWarning: false });
    }
    if (typeof window.resetNativeCompassState === 'function') {
      window.resetNativeCompassState();
    }
    if (typeof window !== 'undefined' && 'AndroidCompass' in window) {
      delete window.AndroidCompass;
    }
  `, ctx);
}

console.log('=== AIs-Island Foundation Regression Suite ===');

// ----------------------------------------------------------------------------
// 1. 構文チェック（主要9JSファイル）＆サンドボックス読込
// ----------------------------------------------------------------------------
console.log('\n[1] 構文チェック・VMロード');

for (const file of CORE_JS_FILES) {
  test(`構文チェック: ${file}`, () => {
    const fullPath = path.join(REPO_ROOT, file);
    const code = fs.readFileSync(fullPath, 'utf8');
    new vm.Script(code, { filename: file });
  });
}

let ctx = null;
test('主要8JSファイルのVMロードと公開窓口確認', () => {
  ctx = createHeadlessSandbox();
  assert.ok(ctx.VoxelWorld, 'VoxelWorld が公開されていること');
  assert.ok(ctx.ActionEngine, 'ActionEngine が公開されていること');
  assert.ok(ctx.AI_SYS && ctx.AI_SYS.input && ctx.AI_SYS.api && ctx.AI_SYS.core, 'AI_SYS が公開されていること');
  assert.equal(typeof ctx.getEnvironmentState, 'function', 'getEnvironmentState が公開されていること');
  assert.equal(typeof ctx.getBodyPhysiqueState, 'function', 'getBodyPhysiqueState が公開されていること');
});

if (!ctx) {
  for (const f of failures) {
    console.error(`\n--- FAIL DETAIL: ${f.name} ---\n${f.msg}`);
  }
  console.error('\nVMロードに失敗したため後続テストを中断します。');
  process.exit(1);
}

// ----------------------------------------------------------------------------
// 2. Step 1〜2（環境・24時間時計・日跨ぎ・植物育成5段階）
// ----------------------------------------------------------------------------
console.log('\n[2] Step 1〜2: 環境5段階・24T時計・日跨ぎ・植物育成');

test('24ターン時計（hour 0〜23 全網羅・START_HOUR=6・5時間帯）', () => {
  assert.equal(ctx.CALENDAR_CONFIG.TURNS_PER_DAY, 24);
  assert.equal(ctx.CALENDAR_CONFIG.START_HOUR, 6);
  const seenHours = new Set();
  for (let step = 0; step < 24; step++) {
    const tp = ctx.getTimePeriodInfo(step);
    assert.equal(tp.hour, (6 + step) % 24);
    assert.equal(tp.clockText, `${tp.hour}:00`);
    assert.ok(tp.phaseIdx >= 0 && tp.phaseIdx <= 4);
    seenHours.add(tp.hour);
  }
  assert.equal(seenHours.size, 24, '0〜23時の24時間すべてが網羅されること');
  assert.equal(ctx.getTimePeriodInfo(0).phaseIdx, 0, 'step=0 は朝');
  assert.equal(ctx.getTimePeriodInfo(5).phaseIdx, 1, 'step=5 は昼');
  assert.equal(ctx.getTimePeriodInfo(10).phaseIdx, 2, 'step=10 は夕方');
  assert.equal(ctx.getTimePeriodInfo(13).phaseIdx, 3, 'step=13 は夜');
  assert.equal(ctx.getTimePeriodInfo(18).phaseIdx, 4, 'step=18 は深夜');
});

test('getEnvironmentState(): 温度1〜5・風1〜5の器と夜の冷え判定整合', () => {
  assert.deepEqual(Object.keys(ctx.TEMPERATURE_TIER_TABLE), ['1', '2', '3', '4', '5']);
  assert.deepEqual(Object.keys(ctx.WIND_TIER_TABLE), ['1', '2', '3', '4', '5']);

  const noonSpring = ctx.getEnvironmentState({ day: 1, step: 6, seasonKey: 'spring', weatherKey: 'sunny' });
  assert.equal(noonSpring.temperatureTier, 3);
  assert.equal(noonSpring.isCold, false);
  assert.equal(noonSpring.isHot, false);
  assert.equal(noonSpring.windTier, 1);
  assert.equal(noonSpring.windDir, null);

  const lateNightSpring = ctx.getEnvironmentState({ day: 1, step: 19, seasonKey: 'spring', weatherKey: 'rain' });
  assert.equal(lateNightSpring.temperatureTier, 2);
  assert.equal(lateNightSpring.isCold, true);
  assert.equal(lateNightSpring.isRain, true);

  const winterNight = ctx.getEnvironmentState({ day: 1, step: 15, seasonKey: 'winter', weatherKey: 'sunny' });
  assert.equal(winterNight.temperatureTier, 2);
  assert.equal(winterNight.isCold, true);
});

test('runDailyWorldUpdate() 単一窓口・カスタムフック・getPlantGrowthState() 整合', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  let hookPayload = null;
  const unreg = AE.registerDailyWorldUpdateHook((c) => { hookPayload = c; return 'ok'; }, 'verify_hook');
  const res = AE.runDailyWorldUpdate({ day: 2, prevDay: 1, deltaDays: 1, source: 'verify_test', skipExpCommit: true });
  unreg();

  assert.equal(res.day, 2);
  assert.equal(res.deltaDays, 1);
  assert.equal(res.natureSynced, true);
  assert.ok(hookPayload && hookPayload.day === 2 && hookPayload.source === 'verify_test');

  assert.deepEqual(Object.keys(AE.PLANT_GROWTH_STAGE_TABLE), ['1', '2', '3', '4', '5']);
  const apple = VW.natureObjects.find(n => n.typeId === 'apple_tree');
  const sakura = VW.natureObjects.find(n => n.typeId === 'sakura_tree');
  const wildflower = VW.natureObjects.find(n => n.typeId === 'wildflower_patch');
  const rock = VW.natureObjects.find(n => n.typeId === 'rock');

  assert.equal(AE.getPlantGrowthState(apple, { day: 1, month: 3 }).stage, 5, '初期実ありりんごは完熟(5)');
  assert.equal(AE.getPlantGrowthState(sakura, { day: 1, month: 4 }).stage, 5, '春の桜は5');
  assert.equal(AE.getPlantGrowthState(sakura, { day: 1, month: 8 }).stage, 3, '夏の桜は3');
  assert.equal(AE.getPlantGrowthState(wildflower, { day: 1, month: 12 }).stage, 2, '冬の野花は2');
  assert.equal(AE.getPlantGrowthState(rock, { day: 1, month: 3 }), null, '非植物は null');
  assert.equal(AE.getPlantGrowthState({ typeId: 'apple_tree', growthStage: 1 }).stage, 1, '明示 growthStage 優先');
});

// ----------------------------------------------------------------------------
// 3. Step 3（装備スロット・移動5段階・移動装備クラフト全経路）
// ----------------------------------------------------------------------------
console.log('\n[3] Step 3: 装備スロット・移動5段階・全経路メタ保持');

test('MOVE_TIER_TABLE (1〜5=5/10/15/20/25歩) と移動装備 craft→place→pickup→equip→export/import', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  assert.deepEqual(
    [1, 2, 3, 4, 5].map(t => AE.MOVE_TIER_TABLE[t].maxStep),
    [5, 10, 15, 20, 25]
  );
  assert.equal(AE.getMoveLimits().walkMaxStep, 5, '未装備の徒歩は Tier 1 (5歩)');

  // Tier 2 移動装備（繊維×2＋履物ねらい）
  AE.addBagItem('fiber', 2, 1);
  const craft2 = AE.executeAction({
    action: 'craft',
    dir: 'なし',
    n: 1,
    target: 'なし',
    craft: {
      name: 'わらじ',
      intent: '速く歩くための履物を作る',
      materials: ['fiber', 'fiber'],
      shape: 'shoe',
      color: '#d97706'
    },
    lifeObj: lex.life
  });
  assert.equal(craft2.ok, true, 'Tier 2 移動装備のクラフト成功');
  const craftedSlot = AE.state.bag.find(s => s && s.id === craft2.craftedItemId);
  assert.ok(craftedSlot, '持ち物に生成されていること');
  assert.equal(craftedSlot.equipSlot, 'mobility');
  assert.equal(craftedSlot.moveTier, 2);

  // place -> pickup でもメタ保持
  const placeRes = AE.executeAction({ action: 'place', dir: '前', n: 1, target: 'わらじ', lifeObj: lex.life });
  assert.equal(placeRes.ok, true, '移動装備の place 成功');
  const groundItem = VW.items.find(it => it && it.id === craft2.craftedItemId);
  assert.ok(groundItem && groundItem.equipSlot === 'mobility' && groundItem.moveTier === 2);

  const pickRes = AE.executeAction({ action: 'pickup', dir: '前', n: 1, target: 'わらじ', lifeObj: lex.life });
  assert.equal(pickRes.ok, true, '移動装備の pickup 成功');
  const pickedSlot = AE.state.bag.find(s => s && s.id === craft2.craftedItemId);
  assert.ok(pickedSlot && pickedSlot.equipSlot === 'mobility' && pickedSlot.moveTier === 2);

  // equip -> 10歩、export/import 後も維持、unequip -> 5歩
  const eqRes = AE.equipItem(pickedSlot.id);
  assert.equal(eqRes.ok, true);
  assert.equal(AE.getMoveLimits().walkMaxStep, 10, 'Tier 2 装着で10歩');

  const exported = AE.exportState();
  AE.resetState();
  assert.equal(AE.getMoveLimits().walkMaxStep, 5);
  AE.importState(exported);
  assert.equal(AE.getMoveLimits().walkMaxStep, 10, 'export/import 後も Tier 2 (10歩) を維持');
  assert.equal(AE.getEquipmentState().mobility.moveTier, 2);

  const unEqRes = AE.unequipSlot('mobility');
  assert.equal(unEqRes.ok, true);
  assert.equal(AE.getMoveLimits().walkMaxStep, 5, '外すと5歩へ戻る');

  // Tier 3 移動装備（繊維×2＋大きな葉×1＝3個・異種2種・補強 cover）
  AE.addBagItem('fiber', 2, 1);
  AE.addBagItem('large_leaf', 1, 1);
  const craft3 = AE.executeAction({
    action: 'craft',
    dir: 'なし',
    n: 1,
    target: 'なし',
    craft: {
      name: '葉っぱの靴',
      intent: '遠くへ移動できる靴を作る',
      materials: ['fiber', 'fiber', 'large_leaf'],
      shape: 'shoe',
      color: '#16a34a'
    },
    lifeObj: lex.life
  });
  assert.equal(craft3.ok, true, 'Tier 3 移動装備のクラフト成功');
  const slot3 = AE.state.bag.find(s => s && s.id === craft3.craftedItemId);
  assert.equal(slot3.equipSlot, 'mobility');
  assert.equal(slot3.moveTier, 3);
  AE.equipItem(slot3.id);
  assert.equal(AE.getMoveLimits().walkMaxStep, 15, 'Tier 3 装着で15歩');
});

// ----------------------------------------------------------------------------
// 4. Step 4（耐久・劣化・修繕・分解＆半分リサイクル・3D暗転）
// ----------------------------------------------------------------------------
console.log('\n[4] Step 4: 耐久・劣化・修繕・分解＆半分リサイクル・3D暗転');

test('稼働スイッチONと移動装備消耗ペース（5歩以内不変・6歩以上 -1）', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;
  assert.equal(AE.CONST.STRUCTURE_DECAY_ENABLED, true);
  assert.equal(AE.CONST.TOOL_DURABILITY_ENABLED, true);

  AE.addBagItem('fiber', 2, 1);
  const c = AE.executeAction({
    action: 'craft', dir: 'なし', n: 1, target: 'なし',
    craft: { name: '草のわらじ', intent: '歩くための靴', materials: ['fiber', 'fiber'] },
    lifeObj: lex.life
  });
  AE.equipItem(c.craftedItemId);
  assert.equal(AE.getItemDurabilityState(AE.state.equipment.mobility).durability, 5);

  const r5 = AE.consumeEquippedMobilityDurability(5);
  assert.equal(r5.consumed, false, '5歩以内は消耗しない');
  assert.equal(AE.getItemDurabilityState(AE.state.equipment.mobility).durability, 5);

  const r6 = AE.consumeEquippedMobilityDurability(6);
  assert.equal(r6.consumed, true, '6歩以上は -1 消耗');
  assert.equal(AE.getItemDurabilityState(AE.state.equipment.mobility).durability, 4);
});

test('建築劣化→機能停止→修繕（余剰非消費・Lv/累計不変）＆装着中移動装備の修繕', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  // 建築（枝3個で Lv1 完成）
  AE.addBagItem('branch', 6, 1);
  const bRes = AE.executeAction({
    action: 'build', dir: '前', n: 1, target: 'なし',
    build: { name: '木のねどこ', intent: '眠るための寝床', style: 'bed', materials: ['branch', 'branch', 'branch'], color: '#a16207' },
    lifeObj: lex.life
  });
  assert.equal(bRes.ok, true);
  const stId = bRes.builtStructure.id;
  const stBefore = VW.getStructures().find(s => s.id === stId);
  assert.equal(stBefore.buildState, 'built');
  const maxDur = AE.getStructureConditionState(stBefore).maxDurability;

  // 日跨ぎ劣化で耐久0（機能停止）にする
  AE.applyDailyStructureDecay({ deltaDays: maxDur + 5, weatherKey: 'sunny' });
  const stBroken = VW.getStructures().find(s => s.id === stId);
  const condBroken = AE.getStructureConditionState(stBroken);
  assert.equal(condBroken.durability, 0);
  assert.equal(condBroken.isFunctional, false);
  assert.equal(condBroken.isDarkened, true);

  // 耐久0に対し素材3個を指定して修繕 → 1個で半分・2個で満タン、3個目（余剰）は非消費、Lv/累計不変、機能復帰
  const branchBefore = AE.countBagItem('branch');
  const investedBefore = stBroken.investedMaterials;
  const levelBefore = stBroken.durabilityTier;
  const repRes = AE.executeAction({
    action: 'build', dir: '前', n: 1, target: '木のねどこ',
    build: { name: '木のねどこ', intent: '修繕する', style: 'bed', materials: ['branch', 'branch', 'branch'] },
    lifeObj: lex.life
  });
  assert.equal(repRes.ok, true);
  assert.equal(AE.countBagItem('branch'), branchBefore - 2, '満タン到達後の余剰素材（3個目）は非消費');
  const stRepaired = VW.getStructures().find(s => s.id === stId);
  const condRepaired = AE.getStructureConditionState(stRepaired);
  assert.equal(condRepaired.durability, maxDur);
  assert.equal(condRepaired.isFunctional, true);
  assert.equal(condRepaired.isDarkened, false);
  assert.deepEqual(stRepaired.investedMaterials, investedBefore, '修繕で累計投入数は増えない');
  assert.equal(stRepaired.durabilityTier, levelBefore, '修繕でLvは変わらない');

  // 装着中移動装備の修繕（耐久3 → 5 全回復）
  AE.addBagItem('fiber', 3, 1);
  const mobCraft = AE.executeAction({
    action: 'craft', dir: 'なし', n: 1, target: 'なし',
    craft: { name: '縄ぐつ', intent: '歩く靴', materials: ['fiber', 'fiber'] },
    lifeObj: lex.life
  });
  AE.equipItem(mobCraft.craftedItemId);
  AE.state.equipment.mobility.durability = 3;
  const mobRep = AE.executeAction({
    action: 'craft', dir: 'なし', n: 1, target: '縄ぐつ',
    craft: { name: '縄ぐつ', intent: '修繕する', materials: [mobCraft.craftedItemId, 'fiber'] },
    lifeObj: lex.life
  });
  assert.equal(mobRep.ok, true, '装着中移動装備の修繕成功');
  assert.equal(AE.getItemDurabilityState(AE.state.equipment.mobility).durability, 5, '耐久5へ全回復');
});

test('分解＆半分リサイクル（ガード3種・満杯時足元ドロップ消失ゼロ・export/import巻き戻し）', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  // 1) 装着中移動装備の分解ガード
  AE.addBagItem('fiber', 2, 1);
  const mob = AE.executeAction({
    action: 'craft', dir: 'なし', n: 1, target: 'なし',
    craft: { name: 'くつ', intent: '歩く靴', materials: ['fiber', 'fiber'] },
    lifeObj: lex.life
  });
  AE.equipItem(mob.craftedItemId);
  const blockedEquipDecon = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: 'くつを分解', lifeObj: lex.life });
  assert.equal(blockedEquipDecon.ok, false, '装着中は分解ガード');

  // 外してから分解 → 半分(1個)回収
  AE.unequipSlot('mobility');
  const yMob = AE.getRecycleYield(AE.state.bag.find(s => s.id === mob.craftedItemId), 0.5);
  assert.equal(yMob.yieldCount, 1);
  const deconTool = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: 'くつを分解', lifeObj: lex.life });
  assert.equal(deconTool.ok, true);
  assert.equal(AE.countBagItem('fiber'), 1, '繊維1個リサイクル回収');

  // 2) 足場2段目積みガード＆上乗りガード＆満杯時足元ドロップ消失ゼロ
  resetSandboxWorld(ctx);
  const lex2 = getLex(ctx);
  AE.addBagItem('branch', 3, 1);
  AE.addBagItem('stone', 3, 1);
  const s1 = AE.executeAction({
    action: 'build', dir: '前', n: 1, target: 'なし',
    build: { name: '下のあしば', intent: '登れる足場', style: 'step', materials: ['branch', 'branch', 'branch'] },
    lifeObj: lex2.life
  });
  assert.equal(s1.ok, true);
  const baseSt = VW.getStructures().find(s => s.id === s1.builtStructure.id);
  // 上に2段目足場を直接配置して2段目ガードを確認
  VW.addStructure({
    name: '上のあしば',
    style: 'step',
    structureType: 'step',
    buildState: 'built',
    climbable: true,
    x: baseSt.x,
    y: baseSt.y + 1,
    z: baseSt.z,
    investedMaterials: 3,
    materialsUsed: ['stone', 'stone', 'stone']
  });
  const blockedStacked = AE.executeAction({ action: 'interact', dir: '前', n: 1, target: '下のあしばを分解', lifeObj: lex2.life });
  assert.equal(blockedStacked.ok, false, '上に別建築があるときは分解ガード');

  // 上のあしばを撤去し、キャラを上乗りさせて上乗りガードを確認
  const topSt = VW.getStructures().find(s => s.y === baseSt.y + 1);
  VW.removeStructure(topSt.id);
  lex2.ROBOT.pos = { x: baseSt.x, y: baseSt.y + 1, z: baseSt.z };
  const blockedStanding = AE.executeAction({ action: 'interact', dir: '下', n: 1, target: '下のあしばを分解', lifeObj: lex2.life });
  assert.equal(blockedStanding.ok, false, '上に乗っているときは分解ガード');

  // 降りて、巻き戻し用スナップショットを保存してから10枠満杯で分解 → 足元ドロップで消失ゼロ
  lex2.ROBOT.pos = { x: 2, y: 0, z: 2 };
  const vwSnap = VW.exportState();
  const aeSnap = AE.exportState();

  AE.state.bag = [];
  const fillerIds = ['soil', 'stone', 'apple', 'flower', 'grass', 'fiber', 'clay', 'driftwood', 'large_leaf', 'wood'];
  fillerIds.forEach(id => AE.addBagItem(id, 1, 1));
  assert.equal(AE.state.bag.length, 10, '持ち物10枠満杯');

  const groundBefore = VW.items.length;
  const deconFull = AE.executeAction({ action: 'interact', dir: '前', n: 1, target: '下のあしばを分解', lifeObj: lex2.life });
  assert.equal(deconFull.ok, true, '満杯時でも建築分解成功');
  assert.equal(VW.getStructures().some(s => s.id === baseSt.id), false, '建築物が撤去されていること');
  assert.ok(VW.items.length > groundBefore, '満杯時は足元へドロップされ消失ゼロ');

  // export/import 巻き戻しで復元
  VW.importState(vwSnap);
  AE.importState(aeSnap);
  assert.equal(VW.getStructures().some(s => s.id === baseSt.id), true, 'export/import で分解前へ復元');
});

test('world.js resolveStructureDisplayColor(): isDarkened で暗転/復帰', () => {
  const worldCode = fs.readFileSync(path.join(REPO_ROOT, 'world.js'), 'utf8');
  const m = worldCode.match(/function resolveStructureDisplayColor\([\s\S]*?\n\}/);
  assert.ok(m, 'world.js から resolveStructureDisplayColor を抽出できること');
  const fnCtx = vm.createContext({});
  vm.runInContext(m[0], fnCtx);
  const normal = fnCtx.resolveStructureDisplayColor('#c89d66', false);
  const dark = fnCtx.resolveStructureDisplayColor('#c89d66', true);
  assert.equal(normal, '#c89d66');
  assert.notEqual(dark, normal, 'isDarkened=true で暗転色に変わること');
  const luma = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
  };
  assert.ok(luma(dark) < luma(normal) * 0.6, '暗転色の輝度が明確に下がっていること');
});

// ----------------------------------------------------------------------------
// 5. Step 5（基本消費5段階）
// ----------------------------------------------------------------------------
console.log('\n[5] Step 5: 基本消費5段階（Tier 1 確定）');

test('BASE_DRAIN_TIER_TABLE (1〜5)・既定Tier 1 (-1)・不正値フォールバック・updateSixGaugesAndExp', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;

  assert.deepEqual(
    [1, 2, 3, 4, 5].map(t => AE.BASE_DRAIN_TIER_TABLE[t].totalDrain),
    [1, 2, 3, 4, 5]
  );
  assert.equal(AE.CONST.BASE_TURN_DRAIN, 1);
  assert.equal(AE.CONST.BASE_ACTION_DRAIN, 0);
  assert.equal(AE.getBaseTurnDrainAmount(), 1);
  for (const bad of [0, 6, -1, NaN, null, 'abc']) {
    assert.equal(AE.getBaseDrainSpec(bad).tier, 1, `不正値 ${String(bad)} は Tier 1 へフォールバック`);
  }

  // 晴れ・昼（冷えなし・雨なし）での通常行動消費が -1 であること
  lex.TIME_STEP = 6;
  ctx.setWeatherKey('sunny');
  lex.life.thirst = 100;
  lex.life.hunger = 100;
  lex.life.energy = 100;
  AE.updateSixGaugesAndExp(lex.life, { ok: true, action: 'posture', turnWeather: 'sunny', turnTimeStep: 6, turnSeasonKey: 'spring' });
  assert.equal(lex.life.thirst, 99);
  assert.equal(lex.life.hunger, 99);
  assert.equal(lex.life.energy, 99);
});

// ----------------------------------------------------------------------------
// 6. Step 6（旧機能仕分け・体格5段階）
// ----------------------------------------------------------------------------
console.log('\n[6] Step 6: 旧機能仕分け・体格5段階単一窓口');

test('旧施設OFF・経験スコアOFF・体格5段階テーブル共有＆ロック/アンロック/フォールバック', () => {
  const lex = getLex(ctx);
  assert.equal(ctx.VoxelWorld.isLegacyFacilitiesEnabled(), false);
  assert.equal(ctx.ActionEngine.isExpAndScoreEnabled(), false);

  // SIZE_SPECS / BODY_SPECS が 5段階テーブルと単一参照一致
  assert.equal(lex.SIZE_SPECS.tiny, ctx.BODY_HEIGHT_TIER_TABLE[1]);
  assert.equal(lex.SIZE_SPECS.small, ctx.BODY_HEIGHT_TIER_TABLE[2]);
  assert.equal(lex.SIZE_SPECS.medium, ctx.BODY_HEIGHT_TIER_TABLE[3]);
  assert.equal(lex.SIZE_SPECS.large, ctx.BODY_HEIGHT_TIER_TABLE[4]);
  assert.equal(lex.SIZE_SPECS.giant, ctx.BODY_HEIGHT_TIER_TABLE[5]);
  assert.equal(lex.BODY_SPECS.slim1, ctx.BODY_WIDTH_TIER_TABLE[1]);
  assert.equal(lex.BODY_SPECS.slim2, ctx.BODY_WIDTH_TIER_TABLE[2]);
  assert.equal(lex.BODY_SPECS.normal3, ctx.BODY_WIDTH_TIER_TABLE[3]);
  assert.equal(lex.BODY_SPECS.fat4, ctx.BODY_WIDTH_TIER_TABLE[4]);
  assert.equal(lex.BODY_SPECS.fat5, ctx.BODY_WIDTH_TIER_TABLE[5]);

  // 既定ロック（何を渡しても Tier 1×1）
  const locked = ctx.getBodyPhysiqueState({ sizeLevel: 'large', bodyType: 'fat5' });
  assert.equal(locked.heightTier, 1);
  assert.equal(locked.widthTier, 1);
  assert.equal(locked.sizeLevel, 'tiny');
  assert.equal(locked.bodyType, 'slim1');

  // unlock: true で全 5×5 (25通り)
  for (let h = 1; h <= 5; h++) {
    for (let w = 1; w <= 5; w++) {
      const p = ctx.getBodyPhysiqueState({ heightTier: h, widthTier: w, unlock: true });
      assert.equal(p.heightTier, h);
      assert.equal(p.widthTier, w);
    }
  }
  // 不正値フォールバック
  const badP = ctx.getBodyPhysiqueState({ sizeLevel: 'unknown', bodyType: 'chubby2', unlock: true });
  assert.equal(badP.heightTier, 1);
  assert.equal(badP.widthTier, 1);
});

// ----------------------------------------------------------------------------
// 7. 旧セーブ互換・ネタバレゼロ・3色監査（🔴0・🟡0）
// ----------------------------------------------------------------------------
console.log('\n[7] 旧セーブ互換・ネタバレゼロ・3色監査マトリクス');

test('旧セーブ（large/chubby2・耐久/装備/天気欠損・経験/宝石スコアあり）の安全正規化', () => {
  resetSandboxWorld(ctx);
  const legacyVw = ctx.VoxelWorld.exportState();
  legacyVw.structures = [
    { id: 's_old', code: 'S1', name: '古いかこい', style: 'shelter', x: 3, y: 0, z: 2 }
  ];
  ctx.applyLoadedWorldData({
    day: 3,
    time: 7,
    life: { health: 80, thirst: 75, hunger: 70, energy: 85, fulfillment: 60, expConfirmed: 120, expToday: 30 },
    robot: { pos: { x: 2, y: 0, z: 2 }, sizeLevel: 'large', bodyType: 'chubby2', emotion: 'normal', posture: 'stand' },
    actionState: {
      bag: [{ id: 'branch', count: 2 }],
      gemScore: 99,
      stage: 1
    },
    voxelWorld: legacyVw
  });

  const lex = getLex(ctx);
  assert.equal(lex.ROBOT.sizeLevel, 'tiny');
  assert.equal(lex.ROBOT.bodyType, 'slim1');
  assert.equal(ctx.getWeatherKey(), 'sunny', '天気欠損時は sunny 補完');
  assert.equal(ctx.ActionEngine.getMoveLimits().walkMaxStep, 5, '装備欠損時は Tier 1');
  const oldSt = ctx.VoxelWorld.getStructures().find(s => s.id === 's_old');
  assert.ok(oldSt && oldSt.buildState === 'built', '旧建築の buildState 欠損は built 補完');
  assert.equal(ctx.ActionEngine.getStructureConditionState(oldSt).isFunctional, true, '旧建築の耐久欠損は機能正常補完');
});

test('ネタバレゼロ検証: ai_input.js 出力に禁止語・内部数値・旧施設ワード非露出', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  AE.addBagItem('branch', 3, 1);
  AE.addBagItem('fiber', 2, 1);

  const payload = ctx.AI_SYS.input.buildPayload({ isMoving: false, capturePreview: false, useLogicalPos: true });
  const combined = `${payload.systemText || ''}\n${payload.promptText || ''}`;

  const forbiddenPatterns = [
    /\bTier\s*[1-5]\b/i,
    /RECOVERY_TIER|SLEEP_TIER|BASE_DRAIN|durabilityTier|conditionTier|gemScore/i,
    /水ボトル|おにぎり|交換所|保管庫|気球|宝石|経験値/,
    /\btiny\b|\bslim1\b|PHYSIQUE_LOCKED/
  ];
  for (const pat of forbiddenPatterns) {
    assert.equal(pat.test(combined), false, `禁止パターン ${pat} がプロンプトへ露出していないこと`);
  }
});

test('3色監査マトリクス（代表状態 × 記憶モード × 天気 × 時間帯）すべて 🔴0・🟡0', () => {
  const AE = ctx.ActionEngine;
  const scenarios = [
    {
      name: '初期素手',
      setup() { resetSandboxWorld(ctx); }
    },
    {
      name: '素材所持(craft/build可)',
      setup() {
        resetSandboxWorld(ctx);
        const lex = getLex(ctx);
        AE.addBagItem('branch', 3, 1);
        AE.addBagItem('fiber', 2, 1);
        AE.addBagItem('apple', 1, 1);
        lex.life.hunger = 70;
      }
    },
    {
      name: '建築隣接＋移動装備装着',
      setup() {
        resetSandboxWorld(ctx);
        const lex = getLex(ctx);
        AE.addBagItem('branch', 3, 1);
        AE.addBagItem('fiber', 2, 1);
        AE.executeAction({
          action: 'build', dir: '前', n: 1, target: 'なし',
          build: { name: 'かこい', intent: '雨よけのかこい', style: 'shelter', materials: ['branch', 'branch', 'branch'] },
          lifeObj: lex.life
        });
        const mob = AE.executeAction({
          action: 'craft', dir: 'なし', n: 1, target: 'なし',
          craft: { name: 'わらじ', intent: '歩く靴', materials: ['fiber', 'fiber'] },
          lifeObj: lex.life
        });
        AE.equipItem(mob.craftedItemId);
      }
    }
  ];

  const memoryModes = ['rolling', 'long_term'];
  const weathers = ['sunny', 'cloudy', 'rain'];
  const steps = [0, 6, 11, 15, 20]; // 朝・昼・夕方・夜・深夜

  let checkedCases = 0;
  for (const sc of scenarios) {
    sc.setup();
    const lex = getLex(ctx);
    for (const mm of memoryModes) {
      ctx.onMemoryModeChange(mm);
      for (const w of weathers) {
        ctx.setWeatherKey(w);
        for (const s of steps) {
          lex.TIME_STEP = s;
          const audit = AE.getCommandAuditData();
          assert.ok(audit && audit.counts, '監査データが取得できること');
          assert.equal(
            audit.counts.red,
            0,
            `🔴検出 [${sc.name} / ${mm} / ${w} / step=${s}]: ${JSON.stringify(audit.items.filter(i => i.status === 'red'))}`
          );
          assert.equal(
            audit.counts.yellow,
            0,
            `🟡検出 [${sc.name} / ${mm} / ${w} / step=${s}]: ${JSON.stringify(audit.items.filter(i => i.status === 'yellow'))}`
          );
          checkedCases += 1;
        }
      }
    }
  }
  assert.equal(checkedCases, scenarios.length * memoryModes.length * weathers.length * steps.length);
});

// ----------------------------------------------------------------------------
// 8. Phase 1.5 優先度2（saveVersion: 1・移行窓口・二重保存解消・破損復旧・容量安全弁）
// ----------------------------------------------------------------------------
console.log('\n[8] Phase 1.5 優先度2: セーブスキーマ・二重保存解消・破損復旧・容量安全弁');

test('saveWorldState(): saveVersion: 2 付与＆WORLD_SAVE_KEY 一本化＆旧別キー自動掃除', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const legacyKey = AE.CONST.STORAGE_KEY;
  ctx.localStorage.setItem(legacyKey, JSON.stringify({ bag: [{ id: 'stone', count: 1 }] }));
  assert.notEqual(ctx.localStorage.getItem(legacyKey), null, '事前状態: 旧別キーが存在');

  AE.addBagItem('branch', 2, 1);
  const ok = ctx.saveWorldState();
  assert.equal(ok, true, 'saveWorldState が true を返すこと');
  const raw = ctx.localStorage.getItem('ais_island_voxel_save_v4');
  assert.ok(raw, 'WORLD_SAVE_KEY へ保存されていること');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.saveVersion, 2, 'saveVersion: 2 が付与されていること');
  assert.ok(parsed.actionState && Array.isArray(parsed.actionState.bag), 'actionState が本体に含まれること');
  assert.equal(ctx.localStorage.getItem(legacyKey), null, '旧別キーが自動掃除されていること');

  // AE.saveState() 単独呼び出しでも旧別キーへ二重書込しないこと
  AE.saveState();
  assert.equal(ctx.localStorage.getItem(legacyKey), null, 'AE.saveState() で旧別キーが復活しないこと');
});

test('migrateWorldSaveData(): saveVersion なし旧セーブの v1 移行＆図鑑 version: 1 非干渉', () => {
  resetSandboxWorld(ctx);
  const dexKey = 'ai_island_invention_dex_v1';
  const dexBefore = JSON.stringify({
    version: 1,
    items: [{ key: 'run_x:craft:c1', kind: 'tool', name: '石おの', createdAt: 100, updatedAt: 100 }]
  });
  ctx.localStorage.setItem(dexKey, dexBefore);

  const migrated = ctx.migrateWorldSaveData({ day: 4, time: 2, weather: 'cloudy' });
  assert.ok(migrated && migrated.saveVersion === 2, 'saveVersion 欠損データが最新版(v2)へ移行されること');
  assert.equal(migrated.day, 4);
  assert.equal(ctx.migrateWorldSaveData(null), null);
  assert.equal(ctx.migrateWorldSaveData([1, 2, 3]), null);
  assert.equal(ctx.migrateWorldSaveData('bad'), null);

  // 図鑑ストア（version: 1）と完全に非干渉であること
  const dexAfter = JSON.parse(ctx.localStorage.getItem(dexKey));
  assert.equal(dexAfter.version, 1);
  assert.equal(dexAfter.items.length, 1);
});

test('旧別キー ais_island_action_state_v7 のみの旧セーブを AE.loadState() で救出・本体統合', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const legacyKey = AE.CONST.STORAGE_KEY;

  // WORLD_SAVE_KEY に actionState が無く、旧別キーにのみ持ち物がある状態を再現
  ctx.localStorage.removeItem('ais_island_voxel_save_v4');
  ctx.window._PENDING_LOADED_WORLD_DATA = null;
  ctx.localStorage.setItem(legacyKey, JSON.stringify({
    bag: [{ id: 'driftwood', count: 3, obtainedDay: 1 }],
    stage: 1
  }));

  AE.loadState();
  assert.equal(AE.countBagItem('driftwood'), 3, '旧別キーから持ち物が救出されていること');
  const mergedRaw = ctx.localStorage.getItem('ais_island_voxel_save_v4');
  assert.ok(mergedRaw, '救出後に WORLD_SAVE_KEY へ統合保存されていること');
  const merged = JSON.parse(mergedRaw);
  assert.equal(merged.saveVersion, 2);
  assert.equal(merged.actionState.bag.find(s => s.id === 'driftwood').count, 3);
  assert.equal(ctx.localStorage.getItem(legacyKey), null, '統合後に旧別キーが掃除されていること');
});

test('破損セーブ（不正JSON・配列・null）の検知・削除・初期起動・保留トースト1回表示', () => {
  const brokenCases = ['{broken-json', '[1,2,3]', 'null'];
  for (const rawBad of brokenCases) {
    resetSandboxWorld(ctx);
    ctx.safeStorage.clearPendingSaveWarning();
    ctx.localStorage.setItem('ais_island_voxel_save_v4', rawBad);

    const res = ctx.loadLocalWorldState();
    assert.equal(res.corrupted, true, `破損入力 ${rawBad} が破損検知されること`);
    assert.equal(ctx.localStorage.getItem('ais_island_voxel_save_v4'), null, '破損キーが削除されること');
    assert.ok(ctx.safeStorage.getPendingSaveWarning().length > 0, '保留トーストメッセージが設定されること');

    const toasts = [];
    const origShowToast = ctx.showToast;
    ctx.showToast = (m) => toasts.push(String(m));
    try {
      const flushed1 = ctx.flushPendingSaveWarningToast();
      const flushed2 = ctx.flushPendingSaveWarningToast();
      assert.equal(flushed1, true, '1回目で保留トーストが表示されること');
      assert.equal(flushed2, false, '2回目は重複表示しないこと');
      assert.equal(toasts.length, 1);
    } finally {
      ctx.showToast = origShowToast;
    }
  }
});

test('QuotaExceededError 安全弁: タイムマシン縮小→1回再試行成功 & 継続超過時の無限ループ防止＋警告', () => {
  resetSandboxWorld(ctx);
  const origSetItem = ctx.localStorage.setItem.bind(ctx.localStorage);
  const origShowToast = ctx.showToast;
  const toasts = [];
  ctx.showToast = (m) => toasts.push(String(m));
  ctx.safeStorage.resetQuotaWarnCooldown();

  try {
    // ケース1: タイムマシンを保存した状態で容量超過 → ハンドラがタイムマシンを削り、1回再試行で保存成功
    ctx.localStorage.setItem('ais_island_timemachine_v6', JSON.stringify({ history: [{ turnNo: 1 }, { turnNo: 2 }], redoStack: [] }));
    let failUntilTmShrunk = true;
    ctx.localStorage.setItem = (k, v) => {
      if (k === 'ais_island_voxel_save_v4' && failUntilTmShrunk) {
        if (ctx.localStorage.getItem('ais_island_timemachine_v6') !== null) {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        failUntilTmShrunk = false;
      }
      return origSetItem(k, v);
    };

    const recovered = ctx.saveWorldState();
    assert.equal(recovered, true, 'タイムマシン縮小後の1回再試行で保存成功すること');
    assert.equal(ctx.localStorage.getItem('ais_island_timemachine_v6'), null, 'タイムマシンが削除されて空きを作ったこと');

    // ケース2: 縮小後も常に QuotaExceededError → 無限ループせず false 返却＆警告発動（クールダウンで連打抑止）
    let attempts = 0;
    ctx.localStorage.setItem = (k, v) => {
      if (k === 'ais_island_voxel_save_v4') {
        attempts += 1;
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      return origSetItem(k, v);
    };

    toasts.length = 0;
    ctx.safeStorage.resetQuotaWarnCooldown();
    const failed1 = ctx.saveWorldState();
    assert.equal(failed1, false, '継続超過時は false を返すこと');
    assert.equal(attempts, 2, '初回＋1回再試行のみで無限ループしないこと');
    assert.equal(toasts.length, 1, '警告トーストが1回発動すること');

    const failed2 = ctx.saveWorldState();
    assert.equal(failed2, false);
    assert.equal(toasts.length, 1, 'クールダウン中は警告トーストを連打しないこと');
  } finally {
    ctx.localStorage.setItem = origSetItem;
    ctx.showToast = origShowToast;
  }
});

// ============================================================================
// [9] Phase 1.5 優先度3: 同期出口一本化・AI思考層分離・外部abort・世代ガード
// ============================================================================
console.log('\n[9] Phase 1.5 優先度3: 同期出口・AI未使用ターン確定・外部abort・世代ガード');

test('syncWorldAfterMutation(opts): 各オプションの呼び分けと既定値動作', () => {
  resetSandboxWorld(ctx);
  const calls = [];
  const savedHooks = {
    rebuildTerrainAndItems: ctx.rebuildTerrainAndItems,
    syncRobot3DPosition: ctx.syncRobot3DPosition,
    applyRobotBulbColor: ctx.applyRobotBulbColor,
    markCameraDirty: ctx.markCameraDirty,
    updateEnvironmentAndUI: ctx.updateEnvironmentAndUI,
    updateReachableRangeVisual: ctx.updateReachableRangeVisual,
    updateCommandAuditPanel: ctx.updateCommandAuditPanel,
    syncRobotBagUI: ctx.syncRobotBagUI,
    updateDebugManualPadStatus: ctx.updateDebugManualPadStatus
  };

  ctx.rebuildTerrainAndItems = () => calls.push('rebuildTerrain');
  ctx.syncRobot3DPosition = (imm) => calls.push(imm ? 'syncRobot:immediate' : 'syncRobot:smooth');
  ctx.applyRobotBulbColor = () => calls.push('syncBulb');
  ctx.markCameraDirty = () => calls.push('markCameraDirty');
  ctx.updateEnvironmentAndUI = () => calls.push('updateUI');
  ctx.updateReachableRangeVisual = () => calls.push('updateRange');
  ctx.updateCommandAuditPanel = () => calls.push('updateAudit');
  ctx.syncRobotBagUI = () => calls.push('syncBag');
  ctx.updateDebugManualPadStatus = () => calls.push('updateDebugPad');

  try {
    // ケース1: 全ON
    ctx.localStorage.removeItem('ais_island_voxel_save_v4');
    const r1 = ctx.syncWorldAfterMutation({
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
      save: true
    });
    assert.deepEqual(calls.slice(0, 9), [
      'rebuildTerrain', 'syncRobot:immediate', 'syncBulb', 'markCameraDirty',
      'updateUI', 'updateRange', 'updateAudit', 'syncBag', 'updateDebugPad'
    ]);
    assert.equal(r1.saved, true);
    assert.ok(ctx.localStorage.getItem('ais_island_voxel_save_v4'), 'save:true で保存されていること');

    // ケース2: 最小オプション（save:false / rebuildTerrain:false / updateUI:false）
    calls.length = 0;
    ctx.localStorage.removeItem('ais_island_voxel_save_v4');
    const r2 = ctx.syncWorldAfterMutation({
      rebuildTerrain: false,
      syncRobot: true,
      immediateRobot: false,
      updateUI: false,
      updateAudit: false,
      syncBag: false,
      save: false
    });
    assert.deepEqual(calls, ['syncRobot:smooth']);
    assert.equal(r2.saved, null);
    assert.equal(ctx.localStorage.getItem('ais_island_voxel_save_v4'), null, 'save:false で保存されないこと');
  } finally {
    Object.assign(ctx, savedHooks);
  }
});

await asyncTest('executeTurnDecision(): 通信OFF・APIキー未設定での正式ターン確定・最小補完・例外時ロック非固着', async () => {
  resetSandboxWorld(ctx);
  ctx.AICommCore.clearTimeMachine();
  ctx.AICommCore.setEnabled(false);
  ctx.safeStorage.removeItem('api_groq');

  const lex = getLex(ctx);
  const beforeStep = lex.TIME_STEP;
  const beforeEnergy = lex.life.energy;
  ctx.localStorage.removeItem('ais_island_voxel_save_v4');

  // 最小限の decision（thought/emotion/memo 省略）でも安全に正式確定できること
  const out = await ctx.AICommCore.executeTurnDecision({ action: 'posture', target: '観察' });
  assert.equal(out.ok, true, '通信OFF・APIキー未設定でもターン確定できること');
  assert.equal(lex.TIME_STEP, beforeStep + 1, '時計が1ターン進むこと');
  assert.ok(lex.life.energy < beforeEnergy, '6ゲージ基本消費が反映されること');
  assert.ok(ctx.localStorage.getItem('ais_island_voxel_save_v4'), 'saveWorldState が呼ばれていること');
  assert.equal(ctx.AICommCore.getTimeMachineStatus().historyCount, 1, 'タイムマシンへ1件記録されること');
  assert.equal(ctx.AICommCore.isTurnBusy(), false, '完了後にロックが解放されていること');
  assert.equal(ctx.document.getElementById('btn-action').disabled, false, 'ボタンが固着しないこと');

  // 未知・最小 decision（{ action: 'wait' }）でも落ちず、ロックが固着しないこと
  const outWait = await ctx.AICommCore.executeTurnDecision({ action: 'wait' }, { recordTimeMachine: false });
  assert.equal(outWait.ok, true);
  assert.equal(ctx.AICommCore.isTurnBusy(), false);
  assert.equal(ctx.AICommCore.getTimeMachineStatus().historyCount, 1, 'recordTimeMachine:false で増えないこと');

  // 物理実行で例外が起きても finally で確実にロック解放されること
  const origExec = ctx.ActionEngine.executeAction;
  ctx.ActionEngine.executeAction = () => { throw new Error('boom-test'); };
  try {
    let threw = false;
    try {
      await ctx.AICommCore.executeTurnDecision({ action: 'move', dir: '前' });
    } catch (e) {
      threw = true;
    }
    assert.equal(threw, true);
    assert.equal(ctx.AICommCore.isTurnBusy(), false, '例外発生後も isTurnBusy が解放されること');
    assert.equal(ctx.document.getElementById('btn-action').disabled, false, '例外発生後もボタンが復帰すること');
  } finally {
    ctx.ActionEngine.executeAction = origExec;
  }
});

await asyncTest('ai_api.js: abortActiveRequest 外部中断と28秒タイムアウトの分離＆HTTP 400再試行遮断', async () => {
  resetSandboxWorld(ctx);
  ctx.safeStorage.setItem('api_groq', 'test-key-dummy');
  const origFetch = ctx.fetch;
  const origSetTimeout = ctx.setTimeout;
  const origClearTimeout = ctx.clearTimeout;

  try {
    // ケース1: 通信待ち中に外部 abortActiveRequest → 即 { ok:false, aborted:true }
    let capturedSignal = null;
    ctx.fetch = (_url, init) => new Promise((_resolve, reject) => {
      capturedSignal = init.signal;
      init.signal.addEventListener('abort', () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

    const pAbort = ctx.AI_SYS.api.requestDecision({ systemText: 'sys', promptText: 'usr' });
    assert.equal(ctx.AI_SYS.api.isRequestActive(), true);
    const didAbort = ctx.AI_SYS.api.abortActiveRequest('テスト外部中断');
    assert.equal(didAbort, true);
    assert.equal(capturedSignal.aborted, true);
    const resAbort = await pAbort;
    assert.equal(resAbort.ok, false);
    assert.equal(resAbort.aborted, true, '外部中断は aborted: true になること');
    assert.match(resAbort.reason, /テスト外部中断/);

    // ケース2: 28秒タイムアウト発火 → aborted: false かつ理由に「タイムアウト」
    let timeoutCb = null;
    ctx.setTimeout = (cb) => { timeoutCb = cb; return 999; };
    ctx.clearTimeout = () => {};
    const pTimeout = ctx.AI_SYS.api.requestDecision({ systemText: 'sys', promptText: 'usr' });
    assert.equal(typeof timeoutCb, 'function');
    timeoutCb();
    const resTimeout = await pTimeout;
    assert.equal(resTimeout.ok, false);
    assert.equal(resTimeout.aborted, false, 'タイムアウトは外部中断と区別され aborted: false であること');
    assert.match(resTimeout.reason, /タイムアウト/);

    // ケース3: HTTP 400 返却の直後（json解析中）に外部中断 → 2回目フォールバック再試行を送らないこと
    ctx.setTimeout = origSetTimeout;
    ctx.clearTimeout = origClearTimeout;
    let fetchCount = 0;
    ctx.fetch = () => {
      fetchCount += 1;
      return Promise.resolve({
        ok: false,
        status: 400,
        json: async () => {
          ctx.AI_SYS.api.abortActiveRequest('400隙間中断');
          return { error: { message: 'bad request' } };
        }
      });
    };
    const res400 = await ctx.AI_SYS.api.requestDecision({ systemText: 'sys', promptText: 'usr' });
    assert.equal(fetchCount, 1, 'HTTP 400 直後の外部中断で2回目再試行を絶対に送らないこと');
    assert.equal(res400.ok, false);
    assert.equal(res400.aborted, true);
  } finally {
    ctx.fetch = origFetch;
    ctx.setTimeout = origSetTimeout;
    ctx.clearTimeout = origClearTimeout;
    ctx.safeStorage.removeItem('api_groq');
  }
});

await asyncTest('runTurn() 割り込み中断: 通信待ち・1.4秒待ち中の通信OFF/タイムマシン/初期化で即abort＆無汚染', async () => {
  resetSandboxWorld(ctx);
  ctx.AICommCore.clearTimeMachine();
  ctx.safeStorage.setItem('api_groq', 'test-key-dummy');
  const origFetch = ctx.fetch;
  const origSetTimeout = ctx.setTimeout;
  const origClearTimeout = ctx.clearTimeout;
  const lex = getLex(ctx);

  // まずタイムマシン戻し対象を1件作っておく
  await ctx.AICommCore.executeTurnDecision({ action: 'posture', target: '観察' });
  const savedAuditBefore = ctx.AICommCore.getLastTurnAudit().actionId;

  const makeControllableTimers = () => {
    let nextId = 1;
    const map = new Map();
    ctx.setTimeout = (cb, ms) => {
      const id = nextId++;
      map.set(id, { cb, ms });
      return id;
    };
    ctx.clearTimeout = (id) => { map.delete(id); };
    return map;
  };

  try {
    // サブケースA: 通信待ち中に通信OFF → 即abort・誤エラーなし・盤面不変・ボタン非固着
    makeControllableTimers();
    ctx.AICommCore.setEnabled(true);
    let sigA = null;
    ctx.fetch = (_u, init) => new Promise((_res, rej) => {
      sigA = init.signal;
      init.signal.addEventListener('abort', () => {
        const e = new Error('Aborted');
        e.name = 'AbortError';
        rej(e);
      });
    });
    const stepBeforeA = lex.TIME_STEP;
    const pA = ctx.AI_SYS.core.runTurn();
    assert.equal(ctx.AICommCore.isTurnBusy(), true);
    ctx.AICommCore.setEnabled(false);
    assert.equal(sigA.aborted, true, '通信OFFで即fetchがabortされること');
    assert.equal(ctx.AICommCore.isTurnBusy(), false, '通信OFF直後に同期でロック解放されること');
    assert.equal(ctx.document.getElementById('btn-action').disabled, false);
    await pA;
    assert.equal(lex.TIME_STEP, stepBeforeA, '盤面の時計が汚染されないこと');
    assert.equal(ctx.AICommCore.getLastTurnAudit().error, '', '中断で誤エラーが記録されないこと');
    assert.equal(ctx.AICommCore.getLastTurnAudit().actionId, savedAuditBefore);

    // サブケースB: 1.4秒思考宣言待ち中にタイムマシン戻し → 即中断・盤面汚染なし
    const timersB = makeControllableTimers();
    ctx.AICommCore.setEnabled(true);
    ctx.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: JSON.stringify({ action: 'move', dir: '前', n: 1, thought: 'まえへ' }) }, finish_reason: 'stop' }]
      })
    });
    const pB = ctx.AI_SYS.core.runTurn();
    // fetch 解決〜res.json()〜sleepInterruptible までのマイクロタスクを確実に流す
    for (let i = 0; i < 12; i++) await Promise.resolve();
    assert.ok(timersB.size > 0, '1.4秒思考宣言タイマーが登録されていること');
    const rew = ctx.AICommCore.rewindOneTurn();
    assert.equal(rew.ok, true, 'タイムマシン戻しが成功すること');
    assert.equal(ctx.AICommCore.isTurnBusy(), false);
    await pB;
    assert.equal(lex.TIME_STEP, 0, '1.4秒待ち中断後に移動が確定せず戻した状態が維持されること');

    // サブケースC: 通信待ち中に resetGameDirectly()（初期化）→ 先頭で即abort
    makeControllableTimers();
    ctx.AICommCore.setEnabled(true);
    let sigC = null;
    ctx.fetch = (_u, init) => new Promise((_res, rej) => {
      sigC = init.signal;
      init.signal.addEventListener('abort', () => {
        const e = new Error('Aborted');
        e.name = 'AbortError';
        rej(e);
      });
    });
    const pC = ctx.AI_SYS.core.runTurn();
    ctx.resetGameDirectly();
    assert.equal(sigC.aborted, true, '初期化リセットで進行中通信が即abortされること');
    assert.equal(ctx.AICommCore.isTurnBusy(), false);
    await pC;
  } finally {
    ctx.fetch = origFetch;
    ctx.setTimeout = origSetTimeout;
    ctx.clearTimeout = origClearTimeout;
    ctx.AICommCore.setEnabled(false);
    ctx.safeStorage.removeItem('api_groq');
  }
});

await asyncTest('排他制御と世代ガード: 多重起動抑止＆中断直後の次ターン実行時に旧finallyが新ロックを壊さないこと', async () => {
  resetSandboxWorld(ctx);
  ctx.AICommCore.clearTimeMachine();
  ctx.safeStorage.setItem('api_groq', 'test-key-dummy');
  const origFetch = ctx.fetch;

  try {
    // 1) 通信待ち中の多重起動（runTurn 2重・executeTurnDecision）が抑止されること
    ctx.AICommCore.setEnabled(true);
    let resolveOldFetch = null;
    let fetchCalls = 0;
    ctx.fetch = () => {
      fetchCalls += 1;
      return new Promise((resolve) => { resolveOldFetch = resolve; });
    };

    const p1 = ctx.AI_SYS.core.runTurn();
    const p1Dup = ctx.AI_SYS.core.runTurn();
    const busyManual = await ctx.AICommCore.executeTurnDecision({ action: 'posture', target: '観察' });
    await p1Dup;
    assert.equal(fetchCalls, 1, '通信待ち中の多重 runTurn が抑止されること');
    assert.equal(busyManual.ok, false);
    assert.equal(busyManual.busy, true, '通信待ち中の executeTurnDecision は busy で拒否されること');

    // 2) キャンセル直後に新しい通信ターンを開始 → 旧fetchが遅れて解決しても新世代ロックを絶対に解除しないこと
    ctx.AICommCore.cancelPendingTurnStages('世代切替テスト');
    assert.equal(ctx.AICommCore.isTurnBusy(), false);

    let resolveNewFetch = null;
    ctx.fetch = () => new Promise((resolve) => { resolveNewFetch = resolve; });
    const p2 = ctx.AI_SYS.core.runTurn();
    assert.equal(ctx.AICommCore.isTurnBusy(), true, '新世代ターンがロックを獲得していること');

    // 旧世代の fetch を遅れて解決させ、p1 の finally を通過させる
    resolveOldFetch({
      ok: true,
      status: 200,
      json: async () => ({
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: JSON.stringify({ action: 'posture', target: '観察', thought: '旧応答' }) } }]
      })
    });
    await p1;
    assert.equal(ctx.AICommCore.isTurnBusy(), true, '旧世代の finally が新世代の isTurnBusy を絶対に解除しないこと');
    assert.equal(ctx.document.getElementById('btn-action').disabled, true, '新世代実行中はボタン無効が維持されること');

    // 新世代をキャンセルして後片付け
    ctx.AICommCore.cancelPendingTurnStages('テスト終了');
    resolveNewFetch({ ok: false, status: 500, json: async () => ({}) });
    await p2;
    assert.equal(ctx.AICommCore.isTurnBusy(), false);
    assert.equal(ctx.document.getElementById('btn-action').disabled, false);
  } finally {
    ctx.fetch = origFetch;
    ctx.AICommCore.setEnabled(false);
    ctx.safeStorage.removeItem('api_groq');
  }
});

// ----------------------------------------------------------------------------
// [10] Step 7-1: 島の北単一窓口・空/太陽の表現5段階の器・24時間軌道＆天気減衰
// ----------------------------------------------------------------------------
console.log('\n[10] Step 7-1: 島の北単一窓口・空・太陽の表現 5段階の器＆24時間軌道');

test('ISLAND_CARDINAL_AXES / getIslandNorthVector() と ALL_DIRS の厳密一致（北=-Z/東=+X/南=+Z/西=-X）', () => {
  const axes = ctx.ISLAND_CARDINAL_AXES;
  assert.ok(axes && axes.N && axes.E && axes.S && axes.W, 'ISLAND_CARDINAL_AXES に N/E/S/W が定義されていること');

  const north = ctx.getIslandNorthVector();
  assert.deepEqual({ x: north.x, y: north.y, z: north.z, dx: north.dx, dz: north.dz }, { x: 0, y: 0, z: -1, dx: 0, dz: -1 });
  assert.equal(north.key, 'N');
  assert.equal(north.name, '北');

  const allDirs = vm.runInContext('ALL_DIRS', ctx);
  const byEn = Object.fromEntries(allDirs.map(d => [d.en, d]));
  const expected = [
    ['N', '北', 0, -1],
    ['E', '東', 1, 0],
    ['S', '南', 0, 1],
    ['W', '西', -1, 0]
  ];
  for (const [k, name, dx, dz] of expected) {
    assert.equal(axes[k].name, name);
    assert.equal(axes[k].dx, dx);
    assert.equal(axes[k].dz, dz);
    assert.equal(byEn[k].dx, axes[k].dx, `ALL_DIRS[${k}].dx が ISLAND_CARDINAL_AXES と一致すること`);
    assert.equal(byEn[k].dz, axes[k].dz, `ALL_DIRS[${k}].dz が ISLAND_CARDINAL_AXES と一致すること`);
    assert.equal(byEn[k].rot, axes[k].rot, `ALL_DIRS[${k}].rot が ISLAND_CARDINAL_AXES と一致すること`);
  }
});

test('SKY_VISUAL_TIER_TABLE(1〜5)・ai_sky_visual_tier_v1 保存/フォールバック・島セーブ＆タイムマシン非干渉', () => {
  resetSandboxWorld(ctx);
  const table = ctx.SKY_VISUAL_TIER_TABLE;
  assert.ok(table, 'SKY_VISUAL_TIER_TABLE が公開されていること');
  for (let t = 1; t <= 5; t++) {
    assert.ok(table[t], `Tier ${t} が定義されていること`);
    assert.equal(table[t].tier, t);
    assert.ok(typeof table[t].key === 'string' && table[t].key.length > 0);
    assert.ok(['toon', 'orbital', 'gradient', 'realistic'].includes(table[t].renderMode));
  }
  assert.equal(table[1].renderMode, 'toon');
  assert.equal(table[1].active, true);
  assert.equal(table[2].renderMode, 'orbital');
  assert.equal(table[2].active, true);
  assert.equal(table[3].renderMode, 'gradient');
  assert.equal(table[3].active, true);
  assert.equal(table[4].renderMode, 'realistic');
  assert.equal(table[4].active, true);
  assert.equal(table[5].active, true);
  assert.equal(table[5].fallbackTier, 4);
  assert.equal(table[5].renderMode, 'realistic');

  // 既定値と独立保存キー ai_sky_visual_tier_v1
  ctx.safeStorage.removeItem('ai_sky_visual_tier_v1');
  assert.equal(ctx.getSkyVisualTier(), 1, '未保存時は Tier 1 が既定値であること');

  // 正常保存・読込（1〜5）
  for (let t = 1; t <= 5; t++) {
    const res = ctx.setSkyVisualTier(t);
    assert.equal(res, t);
    assert.equal(ctx.safeStorage.getItem('ai_sky_visual_tier_v1'), String(t));
    assert.equal(ctx.getSkyVisualTier(), t);
  }

  // 不正値・範囲外の安全フォールバック（Tier 1）
  for (const bad of [0, -1, 6, 99, 1.5, 'abc', '', null, undefined, NaN]) {
    assert.equal(ctx.normalizeSkyVisualTier(bad), 1, `不正値 ${String(bad)} は Tier 1 へフォールバックすること`);
  }
  ctx.safeStorage.setItem('ai_sky_visual_tier_v1', '999');
  assert.equal(ctx.getSkyVisualTier(), 1, 'ストレージに範囲外値が入っていても Tier 1 へフォールバックすること');
  ctx.safeStorage.setItem('ai_sky_visual_tier_v1', 'broken');
  assert.equal(ctx.getSkyVisualTier(), 1, 'ストレージに不正文字列が入っていても Tier 1 へフォールバックすること');

  // 島セーブ本体 WORLD_SAVE_KEY とタイムマシンに非干渉であること
  const worldSaveKey = vm.runInContext('WORLD_SAVE_KEY', ctx);
  ctx.setSkyVisualTier(2);
  ctx.saveWorldState();
  const worldSaveBefore = ctx.safeStorage.getItem(worldSaveKey);
  assert.ok(worldSaveBefore, 'WORLD_SAVE_KEY にセーブが存在すること');
  const parsedSave = JSON.parse(worldSaveBefore);
  assert.equal(Object.prototype.hasOwnProperty.call(parsedSave, 'skyVisualTier'), false, 'WORLD_SAVE_KEY に skyVisualTier を混ぜないこと');

  ctx.AICommCore.clearTimeMachine();
  ctx.setSkyVisualTier(4);
  assert.equal(ctx.safeStorage.getItem(worldSaveKey), worldSaveBefore, 'setSkyVisualTier が WORLD_SAVE_KEY を書き換えないこと');
  assert.equal(ctx.getSkyVisualTier(), 4);

  // 後片付け
  ctx.setSkyVisualTier(1);
});

test('getSkyVisualState(opts): 24時間軌道（6:00東昇り・12:00南中・18:00西沈み・夜間月）・天気減衰・Tier 1〜5切替整合', () => {
  resetSandboxWorld(ctx);

  // 6:00 (step=0): 東(+X)から昇る
  const s6 = ctx.getSkyVisualState({ step: 0, weatherKey: 'sunny', visualTier: 2 });
  assert.equal(s6.hour, 6);
  assert.equal(s6.visualTier, 2);
  assert.equal(s6.renderMode, 'orbital');
  assert.equal(s6.sun.visible, true);
  assert.equal(s6.moon.visible, false);
  assert.ok(s6.sun.pos.x > 30, `6:00 は東(+X)に太陽があること (x=${s6.sun.pos.x})`);
  assert.ok(Math.abs(s6.sun.pos.z) < 0.01, `6:00 の Z はほぼ 0 であること (z=${s6.sun.pos.z})`);
  assert.equal(s6.sun.elevationDeg, 0);

  // 12:00 (step=6): 南中（X≈0, Y最大, Z>0 南寄り）
  const s12 = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 2 });
  assert.equal(s12.hour, 12);
  assert.equal(s12.sun.visible, true);
  assert.equal(s12.moon.visible, false);
  assert.ok(Math.abs(s12.sun.pos.x) < 0.01, `12:00 の X はほぼ 0 であること (x=${s12.sun.pos.x})`);
  assert.ok(s12.sun.pos.y > s6.sun.pos.y + 20, `12:00 は太陽が高く昇ること (y=${s12.sun.pos.y})`);
  assert.ok(s12.sun.pos.z > 10, `12:00 は南(+Z)へ傾いて南中すること (z=${s12.sun.pos.z})`);
  assert.ok(s12.sun.elevationDeg > 50);

  // 18:00 (step=12): 西(-X)へ沈む
  const s18 = ctx.getSkyVisualState({ step: 12, weatherKey: 'sunny', visualTier: 2 });
  assert.equal(s18.hour, 18);
  assert.equal(s18.sun.visible, true);
  assert.equal(s18.moon.visible, false);
  assert.ok(s18.sun.pos.x < -30, `18:00 は西(-X)に太陽があること (x=${s18.sun.pos.x})`);
  assert.ok(Math.abs(s18.sun.pos.z) < 0.01);

  // 夜間 0:00 (step=18): 太陽非表示・月表示（南中）
  const s0 = ctx.getSkyVisualState({ step: 18, weatherKey: 'sunny', visualTier: 2 });
  assert.equal(s0.hour, 0);
  assert.equal(s0.sun.visible, false);
  assert.equal(s0.sun.opacity, 0);
  assert.equal(s0.moon.visible, true);
  assert.equal(s0.moon.opacity, 1);
  assert.ok(s0.moon.pos.y > 20 && s0.moon.pos.z > 10, '0:00 の月は南空高くに表示されること');

  // 天気減衰（晴 > 曇 > 雨）
  const sCloud = ctx.getSkyVisualState({ step: 6, weatherKey: 'cloudy', visualTier: 2 });
  const sRain = ctx.getSkyVisualState({ step: 6, weatherKey: 'rain', visualTier: 2 });
  assert.ok(s12.sun.opacity > sCloud.sun.opacity && sCloud.sun.opacity > sRain.sun.opacity && sRain.sun.opacity > 0,
    `天気に応じて太陽透明度が減衰すること (sun=${s12.sun.opacity}, cloud=${sCloud.sun.opacity}, rain=${sRain.sun.opacity})`);
  assert.ok(s12.lighting.keyIntensity > sCloud.lighting.keyIntensity && sCloud.lighting.keyIntensity > sRain.lighting.keyIntensity,
    '天気に応じてキーライト強度が減衰すること');

  // Tier 1〜5 切替整合（Tier 1=toon, Tier 2=orbital, Tier 3=gradient, Tier 4=realistic, Tier 5=Tier 4フォールバック）
  const t1 = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 1 });
  assert.equal(t1.visualTier, 1);
  assert.equal(t1.effectiveTier, 1);
  assert.equal(t1.renderMode, 'toon');
  assert.notEqual(t1.skyHex, s12.skyHex, 'Tier 1 アニメ空と Tier 2 空色が区別されること');

  const t3 = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 3 });
  assert.equal(t3.visualTier, 3);
  assert.equal(t3.effectiveTier, 3);
  assert.equal(t3.renderMode, 'gradient');

  const t4 = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 4 });
  assert.equal(t4.visualTier, 4);
  assert.equal(t4.effectiveTier, 4);
  assert.equal(t4.renderMode, 'realistic');

  const t5 = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 5 });
  assert.equal(t5.visualTier, 5);
  assert.equal(t5.effectiveTier, 4);
  assert.equal(t5.renderMode, 'realistic');
  assert.equal(t5.isRealtimeFallback, true);
});

// ----------------------------------------------------------------------------
// [11] Step 7-2: Tier 3朝夕グラデ・Tier 4季節高度差＆星座・Tier 5フォールバック・独立トグル
// ----------------------------------------------------------------------------
console.log('\n[11] Step 7-2: Tier 3〜5実稼働・季節高度差＆星座・独立コンパス＆時刻トグル');

test('Tier 3 朝夕グラデ算出（朝夕ON・昼夜OFF/天気減衰）と Tier 4 季節太陽高度差（夏＞春秋＞冬）・夜間星座可視性', () => {
  resetSandboxWorld(ctx);

  // Tier 2 では朝夕グラデ OFF、Tier 3 では 6:00(朝焼け) / 18:00(夕焼け) ON、12:00(昼) / 0:00(深夜) OFF
  const t2Dawn = ctx.getSkyVisualState({ step: 0, weatherKey: 'sunny', visualTier: 2 });
  assert.equal(t2Dawn.horizonGradient.active, false);
  assert.equal(t2Dawn.horizonGradient.intensity, 0);

  const t3Dawn = ctx.getSkyVisualState({ step: 0, weatherKey: 'sunny', visualTier: 3 });
  const t3Dusk = ctx.getSkyVisualState({ step: 12, weatherKey: 'sunny', visualTier: 3 });
  const t3Noon = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 3 });
  const t3Mid = ctx.getSkyVisualState({ step: 18, weatherKey: 'sunny', visualTier: 3 });
  assert.equal(t3Dawn.horizonGradient.active, true);
  assert.equal(t3Dawn.horizonGradient.kind, 'dawn');
  assert.ok(t3Dawn.horizonGradient.intensity > 0.8);
  assert.equal(t3Dusk.horizonGradient.active, true);
  assert.equal(t3Dusk.horizonGradient.kind, 'dusk');
  assert.ok(t3Dusk.horizonGradient.intensity > 0.8);
  assert.equal(t3Noon.horizonGradient.active, false);
  assert.equal(t3Mid.horizonGradient.active, false);

  // 天気減衰（晴 > 曇 > 雨）
  const t3DawnCloud = ctx.getSkyVisualState({ step: 0, weatherKey: 'cloudy', visualTier: 3 });
  const t3DawnRain = ctx.getSkyVisualState({ step: 0, weatherKey: 'rain', visualTier: 3 });
  assert.ok(
    t3Dawn.horizonGradient.intensity > t3DawnCloud.horizonGradient.intensity
    && t3DawnCloud.horizonGradient.intensity > t3DawnRain.horizonGradient.intensity
    && t3DawnRain.horizonGradient.intensity > 0,
    '朝夕グラデ強度が天気に応じて減衰すること'
  );

  // Tier 4 季節太陽高度差（12:00南中：夏 ＞ 春＝秋 ＞ 冬）
  const summer12 = ctx.getSkyVisualState({ step: 6, seasonKey: 'summer', weatherKey: 'sunny', visualTier: 4 });
  const spring12 = ctx.getSkyVisualState({ step: 6, seasonKey: 'spring', weatherKey: 'sunny', visualTier: 4 });
  const autumn12 = ctx.getSkyVisualState({ step: 6, seasonKey: 'autumn', weatherKey: 'sunny', visualTier: 4 });
  const winter12 = ctx.getSkyVisualState({ step: 6, seasonKey: 'winter', weatherKey: 'sunny', visualTier: 4 });
  assert.equal(spring12.sun.elevationDeg, autumn12.sun.elevationDeg, '春と秋の南中高度が一致すること');
  assert.ok(
    summer12.sun.elevationDeg > spring12.sun.elevationDeg && spring12.sun.elevationDeg > winter12.sun.elevationDeg,
    `季節で南中高度が変わること (夏=${summer12.sun.elevationDeg}, 春=${spring12.sun.elevationDeg}, 冬=${winter12.sun.elevationDeg})`
  );
  assert.ok(summer12.sun.pos.y > spring12.sun.pos.y && spring12.sun.pos.y > winter12.sun.pos.y);

  // Tier 4 夜間星座ライン可視性（晴れ夜 > 曇り夜 > 雨夜 > 0、昼は0、北極星=-Z）
  const nightSun = ctx.getSkyVisualState({ step: 18, weatherKey: 'sunny', visualTier: 4 });
  const nightCloud = ctx.getSkyVisualState({ step: 18, weatherKey: 'cloudy', visualTier: 4 });
  const nightRain = ctx.getSkyVisualState({ step: 18, weatherKey: 'rain', visualTier: 4 });
  assert.equal(summer12.constellations.visible, false);
  assert.equal(summer12.constellations.opacity, 0);
  assert.equal(nightSun.constellations.visible, true);
  assert.ok(
    nightSun.constellations.opacity > nightCloud.constellations.opacity
    && nightCloud.constellations.opacity > nightRain.constellations.opacity
    && nightRain.constellations.opacity > 0,
    '星座ラインの透明度が 晴れ夜 > 曇り夜 > 雨夜 > 0 であること'
  );
  assert.deepEqual(
    { x: nightSun.constellations.northPoleDirection.x, z: nightSun.constellations.northPoleDirection.z },
    { x: 0, z: -1 },
    '北極星方向が北=-Zと一致すること'
  );
});

test('Tier 5 の Tier 4 相当安全フォールバック＆ゲーム時計（GAME_DAY/TIME_STEP/hour）非改変', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  lex.GAME_DAY = 3;
  lex.TIME_STEP = 18; // 0:00

  ctx.setSkyVisualTier(5);
  assert.equal(lex.GAME_DAY, 3, 'Tier 5 切替で GAME_DAY が変わらないこと');
  assert.equal(lex.TIME_STEP, 18, 'Tier 5 切替で TIME_STEP が変わらないこと');

  const t4 = ctx.getSkyVisualState({ step: 18, seasonKey: 'winter', weatherKey: 'sunny', visualTier: 4 });
  const t5 = ctx.getSkyVisualState({ step: 18, seasonKey: 'winter', weatherKey: 'sunny', visualTier: 5 });
  assert.equal(t5.visualTier, 5);
  assert.equal(t5.effectiveTier, 4);
  assert.equal(t5.isRealtimeFallback, true);
  assert.equal(t4.isRealtimeFallback, false);
  assert.equal(t5.hour, t4.hour);
  assert.equal(t5.skyHex, t4.skyHex);
  assert.equal(t5.seasonalTiltDeg, t4.seasonalTiltDeg);
  assert.equal(t5.constellations.opacity, t4.constellations.opacity);

  ctx.setSkyVisualTier(1);
});

test('コンパスリング・時刻併記の独立トグル保存/読込/不正値フォールバック・島セーブ非干渉・Tier 1〜5独立組み合わせ', () => {
  resetSandboxWorld(ctx);

  // 未保存時は既定 false
  ctx.safeStorage.removeItem('ai_compass_ring_enabled_v1');
  ctx.safeStorage.removeItem('ai_clock_display_enabled_v1');
  assert.equal(ctx.getCompassRingEnabled(), false);
  assert.equal(ctx.getClockDisplayEnabled(), false);

  // 不正値は安全に false フォールバック
  for (const bad of ['broken', 'yes', '2', '', null, undefined]) {
    ctx.safeStorage.setItem('ai_compass_ring_enabled_v1', bad == null ? '' : String(bad));
    ctx.safeStorage.setItem('ai_clock_display_enabled_v1', bad == null ? '' : String(bad));
    assert.equal(ctx.getCompassRingEnabled(), false);
    assert.equal(ctx.getClockDisplayEnabled(), false);
  }

  // 正常 ON/OFF 保存＆読込
  assert.equal(ctx.setCompassRingEnabled(true), true);
  assert.equal(ctx.getCompassRingEnabled(), true);
  assert.equal(ctx.safeStorage.getItem('ai_compass_ring_enabled_v1'), '1');

  assert.equal(ctx.setClockDisplayEnabled(true), true);
  assert.equal(ctx.getClockDisplayEnabled(), true);
  assert.equal(ctx.safeStorage.getItem('ai_clock_display_enabled_v1'), '1');

  // 島セーブ本体 WORLD_SAVE_KEY 非干渉
  const worldSaveKey = vm.runInContext('WORLD_SAVE_KEY', ctx);
  ctx.saveWorldState();
  const saveBefore = ctx.safeStorage.getItem(worldSaveKey);
  const parsed = JSON.parse(saveBefore);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'compassRingEnabled'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'clockDisplayEnabled'), false);

  ctx.setCompassRingEnabled(false);
  ctx.setClockDisplayEnabled(false);
  assert.equal(ctx.safeStorage.getItem(worldSaveKey), saveBefore, '独立トグル変更で WORLD_SAVE_KEY が書き換わらないこと');

  // 見た目 Tier 1〜5 と完全独立に任意組み合わせできること（例: Tier 1 + コンパスON + 時刻ON）
  ctx.setSkyVisualTier(1);
  ctx.setCompassRingEnabled(true);
  ctx.setClockDisplayEnabled(true);
  const combo1 = ctx.getSkyVisualState({ step: 0, weatherKey: 'sunny' });
  assert.equal(combo1.visualTier, 1);
  assert.equal(combo1.renderMode, 'toon');
  assert.equal(combo1.compassRingEnabled, true);
  assert.equal(combo1.clockDisplayEnabled, true);
  assert.equal(combo1.clockText, '6:00');

  ctx.setSkyVisualTier(4);
  ctx.setCompassRingEnabled(false);
  ctx.setClockDisplayEnabled(true);
  const combo2 = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny' });
  assert.equal(combo2.visualTier, 4);
  assert.equal(combo2.effectiveTier, 4);
  assert.equal(combo2.compassRingEnabled, false);
  assert.equal(combo2.clockDisplayEnabled, true);

  // 後片付け
  ctx.setSkyVisualTier(1);
  ctx.setCompassRingEnabled(false);
  ctx.setClockDisplayEnabled(false);
});

// ----------------------------------------------------------------------------
// 12. Step 8-1（四季・温度1〜5・風1〜5＆windDir・wear装備汎用化・耐久ポリシー）
// ----------------------------------------------------------------------------
console.log('\n[12] Step 8-1: 温度1〜5・風1〜5＆windDir・wear装備汎用化・耐久ポリシー');

test('TEMPERATURE/WIND 全5段階稼働・WIND_DIR_TABLE 8方位角度＆風下反転・1日目無風・旧セーブフォールバック', () => {
  resetSandboxWorld(ctx);
  for (let t = 1; t <= 5; t++) {
    assert.equal(ctx.TEMPERATURE_TIER_TABLE[t].active, true, `温度 Tier ${t} が active`);
    assert.equal(ctx.WIND_TIER_TABLE[t].active, true, `風 Tier ${t} が active`);
  }

  // 温度 1〜5 全段階到達確認
  assert.equal(ctx.getEnvironmentState({ day: 1, step: 19, seasonKey: 'winter', weatherKey: 'sunny', windTier: 1 }).temperatureTier, 1, '冬深夜＝極寒(1)');
  assert.equal(ctx.getEnvironmentState({ day: 1, step: 15, seasonKey: 'winter', weatherKey: 'sunny', windTier: 1 }).temperatureTier, 2, '冬夜＝寒い(2)');
  assert.equal(ctx.getEnvironmentState({ day: 1, step: 6, seasonKey: 'spring', weatherKey: 'sunny', windTier: 1 }).temperatureTier, 3, '春昼＝快適(3)');
  assert.equal(ctx.getEnvironmentState({ day: 1, step: 6, seasonKey: 'summer', weatherKey: 'cloudy', windTier: 2 }).temperatureTier, 4, '夏昼くもり＝暑い(4)');
  assert.equal(ctx.getEnvironmentState({ day: 1, step: 6, seasonKey: 'summer', weatherKey: 'sunny', windTier: 1 }).temperatureTier, 5, '夏昼晴れ無風＝猛暑(5)');

  // WIND_DIR_TABLE の8方位角度＆風下ベクトル反転一致（北=0°→風下+Z、東=90°→風下-X、南=180°→風下-Z、西=270°→風下+X）
  const expectedDirs = [
    ['N',  0,   0,  1],
    ['NE', 45,  -Math.SQRT1_2, Math.SQRT1_2],
    ['E',  90,  -1, 0],
    ['SE', 135, -Math.SQRT1_2, -Math.SQRT1_2],
    ['S',  180, 0,  -1],
    ['SW', 225, Math.SQRT1_2, -Math.SQRT1_2],
    ['W',  270, 1,  0],
    ['NW', 315, Math.SQRT1_2, Math.SQRT1_2]
  ];
  for (const [k, deg, dx, dz] of expectedDirs) {
    const entry = ctx.WIND_DIR_TABLE[k];
    assert.ok(entry, `WIND_DIR_TABLE.${k} が存在する`);
    assert.equal(entry.deg, deg, `${k} の角度が ${deg}°`);
    assert.ok(Math.abs(entry.vec.dx - dx) < 1e-6, `${k} 風下 dx 一致`);
    assert.ok(Math.abs(entry.vec.dz - dz) < 1e-6, `${k} 風下 dz 一致`);
    const env = ctx.getEnvironmentState({ day: 2, step: 6, seasonKey: 'spring', weatherKey: 'sunny', windTier: 3, windDir: k });
    assert.equal(env.windDir, k);
    assert.equal(env.windDeg, deg);
    assert.ok(Math.abs(env.windVec.dx - dx) < 1e-6);
    assert.ok(Math.abs(env.windVec.dz - dz) < 1e-6);
  }

  // 無風時は null & ゼロベクトル
  const calmEnv = ctx.getEnvironmentState({ day: 1, step: 6, seasonKey: 'spring', weatherKey: 'sunny', windTier: 1, windDir: 'E' });
  assert.equal(calmEnv.windTier, 1);
  assert.equal(calmEnv.windDir, null);
  assert.equal(calmEnv.windDeg, null);
  assert.equal(calmEnv.windVec.dx, 0);
  assert.equal(calmEnv.windVec.dz, 0);

  // 1日目は必ず無風、2日目以降は抽選で風が出る
  const day1 = ctx.rollWindForNewDay(1, 'rain', () => 0.95);
  assert.equal(day1.tier, 1);
  assert.equal(day1.dir, null);
  let seqIdx = 0;
  const seq = [0.85, 0.26]; // rain: tier=4 (強風), dir=E (index 2)
  const day2 = ctx.rollWindForNewDay(2, 'rain', () => seq[seqIdx++]);
  assert.equal(day2.tier, 4);
  assert.equal(day2.dir, 'E');
  assert.equal(day2.deg, 90);
  assert.equal(day2.vec.dx, -1);
  assert.equal(day2.vec.dz, 0);

  // WORLD_SAVE_KEY 永続化と旧セーブ欠損時フォールバック
  const worldSaveKey = vm.runInContext('WORLD_SAVE_KEY', ctx);
  ctx.setWindState(4, 'SW');
  ctx.saveWorldState();
  const saved = JSON.parse(ctx.safeStorage.getItem(worldSaveKey));
  assert.equal(saved.windTier, 4);
  assert.equal(saved.windDir, 'SW');

  // 旧セーブ（windTier / windDir 欠損）読込時は無風へフォールバック
  delete saved.windTier;
  delete saved.windDir;
  ctx.safeStorage.setItem(worldSaveKey, JSON.stringify(saved));
  ctx.loadLocalWorldState();
  const afterLegacy = ctx.getWindState();
  assert.equal(afterLegacy.tier, 1);
  assert.equal(afterLegacy.dir, null);
});

test('寒・暑・風・雨の複合ペナルティ上限（元気最大-2・暑さ水分-1・睡眠最低+1・体力直接ダメージなし）と24T境界整合', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  // 1) 雨＋極寒＋暴風（3重）でも通常行動の元気環境ペナルティは最大-2、体力直接ダメージなし
  const life1 = { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 100, isZone: false };
  const res1 = {
    ok: true,
    physicalResult: '周囲を見渡した',
    turnWeather: 'rain',
    turnTimeStep: 19,
    turnSeasonKey: 'winter',
    turnWindTier: 5,
    turnWindDir: 'N'
  };
  AE.updateSixGaugesAndExp(life1, res1);
  assert.equal(life1.health, 99, '基本消費-1のみで体力直接ダメージなし');
  assert.equal(life1.energy, 97, '基本消費-1 + 環境上限-2 = 97');
  assert.equal(res1.rainExposed, true);
  assert.equal(res1.coldExposed, true);
  assert.equal(res1.windExposed, true);

  // 2) 猛暑（夏昼晴れ無風）で暑さによる水分-1（基本-1 + 暑さ-1 = 98）、体力直接ダメージなし
  const life2 = { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 100, isZone: false };
  const res2 = {
    ok: true,
    physicalResult: '周囲を見渡した',
    turnWeather: 'sunny',
    turnTimeStep: 6,
    turnSeasonKey: 'summer',
    turnWindTier: 1,
    turnWindDir: null
  };
  AE.updateSixGaugesAndExp(life2, res2);
  assert.equal(life2.health, 99, '暑さで体力直接ダメージなし');
  assert.equal(life2.thirst, 98, '基本消費-1 + 暑さ水分-1 = 98');
  assert.equal(res2.heatExposed, true);

  // 3) 睡眠ターン：雨＋極寒＋暴風の3重でも元気・充実の回復は最低+1保証
  const life3 = { health: 50, thirst: 80, hunger: 80, energy: 50, fulfillment: 50, isZone: false };
  const res3 = {
    ok: true,
    isSleepingTurn: true,
    healthGain: 5,
    energyGain: 2,
    fulfillmentGain: 2,
    physicalResult: '眠って休んだ',
    turnWeather: 'rain',
    turnTimeStep: 19,
    turnSeasonKey: 'winter',
    turnWindTier: 5,
    turnWindDir: 'E'
  };
  AE.updateSixGaugesAndExp(life3, res3);
  assert.equal(life3.energy, 51, '睡眠元気回復は最低+1保証');
  assert.equal(life3.fulfillment, 51, '睡眠充実回復は最低+1保証');

  // 4) 24T目境界スナップショット：現在値が無風でも actionRes.turnWindTier=4 が優先されること
  ctx.setWindState(1, null);
  const life4 = { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 100, isZone: false };
  const res4 = {
    ok: true,
    physicalResult: '歩いた',
    turnWeather: 'sunny',
    turnTimeStep: 6,
    turnSeasonKey: 'spring',
    turnWindTier: 4,
    turnWindDir: 'W'
  };
  AE.updateSixGaugesAndExp(life4, res4);
  assert.equal(res4.windExposed, true, 'ターン開始時の強風スナップショットが適用される');
  assert.equal(life4.energy, 98, '基本消費-1 + 強風-1 = 98');
});

test('wear装備の craft→place→pickup→equip→防御＆5回ごと耐久-1→repair→装着中分解ガード→unequip→deconstruct→export/import 全経路', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  assert.equal(AE.EQUIPMENT_SLOTS.wear.active, true);
  assert.equal(AE.EQUIPMENT_SLOTS.wear.icon, '🧥');
  assert.equal(AE.EQUIPMENT_SLOTS.tool.active, false);

  // 素材（大きな葉×2 + 繊維×1）で防寒・雨よけマントをクラフト
  AE.addBagItem('large_leaf', 2);
  AE.addBagItem('fiber', 2);
  const craftRes = AE.executeAction({
    action: 'craft',
    dir: 'なし',
    n: 1,
    target: 'なし',
    craft: {
      name: '葉っぱマント',
      intent: '雨よけと防寒と防風のためのマント',
      materials: ['large_leaf', 'large_leaf', 'fiber'],
      shape: 'tool',
      color: '#22c55e'
    },
    lifeObj: lex.life
  });
  assert.equal(craftRes.ok, true);
  assert.equal(craftRes.craftedEquipSlot, 'wear');
  assert.equal(craftRes.craftedWearTier, 3);
  assert.ok(craftRes.craftedWearProtections.includes('rain'));
  assert.ok(craftRes.craftedWearProtections.includes('cold'));
  assert.ok(craftRes.craftedWearProtections.includes('wind'));

  // place → VW export/import → pickup でも全メタ保持
  const placeRes = AE.executeAction({ action: 'place', dir: '前', n: 1, target: '葉っぱマント', lifeObj: lex.life });
  assert.equal(placeRes.ok, true);
  const groundWear = VW.items.find(it => it && it.id === craftRes.craftedItemId);
  assert.ok(groundWear && groundWear.equipSlot === 'wear' && groundWear.wearTier === 3);

  const vwSaved = VW.exportState();
  VW.importState(vwSaved);
  const pickRes = AE.executeAction({ action: 'pickup', dir: '前', n: 1, target: '葉っぱマント', lifeObj: lex.life });
  assert.equal(pickRes.ok, true);
  const pickedSlot = AE.state.bag.find(s => s && s.id === craftRes.craftedItemId);
  assert.ok(pickedSlot && pickedSlot.equipSlot === 'wear' && pickedSlot.wearTier === 3);
  assert.ok(Array.isArray(pickedSlot.wearProtections) && pickedSlot.wearProtections.includes('cold'));

  // equip
  const eqRes = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: '葉っぱマント', lifeObj: lex.life });
  assert.equal(eqRes.ok, true);
  assert.ok(AE.state.equipment.wear && AE.state.equipment.wear.id === craftRes.craftedItemId);

  // 環境防御（雨＋極寒＋暴風を防御）＆ 5回防ぐごとに耐久-1
  for (let i = 1; i <= 4; i++) {
    const l = { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 100, isZone: false };
    const r = {
      ok: true,
      physicalResult: '様子を見た',
      turnWeather: 'rain',
      turnTimeStep: 19,
      turnSeasonKey: 'winter',
      turnWindTier: 5,
      turnWindDir: 'N'
    };
    AE.updateSixGaugesAndExp(l, r);
    assert.equal(r.rainExposed, false, `${i}回目: wearで雨を防御`);
    assert.equal(r.coldExposed, false, `${i}回目: wearで寒さを防御`);
    assert.equal(r.windExposed, false, `${i}回目: wearで風を防御`);
    assert.equal(l.energy, 99, `${i}回目: 基本消費-1のみ`);
    assert.equal(AE.state.equipment.wear.durability, 5, `${i}回目はまだ耐久5のまま`);
    assert.equal(AE.state.equipment.wear.wearUseCount, i, `${i}回目の使用回数記録`);
  }
  // 5回目で耐久 5 → 4、wearUseCount → 0
  const l5 = { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 100, isZone: false };
  const r5 = {
    ok: true,
    physicalResult: '様子を見た',
    turnWeather: 'rain',
    turnTimeStep: 19,
    turnSeasonKey: 'winter',
    turnWindTier: 5,
    turnWindDir: 'N'
  };
  AE.updateSixGaugesAndExp(l5, r5);
  assert.equal(AE.state.equipment.wear.durability, 4, '5回防ぐと耐久が4へ減少');
  assert.equal(AE.state.equipment.wear.wearUseCount, 0, '減少後に端数カウント0へリセット');

  // export / import で装着中 wear の全メタ保持
  const aeSnap = AE.exportState();
  AE.importState(aeSnap);
  assert.equal(AE.state.equipment.wear.durability, 4);
  assert.equal(AE.state.equipment.wear.wearTier, 3);
  assert.ok(AE.state.equipment.wear.wearProtections.includes('rain'));

  // 装着中のまま修繕可能＆耐久5・wearUseCount=0へ復帰
  const repRes = AE.executeAction({
    action: 'craft',
    dir: 'なし',
    n: 1,
    target: 'なし',
    craft: { materials: ['葉っぱマント', 'fiber'] },
    lifeObj: lex.life
  });
  assert.equal(repRes.ok, true);
  assert.equal(repRes.craftActionKind, 'repair');
  assert.equal(AE.state.equipment.wear.durability, 5);
  assert.equal(AE.state.equipment.wear.wearUseCount, 0);

  // 装着中は分解ガード
  const blockDecon = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: '葉っぱマントを分解', lifeObj: lex.life });
  assert.equal(blockDecon.ok, false);
  assert.ok(AE.state.equipment.wear && AE.state.equipment.wear.id === craftRes.craftedItemId);

  // 外してから分解（半分リサイクル）
  const unEq = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: '葉っぱマント', lifeObj: lex.life });
  assert.equal(unEq.ok, true);
  assert.equal(AE.state.equipment.wear, null);
  const deconOk = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: '葉っぱマントを分解', lifeObj: lex.life });
  assert.equal(deconOk.ok, true);
  assert.ok(deconOk.recycleYield && deconOk.recycleYield.yieldCount >= 1);
});

test('getItemDurabilityPolicy(): 固定[I17]釣り竿は非消耗・クラフト道具は耐久5で消耗', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;

  const fixedRodPolicy = AE.getItemDurabilityPolicy('fishing_rod');
  assert.equal(fixedRodPolicy.hasDurability, false);
  assert.equal(fixedRodPolicy.infinite, true);
  assert.equal(fixedRodPolicy.source, 'fixed_item_const');

  AE.addBagItem('fishing_rod', 1);
  const fixedWearRes = AE.consumeCraftedToolDurability('fishing_rod', { forceEnable: true });
  assert.equal(fixedWearRes.consumed, false, '固定釣り竿は耐久消費しない');

  AE.addBagItem('branch', 1);
  AE.addBagItem('fiber', 1);
  const rodCraft = AE.executeAction({
    action: 'craft',
    dir: 'なし',
    n: 1,
    target: 'なし',
    craft: { name: '手作り竿', intent: '魚を釣る', materials: ['branch', 'fiber'], shape: 'rod' },
    lifeObj: lex.life
  });
  assert.equal(rodCraft.ok, true);
  const craftedPolicy = AE.getItemDurabilityPolicy(rodCraft.craftedItemId);
  assert.equal(craftedPolicy.hasDurability, true);
  assert.equal(craftedPolicy.maxDurability, 5);

  const craftedWearRes = AE.consumeCraftedToolDurability(rodCraft.craftedItemId, { forceEnable: true });
  assert.equal(craftedWearRes.consumed, true);
  assert.equal(craftedWearRes.durability, 4);
});

test('ai_input.js ネタバレゼロ検証（Step 8-1 温度・風の体感描写に内部値・方位・英語キー非露出）', () => {
  resetSandboxWorld(ctx);
  // 冬の深夜＋強風（北東風）
  vm.runInContext('GAME_DAY = 46; TIME_STEP = 19;', ctx);
  ctx.setWeatherKey('rain');
  ctx.setWindState(4, 'NE');
  const payloadColdWind = ctx.AI_SYS.input.buildPayload({ isMoving: false, capturePreview: false, useLogicalPos: true });
  const promptColdWind = `${payloadColdWind.systemText || ''}\n${payloadColdWind.promptText || ''}`;
  assert.ok(promptColdWind.includes('体感:とても寒い'), '極寒時の自然な体感語が含まれる');
  assert.ok(promptColdWind.includes('風:強い風'), '強風時の自然な風の表現が含まれる');
  for (const forbidden of ['temperatureTier', 'windTier', 'windDir', 'windDeg', 'wearProtections', 'Tier 1', 'Tier 4', '北東', 'NE', '45°', '防寒', '雨よけ']) {
    assert.equal(promptColdWind.includes(forbidden), false, `禁止語 "${forbidden}" がプロンプトに含まれないこと`);
  }

  // 快適＆無風時は余計な体感語を出さない
  resetSandboxWorld(ctx);
  vm.runInContext('GAME_DAY = 1; TIME_STEP = 6;', ctx);
  ctx.setWeatherKey('sunny');
  ctx.setWindState(1, null);
  const payloadCalm = ctx.AI_SYS.input.buildPayload({ isMoving: false, capturePreview: false, useLogicalPos: true });
  const promptCalm = `${payloadCalm.systemText || ''}\n${payloadCalm.promptText || ''}`;
  assert.equal(promptCalm.includes('体感:'), false, '快適時は体感語を出さない');
  assert.equal(promptCalm.includes('風:'), false, '無風時は風表記を出さない');
});

// ----------------------------------------------------------------------------
// 13. Step 8-2（植物育成 1〜5 と既存果樹の一本化・雨加速・冪等性・旧セーブ互換）
// ----------------------------------------------------------------------------
console.log('\n[13] Step 8-2: 植物育成 1〜5 と既存果樹の一本化');

test('PLANT_GROWTH_STAGE_TABLE(1〜5) 全段階稼働・果樹収穫(4/2)→日跨ぎ(3→5実復活)・秋ブースト10個整合', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  for (let s = 1; s <= 5; s++) {
    assert.equal(AE.PLANT_GROWTH_STAGE_TABLE[s].active, true, `植物段階 ${s} が active`);
  }

  // 初期りんごの木は完熟(5)・実1
  const apple = VW.natureObjects.find(n => n.typeId === 'apple_tree');
  assert.equal(apple.stockCount, 1);
  assert.equal(apple.growthStage, 5);

  // りんごの木の隣へ移動して収穫 → 実0・段階2(若葉)へ即遷移
  lex.ROBOT.pos.x = apple.x - 1;
  lex.ROBOT.pos.y = apple.y;
  lex.ROBOT.pos.z = apple.z;
  const harvRes = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: 'りんごの木', lifeObj: lex.life });
  assert.equal(harvRes.ok, true);
  assert.equal(apple.stockCount, 0);
  assert.equal(apple.growthStage, 2, '全収穫で実0→段階2(若葉)へ遷移');

  // 晴れの日跨ぎ：2日目(経過1日)→段階2、4日目(経過3日=60%)→段階3(成長)、6日目(経過5日)→段階5＆実復活
  AE.syncPlantGrowthForDay(apple, { day: 2, deltaDays: 1, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(apple.growthStage, 2);
  assert.equal(apple.stockCount, 0);
  AE.syncPlantGrowthForDay(apple, { day: 4, deltaDays: 2, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(apple.growthStage, 3, '経過3日で段階3(成長)');
  assert.equal(apple.stockCount, 0);
  AE.syncPlantGrowthForDay(apple, { day: 6, deltaDays: 2, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(apple.growthStage, 5, '経過5日で段階5(完熟)へ復帰');
  assert.equal(apple.stockCount, 1, '実1個復活');

  // 秋ブースト月（8月：month=8, day=26）でりんご10個・完熟(5)になり、1個収穫で残9個・段階4(実り)になること
  vm.runInContext('GAME_DAY = 26; TIME_STEP = 6;', ctx);
  AE.syncPlantGrowthForDay(apple, { day: 26, month: 8, deltaDays: 1, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(apple.stockCount, 10, '8月ブーストでりんご10個');
  assert.equal(apple.growthStage, 5, '満タン時は段階5(完熟)');

  const harvBoost = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: 'りんごの木', lifeObj: lex.life });
  assert.equal(harvBoost.ok, true);
  assert.equal(apple.stockCount, 9, '1個収穫で残り9個');
  assert.equal(apple.growthStage, 4, '残実ありの間は段階4(実り)');
});

test('雨の日の成長加速（+1日・プラス方向のみ）と同日複数回呼び出しの冪等性（二重発火ゼロ）', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  const apple = VW.natureObjects.find(n => n.typeId === 'apple_tree');
  apple.stockCount = 0;
  apple.growthStage = 2;
  apple.growthProgressDays = 0;
  apple.lastHarvestDay = 1;
  apple.lastRestockDay = 1;
  apple.lastGrowthSyncDay = 1;

  // 2日目が雨 → deltaDays(1) + 雨ボーナス(1) = 2日ぶん進む
  AE.syncPlantGrowthForDay(apple, { day: 2, deltaDays: 1, weatherKey: 'rain', isDailyUpdate: true });
  assert.equal(apple.growthProgressDays, 2, '雨の日跨ぎで+1日加速');
  assert.equal(apple.growthStage, 2);

  // 同日（day=2）に複数回呼んでも二重発火しない（冪等性）
  AE.syncPlantGrowthForDay(apple, { day: 2, deltaDays: 1, weatherKey: 'rain', isDailyUpdate: true });
  AE.syncPlantGrowthForDay(apple, { day: 2, deltaDays: 1, weatherKey: 'rain', isDailyUpdate: true });
  assert.equal(apple.growthProgressDays, 2, '同日2回目以降は成長・雨ボーナス非加算');

  // 3日目も雨 → +2日（累計4日）で段階3(成長)へ
  AE.syncPlantGrowthForDay(apple, { day: 3, deltaDays: 1, weatherKey: 'rain', isDailyUpdate: true });
  assert.equal(apple.growthProgressDays, 4);
  assert.equal(apple.growthStage, 3);

  // 4日目が晴れ → +1日（累計5日）で通常5日周期より1日早く段階5＆実復活
  AE.syncPlantGrowthForDay(apple, { day: 4, deltaDays: 1, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(apple.growthStage, 5);
  assert.equal(apple.stockCount, 1);
  assert.equal(apple.growthProgressDays, 0);
});

test('段階1（種・芽）オブジェクトの日跨ぎ統一レール（1 → 2 → 3 → 4 → 5）進行整合', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  const sprout = {
    id: 'test_sprout_1',
    code: 'N99',
    typeId: 'apple_tree',
    stockCount: 0,
    growthStage: 1,
    growthProgressDays: 0,
    lastGrowthSyncDay: 1
  };
  assert.equal(AE.getPlantGrowthState(sprout).stage, 1);

  AE.syncPlantGrowthForDay(sprout, { day: 2, deltaDays: 1, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(sprout.growthStage, 2, '1 → 2 (若葉)');
  assert.equal(sprout.stockCount, 0);

  AE.syncPlantGrowthForDay(sprout, { day: 3, deltaDays: 1, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(sprout.growthStage, 3, '2 → 3 (成長)');
  assert.equal(sprout.stockCount, 0);

  AE.syncPlantGrowthForDay(sprout, { day: 4, deltaDays: 1, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(sprout.growthStage, 4, '3 → 4 (実り)');
  assert.equal(sprout.stockCount, 1);

  AE.syncPlantGrowthForDay(sprout, { day: 5, deltaDays: 1, weatherKey: 'sunny', isDailyUpdate: true });
  assert.equal(sprout.growthStage, 5, '4 → 5 (完熟)');
  assert.equal(sprout.stockCount, 1);
});

await asyncTest('exportState/importState の growthStage 永続化・旧セーブ（欠損・不正値）補完・タイムマシン巻き戻し整合', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;

  const apple = VW.natureObjects.find(n => n.typeId === 'apple_tree');
  apple.stockCount = 0;
  apple.growthStage = 3;
  apple.growthProgressDays = 3;
  apple.lastGrowthSyncDay = 4;

  // exportState → importState で完全保持
  const snap = VW.exportState();
  apple.growthStage = 5;
  apple.stockCount = 1;
  VW.importState(snap);
  const restored = VW.natureObjects.find(n => n.typeId === 'apple_tree');
  assert.equal(restored.growthStage, 3);
  assert.equal(restored.growthProgressDays, 3);
  assert.equal(restored.lastGrowthSyncDay, 4);
  assert.equal(restored.stockCount, 0);

  // 旧セーブ（growthStage 欠損・不正値 NaN/99）読込時の安全補完
  const legacySnap = VW.exportState();
  const legacyApple = legacySnap.natureObjects.find(n => n.typeId === 'apple_tree');
  const legacyPalm = legacySnap.natureObjects.find(n => n.typeId === 'palm_tree');
  delete legacyApple.growthStage;
  legacyApple.stockCount = 1;
  legacyPalm.growthStage = 99;
  legacyPalm.stockCount = 0;
  legacyPalm.lastHarvestDay = 1;
  legacyPalm.lastRestockDay = 1;
  VW.importState(legacySnap);
  const fixedApple = VW.natureObjects.find(n => n.typeId === 'apple_tree');
  const fixedPalm = VW.natureObjects.find(n => n.typeId === 'palm_tree');
  assert.equal(fixedApple.growthStage, 5, '実あり旧セーブ欠損は5へ補完');
  assert.equal(fixedPalm.growthStage, 2, '実なし不正値99は2へ安全補完');

  // タイムマシン巻き戻し整合（収穫ターン実行 → 5→2 遷移 → rewindOneTurn で 5・実1 へ完全復元）
  const lex = getLex(ctx);
  ctx.AICommCore.clearTimeMachine();
  lex.ROBOT.pos.x = fixedApple.x - 1;
  lex.ROBOT.pos.y = fixedApple.y;
  lex.ROBOT.pos.z = fixedApple.z;
  const turnRes = await ctx.AICommCore.executeTurnDecision({ action: 'interact', dir: 'なし', n: 1, target: 'りんごの木' }, { recordTimeMachine: true });
  assert.equal(turnRes.ok, true);
  assert.equal(VW.natureObjects.find(n => n.typeId === 'apple_tree').growthStage, 2, '収穫ターン後は段階2');
  const rewound = ctx.AICommCore.rewindOneTurn();
  assert.equal(Boolean(rewound && rewound.ok), true, 'タイムマシン1手戻し成功');
  const tmRestoredApple = VW.natureObjects.find(n => n.typeId === 'apple_tree');
  assert.equal(tmRestoredApple.growthStage, 5, 'タイムマシン巻き戻しで growthStage が5へ復元される');
  assert.equal(tmRestoredApple.stockCount, 1);
});

// ----------------------------------------------------------------------------
// 14. Step 9-1: 災害・風化の共通契約・保護領域ガード・風化実稼働・安全フロア・ネタバレゼロ
// ----------------------------------------------------------------------------
console.log('\n[14] Step 9-1: 災害・風化の共通契約・保護領域・風化実稼働・安全フロア');

test('HAZARD/WEATHERINGテーブル・ai_hazard_enabled_v1独立保存・activeHazardとlastWeatheringの非衝突', () => {
  resetSandboxWorld(ctx);

  // テーブル定義確認
  assert.deepEqual(Object.keys(ctx.HAZARD_KIND_TABLE).sort(), ['eruption', 'quake', 'tsunami']);
  assert.deepEqual(Object.keys(ctx.HAZARD_SCALE_TABLE).map(Number), [1, 2, 3, 4, 5]);
  assert.deepEqual(Object.keys(ctx.WEATHERING_SCALE_TABLE).map(Number), [1, 2, 3, 4, 5]);

  // 独立キー ai_hazard_enabled_v1（既定 true・不正値フォールバック・WORLD_SAVE_KEY 非干渉）
  ctx.localStorage.removeItem('ai_hazard_enabled_v1');
  assert.equal(ctx.getHazardEnabled(), true, '未設定時は既定 true');
  assert.equal(ctx.setHazardEnabled(false), false);
  assert.equal(ctx.getHazardEnabled(), false);
  ctx.localStorage.setItem('ai_hazard_enabled_v1', 'broken_value');
  assert.equal(ctx.getHazardEnabled(), true, '不正値は true へ安全フォールバック');
  ctx.setHazardEnabled(true);

  // weathering を activeHazard へ入れようとしても拒否され平常になること
  const rejected = ctx.setHazardState({ kind: 'weathering', scale: 3, phase: 'active', remainingTurns: 2 });
  assert.equal(rejected.kind, null);
  assert.equal(rejected.scale, 0);
  assert.equal(rejected.phase, 'none');

  // 自然災害（quake）をセットした状態で風化結果を更新しても災害スロットが塞がれない・上書きされないこと
  ctx.setHazardState({ kind: 'quake', scale: 4, phase: 'omen', remainingTurns: 1, lastRollDay: 6 });
  ctx.setLastWeatheringState({ day: 6, scale: 3, collapsedCount: 2, decayedItemCount: 1 });
  const env = ctx.getEnvironmentState({ day: 6, step: 0 });
  assert.equal(env.hazard.kind, 'quake');
  assert.equal(env.hazard.scale, 4);
  assert.equal(env.hazard.isOmen, true);
  assert.equal(env.weathering.day, 6);
  assert.equal(env.weathering.scale, 3);
  assert.equal(env.weathering.isToday, true);

  // advanceHazardTurn: omen(1T) -> active -> ended (+cooldownUntilDay)
  const step1 = ctx.advanceHazardTurn({ day: 6 });
  assert.equal(step1.transition, 'omen_to_active');
  assert.equal(step1.current.phase, 'active');
  assert.ok(step1.current.remainingTurns >= 1);
  let guard = 0;
  let lastStep = step1;
  while (lastStep.current.phase !== 'none' && guard < 10) {
    lastStep = ctx.advanceHazardTurn({ day: 6 });
    guard++;
  }
  assert.equal(lastStep.transition, 'ended');
  assert.equal(lastStep.current.kind, null);
  assert.ok(lastStep.current.cooldownUntilDay >= 10, '収束後にクールダウンが設定される');
});

test('保護領域ガード（湧き水・自然物10種・初期座標・キャラ直下・建築直下・クラフト品/装備品/食料）が風化で消えない', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;
  const B = VW.CONST.BLOCK;

  // 湧き水 (6,0,0)・直下・周囲8マス足場
  assert.equal(AE.isProtectedHazardCell(6, 0, 0), true, '湧き水本体保護');
  assert.equal(AE.isProtectedHazardCell(6, -1, 0), true, '湧き水直下保護');
  assert.equal(AE.isProtectedHazardCell(5, -1, -1), true, '湧き水周囲8マス足場保護');

  // 自然物10種すべてと直下地面
  assert.equal(VW.natureObjects.length, 10);
  for (const obj of VW.natureObjects) {
    assert.equal(AE.isProtectedHazardCell(obj.x, obj.y, obj.z), true, `自然物 ${obj.code} 本体保護`);
    assert.equal(AE.isProtectedHazardCell(obj.x, obj.y - 1, obj.z), true, `自然物 ${obj.code} 直下保護`);
  }

  // 初期座標 (2,0,2) 周辺・キャラ直下・地下 y<=-2
  assert.equal(AE.isProtectedHazardCell(2, -1, 2), true, '初期座標直下保護');
  assert.equal(AE.isProtectedHazardCell(3, -1, 3), true, '初期座標周囲保護');
  assert.equal(AE.isProtectedHazardCell(-8, -2, -8), true, '地下2段目以下保護');

  // 保護外の空き座標に建築物を建てた場合、本体と直下が保護される
  const st = VW.addStructure({
    id: 'struct_protect_1',
    code: 'S1',
    name: 'テストかこい',
    type: 'shelter',
    structureType: 'shelter',
    buildState: 'built',
    x: -8, y: 0, z: -8,
    durability: 40,
    maxDurability: 40
  });
  assert.ok(st);
  assert.equal(AE.isProtectedHazardCell(-8, 0, -8), true, '建築物本体保護');
  assert.equal(AE.isProtectedHazardCell(-8, -1, -8), true, '建築物直下保護');

  // 地面アイテム保護判定：クラフト品・装備品・食料・保護領域内は完全保護、保護外の一般素材のみ非保護
  const craftedTool = { id: 'craft_1', name: '自作の棒', isCrafted: true, craftKind: 'tool', x: -9, y: 0, z: -9, count: 1 };
  const craftedWear = { id: 'craft_2', name: '葉の服', isCrafted: true, equipSlot: 'wear', x: -9, y: 0, z: -8, count: 1 };
  const foodApple = { id: 'apple', name: 'リンゴ', x: -9, y: 0, z: -7, count: 1 };
  const protectedBranch = { id: 'branch', name: '枝', x: 6, y: 0, z: 1, count: 1 }; // 湧き水周囲
  const exposedBranch = { id: 'branch', name: '枝', x: -9, y: 0, z: -6, count: 1 };
  assert.equal(AE.isProtectedGroundItem(craftedTool), true);
  assert.equal(AE.isProtectedGroundItem(craftedWear), true);
  assert.equal(AE.isProtectedGroundItem(foodApple), true);
  assert.equal(AE.isProtectedGroundItem(protectedBranch), true);
  assert.equal(AE.isProtectedGroundItem(exposedBranch), false);

  // 実際に規模5で風化を実行しても保護対象アイテムがすべて残ること
  VW.items = [craftedTool, craftedWear, foodApple, protectedBranch];
  const res = AE.applyDailyWeathering({ day: 2, weatheringScale: 5, forceWeathering: true });
  assert.equal(res.ran, true);
  assert.equal(res.decayedItemCount, 0, '保護対象アイテムは1個も消えない');
  assert.equal(VW.items.length, 4);
  // 保護領域に積んだ LOOSE_SOIL も保護されること（例：初期座標周囲 (3,0,2)）
  VW.set(3, 0, 2, B.LOOSE_SOIL);
  const resSoil = AE.applyDailyWeathering({ day: 3, weatheringScale: 5, forceWeathering: true });
  assert.equal(VW.get(3, 0, 2), B.LOOSE_SOIL, '保護領域の緩い土は崩れない');
  assert.equal(resSoil.collapsedCount, 0);
});

test('日跨ぎ風化（weatheringRan === true）で保護外LOOSE_SOIL崩れ・素材減少が動き、建築耐久二重削りなし＆同日冪等', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;
  const B = VW.CONST.BLOCK;

  // 保護外座標 (-9, 0, -9) と (-9, 0, -8) に緩い土を設置
  VW.set(-9, 0, -9, B.LOOSE_SOIL);
  VW.set(-9, 0, -8, B.LOOSE_SOIL);
  // 保護外に一般素材（枝×2）と保護対象のリンゴ×1を設置
  VW.items = [
    { id: 'branch', name: '枝', x: -9, y: 0, z: -7, count: 2 },
    { id: 'apple', name: 'リンゴ', x: -9, y: 0, z: -6, count: 1 }
  ];
  // 建築物を1棟配置（耐久40・晴れでStep 4劣化は -1 だけになるはず）
  VW.addStructure({
    id: 'struct_w_1',
    code: 'S1',
    name: 'かこい',
    type: 'shelter',
    structureType: 'shelter',
    buildState: 'built',
    x: -7, y: 0, z: -7,
    durability: 40,
    maxDurability: 40
  });

  // 晴れ＋強風（規模3相当：maxSoilCollapse=2, maxItemDecay=1）で日跨ぎ実行
  ctx.setWeatherKey('sunny');
  ctx.setWindState(4, 'N');
  const d1 = AE.runDailyWorldUpdate({ day: 2, prevDay: 1, deltaDays: 1, skipWeatherRoll: true, weatheringScale: 3 });
  assert.equal(d1.weatheringRan, true, '1回目は風化が実行される');
  assert.equal(d1.weatheringRes.collapsedCount, 2, '保護外の緩い土2マスが崩れる');
  assert.equal(d1.weatheringRes.decayedItemCount, 1, '保護外の一般素材が1個減少');
  assert.equal(VW.get(-9, 0, -9), B.AIR);
  assert.equal(VW.get(-9, 0, -8), B.AIR);
  const appleAfter = VW.items.find(i => i.id === 'apple');
  const branchAfter = VW.items.find(i => i.id === 'branch');
  assert.ok(appleAfter && appleAfter.count === 1, '食料（リンゴ）は保護される');
  assert.ok(branchAfter && branchAfter.count === 1, '枝は2→1へ減少');
  // 建築耐久は Step 4 の晴れ -1 のみ（風化による二重削りなし）
  const stAfter = VW.getStructures().find(s => s.id === 'struct_w_1');
  assert.equal(stAfter.durability, 39, '建築耐久はStep 4の1日分(-1)のみで二重削りなし');

  // 同日2回目呼び出し：冪等性ガードにより再実行されないこと
  VW.set(-9, 0, -9, B.LOOSE_SOIL);
  const d2 = AE.runDailyWorldUpdate({ day: 2, prevDay: 1, deltaDays: 1, skipWeatherRoll: true, weatheringScale: 5 });
  assert.equal(d2.weatheringRan, false, '同日2回目は冪等性ガードでスキップ');
  assert.equal(d2.weatheringRes.skippedIdempotent, true);
  assert.equal(VW.get(-9, 0, -9), B.LOOSE_SOIL, '同日2回目では土が崩れない');
});

await asyncTest('WORLD_SAVE_KEY永続化・旧セーブ欠損補完・タイムマシン巻き戻し・体力15安全フロア整合', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  // 体力15安全フロア検証
  assert.equal(AE.computeHazardSafeHealthDamage(100, 10, 1), 0, '規模1は体力ダメージ0');
  assert.equal(AE.computeHazardSafeHealthDamage(100, 10, 3), 0, '規模3は体力ダメージ0');
  assert.equal(AE.computeHazardSafeHealthDamage(100, 10, 4), 5, '規模4は上限5');
  assert.equal(AE.computeHazardSafeHealthDamage(100, 10, 5), 10, '規模5は上限10');
  assert.equal(AE.computeHazardSafeHealthDamage(20, 10, 5), 5, '体力20→15止まり（ダメージ5）');
  assert.equal(AE.computeHazardSafeHealthDamage(15, 10, 5), 0, '体力15→0ダメージ');
  assert.equal(AE.computeHazardSafeHealthDamage(12, 10, 5), 0, '体力12→12不変（0ダメージ）');

  // WORLD_SAVE_KEY 永続化と復元
  ctx.setHazardState({ kind: 'tsunami', scale: 4, phase: 'omen', remainingTurns: 2, cooldownUntilDay: 0, lastRollDay: 7 });
  ctx.setLastWeatheringState({ day: 7, scale: 2, collapsedCount: 1, decayedItemCount: 0 });
  assert.equal(ctx.saveWorldState(), true);
  const savedRaw = JSON.parse(ctx.localStorage.getItem('ais_island_voxel_save_v4'));
  assert.equal(savedRaw.saveVersion, 2, 'saveVersion: 2 を維持');
  assert.equal(savedRaw.hazard.kind, 'tsunami');
  assert.equal(savedRaw.lastWeathering.day, 7);

  ctx.clearHazardState({ resetAll: true });
  ctx.clearLastWeatheringState();
  const loadRes = ctx.loadLocalWorldState();
  assert.equal(loadRes.ok, true);
  assert.equal(ctx.getHazardState().kind, 'tsunami');
  assert.equal(ctx.getHazardState().scale, 4);
  assert.equal(ctx.getLastWeatheringState().day, 7);

  // 旧セーブ欠損補完（hazard / lastWeathering なし）
  delete savedRaw.hazard;
  delete savedRaw.lastWeathering;
  ctx.localStorage.setItem('ais_island_voxel_save_v4', JSON.stringify(savedRaw));
  ctx.loadLocalWorldState();
  assert.equal(ctx.getHazardState().kind, null);
  assert.equal(ctx.getHazardState().scale, 0);
  assert.equal(ctx.getLastWeatheringState().day, 0);

  // タイムマシン巻き戻し整合（災害 omen 状態で1ターン進行 → active 遷移 → rewindOneTurn で omen へ復元）
  ctx.AICommCore.clearTimeMachine();
  ctx.setHazardState({ kind: 'eruption', scale: 3, phase: 'omen', remainingTurns: 1, lastRollDay: 8 });
  const turnOut = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { recordTimeMachine: true });
  assert.equal(turnOut.ok, true);
  assert.equal(ctx.getHazardState().phase, 'active', '1ターン経過で omen -> active');
  const rew = ctx.AICommCore.rewindOneTurn();
  assert.equal(Boolean(rew && rew.ok), true);
  assert.equal(ctx.getHazardState().kind, 'eruption');
  assert.equal(ctx.getHazardState().phase, 'omen', 'タイムマシン巻き戻しで omen へ復元');
  assert.equal(ctx.getHazardState().remainingTurns, 1);
});

test('ai_input.js ネタバレゼロ（災害・風化状態）および3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  const states = [
    { label: '平常', setup: () => {} },
    { label: '地震予兆', setup: () => ctx.setHazardState({ kind: 'quake', scale: 2, phase: 'omen', remainingTurns: 1 }) },
    { label: '地震大規模', setup: () => ctx.setHazardState({ kind: 'quake', scale: 5, phase: 'active', remainingTurns: 2 }) },
    { label: '津波予兆', setup: () => ctx.setHazardState({ kind: 'tsunami', scale: 4, phase: 'omen', remainingTurns: 2 }) },
    { label: '噴火降灰', setup: () => ctx.setHazardState({ kind: 'eruption', scale: 4, phase: 'active', remainingTurns: 3 }) },
    { label: '風化当日', setup: () => ctx.setLastWeatheringState({ day: 1, scale: 4, collapsedCount: 2, decayedItemCount: 1 }) }
  ];

  const forbiddenTokens = [
    'activeHazard', 'lastWeathering', 'quake', 'tsunami', 'eruption', 'weathering',
    '規模1', '規模2', '規模3', '規模4', '規模5', 'scale', 'cooldown', '確率',
    '安全フロア', '即死', '高台へ逃げ', '小屋へ避難'
  ];

  for (const st of states) {
    resetSandboxWorld(ctx);
    st.setup();
    const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
    if (st.label === '平常') {
      assert.equal(prompt.includes('/ 様子:'), false, '平常時は様子描写を追加しないこと');
    } else {
      assert.equal(prompt.includes('/ 様子:'), true, `[${st.label}] 自然な日本語の様子描写が含まれること`);
    }
    for (const tok of forbiddenTokens) {
      assert.equal(prompt.includes(tok), false, `[${st.label}] 禁止語 "${tok}" がプロンプトに含まれないこと`);
    }
    const audit = AE.getCommandAuditData();
    assert.ok(audit && audit.counts, `[${st.label}] 監査データが取得できること`);
    assert.equal(audit.counts.red, 0, `[${st.label}] 3色監査 🔴0 維持`);
    assert.equal(audit.counts.yellow, 0, `[${st.label}] 3色監査 🟡0 維持`);
  }
});

// ----------------------------------------------------------------------------
// 15. Step 9-2: 地震・津波・噴火（規模1〜5）実稼働・軽減・恵み・設定トグル・多重発火ゼロ
// ----------------------------------------------------------------------------
console.log('\n[15] Step 9-2: 地震・津波・噴火の実稼働・安全キャップ・軽減・恵み・巻き戻し');

test('序盤保護(1〜5日目不発)・6日目以降抽選・OFF不発＆即クリア・同日冪等・クールダウン・自動遷移', () => {
  resetSandboxWorld(ctx);
  ctx.setHazardEnabled(true);

  // 1〜5日目は必ず不発（乱数0でも保護）
  for (let d = 1; d <= 5; d++) {
    const r = ctx.rollDailyHazard(d, { randFn: () => 0.0 });
    assert.equal(r.triggered, false, `${d}日目は序盤保護で不発`);
    assert.equal(r.reason, 'safe_start');
  }

  // 6日目は乱数0で当選 → omen 開始
  const r6 = ctx.rollDailyHazard(6, { randFn: () => 0.0 });
  assert.equal(r6.triggered, true, '6日目以降は抽選当選する');
  assert.equal(r6.hazard.phase, 'omen');
  assert.ok(['quake', 'tsunami', 'eruption'].includes(r6.hazard.kind));

  // OFF切替で発生中/予兆中の災害が即クリアされ、再抽選も不発になる
  ctx.setHazardEnabled(false);
  assert.equal(ctx.getHazardState().kind, null, 'OFF切替で災害が即クリア');
  const rOff = ctx.rollDailyHazard(7, { randFn: () => 0.0 });
  assert.equal(rOff.triggered, false);
  assert.equal(rOff.reason, 'disabled');
  ctx.setHazardEnabled(true);

  // 同日冪等（不発時に lastRollDay が記録され同日2回目はスキップ）
  ctx.clearHazardState({ resetAll: true });
  const miss1 = ctx.rollDailyHazard(8, { randFn: () => 0.99 });
  assert.equal(miss1.triggered, false);
  assert.equal(miss1.reason, 'miss');
  const miss2 = ctx.rollDailyHazard(8, { randFn: () => 0.0 });
  assert.equal(miss2.triggered, false);
  assert.equal(miss2.reason, 'idempotent');

  // omen -> active -> none 遷移とクールダウン（3〜5日）
  const trig = ctx.rollDailyHazard(9, { forceTrigger: true, forceKind: 'quake', forceScale: 4 });
  assert.equal(trig.triggered, true);
  assert.equal(trig.hazard.phase, 'omen');
  let step = ctx.advanceHazardTurn({ day: 9 });
  assert.equal(step.transition, 'omen_to_active');
  let guard = 0;
  while (step.current.phase !== 'none' && guard < 10) {
    step = ctx.advanceHazardTurn({ day: 9 });
    guard++;
  }
  assert.equal(step.transition, 'ended');
  const cdUntil = step.current.cooldownUntilDay;
  assert.ok(cdUntil >= 12 && cdUntil <= 14, `クールダウン3〜5日（実測: ${cdUntil - 9}日）`);
  const rCd = ctx.rollDailyHazard(10, { randFn: () => 0.0 });
  assert.equal(rCd.triggered, false);
  assert.equal(rCd.reason, 'cooldown');
});

test('地震・津波(高台/中央安全 vs 海際低地＋収束恵み)・噴火(視界低下＆最低保証＋石)と多重発火ゼロ', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;
  const B = VW.CONST.BLOCK;
  VW.resetToDefault();

  // 1) 地震規模5：保護外 LOOSE_SOIL 崩れ＋建築耐久負荷＋impactApplied 多重発火ゼロ
  VW.set(-9, 0, -9, B.LOOSE_SOIL);
  VW.set(-9, 0, -8, B.LOOSE_SOIL);
  VW.addStructure({ id: 'st_q1', code: 'S1', name: 'かこい', type: 'shelter', structureType: 'shelter', buildState: 'built', x: -7, y: 0, z: -7, durability: 40, maxDurability: 40 });
  ctx.setHazardState({ kind: 'quake', scale: 5, phase: 'active', remainingTurns: 2, impactApplied: false });
  const impQ1 = AE.applyHazardImpactOnce();
  assert.equal(impQ1.applied, true);
  assert.equal(impQ1.collapsedSoil, 2);
  assert.equal(impQ1.affectedStructures, 1);
  assert.equal(ctx.getHazardState().impactApplied, true);
  // 2回目は多重発火しない
  const durAfterQ1 = VW.getStructures().find(s => s.id === 'st_q1').durability;
  const impQ2 = AE.applyHazardImpactOnce();
  assert.equal(impQ2.applied, false, 'impactApplied=true により多重発火ゼロ');
  assert.equal(VW.getStructures().find(s => s.id === 'st_q1').durability, durAfterQ1);

  // 2) 津波：高台(y>=1)や島中央は安全、海際低地のみ建築ダメージ＋収束時に流木/石が1〜2個打ち上がる
  resetSandboxWorld(ctx);
  VW.resetToDefault();
  assert.equal(AE.isTsunamiCoastalLowlandCell(2, 0, 2), false, '島中央は津波安全');
  assert.equal(AE.isTsunamiCoastalLowlandCell(2, 4, -8), false, '高台は津波安全');
  assert.equal(AE.isTsunamiCoastalLowlandCell(-9, 0, -9), true, '海際低地は津波対象');
  VW.addStructure({ id: 'st_center', code: 'S1', name: '中央かこい', type: 'shelter', structureType: 'shelter', buildState: 'built', x: 0, y: 0, z: 0, durability: 40, maxDurability: 40 });
  VW.addStructure({ id: 'st_coast', code: 'S2', name: '海際かこい', type: 'shelter', structureType: 'shelter', buildState: 'built', x: -9, y: 0, z: -9, durability: 40, maxDurability: 40 });
  ctx.setHazardState({ kind: 'tsunami', scale: 4, phase: 'active', remainingTurns: 1, impactApplied: false });
  const impT = AE.applyHazardImpactOnce();
  assert.equal(impT.applied, true);
  assert.equal(VW.getStructures().find(s => s.id === 'st_center').durability, 40, '島中央の建築は無傷');
  assert.ok(VW.getStructures().find(s => s.id === 'st_coast').durability < 40, '海際低地の建築のみ耐久減少');
  const endedHazard = ctx.getHazardState();
  const aft1 = AE.applyHazardAftermathOnce(endedHazard);
  assert.equal(aft1.applied, true);
  assert.ok(aft1.droppedItems.length >= 1 && aft1.droppedItems.length <= 2, '津波収束で流木/石が1〜2個打ち上がる');
  const aft2 = AE.applyHazardAftermathOnce(endedHazard);
  assert.equal(aft2.applied, false, 'aftermathApplied=true により多重発火ゼロ');

  // 3) 噴火規模4：視界低下＆最低視界保証＋石ドロップ
  resetSandboxWorld(ctx);
  VW.resetToDefault();
  const normalRangeDay = AE.getEffectiveVisionRange('nature', 6);
  ctx.setHazardState({ kind: 'eruption', scale: 4, phase: 'active', remainingTurns: 2, impactApplied: false });
  const ashRangeDay = AE.getEffectiveVisionRange('nature', 6);
  const ashRangeLateNight = AE.getEffectiveVisionRange('item', 20);
  assert.ok(ashRangeDay < normalRangeDay, '噴火発生中は視界が少し狭まる');
  assert.ok(ashRangeLateNight >= 4, '深夜でも最低視界4以上を保証');
  const impE = AE.applyHazardImpactOnce();
  assert.equal(impE.applied, true);
  assert.equal(impE.droppedItems.length, 1, '噴火規模4で保護外に石が1個落ちる');
  assert.equal(impE.droppedItems[0].id, 'stone');
});

test('建築一撃全壊防止・保護領域無傷・環境合算元気最大-2・睡眠最低+1・体力15フロア・wear/建物軽減連動', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;
  const lex = getLex(ctx);
  VW.resetToDefault();

  // 建築一撃全壊防止（満タン耐久20のLv1建築でも規模5地震で1回で0にならない）
  VW.addStructure({ id: 'st_lv1', code: 'S1', name: 'めじるし', type: 'marker', structureType: 'marker', buildState: 'built', x: -7, y: 0, z: -7, durability: 20, maxDurability: 20 });
  ctx.setHazardState({ kind: 'quake', scale: 5, phase: 'active', remainingTurns: 2, impactApplied: false });
  AE.applyHazardImpactOnce();
  const stLv1 = VW.getStructures().find(s => s.id === 'st_lv1');
  assert.ok(stLv1, '建築は消滅しない');
  assert.ok(stLv1.durability >= 11, `一撃全壊せず残耐久がある（実測: ${stLv1.durability}）`);

  // 環境（雨+深夜冷え+暴風）＋地震規模5の複合ターンでも元気環境減少は最大-2、体力は15安全フロア厳守
  ctx.setWeatherKey('rain');
  ctx.setWindState(5, 'N');
  lex.TIME_STEP = 20;
  lex.ROBOT.pos = { x: -4, y: 0, z: -4 }; // 周囲に建築なし（無防備）
  lex.life.health = 18;
  lex.life.energy = 80;
  lex.life.thirst = 80;
  lex.life.hunger = 80;
  AE.updateSixGaugesAndExp(lex.life, { ok: true, physicalResult: '周囲を見わたした', moveSteps: 0 });
  assert.equal(lex.life.energy, 80 - 1 - 2, '基本消費-1 + 環境/災害合算上限-2 = 計-3');
  assert.equal(lex.life.health, 15, '体力18→基本消費-1(17)→災害ダメージはフロア15で止まる');

  // 睡眠ターン：雨+冷え+暴風+地震でも最低+1回復保証
  lex.life.energy = 50;
  lex.life.fulfillment = 50;
  AE.updateSixGaugesAndExp(lex.life, { ok: true, isSleepingTurn: true, energyGain: 2, fulfillmentGain: 2, physicalResult: '眠った' });
  assert.ok(lex.life.energy >= 51, '睡眠元気回復は最低+1保証');
  assert.ok(lex.life.fulfillment >= 51, '睡眠充実回復は最低+1保証');

  // wear 装備による噴火軽減＆recordEquippedWearUse 連動
  resetSandboxWorld(ctx);
  VW.resetToDefault();
  ctx.setHazardState({ kind: 'eruption', scale: 5, phase: 'active', remainingTurns: 2, impactApplied: true });
  AE.addBagItem('large_leaf', 2, 1);
  AE.addBagItem('fiber', 1, 1);
  const wearCraft = AE.executeAction({
    action: 'craft', dir: 'なし', n: 1, target: 'なし',
    craft: { name: '葉のマント', intent: '風と雨をしのぐ服', materials: ['large_leaf', 'large_leaf', 'fiber'] },
    lifeObj: lex.life
  });
  assert.equal(wearCraft.ok, true);
  AE.equipItem(wearCraft.craftedItemId);
  lex.life.health = 50;
  lex.life.energy = 80;
  const actWear = { ok: true, physicalResult: '様子を見た', moveSteps: 0 };
  AE.updateSixGaugesAndExp(lex.life, actWear);
  assert.equal(actWear.hazardExposed, false, 'wear装備で噴火負荷を軽減');
  assert.equal(lex.life.health, 49, '基本消費-1のみで災害体力ダメージ0');
  assert.ok(actWear.wearUseResult && actWear.wearUseResult.recorded, 'recordEquippedWearUse へ連動');
});

await asyncTest('タイムマシン巻き戻し・セーブ/復元での災害フェーズと impactApplied フラグ整合', async () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  VW.resetToDefault();
  ctx.AICommCore.clearTimeMachine();

  // 地震 omen(残り1T) → 1ターン実行で active 遷移＆impactApplied=true → rewindOneTurn で omen＆impactApplied=false へ完全復元
  VW.addStructure({ id: 'st_tm', code: 'S1', name: 'かこい', type: 'shelter', structureType: 'shelter', buildState: 'built', x: -7, y: 0, z: -7, durability: 40, maxDurability: 40 });
  ctx.setHazardState({ kind: 'quake', scale: 3, phase: 'omen', remainingTurns: 1, lastRollDay: 6, impactApplied: false, aftermathApplied: false });
  const turnRes = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { recordTimeMachine: true });
  assert.equal(turnRes.ok, true);
  const afterHz = ctx.getHazardState();
  assert.equal(afterHz.phase, 'active');
  assert.equal(afterHz.impactApplied, true, 'active 突入で1回衝撃が適用されフラグが立つ');
  assert.ok(VW.getStructures().find(s => s.id === 'st_tm').durability < 40);

  // セーブ＆ロードで impactApplied=true が保持されること
  assert.equal(ctx.saveWorldState(), true);
  ctx.clearHazardState({ resetAll: true });
  ctx.loadLocalWorldState();
  assert.equal(ctx.getHazardState().impactApplied, true, 'セーブ復元後も impactApplied=true を維持');

  // タイムマシン1手戻しで omen・impactApplied=false・建築耐久40 へ完全復元
  const rew = ctx.AICommCore.rewindOneTurn();
  assert.equal(Boolean(rew && rew.ok), true);
  const rewHz = ctx.getHazardState();
  assert.equal(rewHz.phase, 'omen');
  assert.equal(rewHz.impactApplied, false);
  assert.equal(VW.getStructures().find(s => s.id === 'st_tm').durability, 40);
});

test('Step 9-2 全3災害（予兆・発生中）での ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const cases = [
    { kind: 'quake', phase: 'omen', scale: 2 },
    { kind: 'quake', phase: 'active', scale: 5 },
    { kind: 'tsunami', phase: 'omen', scale: 3 },
    { kind: 'tsunami', phase: 'active', scale: 5 },
    { kind: 'eruption', phase: 'omen', scale: 2 },
    { kind: 'eruption', phase: 'active', scale: 5 }
  ];
  const forbidden = ['impactApplied', 'aftermathApplied', 'quake', 'tsunami', 'eruption', '規模', 'scale', 'cooldown', '確率', '高台へ', '避難しろ'];
  for (const c of cases) {
    resetSandboxWorld(ctx);
    ctx.setHazardState({ kind: c.kind, scale: c.scale, phase: c.phase, remainingTurns: 2 });
    const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
    assert.equal(prompt.includes('/ 様子:'), true, `[${c.kind}:${c.phase}] 自然な様子描写あり`);
    for (const f of forbidden) {
      assert.equal(prompt.includes(f), false, `[${c.kind}:${c.phase}] 禁止語 "${f}" 非露出`);
    }
    const audit = AE.getCommandAuditData();
    assert.equal(audit.counts.red, 0, `[${c.kind}:${c.phase}] 🔴0`);
    assert.equal(audit.counts.yellow, 0, `[${c.kind}:${c.phase}] 🟡0`);
  }
});

// ----------------------------------------------------------------------------
// [16] Step 10-A1: 人間操作モード（独立保存・基本行動・睡眠共通化・ロック＆中断・AI復帰）
// ----------------------------------------------------------------------------
console.log('\n[16] Step 10-A1: 人間操作モード（共通入口・睡眠連動・安全中断・非干渉）');

test('ai_control_mode_v1 の保存・読込・不正値フォールバック・WORLD_SAVE_KEY＆タイムマシン非干渉', () => {
  resetSandboxWorld(ctx);
  const saveKey = 'ais_island_voxel_save_v4';
  ctx.safeStorage.removeItem('ai_control_mode_v1');
  assert.equal(ctx.getControlMode(), 'ai', '未設定時は既定 ai');
  assert.equal(ctx.isHumanControlMode(), false);

  // 不正値は ai へ安全フォールバック
  ctx.safeStorage.setItem('ai_control_mode_v1', 'invalid_mode_xyz');
  assert.equal(ctx.getControlMode(), 'ai', '不正値は ai にフォールバック');

  // human 切替＆独立キー保存
  assert.equal(ctx.setControlMode('human', { skipInterrupt: true }), 'human');
  assert.equal(ctx.safeStorage.getItem('ai_control_mode_v1'), 'human');
  assert.equal(ctx.isHumanControlMode(), true);

  // WORLD_SAVE_KEY 保存本体へ操作モードが混入せず、ロード・タイムマシンでも上書きされないこと
  assert.equal(ctx.saveWorldState(), true);
  const savedRaw = JSON.parse(ctx.safeStorage.getItem(saveKey));
  assert.equal('controlMode' in savedRaw, false, 'WORLD_SAVE_KEY へ controlMode 非混入');

  ctx.setControlMode('ai', { skipInterrupt: true });
  ctx.loadLocalWorldState();
  assert.equal(ctx.getControlMode(), 'ai', 'ロードで操作モードが戻らない');

  ctx.setControlMode('human', { skipInterrupt: true });
  ctx.AICommCore.clearTimeMachine();
  assert.equal(ctx.getControlMode(), 'human', 'タイムマシン消去でも操作モード非干渉');
  ctx.setControlMode('ai', { skipInterrupt: true });
});

await asyncTest('人間操作モード（通信OFF・APIキー未設定）での全主要基本行動・装備着脱の正式確定', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  const saveKey = 'ais_island_voxel_save_v4';
  ctx.AICommCore.setEnabled(false);
  ctx.safeStorage.removeItem('api_groq');
  ctx.setControlMode('human');

  // 持ち物にリンゴ・石・移動装備を用意
  AE.addBagItem('apple', 2);
  AE.addBagItem('stone', 2);
  AE.state.bag.push({
    id: 'craft_mob_test',
    name: '草のわらじ',
    count: 1,
    crafted: true,
    craftKind: 'tool',
    equipSlot: 'mobility',
    moveTier: 2,
    toolTags: [],
    durability: 5,
    maxDurability: 5,
    sourceMaterials: ['fiber', 'grass']
  });

  // 1) move（時計進行・記憶記録・空thought時のphysicalResult表示）
  const stepBefore = lex.TIME_STEP;
  const rMove = await ctx.AICommCore.executeTurnDecision({ action: 'move', dir: '前', n: 2, target: 'なし' }, { source: 'human' });
  assert.equal(rMove.ok, true);
  assert.equal(rMove.actionRes.ok, true);
  assert.equal(lex.TIME_STEP, stepBefore + 1, '移動で時計が1ターン進行');
  assert.ok(lex.ROBOT.memoryReport.recent.length >= 1, '記憶レポートに記録される');
  assert.equal(ctx.AICommCore.getLastTurnAudit().thoughtText, rMove.actionRes.physicalResult, '空thought時はphysicalResultが反映される');

  // 2) posture / play / rest
  const rPos = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { source: 'human' });
  assert.equal(rPos.ok, true);
  const rPlay = await ctx.AICommCore.executeTurnDecision({ action: 'play', dir: 'なし', n: 1, target: 'なし' }, { source: 'human' });
  assert.equal(rPlay.ok, true);
  const rRest = await ctx.AICommCore.executeTurnDecision({ action: 'rest', dir: 'なし', n: 1, target: 'なし' }, { source: 'human' });
  assert.equal(rRest.ok, true);

  // 3) eat（0ターン回復：5ゲージのどれかが100未満なら回復し時計非進行）
  lex.life.hunger = 70;
  const stepBeforeEat = lex.TIME_STEP;
  const rEat = await ctx.AICommCore.executeTurnDecision({ action: 'eat', dir: 'なし', n: 1, target: 'リンゴ' }, { source: 'human' });
  assert.equal(rEat.ok, true);
  assert.equal(rEat.actionRes.ok, true);
  assert.equal(lex.TIME_STEP, stepBeforeEat, '0ターン回復では時計が進まない');
  assert.ok(lex.life.hunger > 70, 'リンゴで空腹回復');

  // 4) place → pickup → throw
  const placeDir = ctx.resolveHumanAutoDir('place', '石');
  const rPlace = await ctx.AICommCore.executeTurnDecision({ action: 'place', dir: placeDir, n: 1, target: '石' }, { source: 'human' });
  assert.equal(rPlace.ok, true);
  assert.equal(rPlace.actionRes.ok, true);

  const pickDir = ctx.resolveHumanAutoDir('pickup', 'なし');
  const rPick = await ctx.AICommCore.executeTurnDecision({ action: 'pickup', dir: pickDir, n: 1, target: 'なし' }, { source: 'human' });
  assert.equal(rPick.ok, true);
  assert.equal(rPick.actionRes.ok, true);

  const throwDir = ctx.resolveHumanAutoDir('throw', '石');
  const rThrow = await ctx.AICommCore.executeTurnDecision({ action: 'throw', dir: throwDir, n: 1, target: '石' }, { source: 'human' });
  assert.equal(rThrow.ok, true);
  assert.equal(rThrow.actionRes.ok, true);

  // 5) 装備着脱（interact）→ 歩数上限 5→10→5
  assert.equal(AE.getMoveLimits().walkMaxStep, 5);
  const rEquip = await ctx.AICommCore.executeTurnDecision({ action: 'interact', dir: 'なし', n: 1, target: '草のわらじ' }, { source: 'human' });
  assert.equal(rEquip.ok, true);
  assert.equal(rEquip.actionRes.ok, true);
  assert.equal(AE.getMoveLimits().walkMaxStep, 10, '移動装備装着で最大歩数が10に拡張');

  const rUnequip = await ctx.AICommCore.executeTurnDecision({ action: 'interact', dir: 'なし', n: 1, target: '草のわらじ' }, { source: 'human' });
  assert.equal(rUnequip.ok, true);
  assert.equal(rUnequip.actionRes.ok, true);
  assert.equal(AE.getMoveLimits().walkMaxStep, 5, '装備解除で最大歩数が5へ復帰');

  // 6) 湧き水そばへ移動して drink ＆ dig
  lex.ROBOT.pos = { x: 5, y: 0, z: 0 };
  lex.life.thirst = 50;
  const drinkDir = ctx.resolveHumanAutoDir('drink', '湧き水');
  const rDrink = await ctx.AICommCore.executeTurnDecision({ action: 'drink', dir: drinkDir, n: 1, target: '湧き水' }, { source: 'human' });
  assert.equal(rDrink.ok, true);
  assert.equal(rDrink.actionRes.ok, true);
  assert.ok(lex.life.thirst > 50, '湧き水で水分回復');

  const digDir = ctx.resolveHumanAutoDir('dig', 'なし');
  const rDig = await ctx.AICommCore.executeTurnDecision({ action: 'dig', dir: digDir, n: 1, target: 'なし' }, { source: 'human' });
  assert.equal(rDig.ok, true);
  assert.equal(rDig.actionRes.ok, true);

  // 裏能力蓄積＆セーブ整合
  const saved = JSON.parse(ctx.safeStorage.getItem(saveKey));
  assert.ok(saved && saved.saveVersion === 2, '人間操作後も WORLD_SAVE_KEY が正常保存されている');
  assert.ok(lex.ROBOT.abilities.hidden.stamina >= 1 || lex.ROBOT.abilities.hidden.forage >= 1, '裏能力が自動蓄積されている');
  ctx.setControlMode('ai');
});

await asyncTest('人間操作 sleep 開始→executeTurnDecision 経由の睡眠自動スキップ完了・起床復帰＆タイムマシン整合', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  ctx.AICommCore.setEnabled(false);
  ctx.AICommCore.clearTimeMachine();
  ctx.setControlMode('human');
  lex.life.health = 60;
  lex.life.energy = 50;
  lex.life.fulfillment = 40;

  // 1ターン目：sleep 開始（屋外 Tier 1：計5T、残り4Tになる）
  const rStart = await ctx.AICommCore.executeTurnDecision({ action: 'sleep', dir: 'なし', n: 1, target: 'なし' }, { source: 'human' });
  assert.equal(rStart.ok, true);
  assert.equal(rStart.actionRes.ok, true);
  assert.ok(AE.state.sleepTurnsLeft > 0, 'sleep開始で sleepTurnsLeft > 0');
  const leftAfterStart = AE.state.sleepTurnsLeft;

  // 残りターンを executeTurnDecision 経由で進めると自動で applySleepAutoTurn が走る
  let guard = 0;
  let lastSleepOut = null;
  while (AE.state.sleepTurnsLeft > 0 && guard < 10) {
    lastSleepOut = await ctx.AICommCore.executeTurnDecision({ action: 'sleep', dir: 'なし', n: 1, target: 'なし' }, { source: 'human' });
    assert.equal(lastSleepOut.ok, true);
    assert.equal(lastSleepOut.skippedSleep, true, '睡眠中は共通入口で applySleepAutoTurn へ流れる');
    guard++;
  }
  assert.equal(guard, leftAfterStart, '残りターン分ちょうどで睡眠完了');
  assert.equal(AE.state.sleepTurnsLeft, 0, '起床後は sleepTurnsLeft === 0');
  assert.equal(lex.ROBOT.posture, 'stand', '起床後に立ち姿勢へ復帰');
  assert.equal(ctx.AICommCore.getLastTurnAudit().modelId, '睡眠中（人間操作）', '人間操作向け睡眠ラベル');
  assert.equal(ctx.AICommCore.getLastTurnAudit().thoughtText.includes('通信お休み中'), false, '人間モードでは通信お休み中文言を出さない');

  // タイムマシン1手戻しで睡眠残り1ターン状態へ正しく巻き戻ること
  const rew = ctx.AICommCore.rewindOneTurn();
  assert.equal(Boolean(rew && rew.ok), true);
  assert.equal(AE.state.sleepTurnsLeft, 1, 'タイムマシン巻き戻しで睡眠残り1ターンへ復元');
  ctx.setControlMode('ai');
});

await asyncTest('gameOverTimerId 待機中の二重操作ブロック＆AI通信待ち/1.4秒待ち中の人間モード切替で即中断・無汚染', async () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  ctx.setControlMode('human');

  // A) ゲームオーバー発生→2秒復帰タイマー待機中は executeTurnDecision が busy ブロックされること
  const origSetTimeout = ctx.setTimeout;
  const origClearTimeout = ctx.clearTimeout;
  const pendingTimers = new Map();
  let nextTimerId = 100;
  ctx.setTimeout = (cb, ms) => {
    const id = nextTimerId++;
    pendingTimers.set(id, { cb, ms });
    return id;
  };
  ctx.clearTimeout = (id) => { pendingTimers.delete(id); };

  try {
    lex.life.health = 1;
    lex.life.hunger = 0;
    lex.life.thirst = 0;
    const rGo = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { source: 'human' });
    assert.equal(rGo.ok, true);
    assert.equal(rGo.actionRes.gameOver, true, '体力0でゲームオーバー発火');
    assert.equal(ctx.AICommCore.isActionLocked(), true, '2秒復帰待ち中は isActionLocked === true');

    const rBlocked = await ctx.AICommCore.executeTurnDecision({ action: 'move', dir: '前', n: 1, target: 'なし' }, { source: 'human' });
    assert.equal(rBlocked.ok, false);
    assert.equal(rBlocked.busy, true, 'gameOverTimerId 待機中の二重操作を確実にブロック');

    // キャンセルで後片付け
    ctx.AICommCore.cancelPendingTurnStages('テスト後片付け');
    assert.equal(ctx.AICommCore.isActionLocked(), false, 'キャンセル後はロック解放');
  } finally {
    ctx.setTimeout = origSetTimeout;
    ctx.clearTimeout = origClearTimeout;
  }

  // B) AI通信待ち中に人間モードへ切り替えると即abort＆盤面無汚染＆ロック非固着
  resetSandboxWorld(ctx);
  ctx.setControlMode('ai', { skipInterrupt: true });
  ctx.AICommCore.setEnabled(true);
  const stepBeforeAi = lex.TIME_STEP;
  let abortedFlag = false;
  const origReq = ctx.AI_SYS.api.requestDecision;
  const origAbort = ctx.AI_SYS.api.abortActiveRequest;
  ctx.AI_SYS.api.abortActiveRequest = () => { abortedFlag = true; return true; };
  ctx.AI_SYS.api.requestDecision = () => new Promise(resolve => {
    setTimeout(() => resolve({ ok: true, aborted: abortedFlag, data: { action: 'move', dir: '前', n: 1, target: 'なし', thought: '歩くよ' }, modelId: 'mock' }), 40);
  });

  const aiPromise = ctx.AI_SYS.core.runTurn();
  assert.equal(ctx.AICommCore.isTurnBusy(), true, 'AI通信待ち中は busy');
  ctx.setControlMode('human');
  await aiPromise;
  assert.equal(abortedFlag, true, 'モード切替で進行中API通信が即abortされる');
  assert.equal(lex.TIME_STEP, stepBeforeAi, '中断されたAIターンが盤面・時計を汚染しない');
  assert.equal(ctx.AICommCore.isTurnBusy(), false, '切替後にロックが固着しない');

  ctx.AI_SYS.api.requestDecision = origReq;
  ctx.AI_SYS.api.abortActiveRequest = origAbort;
  ctx.AICommCore.setEnabled(false);
  ctx.setControlMode('ai');
});

await asyncTest('人間操作後にAIモード復帰しても ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 を維持', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  ctx.AICommCore.setEnabled(false);
  ctx.setControlMode('human');

  // 人間操作で数ターン進める
  await ctx.AICommCore.executeTurnDecision({ action: 'move', dir: '前', n: 2, target: 'なし' }, { source: 'human' });
  await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { source: 'human' });
  await ctx.AICommCore.executeTurnDecision({ action: 'play', dir: 'なし', n: 1, target: 'なし' }, { source: 'human' });

  // AIモードへ復帰
  ctx.setControlMode('ai');
  assert.equal(ctx.getControlMode(), 'ai');

  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = ['ai_control_mode_v1', 'human', '人間操作', '操作モード', 'executeTurnDecision'];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" が露出しないこと`);
  }
  const audit = AE.getCommandAuditData();
  assert.equal(audit.counts.red, 0, 'AIモード復帰後の3色監査 🔴0');
  assert.equal(audit.counts.yellow, 0, 'AIモード復帰後の3色監査 🟡0');
});

// ----------------------------------------------------------------------------
// [17] Step 10-A2: 人間操作 工作・建築UIペイロード＆3Dタップ移動/調査補助
// ----------------------------------------------------------------------------
console.log('\n[17] Step 10-A2: 人間操作 工作・建築入力＆3Dタップ補助');

await asyncTest('人間操作 craft ペイロード組み立て（空欄名補完・ねらい別・修理）と道具/移動/wear/料理/修理の正式確定', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  ctx.AICommCore.setEnabled(false);
  ctx.setControlMode('human');

  // 素材を用意
  AE.addBagItem('branch', 4);
  AE.addBagItem('fiber', 4);
  AE.addBagItem('stone', 4);
  AE.addBagItem('large_leaf', 4);
  AE.addBagItem('apple', 2);
  AE.addBagItem('coconut', 2);

  // 1) 道具クラフト（空欄名自動補完）
  const dTool = ctx.buildHumanCraftDecision({ mode: 'create', materials: ['branch', 'stone'], preset: 'tool', name: '' });
  assert.ok(dTool && dTool.craft.name === '枝の道具', '空欄名が自動補完される');
  const rTool = await ctx.AICommCore.executeTurnDecision(dTool, { source: 'manual', skipThoughtPause: true });
  assert.equal(rTool.ok, true);
  assert.equal(rTool.actionRes.ok, true, '道具クラフト成功');

  // 2) 移動装備クラフト（cord含む＋mobilityねらい）
  const dMob = ctx.buildHumanCraftDecision({ mode: 'create', materials: ['fiber', 'branch'], preset: 'mobility', name: '' });
  assert.ok(dMob && dMob.craft.name === '繊維のわらじ');
  const rMob = await ctx.AICommCore.executeTurnDecision(dMob, { source: 'manual', skipThoughtPause: true });
  assert.equal(rMob.ok, true);
  assert.equal(rMob.actionRes.ok, true, '移動装備クラフト成功');
  const mobItem = AE.state.bag.find(s => s && s.equipSlot === 'mobility');
  assert.ok(mobItem && mobItem.moveTier >= 2, 'equipSlot=mobility が付与される');

  // 3) 防寒・雨具（wear）クラフト
  const dWear = ctx.buildHumanCraftDecision({ mode: 'create', materials: ['large_leaf', 'fiber'], preset: 'wear', name: '' });
  assert.ok(dWear && dWear.craft.name === '大きな葉のマント');
  const rWear = await ctx.AICommCore.executeTurnDecision(dWear, { source: 'manual', skipThoughtPause: true });
  assert.equal(rWear.ok, true);
  assert.equal(rWear.actionRes.ok, true, 'wear装備クラフト成功');
  const wearItem = AE.state.bag.find(s => s && s.equipSlot === 'wear');
  assert.ok(wearItem, 'equipSlot=wear が付与される');

  // 4) 回復料理クラフト（shape='dish'）
  const dFood = ctx.buildHumanCraftDecision({ mode: 'create', materials: ['apple', 'coconut'], preset: 'food', name: '' });
  assert.equal(dFood.craft.shape, 'dish');
  const rFood = await ctx.AICommCore.executeTurnDecision(dFood, { source: 'manual', skipThoughtPause: true });
  assert.equal(rFood.ok, true);
  assert.equal(rFood.actionRes.ok, true, '回復料理クラフト成功');

  // 5) 傷んだ移動装備の修理クラフト
  mobItem.durability = 2;
  const dRep = ctx.buildHumanCraftDecision({ mode: 'repair', repairTarget: mobItem.name, repairMaterial: 'stone' });
  const rRep = await ctx.AICommCore.executeTurnDecision(dRep, { source: 'manual', skipThoughtPause: true });
  assert.equal(rRep.ok, true);
  assert.equal(rRep.actionRes.ok, true, '修理クラフト成功');
  assert.equal(mobItem.durability, 5, '修理で耐久が5へ全回復');
  ctx.setControlMode('ai');
});

await asyncTest('人間操作 build ペイロード組み立て（空き地方向・空欄名・隣接target）と新規/追加強化/修繕の正式確定', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;
  VW.resetToDefault();
  ctx.AICommCore.setEnabled(false);
  ctx.setControlMode('human');

  AE.addBagItem('branch', 6);
  AE.addBagItem('stone', 6);
  AE.addBagItem('large_leaf', 4);

  // 1) 新規建築（dir='auto' で空き地自動補完・空欄名補完）
  const dNew = ctx.buildHumanBuildDecision({ mode: 'new', materials: ['branch', 'stone', 'large_leaf'], style: 'shelter', dir: 'auto', name: '' });
  assert.ok(dNew && dNew.dir && dNew.dir !== 'auto', '空き地方向が自動補完される');
  assert.equal(dNew.build.name, 'かこい', 'スタイル既定名が自動補完される');
  const rNew = await ctx.AICommCore.executeTurnDecision(dNew, { source: 'manual', skipThoughtPause: true });
  assert.equal(rNew.ok, true);
  assert.equal(rNew.actionRes.ok, true, '新規建築成功');

  const builtSt = VW.getStructures().find(s => s && s.id === rNew.actionRes.builtStructureId) || VW.getStructures()[0];
  assert.ok(builtSt && builtSt.code, '建築物が生成される');
  const invCount = (s) => Array.isArray(s && s.investedMaterials) ? s.investedMaterials.length : Number((s && s.investedMaterials) || 0);
  const invBefore = invCount(builtSt);

  // 2) 隣接建築への追加強化（target 指定）
  const dUpg = ctx.buildHumanBuildDecision({ mode: 'upgrade', targetCode: builtSt.code, materials: ['stone'] });
  assert.equal(dUpg.target, builtSt.code);
  const rUpg = await ctx.AICommCore.executeTurnDecision(dUpg, { source: 'manual', skipThoughtPause: true });
  assert.equal(rUpg.ok, true);
  assert.equal(rUpg.actionRes.ok, true, '追加強化成功');
  const afterUpg = VW.getStructures().find(s => s && s.id === builtSt.id);
  assert.ok(invCount(afterUpg) > invBefore, '投入素材が加算される');

  // 3) 傷んだ隣接建築の修繕（耐久回復）
  const maxDur = Number(afterUpg.maxDurability || 40);
  VW.updateStructure(builtSt.id, { durability: 10 });
  const dFix = ctx.buildHumanBuildDecision({ mode: 'upgrade', targetCode: builtSt.code, materials: ['branch'] });
  const rFix = await ctx.AICommCore.executeTurnDecision(dFix, { source: 'manual', skipThoughtPause: true });
  assert.equal(rFix.ok, true);
  assert.equal(rFix.actionRes.ok, true, '建築修繕成功');
  const afterFix = VW.getStructures().find(s => s && s.id === builtSt.id);
  assert.ok(Number(afterFix.durability) > 10 && Number(afterFix.durability) <= maxDur, '建築耐久が回復');
  ctx.setControlMode('ai');
});

test('3Dタップ決定ヘルパー resolveHumanTapDecision の全分岐（足元・遠距離クランプ・近距離対象・ガード）', () => {
  resetSandboxWorld(ctx);
  const plain = (o) => JSON.parse(JSON.stringify(o));
  const baseCtx = { isHuman: true, modalOpen: false, sleepTurnsLeft: 0, isLocked: false, pos: { x: 2, y: 0, z: 2 }, rotY: Math.PI, walkMaxStep: 5 };

  // 1) AIモード・睡眠中・モーダル表示中・ロック中は常に null
  assert.equal(ctx.resolveHumanTapDecision({ kind: 'ground', x: 2, y: 0, z: 0 }, Object.assign({}, baseCtx, { isHuman: false })), null, 'AIモードは無効');
  assert.equal(ctx.resolveHumanTapDecision({ kind: 'ground', x: 2, y: 0, z: 0 }, Object.assign({}, baseCtx, { sleepTurnsLeft: 2 })), null, '睡眠中は無効');
  assert.equal(ctx.resolveHumanTapDecision({ kind: 'ground', x: 2, y: 0, z: 0 }, Object.assign({}, baseCtx, { modalOpen: true })), null, 'モーダル中は無効');
  assert.equal(ctx.resolveHumanTapDecision({ kind: 'ground', x: 2, y: 0, z: 0 }, Object.assign({}, baseCtx, { isLocked: true })), null, 'ロック中は無効');

  // 2) 足元地面タップは誤タップ防止で null
  assert.equal(ctx.resolveHumanTapDecision({ kind: 'ground', x: 2, y: 0, z: 2 }, baseCtx), null, '足元地面は無視');

  // 3) 遠距離地面タップ → 相対8方向＆walkMaxStepクランプ（rotY=PIで前=-Z、距離8→5歩へクランプ）
  const dFarGround = plain(ctx.resolveHumanTapDecision({ kind: 'ground', x: 2, y: 0, z: -6 }, baseCtx));
  assert.deepEqual(dFarGround, { action: 'move', dir: '前', n: 5, target: 'なし' });
  const dFarGroundEquip = plain(ctx.resolveHumanTapDecision({ kind: 'ground', x: 2, y: 0, z: -6 }, Object.assign({}, baseCtx, { walkMaxStep: 10 })));
  assert.equal(dFarGroundEquip.n, 8, '移動装備ありならwalkMaxStep=10まで歩ける');

  // 4) 近距離の自然物・建築物・落ち物・湧き水 → interact / pickup / drink
  const dNatNear = plain(ctx.resolveHumanTapDecision({ kind: 'nature', x: 2, y: 0, z: 1, targetCode: 'N1', targetName: 'りんごの木' }, baseCtx));
  assert.deepEqual(dNatNear, { action: 'interact', dir: '前', n: 1, target: 'N1' });

  const dItemNear = plain(ctx.resolveHumanTapDecision({ kind: 'item', x: 3, y: 0, z: 2, targetName: '枝' }, baseCtx));
  assert.deepEqual(dItemNear, { action: 'pickup', dir: '右', n: 1, target: '枝' });

  const dSpringNear = plain(ctx.resolveHumanTapDecision({ kind: 'spring', x: 1, y: 0, z: 2, targetName: '湧き水' }, baseCtx));
  assert.deepEqual(dSpringNear, { action: 'drink', dir: '左', n: 1, target: '湧き水' });

  // 5) 遠距離の自然物 → 接近 move（target指定）
  const dNatFar = plain(ctx.resolveHumanTapDecision({ kind: 'nature', x: 5, y: 0, z: 4, targetCode: 'N1', targetName: 'りんごの木' }, baseCtx));
  assert.equal(dNatFar.action, 'move');
  assert.equal(dNatFar.target, 'N1');
  assert.equal(dNatFar.n, 3);
});

await asyncTest('人間操作で工作・建築した後にAIモード復帰してもネタバレゼロ＆3色監査 🔴0・🟡0 を維持', async () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  ctx.AICommCore.setEnabled(false);
  ctx.setControlMode('human');
  AE.addBagItem('branch', 4);
  AE.addBagItem('stone', 4);

  const dCraft = ctx.buildHumanCraftDecision({ mode: 'create', materials: ['branch', 'stone'], preset: 'tool', name: '' });
  await ctx.AICommCore.executeTurnDecision(dCraft, { source: 'manual', skipThoughtPause: true });
  const dBuild = ctx.buildHumanBuildDecision({ mode: 'new', materials: ['branch', 'stone'], style: 'marker', dir: 'auto', name: '' });
  await ctx.AICommCore.executeTurnDecision(dBuild, { source: 'manual', skipThoughtPause: true });

  ctx.setControlMode('ai');
  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = ['buildHumanCraftDecision', 'buildHumanBuildDecision', 'resolveHumanTapDecision', 'ai_control_mode_v1', '人間操作'];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" 非露出`);
  }
  const audit = AE.getCommandAuditData();
  assert.equal(audit.counts.red, 0, '工作・建築後のAI復帰で 🔴0');
  assert.equal(audit.counts.yellow, 0, '工作・建築後のAI復帰で 🟡0');
});

// ----------------------------------------------------------------------------
// 18. Step 10-B1: タイトル画面オーバーレイ・セーブ判定・導線＆誤発火ガード
// ----------------------------------------------------------------------------
console.log('\n[18] Step 10-B1: タイトル画面オーバーレイ・セーブ判定・導線＆誤発火ガード');

test('hasSavedWorld() の正常セーブ / 空 / 破損セーブ（復旧後 false＋警告保留）と getInitialSaveSummary()', () => {
  resetSandboxWorld(ctx);
  assert.ok(ctx.TITLE_SCREEN_CONFIG && ctx.TITLE_SCREEN_CONFIG.title, 'TITLE_SCREEN_CONFIG が定義されていること');

  // 1) 空状態
  vm.runInContext('safeStorage.removeItem(WORLD_SAVE_KEY);', ctx);
  assert.equal(ctx.hasSavedWorld(), false, '空セーブ時は hasSavedWorld() === false');
  const emptySum = ctx.getInitialSaveSummary();
  assert.equal(emptySum.hasSave, false);
  assert.equal(emptySum.summaryText, '');

  // 2) 正常セーブあり（3日目・雨）
  vm.runInContext(`
    GAME_DAY = 3;
    TIME_STEP = 5;
    setWeatherKey('rain');
    saveWorldState();
  `, ctx);
  assert.equal(ctx.hasSavedWorld(), true, '正常セーブ時は hasSavedWorld() === true');
  const validSum = ctx.getInitialSaveSummary();
  assert.equal(validSum.hasSave, true);
  assert.equal(validSum.day, 3);
  assert.equal(validSum.weatherKey, 'rain');
  assert.ok(validSum.summaryText.includes('3日目'), 'サマリーに日数が含まれること');
  assert.ok(validSum.summaryText.includes('雨'), 'サマリーに天気が含まれること');

  // 3) 破損セーブ（不正JSON）→ loadLocalWorldState() で削除・復旧後 false ＆警告トースト保留
  const toasted = [];
  const prevToast = ctx.showToast;
  ctx.showToast = (msg) => { toasted.push(String(msg || '')); };
  try {
    vm.runInContext(`safeStorage.setItem(WORLD_SAVE_KEY, '{broken_json');`, ctx);
    const loadRes = ctx.loadLocalWorldState();
    assert.equal(loadRes.corrupted, true, '破損セーブが検知されること');
    assert.equal(ctx.hasSavedWorld(), false, '破損復旧後は hasSavedWorld() === false');
    const corrSum = ctx.getInitialSaveSummary();
    assert.equal(corrSum.hasSave, false);
    assert.equal(corrSum.corruptedRecovered, true, 'corruptedRecovered が true であること');
    // タイトルを閉じて島へ入ったタイミングで保留トーストが1回だけ出る
    ctx.openTitleScreen();
    assert.equal(toasted.length, 0, 'タイトル表示中は警告トーストが誤発火しないこと');
    ctx.closeTitleScreen({ flushWarning: true });
    assert.equal(toasted.length, 1, '島入場時に破損警告トーストが1回表示されること');
    ctx.closeTitleScreen({ flushWarning: true });
    assert.equal(toasted.length, 1, '2回目は重複表示されないこと');
  } finally {
    ctx.showToast = prevToast;
  }
});

await asyncTest('isTitleScreenOpen() === true のとき executeTurnDecision()・runTurn() がブロックされ無汚染', async () => {
  resetSandboxWorld(ctx);
  vm.runInContext(`
    GAME_DAY = 2;
    TIME_STEP = 4;
    life.health = 88;
    life.energy = 77;
    saveWorldState();
  `, ctx);
  const saveBefore = vm.runInContext('safeStorage.getItem(WORLD_SAVE_KEY)', ctx);
  const posBefore = JSON.parse(JSON.stringify(getLex(ctx).ROBOT.pos));

  ctx.openTitleScreen();
  assert.equal(ctx.isTitleScreenOpen(), true, 'タイトル画面が開いていること');

  const resExec = await ctx.AICommCore.executeTurnDecision({ action: 'move', dir: '前', n: 1, target: 'なし' }, { source: 'manual', skipThoughtPause: true });
  assert.equal(resExec.ok, false);
  assert.equal(resExec.blocked, true);
  assert.equal(resExec.reason, 'title_screen');

  const resRun = await ctx.AI_SYS.core.runTurn();
  assert.equal(resRun.ok, false);
  assert.equal(resRun.blocked, true);
  assert.equal(resRun.reason, 'title_screen');

  const lexAfter = getLex(ctx);
  assert.equal(lexAfter.GAME_DAY, 2, 'GAME_DAY が無汚染');
  assert.equal(lexAfter.TIME_STEP, 4, 'TIME_STEP が無汚染');
  assert.equal(lexAfter.life.health, 88, '体力が無汚染');
  assert.equal(lexAfter.life.energy, 77, '元気が無汚染');
  assert.deepEqual(JSON.parse(JSON.stringify(lexAfter.ROBOT.pos)), posBefore, '座標が無汚染');
  assert.equal(vm.runInContext('safeStorage.getItem(WORLD_SAVE_KEY)', ctx), saveBefore, 'セーブデータが無汚染');

  ctx.closeTitleScreen({ flushWarning: false });
});

await asyncTest('openTitleScreen() で安全中断＆セーブ保持のまま再入室、およびセーブあり新規開始（resetGameDirectly）整合', async () => {
  resetSandboxWorld(ctx);
  vm.runInContext(`
    GAME_DAY = 4;
    TIME_STEP = 9;
    life.health = 72;
    saveWorldState();
  `, ctx);
  assert.equal(ctx.hasSavedWorld(), true);

  // 1) 設定からタイトルへ戻る → セーブ保持のままタイトル表示 → つづきから再入室
  const openRes = ctx.openTitleScreen({ reason: 'タイトルへ戻る' });
  assert.equal(openRes.ok, true);
  assert.equal(openRes.hasSave, true);
  assert.equal(ctx.isTitleScreenOpen(), true);
  assert.equal(ctx.hasSavedWorld(), true, 'タイトルへ戻ってもセーブが消えないこと');

  ctx.continueGameFromTitle();
  assert.equal(ctx.isTitleScreenOpen(), false, 'つづきからでタイトルが閉じること');
  assert.equal(getLex(ctx).GAME_DAY, 4, '4日目の状態がそのまま保持されていること');
  assert.equal(getLex(ctx).TIME_STEP, 9, 'ターン時刻が保持されていること');

  // 2) セーブあり状態で「はじめから」→ 確認キャンセル時は維持、OK時は1日目へ安全初期化（リロード不要）
  ctx.openTitleScreen();
  const prevConfirm = ctx.confirm;
  try {
    ctx.confirm = () => false;
    const cancelRes = ctx.startNewGameFromTitle();
    assert.equal(cancelRes.cancelled, true, '確認キャンセル時は新規開始しないこと');
    assert.equal(ctx.isTitleScreenOpen(), true, 'キャンセル時はタイトル画面のまま');
    assert.equal(ctx.hasSavedWorld(), true, 'キャンセル時はセーブ維持');

    ctx.confirm = () => true;
    const newRes = ctx.startNewGameFromTitle();
    assert.equal(newRes.ok, true);
    assert.equal(newRes.reset, true);
    assert.equal(ctx.isTitleScreenOpen(), false, '新規開始でタイトルが閉じること');
    assert.equal(ctx.hasSavedWorld(), false, '旧セーブが消去されていること');
    assert.equal(getLex(ctx).GAME_DAY, 1, '1日目へ初期化されること');
    assert.equal(getLex(ctx).TIME_STEP, 0, '朝0ターン目へ初期化されること');
    assert.equal(getLex(ctx).life.health, 100, '体力100へ初期化されること');
    assert.equal(getLex(ctx).life.fulfillment, 60, '充実60へ初期化されること');
  } finally {
    ctx.confirm = prevConfirm;
  }
});

test('タイトル開閉後の ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  ctx.openTitleScreen();
  ctx.continueGameFromTitle();
  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = ['TITLE_SCREEN_CONFIG', 'title-screen-overlay', 'openTitleScreen', 'hasSavedWorld', 'タイトル画面'];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" 非露出`);
  }
  const audit = ctx.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0, 'タイトル開閉後の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, 'タイトル開閉後の 🟡0 維持');
});

// ----------------------------------------------------------------------------
// 19. Step 10-B2: BGM単一窓口（IslandAudio）・独立保存・フォールバック・背景停止
// ----------------------------------------------------------------------------
console.log('\n[19] Step 10-B2: BGM単一窓口（IslandAudio）・独立保存・フォールバック・背景停止');

test('ai_bgm_enabled_v1 / ai_bgm_volume_v1 の保存・不正値フォールバック・島セーブ＆初期化非干渉', () => {
  resetSandboxWorld(ctx);
  const audio = ctx.IslandAudio;
  assert.ok(audio, 'window.IslandAudio が公開されていること');
  assert.equal(audio.BGM_SOURCE_PATH, 'assets/bgm/island_main.mp3', '差し替え予定パスが一致');

  // 不正値フォールバック
  vm.runInContext(`
    safeStorage.setItem('ai_bgm_enabled_v1', 'invalid_flag');
    safeStorage.setItem('ai_bgm_volume_v1', '999');
  `, ctx);
  audio.reloadSettingsFromStorage();
  assert.equal(audio.getBgmEnabled(), true, 'enabled 不正値は true へフォールバック');
  assert.equal(audio.getBgmVolume(), 50, 'volume 範囲外(999)は 50 へフォールバック');

  vm.runInContext(`safeStorage.setItem('ai_bgm_volume_v1', '-10');`, ctx);
  audio.reloadSettingsFromStorage();
  assert.equal(audio.getBgmVolume(), 50, 'volume 負数は 50 へフォールバック');

  vm.runInContext(`safeStorage.setItem('ai_bgm_volume_v1', 'NaN');`, ctx);
  audio.reloadSettingsFromStorage();
  assert.equal(audio.getBgmVolume(), 50, 'volume NaN は 50 へフォールバック');

  // 正常保存と島セーブ・初期化非干渉
  audio.setBgmEnabled(false);
  audio.setBgmVolume(35);
  assert.equal(audio.getBgmEnabled(), false);
  assert.equal(audio.getBgmVolume(), 35);

  vm.runInContext('saveWorldState();', ctx);
  const rawSave = vm.runInContext('safeStorage.getItem(WORLD_SAVE_KEY)', ctx);
  assert.equal(rawSave.includes('ai_bgm_enabled_v1'), false, 'WORLD_SAVE_KEY へ BGM キー非混入');
  assert.equal(rawSave.includes('ai_bgm_volume_v1'), false, 'WORLD_SAVE_KEY へ BGM 音量非混入');

  ctx.resetGameDirectly({ skipReload: true });
  audio.reloadSettingsFromStorage();
  assert.equal(audio.getBgmEnabled(), false, '島初期化後も BGM OFF 設定を維持');
  assert.equal(audio.getBgmVolume(), 35, '島初期化後も BGM 音量設定を維持');

  // 後片付け
  audio.setBgmEnabled(true);
  audio.setBgmVolume(50);
});

test('起動直後は自動再生禁止・ユーザー操作起点で解禁・音量0/OFFで無音・playSe安全ノーオペ', () => {
  const freshCtx = createHeadlessSandbox();
  const audio = freshCtx.IslandAudio;
  const stInit = audio.getAudioStatus();
  assert.equal(stInit.unlocked, false, '起動直後は unlocked === false');
  assert.equal(stInit.isPlaying, false, '起動直後は自動再生しない');

  // タイトルから「つづきから」操作で解禁
  freshCtx.continueGameFromTitle();
  const stUnlocked = audio.getAudioStatus();
  assert.equal(stUnlocked.unlocked, true, 'タイトル操作で unlocked === true');
  assert.equal(stUnlocked.isPlaying, true, 'BGM ON かつ音量>0 なら再生状態');

  // 音量0で停止・無音維持
  audio.setBgmVolume(0, { fromUser: true });
  assert.equal(audio.getAudioStatus().isPlaying, false, '音量0で再生停止');

  // 音量を戻せば再開、OFFで停止
  audio.setBgmVolume(40, { fromUser: true });
  assert.equal(audio.getAudioStatus().isPlaying, true, '音量復帰で再生再開');
  audio.setBgmEnabled(false, { fromUser: true });
  assert.equal(audio.getAudioStatus().isPlaying, false, 'OFFで再生停止');

  // 将来効果音窓口の安全ノーオペ
  const seRes = audio.playSe('tap');
  assert.equal(seRes.noop, true, 'playSe は例外を投げず安全ノーオペ');

  // タイマー掃除
  audio.pauseForBackground();
});

await asyncTest('Audio.play() reject 時に例外停止せず1回で Web Audio フォールバックし二重再生しない', async () => {
  const freshCtx = createHeadlessSandbox();
  let audioCtorCalls = 0;
  let playCalls = 0;
  freshCtx.Audio = function MockRejectAudio(src) {
    audioCtorCalls += 1;
    this.src = src;
    this.loop = false;
    this.volume = 1;
    this.pause = () => {};
    this.play = () => {
      playCalls += 1;
      return Promise.reject(new Error('NotAllowedError'));
    };
  };

  const audio = freshCtx.IslandAudio;
  audio.unlockAndSync();
  await new Promise((r) => setTimeout(r, 15));

  const st1 = audio.getAudioStatus();
  assert.equal(st1.fileFailed, true, 'play() reject を検知して fileFailed === true');
  assert.equal(st1.mode, 'synth', '1回で Web Audio フォールバック(synth)へ移行');
  assert.equal(st1.isPlaying, true, 'フォールバック後も再生状態を維持');
  assert.equal(audioCtorCalls, 1, 'Audio 生成は1回のみ（無限リトライしない）');
  assert.equal(playCalls, 1, 'play() 呼び出しも1回のみ');

  // トグル連打・タイトル往復でも Audio 再生成せず二重再生しない
  audio.toggleBgmMute(); // OFF
  audio.toggleBgmMute(); // ON
  freshCtx.openTitleScreen();
  freshCtx.continueGameFromTitle();
  assert.equal(audioCtorCalls, 1, '連打・タイトル往復後も Audio を再生成しない');
  assert.equal(audio.getAudioStatus().mode, 'synth', 'フォールバックモードを維持');

  audio.pauseForBackground();
});

test('バックグラウンド一時停止＆可視復帰（解禁済み＋ON時のみ再開・OFF/未解禁時は再開しない）', () => {
  const freshCtx = createHeadlessSandbox();
  const audio = freshCtx.IslandAudio;

  // 未解禁のまま pause -> resume しても再生されない
  audio.pauseForBackground();
  audio.resumeFromBackground();
  assert.equal(audio.getAudioStatus().isPlaying, false, '未解禁時は復帰しても自動再生しない');

  // 解禁＋ON で再生 → バックグラウンドで停止 → 復帰で再開
  audio.unlockAndSync();
  assert.equal(audio.getAudioStatus().isPlaying, true);
  audio.pauseForBackground();
  assert.equal(audio.getAudioStatus().isPlaying, false, 'バックグラウンド遷移で即停止');
  assert.equal(audio.getAudioStatus().backgroundPaused, true);
  audio.resumeFromBackground();
  assert.equal(audio.getAudioStatus().isPlaying, true, '可視復帰で安全に再開');

  // OFF 時は復帰しても再開しない
  audio.setBgmEnabled(false, { fromUser: true });
  audio.pauseForBackground();
  audio.resumeFromBackground();
  assert.equal(audio.getAudioStatus().isPlaying, false, 'BGM OFF 時は復帰しても再開しない');
});

test('BGM切替・フォールバック後の ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  ctx.IslandAudio.toggleBgmMute();
  ctx.IslandAudio.toggleBgmMute();
  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = ['IslandAudio', 'ai_bgm_enabled_v1', 'ai_bgm_volume_v1', 'island_main.mp3', 'BGM'];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" 非露出`);
  }
  const audit = ctx.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0, 'BGM操作後の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, 'BGM操作後の 🟡0 維持');
  ctx.IslandAudio.pauseForBackground();
});

// ============================================================================
// [20] Step 10-C1: 日記帳3タブ統合・装備メタ後方互換・3種単一詳細ViewModel
// ============================================================================
console.log('\n[20] Step 10-C1: 日記帳3タブ統合・装備メタ後方互換・3種単一詳細ViewModel');

test('日記帳3タブ切替・openInventionDexModal/modal-dex互換・index.html ID重複ゼロ・dex v1装備メタ後方互換', () => {
  resetSandboxWorld(ctx);

  // 1) index.html に旧 #modal-dex が残っておらず、要素ID重複がゼロであること
  const html = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
  assert.equal(html.includes('id="modal-dex"'), false, '旧 #modal-dex DOM は整理済み');
  assert.equal(html.includes('id="tab-diary-dex"'), true, '日記帳3タブ目の #tab-diary-dex が存在');
  assert.equal(html.includes('id="diary-tab-panel-dex"'), true, '#diary-tab-panel-dex が存在');
  const idMatches = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  const dupIds = idMatches.filter((id, idx) => idMatches.indexOf(id) !== idx);
  assert.deepEqual(dupIds, [], `index.html に重複IDがないこと (dups=${dupIds.join(',')})`);

  // 2) openInventionDexModal / openModal('modal-dex') / closeModal('modal-dex') 互換リダイレクト
  ctx.switchDiaryMainTab('report');
  assert.equal(ctx.getCurrentDiaryMainTab(), 'report');
  ctx.openInventionDexModal();
  assert.equal(ctx.getCurrentDiaryMainTab(), 'dex', 'openInventionDexModal は日記帳の dex タブを開く');
  assert.equal(ctx.isModalVisibleById('modal-diary'), true, '#modal-diary が表示状態');
  assert.equal(ctx.isModalVisibleById('modal-dex'), true, 'isModalVisibleById("modal-dex") が互換 true');

  ctx.closeModal('modal-dex');
  assert.equal(ctx.isModalVisibleById('modal-diary'), false, 'closeModal("modal-dex") で日記帳が閉じる');

  ctx.switchDiaryMainTab('status');
  assert.equal(ctx.getCurrentDiaryMainTab(), 'status');
  ctx.openModal('modal-dex');
  assert.equal(ctx.getCurrentDiaryMainTab(), 'dex', 'openModal("modal-dex") は日記帳の dex タブへ委譲');
  assert.equal(ctx.isModalVisibleById('modal-diary'), true);
  ctx.closeModal('modal-diary');

  // 3) ai_island_invention_dex_v1 形式非破壊 ＋ mobility / wear 装備メタ後方互換
  ctx.safeStorage.setItem('ai_island_invention_dex_v1', JSON.stringify({
    version: 1,
    items: [
      {
        key: 'run_old:craft:craft_1',
        runId: 'run_old',
        category: 'tool',
        sourceId: 'craft_1',
        name: '旧式つりざお',
        intent: '魚を釣る',
        color: '#2563eb',
        shape: 'rod',
        toolTags: ['fish', 'reach'],
        materials: ['branch', 'fiber'],
        createdDay: 2,
        updatedDay: 2,
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }));
  const loadedOld = ctx.loadInventionDexEntries();
  assert.equal(loadedOld.length, 1, '旧v1エントリが破損せず読み込める');
  assert.equal(loadedOld[0].name, '旧式つりざお');
  assert.equal(loadedOld[0].equipSlot, undefined, '旧エントリに装備スロットがない場合は余計なキーを生やさない');

  // mobility / wear を新規記録して永続化・再読込できること
  const mobRec = ctx.recordInventionToDex({
    action: 'craft',
    day: 3,
    actionRes: {
      ok: true,
      craftedRecord: {
        id: 'craft_mob_1',
        name: 'はやぶさ草鞋',
        intent: '速く歩く',
        craftKind: 'tool',
        equipSlot: 'mobility',
        moveTier: 3,
        materials: ['fiber', 'grass', 'large_leaf'],
        design: { color: '#10b981', shape: 'tool' },
        craftedDay: 3
      }
    }
  });
  assert.equal(mobRec.equipSlot, 'mobility');
  assert.equal(mobRec.moveTier, 3);

  const wearRec = ctx.recordInventionToDex({
    action: 'craft',
    day: 4,
    actionRes: {
      ok: true,
      craftedRecord: {
        id: 'craft_wear_1',
        name: '葉っぱマント',
        intent: '雨と寒さを防ぐ',
        craftKind: 'tool',
        equipSlot: 'wear',
        wearTier: 3,
        wearProtections: ['rain', 'cold', 'wind'],
        materials: ['large_leaf', 'fiber', 'grass'],
        design: { color: '#059669', shape: 'tool' },
        craftedDay: 4
      }
    }
  });
  assert.equal(wearRec.equipSlot, 'wear');
  assert.equal(wearRec.wearTier, 3);
  assert.deepEqual(Array.from(wearRec.wearProtections), ['rain', 'cold', 'wind']);

  const rawSaved = JSON.parse(ctx.safeStorage.getItem('ai_island_invention_dex_v1'));
  assert.equal(rawSaved.version, 1, 'ai_island_invention_dex_v1 の version: 1 を非破壊維持');
  assert.equal(rawSaved.items.length, 3, '旧1件＋新2件がすべて保持される');
  assert.equal(ctx.switchInventionDexTab('nature'), 'nature', '自然サブタブへ切替可能');
  assert.equal(ctx.switchInventionDexTab('all'), 'all', 'すべてサブタブへ復帰可能');
});

test('getItemDetailViewModel が固定アイテム・釣り竿・クラフト道具・移動/wear装備・料理の単一窓口値と完全一致', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  // 1) 固定アイテム：リンゴ（RECOVERY_TIER_TABLE[2] 動的参照）
  const vmApple = ctx.getItemDetailViewModel('apple');
  assert.equal(vmApple.id, 'apple');
  assert.equal(vmApple.recovery.fullGauge, true);
  assert.equal(vmApple.recovery.amount, AE.RECOVERY_TIER_TABLE[2].amount);
  assert.equal(vmApple.durability.infinite, true);

  // 2) 固定アイテム：魚（消費期限1日・回復Tier2）
  const vmFish = ctx.getItemDetailViewModel('fish');
  assert.equal(vmFish.recovery.amount, AE.RECOVERY_TIER_TABLE[2].amount);
  assert.equal(vmFish.expiryDays, AE.CONST.ITEM_EXPIRY_DAYS.fish);

  // 3) 固定アイテム：釣り竿（FISHING_ROD_DURABILITY === 0 で非消耗ポリシー）
  const vmRod = ctx.getItemDetailViewModel('fishing_rod');
  assert.equal(vmRod.durability.hasDurability, false);
  assert.equal(vmRod.durability.infinite, true);
  assert.ok(vmRod.toolTags.includes('fish') && vmRod.toolTags.includes('reach'));

  // 4) クラフト道具（耐久5・ITEM_DURABILITY_TABLE 一致）
  const vmCraftTool = ctx.getItemDetailViewModel({
    id: 'craft_101',
    name: '石おの',
    isCrafted: true,
    craftKind: 'tool',
    toolTags: ['cut'],
    durability: 3,
    materials: ['stone', 'branch']
  });
  assert.equal(vmCraftTool.durability.hasDurability, true);
  assert.equal(vmCraftTool.durability.current, 3);
  assert.equal(vmCraftTool.durability.max, AE.getItemDurabilityPolicy({ isCrafted: true, craftKind: 'tool' }).maxDurability);
  assert.equal(vmCraftTool.durability.conditionLabel, AE.ITEM_DURABILITY_TABLE[3].label);
  assert.deepEqual(Array.from(vmCraftTool.toolTags), ['cut']);

  // 5) 移動装備 Tier2 / Tier3（MOVE_TIER_TABLE 一致）
  const vmMob2 = ctx.getItemDetailViewModel({
    id: 'craft_102',
    name: '草のわらじ',
    isCrafted: true,
    craftKind: 'tool',
    equipSlot: 'mobility',
    moveTier: 2,
    durability: 5
  });
  assert.equal(vmMob2.category, 'mobility');
  assert.equal(vmMob2.mobility.maxStep, AE.MOVE_TIER_TABLE[2].maxStep);

  const vmMob3 = ctx.getItemDetailViewModel({
    id: 'craft_103',
    name: '丈夫なブーツ',
    isCrafted: true,
    craftKind: 'tool',
    equipSlot: 'mobility',
    moveTier: 3,
    durability: 4
  });
  assert.equal(vmMob3.mobility.maxStep, AE.MOVE_TIER_TABLE[3].maxStep);
  assert.equal(vmMob3.durability.conditionLabel, AE.ITEM_DURABILITY_TABLE[4].label);

  // 6) wear 装備（保護対象＆WEAR_USES_PER_DURABILITY 一致）
  const vmWear = ctx.getItemDetailViewModel({
    id: 'craft_104',
    name: 'あたたかマント',
    isCrafted: true,
    craftKind: 'tool',
    equipSlot: 'wear',
    wearTier: 3,
    wearProtections: ['rain', 'cold', 'wind'],
    durability: 2
  });
  assert.equal(vmWear.category, 'wear');
  assert.deepEqual(Array.from(vmWear.wear.protections), ['rain', 'cold', 'wind']);
  assert.equal(vmWear.wear.usesPerDurability, AE.WEAR_USES_PER_DURABILITY);
  assert.equal(vmWear.durability.usesPerDurability, AE.WEAR_USES_PER_DURABILITY);
  assert.equal(vmWear.durability.current, 2);

  // 7) 動的料理（RECOVERY_TIER_TABLE[4]・消費期限1日・非耐久）
  const vmFood = ctx.getItemDetailViewModel({
    id: 'craft_105',
    name: '特製フルーツ盛り',
    isCrafted: true,
    craftKind: 'food',
    recoveryTier: 4,
    materials: ['apple', 'coconut', 'fish']
  });
  assert.equal(vmFood.category, 'food');
  assert.equal(vmFood.recovery.tier, 4);
  assert.equal(vmFood.recovery.amount, AE.RECOVERY_TIER_TABLE[4].amount);
  assert.equal(vmFood.expiryDays, AE.getItemExpiryDays({ isCrafted: true, craftKind: 'food' }));
  assert.equal(vmFood.durability.hasDurability, false);
});

test('getStructureDetailViewModel が建設中・完成Lv1〜5・睡眠・保護・機能停止・図鑑入力と完全一致', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  // 1) 建設中
  const vmBuilding = ctx.getStructureDetailViewModel({
    id: 's_b1',
    code: 'S1',
    name: 'たてかけ小屋',
    structureType: 'marker',
    plannedType: 'hut',
    buildState: 'building',
    materials: ['branch', 'stone']
  });
  assert.equal(vmBuilding.buildState, 'building');
  assert.equal(vmBuilding.durabilityTier, 0);
  assert.equal(vmBuilding.durability.isFunctional, false);
  assert.equal(vmBuilding.sleep, null);
  assert.equal(vmBuilding.protections.rain, false);
  assert.equal(vmBuilding.investedCount, 2);
  assert.equal(vmBuilding.completeMinMaterials, AE.BUILD_COMPLETE_MIN_MATERIALS);

  // 2) 完成小屋 Lv4（睡眠Tier4・雨/寒/暑/風よけ・STRUCTURE_DURABILITY_TABLE[4] 一致）
  const vmHut = ctx.getStructureDetailViewModel({
    id: 's_b2',
    code: 'S2',
    name: '大きな小屋',
    structureType: 'hut',
    buildState: 'built',
    durabilityTier: 4,
    durability: 70,
    sleepTier: 4,
    investedMaterials: ['wood', 'wood', 'stone', 'stone', 'large_leaf', 'large_leaf', 'fiber', 'fiber', 'clay']
  });
  assert.equal(vmHut.durability.max, AE.STRUCTURE_DURABILITY_TABLE[4].maxDurability);
  assert.equal(vmHut.durability.current, 70);
  assert.equal(vmHut.durability.isFunctional, true);
  assert.equal(vmHut.sleep.turns, AE.SLEEP_TIER_TABLE[4].turns);
  assert.equal(vmHut.sleep.gainPerTurn, AE.SLEEP_TIER_TABLE[4].gainPerTurn);
  assert.equal(vmHut.sleep.totalGain, AE.SLEEP_TIER_TABLE[4].turns * AE.SLEEP_TIER_TABLE[4].gainPerTurn);
  assert.equal(vmHut.protections.rain, true);
  assert.equal(vmHut.protections.cold, true);
  assert.equal(vmHut.protections.heat, true);
  assert.equal(vmHut.protections.wind, true);

  // 3) 機能停止（durability: 0）時は保護・登れるフラグが false
  const vmDisabled = ctx.getStructureDetailViewModel({
    id: 's_b3',
    code: 'S3',
    name: '傷んだ囲い',
    structureType: 'shelter',
    buildState: 'built',
    durabilityTier: 2,
    durability: 0,
    sleepTier: 3
  });
  assert.equal(vmDisabled.durability.isFunctional, false);
  assert.equal(vmDisabled.durability.isDarkened, true);
  assert.equal(vmDisabled.durability.conditionLabel, AE.STRUCTURE_CONDITION_TABLE[0].label);
  assert.equal(vmDisabled.protections.rain, false);
  assert.equal(vmDisabled.protections.cold, false);

  // 4) 図鑑記録入力（dexEntry：x座標なし・現物なし）でも単一テーブルから正しく復元
  const vmDexStep = ctx.getStructureDetailViewModel({
    category: 'build',
    sourceId: 's_dex_only',
    code: 'S9',
    name: '高台のあしば',
    structureType: 'step',
    buildState: 'built',
    durabilityTier: 3,
    sleepTier: 0,
    climbable: true,
    materials: ['wood', 'stone', 'branch', 'stone', 'wood']
  });
  assert.equal(vmDexStep.isFromDexOnly, true);
  assert.equal(vmDexStep.climbable, true);
  assert.equal(vmDexStep.durability.max, AE.STRUCTURE_DURABILITY_TABLE[3].maxDurability);
  assert.equal(vmDexStep.protections.rain, false);
});

test('getNatureDetailViewModel が自然物10種・未発見伏せ表示・発見後の成長段階1〜5＆残実＆効果と完全一致', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;
  const VW = ctx.VoxelWorld;
  const objs = VW.getNatureObjects().filter(Boolean);
  assert.equal(objs.length, 10, '稼働中の自然物は10種');

  // 1) 未発見時：全10種が伏せ表示（名前・効果・残実・成長段階を露出しない）
  const appleObj = objs.find(o => o.typeId === 'apple_tree');
  const vmHidden = ctx.getNatureDetailViewModel(appleObj);
  assert.equal(vmHidden.discovered, false);
  assert.equal(vmHidden.masked, true);
  assert.equal(vmHidden.name, '？？？');
  assert.equal(vmHidden.summaryText, 'まだ見つけていません');
  assert.equal(vmHidden.growth, null);
  assert.equal(vmHidden.harvest, null);
  assert.deepEqual(Array.from(vmHidden.effects), []);

  // 2) 発見後：りんごの木の成長段階・残実・秋ブーストが getPlantGrowthState / NATURE_CATALOG と一致
  AE.state.recognizedTargets[`nature:${appleObj.id}`] = true;
  const vmAppleFound = ctx.getNatureDetailViewModel(appleObj, { month: 10 });
  const expectedGrowth = AE.getPlantGrowthState(appleObj, { month: 10 });
  assert.equal(vmAppleFound.discovered, true);
  assert.equal(vmAppleFound.masked, false);
  assert.equal(vmAppleFound.name, VW.NATURE_CATALOG.apple_tree.name);
  assert.equal(vmAppleFound.growth.stage, expectedGrowth.stage);
  assert.equal(vmAppleFound.growth.label, expectedGrowth.label);
  assert.equal(vmAppleFound.harvest.itemId, 'apple');
  assert.equal(vmAppleFound.harvest.stockCount, appleObj.stockCount);
  assert.equal(vmAppleFound.harvest.inBoost, true);
  assert.equal(vmAppleFound.harvest.maxStock, VW.NATURE_CATALOG.apple_tree.harvest.boostQty);

  // 3) 発見後：浮かぶ岩（accessMode: 'flight'）・温泉の源泉（非植物 growth === null・防寒効果あり）
  const floatObj = objs.find(o => o.typeId === 'floating_rock');
  const hotObj = objs.find(o => o.typeId === 'hot_spring');
  AE.state.recognizedTargets[`nature:${floatObj.id}`] = true;
  AE.state.recognizedTargets[`nature:${hotObj.id}`] = true;
  const vmFloat = ctx.getNatureDetailViewModel(floatObj);
  assert.equal(vmFloat.accessMode, 'flight');
  assert.equal(vmFloat.growth, null);
  const vmHot = ctx.getNatureDetailViewModel(hotObj);
  assert.equal(vmHot.growth, null);
  assert.ok(vmHot.effects.some(e => e.includes('防寒')), '温泉の源泉の効果に防寒が含まれる');
});

test('日記帳図鑑タブ・ViewModel利用後の ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  ctx.openInventionDexModal();
  ctx.switchInventionDexTab('nature');
  ctx.getItemDetailViewModel('apple');
  ctx.getStructureDetailViewModel({ id: 's_x', structureType: 'hut', buildState: 'built', durabilityTier: 3, sleepTier: 4 });
  ctx.getNatureDetailViewModel('apple_tree');
  ctx.closeModal('modal-diary');

  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = [
    'getItemDetailViewModel', 'getStructureDetailViewModel', 'getNatureDetailViewModel',
    'ai_island_invention_dex_v1', 'RECOVERY_TIER_TABLE', 'MOVE_TIER_TABLE', 'PLANT_GROWTH_STAGE_TABLE',
    'まだ見つけていません', '防寒効果', '元気+50', '5ゲージ各'
  ];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" 非露出`);
  }
  const audit = ctx.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0, 'Step 10-C1 後の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, 'Step 10-C1 後の 🟡0 維持');
});

// ============================================================================
// [21] Step 10-C2: 🔍 虫めがね詳細ウィンドウ＆持ち物／図鑑連携
// ============================================================================
console.log('\n[21] Step 10-C2: 🔍 虫めがね詳細ウィンドウ＆持ち物／図鑑連携');

test('openDetailModal/closeDetailModal の正常描画（item/structure/nature・未発見伏せ・不正引数耐性・z-index: 80）', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  // 1) index.html に #modal-detail と z-index: 80 が定義され、ID重複ゼロであること
  const html = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
  assert.equal(html.includes('id="modal-detail"'), true, '#modal-detail が存在する');
  assert.equal(/#modal-detail\s*\{[^}]*z-index:\s*80\s*;/.test(html), true, '#modal-detail は z-index: 80');
  const idMatches = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  const dupIds = idMatches.filter((id, idx) => idMatches.indexOf(id) !== idx);
  assert.deepEqual(dupIds, [], `index.html に重複IDがないこと (dups=${dupIds.join(',')})`);

  // 2) 不正引数耐性
  assert.equal(ctx.openDetailModal('unknown', 'apple'), null, '不正 kind は開かない');
  assert.equal(ctx.openDetailModal('item', null), null, 'null payload は開かない');
  assert.equal(ctx.isDetailModalOpen(), false, '不正呼び出し後は閉じたまま');

  // 3) item（動的料理）
  const vmItem = ctx.openDetailModal('item', {
    id: 'craft_d1',
    name: '特製リンゴ焼き',
    isCrafted: true,
    craftKind: 'food',
    recoveryTier: 3,
    materials: ['apple', 'coconut']
  });
  assert.equal(ctx.isDetailModalOpen(), true);
  assert.equal(vmItem.recovery.amount, AE.RECOVERY_TIER_TABLE[3].amount);
  assert.equal(ctx.document.getElementById('detail-modal-title').textContent, '特製リンゴ焼き');

  // 4) structure（完成小屋）
  const vmStruct = ctx.openDetailModal('structure', {
    id: 's_d1',
    code: 'S1',
    name: '丸太小屋',
    structureType: 'hut',
    buildState: 'built',
    durabilityTier: 4,
    durability: 80,
    sleepTier: 4
  });
  assert.equal(ctx.isDetailModalOpen(), true);
  assert.equal(vmStruct.durability.max, AE.STRUCTURE_DURABILITY_TABLE[4].maxDurability);
  assert.equal(ctx.document.getElementById('detail-modal-title').textContent, '[S1] 丸太小屋');

  // 5) nature（未発見時は伏せ表示のみ・発見後は実名＆成長段階）
  const appleObj = ctx.VoxelWorld.getNatureObjects().find(o => o && o.typeId === 'apple_tree');
  const vmHidden = ctx.openDetailModal('nature', appleObj);
  assert.equal(vmHidden.masked, true);
  assert.equal(ctx.document.getElementById('detail-modal-title').textContent.includes('？？？'), true);
  assert.equal(ctx.document.getElementById('detail-modal-sub').textContent, '未発見の自然物');

  AE.state.recognizedTargets[`nature:${appleObj.id}`] = true;
  const vmFound = ctx.openDetailModal('nature', appleObj);
  assert.equal(vmFound.masked, false);
  assert.equal(ctx.document.getElementById('detail-modal-title').textContent.includes('りんごの木'), true);

  ctx.closeDetailModal();
  assert.equal(ctx.isDetailModalOpen(), false);
});

test('親モーダル（#modal-bag / #modal-diary）を開いたまま #modal-detail を開閉しても親が閉じず復帰する', () => {
  resetSandboxWorld(ctx);

  // 1) #modal-bag 上で #modal-detail を開閉
  ctx.openRobotBagModal();
  assert.equal(ctx.isModalVisibleById('modal-bag'), true);
  ctx.openDetailModal('item', 'apple');
  assert.equal(ctx.isDetailModalOpen(), true);
  assert.equal(ctx.isModalVisibleById('modal-bag'), true, '詳細表示中も親 #modal-bag は閉じない');
  ctx.closeDetailModal();
  assert.equal(ctx.isDetailModalOpen(), false);
  assert.equal(ctx.isModalVisibleById('modal-bag'), true, '詳細を閉じても親 #modal-bag へそのまま復帰');
  ctx.closeModal('modal-bag');

  // 2) #modal-diary（図鑑タブ）上で #modal-detail を開閉
  ctx.openInventionDexModal();
  assert.equal(ctx.isModalVisibleById('modal-diary'), true);
  assert.equal(ctx.getCurrentDiaryMainTab(), 'dex');
  ctx.openDetailModal('nature', 'apple_tree');
  assert.equal(ctx.isDetailModalOpen(), true);
  assert.equal(ctx.isModalVisibleById('modal-diary'), true, '詳細表示中も親 #modal-diary は閉じない');
  ctx.closeDetailModal();
  assert.equal(ctx.isDetailModalOpen(), false);
  assert.equal(ctx.isModalVisibleById('modal-diary'), true, '詳細を閉じても親 #modal-diary へそのまま復帰');
  assert.equal(ctx.getCurrentDiaryMainTab(), 'dex', '図鑑タブ状態も維持される');
  ctx.closeModal('modal-diary');
});

await asyncTest('openTitleScreen・resetGameDirectly・タイムマシン復元時に #modal-detail が確実に閉じる', async () => {
  resetSandboxWorld(ctx);
  ctx.AICommCore.setEnabled(false);
  ctx.AICommCore.clearTimeMachine();
  ctx.setControlMode('human');

  // 1) openTitleScreen() で閉じる
  ctx.openDetailModal('item', 'apple');
  assert.equal(ctx.isDetailModalOpen(), true);
  ctx.openTitleScreen({ reason: 'テスト' });
  assert.equal(ctx.isDetailModalOpen(), false, 'openTitleScreen() で #modal-detail が閉じる');
  ctx.closeTitleScreen();

  // 2) resetGameDirectly({ skipReload: true }) で閉じる
  ctx.openDetailModal('item', 'stone');
  assert.equal(ctx.isDetailModalOpen(), true);
  ctx.resetGameDirectly({ skipReload: true });
  assert.equal(ctx.isDetailModalOpen(), false, 'resetGameDirectly() で #modal-detail が閉じる');

  // 3) タイムマシン復元（rewindOneTurn -> restoreWorldSnapshot）で閉じる
  const rAct = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { source: 'human' });
  assert.equal(rAct.ok, true);
  ctx.openDetailModal('item', 'branch');
  assert.equal(ctx.isDetailModalOpen(), true);
  const rew = ctx.AICommCore.rewindOneTurn();
  assert.equal(Boolean(rew && rew.ok), true);
  assert.equal(ctx.isDetailModalOpen(), false, 'タイムマシン復元時に #modal-detail が閉じる');

  ctx.setControlMode('ai');
});

test('人間操作モード持ち物行動シート非破壊（🔍くわしく共存）＆ ai_input.js ネタバレゼロ・3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  const AE = ctx.ActionEngine;

  // 持ち物にリンゴと移動装備を入れて、人間操作モードで持ち物モーダル描画
  AE.addBagItem('apple', 1);
  AE.state.bag.push({
    id: 'craft_mob_test',
    name: '草のわらじ',
    count: 1,
    isCrafted: true,
    craftKind: 'tool',
    equipSlot: 'mobility',
    moveTier: 2,
    durability: 5
  });
  ctx.setControlMode('human');
  const grid = ctx.document.getElementById('bag-modal-grid');
  const sheet = ctx.document.getElementById('bag-human-actions');
  if (grid && Array.isArray(grid.children)) grid.children.length = 0;
  if (sheet && Array.isArray(sheet.children)) sheet.children.length = 0;
  ctx.openRobotBagModal();
  assert.ok(grid && grid.children && grid.children.length >= 2);

  // 1枠目（リンゴ）をタップ → 行動シートに「食べる」「置く」「投げる」「🔍 くわしく」が共存
  if (sheet && Array.isArray(sheet.children)) sheet.children.length = 0;
  grid.children[0].onclick();
  const collectTexts = (node, acc = []) => {
    if (!node) return acc;
    if (node.textContent) acc.push(String(node.textContent));
    if (Array.isArray(node.children)) node.children.forEach(c => collectTexts(c, acc));
    return acc;
  };
  const texts = collectTexts(sheet).join(' | ');
  assert.equal(texts.includes('食べる'), true, '人間モード行動シートに「食べる」が維持されている');
  assert.equal(texts.includes('置く'), true, '人間モード行動シートに「置く」が維持されている');
  assert.equal(texts.includes('投げる'), true, '人間モード行動シートに「投げる」が維持されている');
  assert.equal(texts.includes('🔍 くわしく'), true, '人間モード行動シートに「🔍 くわしく」が追加されている');

  // 「🔍 くわしく」ボタンをクリックすると親 #modal-bag を残したまま #modal-detail が開く
  const findBtnByText = (node, label) => {
    if (!node) return null;
    if (String(node.textContent || '') === label && typeof node.onclick === 'function') return node;
    if (Array.isArray(node.children)) {
      for (const c of node.children) {
        const hit = findBtnByText(c, label);
        if (hit) return hit;
      }
    }
    return null;
  };
  const detailBtn = findBtnByText(sheet, '🔍 くわしく');
  assert.ok(detailBtn, '「🔍 くわしく」ボタンが見つかる');
  detailBtn.onclick({ stopPropagation() {} });
  assert.equal(ctx.isDetailModalOpen(), true, '「🔍 くわしく」で詳細ウィンドウが開く');
  assert.equal(ctx.isModalVisibleById('modal-bag'), true, '親 #modal-bag は開いたまま');
  ctx.closeDetailModal();
  ctx.closeModal('modal-bag');

  // AI観察モードへ復帰してネタバレゼロ＆3色監査 🔴0・🟡0 を確認
  ctx.setControlMode('ai');
  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = ['openDetailModal', 'closeDetailModal', 'modal-detail', 'くわしく', 'まだ見つけていません', '5ゲージ各'];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" 非露出`);
  }
  const audit = ctx.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0, 'Step 10-C2 後の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, 'Step 10-C2 後の 🟡0 維持');
});

// ----------------------------------------------------------------------------
// [22] Step 10-D: AndroidCompass 本接続（Tier 5 実センサー実稼働）
// ----------------------------------------------------------------------------
console.log('\n[22] Step 10-D: AndroidCompass 本接続（Tier 5 実センサー実稼働）');

test('AndroidCompass.getSensorJson() 模擬JSON読取・破損JSON/空文字/例外耐性＆既存状態非破壊', () => {
  resetSandboxWorld(ctx);

  // 正常JSON読取
  ctx.AndroidCompass = {
    getSensorJson() {
      return JSON.stringify({
        p: 92.5,
        k: 90,
        ks: 1,
        up: 1,
        acc: 3,
        lat: 35.681236,
        lon: 139.767125,
        gps: 1
      });
    }
  };
  assert.equal(ctx.pollNativeCompassOnce(), true, '正常JSONの読取が true を返すこと');
  const st1 = ctx.getNativeCompassState();
  assert.equal(st1.connected, true);
  assert.equal(st1.bridgeAvailable, true);
  assert.equal(st1.source, 'android_bridge');
  assert.equal(st1.rawHeading, 92.5);
  assert.equal(st1.kidHeading, 90);
  assert.equal(st1.kidSnapped, true);
  assert.equal(st1.isUpright, true);
  assert.equal(st1.accuracy, 3);
  assert.equal(st1.lowAccuracy, false);
  assert.equal(st1.gps.available, true);
  assert.ok(Math.abs(st1.gps.lat - 35.68124) < 0.0001);
  assert.ok(Math.abs(st1.gps.lon - 139.76713) < 0.0001);

  // 破損JSON・空文字・非有限数・例外送出でもクラッシュせず既存状態を維持する
  const brokenCases = [
    () => '{broken json',
    () => '',
    () => null,
    () => JSON.stringify({ p: 'NaN', k: null }),
    () => { throw new Error('sensor failure'); }
  ];
  for (const fn of brokenCases) {
    ctx.AndroidCompass = { getSensorJson: fn };
    assert.equal(ctx.pollNativeCompassOnce(), false, '異常ケースは例外を出さず false を返すこと');
    const stAfter = ctx.getNativeCompassState();
    assert.equal(stAfter.connected, true, '異常入力で既存接続状態が壊れないこと');
    assert.equal(stAfter.rawHeading, 92.5, '異常入力で既存の生方位が壊れないこと');
    assert.equal(stAfter.gps.available, true, '異常入力で既存GPS状態が壊れないこと');
  }
});

test('setNativeCompassHeading 直接注入・角度正規化・最短角度差(359°↔1°)・デッドバンド補間・azDeg→camTheta一致', () => {
  resetSandboxWorld(ctx);

  // 文字列・オブジェクト両対応、負角・360°超正規化
  assert.equal(ctx.setNativeCompassHeading('{"p": -30, "k": 390, "ks": 0, "up": 0, "acc": 2, "gps": 0}'), true);
  let st = ctx.getNativeCompassState();
  assert.equal(st.rawHeading, 330, '-30° は 330° へ正規化されること');
  assert.equal(st.kidHeading, 30, '390° は 30° へ正規化されること');
  assert.equal(st.gps.available, false);

  assert.equal(ctx.setNativeCompassHeading({ p: 720, k: 0, ks: 1, up: 1, acc: 3 }), true);
  st = ctx.getNativeCompassState();
  assert.equal(st.rawHeading, 0, '720° は 0° へ正規化されること');
  assert.equal(st.kidSnapped, true);
  assert.equal(st.isUpright, true);

  // 不正ペイロードは false で無視
  assert.equal(ctx.setNativeCompassHeading(null), false);
  assert.equal(ctx.setNativeCompassHeading([1, 2, 3]), false);
  assert.equal(ctx.setNativeCompassHeading('{bad'), false);
  assert.equal(ctx.getNativeCompassState().rawHeading, 0);

  // 最短角度差（359°↔1°境界で逆回転しない）
  assert.equal(ctx.shortestCompassAngleDiffDeg(1, 359), 2, '359° → 1° は +2°');
  assert.equal(ctx.shortestCompassAngleDiffDeg(359, 1), -2, '1° → 359° は -2°');
  assert.equal(ctx.shortestCompassAngleDiffDeg(90, 0), 90);
  assert.equal(ctx.shortestCompassAngleDiffDeg(270, 0), -90);

  // デッドバンド補間（1.5°未満は維持、境界跨ぎは最短方向へ進む）
  assert.equal(ctx.stepSmoothedCompassHeadingDeg(100, 101.2, { deadbandDeg: 1.5, dtSec: 0.016 }), 100, 'デッドバンド内は動かさない');
  const steppedWrap = ctx.stepSmoothedCompassHeadingDeg(359, 5, { deadbandDeg: 1.5, dtSec: 0.05 });
  assert.ok(steppedWrap > 359 || steppedWrap <= 5, `359°→5° は北(0°)経由で最短補間されること (got=${steppedWrap})`);

  // azDeg → camTheta（北=0°, 東=90°, 南=180°, 西=270° が ISLAND_CARDINAL_AXES と一致）
  const eps = 1e-6;
  assert.ok(Math.abs(ctx.compassAzimuthDegToCamTheta(0) - 0) < eps, '北(0°) → camTheta = 0');
  assert.ok(Math.abs(ctx.compassAzimuthDegToCamTheta(90) - (-Math.PI / 2)) < eps, '東(90°) → camTheta = -π/2');
  assert.ok(Math.abs(ctx.compassAzimuthDegToCamTheta(180) - (-Math.PI)) < eps, '南(180°) → camTheta = -π');
  assert.ok(Math.abs(ctx.compassAzimuthDegToCamTheta(270) - (-3 * Math.PI / 2)) < eps, '西(270°) → camTheta = -3π/2');
});

test('通常ブラウザ非存在フォールバック(Tier 4相当) vs センサー接続(Tier 5実稼働)＆acc<=1低精度フラグ復帰', () => {
  resetSandboxWorld(ctx);

  // AndroidCompass 未定義・未接続で Tier 5 を選択 → エラーゼロで Tier 4 相当フォールバック
  ctx.setSkyVisualTier(5);
  const stFallback = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 5 });
  assert.equal(stFallback.visualTier, 5);
  assert.equal(stFallback.effectiveTier, 4, '未接続時は effectiveTier = 4');
  assert.equal(stFallback.isRealtimeFallback, true, '未接続時は isRealtimeFallback = true');
  assert.equal(stFallback.sensorConnected, false);

  // 低精度(acc=1)でセンサー接続 → effectiveTier = 5、lowAccuracy = true
  ctx.setNativeCompassHeading({ p: 180, k: 180, ks: 1, up: 1, acc: 1, gps: 0 });
  const stLow = ctx.getSkyVisualState({ step: 6, weatherKey: 'sunny', visualTier: 5 });
  assert.equal(stLow.effectiveTier, 5, '接続時は effectiveTier = 5');
  assert.equal(stLow.isRealtimeFallback, false, '接続時は isRealtimeFallback = false');
  assert.equal(stLow.sensorConnected, true);
  assert.equal(stLow.nativeCompass.accuracy, 1);
  assert.equal(stLow.nativeCompass.lowAccuracy, true, 'acc <= 1 で lowAccuracy = true');

  // acc=0 でも lowAccuracy = true
  ctx.setNativeCompassHeading({ p: 182, k: 180, ks: 1, up: 1, acc: 0 });
  assert.equal(ctx.getNativeCompassState().lowAccuracy, true, 'acc === 0 で lowAccuracy = true');

  // acc=2 復帰で lowAccuracy = false
  ctx.setNativeCompassHeading({ p: 182, k: 180, ks: 1, up: 1, acc: 2 });
  assert.equal(ctx.getNativeCompassState().lowAccuracy, false, 'acc >= 2 で lowAccuracy = false に復帰');

  ctx.setSkyVisualTier(1);
});

test('ポーリングのTier 5限定稼働・Tier 4切替/hidden停止＆WORLD_SAVE_KEY/時計/ROBOT.rotY/コンパスリング非干渉', () => {
  resetSandboxWorld(ctx);
  const lex = getLex(ctx);
  lex.GAME_DAY = 4;
  lex.TIME_STEP = 8;
  lex.ROBOT.rotY = 1.25;
  ctx.setCompassRingEnabled(false);

  const worldSaveKey = vm.runInContext('WORLD_SAVE_KEY', ctx);
  ctx.saveWorldState();
  const worldSaveBefore = ctx.safeStorage.getItem(worldSaveKey);

  // AndroidCompass モックを配置しても Tier 1〜4 ではポーリング起動しない
  ctx.AndroidCompass = {
    getSensorJson() {
      return JSON.stringify({ p: 45, k: 45, ks: 0, up: 1, acc: 3, lat: 35.68, lon: 139.77, gps: 1 });
    }
  };
  ctx.setSkyVisualTier(4);
  assert.equal(ctx.getNativeCompassState().pollingActive, false, 'Tier 4 ではポーリングを起動しない');

  // Tier 5 へ切り替えるとポーリング開始＆即時初回読取
  ctx.setSkyVisualTier(5);
  assert.equal(ctx.getNativeCompassState().pollingActive, true, 'Tier 5 かつブリッジありでポーリング起動');
  assert.equal(ctx.getNativeCompassState().connected, true);

  // hidden（バックグラウンド）時はポーリング停止、可視復帰かつ Tier 5 で再開
  ctx.document.hidden = true;
  ctx.syncNativeCompassPollingLifecycle();
  assert.equal(ctx.getNativeCompassState().pollingActive, false, 'document.hidden=true でポーリング停止');
  ctx.document.hidden = false;
  ctx.syncNativeCompassPollingLifecycle();
  assert.equal(ctx.getNativeCompassState().pollingActive, true, '可視復帰＋Tier 5 でポーリング再開');

  // Tier 4 へ戻すとポーリング即停止
  ctx.setSkyVisualTier(4);
  assert.equal(ctx.getNativeCompassState().pollingActive, false, 'Tier 4 切替でポーリング停止');

  // 島セーブ・ゲーム時計・キャラ物理向き・既存3Dコンパスリング設定へ非干渉
  assert.equal(ctx.safeStorage.getItem(worldSaveKey), worldSaveBefore, 'WORLD_SAVE_KEY が書き換わらないこと');
  assert.equal(lex.GAME_DAY, 4, 'GAME_DAY が変わらないこと');
  assert.equal(lex.TIME_STEP, 8, 'TIME_STEP が変わらないこと');
  assert.equal(lex.ROBOT.rotY, 1.25, 'ROBOT.rotY が書き換わらないこと');
  assert.equal(ctx.getCompassRingEnabled(), false, 'ai_compass_ring_enabled_v1 を勝手に上書きしないこと');

  ctx.setSkyVisualTier(1);
});

test('Tier 5 接続・GPS取得済み・低精度状態での ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  ctx.setSkyVisualTier(5);
  ctx.setNativeCompassHeading({
    p: 274.3,
    k: 270,
    ks: 1,
    up: 1,
    acc: 1,
    lat: 35.68123,
    lon: 139.76712,
    gps: 1
  });

  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = [
    'AndroidCompass', 'setNativeCompassHeading', 'getNativeCompassState',
    'Tier 5', 'Tier5', '実機コンパス', 'センサー', '方位角',
    '東西南北', '磁北', '274.3', '35.68', '139.76', 'GPS', '8の字', '地磁気精度'
  ];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" を一切露出しないこと`);
  }
  const audit = ctx.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0, 'Step 10-D 接続後の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, 'Step 10-D 接続後の 🟡0 維持');

  ctx.setSkyVisualTier(1);
});

// ----------------------------------------------------------------------------
// [23] Step 11-1: 共通エンティティ土台・双方向衝突・ターン/日跨ぎ同期・セーブ/巻き戻し
// ----------------------------------------------------------------------------
console.log('\n[23] Step 11-1: 共通エンティティ土台・双方向衝突・ターン同期・セーブ/巻き戻し');

test('VW.entities 共通契約サニタイズ・MAX_ACTIVE_ENTITIES=4上限・E1〜E4一意性・検索API動作', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  VW.resetToDefault();

  assert.equal(VW.CONST.MAX_ACTIVE_ENTITIES, 4, '上限は4体');
  assert.equal(VW.getEntities().length, 0, 'Step 11-1 は自動スポーン0体');

  // 不正値サニタイズとコード重複回避（意図的に同じ E1 を指定しても E2 へ振り分けられる）
  const e1 = VW.addEntity({
    id: 'ent_a', code: 'E1', kind: 'test_resident', faction: 'friendly',
    name: 'たびの住人', x: 0, y: 0, z: 0, hp: 99, maxHp: 3, affinity: 99, state: 'invalid_state'
  });
  assert.ok(e1);
  assert.equal(e1.code, 'E1');
  assert.equal(e1.hp, 3, 'hp は maxHp 以内にクランプ');
  assert.equal(e1.affinity, 5, 'affinity は -5..5 にクランプ');
  assert.equal(e1.state, 'idle', '不正 state は idle フォールバック');
  assert.equal(VW.isSolid(0, 0, 0), false, '地形 grid を一切書き換えない');

  const e2 = VW.addEntity({
    id: 'ent_b', code: 'E1', kind: 'test_critter', faction: 'bad_faction',
    name: 'しまリス', x: 1, y: 0, z: 0
  });
  assert.ok(e2);
  assert.equal(e2.code, 'E2', '重複コード E1 は空きコード E2 へ自動補正');
  assert.equal(e2.faction, 'neutral', '不正 faction は neutral フォールバック');

  // 同一座標への重複追加は拒否
  assert.equal(VW.addEntity({ id: 'ent_dup', x: 0, y: 0, z: 0 }), null, '同一座標への重複配置は拒否');

  const e3 = VW.addEntity({ id: 'ent_c', code: 'E3', name: 'うみどり', x: -1, y: 0, z: 0 });
  const e4 = VW.addEntity({ id: 'ent_d', code: 'E4', name: 'かげの生き物', faction: 'hostile', x: 0, y: 0, z: 1 });
  assert.ok(e3 && e4);
  assert.equal(VW.getEntities().length, 4);

  // 5体目は上限4体により拒否
  assert.equal(VW.addEntity({ id: 'ent_5', name: '超過キャラ', x: 0, y: 0, z: -1 }), null, '5体目は上限で拒否');
  const codes = new Set(VW.getEntities().map(e => e.code));
  assert.equal(codes.size, 4, 'E1〜E4 の一意性を保証');

  // getEntityAt / findAdjacentEntities8 / findEntityByTarget
  assert.equal(VW.getEntityAt(1, 0, 0).id, 'ent_b');
  assert.equal(VW.getEntityAt(1, 0, 0, 'ent_b'), null, 'ignoreId で自身を除外できる');
  const adj = VW.findAdjacentEntities8(0, 0, 0);
  assert.equal(adj.length, 3, '(0,0,0) の周囲8マスに3体が検出される');
  assert.equal(VW.findEntityByTarget('[E2]しまリス').id, 'ent_b');
  assert.equal(VW.findEntityByTarget('E4').id, 'ent_d');
  assert.equal(VW.findEntityByTarget('たびの住人').id, 'ent_a');

  // updateEntity / removeEntity / clearEntities
  const moved = VW.updateEntity('ent_a', { x: 0, y: 0, z: -1, state: 'wander' });
  assert.ok(moved && moved.z === -1 && moved.state === 'wander');
  assert.equal(VW.removeEntity('E2').id, 'ent_b');
  assert.equal(VW.getEntities().length, 3);
  assert.equal(VW.clearEntities(), 3);
  assert.equal(VW.getEntities().length, 0);
});

await asyncTest('exportState/importState 永続化・旧セーブ欠損/破損の [] 安全復元・resetGameDirectly 初期化・タイムマシン巻き戻し一致', async () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  VW.resetToDefault();
  ctx.AICommCore.clearTimeMachine();

  VW.addEntity({ id: 'ent_save_1', code: 'E1', kind: 'resident_test', faction: 'friendly', name: 'たびの住人', x: -2, y: 0, z: -2, affinity: 2, discovered: true });
  const exported = VW.exportState();
  assert.ok(Array.isArray(exported.entities) && exported.entities.length === 1);

  // 1) セーブ＆ロード永続化
  assert.equal(ctx.saveWorldState(), true);
  VW.clearEntities();
  assert.equal(VW.getEntities().length, 0);
  ctx.loadLocalWorldState();
  assert.equal(VW.getEntities().length, 1);
  assert.equal(VW.getEntities()[0].id, 'ent_save_1');
  assert.equal(VW.getEntities()[0].affinity, 2);

  // 2) 旧セーブ（entities 欠損・非配列・破損要素）での安全復元
  const legacyExport = Object.assign({}, exported);
  delete legacyExport.entities;
  VW.importState(legacyExport);
  assert.equal(VW.getEntities().length, 0, '旧セーブ（entities欠損）は [] へ安全復元');

  const brokenExport = Object.assign({}, exported, { entities: 'corrupted_value' });
  VW.importState(brokenExport);
  assert.equal(VW.getEntities().length, 0, 'entities が非配列でも [] へ安全復元');

  // 3) タイムマシン巻き戻し一致（1ターン進行でエンティティ移動 → rewindOneTurn で元座標へ完全復元）
  VW.resetToDefault();
  ctx.AICommCore.clearTimeMachine();
  VW.addEntity({ id: 'ent_tm', code: 'E1', name: 'たびの住人', x: -2, y: 0, z: -2, cooldown: 2 });
  const turnRes = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { recordTimeMachine: true });
  assert.equal(turnRes.ok, true);
  assert.equal(VW.getEntities()[0].cooldown, 1, '1ターン進行で cooldown が1減る');
  const rew = ctx.AICommCore.rewindOneTurn();
  assert.equal(Boolean(rew && rew.ok), true);
  assert.equal(VW.getEntities().length, 1);
  assert.equal(VW.getEntities()[0].x, -2);
  assert.equal(VW.getEntities()[0].z, -2);
  assert.equal(VW.getEntities()[0].cooldown, 2, 'タイムマシン巻き戻しで座標と cooldown が完全復元');

  // 4) resetGameDirectly({ skipReload: true }) でテスト用エンティティが消え、初期3体（住人1＋生き物2）へ初期化される
  ctx.resetGameDirectly({ skipReload: true });
  assert.equal(VW.getEntities().some(e => e.id === 'ent_tm'), false, 'テスト用エンティティは初期化で消去される');
  assert.equal(VW.getEntities().length, 3, 'resetGameDirectly({ skipReload: true }) で初期3体（住人1＋生き物2）へ初期化される');
});

test('双方向衝突ガード（主人公の進入＆着地ブロック・斜め脇通過許可・canEntityOccupyCell の全障害物ブロック）', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();

  // 主人公を (2, 0, 2) に配置し、正面(北: z-1) の (2, 0, 1) にエンティティを配置
  lex.ROBOT.pos = { x: 2, y: 0, z: 2 };
  lex.ROBOT.rotY = Math.PI; // 北向き（前 = z-1）
  AE.state.inWater = false;
  VW.addEntity({ id: 'ent_block', code: 'E1', name: 'たびの住人', x: 2, y: 0, z: 1 });

  // 主人公が他キャラのいる正面マスへ進めないこと
  const blockedMove = AE.executeAction({ action: 'move', dir: '前', n: 1, target: 'なし', lifeObj: lex.life });
  assert.equal(blockedMove.ok, false, '他キャラがいるマスへの進入はブロックされる');
  assert.equal(lex.ROBOT.pos.x, 2);
  assert.equal(lex.ROBOT.pos.z, 2);

  // 案A：他キャラの脇を斜め移動（右前 = x+1, z-1 = (3, 0, 1)）は通過許可
  const diagMove = AE.executeAction({ action: 'move', dir: '右前', n: 1, target: 'なし', lifeObj: lex.life });
  assert.equal(diagMove.ok, true, '斜め脇通過（案A）は許可される');
  assert.equal(lex.ROBOT.pos.x, 3);
  assert.equal(lex.ROBOT.pos.z, 1);

  // 他キャラ側 canEntityOccupyCell の全障害物ブロック確認
  assert.equal(AE.canEntityOccupyCell(3, 0, 1), false, '主人公現在座標はブロック');
  assert.equal(AE.canEntityOccupyCell(2, 0, 1), false, '他の他キャラ座標はブロック');
  assert.equal(AE.canEntityOccupyCell(2, 0, 1, 'ent_block'), true, '自身除外なら空き地扱い');
  assert.equal(AE.canEntityOccupyCell(6, 0, 0), false, '自然の湧き水はブロック');
  assert.equal(AE.canEntityOccupyCell(5, 0, 4), false, '自然物（りんごの木）はブロック');
  assert.equal(AE.canEntityOccupyCell(-15, -2, -15), false, '海はブロック');
  assert.equal(AE.canEntityOccupyCell(0, 3, 0), false, '空中（足元なし）はブロック');

  VW.addStructure({ id: 'st_occ', code: 'S1', name: 'かこい', type: 'shelter', structureType: 'shelter', buildState: 'built', x: 0, y: 0, z: 0 });
  assert.equal(AE.canEntityOccupyCell(0, 0, 0), false, '建築物マスはブロック');
  assert.equal(AE.canEntityOccupyCell(0, 1, 0), false, '登れない建築物の上もブロック');
  assert.equal(AE.canEntityOccupyCell(-2, 0, -2), true, '平地の空きマスは通行可能');
});

await asyncTest('ターン同期整合（通常1T・人間操作1T・睡眠スキップ1Tで1回ずつ発火・0T回復は非発火・日跨ぎ同日冪等）', async () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();

  // cooldown=10 のエンティティを置いて、1ターンごとに1回だけ減ることを全経路で確認
  VW.addEntity({ id: 'ent_sync', code: 'E1', name: 'しまリス', x: -3, y: 0, z: -3, cooldown: 10 });

  // 1) 通常1ターン（共通入口）
  const r1 = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { source: 'manual' });
  assert.equal(r1.ok, true);
  assert.equal(VW.getEntities()[0].cooldown, 9, '通常1ターンで stepEntitiesTurn が1回発火');

  // 2) 人間操作1ターン
  ctx.setControlMode('human', { skipInterrupt: true });
  const r2 = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { source: 'human' });
  assert.equal(r2.ok, true);
  assert.equal(VW.getEntities()[0].cooldown, 8, '人間操作1ターンで stepEntitiesTurn が1回発火');

  // 3) 0ターン回復（リンゴを食べる）では発火しない
  AE.addBagItem('apple', 1);
  lex.life.hunger = 60;
  const rZero = await ctx.AICommCore.executeTurnDecision({ action: 'eat', dir: 'なし', n: 1, target: 'リンゴ' }, { source: 'human' });
  assert.equal(rZero.ok, true);
  assert.equal(rZero.actionRes.isZeroTurnRecovery, true);
  assert.equal(VW.getEntities()[0].cooldown, 8, '0ターン回復では stepEntitiesTurn は発火しない');

  // 4) 睡眠開始（1T）＋睡眠スキップ（1T）で各1回発火
  const rSleepStart = await ctx.AICommCore.executeTurnDecision({ action: 'sleep', dir: 'なし', n: 5, target: 'なし' }, { source: 'human' });
  assert.equal(rSleepStart.ok, true);
  assert.equal(VW.getEntities()[0].cooldown, 7, '睡眠開始ターンで1回発火');
  assert.ok(AE.state.sleepTurnsLeft > 0);
  const rSleepAuto = await ctx.AICommCore.executeTurnDecision({ action: 'posture', dir: 'なし', n: 1, target: '観察' }, { source: 'human' });
  assert.equal(rSleepAuto.ok, true);
  assert.equal(VW.getEntities()[0].cooldown, 6, '睡眠スキップ1ターンで1回発火');

  // 5) 日跨ぎ syncEntitiesOnNewDay の同日冪等性（不足分を3体上限まで安全補充）
  const d1 = AE.runDailyWorldUpdate({ day: 2, prevDay: 1, deltaDays: 1, source: 'turn' });
  assert.equal(d1.entitiesSynced, true, '2日目初回は同期実行');
  assert.ok(d1.entitySyncRes.spawnedCount >= 0 && VW.getEntities().length <= 3, '日跨ぎ同期は平和枠3体上限を守る');
  const d2 = AE.runDailyWorldUpdate({ day: 2, prevDay: 1, deltaDays: 1, source: 'turn' });
  assert.equal(d2.entitiesSynced, false, '同日2回目は冪等スキップ');
  assert.equal(d2.entitySyncRes.skippedIdempotent, true);

  ctx.setControlMode('ai', { skipInterrupt: true });
});

test('Step 11-1 エンティティ配置時の VISION_RANGE(entity)・ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  VW.resetToDefault();

  assert.equal(AE.getEffectiveVisionRange('entity', 2), 18, '朝昼夕の entity 視界は18');
  assert.equal(AE.getEffectiveVisionRange('entity', 15), 10, '夜の entity 視界は10');
  assert.equal(AE.getEffectiveVisionRange('entity', 20), 6, '深夜の entity 視界は6');

  VW.addEntity({ id: 'ent_sec', code: 'E1', kind: 'hostile_shadow', faction: 'hostile', name: 'かげの生き物', x: 0, y: 0, z: 0, hp: 3, affinity: -2, cooldown: 1 });
  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  const forbidden = ['hostile', 'friendly', 'neutral', 'affinity', 'maxHp', 'cooldown', 'ENTITY_CATALOG', 'hostile_shadow'];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" を露出しないこと`);
  }
  const audit = AE.getCommandAuditData();
  assert.equal(audit.counts.red, 0, 'Step 11-1 後の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, 'Step 11-1 後の 🟡0 維持');
});

// ----------------------------------------------------------------------------
// [24] Step 11-2: 住人1・生き物2の実稼働・コマンド相乗り・人間操作・図鑑/🔍詳細
// ----------------------------------------------------------------------------
console.log('\n[24] Step 11-2: 住人1・生き物2実稼働・interact/place/play相乗り・人間操作・図鑑/🔍詳細');

test('初期＆日跨ぎスポーン（住人1＋生き物2・計3体上限・保護座標非侵入・同日冪等）と自律安全移動', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  VW.resetToDefault();
  AE.resetState();

  const ents = VW.getEntities();
  assert.equal(ents.length, 3, '初期スポーンで住人1＋生き物2の計3体が出現');
  const kinds = new Set(ents.map(e => e.kind));
  assert.equal(kinds.has('resident_traveler'), true);
  assert.equal(kinds.has('critter_squirrel'), true);
  assert.equal(kinds.has('critter_seabird'), true);

  // 主人公初期座標(2,0,2)周辺・湧き水(6,0,0)周辺・自然物・海へ侵入しないこと
  for (const e of ents) {
    assert.equal(Math.abs(e.x - 2) <= 1 && Math.abs(e.z - 2) <= 1, false, `${e.name} は主人公初期周辺に湧かない`);
    assert.equal(Math.abs(e.x - 6) <= 1 && Math.abs(e.z - 0) <= 1, false, `${e.name} は湧き水周辺に湧かない`);
    assert.equal(VW.isLandXZ(e.x, e.z), true, `${e.name} は陸地上に湧く`);
    assert.equal(VW.isSolid(e.x, e.y, e.z), false, `${e.name} は地形ブロックと重ならない`);
  }

  // 1体退去させたあと日跨ぎで不足分1体だけ補充され、同日2回目は冪等スキップ
  VW.removeEntity('ent_critter_seabird');
  assert.equal(VW.getEntities().length, 2);
  const sync1 = AE.syncEntitiesOnNewDay({ day: 3 });
  assert.equal(sync1.ran, true);
  assert.equal(sync1.spawnedCount, 1, '不足1体だけ補充');
  assert.equal(VW.getEntities().length, 3);
  const sync2 = AE.syncEntitiesOnNewDay({ day: 3 });
  assert.equal(sync2.ran, false);
  assert.equal(sync2.skippedIdempotent, true);

  // 自律移動（forceMove=true）で安全に1歩動き、主人公座標には入らない
  const stepRes = AE.stepEntitiesTurn({ forceMove: true, randFn: () => 0.1 });
  assert.equal(stepRes.ran, true);
  assert.ok(stepRes.movedCount >= 1, '自律移動で1体以上が安全移動する');
  assert.equal(VW.getEntityAt(2, 0, 2), null, '主人公座標へめり込まない');
});

test('既存コマンド相乗り：interact（話す/なでる・自然物明示優先）、place（手渡し・1日1回お礼上限）、play（一緒に遊ぶ）', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();

  // 主人公を (4,0,4)（りんごの木 (5,0,4) の西隣）に置き、北隣 (4,0,3) にたびの住人を配置
  lex.ROBOT.pos = { x: 4, y: 0, z: 4 };
  lex.ROBOT.rotY = Math.PI; // 北向き（前 = z-1 = (4,0,3)）
  AE.state.inWater = false;
  VW.addEntity({
    id: 'ent_resident_traveler', code: 'E1', kind: 'resident_traveler', faction: 'friendly',
    name: 'たびの住人', icon: '🧑', x: 4, y: 0, z: 3, affinity: 0, discovered: false, lastInteractDay: 0
  });

  // 1) 自然物明示指定（target:りんごの木）は他キャラに横取りされず自然物優先
  const natRes = AE.executeAction({ action: 'interact', dir: '右', n: 1, target: 'りんごの木', lifeObj: lex.life });
  assert.equal(natRes.ok, true);
  assert.equal(Boolean(natRes.interactedEntityId), false, '自然物明示指定時は自然物が優先される');

  // 2) interact で住人と話す（発見・好感度+1）
  const talkRes = AE.executeAction({ action: 'interact', dir: '前', n: 1, target: 'たびの住人', lifeObj: lex.life });
  assert.equal(talkRes.ok, true);
  assert.equal(talkRes.interactedEntityId, 'ent_resident_traveler');
  const afterTalk = VW.getEntityAt(4, 0, 3);
  assert.equal(afterTalk.discovered, true);
  assert.equal(afterTalk.affinity, 1);

  // 3) place で手渡し（同日初回はお礼1個あり・2回目はお礼重複なし）
  AE.addBagItem('apple', 2);
  const gift1 = AE.executeAction({ action: 'place', dir: '前', n: 1, target: 'リンゴ', lifeObj: lex.life });
  assert.equal(gift1.ok, true);
  assert.equal(gift1.giftedEntityId, 'ent_resident_traveler');
  assert.ok(gift1.thanksGiftId, '同日初回はお礼アイテムあり');
  assert.equal(VW.getEntityAt(4, 0, 3).affinity, 2);

  const gift2 = AE.executeAction({ action: 'place', dir: '前', n: 1, target: 'リンゴ', lifeObj: lex.life });
  assert.equal(gift2.ok, true);
  assert.equal(gift2.giftedEntityId, 'ent_resident_traveler');
  assert.equal(gift2.thanksGiftId, null, '同日2回目はお礼重複なし（無限稼ぎ防止）');

  // 4) play で一緒に遊ぶ
  const playRes = AE.executeAction({ action: 'play', dir: 'なし', n: 1, target: 'なし', lifeObj: lex.life });
  assert.equal(playRes.ok, true);
  assert.equal(playRes.playedEntityId, 'ent_resident_traveler');
  assert.equal(playRes.actionLabel.includes('一緒に遊んだ'), true);
});

test('人間操作連携：resolveHumanAutoDir 隣接他キャラ補完・resolveHumanTapDecision kind="entity" 隣接interact/遠距離move', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const lex = getLex(ctx);
  VW.resetToDefault();
  lex.ROBOT.pos = { x: 2, y: 0, z: 2 };
  lex.ROBOT.rotY = Math.PI; // 北向き（右 = x+1）
  VW.addEntity({
    id: 'ent_critter_squirrel', code: 'E1', kind: 'critter_squirrel', faction: 'neutral',
    name: 'しまリス', x: 3, y: 0, z: 2
  });

  // 隣接するしまリス（右隣）を resolveHumanAutoDir('interact') が自動補完すること
  const autoDir = ctx.resolveHumanAutoDir('interact', 'なし');
  assert.equal(autoDir, '右', '隣接他キャラの方向（右）を自動補完');

  // 3Dタップ：隣接エンティティは interact、遠距離エンティティは接近 move
  const nearDec = ctx.resolveHumanTapDecision(
    { kind: 'entity', x: 3, y: 0, z: 2, targetCode: 'E1', targetName: 'しまリス' },
    { isHuman: true, pos: { x: 2, y: 0, z: 2 }, rotY: Math.PI, walkMaxStep: 5, sleepTurnsLeft: 0, isLocked: false }
  );
  assert.ok(nearDec);
  assert.equal(nearDec.action, 'interact');
  assert.equal(nearDec.dir, '右');

  const farDec = ctx.resolveHumanTapDecision(
    { kind: 'entity', x: 2, y: 0, z: -4, targetCode: 'E1', targetName: 'しまリス' },
    { isHuman: true, pos: { x: 2, y: 0, z: 2 }, rotY: Math.PI, walkMaxStep: 5, sleepTurnsLeft: 0, isLocked: false }
  );
  assert.ok(farDec);
  assert.equal(farDec.action, 'move');
  assert.equal(farDec.dir, '前');
  assert.equal(farDec.n, 5, 'walkMaxStep=5 でクランプされる');
});

test('図鑑＆🔍詳細：getEntityDetailViewModel 未発見伏せ→発見解放・openDetailModal("entity")＆親モーダル復帰・dex v1互換', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  VW.resetToDefault();
  ctx.safeStorage.removeItem('ai_island_invention_dex_v1');

  // 未発見時は完全伏せ表示
  const maskedVm = ctx.getEntityDetailViewModel('critter_seabird');
  assert.ok(maskedVm);
  assert.equal(maskedVm.discovered, false);
  assert.equal(maskedVm.masked, true);
  assert.equal(maskedVm.name, '？？？');
  assert.equal(maskedVm.summaryText, 'まだ出会っていません');

  // 発見記録（dex v1 互換維持）→ 解放
  assert.equal(ctx.recordEntityDiscoveredToDex('critter_seabird'), true);
  const rawDex = JSON.parse(ctx.safeStorage.getItem('ai_island_invention_dex_v1'));
  assert.equal(rawDex.version, 1, 'dex v1 スキーマ維持');
  assert.equal(Array.isArray(rawDex.items), true);
  assert.equal(rawDex.discoveredEntities.includes('critter_seabird'), true);

  const revealedVm = ctx.getEntityDetailViewModel('critter_seabird');
  assert.equal(revealedVm.discovered, true);
  assert.equal(revealedVm.masked, false);
  assert.equal(revealedVm.name, 'うみどり');

  // 親モーダル（#modal-diary）を開いたまま openDetailModal('entity') を開閉しても親が閉じず復帰する
  ctx.openInventionDexModal();
  assert.equal(ctx.switchInventionDexTab('entity'), 'entity');
  const diaryEl = ctx.document.getElementById('modal-diary');
  const detVm = ctx.openDetailModal('entity', 'critter_seabird');
  assert.ok(detVm && detVm.name === 'うみどり');
  assert.equal(ctx.isDetailModalOpen(), true);
  assert.equal(diaryEl.classList.contains('active'), true, '親モーダルは閉じない');
  ctx.closeDetailModal();
  assert.equal(ctx.isDetailModalOpen(), false);
  assert.equal(diaryEl.classList.contains('active'), true, '詳細を閉じても親モーダルへ復帰');
  ctx.closeModal('modal-diary');
});

test('住人・生き物登場時の ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();
  lex.ROBOT.pos = { x: 2, y: 0, z: 2 };
  lex.ROBOT.rotY = Math.PI;
  AE.state.inWater = false;

  // 隣接にたびの住人、少し先にしまリスを配置
  VW.addEntity({
    id: 'ent_resident_traveler', code: 'E1', kind: 'resident_traveler', faction: 'friendly',
    name: 'たびの住人', icon: '🧑', x: 2, y: 0, z: 1, hp: 3, maxHp: 3, affinity: 2, state: 'friendly'
  });
  VW.addEntity({
    id: 'ent_critter_squirrel', code: 'E2', kind: 'critter_squirrel', faction: 'neutral',
    name: 'しまリス', icon: '🐿️', x: 2, y: 0, z: 6, hp: 2, maxHp: 2, affinity: 0, state: 'wander'
  });
  AE.addBagItem('apple', 1);

  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  assert.equal(prompt.includes('たびの住人'), true, '隣接住人が自然な日本語で視界に出る');
  assert.equal(prompt.includes('しまリス'), true, '遠くの生き物が自然な日本語で視界に出る');
  const forbidden = [
    'friendly', 'neutral', 'hostile', 'resident_traveler', 'critter_squirrel', 'critter_seabird',
    'affinity', '好感度', 'maxHp', 'HP', 'お礼', 'プレゼントすると', '1日1回'
  ];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" を露出しないこと`);
  }

  const audit = AE.getCommandAuditData();
  assert.equal(audit.counts.red, 0, '住人・生き物隣接時の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, '住人・生き物隣接時の 🟡0 維持');
});

// ----------------------------------------------------------------------------
// [25] Step 11-3: 敵対キャラ1種・詰み防止4重ガード・throw/interact撃退・独立設定トグル
// ----------------------------------------------------------------------------
console.log('\n[25] Step 11-3: 敵対キャラ1種・詰み防止4重ガード・throw/interact撃退・独立設定トグル');

test('1〜5日目序盤保護・6日目以降夜出現・朝/災害退去・最大1体＆総数4体上限・ai_hostile_entities_enabled_v1独立保存＆OFF即退去', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  const saveKey = 'ais_island_voxel_save_v4';
  VW.resetToDefault();
  AE.resetState(); // 住人1＋生き物2＝3体

  // 独立保存キー：未設定・不正値フォールバックは true
  ctx.safeStorage.removeItem('ai_hostile_entities_enabled_v1');
  assert.equal(ctx.getHostileEntitiesEnabled(), true, '既定 true');
  ctx.safeStorage.setItem('ai_hostile_entities_enabled_v1', 'invalid_xyz');
  assert.equal(ctx.getHostileEntitiesEnabled(), true, '不正値は true フォールバック');

  // 1〜5日目（夜でも）序盤保護により不発
  lex.GAME_DAY = 5;
  lex.TIME_STEP = 15; // 夜
  const earlyStep = AE.stepEntitiesTurn({ day: 5, timeStep: 15 });
  assert.equal(earlyStep.hostileSpawned, false, '5日目までは序盤保護で不発');
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 0);

  // 6日目・昼は不発、6日目・夜で最大1体（総数4体上限）出現
  lex.GAME_DAY = 6;
  lex.TIME_STEP = 7; // 昼
  assert.equal(AE.stepEntitiesTurn({ day: 6, timeStep: 7 }).hostileSpawned, false, '昼は不発');
  lex.TIME_STEP = 15; // 夜
  const nightStep = AE.stepEntitiesTurn({ day: 6, timeStep: 15 });
  assert.equal(nightStep.hostileSpawned, true, '6日目・夜に敵対1体出現');
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 1, '敵対は最大1体');
  assert.equal(VW.getEntities().length, 4, '平和3＋敵対1＝総数4体上限');

  // 朝時間帯（step=1）移行で自動退去
  const morningStep = AE.stepEntitiesTurn({ day: 7, timeStep: 1 });
  assert.equal(morningStep.hostileDespawnedCount, 1, '朝時間帯で敵対が安全退去');
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 0);

  // 災害発生中になったときも自動退去
  AE.spawnHostileEntityNow({ force: true, day: 7 });
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 1);
  ctx.setHazardState({ kind: 'quake', scale: 2, phase: 'active', remainingTurns: 2 });
  const hzStep = AE.stepEntitiesTurn({ day: 7, timeStep: 16 });
  assert.equal(hzStep.hostileDespawnedCount, 1, '災害発生中で敵対が安全退去');
  ctx.clearHazardState({ resetAll: true });

  // OFF切替で即時安全退去＆WORLD_SAVE_KEY・タイムマシン非干渉
  AE.spawnHostileEntityNow({ force: true, day: 7 });
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 1);
  assert.equal(ctx.setHostileEntitiesEnabled(false), false);
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 0, 'OFF切替で敵対を即時退去');
  assert.equal(ctx.saveWorldState(), true);
  const savedRaw = JSON.parse(ctx.safeStorage.getItem(saveKey));
  assert.equal('hostileEntitiesEnabled' in savedRaw, false, 'WORLD_SAVE_KEY へ非混入');
  ctx.AICommCore.clearTimeMachine();
  assert.equal(ctx.getHostileEntitiesEnabled(), false, 'タイムマシン操作でも設定不変');
  ctx.setHostileEntitiesEnabled(true);
});

test('詰み防止ガード：睡眠中・災害中・完成済み shelter/hut そばの攻撃抑止、体力15フロア（20→15/12→12）、攻撃クールダウン', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();
  ctx.setHostileEntitiesEnabled(true);

  lex.GAME_DAY = 6;
  lex.TIME_STEP = 16; // 夜
  lex.ROBOT.pos = { x: 2, y: 0, z: 2 };
  AE.state.inWater = false;
  VW.addEntity({
    id: 'ent_hostile_shadow', code: 'E1', kind: 'hostile_shadow', faction: 'hostile',
    name: 'かげの生き物', x: 2, y: 0, z: 1, hp: 2, maxHp: 2, cooldown: 0
  });

  // 1) 睡眠中は攻撃抑止
  lex.life.health = 50;
  lex.life.energy = 80;
  const rSleep = AE.stepEntitiesTurn({ day: 6, timeStep: 16, isSleeping: true });
  assert.equal(rSleep.hostileAttackCount, 0, '睡眠中は攻撃ゼロ');
  assert.equal(lex.life.health, 50);

  // 2) 完成済み shelter そばでは攻撃抑止
  VW.addStructure({ id: 'st_safe_sh', code: 'S1', name: 'かこい', type: 'shelter', structureType: 'shelter', buildState: 'built', x: 1, y: 0, z: 2, durability: 40, maxDurability: 40 });
  const rShelter = AE.stepEntitiesTurn({ day: 6, timeStep: 16, isSleeping: false });
  assert.equal(rShelter.hostileAttackCount, 0, '完成済み shelter そばでは攻撃ゼロ');
  assert.equal(lex.life.health, 50);
  VW.removeStructure('st_safe_sh');

  // 3) 平常屋外・隣接＆cooldown=0：体力20→15安全フロア止まり＆攻撃クールダウン設定で次ターン連打なし
  lex.life.health = 20;
  lex.life.energy = 80;
  VW.updateEntity('ent_hostile_shadow', { cooldown: 0 });
  const rAtk1 = AE.stepEntitiesTurn({ day: 6, timeStep: 16, isSleeping: false });
  assert.equal(rAtk1.hostileAttackCount, 1, '平常屋外隣接で1回妨害攻撃');
  assert.equal(lex.life.health, 15, '体力20→15安全フロアで止まる');
  assert.equal(lex.life.energy, 79, '元気-1');
  assert.ok(VW.getEntityAt(2, 0, 1).cooldown >= 2, '攻撃後にクールダウンが設定される');

  // 次ターンはクールダウン中のため連続殴りなし
  const rAtkCd = AE.stepEntitiesTurn({ day: 6, timeStep: 17, isSleeping: false });
  assert.equal(rAtkCd.hostileAttackCount, 0, 'クールダウン中は連続攻撃しない');

  // 4) 体力12（すでに15未満）のときは敵対攻撃で0ダメージ（12不変）
  lex.life.health = 12;
  VW.updateEntity('ent_hostile_shadow', { cooldown: 0 });
  const rLow = AE.stepEntitiesTurn({ day: 6, timeStep: 18, isSleeping: false });
  assert.equal(rLow.hostileAttackCount, 1);
  assert.equal(lex.life.health, 12, '体力12は15安全フロアにより0ダメージ（12不変）');
});

test('既存コマンド相乗り：throw撃退＆同日再出現防止、友好誤爆非消滅、interact追い払い撃退、place敵対拒否（素材未消費）', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();
  ctx.setHostileEntitiesEnabled(true);
  lex.GAME_DAY = 6;
  lex.TIME_STEP = 16;
  lex.ROBOT.pos = { x: 2, y: 0, z: 2 };
  lex.ROBOT.rotY = Math.PI; // 北向き（前 = z-1）
  AE.state.inWater = false;

  // 1) place：敵対キャラへの手渡しは安全失敗＆素材未消費
  VW.addEntity({ id: 'ent_hostile_shadow', code: 'E1', kind: 'hostile_shadow', faction: 'hostile', name: 'かげの生き物', x: 2, y: 0, z: 1, hp: 2, maxHp: 2 });
  AE.addBagItem('apple', 1);
  const placeFail = AE.executeAction({ action: 'place', dir: '前', n: 1, target: 'リンゴ', lifeObj: lex.life });
  assert.equal(placeFail.ok, false, '敵対キャラへの手渡しは拒否');
  assert.equal(AE.countBagItem('apple'), 1, '素材は未消費のまま');

  // 2) interact：手持ち不要の追い払い（hp 2→1→0 で撃退＆同日再出現防止）
  const rep1 = AE.executeAction({ action: 'interact', dir: '前', n: 1, target: 'かげの生き物', lifeObj: lex.life });
  assert.equal(rep1.ok, true);
  assert.equal(rep1.defeatedHostile, false);
  const hAfter1 = VW.getEntities().find(e => e.id === 'ent_hostile_shadow');
  assert.ok(hAfter1 && hAfter1.hp === 1, '追い払い1回目で hp-1');
  // 隣へ戻して2回目の追い払いで撃退
  VW.updateEntity('ent_hostile_shadow', { x: 2, y: 0, z: 1 });
  const rep2 = AE.executeAction({ action: 'interact', dir: '前', n: 1, target: 'かげの生き物', lifeObj: lex.life });
  assert.equal(rep2.ok, true);
  assert.equal(rep2.defeatedHostile, true, '追い払い2回目で撃退');
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 0);
  // 同日再出現防止
  assert.equal(AE.spawnHostileEntityNow({ day: 6, timeStep: 17, force: false }), null, '同日撃退済みは再出現しない');

  // 3) throw：石を投げて遠距離（2マス先）の敵対キャラを一撃撃退
  AE.state.hostileDefeatedDay = 0;
  VW.addEntity({ id: 'ent_hostile_shadow', code: 'E1', kind: 'hostile_shadow', faction: 'hostile', name: 'かげの生き物', x: 2, y: 0, z: 0, hp: 2, maxHp: 2 });
  AE.addBagItem('stone', 1);
  const thRes = AE.executeAction({ action: 'throw', dir: '前', n: 1, target: '石', lifeObj: lex.life });
  assert.equal(thRes.ok, true);
  assert.equal(thRes.defeatedHostile, true, '石投げ命中で敵対キャラを撃退');
  assert.equal(VW.getEntities().filter(e => e.faction === 'hostile').length, 0);

  // 4) throw：友好キャラへの誤爆は消滅させず驚いて距離を取るのみ
  VW.addEntity({ id: 'ent_res', code: 'E2', kind: 'resident_traveler', faction: 'friendly', name: 'たびの住人', x: 2, y: 0, z: 1, hp: 3, maxHp: 3, affinity: 2 });
  AE.addBagItem('branch', 1);
  const thFriendly = AE.executeAction({ action: 'throw', dir: '前', n: 1, target: '枝', lifeObj: lex.life });
  assert.equal(thFriendly.ok, true);
  assert.equal(thFriendly.defeatedHostile, false);
  const resAfter = VW.getEntities().find(e => e.id === 'ent_res');
  assert.ok(resAfter, '友好キャラは消滅しない');
  assert.equal(resAfter.affinity, 1, '驚いて好感度が1だけ下がる');
});

await asyncTest('図鑑＆🔍詳細：hostile_shadow 未発見伏せ→発見解放・タイムマシン巻き戻し整合', async () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();
  ctx.AICommCore.clearTimeMachine();
  ctx.safeStorage.removeItem('ai_island_invention_dex_v1');

  // 未発見時は完全伏せ表示
  const masked = ctx.getEntityDetailViewModel('hostile_shadow');
  assert.ok(masked && masked.masked === true && masked.name === '？？？' && masked.summaryText === 'まだ出会っていません');

  // 敵対を配置して1ターン実行（発見＆hp/位置同期）→ 巻き戻しで元状態へ復元
  lex.GAME_DAY = 6;
  lex.TIME_STEP = 16;
  lex.ROBOT.pos = { x: 2, y: 0, z: 2 };
  lex.ROBOT.rotY = Math.PI;
  VW.addEntity({ id: 'ent_hostile_shadow', code: 'E1', kind: 'hostile_shadow', faction: 'hostile', name: 'かげの生き物', x: 2, y: 0, z: 1, hp: 2, maxHp: 2, discovered: false, cooldown: 2 });
  const tRes = await ctx.AICommCore.executeTurnDecision({ action: 'interact', dir: '前', n: 1, target: 'かげの生き物' }, { recordTimeMachine: true });
  assert.equal(tRes.ok, true);
  const revealed = ctx.getEntityDetailViewModel('hostile_shadow');
  assert.equal(revealed.masked, false);
  assert.equal(revealed.name, 'かげの生き物');

  const rew = ctx.AICommCore.rewindOneTurn();
  assert.equal(Boolean(rew && rew.ok), true);
  const rewEnt = VW.getEntityAt(2, 0, 1);
  assert.ok(rewEnt && rewEnt.hp === 2, 'タイムマシン巻き戻しで敵対キャラの位置と hp=2 が完全復元');
});

test('敵対キャラ登場・隣接状態での ai_input.js ネタバレゼロ＆3色監査 🔴0・🟡0 維持', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();
  lex.GAME_DAY = 6;
  lex.TIME_STEP = 16;
  lex.ROBOT.pos = { x: 2, y: 0, z: 2 };
  lex.ROBOT.rotY = Math.PI;
  AE.state.inWater = false;
  VW.addEntity({ id: 'ent_hostile_shadow', code: 'E1', kind: 'hostile_shadow', faction: 'hostile', name: 'かげの生き物', x: 2, y: 0, z: 1, hp: 2, maxHp: 2, state: 'alert', cooldown: 2 });
  AE.addBagItem('stone', 1);

  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  assert.equal(prompt.includes('かげの生き物'), true, '自然な日本語名で視界に出る');
  const forbidden = [
    'hostile', 'hostile_shadow', 'maxHp', 'HP', 'hp', 'cooldown', 'クールダウン',
    'ダメージ', '6日目', '投げると撃退', '安全フロア', '15未満'
  ];
  for (const f of forbidden) {
    assert.equal(prompt.includes(f), false, `AIプロンプトへ "${f}" を露出しないこと`);
  }
  const audit = AE.getCommandAuditData();
  assert.equal(audit.counts.red, 0, '敵対キャラ隣接時の 🔴0 維持');
  assert.equal(audit.counts.yellow, 0, '敵対キャラ隣接時の 🟡0 維持');
});

// ----------------------------------------------------------------------------
// 26. PR #85: 31,250ブロック描画耐性＆高速化・落下/空中rest/自然物直下ガード
// ----------------------------------------------------------------------------
console.log('\n[26] PR #85: 31,250ブロック描画耐性＆高速化・落下/空中rest/自然物直下ガード');

test('forEachExposedVoxel が初期/全面/3D極端虫食い(26,775個)で isExposed と完全一致し MAX_SUB_INSTANCES >= 31250 であること', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const C = VW.CONST;
  const B = C.BLOCK;

  // world.js の MAX_SUB_INSTANCES >= 31250 かつ共有 Matrix4 再利用を確認
  const worldSrc = fs.readFileSync(path.join(REPO_ROOT, 'world.js'), 'utf8');
  const mMax = worldSrc.match(/const\s+MAX_SUB_INSTANCES\s*=\s*(\d+)/);
  assert.ok(mMax && Number(mMax[1]) >= 31250, `MAX_SUB_INSTANCES が 31250 以上であること（実測: ${mMax ? mMax[1] : 'none'}）`);
  assert.equal(worldSrc.includes('const voxelWorkMatrix = new THREE.Matrix4()'), true, '共有 Matrix4 が定義されていること');

  const verifyExactMatch = (label, expectedCount = null) => {
    const fastKeys = [];
    VW.forEachExposedVoxel((x, y, z, id, wx, wy, wz) => {
      fastKeys.push(`${x},${y},${z},${id},${wx.toFixed(2)},${wy.toFixed(2)},${wz.toFixed(2)}`);
    });
    const refKeys = [];
    for (let x = C.MIN_X; x <= C.MAX_X; x++) {
      const wx = VW.voxelToWorldX(x);
      for (let y = C.MIN_Y; y <= C.MAX_Y; y++) {
        const wy = y * C.SUB_SIZE + 0.10;
        for (let z = C.MIN_Z; z <= C.MAX_Z; z++) {
          const id = VW.get(x, y, z);
          if (id === B.AIR || id === B.BUILDING || id === B.SPRING || id === B.SIGN || id === B.CHEST || id === B.NATURE || id === B.STRUCTURE) continue;
          if (y !== -2 && !VW.isExposed(x, y, z)) continue;
          refKeys.push(`${x},${y},${z},${id},${wx.toFixed(2)},${wy.toFixed(2)},${VW.voxelToWorldZ(z).toFixed(2)}`);
        }
      }
    }
    assert.equal(fastKeys.length, refKeys.length, `[${label}] 露出ブロック数が完全一致`);
    if (expectedCount !== null) {
      assert.equal(fastKeys.length, expectedCount, `[${label}] 期待露出数 ${expectedCount} と一致`);
    }
    for (let i = 0; i < fastKeys.length; i++) {
      if (fastKeys[i] !== refKeys[i]) {
        assert.fail(`[${label}] index=${i} 不一致: fast=${fastKeys[i]} vs ref=${refKeys[i]}`);
      }
    }
  };

  // 1) 初期状態
  VW.resetToDefault();
  verifyExactMatch('initial', 4064);

  // 2) 全面31,250埋め（自然物・湧き水保持）
  for (let x = C.MIN_X; x <= C.MAX_X; x++)
    for (let y = C.MIN_Y; y <= C.MAX_Y; y++)
      for (let z = C.MIN_Z; z <= C.MAX_Z; z++) VW.set(x, y, z, B.SOIL);
  VW.enforceStaticStructures();
  verifyExactMatch('full_31250', 6460);

  // 3) 3D極端虫食い（露出26,775個 > 旧上限24,000）
  for (let x = C.MIN_X; x <= C.MAX_X; x++)
    for (let y = C.MIN_Y; y <= C.MAX_Y; y++)
      for (let z = C.MIN_Z; z <= C.MAX_Z; z++) {
        VW.set(x, y, z, ((x + 2 * y + 3 * z + 1000) % 7 === 0) ? B.AIR : B.SOIL);
      }
  VW.enforceStaticStructures();
  verifyExactMatch('worst_3d_swiss', 26775);
});

test('resolveRobotAfterGravity で落下先に自然物・他キャラ・自然湧き水・登れない建築があっても重なりスタックしないこと', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  const stats = AE.getBodyStats();

  // 1) 自然物（[N1]りんごの木 (5,0,4)）の真上 y=3 から垂直落下 → 上に乗らず近傍安全マスへ着地
  VW.resetToDefault();
  lex.ROBOT.pos = { x: 5, y: 3, z: 4 };
  AE.state.inWater = false;
  const rNat = AE.resolveRobotAfterGravity({ x: 5, y: 3, z: 4 }, stats, []);
  assert.equal(rNat.curX === 5 && rNat.curZ === 4 && rNat.curY === 1, false, '自然物の上(5,1,4)に乗らないこと');
  assert.equal(VW.isNatureBlock(rNat.curX, rNat.curY - 1, rNat.curZ), false, '着地先の真下が自然物でないこと');

  // 2) 自然湧き水 (6,0,0) の真上 y=3 から垂直落下 → 上に乗らない
  VW.resetToDefault();
  lex.ROBOT.pos = { x: 6, y: 3, z: 0 };
  const rSpr = AE.resolveRobotAfterGravity({ x: 6, y: 3, z: 0 }, stats, []);
  assert.equal(rSpr.curX === 6 && rSpr.curZ === 0 && rSpr.curY === 1, false, '自然湧き水の上(6,1,0)に乗らないこと');
  assert.equal(VW.isSpringBlock(rSpr.curX, rSpr.curY - 1, rSpr.curZ), false, '着地先の真下が湧き水でないこと');

  // 3) 登れない建築（hut）の真上 y=3 から垂直落下 → 上に乗らない
  VW.resetToDefault();
  VW.addStructure({ id: 'st_hut_grav', code: 'S1', name: 'こや', type: 'hut', structureType: 'hut', buildState: 'built', climbable: false, x: 0, y: 0, z: 0 });
  lex.ROBOT.pos = { x: 0, y: 3, z: 0 };
  const rSt = AE.resolveRobotAfterGravity({ x: 0, y: 3, z: 0 }, stats, []);
  assert.equal(rSt.curX === 0 && rSt.curZ === 0 && rSt.curY === 1, false, '登れない建築の上(0,1,0)に乗らないこと');
  assert.equal(VW.isStructureBlock(rSt.curX, rSt.curY - 1, rSt.curZ), false, '着地先の真下が登れない建築でないこと');

  // 4) 他キャラ (2,0,2) の真上 y=3 から垂直落下 → 重ならない
  VW.resetToDefault();
  VW.addEntity({ id: 'ent_grav_1', code: 'E1', kind: 'resident_traveler', faction: 'friendly', name: 'たびの住人', x: 2, y: 0, z: 2 });
  lex.ROBOT.pos = { x: 2, y: 3, z: 2 };
  const rEnt = AE.resolveRobotAfterGravity({ x: 2, y: 3, z: 2 }, stats, []);
  assert.equal(VW.getEntityAt(rEnt.curX, rEnt.curY, rEnt.curZ), null, '着地先に他キャラがいないこと');
  assert.equal(VW.getEntityAt(rEnt.curX, rEnt.curY - 1, rEnt.curZ), null, '着地先の真下に他キャラがいないこと');
});

test('足元が空気の状態で rest がブロックされ、地上接地時は従来どおり実行可能・3色監査 🔴0/🟡0 維持', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();

  // 空中（湧き水(6,0,0)と同高度でなくても、水ボトル所持かつ足元空気の y=3）
  AE.addBagItem('water_bottle', 1);
  lex.ROBOT.pos = { x: 2, y: 3, z: 2 };
  AE.state.inWater = false;
  assert.equal(AE.isGroundedForRest({ x: 2, y: 3, z: 2 }, null), false, '足元空気では未接地判定');
  const airRest = AE.executeAction({ action: 'rest', dir: 'なし', n: 1, target: 'なし', lifeObj: lex.life });
  assert.equal(airRest.ok, false, '空中では rest がブロックされる');
  assert.equal(airRest.actionLabel.includes('空中'), true, '空中ブロック理由が返る');

  const airAudit = AE.getCommandAuditData();
  assert.equal(airAudit.counts.red, 0, '空中状態での 3色監査 🔴0 維持');
  assert.equal(airAudit.counts.yellow, 0, '空中状態での 3色監査 🟡0 維持');

  // 地上接地時（湧き水(6,0,0)の隣 (5,0,0)）は従来どおり休憩可能
  lex.ROBOT.pos = { x: 5, y: 0, z: 0 };
  assert.equal(AE.isGroundedForRest({ x: 5, y: 0, z: 0 }, null), true, '地上接地時は接地判定');
  const landRest = AE.executeAction({ action: 'rest', dir: 'なし', n: 1, target: 'なし', lifeObj: lex.life });
  assert.equal(landRest.ok, true, '地上湧き水そばでは従来どおり rest 成功');
  const landAudit = AE.getCommandAuditData();
  assert.equal(landAudit.counts.red, 0, '地上状態での 3色監査 🔴0 維持');
  assert.equal(landAudit.counts.yellow, 0, '地上状態での 3色監査 🟡0 維持');
});

test('[N7]浮かぶ岩を除く自然物の真下ブロックが掘削ガードされ空中浮遊しないこと', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  const B = VW.CONST.BLOCK;
  VW.resetToDefault();

  // [N1]りんごの木 (5,0,4) の真下 (5,-1,4) は掘削不可
  assert.equal(VW.isNatureSupportBlock(5, -1, 4), true, '[N1]真下は自然物支持ブロック');
  assert.equal(VW.isDiggable(5, -1, 4), false, '[N1]真下は isDiggable === false');

  // 隣 (4,0,4) から前下（[N1]の真下 (5,-1,4)）を掘ろうとしても拒否され土が残る
  lex.ROBOT.pos = { x: 4, y: 0, z: 4 };
  lex.ROBOT.rotY = Math.PI / 2; // +X 方向を向く
  const digRes = AE.executeAction({ action: 'dig', dir: '前下', n: 1, target: '土', lifeObj: lex.life });
  assert.equal(digRes.ok, false, '自然物真下の土は掘削拒否される');
  assert.notEqual(VW.get(5, -1, 4), B.AIR, '自然物真下の土が消えずに残っていること');

  // [N7]浮かぶ岩 (9,5,-5) は浮遊前提のため、仮に真下 (9,4,-5) に土を置いても掘削可能のまま
  VW.set(9, 4, -5, B.LOOSE_SOIL);
  assert.equal(VW.isNatureSupportBlock(9, 4, -5), false, '[N7]浮かぶ岩の真下は支持ガード対象外');
  assert.equal(VW.isDiggable(9, 4, -5), true, '[N7]浮かぶ岩の真下の土は掘削可能');

  // 湧き水 (6,0,0) の真下 (6,-1,0) は既存の崩壊仕様を維持（掘削可能）
  assert.equal(VW.isDiggable(6, -1, 0), true, '湧き水直下は既存仕様どおり掘削可能');
});

// ----------------------------------------------------------------------------
// 27. PR #86: タイトル画面パステル系ボクセルロボット風＆手描き調デザイン
// ----------------------------------------------------------------------------
console.log('\n[27] PR #86: タイトル画面パステル系ボクセルロボット風＆手描き調デザイン');

test('タイトル画面の必須要素ID存在・ゼロ依存・ミニSVGロボットのtextContent上書き耐性配置', () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
  const requiredIds = [
    'title-screen-overlay',
    'btn-title-bgm',
    'title-voxel-mascot',
    'title-screen-badge',
    'title-screen-main-title',
    'title-screen-subtitle',
    'title-save-notice',
    'btn-title-continue',
    'btn-title-newgame'
  ];
  for (const id of requiredIds) {
    const matches = html.match(new RegExp(`id="${id}"`, 'g')) || [];
    assert.equal(matches.length, 1, `index.html に id="${id}" が1つだけ存在すること（実測: ${matches.length}）`);
  }

  // タイトル画面HTMLブロックを切り出してゼロ依存・構造を検証
  const overlayStart = html.indexOf('<div id="title-screen-overlay"');
  const overlayEnd = html.indexOf('<!-- 上部パネル：基本6ゲージ', overlayStart);
  assert.ok(overlayStart > 0 && overlayEnd > overlayStart, 'タイトル画面ブロックが抽出できること');
  const overlayHtml = html.slice(overlayStart, overlayEnd);

  assert.equal(/<img\b/i.test(overlayHtml), false, 'タイトル画面HTMLに外部/画像imgタグを使わないこと');
  assert.equal(/https?:\/\//i.test(overlayHtml.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')), false, 'タイトル画面HTMLに外部URL参照がないこと');
  assert.equal(/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(html), false, '外部フォント読み込みを追加していないこと');

  // ミニSVGロボットが .textContent 上書き対象要素の内側ではなく外側（兄弟）に配置されていること
  const textContentTargets = [
    'title-screen-badge',
    'title-screen-main-title',
    'title-screen-subtitle',
    'title-save-notice',
    'btn-title-continue',
    'btn-title-newgame',
    'btn-title-bgm'
  ];
  for (const tid of textContentTargets) {
    const m = overlayHtml.match(new RegExp(`id="${tid}"[^>]*>([\\s\\S]*?)<\\/(?:span|div|button)>`));
    assert.ok(m, `要素 #${tid} が正しく閉じられていること`);
    assert.equal(m[1].includes('<svg') || m[1].includes('<span') || m[1].includes('<div'), false, `#${tid} の内側に装飾DOMを入れないこと（textContent上書き耐性）`);
  }
  assert.equal(overlayHtml.includes('class="title-voxel-robot-svg"'), true, '軽量インラインSVGボクセルロボットが含まれること');
  assert.equal(html.includes('@media (max-height: 680px)'), true, '狭画面(360x640)対応メディアクエリがあること');
  assert.equal(html.includes('@media (prefers-reduced-motion: reduce)'), true, 'prefers-reduced-motion 対応があること');
});

test('TITLE_SCREEN_CONFIG.badgeText 含む6項目同期・セーブ有無での主/副ボタン切替・BGM同期・ネタバレゼロ＆3色監査 🔴0/🟡0', () => {
  resetSandboxWorld(ctx);
  const cfg = ctx.TITLE_SCREEN_CONFIG;
  assert.ok(cfg && cfg.badgeText && cfg.title && cfg.subtitle && cfg.continueLabel && cfg.newGameLabel && cfg.newGameConfirmText, 'TITLE_SCREEN_CONFIG の全6キーが定義されていること');

  // 仮DOMを用意して syncTitleScreenUI() と IslandAudio の同期を検証
  const makeMockEl = () => {
    const classes = new Set();
    return {
      textContent: '',
      title: '',
      style: {},
      classList: {
        toggle: (cls, force) => {
          if (force === undefined) {
            if (classes.has(cls)) { classes.delete(cls); return false; }
            classes.add(cls); return true;
          }
          if (force) classes.add(cls); else classes.delete(cls);
          return Boolean(force);
        },
        contains: (cls) => classes.has(cls),
        add: (cls) => classes.add(cls),
        remove: (cls) => classes.delete(cls)
      }
    };
  };
  const mockEls = {
    'title-screen-overlay': makeMockEl(),
    'title-screen-badge': makeMockEl(),
    'title-screen-main-title': makeMockEl(),
    'title-screen-subtitle': makeMockEl(),
    'title-save-notice': makeMockEl(),
    'btn-title-continue': makeMockEl(),
    'btn-title-newgame': makeMockEl(),
    'btn-title-bgm': makeMockEl()
  };
  const origGetById = ctx.document.getElementById;
  ctx.document.getElementById = (id) => mockEls[id] || origGetById.call(ctx.document, id);
  try {
    // 1) セーブなし：はじめから主ボタン・つづきから非表示・badgeText同期
    vm.runInContext('safeStorage.removeItem(WORLD_SAVE_KEY);', ctx);
    ctx.openTitleScreen();
    assert.equal(mockEls['title-screen-badge'].textContent, cfg.badgeText, 'badgeText が #title-screen-badge へ同期される');
    assert.equal(mockEls['title-screen-main-title'].textContent, cfg.title, 'title が同期される');
    assert.equal(mockEls['title-screen-subtitle'].textContent, cfg.subtitle, 'subtitle が同期される');
    assert.equal(mockEls['btn-title-continue'].style.display, 'none', 'セーブなし時はつづきから非表示');
    assert.equal(mockEls['btn-title-newgame'].classList.contains('title-btn-primary'), true, 'セーブなし時ははじめからが主ボタン');
    assert.equal(mockEls['btn-title-newgame'].classList.contains('title-btn-sub'), false);

    // 2) セーブあり：つづきから表示＋サマリー・はじめから副ボタン
    vm.runInContext('GAME_DAY = 4; TIME_STEP = 6; saveWorldState();', ctx);
    ctx.syncTitleScreenUI();
    assert.equal(mockEls['btn-title-continue'].style.display, 'flex', 'セーブあり時はつづきから表示');
    assert.equal(mockEls['btn-title-continue'].textContent.includes('4日目'), true, 'つづきからに日数サマリーが含まれる');
    assert.equal(mockEls['btn-title-newgame'].classList.contains('title-btn-primary'), false);
    assert.equal(mockEls['btn-title-newgame'].classList.contains('title-btn-sub'), true, 'セーブあり時ははじめからが副ボタン');

    // 3) 右上 #btn-title-bgm のミュート切替同期
    ctx.IslandAudio.setBgmEnabled(true);
    assert.equal(mockEls['btn-title-bgm'].textContent, '🔊');
    assert.equal(mockEls['btn-title-bgm'].classList.contains('bgm-muted'), false);
    ctx.IslandAudio.toggleBgmMute();
    assert.equal(mockEls['btn-title-bgm'].textContent, '🔇');
    assert.equal(mockEls['btn-title-bgm'].classList.contains('bgm-muted'), true);
    ctx.IslandAudio.setBgmEnabled(true);
  } finally {
    ctx.document.getElementById = origGetById;
    ctx.closeTitleScreen({ flushWarning: false });
  }

  // 4) ネタバレゼロ＆3色監査 🔴0/🟡0 維持
  const prompt = ctx.AI_SYS.input.buildUserPrompt(null, null);
  assert.equal(prompt.includes('title-voxel-mascot') || prompt.includes('badgeText'), false, 'AIプロンプトへタイトル装飾情報を露出しない');
  const audit = ctx.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0, '🔴0 維持');
  assert.equal(audit.counts.yellow, 0, '🟡0 維持');
});

// ----------------------------------------------------------------------------
// 28. PR #87: AI行動＆選択肢ガード（空中対象の誤誘導・経路なしmove除外・interact湧き水フォールバック厳密化）
// ----------------------------------------------------------------------------
console.log('\n[28] PR #87: AI行動＆選択肢ガード');

test('①到達不能な空中対象[N7]の再pointで「次はmove」案内・目標設定が出ず、目標選択肢セットも出ない（二重防御）', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();
  lex.ROBOT.pos = { x: 4, y: 0, z: -3 };
  lex.ROBOT.rotY = 0;
  AE.state.currentGoalTarget = '';
  const origLos = VW.hasLineOfSight;
  VW.hasLineOfSight = () => true; // 視線判定は本テストの対象外（見えている前提）
  try {
  // 1回目（初見） → 2回目（再point）
  const r1 = AE.executeAction({ action: 'point', dir: 'なし', n: 1, target: '[N7]', lifeObj: lex.life });
  const r2 = AE.executeAction({ action: 'point', dir: 'なし', n: 1, target: '[N7]', lifeObj: lex.life });
  [r1, r2].forEach((r, i) => {
    assert.equal(String(r.physicalResult || '').includes('次はmoveで近づいて'), false, `point ${i + 1}回目に誤誘導文言を出さない: ${r.physicalResult}`);
  });
  assert.equal(String(AE.state.currentGoalTarget || '').includes('N7'), false, '到達不能なflight対象を目標に設定しない');
  // 旧セーブ・AI自発指定を想定し、目標を強制設定しても目標選択肢セットが出ないこと
  AE.state.currentGoalTarget = '[N7]';
  const sets = AE.getContextualOptionSets();
  assert.equal(sets.some(st => String(st.subject).includes('目標の')), false, '歩行不可のflight目標では目標選択肢セットを出さない');
  AE.state.currentGoalTarget = '';
  } finally { VW.hasLineOfSight = origLos; }
});

test('②経路なし（1歩も近づけない）の目標に move / target:X を出さず、digが①へ繰り上がらない', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  const B = VW.CONST.BLOCK;
  VW.resetToDefault();
  // [N1] (5,0,4) の周囲（Chebyshev距離2のリング）を高さ7の壁で囲み、徒歩で近づけなくする
  for (let x = 3; x <= 7; x++) {
    for (let z = 2; z <= 6; z++) {
      if (Math.max(Math.abs(x - 5), Math.abs(z - 4)) !== 2) continue;
      for (let y = 0; y <= 6; y++) VW.set(x, y, z, B.LOOSE_SOIL);
    }
  }
  lex.ROBOT.pos = { x: 2, y: 0, z: 4 };
  lex.ROBOT.rotY = 0;
  AE.state.currentGoalTarget = '[N1]';
  const origLos2 = VW.hasLineOfSight;
  VW.hasLineOfSight = () => true; // 壁越しでも目標は覚えている前提（視線判定は対象外）
  try {
  const sets = AE.getContextualOptionSets();
  const goalSet = sets.find(st => String(st.subject).includes('目標の'));
  assert.ok(goalSet, '目標選択肢セットは出る');
  const opts = goalSet.options.map(String);
  assert.equal(opts.some(o => o.includes('move / target:')), false, '経路なしなら move / target:X は出さない');
  assert.equal(opts.some(o => o.includes('(move)')), true, '通常の別の場所へのmoveは残す');
  assert.equal(opts[0].includes('dig'), false, 'digが①へ繰り上がらない');
  // 近づける通常状況では従来どおり move / target:X が出る
  lex.ROBOT.pos = { x: 1, y: 0, z: 8 };
  for (let x = 3; x <= 7; x++) for (let z = 2; z <= 6; z++) {
    if (Math.max(Math.abs(x - 5), Math.abs(z - 4)) === 2) for (let y = 0; y <= 6; y++) VW.set(x, y, z, B.AIR);
  }
  const sets2 = AE.getContextualOptionSets();
  const goalSet2 = sets2.find(st => String(st.subject).includes('目標の'));
  assert.ok(goalSet2 && goalSet2.options.some(o => String(o).includes('move / target:')), '経路があれば move / target:X を出す');
  AE.state.currentGoalTarget = '';
  } finally { VW.hasLineOfSight = origLos2; }
});

test('③interactのtarget不一致・dir不一致では湧き水を飲まず、正規の湧き水interactは成功する', () => {
  resetSandboxWorld(ctx);
  const VW = ctx.VoxelWorld;
  const AE = ctx.ActionEngine;
  const lex = getLex(ctx);
  VW.resetToDefault();
  // 湧き水(6,0,0)のすぐ西(5,0,0)・+X向き（前=湧き水側）
  const setup = () => {
    lex.ROBOT.pos = { x: 5, y: 0, z: 0 };
    lex.ROBOT.rotY = Math.PI / 2;
    lex.life.thirst = 40;
  };
  // (a) target不一致（未隣接の[N1]りんごの木）
  setup();
  const ra = AE.executeAction({ action: 'interact', dir: '前', n: 1, target: '[N1] りんごの木', lifeObj: lex.life });
  assert.equal(ra.ok, false, 'target不一致は失敗');
  assert.equal(Boolean(ra.thirstGain), false, 'target不一致では水を飲まない');
  // (b) targetなし・dir不一致（湧き水と逆方向）
  setup();
  const rb = AE.executeAction({ action: 'interact', dir: '後', n: 1, target: 'なし', lifeObj: lex.life });
  assert.equal(rb.ok, false, 'dir不一致は失敗');
  assert.equal(Boolean(rb.thirstGain), false, 'dir不一致では水を飲まない');
  assert.equal(/湧き水|東|西|南|北|\d+,\d+/.test(String(rb.physicalResult) + String(ra.physicalResult)), false, '失敗文言が湧き水の存在や方角・座標を漏らさない');
  // (c) 正規：湧き水を明示
  setup();
  const rc = AE.executeAction({ action: 'interact', dir: '前', n: 1, target: '湧き水', lifeObj: lex.life });
  assert.equal(rc.ok, true, '湧き水明示のinteractは成功');
  assert.ok(rc.thirstGain > 0, '湧き水を飲んで水分が回復する');
  // (d) 正規：target/dirとも省略
  setup();
  const rd = AE.executeAction({ action: 'interact', dir: 'なし', n: 1, target: 'なし', lifeObj: lex.life });
  assert.equal(rd.ok, true, 'target/dir省略のinteractは従来どおり湧き水で成功');
  assert.ok(rd.thirstGain > 0, 'target/dir省略でも湧き水で水分回復');
  // ネタバレゼロ＆3色監査
  const audit = AE.getCommandAuditData();
  assert.equal(audit.counts.red, 0, '🔴0 維持');
  assert.equal(audit.counts.yellow, 0, '🟡0 維持');
});

// ----------------------------------------------------------------------------
// 自然環境土台 Step A（envState・材質・成長枠・描画プロファイル・空フック）
// ----------------------------------------------------------------------------
console.log('\n[Step A] 自然環境土台');

test('Step A①: getEnvState() が既存の天気・風と互換（旧キー不変・値域）', () => {
  const c = createHeadlessSandbox();
  vm.runInContext("setWeatherKey('rain'); setWindState(5, 'E');", c);
  const env = c.getEnvState();
  assert.equal(env.weather, 'rain');
  assert.equal(env.windSpeed, 1);
  assert.equal(env.windDir, 90);
  assert.ok(env.islandMoisture >= 0 && env.islandMoisture <= 100);
  assert.ok(env.vegetationDensity >= 0 && env.vegetationDensity <= 1);
  assert.equal(c.getWeatherKey(), 'rain', '既存 getWeatherKey は不変');
  assert.equal(c.getWindState().tier, 5, '既存 getWindState は不変');
  vm.runInContext("setWindState(1, null);", c);
  assert.equal(c.getEnvState().windSpeed, 0);
});

test('Step A②: v1→v2 セーブ移行で envState を既定補完し旧キーを維持', () => {
  const c = createHeadlessSandbox();
  const m = c.migrateWorldSaveData({ saveVersion: 1, day: 3, weather: 'cloudy', windTier: 2, windDir: 'N' });
  assert.equal(m.saveVersion, 2);
  assert.equal(c.WORLD_SAVE_SCHEMA_VERSION, 2);
  assert.equal(m.envState.islandMoisture, 50);
  assert.equal(m.envState.vegetationDensity, 0.5);
  assert.equal(m.weather, 'cloudy');
  assert.equal(m.windTier, 2);
  const bad = c.migrateWorldSaveData({ saveVersion: 2, envState: { islandMoisture: 999, vegetationDensity: 'x' } });
  assert.equal(bad.envState.islandMoisture, 100);
  assert.equal(bad.envState.vegetationDensity, 0.5);
});

test('Step A③: MATERIAL_TABLE / NATURE_MATERIAL が自然物10種すべてを参照できる', () => {
  const VW = ctx.VoxelWorld;
  ['soil', 'wood', 'rock', 'water', 'foliage'].forEach(k => {
    const m = VW.MATERIAL_TABLE[k];
    assert.ok(m && typeof m.swayWeight === 'number' && typeof m.footstepSe === 'string', k);
  });
  const types = Object.keys(VW.NATURE_CATALOG);
  assert.equal(types.length, 10);
  types.forEach(t => assert.ok(VW.MATERIAL_TABLE[VW.NATURE_MATERIAL[t]], `${t} に材質がある`));
  assert.equal(VW.getMaterialOfNature('apple_tree').key, 'wood');
  assert.throws(() => { 'use strict'; VW.MATERIAL_TABLE.wood.swayWeight = 9; }, TypeError);
});

test('Step A④: 自然物の状態枠＋growthAge＋換算定数（growthStage と独立）', () => {
  const VW = ctx.VoxelWorld;
  assert.equal(VW.PLANT_YEARS_PER_GAME_DAY, 50 / 30);
  VW.initWorld();
  VW.natureObjects.forEach(o => {
    assert.equal(o.moisture, 0);
    assert.equal(o.mossStage, 0);
    assert.equal(o.growthAge, null);
    assert.equal(o.occupiedBy, null);
  });
  const cedar = VW.natureObjects.find(o => o.typeId === 'cedar_tree');
  assert.equal(cedar.growthStage, 3, '既存 growthStage は不変');
  // 旧セーブ（新枠なし）読み込みで既定補完、新枠ありは保持
  const snap = VW.exportState();
  snap.natureObjects.forEach(o => { delete o.moisture; delete o.mossStage; delete o.growthAge; delete o.occupiedBy; });
  snap.natureObjects[0].growthAge = 12.5;
  snap.natureObjects[1].moisture = 40;
  VW.importState(snap);
  assert.equal(VW.natureObjects[0].growthAge, 12.5);
  assert.equal(VW.natureObjects[1].moisture, 40);
  assert.equal(VW.natureObjects[2].growthAge, null);
  assert.equal(VW.natureObjects[2].mossStage, 0);
  const st = VW.natureObjects.find(o => o.typeId === 'cedar_tree');
  assert.equal(st.growthStage, 3);
  // 樹種マスター
  assert.equal(VW.PLANT_MASTER.cedar_tree.seedYears, 20);
  assert.equal(VW.PLANT_MASTER.cedar_tree.lumberYears, 50);
  assert.equal(VW.PLANT_MASTER.cedar_tree.stumpRegrow, false);
  assert.equal(VW.PLANT_MASTER.apple_tree.stumpRegrow, true);
});

test('Step A⑤: RENDER_PROFILES が存在し、世界ロジック側に依存しない', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'world.js'), 'utf8');
  assert.ok(/RENDER_PROFILES\s*=\s*window\.RENDER_PROFILES\s*=\s*Object\.freeze/.test(src));
  assert.ok(/mobile_eco:[^\n]*maxDpr: 1\.5[^\n]*shadows: false[^\n]*maxFps: 30/.test(src), 'mobile_eco 既定値');
  assert.ok(/pc_rich:/.test(src));
  assert.ok(/document\.hidden/.test(src), 'hidden時停止');
  for (const f of ['brain.js', 'voxel_world.js', 'action_engine.js']) {
    const code = fs.readFileSync(path.join(REPO_ROOT, f), 'utf8');
    assert.equal(/RENDER_PROFILES|renderProfile|setRenderProfile/.test(code), false, `${f} は描画プロファイルを参照しない`);
  }
  const saved = vm.runInContext('JSON.stringify(window.VoxelWorld.exportState())', ctx);
  assert.equal(/renderProfile|mobile_eco/.test(saved), false, 'セーブに描画プロファイルを含めない');
});

test('Step A⑥: emitWorldEvent / IslandAudio.updateAmbience は空フックとして安全', () => {
  const c = createHeadlessSandbox();
  assert.equal(c.emitWorldEvent('any_event', { a: 1 }), 0, '購読者なしでも例外なし');
  assert.equal(c.emitWorldEvent('', null), 0);
  const seen = [];
  c.onWorldEvent((t, p) => seen.push(t));
  c.onWorldEvent(() => { throw new Error('boom'); });
  vm.runInContext("setWeatherKey('rain'); setWindState(4, 'S');", c);
  assert.ok(seen.includes('weather_changed') && seen.includes('wind_changed'));
  if (c.IslandAudio) {
    assert.equal(typeof c.IslandAudio.updateAmbience, 'function');
    assert.equal(c.IslandAudio.updateAmbience(c.getEnvState()), false);
    assert.equal(c.IslandAudio.updateAmbience(null), false);
  }
});

test('Step A⑦: envState は保存され、AI入力（ネタバレゼロ）には載らない', () => {
  const c = createHeadlessSandbox();
  vm.runInContext("setEnvSlots({ islandMoisture: 70, vegetationDensity: 0.8 }); saveWorldState();", c);
  const raw = JSON.parse(c.localStorage.getItem(vm.runInContext('WORLD_SAVE_KEY', c)));
  assert.equal(raw.saveVersion, 2);
  assert.equal(raw.envState.islandMoisture, 70);
  assert.equal(raw.envState.vegetationDensity, 0.8);
  const ai = fs.readFileSync(path.join(REPO_ROOT, 'ai_input.js'), 'utf8');
  assert.equal(/getEnvState|envState|islandMoisture/.test(ai), false);
  const audit = c.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0);
  assert.equal(audit.counts.yellow, 0);
});

// ----------------------------------------------------------------------------
// PR #89: 観察アップ演出（eat/drink/play 成功時の3秒全身アップ＋手持ちアイテム簡易表示）
// ----------------------------------------------------------------------------
console.log('\n[PR89] 観察アップカメラ＋手持ちアイテム簡易表示');

function loadObservePureFns() {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'world.js'), 'utf8');
  const a = src.indexOf('const OBSERVE_CLOSEUP_ACTIONS');
  const b = src.indexOf('const observeCloseup = {');
  assert.ok(a > 0 && b > a, 'world.js から観察アップの純粋関数ブロックを抽出できること');
  const c = vm.createContext({});
  vm.runInContext(src.slice(a, b) + '\nthis.api = { resolveHeldItemVisual, shouldStartObserveCloseup, computeObserveCloseupBlend, OBSERVE_CLOSEUP_MS, HELD_ITEM_VISUALS };', c);
  return c.api;
}

test('PR89①アイテム色/形状の自動推定：固定表→tags推定→既定round（新しい食べ物・飲み物も専用モデル無しで持てる）', () => {
  const api = loadObservePureFns();
  assert.equal(api.resolveHeldItemVisual('apple').shape, 'round');
  assert.equal(api.resolveHeldItemVisual('water_bottle').shape, 'cup');
  assert.equal(api.resolveHeldItemVisual('fishing_rod').shape, 'stick');
  assert.equal(api.resolveHeldItemVisual('new_tea', ['飲める']).shape, 'cup');
  assert.equal(api.resolveHeldItemVisual('new_tool', ['道具']).shape, 'stick');
  const food = api.resolveHeldItemVisual('new_cake', ['食べられる']);
  assert.equal(food.shape, 'round');
  assert.ok(Number.isFinite(food.color));
  assert.equal(api.resolveHeldItemVisual('???').shape, 'round', '未登録・タグ無しは既定round');
  assert.equal(api.resolveHeldItemVisual('', null, 'drink').shape, 'cup', '湧き水（品名なしdrink）はcup');
  for (const v of Object.values(api.HELD_ITEM_VISUALS)) {
    assert.ok(['round', 'cup', 'stick'].includes(v.shape));
  }
});

test('PR89②発動条件：eat/drink/play の成功のみ（初回joyでもaction基準）・失敗/他行動/OFF/追従以外/タイトル中は不発', () => {
  const api = loadObservePureFns();
  const base = { enabled: true, ok: true, camFollow: true, titleOpen: false };
  for (const action of ['eat', 'drink', 'play']) {
    assert.equal(api.shouldStartObserveCloseup({ ...base, action, motionHint: 'joy' }), true, `${action} は motionHint に依らず発動`);
    assert.equal(api.shouldStartObserveCloseup({ ...base, action, ok: false }), false, `${action} 失敗は不発`);
    assert.equal(api.shouldStartObserveCloseup({ ...base, action, enabled: false }), false, `${action} OFF は不発`);
    assert.equal(api.shouldStartObserveCloseup({ ...base, action, camFollow: false }), false, `${action} 追従カメラ以外は不発`);
    assert.equal(api.shouldStartObserveCloseup({ ...base, action, titleOpen: true }), false);
  }
  for (const action of ['move', 'dig', 'pickup', 'rest', 'sleep', '', undefined]) {
    assert.equal(api.shouldStartObserveCloseup({ ...base, action }), false, `${String(action)} は不発`);
  }
  assert.equal(api.OBSERVE_CLOSEUP_MS, 3000);
});

test('PR89③寄せ率ブレンド：0→1→0 でなめらかに戻る（終了時は上書き0）', () => {
  const api = loadObservePureFns();
  assert.equal(api.computeObserveCloseupBlend(0, 3000), 0);
  assert.equal(api.computeObserveCloseupBlend(1500, 3000), 1);
  assert.equal(api.computeObserveCloseupBlend(3000, 3000), 0);
  const mid = api.computeObserveCloseupBlend(175, 3000);
  assert.ok(mid > 0 && mid < 1);
});

test('PR89④ON/OFF設定：既定ON・safeStorage キー ai_observe_cam_v1 に保存・OFF中は演出終了も呼ぶ', () => {
  const c = createHeadlessSandbox();
  assert.equal(typeof c.isObserveCloseupEnabled, 'function');
  assert.equal(c.isObserveCloseupEnabled(), true, '既定ON');
  let ended = 0;
  c.endObserveCloseup = () => { ended += 1; };
  c.setObserveCloseupEnabled(false);
  assert.equal(c.localStorage.getItem('ai_observe_cam_v1'), '0');
  assert.equal(c.isObserveCloseupEnabled(), false);
  assert.equal(ended, 1, 'OFFにした瞬間に演出中なら終了');
  c.setObserveCloseupEnabled(true);
  assert.equal(c.localStorage.getItem('ai_observe_cam_v1'), '1');
  assert.equal(c.isObserveCloseupEnabled(), true);
});

test('PR89⑤演出中はボタンロック・スキップ/終了で即アンロック（isObserveCloseupActive 参照）', () => {
  const c = createHeadlessSandbox();
  const core = c.AI_SYS && c.AI_SYS.core;
  assert.ok(core && typeof core.isActionLocked === 'function');
  assert.equal(core.isActionLocked(), false);
  let active = true;
  c.isObserveCloseupActive = () => active;
  assert.equal(core.isActionLocked(), true, '演出中はロック');
  active = false;
  c.refreshActionLockAfterObserve();
  assert.equal(core.isActionLocked(), false, 'スキップ/終了で即アンロック');
  assert.equal(typeof c.refreshActionLockAfterObserve, 'function');
});

test('PR89⑥配線：action基準で渡す・followCam内のみ上書き・30fps上限解除・タップスキップ・新規WebGLRenderer無し・ai_input無変更', () => {
  const w = fs.readFileSync(path.join(REPO_ROOT, 'world.js'), 'utf8');
  const core = fs.readFileSync(path.join(REPO_ROOT, 'ai_core.js'), 'utf8');
  assert.equal((w.match(/new THREE\.WebGLRenderer/g) || []).length, 1, 'WebGLRenderer は1つのまま');
  assert.ok(/action: dec\.action,\s*\n\s*ok: Boolean\(actionRes && actionRes\.ok\)/.test(core), 'motionHintではなく action と成功フラグを渡す');
  const skipFn = w.match(/function shouldSkipFrameForProfile\(\) \{[\s\S]*?\n\}/)[0];
  assert.ok(/observeCloseup\.active\) return false/.test(skipFn), '演出中は30fps上限を解除');
  assert.ok(/manualCameraMode === null && !insideId/.test(w), '追従カメラ（かつ建物外）のみ発動');
  const camBranch = w.slice(w.indexOf('const followDist = Math.max(4.5'), w.indexOf('followCam.lookAt(lkx, lky, lkz)'));
  assert.ok(w.indexOf('followCam.lookAt(lkx, lky, lkz)') > 0);
  assert.ok(camBranch.includes('observeCloseup.active'), 'followCam の位置計算にだけ上書きを入れる');
  assert.ok(/document\.addEventListener\('pointerdown'[\s\S]*?endObserveCloseup\(true\)/.test(w), '画面タップで即スキップ');
  assert.ok(/boxArmRPivot\.add\(mesh\)/.test(w) && /SB\.wristR\.add\(mesh\)/.test(w), '箱型は boxArmRPivot・ボクセル型は SB.wristR に取り付け');
  assert.ok(/disposeObserveHeldItem\(\);/.test(w), '終了時に手持ちアイテムを破棄');
  const ai = fs.readFileSync(path.join(REPO_ROOT, 'ai_input.js'), 'utf8');
  assert.equal(/ObserveCloseup|observe_cam/.test(ai), false, 'ai_input.js に観察アップ関連語が無い（ネタバレゼロ）');
  const c = createHeadlessSandbox();
  const audit = c.ActionEngine.getCommandAuditData();
  assert.equal(audit.counts.red, 0);
  assert.equal(audit.counts.yellow, 0);
});

// ----------------------------------------------------------------------------
// サマリー出力
// ----------------------------------------------------------------------------
console.log(`\n=== Summary: ${passCount} passed, ${failCount} failed ===`);
if (failCount > 0) {
  for (const f of failures) {
    console.error(`\n--- FAIL DETAIL: ${f.name} ---\n${f.msg}`);
  }
  process.exit(1);
}
process.exit(0);
