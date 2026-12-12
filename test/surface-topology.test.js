import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHUNK } from '../js/terrain-common.js';
import { nearestSurfacePoint, surfaceBlock, surfacePoint, wrapSurfaceX } from '../js/surface-topology.js';

const size = CHUNK * 192;
const half = size / 2;

test('无论从东西任一方向绕行几圈，都查到相同经纬度与同一整数方块', () => {
  for (const laps of [-103, -2, -1, 0, 1, 3, 103]) {
    assert.equal(wrapSurfaceX(18.25 + laps * size, size), 18.25);
    assert.deepEqual(surfaceBlock(-13 + laps * size, -27, size), { x: -13, z: -27, flipZ: false });
    assert.deepEqual(surfacePoint(-13.75 + laps * size, -27.25, size), { x: -13.75, z: -27.25, flipZ: false });
  }
  assert.equal(wrapSurfaceX(half, size), -half);
  assert.equal(wrapSurfaceX(-half - 1, size), half - 1);
});

test('跨过任一极点时纬度反射、经度转半周，整数行始终保持有效', () => {
  assert.deepEqual(surfacePoint(23.5, half + 6.25, size), { x: 23.5 - half, z: half - 6.25, flipZ: true });
  assert.deepEqual(surfacePoint(23.5, -half - 6.25, size), { x: 23.5 - half, z: -half + 6.25, flipZ: true });
  assert.deepEqual(surfaceBlock(23, half, size), { x: 23 - half, z: half - 1, flipZ: true });
  assert.deepEqual(surfaceBlock(23, -half - 1, size), { x: 23 - half, z: -half, flipZ: true });
  assert.deepEqual(surfaceBlock(23, half + CHUNK - 1, size), { x: 23 - half, z: half - CHUNK, flipZ: true });
  assert.deepEqual(surfaceBlock(23, -half - CHUNK, size), { x: 23 - half, z: -half + CHUNK - 1, flipZ: true });
  assert.deepEqual(surfaceBlock(23, 8 - size * 2, size), { x: 23, z: 8, flipZ: false });
  const northPole = surfacePoint(23, half + size, size);
  assert.deepEqual(surfacePoint(northPole.x, northPole.z, size), { ...northPole, flipZ: false });
});

test('图幅在经度接缝贴着视点放置，在极点以正确的相对反射放置', () => {
  assert.deepEqual(nearestSurfacePoint(-half + 7, 4, half - 1, 5, size), { x: half + 7, z: 4, flipZ: false });
  assert.deepEqual(nearestSurfacePoint(half - 7, 4, -half + 1, 5, size), { x: -half - 7, z: 4, flipZ: false });

  for (const sign of [-1, 1]) {
    const z = (half - 2) * sign;
    const across = (half + 2) * sign;
    assert.deepEqual(nearestSurfacePoint(7 - half, z, 7, across, size), { x: 7, z: across, flipZ: true });
    assert.deepEqual(nearestSurfacePoint(7, across, 7, across, size), { x: 7, z: across, flipZ: false });
    assert.deepEqual(nearestSurfacePoint(7, across, 7 - half, z, size), { x: 7 - half, z, flipZ: true });
  }
});

test('历史世界没有球面拓扑，负坐标与大坐标同时保留', () => {
  const x = -4 * size + 23, z = 6 * size - 19;
  assert.equal(wrapSurfaceX(x, null), x);
  assert.deepEqual(surfacePoint(x, z, null), { x, z, flipZ: false });
  assert.deepEqual(surfaceBlock(x, z, null), { x, z, flipZ: false });
  assert.deepEqual(nearestSurfacePoint(x, z, 0, 0, null), { x, z, flipZ: false });
});
