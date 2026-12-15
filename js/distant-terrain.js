import * as THREE from 'three';
import { BLOCK } from './block-ids.js';

const STEP = 16; // 远景 LOD 网格步长（1 区块）
const REBUILD_MOVE = 2; // 玩家移动满 2 区块才重建远景网格

const TOP_COLORS = {
  [BLOCK.GRASS]: [0.36, 0.62, 0.24],
  [BLOCK.DIRT]: [0.50, 0.36, 0.24],
  [BLOCK.SAND]: [0.85, 0.78, 0.54],
  [BLOCK.GRAVEL]: [0.49, 0.47, 0.44],
  [BLOCK.STONE]: [0.50, 0.52, 0.55],
  [BLOCK.SNOW]: [0.92, 0.95, 0.98],
  [BLOCK.SNOW_LAYER]: [0.92, 0.95, 0.98],
  [BLOCK.ICE]: [0.58, 0.78, 0.92],
  [BLOCK.WATER]: [0.16, 0.42, 0.76],
  [BLOCK.BLACKSTONE]: [0.20, 0.17, 0.24],
  [BLOCK.BASALT]: [0.27, 0.29, 0.34],
  [BLOCK.GRANITE]: [0.62, 0.45, 0.40],
  [BLOCK.MAGMA_BLOCK]: [0.46, 0.13, 0.07],
  [BLOCK.LAVA]: [1.0, 0.38, 0.06],
};

/** 轻量级远景地形（LOD）：在渲染距离之外以低多边形网格延伸视野，几乎不消耗帧率。 */
export class DistantTerrain {
  constructor(scene) {
    this.scene = scene;
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
    this.mesh = null;
    this._cx = 1e9;
    this._cz = 1e9;
    this._rd = -1;
    this._vd = -1;
    this._terrain = null;
  }

  reset() {
    this._cx = 1e9;
    this._cz = 1e9;
    this._terrain = null;
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
  }

  setLight(light) {
    this.mat.color.setScalar(light);
  }

  update(world, px, pz, renderDist, viewDist) {
    const terrain = world?.terrain;
    if (!terrain || viewDist <= renderDist) {
      if (this.mesh) this.mesh.visible = false;
      return;
    }
    const cx = Math.floor(px / STEP);
    const cz = Math.floor(pz / STEP);
    if (
      this.mesh &&
      this._terrain === terrain &&
      this._rd === renderDist &&
      this._vd === viewDist &&
      Math.abs(cx - this._cx) < REBUILD_MOVE &&
      Math.abs(cz - this._cz) < REBUILD_MOVE
    ) {
      this.mesh.visible = true;
      return;
    }
    this._cx = cx;
    this._cz = cz;
    this._rd = renderDist;
    this._vd = viewDist;
    this._terrain = terrain;
    this._rebuild(terrain, cx, cz, renderDist, viewDist);
  }

  _rebuild(terrain, cx, cz, renderDist, viewDist) {
    const r = Math.max(renderDist + 1, viewDist);
    const n = r * 2 + 1;
    const seaLevel = terrain.planet?.seaLevel ?? -1;
    const verts = new Float32Array(n * n * 3);
    const cols = new Float32Array(n * n * 3);

    for (let gz = 0; gz < n; gz++) {
      const wz = (cz - r + gz) * STEP;
      for (let gx = 0; gx < n; gx++) {
        const wx = (cx - r + gx) * STEP;
        const h = terrain.heightAt(wx, wz);
        const waterfallTop = terrain.waterSurfaceAt?.(wx, wz) ?? null;
        const liquid = waterfallTop === null && seaLevel >= 0 && h < seaLevel;
        const lavaSea = liquid && terrain.planet.type === 'scorched';
        const y = waterfallTop !== null ? waterfallTop + 0.88 : liquid ? seaLevel + 0.1 : h;
        const idx = (gz * n + gx) * 3;
        verts[idx] = wx;
        verts[idx + 1] = y - 0.6; // 略微下沉避免与近景边缘闪烁
        verts[idx + 2] = wz;

        const top = waterfallTop !== null ? BLOCK.WATER
          : liquid ? (lavaSea ? BLOCK.LAVA : BLOCK.WATER)
            : terrain.surfaceAt(wx, wz, h).top;
        const base = TOP_COLORS[top] ?? TOP_COLORS[BLOCK.STONE];
        const shade = waterfallTop !== null ? 0.92
          : liquid ? (lavaSea ? 1 : 0.92)
            : Math.max(0.75, Math.min(1.12, 0.85 + (y - 44) * 0.004));
        cols[idx] = Math.min(1, base[0] * shade);
        cols[idx + 1] = Math.min(1, base[1] * shade);
        cols[idx + 2] = Math.min(1, base[2] * shade);
      }
    }

    const inner = Math.max(1, renderDist - 1);
    const ind = [];
    for (let gz = 0; gz < n - 1; gz++) {
      const dz = Math.abs(gz - r + 0.5);
      for (let gx = 0; gx < n - 1; gx++) {
        const dx = Math.abs(gx - r + 0.5);
        if (dx < inner && dz < inner) continue;
        const a = gz * n + gx;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        ind.push(a, c, b, b, c, d);
      }
    }

    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.setIndex(ind);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
}
