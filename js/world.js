// ============================================================
// world.js — 区块世界：地形生成、方块存取、网格构建与动态加载
// ============================================================
import * as THREE from 'three';
import {
  BLOCK, BLOCKS, matChunkOpaque, matChunkTrans, TILE_UV,
  LIGHT_OPACITY, LIGHT_EMIT,
} from './blocks.js';
import { getShapeBoxes, getChestPair, FACING_DIRS } from './shapes.js';
import { fbm2D, hash2, hash3, fbm3D } from './noise.js';
import { waterCornerHeights } from './water.js';

export const CHUNK = 16;   // 区块边长（方块数）
export const HEIGHT = 64;  // 世界高度
export const SEA = 14;     // 海平面高度

/** 生物群系：0平原 1森林 2沙漠 3雪原 4丛林 */
export const BIOME_NAMES = ['平原', '森林', '沙漠', '雪原', '丛林'];

/** 会响应随机刻的方块（未成熟作物 / 树苗 / 树叶凋零），用于按 16³ section 统计 */
export function isRandomTickable(id) {
  return id === BLOCK.CROP1 || id === BLOCK.CROP2 || id === BLOCK.SAPLING || id === BLOCK.LEAVES;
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
    this.mesh = null;   // 不透明网格
    this.meshT = null;  // 半透明网格（水/玻璃）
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
  constructor(scene, seed, renderDist = 4) {
    this.scene = scene;
    this.seed = seed | 0;
    this.renderDist = renderDist;
    this.chunks = new Map();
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

  key(cx, cz) { return cx + '|' + cz; }

  /** 地形高度（纯函数，跨区块一致） */
  heightAt(wx, wz) {
    const s = this.seed;
    const n = fbm2D(wx * 0.012, wz * 0.012, s, 4);
    let h = 5 + n * 24;
    const m = fbm2D(wx * 0.0045 + 337, wz * 0.0045 + 337, s + 999, 3);
    if (m > 0.58) h += (m - 0.58) * 160; // 隆起山地（可达雪线）
    return Math.max(2, Math.min(52, Math.floor(h)));
  }

  /** 该坐标是否有树，返回树干高度（0 = 无树），纯函数保证跨区块一致；密度随群系变化 */
  treeAt(wx, wz) {
    const h = this.heightAt(wx, wz);
    if (h <= SEA + 1) return 0;
    const b = this.biomeAt(wx, wz);
    if (b === 2) return 0; // 沙漠不长树（长仙人掌）
    let p = 0.004, maxH = 42;
    if (b === 1) p = 0.03;        // 森林
    else if (b === 4) { p = 0.05; maxH = 46; } // 丛林：密且高
    else if (b === 3) p = 0.011;  // 雪原：稀疏
    if (h > maxH) return 0;
    if (hash2(wx, wz, this.seed ^ 0x51ab) < p) {
      const base = 4 + Math.floor(hash2(wx, wz, this.seed ^ 0x9e37) * 3);
      return b === 4 ? base + 2 : base; // 丛林树更高
    }
    return 0;
  }

  /** 生物群系判定（纯函数）：温度 + 湿度双噪声场 */
  biomeAt(wx, wz) {
    const t = fbm2D(wx * 0.0028 + 91, wz * 0.0028 + 37, this.seed + 1717, 3);  // 温度
    const hm = fbm2D(wx * 0.0024 + 533, wz * 0.0024 + 711, this.seed + 2929, 3); // 湿度
    if (t < 0.38) return 3;              // 雪原（寒冷）
    if (t > 0.66 && hm < 0.45) return 2; // 沙漠（干热）
    if (t > 0.62 && hm > 0.6) return 4;  // 丛林（湿热）
    if (hm > 0.58) return 1;             // 森林（湿润）
    return 0;                            // 平原
  }

  /** 沙漠仙人掌（纯函数）：返回高度 0 = 无 */
  cactusAt(wx, wz) {
    if (this.biomeAt(wx, wz) !== 2) return 0;
    const h = this.heightAt(wx, wz);
    if (h <= SEA + 1 || h > 40) return 0;
    if (hash2(wx, wz, this.seed ^ 0xca47) < 0.007) {
      return 2 + Math.floor(hash2(wx, wz, this.seed ^ 0xcac2) * 2);
    }
    return 0;
  }

  /** 地表花草（纯函数）：0=无，否则返回植物方块 ID */
  plantAt(wx, wz) {
    const b = this.biomeAt(wx, wz);
    if (b === 2 || b === 3) return 0; // 沙漠 / 雪原不长花草
    const h = this.heightAt(wx, wz);
    if (h <= SEA + 1 || h >= 40) return 0;
    // 整体密度约 9%，只有少数位置进入后续判定
    if (hash2(wx, wz, this.seed ^ 0x9b31) >= 0.09) return 0;
    // 树冠覆盖范围内（中心 ±2 格）不长杂草和花
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (this.treeAt(wx + dx, wz + dz)) return 0;
      }
    }
    const r = hash2(wx, wz, this.seed ^ 0xb10a);
    // 花明显少于杂草：约 95% 杂草、4% 蒲公英、1% 虞美人
    if (r < 0.95) return BLOCK.TALL_GRASS;
    return r < 0.99 ? BLOCK.FLOWER_YELLOW : BLOCK.FLOWER_RED;
  }

  /** 矿石分布：以 2x2x2 单元生成小矿脉（纯函数，越稀有越深处） */
  oreAt(wx, y, wz) {
    if (y > 44) return 0;
    const s = this.seed;
    if (hash3(wx, y, wz, s ^ 0x0be5) > 0.8) return 0; // 矿脉内随机空缺
    const r = hash3(wx >> 1, y >> 1, wz >> 1, s ^ 0x08e0);
    if (y <= 14 && r < 0.0028) return BLOCK.DIAMOND_ORE;
    if (y <= 20 && r < 0.006) return BLOCK.GOLD_ORE;
    if (y <= 34 && r < 0.013) return BLOCK.IRON_ORE;
    if (y <= 44 && r < 0.022) return BLOCK.COAL_ORE;
    return 0;
  }

  /** 洞穴判定（纯函数）：奶酪洞 + 双噪声交集管状隧道，越深越发育；海底保持密封 */
  isCave(wx, y, wz, h) {
    if (y < 2 || y > h) return false;
    if (h <= SEA + 2 && y > h - 4) return false; // 海底不挖穿
    const s = this.seed;
    const depth = Math.min(1, (h - y) / 12);
    // 奶酪洞（越深越发育）
    const cheese = fbm3D(wx * 0.05, y * 0.09, wz * 0.05, s + 555, 2);
    if (cheese > 0.78 - 0.06 * depth) return true;
    // 管状隧道：两个细带噪声的交集
    const a = fbm3D(wx * 0.03, y * 0.05, wz * 0.03, s + 777, 2);
    if (Math.abs(a - 0.5) < 0.045) {
      const b = fbm3D(wx * 0.03, y * 0.05, wz * 0.03, s + 888, 2);
      if (Math.abs(b - 0.5) < 0.045) return true;
    }
    return false;
  }

  ensureChunk(cx, cz) {
    const k = this.key(cx, cz);
    let c = this.chunks.get(k);
    if (!c) {
      c = new Chunk(cx, cz);
      // 先放入 Map：光照传播与网格构建会查询相邻区块
      this.chunks.set(k, c);
      this.generateData(c);
      this.initChunkLight(c);
      this.seedCrossChunkLight(c);
    }
    return c;
  }

  /** 生成区块方块数据 */
  generateData(c) {
    const { cx, cz } = c;
    const data = c.data;
    const bx = cx * CHUNK, bz = cz * CHUNK;

    const set = (wx, wy, wz, id, onlyAir = false) => {
      const x = wx - bx, z = wz - bz;
      if (x < 0 || x >= CHUNK || z < 0 || z >= CHUNK || wy < 0 || wy >= HEIGHT) return;
      const i = (wy * CHUNK + z) * CHUNK + x;
      if (onlyAir && data[i] !== BLOCK.AIR) return;
      data[i] = id;
    };

    // 基础地形
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        const wx = bx + x, wz = bz + z;
        const h = this.heightAt(wx, wz);
        const beach = h <= SEA + 1;
        // 表层方块：海滩沙 / 高山裸岩与雪帽 / 群系表层（沙漠沙、雪原雪）/ 默认草
        let topId = beach ? BLOCK.SAND : BLOCK.GRASS;
        let underId = beach ? BLOCK.SAND : BLOCK.DIRT;
        if (!beach) {
          const b = this.biomeAt(wx, wz);
          if (h >= 40) topId = BLOCK.SNOW;          // 雪线以上：雪帽
          else if (h >= 34) topId = BLOCK.STONE;    // 高山裸岩
          else if (b === 2) { topId = BLOCK.SAND; underId = BLOCK.SAND; } // 沙漠
          else if (b === 3) topId = BLOCK.SNOW;     // 雪原
        }
        data[(0 * CHUNK + z) * CHUNK + x] = BLOCK.BEDROCK;
        for (let y = 1; y <= h; y++) {
          const i = (y * CHUNK + z) * CHUNK + x;
          if (y === h) data[i] = topId;
          else if (y >= h - 3) data[i] = underId;
          else data[i] = this.oreAt(wx, y, wz) || BLOCK.STONE;
        }
        // 洞穴掏空（贯穿地表形成洞口）
        for (let y = 2; y <= h; y++) {
          if (this.isCave(wx, y, wz, h)) data[(y * CHUNK + z) * CHUNK + x] = BLOCK.AIR;
        }
        // 地表花草（草方块上， caves 掏空处不长）
        if (topId === BLOCK.GRASS && !this.isCave(wx, h, wz, h)) {
          const p = this.plantAt(wx, wz);
          if (p) data[((h + 1) * CHUNK + z) * CHUNK + x] = p;
        }
        for (let y = h + 1; y <= SEA; y++) {
          if (data[(y * CHUNK + z) * CHUNK + x] !== BLOCK.AIR) continue;
          data[(y * CHUNK + z) * CHUNK + x] = BLOCK.WATER;
        }
      }
    }

    // 树木（扫描范围外扩2格，保证树冠跨区块时两侧生成一致）
    for (let z = -2; z < CHUNK + 2; z++) {
      for (let x = -2; x < CHUNK + 2; x++) {
        const wx = bx + x, wz = bz + z;
        const t = this.treeAt(wx, wz);
        if (!t) continue;
        const h = this.heightAt(wx, wz);
        if (this.isCave(wx, h, wz, h)) continue; // 地表被洞穴掏空则不长树
        const y0 = h + 1;
        // 两层大树冠（5x5，四角随机缺）
        for (let ly = y0 + t - 2; ly <= y0 + t - 1; ly++) {
          for (let dx = -2; dx <= 2; dx++)
            for (let dz = -2; dz <= 2; dz++) {
              if (Math.abs(dx) === 2 && Math.abs(dz) === 2
                && hash2(wx * 4 + dx, wz * 4 + dz, this.seed + ly) < 0.5) continue;
              set(wx + dx, ly, wz + dz, BLOCK.LEAVES, true);
            }
        }
        // 顶部小树冠
        for (let dx = -1; dx <= 1; dx++)
          for (let dz = -1; dz <= 1; dz++)
            set(wx + dx, y0 + t, wz + dz, BLOCK.LEAVES, true);
        set(wx, y0 + t + 1, wz, BLOCK.LEAVES, true);
        set(wx + 1, y0 + t + 1, wz, BLOCK.LEAVES, true);
        set(wx - 1, y0 + t + 1, wz, BLOCK.LEAVES, true);
        set(wx, y0 + t + 1, wz + 1, BLOCK.LEAVES, true);
        set(wx, y0 + t + 1, wz - 1, BLOCK.LEAVES, true);
        // 树干
        for (let y = y0; y < y0 + t; y++) set(wx, y, wz, BLOCK.LOG);
      }
    }

    // 沙漠仙人掌（单列，无需跨区块边距）
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        const wx = bx + x, wz = bz + z;
        const ct = this.cactusAt(wx, wz);
        if (!ct) continue;
        const h2 = this.heightAt(wx, wz);
        for (let y = h2 + 1; y <= h2 + ct && y < HEIGHT; y++) {
          data[(y * CHUNK + z) * CHUNK + x] = BLOCK.CACTUS;
        }
      }
    }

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
  }

  getBlock(wx, wy, wz) {
    if (wy < 0) return BLOCK.BEDROCK;
    if (wy >= HEIGHT) return BLOCK.AIR;
    const c = this.ensureChunk(wx >> 4, wz >> 4);
    return c.data[(wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15)];
  }

  // ---------- 光照引擎（天空光 + 方块光，逐格 BFS 传播） ----------

  /** 取已生成区块（不触发生成），用于光照采样 */
  _chunkAt(wx, wz) {
    const k = (wx >> 4) + '|' + (wz >> 4);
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
    if (!c || !c.lightReady) return 0;
    return c.skyLight[(wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15)];
  }

  /** 方块光等级 0..15（火把等光源） */
  getBlockLight(wx, wy, wz) {
    if (wy < 0 || wy >= HEIGHT) return 0;
    const c = this._chunkAt(wx, wz);
    if (!c || !c.lightReady) return 0;
    return c.blockLight[(wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15)];
  }

  /** 一次查询打包返回天空光/方块光（高 8 位天空光，低 8 位方块光） */
  _lightPair(wx, wy, wz) {
    if (wy < 0) return 0;
    if (wy >= HEIGHT) return 15 << 8;
    const c = this._chunkAt(wx, wz);
    if (!c || !c.lightReady) return 0;
    const i = (wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15);
    return (c.skyLight[i] << 8) | c.blockLight[i];
  }

  /** 初始/重算单个区块的光照（区块内传播；跨区块由 seedCrossChunkLight 接续） */
  initChunkLight(c) {
    const sky = c.skyLight, block = c.blockLight, data = c.data;
    sky.fill(0);
    block.fill(0);

    // 1) 直射天空光：从最高处向下，树叶/水每格额外衰减 1 级
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        let level = 15;
        for (let y = HEIGHT - 1; y >= 0; y--) {
          const i = (y * CHUNK + z) * CHUNK + x;
          const op = LIGHT_OPACITY[data[i]];
          if (op >= 15) break;
          level = Math.max(0, level - op);
          if (level <= 0) break;
          sky[i] = level;
        }
      }
    }
    // 2) 水平扩散：照亮洞穴口、树冠下与屋檐内侧
    const skyQ = [];
    for (let i = 0; i < sky.length; i++) if (sky[i] > 0) skyQ.push(i, sky[i]);
    this._bfsLocal(c, skyQ, sky);

    // 3) 方块光源（火把 / 亮着的红石灯）
    const blockQ = [];
    for (let y = 0; y < HEIGHT; y++) {
      for (let z = 0; z < CHUNK; z++) {
        for (let x = 0; x < CHUNK; x++) {
          const i = (y * CHUNK + z) * CHUNK + x;
          const emit = LIGHT_EMIT[data[i]];
          if (emit) {
            block[i] = emit;
            blockQ.push(i, emit);
          }
        }
      }
    }
    this._bfsLocal(c, blockQ, block);
    c.lightReady = true;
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
      for (let y = 0; y < HEIGHT; y++) {
        for (let t = 0; t < CHUNK; t++) {
          let x, z, nx, nz;
          if (dx === -1) { x = 0; z = t; nx = CHUNK - 1; nz = t; }
          else if (dx === 1) { x = CHUNK - 1; z = t; nx = 0; nz = t; }
          else if (dz === -1) { x = t; z = 0; nx = t; nz = CHUNK - 1; }
          else { x = t; z = CHUNK - 1; nx = t; nz = 0; }
          const ci = (y * CHUNK + z) * CHUNK + x;
          const ni = (y * CHUNK + nz) * CHUNK + nx;
          const cs = c.skyLight[ci], cb = c.blockLight[ci];
          const ns = nc.skyLight[ni], nb = nc.blockLight[ni];
          // 只有“高侧 - 一步衰减”仍高于低侧时，跨边界传播才有意义
          const opN = LIGHT_OPACITY[nc.data[ni]] || 1;
          const opC = LIGHT_OPACITY[c.data[ci]] || 1;
          if (cs - opN > ns) {
            skyQ.push(bx + x, y, bz + z, cs);
          } else if (ns - opC > cs) {
            skyQ.push(nc.cx * CHUNK + nx, y, nc.cz * CHUNK + nz, ns);
          }
          if (cb - opN > nb) {
            blockQ.push(bx + x, y, bz + z, cb);
          } else if (nb - opC > cb) {
            blockQ.push(nc.cx * CHUNK + nx, y, nc.cz * CHUNK + nz, nb);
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
      const i = (wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15);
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
    const i = (wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15);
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
    this.lightDirty.add(this.key(wx >> 4, wz >> 4));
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
      if (!ch.meshed) continue;
      const k = this.key(ch.cx, ch.cz);
      if (!region.has(k)) this.meshDirty.add(k);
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
      if (c.mesh || c.meshT) c.meshed = false;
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
    this.edits = new Map();
    for (const ck in obj) {
      const m = new Map();
      for (const k in obj[ck]) m.set(k, obj[ck][k]);
      this.edits.set(ck, m);
    }
  }

  // ---------- 方块状态（朝向 / 门开关 / 上下半格） ----------
  getMeta(wx, wy, wz) {
    return this.meta.get(wx + ',' + wy + ',' + wz) || 0;
  }

  setMeta(wx, wy, wz, meta) {
    const k = wx + ',' + wy + ',' + wz;
    if (meta) this.meta.set(k, meta & 15);
    else this.meta.delete(k);
    this.markMeshDirty(wx >> 4, wz >> 4);
  }

  serializeMeta() {
    const out = {};
    for (const [k, v] of this.meta) {
      const p = k.split(',');
      const ck = (p[0] >> 4) + '|' + (p[2] >> 4);
      if (!out[ck]) out[ck] = {};
      out[ck][(p[0] & 15) + ',' + p[1] + ',' + (p[2] & 15)] = v;
    }
    return out;
  }

  loadMeta(obj) {
    this.meta = new Map();
    for (const ck in obj || {}) {
      const p = ck.split('|');
      const bx = (+p[0]) * CHUNK, bz = (+p[1]) * CHUNK;
      for (const k in obj[ck]) {
        const q = k.split(',');
        this.meta.set((bx + (+q[0])) + ',' + (+q[1]) + ',' + (bz + (+q[2])), obj[ck][k]);
      }
    }
  }

  // ---------- 容器（箱子 / 木桶） ----------
  getContainer(wx, wy, wz, create = true) {
    const k = wx + ',' + wy + ',' + wz;
    let arr = this.containers.get(k);
    if (!arr && create) {
      arr = new Array(27).fill(null);
      this.containers.set(k, arr);
    }
    return arr || null;
  }

  takeContainer(wx, wy, wz) {
    const k = wx + ',' + wy + ',' + wz;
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
    this.containers = new Map();
    for (const k in obj || {}) {
      const src = obj[k];
      if (!Array.isArray(src)) continue;
      const arr = new Array(27).fill(null);
      for (let i = 0; i < 27 && i < src.length; i++) {
        const s = src[i];
        if (s && Number.isFinite(s.id) && s.count > 0) {
          arr[i] = { id: s.id, count: s.count | 0, ...(Number.isFinite(s.dur) ? { dur: s.dur } : {}) };
        }
      }
      if (arr.some(Boolean)) this.containers.set(k, arr);
    }
  }

  // ---------- 告示牌文字 ----------
  getSign(wx, wy, wz) {
    return this.signs.get(wx + ',' + wy + ',' + wz) || '';
  }

  setSign(wx, wy, wz, text) {
    const k = wx + ',' + wy + ',' + wz;
    if (text) this.signs.set(k, text);
    else this.signs.delete(k);
  }

  takeSign(wx, wy, wz) {
    const k = wx + ',' + wy + ',' + wz;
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
    this.signs = new Map();
    for (const k in obj || {}) {
      if (typeof obj[k] === 'string' && obj[k]) this.signs.set(k, obj[k].slice(0, 80));
    }
  }

  /** 玩家放置的树叶不会自然凋零（原版 persistent 行为） */
  serializePersistentLeaves() {
    return [...this.persistentLeaves];
  }

  loadPersistentLeaves(arr) {
    this.persistentLeaves = new Set(Array.isArray(arr) ? arr : []);
  }

  /** persistent=true 仅对树叶有意义：标记为玩家放置，不参与凋零 */
  setBlock(wx, wy, wz, id, persistent = false, meta) {
    if (wy < 0 || wy >= HEIGHT) return;
    const cx = wx >> 4, cz = wz >> 4;
    const c = this.ensureChunk(cx, cz);
    const i = (wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15);
    const old = c.data[i];
    c.data[i] = id;
    // 方块状态：显式传入则写入，否则清除旧状态（避免残留门/箱子朝向）
    const mk = wx + ',' + wy + ',' + wz;
    if (meta !== undefined) this.meta.set(mk, meta & 15);
    else this.meta.delete(mk);
    // 玩家放置的树叶标记为 persistent；被破坏/替换时清除标记
    const leafKey = wx + ',' + wy + ',' + wz;
    if (old === BLOCK.LEAVES && (id !== BLOCK.LEAVES || !persistent)) this.persistentLeaves.delete(leafKey);
    if (id === BLOCK.LEAVES && persistent) this.persistentLeaves.add(leafKey);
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
    this.markMeshDirty(cx, cz);
    const lx = wx & 15, lz = wz & 15;
    if (lx === 0) this.markMeshDirty(cx - 1, cz);
    if (lx === 15) this.markMeshDirty(cx + 1, cz);
    if (lz === 0) this.markMeshDirty(cx, cz - 1);
    if (lz === 15) this.markMeshDirty(cx, cz + 1);
    // 方块更新钩子（沙子坠落 / 水流扩散等由 main 注册）
    if (this.onSetBlock) this.onSetBlock(wx, wy, wz, id, old);
  }

  markMeshDirty(cx, cz) {
    const c = this.chunks.get(this.key(cx, cz));
    if (c && c.meshed) this.meshDirty.add(this.key(cx, cz));
  }

  /** 为区块构建网格（不透明 + 半透明两套），带面剔除、AO 和动态光照 */
  buildMesh(c) {
    if (c.mesh) { this.scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = null; }
    if (c.meshT) { this.scene.remove(c.meshT); c.meshT.geometry.dispose(); c.meshT = null; }

    const oPos = [], oUV = [], oCol = [], oSky = [], oBlk = [], oInd = [];
    const tPos = [], tUV = [], tCol = [], tSky = [], tBlk = [], tInd = [];
    const bx = c.cx * CHUNK, bz = c.cz * CHUNK;
    const data = c.data;
    const smooth = this.smoothLighting;

    for (let y = 0; y < HEIGHT; y++) {
      for (let z = 0; z < CHUNK; z++) {
        for (let x = 0; x < CHUNK; x++) {
          const id = data[(y * CHUNK + z) * CHUNK + x];
          if (!id) continue;
          const def = BLOCKS[id];
          const wx = bx + x, wz = bz + z;
          const meta = this.getMeta(wx, y, wz);
          const chestPair = def.shape === 'chest' ? getChestPair(this, wx, y, wz) : null;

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
                  const nb = this.getBlock(wx + f.dir[0], y + f.dir[1], wz + f.dir[2]);
                  const nd = BLOCKS[nb];
                  if (nb !== BLOCK.AIR && nd && !nd.transparent) continue;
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
          for (const f of FACES) {
            const nb = this.getBlock(wx + f.dir[0], y + f.dir[1], wz + f.dir[2]);
            if (nb !== BLOCK.AIR) {
              const nd = BLOCKS[nb];
              if (!nd.transparent || nb === id) continue; // 被不透明邻居挡住 / 同类透明方块内部
            }
            const tile = TILE_UV[def.tiles[f.key]];
            const pos = def.transparent ? tPos : oPos;
            const uv = def.transparent ? tUV : oUV;
            const col = def.transparent ? tCol : oCol;
            const lsArr = def.transparent ? tSky : oSky;
            const lbArr = def.transparent ? tBlk : oBlk;
            const ind = def.transparent ? tInd : oInd;

            // 面外侧格子的光照（天空光 / 方块光）
            const front = this._lightPair(wx + f.dir[0], y + f.dir[1], wz + f.dir[2]);
            const frontSky = front >> 8, frontBlk = front & 255;

            const ao = [3, 3, 3, 3];
            const lSky = [0.5, 0.5, 0.5, 0.5];
            const lBlk = [0, 0, 0, 0];
            if (smooth) {
              // 平滑光照：每个顶点由相邻 3 个遮挡方块决定 AO；光照取 4 格平均
              for (let ci = 0; ci < 4; ci++) {
                const a = f.ao[ci];
                const s1 = this.isOccluder(wx + a.s1[0], y + a.s1[1], wz + a.s1[2]);
                const s2 = this.isOccluder(wx + a.s2[0], y + a.s2[1], wz + a.s2[2]);
                const co = this.isOccluder(wx + a.co[0], y + a.co[1], wz + a.co[2]);
                ao[ci] = (s1 && s2) ? 0 : 3 - (s1 + s2 + co);
                let skySum = frontSky, blkSum = frontBlk;
                if (!s1) {
                  const lp = this._lightPair(wx + a.s1[0], y + a.s1[1], wz + a.s1[2]);
                  skySum += lp >> 8; blkSum += lp & 255;
                }
                if (!s2) {
                  const lp = this._lightPair(wx + a.s2[0], y + a.s2[1], wz + a.s2[2]);
                  skySum += lp >> 8; blkSum += lp & 255;
                }
                if (!co) {
                  const lp = this._lightPair(wx + a.co[0], y + a.co[1], wz + a.co[2]);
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

            if (id === BLOCK.WATER && !wcorners) {
              wcorners = waterCornerHeights(this, wx, y, wz);
            }
            const n = pos.length / 3;
            for (let ci = 0; ci < 4; ci++) {
              const cn = f.corners[ci];
              let vy = y + cn.pos[1];
              if (wcorners && cn.pos[1] === 1) {
                // 水面四角高度平滑，避免相邻等级之间出现缝隙/台阶感
                vy = y + wcorners[cn.pos[2] * 2 + cn.pos[0]];
              }
              pos.push(x + cn.pos[0], vy, z + cn.pos[2]);
              uv.push(tile.u0 + (tile.u1 - tile.u0) * cn.uv[0],
                tile.v0 + (tile.v1 - tile.v0) * cn.uv[1]);
              const v = f.bright * (smooth ? AO_F[ao[ci]] : 1);
              col.push(v, v, v);
              lsArr.push(lSky[ci]);
              lbArr.push(lBlk[ci]);
            }
            // AO 各向异性修正：必要时翻转四边形对角线
            if (ao[0] + ao[3] > ao[1] + ao[2]) {
              ind.push(n, n + 1, n + 3, n, n + 3, n + 2);
            } else {
              ind.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
            }
          }
        }
      }
    }

    if (oInd.length) c.mesh = this._makeMesh(oPos, oUV, oCol, oSky, oBlk, oInd, matChunkOpaque, bx, bz);
    if (tInd.length) c.meshT = this._makeMesh(tPos, tUV, tCol, tSky, tBlk, tInd, matChunkTrans, bx, bz);
    c.meshed = true;
  }

  _makeMesh(pos, uv, col, sky, blk, ind, mat, bx, bz) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aLightSky', new THREE.Float32BufferAttribute(sky, 1));
    geo.setAttribute('aLightBlock', new THREE.Float32BufferAttribute(blk, 1));
    geo.setIndex(ind);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(bx, 0, bz);
    this.scene.add(mesh);
    return mesh;
  }

  /** 开局同步构建出生点附近区块，防止掉落虚空 */
  buildInitial(px, pz) {
    const pcx = Math.floor(px) >> 4, pcz = Math.floor(pz) >> 4;
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const c = this.ensureChunk(pcx + dx, pcz + dz);
        this.buildMesh(c);
      }
  }

  /** 每帧调用：按玩家位置加载/卸载区块（每帧最多构建2个，按距离排序） */
  update(px, pz) {
    this.flushLight();
    const pcx = Math.floor(px) >> 4, pcz = Math.floor(pz) >> 4;
    const R = this.renderDist;

    // 卸载远处网格（数据保留，回来时可恢复改动）
    for (const c of this.chunks.values()) {
      if ((c.mesh || c.meshT) && Math.max(Math.abs(c.cx - pcx), Math.abs(c.cz - pcz)) > R + 1) {
        if (c.mesh) { this.scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = null; }
        if (c.meshT) { this.scene.remove(c.meshT); c.meshT.geometry.dispose(); c.meshT = null; }
        c.meshed = false;
      }
    }

    // 收集待构建区块
    const need = [];
    for (let dz = -R; dz <= R; dz++)
      for (let dx = -R; dx <= R; dx++) {
        const cx = pcx + dx, cz = pcz + dz;
        const c = this.chunks.get(this.key(cx, cz));
        if (!c || !c.meshed) need.push({ cx, cz, d: dx * dx + dz * dz });
      }
    need.sort((a, b) => a.d - b.d);
    for (let i = 0; i < Math.min(2, need.length); i++) {
      const c = this.ensureChunk(need[i].cx, need[i].cz);
      this.buildMesh(c);
    }
  }
}
