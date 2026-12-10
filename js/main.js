// ============================================================
// main.js — 入口：场景、渲染、HUD、物品栏、主循环
// ============================================================
import * as THREE from 'three';
import { World, SEA, HEIGHT, CHUNK, BIOME_NAMES, isRandomTickable } from './world.js';
import { Player } from './player.js';
import { BLOCK, BLOCKS, ITEM, ITEMS, matOpaque, matTrans, lightUniforms, makeCrackTextures, itemStack, maxStackSize, toolDurability } from './blocks.js';
import { Clouds } from './clouds.js';
import { Inventory } from './inventory.js';
import { InventoryUI, thumbURL, nameOf } from './ui.js';
import { ContainerUI } from './container.js';
import { Boats } from './boats.js';
import { Drops } from './drops.js';
import { Mobs } from './mobs.js';
import { getChestPair } from './shapes.js';
import { Hand } from './hand.js';
import { WaterSim, waterHeightAt } from './water.js';
import { loadSave, writeSave, clearSave } from './save.js';

const RENDER_DIST = 4; // 初始视距（区块数，可在 Esc 菜单调整）

// ---------- 游戏模式（原版：生存 / 创造 / 旁观） ----------
const GAME_MODES = ['survival', 'creative', 'spectator'];
const GAME_MODE_NAMES = { survival: '生存', creative: '创造', spectator: '旁观' };
const isGameMode = (m) => GAME_MODES.includes(m);

// ---------- 设置（Esc 菜单可调，随存档保存） ----------
const settings = {
  minimap: true,            // 小地图显示（M 键切换）
  mapZoom: 1,               // 小地图缩放（方块/像素）
  mapMarkers: true,          // 小地图标记（生物/掉落物）
  mobSpawn: true,            // 怪物生成（关闭后不再生成新生物）
  fov: 75,                  // 视野角
  renderDist: RENDER_DIST,  // 渲染距离（区块）
  sensitivity: 1,           // 鼠标灵敏度倍率
  smoothLighting: true,     // 平滑光照（逐顶点光照 + AO）
  brightness: 0.5,          // 亮度 0..1（洞穴/夜晚最低亮度）
};

// ---------- 渲染器 ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false });
} catch (err) {
  document.getElementById('overlay').innerHTML =
    `<div class="panel"><h1>无法启动</h1><p class="sub">当前浏览器不支持 WebGL</p></div>`;
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.domElement.classList.add('game');
document.body.appendChild(renderer.domElement);
const canvas = renderer.domElement;

// ---------- 场景 ----------
const scene = new THREE.Scene();
let fogNearNow = RENDER_DIST * 16 * 0.55;
let fogFarNow = RENDER_DIST * 16 + 8;
scene.fog = new THREE.Fog(0x87ceeb, fogNearNow, fogFarNow);
// 背景色由昼夜循环动态设置
function recomputeFog() {
  const d = settings.renderDist * 16;
  fogNearNow = d * 0.55;
  fogFarNow = d + 8;
  if (!underwater) { scene.fog.near = fogNearNow; scene.fog.far = fogFarNow; }
}

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 400);

// ---------- 世界与存档 ----------
const qs = new URLSearchParams(location.search);
// ?new=1 开新世界并清档；?seed= 指定种子也视为新世界；否则自动读取存档
const isNew = qs.get('new') === '1';
const urlSeed = parseInt(qs.get('seed'), 10);
const fresh = isNew || Number.isFinite(urlSeed);
const save = fresh ? null : loadSave();
if (isNew) clearSave();
let seed;
if (Number.isFinite(urlSeed)) seed = urlSeed;        // URL 指定种子
else if (save) seed = save.seed;                     // 读档
else seed = (Math.random() * 1e6) | 0;               // 全新随机

const world = new World(scene, seed, RENDER_DIST);
if (save && save.edits) world.loadEdits(save.edits);
if (save && save.meta) world.loadMeta(save.meta);
if (save && save.containers) world.loadContainers(save.containers);
if (save && save.signs) world.loadSigns(save.signs);
if (save && save.persistentLeaves) world.loadPersistentLeaves(save.persistentLeaves);
if (save && save.settings) Object.assign(settings, save.settings); // 读档恢复设置（须在生物初始生成前）
// 初始区块直接按读档设置构建光照，避免进游戏后整片网格重刷
world.smoothLighting = settings.smoothLighting;
lightUniforms.uBrightness.value = settings.brightness;

// 寻找出生点：沿对角线搜索，跳过海面、沙滩、树上和洞穴口
let sx = 8, sz = 8, sh = 0;
for (let i = 0; i < 80; i++) {
  sh = world.heightAt(sx, sz);
  if (sh > SEA + 1 && world.treeAt(sx, sz) === 0 && !world.isCave(sx, sh, sz, sh)) break;
  sx += 11; sz += 7;
}
const spawn = new THREE.Vector3(sx + 0.5, sh + 2.5, sz + 0.5);
const player = new Player(camera, world, spawn);
// 读档：恢复玩家位置/视角/生命
if (save && save.player) {
  const sp = save.player;
  player.pos.set(sp.x, sp.y, sp.z);
  player.yaw = Number.isFinite(sp.yaw) ? sp.yaw : player.yaw;
  player.pitch = Number.isFinite(sp.pitch) ? sp.pitch : player.pitch;
  player.hp = Number.isFinite(sp.hp) ? Math.max(1, sp.hp) : 20;
  player.air = Number.isFinite(sp.air) ? Math.max(0, Math.min(15, sp.air)) : 15;
  player.vel.set(0, 0, 0);
}
// 游戏模式：URL ?mode= 优先，其次读档，默认生存
const urlMode = (qs.get('mode') || '').toLowerCase();
const savedMode = save && save.player && save.player.gamemode;
player.setGameMode(isGameMode(urlMode) ? urlMode : (isGameMode(savedMode) ? savedMode : 'survival'));
world.buildInitial(player.pos.x, player.pos.z);

// ---------- 目标方块高亮框 ----------
const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
  new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55 })
);
highlight.visible = false;
scene.add(highlight);

// ---------- 云层 ----------
const clouds = new Clouds(scene, seed);
clouds.update(0, spawn.x, spawn.z);

// ---------- 昼夜循环 ----------
const DAY_LENGTH = 300; // 一昼夜（秒）
let timeOfDay = save && Number.isFinite(save.time) ? save.time : 0.05; // 0=日出 0.25=正午 0.5=日落 0.75=午夜

const C_DAY = new THREE.Color(0x87ceeb);
const C_NIGHT = new THREE.Color(0x070b1a);
const C_SUNSET = new THREE.Color(0xf9a45c);
const skyColor = new THREE.Color();
scene.background = skyColor;
// 雾色在 updateDayNight 中随天空同步（水下时另行覆盖）

const SUN_DIST = 340;
function makeBody(size, color) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ color, fog: false, depthWrite: false })
  );
  m.frustumCulled = false;
  scene.add(m);
  return m;
}
const sun = makeBody(26, 0xfff3b0);
const moon = makeBody(17, 0xdde4ff);

// 星空（随天球旋转）
const starGroup = new THREE.Group();
const starMat = new THREE.PointsMaterial({
  color: 0xffffff, size: 1.6, sizeAttenuation: false,
  transparent: true, opacity: 0, fog: false,
});
{
  const pts = [];
  for (let i = 0; i < 400; i++) {
    const u = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    pts.push(r * Math.cos(a) * 370, u * 370, r * Math.sin(a) * 370);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  starGroup.add(new THREE.Points(geo, starMat));
  scene.add(starGroup);
}

const sstep = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

let worldLight = 1; // 当前世界亮度（生物着色用）

function updateDayNight(dt) {
  timeOfDay = (timeOfDay + dt / DAY_LENGTH) % 1;
  const theta = timeOfDay * Math.PI * 2;
  const elev = Math.sin(theta);                  // 太阳高度（-1..1）
  const dayF = sstep((elev + 0.14) / 0.28);      // 白天渐变系数
  const light = 0.22 + 0.78 * dayF;             // 世界亮度（夜晚仍有月光）
  worldLight = light;
  skyColor.lerpColors(C_NIGHT, C_DAY, dayF);
  // 晨昏时的橙色调（日出日落各出现一次）
  skyColor.lerp(C_SUNSET, Math.min(1, dayF * (1 - dayF) * 4) * 0.5);
  matOpaque.color.setScalar(light);
  matTrans.color.setScalar(light);
  lightUniforms.uDayLight.value = light;
  clouds.setLight(light);
  if (!underwaterFlag()) scene.fog.color.copy(skyColor);

  const cx = Math.cos(theta), sy = Math.sin(theta);
  const cp = camera.position;
  sun.position.set(cp.x + cx * SUN_DIST, cp.y + sy * SUN_DIST, cp.z);
  sun.lookAt(cp);
  moon.position.set(cp.x - cx * SUN_DIST, cp.y - sy * SUN_DIST, cp.z);
  moon.lookAt(cp);
  starGroup.position.copy(cp);
  starGroup.rotation.z = theta;
  starMat.opacity = sstep((-elev + 0.02) / 0.2) * 0.9;
}

// ---------- 挖掘裂纹覆盖层 ----------
const crackTex = makeCrackTextures();
const crackMat = new THREE.MeshBasicMaterial({ map: crackTex[0], transparent: true, depthWrite: false });
const crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.002, 1.002, 1.002), crackMat);
crackMesh.visible = false;
scene.add(crackMesh);

// ---------- 掉落物 / 物品栏 ----------
const drops = new Drops(scene, world);
const inventory = new Inventory(36);
const boats = new Boats(scene, world, (id, x, y, z, n) => drops.spawn(id, x, y, z, n));
if (save && save.boats) boats.load(save.boats);
// 读档：恢复物品栏
if (save && Array.isArray(save.inventory)) {
  for (let i = 0; i < inventory.slots.length && i < save.inventory.length; i++) {
    const s = save.inventory[i];
    if (!s || !Number.isFinite(s.id) || !(s.count > 0)) continue;
    const stack = itemStack(s.id, s.count, s.dur);
    if (stack.dur !== undefined && stack.dur <= 0) continue;
    inventory.slots[i] = stack;
  }
  inventory.normalize(); // 旧存档中可能把工具堆在一起
}
// 读档：恢复盔甲槽
if (save && Array.isArray(save.armor)) {
  for (let i = 0; i < inventory.armor.length && i < save.armor.length; i++) {
    const s = save.armor[i];
    if (!s || !Number.isFinite(s.id) || !(s.count > 0)) continue;
    if (!ITEMS[s.id] || !ITEMS[s.id].armor) continue;
    const stack = itemStack(s.id, 1, s.dur);
    if (stack.dur !== undefined && stack.dur <= 0) continue;
    inventory.armor[i] = stack;
  }
}
const invUI = new InventoryUI(inventory, {
  getSelected: () => player.slotIndex,
  getGameMode: () => player.gamemode,
  isNearFurnace: () => nearFurnace(),
  onClose: () => closeInventory(),
  onLeftover: (id, count) => drops.spawn(id, player.pos.x, player.pos.y + 1.2, player.pos.z, count),
});
const containerUI = new ContainerUI(inventory, {
  onClose: () => closeContainer(),
  onLeftover: (id, count) => drops.spawn(id, player.pos.x, player.pos.y + 1.2, player.pos.z, count),
});
const hand = new Hand(camera, renderer);
inventory.onChange = () => { invUI.refresh(); containerUI.refresh(); updateHotbar(); };
player.inventory = inventory;
/** 骨粉：催熟树苗/作物，或让草地长出花草 */
function applyBoneMeal(t) {
  const held = inventory.slots[player.slotIndex];
  if (!t || t.face[1] !== 1 || !held || held.id !== ITEM.BONE_MEAL) return false;
  const { x, y, z, id } = t;
  if (id === BLOCK.SAPLING) {
    // 原版：每次 45% 概率成长；空间不足时同样消耗骨粉
    if (Math.random() < 0.45) growTree(x, y, z);
  } else if (id === BLOCK.CROP1 || id === BLOCK.CROP2) {
    // 本作作物只有 3 个阶段：骨粉必定推进一级
    world.setBlock(x, y, z, id === BLOCK.CROP1 ? BLOCK.CROP2 : BLOCK.CROP3);
  } else if (id === BLOCK.GRASS) {
    if (world.getBlock(x, y + 1, z) !== BLOCK.AIR) return false;
    const r = Math.random();
    const p = r < 0.95 ? BLOCK.TALL_GRASS : (r < 0.99 ? BLOCK.FLOWER_YELLOW : BLOCK.FLOWER_RED);
    world.setBlock(x, y + 1, z, p);
  } else {
    return false;
  }
  held.count--;
  if (held.count <= 0) inventory.slots[player.slotIndex] = null;
  inventory.emitChange();
  return true;
}
/** 开关门：上下两格同步状态 */
function toggleDoor(t) {
  const { x, y, z } = t;
  let meta = world.getMeta(x, y, z);
  const upper = !!(meta & 8);
  meta ^= 4;
  world.setMeta(x, y, z, meta);
  const oy = y + (upper ? -1 : 1);
  const doorId = world.getBlock(x, y, z);
  if (world.getBlock(x, oy, z) === doorId) {
    world.setMeta(x, oy, z, upper ? (meta & ~8) : (meta | 8));
  }
}

player.onUse = (t) => {
  const held = inventory.slots[player.slotIndex];
  if (held && held.id === ITEM.BONE_MEAL && applyBoneMeal(t)) return true;
  if (!t) return false;
  if (t.id === BLOCK.CRAFTING_TABLE) {
    openCraftingTable();
    return true;
  }
  const tdef = BLOCKS[t.id];
  if (tdef && tdef.shape === 'door') { toggleDoor(t); return true; }
  if (tdef && (tdef.shape === 'trapdoor' || tdef.shape === 'fenceGate')) {
    world.setMeta(t.x, t.y, t.z, world.getMeta(t.x, t.y, t.z) ^ 4);
    return true;
  }
  if (t.id === BLOCK.SIGN) {
    openSign(t);
    return true;
  }
  if (t.id === BLOCK.CHEST || t.id === BLOCK.BARREL) {
    openContainer(t);
    return true;
  }
  return false;
};
player.onPlaced = (x, y, z, id) => {
  if (id === BLOCK.SIGN) openSign({ x, y, z });
};

// ---------- 船：右键上/下船与放置，左键收起 ----------
const _boatLook = new THREE.Vector3();
player.onRightClick = (t) => {
  if (player.vehicle) { boats.dismount(player); return true; }
  if (boats.mountCooldown > 0) return false;
  const b = boats.raycast(camera, 5);
  if (b) return boats.mount(b, player);

  const held = inventory.slots[player.slotIndex];
  if (!held || held.id !== ITEM.BOAT) return false;
  // 先沿视线寻找水面（水方块上方为空），避免深海够不到海底
  let waterX = null, waterY = 0, waterZ = 0;
  camera.getWorldDirection(_boatLook);
  const o = camera.position;
  for (let d = 0.4; d <= 5; d += 0.15) {
    const wx = Math.floor(o.x + _boatLook.x * d);
    const wy = Math.floor(o.y + _boatLook.y * d);
    const wz = Math.floor(o.z + _boatLook.z * d);
    const id = world.getBlock(wx, wy, wz);
    if (id === BLOCK.WATER) {
      if (world.getBlock(wx, wy + 1, wz) === BLOCK.AIR) {
        waterX = wx; waterY = wy; waterZ = wz;
        break;
      }
    } else if (id !== BLOCK.AIR) {
      break;
    }
  }
  if (waterX === null) {
    // 目标方块上方是水（浅水区）
    if (!t) return false;
    if (world.getBlock(t.x, t.y + 1, t.z) !== BLOCK.WATER) return false;
    waterX = t.x; waterY = t.y + 1; waterZ = t.z;
  }
  // 找到这一列的水面
  let wy = waterY;
  while (wy < HEIGHT - 1 && world.getBlock(waterX, wy, waterZ) === BLOCK.WATER) wy++;
  if (world.getBlock(waterX, wy, waterZ) !== BLOCK.AIR) return false;
  const top = wy - 1;
  const surface = top + (waterHeightAt(world, waterX, top, waterZ) ?? 1);
  boats.place(waterX + 0.5, surface, waterZ + 0.5, player.yaw);
  if (player.gamemode !== 'creative') {
    held.count--;
    if (held.count <= 0) inventory.slots[player.slotIndex] = null;
    inventory.emitChange();
  }
  return true;
};
player.onLeftClick = () => {
  if (player.vehicle) return false;
  const b = boats.raycast(camera, 5);
  return b ? boats.breakBoat(b) : false;
};
player.onVehicleTick = (dt) => boats.updateRidden(dt, player);
/** 掷出掉落数量：带 dropBonus 的矿石按概率多掉，其余固定 1 个 */
function rollDropCount(def) {
  if (def.dropBonus) {
    const r = Math.random();
    let acc = 0;
    for (const [count, chance] of def.dropBonus) {
      acc += chance;
      if (r < acc) return count;
    }
  }
  return 1;
}
player.onBreak = (x, y, z, id, harvest) => {
  const creative = player.gamemode === 'creative';
  // 门（木门 / 铁门）：上下两格一起移除，只掉一扇门
  if (BLOCKS[id] && BLOCKS[id].shape === 'door') {
    if (world.getBlock(x, y - 1, z) === id) world.setBlock(x, y - 1, z, BLOCK.AIR);
    if (world.getBlock(x, y + 1, z) === id) world.setBlock(x, y + 1, z, BLOCK.AIR);
    if (!creative && harvest !== false) drops.spawn(id, x + 0.5, y + 0.3, z + 0.5, 1);
    return;
  }
  // 箱子/木桶：先把内容物撒出来（创造模式也掉内容物），再走正常掉落
  if (id === BLOCK.CHEST || id === BLOCK.BARREL) {
    const arr = world.takeContainer(x, y, z);
    if (arr) {
      for (const s of arr) {
        if (!s || s.count <= 0) continue;
        drops.spawn(s.id, x + 0.5, y + 0.5, z + 0.5, s.count);
      }
    }
    if (creative) return;
  }
  // 告示牌：移除文字与 3D 文字牌
  if (id === BLOCK.SIGN) {
    world.takeSign(x, y, z);
    removeSignMesh(x, y, z);
    if (creative) return;
  }
  if (creative) return; // 创造模式破坏方块不掉落物品
  // 树叶：几率掉树苗
  if (id === BLOCK.LEAVES) {
    if (Math.random() < SAPLING_DROP_CHANCE) drops.spawn(BLOCK.SAPLING, x + 0.5, y + 0.3, z + 0.5, 1);
    return;
  }
  // 杂草：几率掉麦种
  if (id === BLOCK.TALL_GRASS) {
    if (Math.random() < 0.6) drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    return;
  }
  // 作物掉落
  if (id >= BLOCK.CROP1 && id <= BLOCK.CROP3) {
    if (id === BLOCK.CROP3) {
      drops.spawn(ITEM.WHEAT, x + 0.5, y + 0.3, z + 0.5, 1); // 小麦
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, Math.random() < 0.5 ? 2 : 1); // 麦种
    } else {
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    }
    return;
  }
  if (harvest === false) return; // 工具等级不够：无掉落
  const def = BLOCKS[id];
  const dropId = def.drop === undefined ? id : def.drop;
  if (dropId) drops.spawn(dropId, x + 0.5, y + 0.3, z + 0.5, rollDropCount(def));
  // 草方块有几率掉麦种
  if (id === BLOCK.GRASS && Math.random() < 0.2) {
    drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
  }
};

// ---------- 生物 ----------
const mobs = new Mobs(scene, world);
mobs.onDrops = (id, count, x, y, z) => drops.spawn(id, x, y, z, count);
player.mobs = mobs;
if (settings.mobSpawn) mobs.initialSpawn(player);

// ---------- 沙子坠落 / 水流扩散（世界更新钩子） ----------
/** 水冲走植物 / 火把时的掉落 */
function washAwayLoot(x, y, z, id) {
  if (id === BLOCK.TALL_GRASS) {
    if (Math.random() < 0.6) drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    return;
  }
  if (id >= BLOCK.CROP1 && id <= BLOCK.CROP3) {
    if (id === BLOCK.CROP3) {
      drops.spawn(ITEM.WHEAT, x + 0.5, y + 0.3, z + 0.5, 1);
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, Math.random() < 0.5 ? 2 : 1);
    } else {
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    }
    return;
  }
  const def = BLOCKS[id];
  if (!def) return;
  const dropId = def.drop === undefined ? id : def.drop;
  if (dropId) drops.spawn(dropId, x + 0.5, y + 0.3, z + 0.5, rollDropCount(def));
}

const water = new WaterSim(world, { onWash: washAwayLoot });

world.onSetBlock = (x, y, z, id, old) => {
  // 水流等级/扩散（含冲走植物、瀑布、无限水源）
  water.onBlockChange(x, y, z, id, old);
  if (id === BLOCK.AIR) {
    // 上方作物失去支撑 → 连带破坏
    const above = world.getBlock(x, y + 1, z);
    if (above >= BLOCK.CROP1 && above <= BLOCK.CROP3) {
      world.setBlock(x, y + 1, z, BLOCK.AIR);
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 1.3, z + 0.5, 1);
    }
    // 火把失去下方支撑 → 掉落
    if (world.getBlock(x, y + 1, z) === BLOCK.TORCH) {
      world.setBlock(x, y + 1, z, BLOCK.AIR);
      drops.spawn(BLOCK.TORCH, x + 0.5, y + 1.3, z + 0.5, 1);
    }
    // 上方沙子坠落（递归连锁整列）
    if (world.getBlock(x, y + 1, z) === BLOCK.SAND) {
      world.setBlock(x, y + 1, z, BLOCK.AIR);
      drops.spawnFalling(BLOCK.SAND, x, y + 1, z);
    }
  } else if (id === BLOCK.SAND) {
    // 放置的沙子悬空 → 立即下落
    if (!BLOCKS[world.getBlock(x, y - 1, z)].solid) {
      world.setBlock(x, y, z, BLOCK.AIR);
      drops.spawnFalling(BLOCK.SAND, x, y, z);
    }
  }
  // 作物/树苗的生长由随机刻驱动，不再按放置时间排队
};

function processWaterQueue(now) {
  water.process(now);
}

// ---------- 随机刻（原版风格：作物 / 树苗生长） ----------
// 原版 Java：每个 16×16×16 的 section 每 tick 抽 random_tick_speed 次（默认 3），
// 只处理含可随机刻方块的 section；固定 20 TPS 运行，不受帧率影响。
const RANDOM_TICK_SPEED = 3;
const TICK_INTERVAL = 1 / 20;
const MAX_CATCHUP_TICKS = 4; // 掉帧时最多补 4 tick，避免卡顿后集中生长
const LEAF_DECAY_DISTANCE = 6; // 原版 Java：树叶距原木最多 6 格（可穿过树叶连接）
const SAPLING_DROP_CHANCE = 0.15; // 破坏/自然凋零掉树苗概率（自然凋零原先只有 5%，体感几乎不掉）
const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
let randomTickAccum = 0;
let randomTickCount = 0; // 调试用：累计随机刻抽取次数

/** 树叶是否仍通过其他树叶连接到原木（6 格内） */
function leafConnectedToLog(x, y, z) {
  const seen = new Set([x + ',' + y + ',' + z]);
  const queue = [[x, y, z, 0]];
  for (let head = 0; head < queue.length; head++) {
    const [cx, cy, cz, d] = queue[head];
    if (d >= LEAF_DECAY_DISTANCE) continue;
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = cx + dx, ny = cy + dy, nz = cz + dz;
      const k = nx + ',' + ny + ',' + nz;
      if (seen.has(k)) continue;
      seen.add(k);
      const nid = world.getBlock(nx, ny, nz);
      if (nid === BLOCK.LOG) return true;
      if (nid === BLOCK.LEAVES) queue.push([nx, ny, nz, d + 1]);
    }
  }
  return false;
}

function randomTick(x, y, z, id, force = false) {
  if (id === BLOCK.CROP1) world.setBlock(x, y, z, BLOCK.CROP2);
  else if (id === BLOCK.CROP2) world.setBlock(x, y, z, BLOCK.CROP3);
  else if (id === BLOCK.SAPLING && (force || Math.random() < 0.5)) growTree(x, y, z);
  else if (id === BLOCK.LEAVES) {
    // 原版：树叶随机刻时若 6 格内没有原木（可穿过树叶）就凋零
    if (world.persistentLeaves.has(x + ',' + y + ',' + z)) return;
    if (leafConnectedToLog(x, y, z)) return;
    world.setBlock(x, y, z, BLOCK.AIR);
    if (Math.random() < SAPLING_DROP_CHANCE) {
      drops.spawn(BLOCK.SAPLING, x + 0.5, y + 0.3, z + 0.5, 1);
    }
  }
  // 树苗被障碍挡住时 growTree 返回 false，下一次随机刻会再试
}
/** 执行一个游戏 tick 的随机刻 */
function randomTickPass() {
  // 快照：树苗长树可能跨区块放置方块，避免边遍历边改 Map
  const chunks = [...world.chunks.values()];
  for (const c of chunks) {
    if (!c.meshed) continue; // 只处理当前加载的区块
    const counts = c.rtCounts;
    for (let sec = 0; sec < counts.length; sec++) {
      if (!counts[sec]) continue; // 原版：section 内没有可随机刻方块则跳过
      const y0 = sec << 4;
      for (let i = 0; i < RANDOM_TICK_SPEED; i++) {
        const lx = (Math.random() * CHUNK) | 0;
        const ly = y0 + ((Math.random() * CHUNK) | 0);
        const lz = (Math.random() * CHUNK) | 0;
        const id = c.data[(ly * CHUNK + lz) * CHUNK + lx];
        randomTickCount++;
        if (isRandomTickable(id)) {
          randomTick(c.cx * CHUNK + lx, ly, c.cz * CHUNK + lz, id);
        }
      }
    }
  }
}
/** 按真实时间累计，固定 20 TPS 执行随机刻 */
function processRandomTicks(dt) {
  randomTickAccum = Math.min(randomTickAccum + dt, TICK_INTERVAL * MAX_CATCHUP_TICKS);
  while (randomTickAccum >= TICK_INTERVAL) {
    randomTickAccum -= TICK_INTERVAL;
    randomTickPass();
  }
}
/** 调试：把所有已加载区块中的作物/树苗各推进一次 */
function pumpGrowthEverywhere() {
  for (const c of world.chunks.values()) {
    for (let y = 0; y < HEIGHT; y++) {
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const id = c.data[(y * 16 + z) * 16 + x];
          if (id !== BLOCK.LEAVES && isRandomTickable(id)) {
            randomTick(c.cx * 16 + x, y, c.cz * 16 + z, id, true);
          }
        }
      }
    }
  }
}

/** 树苗长成橡树：先校验整棵树的空间，有障碍/邻树树冠则生长失败 */
function growTree(x, y, z) {
  if (world.getBlock(x, y, z) !== BLOCK.SAPLING) return false;
  const ground = world.getBlock(x, y - 1, z);
  if (ground !== BLOCK.GRASS && ground !== BLOCK.DIRT) return false;
  const t = 4 + ((Math.random() * 3) | 0);
  if (y + t + 1 >= 64) return false;

  // 收集整棵树要占据的格子
  const cells = [];
  for (let dy = 0; dy < t; dy++) cells.push([x, y + dy, z, BLOCK.LOG]);
  for (let ly = y + t - 2; ly <= y + t - 1; ly++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (Math.abs(dx) === 2 && Math.abs(dz) === 2 && Math.random() < 0.5) continue;
        cells.push([x + dx, ly, z + dz, BLOCK.LEAVES]);
      }
    }
  }
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++) cells.push([x + dx, y + t, z + dz, BLOCK.LEAVES]);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
    cells.push([x + dx, y + t + 1, z + dz, BLOCK.LEAVES]);

  // 空间校验：除树苗自身外必须全是空气；已有树叶也算障碍，避免两棵树互相嵌套
  for (const [wx, wy, wz] of cells) {
    if (wy < 0 || wy >= 64) return false;
    const cur = world.getBlock(wx, wy, wz);
    const self = wx === x && wy === y && wz === z;
    if (cur !== BLOCK.AIR && !(self && cur === BLOCK.SAPLING)) return false;
  }
  for (const [wx, wy, wz, id] of cells) world.setBlock(wx, wy, wz, id);
  return true;
}

// ---------- 熔炉附近判定（熔炼配方条件） ----------
function nearFurnace() {
  const px = Math.floor(player.pos.x), py = Math.floor(player.pos.y + 1), pz = Math.floor(player.pos.z);
  for (let dx = -4; dx <= 4; dx++)
    for (let dy = -4; dy <= 4; dy++)
      for (let dz = -4; dz <= 4; dz++)
        if (world.getBlock(px + dx, py + dy, pz + dz) === BLOCK.FURNACE) return true;
  return false;
}

// ---------- 水下视效 ----------
let underwater = false;
const waterOverlay = document.getElementById('waterOverlay');
const underwaterFlag = () => underwater;
function updateUnderwaterFrame() {
  const cp = camera.position;
  const bx = Math.floor(cp.x), by = Math.floor(cp.y), bz = Math.floor(cp.z);
  const wh = waterHeightAt(world, bx, by, bz);
  const eyeIn = wh !== null && cp.y < by + wh;
  if (eyeIn !== underwater) {
    underwater = eyeIn;
    waterOverlay.classList.toggle('hidden', !underwater);
    if (underwater) {
      scene.fog.near = 0.5;
      scene.fog.far = 14;
    } else {
      scene.fog.near = fogNearNow;
      scene.fog.far = fogFarNow;
    }
  }
  if (underwater) scene.fog.color.set(0x1a4d9e); // 覆盖昼夜天色
}

// ---------- 自动存档 ----------
/** 存档用物品栏快照：把合成栏 / 光标上的物品并入空位，避免开着物品栏刷新时丢物品 */
function inventorySnapshot() {
  const snap = inventory.slots.map(s => s ? itemStack(s.id, s.count, s.dur) : null);
  for (const s of [...invUI.craft, invUI.held, containerUI.held]) {
    if (!s || s.count <= 0) continue;
    const limit = maxStackSize(s.id);
    let n = s.count;
    if (limit > 1) {
      for (const t of snap) {
        if (n <= 0) break;
        if (t && t.id === s.id && t.count < limit) {
          const k = Math.min(limit - t.count, n);
          t.count += k; n -= k;
        }
      }
    }
    for (let i = 0; i < snap.length && n > 0; i++) {
      if (!snap[i]) {
        const k = Math.min(limit, n);
        snap[i] = itemStack(s.id, k, s.dur);
        n -= k;
      }
    }
  }
  return snap;
}

function saveGame() {
  writeSave({
    v: 1,
    seed,
    time: timeOfDay,
    player: {
      x: player.pos.x, y: player.pos.y, z: player.pos.z,
      yaw: player.yaw, pitch: player.pitch, hp: player.hp, air: player.air,
      gamemode: player.gamemode,
    },
    inventory: inventorySnapshot(),
    armor: inventory.armor.map(s => s ? itemStack(s.id, 1, s.dur) : null),
    settings,
    edits: world.serializeEdits(),
    meta: world.serializeMeta(),
    containers: world.serializeContainers(),
    signs: world.serializeSigns(),
    boats: boats.serialize(),
    persistentLeaves: world.serializePersistentLeaves(),
  });
}
setInterval(saveGame, 30000); // 每30秒自动存档
window.addEventListener('beforeunload', saveGame);          // 关闭/刷新前
document.addEventListener('visibilitychange', () => {       // 切到后台时
  if (document.hidden) saveGame();
});

// ---------- HUD ----------
const uiRoot = document.getElementById('ui');
const info = document.getElementById('info');
const blockName = document.getElementById('blockName');
const hotbarEl = document.getElementById('hotbar');
const overlay = document.getElementById('overlay');
const startBtn = document.getElementById('startBtn');
const lockHint = document.getElementById('lockHint');

const EMPTY_PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const slots = [], slotImgs = [], slotCnts = [], slotDurs = [], slotDurBars = [];
for (let i = 0; i < 9; i++) {
  const slot = document.createElement('div');
  slot.className = 'slot';
  const num = document.createElement('span');
  num.className = 'num';
  num.textContent = i + 1;
  const img = new Image();
  img.draggable = false;
  const cnt = document.createElement('span');
  cnt.className = 'cnt';
  const dur = document.createElement('div');
  dur.className = 'dur';
  const durBar = document.createElement('i');
  dur.appendChild(durBar);
  slot.append(num, img, cnt, dur);
  hotbarEl.appendChild(slot);
  slots.push(slot);
  slotImgs.push(img);
  slotCnts.push(cnt);
  slotDurs.push(dur);
  slotDurBars.push(durBar);
}
function updateHotbar() {
  for (let i = 0; i < 9; i++) {
    const s = inventory.slots[i];
    slots[i].classList.toggle('empty', !s);
    slotImgs[i].src = s ? thumbURL(s.id) : EMPTY_PNG;
    slotCnts[i].textContent = s && s.count > 1 && player.gamemode !== 'creative' ? s.count : '';
    const max = s ? toolDurability(s.id) : 0;
    if (max) {
      const dur = Number.isFinite(s.dur) ? s.dur : max;
      const ratio = Math.max(0, Math.min(1, dur / max));
      slotDurs[i].style.display = 'block';
      slotDurBars[i].style.width = (ratio * 100).toFixed(1) + '%';
      slotDurBars[i].classList.toggle('low', ratio <= 0.2);
    } else {
      slotDurs[i].style.display = 'none';
    }
  }
  const s = inventory.slots[player.slotIndex];
  blockName.textContent = s ? nameOf(s.id) : '空手';
  hand.setItem(s ? s.id : null);
}
function selectSlot(i) {
  player.slotIndex = ((i % 9) + 9) % 9;
  slots.forEach((el, j) => el.classList.toggle('sel', j === player.slotIndex));
  updateHotbar();
}
updateHotbar();
// 有存档时在开始界面提示
if (save) {
  overlay.querySelector('.sub').textContent = '存档已加载 · 继续你的世界';
}

// ---------- 生命值 UI（像素红心） ----------
const heartsCv = document.getElementById('hearts');
const hctx = heartsCv.getContext('2d');
const HEART_PATTERN = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
function drawHearts() {
  hctx.clearRect(0, 0, 160, 12);
  for (let i = 0; i < 10; i++) {
    const v = player.hp - i * 2; // 2=满 1=半 <=0 空
    for (let y = 0; y < 6; y++)
      for (let x = 0; x < 7; x++) {
        if (HEART_PATTERN[y][x] !== 'X') continue;
        let col = '#3a2727'; // 空心
        if (v >= 2) col = '#e73c3c';
        else if (v === 1 && x < 4) col = '#e73c3c'; // 半心：左半红
        hctx.fillStyle = col;
        hctx.fillRect(i * 16 + x * 2, y * 2, 2, 2);
      }
  }
}
drawHearts();
player.onHpChange = drawHearts;

// ---------- 氧气泡 UI（水下 15 秒，之后每秒 2 点溺水伤害） ----------
const bubblesCv = document.getElementById('bubbles');
const bctx = bubblesCv.getContext('2d');
const BUBBLE_PATTERN = ['.XXX.', 'XXXXX', 'XXXXX', '.XXX.'];
function drawAir() {
  bctx.clearRect(0, 0, 160, 12);
  if (!player.eyeInWater && player.air >= player.airMax - 0.01) return;
  const filled = Math.ceil((player.air / player.airMax) * 10);
  for (let i = 0; i < 10; i++) {
    const on = i < filled;
    for (let y = 0; y < BUBBLE_PATTERN.length; y++) {
      for (let x = 0; x < BUBBLE_PATTERN[y].length; x++) {
        if (BUBBLE_PATTERN[y][x] !== 'X') continue;
        bctx.fillStyle = on ? (y === 0 ? '#d8f4ff' : '#65c8ff') : '#243747';
        bctx.fillRect(i * 16 + 4 + x * 2, y * 2 + 2, 2, 2);
      }
    }
  }
}

// ---------- 游戏模式：HUD 适配与切换 ----------
const modeToastEl = document.getElementById('modeToast');
let modeToastTimer = null;
function showModeToast(text) {
  if (!modeToastEl) return;
  modeToastEl.textContent = text;
  modeToastEl.classList.remove('hidden');
  clearTimeout(modeToastTimer);
  modeToastTimer = setTimeout(() => modeToastEl.classList.add('hidden'), 1600);
}

function applyGameModeUI() {
  const mode = player.gamemode;
  uiRoot.classList.toggle('mode-creative', mode === 'creative');
  uiRoot.classList.toggle('mode-spectator', mode === 'spectator');
  const modeEl = document.getElementById('modeVal');
  if (modeEl) modeEl.textContent = GAME_MODE_NAMES[mode];
  if (player.vehicle && mode === 'spectator') boats.dismount(player);
  updateHotbar();
  invUI.refresh();
  drawHearts();
  drawAir();
}

/** 切换模式并同步 HUD / 菜单 / 存档状态 */
function setGameMode(mode, { toast = true } = {}) {
  const prev = player.setGameMode(mode);
  if (prev === false) return false;
  if (mode === 'spectator' && player.vehicle) boats.dismount(player);
  // 离开旁观模式时若卡在方块内部，向上找安全位置
  if (prev === 'spectator' && mode !== 'spectator') player.ensureSafePosition();
  applyGameModeUI();
  refreshMenuUI();
  if (toast) showModeToast(`游戏模式：${GAME_MODE_NAMES[mode]}`);
  return true;
}

// 受伤红闪
const hurtEl = document.getElementById('hurtFlash');
let hurtTimer = null;
function hurtFlash() {
  hurtEl.style.transition = 'none';
  hurtEl.style.opacity = '0.45';
  clearTimeout(hurtTimer);
  hurtTimer = setTimeout(() => {
    hurtEl.style.transition = 'opacity 0.5s';
    hurtEl.style.opacity = '0';
  }, 60);
}
player.onDamaged = hurtFlash;

// 死亡：掉落全部物品 → 重生
const deathEl = document.getElementById('deathMsg');
player.onDeath = () => {
  if (player.vehicle) boats.dismount(player);
  for (const s of inventory.slots) {
    if (s) drops.spawn(s.id, player.pos.x, player.pos.y + 1, player.pos.z, s.count);
  }
  for (const s of inventory.armor) {
    if (s) drops.spawn(s.id, player.pos.x, player.pos.y + 1, player.pos.z, 1);
  }
  inventory.clear();
  inventory.armor.fill(null);
  player.hp = 20;
  player.air = player.airMax;
  player.drownTimer = 0;
  player.eyeInWater = false;
  player.pos.copy(spawn);
  player.vel.set(0, 0, 0);
  player.invuln = 1.5;
  drawHearts();
  drawAir();
  deathEl.classList.remove('hidden');
  setTimeout(() => deathEl.classList.add('hidden'), 2500);
};

// ---------- 游戏状态机：menu / playing / paused(Esc菜单) / inventory ----------
let gameState = 'menu';
let fallback = false;   // 自由光标模式
let everLocked = false; // 是否成功用过指针锁定

function enterGame() {
  gameState = 'playing';
  player.enabled = true;
  overlay.classList.add('hidden');
  uiRoot.classList.remove('hidden');
}
function openMenu() {
  gameState = 'paused';
  player.enabled = false;
  player.clearInput();
  refreshMenuUI();
  menuScreen.classList.remove('hidden');
}
function closeMenu() {
  menuScreen.classList.add('hidden');
  gameState = 'playing';
  player.enabled = true;
  if (!fallback) {
    // 个别环境会同步抛错或返回被拒绝的 Promise，均需吞掉
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* 指针锁定失败时仍可自由光标游玩 */ }
  }
}
function openInventory() {
  if (player.gamemode === 'spectator') return;
  gameState = 'inventory';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  invUI.open('inventory');
}
function openCraftingTable() {
  if (player.gamemode === 'spectator') return;
  gameState = 'inventory';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  invUI.open('table');
}
function closeInventory() {
  invUI.close();
  gameState = 'playing';
  player.enabled = true;
  overlay.classList.add('hidden');
  uiRoot.classList.remove('hidden');
  if (!fallback) {
    // 个别环境会同步抛错或返回被拒绝的 Promise，均需吞掉
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* 指针锁定失败时仍可自由光标游玩 */ }
  }
}
function openContainer(t) {
  if (player.gamemode === 'spectator') return;
  const arr = world.getContainer(t.x, t.y, t.z, true);
  const pair = getChestPair(world, t.x, t.y, t.z);
  let arrs = [arr];
  let title = BLOCKS[t.id].name;
  if (pair) {
    const partner = world.getContainer(pair.x, pair.y, pair.z, true);
    // 按世界坐标从左到右排列，保证从任意一侧打开时 54 格顺序一致
    const selfIsLow = pair.dx > 0 || pair.dz > 0;
    arrs = selfIsLow ? [arr, partner] : [partner, arr];
    title = '大箱子';
  }
  gameState = 'container';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  containerUI.open(arrs, title);
}
function closeContainer() {
  containerUI.close();
  gameState = 'playing';
  player.enabled = true;
  overlay.classList.add('hidden');
  uiRoot.classList.remove('hidden');
  if (!fallback) {
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* ignore */ }
  }
}

// ---------- 告示牌：文字编辑 + 3D 文字牌 ----------
const signScreen = document.getElementById('signScreen');
const signInputs = [0, 1, 2, 3].map(i => document.getElementById('signL' + i));
let signTarget = null;
const signMeshes = new Map(); // "x,y,z" -> { group, material, geometry }
const signGroup = new THREE.Group();
signGroup.renderOrder = 2;
scene.add(signGroup);

/** 把四行文字画到画布，生成告示牌贴图 */
function makeSignTexture(text) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 256, 128);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = text.split('\n').slice(0, 4);
  lines.forEach((line, i) => {
    if (!line) return;
    let size = 25;
    ctx.font = `bold ${size}px "Microsoft YaHei", Consolas, monospace`;
    const w = ctx.measureText(line).width;
    if (w > 238) {
      size = Math.max(11, Math.floor(size * 238 / w));
      ctx.font = `bold ${size}px "Microsoft YaHei", Consolas, monospace`;
    }
    ctx.fillStyle = 'rgba(35, 23, 9, 0.92)';
    ctx.fillText(line, 128, 20 + i * 30);
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function removeSignMesh(x, y, z) {
  const k = x + ',' + y + ',' + z;
  const e = signMeshes.get(k);
  if (!e) return;
  signGroup.remove(e.group);
  if (e.material.map) e.material.map.dispose();
  e.material.dispose();
  e.geometry.dispose();
  signMeshes.delete(k);
}

function refreshSignMesh(x, y, z) {
  removeSignMesh(x, y, z);
  if (world.getBlock(x, y, z) !== BLOCK.SIGN) return;
  const text = world.getSign(x, y, z);
  if (!text) return;
  const tex = makeSignTexture(text);
  const geo = new THREE.PlaneGeometry(0.82, 0.41);
  const mat = new THREE.MeshBasicMaterial({
    map: tex, transparent: true, depthWrite: false, side: THREE.FrontSide,
  });
  const g = new THREE.Group();
  const front = new THREE.Mesh(geo, mat);
  front.position.set(0, 0, -0.07);
  front.rotation.y = Math.PI;
  const back = new THREE.Mesh(geo, mat);
  back.position.set(0, 0, 0.07);
  g.add(front, back);
  g.position.set(x + 0.5, y + 0.6875, z + 0.5);
  g.rotation.y = -(world.getMeta(x, y, z) & 3) * Math.PI / 2;
  signGroup.add(g);
  signMeshes.set(x + ',' + y + ',' + z, { group: g, material: mat, geometry: geo });
}

function openSign(t) {
  if (!t || player.gamemode === 'spectator') return;
  signTarget = { x: t.x, y: t.y, z: t.z };
  const lines = (world.getSign(t.x, t.y, t.z) || '').split('\n');
  signInputs.forEach((inp, i) => { inp.value = lines[i] || ''; });
  gameState = 'sign';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  signScreen.classList.remove('hidden');
  setTimeout(() => { signInputs[0].focus(); signInputs[0].select(); }, 30);
}

function closeSign(commit) {
  if (signTarget) {
    if (commit) {
      const text = signInputs.map(inp => inp.value.trim()).join('\n').replace(/\n+$/, '');
      world.setSign(signTarget.x, signTarget.y, signTarget.z, text);
      refreshSignMesh(signTarget.x, signTarget.y, signTarget.z);
    }
    signTarget = null;
  }
  signScreen.classList.add('hidden');
  gameState = 'playing';
  player.enabled = true;
  uiRoot.classList.remove('hidden');
  if (!fallback) {
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* ignore */ }
  }
}

for (const inp of signInputs) {
  inp.addEventListener('keydown', (e) => {
    if (e.code === 'Enter') { e.preventDefault(); e.stopPropagation(); closeSign(true); }
    else if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSign(false); }
  });
}
document.getElementById('signDone').addEventListener('click', () => closeSign(true));
document.getElementById('signCancel').addEventListener('click', () => closeSign(false));

overlay.addEventListener('click', () => canvas.requestPointerLock());
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) {
    everLocked = true;
    enterGame();
  } else if (gameState === 'playing') {
    openMenu(); // Esc 退出锁定 = 打开设置菜单
  }
});
// 指针锁定被拒绝（嵌入式浏览器/受限环境）→ 降级为自由光标模式
document.addEventListener('pointerlockerror', () => {
  if (!everLocked) {
    fallback = true;
    lockHint.textContent = '';
    enterGame();
  } else {
    lockHint.textContent = '指针锁定被暂时拒绝，请等待 1 秒后再点击';
  }
});

// ---------- Esc 设置菜单 ----------
const menuScreen = document.getElementById('menuScreen');
const $id = (id) => document.getElementById(id);
const btnResume = $id('btnResume');
const btnMapToggle = $id('btnMapToggle');
const btnMapZoom = $id('btnMapZoom');
const btnMapMobs = $id('btnMapMobs');
const fovRange = $id('fovRange'), fovVal = $id('fovVal');
const rdRange = $id('rdRange'), rdVal = $id('rdVal');
const senRange = $id('senRange'), senVal = $id('senVal');
const btnSmoothLight = $id('btnSmoothLight');
const brightRange = $id('brightRange'), brightVal = $id('brightVal');
const btnMobSpawn = $id('btnMobSpawn');
const btnSaveGame = $id('btnSave');
const btnFull = $id('btnFull');
const btnNewWorld = $id('btnNewWorld');
const menuInfo = $id('menuInfo');
const btnModeSurvival = $id('btnModeSurvival');
const btnModeCreative = $id('btnModeCreative');
const btnModeSpectator = $id('btnModeSpectator');
const modeVal = $id('modeVal');

function refreshMenuUI() {
  btnMapToggle.textContent = settings.minimap ? '开' : '关';
  btnMapZoom.textContent = settings.mapZoom + '×';
  btnMapMobs.textContent = settings.mapMarkers ? '开' : '关';
  fovRange.value = settings.fov;
  fovVal.textContent = settings.fov;
  rdRange.value = settings.renderDist;
  rdVal.textContent = settings.renderDist;
  senRange.value = Math.round(settings.sensitivity * 100);
  senVal.textContent = Math.round(settings.sensitivity * 100) + '%';
  btnSmoothLight.textContent = settings.smoothLighting ? '开' : '关';
  brightRange.value = Math.round(settings.brightness * 100);
  brightVal.textContent = Math.round(settings.brightness * 100);
  btnMobSpawn.textContent = settings.mobSpawn ? '开' : '关';
  if (modeVal) modeVal.textContent = GAME_MODE_NAMES[player.gamemode];
  btnModeSurvival.classList.toggle('active', player.gamemode === 'survival');
  btnModeCreative.classList.toggle('active', player.gamemode === 'creative');
  btnModeSpectator.classList.toggle('active', player.gamemode === 'spectator');
  menuInfo.textContent =
    `种子 ${seed} · 模式 ${GAME_MODE_NAMES[player.gamemode]} · 坐标 ${player.pos.x.toFixed(0)}, ${player.pos.y.toFixed(0)}, ${player.pos.z.toFixed(0)}`;
}

btnResume.addEventListener('click', closeMenu);
btnModeSurvival.addEventListener('click', () => setGameMode('survival'));
btnModeCreative.addEventListener('click', () => setGameMode('creative'));
btnModeSpectator.addEventListener('click', () => setGameMode('spectator'));
btnMapToggle.addEventListener('click', () => {
  settings.minimap = !settings.minimap;
  applySettings();
  refreshMenuUI();
});
btnMapZoom.addEventListener('click', () => {
  settings.mapZoom = settings.mapZoom >= 3 ? 1 : settings.mapZoom + 1;
  renderMiniMap();
  refreshMenuUI();
});
btnMapMobs.addEventListener('click', () => {
  settings.mapMarkers = !settings.mapMarkers;
  refreshMenuUI();
});
btnMobSpawn.addEventListener('click', () => {
  settings.mobSpawn = !settings.mobSpawn;
  applySettings();
  refreshMenuUI();
});
fovRange.addEventListener('input', () => {
  settings.fov = +fovRange.value;
  applySettings();
  fovVal.textContent = settings.fov;
});
rdRange.addEventListener('input', () => {
  settings.renderDist = +rdRange.value;
  applySettings();
  rdVal.textContent = settings.renderDist;
});
senRange.addEventListener('input', () => {
  settings.sensitivity = +senRange.value / 100;
  applySettings();
  senVal.textContent = senRange.value + '%';
});
btnSmoothLight.addEventListener('click', () => {
  settings.smoothLighting = !settings.smoothLighting;
  applySettings();
  refreshMenuUI();
});
brightRange.addEventListener('input', () => {
  settings.brightness = +brightRange.value / 100;
  applySettings();
  brightVal.textContent = brightRange.value;
});
btnSaveGame.addEventListener('click', () => {
  saveGame();
  btnSaveGame.textContent = '已保存 ✓';
  setTimeout(() => { btnSaveGame.textContent = '立即保存'; }, 1200);
});
btnFull.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
});
let newWorldArmed = false;
btnNewWorld.addEventListener('click', () => {
  if (!newWorldArmed) {
    newWorldArmed = true;
    btnNewWorld.textContent = '再点一次确认清除！';
    setTimeout(() => { newWorldArmed = false; btnNewWorld.textContent = '清除存档，开新世界'; }, 3000);
    return;
  }
  clearSave();
  location.href = location.pathname + '?new=1';
});

// ---------- 应用设置 ----------
function applySettings() {
  camera.fov = settings.fov;
  camera.updateProjectionMatrix();
  world.renderDist = settings.renderDist;
  player.sensitivity = settings.sensitivity;
  mobs.spawning = settings.mobSpawn;
  if (!settings.mobSpawn) mobs.clear(); // 关闭生成时立即清除现有生物
  world.setSmoothLighting(settings.smoothLighting);
  lightUniforms.uBrightness.value = settings.brightness;
  recomputeFog();
  document.getElementById('mapWrap').classList.toggle('hidden', !settings.minimap);
}

// ---------- 小地图（右上角） ----------
const MAP_PX = 128;
const mapCanvas = document.createElement('canvas'); // 离屏：地形层
mapCanvas.width = mapCanvas.height = MAP_PX;
const mctx = mapCanvas.getContext('2d');
const mapView = document.getElementById('minimap'); // 可见层（含方向箭头）
mapView.width = mapView.height = MAP_PX;
const vctx = mapView.getContext('2d');

// 方块俯视颜色
const MAP_COLORS = [];
{
  const C = (id, r, g, b) => { MAP_COLORS[id] = [r, g, b]; };
  C(BLOCK.GRASS, 106, 170, 64); C(BLOCK.DIRT, 134, 96, 67);
  C(BLOCK.STONE, 125, 125, 125); C(BLOCK.COBBLE, 108, 108, 108);
  C(BLOCK.SAND, 219, 207, 163); C(BLOCK.LOG, 102, 81, 50);
  C(BLOCK.LEAVES, 52, 90, 32); C(BLOCK.PLANKS, 162, 130, 78);
  C(BLOCK.GLASS, 170, 205, 220); C(BLOCK.WATER, 56, 105, 197);
  C(BLOCK.BEDROCK, 60, 60, 60); C(BLOCK.COAL_ORE, 82, 82, 84);
  C(BLOCK.IRON_ORE, 130, 110, 100); C(BLOCK.GOLD_ORE, 168, 145, 85);
  C(BLOCK.DIAMOND_ORE, 105, 195, 185); C(BLOCK.WOOL, 232, 232, 232);
  C(BLOCK.FURNACE, 105, 105, 105); C(BLOCK.LAMP_OFF, 122, 52, 46);
  C(BLOCK.LAMP_ON, 250, 170, 70); C(BLOCK.CROP1, 70, 120, 40);
  C(BLOCK.CROP2, 90, 140, 50); C(BLOCK.CROP3, 200, 170, 70);
  C(BLOCK.SNOW, 235, 238, 246); C(BLOCK.CACTUS, 70, 130, 50);
  C(BLOCK.CRAFTING_TABLE, 166, 130, 76); C(BLOCK.FARMLAND, 110, 72, 44);
  C(BLOCK.SAPLING, 58, 132, 40); C(BLOCK.TALL_GRASS, 88, 158, 54);
  C(BLOCK.FLOWER_YELLOW, 232, 200, 70); C(BLOCK.FLOWER_RED, 206, 70, 70);
  C(BLOCK.TORCH, 250, 172, 66); C(BLOCK.STONE_BRICKS, 138, 138, 138);
}

let mapTimer = 0, mapLastX = 1e9, mapLastZ = 1e9;

// 生物小地图颜色
const MAP_MOB_COLORS = { pig: '#f0a5a2', sheep: '#f0f0f0', cow: '#8a6a4a', zombie: '#e03c3c' };

/** 渲染地形层（只读已生成区块，随探索逐渐展开） */
function renderMiniMap() {
  const scale = settings.mapZoom;
  const half = MAP_PX / 2;
  const px = Math.floor(player.pos.x), pz = Math.floor(player.pos.z);
  const img = mctx.createImageData(MAP_PX, MAP_PX);
  const d = img.data;
  let lastKey = '', lastC = null;
  for (let j = 0; j < MAP_PX; j++) {
    for (let i = 0; i < MAP_PX; i++) {
      const wx = px + (i - half) * scale;
      const wz = pz + (j - half) * scale;
      const ck = (wx >> 4) + '|' + (wz >> 4);
      if (ck !== lastKey) { lastKey = ck; lastC = world.chunks.get(ck); }
      let col = null, sy = 0;
      if (lastC) {
        const lx = wx & 15, lz = wz & 15;
        for (let y = 60; y >= 1; y--) { // 最高树冠约 y60
          const id = lastC.data[(y * 16 + lz) * 16 + lx];
          if (id !== 0) { col = MAP_COLORS[id]; sy = y; break; }
        }
      }
      const k = (j * MAP_PX + i) * 4;
      if (col) {
        // 高度明暗（越高越亮）
        const sh = Math.min(1.15, Math.max(0.72, 0.78 + (sy - 12) * 0.011));
        d[k] = col[0] * sh; d[k + 1] = col[1] * sh;
        d[k + 2] = col[2] * sh; d[k + 3] = 255;
      } else {
        d[k] = 26; d[k + 1] = 34; d[k + 2] = 46; d[k + 3] = 255; // 未探索
      }
    }
  }
  mctx.putImageData(img, 0, 0);
}

/** 合成可见层：地形 + 生物/掉落物标记 + 玩家方向箭头 + 指北 */
function drawMapComposite() {
  vctx.drawImage(mapCanvas, 0, 0);
  const half = MAP_PX / 2;
  const scale = settings.mapZoom;
  const px = player.pos.x, pz = player.pos.z;

  if (settings.mapMarkers) {
    // 掉落物：黄色小点
    vctx.fillStyle = '#ffe94a';
    for (const d of drops.items) {
      const dx = (d.mesh.position.x - px) / scale + half;
      const dz = (d.mesh.position.z - pz) / scale + half;
      if (dx >= 1 && dx < MAP_PX - 1 && dz >= 1 && dz < MAP_PX - 1) {
        vctx.fillRect(dx - 1, dz - 1, 2, 2);
      }
    }
    // 下落中的方块：灰点
    vctx.fillStyle = '#c8c8c8';
    for (const f of drops.falling) {
      const dx = (f.mesh.position.x - px) / scale + half;
      const dz = (f.mesh.position.z - pz) / scale + half;
      if (dx >= 1 && dx < MAP_PX - 1 && dz >= 1 && dz < MAP_PX - 1) {
        vctx.fillRect(dx - 1, dz - 1, 2, 2);
      }
    }
    // 生物：按类型着色（僵尸更大更显眼）
    for (const m of mobs.list) {
      const dx = (m.pos.x - px) / scale + half;
      const dz = (m.pos.z - pz) / scale + half;
      if (dx < 2 || dx > MAP_PX - 2 || dz < 2 || dz > MAP_PX - 2) continue;
      if (m.typeName === 'zombie') {
        vctx.fillStyle = 'rgba(0,0,0,0.55)';
        vctx.fillRect(dx - 3, dz - 3, 6, 6);
        vctx.fillStyle = MAP_MOB_COLORS[m.typeName] || '#fff';
        vctx.fillRect(dx - 2, dz - 2, 4, 4);
      } else {
        vctx.fillStyle = MAP_MOB_COLORS[m.typeName] || '#fff';
        vctx.fillRect(dx - 1.5, dz - 1.5, 3, 3);
      }
    }
  }

  const th = Math.atan2(-Math.sin(player.yaw), Math.cos(player.yaw));
  vctx.save();
  vctx.translate(MAP_PX / 2, MAP_PX / 2);
  vctx.rotate(th);
  vctx.fillStyle = '#fff';
  vctx.strokeStyle = '#000';
  vctx.lineWidth = 1;
  vctx.beginPath();
  vctx.moveTo(0, -7);
  vctx.lineTo(5, 6);
  vctx.lineTo(0, 3);
  vctx.lineTo(-5, 6);
  vctx.closePath();
  vctx.fill();
  vctx.stroke();
  vctx.restore();
  vctx.fillStyle = '#fff';
  vctx.font = 'bold 10px monospace';
  vctx.fillText('N', 3, 11);
}

// 读档恢复设置 → 应用
applySettings();
refreshMenuUI(); // 同步按钮初始文字
applyGameModeUI(); // 同步当前模式的 HUD（创造隐藏生命/氧气，旁观隐藏快捷栏）
renderMiniMap();

// ---------- 输入 ----------
window.addEventListener('keydown', (e) => {
  // 输入框内打字时不触发游戏快捷键；物品库搜索框自己处理 Esc/Enter
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) {
    if (e.code !== 'Escape' || e.target.value) return;
  }
  if (gameState === 'sign') {
    if (e.code === 'Escape') closeSign(false);
    return;
  }
  if (e.code === 'KeyE') {
    if (gameState === 'playing' && player.gamemode !== 'spectator') { openInventory(); return; }
    if (gameState === 'inventory') { closeInventory(); return; }
    if (gameState === 'container') { closeContainer(); return; }
  }
  if (e.code === 'F4' && gameState === 'playing') {
    // 原版 F3+F4 模式切换的简化：F4 循环 生存 → 创造 → 旁观
    e.preventDefault();
    const idx = GAME_MODES.indexOf(player.gamemode);
    setGameMode(GAME_MODES[(idx + 1) % GAME_MODES.length]);
    return;
  }
  if (e.code === 'Escape') {
    if (gameState === 'container') closeContainer();
    else if (gameState === 'inventory') closeInventory();
    else if (gameState === 'paused') closeMenu();
    else if (gameState === 'playing' && !document.pointerLockElement) openMenu();
    // 指针锁定中的 Esc 由浏览器消费：退出锁定后经 pointerlockchange 打开菜单
  }
  if (e.code === 'KeyM' && gameState !== 'menu') {
    // 小地图开关
    settings.minimap = !settings.minimap;
    applySettings();
    refreshMenuUI();
  }
  if (e.code === 'KeyN') timeOfDay = (timeOfDay + 0.5) % 1; // 快速切换昼夜
  if (e.code.startsWith('Digit')) {
    const n = +e.code.slice(5);
    if (n >= 1 && n <= 9) selectSlot(n - 1);
  }
  if (e.code === 'F3') {
    e.preventDefault();
    info.classList.toggle('hidden');
  }
});
document.addEventListener('wheel', (e) => {
  if (gameState === 'playing') selectSlot(player.slotIndex + (e.deltaY > 0 ? 1 : -1));
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- 主循环 ----------
let last = performance.now();
let frames = 0, fpsTime = last, fps = 0;

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  const active = gameState === 'playing';
  if (active) {
    player.update(dt);
  } else {
    player.clearInput();
  }
  world.update(player.pos.x, player.pos.z);
  updateDayNight(dt);
  clouds.update(dt, player.pos.x, player.pos.z);
  processWaterQueue(now);
  processRandomTicks(dt);
  updateUnderwaterFrame();
  drawAir();
  if (active) {
    drops.update(dt, player, inventory);
    boats.update(dt);
    mobs.update(dt, player, worldLight < 0.5, worldLight);
  }

  // 挖掘进度裂纹
  const m = active ? player.mining : null;
  if (m) {
    crackMesh.visible = true;
    crackMesh.position.set(m.x + 0.5, m.y + 0.5, m.z + 0.5);
    const stage = Math.min(4, Math.floor(m.progress * 5));
    if (crackMat.map !== crackTex[stage]) crackMat.map = crackTex[stage];
  } else {
    crackMesh.visible = false;
  }

  const t = active && player.gamemode !== 'spectator' ? player.getTarget() : null;
  highlight.visible = !!t;
  if (t) highlight.position.set(t.x + 0.5, t.y + 0.5, t.z + 0.5);

  // 小地图：地形层按需刷新，箭头层每帧合成
  if (settings.minimap) {
    mapTimer += dt;
    if (mapTimer > 2.5 || Math.hypot(player.pos.x - mapLastX, player.pos.z - mapLastZ) > 4) {
      mapTimer = 0;
      mapLastX = player.pos.x;
      mapLastZ = player.pos.z;
      renderMiniMap();
    }
    drawMapComposite();
  }

  hand.setVisible(active && player.gamemode !== 'spectator');
  if (active) hand.update(dt, player, world, worldLight);
  renderer.render(scene, camera);
  hand.render();

  frames++;
  if (now - fpsTime > 500) {
    fps = Math.round(frames * 1000 / (now - fpsTime));
    frames = 0;
    fpsTime = now;
  }
  if (frames % 5 === 0) {
    const p = player.pos;
    const h24 = (6 + timeOfDay * 24) % 24;
    const hh = String(Math.floor(h24)).padStart(2, '0');
    const mm = String(Math.floor((h24 % 1) * 60)).padStart(2, '0');
    const held = inventory.slots[player.slotIndex];
    const bioName = BIOME_NAMES[world.biomeAt(Math.floor(p.x), Math.floor(p.z))] || '-';
    info.textContent =
      `时间 ${hh}:${mm}   FPS ${fps}   种子 ${seed}\n` +
      `坐标 ${p.x.toFixed(1)} / ${p.y.toFixed(1)} / ${p.z.toFixed(1)}   群系 ${bioName}\n` +
      `区块 ${world.chunks.size} 已加载   掉落物 ${drops.count}\n` +
      `模式 ${GAME_MODE_NAMES[player.gamemode]}${player.fly && player.gamemode !== 'spectator' ? ' · 飞行' : ''}${fallback ? ' · 自由光标' : ''} | 手持 ${held ? nameOf(held.id) : '空手'} | 生物 ${mobs.count}`;
  }
}

// 读档后恢复已有告示牌的 3D 文字
for (const k of world.signs.keys()) {
  const [sx, sy, sz] = k.split(',').map(Number);
  refreshSignMesh(sx, sy, sz);
}

// 读档后让未完成的流水继续模拟（水源 meta=0 不进存档，无需排队）
for (const [k, v] of world.meta) {
  if (!v) continue;
  const [mx, my, mz] = k.split(',').map(Number);
  if (world.getBlock(mx, my, mz) === BLOCK.WATER) water.schedule(mx, my, mz, 50);
}

requestAnimationFrame(loop);

// 调试钩子：?debug=1 时暴露内部对象，便于在控制台/自动化中检查游戏状态
if (qs.get('debug')) {
  window.MC = {
    player, world, scene, camera, renderer, BLOCKS, matOpaque, matTrans, lightUniforms, clouds,
    inventory, drops, invUI, containerUI, hand,
    signGroup, boats,
    getLight(x, y, z) { return { sky: world.getSkyLight(x, y, z), block: world.getBlockLight(x, y, z) }; },
    water,
    get timeOfDay() { return timeOfDay; },
    setTime(t) { timeOfDay = ((t % 1) + 1) % 1; },
    tickDayNight(dt) { updateDayNight(dt); },
    give(id, n = 1) { inventory.add(id, n); },
    get gameState() { return gameState; },
    get gamemode() { return player.gamemode; },
    setGameMode(mode) { return setGameMode(mode); },
    start() { enterGame(); },
    pause() { openMenu(); },
    openInventory,
    openCraftingTable,
    openContainer,
    closeContainer,
    openSign,
    closeSign,
    refreshSignMesh,
    mobs,
    setHp(n) { player.hp = Math.max(0, Math.min(20, n)); drawHearts(); },
    pumpWater() { water.pump(); },
    pumpGrow() { pumpGrowthEverywhere(); },
    tickRandom(n = 1) { for (let i = 0; i < n; i++) randomTickPass(); },
    get randomTickAccum() { return randomTickAccum; },
    get randomTickCount() { return randomTickCount; },
    tickUnderwater() { updateUnderwaterFrame(); },
    drawAir() { drawAir(); },
    get waterQueueLength() { return water.queueLength; },
    save: saveGame,
    drawMap() { drawMapComposite(); },
  };
}
