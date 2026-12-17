import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGalaxy } from '../js/galaxy.js';
import { bodyOrientation } from '../js/orbits.js';
import {
  APPROACH_ALTITUDE, HANDOFF_ALTITUDE, SURFACE_DATUM, SURFACE_EYE, cameraRight, flightForward,
  orbitRadiusAtHeight, spacePlanetRadius, spaceToSurface, surfaceCoordinates, surfaceFlightSpeedFactor, surfaceFrame,
  surfaceHeightAtRadius, surfaceScale, surfaceToSpace, surfaceVectorToOrbit, surfaceVelocityToOrbit,
} from '../js/planet-frame.js';
import { spacePlanetEntryRadius, spacePlanetPosition, sphereEntryFraction } from '../js/space-navigation.js';
import { surfacePoint } from '../js/surface-topology.js';

const galaxy = createGalaxy(12345);
const home = galaxy.getSystem(galaxy.homeSystemId);

function equalWithin(a, b, tolerance = 1e-10) {
  assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
}

function equalVector(a, b) {
  for (const axis of ['x', 'y', 'z']) equalWithin(a[axis], b[axis]);
}

test('地表和轨道的相机共享位置、视线和滚转，覆盖背面和近极区', () => {
  for (const body of [home.planets[0], home.planets[1], home.planets[2]]) {
    const center = spacePlanetPosition(home, body);
    const edge = body.sizeBlocks / 2 - 0.5;
    for (const position of [
      { x: 9, y: 62, z: 12, yaw: 2.3, pitch: -1.2, roll: 0 },
      { x: -edge, y: HANDOFF_ALTITUDE + SURFACE_EYE, z: -88, yaw: -0.6, pitch: 1.2, roll: 0.72 },
      { x: 0.52 * edge, y: 582, z: edge, yaw: -2.1, pitch: 0.95, roll: -0.41 },
      { x: -0.2 * edge, y: 340, z: -edge, yaw: 0.4, pitch: -1.37, roll: 2.68 },
      { x: 0, y: 230, z: 0, yaw: 2.2, pitch: Math.PI / 2, roll: -0.2 },
    ]) {
      const orbit = surfaceToSpace(body, center, position);
      const surface = spaceToSurface(body, center, orbit);
      const frame = surfaceFrame(position.x, position.z, body.sizeBlocks);
      // 在极圈 0.5 格处 (cosLat ~ 1e-5)，轨道位置与中心相减的 IEEE-754 浮点舍入会被极小纬圈半径放大，容差随地表周长线性放缩。
      const xTolerance = Math.max(1e-7, body.sizeBlocks * 1e-11);
      equalWithin(surface.x, position.x, xTolerance);
      equalWithin(surface.y, position.y, 1e-6);
      equalWithin(surface.z, position.z, 1e-7);
      equalVector(flightForward(orbit.yaw, orbit.pitch), surfaceVectorToOrbit(frame, flightForward(position.yaw, position.pitch)));
      equalVector(cameraRight(orbit.yaw, orbit.pitch, orbit.roll), surfaceVectorToOrbit(frame, cameraRight(position.yaw, position.pitch, position.roll)));
      equalVector(cameraRight(surface.yaw, surface.pitch, surface.roll), cameraRight(position.yaw, position.pitch, position.roll));
    }
  }
});

test('双向交接使用相同的眼高半径，原地悬停与调头仍可通过扫掠', () => {
  const body = home.planets[1];
  const radius = spacePlanetEntryRadius(body);
  equalWithin(surfaceHeightAtRadius(body, radius) - SURFACE_EYE, HANDOFF_ALTITUDE);
  equalWithin(orbitRadiusAtHeight(body, SURFACE_DATUM), spacePlanetRadius(body));
  equalWithin(orbitRadiusAtHeight(body, 300) - orbitRadiusAtHeight(body, 299), surfaceScale(body));
  assert.ok(orbitRadiusAtHeight(body, APPROACH_ALTITUDE) > radius);

  const center = spacePlanetPosition(home, body);
  const launch = surfaceToSpace(body, center, { x: 800, y: HANDOFF_ALTITUDE + SURFACE_EYE, z: -800, yaw: 0, pitch: 0 });
  const radial = surfaceFrame(800, -800, body.sizeBlocks).normal;
  assert.equal(sphereEntryFraction(launch, radial, center, radius), null);
  assert.equal(sphereEntryFraction(launch, { x: 0, y: 0, z: 0 }, center, radius), null);
  const hit = sphereEntryFraction(launch, { x: -radial.x, y: -radial.y, z: -radial.z }, center, radius);
  assert.ok(hit !== null && hit < 1e-9);
  for (const boost of [false, true]) {
    equalWithin(surfaceFlightSpeedFactor(40, boost), 1);
    equalWithin(surfaceFlightSpeedFactor(HANDOFF_ALTITUDE - 0.001, boost), surfaceFlightSpeedFactor(HANDOFF_ALTITUDE, boost), 1e-8);
  }
});

test('侧飞或上升的速度在换坐标时使用曲面投影的切线', () => {
  const body = home.planets[1];
  const center = spacePlanetPosition(home, body);
  const half = body.sizeBlocks / 2;
  for (const [x, z] of [[60, 150], [-1020, -850], [80, half - 0.6], [80, half + 24], [910, -half - 180], [80, half]]) {
    const pose = { x, y: HANDOFF_ALTITUDE + SURFACE_EYE, z, yaw: 1, pitch: 0.8 };
    const delta = { x: 22, y: 31, z: -18 };
    const velocity = surfaceVelocityToOrbit(body, pose, delta);
    const dt = 0.000001;
    const a = surfaceToSpace(body, center, pose);
    const b = surfaceToSpace(body, center, { ...pose, x: x + delta.x * dt, y: pose.y + delta.y * dt, z: z + delta.z * dt });
    for (const axis of ['x', 'y', 'z']) equalWithin((b[axis] - a[axis]) / dt, velocity[axis], 1e-6);
  }
});

test('旧航线绕圈、过极后，原展开图幅和规范图幅对应同一轨道位置与相机', () => {
  const body = home.planets[1];
  const center = spacePlanetPosition(home, body);
  const size = body.sizeBlocks, half = size / 2;
  for (const [x, z] of [[half, 43], [43 + 3 * size, 11], [84, half + 53], [96, -half - 900], [half + 17, half + 2 * size]]) {
    const local = { x, z, y: HANDOFF_ALTITUDE + SURFACE_EYE, yaw: 0.86, pitch: 0.64, roll: -0.81 };
    const canonical = surfacePoint(local.x, local.z, size);
    const saved = { ...local, x: canonical.x, z: canonical.z, yaw: local.yaw + (canonical.flipZ ? Math.PI : 0) };
    const raw = surfaceToSpace(body, center, local);
    const fromSave = surfaceToSpace(body, center, saved);
    equalVector(raw, fromSave);
    equalVector(flightForward(raw.yaw, raw.pitch), flightForward(fromSave.yaw, fromSave.pitch));
    equalVector(cameraRight(raw.yaw, raw.pitch, raw.roll), cameraRight(fromSave.yaw, fromSave.pitch, fromSave.roll));

    const returned = spaceToSurface(body, center, raw, local);
    for (const axis of ['x', 'y', 'z']) equalWithin(returned[axis], local[axis], 1e-7);
    equalVector(flightForward(returned.yaw, returned.pitch), flightForward(local.yaw, local.pitch));
    equalVector(cameraRight(returned.yaw, returned.pitch, returned.roll), cameraRight(local.yaw, local.pitch, local.roll));
  }
});

test('反经线取规范经度，飞到真实极点时仍能使用邻近图幅', () => {
  const body = home.planets[1];
  const size = body.sizeBlocks, half = size / 2;
  assert.deepEqual(surfaceCoordinates({ x: 0, y: -1, z: 0 }, size), { x: -half, z: 0 });
  for (const pole of [-1, 1]) {
    const direction = { x: 0, y: 0, z: pole };
    assert.equal(surfaceCoordinates(direction, size).z, pole * half);
    assert.deepEqual(surfaceCoordinates(direction, size, { x: 119, z: pole * (half + 0.75) }),
      { x: 119, z: pole * half });
  }
});

test('公转和自转后，近极地表起降仍保留位置和镜头', () => {
  const body = home.planets[1];
  const time = 217.5;
  const center = spacePlanetPosition(home, body, time);
  const orientation = bodyOrientation(home, body, time);
  const local = { x: 80, y: HANDOFF_ALTITUDE + SURFACE_EYE, z: body.sizeBlocks * 0.52, yaw: 0.86, pitch: 0.64, roll: -0.81 };
  const orbit = surfaceToSpace(body, center, local, orientation);
  const surface = spaceToSurface(body, center, orbit, local, orientation);
  for (const axis of ['x', 'y', 'z']) equalWithin(surface[axis], local[axis], 1e-8);
  equalVector(flightForward(surface.yaw, surface.pitch), flightForward(local.yaw, local.pitch));
  equalVector(cameraRight(surface.yaw, surface.pitch, surface.roll), cameraRight(local.yaw, local.pitch, local.roll));

  const velocity = { x: 22, y: 31, z: -18 };
  const derivative = surfaceVelocityToOrbit(body, local, velocity, orientation);
  const dt = 1e-6;
  const next = surfaceToSpace(body, center, {
    ...local, x: local.x + velocity.x * dt, y: local.y + velocity.y * dt, z: local.z + velocity.z * dt,
  }, orientation);
  for (const axis of ['x', 'y', 'z']) {
    equalWithin((next[axis] - orbit[axis]) / dt, derivative[axis], 1e-6);
  }
});
