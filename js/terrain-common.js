import { BLOCK } from './block-ids.js';
import { hash2 } from './noise.js';

export const CHUNK = 16;
export const HEIGHT = 128;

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
