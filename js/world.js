// ============================================================
// world.js — 区块世界：地形生成、方块存取、网格构建与动态加载
// ============================================================
import * as THREE from 'three';
import { BLOCK, BLOCKS, matOpaque, matTrans, TILE_UV } from './blocks.js';
import { fbm2D, hash2, hash3, fbm3D } from './noise.js';

export const CHUNK = 16;   // 区块边长（方块数）
export const HEIGHT = 64;  // 世界高度
export const SEA = 14;     // 海平面高度

/** 生物群系：0平原 1森林 2沙漠 3雪原 4丛林 */
export const BIOME_NAMES = ['平原', '森林', '沙漠', '雪原', '丛林'];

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

class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.data = new Uint8Array(CHUNK * CHUNK * HEIGHT);
    this.mesh = null;   // 不透明网格
    this.meshT = null;  // 半透明网格（水/玻璃）
    this.meshed = false;
  }
}

export class World {
  constructor(scene, seed, renderDist = 4) {
    this.scene = scene;
    this.seed = seed | 0;
    this.renderDist = renderDist;
    this.chunks = new Map();
    this.edits = new Map(); // 玩家改动（存档用）："cx,cz" -> Map("lx,ly,lz" -> id)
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
      this.generateData(c);
      this.chunks.set(k, c);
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
        for (let y = h + 1; y <= SEA; y++) {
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
  }

  getBlock(wx, wy, wz) {
    if (wy < 0) return BLOCK.BEDROCK;
    if (wy >= HEIGHT) return BLOCK.AIR;
    const c = this.ensureChunk(wx >> 4, wz >> 4);
    return c.data[(wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15)];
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

  setBlock(wx, wy, wz, id) {
    if (wy < 0 || wy >= HEIGHT) return;
    const cx = wx >> 4, cz = wz >> 4;
    const c = this.ensureChunk(cx, cz);
    c.data[(wy * CHUNK + (wz & 15)) * CHUNK + (wx & 15)] = id;
    // 记录改动（存档用）
    const ek = this.key(cx, cz);
    let em = this.edits.get(ek);
    if (!em) { em = new Map(); this.edits.set(ek, em); }
    em.set((wx & 15) + ',' + wy + ',' + (wz & 15), id);
    // 重建本区块及相邻区块网格（边界方块影响邻居的面剔除）
    this.rebuildIfMeshed(cx, cz);
    const lx = wx & 15, lz = wz & 15;
    if (lx === 0) this.rebuildIfMeshed(cx - 1, cz);
    if (lx === 15) this.rebuildIfMeshed(cx + 1, cz);
    if (lz === 0) this.rebuildIfMeshed(cx, cz - 1);
    if (lz === 15) this.rebuildIfMeshed(cx, cz + 1);
    // 方块更新钩子（沙子坠落 / 水流扩散等由 main 注册）
    if (this.onSetBlock) this.onSetBlock(wx, wy, wz, id);
  }

  rebuildIfMeshed(cx, cz) {
    const c = this.chunks.get(this.key(cx, cz));
    if (c && c.meshed) this.buildMesh(c);
  }

  /** 为区块构建网格（不透明 + 半透明两套），带面剔除和烘焙光照 */
  buildMesh(c) {
    if (c.mesh) { this.scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = null; }
    if (c.meshT) { this.scene.remove(c.meshT); c.meshT.geometry.dispose(); c.meshT = null; }

    const oPos = [], oUV = [], oCol = [], oInd = [];
    const tPos = [], tUV = [], tCol = [], tInd = [];
    const bx = c.cx * CHUNK, bz = c.cz * CHUNK;
    const data = c.data;

    for (let y = 0; y < HEIGHT; y++) {
      for (let z = 0; z < CHUNK; z++) {
        for (let x = 0; x < CHUNK; x++) {
          const id = data[(y * CHUNK + z) * CHUNK + x];
          if (!id) continue;
          const def = BLOCKS[id];
          const wx = bx + x, wz = bz + z;

          // 交叉面渲染（作物）
          if (def.cross) {
            const tile = TILE_UV[def.tiles.side];
            const pushQuad = (ax, az, bx2, bz2) => {
              const n = tPos.length / 3;
              tPos.push(
                x + ax, y + 1, z + az, x + ax, y, z + az,
                x + bx2, y + 1, z + bz2, x + bx2, y, z + bz2);
              tUV.push(tile.u0, tile.v1, tile.u0, tile.v0, tile.u1, tile.v1, tile.u1, tile.v0);
              tCol.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
              tInd.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
            };
            pushQuad(0.12, 0.12, 0.88, 0.88);
            pushQuad(0.12, 0.88, 0.88, 0.12);
            continue;
          }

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
            const ind = def.transparent ? tInd : oInd;
            // 平滑光照：每个顶点由相邻 3 个遮挡方块决定 AO 等级
            const ao = [3, 3, 3, 3];
            for (let ci = 0; ci < 4; ci++) {
              const a = f.ao[ci];
              const s1 = this.isOccluder(wx + a.s1[0], y + a.s1[1], wz + a.s1[2]);
              const s2 = this.isOccluder(wx + a.s2[0], y + a.s2[1], wz + a.s2[2]);
              const co = this.isOccluder(wx + a.co[0], y + a.co[1], wz + a.co[2]);
              ao[ci] = (s1 && s2) ? 0 : 3 - (s1 + s2 + co);
            }
            const n = pos.length / 3;
            for (let ci = 0; ci < 4; ci++) {
              const cn = f.corners[ci];
              pos.push(x + cn.pos[0], y + cn.pos[1], z + cn.pos[2]);
              uv.push(tile.u0 + (tile.u1 - tile.u0) * cn.uv[0],
                tile.v0 + (tile.v1 - tile.v0) * cn.uv[1]);
              const v = f.bright * AO_F[ao[ci]];
              col.push(v, v, v);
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

    if (oInd.length) c.mesh = this._makeMesh(oPos, oUV, oCol, oInd, matOpaque, bx, bz);
    if (tInd.length) c.meshT = this._makeMesh(tPos, tUV, tCol, tInd, matTrans, bx, bz);
    c.meshed = true;
  }

  _makeMesh(pos, uv, col, ind, mat, bx, bz) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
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
    const pcx = Math.floor(px) >> 4, pcz = Math.floor(pz) >> 4;
    const R = this.renderDist;

    // 卸载远处网格（数据保留，回来时可恢复改动）
    for (const c of this.chunks.values()) {
      if (c.meshed && Math.max(Math.abs(c.cx - pcx), Math.abs(c.cz - pcz)) > R + 1) {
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
