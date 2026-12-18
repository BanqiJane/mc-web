import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createGalaxy, findBody, GALAXY_CELL_SIZE, MAX_PLANET_SIZE, PLANET_SIZE_SCALE, planetMoons } from '../js/galaxy.js';
import { CHUNK } from '../js/terrain-common.js';

test('恒星系、星图位置和行星地址由同一个种子稳定生成', () => {
  const galaxy = createGalaxy(12345);
  assert.deepEqual(createGalaxy(12345), galaxy);
  assert.notDeepEqual(createGalaxy(12346).systems, galaxy.systems);
  assert.equal(galaxy.systems.length, 25);
  // 未变为新增星球类型的行星，其地址、轨道和地形种子继续沿用旧版数据；尺寸按新的上限重新抽取。
  const existingSystems = galaxy.systems.map(({ moons: _moons, ...system }) => ({
    ...system,
    planets: system.planets
      .filter(planet => planet.config.type !== 'ice' && planet.config.type !== 'scorched')
      .map(({ config: { type, richness, label, faunaDensity, allowLife }, ...planet }) => ({
        ...planet,
        sizeBlocks: planet.sizeBlocks / PLANET_SIZE_SCALE,
        config: { type, richness, label, seaLevel: type === 'life' ? 16 : type === 'ocean' ? 31 : -1, faunaDensity, allowLife },
      })),
  }));
  const fingerprint = createHash('sha256').update(JSON.stringify(existingSystems)).digest('hex');
  assert.equal(fingerprint, '9f09e65a37c65035aff9cf17356e2e873a4dce96f73061159d2f0ce7df924be7');
  const systemIds = new Set(galaxy.systems.map(system => system.id));
  const systemNames = new Set(galaxy.systems.map(system => system.name));
  assert.equal(systemIds.size, galaxy.systems.length);
  assert.equal(systemNames.size, galaxy.systems.length);
  assert.ok(galaxy.systems.slice(1).every(system => {
    const distance = Math.hypot(system.x, system.y, system.z);
    return distance >= 5.5 && distance <= 27;
  }));
  // 起始星团不再铺在单一平面上：三个壳层都应有明显的银道高度差。
  assert.ok(galaxy.systems.slice(1).some(system => system.y > 3));
  assert.ok(galaxy.systems.slice(1).some(system => system.y < -3));
});

test('家园围绕 G2V 恒星运行，兼容原普通生命星球的地形种子', () => {
  const galaxy = createGalaxy(-12345);
  const home = galaxy.systems.find(system => system.id === galaxy.homeSystemId);
  assert.equal(galaxy.getSystem(galaxy.homeSystemId), home);
  const planet = home.planets.find(planet => planet.id === galaxy.homePlanetId);
  assert.equal(home.star.spectralType, 'G2V');
  assert.equal(home.star.luminosity, 1);
  assert.equal(planet.orbitAU, 1);
  assert.equal(planet.inHabitableZone, true);
  assert.equal(planet.config.type, 'life');
  assert.equal(planet.config.richness, 'normal');
  assert.equal(planet.sizeBlocks, 3072 * PLANET_SIZE_SCALE);
  assert.equal(planet.seed, galaxy.seed);
  assert.deepEqual(home.planets.map(planet => planet.config.type), ['desert', 'life', 'ocean', 'mineral', 'ice']);
  assert.equal(home.planets.at(-1).name, '寒镜');
});

test('任意方向和远距离的光年位置都可按需查询，重叠区域的恒星保持相同地址和轨道', () => {
  const galaxy = createGalaxy(12345);
  const independentlyGenerated = createGalaxy(12345);
  const distantPositions = [
    [48, 0, 0], [-48, 0, 0], [0, 0, 48], [0, 0, -48], [36, 34, -28],
    [-12345, 6789, 23456], [2 ** 36, -(2 ** 35), -(2 ** 38)],
  ];
  for (const [x, y, z] of distantPositions) {
    const radius = 24;
    const nearby = galaxy.systemsNear(x, y, z, radius);
    assert.ok(nearby.length >= 10);
    assert.equal(new Set(nearby.map(system => system.id)).size, nearby.length);
    assert.ok(nearby.some(({ id }) => id.startsWith('g')));
    let previous = 0;
    for (const system of nearby) {
      const distance = Math.hypot(system.x - x, system.y - y, system.z - z);
      assert.ok(distance >= previous && distance <= radius);
      previous = distance;
      assert.deepEqual(independentlyGenerated.getSystem(system.id), system);
    }
    const shifted = new Map(independentlyGenerated.systemsNear(x + GALAXY_CELL_SIZE, y, z, radius)
      .map(system => [system.id, system]));
    const shared = nearby.filter(system => shifted.has(system.id));
    assert.ok(shared.length > 0);
    for (const system of shared) assert.deepEqual(shifted.get(system.id), system);
  }
  assert.equal(galaxy.systems.length, 25);
  assert.equal(galaxy.getSystem('g0:0:0'), null);
  assert.equal(galaxy.getSystem('g10:0:2\n'), null);
  assert.equal(galaxy.getSystem('g01:0:2'), null);
  assert.equal(galaxy.getSystem('g999999999999999999:0:-5'), null);
  assert.deepEqual(galaxy.systemsNear(Infinity, 0, 0), []);
  assert.ok(galaxy.systemsNear(450, 0, -290, 24).some(system => system.planets.at(-1).config.type === 'ice'));
  const limited = galaxy.systemsNear(450, 0, -290, 24, 5);
  assert.equal(limited.length, 5);
  assert.deepEqual(limited, galaxy.systemsNear(450, 0, -290, 24).slice(0, 5));
});

test('超过 32 位的网格坐标不会复用同一批行星', () => {
  const galaxy = createGalaxy(12345);
  const source = galaxy.getSystem('g10:0:-8');
  const farX = galaxy.getSystem(`g${10 + 2 ** 32}:0:-8`);
  const farY = galaxy.getSystem(`g10:0:${-8 - 2 ** 32}`);
  const farZ = galaxy.getSystem(`g10:${2 ** 33}:-8`);
  const terrainSeeds = (system) => system.planets.map(planet => planet.seed);
  assert.notDeepEqual(terrainSeeds(farX), terrainSeeds(source));
  assert.notDeepEqual(terrainSeeds(farY), terrainSeeds(source));
  assert.notDeepEqual(terrainSeeds(farZ), terrainSeeds(source));
  assert.deepEqual(galaxy.systemsNear(farY.x, farY.y, farY.z, 0), [farY]);
});

test('所有生命星球位于各自恒星的宜居带，轨道有序且地表尺寸按区块对齐', () => {
  for (let seed = -32; seed < 32; seed++) {
    const galaxy = createGalaxy(seed);
    const spectralClasses = new Set(galaxy.systems.map(system => system.star.spectralType[0]));
    assert.deepEqual(spectralClasses, new Set(['M', 'K', 'G', 'F', 'A']));
    for (const [index, richness] of ['sparse', 'lush'].entries()) {
      const nearby = galaxy.systems[index + 1];
      assert.ok(nearby.planets.some(planet => planet.config.type === 'life' && planet.config.richness === richness));
    }
    for (const system of [...galaxy.systems, ...galaxy.systemsNear(75, 12, -80, 12)]) {
      const { star, habitableZone: zone, planets } = system;
      assert.ok(zone.inner > 0 && zone.inner < zone.outer);
      assert.ok(Math.abs(star.luminosity / zone.inner ** 2 - 1.1) < 1e-12);
      assert.ok(Math.abs(star.luminosity / zone.outer ** 2 - 0.35) < 1e-12);
      assert.ok(planets.length >= 4 && planets.length <= 7);
      assert.equal(new Set(planets.map(planet => planet.id)).size, planets.length);
      let previousOrbit = 0;
      for (const planet of planets) {
        assert.ok(planet.orbitAU > previousOrbit);
        previousOrbit = planet.orbitAU;
        assert.equal(planet.inHabitableZone, planet.orbitAU >= zone.inner && planet.orbitAU <= zone.outer);
        assert.equal(planet.config.allowLife, planet.inHabitableZone);
        if (planet.config.type === 'life') assert.ok(planet.inHabitableZone);
        if (planet.config.type === 'ice') {
          assert.ok(planet.orbitAU > zone.outer);
          assert.equal(planet, planets.at(-1));
        }
        if (planet.config.type === 'scorched') assert.ok(planet.orbitAU < zone.inner);
        assert.ok(planet.sizeBlocks >= 1024 * PLANET_SIZE_SCALE && planet.sizeBlocks <= MAX_PLANET_SIZE);
        assert.equal(planet.sizeBlocks % (CHUNK * 2), 0);
        assert.ok(planet.angle >= 0 && planet.angle < Math.PI * 2);
      }
    }
  }
});

test('炙热星球只出现在恒星内侧，越靠近恒星的行星与内侧卫星越容易炙热', () => {
  let nearTotal = 0, nearHot = 0, midTotal = 0, midHot = 0;
  let innerMoonTotal = 0, innerMoonHot = 0, outerMoonTotal = 0, outerMoonHot = 0;
  for (let seed = 1; seed <= 48; seed++) {
    const galaxy = createGalaxy(seed);
    for (const system of galaxy.systems) {
      const { habitableZone: zone } = system;
      for (const planet of system.planets) {
        if (planet.orbitAU >= zone.inner) continue;
        const heat = Math.max(0, Math.min(1, (zone.inner / planet.orbitAU - 1) / 3));
        if (heat >= 0.5) {
          nearTotal++;
          if (planet.config.type === 'scorched') nearHot++;
        } else {
          midTotal++;
          if (planet.config.type === 'scorched') midHot++;
        }
      }
      for (const moon of system.moons) {
        if (moon.moonIndex === 0) {
          innerMoonTotal++;
          if (moon.config.type === 'scorched') innerMoonHot++;
        } else {
          outerMoonTotal++;
          if (moon.config.type === 'scorched') outerMoonHot++;
        }
      }
    }
  }
  assert.ok(nearHot > 0 && midHot > 0, '恒星内侧应生成炙热星球');
  assert.ok(nearHot / nearTotal > midHot / midTotal, '越靠近恒星，炙热星球比例应越高');
  assert.ok(innerMoonHot > 0, '靠近主行星的卫星应能生成炙热星球');
  assert.ok(innerMoonHot / innerMoonTotal > outerMoonHot / outerMoonTotal, '内侧卫星更应常见炙热星球');
});

test('卫星系统按主星大小概率生成，大概率为矿藏和沙漠星球，且大气层按类型区分', () => {
  let smallPlanets = 0, smallWithMoons = 0, smallMoonTotal = 0, smallMoonSizeSum = 0;
  let largePlanets = 0, largeWithMoons = 0, largeMoonTotal = 0, largeMoonSizeSum = 0;
  let totalMoons = 0, barrenMoons = 0;
  const airlessTypes = new Set(['mineral']);
  const variableAirTypes = new Set(['desert', 'scorched', 'ice']);
  const checkAtmosphere = (config) => {
    const air = config.atmosphere;
    if (airlessTypes.has(config.type)) {
      assert.equal(air.hasAtmosphere, false);
      assert.equal(air.hasClouds, false);
      assert.equal(air.density, 0);
      assert.equal(air.thickness, 0);
      return;
    }
    if (variableAirTypes.has(config.type)) {
      assert.ok(['none', 'thin', 'variable'].includes(air.tier), `${config.type} 应有三种大气形态`);
      assert.equal(air.hasAtmosphere, air.tier !== 'none');
      assert.equal(air.hasClouds, air.tier !== 'none');
      assert.equal(air.density === 0, air.tier === 'none');
      assert.equal(air.thickness === 0, air.tier === 'none');
      if (air.tier !== 'none') {
        assert.ok(air.density > 0 && air.thickness > 0 && air.scaleHeight > 0);
      }
      return;
    }
    assert.equal(air.hasAtmosphere, true);
    assert.equal(air.hasClouds, true);
    assert.ok(air.density > 0 && air.thickness > 0);
  };

  for (let seed = 1; seed <= 24; seed++) {
    const galaxy = createGalaxy(seed);
    const home = galaxy.getSystem('home');
    const homeMoons = planetMoons(home, galaxy.homePlanetId);
    assert.ok(homeMoons.length >= 1, '家园应至少有一颗天然卫星');

    for (const system of galaxy.systems) {
      for (const planet of system.planets) {
        checkAtmosphere(planet.config);

        const moons = planetMoons(system, planet.id);
        if (planet.sizeBlocks <= 1792 * PLANET_SIZE_SCALE) {
          smallPlanets++;
          if (moons.length) smallWithMoons++;
          smallMoonTotal += moons.length;
          for (const m of moons) smallMoonSizeSum += m.sizeBlocks;
        } else if (planet.sizeBlocks >= 3328 * PLANET_SIZE_SCALE) {
          largePlanets++;
          if (moons.length) largeWithMoons++;
          largeMoonTotal += moons.length;
          for (const m of moons) largeMoonSizeSum += m.sizeBlocks;
        }
        for (const moon of moons) {
          totalMoons++;
          assert.equal(moon.isMoon, true);
          assert.equal(moon.parentId, planet.id);
          assert.equal(findBody(system, moon.id), moon);
          assert.ok(moon.sizeBlocks >= 512 * PLANET_SIZE_SCALE && moon.sizeBlocks < planet.sizeBlocks);
          assert.equal(moon.sizeBlocks % (CHUNK * 2), 0);
          checkAtmosphere(moon.config);
          if (moon.config.type === 'mineral' || moon.config.type === 'desert' || moon.config.type === 'scorched') {
            barrenMoons++;
          }
        }
      }
    }
  }

  assert.ok(largeWithMoons / largePlanets > smallWithMoons / smallPlanets, '大行星生成卫星的概率应高于小行星');
  assert.ok(largeMoonTotal / largePlanets > smallMoonTotal / smallPlanets, '大行星平均卫星数量应高于小行星');
  assert.ok(largeMoonSizeSum / largeMoonTotal > smallMoonSizeSum / smallMoonTotal, '大行星的卫星平均尺寸应更大');
  assert.ok(barrenMoons / totalMoons > 0.78, '卫星大概率应为矿藏或沙漠星球');
});
