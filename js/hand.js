// ============================================================
// hand.js — 第一人称手臂 / 手持物品 / 挥动与使用动画
// 独立场景叠加渲染：先渲染世界并清深度，再画第一人称模型，避免插进墙里。
// ============================================================
import * as THREE from 'three';
import {
  BLOCKS, ITEMS, TILE, COLS, atlasCanvas, getItemIcon,
} from './blocks.js';

const TIER_COLOR = { 1: 0x9a7443, 2: 0x9c9c9c, 3: 0xd8d8d8, 4: 0x57e2d6 };
const HANDLE = 0x7a5a33;

// 图集贴图按 tile 缓存（不要随物品切换反复创建 GPU 纹理）
function noiseTexture(r, g, b, seed, amp = 5) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 16;
  const c = cv.getContext('2d');
  let s = seed | 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 8) & 255) / 255;
  };
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const n = (rnd() - 0.5) * amp * 2;
      c.fillStyle = `rgb(${r + n | 0},${g + n | 0},${b + n | 0})`;
      c.fillRect(x, y, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  return tex;
}
const SKIN_TEX = noiseTexture(216, 160, 106, 1701, 6);
const SLEEVE_TEX = noiseTexture(58, 110, 165, 2701, 7);
const _skinMat = new THREE.MeshLambertMaterial({ map: SKIN_TEX });
const _sleeveMat = new THREE.MeshLambertMaterial({ map: SLEEVE_TEX });

const _tileTex = new Map();
function tileTexture(ti) {
  if (ti === undefined || ti === null) return null;
  if (_tileTex.has(ti)) return _tileTex.get(ti);
  const cv = document.createElement('canvas');
  cv.width = cv.height = TILE;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  c.drawImage(
    atlasCanvas,
    (ti % COLS) * TILE, ((ti / COLS) | 0) * TILE, TILE, TILE,
    0, 0, TILE, TILE,
  );
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  _tileTex.set(ti, tex);
  return tex;
}

function part(w, h, d, color) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshLambertMaterial({ color }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

function clearGroup(group) {
  for (let i = group.children.length - 1; i >= 0; i--) {
    const obj = group.children[i];
    obj.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) {
          for (const m of o.material) {
            if (m.map && !m.map.userData?.shared) m.map.dispose();
            m.dispose();
          }
        } else {
          if (o.material.map && !o.material.map.userData?.shared) o.material.map.dispose();
          o.material.dispose();
        }
      }
    });
    group.remove(obj);
  }
}

export class Hand {
  constructor(camera, renderer) {
    this.camera = camera;
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.root.frustumCulled = false;
    this.scene.add(this.root);

    // 光照随相机走，保证无论走到哪里手臂明暗一致
    this.ambient = new THREE.AmbientLight(0xffffff, 0.8);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x6a5544, 0.55);
    this.scene.add(this.ambient, this.hemi);
    this.dir = new THREE.DirectionalLight(0xffffff, 0.85);
    this.dir.position.set(0.5, 1, 0.7);
    this.root.add(this.dir);
    const target = new THREE.Object3D();
    target.position.set(0, 0, -1);
    this.root.add(target);
    this.dir.target = target;

    this.rig = new THREE.Group();
    this.basePos = new THREE.Vector3(0.43, -0.31, -0.12);
    this.baseRot = new THREE.Euler(-0.06, 0.3, 0.08);
    this.rig.position.copy(this.basePos);
    this.rig.rotation.copy(this.baseRot);
    this.rig.frustumCulled = false;
    this.root.add(this.rig);

    // 手臂：袖子、前臂、拳头、拇指
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.155, 0.3), _sleeveMat);
    sleeve.position.set(0, 0, -0.12);
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.06), _sleeveMat);
    cuff.position.set(0, 0, -0.28);
    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.135, 0.48), _skinMat);
    forearm.position.set(0, 0, -0.38);
    const fist = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.165, 0.18), _skinMat);
    fist.position.set(0, 0.005, -0.62);
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.075, 0.12), _skinMat);
    thumb.position.set(0.085, 0.04, -0.6);
    for (const m of [sleeve, cuff, forearm, fist, thumb]) m.frustumCulled = false;
    this.rig.add(sleeve, cuff, forearm, fist, thumb);

    this.itemRoot = new THREE.Group();
    this.itemRoot.position.set(0, 0.02, -0.66);
    this.itemRoot.rotation.set(-0.08, 0.2, -0.42);
    this.itemRoot.frustumCulled = false;
    this.rig.add(this.itemRoot);

    this.visible = true;
    this.itemId = null;
    this.bob = 0;
    this.equipTime = 0;
    this.swinging = null;
    this.using = null;
    this._swingCd = 0;
    this._useCd = 0;
    this._prevR = false;
    this._setLamp(1);
  }

  setVisible(v) {
    this.visible = !!v;
  }

  setItem(id = null) {
    id = Number.isFinite(id) && id !== 0 ? id : null;
    if (id === this.itemId) return;
    this.itemId = id;
    this.equipTime = 0.22;
    clearGroup(this.itemRoot);
    if (id === null) return;
    if (id < 100) {
      const block = this._makeBlock(id);
      if (block) this.itemRoot.add(block);
    } else {
      const item = ITEMS[id];
      if (item && item.tool) this.itemRoot.add(this._makeTool(id, item));
      else this.itemRoot.add(this._makeIcon(id));
    }
  }

  _setLamp(level) {
    this.ambient.intensity = 0.35 + 0.65 * level;
    this.hemi.intensity = 0.25 + 0.45 * level;
    this.dir.intensity = 0.35 + 0.7 * level;
  }

  _makeBlock(id) {
    const def = BLOCKS[id];
    if (!def || !def.tiles) return null;
    const sideTi = def.tiles.side ?? def.tiles.top;
    const topTi = def.tiles.top ?? sideTi;
    const botTi = def.tiles.bottom ?? topTi;
    const side = new THREE.MeshLambertMaterial({ map: tileTexture(sideTi) });
    const top = new THREE.MeshLambertMaterial({ map: tileTexture(topTi) });
    const bottom = new THREE.MeshLambertMaterial({ map: tileTexture(botTi) });
    // BoxGeometry 材质顺序：+X, -X, +Y, -Y, +Z, -Z
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.24, 0.24),
      [side, side, top, bottom, side, side],
    );
    mesh.position.set(0, 0.04, -0.03);
    mesh.rotation.set(0.08, 0.35, 0.08);
    mesh.frustumCulled = false;
    return mesh;
  }

  _makeTool(id, item) {
    const g = new THREE.Group();
    g.frustumCulled = false;
    const col = TIER_COLOR[item.tier] ?? 0x9c9c9c;
    const handle = part(0.035, 0.32, 0.035, HANDLE);
    handle.position.y = 0.11;
    g.add(handle);

    if (item.tool === 'pickaxe') {
      const head = part(0.2, 0.045, 0.045, col);
      head.position.y = 0.27;
      g.add(head);
      for (const s of [-1, 1]) {
        const tip = part(0.07, 0.035, 0.04, col);
        tip.position.set(0.105 * s, 0.262, 0);
        tip.rotation.z = -0.5 * s;
        g.add(tip);
      }
    } else if (item.tool === 'axe') {
      const head = part(0.11, 0.11, 0.055, col);
      head.position.set(0.06, 0.25, 0);
      g.add(head);
      const blade = part(0.04, 0.13, 0.045, col);
      blade.position.set(0.115, 0.235, 0);
      g.add(blade);
    } else if (item.tool === 'shovel') {
      const head = part(0.1, 0.13, 0.035, col);
      head.position.y = 0.295;
      g.add(head);
    } else if (item.tool === 'sword') {
      handle.geometry.dispose();
      handle.geometry = new THREE.BoxGeometry(0.035, 0.16, 0.035);
      handle.position.y = 0.02;
      const guard = part(0.145, 0.03, 0.04, 0x8a6a3f);
      guard.position.y = 0.12;
      const blade = part(0.055, 0.29, 0.026, col);
      blade.position.y = 0.275;
      const tip = part(0.03, 0.035, 0.026, col);
      tip.position.y = 0.427;
      g.add(guard, blade, tip);
    } else if (item.tool === 'hoe') {
      const head = part(0.16, 0.035, 0.035, col);
      head.position.set(0.045, 0.27, 0);
      const tooth = part(0.035, 0.07, 0.035, col);
      tooth.position.set(0.115, 0.25, 0);
      g.add(head, tooth);
    } else {
      // 未覆盖的工具类型：至少给一个短刃
      const head = part(0.11, 0.1, 0.04, col);
      head.position.y = 0.27;
      g.add(head);
    }
    g.rotation.set(-0.05, 0.1, -0.12);
    return g;
  }

  _makeIcon(id) {
    const cv = getItemIcon(id);
    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshLambertMaterial({
      map: tex, transparent: true, alphaTest: 0.08,
      side: THREE.DoubleSide, depthWrite: true,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.25), mat);
    mesh.position.set(0, 0.1, -0.02);
    mesh.frustumCulled = false;
    return mesh;
  }

  startSwing(dur = 0.3) {
    this.swinging = { t: 0, dur };
  }

  startUse(dur = 0.24) {
    this.using = { t: 0, dur };
  }

  update(dt, player, world, worldLight = 1) {
    if (!this.visible || !player) return;

    // 光照：取玩家眼睛所在格，火把附近会照亮手臂
    if (world) {
      const p = this.camera.position;
      let level = 1;
      const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
      const sky = world.getSkyLight(bx, by, bz) / 15;
      const blk = world.getBlockLight(bx, by, bz) / 15;
      level = Math.max(0.18, Math.min(1, Math.max(sky * worldLight, blk)));
      this._setLamp(level);
    }

    // 左键连续挥动 / 右键使用（每按一次也立即触发）
    this._swingCd = Math.max(0, this._swingCd - dt);
    this._useCd = Math.max(0, this._useCd - dt);
    if (player.mouseL && this._swingCd <= 0) {
      this.startSwing(0.3);
      this._swingCd = 0.28;
    }
    if (player.mouseR) {
      if (!this._prevR || this._useCd <= 0) {
        this.startUse(0.24);
        this._useCd = 0.26;
      }
    }
    this._prevR = player.mouseR;

    if (this.swinging) {
      this.swinging.t += dt;
      if (this.swinging.t >= this.swinging.dur) this.swinging = null;
    }
    if (this.using) {
      this.using.t += dt;
      if (this.using.t >= this.using.dur) this.using = null;
    }
    this.equipTime = Math.max(0, this.equipTime - dt);

    const speed = Math.hypot(player.vel.x, player.vel.z);
    if (player.onGround && speed > 0.7 && !player.vehicle) {
      this.bob += dt * Math.min(7, speed) * 2.3;
    }
    const bob = Math.sin(this.bob) * 0.014 * Math.min(1, speed / 3);
    const sway = Math.cos(this.bob * 0.5) * 0.009 * Math.min(1, speed / 3);
    const idle = Math.sin(performance.now() * 0.0018) * 0.0035;

    const sw = this.swinging
      ? Math.sin((this.swinging.t / this.swinging.dur) * Math.PI) : 0;
    const use = this.using
      ? Math.sin((this.using.t / this.using.dur) * Math.PI) : 0;
    const equip = this.equipTime > 0 ? this.equipTime / 0.22 : 0;

    this.rig.position.set(
      this.basePos.x + sway + sw * 0.035,
      this.basePos.y + bob + idle - sw * 0.13 - equip * 0.2,
      this.basePos.z - sw * 0.04 - use * 0.05,
    );
    this.rig.rotation.set(
      this.baseRot.x + sw * 0.62 + use * 0.22,
      this.baseRot.y - sw * 0.08,
      this.baseRot.z - sw * 0.22,
    );
    this.itemRoot.rotation.z = -0.42 + sw * 0.18 + use * 0.08;
  }

  render() {
    if (!this.visible) return;
    this.root.position.copy(this.camera.position);
    this.root.quaternion.copy(this.camera.quaternion);
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
    this.renderer.autoClear = true;
  }
}
