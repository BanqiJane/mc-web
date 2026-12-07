// ============================================================
// blocks.js — 方块定义 + 程序化像素纹理图集（无需任何外部素材）
// ============================================================
import * as THREE from 'three';

/** 方块 ID */
export const BLOCK = {
  AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, COBBLE: 4, SAND: 5,
  LOG: 6, LEAVES: 7, PLANKS: 8, GLASS: 9, WATER: 10, BEDROCK: 11,
  COAL_ORE: 12, IRON_ORE: 13, GOLD_ORE: 14, DIAMOND_ORE: 15, WOOL: 16,
  FURNACE: 17, LAMP_OFF: 18, LAMP_ON: 19, CROP1: 20, CROP2: 21, CROP3: 22,
  SNOW: 23, CACTUS: 24, CRAFTING_TABLE: 25, FARMLAND: 26,
};

/** 图集尺寸：8x8 个 16px 贴图 */
export const TILE = 16;
export const COLS = 8;

// 贴图索引
const T = {
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3,
  COBBLE: 4, SAND: 5, LOG_SIDE: 6, LOG_TOP: 7,
  LEAVES: 8, PLANKS: 9, GLASS: 10, WATER: 11, BEDROCK: 12,
  COAL_ORE: 13, IRON_ORE: 14, GOLD_ORE: 15, DIAMOND_ORE: 16, WOOL: 17,
  FURNACE_TOP: 18, FURNACE_SIDE: 19, LAMP_OFF: 20, LAMP_ON: 21,
  CROP1: 22, CROP2: 23, CROP3: 24, SNOW: 25, CACTUS: 26,
  CRAFTING_TOP: 27, CRAFTING_SIDE: 28, FARMLAND: 29,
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
// 树叶
{
  const [ox, oy] = tileOrigin(T.LEAVES);
  const rng = mulberry32(109);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      let n = (rng() - 0.5) * 32;
      if (rng() < 0.2) n *= 0.4; // 深色斑点
      px(ox, oy, x, y, 52 + n * 0.7, 92 + n, 32 + n * 0.6);
    }
}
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
// 水：半透明蓝
{
  const [ox, oy] = tileOrigin(T.WATER);
  const rng = mulberry32(112);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = (rng() - 0.5) * 18;
      px(ox, oy, x, y, 52 + n * 0.5, 110 + n, 198 + n, 0.8);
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

/** 导出图集画布（HUD 缩略图用） */
export const atlasCanvas = atlas;

// ---------- 纹理与材质 ----------
const texture = new THREE.CanvasTexture(atlas);
texture.magFilter = THREE.NearestFilter;
texture.minFilter = THREE.NearestFilter;
texture.generateMipmaps = false;
texture.colorSpace = THREE.SRGBColorSpace;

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

/** 不透明方块材质（光照烘焙进顶点色） */
export const matOpaque = new THREE.MeshBasicMaterial({ map: texture, vertexColors: true });

/** 半透明方块材质（水 / 玻璃） */
export const matTrans = new THREE.MeshBasicMaterial({
  map: texture, vertexColors: true,
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
});

// ---------- 方块注册表 ----------
// solid: 碰撞　transparent: 邻面剔除　cross: 交叉面渲染（作物）
// hard: 挖掘耗时（秒）　drop: 掉落物ID（缺省=自身，0=无）
// mat: 适配工具类型　minTier: 需要的镐等级（否则无掉落）
export const BLOCKS = [
  { name: '空气',     solid: false, transparent: true,  tiles: null, hard: Infinity, drop: 0 },
  { name: '草方块',   solid: true,  transparent: false, tiles: { top: T.GRASS_TOP, side: T.GRASS_SIDE, bottom: T.DIRT }, hard: 0.9, drop: BLOCK.DIRT, mat: 'dirt' },
  { name: '泥土',     solid: true,  transparent: false, tiles: { top: T.DIRT, side: T.DIRT, bottom: T.DIRT }, hard: 0.75, mat: 'dirt' },
  { name: '石头',     solid: true,  transparent: false, tiles: { top: T.STONE, side: T.STONE, bottom: T.STONE }, hard: 3, drop: BLOCK.COBBLE, mat: 'stone', minTier: 1 },
  { name: '圆石',     solid: true,  transparent: false, tiles: { top: T.COBBLE, side: T.COBBLE, bottom: T.COBBLE }, hard: 3.5, mat: 'stone', minTier: 1 },
  { name: '沙子',     solid: true,  transparent: false, tiles: { top: T.SAND, side: T.SAND, bottom: T.SAND }, hard: 0.75, mat: 'dirt' },
  { name: '橡木原木', solid: true,  transparent: false, tiles: { top: T.LOG_TOP, side: T.LOG_SIDE, bottom: T.LOG_TOP }, hard: 3, mat: 'wood' },
  { name: '橡树树叶', solid: true,  transparent: false, tiles: { top: T.LEAVES, side: T.LEAVES, bottom: T.LEAVES }, hard: 0.35 },
  { name: '橡木木板', solid: true,  transparent: false, tiles: { top: T.PLANKS, side: T.PLANKS, bottom: T.PLANKS }, hard: 3, mat: 'wood' },
  { name: '玻璃',     solid: true,  transparent: true,  tiles: { top: T.GLASS, side: T.GLASS, bottom: T.GLASS }, hard: 0.5 },
  { name: '水',       solid: false, transparent: true,  tiles: { top: T.WATER, side: T.WATER, bottom: T.WATER }, hard: Infinity, drop: 0 },
  { name: '基岩',     solid: true,  transparent: false, tiles: { top: T.BEDROCK, side: T.BEDROCK, bottom: T.BEDROCK }, hard: Infinity },
  { name: '煤矿石',   solid: true,  transparent: false, tiles: { top: T.COAL_ORE, side: T.COAL_ORE, bottom: T.COAL_ORE }, hard: 4, drop: 104, mat: 'stone', minTier: 1 },
  { name: '铁矿石',   solid: true,  transparent: false, tiles: { top: T.IRON_ORE, side: T.IRON_ORE, bottom: T.IRON_ORE }, hard: 4.5, mat: 'stone', minTier: 2 },
  { name: '金矿石',   solid: true,  transparent: false, tiles: { top: T.GOLD_ORE, side: T.GOLD_ORE, bottom: T.GOLD_ORE }, hard: 4.5, mat: 'stone', minTier: 2 },
  { name: '钻石矿石', solid: true,  transparent: false, tiles: { top: T.DIAMOND_ORE, side: T.DIAMOND_ORE, bottom: T.DIAMOND_ORE }, hard: 5, drop: 107, mat: 'stone', minTier: 3 },
  { name: '羊毛',     solid: true,  transparent: false, tiles: { top: T.WOOL, side: T.WOOL, bottom: T.WOOL }, hard: 0.8 },
  { name: '熔炉',     solid: true,  transparent: false, tiles: { top: T.FURNACE_TOP, side: T.FURNACE_SIDE, bottom: T.FURNACE_TOP }, hard: 3.5, mat: 'stone', minTier: 1 },
  { name: '红石灯',   solid: true,  transparent: false, tiles: { top: T.LAMP_OFF, side: T.LAMP_OFF, bottom: T.LAMP_OFF }, hard: 0.8 },
  { name: '红石灯(亮)', solid: true, transparent: false, tiles: { top: T.LAMP_ON, side: T.LAMP_ON, bottom: T.LAMP_ON }, hard: 0.8, drop: BLOCK.LAMP_OFF },
  { name: '小麦苗',   solid: false, transparent: true,  tiles: { top: T.CROP1, side: T.CROP1, bottom: T.CROP1 }, hard: 0.05, drop: 0, cross: true },
  { name: '小麦',     solid: false, transparent: true,  tiles: { top: T.CROP2, side: T.CROP2, bottom: T.CROP2 }, hard: 0.05, drop: 0, cross: true },
  { name: '成熟小麦', solid: false, transparent: true,  tiles: { top: T.CROP3, side: T.CROP3, bottom: T.CROP3 }, hard: 0.05, drop: 0, cross: true },
  { name: '雪',       solid: true,  transparent: false, tiles: { top: T.SNOW, side: T.SNOW, bottom: T.SNOW }, hard: 0.5, mat: 'dirt' },
  { name: '仙人掌',   solid: true,  transparent: true,  tiles: { top: T.CACTUS, side: T.CACTUS, bottom: T.CACTUS }, hard: 0.4, cross: true },
  { name: '工作台',   solid: true,  transparent: false, tiles: { top: T.CRAFTING_TOP, side: T.CRAFTING_SIDE, bottom: T.PLANKS }, hard: 2.5, mat: 'wood' },
  { name: '耕地',     solid: true,  transparent: false, tiles: { top: T.FARMLAND, side: T.DIRT, bottom: T.DIRT }, hard: 0.6, drop: BLOCK.DIRT, mat: 'dirt' },
];

// ---------- 非方块物品（食物 / 材料 / 工具 / 麦种） ----------
/** 物品 ID（>=100 的都不是方块） */
export const ITEM = {
  PORK: 100, BEEF: 101, ROTTEN_FLESH: 102,
  COAL: 104, IRON_INGOT: 105, GOLD_INGOT: 106, DIAMOND: 107, STICK: 108,
  WOOD_PICKAXE: 110, STONE_PICKAXE: 111, IRON_PICKAXE: 112, DIAMOND_PICKAXE: 113,
  WOOD_AXE: 114, STONE_AXE: 115, WOOD_SHOVEL: 116, STONE_SHOVEL: 117,
  IRON_AXE: 118, IRON_SHOVEL: 119,
  SEEDS: 120, WHEAT: 121, BREAD: 122,
  DIAMOND_AXE: 123, DIAMOND_SHOVEL: 124,
  COOKED_PORK: 125, STEAK: 126,
  MUTTON: 127, COOKED_MUTTON: 128,
  WOOD_SWORD: 129, STONE_SWORD: 130, IRON_SWORD: 131, DIAMOND_SWORD: 132,
  WOOD_HOE: 133, STONE_HOE: 134, IRON_HOE: 135, DIAMOND_HOE: 136,
};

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
};

const _itemIcons = new Map();
/** 物品像素图标画布（缓存） */
export function getItemIcon(id) {
  if (_itemIcons.has(id)) return _itemIcons.get(id);
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  const ic = c.getContext('2d');
  const F = (x, y, w, h, col) => { ic.fillStyle = col; ic.fillRect(x, y, w, h); };
  const item = ITEMS[id];

  if (item && item.tool) {
    // 工具：木柄对角线 + 材质头部
    for (let i = 0; i < 8; i++) F(2 + i, 13 - i, 2, 2, '#7a5a33');
    const tierCol = { 1: '#9a7443', 2: '#9c9c9c', 3: '#d8d8d8', 4: '#57e2d6' }[item.tier];
    if (item.tool === 'pickaxe') {
      const arc = [[2, 7], [3, 5], [4, 4], [5, 3], [6, 2], [7, 2], [8, 2], [9, 2], [10, 3], [11, 4], [12, 5], [13, 7]];
      for (const [hx, hy] of arc) F(hx, hy, 2, 2, tierCol);
    } else if (item.tool === 'axe') {
      F(8, 1, 5, 3, tierCol); F(7, 3, 3, 3, tierCol); F(8, 6, 2, 2, tierCol);
    } else if (item.tool === 'sword') {
      // 剑：短木柄 + 护手 + 斜向剑身
      for (let i = 0; i < 3; i++) F(2 + i, 13 - i, 2, 2, '#6b4a2a');
      F(4, 9, 4, 2, '#8a6a3f');
      for (let i = 0; i < 6; i++) F(6 + i, 8 - i, 2, 2, tierCol);
      F(8, 5, 1, 3, '#ffffff');
    } else if (item.tool === 'hoe') {
      // 锄：木柄 + 顶部横向锄刃
      F(7, 1, 6, 2, tierCol); F(6, 2, 2, 2, tierCol); F(11, 3, 2, 3, tierCol);
    } else { // shovel
      F(9, 1, 4, 4, tierCol); F(10, 5, 2, 2, tierCol);
    }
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
