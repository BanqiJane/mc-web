// ============================================================
// container.js — 箱子 / 木桶：27 格容器界面（与背包互相搬运）
// ============================================================
import { ITEMS, itemStack, maxStackSize } from './blocks.js';
import { thumbURL, nameOf } from './ui.js';

const EMPTY_PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function cloneStack(s, count = s.count) {
  return itemStack(s.id, count, s.dur);
}

export class ContainerUI {
  constructor(inventory, { onClose, onLeftover } = {}) {
    this.inv = inventory;
    this.onClose = onClose || null;
    this.onLeftover = onLeftover || (() => {});
    this.container = null;
    this.containers = [];
    this.ctRefs = [];
    this.ctSize = 27;
    this.title = '箱子';
    this.held = null;
    this.ctEls = [];
    this.invEls = [];
    this._build();
    document.addEventListener('mousemove', (e) => this._moveHeld(e));
  }

  _build() {
    const root = document.createElement('div');
    root.id = 'containerScreen';
    root.classList.add('hidden');
    root.innerHTML = `
      <div class="ctPanel">
        <div class="ctHead">
          <div class="ctTitle">箱子</div>
          <button class="ctClose" id="ctClose" type="button" title="关闭">×</button>
        </div>
        <div class="ctGrid" id="ctGrid"></div>
        <div class="ctSep"></div>
        <div class="ctSub">物品栏</div>
        <div class="ctGrid" id="ctInvGrid"></div>
        <div class="ctHint">左键 拿起/放下 · 右键 取半/放一 · Shift+左键 快速移动 · E/Esc 关闭</div>
      </div>
      <div id="ctHeld"></div>`;
    document.body.appendChild(root);
    this.root = root;
    this.titleEl = root.querySelector('.ctTitle');
    this.ctGridEl = root.querySelector('#ctGrid');
    this.invGridEl = root.querySelector('#ctInvGrid');
    this.heldEl = root.querySelector('#ctHeld');

    // 固定创建 54 格；普通箱子隐藏后 27 格，大箱子全部显示
    for (let i = 0; i < 54; i++) {
      const s = this._makeSlot('ct', i);
      this.ctGridEl.appendChild(s.el);
      this.ctEls.push(s);
    }
    for (let i = 0; i < 36; i++) {
      const s = this._makeSlot('inv', i);
      this.invGridEl.appendChild(s.el);
      this.invEls.push(s);
    }

    root.addEventListener('mousedown', (e) => {
      const cell = e.target.closest('[data-area]');
      if (!cell) return;
      e.preventDefault();
      const area = cell.dataset.area;
      const i = +cell.dataset.i;
      if (area === 'ct') this._click(null, i, area, e.button, e.shiftKey);
      else if (area === 'inv') this._click(this.inv.slots, i, area, e.button, e.shiftKey);
    });
    root.querySelector('#ctClose').addEventListener('click', () => {
      if (this.onClose) this.onClose();
      else this.close();
    });
  }

  _makeSlot(area, i) {
    const el = document.createElement('div');
    el.className = 'ctSlot';
    el.dataset.area = area;
    el.dataset.i = i;
    const img = new Image();
    img.draggable = false;
    img.alt = '';
    const cnt = document.createElement('span');
    cnt.className = 'cnt';
    const dur = document.createElement('div');
    dur.className = 'ctDur';
    const bar = document.createElement('i');
    dur.appendChild(bar);
    el.append(img, cnt, dur);
    return { el, img, cnt, dur, bar };
  }

  _paint(slot, s) {
    const max = s ? (ITEMS[s.id] && ITEMS[s.id].tool ? ITEMS[s.id].durability : 0) : 0;
    if (!s) {
      slot.img.src = EMPTY_PNG;
      slot.cnt.textContent = '';
      slot.dur.style.display = 'none';
      slot.el.title = '';
      return;
    }
    slot.img.src = thumbURL(s.id);
    slot.cnt.textContent = s.count > 1 ? s.count : '';
    slot.el.title = nameOf(s.id);
    if (max) {
      const v = Number.isFinite(s.dur) ? s.dur : max;
      const ratio = Math.max(0, Math.min(1, v / max));
      slot.dur.style.display = 'block';
      slot.bar.style.width = (ratio * 100).toFixed(1) + '%';
      slot.bar.classList.toggle('low', ratio <= 0.2);
    } else {
      slot.dur.style.display = 'none';
    }
  }

  /** containers: 27 格容器数组，或 [左容器, 右容器]（大箱子） */
  open(containers, title) {
    if (!Array.isArray(containers)) containers = [containers];
    if (containers.length && !Array.isArray(containers[0])) containers = [containers];
    this.containers = containers.filter(Boolean).slice(0, 2);
    this.container = this.containers[0] || null;
    this.ctSize = this.containers.length * 27;
    this.ctRefs = [];
    for (let i = 0; i < this.ctSize; i++) {
      this.ctRefs.push({ arr: this.containers[(i / 27) | 0], i: i % 27 });
    }
    this.title = title || '箱子';
    this.titleEl.textContent = this.title;
    this.root.classList.remove('hidden');
    this.refresh();
  }

  close() {
    this.root.classList.add('hidden');
    this._hideHeld();
    if (this.held) {
      const left = this.inv.addStack(this.held, this.held.count);
      if (left > 0) this.onLeftover(this.held.id, left);
      this.held = null;
    }
    this.container = null;
    this.containers = [];
    this.ctRefs = [];
    this.ctSize = 27;
    this.inv.emitChange();
  }

  refresh() {
    if (!this.container) return;
    for (let i = 0; i < 54; i++) {
      const el = this.ctEls[i];
      const visible = i < this.ctSize;
      el.el.style.display = visible ? '' : 'none';
      if (visible) {
        const ref = this.ctRefs[i];
        this._paint(el, ref ? ref.arr[ref.i] : null);
      }
    }
    for (let i = 0; i < 36; i++) this._paint(this.invEls[i], this.inv.slots[i]);
    this._renderHeld();
  }

  _renderHeld() {
    if (!this.held) { this._hideHeld(); return; }
    this.heldEl.style.display = 'block';
    this.heldEl.innerHTML = '';
    const icon = document.createElement('div');
    icon.className = 'ctHeldIcon';
    const img = new Image();
    img.src = thumbURL(this.held.id);
    img.draggable = false;
    icon.appendChild(img);
    if (this.held.count > 1) {
      const c = document.createElement('span');
      c.textContent = this.held.count;
      icon.appendChild(c);
    }
    this.heldEl.appendChild(icon);
  }

  _moveHeld(e) {
    if (!this.held) return;
    this.heldEl.style.left = (e.clientX + 12) + 'px';
    this.heldEl.style.top = (e.clientY + 12) + 'px';
  }

  _hideHeld() {
    this.heldEl.style.display = 'none';
    this.heldEl.innerHTML = '';
  }

  _click(arr, i, area, button, shift) {
    let target;
    if (area === 'ct') {
      const ref = this.ctRefs[i];
      if (!ref) return;
      target = { arr: ref.arr, i: ref.i };
    } else {
      target = { arr, i };
    }
    if (!target.arr) return;
    if (shift && button === 0 && target.arr[target.i] && !this.held) {
      this._quickMove(target.arr, target.i, area);
      this.inv.emitChange();
      this.refresh();
      return;
    }
    this._interact(target.arr, target.i, button);
    this.inv.emitChange();
    this.refresh();
  }

  _interact(arr, i, button) {
    const s = arr[i];
    if (button === 0) {
      if (!this.held) {
        if (s) { this.held = s; arr[i] = null; }
      } else if (!s) {
        arr[i] = this.held;
        this.held = null;
      } else if (s.id === this.held.id) {
        const limit = maxStackSize(s.id);
        const n = Math.min(limit - s.count, this.held.count);
        s.count += n;
        this.held.count -= n;
        if (this.held.count <= 0) this.held = null;
      } else {
        arr[i] = this.held;
        this.held = s;
      }
    } else if (button === 2) {
      if (this.held) {
        if (!s) {
          arr[i] = cloneStack(this.held, 1);
          this.held.count--;
        } else if (s.id === this.held.id && s.count < maxStackSize(s.id)) {
          s.count++;
          this.held.count--;
        }
        if (this.held && this.held.count <= 0) this.held = null;
      } else if (s) {
        const half = Math.ceil(s.count / 2);
        this.held = cloneStack(s, half);
        s.count -= half;
        if (s.count <= 0) arr[i] = null;
      }
    }
  }

  _quickMove(arr, i, area) {
    const s = arr[i];
    if (!s) return;
    const destArrs = area === 'ct' ? [this.inv.slots] : this.containers;
    // 先叠加同类
    for (const dest of destArrs) {
      for (let j = 0; j < dest.length && s.count > 0; j++) {
        const t = dest[j];
        if (t && t.id === s.id && t.count < maxStackSize(t.id)) {
          const n = Math.min(maxStackSize(t.id) - t.count, s.count);
          t.count += n;
          s.count -= n;
        }
      }
    }
    // 再找空格（大箱子按左→右顺序填充）
    for (const dest of destArrs) {
      for (let j = 0; j < dest.length && s.count > 0; j++) {
        if (!dest[j]) {
          dest[j] = cloneStack(s, s.count);
          s.count = 0;
        }
      }
    }
    if (s.count <= 0) arr[i] = null;
    else arr[i] = s;
  }
}
