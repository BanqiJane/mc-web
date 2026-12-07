// ============================================================
// ui.js — 原版风格物品栏：2×2 合成 / 工作台 3×3 / 配方书
// ============================================================
import { BLOCKS, ITEMS, atlasCanvas, TILE, COLS, getItemIcon } from './blocks.js';
import {
  RECIPES, RECIPE_CATEGORIES, findMatchingRecipe,
  recipeFitsGrid, recipeIngredients,
} from './crafting.js';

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

/** 创建一个槽位（图标 + 数量） */
function makeSlot(extra = '') {
  const el = document.createElement('div');
  el.className = 'slot ' + extra;
  const img = new Image();
  img.draggable = false;
  img.alt = '';
  const cnt = document.createElement('span');
  cnt.className = 'cnt';
  el.append(img, cnt);
  return { el, img, cnt };
}

// ---------- 装饰用像素图标 ----------
const _armorIcons = new Map();
function armorIconURL(kind) {
  if (_armorIcons.has(kind)) return _armorIcons.get(kind);
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  const F = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const col = 'rgba(45,45,45,0.34)';
  const hi = 'rgba(255,255,255,0.16)';
  if (kind === 'helmet') {
    F(3, 3, 10, 2, col); F(2, 5, 12, 5, col); F(3, 10, 3, 3, col); F(10, 10, 3, 3, col);
    F(3, 3, 10, 1, hi); F(3, 6, 2, 2, hi);
  } else if (kind === 'chest') {
    F(3, 2, 10, 3, col); F(2, 4, 3, 8, col); F(11, 4, 3, 8, col); F(4, 5, 8, 8, col);
    F(4, 2, 8, 1, hi); F(4, 5, 2, 6, hi);
  } else if (kind === 'legs') {
    F(3, 2, 10, 3, col); F(3, 5, 4, 9, col); F(9, 5, 4, 9, col);
    F(3, 2, 10, 1, hi); F(4, 6, 1, 6, hi);
  } else {
    F(3, 6, 4, 8, col); F(9, 6, 4, 8, col); F(2, 12, 6, 2, col); F(8, 12, 6, 2, col);
    F(3, 6, 3, 1, hi);
  }
  const url = c.toDataURL();
  _armorIcons.set(kind, url);
  return url;
}

/** 装饰用玩家预览 */
function drawPlayerPreview(canvas) {
  const g = canvas.getContext('2d');
  const S = 4;
  const F = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x * S, y * S, w * S, h * S); };
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingEnabled = false;
  // 阴影
  g.fillStyle = 'rgba(0,0,0,0.16)';
  g.beginPath();
  g.ellipse(32, 89, 19, 3, 0, 0, Math.PI * 2);
  g.fill();
  // 头
  F(5, 1, 6, 6, '#c69c6d');
  F(5, 1, 6, 2, '#3b2a1a');
  F(5, 3, 1, 1, '#3b2a1a');
  F(10, 3, 1, 1, '#3b2a1a');
  F(6, 3, 1, 1, '#fff');
  F(9, 3, 1, 1, '#fff');
  F(6, 4, 1, 1, '#3a5a8a');
  F(9, 4, 1, 1, '#3a5a8a');
  F(7, 5, 2, 1, '#8a5a42');
  // 身体
  F(5, 7, 6, 7, '#2e8b8b');
  F(5, 7, 1, 7, '#226b6b');
  F(7, 9, 2, 2, '#3fa3a3');
  // 手臂
  F(3, 7, 2, 6, '#c69c6d');
  F(11, 7, 2, 6, '#c69c6d');
  F(3, 7, 2, 2, '#2e8b8b');
  F(11, 7, 2, 2, '#2e8b8b');
  // 腿
  F(5, 14, 3, 6, '#3b4a8f');
  F(8, 14, 3, 6, '#333f7a');
  // 鞋
  F(4, 20, 4, 2, '#2a2a2a');
  F(8, 20, 4, 2, '#222');
}

/** 把配方分类显示成“X× 名称 + ...” */
function ingredientText(r) {
  return recipeIngredients(r)
    .map(([id, n]) => `${nameOf(id)}×${n}`)
    .join(' + ');
}

export class InventoryUI {
  constructor(inventory, { onLeftover, onClose, getSelected, isNearFurnace } = {}) {
    this.inv = inventory;
    this.onLeftover = onLeftover || (() => {});
    this.onClose = onClose || null;
    this.getSelected = getSelected || (() => -1);
    this.isNearFurnace = isNearFurnace || (() => false);

    this.held = null;              // 光标上的一组物品 { id, count }
    this.mode = 'inventory';       // inventory | table
    this.size = 2;                 // 2×2 / 3×3
    this.craft = new Array(9).fill(null); // 固定 3×3 存储，2×2 用 0,1,3,4
    this.slotEls = [];             // 36 个背包槽
    this.craftEls = [];            // 当前显示的合成槽
    this.resultRecipe = null;
    this.recipeBookOpen = true;
    this.recipeTab = '全部';
    this._suspend = false;
    this._tipEl = null;
    this._statusTimer = null;

    this._build();
    document.addEventListener('mousemove', (e) => this._moveHeld(e));
    this.root.addEventListener('mousemove', (e) => this._hover(e));
    this.root.addEventListener('mouseleave', () => this._hideTip());
  }

  _build() {
    const root = document.createElement('div');
    root.id = 'invScreen';
    root.classList.add('hidden');
    root.innerHTML = `
      <div class="invWrap">
        <div class="invPanel">
          <div class="invPanelHead">
            <div class="invPanelTitle">物品栏</div>
            <div class="invHeadBtns">
              <button class="invBookBtn" id="invBookBtn" type="button"><span class="bookGlyph"></span>配方书</button>
              <button class="invCloseBtn" id="invCloseBtn" type="button" title="关闭">×</button>
            </div>
          </div>
          <div class="invTop">
            <div class="invTopLeft">
              <div class="armorCol"></div>
              <div class="playerPreview"><canvas width="64" height="96"></canvas></div>
            </div>
            <div class="craftArea">
              <div class="craftLabel">合成 · 2×2</div>
              <div class="craftRow">
                <div class="craftGrid" id="craftGrid"></div>
                <div class="craftArrow"></div>
                <div class="craftResultWrap">
                  <div class="slot resultSlot" id="craftResult" data-area="result"></div>
                </div>
              </div>
            </div>
          </div>
          <div class="invMainGrid" id="invMainGrid"></div>
          <div class="invHotRow">
            <div class="invHotGrid" id="invHotGrid"></div>
          </div>
          <div class="invHint">左键 拿起/放下 · 右键 取半/放一 · Shift+左键 快速移动/批量合成 · E/Esc 关闭</div>
        </div>
        <div class="recipeBook hidden" id="recipeBook">
          <div class="rbHead">配方书</div>
          <div class="rbTabs" id="rbTabs"></div>
          <div class="rbGrid" id="rbGrid"></div>
          <div class="rbStatus" id="rbStatus"></div>
        </div>
      </div>
      <div id="heldItem"></div>
      <div id="itemTip"></div>`;
    document.body.appendChild(root);

    this.root = root;
    this.panel = root.querySelector('.invPanel');
    this.titleEl = root.querySelector('.invPanelTitle');
    this.craftLabelEl = root.querySelector('.craftLabel');
    this.craftGridEl = root.querySelector('#craftGrid');
    this.resultEl = root.querySelector('#craftResult');
    this.mainGridEl = root.querySelector('#invMainGrid');
    this.hotGridEl = root.querySelector('#invHotGrid');
    this.heldEl = root.querySelector('#heldItem');
    this.tipEl = root.querySelector('#itemTip');
    this.recipeBookEl = root.querySelector('#recipeBook');
    this.rbTabsEl = root.querySelector('#rbTabs');
    this.rbGridEl = root.querySelector('#rbGrid');
    this.rbStatusEl = root.querySelector('#rbStatus');
    this.bookBtn = root.querySelector('#invBookBtn');
    this.closeBtn = root.querySelector('#invCloseBtn');

    // 结果槽
    const { img: resImg, cnt: resCnt } = makeSlot();
    this.resultEl.append(resImg, resCnt);
    this.resultImg = resImg;
    this.resultCnt = resCnt;

    // 36 个物品栏槽（0-8 快捷栏，9-35 背包）
    for (let i = 0; i < 36; i++) {
      const { el, img, cnt } = makeSlot();
      el.dataset.area = 'inv';
      el.dataset.i = i;
      (i < 9 ? this.hotGridEl : this.mainGridEl).appendChild(el);
      this.slotEls.push({ el, img, cnt });
    }

    // 装饰用盔甲槽 + 玩家预览
    const armorCol = root.querySelector('.armorCol');
    for (const [kind, tip] of [
      ['helmet', '头盔槽'], ['chest', '胸甲槽'], ['legs', '护腿槽'], ['boots', '靴子槽'],
    ]) {
      const s = makeSlot('armorSlot');
      const im = new Image();
      im.src = armorIconURL(kind);
      im.draggable = false;
      s.el.appendChild(im);
      s.el._tip = { title: tip, lines: ['装备系统暂未开放'] };
      armorCol.appendChild(s.el);
    }
    const preview = root.querySelector('.playerPreview canvas');
    drawPlayerPreview(preview);

    this._buildCraftGrid(2);
    this._buildTabs();

    // 槽位点击（按住右键/左键均可用）
    root.addEventListener('mousedown', (e) => {
      const cell = e.target.closest('[data-area]');
      if (!cell) return;
      e.preventDefault();
      const area = cell.dataset.area;
      if (area === 'inv') this._clickInv(+cell.dataset.i, e.button, e.shiftKey);
      else if (area === 'craft') this._clickCraft(+cell.dataset.i, e.button, e.shiftKey);
      else if (area === 'result') this._clickResult(e.button, e.shiftKey);
    });

    this.bookBtn.addEventListener('click', () => this._setRecipeBook(!this.recipeBookOpen));
    this.closeBtn.addEventListener('click', () => {
      if (this.onClose) this.onClose();
      else this.close();
    });
  }

  // ---------- 配方书 ----------
  _buildTabs() {
    this.rbTabsEl.innerHTML = '';
    for (const cat of RECIPE_CATEGORIES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rbTab';
      b.textContent = cat;
      b.dataset.cat = cat;
      b.addEventListener('click', () => {
        this.recipeTab = cat;
        this._renderTabs();
        this._renderRecipeBook();
      });
      this.rbTabsEl.appendChild(b);
    }
    this._renderTabs();
  }

  _renderTabs() {
    for (const b of this.rbTabsEl.children) {
      b.classList.toggle('active', b.dataset.cat === this.recipeTab);
    }
  }

  _setRecipeBook(open) {
    this.recipeBookOpen = open;
    this.recipeBookEl.classList.toggle('hidden', !open);
    this.bookBtn.classList.toggle('active', open);
    this.root.classList.toggle('book-open', open);
    if (open) this._renderRecipeBook();
  }

  _recipeStatus(r) {
    const outName = nameOf(r.out[0]);
    const ing = ingredientText(r);
    const lines = [];
    let ok = true;
    let msg = '';

    if (r.smelt) {
      lines.push('熔炼配方（需靠近熔炉）');
      lines.push(`原料：${ing}`);
      lines.push(`产物：${outName} ×${r.out[1]}`);
      if (!this.isNearFurnace()) {
        ok = false;
        msg = '需要靠近熔炉';
      } else {
        const miss = this._missing(r);
        if (miss.length) {
          ok = false;
          msg = `材料不足：${miss.join('、')}`;
        } else {
          msg = '点击熔炼';
        }
      }
    } else {
      if (!recipeFitsGrid(r, this.size)) {
        ok = false;
        msg = '需要工作台（3×3）';
      } else {
        // 合成栏里的材料会在填充前退回背包，因此也算可用材料
        const miss = this._missing(r, true);
        if (miss.length) {
          ok = false;
          msg = `材料不足：${miss.join('、')}`;
        }
      }
      lines.push(`合成：${ing}`);
      lines.push(`产物：${outName} ×${r.out[1]}`);
      if (recipeFitsGrid(r, 2)) lines.push('可在物品栏 2×2 合成');
      if (ok) msg = '点击放入合成栏';
    }

    lines.push(ok ? msg : `⚠ ${msg}`);
    return {
      ok,
      msg,
      tip: {
        title: `${outName} ×${r.out[1]}`,
        lines,
        bad: !ok,
      },
    };
  }

  _missing(r, includeCraft = false) {
    const need = new Map();
    for (const [id, n] of recipeIngredients(r)) {
      need.set(id, (need.get(id) || 0) + n);
    }
    const have = new Map();
    for (const s of this.inv.slots) {
      if (s) have.set(s.id, (have.get(s.id) || 0) + s.count);
    }
    if (includeCraft) {
      for (const s of this.craft) {
        if (s) have.set(s.id, (have.get(s.id) || 0) + s.count);
      }
    }
    const miss = [];
    for (const [id, n] of need) {
      const c = have.get(id) || 0;
      if (c < n) miss.push(`${nameOf(id)} ${c}/${n}`);
    }
    return miss;
  }

  _renderRecipeBook() {
    if (!this.recipeBookOpen) return;
    this.rbGridEl.innerHTML = '';
    const list = RECIPES.filter(r => this.recipeTab === '全部' || r.cats.includes(this.recipeTab));

    for (const r of list) {
      const st = this._recipeStatus(r);
      const cell = document.createElement('div');
      cell.className = 'recipeCell';
      cell._tip = st.tip;

      const img = new Image();
      img.src = thumbURL(r.out[0]);
      img.draggable = false;
      img.alt = '';
      cell.appendChild(img);

      if (r.out[1] > 1) {
        const cnt = document.createElement('span');
        cnt.className = 'rcCnt';
        cnt.textContent = r.out[1];
        cell.appendChild(cnt);
      }
      if (r.smelt) {
        const tag = document.createElement('span');
        tag.className = 'rcTag smelt';
        tag.textContent = '炉';
        cell.appendChild(tag);
      } else if (!recipeFitsGrid(r, 2) && this.size < 3) {
        const tag = document.createElement('span');
        tag.className = 'rcTag table';
        tag.textContent = '台';
        cell.appendChild(tag);
      }
      if (!st.ok) cell.classList.add('locked');

      cell.addEventListener('click', (e) => this._onRecipeClick(r, e.shiftKey));
      this.rbGridEl.appendChild(cell);
    }
  }

  _onRecipeClick(r, shift) {
    if (this.held) {
      this._status('请先放下光标上的物品');
      return;
    }
    const st = this._recipeStatus(r);
    if (!st.ok) {
      this._status(st.msg);
      return;
    }
    if (r.smelt) this._smelt(r, shift);
    else this._fillRecipe(r);
  }

  _fillRecipe(r) {
    if (!r._pat && !r.shapeless) return;
    if (!recipeFitsGrid(r, this.size)) {
      this._status('需要工作台（3×3）');
      return;
    }
    this._suspend = true;
    this._returnCraftGrid();

    const miss = this._missing(r);
    if (miss.length) {
      this._suspend = false;
      this.inv.emitChange();
      this.refresh();
      this._status(`材料不足：${miss.join('、')}`);
      return;
    }

    this._placeOneSet(r);

    this._suspend = false;
    this.inv.emitChange();
    this.refresh();
    this._status('已放入合成栏');
  }

  /** 按配方放入一组材料（调用前需确认合成栏为空且材料足够） */
  _placeOneSet(r) {
    if (r.shapeless) {
      const cells = [];
      for (let y = 0; y < this.size; y++)
        for (let x = 0; x < this.size; x++) cells.push(y * 3 + x);
      let k = 0;
      for (const [id, n] of r.shapeless) {
        for (let j = 0; j < n; j++) {
          this._takeOne(id);
          this.craft[cells[k++]] = { id, count: 1 };
        }
      }
    } else {
      const pat = r._pat || r.pattern;
      for (let y = 0; y < pat.length; y++) {
        for (let x = 0; x < pat[y].length; x++) {
          const ch = pat[y][x];
          if (ch === ' ') continue;
          const id = r.key[ch];
          this._takeOne(id);
          this.craft[y * 3 + x] = { id, count: 1 };
        }
      }
    }
  }

  _craftGridEmpty() {
    return this.craft.every(s => !s);
  }

  _smelt(r, all) {
    const st = this._recipeStatus(r);
    if (!st.ok) {
      this._status(st.msg);
      return;
    }

    let crafts = 0;
    this._suspend = true;
    while (true) {
      if (this._missing(r).length) break;
      if (this._invCapacity(r.out[0]) < r.out[1]) break;
      this._consumeEntries(recipeIngredients(r));
      const left = this.inv.add(r.out[0], r.out[1]);
      if (left > 0) this.onLeftover(r.out[0], left);
      crafts++;
      if (!all || crafts >= 32) break;
    }
    this._suspend = false;
    this.inv.emitChange();
    this.refresh();

    if (crafts > 0) {
      this._status(`熔炼完成：${nameOf(r.out[0])} ×${crafts * r.out[1]}`);
    } else {
      this._status(this._invCapacity(r.out[0]) < r.out[1] ? '物品栏已满' : st.msg);
    }
  }

  // ---------- 合成槽交互 ----------
  _buildCraftGrid(size) {
    this.craftGridEl.innerHTML = '';
    this.craftGridEl.style.gridTemplateColumns = `repeat(${size}, var(--inv-slot, 40px))`;
    this.craftEls = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * 3 + x;
        const { el, img, cnt } = makeSlot();
        el.dataset.area = 'craft';
        el.dataset.i = i;
        this.craftGridEl.appendChild(el);
        this.craftEls.push({ i, el, img, cnt });
      }
    }
  }

  _matchingRecipe() {
    return findMatchingRecipe(this.craft, this.size);
  }

  _consumeCraftSet() {
    for (let i = 0; i < 9; i++) {
      const s = this.craft[i];
      if (!s) continue;
      s.count--;
      if (s.count <= 0) this.craft[i] = null;
    }
  }

  _clickCraft(i, button, shift) {
    const s = this.craft[i];
    if (shift && button === 0 && s && !this.held) {
      const left = this.inv.add(s.id, s.count);
      if (left > 0) s.count = left;
      else this.craft[i] = null;
      this.inv.emitChange();
      this.refresh();
      return;
    }
    this._interact(this.craft, i, button);
    this.refresh();
  }

  _clickResult(button, shift) {
    const r = this.resultRecipe;
    if (!r) return;
    if (shift) {
      this._craftMax(r);
      return;
    }
    if (button !== 0) return;
    const out = r.out;
    if (this.held) {
      if (this.held.id !== out[0] || this.held.count + out[1] > 64) return;
      this._consumeCraftSet();
      this.held.count += out[1];
    } else {
      this._consumeCraftSet();
      this.held = { id: out[0], count: out[1] };
    }
    this.refresh();
  }

  _craftMax(r) {
    let crafts = 0;
    this._suspend = true;
    while (crafts < 128) {
      let cur = this._matchingRecipe();
      // 合成栏用完后，从背包自动补一组材料继续批量合成
      if (!cur && this._craftGridEmpty() && this._missing(r).length === 0) {
        this._placeOneSet(r);
        cur = this._matchingRecipe();
      }
      if (!cur || cur !== r) break;
      if (this._invCapacity(r.out[0]) < r.out[1]) break;
      this._consumeCraftSet();
      const left = this.inv.add(r.out[0], r.out[1]);
      if (left > 0) this.onLeftover(r.out[0], left);
      crafts++;
    }
    this._suspend = false;
    this.inv.emitChange();
    this.refresh();
    if (crafts > 0) {
      this._status(`合成完成：${nameOf(r.out[0])} ×${crafts * r.out[1]}`);
    } else {
      this._status(this._invCapacity(r.out[0]) < r.out[1] ? '物品栏已满' : '材料不足');
    }
  }

  // ---------- 背包槽交互 ----------
  _clickInv(i, button, shift) {
    const s = this.inv.slots[i];
    if (shift && button === 0 && s && !this.held) {
      this._quickMove(i);
      return;
    }
    this._interact(this.inv.slots, i, button);
    this.inv.emitChange();
    this.refresh();
  }

  _interact(arr, i, button) {
    const s = arr[i];
    if (button === 0) { // 左键：整组拿起 / 放下 / 合并 / 交换
      if (!this.held) {
        if (s) { this.held = s; arr[i] = null; }
      } else if (!s) {
        arr[i] = this.held;
        this.held = null;
      } else if (s.id === this.held.id) {
        const n = Math.min(64 - s.count, this.held.count);
        s.count += n;
        this.held.count -= n;
        if (this.held.count <= 0) this.held = null;
      } else {
        arr[i] = this.held;
        this.held = s;
      }
    } else if (button === 2) { // 右键：取一半 / 放一个
      if (this.held) {
        if (!s) {
          arr[i] = { id: this.held.id, count: 1 };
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
        if (s.count <= 0) arr[i] = null;
      }
    }
  }

  _quickMove(i) {
    const s = this.inv.slots[i];
    if (!s) return;
    const [from, to] = i < 9 ? [9, 36] : [0, 9];
    for (let j = from; j < to && s.count > 0; j++) {
      const t = this.inv.slots[j];
      if (t && t.id === s.id && t.count < 64) {
        const n = Math.min(64 - t.count, s.count);
        t.count += n;
        s.count -= n;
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
  }

  // ---------- 资源操作 ----------
  _takeOne(id) {
    for (let i = 0; i < this.inv.slots.length; i++) {
      const s = this.inv.slots[i];
      if (s && s.id === id && s.count > 0) {
        s.count--;
        if (s.count <= 0) this.inv.slots[i] = null;
        return true;
      }
    }
    return false;
  }

  _consumeEntries(entries) {
    for (const [id, n] of entries) {
      for (let i = 0; i < n; i++) this._takeOne(id);
    }
  }

  _invCapacity(id) {
    let cap = 0;
    for (const s of this.inv.slots) {
      if (!s) cap += 64;
      else if (s.id === id) cap += 64 - s.count;
    }
    return cap;
  }

  _returnCraftGrid() {
    for (let i = 0; i < 9; i++) {
      const s = this.craft[i];
      if (!s) continue;
      const left = this.inv.add(s.id, s.count);
      if (left > 0) this.onLeftover(s.id, left);
      this.craft[i] = null;
    }
  }

  // ---------- 开关 / 刷新 ----------
  open(mode = 'inventory') {
    this.mode = mode === 'table' ? 'table' : 'inventory';
    this.size = this.mode === 'table' ? 3 : 2;
    this._buildCraftGrid(this.size);
    this.titleEl.textContent = this.mode === 'table' ? '工作台' : '物品栏';
    this.craftLabelEl.textContent = this.mode === 'table' ? '合成 · 3×3' : '合成 · 2×2';
    this.panel.classList.toggle('table-mode', this.mode === 'table');
    this.root.classList.remove('hidden');
    this._setRecipeBook(this.recipeBookOpen);
    this._hideTip();
    this.refresh();
  }

  close() {
    this.root.classList.add('hidden');
    this._hideTip();
    this._suspend = true;
    if (this.held) {
      const left = this.inv.add(this.held.id, this.held.count);
      if (left > 0) this.onLeftover(this.held.id, left);
      this.held = null;
    }
    this._returnCraftGrid();
    this._suspend = false;
    this.inv.emitChange();
    this.refresh();
  }

  refresh() {
    if (this._suspend) return;
    const selected = this.getSelected();

    // 背包
    for (let i = 0; i < 36; i++) {
      const s = this.inv.slots[i];
      const { el, img, cnt } = this.slotEls[i];
      this._paint(el, img, cnt, s);
      el.classList.toggle('sel', i === selected);
    }

    // 合成槽
    for (const shell of this.craftEls) {
      const s = this.craft[shell.i];
      this._paint(shell.el, shell.img, shell.cnt, s);
    }

    // 合成结果
    const r = this._matchingRecipe();
    this.resultRecipe = r;
    if (r) {
      this.resultImg.src = thumbURL(r.out[0]);
      this.resultImg.style.visibility = 'visible';
      this.resultCnt.textContent = r.out[1] > 1 ? r.out[1] : '';
      this.resultEl.classList.remove('empty');
      this.resultEl.classList.add('ready');
      this.resultEl._tip = {
        title: nameOf(r.out[0]),
        lines: [`Shift+左键 批量合成`, `共可合成 ${this._maxCrafts(r)} 次`],
      };
    } else {
      this.resultImg.src = EMPTY_PNG;
      this.resultImg.style.visibility = 'hidden';
      this.resultCnt.textContent = '';
      this.resultEl.classList.add('empty');
      this.resultEl.classList.remove('ready');
      this.resultEl._tip = null;
    }

    // 配方书
    if (this.recipeBookOpen) this._renderRecipeBook();
    this._renderHeld();
  }

  _paint(el, img, cnt, s) {
    if (s) {
      img.src = thumbURL(s.id);
      img.style.visibility = 'visible';
      cnt.textContent = s.count > 1 ? s.count : '';
      el.classList.remove('empty');
      el._tip = this._itemTip(s);
    } else {
      img.src = EMPTY_PNG;
      img.style.visibility = 'hidden';
      cnt.textContent = '';
      el.classList.add('empty');
      el._tip = null;
    }
  }

  _itemTip(s) {
    const item = ITEMS[s.id];
    const lines = [];
    if (item && item.tool) {
      const tier = ['', '木', '石', '铁', '钻石'][item.tier] || '';
      lines.push(`${tier}质工具`);
    } else if (s.id < 100) {
      lines.push('方块');
    }
    if (item && item.food) lines.push(`食物 +${item.food} 生命`);
    if (s.count > 1) lines.push(`数量：${s.count}`);
    return { title: nameOf(s.id), lines };
  }

  _maxCrafts(r) {
    const need = new Map();
    for (const [id, n] of recipeIngredients(r)) {
      need.set(id, (need.get(id) || 0) + n);
    }
    let n = 999;
    for (const [id, c] of need) {
      let have = this.inv.countOf(id);
      for (const s of this.craft) if (s && s.id === id) have += s.count;
      n = Math.min(n, Math.floor(have / c));
    }
    const cap = this._invCapacity(r.out[0]);
    return Math.max(0, Math.min(n, Math.floor(cap / r.out[1])));
  }

  _renderHeld() {
    if (this.held && !this.root.classList.contains('hidden')) {
      this.heldEl.style.display = 'block';
      this.heldEl.innerHTML = '';
      this.heldEl.appendChild(makeItemIcon(this.held.id, this.held.count));
    } else {
      this.heldEl.style.display = 'none';
    }
  }

  _moveHeld(e) {
    if (!this.held) return;
    this.heldEl.style.left = (e.clientX - 20) + 'px';
    this.heldEl.style.top = (e.clientY - 20) + 'px';
  }

  // ---------- 悬浮提示 ----------
  _hover(e) {
    const el = e.target.closest('.slot, .recipeCell');
    if (!el || !el._tip) { this._hideTip(); return; }
    this._showTip(el._tip, e.clientX, e.clientY);
  }

  _showTip(tip, x, y) {
    const el = this.tipEl;
    el.innerHTML = '';
    const title = document.createElement('div');
    title.className = 'tipTitle';
    title.textContent = tip.title;
    el.appendChild(title);
    for (const line of tip.lines || []) {
      const d = document.createElement('div');
      d.className = 'tipLine';
      if (line.startsWith('⚠')) d.classList.add('bad');
      d.textContent = line;
      el.appendChild(d);
    }
    el.style.display = 'block';
    const pad = 12;
    let left = x + 14;
    let top = y + 14;
    if (left + el.offsetWidth > window.innerWidth - 8) left = x - el.offsetWidth - 14;
    if (top + el.offsetHeight > window.innerHeight - 8) top = y - el.offsetHeight - 14;
    el.style.left = Math.max(4, left) + 'px';
    el.style.top = Math.max(4, top) + 'px';
  }

  _hideTip() {
    if (this.tipEl) this.tipEl.style.display = 'none';
  }

  _status(msg) {
    this.rbStatusEl.textContent = msg;
    this.rbStatusEl.classList.add('show');
    clearTimeout(this._statusTimer);
    this._statusTimer = setTimeout(() => {
      this.rbStatusEl.classList.remove('show');
      this.rbStatusEl.textContent = '';
    }, 2000);
  }
}
