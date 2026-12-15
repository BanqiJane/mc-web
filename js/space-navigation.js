import { findBody, planetMoons, systemElevationLy } from './galaxy.js';
import { bodyOrientation, orbitAngle, orbitAngularSpeed } from './orbits.js';
import {
  APPROACH_ALTITUDE, FLIGHT_PITCH_LIMIT, HANDOFF_ALTITUDE, SURFACE_EYE, orbitRadiusAtHeight,
  orbitVectorToSurface, spaceToSurface, surfaceCoordinates, surfaceFrame, surfaceToSpace, vectorHeading,
} from './planet-frame.js';

export { flightForward, spacePlanetRadius, surfaceFrame, vectorHeading } from './planet-frame.js';

export const SPACE_UNITS_PER_LY = 5000;

const TAU = 2 * Math.PI;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export function spaceSystemPosition(system) {
  return { x: system.x * SPACE_UNITS_PER_LY, y: systemElevationLy(system) * SPACE_UNITS_PER_LY, z: system.y * SPACE_UNITS_PER_LY };
}

export function spaceSystemRadius(system) {
  const { luminosity, temperature } = system.star;
  // 恒星要明显大于行星，同时给内圈行星留出可飞行的日冕空间。
  return 24 + 30 * Math.sqrt(luminosity) * (5772 / temperature) ** 2;
}

export function spaceMoonOrbit(system, moon) {
  const parent = system.planets.find(planet => planet.id === moon.parentId);
  if (!parent) return 0;
  const siblings = planetMoons(system, parent.id);
  // 以主星大气入口为基准，让卫星轨道离开行星表面，并逐层拉开兄弟卫星。
  let outer = spacePlanetEntryRadius(parent) * 1.9;
  for (const sibling of siblings) {
    const r = spacePlanetEntryRadius(sibling);
    const orbit = outer + r + 22;
    if (sibling.id === moon.id) return orbit;
    outer = orbit + r + 12;
  }
  return outer + spacePlanetEntryRadius(moon) + 22;
}

function planetSystemOuterRadius(system, planet) {
  const moons = planetMoons(system, planet.id);
  if (!moons.length) return spacePlanetEntryRadius(planet);
  const last = moons.at(-1);
  return spaceMoonOrbit(system, last) + spacePlanetEntryRadius(last);
}

export function spacePlanetOrbit(system, body) {
  if (body.isMoon) return spaceMoonOrbit(system, body);
  const index = system.planets.findIndex(planet => planet.id === body.id);
  const lumSqrt = Math.sqrt(system.star.luminosity);
  let orbit = 0;
  let prevOuter = spaceSystemRadius(system);
  for (let i = 0; i <= Math.max(0, index); i++) {
    const planet = system.planets[i];
    const outer = planetSystemOuterRadius(system, planet);
    // 宜居带随光度改变。将同样受光的轨道放在相近可飞距离，并为卫星系统留出安全间隔。
    const base = 150 + 260 * planet.orbitAU / lumSqrt + 110 * i;
    orbit = Math.max(base, prevOuter + outer + 26);
    prevOuter = orbit + outer;
  }
  return orbit;
}

export function spacePlanetPosition(system, body, time = 0) {
  if (body.isMoon) {
    const parent = system.planets.find(planet => planet.id === body.parentId);
    const hostPos = spacePlanetPosition(system, parent, time);
    const orbit = spaceMoonOrbit(system, body);
    const angle = orbitAngle(system, body, time);
    const inc = body.inclination ?? 0;
    return {
      x: hostPos.x + orbit * Math.cos(angle),
      y: hostPos.y + orbit * Math.sin(angle) * Math.sin(inc),
      z: hostPos.z + orbit * Math.sin(angle) * Math.cos(inc),
    };
  }
  const center = spaceSystemPosition(system);
  const orbit = spacePlanetOrbit(system, body);
  const angle = orbitAngle(system, body, time);
  return { x: center.x + orbit * Math.cos(angle), y: center.y, z: center.z + orbit * Math.sin(angle) };
}

export function spacePlanetVelocity(system, body, time = 0) {
  if (body.isMoon) {
    const parent = system.planets.find(planet => planet.id === body.parentId);
    const hostVel = spacePlanetVelocity(system, parent, time);
    const orbit = spaceMoonOrbit(system, body);
    const angle = orbitAngle(system, body, time);
    const speed = orbit * orbitAngularSpeed(system, body);
    const inc = body.inclination ?? 0;
    return {
      x: hostVel.x - speed * Math.sin(angle),
      y: hostVel.y + speed * Math.cos(angle) * Math.sin(inc),
      z: hostVel.z + speed * Math.cos(angle) * Math.cos(inc),
    };
  }
  const angle = orbitAngle(system, body, time);
  const speed = spacePlanetOrbit(system, body) * orbitAngularSpeed(system, body);
  return { x: -speed * Math.sin(angle), y: 0, z: speed * Math.cos(angle) };
}

export function spacePlanetEntryRadius(body) {
  return orbitRadiusAtHeight(body, HANDOFF_ALTITUDE + SURFACE_EYE);
}

export function surfaceEntry(direction, size, forward, reference = null) {
  const { x, z } = surfaceCoordinates(direction, size, reference);
  const heading = vectorHeading(orbitVectorToSurface(surfaceFrame(x, z, size), forward));
  return { x, z, yaw: heading.yaw, pitch: clamp(heading.pitch, -1.05, 1.05) };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

// 两帧之间对路径做扫掠。即使高速单帧跨过整个行星，也能得到第一处大气入口。
export function sphereEntryFraction(start, delta, center, radius) {
  const a = dot(delta, delta);
  if (a <= 1e-18) return null;
  const fromCenter = { x: start.x - center.x, y: start.y - center.y, z: start.z - center.z };
  const b = dot(fromCenter, delta);
  // 允许已接触边缘的飞行者退出，防止贴边后双向锁死。
  if (b >= 0) return null;
  const c = dot(fromCenter, fromCenter) - radius * radius;
  if (c <= 0) return 0;
  const discriminant = b * b - a * c;
  if (discriminant < 0) return null;
  const fraction = c / (-b + Math.sqrt(discriminant));
  return fraction <= 1 ? fraction : null;
}

/** 飞行者与行星都可移动，扫掠应按两者的相对位移进行。 */
export function movingSphereEntryFraction(start, delta, center, nextCenter, radius) {
  return sphereEntryFraction(start, {
    x: delta.x - (nextCenter.x - center.x),
    y: delta.y - (nextCenter.y - center.y),
    z: delta.z - (nextCenter.z - center.z),
  }, center, radius);
}

/** 旧版近地飞行以原地表经纬和镜头为准，远处飞行以惯性坐标为准。 */
export function migrateStaticFlight(galaxy, flightState, sourceSystem, sourceBody) {
  if (!flightState) return flightState;
  const chart = flightState.surfaceChart;
  const chartSystem = chart && galaxy.getSystem(chart.systemId);
  const chartBody = findBody(chartSystem, chart?.bodyId);
  const system = chartBody ? chartSystem : sourceSystem;
  const body = chartBody ?? sourceBody;
  if (!system || !body) return flightState;
  const center = spacePlanetPosition(system, body);
  const distance = Math.hypot(flightState.x - center.x, flightState.y - center.y, flightState.z - center.z);
  if (distance > orbitRadiusAtHeight(body, APPROACH_ALTITUDE + SURFACE_EYE)) return flightState;
  const surface = spaceToSurface(body, center, flightState, chartBody ? chart : null);
  const pose = surfaceToSpace(body, center, surface, bodyOrientation(system, body));
  return {
    ...flightState, ...pose,
    surfaceChart: { systemId: system.id, bodyId: body.id, x: surface.x, z: surface.z },
  };
}

export function readFlightCheckpoint(galaxy, data) {
  if (!data || ![data.x, data.y, data.z, data.yaw, data.pitch].every(Number.isFinite)
    || ![data.x, data.y, data.z].every(value => Math.abs(value) < Number.MAX_SAFE_INTEGER)) return null;
  const system = typeof data.targetSystemId === 'string' ? galaxy.getSystem(data.targetSystemId) : null;
  const body = findBody(system, data.targetBodyId);
  const chart = data.surfaceChart;
  const chartSystem = typeof chart?.systemId === 'string' ? galaxy.getSystem(chart.systemId) : null;
  const chartBody = findBody(chartSystem, chart?.bodyId);
  const chartValid = chartBody && [chart.x, chart.z].every(value =>
    Number.isFinite(value) && Math.abs(value) < Number.MAX_SAFE_INTEGER);
  return {
    x: data.x, y: data.y, z: data.z,
    yaw: data.yaw % TAU,
    pitch: clamp(data.pitch, -FLIGHT_PITCH_LIMIT, FLIGHT_PITCH_LIMIT),
    ...(Number.isFinite(data.roll) ? { roll: data.roll % TAU } : {}),
    ...(chartValid ? { surfaceChart: { systemId: chartSystem.id, bodyId: chartBody.id, x: chart.x, z: chart.z } } : {}),
    targetSystemId: system?.id ?? null,
    targetBodyId: body?.id ?? null,
  };
}
