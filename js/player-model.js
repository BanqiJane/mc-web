// ============================================================
// player-model.js — 第三人称玩家盒体模型与动作/光照
// 配色与物品栏玩家预览一致：棕发、肤色、青色上衣、蓝色裤子、深色鞋。
// ============================================================
import * as THREE from 'three';

// 与生物一致的烘焙面明暗：+x -x +y -y +z -z
const FACE_SHADE = [0.65, 0.65, 1.0, 0.5, 0.82, 0.82];

function shadedBoxGeo(w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const col = new Float32Array(geo.attributes.position.count * 3);
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = (f * 4 + v) * 3;
      col[i] = col[i + 1] = col[i + 2] = FACE_SHADE[f];
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

let _faceTex = null;
function playerFaceTexture() {
  if (_faceTex) return _faceTex;
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  // 脸部底色与头发（顶部发带 + 两侧鬓角）
  g.fillStyle = '#c69c6d';
  g.fillRect(0, 0, 16, 16);
  g.fillStyle = '#3b2a1a';
  g.fillRect(0, 0, 16, 4);
  g.fillRect(0, 4, 2, 4);
  g.fillRect(14, 4, 2, 4);
  // 眼睛：眼白 + 蓝色瞳孔
  g.fillStyle = '#fff';
  g.fillRect(3, 6, 3, 3);
  g.fillRect(10, 6, 3, 3);
  g.fillStyle = '#3a5a8a';
  g.fillRect(4, 8, 1, 2);
  g.fillRect(11, 8, 1, 2);
  // 嘴
  g.fillStyle = '#8a5a42';
  g.fillRect(5, 12, 6, 1);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  _faceTex = t;
  return t;
}

export class PlayerModel {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.walkPhase = 0;
    this.idleTime = 0;
    this.actionTime = 0;
    this.sit = 0;
    this.mats = [];
    this._build();
  }

  _build() {
    this.group = new THREE.Group();
    this.group.name = 'playerModel';
    this.group.rotation.order = 'YXZ';

    const mkMat = (hex) => {
      const m = new THREE.MeshBasicMaterial({ vertexColors: true });
      m.userData.base = new THREE.Color(hex);
      this.mats.push(m);
      return m;
    };
    const skinM = mkMat('#c69c6d');
    const hairM = mkMat('#3b2a1a');
    const shirtM = mkMat('#2e8b8b');
    const shirtDarkM = mkMat('#226b6b');
    const shirtLightM = mkMat('#3fa3a3');
    const pantsM = mkMat('#3b4a8f');
    const pantsDarkM = mkMat('#333f7a');
    const shoeM = mkMat('#2a2a2a');
    const shoeDarkM = mkMat('#222222');
    const faceM = new THREE.MeshBasicMaterial({ vertexColors: true, map: playerFaceTexture() });
    faceM.userData.base = new THREE.Color(0xffffff);
    this.mats.push(faceM);

    // 头部：总高 1.8 格，头部 8px 立方体（0.45），眼睛约在 1.62 高度
    const head = new THREE.Group();
    head.position.set(0, 1.35, 0); // 颈部铰链
    const headMesh = new THREE.Mesh(
      shadedBoxGeo(0.45, 0.45, 0.45),
      [skinM, skinM, hairM, skinM, hairM, faceM], // +x -x +y -y +z(后) -z(前)
    );
    headMesh.position.set(0, 0.225, 0);
    head.add(headMesh);
    this.group.add(head);
    this.head = head;

    // 躯干与胸前浅色装饰
    const torso = new THREE.Mesh(
      shadedBoxGeo(0.45, 0.675, 0.225),
      [shirtDarkM, shirtM, shirtM, shirtDarkM, shirtM, shirtM],
    );
    torso.position.set(0, 1.0125, 0);
    this.group.add(torso);
    const badge = new THREE.Mesh(shadedBoxGeo(0.12, 0.12, 0.014), shirtLightM);
    badge.position.set(0, 1.14, -0.116);
    this.group.add(badge);

    // 手臂：肩部铰链，上半截袖子、下半截皮肤
    const mkArm = (side) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.3375, 1.35, 0);
      const sleeve = new THREE.Mesh(shadedBoxGeo(0.225, 0.3, 0.225), shirtM);
      sleeve.position.set(0, -0.15, 0);
      const hand = new THREE.Mesh(shadedBoxGeo(0.215, 0.375, 0.215), skinM);
      hand.position.set(0, -0.4875, 0);
      arm.add(sleeve, hand);
      this.group.add(arm);
      return arm;
    };
    this.armL = mkArm(-1);
    this.armR = mkArm(1);

    // 腿部：髋部铰链，裤腿 + 鞋
    const mkLeg = (side, pantsMat, shoeMat) => {
      const leg = new THREE.Group();
      leg.position.set(side * 0.1125, 0.675, 0);
      const pants = new THREE.Mesh(shadedBoxGeo(0.22, 0.535, 0.22), pantsMat);
      pants.position.set(0, -0.2675, 0);
      const shoe = new THREE.Mesh(shadedBoxGeo(0.23, 0.14, 0.25), shoeMat);
      shoe.position.set(0, -0.605, -0.012);
      leg.add(pants, shoe);
      this.group.add(leg);
      return leg;
    };
    this.legL = mkLeg(-1, pantsM, shoeM);
    this.legR = mkLeg(1, pantsDarkM, shoeDarkM);

    this.applyLight(1);
    this.scene.add(this.group);
  }

  /** 材质着色：基础色 × 世界亮度 */
  applyLight(light) {
    for (const m of this.mats) m.color.copy(m.userData.base).multiplyScalar(light);
  }

  update(dt, player, light = 1, active = true) {
    const visible = active && player.perspective !== 'first' && !player.isSpectator
      && !player.inShuttle && !player.inSpace && player.cameraDistance > 0.35;
    this.group.visible = visible;
    if (!visible) return;

    const step = Math.min(Math.max(dt, 0), 0.1);
    const speed = Math.hypot(player.vel.x, player.vel.z);
    const inBoat = !!player.vehicle;
    const grounded = player.onGround && !player.fly && !inBoat;
    const moving = grounded && speed > 0.4;

    if (moving) this.walkPhase += step * Math.min(10, 3 + speed * 1.8);
    this.idleTime += step;
    this.actionTime += step;

    let legL = 0, legR = 0, armL = 0, armR = 0;
    if (inBoat) {
      // 坐姿：双腿前伸、双臂自然搭在身前
      legL = legR = 1.25;
      armL = armR = 0.45;
    } else if (!grounded && (player.fly || !player.onGround)) {
      const s = Math.sin(this.idleTime * (player.eyeInWater ? 6 : 3));
      legL = 0.12 + s * 0.12;
      legR = -0.12 - s * 0.12;
      armL = 0.15 - s * 0.2;
      armR = 0.15 + s * 0.2;
    } else if (moving) {
      const amp = Math.min(0.8, 0.25 + speed * 0.09);
      const s = Math.sin(this.walkPhase);
      legL = s * amp;
      legR = -s * amp;
      armL = -s * amp * 0.8;
      armR = s * amp * 0.8;
    }
    if (!inBoat && (player.mouseL || player.mouseR)) {
      armR = 0.85 + Math.sin(this.actionTime * 12) * 0.35;
      if (player.mouseR) armL = 0.35;
    }

    const k = 1 - Math.exp(-13 * step);
    this.legL.rotation.x += (legL - this.legL.rotation.x) * k;
    this.legR.rotation.x += (legR - this.legR.rotation.x) * k;
    this.armL.rotation.x += (armL - this.armL.rotation.x) * k;
    this.armR.rotation.x += (armR - this.armR.rotation.x) * k;
    const targetPitch = THREE.MathUtils.clamp(player.pitch, -1.15, 1.15);
    this.head.rotation.x += (targetPitch - this.head.rotation.x) * k;

    const sitTarget = inBoat ? 1 : 0;
    this.sit += (sitTarget - this.sit) * (1 - Math.exp(-12 * step));
    const bob = moving ? Math.abs(Math.sin(this.walkPhase)) * 0.03 * Math.min(1, speed / 4) : 0;
    this.group.position.set(player.pos.x, player.pos.y - this.sit * 0.42 + bob, player.pos.z);
    this.group.rotation.set(0, player.yaw, player.roll || 0);
    this.applyLight(light);
  }
}
