import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK } from '../js/block-ids.js';
import { CHUNK } from '../js/terrain-common.js';
import { SurfaceDetails } from '../js/surface-details.js';

function worldWithDetails(signs, meta, blocks) {
  return {
    signs,
    meta,
    chunks: new Map(),
    renderDist: 1,
    contains(x, z) { return x >= -1024 && x < 1024 && z >= -1024 && z < 1024; },
    key(cx, cz) { return `${cx}|${cz}`; },
    peekBlock(x, y, z) {
      assert.ok(this.chunks.get(this.key(Math.floor(x / CHUNK), Math.floor(z / CHUNK)))?.meshed);
      return blocks.get(`${x},${y},${z}`) ?? BLOCK.AIR;
    },
    getBlock() { assert.fail('恢复附件不得生成区块'); },
  };
}

function detailsAt(world, calls) {
  return new SurfaceDetails(world, {
    sign(...p) { calls.push([BLOCK.SIGN, ...p]); },
    water(...p) { calls.push([BLOCK.WATER, ...p]); },
  });
}

test('旧世界附件只随附近现成网格恢复，未到访的记录继续等待', () => {
  const signs = new Map([['1,11,2', '附近'], ['64,11,0', '远处']]);
  const meta = new Map([['16,12,1', 4]]);
  const world = worldWithDetails(signs, meta,
    new Map([['1,11,2', BLOCK.SIGN], ['64,11,0', BLOCK.SIGN], ['16,12,1', BLOCK.WATER]]));
  world.chunks.set('0|0', { meshed: true });
  world.chunks.set('1|0', { meshed: false });
  world.chunks.set('4|0', { meshed: true });
  const calls = [];
  const details = detailsAt(world, calls);
  details.step(4, 4, 1000);
  assert.deepEqual(calls, [[BLOCK.SIGN, 1, 11, 2]]);
  assert.equal(details.pending, 2);
  assert.equal(details.complete, false);

  world.chunks.get('1|0').meshed = true;
  details.step(4, 4, 1000);
  assert.deepEqual(calls[1], [BLOCK.WATER, 16, 12, 1]);
  assert.equal(details.step(64, 0, 1000), true);
  details.step(4, 4, 1000);
  details.step(64, 0, 1000);
  assert.deepEqual(calls, [[BLOCK.SIGN, 1, 11, 2], [BLOCK.WATER, 16, 12, 1], [BLOCK.SIGN, 64, 11, 0]]);
  assert.equal(signs.size, 2);
  assert.equal(meta.get('16,12,1'), 4);
});

test('核实当前方块和元数据，跳过已拆告示牌、非水方块及已变为水源的记录', () => {
  const signs = new Map([['0,10,0', '移除文字'], ['1,10,0', '拆除的告示牌']]);
  const meta = new Map([['2,10,0', 4], ['3,10,0', 3], ['4,10,0', 0], ['5,,0', 3]]);
  const world = worldWithDetails(signs, meta, new Map([
    ['0,10,0', BLOCK.SIGN], ['1,10,0', BLOCK.STONE], ['2,10,0', BLOCK.STONE],
    ['3,10,0', BLOCK.WATER], ['4,10,0', BLOCK.WATER], ['5,0,0', BLOCK.WATER],
  ]));
  const calls = [];
  const details = detailsAt(world, calls);
  details.step(4, 4, 1000);
  signs.delete('0,10,0');
  meta.set('3,10,0', 0);
  world.chunks.set('0|0', { meshed: true });
  assert.equal(details.step(4, 4, 1000), true);
  assert.deepEqual(calls, []);
  assert.equal(details.pending, 0);
});

test('大量存档记录按帧收拢，附近附件回调同样有上限', () => {
  const signs = new Map();
  const blocks = new Map();
  for (let j = 0; j < 260; j++) {
    const key = `${j % 16},${Math.floor(j / 16)},0`;
    signs.set(key, '一张告示牌');
    blocks.set(key, BLOCK.SIGN);
  }
  const world = worldWithDetails(signs, new Map(), blocks);
  world.chunks.set('0|0', { meshed: true });
  const calls = [];
  const details = detailsAt(world, calls);
  assert.equal(details.pending, 0);
  details.step(0, 0, 1000);
  assert.equal(details.pending, 64 - 4);
  assert.equal(calls.length, 4);
  for (let i = 0; i < 100 && !details.complete; i++) details.step(0, 0, 1000);
  assert.equal(details.complete, true);
  assert.equal(calls.length, signs.size);
});
