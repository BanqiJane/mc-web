import { BLOCK } from './block-ids.js';
import { fbm2D, hash2, hash3, makeColumnNoise3D, valueNoise3D } from './noise.js';
import { surfaceBlock } from './surface-topology.js';
import { CHUNK, HEIGHT, writeTree } from './terrain-common.js';

const PLANETS = {
  life: {
    label: '生命星球', seaLevel: 44,
    atmosphere: Object.freeze({ tier: 'thick', hasAtmosphere: true, hasClouds: true, thickness: 1, density: 1.55, scaleHeight: 42, skyColor: '#87ceeb', airColor: '#78c8ee', cloudCover: 0.8 }),
  },
  mineral: {
    label: '矿藏星球', seaLevel: -1,
    atmosphere: Object.freeze({ tier: 'none', hasAtmosphere: false, hasClouds: false, thickness: 0, density: 0, scaleHeight: 0, skyColor: '#02050d', airColor: '#000000', cloudCover: 0 }),
  },
  ocean: {
    label: '海洋星球', seaLevel: 58,
    atmosphere: Object.freeze({ tier: 'thick', hasAtmosphere: true, hasClouds: true, thickness: 1, density: 1.7, scaleHeight: 46, skyColor: '#87ceeb', airColor: '#7dcbff', cloudCover: 0.6 }),
  },
  desert: {
    label: '沙漠星球', seaLevel: -1,
    atmosphere: Object.freeze({ tier: 'none', hasAtmosphere: false, hasClouds: false, thickness: 0, density: 0, scaleHeight: 0, skyColor: '#02050d', airColor: '#000000', cloudCover: 0 }),
  },
  ice: {
    label: '冰封星球', seaLevel: -1,
    atmosphere: Object.freeze({ tier: 'thick', hasAtmosphere: true, hasClouds: true, thickness: 0.9, density: 0.95, scaleHeight: 34, skyColor: '#aacbea', airColor: '#b5dff5', cloudCover: 0.33 }),
  },
  scorched: {
    label: '炙热星球', seaLevel: 52,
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

const GRASSLAND = { label: '草地', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4 };
const WOODLAND = { ...GRASSLAND, label: '林地' };
const COAST = { label: '沙岸', top: BLOCK.SAND, soil: BLOCK.SAND, depth: 3 };
const SHALLOWS = { ...COAST, label: '浅海' };
const MUD_BANK = { label: '泥岸', top: BLOCK.DIRT, soil: BLOCK.DIRT, depth: 3 };
const ROCK_SHORE = { label: '乱石岸', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };
const MUD_BED = { label: '泥质河床', top: BLOCK.DIRT, soil: BLOCK.DIRT, depth: 3 };
const ROCK_BED = { label: '岩石河床', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 2 };
const GRAVEL_BED = { label: '砾石河床', top: BLOCK.GRAVEL, soil: BLOCK.STONE, depth: 3 };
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

const LAYER = CHUNK * CHUNK;
const HOME_X = 8;
const HOME_Z = 8;
const WATERFALL_DIRECTIONS = Object.freeze(Array.from({ length: 8 }, (_, index) => {
  const angle = index * Math.PI / 4;
  return Object.freeze([Math.cos(angle), Math.sin(angle)]);
}));
const FROZEN_SEA_HEIGHT = 46;
export const DEEPSLATE_TOP = 28;
const LAVA_LEVEL = 9;
const POLAR_HEIGHT = { life: 48, mineral: 68, ocean: 36, desert: 52, ice: 78, scorched: 58 };
// 沙漠、冰封和海洋星球同样拥有地下矿道与成脉矿藏。
const MINE_TYPES = new Set(['desert', 'ice', 'ocean']);
const ORE_VEINS = Object.freeze([
  Object.freeze({ regular: BLOCK.COAL_ORE, deepslate: BLOCK.DEEPSLATE_COAL_ORE, count: 15, maxY: 72, minSize: 5, maxSize: 9 }),
  Object.freeze({ regular: BLOCK.IRON_ORE, deepslate: BLOCK.DEEPSLATE_IRON_ORE, count: 11, maxY: 60, minSize: 4, maxSize: 8 }),
  Object.freeze({ regular: BLOCK.GOLD_ORE, deepslate: BLOCK.DEEPSLATE_GOLD_ORE, count: 4, maxY: 46, minSize: 3, maxSize: 6 }),
  Object.freeze({ regular: BLOCK.DIAMOND_ORE, deepslate: BLOCK.DEEPSLATE_DIAMOND_ORE, count: 1, chance: 0.8, maxY: 22, minSize: 3, maxSize: 5 }),
]);
const MINE_TUNNEL_BAND = 0.032;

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
  return fbm2D(x * 0.0052 + 29, z * 0.0052 - 73, seed ^ 0x7c4f, 3);
}

/** 炙热星球上花岗岩与砾石的中尺度斑块 */
function scorchedPatchAt(x, z, seed) {
  return fbm2D(x * 0.019 - 47, z * 0.019 + 61, seed ^ 0x2d9b, 2);
}

/** 岩浆喷口与岩浆块富集区 */
function scorchedVentAt(x, z, seed) {
  return fbm2D(x * 0.034 + 83, z * 0.034 - 31, seed ^ 0x9e27, 2);
}

/** 生命星球极圈边界的低频蜿蜒扰动 */
function polarEdgeNoiseAt(x, z, seed) {
  return fbm2D(x * 0.0085 + 31, z * 0.0085 - 57, seed ^ 0x4e91, 3) - 0.5;
}

/** 极地平缓雪原的柔和微起伏（零均值，避免沿纬线形成笔直阶梯堤坝） */
function polarUndulationAt(x, z, seed) {
  const swell = fbm2D(x * 0.009 - 47, z * 0.009 + 63, seed ^ 0x72c5, 3) - 0.5;
  const drift = fbm2D(x * 0.026 + 19, z * 0.026 - 37, seed ^ 0x3a8d, 2) - 0.5;
  return swell * 12.5 + drift * 4.2;
}

/** 极地海冰外缘的浮冰斑块 */
function polarFloeNoiseAt(x, z, seed) {
  const pack = fbm2D(x * 0.028 - 61, z * 0.028 + 29, seed ^ 0x5b39, 2);
  const detail = fbm2D(x * 0.075 + 17, z * 0.075 - 43, seed ^ 0x91d2, 2);
  return pack * 0.72 + detail * 0.28;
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
    if (this.polarClimateWidth) {
      const distance = Math.min(z + this.halfSize, this.halfSize - 1 - z);
      if (distance < this.polarClimateWidth) {
        height = this.shapePolarHeight(x, z, height);
        if (this.planet.type === 'life' && height < this.planet.seaLevel && this.isLifePolarFrozenSeaAt(x, z)) {
          height = this.planet.seaLevel;
        }
      }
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
        if (top < this.planet.seaLevel + 10 || top > 122) continue;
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
        if (top < minTop || top > 122) continue;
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
      const rock = 34 + uplift * 44 + fold * fold * fold * 42;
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
      height = 20 + basin * 36 + ridge ** 2.4 * 50 + flow * 8 - crater * 14;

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
      height = 24 + basin * 24 + reef * 9 + Math.max(0, chain - 0.58) * (118 + peak * peak * 52) * islandWeight;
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
      height = 36 + basin * 18 + crest * crest * (7 + basin * 20) + mesa * 24 + (warp - 0.5) * 6;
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
        return Math.round(Math.max(FROZEN_SEA_HEIGHT + 2, Math.min(58, regional)));
      }
      if (type === 'ocean') {
        const seabed = trimmedMean(samples.map(h => Math.min(seaLevel - 10, h)).sort((a, b) => a - b));
        return Math.round(Math.max(24, Math.min(seaLevel - 14, seabed)));
      }
      if (type === 'scorched') {
        if (median < seaLevel) {
          const lavaBed = trimmedMean(samples.map(h => Math.min(seaLevel - 3, h)).sort((a, b) => a - b));
          return Math.round(Math.max(26, Math.min(seaLevel - 5, lavaBed)));
        }
        return Math.round(Math.max(seaLevel + 5, Math.min(68, regional)));
      }
      if (type === 'mineral') {
        return Math.round(Math.max(40, Math.min(67, regional)));
      }
      // desert
      return Math.round(Math.max(38, Math.min(56, regional)));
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

  /** 生命星球极地海域是否在当前经纬冻结成海冰（外缘呈破碎浮冰，向极核过渡为连续冰盖） */
  isLifePolarFrozenSeaAt(x, z, polar = this.polarClimateAt(x, z)) {
    if (polar >= 0.46) return true;
    if (polar < 0.34) return false;
    const floe = this.sampleAcrossLongitude(x, z, polarFloeNoiseAt);
    return floe < (polar - 0.34) / 0.12;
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

  /** 生命星球极地海冰下方的真实海床高度，用于保留冰盖下的液态海水深度 */
  lifePolarUnfrozenHeightAt(x, z) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const seam = this.longitudeBlend(x);
    let raw = this.rawHeightAt(x, z);
    if (seam) raw = mix(raw, this.rawHeightAt(x - this.surfaceSize, z), seam);
    return Math.max(2, Math.floor(this.shapePolarHeight(x, z, raw)));
  }

  /** 局部雪线高度：随噪声在 ±4 格内参差起伏，向两极随纬度收拢压低 */
  snowLineAt(x, z) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const base = this.planet.type === 'ice' ? 76 : 86;
    const pw = this.polarMaterialWeightAt(x, z);
    const line = pw === 0 ? base : base + this.sampleAcrossLongitude(x, z, snowLineOffsetAt) * pw;
    if (!this.polarClimateWidth || this.planet.type !== 'life') return line;
    const polar = this.polarClimateAt(x, z);
    return polar > 0 ? mix(line, 62, smooth01(polar / 0.46)) : line;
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

    if (this.planet.type === 'life' && (surface === RIDGE || surface === GRAVEL_PEAK || surface === GRASSLAND || surface === WOODLAND)) {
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
      if (height >= 72) return rock >= 0.56 ? GRANITE_RIDGE : BASALT_RIDGE;
      if (patch >= 0.76) return GRANITE_PLAIN;
      if (patch <= 0.24) return GRAVEL_FIELD;
      return rock >= 0.44 ? BASALT_FIELD : BLACKSTONE_PLAIN;
    }
    if (type === 'mineral') {
      // 极核收拢为统一砾石盖，避免贴图最外圈颜色随经度跳变。
      const rocky = mix(0.5, this.sampleAcrossLongitude(x, z, mineralRockAt), this.polarMaterialWeightAt(x, z));
      if (height >= 68) return rocky >= 0.72 ? ROCK_MOUNTAIN : GRAVEL_PLATEAU;
      return rocky >= 0.72 ? ROCK_PLAIN : GRAVEL_PLAIN;
    }
    if (type === 'desert') return height >= 48 ? DUNES : DUNE_VALLEY;
    if (type === 'ice') {
      if (height <= FROZEN_SEA_HEIGHT) return FROZEN_SEA;
      if (height >= this.snowLineAt(x, z)) return SNOW_RIDGE;
      if (height >= 62) return GLACIER;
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
    if (this.polarClimateWidth) {
      const polar = this.polarClimateAt(x, z);
      if (height === seaLevel && this.isLifePolarFrozenSeaAt(x, z, polar)) return FROZEN_SEA;
      if (polar >= 0.46 && height > seaLevel) {
        return height >= this.snowLineAt(x, z) ? SNOW_RIDGE : SNOW_FIELD;
      }
    }
    if (height >= this.snowLineAt(x, z)) return SNOW_RIDGE;
    if (height >= 70) {
      if (height >= 74 && this.polarClimateAt(x, z) === 0
        && this.sampleAcrossLongitude(x, z, mountainGravelAt) >= 0.64) return GRAVEL_PEAK;
      return RIDGE;
    }
    if (height <= seaLevel + 3) {
      const continent = this.sampleAcrossLongitude(x, z, continentAt);
      const patch = this.sampleAcrossLongitude(x, z, shorePatchAt);
      const rock = this.sampleAcrossLongitude(x, z, shoreRockAt);
      const inlandWater = continent >= 0.39;
      if (height < seaLevel) {
        if (inlandWater) {
          if (patch >= 0.63 || (patch >= 0.56 && rock > 0.64)) return ROCK_BED;
          if (patch >= 0.48) return GRAVEL_BED;
          if (patch < 0.42) return MUD_BED;
          return SHALLOWS;
        }
        if (patch >= 0.74) return ROCK_BED;
        if (patch >= 0.52) return GRAVEL_FLOOR;
        if (patch < 0.22) return MUD_BED;
        return SHALLOWS;
      }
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
    const moisture = fbm2D(x * 0.013 + 113, z * 0.013 - 145, this.seed ^ 0xbd27, 3);
    const seam = this.longitudeBlend(x);
    const joined = seam ? mix(moisture, fbm2D((x - this.surfaceSize) * 0.013 + 113,
      z * 0.013 - 145, this.seed ^ 0xbd27, 3), seam) : moisture;
    return joined >= 0.51 ? WOODLAND : GRASSLAND;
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
    if (surface === WOODLAND) chance = this.treeChance;
    else if (surface === GRASSLAND) chance = this.treeChance * 0.27;
    if (chance > 0 && this.polarClimateWidth && x !== null && z !== null) {
      const polar = this.polarClimateAt(x, z);
      if (polar > 0.12) chance *= 1 - smooth01((polar - 0.12) / 0.30);
    }
    return chance;
  }

  // 区块中的树与高空预览使用同一树根和树高。
  treeAt(x, z, result = {}) {
    if (!this.treeChance) return null;
    let flipZ = false;
    if (this.outsideChart(x, z)) ({ x, z, flipZ } = surfaceBlock(x, z, this.surfaceSize));
    const roll = hash2(x, z, this.seed ^ 0xf4ad);
    if (roll >= this.treeChance) return null;
    const height = this.heightAt(x, z);
    if (roll >= this.treeChanceForSurface(this.surfaceAt(x, z, height), x, z)) return null;
    result.height = height;
    result.trunk = 4 + Math.floor(hash2(x, z, this.seed ^ 0x6529) * 3);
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

  oreAt(x, y, z, type, deepslate = false) {
    const mineral = type === 'mineral';
    const scorched = type === 'scorched';
    const scale = mineral ? 3 : 2;
    const vein = mineral ? 0.24 : scorched ? 0.22 : 0.038;
    const r = hash3(Math.floor(x / scale), y >> 1, Math.floor(z / scale), this.seed ^ 0x6957);
    if (r >= vein) return BLOCK.AIR;
    if (hash3(x, y, z, this.seed ^ 0xb97e) >= 0.83) return BLOCK.AIR;

    if (mineral || scorched) {
      // 钻石仅在深层生成；黄金在深层拥有更高的生成概率。
      // 炙热星球整体略富集钻石与黄金，但仍低于旧版矿藏星球的概率。
      if (deepslate && r < (scorched ? 0.022 : 0.018)) return BLOCK.DEEPSLATE_DIAMOND_ORE;
      if (deepslate && r < (scorched ? 0.070 : 0.058)) return BLOCK.DEEPSLATE_GOLD_ORE;
      if (!deepslate && y <= 54 && r < (scorched ? 0.030 : 0.026)) return BLOCK.GOLD_ORE;
      if (r < (scorched ? 0.12 : 0.15)) return deepslate ? BLOCK.DEEPSLATE_IRON_ORE : BLOCK.IRON_ORE;
      return deepslate ? BLOCK.DEEPSLATE_COAL_ORE : BLOCK.COAL_ORE;
    }
    if (deepslate) {
      if (r < 0.0030) return BLOCK.DEEPSLATE_DIAMOND_ORE;
      if (r < 0.0090) return BLOCK.DEEPSLATE_GOLD_ORE;
      if (r < 0.026) return BLOCK.DEEPSLATE_IRON_ORE;
      return BLOCK.DEEPSLATE_COAL_ORE;
    }
    if (y <= 48 && r < 0.0022) return BLOCK.GOLD_ORE;
    if (y <= 64 && r < 0.018) return BLOCK.IRON_ORE;
    return BLOCK.COAL_ORE;
  }

  /** 地下矿道：两组细带噪声相交，形成蜿蜒连通的管状通道。 */
  mineTunnelAt(wx, y, wz, blend, wrapWx) {
    const s = this.seed;
    const ay = y * 0.075;
    const x = wx * 0.045;
    const z = wz * 0.045;
    let a = valueNoise3D(x + 11, ay - 7, z + 23, s ^ 0x2c4a);
    let b = valueNoise3D(x - 31, ay + 17, z - 13, s ^ 0x9f13);
    if (blend) {
      const wrapX = wrapWx * 0.045;
      a = mix(a, valueNoise3D(wrapX + 11, ay - 7, z + 23, s ^ 0x2c4a), blend);
      b = mix(b, valueNoise3D(wrapX - 31, ay + 17, z - 13, s ^ 0x9f13), blend);
    }
    return Math.abs(a - 0.5) < MINE_TUNNEL_BAND && Math.abs(b - 0.5) < MINE_TUNNEL_BAND;
  }

  /** 在沙漠、冰封和海洋星球地下生成成脉延伸的自然矿藏。 */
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
        const ground = this.heightAt(sbx + CHUNK / 2, sbz + CHUNK / 2);
        for (const kind of ORE_VEINS) {
          const count = kind.chance ? (rng() < kind.chance ? 1 : 0) : kind.count;
          for (let n = 0; n < count; n++) {
            const topY = Math.min(kind.maxY, Math.max(6, ground - 6));
            let x = sbx + rng() * CHUNK;
            let z = sbz + rng() * CHUNK;
            let y = 5 + rng() * Math.max(1, topY - 5);
            let dx = rng() * 2 - 1, dy = (rng() * 2 - 1) * 0.6, dz = rng() * 2 - 1;
            const len = Math.hypot(dx, dy, dz) || 1;
            dx /= len; dy /= len; dz /= len;
            const steps = kind.minSize + Math.floor(rng() * (kind.maxSize - kind.minSize + 1));
            let px = Math.floor(x), py = Math.floor(y), pz = Math.floor(z);
            for (let step = 0; step < steps; step++) {
              place(px, py, pz, kind.regular, kind.deepslate);
              if (rng() < 0.55) {
                const axis = Math.floor(rng() * 3);
                const sign = rng() < 0.5 ? -1 : 1;
                place(px + (axis === 0 ? sign : 0), py + (axis === 1 ? sign : 0),
                  pz + (axis === 2 ? sign : 0), kind.regular, kind.deepslate);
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
          : life && (surface === SNOW_RIDGE || surface === SNOW_FIELD || height >= 74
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
        const tunnelA = mine && caveTop >= 4 ? makeColumnNoise3D(wx * 0.045 + 11, wz * 0.045 + 23, 0.075, -7, this.seed ^ 0x2c4a) : null;
        const tunnelB = mine && caveTop >= 4 ? makeColumnNoise3D(wx * 0.045 - 31, wz * 0.045 - 13, 0.075, 17, this.seed ^ 0x9f13) : null;
        const wrapTunnelA = caveSeam && tunnelA ? makeColumnNoise3D(wrapWx * 0.045 + 11, wz * 0.045 + 23, 0.075, -7, this.seed ^ 0x2c4a) : null;
        const wrapTunnelB = caveSeam && tunnelB ? makeColumnNoise3D(wrapWx * 0.045 - 31, wz * 0.045 - 13, 0.075, 17, this.seed ^ 0x9f13) : null;
        data[column] = BLOCK.BEDROCK;

        for (let y = 1; y <= stoneTop; y++) {
          const deepslate = this.isDeepslateAt(wx, y, wz);
          if (y >= 3 && y <= caveTop) {
            const density = caveCol(y);
            const joined = wrapCaveCol ? mix(density, wrapCaveCol(y), caveSeam) : density;
            const threshold = deepslate ? caveThreshold - 0.03 : caveThreshold;
            let tunneled = false;
            if (tunnelA && y >= 4) {
              const a = wrapTunnelA ? mix(tunnelA(y), wrapTunnelA(y), caveSeam) : tunnelA(y);
              if (Math.abs(a - 0.5) < MINE_TUNNEL_BAND) {
                const b = wrapTunnelB ? mix(tunnelB(y), wrapTunnelB(y), caveSeam) : tunnelB(y);
                tunneled = Math.abs(b - 0.5) < MINE_TUNNEL_BAND;
              }
            }
            if (joined > threshold || tunneled) {
              if (y <= LAVA_LEVEL) data[column + y * LAYER] = BLOCK.LAVA;
              continue;
            }
            // 深层岩浆湖边缘点缀岩浆块
            if (y <= LAVA_LEVEL + 2 && joined > threshold - 0.035 && hash3(wx, y, wz, this.seed ^ 0x9a31) < 0.35) {
              data[column + y * LAYER] = BLOCK.MAGMA_BLOCK;
              continue;
            }
          }
          const ore = mine ? 0 : this.oreAt(wx, y, wz, type, deepslate);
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
          for (let y = coverBase + 1; y < height; y++) data[column + y * LAYER] = surface.soil;
          if (coverBase < height) data[column + height * LAYER] = surface.top;
        }
        for (let y = height + 1; y <= seaLevel; y++) data[column + y * LAYER] = scorched ? BLOCK.LAVA : BLOCK.WATER;

        if (snow?.snowCap && height + 1 < HEIGHT && data[column + (height + 1) * LAYER] === BLOCK.AIR) {
          data[column + (height + 1) * LAYER] = BLOCK.SNOW_LAYER;
        } else if (surface.top === BLOCK.GRASS && hash2(wx, wz, this.seed ^ 0xc057) < plantChance) {
          const species = hash2(wx, wz, this.seed ^ 0x895b);
          let plant = BLOCK.TALL_GRASS;
          if (species >= 0.97) plant = BLOCK.FLOWER_RED;
          else if (species >= 0.9) plant = BLOCK.FLOWER_YELLOW;
          data[column + (height + 1) * LAYER] = plant;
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
    const tree = {};
    for (let z = bz - 2; z < bz + CHUNK + 2; z++) {
      for (let x = bx - 2; x < bx + CHUNK + 2; x++) {
        if (this.treeAt(x, z, tree)) writeTree(data, bx, bz, x, tree.height, z, tree.trunk, this.seed, tree);
      }
    }
  }
}
