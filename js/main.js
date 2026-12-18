// ============================================================
// main.js — 入口：场景、渲染、HUD、物品栏、主循环
// ============================================================
import * as THREE from 'three';
import { World, HEIGHT, CHUNK, DEPTH, isRandomTickable } from './world.js';
import { openVoyage, surfaceUrl, spaceUrl, archiveUrl } from './voyage.js';
import { StarMap, SpaceHUD } from './star-map.js';
import { SpaceFlight } from './space-flight.js';
import { planetMoons } from './galaxy.js';
import { HANDOFF_ALTITUDE, APPROACH_ALTITUDE, SURFACE_EYE, orbitVectorToSurface, smoothBand, spacePlanetRadius, surfaceFrame, surfaceVelocityToOrbit } from './planet-frame.js';
import { bodyOrientation, secondsForSolarTime, solarTimeOfDay, surfaceSunDirection, unrotateBodyVector } from './orbits.js';
import { spacePlanetPosition, spaceSystemPosition, spaceSystemRadius } from './space-navigation.js';
import { eclipseCoverage, eclipseLabel } from './eclipse.js';
import { SunShadows } from './sun-shadows.js';
import { PlanetView, LOWER_SKY, PREPARE_HEIGHT } from './planet-view.js';
import { wrapSurfaceX } from './surface-topology.js';
import { SurfacePreloader } from './terrain-streaming.js';
import { SurfaceDetails } from './surface-details.js';
import { ArrivalTerrain } from './arrival-terrain.js';
import { hash2, hash3 } from './noise.js';
import { Player } from './player.js';
import { PlayerModel } from './player-model.js';
import { PERSPECTIVE_NAMES } from './perspective.js';
import { LEAVES_TO_SAPLING, isLeavesBlock, isLogBlock, isSaplingBlock } from './block-ids.js';
import { growSaplingAt } from './terrain-common.js';
import { BLOCK, BLOCKS, ITEM, ITEMS, matOpaque, matTrans, matLeaves, lightUniforms, makeCrackTextures, itemStack, maxStackSize, toolDurability } from './blocks.js';
import { Clouds } from './clouds.js';
import { DistantTerrain } from './distant-terrain.js';
import { Inventory } from './inventory.js';
import { InventoryUI, thumbURL, nameOf } from './ui.js';
import { ContainerUI } from './container.js';
import { Boats } from './boats.js';
import { Drops } from './drops.js';
import { Mobs, initialPassiveCount, normalizeSpawnSettings } from './mobs.js';
import { getChestPair } from './shapes.js';
import { atmosphereStrength } from './planets.js';
import { Hand } from './hand.js';
import { WaterSim, waterHeightAt, lavaHeightAt } from './water.js';
import { writeSave } from './save.js';

const RENDER_DIST = 6; // 初始视距（区块数，可在 Esc 菜单调整）

// ---------- 游戏模式（原版：生存 / 创造 / 旁观） ----------
const GAME_MODES = ['survival', 'creative', 'spectator'];
const GAME_MODE_NAMES = { survival: '生存', creative: '创造', spectator: '旁观' };
const isGameMode = (m) => GAME_MODES.includes(m);

// ---------- 设置（Esc 菜单可调，随存档保存） ----------
const settings = {
  minimap: true,            // 小地图显示（M 键切换）
  mapZoom: 1,               // 小地图缩放（方块/像素）
  mapMarkers: true,          // 小地图标记（生物/掉落物）
  passiveSpawn: true,        // 中立生物生成（关闭后不再生成并清除现有中立生物）
  hostileSpawn: true,        // 敌对生物生成（关闭后不再生成并清除现有敌对生物）
  fov: 75,                  // 视野角
  renderDist: RENDER_DIST,  // 渲染距离（区块）
  viewDist: 32,             // 视野距离（远景 LOD，区块）
  sensitivity: 1,           // 鼠标灵敏度倍率
  smoothLighting: true,     // 平滑光照（逐顶点光照 + AO）
  brightness: 0.5,          // 亮度 0..1（洞穴/夜晚最低亮度）
  sunShadows: true,         // 太阳方向实时投影（地形与实体）
};
const defaultSettings = { ...settings };

// ---------- 渲染器 ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false });
} catch (err) {
  document.getElementById('overlay').innerHTML =
    `<div class="panel"><h1>无法启动</h1><p class="sub">当前浏览器不支持 WebGL</p></div>`;
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.domElement.classList.add('game');
document.body.appendChild(renderer.domElement);
const canvas = renderer.domElement;
const sunShadows = new SunShadows(renderer);
lightUniforms.uSunShadowMap.value = sunShadows.texture;
lightUniforms.uSunShadowMatrix.value = sunShadows.matrix;
lightUniforms.uSunShadowTexel.value.set(1 / sunShadows.size, 1 / sunShadows.size);

// ---------- 场景 ----------
const scene = new THREE.Scene();
const surfaceEntities = new THREE.Group();
scene.add(surfaceEntities);
let fogNearNow = RENDER_DIST * 16 * 0.55;
let fogFarNow = RENDER_DIST * 16 + 8;
scene.fog = new THREE.Fog(0x87ceeb, fogNearNow, fogFarNow);
// 背景色由昼夜循环动态设置
function recomputeFog() {
  const effectiveChunks = Math.max(settings.renderDist, settings.viewDist);
  const d = effectiveChunks * 16;
  fogNearNow = d * 0.65;
  fogFarNow = d + 32;
  if (!underwater) { scene.fog.near = fogNearNow; scene.fog.far = fogFarNow; }
  const desiredFar = Math.max(600, d + 240);
  if (camera.far !== desiredFar) {
    camera.far = desiredFar;
    camera.updateProjectionMatrix();
  }
}

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 400);

// ---------- 世界与存档 ----------
const qs = new URLSearchParams(location.search);
const session = openVoyage(qs);
const { galaxy, archives, save, restored, voyage } = session;
let { system, body, seed, waypoint, archive } = session;
let simulationSeconds = session.simulationSeconds ?? 0;
const arriving = qs.get('arrive') === '1' && !!body;
const departingArchive = qs.get('arrive') === 'orbit' && !!body;
let flight = null;
let lastFlightHint = null;
let surfaceOrbit = null; // 在大气中已经绘制的轨道，出境后沿用同一场景与相机
let incoming = null;     // 最多保留一颗正在接近的目标星球
const retiredSurfaces = [];
let arrivingTerrain = null;
let terrainStream = null;
let savedDetails = null;
let landingFauna = 0;
let pendingBoats = [];
let fallbackTerrain = 0;
let pendingMode = null;
let residentSurface = session.flightState || departingArchive ? null : body;
const chartOffset = new THREE.Vector2();
let departurePose = null;
let frozenSurface = null;
function locationName() {
  if (flight) return flight.currentSystem ? `${flight.currentSystem.name} · 太空` : '星际空间';
  return body ? `${system.name} · ${body.name}` : archive.label;
}
function currentUrl() {
  if (flight) return spaceUrl(location.href, galaxy);
  return body ? surfaceUrl(location.href, galaxy, system, body) : archiveUrl(location.href, archive);
}
function loadSurface(planet, terrainSeed, surface, attach = true) {
  const group = new THREE.Group();
  const result = new World(group, terrainSeed, settings.renderDist, planet ? planet.config : archive.config, planet?.sizeBlocks ?? null);
  if (surface?.edits) result.loadEdits(surface.edits);
  if (surface?.meta) result.loadMeta(surface.meta);
  if (surface?.containers) result.loadContainers(surface.containers);
  if (surface?.signs) result.loadSigns(surface.signs);
  if (surface?.persistentLeaves) result.loadPersistentLeaves(surface.persistentLeaves);
  result.smoothLighting = settings.smoothLighting;
  if (attach) scene.add(group);
  return result;
}
function applySavedSettings(saved) {
  Object.assign(settings, defaultSettings, saved);
  const spawnCfg = normalizeSpawnSettings(saved);
  settings.passiveSpawn = spawnCfg.passiveSpawn;
  settings.hostileSpawn = spawnCfg.hostileSpawn;
  delete settings.mobSpawn;
}
if (save && save.settings) applySavedSettings(save.settings); // 读档恢复设置（须在生物初始生成前）
let world = loadSurface(body, seed, session.flightState ? null : save);
terrainStream = new SurfacePreloader(world);
lightUniforms.uBrightness.value = settings.brightness;

let spawn = session.flightState ? new THREE.Vector3(8.5, world.heightAt(8, 8) + 1.01, 8.5) : world.findSpawn();
const player = new Player(camera, world, spawn);
// 读档：恢复玩家位置/视角/生命
if (save && save.player) {
  const sp = save.player;
  if ([sp.x, sp.y, sp.z].every(Number.isFinite) && world.contains(sp.x, sp.z, 0.3)) {
    player.pos.set(sp.x, sp.y, sp.z);
  }
  player.yaw = Number.isFinite(sp.yaw) ? sp.yaw : player.yaw;
  player.pitch = Number.isFinite(sp.pitch) ? sp.pitch : player.pitch;
  if (Number.isFinite(sp.roll)) player.setSurfaceRoll(sp.roll, player.pos.y);
  player.hp = Number.isFinite(sp.hp) ? Math.max(1, sp.hp) : 20;
  player.air = Number.isFinite(sp.air) ? Math.max(0, Math.min(15, sp.air)) : 15;
  if (Number.isInteger(sp.slotIndex) && sp.slotIndex >= 0 && sp.slotIndex < 9) player.slotIndex = sp.slotIndex;
  player.vel.set(0, 0, 0);
}
// 游戏模式：URL ?mode= 优先，其次读档，默认生存
const urlMode = (qs.get('mode') || '').trim().toLowerCase();
const savedMode = save && save.player && save.player.gamemode;
const defaultMode = session.flightState || departingArchive ? 'spectator' : 'survival';
player.setGameMode(isGameMode(urlMode) ? urlMode : (isGameMode(savedMode) ? savedMode : defaultMode));
if (save?.player?.flying === true) {
  player.fly = true;
  player.autoLand = player.inShuttle && save.player.autoLand === true;
}
// 上次离开这颗星球时可能处于旁观模式，旅行者现在的模式可能需要地表碰撞。
if (body && restored && !session.flightState) player.ensureSafePosition();
player.syncCamera();
if (!session.flightState && !departingArchive && (!player.fly || player.pos.y < PREPARE_HEIGHT)) {
  world.buildInitial(player.pos.x, player.pos.z);
}

// ---------- 目标方块高亮框 ----------
const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
  new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55 })
);
highlight.visible = false;
scene.add(highlight);

// ---------- 云层与远景地形 ----------
const clouds = new Clouds(scene, seed, world.surfaceSize);
const distantTerrain = new DistantTerrain(scene);
const planetView = new PlanetView(clouds);
clouds.update(0, player.pos.x, player.pos.z);

// ---------- 昼夜循环 ----------
const ARCHIVE_DAY_SECONDS = 300;
let timeOfDay = Number.isFinite(save?.time) ? save.time : 0.05; // 0=日出，0.25=正午

const C_DAY = new THREE.Color();
const C_NIGHT = new THREE.Color(0x070b1a);
const C_SUNSET = new THREE.Color(0xf9a45c);
const skyColor = new THREE.Color();
scene.background = skyColor;
// 雾色在 updateDayNight 中随天空同步（水下时另行覆盖）

const SUN_DIST = 340;
function makeBody(size, color) {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(size / 2, 48),
    new THREE.MeshBasicMaterial({ color, fog: false, depthWrite: false, transparent: true })
  );
  m.frustumCulled = false;
  scene.add(m);
  return m;
}
const sun = makeBody(26, 0xfff3b0);
// 日食时盖在太阳圆盘前的遮挡天体。位置和大小由实际视半径与视角距决定。
const eclipseDisc = new THREE.Mesh(
  new THREE.CircleGeometry(1, 48),
  new THREE.MeshBasicMaterial({ color: 0x05060a, fog: false, depthWrite: false, transparent: true }),
);
eclipseDisc.frustumCulled = false;
eclipseDisc.renderOrder = 1;
eclipseDisc.visible = false;
scene.add(eclipseDisc);

// 真实卫星 / 主星天体（根据轨道实时位置和受光相位绘制）
const SKY_BODY_COLORS = {
  life: '#5ca46e',
  ocean: '#3c82c8',
  desert: '#d4a86e',
  mineral: '#9a9da8',
  ice: '#cce4f5',
  scorched: '#b55332',
};
const SKY_BODY_DIST = 330;
const skyBodyGeo = new THREE.SphereGeometry(1, 24, 16);
const skyBodies = {
  group: new THREE.Group(),
  entries: [],
  configure(sys, curBody) {
    for (const entry of this.entries) {
      this.group.remove(entry.mesh);
      entry.mesh.material.dispose();
    }
    this.entries = [];
    if (!sys || !curBody) return;
    const neighbors = curBody.isMoon
      ? [
        sys.planets.find(p => p.id === curBody.parentId),
        ...planetMoons(sys, curBody.parentId).filter(m => m.id !== curBody.id),
      ].filter(Boolean)
      : planetMoons(sys, curBody.id);
    for (const other of neighbors) {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, fog: false,
        uniforms: {
          uColor: { value: new THREE.Color(SKY_BODY_COLORS[other.config.type] ?? '#9a9da8') },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uOpacity: { value: 1 },
        },
        vertexShader: `
          varying vec3 vWorldNormal;
          void main() {
            vWorldNormal = normalize(normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying vec3 vWorldNormal;
          uniform vec3 uColor, uSunDir;
          uniform float uOpacity;
          void main() {
            float lit = smoothstep(-0.12, 0.72, dot(normalize(vWorldNormal), uSunDir));
            vec3 col = uColor * (0.06 + 0.94 * lit);
            gl_FragColor = vec4(col, uOpacity);
            #include <colorspace_fragment>
          }`,
      });
      const mesh = new THREE.Mesh(skyBodyGeo, mat);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.entries.push({ body: other, mesh });
    }
  },
  update(sys, curBody, seconds, x, z, sunDir, camPos) {
    this.group.position.copy(camPos);
    this.eclipse = null;
    this.eclipseLabel = null;
    this.dominantEntry = null;
    if (!sys || !curBody || !this.entries.length) return null;
    const selfPos = spacePlanetPosition(sys, curBody, seconds);
    const frame = surfaceFrame(x, z, curBody.sizeBlocks);
    const orient = bodyOrientation(sys, curBody, seconds);
    // 观测点在球面上而不是行星中心；卫星离主星很近，这个偏移会明显改变天空位置和食相。
    const worldFrame = surfaceFrame(x, z, curBody.sizeBlocks, orient);
    const bodyRadius = spacePlanetRadius(curBody);
    const observer = {
      x: selfPos.x + worldFrame.normal.x * bodyRadius,
      y: selfPos.y + worldFrame.normal.y * bodyRadius,
      z: selfPos.z + worldFrame.normal.z * bodyRadius,
    };
    const occluders = [];
    for (const entry of this.entries) {
      const { body: other, mesh } = entry;
      const otherPos = spacePlanetPosition(sys, other, seconds);
      const dx = otherPos.x - observer.x;
      const dy = otherPos.y - observer.y;
      const dz = otherPos.z - observer.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= 1e-6) { mesh.visible = false; continue; }
      mesh.visible = true;
      mesh.userData.position = otherPos;
      const dirBody = unrotateBodyVector(orient, { x: dx / dist, y: dy / dist, z: dz / dist });
      const dirLocal = orbitVectorToSurface(frame, dirBody);
      mesh.position.set(dirLocal.x * SKY_BODY_DIST, dirLocal.y * SKY_BODY_DIST, dirLocal.z * SKY_BODY_DIST);
      mesh.scale.setScalar(SKY_BODY_DIST * (spacePlanetRadius(other) / dist));
      mesh.material.uniforms.uSunDir.value.copy(sunDir);
      occluders.push({ position: otherPos, radius: spacePlanetRadius(other), body: other });
    }
    // 用玩家所在球面点的真实轨道位置判断日月食，卫星表面也能得到正确的视差。
    this.eclipse = eclipseCoverage(observer, spaceSystemPosition(sys), spaceSystemRadius(sys), occluders);
    this.eclipseLabel = eclipseLabel(this.eclipse);
    if (this.eclipse.dominant?.body) {
      this.dominantEntry = this.entries.find(entry => entry.body.id === this.eclipse.dominant.body.id) ?? null;
    }
    return this.eclipse;
  },
  setOpacity(opacity) {
    for (const { mesh } of this.entries) mesh.material.uniforms.uOpacity.value = opacity;
  },
};
scene.add(skyBodies.group);

function hasSurfaceAtmosphere() {
  return world.planet.atmosphere?.hasAtmosphere !== false;
}
function hasSurfaceClouds() {
  return world.planet.atmosphere?.hasClouds !== false;
}

// 星空（随天球旋转）
const starGroup = new THREE.Group();
const starMat = new THREE.PointsMaterial({
  color: 0xffffff, size: 1.6, sizeAttenuation: false,
  transparent: true, opacity: 0, fog: false,
});
const skyStars = new THREE.BufferGeometry();
starGroup.add(new THREE.Points(skyStars, starMat));
scene.add(starGroup);
function configureSurfaceSky() {
  const atmosphere = world.planet.atmosphere;
  const strength = atmosphereStrength(atmosphere);
  const cloudCover = atmosphere?.cloudCover ?? 1;
  clouds.setEnabled(hasSurfaceClouds() && cloudCover >= 0.03);
  // 厚实大气沿用原来的云层不透明度；稀薄和随机大气按密度与云量变淡。
  const cloudStrength = atmosphere?.tier === 'thick' ? 1 : Math.min(1, 0.25 + 0.75 * strength);
  const cloudDensity = atmosphere?.tier === 'thick' ? 1 : Math.min(1, 0.35 + cloudCover / 0.5 * 0.65);
  clouds.setOpacity(0.5 * cloudStrength * cloudDensity);
  skyBodies.configure(system, body);
  C_DAY.set(atmosphere?.skyColor ?? (world.planet.type === 'ice' ? '#aacbea' : '#87ceeb'));
  if (system) {
    if (hasSurfaceAtmosphere()) {
      C_DAY.multiply(new THREE.Color(system.star.color).lerp(new THREE.Color(0xffffff), 0.72));
      // 稀薄大气散射更弱，天空明显暗于厚实大气；无大气仍走下方纯黑分支。
      C_DAY.multiplyScalar(0.45 + 0.55 * strength);
    }
  }
  sun.material.color.set(system?.star.color ?? 0xfff3b0);
  const pts = [];
  const skySeed = system
    ? hash3(Math.round(system.x * 100), Math.round(system.y * 100), Math.round(system.z * 100), galaxy.seed) * 2 ** 32
    : seed;
  for (let i = 0; i < 400; i++) {
    const u = hash2(i, 0, skySeed) * 2 - 1;
    const a = hash2(i, 1, skySeed) * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    pts.push(r * Math.cos(a) * 370, u * 370, r * Math.sin(a) * 370);
  }
  skyStars.dispose();
  skyStars.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}
configureSurfaceSky();

const sstep = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

let worldLight = 1; // 当前世界亮度（生物着色用）
let lastEclipseLabel = null;

const localSun = new THREE.Vector3();
const skyBasis = new THREE.Matrix4(), spin = new THREE.Quaternion();

function advanceClock(dt) {
  simulationSeconds += dt;
  if (!body) timeOfDay = (timeOfDay + dt / ARCHIVE_DAY_SECONDS) % 1;
}

function setLocalTime(fraction) {
  if (flight || !Number.isFinite(fraction)) return;
  if (body) {
    const longitude = world.surfacePoint(player.pos.x, player.pos.z).x;
    simulationSeconds = secondsForSolarTime(system, body, simulationSeconds, longitude, fraction);
  } else {
    timeOfDay = ((fraction % 1) + 1) % 1;
  }
  updateDayNight();
}

function updateDayNight() {
  if (body) {
    const { x, z } = player.pos;
    timeOfDay = solarTimeOfDay(system, body, simulationSeconds, world.surfacePoint(x, z).x);
    // 卫星离主星很近，地表晨昏线要把卫星相对主星的视差算进去，才能和轨道视图一致。
    const positions = body.isMoon
      ? { body: spacePlanetPosition(system, body, simulationSeconds), star: spaceSystemPosition(system) }
      : null;
    localSun.copy(surfaceSunDirection(system, body, simulationSeconds, x, z, positions));
    // 天空中的远星固定在惯性系，观测者的本地坐标随自转和所处经纬度改变。
    const frame = surfaceFrame(x, z, body.sizeBlocks);
    skyBasis.makeBasis(frame.east, frame.normal, frame.south);
    spin.copy(bodyOrientation(system, body, simulationSeconds));
    starGroup.quaternion.setFromRotationMatrix(skyBasis).premultiply(spin).invert();
  } else {
    // 历史独立地表沿用各自存档中的昼夜时刻。
    const theta = timeOfDay * Math.PI * 2;
    localSun.set(Math.cos(theta), Math.sin(theta), 0);
    starGroup.rotation.set(0, 0, theta);
  }
  const elev = localSun.y;
  const dayF = sstep((elev + 0.14) / 0.28);      // 白天渐变系数
  const baseLight = 0.22 + 0.78 * dayF;         // 未被遮挡时的世界亮度
  const air = hasSurfaceAtmosphere();

  const cp = camera.position;
  sun.position.copy(cp).addScaledVector(localSun, SUN_DIST);
  sun.lookAt(cp);
  if (system && body) {
    // 恒星与行星的视觉半径使用同一套航行单位，天空中的视直径才与轨道视图一致。
    const selfPos = spacePlanetPosition(system, body, simulationSeconds);
    const starPos = spaceSystemPosition(system);
    const distance = Math.hypot(starPos.x - selfPos.x, starPos.y - selfPos.y, starPos.z - selfPos.z);
    const angular = Math.asin(Math.min(1, spaceSystemRadius(system) / Math.max(1e-6, distance)));
    sun.scale.setScalar(Math.max(0.18, Math.tan(angular) * SUN_DIST / 13));
  } else {
    sun.scale.setScalar(1);
  }
  const eclipse = skyBodies.update(system, body, simulationSeconds, player.pos.x, player.pos.z, localSun, cp);
  const coverage = eclipse?.coverage ?? 0;
  // 只有太阳升在地平线以上时才压暗世界；夜面即使几何上被遮挡也保持原有夜色。
  const skyCoverage = coverage * sstep((elev + 0.02) / 0.12);
  const sunVisibility = 1 - 0.985 * skyCoverage;
  const light = baseLight * (1 - 0.82 * skyCoverage);
  worldLight = light;
  lightUniforms.uDayLight.value = baseLight;
  lightUniforms.uSunVisibility.value = sunVisibility;
  lightUniforms.uSunDirection.value.copy(localSun).normalize();
  if (air) {
    const skyDay = dayF * (1 - 0.92 * skyCoverage);
    skyColor.lerpColors(C_NIGHT, C_DAY, skyDay);
    // 晨昏时的橙色调（日出日落各出现一次）
    skyColor.lerp(C_SUNSET, Math.min(1, dayF * (1 - dayF) * 4) * 0.5 * (1 - skyCoverage));
  } else {
    // 无大气星球：直接可见深空背景，无大气散射
    skyColor.setHex(0x02050d);
  }
  matOpaque.color.setScalar(light);
  matTrans.color.setScalar(light);
  matLeaves.color.setScalar(light);
  clouds.setLight(light);
  distantTerrain.setLight(light);
  if (!underwaterFlag()) scene.fog.color.copy(skyColor);

  // 日食时在天空太阳圆盘前叠加遮挡天体的剪影，并逐步露出日冕状的亮边。
  const dominant = skyBodies.dominantEntry;
  const eyeHeight = player.pos.y + SURFACE_EYE;
  const showEclipse = !!dominant && coverage > 0.002 && eyeHeight < LOWER_SKY && elev > -0.08;
  if (showEclipse) {
    const sunDir = localSun;
    const occluderDir = dominant.mesh.position.clone().normalize();
    const facing = THREE.MathUtils.clamp(occluderDir.dot(sunDir), -1, 1);
    const perpendicular = occluderDir.addScaledVector(sunDir, -facing);
    if (perpendicular.lengthSq() < 1e-10) perpendicular.set(0, 1, 0);
    perpendicular.normalize();
    const separation = Math.acos(facing);
    const offset = Math.tan(separation) * SUN_DIST;
    const radius = Math.tan(eclipse.dominant.angularRadius) * SUN_DIST;
    eclipseDisc.position.copy(cp).addScaledVector(sunDir, SUN_DIST - 2)
      .addScaledVector(perpendicular, offset);
    eclipseDisc.scale.setScalar(Math.max(0.001, radius));
    eclipseDisc.lookAt(cp);
    eclipseDisc.visible = true;
  } else {
    eclipseDisc.visible = false;
  }

  if (gameState === 'playing' && elev > 0.02 && skyBodies.eclipseLabel && coverage > 0.12) {
    if (skyBodies.eclipseLabel !== lastEclipseLabel) {
      showModeToast(`${skyBodies.eclipseLabel} · 太阳被遮挡 ${Math.round(coverage * 100)}%`);
      lastEclipseLabel = skyBodies.eclipseLabel;
    }
  } else if (coverage < 0.01) {
    lastEclipseLabel = null;
  }
  starGroup.position.copy(cp);
  const starBase = air ? sstep((-elev + 0.02) / 0.2) * 0.9 : 0.95;
  starMat.opacity = Math.min(1, starBase + skyCoverage * 0.72);
}

// ---------- 挖掘裂纹覆盖层 ----------
const crackTex = makeCrackTextures();
const crackMat = new THREE.MeshBasicMaterial({ map: crackTex[0], transparent: true, depthWrite: false });
const crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.002, 1.002, 1.002), crackMat);
crackMesh.visible = false;
scene.add(crackMesh);

// ---------- 掉落物 / 物品栏 ----------
const drops = new Drops(surfaceEntities, world);
const inventory = new Inventory(36);
const boats = new Boats(surfaceEntities, world, (id, x, y, z, n) => drops.spawn(id, x, y, z, n));
if (!session.flightState && save?.boats) boats.load(save.boats);
function restoreInventory(snapshot) {
  inventory.slots.fill(null);
  inventory.armor.fill(null);
  // 读档：恢复物品栏
  if (snapshot && Array.isArray(snapshot.inventory)) {
    for (let i = 0; i < inventory.slots.length && i < snapshot.inventory.length; i++) {
      const s = snapshot.inventory[i];
      if (!s || !Number.isFinite(s.id) || !(s.count > 0)) continue;
      const stack = itemStack(s.id, s.count, s.dur);
      if (stack.dur !== undefined && stack.dur <= 0) continue;
      inventory.slots[i] = stack;
    }
  }
  // 读档：恢复盔甲槽
  if (snapshot && Array.isArray(snapshot.armor)) {
    for (let i = 0; i < inventory.armor.length && i < snapshot.armor.length; i++) {
      const s = snapshot.armor[i];
      if (!s || !Number.isFinite(s.id) || !(s.count > 0)) continue;
      if (!ITEMS[s.id] || !ITEMS[s.id].armor) continue;
      const stack = itemStack(s.id, 1, s.dur);
      if (stack.dur !== undefined && stack.dur <= 0) continue;
      inventory.armor[i] = stack;
    }
  }
  inventory.normalize();
}
restoreInventory(save);
const invUI = new InventoryUI(inventory, {
  getSelected: () => player.slotIndex,
  getGameMode: () => player.gamemode,
  isNearFurnace: () => nearFurnace(),
  onClose: () => closeInventory(),
  onLeftover: (id, count) => drops.spawn(id, player.pos.x, player.pos.y + 1.2, player.pos.z, count),
});
const containerUI = new ContainerUI(inventory, {
  onClose: () => closeContainer(),
  onLeftover: (id, count) => drops.spawn(id, player.pos.x, player.pos.y + 1.2, player.pos.z, count),
});
const hand = new Hand(camera, renderer);
const playerModel = new PlayerModel(surfaceEntities, world);
inventory.onChange = () => { invUI.refresh(); containerUI.refresh(); updateHotbar(); };
player.inventory = inventory;
/** 骨粉：催熟树苗/作物，或让草地长出花草 */
function applyBoneMeal(t) {
  const held = inventory.slots[player.slotIndex];
  if (!t || t.face[1] !== 1 || !held || held.id !== ITEM.BONE_MEAL) return false;
  const { x, y, z, id } = t;
  if (isSaplingBlock(id)) {
    // 原版：每次 45% 概率成长；空间不足时同样消耗骨粉
    if (Math.random() < 0.45) growTree(x, y, z);
  } else if (id === BLOCK.CROP1 || id === BLOCK.CROP2) {
    // 本作作物只有 3 个阶段：骨粉必定推进一级
    world.setBlock(x, y, z, id === BLOCK.CROP1 ? BLOCK.CROP2 : BLOCK.CROP3);
  } else if (id === BLOCK.GRASS) {
    if (world.getBlock(x, y + 1, z) !== BLOCK.AIR) return false;
    const r = Math.random();
    const p = r < 0.95 ? BLOCK.TALL_GRASS : (r < 0.99 ? BLOCK.FLOWER_YELLOW : BLOCK.FLOWER_RED);
    world.setBlock(x, y + 1, z, p);
  } else {
    return false;
  }
  held.count--;
  if (held.count <= 0) inventory.slots[player.slotIndex] = null;
  inventory.emitChange();
  return true;
}
/** 开关门：上下两格同步状态 */
function toggleDoor(t) {
  const { x, y, z } = t;
  let meta = world.getMeta(x, y, z);
  const upper = !!(meta & 8);
  meta ^= 4;
  world.setMeta(x, y, z, meta);
  const oy = y + (upper ? -1 : 1);
  const doorId = world.getBlock(x, y, z);
  if (world.getBlock(x, oy, z) === doorId) {
    world.setMeta(x, oy, z, upper ? (meta & ~8) : (meta | 8));
  }
}

player.onUse = (t) => {
  const held = inventory.slots[player.slotIndex];
  if (held && held.id === ITEM.BONE_MEAL && applyBoneMeal(t)) return true;
  if (!t) return false;
  if (t.id === BLOCK.CRAFTING_TABLE) {
    openCraftingTable();
    return true;
  }
  const tdef = BLOCKS[t.id];
  if (tdef && tdef.shape === 'door') { toggleDoor(t); return true; }
  if (tdef && (tdef.shape === 'trapdoor' || tdef.shape === 'fenceGate')) {
    world.setMeta(t.x, t.y, t.z, world.getMeta(t.x, t.y, t.z) ^ 4);
    return true;
  }
  if (t.id === BLOCK.SIGN) {
    openSign(t);
    return true;
  }
  if (t.id === BLOCK.CHEST || t.id === BLOCK.BARREL) {
    openContainer(t);
    return true;
  }
  return false;
};
player.onPlaced = (x, y, z, id) => {
  if (id === BLOCK.SIGN) openSign({ x, y, z });
};

// ---------- 船：右键上/下船与放置，左键收起 ----------
const _boatLook = new THREE.Vector3();
player.onRightClick = (t) => {
  if (player.vehicle) { boats.dismount(player); return true; }
  if (boats.mountCooldown > 0) return false;
  const b = boats.raycast(player.eyePosition, player.lookDirection(_boatLook), 5);
  if (b) return boats.mount(b, player);

  const held = inventory.slots[player.slotIndex];
  if (!held || held.id !== ITEM.BOAT) return false;
  // 先沿视线寻找水面（水方块上方为空），避免深海够不到海底
  let waterX = null, waterY = 0, waterZ = 0;
  player.lookDirection(_boatLook);
  const o = player.eyePosition;
  for (let d = 0.4; d <= 5; d += 0.15) {
    const wx = Math.floor(o.x + _boatLook.x * d);
    const wy = Math.floor(o.y + _boatLook.y * d);
    const wz = Math.floor(o.z + _boatLook.z * d);
    const id = world.getBlock(wx, wy, wz);
    if (id === BLOCK.WATER) {
      if (world.getBlock(wx, wy + 1, wz) === BLOCK.AIR) {
        waterX = wx; waterY = wy; waterZ = wz;
        break;
      }
    } else if (id !== BLOCK.AIR) {
      break;
    }
  }
  if (waterX === null) {
    // 目标方块上方是水（浅水区）
    if (!t) return false;
    if (world.getBlock(t.x, t.y + 1, t.z) !== BLOCK.WATER) return false;
    waterX = t.x; waterY = t.y + 1; waterZ = t.z;
  }
  // 找到这一列的水面
  let wy = waterY;
  while (wy < HEIGHT - 1 && world.getBlock(waterX, wy, waterZ) === BLOCK.WATER) wy++;
  if (world.getBlock(waterX, wy, waterZ) !== BLOCK.AIR) return false;
  const top = wy - 1;
  const surface = top + (waterHeightAt(world, waterX, top, waterZ) ?? 1);
  if (!boats.place(waterX + 0.5, surface, waterZ + 0.5, player.yaw)) return false;
  if (player.gamemode !== 'creative') {
    held.count--;
    if (held.count <= 0) inventory.slots[player.slotIndex] = null;
    inventory.emitChange();
  }
  return true;
};
player.onLeftClick = () => {
  if (player.vehicle) return false;
  const b = boats.raycast(player.eyePosition, player.lookDirection(_boatLook), 5);
  return b ? boats.breakBoat(b) : false;
};
player.onVehicleTick = (dt) => boats.updateRidden(dt, player);
/** 掷出掉落数量：带 dropBonus 的矿石按概率多掉，其余固定 1 个 */
function rollDropCount(def) {
  if (def.dropBonus) {
    const r = Math.random();
    let acc = 0;
    for (const [count, chance] of def.dropBonus) {
      acc += chance;
      if (r < acc) return count;
    }
  }
  return 1;
}
player.onBreak = (x, y, z, id, harvest, meta = 0) => {
  const creative = player.gamemode === 'creative';
  // 门（木门 / 铁门）：上下两格一起移除，只掉一扇门
  if (BLOCKS[id] && BLOCKS[id].shape === 'door') {
    if (world.getBlock(x, y - 1, z) === id) world.setBlock(x, y - 1, z, BLOCK.AIR);
    if (world.getBlock(x, y + 1, z) === id) world.setBlock(x, y + 1, z, BLOCK.AIR);
    if (!creative && harvest !== false) drops.spawn(id, x + 0.5, y + 0.3, z + 0.5, 1);
    return;
  }
  // 箱子/木桶：先把内容物撒出来（创造模式也掉内容物），再走正常掉落
  if (id === BLOCK.CHEST || id === BLOCK.BARREL) {
    const arr = world.takeContainer(x, y, z);
    if (arr) {
      for (const s of arr) {
        if (!s || s.count <= 0) continue;
        drops.spawn(s.id, x + 0.5, y + 0.5, z + 0.5, s.count);
      }
    }
    if (creative) return;
  }
  // 告示牌：移除文字与 3D 文字牌
  if (id === BLOCK.SIGN) {
    world.takeSign(x, y, z);
    removeSignMesh(x, y, z);
    if (creative) return;
  }
  if (creative) return; // 创造模式破坏方块不掉落物品
  // 树叶：几率掉对应树种树苗
  if (isLeavesBlock(id)) {
    if (Math.random() < SAPLING_DROP_CHANCE) {
      drops.spawn(LEAVES_TO_SAPLING[id] ?? BLOCK.SAPLING, x + 0.5, y + 0.3, z + 0.5, 1);
    }
    return;
  }
  // 杂草：几率掉麦种
  if (id === BLOCK.TALL_GRASS) {
    if (Math.random() < 0.6) drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    return;
  }
  // 作物掉落
  if (id >= BLOCK.CROP1 && id <= BLOCK.CROP3) {
    if (id === BLOCK.CROP3) {
      drops.spawn(ITEM.WHEAT, x + 0.5, y + 0.3, z + 0.5, 1); // 小麦
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, Math.random() < 0.5 ? 2 : 1); // 麦种
    } else {
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    }
    return;
  }
  if (harvest === false) return; // 工具等级不够：无掉落
  if (id === BLOCK.SNOW_LAYER) {
    drops.spawn(BLOCK.SNOW_LAYER, x + 0.5, y + 0.15, z + 0.5, Math.min(8, (meta & 7) + 1));
    return;
  }
  const def = BLOCKS[id];
  // 原版沙砾：有概率用燧石替换自身掉落
  const alt = def.dropAlt;
  if (alt && Math.random() < alt.chance) {
    drops.spawn(alt.id, x + 0.5, y + 0.3, z + 0.5, alt.count ?? 1);
    return;
  }
  const dropId = def.drop === undefined ? id : def.drop;
  if (dropId) drops.spawn(dropId, x + 0.5, y + 0.3, z + 0.5, rollDropCount(def));
  // 草方块有几率掉麦种
  if (id === BLOCK.GRASS && Math.random() < 0.2) {
    drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
  }
};

// ---------- 生物 ----------
const mobs = new Mobs(surfaceEntities, world);
mobs.onDrops = (id, count, x, y, z) => drops.spawn(id, x, y, z, count);
mobs.passiveSpawning = settings.passiveSpawn;
mobs.hostileSpawning = settings.hostileSpawn;
player.mobs = mobs;
if (settings.passiveSpawn && !session.flightState && !departingArchive) mobs.initialSpawn(player);

// ---------- 沙子坠落 / 水流扩散（世界更新钩子） ----------
/** 水冲走植物 / 火把时的掉落 */
function washAwayLoot(x, y, z, id) {
  if (id === BLOCK.TALL_GRASS) {
    if (Math.random() < 0.6) drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    return;
  }
  if (id >= BLOCK.CROP1 && id <= BLOCK.CROP3) {
    if (id === BLOCK.CROP3) {
      drops.spawn(ITEM.WHEAT, x + 0.5, y + 0.3, z + 0.5, 1);
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, Math.random() < 0.5 ? 2 : 1);
    } else {
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 0.3, z + 0.5, 1);
    }
    return;
  }
  const def = BLOCKS[id];
  if (!def) return;
  const dropId = def.drop === undefined ? id : def.drop;
  if (dropId) drops.spawn(dropId, x + 0.5, y + 0.3, z + 0.5, rollDropCount(def));
}

let water = new WaterSim(world, { onWash: washAwayLoot });

// 原版方块更新：方块变化后检查周围（含自身）失去支撑的沙子 / 沙砾。
// 用队列迭代而不是递归，避免大片悬空沙砾整体塌落时调用栈过深。
const FALLING_CHECKS = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const fallingQueue = [];
let fallingUpdating = false;

function updateFallingBlocks(x, y, z) {
  fallingQueue.push(x, y, z);
  if (fallingUpdating) return;
  fallingUpdating = true;
  while (fallingQueue.length) {
    const cz = fallingQueue.pop();
    const cy = fallingQueue.pop();
    const cx = fallingQueue.pop();
    for (const [dx, dy, dz] of FALLING_CHECKS) {
      const nx = cx + dx, ny = cy + dy, nz = cz + dz;
      const nid = world.getBlock(nx, ny, nz);
      if (!BLOCKS[nid]?.falling) continue;
      if (BLOCKS[world.getBlock(nx, ny - 1, nz)]?.solid) continue;
      world.setBlock(nx, ny, nz, BLOCK.AIR); // 触发自身的邻位更新，继续连锁
      drops.spawnFalling(nid, nx, ny, nz);
    }
  }
  fallingUpdating = false;
}

function onSurfaceBlockChange(x, y, z, id, old) {
  // 水流等级/扩散（含冲走植物、瀑布、无限水源）
  water.onBlockChange(x, y, z, id, old);
  if (id === BLOCK.AIR) {
    // 上方作物失去支撑 → 连带破坏
    const above = world.getBlock(x, y + 1, z);
    if (above >= BLOCK.CROP1 && above <= BLOCK.CROP3) {
      world.setBlock(x, y + 1, z, BLOCK.AIR);
      drops.spawn(ITEM.SEEDS, x + 0.5, y + 1.3, z + 0.5, 1);
    }
    // 火把失去下方支撑 → 掉落
    if (world.getBlock(x, y + 1, z) === BLOCK.TORCH) {
      world.setBlock(x, y + 1, z, BLOCK.AIR);
      drops.spawn(BLOCK.TORCH, x + 0.5, y + 1.3, z + 0.5, 1);
    }
    // 顶层雪失去下方支撑 → 按叠放层数掉落
    if (world.getBlock(x, y + 1, z) === BLOCK.SNOW_LAYER) {
      const snowCount = Math.min(8, (world.getMeta(x, y + 1, z) & 7) + 1);
      world.setBlock(x, y + 1, z, BLOCK.AIR);
      drops.spawn(BLOCK.SNOW_LAYER, x + 0.5, y + 1.15, z + 0.5, snowCount);
    }
  }
  // 附近失去支撑的沙子 / 沙砾一起塌落（原版方块更新行为）
  updateFallingBlocks(x, y, z);
  // 作物/树苗的生长由随机刻驱动，不再按放置时间排队
}
world.onSetBlock = onSurfaceBlockChange;

function processWaterQueue(now) {
  water.process(now);
}

// ---------- 随机刻（原版风格：作物 / 树苗生长） ----------
// 原版 Java：每个 16×16×16 的 section 每 tick 抽 random_tick_speed 次（默认 3），
// 只处理含可随机刻方块的 section；固定 20 TPS 运行，不受帧率影响。
const RANDOM_TICK_SPEED = 3;
const TICK_INTERVAL = 1 / 20;
const MAX_CATCHUP_TICKS = 4; // 掉帧时最多补 4 tick，避免卡顿后集中生长
const LEAF_DECAY_DISTANCE = 6; // 原版 Java：树叶距原木最多 6 格（可穿过树叶连接）
const SAPLING_DROP_CHANCE = 0.15; // 破坏/自然凋零掉树苗概率（自然凋零原先只有 5%，体感几乎不掉）
const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
let randomTickAccum = 0;
let randomTickCount = 0; // 调试用：累计随机刻抽取次数

/** 树叶是否仍通过其他树叶连接到原木（6 格内） */
function leafConnectedToLog(x, y, z) {
  const seen = new Set([world.blockKey(x, y, z)]);
  const queue = [[x, y, z, 0]];
  for (let head = 0; head < queue.length; head++) {
    const [cx, cy, cz, d] = queue[head];
    if (d >= LEAF_DECAY_DISTANCE) continue;
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = cx + dx, ny = cy + dy, nz = cz + dz;
      const k = world.blockKey(nx, ny, nz);
      if (seen.has(k)) continue;
      seen.add(k);
      const nid = world.getBlock(nx, ny, nz);
      if (isLogBlock(nid)) return true;
      if (isLeavesBlock(nid)) queue.push([nx, ny, nz, d + 1]);
    }
  }
  return false;
}

function randomTick(x, y, z, id, force = false) {
  if (id === BLOCK.CROP1) world.setBlock(x, y, z, BLOCK.CROP2);
  else if (id === BLOCK.CROP2) world.setBlock(x, y, z, BLOCK.CROP3);
  else if (isSaplingBlock(id) && (force || Math.random() < 0.5)) growTree(x, y, z);
  else if (isLeavesBlock(id)) {
    // 原版：树叶随机刻时若 6 格内没有原木（可穿过树叶）就凋零
    if (world.persistentLeaves.has(world.blockKey(x, y, z))) return;
    if (leafConnectedToLog(x, y, z)) return;
    world.setBlock(x, y, z, BLOCK.AIR);
    if (Math.random() < SAPLING_DROP_CHANCE) {
      drops.spawn(LEAVES_TO_SAPLING[id] ?? BLOCK.SAPLING, x + 0.5, y + 0.3, z + 0.5, 1);
    }
  }
  // 树苗被障碍挡住时 growTree 返回 false，下一次随机刻会再试
}
/** 执行一个游戏 tick 的随机刻 */
function randomTickPass() {
  // 快照：树苗长树可能跨区块放置方块，避免边遍历边改 Map
  const chunks = [...world.chunks.values()];
  for (const c of chunks) {
    if (!c.meshed) continue; // 只处理当前加载的区块
    const counts = c.rtCounts;
    for (let sec = 0; sec < counts.length; sec++) {
      if (!counts[sec]) continue; // 原版：section 内没有可随机刻方块则跳过
      const y0 = sec << 4;
      for (let i = 0; i < RANDOM_TICK_SPEED; i++) {
        const lx = (Math.random() * CHUNK) | 0;
        const ly = y0 + ((Math.random() * CHUNK) | 0);
        const lz = (Math.random() * CHUNK) | 0;
        const id = c.data[(ly * CHUNK + lz) * CHUNK + lx];
        randomTickCount++;
        if (isRandomTickable(id)) {
          randomTick(c.cx * CHUNK + lx, ly, c.cz * CHUNK + lz, id);
        }
      }
    }
  }
}
/** 按真实时间累计，固定 20 TPS 执行随机刻 */
function processRandomTicks(dt) {
  randomTickAccum = Math.min(randomTickAccum + dt, TICK_INTERVAL * MAX_CATCHUP_TICKS);
  while (randomTickAccum >= TICK_INTERVAL) {
    randomTickAccum -= TICK_INTERVAL;
    randomTickPass();
  }
}
/** 调试：把所有已加载区块中的作物/树苗各推进一次 */
function pumpGrowthEverywhere() {
  for (const c of world.chunks.values()) {
    for (let y = 0; y < HEIGHT; y++) {
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const id = c.data[(y * 16 + z) * 16 + x];
          if (!isLeavesBlock(id) && isRandomTickable(id)) {
            randomTick(c.cx * 16 + x, y, c.cz * 16 + z, id, true);
          }
        }
      }
    }
  }
}

/** 树苗长成对应树木：2×2 四株同种树苗（红树除外）长成高大巨树，单株长成普通树 */
function growTree(x, y, z) {
  return Boolean(growSaplingAt(world, x, y, z));
}

// ---------- 熔炉附近判定（熔炼配方条件） ----------
function nearFurnace() {
  const px = Math.floor(player.pos.x), py = Math.floor(player.pos.y + 1), pz = Math.floor(player.pos.z);
  for (let dx = -4; dx <= 4; dx++)
    for (let dy = -4; dy <= 4; dy++)
      for (let dz = -4; dz <= 4; dz++)
        if (world.getBlock(px + dx, py + dy, pz + dz) === BLOCK.FURNACE) return true;
  return false;
}

// ---------- 水下 / 岩浆内视效 ----------
let underwater = false;
let inLavaView = false;
const waterOverlay = document.getElementById('waterOverlay');
const lavaOverlay = document.getElementById('lavaOverlay');
const underwaterFlag = () => underwater || inLavaView;
function updateUnderwaterFrame() {
  const ex = player.pos.x, ey = player.pos.y + SURFACE_EYE, ez = player.pos.z;
  const bx = Math.floor(ex), by = Math.floor(ey), bz = Math.floor(ez);
  const lh = lavaHeightAt(world, bx, by, bz);
  const eyeInLava = lh !== null && ey < by + lh;
  const wh = eyeInLava ? null : waterHeightAt(world, bx, by, bz);
  const eyeInWater = !eyeInLava && wh !== null && ey < by + wh;
  if (eyeInWater !== underwater || eyeInLava !== inLavaView) {
    underwater = eyeInWater;
    inLavaView = eyeInLava;
    waterOverlay.classList.toggle('hidden', !underwater);
    if (lavaOverlay) lavaOverlay.classList.toggle('hidden', !inLavaView);
    if (inLavaView) {
      scene.fog.near = 0.2;
      scene.fog.far = 3.8;
    } else if (underwater) {
      scene.fog.near = 0.5;
      scene.fog.far = 14;
    } else {
      scene.fog.near = fogNearNow;
      scene.fog.far = fogFarNow;
    }
  }
  if (inLavaView) scene.fog.color.set(0xc8380c);
  else if (underwater) {
    const wt = world.waterColorAt(bx, bz);
    scene.fog.color.setRGB(wt[0] * 0.42, wt[1] * 0.62, wt[2] * 0.70);
    waterOverlay.style.background = `rgba(${Math.round(wt[0] * 110)}, ${Math.round(wt[1] * 165)}, ${Math.round(wt[2] * 185)}, 0.34)`;
  }
}

// ---------- 自动存档 ----------
/** 存档用物品栏快照：把合成栏 / 光标上的物品并入空位，避免开着物品栏刷新时丢物品 */
function inventorySnapshot() {
  const snap = inventory.slots.map(s => s ? itemStack(s.id, s.count, s.dur) : null);
  for (const s of [...invUI.craft, invUI.held, containerUI.held]) {
    if (!s || s.count <= 0) continue;
    const limit = maxStackSize(s.id);
    let n = s.count;
    if (limit > 1) {
      for (const t of snap) {
        if (n <= 0) break;
        if (t && t.id === s.id && t.count < limit) {
          const k = Math.min(limit - t.count, n);
          t.count += k; n -= k;
        }
      }
    }
    for (let i = 0; i < snap.length && n > 0; i++) {
      if (!snap[i]) {
        const k = Math.min(limit, n);
        snap[i] = itemStack(s.id, k, s.dur);
        n -= k;
      }
    }
  }
  return snap;
}

let departing = false;
let pendingArchiveSave = null;
function flushHistoricalSurface() {
  if (!pendingArchiveSave) return true;
  if (!writeSave(pendingArchiveSave.config, pendingArchiveSave.snapshot)) return false;
  pendingArchiveSave = null;
  return true;
}
function surfacePose() {
  const { x, y, z } = player.pos;
  const roll = player.roll;
  return {
    x, y, z, yaw: player.yaw, pitch: player.pitch,
    ...(Math.abs(roll) > 1e-6 ? { roll } : {}),
    ...(player.fly && (!player.isSpectator || y >= PREPARE_HEIGHT) ? { flying: true } : {}),
    ...(player.autoLand ? { autoLand: true } : {}),
  };
}
function takeoffPose() {
  const pose = surfacePose();
  // 回看出发地时从大气层内继续飞行。
  return pose.y < HANDOFF_ALTITUDE ? pose : { ...pose, y: HANDOFF_ALTITUDE - 1, flying: true };
}
function surfaceData() {
  return {
    time: timeOfDay,
    edits: world.serializeEdits(),
    meta: world.serializeMeta(),
    containers: world.serializeContainers(),
    signs: world.serializeSigns(),
    boats: boats.serialize().concat(pendingBoats),
    persistentLeaves: world.serializePersistentLeaves(),
  };
}
function gameSnapshot() {
  const terrain = frozenSurface ?? (arrivingTerrain?.restore ? arrivingTerrain.saved : null) ?? surfaceData();
  return {
    ...terrain, seed, ...(body ? { simulationSeconds } : {}),
    player: {
      ...(departurePose ?? surfacePose()), hp: player.hp, air: player.air,
      gamemode: player.gamemode, slotIndex: player.slotIndex,
    },
    inventory: inventorySnapshot(),
    armor: inventory.armor.map(s => s ? itemStack(s.id, 1, s.dur) : null),
    settings: { ...settings },
  };
}
let flushPending = false;
function stageVoyage(options) {
  if (!voyage.stage(system, body, gameSnapshot(), { waypoint, ...options })) return false;
  if (!flushPending) {
    flushPending = true;
    const flush = () => {
      flushPending = false;
      if (!flushHistoricalSurface()) showModeToast('历史地表的修改尚未保存');
      if (!voyage.flush()) showModeToast(voyage.error);
    };
    if (window.requestIdleCallback) window.requestIdleCallback(flush, { timeout: 1200 });
    else setTimeout(flush, 0);
  }
  return true;
}
function saveGame() {
  if (departing) return false;
  const historySaved = flushHistoricalSurface();
  const snapshot = gameSnapshot();
  const saved = body
    ? voyage.save(system, body, snapshot, { flight: flight?.snapshot() ?? null, waypoint, foreground: !document.hidden })
    : writeSave(archive.config, snapshot);
  if (saved) syncAddress();
  return saved && historySaved;
}
function syncAddress() {
  const url = currentUrl();
  if (url.href !== location.href) history.replaceState(null, '', url);
}
setInterval(saveGame, 30000); // 每30秒自动存档
window.addEventListener('beforeunload', saveGame);          // 关闭/刷新前
document.addEventListener('visibilitychange', () => {       // 切到后台时
  last = performance.now();
  if (document.hidden) saveGame();
});

// ---------- HUD ----------
const uiRoot = document.getElementById('ui');
const spaceHud = new SpaceHUD(document.getElementById('spaceHud'));
const info = document.getElementById('info');
const blockName = document.getElementById('blockName');
const hotbarEl = document.getElementById('hotbar');
const overlay = document.getElementById('overlay');
const lockHint = document.getElementById('lockHint');

const EMPTY_PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const slots = [], slotImgs = [], slotCnts = [], slotDurs = [], slotDurBars = [];
for (let i = 0; i < 9; i++) {
  const slot = document.createElement('div');
  slot.className = 'slot';
  const num = document.createElement('span');
  num.className = 'num';
  num.textContent = i + 1;
  const img = new Image();
  img.draggable = false;
  const cnt = document.createElement('span');
  cnt.className = 'cnt';
  const dur = document.createElement('div');
  dur.className = 'dur';
  const durBar = document.createElement('i');
  dur.appendChild(durBar);
  slot.append(num, img, cnt, dur);
  hotbarEl.appendChild(slot);
  slots.push(slot);
  slotImgs.push(img);
  slotCnts.push(cnt);
  slotDurs.push(dur);
  slotDurBars.push(durBar);
}
function updateHotbar() {
  for (let i = 0; i < 9; i++) {
    const s = inventory.slots[i];
    slots[i].classList.toggle('empty', !s);
    slotImgs[i].src = s ? thumbURL(s.id) : EMPTY_PNG;
    slotCnts[i].textContent = s && s.count > 1 && player.gamemode !== 'creative' ? s.count : '';
    const max = s ? toolDurability(s.id) : 0;
    if (max) {
      const dur = Number.isFinite(s.dur) ? s.dur : max;
      const ratio = Math.max(0, Math.min(1, dur / max));
      slotDurs[i].style.display = 'block';
      slotDurBars[i].style.width = (ratio * 100).toFixed(1) + '%';
      slotDurBars[i].classList.toggle('low', ratio <= 0.2);
    } else {
      slotDurs[i].style.display = 'none';
    }
  }
  const s = inventory.slots[player.slotIndex];
  blockName.textContent = s ? nameOf(s.id) : '空手';
  hand.setItem(s ? s.id : null);
}
function selectSlot(i) {
  player.slotIndex = ((i % 9) + 9) % 9;
  slots.forEach((el, j) => el.classList.toggle('sel', j === player.slotIndex));
  updateHotbar();
}
selectSlot(player.slotIndex);
function updateStartLabel() {
  overlay.querySelector('.sub').textContent = flight
    ? `${locationName()} · 继续飞行`
    : `${locationName()}${body ? ' · ' + body.config.label : ''}${restored ? ' · 存档已加载' : ''}`;
}

// ---------- 生命值 UI（像素红心） ----------
const heartsCv = document.getElementById('hearts');
const hctx = heartsCv.getContext('2d');
const HEART_PATTERN = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
function drawHearts() {
  hctx.clearRect(0, 0, 160, 12);
  for (let i = 0; i < 10; i++) {
    const v = player.hp - i * 2; // 2=满 1=半 <=0 空
    for (let y = 0; y < 6; y++)
      for (let x = 0; x < 7; x++) {
        if (HEART_PATTERN[y][x] !== 'X') continue;
        let col = '#3a2727'; // 空心
        if (v >= 2) col = '#e73c3c';
        else if (v === 1 && x < 4) col = '#e73c3c'; // 半心：左半红
        hctx.fillStyle = col;
        hctx.fillRect(i * 16 + x * 2, y * 2, 2, 2);
      }
  }
}
drawHearts();
player.onHpChange = drawHearts;

// ---------- 氧气泡 UI（水下 15 秒，之后每秒 2 点溺水伤害） ----------
const bubblesCv = document.getElementById('bubbles');
const bctx = bubblesCv.getContext('2d');
const BUBBLE_PATTERN = ['.XXX.', 'XXXXX', 'XXXXX', '.XXX.'];
function drawAir() {
  bctx.clearRect(0, 0, 160, 12);
  if (!player.eyeInWater && player.air >= player.airMax - 0.01) return;
  const filled = Math.ceil((player.air / player.airMax) * 10);
  for (let i = 0; i < 10; i++) {
    const on = i < filled;
    for (let y = 0; y < BUBBLE_PATTERN.length; y++) {
      for (let x = 0; x < BUBBLE_PATTERN[y].length; x++) {
        if (BUBBLE_PATTERN[y][x] !== 'X') continue;
        bctx.fillStyle = on ? (y === 0 ? '#d8f4ff' : '#65c8ff') : '#243747';
        bctx.fillRect(i * 16 + 4 + x * 2, y * 2 + 2, 2, 2);
      }
    }
  }
}

// ---------- 游戏模式：HUD 适配与切换 ----------
const modeToastEl = document.getElementById('modeToast');
let modeToastTimer = null;
function showModeToast(text) {
  if (!modeToastEl) return;
  modeToastEl.textContent = text;
  modeToastEl.classList.remove('hidden');
  clearTimeout(modeToastTimer);
  modeToastTimer = setTimeout(() => modeToastEl.classList.add('hidden'), 1600);
}

function applyGameModeUI() {
  const mode = player.gamemode;
  uiRoot.classList.toggle('mode-creative', mode === 'creative');
  uiRoot.classList.toggle('mode-spectator', mode === 'spectator');
  const modeEl = document.getElementById('modeVal');
  if (modeEl) modeEl.textContent = GAME_MODE_NAMES[mode];
  if (player.vehicle && mode === 'spectator') boats.dismount(player);
  updateHotbar();
  invUI.refresh();
  drawHearts();
  drawAir();
  spaceHud.setMode(flightLabel());
  updateFlightHint();
}

/** 切换模式并同步 HUD / 菜单 / 存档状态 */
function setGameMode(mode, { toast = true } = {}) {
  if (!isGameMode(mode)) return false;
  // 刚从贴近地表的旧存档恢复时，让下一个有完整碰撞数据的物理帧接管。
  if (!flight && arrivingTerrain?.restore && mode !== 'spectator') {
    pendingMode = { mode, toast };
    return true;
  }
  pendingMode = null;
  const prev = player.setGameMode(mode);
  if (mode === 'spectator' && player.vehicle) boats.dismount(player);
  // 离开旁观模式时若卡在方块内部，向上找安全位置
  if (!flight && prev === 'spectator' && mode !== 'spectator') player.ensureSafePosition();
  applyGameModeUI();
  refreshMenuUI();
  if (toast) showModeToast(`游戏模式：${GAME_MODE_NAMES[mode]}`);
  return true;
}

/** 循环切换第一/第三人称视角（F5 或菜单按钮） */
function cyclePerspective() {
  const view = player.cyclePerspective();
  showModeToast(`视角：${PERSPECTIVE_NAMES[view]}${flight ? ' · 返回地表后生效' : ''}`);
  refreshMenuUI();
  return view;
}

// 受伤红闪
const hurtEl = document.getElementById('hurtFlash');
let hurtTimer = null;
function hurtFlash() {
  hurtEl.style.transition = 'none';
  hurtEl.style.opacity = '0.45';
  clearTimeout(hurtTimer);
  hurtTimer = setTimeout(() => {
    hurtEl.style.transition = 'opacity 0.5s';
    hurtEl.style.opacity = '0';
  }, 60);
}
player.onDamaged = hurtFlash;

// 死亡：掉落全部物品 → 重生
const deathEl = document.getElementById('deathMsg');
player.onDeath = () => {
  if (player.vehicle) boats.dismount(player);
  if (player.inShuttle) player.exitShuttle();
  for (const s of inventory.slots) {
    if (s) drops.spawn(s.id, player.pos.x, player.pos.y + 1, player.pos.z, s.count);
  }
  for (const s of inventory.armor) {
    if (s) drops.spawn(s.id, player.pos.x, player.pos.y + 1, player.pos.z, 1);
  }
  inventory.clear();
  inventory.armor.fill(null);
  player.hp = 20;
  player.air = player.airMax;
  player.drownTimer = 0;
  player.eyeInWater = false;
  player.eyeInLava = false;
  player.lavaDmgTimer = 0;
  player.fireTimer = 0;
  player.fireTick = 0;
  player.pos.copy(spawn);
  player.vel.set(0, 0, 0);
  player.invuln = 1.5;
  drawHearts();
  drawAir();
  deathEl.classList.remove('hidden');
  setTimeout(() => deathEl.classList.add('hidden'), 2500);
};

// ---------- 游戏状态机：menu / playing / paused(Esc菜单) / inventory ----------
let gameState = 'menu';
let fallback = false;   // 自由光标模式
let everLocked = false; // 是否成功用过指针锁定

function enterGame() {
  gameState = 'playing';
  player.enabled = true;
  overlay.classList.add('hidden');
  uiRoot.classList.remove('hidden');
}
function openMenu() {
  gameState = 'paused';
  player.enabled = false;
  player.clearInput();
  refreshMenuUI();
  menuScreen.classList.remove('hidden');
}
function closeMenu() {
  menuScreen.classList.add('hidden');
  gameState = 'playing';
  player.enabled = true;
  if (!fallback) {
    // 个别环境会同步抛错或返回被拒绝的 Promise，均需吞掉
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* 指针锁定失败时仍可自由光标游玩 */ }
  }
}
function openInventory() {
  if (player.gamemode === 'spectator') return;
  gameState = 'inventory';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  invUI.open('inventory');
}
function openCraftingTable() {
  if (player.gamemode === 'spectator') return;
  gameState = 'inventory';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  invUI.open('table');
}
function closeInventory() {
  invUI.close();
  gameState = 'playing';
  player.enabled = true;
  overlay.classList.add('hidden');
  uiRoot.classList.remove('hidden');
  if (!fallback) {
    // 个别环境会同步抛错或返回被拒绝的 Promise，均需吞掉
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* 指针锁定失败时仍可自由光标游玩 */ }
  }
}
function openContainer(t) {
  if (player.gamemode === 'spectator') return;
  const arr = world.getContainer(t.x, t.y, t.z, true);
  const pair = getChestPair(world, t.x, t.y, t.z);
  let arrs = [arr];
  let title = BLOCKS[t.id].name;
  if (pair) {
    const partner = world.getContainer(pair.x, pair.y, pair.z, true);
    // 两半的存储顺序只取决于地表地址，从不同经度图幅打开也相同。
    const self = world.blockPoint(t.x, t.z), other = world.blockPoint(pair.x, pair.z);
    const selfIsLow = self.x < other.x || (self.x === other.x && self.z < other.z);
    arrs = selfIsLow ? [arr, partner] : [partner, arr];
    title = '大箱子';
  }
  gameState = 'container';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  containerUI.open(arrs, title);
}
function closeContainer() {
  containerUI.close();
  gameState = 'playing';
  player.enabled = true;
  overlay.classList.add('hidden');
  uiRoot.classList.remove('hidden');
  if (!fallback) {
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* ignore */ }
  }
}

// ---------- 告示牌：文字编辑 + 3D 文字牌 ----------
const signScreen = document.getElementById('signScreen');
const signInputs = [0, 1, 2, 3].map(i => document.getElementById('signL' + i));
let signTarget = null;
const signMeshes = new Map(); // "x,y,z" -> { group, material, geometry }
let signViewCX, signViewCZ, signViewRadius;
const signGroup = new THREE.Group();
signGroup.renderOrder = 2;
surfaceEntities.add(signGroup);

/** 把四行文字画到画布，生成告示牌贴图 */
function makeSignTexture(text) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 256, 128);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = text.split('\n').slice(0, 4);
  lines.forEach((line, i) => {
    if (!line) return;
    let size = 25;
    ctx.font = `bold ${size}px "Microsoft YaHei", Consolas, monospace`;
    const w = ctx.measureText(line).width;
    if (w > 238) {
      size = Math.max(11, Math.floor(size * 238 / w));
      ctx.font = `bold ${size}px "Microsoft YaHei", Consolas, monospace`;
    }
    ctx.fillStyle = 'rgba(35, 23, 9, 0.92)';
    ctx.fillText(line, 128, 20 + i * 30);
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function removeSignMesh(x, y, z) {
  const k = world.blockKey(x, y, z);
  const e = signMeshes.get(k);
  if (!e) return;
  signGroup.remove(e.group);
  if (e.material.map) e.material.map.dispose();
  e.material.dispose();
  e.geometry.dispose();
  signMeshes.delete(k);
}

function refreshSignMesh(x, y, z) {
  removeSignMesh(x, y, z);
  if (world.getBlock(x, y, z) !== BLOCK.SIGN) return;
  const text = world.getSign(x, y, z);
  if (!text) return;
  const tex = makeSignTexture(text);
  const geo = new THREE.PlaneGeometry(0.82, 0.41);
  const mat = new THREE.MeshBasicMaterial({
    map: tex, transparent: true, depthWrite: false, side: THREE.FrontSide,
  });
  const g = new THREE.Group();
  const front = new THREE.Mesh(geo, mat);
  front.position.set(0, 0, -0.07);
  front.rotation.y = Math.PI;
  const back = new THREE.Mesh(geo, mat);
  back.position.set(0, 0, 0.07);
  g.add(front, back);
  const cell = world.blockPoint(x, z);
  const sign = {
    group: g, material: mat, geometry: geo,
    x: cell.x + 0.5, z: cell.z + 0.5,
    rotation: -(world.getMeta(cell.x, y, cell.z) & 3) * Math.PI / 2,
  };
  g.position.y = y + 0.6875;
  positionSign(sign);
  signGroup.add(g);
  signMeshes.set(world.blockKey(x, y, z), sign);
}

function positionSign(sign) {
  const image = world.nearestSurfacePoint(sign.x, sign.z, player.pos.x, player.pos.z);
  sign.group.position.x = image.x;
  sign.group.position.z = image.z;
  // 使文字朝向对应的牌面，镜像图幅中仍可从正面阅读。
  sign.group.rotation.y = image.flipZ ? Math.PI - sign.rotation : sign.rotation;
  sign.group.visible = Math.max(Math.abs(image.x - player.pos.x), Math.abs(image.z - player.pos.z)) < (world.renderDist + 2) * CHUNK;
}

function updateSignPositions() {
  const cx = Math.floor(player.pos.x / CHUNK), cz = Math.floor(player.pos.z / CHUNK);
  if (cx === signViewCX && cz === signViewCZ && world.renderDist === signViewRadius) return;
  signViewCX = cx;
  signViewCZ = cz;
  signViewRadius = world.renderDist;
  for (const sign of signMeshes.values()) positionSign(sign);
}

function openSign(t) {
  if (!t || player.gamemode === 'spectator') return;
  signTarget = { x: t.x, y: t.y, z: t.z };
  const lines = (world.getSign(t.x, t.y, t.z) || '').split('\n');
  signInputs.forEach((inp, i) => { inp.value = lines[i] || ''; });
  gameState = 'sign';
  player.enabled = false;
  player.clearInput();
  uiRoot.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  signScreen.classList.remove('hidden');
  setTimeout(() => { signInputs[0].focus(); signInputs[0].select(); }, 30);
}

function closeSign(commit) {
  if (signTarget) {
    if (commit) {
      const text = signInputs.map(inp => inp.value.trim()).join('\n').replace(/\n+$/, '');
      world.setSign(signTarget.x, signTarget.y, signTarget.z, text);
      refreshSignMesh(signTarget.x, signTarget.y, signTarget.z);
    }
    signTarget = null;
  }
  signScreen.classList.add('hidden');
  gameState = 'playing';
  player.enabled = true;
  uiRoot.classList.remove('hidden');
  if (!fallback) {
    try {
      const r = canvas.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (e) { /* ignore */ }
  }
}

for (const inp of signInputs) {
  inp.addEventListener('keydown', (e) => {
    if (e.code === 'Enter') { e.preventDefault(); e.stopPropagation(); closeSign(true); }
    else if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSign(false); }
  });
}
document.getElementById('signDone').addEventListener('click', () => closeSign(true));
document.getElementById('signCancel').addEventListener('click', () => closeSign(false));

overlay.addEventListener('click', () => canvas.requestPointerLock()?.catch(() => {}));
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) {
    if (gameState === 'starmap') { document.exitPointerLock(); return; }
    everLocked = true;
    fallback = false;
    enterGame();
  } else if (gameState === 'playing') {
    openMenu(); // Esc 退出锁定 = 打开设置菜单
  }
});
// 指针锁定被拒绝（嵌入式浏览器/受限环境）→ 降级为自由光标模式
document.addEventListener('pointerlockerror', () => {
  if (gameState === 'starmap') return;
  if (!everLocked) {
    fallback = true;
    lockHint.textContent = '';
    enterGame();
  } else {
    lockHint.textContent = '指针锁定被暂时拒绝，请等待 1 秒后再点击';
  }
});

// ---------- Esc 设置菜单 ----------
const menuScreen = document.getElementById('menuScreen');
const $id = (id) => document.getElementById(id);
const btnResume = $id('btnResume');
const btnMapToggle = $id('btnMapToggle');
const btnMapZoom = $id('btnMapZoom');
const btnMapMobs = $id('btnMapMobs');
const fovRange = $id('fovRange'), fovVal = $id('fovVal');
const rdRange = $id('rdRange'), rdVal = $id('rdVal');
const senRange = $id('senRange'), senVal = $id('senVal');
const btnSmoothLight = $id('btnSmoothLight');
const btnSunShadows = $id('btnSunShadows');
const brightRange = $id('brightRange'), brightVal = $id('brightVal');
const btnPassiveSpawn = $id('btnPassiveSpawn');
const btnHostileSpawn = $id('btnHostileSpawn');
const btnSaveGame = $id('btnSave');
const btnFull = $id('btnFull');
const btnNewWorld = $id('btnNewWorld');
const planetSelect = $id('planetSelect');
const btnVisitPlanet = $id('btnVisitPlanet');
const menuInfo = $id('menuInfo');
const btnModeSurvival = $id('btnModeSurvival');
const btnModeCreative = $id('btnModeCreative');
const btnModeSpectator = $id('btnModeSpectator');
const btnPerspective = $id('btnPerspective');
const biomeTeleportSelect = $id('biomeTeleportSelect');
const btnBiomeTeleport = $id('btnBiomeTeleport');
const modeVal = $id('modeVal');

let starMapReturn = 'menu';
const starMap = new StarMap($id('starMapScreen'), {
  getSimulationTime: () => simulationSeconds,
  onClose: closeStarMap,
  onWaypoint: (targetSystem, targetBody) => {
    waypoint = targetSystem ? { systemId: targetSystem.id, planetId: targetBody?.id ?? null } : null;
    if (flight) flight.setTarget(targetSystem, targetBody, { aim: true });
    else if (surfaceOrbit) markFlightTarget(surfaceOrbit);
    updateFlightHint();
    const saved = saveGame();
    const message = targetSystem ? `航点 · ${targetBody?.name ?? targetSystem.name}` : '航点已清除';
    showModeToast(saved ? message : `${message} · 当前进度未保存`);
    return true;
  },
  onTravel: (nextSystem, nextBody) => {
    const nextWaypoint = waypoint?.systemId === nextSystem.id && waypoint.planetId === nextBody.id ? null : waypoint;
    if (archive && !saveGame()) return '无法保存历史地表，请重试';
    // 历史地表上看过的星图也使用当前时刻，进入星区时带上星区自己的旅行者。
    const origin = orbitalAddress();
    const snapshot = body ? gameSnapshot() : { ...origin.save, simulationSeconds };
    const saved = voyage.save(origin.system, origin.body, snapshot, { nextSystem, nextBody, waypoint: nextWaypoint });
    if (!saved) return voyage.error || '无法保存出发地，请检查浏览器存储后重试';
    // 此次提交已经记录目的地。离页自动保存不能把位置写回出发地。
    departing = true;
    const url = surfaceUrl(location.href, galaxy, nextSystem, nextBody);
    url.searchParams.set('arrive', '1');
    location.replace(url);
    return true;
  },
});

function openStarMap() {
  if (!['menu', 'playing', 'paused'].includes(gameState)) return;
  starMapReturn = gameState;
  gameState = 'starmap';
  player.enabled = false;
  player.clearInput();
  if (document.pointerLockElement) document.exitPointerLock();
  starMap.open({
    galaxy, waypoint, canSetWaypoint: !!body,
    currentSystemId: flight ? flight.currentSystem?.id : system?.id,
    currentPlanetId: flight ? null : body?.id,
    currentLocationLabel: locationName(),
    position: flight?.mapPosition,
  });
}

function closeStarMap() {
  if (gameState !== 'starmap' || starMap.isTravelling) return;
  starMap.close();
  gameState = starMapReturn;
  if (starMapReturn === 'playing') closeMenu();
}

$id('btnStarMap').addEventListener('click', openStarMap);
$id('startStarMap').addEventListener('click', (event) => {
  event.stopPropagation();
  openStarMap();
});

if (archives.length) {
  $id('archiveRow').classList.remove('hidden');
  for (const old of archives) planetSelect.add(new Option(old.label, old.typeKey));
  if (archive) planetSelect.value = archive.typeKey;
  const updateArchiveButton = () => {
    btnVisitPlanet.disabled = planetSelect.value === archive?.typeKey;
    btnVisitPlanet.textContent = '进入';
  };
  planetSelect.addEventListener('change', updateArchiveButton);
  updateArchiveButton();
  btnVisitPlanet.addEventListener('click', () => {
    const selected = archives.find(old => old.typeKey === planetSelect.value);
    if (!selected) return;
    if (!saveGame()) { btnVisitPlanet.textContent = '保存失败，重试'; return; }
    departing = true;
    location.replace(archiveUrl(location.href, selected));
  });
}

let teleportOptionsTerrain = null;
function refreshBiomeTeleportOptions() {
  if (!biomeTeleportSelect || teleportOptionsTerrain === world.terrain) return;
  teleportOptionsTerrain = world.terrain;
  const previous = biomeTeleportSelect.value;
  biomeTeleportSelect.textContent = '';
  const groups = world.availableRegions();
  for (const { group, labels } of groups) {
    if (groups.length > 1) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = group;
      for (const label of labels) optgroup.appendChild(new Option(label, label));
      biomeTeleportSelect.appendChild(optgroup);
    } else {
      for (const label of labels) biomeTeleportSelect.add(new Option(label, label));
    }
  }
  if (previous && [...biomeTeleportSelect.options].some(o => o.value === previous)) {
    biomeTeleportSelect.value = previous;
  }
}

function teleportToSelectedBiome() {
  if (flight || !biomeTeleportSelect) return;
  const targetRegion = biomeTeleportSelect.value;
  if (!targetRegion) return;
  const dest = world.findNearestRegion(player.pos.x, player.pos.z, targetRegion);
  if (!dest) {
    showModeToast(`当前星球未找到其他「${targetRegion}」地貌`);
    return;
  }
  if (player.vehicle) boats.dismount(player);
  const landing = world.findTeleportLanding(dest.x, dest.z);
  player.pos.copy(landing);
  player.vel.set(0, 0, 0);
  player.air = player.airMax;
  player.eyeInWater = false;
  player.eyeInLava = false;
  mapLastX = 1e9;
  mapLastZ = 1e9;
  world.update(player.pos.x, player.pos.z);
  distantTerrain.update(world, player.pos.x, player.pos.z, settings.renderDist, settings.viewDist);
  closeMenu();
  saveGame();
  showModeToast(`已传送至 ${dest.region}（距离 ${dest.distance} 格）`);
}

function refreshMenuUI() {
  btnMapToggle.textContent = settings.minimap ? '开' : '关';
  btnMapZoom.textContent = settings.mapZoom + '×';
  btnMapMobs.textContent = settings.mapMarkers ? '开' : '关';
  fovRange.value = settings.fov;
  fovVal.textContent = settings.fov;
  rdRange.value = settings.renderDist;
  rdVal.textContent = settings.renderDist;
  if (typeof vdRange !== 'undefined' && vdRange) {
    vdRange.value = settings.viewDist;
    vdVal.textContent = settings.viewDist;
  }
  senRange.value = Math.round(settings.sensitivity * 100);
  senVal.textContent = Math.round(settings.sensitivity * 100) + '%';
  btnSmoothLight.textContent = settings.smoothLighting ? '开' : '关';
  btnSunShadows.textContent = settings.sunShadows ? '开' : '关';
  brightRange.value = Math.round(settings.brightness * 100);
  brightVal.textContent = Math.round(settings.brightness * 100);
  btnPassiveSpawn.textContent = settings.passiveSpawn ? '开' : '关';
  btnHostileSpawn.textContent = settings.hostileSpawn ? '开' : '关';
  if (modeVal) modeVal.textContent = GAME_MODE_NAMES[player.gamemode];
  btnNewWorld.disabled = !!flight;
  btnMapToggle.disabled = !!flight;
  btnModeSurvival.classList.toggle('active', player.gamemode === 'survival');
  btnModeCreative.classList.toggle('active', player.gamemode === 'creative');
  btnModeSpectator.classList.toggle('active', player.gamemode === 'spectator');
  if (btnPerspective) btnPerspective.textContent = PERSPECTIVE_NAMES[player.perspective];
  refreshBiomeTeleportOptions();
  if (biomeTeleportSelect) biomeTeleportSelect.disabled = !!flight || !biomeTeleportSelect.options.length;
  if (btnBiomeTeleport) btnBiomeTeleport.disabled = !!flight || !biomeTeleportSelect?.options.length;
  const p = player.pos;
  const region = flight ? flightLabel() : world.regionAt(Math.floor(p.x), Math.floor(p.z));
  menuInfo.textContent = `${locationName()} · ${region} · ${body ? '星区种子 ' + galaxy.seed : '地形种子 ' + seed}`;
}

btnResume.addEventListener('click', closeMenu);
btnModeSurvival.addEventListener('click', () => setGameMode('survival'));
btnModeCreative.addEventListener('click', () => setGameMode('creative'));
btnModeSpectator.addEventListener('click', () => setGameMode('spectator'));
if (btnPerspective) btnPerspective.addEventListener('click', cyclePerspective);
if (btnBiomeTeleport) btnBiomeTeleport.addEventListener('click', teleportToSelectedBiome);
btnMapToggle.addEventListener('click', () => {
  settings.minimap = !settings.minimap;
  applySettings();
  refreshMenuUI();
});
btnMapZoom.addEventListener('click', () => {
  settings.mapZoom = settings.mapZoom >= 3 ? 1 : settings.mapZoom + 1;
  renderMiniMap();
  refreshMenuUI();
});
btnMapMobs.addEventListener('click', () => {
  settings.mapMarkers = !settings.mapMarkers;
  refreshMenuUI();
});
btnPassiveSpawn.addEventListener('click', () => {
  settings.passiveSpawn = !settings.passiveSpawn;
  applySettings();
  if (settings.passiveSpawn && !flight && world.planet.faunaDensity > 0) {
    const curPassives = mobs.list.filter((m) => !m.dead && !m.type.hostile).length;
    landingFauna = Math.max(landingFauna, initialPassiveCount(world.planet.faunaDensity) - curPassives);
  }
  refreshMenuUI();
});
btnHostileSpawn.addEventListener('click', () => {
  settings.hostileSpawn = !settings.hostileSpawn;
  applySettings();
  refreshMenuUI();
});
fovRange.addEventListener('input', () => {
  settings.fov = +fovRange.value;
  applySettings();
  fovVal.textContent = settings.fov;
});
rdRange.addEventListener('input', () => {
  settings.renderDist = +rdRange.value;
  applySettings();
  rdVal.textContent = settings.renderDist;
});
const vdRange = document.getElementById('vdRange');
const vdVal = document.getElementById('vdVal');
if (vdRange) {
  vdRange.addEventListener('input', () => {
    settings.viewDist = +vdRange.value;
    applySettings();
    vdVal.textContent = settings.viewDist;
  });
}
senRange.addEventListener('input', () => {
  settings.sensitivity = +senRange.value / 100;
  applySettings();
  senVal.textContent = senRange.value + '%';
});
btnSmoothLight.addEventListener('click', () => {
  settings.smoothLighting = !settings.smoothLighting;
  applySettings();
  refreshMenuUI();
});
btnSunShadows.addEventListener('click', () => {
  settings.sunShadows = !settings.sunShadows;
  applySettings();
  refreshMenuUI();
});
brightRange.addEventListener('input', () => {
  settings.brightness = +brightRange.value / 100;
  applySettings();
  brightVal.textContent = brightRange.value;
});
btnSaveGame.addEventListener('click', () => {
  btnSaveGame.textContent = saveGame() ? '已保存 ✓' : '保存失败';
  setTimeout(() => { btnSaveGame.textContent = '立即保存'; }, 1200);
});
btnFull.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
});
let newWorldArmed = false;
btnNewWorld.addEventListener('click', () => {
  if (!newWorldArmed) {
    newWorldArmed = true;
    btnNewWorld.textContent = '再点一次清除本星球的地表改动';
    setTimeout(() => { newWorldArmed = false; btnNewWorld.textContent = '重置当前地表'; }, 3000);
    return;
  }
  if (!saveGame()) { btnNewWorld.textContent = '保存失败，重试'; return; }
  departing = true;
  const url = currentUrl();
  url.searchParams.set('new', '1');
  location.replace(url);
});

// ---------- 应用设置 ----------
function applySettings() {
  camera.fov = settings.fov;
  camera.updateProjectionMatrix();
  world.renderDist = settings.renderDist;
  player.sensitivity = settings.sensitivity;
  mobs.passiveSpawning = settings.passiveSpawn;
  mobs.hostileSpawning = settings.hostileSpawn;
  mobs.clearByKind({ passive: !settings.passiveSpawn, hostile: !settings.hostileSpawn });
  world.setSmoothLighting(settings.smoothLighting);
  if (incoming) {
    incoming.world.renderDist = settings.renderDist;
    incoming.world.setSmoothLighting(settings.smoothLighting);
  }
  lightUniforms.uBrightness.value = settings.brightness;
  if (!settings.sunShadows) lightUniforms.uSunShadowStrength.value = 0;
  recomputeFog();
  document.getElementById('mapWrap').classList.toggle('hidden', !settings.minimap);
}

// ---------- 小地图（右上角） ----------
const MAP_PX = 128;
const mapCanvas = document.createElement('canvas'); // 离屏：地形层
mapCanvas.width = mapCanvas.height = MAP_PX;
const mctx = mapCanvas.getContext('2d');
const mapView = document.getElementById('minimap'); // 可见层（含方向箭头）
mapView.width = mapView.height = MAP_PX;
const vctx = mapView.getContext('2d');

// 方块俯视颜色
const MAP_COLORS = [];
{
  const C = (id, r, g, b) => { MAP_COLORS[id] = [r, g, b]; };
  C(BLOCK.GRASS, 106, 170, 64); C(BLOCK.DIRT, 134, 96, 67);
  C(BLOCK.STONE, 125, 125, 125); C(BLOCK.COBBLE, 108, 108, 108);
  C(BLOCK.SAND, 219, 207, 163); C(BLOCK.LOG, 102, 81, 50);
  C(BLOCK.LEAVES, 52, 90, 32); C(BLOCK.PLANKS, 162, 130, 78);
  C(BLOCK.GLASS, 170, 205, 220); C(BLOCK.WATER, 56, 105, 197);
  C(BLOCK.BEDROCK, 60, 60, 60); C(BLOCK.COAL_ORE, 82, 82, 84);
  C(BLOCK.IRON_ORE, 130, 110, 100); C(BLOCK.GOLD_ORE, 168, 145, 85);
  C(BLOCK.DIAMOND_ORE, 105, 195, 185); C(BLOCK.WOOL, 232, 232, 232);
  C(BLOCK.FURNACE, 105, 105, 105); C(BLOCK.LAMP_OFF, 122, 52, 46);
  C(BLOCK.LAMP_ON, 250, 170, 70); C(BLOCK.CROP1, 70, 120, 40);
  C(BLOCK.CROP2, 90, 140, 50); C(BLOCK.CROP3, 200, 170, 70);
  C(BLOCK.SNOW, 235, 238, 246); C(BLOCK.SNOW_LAYER, 242, 246, 252); C(BLOCK.ICE, 132, 190, 227);
  C(BLOCK.CACTUS, 70, 130, 50);
  C(BLOCK.CRAFTING_TABLE, 166, 130, 76); C(BLOCK.FARMLAND, 110, 72, 44);
  C(BLOCK.SAPLING, 58, 132, 40); C(BLOCK.TALL_GRASS, 88, 158, 54);
  C(BLOCK.JUNGLE_SAPLING, 48, 138, 38); C(BLOCK.ACACIA_SAPLING, 126, 142, 48);
  C(BLOCK.MANGROVE_SAPLING, 52, 118, 48); C(BLOCK.DARK_OAK_SAPLING, 38, 86, 32);
  C(BLOCK.POPLAR_SAPLING, 138, 166, 50); C(BLOCK.BIRCH_SAPLING, 102, 158, 74);
  C(BLOCK.SPRUCE_SAPLING, 44, 90, 60); C(BLOCK.PINE_SAPLING, 52, 108, 76);
  C(BLOCK.FLOWER_YELLOW, 232, 200, 70); C(BLOCK.FLOWER_RED, 206, 70, 70);
  C(BLOCK.TORCH, 250, 172, 66); C(BLOCK.STONE_BRICKS, 138, 138, 138);
  C(BLOCK.DEEPSLATE, 78, 80, 86); C(BLOCK.LAVA, 238, 102, 28); C(BLOCK.MAGMA_BLOCK, 148, 62, 30);
  C(BLOCK.OBSIDIAN, 26, 20, 38); C(BLOCK.GRAVEL, 127, 122, 114);
  C(BLOCK.BLACKSTONE, 48, 42, 56); C(BLOCK.BASALT, 68, 72, 82); C(BLOCK.GRANITE, 152, 110, 98);
  C(BLOCK.JUNGLE_LOG, 92, 74, 46); C(BLOCK.ACACIA_LOG, 106, 100, 92); C(BLOCK.MANGROVE_LOG, 84, 56, 44);
  C(BLOCK.DARK_OAK_LOG, 62, 45, 28); C(BLOCK.POPLAR_LOG, 158, 162, 148); C(BLOCK.BIRCH_LOG, 224, 222, 214);
  C(BLOCK.SPRUCE_LOG, 68, 48, 32); C(BLOCK.PINE_LOG, 104, 66, 44);
  C(BLOCK.JUNGLE_LEAVES, 46, 118, 34); C(BLOCK.ACACIA_LEAVES, 118, 128, 46); C(BLOCK.MANGROVE_LEAVES, 42, 96, 48);
  C(BLOCK.DARK_OAK_LEAVES, 32, 74, 28); C(BLOCK.POPLAR_LEAVES, 118, 156, 46);
  C(BLOCK.POPLAR_LEAVES_GOLD, 214, 178, 52); C(BLOCK.POPLAR_LEAVES_AMBER, 202, 116, 44);
  C(BLOCK.BIRCH_LEAVES, 84, 136, 62);
  C(BLOCK.SPRUCE_LEAVES, 34, 72, 58); C(BLOCK.PINE_LEAVES, 42, 82, 50);
  C(BLOCK.MANGROVE_ROOTS, 78, 54, 38);
  C(BLOCK.MUD, 68, 62, 64); C(BLOCK.RED_SAND, 196, 110, 56); C(BLOCK.SAVANNA_GRASS, 154, 152, 66);
  C(BLOCK.PODZOL, 118, 84, 48); C(BLOCK.PERMAFROST, 96, 98, 108); C(BLOCK.TUNDRA_MOSS, 106, 124, 92);
  C(BLOCK.FERN, 48, 122, 46); C(BLOCK.DEAD_BUSH, 122, 84, 48); C(BLOCK.REED, 78, 124, 56);
}

let mapTimer = 0, mapLastX = 1e9, mapLastZ = 1e9;
let mapLatitudeSign = 1;

// 生物小地图颜色
const MAP_MOB_COLORS = {
  pig: '#f0a5a2', sheep: '#f0f0f0', cow: '#8a6a4a',
  chicken: '#fff3c4', duck: '#3ca370', goose: '#ffffff',
  zombie: '#e03c3c',
};

/** 渲染地形层（只读已生成区块，随探索逐渐展开） */
function renderMiniMap() {
  const scale = settings.mapZoom;
  const half = MAP_PX / 2;
  const px = Math.floor(player.pos.x), pz = Math.floor(player.pos.z);
  mapLatitudeSign = world.surfacePoint(player.pos.x, player.pos.z).flipZ ? -1 : 1;
  const img = mctx.createImageData(MAP_PX, MAP_PX);
  const d = img.data;
  let lastKey = '', lastC = null;
  for (let j = 0; j < MAP_PX; j++) {
    for (let i = 0; i < MAP_PX; i++) {
      const wx = px + (i - half) * scale;
      const wz = pz + (j - half) * scale * mapLatitudeSign;
      const ck = world.key(Math.floor(wx / CHUNK), Math.floor(wz / CHUNK));
      if (ck !== lastKey) { lastKey = ck; lastC = world.chunks.get(ck); }
      let col = null, sy = 0, topId = 0;
      const column = world.blockIndex(wx, 0, wz);
      if (lastC) {
        for (let y = HEIGHT - 1; y >= 0; y--) {
          const id = lastC.data[y * CHUNK * CHUNK + column];
          if (id !== 0) { topId = id; col = MAP_COLORS[id]; sy = y; break; }
        }
      } else {
        const summary = world.mapColumns.get(ck);
        if (summary) {
          const packed = summary[column];
          if (packed) { topId = packed & 0xff; col = MAP_COLORS[topId]; sy = packed >>> 8; }
        }
      }
      if (topId === BLOCK.WATER) {
        const wt = world.waterColorAt(wx, wz);
        col = [Math.round(wt[0] * 214), Math.round(wt[1] * 232), Math.round(wt[2] * 240)];
      }
      const k = (j * MAP_PX + i) * 4;
      if (col) {
        // 高度明暗（越高越亮）
        const sh = Math.min(1.15, Math.max(0.72, 0.85 + (sy - 44 - DEPTH) * 0.003));
        d[k] = col[0] * sh; d[k + 1] = col[1] * sh;
        d[k + 2] = col[2] * sh; d[k + 3] = 255;
      } else {
        d[k] = 26; d[k + 1] = 34; d[k + 2] = 46; d[k + 3] = 255; // 未探索
      }
    }
  }
  mctx.putImageData(img, 0, 0);
}

/** 合成可见层：地形 + 生物/掉落物标记 + 玩家方向箭头 + 指北 */
function drawMapComposite() {
  vctx.drawImage(mapCanvas, 0, 0);
  const half = MAP_PX / 2;
  const scale = settings.mapZoom;
  const px = player.pos.x, pz = player.pos.z;

  if (settings.mapMarkers) {
    // 掉落物：黄色小点
    vctx.fillStyle = '#ffe94a';
    for (const d of drops.items) {
      const image = world.nearestSurfacePoint(d.mesh.position.x, d.mesh.position.z, px, pz);
      const dx = (image.x - px) / scale + half;
      const dz = (image.z - pz) * mapLatitudeSign / scale + half;
      if (dx >= 1 && dx < MAP_PX - 1 && dz >= 1 && dz < MAP_PX - 1) {
        vctx.fillRect(dx - 1, dz - 1, 2, 2);
      }
    }
    // 下落中的方块：灰点
    vctx.fillStyle = '#c8c8c8';
    for (const f of drops.falling) {
      const image = world.nearestSurfacePoint(f.mesh.position.x, f.mesh.position.z, px, pz);
      const dx = (image.x - px) / scale + half;
      const dz = (image.z - pz) * mapLatitudeSign / scale + half;
      if (dx >= 1 && dx < MAP_PX - 1 && dz >= 1 && dz < MAP_PX - 1) {
        vctx.fillRect(dx - 1, dz - 1, 2, 2);
      }
    }
    // 生物：按类型着色（僵尸更大更显眼）
    for (const m of mobs.list) {
      const image = world.nearestSurfacePoint(m.pos.x, m.pos.z, px, pz);
      const dx = (image.x - px) / scale + half;
      const dz = (image.z - pz) * mapLatitudeSign / scale + half;
      if (dx < 2 || dx > MAP_PX - 2 || dz < 2 || dz > MAP_PX - 2) continue;
      if (m.typeName === 'zombie') {
        vctx.fillStyle = 'rgba(0,0,0,0.55)';
        vctx.fillRect(dx - 3, dz - 3, 6, 6);
        vctx.fillStyle = MAP_MOB_COLORS[m.typeName] || '#fff';
        vctx.fillRect(dx - 2, dz - 2, 4, 4);
      } else {
        vctx.fillStyle = MAP_MOB_COLORS[m.typeName] || '#fff';
        vctx.fillRect(dx - 1.5, dz - 1.5, 3, 3);
      }
    }
  }

  const th = Math.atan2(-Math.sin(player.yaw), mapLatitudeSign * Math.cos(player.yaw));
  vctx.save();
  vctx.translate(MAP_PX / 2, MAP_PX / 2);
  vctx.rotate(th);
  vctx.fillStyle = '#fff';
  vctx.strokeStyle = '#000';
  vctx.lineWidth = 1;
  vctx.beginPath();
  vctx.moveTo(0, -7);
  vctx.lineTo(5, 6);
  vctx.lineTo(0, 3);
  vctx.lineTo(-5, 6);
  vctx.closePath();
  vctx.fill();
  vctx.stroke();
  vctx.restore();
  vctx.fillStyle = '#fff';
  vctx.font = 'bold 10px monospace';
  vctx.fillText('N', 3, 11);
}

// 读档恢复设置 → 应用
applySettings();
updateDayNight();
if (session.flightState) {
  resumeFlight(session.flightState);
} else if (departingArchive) {
  player.pos.y = Math.max(player.pos.y, HANDOFF_ALTITUDE);
  player.syncCamera();
  alignOrbitView();
  leaveAtmosphere();
}
refreshMenuUI(); // 同步按钮初始文字
applyGameModeUI(); // 同步当前模式的 HUD（创造隐藏生命/氧气，旁观隐藏快捷栏）
updateStartLabel();
if (!flight) renderMiniMap();

if (arriving || departingArchive) {
  enterGame();
  showModeToast(departingArchive ? '已进入星区 · 点击锁定视角' : `已着陆 · ${body.name} · 点击锁定视角`);
  // 页面切换后浏览器会释放指针锁。着陆即可移动，再次点击地表可锁定视角。
  canvas.addEventListener('click', () => {
    if (gameState === 'playing' && !document.pointerLockElement) canvas.requestPointerLock()?.catch(() => {});
  }, { once: true });
}

// ---------- 输入 ----------
window.addEventListener('keydown', (e) => {
  if (e.code === 'F5') {
    // 游戏内拦截浏览器刷新；仅在地表游玩/暂停菜单中切换视角。
    if (gameState !== 'menu') {
      e.preventDefault();
      if (!e.repeat && (gameState === 'playing' || gameState === 'paused')) cyclePerspective();
    }
    return;
  }
  if (gameState === 'starmap') {
    if (e.code === 'Escape' || e.code === 'KeyG') {
      e.preventDefault();
      if (!e.repeat) closeStarMap();
    }
    return;
  }
  // 输入框内打字时不触发游戏快捷键；物品库搜索框自己处理 Esc/Enter
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) {
    if (e.code !== 'Escape' || e.target.value) return;
  }
  if (gameState === 'sign') {
    if (e.code === 'Escape') closeSign(false);
    return;
  }
  if (e.code === 'KeyG' && !e.repeat) {
    openStarMap();
    return;
  }
  if (e.code === 'KeyE') {
    if (gameState === 'playing' && player.gamemode !== 'spectator') { openInventory(); return; }
    if (gameState === 'inventory') { closeInventory(); return; }
    if (gameState === 'container') { closeContainer(); return; }
  }
  if (e.code === 'KeyF' && !e.repeat && gameState === 'playing' && player.gamemode === 'survival'
    && !flight && orbitalAddress()) {
    if (player.vehicle) boats.dismount(player);
    player.toggleShuttle();
    return;
  }
  if (e.code === 'F4' && gameState === 'playing') {
    // 原版 F3+F4 模式切换的简化：F4 循环 生存 → 创造 → 旁观
    e.preventDefault();
    const idx = GAME_MODES.indexOf(player.gamemode);
    setGameMode(GAME_MODES[(idx + 1) % GAME_MODES.length]);
    return;
  }
  if (e.code === 'Escape') {
    if (gameState === 'container') closeContainer();
    else if (gameState === 'inventory') closeInventory();
    else if (gameState === 'paused') closeMenu();
    else if (gameState === 'playing' && !document.pointerLockElement) openMenu();
    // 指针锁定中的 Esc 由浏览器消费：退出锁定后经 pointerlockchange 打开菜单
  }
  if (e.code === 'KeyM' && gameState !== 'menu' && !flight) {
    // 小地图开关
    settings.minimap = !settings.minimap;
    applySettings();
    refreshMenuUI();
  }
  if (!flight && e.code === 'KeyN' && !e.repeat) setLocalTime(timeOfDay + 0.5);
  if (e.code.startsWith('Digit')) {
    const n = +e.code.slice(5);
    if (n >= 1 && n <= 9) selectSlot(n - 1);
  }
  if (e.code === 'F3') {
    e.preventDefault();
    info.classList.toggle('hidden');
  }
});
document.addEventListener('wheel', (e) => {
  if (gameState === 'playing') selectSlot(player.slotIndex + (e.deltaY > 0 ? 1 : -1));
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- 主循环 ----------
let last = performance.now();
let frames = 0, fpsTime = last, fps = 0;

function flightLabel() {
  if (player.isSpectator) return '旁观飞行';
  return player.isCreative ? '创造飞行' : '生存 · 起降舱';
}

function updateFlightHint() {
  let hint = '';
  if (!flight && orbitalAddress()) {
    if (player.isSpectator) hint = '旁观 · 长按空格或仰头向前飞，穿出大气层';
    else if (player.isCreative) hint = player.fly ? '创造飞行 · 空格升空 · Shift 下降' : '创造 · F 或双击空格开启飞行';
    else if (player.inShuttle) hint = player.autoLand
      ? '起降舱 · 正在下降 · F 或空格取消'
      : '起降舱 · 空格升空 · Shift 下降 · F 自动着陆';
    else hint = '生存 · 按 F 登上起降舱，长按空格升空';
  }
  const hintWaypoint = hint && body ? waypoint : null;
  if (lastFlightHint?.text === hint && lastFlightHint.waypoint === hintWaypoint) return;
  lastFlightHint = { text: hint, waypoint: hintWaypoint };
  if (hintWaypoint) {
    const target = galaxy.getSystem(hintWaypoint.systemId);
    const planet = target?.planets.find(p => p.id === hintWaypoint.planetId);
    if (target) hint += ` · 航点 ${planet ? target.name + '/' + planet.name : target.name}`;
  }
  spaceHud.setLaunchHint(hint);
}

function orbitalAddress() {
  return body ? { system, body } : session.archiveOrbit;
}

function alignOrbitView() {
  const address = orbitalAddress();
  if (!address) return;
  if (!surfaceOrbit) {
    if (archive) {
      const size = address.body.sizeBlocks;
      chartOffset.set(Math.round(player.pos.x / size) * size, Math.round(player.pos.z / size) * size);
    } else {
      chartOffset.set(0, 0);
    }
    surfaceOrbit = new SpaceFlight({ galaxy, ...address, player, surfaceMode: true, time: simulationSeconds });
    if (waypoint) markFlightTarget(surfaceOrbit);
  }
  const observer = chartOffset.x || chartOffset.y ? {
    pos: { x: player.pos.x - chartOffset.x, y: player.pos.y, z: player.pos.z - chartOffset.y },
    yaw: player.yaw, pitch: player.pitch, roll: player.roll, camera,
  } : player;
  surfaceOrbit.followSurface(address.system, address.body, observer, simulationSeconds);
  planetView.prepare(address.body, observer.pos.x, observer.pos.z);
  planetView.warmResources(renderer, surfaceOrbit, camera, scene);
  if (player.pos.y + SURFACE_EYE < LOWER_SKY) planetView.preview.warm(observer.pos.x, observer.pos.z, 1.2);
}

function markFlightTarget(orbit) {
  const target = waypoint && galaxy.getSystem(waypoint.systemId);
  orbit.setTarget(target, target?.planets.find(p => p.id === waypoint.planetId));
}

function resumeFlight(checkpoint) {
  departurePose = takeoffPose();
  frozenSurface = save ?? {};
  player.setSpaceFlight(true);
  flight = new SpaceFlight({ galaxy, system, body, player, checkpoint, time: simulationSeconds });
  if (waypoint) markFlightTarget(flight);
  hand.setVisible(false);
  spaceHud.show();
  spaceHud.update(flight.status());
  updateFlightHint();
}

function leaveArchive() {
  // 保留历史地表自己的角色与完整建筑。轨道视图已从这颗宿主行星的切平面绘制。
  const snapshot = gameSnapshot();
  pendingArchiveSave = { config: archive.config, snapshot };
  const host = session.archiveOrbit;
  const traveler = host.save;
  archive = null;
  system = host.system;
  body = host.body;
  seed = body.seed;
  frozenSurface = traveler ?? {};
  departurePose = traveler?.player ?? {};
  restoreInventory(traveler);
  applySavedSettings(traveler?.settings);
  player.hp = traveler?.player?.hp ?? 20;
  player.air = traveler?.player?.air ?? player.airMax;
  selectSlot(traveler?.player?.slotIndex ?? 0);
  planetSelect.dispatchEvent(new Event('change'));
  applySettings();
}

function leaveAtmosphere() {
  if (archive) leaveArchive();
  // 保存的是出发地姿态；releaseSurface 只变换基底，镜头仍看向原来的方向。
  departurePose ??= takeoffPose();
  frozenSurface ??= surfaceData();
  flight = surfaceOrbit;
  surfaceOrbit = null;
  flight.releaseSurface();
  player.setSpaceFlight(true);
  if (!waypoint && flight.target) waypoint = { systemId: flight.target.system.id, planetId: flight.target.body?.id ?? null };
  const staged = stageVoyage({ flight: flight.snapshot() });
  hand.setVisible(false);
  spaceHud.show();
  spaceHud.update(flight.status());
  updateFlightHint();
  updateStartLabel();
  refreshMenuUI();
  syncAddress();
  if (!staged) showModeToast('本次进度未保存');
}

function sameSurface(nextSystem, nextBody) {
  return residentSurface && system?.id === nextSystem.id && residentSurface.id === nextBody.id;
}

function retireWorld(old) {
  old.scene.removeFromParent();
  old.onSetBlock = null;
  retiredSurfaces.push(old.disposeSteps());
}

function releaseRetiredSurfaces() {
  if (!retiredSurfaces.length) return;
  const end = performance.now() + 0.8;
  do {
    if (retiredSurfaces[0].next().done) retiredSurfaces.shift();
  } while (retiredSurfaces.length && performance.now() < end);
}

function warmApproach(near) {
  if (incoming && (!near || !incoming.matches(near.system, near.body))) {
    incoming.discard(retireWorld);
    incoming = null;
  }
  if (!near || near.y > APPROACH_ALTITUDE) return;
  const x = near.entryX ?? near.x, z = near.entryZ ?? near.z;
  planetView.prepare(near.body, x, z);
  planetView.preview.warm(x, z, 1.2);
  if (sameSurface(near.system, near.body)) {
    if (arrivingTerrain) arrivingTerrain.step(x, z, true);
    else terrainStream.step(x, z);
    planetView.warmChunk(renderer, terrainStream.completedChunk, scene.fog);
    return;
  }
  if (!incoming) {
    const saved = voyage.surface(near.system, near.body);
    incoming = new ArrivalTerrain(near.system, near.body, loadSurface(near.body, near.body.seed, null, false), saved);
  }
  incoming.step(x, z);
  planetView.warmChunk(renderer, incoming.preloader.completedChunk, scene.fog);
}

function adoptIncoming() {
  const next = incoming;
  incoming = null;
  terrainStream.cancel();
  for (const key of signMeshes.keys()) removeSignMesh(...key.split(',').map(Number));
  mobs.clear(); boats.clear(); drops.clear();
  retireWorld(world);
  arrivingTerrain = next;
  system = next.system;
  body = next.body;
  seed = body.seed;
  world = next.world;
  terrainStream = next.preloader;
  residentSurface = body;
  chartOffset.set(0, 0);
  scene.add(world.scene);
  // 若从紧贴大气的存档恢复，可以先用远景和安全的临时重生点，脚下地形继续生成。
  spawn = next.spawn ?? new THREE.Vector3(8.5, world.heightAt(8, 8) + 1.01, 8.5);
  player.spawn.copy(spawn);
  player.world = world;
  playerModel.world = world;
  mobs.world = world;
  boats.world = world;
  drops.world = world;
  water = new WaterSim(world, { onWash: washAwayLoot });
  world.onSetBlock = onSurfaceBlockChange;
  pendingBoats = Array.isArray(next.saved?.boats) ? [...next.saved.boats] : [];
  savedDetails = null;
  landingFauna = settings.passiveSpawn ? initialPassiveCount(world.planet.faunaDensity) : 0;
  randomTickAccum = randomTickCount = 0;
  mapLastX = mapLastZ = Infinity;
  clouds.reset(seed, world.surfaceSize);
  distantTerrain.reset();
  configureSurfaceSky();
}

function enterAtmosphere(destination) {
  const { system: nextSystem, body: nextBody, entry } = destination;
  if (waypoint?.systemId === nextSystem.id && (!waypoint.planetId || waypoint.planetId === nextBody.id)) waypoint = null;
  const staged = stageVoyage({ nextSystem, nextBody, entry: { ...entry, flying: true } });
  if (!sameSurface(nextSystem, nextBody)) {
    adoptIncoming();
  } else if (settings.passiveSpawn && world.planet.faunaDensity > 0) {
    let nearbyPassives = 0;
    for (const m of mobs.list) {
      if (m.dead || m.type.hostile) continue;
      const img = world.nearestSurfacePoint(m.pos.x, m.pos.z, entry.x, entry.z);
      if (Math.hypot(entry.x - img.x, entry.z - img.z) <= 80) nearbyPassives++;
    }
    landingFauna = Math.max(landingFauna, initialPassiveCount(world.planet.faunaDensity) - nearbyPassives);
  }
  surfaceOrbit = flight;  // 入轨与进大气共用同一套球体、纹理、太阳和星空
  flight = null;
  departurePose = frozenSurface = null;
  player.setSpaceFlight(false);
  player.pos.set(entry.x, entry.y, entry.z);
  player.vel.set(0, 0, 0);
  player.yaw = entry.yaw;
  player.pitch = entry.pitch;
  player.setSurfaceRoll(entry.roll ?? 0, entry.y);
  player.syncCamera();
  if (destination.remainingSeconds > 0) player.update(destination.remainingSeconds);
  rebasePlayerChart();
  updateDayNight();
  playerModel.update(0, player, worldLight, gameState === 'playing');
  surfaceOrbit.setTarget(null);
  if (waypoint) markFlightTarget(surfaceOrbit);
  updateFlightHint();
  updateStartLabel();
  refreshMenuUI();
  syncAddress();
  if (!staged) showModeToast('本次进度未保存');
}

// 只在普通地表渲染路径采样阴影：高空合成会平移整个场景，阴影矩阵不再适用。
function updateSurfaceShadows(enabled) {
  if (!enabled || !settings.sunShadows) {
    lightUniforms.uSunShadowStrength.value = 0;
    return;
  }
  const captured = sunShadows.capture({
    worldScene: world.scene,
    entityScene: surfaceEntities,
    world,
    center: player.pos,
    sunDirection: localSun,
  });
  if (captured) lightUniforms.uSunShadowRange.value = sunShadows.range;
  lightUniforms.uSunShadowStrength.value = captured ? 1 : 0;
}

function renderSurface() {
  updateFlightHint();
  const eyeY = player.pos.y + SURFACE_EYE;
  const lowGround = eyeY < LOWER_SKY && fallbackTerrain === 0;
  // 低空（包括飞行/旁观）都是普通场景渲染，可使用与场景坐标一致的阴影贴图。
  if (!orbitalAddress() || lowGround) {
    spaceHud.hide();
    distantTerrain.update(world, player.pos.x, player.pos.z, settings.renderDist, settings.viewDist);
    updateSurfaceShadows(true);
    renderer.render(scene, camera);
    hand.render();
    return;
  }
  updateSurfaceShadows(false);
  if (eyeY >= PREPARE_HEIGHT || fallbackTerrain > 0 || !surfaceOrbit || planetView.warmPhase <= 5) alignOrbitView();
  const mix = smoothBand(eyeY, HANDOFF_ALTITUDE - 46, HANDOFF_ALTITUDE - 18);
  spaceHud.blend(mix);
  if (mix > 0) {
    const status = surfaceOrbit.status();
    const position = { x: player.pos.x - chartOffset.x, y: eyeY, z: player.pos.z - chartOffset.y };
    const velocity = surfaceVelocityToOrbit(orbitalAddress().body, position, player.vel);
    status.speed = gameState === 'playing' ? Math.hypot(velocity.x, velocity.y, velocity.z) : 0;
    status.location = `${orbitalAddress().body.name} · ${hasSurfaceAtmosphere() ? '高层大气' : '近地轨道'}`;
    spaceHud.update(status);
  }
  if (distantTerrain.mesh) distantTerrain.mesh.visible = false;
  planetView.render(renderer, scene, camera, surfaceOrbit, world, {
    sun, skyBodies, stars: starMat, entities: surfaceEntities, skyColor, light: worldLight, chartOffset,
    system: orbitalAddress().system, fallbackTerrain,
  });
  hand.render();
}

// 只平移完整经度圈/双纬度图幅，保持过极时的镜头方向和按键连续。
function rebasePlayerChart() {
  const size = world.surfaceSize;
  if (size === null) return;
  const p = player.pos;
  const x = wrapSurfaceX(p.x, size), z = wrapSurfaceX(p.z, size * 2);
  if (x === p.x && z === p.z) return;
  if (player.mining) {
    player.mining.x += x - p.x;
    player.mining.z += z - p.z;
  }
  p.x = x;
  p.z = z;
  player.syncCamera();
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.1);
  last = now;

  const active = gameState === 'playing';
  if (!document.hidden && (active || gameState === 'starmap')) advanceClock(dt);
  releaseRetiredSurfaces();
  if (flight) {
    if (!active) player.clearInput();
    const destination = flight.update(dt, active, simulationSeconds);
    warmApproach(flight.nearSurface() ?? (destination && { ...destination.entry, system: destination.system, body: destination.body }));
    if (destination) {
      enterAtmosphere(destination);
      renderSurface();
    } else {
      spaceHud.update(flight.status());
      renderer.render(flight.scene, flight.camera);
    }
    return;
  }
  if (active) {
    // 接近方块高度前，等待落点附近的存档改动恢复完毕。
    if (!arrivingTerrain?.restore || player.isSpectator || player.pos.y > HEIGHT + 8) player.update(dt);
    else player.vel.set(0, 0, 0);
    rebasePlayerChart();
    if (!departing && player.fly && orbitalAddress() && player.pos.y >= HANDOFF_ALTITUDE
      && (player.vel.y > 0 || player.pos.y > HANDOFF_ALTITUDE + 1)) {
      alignOrbitView();
      leaveAtmosphere();
      renderer.render(flight.scene, flight.camera);
      return;
    }
  } else {
    player.clearInput();
  }
  updateSignPositions();
  if (arrivingTerrain) {
    const progress = arrivingTerrain.step(player.pos.x, player.pos.z, true);
    if (player.pos.y > LOWER_SKY + 4) planetView.warmChunk(renderer, terrainStream.completedChunk, scene.fog);
    if (!progress?.ready) fallbackTerrain = 1;
    if (arrivingTerrain.spawn && arrivingTerrain.spawn !== spawn) {
      spawn = arrivingTerrain.spawn;
      player.spawn.copy(spawn);
    }
    if (!arrivingTerrain.restore && !savedDetails) restoreSurfaceAttachments();
    if (!arrivingTerrain.restore && pendingMode) setGameMode(pendingMode.mode, { toast: pendingMode.toast });
    if (progress?.complete) arrivingTerrain = null;
  } else {
    const streamTerrain = player.isSpectator || (player.fly && player.pos.y >= PREPARE_HEIGHT);
    world.update(player.pos.x, player.pos.z, streamTerrain ? terrainStream : undefined);
  }
  if (fallbackTerrain && terrainStream.status().ready) fallbackTerrain = Math.max(0, fallbackTerrain - dt * 3);
  updateDayNight();
  clouds.update(dt, player.pos.x, player.pos.z);
  const groundActive = !arrivingTerrain?.restore && player.pos.y < LOWER_SKY;
  if (groundActive) {
    processWaterQueue(now);
    processRandomTicks(dt);
    updateUnderwaterFrame();
    savedDetails?.step(player.pos.x, player.pos.z);
    if (pendingBoats.length) boats.load([pendingBoats.pop()]);
    if (active && landingFauna > 0 && settings.passiveSpawn && terrainStream.status().ready
      && (!player.fly || player.pos.y < world.heightAt(Math.floor(player.pos.x), Math.floor(player.pos.z)) + 28)) {
      mobs.initialSpawn(player, 1);
      landingFauna--;
    }
  }
  drawAir();
  if (active && groundActive) {
    drops.update(dt, player, inventory);
    boats.update(dt, player.pos);
    mobs.update(dt, player, worldLight < 0.5, worldLight);
  }

  // 挖掘进度裂纹
  const m = active ? player.mining : null;
  if (m) {
    crackMesh.visible = true;
    crackMesh.position.set(m.x + 0.5, m.y + 0.5, m.z + 0.5);
    const stage = Math.min(4, Math.floor(m.progress * 5));
    if (crackMat.map !== crackTex[stage]) crackMat.map = crackTex[stage];
  } else {
    crackMesh.visible = false;
  }

  const t = active ? player.getTarget() : null;
  highlight.visible = !!t;
  if (t) {
    const h = t.id === BLOCK.SNOW_LAYER ? Math.min(8, (world.getMeta(t.x, t.y, t.z) & 7) + 1) / 8 : 1;
    highlight.scale.set(1, h, 1);
    highlight.position.set(t.x + 0.5, t.y + h * 0.5, t.z + 0.5);
  }

  // 小地图：地形层按需刷新，箭头层每帧合成
  if (settings.minimap && player.pos.y < LOWER_SKY + 26) {
    mapTimer += dt;
    const flipZ = world.surfacePoint(player.pos.x, player.pos.z).flipZ;
    if (mapTimer > 2.5 || flipZ !== (mapLatitudeSign < 0)
      || Math.hypot(player.pos.x - mapLastX, player.pos.z - mapLastZ) > 4) {
      mapTimer = 0;
      mapLastX = player.pos.x;
      mapLastZ = player.pos.z;
      renderMiniMap();
    }
    drawMapComposite();
  }

  hand.setVisible(active && player.canInteract && player.perspective === 'first'
    && player.pos.y + SURFACE_EYE < LOWER_SKY + 2);
  if (active) hand.update(dt, player, world, worldLight);
  playerModel.update(dt, player, worldLight, active);
  renderSurface();

  frames++;
  if (now - fpsTime > 500) {
    fps = Math.round(frames * 1000 / (now - fpsTime));
    frames = 0;
    fpsTime = now;
  }
  if (frames % 5 === 0) {
    const p = player.pos;
    const h24 = (6 + timeOfDay * 24) % 24;
    const hh = String(Math.floor(h24)).padStart(2, '0');
    const mm = String(Math.floor((h24 % 1) * 60)).padStart(2, '0');
    const held = inventory.slots[player.slotIndex];
    const region = world.regionAt(Math.floor(p.x), Math.floor(p.z));
    const location = world.surfacePoint(p.x, p.z);
    const eclipseText = skyBodies.eclipseLabel && skyBodies.eclipse?.coverage > 0.03 && localSun.y > 0.02
      ? `   ${skyBodies.eclipseLabel} ${Math.round(skyBodies.eclipse.coverage * 100)}%` : '';
    info.textContent =
      `地方时 ${hh}:${mm}   FPS ${fps}   地形种子 ${seed}\n` +
      (body ? `${locationName()}   ${system.star.spectralType}   ${body.orbitAU.toFixed(2)} AU${eclipseText}\n` : '历史地表\n') +
      `${world.planet.label}   地貌 ${region}\n` +
      `坐标 ${location.x.toFixed(1)} / ${p.y.toFixed(1)} / ${location.z.toFixed(1)}\n` +
      `区块 ${world.chunks.size} 已加载   掉落物 ${drops.count}\n` +
      `模式 ${GAME_MODE_NAMES[player.gamemode]}${player.fly && player.gamemode !== 'spectator' ? ' · 飞行' : ''}${fallback ? ' · 自由光标' : ''} | 手持 ${held ? nameOf(held.id) : '空手'} | 生物 ${mobs.count}`;
  }
}

function restoreSurfaceAttachments() {
  const airEdits = new Map();
  for (const [ck, edits] of world.edits) {
    const p = ck.split('|');
    const bx = (+p[0]) * CHUNK, bz = (+p[1]) * CHUNK;
    for (const [lk, id] of edits) {
      if (id !== BLOCK.AIR) continue;
      const q = lk.split(',');
      airEdits.set(`${bx + (+q[0])},${+q[1]},${bz + (+q[2])}`, 1);
    }
  }
  savedDetails = new SurfaceDetails(world, {
    sign: refreshSignMesh,
    water: (x, y, z) => water.schedule(x, y, z, 50, BLOCK.WATER),
    lava: (x, y, z) => water.schedule(x, y, z, 200, BLOCK.LAVA),
    airEdits,
    airEdit: (x, y, z) => {
      for (const [dx, dy, dz] of NEIGHBORS) {
        const nid = world.peekBlock(x + dx, y + dy, z + dz);
        if (nid === BLOCK.WATER) water.schedule(x + dx, y + dy, z + dz, 50, BLOCK.WATER);
        else if (nid === BLOCK.LAVA) water.schedule(x + dx, y + dy, z + dz, 200, BLOCK.LAVA);
      }
    },
  });
}
restoreSurfaceAttachments();
saveGame();
requestAnimationFrame(loop);

// 调试钩子：?debug=1 时暴露内部对象，便于在控制台/自动化中检查游戏状态
if (qs.get('debug')) {
  window.MC = {
    player, renderer, BLOCKS, matOpaque, matTrans, lightUniforms, clouds, sunShadows,
    galaxy, starMap, openStarMap,
    get world() { return world; }, get scene() { return flight?.scene ?? scene; },
    get camera() { return flight?.camera ?? camera; }, get flight() { return flight; },
    get surfaceOrbit() { return surfaceOrbit; }, get incoming() { return incoming; },
    get system() { return system; }, get body() { return body; }, get waypoint() { return waypoint; },
    inventory, drops, invUI, containerUI, hand, playerModel,
    signGroup, boats,
    cyclePerspective,
    getLight(x, y, z) { return { sky: world.getSkyLight(x, y, z), block: world.getBlockLight(x, y, z) }; },
    get water() { return water; },
    get timeOfDay() { return timeOfDay; },
    get simulationSeconds() { return simulationSeconds; },
    get sunDirection() { return localSun.clone(); },
    setTime: setLocalTime,
    tickDayNight(dt) {
      if (!Number.isFinite(dt) || dt < 0) return;
      advanceClock(dt);
      if (flight) flight.update(0, false, simulationSeconds);
      else updateDayNight();
    },
    give(id, n = 1) { inventory.add(id, n); },
    get gameState() { return gameState; },
    get gamemode() { return player.gamemode; },
    setGameMode(mode) { return setGameMode(mode); },
    start() { enterGame(); },
    pause() { openMenu(); },
    openInventory,
    openCraftingTable,
    openContainer,
    closeContainer,
    openSign,
    closeSign,
    refreshSignMesh,
    mobs,
    setHp(n) { player.hp = Math.max(0, Math.min(20, n)); drawHearts(); },
    pumpWater() { water.pump(); },
    pumpGrow() { pumpGrowthEverywhere(); },
    tickRandom(n = 1) { for (let i = 0; i < n; i++) randomTickPass(); },
    get randomTickAccum() { return randomTickAccum; },
    get randomTickCount() { return randomTickCount; },
    tickUnderwater() { updateUnderwaterFrame(); },
    drawAir() { drawAir(); },
    get waterQueueLength() { return water.queueLength; },
    save: saveGame,
    drawMap() { drawMapComposite(); },
  };
}
