// ============================================================
// eclipse.js — 天体遮挡的纯几何计算（日食、凌日与卫星影锥）
// ============================================================
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** 以观测者到圆盘的距离计算视半径（弧度）。 */
export function angularRadius(radius, distance) {
  if (!(distance > 1e-9) || !(radius > 0)) return 0;
  return Math.asin(clamp(radius / distance, 0, 1));
}

/**
 * 太阳圆盘被遮挡的面积比例。
 * 所有参数均为弧度：separation 为两天体中心视角距，sunRadius 为太阳视半径，
 * occluderRadius 为遮挡天体视半径。
 */
export function discCoverage(separation, sunRadius, occluderRadius) {
  if (!(sunRadius > 0) || !(occluderRadius > 0)) return 0;
  if (separation >= sunRadius + occluderRadius) return 0;
  if (occluderRadius >= sunRadius && separation <= occluderRadius - sunRadius) return 1;
  if (sunRadius > occluderRadius && separation <= sunRadius - occluderRadius) {
    return (occluderRadius * occluderRadius) / (sunRadius * sunRadius);
  }
  if (separation <= 1e-9) return Math.min(1, (occluderRadius * occluderRadius) / (sunRadius * sunRadius));
  const d = separation;
  const r1 = sunRadius, r2 = occluderRadius;
  const cosine1 = clamp((d * d + r1 * r1 - r2 * r2) / (2 * d * r1), -1, 1);
  const cosine2 = clamp((d * d + r2 * r2 - r1 * r1) / (2 * d * r2), -1, 1);
  const angle1 = Math.acos(cosine1);
  const angle2 = Math.acos(cosine2);
  const overlap = r1 * r1 * (angle1 - Math.sin(angle1) * Math.cos(angle1))
    + r2 * r2 * (angle2 - Math.sin(angle2) * Math.cos(angle2));
  return clamp(overlap / (Math.PI * r1 * r1), 0, 1);
}

function normalize(value) {
  const length = Math.hypot(value.x, value.y, value.z);
  if (length < 1e-12) return { x: 0, y: 0, z: 0 };
  return { x: value.x / length, y: value.y / length, z: value.z / length };
}

/**
 * 从观测点看到的太阳遮挡比例。
 * occluders 为 [{ position, radius, body? }]，position/radius 使用视觉空间单位。
 * 返回合并遮挡率（多个天体按独立圆盘近似叠乘）和遮挡最强的天体。
 */
export function eclipseCoverage(observer, sunPosition, sunRadius, occluders = []) {
  const toSun = {
    x: sunPosition.x - observer.x,
    y: sunPosition.y - observer.y,
    z: sunPosition.z - observer.z,
  };
  const sunDistance = Math.hypot(toSun.x, toSun.y, toSun.z);
  const sunAngularRadius = angularRadius(sunRadius, sunDistance);
  const sunDirection = normalize(toSun);
  let remaining = 1;
  let dominant = null;
  for (const occluder of occluders) {
    const relative = {
      x: occluder.position.x - observer.x,
      y: occluder.position.y - observer.y,
      z: occluder.position.z - observer.z,
    };
    const distance = Math.hypot(relative.x, relative.y, relative.z);
    if (!(distance > 1e-9)) continue;
    const direction = { x: relative.x / distance, y: relative.y / distance, z: relative.z / distance };
    const facing = direction.x * sunDirection.x + direction.y * sunDirection.y + direction.z * sunDirection.z;
    // 位于太阳反方向的天体不可能遮住太阳。
    if (facing <= 0) continue;
    const occluderAngularRadius = angularRadius(occluder.radius, distance);
    const separation = Math.acos(clamp(facing, -1, 1));
    const coverage = discCoverage(separation, sunAngularRadius, occluderAngularRadius);
    if (coverage <= 0) continue;
    remaining *= 1 - coverage;
    if (!dominant || coverage > dominant.coverage) {
      dominant = {
        body: occluder.body ?? null,
        coverage,
        angularRadius: occluderAngularRadius,
        separation,
        distance,
      };
    }
  }
  return {
    coverage: clamp(1 - remaining, 0, 1),
    sunAngularRadius,
    sunDistance,
    dominant,
  };
}

/** 给遮挡事件一个便于 HUD 显示的名称。 */
export function eclipseLabel(result) {
  if (!result || result.coverage < 0.002) return null;
  const dominant = result.dominant;
  if (!dominant) return null;
  if (dominant.coverage < 0.08 && dominant.angularRadius < result.sunAngularRadius * 0.35) return '凌日';
  if (result.coverage >= 0.995) {
    return dominant.angularRadius >= result.sunAngularRadius ? '日全食' : '日环食';
  }
  return '日偏食';
}
