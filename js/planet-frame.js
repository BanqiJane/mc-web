import { nearestSurfacePoint, surfacePoint, wrapSurfaceX } from './surface-topology.js';
import { rotateBodyVector, unrotateBodyVector } from './orbits.js';
import { HEIGHT, DEPTH } from './terrain-common.js';

export const SURFACE_DATUM = 44 + DEPTH;
export const SURFACE_EYE = 1.62;
export const ROLL_LEVEL_ALTITUDE = HEIGHT - 16;
export const HANDOFF_ALTITUDE = HEIGHT + 88;
export const APPROACH_ALTITUDE = 804;
export const ATMOSPHERIC_FLIGHT_SPEED = 21.6;
export const ATMOSPHERIC_CLIMB_SPEED = 15;

const TAU = 2 * Math.PI;
export const FLIGHT_PITCH_LIMIT = Math.PI / 2 - 0.001;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export function smoothBand(value, from, to) {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

export function spacePlanetRadius(body) {
  // 行星与卫星在轨道视图中整体再放大 3 倍，地表周长按 50 倍展开后保持原有天体轨道视觉比例。
  return ((body.isMoon ? 5 : 12) + body.sizeBlocks / 6400) * 3;
}

export function surfaceScale(body) {
  return Math.PI * spacePlanetRadius(body) / body.sizeBlocks;
}

// 地表和轨道使用同一个投影比例。这里的 y 始终是摄像机眼高。
export function orbitRadiusAtHeight(body, y) {
  return spacePlanetRadius(body) + (y - SURFACE_DATUM) * surfaceScale(body);
}

export function surfaceHeightAtRadius(body, radius) {
  return (radius - spacePlanetRadius(body)) / surfaceScale(body) + SURFACE_DATUM;
}

export function surfaceFlightSpeedFactor(feetY, boosted) {
  return 1 + smoothBand(feetY, ROLL_LEVEL_ALTITUDE, HANDOFF_ALTITUDE) * (boosted ? 4.5 : 1.4);
}

export function surfaceFrame(x, z, size, orientation = null) {
  // 和曲面着色器使用同一展开图。越过两极后仍沿旧图幅，纬度继续变化。
  const longitude = wrapSurfaceX(x, size) / size * TAU;
  const latitude = wrapSurfaceX(z, 2 * size) / size * Math.PI;
  const sinLon = Math.sin(longitude), cosLon = Math.cos(longitude);
  const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude);
  const frame = {
    normal: { x: sinLon * cosLat, y: cosLon * cosLat, z: sinLat },
    east: { x: cosLon, y: -sinLon, z: 0 },
    south: { x: -sinLon * sinLat, y: -cosLon * sinLat, z: cosLat },
  };
  if (!orientation) return frame;
  return {
    normal: rotateBodyVector(orientation, frame.normal),
    east: rotateBodyVector(orientation, frame.east),
    south: rotateBodyVector(orientation, frame.south),
  };
}

export function surfaceCoordinates(direction, size, reference = null) {
  const horizontal = Math.hypot(direction.x, direction.y);
  const latitude = Math.atan2(direction.z, horizontal) / Math.PI;
  const z = latitude * size;
  const longitude = Math.atan2(direction.x, direction.y) / TAU;
  let x = wrapSurfaceX(longitude * size, size);
  if (!reference) return { x, z };
  // 极点的经度由临近图幅延续，避免浮点误差让视角选择任意经线。
  if (horizontal <= Math.abs(direction.z) * 1e-12) x = surfacePoint(reference.x, reference.z, size).x;
  const image = nearestSurfacePoint(x, z, reference.x, reference.z, size);
  return { x: image.x, z: image.z };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function surfaceVectorToOrbit(frame, vector) {
  const { east, normal, south } = frame;
  return {
    x: east.x * vector.x + normal.x * vector.y + south.x * vector.z,
    y: east.y * vector.x + normal.y * vector.y + south.y * vector.z,
    z: east.z * vector.x + normal.z * vector.y + south.z * vector.z,
  };
}

export function orbitVectorToSurface(frame, vector) {
  return { x: dot(frame.east, vector), y: dot(frame.normal, vector), z: dot(frame.south, vector) };
}

export function surfaceVelocityToOrbit(body, { x, y, z }, velocity, orientation = null) {
  const frame = surfaceFrame(x, z, body.sizeBlocks);
  // 纬度越过极点后的余弦为负；沿展开图继续向东时，轨道速度随之换向。
  const arc = Math.PI * orbitRadiusAtHeight(body, y) / body.sizeBlocks;
  const { east, normal } = frame;
  const cosineLatitude = east.x * normal.y - east.y * normal.x;
  const relativeVelocity = surfaceVectorToOrbit(frame, {
    x: velocity.x * 2 * arc * cosineLatitude,
    y: velocity.y * surfaceScale(body),
    z: velocity.z * arc,
  });
  return orientation ? rotateBodyVector(orientation, relativeVelocity) : relativeVelocity;
}

export function flightForward(yaw, pitch) {
  const horizontal = Math.cos(pitch);
  return { x: -Math.sin(yaw) * horizontal, y: Math.sin(pitch), z: -Math.cos(yaw) * horizontal };
}

export function vectorHeading(direction) {
  const horizontal = Math.hypot(direction.x, direction.z);
  return {
    yaw: horizontal > 1e-10 ? Math.atan2(-direction.x, -direction.z) : 0,
    pitch: clamp(Math.atan2(direction.y, horizontal), -FLIGHT_PITCH_LIMIT, FLIGHT_PITCH_LIMIT),
  };
}

function cameraAxes(yaw, pitch) {
  return {
    right: { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) },
    up: { x: Math.sin(yaw) * Math.sin(pitch), y: Math.cos(pitch), z: Math.cos(yaw) * Math.sin(pitch) },
  };
}

export function cameraRight(yaw, pitch, roll = 0) {
  const { right, up } = cameraAxes(yaw, pitch);
  const cosine = Math.cos(roll), sine = Math.sin(roll);
  return {
    x: right.x * cosine + up.x * sine,
    y: right.y * cosine + up.y * sine,
    z: right.z * cosine + up.z * sine,
  };
}

function orientationFromAxes(forward, right) {
  // 渲染允许精确看向极轴。玩家手动俯仰的限位由控制器独立处理。
  const yaw = Math.hypot(forward.x, forward.z) > 1e-10 ? Math.atan2(-forward.x, -forward.z) : 0;
  const pitch = Math.atan2(forward.y, Math.hypot(forward.x, forward.z));
  const base = cameraAxes(yaw, pitch);
  return { yaw, pitch, roll: Math.atan2(dot(right, base.up), dot(right, base.right)) };
}

export function surfaceToSpace(body, center, { x, y, z, yaw, pitch, roll = 0 }, orientation = null) {
  const frame = surfaceFrame(x, z, body.sizeBlocks, orientation);
  const radius = orbitRadiusAtHeight(body, y);
  const orbitForward = surfaceVectorToOrbit(frame, flightForward(yaw, pitch));
  const orbitRight = surfaceVectorToOrbit(frame, cameraRight(yaw, pitch, roll));
  return {
    x: center.x + frame.normal.x * radius,
    y: center.y + frame.normal.y * radius,
    z: center.z + frame.normal.z * radius,
    ...orientationFromAxes(orbitForward, orbitRight),
  };
}

export function spaceToSurface(body, center, pose, reference = null, orientation = null) {
  const direction = { x: pose.x - center.x, y: pose.y - center.y, z: pose.z - center.z };
  const relative = orientation ? unrotateBodyVector(orientation, direction) : direction;
  const { x, z } = surfaceCoordinates(relative, body.sizeBlocks, reference);
  const frame = surfaceFrame(x, z, body.sizeBlocks, orientation);
  const forward = orbitVectorToSurface(frame, flightForward(pose.yaw, pose.pitch));
  const right = orbitVectorToSurface(frame, cameraRight(pose.yaw, pose.pitch, pose.roll));
  return {
    x, y: surfaceHeightAtRadius(body, Math.hypot(direction.x, direction.y, direction.z)), z,
    ...orientationFromAxes(forward, right),
  };
}
