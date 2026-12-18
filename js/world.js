// ============================================================
// world.js — 区块世界：地形生成、方块存取、网格构建与动态加载
// ============================================================
import * as THREE from 'three';
import { isLeavesBlock, isSaplingBlock } from './block-ids.js';
import {
  BLOCK, BLOCKS, matChunkOpaque, matChunkTrans, matChunkLeaves, TILE_UV,
  LEAF_TILE_INDEX, LEAF_TILE_UV, LEAF_FROND_A_UV, LEAF_FROND_B_UV, LIGHT_OPACITY, LIGHT_EMIT,
} from './blocks.js';
import { getShapeBoxes, getChestPair, mirrorBlockFacing, FACING_DIRS } from './shapes.js';
import { waterCornerHeights, lavaCornerHeights } from './water.js';
import { CHUNK, DEPTH, HEIGHT } from './terrain-common.js';
import { createPlanet, PlanetTerrain } from './planets.js';
import { LegacyTerrain, LEGACY_PLANET } from './legacy-terrain.js';
import { restoreSurface, restoreSurfaceSteps } from './surface-storage.js';
import { nearestSurfacePoint, surfaceBlock, surfacePoint, wrapSurfaceX } from './surface-topology.js';

export { CHUNK, DEPTH, HEIGHT };

/** 会响应随机刻的方块（未成熟作物 / 树苗 / 树叶凋零），用于按 16³ section 统计 */
export function isRandomTickable(id) {
  return id === BLOCK.CROP1 || id === BLOCK.CROP2 || isSaplingBlock(id) || isLeavesBlock(id);
}

// 六个面：方向 / 用哪个贴图 / 烘焙亮度（模拟 MC 的固定面光照）
export const FACES = [
  { dir: [-1, 0, 0], key: 'side',   bright: 0.65, corners: [
    { pos: [0, 1, 0], uv: [0, 1] }, { pos: [0, 0, 0], uv: [0, 0] },
    { pos: [0, 1, 1], uv: [1, 1] }, { pos: [0, 0, 1], uv: [1, 0] } ] },
  { dir: [1, 0, 0], key: 'side',   bright: 0.65, corners: [
    { pos: [1, 1, 1], uv: [0, 1] }, { pos: [1, 0, 1], uv: [0, 0] },
    { pos: [1, 1, 0], uv: [1, 1] }, { pos: [1, 0, 0], uv: [1, 0] } ] },
  { dir: [0, -1, 0], key: 'bottom', bright: 0.5, corners: [
    { pos: [1, 0, 1], uv: [1, 0] }, { pos: [0, 0, 1], uv: [0, 0] },
    { pos: [1, 0, 0], uv: [1, 1] }, { pos: [0, 0, 0], uv: [0, 1] } ] },
  { dir: [0, 1, 0], key: 'top',    bright: 1.0, corners: [
    { pos: [0, 1, 1], uv: [1, 1] }, { pos: [1, 1, 1], uv: [0, 1] },
    { pos: [0, 1, 0], uv: [1, 0] }, { pos: [1, 1, 0], uv: [0, 0] } ] },
  { dir: [0, 0, -1], key: 'side',   bright: 0.82, corners: [
    { pos: [1, 0, 0], uv: [0, 0] }, { pos: [0, 0, 0], uv: [1, 0] },
    { pos: [1, 1, 0], uv: [0, 1] }, { pos: [0, 1, 0], uv: [1, 1] } ] },
  { dir: [0, 0, 1], key: 'side',   bright: 0.82, corners: [
    { pos: [0, 0, 1], uv: [0, 0] }, { pos: [1, 0, 1], uv: [1, 0] },
    { pos: [0, 1, 1], uv: [0, 1] }, { pos: [1, 1, 1], uv: [1, 1] } ] },
];

// 预计算每个面每个顶点的 AO 采样偏移（面外侧相邻的 侧边1/侧边2/角落）
for (const f of FACES) {
  const axes = [];
  for (let i = 0; i < 3; i++) if (f.dir[i] === 0) axes.push(i);
  f.ao = f.corners.map(c => {
    const oa = c.pos[axes[0]] === 1 ? 1 : -1;
    const ob = c.pos[axes[1]] === 1 ? 1 : -1;
    const s1 = [...f.dir]; s1[axes[0]] += oa;               // 侧边邻居1
    const s2 = [...f.dir]; s2[axes[1]] += ob;               // 侧边邻居2
    const co = [...f.dir]; co[axes[0]] += oa; co[axes[1]] += ob; // 角落邻居
    return { s1, s2, co };
  });
}
// AO 等级(0=全遮挡 3=无遮挡) → 亮度系数
const AO_F = [0.5, 0.68, 0.84, 1.0];

/** 把两个相邻图集贴图拼成 32×16 的 UV 区域 */
function spanTileUV(def, key) {
  const pair = def.tiles && def.tiles[key];
  if (!pair) return null;
  const a = TILE_UV[pair[0]], b = TILE_UV[pair[1]];
  if (!a || !b) return null;
  return { u0: a.u0, u1: b.u1, v0: a.v0, v1: a.v1, mid: (a.u1 + b.u0) / 2 };
}

/**
 * 大箱子正面：根据箱子在配对中的左右位置，取 32×16 大贴图的对应一半。
 * 面 UV 本身可能是反向的，这里同时处理镜像，保证接缝连续。
 */
function bigChestFaceUV(def, face, pair, key) {
  const span = spanTileUV(def, key);
  if (!span) return null;
  const srX = face.dir[2], srZ = -face.dir[0]; // 该面观察者的屏幕右方向
  const screenLeft = pair.dx * srX + pair.dz * srZ > 0;
  let leftU = 0, min = Infinity;
  for (const cn of face.corners) {
    const d = cn.pos[0] * srX + cn.pos[2] * srZ;
    if (d < min) { min = d; leftU = cn.uv[0]; }
  }
  const start = screenLeft ? span.u0 : span.mid;
  const end = screenLeft ? span.mid : span.u1;
  return {
    u0: leftU === 0 ? start : end,
    u1: leftU === 0 ? end : start,
    v0: span.v0, v1: span.v1,
  };
}

/**
 * 大箱子顶面：32×16 贴图的宽度方向对齐两只箱子连线方向。
 * 逐顶点计算 UV（而不是整体 u0/u1），这样箱子沿 z 轴并排时顶面纹理会旋转 90°。
 */
function bigChestTopUV(def, face, pair) {
  const span = spanTileUV(def, 'bigTop');
  if (!span) return null;
  const alongX = pair.dx !== 0;
  const selfLow = alongX ? pair.dx > 0 : pair.dz > 0;
  const front = FACING_DIRS[pair.facing];
  const corners = face.corners.map((cn) => {
    const along = (alongX ? cn.pos[0] : cn.pos[2]) + (selfLow ? 0 : 1);
    const across = 0.5 + (cn.pos[0] - 0.5) * front[0] + (cn.pos[2] - 0.5) * front[2];
    return [
      span.u0 + (span.u1 - span.u0) * (along / 2),
      span.v0 + (span.v1 - span.v0) * across,
    ];
  });
  return { corners };
}

class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.data = new Uint8Array(CHUNK * CHUNK * HEIGHT);
    this.rtCounts = new Uint16Array(HEIGHT >> 4); // 每个 16³ section 内可随机刻方块数
    this.skyLight = new Uint8Array(CHUNK * CHUNK * HEIGHT);   // 天空光 0..15
    this.blockLight = new Uint8Array(CHUNK * CHUNK * HEIGHT); // 方块光 0..15
    this.lightReady = false;
    this.maxY = -1;     // 最高的非空气方块，网格只需扫到这一层
    this.meshRevision = 0; // 跨帧网格任务用来检测数据或光照变化
    this.mesh = null;   // 不透明网格
    this.meshT = null;  // 半透明网格（水/玻璃）
    this.meshL = null;  // 镂空高清树叶网格（Alpha Test，保留叶块间层叠面形成纵深）
    this.meshed = false;
  }

  /** 统计各 section 的可随机刻方块数（生成/读档后调用） */
  recountRandomTicks() {
    this.rtCounts.fill(0);
    for (let y = 0; y < HEIGHT; y++) {
      const base = y * CHUNK * CHUNK, sec = y >> 4;
      for (let i = 0; i < CHUNK * CHUNK; i++) {
        if (isRandomTickable(this.data[base + i])) this.rtCounts[sec]++;
      }
    }
  }
}

export class World {
  constructor(scene, seed, renderDist = 4, planet = createPlanet(), surfaceSize = null) {
    if (surfaceSize !== null && (!Number.isSafeInteger(surfaceSize)
      || surfaceSize < 2 * CHUNK || surfaceSize % (2 * CHUNK) !== 0)) {
      throw new RangeError('星球边长须对齐到原点两侧的完整区块');
    }
    this.scene = scene;
    this.seed = seed | 0;
    this.planet = planet ?? LEGACY_PLANET;
    this.terrain = this.planet.type === 'legacy'
      ? new LegacyTerrain(this.seed)
      : new PlanetTerrain(this.seed, this.planet, surfaceSize);
    this.surfaceSize = surfaceSize;
    this.surfaceHalfSize = surfaceSize === null ? Infinity : surfaceSize / 2;
    this.surfaceChunks = surfaceSize === null ? null : surfaceSize / CHUNK;
    this.chunkViewX = this.chunkViewZ = 0;
    this.renderDist = renderDist;
    this.chunks = new Map();
    this.mapColumns = new Map(); // 已探索区块的小地图顶面摘要："cx|cz" -> Uint16Array(256)
    this.edits = new Map(); // 玩家改动（存档用）："cx,cz" -> Map("lx,ly,lz" -> id)
    this.meta = new Map();  // 方块朝向/开关状态："x,y,z" -> 0..15
    this.containers = new Map(); // 箱子/木桶内容："x,y,z" -> 27 格物品数组
    this.signs = new Map();      // 告示牌文字："x,y,z" -> "第一行\n第二行…"
    this.persistentLeaves = new Set(); // 玩家放置的树叶坐标：不参与自然凋零
    this.smoothLighting = true;        // 平滑光照（逐顶点插值 + AO）
    this.lightDirty = new Set();       // 待重新传播光照的区块
    this.meshDirty = new Set();        // 方块或光照变化后待重建网格的区块
    this._lastLightKey = '';           // 光照采样时最近访问的区块缓存
    this._lastLightChunk = null;
  }

  key(cx, cz) {
    const half = this.surfaceHalfSize / CHUNK;
    if (cx >= -half && cx < half && cz >= -half && cz < half) return cx + '|' + cz;
    const address = surfaceBlock(cx, cz, this.surfaceChunks);
    return address.x + '|' + address.z;
  }

  wrapX(x) { return wrapSurfaceX(x, this.surfaceSize); }
  deltaX(x, referenceX) { return this.wrapX(x - referenceX); }
  nearestX(x, referenceX) { return referenceX + this.deltaX(x, referenceX); }
  surfacePoint(x, z) { return surfacePoint(x, z, this.surfaceSize); }
  blockPoint(x, z) { return surfaceBlock(x, z, this.surfaceSize); }
  nearestSurfacePoint(x, z, referenceX, referenceZ) {
    return nearestSurfacePoint(x, z, referenceX, referenceZ, this.surfaceSize);
  }

  blockKey(wx, wy, wz) {
    const half = this.surfaceHalfSize;
    if (wx >= -half && wx < half && wz >= -half && wz < half) return wx + ',' + wy + ',' + wz;
    const address = this.blockPoint(wx, wz);
    return address.x + ',' + wy + ',' + address.z;
  }

  blockIndex(wx, wy, wz) {
    let z = wz & (CHUNK - 1);
    if (this.surfaceSize !== null && (wz < -this.surfaceHalfSize || wz >= this.surfaceHalfSize)
      && Math.floor((wz + this.surfaceHalfSize) / this.surfaceSize) % 2 !== 0) z = CHUNK - 1 - z;
    return (wy * CHUNK + z) * CHUNK + (wx & (CHUNK - 1));
  }

  /** 各区块始终只有一份数据，网格映到玩家附近的同一个球面图幅。 */
  chunkImage(chunk, x = this.chunkViewX, z = this.chunkViewZ) {
    const offset = CHUNK / 2;
    return this.nearestSurfacePoint(chunk.cx * CHUNK + offset, chunk.cz * CHUNK + offset, x, z);
  }

  placeChunkMeshes(chunk, image = this.chunkImage(chunk)) {
    const offset = CHUNK / 2;
    const flip = image.flipZ ? -1 : 1;
    for (const mesh of [chunk.mesh, chunk.meshT, chunk.meshL]) {
      if (!mesh) continue;
      mesh.position.set(image.x - offset, 0, image.z - flip * offset);
      mesh.scale.z = flip;
    }
  }

  setChunkView(x, z) {
    if (x === this.chunkViewX && z === this.chunkViewZ) return;
    const sameChunk = Math.floor(x / CHUNK) === Math.floor(this.chunkViewX / CHUNK)
      && Math.floor(z / CHUNK) === Math.floor(this.chunkViewZ / CHUNK);
    this.chunkViewX = x;
    this.chunkViewZ = z;
    if (this.surfaceSize === null || sameChunk) return;
    for (const chunk of this.chunks.values()) {
      if (chunk.mesh || chunk.meshT || chunk.meshL) this.placeChunkMeshes(chunk);
    }
  }

  removeChunkMeshes(c) {
    if (c.mesh) { this.scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = null; }
    if (c.meshT) { this.scene.remove(c.meshT); c.meshT.geometry.dispose(); c.meshT = null; }
    if (c.meshL) { this.scene.remove(c.meshL); c.meshL.geometry.dispose(); c.meshL = null; }
    c.meshed = false;
  }

  /** 将区块每列的顶面方块与高度压入 256×2 字节摘要，使远距区块释放后小地图仍保留已探索区域。 */
  snapshotMapColumns(key, chunk) {
    const summary = this.mapColumns.get(key) ?? new Uint16Array(CHUNK * CHUNK);
    const { data } = chunk;
    const startY = Math.min(HEIGHT - 1, chunk.maxY >= 0 ? chunk.maxY : HEIGHT - 1);
    for (let col = 0; col < CHUNK * CHUNK; col++) {
      let packed = 0;
      for (let y = startY; y >= 0; y--) {
        const id = data[y * CHUNK * CHUNK + col];
        if (id !== 0) {
          packed = (id & 0xff) | (y << 8);
          break;
        }
      }
      summary[col] = packed;
    }
    this.mapColumns.set(key, summary);
  }

  /** 释放区块的数据、光照和网格缓存，改动与元数据仍保留在世界存档中。 */
  releaseGeneratedChunk(key) {
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    this.snapshotMapColumns(key, chunk);
    this.removeChunkMeshes(chunk);
    this.chunks.delete(key);
    this.lightDirty.delete(key);
    this.meshDirty.delete(key);
    if (this._lastLightKey === key) {
      this._lastLightKey = '';
      this._lastLightChunk = null;
    }
  }

  *disposeSteps() {
    this.onSetBlock = null;
    for (const [key, chunk] of this.chunks) {
      this.removeChunkMeshes(chunk);
      this.chunks.delete(key);
      yield;
    }
    this.mapColumns.clear();
    this.meshDirty.clear();
    this.lightDirty.clear();
    this._lastLightChunk = null;
  }

  dispose() {
    for (const _ of this.disposeSteps()) { /* 同步销毁独立的世界 */ }
  }

  contains(x, z) { return Number.isFinite(x) && Number.isFinite(z); }

  heightAt(x, z) {
    return this.terrain.heightAt(x, z);
  }
  regionAt(x, z) {
    return this.terrain.regionAt(x, z);
  }
  waterColorAt(x, z) {
    return this.terrain.waterColorAt?.(x, z) ?? [0.25, 0.48, 0.88];
  }
  availableRegions() {
    return this.terrain.availableRegions?.() ?? [];
  }
  findNearestRegion(x, z, targetRegion) {
    return this.terrain.findNearestRegion?.(x, z, targetRegion) ?? null;
  }

  /** 在目标坐标计算安全传送落点（避开树干/树叶掩埋，水域落在水面之上） */
  findTeleportLanding(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const h = this.heightAt(ix, iz);
    const waterTop = this.terrain.waterSurfaceAt?.(ix, iz) ?? null;
    const sea = this.planet?.seaLevel ?? -1;
    let y = Math.max(h + 1, waterTop !== null ? waterTop + 1 : sea >= 0 && h < sea ? sea + 1 : h + 1);
    // 生成目标列所在区块后，向上找到脚部与头部两格畅通的位置
    const maxY = HEIGHT - 3;
    while (y < maxY) {
      const b1 = this.getBlock(ix, y, iz);
      const b2 = this.getBlock(ix, y + 1, iz);
      const clear1 = !BLOCKS[b1]?.solid || b1 === BLOCK.SNOW_LAYER;
      const clear2 = !BLOCKS[b2]?.solid || b2 === BLOCK.SNOW_LAYER;
      if (clear1 && clear2) break;
      y++;
    }
    return new THREE.Vector3(ix + 0.5, y + 0.05, iz + 0.5);
  }

  /** 先试登陆区中心，再向外找实际有支撑、且头脚两格畅通的干地。 */
  findSpawn() {
    const origin = this.terrain.spawnColumn();
    for (let r = 0; r <= 32; r += 2) {
      for (let dz = -r; dz <= r; dz += 2) {
        for (let dx = -r; dx <= r; dx += 2) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = origin.x + dx, z = origin.z + dz;
          const h = this.heightAt(x, z);
          if (h < this.planet.seaLevel) continue;
          const ground = this.getBlock(x, h, z);
          if (!BLOCKS[ground].solid || BLOCKS[ground].partial || BLOCKS[ground].cross) continue;
          const above1 = this.getBlock(x, h + 1, z);
          const above2 = this.getBlock(x, h + 2, z);
          if ((above1 === BLOCK.AIR || above1 === BLOCK.SNOW_LAYER) && above2 === BLOCK.AIR) {
            return new THREE.Vector3(x + 0.5, h + 1.01, z + 0.5);
          }
        }
      }
    }
    // 玩家可能填平、挖空或淹没整片登陆区。按当前存档的实际顶面落脚。
    const { x, z } = origin;
    let y = HEIGHT - 1;
    while (y > 0 && this.getBlock(x, y, z) === BLOCK.AIR) y--;
    return new THREE.Vector3(x + 0.5, y + 1.01, z + 0.5);
  }

  ensureChunk(cx, cz) {
    if (!this.contains(cx, cz)) return null;
    const k = this.key(cx, cz);
    let c = this.chunks.get(k);
    if (!c) {
      const address = surfaceBlock(cx, cz, this.surfaceChunks);
      c = new Chunk(address.x, address.z);
      // 先放入 Map：光照传播与网格构建会查询相邻区块
      this.chunks.set(k, c);
      this.generateData(c);
      this.initChunkLight(c);
      this.seedCrossChunkLight(c);
    }
    return c;
  }

  generateData(c) {
    const { cx, cz, data } = c;
    this.terrain.generateChunk(cx, cz, data);

    // 应用存档的方块改动（最后覆盖，优先级最高）
    const em = this.edits.get(this.key(cx, cz));
    if (em) {
      for (const [k, id] of em) {
        const p = k.split(',');
        data[((+p[1]) * CHUNK + (+p[2])) * CHUNK + (+p[0])] = id;
      }
    }

    // 统计各 section 的可随机刻方块，供随机刻跳过空 section
    c.recountRandomTicks();

    // 记录最高非空气层。上层大段空气无需参与网格循环。
    let maxY = -1;
    for (let y = HEIGHT - 1; y >= 0 && maxY < 0; y--) {
      const base = y * CHUNK * CHUNK;
      for (let i = 0; i < CHUNK * CHUNK; i++) {
        if (data[base + i]) { maxY = y; break; }
      }
    }
    c.maxY = maxY;
  }

  getBlock(wx, wy, wz) {
    if (!this.contains(wx, wz)) return BLOCK.AIR;
    if (wy < 0) return BLOCK.BEDROCK;
    if (wy >= HEIGHT) return BLOCK.AIR;
    const c = this.ensureChunk(Math.floor(wx / CHUNK), Math.floor(wz / CHUNK));
    return c.data[this.blockIndex(wx, wy, wz)];
  }

  /** 读取已生成方块，供地表附件按区块逐步恢复。 */
  peekBlock(wx, wy, wz) {
    if (!this.contains(wx, wz) || wy >= HEIGHT) return BLOCK.AIR;
    if (wy < 0) return BLOCK.BEDROCK;
    const c = this._chunkAt(wx, wz);
    return c?.data[this.blockIndex(wx, wy, wz)];
  }

  // ---------- 光照引擎（天空光 + 方块光，逐格 BFS 传播） ----------

  /** 取已生成区块（不触发生成），用于光照采样 */
  _chunkAt(wx, wz) {
    const k = this.key(Math.floor(wx / CHUNK), Math.floor(wz / CHUNK));
    if (k === this._lastLightKey) return this._lastLightChunk;
    const c = this.chunks.get(k);
    if (c) {
      this._lastLightKey = k;
      this._lastLightChunk = c;
    }
    return c || null;
  }

  /** 天空光等级 0..15（世界高度以上视为全亮） */
  getSkyLight(wx, wy, wz) {
    if (wy < 0) return 0;
    if (wy >= HEIGHT) return 15;
    const c = this._chunkAt(wx, wz);
    if (!c || !c.lightReady) return this.contains(wx, wz) ? 0 : 15;
    return c.skyLight[this.blockIndex(wx, wy, wz)];
  }

  /** 方块光等级 0..15（火把等光源） */
  getBlockLight(wx, wy, wz) {
    if (wy < 0 || wy >= HEIGHT) return 0;
    const c = this._chunkAt(wx, wz);
    if (!c || !c.lightReady) return 0;
    return c.blockLight[this.blockIndex(wx, wy, wz)];
  }

  /** 一次查询打包返回天空光/方块光（高 8 位天空光，低 8 位方块光） */
  _lightPair(wx, wy, wz) {
    if (wy < 0) return 0;
    if (wy >= HEIGHT) return 15 << 8;
    const c = this._chunkAt(wx, wz);
    if (!c || !c.lightReady) return this.contains(wx, wz) ? 0 : 15 << 8;
    const i = this.blockIndex(wx, wy, wz);
    return (c.skyLight[i] << 8) | c.blockLight[i];
  }

  /** 初始/重算单个区块的光照（区块内传播；跨区块由 seedCrossChunkLight 接续） */
  initChunkLight(c) {
    const sky = c.skyLight, block = c.blockLight, data = c.data;
    const maxY = Math.min(HEIGHT - 1, c.maxY >= 0 ? c.maxY : HEIGHT - 1);
    const split = (maxY + 1) * CHUNK * CHUNK;
    // 最高非空气层之上全是直射天空光 15，无需逐格填 0 再回扫入队。
    sky.fill(0, 0, split);
    if (split < sky.length) sky.fill(15, split);
    block.fill(0);

    // 1) 直射天空光：从 maxY 向下，树叶/水每格额外衰减 1 级
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        let level = 15;
        for (let y = maxY; y >= 0; y--) {
          const i = (y * CHUNK + z) * CHUNK + x;
          const op = LIGHT_OPACITY[data[i]];
          if (op >= 15) break;
          level = Math.max(0, level - op);
          if (level <= 0) break;
          sky[i] = level;
        }
      }
    }
    // 2) 水平扩散：只把真正存在较暗透明邻居的亮格入队，跳过大片开阔天空。
    const skyQ = [];
    for (let i = 0; i < split; i++) {
      const lv = sky[i];
      if (lv <= 1) continue;
      const x = i & 15, z = (i >> 4) & 15;
      if ((x > 0 && sky[i - 1] < lv - 1 && LIGHT_OPACITY[data[i - 1]] < 15) ||
        (x < 15 && sky[i + 1] < lv - 1 && LIGHT_OPACITY[data[i + 1]] < 15) ||
        (z > 0 && sky[i - 16] < lv - 1 && LIGHT_OPACITY[data[i - 16]] < 15) ||
        (z < 15 && sky[i + 16] < lv - 1 && LIGHT_OPACITY[data[i + 16]] < 15)) {
        skyQ.push(i, lv);
      }
    }
    this._bfsLocal(c, skyQ, sky);

    // 3) 方块光源（火把 / 亮着的红石灯 / 岩浆），仅扫到 maxY
    const blockQ = [];
    for (let i = 0; i < split; i++) {
      const emit = LIGHT_EMIT[data[i]];
      if (emit) {
        block[i] = emit;
        blockQ.push(i, emit);
      }
    }
    this._bfsLocal(c, blockQ, block);
    c.lightReady = true;
    c.meshRevision++;
  }

  /** 区块内 6 方向 BFS；q 为 [局部索引, 等级] 扁平数组 */
  _bfsLocal(c, q, arr) {
    const data = c.data;
    for (let head = 0; head < q.length; head += 2) {
      const i = q[head], level = q[head + 1];
      if (level < arr[i]) continue;
      if (level > arr[i]) arr[i] = level;
      const x = i & 15, z = (i >> 4) & 15, y = i >> 8;
      if (x > 0) this._localStep(q, arr, data, i - 1, level);
      if (x < 15) this._localStep(q, arr, data, i + 1, level);
      if (z > 0) this._localStep(q, arr, data, i - 16, level);
      if (z < 15) this._localStep(q, arr, data, i + 16, level);
      if (y > 0) this._localStep(q, arr, data, i - 256, level);
      if (y < HEIGHT - 1) this._localStep(q, arr, data, i + 256, level);
    }
  }

  _localStep(q, arr, data, ni, level) {
    const op = LIGHT_OPACITY[data[ni]];
    if (op >= 15) return;
    const nl = level - (op || 1);
    if (nl > arr[ni]) {
      arr[ni] = nl;
      q.push(ni, nl);
    }
  }

  /** 收集相邻区块边界上真正能向对方传播的光作为 BFS 种子（只取较亮一侧） */
  _collectBorderSeeds(c, skyQ, blockQ) {
    const bx = c.cx * CHUNK, bz = c.cz * CHUNK;
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nc = this.chunks.get(this.key(c.cx + dx, c.cz + dz));
      if (!nc || !nc.lightReady) continue;
      // 两个区块各自最高非空气层之上全是天空光 15、方块光 0，无需逐层比对。
      const topY = Math.min(HEIGHT - 1, Math.max(c.maxY, nc.maxY) + 1);
      for (let y = 0; y <= topY; y++) {
        for (let t = 0; t < CHUNK; t++) {
          const x = dx === -1 ? 0 : dx === 1 ? CHUNK - 1 : t;
          const z = dz === -1 ? 0 : dz === 1 ? CHUNK - 1 : t;
          const nx = bx + x + dx, nz = bz + z + dz;
          const ci = (y * CHUNK + z) * CHUNK + x;
          const ni = this.blockIndex(nx, y, nz);
          const cs = c.skyLight[ci], cb = c.blockLight[ci];
          const ns = nc.skyLight[ni], nb = nc.blockLight[ni];
          // 只有“高侧 - 一步衰减”仍高于低侧时，跨边界传播才有意义
          const opN = LIGHT_OPACITY[nc.data[ni]] || 1;
          const opC = LIGHT_OPACITY[c.data[ci]] || 1;
          if (cs - opN > ns) {
            skyQ.push(bx + x, y, bz + z, cs);
          } else if (ns - opC > cs) {
            skyQ.push(nx, y, nz, ns);
          }
          if (cb - opN > nb) {
            blockQ.push(bx + x, y, bz + z, cb);
          } else if (nb - opC > cb) {
            blockQ.push(nx, y, nz, nb);
          }
        }
      }
    }
  }

  /** 跨区块的 6 方向 BFS；q 为 [x, y, z, 等级] 扁平数组 */
  _propagateLight(q, kind, changed) {
    const prop = kind === 'sky' ? 'skyLight' : 'blockLight';
    for (let head = 0; head < q.length; head += 4) {
      const wx = q[head], wy = q[head + 1], wz = q[head + 2], level = q[head + 3];
      if (level <= 0 || wy < 0 || wy >= HEIGHT) continue;
      const c = this._chunkAt(wx, wz);
      if (!c || !c.lightReady) continue;
      const i = this.blockIndex(wx, wy, wz);
      const arr = c[prop];
      if (level < arr[i]) continue;
      if (level > arr[i]) {
        arr[i] = level;
        if (changed) changed.add(c);
      }
      this._spreadGlobal(q, prop, changed, wx - 1, wy, wz, level);
      this._spreadGlobal(q, prop, changed, wx + 1, wy, wz, level);
      this._spreadGlobal(q, prop, changed, wx, wy - 1, wz, level);
      this._spreadGlobal(q, prop, changed, wx, wy + 1, wz, level);
      this._spreadGlobal(q, prop, changed, wx, wy, wz - 1, level);
      this._spreadGlobal(q, prop, changed, wx, wy, wz + 1, level);
    }
  }

  _spreadGlobal(q, prop, changed, wx, wy, wz, level) {
    if (wy < 0 || wy >= HEIGHT) return;
    const c = this._chunkAt(wx, wz);
    if (!c || !c.lightReady) return;
    const i = this.blockIndex(wx, wy, wz);
    const op = LIGHT_OPACITY[c.data[i]];
    if (op >= 15) return;
    const nl = level - (op || 1);
    if (nl <= 0) return;
    const arr = c[prop];
    if (nl > arr[i]) {
      arr[i] = nl;
      if (changed) changed.add(c);
      q.push(wx, wy, wz, nl);
    }
  }

  /** 新区块生成后，与相邻区块交换边界光照 */
  seedCrossChunkLight(c) {
    const skyQ = [], blockQ = [];
    this._collectBorderSeeds(c, skyQ, blockQ);
    if (!skyQ.length && !blockQ.length) return;
    const changed = new Set();
    this._propagateLight(skyQ, 'sky', changed);
    this._propagateLight(blockQ, 'block', changed);
    for (const ch of changed) {
      ch.meshRevision++;
      if (ch.meshed) this.meshDirty.add(this.key(ch.cx, ch.cz));
    }
  }

  /** 标记区块光照需要重算（只在光照可能变化时触发） */
  markLightDirty(wx, wy, wz, oldId, newId) {
    const oldOp = LIGHT_OPACITY[oldId] || 0;
    const newOp = LIGHT_OPACITY[newId] || 0;
    const oldEmit = LIGHT_EMIT[oldId] || 0;
    const newEmit = LIGHT_EMIT[newId] || 0;
    if (oldOp === newOp && oldEmit === newEmit) return;

    // 周围完全没有光、也不涉及光源时，挖/放方块不会改变光照，直接跳过
    if (!oldEmit && !newEmit) {
      let lit = this.getSkyLight(wx, wy, wz) > 0 || this.getBlockLight(wx, wy, wz) > 0;
      if (!lit) {
        for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          if (this.getSkyLight(wx + d[0], wy + d[1], wz + d[2]) > 0 ||
            this.getBlockLight(wx + d[0], wy + d[1], wz + d[2]) > 0) {
            lit = true;
            break;
          }
        }
      }
      if (!lit) return;
    }
    this.lightDirty.add(this.key(Math.floor(wx / CHUNK), Math.floor(wz / CHUNK)));
  }

  /** 重算受影响的 3×3 区块光照，并重建真正发生变化的网格 */
  _relightDirty() {
    const dirty = [...this.lightDirty];
    this.lightDirty.clear();
    const region = new Set();
    for (const k of dirty) {
      const p = k.split('|');
      const cx = +p[0], cz = +p[1];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nk = this.key(cx + dx, cz + dz);
          if (this.chunks.has(nk)) region.add(nk);
        }
      }
    }
    // 只给已生成网格的区块拍快照，用于判断是否需要重建
    const before = new Map();
    for (const k of region) {
      const c = this.chunks.get(k);
      if (c.meshed) before.set(k, [c.skyLight.slice(), c.blockLight.slice()]);
    }
    for (const k of region) this.initChunkLight(this.chunks.get(k));

    const skyQ = [], blockQ = [];
    for (const k of region) this._collectBorderSeeds(this.chunks.get(k), skyQ, blockQ);
    const changed = new Set();
    this._propagateLight(skyQ, 'sky', changed);
    this._propagateLight(blockQ, 'block', changed);

    for (const k of region) {
      const snap = before.get(k);
      if (!snap) continue;
      const c = this.chunks.get(k);
      if (!this._sameLight(snap[0], c.skyLight) || !this._sameLight(snap[1], c.blockLight)) {
        this.meshDirty.add(k);
      }
    }
    for (const ch of changed) {
      const k = this.key(ch.cx, ch.cz);
      if (region.has(k)) continue;
      ch.meshRevision++;
      if (ch.meshed) this.meshDirty.add(k);
    }
  }

  _sameLight(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /** 每帧调用：处理待更新的光照，并最多重建 1 个网格（避免单帧卡顿） */
  flushLight() {
    if (this.lightDirty.size) this._relightDirty();
    if (!this.meshDirty.size) return;
    const keys = [...this.meshDirty];
    this.meshDirty.clear();
    let built = 0;
    for (const k of keys) {
      const c = this.chunks.get(k);
      if (!c || !c.meshed) continue;
      if (built >= 1) { this.meshDirty.add(k); continue; }
      this.buildMesh(c);
      built++;
    }
  }

  /** 切换平滑光照：保留旧网格渐进重建，避免画面瞬间空洞 */
  setSmoothLighting(v) {
    if (this.smoothLighting === v) return;
    this.smoothLighting = v;
    for (const c of this.chunks.values()) {
      if (c.mesh || c.meshT || c.meshL) c.meshed = false;
    }
  }

  /** 是否为不透明遮挡方块（用于 AO；透明方块如水/玻璃不投影） */
  isOccluder(wx, wy, wz) {
    return !BLOCKS[this.getBlock(wx, wy, wz)].transparent;
  }

  /** 导出方块改动（存档用） */
  serializeEdits() {
    const out = {};
    for (const [ck, m] of this.edits) {
      const o = {};
      for (const [k, id] of m) o[k] = id;
      out[ck] = o;
    }
    return out;
  }

  /** 导入方块改动（读档用，须在 buildInitial 之前调用） */
  loadEdits(obj) {
    restoreSurface(this, { edits: obj });
  }

  /** 新世界的存档可以分帧装入，再开始区块预热。 */
  restoreSteps(surface) {
    return restoreSurfaceSteps(this, surface);
  }

  // ---------- 方块状态（朝向 / 门开关 / 上下半格） ----------
  getMeta(wx, wy, wz) {
    const half = this.surfaceHalfSize;
    if (wx >= -half && wx < half && wz >= -half && wz < half) return this.meta.get(wx + ',' + wy + ',' + wz) || 0;
    const { x, z, flipZ } = this.blockPoint(wx, wz);
    const meta = this.meta.get(x + ',' + wy + ',' + z) || 0;
    if (!flipZ) return meta;
    return mirrorBlockFacing(this.getBlock(x, wy, z), meta);
  }

  setMeta(wx, wy, wz, meta) {
    if (!this.contains(wx, wz)) return;
    const { x, z, flipZ } = this.blockPoint(wx, wz);
    const k = x + ',' + wy + ',' + z;
    if (flipZ) meta = mirrorBlockFacing(this.getBlock(x, wy, z), meta);
    if (meta) this.meta.set(k, meta & 15);
    else this.meta.delete(k);
    this.markCellMeshDirty(x, z);
  }

  serializeMeta() {
    const out = {};
    for (const [k, v] of this.meta) {
      const p = k.split(',');
      const ck = Math.floor(Number(p[0]) / CHUNK) + '|' + Math.floor(Number(p[2]) / CHUNK);
      if (!out[ck]) out[ck] = {};
      out[ck][(p[0] & 15) + ',' + p[1] + ',' + (p[2] & 15)] = v;
    }
    return out;
  }

  loadMeta(obj) {
    restoreSurface(this, { meta: obj });
  }

  // ---------- 容器（箱子 / 木桶） ----------
  getContainer(wx, wy, wz, create = true) {
    const k = this.blockKey(wx, wy, wz);
    let arr = this.containers.get(k);
    if (!arr && create) {
      arr = new Array(27).fill(null);
      this.containers.set(k, arr);
    }
    return arr || null;
  }

  takeContainer(wx, wy, wz) {
    const k = this.blockKey(wx, wy, wz);
    const arr = this.containers.get(k) || null;
    this.containers.delete(k);
    return arr;
  }

  serializeContainers() {
    const out = {};
    for (const [k, arr] of this.containers) {
      if (!arr || !arr.some(Boolean)) continue;
      out[k] = arr.map(s => (s && s.count > 0 ? { id: s.id, count: s.count, ...(s.dur !== undefined ? { dur: s.dur } : {}) } : null));
    }
    return out;
  }

  loadContainers(obj) {
    restoreSurface(this, { containers: obj });
  }

  // ---------- 告示牌文字 ----------
  getSign(wx, wy, wz) {
    return this.signs.get(this.blockKey(wx, wy, wz)) || '';
  }

  setSign(wx, wy, wz, text) {
    const k = this.blockKey(wx, wy, wz);
    if (text) this.signs.set(k, text);
    else this.signs.delete(k);
  }

  takeSign(wx, wy, wz) {
    const k = this.blockKey(wx, wy, wz);
    const t = this.signs.get(k) || '';
    this.signs.delete(k);
    return t;
  }

  serializeSigns() {
    const out = {};
    for (const [k, v] of this.signs) if (v) out[k] = v;
    return out;
  }

  loadSigns(obj) {
    restoreSurface(this, { signs: obj });
  }

  /** 玩家放置的树叶不会自然凋零（原版 persistent 行为） */
  serializePersistentLeaves() {
    return [...this.persistentLeaves];
  }

  loadPersistentLeaves(arr) {
    restoreSurface(this, { persistentLeaves: arr });
  }

  /** persistent=true 仅对树叶有意义：标记为玩家放置，不参与凋零 */
  setBlock(wx, wy, wz, id, persistent = false, meta) {
    if (wy < 0 || wy >= HEIGHT || !this.contains(wx, wz)) return false;
    const { x, z, flipZ } = this.blockPoint(wx, wz);
    wx = x;
    wz = z;
    if (flipZ && meta !== undefined) meta = mirrorBlockFacing(id, meta);
    const cx = Math.floor(wx / CHUNK), cz = Math.floor(wz / CHUNK);
    const c = this.ensureChunk(cx, cz);
    const i = (wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15);
    const old = c.data[i];
    c.data[i] = id;
    if (id && wy > c.maxY) c.maxY = wy;
    // 方块状态：显式传入则写入，否则清除旧状态（避免残留门/箱子朝向）
    const mk = wx + ',' + wy + ',' + wz;
    if (meta !== undefined) this.meta.set(mk, meta & 15);
    else this.meta.delete(mk);
    // 玩家放置的树叶标记为 persistent；被破坏/替换时清除标记
    if (isLeavesBlock(old) && (!isLeavesBlock(id) || !persistent)) this.persistentLeaves.delete(mk);
    if (isLeavesBlock(id) && persistent) this.persistentLeaves.add(mk);
    // 维护 section 随机刻计数：空 section 可被随机刻直接跳过
    const wasRT = isRandomTickable(old), isRT = isRandomTickable(id);
    if (wasRT !== isRT) c.rtCounts[wy >> 4] += isRT ? 1 : -1;
    // 光照更新（延迟到下一帧统一传播，避免连片放置时重复重算）
    this.markLightDirty(wx, wy, wz, old, id);
    // 记录改动（存档用）
    const ek = this.key(cx, cz);
    let em = this.edits.get(ek);
    if (!em) { em = new Map(); this.edits.set(ek, em); }
    em.set((wx & 15) + ',' + wy + ',' + (wz & 15), id);
    // 网格重建延迟到本帧 flushLight，避免与光照更新重复重建
    this.markCellMeshDirty(wx, wz);
    // 方块更新钩子（沙子坠落 / 水流扩散等由 main 注册）
    if (this.onSetBlock) this.onSetBlock(wx, wy, wz, id, old);
    return true;
  }

  markMeshDirty(cx, cz) {
    const key = this.key(cx, cz);
    const c = this.chunks.get(key);
    if (!c) return;
    c.meshRevision++;
    if (c.meshed) this.meshDirty.add(key);
  }

  markCellMeshDirty(x, z) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const lx = x & (CHUNK - 1), lz = z & (CHUNK - 1);
    const dx = lx === 0 ? -1 : lx === CHUNK - 1 ? 1 : 0;
    const dz = lz === 0 ? -1 : lz === CHUNK - 1 ? 1 : 0;
    this.markMeshDirty(cx, cz);
    if (dx) this.markMeshDirty(cx + dx, cz);
    if (dz) this.markMeshDirty(cx, cz + dz);
    if (dx && dz) this.markMeshDirty(cx + dx, cz + dz);
  }

  /** 为区块构建网格（不透明 + 半透明两套），带面剔除、AO 和动态光照 */
  buildMesh(c) {
    this.removeChunkMeshes(c);
    this.buildMeshSteps(c, HEIGHT + 1).next();
  }

  *buildMeshSteps(c, layersPerStep = 4) {
    const oPos = [], oUV = [], oCol = [], oSky = [], oBlk = [], oInd = [];
    const tPos = [], tUV = [], tCol = [], tSky = [], tBlk = [], tInd = [];
    const lPos = [], lUV = [], lCol = [], lSkyBuf = [], lBlkBuf = [], lInd = [], lShell = [];
    const bx = c.cx * CHUNK, bz = c.cz * CHUNK;
    const data = c.data;
    const smooth = this.smoothLighting;

    // 网格的邻块读取都落在 3×3 数据环内：缓存区块引用后直接读数组，
    // 避免每个面都走 ensureChunk 和世界坐标字符串键。
    const halo = new Array(9);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        halo[(dz + 1) * 3 + dx + 1] = this.chunks.get(this.key(c.cx + dx, c.cz + dz)) ?? null;
      }
    }
    const meshChunk = (wx, wz) => {
      const ox = (wx - bx) >> 4, oz = (wz - bz) >> 4;
      if (ox < -1 || ox > 1 || oz < -1 || oz > 1) return undefined;
      return halo[(oz + 1) * 3 + ox + 1];
    };
    const meshBlock = (wx, wy, wz) => {
      if (wy < 0) return BLOCK.BEDROCK;
      if (wy >= HEIGHT) return BLOCK.AIR;
      const mc = meshChunk(wx, wz);
      if (!mc) return this.getBlock(wx, wy, wz);
      return mc.data[this.blockIndex(wx, wy, wz)];
    };
    const meshOccluder = (wx, wy, wz) => !BLOCKS[meshBlock(wx, wy, wz)].transparent;
    const meshLight = (wx, wy, wz) => {
      if (wy < 0) return 0;
      if (wy >= HEIGHT) return 15 << 8;
      const mc = meshChunk(wx, wz);
      if (!mc || !mc.lightReady) return this.contains(wx, wz) ? 0 : 15 << 8;
      const i = this.blockIndex(wx, wy, wz);
      return (mc.skyLight[i] << 8) | mc.blockLight[i];
    };

    const maxY = Math.min(HEIGHT - 1, c.maxY);
    // 只有实心不透明且非树叶的邻居才会完全挡住面：树叶带镂空，
    // 因此树叶与树叶之间、实心方块贴邻树叶的面都要保留。
    const cullsFace = (id) => {
      const d = BLOCKS[id];
      return !d.transparent && !d.foliage;
    };
    const isInteriorBlock = (id, y, z, x) => {
      if (y <= 0 || y >= maxY || x <= 0 || x >= 15 || z <= 0 || z >= 15) return false;
      const idx = (y * CHUNK + z) * CHUNK + x;
      return cullsFace(data[idx - 1]) && cullsFace(data[idx + 1])
        && cullsFace(data[idx - 16]) && cullsFace(data[idx + 16])
        && cullsFace(data[idx - 256]) && cullsFace(data[idx + 256]);
    };
    const aoArr = [3, 3, 3, 3];
    const lSkyArr = [0.5, 0.5, 0.5, 0.5];
    const lBlkArr = [0, 0, 0, 0];
    for (let y = 0; y <= maxY; y++) {
      for (let z = 0; z < CHUNK; z++) {
        for (let x = 0; x < CHUNK; x++) {
          const id = data[(y * CHUNK + z) * CHUNK + x];
          if (!id) continue;
          const def = BLOCKS[id];
          if (!def.transparent && !def.shape && !def.cross && isInteriorBlock(id, y, z, x)) continue;
          const wx = bx + x, wz = bz + z;

          // 交叉面渲染（作物 / 花草 / 火把）
          if (def.cross) {
            const tile = TILE_UV[def.tiles.side];
            const hh = def.crossHeight || 1;
            const ci = (y * CHUNK + z) * CHUNK + x;
            const ls = c.skyLight[ci] / 15;
            const lb = c.blockLight[ci] / 15;
            const pushQuad = (ax, az, bx2, bz2) => {
              const n = tPos.length / 3;
              tPos.push(
                x + ax, y + hh, z + az, x + ax, y, z + az,
                x + bx2, y + hh, z + bz2, x + bx2, y, z + bz2);
              tUV.push(tile.u0, tile.v1, tile.u0, tile.v0, tile.u1, tile.v1, tile.u1, tile.v0);
              tCol.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
              tSky.push(ls, ls, ls, ls);
              tBlk.push(lb, lb, lb, lb);
              tInd.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
            };
            pushQuad(0.12, 0.12, 0.88, 0.88);
            pushQuad(0.12, 0.88, 0.88, 0.12);
            continue;
          }

          // 非整方块（台阶/楼梯/栅栏/门/箱子/告示牌…）
          if (def.shape) {
            const meta = this.getMeta(wx, y, wz);
            const chestPair = def.shape === 'chest' ? getChestPair(this, wx, y, wz) : null;
            const boxes = getShapeBoxes(id, meta, this, wx, y, wz);
            if (!boxes) continue;
            const ci = (y * CHUNK + z) * CHUNK + x;
            const ls = c.skyLight[ci] / 15;
            const lb = c.blockLight[ci] / 15;
            const pos = oPos, uv = oUV, col = oCol, skyArr = oSky, blkArr = oBlk, ind = oInd;
            const front = FACING_DIRS[meta & 3];
            for (const box of boxes) {
              for (let fi = 0; fi < FACES.length; fi++) {
                if (box.skip && box.skip.includes(fi)) continue;
                const f = FACES[fi];
                // 只在与完整不透明方块贴合时剔除；非整方块之间保留面
                const onBoundary =
                  (f.dir[0] === -1 && box.x0 <= 1e-6) ||
                  (f.dir[0] === 1 && box.x1 >= 1 - 1e-6) ||
                  (f.dir[1] === -1 && box.y0 <= 1e-6) ||
                  (f.dir[1] === 1 && box.y1 >= 1 + 1e-6) ||
                  (f.dir[2] === -1 && box.z0 <= 1e-6) ||
                  (f.dir[2] === 1 && box.z1 >= 1 - 1e-6);
                if (onBoundary) {
                  const nb = meshBlock(wx + f.dir[0], y + f.dir[1], wz + f.dir[2]);
                  const nd = BLOCKS[nb];
                  if (nb !== BLOCK.AIR && nd && !nd.transparent && !nd.foliage) continue;
                  // 相邻顶层雪之间剔除被更高/等高雪层完全遮住的水平侧面
                  if (def.shape === 'snowLayer' && f.dir[1] === 0 && nb === BLOCK.SNOW_LAYER) {
                    if ((this.getMeta(wx + f.dir[0], y, wz + f.dir[2]) & 7) >= (meta & 7)) continue;
                  }
                }
                let tileIndex = -1, tileOverride = null;
                if (box.tile) {
                  tileIndex = def.tiles[box.tile];
                  if (tileIndex === undefined) tileIndex = def.tiles.side;
                } else if (def.shape === 'chest' && f.key === 'side') {
                  if (f.dir[0] === front[0] && f.dir[2] === front[2]) {
                    tileOverride = chestPair ? bigChestFaceUV(def, f, chestPair, 'bigFront') : null;
                    if (!tileOverride) tileIndex = def.tiles.front;
                  } else if (f.dir[0] === -front[0] && f.dir[2] === -front[2]) {
                    tileOverride = chestPair ? bigChestFaceUV(def, f, chestPair, 'bigBack') : null;
                    if (!tileOverride) tileIndex = def.tiles.side;
                  } else {
                    tileIndex = def.tiles.side;
                  }
                } else if (def.shape === 'chest' && f.key === 'top' && chestPair) {
                  tileOverride = bigChestTopUV(def, f, chestPair);
                  if (!tileOverride) tileIndex = def.tiles.top;
                } else {
                  tileIndex = def.tiles[f.key];
                  if (tileIndex === undefined) tileIndex = def.tiles.side;
                }
                const tile = tileOverride || TILE_UV[tileIndex];
                const n = pos.length / 3;
                for (let ci = 0; ci < f.corners.length; ci++) {
                  const cn = f.corners[ci];
                  pos.push(
                    x + box.x0 + (box.x1 - box.x0) * cn.pos[0],
                    y + box.y0 + (box.y1 - box.y0) * cn.pos[1],
                    z + box.z0 + (box.z1 - box.z0) * cn.pos[2]);
                  if (tile.corners) uv.push(tile.corners[ci][0], tile.corners[ci][1]);
                  else {
                    uv.push(tile.u0 + (tile.u1 - tile.u0) * cn.uv[0],
                      tile.v0 + (tile.v1 - tile.v0) * cn.uv[1]);
                  }
                  const v = f.bright;
                  col.push(v, v, v);
                  skyArr.push(ls);
                  blkArr.push(lb);
                }
                ind.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
              }
            }
            continue;
          }

          let wcorners = null;
          const isLava = id === BLOCK.LAVA;
          const isFoliage = Boolean(def.foliage);
          const useTrans = def.transparent && !isLava;
          const leafSlot = isFoliage ? (LEAF_TILE_INDEX[id] ?? 0) : 0;
          const leafTile = isFoliage ? LEAF_TILE_UV[leafSlot] : null;
          let leafTintR = 1, leafTintG = 1, leafTintB = 1;
          let leafHash = 0;
          let leafExposed = false;
          let leafSolidBelow = false;
          let leafMaxSky = 0;
          let leafMaxBlk = 0;
          if (isFoliage) {
            // 仅保留柔和微弱的逐格叶色呼吸感，不旋转 UV 以确保相邻方块纹理平滑衔接
            leafHash = (((wx * 374761393) ^ (y * 668265263) ^ (wz * 2147483647)) >>> 0);
            const shadeVar = 0.95 + ((leafHash & 255) / 255) * 0.10;
            const warmVar = (((leafHash >> 8) & 255) / 255 - 0.5) * 0.04;
            leafTintR = shadeVar * (1 + warmVar);
            leafTintG = shadeVar * (1 + warmVar * 0.35);
            leafTintB = shadeVar * (1 - warmVar * 0.7);
          }
          for (const f of FACES) {
            const nb = meshBlock(wx + f.dir[0], y + f.dir[1], wz + f.dir[2]);
            // 树叶外壳标记：贴着另一块树叶的面不参与阴影外壳投影，避免叶洞被内层叠实
            let leafShell = 1;
            if (nb !== BLOCK.AIR) {
              const nd = BLOCKS[nb];
              // 被实心不透明方块挡住时剔除；树叶采用双面材质，相邻两块树叶之间只保留正向一面，
              // 既避免双面 Z-fighting，又能透过镂空孔洞看到内部层叠枝叶。
              if (!nd.transparent && !nd.foliage) {
                if (isFoliage && f.dir[1] === -1) leafSolidBelow = true;
                continue;
              }
              if (!isFoliage && nb === id) continue; // 同类透明方块（水/玻璃）内部面剔除
              if (isFoliage && nd.foliage) {
                if (f.dir[0] + f.dir[1] + f.dir[2] < 0) continue;
                leafShell = 0;
              } else if (isFoliage) {
                leafExposed = true;
              }
            } else if (isFoliage) {
              leafExposed = true;
            }
            const tile = isFoliage ? leafTile : TILE_UV[def.tiles[f.key]];
            const pos = isFoliage ? lPos : (useTrans ? tPos : oPos);
            const uv = isFoliage ? lUV : (useTrans ? tUV : oUV);
            const col = isFoliage ? lCol : (useTrans ? tCol : oCol);
            const lsArr = isFoliage ? lSkyBuf : (useTrans ? tSky : oSky);
            const lbArr = isFoliage ? lBlkBuf : (useTrans ? tBlk : oBlk);
            const ind = isFoliage ? lInd : (useTrans ? tInd : oInd);

            // 面外侧格子的光照（天空光 / 方块光）
            const front = meshLight(wx + f.dir[0], y + f.dir[1], wz + f.dir[2]);
            const frontSky = front >> 8, frontBlk = front & 255;
            if (isFoliage && leafShell) {
              if (frontSky > leafMaxSky) leafMaxSky = frontSky;
              if (frontBlk > leafMaxBlk) leafMaxBlk = frontBlk;
            }

            const ao = aoArr;
            const lSky = lSkyArr;
            const lBlk = lBlkArr;
            ao[0] = ao[1] = ao[2] = ao[3] = 3;
            lSky[0] = lSky[1] = lSky[2] = lSky[3] = 0.5;
            lBlk[0] = lBlk[1] = lBlk[2] = lBlk[3] = 0;
            if (smooth) {
              // 平滑光照：每个顶点由相邻 3 个遮挡方块决定 AO；光照取 4 格平均
              for (let ci = 0; ci < 4; ci++) {
                const a = f.ao[ci];
                const s1 = meshOccluder(wx + a.s1[0], y + a.s1[1], wz + a.s1[2]);
                const s2 = meshOccluder(wx + a.s2[0], y + a.s2[1], wz + a.s2[2]);
                const co = meshOccluder(wx + a.co[0], y + a.co[1], wz + a.co[2]);
                ao[ci] = (s1 && s2) ? 0 : 3 - (s1 + s2 + co);
                let skySum = frontSky, blkSum = frontBlk;
                if (!s1) {
                  const lp = meshLight(wx + a.s1[0], y + a.s1[1], wz + a.s1[2]);
                  skySum += lp >> 8; blkSum += lp & 255;
                }
                if (!s2) {
                  const lp = meshLight(wx + a.s2[0], y + a.s2[1], wz + a.s2[2]);
                  skySum += lp >> 8; blkSum += lp & 255;
                }
                if (!co) {
                  const lp = meshLight(wx + a.co[0], y + a.co[1], wz + a.co[2]);
                  skySum += lp >> 8; blkSum += lp & 255;
                }
                lSky[ci] = skySum / 60;
                lBlk[ci] = blkSum / 60;
              }
            } else {
              // 平面光照：整个面共用面外一格的光照，不做 AO
              const s = frontSky / 15, b = frontBlk / 15;
              for (let ci = 0; ci < 4; ci++) {
                lSky[ci] = s;
                lBlk[ci] = b;
              }
            }

            if ((id === BLOCK.WATER || isLava) && !wcorners) {
              wcorners = isLava
                ? lavaCornerHeights(this, wx, y, wz)
                : waterCornerHeights(this, wx, y, wz);
            }
            const waterTint = id === BLOCK.WATER ? this.waterColorAt(wx, wz) : null;
            const n = pos.length / 3;
            for (let ci = 0; ci < 4; ci++) {
              const cn = f.corners[ci];
              let vy = y + cn.pos[1];
              if (wcorners && cn.pos[1] === 1) {
                // 流体顶面四角高度平滑，避免相邻等级之间出现缝隙/台阶感
                vy = y + wcorners[cn.pos[2] * 2 + cn.pos[0]];
              }
              pos.push(x + cn.pos[0], vy, z + cn.pos[2]);
              uv.push(tile.u0 + (tile.u1 - tile.u0) * cn.uv[0],
                tile.v0 + (tile.v1 - tile.v0) * cn.uv[1]);
              // 树叶各向明暗更柔和，避免生硬方盒阴影
              const faceBright = isFoliage ? (0.78 + f.bright * 0.22) : f.bright;
              const v = isLava ? 1 : faceBright * (smooth ? AO_F[ao[ci]] : 1);
              if (waterTint) col.push(v * waterTint[0], v * waterTint[1], v * waterTint[2]);
              else if (isFoliage) col.push(v * leafTintR, v * leafTintG, v * leafTintB);
              else col.push(v, v, v);
              lsArr.push(lSky[ci]);
              lbArr.push(isLava ? 1 : lBlk[ci]);
              if (isFoliage) lShell.push(leafShell);
            }
            // AO 各向异性修正：必要时翻转四边形对角线
            if (ao[0] + ao[3] > ao[1] + ao[2]) {
              ind.push(n, n + 1, n + 3, n, n + 3, n + 2);
            } else {
              ind.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
            }
          }

          // Better Leaves 风格蓬松交叉叶簇：仅对暴露在外的树叶方块生成两张对角伸出叶片
          if (isFoliage && leafExposed) {
            const frondA = LEAF_FROND_A_UV[leafSlot];
            const frondB = LEAF_FROND_B_UV[leafSlot];
            const ci = (y * CHUNK + z) * CHUNK + x;
            const fSky = Math.max(leafMaxSky, c.skyLight[ci]) / 15;
            const fBlk = Math.max(leafMaxBlk, c.blockLight[ci]) / 15;
            const yTop = y + 1.3125;
            const yBot = leafSolidBelow ? y : (y - 0.1875);
            const cx = x + 0.5;
            const cz = z + 0.5;
            // 逐格微调偏航角（±10°）与水平翻转，让整片树冠蓬松自然不重复
            const yawJitter = (((leafHash >> 16) & 255) / 255 - 0.5) * 0.34;
            const flipA = ((leafHash >> 24) & 1) !== 0;
            const flipB = ((leafHash >> 25) & 1) !== 0;
            const tiltSign = ((leafHash >> 26) & 1) ? 1 : -1;
            const pushFrond = (angle, frondUV, flipU, tiltAmt, brightTop, brightBot) => {
              const ca = Math.cos(angle);
              const sa = Math.sin(angle);
              const px = -sa * tiltAmt;
              const pz = ca * tiltAmt;
              // 宽 2.0 格（32px @ 16px/格），沿对角线伸出方块四周约 3.3 像素
              const ax = cx - ca;
              const az = cz - sa;
              const bx2 = cx + ca;
              const bz2 = cz + sa;
              const uL = flipU ? frondUV.u1 : frondUV.u0;
              const uR = flipU ? frondUV.u0 : frondUV.u1;
              const vB = leafSolidBelow ? frondUV.vBotFloor : frondUV.vBotAir;
              const vT = frondUV.vTop;
              const n = lPos.length / 3;
              lPos.push(
                ax + px, yTop, az + pz,
                ax - px, yBot, az - pz,
                bx2 + px, yTop, bz2 + pz,
                bx2 - px, yBot, bz2 - pz,
              );
              lUV.push(uL, vT, uL, vB, uR, vT, uR, vB);
              const rt = brightTop * leafTintR, gt = brightTop * leafTintG, bt = brightTop * leafTintB;
              const rb = brightBot * leafTintR, gb = brightBot * leafTintG, bb = brightBot * leafTintB;
              lCol.push(rt, gt, bt, rb, gb, bb, rt, gt, bt, rb, gb, bb);
              lSkyBuf.push(fSky, fSky, fSky, fSky);
              lBlkBuf.push(fBlk, fBlk, fBlk, fBlk);
              lShell.push(1, 1, 1, 1);
              lInd.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
            };
            pushFrond(Math.PI * 0.25 + yawJitter, frondA, flipA, 0.08 * tiltSign, 0.98, 0.84);
            pushFrond(Math.PI * 0.75 + yawJitter, frondB, flipB, -0.08 * tiltSign, 0.96, 0.82);
          }
        }
      }
      if ((y + 1) % layersPerStep === 0) yield;
    }

    // 区块完成后再替换当前网格，跨帧准备时旧网格仍然可见。
    this.removeChunkMeshes(c);
    if (oInd.length) c.mesh = this._makeMesh(oPos, oUV, oCol, oSky, oBlk, oInd, matChunkOpaque, bx, bz);
    if (tInd.length) c.meshT = this._makeMesh(tPos, tUV, tCol, tSky, tBlk, tInd, matChunkTrans, bx, bz);
    if (lInd.length) {
      c.meshL = this._makeMesh(lPos, lUV, lCol, lSkyBuf, lBlkBuf, lInd, matChunkLeaves, bx, bz);
      c.meshL.geometry.setAttribute('aShell', new THREE.Float32BufferAttribute(lShell, 1));
    }
    if (this.surfaceSize !== null) this.placeChunkMeshes(c);
    c.meshed = true;
  }

  _makeMesh(pos, uv, col, sky, blk, ind, mat, bx, bz) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this._makeNormals(pos, ind), 3));
    geo.setAttribute('aLightSky', new THREE.Float32BufferAttribute(sky, 1));
    geo.setAttribute('aLightBlock', new THREE.Float32BufferAttribute(blk, 1));
    geo.setIndex(ind);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(bx, 0, bz);
    this.scene.add(mesh);
    return mesh;
  }

  /** 区块顶点按面分组存放，用面绕序直接求平直法线（太阳方向光照与阴影偏移用）。 */
  _makeNormals(pos, ind) {
    const normals = new Float32Array(pos.length);
    for (let i = 0; i < ind.length; i += 3) {
      const a = ind[i] * 3, b = ind[i + 1] * 3, c = ind[i + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
      normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
      normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
    }
    for (let i = 0; i < normals.length; i += 3) {
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (length > 1e-12) {
        normals[i] /= length; normals[i + 1] /= length; normals[i + 2] /= length;
      } else {
        normals[i] = 0; normals[i + 1] = 1; normals[i + 2] = 0;
      }
    }
    return normals;
  }

  /** 开局同步构建出生点附近区块，防止掉落虚空 */
  buildInitial(px, pz) {
    this.setChunkView(px, pz);
    const pcx = Math.floor(px / CHUNK), pcz = Math.floor(pz / CHUNK);
    const seen = new Set();
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const key = this.key(pcx + dx, pcz + dz);
        if (seen.has(key)) continue;
        seen.add(key);
        const c = this.ensureChunk(pcx + dx, pcz + dz);
        if (c) this.buildMesh(c);
      }
  }

  /** 每帧调用：按玩家位置加载/卸载区块（每帧最多构建2个，按距离排序） */
  update(px, pz, preloader = null, budgetMs) {
    this.setChunkView(px, pz);
    if (!preloader) this.flushLight();
    else if (this.lightDirty.size) this._relightDirty();
    const pcx = Math.floor(px / CHUNK), pcz = Math.floor(pz / CHUNK);
    const R = this.renderDist;

    // 卸载远处网格；更远的区块分帧回收体素与光照缓存（改动仍在 edits 中保留），防止大星球环球飞行内存累积
    const keepDataRadius = Math.max(R + 12, 20);
    let evicted = 0;
    for (const [key, c] of this.chunks) {
      const image = this.surfaceSize !== null ? this.chunkImage(c, px, pz) : null;
      const cx = image ? Math.floor(image.x / CHUNK) : c.cx;
      const cz = image ? Math.floor(image.z / CHUNK) : c.cz;
      const dist = Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz));
      if (dist > R + 1 && (c.mesh || c.meshT || c.meshL)) {
        this.removeChunkMeshes(c);
      }
      if (evicted < 4 && dist > keepDataRadius && !preloader?.mesh?.halo.some(item => item.chunk === c)) {
        this.releaseGeneratedChunk(key);
        evicted++;
      }
    }

    if (preloader) return preloader.step(px, pz, budgetMs, R);

    // 收集待构建区块：基于时间预算（最多 8ms，至少构建 1 个，上限 6 个）动态吞吐，
    // 兼顾近距快速铺开与高视距下不卡顿。
    const need = new Map();
    for (let dz = -R; dz <= R; dz++)
      for (let dx = -R; dx <= R; dx++) {
        const cx = pcx + dx, cz = pcz + dz;
        if (!this.contains(cx * CHUNK, cz * CHUNK)) continue;
        const key = this.key(cx, cz);
        const c = this.chunks.get(key);
        const d = dx * dx + dz * dz;
        if ((!c || !c.meshed) && (!need.has(key) || d < need.get(key).d)) need.set(key, { cx, cz, d });
      }
    if (!need.size) return;
    const targets = [...need.values()].sort((a, b) => a.d - b.d);
    const budget = budgetMs ?? 8;
    const deadline = performance.now() + budget;
    let built = 0;
    for (const { cx, cz } of targets) {
      if (built >= 6 || (built > 0 && performance.now() >= deadline)) break;
      const c = this.ensureChunk(cx, cz);
      this.buildMesh(c);
      built++;
    }
  }
}
