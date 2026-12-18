// ============================================================
// drops.js — 方块掉落物：小方块实体，重力 / 落地 / 旋转 / 磁吸拾取
// ============================================================
import * as THREE from 'three';
import {
  BLOCKS, TILE_UV, LEAF_TILE_INDEX, LEAF_TILE_UV, LEAF_FROND_A_UV, LEAF_FROND_B_UV,
  matOpaque, matTrans, matLeaves, ITEMS, getItemIcon,
} from './blocks.js';
import { getToolGeometry } from './tool-model.js';
import { FACES } from './world.js';
import { getCollisionBoxes } from './shapes.js';
import { waterHeightAt, lavaHeightAt, waterCurrent } from './water.js';

const SIZE = 0.25;                    // 掉落物边长
const HALF = SIZE / 2 + 0.02;         // 中心到脚底
const MAX_DROPS = 200;

const _geoCache = new Map();

/** 单个方块的小箱体网格（按方块类型缓存，中心在原点，含面亮度） */
function blockGeometry(id) {
  if (_geoCache.has(id)) return _geoCache.get(id);
  const def = BLOCKS[id];
  const pos = [], uv = [], col = [], ind = [];
  for (const f of FACES) {
    const tile = def.foliage ? LEAF_TILE_UV[LEAF_TILE_INDEX[id] ?? 0] : TILE_UV[def.tiles[f.key]];
    const n = pos.length / 3;
    for (const cn of f.corners) {
      pos.push((cn.pos[0] - 0.5) * SIZE, (cn.pos[1] - 0.5) * SIZE, (cn.pos[2] - 0.5) * SIZE);
      uv.push(tile.u0 + (tile.u1 - tile.u0) * cn.uv[0],
        tile.v0 + (tile.v1 - tile.v0) * cn.uv[1]);
      col.push(f.bright, f.bright, f.bright);
    }
    ind.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
  }
  if (def.foliage) {
    const slot = LEAF_TILE_INDEX[id] ?? 0;
    const fronds = [
      { angle: Math.PI * 0.25, uv: LEAF_FROND_A_UV[slot] },
      { angle: Math.PI * 0.75, uv: LEAF_FROND_B_UV[slot] },
    ];
    const yTop = 0.8125 * SIZE;
    const yBot = -0.6875 * SIZE;
    for (const fr of fronds) {
      const ca = Math.cos(fr.angle) * SIZE;
      const sa = Math.sin(fr.angle) * SIZE;
      const n = pos.length / 3;
      pos.push(-ca, yTop, -sa, -ca, yBot, -sa, ca, yTop, sa, ca, yBot, sa);
      uv.push(fr.uv.u0, fr.uv.vTop, fr.uv.u0, fr.uv.vBotAir, fr.uv.u1, fr.uv.vTop, fr.uv.u1, fr.uv.vBotAir);
      col.push(0.96, 0.96, 0.96, 0.84, 0.84, 0.84, 0.96, 0.96, 0.96, 0.84, 0.84, 0.84);
      ind.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(ind);
  _geoCache.set(id, geo);
  return geo;
}

const _itemGeoCache = new Map();
const _itemMatCache = new Map();
const toolDropMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });

function itemDropMesh(id) {
  if (ITEMS[id].tool) {
    const mesh = new THREE.Mesh(getToolGeometry(id), toolDropMaterial);
    mesh.scale.setScalar(0.3);
    return mesh;
  }
  if (!_itemGeoCache.has(id)) {
    const geo = new THREE.PlaneGeometry(0.3, 0.3);
    const tex = new THREE.CanvasTexture(getItemIcon(id));
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    _itemGeoCache.set(id, geo);
    _itemMatCache.set(id, new THREE.MeshBasicMaterial({
      map: tex, transparent: true, side: THREE.DoubleSide, alphaTest: 0.05,
    }));
  }
  return new THREE.Mesh(_itemGeoCache.get(id), _itemMatCache.get(id));
}

export class Drops {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.items = [];    // 掉落物
    this.falling = [];   // 下落中的方块（沙子 / 沙砾）
  }

  get count() { return this.items.length; }

  spawn(id, x, y, z, count = 1) {
    let mesh;
    if (id >= 100) {
      if (!ITEMS[id]) return;
      mesh = itemDropMesh(id);
    } else {
      const def = BLOCKS[id];
      if (!def || !def.tiles) return;
      mesh = new THREE.Mesh(blockGeometry(id), def.foliage ? matLeaves : (def.transparent ? matTrans : matOpaque));
    }
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.random() * Math.PI;
    this.scene.add(mesh);
    this.items.push({
      id, count, mesh,
      vx: (Math.random() - 0.5) * 1.5,
      vy: 2 + Math.random(),
      vz: (Math.random() - 0.5) * 1.5,
      age: 0,
      noPickup: 0.4, // 刚生成时短暂不可拾取
    });
    if (this.items.length > MAX_DROPS) this.removeAt(0);
  }

  removeAt(i) {
    this.scene.remove(this.items[i].mesh);
    this.items.splice(i, 1);
  }

  clear() {
    for (const drop of this.items) this.scene.remove(drop.mesh);
    for (const block of this.falling) this.scene.remove(block.mesh);
    this.items.length = this.falling.length = 0;
  }

  /** 生成一个下落方块实体（沙子 / 沙砾），落地后恢复为方块 */
  spawnFalling(id, x, y, z) {
    const def = BLOCKS[id];
    if (!def || !def.tiles) return;
    const mesh = new THREE.Mesh(blockGeometry(id), def.foliage ? matLeaves : (def.transparent ? matTrans : matOpaque));
    mesh.scale.setScalar(4); // blockGeometry 为 0.25 尺寸，放大到 1
    mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.scene.add(mesh);
    this.falling.push({ id, mesh, vy: 0 });
  }

  updateFalling(dt, reference) {
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i];
      f.vy = Math.max(-30, f.vy - 26 * dt);
      const p = f.mesh.position;
      if (reference) {
        const image = this.world.nearestSurfacePoint(p.x, p.z, reference.x, reference.z);
        p.x = image.x;
        p.z = image.z;
      }
      p.y += f.vy * dt;
      const bx = Math.floor(p.x), bz = Math.floor(p.z);
      const by = Math.floor(p.y - 0.5); // 实体底端所在格
      if (by < 0 || BLOCKS[this.world.getBlock(bx, by, bz)].solid) {
        if (by >= 0) this.world.setBlock(bx, by + 1, bz, f.id); // 落地安放
        this.scene.remove(f.mesh);
        this.falling.splice(i, 1);
      }
    }
  }

  update(dt, player, inventory) {
    this.updateFalling(dt, player?.pos);
    for (let i = this.items.length - 1; i >= 0; i--) {
      const d = this.items[i];
      d.age += dt;
      d.noPickup -= dt;
      if (d.age > 120) { this.removeAt(i); continue; } // 2分钟后消失

      // 简单物理：重力 / 水中浮力与水流 + 地面碰撞（支持非整方块顶面）
      const p = d.mesh.position;
      if (player) {
        const image = this.world.nearestSurfacePoint(p.x, p.z, player.pos.x, player.pos.z);
        p.x = image.x;
        p.z = image.z;
        if (image.flipZ) d.vz *= -1;
      }
      const bx = Math.floor(p.x), bz = Math.floor(p.z);
      const by = Math.floor(p.y - HALF);
      const lh = lavaHeightAt(this.world, bx, by, bz);
      if (lh !== null && p.y - HALF < by + lh) {
        // 原版：掉落物落入岩浆会弹跳并被烧毁
        d.vy = 2.4;
        d.vx *= 0.5;
        d.vz *= 0.5;
        d.lavaAge = (d.lavaAge || 0) + dt;
        if (d.lavaAge >= 0.15) { this.removeAt(i); continue; }
      }
      const wh = waterHeightAt(this.world, bx, by, bz);
      const inWater = wh !== null && p.y - HALF < by + wh;
      if (inWater) {
        // 掉落物在水中浮到水面，并随水流漂动
        d.vy += 20 * dt;
        if (d.vy > 2.2) d.vy = 2.2;
        d.vx *= Math.exp(-2.5 * dt);
        d.vz *= Math.exp(-2.5 * dt);
        const cur = waterCurrent(this.world, bx, by, bz);
        if (cur) {
          p.x += cur.x * 1.4 * dt;
          p.z += cur.z * 1.4 * dt;
        }
      } else {
        d.vy -= 22 * dt;
      }
      p.x += d.vx * dt;
      p.z += d.vz * dt;
      p.y += d.vy * dt;
      if (d.vy <= 0) {
        const bx = Math.floor(p.x), bz = Math.floor(p.z);
        const by = Math.floor(p.y - HALF);
        const id = this.world.getBlock(bx, by, bz);
        const def = BLOCKS[id];
        if (def && def.solid) {
          const boxes = getCollisionBoxes(id, this.world.getMeta(bx, by, bz), this.world, bx, by, bz);
          let top = null;
          if (boxes === null) {
            top = by + 1;
          } else {
            for (const b of boxes) {
              if (p.x >= bx + b.x0 - 0.02 && p.x <= bx + b.x1 + 0.02 &&
                p.z >= bz + b.z0 - 0.02 && p.z <= bz + b.z1 + 0.02) {
                const t = by + b.y1;
                if (top === null || t > top) top = t;
              }
            }
          }
          if (top !== null && p.y - HALF <= top + 0.02) {
            p.y = top + HALF;
            d.vy = 0;
            d.vx *= 0.55; d.vz *= 0.55;
          }
        }
      }

      // 磁吸与拾取（旁观模式不能拾取）
      if (player && player.gamemode !== 'spectator' && d.noPickup <= 0) {
        const px = player.pos.x, py = player.pos.y + 0.9, pz = player.pos.z;
        const dx = px - p.x, dy = py - p.y, dz = pz - p.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 1.6) {
          if (dist < 0.75 && inventory) {
            const left = inventory.add(d.id, d.count);
            if (left === 0) { this.removeAt(i); continue; }
            d.count = left; // 物品栏满：保持剩余
          } else {
            const s = Math.min(1, 6 * dt / Math.max(dist, 0.05));
            p.x += dx * s; p.y += dy * s; p.z += dz * s;
          }
        }
      }
      d.mesh.rotation.y += dt * 1.6;
    }
  }
}
