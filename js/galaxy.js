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
const MIN_MOON_SIZE = 512;
const MAX_MOON_SIZE = 1536;
const HOME_TYPES = ['desert', 'life', 'ocean', 'mineral'];
const SIZE_RANGES = {
  life: [2560, 4096],
  mineral: [1024, 2944],
  ocean: [2816, 4096],
  desert: [1536, 3328],
  ice: [2048, 3584],
  scorched: [1280, 3072],
};
const TAU = Math.PI * 2;
const SIZE_STEP = CHUNK * 2;
const UINT32_RANGE = 2 ** 32;
const STARTER_CLEARANCE = 30;
export const GALAXY_CELL_SIZE = 8; // 光年

/** 星图 x/y 是银盘俯视投影；恒星高度同样由种子确定，单位为光年。 */
export function systemElevationLy(system) {
  if (system.id === 'home') return 0;
  return (hash2(19, 7, system.planets[0].seed) - 0.5) * 7;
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

function createMoons(seed, systemIndex, planet, orbitIndex, isHomePlanet, zone) {
  const roll = (channel) => hash3(systemIndex, orbitIndex, channel, seed ^ 0x6a09e667);
  const sizeNorm = Math.max(0, Math.min(1, (planet.sizeBlocks - 1024) / (4096 - 1024)));
  const hasMoonChance = 0.25 + 0.60 * sizeNorm;
  if (!isHomePlanet && roll(1) >= hasMoonChance) return [];
  const maxMoons = planet.sizeBlocks < 1792 ? 1 : planet.sizeBlocks < 2816 ? 2 : planet.sizeBlocks < 3584 ? 3 : 4;
  let count = 1;
  for (let m = 1; m < maxMoons; m++) {
    if (roll(10 + m) < 0.22 + 0.44 * sizeNorm) count++;
    else break;
  }
  const maxForHost = Math.max(
    MIN_MOON_SIZE,
    Math.min(MAX_MOON_SIZE, Math.floor(planet.sizeBlocks * 0.45 / SIZE_STEP) * SIZE_STEP),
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

function createSystem(seed, index, x, y, identity) {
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
    const [minSize, maxSize] = SIZE_RANGES[type];
    const sizeBlocks = isHomePlanet ? 3072
      : minSize + Math.floor(roll(3) * (1 + (maxSize - minSize) / SIZE_STEP)) * SIZE_STEP;
    return Object.freeze({
      id: `p${orbitIndex + 1}`,
      name: home ? HOME_NAMES[orbitIndex] : `${name.slice(0, -1)} ${ORBIT_NAMES[orbitIndex]}`,
      orbitAU,
      angle: roll(4) * TAU,
      inHabitableZone,
      sizeBlocks,
      seed: isHomePlanet ? seed : ((roll(5) * 2 ** 32) | 0),
      config: Object.freeze({ ...createPlanet(type, richness, roll(7)), allowLife: inHabitableZone }),
    });
  });
  const moons = planets.flatMap((planet, orbitIndex) =>
    createMoons(seed, index, planet, orbitIndex, home && planet.config.type === 'life', zone),
  );
  const id = identity?.id ?? (home ? 'home' : `s${index}`);
  return Object.freeze({
    id, name, x, y, star, habitableZone: zone,
    planets: Object.freeze(planets),
    moons: Object.freeze(moons),
  });
}

function createStarterSystems(seed) {
  const systems = [createSystem(seed, 0, 0, 0)];
  const rings = [{ radius: 7.5, count: 6 }, { radius: 15.5, count: 8 }, { radius: 25, count: 10 }];
  for (const [ring, { radius, count }] of rings.entries()) {
    const rotation = hash2(ring, 1, seed ^ 0x8fe93b22) * TAU;
    for (let i = 0; i < count; i++) {
      const index = systems.length;
      const angle = rotation + (i + (hash2(index, 2, seed) - 0.5) * 0.62) * TAU / count;
      const distance = radius + (hash2(index, 3, seed) - 0.5) * 4;
      systems.push(createSystem(seed, index, Math.cos(angle) * distance, Math.sin(angle) * distance));
    }
  }
  return Object.freeze(systems);
}

function validCell(cell) {
  return Number.isSafeInteger(cell) && Number.isSafeInteger(cell * GALAXY_CELL_SIZE);
}

function starInCell(seed, cellX, cellY) {
  // 混合坐标高位，避免 noise.js 的 32 位整数哈希使远处出现整块重复。
  const high = hash2(Math.floor(cellX / UINT32_RANGE), Math.floor(cellY / UINT32_RANGE), seed ^ 0x2382af31);
  const cellSeed = (hash2(cellX, cellY, high * UINT32_RANGE) * UINT32_RANGE) | 0;
  const x = (cellX + 0.18 + hash2(0, 1, cellSeed) * 0.64) * GALAXY_CELL_SIZE;
  const y = (cellY + 0.18 + hash2(0, 2, cellSeed) * 0.64) * GALAXY_CELL_SIZE;
  if (Math.hypot(x, y) < STARTER_CLEARANCE) return null;
  return { cellSeed, cellX, cellY, x, y };
}

function generateCellSystem({ cellSeed, cellX, cellY, x, y }) {
  const prefix = SYSTEM_NAMES[Math.floor(hash2(0, 3, cellSeed) * SYSTEM_NAMES.length)];
  const identity = {
    id: `g${cellX}:${cellY}`,
    name: `${prefix} ${cellX}·${cellY}系`,
  };
  return createSystem(cellSeed, 25, x, y, identity);
}

class Galaxy {
  constructor(seed) {
    this.seed = seed | 0;
    this.systems = createStarterSystems(this.seed);
    this.homeSystemId = 'home';
    this.homePlanetId = 'p2';
    Object.freeze(this);
  }

  getSystem(id) {
    if (typeof id !== 'string') return null;
    const starter = this.systems.find((system) => system.id === id);
    if (starter) return starter;
    const match = /^g(0|-?[1-9]\d*):(0|-?[1-9]\d*)$/.exec(id);
    if (!match || match[0] !== id) return null;
    const cellX = Number(match[1]), cellY = Number(match[2]);
    if (!validCell(cellX) || !validCell(cellY)) return null;
    const cell = starInCell(this.seed, cellX, cellY);
    return cell ? generateCellSystem(cell) : null;
  }

  systemsNear(x, y, radiusLy = 32) {
    if (![x, y, radiusLy].every(Number.isFinite) || radiusLy < 0) return [];
    const xMin = Math.floor((x - radiusLy) / GALAXY_CELL_SIZE);
    const xMax = Math.floor((x + radiusLy) / GALAXY_CELL_SIZE);
    const yMin = Math.floor((y - radiusLy) / GALAXY_CELL_SIZE);
    const yMax = Math.floor((y + radiusLy) / GALAXY_CELL_SIZE);
    if (![xMin, xMax, yMin, yMax].every(validCell)) return [];
    if ((xMax - xMin + 1) * (yMax - yMin + 1) > 65536) {
      throw new RangeError('单次查询覆盖的恒星网格过多');
    }
    const nearby = [];
    for (const system of this.systems) {
      const distance = Math.hypot(system.x - x, system.y - y);
      if (distance <= radiusLy) nearby.push({ system, distance });
    }
    for (let cellX = xMin; cellX <= xMax; cellX++) {
      for (let cellY = yMin; cellY <= yMax; cellY++) {
        const cell = starInCell(this.seed, cellX, cellY);
        if (!cell) continue;
        const distance = Math.hypot(cell.x - x, cell.y - y);
        if (distance <= radiusLy) nearby.push({ system: generateCellSystem(cell), distance });
      }
    }
    nearby.sort((a, b) => a.distance - b.distance);
    return nearby.map(({ system }) => system);
  }
}

/** 由种子生成恒星系。systems 保留起始星区，其他恒星由光年坐标按需查询。 */
export function createGalaxy(seed) {
  return new Galaxy(seed);
}
