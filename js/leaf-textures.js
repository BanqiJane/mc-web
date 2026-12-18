// ============================================================
// leaf-textures.js — Better Leaves 风格像素树叶图集（16×16 镂空方块 + 32×32 蓬松交叉叶簇）
// 设计原则：
//   1. 16×16 像素风方块贴图（NearestFilter 锐利像素），与全游戏体素像素密度 1:1 对齐；
//   2. 由多组 3×3 ~ 4×3 对角小叶团叠出自然明暗层次（深影 / 暗叶 / 主叶 / 亮叶），
//      留出约 30%~36% 镂空透光孔洞；
//   3. 每种树叶额外生成两张 32×32 蓬松交叉叶簇贴图（Frond A / Frond B），
//      边缘参差伸出方块外约 3~4 像素，与方块本体保持严格一致的 16px/格 像素尺寸；
//   4. 全部打包进 256×256 2 的幂次图集，并同步 1:1 写入主 16×16 方块图集。
// ============================================================
import { BLOCK } from './block-ids.js';

export const LEAF_COLS = 4;
export const LEAF_CELL = 32;
export const LEAF_PAD = 0;
export const LEAF_INNER = 16;
export const LEAF_FROND_SIZE = 32;
export const LEAF_ATLAS_SIZE = 256;
/** 树叶硬裁切阈值（像素风二值透明，渲染与阴影共用） */
export const LEAF_ALPHA_TEST = 0.5;

/** 32×32 交叉叶簇的有效像素行范围（16px = 1 格） */
export const LEAF_FROND_TOP_PX = 4;     // 顶部留 4px 缓冲，对应方块上方 +5/16 格
export const LEAF_FROND_FLOOR_PX = 25;  // 贴地裁切底边（21px = 1.3125 格，y: 0..1.3125）
export const LEAF_FROND_AIR_PX = 28;    // 悬空垂叶底边（24px = 1.50 格，y: -0.1875..1.3125）

/** 每种树叶方块在图集中的槽位索引 */
export const LEAF_TILE_INDEX = Object.freeze({
  [BLOCK.LEAVES]: 0,
  [BLOCK.JUNGLE_LEAVES]: 1,
  [BLOCK.ACACIA_LEAVES]: 2,
  [BLOCK.MANGROVE_LEAVES]: 3,
  [BLOCK.DARK_OAK_LEAVES]: 4,
  [BLOCK.POPLAR_LEAVES]: 5,
  [BLOCK.POPLAR_LEAVES_GOLD]: 6,
  [BLOCK.POPLAR_LEAVES_AMBER]: 7,
  [BLOCK.BIRCH_LEAVES]: 8,
  [BLOCK.SPRUCE_LEAVES]: 9,
  [BLOCK.PINE_LEAVES]: 10,
});

function makeCellUV(x0, y0, w, h) {
  const inset = 0.15 / LEAF_ATLAS_SIZE;
  return {
    u0: x0 / LEAF_ATLAS_SIZE + inset,
    u1: (x0 + w) / LEAF_ATLAS_SIZE - inset,
    v0: 1 - (y0 + h) / LEAF_ATLAS_SIZE + inset,
    v1: 1 - y0 / LEAF_ATLAS_SIZE - inset,
  };
}

/** 16×16 方块面 UV（位于图集左上 128×128 象限，每 32×32 格子的左上 16×16） */
export const LEAF_TILE_UV = (() => {
  const out = [];
  for (let slot = 0; slot < LEAF_COLS * LEAF_COLS; slot++) {
    const col = slot % LEAF_COLS;
    const row = (slot / LEAF_COLS) | 0;
    out.push(makeCellUV(col * LEAF_CELL, row * LEAF_CELL, LEAF_INNER, LEAF_INNER));
  }
  return out;
})();

function buildFrondUVs(originX, originY) {
  const inset = 0.15 / LEAF_ATLAS_SIZE;
  const out = [];
  for (let slot = 0; slot < LEAF_COLS * LEAF_COLS; slot++) {
    const col = slot % LEAF_COLS;
    const row = (slot / LEAF_COLS) | 0;
    const x0 = originX + col * LEAF_FROND_SIZE;
    const y0 = originY + row * LEAF_FROND_SIZE;
    out.push({
      u0: x0 / LEAF_ATLAS_SIZE + inset,
      u1: (x0 + LEAF_FROND_SIZE) / LEAF_ATLAS_SIZE - inset,
      vTop: 1 - (y0 + LEAF_FROND_TOP_PX) / LEAF_ATLAS_SIZE - inset,
      vBotAir: 1 - (y0 + LEAF_FROND_AIR_PX) / LEAF_ATLAS_SIZE + inset,
      vBotFloor: 1 - (y0 + LEAF_FROND_FLOOR_PX) / LEAF_ATLAS_SIZE + inset,
    });
  }
  return out;
}

/** 32×32 蓬松交叉叶簇 UV（两套不同轮廓，分别在右上与左下象限） */
export const LEAF_FROND_A_UV = buildFrondUVs(128, 0);
export const LEAF_FROND_B_UV = buildFrondUVs(0, 128);

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : (v | 0);
}

/**
 * 11 种树叶的 4 阶像素配色：
 *   deep   — 叶底/背光深影
 *   mid    — 中暗叶色
 *   base   — 主叶色
 *   bright — 向阳嫩叶高光
 */
const LEAF_RECIPES = [
  {
    // 橡树：温暖自然的橄榄绿，贴近 Better Leaves 经典色调
    blockId: BLOCK.LEAVES, slot: 0, style: 'oak', seed: 10911,
    deep: [44, 66, 22], mid: [70, 98, 34], base: [98, 132, 46], bright: [138, 172, 62],
  },
  {
    // 丛林：饱满浓翠热带绿
    blockId: BLOCK.JUNGLE_LEAVES, slot: 1, style: 'broad', seed: 62111,
    deep: [32, 74, 24], mid: [52, 112, 36], base: [78, 146, 48], bright: [118, 182, 66],
  },
  {
    // 金合欢：暖黄橄榄稀树草原绿
    blockId: BLOCK.ACACIA_LEAVES, slot: 2, style: 'acacia', seed: 62211,
    deep: [74, 84, 30], mid: [104, 118, 44], base: [134, 148, 58], bright: [168, 180, 78],
  },
  {
    // 红树：偏青碧湿地绿
    blockId: BLOCK.MANGROVE_LEAVES, slot: 3, style: 'broad', seed: 62311,
    deep: [30, 64, 34], mid: [50, 96, 52], base: [76, 128, 70], bright: [108, 160, 94],
  },
  {
    // 深色橡木：厚重墨绿
    blockId: BLOCK.DARK_OAK_LEAVES, slot: 4, style: 'oak', seed: 62411,
    deep: [26, 48, 20], mid: [44, 76, 30], base: [64, 102, 42], bright: [92, 134, 58],
  },
  {
    // 杨树：明快黄绿
    blockId: BLOCK.POPLAR_LEAVES, slot: 5, style: 'oak', seed: 62511,
    deep: [64, 96, 28], mid: [98, 138, 42], base: [134, 174, 58], bright: [174, 208, 82],
  },
  {
    // 金黄杨树叶：秋日金黄
    blockId: BLOCK.POPLAR_LEAVES_GOLD, slot: 6, style: 'oak', seed: 63911,
    deep: [142, 98, 24], mid: [186, 140, 38], base: [220, 178, 56], bright: [248, 218, 94],
  },
  {
    // 橙红杨树叶：秋日枫橙
    blockId: BLOCK.POPLAR_LEAVES_AMBER, slot: 7, style: 'oak', seed: 64011,
    deep: [122, 54, 22], mid: [168, 86, 34], base: [208, 122, 46], bright: [242, 166, 76],
  },
  {
    // 白桦：清透嫩绿
    blockId: BLOCK.BIRCH_LEAVES, slot: 8, style: 'birch', seed: 62611,
    deep: [54, 88, 38], mid: [82, 124, 56], base: [112, 156, 76], bright: [148, 190, 102],
  },
  {
    // 云杉：深蓝绿针叶
    blockId: BLOCK.SPRUCE_LEAVES, slot: 9, style: 'spruce', seed: 62711,
    deep: [24, 52, 40], mid: [40, 78, 58], base: [60, 106, 78], bright: [88, 138, 102],
  },
  {
    // 松树：苍翠针叶
    blockId: BLOCK.PINE_LEAVES, slot: 10, style: 'pine', seed: 62811,
    deep: [28, 58, 32], mid: [46, 88, 48], base: [68, 118, 66], bright: [98, 150, 88],
  },
];

/**
 * 像素小叶团印章（每个元素为 [dx, dy, toneOffset]）：
 * toneOffset: -1 深影, 0 主体, +1 高光
 */
const LEAF_STAMPS = {
  // 宽阔对角叶片（3×3 / 4×3，贴近参考图中的像素叶簇）
  oak: [
    [[0, -1, 1], [-1, 0, 1], [0, 0, 0], [1, 0, 0], [0, 1, -1], [1, 1, -1]],
    [[-1, -1, 1], [0, -1, 0], [-1, 0, 0], [0, 0, 0], [1, 0, -1], [0, 1, -1]],
    [[0, -1, 1], [1, -1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, -1], [-1, 1, -1], [0, 1, -1]],
    [[-1, -1, 1], [0, -1, 1], [0, 0, 0], [1, 0, 0], [1, 1, -1]],
  ],
  broad: [
    [[-1, -1, 1], [0, -1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, 0], [0, 1, -1], [1, 1, -1]],
    [[0, -1, 1], [1, -1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, 0], [-1, 1, -1], [0, 1, -1]],
    [[-1, 0, 1], [0, -1, 1], [0, 0, 0], [1, 0, 0], [0, 1, -1], [1, 1, -1]],
  ],
  birch: [
    [[0, -1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, -1], [0, 1, -1]],
    [[-1, -1, 1], [0, -1, 0], [0, 0, 0], [1, 0, -1]],
    [[0, -1, 1], [1, -1, 0], [-1, 0, 0], [0, 0, -1], [1, 0, -1]],
  ],
  acacia: [
    [[-1, 0, 1], [0, 0, 0], [1, 0, 0], [2, 0, -1], [0, -1, 1], [1, 1, -1]],
    [[-1, -1, 1], [0, -1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, -1]],
    [[-2, 0, 1], [-1, 0, 0], [0, 0, 0], [1, 0, -1], [-1, 1, -1]],
  ],
  spruce: [
    [[0, -1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, 0], [-1, 1, -1], [1, 1, -1]],
    [[0, -1, 1], [0, 0, 0], [-1, 1, 0], [0, 1, -1], [1, 1, -1]],
    [[-1, -1, 1], [0, -1, 1], [0, 0, 0], [1, 0, -1], [0, 1, -1]],
  ],
  pine: [
    [[0, -1, 1], [-1, 0, 1], [0, 0, 0], [1, 0, 0], [-1, 1, -1], [0, 1, -1], [1, 1, -1]],
    [[-1, -1, 1], [1, -1, 1], [0, 0, 0], [-1, 1, -1], [0, 1, -1], [1, 1, -1]],
    [[0, -1, 1], [-1, 0, 0], [0, 0, 0], [1, 0, -1], [0, 1, -1]],
  ],
};

function toneColor(recipe, level, jitter) {
  const palette = [recipe.deep, recipe.mid, recipe.base, recipe.bright];
  const idx = Math.max(0, Math.min(3, level));
  const c = palette[idx];
  return [
    clampByte(c[0] + jitter),
    clampByte(c[1] + jitter),
    clampByte(c[2] + jitter * 0.65),
  ];
}

function createPixelGrid(w, h) {
  return {
    w,
    h,
    rgb: new Uint8Array(w * h * 3),
    alpha: new Uint8Array(w * h),
  };
}

function setPixel(grid, x, y, r, g, b, a = 255) {
  if (x < 0 || x >= grid.w || y < 0 || y >= grid.h) return;
  const i = y * grid.w + x;
  grid.rgb[i * 3] = r;
  grid.rgb[i * 3 + 1] = g;
  grid.rgb[i * 3 + 2] = b;
  grid.alpha[i] = a;
}

function stampLeaf(grid, cx, cy, stamp, recipe, baseLevel, rng, wrap = false) {
  const flipX = rng() < 0.5 ? -1 : 1;
  const flipY = rng() < 0.35 ? -1 : 1;
  for (let i = 0; i < stamp.length; i++) {
    let px = cx + stamp[i][0] * flipX;
    let py = cy + stamp[i][1] * flipY;
    if (wrap) {
      px = ((px % grid.w) + grid.w) % grid.w;
      py = ((py % grid.h) + grid.h) % grid.h;
    } else if (px < 0 || px >= grid.w || py < 0 || py >= grid.h) {
      continue;
    }
    const jitter = (rng() - 0.5) * 10;
    const [r, g, b] = toneColor(recipe, baseLevel + stamp[i][2], jitter);
    setPixel(grid, px, py, r, g, b, 255);
  }
}

/**
 * 生成 16×16 无缝镂空像素方块贴图：
 * 通过分层盖章小叶团自然形成有机叶簇与约 30%~35% 的镂空透光孔洞。
 */
function renderCubeLeafTile(recipe) {
  const S = LEAF_INNER; // 16
  const grid = createPixelGrid(S, S);
  const rng = mulberry32(recipe.seed);
  const stamps = LEAF_STAMPS[recipe.style] || LEAF_STAMPS.oak;
  const isConifer = recipe.style === 'spruce' || recipe.style === 'pine';
  const isAcacia = recipe.style === 'acacia';

  // 先在 4×4 抖动网格上铺一层暗影底叶与中层叶，确保分布均匀且不堵塞全部空隙
  const layers = [
    { gridN: 4, skip: isConifer ? 0.16 : isAcacia ? 0.34 : 0.28, baseLevel: 1 },
    { gridN: 4, skip: isConifer ? 0.24 : isAcacia ? 0.40 : 0.34, baseLevel: 2 },
    { gridN: 3, skip: isConifer ? 0.30 : 0.32, baseLevel: 2 },
  ];

  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li];
    const step = S / layer.gridN;
    for (let gy = 0; gy < layer.gridN; gy++) {
      for (let gx = 0; gx < layer.gridN; gx++) {
        if (rng() < layer.skip) continue;
        const cx = Math.floor((gx + rng()) * step) % S;
        const cy = Math.floor((gy + rng()) * step) % S;
        const stamp = stamps[(rng() * stamps.length) | 0];
        const level = layer.baseLevel + (li === 2 && rng() < 0.45 ? 1 : 0);
        stampLeaf(grid, cx, cy, stamp, recipe, level, rng, true);
      }
    }
  }

  // 检查镂空比例：保持在合理区间，既不糊成实心方块也不过度稀疏
  let opaque = 0;
  for (let i = 0; i < S * S; i++) if (grid.alpha[i]) opaque++;
  const targetMax = isConifer ? 0.78 : isAcacia ? 0.62 : 0.68;
  const targetMin = isConifer ? 0.64 : isAcacia ? 0.50 : 0.56;

  // 若过密，在 2×2 抖动位置轻微掏出几个小孔
  let guard = 0;
  while (opaque / (S * S) > targetMax && guard++ < 40) {
    const hx = (rng() * S) | 0;
    const hy = (rng() * S) | 0;
    const offsets = [[0, 0], [1, 0], [0, 1]];
    const count = rng() < 0.55 ? 2 : 3;
    for (let k = 0; k < count; k++) {
      const px = (hx + offsets[k][0]) & 15;
      const py = (hy + offsets[k][1]) & 15;
      const idx = py * S + px;
      if (grid.alpha[idx]) {
        grid.alpha[idx] = 0;
        opaque--;
      }
    }
  }

  // 若过疏，补盖一两簇小叶
  guard = 0;
  while (opaque / (S * S) < targetMin && guard++ < 24) {
    const cx = (rng() * S) | 0;
    const cy = (rng() * S) | 0;
    const stamp = stamps[(rng() * stamps.length) | 0];
    stampLeaf(grid, cx, cy, stamp, recipe, 2, rng, true);
    opaque = 0;
    for (let i = 0; i < S * S; i++) if (grid.alpha[i]) opaque++;
  }

  // 给相邻有孔洞的叶缘像素微调暗/亮层次，让像素集群更立体
  const origAlpha = new Uint8Array(grid.alpha);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      if (!origAlpha[i]) continue;
      const upEmpty = !origAlpha[((y + S - 1) & 15) * S + x];
      const downEmpty = !origAlpha[((y + 1) & 15) * S + x];
      if (upEmpty && !downEmpty) {
        grid.rgb[i * 3] = clampByte(grid.rgb[i * 3] + 10);
        grid.rgb[i * 3 + 1] = clampByte(grid.rgb[i * 3 + 1] + 12);
        grid.rgb[i * 3 + 2] = clampByte(grid.rgb[i * 3 + 2] + 5);
      } else if (downEmpty && !upEmpty) {
        grid.rgb[i * 3] = clampByte(grid.rgb[i * 3] - 10);
        grid.rgb[i * 3 + 1] = clampByte(grid.rgb[i * 3 + 1] - 12);
        grid.rgb[i * 3 + 2] = clampByte(grid.rgb[i * 3 + 2] - 6);
      }
    }
  }

  return grid;
}

/**
 * 生成 32×32 蓬松交叉叶簇（Better Leaves 突出枝叶）：
 *   - 有效像素严格落在 y: [LEAF_FROND_TOP_PX .. LEAF_FROND_AIR_PX - 1] (4..27)，x: [1..30]
 *   - 外圈形成自然参差的像素叶簇（向外伸出方块约 3~4 像素），无矩形切边
 *   - 顶部偏亮、底部偏暗，内部适度镂空以露出方块本体与另一张交叉叶面
 */
function renderFrondTile(recipe, variantSeed) {
  const S = LEAF_FROND_SIZE; // 32
  const grid = createPixelGrid(S, S);
  const rng = mulberry32((recipe.seed ^ variantSeed) >>> 0);
  const stamps = LEAF_STAMPS[recipe.style] || LEAF_STAMPS.oak;
  const isConifer = recipe.style === 'spruce' || recipe.style === 'pine';
  const isAcacia = recipe.style === 'acacia';

  const yTop = LEAF_FROND_TOP_PX;      // 4
  const yBot = LEAF_FROND_AIR_PX - 1;  // 27

  // 安全盖章：严格限制在有效行内，保证顶部/底部不越界裁切
  const stampClamped = (cx, cy, stamp, baseLevel) => {
    const flipX = rng() < 0.5 ? -1 : 1;
    const flipY = rng() < 0.4 ? -1 : 1;
    for (let i = 0; i < stamp.length; i++) {
      const px = cx + stamp[i][0] * flipX;
      const py = cy + stamp[i][1] * flipY;
      if (px < 1 || px > S - 2 || py < yTop || py > yBot) continue;
      // 垂直明暗梯度：顶部略提亮，底部略压暗
      const hNorm = (py - yTop) / (yBot - yTop);
      const heightBias = hNorm < 0.30 ? 1 : (hNorm > 0.72 ? -1 : 0);
      const jitter = (rng() - 0.5) * 10;
      const [r, g, b] = toneColor(recipe, baseLevel + stamp[i][2] + heightBias, jitter);
      setPixel(grid, px, py, r, g, b, 255);
    }
  };

  // 1) 外圈突出叶簇：左右两侧伸出方块外（x ≈ 2..6 和 x ≈ 25..29）
  const sideRows = [8, 12, 16, 20, 23];
  for (const ry of sideRows) {
    for (const side of [0, 1]) {
      if (rng() < (isAcacia ? 0.25 : 0.14)) continue;
      const reach = 2 + ((rng() * 4) | 0); // 2..5，制造参差外轮廓
      const cx = side === 0 ? reach : (S - 1 - reach);
      const cy = ry + (((rng() * 3) | 0) - 1);
      const stamp = stamps[(rng() * stamps.length) | 0];
      stampClamped(cx, cy, stamp, rng() < 0.45 ? 2 : 1);
      // 往内再接一簇，避免外缘叶团悬空孤立
      const inX = side === 0 ? cx + 3 : cx - 3;
      stampClamped(inX, cy + (rng() < 0.5 ? 0 : 1), stamps[(rng() * stamps.length) | 0], 1);
    }
  }

  // 2) 顶部突出叶尖（y ≈ 5..9，形成参差蓬松的树冠顶轮廓）
  const topCols = [5, 9, 13, 18, 22, 26];
  for (const tx of topCols) {
    if (rng() < 0.16) continue;
    const cx = tx + (((rng() * 3) | 0) - 1);
    const cy = yTop + 1 + ((rng() * 4) | 0); // y = 5..8
    const stamp = stamps[(rng() * stamps.length) | 0];
    stampClamped(cx, cy, stamp, 2);
    // 向下连回主体
    stampClamped(cx + (rng() < 0.5 ? -1 : 1), cy + 3, stamps[(rng() * stamps.length) | 0], 1);
  }

  // 3) 底部垂叶（y ≈ 23..26，悬空树冠下缘可见，贴地时会被 UV 裁切在 y=25）
  const botCols = [6, 11, 16, 21, 25];
  for (const bx of botCols) {
    if (rng() < 0.22) continue;
    const cx = bx + (((rng() * 3) | 0) - 1);
    const cy = yBot - 1 - ((rng() * 3) | 0); // y = 24..26
    const stamp = stamps[(rng() * stamps.length) | 0];
    stampClamped(cx, cy, stamp, 1);
  }

  // 4) 中央交错叶丛（适度稀疏镂空，让光线和内部方块层次透出）
  const innerSkip = isConifer ? 0.30 : isAcacia ? 0.48 : 0.40;
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 5; gx++) {
      if (rng() < innerSkip) continue;
      const cx = 6 + Math.floor((gx + rng()) * 4.0);
      const cy = 9 + Math.floor((gy + rng()) * 3.8);
      const stamp = stamps[(rng() * stamps.length) | 0];
      stampClamped(cx, cy, stamp, rng() < 0.5 ? 2 : 1);
    }
  }

  // 5) 少量点缀外缘小叶尖（1~2 像素，丰富剪影与树影细节）
  for (let i = 0; i < 10; i++) {
    const angle = rng() * Math.PI * 2;
    const rx = 11 + rng() * 3.5;
    const ry = 8.5 + rng() * 2.8;
    const px = Math.round(15.5 + Math.cos(angle) * rx);
    const py = Math.round(15.5 + Math.sin(angle) * ry);
    if (px < 1 || px > S - 2 || py < yTop || py > yBot) continue;
    const [r, g, b] = toneColor(recipe, py < 14 ? 3 : 2, (rng() - 0.5) * 10);
    setPixel(grid, px, py, r, g, b, 255);
    if (rng() < 0.65 && px + 1 <= S - 2) {
      const [r2, g2, b2] = toneColor(recipe, py < 14 ? 2 : 1, (rng() - 0.5) * 10);
      setPixel(grid, px + 1, py, r2, g2, b2, 255);
    }
  }

  // 6) 清除完全孤立的单像素噪点（四周无相邻不透明像素则抹去），保证像素叶团干净利落
  const snap = new Uint8Array(grid.alpha);
  for (let y = yTop; y <= yBot; y++) {
    for (let x = 1; x < S - 1; x++) {
      const idx = y * S + x;
      if (!snap[idx]) continue;
      const neighbors =
        (snap[idx - 1] ? 1 : 0) +
        (snap[idx + 1] ? 1 : 0) +
        (snap[idx - S] ? 1 : 0) +
        (snap[idx + S] ? 1 : 0);
      if (neighbors === 0) grid.alpha[idx] = 0;
    }
  }

  return grid;
}

function blitGridToCanvas(ctx, grid, dstX, dstY) {
  const img = ctx.createImageData(grid.w, grid.h);
  const d = img.data;
  for (let i = 0; i < grid.w * grid.h; i++) {
    d[i * 4] = grid.rgb[i * 3];
    d[i * 4 + 1] = grid.rgb[i * 3 + 1];
    d[i * 4 + 2] = grid.rgb[i * 3 + 2];
    d[i * 4 + 3] = grid.alpha[i];
  }
  ctx.putImageData(img, dstX, dstY);
}

/**
 * 构建 256×256 Better Leaves 像素树叶图集，并同步将 16×16 方块面 1:1 绘入主图集。
 * 返回 canvas（供 UI/手持缩略图使用）与翻转 Y 轴的 textureData（供 WebGL DataTexture 上传）。
 */
export function buildLeafAtlas(mainAtlasCtx, mainTileOrigin, mainTileSize, leafTileMap) {
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = LEAF_ATLAS_SIZE;
  const ctx = atlas.getContext('2d');
  ctx.clearRect(0, 0, LEAF_ATLAS_SIZE, LEAF_ATLAS_SIZE);

  for (const recipe of LEAF_RECIPES) {
    const col = recipe.slot % LEAF_COLS;
    const row = (recipe.slot / LEAF_COLS) | 0;

    // 1) 16×16 方块面贴图 -> 左上象限 (col*32, row*32)
    const cubeGrid = renderCubeLeafTile(recipe);
    blitGridToCanvas(ctx, cubeGrid, col * LEAF_CELL, row * LEAF_CELL);

    // 2) 32×32 交叉叶簇 A -> 右上象限 (128 + col*32, row*32)
    const frondA = renderFrondTile(recipe, 0x9e3779b9);
    blitGridToCanvas(ctx, frondA, 128 + col * LEAF_FROND_SIZE, row * LEAF_FROND_SIZE);

    // 3) 32×32 交叉叶簇 B -> 左下象限 (col*32, 128 + row*32)
    const frondB = renderFrondTile(recipe, 0x517cc1b7);
    blitGridToCanvas(ctx, frondB, col * LEAF_FROND_SIZE, 128 + row * LEAF_FROND_SIZE);

    // 同步 1:1 写入主 16×16 方块图集（供地表预览取平均色与后备显示）
    const mainTi = leafTileMap[recipe.blockId];
    if (mainAtlasCtx && mainTi !== undefined) {
      const [mx, my] = mainTileOrigin(mainTi);
      mainAtlasCtx.save();
      mainAtlasCtx.imageSmoothingEnabled = false;
      mainAtlasCtx.clearRect(mx, my, mainTileSize, mainTileSize);
      mainAtlasCtx.drawImage(
        atlas,
        col * LEAF_CELL, row * LEAF_CELL, LEAF_INNER, LEAF_INNER,
        mx, my, mainTileSize, mainTileSize,
      );
      mainAtlasCtx.restore();
    }
  }

  // DataTexture 的 flipY=false，翻转行序以对齐 Canvas UV 方向
  const raw = ctx.getImageData(0, 0, LEAF_ATLAS_SIZE, LEAF_ATLAS_SIZE).data;
  const size = LEAF_ATLAS_SIZE;
  const textureData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const srcRow = y * size * 4;
    const dstRow = (size - 1 - y) * size * 4;
    textureData.set(raw.subarray(srcRow, srcRow + size * 4), dstRow);
  }

  return { canvas: atlas, textureData };
}
