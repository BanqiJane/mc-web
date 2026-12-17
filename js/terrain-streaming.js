import { CHUNK } from './terrain-common.js';

const DEFAULT_BUDGET_MS = 10;
const MAX_DATA_CHUNKS = 6;
const MAX_MESH_SLICES = 48;
const READY_RADIUS = 1;
const PRELOAD_RADIUS = 2;
const RELEASE_LIMIT = 4;

function nearestFirst(a, b) {
  return a.ring - b.ring || a.distance - b.distance;
}

function chunksAround(world, cx, cz, radius) {
  const targets = [];
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = cx + dx, z = cz + dz;
      if (!world.contains(x * CHUNK, z * CHUNK)) continue;
      targets.push({
        cx: x, cz: z, key: world.key(x, z),
        ring: Math.max(Math.abs(dx), Math.abs(dz)),
        distance: dx * dx + dz * dz,
      });
    }
  }
  const keys = new Set();
  return targets.sort(nearestFirst).filter(target => {
    if (keys.has(target.key)) return false;
    keys.add(target.key);
    return true;
  });
}

/** 预算式构建目标地表。调用者可把同一个预热器交给已激活的 World.update。 */
export class SurfacePreloader {
  constructor(world) {
    this.world = world;
    this.completedChunk = null;
    this.cx = null;
    this.cz = null;
    this.radius = null;
    this.targets = [];
    this.mesh = null;
  }

  cancel() {
    this.mesh?.steps.return();
    this.mesh = null;
  }

  /** 只用于未挂载的预热世界。数据环之外再保留一圈，隔开可见区与回收边缘的光照。 */
  pruneSpeculative(x, z) {
    const world = this.world;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !world.contains(x, z)) return 0;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const keep = (this.radius ?? PRELOAD_RADIUS) + 2;
    let released = 0;
    for (const [key, chunk] of world.chunks) {
      const image = world.chunkImage?.(chunk, x, z);
      const ix = image ? Math.floor(image.x / CHUNK) : chunk.cx;
      const iz = image ? Math.floor(image.z / CHUNK) : chunk.cz;
      if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) <= keep) continue;
      if (this.mesh?.halo.some(item => item.chunk === chunk)) continue;
      world.releaseGeneratedChunk(key);
      if (++released >= RELEASE_LIMIT) break;
    }
    return released;
  }

  setArea(cx, cz, radius) {
    if (this.cx === cx && this.cz === cz && this.radius === radius) return;
    this.cx = cx;
    this.cz = cz;
    this.radius = radius;
    this.targets = chunksAround(this.world, cx, cz, radius);
    // 预测落点在区块边界来回时，保留仍属于核心区的跨帧任务。
    if (this.mesh && !this.targets.some(target => target.ring <= READY_RADIUS && target.key === this.mesh.key)) {
      this.cancel();
    }
  }

  isMeshed(target) {
    return this.world.chunks.get(target.key)?.meshed && !this.world.meshDirty.has(target.key);
  }

  status() {
    let meshed = 0;
    let ready = this.targets.length > 0;
    for (const target of this.targets) {
      if (this.isMeshed(target)) meshed++;
      else if (target.ring <= READY_RADIUS) ready = false;
    }
    const total = this.targets.length;
    return { ready, complete: ready && meshed === total, meshed, total };
  }

  step(x, z, budgetMs = DEFAULT_BUDGET_MS, radius = PRELOAD_RADIUS) {
    this.completedChunk = null;
    const world = this.world;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !world.contains(x, z)) {
      this.cancel();
      this.cx = this.cz = null;
      this.targets = [];
      return this.status();
    }
    world.setChunkView?.(x, z);
    this.setArea(Math.floor(x / CHUNK), Math.floor(z / CHUNK), radius);
    const deadline = performance.now() + Math.max(0, budgetMs);
    let dataChunks = 0;
    let slices = 0;
    if (this.mesh) {
      const { halo, smooth } = this.mesh;
      if (smooth !== world.smoothLighting || halo.some(({ chunk, revision }) => chunk.meshRevision !== revision)) {
        this.cancel();
      }
    }

    if (!this.mesh) {
      const target = this.targets.find(candidate => !this.isMeshed(candidate));
      if (!target) return this.status();
      // 剔面、AO、水和相连方块都会读邻区块。先分帧生成完整数据环，网格迭代时就不会隐式生成邻块。
      const halo = chunksAround(world, target.cx, target.cz, 1);
      for (const neighbor of halo) {
        if (world.chunks.get(neighbor.key)?.lightReady) continue;
        if (dataChunks >= MAX_DATA_CHUNKS || (dataChunks > 0 && performance.now() >= deadline)) {
          return this.status();
        }
        world.ensureChunk(neighbor.cx, neighbor.cz);
        dataChunks++;
      }
      this.mesh = {
        key: target.key,
        smooth: world.smoothLighting,
        halo: halo.map(({ key }) => {
          const chunk = world.chunks.get(key);
          return { chunk, revision: chunk.meshRevision };
        }),
        steps: world.buildMeshSteps(world.chunks.get(target.key)),
      };
    }

    while (slices < MAX_MESH_SLICES && (dataChunks + slices === 0 || performance.now() < deadline)) {
      const { done } = this.mesh.steps.next();
      if (done) {
        this.completedChunk = world.chunks.get(this.mesh.key);
        world.meshDirty.delete(this.mesh.key);
        this.mesh = null;
        break;
      }
      slices++;
    }
    return this.status();
  }
}
