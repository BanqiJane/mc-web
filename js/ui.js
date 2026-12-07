// ============================================================
// ui.js — 物品栏界面（E 键）：拖放物品、Shift 快速移动、合成
// ============================================================
import { BLOCKS, RECIPES, atlasCanvas, TILE, COLS, ITEMS, getItemIcon } from './blocks.js';

const EMPTY_PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const _thumbs = new Map();

/** 方块缩略图 dataURL（缓存） */
export function blockThumbURL(id) {
  if (_thumbs.has(id)) return _thumbs.get(id);
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const ti = BLOCKS[id].tiles.side;
  ctx.drawImage(atlasCanvas, (ti % COLS) * TILE, ((ti / COLS) | 0) * TILE, TILE, TILE, 0, 0, TILE, TILE);
  const url = c.toDataURL();
  _thumbs.set(id, url);
  return url;
}

/** 方块/物品统一缩略图 */
export function thumbURL(id) {
  return id >= 100 ? getItemIcon(id).toDataURL() : blockThumbURL(id);
}

/** 方块/物品名称 */
export function nameOf(id) {
  return BLOCKS[id] ? BLOCKS[id].name : (ITEMS[id] ? ITEMS[id].name : '未知');
}

function makeItemIcon(id, count) {
  const d = document.createElement('div');
  d.className = 'icon';
  const img = new Image();
  img.src = thumbURL(id);
  img.draggable = false;
  d.appendChild(img);
  if (count > 1) {
    const c = document.createElement('span');
    c.className = 'cnt';
    c.textContent = count;
    d.appendChild(c);
  }
  return d;
}

export class InventoryUI {
  constructor(inventory, { onCraft, onLeftover, getSelected, checkExtra }) {
    this.inv = inventory;
    this.onCraft = onCraft;
    this.onLeftover = onLeftover;
    this.getSelected = getSelected || (() => -1);
    this.checkExtra = checkExtra; // 额外合成条件（如需在熔炉附近）
    this.held = null;        // 手持的一组物品 { id, count }
    this.slotEls = [];       // 36 个槽位元素
    this.craftBtns = [];
    this._build();
    document.addEventListener('mousemove', (e) => this._moveHeld(e));
  }

  _build() {
    const root = document.createElement('div');
    root.id = 'invScreen';
    root.classList.add('hidden');
    root.innerHTML = `
      <div class="invPanel">
        <div class="invTitle">合成</div>
        <div class="craftList"></div>
        <div class="invTitle">物品栏</div>
        <div class="invGrid" id="invMainGrid"></div>
        <div class="invGrid invHotGrid" id="invHotGrid"></div>
        <div class="invHint">E / Esc 关闭 · 左键整组 · 右键取半 / 放一个 · Shift+左键 快速移动</div>
      </div>`;
    document.body.appendChild(root);
    this.root = root;

    // 手持物品浮动层
    this.heldEl = document.createElement('div');
    this.heldEl.id = 'heldItem';
    document.body.appendChild(this.heldEl);

    // 36 个槽位（0-8 快捷栏，9-35 背包）
    const hot = root.querySelector('#invHotGrid');
    const main = root.querySelector('#invMainGrid');
    for (let i = 0; i < 36; i++) {
      const el = document.createElement('div');
      el.className = 'slot';
      el.dataset.i = i;
      const img = new Image();
      img.draggable = false;
      const cnt = document.createElement('span');
      cnt.className = 'cnt';
      el.append(img, cnt);
      (i < 9 ? hot : main).appendChild(el);
      this.slotEls.push({ el, img, cnt });
    }

    // 合成列表
    const list = root.querySelector('.craftList');
    for (const r of RECIPES) {
      const row = document.createElement('div');
      row.className = 'craftRow';
      r.ins.forEach(([id, n], k) => {
        if (k > 0) row.appendChild(this._op('+'));
        row.appendChild(makeItemIcon(id, n));
      });
      row.appendChild(this._op('→'));
      row.appendChild(makeItemIcon(r.out[0], r.out[1]));
      if (r.furnace) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = '熔炉';
        row.appendChild(tag);
      }
      const btn = document.createElement('button');
      btn.className = 'craftBtn';
      btn.textContent = '合成';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.onCraft && this.canCraft(r)) this.onCraft(r);
        this.refresh();
      });
      row.appendChild(btn);
      list.appendChild(row);
      this.craftBtns.push({ btn, r });
    }

    root.addEventListener('mousedown', (e) => {
      const el = e.target.closest('.slot');
      if (!el) return;
      e.preventDefault();
      this.clickSlot(+el.dataset.i, e.button, e.shiftKey);
    });
  }

  _op(t) {
    const s = document.createElement('span');
    s.className = 'op';
    s.textContent = t;
    return s;
  }

  canCraft(r) {
    if (!r.ins.every(([id, n]) => this.inv.countOf(id) >= n)) return false;
    if (r.furnace && this.checkExtra && !this.checkExtra(r)) return false;
    return true;
  }

  /** 槽位点击逻辑 */
  clickSlot(i, button, shift) {
    const s = this.inv.slots[i];

    // Shift+左键：在快捷栏和背包之间快速移动
    if (shift && button === 0 && s && !this.held) {
      // 目标区域：快捷栏槽位 → 背包（9-35）；背包槽位 → 快捷栏（0-8）
      const [from, to] = i < 9 ? [9, 36] : [0, 9];
      for (let j = from; j < to && s.count > 0; j++) {
        const t = this.inv.slots[j];
        if (t && t.id === s.id && t.count < 64) {
          const n = Math.min(64 - t.count, s.count);
          t.count += n; s.count -= n;
        }
      }
      for (let j = from; j < to && s.count > 0; j++) {
        if (!this.inv.slots[j]) {
          this.inv.slots[j] = { id: s.id, count: s.count };
          s.count = 0;
          break;
        }
      }
      if (s.count <= 0) this.inv.slots[i] = null;
      this.inv.emitChange();
      this.refresh();
      return;
    }

    if (button === 0) { // 左键：整组拿起 / 放下 / 合并 / 交换
      if (!this.held) {
        if (s) { this.held = s; this.inv.slots[i] = null; }
      } else if (!s) {
        this.inv.slots[i] = this.held;
        this.held = null;
      } else if (s.id === this.held.id) {
        const n = Math.min(64 - s.count, this.held.count);
        s.count += n;
        this.held.count -= n;
        if (this.held.count <= 0) this.held = null;
      } else {
        this.inv.slots[i] = this.held;
        this.held = s;
      }
    } else if (button === 2) { // 右键：取一半 / 放一个
      if (this.held) {
        if (!s) {
          this.inv.slots[i] = { id: this.held.id, count: 1 };
          this.held.count--;
        } else if (s.id === this.held.id && s.count < 64) {
          s.count++;
          this.held.count--;
        }
        if (this.held && this.held.count <= 0) this.held = null;
      } else if (s) {
        const half = Math.ceil(s.count / 2);
        this.held = { id: s.id, count: half };
        s.count -= half;
        if (s.count <= 0) this.inv.slots[i] = null;
      }
    }

    this.inv.emitChange();
    this.refresh();
  }

  open() {
    this.root.classList.remove('hidden');
    this.refresh();
  }

  close() {
    this.root.classList.add('hidden');
    if (this.held) {
      const left = this.inv.add(this.held.id, this.held.count);
      if (left > 0 && this.onLeftover) this.onLeftover(this.held.id, left);
      this.held = null;
    }
    this.refresh();
  }

  refresh() {
    for (let i = 0; i < 36; i++) {
      const s = this.inv.slots[i];
      const { el, img, cnt } = this.slotEls[i];
      img.src = s ? thumbURL(s.id) : EMPTY_PNG;
      cnt.textContent = s && s.count > 1 ? s.count : '';
      el.classList.toggle('empty', !s);
      el.classList.toggle('sel', i === this.getSelected());
    }
    for (const { btn, r } of this.craftBtns) btn.disabled = !this.canCraft(r);
    if (this.held) {
      this.heldEl.style.display = 'block';
      this.heldEl.innerHTML = '';
      this.heldEl.appendChild(makeItemIcon(this.held.id, this.held.count));
    } else {
      this.heldEl.style.display = 'none';
    }
  }

  _moveHeld(e) {
    if (!this.held) return;
    this.heldEl.style.left = (e.clientX - 18) + 'px';
    this.heldEl.style.top = (e.clientY - 18) + 'px';
  }
}
