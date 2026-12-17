import { BLOCK } from './block-ids.js';
import { hash2 } from './noise.js';

export const CHUNK = 16;
export const HEIGHT = 192;

/**
 * 构建非均匀远景 LOD 采样轴（以区块坐标为单位）：
 * - 近中景（距离 <= 12 区块）：步长 1 区块（16 格），与真区块边缘紧密贴合
 * - 中远景（12..28 区块）：步长 2 区块（32 格）
 * - 超远景（> 28 区块）：步长 4 区块（64 格）
 */
export function buildDistantAxis(centerChunk, viewDist) {
  const start = centerChunk - viewDist;
  const end = centerChunk + viewDist;
  const axis = [start];
  for (let c = start + 1; c < end; c++) {
    const dist = Math.abs(c - centerChunk);
    const step = dist <= 12 ? 1 : dist <= 28 ? 2 : 4;
    if (step === 1 || ((c % step) + step) % step === 0) axis.push(c);
  }
  if (axis[axis.length - 1] !== end) axis.push(end);
  return axis;
}

/** 将一株树落在本区块内的部分写入缓冲区。树冠的形状只依赖树根坐标和种子。 */
export function writeTree(data, bx, bz, wx, groundY, wz, trunkHeight, seed, root = null) {
  const rootX = root?.x ?? wx;
  const rootZ = root?.z ?? wz;
  const zDirection = root?.flipZ ? -1 : 1;
  const set = (dx, y, dz, id) => {
    const x = wx + dx - bx, z = wz + dz - bz;
    if (x < 0 || x >= CHUNK || z < 0 || z >= CHUNK || y < 0 || y >= HEIGHT) return;
    const i = (y * CHUNK + z) * CHUNK + x;
    if (id === BLOCK.LOG || data[i] === BLOCK.AIR) data[i] = id;
  };
  const top = groundY + 1 + trunkHeight;
  for (let y = top - 2; y < top; y++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (Math.abs(dx) === 2 && Math.abs(dz) === 2
          && hash2(rootX * 4 + dx, rootZ * 4 + dz * zDirection, seed + y) < 0.5) continue;
        set(dx, y, dz, BLOCK.LEAVES);
      }
    }
  }
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      set(dx, top, dz, BLOCK.LEAVES);
      if (dx === 0 || dz === 0) set(dx, top + 1, dz, BLOCK.LEAVES);
    }
  }
  for (let y = groundY + 1; y < top; y++) set(0, y, 0, BLOCK.LOG);
}
