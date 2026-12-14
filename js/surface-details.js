import { BLOCK } from './block-ids.js';
import { CHUNK, HEIGHT } from './terrain-common.js';

const INDEX_LIMIT = 64;
const CHECK_LIMIT = 24;
const ATTACH_LIMIT = 4;

function source(values, block, attach) {
  return { values, block, attach, entries: values.entries(), remaining: values.size, indexed: new Set() };
}

/** 让存档中的告示牌与流动水/岩浆随实际渲染的区块恢复。 */
export class SurfaceDetails {
  constructor(world, { sign, water, lava, airEdits, airEdit }) {
    this.world = world;
    const raw = [source(world.signs, BLOCK.SIGN, sign), source(world.meta, BLOCK.WATER, water)];
    if (lava) raw.push(source(world.meta, BLOCK.LAVA, lava));
    if (airEdits && airEdit) raw.push(source(airEdits, BLOCK.AIR, airEdit));
    this.sources = raw.filter(records => records.remaining > 0);
    this.byChunk = new Map();
    this.pending = 0;
    this.view = null;
  }

  get complete() {
    return this.sources.length === 0 && this.pending === 0;
  }

  indexRecord() {
    const records = this.sources.shift();
    const entry = records.entries.next();
    if (entry.done) return;
    if (--records.remaining > 0) this.sources.push(records);
    const [key, value] = entry.value;
    if (!value || records.indexed.has(key) || typeof key !== 'string') return;
    const position = key.split(',').map(Number);
    const [x, y, z] = position;
    if (position.length !== 3 || !position.every(Number.isSafeInteger) || position.join(',') !== key
      || y < 0 || y >= HEIGHT || !this.world.contains(x, z)) return;

    records.indexed.add(key);
    const chunkKey = this.world.key(Math.floor(x / CHUNK), Math.floor(z / CHUNK));
    let bucket = this.byChunk.get(chunkKey);
    if (!bucket) {
      bucket = new Map();
      this.byChunk.set(chunkKey, bucket);
    }
    const { block, values, attach } = records;
    bucket.set(`${block}/${key}`, { key, position, block, values, attach });
    this.pending++;
  }

  visibleChunkKeys(x, z) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const radius = this.world.renderDist;
    if (this.view?.cx === cx && this.view.cz === cz && this.view.radius === radius) return this.view.keys;
    const chunks = [];
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        chunks.push({ key: this.world.key(cx + dx, cz + dz), distance: dx * dx + dz * dz });
      }
    }
    chunks.sort((a, b) => a.distance - b.distance);
    const keys = chunks.map(chunk => chunk.key);
    this.view = { cx, cz, radius, keys };
    return keys;
  }

  step(x, z, budgetMs = 1) {
    if (this.complete) return true;
    const started = performance.now();
    const budget = Math.max(0, budgetMs);
    const indexDeadline = started + budget / 2;
    for (let count = 0; this.sources.length && count < INDEX_LIMIT; count++) {
      if (count && performance.now() >= indexDeadline) break;
      this.indexRecord();
    }
    if (!this.pending) return this.complete;

    const deadline = started + budget;
    let checked = 0;
    let attached = 0;
    for (const chunkKey of this.visibleChunkKeys(x, z)) {
      const bucket = this.byChunk.get(chunkKey);
      if (!bucket || !this.world.chunks.get(chunkKey)?.meshed) continue;
      for (const [recordId, record] of bucket) {
        if (checked >= CHECK_LIMIT || attached >= ATTACH_LIMIT || (checked && performance.now() >= deadline)) {
          return this.complete;
        }
        checked++;
        const loadedBlock = record.values.get(record.key) ? this.world.peekBlock(...record.position) : null;
        if (loadedBlock === undefined) continue;
        bucket.delete(recordId);
        this.pending--;
        if (!bucket.size) this.byChunk.delete(chunkKey);
        if (loadedBlock !== record.block) continue;
        record.attach(...record.position);
        attached++;
      }
    }
    return this.complete;
  }
}
