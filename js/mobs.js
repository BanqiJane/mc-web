// ============================================================
// mobs.js — 生物系统：猪/羊/牛/鸡/鸭/鹅（被动游荡）+ 僵尸（夜晚追击）
// 盒体模型 + 走路/振翅动画 + 简易AI（游荡/逃跑/追击/攻击/低概率下蛋）
// ============================================================
import * as THREE from 'three';
import { BLOCK, BLOCKS } from './blocks.js';
import { aabbBlocked } from './shapes.js';
import { HEIGHT } from './terrain-common.js';
import {
  MOB_TYPES, PASSIVE_TYPES,
  initialPassiveCount, passiveCap, hostileCap, normalizeSpawnSettings,
  findSkySurfaceY, findSpawnGroundY, pickSpawnPosition,
  initialEggTimer, stepEggLay,
} from './mob-rules.js';

export { MOB_TYPES, PASSIVE_TYPES, initialPassiveCount, normalizeSpawnSettings };

const _red = new THREE.Color(1, 0.15, 0.15);
const _isSolid = (id) => Boolean(BLOCKS[id]?.solid);

// —— 头部正面贴图（眼睛/口鼻） ——
const _faceTex = new Map();
function faceTexture(typeName) {
  if (_faceTex.has(typeName)) return _faceTex.get(typeName);
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  const base = {
    pig: '#f0a5a2',
    sheep: '#d6cfc4',
    cow: '#5b4436',
    chicken: '#f4f2ec',
    duck: '#246b47',
    goose: '#fbfaf6',
    zombie: '#4a8a4a',
  }[typeName] || '#cccccc';
  g.fillStyle = base;
  g.fillRect(0, 0, 16, 16);
  const P = (x, y, col) => { g.fillStyle = col; g.fillRect(x, y, 1, 1); };
  if (typeName === 'pig') {
    P(3, 5, '#fff'); P(4, 5, '#1a1a2a'); P(11, 5, '#1a1a2a'); P(12, 5, '#fff');
    g.fillStyle = '#f7c4c2'; g.fillRect(5, 9, 6, 4); // 鼻子
    P(6, 10, '#a06060'); P(9, 10, '#a06060');
  } else if (typeName === 'sheep') {
    P(3, 6, '#fff'); P(4, 6, '#1a1a2a'); P(11, 6, '#1a1a2a'); P(12, 6, '#fff');
    P(7, 11, '#b0a89a'); P(8, 11, '#b0a89a');
  } else if (typeName === 'cow') {
    P(3, 5, '#fff'); P(4, 5, '#1a1a2a'); P(11, 5, '#1a1a2a'); P(12, 5, '#fff');
    g.fillStyle = '#d8c8c0'; g.fillRect(4, 9, 8, 5); // 口鼻
    P(6, 11, '#a08078'); P(9, 11, '#a08078');
  } else if (typeName === 'chicken') {
    P(2, 5, '#ffffff'); P(3, 5, '#181820'); P(3, 6, '#181820');
    P(13, 5, '#ffffff'); P(12, 5, '#181820'); P(12, 6, '#181820');
  } else if (typeName === 'duck') {
    P(2, 5, '#e8f4ec'); P(3, 5, '#121814'); P(3, 6, '#121814');
    P(13, 5, '#e8f4ec'); P(12, 5, '#121814'); P(12, 6, '#121814');
  } else if (typeName === 'goose') {
    P(2, 5, '#ffffff'); P(3, 5, '#1a1a24'); P(3, 6, '#1a1a24');
    P(13, 5, '#ffffff'); P(12, 5, '#1a1a24'); P(12, 6, '#1a1a24');
  } else { // zombie
    g.fillStyle = '#132a13';
    g.fillRect(3, 5, 3, 2); g.fillRect(10, 5, 3, 2); // 眼睛
    g.fillRect(5, 10, 6, 2); // 嘴
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  _faceTex.set(typeName, t);
  return t;
}

// —— 带面明暗的盒体（与方块一致的烘焙光照） ——
const FACE_SHADE = [0.65, 0.65, 1.0, 0.5, 0.82, 0.82]; // +x -x +y -y +z -z
function shadedBoxGeo(w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const col = new Float32Array(geo.attributes.position.count * 3);
  for (let f = 0; f < 6; f++)
    for (let v = 0; v < 4; v++) {
      const i = (f * 4 + v) * 3;
      col[i] = col[i + 1] = col[i + 2] = FACE_SHADE[f];
    }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// ============================================================
// 单个生物
// ============================================================
let MOB_SEQ = 1;

export class Mob {
  constructor(scene, world, typeName, x, y, z) {
    this.id = MOB_SEQ++;
    this.scene = scene;
    this.world = world;
    this.typeName = typeName;
    this.type = MOB_TYPES[typeName];
    this.pos = new THREE.Vector3(x, y, z);
    this.vel = new THREE.Vector3();
    this.yaw = Math.random() * Math.PI * 2;
    this.hp = this.type.hp;
    this.onGround = false;
    this.state = 'idle';
    this.timer = 1 + Math.random() * 2;
    this.walking = false;
    this.attackCd = 0;
    this.hurtCd = 0;
    this.flash = 0;
    this.fleeTimer = 0;
    this.burnTimer = 0;
    this.walkPhase = 0;
    this.flapPhase = Math.random() * Math.PI * 2;
    this.eggTimer = this.type.eggItem ? initialEggTimer() : 0;
    this.dead = false;
    this._build();
    this.applyLight(1);
  }

  _build() {
    const t = this.type;
    this.group = new THREE.Group();
    this.mats = [];
    this.legs = [];
    this.wings = [];
    const mkMat = (hex) => {
      const m = new THREE.MeshBasicMaterial({ vertexColors: true });
      m.userData.base = new THREE.Color(hex);
      this.mats.push(m);
      return m;
    };
    const mkFaceMat = () => {
      const m = new THREE.MeshBasicMaterial({ vertexColors: true, map: faceTexture(this.typeName) });
      m.userData.base = new THREE.Color(0xffffff);
      this.mats.push(m);
      return m;
    };
    const box = (w, h, d, mat, px2, py2, pz2) => {
      const mesh = new THREE.Mesh(shadedBoxGeo(w, h, d), mat);
      mesh.position.set(px2, py2, pz2);
      this.group.add(mesh);
      return mesh;
    };

    if (this.typeName === 'zombie') {
      const bodyM = mkMat(t.colors.body), headM = mkMat(t.colors.head), limbM = mkMat(t.colors.leg);
      box(0.5, 0.68, 0.28, bodyM, 0, 1.05, 0);
      const head = new THREE.Mesh(shadedBoxGeo(0.46, 0.46, 0.46),
        [headM, headM, headM, headM, mkFaceMat(), headM]);
      head.position.set(0, 1.62, 0);
      this.group.add(head);
      // 手臂（经典僵尸前伸）
      for (const sx of [-1, 1]) {
        const arm = new THREE.Mesh(shadedBoxGeo(0.18, 0.62, 0.18), limbM);
        arm.geometry.translate(0, -0.26, 0); // 铰链在肩部
        arm.position.set(sx * 0.34, 1.32, 0.05);
        arm.rotation.x = -1.4;
        this.group.add(arm);
      }
      // 腿
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(shadedBoxGeo(0.2, 0.72, 0.2), limbM);
        leg.geometry.translate(0, -0.36, 0);
        leg.position.set(sx * 0.13, 0.72, 0);
        this.group.add(leg);
        this.legs.push(leg);
      }
    } else if (t.bird) {
      // 禽类（鸡 / 鸭 / 鹅）：双足 + 双翼 + 喙与冠/颈细节
      const bodyM = mkMat(t.colors.body);
      const headM = mkMat(t.colors.head);
      const wingM = mkMat(t.colors.wing);
      const legM = mkMat(t.colors.leg);
      const beakM = mkMat(t.colors.beak);

      if (this.typeName === 'chicken') {
        const combM = mkMat(t.colors.comb);
        box(0.34, 0.28, 0.42, bodyM, 0, 0.34, 0);
        box(0.16, 0.14, 0.10, wingM, 0, 0.42, -0.24); // 尾羽
        const head = new THREE.Mesh(shadedBoxGeo(0.24, 0.26, 0.22),
          [headM, headM, headM, headM, mkFaceMat(), headM]);
        head.position.set(0, 0.52, 0.22);
        this.group.add(head);
        box(0.14, 0.08, 0.12, beakM, 0, 0.50, 0.38); // 尖喙
        box(0.06, 0.10, 0.16, combM, 0, 0.69, 0.22); // 红鸡冠
        box(0.08, 0.09, 0.08, combM, 0, 0.42, 0.34); // 红肉垂
        for (const sx of [-1, 1]) {
          const wing = new THREE.Mesh(shadedBoxGeo(0.06, 0.20, 0.30), wingM);
          wing.geometry.translate(sx * 0.03, -0.10, 0);
          wing.position.set(sx * 0.17, 0.46, 0);
          wing.userData.side = sx;
          this.group.add(wing);
          this.wings.push(wing);

          const leg = new THREE.Mesh(shadedBoxGeo(0.06, 0.20, 0.06), legM);
          leg.geometry.translate(0, -0.10, 0);
          leg.position.set(sx * 0.09, 0.20, -0.02);
          const foot = new THREE.Mesh(shadedBoxGeo(0.10, 0.03, 0.12), legM);
          foot.position.set(0, -0.19, 0.02);
          leg.add(foot);
          this.group.add(leg);
          this.legs.push(leg);
        }
      } else if (this.typeName === 'duck') {
        const ringM = mkMat(t.colors.ring);
        box(0.38, 0.27, 0.50, bodyM, 0, 0.32, -0.02);
        box(0.20, 0.12, 0.14, wingM, 0, 0.40, -0.30); // 翘尾
        box(0.24, 0.07, 0.22, ringM, 0, 0.46, 0.20);  // 绿头鸭白颈环
        const head = new THREE.Mesh(shadedBoxGeo(0.25, 0.24, 0.24),
          [headM, headM, headM, headM, mkFaceMat(), headM]);
        head.position.set(0, 0.57, 0.21);
        this.group.add(head);
        box(0.19, 0.06, 0.18, beakM, 0, 0.53, 0.40); // 扁平鸭嘴
        for (const sx of [-1, 1]) {
          const wing = new THREE.Mesh(shadedBoxGeo(0.06, 0.19, 0.36), wingM);
          wing.geometry.translate(sx * 0.03, -0.095, 0);
          wing.position.set(sx * 0.19, 0.43, -0.02);
          wing.userData.side = sx;
          this.group.add(wing);
          this.wings.push(wing);

          const leg = new THREE.Mesh(shadedBoxGeo(0.07, 0.20, 0.07), legM);
          leg.geometry.translate(0, -0.10, 0);
          leg.position.set(sx * 0.11, 0.20, -0.03);
          const webbed = new THREE.Mesh(shadedBoxGeo(0.12, 0.03, 0.15), legM);
          webbed.position.set(0, -0.19, 0.03);
          leg.add(webbed);
          this.group.add(leg);
          this.legs.push(leg);
        }
      } else { // goose
        const knobM = mkMat(t.colors.knob);
        box(0.44, 0.34, 0.58, bodyM, 0, 0.43, -0.02);
        box(0.24, 0.15, 0.14, wingM, 0, 0.52, -0.35); // 鹅尾
        box(0.16, 0.30, 0.16, bodyM, 0, 0.68, 0.20);  // 修长鹅颈
        const head = new THREE.Mesh(shadedBoxGeo(0.24, 0.22, 0.24),
          [headM, headM, headM, headM, mkFaceMat(), headM]);
        head.position.set(0, 0.87, 0.23);
        this.group.add(head);
        box(0.16, 0.08, 0.18, beakM, 0, 0.84, 0.42); // 橙喙
        box(0.10, 0.09, 0.08, knobM, 0, 0.91, 0.36); // 鹅额瘤
        for (const sx of [-1, 1]) {
          const wing = new THREE.Mesh(shadedBoxGeo(0.07, 0.24, 0.42), wingM);
          wing.geometry.translate(sx * 0.035, -0.12, 0);
          wing.position.set(sx * 0.22, 0.57, -0.02);
          wing.userData.side = sx;
          this.group.add(wing);
          this.wings.push(wing);

          const leg = new THREE.Mesh(shadedBoxGeo(0.08, 0.28, 0.08), legM);
          leg.geometry.translate(0, -0.14, 0);
          leg.position.set(sx * 0.12, 0.28, -0.02);
          const webbed = new THREE.Mesh(shadedBoxGeo(0.14, 0.03, 0.17), legM);
          webbed.position.set(0, -0.27, 0.03);
          leg.add(webbed);
          this.group.add(leg);
          this.legs.push(leg);
        }
      }
    } else {
      // 四足动物
      const legH = this.typeName === 'pig' ? 0.34 : 0.5;
      const bodyM = mkMat(t.colors.body), headM = mkMat(t.colors.head), legM = mkMat(t.colors.leg);
      const bodyY = legH + (this.typeName === 'pig' ? 0.24 : 0.3);
      box(0.62, this.typeName === 'pig' ? 0.48 : 0.62, 0.98, bodyM, 0, bodyY, 0);
      const hs = this.typeName === 'pig' ? 0.52 : 0.46;
      const head = new THREE.Mesh(shadedBoxGeo(hs, hs, hs),
        [headM, headM, headM, headM, mkFaceMat(), headM]);
      head.position.set(0, bodyY + (this.typeName === 'pig' ? 0.06 : 0.22), 0.62);
      this.group.add(head);
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          const leg = new THREE.Mesh(shadedBoxGeo(0.18, legH, 0.18), legM);
          leg.geometry.translate(0, -legH / 2, 0); // 铰链在髋部
          leg.position.set(sx * 0.2, legH, sz * 0.32);
          this.group.add(leg);
          this.legs.push(leg);
        }
    }
    this.group.position.copy(this.pos);
    this.scene.add(this.group);
  }

  /** 材质着色：基础色 × 昼夜亮度 + 受击红闪 */
  applyLight(light) {
    for (const m of this.mats) {
      m.color.copy(m.userData.base).multiplyScalar(light);
      if (this.flash > 0) m.color.lerp(_red, this.flash * 0.7);
    }
  }

  _collides(px, py, pz) {
    const w2 = this.type.w / 2;
    return aabbBlocked(this.world,
      px - w2, py, pz - w2,
      px + w2, py + this.type.h, pz + w2);
  }

  _step(dt) {
    const footBlock = this.world.getBlock(
      Math.floor(this.pos.x), Math.floor(this.pos.y + 0.1), Math.floor(this.pos.z)
    );
    const inWater = footBlock === BLOCK.WATER;
    const inLava = footBlock === BLOCK.LAVA;
    if (inWater) {
      this.vel.y += 26 * dt; // 浮力（漂浮在水面）
      if (this.vel.y > 2.2) this.vel.y = 2.2;
      this.vel.x *= 0.9; this.vel.z *= 0.9;
      // 爬岸助力：贴墙给跳跃冲量（不受浮力限速，否则掉进水塘爬不上岸）
      if (this._hitWall) this.vel.y = 9;
    } else if (inLava) {
      this.vel.y += 18 * dt;
      if (this.vel.y > 1.6) this.vel.y = 1.6;
      if (this.vel.y < -2.0) this.vel.y = -2.0;
      this.vel.x *= 0.78; this.vel.z *= 0.78;
      if (this._hitWall) this.vel.y = 7.5;
      this.lavaTimer = (this.lavaTimer || 0) + dt;
      if (this.lavaTimer >= 0.5) {
        this.lavaTimer = 0;
        this.hurt(4, null);
      }
    } else {
      this.lavaTimer = 0;
      this.vel.y -= 30 * dt;
      if (this.type.bird && this.vel.y < -3.8) this.vel.y = -3.8; // 禽类拍翅缓降
      if (this.vel.y < -40) this.vel.y = -40;
    }
    let blocked = false;
    let o = this.pos.x;
    this.pos.x += this.vel.x * dt;
    if (this._collides(this.pos.x, this.pos.y, this.pos.z)) { this.pos.x = o; this.vel.x = 0; blocked = true; }
    o = this.pos.z;
    this.pos.z += this.vel.z * dt;
    if (this._collides(this.pos.x, this.pos.y, this.pos.z)) { this.pos.z = o; this.vel.z = 0; blocked = true; }
    this._hitWall = blocked; // 供下一子步的爬岸助力判定
    this.onGround = false;
    o = this.pos.y;
    this.pos.y += this.vel.y * dt;
    if (this._collides(this.pos.x, this.pos.y, this.pos.z)) {
      if (this.vel.y < 0) this.onGround = true;
      this.pos.y = o;
      this.vel.y = 0;
    }
      // 被墙挡住且在地面 → 自动跳一格
    if (blocked && this.onGround && !inWater && !inLava) this.vel.y = 8.2;
    if (this.pos.y < -10) this.hp = 0; // 掉出世界
  }

  _think(dt, player) {
    // 创造 / 旁观模式不会被敌对生物当作目标（原版）
    if (this.type.hostile && player.gamemode !== 'creative' && player.gamemode !== 'spectator') {
      const dx = player.pos.x - this.pos.x;
      const dy = player.pos.y - this.pos.y;
      const dz = player.pos.z - this.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (player.hp > 0 && dist < 18) {
        this.yaw = Math.atan2(dx, dz); // 面向玩家
        this.walking = dist > 1.1;
        if (dist < 1.6 && this.attackCd <= 0 && Math.abs(dy) < 2) {
          this.attackCd = 1.1;
          player.damage(3, this.pos);
        }
        return;
      }
    }
    // 被打后逃跑
    if (this.fleeTimer > 0) {
      this.fleeTimer -= dt;
      this.walking = true;
      return; // 逃跑方向已在 hurt() 中设置
    }
    // 游荡状态机
    this.timer -= dt;
    if (this.timer <= 0) {
      if (this.state === 'idle') {
        this.state = 'walk';
        this.timer = 1.5 + Math.random() * 3;
        this.yaw = Math.random() * Math.PI * 2;
      } else {
        this.state = 'idle';
        this.timer = 1 + Math.random() * 3;
      }
    }
    this.walking = this.state === 'walk';
  }

  update(dt, player, light) {
    const image = this.world.nearestSurfacePoint(this.pos.x, this.pos.z, player.pos.x, player.pos.z);
    this.pos.x = image.x;
    this.pos.z = image.z;
    if (image.flipZ) {
      this.vel.z *= -1;
      this.yaw = Math.PI - this.yaw;
      this.group.scale.x *= -1;
    }
    this.attackCd -= dt;
    this.hurtCd -= dt;
    this.flash = Math.max(0, this.flash - dt * 3);
    this._think(dt, player);

    const speed = this.fleeTimer > 0 ? this.type.speed * 1.8 : this.type.speed;
    const tx = this.walking ? Math.sin(this.yaw) * speed : 0;
    const tz = this.walking ? Math.cos(this.yaw) * speed : 0;
    const a = 1 - Math.exp(-8 * dt);
    this.vel.x += (tx - this.vel.x) * a;
    this.vel.z += (tz - this.vel.z) * a;

    let rem = Math.min(dt, 0.1);
    while (rem > 1e-5) {
      const h = Math.min(rem, 1 / 120);
      this._step(h);
      rem -= h;
    }

    // 走路腿部动画
    const moving = Math.hypot(this.vel.x, this.vel.z) > 0.2;
    this.walkPhase += dt * (moving ? (this.type.bird ? 10 : 7) : 0);
    for (let i = 0; i < this.legs.length; i++) {
      const ph = this.legs.length === 2 ? (i % 2) * Math.PI : ((i === 0 || i === 3) ? 0 : Math.PI);
      this.legs[i].rotation.x = moving ? Math.sin(this.walkPhase + ph) * 0.55 : 0;
    }
    // 禽类翅膀扇动（腾空或受惊逃跑时快速扑翼，平时行走轻微摆动）
    if (this.wings.length) {
      let flap = 0;
      if (!this.onGround || this.fleeTimer > 0) {
        this.flapPhase += dt * 18;
        flap = 0.35 + Math.abs(Math.sin(this.flapPhase)) * 0.75;
      } else if (moving) {
        flap = Math.abs(Math.sin(this.walkPhase)) * 0.16;
      }
      for (const w of this.wings) w.rotation.z = w.userData.side * flap;
    }

    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    this.applyLight(light);
  }

  /** 受击：伤害 + 击退 + 受击红闪；被动生物逃跑 */
  hurt(dmg, fromPos) {
    if (this.dead || this.hurtCd > 0) return false;
    this.hp -= dmg;
    this.hurtCd = 0.35;
    this.flash = 1;
    if (fromPos) {
      const source = this.world.nearestSurfacePoint(fromPos.x, fromPos.z, this.pos.x, this.pos.z);
      const dx = this.pos.x - source.x, dz = this.pos.z - source.z;
      const len = Math.hypot(dx, dz) || 1;
      this.vel.x += (dx / len) * 6;
      this.vel.z += (dz / len) * 6;
      this.vel.y = Math.max(this.vel.y, 4.5);
      if (!this.type.hostile) {
        this.fleeTimer = 2.5;
        this.yaw = Math.atan2(dx, dz); // 朝远离攻击者方向逃跑
      }
    }
    if (this.hp <= 0) this.dead = true;
    return true;
  }

  dispose() {
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const m of this.mats) m.dispose();
    this.scene.remove(this.group);
  }
}

// ============================================================
// 生物管理器：生成 / 更新 / 拾取攻击射线
// ============================================================
export class Mobs {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.list = [];
    this.onDrops = null; // (id, count, x, y, z)
    this.spawnTimer = 0;
    this.passiveSpawning = true; // 是否生成中立/被动生物（Esc 菜单可关）
    this.hostileSpawning = true; // 是否生成敌对生物（Esc 菜单可关）
  }

  get count() { return this.list.length; }

  spawn(typeName, x, y, z) {
    const m = new Mob(this.scene, this.world, typeName, x, y, z);
    this.list.push(m);
    return m;
  }

  /** 立即清除全部生物（不产生掉落） */
  clear() {
    for (const m of this.list) m.dispose();
    this.list.length = 0;
    this.spawnTimer = 0;
  }

  /** 按类别立即清除现有生物（关闭对应生成开关时调用，不产生掉落） */
  clearByKind({ passive = false, hostile = false } = {}) {
    if (!passive && !hostile) return;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i];
      if ((m.type.hostile && hostile) || (!m.type.hostile && passive)) {
        m.dispose();
        this.list.splice(i, 1);
      }
    }
  }

  /** 天空直射地表 Y（包含树冠遮阳）；列中有水/岩浆返回 null */
  surfaceY(x, z) {
    return findSkySurfaceY(
      (bx, by, bz) => this.world.getBlock(bx, by, bz),
      _isSolid,
      x,
      z,
    );
  }

  /** 可站立地面 Y（跳过树叶/树干，确认头顶空间畅通）；列中有水/岩浆返回 null */
  groundY(x, z) {
    return findSpawnGroundY(
      (bx, by, bz) => this.world.getBlock(bx, by, bz),
      _isSolid,
      x,
      z,
    );
  }

  _mobCollidesAt(typeName, px, py, pz) {
    const t = MOB_TYPES[typeName];
    const w2 = t.w / 2;
    return aabbBlocked(this.world, px - w2, py, pz - w2, px + w2, py + t.h, pz + w2);
  }

  _findSpawnPos(player, rMin, rMax, typeName, requireGrass, maxTries = 8) {
    return pickSpawnPosition({
      playerPos: player.pos,
      rMin,
      rMax,
      getBlock: (bx, by, bz) => this.world.getBlock(bx, by, bz),
      isSolid: _isSolid,
      requireGrass,
      collides: (px, py, pz) => this._mobCollidesAt(typeName, px, py, pz),
      maxTries,
    });
  }

  initialSpawn(player, attempts = initialPassiveCount(this.world.planet.faunaDensity)) {
    if (this.passiveSpawning === false || !this.world.planet.faunaDensity || attempts <= 0) return 0;
    const requireGrass = this.world.planet.type === 'life';
    let spawned = 0;
    for (let i = 0; i < attempts; i++) {
      const typeName = PASSIVE_TYPES[(Math.random() * PASSIVE_TYPES.length) | 0];
      const p = this._findSpawnPos(player, 8, 40, typeName, requireGrass, 8);
      if (!p) continue;
      this.spawn(typeName, p.x, p.y, p.z);
      spawned++;
    }
    return spawned;
  }

  update(dt, player, isNight, light) {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 1.5;
      this._trySpawn(player, isNight);
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i];
      // 白天僵尸暴露在地表则燃烧（树荫下可避光）
      if (m.typeName === 'zombie' && !isNight) {
        m.burnTimer += dt;
        if (m.burnTimer > 1) {
          m.burnTimer = 0;
          if (m.pos.y >= (this.surfaceY(m.pos.x, m.pos.z) ?? HEIGHT) - 1.5) m.hurt(4, null);
        }
      }
      if (!m.dead) {
        m.update(dt, player, light);
        const eggId = stepEggLay(m, dt);
        if (eggId && this.onDrops) {
          this.onDrops(eggId, 1, m.pos.x, m.pos.y + 0.25, m.pos.z);
        }
      }
      const distP = Math.hypot(player.pos.x - m.pos.x, player.pos.z - m.pos.z);
      if (m.dead || distP > 80) {
        if (m.dead && this.onDrops) {
          for (const [id, lo, hi] of m.type.drops) {
            const n = lo + Math.floor(Math.random() * (hi - lo + 1));
            if (n > 0) this.onDrops(id, n, m.pos.x, m.pos.y + 0.4, m.pos.z);
          }
        }
        m.dispose();
        this.list.splice(i, 1);
      }
    }
  }

  _trySpawn(player, isNight) {
    const density = this.world.planet.faunaDensity;
    if (!density) return;
    const passives = this.list.filter((m) => !m.type.hostile).length;
    const hostiles = this.list.filter((m) => m.type.hostile).length;
    if (isNight && this.hostileSpawning !== false && hostiles < hostileCap(density) && Math.random() < 0.65) {
      const p = this._findSpawnPos(player, 16, 44, 'zombie', false, 6);
      if (p) this.spawn('zombie', p.x, p.y, p.z);
    }
    if (!isNight && this.passiveSpawning !== false && passives < passiveCap(density) && Math.random() < 0.55) {
      const typeName = PASSIVE_TYPES[(Math.random() * PASSIVE_TYPES.length) | 0];
      const p = this._findSpawnPos(player, 18, 48, typeName, true, 8);
      if (p) this.spawn(typeName, p.x, p.y, p.z);
    }
  }

  /** 攻击射线：返回视线内最近的生物（被方块挡住则无效） */
  raycast(origin, dir, maxDist) {
    const blockDist = this._blockRayDist(origin, dir, maxDist);
    let best = null;
    for (const m of this.list) {
      if (m.dead) continue;
      const center = this.world.nearestSurfacePoint(m.pos.x, m.pos.z, origin.x, origin.z);
      const hit = rayAABB(origin, dir, m, center, Math.min(maxDist, blockDist));
      if (hit && (!best || hit.dist < best.dist)) best = hit;
    }
    return best;
  }

  /** 简化体素 DDA：视线到首个实体方块的距离 */
  _blockRayDist(origin, dir, maxDist) {
    let ix = Math.floor(origin.x), iy = Math.floor(origin.y), iz = Math.floor(origin.z);
    const sx = dir.x >= 0 ? 1 : -1, sy = dir.y >= 0 ? 1 : -1, sz = dir.z >= 0 ? 1 : -1;
    const tdx = Math.abs(1 / dir.x), tdy = Math.abs(1 / dir.y), tdz = Math.abs(1 / dir.z);
    let tmx = dir.x !== 0 ? (sx > 0 ? ix + 1 - origin.x : origin.x - ix) * tdx : Infinity;
    let tmy = dir.y !== 0 ? (sy > 0 ? iy + 1 - origin.y : origin.y - iy) * tdy : Infinity;
    let tmz = dir.z !== 0 ? (sz > 0 ? iz + 1 - origin.z : origin.z - iz) * tdz : Infinity;
    let t = 0;
    for (let i = 0; i < 80; i++) {
      if (tmx <= tmy && tmx <= tmz) { t = tmx; tmx += tdx; ix += sx; }
      else if (tmy <= tmz) { t = tmy; tmy += tdy; iy += sy; }
      else { t = tmz; tmz += tdz; iz += sz; }
      if (t > maxDist) return maxDist;
      const id = this.world.getBlock(ix, iy, iz);
      if (id !== BLOCK.AIR && id !== BLOCK.WATER && id !== BLOCK.LAVA) return t;
    }
    return maxDist;
  }
}

/** 射线与生物 AABB 求交 */
function rayAABB(origin, dir, m, center, maxDist) {
  const w2 = m.type.w / 2;
  const min = [center.x - w2, m.pos.y, center.z - w2];
  const max = [center.x + w2, m.pos.y + m.type.h, center.z + w2];
  const o = [origin.x, origin.y, origin.z];
  const d = [dir.x, dir.y, dir.z];
  let tmin = 0, tmax = maxDist;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < min[i] || o[i] > max[i]) return null;
    } else {
      let t1 = (min[i] - o[i]) / d[i], t2 = (max[i] - o[i]) / d[i];
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return { mob: m, dist: tmin };
}
