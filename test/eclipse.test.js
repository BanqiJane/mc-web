import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGalaxy } from '../js/galaxy.js';
import { angularRadius, discCoverage, eclipseCoverage, eclipseLabel } from '../js/eclipse.js';
import { spacePlanetPosition, spaceSystemPosition, spaceSystemRadius } from '../js/space-navigation.js';
import { spacePlanetRadius } from '../js/planet-frame.js';

test('圆盘遮挡面积覆盖日全食、日环食、日偏食和凌日', () => {
  assert.equal(discCoverage(0, 0.10, 0.11), 1);
  assert.ok(Math.abs(discCoverage(0, 0.10, 0.05) - 0.25) < 1e-12);
  assert.equal(discCoverage(0.45, 0.10, 0.05), 0);
  const partial = discCoverage(0.10, 0.10, 0.10);
  assert.ok(partial > 0 && partial < 1);
  const transit = { coverage: discCoverage(0, 0.01, 0.001), sunAngularRadius: 0.01, dominant: { coverage: 0.01, angularRadius: 0.001 } };
  assert.equal(eclipseLabel(transit), '凌日');
  const annular = { coverage: 1, sunAngularRadius: 0.01, dominant: { coverage: 1, angularRadius: 0.004 } };
  assert.equal(eclipseLabel(annular), '日环食');
  assert.ok(Math.abs(angularRadius(10, 100) - Math.asin(0.1)) < 1e-12);
});

test('真实轨道位置会产生卫星凌日、日食和月食，背向太阳的天体不遮挡', () => {
  const galaxy = createGalaxy(12345);
  const home = galaxy.getSystem('home');
  const host = home.planets[1];
  const moons = home.moons.filter(moon => moon.parentId === host.id);
  assert.ok(moons.length >= 1);
  const starPos = spaceSystemPosition(home);
  const starRadius = spaceSystemRadius(home);

  let bestSolar = 0, bestSolarTime = 0, bestSolarResult = null;
  for (let time = 0; time <= 3600; time += 1) {
    const observer = spacePlanetPosition(home, host, time);
    const occluders = moons.map(moon => ({
      position: spacePlanetPosition(home, moon, time),
      radius: spacePlanetRadius(moon),
      body: moon,
    }));
    const result = eclipseCoverage(observer, starPos, starRadius, occluders);
    if (result.coverage > bestSolar) {
      bestSolar = result.coverage;
      bestSolarTime = time;
      bestSolarResult = result;
    }
  }
  assert.ok(bestSolar > 0.6, `青屿上空应出现明显日食，最高遮挡 ${bestSolar}`);
  assert.ok(['日偏食', '日全食', '日环食'].includes(eclipseLabel(bestSolarResult)));

  // 把观测点移到卫星表面，主星会挡住太阳，形成月全食。
  const moon = moons[0];
  let bestLunar = 0, bestLunarTime = 0, bestLunarResult = null;
  for (let time = 0; time <= 1200; time += 1) {
    const observer = spacePlanetPosition(home, moon, time);
    const occluders = [
      { position: spacePlanetPosition(home, host, time), radius: spacePlanetRadius(host), body: host },
      ...moons.filter(other => other.id !== moon.id).map(other => ({
        position: spacePlanetPosition(home, other, time),
        radius: spacePlanetRadius(other),
        body: other,
      })),
    ];
    const result = eclipseCoverage(observer, starPos, starRadius, occluders);
    if (result.coverage > bestLunar) {
      bestLunar = result.coverage;
      bestLunarTime = time;
      bestLunarResult = result;
    }
  }
  assert.ok(bestLunar > 0.99, `卫星应进入主星本影，最高遮挡 ${bestLunar}`);
  assert.equal(eclipseLabel(bestLunarResult), '日全食');

  // 位于太阳反方向的天体不会出现在视线里，不能算作遮挡。
  const observer = { x: 1000, y: 0, z: 0 };
  const backResult = eclipseCoverage(observer, { x: 0, y: 0, z: 0 }, 10, [{
    position: { x: 2000, y: 0, z: 0 },
    radius: 10,
  }]);
  assert.equal(backResult.coverage, 0);
  assert.ok(bestSolarTime >= 0 && bestLunarTime >= 0);
});
