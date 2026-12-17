import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGalaxy, planetMoons } from '../js/galaxy.js';
import {
  bodyOrientation, bodySpinAxis, isTidallyLocked, moonOrbitBasis, moonSpinAxis, orbitAngle,
  orbitAngularSpeed, orbitPeriod, planetOrbitBasis, planetSpinAxis, rotateBodyVector,
  rotationAngle, rotationAngularSpeed, rotationPeriod, secondsForSolarTime, solarDayPeriod,
  solarTimeOfDay, starDirection, surfaceSunDirection, unrotateBodyVector,
} from '../js/orbits.js';
import { orbitVectorToSurface, surfaceFrame } from '../js/planet-frame.js';

const TAU = 2 * Math.PI;
const galaxy = createGalaxy(12345);
const home = galaxy.getSystem('home');
const aoshima = home.planets[1];

function equalWithin(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`);
}

function equalVector(actual, expected) {
  for (const axis of ['x', 'y', 'z']) equalWithin(actual[axis], expected[axis]);
}

function angularDifference(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

test('公转保留初始位置，周期在同一恒星系内符合开普勒关系', () => {
  assert.equal(orbitPeriod(home, aoshima), 1800);
  for (const system of [...galaxy.systems, ...galaxy.systemsNear(105, 16, -242, 16)]) {
    const inner = system.planets[0];
    const innerPeriod = orbitPeriod(system, inner);
    assert.ok(innerPeriod >= 420 - 1e-9);
    for (const body of system.planets) {
      const period = orbitPeriod(system, body);
      assert.equal(orbitAngle(system, body, 0), body.angle);
      equalWithin(angularDifference(orbitAngle(system, body, period), body.angle), 0);
      equalWithin(period / innerPeriod, (body.orbitAU / inner.orbitAU) ** 1.5);
      const dt = 1e-3;
      equalWithin(angularDifference(orbitAngle(system, body, dt), body.angle) / dt, orbitAngularSpeed(system, body));
    }
  }

  const heavier = { ...home, star: { ...home.star, mass: 1.04 } };
  equalWithin(orbitPeriod(home, aoshima) / orbitPeriod(heavier, aoshima), Math.sqrt(heavier.star.mass));
});

test('自转和公转以共同时间推进，青屿维持五分钟的太阳日', () => {
  assert.equal(solarDayPeriod(home, aoshima), 300);
  equalWithin(rotationPeriod(home, aoshima), 1800 / 7);
  equalWithin(rotationAngularSpeed(home, aoshima) - orbitAngularSpeed(home, aoshima), TAU / 300);

  const vector = { x: 0.3, y: 0.7, z: -0.2 };
  const seconds = 17312.28;
  const orientation = bodyOrientation(home, aoshima, seconds);
  const { x, y, z, w } = orientation;
  equalWithin(Math.hypot(x, y, z, w), 1);
  const axis = planetSpinAxis(aoshima);
  equalVector(rotateBodyVector(orientation, { x: 0, y: 0, z: 1 }), axis);
  equalWithin(Math.acos(axis.y), 0.4084);
  equalVector(unrotateBodyVector(orientation, rotateBodyVector(orientation, vector)), vector);
  const dt = 1e-3;
  equalWithin(angularDifference(rotationAngle(home, aoshima, seconds + dt), rotationAngle(home, aoshima, seconds)) / dt,
    rotationAngularSpeed(home, aoshima));
  equalWithin(angularDifference(rotationAngle(home, aoshima, seconds + rotationPeriod(home, aoshima)),
    rotationAngle(home, aoshima, seconds)), 0);
  equalWithin(solarTimeOfDay(home, aoshima, seconds + 300), solarTimeOfDay(home, aoshima, seconds));
});

test('内侧卫星潮汐锁定，外侧卫星公转更慢并保留独立自转', () => {
  const host = home.planets[1];
  const moons = planetMoons(home, host.id);
  assert.ok(moons.length >= 2);
  const [inner, outer] = moons;
  assert.ok(orbitPeriod(home, inner) < orbitPeriod(home, outer), '外圈卫星公转更慢');
  assert.equal(isTidallyLocked(home, inner), true);
  assert.equal(isTidallyLocked(home, outer), false);
  equalWithin(rotationPeriod(home, inner), orbitPeriod(home, inner));
  equalWithin(solarDayPeriod(home, inner),
    TAU / (orbitAngularSpeed(home, inner) - orbitAngularSpeed(home, host)));
  assert.notEqual(rotationPeriod(home, outer), orbitPeriod(home, outer), '外圈卫星保留自己的自转');

  const seconds = 17312.28;
  equalWithin(angularDifference(rotationAngle(home, inner, seconds + orbitPeriod(home, inner)),
    rotationAngle(home, inner, seconds)), 0);
});

test('地表阳光方向和太空里的受光面一致，跨经线和过极也成立', () => {
  for (const system of [home, galaxy.getSystem('s1')]) {
    for (const body of [system.planets[0], system.planets[1]]) {
      const time = 52889.51;
      const orientation = bodyOrientation(system, body, time);
      const source = unrotateBodyVector(orientation, starDirection(system, body, time));
      for (const [x, z] of [[0, 0], [307.5, -808], [-body.sizeBlocks / 2, 60], [886.5, body.sizeBlocks / 2 + 100]]) {
        const frame = surfaceFrame(x, z, body.sizeBlocks);
        const direction = surfaceSunDirection(system, body, time, x, z);
        equalVector(direction, orbitVectorToSurface(frame, source));
        equalVector(direction, surfaceSunDirection(system, body, time, x + body.sizeBlocks, z - 2 * body.sizeBlocks));
      }
    }
  }
});

test('时间跳转使用当前位置的太阳时，长时间后重新生成星系仍可恢复确定的相位', () => {
  const long = 1_000_000_000_001.25;
  const restored = createGalaxy(12345).getSystem('home');
  assert.equal(orbitAngle(home, aoshima, long), orbitAngle(restored, restored.planets[1], long));
  assert.deepEqual(bodyOrientation(home, aoshima, long), bodyOrientation(restored, restored.planets[1], long));
  const longitude = aoshima.sizeBlocks / 5;
  const noon = secondsForSolarTime(home, aoshima, 76283.47, longitude, 0.25);
  assert.ok(noon >= 76283.47);
  equalWithin(solarTimeOfDay(home, aoshima, noon, longitude), 0.25);
  // 青屿有 23.4° 轴倾角，正午太阳高度随季节变化，但仍应高高挂在天空中。
  assert.ok(surfaceSunDirection(home, aoshima, noon, longitude, 0).y > 0.8);
  equalWithin(secondsForSolarTime(home, aoshima, noon, longitude, 0.25), noon);

  // 零倾角对照仍保持旧版行为：赤道正午太阳位于天顶。
  const flatBody = { ...aoshima, axialTilt: 0, inclination: 0, node: 0 };
  const flatSystem = { ...home, planets: home.planets.map(planet => planet.id === flatBody.id ? flatBody : planet) };
  const flatNoon = secondsForSolarTime(flatSystem, flatBody, 76283.47, longitude, 0.25);
  equalVector(surfaceSunDirection(flatSystem, flatBody, flatNoon, longitude, 0), { x: 0, y: 1, z: 0 });
});

test('行星和卫星具有真实轴倾角、轨道倾角与各自不同的自转周期', () => {
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  const periods = new Set();
  for (const system of [home, galaxy.getSystem('s1')]) {
    for (const body of system.planets) {
      const basis = planetOrbitBasis(body);
      const spin = planetSpinAxis(body);
      assert.ok(body.axialTilt > 0, `${body.name} 应有自转轴倾角`);
      equalWithin(angle(basis.n, spin), body.axialTilt);
      equalWithin(angle({ x: 0, y: 1, z: 0 }, basis.n), Math.abs(body.inclination));
      equalWithin(Math.hypot(basis.u.x, basis.u.y, basis.u.z), 1);
      equalWithin(Math.hypot(basis.v.x, basis.v.y, basis.v.z), 1);
      equalWithin(dot(basis.u, basis.v), 0);
    }
    for (const moon of system.moons) {
      const host = system.planets.find(planet => planet.id === moon.parentId);
      const basis = moonOrbitBasis(system, moon);
      const hostSpin = planetSpinAxis(host);
      const spin = moonSpinAxis(system, moon);
      assert.ok(moon.axialTilt > 0, `${moon.name} 应有自转轴倾角`);
      equalWithin(angle(basis.n, hostSpin), Math.abs(moon.inclination));
      equalWithin(angle(basis.n, spin), moon.axialTilt);
    }
    for (const body of [...system.planets, ...system.moons]) periods.add(rotationPeriod(system, body).toFixed(6));
  }
  assert.ok(periods.size >= 8, '不同天体的自转周期应彼此不同');
});
