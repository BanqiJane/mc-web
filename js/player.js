// ============================================================
// player.js — 玩家：第一人称控制、AABB 物理、挖掘/放置
// ============================================================
import * as THREE from 'three';
import { isSaplingBlock, isTreeSoilBlock } from './block-ids.js';
import { BLOCK, BLOCKS, ITEMS, ITEM, itemStack } from './blocks.js';
import { aabbBlocked, blockIntersectsAABB, snowLayerCount } from './shapes.js';
import { isWaterReplaceable, waterHeightAt, lavaHeightAt, waterCurrent, lavaCurrent } from './water.js';
import { HEIGHT } from './terrain-common.js';
import {
  ATMOSPHERIC_CLIMB_SPEED, ATMOSPHERIC_FLIGHT_SPEED, HANDOFF_ALTITUDE,
  ROLL_LEVEL_ALTITUDE, SURFACE_EYE, smoothBand, surfaceFlightSpeedFactor,
} from './planet-frame.js';
import {
  THIRD_PERSON_DISTANCE, lookVector, nextPerspective, perspectiveOffset,
  perspectiveRotation, unobstructedDistance,
} from './perspective.js';

const GRAVITY = 30;      // 重力加速度
const JUMP_V = 8.5;      // 起跳初速度（≈1.2格）
const WALK = 4.5;        // 行走速度
const FLY_SPEED = 12;    // 飞行速度
const FLY_VSPEED = 10;   // 飞行垂直速度
const REACH = 5;         // 交互距离（格）
const HALF_W = 0.3;      // 玩家碰撞盒半宽
const P_HEIGHT = 1.8;    // 玩家身高
const EYE = SURFACE_EYE;
const CAMERA_RADIUS = 0.16; // 第三人称相机避免贴墙/穿墙的包围盒半径
const ACT_CD = 220;      // 挖掘/放置连发间隔 ms
// 工具速度倍率（徒手/木/石/铁/钻）与方块材质适配
const TOOL_SPEED = [1, 2, 4, 6, 8];
const TOOL_FOR = { stone: 'pickaxe', wood: 'axe', dirt: 'shovel' };

const _dir = new THREE.Vector3();

/** 玩家水平朝向 → 0 北 / 1 东 / 2 南 / 3 西 */
function facingFromYaw(yaw) {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  if (Math.abs(fx) > Math.abs(fz)) return fx > 0 ? 1 : 3;
  return fz > 0 ? 2 : 0;
}

export class Player {
  constructor(camera, world, spawn) {
    this.camera = camera;
    this.world = world;
    this.pos = spawn.clone();
    this.spawn = spawn.clone();
    this.vel = new THREE.Vector3();
    this.yaw = Math.PI * 0.75;
    this.pitch = -0.05;
    this.roll = 0;          // 玩家视角横滚（高空地表倾斜），与相机在正面视角下的横滚区分
    this.surfaceRoll = null;
    this.perspective = 'first'; // first | thirdBack | thirdFront（F5 循环）
    this.cameraDistance = 0;    // 第三人称相机实际距离（被方块遮挡时缩短）
    this.eyePosition = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._cameraOffset = new THREE.Vector3();
    this.sensitivity = 1;   // 鼠标灵敏度倍率（Esc 菜单可调）
    this.fly = false;
    this.inSpace = false;
    this.autoLand = false;
    this.gamemode = 'survival'; // survival | creative | spectator
    this.onGround = false;
    this.slotIndex = 0;

    this.keys = Object.create(null);
    this.mouseL = false;
    this.mouseR = false;
    // 输入总开关：指针锁定模式或自由光标模式下开启
    this.enabled = false;
    this.inventory = null;   // 物品栏（放置时消耗）
    this.onBreak = null;     // 挖掘完成回调 (x, y, z, id)
    this.onUse = null;       // 右键使用方块回调 (target)，返回 true 表示已消费本次右键
    this.onPlaced = null;    // 放置方块回调 (x, y, z, id, meta)
    this.onRightClick = null; // 右键钩子（船等实体交互），返回 true 表示已消费
    this.onLeftClick = null;  // 左键钩子（攻击实体），返回 true 表示已消费
    this.onVehicleTick = null; // 骑乘更新钩子（船），返回 true 表示本帧由载具接管
    this.vehicle = null;      // 当前骑乘的载具
    this.mining = null;      // 当前挖掘进度 { x, y, z, progress }
    this._lastPlace = -1e9;
    this._lastPunch = -1e9;
    this._lastBreak = -1e9;  // 创造模式瞬间破坏节流
    this._lastSpace = -1e9;  // 创造模式双击空格切换飞行
    // 生命与战斗
    this.hp = 20;
    this.invuln = 0;
    this.regenTimer = 0;
    this.airMax = 15;        // 原版水下呼吸 15 秒
    this.air = this.airMax;
    this.drownTimer = 0;
    this.eyeInWater = false;
    this.eyeInLava = false;
    this.lavaDmgTimer = 0;
    this.fireTimer = 0;
    this.fireTick = 0;
    this.mobs = null;        // 生物管理器（攻击判定）
    this.onHpChange = null;
    this.onDamaged = null;
    this.onDeath = null;

    camera.rotation.order = 'YXZ';
    this.syncCamera();

    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup', (e) => this._key(e, false));
    window.addEventListener('blur', () => this.clearInput());
    document.addEventListener('mousemove', (e) => this._mouseMove(e));
    document.addEventListener('mousedown', (e) => this._mouseDown(e));
    document.addEventListener('mouseup', (e) => this._mouseUp(e));
    document.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get locked() { return !!document.pointerLockElement; }

  get isCreative() { return this.gamemode === 'creative'; }
  get isSpectator() { return this.gamemode === 'spectator'; }
  get inShuttle() { return this.gamemode === 'survival' && this.fly; }
  get canInteract() { return !this.isSpectator && !this.inShuttle && !this.inSpace; }

  /**
   * 切换游戏模式：survival / creative / spectator
   * 返回切换前的模式；模式名非法时返回 false。
   */
  setGameMode(mode) {
    if (mode !== 'survival' && mode !== 'creative' && mode !== 'spectator') return false;
    const prev = this.gamemode;
    if (prev === mode) return prev;
    this.gamemode = mode;
    this.mining = null;
    this.autoLand = false;
    if (mode !== 'survival') {
      // 创造/旁观不消耗氧气与灼烧，切换时直接清除状态
      this.air = this.airMax;
      this.drownTimer = 0;
      this.lavaDmgTimer = 0;
      this.fireTimer = 0;
      this.fireTick = 0;
    }
    if (this.inSpace) {
      this.fly = true;
    } else if (mode === 'survival') {
      this.fly = false;
      if (this.vel.y > 0) this.vel.y = 0;
    } else if (mode === 'spectator') {
      // 旁观模式始终飞行且无碰撞
      this.fly = true;
      this.vel.set(0, 0, 0);
      this.mouseL = this.mouseR = false;
    } else if (prev === 'spectator') {
      // 旁观 → 创造：保持飞行，避免卡在方块里突然坠落
      this.fly = true;
    }
    this.syncCamera();
    return prev;
  }

  setSpaceFlight(inSpace) {
    this.inSpace = inSpace;
    this.fly = true;
    this.autoLand = false;
    this.eyeInWater = false;
    this.eyeInLava = false;
    this.lavaDmgTimer = 0;
    this.fireTimer = 0;
    this.fireTick = 0;
    this._lastSpace = -1e9;
    this.mining = null;
    this.mouseL = this.mouseR = false;
  }

  toggleShuttle() {
    if (this.inShuttle) {
      this.autoLand = !this.autoLand;
      return;
    }
    this.fly = true;
    this.vel.set(0, 0, 0);
    this.mining = null;
    this.mouseL = this.mouseR = false;
  }

  exitShuttle() {
    this.fly = this.autoLand = false;
    this.vel.set(0, 0, 0);
  }

  /** 切换视角人称（first / thirdBack / thirdFront），非法值返回 false。 */
  setPerspective(perspective) {
    if (perspective !== 'first' && perspective !== 'thirdBack' && perspective !== 'thirdFront') return false;
    this.perspective = perspective;
    this.syncCamera();
    return true;
  }

  /** 按原版 F5 顺序循环切换视角，返回切换后的视角。 */
  cyclePerspective() {
    this.perspective = nextPerspective(this.perspective);
    this.syncCamera();
    return this.perspective;
  }

  /** 写入当前视线方向的单位向量（不受相机在第三人称下的偏移/反向影响）。 */
  lookDirection(target = new THREE.Vector3()) {
    return lookVector(this.yaw, this.pitch, target);
  }

  currentRoll(feetY = this.pos.y) {
    if (feetY <= ROLL_LEVEL_ALTITUDE) this.surfaceRoll = null;
    this.roll = this.surfaceRoll
      ? this.surfaceRoll.angle * smoothBand(feetY, ROLL_LEVEL_ALTITUDE, this.surfaceRoll.feetY)
      : 0;
    return this.roll;
  }

  syncCamera() {
    this.eyePosition.set(this.pos.x, this.pos.y + EYE, this.pos.z);
    this.syncLook();
    if (this.perspective === 'first') {
      this.cameraDistance = 0;
      this.camera.position.copy(this.eyePosition);
      return;
    }
    perspectiveOffset(this.yaw, this.pitch, this.perspective, 1, this._cameraOffset);
    const distance = this._clearCameraDistance(this._cameraOffset, THIRD_PERSON_DISTANCE);
    this.cameraDistance = distance;
    this.camera.position.copy(this.eyePosition).addScaledVector(this._cameraOffset, distance);
  }

  /** 从眼位沿相机偏移方向探测实体方块遮挡；旁观模式可穿墙，不缩短镜头。 */
  _clearCameraDistance(direction, maxDistance) {
    if (this.isSpectator) return maxDistance;
    const eye = this.eyePosition, r = CAMERA_RADIUS;
    const blocked = (t) => {
      const x = eye.x + direction.x * t;
      const y = eye.y + direction.y * t;
      const z = eye.z + direction.z * t;
      return aabbBlocked(this.world, x - r, y - r, z - r, x + r, y + r, z + r);
    };
    return unobstructedDistance(maxDistance, blocked, 0.1);
  }

  setSurfaceRoll(roll, feetY = this.pos.y) {
    this.surfaceRoll = Number.isFinite(roll) && Number.isFinite(feetY) && feetY > ROLL_LEVEL_ALTITUDE
      ? { angle: Math.atan2(Math.sin(roll), Math.cos(roll)), feetY }
      : null;
    this.syncLook(feetY);
  }

  syncLook(feetY = this.pos.y) {
    const roll = this.currentRoll(feetY);
    const view = perspectiveRotation(this.yaw, this.pitch, roll, this.perspective);
    this.camera.rotation.set(view.pitch, view.yaw, view.roll);
  }

  /** 离开旁观模式时若卡在方块里，向上找到安全位置（找不到则回出生点） */
  ensureSafePosition() {
    if (this.gamemode === 'spectator') return true;
    if (!this._collides()) return true;
    const x = Math.floor(this.pos.x), z = Math.floor(this.pos.z);
    for (let y = Math.max(0, Math.floor(this.pos.y)); y < HEIGHT; y++) {
      this.pos.set(x + 0.5, y, z + 0.5);
      if (!this._collides()) {
        this.vel.set(0, 0, 0);
        return true;
      }
    }
    this.pos.copy(this.spawn);
    this.vel.set(0, 0, 0);
    return false;
  }

  _key(e, down) {
    if (!down) { this.keys[e.code] = false; return; }
    if (!this.enabled) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (this.inShuttle && !e.repeat) this.autoLand = false;
      if (!this.inSpace && !e.repeat && this.isCreative) {
        // 原版创造模式：双击空格切换飞行
        const now = performance.now();
        if (now - this._lastSpace < 300) {
          this.fly = !this.fly;
          this.vel.y = 0;
        }
        this._lastSpace = now;
      }
    }
    if (e.code === 'KeyF' && !this.inSpace && !e.repeat && this.isCreative) {
      this._lastSpace = -1e9;
      this.fly = !this.fly;
      this.vel.y = 0;
    }
    this.keys[e.code] = true;
  }

  _mouseMove(e) {
    if (!this.enabled) return;
    const s = 0.0022 * (this.sensitivity || 1);
    this.yaw -= e.movementX * s;
    this.pitch -= e.movementY * s;
    const lim = Math.PI / 2 - 0.001;
    if (this.pitch > lim) this.pitch = lim;
    if (this.pitch < -lim) this.pitch = -lim;
    if (this.perspective === 'first') this.syncLook();
    else this.syncCamera();
  }

  _mouseDown(e) {
    if (!this.enabled) return;
    if (e.button === 0) this.mouseL = true;
    if (e.button === 2) { this.mouseR = true; this._lastPlace = -1e9; }
  }

  _mouseUp(e) {
    if (e.button === 0) this.mouseL = false;
    if (e.button === 2) this.mouseR = false;
  }

  clearInput() {
    this.keys = Object.create(null);
    this.mouseL = this.mouseR = false;
  }

  /** 生存和创造模式使用玩家碰撞盒，旁观模式可以穿过方块。 */
  _collides() {
    const p = this.pos;
    if (!this.world.contains(p.x, p.z)) return true;
    if (this.isSpectator) return false;
    return aabbBlocked(this.world,
      p.x - HALF_W, p.y, p.z - HALF_W,
      p.x + HALF_W, p.y + P_HEIGHT, p.z + HALF_W);
  }

  /** 眼睛是否在水面以下（用于溺水 / 水下雾 / 挖掘减速） */
  _isEyeInWater() {
    const eyeY = this.pos.y + EYE;
    const x = Math.floor(this.pos.x), y = Math.floor(eyeY), z = Math.floor(this.pos.z);
    if (this.isSpectator && this.world.peekBlock(x, y, z) === undefined) return false;
    const h = waterHeightAt(this.world, x, y, z);
    return h !== null && eyeY < y + h;
  }

  /** 眼睛是否在岩浆面以下（用于岩浆视野浓雾） */
  _isEyeInLava() {
    const eyeY = this.pos.y + EYE;
    const x = Math.floor(this.pos.x), y = Math.floor(eyeY), z = Math.floor(this.pos.z);
    if (this.isSpectator && this.world.peekBlock(x, y, z) === undefined) return false;
    const h = lavaHeightAt(this.world, x, y, z);
    return h !== null && eyeY < y + h;
  }

  /** 玩家碰撞盒是否接触岩浆（原版：接触即受熔岩伤害并持续着火） */
  _isTouchingLava() {
    const x0 = Math.floor(this.pos.x - HALF_W + 0.04);
    const x1 = Math.floor(this.pos.x + HALF_W - 0.04);
    const y0 = Math.floor(this.pos.y + 0.02);
    const y1 = Math.floor(this.pos.y + P_HEIGHT - 0.1);
    const z0 = Math.floor(this.pos.z - HALF_W + 0.04);
    const z1 = Math.floor(this.pos.z + HALF_W - 0.04);
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const lh = lavaHeightAt(this.world, x, y, z);
          if (lh !== null && this.pos.y < y + lh) return true;
        }
      }
    }
    return false;
  }

  /** DDA 体素射线检测：返回视线 5 格内第一个可交互方块及命中面法线 */
  getTarget() {
    if (!this.canInteract) return null;
    this.lookDirection(_dir);
    const o = this.eyePosition;
    let ix = Math.floor(o.x), iy = Math.floor(o.y), iz = Math.floor(o.z);
    const sx = _dir.x >= 0 ? 1 : -1, sy = _dir.y >= 0 ? 1 : -1, sz = _dir.z >= 0 ? 1 : -1;
    const tdx = _dir.x !== 0 ? Math.abs(1 / _dir.x) : Infinity;
    const tdy = _dir.y !== 0 ? Math.abs(1 / _dir.y) : Infinity;
    const tdz = _dir.z !== 0 ? Math.abs(1 / _dir.z) : Infinity;
    let tmx = _dir.x !== 0 ? (sx > 0 ? ix + 1 - o.x : o.x - ix) * tdx : Infinity;
    let tmy = _dir.y !== 0 ? (sy > 0 ? iy + 1 - o.y : o.y - iy) * tdy : Infinity;
    let tmz = _dir.z !== 0 ? (sz > 0 ? iz + 1 - o.z : o.z - iz) * tdz : Infinity;
    let fx = 0, fy = 0, fz = 0;
    let tEnter = 0;
    for (let i = 0; i < 80; i++) {
      const id = this.world.getBlock(ix, iy, iz);
      if (id === BLOCK.SNOW_LAYER) {
        const h = snowLayerCount(this.world.getMeta(ix, iy, iz)) / 8;
        const tExit = Math.min(tmx, tmy, tmz, REACH);
        const yEnter = o.y + _dir.y * tEnter;
        const yExit = o.y + _dir.y * tExit;
        if (Math.min(yEnter, yExit) <= iy + h && Math.max(yEnter, yExit) >= iy) {
          const hitFace = yEnter > iy + h && _dir.y < 0 ? [0, 1, 0] : [fx, fy, fz];
          return { x: ix, y: iy, z: iz, id, face: hitFace };
        }
      } else if (id !== BLOCK.AIR && id !== BLOCK.WATER && id !== BLOCK.LAVA) {
        return { x: ix, y: iy, z: iz, id, face: [fx, fy, fz] };
      }
      if (tmx <= tmy && tmx <= tmz) {
        if (tmx > REACH) return null;
        tEnter = tmx; ix += sx; tmx += tdx; fx = -sx; fy = 0; fz = 0;
      } else if (tmy <= tmz) {
        if (tmy > REACH) return null;
        tEnter = tmy; iy += sy; tmy += tdy; fx = 0; fy = -sy; fz = 0;
      } else {
        if (tmz > REACH) return null;
        tEnter = tmz; iz += sz; tmz += tdz; fx = 0; fy = 0; fz = -sz;
      }
    }
    return null;
  }

  /** 视线内最近的可舀取流体源头（原版 SOURCE_ONLY：穿过流动水/流浆寻找源头，撞实体方块终止） */
  _findFluidRay() {
    this.lookDirection(_dir);
    const o = this.eyePosition;
    let ix = Math.floor(o.x), iy = Math.floor(o.y), iz = Math.floor(o.z);
    const sx = _dir.x >= 0 ? 1 : -1, sy = _dir.y >= 0 ? 1 : -1, sz = _dir.z >= 0 ? 1 : -1;
    const tdx = _dir.x !== 0 ? Math.abs(1 / _dir.x) : Infinity;
    const tdy = _dir.y !== 0 ? Math.abs(1 / _dir.y) : Infinity;
    const tdz = _dir.z !== 0 ? Math.abs(1 / _dir.z) : Infinity;
    let tmx = _dir.x !== 0 ? (sx > 0 ? ix + 1 - o.x : o.x - ix) * tdx : Infinity;
    let tmy = _dir.y !== 0 ? (sy > 0 ? iy + 1 - o.y : o.y - iy) * tdy : Infinity;
    let tmz = _dir.z !== 0 ? (sz > 0 ? iz + 1 - o.z : o.z - iz) * tdz : Infinity;
    for (let i = 0; i < 80; i++) {
      const id = this.world.getBlock(ix, iy, iz);
      if (id === BLOCK.WATER || id === BLOCK.LAVA) {
        if ((this.world.getMeta(ix, iy, iz) & 15) === 0) {
          return { x: ix, y: iy, z: iz, id };
        }
      } else if (id !== BLOCK.AIR && !isWaterReplaceable(id)) {
        return null;
      }
      if (tmx <= tmy && tmx <= tmz) {
        if (tmx > REACH) return null;
        ix += sx; tmx += tdx;
      } else if (tmy <= tmz) {
        if (tmy > REACH) return null;
        iy += sy; tmy += tdy;
      } else {
        if (tmz > REACH) return null;
        iz += sz; tmz += tdz;
      }
    }
    return null;
  }

  /** 木桶 / 铁桶：空桶舀水或岩浆（仅源头，木桶不可装岩浆），满桶倒水或岩浆 */
  _useBucket(t, stack, def) {
    if (!def.bucket) return false;
    const liquid = def.bucketLiquid || (def.bucketWater ? BLOCK.WATER : null);
    if (liquid) {
      if (!t) return false;
      let bx = t.x + t.face[0], by = t.y + t.face[1], bz = t.z + t.face[2];
      if (by < 0 || by >= HEIGHT || !this.world.contains(bx, bz)) return false;
      let cur = this.world.getBlock(bx, by, bz);
      if (!isWaterReplaceable(cur) && cur !== BLOCK.WATER && cur !== BLOCK.LAVA) {
        if (isWaterReplaceable(t.id)) {
          bx = t.x; by = t.y; bz = t.z;
          cur = t.id;
        } else {
          return false;
        }
      }
      const curMeta = this.world.getMeta(bx, by, bz) & 15;
      if (liquid === BLOCK.WATER && cur === BLOCK.LAVA) {
        this.world.setBlock(bx, by, bz, curMeta === 0 ? BLOCK.OBSIDIAN : BLOCK.COBBLE, false, 0);
      } else if (liquid === BLOCK.LAVA && cur === BLOCK.WATER) {
        this.world.setBlock(bx, by, bz, curMeta === 0 ? BLOCK.STONE : BLOCK.COBBLE, false, 0);
      } else {
        this.world.setBlock(bx, by, bz, liquid, false, 0);
      }
      this._replaceHeldBucket(stack, def.bucketEmpty || def.bucketOther);
      return true;
    }
    const hit = this._findFluidRay();
    if (!hit) return false;
    if (hit.id === BLOCK.LAVA) {
      if (!def.canHoldLava) return false; // 木桶不能盛装岩浆
      this.world.setBlock(hit.x, hit.y, hit.z, BLOCK.AIR);
      this._replaceHeldBucket(stack, def.bucketLavaId);
      return true;
    }
    if (hit.id === BLOCK.WATER) {
      this.world.setBlock(hit.x, hit.y, hit.z, BLOCK.AIR);
      this._replaceHeldBucket(stack, def.bucketWaterId || def.bucketOther);
      return true;
    }
    return false;
  }

  _replaceHeldBucket(stack, newId) {
    if (this.inventory.slots[this.slotIndex] === stack) {
      this.inventory.slots[this.slotIndex] = itemStack(newId, 1);
      this.inventory.emitChange();
    }
  }

  /** 消耗手持物品 1 个（创造模式不消耗，物品保持无限） */
  _consumeHeld(item) {
    if (this.gamemode === 'creative') return;
    item.count--;
    if (item.count <= 0) this.inventory.slots[this.slotIndex] = null;
    this.inventory.emitChange();
  }

  update(dt) {
    this.syncLook();
    const now = performance.now();

    // 无敌帧 / 缓慢回血（着火或浸泡岩浆时暂停自然回血）
    this.invuln = Math.max(0, this.invuln - dt);
    this.eyeInWater = !this.inShuttle && this._isEyeInWater();
    this.eyeInLava = !this.inShuttle && this._isEyeInLava();
    const touchingLava = !this.inShuttle && !this.isSpectator && this._isTouchingLava();
    if (this.hp > 0 && this.hp < 20 && !touchingLava && this.fireTimer <= 0) {
      this.regenTimer += dt;
      if (this.regenTimer >= 4) {
        this.regenTimer = 0;
        this.hp = Math.min(20, this.hp + 1);
        if (this.onHpChange) this.onHpChange();
      }
    }

    // 岩浆灼烧与离浆余火（原版：接触岩浆每 0.5s 受 4 点伤害并引燃，入水立即熄灭）
    const inWaterBody = !this.inShuttle && (
      this.eyeInWater ||
      this.world.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y + 0.1), Math.floor(this.pos.z)) === BLOCK.WATER
    );
    if (this.isCreative || this.isSpectator || this.inShuttle) {
      this.lavaDmgTimer = 0;
      this.fireTimer = 0;
      this.fireTick = 0;
    } else {
      if (touchingLava) {
        this.fireTimer = 6;
        this.lavaDmgTimer += dt;
        if (this.lavaDmgTimer >= 0.5) {
          this.lavaDmgTimer = 0;
          this.damage(4, null);
        }
      } else {
        this.lavaDmgTimer = 0;
      }
      if (inWaterBody) {
        this.fireTimer = 0;
        this.fireTick = 0;
      } else if (this.fireTimer > 0 && !touchingLava) {
        this.fireTimer = Math.max(0, this.fireTimer - dt);
        this.fireTick += dt;
        while (this.fireTick >= 1) {
          this.fireTick -= 1;
          this.damage(1, null, true);
          if (this.hp <= 0) break;
        }
      } else {
        this.fireTick = 0;
      }
    }

    // 水下呼吸：15 秒后每秒 2 点溺水伤害（无视盔甲）；起降舱内可呼吸。
    if (this.isCreative || this.isSpectator || this.inShuttle) {
      this.air = this.airMax;
      this.drownTimer = 0;
    } else if (this.eyeInWater) {
      const airBefore = this.air;
      this.air = Math.max(0, this.air - dt);
      if (this.air <= 0) {
        // 只把氧气耗尽后的那部分时间计入溺水
        this.drownTimer += Math.max(0, dt - airBefore);
        while (this.drownTimer >= 1) {
          this.drownTimer -= 1;
          this.damage(2, null, true);
          if (this.hp <= 0) break;
        }
      } else {
        this.drownTimer = 0;
      }
    } else {
      this.drownTimer = 0;
      this.air = Math.min(this.airMax, this.air + dt * 4);
    }

    // 骑乘船：由载具接管移动
    if (this.vehicle && this.onVehicleTick && this.onVehicleTick(dt)) {
      this.mining = null;
      return;
    }

    if (this.canInteract) {
      // 攻击生物（优先于挖掘）
      let punching = false;
      if (this.mouseL && this.onLeftClick && now - this._lastPunch > 350) {
        if (this.onLeftClick()) {
          this._lastPunch = now;
          punching = true;
        }
      }
      if (this.mouseL && !punching && this.mobs && now - this._lastPunch > 350) {
        this.lookDirection(_dir);
        const hit = this.mobs.raycast(this.eyePosition, _dir, REACH);
        if (hit) {
          const held = this.inventory ? this.inventory.slots[this.slotIndex] : null;
          const heldItem = held && ITEMS[held.id];
          const dmg = heldItem && heldItem.tool === 'sword' ? (heldItem.damage || 4) : 3;
          hit.mob.hurt(dmg, this.pos);
          this._damageHeldTool(1);
          this._lastPunch = now;
          punching = true;
        }
      }

      if (this.mouseL && !punching) {
        if (this.isCreative) {
          // 创造模式：左键瞬间破坏方块（无掉落、无挖掘耗时）
          this._creativeBreak(now);
          this.mining = null;
        } else {
          // 长按挖掘（工具加成 / 采集门槛，切换目标时重置）
          const t = this.getTarget();
          if (t && t.id !== BLOCK.BEDROCK) {
            if (!this.mining || this.mining.x !== t.x || this.mining.y !== t.y || this.mining.z !== t.z) {
              this.mining = { x: t.x, y: t.y, z: t.z, progress: 0 };
            }
            const def = BLOCKS[t.id];
            const held = this.inventory ? this.inventory.slots[this.slotIndex] : null;
            const tool = held && ITEMS[held.id] ? ITEMS[held.id] : null;
            let mult = 1;
            let harvest = true;
            if (def.minTier) {
              // 石质方块需要足够等级的镐才有掉落
              if (tool && tool.tool === 'pickaxe' && tool.tier >= def.minTier) {
                mult = TOOL_SPEED[tool.tier];
              } else {
                mult = 0.3;
                harvest = false;
              }
            } else if (def.mat && tool && TOOL_FOR[def.mat] === tool.tool) {
              mult = TOOL_SPEED[tool.tier];
            }
            // 原版水下挖掘：站在地面 5 倍耗时，悬空 25 倍
            const submerged = this.eyeInWater ? (this.onGround ? 0.2 : 0.04) : 1;
            this.mining.progress += (dt * mult * submerged) / (def.hard || 1);
            if (this.mining.progress >= 1) {
              const brokenMeta = this.world.getMeta(t.x, t.y, t.z);
              this.world.setBlock(t.x, t.y, t.z, BLOCK.AIR);
              if (this.onBreak) this.onBreak(t.x, t.y, t.z, t.id, harvest, brokenMeta);
              this.mining = null;
              this._damageHeldTool(1);
            }
          } else {
            this.mining = null;
          }
        }
      } else {
        this.mining = null;
      }

      // 放置（按住连发；创造模式不消耗物品）
      if (this.mouseR && now - this._lastPlace > ACT_CD) {
        if (this._place()) this._lastPlace = now;
      }
    } else {
      this.mining = null;
    }

    // 物理子步进（防止高速穿墙）
    let rem = Math.min(dt, 0.1);
    while (rem > 1e-5) {
      const h = Math.min(rem, 1 / 120);
      this._step(h);
      rem -= h;
    }

    this.syncCamera();
  }

  /** 创造模式瞬间破坏：按住左键约每 180ms 破坏一个方块 */
  _creativeBreak(now) {
    if (now - this._lastBreak < 180) return false;
    const t = this.getTarget();
    if (!t) return false;
    const brokenMeta = this.world.getMeta(t.x, t.y, t.z);
    this.world.setBlock(t.x, t.y, t.z, BLOCK.AIR);
    if (this.onBreak) this.onBreak(t.x, t.y, t.z, t.id, true, brokenMeta);
    this._lastBreak = now;
    return true;
  }

  _step(h) {
    const k = this.keys;
    const f = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
    const s = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    const atmosphere = this.fly && this.isCreative
      ? smoothBand(this.pos.y, ROLL_LEVEL_ALTITUDE, HANDOFF_ALTITUDE) : Number(this.fly);
    const lookFlight = this.world.surfaceSize !== null ? atmosphere : 0;
    const forward = f * (1 + (Math.cos(this.pitch) - 1) * lookFlight);
    let up = (k.Space ? 1 : 0) - (k.ShiftLeft || k.ShiftRight ? 1 : 0);
    up += f * Math.sin(this.pitch) * lookFlight;
    if (this.autoLand) up = -1;
    let wx = 0, wz = 0;
    if (f || s) {
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
      wx = -sy * forward + cy * s;
      wz = -cy * forward - sy * s;
      const len = Math.max(1, Math.hypot(wx, wz, up * lookFlight));
      wx /= len; wz /= len;
      up /= 1 + (len - 1) * lookFlight;
    }

    if (this.fly) {
      const sp = FLY_SPEED + (ATMOSPHERIC_FLIGHT_SPEED - FLY_SPEED) * atmosphere;
      const vs = FLY_VSPEED + (ATMOSPHERIC_CLIMB_SPEED - FLY_VSPEED) * atmosphere;
      const boost = this.world.surfaceSize !== null ? surfaceFlightSpeedFactor(this.pos.y, k.KeyR) : 1;
      this.vel.x = wx * sp * boost;
      this.vel.z = wz * sp * boost;
      this.vel.y = up * vs * boost;
    } else {
      const fx = Math.floor(this.pos.x);
      const fy = Math.floor(this.pos.y + 0.1);
      const fz = Math.floor(this.pos.z);
      const footBlock = this.world.getBlock(fx, fy, fz);
      const inWater = footBlock === BLOCK.WATER;
      const footCellY = Math.floor(this.pos.y);
      const footLavaH = lavaHeightAt(this.world, fx, footCellY, fz);
      const inLava = !inWater && (
        footBlock === BLOCK.LAVA ||
        (footLavaH !== null && this.pos.y < footCellY + footLavaH)
      );
      const sp = inWater ? 3.2 : (inLava ? 1.9 : WALK);
      const accel = this.onGround ? 12 : (inWater ? 5 : (inLava ? 4 : 2.5));
      const a = 1 - Math.exp(-accel * h);
      this.vel.x += (wx * sp - this.vel.x) * a;
      this.vel.z += (wz * sp - this.vel.z) * a;
      if (inWater) {
        // 原版水流推力（约 1.4 m/s）
        const cur = waterCurrent(this.world, fx, fy, fz);
        if (cur) {
          this.vel.x += cur.x * 9 * h;
          this.vel.z += cur.z * 9 * h;
        }
        this.vel.y -= 14 * h;
        if (k.Space) this.vel.y += 44 * h;
        if (this.vel.y < -3) this.vel.y = -3;
        if (this.vel.y > 4) this.vel.y = 4;
        // 上岸助力：贴墙按跳跃 → 跳跃冲量（不受水中上浮限速）
        if (k.Space && this._hitWall) this.vel.y = 8.5;
      } else if (inLava) {
        // 原版岩浆高粘滞阻力与缓慢流浆推力
        const cur = lavaCurrent(this.world, fx, footCellY, fz);
        if (cur) {
          this.vel.x += cur.x * 4.5 * h;
          this.vel.z += cur.z * 4.5 * h;
        }
        this.vel.y -= 9 * h;
        if (k.Space) this.vel.y += 28 * h;
        if (this.vel.y < -2.0) this.vel.y = -2.0;
        if (this.vel.y > 2.5) this.vel.y = 2.5;
        if (k.Space && this._hitWall) this.vel.y = 7.5;
      } else {
        this.vel.y -= GRAVITY * h;
        if (this.vel.y < -40) this.vel.y = -40;
        if (k.Space && this.onGround) { this.vel.y = JUMP_V; this.onGround = false; }
      }
    }

    // 逐轴移动 + 碰撞（天然支持沿墙滑行）
    let blockedH = false;
    let o = this.pos.x;
    this.pos.x += this.vel.x * h;
    if (this._collides()) { this.pos.x = o; this.vel.x = 0; blockedH = true; }
    o = this.pos.z;
    this.pos.z += this.vel.z * h;
    if (this._collides()) { this.pos.z = o; this.vel.z = 0; blockedH = true; }
    this._hitWall = blockedH; // 供水中上岸助力判定（下一子步生效）
    this.onGround = false;
    o = this.pos.y;
    this.pos.y += this.vel.y * h;
    const impactSpeed = this.vel.y;
    if (this._collides()) {
      const contactY = this.pos.y;
      this.pos.y = o;
      this.vel.y = 0;
      if (impactSpeed < 0) {
        this.onGround = true;
        if (this.inShuttle) {
          this.exitShuttle();
        } else {
          // 原版：落入水中免摔伤，浅岩浆减半摔伤
          const cx = Math.floor(this.pos.x), cy = Math.floor(contactY), cz = Math.floor(this.pos.z);
          const feetWater = waterHeightAt(this.world, cx, cy, cz) !== null;
          const feetLava = lavaHeightAt(this.world, cx, cy, cz) !== null;
          const impact = ((impactSpeed * impactSpeed) / 60 - 3) * (feetLava ? 0.5 : 1);
          if (!feetWater && impact > 0.5) this.damage(Math.floor(impact));
        }
      }
    } else if (this.inShuttle && impactSpeed < 0) {
      const x = Math.floor(this.pos.x), y = Math.floor(this.pos.y), z = Math.floor(this.pos.z);
      const water = waterHeightAt(this.world, x, y, z);
      if (water !== null && this.pos.y <= y + water) this.exitShuttle();
    }

    // 掉出世界时回到出生点（旁观模式可以自由飞入虚空）
    if (!this.isSpectator && this.pos.y < -16) {
      if (this.inShuttle) this.exitShuttle();
      this.pos.copy(this.spawn);
      this.vel.set(0, 0, 0);
    }
  }

  _place() {
    if (!this.inventory) return false;
    const t = this.getTarget();
    const item = this.inventory.slots[this.slotIndex];
    // 桶：舀水/倒水优先于方块交互与放置
    const heldDef = item && ITEMS[item.id];
    if (heldDef && heldDef.bucket && this._useBucket(t, item, heldDef)) return true;
    // 右键交互方块（工作台等）；Shift+右键保留放置行为
    const sneak = !!(this.keys.ShiftLeft || this.keys.ShiftRight);
    if (!sneak && this.onRightClick && this.onRightClick(t)) return true;
    if (t && !sneak && this.onUse && this.onUse(t)) return true;
    // 空手右键：切换红石灯
    if (!item) {
      if (t && (t.id === BLOCK.LAMP_OFF || t.id === BLOCK.LAMP_ON)) {
        this.world.setBlock(t.x, t.y, t.z,
          t.id === BLOCK.LAMP_OFF ? BLOCK.LAMP_ON : BLOCK.LAMP_OFF);
        return true;
      }
      return false;
    }
    // 食物：右键食用回血
    const food = ITEMS[item.id];
    if (food && food.food) {
      if (this.hp >= 20) return false; // 满血不吃
      this.hp = Math.min(20, this.hp + food.food);
      this.regenTimer = 0;
      this._consumeHeld(item);
      if (this.onHpChange) this.onHpChange();
      return true;
    }
    const canReplaceThinSnow = (x, y, z) => {
      const b = this.world.getBlock(x, y, z);
      return b === BLOCK.AIR || (b === BLOCK.SNOW_LAYER && snowLayerCount(this.world.getMeta(x, y, z)) === 1);
    };
    // 锄头：右键草方块/泥土顶面 → 耕地
    if (food && food.tool === 'hoe') {
      if (!t || t.face[1] !== 1) return false;
      if (t.id !== BLOCK.GRASS && t.id !== BLOCK.DIRT) return false;
      if (!canReplaceThinSnow(t.x, t.y + 1, t.z)) return false;
      if (this.world.getBlock(t.x, t.y + 1, t.z) === BLOCK.SNOW_LAYER) {
        this.world.setBlock(t.x, t.y + 1, t.z, BLOCK.AIR);
      }
      this.world.setBlock(t.x, t.y, t.z, BLOCK.FARMLAND);
      this._damageHeldTool(1);
      return true;
    }
    // 树苗：种在草方块/泥土/灰化土/苔原/泥巴顶面（2×2 四株同种树苗可长成高大巨树，红树除外）
    if (isSaplingBlock(item.id)) {
      if (!t || t.face[1] !== 1) return false;
      if (!isTreeSoilBlock(t.id)) return false;
      if (!canReplaceThinSnow(t.x, t.y + 1, t.z)) return false;
      this.world.setBlock(t.x, t.y + 1, t.z, item.id);
      this._consumeHeld(item);
      return true;
    }
    // 麦种：种在耕地顶面
    if (item.id === ITEM.SEEDS) {
      if (!t || t.face[1] !== 1) return false;
      if (t.id !== BLOCK.FARMLAND) return false;
      if (this.world.getBlock(t.x, t.y + 1, t.z) !== BLOCK.AIR) return false;
      this.world.setBlock(t.x, t.y + 1, t.z, BLOCK.CROP1);
      this._consumeHeld(item);
      return true;
    }
    // 火把：只能放在实体方块顶面（避免悬空；右键单层薄雪直接替换）
    if (item.id === BLOCK.TORCH) {
      if (!t) return false;
      if (t.id === BLOCK.SNOW_LAYER && snowLayerCount(this.world.getMeta(t.x, t.y, t.z)) === 1) {
        const below = this.world.getBlock(t.x, t.y - 1, t.z);
        if (!BLOCKS[below]?.solid || BLOCKS[below].partial || BLOCKS[below].cross) return false;
        this.world.setBlock(t.x, t.y, t.z, BLOCK.TORCH);
        this._consumeHeld(item);
        return true;
      }
      if (t.face[1] !== 1 || !BLOCKS[t.id].solid || BLOCKS[t.id].shape === 'snowLayer') return false;
      if (!canReplaceThinSnow(t.x, t.y + 1, t.z)) return false;
      this.world.setBlock(t.x, t.y + 1, t.z, BLOCK.TORCH);
      this._consumeHeld(item);
      return true;
    }
    const bdef = BLOCKS[item.id];
    if (!bdef) return false;
    if (!t) return false;

    // 顶层雪叠层：右键已有顶层雪顶面时逐层累加（1..7 层），第 8 层合并为整格雪块
    if (item.id === BLOCK.SNOW_LAYER && t.id === BLOCK.SNOW_LAYER && t.face[1] === 1) {
      if (this._tryStackSnowLayer(t.x, t.y, t.z, item)) return true;
    }

    // 原版交互：持普通方块右键 1 层薄顶层雪时直接原地替换
    const replaceTargetSnow = item.id !== BLOCK.SNOW_LAYER
      && t.id === BLOCK.SNOW_LAYER
      && snowLayerCount(this.world.getMeta(t.x, t.y, t.z)) === 1;
    const bx = replaceTargetSnow ? t.x : t.x + t.face[0];
    const by = replaceTargetSnow ? t.y : t.y + t.face[1];
    const bz = replaceTargetSnow ? t.z : t.z + t.face[2];
    if (by < 0 || by >= HEIGHT || !this.world.contains(bx, bz)) return false;
    const yawDir = facingFromYaw(this.yaw);
    const towardPlayer = (yawDir + 2) & 3;

    if (item.id === BLOCK.SNOW_LAYER) {
      if (this._tryStackSnowLayer(bx, by, bz, item)) return true;
      const below = this.world.getBlock(bx, by - 1, bz);
      const belowDef = BLOCKS[below];
      if (!belowDef || !belowDef.solid || belowDef.partial || belowDef.cross) return false;
    }

    // 门（木门 / 铁门）：一次放置上下两格，朝向玩家
    if (BLOCKS[item.id] && BLOCKS[item.id].shape === 'door') {
      if (by + 1 >= HEIGHT) return false;
      if (this.world.getBlock(bx, by, bz) !== BLOCK.AIR) return false;
      if (this.world.getBlock(bx, by + 1, bz) !== BLOCK.AIR) return false;
      if (!BLOCKS[this.world.getBlock(bx, by - 1, bz)].solid) return false;
      if (this._intersectsPlayer(bx, by, bz, item.id, towardPlayer)) return false;
      if (this._intersectsPlayer(bx, by + 1, bz, item.id, towardPlayer | 8)) return false;
      this.world.setBlock(bx, by, bz, item.id, false, towardPlayer);
      this.world.setBlock(bx, by + 1, bz, item.id, false, towardPlayer | 8);
      if (this.onPlaced) this.onPlaced(bx, by, bz, item.id, towardPlayer);
      this._consumeHeld(item);
      return true;
    }

    // 其他方块的初始状态（朝向 / 上下半格）
    let bmeta = 0;
    switch (item.id) {
      case BLOCK.OAK_STAIRS:
      case BLOCK.OAK_FENCE_GATE:
        bmeta = yawDir;
        break;
      case BLOCK.OAK_TRAPDOOR:
      case BLOCK.IRON_TRAPDOOR:
        bmeta = yawDir | (t.face[1] < 0 ? 8 : 0);
        break;
      case BLOCK.OAK_SLAB:
        bmeta = t.face[1] < 0 ? 8 : 0; // 贴天花板放置 → 上半台阶
        break;
      case BLOCK.CHEST:
      case BLOCK.BARREL:
      case BLOCK.SIGN:
        bmeta = towardPlayer; // 正面朝向玩家
        break;
    }
    if (item.id === BLOCK.SIGN && !BLOCKS[this.world.getBlock(bx, by - 1, bz)].solid) return false;

    const cur = this.world.getBlock(bx, by, bz);
    const curReplaceableSnow = cur === BLOCK.SNOW_LAYER
      && item.id !== BLOCK.SNOW_LAYER
      && snowLayerCount(this.world.getMeta(bx, by, bz)) === 1;
    if (cur !== BLOCK.AIR && cur !== BLOCK.WATER && cur !== BLOCK.LAVA && !curReplaceableSnow) return false;
    if (bdef.solid && this._intersectsPlayer(bx, by, bz, item.id, bmeta)) return false;
    // 玩家放置的树叶不参与自然凋零（原版 persistent 行为）
    this.world.setBlock(bx, by, bz, item.id, item.id === BLOCK.LEAVES, bmeta);
    if (this.onPlaced) this.onPlaced(bx, by, bz, item.id, bmeta);
    this._consumeHeld(item);
    return true;
  }

  _tryStackSnowLayer(x, y, z, item) {
    if (this.world.getBlock(x, y, z) !== BLOCK.SNOW_LAYER) return false;
    const layers = snowLayerCount(this.world.getMeta(x, y, z));
    if (layers < 7) {
      const nextMeta = layers;
      if (this._intersectsPlayer(x, y, z, BLOCK.SNOW_LAYER, nextMeta)) return false;
      this.world.setBlock(x, y, z, BLOCK.SNOW_LAYER, false, nextMeta);
      if (this.onPlaced) this.onPlaced(x, y, z, BLOCK.SNOW_LAYER, nextMeta);
    } else {
      if (this._intersectsPlayer(x, y, z, BLOCK.SNOW, 0)) return false;
      this.world.setBlock(x, y, z, BLOCK.SNOW, false);
      if (this.onPlaced) this.onPlaced(x, y, z, BLOCK.SNOW, 0);
    }
    this._consumeHeld(item);
    return true;
  }

  /** 受伤：无敌帧 + 击退 + 通知回调（伤害/死亡）；创造/旁观免疫 */
  damage(n, fromPos, bypassArmor = false) {
    if (this.isCreative || this.isSpectator) return;
    if (this.invuln > 0 || this.hp <= 0) return;
    let dmg = n;
    const points = bypassArmor ? 0 : this._armorPoints();
    if (points > 0) {
      dmg = Math.max(1, Math.round(n * (1 - Math.min(0.8, points * 0.04))));
      this._damageArmor();
    }
    this.hp = Math.max(0, this.hp - dmg);
    this.invuln = 0.6;
    if (fromPos) {
      const source = this.world.nearestSurfacePoint(fromPos.x, fromPos.z, this.pos.x, this.pos.z);
      const dx = this.pos.x - source.x, dz = this.pos.z - source.z;
      const len = Math.hypot(dx, dz) || 1;
      this.vel.x += (dx / len) * 6;
      this.vel.z += (dz / len) * 6;
      this.vel.y = Math.max(this.vel.y, 4);
    }
    if (this.onDamaged) this.onDamaged();
    if (this.onHpChange) this.onHpChange();
    if (this.hp <= 0 && this.onDeath) this.onDeath();
  }

  /** 已穿戴盔甲的防御点数（原版铁盔甲全套 15 点） */
  _armorPoints() {
    const armor = this.inventory && this.inventory.armor;
    if (!armor) return 0;
    let points = 0;
    for (const s of armor) {
      if (!s) continue;
      const item = ITEMS[s.id];
      if (item && item.armor) points += item.defense || 0;
    }
    return points;
  }

  /** 受击时消耗盔甲耐久，耗尽后损坏消失 */
  _damageArmor() {
    const armor = this.inventory && this.inventory.armor;
    if (!armor) return;
    let changed = false;
    for (let i = 0; i < armor.length; i++) {
      const s = armor[i];
      if (!s) continue;
      const item = ITEMS[s.id];
      if (!item || !item.armor) continue;
      if (!Number.isFinite(s.dur)) s.dur = item.durability;
      s.dur = Math.max(0, s.dur - 1);
      changed = true;
      if (s.dur <= 0) armor[i] = null;
    }
    if (changed && this.inventory) this.inventory.emitChange();
  }

  /** 消耗手持工具耐久；创造模式不损耗；耗尽后移除并通知 */
  _damageHeldTool(n = 1) {
    if (this.isCreative || this.isSpectator) return;
    if (!this.inventory) return;
    const slot = this.inventory.slots[this.slotIndex];
    if (!slot) return;
    const item = ITEMS[slot.id];
    if (!item || !item.tool || !item.durability) return;
    if (!Number.isFinite(slot.dur)) slot.dur = item.durability;
    slot.dur = Math.max(0, slot.dur - n);
    if (slot.dur <= 0) {
      this.inventory.slots[this.slotIndex] = null;
      if (this.onToolBreak) this.onToolBreak(slot.id);
    }
    this.inventory.emitChange();
  }

  _intersectsPlayer(bx, by, bz, id = null, meta = 0) {
    const p = this.pos;
    const minX = p.x - HALF_W, maxX = p.x + HALF_W;
    const minY = p.y, maxY = p.y + P_HEIGHT;
    const minZ = p.z - HALF_W, maxZ = p.z + HALF_W;
    if (id !== null) {
      return blockIntersectsAABB(id, meta, this.world, bx, by, bz, minX, minY, minZ, maxX, maxY, maxZ);
    }
    return bx + 1 > minX && bx < maxX &&
      by + 1 > minY && by < maxY &&
      bz + 1 > minZ && bz < maxZ;
  }
}
