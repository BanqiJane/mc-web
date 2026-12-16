import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERSPECTIVES, THIRD_PERSON_DISTANCE, lookVector, nextPerspective,
  perspectiveOffset, perspectiveRotation, unobstructedDistance,
} from '../js/perspective.js';

test('F5 cycles first person, third behind and third front', () => {
  assert.deepEqual(PERSPECTIVES, ['first', 'thirdBack', 'thirdFront']);
  assert.equal(nextPerspective('first'), 'thirdBack');
  assert.equal(nextPerspective('thirdBack'), 'thirdFront');
  assert.equal(nextPerspective('thirdFront'), 'first');
  assert.equal(nextPerspective('unknown'), 'first');
});

test('lookVector matches the YXZ camera forward direction', () => {
  const forward = lookVector(0, 0);
  assert.ok(Math.abs(forward.x) < 1e-12);
  assert.ok(Math.abs(forward.y) < 1e-12);
  assert.equal(forward.z, -1);

  const west = lookVector(Math.PI / 2, 0);
  assert.ok(Math.abs(west.x + 1) < 1e-12);
  assert.ok(Math.abs(west.z) < 1e-12);

  const up = lookVector(0, Math.PI / 2);
  assert.ok(Math.abs(up.y - 1) < 1e-12);
  for (const [yaw, pitch] of [[0.7, -0.4], [2.5, 1.1], [-1.3, 0.2]]) {
    const v = lookVector(yaw, pitch);
    assert.ok(Math.abs(Math.hypot(v.x, v.y, v.z) - 1) < 1e-12);
  }
});

test('third-person offsets stay on the look axis', () => {
  const yaw = 0.8, pitch = -0.3;
  const look = lookVector(yaw, pitch);
  const first = perspectiveOffset(yaw, pitch, 'first', THIRD_PERSON_DISTANCE);
  assert.deepEqual(first, { x: 0, y: 0, z: 0 });

  const back = perspectiveOffset(yaw, pitch, 'thirdBack', THIRD_PERSON_DISTANCE);
  assert.ok(Math.abs(back.x + look.x * THIRD_PERSON_DISTANCE) < 1e-12);
  assert.ok(Math.abs(back.y + look.y * THIRD_PERSON_DISTANCE) < 1e-12);
  assert.ok(Math.abs(back.z + look.z * THIRD_PERSON_DISTANCE) < 1e-12);

  const front = perspectiveOffset(yaw, pitch, 'thirdFront', 2.5);
  assert.ok(Math.abs(front.x - look.x * 2.5) < 1e-12);
  assert.ok(Math.abs(front.y - look.y * 2.5) < 1e-12);
  assert.ok(Math.abs(front.z - look.z * 2.5) < 1e-12);
});

test('front camera faces back along the player look and keeps roll sign semantics', () => {
  const yaw = 0.9, pitch = -0.2, roll = 0.35;
  const back = perspectiveRotation(yaw, pitch, roll, 'thirdBack');
  assert.deepEqual(back, { pitch, yaw, roll });
  const front = perspectiveRotation(yaw, pitch, roll, 'thirdFront');
  assert.equal(front.pitch, -pitch);
  assert.equal(front.roll, -roll);
  assert.ok(Math.abs(Math.sin(front.yaw) + Math.sin(yaw)) < 1e-12);
  assert.ok(Math.abs(Math.cos(front.yaw) + Math.cos(yaw)) < 1e-12);
  // 将正面镜头欧拉角还原为前向向量，应与玩家视线相反且长度不变。
  const cp = Math.cos(front.pitch), sp = Math.sin(front.pitch);
  const dirX = -Math.sin(front.yaw) * cp, dirY = sp, dirZ = -Math.cos(front.yaw) * cp;
  const look = lookVector(yaw, pitch);
  assert.ok(Math.abs(dirX + look.x) < 1e-12);
  assert.ok(Math.abs(dirY + look.y) < 1e-12);
  assert.ok(Math.abs(dirZ + look.z) < 1e-12);
});

test('unobstructedDistance stops before the first blocked sample', () => {
  assert.equal(unobstructedDistance(4, () => false), 4);
  assert.equal(unobstructedDistance(4, () => true), 0);
  const hitWall = (t) => t >= 2;
  const d = unobstructedDistance(4, hitWall, 0.1);
  assert.ok(d <= 2 && d >= 2 - 0.1, `expected camera distance near 2, got ${d}`);
  const diagonalWall = (t) => t > 2.35;
  const diag = unobstructedDistance(4, diagonalWall, 0.1);
  assert.ok(diag <= 2.35 && diag >= 2.35 - 0.1, `expected camera distance near 2.35, got ${diag}`);
});

test('unobstructedDistance validates a non-positive max distance', () => {
  assert.equal(unobstructedDistance(0, () => false), 0);
  assert.equal(unobstructedDistance(-1, () => false), 0);
});
