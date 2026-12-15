import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK, ITEM } from '../js/block-ids.js';
import {
  LAVA_MAX_LEVEL,
  LAVA_TICK_MS,
  WATER_FALLING,
  WaterSim,
  lavaCornerHeights,
  lavaCurrent,
  lavaHeightAt,
} from '../js/water.js';

function createMockFluidWorld({ floorY = 9 } = {}) {
  const blocks = new Map();
  const metas = new Map();
  const key = (x, y, z) => `${x},${y},${z}`;
  const world = {
    onSetBlock: null,
    contains(x, z) {
      return x >= -64 && x < 64 && z >= -64 && z < 64;
    },
    blockKey(x, y, z) {
      return key(x, y, z);
    },
    blockPoint(x, z) {
      return { x, z };
    },
    getBlock(x, y, z) {
      if (y < 0) return BLOCK.BEDROCK;
      const k = key(x, y, z);
      if (blocks.has(k)) return blocks.get(k);
      return y <= floorY ? BLOCK.STONE : BLOCK.AIR;
    },
    getMeta(x, y, z) {
      return metas.get(key(x, y, z)) || 0;
    },
    setMeta(x, y, z, m) {
      const k = key(x, y, z);
      if (m) metas.set(k, m & 15);
      else metas.delete(k);
    },
    setBlock(x, y, z, id, _persist = false, meta = 0) {
      const old = this.getBlock(x, y, z);
      const oldMeta = this.getMeta(x, y, z);
      if (old === id && oldMeta === (meta & 15)) return;
      blocks.set(key(x, y, z), id);
      this.setMeta(x, y, z, meta);
      if (this.onSetBlock) this.onSetBlock(x, y, z, id, old);
    },
  };
  return world;
}

function advanceSim(sim, steps, stepMs = 500, startMs = 0) {
  let now = startMs;
  for (let i = 0; i < steps; i++) {
    now += stepMs;
    sim.process(now);
  }
  return now;
}

test('新增黑曜石与岩浆铁桶 ID 唯一且不与既有方块物品冲突', () => {
  assert.equal(BLOCK.OBSIDIAN, 56);
  assert.equal(ITEM.IRON_BUCKET_LAVA, 162);
  // 沙砾与燧石追加在末尾，旧存档中的 ID 不会改变
  assert.equal(BLOCK.GRAVEL, 57);
  assert.equal(ITEM.FLINT, 163);
  const blockIds = Object.values(BLOCK);
  const itemIds = Object.values(ITEM);
  assert.equal(new Set(blockIds).size, blockIds.length);
  assert.equal(new Set(itemIds).size, itemIds.length);
});

test('主世界岩浆粘稠慢速扩散：最多横向流 3 格，舀走源头后流浆全部退去', () => {
  const world = createMockFluidWorld({ floorY: 9 });
  let clock = 0;
  const sim = new WaterSim(world, { nowFn: () => clock });
  world.onSetBlock = (x, y, z, id, old) => sim.onBlockChange(x, y, z, id, old);

  world.setBlock(0, 10, 0, BLOCK.LAVA, false, 0);

  // 300ms 时水早已扩散，但粘稠岩浆（1500ms/格）尚未向邻格漫出
  clock = 150;
  sim.process(clock);
  clock = 400;
  sim.process(clock);
  assert.equal(world.getBlock(1, 10, 0), BLOCK.AIR);

  // 推进足够时间后，横向最多扩散 3 格（等级 1、2、3），第 4 格保持空气
  clock = advanceSim(sim, 20, LAVA_TICK_MS, clock);
  assert.equal(LAVA_MAX_LEVEL, 3);
  assert.equal(world.getBlock(0, 10, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(0, 10, 0), 0);
  for (let d = 1; d <= 3; d++) {
    assert.equal(world.getBlock(d, 10, 0), BLOCK.LAVA);
    assert.equal(world.getMeta(d, 10, 0), d);
  }
  assert.equal(world.getBlock(4, 10, 0), BLOCK.AIR);

  // 顶面高度逐级递减，流浆具有明确推力方向
  assert.ok(lavaHeightAt(world, 0, 10, 0) > lavaHeightAt(world, 1, 10, 0));
  assert.ok(lavaHeightAt(world, 1, 10, 0) > lavaHeightAt(world, 3, 10, 0));
  const corners = lavaCornerHeights(world, 1, 10, 0);
  assert.equal(corners.length, 4);
  const cur = lavaCurrent(world, 1, 10, 0);
  assert.ok(cur && cur.x > 0.3 && Math.abs(cur.z) < 1e-6);

  // 铁桶舀走源头后，周围流浆逐步干涸退回空气
  world.setBlock(0, 10, 0, BLOCK.AIR);
  clock = advanceSim(sim, 20, LAVA_TICK_MS, clock);
  for (let d = 0; d <= 3; d++) {
    assert.equal(world.getBlock(d, 10, 0), BLOCK.AIR);
  }
});

test('岩浆在 2 格内寻路流向低处坑洞并形成垂直落浆，烧毁植物不掉落物品', () => {
  const world = createMockFluidWorld({ floorY: 9 });
  let clock = 0;
  const washed = [];
  const sim = new WaterSim(world, {
    nowFn: () => clock,
    onWash: (x, y, z, id) => washed.push([x, y, z, id]),
  });
  world.onSetBlock = (x, y, z, id, old) => sim.onBlockChange(x, y, z, id, old);

  // 距离源头 2 格（+x 方向 x=2）挖出深坑，并在路径上放置高草
  world.setBlock(1, 10, 0, BLOCK.TALL_GRASS);
  world.setBlock(2, 9, 0, BLOCK.AIR);
  world.setBlock(0, 10, 0, BLOCK.LAVA, false, 0);

  clock = advanceSim(sim, 12, LAVA_TICK_MS, clock);

  // 岩浆只朝 2 格内的坑洞方向集中流动，不向平地反方向分流
  assert.equal(world.getBlock(1, 10, 0), BLOCK.LAVA);
  assert.equal(world.getBlock(-1, 10, 0), BLOCK.AIR);
  assert.equal(world.getBlock(0, 10, 1), BLOCK.AIR);
  // 流入坑洞形成下落岩浆（meta = 8）
  assert.equal(world.getBlock(2, 9, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(2, 9, 0), WATER_FALLING);
  // 岩浆烧毁植物，不触发水流冲刷掉落
  assert.deepEqual(washed, []);
});

test('岩浆不能像水一样合成无限岩浆源', () => {
  const world = createMockFluidWorld({ floorY: 9 });
  let clock = 0;
  const sim = new WaterSim(world, { nowFn: () => clock });
  world.onSetBlock = (x, y, z, id, old) => sim.onBlockChange(x, y, z, id, old);

  // 1x3 石槽两端各放一格岩浆源，中间留空
  for (let x = -2; x <= 2; x++) {
    world.setBlock(x, 10, -1, BLOCK.STONE);
    world.setBlock(x, 10, 1, BLOCK.STONE);
  }
  world.setBlock(-2, 10, 0, BLOCK.STONE);
  world.setBlock(2, 10, 0, BLOCK.STONE);
  world.setBlock(-1, 10, 0, BLOCK.LAVA, false, 0);
  world.setBlock(1, 10, 0, BLOCK.LAVA, false, 0);

  clock = advanceSim(sim, 10, LAVA_TICK_MS, clock);
  // 中间格只能汇成等级 1 流浆，绝不会变成 meta = 0 的新岩浆源
  assert.equal(world.getBlock(0, 10, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(0, 10, 0), 1);
});

test('还原原版水与岩浆反应：黑曜石、圆石与石头', () => {
  const world = createMockFluidWorld({ floorY: 9 });
  let clock = 0;
  const sim = new WaterSim(world, { nowFn: () => clock });
  world.onSetBlock = (x, y, z, id, old) => sim.onBlockChange(x, y, z, id, old);

  // 1) 水接触岩浆源头（meta = 0）→ 黑曜石
  world.setBlock(0, 10, 0, BLOCK.LAVA, false, 0);
  world.setBlock(0, 11, 0, BLOCK.WATER, false, 0);
  assert.equal(world.getBlock(0, 10, 0), BLOCK.OBSIDIAN);

  // 2) 水接触流动岩浆（meta > 0）→ 圆石
  world.setBlock(10, 10, 0, BLOCK.LAVA, false, 0);
  clock = advanceSim(sim, 8, LAVA_TICK_MS, clock);
  assert.equal(world.getBlock(12, 10, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(12, 10, 0), 2);
  world.setBlock(12, 10, 1, BLOCK.WATER, false, 0);
  assert.equal(world.getBlock(12, 10, 0), BLOCK.COBBLE);
  // 源头未被水触及时仍保持为岩浆源
  assert.equal(world.getBlock(10, 10, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(10, 10, 0), 0);

  // 3) 岩浆自上而下垂直流入水体 → 石头（造石机原理）
  world.setBlock(25, 9, 0, BLOCK.WATER, false, 0);
  world.setBlock(25, 10, 0, BLOCK.LAVA, false, 0);
  clock = advanceSim(sim, 6, LAVA_TICK_MS, clock);
  assert.equal(world.getBlock(25, 9, 0), BLOCK.STONE);
});

test('多层岩浆池顶层舀走一桶或多桶后，周围岩浆会横向流回顶层缺口（但不再生为源头）', () => {
  const world = createMockFluidWorld({ floorY: 6 });
  let clock = 0;
  const sim = new WaterSim(world, { nowFn: () => clock });
  // 构造 5x5、深 3 层（y = 7, 8, 9）的地下岩浆池，四周用石头围住（模拟自然生成完成后的岩浆池）
  for (let y = 7; y <= 9; y++) {
    for (let z = -3; z <= 3; z++) {
      for (let x = -3; x <= 3; x++) {
        const isWall = Math.abs(x) === 3 || Math.abs(z) === 3;
        world.setBlock(x, y, z, isWall ? BLOCK.STONE : BLOCK.LAVA, false, 0);
      }
    }
  }
  world.onSetBlock = (x, y, z, id, old) => sim.onBlockChange(x, y, z, id, old);

  // 1) 顶层中心 (0, 9, 0) 用铁桶舀走一桶（正下方 (0, 8, 0) 与 (0, 7, 0) 仍是岩浆）
  world.setBlock(0, 9, 0, BLOCK.AIR);
  clock += LAVA_TICK_MS;
  sim.process(clock);

  // 仅需 1 个岩浆刻（1500ms），四周顶层岩浆即流入 (0, 9, 0) 形成 1 级流浆，且下方两层源头完好
  assert.equal(world.getBlock(0, 9, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(0, 9, 0), 1);
  assert.equal(world.getBlock(0, 8, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(0, 8, 0), 0);
  assert.equal(world.getBlock(0, 7, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(0, 7, 0), 0);

  // 2) 连续舀走顶层 3x3 区域（[-1..1] x [-1..1]），流浆可跨多层池面继续向中心递进填满
  for (let z = -1; z <= 1; z++) {
    for (let x = -1; x <= 1; x++) {
      world.setBlock(x, 9, z, BLOCK.AIR);
    }
  }
  clock = advanceSim(sim, 4, LAVA_TICK_MS, clock);
  assert.equal(world.getBlock(1, 9, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(1, 9, 0), 1);
  assert.equal(world.getBlock(0, 9, 0), BLOCK.LAVA);
  assert.equal(world.getMeta(0, 9, 0), 2);
});
