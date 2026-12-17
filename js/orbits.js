import { hash2 } from './noise.js';

const TAU = 2 * Math.PI;
const REFERENCE_YEAR_SECONDS = 1800;
const MIN_INNER_YEAR_SECONDS = 420;
const INITIAL_SOLAR_TIME = 0.05;

// 轨道面与自转轴参数按恒星系种子确定，运行时不变化，可按天体对象缓存。
const planetBasisCache = new WeakMap();
const moonBasisCache = new WeakMap();

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
function normalize(value) {
  const length = Math.hypot(value.x, value.y, value.z);
  if (length < 1e-12) return { x: 0, y: 1, z: 0 };
  return { x: value.x / length, y: value.y / length, z: value.z / length };
}
/** 罗德里格斯公式：绕单位轴旋转，保持右手坐标系的符号约定。 */
function rotateAround(value, axis, angle) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const along = cross(axis, value);
  const projection = dot(axis, value) * (1 - cosine);
  return {
    x: value.x * cosine + along.x * sine + axis.x * projection,
    y: value.y * cosine + along.y * sine + axis.y * projection,
    z: value.z * cosine + along.z * sine + axis.z * projection,
  };
}
function perpendicular(value, preferred = null) {
  const reference = preferred ?? (Math.abs(value.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 });
  const scale = dot(reference, value);
  return normalize({
    x: reference.x - value.x * scale,
    y: reference.y - value.y * scale,
    z: reference.z - value.z * scale,
  });
}
/** 由三根正交基（局部 X/Y/Z 的世界方向）得到旋转四元数。 */
function quaternionFromBasis(xAxis, yAxis, zAxis) {
  // 与 THREE.Matrix4.makeBasis(xAxis, yAxis, zAxis) 相同的列主序矩阵。
  const m11 = xAxis.x, m12 = yAxis.x, m13 = zAxis.x;
  const m21 = xAxis.y, m22 = yAxis.y, m23 = zAxis.y;
  const m31 = xAxis.z, m32 = yAxis.z, m33 = zAxis.z;
  const trace = m11 + m22 + m33;
  if (trace > 0) {
    const scale = 0.5 / Math.sqrt(trace + 1);
    return {
      x: (m32 - m23) * scale,
      y: (m13 - m31) * scale,
      z: (m21 - m12) * scale,
      w: 0.25 / scale,
    };
  }
  if (m11 > m22 && m11 > m33) {
    const scale = 2 * Math.sqrt(1 + m11 - m22 - m33);
    return {
      x: 0.25 * scale,
      y: (m12 + m21) / scale,
      z: (m13 + m31) / scale,
      w: (m32 - m23) / scale,
    };
  }
  if (m22 > m33) {
    const scale = 2 * Math.sqrt(1 + m22 - m11 - m33);
    return {
      x: (m12 + m21) / scale,
      y: 0.25 * scale,
      z: (m23 + m32) / scale,
      w: (m13 - m31) / scale,
    };
  }
  const scale = 2 * Math.sqrt(1 + m33 - m11 - m22);
  return {
    x: (m13 + m31) / scale,
    y: (m23 + m32) / scale,
    z: 0.25 * scale,
    w: (m21 - m12) / scale,
  };
}

function keplerFactor(system, body) {
  return body.orbitAU * Math.sqrt(body.orbitAU / system.star.mass);
}

function parentPlanet(system, body) {
  return body.isMoon ? system.planets.find((planet) => planet.id === body.parentId) ?? null : null;
}

/** 圆轨道周期，单位为仿真秒。卫星绕主星公转，行星绕恒星公转。 */
export function orbitPeriod(system, body) {
  if (body.isMoon) {
    // 外圈卫星的轨道更长，周期按轨道层级的 1.5 次方增长，速度差更明显。
    const step = 1 + (body.moonIndex ?? 0) * 1.1;
    return (150 + Math.floor(hash2(73, 29, body.seed) * 110)) * step * Math.sqrt(step);
  }
  const firstOrbit = keplerFactor(system, system.planets[0]);
  const scale = Math.max(REFERENCE_YEAR_SECONDS, MIN_INNER_YEAR_SECONDS / firstOrbit);
  return keplerFactor(system, body) * scale;
}

export function orbitAngularSpeed(system, body) {
  return TAU / orbitPeriod(system, body);
}

/** 最内侧卫星被主星潮汐锁定；外圈卫星保留独立自转。 */
export function isTidallyLocked(system, body) {
  if (!system || !body?.isMoon || (body.moonIndex ?? 0) !== 0) return false;
  const parent = parentPlanet(system, body);
  return !!parent && orbitPeriod(system, body) < orbitPeriod(system, parent);
}

export function orbitAngle(system, body, seconds = 0) {
  const period = orbitPeriod(system, body);
  return wrap(body.angle + (seconds % period) / period * TAU, TAU);
}

function wrap(value, period) {
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder;
}

/**
 * 行星轨道平面的正交基。
 * u 为升交点方向（θ=0），v 为轨道内 θ=90° 方向，n 为轨道北极。
 * 家园行星 p2 保持参考平面（倾角 0），其余行星由种子得到小倾角和升交点。
 */
export function planetOrbitBasis(body) {
  const cached = planetBasisCache.get(body);
  if (cached) return cached;
  const inclination = Number.isFinite(body.inclination) ? body.inclination : 0;
  const node = Number.isFinite(body.node) ? body.node : 0;
  const cosI = Math.cos(inclination), sinI = Math.sin(inclination);
  const cosN = Math.cos(node), sinN = Math.sin(node);
  const u = { x: cosN, y: 0, z: -sinN };
  const v = { x: sinN * cosI, y: -sinI, z: cosN * cosI };
  const basis = Object.freeze({ u, v, n: normalize(cross(v, u)) });
  planetBasisCache.set(body, basis);
  return basis;
}

/** 行星自转轴：相对轨道北极倾斜 axialTilt，倾斜方向由轨道升交点固定。 */
export function planetSpinAxis(body) {
  const { n, u } = planetOrbitBasis(body);
  return rotateAround(n, u, Number.isFinite(body.axialTilt) ? body.axialTilt : 0);
}

/**
 * 卫星轨道平面围绕主星赤道展开；inclination 是相对主星赤道的倾角，
 * node 决定卫星在该平面上的升交点。卫星位置与主星自转轴共享季节方向。
 */
export function moonOrbitBasis(system, moon) {
  const cached = moonBasisCache.get(moon);
  if (cached) return cached;
  const host = parentPlanet(system, moon);
  const spinAxis = host ? planetSpinAxis(host) : planetSpinAxis(moon);
  const base = perpendicular(spinAxis);
  const node = Number.isFinite(moon.node) ? moon.node : 0;
  const cosN = Math.cos(node), sinN = Math.sin(node);
  const equatorialSide = cross(spinAxis, base);
  const u = normalize({
    x: base.x * cosN + equatorialSide.x * sinN,
    y: base.y * cosN + equatorialSide.y * sinN,
    z: base.z * cosN + equatorialSide.z * sinN,
  });
  const inclination = Number.isFinite(moon.inclination) ? moon.inclination : 0;
  const side = cross(spinAxis, u);
  const n = normalize({
    x: spinAxis.x * Math.cos(inclination) + side.x * Math.sin(inclination),
    y: spinAxis.y * Math.cos(inclination) + side.y * Math.sin(inclination),
    z: spinAxis.z * Math.cos(inclination) + side.z * Math.sin(inclination),
  });
  const v = normalize(cross(u, n));
  const basis = Object.freeze({ u, v, n });
  moonBasisCache.set(moon, basis);
  return basis;
}

/** 卫星自转轴相对卫星轨道北极的倾角。 */
export function moonSpinAxis(system, moon) {
  const { n, u } = moonOrbitBasis(system, moon);
  return rotateAround(n, u, Number.isFinite(moon.axialTilt) ? moon.axialTilt : 0);
}

/** 天体北极在世界坐标中的方向。 */
export function bodySpinAxis(system, body) {
  return body.isMoon ? moonSpinAxis(system, body) : planetSpinAxis(body);
}

/**
 * 天体中心指向恒星的单位方向。
 * 若提供 positions（视觉空间中的天体/恒星位置），卫星的近主星视差也会计入，
 * 这样地表阳光和轨道视图里被照亮的半球完全一致。
 */
export function starDirection(system, body, seconds = 0, positions = null) {
  if (positions?.body && positions?.star) {
    return normalize({
      x: positions.star.x - positions.body.x,
      y: positions.star.y - positions.body.y,
      z: positions.star.z - positions.body.z,
    });
  }
  const host = parentPlanet(system, body) ?? body;
  const { u, v } = planetOrbitBasis(host);
  const angle = orbitAngle(system, host, seconds);
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  return normalize({
    x: -(u.x * cosine + v.x * sine),
    y: -(u.y * cosine + v.y * sine),
    z: -(u.z * cosine + v.z * sine),
  });
}

/** 太阳日是同一经线上两次正午之间的时间。 */
export function solarDayPeriod(system, body) {
  if (isTidallyLocked(system, body)) {
    // 潮汐锁定后，太阳日由卫星公转与主星公转的角速度差决定。
    const parent = parentPlanet(system, body);
    return TAU / Math.abs(orbitAngularSpeed(system, body) - orbitAngularSpeed(system, parent));
  }
  if (system.id === 'home' && body.id === 'p2') return 300;
  return 220 + Math.floor(hash2(87, 19, body.seed) * 301);
}

export function rotationAngularSpeed(system, body) {
  if (isTidallyLocked(system, body)) return orbitAngularSpeed(system, body);
  const solarHost = parentPlanet(system, body) ?? body;
  return orbitAngularSpeed(system, solarHost) + TAU / solarDayPeriod(system, body);
}

/** 相对于恒星背景的恒星日，比太阳日略短。 */
export function rotationPeriod(system, body) {
  return TAU / rotationAngularSpeed(system, body);
}

/** 经度采用规范地表 x；0、0.25、0.5、0.75 分别对应昼夜的四个阶段。 */
export function solarTimeOfDay(system, body, seconds = 0, longitudeX = 0) {
  const longitude = (longitudeX % body.sizeBlocks) / body.sizeBlocks;
  if (isTidallyLocked(system, body)) {
    const host = parentPlanet(system, body);
    const phase = (orbitAngle(system, body, seconds) - orbitAngle(system, host, seconds)) / TAU;
    return wrap(INITIAL_SOLAR_TIME + phase + longitude, 1);
  }
  const period = solarDayPeriod(system, body);
  return wrap(INITIAL_SOLAR_TIME + (seconds % period) / period + longitude, 1);
}

/** 向前推进到目标地方时，用于昼夜快捷键。 */
export function secondsForSolarTime(system, body, seconds, longitudeX, timeOfDay) {
  const remaining = wrap(timeOfDay - solarTimeOfDay(system, body, seconds, longitudeX), 1);
  if (remaining > 1 - 1e-12) return seconds;
  return seconds + remaining * solarDayPeriod(system, body);
}

/**
 * 地表展开图的局部东、上、南坐标中的太阳单位方向。
 * 先由真实自转姿态把恒星方向转到天体坐标，再投到当前经纬度的地平坐标系。
 */
export function surfaceSunDirection(system, body, seconds, x, z, positions = null) {
  const orientation = bodyOrientation(system, body, seconds);
  const direction = unrotateBodyVector(orientation, starDirection(system, body, seconds, positions));
  const longitude = x / body.sizeBlocks * TAU;
  const latitude = z / body.sizeBlocks * Math.PI;
  const sinLon = Math.sin(longitude), cosLon = Math.cos(longitude);
  const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude);
  const normal = { x: sinLon * cosLat, y: cosLon * cosLat, z: sinLat };
  const east = { x: cosLon, y: -sinLon, z: 0 };
  const south = { x: -sinLon * sinLat, y: -cosLon * sinLat, z: cosLat };
  return {
    x: dot(east, direction),
    y: dot(normal, direction),
    z: dot(south, direction),
  };
}

export function rotationAngle(system, body, seconds = 0) {
  // 顺行自转必须同时补偿这一段公转，才会经历完整的太阳日。
  const solarHost = parentPlanet(system, body) ?? body;
  const phase = orbitAngle(system, solarHost, seconds) + TAU * solarTimeOfDay(system, body, seconds) - Math.PI;
  return wrap(phase, TAU);
}

/** 从行星本体到轨道空间。地表的 Z 极轴正向映到倾斜后的自转轴。 */
export function bodyOrientation(system, body, seconds = 0) {
  const spinAxis = bodySpinAxis(system, body);
  const reference = body.isMoon ? moonOrbitBasis(system, body).u : planetOrbitBasis(body).u;
  const axisProjection = dot(reference, spinAxis);
  const xAxis0 = normalize({
    x: reference.x - spinAxis.x * axisProjection,
    y: reference.y - spinAxis.y * axisProjection,
    z: reference.z - spinAxis.z * axisProjection,
  });
  const yAxis0 = cross(spinAxis, xAxis0);
  const phase = rotationAngle(system, body, seconds);
  const cosine = Math.cos(phase), sine = Math.sin(phase);
  const xAxis = {
    x: xAxis0.x * cosine - yAxis0.x * sine,
    y: xAxis0.y * cosine - yAxis0.y * sine,
    z: xAxis0.z * cosine - yAxis0.z * sine,
  };
  const yAxis = {
    x: xAxis0.x * sine + yAxis0.x * cosine,
    y: xAxis0.y * sine + yAxis0.y * cosine,
    z: xAxis0.z * sine + yAxis0.z * cosine,
  };
  return quaternionFromBasis(xAxis, yAxis, spinAxis);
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
