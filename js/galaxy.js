import { hash2, hash3 } from './noise.js';
import { createPlanet } from './planets.js';
import { CHUNK } from './terrain-common.js';

// 代表性主序星参数，光度和质量以太阳为单位，温度以 K 为单位。
const STARS = {
  M: Object.freeze({ spectralType: 'M4V', label: '红矮星', color: '#ff8f74', luminosity: 0.008, mass: 0.21, temperature: 3200 }),
  K: Object.freeze({ spectralType: 'K2V', label: '橙矮星', color: '#ffb478', luminosity: 0.37, mass: 0.78, temperature: 5050 }),
  G: Object.freeze({ spectralType: 'G2V', label: '黄矮星', color: '#ffdc93', luminosity: 1, mass: 1, temperature: 5772 }),
  F: Object.freeze({ spectralType: 'F5V', label: '黄白主序星', color: '#fff1ca', luminosity: 3.1, mass: 1.32, temperature: 6500 }),
  A: Object.freeze({ spectralType: 'A7V', label: '白色主序星', color: '#b7d2ff', luminosity: 9.3, mass: 1.74, temperature: 7800 }),
};

// 起点附近包含全部光谱类型，星区其余恒星按以矮星为主的权重抽取。
const NEARBY_CLASSES = ['G', 'M', 'K', 'F', 'A'];
const CLASS_WEIGHTS = [[0.54, 'M'], [0.78, 'K'], [0.91, 'G'], [0.98, 'F'], [1, 'A']];
const LIFE_CHANCES = { M: 0.38, K: 0.58, G: 0.54, F: 0.40, A: 0.16 };
const SYSTEM_NAMES = [
  '白露', '霜环', '流火', '琉璃', '微光', '长风', '飞虹', '银潮',
  '永昼', '静海', '星帆', '晨雾', '云梢', '余晖', '暮雪', '苍岚',
  '秋水', '紫穹', '北辰', '流银', '雁回', '日晕', '青峦', '弦月',
];
const ORBIT_NAMES = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ'];
const MOON_NAMES = ['卫一', '卫二', '卫三', '卫四'];
const HOME_NAMES = ['赤砂', '青屿', '远潮', '灰脊', '寒镜'];
export const PLANET_SIZE_SCALE = 50;
// 星球尺寸上限在原有基础上再放大十倍（程序生成的行星与卫星同比例）。
// 家园星系是手工编排的起始星系，保持原有尺寸，避免改变青屿的轨道比例与日食天象。
export const MAX_SIZE_SCALE = 10;
const MIN_MOON_SIZE = 512 * PLANET_SIZE_SCALE;
const MAX_MOON_SIZE = 1536 * PLANET_SIZE_SCALE * MAX_SIZE_SCALE;
const HOME_MAX_MOON_SIZE = 1536 * PLANET_SIZE_SCALE;
const MIN_PLANET_SIZE = 1024 * PLANET_SIZE_SCALE;
export const MAX_PLANET_SIZE = 4096 * PLANET_SIZE_SCALE * MAX_SIZE_SCALE;
const HOME_MAX_PLANET_SIZE = 4096 * PLANET_SIZE_SCALE;
const HOME_TYPES = ['desert', 'life', 'ocean', 'mineral'];
const BASE_SIZE_RANGES = Object.freeze({
  life: [2560 * PLANET_SIZE_SCALE, 4096 * PLANET_SIZE_SCALE],
  mineral: [1024 * PLANET_SIZE_SCALE, 2944 * PLANET_SIZE_SCALE],
  ocean: [2816 * PLANET_SIZE_SCALE, 4096 * PLANET_SIZE_SCALE],
  desert: [1536 * PLANET_SIZE_SCALE, 3328 * PLANET_SIZE_SCALE],
  ice: [2048 * PLANET_SIZE_SCALE, 3584 * PLANET_SIZE_SCALE],
  scorched: [1280 * PLANET_SIZE_SCALE, 3072 * PLANET_SIZE_SCALE],
});
const SIZE_RANGES = Object.freeze(Object.fromEntries(
  Object.entries(BASE_SIZE_RANGES).map(([type, [min, max]]) => [type, [min, max * MAX_SIZE_SCALE]]),
));
const TAU = Math.PI * 2;
const SIZE_STEP = CHUNK * 2 * PLANET_SIZE_SCALE;
const UINT32_RANGE = 2 ** 32;
const STARTER_CLEARANCE = 30;
const MAX_CACHED_SYSTEMS = 8192;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
export const GALAXY_CELL_SIZE = 12; // 光年

/** 恒星系的三维坐标以光年为单位，y 轴为银道高度。 */
export function systemElevationLy(system) {
  return system?.y ?? 0;
}

function spacedOrbits(count, start, end, draw, channel) {
  const width = (end - start) / count;
  return Array.from({ length: count }, (_, i) => start + (i + 0.2 + draw(channel + i) * 0.6) * width);
}

function createOrbits(zone, draw) {
  const count = 4 + Math.floor(draw(2) * 4);
  const innerCount = count > 4 && draw(3) < 0.48 ? 2 : 1;
  const habitableCount = draw(4) < 0.44 ? 2 : 1;
  const outerCount = count - innerCount - habitableCount;
  return [
    ...spacedOrbits(innerCount, zone.inner * 0.22, zone.inner * 0.9, draw, 10),
    ...spacedOrbits(habitableCount, zone.inner, zone.outer, draw, 20),
    ...spacedOrbits(outerCount, zone.outer * 1.12, zone.outer * 3.7, draw, 30),
  ];
}

const clamp01 = (value) => Math.max(0, Math.min(1, value));

/** 越靠近恒星，辐照越强：0 表示在宜居带内缘，1 表示非常靠近恒星。 */
function starHeat(orbitAU, zone) {
  return clamp01((zone.inner / orbitAU - 1) / 3);
}

function chooseMoonTerrain(inHabitableZone, roll) {
  if (roll < 0.50) return 'mineral';
  if (roll < 0.88) return 'desert';
  if (!inHabitableZone) return 'ice';
  if (roll < 0.94) return 'ice';
  if (roll < 0.98) return 'ocean';
  return 'life';
}

function createMoons(seed, systemIndex, planet, orbitIndex, isHomePlanet, zone, home = false) {
  const roll = (channel) => hash3(systemIndex, orbitIndex, channel, seed ^ 0x6a09e667);
  const maxPlanetSize = home ? HOME_MAX_PLANET_SIZE : MAX_PLANET_SIZE;
  const sizeNorm = Math.max(0, Math.min(1, (planet.sizeBlocks - MIN_PLANET_SIZE) / (maxPlanetSize - MIN_PLANET_SIZE)));
  const hasMoonChance = 0.25 + 0.60 * sizeNorm;
  if (!isHomePlanet && roll(1) >= hasMoonChance) return [];
  const maxMoons = sizeNorm < 0.25 ? 1 : sizeNorm < 0.58 ? 2 : sizeNorm < 0.83 ? 3 : 4;
  let count = 1;
  for (let m = 1; m < maxMoons; m++) {
    if (roll(10 + m) < 0.22 + 0.44 * sizeNorm) count++;
    else break;
  }
  const maxForHost = Math.max(
    MIN_MOON_SIZE,
    Math.min(home ? HOME_MAX_MOON_SIZE : MAX_MOON_SIZE,
      Math.floor(planet.sizeBlocks * 0.45 / SIZE_STEP) * SIZE_STEP),
  );
  const steps = Math.floor((maxForHost - MIN_MOON_SIZE) / SIZE_STEP);
  const sizeExponent = 1.35 - 0.65 * sizeNorm;
  const hostHeat = zone && !planet.inHabitableZone ? starHeat(planet.orbitAU, zone) : 0;
  const moons = [];
  for (let m = 0; m < count; m++) {
    const base = 100 + m * 10;
    const skewed = Math.pow(roll(base + 1), sizeExponent);
    const sizeBlocks = Math.min(maxForHost, MIN_MOON_SIZE + Math.floor(skewed * (steps + 1)) * SIZE_STEP);
    // 越靠近炽热主星、越靠内侧的卫星，越容易成为炙热星球。
    const scorchChance = hostHeat * 0.45 * Math.max(0.18, 1 - m * 0.24);
    const type = scorchChance > 0 && roll(base + 7) < scorchChance
      ? 'scorched'
      : chooseMoonTerrain(planet.inHabitableZone, roll(base + 2));
    let richness;
    if (type === 'life') {
      const r = roll(base + 3);
      if (r < 0.45) richness = 'sparse';
      else if (r > 0.85) richness = 'lush';
    }
    moons.push(Object.freeze({
      id: `${planet.id}m${m + 1}`,
      parentId: planet.id,
      isMoon: true,
      moonIndex: m,
      name: `${planet.name} ${MOON_NAMES[m]}`,
      orbitAU: planet.orbitAU,
      angle: roll(base + 4) * TAU,
      inclination: (roll(base + 5) - 0.5) * 0.26,
      node: roll(base + 9) * TAU,
      // 卫星自转轴相对轨道北极略有倾斜；潮汐锁定仍由公转相位决定。
      axialTilt: 0.008 + roll(base + 10) * 0.055,
      inHabitableZone: planet.inHabitableZone,
      sizeBlocks,
      seed: ((roll(base + 6) * UINT32_RANGE) | 0),
      config: Object.freeze({ ...createPlanet(type, richness, roll(base + 8)), allowLife: planet.inHabitableZone }),
    }));
  }
  return moons;
}

export function systemBodies(system) {
  if (!system) return [];
  return system.moons?.length ? [...system.planets, ...system.moons] : [...system.planets];
}

export function findBody(system, bodyId) {
  if (!system || typeof bodyId !== 'string') return null;
  return system.planets.find((body) => body.id === bodyId)
    ?? system.moons?.find((body) => body.id === bodyId)
    ?? null;
}

export function planetMoons(system, planetId) {
  if (!system?.moons?.length) return [];
  return system.moons.filter((moon) => moon.parentId === planetId);
}

function chooseTerrain(orbitAU, zone, habitability, spectralClass, roll, scorchRoll = 1) {
  let type;
  if (orbitAU < zone.inner) type = roll < 0.72 ? 'desert' : 'mineral';
  else if (orbitAU > zone.outer) type = roll < 0.64 ? 'mineral' : 'desert';
  else {
    const life = LIFE_CHANCES[spectralClass] * (0.76 + 0.24 * habitability);
    if (roll < life) type = 'life';
    else if (roll < life + 0.25) type = 'ocean';
    else type = roll < life + 0.41 ? 'desert' : 'mineral';
  }
  // 越靠近恒星，越容易形成岩浆遍布的炙热星球。
  if (orbitAU < zone.inner && scorchRoll < 0.05 + 0.55 * starHeat(orbitAU, zone)) return 'scorched';
  return type;
}

function createSystem(seed, index, x, y, z, identity) {
  const draw = (channel) => hash2(index, channel, seed ^ 0x1931b7f7);
  const home = index === 0;
  const nameOffset = Math.floor(hash2(82, 41, seed) * SYSTEM_NAMES.length);
  const name = identity?.name ?? (home ? '晨曦系' : `${SYSTEM_NAMES[(index - 1 + nameOffset) % SYSTEM_NAMES.length]}系`);
  const classRoll = draw(1);
  const spectralClass = NEARBY_CLASSES[index] ?? CLASS_WEIGHTS.find(([limit]) => classRoll < limit)[1];
  const star = STARS[spectralClass];
  // 用太阳光度估算收到的辐照度。内缘和外缘分别对应地球辐照度的 1.1 和 0.35 倍。
  const zone = Object.freeze({
    inner: Math.sqrt(star.luminosity / 1.1),
    outer: Math.sqrt(star.luminosity / 0.35),
  });
  const orbits = home
    ? [0.39 + draw(10) * 0.34, 1, 1.29 + draw(20) * 0.25, 2.16 + draw(30) * 1.38]
    : createOrbits(zone, draw);
  const hasIcePlanet = home || (orbits.length < ORBIT_NAMES.length && draw(5) < 0.55);
  if (hasIcePlanet) {
    // 在最外侧新增轨道，保留已有行星地址、种子和地表尺寸。
    const gap = zone.outer * (0.55 + draw(6) * 0.5);
    orbits.push(orbits.at(-1) + gap);
  }
  const firstHabitableOrbit = orbits.find((au) => au >= zone.inner && au <= zone.outer);
  const planets = orbits.map((orbitAU, orbitIndex) => {
    const roll = (channel) => hash3(index, orbitIndex, channel, seed ^ 0x572acd19);
    const inHabitableZone = orbitAU >= zone.inner && orbitAU <= zone.outer;
    const habitability = Math.max(0, 1 - Math.abs((2 * orbitAU - zone.inner - zone.outer) / (zone.outer - zone.inner)));
    const nearbyLife = (index === 1 || index === 2) && orbitAU === firstHabitableOrbit;
    let type, richness;
    if (hasIcePlanet && orbitIndex === orbits.length - 1) {
      type = 'ice';
    } else if (home) {
      type = HOME_TYPES[orbitIndex];
      richness = 'normal';
    } else if (nearbyLife) {
      type = 'life';
      richness = index === 1 ? 'sparse' : 'lush';
    } else {
      type = chooseTerrain(orbitAU, zone, habitability, spectralClass, roll(1), roll(6));
      if (type === 'life') {
        const score = roll(2) * 0.8 + habitability * 0.2;
        if (score < 0.32) richness = 'sparse';
        else if (score > 0.69) richness = 'lush';
      }
    }
    const isHomePlanet = home && type === 'life';
    const [minSize, maxSize] = (home ? BASE_SIZE_RANGES : SIZE_RANGES)[type];
    const sizeBlocks = isHomePlanet ? 3072 * PLANET_SIZE_SCALE
      : minSize + Math.floor(roll(3) * (1 + (maxSize - minSize) / SIZE_STEP)) * SIZE_STEP;
    return Object.freeze({
      id: `p${orbitIndex + 1}`,
      name: home ? HOME_NAMES[orbitIndex] : `${name.slice(0, -1)} ${ORBIT_NAMES[orbitIndex]}`,
      orbitAU,
      angle: roll(4) * TAU,
      // 青屿保持参考轨道面与零升交点；其余行星带 0–2.9° 的小倾角与随机升交点。
      inclination: home && orbitIndex === 1 ? 0 : (roll(8) - 0.5) * 0.10,
      node: home && orbitIndex === 1 ? 0 : roll(9) * TAU,
      // 自转轴相对轨道北极的倾角，家园生命行星采用接近地球的 23.4°。
      axialTilt: isHomePlanet ? 0.4084 : 0.035 + roll(10) * 0.52,
      inHabitableZone,
      sizeBlocks,
      seed: isHomePlanet ? seed : ((roll(5) * 2 ** 32) | 0),
      config: Object.freeze({ ...createPlanet(type, richness, roll(7)), allowLife: inHabitableZone }),
    });
  });
  const moons = planets.flatMap((planet, orbitIndex) =>
    createMoons(seed, index, planet, orbitIndex, home && planet.config.type === 'life', zone, home),
  );
  const id = identity?.id ?? (home ? 'home' : `s${index}`);
  return Object.freeze({
    id, name, x, y, z, star, habitableZone: zone,
    planets: Object.freeze(planets),
    moons: Object.freeze(moons),
  });
}

function createStarterSystems(seed) {
  const systems = [createSystem(seed, 0, 0, 0, 0)];
  const shells = [{ radius: 7.5, count: 6 }, { radius: 15.5, count: 8 }, { radius: 25, count: 10 }];
  for (const [shell, { radius, count }] of shells.entries()) {
    const rotation = hash2(shell, 1, seed ^ 0x8fe93b22) * TAU;
    // 每个壳层以球面均匀分布，再叠加以种子决定的轻微倾角，让起始星团也是立体的。
    const tilt = (hash2(shell, 4, seed ^ 0x8fe93b22) - 0.5) * 0.9;
    const cosTilt = Math.cos(tilt), sinTilt = Math.sin(tilt);
    for (let i = 0; i < count; i++) {
      const index = systems.length;
      const vertical = 1 - 2 * ((i + 0.5) / count);
      const ring = Math.sqrt(Math.max(0, 1 - vertical * vertical));
      const angle = rotation + i * GOLDEN_ANGLE + (hash2(index, 2, seed) - 0.5) * 0.52;
      const distance = radius + (hash2(index, 3, seed) - 0.5) * 4;
      const x = Math.cos(angle) * ring * distance;
      const z0 = Math.sin(angle) * ring * distance;
      const y0 = vertical * distance;
      const y = y0 * cosTilt - z0 * sinTilt;
      const z = y0 * sinTilt + z0 * cosTilt;
      systems.push(createSystem(seed, index, x, y, z));
    }
  }
  return Object.freeze(systems);
}

function validCell(cell) {
  return Number.isSafeInteger(cell) && Number.isSafeInteger(cell * GALAXY_CELL_SIZE);
}

function starInCell(seed, cellX, cellY, cellZ) {
  // 混合坐标高位，避免 noise.js 的 32 位整数哈希使远处出现整块重复。
  const high = hash3(
    Math.floor(cellX / UINT32_RANGE),
    Math.floor(cellY / UINT32_RANGE),
    Math.floor(cellZ / UINT32_RANGE),
    seed ^ 0x2382af31,
  );
  const cellSeed = (hash3(cellX, cellY, cellZ, high * UINT32_RANGE) * UINT32_RANGE) | 0;
  const x = (cellX + 0.18 + hash3(0, 1, 0, cellSeed) * 0.64) * GALAXY_CELL_SIZE;
  const y = (cellY + 0.18 + hash3(0, 2, 0, cellSeed) * 0.64) * GALAXY_CELL_SIZE;
  const z = (cellZ + 0.18 + hash3(0, 3, 0, cellSeed) * 0.64) * GALAXY_CELL_SIZE;
  if (Math.hypot(x, y, z) < STARTER_CLEARANCE) return null;
  return { cellSeed, cellX, cellY, cellZ, x, y, z };
}

function cellId(cellX, cellY, cellZ) {
  return `g${cellX}:${cellY}:${cellZ}`;
}

function generateCellSystem({ cellSeed, cellX, cellY, cellZ, x, y, z }) {
  const prefix = SYSTEM_NAMES[Math.floor(hash2(0, 3, cellSeed) * SYSTEM_NAMES.length)];
  const identity = {
    id: cellId(cellX, cellY, cellZ),
    name: `${prefix} ${cellX}·${cellY}·${cellZ}系`,
  };
  return createSystem(cellSeed, 25, x, y, z, identity);
}

class Galaxy {
  constructor(seed) {
    this.seed = seed | 0;
    this.systems = createStarterSystems(this.seed);
    this.homeSystemId = 'home';
    this.homePlanetId = 'p2';
    this.systemCache = new Map();
    Object.freeze(this);
  }

  cacheSystem(system) {
    if (this.systemCache.size >= MAX_CACHED_SYSTEMS) {
      const oldest = this.systemCache.keys().next().value;
      this.systemCache.delete(oldest);
    }
    this.systemCache.set(system.id, system);
    return system;
  }

  systemFromCell(cell) {
    const id = cellId(cell.cellX, cell.cellY, cell.cellZ);
    return this.systemCache.get(id) ?? this.cacheSystem(generateCellSystem(cell));
  }

  getSystem(id) {
    if (typeof id !== 'string') return null;
    const starter = this.systems.find((system) => system.id === id);
    if (starter) return starter;
    const match = /^g(0|-?[1-9]\d*):(0|-?[1-9]\d*):(0|-?[1-9]\d*)$/.exec(id);
    if (!match || match[0] !== id) return null;
    const cellX = Number(match[1]), cellY = Number(match[2]), cellZ = Number(match[3]);
    if (!validCell(cellX) || !validCell(cellY) || !validCell(cellZ)) return null;
    const cached = this.systemCache.get(id);
    if (cached) return cached;
    const cell = starInCell(this.seed, cellX, cellY, cellZ);
    return cell ? this.systemFromCell(cell) : null;
  }

  systemsNear(x, y, z, radiusLy = 32, limit = Infinity) {
    if (![x, y, z, radiusLy].every(Number.isFinite) || radiusLy < 0) return [];
    const maxResults = Number.isInteger(limit) && limit >= 0 ? limit : Infinity;
    const xMin = Math.floor((x - radiusLy) / GALAXY_CELL_SIZE);
    const xMax = Math.floor((x + radiusLy) / GALAXY_CELL_SIZE);
    const yMin = Math.floor((y - radiusLy) / GALAXY_CELL_SIZE);
    const yMax = Math.floor((y + radiusLy) / GALAXY_CELL_SIZE);
    const zMin = Math.floor((z - radiusLy) / GALAXY_CELL_SIZE);
    const zMax = Math.floor((z + radiusLy) / GALAXY_CELL_SIZE);
    if (![xMin, xMax, yMin, yMax, zMin, zMax].every(validCell)) return [];
    const cells = (xMax - xMin + 1) * (yMax - yMin + 1) * (zMax - zMin + 1);
    if (!Number.isSafeInteger(cells) || cells > 65536) {
      throw new RangeError('单次查询覆盖的恒星网格过多');
    }
    const nearby = [];
    for (const system of this.systems) {
      const distance = Math.hypot(system.x - x, system.y - y, system.z - z);
      if (distance <= radiusLy) nearby.push({ system, distance });
    }
    for (let cellX = xMin; cellX <= xMax; cellX++) {
      for (let cellY = yMin; cellY <= yMax; cellY++) {
        for (let cellZ = zMin; cellZ <= zMax; cellZ++) {
          const cell = starInCell(this.seed, cellX, cellY, cellZ);
          if (!cell) continue;
          const distance = Math.hypot(cell.x - x, cell.y - y, cell.z - z);
          if (distance <= radiusLy) nearby.push({ cell, distance });
        }
      }
    }
    nearby.sort((a, b) => a.distance - b.distance);
    const chosen = maxResults === Infinity ? nearby : nearby.slice(0, maxResults);
    return chosen.map((entry) => entry.system ?? this.systemFromCell(entry.cell));
  }
}

/** 由种子生成恒星系。systems 保留起始星区，其他恒星由光年坐标按需查询。 */
export function createGalaxy(seed) {
  return new Galaxy(seed);
}
