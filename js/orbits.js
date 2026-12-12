import { hash2 } from './noise.js';

const TAU = 2 * Math.PI;
const REFERENCE_YEAR_SECONDS = 1800;
const MIN_INNER_YEAR_SECONDS = 420;
const INITIAL_SOLAR_TIME = 0.05;

function keplerFactor(system, body) {
  return body.orbitAU * Math.sqrt(body.orbitAU / system.star.mass);
}

function parentPlanet(system, body) {
  return body.isMoon ? system.planets.find((planet) => planet.id === body.parentId) ?? null : null;
}

/** 圆轨道周期，单位为仿真秒。卫星绕主星公转，行星绕恒星公转。 */
export function orbitPeriod(system, body) {
  if (body.isMoon) {
    const step = 1 + (body.moonIndex ?? 0) * 0.65;
    return (160 + Math.floor(hash2(73, 29, body.seed) * 90)) * step * Math.sqrt(step);
  }
  const firstOrbit = keplerFactor(system, system.planets[0]);
  const scale = Math.max(REFERENCE_YEAR_SECONDS, MIN_INNER_YEAR_SECONDS / firstOrbit);
  return keplerFactor(system, body) * scale;
}

export function orbitAngularSpeed(system, body) {
  return TAU / orbitPeriod(system, body);
}

export function orbitAngle(system, body, seconds = 0) {
  const period = orbitPeriod(system, body);
  return wrap(body.angle + (seconds % period) / period * TAU, TAU);
}

function wrap(value, period) {
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder;
}

/** 太阳日是同一经线上两次正午之间的时间。 */
export function solarDayPeriod(system, body) {
  if (system.id === 'home' && body.id === 'p2') return 300;
  return 220 + Math.floor(hash2(87, 19, body.seed) * 301);
}

export function rotationAngularSpeed(system, body) {
  const solarHost = parentPlanet(system, body) ?? body;
  return orbitAngularSpeed(system, solarHost) + TAU / solarDayPeriod(system, body);
}

/** 相对于恒星背景的恒星日，比太阳日略短。 */
export function rotationPeriod(system, body) {
  return TAU / rotationAngularSpeed(system, body);
}

/** 经度采用规范地表 x；0、0.25、0.5、0.75 分别对应昼夜的四个阶段。 */
export function solarTimeOfDay(system, body, seconds = 0, longitudeX = 0) {
  const period = solarDayPeriod(system, body);
  return wrap(INITIAL_SOLAR_TIME + (seconds % period) / period + (longitudeX % body.sizeBlocks) / body.sizeBlocks, 1);
}

/** 向前推进到目标地方时，用于昼夜快捷键。 */
export function secondsForSolarTime(system, body, seconds, longitudeX, timeOfDay) {
  const remaining = wrap(timeOfDay - solarTimeOfDay(system, body, seconds, longitudeX), 1);
  if (remaining > 1 - 1e-12) return seconds;
  return seconds + remaining * solarDayPeriod(system, body);
}

/** 地表展开图的局部东、上、南坐标中的太阳单位方向，跨缝时可传原图幅。 */
export function surfaceSunDirection(system, body, seconds, x, z) {
  const phase = TAU * solarTimeOfDay(system, body, seconds, x);
  const latitude = Math.PI * (z % (2 * body.sizeBlocks)) / body.sizeBlocks;
  const meridian = Math.sin(phase);
  return {
    x: Math.cos(phase),
    y: meridian * Math.cos(latitude),
    z: -meridian * Math.sin(latitude),
  };
}

export function rotationAngle(system, body, seconds = 0) {
  // 顺行自转必须同时补偿这一段公转，才会经历完整的太阳日。
  const solarHost = parentPlanet(system, body) ?? body;
  const phase = orbitAngle(system, solarHost, seconds) + TAU * solarTimeOfDay(system, body, seconds) - Math.PI;
  return wrap(phase, TAU);
}

/** 从行星本体到轨道空间。地表的 Z 极轴正向映到轨道面的法向 +Y。 */
export function bodyOrientation(system, body, seconds = 0) {
  const halfAngle = rotationAngle(system, body, seconds) / 2;
  const w = Math.SQRT1_2 * Math.cos(halfAngle);
  const sine = Math.SQRT1_2 * Math.sin(halfAngle);
  // 绕轨道 −Y 轴旋转，自转方向与 XZ 圆轨道的公转方向一致。
  return { x: -w, y: -sine, z: -sine, w };
}

function rotate(x, y, z, w, vector) {
  const tx = 2 * (y * vector.z - z * vector.y);
  const ty = 2 * (z * vector.x - x * vector.z);
  const tz = 2 * (x * vector.y - y * vector.x);
  return {
    x: vector.x + w * tx + y * tz - z * ty,
    y: vector.y + w * ty + z * tx - x * tz,
    z: vector.z + w * tz + x * ty - y * tx,
  };
}

export function rotateBodyVector({ x, y, z, w }, vector) {
  return rotate(x, y, z, w, vector);
}

export function unrotateBodyVector({ x, y, z, w }, vector) {
  return rotate(-x, -y, -z, w, vector);
}
