import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLOCK } from '../js/block-ids.js';
import { restoreSurface, restoreSurfaceSteps } from '../js/surface-storage.js';

function unusedWorld() {
  return {
    edits: new Map(), meta: new Map(), containers: new Map(), signs: new Map(), persistentLeaves: new Set(),
    chunks: new Map(),
  };
}

function entriesLoaded(world) {
  let entries = world.meta.size;
  for (const edits of world.edits.values()) entries += edits.size;
  return entries;
}

test('数千项旧地形和元数据跨批次装入，恢复结果与同步读档相同', () => {
  const positions = Array.from({ length: 4096 }, (_, i) => `${i & 15},${i >> 8},${(i >> 4) & 15}`);
  const save = {
    edits: { '0|0': Object.fromEntries(positions.map(p => [p, BLOCK.LOG])) },
    meta: { '-3|7': Object.fromEntries(positions.map((p, i) => [p, i & 15])) },
    containers: {
      '4,9,8': [{ id: BLOCK.LOG, count: 2, dur: 5 }, { id: null, count: 2 }],
      '5,9,8': [{ id: BLOCK.LOG, count: 0 }],
    },
    signs: { '8,4,4': '北'.repeat(90), '8,4,5': '' },
    persistentLeaves: ['0,12,4', '1,12,4', '0,12,4'],
  };
  const world = unusedWorld();
  const synchronous = unusedWorld();
  restoreSurface(synchronous, save);
  const steps = restoreSurfaceSteps(world, save);
  let previous = 0;
  let batches = 0;
  let result;
  do {
    result = steps.next();
    const entries = entriesLoaded(world);
    assert.ok(entries - previous <= 192, '每次推进只读取一个批次');
    if (!batches) assert.ok(entries > 0 && entries < positions.length);
    assert.equal(world.chunks.size, 0);
    previous = entries;
    batches++;
  } while (!result.done);

  assert.ok(batches > 10);
  assert.deepEqual(world, synchronous);
  assert.equal(world.edits.get('0|0').size, 4096);
  assert.equal(world.meta.size, 4096);
  assert.equal(world.meta.get('-33,15,127'), 15);
  assert.deepEqual(world.containers.get('4,9,8').slice(0, 2), [{ id: BLOCK.LOG, count: 2, dur: 5 }, null]);
  assert.equal(world.containers.size, 1);
  assert.equal(world.signs.get('8,4,4').length, 80);
  assert.equal(world.persistentLeaves.size, 2);
});

test('空档和小档首批完成，旧加载接口只重置指定数据', () => {
  const world = unusedWorld();
  assert.ok(restoreSurfaceSteps(world, null).next().done);
  assert.ok(restoreSurfaceSteps(world, { edits: { '0|0': { '1,2,3': BLOCK.STONE } } }).next().done);
  world.meta.set('0,0,0', 8);
  restoreSurface(world, { meta: null });
  assert.equal(world.meta.size, 0);
  assert.equal(world.edits.get('0|0').get('1,2,3'), BLOCK.STONE);
});
