import {
  BLOCK, SAPLING_TO_SPECIES, isPlantBlock, isSaplingBlock, isTreeSoilBlock,
} from './block-ids.js';
import { hash2 } from './noise.js';

export const CHUNK = 16;
// 地底在原有基础上整体加深 60 格：所有地形高度、海平面与地下分层同步下移。
export const DEPTH = 60;
export const HEIGHT = 192 + DEPTH;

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

export const TREE_SPECIES = Object.freeze({
  oak: Object.freeze({
    label: '橡树', log: BLOCK.LOG, leaves: BLOCK.LEAVES,
    minTrunk: 4, maxTrunk: 6, crownRadius: 2.4,
    canGiant: true, giantMinTrunk: 11, giantMaxTrunk: 15, giantCrownRadius: 4.4,
  }),
  dark_oak: Object.freeze({
    label: '深色橡木', log: BLOCK.DARK_OAK_LOG, leaves: BLOCK.DARK_OAK_LEAVES,
    minTrunk: 5, maxTrunk: 7, crownRadius: 2.9,
    canGiant: true, giantMinTrunk: 12, giantMaxTrunk: 17, giantCrownRadius: 4.8,
  }),
  poplar: Object.freeze({
    label: '杨树', log: BLOCK.POPLAR_LOG, leaves: BLOCK.POPLAR_LEAVES,
    minTrunk: 7, maxTrunk: 11, crownRadius: 1.7,
    canGiant: true, giantMinTrunk: 15, giantMaxTrunk: 21, giantCrownRadius: 2.8,
  }),
  birch: Object.freeze({
    label: '白桦树', log: BLOCK.BIRCH_LOG, leaves: BLOCK.BIRCH_LEAVES,
    minTrunk: 5, maxTrunk: 8, crownRadius: 2.2,
    canGiant: true, giantMinTrunk: 13, giantMaxTrunk: 18, giantCrownRadius: 3.6,
  }),
  jungle: Object.freeze({
    label: '丛林树', log: BLOCK.JUNGLE_LOG, leaves: BLOCK.JUNGLE_LEAVES,
    minTrunk: 8, maxTrunk: 13, crownRadius: 3.3,
    canGiant: true, giantMinTrunk: 16, giantMaxTrunk: 24, giantCrownRadius: 4.8,
  }),
  acacia: Object.freeze({
    label: '金合欢树', log: BLOCK.ACACIA_LOG, leaves: BLOCK.ACACIA_LEAVES,
    minTrunk: 5, maxTrunk: 7, crownRadius: 3.2,
    canGiant: true, giantMinTrunk: 12, giantMaxTrunk: 16, giantCrownRadius: 4.8,
  }),
  mangrove: Object.freeze({
    label: '红树林', log: BLOCK.MANGROVE_LOG, leaves: BLOCK.MANGROVE_LEAVES,
    minTrunk: 4, maxTrunk: 6, crownRadius: 3.0,
    canGiant: false,
  }),
  spruce: Object.freeze({
    label: '云杉树', log: BLOCK.SPRUCE_LOG, leaves: BLOCK.SPRUCE_LEAVES,
    minTrunk: 6, maxTrunk: 10, crownRadius: 2.7,
    canGiant: true, giantMinTrunk: 16, giantMaxTrunk: 24, giantCrownRadius: 4.2,
  }),
  pine: Object.freeze({
    label: '松树', log: BLOCK.PINE_LOG, leaves: BLOCK.PINE_LEAVES,
    minTrunk: 7, maxTrunk: 11, crownRadius: 2.5,
    canGiant: true, giantMinTrunk: 16, giantMaxTrunk: 23, giantCrownRadius: 3.8,
  }),
});

export const canSpeciesGrowGiant = (species) => Boolean(TREE_SPECIES[species]?.canGiant);

/** 杨树三种叶色抽取（翠绿 45% / 金黄 35% / 橙红 20%） */
export function pickPoplarLeaves(roll) {
  if (roll >= 0.80) return BLOCK.POPLAR_LEAVES_AMBER;
  if (roll >= 0.45) return BLOCK.POPLAR_LEAVES_GOLD;
  return BLOCK.POPLAR_LEAVES;
}

/** 统一生成一株普通（1×1）或巨型（2×2）树木的方块分布。所有巨型树横向边界均控制在 [-5, +6] 格内。 */
function emitTreeBlocks(set, wx, groundY, wz, trunkHeight, seed, root = null) {
  const species = root?.species ?? 'oak';
  const def = TREE_SPECIES[species] ?? TREE_SPECIES.oak;
  const giant = Boolean(root?.giant && def.canGiant);
  const logId = def.log;
  const leafId = root?.leaves ?? def.leaves;
  const rootX = root?.x ?? wx;
  const rootZ = root?.z ?? wz;
  const zDirection = root?.flipZ ? -1 : 1;
  const top = groundY + 1 + trunkHeight;

  if (giant) {
    const place2x2 = (dx, y, dz, id, groundFill = false) => set(dx, y, dz * zDirection, id, groundFill);
    const fill2x2Trunk = (yFrom, yTo) => {
      // 略微向下填补斜坡空隙，避免 2×2 树基悬空
      for (let y = groundY; y >= groundY - 2; y--) {
        place2x2(0, y, 0, logId, true);
        place2x2(1, y, 0, logId, true);
        place2x2(0, y, 1, logId, true);
        place2x2(1, y, 1, logId, true);
      }
      for (let y = yFrom; y <= yTo; y++) {
        place2x2(0, y, 0, logId);
        place2x2(1, y, 0, logId);
        place2x2(0, y, 1, logId);
        place2x2(1, y, 1, logId);
      }
    };
    const fill2x2Disc = (y, r, cornerSkip = 0.55, maxManhattanExtra = 1, salt = 7) => {
      for (let dx = -r; dx <= r + 1; dx++) {
        for (let dz = -r; dz <= r + 1; dz++) {
          const distX = dx < 0 ? -dx : dx > 1 ? dx - 1 : 0;
          const distZ = dz < 0 ? -dz : dz > 1 ? dz - 1 : 0;
          if (distX + distZ > r + maxManhattanExtra) continue;
          if (r >= 2 && distX === r && distZ === r) {
            if (cornerSkip >= 1 || hash2(rootX * salt + dx, rootZ * salt + dz, seed + y) < cornerSkip) continue;
          }
          place2x2(dx, y, dz, leafId);
        }
      }
    };
    const fillCluster = (cx, cy, cz, r) => {
      for (let dy = -1; dy <= 1; dy++) {
        const rr = dy === 0 ? r : Math.max(1, r - 1);
        for (let dx = -rr; dx <= rr; dx++) {
          for (let dz = -rr; dz <= rr; dz++) {
            if (Math.abs(dx) + Math.abs(dz) > rr + 1) continue;
            if (Math.abs(dx) === rr && Math.abs(dz) === rr
              && hash2(rootX * 5 + cx + dx, rootZ * 5 + cz + dz, seed + cy + dy) < 0.55) continue;
            place2x2(cx + dx, cy + dy, cz + dz, leafId);
          }
        }
      }
    };

    if (species === 'oak') {
      // 巨型橡树：粗壮 2×2 主干、侧枝与宏伟圆顶冠层
      fill2x2Disc(top - 3, 4, 0.72, 1, 5);
      fill2x2Disc(top - 2, 4, 0.55, 2, 5);
      fill2x2Disc(top - 1, 4, 0.55, 2, 5);
      fill2x2Disc(top, 3, 0.45, 2, 5);
      fill2x2Disc(top + 1, 2, 0.5, 1, 5);
      fill2x2Disc(top + 2, 1, 0.4, 1, 5);
      // 2 根中上部主侧枝
      const boughDirs = [[-1, 0], [2, 1], [0, -1], [1, 2]];
      const boughStart = Math.floor(hash2(rootX, rootZ, seed ^ 0x2b1d) * 4);
      for (let b = 0; b < 2; b++) {
        const [bx, bz] = boughDirs[(boughStart + b * 2) & 3];
        const by = top - 4 - b;
        const sx = bx < 0 ? -1 : bx > 1 ? 1 : 0;
        const sz = bz < 0 ? -1 : bz > 1 ? 1 : 0;
        place2x2(bx, by, bz, logId);
        place2x2(bx + sx, by + 1, bz + sz, logId);
        fillCluster(bx + sx * 2, by + 1, bz + sz * 2, 2);
      }
      fill2x2Trunk(groundY + 1, top - 1);
      return;
    }

    if (species === 'dark_oak') {
      // 巨型深色橡木：巍峨 2×2 古树、基部树根扩张与超厚宽大穹顶
      fill2x2Disc(top - 3, 5, 0.85, 1, 7);
      fill2x2Disc(top - 2, 5, 0.65, 2, 7);
      fill2x2Disc(top - 1, 4, 0.5, 2, 7);
      fill2x2Disc(top, 4, 0.6, 1, 7);
      fill2x2Disc(top + 1, 3, 0.6, 1, 7);
      fill2x2Disc(top + 2, 2, 0.7, 1, 7);
      // 基部板根外扩
      for (const [rx, rz] of [[-1, 0], [2, 1], [0, 2], [1, -1]]) {
        if (hash2(rootX * 3 + rx, rootZ * 3 + rz, seed ^ 0x61c3) < 0.65) {
          place2x2(rx, groundY + 1, rz, logId);
          place2x2(rx, groundY, rz, logId, true);
        }
      }
      fill2x2Trunk(groundY + 1, top);
      return;
    }

    if (species === 'poplar') {
      // 巨型杨树：高耸笔直 2×2 树干与修长饱满的巨型纺锤树冠（保留三色叶色）
      const crownStart = groundY + 5;
      const tip = top + 4;
      for (let y = crownStart; y <= tip; y++) {
        const progress = (y - crownStart) / Math.max(1, tip - crownStart);
        let r;
        if (progress < 0.10 || progress > 0.88) r = 1;
        else if (progress < 0.24 || progress > 0.72) r = 2;
        else r = 3;
        fill2x2Disc(y, r, r === 3 ? 0.85 : 0.45, r === 3 ? 0 : 1, 3);
      }
      fill2x2Disc(tip + 1, 0, 0, 0, 3);
      fill2x2Trunk(groundY + 1, top + 1);
      return;
    }

    if (species === 'birch') {
      // 巨型白桦树：挺拔洁白 2×2 树干与疏朗高挑的多层椭球树冠
      fill2x2Disc(top - 4, 3, 0.75, 1, 5);
      fill2x2Disc(top - 3, 4, 0.78, 1, 5);
      fill2x2Disc(top - 2, 4, 0.65, 1, 5);
      fill2x2Disc(top - 1, 3, 0.55, 1, 5);
      fill2x2Disc(top, 3, 0.7, 1, 5);
      fill2x2Disc(top + 1, 2, 0.55, 1, 5);
      fill2x2Disc(top + 2, 1, 0.5, 1, 5);
      fill2x2Disc(top + 3, 0, 0, 0, 5);
      fill2x2Trunk(groundY + 1, top);
      return;
    }

    if (species === 'jungle') {
      // 巨型丛林树：原版风高大 2×2 热带巨木、侧生树枝叶盘、宽阔顶冠与垂挂叶帘
      fill2x2Disc(top - 2, 5, 0.78, 1, 5);
      fill2x2Disc(top - 1, 5, 0.62, 2, 5);
      fill2x2Disc(top, 4, 0.55, 1, 5);
      fill2x2Disc(top + 1, 3, 0.6, 1, 5);
      fill2x2Disc(top + 2, 1, 0.4, 1, 5);
      // 2~3 层中上部横枝与叶团
      const branchDirs = [[-1, 0, -1, 0], [2, 0, 1, 0], [0, -1, 0, -1], [1, 2, 0, 1]];
      const branchSeed = Math.floor(hash2(rootX, rootZ, seed ^ 0x73a1) * 4);
      const branchCount = 2 + (trunkHeight >= 20 ? 1 : 0);
      for (let b = 0; b < branchCount; b++) {
        const [bx, bz, sx, sz] = branchDirs[(branchSeed + b) & 3];
        const by = top - 5 - b * 3;
        if (by <= groundY + 4) continue;
        place2x2(bx, by, bz, logId);
        place2x2(bx + sx, by, bz + sz, logId);
        place2x2(bx + sx * 2, by + 1, bz + sz * 2, logId);
        fillCluster(bx + sx * 2, by + 1, bz + sz * 2, 2);
      }
      // 顶冠外缘垂挂叶帘
      for (const [vx, vz] of [[-4, 0], [5, 1], [0, -4], [1, 5], [-3, -3], [4, -3], [-3, 4], [4, 4]]) {
        const h = hash2(rootX * 7 + vx, rootZ * 7 + vz, seed ^ 0x31a9);
        if (h < 0.58) {
          const len = 2 + Math.floor(h * 8);
          for (let k = 1; k <= len; k++) place2x2(vx, top - 2 - k, vz, leafId);
        }
      }
      fill2x2Trunk(groundY + 1, top);
      return;
    }

    if (species === 'acacia') {
      // 巨型金合欢树：高大 2×2 草原巨木，上部斜倾并分叉出双层巨幅扁平伞盖
      const dirIdx = Math.floor(hash2(rootX, rootZ, seed ^ 0x5c21) * 4);
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      const [leanX, leanZ] = dirs[dirIdx];
      const bendY = groundY + Math.floor(trunkHeight * 0.55);
      // 底部基座防悬空
      for (let y = groundY; y >= groundY - 2; y--) {
        place2x2(0, y, 0, logId, true);
        place2x2(1, y, 0, logId, true);
        place2x2(0, y, 1, logId, true);
        place2x2(1, y, 1, logId, true);
      }
      let ox = 0, oz = 0;
      for (let y = groundY + 1; y <= top; y++) {
        if (y === bendY || y === bendY + 2) {
          ox += leanX;
          oz += leanZ;
        }
        place2x2(ox, y, oz, logId);
        place2x2(ox + 1, y, oz, logId);
        place2x2(ox, y, oz + 1, logId);
        place2x2(ox + 1, y, oz + 1, logId);
      }
      // 主伞盖（宽扁双层，偏移限制在 [-5, +6] 内）
      const cap1X = Math.max(-1, Math.min(1, ox));
      const cap1Z = Math.max(-1, Math.min(1, oz));
      for (let dx = -4; dx <= 5; dx++) {
        for (let dz = -4; dz <= 5; dz++) {
          const distX = dx < 0 ? -dx : dx > 1 ? dx - 1 : 0;
          const distZ = dz < 0 ? -dz : dz > 1 ? dz - 1 : 0;
          if (distX + distZ > 5) continue;
          if (distX === 4 && distZ === 4) continue;
          if (Math.abs(cap1X + dx) > 5 || Math.abs(cap1Z + dz) > 5) continue;
          place2x2(cap1X + dx, top, cap1Z + dz, leafId);
        }
      }
      for (let dx = -3; dx <= 4; dx++) {
        for (let dz = -3; dz <= 4; dz++) {
          const distX = dx < 0 ? -dx : dx > 1 ? dx - 1 : 0;
          const distZ = dz < 0 ? -dz : dz > 1 ? dz - 1 : 0;
          if (distX + distZ > 4) continue;
          if (Math.abs(cap1X + dx) > 5 || Math.abs(cap1Z + dz) > 5) continue;
          place2x2(cap1X + dx, top + 1, cap1Z + dz, leafId);
        }
      }
      // 反向次枝与较低副伞盖
      const subY = top - 2;
      const sx = -leanX * 2, sz = -leanZ * 2;
      place2x2(sx, bendY + 1, sz, logId);
      place2x2(sx, subY - 1, sz, logId);
      place2x2(sx, subY, sz, logId);
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          if (Math.abs(sx + dx) > 5 || Math.abs(sz + dz) > 5) continue;
          place2x2(sx + dx, subY, sz + dz, leafId);
          if (Math.abs(dx) + Math.abs(dz) <= 2) place2x2(sx + dx, subY + 1, sz + dz, leafId);
        }
      }
      return;
    }

    if (species === 'spruce') {
      // 巨型云杉树：原版风 2×2 针叶林巨树，多层级宝塔圆锥针叶冠
      const crownStart = groundY + 5;
      const tip = top + 3;
      for (let y = crownStart; y <= tip; y++) {
        const fromTop = tip - y;
        let r;
        if (fromTop === 0) r = 0;
        else if (fromTop === 1) r = 1;
        else if (fromTop === 2) r = 0;
        else if (fromTop === 3) r = 1;
        else if (fromTop === 4) r = 2;
        else if (fromTop === 5) r = 1;
        else if (fromTop <= 7) r = 2 + (fromTop % 2);
        else if (fromTop <= 11) r = (fromTop % 2 === 0) ? 3 : 2;
        else r = (fromTop % 3 === 0) ? 4 : (fromTop % 3 === 1 ? 3 : 2);
        fill2x2Disc(y, r, r >= 2 ? 1 : 0.3, r >= 3 ? 1 : 0, 5);
      }
      fill2x2Trunk(groundY + 1, top + 1);
      return;
    }

    // giant pine (巨型松树)：原版风高耸裸干 2×2 巨松 + 顶部多层厚重针叶冠
    fill2x2Trunk(groundY + 1, top + 1);
    for (const [dy, r, extra] of [[-4, 3, 1], [-3, 4, 1], [-2, 3, 1], [-1, 4, 1], [0, 3, 1], [1, 2, 1], [2, 1, 0], [3, 0, 0]]) {
      fill2x2Disc(top + dy, r, r >= 2 ? 0.9 : 0.3, extra, 5);
    }
    return;
  }

  // ---------- 普通 1×1 树木 ----------
  if (species === 'oak') {
    for (let y = top - 2; y < top; y++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (Math.abs(dx) === 2 && Math.abs(dz) === 2
            && hash2(rootX * 4 + dx, rootZ * 4 + dz * zDirection, seed + y) < 0.5) continue;
          set(dx, y, dz, leafId);
        }
      }
    }
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        set(dx, top, dz, leafId);
        if (dx === 0 || dz === 0) set(dx, top + 1, dz, leafId);
      }
    }
    for (let y = groundY + 1; y < top; y++) set(0, y, 0, logId);
    return;
  }

  if (species === 'birch') {
    for (let y = top - 2; y < top; y++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (Math.abs(dx) === 2 && Math.abs(dz) === 2
            && hash2(rootX * 5 + dx, rootZ * 5 + dz * zDirection, seed + y) < 0.65) continue;
          set(dx, y, dz, leafId);
        }
      }
    }
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        set(dx, top, dz, leafId);
        if (Math.abs(dx) + Math.abs(dz) <= 1) set(dx, top + 1, dz, leafId);
      }
    }
    for (let y = groundY + 1; y < top; y++) set(0, y, 0, logId);
    return;
  }

  if (species === 'poplar') {
    // 杨树：笔直高挑的柱状纺锤形树冠
    const crownStart = groundY + 3;
    for (let y = crownStart; y <= top + 2; y++) {
      const progress = (y - crownStart) / Math.max(1, top + 2 - crownStart);
      const radius = progress < 0.12 || progress > 0.82 ? 1 : 2;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          const manhattan = Math.abs(dx) + Math.abs(dz);
          if (radius === 2 && manhattan > 2) continue;
          if (radius === 1 && progress > 0.9 && manhattan > 1) continue;
          if (radius === 2 && manhattan === 2
            && hash2(rootX * 3 + dx, rootZ * 3 + dz * zDirection, seed + y) < 0.35) continue;
          set(dx, y, dz, leafId);
        }
      }
    }
    set(0, top + 3, 0, leafId);
    for (let y = groundY + 1; y <= top; y++) set(0, y, 0, logId);
    return;
  }

  if (species === 'dark_oak') {
    // 普通深色橡木：粗密宽阔的 1×1 树冠；2×2 巨树见上方 giant 分支
    for (let y = top - 2; y <= top + 1; y++) {
      const r = y === top + 1 ? 2 : 3;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) + Math.abs(dz) > r + 1) continue;
          if (Math.abs(dx) === r && Math.abs(dz) === r
            && hash2(rootX * 7 + dx, rootZ * 7 + dz * zDirection, seed + y) < 0.65) continue;
          set(dx, y, dz, leafId);
        }
      }
    }
    for (let y = groundY + 1; y < top; y++) set(0, y, 0, logId);
    return;
  }

  if (species === 'jungle') {
    // 丛林树：高大笔直树干、宽广多层热带冠层与垂落枝叶
    for (let y = top - 3; y <= top + 1; y++) {
      const r = y <= top - 1 ? 3 : y === top ? 2 : 1;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) === r && Math.abs(dz) === r && r >= 2) {
            if (hash2(rootX * 5 + dx, rootZ * 5 + dz * zDirection, seed + y) < 0.72) continue;
          }
          set(dx, y, dz, leafId);
        }
      }
    }
    // 外缘垂挂树叶（模拟热带雨林藤蔓垂帘）
    for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2]]) {
      const h = hash2(rootX * 7 + dx, rootZ * 7 + dz * zDirection, seed ^ 0x31a9);
      if (h < 0.45) {
        const len = 1 + Math.floor(h * 6);
        for (let k = 1; k <= len; k++) set(dx, top - 3 - k, dz, leafId);
      }
    }
    for (let y = groundY + 1; y < top; y++) set(0, y, 0, logId);
    return;
  }

  if (species === 'acacia') {
    // 金合欢树：热带草原标志性的斜倾树干与扁平伞状树冠
    const dirIdx = Math.floor(hash2(rootX, rootZ, seed ^ 0x5c21) * 4);
    const dirs = [[1, 0], [-1, 0], [0, zDirection], [0, -zDirection]];
    const [leanX, leanZ] = dirs[dirIdx];
    const bendY = groundY + 2 + Math.floor(trunkHeight * 0.45);
    let cx = 0, cz = 0;
    for (let y = groundY + 1; y <= top; y++) {
      if (y >= bendY && y <= bendY + 1) {
        cx += leanX;
        cz += leanZ;
      }
      set(cx, y, cz, logId);
    }
    // 宽扁双层伞盖
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        if (Math.abs(dx) === 3 && Math.abs(dz) === 3) continue;
        if (Math.abs(dx) + Math.abs(dz) > 4
          && hash2(rootX * 5 + dx, rootZ * 5 + dz * zDirection, seed + top) < 0.45) continue;
        set(cx + dx, top, cz + dz, leafId);
      }
    }
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
        set(cx + dx, top + 1, cz + dz, leafId);
      }
    }
    return;
  }

  if (species === 'mangrove') {
    // 红树林：拱形支柱气生根 + 浓密宽叶冠（不支持 2×2 巨树）
    const rootLift = 2;
    const trunkBase = groundY + 1 + rootLift;
    const canopyTop = trunkBase + trunkHeight;
    // 四向拱形红树根扎入泥滩/浅水
    for (const [rx, rz] of [[1, 0], [-1, 0], [0, zDirection], [0, -zDirection]]) {
      set(rx, trunkBase, rz, BLOCK.MANGROVE_ROOTS);
      set(rx * 2, trunkBase - 1, rz * 2, BLOCK.MANGROVE_ROOTS);
      set(rx * 2, trunkBase - 2, rz * 2, BLOCK.MANGROVE_ROOTS);
      set(rx * 2, groundY, rz * 2, BLOCK.MANGROVE_ROOTS, true);
    }
    set(0, groundY + 1, 0, BLOCK.MANGROVE_ROOTS);
    set(0, groundY + 2, 0, BLOCK.MANGROVE_ROOTS);
    for (let y = trunkBase; y < canopyTop; y++) set(0, y, 0, logId);
    for (let y = canopyTop - 2; y <= canopyTop + 1; y++) {
      const r = y === canopyTop + 1 ? 1 : y === canopyTop ? 2 : 3;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) === r && Math.abs(dz) === r && r >= 2) continue;
          if (r === 3 && Math.abs(dx) + Math.abs(dz) >= 5
            && hash2(rootX * 5 + dx, rootZ * 5 + dz * zDirection, seed + y) < 0.5) continue;
          set(dx, y, dz, leafId);
        }
      }
    }
    return;
  }

  if (species === 'spruce') {
    // 云杉树：经典圆锥分层宝塔形针叶冠
    const crownStart = groundY + 3;
    const tip = top + 2;
    for (let y = crownStart; y <= tip; y++) {
      const fromTop = tip - y;
      let r;
      if (fromTop === 0) r = 0;
      else if (fromTop === 1) r = 1;
      else if (fromTop === 2) r = 0;
      else if (fromTop === 3) r = 1;
      else if (fromTop === 4) r = 2;
      else if (fromTop === 5) r = 1;
      else if (fromTop === 6) r = 2;
      else r = (fromTop % 2 === 0) ? 3 : 2;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (r > 0 && Math.abs(dx) === r && Math.abs(dz) === r) continue;
          if (r === 3 && Math.abs(dx) + Math.abs(dz) > 4) continue;
          set(dx, y, dz, leafId);
        }
      }
    }
    for (let y = groundY + 1; y < top + 1; y++) set(0, y, 0, logId);
    return;
  }

  // pine (松树)：高挑裸干 + 顶部平展针叶团簇
  for (let y = groundY + 1; y <= top; y++) set(0, y, 0, logId);
  for (const [dy, r] of [[-2, 2], [-1, 3], [0, 2], [1, 1]]) {
    const y = top + dy;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (r >= 2 && Math.abs(dx) === r && Math.abs(dz) === r) continue;
        if (r === 3 && Math.abs(dx) + Math.abs(dz) > 4) continue;
        set(dx, y, dz, leafId);
      }
    }
  }
  set(0, top + 2, 0, leafId);
}

/** 将一株树落在本区块内的部分写入缓冲区。树冠的形状只依赖树根坐标、树种和种子。 */
export function writeTree(data, bx, bz, wx, groundY, wz, trunkHeight, seed, root = null) {
  const species = root?.species ?? 'oak';
  const def = TREE_SPECIES[species] ?? TREE_SPECIES.oak;
  const logId = def.log;
  const isWood = (id) => id === logId || id === BLOCK.MANGROVE_ROOTS;
  const set = (dx, y, dz, id, groundFill = false) => {
    const x = wx + dx - bx, z = wz + dz - bz;
    if (x < 0 || x >= CHUNK || z < 0 || z >= CHUNK || y < 0 || y >= HEIGHT) return;
    const i = (y * CHUNK + z) * CHUNK + x;
    const cur = data[i];
    if (groundFill) {
      if (cur === BLOCK.AIR || cur === BLOCK.WATER || cur === BLOCK.SNOW_LAYER || isPlantBlock(cur)) {
        data[i] = id;
      }
      return;
    }
    if (isWood(id) || cur === BLOCK.AIR || cur === BLOCK.SNOW_LAYER || isPlantBlock(cur)) data[i] = id;
  };
  emitTreeBlocks(set, wx, groundY, wz, trunkHeight, seed, root);
}

/** 收集一株树的全部方块列表，用于玩家种植树苗后的空间校验与放置。 */
export function buildTreeCells(wx, groundY, wz, trunkHeight, seed, root = null) {
  const species = root?.species ?? 'oak';
  const def = TREE_SPECIES[species] ?? TREE_SPECIES.oak;
  const logId = def.log;
  const isWood = (id) => id === logId || id === BLOCK.MANGROVE_ROOTS;
  const map = new Map();
  const set = (dx, y, dz, id, groundFill = false) => {
    const x = wx + dx, z = wz + dz;
    const key = `${x},${y},${z}`;
    const prev = map.get(key);
    if (!prev || (isWood(id) && !isWood(prev.id))) {
      map.set(key, { x, y, z, id, groundFill });
    }
  };
  emitTreeBlocks(set, wx, groundY, wz, trunkHeight, seed, root);
  return [...map.values()];
}

const GIANT_OFFSETS = [[0, 0], [-1, 0], [0, -1], [-1, -1]];

/**
 * 检测包含 (x, y, z) 的 2×2 同种树苗方阵（除红树外均支持巨型 2×2 树木）。
 * 若四格均为同种树苗且下方均为可种植土壤，返回 2×2 西北角原点 { x, z }，否则返回 null。
 */
export function findGiantSaplingOrigin(world, x, y, z, saplingId) {
  const species = SAPLING_TO_SPECIES[saplingId];
  if (!canSpeciesGrowGiant(species)) return null;
  for (const [ox, oz] of GIANT_OFFSETS) {
    const rx = x + ox, rz = z + oz;
    let ok = true;
    for (let dx = 0; dx <= 1 && ok; dx++) {
      for (let dz = 0; dz <= 1 && ok; dz++) {
        if (world.getBlock(rx + dx, y, rz + dz) !== saplingId
          || !isTreeSoilBlock(world.getBlock(rx + dx, y - 1, rz + dz))) {
          ok = false;
        }
      }
    }
    if (ok) return { x: rx, z: rz };
  }
  return null;
}

/**
 * 让位于 (x, y, z) 的树苗长成对应树种的普通树或 2×2 高大巨树。
 * - 除红树外，若检测到 2×2 四株同种树苗，尝试长成 2×2 高大巨树（空间不足时等待而不退化为单株小树）；
 * - 红树或单株树苗长成普通 1×1 树。
 */
export function growSaplingAt(world, x, y, z, rng = Math.random) {
  const saplingId = world.getBlock(x, y, z);
  if (!isSaplingBlock(saplingId)) return null;
  const species = SAPLING_TO_SPECIES[saplingId];
  const def = TREE_SPECIES[species] ?? TREE_SPECIES.oak;

  const giantOrigin = findGiantSaplingOrigin(world, x, y, z, saplingId);
  const giant = Boolean(giantOrigin);
  const rootX = giant ? giantOrigin.x : x;
  const rootZ = giant ? giantOrigin.z : z;
  if (!giant && !isTreeSoilBlock(world.getBlock(x, y - 1, z))) return null;

  const minTrunk = giant ? def.giantMinTrunk : def.minTrunk;
  const maxTrunk = giant ? def.giantMaxTrunk : def.maxTrunk;
  const trunkHeight = minTrunk + Math.floor(rng() * (maxTrunk - minTrunk + 1));
  const leaves = species === 'poplar' ? pickPoplarLeaves(rng()) : def.leaves;
  const seed = Math.floor(rng() * 0x7fffffff) ^ (rootX * 73856093) ^ (rootZ * 19349663);

  const cells = buildTreeCells(rootX, y - 1, rootZ, trunkHeight, seed, {
    species, giant, leaves, x: rootX, z: rootZ, flipZ: false,
  });

  const isSaplingSlot = (wx, wy, wz) => {
    if (wy !== y) return false;
    if (!giant) return wx === x && wz === z;
    return wx >= rootX && wx <= rootX + 1 && wz >= rootZ && wz <= rootZ + 1;
  };
  const isClear = (cur) => cur === BLOCK.AIR || cur === BLOCK.SNOW_LAYER || isPlantBlock(cur);

  // 空间校验：除树苗自身占格与可选的地面填补格外，必须为空气/薄雪/草本植物
  for (const cell of cells) {
    if (cell.y < 0 || cell.y >= HEIGHT || !world.contains(cell.x, cell.z)) return null;
    if (cell.groundFill) continue;
    const cur = world.getBlock(cell.x, cell.y, cell.z);
    if (isClear(cur)) continue;
    if (isSaplingSlot(cell.x, cell.y, cell.z) && cur === saplingId) continue;
    return null;
  }

  // 清除 2×2 或单株树苗占位（防止金合欢斜干等极端情况遗留树苗）
  if (giant) {
    for (let dx = 0; dx <= 1; dx++) {
      for (let dz = 0; dz <= 1; dz++) {
        world.setBlock(rootX + dx, y, rootZ + dz, BLOCK.AIR);
      }
    }
  } else {
    world.setBlock(x, y, z, BLOCK.AIR);
  }

  for (const cell of cells) {
    if (cell.groundFill) {
      const cur = world.getBlock(cell.x, cell.y, cell.z);
      if (cur !== BLOCK.AIR && cur !== BLOCK.WATER && cur !== BLOCK.SNOW_LAYER && !isPlantBlock(cur)) continue;
    }
    world.setBlock(cell.x, cell.y, cell.z, cell.id);
  }

  return { grown: true, giant, species, leaves, trunkHeight, origin: { x: rootX, y, z: rootZ } };
}
