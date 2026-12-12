// ============================================================
// water.js — 原版风格水流：0-7 级流水 / 8 级落水、7 格扩散、
//            寻找落差、无限水源、水面高度与水流推力
// ============================================================
import { BLOCK, BLOCKS } from './blocks.js';

export const WATER_MAX_LEVEL = 7;   // 横向最多 7 格（源头 0，流水 1-7）
export const WATER_FALLING = 8;     // 向下流动的落水
export const WATER_TICK_MS = 250;   // 原版 5 game tick / 格

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

export const isWaterId = (id) => id === BLOCK.WATER;

/** 水能冲走 / 替换的方块：空气、作物、花草、树苗、火把等非实体交叉面方块 */
export function isWaterReplaceable(id) {
  if (id === BLOCK.AIR) return true;
  const def = BLOCKS[id];
  return !!(def && def.cross && !def.solid);
}

export function waterLevelOf(meta) {
  return meta & 15;
}

/** 水面高度（方块内 0..1）；上方还有水时是满格 */
export function waterTopHeight(meta, aboveWater) {
  const level = waterLevelOf(meta);
  if (aboveWater || level === WATER_FALLING) return 1;
  return Math.max(1 / 9, (8 - Math.min(level, WATER_MAX_LEVEL)) / 9);
}

/** 某格水面的绝对高度；不是水返回 null */
export function waterHeightAt(world, x, y, z) {
  if (world.getBlock(x, y, z) !== BLOCK.WATER) return null;
  return waterTopHeight(world.getMeta(x, y, z), world.getBlock(x, y + 1, z) === BLOCK.WATER);
}

/**
 * 水块四个角的水面高度（用于平滑斜坡渲染）。
 * 角高度取相邻四格水面的平均值；非水格回退到本格高度，
 * 这样水面之间不会有缝隙，孤立水源也保持平整。
 */
export function waterCornerHeights(world, x, y, z) {
  const own = waterHeightAt(world, x, y, z);
  const base = own === null ? 8 / 9 : own;
  const out = [base, base, base, base];
  for (let cz = 0; cz < 2; cz++) {
    for (let cx = 0; cx < 2; cx++) {
      let sum = 0;
      for (let dz = -1; dz <= 0; dz++) {
        for (let dx = -1; dx <= 0; dx++) {
          const h = waterHeightAt(world, x + cx + dx, y, z + cz + dz);
          sum += h === null ? base : h;
        }
      }
      out[cz * 2 + cx] = sum / 4;
    }
  }
  return out;
}

/** 水流方向（水平单位向量），用于推动玩家 / 掉落物 */
export function waterCurrent(world, x, y, z) {
  if (world.getBlock(x, y, z) !== BLOCK.WATER) return null;
  const myMeta = world.getMeta(x, y, z) & 15;
  const my = myMeta === WATER_FALLING ? 8 : myMeta;
  const canSpread = myMeta !== WATER_FALLING && (myMeta === 0 || myMeta < WATER_MAX_LEVEL);
  let vx = 0, vz = 0;
  for (const [dx, dz] of SIDES) {
    if (!world.contains(x + dx, z + dz)) continue;
    const nid = world.getBlock(x + dx, y, z + dz);
    if (nid === BLOCK.WATER) {
      const nm = world.getMeta(x + dx, y, z + dz) & 15;
      const n = nm === WATER_FALLING ? 8 : nm;
      const d = Math.sign(n - my);
      vx += dx * d;
      vz += dz * d;
    } else if (canSpread && isWaterReplaceable(nid)) {
      vx += dx;
      vz += dz;
    }
  }
  if (vx === 0 && vz === 0) return null;
  const len = Math.hypot(vx, vz);
  return { x: vx / len, z: vz / len, strength: 1.4 };
}

/** 水流模拟器：事件驱动，保存水流等级在方块 meta 中 */
export class WaterSim {
  constructor(world, { onWash } = {}) {
    this.world = world;
    this.onWash = onWash || null;
    this._heap = [];
    this._scheduled = new Map();
    this._seq = 0;
  }

  get queueLength() { return this._heap.length; }

  _now() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  _key(x, y, z) { return this.world.blockKey(x, y, z); }

  schedule(x, y, z, delay = WATER_TICK_MS) {
    if (!this.world.contains(x, z)) return;
    const point = this.world.blockPoint(x, z);
    x = point.x;
    z = point.z;
    const t = this._now() + delay;
    const k = this._key(x, y, z);
    const prev = this._scheduled.get(k);
    if (prev !== undefined && prev <= t) return;
    this._scheduled.set(k, t);
    this._push({ t, seq: this._seq++, x, y, z });
  }

  _less(a, b) {
    return a.t < b.t || (a.t === b.t && a.seq < b.seq);
  }

  _push(e) {
    const h = this._heap;
    h.push(e);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this._less(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }

  _pop() {
    const h = this._heap;
    const top = h[0];
    const last = h.pop();
    if (h.length && last) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let small = i;
        if (l < h.length && this._less(h[l], h[small])) small = l;
        if (r < h.length && this._less(h[r], h[small])) small = r;
        if (small === i) break;
        [h[i], h[small]] = [h[small], h[i]];
        i = small;
      }
    }
    return top;
  }

  /** 处理到期的水流更新；force=true 时用于调试/测试一次性推进所有水流 */
  process(now = this._now(), force = false) {
    let steps = 0;
    const maxSteps = force ? 500000 : 4096;
    while (this._heap.length && steps < maxSteps) {
      const e = this._heap[0];
      if (!force && e.t > now) break;
      this._pop();
      const k = this._key(e.x, e.y, e.z);
      if (this._scheduled.get(k) !== e.t) continue;
      this._scheduled.delete(k);
      this._update(e.x, e.y, e.z);
      steps++;
    }
  }

  pump() { this.process(Infinity, true); }

  /** 方块变化回调：安排自身/周围水体重新计算 */
  onBlockChange(x, y, z, id, old) {
    const newWater = id === BLOCK.WATER;
    const oldWater = old === BLOCK.WATER;

    // 水冲走植物 / 火把：掉对应物品
    if (newWater && old !== BLOCK.AIR && isWaterReplaceable(old) && this.onWash) {
      this.onWash(x, y, z, old);
    }

    // 新出现的水 / 新空出的可替换格需要自身更新；旧水消失时不排自身，
    // 避免流水倒灌回被舀走的水源缺口，让水从缺口向外逐格退去。
    if (newWater && !oldWater) this.schedule(x, y, z, 50);
    else if (!newWater && isWaterReplaceable(id) && !oldWater) {
      this.schedule(x, y, z, WATER_TICK_MS);
    }

    let nearWater = false;
    for (const [dx, dy, dz] of NEIGHBORS) {
      if (this.world.getBlock(x + dx, y + dy, z + dz) === BLOCK.WATER) {
        nearWater = true;
        break;
      }
    }
    if (!newWater && !oldWater && !nearWater) return;

    // 只通知相邻水体按原版 5 tick 节拍重算；空位扩散统一由 _spread 安排，
    // 避免新水把周围空位提前填满（这样每格约 250ms，与原版一致）。
    for (const [dx, dy, dz] of NEIGHBORS) {
      if (this.world.getBlock(x + dx, y + dy, z + dz) === BLOCK.WATER) {
        this.schedule(x + dx, y + dy, z + dz, WATER_TICK_MS);
      }
    }
  }

  _set(x, y, z, id, meta) {
    if (id === BLOCK.WATER) this.world.setBlock(x, y, z, id, false, meta & 15);
    else this.world.setBlock(x, y, z, id);
  }

  _update(x, y, z) {
    const world = this.world;
    const id = world.getBlock(x, y, z);

    if (id !== BLOCK.WATER) {
      if (!isWaterReplaceable(id)) return;
      const target = this._targetLevel(x, y, z, null);
      if (target === null) return;
      this._set(x, y, z, BLOCK.WATER, target);
      this._spread(x, y, z, target);
      return;
    }

    const cur = world.getMeta(x, y, z) & 15;
    if (cur === 0) {
      // 水源永远保留，只负责继续扩散
      this._spread(x, y, z, 0);
      return;
    }

    const aboveWater = world.getBlock(x, y + 1, z) === BLOCK.WATER;
    const target = this._targetLevel(x, y, z, cur);
    if (target === null || (target > cur && !(aboveWater && target === WATER_FALLING))) {
      // 没有更强的邻接水源 / 上方来水：流水退去
      this._set(x, y, z, BLOCK.AIR);
      return;
    }
    if (target !== cur) this._set(x, y, z, BLOCK.WATER, target);
    // 即使水位不变也要尝试扩散：旁边新挖出的空位需要重新流入
    this._spread(x, y, z, target);
  }

  /**
   * 计算某格水应有的等级：
   *  - 0 = 水源（邻接两个水源，或一个水源 + 正上方水源，且有支撑）
   *  - 1..7 = 流水；8 = 落水
   *  - null = 没有水源供给
   * cur 为当前等级（空气传 null）；已有流水不接受比自身更弱的邻水供给，
   * 这样移除水源后整条水渠会逐格退去，而不是被下游水反灌。
   */
  _targetLevel(x, y, z, cur) {
    const world = this.world;
    const aboveWater = world.getBlock(x, y + 1, z) === BLOCK.WATER;
    const aboveMeta = aboveWater ? (world.getMeta(x, y + 1, z) & 15) : 0;

    let sources = 0;
    for (const [dx, dz] of SIDES) {
      if (world.getBlock(x + dx, y, z + dz) !== BLOCK.WATER) continue;
      if ((world.getMeta(x + dx, y, z + dz) & 15) === 0) sources++;
    }
    const below = world.getBlock(x, y - 1, z);
    const support = BLOCKS[below].solid
      || (below === BLOCK.WATER && (world.getMeta(x, y - 1, z) & 15) === 0);

    if (cur !== null && support && (sources >= 2 || (sources >= 1 && aboveWater && aboveMeta === 0))) {
      return 0; // 无限水源（只把已有的流水转化为水源，凭空格由水流进入）
    }
    if (aboveWater) return WATER_FALLING;

    let best = null;
    for (const [dx, dz] of SIDES) {
      if (world.getBlock(x + dx, y, z + dz) !== BLOCK.WATER) continue;
      const belowN = world.getBlock(x + dx, y - 1, z + dz);
      // 邻水下方是水/空洞时会继续向下，不会在本层向侧面供水
      if (belowN === BLOCK.WATER || isWaterReplaceable(belowN)) continue;
      const nm = world.getMeta(x + dx, y, z + dz) & 15;
      const lv = nm === 0 ? 1 : (nm === WATER_FALLING ? 1 : nm + 1);
      if (lv > WATER_MAX_LEVEL) continue;
      if (cur !== null && lv > cur) continue;
      if (best === null || lv < best) best = lv;
    }
    return best;
  }

  /** 向下 / 横向扩散，横向只选择离落差最近的方向（原版寻洞） */
  _spread(x, y, z, meta) {
    const world = this.world;
    const below = world.getBlock(x, y - 1, z);
    if (isWaterReplaceable(below)) {
      this.schedule(x, y - 1, z, WATER_TICK_MS);
      return;
    }
    // 落水柱中间不横向扩散；到达底部（下方不是水）才铺开
    if (meta === WATER_FALLING && below === BLOCK.WATER) return;

    const out = (meta === 0 || meta === WATER_FALLING) ? 1 : meta + 1;
    if (out > WATER_MAX_LEVEL) return;

    const options = [];
    for (const [dx, dz] of SIDES) {
      const nx = x + dx, nz = z + dz;
      if (!world.contains(nx, nz)) continue;
      if (!isWaterReplaceable(world.getBlock(nx, y, nz))) continue;
      options.push({ nx, nz, weight: this._flowWeight(nx, y, nz) });
    }
    if (!options.length) return;
    let min = Infinity;
    for (const o of options) if (o.weight < min) min = o.weight;
    for (const o of options) {
      if (o.weight === min) this.schedule(o.nx, y, o.nz, WATER_TICK_MS);
    }
  }

  /** 从目标格出发，4 格内能否找到向下的落差；返回最短距离，找不到为 1000 */
  _flowWeight(x, y, z) {
    const world = this.world;
    const seen = new Set([this._key(x, y, z)]);
    const queue = [[x, y, z, 0]];
    for (let head = 0; head < queue.length; head++) {
      const [cx, cy, cz, dist] = queue[head];
      if (isWaterReplaceable(world.getBlock(cx, cy - 1, cz))) return dist;
      if (dist >= 4) continue;
      for (const [dx, dz] of SIDES) {
        const nx = cx + dx, nz = cz + dz;
        if (!world.contains(nx, nz)) continue;
        const nid = world.getBlock(nx, cy, nz);
        if (!isWaterReplaceable(nid) && nid !== BLOCK.WATER) continue;
        const k = this._key(nx, cy, nz);
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push([nx, cy, nz, dist + 1]);
      }
    }
    return 1000;
  }
}
