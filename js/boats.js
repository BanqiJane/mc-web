// ============================================================
// boats.js — 橡木船实体：放置、乘坐、划行、破坏与存档
// ============================================================
import * as THREE from 'three';
import { BLOCK, ITEM } from './blocks.js';
import { waterHeightAt } from './water.js';

const BOAT_HULL = 0xb0824f;
const BOAT_TRIM = 0x7c5733;
const BOAT_SEAT = 0x936a3e;
const BOAT_W = 1.0;
const BOAT_L = 1.42;

function makeBoatMesh() {
  const g = new THREE.Group();
  const box = (w, h, d, x, y, z, color) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshBasicMaterial({ color })
    );
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  // 船底与两舷
  box(BOAT_W - 0.2, 0.12, BOAT_L - 0.18, 0, -0.16, 0, BOAT_HULL);
  box(0.13, 0.34, BOAT_L, -(BOAT_W / 2) + 0.065, 0.02, 0, BOAT_HULL);
  box(0.13, 0.34, BOAT_L, (BOAT_W / 2) - 0.065, 0.02, 0, BOAT_HULL);
  // 船头 / 船尾（略高的横板）
  box(BOAT_W - 0.22, 0.3, 0.12, 0, 0.05, -(BOAT_L / 2) + 0.06, BOAT_TRIM);
  box(BOAT_W - 0.22, 0.22, 0.12, 0, 0.03, (BOAT_L / 2) - 0.06, BOAT_TRIM);
  // 船底纵向压条与座板
  box(BOAT_W - 0.42, 0.06, BOAT_L - 0.4, 0, -0.1, 0, BOAT_TRIM);
  box(BOAT_W - 0.34, 0.07, 0.2, 0, 0.06, -0.22, BOAT_SEAT);
  box(BOAT_W - 0.34, 0.07, 0.2, 0, 0.06, 0.3, BOAT_SEAT);
  // 船桨
  box(0.08, 0.06, 1.25, -0.42, 0.2, 0.32, BOAT_TRIM).rotation.y = 0.18;
  box(0.08, 0.06, 1.25, 0.42, 0.2, 0.32, BOAT_TRIM).rotation.y = -0.18;
  return g;
}

export class Boats {
  constructor(scene, world, onDrop) {
    this.scene = scene;
    this.world = world;
    this.onDrop = onDrop || (() => {});
    this.list = [];
    this.group = new THREE.Group();
    this.group.renderOrder = 1;
    scene.add(this.group);
    this.raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2(0, 0);
    this._rayOrigin = new THREE.Vector3();
    this._rayDirection = new THREE.Vector3();
    this._bobT = 0;
    this.mountCooldown = 0;
  }

  /** 找到 (x,z) 附近水面的水位线（水方块顶部高度），没有水则返回 null */
  waterSurface(x, z, refY) {
    if (!this.world.contains(x, z)) return null;
    const bx = Math.floor(x), bz = Math.floor(z);
    const start = Math.floor((refY ?? 0) + 1.5);
    for (let y = start; y >= start - 5; y--) {
      const h = waterHeightAt(this.world, bx, y, bz);
      if (h !== null) return y + h;
    }
    return null;
  }

  place(x, surfaceY, z, yaw) {
    if (!this.world.contains(x, z)) return null;
    const mesh = makeBoatMesh();
    mesh.position.set(x, surfaceY, z);
    mesh.rotation.y = yaw || 0;
    this.group.add(mesh);
    const boat = { x, y: surfaceY, z, yaw: yaw || 0, mesh, rider: null, speed: 0, mirrored: false };
    this.list.push(boat);
    return boat;
  }

  serialize() {
    return this.list.map(b => {
      // 先取整以确保四舍五入到接缝的点也保存为规范经纬度。
      const point = this.world.surfacePoint(Math.round(b.x * 100) / 100, Math.round(b.z * 100) / 100);
      const yaw = point.flipZ ? Math.PI - b.yaw : b.yaw;
      return { x: point.x, y: Math.round(b.y * 100) / 100, z: point.z, yaw: Math.round(yaw * 1000) / 1000 };
    });
  }

  load(arr) {
    if (!Array.isArray(arr)) return;
    for (const s of arr) {
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z)) continue;
      this.place(s.x, s.y, s.z, Number.isFinite(s.yaw) ? s.yaw : 0);
    }
  }

  raycast(originOrCamera, directionOrReach = 5, maybeReach) {
    if (!this.list.length) return null;
    if (originOrCamera?.isCamera) {
      this.raycaster.setFromCamera(this._ndc, originOrCamera);
      this.raycaster.far = typeof directionOrReach === 'number' ? directionOrReach : 5;
    } else {
      this._rayOrigin.set(originOrCamera.x, originOrCamera.y, originOrCamera.z);
      this._rayDirection.set(directionOrReach.x, directionOrReach.y, directionOrReach.z).normalize();
      this.raycaster.set(this._rayOrigin, this._rayDirection);
      this.raycaster.far = maybeReach ?? 5;
    }
    const reference = this.raycaster.ray.origin;
    for (const boat of this.list) this.updateMesh(boat, reference);
    this.group.updateMatrixWorld(true);
    const hits = this.raycaster.intersectObjects(this.list.map(b => b.mesh), true);
    if (!hits.length) return null;
    let obj = hits[0].object;
    while (obj && !this.list.some(b => b.mesh === obj)) obj = obj.parent;
    return this.list.find(b => b.mesh === obj) || null;
  }

  mount(boat, player) {
    if (!boat || boat.rider || this.mountCooldown > 0) return false;
    this.alignRiderChart(boat, player.pos);
    boat.rider = player;
    player.vehicle = boat;
    player.vel.set(0, 0, 0);
    player.mining = null;
    return true;
  }

  dismount(player) {
    const boat = player.vehicle;
    if (!boat) return false;
    this.alignRiderChart(boat, player.pos);
    boat.rider = null;
    boat.speed = 0;
    player.vehicle = null;
    player.mouseR = false;
    this.mountCooldown = 0.6;
    // 优先挪到船侧；被挡住就站到船上
    const side = { x: Math.cos(boat.yaw) * 1.1, z: -Math.sin(boat.yaw) * 1.1 };
    const px = boat.x + side.x, pz = boat.z + side.z;
    player.pos.set(px, boat.y + 0.05, pz);
    if (player._collides()) player.pos.set(boat.x, boat.y + 1.3, boat.z);
    player.vel.set(0, 0, 0);
    return true;
  }

  /** 骑乘时由 player.update 调用；返回 true 表示本帧由船接管 */
  updateRidden(dt, player) {
    const boat = player.vehicle;
    if (!boat || boat.rider !== player) return false;
    this.alignRiderChart(boat, player.pos);
    this.mountCooldown = Math.max(0, this.mountCooldown - dt);
    const k = player.keys || {};
    if (k.ShiftLeft || k.ShiftRight) {
      this.dismount(player);
      return false;
    }
    const turn = ((k.KeyA ? 1 : 0) - (k.KeyD ? 1 : 0)) * 1.9;
    boat.yaw += turn * dt;
    const throttle = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
    const target = throttle * 4.6;
    boat.speed += (target - boat.speed) * (1 - Math.exp(-5 * dt));
    if (Math.abs(boat.speed) > 0.02) {
      const nx = boat.x - Math.sin(boat.yaw) * boat.speed * dt;
      const nz = boat.z - Math.cos(boat.yaw) * boat.speed * dt;
      const surf = this.waterSurface(nx, nz, boat.y);
      if (surf !== null && Math.abs(surf - boat.y) <= 1.05 &&
        this.world.getBlock(Math.floor(nx), Math.ceil(surf), Math.floor(nz)) === BLOCK.AIR) {
        boat.x = nx;
        boat.z = nz;
        boat.y += (surf - boat.y) * Math.min(1, 8 * dt);
      } else {
        boat.speed *= 0.25;
      }
    }
    player.pos.set(boat.x, boat.y + 0.03, boat.z);
    player.vel.set(0, 0, 0);
    player.onGround = false;
    player.syncCamera();
    return true;
  }

  alignRiderChart(boat, reference) {
    // 玩家把整周坐标平移回原图幅后，船也在同一图幅继续航行。
    const image = this.world.nearestSurfacePoint(boat.x, boat.z, reference.x, reference.z);
    boat.x = image.x;
    boat.z = image.z;
    if (image.flipZ) {
      boat.yaw = Math.PI - boat.yaw;
      boat.mirrored = !boat.mirrored;
    }
  }

  removeBoat(boat) {
    if (!boat) return false;
    if (boat.rider) this.dismount(boat.rider);
    const i = this.list.indexOf(boat);
    if (i >= 0) this.list.splice(i, 1);
    this.group.remove(boat.mesh);
    boat.mesh.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    return true;
  }

  breakBoat(boat) {
    if (!this.removeBoat(boat)) return false;
    this.onDrop(ITEM.BOAT, boat.x, boat.y + 0.3, boat.z, 1);
    return true;
  }

  clear() {
    while (this.list.length) this.removeBoat(this.list[this.list.length - 1]);
    this.mountCooldown = 0;
  }

  updateMesh(boat, reference) {
    const image = reference
      ? this.world.nearestSurfacePoint(boat.x, boat.z, reference.x, reference.z)
      : { x: boat.x, z: boat.z, flipZ: false };
    const bob = Math.sin(this._bobT * 1.7 + boat.x * 0.7 + boat.z * 0.9) * 0.025;
    const rock = Math.sin(this._bobT * 1.3 + boat.z) * 0.02;
    boat.mesh.position.set(image.x, boat.y + bob, image.z);
    boat.mesh.rotation.set(0, image.flipZ ? Math.PI - boat.yaw : boat.yaw, image.flipZ ? -rock : rock);
    boat.mesh.scale.x = image.flipZ !== boat.mirrored ? -1 : 1;
  }

  update(dt, reference) {
    this.mountCooldown = Math.max(0, this.mountCooldown - dt);
    this._bobT += dt;
    for (const boat of this.list) this.updateMesh(boat, reference);
  }
}
