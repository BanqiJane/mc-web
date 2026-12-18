// ============================================================
// blocks.js — 方块定义 + 程序化像素纹理图集（无需任何外部素材）
// ============================================================
import * as THREE from 'three';
import { BLOCK, ITEM } from './block-ids.js';
import {
  LEAF_CELL, LEAF_COLS, LEAF_INNER, LEAF_PAD, LEAF_TILE_INDEX, LEAF_TILE_UV,
  LEAF_FROND_A_UV, LEAF_FROND_B_UV, LEAF_FROND_SIZE,
  LEAF_ATLAS_SIZE, LEAF_ALPHA_TEST, buildLeafAtlas,
} from './leaf-textures.js';
export {
  BLOCK, ITEM, LEAF_CELL, LEAF_COLS, LEAF_INNER, LEAF_PAD, LEAF_TILE_INDEX, LEAF_TILE_UV,
  LEAF_FROND_A_UV, LEAF_FROND_B_UV, LEAF_FROND_SIZE, LEAF_ALPHA_TEST,
};

/** 图集尺寸：12x12 个 16px 贴图 */
export const TILE = 16;
export const COLS = 12;

// 贴图索引
const T = {
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3,
  COBBLE: 4, SAND: 5, LOG_SIDE: 6, LOG_TOP: 7,
  LEAVES: 8, PLANKS: 9, GLASS: 10, WATER: 11, BEDROCK: 12,
  COAL_ORE: 13, IRON_ORE: 14, GOLD_ORE: 15, DIAMOND_ORE: 16, WOOL: 17,
  FURNACE_TOP: 18, FURNACE_SIDE: 19, LAMP_OFF: 20, LAMP_ON: 21,
  CROP1: 22, CROP2: 23, CROP3: 24, SNOW: 25, CACTUS: 26,
  CRAFTING_TOP: 27, CRAFTING_SIDE: 28, FARMLAND: 29,
  SAPLING: 30, TALL_GRASS: 31, FLOWER_YELLOW: 32, FLOWER_RED: 33,
  TORCH: 34, STONE_BRICKS: 35,
  DOOR: 36, TRAPDOOR: 37, CHEST_FRONT: 38, CHEST_SIDE: 39, CHEST_TOP: 40,
  BARREL_SIDE: 41, BARREL_TOP: 42, SIGN: 43, BOOKSHELF: 44,
  // 大箱子（2 格宽）：左右两半贴图必须位于图集同一行且相邻
  BIG_CHEST_FRONT_L: 45, BIG_CHEST_FRONT_R: 46, OBSIDIAN: 47,
  BIG_CHEST_BACK_L: 48, BIG_CHEST_BACK_R: 49,
  BIG_CHEST_TOP_L: 50, BIG_CHEST_TOP_R: 51,
  IRON_BLOCK: 52, IRON_BARS: 53, IRON_DOOR: 54, IRON_TRAPDOOR: 55,
  ICE: 56,
  DEEPSLATE: 57, LAVA: 58, MAGMA_BLOCK: 59,
  DEEPSLATE_COAL_ORE: 60, DEEPSLATE_IRON_ORE: 61, DEEPSLATE_GOLD_ORE: 62, DEEPSLATE_DIAMOND_ORE: 63,
  GRAVEL: 64,
  BLACKSTONE: 65, BASALT_SIDE: 66, BASALT_TOP: 67, GRANITE: 68,
  // 气候带树木贴图
  JUNGLE_LOG_SIDE: 69, JUNGLE_LOG_TOP: 70,
  ACACIA_LOG_SIDE: 71, ACACIA_LOG_TOP: 72,
  MANGROVE_LOG_SIDE: 73, MANGROVE_LOG_TOP: 74,
  DARK_OAK_LOG_SIDE: 75, DARK_OAK_LOG_TOP: 76,
  POPLAR_LOG_SIDE: 77, POPLAR_LOG_TOP: 78,
  BIRCH_LOG_SIDE: 79, BIRCH_LOG_TOP: 80,
  SPRUCE_LOG_SIDE: 81, SPRUCE_LOG_TOP: 82,
  PINE_LOG_SIDE: 83, PINE_LOG_TOP: 84,
  JUNGLE_LEAVES: 85, ACACIA_LEAVES: 86, MANGROVE_LEAVES: 87,
  DARK_OAK_LEAVES: 88, POPLAR_LEAVES: 89, BIRCH_LEAVES: 90,
  SPRUCE_LEAVES: 91, PINE_LEAVES: 92,
  MANGROVE_ROOTS: 93,
  // 气候带地貌与植物贴图
  MUD: 94, RED_SAND: 95,
  SAVANNA_GRASS_TOP: 96, SAVANNA_GRASS_SIDE: 97,
  PODZOL_TOP: 98, PODZOL_SIDE: 99,
  PERMAFROST: 100,
  TUNDRA_MOSS_TOP: 101, TUNDRA_MOSS_SIDE: 102,
  FERN: 103, DEAD_BUSH: 104, REED: 105,
  POPLAR_LEAVES_GOLD: 106, POPLAR_LEAVES_AMBER: 107,
  // 气候带树苗贴图 (108..115)
  JUNGLE_SAPLING: 108, ACACIA_SAPLING: 109, MANGROVE_SAPLING: 110,
  DARK_OAK_SAPLING: 111, POPLAR_SAPLING: 112, BIRCH_SAPLING: 113,
  SPRUCE_SAPLING: 114, PINE_SAPLING: 115,
};

/** 可复现的小型随机数生成器 */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 生成纹理图集 ----------
const atlas = document.createElement('canvas');
atlas.width = COLS * TILE;
atlas.height = COLS * TILE;
const g = atlas.getContext('2d');

function tileOrigin(ti) { return [(ti % COLS) * TILE, ((ti / COLS) | 0) * TILE]; }

function px(ox, oy, x, y, r, gr, b, a = 1) {
  g.fillStyle = `rgba(${Math.max(0, Math.min(255, r)) | 0},${Math.max(0, Math.min(255, gr)) | 0},${Math.max(0, Math.min(255, b)) | 0},${a})`;
  g.fillRect(ox + x, oy + y, 1, 1);
}

/** 整张贴图铺随机颗粒色 */
function speckle(ti, base, vary, seed) {
  const [ox, oy] = tileOrigin(ti);
  const rng = mulberry32(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 2 * vary;
      px(ox, oy, x, y, base[0] + n, base[1] + n, base[2] + n);
    }
  }
}

// 草方块顶面
speckle(T.GRASS_TOP, [112, 170, 60], 14, 101);
// 泥土
speckle(T.DIRT, [134, 96, 67], 12, 102);
// 草方块侧面：泥土 + 顶部草皮条
{
  const [ox, oy] = tileOrigin(T.GRASS_SIDE);
  const rng = mulberry32(103);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 24;
      px(ox, oy, x, y, 134 + n, 96 + n, 67 + n);
    }
  for (let x = 0; x < TILE; x++) {
    const gh = 2 + ((rng() * 3) | 0); // 参差不齐的草皮边缘
    for (let y = 0; y < gh; y++) {
      const n = (rng() - 0.5) * 24;
      px(ox, oy, x, y, 112 + n, 170 + n, 60 + n);
    }
  }
}
// 石头底纹（矿石贴图复用）
function drawStoneBase(ti, seed) {
  const [ox, oy] = tileOrigin(ti);
  const rng = mulberry32(seed);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 26;
      if (rng() < 0.08) n -= 24;
      px(ox, oy, x, y, 127 + n, 127 + n, 127 + n);
    }
}
drawStoneBase(T.STONE, 104);

// 矿石：石头底 + 彩色矿斑
function drawOre(ti, color, seed) {
  drawStoneBase(ti, seed);
  const [ox, oy] = tileOrigin(ti);
  const rng = mulberry32(seed + 7);
  for (let i = 0; i < 5; i++) {
    const bx = 1 + ((rng() * (TILE - 3)) | 0);
    const by = 1 + ((rng() * (TILE - 3)) | 0);
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const n = (rng() - 0.5) * 24;
        px(ox, oy, bx + dx, by + dy, color[0] + n, color[1] + n, color[2] + n);
      }
  }
}
drawOre(T.COAL_ORE, [38, 38, 40], 114);
drawOre(T.IRON_ORE, [206, 166, 140], 115);
drawOre(T.GOLD_ORE, [247, 233, 78], 116);
drawOre(T.DIAMOND_ORE, [98, 231, 216], 117);
// 深板岩底（深灰层理纹）
function drawDeepslateBase(ti, seed) {
  const [ox, oy] = tileOrigin(ti);
  const rng = mulberry32(seed);
  for (let y = 0; y < TILE; y++) {
    const band = (y % 4 === 0) ? -10 : (y % 4 === 2 ? 6 : 0);
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 20 + band;
      px(ox, oy, x, y, 64 + n, 64 + n, 70 + n);
    }
  }
}
drawDeepslateBase(T.DEEPSLATE, 201);
function drawDeepslateOre(ti, color, seed) {
  drawDeepslateBase(ti, seed);
  const [ox, oy] = tileOrigin(ti);
  const rng = mulberry32(seed + 11);
  for (let i = 0; i < 5; i++) {
    const bx = 1 + ((rng() * (TILE - 3)) | 0);
    const by = 1 + ((rng() * (TILE - 3)) | 0);
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const n = (rng() - 0.5) * 24;
        px(ox, oy, bx + dx, by + dy, color[0] + n, color[1] + n, color[2] + n);
      }
  }
}
drawDeepslateOre(T.DEEPSLATE_COAL_ORE, [30, 30, 34], 202);
drawDeepslateOre(T.DEEPSLATE_IRON_ORE, [212, 172, 144], 203);
drawDeepslateOre(T.DEEPSLATE_GOLD_ORE, [252, 235, 76], 204);
drawDeepslateOre(T.DEEPSLATE_DIAMOND_ORE, [92, 238, 224], 205);
// 沙砾：大小不一的卵石与砂粒混杂
{
  const [ox, oy] = tileOrigin(T.GRAVEL);
  const rng = mulberry32(209);
  const tones = [
    [104, 99, 94], [124, 118, 112], [140, 133, 124], [151, 143, 132],
    [115, 107, 99], [96, 92, 88], [133, 125, 116], [145, 137, 126],
  ];
  // 底色：深灰砂粒
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 6;
      px(ox, oy, x, y, 112 + n, 107 + n, 101 + n);
    }
  }
  // 30 颗 2~4 像素的卵石：顶面提亮、底边压暗，形成碎石堆
  for (let i = 0; i < 30; i++) {
    const cx = (rng() * TILE) | 0;
    const cy = (rng() * TILE) | 0;
    const w = 2 + ((rng() * 3) | 0);
    const h = 2 + ((rng() * 2) | 0);
    const tone = tones[(rng() * tones.length) | 0];
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        let shade = 0;
        if (dy === 0) shade = 14;
        else if (dy === h - 1) shade = -16;
        else if (dx === 0) shade = 6;
        else if (dx === w - 1) shade = -8;
        const n = (rng() - 0.5) * 8;
        px(ox, oy, (cx + dx) & (TILE - 1), (cy + dy) & (TILE - 1),
          tone[0] + shade + n, tone[1] + shade + n, tone[2] + shade + n);
      }
    }
  }
}
// 黑石：紫黑火山岩，带缓波状层理与暗色裂缝
{
  const [ox, oy] = tileOrigin(T.BLACKSTONE);
  const rng = mulberry32(210);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const wave = Math.sin(x * 0.58 + y * 0.41) * 0.5 + 0.5;
      const lift = wave > 0.66 ? 10 : 0;
      const n = (rng() - 0.5) * 16;
      px(ox, oy, x, y, 44 + lift + n, 38 + lift + n, 52 + lift + n);
    }
  }
  for (let i = 0; i < 10; i++) {
    const x = (rng() * TILE) | 0;
    const y = (rng() * TILE) | 0;
    const n = 10 + rng() * 12;
    px(ox, oy, x, y, 66 + n, 52 + n, 78 + n);
    px(ox, oy, (x + 1) & (TILE - 1), y, 58 + n, 46 + n, 68 + n);
  }
  for (let i = 0; i < 6; i++) {
    const x = (rng() * TILE) | 0;
    const y = (rng() * TILE) | 0;
    for (let d = 0; d < 3; d++) px(ox, oy, x, (y + d) & (TILE - 1), 24, 20, 30);
  }
}
// 玄武岩侧面：深灰蓝柱状节理
{
  const [ox, oy] = tileOrigin(T.BASALT_SIDE);
  const rng = mulberry32(211);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const column = Math.floor(x / 2);
      const tone = (column * 37 % 17) - 8;
      const crack = x % 7 === 0 ? -11 : 0;
      const n = (rng() - 0.5) * 10;
      px(ox, oy, x, y, 54 + tone + crack + n, 58 + tone + crack + n, 68 + tone + crack + n);
    }
  }
  for (let i = 0; i < 14; i++) {
    const x = (rng() * TILE) | 0;
    const y = (rng() * TILE) | 0;
    px(ox, oy, x, y, 82, 88, 100);
  }
}
// 玄武岩顶面：多边形柱顶
{
  const [ox, oy] = tileOrigin(T.BASALT_TOP);
  const rng = mulberry32(212);
  for (let cy = 0; cy < 4; cy++) {
    for (let cx = 0; cx < 4; cx++) {
      const tone = (rng() - 0.5) * 18;
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const edge = x === 0 || y === 0 ? -9 : 0;
          const n = (rng() - 0.5) * 8;
          px(ox, oy, cx * 4 + x, cy * 4 + y, 58 + tone + edge + n, 62 + tone + edge + n, 72 + tone + edge + n);
        }
      }
    }
  }
}
// 花岗岩：粉灰岩体夹杂石英、长石与暗色矿物
{
  const [ox, oy] = tileOrigin(T.GRANITE);
  const rng = mulberry32(213);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 22;
      px(ox, oy, x, y, 150 + n, 108 + n, 96 + n);
    }
  }
  const flecks = [[198, 184, 172], [174, 132, 112], [104, 76, 70], [182, 154, 140]];
  for (let i = 0; i < 30; i++) {
    const x = (rng() * TILE) | 0;
    const y = (rng() * TILE) | 0;
    const tone = flecks[(rng() * flecks.length) | 0];
    const n = (rng() - 0.5) * 16;
    px(ox, oy, x, y, tone[0] + n, tone[1] + n, tone[2] + n);
    px(ox, oy, (x + 1) & (TILE - 1), y, tone[0] + n - 8, tone[1] + n - 6, tone[2] + n - 5);
    px(ox, oy, x, (y + 1) & (TILE - 1), tone[0] + n - 12, tone[1] + n - 9, tone[2] + n - 8);
  }
}
// 岩浆（炽热橙红流动纹）
{
  const [ox, oy] = tileOrigin(T.LAVA);
  const rng = mulberry32(206);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const wave = Math.sin(x * 0.7 + y * 0.4) * 0.5 + 0.5;
      const r = rng();
      if (wave > 0.72 || r > 0.85) px(ox, oy, x, y, 255, 220 + (r * 30 | 0), 75);
      else if (wave > 0.35) px(ox, oy, x, y, 238, 112 + (r * 45 | 0), 22);
      else px(ox, oy, x, y, 185 + (r * 25 | 0), 48 + (r * 20 | 0), 12);
    }
}
// 岩浆块（暗红玄武岩 + 炽热裂纹）
{
  const [ox, oy] = tileOrigin(T.MAGMA_BLOCK);
  const rng = mulberry32(207);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const crack = ((x * 3 + y * 5) % 11 === 0) || ((x * 5 - y * 3 + 32) % 13 === 0);
      const r = rng();
      if (crack) px(ox, oy, x, y, 250, 140 + (r * 80 | 0), 25);
      else px(ox, oy, x, y, 48 + (r * 18 | 0), 24 + (r * 12 | 0), 22 + (r * 10 | 0));
    }
}
// 黑曜石（深邃紫黑火山玻璃 + 晶面微光）
{
  const [ox, oy] = tileOrigin(T.OBSIDIAN);
  const rng = mulberry32(208);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const r = rng();
      const glint = ((x * 5 + y * 3) % 13 === 0) && r > 0.45;
      if (glint) px(ox, oy, x, y, 66 + (r * 24 | 0), 42 + (r * 20 | 0), 96 + (r * 30 | 0));
      else if (r > 0.72) px(ox, oy, x, y, 36, 24, 54);
      else px(ox, oy, x, y, 18 + (r * 12 | 0), 14 + (r * 10 | 0), 28 + (r * 16 | 0));
    }
}
// 圆石
{
  const [ox, oy] = tileOrigin(T.COBBLE);
  const rng = mulberry32(105);
  for (let cy = 0; cy < 4; cy++)
    for (let cx = 0; cx < 4; cx++) {
      const s = 95 + rng() * 55;
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          const n = (rng() - 0.5) * 12;
          px(ox, oy, cx * 4 + x, cy * 4 + y, s + n, s + n, s + n);
        }
    }
  // 深色网格缝
  for (let i = 0; i < TILE; i++) {
    if (i % 4 === 0) {
      for (let j = 0; j < TILE; j++) {
        const n = (Math.random() - 0.5) * 8;
        px(ox, oy, i, j, 64 + n, 64 + n, 64 + n);
        px(ox, oy, j, i, 64 + n, 64 + n, 64 + n);
      }
    }
  }
}
// 沙子
speckle(T.SAND, [219, 207, 160], 10, 106);
// 石砖：规整砖块 + 深色灰缝
{
  const [ox, oy] = tileOrigin(T.STONE_BRICKS);
  const rng = mulberry32(133);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 18;
      px(ox, oy, x, y, 132 + n, 132 + n, 132 + n);
    }
  // 横向砖缝（每 4 像素）
  for (const y of [0, 4, 8, 12]) {
    for (let x = 0; x < TILE; x++) px(ox, oy, x, y, 82, 82, 82);
  }
  // 竖向砖缝：隔行错开
  for (let row = 0; row < 4; row++) {
    const y0 = row * 4 + 1;
    const offset = row % 2 === 0 ? 0 : 4;
    for (let x = offset; x < TILE; x += 8) {
      for (let y = y0; y < y0 + 3; y++) px(ox, oy, x, y, 82, 82, 82);
    }
  }
  // 砖面高光
  for (let row = 0; row < 4; row++) {
    const y0 = row * 4 + 1;
    const offset = row % 2 === 0 ? 0 : 4;
    for (let x = offset + 1; x < TILE; x += 8) {
      for (let y = y0; y < y0 + 2; y++) px(ox, oy, x, y, 158, 158, 158);
    }
  }
}
// 原木侧面：竖向条纹
{
  const [ox, oy] = tileOrigin(T.LOG_SIDE);
  const rng = mulberry32(107);
  for (let x = 0; x < TILE; x++) {
    const cs = (rng() - 0.5) * 30;
    for (let y = 0; y < TILE; y++) {
      let n = cs + (rng() - 0.5) * 14;
      if (rng() < 0.06) n -= 22;
      px(ox, oy, x, y, 107 + n, 84 + n, 52 + n);
    }
  }
}
// 原木顶面：年轮
{
  const [ox, oy] = tileOrigin(T.LOG_TOP);
  const rng = mulberry32(108);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 12;
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (d > 6.5) {
        px(ox, oy, x, y, 107 + n, 84 + n, 52 + n); // 外圈树皮
      } else {
        const ring = (Math.floor(d) % 2 === 1) ? -16 : 0;
        px(ox, oy, x, y, 152 + n + ring, 123 + n + ring, 72 + n + ring);
      }
    }
}
// 树叶（由 leaf-textures.js 的 128×128 高清树叶图集构建并同步降采样写入）
// 木板
{
  const [ox, oy] = tileOrigin(T.PLANKS);
  const rng = mulberry32(110);
  const bandShade = [0, 0, 0, 0].map(() => (rng() - 0.5) * 16);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 10;
      if (y % 4 === 3) {
        px(ox, oy, x, y, 108 + n, 85 + n, 48 + n); // 板间横缝
      } else {
        const b = bandShade[y >> 2];
        px(ox, oy, x, y, 168 + b + n, 134 + b + n, 80 + b + n);
      }
    }
  for (let band = 0; band < 4; band++) { // 板间竖缝
    const sx = (rng() * TILE) | 0;
    for (let y = band * 4; y < band * 4 + 3; y++)
      px(ox, oy, sx, y, 126, 100, 58);
  }
}
// 玻璃：透明 + 白边 + 斜向高光
{
  const [ox, oy] = tileOrigin(T.GLASS);
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 225, 240, 250, 0.8);
    px(ox, oy, i, 15, 225, 240, 250, 0.8);
    px(ox, oy, 0, i, 225, 240, 250, 0.8);
    px(ox, oy, 15, i, 225, 240, 250, 0.8);
  }
  for (const [x, y, a] of [[2, 4, 0.5], [3, 3, 0.5], [4, 2, 0.5], [10, 13, 0.35], [11, 12, 0.35], [12, 11, 0.35]]) {
    px(ox, oy, x, y, 255, 255, 255, a);
  }
}
// 水：半透明亮中性水纹（实际色相由区块顶点色按海洋 / 河流 / 沼泽生物群系动态着色）
{
  const [ox, oy] = tileOrigin(T.WATER);
  const rng = mulberry32(112);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 20;
      const ripple = ((x + y * 2) % 7 === 0) ? 10 : 0;
      px(ox, oy, x, y, 214 + n * 0.7 + ripple, 232 + n * 0.8 + ripple, 240 + n * 0.8 + ripple, 0.82);
    }
}
// 基岩：粗糙色块
{
  const [ox, oy] = tileOrigin(T.BEDROCK);
  const rng = mulberry32(113);
  for (let by = 0; by < TILE; by += 2)
    for (let bx = 0; bx < TILE; bx += 2) {
      const s = 45 + rng() * 60;
      for (let y = 0; y < 2; y++)
        for (let x = 0; x < 2; x++) {
          const n = (rng() - 0.5) * 10;
          px(ox, oy, bx + x, by + y, s + n, s + n, s + n);
        }
    }
}
// 羊毛
{
  const [ox, oy] = tileOrigin(T.WOOL);
  const rng = mulberry32(118);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 16;
      if (y % 4 === 0) n -= 10; // 编织纹理
      px(ox, oy, x, y, 228 + n, 228 + n, 228 + n);
    }
}
// 熔炉（顶/底：石底加边框）
drawStoneBase(T.FURNACE_TOP, 119);
{
  const [ox, oy] = tileOrigin(T.FURNACE_TOP);
  g.fillStyle = 'rgba(60,60,60,0.55)';
  g.fillRect(ox + 1, oy + 1, 14, 1); g.fillRect(ox + 1, oy + 14, 14, 1);
  g.fillRect(ox + 1, oy + 1, 1, 14); g.fillRect(ox + 14, oy + 1, 1, 14);
}
// 熔炉（侧面：石底 + 炉口火焰）
{
  drawStoneBase(T.FURNACE_SIDE, 120);
  const [ox, oy] = tileOrigin(T.FURNACE_SIDE);
  g.fillStyle = '#2a2a2a';
  g.fillRect(ox + 4, oy + 8, 8, 6);
  g.fillStyle = '#c96a1e';
  g.fillRect(ox + 5, oy + 11, 2, 2);
  g.fillRect(ox + 8, oy + 12, 3, 1);
  g.fillStyle = '#f2b23c';
  g.fillRect(ox + 6, oy + 12, 1, 1);
}
// 红石灯（灭）
{
  const [ox, oy] = tileOrigin(T.LAMP_OFF);
  const rng = mulberry32(121);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 12;
      px(ox, oy, x, y, 52 + n, 28 + n, 22 + n);
    }
  g.fillStyle = '#c33';
  g.fillRect(ox + 3, oy + 3, 2, 2); g.fillRect(ox + 11, oy + 3, 2, 2);
  g.fillRect(ox + 3, oy + 11, 2, 2); g.fillRect(ox + 11, oy + 11, 2, 2);
}
// 红石灯（亮）
{
  const [ox, oy] = tileOrigin(T.LAMP_ON);
  const rng = mulberry32(122);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 20;
      px(ox, oy, x, y, 255, 180 + n * 0.5, 95 + n * 0.4);
    }
  g.fillStyle = '#ffd75e';
  g.fillRect(ox + 2, oy + 2, 12, 12);
  g.fillStyle = '#fff3b8';
  g.fillRect(ox + 4, oy + 4, 8, 8);
}
// 小麦（三阶段）
function drawCrop(ti, stage) {
  const [ox, oy] = tileOrigin(ti);
  const rng = mulberry32(130 + stage);
  const hgt = [5, 9, 12][stage - 1];
  const cols = stage === 3 ? ['#c9a23a', '#e0b84f', '#8a6d28'] : ['#3e8a2a', '#57b23e', '#2c6a1e'];
  const xs = [2, 5, 8, 11, 13];
  for (const x of xs) {
    const gh = hgt - ((rng() * 3) | 0);
    for (let y = 0; y < gh; y++) {
      g.fillStyle = cols[(rng() * 3) | 0];
      g.fillRect(ox + x, oy + 15 - y, 1, 1);
    }
    if (stage === 3) { // 麦穗
      g.fillStyle = '#e8c45a';
      g.fillRect(ox + x - 1, oy + 15 - gh - 2, 2, 3);
    }
  }
}
drawCrop(T.CROP1, 1);
drawCrop(T.CROP2, 2);
drawCrop(T.CROP3, 3);
// 雪
{
  const [ox, oy] = tileOrigin(T.SNOW);
  const rng = mulberry32(124);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 10;
      px(ox, oy, x, y, 244 + n, 246 + n, 252 + n * 0.5);
    }
}
// 冰块的白色纹路沿对角线贯穿贴图。
{
  const [ox, oy] = tileOrigin(T.ICE);
  const rng = mulberry32(247);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const vein = (x + 2 * y) % TILE;
      const light = (rng() - 0.5) * 15 + Math.max(0, 27 - 14 * Math.abs(vein - 3));
      px(ox, oy, x, y, 128 + light, 187 + light * 0.8, 224 + light * 0.5);
    }
  }
}
// 仙人掌（交叉面渲染）
{
  const [ox, oy] = tileOrigin(T.CACTUS);
  const rng = mulberry32(125);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 14;
      if (x % 5 === 0) n -= 16; // 竖向棱线
      px(ox, oy, x, y, 58 + n, 126 + n, 44 + n);
    }
  // 刺
  const rng2 = mulberry32(126);
  for (let i = 0; i < 14; i++) {
    const x = (rng2() * TILE) | 0, y = (rng2() * TILE) | 0;
    px(ox, oy, x, y, 190, 210, 150);
  }
}
// 耕地：深褐色泥土 + 湿润垄沟
{
  const [ox, oy] = tileOrigin(T.FARMLAND);
  const rng = mulberry32(132);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 18;
      px(ox, oy, x, y, 103 + n, 69 + n, 42 + n);
    }
  for (const y of [3, 7, 11, 15]) {
    for (let x = 0; x < TILE; x++) {
      px(ox, oy, x, y, 74, 48, 30);
      if (y < 15) px(ox, oy, x, y + 1, 126, 86, 52);
    }
  }
}
// 树苗 / 杂草 / 花朵（透明底，交叉面渲染）
function plantPixel(ti, x, y, r, gr, b) {
  const [ox, oy] = tileOrigin(ti);
  px(ox, oy, x, y, r, gr, b);
}
{
  // 橡树树苗：短木茎 + 层叠绿叶
  const stem = [[7, 15], [7, 14], [8, 14], [8, 13], [7, 12], [8, 11]];
  for (const [x, y] of stem) plantPixel(T.SAPLING, x, y, 96, 66, 34);
  const leaves = [
    [5, 11], [6, 11], [7, 11], [8, 11], [9, 11], [10, 11],
    [4, 12], [5, 12], [6, 12], [9, 12], [10, 12], [11, 12],
    [5, 9], [6, 9], [7, 9], [8, 9], [9, 9], [10, 9],
    [6, 8], [7, 8], [8, 8], [9, 8], [7, 7], [8, 7],
  ];
  leaves.forEach(([x, y], i) => {
    const c = i % 3 === 0 ? [46, 108, 34] : i % 3 === 1 ? [64, 140, 46] : [36, 86, 28];
    plantPixel(T.SAPLING, x, y, ...c);
  });
}
{
  // 杂草：几簇高低错落的草叶
  const rng = mulberry32(216);
  for (const x of [2, 4, 6, 8, 10, 12, 14]) {
    const h = 5 + ((rng() * 5) | 0);
    for (let y = 0; y < h; y++) {
      const c = y > h - 3 ? [96, 178, 58] : [52, 124, 40];
      plantPixel(T.TALL_GRASS, x + (y > h / 2 ? 1 : 0), 15 - y, ...c);
    }
  }
}
function drawFlower(ti, petal, center) {
  for (let y = 9; y < 15; y++) {
    plantPixel(ti, 7, y, 44, 118, 38);
    plantPixel(ti, 8, y, 62, 142, 46);
  }
  plantPixel(ti, 5, 11, 52, 132, 42); plantPixel(ti, 6, 11, 68, 152, 48);
  plantPixel(ti, 9, 12, 52, 132, 42); plantPixel(ti, 10, 12, 68, 152, 48);
  const petals = [[7, 5], [8, 5], [5, 6], [6, 6], [9, 6], [10, 6],
    [5, 7], [6, 7], [9, 7], [10, 7], [7, 8], [8, 8]];
  for (const [x, y] of petals) plantPixel(ti, x, y, ...petal);
  plantPixel(ti, 7, 6, ...center); plantPixel(ti, 8, 6, ...center);
  plantPixel(ti, 7, 7, ...center); plantPixel(ti, 8, 7, ...center);
}
drawFlower(T.FLOWER_YELLOW, [244, 206, 62], [166, 116, 36]);
drawFlower(T.FLOWER_RED, [206, 58, 58], [92, 42, 32]);
// 火把：木柄 + 顶部火焰（透明底，交叉面渲染）
{
  const [ox, oy] = tileOrigin(T.TORCH);
  for (let y = 6; y < 16; y++) {
    px(ox, oy, 7, y, 126, 86, 46);
    px(ox, oy, 8, y, 88, 58, 30);
  }
  // 火焰外焰
  for (let y = 2; y < 7; y++) {
    for (let x = 6; x <= 9; x++) {
      if ((x === 6 || x === 9) && (y === 2 || y === 6)) continue;
      px(ox, oy, x, y, 236, 122, 28);
    }
  }
  // 内焰
  px(ox, oy, 7, 4, 255, 214, 84); px(ox, oy, 8, 4, 255, 190, 54);
  px(ox, oy, 7, 5, 255, 236, 140); px(ox, oy, 8, 5, 255, 214, 84);
  px(ox, oy, 7, 3, 255, 246, 176); px(ox, oy, 8, 3, 255, 220, 100);
  px(ox, oy, 6, 7, 255, 176, 44); px(ox, oy, 9, 7, 255, 150, 32);
  px(ox, oy, 8, 1, 255, 240, 170);
}
// 工作台顶面：木板底 + 深色边框 + 3x3 合成网格刻线
{
  const [ox, oy] = tileOrigin(T.CRAFTING_TOP);
  const rng = mulberry32(131);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 12;
      px(ox, oy, x, y, 172 + n, 137 + n, 82 + n);
    }
  // 外框
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 92, 64, 36);
    px(ox, oy, i, 15, 92, 64, 36);
    px(ox, oy, 0, i, 92, 64, 36);
    px(ox, oy, 15, i, 92, 64, 36);
    px(ox, oy, i, 1, 132, 96, 56);
    px(ox, oy, 1, i, 132, 96, 56);
  }
  // 3x3 网格刻线
  for (const line of [5, 10]) {
    for (let i = 2; i < 14; i++) {
      px(ox, oy, line, i, 104, 74, 42);
      px(ox, oy, i, line, 104, 74, 42);
      px(ox, oy, line + 1, i, 196, 160, 98);
      px(ox, oy, i, line + 1, 196, 160, 98);
    }
  }
  // 四角高光
  for (const [x, y] of [[2, 2], [13, 2], [2, 13], [13, 13]]) {
    px(ox, oy, x, y, 214, 178, 114);
  }
}
// 工作台侧面：木板 + 桌腿与斜撑
{
  const [ox, oy] = tileOrigin(T.CRAFTING_SIDE);
  const rng = mulberry32(132);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 12;
      if (y % 5 === 4) n -= 22; // 板缝
      px(ox, oy, x, y, 160 + n, 126 + n, 74 + n);
    }
  // 台面边缘
  for (let x = 0; x < TILE; x++) {
    px(ox, oy, x, 0, 92, 64, 36);
    px(ox, oy, x, 1, 208, 172, 108);
    px(ox, oy, x, 2, 132, 96, 56);
    px(ox, oy, x, 15, 92, 64, 36);
  }
  // 左右桌腿
  for (const lx of [2, 12]) {
    for (let y = 3; y < 15; y++) {
      px(ox, oy, lx, y, 112, 80, 46);
      px(ox, oy, lx + 1, y, 190, 154, 92);
    }
  }
  // 斜撑
  for (let i = 0; i < 10; i++) {
    px(ox, oy, 3 + i, 13 - i, 108, 76, 42);
    px(ox, oy, 4 + i, 13 - i, 186, 150, 90);
  }
  // 金属工具痕迹
  px(ox, oy, 5, 5, 150, 150, 158);
  px(ox, oy, 6, 5, 190, 190, 198);
  px(ox, oy, 10, 8, 150, 150, 158);
  px(ox, oy, 11, 8, 190, 190, 198);
}

// 橡木门：竖纹木板 + 上下两块凹板 + 门把手
{
  const [ox, oy] = tileOrigin(T.DOOR);
  const rng = mulberry32(401);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 10;
      const seam = x % 5 === 0 ? -18 : 0;
      px(ox, oy, x, y, 166 + n + seam, 132 + n + seam, 80 + n + seam);
    }
  // 外框
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 96, 68, 38); px(ox, oy, i, 15, 96, 68, 38);
    px(ox, oy, 0, i, 96, 68, 38); px(ox, oy, 15, i, 96, 68, 38);
  }
  // 上下凹板
  for (const y0 of [2, 8]) {
    for (let y = y0; y < y0 + 5; y++)
      for (let x = 3; x < 13; x++) {
        const edge = y === y0 || y === y0 + 4 || x === 3 || x === 12;
        px(ox, oy, x, y, edge ? 112 : 188, edge ? 80 : 152, edge ? 46 : 96);
      }
  }
  // 门把手
  px(ox, oy, 12, 7, 58, 58, 62); px(ox, oy, 12, 8, 190, 190, 196);
}
// 活板门：横向木板 + 铁铰链
{
  const [ox, oy] = tileOrigin(T.TRAPDOOR);
  const rng = mulberry32(402);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 12;
      const seam = y % 5 === 4 ? -20 : 0;
      px(ox, oy, x, y, 158 + n + seam, 124 + n + seam, 74 + n + seam);
    }
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 92, 64, 36); px(ox, oy, i, 15, 92, 64, 36);
    px(ox, oy, 0, i, 92, 64, 36); px(ox, oy, 15, i, 92, 64, 36);
  }
  for (const hx of [2, 11]) {
    g.fillStyle = '#5c5c62';
    g.fillRect(ox + hx, oy + 1, 3, 3);
    g.fillStyle = '#9a9aa2';
    g.fillRect(ox + hx, oy + 1, 3, 1);
  }
}
// 箱子三面
function drawChestFace(ti, face) {
  const [ox, oy] = tileOrigin(ti);
  const rng = mulberry32(403 + face);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 10;
      px(ox, oy, x, y, 156 + n, 116 + n, 64 + n);
    }
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 86, 58, 30); px(ox, oy, i, 15, 86, 58, 30);
    px(ox, oy, 0, i, 86, 58, 30); px(ox, oy, 15, i, 86, 58, 30);
  }
  if (face !== 2) {
    // 盖子接缝
    for (let x = 1; x < 15; x++) {
      px(ox, oy, x, 6, 96, 68, 38);
      px(ox, oy, x, 7, 196, 162, 98);
    }
  }
  if (face === 0) {
    // 正面锁扣
    g.fillStyle = '#5a5a60'; g.fillRect(ox + 7, oy + 7, 2, 4);
    g.fillStyle = '#e0c24c'; g.fillRect(ox + 6, oy + 9, 4, 4);
    g.fillStyle = '#8a6a1e'; g.fillRect(ox + 7, oy + 10, 2, 2);
  }
}
drawChestFace(T.CHEST_FRONT, 0);
drawChestFace(T.CHEST_SIDE, 1);
drawChestFace(T.CHEST_TOP, 2);
// 大箱子（两格宽）：32×16 整图拆成相邻两个图集贴图
function drawBigChest(kind, tiL, tiR) {
  const cv = document.createElement('canvas');
  cv.width = 32; cv.height = 16;
  const c = cv.getContext('2d');
  const rng = mulberry32(520 + kind.length);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 32; x++) {
      const n = (rng() - 0.5) * 10;
      c.fillStyle = `rgb(${156 + n | 0},${116 + n | 0},${64 + n | 0})`;
      c.fillRect(x, y, 1, 1);
    }
  }
  // 外框
  c.fillStyle = '#563a1e';
  c.fillRect(0, 0, 32, 1); c.fillRect(0, 15, 32, 1);
  c.fillRect(0, 0, 1, 16); c.fillRect(31, 0, 1, 16);
  if (kind !== 'top') {
    // 贯穿整只箱子的盖子接缝
    c.fillStyle = '#604426'; c.fillRect(1, 6, 30, 1);
    c.fillStyle = '#c4a262'; c.fillRect(1, 7, 30, 1);
  }
  if (kind === 'front') {
    // 锁扣位于两格正中间
    c.fillStyle = '#5a5a60'; c.fillRect(14, 7, 4, 4);
    c.fillStyle = '#e0c24c'; c.fillRect(13, 9, 6, 4);
    c.fillStyle = '#8a6a1e'; c.fillRect(15, 10, 2, 2);
  }
  if (kind === 'top') {
    // 顶面中间木条接缝（外框与盖沿保留）
    c.fillStyle = 'rgba(86,58,30,.35)';
    c.fillRect(1, 7, 30, 1);
  }
  const [oxL, oyL] = tileOrigin(tiL);
  const [oxR, oyR] = tileOrigin(tiR);
  g.drawImage(cv, 0, 0, 16, 16, oxL, oyL, 16, 16);
  g.drawImage(cv, 16, 0, 16, 16, oxR, oyR, 16, 16);
}
drawBigChest('front', T.BIG_CHEST_FRONT_L, T.BIG_CHEST_FRONT_R);
drawBigChest('back', T.BIG_CHEST_BACK_L, T.BIG_CHEST_BACK_R);
drawBigChest('top', T.BIG_CHEST_TOP_L, T.BIG_CHEST_TOP_R);
// 木桶侧面：竖木条 + 两道铁箍
{
  const [ox, oy] = tileOrigin(T.BARREL_SIDE);
  const rng = mulberry32(406);
  for (let x = 0; x < TILE; x++) {
    const shade = (x % 4 === 0 ? -22 : 0) + (rng() - 0.5) * 10;
    for (let y = 0; y < TILE; y++) {
      const n = (rng() - 0.5) * 8;
      px(ox, oy, x, y, 150 + shade + n, 112 + shade + n, 62 + shade + n);
    }
  }
  for (const y of [2, 3, 12, 13]) {
    for (let x = 0; x < TILE; x++) px(ox, oy, x, y, y % 2 ? 86 : 116, y % 2 ? 86 : 116, y % 2 ? 92 : 122);
  }
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 86, 58, 30); px(ox, oy, i, 15, 86, 58, 30);
    px(ox, oy, 0, i, 86, 58, 30); px(ox, oy, 15, i, 86, 58, 30);
  }
}
// 木桶顶：圆形桶盖
{
  const [ox, oy] = tileOrigin(T.BARREL_TOP);
  const rng = mulberry32(407);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 10;
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (d > 6.5) px(ox, oy, x, y, 96, 68, 38);
      else if (d > 5.2) px(ox, oy, x, y, 64 + n, 64 + n, 68 + n);
      else px(ox, oy, x, y, 172 + n - (d > 2 && d < 3 ? 20 : 0), 138 + n - (d > 2 && d < 3 ? 20 : 0), 82 + n - (d > 2 && d < 3 ? 20 : 0));
    }
}
// 告示牌：空白木板 + 边框（文字由 3D 文本层渲染）
{
  const [ox, oy] = tileOrigin(T.SIGN);
  const rng = mulberry32(408);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 10;
      px(ox, oy, x, y, 172 + n, 138 + n, 84 + n);
    }
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 104, 74, 42); px(ox, oy, i, 15, 104, 74, 42);
    px(ox, oy, 0, i, 104, 74, 42); px(ox, oy, 15, i, 104, 74, 42);
    px(ox, oy, i, 1, 202, 170, 108); px(ox, oy, 1, i, 202, 170, 108);
  }
}
// 书架侧面：木框 + 两排彩色书脊
{
  const [ox, oy] = tileOrigin(T.BOOKSHELF);
  const rng = mulberry32(409);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 10;
      px(ox, oy, x, y, 158 + n, 124 + n, 74 + n);
    }
  // 上下木板
  for (let x = 0; x < TILE; x++) {
    for (const y of [0, 1, 7, 8, 14, 15]) px(ox, oy, x, y, 118, 86, 50);
  }
  // 两排书
  const cols = ['#b04a3a', '#3f6fb0', '#4a9a4a', '#c9a23a', '#8a5aa8', '#c96a3a'];
  for (const row of [0, 1]) {
    const y0 = row ? 8 : 1;
    let x = 2;
    while (x < 14) {
      const w = 1 + ((rng() * 2) | 0);
      const col = cols[(rng() * cols.length) | 0];
      for (let dx = 0; dx < w && x + dx < 14; dx++)
        for (let y = y0 + 1; y < y0 + 6; y++) {
          g.fillStyle = col;
          g.fillRect(ox + x + dx, oy + y, 1, 1);
        }
      x += w + (rng() < 0.3 ? 1 : 0);
    }
  }
}
// 铁块：拉丝金属板 + 深色边框 + 四角铆钉
{
  const [ox, oy] = tileOrigin(T.IRON_BLOCK);
  const rng = mulberry32(501);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 14;
      if (x % 5 === 0) n -= 7;
      px(ox, oy, x, y, 192 + n, 194 + n, 201 + n);
    }
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 104, 106, 112); px(ox, oy, i, 15, 104, 106, 112);
    px(ox, oy, 0, i, 104, 106, 112); px(ox, oy, 15, i, 104, 106, 112);
    px(ox, oy, i, 1, 232, 234, 240); px(ox, oy, 1, i, 232, 234, 240);
  }
  for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12]]) {
    px(ox, oy, x, y, 92, 94, 100);
    px(ox, oy, x + 1, y, 224, 226, 232);
  }
}
// 铁栏杆：竖向金属条 + 亮暗高光
{
  const [ox, oy] = tileOrigin(T.IRON_BARS);
  const rng = mulberry32(502);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 14;
      let c = 168 + n;
      if (x % 5 === 0) c -= 34;
      else if (x % 5 === 1) c += 28;
      px(ox, oy, x, y, c, c + 2, c + 8);
    }
  for (let x = 0; x < TILE; x += 5) {
    px(ox, oy, x, 2, 94, 96, 102);
    px(ox, oy, x + 1, 2, 226, 228, 234);
    px(ox, oy, x, 13, 94, 96, 102);
    px(ox, oy, x + 1, 13, 226, 228, 234);
  }
}
// 铁门：金属门板 + 上下凹面 + 银色把手
{
  const [ox, oy] = tileOrigin(T.IRON_DOOR);
  const rng = mulberry32(503);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 12;
      if (x % 5 === 0) n -= 8;
      px(ox, oy, x, y, 174 + n, 177 + n, 184 + n);
    }
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 92, 94, 100); px(ox, oy, i, 15, 92, 94, 100);
    px(ox, oy, 0, i, 92, 94, 100); px(ox, oy, 15, i, 92, 94, 100);
    px(ox, oy, i, 1, 222, 225, 232); px(ox, oy, 1, i, 222, 225, 232);
  }
  for (const y0 of [2, 8]) {
    for (let y = y0; y < y0 + 5; y++)
      for (let x = 3; x < 13; x++) {
        const edge = y === y0 || y === y0 + 4 || x === 3 || x === 12;
        px(ox, oy, x, y, edge ? 112 : 198, edge ? 114 : 201, edge ? 120 : 209);
      }
  }
  px(ox, oy, 12, 7, 64, 66, 72);
  px(ox, oy, 12, 8, 224, 226, 232);
  for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12]]) {
    px(ox, oy, x, y, 86, 88, 94);
  }
}
// 铁活板门：铆钉金属板 + 防滑斜纹
{
  const [ox, oy] = tileOrigin(T.IRON_TRAPDOOR);
  const rng = mulberry32(504);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 14;
      if (y % 5 === 0) n -= 8;
      px(ox, oy, x, y, 184 + n, 187 + n, 194 + n);
    }
  for (let i = 0; i < TILE; i++) {
    px(ox, oy, i, 0, 96, 98, 104); px(ox, oy, i, 15, 96, 98, 104);
    px(ox, oy, 0, i, 96, 98, 104); px(ox, oy, 15, i, 96, 98, 104);
    px(ox, oy, i, 1, 228, 230, 236); px(ox, oy, 1, i, 228, 230, 236);
  }
  for (let i = 0; i < 10; i++) {
    px(ox, oy, 3 + i, 12 - i, 126, 129, 136);
    px(ox, oy, 4 + i, 12 - i, 208, 211, 218);
  }
  for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12]]) {
    px(ox, oy, x, y, 88, 90, 96);
    px(ox, oy, x + 1, y, 224, 226, 232);
  }
}

// ---------- 气候带树木、地貌与植物程序化贴图 ----------
function drawLogPair(sideTi, topTi, bark, heart, seed, style = 'normal') {
  {
    const [ox, oy] = tileOrigin(sideTi);
    const rng = mulberry32(seed);
    for (let x = 0; x < TILE; x++) {
      const cs = (rng() - 0.5) * (style === 'birch' ? 10 : 26);
      for (let y = 0; y < TILE; y++) {
        let n = cs + (rng() - 0.5) * 12;
        if (style === 'birch') {
          px(ox, oy, x, y, bark[0] + n, bark[1] + n, bark[2] + n);
        } else if (style === 'poplar') {
          const band = (y % 5 === 2) ? -6 : 0;
          px(ox, oy, x, y, bark[0] + n * 0.7 + band, bark[1] + n * 0.7 + band, bark[2] + n * 0.7 + band);
        } else {
          if (rng() < 0.08) n -= 22;
          const moss = style === 'jungle' && rng() < 0.14;
          if (moss) px(ox, oy, x, y, 76 + n * 0.5, 108 + n * 0.6, 52 + n * 0.4);
          else px(ox, oy, x, y, bark[0] + n, bark[1] + n, bark[2] + n);
        }
      }
    }
    if (style === 'birch') {
      for (let i = 0; i < 11; i++) {
        const y = (rng() * TILE) | 0;
        const x0 = (rng() * (TILE - 3)) | 0;
        const w = 2 + ((rng() * 4) | 0);
        for (let dx = 0; dx < w && x0 + dx < TILE; dx++) {
          const c = 42 + ((rng() * 24) | 0);
          px(ox, oy, x0 + dx, y, c, c, c + 4);
        }
      }
    } else if (style === 'poplar') {
      for (let i = 0; i < 9; i++) {
        const y = (rng() * TILE) | 0;
        const x0 = (rng() * (TILE - 2)) | 0;
        px(ox, oy, x0, y, 92, 96, 86);
        px(ox, oy, x0 + 1, y, 102, 106, 96);
      }
    }
  }
  {
    const [ox, oy] = tileOrigin(topTi);
    const rng = mulberry32(seed + 1);
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const n = (rng() - 0.5) * 12;
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        if (d > 6.5) {
          px(ox, oy, x, y, bark[0] + n, bark[1] + n, bark[2] + n);
        } else {
          const ring = (Math.floor(d) % 2 === 1) ? -15 : 0;
          px(ox, oy, x, y, heart[0] + n + ring, heart[1] + n + ring, heart[2] + n + ring);
        }
      }
    }
  }
}

function drawTurfSide(sideTi, topColor, soilColor, seed) {
  const [ox, oy] = tileOrigin(sideTi);
  const rng = mulberry32(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 20;
      px(ox, oy, x, y, soilColor[0] + n, soilColor[1] + n, soilColor[2] + n);
    }
  }
  for (let x = 0; x < TILE; x++) {
    const gh = 2 + ((rng() * 3) | 0);
    for (let y = 0; y < gh; y++) {
      const n = (rng() - 0.5) * 20;
      px(ox, oy, x, y, topColor[0] + n, topColor[1] + n, topColor[2] + n);
    }
  }
}

drawLogPair(T.JUNGLE_LOG_SIDE, T.JUNGLE_LOG_TOP, [92, 74, 46], [156, 118, 86], 601, 'jungle');
drawLogPair(T.ACACIA_LOG_SIDE, T.ACACIA_LOG_TOP, [106, 100, 92], [168, 92, 54], 603);
drawLogPair(T.MANGROVE_LOG_SIDE, T.MANGROVE_LOG_TOP, [84, 56, 44], [116, 52, 46], 605);
drawLogPair(T.DARK_OAK_LOG_SIDE, T.DARK_OAK_LOG_TOP, [62, 45, 28], [94, 68, 42], 607);
drawLogPair(T.POPLAR_LOG_SIDE, T.POPLAR_LOG_TOP, [158, 162, 148], [198, 190, 162], 609, 'poplar');
drawLogPair(T.BIRCH_LOG_SIDE, T.BIRCH_LOG_TOP, [224, 222, 214], [194, 178, 140], 611, 'birch');
drawLogPair(T.SPRUCE_LOG_SIDE, T.SPRUCE_LOG_TOP, [68, 48, 32], [118, 88, 56], 613);
drawLogPair(T.PINE_LOG_SIDE, T.PINE_LOG_TOP, [104, 66, 44], [156, 114, 72], 615);

// 气候带树叶由下方 buildLeafAtlas 统一生成 128×128 高清贴图并同步降采样写入主图集

// 红树根：交错盘结的深褐色气生根
{
  const [ox, oy] = tileOrigin(T.MANGROVE_ROOTS);
  const rng = mulberry32(629);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const weave = ((x + y) % 4 === 0) || ((x * 2 - y + 16) % 5 === 0);
      const n = (rng() - 0.5) * 16;
      if (weave) px(ox, oy, x, y, 78 + n, 54 + n, 38 + n);
      else px(ox, oy, x, y, 36 + n * 0.5, 26 + n * 0.5, 20 + n * 0.5);
    }
  }
}
// 泥巴（沼泽淤泥）
speckle(T.MUD, [68, 62, 64], 10, 630);
// 红沙（热带红漠）
speckle(T.RED_SAND, [196, 110, 56], 12, 631);
// 热带草原草方块（暖黄橄榄草皮）
speckle(T.SAVANNA_GRASS_TOP, [154, 152, 66], 13, 632);
drawTurfSide(T.SAVANNA_GRASS_SIDE, [154, 152, 66], [134, 96, 67], 633);
// 灰化土（针叶林落叶腐殖土）
speckle(T.PODZOL_TOP, [118, 84, 48], 14, 634);
drawTurfSide(T.PODZOL_SIDE, [118, 84, 48], [134, 96, 67], 635);
// 冻土（寒带冻结土层 + 细密冰晶脉）
{
  const [ox, oy] = tileOrigin(T.PERMAFROST);
  const rng = mulberry32(636);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 16;
      const frost = ((x * 3 + y * 5) % 13 === 0) && rng() < 0.65;
      if (frost) px(ox, oy, x, y, 162 + n, 190 + n, 208 + n);
      else px(ox, oy, x, y, 92 + n, 90 + n, 94 + n);
    }
  }
}
// 苔原苔藓土（灰绿地衣苔藓 + 冻土底）
speckle(T.TUNDRA_MOSS_TOP, [106, 124, 92], 14, 637);
drawTurfSide(T.TUNDRA_MOSS_SIDE, [106, 124, 92], [92, 90, 94], 638);
// 蕨（雨林/针叶林/沼泽羽状蕨叶）
{
  const [ox, oy] = tileOrigin(T.FERN);
  g.clearRect(ox, oy, TILE, TILE);
  const fronds = [
    [[8, 15], [7, 12], [5, 9], [3, 6], [2, 4]],
    [[8, 15], [9, 12], [11, 9], [13, 6], [14, 4]],
    [[8, 15], [8, 11], [8, 7], [7, 3]],
    [[7, 13], [5, 11], [2, 10]],
    [[9, 13], [11, 11], [14, 10]],
  ];
  for (const frond of fronds) {
    for (let i = 0; i < frond.length; i++) {
      const [fx, fy] = frond[i];
      const shade = i * 9;
      px(ox, oy, fx, fy, 42 + shade, 118 + shade, 42 + shade * 0.5);
      if (fx > 0) px(ox, oy, fx - 1, fy, 34 + shade, 96 + shade, 36 + shade * 0.4);
      if (fx < 15) px(ox, oy, fx + 1, fy, 48 + shade, 128 + shade, 48 + shade * 0.5);
    }
  }
}
// 枯萎的灌木（热带沙漠/干旱荒原）
{
  const [ox, oy] = tileOrigin(T.DEAD_BUSH);
  g.clearRect(ox, oy, TILE, TILE);
  const twigs = [
    [8, 15], [8, 14], [7, 13], [8, 13], [9, 12], [6, 12], [5, 11], [4, 9], [3, 8],
    [10, 11], [11, 10], [12, 8], [13, 7], [7, 11], [7, 9], [6, 7], [9, 10], [9, 8], [10, 6],
  ];
  for (const [tx, ty] of twigs) px(ox, oy, tx, ty, 122, 84, 48);
}
// 芦苇（沼泽与水岸湿地植物）
{
  const [ox, oy] = tileOrigin(T.REED);
  g.clearRect(ox, oy, TILE, TILE);
  for (const [sx, topY, cattail] of [[4, 4, true], [8, 2, false], [12, 5, true]]) {
    for (let y = topY; y < TILE; y++) {
      px(ox, oy, sx, y, 74, 122, 54);
      if (y > 9 && sx > 0) px(ox, oy, sx - 1, y, 58, 104, 44);
    }
    if (cattail) {
      for (let y = topY; y <= topY + 2; y++) {
        px(ox, oy, sx, y, 108, 68, 42);
        if (sx + 1 < TILE) px(ox, oy, sx + 1, y, 92, 56, 34);
      }
    }
  }
  // 气候带树苗（透明底，交叉面渲染，各树种独立形态与配色）
  const drawSapling = (ti, stemColor, leafPalette, shape = 'standard') => {
    const stem = shape === 'acacia'
      ? [[7, 15], [7, 14], [8, 13], [8, 12], [9, 11], [6, 12]]
      : shape === 'mangrove'
        ? [[6, 15], [9, 15], [7, 14], [8, 14], [7, 13], [8, 12], [7, 11]]
        : shape === 'poplar'
          ? [[7, 15], [8, 15], [7, 14], [8, 14], [7, 13], [8, 12], [7, 11], [8, 10]]
          : shape === 'pine'
            ? [[7, 15], [8, 15], [7, 14], [8, 13], [7, 12], [8, 11], [7, 10]]
            : shape === 'dark_oak'
              ? [[7, 15], [8, 15], [7, 14], [8, 14], [7, 13], [8, 13], [7, 12], [8, 12]]
              : [[7, 15], [7, 14], [8, 14], [8, 13], [7, 12], [8, 11]];
    for (const [x, y] of stem) plantPixel(ti, x, y, ...stemColor);
    const leaves = shape === 'conifer'
      ? [
          [7, 4], [8, 4], [6, 5], [7, 5], [8, 5], [9, 5],
          [6, 6], [7, 6], [8, 6], [9, 6],
          [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7],
          [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8],
          [4, 9], [5, 9], [6, 9], [7, 9], [8, 9], [9, 9], [10, 9], [11, 9],
          [4, 10], [5, 10], [6, 10], [9, 10], [10, 10], [11, 10],
          [5, 11], [6, 11], [9, 11], [10, 11],
        ]
      : shape === 'pine'
        ? [
            [7, 4], [8, 4], [6, 5], [7, 5], [8, 5], [9, 5],
            [5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [10, 6],
            [4, 7], [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7], [11, 7],
            [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8],
            [6, 9], [7, 9], [8, 9], [9, 9],
          ]
        : shape === 'poplar'
          ? [
              [7, 3], [8, 3], [6, 4], [7, 4], [8, 4], [9, 4],
              [6, 5], [7, 5], [8, 5], [9, 5],
              [5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [10, 6],
              [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7],
              [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8],
              [6, 9], [7, 9], [8, 9], [9, 9], [6, 10], [9, 10],
            ]
          : shape === 'acacia'
            ? [
                [4, 7], [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7], [11, 7], [12, 7],
                [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8], [11, 8],
                [3, 9], [4, 9], [5, 9], [9, 9], [10, 9], [11, 9], [12, 9],
                [4, 10], [5, 10], [10, 10], [11, 10],
              ]
            : [
                [5, 11], [6, 11], [7, 11], [8, 11], [9, 11], [10, 11],
                [4, 10], [5, 10], [6, 10], [7, 10], [8, 10], [9, 10], [10, 10], [11, 10],
                [5, 9], [6, 9], [7, 9], [8, 9], [9, 9], [10, 9],
                [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8],
                [6, 7], [7, 7], [8, 7], [9, 7], [7, 6], [8, 6],
              ];
    leaves.forEach(([x, y], i) => {
      const c = leafPalette[i % leafPalette.length];
      plantPixel(ti, x, y, ...c);
    });
  };
  drawSapling(T.JUNGLE_SAPLING, [104, 78, 46], [[34, 134, 34], [52, 162, 42], [24, 108, 28]]);
  drawSapling(T.ACACIA_SAPLING, [112, 104, 94], [[118, 134, 46], [142, 152, 54], [94, 112, 38]], 'acacia');
  drawSapling(T.MANGROVE_SAPLING, [92, 62, 46], [[46, 118, 42], [68, 142, 56], [36, 96, 36]], 'mangrove');
  drawSapling(T.DARK_OAK_SAPLING, [64, 44, 26], [[32, 76, 26], [46, 98, 36], [24, 58, 20]], 'dark_oak');
  drawSapling(T.POPLAR_SAPLING, [126, 116, 98], [[98, 158, 44], [218, 178, 44], [134, 178, 56]], 'poplar');
  drawSapling(T.BIRCH_SAPLING, [214, 210, 202], [[92, 152, 68], [116, 174, 84], [72, 128, 54]]);
  drawSapling(T.SPRUCE_SAPLING, [72, 48, 30], [[38, 82, 52], [52, 102, 66], [28, 64, 42]], 'conifer');
  drawSapling(T.PINE_SAPLING, [96, 62, 38], [[44, 98, 72], [62, 120, 88], [34, 78, 58]], 'pine');
}

/** 构建 512×512 镂空高清树叶图集，并同步降采样到主图集的 16×16 树叶槽位 */
const leafAtlas = buildLeafAtlas(g, tileOrigin, TILE, {
  [BLOCK.LEAVES]: T.LEAVES,
  [BLOCK.JUNGLE_LEAVES]: T.JUNGLE_LEAVES,
  [BLOCK.ACACIA_LEAVES]: T.ACACIA_LEAVES,
  [BLOCK.MANGROVE_LEAVES]: T.MANGROVE_LEAVES,
  [BLOCK.DARK_OAK_LEAVES]: T.DARK_OAK_LEAVES,
  [BLOCK.POPLAR_LEAVES]: T.POPLAR_LEAVES,
  [BLOCK.POPLAR_LEAVES_GOLD]: T.POPLAR_LEAVES_GOLD,
  [BLOCK.POPLAR_LEAVES_AMBER]: T.POPLAR_LEAVES_AMBER,
  [BLOCK.BIRCH_LEAVES]: T.BIRCH_LEAVES,
  [BLOCK.SPRUCE_LEAVES]: T.SPRUCE_LEAVES,
  [BLOCK.PINE_LEAVES]: T.PINE_LEAVES,
});
export const leafAtlasCanvas = leafAtlas.canvas;

/** 导出图集画布（HUD 缩略图用） */
export const atlasCanvas = atlas;

// ---------- 纹理与材质 ----------
const texture = new THREE.CanvasTexture(atlas);
texture.magFilter = THREE.NearestFilter;
texture.minFilter = THREE.NearestFilter;
texture.generateMipmaps = false;
texture.colorSpace = THREE.SRGBColorSpace;

/**
 * Better Leaves 像素树叶纹理（256×256 最近邻锐利像素：16×16 方块面 + 32×32 蓬松交叉叶簇）。
 */
export const leafTexture = new THREE.DataTexture(
  leafAtlas.textureData, LEAF_ATLAS_SIZE, LEAF_ATLAS_SIZE, THREE.RGBAFormat,
);
leafTexture.magFilter = THREE.NearestFilter;
leafTexture.minFilter = THREE.NearestFilter;
leafTexture.generateMipmaps = false;
leafTexture.colorSpace = THREE.SRGBColorSpace;
leafTexture.userData.shared = true;
leafTexture.needsUpdate = true;

// 每个贴图的 UV 范围（内缩 1/4 像素防渗色）
const INSET = 0.25 / (COLS * TILE);
export const TILE_UV = [];
for (let ti = 0; ti < COLS * COLS; ti++) {
  const col = ti % COLS, row = (ti / COLS) | 0;
  TILE_UV.push({
    u0: col / COLS + INSET, u1: (col + 1) / COLS - INSET,
    v0: 1 - (row + 1) / COLS + INSET, v1: 1 - row / COLS - INSET,
  });
}

/** 不透明方块材质（光照烘焙进顶点色；掉落物等不使用动态光照的物件） */
export const matOpaque = new THREE.MeshBasicMaterial({ map: texture, vertexColors: true });

/** 半透明方块材质（水 / 玻璃；掉落物等不使用动态光照的物件） */
export const matTrans = new THREE.MeshBasicMaterial({
  map: texture, vertexColors: true,
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
});

/** 镂空蓬松像素树叶材质（掉落物 / 预览用，双面 + Alpha Test 硬裁切） */
export const matLeaves = new THREE.MeshBasicMaterial({
  map: leafTexture, vertexColors: true, alphaTest: LEAF_ALPHA_TEST, side: THREE.DoubleSide,
});

// ---------- 动态光照材质（天空光 + 方块光） ----------
function blankShadowTexture() {
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 全局光照 uniform：昼夜天空亮度 / 玩家亮度设置 / 太阳方向阴影。
 * uSunShadowStrength 为 0 时完全不采样阴影贴图，便于在菜单里关闭阴影。
 */
export const lightUniforms = {
  uDayLight: { value: 1 },
  uBrightness: { value: 0.5 },
  uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
  uSunVisibility: { value: 1 },
  uSunShadowMap: { value: blankShadowTexture() },
  uSunShadowMatrix: { value: new THREE.Matrix4() },
  uSunShadowTexel: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
  uSunShadowRange: { value: 456 },
  uSunShadowStrength: { value: 0 },
};

/**
 * 区块网格专用材质：在标准 MeshBasicMaterial 上注入逐顶点光照。
 * 顶点颜色继续承担面明暗与 AO；aLightSky / aLightBlock 为 0..1 的光照强度。
 */
function makeChunkMaterial(kind) {
  const transparent = kind === 'trans';
  const leaves = kind === 'leaves';
  const m = new THREE.MeshBasicMaterial({
    map: leaves ? leafTexture : texture,
    vertexColors: true,
    ...(leaves ? { alphaTest: LEAF_ALPHA_TEST, side: THREE.DoubleSide } : {}),
    ...(transparent ? { transparent: true, depthWrite: false, side: THREE.DoubleSide } : {}),
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uDayLight = lightUniforms.uDayLight;
    shader.uniforms.uBrightness = lightUniforms.uBrightness;
    shader.uniforms.uSunDirection = lightUniforms.uSunDirection;
    shader.uniforms.uSunVisibility = lightUniforms.uSunVisibility;
    shader.uniforms.uSunShadowMap = lightUniforms.uSunShadowMap;
    shader.uniforms.uSunShadowMatrix = lightUniforms.uSunShadowMatrix;
    shader.uniforms.uSunShadowTexel = lightUniforms.uSunShadowTexel;
    shader.uniforms.uSunShadowRange = lightUniforms.uSunShadowRange;
    shader.uniforms.uSunShadowStrength = lightUniforms.uSunShadowStrength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aLightSky;
attribute float aLightBlock;
varying float vLightSky;
varying float vLightBlock;
varying vec3 vSunWorldPosition;
varying vec3 vSunWorldNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vSunWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSunWorldNormal = normalize(mat3(modelMatrix) * normal);
vLightSky = aLightSky;
vLightBlock = aLightBlock;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
#include <packing>
varying float vLightSky;
varying float vLightBlock;
varying vec3 vSunWorldPosition;
varying vec3 vSunWorldNormal;
uniform float uDayLight;
uniform float uBrightness;
uniform vec3 uSunDirection;
uniform float uSunVisibility;
uniform sampler2D uSunShadowMap;
uniform mat4 uSunShadowMatrix;
uniform vec2 uSunShadowTexel;
uniform float uSunShadowRange;
uniform float uSunShadowStrength;

float sunShadowFactor(vec3 worldPosition, vec3 normal) {
  if (uSunShadowStrength <= 0.001) return 1.0;
  vec4 shadowCoord = uSunShadowMatrix * vec4(worldPosition + normal * 0.06, 1.0);
  vec3 projected = shadowCoord.xyz / shadowCoord.w;
  if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0
    || projected.z < 0.0 || projected.z > 1.0) return 1.0;
  // 2x2 PCF：既软化方块边缘，也避开深度贴图的锯齿。
  vec2 base = projected.xy - uSunShadowTexel * 0.5;
  // 阴影相机在低太阳时覆盖更远，深度偏差按视锥长度换算，避免低角度下影子脱离物体。
  float facing = clamp(dot(normalize(normal), uSunDirection), 0.0, 1.0);
  float bias = (0.18 + 0.45 * (1.0 - facing)) / max(1.0, uSunShadowRange);
  float lit = 0.0;
  lit += step(projected.z - bias, unpackRGBAToDepth(texture2D(uSunShadowMap, base)));
  lit += step(projected.z - bias, unpackRGBAToDepth(texture2D(uSunShadowMap, base + vec2(uSunShadowTexel.x, 0.0))));
  lit += step(projected.z - bias, unpackRGBAToDepth(texture2D(uSunShadowMap, base + vec2(0.0, uSunShadowTexel.y))));
  lit += step(projected.z - bias, unpackRGBAToDepth(texture2D(uSunShadowMap, base + uSunShadowTexel)));
  return mix(1.0, lit * 0.25, uSunShadowStrength);
}`)
      .replace('#include <color_fragment>', leaves ? `#include <color_fragment>
// 高清树叶：柔和次表面散射与日光透叶微暖高光，避免方盒式生硬暗面
float lightFloor = mix(0.02, 0.20, uBrightness);
float lightCurve = mix(1.9, 1.15, uBrightness);
float skyLevel = lightFloor + (1.0 - lightFloor) * pow(vLightSky, lightCurve);
float blockLevel = lightFloor + (1.0 - lightFloor) * pow(vLightBlock, lightCurve);
vec3 sunNormal = normalize(vSunWorldNormal);
if (!gl_FrontFacing) sunNormal = -sunNormal;
float sunFacing = clamp(dot(sunNormal, uSunDirection), 0.0, 1.0);
float sunShadow = mix(0.65, 1.0, sunShadowFactor(vSunWorldPosition, sunNormal));
float foliageShade = mix(0.84, 1.05, sunFacing);
float sunSky = skyLevel * uDayLight * uSunVisibility * sunShadow * foliageShade;
float lightLevel = max(sunSky, blockLevel);
float translucency = skyLevel * uDayLight * uSunVisibility * sunShadow * 0.06;
diffuseColor.rgb = diffuseColor.rgb * lightLevel + diffuseColor.rgb * vec3(1.12, 1.08, 0.82) * translucency;` : `#include <color_fragment>
// 原版风格：天空光受昼夜影响，方块光（火把）恒定；取两者较亮值
float lightFloor = mix(0.02, 0.20, uBrightness);
float lightCurve = mix(1.9, 1.15, uBrightness);
float skyLevel = lightFloor + (1.0 - lightFloor) * pow(vLightSky, lightCurve);
float blockLevel = lightFloor + (1.0 - lightFloor) * pow(vLightBlock, lightCurve);
vec3 sunNormal = normalize(vSunWorldNormal);
if (!gl_FrontFacing) sunNormal = -sunNormal;
float sunFacing = clamp(dot(sunNormal, uSunDirection), 0.0, 1.0);
float sunShadow = sunShadowFactor(vSunWorldPosition, sunNormal);
float sunSky = skyLevel * uDayLight * uSunVisibility * sunShadow * mix(0.72, 1.0, sunFacing);
float lightLevel = max(sunSky, blockLevel);
diffuseColor.rgb *= lightLevel;`);
  };
  m.customProgramCacheKey = () => leaves ? 'mineweb-light-leaves' : (transparent ? 'mineweb-light-trans' : 'mineweb-light-opaque');
  return m;
}

/** 不透明区块材质（带动态光照） */
export const matChunkOpaque = makeChunkMaterial('opaque');

/** 半透明区块材质（带动态光照） */
export const matChunkTrans = makeChunkMaterial('trans');

/** 镂空树叶区块材质（不透明队列 Early-Z + Alpha Test 裁切 + 柔和日光透叶光照） */
export const matChunkLeaves = makeChunkMaterial('leaves');

// ---------- 方块注册表 ----------
// solid: 碰撞　transparent: 邻面剔除　cross: 交叉面渲染（作物）
// hard: 挖掘耗时（秒）　drop: 掉落物ID（缺省=自身，0=无）
// dropBonus: 额外掉落数量与概率（缺省固定掉 1 个）
// dropAlt: 按概率替换默认掉落的物品（chance 命中后不再掉默认物品）
// mat: 适配工具类型　minTier: 需要的镐等级（否则无掉落）
// falling: 失去支撑时下落（沙子 / 沙砾）
/** 矿石稀有额外掉落：2 个 10% / 3 个 5% / 4 个 1% / 5 个 0.1%，其余 1 个 */
const ORE_DROP_BONUS = [[2, 0.10], [3, 0.05], [4, 0.01], [5, 0.001]];
export const BLOCKS = [
  { name: '空气',     solid: false, transparent: true,  tiles: null, hard: Infinity, drop: 0 },
  { name: '草方块',   solid: true,  transparent: false, tiles: { top: T.GRASS_TOP, side: T.GRASS_SIDE, bottom: T.DIRT }, hard: 0.9, drop: BLOCK.DIRT, mat: 'dirt' },
  { name: '泥土',     solid: true,  transparent: false, tiles: { top: T.DIRT, side: T.DIRT, bottom: T.DIRT }, hard: 0.75, mat: 'dirt' },
  { name: '石头',     solid: true,  transparent: false, tiles: { top: T.STONE, side: T.STONE, bottom: T.STONE }, hard: 3, drop: BLOCK.COBBLE, mat: 'stone', minTier: 1 },
  { name: '圆石',     solid: true,  transparent: false, tiles: { top: T.COBBLE, side: T.COBBLE, bottom: T.COBBLE }, hard: 3.5, mat: 'stone', minTier: 1 },
  { name: '沙子',     solid: true,  transparent: false, tiles: { top: T.SAND, side: T.SAND, bottom: T.SAND }, hard: 0.75, mat: 'dirt', falling: true },
  { name: '橡木原木', solid: true,  transparent: false, tiles: { top: T.LOG_TOP, side: T.LOG_SIDE, bottom: T.LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '橡树树叶', solid: true,  transparent: false, foliage: true, tiles: { top: T.LEAVES, side: T.LEAVES, bottom: T.LEAVES }, hard: 0.35, opacity: 1 },
  { name: '橡木木板', solid: true,  transparent: false, tiles: { top: T.PLANKS, side: T.PLANKS, bottom: T.PLANKS }, hard: 3, mat: 'wood' },
  { name: '玻璃',     solid: true,  transparent: true,  tiles: { top: T.GLASS, side: T.GLASS, bottom: T.GLASS }, hard: 0.5 },
  { name: '水',       solid: false, transparent: true,  tiles: { top: T.WATER, side: T.WATER, bottom: T.WATER }, hard: Infinity, drop: 0, opacity: 1 },
  { name: '基岩',     solid: true,  transparent: false, tiles: { top: T.BEDROCK, side: T.BEDROCK, bottom: T.BEDROCK }, hard: Infinity },
  { name: '煤矿石',   solid: true,  transparent: false, tiles: { top: T.COAL_ORE, side: T.COAL_ORE, bottom: T.COAL_ORE }, hard: 4, drop: 104, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 1 },
  { name: '铁矿石',   solid: true,  transparent: false, tiles: { top: T.IRON_ORE, side: T.IRON_ORE, bottom: T.IRON_ORE }, hard: 4.5, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 2 },
  { name: '金矿石',   solid: true,  transparent: false, tiles: { top: T.GOLD_ORE, side: T.GOLD_ORE, bottom: T.GOLD_ORE }, hard: 4.5, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 2 },
  { name: '钻石矿石', solid: true,  transparent: false, tiles: { top: T.DIAMOND_ORE, side: T.DIAMOND_ORE, bottom: T.DIAMOND_ORE }, hard: 5, drop: 107, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 3 },
  { name: '羊毛',     solid: true,  transparent: false, tiles: { top: T.WOOL, side: T.WOOL, bottom: T.WOOL }, hard: 0.8 },
  { name: '熔炉',     solid: true,  transparent: false, tiles: { top: T.FURNACE_TOP, side: T.FURNACE_SIDE, bottom: T.FURNACE_TOP }, hard: 3.5, mat: 'stone', minTier: 1 },
  { name: '红石灯',   solid: true,  transparent: false, tiles: { top: T.LAMP_OFF, side: T.LAMP_OFF, bottom: T.LAMP_OFF }, hard: 0.8 },
  { name: '红石灯(亮)', solid: true, transparent: false, tiles: { top: T.LAMP_ON, side: T.LAMP_ON, bottom: T.LAMP_ON }, hard: 0.8, drop: BLOCK.LAMP_OFF, light: 15 },
  { name: '小麦苗',   solid: false, transparent: true,  tiles: { top: T.CROP1, side: T.CROP1, bottom: T.CROP1 }, hard: 0.05, drop: 0, cross: true },
  { name: '小麦',     solid: false, transparent: true,  tiles: { top: T.CROP2, side: T.CROP2, bottom: T.CROP2 }, hard: 0.05, drop: 0, cross: true },
  { name: '成熟小麦', solid: false, transparent: true,  tiles: { top: T.CROP3, side: T.CROP3, bottom: T.CROP3 }, hard: 0.05, drop: 0, cross: true },
  { name: '雪',       solid: true,  transparent: false, tiles: { top: T.SNOW, side: T.SNOW, bottom: T.SNOW }, hard: 0.5, mat: 'dirt' },
  { name: '仙人掌',   solid: true,  transparent: true,  tiles: { top: T.CACTUS, side: T.CACTUS, bottom: T.CACTUS }, hard: 0.4, cross: true },
  { name: '工作台',   solid: true,  transparent: false, tiles: { top: T.CRAFTING_TOP, side: T.CRAFTING_SIDE, bottom: T.PLANKS }, hard: 2.5, mat: 'wood' },
  { name: '耕地',     solid: true,  transparent: false, tiles: { top: T.FARMLAND, side: T.DIRT, bottom: T.DIRT }, hard: 0.6, drop: BLOCK.DIRT, mat: 'dirt' },
  { name: '橡树树苗', solid: false, transparent: true,  tiles: { top: T.SAPLING, side: T.SAPLING, bottom: T.SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '杂草',     solid: false, transparent: true,  tiles: { top: T.TALL_GRASS, side: T.TALL_GRASS, bottom: T.TALL_GRASS }, hard: 0.02, cross: true, crossHeight: 0.7, drop: 0 },
  { name: '蒲公英',   solid: false, transparent: true,  tiles: { top: T.FLOWER_YELLOW, side: T.FLOWER_YELLOW, bottom: T.FLOWER_YELLOW }, hard: 0.02, cross: true, crossHeight: 0.75 },
  { name: '虞美人',   solid: false, transparent: true,  tiles: { top: T.FLOWER_RED, side: T.FLOWER_RED, bottom: T.FLOWER_RED }, hard: 0.02, cross: true, crossHeight: 0.75 },
  { name: '火把',     solid: false, transparent: true,  tiles: { top: T.TORCH, side: T.TORCH, bottom: T.TORCH }, hard: 0.1, cross: true, crossHeight: 0.7, light: 14 },
  { name: '石砖',     solid: true,  transparent: false, tiles: { top: T.STONE_BRICKS, side: T.STONE_BRICKS, bottom: T.STONE_BRICKS }, hard: 3.5, mat: 'stone', minTier: 1 },
  // 橡木建筑系列：partial=true 表示非整方块（渲染进不透明批次，但不遮挡邻面）
  { name: '橡木台阶', solid: true, transparent: true, partial: true, shape: 'slab',
    tiles: { top: T.PLANKS, side: T.PLANKS, bottom: T.PLANKS }, hard: 2, mat: 'wood' },
  { name: '橡木楼梯', solid: true, transparent: true, partial: true, shape: 'stairs',
    tiles: { top: T.PLANKS, side: T.PLANKS, bottom: T.PLANKS }, hard: 2, mat: 'wood' },
  { name: '橡木栅栏', solid: true, transparent: true, partial: true, shape: 'fence',
    tiles: { top: T.PLANKS, side: T.PLANKS, bottom: T.PLANKS }, hard: 2, mat: 'wood' },
  { name: '橡木栅栏门', solid: true, transparent: true, partial: true, shape: 'fenceGate',
    tiles: { top: T.PLANKS, side: T.PLANKS, bottom: T.PLANKS }, hard: 2, mat: 'wood' },
  { name: '橡木门',   solid: true, transparent: true, partial: true, shape: 'door',
    tiles: { top: T.DOOR, side: T.DOOR, bottom: T.DOOR }, hard: 2, mat: 'wood' },
  { name: '橡木活板门', solid: true, transparent: true, partial: true, shape: 'trapdoor',
    tiles: { top: T.TRAPDOOR, side: T.TRAPDOOR, bottom: T.TRAPDOOR }, hard: 2, mat: 'wood' },
  { name: '箱子',     solid: true, transparent: true, partial: true, shape: 'chest',
    tiles: {
      top: T.CHEST_TOP, side: T.CHEST_SIDE, front: T.CHEST_FRONT, bottom: T.CHEST_TOP,
      bigFront: [T.BIG_CHEST_FRONT_L, T.BIG_CHEST_FRONT_R],
      bigBack: [T.BIG_CHEST_BACK_L, T.BIG_CHEST_BACK_R],
      bigTop: [T.BIG_CHEST_TOP_L, T.BIG_CHEST_TOP_R],
    }, hard: 2.5, mat: 'wood' },
  { name: '橡木桶',   solid: true, transparent: true, partial: true, shape: 'barrel',
    tiles: { top: T.BARREL_TOP, side: T.BARREL_SIDE, bottom: T.BARREL_TOP }, hard: 2.5, mat: 'wood' },
  { name: '告示牌',   solid: false, transparent: true, partial: true, shape: 'sign',
    tiles: { top: T.PLANKS, side: T.SIGN, bottom: T.PLANKS, board: T.SIGN, post: T.PLANKS }, hard: 1, mat: 'wood' },
  { name: '书架',     solid: true, transparent: false,
    tiles: { top: T.PLANKS, side: T.BOOKSHELF, bottom: T.PLANKS }, hard: 2.5, mat: 'wood' },
  // 铁制建筑方块（与原版配方/硬度对应）
  { name: '铁块',     solid: true, transparent: false,
    tiles: { top: T.IRON_BLOCK, side: T.IRON_BLOCK, bottom: T.IRON_BLOCK }, hard: 5, mat: 'stone', minTier: 2 },
  { name: '铁栏杆',   solid: true, transparent: true, partial: true, shape: 'bars',
    tiles: { top: T.IRON_BARS, side: T.IRON_BARS, bottom: T.IRON_BARS }, hard: 5, mat: 'stone', minTier: 1 },
  { name: '铁门',     solid: true, transparent: true, partial: true, shape: 'door',
    tiles: { top: T.IRON_DOOR, side: T.IRON_DOOR, bottom: T.IRON_DOOR }, hard: 5, mat: 'stone', minTier: 1,
    knobColor: 0xaeb4be },
  { name: '铁活板门', solid: true, transparent: true, partial: true, shape: 'trapdoor',
    tiles: { top: T.IRON_TRAPDOOR, side: T.IRON_TRAPDOOR, bottom: T.IRON_TRAPDOOR }, hard: 5, mat: 'stone', minTier: 1 },
  { name: '冰块', solid: true, transparent: false, tiles: { top: T.ICE, side: T.ICE, bottom: T.ICE }, hard: 0.8, mat: 'stone' },
  { name: '深板岩', solid: true, transparent: false, tiles: { top: T.DEEPSLATE, side: T.DEEPSLATE, bottom: T.DEEPSLATE }, hard: 4.5, mat: 'stone', minTier: 1 },
  { name: '岩浆', solid: false, transparent: true, partial: true, liquid: true, tiles: { top: T.LAVA, side: T.LAVA, bottom: T.LAVA }, hard: Infinity, drop: 0, opacity: 15, light: 15 },
  { name: '岩浆块', solid: true, transparent: false, tiles: { top: T.MAGMA_BLOCK, side: T.MAGMA_BLOCK, bottom: T.MAGMA_BLOCK }, hard: 1.5, mat: 'stone', minTier: 1, light: 6 },
  { name: '深层煤矿石', solid: true, transparent: false, tiles: { top: T.DEEPSLATE_COAL_ORE, side: T.DEEPSLATE_COAL_ORE, bottom: T.DEEPSLATE_COAL_ORE }, hard: 4.5, drop: 105, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 1 },
  { name: '深层铁矿石', solid: true, transparent: false, tiles: { top: T.DEEPSLATE_IRON_ORE, side: T.DEEPSLATE_IRON_ORE, bottom: T.DEEPSLATE_IRON_ORE }, hard: 5, drop: BLOCK.IRON_ORE, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 2 },
  { name: '深层金矿石', solid: true, transparent: false, tiles: { top: T.DEEPSLATE_GOLD_ORE, side: T.DEEPSLATE_GOLD_ORE, bottom: T.DEEPSLATE_GOLD_ORE }, hard: 5, drop: BLOCK.GOLD_ORE, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 2 },
  { name: '深层钻石矿石', solid: true, transparent: false, tiles: { top: T.DEEPSLATE_DIAMOND_ORE, side: T.DEEPSLATE_DIAMOND_ORE, bottom: T.DEEPSLATE_DIAMOND_ORE }, hard: 5.5, drop: 107, dropBonus: ORE_DROP_BONUS, mat: 'stone', minTier: 3 },
  { name: '顶层雪', solid: true, transparent: true, partial: true, shape: 'snowLayer',
    tiles: { top: T.SNOW, side: T.SNOW, bottom: T.SNOW }, hard: 0.15, mat: 'dirt' },
  { name: '黑曜石', solid: true, transparent: false,
    tiles: { top: T.OBSIDIAN, side: T.OBSIDIAN, bottom: T.OBSIDIAN }, hard: 12, mat: 'stone', minTier: 4 },
  // 原版：沙砾受重力影响，徒手可挖；90% 掉自身、10% 掉燧石
  { name: '沙砾', solid: true, transparent: false,
    tiles: { top: T.GRAVEL, side: T.GRAVEL, bottom: T.GRAVEL }, hard: 0.6, mat: 'dirt', falling: true,
    dropAlt: { id: ITEM.FLINT, chance: 0.1 } },
  // 火山岩：黑石、玄武岩与花岗岩，采集后可作为建筑方块
  { name: '黑石', solid: true, transparent: false,
    tiles: { top: T.BLACKSTONE, side: T.BLACKSTONE, bottom: T.BLACKSTONE }, hard: 3, mat: 'stone', minTier: 1 },
  { name: '玄武岩', solid: true, transparent: false,
    tiles: { top: T.BASALT_TOP, side: T.BASALT_SIDE, bottom: T.BASALT_TOP }, hard: 2.5, mat: 'stone', minTier: 1 },
  { name: '花岗岩', solid: true, transparent: false,
    tiles: { top: T.GRANITE, side: T.GRANITE, bottom: T.GRANITE }, hard: 3.5, mat: 'stone', minTier: 1 },
  // 气候带树木原木 (61..68)
  { name: '丛林原木', solid: true, transparent: false, tiles: { top: T.JUNGLE_LOG_TOP, side: T.JUNGLE_LOG_SIDE, bottom: T.JUNGLE_LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '金合欢原木', solid: true, transparent: false, tiles: { top: T.ACACIA_LOG_TOP, side: T.ACACIA_LOG_SIDE, bottom: T.ACACIA_LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '红树原木', solid: true, transparent: false, tiles: { top: T.MANGROVE_LOG_TOP, side: T.MANGROVE_LOG_SIDE, bottom: T.MANGROVE_LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '深色橡木原木', solid: true, transparent: false, tiles: { top: T.DARK_OAK_LOG_TOP, side: T.DARK_OAK_LOG_SIDE, bottom: T.DARK_OAK_LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '杨木原木', solid: true, transparent: false, tiles: { top: T.POPLAR_LOG_TOP, side: T.POPLAR_LOG_SIDE, bottom: T.POPLAR_LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '白桦原木', solid: true, transparent: false, tiles: { top: T.BIRCH_LOG_TOP, side: T.BIRCH_LOG_SIDE, bottom: T.BIRCH_LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '云杉原木', solid: true, transparent: false, tiles: { top: T.SPRUCE_LOG_TOP, side: T.SPRUCE_LOG_SIDE, bottom: T.SPRUCE_LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '松木原木', solid: true, transparent: false, tiles: { top: T.PINE_LOG_TOP, side: T.PINE_LOG_SIDE, bottom: T.PINE_LOG_TOP }, hard: 3, mat: 'wood' },
  // 气候带树木树叶 (69..76)
  { name: '丛林树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.JUNGLE_LEAVES, side: T.JUNGLE_LEAVES, bottom: T.JUNGLE_LEAVES }, hard: 0.35, opacity: 1 },
  { name: '金合欢树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.ACACIA_LEAVES, side: T.ACACIA_LEAVES, bottom: T.ACACIA_LEAVES }, hard: 0.35, opacity: 1 },
  { name: '红树树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.MANGROVE_LEAVES, side: T.MANGROVE_LEAVES, bottom: T.MANGROVE_LEAVES }, hard: 0.35, opacity: 1 },
  { name: '深色橡树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.DARK_OAK_LEAVES, side: T.DARK_OAK_LEAVES, bottom: T.DARK_OAK_LEAVES }, hard: 0.35, opacity: 1 },
  { name: '杨树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.POPLAR_LEAVES, side: T.POPLAR_LEAVES, bottom: T.POPLAR_LEAVES }, hard: 0.35, opacity: 1 },
  { name: '白桦树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.BIRCH_LEAVES, side: T.BIRCH_LEAVES, bottom: T.BIRCH_LEAVES }, hard: 0.35, opacity: 1 },
  { name: '云杉树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.SPRUCE_LEAVES, side: T.SPRUCE_LEAVES, bottom: T.SPRUCE_LEAVES }, hard: 0.35, opacity: 1 },
  { name: '松树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.PINE_LEAVES, side: T.PINE_LEAVES, bottom: T.PINE_LEAVES }, hard: 0.35, opacity: 1 },
  // 红树根 (77)
  { name: '红树根', solid: true, transparent: false, tiles: { top: T.MANGROVE_ROOTS, side: T.MANGROVE_ROOTS, bottom: T.MANGROVE_ROOTS }, hard: 1.0, mat: 'wood' },
  // 气候带地貌方块 (78..83)
  { name: '泥巴', solid: true, transparent: false, tiles: { top: T.MUD, side: T.MUD, bottom: T.MUD }, hard: 0.75, mat: 'dirt' },
  { name: '红沙', solid: true, transparent: false, tiles: { top: T.RED_SAND, side: T.RED_SAND, bottom: T.RED_SAND }, hard: 0.75, mat: 'dirt', falling: true },
  { name: '热带草原草方块', solid: true, transparent: false, tiles: { top: T.SAVANNA_GRASS_TOP, side: T.SAVANNA_GRASS_SIDE, bottom: T.DIRT }, hard: 0.9, drop: BLOCK.DIRT, mat: 'dirt' },
  { name: '灰化土', solid: true, transparent: false, tiles: { top: T.PODZOL_TOP, side: T.PODZOL_SIDE, bottom: T.DIRT }, hard: 0.85, drop: BLOCK.DIRT, mat: 'dirt' },
  { name: '冻土', solid: true, transparent: false, tiles: { top: T.PERMAFROST, side: T.PERMAFROST, bottom: T.PERMAFROST }, hard: 1.4, mat: 'dirt' },
  { name: '苔原苔藓土', solid: true, transparent: false, tiles: { top: T.TUNDRA_MOSS_TOP, side: T.TUNDRA_MOSS_SIDE, bottom: T.PERMAFROST }, hard: 1.0, drop: BLOCK.PERMAFROST, mat: 'dirt' },
  // 气候带植物 (84..86)
  { name: '蕨', solid: false, transparent: true, tiles: { top: T.FERN, side: T.FERN, bottom: T.FERN }, hard: 0.02, cross: true, crossHeight: 0.75, drop: 0 },
  { name: '枯萎的灌木', solid: false, transparent: true, tiles: { top: T.DEAD_BUSH, side: T.DEAD_BUSH, bottom: T.DEAD_BUSH }, hard: 0.02, cross: true, crossHeight: 0.7, drop: 0 },
  { name: '芦苇', solid: false, transparent: true, tiles: { top: T.REED, side: T.REED, bottom: T.REED }, hard: 0.05, cross: true, crossHeight: 0.95, drop: 0 },
  { name: '金黄杨树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.POPLAR_LEAVES_GOLD, side: T.POPLAR_LEAVES_GOLD, bottom: T.POPLAR_LEAVES_GOLD }, hard: 0.35, opacity: 1 },
  { name: '橙红杨树叶', solid: true, transparent: false, foliage: true, tiles: { top: T.POPLAR_LEAVES_AMBER, side: T.POPLAR_LEAVES_AMBER, bottom: T.POPLAR_LEAVES_AMBER }, hard: 0.35, opacity: 1 },
  // 气候带树苗 (89..96)
  { name: '丛林树苗', solid: false, transparent: true, tiles: { top: T.JUNGLE_SAPLING, side: T.JUNGLE_SAPLING, bottom: T.JUNGLE_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '金合欢树苗', solid: false, transparent: true, tiles: { top: T.ACACIA_SAPLING, side: T.ACACIA_SAPLING, bottom: T.ACACIA_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '红树树苗', solid: false, transparent: true, tiles: { top: T.MANGROVE_SAPLING, side: T.MANGROVE_SAPLING, bottom: T.MANGROVE_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '深色橡木树苗', solid: false, transparent: true, tiles: { top: T.DARK_OAK_SAPLING, side: T.DARK_OAK_SAPLING, bottom: T.DARK_OAK_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '杨树树苗', solid: false, transparent: true, tiles: { top: T.POPLAR_SAPLING, side: T.POPLAR_SAPLING, bottom: T.POPLAR_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '白桦树苗', solid: false, transparent: true, tiles: { top: T.BIRCH_SAPLING, side: T.BIRCH_SAPLING, bottom: T.BIRCH_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '云杉树苗', solid: false, transparent: true, tiles: { top: T.SPRUCE_SAPLING, side: T.SPRUCE_SAPLING, bottom: T.SPRUCE_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
  { name: '松树树苗', solid: false, transparent: true, tiles: { top: T.PINE_SAPLING, side: T.PINE_SAPLING, bottom: T.PINE_SAPLING }, hard: 0.1, cross: true, crossHeight: 0.55 },
];

// ---------- 光照属性表 ----------
// 15 = 完全不透光；0 = 完全透明；1 = 树叶/水等额外衰减 1 级
export const LIGHT_OPACITY = new Uint8Array(BLOCKS.length);
// 方块自身发光等级（火把 14、亮着的红石灯 15）
export const LIGHT_EMIT = new Uint8Array(BLOCKS.length);
for (let i = 0; i < BLOCKS.length; i++) {
  const def = BLOCKS[i];
  if (!def) continue;
  LIGHT_OPACITY[i] = def.opacity !== undefined ? def.opacity : (def.transparent ? 0 : 15);
  LIGHT_EMIT[i] = def.light || 0;
}

// ---------- 非方块物品（食物 / 材料 / 工具 / 麦种） ----------
export const ITEMS = {
  [ITEM.PORK]: { name: '生猪排', food: 4 },
  [ITEM.BEEF]: { name: '生牛肉', food: 4 },
  [ITEM.ROTTEN_FLESH]: { name: '腐肉', food: 2 },
  [ITEM.COAL]: { name: '煤' },
  [ITEM.IRON_INGOT]: { name: '铁锭' },
  [ITEM.GOLD_INGOT]: { name: '金锭' },
  [ITEM.DIAMOND]: { name: '钻石' },
  [ITEM.STICK]: { name: '木棍' },
  [ITEM.WOOD_PICKAXE]: { name: '木镐', tool: 'pickaxe', tier: 1 },
  [ITEM.STONE_PICKAXE]: { name: '石镐', tool: 'pickaxe', tier: 2 },
  [ITEM.IRON_PICKAXE]: { name: '铁镐', tool: 'pickaxe', tier: 3 },
  [ITEM.DIAMOND_PICKAXE]: { name: '钻石镐', tool: 'pickaxe', tier: 4 },
  [ITEM.WOOD_AXE]: { name: '木斧', tool: 'axe', tier: 1 },
  [ITEM.STONE_AXE]: { name: '石斧', tool: 'axe', tier: 2 },
  [ITEM.IRON_AXE]: { name: '铁斧', tool: 'axe', tier: 3 },
  [ITEM.DIAMOND_AXE]: { name: '钻石斧', tool: 'axe', tier: 4 },
  [ITEM.WOOD_SHOVEL]: { name: '木铲', tool: 'shovel', tier: 1 },
  [ITEM.STONE_SHOVEL]: { name: '石铲', tool: 'shovel', tier: 2 },
  [ITEM.IRON_SHOVEL]: { name: '铁铲', tool: 'shovel', tier: 3 },
  [ITEM.DIAMOND_SHOVEL]: { name: '钻石铲', tool: 'shovel', tier: 4 },
  [ITEM.SEEDS]: { name: '麦种' },
  [ITEM.WHEAT]: { name: '小麦' },
  [ITEM.BREAD]: { name: '面包', food: 6 },
  [ITEM.COOKED_PORK]: { name: '熟猪排', food: 8 },
  [ITEM.STEAK]: { name: '牛排', food: 8 },
  [ITEM.MUTTON]: { name: '生羊肉', food: 4 },
  [ITEM.COOKED_MUTTON]: { name: '熟羊肉', food: 8 },
  [ITEM.WOOD_SWORD]: { name: '木剑', tool: 'sword', tier: 1, damage: 4 },
  [ITEM.STONE_SWORD]: { name: '石剑', tool: 'sword', tier: 2, damage: 5 },
  [ITEM.IRON_SWORD]: { name: '铁剑', tool: 'sword', tier: 3, damage: 6 },
  [ITEM.DIAMOND_SWORD]: { name: '钻石剑', tool: 'sword', tier: 4, damage: 7 },
  [ITEM.WOOD_HOE]: { name: '木锄', tool: 'hoe', tier: 1 },
  [ITEM.STONE_HOE]: { name: '石锄', tool: 'hoe', tier: 2 },
  [ITEM.IRON_HOE]: { name: '铁锄', tool: 'hoe', tier: 3 },
  [ITEM.DIAMOND_HOE]: { name: '钻石锄', tool: 'hoe', tier: 4 },
  [ITEM.BONE]: { name: '骨头' },
  [ITEM.BONE_MEAL]: { name: '骨粉' },
  [ITEM.LEATHER]: { name: '皮革' },
  [ITEM.BOOK]: { name: '书' },
  [ITEM.BOAT]: { name: '橡木船' },
  [ITEM.BOWL]: { name: '木碗' },
  [ITEM.WOOD_BUCKET]: {
    name: '木桶', bucket: true, canHoldLava: false, bucketLiquid: null,
    bucketWaterId: ITEM.WOOD_BUCKET_WATER, bucketEmpty: ITEM.WOOD_BUCKET,
    bucketWater: false, bucketOther: ITEM.WOOD_BUCKET_WATER,
  },
  [ITEM.WOOD_BUCKET_WATER]: {
    name: '木桶（水）', bucket: true, bucketLiquid: BLOCK.WATER, bucketEmpty: ITEM.WOOD_BUCKET,
    bucketWater: true, bucketOther: ITEM.WOOD_BUCKET,
  },
  [ITEM.IRON_BUCKET]: {
    name: '铁桶', bucket: true, canHoldLava: true, bucketLiquid: null,
    bucketWaterId: ITEM.IRON_BUCKET_WATER, bucketLavaId: ITEM.IRON_BUCKET_LAVA, bucketEmpty: ITEM.IRON_BUCKET,
    bucketWater: false, bucketOther: ITEM.IRON_BUCKET_WATER,
  },
  [ITEM.IRON_BUCKET_WATER]: {
    name: '铁桶（水）', bucket: true, bucketLiquid: BLOCK.WATER, bucketEmpty: ITEM.IRON_BUCKET,
    bucketWater: true, bucketOther: ITEM.IRON_BUCKET,
  },
  [ITEM.IRON_BUCKET_LAVA]: {
    name: '铁桶（岩浆）', bucket: true, bucketLiquid: BLOCK.LAVA, bucketLava: true, bucketEmpty: ITEM.IRON_BUCKET,
    bucketWater: false, bucketOther: ITEM.IRON_BUCKET,
  },
  [ITEM.IRON_NUGGET]: { name: '铁粒' },
  [ITEM.IRON_HELMET]: { name: '铁头盔', armor: 'helmet', defense: 2 },
  [ITEM.IRON_CHESTPLATE]: { name: '铁胸甲', armor: 'chest', defense: 6 },
  [ITEM.IRON_LEGGINGS]: { name: '铁护腿', armor: 'legs', defense: 5 },
  [ITEM.IRON_BOOTS]: { name: '铁靴子', armor: 'boots', defense: 2 },
  [ITEM.CHICKEN]: { name: '鸡肉', food: 3 },
  [ITEM.COOKED_CHICKEN]: { name: '熟鸡肉', food: 6 },
  [ITEM.DUCK]: { name: '鸭肉', food: 3 },
  [ITEM.COOKED_DUCK]: { name: '熟鸭肉', food: 7 },
  [ITEM.GOOSE]: { name: '鹅肉', food: 4 },
  [ITEM.COOKED_GOOSE]: { name: '熟鹅肉', food: 8 },
  [ITEM.FEATHER]: { name: '羽毛' },
  [ITEM.EGG]: { name: '鸡蛋', food: 2 },
  [ITEM.DUCK_EGG]: { name: '鸭蛋', food: 2 },
  [ITEM.GOOSE_EGG]: { name: '鹅蛋', food: 3 },
  [ITEM.FLINT]: { name: '燧石' },
};

/** 工具耐久上限（按材质等级：木 / 石 / 铁 / 钻石） */
const TOOL_DURABILITY = [0, 59, 131, 250, 1561];
/** 原版铁盔甲耐久 */
const ARMOR_DURABILITY = { helmet: 165, chest: 240, legs: 225, boots: 195 };
for (const item of Object.values(ITEMS)) {
  if (item.tool) item.durability = TOOL_DURABILITY[item.tier] || 1;
  else if (item.armor) item.durability = ARMOR_DURABILITY[item.armor] || 1;
}

/** 物品堆叠上限（工具 / 盔甲 / 桶不可堆叠） */
export function maxStackSize(id) {
  const item = ITEMS[id];
  return item && (item.tool || item.armor || item.bucket) ? 1 : 64;
}

/** 物品耐久上限；非耐久物品返回 0 */
export function toolDurability(id) {
  return ITEMS[id] ? (ITEMS[id].durability || 0) : 0;
}

/** 创建物品堆；工具自动带满耐久（也可传入已有耐久） */
export function itemStack(id, count = 1, dur) {
  const s = { id, count };
  const max = toolDurability(id);
  if (max) s.dur = Number.isFinite(dur) ? Math.max(0, Math.min(max, dur)) : max;
  return s;
}

const _itemIcons = new Map();

// ---------- 图标绘制：工具 / 非整方块 ----------
const PLANK_ICON = { out: '#3d2a14', d: '#6e4c24', m: '#9a6f3a', l: '#c09457', hi: '#ddb87a' };

// k/b/w/p 是木柄的轮廓、阴影、木纹和亮面。刃部的 o/d/m/l/h 从暗到亮。
const HAFT_COLORS = { k: '#4b351b', b: '#715224', w: '#99713a', p: '#b48b48' };
const TOOL_HEAD_COLORS = {
  1: { o: '#523820', d: '#856033', m: '#b38a50', l: '#d3ac6b', h: '#edca89' },
  2: { o: '#37383b', d: '#626365', m: '#888988', l: '#a7a8a2', h: '#c2c3ba' },
  3: { o: '#494b53', d: '#858993', m: '#b9bdc2', l: '#e0e3e1', h: '#f9fcf8' },
  4: { o: '#10433e', d: '#157e76', m: '#22baa9', l: '#50dfc7', h: '#9ff6dc' },
};

const TOOL_SPRITES = {
  pickaxe: [
    '................',
    '................',
    '......ooooo.....',
    '....omlhllmook..',
    '.....oddmmlmdwk.',
    '..........wmlmo.',
    '.........wbodmo.',
    '........bwk.olo.',
    '.......wbk..olo.',
    '......pwk...omo.',
    '.....wbk....odo.',
    '....wbk......o..',
    '...bwk..........',
    '..pwk...........',
    '.bkk............',
    '................',
  ],
  axe: [
    '................',
    '.........ooo....',
    '........olhmo...',
    '.......ollmmo...',
    '......ohlmmdok..',
    '......olmmmmdmo.',
    '......ommdomlmo.',
    '.......oododdmo.',
    '.......wbk.ooo..',
    '......pwk.......',
    '.....wbk........',
    '....wbk.........',
    '...bwk..........',
    '..pwk...........',
    '.bkk............',
    '................',
  ],
  shovel: [
    '................',
    '............ooo.',
    '..........olhlo.',
    '.........olhlmo.',
    '.........olmldo.',
    '........olmlmdo.',
    '.......odlmdoo..',
    '........odmdo...',
    '.......wbkoo....',
    '......pwk.......',
    '.....wbk........',
    '....wbk.........',
    '...bwk..........',
    '..pwk...........',
    '.bkk............',
    '................',
  ],
  sword: [
    '.............ooo',
    '............ohlo',
    '............olmo',
    '...........olhdo',
    '..........olmdo.',
    '.........olmdo..',
    '..oo....olhdo...',
    '..odo..olmdo....',
    '...omoolmdo.....',
    '....olmodo......',
    '.....odmo.......',
    '....wbodmo......',
    '...bwk.odlo.....',
    '.oook...ooo.....',
    'olmo............',
    'odo.............',
  ],
  hoe: [
    '................',
    '.......ooo......',
    '......olhloo....',
    '.....omddlmook..',
    '.....oo...odmwk.',
    '..........wdmdo.',
    '.........wbooo..',
    '........bwk.....',
    '.......wbk......',
    '......pwk.......',
    '.....wbk........',
    '....wbk.........',
    '...bwk..........',
    '..pwk...........',
    '.bkk............',
    '................',
  ],
};

function drawToolIcon(ctx, tool, tier) {
  const rows = TOOL_SPRITES[tool];
  if (!rows) return;
  const headColors = TOOL_HEAD_COLORS[tier] ?? TOOL_HEAD_COLORS[2];
  const palette = { ...HAFT_COLORS, ...headColors };
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const pixel = rows[y][x];
      if (pixel === '.') continue;
      ctx.fillStyle = palette[pixel];
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

/** 非整方块图标：用像素画画出可辨认的轮廓（物品栏 / 配方书） */
function drawBlockShapeIcon(ic, id) {
  const F = (x, y, w, h, col) => { ic.fillStyle = col; ic.fillRect(x, y, w, h); };
  const P = PLANK_ICON;

  if (id === BLOCK.OAK_SLAB) {
    // 台阶：低矮的木板半砖
    F(2, 5, 12, 1, P.out);
    F(3, 6, 10, 1, P.hi);
    F(2, 6, 12, 6, P.m);
    F(2, 6, 1, 6, P.d);
    F(13, 6, 1, 6, P.d);
    F(3, 7, 10, 1, P.l);
    F(3, 9, 10, 1, P.d);
    F(3, 11, 10, 1, P.out);
  } else if (id === BLOCK.OAK_STAIRS) {
    // 楼梯：三级向上的阶梯侧影
    for (const [x, y] of [[2, 10], [6, 7], [10, 4]]) {
      F(x, y, 4, 14 - y, P.out);
      F(x + 1, y + 1, 2, 13 - y, P.m);
      F(x + 1, y + 1, 2, 1, P.l);
      F(x + 2, y + 2, 1, 12 - y, P.d);
    }
    F(3, 12, 10, 1, P.d);
  } else if (id === BLOCK.OAK_FENCE) {
    // 栅栏：两根立柱 + 两道横杆
    for (const y of [6, 10]) {
      F(1, y, 14, 3, P.out);
      F(2, y + 1, 12, 1, P.m);
      F(2, y + 1, 12, 1, P.l);
      F(2, y + 2, 12, 1, P.d);
    }
    for (const x of [3, 10]) {
      F(x, 3, 3, 11, P.out);
      F(x + 1, 4, 1, 9, P.m);
      F(x + 1, 4, 1, 1, P.l);
    }
  } else if (id === BLOCK.OAK_FENCE_GATE) {
    // 栅栏门：外框 + 交叉斜撑
    F(2, 3, 12, 11, P.out);
    F(3, 4, 10, 9, P.d);
    F(3, 4, 10, 2, P.m);
    F(3, 11, 10, 2, P.m);
    F(3, 4, 2, 9, P.m);
    F(11, 4, 2, 9, P.m);
    F(3, 4, 10, 1, P.l);
    F(3, 4, 1, 9, P.l);
    for (let i = 0; i < 8; i++) F(5 + i, 10 - i, 2, 2, P.m);
    for (let i = 0; i < 8; i++) F(11 - i, 10 - i, 2, 2, P.m);
  } else if (id === BLOCK.OAK_DOOR) {
    // 门：长条门板 + 两块内凹面板 + 门把手
    F(3, 1, 10, 14, P.out);
    F(4, 2, 8, 12, P.m);
    F(4, 2, 8, 1, P.l);
    F(5, 3, 6, 5, P.d);
    F(5, 4, 6, 3, '#7a5630');
    F(5, 9, 6, 4, P.d);
    F(5, 10, 6, 2, '#7a5630');
    F(6, 4, 4, 1, P.l);
    F(6, 10, 4, 1, P.l);
    F(10, 8, 1, 2, '#e0c24c');
  } else if (id === BLOCK.OAK_TRAPDOOR) {
    // 活板门：方形门板 + 斜撑 + 铰链
    F(2, 3, 12, 10, P.out);
    F(3, 4, 10, 8, P.m);
    F(3, 4, 10, 1, P.l);
    F(3, 11, 10, 1, P.d);
    F(3, 4, 1, 8, P.l);
    F(12, 4, 1, 8, P.d);
    for (let i = 0; i < 7; i++) F(4 + i, 10 - i, 2, 2, P.d);
    F(4, 5, 2, 2, '#7a7a82');
    F(4, 9, 2, 2, '#7a7a82');
  } else if (id === BLOCK.CHEST) {
    // 箱子：拱形盖 + 箱体 + 金色锁扣
    F(2, 3, 12, 2, '#4a3016');
    F(3, 4, 10, 2, '#c08a44');
    F(1, 6, 14, 8, '#4a3016');
    F(2, 7, 12, 6, '#a87034');
    F(2, 6, 12, 1, '#e0b06a');
    F(2, 7, 1, 6, '#7a4c20');
    F(13, 7, 1, 6, '#7a4c20');
    F(3, 8, 3, 1, '#8a5a28');
    F(10, 9, 3, 1, '#8a5a28');
    F(7, 7, 2, 4, '#8a8a92');
    F(6, 9, 4, 3, '#e0c24c');
    F(7, 10, 2, 1, '#8a6a1e');
  } else if (id === BLOCK.BARREL) {
    // 木桶：竖木条 + 两道铁箍
    F(4, 2, 8, 12, '#4a3016');
    F(3, 4, 10, 8, '#4a3016');
    F(5, 3, 6, 10, P.m);
    F(4, 5, 8, 6, P.m);
    F(4, 3, 8, 1, P.l);
    F(4, 4, 8, 1, P.d);
    F(6, 4, 1, 9, P.d);
    F(9, 4, 1, 9, P.d);
    F(4, 5, 8, 1, '#8a8a92');
    F(4, 10, 8, 1, '#8a8a92');
    F(5, 12, 6, 1, P.d);
  } else if (id === BLOCK.IRON_DOOR) {
    // 铁门：金属门板 + 凹面 + 把手
    F(3, 1, 10, 14, '#4e5158');
    F(4, 2, 8, 12, '#b7bbc3');
    F(4, 2, 8, 1, '#e2e5ea');
    F(5, 3, 6, 5, '#858a93');
    F(5, 4, 6, 3, '#a8adb6');
    F(5, 9, 6, 4, '#858a93');
    F(5, 10, 6, 2, '#a8adb6');
    F(10, 8, 1, 2, '#dfe2e8');
    F(3, 3, 1, 1, '#747880'); F(12, 3, 1, 1, '#747880');
    F(3, 12, 1, 1, '#747880'); F(12, 12, 1, 1, '#747880');
  } else if (id === BLOCK.IRON_TRAPDOOR) {
    // 铁活板门：方形金属板 + 斜纹 + 铆钉
    F(2, 3, 12, 10, '#4e5158');
    F(3, 4, 10, 8, '#b7bbc3');
    F(3, 4, 10, 1, '#e2e5ea');
    F(3, 11, 10, 1, '#858a93');
    for (let i = 0; i < 7; i++) F(4 + i, 10 - i, 2, 2, '#8c919a');
    F(4, 5, 1, 1, '#686c74'); F(11, 5, 1, 1, '#686c74');
    F(4, 10, 1, 1, '#686c74'); F(11, 10, 1, 1, '#686c74');
  } else if (id === BLOCK.IRON_BARS) {
    // 铁栏杆：两根竖向金属条 + 横向连接件
    for (const x of [3, 11]) {
      F(x, 2, 2, 12, '#4e5158');
      F(x + 1, 2, 1, 12, '#b7bbc3');
    }
    for (const y of [5, 10]) {
      F(2, y, 12, 2, '#4e5158');
      F(3, y, 10, 1, '#d7dae0');
    }
  } else if (id === BLOCK.SIGN) {
    // 告示牌：木板 + 木柱
    F(2, 2, 12, 8, '#4a3016');
    F(3, 3, 10, 6, P.l);
    F(3, 3, 10, 1, P.hi);
    F(4, 5, 8, 1, P.d);
    F(4, 7, 6, 1, P.d);
    F(7, 10, 2, 5, '#4a3016');
    F(8, 11, 1, 4, P.m);
  } else if (id === BLOCK.SNOW_LAYER) {
    // 顶层雪：薄薄一层积雪板 + 冰蓝底边阴影
    F(1, 10, 14, 4, '#8fa6bd');
    F(2, 9, 12, 1, '#eef5fc');
    F(1, 10, 14, 2, '#f8fbff');
    F(2, 10, 5, 1, '#ffffff');
    F(9, 11, 4, 1, '#ffffff');
    F(1, 12, 14, 1, '#cfddea');
  }
}

/** 把图集中的一个 tile 原样画到图标画布 */
function drawTileIcon(ic, ti) {
  if (ti === undefined || ti === null) return;
  ic.imageSmoothingEnabled = false;
  ic.drawImage(
    atlas,
    (ti % COLS) * TILE, ((ti / COLS) | 0) * TILE, TILE, TILE,
    0, 0, TILE, TILE,
  );
}

/** 物品像素图标画布（缓存） */
export function getItemIcon(id) {
  if (_itemIcons.has(id)) return _itemIcons.get(id);
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  const ic = c.getContext('2d');
  const F = (x, y, w, h, col) => { ic.fillStyle = col; ic.fillRect(x, y, w, h); };
  const item = ITEMS[id];

  if (id < 100) {
    // 方块物品：非整方块画专属轮廓，其余直接取图集侧面
    const def = BLOCKS[id];
    if (def && def.shape) drawBlockShapeIcon(ic, id);
    else if (def && def.tiles) drawTileIcon(ic, def.tiles.side ?? def.tiles.top);
  } else if (item && item.tool) {
    drawToolIcon(ic, item.tool, item.tier);
  } else if (id === ITEM.COAL) {
    F(4, 4, 5, 5, '#26262a'); F(8, 7, 4, 4, '#33333a'); F(3, 9, 3, 3, '#1c1c22');
    F(5, 5, 2, 1, '#4a4a55');
  } else if (id === ITEM.IRON_INGOT || id === ITEM.GOLD_INGOT) {
    const cols = id === ITEM.IRON_INGOT ? ['#d8d8d8', '#f4f4f4', '#a0a0a8'] : ['#f2cf3a', '#fbe98a', '#b8961e'];
    F(4, 5, 8, 1, cols[2]); F(3, 6, 10, 5, cols[0]); F(3, 6, 10, 1, cols[1]); F(3, 10, 10, 1, cols[2]);
  } else if (id === ITEM.DIAMOND) {
    F(6, 3, 4, 2, '#7ef0e2'); F(4, 5, 8, 3, '#a5f5ec'); F(6, 8, 4, 2, '#57c9bd');
    F(6, 10, 4, 2, '#3e9b93'); F(7, 4, 1, 1, '#fff');
  } else if (id === ITEM.STICK) {
    for (let i = 0; i < 9; i++) F(3 + i, 13 - i, 2, 2, '#8a6a3f');
  } else if (id === ITEM.SEEDS) {
    const pts = [[4, 4], [9, 3], [6, 7], [11, 8], [3, 10], [8, 11], [12, 12], [5, 13]];
    for (const [x, y] of pts) { F(x, y, 2, 2, '#5da53e'); F(x, y, 1, 1, '#7ec95a'); }
  } else if (id === ITEM.WHEAT) {
    const xs = [3, 6, 9, 12];
    for (const x of xs) {
      F(x, 6, 2, 8, '#c9a23a');
      F(x - 1, 2, 4, 4, '#e8c45a'); F(x, 1, 2, 1, '#f2d98a');
    }
  } else if (id === ITEM.BREAD) {
    F(2, 6, 12, 5, '#b07f3e'); F(3, 5, 10, 2, '#d8a45e'); F(2, 6, 12, 1, '#caa06a');
    F(4, 8, 2, 1, '#8a5f2c'); F(8, 8, 2, 1, '#8a5f2c');
  } else if (id === ITEM.BONE) {
    // 骨头：斜置骨干 + 两端骨节
    for (let i = 0; i < 8; i++) F(3 + i, 12 - i, 3, 3, '#e8e6dc');
    F(2, 10, 3, 3, '#f6f4ea'); F(4, 8, 3, 3, '#f6f4ea');
    F(9, 5, 4, 3, '#f6f4ea'); F(11, 3, 3, 4, '#f6f4ea');
    F(5, 10, 1, 1, '#bdbbb0'); F(10, 5, 1, 1, '#bdbbb0');
  } else if (id === ITEM.BONE_MEAL) {
    // 骨粉：一小堆白色粉末
    for (const [x, y] of [[5, 12], [6, 12], [7, 12], [8, 12], [9, 12],
      [4, 11], [5, 11], [6, 11], [7, 11], [8, 11], [9, 11], [10, 11],
      [5, 10], [6, 10], [7, 10], [8, 10], [9, 10],
      [6, 9], [7, 9], [8, 9]]) F(x, y, 1, 1, '#f2f2ec');
    F(7, 8, 1, 1, '#ffffff');
  } else if (id === ITEM.LEATHER) {
    // 皮革：不规则的浅棕色皮片
    F(3, 4, 10, 9, '#b98246'); F(4, 3, 8, 11, '#c99454');
    F(4, 4, 8, 2, '#d8a869'); F(5, 9, 3, 2, '#9c6a34'); F(10, 6, 2, 2, '#9c6a34');
    F(4, 12, 8, 1, '#8f6030');
  } else if (id === ITEM.BOOK) {
    // 书：棕红色封面 + 浅色书页
    F(3, 2, 10, 12, '#8a3f2e'); F(4, 3, 8, 10, '#b0523c');
    F(5, 3, 2, 10, '#e8d8b0'); F(11, 3, 1, 10, '#c9b88e');
    F(7, 5, 4, 1, '#f2e6c8'); F(7, 8, 4, 1, '#f2e6c8');
  } else if (id === ITEM.BOAT) {
    // 船：U 形木船 + 内部深色
    F(2, 5, 12, 3, '#8a5f2c'); F(2, 5, 12, 1, '#b08448');
    F(2, 8, 2, 4, '#8a5f2c'); F(12, 8, 2, 4, '#8a5f2c');
    F(3, 9, 10, 2, '#6a4620'); F(4, 8, 8, 1, '#5a3a1a');
    F(4, 12, 8, 1, '#a0743c');
  } else if (id === ITEM.BOWL) {
    // 木碗：半圆形碗体 + 碗口
    F(3, 7, 10, 2, '#b08448'); F(4, 9, 8, 2, '#9a6f3a');
    F(5, 11, 6, 2, '#855d2e'); F(6, 13, 4, 1, '#6e4a22');
    F(4, 7, 8, 1, '#c9a060'); F(5, 8, 6, 1, '#5a3a1a');
  } else if (id === ITEM.WOOD_BUCKET || id === ITEM.WOOD_BUCKET_WATER
    || id === ITEM.IRON_BUCKET || id === ITEM.IRON_BUCKET_WATER || id === ITEM.IRON_BUCKET_LAVA) {
    // 桶：上宽下窄的桶身 + 提手；装水显示蓝水，装岩浆显示炽热橙黄熔岩
    const wood = id === ITEM.WOOD_BUCKET || id === ITEM.WOOD_BUCKET_WATER;
    const filledWater = id === ITEM.WOOD_BUCKET_WATER || id === ITEM.IRON_BUCKET_WATER;
    const filledLava = id === ITEM.IRON_BUCKET_LAVA;
    const body = wood ? '#a3783f' : '#aeb3bc';
    const light = wood ? '#c99a5a' : '#e0e3e9';
    const dark = wood ? '#6e4c24' : '#6c717a';
    const edge = wood ? '#4b351b' : '#4c5058';
    F(4, 4, 8, 1, edge);
    F(5, 3, 6, 1, edge);
    F(3, 5, 10, 1, edge);
    F(3, 6, 10, 2, filledWater ? '#2f66b0' : (filledLava ? '#d94c14' : dark));
    F(4, 8, 8, 5, body);
    F(4, 8, 1, 5, dark);
    F(11, 8, 1, 5, dark);
    F(5, 8, 6, 1, light);
    F(5, 12, 6, 1, dark);
    F(5, 13, 5, 1, edge);
    if (filledWater) {
      F(4, 5, 8, 1, '#4b8fe0');
      F(5, 6, 6, 1, '#7fb5f2');
    } else if (filledLava) {
      F(4, 5, 8, 1, '#f4861e');
      F(5, 6, 6, 1, '#ffd44c');
      F(7, 5, 2, 1, '#ffe97a');
    }
  } else if (id === ITEM.IRON_NUGGET) {
    // 铁粒：三小块金属碎屑
    F(4, 5, 4, 3, '#b8bcc4'); F(5, 5, 2, 1, '#e6e9ee');
    F(9, 8, 4, 3, '#a7abb4'); F(10, 8, 2, 1, '#dfe2e8');
    F(5, 11, 3, 2, '#8f939c');
  } else if (id === ITEM.IRON_HELMET) {
    // 铁头盔：圆顶 + 面部开口
    F(4, 3, 8, 2, '#4b4f57'); F(3, 5, 10, 5, '#b9bdc5');
    F(3, 10, 3, 3, '#b9bdc5'); F(10, 10, 3, 3, '#b9bdc5');
    F(4, 3, 8, 1, '#e5e8ee'); F(4, 5, 2, 4, '#d8dbe2');
    F(5, 7, 6, 3, '#585c64'); F(5, 8, 2, 1, '#3f434a'); F(9, 8, 2, 1, '#3f434a');
  } else if (id === ITEM.IRON_CHESTPLATE) {
    // 铁胸甲：肩甲 + 胸板 + 束腰
    F(3, 3, 10, 2, '#4b4f57'); F(2, 4, 3, 7, '#b9bdc5'); F(11, 4, 3, 7, '#b9bdc5');
    F(4, 5, 8, 7, '#c7cbd2'); F(3, 3, 10, 1, '#e5e8ee');
    F(5, 4, 6, 2, '#6b7079'); F(5, 7, 2, 4, '#a9adb5'); F(10, 7, 1, 4, '#8c9098');
    F(4, 12, 8, 1, '#5a5e66');
  } else if (id === ITEM.IRON_LEGGINGS) {
    // 铁护腿：腰带 + 两条裤腿
    F(3, 3, 10, 3, '#b9bdc5'); F(3, 3, 10, 1, '#e5e8ee');
    F(3, 6, 4, 8, '#b9bdc5'); F(9, 6, 4, 8, '#b9bdc5');
    F(4, 6, 1, 7, '#d8dbe2'); F(10, 6, 1, 7, '#d8dbe2');
    F(7, 6, 2, 4, '#6b7079'); F(3, 13, 4, 1, '#5a5e66'); F(9, 13, 4, 1, '#5a5e66');
  } else if (id === ITEM.IRON_BOOTS) {
    // 铁靴子：两只金属靴
    for (const x of [2, 8]) {
      F(x + 1, 5, 5, 7, '#b9bdc5');
      F(x, 11, 7, 2, '#9a9fa8');
      F(x + 2, 5, 2, 6, '#d8dbe2');
      F(x, 13, 7, 1, '#4f535b');
    }
  } else if (id === ITEM.FLINT) {
    // 燧石：带锋利边缘的深灰石片
    F(7, 3, 3, 2, '#55585e');
    F(5, 4, 5, 2, '#484b51');
    F(4, 6, 6, 3, '#3c3f45');
    F(3, 9, 6, 3, '#31343a');
    F(4, 12, 4, 1, '#282b30');
    F(8, 4, 1, 3, '#787c84');
    F(5, 6, 2, 1, '#5f636b');
    F(3, 9, 2, 1, '#4a4d54');
    F(9, 8, 1, 2, '#22252a');
  } else if (id === ITEM.FEATHER) {
    // 羽毛：左下羽轴 + 右上洁白羽片
    F(2, 13, 2, 2, '#9c9688');
    F(3, 12, 2, 2, '#b8b2a4');
    for (let i = 0; i < 8; i++) {
      const x = 4 + i, y = 11 - i;
      F(x - 1, y - 1, 4, 3, '#e6eaef');
      F(x, y - 1, 3, 2, '#ffffff');
      F(x + 1, y + 1, 2, 1, '#c5ccd6');
    }
    for (let i = 0; i < 9; i++) F(4 + i, 11 - i, 1, 1, '#d8dde5');
    F(11, 2, 2, 2, '#ffffff');
  } else if (id === ITEM.EGG || id === ITEM.DUCK_EGG || id === ITEM.GOOSE_EGG) {
    // 禽蛋：椭圆形蛋壳（鸡蛋米黄 / 鸭蛋青白 / 鹅蛋象牙大蛋）
    const eggPal = id === ITEM.DUCK_EGG
      ? { out: '#638075', mid: '#d8ece3', hi: '#f3fcf8', sh: '#adc8bc' }
      : id === ITEM.GOOSE_EGG
        ? { out: '#837d70', mid: '#f6f3ea', hi: '#ffffff', sh: '#d3cdc0' }
        : { out: '#8b7356', mid: '#f3e4c8', hi: '#fffaf0', sh: '#cfb998' };
    const tall = id === ITEM.GOOSE_EGG ? 1 : 0;
    const rows = tall
      ? [[6, 4], [5, 6], [4, 8], [4, 8], [3, 10], [3, 10], [3, 10], [3, 10], [4, 8], [4, 8], [5, 6], [6, 4]]
      : [[6, 4], [5, 6], [4, 8], [4, 8], [4, 8], [3, 10], [3, 10], [4, 8], [4, 8], [5, 6], [6, 4]];
    const y0 = tall ? 2 : 3;
    for (let r = 0; r < rows.length; r++) {
      const [rx, rw] = rows[r];
      const y = y0 + r;
      F(rx, y, rw, 1, eggPal.out);
      if (r > 0 && r < rows.length - 1 && rw > 2) {
        F(rx + 1, y, rw - 2, 1, r >= rows.length - 3 ? eggPal.sh : eggPal.mid);
        if (rw > 4) F(rx + rw - 2, y, 1, 1, eggPal.sh);
      }
    }
    F(5, y0 + 2, 2, 2, eggPal.hi);
    F(5, y0 + 4, 1, 1, eggPal.hi);
  } else if (id === ITEM.CHICKEN || id === ITEM.COOKED_CHICKEN
    || id === ITEM.DUCK || id === ITEM.COOKED_DUCK
    || id === ITEM.GOOSE || id === ITEM.COOKED_GOOSE) {
    // 禽肉（鸡/鸭/鹅生肉与烤肉）：饱满禽腿轮廓 + 左下露出的骨头端
    const birdPal = {
      [ITEM.CHICKEN]:        { out: '#a86462', mid: '#f3b8b0', hi: '#fcdbd5', sh: '#d48782' },
      [ITEM.COOKED_CHICKEN]: { out: '#6e3a18', mid: '#cf7f32', hi: '#efb062', sh: '#9e5620' },
      [ITEM.DUCK]:           { out: '#85363a', mid: '#d46a68', hi: '#ee9c98', sh: '#a8484a' },
      [ITEM.COOKED_DUCK]:    { out: '#5c2814', mid: '#b05524', hi: '#d98448', sh: '#843a18' },
      [ITEM.GOOSE]:          { out: '#782c32', mid: '#c25458', hi: '#e2888a', sh: '#983c42' },
      [ITEM.COOKED_GOOSE]:   { out: '#4d2010', mid: '#98441c', hi: '#c6723c', sh: '#702e12' },
    }[id];
    // 禽腿骨柄
    F(2, 11, 2, 3, '#d8d4c8'); F(3, 12, 3, 2, '#d8d4c8');
    F(2, 11, 2, 1, '#f7f5ec'); F(4, 10, 2, 2, '#ebe7dc');
    // 饱满肉身
    F(6, 3, 6, 9, birdPal.out);
    F(5, 4, 8, 7, birdPal.out);
    F(4, 6, 8, 5, birdPal.out);
    F(6, 4, 5, 7, birdPal.mid);
    F(5, 6, 6, 4, birdPal.mid);
    F(7, 4, 3, 2, birdPal.hi);
    F(6, 5, 2, 2, birdPal.hi);
    F(9, 8, 2, 3, birdPal.sh);
    F(6, 10, 4, 1, birdPal.sh);
  } else {
    // 肉类（生 / 熟）
    const palettes = {
      [ITEM.PORK]: [[240, 150, 160], [214, 106, 124], [250, 196, 204]],
      [ITEM.BEEF]: [[198, 62, 62], [150, 40, 46], [226, 118, 118]],
      [ITEM.ROTTEN_FLESH]: [[152, 112, 70], [106, 126, 62], [172, 148, 88]],
      [ITEM.COOKED_PORK]: [[206, 144, 92], [158, 98, 54], [236, 186, 132]],
      [ITEM.STEAK]: [[132, 78, 48], [92, 48, 28], [190, 124, 78]],
      [ITEM.MUTTON]: [[222, 126, 112], [176, 82, 78], [246, 170, 152]],
      [ITEM.COOKED_MUTTON]: [[174, 106, 62], [126, 66, 38], [214, 148, 94]],
    };
    const [c0, c1, c2] = palettes[id] || [[180, 180, 180], [120, 120, 120], [220, 220, 220]];
    const rng = mulberry32(id * 31 + 9);
    for (let y = 3; y < 13; y++)
      for (let x = 3; x < 13; x++) {
        if ((x === 3 || x === 12) && (y === 3 || y === 12)) continue; // 圆角
        if (id === ITEM.ROTTEN_FLESH && rng() < 0.18) continue; // 腐肉破洞
        const edge = x === 3 || x === 12 || y === 3 || y === 12;
        const col = edge ? c1 : (rng() < 0.55 ? c0 : c2);
        ic.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
        ic.fillRect(x, y, 1, 1);
      }
  }
  _itemIcons.set(id, c);
  return c;
}

/** 生成 5 阶段挖掘裂纹贴图（累积式随机裂纹） */
export function makeCrackTextures() {
  const rng = mulberry32(4242);
  const pxs = [];
  let x = 8, y = 8;
  for (let i = 0; i < 40; i++) {
    pxs.push([x, y]);
    x = Math.max(0, Math.min(15, x + ((rng() * 3) | 0) - 1));
    y = Math.max(0, Math.min(15, y + ((rng() * 3) | 0) - 1));
  }
  const texs = [];
  for (let s = 0; s < 5; s++) {
    const c = document.createElement('canvas');
    c.width = c.height = TILE;
    const cc = c.getContext('2d');
    cc.fillStyle = 'rgba(15,12,8,0.65)';
    const n = (s + 1) * 8;
    for (let i = 0; i < n && i < pxs.length; i++) cc.fillRect(pxs[i][0], pxs[i][1], 1, 1);
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    texs.push(t);
  }
  return texs;
}

/** 快捷栏内容（按 1-9 顺序） */
export const HOTBAR = [
  BLOCK.GRASS, BLOCK.DIRT, BLOCK.STONE, BLOCK.COBBLE, BLOCK.SAND,
  BLOCK.LOG, BLOCK.PLANKS, BLOCK.LEAVES, BLOCK.GLASS,
];
