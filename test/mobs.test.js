import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCK, ITEM, LEAVES_BLOCKS, LOG_BLOCKS, isGrassLikeBlock } from '../js/block-ids.js';
import { createGalaxy } from '../js/galaxy.js';
import {
  EGG_CHECK_INTERVAL,
  EGG_LAY_CHANCE,
  MOB_TYPES,
  PASSIVE_TYPES,
  findSkySurfaceY,
  findSpawnGroundY,
  initialEggTimer,
  initialPassiveCount,
  normalizeSpawnSettings,
  passiveCap,
  pickSpawnPosition,
  stepEggLay,
} from '../js/mob-rules.js';
import { createPlanet, PlanetTerrain } from '../js/planets.js';
import { surfaceBlock } from '../js/surface-topology.js';
import { CHUNK, HEIGHT } from '../js/terrain-common.js';

const SOLID_BLOCKS = new Set([
  BLOCK.GRASS, BLOCK.DIRT, BLOCK.STONE, BLOCK.COBBLE, BLOCK.SAND,
  BLOCK.LOG, BLOCK.LEAVES, BLOCK.PLANKS, BLOCK.GLASS, BLOCK.BEDROCK,
  BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE, BLOCK.DIAMOND_ORE,
  BLOCK.WOOL, BLOCK.SNOW, BLOCK.CACTUS, BLOCK.ICE, BLOCK.DEEPSLATE,
  BLOCK.MAGMA_BLOCK, BLOCK.DEEPSLATE_COAL_ORE, BLOCK.DEEPSLATE_IRON_ORE,
  BLOCK.DEEPSLATE_GOLD_ORE, BLOCK.DEEPSLATE_DIAMOND_ORE, BLOCK.SNOW_LAYER,
  BLOCK.GRAVEL, BLOCK.MANGROVE_ROOTS, BLOCK.MUD, BLOCK.RED_SAND,
  BLOCK.SAVANNA_GRASS, BLOCK.PODZOL, BLOCK.PERMAFROST, BLOCK.TUNDRA_MOSS,
  ...LOG_BLOCKS, ...LEAVES_BLOCKS,
]);
const isSolid = (id) => SOLID_BLOCKS.has(id);

function makeTerrainReader(terrain) {
  const chunks = new Map();
  const surfaceChunks = terrain.surfaceSize === null ? null : terrain.surfaceSize / CHUNK;
  return (x, y, z) => {
    if (y < 0 || y >= HEIGHT) return BLOCK.AIR;
    const p = surfaceBlock(x, z, terrain.surfaceSize);
    const cx = Math.floor(p.x / CHUNK);
    const cz = Math.floor(p.z / CHUNK);
    const addr = surfaceBlock(cx, cz, surfaceChunks);
    const key = `${addr.x},${addr.z}`;
    let data = chunks.get(key);
    if (!data) {
      data = new Uint8Array(CHUNK * CHUNK * HEIGHT);
      terrain.generateChunk(addr.x, addr.z, data);
      chunks.set(key, data);
    }
    const lx = ((p.x % CHUNK) + CHUNK) % CHUNK;
    const lz = ((p.z % CHUNK) + CHUNK) % CHUNK;
    return data[(y * CHUNK + lz) * CHUNK + lx];
  };
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('被动生物列表包含猪羊牛与鸡鸭鹅，且掉落对应禽肉和羽毛', () => {
  for (const name of ['pig', 'sheep', 'cow', 'chicken', 'duck', 'goose']) {
    assert.ok(PASSIVE_TYPES.includes(name), `PASSIVE_TYPES 缺少 ${name}`);
    assert.equal(MOB_TYPES[name].hostile, false);
  }

  const dropIds = (name) => MOB_TYPES[name].drops.map(([id]) => id);
  assert.deepEqual(dropIds('chicken'), [ITEM.CHICKEN, ITEM.FEATHER]);
  assert.deepEqual(dropIds('duck'), [ITEM.DUCK, ITEM.FEATHER]);
  assert.deepEqual(dropIds('goose'), [ITEM.GOOSE, ITEM.FEATHER]);

  assert.equal(MOB_TYPES.chicken.bird, true);
  assert.equal(MOB_TYPES.duck.bird, true);
  assert.equal(MOB_TYPES.goose.bird, true);
  assert.equal(MOB_TYPES.chicken.eggItem, ITEM.EGG);
  assert.equal(MOB_TYPES.duck.eggItem, ITEM.DUCK_EGG);
  assert.equal(MOB_TYPES.goose.eggItem, ITEM.GOOSE_EGG);
});

test('生命星球高海拔山坡（y >= 64）与树冠下方均可正确定位草地生成点', () => {
  const col = new Uint8Array(HEIGHT);
  // 地面草方块在 y = 70（高于旧版 63 上限），树冠树叶在 y = 74..75
  for (let y = 0; y <= 69; y++) col[y] = BLOCK.STONE;
  col[70] = BLOCK.GRASS;
  col[71] = BLOCK.TALL_GRASS;
  col[74] = BLOCK.LEAVES;
  col[75] = BLOCK.LEAVES;

  const getBlock = (_x, y, _z) => (y >= 0 && y < HEIGHT ? col[y] : BLOCK.AIR);
  // 阳光遮挡高度停在树冠顶（僵尸在树下不自燃）
  assert.equal(findSkySurfaceY(getBlock, isSolid, 0, 0), 76);
  // 生物站立高度穿透树叶落到 y = 70 草方块顶面（71）
  assert.equal(findSpawnGroundY(getBlock, isSolid, 0, 0), 71);

  // 若正处于树干位置（y = 71..74 为原木），不应生成在树干内部
  col[71] = BLOCK.LOG;
  col[72] = BLOCK.LOG;
  assert.equal(findSpawnGroundY(getBlock, isSolid, 0, 0), null);

  // 雪线过渡带铺有 1/8 顶层雪时，仍能定位到下方草方块生成点
  col[71] = BLOCK.SNOW_LAYER;
  col[72] = BLOCK.AIR;
  assert.equal(findSpawnGroundY(getBlock, isSolid, 0, 0), 71);
});

test('真实旺盛生命星球上牛羊与鸡鸭鹅能稳定找到草地生成点', () => {
  const galaxy = createGalaxy(12345);
  const homeSystem = galaxy.systems[0];
  const lifeBody = homeSystem.planets.find((p) => p.config.type === 'life');
  assert.ok(lifeBody, '起始星系应包含生命星球');

  const lushPlanet = createPlanet('life', 'lush');
  const terrain = new PlanetTerrain(lifeBody.seed, lushPlanet, lifeBody.sizeBlocks);
  const getBlock = makeTerrainReader(terrain);
  const rng = mulberry32(20261212);

  const playerPos = { x: 8.5, z: 8.5 };
  let spawned = 0;
  let aboveOldLimit = 0;
  for (let i = 0; i < 40; i++) {
    const pos = pickSpawnPosition({
      playerPos,
      rMin: 12,
      rMax: 48,
      getBlock,
      isSolid,
      requireGrass: true,
      rand: rng,
    });
    if (!pos) continue;
    spawned++;
    if (pos.y > 64) aboveOldLimit++;
    const footBlock = getBlock(Math.floor(pos.x), pos.y, Math.floor(pos.z));
    assert.ok(isGrassLikeBlock(getBlock(Math.floor(pos.x), pos.y - 1, Math.floor(pos.z))));
    assert.equal(footBlock !== BLOCK.SNOW_LAYER && isSolid(footBlock), false);
    assert.equal(isSolid(getBlock(Math.floor(pos.x), pos.y + 1, Math.floor(pos.z))), false);
  }

  assert.ok(spawned >= 32, `生命星球草地寻点成功率过低: ${spawned}/40`);
  assert.ok(aboveOldLimit > 0, '采样应覆盖 y > 64 的高地草坡');
  assert.ok(initialPassiveCount(lushPlanet.faunaDensity) >= 12);
  assert.ok(passiveCap(lushPlanet.faunaDensity) >= 15);
});

test('鸡、鸭、鹅具有很低的概率下蛋，逃跑或非禽类不下蛋', () => {
  assert.ok(EGG_LAY_CHANCE > 0 && EGG_LAY_CHANCE <= 0.05);

  const cow = { type: MOB_TYPES.cow, dead: false, fleeTimer: 0, eggTimer: 1 };
  assert.equal(stepEggLay(cow, 2, () => 0), 0);

  const fleeingHen = { type: MOB_TYPES.chicken, dead: false, fleeTimer: 1.5, eggTimer: 0.1 };
  assert.equal(stepEggLay(fleeingHen, 1, () => 0), 0);

  for (const [name, expectedEgg] of [
    ['chicken', ITEM.EGG],
    ['duck', ITEM.DUCK_EGG],
    ['goose', ITEM.GOOSE_EGG],
  ]) {
    const bird = {
      type: MOB_TYPES[name],
      dead: false,
      fleeTimer: 0,
      eggTimer: initialEggTimer(() => 0.5),
    };
    // 概率未命中时不下蛋并重置计时器
    assert.equal(stepEggLay(bird, EGG_CHECK_INTERVAL + 1, () => 0.99), 0);
    assert.equal(bird.eggTimer, EGG_CHECK_INTERVAL);
    // 命中低概率阈值时产下对应禽蛋
    assert.equal(stepEggLay(bird, EGG_CHECK_INTERVAL, () => EGG_LAY_CHANCE * 0.5), expectedEgg);
  }

  // 统计校验：长时运行下产蛋率保持低概率区间
  const rng = mulberry32(98765);
  const goose = { type: MOB_TYPES.goose, dead: false, fleeTimer: 0, eggTimer: EGG_CHECK_INTERVAL };
  let laid = 0;
  const checks = 4000;
  for (let i = 0; i < checks; i++) {
    if (stepEggLay(goose, EGG_CHECK_INTERVAL, rng) === ITEM.GOOSE_EGG) laid++;
  }
  const rate = laid / checks;
  assert.ok(rate > 0.005 && rate < 0.03, `实测产蛋率超出预期低概率区间: ${rate}`);
});

test('旧版怪物生成设置拆分为独立的中立生物与敌对生物生成开关', () => {
  // 旧档若关闭了“怪物生成”（mobSpawn: false），敌对生物保持关闭，而中立生物默认开启
  assert.deepEqual(normalizeSpawnSettings({ mobSpawn: false }), {
    passiveSpawn: true,
    hostileSpawn: false,
  });
  assert.deepEqual(normalizeSpawnSettings({}), {
    passiveSpawn: true,
    hostileSpawn: true,
  });
  assert.deepEqual(normalizeSpawnSettings({ passiveSpawn: false, hostileSpawn: true }), {
    passiveSpawn: false,
    hostileSpawn: true,
  });
});
