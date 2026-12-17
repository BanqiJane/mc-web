// v1 存档只保存方块差异，必须用当时的生成规则还原底图。
import { BLOCK } from './block-ids.js';
import { fbm2D, hash2, hash3, fbm3D } from './noise.js';
import { CHUNK, HEIGHT, writeTree } from './terrain-common.js';

const SEA = 14;
const BIOME_NAMES = ['平原', '森林', '沙漠', '雪原', '丛林'];
export const LEGACY_PLANET = Object.freeze({
  type: 'legacy', richness: null, label: '经典世界（旧存档）', seaLevel: SEA, faunaDensity: 1,
});

export class LegacyTerrain {
  constructor(seed) { this.seed = seed | 0; }

  regionAt(x, z) { return BIOME_NAMES[this.biomeAt(x, z)]; }

  availableRegions() {
    return Object.freeze([Object.freeze({ group: '经典世界', labels: Object.freeze([...BIOME_NAMES]) })]);
  }

  findNearestRegion(originX, originZ, targetRegion) {
    if (!BIOME_NAMES.includes(targetRegion)) return null;
    const ox = Math.floor(originX);
    const oz = Math.floor(originZ);
    const inTarget = this.regionAt(ox, oz) === targetRegion;
    const isSamePatch = (tx, tz) => {
      if (!inTarget) return false;
      const dx = tx - ox, dz = tz - oz;
      const dist = Math.hypot(dx, dz);
      if (dist < 12) return true;
      const steps = Math.min(48, Math.max(8, Math.ceil(dist / 8)));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        if (this.regionAt(Math.round(ox + dx * t), Math.round(oz + dz * t)) !== targetRegion) return false;
      }
      return true;
    };
    let best = null;
    const consider = (x, z) => {
      const distSq = (x - ox) ** 2 + (z - oz) ** 2;
      if (distSq === 0 || (best && distSq >= best.distSq)) return;
      if (this.regionAt(x, z) !== targetRegion) return;
      if (inTarget && isSamePatch(x, z)) return;
      best = { x, z, distSq };
    };
    for (const [maxR, step] of [[256, 8], [1024, 24], [4096, 64]]) {
      for (let r = step; r <= maxR; r += step) {
        if (best && r * r >= best.distSq) break;
        for (let d = -r; d <= r; d += step) {
          consider(ox + d, oz - r);
          consider(ox + d, oz + r);
          if (d > -r && d < r) {
            consider(ox - r, oz + d);
            consider(ox + r, oz + d);
          }
        }
      }
      if (best && maxR * maxR >= best.distSq) break;
    }
    if (!best) return null;
    return { x: best.x, z: best.z, region: targetRegion, distance: Math.round(Math.sqrt(best.distSq)) };
  }

  spawnColumn() {
    let x = 8, z = 8;
    for (let i = 0; i < 80; i++, x += 11, z += 7) {
      const y = this.heightAt(x, z);
      if (y > SEA + 1 && !this.treeAt(x, z) && !this.isCave(x, y, z, y)) return { x, z };
    }
    return { x, z };
  }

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

  generateChunk(cx, cz, data) {
    const bx = cx * CHUNK, bz = cz * CHUNK;
    data.fill(BLOCK.AIR);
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
        writeTree(data, bx, bz, wx, h, wz, t, this.seed);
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
  }
}
