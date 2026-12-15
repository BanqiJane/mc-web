// ============================================================
// clouds.js — MC 风格云层：噪声生成的平面云，随时间漂移，跟随玩家
// ============================================================
import * as THREE from 'three';
import { fbm2D, fbm3D } from './noise.js';
import { surfaceBlock } from './surface-topology.js';

const CS = 8;        // 云单元边长（格）
const R = 36;        // 生成半径（单元数）
const CLOUD_Y = 176; // 云层高度
const DRIFT = 0.6;    // 漂移速度（格/秒）

export class Clouds {
  constructor(scene, seed, surfaceSize = null) {
    this.scene = scene;
    this.seed = seed | 0;
    this.surfaceSize = surfaceSize;
    this.drift = 0;
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.5,
      fog: false, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = null;
    this.enabled = true;
    this._bx = 1e9;
    this._bz = 1e9;
    this._driftBuilt = -1e9;
  }

  /** 云图案：纯函数，世界坐标锚定 */
  cloudAt(cx, cz) {
    if (this.surfaceSize !== null) {
      const grid = this.surfaceSize / CS;
      const p = surfaceBlock(cx, cz, grid);
      const longitude = (p.x + 0.5) * (2 * Math.PI / grid);
      const latitude = (p.z + 0.5) * (Math.PI / grid);
      const radius = 0.14 * grid / Math.PI;
      const ring = radius * Math.cos(latitude);
      return fbm3D(ring * Math.sin(longitude), ring * Math.cos(longitude),
        radius * Math.sin(latitude), this.seed ^ 0xc10d, 2) > 0.56;
    }
    return fbm2D(cx * 0.16, cz * 0.16, this.seed ^ 0xc10d, 2) > 0.56;
  }

  reset(seed, surfaceSize = this.surfaceSize) {
    this.seed = seed | 0;
    this.surfaceSize = surfaceSize;
    this.drift = 0;
    this._driftBuilt = -Infinity;
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (this.mesh) this.mesh.visible = this.enabled;
  }

  setOpacity(opacity) {
    this.mat.opacity = Math.max(0, Math.min(0.8, opacity));
  }

  update(dt, px, pz) {
    if (!this.enabled) return;
    this.drift += dt * DRIFT;
    const bx = Math.floor((px + this.drift) / CS);
    const bz = Math.floor(pz / CS);
    // 玩家跨单元或漂移满一格才重建
    if (bx !== this._bx || bz !== this._bz || this.drift - this._driftBuilt >= CS) {
      this._bx = bx; this._bz = bz; this._driftBuilt = this.drift;
      this._rebuild(bx, bz);
    }
  }

  _rebuild(bx, bz) {
    const pos = [], ind = [];
    for (let cz = bz - R; cz <= bz + R; cz++) {
      for (let cx = bx - R; cx <= bx + R; cx++) {
        if (!this.cloudAt(cx, cz)) continue;
        const x0 = cx * CS - this.drift, z0 = cz * CS;
        const n = pos.length / 3;
        pos.push(
          x0, CLOUD_Y, z0, x0 + CS, CLOUD_Y, z0,
          x0, CLOUD_Y, z0 + CS, x0 + CS, CLOUD_Y, z0 + CS
        );
        ind.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
      }
    }
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(ind);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = this.enabled;
    this.scene.add(this.mesh);
  }

  /** 昼夜亮度调色（夜晚云偏暗蓝） */
  setLight(light) {
    const v = 0.15 + 0.85 * light;
    this.mat.color.setRGB(v, v, Math.min(1, v * 1.04));
  }

  get quadCount() { return this.mesh ? this.mesh.geometry.index.count / 6 : 0; }
}
