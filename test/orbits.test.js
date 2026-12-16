import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGalaxy, planetMoons } from '../js/galaxy.js';
import {
  bodyOrientation, isTidallyLocked, orbitAngle, orbitAngularSpeed, orbitPeriod, rotateBodyVector,
  rotationAngle, rotationAngularSpeed, rotationPeriod, secondsForSolarTime, solarDayPeriod,
  solarTimeOfDay, surfaceSunDirection, unrotateBodyVector,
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
  equalVector(rotateBodyVector(orientation, { x: 0, y: 0, z: 1 }), { x: 0, y: 1, z: 0 });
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
      const orbit = orbitAngle(system, body, time);
      const orientation = bodyOrientation(system, body, time);
      const source = unrotateBodyVector(orientation, { x: -Math.cos(orbit), y: 0, z: -Math.sin(orbit) });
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
  equalVector(surfaceSunDirection(home, aoshima, noon, longitude, 0), { x: 0, y: 1, z: 0 });
  equalWithin(secondsForSolarTime(home, aoshima, noon, longitude, 0.25), noon);
});
