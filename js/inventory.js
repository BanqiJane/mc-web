// ============================================================
// inventory.js — 物品栏数据：36 格（0-8 快捷栏 + 9-35 背包），堆叠上限 64
// ============================================================
export class Inventory {
  constructor(size = 36) {
    this.slots = new Array(size).fill(null); // { id, count } | null
    this.onChange = null;
  }

  emitChange() { if (this.onChange) this.onChange(); }

  /** 添加物品：先叠加到同类堆，再开新格（快捷栏优先）。返回未放下的数量 */
  add(id, count = 1) {
    for (let i = 0; i < this.slots.length && count > 0; i++) {
      const s = this.slots[i];
      if (s && s.id === id && s.count < 64) {
        const n = Math.min(64 - s.count, count);
        s.count += n; count -= n;
      }
    }
    for (let i = 0; i < this.slots.length && count > 0; i++) {
      if (!this.slots[i]) {
        const n = Math.min(64, count);
        this.slots[i] = { id, count: n }; count -= n;
      }
    }
    this.emitChange();
    return count;
  }

  countOf(id) {
    let n = 0;
    for (const s of this.slots) if (s && s.id === id) n += s.count;
    return n;
  }

  /** 消耗物品（调用前确保数量足够） */
  consume(id, count) {
    for (let i = 0; i < this.slots.length && count > 0; i++) {
      const s = this.slots[i];
      if (s && s.id === id) {
        const n = Math.min(s.count, count);
        s.count -= n; count -= n;
        if (s.count <= 0) this.slots[i] = null;
      }
    }
    this.emitChange();
  }

  clear() { this.slots.fill(null); this.emitChange(); }
}
