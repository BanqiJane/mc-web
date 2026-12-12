import { BLOCK } from './block-ids.js';
import { fbm2D, hash2, hash3, valueNoise3D } from './noise.js';
import { surfaceBlock } from './surface-topology.js';
import { CHUNK, HEIGHT, writeTree } from './terrain-common.js';

const PLANETS = {
  life: { label: '生命星球', seaLevel: 16 },
  mineral: { label: '矿藏星球', seaLevel: -1 },
  ocean: { label: '海洋星球', seaLevel: 31 },
  desert: { label: '沙漠星球', seaLevel: -1 },
  ice: { label: '冰封星球', seaLevel: -1 },
};

const RICHNESS = {
  sparse: { label: '稀疏', trees: 0.012, plants: 0.065, fauna: 0.35 },
  normal: { label: '普通', trees: 0.037, plants: 0.16, fauna: 1 },
  lush: { label: '旺盛', trees: 0.070, plants: 0.32, fauna: 1.5 },
};

export function createPlanet(type = 'life', richness = 'normal') {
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
  });
}

const GRASSLAND = { label: '草地', top: BLOCK.GRASS, soil: BLOCK.DIRT, depth: 4 };
const WOODLAND = { ...GRASSLAND, label: '林地' };
const COAST = { label: '沙岸', top: BLOCK.SAND, soil: BLOCK.SAND, depth: 3 };
const SHALLOWS = { ...COAST, label: '浅海' };
const DUNES = { ...COAST, label: '沙丘', depth: 5 };
const DUNE_VALLEY = { ...DUNES, label: '沙丘谷地' };
const RIDGE = { label: '岩岭', top: BLOCK.STONE, soil: BLOCK.STONE, depth: 1 };
const ISLAND = { ...RIDGE, label: '岩石岛' };
const OCEAN_FLOOR = { ...RIDGE, label: '深海海盆' };
const ROCK_PLAIN = { ...RIDGE, label: '裸岩地', depth: 0 };
const ROCK_PLATEAU = { ...ROCK_PLAIN, label: '断崖台地' };
const FROZEN_SEA = { label: '冰封海洋', top: BLOCK.ICE, soil: BLOCK.ICE, depth: 2 };
const FROZEN_RIVER = { ...FROZEN_SEA, label: '冰封河道', depth: 1 };
const SNOW_FIELD = { ...FROZEN_SEA, label: '雪原', top: BLOCK.SNOW, depth: 3 };
const GLACIER = { ...FROZEN_SEA, label: '冰川', depth: 7 };
const SNOW_RIDGE = { label: '雪岭', top: BLOCK.SNOW, soil: BLOCK.STONE, depth: 2 };

const LAYER = CHUNK * CHUNK;
const HOME_X = 8;
const HOME_Z = 8;
const FROZEN_SEA_HEIGHT = 18;
const POLAR_HEIGHT = { life: 40, mineral: 34, ocean: 13, desert: 20, ice: 44 };

function smooth01(value) {
  const t = Math.max(0, Math.min(value, 1));
  return t * t * (3 - 2 * t);
}

const mix = (a, b, weight) => a + (b - a) * weight;

function frozenReliefAt(x, z, seed) {
  const basin = fbm2D(x * 0.005 + 59, z * 0.005 - 93, seed ^ 0x4c2f, 4);
  const ridge = 1 - Math.abs(2 * fbm2D(x * 0.019 - 71, z * 0.013 + 45, seed ^ 0x86d3, 3) - 1);
  const drift = fbm2D(x * 0.035 + 26, z * 0.035 + 57, seed ^ 0x73e5, 2) - 0.5;
  return (basin - 0.5) * 48 + drift * 9 + ridge ** 3 * Math.max(0, basin - 0.4) * 80;
}

function frozenRiverOffsetAt(x, z, seed) {
  return fbm2D(x * 0.011 + 95, z * 0.008 - 67, seed ^ 0x1ede, 2) - 0.5;
}

export class PlanetTerrain {
  constructor(seed, planet, surfaceSize = null) {
    this.seed = seed | 0;
    this.planet = planet;
    this.surfaceSize = surfaceSize;
    this.halfSize = surfaceSize === null ? Infinity : surfaceSize / 2;
    this.seamWidth = surfaceSize === null ? 0 : Math.min(64, surfaceSize / 8);
    this.polarWidth = surfaceSize === null ? 0 : Math.min(48, surfaceSize / 8);
    this.polarHeight = [-1, 1].map(pole => POLAR_HEIGHT[planet.type] + Math.floor(hash2(pole, 47, this.seed) * 4));
    this.treeChance = planet.type === 'life' ? RICHNESS[planet.richness].trees : 0;
    this.desertHasLife = planet.type === 'desert' && planet.allowLife !== false
      && hash2(17, -11, this.seed ^ 0x56ac) < 0.02;
    if (planet.type === 'desert') {
      const angle = hash2(21, 9, this.seed) * Math.PI * 2;
      this.windX = Math.cos(angle) * 0.032;
      this.windZ = Math.sin(angle) * 0.032;
    }
  }

  spawnColumn() { return { x: HOME_X, z: HOME_Z }; }

  /** 展开图的别名共用地形，靠东侧的过渡带平滑接到西侧原有海陆。 */
  heightAt(x, z) {
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
    const seam = this.longitudeBlend(x);
    let height = this.rawHeightAt(x, z);
    if (seam) height = mix(height, this.rawHeightAt(x - this.surfaceSize, z), seam);
    if (this.polarWidth) {
      const distance = Math.min(z + this.halfSize, this.halfSize - 1 - z);
      if (distance < this.polarWidth) {
        const cap = this.polarHeight[Number(z >= 0)];
        height = mix(cap, height, smooth01((distance - 2) / (this.polarWidth - 2)));
      }
    }
    return Math.max(2, Math.min(HEIGHT - 10, Math.floor(height)));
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

  rawHeightAt(x, z) {
    const { type, seaLevel } = this.planet;
    const seed = this.seed;
    let height;

    if (type === 'mineral') {
      const uplift = fbm2D(x * 0.009 + 81, z * 0.009 - 92, seed ^ 0xc538, 3);
      const fold = 1 - Math.abs(2 * fbm2D(x * 0.022, z * 0.019, seed ^ 0xb2f5, 3) - 1);
      const erosion = fbm2D(x * 0.06, z * 0.06, seed ^ 0xb58e, 2) - 0.5;
      const rock = 7 + uplift * 33 + fold * fold * 21;
      const step = Math.floor(rock / 5) * 5;
      height = step + Math.max(0, rock - step - 2) * 1.65 + erosion * 5;
    } else if (type === 'ocean') {
      const basin = fbm2D(x * 0.005 + 47, z * 0.005 + 79, seed ^ 0xdce5, 3);
      const chain = fbm2D(x * 0.006 - 82, z * 0.006 + 39, seed ^ 0x86cd, 3);
      const reef = fbm2D(x * 0.031, z * 0.031, seed ^ 0x7aed, 3) - 0.5;
      const dx = x - HOME_X;
      const dz = z - HOME_Z;
      const distance = Math.hypot(dx * 0.88 + dz * 0.24, dz * 1.15);

      // 为出生岛留出环绕的水域，外海的岛链逐渐恢复到正常高度。
      const islandWeight = Math.max(0, Math.min(1, (distance - 36) / 90));
      height = 8 + basin * 13 + reef * 8 + Math.max(0, chain - 0.59) * 112 * islandWeight;
      if (distance < 160) {
        // 中心维持干地。离开中心后，较小尺度的起伏切出湾口和岬角。
        const coast = fbm2D(x * 0.046 + 17, z * 0.046 - 37, seed ^ 0x31ad, 3) - 0.5;
        const island = seaLevel + 7 + reef * 7 - distance * 0.33;
        height = Math.max(height, island + coast * Math.min(23, distance));
      }
    } else if (type === 'desert') {
      const basin = fbm2D(x * 0.006 + 65, z * 0.006 - 71, seed ^ 0xa4e8, 3);
      const warp = fbm2D(x * 0.011, z * 0.011, seed ^ 0x8ccf, 3);
      const wind = x * this.windX + z * this.windZ + warp * 1.3;
      const phase = wind - Math.floor(wind);
      // 迎风坡平缓，背风坡陡。低频噪声让沙丘走向与间距逐渐变化。
      const crest = phase < 0.68 ? phase / 0.68 : (1 - phase) / 0.32;
      height = 10 + basin * 12 + crest * crest * (5 + basin * 16) + (warp - 0.5) * 5;
    } else if (type === 'ice') {
      // 海面以上取地形高度，海面以下用平坦冰盖做地表。
      height = FROZEN_SEA_HEIGHT + Math.max(0, frozenReliefAt(x, z, seed));
    } else {
      const continent = fbm2D(x * 0.004 + 43, z * 0.004 - 91, seed ^ 0x57a1, 4);
      const mountain = fbm2D(x * 0.007 - 61, z * 0.007 + 34, seed ^ 0xfa94, 3);
      const rolling = fbm2D(x * 0.029, z * 0.029, seed ^ 0x1f37, 3) - 0.5;
      height = seaLevel + (continent - 0.44) * 56 + rolling * 14;
      height += Math.max(0, mountain - 0.60) * Math.max(0, continent - 0.34) * 255;

      // 出生区域的丘陵保留局部起伏，上下界朝外围逐渐放宽。
      const dx = x - HOME_X;
      const dz = z - HOME_Z;
      const distance = Math.hypot(dx * 0.91 + dz * 0.17, dz);
      const hill = seaLevel + 7 + rolling * 8;
      const low = hill - distance * 0.19;
      const high = hill + 6 + distance * (0.12 + distance * 0.003);
      height = Math.max(low, Math.min(height, high));
    }

    return height;
  }

  regionAt(x, z) {
    return this.surfaceAt(x, z, this.heightAt(x, z)).label;
  }

  surfaceAt(x, z, height) {
    const { type, seaLevel } = this.planet;
    if (type === 'mineral') return height >= 36 ? ROCK_PLATEAU : ROCK_PLAIN;
    if (type === 'desert') return height >= 19 ? DUNES : DUNE_VALLEY;
    if (type === 'ice') {
      if (height <= FROZEN_SEA_HEIGHT) return FROZEN_SEA;
      if (height >= 40) return SNOW_RIDGE;
      if (height >= 31) return GLACIER;
      // 用噪声的等值线在沿海低地找到蜿蜒的河道。
      if (height <= FROZEN_SEA_HEIGHT + 5) {
        if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
        if (Math.abs(this.sampleAcrossLongitude(x, z, frozenRiverOffsetAt)) < 0.032) return FROZEN_RIVER;
      }
      return SNOW_FIELD;
    }
    if (type === 'ocean') {
      if (height <= seaLevel - 12) return OCEAN_FLOOR;
      if (height < seaLevel) return SHALLOWS;
      return height <= seaLevel + 3 ? COAST : ISLAND;
    }
    if (height < seaLevel) return SHALLOWS;
    if (height <= seaLevel + 1) return COAST;
    if (height >= 38) return RIDGE;
    if (this.outsideChart(x, z)) ({ x, z } = surfaceBlock(x, z, this.surfaceSize));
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

  treeChanceForSurface(surface) {
    if (surface === WOODLAND) return this.treeChance;
    return surface === GRASSLAND ? this.treeChance * 0.27 : 0;
  }

  // 区块中的树与高空预览使用同一树根和树高。
  treeAt(x, z, result = {}) {
    if (!this.treeChance) return null;
    let flipZ = false;
    if (this.outsideChart(x, z)) ({ x, z, flipZ } = surfaceBlock(x, z, this.surfaceSize));
    const roll = hash2(x, z, this.seed ^ 0xf4ad);
    if (roll >= this.treeChance) return null;
    const height = this.heightAt(x, z);
    if (roll >= this.treeChanceForSurface(this.surfaceAt(x, z, height))) return null;
    result.height = height;
    result.trunk = 4 + Math.floor(hash2(x, z, this.seed ^ 0x6529) * 3);
    result.x = x;
    result.z = z;
    result.flipZ = flipZ;
    return result;
  }

  oreAt(x, y, z, mineral) {
    const scale = mineral ? 3 : 2;
    const r = hash3(Math.floor(x / scale), y >> 1, Math.floor(z / scale), this.seed ^ 0x6957);
    if (r >= (mineral ? 0.22 : 0.032)) return BLOCK.AIR;
    if (hash3(x, y, z, this.seed ^ 0xb97e) >= 0.83) return BLOCK.AIR;

    if (mineral) {
      if (y <= 26 && r < 0.023) return BLOCK.DIAMOND_ORE;
      if (y <= 38 && r < 0.067) return BLOCK.GOLD_ORE;
      return r < 0.13 ? BLOCK.IRON_ORE : BLOCK.COAL_ORE;
    }
    if (y <= 13 && r < 0.003) return BLOCK.DIAMOND_ORE;
    if (y <= 19 && r < 0.007) return BLOCK.GOLD_ORE;
    return y <= 34 && r < 0.017 ? BLOCK.IRON_ORE : BLOCK.COAL_ORE;
  }

  generateChunk(cx, cz, data) {
    const { type, seaLevel, richness } = this.planet;
    const life = type === 'life';
    const mineral = type === 'mineral';
    const frozen = type === 'ice';
    const bx = cx * CHUNK;
    const bz = cz * CHUNK;
    const plantChance = life ? RICHNESS[richness].plants : 0;
    const caveThreshold = mineral ? 0.72 : 0.77;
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
        const coverBase = Math.max(0, height - surface.depth);
        const waterDepth = frozen ? this.frozenWaterDepth(wx, wz, surface) : 0;
        const stoneTop = Math.max(0, coverBase - waterDepth);
        const caveTop = mineral || (life && height >= seaLevel + 6) ? height - 4 : 0;
        const caveX = wx * 0.057;
        const caveZ = wz * 0.057;
        const caveSeam = this.longitudeBlend(wx);
        const wrapCaveX = (wx - this.surfaceSize) * 0.057;
        data[column] = BLOCK.BEDROCK;

        for (let y = 1; y <= stoneTop; y++) {
          if (y >= 3 && y <= caveTop) {
            const density = valueNoise3D(caveX, y * 0.101, caveZ, caveSeed);
            const joined = caveSeam ? mix(density, valueNoise3D(wrapCaveX, y * 0.101, caveZ, caveSeed), caveSeam) : density;
            if (joined > caveThreshold) continue;
          }
          data[column + y * LAYER] = this.oreAt(wx, y, wz, mineral) || BLOCK.STONE;
        }
        for (let y = stoneTop + 1; y <= coverBase; y++) data[column + y * LAYER] = BLOCK.WATER;
        for (let y = coverBase + 1; y < height; y++) data[column + y * LAYER] = surface.soil;
        if (coverBase < height) data[column + height * LAYER] = surface.top;
        for (let y = height + 1; y <= seaLevel; y++) data[column + y * LAYER] = BLOCK.WATER;

        if (surface.top === BLOCK.GRASS && hash2(wx, wz, this.seed ^ 0xc057) < plantChance) {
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
