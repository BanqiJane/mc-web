// ============================================================
// ui.js — 原版风格物品栏：2×2 合成 / 工作台 3×3 / 配方书
// ============================================================
import { isSaplingBlock } from './block-ids.js';
import {
  BLOCK, BLOCKS, ITEM, ITEMS, atlasCanvas, TILE, COLS, getItemIcon,
  LEAF_CELL, LEAF_COLS, LEAF_INNER, LEAF_PAD, LEAF_TILE_INDEX, leafAtlasCanvas,
  itemStack, maxStackSize, toolDurability,
} from './blocks.js';
import {
  RECIPES, RECIPE_CATEGORIES, findMatchingRecipe,
  recipeFitsGrid, recipeIngredients,
} from './crafting.js';

const EMPTY_PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const _thumbs = new Map();

const TIER_NAMES = ['', '木', '石', '铁', '钻石'];
const TOOL_NAMES = { pickaxe: '镐', axe: '斧', shovel: '铲', sword: '剑', hoe: '锄' };
const TOOL_ALIASES = {
  pickaxe: '镐子 稿 稿子 挖矿',
  axe: '斧头 砍树',
  shovel: '铲子 挖土',
  sword: '剑 武器 打怪',
  hoe: '锄头 犁 耕地 种田',
};

/** 物品库搜索别名（名称之外的俗称 / 同义词） */
const LIB_ALIASES = {
  [BLOCK.GRASS]: '草地 草',
  [BLOCK.DIRT]: '土 泥',
  [BLOCK.STONE]: '石头 岩石',
  [BLOCK.COBBLE]: '石头 圆石',
  [BLOCK.LOG]: '木头 树干 原木',
  [BLOCK.PLANKS]: '木板 木材 板',
  [BLOCK.WATER]: '水 液体',
  [BLOCK.WOOL]: '羊毛 毛',
  [BLOCK.FURNACE]: '炉子 熔炉',
  [BLOCK.CRAFTING_TABLE]: '工作台 台子',
  [BLOCK.FARMLAND]: '农田 耕地 田 种田',
  [BLOCK.SNOW]: '雪块 积雪',
  [BLOCK.SNOW_LAYER]: '顶层雪 雪片 雪层 薄雪 积雪',
  [BLOCK.CACTUS]: '仙人掌',
  [BLOCK.SAPLING]: '树苗 橡树苗 树种 种树 巨树 木头',
  [BLOCK.JUNGLE_SAPLING]: '丛林树苗 丛林树 树苗 树种 种树 巨树 热带',
  [BLOCK.ACACIA_SAPLING]: '金合欢树苗 合金欢树苗 树苗 树种 种树 巨树 热带',
  [BLOCK.MANGROVE_SAPLING]: '红树树苗 红树胎生苗 红树林 树苗 树种 种树 沼泽',
  [BLOCK.DARK_OAK_SAPLING]: '深色橡木树苗 黑橡木树苗 树苗 树种 种树 巨树 温带',
  [BLOCK.POPLAR_SAPLING]: '杨树树苗 杨树 树苗 树种 种树 巨树 温带',
  [BLOCK.BIRCH_SAPLING]: '白桦树苗 白桦树 树苗 树种 种树 巨树 温带',
  [BLOCK.SPRUCE_SAPLING]: '云杉树苗 云杉树 树苗 树种 种树 巨树 寒带',
  [BLOCK.PINE_SAPLING]: '松树树苗 松树 树苗 树种 种树 巨树 寒带',
  [BLOCK.TALL_GRASS]: '杂草 草丛 野草 草',
  [BLOCK.FLOWER_YELLOW]: '花朵 蒲公英 黄花 花',
  [BLOCK.FLOWER_RED]: '花朵 虞美人 红花 花',
  [BLOCK.TORCH]: '火把 照明 火光 灯',
  [BLOCK.STONE_BRICKS]: '石砖 砖块 圆石砖 建材',
  [BLOCK.IRON_BLOCK]: '铁块 铁 金属 铁砖',
  [BLOCK.IRON_BARS]: '铁栏杆 铁栅栏 铁栏 金属',
  [BLOCK.IRON_DOOR]: '铁门 铁门板 金属',
  [BLOCK.IRON_TRAPDOOR]: '铁活板门 铁踏板 金属',
  [BLOCK.BARREL]: '橡木桶 木桶 储物桶 容器',
  [ITEM.WOOD_BUCKET]: '木桶 水桶 装水 舀水 桶',
  [ITEM.WOOD_BUCKET_WATER]: '木桶 水桶 装水 水 桶',
  [ITEM.IRON_BUCKET]: '铁桶 水桶 岩浆桶 装水 装岩浆 舀水 舀岩浆 桶',
  [ITEM.IRON_BUCKET_WATER]: '铁桶 水桶 装水 水 桶',
  [ITEM.IRON_BUCKET_LAVA]: '铁桶 岩浆桶 熔岩桶 装岩浆 岩浆 燃料 桶',
  [BLOCK.OBSIDIAN]: '黑曜石 曜石 火山玻璃 水浇岩浆',
  [BLOCK.GRAVEL]: '沙砾 砾石 碎石 石子 燧石',
  [BLOCK.JUNGLE_LOG]: '丛林木 丛林原木 热带 树木 木头',
  [BLOCK.ACACIA_LOG]: '金合欢 合金欢 金合欢原木 热带 树木 木头',
  [BLOCK.MANGROVE_LOG]: '红树林 红树原木 热带 沼泽 木头',
  [BLOCK.DARK_OAK_LOG]: '深色橡木 黑橡木 原木 温带 木头',
  [BLOCK.POPLAR_LOG]: '杨树 杨木 原木 温带 木头',
  [BLOCK.BIRCH_LOG]: '白桦 白桦树 白桦原木 温带 木头',
  [BLOCK.SPRUCE_LOG]: '云杉 云杉树 云杉原木 寒带 木头',
  [BLOCK.PINE_LOG]: '松树 松木 原木 寒带 木头',
  [BLOCK.MANGROVE_ROOTS]: '红树根 红树林 树根 沼泽',
  [BLOCK.MUD]: '泥巴 淤泥 沼泽 泥土',
  [BLOCK.RED_SAND]: '红沙 热带红漠 沙漠 沙子',
  [BLOCK.SAVANNA_GRASS]: '热带草原 草方块 草原',
  [BLOCK.PODZOL]: '灰化土 针叶林 泥土',
  [BLOCK.PERMAFROST]: '冻土 冻土层 寒带',
  [BLOCK.TUNDRA_MOSS]: '苔原 苔藓土 寒带',
  [BLOCK.FERN]: '蕨 蕨类 植物 热带雨林',
  [BLOCK.DEAD_BUSH]: '枯萎灌木 灌木 沙漠 植物',
  [BLOCK.REED]: '芦苇 水草 沼泽 植物',
  [ITEM.FLINT]: '燧石 火石 打火石',
  [ITEM.IRON_NUGGET]: '铁粒 铁碎片 铁屑',
  [ITEM.IRON_HELMET]: '铁头盔 头盔 盔甲 防具',
  [ITEM.IRON_CHESTPLATE]: '铁胸甲 胸甲 盔甲 防具',
  [ITEM.IRON_LEGGINGS]: '铁护腿 护腿 盔甲 防具',
  [ITEM.IRON_BOOTS]: '铁靴子 靴子 盔甲 防具',
  [ITEM.CHICKEN]: '生鸡肉 鸡腿 禽肉 鸡',
  [ITEM.COOKED_CHICKEN]: '烤鸡 烧鸡 鸡腿 禽肉 鸡肉',
  [ITEM.DUCK]: '生鸭肉 鸭腿 禽肉 鸭',
  [ITEM.COOKED_DUCK]: '烤鸭 酱鸭 鸭腿 禽肉 鸭肉',
  [ITEM.GOOSE]: '生鹅肉 鹅腿 禽肉 鹅',
  [ITEM.COOKED_GOOSE]: '烤鹅 烧鹅 鹅腿 禽肉 鹅肉',
  [ITEM.FEATHER]: '羽毛 鸡毛 鸭毛 鹅毛 翎毛',
  [ITEM.EGG]: '鸡蛋 禽蛋 蛋 下蛋',
  [ITEM.DUCK_EGG]: '鸭蛋 禽蛋 蛋 下蛋',
  [ITEM.GOOSE_EGG]: '鹅蛋 禽蛋 蛋 下蛋',
};

/** 物品库“木头 / 铁”材质筛选 */
const WOOD_LIB_IDS = new Set([
  BLOCK.LOG, BLOCK.LEAVES, BLOCK.PLANKS, BLOCK.CRAFTING_TABLE, BLOCK.OAK_SLAB,
  BLOCK.OAK_STAIRS, BLOCK.OAK_FENCE, BLOCK.OAK_FENCE_GATE, BLOCK.OAK_DOOR,
  BLOCK.OAK_TRAPDOOR, BLOCK.CHEST, BLOCK.BARREL, BLOCK.SIGN, BLOCK.BOOKSHELF,
  BLOCK.SAPLING,
  BLOCK.JUNGLE_SAPLING, BLOCK.ACACIA_SAPLING, BLOCK.MANGROVE_SAPLING, BLOCK.DARK_OAK_SAPLING,
  BLOCK.POPLAR_SAPLING, BLOCK.BIRCH_SAPLING, BLOCK.SPRUCE_SAPLING, BLOCK.PINE_SAPLING,
  BLOCK.JUNGLE_LOG, BLOCK.ACACIA_LOG, BLOCK.MANGROVE_LOG, BLOCK.DARK_OAK_LOG,
  BLOCK.POPLAR_LOG, BLOCK.BIRCH_LOG, BLOCK.SPRUCE_LOG, BLOCK.PINE_LOG,
  BLOCK.JUNGLE_LEAVES, BLOCK.ACACIA_LEAVES, BLOCK.MANGROVE_LEAVES, BLOCK.DARK_OAK_LEAVES,
  BLOCK.POPLAR_LEAVES, BLOCK.POPLAR_LEAVES_GOLD, BLOCK.POPLAR_LEAVES_AMBER,
  BLOCK.BIRCH_LEAVES, BLOCK.SPRUCE_LEAVES, BLOCK.PINE_LEAVES,
  BLOCK.MANGROVE_ROOTS,
  ITEM.STICK, ITEM.WOOD_PICKAXE, ITEM.WOOD_AXE, ITEM.WOOD_SHOVEL,
  ITEM.WOOD_SWORD, ITEM.WOOD_HOE, ITEM.BOAT, ITEM.BOWL,
  ITEM.WOOD_BUCKET, ITEM.WOOD_BUCKET_WATER,
]);
const IRON_LIB_IDS = new Set([
  BLOCK.IRON_ORE, BLOCK.IRON_BLOCK, BLOCK.IRON_BARS, BLOCK.IRON_DOOR,
  BLOCK.IRON_TRAPDOOR,
  ITEM.IRON_INGOT, ITEM.IRON_NUGGET, ITEM.IRON_BUCKET, ITEM.IRON_BUCKET_WATER, ITEM.IRON_BUCKET_LAVA,
  ITEM.IRON_PICKAXE, ITEM.IRON_AXE, ITEM.IRON_SHOVEL, ITEM.IRON_SWORD, ITEM.IRON_HOE,
  ITEM.IRON_HELMET, ITEM.IRON_CHESTPLATE, ITEM.IRON_LEGGINGS, ITEM.IRON_BOOTS,
]);

/** 模糊搜索：空格/标点归一化 */
function normSearch(s) {
  return String(s).toLowerCase().replace(/[\s\u3000_\-·.]+/g, '');
}

/** 编辑距离（只用于长度接近的短词纠错） */
function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 1) return 99;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[m][n];
}

/** 返回匹配分数，-1 表示不匹配 */
function fuzzyScore(text, q) {
  if (!text || !q) return -1;
  if (text === q) return 100;
  if (text.startsWith(q)) return 85 - Math.min(10, text.length - q.length);
  const idx = text.indexOf(q);
  if (idx >= 0) return 65 - idx;
  // 子序列匹配：允许“木 剑”这类跳字搜索
  let pos = 0, gap = 0;
  for (const ch of q) {
    const at = text.indexOf(ch, pos);
    if (at < 0) { gap = -1; break; }
    gap += at - pos;
    pos = at + 1;
  }
  if (gap >= 0) return 45 - gap;
  // 轻度拼写错误（如“稿” vs “镐”）
  if (q.length >= 2 && editDistance(text, q) <= 1) return 30;
  return -1;
}

/** 方块缩略图 dataURL（缓存） */
export function blockThumbURL(id) {
  if (_thumbs.has(id)) return _thumbs.get(id);
  const def = BLOCKS[id];
  const c = document.createElement('canvas');
  if (def && def.foliage) {
    const slot = LEAF_TILE_INDEX[id] ?? 0;
    const col = slot % LEAF_COLS, row = (slot / LEAF_COLS) | 0;
    c.width = c.height = 48;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      leafAtlasCanvas,
      col * LEAF_CELL + LEAF_PAD, row * LEAF_CELL + LEAF_PAD, LEAF_INNER, LEAF_INNER,
      0, 0, 48, 48,
    );
  } else {
    c.width = c.height = TILE;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const ti = def.tiles.side;
    ctx.drawImage(atlasCanvas, (ti % COLS) * TILE, ((ti / COLS) | 0) * TILE, TILE, TILE, 0, 0, TILE, TILE);
  }
  const url = c.toDataURL();
  _thumbs.set(id, url);
  return url;
}

/** 方块/物品统一缩略图 */
export function thumbURL(id) {
  if (id >= 100) return getItemIcon(id).toDataURL();
  const def = BLOCKS[id];
  if (def && def.shape) return getItemIcon(id).toDataURL();
  return blockThumbURL(id);
}

/** 方块/物品名称 */
export function nameOf(id) {
  return BLOCKS[id] ? BLOCKS[id].name : (ITEMS[id] ? ITEMS[id].name : '未知');
}

function makeItemIcon(id, count, dur) {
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
  const max = toolDurability(id);
  if (max) {
    const wrap = document.createElement('div');
    wrap.className = 'dur';
    const bar = document.createElement('i');
    setDurBar(wrap, bar, Number.isFinite(dur) ? dur : max, max);
    wrap.appendChild(bar);
    d.appendChild(wrap);
  }
  return d;
}

/** 更新耐久条；ratio 越低越红 */
function setDurBar(wrap, bar, dur, max) {
  const ratio = max > 0 ? Math.max(0, Math.min(1, dur / max)) : 0;
  wrap.style.display = 'block';
  bar.style.width = (ratio * 100).toFixed(1) + '%';
  bar.classList.toggle('low', ratio <= 0.2);
}

/** 创建一个槽位（图标 + 数量 + 耐久条） */
function makeSlot(extra = '') {
  const el = document.createElement('div');
  el.className = 'slot ' + extra;
  const img = new Image();
  img.draggable = false;
  img.alt = '';
  const cnt = document.createElement('span');
  cnt.className = 'cnt';
  const dur = document.createElement('div');
  dur.className = 'dur';
  const bar = document.createElement('i');
  dur.appendChild(bar);
  el.append(img, cnt, dur);
  return { el, img, cnt, dur, bar };
}

/** 复制物品堆（保留工具耐久） */
function cloneStack(s, count = s.count) {
  return itemStack(s.id, count, s.dur);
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
  constructor(inventory, { onLeftover, onClose, getSelected, isNearFurnace, getGameMode } = {}) {
    this.inv = inventory;
    this.onLeftover = onLeftover || (() => {});
    this.onClose = onClose || null;
    this.getSelected = getSelected || (() => -1);
    this.isNearFurnace = isNearFurnace || (() => false);
    this.getGameMode = getGameMode || (() => 'survival');

    this.held = null;              // 光标上的一组物品 { id, count }
    this.mode = 'inventory';       // inventory | table
    this.size = 2;                 // 2×2 / 3×3
    this.craft = new Array(9).fill(null); // 固定 3×3 存储，2×2 用 0,1,3,4
    this.slotEls = [];             // 36 个背包槽
    this.armorEls = [];            // 4 个盔甲槽
    this.craftEls = [];            // 当前显示的合成槽
    this.resultRecipe = null;
    this.sidePanel = 'book';          // book | library | null
    this.recipeBookOpen = true;
    this.libraryOpen = false;
    this.recipeTab = '全部';
    this.recipeFilter = null;         // 仅显示产出某物品的配方
    this.libTab = '全部';
    this.libQuery = '';
    this._libEntries = null;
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
              <button class="invLibBtn" id="invLibBtn" type="button"><span class="libGlyph"></span>物品库</button>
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
          <div class="rbFilter hidden" id="rbFilter"></div>
          <div class="rbGrid" id="rbGrid"></div>
          <div class="rbStatus" id="rbStatus"></div>
        </div>
        <div class="recipeBook itemLibrary hidden" id="itemLibrary">
          <div class="rbHead">物品库 <span class="libCount" id="libCount"></span></div>
          <div class="libSearchRow">
            <span class="libSearchGlyph"></span>
            <input id="libSearch" type="text" autocomplete="off" spellcheck="false" placeholder="搜索名称 / ID / 用途…">
            <button class="libClear hidden" id="libClear" type="button" title="清空搜索">×</button>
          </div>
          <div class="rbTabs" id="libTabs"></div>
          <div class="libGrid" id="libGrid"></div>
          <div class="rbStatus" id="libStatus"></div>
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
    this.rbFilterEl = root.querySelector('#rbFilter');
    this.rbStatusEl = root.querySelector('#rbStatus');
    this.itemLibraryEl = root.querySelector('#itemLibrary');
    this.libTabsEl = root.querySelector('#libTabs');
    this.libGridEl = root.querySelector('#libGrid');
    this.libStatusEl = root.querySelector('#libStatus');
    this.libSearchEl = root.querySelector('#libSearch');
    this.libClearEl = root.querySelector('#libClear');
    this.libCountEl = root.querySelector('#libCount');
    this.bookBtn = root.querySelector('#invBookBtn');
    this.libBtn = root.querySelector('#invLibBtn');
    this.closeBtn = root.querySelector('#invCloseBtn');

    // 结果槽
    const { img: resImg, cnt: resCnt } = makeSlot();
    this.resultEl.append(resImg, resCnt);
    this.resultImg = resImg;
    this.resultCnt = resCnt;

    // 36 个物品栏槽（0-8 快捷栏，9-35 背包）
    for (let i = 0; i < 36; i++) {
      const { el, img, cnt, dur, bar } = makeSlot();
      el.dataset.area = 'inv';
      el.dataset.i = i;
      (i < 9 ? this.hotGridEl : this.mainGridEl).appendChild(el);
      this.slotEls.push({ el, img, cnt, dur, bar });
    }

    // 可装备的盔甲槽 + 玩家预览
    const armorCol = root.querySelector('.armorCol');
    const armorDefs = [
      ['helmet', '头盔槽'], ['chest', '胸甲槽'], ['legs', '护腿槽'], ['boots', '靴子槽'],
    ];
    for (let i = 0; i < armorDefs.length; i++) {
      const [kind, tip] = armorDefs[i];
      const s = makeSlot('armorSlot');
      s.el.dataset.area = 'armor';
      s.el.dataset.i = i;
      s.el._bgImage = armorIconURL(kind);
      s.el.style.backgroundImage = `url(${s.el._bgImage})`;
      s.el.style.backgroundPosition = 'center';
      s.el.style.backgroundRepeat = 'no-repeat';
      s.el.style.backgroundSize = '20px 20px';
      s.el._tip = { title: tip, lines: ['将对应盔甲拖入此槽即可穿戴'] };
      s.el._emptyTip = s.el._tip;
      armorCol.appendChild(s.el);
      this.armorEls.push({ ...s, kind });
    }
    const preview = root.querySelector('.playerPreview canvas');
    drawPlayerPreview(preview);

    this._buildCraftGrid(2);
    this._buildTabs();
    this._buildLibraryTabs();

    // 槽位点击（按住右键/左键均可用）
    root.addEventListener('mousedown', (e) => {
      const cell = e.target.closest('[data-area]');
      if (!cell) return;
      e.preventDefault();
      const area = cell.dataset.area;
      if (area === 'inv') this._clickInv(+cell.dataset.i, e.button, e.shiftKey);
      else if (area === 'armor') this._clickArmor(+cell.dataset.i, e.button, e.shiftKey);
      else if (area === 'craft') this._clickCraft(+cell.dataset.i, e.button, e.shiftKey);
      else if (area === 'result') this._clickResult(e.button, e.shiftKey);
    });

    this.bookBtn.addEventListener('click', () => this._togglePanel('book'));
    this.libBtn.addEventListener('click', () => this._togglePanel('library'));
    this.libSearchEl.addEventListener('input', () => {
      this.libQuery = this.libSearchEl.value;
      this.libClearEl.classList.toggle('hidden', !this.libQuery);
      this._renderLibraryGrid();
    });
    this.libSearchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.libSearchEl.value) {
          e.stopPropagation();
          this._setLibQuery('');
        }
        return; // 搜索框为空时交给全局 Esc 关闭物品栏
      }
      e.stopPropagation(); // E/数字键等不应触发游戏快捷键
      if (e.key === 'Enter') {
        const first = this._filteredLibrary()[0];
        if (first) this._onLibraryClick(first);
      }
    });
    this.libClearEl.addEventListener('click', () => {
      this._setLibQuery('');
      this.libSearchEl.focus();
    });
    this.rbFilterEl.addEventListener('click', (e) => {
      if (e.target.closest('.rbFilterClear')) this._clearRecipeFilter();
    });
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
        this.recipeFilter = null; // 点页签恢复该分类全部配方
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

  // ---------- 侧栏：配方书 / 物品库 ----------
  _togglePanel(which) {
    this._setSidePanel(this.sidePanel === which ? null : which);
  }

  _setSidePanel(which) {
    this.sidePanel = which || null;
    this.recipeBookOpen = this.sidePanel === 'book';
    this.libraryOpen = this.sidePanel === 'library';
    this.recipeBookEl.classList.toggle('hidden', !this.recipeBookOpen);
    this.itemLibraryEl.classList.toggle('hidden', !this.libraryOpen);
    this.bookBtn.classList.toggle('active', this.recipeBookOpen);
    this.libBtn.classList.toggle('active', this.libraryOpen);
    this.root.classList.toggle('book-open', !!this.sidePanel);
    if (this.recipeBookOpen) this._renderRecipeBook();
    else if (this.libraryOpen) this._renderLibrary();
  }

  _clearRecipeFilter() {
    this.recipeFilter = null;
    this._renderRecipeBook();
  }

  _renderRecipeFilter() {
    const el = this.rbFilterEl;
    el.innerHTML = '';
    el.classList.toggle('hidden', this.recipeFilter == null);
    if (this.recipeFilter == null) return;
    const span = document.createElement('span');
    span.textContent = `仅显示：${nameOf(this.recipeFilter)}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rbFilterClear';
    btn.textContent = '× 清除';
    el.append(span, btn);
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
      let c = have.get(id) || 0;
      if (r.smelt && id === ITEM.COAL && c < n) {
        c += have.get(ITEM.IRON_BUCKET_LAVA) || 0;
      }
      if (c < n) miss.push(`${nameOf(id)} ${c}/${n}`);
    }
    return miss;
  }

  _renderRecipeBook() {
    if (!this.recipeBookOpen) return;
    this.rbGridEl.innerHTML = '';
    this._renderRecipeFilter();
    let list = RECIPES.filter(r => this.recipeTab === '全部' || r.cats.includes(this.recipeTab));
    if (this.recipeFilter != null) list = list.filter(r => r.out[0] === this.recipeFilter);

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

  // ---------- 物品库 ----------
  _buildLibraryTabs() {
    this.libTabsEl.innerHTML = '';
    for (const cat of ['全部', '方块', '工具', '装备', '食物', '材料', '木头', '铁']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rbTab';
      b.textContent = cat;
      b.dataset.cat = cat;
      b.addEventListener('click', () => {
        this.libTab = cat;
        this._renderLibraryTabs();
        this._renderLibraryGrid();
      });
      this.libTabsEl.appendChild(b);
    }
    this._renderLibraryTabs();
  }

  _renderLibraryTabs() {
    for (const b of this.libTabsEl.children) {
      b.classList.toggle('active', b.dataset.cat === this.libTab);
    }
  }

  _setLibQuery(q) {
    this.libQuery = q;
    this.libSearchEl.value = q;
    this.libClearEl.classList.toggle('hidden', !q);
    this._renderLibraryGrid();
  }

  _buildLibraryIndex() {
    const entries = [];
    for (let id = 1; id < BLOCKS.length; id++) {
      const def = BLOCKS[id];
      if (!def || !def.name) continue;
      entries.push({
        id, name: def.name, cat: '方块', kind: 'block',
        alias: LIB_ALIASES[id] || '',
        material: WOOD_LIB_IDS.has(id) ? 'wood' : (IRON_LIB_IDS.has(id) ? 'iron' : ''),
      });
    }
    for (const key of Object.keys(ITEMS)) {
      const id = +key;
      const item = ITEMS[id];
      const cat = item.armor ? '装备' : (item.tool || item.bucket) ? '工具' : item.food ? '食物' : '材料';
      const alias = [
        LIB_ALIASES[id],
        item.tool ? TOOL_ALIASES[item.tool] : '',
        item.tool ? TIER_NAMES[item.tier] : '',
        item.food ? '食物 吃' : '',
        item.bucket ? '装水 舀水 岩浆 水桶 岩浆桶 桶' : '',
        item.armor ? '装备 防具 盔甲' : '',
      ].filter(Boolean).join(' ');
      entries.push({
        id, name: item.name, cat, kind: 'item', item, alias,
        material: WOOD_LIB_IDS.has(id) ? 'wood' : (IRON_LIB_IDS.has(id) ? 'iron' : ''),
      });
    }
    this._libEntries = entries;
  }

  _libraryMeta(entry) {
    if (entry.kind === 'block') return entry.material === 'iron' ? '铁制方块' : '方块';
    const item = entry.item;
    if (item.tool) {
      if (item.tool === 'sword') return `武器 · 伤害 ${item.damage}`;
      if (item.tool === 'hoe') return '工具 · 可耕地';
      return '工具 · 采集';
    }
    if (item.armor) return `装备 · 防御 +${item.defense}`;
    if (item.food) return `食物 +${item.food}`;
    if (item.bucket) {
      if (item.bucketLava) return '流体容器 · 已装岩浆';
      if (item.bucketWater) return '流体容器 · 已装水';
      return item.canHoldLava ? '流体容器 · 可装水/岩浆' : '水容器 · 可装水';
    }
    return '材料';
  }

  _libraryTip(entry) {
    const base = this._itemTip({ id: entry.id, count: 1 });
    const recipes = RECIPES.filter(r => r.out[0] === entry.id);
    const lines = base.lines.slice();
    lines.push(`ID：${entry.id}`);
    if (this.getGameMode() === 'creative') {
      lines.push('创造模式：点击获得一组');
    } else {
      lines.push(recipes.length
        ? `配方：${recipes.length} 条 · 点击查看`
        : '暂无合成配方（通过探索或生物掉落获取）');
    }
    return { title: base.title, lines };
  }

  _filteredLibrary() {
    if (!this._libEntries) this._buildLibraryIndex();
    let list;
    if (this.libTab === '木头') list = this._libEntries.filter(e => e.material === 'wood');
    else if (this.libTab === '铁') list = this._libEntries.filter(e => e.material === 'iron');
    else list = this._libEntries.filter(e => this.libTab === '全部' || e.cat === this.libTab);
    const q = normSearch(this.libQuery);
    if (!q) return list;

    const scored = [];
    for (const e of list) {
      let score = -1;
      if (String(e.id) === q) score = 130;
      else if (String(e.id).startsWith(q)) score = 110;
      else {
        score = Math.max(
          fuzzyScore(normSearch(e.name), q),
          fuzzyScore(normSearch(e.alias), q),
          fuzzyScore(normSearch(e.cat), q),
        );
      }
      if (score >= 0) scored.push({ e, score });
    }
    scored.sort((a, b) => b.score - a.score || a.e.id - b.e.id);
    return scored.map(x => x.e);
  }

  _renderLibrary() {
    if (!this.libraryOpen) return;
    this._renderLibraryTabs();
    this.libSearchEl.value = this.libQuery;
    this.libClearEl.classList.toggle('hidden', !this.libQuery);
    this._renderLibraryGrid();
  }

  _renderLibraryGrid() {
    const list = this._filteredLibrary();
    const creative = this.getGameMode() === 'creative';
    this.libGridEl.innerHTML = '';
    this.libCountEl.textContent = (this.libQuery.trim() ? `找到 ${list.length} 项` : `共 ${list.length} 项`)
      + (creative ? ' · 点击获得' : '');

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'libEmpty';
      empty.textContent = `没有找到“${this.libQuery.trim()}”`;
      this.libGridEl.appendChild(empty);
      return;
    }

    for (const entry of list) {
      const cell = document.createElement('div');
      cell.className = 'libCell';
      cell.dataset.id = entry.id;
      cell._tip = this._libraryTip(entry);

      const img = new Image();
      img.src = thumbURL(entry.id);
      img.draggable = false;
      img.alt = '';

      const tex = document.createElement('div');
      tex.className = 'libTex';
      const name = document.createElement('div');
      name.className = 'libName';
      name.textContent = entry.name;
      const meta = document.createElement('div');
      meta.className = 'libMeta';
      meta.textContent = this._libraryMeta(entry);
      tex.append(name, meta);

      cell.append(img, tex);
      cell.addEventListener('click', () => this._onLibraryClick(entry));
      this.libGridEl.appendChild(cell);
    }
  }

  _onLibraryClick(entry) {
    // 创造模式：物品库即创造物品栏，点击直接获得一组
    if (this.getGameMode() === 'creative') {
      const count = maxStackSize(entry.id);
      const left = this.inv.add(entry.id, count);
      const got = count - left;
      this.inv.emitChange();
      this.refresh();
      this._status(got > 0 ? `已获得 ${entry.name} ×${got}` : '物品栏已满', this.libStatusEl);
      return;
    }
    const recipes = RECIPES.filter(r => r.out[0] === entry.id);
    if (!recipes.length) {
      this._status(`${entry.name} 暂无合成配方`, this.libStatusEl);
      return;
    }
    this.recipeFilter = entry.id;
    this.recipeTab = '全部';
    this._renderTabs();
    this._setSidePanel('book');
    this._status(`已筛出 ${entry.name} 的配方`, this.rbStatusEl);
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
      // 按列摆放（而不是横排），避免 3 块木板这类无序配方意外摆成其他有序配方的形状
      const cells = [];
      for (let x = 0; x < this.size; x++)
        for (let y = 0; y < this.size; y++) cells.push(y * 3 + x);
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
      this._consumeEntries(r.smelt.input);
      if (this.inv.countOf(ITEM.COAL) >= 1) {
        this._consumeEntries([[ITEM.COAL, 1]]);
      } else {
        this._consumeEntries([[ITEM.IRON_BUCKET_LAVA, 1]]);
        const leftBucket = this.inv.add(ITEM.IRON_BUCKET, 1);
        if (leftBucket > 0) this.onLeftover(ITEM.IRON_BUCKET, leftBucket);
      }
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
        const { el, img, cnt, dur, bar } = makeSlot();
        el.dataset.area = 'craft';
        el.dataset.i = i;
        this.craftGridEl.appendChild(el);
        this.craftEls.push({ i, el, img, cnt, dur, bar });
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
      const left = this.inv.addStack(s, s.count);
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
      if (this.held.id !== out[0] || this.held.count + out[1] > maxStackSize(out[0])) return;
      this._consumeCraftSet();
      this.held.count += out[1];
    } else {
      this._consumeCraftSet();
      this.held = itemStack(out[0], out[1]);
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
      // 盔甲 Shift+左键：优先穿到空盔甲槽
      const kind = ITEMS[s.id] && ITEMS[s.id].armor;
      if (kind) {
        const ai = ['helmet', 'chest', 'legs', 'boots'].indexOf(kind);
        if (ai >= 0 && !this.inv.armor[ai]) {
          this.inv.armor[ai] = cloneStack(s, 1);
          s.count--;
          if (s.count <= 0) this.inv.slots[i] = null;
          this.inv.emitChange();
          this.refresh();
          return;
        }
      }
      this._quickMove(i);
      return;
    }
    this._interact(this.inv.slots, i, button);
    this.inv.emitChange();
    this.refresh();
  }

  /** 盔甲槽：左键拿起/交换/装备，右键单件装备/卸下，Shift+左键放回背包 */
  _clickArmor(i, button, shift) {
    const kind = ['helmet', 'chest', 'legs', 'boots'][i];
    const cur = this.inv.armor[i];
    const heldKind = this.held && ITEMS[this.held.id] ? ITEMS[this.held.id].armor : null;
    if (shift && button === 0 && cur && !this.held) {
      const left = this.inv.addStack(cur);
      if (left === 0) this.inv.armor[i] = null;
      else { cur.count = left; } // 盔甲不可堆叠，正常不会出现
      this.inv.emitChange();
      this.refresh();
      return;
    }
    if (button === 0) {
      if (!this.held) {
        if (cur) { this.held = cur; this.inv.armor[i] = null; }
      } else if (heldKind === kind) {
        this.inv.armor[i] = this.held;
        this.held = cur || null;
      }
    } else if (button === 2) {
      if (this.held && heldKind === kind && !cur) {
        this.inv.armor[i] = this.held;
        this.held = null;
      } else if (!this.held && cur) {
        this.held = cur;
        this.inv.armor[i] = null;
      }
    }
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
        const limit = maxStackSize(s.id);
        const n = Math.min(limit - s.count, this.held.count);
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

  _quickMove(i) {
    const s = this.inv.slots[i];
    if (!s) return;
    const [from, to] = i < 9 ? [9, 36] : [0, 9];
    for (let j = from; j < to && s.count > 0; j++) {
      const t = this.inv.slots[j];
      if (t && t.id === s.id && t.count < maxStackSize(t.id)) {
        const n = Math.min(maxStackSize(t.id) - t.count, s.count);
        t.count += n;
        s.count -= n;
      }
    }
    for (let j = from; j < to && s.count > 0; j++) {
      if (!this.inv.slots[j]) {
        this.inv.slots[j] = cloneStack(s, s.count);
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
    const limit = maxStackSize(id);
    let cap = 0;
    for (const s of this.inv.slots) {
      if (!s) cap += limit;
      else if (s.id === id) cap += limit - s.count;
    }
    return cap;
  }

  _returnCraftGrid() {
    for (let i = 0; i < 9; i++) {
      const s = this.craft[i];
      if (!s) continue;
      const left = this.inv.addStack(s);
      if (left > 0) this.onLeftover(s.id, left);
      this.craft[i] = null;
    }
  }

  // ---------- 开关 / 刷新 ----------
  open(mode = 'inventory') {
    this.mode = mode === 'table' ? 'table' : 'inventory';
    this.size = this.mode === 'table' ? 3 : 2;
    // 创造模式打开物品栏时默认展示物品库（全部物品可直接取用）
    if (this.mode === 'inventory' && this.getGameMode() === 'creative') {
      this.sidePanel = 'library';
      this.recipeBookOpen = false;
      this.libraryOpen = true;
    }
    this._buildCraftGrid(this.size);
    this.titleEl.textContent = this.mode === 'table' ? '工作台' : '物品栏';
    this.craftLabelEl.textContent = this.mode === 'table' ? '合成 · 3×3' : '合成 · 2×2';
    this.panel.classList.toggle('table-mode', this.mode === 'table');
    this.root.classList.remove('hidden');
    this._setSidePanel(this.sidePanel);
    this._hideTip();
    this.refresh();
  }

  close() {
    this.root.classList.add('hidden');
    this._hideTip();
    this._suspend = true;
    if (this.held) {
      const left = this.inv.addStack(this.held);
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
      const { el, img, cnt, dur, bar } = this.slotEls[i];
      this._paint(el, img, cnt, dur, bar, s);
      el.classList.toggle('sel', i === selected);
    }

    // 盔甲槽
    for (let i = 0; i < this.armorEls.length; i++) {
      const s = this.inv.armor[i];
      const { el, img, cnt, dur, bar } = this.armorEls[i];
      this._paint(el, img, cnt, dur, bar, s);
    }

    // 合成槽
    for (const shell of this.craftEls) {
      const s = this.craft[shell.i];
      this._paint(shell.el, shell.img, shell.cnt, shell.dur, shell.bar, s);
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

  _paint(el, img, cnt, durWrap, durBar, s) {
    if (s) {
      img.src = thumbURL(s.id);
      img.style.visibility = 'visible';
      cnt.textContent = s.count > 1 && this.getGameMode() !== 'creative' ? s.count : '';
      el.classList.remove('empty');
      el._tip = this._itemTip(s);
      // 装备后隐藏槽位底的盔甲剪影
      if (el._bgImage) el.style.backgroundImage = 'none';
      const max = toolDurability(s.id);
      if (max) {
        setDurBar(durWrap, durBar, Number.isFinite(s.dur) ? s.dur : max, max);
      } else {
        durWrap.style.display = 'none';
      }
    } else {
      img.src = EMPTY_PNG;
      img.style.visibility = 'hidden';
      cnt.textContent = '';
      el.classList.add('empty');
      el._tip = el._emptyTip || null;
      if (el._bgImage) el.style.backgroundImage = `url(${el._bgImage})`;
      if (durWrap) durWrap.style.display = 'none';
    }
  }

  _itemTip(s) {
    const item = ITEMS[s.id];
    const lines = [];
    if (item && item.tool) {
      const tier = TIER_NAMES[item.tier] || '';
      const tool = TOOL_NAMES[item.tool] || '工具';
      lines.push(`${tier}${tool}`);
      if (item.tool === 'sword') lines.push(`攻击力：${item.damage}`);
      else if (item.tool === 'hoe') lines.push('右键草方块/泥土 → 耕地');
      else if (item.tool === 'pickaxe') lines.push('适合挖掘石质方块');
      else if (item.tool === 'axe') lines.push('适合砍伐木质方块');
      else if (item.tool === 'shovel') lines.push('适合挖掘泥土/沙子');
      const max = toolDurability(s.id);
      const dur = Number.isFinite(s.dur) ? s.dur : max;
      if (max) {
        lines.push(`耐久：${dur} / ${max}`);
        if (dur <= max * 0.2) lines.push('⚠ 耐久度低');
      }
    } else if (s.id < 100) {
      lines.push('方块');
      if (s.id === BLOCK.FARMLAND) lines.push('用锄头开垦草方块/泥土得到');
      if (s.id === BLOCK.SNOW_LAYER) lines.push('每层 1/8 格厚，右键叠放至 8 层合并为整格雪块');
      if (s.id === BLOCK.GRAVEL) lines.push('受重力影响；破坏时有 10% 概率掉落燧石');
    }
    if (item && item.armor) {
      const armorNames = { helmet: '头盔', chest: '胸甲', legs: '护腿', boots: '靴子' };
      lines.push(`装备部位：${armorNames[item.armor] || '盔甲'}`);
      lines.push(`防御力：+${item.defense}`);
      const max = toolDurability(s.id);
      const dur = Number.isFinite(s.dur) ? s.dur : max;
      if (max) lines.push(`耐久：${dur} / ${max}`);
      lines.push('在物品栏中拖入对应盔甲槽穿戴');
    }
    if (item && item.bucket) {
      if (item.bucketLava) {
        lines.push('右键方块倒出岩浆');
        lines.push('可在熔炉中替代煤炭作为燃料（返还空铁桶）');
        lines.push('容量：1 格岩浆');
      } else if (item.bucketWater) {
        lines.push('右键方块倒出水');
        lines.push('容量：1 格水');
      } else if (item.canHoldLava) {
        lines.push('右键水源舀水，右键岩浆源装岩浆');
        lines.push('容量：1 格流体');
      } else {
        lines.push('右键水源舀水（木桶不可装岩浆）');
        lines.push('容量：1 格水');
      }
    }
    if (item && item.food) lines.push(`食物 +${item.food} 生命`);
    if (s.id === ITEM.SEEDS) lines.push('种在耕地上');
    if (isSaplingBlock(s.id)) {
      if (s.id === BLOCK.MANGROVE_SAPLING) {
        lines.push('种在草方块/泥土/泥巴上，随机刻推进生长（骨粉可催熟）');
      } else {
        lines.push('种在草方块/泥土上；2×2 种植 4 株可长成高大巨树（骨粉可催熟）');
      }
    }
    if (s.id === ITEM.BONE) lines.push('合成骨粉：1 骨头 → 3 骨粉');
    if (s.id === ITEM.BONE_MEAL) lines.push('右键树苗/作物催熟，右键草地长出花草');
    if (s.id === ITEM.FLINT) lines.push('挖掘沙砾有 10% 概率获得');
    if (s.id === ITEM.FEATHER) lines.push('鸡、鸭、鹅掉落');
    if (s.id === ITEM.EGG || s.id === ITEM.DUCK_EGG || s.id === ITEM.GOOSE_EGG) {
      lines.push('禽类有很低概率产下');
    }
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
      this.heldEl.appendChild(makeItemIcon(this.held.id, this.held.count, this.held.dur));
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
    const el = e.target.closest('.slot, .recipeCell, .libCell');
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

  _status(msg, el = this.rbStatusEl) {
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._statusTimer);
    this._statusTimer = setTimeout(() => {
      el.classList.remove('show');
      el.textContent = '';
    }, 2000);
  }
}
