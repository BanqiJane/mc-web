// ============================================================
// shapes.js — 非整方块几何（台阶/楼梯/栅栏/门/箱子…）与 AABB 碰撞
// 所有形状以「朝北」为基准建模，再用 meta 低两位做 90° 旋转。
// ============================================================
import { BLOCKS, BLOCK } from './blocks.js';

/** 朝向：0 北(-z) 1 东(+x) 2 南(+z) 3 西(-x) */
export const FACING_DIRS = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
export const facingOf = (meta) => meta & 3;

export function mirrorBlockFacing(id, meta) {
  switch (BLOCKS[id]?.shape) {
    case 'fenceGate': case 'door': case 'trapdoor': case 'stairs': case 'chest': case 'barrel': case 'sign':
      return (meta & ~3) | ((2 - meta) & 3);
    default:
      return meta;
  }
}

/** 单位方块内的 90° 旋转（x 向右、z 向下，北→东） */
function rotXZ(x, z, rot) {
  switch (rot & 3) {
    case 1: return [1 - z, x];
    case 2: return [1 - x, 1 - z];
    case 3: return [z, 1 - x];
    default: return [x, z];
  }
}

/** 旋转一个 AABB（保持轴对齐） */
function rotBox(b, rot) {
  if (!rot) return b;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of [[b.x0, b.z0], [b.x1, b.z0], [b.x0, b.z1], [b.x1, b.z1]]) {
    const [rx, rz] = rotXZ(x, z, rot);
    if (rx < x0) x0 = rx;
    if (rx > x1) x1 = rx;
    if (rz < z0) z0 = rz;
    if (rz > z1) z1 = rz;
  }
  return { ...b, x0, x1, z0, z1 };
}

function box(x0, y0, z0, x1, y1, z1, extra) {
  return { x0, y0, z0, x1, y1, z1, ...(extra || {}) };
}

/** 栅栏连接判定：实体方块 / 栅栏 / 栅栏门 / 铁栏杆 */
function canConnect(world, x, y, z) {
  if (!world) return false;
  const id = world.getBlock(x, y, z);
  if (id === BLOCK.AIR || id === BLOCK.WATER) return false;
  const def = BLOCKS[id];
  return !!def && (def.solid || def.shape === 'fence' || def.shape === 'fenceGate'
    || def.shape === 'door' || def.shape === 'bars');
}

function fenceBoxes(world, wx, wy, wz) {
  const t2 = 2 / 16;
  const out = [box(6 / 16, 0, 6 / 16, 10 / 16, 1.5, 10 / 16)]; // 中央立柱（略高于一格）
  const dirs = [
    { dx: 0, dz: -1, b: box(6 / 16, 6 / 16, 0, 10 / 16, 9 / 16, 6 / 16) },
    { dx: 1, dz: 0, b: box(10 / 16, 6 / 16, 6 / 16, 1, 9 / 16, 10 / 16) },
    { dx: 0, dz: 1, b: box(6 / 16, 6 / 16, 10 / 16, 10 / 16, 9 / 16, 1) },
    { dx: -1, dz: 0, b: box(0, 6 / 16, 6 / 16, 6 / 16, 9 / 16, 10 / 16) },
  ];
  for (const d of dirs) {
    if (!canConnect(world, wx + d.dx, wy, wz + d.dz)) continue;
    // 上、下两道横杆
    out.push({ ...d.b });
    out.push({
      ...d.b,
      y0: 12 / 16, y1: 15 / 16,
    });
  }
  return out;
}

function gateBoxes(meta, world, wx, wy, wz) {
  const rot = meta & 3;
  const open = !!(meta & 4);
  if (open) {
    // 打开：贴着一边的竖向薄板
    return [rotBox(box(0, 0, 0, 2 / 16, 1.5, 1), rot)];
  }
  // 关闭：两侧门柱 + 上下横梁 + 三块竖板，和栅栏有明显区别
  const out = [
    rotBox(box(0, 0, 6 / 16, 2 / 16, 1.5, 10 / 16), rot),
    rotBox(box(14 / 16, 0, 6 / 16, 1, 1.5, 10 / 16), rot),
    rotBox(box(2 / 16, 2 / 16, 6 / 16, 14 / 16, 5 / 16, 10 / 16), rot),
    rotBox(box(2 / 16, 12 / 16, 6 / 16, 14 / 16, 15 / 16, 10 / 16), rot),
    rotBox(box(3 / 16, 5 / 16, 6.5 / 16, 5 / 16, 12 / 16, 9.5 / 16), rot),
    rotBox(box(7 / 16, 5 / 16, 6.5 / 16, 9 / 16, 12 / 16, 9.5 / 16), rot),
    rotBox(box(11 / 16, 5 / 16, 6.5 / 16, 13 / 16, 12 / 16, 9.5 / 16), rot),
  ];
  return out;
}

function doorBoxes(meta) {
  const rot = meta & 3;
  const open = !!(meta & 4);
  const base = open
    ? box(0, 0, 0, 3 / 16, 1, 1)
    : box(0, 0, 0, 1, 1, 3 / 16);
  return [rotBox(base, rot)];
}

function trapdoorBoxes(meta) {
  const rot = meta & 3;
  const open = !!(meta & 4);
  const top = !!(meta & 8);
  if (open) return [rotBox(box(0, 0, 0, 1, 1, 3 / 16), rot)];
  return [top ? box(0, 13 / 16, 0, 1, 1, 1) : box(0, 0, 0, 1, 3 / 16, 1)];
}

function stairsBoxes(meta) {
  const rot = meta & 3;
  return [
    rotBox(box(0, 0, 0, 1, 0.5, 1), rot),
    rotBox(box(0, 0.5, 0, 1, 1, 0.5, { skip: [2] }), rot),
  ];
}

function slabBoxes(meta) {
  const top = !!(meta & 8);
  return [top ? box(0, 0.5, 0, 1, 1, 1) : box(0, 0, 0, 1, 0.5, 1)];
}

/** 顶层雪层数（1..8），meta 低 3 位存储 0..7 */
export function snowLayerCount(meta) {
  return Math.min(8, (meta & 7) + 1);
}

function snowLayerBoxes(meta) {
  return [box(0, 0, 0, 1, snowLayerCount(meta) / 8, 1)];
}

/** 铁栏杆：中央立柱 + 朝相邻实体方块/栏杆伸出的上下两道金属杆 */
function barsBoxes(world, wx, wy, wz) {
  const out = [box(7 / 16, 0, 7 / 16, 9 / 16, 1, 9 / 16)];
  const dirs = [
    { dx: 0, dz: -1, b: box(7 / 16, 4 / 16, 0, 9 / 16, 6 / 16, 7 / 16) },
    { dx: 1, dz: 0, b: box(9 / 16, 4 / 16, 7 / 16, 1, 6 / 16, 9 / 16) },
    { dx: 0, dz: 1, b: box(7 / 16, 4 / 16, 9 / 16, 9 / 16, 6 / 16, 1) },
    { dx: -1, dz: 0, b: box(0, 4 / 16, 7 / 16, 7 / 16, 6 / 16, 9 / 16) },
  ];
  for (const d of dirs) {
    if (!canConnect(world, wx + d.dx, wy, wz + d.dz)) continue;
    out.push({ ...d.b });
    out.push({ ...d.b, y0: 10 / 16, y1: 12 / 16 });
  }
  return out;
}

function signBoxes(meta) {
  const rot = meta & 3;
  return [
    box(7 / 16, 0, 7 / 16, 9 / 16, 7 / 16, 9 / 16, { tile: 'post' }),
    rotBox(box(1 / 16, 7 / 16, 7 / 16, 15 / 16, 15 / 16, 9 / 16, { tile: 'board' }), rot),
  ];
}

/** 箱子左右两侧（沿局部右方向）是否也是同朝向箱子 */
function chestNeighborAt(world, wx, wy, wz, dirX, dirZ, facing) {
  const nx = wx + dirX, nz = wz + dirZ;
  if (world.getBlock(nx, wy, nz) !== BLOCK.CHEST) return false;
  return (world.getMeta(nx, wy, nz) & 3) === facing;
}

/**
 * 相邻同朝向的两个箱子合成大箱子。
 * 只有双方都恰好只有一个箱子邻居时才配对，避免三连箱出现重叠配对。
 * 返回伙伴坐标和相对偏移（局部右方向）。
 */
export function getChestPair(world, wx, wy, wz) {
  if (!world || world.getBlock(wx, wy, wz) !== BLOCK.CHEST) return null;
  const facing = world.getMeta(wx, wy, wz) & 3;
  const front = FACING_DIRS[facing];
  const rx = -front[2], rz = front[0];
  const neg = chestNeighborAt(world, wx, wy, wz, -rx, -rz, facing);
  const pos = chestNeighborAt(world, wx, wy, wz, rx, rz, facing);
  if (neg === pos) return null; // 两侧都没有，或三连箱
  const sign = pos ? 1 : -1;
  const px = wx + rx * sign, pz = wz + rz * sign;
  // 伙伴另一侧还有箱子（三连箱）时，同样不配对，避免半对半错位
  if (chestNeighborAt(world, px, wy, pz, rx * sign, rz * sign, facing)) return null;
  return {
    x: px, y: wy, z: pz,
    dx: rx * sign, dz: rz * sign, facing,
  };
}

function chestBoxes(meta, world, wx, wy, wz) {
  const b = box(1 / 16, 0, 1 / 16, 15 / 16, 14 / 16, 15 / 16);
  const pair = getChestPair(world, wx, wy, wz);
  if (!pair) return [b];
  // 与伙伴贴合的一侧延伸到方块边界，并跳过内部面
  if (pair.dx === 1) { b.x1 = 1; b.skip = [1]; }
  else if (pair.dx === -1) { b.x0 = 0; b.skip = [0]; }
  else if (pair.dz === 1) { b.z1 = 1; b.skip = [5]; }
  else if (pair.dz === -1) { b.z0 = 0; b.skip = [4]; }
  return [b];
}

/**
 * 返回方块的渲染盒列表。盒坐标均为 0..1 方块空间（栅栏柱可到 1.5）。
 * extra.skip：跳过若干 FACES 索引；extra.tile：覆盖贴图键。
 */
export function getShapeBoxes(id, meta, world, wx, wy, wz) {
  switch (BLOCKS[id] && BLOCKS[id].shape) {
    case 'slab': return slabBoxes(meta);
    case 'stairs': return stairsBoxes(meta);
    case 'fence': return fenceBoxes(world, wx, wy, wz);
    case 'fenceGate': return gateBoxes(meta, world, wx, wy, wz);
    case 'door': return doorBoxes(meta);
    case 'trapdoor': return trapdoorBoxes(meta);
    case 'chest': return chestBoxes(meta, world, wx, wy, wz);
    case 'barrel': return [box(1 / 16, 0, 1 / 16, 15 / 16, 1, 15 / 16)];
    case 'bars': return barsBoxes(world, wx, wy, wz);
    case 'sign': return signBoxes(meta);
    case 'snowLayer': return snowLayerBoxes(meta);
    default: return null;
  }
}

/** 返回方块的碰撞盒；空数组 = 可穿过（打开的门/活板门） */
export function getCollisionBoxes(id, meta, world, wx, wy, wz) {
  const shape = BLOCKS[id]?.shape;
  if (!shape) return null;
  const point = world?.surfaceSize != null ? world.blockPoint(wx, wz) : null;
  if (!point?.flipZ) return collisionBoxes(shape, id, meta, world, wx, wy, wz);
  // 图幅网格反射了整个方块，栅栏门的铰链等不对称部件也要反射。
  const boxes = collisionBoxes(shape, id, mirrorBlockFacing(id, meta), world, point.x, wy, point.z);
  return boxes?.map(b => ({ ...b, z0: 1 - b.z1, z1: 1 - b.z0 })) ?? null;
}

function collisionBoxes(shape, id, meta, world, wx, wy, wz) {
  switch (shape) {
    case 'fence': {
      const t = 6 / 16;
      const out = [box(t, 0, t, 1 - t, 1.5, 1 - t)];
      for (const d of [{ dx: 0, dz: -1 }, { dx: 1, dz: 0 }, { dx: 0, dz: 1 }, { dx: -1, dz: 0 }]) {
        if (!canConnect(world, wx + d.dx, wy, wz + d.dz)) continue;
        // 与渲染横杆同高的一整段碰撞（简化：下半格全宽，保证走不过去）
        out.push(d.dz === -1 ? box(t, 0, 0, 1 - t, 1.5, t)
          : d.dz === 1 ? box(t, 0, 1 - t, 1 - t, 1.5, 1)
            : d.dx === -1 ? box(0, 0, t, t, 1.5, 1 - t)
              : box(1 - t, 0, t, 1, 1.5, 1 - t));
      }
      return out;
    }
    case 'trapdoor': {
      const metaOpen = !!(meta & 4);
      if (metaOpen) return [];
      return getShapeBoxes(id, meta, world, wx, wy, wz);
    }
    case 'door': {
      if (meta & 4) return [];
      return getShapeBoxes(id, meta, world, wx, wy, wz);
    }
    case 'sign': return [];
    case 'snowLayer': {
      // 参照原版 MC：1 层顶层雪无碰撞（可直接踩入），2~8 层碰撞高度为 (layers - 1) / 8
      const layers = snowLayerCount(meta);
      return layers <= 1 ? [] : [box(0, 0, 0, 1, (layers - 1) / 8, 1)];
    }
    default: {
      const boxes = getShapeBoxes(id, meta, world, wx, wy, wz);
      return boxes || null;
    }
  }
}

/** 玩家/生物 AABB 是否与任何实心方块相交 */
export function aabbBlocked(world, minX, minY, minZ, maxX, maxY, maxZ) {
  const x0 = Math.floor(minX), x1 = Math.floor(maxX - 1e-6);
  const z0 = Math.floor(minZ), z1 = Math.floor(maxZ - 1e-6);
  if (world.surfaceSize && (!world.contains(x0, z0) || !world.contains(x1, z1))) return true;
  // 多扫描一格下方：栅栏等碰撞盒可以高出所在方块（1.5 格）
  const y0 = Math.max(0, Math.floor(minY) - 1), y1 = Math.floor(maxY - 1e-6);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const id = world.getBlock(x, y, z);
        if (id === BLOCK.AIR) continue;
        const def = BLOCKS[id];
        if (!def || !def.solid) continue;
        const boxes = getCollisionBoxes(id, world.getMeta(x, y, z), world, x, y, z);
        if (boxes === null) {
          if (x + 1 > minX && x < maxX && y + 1 > minY && y < maxY && z + 1 > minZ && z < maxZ) return true;
          continue;
        }
        for (const b of boxes) {
          if (x + b.x1 > minX + 1e-6 && x + b.x0 < maxX - 1e-6 &&
            y + b.y1 > minY + 1e-6 && y + b.y0 < maxY - 1e-6 &&
            z + b.z1 > minZ + 1e-6 && z + b.z0 < maxZ - 1e-6) return true;
        }
      }
    }
  }
  return false;
}

/** 指定方块放在 (bx,by,bz) 时是否会与新放置的玩家 AABB 相交 */
export function blockIntersectsAABB(id, meta, world, bx, by, bz, minX, minY, minZ, maxX, maxY, maxZ) {
  const def = BLOCKS[id];
  if (!def || !def.solid) return false;
  const boxes = getCollisionBoxes(id, meta, world, bx, by, bz);
  if (boxes === null) {
    return bx + 1 > minX && bx < maxX && by + 1 > minY && by < maxY && bz + 1 > minZ && bz < maxZ;
  }
  for (const b of boxes) {
    if (bx + b.x1 > minX && bx + b.x0 < maxX &&
      by + b.y1 > minY && by + b.y0 < maxY &&
      bz + b.z1 > minZ && bz + b.z0 < maxZ) return true;
  }
  return false;
}
