import { CHUNK } from './terrain-common.js';

const RESTORE_BATCH = 192;

/** 从已解析的存档装入世界状态。分帧使用时，完成前不能生成该世界的区块。 */
export function* restoreSurfaceSteps(world, surface, batchSize = RESTORE_BATCH) {
  if (!surface) return;
  let count = 0;
  const batchFull = () => {
    if (++count < batchSize) return false;
    count = 0;
    return true;
  };

  if (Object.hasOwn(surface, 'edits')) {
    world.edits = new Map();
    for (const ck in surface.edits) {
      const edits = new Map();
      world.edits.set(ck, edits);
      if (batchFull()) yield;
      for (const key in surface.edits[ck]) {
        edits.set(key, surface.edits[ck][key]);
        if (batchFull()) yield;
      }
    }
  }

  if (Object.hasOwn(surface, 'meta')) {
    world.meta = new Map();
    for (const ck in surface.meta) {
      const p = ck.split('|');
      const bx = (+p[0]) * CHUNK, bz = (+p[1]) * CHUNK;
      if (batchFull()) yield;
      for (const key in surface.meta[ck]) {
        const q = key.split(',');
        world.meta.set((bx + (+q[0])) + ',' + (+q[1]) + ',' + (bz + (+q[2])), surface.meta[ck][key]);
        if (batchFull()) yield;
      }
    }
  }

  if (Object.hasOwn(surface, 'containers')) {
    world.containers = new Map();
    for (const key in surface.containers) {
      const from = surface.containers[key];
      if (batchFull()) yield;
      if (!Array.isArray(from)) continue;
      const items = new Array(27).fill(null);
      for (let slot = 0; slot < 27 && slot < from.length; slot++) {
        const s = from[slot];
        if (s && Number.isFinite(s.id) && s.count > 0) {
          items[slot] = { id: s.id, count: s.count | 0, ...(Number.isFinite(s.dur) ? { dur: s.dur } : {}) };
        }
        if (batchFull()) yield;
      }
      if (items.some(Boolean)) world.containers.set(key, items);
    }
  }

  if (Object.hasOwn(surface, 'signs')) {
    world.signs = new Map();
    for (const key in surface.signs) {
      const text = surface.signs[key];
      if (typeof text === 'string' && text) world.signs.set(key, text.slice(0, 80));
      if (batchFull()) yield;
    }
  }

  if (Object.hasOwn(surface, 'persistentLeaves')) {
    world.persistentLeaves = new Set();
    if (!Array.isArray(surface.persistentLeaves)) return;
    for (const key of surface.persistentLeaves) {
      world.persistentLeaves.add(key);
      if (batchFull()) yield;
    }
  }
}

export function restoreSurface(world, surface) {
  restoreSurfaceSteps(world, surface, Infinity).next();
}
