// ============================================================
// water.js — 原版风格双流体系统（水 & 岩浆）：
//   - 水：0-7 级流水 / 8 级落水、7 格扩散、4 格寻洞、无限水源、冲刷掉落
//   - 岩浆：0-3 级流浆 / 8 级落浆、3 格扩散、2 格寻洞、粘稠慢速(1500ms)、
//          非无限源、烧毁途经植物、与水相遇生成黑曜石 / 圆石 / 石头
// ============================================================
import { BLOCK, isSaplingBlock } from './block-ids.js';

export const WATER_MAX_LEVEL = 7;   // 水横向最多扩散 7 格（源头 0，流水 1-7）
export const LAVA_MAX_LEVEL = 3;    // 主世界岩浆横向最多扩散 3 格（源头 0，流浆 1-3）
export const WATER_FALLING = 8;     // 向下流动的落水 / 落岩浆
export const WATER_TICK_MS = 250;   // 原版水 5 game tick / 格
export const LAVA_TICK_MS = 1500;   // 原版主世界岩浆 30 game tick / 格（粘稠慢速）

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

export const isWaterId = (id) => id === BLOCK.WATER;
export const isLavaId = (id) => id === BLOCK.LAVA;
export const isFluidId = (id) => id === BLOCK.WATER || id === BLOCK.LAVA;

/** 流体能冲走/烧毁替换的方块：空气、顶层雪、作物、花草、树苗、火把等非实体植物/装饰 */
export function isWaterReplaceable(id) {
  return id === BLOCK.AIR
    || id === BLOCK.SNOW_LAYER
    || id === BLOCK.CROP1
    || id === BLOCK.CROP2
    || id === BLOCK.CROP3
    || isSaplingBlock(id)
    || id === BLOCK.TALL_GRASS
    || id === BLOCK.FLOWER_YELLOW
    || id === BLOCK.FLOWER_RED
    || id === BLOCK.FERN
    || id === BLOCK.DEAD_BUSH
    || id === BLOCK.REED
    || id === BLOCK.TORCH;
}

/** 是否为可承托流体的实体方块（排除空气、流体、告示牌及可冲刷植物） */
export function isFluidSupportSolid(id) {
  return id > 0
    && id !== BLOCK.WATER
    && id !== BLOCK.LAVA
    && id !== BLOCK.SIGN
    && !isWaterReplaceable(id);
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

/** 岩浆表面高度（方块内 0..1）；源头 8/9，1~3 级依次为 6/9、4/9、2/9 */
export function lavaTopHeight(meta, aboveLava) {
  const level = waterLevelOf(meta);
  if (aboveLava || level === WATER_FALLING) return 1;
  return Math.max(2 / 9, (8 - Math.min(level, LAVA_MAX_LEVEL) * 2) / 9);
}

/** 某格水面的绝对高度；不是水返回 null */
export function waterHeightAt(world, x, y, z) {
  if (world.getBlock(x, y, z) !== BLOCK.WATER) return null;
  return waterTopHeight(world.getMeta(x, y, z), world.getBlock(x, y + 1, z) === BLOCK.WATER);
}

/** 某格岩浆表面的高度；不是岩浆返回 null */
export function lavaHeightAt(world, x, y, z) {
  if (world.getBlock(x, y, z) !== BLOCK.LAVA) return null;
  return lavaTopHeight(world.getMeta(x, y, z), world.getBlock(x, y + 1, z) === BLOCK.LAVA);
}

function fluidCornerHeights(world, x, y, z, heightFn) {
  const own = heightFn(world, x, y, z);
  const base = own === null ? 8 / 9 : own;
  const out = [base, base, base, base];
  for (let cz = 0; cz < 2; cz++) {
    for (let cx = 0; cx < 2; cx++) {
      let sum = 0;
      let full = false;
      for (let dz = -1; dz <= 0; dz++) {
        for (let dx = -1; dx <= 0; dx++) {
          const h = heightFn(world, x + cx + dx, y, z + cz + dz);
          if (h === 1) full = true;
          sum += h === null ? base : h;
        }
      }
      out[cz * 2 + cx] = full ? 1 : sum / 4;
    }
  }
  return out;
}

/**
 * 水块四个角的水面高度（用于平滑斜坡渲染）。
 */
export function waterCornerHeights(world, x, y, z) {
  return fluidCornerHeights(world, x, y, z, waterHeightAt);
}

/**
 * 岩浆块四个角的表面高度（用于平滑斜坡渲染）。
 */
export function lavaCornerHeights(world, x, y, z) {
  return fluidCornerHeights(world, x, y, z, lavaHeightAt);
}

function fluidCurrent(world, x, y, z, fluidId, maxLevel, strength) {
  if (world.getBlock(x, y, z) !== fluidId) return null;
  const myMeta = world.getMeta(x, y, z) & 15;
  const my = myMeta === WATER_FALLING ? maxLevel + 1 : myMeta;
  const canSpread = myMeta !== WATER_FALLING && (myMeta === 0 || myMeta < maxLevel);
  let vx = 0, vz = 0;
  for (const [dx, dz] of SIDES) {
    if (!world.contains(x + dx, z + dz)) continue;
    const nid = world.getBlock(x + dx, y, z + dz);
    if (nid === fluidId) {
      const nm = world.getMeta(x + dx, y, z + dz) & 15;
      const n = nm === WATER_FALLING ? maxLevel + 1 : nm;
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
  return { x: vx / len, z: vz / len, strength };
}

/** 水流方向（水平单位向量），用于推动玩家 / 掉落物 */
export function waterCurrent(world, x, y, z) {
  return fluidCurrent(world, x, y, z, BLOCK.WATER, WATER_MAX_LEVEL, 1.4);
}

/** 岩浆流向（粘稠缓慢推力） */
export function lavaCurrent(world, x, y, z) {
  return fluidCurrent(world, x, y, z, BLOCK.LAVA, LAVA_MAX_LEVEL, 0.55);
}

/** 双流体模拟器：事件驱动，保存流体等级在方块 meta 中 */
export class WaterSim {
  constructor(world, { onWash, nowFn } = {}) {
    this.world = world;
    this.onWash = onWash || null;
    this._nowFn = nowFn || null;
    this._heap = [];
    this._scheduled = new Map();
    this._seq = 0;
  }

  get queueLength() { return this._heap.length; }

  _now() {
    if (this._nowFn) return this._nowFn();
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  _key(x, y, z) { return this.world.blockKey(x, y, z); }

  _tickMs(fluid) {
    return fluid === BLOCK.LAVA ? LAVA_TICK_MS : WATER_TICK_MS;
  }

  _maxLevel(fluid) {
    return fluid === BLOCK.LAVA ? LAVA_MAX_LEVEL : WATER_MAX_LEVEL;
  }

  _holeDist(fluid) {
    return fluid === BLOCK.LAVA ? 2 : 4;
  }

  schedule(x, y, z, delay = null, fluid = null) {
    if (!this.world.contains(x, z)) return;
    const point = this.world.blockPoint(x, z);
    x = point.x;
    z = point.z;
    if (fluid === null) {
      fluid = this.world.getBlock(x, y, z) === BLOCK.LAVA ? BLOCK.LAVA : BLOCK.WATER;
    }
    const ms = delay === null ? this._tickMs(fluid) : delay;
    const t = this._now() + ms;
    const sk = `${fluid}:${this._key(x, y, z)}`;
    const prev = this._scheduled.get(sk);
    if (prev !== undefined && prev <= t) return;
    this._scheduled.set(sk, t);
    this._push({ t, seq: this._seq++, x, y, z, fluid });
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

  /** 处理到期的流体更新；force=true 时用于调试/测试一次性推进所有流体 */
  process(now = this._now(), force = false) {
    let steps = 0;
    const maxSteps = force ? 500000 : 4096;
    while (this._heap.length && steps < maxSteps) {
      const e = this._heap[0];
      if (!force && e.t > now) break;
      this._pop();
      const sk = `${e.fluid}:${this._key(e.x, e.y, e.z)}`;
      if (this._scheduled.get(sk) !== e.t) continue;
      this._scheduled.delete(sk);
      this._update(e.x, e.y, e.z, e.fluid);
      steps++;
    }
  }

  pump() { this.process(Infinity, true); }

  /**
   * 检查某格岩浆是否上方或四侧接触到水：
   *  - 岩浆源（meta === 0）遇水凝结为黑曜石（BLOCK.OBSIDIAN）
   *  - 流动岩浆（meta !== 0）遇水凝结为圆石（BLOCK.COBBLE）
   */
  _trySolidifyLava(lx, ly, lz) {
    const world = this.world;
    if (world.getBlock(lx, ly, lz) !== BLOCK.LAVA) return false;
    let touchesWater = world.getBlock(lx, ly + 1, lz) === BLOCK.WATER;
    if (!touchesWater) {
      for (const [dx, dz] of SIDES) {
        if (world.contains(lx + dx, lz + dz) && world.getBlock(lx + dx, ly, lz + dz) === BLOCK.WATER) {
          touchesWater = true;
          break;
        }
      }
    }
    if (!touchesWater) return false;
    const isSource = (world.getMeta(lx, ly, lz) & 15) === 0;
    this._set(lx, ly, lz, isSource ? BLOCK.OBSIDIAN : BLOCK.COBBLE);
    return true;
  }

  /** 方块变化回调：安排自身/周围水与岩浆重新计算，并处理水火接触反应 */
  onBlockChange(x, y, z, id, old) {
    const newWater = id === BLOCK.WATER;
    const oldWater = old === BLOCK.WATER;
    const newLava = id === BLOCK.LAVA;
    const oldLava = old === BLOCK.LAVA;

    // 水冲走植物 / 火把：掉对应物品；岩浆则会直接烧毁植物（不掉落）
    if (newWater && old !== BLOCK.AIR && isWaterReplaceable(old) && this.onWash) {
      this.onWash(x, y, z, old);
    }

    // 水出现时立即检查下方与四周岩浆是否被浇灭凝结
    if (newWater) {
      this._trySolidifyLava(x, y - 1, z);
      for (const [dx, dz] of SIDES) {
        if (this.world.contains(x + dx, z + dz)) {
          this._trySolidifyLava(x + dx, y, z + dz);
        }
      }
      // 若正上方是岩浆，安排岩浆下落把此格水变成石头
      if (this.world.getBlock(x, y + 1, z) === BLOCK.LAVA) {
        this.schedule(x, y, z, LAVA_TICK_MS, BLOCK.LAVA);
      }
    }

    // 岩浆出现时若上方或四周已有水，立即凝结为黑曜石/圆石
    if (newLava && this._trySolidifyLava(x, y, z)) {
      return;
    }

    if (newWater && !oldWater) {
      this.schedule(x, y, z, 50, BLOCK.WATER);
    } else if (newLava && !oldLava) {
      this.schedule(x, y, z, 150, BLOCK.LAVA);
    } else if (isWaterReplaceable(id)) {
      for (const [dx, dy, dz] of NEIGHBORS) {
        const nx = x + dx, ny = y + dy, nz = z + dz;
        const nid = this.world.getBlock(nx, ny, nz);
        const hasSourceSupply = dy === 1 || (dy === 0 && (this.world.getMeta(nx, ny, nz) & 15) === 0);
        if (nid === BLOCK.WATER && (!oldWater || hasSourceSupply)) {
          this.schedule(x, y, z, WATER_TICK_MS, BLOCK.WATER);
        } else if (nid === BLOCK.LAVA && (!oldLava || hasSourceSupply)) {
          this.schedule(x, y, z, LAVA_TICK_MS, BLOCK.LAVA);
        }
      }
    }

    let nearFluid = false;
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nid = this.world.getBlock(x + dx, y + dy, z + dz);
      if (nid === BLOCK.WATER || nid === BLOCK.LAVA) {
        nearFluid = true;
        break;
      }
    }
    if (!newWater && !oldWater && !newLava && !oldLava && !nearFluid) return;

    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      const nid = this.world.getBlock(nx, ny, nz);
      if (nid === BLOCK.WATER) {
        this.schedule(nx, ny, nz, WATER_TICK_MS, BLOCK.WATER);
      } else if (nid === BLOCK.LAVA) {
        this.schedule(nx, ny, nz, LAVA_TICK_MS, BLOCK.LAVA);
      }
    }
  }

  _set(x, y, z, id, meta = 0) {
    if (id === BLOCK.WATER || id === BLOCK.LAVA) {
      this.world.setBlock(x, y, z, id, false, meta & 15);
    } else {
      this.world.setBlock(x, y, z, id);
    }
  }

  _update(x, y, z, fluid) {
    const world = this.world;
    const id = world.getBlock(x, y, z);

    // 原版特性：岩浆从正上方流入下方的水 → 水凝结为石头（BLOCK.STONE）
    if (fluid === BLOCK.LAVA && id === BLOCK.WATER && world.getBlock(x, y + 1, z) === BLOCK.LAVA) {
      this._set(x, y, z, BLOCK.STONE);
      return;
    }

    // 原版特性：水横向/向下接触到已有岩浆 → 岩浆源变黑曜石，流动岩浆变圆石
    if (fluid === BLOCK.WATER && id === BLOCK.LAVA) {
      this._trySolidifyLava(x, y, z);
      return;
    }

    if (id !== fluid) {
      if (!isWaterReplaceable(id)) return;
      const target = this._targetLevel(x, y, z, fluid, null);
      if (target === null) return;
      // 岩浆流入新格子前若该格正上方或四周接触水，直接凝结为圆石
      if (fluid === BLOCK.LAVA) {
        let hitsWater = world.getBlock(x, y + 1, z) === BLOCK.WATER;
        if (!hitsWater) {
          for (const [dx, dz] of SIDES) {
            if (world.contains(x + dx, z + dz) && world.getBlock(x + dx, y, z + dz) === BLOCK.WATER) {
              hitsWater = true;
              break;
            }
          }
        }
        if (hitsWater) {
          this._set(x, y, z, BLOCK.COBBLE);
          return;
        }
      }
      this._set(x, y, z, fluid, target);
      this._spread(x, y, z, fluid, target);
      return;
    }

    if (fluid === BLOCK.LAVA && this._trySolidifyLava(x, y, z)) {
      return;
    }

    const cur = world.getMeta(x, y, z) & 15;
    if (cur === 0) {
      // 流体源头保留，继续向外扩散
      this._spread(x, y, z, fluid, 0);
      return;
    }

    const aboveSame = world.getBlock(x, y + 1, z) === fluid;
    const target = this._targetLevel(x, y, z, fluid, cur);
    if (target === null || (target > cur && !(aboveSame && target === WATER_FALLING))) {
      // 没有更强的邻接源头 / 上方来流：流体退去
      this._set(x, y, z, BLOCK.AIR);
      return;
    }
    if (target !== cur) this._set(x, y, z, fluid, target);
    this._spread(x, y, z, fluid, target);
  }

  /**
   * 计算某格流体应有的等级：
   *  - 水支持无限水源（邻接 >=2 水源且下方有支撑）；原版岩浆不形成无限源
   *  - 1..maxLevel = 水平流动；8 = 垂直下落
   */
  _targetLevel(x, y, z, fluid, cur) {
    const world = this.world;
    const maxLevel = this._maxLevel(fluid);
    const aboveSame = world.getBlock(x, y + 1, z) === fluid;
    const aboveMeta = aboveSame ? (world.getMeta(x, y + 1, z) & 15) : 0;

    if (fluid === BLOCK.WATER) {
      let sources = 0;
      for (const [dx, dz] of SIDES) {
        if (world.getBlock(x + dx, y, z + dz) !== BLOCK.WATER) continue;
        if ((world.getMeta(x + dx, y, z + dz) & 15) === 0) sources++;
      }
      const below = world.getBlock(x, y - 1, z);
      const support = isFluidSupportSolid(below)
        || (below === BLOCK.WATER && (world.getMeta(x, y - 1, z) & 15) === 0);

      if (cur !== null && support && (sources >= 2 || (sources >= 1 && aboveSame && aboveMeta === 0))) {
        return 0; // 无限水源（仅水支持，岩浆不再生源头）
      }
    }

    if (aboveSame) return WATER_FALLING;

    let best = null;
    for (const [dx, dz] of SIDES) {
      const nx = x + dx, nz = z + dz;
      if (world.getBlock(nx, y, nz) !== fluid) continue;
      const nm = world.getMeta(nx, y, nz) & 15;
      // 非源头的流动流体：若下方是空气/异种流体或正在下落的流柱，则继续竖直下落而不在半空横向分流；
      // 若邻格本身是源头（nm === 0）或下方是满格同种源头池（多层岩浆池/深水池），则正常向缺口横向流淌。
      if (nm !== 0) {
        const belowN = world.getBlock(nx, y - 1, nz);
        if (isWaterReplaceable(belowN)) continue;
        if (fluid === BLOCK.LAVA && belowN === BLOCK.WATER) continue;
        if (fluid === BLOCK.WATER && belowN === BLOCK.LAVA) continue;
        if (belowN === fluid && (world.getMeta(nx, y - 1, nz) & 15) !== 0) continue;
      }
      const lv = nm === 0 ? 1 : (nm === WATER_FALLING ? 1 : nm + 1);
      if (lv > maxLevel) continue;
      if (cur !== null && lv > cur) continue;
      if (best === null || lv < best) best = lv;
    }
    return best;
  }

  /** 向下 / 横向扩散，横向只选择离落差最近的方向（原版寻洞） */
  _spread(x, y, z, fluid, meta) {
    const world = this.world;
    const tickMs = this._tickMs(fluid);
    const maxLevel = this._maxLevel(fluid);
    const below = world.getBlock(x, y - 1, z);

    if (y > 0) {
      if (isWaterReplaceable(below)) {
        this.schedule(x, y - 1, z, tickMs, fluid);
        return;
      }
      // 岩浆落入水 → 下方水变为石头
      if (fluid === BLOCK.LAVA && below === BLOCK.WATER) {
        this.schedule(x, y - 1, z, tickMs, BLOCK.LAVA);
        return;
      }
      // 水落入岩浆 → 下方岩浆变为黑曜石/圆石
      if (fluid === BLOCK.WATER && below === BLOCK.LAVA) {
        this.schedule(x, y - 1, z, tickMs, BLOCK.WATER);
        return;
      }
    }

    // 竖直落流柱中间不横向铺开；落到底部实体或满格流体池表面后向四周扩散
    if (meta !== 0 && below === fluid && (world.getMeta(x, y - 1, z) & 15) !== 0) return;

    const out = (meta === 0 || meta === WATER_FALLING) ? 1 : meta + 1;
    if (out > maxLevel) return;

    const otherFluid = fluid === BLOCK.LAVA ? BLOCK.WATER : BLOCK.LAVA;
    const options = [];
    for (const [dx, dz] of SIDES) {
      const nx = x + dx, nz = z + dz;
      if (!world.contains(nx, nz)) continue;
      const nid = world.getBlock(nx, y, nz);
      if (nid === otherFluid) {
        // 横向遇到异种流体：触发接触凝结反应
        this.schedule(nx, y, nz, tickMs, fluid);
        continue;
      }
      const existingFlow = nid === fluid && (world.getMeta(nx, y, nz) & 15) !== 0;
      if (!isWaterReplaceable(nid) && !existingFlow) continue;
      options.push({ nx, nz, nid, weight: this._flowWeight(nx, y, nz, fluid, x, z) });
    }
    if (!options.length) return;
    let min = Infinity;
    for (const o of options) if (o.weight < min) min = o.weight;
    for (const o of options) {
      if (o.weight !== min) continue;
      if (isWaterReplaceable(o.nid) || (o.nid === fluid && (world.getMeta(o.nx, y, o.nz) & 15) > out)) {
        this.schedule(o.nx, y, o.nz, tickMs, fluid);
      }
    }
  }

  /** 从目标格出发，寻洞半径内能否找到向下的落差；返回最短距离，找不到为 1000 */
  _flowWeight(x, y, z, fluid, fromX = x, fromZ = z) {
    const world = this.world;
    const maxDist = this._holeDist(fluid);
    const seen = new Set([this._key(fromX, y, fromZ), this._key(x, y, z)]);
    const queue = [[x, y, z, 0]];
    for (let head = 0; head < queue.length; head++) {
      const [cx, cy, cz, dist] = queue[head];
      const below = world.getBlock(cx, cy - 1, cz);
      if (isWaterReplaceable(below) || (below === fluid && (world.getMeta(cx, cy - 1, cz) & 15) !== 0)) return dist;
      if (dist >= maxDist) continue;
      for (const [dx, dz] of SIDES) {
        const nx = cx + dx, nz = cz + dz;
        if (!world.contains(nx, nz)) continue;
        const nid = world.getBlock(nx, cy, nz);
        const canPass = isWaterReplaceable(nid) || (nid === fluid && (world.getMeta(nx, cy, nz) & 15) !== 0);
        if (!canPass) continue;
        const k = this._key(nx, cy, nz);
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push([nx, cy, nz, dist + 1]);
      }
    }
    return 1000;
  }
}
