// ============================================================
// perspective.js — 第一/第三人称视角状态、相机姿态与遮挡测距
// ============================================================

export const PERSPECTIVES = ['first', 'thirdBack', 'thirdFront'];
export const PERSPECTIVE_NAMES = {
  first: '第一人称',
  thirdBack: '第三人称（背后）',
  thirdFront: '第三人称（正面）',
};
export const THIRD_PERSON_DISTANCE = 4;

/** 原版 F5 顺序：第一人称 → 第三人称背后 → 第三人称正面 → 第一人称 */
export function nextPerspective(perspective) {
  const index = PERSPECTIVES.indexOf(perspective);
  return PERSPECTIVES[(index + 1) % PERSPECTIVES.length];
}

/** 玩家视线单位向量（与相机默认朝向一致，roll 不改变视线方向）。 */
export function lookVector(yaw, pitch, out = {}) {
  const horizontal = Math.cos(pitch);
  out.x = -Math.sin(yaw) * horizontal;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * horizontal;
  return out;
}

/** 相机相对玩家眼位的偏移（第一人称为零）。 */
export function perspectiveOffset(yaw, pitch, perspective, distance, out = {}) {
  if (perspective === 'first') {
    out.x = out.y = out.z = 0;
    return out;
  }
  lookVector(yaw, pitch, out);
  // 背后视角沿视线向后；正面视角在视线前方并回望玩家。
  const sign = perspective === 'thirdFront' ? 1 : -1;
  out.x *= sign * distance;
  out.y *= sign * distance;
  out.z *= sign * distance;
  return out;
}

/**
 * 相机欧拉角（YXZ 顺序）。正面视角朝向来路，俯仰和横滚同时取反，
 * 使镜头的「上方」始终与玩家视角的上方一致，不会上下颠倒。
 */
export function perspectiveRotation(yaw, pitch, roll, perspective) {
  if (perspective === 'thirdFront') {
    return { pitch: -pitch, yaw: yaw + Math.PI, roll: -roll };
  }
  return { pitch, yaw, roll };
}

/**
 * 沿相机偏移方向寻找最远的无遮挡距离。
 * blocked(t) 表示距离眼位 t 处的相机包围盒是否碰到实体方块。
 * 先等步长推进，再在首个受阻区间内二分收敛，避免相机穿墙。
 */
export function unobstructedDistance(maxDistance, blocked, step = 0.1) {
  if (!(maxDistance > 0) || blocked(0)) return 0;
  let free = 0;
  const steps = Math.max(1, Math.ceil(maxDistance / step));
  for (let i = 1; i <= steps; i++) {
    const t = i === steps ? maxDistance : maxDistance * i / steps;
    if (blocked(t)) {
      let lo = free, hi = t;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + hi) / 2;
        if (blocked(mid)) hi = mid;
        else lo = mid;
      }
      return lo;
    }
    free = t;
  }
  return maxDistance;
}
