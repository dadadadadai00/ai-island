#!/usr/bin/env node
// ============================================================================
// 箱庭AI（AIs-Island）Phase 1 土台ベース 常設回帰テスト
// 実行: node scripts/verify_foundation.mjs
// ・外部パッケージ不要（Node.js 標準モジュールのみ）
// ・全件 PASS で終了コード 0、1件でも FAIL で終了コード 1
//
// TODO (Phase 1.5 優先度3・PR #68 で追加予定):
//   - ターン確定/同期の共通出口と AI 未使用ターン実行入口の検証
//   - ai_api.js 通信 abort 外出し検証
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
    Set, Map, Promise, Float32Array, Int32Array, Uint8Array,
    parseInt, parseFloat, isNaN, isFinite,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    navigator: { userAgent: 'node-verify', clipboard: null },
    performance: { now: () => Date.now() },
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

test('saveWorldState(): saveVersion: 1 付与＆WORLD_SAVE_KEY 一本化＆旧別キー自動掃除', () => {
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
  assert.equal(parsed.saveVersion, 1, 'saveVersion: 1 が付与されていること');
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
  assert.ok(migrated && migrated.saveVersion === 1, 'saveVersion 欠損データが v1 へ移行されること');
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
  assert.equal(merged.saveVersion, 1);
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
