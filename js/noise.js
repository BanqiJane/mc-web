// ============================================================
// noise.js — 确定性伪随机 / 值噪声 / 分形噪声（用于地形生成）
// ============================================================

/** 整数坐标 → [0,1) 的确定性哈希 */
export function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

/** 三维整数坐标哈希 → [0,1) */
export function hash3(x, y, z, seed) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1)
    ^ Math.imul(z | 0, 0xd3a2646c) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 二维值噪声，返回 [0,1) */
export function valueNoise2D(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const s = Math.imul(seed | 0, 0x9e3779b1);
  const x0 = Math.imul(xi, 0x27d4eb2d) ^ s, x1 = Math.imul(xi + 1, 0x27d4eb2d) ^ s;
  const y0 = Math.imul(yi, 0x165667b1), y1 = Math.imul(yi + 1, 0x165667b1);
  let ha = x0 ^ y0;
  ha = Math.imul(ha ^ (ha >>> 15), 0x85ebca6b); ha = Math.imul(ha ^ (ha >>> 13), 0xc2b2ae35);
  const a = (ha ^ (ha >>> 16)) >>> 0;
  let hb = x1 ^ y0;
  hb = Math.imul(hb ^ (hb >>> 15), 0x85ebca6b); hb = Math.imul(hb ^ (hb >>> 13), 0xc2b2ae35);
  const b = (hb ^ (hb >>> 16)) >>> 0;
  let hc = x0 ^ y1;
  hc = Math.imul(hc ^ (hc >>> 15), 0x85ebca6b); hc = Math.imul(hc ^ (hc >>> 13), 0xc2b2ae35);
  const c = (hc ^ (hc >>> 16)) >>> 0;
  let hd = x1 ^ y1;
  hd = Math.imul(hd ^ (hd >>> 15), 0x85ebca6b); hd = Math.imul(hd ^ (hd >>> 13), 0xc2b2ae35);
  const d = (hd ^ (hd >>> 16)) >>> 0;
  const ab = a + (b - a) * u;
  const cd = c + (d - c) * u;
  return (ab + (cd - ab) * v) / 4294967296;
}

/** 分形叠加噪声（多个八度），返回约 [0,1]，均值 0.5 */
export function fbm2D(x, y, seed, octaves = 4) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + i * 131);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/** 三维值噪声，返回 [0,1) */
export function valueNoise3D(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const s = Math.imul(seed | 0, 0x9e3779b1);
  const x0 = Math.imul(xi, 0x27d4eb2d) ^ s, x1 = Math.imul(xi + 1, 0x27d4eb2d) ^ s;
  const y0 = Math.imul(yi, 0x165667b1), y1 = Math.imul(yi + 1, 0x165667b1);
  const z0 = Math.imul(zi, 0xd3a2646c), z1 = Math.imul(zi + 1, 0xd3a2646c);
  const mixH = (h) => {
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  };
  const c000 = mixH(x0 ^ y0 ^ z0), c100 = mixH(x1 ^ y0 ^ z0);
  const c010 = mixH(x0 ^ y1 ^ z0), c110 = mixH(x1 ^ y1 ^ z0);
  const c001 = mixH(x0 ^ y0 ^ z1), c101 = mixH(x1 ^ y0 ^ z1);
  const c011 = mixH(x0 ^ y1 ^ z1), c111 = mixH(x1 ^ y1 ^ z1);
  const a00 = c000 + (c100 - c000) * u, a10 = c010 + (c110 - c010) * u;
  const a01 = c001 + (c101 - c001) * u, a11 = c011 + (c111 - c011) * u;
  const b0 = a00 + (a10 - a00) * v, b1 = a01 + (a11 - a01) * v;
  return (b0 + (b1 - b0) * w) / 4294967296;
}

/**
 * 沿同一垂直列 (x, z 固定，y 递增) 批量采样三维值噪声：
 * 复用水平 4 格哈希与双线性插值，仅在 y 跨入新网格层时计算下一层切片。
 */
export function makeColumnNoise3D(x, z, sy, oy, seed) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), w = zf * zf * (3 - 2 * zf);
  const s = Math.imul(seed | 0, 0x9e3779b1);
  const x0 = Math.imul(xi, 0x27d4eb2d) ^ s, x1 = Math.imul(xi + 1, 0x27d4eb2d) ^ s;
  const z0 = Math.imul(zi, 0xd3a2646c), z1 = Math.imul(zi + 1, 0xd3a2646c);
  const xz00 = x0 ^ z0, xz10 = x1 ^ z0, xz01 = x0 ^ z1, xz11 = x1 ^ z1;
  const slice = (yi) => {
    const ym = Math.imul(yi, 0x165667b1);
    let h00 = xz00 ^ ym;
    h00 = Math.imul(h00 ^ (h00 >>> 15), 0x85ebca6b); h00 = Math.imul(h00 ^ (h00 >>> 13), 0xc2b2ae35);
    const c00 = (h00 ^ (h00 >>> 16)) >>> 0;
    let h10 = xz10 ^ ym;
    h10 = Math.imul(h10 ^ (h10 >>> 15), 0x85ebca6b); h10 = Math.imul(h10 ^ (h10 >>> 13), 0xc2b2ae35);
    const c10 = (h10 ^ (h10 >>> 16)) >>> 0;
    let h01 = xz01 ^ ym;
    h01 = Math.imul(h01 ^ (h01 >>> 15), 0x85ebca6b); h01 = Math.imul(h01 ^ (h01 >>> 13), 0xc2b2ae35);
    const c01 = (h01 ^ (h01 >>> 16)) >>> 0;
    let h11 = xz11 ^ ym;
    h11 = Math.imul(h11 ^ (h11 >>> 15), 0x85ebca6b); h11 = Math.imul(h11 ^ (h11 >>> 13), 0xc2b2ae35);
    const c11 = (h11 ^ (h11 >>> 16)) >>> 0;
    const a0 = c00 + (c10 - c00) * u;
    const a1 = c01 + (c11 - c01) * u;
    return (a0 + (a1 - a0) * w) / 4294967296;
  };
  let lastYi = -2147483648, s0 = 0, s1 = 0;
  return (y) => {
    const py = y * sy + oy;
    const yi = Math.floor(py);
    if (yi !== lastYi) {
      if (yi === lastYi + 1) { s0 = s1; s1 = slice(yi + 1); }
      else { s0 = slice(yi); s1 = slice(yi + 1); }
      lastYi = yi;
    }
    const yf = py - yi;
    return s0 + (s1 - s0) * (yf * yf * (3 - 2 * yf));
  };
}

/** 三维分形噪声 */
export function fbm3D(x, y, z, seed, octaves = 2) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3D(x * freq, y * freq, z * freq, seed + i * 131);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}
