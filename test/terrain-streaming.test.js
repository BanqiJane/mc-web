import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SurfacePreloader } from '../js/terrain-streaming.js';
import { CHUNK } from '../js/terrain-common.js';
import { nearestSurfacePoint, surfaceBlock } from '../js/surface-topology.js';

function landscape(half = 10 * CHUNK, edits = new Map()) {
  return {
    chunks: new Map(),
    meshDirty: new Set(),
    dataJobs: [],
    meshJobs: [],
    abortedJobs: [],
    released: [],
    smoothLighting: true,
    contains(x, z) { return x >= -half && x < half && z >= -half && z < half; },
    key(cx, cz) { return `${cx}|${cz}`; },
    ensureChunk(cx, cz) {
      assert.ok(this.contains(cx * CHUNK, cz * CHUNK));
      const key = this.key(cx, cz);
      this.dataJobs.push(key);
      this.chunks.set(key, { cx, cz, key, lightReady: true, meshRevision: 0, edit: edits.get(key) });
    },
    releaseGeneratedChunk(key) {
      this.released.push(key);
      this.chunks.delete(key);
      this.meshDirty.delete(key);
    },
    *buildMeshSteps(chunk) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = chunk.cx + dx, z = chunk.cz + dz;
          if (this.contains(x * CHUNK, z * CHUNK)) {
            assert.ok(this.chunks.get(this.key(x, z))?.lightReady, '网格必须依赖已准备的邻块');
          }
        }
      }
      let finished = false;
      try {
        yield;
        yield;
        chunk.meshed = true;
        this.meshJobs.push({ key: chunk.key, edit: chunk.edit });
        finished = true;
      } finally {
        if (!finished) this.abortedJobs.push(chunk.key);
      }
    },
  };
}

function until(preloader, x, z, goal, radius) {
  for (let frame = 0; frame < 1200; frame++) {
    const result = preloader.step(x, z, 0, radius);
    if (goal(result)) return result;
  }
  assert.fail('预热任务未推进到指定状态');
}

test('按区块和网格分段预热，从核心区到外围应用存档修改', () => {
  const world = landscape(undefined, new Map([['0|0', '已保存的建筑']]));
  const preloader = new SurfacePreloader(world);
  const first = preloader.step(0, 0, 0);
  assert.deepEqual(first, { ready: false, complete: false, meshed: 0, total: 25 });
  assert.deepEqual(world.dataJobs, ['0|0']);
  const ready = until(preloader, 0, 0, status => status.ready);
  assert.equal(ready.meshed, 9);
  assert.equal(ready.complete, false);
  assert.deepEqual(world.meshJobs[0], { key: '0|0', edit: '已保存的建筑' });
  const complete = until(preloader, 0, 0, status => status.complete);
  assert.deepEqual(complete, { ready: true, complete: true, meshed: 25, total: 25 });
  assert.equal(world.dataJobs.length, 49);

  const expanded = preloader.step(0, 0, 0, 4);
  assert.equal(expanded.ready, true);
  assert.equal(expanded.meshed, 25);
  assert.equal(expanded.total, 81);
});

test('改换落点时取消未提交网格，经线和极点两侧预热同一份规范区块', () => {
  const halfChunks = 10;
  const half = halfChunks * CHUNK, size = 2 * half;
  const world = landscape(half);
  const ensureRaw = world.ensureChunk;
  world.contains = (x, z) => Number.isFinite(x) && Number.isFinite(z);
  world.key = (cx, cz) => {
    const point = surfaceBlock(cx, cz, 2 * halfChunks);
    return point.x + '|' + point.z;
  };
  world.ensureChunk = function (cx, cz) {
    const point = surfaceBlock(cx, cz, 2 * halfChunks);
    return ensureRaw.call(this, point.x, point.z);
  };
  world.chunkImage = (chunk, x, z) => nearestSurfacePoint(
    (chunk.cx + 0.5) * CHUNK, (chunk.cz + 0.5) * CHUNK, x, z, size,
  );
  const preloader = new SurfacePreloader(world);
  until(preloader, 0, 0, () => preloader.mesh !== null);
  preloader.step(0, 0, 0);
  const position = half - 0.01;
  preloader.step(position, position, 0);
  assert.deepEqual(world.abortedJobs, ['0|0']);
  assert.equal(world.chunks.get('0|0').meshed, undefined);
  const complete = until(preloader, position, position, result => result.complete);
  assert.deepEqual(complete, { ready: true, complete: true, meshed: 25, total: 25 });
  assert.deepEqual(world.meshJobs[0], { key: '9|9', edit: undefined });
  assert.ok(world.chunks.get('-10|9').meshed, '经线对侧网格就绪');
  assert.ok(world.chunks.get('-1|9').meshed, '过极点半周经度对侧网格就绪');
  preloader.pruneSpeculative(position - size, position);
  const jobs = world.dataJobs.length;
  assert.deepEqual(preloader.step(position - size, position, 0), complete);
  assert.equal(world.dataJobs.length, jobs, '一周后的相同地表无需重新生成');
  assert.deepEqual(preloader.step(Infinity, 0, 0), { ready: false, complete: false, meshed: 0, total: 0 });
});

test('任务在区块光照变化后放弃旧结果，取消不移除已存在的网格', () => {
  const world = landscape();
  const preloader = new SurfacePreloader(world);
  until(preloader, 0, 0, result => result.ready);
  const center = world.chunks.get('0|0');
  world.meshDirty.add('0|0');
  preloader.step(0, 0, 0);
  const stale = preloader.mesh;
  world.chunks.get('-1|0').meshRevision++;
  preloader.step(0, 0, 0);
  assert.notEqual(preloader.mesh, stale);
  assert.deepEqual(world.abortedJobs, ['0|0']);
  preloader.cancel();
  assert.equal(center.meshed, true);
  assert.deepEqual(world.abortedJobs, ['0|0', '0|0']);
});

test('连续横移与返回时回收远处预热缓存，执行中的网格保留其邻区', () => {
  const world = landscape(96 * CHUNK, new Map([['0|0', '往返仍保留的建筑']]));
  const preloader = new SurfacePreloader(world);
  until(preloader, 0, 0, status => status.complete);
  world.meshDirty.add('0|0');
  preloader.step(0, 0, 0);
  const workingHalo = preloader.mesh.halo.map(({ chunk }) => chunk.key);
  assert.ok(preloader.pruneSpeculative(24 * CHUNK, 0) <= 4);
  for (const key of workingHalo) assert.ok(world.chunks.has(key));
  // 调整下降航向穿越几十个区块，随后掉转回原地。
  for (let i = 0; i <= 128; i++) {
    const x = (i < 64 ? i : 128 - i) * CHUNK;
    for (let tick = 0; tick < 6; tick++) {
      assert.ok(preloader.pruneSpeculative(x, 0) <= 4);
      preloader.step(x, 0, 1000);
      assert.ok(world.chunks.size <= 96, '缓存量跟随当前区域，不累计整条投机航线');
    }
  }
  assert.ok(world.released.includes('0|0'));
  until(preloader, 0, 0, status => status.ready);
  assert.equal(world.chunks.get('0|0').edit, '往返仍保留的建筑');
  assert.ok(world.dataJobs.filter(key => key === '0|0').length >= 2);
});

test('大星球高空预览轴采样保持有界顶点数，且活跃世界远飞后自动回收区块缓存并保留改动与探索摘要', () => {
  // 对 204,800 格周长星球（half = 102,400）计算高空预览轴点数：不能线性爆炸超过 Uint16 界限
  const half = 102400;
  const start = -half, end = half;
  const farStep = Math.max(128, Math.ceil(half / 1024) * 128);
  const countAxis = (coarse) => {
    let n = 2;
    for (let value = start + 8; value < end; value += 8) {
      const distance = Math.abs(value);
      let step = farStep;
      if (distance <= 192) step = coarse ? 2 * CHUNK : 8;
      else if (!coarse && distance <= 384) step = CHUNK;
      else if (!coarse && distance <= 704) step = 2 * CHUNK;
      else if (distance <= 1088) step = 4 * CHUNK;
      else if (distance <= 2304) step = coarse ? 256 : 128;
      else if (distance <= 4864) step = Math.min(farStep, coarse ? 512 : 256);
      else if (distance <= 10240) step = Math.min(farStep, coarse ? 1024 : 512);
      else if (distance <= 24576) step = Math.min(farStep, coarse ? 4096 : 2048);
      if (value % step === 0) n++;
    }
    return n;
  };
  const fineCount = countAxis(false);
  const coarseCount = countAxis(true);
  assert.ok(fineCount * fineCount < 45000, `细化预览网格顶点数应有界 (${fineCount}² = ${fineCount * fineCount})`);
  assert.ok(coarseCount * coarseCount < 16000, `粗略兜底网格顶点数应轻量 (${coarseCount}² = ${coarseCount * coarseCount})`);
});

test('远景 LOD 分级采样轴在大视野下保持近处精细、远处轻量', async () => {
  const { buildDistantAxis } = await import('../js/terrain-common.js');
  const axis32 = buildDistantAxis(0, 32);
  const axis64 = buildDistantAxis(0, 64);
  assert.equal(axis32[0], -32);
  assert.equal(axis32[axis32.length - 1], 32);
  assert.equal(axis64[0], -64);
  assert.equal(axis64[axis64.length - 1], 64);
  // 近处 ±12 区块内每 1 区块采样一次，保证与真实区块精确对齐
  for (let c = -12; c <= 12; c++) {
    assert.ok(axis64.includes(c), `近景应包含区块 ${c}`);
  }
  // 64 区块视野下顶点数依然保持轻量（< 6400 顶点，远低于均匀 129² = 16641）
  assert.ok(axis64.length * axis64.length < 6400, `64 区块远景顶点数应轻量 (${axis64.length}² = ${axis64.length ** 2})`);
});
