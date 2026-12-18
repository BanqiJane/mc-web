import { BLOCK } from './block-ids.js';
import { fbm2D, hash2, hash3, makeColumnNoise3D, valueNoise3D } from './noise.js';
import { nearestSurfacePoint, surfaceBlock } from './surface-topology.js';
import { CHUNK, DEPTH, HEIGHT, TREE_SPECIES, canSpeciesGrowGiant, pickPoplarLeaves, writeTree } from './terrain-common.js';

const PLANETS = {
  life: {
    label: '生命星球', seaLevel: 44 + DEPTH,
    atmosphere: Object.freeze({ tier: 'thick', hasAtmosphere: true, hasClouds: true, thickness: 1, density: 1.55, scaleHeight: 42, skyColor: '#87ceeb', airColor: '#78c8ee', cloudCover: 0.8 }),
  },
  mineral: {
    label: '矿藏星球', seaLevel: -1 + DEPTH,
    atmosphere: Object.freeze({ tier: 'none', hasAtmosphere: false, hasClouds: false, thickness: 0, density: 0, scaleHeight: 0, skyColor: '#02050d', airColor: '#000000', cloudCover: 0 }),
  },
  ocean: {
    label: '海洋星球', seaLevel: 58 + DEPTH,
    atmosphere: Object.freeze({ tier: 'thick', hasAtmosphere: true, hasClouds: true, thickness: 1, density: 1.7, scaleHeight: 46, skyColor: '#87ceeb', airColor: '#7dcbff', cloudCover: 0.6 }),
  },
  desert: {
    label: '沙漠星球', seaLevel: -1 + DEPTH,
    atmosphere: Object.freeze({ tier: 'none', hasAtmosphere: false, hasClouds: false, thickness: 0, density: 0, scaleHeight: 0, skyColor: '#02050d', airColor: '#000000', cloudCover: 0 }),
  },
  ice: {
    label: '冰封星球', seaLevel: -1 + DEPTH,
    atmosphere: Object.freeze({ tier: 'thick', hasAtmosphere: true, hasClouds: true, thickness: 0.9, density: 0.95, scaleHeight: 34, skyColor: '#aacbea', airColor: '#b5dff5', cloudCover: 0.33 }),
  },
  scorched: {
    label: '炙热星球', seaLevel: 52 + DEPTH,
    atmosphere: Object.freeze({ tier: 'none', hasAtmosphere: false, hasClouds: false, thickness: 0, density: 0, scaleHeight: 0, skyColor: '#1b0a07', airColor: '#000000', cloudCover: 0 }),
  },
};

// 沙漠、冰封和炙热星球的大气层会在三种形态间随机：真空、稀薄、稀薄至厚实。
// 概率依次降低，真空最常见；后两种的厚度和密度按行星种子连续变化。
const VARIABLE_ATMOSPHERE_TYPES = new Set(['desert', 'ice', 'scorched']);
const ATMOSPHERE_CHANCES = Object.freeze({ none: 0.60, thin: 0.28, variable: 0.12 });
const ATMOSPHERE_COLORS = Object.freeze({
  desert: Object.freeze({ skyColor: '#c9a375', airColor: '#e4b582' }),
  ice: Object.freeze({ skyColor: '#aacbea', airColor: '#b5dff5' }),
  scorched: Object.freeze({ skyColor: '#4a1a11', airColor: '#ff8a4d' }),
});
const AIRLESS_SKY = Object.freeze({ desert: '#02050d', ice: '#02050d', scorched: '#1b0a07' });

function atmosphereTier(roll) {
  if (!Number.isFinite(roll) || roll < ATMOSPHERE_CHANCES.none) return 'none';
  if (roll < ATMOSPHERE_CHANCES.none + ATMOSPHERE_CHANCES.thin) return 'thin';
  return 'variable';
}

/** 从同一个行星随机数派生多个稳定的大气参数 */
function atmosphereNoise(roll, channel) {
  return hash2(Math.floor(roll * 4294967296), channel, 0x3c6ef372);
}

function atmosphereProfile(type, roll) {
  const base = PLANETS[type].atmosphere;
  if (!VARIABLE_ATMOSPHERE_TYPES.has(type) || !Number.isFinite(roll)) return base;
  const tier = atmosphereTier(roll);
  if (tier === 'none') {
    return Object.freeze({
      tier, hasAtmosphere: false, hasClouds: false, thickness: 0, density: 0, scaleHeight: 0,
      skyColor: AIRLESS_SKY[type], airColor: '#000000', cloudCover: 0,
    });
  }
  const color = ATMOSPHERE_COLORS[type];
  if (tier === 'thin') {
    return Object.freeze({
      tier, hasAtmosphere: true, hasClouds: true,
      thickness: 0.62 + 0.12 * atmosphereNoise(roll, 1),
      density: 0.18 + 0.10 * atmosphereNoise(roll, 2),
      scaleHeight: 18 + 10 * atmosphereNoise(roll, 3),
      skyColor: color.skyColor, airColor: color.airColor,
      cloudCover: 0.05 + 0.06 * atmosphereNoise(roll, 4),
    });
  }
  // 第三种形态覆盖从近稀薄到厚实的连续区间，厚度和密度彼此独立。
  return Object.freeze({
    tier, hasAtmosphere: true, hasClouds: true,
    thickness: 0.78 + 0.72 * atmosphereNoise(roll, 1),
    density: 0.24 + 1.00 * atmosphereNoise(roll, 2),
    scaleHeight: 22 + 28 * atmosphereNoise(roll, 3),
    skyColor: color.skyColor, airColor: color.airColor,
    cloudCover: 0.10 + 0.50 * atmosphereNoise(roll, 4),
  });
}

/** 大气对天空和云层的可见强度，统一映射到 0..1 */
export function atmosphereStrength(atmosphere) {
  if (!atmosphere?.hasAtmosphere) return 0;
  return Math.min(1, Math.sqrt(Math.max(0, atmosphere.density ?? 0) / 1.2));
}

/** 大气外壳顶端相对于地表的渲染高度 */
export function atmosphereOuterAltitude(atmosphere, base = 484) {
  if (!atmosphere?.hasAtmosphere) return base;
  const thickness = Math.max(0.55, Math.min(1.6, atmosphere.thickness || 1));
  return base * thickness;
}

const RICHNESS = {
  sparse: { label: '稀疏', trees: 0.012, plants: 0.065, fauna: 0.35 },
  normal: { label: '普通', trees: 0.037, plants: 0.16, fauna: 1 },
  lush: { label: '旺盛', trees: 0.070, plants: 0.32, fauna: 1.5 },
};

export function createPlanet(type = 'life', richness = 'normal', atmosphereRoll = null) {
  type = typeof type === 'string' ? type.trim().toLowerCase() : '';
  richness = typeof richness === 'string' ? richness.trim().toLowerCase() : '';
  if (!Object.hasOwn(PLANETS, type)) type = 'life';
  if (!Object.hasOwn(RICHNESS, richness)) richness = 'normal';
  const { label, seaLevel } = PLANETS[type];
  return Object.freeze({
    type,
    richness: type === 'life' ? richness : null,
    label: type === 'life' ? `${label} · ${RICHNESS[richness].label}` : label,
    seaLevel,
    faunaDensity: type === 'life' ? RICHNESS[richness].fauna : 0,
    atmosphere: atmosphereProfile(type, atmosphereRoll),
  });
}

const GRASSLAND = { label: '草地', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4, snowable: true };
const WOODLAND = { ...GRASSLAND, label: '林地' };
// 热带地貌
const TROPICAL_RAINFOREST = {
  label: '热带雨林', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'tropical', treeDensity: 1.35, trees: ['jungle'], plantMode: 'rainforest',
};
const TROPICAL_SEASONAL = {
  label: '热带季雨林', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'tropical', treeDensity: 0.9, trees: ['jungle', 'acacia'], plantMode: 'rainforest',
};
const TROPICAL_SWAMP = {
  label: '热带沼泽', top: BLOCK.MUD, soil: BLOCK.MUD, depth: 3,
  climate: 'tropical', treeDensity: 0.95, trees: ['mangrove'], plantMode: 'swamp',
};
const TROPICAL_SAVANNA = {
  label: '热带草原', top: BLOCK.SAVANNA_GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'tropical', treeDensity: 0.34, trees: ['acacia'], plantMode: 'savanna',
};
const TROPICAL_DESERT = {
  label: '热带沙漠', top: BLOCK.SAND, soil: BLOCK.SAND, depth: 5,
  climate: 'tropical', treeDensity: 0, trees: [], plantMode: 'desert',
};
const TROPICAL_RED_DESERT = {
  label: '热带红漠', top: BLOCK.RED_SAND, soil: BLOCK.RED_SAND, depth: 5,
  climate: 'tropical', treeDensity: 0, trees: [], plantMode: 'desert',
};
// 温带地貌
const TEMPERATE_SWAMP = {
  label: '温带沼泽', top: BLOCK.MUD, soil: BLOCK.MUD, depth: 3,
  climate: 'temperate', treeDensity: 0.72, trees: ['oak', 'poplar'], plantMode: 'swamp',
};
const TEMPERATE_FOREST = {
  label: '温带阔叶林', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'temperate', treeDensity: 1.0, trees: ['oak', 'birch'], plantMode: 'temperate', snowable: true,
};
const DARK_FOREST = {
  label: '黑森林', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'temperate', treeDensity: 1.25, trees: ['dark_oak', 'oak'], plantMode: 'forest', snowable: true,
};
const BIRCH_FOREST = {
  label: '白桦林', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'temperate', treeDensity: 0.95, trees: ['birch'], plantMode: 'temperate', snowable: true,
};
const POPLAR_GROVE = {
  label: '杨树林', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'temperate', treeDensity: 0.9, trees: ['poplar', 'oak'], plantMode: 'temperate', snowable: true,
};
const TEMPERATE_PLAINS = {
  label: '温带草原', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4,
  climate: 'temperate', treeDensity: 0.25, trees: ['oak', 'poplar'], plantMode: 'plains', snowable: true,
};
const TEMPERATE_STEPPE = {
  label: '温带荒原', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 3,
  climate: 'temperate', treeDensity: 0.12, trees: ['poplar', 'oak'], plantMode: 'steppe', snowable: true,
};
// 寒带地貌
const TAIGA = {
  label: '针叶林', top: BLOCK.PODZOL, soil: BLOCK.DIRT, depth: 4,
  climate: 'frigid', treeDensity: 1.05, trees: ['spruce', 'pine'], plantMode: 'taiga', snowable: true,
};
const COLD_STEPPE = {
  label: '寒带草原', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 3,
  climate: 'frigid', treeDensity: 0.26, trees: ['pine', 'spruce'], plantMode: 'cold_steppe', snowable: true,
};
const TUNDRA = {
  label: '寒带苔原', top: BLOCK.TUNDRA_MOSS, soil: BLOCK.PERMAFROST, depth: 4,
  climate: 'frigid', treeDensity: 0.08, trees: ['spruce'], plantMode: 'tundra', snowable: true,
};
const PERMAFROST_PLAIN = {
  label: '冻土层', top: BLOCK.PERMAFROST, soil: BLOCK.PERMAFROST, depth: 5,
  climate: 'frigid', treeDensity: 0, trees: [], plantMode: 'permafrost', snowable: true,
};
const COAST = { label: '沙岸', top: BLOCK.SAND, soil: BLOCK.SAND, depth: 3 };
const SHALLOWS = { ...COAST, label: '浅海' };
const MUD_BANK = { label: '泥岸', top: BLOCK.DIRT, soil: BLOCK.DIRT, depth: 3 };
const ROCK_SHORE = { label: '乱石岸', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };
const MUD_BED = { label: '泥质河床', top: BLOCK.DIRT, soil: BLOCK.DIRT, depth: 3 };
const ROCK_BED = { label: '岩石河床', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };
const GRAVEL_BED = { label: '砾石河床', top: BLOCK.GRAVEL, soil: BLOCK.STONE, depth: 3 };
const SAND_BED = { label: '沙质河床', top: BLOCK.SAND, soil: BLOCK.SAND, depth: 3 };
// 生命星球按气候带划分的海洋地貌：浅海与深海统一归入所属气候带，冰封海洋由海冰覆盖。
const TROPICAL_OCEAN = { label: '热带海洋', top: BLOCK.SAND, soil: BLOCK.SAND, depth: 3 };
const TROPICAL_OCEAN_GRAVEL = { ...TROPICAL_OCEAN, top: BLOCK.GRAVEL, soil: BLOCK.STONE };
const TROPICAL_OCEAN_ROCK = { ...TROPICAL_OCEAN, top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };
const TEMPERATE_OCEAN = { label: '温带海洋', top: BLOCK.GRAVEL, soil: BLOCK.STONE, depth: 3 };
const TEMPERATE_OCEAN_SAND = { ...TEMPERATE_OCEAN, top: BLOCK.SAND, soil: BLOCK.SAND };
const TEMPERATE_OCEAN_ROCK = { ...TEMPERATE_OCEAN, top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };
const DUNES = { ...COAST, label: '沙丘', depth: 5 };
const DUNE_VALLEY = { ...DUNES, label: '沙丘谷地' };
const RIDGE = { label: '岩岭', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 1 };
const GRAVEL_PEAK = { label: '砾石山顶', top: BLOCK.GRAVEL, soil: BLOCK.STONE, depth: 2 };
const ISLAND = { ...RIDGE, label: '岩石岛' };
const OCEAN_FLOOR = { ...RIDGE, label: '深海海盆' };
const GRAVEL_FLOOR = { label: '砾石海床', top: BLOCK.GRAVEL, soil: BLOCK.STONE, depth: 2 };
const GRAVEL_PLAIN = { ...RIDGE, label: '砾石荒原', top: BLOCK.GRAVEL, soil: BLOCK.GRAVEL, depth: 3 };
const GRAVEL_PLATEAU = { ...GRAVEL_PLAIN, label: '断崖台地' };
const ROCK_PLAIN = { ...RIDGE, label: '岩石平原', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 3 };
const ROCK_MOUNTAIN = { ...RIDGE, label: '岩石山', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };
const SCORCHED_BED = { label: '熔岩海床', top: BLOCK.BLACKSTONE, soil: BLOCK.BLACKSTONE, depth: 2 };
const MAGMA_SHORE = { label: '岩浆海岸', top: BLOCK.MAGMA_BLOCK, soil: BLOCK.BLACKSTONE, depth: 2 };
const MAGMA_FIELD = { label: '岩浆原', top: BLOCK.MAGMA_BLOCK, soil: BLOCK.BLACKSTONE, depth: 2 };
const BLACKSTONE_PLAIN = { label: '黑石平原', top: BLOCK.BLACKSTONE, soil: BLOCK.BLACKSTONE, depth: 3 };
const BASALT_FIELD = { label: '玄武岩原', top: BLOCK.BASALT, soil: BLOCK.BASALT, depth: 4 };
const BASALT_RIDGE = { ...BASALT_FIELD, label: '玄武岩岭', depth: 3 };
const GRANITE_PLAIN = { label: '花岗岩平原', top: BLOCK.GRANITE, soil: BLOCK.GRANITE, depth: 3 };
const GRANITE_RIDGE = { ...GRANITE_PLAIN, label: '花岗岩山', depth: 2 };
const GRAVEL_FIELD = { label: '砾石原', top: BLOCK.GRAVEL, soil: BLOCK.GRAVEL, depth: 3 };
const FROZEN_SEA = { label: '冰封海洋', top: BLOCK.ICE, soil: BLOCK.ICE, depth: 2 };
const FROZEN_RIVER = { ...FROZEN_SEA, label: '冰封河道', depth: 1 };
const SNOW_FIELD = { ...FROZEN_SEA, label: '雪原', top: BLOCK.SNOW, depth: 3 };
const GLACIER = { ...FROZEN_SEA, label: '冰川', depth: 7 };
const SNOW_RIDGE = { label: '雪岭', top: BLOCK.SNOW, soil: BLOCK.SNOW, depth: 4 };
const WATERFALL_STREAM = { label: '山涧', top: BLOCK.GRAVEL, soil: BLOCK.STONE, depth: 2 };
const WATERFALL_POOL = { label: '瀑布深潭', top: BLOCK.GRAVEL, soil: BLOCK.STONE, depth: 3 };
const WATERFALL_CLIFF = { label: '瀑布崖', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };

const PLANET_REGION_GROUPS = Object.freeze({
  life: Object.freeze([
    Object.freeze({ group: '热带', labels: Object.freeze(['热带雨林', '热带季雨林', '热带草原', '热带沼泽', '热带沙漠', '热带红漠', '热带海洋']) }),
    Object.freeze({ group: '温带', labels: Object.freeze(['温带阔叶林', '黑森林', '白桦林', '杨树林', '温带草原', '温带荒原', '温带沼泽', '温带海洋']) }),
    Object.freeze({ group: '寒带', labels: Object.freeze(['针叶林', '寒带草原', '寒带苔原', '冻土层', '雪原', '冰封海洋']) }),
    Object.freeze({ group: '山地与水域', labels: Object.freeze(['雪岭', '岩岭', '砾石山顶', '山涧', '瀑布崖', '瀑布深潭', '沙岸', '泥岸', '乱石岸']) }),
  ]),
  mineral: Object.freeze([
    Object.freeze({ group: '矿藏星球', labels: Object.freeze(['砾石荒原', '断崖台地', '岩石平原', '岩石山']) }),
  ]),
  ocean: Object.freeze([
    Object.freeze({ group: '海洋星球', labels: Object.freeze(['岩石岛', '沙岸', '浅海', '深海海盆', '砾石海床']) }),
  ]),
  desert: Object.freeze([
    Object.freeze({ group: '沙漠星球', labels: Object.freeze(['沙丘', '沙丘谷地']) }),
  ]),
  ice: Object.freeze([
    Object.freeze({ group: '冰封星球', labels: Object.freeze(['雪原', '雪岭', '冰川', '冰封海洋', '冰封河道']) }),
  ]),
  scorched: Object.freeze([
    Object.freeze({ group: '炙热星球', labels: Object.freeze(['黑石平原', '玄武岩原', '玄武岩岭', '花岗岩平原', '花岗岩山', '砾石原', '岩浆原', '岩浆海岸', '熔岩海床']) }),
  ]),
});

const LIFE_REGION_BANDS = Object.freeze({
  热带雨林: [0, 0.31], 热带季雨林: [0, 0.31], 热带草原: [0, 0.31],
  热带沼泽: [0, 0.31], 热带沙漠: [0, 0.31], 热带红漠: [0, 0.31], 热带海洋: [0, 0.31],
  温带阔叶林: [0.29, 0.69], 黑森林: [0.29, 0.69], 白桦林: [0.29, 0.69],
  杨树林: [0.29, 0.69], 温带草原: [0.29, 0.69], 温带荒原: [0.29, 0.69], 温带沼泽: [0.29, 0.69],
  温带海洋: [0.29, 0.69],
  针叶林: [0.67, 0.94], 寒带草原: [0.67, 0.94], 寒带苔原: [0.67, 0.95], 冻土层: [0.67, 0.96],
  雪原: [0.88, 1.0], 冰封海洋: [0.65, 1.0],
  雪岭: [0.32, 1.0],
});
const LIFE_OCEAN_LABELS = new Set(['热带海洋', '温带海洋', '冰封海洋']);
const WATERFALL_LABELS = new Set(['山涧', '瀑布崖', '瀑布深潭']);

const WATER_TINT_OCEAN = Object.freeze([0.25, 0.48, 0.88]);
const WATER_TINT_TROPICAL = Object.freeze([0.20, 0.54, 0.86]);
const WATER_TINT_FRIGID = Object.freeze([0.21, 0.40, 0.78]);
const WATER_TINT_RIVER = Object.freeze([0.20, 0.76, 0.56]);
const WATER_TINT_TEMP_SWAMP = Object.freeze([0.43, 0.51, 0.37]);
const WATER_TINT_TROP_SWAMP = Object.freeze([0.28, 0.53, 0.41]);

export function regionsForPlanetType(type) {
  return PLANET_REGION_GROUPS[type] ?? PLANET_REGION_GROUPS.life;
}

const LAYER = CHUNK * CHUNK;
const HOME_X = 8;
const HOME_Z = 8;
const WATERFALL_DIRECTIONS = Object.freeze(Array.from({ length: 8 }, (_, index) => {
  const angle = index * Math.PI / 4;
  return Object.freeze([Math.cos(angle), Math.sin(angle)]);
}));
const FROZEN_SEA_HEIGHT = 46 + DEPTH;
export const DEEPSLATE_TOP = 28 + DEPTH;
const LAVA_LEVEL = 9 + DEPTH;
const POLAR_HEIGHT = {
  life: 48 + DEPTH, mineral: 68 + DEPTH, ocean: 36 + DEPTH,
  desert: 52 + DEPTH, ice: 78 + DEPTH, scorched: 58 + DEPTH,
};
// 所有星球的地底都生成自然矿道；沙漠、冰封和海洋星球另外生成沿矿道壁延伸的连续矿脉。
const MINE_TYPES = new Set(['desert', 'ice', 'ocean']);

/**
 * 矿脉配置。count 已按“矿脉只贴着矿道壁生长、总量下调”的新规则收紧；
 * maxY 随地下整体加深同步下移。
 */
const ORE_VEINS = Object.freeze([
  Object.freeze({ regular: BLOCK.COAL_ORE, deepslate: BLOCK.DEEPSLATE_COAL_ORE, count: 8, maxY: 72 + DEPTH, minSize: 5, maxSize: 9 }),
  Object.freeze({ regular: BLOCK.IRON_ORE, deepslate: BLOCK.DEEPSLATE_IRON_ORE, count: 6, maxY: 60 + DEPTH, minSize: 4, maxSize: 8 }),
  Object.freeze({ regular: BLOCK.GOLD_ORE, deepslate: BLOCK.DEEPSLATE_GOLD_ORE, count: 2, maxY: 46 + DEPTH, minSize: 3, maxSize: 6 }),
  Object.freeze({ regular: BLOCK.DIAMOND_ORE, deepslate: BLOCK.DEEPSLATE_DIAMOND_ORE, count: 1, chance: 0.6, maxY: 22 + DEPTH, minSize: 3, maxSize: 5 }),
]);

/**
 * 自然地底矿道：三组不同尺度的“双噪声带相交”管道。
 * - 细管道（两组同尺度、不同种子）：数量多，彼此交叉形成连通节点；
 * - 粗长管道（低频）：单条更长，贯穿大片岩层，把细管道串成网络。
 * 三组之间两两相交，因此矿道彼此连通；band 决定管径，scale 决定长度。
 */
const TUNNEL_SETS = Object.freeze([
  Object.freeze({
    scale: 0.045, yScale: 0.075, band: 0.036,
    a: Object.freeze({ x: 11, y: -7, z: 23, seed: 0x2c4a }),
    b: Object.freeze({ x: -31, y: 17, z: -13, seed: 0x9f13 }),
  }),
  Object.freeze({
    scale: 0.045, yScale: 0.075, band: 0.036,
    a: Object.freeze({ x: -73, y: 29, z: 61, seed: 0x4b8e }),
    b: Object.freeze({ x: 47, y: -43, z: -89, seed: 0xd61f }),
  }),
  Object.freeze({
    scale: 0.022, yScale: 0.038, band: 0.019,
    a: Object.freeze({ x: -57, y: 41, z: 77, seed: 0x51d3 }),
    b: Object.freeze({ x: 93, y: -19, z: -47, seed: 0x7ac1 }),
  }),
]);
// 归一化矿道距离：< 1 为矿道空腔，< TUNNEL_WALL 为紧贴矿道的岩壁壳层（矿物集中在这里）。
const TUNNEL_WALL = 1.9;
const TUNNEL_MIN_Y = 4;
// 矿脉锚点最多尝试次数，以及离开岩壁壳层后允许的连续落空步数。
const VEIN_ANCHOR_TRIES = 6;
const VEIN_WALL_MISSES = 2;

/**
 * 矿物生成密度（每个矿脉单元的命中率）。
 * - rock：实心岩石层，概率整体下调；
 * - wall：矿道壁壳层，矿物集中但不至于挂满岩壁。
 */
const ORE_DENSITY = Object.freeze({
  rock: Object.freeze({ mineral: 0.075, scorched: 0.07, life: 0.008, ocean: 0, desert: 0, ice: 0 }),
  wall: Object.freeze({ mineral: 0.095, scorched: 0.09, life: 0.05, ocean: 0.075, desert: 0.075, ice: 0.075 }),
});
// 矿种比例（与密度无关的归一化阈值），保持各星球原有的煤/铁/金/钻石构成。
const ORE_MIX = Object.freeze({
  rich: Object.freeze({
    mineral: Object.freeze({ deepDiamond: 0.075, deepGold: 0.2417, upperGold: 0.1083, iron: 0.625 }),
    scorched: Object.freeze({ deepDiamond: 0.1, deepGold: 0.3182, upperGold: 0.1364, iron: 0.5455 }),
  }),
  plain: Object.freeze({ deepDiamond: 0.0789, deepGold: 0.2368, iron: 0.6842, upperGold: 0.0579, upperIron: 0.4737 }),
});

/** 小型确定性伪随机发生器：让每条矿脉的走向只取决于种子与锚点。 */
function veinRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smooth01(value) {
  const t = Math.max(0, Math.min(value, 1));
  return t * t * (3 - 2 * t);
}

const mix = (a, b, weight) => a + (b - a) * weight;

function frozenReliefAt(x, z, seed) {
  const basin = fbm2D(x * 0.004 + 59, z * 0.004 - 93, seed ^ 0x4c2f, 4);
  const ridge = 1 - Math.abs(2 * fbm2D(x * 0.014 - 71, z * 0.011 + 45, seed ^ 0x86d3, 3) - 1);
  const drift = fbm2D(x * 0.032 + 26, z * 0.032 + 57, seed ^ 0x73e5, 2) - 0.5;
  return (basin - 0.48) * 62 + drift * 10 + ridge ** 3 * Math.max(0, basin - 0.34) * 115;
}

function frozenRiverOffsetAt(x, z, seed) {
  return fbm2D(x * 0.011 + 95, z * 0.008 - 67, seed ^ 0x1ede, 2) - 0.5;
}

function snowLineOffsetAt(x, z, seed) {
  return (fbm2D(x * 0.021 - 63, z * 0.021 + 41, seed ^ 0x3b91, 2) - 0.5) * 8;
}

function snowDriftAt(x, z, seed) {
  return fbm2D(x * 0.042 + 37, z * 0.042 - 53, seed ^ 0x6d4b, 2);
}

function continentAt(x, z, seed) {
  const warpX = (fbm2D(x * 0.003 + 17, z * 0.003 - 31, seed ^ 0x3b71, 2) - 0.5) * 56;
  const warpZ = (fbm2D(x * 0.003 - 43, z * 0.003 + 23, seed ^ 0x6d93, 2) - 0.5) * 56;
  return fbm2D((x + warpX) * 0.0028 + 43, (z + warpZ) * 0.0028 - 91, seed ^ 0x57a1, 4);
}

function shorePatchAt(x, z, seed) {
  return fbm2D(x * 0.038 + 83, z * 0.038 - 49, seed ^ 0x47c3, 2);
}

function shoreRockAt(x, z, seed) {
  return fbm2D(x * 0.056 - 27, z * 0.056 + 91, seed ^ 0xa31f, 2);
}

/** 海床沙砾斑块：深海更常见，浅海只覆盖一部分，保留原版沙质浅滩 */
function seabedGravelAt(x, z, seed) {
  return fbm2D(x * 0.045 - 37, z * 0.045 + 83, seed ^ 0x3c7f, 2);
}

/** 高山砾石斑块：只在雪线以下的峰顶和高坡出露 */
function mountainGravelAt(x, z, seed) {
  return fbm2D(x * 0.037 + 71, z * 0.037 - 43, seed ^ 0x6a1d, 3);
}

/** 矿藏星球的裸岩露头：低频斑块，高处形成岩石山，低处形成岩石平原。 */
function mineralRockAt(x, z, seed) {
  return fbm2D(x * 0.004 + 31, z * 0.004 + 17, seed ^ 0x8e4b, 3);
}

/** 炙热星球的大尺度岩性分区：黑石、玄武岩、花岗岩与砾石原 */
function scorchedRockAt(x, z, seed) {
  return fbm2D(x * 0.0032 + 29, z * 0.0032 - 73, seed ^ 0x7c4f, 2);
}

/** 炙热星球上花岗岩与砾石的中尺度成片分区 */
function scorchedPatchAt(x, z, seed) {
  return fbm2D(x * 0.009 - 47, z * 0.009 + 61, seed ^ 0x2d9b, 2);
}

/** 岩浆喷口与岩浆块富集区 */
function scorchedVentAt(x, z, seed) {
  return fbm2D(x * 0.015 + 83, z * 0.015 - 31, seed ^ 0x9e27, 2);
}

/** 生命星球极圈边界的低频蜿蜒扰动 */
function polarEdgeNoiseAt(x, z, seed) {
  return fbm2D(x * 0.0085 + 31, z * 0.0085 - 57, seed ^ 0x4e91, 3) - 0.5;
}

/** 生命星球气候带（热带/温带/寒带）的蜿蜒等温线扰动（大尺度平滑起伏，避免切出孤立小气候斑块） */
function climateEdgeNoiseAt(x, z, seed) {
  return fbm2D(x * 0.0020 - 37, z * 0.0020 + 71, seed ^ 0x5d1b, 2) - 0.5;
}

/** 生命星球大尺度生物群系域扭曲：弯曲群系边界呈现自然轮廓，同时避免高频噪声把群系切碎成多段小斑块 */
function lifeBiomeWarpAt(x, z, seed) {
  const wx = (fbm2D(x * 0.0020 + 41, z * 0.0020 - 67, seed ^ 0x4a7d, 2) - 0.5) * 180;
  const wz = (fbm2D(x * 0.0020 - 59, z * 0.0020 + 29, seed ^ 0x91c3, 2) - 0.5) * 180;
  return [x + wx, z + wz];
}

/** 将 2 八度分形噪声柔和拉伸到 [0, 1]，让干湿/亚群系两端的地貌拥有真实充足的面积 */
function stretchBiomeNoise(value) {
  return smooth01((value - 0.17) / 0.66);
}

/** 生命星球大尺度湿度分区（决定沙漠/草原/森林/雨林/沼泽的连片分布） */
function lifeMoistureAt(x, z, seed) {
  const [wx, wz] = lifeBiomeWarpAt(x, z, seed);
  return stretchBiomeNoise(fbm2D(wx * 0.00145 + 113, wz * 0.00145 - 145, seed ^ 0xbd27, 2));
}

/** 生命星球大尺度亚生物群系变化噪声（区分阔叶林/白桦/杨树/黑森林、红漠/沙漠、沼泽流域等） */
function lifeVariantAt(x, z, seed) {
  const [wx, wz] = lifeBiomeWarpAt(x, z, seed ^ 0x1357);
  return stretchBiomeNoise(fbm2D(wx * 0.00165 - 83, wz * 0.00165 + 47, seed ^ 0x2e6f, 2));
}

/** 极地平缓雪原的柔和微起伏（零均值，避免沿纬线形成笔直阶梯堤坝） */
function polarUndulationAt(x, z, seed) {
  const swell = fbm2D(x * 0.009 - 47, z * 0.009 + 63, seed ^ 0x72c5, 3) - 0.5;
  const drift = fbm2D(x * 0.026 + 19, z * 0.026 - 37, seed ^ 0x3a8d, 2) - 0.5;
  return swell * 12.5 + drift * 4.2;
}

export class PlanetTerrain {
  constructor(seed, planet, surfaceSize = null) {
    this.seed = seed | 0;
    this.planet = planet;
    this.surfaceSize = surfaceSize;
    this.halfSize = surfaceSize === null ? Infinity : surfaceSize / 2;
    this.seamWidth = surfaceSize === null ? 0 : Math.min(64, surfaceSize / 8);
    this.polarClimateWidth = surfaceSize !== null
      ? Math.min(224, Math.max(4, Math.floor(surfaceSize / 6)))
      : 0;
    this.treeChance = planet.type === 'life' ? RICHNESS[planet.richness].trees : 0;
    this.desertHasLife = planet.type === 'desert' && planet.allowLife !== false
      && hash2(17, -11, this.seed ^ 0x56ac) < 0.02;
    if (planet.type === 'desert') {
      const angle = hash2(21, 9, this.seed) * Math.PI * 2;
      this.windX = Math.cos(angle) * 0.032;
      this.windZ = Math.sin(angle) * 0.032;
    }
    this.polarHeight = this.computePolarHeights();
    this.waterfalls = [];
    this.waterfallColumns = new Map();
    if (planet.type === 'life') this.buildWaterfalls();
  }

  spawnColumn() { return { x: HOME_X, z: HOME_Z }; }

  /** 展开图的别名共用地形，靠东侧的过渡带平滑接到西侧原有海陆。 */
  heightAt(x, z) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const seam = this.longitudeBlend(x);
    let height = this.rawHeightAt(x, z);
    if (seam) height = mix(height, this.rawHeightAt(x - this.surfaceSize, z), seam);
    // 生命星球热带以低地、盆地与丘陵为主，大幅收缓高山隆起，避免热带遍布高耸雪山/岩岭。
    if (this.planet.type === 'life' && this.surfaceSize !== null && height > 64 + DEPTH) {
      const tropical = this.tropicalReliefWeightAt(x, z);
      if (tropical > 0) {
        height = 64 + DEPTH + (height - 64 - DEPTH) * mix(1, 0.44, tropical);
      }
    }
    if (this.polarClimateWidth) {
      const distance = Math.min(z + this.halfSize, this.halfSize - 1 - z);
      if (distance < this.polarClimateWidth) {
        height = this.shapePolarHeight(x, z, height);
      }
    }
    // 生命星球的寒带海域整体冻结为海冰：海面与海平面齐平，冰盖下保留真实海床与液态海水。
    if (this.planet.type === 'life' && height < this.planet.seaLevel && this.isLifeFrigidAt(x, z)) {
      height = this.planet.seaLevel;
    }
    const softStart = HEIGHT - 34;
    const maxHeight = HEIGHT - 10;
    if (height > softStart) {
      const span = maxHeight - softStart;
      height = softStart + span * (1 - Math.exp(-(height - softStart) / span));
    }
    height = this.carveWaterfallHeight(x, z, height);
    return Math.max(2, Math.min(maxHeight, Math.floor(height)));
  }

  /** 在天然陡坎上削出瀑布的源头河槽、落水崖面和瀑底深潭。 */
  carveWaterfallHeight(x, z, height) {
    if (!this.waterfalls.length) return height;
    let result = height;
    for (const site of this.waterfalls) {
      const rx = x - site.x;
      if (rx < -20 || rx > 20) continue;
      const rz = z - site.z;
      if (rz < -20 || rz > 20) continue;
      const u = rx * site.dx + rz * site.dz;
      const v = rx * -site.dz + rz * site.dx;
      const half = Math.floor(site.width / 2);
      const streamHalf = Math.min(1, half);
      const poolHalf = half + 1;
      let target = null;
      let fullWidth = 0;
      let falloff = 0;
      let along = 1;

      if (u >= -11 && u < -1 - 1e-6) {
        // 上游山涧：源头小潭略宽略深，靠近唇口收窄成溪流。
        const source = u <= -7;
        fullWidth = (source ? half : streamHalf) + 0.5;
        falloff = 2.5;
        target = source ? site.top - 3 : site.top - 2;
        along = smooth01((u + 11) / 2);
      } else if (u >= -1 - 1e-6 && u <= 1e-6) {
        // 唇口压平成一道浅槽，让水体从崖沿整体翻落。
        fullWidth = half + 0.5;
        falloff = 2.5;
        target = site.top - 1;
      } else if (u > 1e-6 && u < 2.6) {
        // 落水崖面：把整段崖壁削成立槽，避免水柱埋在岩体里。
        fullWidth = half + 0.5;
        falloff = 0.5;
        target = site.bottom - 2;
      } else if (u >= 2.6 && u <= 12) {
        // 瀑底深潭：向外缓缓收边，潭水低于上游河面。
        fullWidth = poolHalf + 0.5;
        falloff = 3;
        target = site.bottom - 2;
        along = 1 - smooth01((u - 10) / 2);
      } else {
        continue;
      }

      const spread = Math.abs(v);
      if (spread > fullWidth + falloff) continue;
      const lateral = spread <= fullWidth ? 1 : 1 - smooth01((spread - fullWidth) / falloff);
      const weight = lateral * along;
      if (weight <= 0) continue;
      // 低于河床的洼地也要垫到目标高度，否则上游溪流和落水会悬在半空。
      result = mix(result, target, weight);
    }
    return result;
  }

  outsideChart(x, z) {
    return x < -this.halfSize || x >= this.halfSize || z < -this.halfSize || z >= this.halfSize;
  }

  longitudeBlend(x) {
    if (x < this.halfSize - this.seamWidth) return 0;
    return smooth01((x - this.halfSize + this.seamWidth) / (this.seamWidth - 1));
  }

  sampleAcrossLongitude(x, z, sample) {
    const seam = this.longitudeBlend(x);
    const value = sample(x, z, this.seed);
    return seam ? mix(value, sample(x - this.surfaceSize, z, this.seed), seam) : value;
  }

  /** 生命星球的山间瀑布：天然陡坎上的源头山涧、落水帘与瀑底深潭。 */
  buildWaterfalls() {
    const sites = [];
    const maxSites = this.surfaceSize === null
      ? 4
      : Math.min(48, Math.max(4, Math.round(this.surfaceSize / 3200)));
    const trySite = (candidate) => {
      if (!candidate || sites.length >= maxSites) return false;
      if (sites.some(site => Math.hypot(site.x - candidate.x, site.z - candidate.z) < 150)) return false;
      const site = this.makeWaterfallSite(candidate);
      if (!site) return false;
      sites.push(site);
      return true;
    };

    // 先保证出生地附近有一条容易找到的瀑布，再在星球各处补充。
    trySite(this.findSpawnWaterfall());
    for (const candidate of this.waterfallCandidateSites(maxSites)) {
      if (sites.length >= maxSites) break;
      if (trySite(this.findWaterfallNear(candidate.x, candidate.z, 30, 8))) continue;
      trySite(this.findWaterfallNear(candidate.x, candidate.z, 36, 10, true));
    }
    this.waterfalls = sites;
    for (const site of sites) this.addWaterfallSite(site);
  }

  waterfallCandidateSites(maxSites = 4) {
    const finite = this.surfaceSize !== null;
    const margin = 72;
    const start = finite ? -this.halfSize + margin : -768;
    const span = finite ? this.surfaceSize - margin * 2 : 1536;
    const count = Math.max(20, maxSites * 5);
    return Array.from({ length: count }, (_, index) => ({
      x: Math.round(start + hash2(index, 41, this.seed) * span),
      z: Math.round(start + hash2(index, 53, this.seed) * span),
    }));
  }

  /** 从出生点向外分圈寻找，优先较近的陡坎；严格条件找不到时放宽落差要求。 */
  findSpawnWaterfall() {
    const finite = this.surfaceSize !== null;
    const maxDistance = finite ? Math.min(320, this.halfSize * 0.72) : 320;
    if (maxDistance < 96) return null;
    const baseAngle = hash2(5, 17, this.seed) * Math.PI * 2;
    const shells = [
      { distance: maxDistance * 0.55, relaxed: false },
      { distance: maxDistance * 0.78, relaxed: false },
      { distance: maxDistance, relaxed: false },
      { distance: maxDistance * 0.68, relaxed: true },
      { distance: maxDistance * 0.9, relaxed: true },
      { distance: maxDistance, relaxed: true },
    ];
    for (const shell of shells) {
      const ring = [];
      for (let i = 0; i < 32; i++) {
        const angle = baseAngle + i * Math.PI * 2 / 32;
        const x = Math.round(HOME_X + Math.cos(angle) * shell.distance);
        const z = Math.round(HOME_Z + Math.sin(angle) * shell.distance);
        let low = this.heightAt(x, z);
        let high = low;
        for (const [dx, dz] of WATERFALL_DIRECTIONS) {
          const sample = this.heightAt(Math.round(x + dx * 6), Math.round(z + dz * 6));
          low = Math.min(low, sample);
          high = Math.max(high, sample);
        }
        ring.push({ x, z, relief: high - low });
      }
      ring.sort((a, b) => b.relief - a.relief);
      let best = null;
      for (const point of ring.slice(0, 3)) {
        const site = this.findWaterfallNear(point.x, point.z, 26, 8, shell.relaxed);
        if (site && (!best || site.score > best.score)) best = site;
      }
      if (best) return best;
    }
    // 环形采样错过了陡坎时，再在出生点周围逐格扫描，尽量让每颗生命星球都有近处瀑布。
    const spots = [];
    for (let oz = -maxDistance; oz <= maxDistance; oz += 16) {
      for (let ox = -maxDistance; ox <= maxDistance; ox += 16) {
        const distance = Math.hypot(ox, oz);
        if (distance < 96 || distance > maxDistance) continue;
        const x = HOME_X + ox;
        const z = HOME_Z + oz;
        if (finite && (Math.abs(x) > this.halfSize - 40 || Math.abs(z) > this.halfSize - 40)) continue;
        if (this.polarClimateWidth && this.polarClimateAt(x, z) >= 0.25) continue;
        const top = this.heightAt(x, z);
        if (top < this.planet.seaLevel + 10 || top > 122 + DEPTH) continue;
        let low = top;
        let high = top;
        for (const [dx, dz] of WATERFALL_DIRECTIONS) {
          const sample = this.heightAt(Math.round(x + dx * 8), Math.round(z + dz * 8));
          if (sample < low) low = sample;
          if (sample > high) high = sample;
        }
        if (top - low >= 4) spots.push({ x, z, relief: high - low });
      }
    }
    spots.sort((a, b) => b.relief - a.relief);
    let best = null;
    for (const spot of spots.slice(0, 16)) {
      const site = this.findWaterfallNear(spot.x, spot.z, 24, 8, true);
      if (site && (!best || site.score > best.score)) best = site;
    }
    return best;
  }

  /** 在给定区域内寻找适合挂瀑布的天然陡坎。 */
  findWaterfallNear(cx, cz, radius = 30, step = 8, relaxed = false) {
    const { seaLevel } = this.planet;
    const minTop = seaLevel + (relaxed ? 10 : 16);
    const minStepDrop = relaxed ? 2 : 4;
    const minDrop = relaxed ? 6 : 9;
    const maxRise = relaxed ? 8 : 6;
    const maxFlat = relaxed ? 7 : 6;
    let best = null;
    for (let oz = -radius; oz <= radius; oz += step) {
      for (let ox = -radius; ox <= radius; ox += step) {
        const x = Math.round(cx + ox);
        const z = Math.round(cz + oz);
        if (this.surfaceSize !== null
          && (Math.abs(x) > this.halfSize - 40 || Math.abs(z) > this.halfSize - 40)) continue;
        if (this.polarClimateWidth && this.polarClimateAt(x, z) >= 0.25) continue;
        const top = this.heightAt(x, z);
        if (top < minTop || top > 122 + DEPTH) continue;
        for (const [dx, dz] of WATERFALL_DIRECTIONS) {
          const h2 = this.heightAt(Math.round(x + dx * 2), Math.round(z + dz * 2));
          if (top - h2 < minStepDrop) continue;
          const h5 = this.heightAt(Math.round(x + dx * 5), Math.round(z + dz * 5));
          const drop5 = top - Math.min(h2, h5);
          if (drop5 < minDrop) continue;
          const up2 = this.heightAt(Math.round(x - dx * 2), Math.round(z - dz * 2));
          const up5 = this.heightAt(Math.round(x - dx * 5), Math.round(z - dz * 5));
          const up = Math.max(up2, up5);
          const rise = up - top;
          if (rise > maxRise) continue;
          // 瀑布上方需要接近平缓的台地，否则水会从坡面而不是崖沿翻落。
          if (top - Math.min(up2, up5) > maxFlat) continue;
          const bottom = Math.min(
            this.heightAt(Math.round(x + dx * 7), Math.round(z + dz * 7)),
            this.heightAt(Math.round(x + dx * 10), Math.round(z + dz * 10)),
          );
          if (bottom < seaLevel + 2 || top - bottom < minDrop) continue;
          const score = drop5 * 2 + (top - h2) - Math.max(0, rise) * 1.5 + (top - bottom);
          if (!best || score > best.score) best = { x, z, top, dx, dz, bottom, score, relaxed };
        }
      }
    }
    return best;
  }

  makeWaterfallSite(candidate) {
    const { x, z, dx, dz } = candidate;
    const perpX = -dz;
    const perpZ = dx;
    const width = 4 + Math.floor(hash2(x, z, this.seed ^ 0x7a31) * 3);
    const half = Math.floor(width / 2);
    let top = candidate.top;
    for (let v = -half; v <= half; v++) {
      top = Math.max(top, this.heightAt(
        Math.round(x + perpX * v), Math.round(z + perpZ * v)));
    }
    let bottom = candidate.bottom;
    for (let u = 4; u <= 10; u += 2) {
      for (let v = -half; v <= half; v++) {
        bottom = Math.min(bottom, this.heightAt(
          Math.round(x + dx * u + perpX * v),
          Math.round(z + dz * u + perpZ * v)));
      }
    }
    const minDrop = candidate.relaxed ? 6 : 8;
    if (bottom < this.planet.seaLevel + 2 || top - bottom < minDrop) return null;
    return { x, z, dx, dz, width, top, bottom };
  }

  addWaterfallSite(site) {
    const { x, z, dx, dz, width, top, bottom } = site;
    const perpX = -dz;
    const perpZ = dx;
    const half = Math.floor(width / 2);
    const streamHalf = Math.min(1, half);
    const poolHalf = half + 1;

    // 1) 上游山涧与源头小潭
    for (let u = -9; u <= -2; u++) {
      const source = u <= -7;
      const spread = source ? half : streamHalf;
      const desiredBottom = source ? top - 2 : top - 1;
      for (let v = -spread; v <= spread; v++) {
        const xv = Math.round(x + dx * u + perpX * v);
        const zv = Math.round(z + dz * u + perpZ * v);
        const ground = this.heightAt(xv, zv);
        const bottomY = Math.min(desiredBottom, Math.max(1, ground + 1));
        this.addWaterfallColumn(xv, zv, {
          top,
          bottom: bottomY,
          bed: BLOCK.GRAVEL,
          surface: source ? WATERFALL_POOL : WATERFALL_STREAM,
        });
      }
    }

    // 2) 唇口：水面与上游齐平，从崖沿整体翻落。地形偏低处让水柱向下接到底。
    for (let u = -1; u <= 0; u++) {
      for (let v = -half; v <= half; v++) {
        const xv = Math.round(x + dx * u + perpX * v);
        const zv = Math.round(z + dz * u + perpZ * v);
        const ground = this.heightAt(xv, zv);
        this.addWaterfallColumn(xv, zv, {
          top, bottom: Math.min(top - 1, Math.max(1, ground + 1)), bed: null, surface: WATERFALL_STREAM,
        });
      }
    }

    // 3) 垂直落水帘：整段水柱贴着崖面垂下，底部与深潭水面相接。
    for (let u = 1; u <= 2; u++) {
      for (let v = -half; v <= half; v++) {
        const xv = Math.round(x + dx * u + perpX * v);
        const zv = Math.round(z + dz * u + perpZ * v);
        const ground = this.heightAt(xv, zv);
        this.addWaterfallColumn(xv, zv, {
          top, bottom: Math.min(bottom - 1, Math.max(1, ground + 1)), bed: null, surface: WATERFALL_CLIFF,
        });
      }
    }

    // 4) 瀑底深潭
    for (let u = 3; u <= 11; u++) {
      const spread = u <= 4 ? half : poolHalf;
      for (let v = -spread; v <= spread; v++) {
        const xv = Math.round(x + dx * u + perpX * v);
        const zv = Math.round(z + dz * u + perpZ * v);
        const ground = this.heightAt(xv, zv);
        if (ground > bottom - 1) continue;
        this.addWaterfallColumn(xv, zv, {
          top: bottom,
          bottom: Math.min(bottom - 1, Math.max(1, ground + 1)),
          bed: BLOCK.GRAVEL,
          surface: WATERFALL_POOL,
        });
      }
    }
  }

  addWaterfallColumn(x, z, column) {
    if (column.top <= column.bottom) return;
    const key = x + ',' + z;
    const previous = this.waterfallColumns.get(key);
    if (!previous) {
      this.waterfallColumns.set(key, column);
      return;
    }
    this.waterfallColumns.set(key, {
      top: Math.max(previous.top, column.top),
      bottom: Math.min(previous.bottom, column.bottom),
      bed: previous.bed ?? column.bed,
      surface: column.surface ?? previous.surface,
    });
  }

  waterfallColumnAt(x, z) {
    if (!this.waterfallColumns.size) return null;
    if (this.surfaceSize !== null && this.outsideChart(x, z)) {
      ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    }
    return this.waterfallColumns.get(x + ',' + z) ?? null;
  }

  waterSurfaceAt(x, z) {
    return this.waterfallColumnAt(x, z)?.top ?? null;
  }

  applyWaterfallColumns(data, bx, bz) {
    if (!this.waterfallColumns.size) return;
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        let wx = bx + x;
        let wz = bz + z;
        if (this.surfaceSize !== null && this.outsideChart(wx, wz)) {
          ({ x: wx, z: wz } = surfaceBlock(wx, wz, this.surfaceSize));
        }
        const column = this.waterfallColumns.get(wx + ',' + wz);
        if (!column) continue;
        const offset = z * CHUNK + x;
        const ground = this.heightAt(wx, wz);
        const top = Math.min(HEIGHT - 2, column.top);
        const bottom = Math.max(1, Math.min(top, column.bottom));
        const clearTo = Math.min(HEIGHT - 1, Math.max(top + 1, ground + 2));
        for (let y = top + 1; y <= clearTo; y++) data[offset + y * LAYER] = BLOCK.AIR;
        for (let y = bottom; y <= top; y++) data[offset + y * LAYER] = BLOCK.WATER;
        if (column.bed && bottom > 1) data[offset + (bottom - 1) * LAYER] = column.bed;
      }
    }
  }

  rawHeightAt(x, z) {
    const { type, seaLevel } = this.planet;
    const seed = this.seed;
    let height;

    if (type === 'mineral') {
      // 构造裂谷与阶梯状高耸岩岭（Tectonic 风格）
      const warpX = (fbm2D(x * 0.005 + 13, z * 0.005 - 29, seed ^ 0x2f1a, 2) - 0.5) * 42;
      const warpZ = (fbm2D(x * 0.005 - 41, z * 0.005 + 17, seed ^ 0x7c3b, 2) - 0.5) * 42;
      const uplift = fbm2D((x + warpX) * 0.007 + 81, (z + warpZ) * 0.007 - 92, seed ^ 0xc538, 4);
      const fold = 1 - Math.abs(2 * fbm2D((x + warpX) * 0.015, (z + warpZ) * 0.014, seed ^ 0xb2f5, 3) - 1);
      const erosion = fbm2D(x * 0.048, z * 0.048, seed ^ 0xb58e, 2) - 0.5;
      const rock = 34 + DEPTH + uplift * 44 + fold * fold * fold * 42;
      const step = Math.floor(rock / 7) * 7;
      height = step + Math.max(0, rock - step - 2.5) * 1.55 + erosion * 6;
    } else if (type === 'scorched') {
      // 火山盆地、熔岩海与高耸的玄武岩/花岗岩山脊
      const warpX = (fbm2D(x * 0.004 + 19, z * 0.004 - 61, seed ^ 0x4f2b, 2) - 0.5) * 34;
      const warpZ = (fbm2D(x * 0.004 - 53, z * 0.004 + 37, seed ^ 0xa1d7, 2) - 0.5) * 34;
      const wx = x + warpX, wz = z + warpZ;
      const basin = fbm2D(wx * 0.0048 + 73, wz * 0.0048 - 59, seed ^ 0x1c9d, 4);
      const ridge = 1 - Math.abs(2 * fbm2D(wx * 0.012 - 31, wz * 0.011 + 47, seed ^ 0xb7e3, 3) - 1);
      const flow = fbm2D(x * 0.027 + 17, z * 0.027 - 83, seed ^ 0x6a4d, 2) - 0.5;
      const crater = smooth01((fbm2D(x * 0.006 - 49, z * 0.006 + 29, seed ^ 0x3e71, 3) - 0.62) / 0.2);
      height = 20 + DEPTH + basin * 36 + ridge ** 2.4 * 50 + flow * 8 - crater * 14;

      // 出生区抬高为黑石台地，避免第一次落地就掉进岩浆海。
      const distance = Math.hypot(x - HOME_X, z - HOME_Z);
      const pad = smooth01(1 - distance / 38);
      height = mix(height, seaLevel + 10 + flow * 4, pad * 0.94);
    } else if (type === 'ocean') {
      const basin = fbm2D(x * 0.004 + 47, z * 0.004 + 79, seed ^ 0xdce5, 4);
      const chain = fbm2D(x * 0.005 - 82, z * 0.005 + 39, seed ^ 0x86cd, 3);
      const peak = 1 - Math.abs(2 * fbm2D(x * 0.012 + 19, z * 0.012 - 23, seed ^ 0x41a7, 3) - 1);
      const reef = fbm2D(x * 0.028, z * 0.028, seed ^ 0x7aed, 3) - 0.5;
      const dx = x - HOME_X;
      const dz = z - HOME_Z;
      const distance = Math.hypot(dx * 0.88 + dz * 0.24, dz * 1.15);

      // 深海海盆与高耸火山岛链
      const islandWeight = Math.max(0, Math.min(1, (distance - 36) / 90));
      height = 24 + DEPTH + basin * 24 + reef * 9 + Math.max(0, chain - 0.58) * (118 + peak * peak * 52) * islandWeight;
      if (distance < 160) {
        const coast = fbm2D(x * 0.046 + 17, z * 0.046 - 37, seed ^ 0x31ad, 3) - 0.5;
        const island = seaLevel + 9 + reef * 8 - distance * 0.33;
        height = Math.max(height, island + coast * Math.min(23, distance));
      }
    } else if (type === 'desert') {
      const basin = fbm2D(x * 0.0045 + 65, z * 0.0045 - 71, seed ^ 0xa4e8, 4);
      const warp = fbm2D(x * 0.009, z * 0.009, seed ^ 0x8ccf, 3);
      const mesa = smooth01((fbm2D(x * 0.0035 - 31, z * 0.0035 + 47, seed ^ 0x91e2, 3) - 0.62) / 0.12);
      const wind = x * this.windX + z * this.windZ + warp * 1.5;
      const phase = wind - Math.floor(wind);
      // 迎风坡平缓，背风坡陡，穿插风蚀台地（Mesa）
      const crest = phase < 0.68 ? phase / 0.68 : (1 - phase) / 0.32;
      height = 36 + DEPTH + basin * 18 + crest * crest * (7 + basin * 20) + mesa * 24 + (warp - 0.5) * 6;
    } else if (type === 'ice') {
      // 海面以上取地形高度，海面以下用平坦冰盖做地表。
      height = FROZEN_SEA_HEIGHT + Math.max(0, frozenReliefAt(x, z, seed));
    } else {
      // Tectonic / Terralith 风格：大陆性 + 侵蚀度 + 域扭曲构造山脊 + 河谷下切
      const warpX = (fbm2D(x * 0.003 + 17, z * 0.003 - 31, seed ^ 0x3b71, 2) - 0.5) * 56;
      const warpZ = (fbm2D(x * 0.003 - 43, z * 0.003 + 23, seed ^ 0x6d93, 2) - 0.5) * 56;
      const wx = x + warpX, wz = z + warpZ;
      const continent = fbm2D(wx * 0.0028 + 43, wz * 0.0028 - 91, seed ^ 0x57a1, 4);
      const erosion = fbm2D(wx * 0.0042 - 61, wz * 0.0042 + 34, seed ^ 0xfa94, 3);
      const ridge1 = 1 - Math.abs(2 * fbm2D(wx * 0.0068 + 11, wz * 0.0068 - 19, seed ^ 0x8a2d, 4) - 1);
      const ridge2 = 1 - Math.abs(2 * fbm2D(x * 0.016 - 29, z * 0.016 + 53, seed ^ 0x4c19, 3) - 1);
      const rolling = fbm2D(x * 0.025, z * 0.025, seed ^ 0x1f37, 3) - 0.5;

      // 大陆架与深海基础高度
      const inland = smooth01((continent - 0.38) / 0.24);
      height = seaLevel + (continent - 0.43) * 64 + rolling * (10 + (1 - erosion) * 10);

      // 低侵蚀内陆隆起高耸山脉，高侵蚀区形成宽阔平缓谷地与阶地
      const mountainMask = inland * smooth01((0.68 - erosion) / 0.42);
      const alpinePeak = (ridge1 ** 2.4) * 64 + (ridge2 ** 3) * 18 * ridge1;
      height += mountainMask * alpinePeak;

      // 河谷与主河槽自然过渡：保留岸边丘陵微起伏与高低错落的河岸形态，既不出现断崖，也不过度人工削平
      const rWarpX = (fbm2D(x * 0.004 + 71, z * 0.004 - 53, seed ^ 0x29c4, 2) - 0.5) * 36;
      const rWarpZ = (fbm2D(x * 0.004 - 29, z * 0.004 + 83, seed ^ 0x5e18, 2) - 0.5) * 36;
      const riverBand = Math.abs(fbm2D((x + rWarpX) * 0.0034 + 95, (z + rWarpZ) * 0.0034 - 67, seed ^ 0x1ede, 2) - 0.5);
      const riverScale = 0.85 + 0.55 * fbm2D(x * 0.0022 - 19, z * 0.0022 + 73, seed ^ 0x74c2, 2) + (1 - inland) * 0.26;
      const regionalRise = Math.max(0, (continent - 0.43) * 64) + mountainMask * 44;
      const valleyMask = 1 - smooth01((regionalRise - 26) / 28);
      const channelMask = 1 - smooth01((regionalRise - 14) / 19);
      const bankStyle = fbm2D(x * 0.011 - 41, z * 0.011 + 67, seed ^ 0x3d82, 2);
      const bankDetail = (fbm2D(x * 0.065 + 19, z * 0.065 - 37, seed ^ 0x91e4, 2) - 0.5) * 6.0;
      const channelHalf = 0.026 * riverScale;
      const valleyHalf = (0.048 + (1 - bankStyle) * 0.018 + smooth01(regionalRise / 26) * 0.026) * riverScale;
      if (valleyMask > 0 && riverBand < valleyHalf && height > seaLevel - 10) {
        // 1) 外层河岸：浅滩缓坡与土石微坎随噪声自然交替，保留地形起伏细节而不断裂
        const rawBank = seaLevel + 1.8 + (bankStyle - 0.3) * 6.2 + rolling * 6.2 + bankDetail;
        const bankHeight = Math.max(seaLevel + 1.0, rawBank);
        const valleyT = smooth01((valleyHalf - riverBand) / (valleyHalf - channelHalf)) * valleyMask;
        if (height > bankHeight) {
          height = mix(height, bankHeight, valleyT);
        }
        // 2) 内层主河道：梯形 U 槽剖面，岸边 4~6 格自然拾级入水，河心宽阔深水并带河床起伏
        if (channelMask > 0 && riverBand < channelHalf) {
          const u = riverBand / channelHalf;
          const rimSlope = smooth01((1 - u) / 0.7);
          const coreDepth = smooth01(1 - u);
          const channelProfile = 0.6 * rimSlope + 0.4 * coreDepth;
          const bedRipple = (fbm2D(x * 0.052 - 53, z * 0.052 + 29, seed ^ 0x64b9, 2) - 0.5) * 3.8;
          const riverBed = seaLevel - (6.6 + riverScale * 2.1) + bedRipple;
          const carved = mix(height, riverBed, channelProfile * channelMask);
          if (carved < height) height = carved;
        }
      }

      // 出生区域保留宜居丘陵，向外平滑过渡到真实巨型山脉与河谷。
      const dx = x - HOME_X;
      const dz = z - HOME_Z;
      const distance = Math.hypot(dx * 0.91 + dz * 0.17, dz);
      const hill = seaLevel + 7 + rolling * 8;
      const low = hill - distance * 0.22;
      const high = hill + 8 + distance * (0.18 + distance * 0.004);
      height = Math.max(low, Math.min(height, high));
    }

    return height;
  }

  regionAt(x, z) {
    return this.surfaceAt(x, z, this.heightAt(x, z)).label;
  }

  /**
   * 生物群系水体着色（0..1 RGB，乘在亮中性水贴图上）：
   * - 海洋：热带明亮蓝、温带深邃蓝、寒带冷蓝
   * - 内陆河流与瀑布：现实清绿色
   * - 温带沼泽 / 热带红树林沼泽：原版风格浑浊绿褐 / 浑浊青绿
   */
  waterColorAt(x, z, height = null) {
    if (this.planet.type !== 'life') return WATER_TINT_OCEAN;
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    if (this.waterfallColumnAt(x, z)) return WATER_TINT_RIVER;
    const { seaLevel } = this.planet;
    const h = height ?? this.heightAt(x, z);
    const climate = this.climateZoneAt(x, z);
    const continent = this.sampleAcrossLongitude(x, z, continentAt);
    const base = climate === 'frigid'
      ? WATER_TINT_FRIGID
      : climate === 'tropical' ? WATER_TINT_TROPICAL : WATER_TINT_OCEAN;
    const riverW = smooth01((continent - 0.38) / 0.04);
    let r = mix(base[0], WATER_TINT_RIVER[0], riverW);
    let g = mix(base[1], WATER_TINT_RIVER[1], riverW);
    let b = mix(base[2], WATER_TINT_RIVER[2], riverW);
    if (climate === 'tropical' || climate === 'temperate') {
      const moisture = this.lifeEffectiveMoistureAt(x, z, climate, continent);
      const variant = this.sampleAcrossLongitude(x, z, lifeVariantAt);
      const shallowW = smooth01((h - (seaLevel - 7)) / 4) * smooth01((seaLevel + 9 - h) / 4);
      const swampW = climate === 'tropical'
        ? smooth01((moisture - 0.58) / 0.08) * smooth01((0.48 - variant) / 0.08) * shallowW
        : smooth01((moisture - 0.58) / 0.08) * smooth01((0.45 - variant) / 0.08) * shallowW;
      if (swampW > 0.001) {
        const swamp = climate === 'tropical' ? WATER_TINT_TROP_SWAMP : WATER_TINT_TEMP_SWAMP;
        r = mix(r, swamp[0], swampW);
        g = mix(g, swamp[1], swampW);
        b = mix(b, swamp[2], swampW);
      }
    }
    return [r, g, b];
  }

  /** 当前星球可传送的地貌分组列表 */
  availableRegions() {
    return regionsForPlanetType(this.planet.type);
  }

  /**
   * 查找离 (originX, originZ) 最近的指定地貌。
   * 若当前正处于该地貌中，则跳过当前连通地貌区域，返回下一个最近的不同区域。
   */
  findNearestRegion(originX, originZ, targetRegion, allowOceanFallback = true) {
    if (!targetRegion) return null;
    const ox = Math.floor(originX);
    const oz = Math.floor(originZ);
    const inTarget = this.regionAt(ox, oz) === targetRegion;
    // 生命星球海洋地貌传送时尽量落在远离海岸、具有足够水深的开阔海域。
    const oceanTarget = allowOceanFallback && this.planet.type === 'life' && LIFE_OCEAN_LABELS.has(targetRegion);

    // 瀑布地貌面积很小但坐标已知，直接精确查找。
    if (this.waterfalls.length && WATERFALL_LABELS.has(targetRegion)) {
      let bestSite = null;
      for (const [key, column] of this.waterfallColumns) {
        if (column.surface?.label !== targetRegion) continue;
        const comma = key.indexOf(',');
        const wx = Number(key.slice(0, comma));
        const wz = Number(key.slice(comma + 1));
        const mapped = this.surfaceSize !== null ? nearestSurfacePoint(wx, wz, ox, oz, this.surfaceSize) : { x: wx, z: wz };
        const distSq = (mapped.x - ox) ** 2 + (mapped.z - oz) ** 2;
        if (inTarget && distSq < 32 * 32) continue;
        if (!bestSite || distSq < bestSite.distSq) {
          bestSite = { x: Math.round(mapped.x), z: Math.round(mapped.z), distSq };
        }
      }
      if (bestSite) {
        return {
          x: bestSite.x, z: bestSite.z, region: targetRegion,
          distance: Math.round(Math.sqrt(bestSite.distSq)),
        };
      }
      return null;
    }

    // 若当前已在目标地貌内，先用粗网格 BFS 标记当前连通区域，再结合直线间隔检查排除同一片区。
    const CELL = 16;
    const PATCH_CELL_RADIUS = 32; // 覆盖半径 512 格，适配大尺度连片地貌
    const samePatch = inTarget ? new Set() : null;
    if (inTarget) {
      const queue = [[0, 0]];
      samePatch.add('0,0');
      for (let head = 0; head < queue.length && samePatch.size < 2000; head++) {
        const [gx, gz] = queue[head];
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = gx + dx, nz = gz + dz;
          if (Math.abs(nx) > PATCH_CELL_RADIUS || Math.abs(nz) > PATCH_CELL_RADIUS) continue;
          const k = nx + ',' + nz;
          if (samePatch.has(k)) continue;
          if (this.regionAt(ox + nx * CELL, oz + nz * CELL) === targetRegion) {
            samePatch.add(k);
            queue.push([nx, nz]);
          }
        }
      }
    }

    const isSamePatch = (tx, tz) => {
      if (!inTarget) return false;
      const dx = tx - ox, dz = tz - oz;
      const dist = Math.hypot(dx, dz);
      if (dist < CELL * 1.5) return true;
      const gx = Math.round(dx / CELL), gz = Math.round(dz / CELL);
      if (Math.abs(gx) <= PATCH_CELL_RADIUS && Math.abs(gz) <= PATCH_CELL_RADIUS) {
        if (samePatch.has(gx + ',' + gz)
          || samePatch.has((gx + 1) + ',' + gz) || samePatch.has((gx - 1) + ',' + gz)
          || samePatch.has(gx + ',' + (gz + 1)) || samePatch.has(gx + ',' + (gz - 1))) {
          return true;
        }
      }
      // 沿直线采样检查中间是否存在非目标地貌的间隔，避免仍落在同一片连续大区域内。
      const steps = Math.min(48, Math.max(8, Math.ceil(dist / 8)));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        if (this.regionAt(Math.round(ox + dx * t), Math.round(oz + dz * t)) !== targetRegion) {
          return false;
        }
      }
      return true;
    };

    const seaLevel = this.planet.seaLevel;
    const isOceanInterior = (x, z) => {
      if (targetRegion === '冰封海洋') {
        if (this.lifePolarUnfrozenHeightAt(x, z) > seaLevel - 6) return false;
      } else if (this.heightAt(x, z) > seaLevel - 6) return false;
      const reach = 40;
      return this.regionAt(x + reach, z) === targetRegion
        && this.regionAt(x - reach, z) === targetRegion
        && this.regionAt(x, z + reach) === targetRegion
        && this.regionAt(x, z - reach) === targetRegion;
    };

    let best = null;
    const consider = (x, z) => {
      const dx = x - ox, dz = z - oz;
      const distSq = dx * dx + dz * dz;
      if (distSq === 0 || (best && distSq >= best.distSq)) return false;
      if (this.regionAt(x, z) !== targetRegion) return false;
      if (oceanTarget && !isOceanInterior(x, z)) return false;
      if (inTarget && isSamePatch(x, z)) return false;
      best = { x, z, distSq };
      return true;
    };

    // 阶段 1：近中程同心方环搜索
    const maxLocal = this.surfaceSize !== null ? Math.min(3072, this.halfSize) : 4096;
    const rings = [
      { maxR: Math.min(256, maxLocal), step: 8 },
      { maxR: Math.min(1024, maxLocal), step: 24 },
      { maxR: maxLocal, step: 64 },
    ];
    let prevR = 0;
    for (const { maxR, step } of rings) {
      for (let r = Math.max(step, prevR + step); r <= maxR; r += step) {
        if (best && r * r >= best.distSq) break;
        for (let d = -r; d <= r; d += step) {
          consider(ox + d, oz - r);
          consider(ox + d, oz + r);
          if (d > -r && d < r) {
            consider(ox - r, oz + d);
            consider(ox + r, oz + d);
          }
        }
      }
      prevR = maxR;
      if (best && prevR * prevR >= best.distSq) break;
    }

    // 阶段 2：大星球跨气候带/全球纬度定向搜索
    if (this.surfaceSize !== null) {
      const half = this.halfSize;
      const band = this.planet.type === 'life' ? LIFE_REGION_BANDS[targetRegion] : null;
      if (band) {
        const [latMin, latMax] = band;
        const zLo = Math.floor(latMin * half);
        const zHi = Math.min(half - 1, Math.ceil(latMax * half));
        const isPolarTarget = targetRegion === '雪原';
        const bandMinZ = isPolarTarget ? Math.max(0, half - this.polarClimateWidth) : zLo;
        const bandSpan = Math.max(1, zHi - bandMinZ);
        const zStep = Math.max(16, Math.min(256, Math.floor(bandSpan / 18)));
        const xSpan = Math.min(half, 4096);
        const xStep = Math.max(24, Math.floor(xSpan / 18));
        // 先搜索距离当前位置最近的那个半球，再搜索另一半球
        const signs = oz >= 0 ? [1, -1] : [-1, 1];
        for (const sign of signs) {
          const nearEdge = sign > 0 ? bandMinZ : -bandMinZ;
          const farEdge = sign > 0 ? zHi : -zHi;
          const dir = farEdge >= nearEdge ? 1 : -1;
          for (let stepIdx = 0; ; stepIdx++) {
            const z = nearEdge + dir * stepIdx * zStep;
            if ((dir > 0 && z > farEdge) || (dir < 0 && z < farEdge)) break;
            if (best && (z - oz) * (z - oz) >= best.distSq) break;
            for (let dx = 0; dx <= xSpan; dx += xStep) {
              consider(ox + dx, z);
              if (dx > 0) consider(ox - dx, z);
            }
          }
          // 若仍未命中，扩大经度扫描整圈
          if (!best) {
            const fullXStep = Math.max(64, Math.floor(this.surfaceSize / 64));
            for (let z = nearEdge; dir > 0 ? z <= farEdge : z >= farEdge; z += dir * Math.max(zStep, 64)) {
              for (let x = -half; x < half; x += fullXStep) {
                const mapped = nearestSurfacePoint(x, z, ox, oz, this.surfaceSize);
                consider(Math.round(mapped.x), Math.round(mapped.z));
              }
            }
          }
        }
      } else if (!best) {
        const step = Math.max(64, Math.floor(this.surfaceSize / 48));
        for (let z = -half; z < half; z += step) {
          for (let x = -half; x < half; x += step) {
            const mapped = nearestSurfacePoint(x, z, ox, oz, this.surfaceSize);
            consider(Math.round(mapped.x), Math.round(mapped.z));
          }
        }
      }
    }

    if (!best) {
      if (oceanTarget) return this.findNearestRegion(originX, originZ, targetRegion, false);
      return null;
    }

    // 阶段 3：在最佳命中点附近逐级细化，贴近真实最近边界并保持落在目标地貌内
    for (const [rad, step] of [[48, 8], [12, 2]]) {
      const bx = best.x, bz = best.z;
      for (let dz = -rad; dz <= rad; dz += step) {
        for (let dx = -rad; dx <= rad; dx += step) {
          consider(bx + dx, bz + dz);
        }
      }
    }

    return {
      x: best.x,
      z: best.z,
      region: targetRegion,
      distance: Math.round(Math.sqrt(best.distSq)),
    };
  }

  /** 环绕南北极圈采样真实地形海拔，动态匹配各极点的自然基准收拢高度 */
  computePolarHeights() {
    const { type, seaLevel } = this.planet;
    if (!this.polarClimateWidth) {
      return [-1, 1].map(pole => POLAR_HEIGHT[type] + Math.floor(hash2(pole, 47, this.seed) * 4));
    }
    const sampleDist = Math.min(96, Math.max(1, Math.floor(this.polarClimateWidth * 0.45)));
    const count = Math.min(32, this.surfaceSize);
    const trimmedMean = (sorted) => {
      const lo = Math.floor(sorted.length * 0.25);
      const hi = Math.max(lo + 1, Math.ceil(sorted.length * 0.75));
      let sum = 0;
      for (let i = lo; i < hi; i++) sum += sorted[i];
      return sum / (hi - lo);
    };

    return [-1, 1].map((pole) => {
      const z = pole < 0 ? -this.halfSize + sampleDist : this.halfSize - 1 - sampleDist;
      const samples = [];
      for (let i = 0; i < count; i++) {
        const x = -this.halfSize + Math.floor((i + 0.5) * this.surfaceSize / count);
        const seam = this.longitudeBlend(x);
        let h = this.rawHeightAt(x, z);
        if (seam) h = mix(h, this.rawHeightAt(x - this.surfaceSize, z), seam);
        samples.push(h);
      }
      samples.sort((a, b) => a - b);
      const median = samples[Math.floor(samples.length / 2)];
      const regional = trimmedMean(samples);

      if (type === 'life') {
        const target = mix(seaLevel + 4, regional, 0.35);
        return Math.round(Math.max(seaLevel + 3, Math.min(seaLevel + 10, target)));
      }
      if (type === 'ice') {
        if (median <= FROZEN_SEA_HEIGHT + 1.5) return FROZEN_SEA_HEIGHT;
        return Math.round(Math.max(FROZEN_SEA_HEIGHT + 2, Math.min(58 + DEPTH, regional)));
      }
      if (type === 'ocean') {
        const seabed = trimmedMean(samples.map(h => Math.min(seaLevel - 10, h)).sort((a, b) => a - b));
        return Math.round(Math.max(24 + DEPTH, Math.min(seaLevel - 14, seabed)));
      }
      if (type === 'scorched') {
        if (median < seaLevel) {
          const lavaBed = trimmedMean(samples.map(h => Math.min(seaLevel - 3, h)).sort((a, b) => a - b));
          return Math.round(Math.max(26 + DEPTH, Math.min(seaLevel - 5, lavaBed)));
        }
        return Math.round(Math.max(seaLevel + 5, Math.min(68 + DEPTH, regional)));
      }
      if (type === 'mineral') {
        return Math.round(Math.max(40 + DEPTH, Math.min(67 + DEPTH, regional)));
      }
      // desert
      return Math.round(Math.max(38 + DEPTH, Math.min(56 + DEPTH, regional)));
    });
  }

  /** 极圈归一化距离（0 为极点，1 为极圈外缘），带跨经线连续的二维蜿蜒边界 */
  polarProgressAt(x, z) {
    if (!this.polarClimateWidth) return 1;
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const distance = Math.min(z + this.halfSize, this.halfSize - 1 - z);
    if (distance >= this.polarClimateWidth) return 1;
    if (distance <= 0) return 0;
    const u = distance / this.polarClimateWidth;
    const edge = this.sampleAcrossLongitude(x, z, polarEdgeNoiseAt);
    return Math.max(0, Math.min(1, u + 4 * u * (1 - u) * 0.36 * edge));
  }

  /** 极区影响强度（0 为中低纬原地形，1 为极核） */
  polarClimateAt(x, z) {
    const u = this.polarProgressAt(x, z);
    return u >= 1 ? 0 : 1 - smooth01(u);
  }

  /** 极核材质收拢权重：仅在紧贴极点的蜿蜒内核收拢岩性斑块，在极点单行精确归零 */
  polarMaterialWeightAt(x, z) {
    if (!this.polarClimateWidth) return 1;
    const u = this.polarProgressAt(x, z);
    return u >= 0.25 ? 1 : smooth01(u / 0.25);
  }

  /** 全星球通用极地地势平滑化：宽域二维蜿蜒削减陡峰/岛链，贴合当地基准面并在极点单行收拢 */
  shapePolarHeight(x, z, rawHeight) {
    const distance = Math.min(z + this.halfSize, this.halfSize - 1 - z);
    if (distance >= this.polarClimateWidth) return rawHeight;
    const poleCap = this.polarHeight[Number(z >= 0)];
    const cap = poleCap + 0.5;
    if (distance <= 0) return cap;

    const u = this.polarProgressAt(x, z);
    const { type, seaLevel } = this.planet;
    const coreWidth = Math.max(2, Math.min(20, this.polarClimateWidth * 0.1));
    const coreFade = smooth01(distance / coreWidth);
    const undulation = this.sampleAcrossLongitude(x, z, polarUndulationAt) * coreFade;

    if (type === 'life') {
      const reliefKeep = smooth01((u - 0.18) / 0.78);
      const basinKeep = smooth01((u - 0.14) / 0.28);
      const tempered = seaLevel
        + Math.max(0, rawHeight - seaLevel) * reliefKeep
        + Math.min(0, rawHeight - seaLevel) * basinKeep;
      return tempered + ((cap - seaLevel) + undulation) * (1 - reliefKeep);
    }

    if (type === 'ice') {
      if (poleCap <= FROZEN_SEA_HEIGHT) {
        return FROZEN_SEA_HEIGHT + (rawHeight - FROZEN_SEA_HEIGHT) * smooth01((u - 0.12) / 0.84);
      }
      const reliefKeep = smooth01((u - 0.18) / 0.78);
      return Math.max(FROZEN_SEA_HEIGHT, mix(cap + undulation * 0.75, rawHeight, reliefKeep));
    }

    if (type === 'ocean') {
      const shoal = seaLevel - 8;
      const islandKeep = smooth01((u - 0.28) / 0.70);
      const submerged = rawHeight > shoal ? shoal + (rawHeight - shoal) * islandKeep : rawHeight;
      const seabedKeep = smooth01((u - 0.16) / 0.80);
      return Math.min(seaLevel - 2 + Math.max(0, rawHeight - (seaLevel - 2)) * islandKeep,
        mix(cap + undulation * 0.7, submerged, seabedKeep));
    }

    if (type === 'scorched') {
      if (poleCap < seaLevel) {
        const shoal = seaLevel - 3;
        const ridgeKeep = smooth01((u - 0.26) / 0.72);
        const submerged = rawHeight > shoal ? shoal + (rawHeight - shoal) * ridgeKeep : rawHeight;
        const bedKeep = smooth01((u - 0.16) / 0.80);
        const blended = mix(cap + undulation * 0.65, submerged, bedKeep);
        return u <= 0.22 ? Math.min(seaLevel - 1.2, blended) : blended;
      }
      const reliefKeep = smooth01((u - 0.18) / 0.78);
      const basinKeep = smooth01((u - 0.16) / 0.30);
      const tempered = seaLevel
        + Math.max(0, rawHeight - seaLevel) * reliefKeep
        + Math.min(0, rawHeight - seaLevel) * basinKeep;
      return tempered + ((cap - seaLevel) + undulation * 0.75) * (1 - reliefKeep);
    }

    // mineral & desert：削平构造断阶/高耸风蚀台地与斜沙丘波峰，柔和过渡到当地极圈基准面
    const reliefKeep = smooth01((u - 0.18) / 0.78);
    const amp = type === 'desert' ? 0.7 : 0.85;
    return mix(cap + undulation * amp, rawHeight, reliefKeep);
  }

  /** 生命星球冰封海洋冰盖下方的真实海床高度，用于保留高纬与极地冰盖下的海水深度 */
  lifePolarUnfrozenHeightAt(x, z) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const seam = this.longitudeBlend(x);
    let raw = this.rawHeightAt(x, z);
    if (seam) raw = mix(raw, this.rawHeightAt(x - this.surfaceSize, z), seam);
    return Math.max(2, Math.floor(this.shapePolarHeight(x, z, raw)));
  }

  /** 生命星球等效纬度（0 为赤道，1 为极点），含跨经线连续的蜿蜒等温线扰动 */
  effectiveLatitudeAt(x, z) {
    if (this.surfaceSize === null) return 0;
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const rawLat = Math.abs(z + 0.5) / this.halfSize;
    const edgeFade = rawLat <= 0.20 ? 0 : smooth01((rawLat - 0.20) / 0.08) * this.polarMaterialWeightAt(x, z);
    return edgeFade === 0
      ? rawLat
      : Math.max(0, Math.min(1, rawLat + this.sampleAcrossLongitude(x, z, climateEdgeNoiseAt) * 0.045 * edgeFade));
  }

  /** 生命星球热带地形收缓权重（1 为热带核心，0 为温带/寒带），用于减少热带高山并抬高裸岩线 */
  tropicalReliefWeightAt(x, z) {
    if (this.planet.type !== 'life' || this.surfaceSize === null) return 0;
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const rawLat = Math.abs(z + 0.5) / this.halfSize;
    if (rawLat <= 0.21) return 1;
    if (rawLat >= 0.40) return 0;
    return 1 - smooth01((this.effectiveLatitudeAt(x, z) - 0.24) / 0.13);
  }

  /** 生命星球气候带：按纬度自赤道向两极依次为热带、温带、寒带，带自然蜿蜒等温线 */
  climateZoneAt(x, z) {
    if (this.planet.type !== 'life') return null;
    if (this.surfaceSize === null) return 'tropical';
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const rawLat = Math.abs(z + 0.5) / this.halfSize;
    // 等温线扰动最多 ±0.0225 纬度，远离过渡带时直接返回，避免逐列生成时的噪声开销。
    if (rawLat < 0.27) return 'tropical';
    if (rawLat >= 0.705) return 'frigid';
    const effLat = this.effectiveLatitudeAt(x, z);
    if (effLat < 0.30) return 'tropical';
    if (effLat < 0.68) return 'temperate';
    return 'frigid';
  }

  /** 生命星球综合湿度：结合大尺度湿度场、大尺度大陆性（内陆偏干/沿海偏湿）与热带信风带干湿梯度 */
  lifeEffectiveMoistureAt(x, z, climate, continent = null) {
    let moisture = this.sampleAcrossLongitude(x, z, lifeMoistureAt);
    const cont = continent ?? this.sampleAcrossLongitude(x, z, continentAt);
    // 海陆效应保持柔和，避免把中尺度的海岸起伏直接刻成碎片化的群系斑块
    moisture -= (cont - 0.48) * 0.16;
    // 热带内哈德莱环流微调：赤道附近略湿润（雨林/季雨林），副热带边缘略干燥（草原/沙漠）
    if (climate === 'tropical' && this.surfaceSize !== null) {
      const rawLat = Math.abs(z + 0.5) / this.halfSize;
      moisture += (0.14 - rawLat) * 0.24;
    }
    return Math.max(0, Math.min(1, moisture));
  }

  /** 快速判断生命星球坐标是否属于寒带，用于海洋冻结判定 */
  isLifeFrigidAt(x, z) {
    if (this.planet.type !== 'life' || this.surfaceSize === null) return false;
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const rawLat = Math.abs(z + 0.5) / this.halfSize;
    if (rawLat < 0.65) return false;
    if (rawLat >= 0.705) return true;
    return this.climateZoneAt(x, z) === 'frigid';
  }

  /** 局部雪线高度：热带完全不生成雪顶高山；温带亚热带边缘向高纬平滑压低，两极进一步收拢 */
  snowLineAt(x, z) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    let base = (this.planet.type === 'ice' ? 76 : 86) + DEPTH;
    if (this.planet.type === 'life' && this.surfaceSize !== null) {
      const effLat = this.effectiveLatitudeAt(x, z);
      if (effLat < 0.30) return Infinity;
      if (effLat < 0.38) {
        // 温带紧邻热带的暖亚热带边缘雪线极高，再平滑过渡到温带主雪线，避免气候带边界出现雪线断崖。
        base = mix(142 + DEPTH, 85 + DEPTH, smooth01((effLat - 0.30) / 0.08));
      } else if (effLat < 0.68) {
        base = mix(85 + DEPTH, 82 + DEPTH, smooth01((effLat - 0.38) / 0.30));
      } else {
        base = mix(82 + DEPTH, 72 + DEPTH, smooth01((effLat - 0.68) / 0.06));
      }
    }
    const pw = this.polarMaterialWeightAt(x, z);
    const line = pw === 0 ? base : base + this.sampleAcrossLongitude(x, z, snowLineOffsetAt) * pw;
    if (!this.polarClimateWidth || this.planet.type !== 'life') return line;
    const polar = this.polarClimateAt(x, z);
    return polar > 0 ? mix(line, 62 + DEPTH, smooth01(polar / 0.46)) : line;
  }

  canonicalHeightAt(x, z) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    return this.heightAt(x, z);
  }

  /** 四邻域最大高度落差，用于判断高山陡坡露岩与缓坡积雪深度 */
  slopeAt(x, z, height = this.canonicalHeightAt(x, z)) {
    return Math.max(
      Math.abs(this.canonicalHeightAt(x + 1, z) - height),
      Math.abs(this.canonicalHeightAt(x - 1, z) - height),
      Math.abs(this.canonicalHeightAt(x, z - 1) - height),
      Math.abs(this.canonicalHeightAt(x, z + 1) - height),
    );
  }

  /**
   * 参照原版 1.18+ 雪山：
   * - 雪岭缓坡/山顶生成 3~6 格厚整格雪块，表面铺 1/8 格顶层雪；陡崖（slope >= 4）裸露岩石
   * - 雪线下方过渡带（snowLine - 6 .. snowLine）在岩石/草地上铺设参差的 1/8 格顶层雪
   * - 冰封雪原生成 2~3 格积雪覆于冰层之上，并带风吹薄雪层
   */
  snowColumnAt(wx, wz, height, surface) {
    if (this.planet.type === 'life' && this.surfaceSize !== null && this.climateZoneAt(wx, wz) === 'tropical') {
      return null;
    }
    if (surface === SNOW_RIDGE) {
      const slope = this.slopeAt(wx, wz, height);
      if (slope >= 3) return { snowBlocks: 0, snowCap: false, bareRock: true };
      const snowLine = this.snowLineAt(wx, wz);
      const alt = smooth01((height - snowLine) / 34);
      const drift = this.sampleAcrossLongitude(wx, wz, snowDriftAt);
      if (slope === 2) {
        if (alt < 0.14 && drift < 0.28) return { snowBlocks: 0, snowCap: false, bareRock: true };
        const snowBlocks = Math.min(5, 2 + Math.round(alt * 1.8 + drift));
        return { snowBlocks, snowCap: drift > 0.45, bareRock: false };
      }
      const snowBlocks = Math.min(6, 3 + Math.round(alt * 2 + drift * 1.3));
      return { snowBlocks, snowCap: drift > 0.32, bareRock: false };
    }

    if (surface === SNOW_FIELD) {
      const slope = this.slopeAt(wx, wz, height);
      const drift = this.sampleAcrossLongitude(wx, wz, snowDriftAt);
      const snowBlocks = 2 + (drift > 0.55 ? 1 : 0);
      return { snowBlocks, snowCap: slope <= 1 && drift > 0.48, bareRock: false };
    }

    if (this.planet.type === 'life' && (surface === RIDGE || surface === GRAVEL_PEAK || surface.snowable)) {
      const snowLine = this.snowLineAt(wx, wz);
      if (height >= snowLine - 6 && height < snowLine) {
        const slope = this.slopeAt(wx, wz, height);
        if (slope <= 2) {
          const bandT = (height - (snowLine - 6)) / 6;
          const drift = this.sampleAcrossLongitude(wx, wz, snowDriftAt);
          if (drift < bandT * 0.85) return { snowBlocks: 0, snowCap: true, bareRock: false };
        }
      }
      if (this.polarClimateWidth && height > this.planet.seaLevel + 1) {
        const polar = this.polarClimateAt(wx, wz);
        if (polar >= 0.22 && polar < 0.46) {
          const slope = this.slopeAt(wx, wz, height);
          if (slope <= 2) {
            const polarT = (polar - 0.22) / 0.24;
            const drift = this.sampleAcrossLongitude(wx, wz, snowDriftAt);
            if (drift < polarT * 0.82) return { snowBlocks: 0, snowCap: true, bareRock: false };
          }
        }
      }
      if (surface.climate === 'frigid' && height > this.planet.seaLevel + 1) {
        const slope = this.slopeAt(wx, wz, height);
        if (slope <= 1) {
          const drift = this.sampleAcrossLongitude(wx, wz, snowDriftAt);
          const threshold = surface === PERMAFROST_PLAIN ? 0.56 : surface === TUNDRA ? 0.44 : 0.26;
          if (drift < threshold) return { snowBlocks: 0, snowCap: true, bareRock: false };
        }
      }
    }
    return null;
  }

  surfaceAt(x, z, height) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const waterfall = this.waterfallColumnAt(x, z);
    if (waterfall) return waterfall.surface;
    const { type, seaLevel } = this.planet;
    if (type === 'scorched') {
      // 极核收拢为统一玄武岩盖或熔岩海床，避免球面贴图最外圈出现经度条纹。
      const polar = this.polarMaterialWeightAt(x, z);
      const rock = mix(0.5, this.sampleAcrossLongitude(x, z, scorchedRockAt), polar);
      const patch = mix(0.5, this.sampleAcrossLongitude(x, z, scorchedPatchAt), polar);
      const vent = mix(0, this.sampleAcrossLongitude(x, z, scorchedVentAt), polar);
      if (height < seaLevel) return SCORCHED_BED;
      if (height <= seaLevel + 2 && vent > 0.34) return MAGMA_SHORE;
      if (vent >= 0.76) return MAGMA_FIELD;
      if (height >= 72 + DEPTH) return rock >= 0.56 ? GRANITE_RIDGE : BASALT_RIDGE;
      if (patch >= 0.76) return GRANITE_PLAIN;
      if (patch <= 0.24) return GRAVEL_FIELD;
      return rock >= 0.44 ? BASALT_FIELD : BLACKSTONE_PLAIN;
    }
    if (type === 'mineral') {
      // 极核收拢为统一砾石盖，避免贴图最外圈颜色随经度跳变。
      const rocky = mix(0.5, this.sampleAcrossLongitude(x, z, mineralRockAt), this.polarMaterialWeightAt(x, z));
      if (height >= 68 + DEPTH) return rocky >= 0.72 ? ROCK_MOUNTAIN : GRAVEL_PLATEAU;
      return rocky >= 0.72 ? ROCK_PLAIN : GRAVEL_PLAIN;
    }
    if (type === 'desert') return height >= 48 + DEPTH ? DUNES : DUNE_VALLEY;
    if (type === 'ice') {
      if (height <= FROZEN_SEA_HEIGHT) return FROZEN_SEA;
      if (height >= this.snowLineAt(x, z)) return SNOW_RIDGE;
      if (height >= 62 + DEPTH) return GLACIER;
      // 用噪声的等值线在沿海低地找到蜿蜒的河道；极核内部收拢为连续雪原。
      if (height <= FROZEN_SEA_HEIGHT + 7 && this.polarClimateAt(x, z) < 0.65) {
        if (Math.abs(this.sampleAcrossLongitude(x, z, frozenRiverOffsetAt)) < 0.044) return FROZEN_RIVER;
      }
      return SNOW_FIELD;
    }
    if (type === 'ocean') {
      const gravel = mix(0.5, this.sampleAcrossLongitude(x, z, seabedGravelAt), this.polarMaterialWeightAt(x, z));
      if (height <= seaLevel - 16) return gravel >= 0.6 ? GRAVEL_FLOOR : OCEAN_FLOOR;
      if (height < seaLevel) return gravel >= 0.66 ? GRAVEL_FLOOR : SHALLOWS;
      return height <= seaLevel + 3 ? COAST : ISLAND;
    }
    // 寒带海面覆盖海冰，冰盖与海平面齐平；冰下仍按真实海床填充海水。
    if (height === seaLevel && this.isLifeFrigidAt(x, z)
      && this.lifePolarUnfrozenHeightAt(x, z) < seaLevel) return FROZEN_SEA;
    if (this.polarClimateWidth) {
      const polar = this.polarClimateAt(x, z);
      if (polar >= 0.46 && height > seaLevel) {
        return height >= this.snowLineAt(x, z) ? SNOW_RIDGE : SNOW_FIELD;
      }
    }
    if (height >= this.snowLineAt(x, z)) return SNOW_RIDGE;
    // 热带林线更高，仅少数较高山峰裸露岩石；温带与寒带保持原有岩岭海拔。
    const rockLine = mix(70 + DEPTH, 82 + DEPTH, this.tropicalReliefWeightAt(x, z));
    if (height >= rockLine) {
      if (height >= rockLine + 4 && this.polarClimateAt(x, z) === 0
        && this.sampleAcrossLongitude(x, z, mountainGravelAt) >= 0.64) return GRAVEL_PEAK;
      return RIDGE;
    }
    const continent = this.sampleAcrossLongitude(x, z, continentAt);
    const climate = this.climateZoneAt(x, z);
    let moisture = this.lifeEffectiveMoistureAt(x, z, climate, continent);
    const variant = this.sampleAcrossLongitude(x, z, lifeVariantAt);
    const spawnDist = Math.hypot(x - HOME_X, z - HOME_Z);
    if (spawnDist < 64) {
      const safe = smooth01(1 - spawnDist / 64);
      moisture = mix(moisture, Math.max(0.56, Math.min(0.76, moisture)), safe);
    }
    const lowWet = height >= seaLevel && height <= seaLevel + 7;
    const isTropicalSwamp = climate === 'tropical' && lowWet && spawnDist >= 56 && moisture >= 0.62 && variant < 0.44;
    const isTemperateSwamp = climate === 'temperate' && lowWet && moisture >= 0.62 && variant < 0.41;

    if (height <= seaLevel + 3) {
      const patch = this.sampleAcrossLongitude(x, z, shorePatchAt);
      const rock = this.sampleAcrossLongitude(x, z, shoreRockAt);
      const inlandWater = continent >= 0.39;
      if (height < seaLevel) {
        if (inlandWater) {
          if (patch >= 0.63 || (patch >= 0.56 && rock > 0.64)) return ROCK_BED;
          if (patch >= 0.48) return GRAVEL_BED;
          if (patch < 0.42) return MUD_BED;
          return SAND_BED;
        }
        if (climate === 'tropical') {
          if (patch >= 0.76) return TROPICAL_OCEAN_ROCK;
          if (patch >= 0.52) return TROPICAL_OCEAN_GRAVEL;
          return TROPICAL_OCEAN;
        }
        if (climate === 'temperate') {
          if (patch >= 0.78) return TEMPERATE_OCEAN_ROCK;
          if (patch < 0.32) return TEMPERATE_OCEAN_SAND;
          return TEMPERATE_OCEAN;
        }
        return FROZEN_SEA;
      }
      // 沼泽低地直接衔接水岸，不再被沙岸/乱石岸切分成零碎细带
      if (isTropicalSwamp) return TROPICAL_SWAMP;
      if (isTemperateSwamp) return TEMPERATE_SWAMP;
      if (!inlandWater) {
        if (patch >= 0.72 || (height <= seaLevel + 2 && rock > 0.74)) return ROCK_SHORE;
        if (height <= seaLevel + 1 && patch < 0.22) return MUD_BANK;
        if (height <= seaLevel + 1) return COAST;
      } else {
        if ((height <= seaLevel + 3 && patch >= 0.66) || (height <= seaLevel + 2 && rock > 0.68)) return ROCK_SHORE;
        if (height <= seaLevel + 2 && patch < 0.39) return MUD_BANK;
        if (height <= seaLevel + 1 && patch >= 0.39 && patch < 0.57) return COAST;
      }
    }

    if (climate === 'tropical') {
      if (isTropicalSwamp) return TROPICAL_SWAMP;
      if (moisture < 0.34) {
        return variant >= 0.62 ? TROPICAL_RED_DESERT : TROPICAL_DESERT;
      }
      if (moisture < 0.54) return TROPICAL_SAVANNA;
      if (moisture < 0.70) return TROPICAL_SEASONAL;
      return TROPICAL_RAINFOREST;
    }

    if (climate === 'temperate') {
      if (isTemperateSwamp) return TEMPERATE_SWAMP;
      if (moisture < 0.21) return TEMPERATE_STEPPE;
      if (moisture < 0.45) return TEMPERATE_PLAINS;
      if (variant >= 0.76) return DARK_FOREST;
      if (variant >= 0.54) return POPLAR_GROVE;
      if (variant >= 0.30) return BIRCH_FOREST;
      return TEMPERATE_FOREST;
    }

    // 寒带（frigid）：随纬度自低向高自然过渡为针叶林/寒带草原 -> 寒带苔原 -> 冻土层 -> 极地雪原
    const polarLat = this.surfaceSize === null ? 0.75 : Math.abs(z + 0.5) / this.halfSize;
    const coldLat = smooth01((polarLat - 0.68) / 0.24);
    if ((coldLat >= 0.68 && moisture < 0.46) || moisture < 0.19) return PERMAFROST_PLAIN;
    if ((coldLat >= 0.48 && moisture < 0.64) || moisture < 0.34) return TUNDRA;
    if (moisture < 0.57) return COLD_STEPPE;
    return TAIGA;
  }

  frozenWaterDepth(x, z, surface) {
    if (surface === FROZEN_RIVER) return 4;
    if (surface !== FROZEN_SEA) return 0;
    // 海岸保留浅水，洼地越深，冰盖下的水层越厚。
    const relief = this.sampleAcrossLongitude(x, z, frozenReliefAt);
    return 3 + Math.floor(smooth01(-relief / 14) * 9);
  }

  treeChanceForSurface(surface, x = null, z = null) {
    let chance = 0;
    if (surface.treeDensity !== undefined) chance = this.treeChance * surface.treeDensity;
    else if (surface === WOODLAND) chance = this.treeChance;
    else if (surface === GRASSLAND) chance = this.treeChance * 0.27;
    if (chance > 0 && this.polarClimateWidth && x !== null && z !== null) {
      const polar = this.polarClimateAt(x, z);
      if (polar > 0.12) chance *= 1 - smooth01((polar - 0.12) / 0.30);
    }
    return chance;
  }

  treeSpeciesForSurface(surface, x, z) {
    const list = surface.trees;
    if (!list || !list.length) return 'oak';
    if (list.length === 1) return list[0];
    const pick = hash2(x, z, this.seed ^ 0x39e5);
    return pick < 0.68 ? list[0] : list[1];
  }

  giantTreeChanceFor(species, surface) {
    if (!canSpeciesGrowGiant(species)) return 0;
    if (surface === TROPICAL_RAINFOREST || surface === TAIGA || surface === DARK_FOREST) return 0.11;
    return 0.07;
  }

  // 区块中的树与高空预览使用同一树根、树种和树高。
  treeAt(x, z, result = {}) {
    if (!this.treeChance) return null;
    let flipZ = false;
    if (this.outsideChart(x, z)) ({ x, z, flipZ } = surfaceBlock(x, z, this.surfaceSize));
    const roll = hash2(x, z, this.seed ^ 0xf4ad);
    if (roll >= this.treeChance * 1.4) return null;
    const height = this.heightAt(x, z);
    const surface = this.surfaceAt(x, z, height);
    if (roll >= this.treeChanceForSurface(surface, x, z)) return null;
    const species = this.treeSpeciesForSurface(surface, x, z);
    const def = TREE_SPECIES[species] ?? TREE_SPECIES.oak;
    const leaves = species === 'poplar'
      ? pickPoplarLeaves(hash2(x, z, this.seed ^ 0x4b93))
      : def.leaves;
    let giant = false;
    const giantChance = this.giantTreeChanceFor(species, surface);
    if (giantChance > 0 && hash2(x, z, this.seed ^ 0x8e3d) < giantChance) {
      // 确认 2×2 树基落在平缓陆地上，避免巨树悬空或探入水面
      const h10 = this.heightAt(x + 1, z);
      const h01 = this.heightAt(x, z + 1);
      const h11 = this.heightAt(x + 1, z + 1);
      const minH = Math.min(height, h10, h01, h11);
      const maxH = Math.max(height, h10, h01, h11);
      if (minH >= this.planet.seaLevel && maxH - minH <= 2 && height + def.giantMaxTrunk + 8 < HEIGHT) {
        giant = true;
      }
    }
    const minTrunk = giant ? def.giantMinTrunk : def.minTrunk;
    const maxTrunk = giant ? def.giantMaxTrunk : def.maxTrunk;
    result.height = height;
    result.species = species;
    result.leaves = leaves;
    result.giant = giant;
    result.trunk = minTrunk + Math.floor(hash2(x, z, this.seed ^ 0x6529) * (maxTrunk - minTrunk + 1));
    result.x = x;
    result.z = z;
    result.flipZ = flipZ;
    return result;
  }

  isDeepslateAt(x, y, z) {
    if (y <= DEEPSLATE_TOP - 3) return true;
    if (y > DEEPSLATE_TOP + 2) return false;
    // 在 y = 26..30 之间锯齿过渡，还原原版深板岩过渡带
    const t = (DEEPSLATE_TOP + 2 - y) / 5;
    return hash3(x, y, z, this.seed ^ 0x51a7) < t;
  }

  /** 地下沙砾团块：用低频三维噪声形成原版风格的碎石包 */
  gravelAt(x, y, z) {
    if (y <= 2) return false;
    const n = valueNoise3D(x * 0.08 + 13, y * 0.12 - 7, z * 0.08 + 29, this.seed ^ 0x5f2b);
    return n > 0.76;
  }

  /** 干涸的岩浆管道：岩层中的薄层状玄武岩脉络 */
  basaltAt(x, y, z) {
    if (y <= 2) return false;
    const n = valueNoise3D(x * 0.052 + 17, y * 0.043 - 29, z * 0.052 + 43, this.seed ^ 0x6b3f);
    if (Math.abs(n - 0.5) > 0.028) return false;
    return hash3(x >> 2, y >> 2, z >> 2, this.seed ^ 0x9a27) < 0.42;
  }

  /**
   * 分散矿物：实心岩石层概率下调（rock），紧贴矿道的岩壁壳层更集中（wall）。
   * 矿种构成用归一化阈值决定，与密度无关，因此各星球的煤/铁/金/钻石比例保持不变。
   */
  oreAt(x, y, z, type, deepslate = false, inTunnelWall = false) {
    const mineral = type === 'mineral';
    const scorched = type === 'scorched';
    const table = inTunnelWall ? ORE_DENSITY.wall : ORE_DENSITY.rock;
    const vein = table[type] ?? table.life;
    if (vein <= 0) return BLOCK.AIR;
    const scale = mineral ? 3 : 2;
    const r = hash3(Math.floor(x / scale), y >> 1, Math.floor(z / scale), this.seed ^ 0x6957);
    if (r >= vein) return BLOCK.AIR;
    if (hash3(x, y, z, this.seed ^ 0xb97e) >= 0.83) return BLOCK.AIR;
    const u = r / vein;

    if (mineral || scorched) {
      // 钻石仅在深层生成；黄金在深层拥有更高的生成概率。
      // 炙热星球整体略富集钻石与黄金，但仍低于旧版矿藏星球的概率。
      const mix_ = ORE_MIX.rich[scorched ? 'scorched' : 'mineral'];
      if (deepslate && u < mix_.deepDiamond) return BLOCK.DEEPSLATE_DIAMOND_ORE;
      if (deepslate && u < mix_.deepGold) return BLOCK.DEEPSLATE_GOLD_ORE;
      if (!deepslate && y <= 54 + DEPTH && u < mix_.upperGold) return BLOCK.GOLD_ORE;
      if (u < mix_.iron) return deepslate ? BLOCK.DEEPSLATE_IRON_ORE : BLOCK.IRON_ORE;
      return deepslate ? BLOCK.DEEPSLATE_COAL_ORE : BLOCK.COAL_ORE;
    }
    const mix_ = ORE_MIX.plain;
    if (deepslate) {
      if (u < mix_.deepDiamond) return BLOCK.DEEPSLATE_DIAMOND_ORE;
      if (u < mix_.deepGold) return BLOCK.DEEPSLATE_GOLD_ORE;
      if (u < mix_.iron) return BLOCK.DEEPSLATE_IRON_ORE;
      return BLOCK.DEEPSLATE_COAL_ORE;
    }
    if (y <= 48 + DEPTH && u < mix_.upperGold) return BLOCK.GOLD_ORE;
    if (y <= 64 + DEPTH && u < mix_.upperIron) return BLOCK.IRON_ORE;
    return BLOCK.COAL_ORE;
  }

  /**
   * 自然地底矿道的归一化距离（纯函数，跨区块一致）：
   * < 1 为矿道空腔，< TUNNEL_WALL 为紧贴矿道的岩壁壳层，其余为实心岩石。
   * 命中任意一组管道即提前返回，避免在远离矿道的岩石里多算噪声。
   */
  inTunnelWallAt(wx, y, wz) {
    if (y < TUNNEL_MIN_Y) return false;
    const blend = this.longitudeBlend(wx);
    const wrapWx = blend ? wx - this.surfaceSize : 0;
    for (const set of TUNNEL_SETS) {
      const a = this.tunnelSample(set, set.a, wx, y, wz, blend, wrapWx);
      if (Math.abs(a - 0.5) >= set.band * TUNNEL_WALL) continue;
      const b = this.tunnelSample(set, set.b, wx, y, wz, blend, wrapWx);
      if (Math.abs(b - 0.5) < set.band * TUNNEL_WALL) return true;
    }
    return false;
  }

  tunnelSample(set, field, wx, y, wz, blend, wrapWx) {
    const seed = this.seed ^ field.seed;
    const ay = y * set.yScale + field.y;
    const z = wz * set.scale + field.z;
    const value = valueNoise3D(wx * set.scale + field.x, ay, z, seed);
    if (!blend) return value;
    return mix(value, valueNoise3D(wrapWx * set.scale + field.x, ay, z, seed), blend);
  }

  /**
   * 在沙漠、冰封和海洋星球地下生成成脉延伸的自然矿藏。
   * 矿脉只从矿道壁壳层里发芽，并沿着岩壁生长；离开岩壁即停止，
   * 因此矿物集中在矿道壁上，实心岩石层里几乎不再出现矿脉。
   */
  placeOreVeins(data, bx, bz) {
    const chunks = this.surfaceSize === null ? 0 : Math.max(1, Math.round(this.surfaceSize / CHUNK));
    let tcx = Math.round(bx / CHUNK), tcz = Math.round(bz / CHUNK);
    if (chunks) {
      const half = chunks / 2;
      tcx = ((tcx + half) % chunks + chunks) % chunks - half;
      tcz = ((tcz + half) % chunks + chunks) % chunks - half;
    }
    const tx = tcx * CHUNK, tz = tcz * CHUNK;
    const place = (wx, y, wz, regular, deepslate) => {
      const lx = wx - tx, lz = wz - tz;
      if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 2 || y >= HEIGHT) return;
      if (!this.inTunnelWallAt(wx, y, wz)) return;
      const i = lz * CHUNK + lx + y * LAYER;
      const cur = data[i];
      if (cur === BLOCK.DEEPSLATE) data[i] = deepslate;
      else if (cur === BLOCK.STONE && regular !== BLOCK.DIAMOND_ORE) data[i] = regular;
    };
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const scx = tcx + ox, scz = tcz + oz;
        const rng = veinRandom((hash2(scx, scz, this.seed ^ 0x4d17) * 4294967296) >>> 0);
        const sbx = scx * CHUNK, sbz = scz * CHUNK;
        // 矿脉只在地表覆盖层与水层之下的岩层里生长：取区块内最低地表再下探，保证落在矿道可能出现的深度。
        let ground = Infinity;
        for (let gz = 0; gz <= CHUNK; gz += 4) {
          for (let gx = 0; gx <= CHUNK; gx += 4) {
            ground = Math.min(ground, this.heightAt(sbx + gx, sbz + gz));
          }
        }
        for (const kind of ORE_VEINS) {
          const count = kind.chance ? (rng() < kind.chance ? 1 : 0) : kind.count;
          for (let n = 0; n < count; n++) {
            const topY = Math.min(kind.maxY, Math.max(6, ground - 24));
            const steps = kind.minSize + Math.floor(rng() * (kind.maxSize - kind.minSize + 1));
            let dx = rng() * 2 - 1, dy = (rng() * 2 - 1) * 0.6, dz = rng() * 2 - 1;
            const len = Math.hypot(dx, dy, dz) || 1;
            dx /= len; dy /= len; dz /= len;
            // 锚点必须落在矿道壁壳层里，最多尝试若干次，找不到就放弃这条矿脉。
            let x = 0, y = 0, z = 0, anchored = false;
            for (let attempt = 0; attempt < VEIN_ANCHOR_TRIES && !anchored; attempt++) {
              x = sbx + rng() * CHUNK;
              z = sbz + rng() * CHUNK;
              y = 5 + rng() * Math.max(1, topY - 5);
              anchored = this.inTunnelWallAt(Math.floor(x), Math.floor(y), Math.floor(z));
            }
            if (!anchored) continue;
            let px = Math.floor(x), py = Math.floor(y), pz = Math.floor(z);
            let misses = 0;
            for (let step = 0; step < steps && misses < VEIN_WALL_MISSES; step++) {
              const inWall = this.inTunnelWallAt(px, py, pz);
              misses = inWall ? 0 : misses + 1;
              if (inWall) {
                place(px, py, pz, kind.regular, kind.deepslate);
                if (rng() < 0.55) {
                  const axis = Math.floor(rng() * 3);
                  const sign = rng() < 0.5 ? -1 : 1;
                  place(px + (axis === 0 ? sign : 0), py + (axis === 1 ? sign : 0),
                    pz + (axis === 2 ? sign : 0), kind.regular, kind.deepslate);
                }
              }
              dx += (rng() - 0.5) * 0.5;
              dy += (rng() - 0.5) * 0.32;
              dz += (rng() - 0.5) * 0.5;
              const inv = 1 / (Math.hypot(dx, dy, dz) || 1);
              dx *= inv; dy *= inv; dz *= inv;
              x += dx; y += dy; z += dz;
              if (y < 3) { y = 3; dy = Math.abs(dy); }
              if (y > topY) { y = topY; dy = -Math.abs(dy); }
              const nx = Math.floor(x), ny = Math.floor(y), nz = Math.floor(z);
              // 补齐斜向跨格时的中间方块，保证矿脉在六邻域上连续。
              let cx = px, cy = py, cz = pz;
              if (nx !== cx) { place(nx, cy, cz, kind.regular, kind.deepslate); cx = nx; }
              if (nz !== cz) { place(cx, cy, nz, kind.regular, kind.deepslate); cz = nz; }
              if (ny !== cy) { place(cx, ny, cz, kind.regular, kind.deepslate); cy = ny; }
              px = cx; py = cy; pz = cz;
            }
          }
        }
      }
    }
  }

  generateChunk(cx, cz, data) {
    const { type, seaLevel, richness } = this.planet;
    const life = type === 'life';
    const mineral = type === 'mineral';
    const scorched = type === 'scorched';
    const frozen = type === 'ice';
    const mine = MINE_TYPES.has(type);
    const bx = cx * CHUNK;
    const bz = cz * CHUNK;
    const plantChance = life ? RICHNESS[richness].plants : 0;
    const caveThreshold = mineral || scorched ? 0.72 : mine ? 0.79 : 0.77;
    const caveSeed = this.seed ^ 0x8034;
    const offChart = this.outsideChart(bx, bz);
    data.fill(BLOCK.AIR);

    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        let wx = bx + x;
        let wz = bz + z;
        if (offChart) ({ x: wx, z: wz } = surfaceBlock(wx, wz, this.surfaceSize));
        const column = z * CHUNK + x;
        const height = this.heightAt(wx, wz);
        const surface = this.surfaceAt(wx, wz, height);
        const checkSnow = frozen
          ? height >= FROZEN_SEA_HEIGHT + 1
          : life && (surface === SNOW_RIDGE || surface === SNOW_FIELD || surface.climate === 'frigid' || height >= 74 + DEPTH
            || (this.polarClimateWidth > 0 && height > seaLevel + 1
              && Math.min(wz + this.halfSize, this.halfSize - 1 - wz) < this.polarClimateWidth));
        const snow = checkSnow
          ? this.snowColumnAt(wx, wz, height, surface)
          : null;
        let coverDepth = surface.depth;
        if (surface === SNOW_RIDGE) coverDepth = snow?.bareRock ? 0 : (snow?.snowBlocks ?? surface.depth);
        else if (surface === SNOW_FIELD) coverDepth = (snow?.snowBlocks ?? 2) + 2;
        let waterDepth = frozen ? this.frozenWaterDepth(wx, wz, surface) : 0;
        if (life && surface === FROZEN_SEA) {
          const bed = this.lifePolarUnfrozenHeightAt(wx, wz);
          if (bed < height) {
            coverDepth = height - bed >= 4 && this.polarClimateAt(wx, wz) >= 0.58 ? 2 : 1;
            waterDepth = Math.max(0, height - coverDepth - bed);
          }
        }
        const coverBase = Math.max(0, height - coverDepth);
        const stoneTop = Math.max(0, coverBase - waterDepth);
        const caveMargin = Math.max(4, coverDepth + 2);
        const caveTop = mineral || scorched || (life && height >= seaLevel + 6)
          ? height - caveMargin
          : mine ? Math.max(0, stoneTop - 4) : 0;
        const caveX = wx * 0.057;
        const caveZ = wz * 0.057;
        const caveSeam = this.longitudeBlend(wx);
        const wrapWx = wx - this.surfaceSize;
        const wrapCaveX = wrapWx * 0.057;
        const caveCol = caveTop >= 3 ? makeColumnNoise3D(caveX, caveZ, 0.085, 0, caveSeed) : null;
        const wrapCaveCol = caveSeam && caveTop >= 3 ? makeColumnNoise3D(wrapCaveX, caveZ, 0.085, 0, caveSeed) : null;
        const basaltCol = stoneTop > 2 ? makeColumnNoise3D(wx * 0.052 + 17, wz * 0.052 + 43, 0.043, -29, this.seed ^ 0x6b3f) : null;
        const gravelCol = stoneTop > 2 ? makeColumnNoise3D(wx * 0.08 + 13, wz * 0.08 + 29, 0.12, -7, this.seed ^ 0x5f2b) : null;
        // 自然矿道：三组不同尺度的管道，所有星球的地底都会生成。
        const tunnelCols = caveTop >= TUNNEL_MIN_Y ? TUNNEL_SETS.map((set) => {
          const seed = this.seed;
          return {
            set,
            a: makeColumnNoise3D(wx * set.scale + set.a.x, wz * set.scale + set.a.z, set.yScale, set.a.y, seed ^ set.a.seed),
            b: makeColumnNoise3D(wx * set.scale + set.b.x, wz * set.scale + set.b.z, set.yScale, set.b.y, seed ^ set.b.seed),
            wrapA: caveSeam ? makeColumnNoise3D(wrapWx * set.scale + set.a.x, wz * set.scale + set.a.z, set.yScale, set.a.y, seed ^ set.a.seed) : null,
            wrapB: caveSeam ? makeColumnNoise3D(wrapWx * set.scale + set.b.x, wz * set.scale + set.b.z, set.yScale, set.b.y, seed ^ set.b.seed) : null,
          };
        }) : null;
        data[column] = BLOCK.BEDROCK;

        for (let y = 1; y <= stoneTop; y++) {
          const deepslate = this.isDeepslateAt(wx, y, wz);
          // 矿道归一化距离：< 1 掏空成矿道，< TUNNEL_WALL 记为紧贴矿道的岩壁。
          let tunnelMetric = Infinity;
          if (tunnelCols && y >= TUNNEL_MIN_Y && y <= caveTop) {
            for (const col of tunnelCols) {
              const a = col.wrapA ? mix(col.a(y), col.wrapA(y), caveSeam) : col.a(y);
              const da = Math.abs(a - 0.5) / col.set.band;
              if (da >= TUNNEL_WALL) continue;
              const b = col.wrapB ? mix(col.b(y), col.wrapB(y), caveSeam) : col.b(y);
              const m = Math.max(da, Math.abs(b - 0.5) / col.set.band);
              if (m < tunnelMetric) tunnelMetric = m;
              if (m < 1) break;
            }
          }
          if (y >= 3 && y <= caveTop) {
            const density = caveCol(y);
            const joined = wrapCaveCol ? mix(density, wrapCaveCol(y), caveSeam) : density;
            const threshold = deepslate ? caveThreshold - 0.03 : caveThreshold;
            if (joined > threshold || tunnelMetric < 1) {
              if (y <= LAVA_LEVEL) data[column + y * LAYER] = BLOCK.LAVA;
              continue;
            }
            // 深层岩浆湖边缘点缀岩浆块
            if (y <= LAVA_LEVEL + 2 && joined > threshold - 0.035 && hash3(wx, y, wz, this.seed ^ 0x9a31) < 0.35) {
              data[column + y * LAYER] = BLOCK.MAGMA_BLOCK;
              continue;
            }
          }
          const ore = this.oreAt(wx, y, wz, type, deepslate, tunnelMetric < TUNNEL_WALL);
          if (ore) {
            data[column + y * LAYER] = ore;
            continue;
          }
          let rock = deepslate ? BLOCK.DEEPSLATE : BLOCK.STONE;
          if (y > 2) {
            if (Math.abs(basaltCol(y) - 0.5) <= 0.028 && hash3(wx >> 2, y >> 2, wz >> 2, this.seed ^ 0x9a27) < 0.42) {
              rock = BLOCK.BASALT;
            } else if (gravelCol(y) > 0.76) {
              rock = BLOCK.GRAVEL;
            }
          }
          data[column + y * LAYER] = rock;
        }
        for (let y = stoneTop + 1; y <= coverBase; y++) data[column + y * LAYER] = BLOCK.WATER;
        if (surface === SNOW_FIELD) {
          const snowBottom = Math.max(coverBase + 1, height - (snow?.snowBlocks ?? 2) + 1);
          for (let y = coverBase + 1; y < snowBottom; y++) data[column + y * LAYER] = BLOCK.ICE;
          for (let y = snowBottom; y <= height; y++) data[column + y * LAYER] = BLOCK.SNOW;
        } else if (snow?.bareRock) {
          if (height > 0) data[column + height * LAYER] = BLOCK.STONE;
        } else {
          for (let y = coverBase + 1; y < height; y++) {
            const iceLens = (surface === PERMAFROST_PLAIN || surface === TUNDRA)
              && y === coverBase + 1
              && hash2(wx, wz, this.seed ^ 0x71e3) < 0.42;
            data[column + y * LAYER] = iceLens ? BLOCK.ICE : surface.soil;
          }
          if (coverBase < height) data[column + height * LAYER] = surface.top;
        }
        for (let y = height + 1; y <= seaLevel; y++) data[column + y * LAYER] = scorched ? BLOCK.LAVA : BLOCK.WATER;

        if (snow?.snowCap && height + 1 < HEIGHT && data[column + (height + 1) * LAYER] === BLOCK.AIR) {
          data[column + (height + 1) * LAYER] = BLOCK.SNOW_LAYER;
        } else if (life && height > seaLevel && height + 1 < HEIGHT && data[column + (height + 1) * LAYER] === BLOCK.AIR) {
          const mode = surface.plantMode;
          const plantRoll = hash2(wx, wz, this.seed ^ 0xc057);
          const species = hash2(wx, wz, this.seed ^ 0x895b);
          if (mode === 'desert') {
            if (plantRoll < plantChance * 0.08 && height + 3 < HEIGHT) {
              const cactus = 2 + Math.floor(species * 2);
              for (let y = 1; y <= cactus; y++) data[column + (height + y) * LAYER] = BLOCK.CACTUS;
            } else if (plantRoll < plantChance * 0.22) {
              data[column + (height + 1) * LAYER] = BLOCK.DEAD_BUSH;
            }
          } else if (mode === 'swamp') {
            if (plantRoll < plantChance * 1.15) {
              let plant = BLOCK.REED;
              if (species >= 0.72) plant = BLOCK.FERN;
              else if (species >= 0.50) plant = BLOCK.TALL_GRASS;
              data[column + (height + 1) * LAYER] = plant;
            }
          } else if (mode === 'rainforest') {
            if (plantRoll < plantChance * 1.45) {
              let plant = BLOCK.FERN;
              if (species >= 0.94) plant = BLOCK.FLOWER_RED;
              else if (species >= 0.86) plant = BLOCK.FLOWER_YELLOW;
              else if (species >= 0.46) plant = BLOCK.TALL_GRASS;
              data[column + (height + 1) * LAYER] = plant;
            }
          } else if (mode === 'savanna') {
            if (plantRoll < plantChance * 0.95) {
              data[column + (height + 1) * LAYER] = species >= 0.90 ? BLOCK.DEAD_BUSH : BLOCK.TALL_GRASS;
            }
          } else if (mode === 'taiga') {
            if (plantRoll < plantChance * 0.75) {
              data[column + (height + 1) * LAYER] = species < 0.65 ? BLOCK.FERN : BLOCK.TALL_GRASS;
            }
          } else if (mode === 'cold_steppe') {
            if (plantRoll < plantChance * 0.55) {
              data[column + (height + 1) * LAYER] = species >= 0.85 ? BLOCK.DEAD_BUSH : BLOCK.TALL_GRASS;
            }
          } else if (mode === 'tundra') {
            if (plantRoll < plantChance * 0.30) {
              data[column + (height + 1) * LAYER] = species < 0.55 ? BLOCK.FERN : BLOCK.DEAD_BUSH;
            }
          } else if (mode === 'permafrost') {
            if (plantRoll < plantChance * 0.08) {
              data[column + (height + 1) * LAYER] = BLOCK.DEAD_BUSH;
            }
          } else if (mode === 'steppe') {
            if (plantRoll < plantChance * 0.65) {
              data[column + (height + 1) * LAYER] = species >= 0.75 ? BLOCK.DEAD_BUSH : BLOCK.TALL_GRASS;
            }
          } else if (surface.top === BLOCK.GRASS && plantRoll < plantChance) {
            let plant = BLOCK.TALL_GRASS;
            if (species >= 0.96) plant = BLOCK.FLOWER_RED;
            else if (species >= 0.88) plant = BLOCK.FLOWER_YELLOW;
            else if (mode === 'forest' && species < 0.35) plant = BLOCK.FERN;
            data[column + (height + 1) * LAYER] = plant;
          }
        }
        if (this.desertHasLife && surface === DUNE_VALLEY && hash2(wx, wz, this.seed ^ 0xd569) < 0.008) {
          const cactus = 2 + Math.floor(hash2(wx, wz, this.seed ^ 0x4ec1) * 2);
          for (let y = 1; y <= cactus; y++) data[column + (height + y) * LAYER] = BLOCK.CACTUS;
        }
      }
    }

    if (mine) this.placeOreVeins(data, bx, bz);
    this.applyWaterfallColumns(data, bx, bz);
    if (life) this.generateTrees(data, bx, bz);
  }

  generateTrees(data, bx, bz) {
    // 仍在当地展开图写树冠，但树根身份及树冠角落由实际地表坐标决定。
    // 扫描外扩 6 格以完整覆盖 2×2 巨树的跨区块冠层。
    const tree = {};
    for (let z = bz - 6; z < bz + CHUNK + 6; z++) {
      for (let x = bx - 6; x < bx + CHUNK + 6; x++) {
        if (this.treeAt(x, z, tree)) writeTree(data, bx, bz, x, tree.height, z, tree.trunk, this.seed, tree);
      }
    }
  }
}
