// ============================================================
// mob-rules.js — 生物属性、地表寻点与禽类下蛋纯逻辑（无 DOM / Three 依赖）
// ============================================================
import { BLOCK, ITEM, isGrassLikeBlock, isLeavesBlock, isLogBlock } from './block-ids.js';
import { HEIGHT } from './terrain-common.js';

export const PASSIVE_TYPES = ['pig', 'sheep', 'cow', 'chicken', 'duck', 'goose'];

// 禽类每 5 秒判定一次下蛋，单次概率 1.5%（平均每只约 5.5 分钟产蛋 1 枚）
export const EGG_CHECK_INTERVAL = 5;
export const EGG_LAY_CHANCE = 0.015;

export const MOB_TYPES = {
  pig: {
    name: '猪', hp: 8, speed: 1.7, w: 0.7, h: 0.9, hostile: false,
    drops: [[ITEM.PORK, 1, 2], [ITEM.BONE, 1, 2]],
    colors: { body: 0xf0a5a2, head: 0xf0a5a2, leg: 0xdb8f8c },
  },
  sheep: {
    name: '羊', hp: 6, speed: 1.6, w: 0.7, h: 1.2, hostile: false,
    drops: [[ITEM.MUTTON, 1, 2], [BLOCK.WOOL, 1, 2], [ITEM.BONE, 1, 2]],
    colors: { body: 0xe8e8e8, head: 0xd6cfc4, leg: 0xb0a89a },
  },
  cow: {
    name: '牛', hp: 10, speed: 1.5, w: 0.75, h: 1.25, hostile: false,
    drops: [[ITEM.BEEF, 1, 2], [ITEM.LEATHER, 1, 2], [ITEM.BONE, 1, 2]],
    colors: { body: 0x5b4436, head: 0x5b4436, leg: 0x4a352a },
  },
  chicken: {
    name: '鸡', hp: 4, speed: 1.8, w: 0.45, h: 0.65, hostile: false, bird: true,
    eggItem: ITEM.EGG,
    drops: [[ITEM.CHICKEN, 1, 1], [ITEM.FEATHER, 1, 2]],
    colors: { body: 0xf4f2ec, head: 0xf4f2ec, wing: 0xe6e3da, leg: 0xe5ad28, beak: 0xd99226, comb: 0xd62b2b },
  },
  duck: {
    name: '鸭', hp: 5, speed: 1.75, w: 0.5, h: 0.72, hostile: false, bird: true,
    eggItem: ITEM.DUCK_EGG,
    drops: [[ITEM.DUCK, 1, 2], [ITEM.FEATHER, 1, 2]],
    colors: { body: 0x8a6445, head: 0x246b47, wing: 0x6f4e34, leg: 0xe37f24, beak: 0xe8aa25, ring: 0xf4f2ec },
  },
  goose: {
    name: '鹅', hp: 7, speed: 1.85, w: 0.56, h: 0.98, hostile: false, bird: true,
    eggItem: ITEM.GOOSE_EGG,
    drops: [[ITEM.GOOSE, 1, 2], [ITEM.FEATHER, 1, 3]],
    colors: { body: 0xfbfaf6, head: 0xfbfaf6, wing: 0xebe9e1, leg: 0xe8751a, beak: 0xf07f1c, knob: 0xd95614 },
  },
  zombie: {
    name: '僵尸', hp: 12, speed: 2.3, w: 0.6, h: 1.9, hostile: true,
    drops: [[ITEM.ROTTEN_FLESH, 0, 1], [ITEM.BONE, 1, 2]],
    colors: { body: 0x3a7a3a, head: 0x4a8a4a, leg: 0x34345e },
  },
};

export function initialPassiveCount(faunaDensity) {
  return faunaDensity > 0 ? Math.max(1, Math.round(12 * faunaDensity)) : 0;
}

export function passiveCap(faunaDensity) {
  return faunaDensity > 0 ? Math.max(1, Math.round(15 * faunaDensity)) : 0;
}

export function hostileCap(faunaDensity) {
  return faunaDensity > 0 ? Math.max(1, Math.round(8 * faunaDensity)) : 0;
}

/** 兼容旧版单一 mobSpawn 设置并拆分为中立生物（passiveSpawn）与敌对生物（hostileSpawn） */
export function normalizeSpawnSettings(saved = {}) {
  const hasPassive = typeof saved?.passiveSpawn === 'boolean';
  const hasHostile = typeof saved?.hostileSpawn === 'boolean';
  const legacyMob = typeof saved?.mobSpawn === 'boolean' ? saved.mobSpawn : true;
  return {
    passiveSpawn: hasPassive ? saved.passiveSpawn : true,
    hostileSpawn: hasHostile ? saved.hostileSpawn : legacyMob,
  };
}

/** 天空遮挡地表高度（包含树冠）：用于判断白天阳光直射；遇水/岩浆返回 null */
export function findSkySurfaceY(getBlock, isSolid, x, z, maxY = HEIGHT - 1) {
  const ix = Math.floor(x), iz = Math.floor(z);
  for (let y = maxY; y > 0; y--) {
    const id = getBlock(ix, y, iz);
    if (id === BLOCK.WATER || id === BLOCK.LAVA) return null;
    if (id === BLOCK.SNOW_LAYER) continue;
    if (isSolid(id)) return y + 1;
  }
  return null;
}

/** 生物可站立地面高度：穿过树叶/树干/薄顶层雪找到真实地面，并确认上方两格畅通且无水/岩浆 */
export function findSpawnGroundY(getBlock, isSolid, x, z, maxY = HEIGHT - 2) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const blocksHeadroom = (id) => id !== BLOCK.SNOW_LAYER && isSolid(id);
  for (let y = maxY; y > 0; y--) {
    const id = getBlock(ix, y, iz);
    if (id === BLOCK.WATER || id === BLOCK.LAVA) return null;
    if (isLeavesBlock(id) || isLogBlock(id) || id === BLOCK.SNOW_LAYER) continue;
    if (isSolid(id)) {
      const above1 = getBlock(ix, y + 1, iz);
      const above2 = y + 2 < HEIGHT ? getBlock(ix, y + 2, iz) : BLOCK.AIR;
      if (above1 === BLOCK.WATER || above1 === BLOCK.LAVA
        || above2 === BLOCK.WATER || above2 === BLOCK.LAVA) return null;
      if (blocksHeadroom(above1) || blocksHeadroom(above2)) return null;
      return y + 1;
    }
  }
  return null;
}

/** 在给定环带半径内多次采样，寻找合法生成点 */
export function pickSpawnPosition({
  playerPos,
  rMin,
  rMax,
  getBlock,
  isSolid,
  requireGrass = false,
  collides = null,
  maxTries = 8,
  rand = Math.random,
}) {
  for (let attempt = 0; attempt < maxTries; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = rMin + rand() * (rMax - rMin);
    const x = Math.floor(playerPos.x + Math.cos(a) * r);
    const z = Math.floor(playerPos.z + Math.sin(a) * r);
    const y = findSpawnGroundY(getBlock, isSolid, x, z);
    if (y === null) continue;
    if (requireGrass && !isGrassLikeBlock(getBlock(x, y - 1, z))) continue;
    const px = x + 0.5, pz = z + 0.5;
    if (collides && collides(px, y, pz)) continue;
    return { x: px, y, z: pz };
  }
  return null;
}

export function initialEggTimer(rand = Math.random) {
  return EGG_CHECK_INTERVAL * (0.6 + rand() * 0.8);
}

/** 推进单只禽类下蛋计时；产蛋时返回对应蛋物品 ID，否则返回 0 */
export function stepEggLay(mob, dt, rand = Math.random) {
  if (mob.dead || !mob.type?.eggItem || mob.fleeTimer > 0) return 0;
  mob.eggTimer -= dt;
  if (mob.eggTimer > 0) return 0;
  mob.eggTimer = EGG_CHECK_INTERVAL;
  return rand() < EGG_LAY_CHANCE ? mob.type.eggItem : 0;
}
