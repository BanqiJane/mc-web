// ============================================================
// inventory.js — 物品栏数据：36 格（0-8 快捷栏 + 9-35 背包）
// ============================================================
import { itemStack, maxStackSize } from './blocks.js';

export class Inventory {
  constructor(size = 36) {
    this.slots = new Array(size).fill(null); // { id, count, dur? } | null
    // 盔甲槽：头盔 / 胸甲 / 护腿 / 靴子
    this.armor = new Array(4).fill(null);
    this.onChange = null;
  }

  emitChange() { if (this.onChange) this.onChange(); }

  /** 添加物品：先叠加到同类堆，再开新格（快捷栏优先）。返回未放下的数量 */
  add(id, count = 1, dur) {
    const limit = maxStackSize(id);
    for (let i = 0; i < this.slots.length && count > 0; i++) {
      const s = this.slots[i];
      if (s && s.id === id && s.count < limit) {
        const n = Math.min(limit - s.count, count);
        s.count += n; count -= n;
      }
    }
    for (let i = 0; i < this.slots.length && count > 0; i++) {
      if (!this.slots[i]) {
        const n = Math.min(limit, count);
        this.slots[i] = itemStack(id, n, dur); count -= n;
      }
    }
    this.emitChange();
    return count;
  }

  /** 放入已有物品堆（保留工具耐久等附加数据） */
  addStack(s, count = s.count) {
    return this.add(s.id, count, s.dur);
  }

  countOf(id) {
    let n = 0;
    for (const s of this.slots) if (s && s.id === id) n += s.count;
    return n;
  }

  /** 旧存档兼容：把超过堆叠上限的工具堆拆到空格里 */
  normalize() {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s) continue;
      const limit = maxStackSize(s.id);
      if (s.count <= limit) continue;
      let extra = s.count - limit;
      s.count = limit;
      for (let j = 0; j < this.slots.length && extra > 0; j++) {
        if (this.slots[j]) continue;
        const n = Math.min(limit, extra);
        this.slots[j] = itemStack(s.id, n, s.dur);
        extra -= n;
      }
    }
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
