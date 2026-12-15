import { SurfacePreloader } from './terrain-streaming.js';

// 专用 Group 在星球真正成为当前地表前不进入场景。改变航向可直接丢弃整组。
export class ArrivalTerrain {
  constructor(system, body, world, saved) {
    this.system = system;
    this.body = body;
    this.world = world;
    this.saved = saved;
    this.restore = world.restoreSteps(saved);
    this.preloader = new SurfacePreloader(world);
    this.spawn = null;
  }

  matches(system, body) {
    return this.system.id === system.id && this.body.id === body.id;
  }

  step(x, z, active = false) {
    // 从太空/大气层落地期间可以多用一点帧预算，尽快完成核心区网格。
    const deadline = performance.now() + 8;
    if (this.restore) {
      do {
        if (this.restore.next().done) this.restore = null;
      } while (this.restore && performance.now() < deadline);
      if (this.restore || performance.now() >= deadline) return;
    }
    if (!this.spawn) {
      this.spawn = this.world.findSpawn();
      return;
    }
    const budget = Math.max(0, deadline - performance.now());
    if (active) return this.world.update(x, z, this.preloader, budget);
    this.preloader.pruneSpeculative(x, z);
    return this.preloader.step(x, z, budget);
  }

  discard(retire) {
    this.restore?.return();
    this.preloader.cancel();
    retire(this.world);
  }
}
