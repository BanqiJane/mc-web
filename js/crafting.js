// ============================================================
// crafting.js — 合成配方 + 2×2 / 3×3 工作台匹配逻辑
// ============================================================
import { BLOCK, ITEM } from './blocks.js';

/** 配方书分类页签 */
export const RECIPE_CATEGORIES = ['全部', '建筑', '工具', '装备', '食物', '材料', '熔炼'];

/** 工具材质 → 三件套 */
const TOOL_MATS = [
  { label: '木',   mat: BLOCK.PLANKS,    pick: ITEM.WOOD_PICKAXE,    axe: ITEM.WOOD_AXE,    shovel: ITEM.WOOD_SHOVEL,    sword: ITEM.WOOD_SWORD,    hoe: ITEM.WOOD_HOE },
  { label: '石',   mat: BLOCK.COBBLE,    pick: ITEM.STONE_PICKAXE,   axe: ITEM.STONE_AXE,   shovel: ITEM.STONE_SHOVEL,   sword: ITEM.STONE_SWORD,   hoe: ITEM.STONE_HOE },
  { label: '铁',   mat: ITEM.IRON_INGOT, pick: ITEM.IRON_PICKAXE,    axe: ITEM.IRON_AXE,    shovel: ITEM.IRON_SHOVEL,    sword: ITEM.IRON_SWORD,    hoe: ITEM.IRON_HOE },
  { label: '钻石', mat: ITEM.DIAMOND,    pick: ITEM.DIAMOND_PICKAXE, axe: ITEM.DIAMOND_AXE, shovel: ITEM.DIAMOND_SHOVEL, sword: ITEM.DIAMOND_SWORD, hoe: ITEM.DIAMOND_HOE },
];

/**
 * 配方格式：
 *  - pattern + key：有序配方（空字符 = 必须为空）；X 等字符映射到物品 ID
 *  - shapeless：无序配方，[[物品ID, 数量], ...]，每个物品占一格
 *  - smelt：熔炼配方，需靠近熔炉；input 为原料，fuel 为燃料
 *  - out：[物品ID, 数量]
 * cats 为配方书分类（可属于多个分类）
 */
export const RECIPES = [
  // ---------- 材料 ----------
  { name: '橡木木板', cats: ['材料'], shapeless: [[BLOCK.LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（丛林原木）', cats: ['材料'], shapeless: [[BLOCK.JUNGLE_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（金合欢原木）', cats: ['材料'], shapeless: [[BLOCK.ACACIA_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（红树原木）', cats: ['材料'], shapeless: [[BLOCK.MANGROVE_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（深色橡木）', cats: ['材料'], shapeless: [[BLOCK.DARK_OAK_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（杨木原木）', cats: ['材料'], shapeless: [[BLOCK.POPLAR_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（白桦原木）', cats: ['材料'], shapeless: [[BLOCK.BIRCH_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（云杉原木）', cats: ['材料'], shapeless: [[BLOCK.SPRUCE_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木板（松木原木）', cats: ['材料'], shapeless: [[BLOCK.PINE_LOG, 1]], out: [BLOCK.PLANKS, 4] },
  { name: '木棍',     cats: ['材料'], pattern: ['X', 'X'], key: { X: BLOCK.PLANKS }, out: [ITEM.STICK, 4] },
  { name: '骨粉',     cats: ['材料'], shapeless: [[ITEM.BONE, 1]], out: [ITEM.BONE_MEAL, 3] },

  // ---------- 建筑 ----------
  { name: '工作台',   cats: ['建筑'], pattern: ['XX', 'XX'], key: { X: BLOCK.PLANKS }, out: [BLOCK.CRAFTING_TABLE, 1] },
  { name: '熔炉',     cats: ['建筑'], pattern: ['XXX', 'X X', 'XXX'], key: { X: BLOCK.COBBLE }, out: [BLOCK.FURNACE, 1] },
  { name: '石砖',     cats: ['建筑'], pattern: ['XX', 'XX'], key: { X: BLOCK.COBBLE }, out: [BLOCK.STONE_BRICKS, 4] },
  { name: '顶层雪',   cats: ['建筑'], pattern: ['XXX'], key: { X: BLOCK.SNOW }, out: [BLOCK.SNOW_LAYER, 6] },
  { name: '火把',     cats: ['建筑'], pattern: ['C', 'S'], key: { C: ITEM.COAL, S: ITEM.STICK }, out: [BLOCK.TORCH, 4] },
  { name: '红石灯',   cats: ['建筑'], pattern: [' G ', 'GCG', ' G '], key: { G: BLOCK.GLASS, C: ITEM.COAL }, out: [BLOCK.LAMP_OFF, 1] },

  // ---------- 橡木建筑 ----------
  { name: '橡木台阶', cats: ['建筑'], pattern: ['XXX'], key: { X: BLOCK.PLANKS }, out: [BLOCK.OAK_SLAB, 6] },
  { name: '橡木楼梯', cats: ['建筑'], pattern: ['X  ', 'XX ', 'XXX'], key: { X: BLOCK.PLANKS }, out: [BLOCK.OAK_STAIRS, 4] },
  { name: '橡木栅栏', cats: ['建筑'], pattern: ['XSX', 'XSX'], key: { X: BLOCK.PLANKS, S: ITEM.STICK }, out: [BLOCK.OAK_FENCE, 3] },
  { name: '橡木栅栏门', cats: ['建筑'], pattern: ['SXS', 'SXS'], key: { X: BLOCK.PLANKS, S: ITEM.STICK }, out: [BLOCK.OAK_FENCE_GATE, 1] },
  { name: '橡木门',   cats: ['建筑'], pattern: ['XX', 'XX', 'XX'], key: { X: BLOCK.PLANKS }, out: [BLOCK.OAK_DOOR, 3] },
  { name: '橡木活板门', cats: ['建筑'], pattern: ['XXX', 'XXX'], key: { X: BLOCK.PLANKS }, out: [BLOCK.OAK_TRAPDOOR, 2] },
  { name: '箱子',     cats: ['建筑'], pattern: ['XXX', 'X X', 'XXX'], key: { X: BLOCK.PLANKS }, out: [BLOCK.CHEST, 1] },
  { name: '橡木桶',   cats: ['建筑'], pattern: ['XSX', 'X X', 'XSX'], key: { X: BLOCK.PLANKS, S: BLOCK.OAK_SLAB }, out: [BLOCK.BARREL, 1] },
  { name: '告示牌',   cats: ['建筑'], pattern: ['XXX', 'XXX', ' S '], key: { X: BLOCK.PLANKS, S: ITEM.STICK }, out: [BLOCK.SIGN, 3] },
  { name: '书架',     cats: ['建筑'], pattern: ['XXX', 'BBB', 'XXX'], key: { X: BLOCK.PLANKS, B: ITEM.BOOK }, out: [BLOCK.BOOKSHELF, 1] },
  // 木桶与木碗在原版里是同一形状；木桶用三块木板（用户配方），木碗改为无序配方以免冲突
  { name: '木桶',     cats: ['工具'], pattern: ['   ', 'X X', ' X '], key: { X: BLOCK.PLANKS }, out: [ITEM.WOOD_BUCKET, 1] },
  { name: '木碗',     cats: ['材料'], shapeless: [[BLOCK.PLANKS, 3]], out: [ITEM.BOWL, 4] },
  { name: '书',       cats: ['材料'], shapeless: [[ITEM.LEATHER, 1], [BLOCK.PLANKS, 3]], out: [ITEM.BOOK, 1] },
  { name: '橡木船',   cats: ['工具'], pattern: ['X X', 'XXX'], key: { X: BLOCK.PLANKS }, out: [ITEM.BOAT, 1] },

  // ---------- 铁制建筑 / 装备（与原版形状和数量一致） ----------
  { name: '铁块',     cats: ['建筑', '材料'], pattern: ['XXX', 'XXX', 'XXX'], key: { X: ITEM.IRON_INGOT }, out: [BLOCK.IRON_BLOCK, 1] },
  { name: '铁锭',     cats: ['材料'], shapeless: [[BLOCK.IRON_BLOCK, 1]], out: [ITEM.IRON_INGOT, 9] },
  { name: '铁栏杆',   cats: ['建筑'], pattern: ['XXX', 'XXX'], key: { X: ITEM.IRON_INGOT }, out: [BLOCK.IRON_BARS, 16] },
  { name: '铁门',     cats: ['建筑'], pattern: ['XX', 'XX', 'XX'], key: { X: ITEM.IRON_INGOT }, out: [BLOCK.IRON_DOOR, 3] },
  { name: '铁活板门', cats: ['建筑'], pattern: ['XX', 'XX'], key: { X: ITEM.IRON_INGOT }, out: [BLOCK.IRON_TRAPDOOR, 1] },
  { name: '铁桶',     cats: ['工具'], pattern: ['   ', 'X X', ' X '], key: { X: ITEM.IRON_INGOT }, out: [ITEM.IRON_BUCKET, 1] },
  { name: '铁粒',     cats: ['材料'], shapeless: [[ITEM.IRON_INGOT, 1]], out: [ITEM.IRON_NUGGET, 9] },
  { name: '铁锭',     cats: ['材料'], shapeless: [[ITEM.IRON_NUGGET, 9]], out: [ITEM.IRON_INGOT, 1] },
  { name: '铁头盔',   cats: ['装备'], pattern: ['XXX', 'X X'], key: { X: ITEM.IRON_INGOT }, out: [ITEM.IRON_HELMET, 1] },
  { name: '铁胸甲',   cats: ['装备'], pattern: ['X X', 'XXX', 'XXX'], key: { X: ITEM.IRON_INGOT }, out: [ITEM.IRON_CHESTPLATE, 1] },
  { name: '铁护腿',   cats: ['装备'], pattern: ['XXX', 'X X', 'X X'], key: { X: ITEM.IRON_INGOT }, out: [ITEM.IRON_LEGGINGS, 1] },
  { name: '铁靴子',   cats: ['装备'], pattern: ['X X', 'X X'], key: { X: ITEM.IRON_INGOT }, out: [ITEM.IRON_BOOTS, 1] },

  // ---------- 食物 ----------
  { name: '面包',     cats: ['食物'], shapeless: [[ITEM.WHEAT, 3]], out: [ITEM.BREAD, 1] },

  // ---------- 熔炼（需靠近熔炉，1 煤可熔炼 4 个同批原料） ----------
  { name: '铁锭',     cats: ['材料', '熔炼'], smelt: { input: [[BLOCK.IRON_ORE, 4]],  fuel: [[ITEM.COAL, 1]] }, out: [ITEM.IRON_INGOT, 4] },
  { name: '金锭',     cats: ['材料', '熔炼'], smelt: { input: [[BLOCK.GOLD_ORE, 4]],  fuel: [[ITEM.COAL, 1]] }, out: [ITEM.GOLD_INGOT, 4] },
  { name: '玻璃',     cats: ['建筑', '熔炼'], smelt: { input: [[BLOCK.SAND, 4]],      fuel: [[ITEM.COAL, 1]] }, out: [BLOCK.GLASS, 4] },
  { name: '石头',     cats: ['建筑', '熔炼'], smelt: { input: [[BLOCK.COBBLE, 4]],    fuel: [[ITEM.COAL, 1]] }, out: [BLOCK.STONE, 4] },
  { name: '熟猪排',   cats: ['食物', '熔炼'], smelt: { input: [[ITEM.PORK, 4]],       fuel: [[ITEM.COAL, 1]] }, out: [ITEM.COOKED_PORK, 4] },
  { name: '牛排',     cats: ['食物', '熔炼'], smelt: { input: [[ITEM.BEEF, 4]],       fuel: [[ITEM.COAL, 1]] }, out: [ITEM.STEAK, 4] },
  { name: '熟羊肉',   cats: ['食物', '熔炼'], smelt: { input: [[ITEM.MUTTON, 4]],     fuel: [[ITEM.COAL, 1]] }, out: [ITEM.COOKED_MUTTON, 4] },
  { name: '熟鸡肉',   cats: ['食物', '熔炼'], smelt: { input: [[ITEM.CHICKEN, 4]],    fuel: [[ITEM.COAL, 1]] }, out: [ITEM.COOKED_CHICKEN, 4] },
  { name: '熟鸭肉',   cats: ['食物', '熔炼'], smelt: { input: [[ITEM.DUCK, 4]],       fuel: [[ITEM.COAL, 1]] }, out: [ITEM.COOKED_DUCK, 4] },
  { name: '熟鹅肉',   cats: ['食物', '熔炼'], smelt: { input: [[ITEM.GOOSE, 4]],      fuel: [[ITEM.COAL, 1]] }, out: [ITEM.COOKED_GOOSE, 4] },
];

// ---------- 工具（原版 3×3 形状） ----------
for (const m of TOOL_MATS) {
  RECIPES.push(
    { name: `${m.label}镐`, cats: ['工具'], pattern: ['XXX', ' S ', ' S '], key: { X: m.mat, S: ITEM.STICK }, out: [m.pick, 1] },
    { name: `${m.label}斧`, cats: ['工具'], pattern: ['XX', 'XS', ' S'],    key: { X: m.mat, S: ITEM.STICK }, out: [m.axe, 1] },
    { name: `${m.label}铲`, cats: ['工具'], pattern: ['X', 'S', 'S'],       key: { X: m.mat, S: ITEM.STICK }, out: [m.shovel, 1] },
    { name: `${m.label}剑`, cats: ['工具'], pattern: ['X', 'X', 'S'],       key: { X: m.mat, S: ITEM.STICK }, out: [m.sword, 1] },
    { name: `${m.label}锄`, cats: ['工具'], pattern: ['XX', ' S', ' S'],    key: { X: m.mat, S: ITEM.STICK }, out: [m.hoe, 1] },
  );
}

// ---------- 配方预处理 ----------
/** 去掉有序配方四周的空行/空列 */
function trimPattern(pattern) {
  let top = 0, bottom = pattern.length - 1;
  while (top <= bottom && pattern[top].trim() === '') top++;
  while (bottom >= top && pattern[bottom].trim() === '') bottom--;
  if (top > bottom) return [];
  const rows = pattern.slice(top, bottom + 1);
  let left = 0, right = rows[0].length - 1;
  while (left <= right && rows.every(r => (r[left] || ' ') === ' ')) left++;
  while (right >= left && rows.every(r => (r[right] || ' ') === ' ')) right--;
  return rows.map(r => r.slice(left, right + 1));
}

for (const r of RECIPES) {
  if (r.pattern) {
    r._pat = trimPattern(r.pattern);
    r._mirror = r._pat.map(row => [...row].reverse().join(''));
  }
}

/** 有序/无序配方在给定网格尺寸下是否放得下 */
export function recipeFitsGrid(r, size) {
  if (r.smelt) return false;
  if (r.shapeless) {
    return r.shapeless.reduce((n, [, c]) => n + c, 0) <= size * size;
  }
  if (!r._pat || !r._pat.length) return false;
  return r._pat[0].length <= size && r._pat.length <= size;
}

/** 配方全部原材料（熔炼含燃料），返回 [[id,count], ...] */
export function recipeIngredients(r) {
  if (r.smelt) return [...r.smelt.input, ...r.smelt.fuel];
  if (r.shapeless) return r.shapeless.map(([id, n]) => [id, n]);
  const counts = new Map();
  for (const row of r._pat) {
    for (const ch of row) {
      if (ch === ' ') continue;
      const id = r.key[ch];
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  return [...counts];
}

/** 从 3×3 合成槽（stride=3）提取当前网格矩阵 */
function gridMatrix(craft, size) {
  const m = [];
  for (let y = 0; y < size; y++) {
    const row = [];
    for (let x = 0; x < size; x++) {
      const s = craft[y * 3 + x];
      row.push(s && s.count > 0 ? s : null);
    }
    m.push(row);
  }
  return m;
}

/** 非空格子的包围盒（用于允许配方在网格内任意偏移） */
function bbox(m) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let y = 0; y < m.length; y++) {
    for (let x = 0; x < m[y].length; x++) {
      if (!m[y][x]) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return minX === Infinity ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function shapedMatches(m, r) {
  const b = bbox(m);
  if (!b) return false;
  const pat = r._pat;
  const ph = pat.length, pw = pat[0].length;
  if (b.w !== pw || b.h !== ph) return false;

  for (const mirror of [false, true]) {
    let ok = true;
    for (let y = 0; y < ph && ok; y++) {
      for (let x = 0; x < pw; x++) {
        const ch = mirror ? r._mirror[y][x] : pat[y][x];
        const cell = m[b.y + y][b.x + x];
        if (ch === ' ') {
          if (cell) { ok = false; break; }
        } else {
          const id = r.key[ch];
          if (!cell || cell.id !== id) { ok = false; break; }
        }
      }
    }
    if (ok) return true;
  }
  return false;
}

function shapelessMatches(m, r) {
  // 每个非空格子只贡献 1 个物品（与原版一样，堆叠不会当成多格材料）
  const ids = [];
  for (const row of m) for (const cell of row) if (cell) ids.push(cell.id);
  const need = [];
  for (const [id, n] of r.shapeless) for (let i = 0; i < n; i++) need.push(id);
  if (ids.length !== need.length) return false;
  ids.sort((a, b) => a - b);
  need.sort((a, b) => a - b);
  return ids.every((id, i) => id === need[i]);
}

/** 在合成槽中查找匹配的配方；找不到返回 null */
export function findMatchingRecipe(craft, size) {
  const m = gridMatrix(craft, size);
  for (const r of RECIPES) {
    if (r.smelt) continue;
    if (r.shapeless) {
      if (shapelessMatches(m, r)) return r;
    } else if (shapedMatches(m, r)) {
      return r;
    }
  }
  return null;
}
