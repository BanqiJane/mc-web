// ============================================================
// leaf-textures.js — 清爽舒眼的高清树叶纹理图集（Faithful / 柔和手绘风）
// 设计原则：
//   1. 大块舒朗的柔和叶团 + 低频明暗过渡，避免高对比细碎杂点伤眼；
//   2. 严格无缝环绕绘制，但在边缘处让所有前景独立叶片自动收敛于安全区内，
//      杜绝任何“被方块边界硬切一半”的残缺叶片；
//   3. 每张 112×112 贴图带 8px 环绕缓冲带写入 512×512 (4×4) 2 的幂次图集，
//      且保持全不透明（内底暗叶色 + 柔和叶团），既无需昂贵的透明重绘与双遍阴影，
//      又能像高清材质包一样干净、细腻、流畅。
// ============================================================
import { BLOCK } from './block-ids.js';

export const LEAF_COLS = 4;
export const LEAF_CELL = 128;
export const LEAF_PAD = 8;
export const LEAF_INNER = LEAF_CELL - LEAF_PAD * 2; // 112
export const LEAF_ATLAS_SIZE = LEAF_COLS * LEAF_CELL; // 512

/** 每种树叶方块在高清图集中的槽位索引 */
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

/** 高清树叶图集每个槽位的 UV（指向 112×112 无缝内核区，避免 Mipmap 跨槽渗色） */
export const LEAF_TILE_UV = (() => {
  const out = [];
  const inset = 0.5 / LEAF_ATLAS_SIZE;
  for (let slot = 0; slot < LEAF_COLS * LEAF_COLS; slot++) {
    const col = slot % LEAF_COLS;
    const row = (slot / LEAF_COLS) | 0;
    const x0 = col * LEAF_CELL + LEAF_PAD;
    const y0 = row * LEAF_CELL + LEAF_PAD;
    const x1 = x0 + LEAF_INNER;
    const y1 = y0 + LEAF_INNER;
    out.push({
      u0: x0 / LEAF_ATLAS_SIZE + inset,
      u1: x1 / LEAF_ATLAS_SIZE - inset,
      v0: 1 - y1 / LEAF_ATLAS_SIZE + inset,
      v1: 1 - y0 / LEAF_ATLAS_SIZE - inset,
    });
  }
  return out;
})();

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

function rgb(c, mul = 1, add = 0) {
  return `rgb(${clampByte(c[0] * mul + add)},${clampByte(c[1] * mul + add)},${clampByte(c[2] * mul + add)})`;
}

function rgba(c, alpha, mul = 1, add = 0) {
  return `rgba(${clampByte(c[0] * mul + add)},${clampByte(c[1] * mul + add)},${clampByte(c[2] * mul + add)},${alpha})`;
}

function mixColor(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/** 3×3 环绕绘制（用于底层无缝柔光团块，保证相邻方块边缘色平滑衔接） */
function drawWrapped(ctx, x, y, drawFn) {
  const S = LEAF_INNER;
  for (let ox = -S; ox <= S; ox += S) {
    for (let oy = -S; oy <= S; oy += S) {
      const px = x + ox;
      const py = y + oy;
      if (px < -48 || px > S + 48 || py < -48 || py > S + 48) continue;
      drawFn(px, py);
    }
  }
}

/** 柔和圆润宽叶路径（线条流畅舒展，无刺眼锯齿） */
function traceSoftLeaf(ctx, len, wid, shape) {
  ctx.beginPath();
  if (shape === 'oak') {
    // 温润圆裂橡叶
    ctx.moveTo(-len * 0.50, 0);
    ctx.bezierCurveTo(-len * 0.34, -wid * 0.56, -len * 0.14, -wid * 0.78, len * 0.04, -wid * 0.62);
    ctx.bezierCurveTo(len * 0.22, -wid * 0.86, len * 0.44, -wid * 0.46, len * 0.52, 0);
    ctx.bezierCurveTo(len * 0.44, wid * 0.46, len * 0.22, wid * 0.86, len * 0.04, wid * 0.62);
    ctx.bezierCurveTo(-len * 0.14, wid * 0.78, -len * 0.34, wid * 0.56, -len * 0.50, 0);
  } else if (shape === 'poplar') {
    // 圆润心形颤杨叶
    ctx.moveTo(-len * 0.44, 0);
    ctx.bezierCurveTo(-len * 0.46, -wid * 0.78, -len * 0.06, -wid * 0.94, len * 0.20, -wid * 0.58);
    ctx.bezierCurveTo(len * 0.38, -wid * 0.32, len * 0.46, -wid * 0.14, len * 0.54, 0);
    ctx.bezierCurveTo(len * 0.46, wid * 0.14, len * 0.38, wid * 0.32, len * 0.20, wid * 0.58);
    ctx.bezierCurveTo(-len * 0.06, wid * 0.94, -len * 0.46, wid * 0.78, -len * 0.44, 0);
  } else if (shape === 'birch') {
    // 优雅椭圆尖叶
    ctx.moveTo(-len * 0.46, 0);
    ctx.bezierCurveTo(-len * 0.26, -wid * 0.86, len * 0.18, -wid * 0.76, len * 0.54, 0);
    ctx.bezierCurveTo(len * 0.18, wid * 0.76, -len * 0.26, wid * 0.86, -len * 0.46, 0);
  } else {
    // 饱满宽阔热带/红树叶
    ctx.moveTo(-len * 0.50, 0);
    ctx.bezierCurveTo(-len * 0.20, -wid * 0.92, len * 0.24, -wid * 0.86, len * 0.54, 0);
    ctx.bezierCurveTo(len * 0.24, wid * 0.86, -len * 0.20, wid * 0.92, -len * 0.50, 0);
  }
  ctx.closePath();
}

/** 绘制单枚完整、舒展的高清叶片（柔和渐变 + 淡雅主脉，无生硬黑边） */
function drawCompleteLeaf(ctx, x, y, len, wid, angle, shape, color, brightColor, veinColor, highlight) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // 轻微柔阴影，柔和拉开前后层次，不制造杂乱黑点
  ctx.shadowColor = 'rgba(10, 22, 10, 0.22)';
  ctx.shadowBlur = 3.0;
  ctx.shadowOffsetX = 0.6;
  ctx.shadowOffsetY = 1.2;

  const grad = ctx.createLinearGradient(-len * 0.45, -wid * 0.5, len * 0.48, wid * 0.5);
  grad.addColorStop(0, rgb(color, 0.88));
  grad.addColorStop(0.55, rgb(color, 1.03));
  grad.addColorStop(1, rgb(brightColor, 1.04));
  ctx.fillStyle = grad;
  traceSoftLeaf(ctx, len, wid, shape);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;

  // 柔和同色系细边（低对比，护眼不杂乱）
  ctx.strokeStyle = rgba(color, 0.36, 0.68);
  ctx.lineWidth = 0.85;
  traceSoftLeaf(ctx, len, wid, shape);
  ctx.stroke();

  // 淡雅主叶脉
  ctx.strokeStyle = rgba(veinColor, highlight ? 0.52 : 0.34);
  ctx.lineWidth = 0.9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-len * 0.42, 0);
  ctx.lineTo(len * 0.36, 0);
  ctx.stroke();

  // 向阳叶片的一笔柔光高光
  if (highlight) {
    ctx.strokeStyle = rgba(brightColor, 0.38, 1.12, 14);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-len * 0.16, -wid * 0.36);
    ctx.quadraticCurveTo(len * 0.10, -wid * 0.54, len * 0.34, -wid * 0.10);
    ctx.stroke();
  }

  ctx.restore();
}

/** 舒朗柔和的金合欢羽叶团（完整收在方块安全区内，绝不裁切） */
function drawCompleteAcaciaCluster(ctx, x, y, len, angle, color, brightColor, stemColor, highlight) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.shadowColor = 'rgba(18, 22, 8, 0.18)';
  ctx.shadowBlur = 2.4;
  ctx.shadowOffsetY = 1.0;

  ctx.strokeStyle = rgba(stemColor, 0.72);
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-len * 0.44, 0);
  ctx.lineTo(len * 0.44, 0);
  ctx.stroke();

  const pairs = 4;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const lx = -len * 0.32 + t * len * 0.64;
    const w = 4.2 + (1 - Math.abs(t - 0.5)) * 2.2;
    const h = 2.4 + (1 - Math.abs(t - 0.5)) * 0.9;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(lx, side * 1.4);
      ctx.rotate(side * 0.65);
      ctx.fillStyle = rgb(highlight && i >= pairs - 2 ? brightColor : color, 0.96 + t * 0.08);
      ctx.beginPath();
      ctx.ellipse(w * 0.42, 0, w * 0.55, h * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

/** 柔和舒展的针叶枝团（云杉短针人字簇 / 松树放射松针簇，完整落于安全区内） */
function drawCompleteConiferCluster(ctx, x, y, len, angle, shape, color, brightColor, twigColor, highlight) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.shadowColor = 'rgba(6, 16, 12, 0.22)';
  ctx.shadowBlur = 2.6;
  ctx.shadowOffsetY = 1.0;

  if (shape === 'pine') {
    // 柔和放射长针簇（7 根饱满针叶，质心居中，保证任意旋转角均不越出安全区）
    const ox = -len * 0.34;
    const needles = 7;
    for (let i = 0; i < needles; i++) {
      const a = ((i / (needles - 1)) - 0.5) * 1.55;
      const nl = len * (0.68 + (i % 2) * 0.14);
      const ex = ox + Math.cos(a) * nl;
      const ey = Math.sin(a) * nl;
      const grad = ctx.createLinearGradient(ox, 0, ex, ey);
      grad.addColorStop(0, rgb(color, 0.85));
      grad.addColorStop(1, rgb(highlight ? brightColor : color, 1.08));
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ox, 0);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
    ctx.fillStyle = rgb(twigColor, 1.0);
    ctx.beginPath();
    ctx.arc(ox, 0, 2.0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // 云杉柔和针叶枝（5 对圆润针叶）
    ctx.strokeStyle = rgba(twigColor, 0.78);
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-len * 0.44, 0);
    ctx.lineTo(len * 0.44, 0);
    ctx.stroke();

    const pairs = 5;
    for (let i = 0; i < pairs; i++) {
      const t = i / (pairs - 1);
      const bx = -len * 0.36 + t * len * 0.72;
      const nl = (6.2 + (1 - t * 0.45) * 4.0) * (len / 28);
      for (const side of [-1, 1]) {
        const ang = side * (0.72 + (1 - t) * 0.2);
        const ex = bx + Math.cos(ang) * nl;
        const ey = Math.sin(ang) * nl;
        const grad = ctx.createLinearGradient(bx, 0, ex, ey);
        grad.addColorStop(0, rgb(color, 0.86));
        grad.addColorStop(1, rgb(highlight ? brightColor : color, 1.06));
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

/** 11 种树叶的清爽柔和高清配色配方（降低明暗尖锐反差，视觉更舒适） */
const LEAF_RECIPES = [
  {
    blockId: BLOCK.LEAVES, slot: 0, shape: 'oak', seed: 10911,
    deep: [34, 72, 24], base: [58, 108, 38], bright: [96, 148, 56], vein: [128, 174, 78], twig: [78, 58, 38],
  },
  {
    blockId: BLOCK.JUNGLE_LEAVES, slot: 1, shape: 'broad', seed: 62111,
    deep: [28, 82, 26], base: [48, 126, 40], bright: [88, 168, 58], vein: [126, 194, 82], twig: [74, 58, 36],
  },
  {
    blockId: BLOCK.ACACIA_LEAVES, slot: 2, shape: 'acacia', seed: 62211,
    deep: [76, 88, 32], base: [118, 134, 50], bright: [156, 168, 72], vein: [176, 186, 94], twig: [96, 86, 68],
  },
  {
    blockId: BLOCK.MANGROVE_LEAVES, slot: 3, shape: 'broad', seed: 62311,
    deep: [28, 68, 36], base: [48, 104, 54], bright: [82, 140, 76], vein: [114, 168, 102], twig: [82, 54, 42],
  },
  {
    blockId: BLOCK.DARK_OAK_LEAVES, slot: 4, shape: 'oak', seed: 62411,
    deep: [22, 52, 20], base: [38, 80, 32], bright: [66, 114, 48], vein: [92, 138, 68], twig: [58, 42, 28],
  },
  {
    blockId: BLOCK.POPLAR_LEAVES, slot: 5, shape: 'poplar', seed: 62511,
    deep: [66, 104, 30], base: [112, 156, 50], bright: [158, 196, 76], vein: [186, 216, 106], twig: [118, 114, 96],
  },
  {
    blockId: BLOCK.POPLAR_LEAVES_GOLD, slot: 6, shape: 'poplar', seed: 63911,
    deep: [146, 108, 28], base: [206, 168, 50], bright: [242, 210, 88], vein: [252, 228, 126], twig: [118, 104, 78],
  },
  {
    blockId: BLOCK.POPLAR_LEAVES_AMBER, slot: 7, shape: 'poplar', seed: 64011,
    deep: [128, 62, 24], base: [192, 110, 42], bright: [234, 154, 68], vein: [248, 192, 106], twig: [104, 76, 56],
  },
  {
    blockId: BLOCK.BIRCH_LEAVES, slot: 8, shape: 'birch', seed: 62611,
    deep: [52, 94, 42], base: [88, 140, 66], bright: [132, 182, 96], vein: [164, 204, 124], twig: [148, 136, 122],
  },
  {
    blockId: BLOCK.SPRUCE_LEAVES, slot: 9, shape: 'spruce', seed: 62711,
    deep: [22, 54, 44], base: [40, 84, 66], bright: [70, 122, 94], vein: [98, 148, 118], twig: [68, 50, 34],
  },
  {
    blockId: BLOCK.PINE_LEAVES, slot: 10, shape: 'pine', seed: 62811,
    deep: [26, 60, 36], base: [46, 92, 56], bright: [80, 134, 82], vein: [110, 160, 104], twig: [92, 60, 38],
  },
];

/** 在 112×112 画布上绘制清爽、柔和且无边界硬裁切的高清树叶 */
function renderSingleLeafTile(recipe) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = LEAF_INNER;
  const ctx = tile.getContext('2d');
  const rng = mulberry32(recipe.seed);
  const S = LEAF_INNER;

  // 1) 柔和深叶底色：模拟树冠内部的自然暗影纵深，不再出现刺眼黑洞或透视闪烁
  ctx.fillStyle = rgb(recipe.deep, 0.96);
  ctx.fillRect(0, 0, S, S);

  // 2) 无缝低频云状叶团（3×3 环绕径向渐变）：让相邻树叶方块在边界处柔和融合，彻底消除硬接缝
  for (let i = 0; i < 18; i++) {
    const cx = rng() * S;
    const cy = rng() * S;
    const rad = 20 + rng() * 20;
    const c = mixColor(recipe.deep, recipe.base, 0.45 + rng() * 0.55);
    drawWrapped(ctx, cx, cy, (px, py) => {
      const grad = ctx.createRadialGradient(px, py, rad * 0.12, px, py, rad);
      grad.addColorStop(0, rgba(c, 0.72));
      grad.addColorStop(0.65, rgba(c, 0.34));
      grad.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // 3) 少量若隐若现的暖色小枝条（严格收在安全区内）
  for (let i = 0; i < 3; i++) {
    const x1 = 18 + rng() * (S - 36);
    const y1 = 18 + rng() * (S - 36);
    const a = rng() * Math.PI * 2;
    const len = 14 + rng() * 16;
    const x2 = Math.max(12, Math.min(S - 12, x1 + Math.cos(a) * len));
    const y2 = Math.max(12, Math.min(S - 12, y1 + Math.sin(a) * len));
    ctx.strokeStyle = rgba(recipe.twig, 0.55);
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // 4) 舒朗完整的前景叶片（分中层 + 高光两层，总数克制在 ~24 枚大叶，且圆心严格限制在安全区内）
  //    因为每枚叶片的半径 <= margin，所以每枚叶片 100% 完整，绝不会被方块边缘硬切一半。
  const layers = [
    { grid: 4, lenMin: 22, lenMax: 29, highlight: false },
    { grid: 3, lenMin: 20, lenMax: 27, highlight: true },
  ];
  for (const layer of layers) {
    const isConifer = recipe.shape === 'spruce' || recipe.shape === 'pine';
    const isAcacia = recipe.shape === 'acacia';
    const margin = Math.ceil(layer.lenMax * 0.56) + 2; // 保证叶片完整不触碰四边
    const span = S - margin * 2;
    const step = span / layer.grid;
    for (let gy = 0; gy < layer.grid; gy++) {
      for (let gx = 0; gx < layer.grid; gx++) {
        // 轻微稀疏化，留出自然的深色底叶呼吸空间，不拥挤、不刺眼
        if (!layer.highlight && rng() < 0.14) continue;
        if (layer.highlight && rng() < 0.18) continue;
        const x = margin + (gx + 0.18 + rng() * 0.64) * step;
        const y = margin + (gy + 0.18 + rng() * 0.64) * step;
        const len = layer.lenMin + rng() * (layer.lenMax - layer.lenMin);
        const wid = len * (recipe.shape === 'poplar' ? 0.64 : 0.58) * (0.9 + rng() * 0.18);
        const angle = rng() * Math.PI * 2;
        const baseCol = layer.highlight
          ? mixColor(recipe.base, recipe.bright, 0.45 + rng() * 0.45)
          : mixColor(recipe.deep, recipe.base, 0.55 + rng() * 0.45);
        const hiCol = mixColor(baseCol, recipe.bright, layer.highlight ? 0.65 : 0.35);

        if (isAcacia) {
          drawCompleteAcaciaCluster(ctx, x, y, len * 1.04, angle, baseCol, hiCol, recipe.twig, layer.highlight);
        } else if (isConifer) {
          drawCompleteConiferCluster(ctx, x, y, len * 0.92, angle, recipe.shape, baseCol, hiCol, recipe.twig, layer.highlight);
        } else {
          drawCompleteLeaf(ctx, x, y, len, wid, angle, recipe.shape, baseCol, hiCol, recipe.vein, layer.highlight);
        }
      }
    }
  }

  return tile;
}

/**
 * 构建 512×512 高清树叶图集，并同步将降采样版本绘入主 16×16 方块图集，
 * 以便高空地表预览（surface-preview.js）自动采样到准确叶色。
 */
export function buildLeafAtlas(mainAtlasCtx, mainTileOrigin, mainTileSize, leafTileMap) {
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = LEAF_ATLAS_SIZE;
  const ctx = atlas.getContext('2d');
  ctx.clearRect(0, 0, LEAF_ATLAS_SIZE, LEAF_ATLAS_SIZE);

  for (const recipe of LEAF_RECIPES) {
    const tile = renderSingleLeafTile(recipe);
    const col = recipe.slot % LEAF_COLS;
    const row = (recipe.slot / LEAF_COLS) | 0;
    const cellX = col * LEAF_CELL;
    const cellY = row * LEAF_CELL;

    // 裁切到当前 128×128 槽位并做 3×3 无缝拓边，保证 Mipmap 缩小时绝不跨槽渗色
    ctx.save();
    ctx.beginPath();
    ctx.rect(cellX, cellY, LEAF_CELL, LEAF_CELL);
    ctx.clip();
    for (let ox = -LEAF_INNER; ox <= LEAF_INNER; ox += LEAF_INNER) {
      for (let oy = -LEAF_INNER; oy <= LEAF_INNER; oy += LEAF_INNER) {
        ctx.drawImage(tile, cellX + LEAF_PAD + ox, cellY + LEAF_PAD + oy);
      }
    }
    ctx.restore();

    // 同步降采样一份到主 16×16 图集（供地表预览取平均色与后备显示）
    const mainTi = leafTileMap[recipe.blockId];
    if (mainAtlasCtx && mainTi !== undefined) {
      const [mx, my] = mainTileOrigin(mainTi);
      mainAtlasCtx.save();
      mainAtlasCtx.imageSmoothingEnabled = true;
      mainAtlasCtx.clearRect(mx, my, mainTileSize, mainTileSize);
      mainAtlasCtx.drawImage(tile, 0, 0, LEAF_INNER, LEAF_INNER, mx, my, mainTileSize, mainTileSize);
      mainAtlasCtx.restore();
    }
  }

  return atlas;
}
