import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK } from '../js/block-ids.js';
import { createGalaxy, planetMoons, systemElevationLy } from '../js/galaxy.js';
import { PlanetTerrain } from '../js/planets.js';
import { orbitAngle, orbitPeriod, planetOrbitBasis } from '../js/orbits.js';
import {
  SPACE_UNITS_PER_LY, flightForward, movingSphereEntryFraction, readFlightCheckpoint, spaceMoonOrbit, spacePlanetEntryRadius,
  spacePlanetOrbit, spacePlanetPosition, spacePlanetVelocity, spaceSystemPosition, spaceSystemRadius, sphereEntryFraction,
  surfaceEntry, surfaceFrame, vectorHeading,
} from '../js/space-navigation.js';
import { buildOrbitalSurfaceMap } from '../js/space-terrain.js';

test('高速扫掠命中最先接触的大气边缘，贴边时仍能飞离', () => {
  const center = { x: 900000030, y: 20, z: -500000010 };
  const start = { x: center.x - 400, y: 20, z: center.z };
  assert.equal(sphereEntryFraction(start, { x: 1000, y: 0, z: 0 }, center, 30), 0.37);
  assert.equal(sphereEntryFraction(start, { x: 350, y: 0, z: 0 }, center, 30), null);
  assert.equal(sphereEntryFraction(start, { x: 450, y: 99, z: 0 }, center, 30), null);
  assert.equal(sphereEntryFraction({ ...center, x: center.x - 30 }, { x: -20, y: 0, z: 0 }, center, 30), null);
  assert.equal(sphereEntryFraction({ ...center, x: center.x - 30 }, { x: 20, y: 0, z: 0 }, center, 30), 0);
});

test('不动的飞行者也会和移动的大气边缘相接', () => {
  const hovering = { x: 45, y: 0, z: 0 };
  const still = { x: 0, y: 0, z: 0 };
  const planet = { x: 0, y: 0, z: 0 };
  assert.equal(movingSphereEntryFraction(hovering, still, planet, { x: 60, y: 0, z: 0 }, 15), 0.5);
  assert.equal(movingSphereEntryFraction(hovering, still, planet, { x: -60, y: 0, z: 0 }, 15), null);
  assert.equal(movingSphereEntryFraction({ x: 15, y: 0, z: 0 }, { x: 60, y: 0, z: 0 }, planet,
    { x: 60, y: 0, z: 0 }, 15), null);
});

test('飞行空间的行星中心和瞬时速度跟随星区时钟', () => {
  const system = createGalaxy(12345).getSystem('home');
  const body = system.planets[1];
  const period = orbitPeriod(system, body);
  const star = spaceSystemPosition(system);
  const first = spacePlanetPosition(system, body);
  const half = spacePlanetPosition(system, body, period / 2);
  assert.ok(Math.abs((first.x + half.x) / 2 - star.x) < 1e-10);
  assert.ok(Math.abs((first.z + half.z) / 2 - star.z) < 1e-10);
  assert.equal(half.y, first.y);

  const time = 63, step = 0.001;
  const before = spacePlanetPosition(system, body, time - step);
  const after = spacePlanetPosition(system, body, time + step);
  const velocity = spacePlanetVelocity(system, body, time);
  for (const axis of ['x', 'y', 'z']) {
    assert.ok(Math.abs((after[axis] - before[axis]) / (2 * step) - velocity[axis]) < 1e-7);
  }
});

test('离地位置和由外太空进入的方格位置互相映射', () => {
  const size = 3072;
  const flightPoints = [[0, 0], [111, -798], [-1110, 1500], [size / 2 - 0.5, -10]];
  for (const [x, z] of flightPoints) {
    const { normal, east } = surfaceFrame(x, z, size);
    const entry = surfaceEntry(normal, size, east);
    assert.ok(Math.abs(entry.x - x) < 1e-8);
    assert.ok(Math.abs(entry.z - z) < 1e-8);
    assert.ok(Math.abs(entry.yaw + Math.PI / 2) < 1e-8);
    assert.ok(Math.abs(entry.pitch) < 1e-8);
  }
  const point = surfaceEntry({ x: 0, y: 0, z: 1 }, size, { x: 0, y: 1, z: 0 });
  assert.equal(point.z, size / 2);
});

test('空中飞行保持准星方向，紧凑的红矮星系仍留有独立大气入口', () => {
  const direction = flightForward(2.31, -0.73);
  const heading = vectorHeading(direction);
  assert.ok(Math.abs(heading.yaw - 2.31) < 1e-12);
  assert.ok(Math.abs(heading.pitch + 0.73) < 1e-12);
  const galaxy = createGalaxy(12345);
  const homeSystem = galaxy.getSystem('home');
  assert.ok(spaceSystemRadius(homeSystem) > spacePlanetEntryRadius(homeSystem.planets[0]) * 1.5,
    '恒星在视觉上明显大于行星');
  const system = galaxy.getSystem('s1');
  assert.equal(system.star.spectralType, 'M4V');
  let outerRadius = spaceSystemRadius(system);
  for (const planet of system.planets) {
    const orbit = spacePlanetOrbit(system, planet), radius = spacePlanetEntryRadius(planet);
    assert.ok(orbit - radius > outerRadius, '入口在轨道上留有足够飞行间隙');
    outerRadius = orbit + radius;
  }
});

test('宇宙高度改变飞行方向及命中位置，行星随所属恒星系升降', () => {
  const galaxy = createGalaxy(12345);
  const home = galaxy.getSystem('home');
  assert.equal(spaceSystemPosition(home).y, 0);
  const system = galaxy.systemsNear(0, 0, 0).find(candidate => Math.abs(systemElevationLy(candidate)) > 0.3);
  assert.ok(system, '起始星区应有不同高度的恒星系');
  const body = system.planets[0];
  const center = spacePlanetPosition(system, body);
  // 行星沿倾斜轨道升降：高度等于恒星系银道高度加上轨道面的纵向分量。
  const basis = planetOrbitBasis(body);
  const angle = orbitAngle(system, body);
  const orbitalHeight = spacePlanetOrbit(system, body)
    * (basis.u.y * Math.cos(angle) + basis.v.y * Math.sin(angle));
  assert.ok(Math.abs(center.y - (systemElevationLy(system) * SPACE_UNITS_PER_LY + orbitalHeight)) < 1e-9);
  assert.ok(Math.abs(basis.v.y) > 1e-6, '外侧恒星系的行星轨道应有可测的倾角');

  const start = spacePlanetPosition(home, home.planets[1]);
  const route = { x: center.x - start.x, y: center.y - start.y, z: center.z - start.z };
  const { yaw, pitch } = vectorHeading(route);
  assert.equal(Math.sign(pitch), Math.sign(route.y));
  const direction = flightForward(yaw, pitch);
  const radius = spacePlanetEntryRadius(body);
  const length = Math.hypot(route.x, route.y, route.z) + radius;
  const thrust = { x: direction.x * length, y: direction.y * length, z: direction.z * length };
  const contact = sphereEntryFraction(start, thrust, center, radius);
  assert.ok(contact !== null && contact > 0 && contact < 1);
  assert.equal(sphereEntryFraction(start, { ...thrust, y: 0 }, center, radius), null);
});

test('飞行存档只接受有限坐标并验证航点归属', () => {
  const galaxy = createGalaxy(12345);
  const state = { x: 12, y: -3, z: 25, yaw: 7, pitch: 4, targetSystemId: 'home', targetBodyId: 'p2' };
  const restored = readFlightCheckpoint(galaxy, state);
  assert.equal(restored.targetBodyId, 'p2');
  assert.ok(restored.yaw < Math.PI * 2 && restored.pitch < Math.PI / 2);
  assert.equal(readFlightCheckpoint(galaxy, { ...state, targetBodyId: 'unknown' }).targetBodyId, null);
  assert.equal(readFlightCheckpoint(galaxy, { ...state, targetSystemId: 'unknown' }).targetSystemId, null);
  assert.equal(readFlightCheckpoint(galaxy, { ...state, x: Infinity }), null);
  assert.equal(readFlightCheckpoint(galaxy, { ...state, pitch: '4' }), null);
  const surfaceChart = { systemId: 'home', bodyId: 'p2', x: 8876, z: 1876 };
  assert.deepEqual(readFlightCheckpoint(galaxy, { ...state, surfaceChart }).surfaceChart, surfaceChart);
  assert.equal(readFlightCheckpoint(galaxy, { ...state, surfaceChart: { ...surfaceChart, bodyId: 'unknown' } }).surfaceChart, undefined);
  assert.equal(readFlightCheckpoint(galaxy, { ...state, surfaceChart: { ...surfaceChart, z: Infinity } }).surfaceChart, undefined);
});

test('从太空看到的海陆边界和地貌来自实际着陆经纬的地形', () => {
  const home = createGalaxy(12345).getSystem('home');
  for (const body of home.planets) {
    const { pixels, width, height } = buildOrbitalSurfaceMap(body);
    const terrain = new PlanetTerrain(body.seed, body.config, body.sizeBlocks);
    const mapPosition = (coordinate, limit) => ((coordinate + 0.5) / limit - 0.5) * body.sizeBlocks;
    let land = 0, water = 0, grass = 0, sand = 0, ice = 0, snow = 0;
    for (let row = 2; row < height; row += 7) {
      for (let column = 3; column < width; column += 7) {
        const { normal } = surfaceFrame(mapPosition(column, width), mapPosition(row, height), body.sizeBlocks);
        const entry = surfaceEntry(normal, body.sizeBlocks, { x: 0, y: 0, z: 1 });
        const x = Math.floor(entry.x + 1e-8), z = Math.floor(entry.z + 1e-8);
        const elevation = terrain.heightAt(x, z);
        const i = (row * width + column) * 4;
        const [red, green, blue] = pixels.subarray(i, i + 3);
        const submerged = elevation < body.config.seaLevel;
        const waterTint = submerged ? terrain.waterColorAt?.(x, z, elevation) : null;
        const isRiverOrSwamp = Boolean(waterTint && waterTint[1] > waterTint[2]);
        const looksLikeOcean = red <= 54 && blue - red > 80;
        const looksLikeRiverOrSwamp = green >= blue && green > red && red <= 90;
        assert.equal(isRiverOrSwamp ? (looksLikeOcean || looksLikeRiverOrSwamp) : looksLikeOcean, submerged, `海陆分类不符 ${body.name} (${x}, ${z})`);
        if (submerged) {
          water++;
        } else {
          land++;
          const { top } = terrain.surfaceAt(x, z, elevation);
          if (top === BLOCK.GRASS) {
            grass++;
            assert.ok(green > red && green > blue);
          } else if (top === BLOCK.SAND) {
            sand++;
            assert.ok(red > green && green > blue);
          } else if (top === BLOCK.ICE) {
            ice++;
            assert.ok(red < 190 && red < green && green < blue);
          } else if (top === BLOCK.SNOW) {
            snow++;
            assert.ok(red > 200 && red <= green && green <= blue);
          }
        }
      }
    }
    assert.ok(land > 0, body.name);
    if (body.config.type === 'life' || body.config.type === 'ocean') assert.ok(water > 0, body.name);
    if (body.config.type === 'life') assert.ok(grass > 0);
    if (body.config.type === 'desert') assert.ok(sand > 0);
    if (body.config.type === 'ice') assert.ok(ice > 0 && snow > 0 && water === 0);
    assert.deepEqual(pixels, buildOrbitalSurfaceMap(body).pixels);
  }
});

test('卫星绕主星公转且轨道速度与位置一致，不与主星或兄弟卫星重叠', () => {
  const galaxy = createGalaxy(12345);
  const home = galaxy.getSystem('home');
  const host = home.planets.find(p => p.id === 'p2');
  const moons = planetMoons(home, host.id);
  assert.ok(moons.length >= 1);
  const moon = moons[0];
  const hostPos = spacePlanetPosition(home, host, 120);
  const moonPos = spacePlanetPosition(home, moon, 120);
  const dist = Math.hypot(moonPos.x - hostPos.x, moonPos.y - hostPos.y, moonPos.z - hostPos.z);
  assert.ok(dist > spacePlanetEntryRadius(host) + spacePlanetEntryRadius(moon), '卫星入口不与主星重叠');
  const breathingRoom = spaceMoonOrbit(home, moon)
    - spacePlanetEntryRadius(host) - spacePlanetEntryRadius(moon);
  assert.ok(breathingRoom >= 40, '卫星与主星大气入口之间留有明显间距');
  if (moons[1]) {
    assert.ok(spaceMoonOrbit(home, moons[1]) > spaceMoonOrbit(home, moon),
      '兄弟卫星的轨道逐层向外展开');
  }

  const step = 1e-3;
  const before = spacePlanetPosition(home, moon, 120 - step);
  const after = spacePlanetPosition(home, moon, 120 + step);
  const velocity = spacePlanetVelocity(home, moon, 120);
  assert.ok(Math.abs((after.x - before.x) / (2 * step) - velocity.x) < 1e-4);
  assert.ok(Math.abs((after.y - before.y) / (2 * step) - velocity.y) < 1e-4);
  assert.ok(Math.abs((after.z - before.z) / (2 * step) - velocity.z) < 1e-4);

  const moonCheckpoint = readFlightCheckpoint(galaxy, {
    x: 10, y: 20, z: 30, yaw: 0.4, pitch: -0.2,
    targetSystemId: 'home', targetBodyId: moon.id,
  });
  assert.equal(moonCheckpoint.targetBodyId, moon.id);
});
