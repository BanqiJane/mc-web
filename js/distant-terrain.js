import * as THREE from 'three';
import { BLOCK } from './block-ids.js';
import { CHUNK, DEPTH, buildDistantAxis } from './terrain-common.js';

export { buildDistantAxis };

const REBUILD_MOVE = 2; // 玩家移动满 2 区块才重建远景网格
const BUILD_BUDGET_MS = 3.5; // 远景 LOD 分帧采样预算，避免大视距重建掉帧

const TOP_COLORS = {
  [BLOCK.GRASS]: [0.34, 0.58, 0.22],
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
  [BLOCK.MUD]: [0.27, 0.24, 0.25],
  [BLOCK.RED_SAND]: [0.77, 0.43, 0.22],
  [BLOCK.SAVANNA_GRASS]: [0.60, 0.60, 0.26],
  [BLOCK.PODZOL]: [0.46, 0.33, 0.19],
  [BLOCK.PERMAFROST]: [0.39, 0.41, 0.45],
  [BLOCK.TUNDRA_MOSS]: [0.42, 0.49, 0.36],
};
const LEAF_COLOR = [0.20, 0.39, 0.13];

/** 轻量级远景地形（LOD）：在渲染距离之外以分级网格延伸视野，并实时填充尚未网格化的区块空洞。 */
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
    this._cells = null;
    this._rowLength = 0;
    this._build = null;
    this._coverageDirty = true;
  }

  reset() {
    this._cx = 1e9;
    this._cz = 1e9;
    this._terrain = null;
    this._cells = null;
    this._build = null;
    this._coverageDirty = true;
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
      this._build = null;
      return;
    }
    const cx = Math.floor(px / CHUNK);
    const cz = Math.floor(pz / CHUNK);
    const needsRebuild =
      !this._terrain ||
      this._terrain !== terrain ||
      this._rd !== renderDist ||
      this._vd !== viewDist ||
      Math.abs(cx - this._cx) >= REBUILD_MOVE ||
      Math.abs(cz - this._cz) >= REBUILD_MOVE;

    if (needsRebuild) {
      this._cx = cx;
      this._cz = cz;
      this._rd = renderDist;
      this._vd = viewDist;
      this._terrain = terrain;
      this._build = this._buildSteps(terrain, cx, cz, viewDist);
      // 首次还没有任何远景网格时，立即同步完成一次，避免首帧远景空白。
      if (!this.mesh) {
        let res = this._build.next();
        while (!res.done) res = this._build.next();
        this._applyBuilt(res.value);
        this._build = null;
      }
    }

    if (this._build) {
      const deadline = performance.now() + BUILD_BUDGET_MS;
      while (this._build) {
        const res = this._build.next();
        if (res.done) {
          this._applyBuilt(res.value);
          this._build = null;
          break;
        }
        if (performance.now() >= deadline) break;
      }
    }

    if (this.mesh) {
      this.mesh.visible = true;
      this._updateCoverage(world);
    }
  }

  *_buildSteps(terrain, cx, cz, viewDist) {
    const xAxis = buildDistantAxis(cx, viewDist);
    const zAxis = buildDistantAxis(cz, viewDist);
    const nx = xAxis.length;
    const nz = zAxis.length;
    const seaLevel = terrain.planet?.seaLevel ?? -1;
    const verts = new Float32Array(nx * nz * 3);
    const cols = new Float32Array(nx * nz * 3);
    const heights = new Float32Array(nx * nz);
    const liquids = new Uint8Array(nx * nz);

    for (let gz = 0; gz < nz; gz++) {
      const wz = zAxis[gz] * CHUNK;
      for (let gx = 0; gx < nx; gx++) {
        const wx = xAxis[gx] * CHUNK;
        const h = terrain.heightAt(wx, wz);
        const waterfallTop = terrain.waterSurfaceAt?.(wx, wz) ?? null;
        const liquid = waterfallTop === null && seaLevel >= 0 && h < seaLevel;
        const lavaSea = liquid && terrain.planet.type === 'scorched';
        const y = waterfallTop !== null ? waterfallTop + 0.88 : liquid ? seaLevel + 0.1 : h;
        const vIdx = gz * nx + gx;
        const idx = vIdx * 3;
        heights[vIdx] = y;
        liquids[vIdx] = (liquid || waterfallTop !== null) ? 1 : 0;
        verts[idx] = wx;
        verts[idx + 1] = y - 0.35; // 轻微下沉避免与近景真区块重面闪烁
        verts[idx + 2] = wz;

        const surface = (waterfallTop === null && !liquid) ? terrain.surfaceAt(wx, wz, h) : null;
        const top = waterfallTop !== null ? BLOCK.WATER
          : liquid ? (lavaSea ? BLOCK.LAVA : BLOCK.WATER)
            : surface.top;
        let base = TOP_COLORS[top] ?? TOP_COLORS[BLOCK.STONE];
        if (top === BLOCK.WATER && terrain.waterColorAt) {
          const wt = terrain.waterColorAt(wx, wz, h);
          base = [wt[0] * 0.84, wt[1] * 0.90, wt[2] * 0.94];
        }
        // 林地/草地按树木密度混入树冠深绿，使远景色调与近景森林自然衔接
        const treeChance = surface ? (terrain.treeChanceForSurface?.(surface, wx, wz) ?? 0) : 0;
        const canopy = treeChance > 0 ? 0.52 * (1 - (1 - treeChance) ** 25) : 0;
        const r = base[0] + (LEAF_COLOR[0] - base[0]) * canopy;
        const g = base[1] + (LEAF_COLOR[1] - base[1]) * canopy;
        const b = base[2] + (LEAF_COLOR[2] - base[2]) * canopy;
        const altShade = waterfallTop !== null ? 0.94
          : liquid ? (lavaSea ? 1 : 0.94)
            : Math.max(0.76, Math.min(1.12, 0.86 + (y - 44 - DEPTH) * 0.004));
        cols[idx] = Math.min(1, r * altShade);
        cols[idx + 1] = Math.min(1, g * altShade);
        cols[idx + 2] = Math.min(1, b * altShade);
      }
      if ((gz & 3) === 3) yield;
    }

    // 轻量斜坡明暗着色：根据东西/南北高度梯度模拟太阳斜照，让远处山脊和峡谷更具立体感
    for (let gz = 0; gz < nz; gz++) {
      const zPrev = Math.max(0, gz - 1);
      const zNext = Math.min(nz - 1, gz + 1);
      const dzBlocks = Math.max(1, (zAxis[zNext] - zAxis[zPrev]) * CHUNK);
      for (let gx = 0; gx < nx; gx++) {
        const vIdx = gz * nx + gx;
        if (liquids[vIdx]) continue;
        const xPrev = Math.max(0, gx - 1);
        const xNext = Math.min(nx - 1, gx + 1);
        const dxBlocks = Math.max(1, (xAxis[xNext] - xAxis[xPrev]) * CHUNK);
        const sx = (heights[gz * nx + xNext] - heights[gz * nx + xPrev]) / dxBlocks;
        const sz = (heights[zNext * nx + gx] - heights[zPrev * nx + gx]) / dzBlocks;
        const slopeShade = Math.max(0.72, Math.min(1.18, 1.0 + sx * 0.35 + sz * 0.25));
        const idx = vIdx * 3;
        cols[idx] = Math.min(1, cols[idx] * slopeShade);
        cols[idx + 1] = Math.min(1, cols[idx + 1] * slopeShade);
        cols[idx + 2] = Math.min(1, cols[idx + 2] * slopeShade);
      }
    }

    // 记录每个网格单元对应的区块坐标范围，用于动态挖掉已有真实区块网格的区域，
    // 尚未加载完成的区块则由远景 LOD 兜底显示，消除近景与远景之间的蓝色空洞带。
    const cells = [];
    for (let gz = 0; gz < nz - 1; gz++) {
      const cz0 = zAxis[gz], cz1 = zAxis[gz + 1];
      for (let gx = 0; gx < nx - 1; gx++) {
        const cx0 = xAxis[gx], cx1 = xAxis[gx + 1];
        const singleChunk = (cx1 - cx0 === 1) && (cz1 - cz0 === 1);
        cells.push({
          a: gz * nx + gx,
          cx: cx0,
          cz: cz0,
          single: singleChunk,
          hidden: false,
        });
      }
    }

    const vertexCount = nx * nz;
    const IndexArray = vertexCount > 65535 ? Uint32Array : Uint16Array;
    const index = new THREE.BufferAttribute(new IndexArray(cells.length * 6), 1).setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.setIndex(index);
    return { geo, cells, rowLength: nx };
  }

  _applyBuilt({ geo, cells, rowLength }) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    this._cells = cells;
    this._rowLength = rowLength;
    this._coverageDirty = true;
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  _updateCoverage(world) {
    if (!this._cells || !this.mesh) return;
    let changed = this._coverageDirty;
    for (let i = 0; i < this._cells.length; i++) {
      const cell = this._cells[i];
      if (!cell.single) continue;
      const chunk = world.chunks.get(world.key(cell.cx, cell.cz));
      const hasMesh = !!(chunk && chunk.meshed && (chunk.mesh || chunk.meshT || chunk.meshL));
      if (hasMesh !== cell.hidden) {
        cell.hidden = hasMesh;
        changed = true;
      }
    }
    if (!changed) return;
    this._coverageDirty = false;
    const geo = this.mesh.geometry;
    const index = geo.index;
    const arr = index.array;
    const rowLength = this._rowLength;
    let offset = 0;
    for (let i = 0; i < this._cells.length; i++) {
      const cell = this._cells[i];
      if (cell.hidden) continue;
      const a = cell.a;
      const b = a + 1;
      const c = a + rowLength;
      const d = c + 1;
      arr[offset++] = a;
      arr[offset++] = c;
      arr[offset++] = b;
      arr[offset++] = b;
      arr[offset++] = c;
      arr[offset++] = d;
    }
    geo.setDrawRange(0, offset);
    index.needsUpdate = true;
  }
}
