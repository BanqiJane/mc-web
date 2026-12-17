import * as THREE from 'three';
import { findBody, systemBodies } from './galaxy.js';
import { hash2 } from './noise.js';
import {
  bodyOrientation, bodySpinAxis, moonOrbitBasis, planetOrbitBasis, rotationAngularSpeed, unrotateBodyVector,
} from './orbits.js';
import { eclipseCoverage } from './eclipse.js';
import { buildOrbitalSurfaceMap, createOrbitalSurfaceMapJob } from './space-terrain.js';
import { atmosphereOuterAltitude, atmosphereStrength } from './planets.js';
import { createAtmosphereMesh, updateAtmosphereView } from './surface-preview.js';
import {
  APPROACH_ALTITUDE, ATMOSPHERIC_CLIMB_SPEED, ATMOSPHERIC_FLIGHT_SPEED, HANDOFF_ALTITUDE, SURFACE_EYE, cameraRight,
  orbitRadiusAtHeight, smoothBand, spaceToSurface, surfaceCoordinates, surfaceFlightSpeedFactor, surfaceHeightAtRadius,
  surfaceToSpace, surfaceVelocityToOrbit,
} from './planet-frame.js';
import {
  SPACE_UNITS_PER_LY, flightForward, readFlightCheckpoint, spacePlanetEntryRadius, spacePlanetOrbit,
  movingSphereEntryFraction, spacePlanetPosition, spacePlanetRadius, spacePlanetVelocity, spaceSystemPosition, spaceSystemRadius,
  sphereEntryFraction, vectorHeading,
} from './space-navigation.js';

const QUERY_RADIUS = 32;
const QUERY_INTERVAL = SPACE_UNITS_PER_LY * 0.45;
const SYSTEM_DETAIL_RANGE = 15600;
const TEXTURE_BUDGET = 1.5;
const BACKDROP_STARS = 1800;
const SPACE_UP = new THREE.Vector3(0, 1, 0);

const PLANET_LIGHT = {
  life: ['#78c8ee', 0.8],
  ocean: ['#7dcbff', 0.6],
  desert: ['#e4b582', 0],
  mineral: ['#9294b4', 0],
  ice: ['#b5dff5', 0.33],
  scorched: ['#ff8a4d', 0],
};

const SPHERE_VERTEX = /* glsl */ `
  varying vec3 spherePoint;
  varying vec2 surfaceUV;
  void main() {
    spherePoint = normalize(position);
    surfaceUV = vec2(1.0 - uv.x, uv.y);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PLANET_FRAGMENT = /* glsl */ `
  #define MAX_OCCLUDERS 5
  varying vec3 spherePoint;
  varying vec2 surfaceUV;
  uniform sampler2D surfaceMap;
  uniform vec3 airColor, sunlight, eyeDirection, sunColor, eclipseTint;
  uniform float cloudCover, airStrength, mapSeed, bodyRadius, sunAngularRadius;
  uniform vec4 occluders[MAX_OCCLUDERS];
  uniform int occluderCount;

  float hash(vec3 value) {
    vec3 p = fract(value * 0.1031 + mapSeed);
    p += dot(p, p.yzx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float noise3(vec3 p) {
    vec3 f = fract(p);
    vec3 i = floor(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }
  // 太阳圆盘与遮挡天体圆盘的重叠面积比（均为视半径，弧度）。
  float discCoverage(float separation, float sunRadius, float occluderRadius) {
    if (occluderRadius <= 0.0 || sunRadius <= 0.0) return 0.0;
    if (separation >= sunRadius + occluderRadius) return 0.0;
    if (occluderRadius >= sunRadius && separation <= occluderRadius - sunRadius) return 1.0;
    if (sunRadius > occluderRadius && separation <= sunRadius - occluderRadius) {
      return occluderRadius * occluderRadius / (sunRadius * sunRadius);
    }
    float d = max(separation, 1e-5);
    float r1 = sunRadius, r2 = occluderRadius;
    float a1 = acos(clamp((d * d + r1 * r1 - r2 * r2) / (2.0 * d * r1), -1.0, 1.0));
    float a2 = acos(clamp((d * d + r2 * r2 - r1 * r1) / (2.0 * d * r2), -1.0, 1.0));
    float overlap = r1 * r1 * (a1 - sin(a1) * cos(a1)) + r2 * r2 * (a2 - sin(a2) * cos(a2));
    return clamp(overlap / (3.14159265359 * r1 * r1), 0.0, 1.0);
  }
  void main() {
    vec3 n = normalize(spherePoint);
    // 逐像素计算卫星/行星影锥：从该表面点射向恒星的光线是否穿过其他天体。
    float coverage = 0.0;
    vec3 surfacePoint = n * bodyRadius;
    for (int i = 0; i < MAX_OCCLUDERS; i++) {
      if (i >= occluderCount) break;
      vec4 occluder = occluders[i];
      vec3 toOccluder = occluder.xyz - surfacePoint;
      float distance = length(toOccluder);
      if (occluder.w <= 0.0 || distance <= occluder.w) continue;
      vec3 direction = toOccluder / distance;
      float facing = dot(direction, sunlight);
      if (facing <= 0.0) continue;
      float occluderAngularRadius = asin(clamp(occluder.w / distance, 0.0, 1.0));
      float separation = acos(clamp(facing, -1.0, 1.0));
      float blocked = discCoverage(separation, max(sunAngularRadius, 0.0001), occluderAngularRadius);
      coverage = 1.0 - (1.0 - coverage) * (1.0 - blocked);
    }
    float direct = 1.0 - 0.985 * coverage;
    vec3 directColor = mix(sunColor, eclipseTint, coverage);
    float textureDetail = noise3(n * 37.0 + vec3(2.0, 0.0, 5.0));
    vec3 ground = texture2D(surfaceMap, surfaceUV).rgb * (0.84 + 0.32 * textureDetail);
    float clouds = smoothstep(0.58, 0.89, noise3(n * vec3(9.0, 17.0, 9.0) + 21.0) * 0.77 + textureDetail * 0.23);
    ground = mix(ground, vec3(0.81, 0.89, 0.96), cloudCover * clouds);
    float day = smoothstep(-0.12, 0.82, dot(n, sunlight)) * direct;
    float rim = pow(1.0 - max(0.0, dot(n, eyeDirection)), 3.8);
    vec3 color = ground * (0.19 + 0.89 * day) * mix(vec3(1.0), directColor, 0.24 * day);
    color += airColor * rim * (0.2 + 0.47 * day) * airStrength;
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function vector(point) {
  return new THREE.Vector3(point.x, point.y, point.z);
}

function createLayout(system, time) {
  const center = vector(spaceSystemPosition(system));
  const star = { system, body: null, center, radius: spaceSystemRadius(system) };
  const planets = systemBodies(system).map(body => ({
    system, body, center: vector(spacePlanetPosition(system, body, time)),
    orientation: bodyOrientation(system, body, time),
    radius: spacePlanetEntryRadius(body), orbit: spacePlanetOrbit(system, body),
  }));
  const radius = Math.max(star.radius, ...planets.map(planet => planet.center.distanceTo(center) + planet.radius));
  return { system, center, star, planets, radius };
}

function surfaceTexture({ pixels, width, height }) {
  const surfaceMap = new THREE.DataTexture(pixels, width, height);
  surfaceMap.wrapS = THREE.RepeatWrapping;
  surfaceMap.colorSpace = THREE.SRGBColorSpace;
  surfaceMap.generateMipmaps = true;
  surfaceMap.minFilter = THREE.LinearMipmapLinearFilter;
  surfaceMap.magFilter = THREE.LinearFilter;
  surfaceMap.needsUpdate = true;
  return surfaceMap;
}

function makePlanetMaterial(planet, star) {
  const { body } = planet;
  const [fallbackAir, fallbackCloud] = PLANET_LIGHT[body.config.type];
  const profile = body.config.atmosphere;
  const hasAtmosphere = profile?.hasAtmosphere !== false;
  const air = profile?.airColor ?? fallbackAir;
  const cloudCover = hasAtmosphere ? (profile?.cloudCover ?? fallbackCloud) : 0;
  const strength = atmosphereStrength(profile);
  // 小比例底图也来自该行星本身，完整贴图就绪后一次替换。
  const surfaceMap = surfaceTexture(buildOrbitalSurfaceMap(body, 4, 2));
  return new THREE.ShaderMaterial({
    vertexShader: SPHERE_VERTEX,
    fragmentShader: PLANET_FRAGMENT,
    uniforms: {
      surfaceMap: { value: surfaceMap },
      airColor: { value: new THREE.Color(air) },
      sunlight: { value: new THREE.Vector3() },
      eyeDirection: { value: new THREE.Vector3() },
      sunColor: { value: new THREE.Color(star.system.star.color) },
      cloudCover: { value: cloudCover },
      airStrength: { value: hasAtmosphere ? (0.28 + 0.72 * cloudCover) * (0.35 + 0.65 * strength) : 0 },
      mapSeed: { value: (body.seed >>> 0) / 4294967296 },
      bodyRadius: { value: spacePlanetRadius(body) },
      sunAngularRadius: { value: 0 },
      eclipseTint: { value: new THREE.Color(body.isMoon ? '#c44b2c' : '#160b12') },
      occluders: {
        value: Array.from({ length: 5 }, () => new THREE.Vector4()),
      },
      occluderCount: { value: 0 },
    },
  });
}

function makeGlowTexture() {
  const width = 64;
  const pixels = new Uint8Array(width * width * 4).fill(255);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const radius = Math.hypot(2 * x / (width - 1) - 1, 2 * y / (width - 1) - 1);
      pixels[(y * width + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - radius) ** 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, width, width);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function makeBackdrop() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BACKDROP_STARS * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(BACKDROP_STARS * 3), 3));
  geometry.setDrawRange(0, 0);
  const stars = new THREE.Points(geometry, new THREE.PointsMaterial({
    size: 1.25, sizeAttenuation: false, vertexColors: true, depthWrite: false,
  }));
  stars.frustumCulled = false;
  stars.renderOrder = -1;
  return stars;
}

function fillBackdrop(stars, seed) {
  const { geometry } = stars;
  const start = geometry.drawRange.count;
  const end = Math.min(start + 360, BACKDROP_STARS);
  const { position, color } = geometry.attributes;
  if (start === end) return;
  for (let i = start; i < end; i++) {
    const a = hash2(i, 0, seed) * Math.PI * 2;
    const uniformY = 2 * hash2(i, 1, seed) - 1;
    const y = i > BACKDROP_STARS * 0.55 ? uniformY ** 3 * 0.28 + Math.sin(a) * 0.24 : uniformY;
    const horizontal = Math.sqrt(1 - y * y);
    position.setXYZ(i, 40200 * horizontal * Math.cos(a), y * 40200, 40200 * horizontal * Math.sin(a));
    const light = 0.08 + 0.56 * hash2(i, 2, seed) ** 2;
    color.setXYZ(i, light * 0.72, light * 0.81, light);
  }
  geometry.setDrawRange(0, end);
  position.needsUpdate = color.needsUpdate = true;
}

function disposeGroup(group, sharedGeometry) {
  group.traverse(node => {
    if (node.geometry && !node.isSprite && node.geometry !== sharedGeometry) node.geometry.dispose();
    node.material?.uniforms?.surfaceMap?.value.dispose();
    node.material?.dispose();
  });
  group.removeFromParent();
}

export class SpaceFlight {
  constructor({ galaxy, system, body, player, checkpoint = null, surfaceMode = false, time = 0 }) {
    this.galaxy = galaxy;
    this.player = player;
    this.time = Number.isFinite(time) ? time : 0;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#02050d');
    this.camera = new THREE.PerspectiveCamera(player.camera.fov, player.camera.aspect, 0.35, 250000);
    this.camera.rotation.order = 'YXZ';
    this.sphere = null;
    this.glow = null;
    this.sectorStars = null;
    this.backdrop = null;
    this.position = new THREE.Vector3();
    this.delta = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.systems = [];
    this.local = null;
    this.queryCenter = null;
    this.target = null;
    this.speed = 0;
    this.warning = null;
    this.surfaceView = null;
    this.surfaceChart = null;
    this.closeSurface = null;
    this.orbitRoll = 0;
    this.launchAscent = null;

    const state = readFlightCheckpoint(galaxy, checkpoint);
    if (surfaceMode) {
      this.trackSurface(system, body, player);
      this.syncCamera();
      return;
    }
    if (state) {
      this.position.copy(state);
      player.yaw = state.yaw;
      player.pitch = state.pitch;
      this.orbitRoll = state.roll ?? 0;
      this.surfaceChart = state.surfaceChart ?? null;
      if (state.targetSystemId) {
        const targetSystem = galaxy.getSystem(state.targetSystemId);
        this.setTarget(targetSystem, findBody(targetSystem, state.targetBodyId));
      }
    } else {
      this.followSurface(system, body, player);
      this.releaseSurface();
      const neighbor = createLayout(system, this.time).planets
        .filter(planet => planet.body.id !== body.id)
        .sort((a, b) => this.position.distanceToSquared(a.center) - this.position.distanceToSquared(b.center))[0];
      if (neighbor) this.setTarget(system, neighbor.body);
    }
    this.syncView();
  }

  get mapPosition() {
    return {
      x: this.position.x / SPACE_UNITS_PER_LY,
      y: this.position.y / SPACE_UNITS_PER_LY,
      z: this.position.z / SPACE_UNITS_PER_LY,
    };
  }

  get currentSystem() {
    return this.local?.layout.system ?? null;
  }

  followSurface(system, body, player = this.player, time = this.time) {
    if (Number.isFinite(time)) this.time = time;
    this.trackSurface(system, body, player);
    this.syncView();
  }

  trackSurface(system, body, player) {
    let view = this.surfaceView;
    if (view?.system.id !== system.id || view.body.id !== body.id) {
      view = { system, body, center: null, pose: null };
      this.surfaceView = view;
    }
    view.center = spacePlanetPosition(system, body, this.time);
    view.chart = { x: player.pos.x, z: player.pos.z };
    view.pose = surfaceToSpace(body, view.center, {
      x: player.pos.x, y: player.pos.y + SURFACE_EYE, z: player.pos.z,
      yaw: player.yaw, pitch: player.pitch, roll: player.roll ?? player.camera.rotation?.z,
    }, bodyOrientation(system, body, this.time));
    this.position.copy(view.pose);
  }

  releaseSurface() {
    if (!this.surfaceView) return;
    const { system, body, center, pose, chart } = this.surfaceView;
    this.surfaceChart = { systemId: system.id, bodyId: body.id, ...chart };
    this.player.yaw = pose.yaw;
    this.player.pitch = pose.pitch;
    this.orbitRoll = pose.roll;
    this.surfaceView = null;
    if (this.player.keys.Space) {
      const normal = this.position.clone().sub(center).normalize();
      this.launchAscent = { normal, keys: this.player.keys };
    }
    this.syncCamera();
  }

  chartReference(system, body) {
    const chart = this.surfaceChart;
    return chart?.systemId === system.id && chart.bodyId === body.id ? chart : null;
  }

  nearSurface() {
    if (!this.closeSurface) return null;
    const { planet, altitude } = this.closeSurface;
    const { system, body, center, radius, orientation } = planet;
    const relative = this.position.clone().sub(center);
    const fixedPosition = unrotateBodyVector(orientation, relative);
    const { x, z } = surfaceCoordinates(fixedPosition, body.sizeBlocks, this.chartReference(system, body));
    let entryX = x, entryZ = z;
    if (!this.surfaceView) {
      // 用地表坐标中的相对速度预热落点。与行星同步悬停时不预测入层。
      const spin = rotationAngularSpeed(system, body);
      const worldVelocity = this.velocity.clone().sub(spacePlanetVelocity(system, body, this.time))
        .add(new THREE.Vector3(relative.z * spin, 0, -relative.x * spin));
      const ray = vector(unrotateBodyVector(orientation, worldVelocity));
      if (ray.lengthSq() > 1e-12) {
        ray.setLength(relative.length() + radius);
        const origin = vector(fixedPosition);
        const fraction = sphereEntryFraction(origin, ray, new THREE.Vector3(), radius);
        if (fraction !== null) {
          const projected = surfaceCoordinates(origin.addScaledVector(ray, fraction), body.sizeBlocks, { x, z });
          entryX = projected.x;
          entryZ = projected.z;
        }
      }
    }
    return { system, body, x, y: altitude, z, entryX, entryZ };
  }

  snapshot() {
    const { x, y, z } = this.position;
    return {
      x, y, z, yaw: this.player.yaw, pitch: this.player.pitch,
      ...(Math.abs(this.orbitRoll) > 1e-5 ? { roll: this.orbitRoll } : {}),
      ...(this.surfaceChart ? { surfaceChart: { ...this.surfaceChart } } : {}),
      targetSystemId: this.target?.system.id ?? null,
      targetBodyId: this.target?.body?.id ?? null,
    };
  }

  setTarget(system, body = null, { aim = false } = {}) {
    if (!system) {
      this.target = null;
      return true;
    }
    const actualSystem = this.galaxy.getSystem(system.id);
    if (!actualSystem) return false;
    const actualBody = body ? findBody(actualSystem, body.id) : null;
    if (body && !actualBody) return false;
    const center = vector(actualBody ? spacePlanetPosition(actualSystem, actualBody, this.time) : spaceSystemPosition(actualSystem));
    this.target = { system: actualSystem, body: actualBody, center };
    if (aim && !this.surfaceView && center.distanceToSquared(this.position) > 1e-6) {
      const heading = vectorHeading(center.clone().sub(this.position));
      this.player.yaw = heading.yaw;
      this.player.pitch = heading.pitch;
      this.orbitRoll = 0;
      this.syncCamera();
    }
    return true;
  }

  prepareScene() {
    if (this.sphere) return;
    // 改成 surfaceFrame 使用的 Z 轴极点。顶点着色器翻转经度以对齐地表格坐标。
    this.sphere = new THREE.SphereGeometry(1, 56, 36).rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
    this.glow = makeGlowTexture();
    this.backdrop = makeBackdrop();
    this.sectorStars = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({
      size: 3.1, sizeAttenuation: false, vertexColors: true, depthWrite: false,
    }));
    this.sectorStars.frustumCulled = false;
    this.scene.add(this.backdrop, this.sectorStars);
  }

  refreshSystems() {
    const { x, y, z } = this.position;
    if (this.queryCenter
      && Math.hypot(x - this.queryCenter.x, y - this.queryCenter.y, z - this.queryCenter.z) < QUERY_INTERVAL) return;
    this.queryCenter = { x, y, z };
    const position = this.mapPosition;
    // 飞行时用完整三轴距离筛选局部星系和检测接触。
    this.systems = this.galaxy.systemsNear(position.x, position.y, position.z, QUERY_RADIUS);
    const oldLayouts = new Map(this.layouts?.map(layout => [layout.system.id, layout]));
    this.layouts = this.systems.map(system => oldLayouts.get(system.id) ?? createLayout(system, this.time));

    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(this.systems.length * 3);
    const colors = new Float32Array(positions.length);
    const color = new THREE.Color();
    this.systems.forEach((system, i) => color.set(system.star.color).multiplyScalar(0.84).toArray(colors, i * 3));
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.sectorStars.geometry.dispose();
    this.sectorStars.geometry = geometry;
  }

  createSystemView(layout) {
    const group = new THREE.Group();
    this.scene.add(group);
    const starMaterial = new THREE.MeshBasicMaterial({ color: layout.system.star.color, toneMapped: false });
    const star = new THREE.Mesh(this.sphere, starMaterial);
    star.scale.setScalar(layout.star.radius);
    group.add(star);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glow, color: layout.system.star.color, opacity: 0.8,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    halo.scale.setScalar(layout.star.radius * 6);
    // 稍靠前的光晕与恒星本身一起被近处行星挡住。
    group.add(halo);

    const pendingPlanets = [...layout.planets].sort((a, b) => a.center.distanceToSquared(this.position) - b.center.distanceToSquared(this.position));
    this.local = { group, halo, planetViews: [], layout, pendingPlanets };
  }

  addPlanetView() {
    const { group, layout, pendingPlanets, planetViews } = this.local;
    const planet = pendingPlanets.shift();
    if (!planet) return;
    const mesh = new THREE.Mesh(this.sphere, makePlanetMaterial(planet, layout.star));
    const radius = spacePlanetRadius(planet.body);
    mesh.scale.setScalar(radius);
    mesh.position.copy(planet.center).sub(layout.center);
    const atmosphereTop = atmosphereOuterAltitude(planet.body.config.atmosphere);
    const atmosphere = createAtmosphereMesh(planet.body, radius, orbitRadiusAtHeight(planet.body, atmosphereTop),
      layout.star.center.clone().sub(planet.center));
    atmosphere.position.copy(mesh.position);
    group.add(mesh, atmosphere);
    const ring = [];
    const basis = planet.body.isMoon
      ? moonOrbitBasis(planet.system, planet.body)
      : planetOrbitBasis(planet.body);
    const segments = planet.body.isMoon ? 72 : 128;
    for (let i = 0; i < segments; i++) {
      const angle = i / segments * Math.PI * 2;
      const cosine = Math.cos(angle), sine = Math.sin(angle);
      ring.push(new THREE.Vector3(
        (basis.u.x * cosine + basis.v.x * sine) * planet.orbit,
        (basis.u.y * cosine + basis.v.y * sine) * planet.orbit,
        (basis.u.z * cosine + basis.v.z * sine) * planet.orbit,
      ));
    }
    const orbitLine = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ring),
      new THREE.LineBasicMaterial({
        color: planet.body.isMoon ? '#9bb4d4' : '#6d91bb',
        transparent: true, opacity: planet.body.isMoon ? 0.14 : 0.16, depthWrite: false,
      }));
    group.add(orbitLine);
    const parentPlanet = planet.body.isMoon ? layout.planets.find(p => p.body.id === planet.body.parentId) ?? null : null;
    planetViews.push({ mesh, atmosphere, orbitLine, parentPlanet, planet, mapLevel: 0, mapJob: null, detailed: false });
  }

  syncCamera() {
    const fov = this.player.camera.fov;
    const aspect = this.player.camera.aspect;
    if (this.camera.fov !== fov || this.camera.aspect !== aspect) {
      this.camera.fov = fov;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    const pose = this.surfaceView?.pose;
    this.camera.rotation.set(pose?.pitch ?? this.player.pitch, pose?.yaw ?? this.player.yaw, pose?.roll ?? this.orbitRoll);
    this.camera.updateMatrixWorld();
  }

  refinePlanetMap(deadline) {
    const views = this.local.planetViews;
    const priority = this.surfaceView?.body ?? this.closeSurface?.planet.body;
    const system = this.surfaceView?.system ?? this.closeSurface?.planet.system;
    const nearView = priority && system?.id === this.local.layout.system.id
      ? views.find(view => view.planet.body.id === priority.id && !view.detailed)
      : null;
    const view = (nearView?.mapLevel === 0 ? nearView : null)
      ?? views.find(view => view.mapLevel === 0) ?? nearView ?? views.find(view => !view.detailed);
    if (!view) return;
    if (!view.mapJob) {
      view.mapJob = view.mapLevel === 0
        ? createOrbitalSurfaceMapJob(view.planet.body, 32, 16)
        : createOrbitalSurfaceMapJob(view.planet.body);
    }
    const job = view.mapJob;
    for (let rows = 0; rows < 12 && !job.ready && performance.now() < deadline; rows++) job.nextRow();
    if (!job.ready) return;
    // WebGL2 已分配的纹理不能现场扩大。CPU 像素按行写入，完整后切换一次尺寸。
    const uniform = view.mesh.material.uniforms.surfaceMap;
    const oldTexture = uniform.value;
    uniform.value = surfaceTexture(job);
    oldTexture.dispose();
    view.mapJob = null;
    view.mapLevel++;
    view.detailed = view.mapLevel === 2;
  }

  syncView() {
    this.prepareScene();
    const deadline = performance.now() + TEXTURE_BUDGET;
    this.refreshSystems();
    this.refreshOrbitalPositions();
    this.syncCamera();
    let nearest = null;
    let nearestDistance = Infinity;
    for (const layout of this.layouts) {
      const distance = layout.center.distanceToSquared(this.position);
      if (distance < nearestDistance) {
        nearest = layout;
        nearestDistance = distance;
      }
    }
    this.nearestSystem = nearest?.system ?? null;
    this.nearestDistance = Math.sqrt(nearestDistance);
    this.clearance = Infinity;
    this.closeSurface = null;
    for (const layout of this.layouts) {
      if (layout.center.distanceToSquared(this.position) > (layout.radius + 420) ** 2) continue;
      this.clearance = Math.min(this.clearance, this.position.distanceTo(layout.star.center) - layout.star.radius);
      for (const planet of layout.planets) {
        const radial = this.position.distanceTo(planet.center);
        this.clearance = Math.min(this.clearance, radial - planet.radius);
        const altitude = surfaceHeightAtRadius(planet.body, radial) - SURFACE_EYE;
        if (altitude <= APPROACH_ALTITUDE && (!this.closeSurface || altitude < this.closeSurface.altitude)) {
          this.closeSurface = { planet, altitude };
        }
      }
    }
    if (!this.surfaceView && this.closeSurface) {
      const { system, body, center, orientation } = this.closeSurface.planet;
      const relative = unrotateBodyVector(orientation, this.position.clone().sub(center));
      const coordinates = surfaceCoordinates(relative, body.sizeBlocks, this.chartReference(system, body));
      this.surfaceChart = { systemId: system.id, bodyId: body.id, ...coordinates };
    }
    const showLocal = nearestDistance <= SYSTEM_DETAIL_RANGE ** 2;
    if (this.local && (!showLocal || this.local.layout.system.id !== nearest.system.id)) {
      disposeGroup(this.local.group, this.sphere);
      this.local = null;
    }
    if (showLocal && !this.local) this.createSystemView(nearest);
    if (this.local) {
      this.addPlanetView();
      const { group, halo, layout } = this.local;
      group.position.copy(layout.center).sub(this.position);
      halo.position.copy(this.position).sub(layout.center).setLength(layout.star.radius * 0.5);
      for (const { mesh, atmosphere, orbitLine, parentPlanet, planet } of this.local.planetViews) {
        const { center, orientation } = planet;
        mesh.position.copy(center).sub(layout.center);
        mesh.quaternion.copy(orientation);
        atmosphere.position.copy(mesh.position);
        if (parentPlanet) orbitLine.position.copy(parentPlanet.center).sub(layout.center);
        const sunlight = atmosphere.material.uniforms.uSunlight.value.copy(layout.center).sub(center).normalize();
        const eyeDirection = mesh.material.uniforms.eyeDirection.value.copy(this.position).sub(center).normalize();
        eyeDirection.copy(unrotateBodyVector(orientation, eyeDirection));
        mesh.material.uniforms.sunlight.value.copy(unrotateBodyVector(orientation, sunlight));
        this.updateCelestialOccluders({ mesh, atmosphere, planet }, layout);
        updateAtmosphereView(atmosphere, this.position.distanceTo(planet.center));
      }
      this.refinePlanetMap(deadline);
    }
    fillBackdrop(this.backdrop, this.galaxy.seed);
    // 相机和背景星层停在原点。渲染只接触相对位置，远离家园时也不会丢失浮点精度。
    const stars = this.sectorStars.geometry.attributes.position;
    this.layouts.forEach((layout, i) => {
      if (this.local?.layout.system.id === layout.system.id) stars.setXYZ(i, 0, 0, 1e6);
      else stars.setXYZ(i, layout.center.x - this.position.x, layout.center.y - this.position.y, layout.center.z - this.position.z);
    });
    stars.needsUpdate = true;
  }

  /**
   * 把会挡住恒星的天体送入行星着色器：行星收集自己的卫星，
   * 卫星收集主星与兄弟卫星。这样日食、月食和卫星凌日都来自真实轨道位置。
   */
  updateCelestialOccluders(view, layout) {
    const { planet, mesh, atmosphere } = view;
    const { body, center, orientation } = planet;
    const uniforms = mesh.material.uniforms;
    const bodyRadius = spacePlanetRadius(body);
    uniforms.bodyRadius.value = bodyRadius;
    const sunDistance = Math.max(1e-6, layout.star.center.distanceTo(center));
    uniforms.sunAngularRadius.value = Math.asin(Math.min(1, layout.star.radius / sunDistance));
    let candidates;
    if (body.isMoon) {
      const parent = layout.planets.find(other => other.body.id === body.parentId);
      const siblings = layout.planets.filter(other => other.body.isMoon
        && other.body.parentId === body.parentId && other.body.id !== body.id);
      candidates = parent ? [parent, ...siblings] : siblings;
    } else {
      candidates = layout.planets.filter(other => other.body.isMoon && other.body.parentId === body.id);
    }
    const slots = uniforms.occluders.value;
    const worldOccluders = [];
    let count = 0;
    for (const other of candidates) {
      if (!other || count >= slots.length) continue;
      const relative = other.center.clone().sub(center);
      const local = unrotateBodyVector(orientation, relative);
      const radius = spacePlanetRadius(other.body);
      slots[count].set(local.x, local.y, local.z, radius);
      worldOccluders.push({ position: other.center, radius, body: other.body });
      count++;
    }
    uniforms.occluderCount.value = count;
    // 大气壳取星下点处的太阳可见度，月全食时整圈大气会随之变暗。
    const toSun = layout.star.center.clone().sub(center).normalize();
    const subsolar = center.clone().addScaledVector(toSun, bodyRadius);
    const eclipse = eclipseCoverage(subsolar, layout.star.center, layout.star.radius, worldOccluders);
    atmosphere.material.uniforms.uSunVisibility.value = 1 - 0.94 * eclipse.coverage;
  }

  refreshOrbitalPositions() {
    for (const layout of this.layouts) {
      if (layout.center.distanceToSquared(this.position) > (SYSTEM_DETAIL_RANGE + layout.radius) ** 2) continue;
      for (const planet of layout.planets) {
        planet.center.copy(spacePlanetPosition(planet.system, planet.body, this.time));
        planet.orientation = bodyOrientation(planet.system, planet.body, this.time);
      }
    }
    if (this.target?.body) {
      const { system, body, center } = this.target;
      center.copy(spacePlanetPosition(system, body, this.time));
    }
  }

  movement() {
    const { keys, yaw, pitch } = this.player;
    const forward = flightForward(yaw, pitch);
    const thrust = Number(!!keys.KeyW) - Number(!!keys.KeyS);
    const strafe = Number(!!keys.KeyD) - Number(!!keys.KeyA);
    const vertical = Number(!!keys.Space) - Number(!!(keys.ShiftLeft || keys.ShiftRight));
    const close = this.closeSurface;
    const radial = close ? this.position.clone().sub(close.planet.center).normalize() : null;
    const blend = close ? smoothBand(close.altitude, HANDOFF_ALTITUDE, APPROACH_ALTITUDE) : 1;
    let up = this.launchAscent?.normal ?? SPACE_UP;
    if (radial && !this.launchAscent && blend < 1) {
      // 以四元数旋转升降轴，行星背面也不会因相反向量插值而失去升力。
      const rotation = new THREE.Quaternion().setFromUnitVectors(radial, SPACE_UP);
      up = radial.clone().applyQuaternion(new THREE.Quaternion().slerp(rotation, blend));
    }
    const right = cameraRight(yaw, pitch, this.orbitRoll);
    this.delta.set(
      thrust * forward.x + strafe * right.x + vertical * up.x,
      thrust * forward.y + strafe * right.y + vertical * up.y,
      thrust * forward.z + strafe * right.z + vertical * up.z,
    );
    const emptySpace = THREE.MathUtils.smoothstep(this.nearestDistance, 5250, 24000);
    const departure = THREE.MathUtils.smoothstep(this.clearance, 15, 276);
    const speed = keys.KeyR ? 270 + departure * 510 + emptySpace * 21900 : 90 + departure * 168 + emptySpace * 4800;
    this.delta.normalize().multiplyScalar(speed);
    if (close && blend < 1) {
      const { system, body, center, orientation } = close.planet;
      const pose = spaceToSurface(body, center, { x: this.position.x, y: this.position.y, z: this.position.z, yaw, pitch },
        this.chartReference(system, body), orientation);
      const local = flightForward(pose.yaw, pose.pitch);
      const x = thrust * local.x + strafe * Math.cos(pose.yaw);
      const y = thrust * local.y + vertical;
      const z = thrust * local.z - strafe * Math.sin(pose.yaw);
      const factor = surfaceFlightSpeedFactor(HANDOFF_ALTITUDE, keys.KeyR) / Math.max(1, Math.hypot(x, y, z));
      this.delta.multiplyScalar(blend).addScaledVector(surfaceVelocityToOrbit(body, pose, {
        x: x * ATMOSPHERIC_FLIGHT_SPEED * factor,
        y: y * ATMOSPHERIC_CLIMB_SPEED * factor,
        z: z * ATMOSPHERIC_FLIGHT_SPEED * factor,
      }, orientation), 1 - blend);
    }
    return this.delta;
  }

  carryWithSurface(time, planet) {
    if (!planet) return { spin: 0, axis: SPACE_UP };
    const { system, body, center } = planet;
    const follow = 1 - smoothBand(this.closeSurface.altitude, HANDOFF_ALTITUDE, APPROACH_ALTITUDE);
    const spin = -rotationAngularSpeed(system, body) * (time - this.time) * follow;
    const axis = vector(bodySpinAxis(system, body)).normalize();
    const nextCenter = vector(spacePlanetPosition(system, body, time));
    const offset = this.position.clone().sub(center).add(this.delta);
    this.delta.add(offset.clone().applyAxisAngle(axis, spin).sub(offset))
      .addScaledVector(nextCenter.sub(center), follow);
    return { spin, axis };
  }

  firstContact(time, carrier, spin, spinAxis = SPACE_UP) {
    const length = this.delta.length();
    let hit = null;
    let fraction = Infinity;
    for (const layout of this.layouts) {
      if (layout.center.distanceToSquared(this.position) > (layout.radius + length) ** 2) continue;
      for (const contact of [layout.star, ...layout.planets]) {
        const nextCenter = contact.body ? spacePlanetPosition(contact.system, contact.body, time) : contact.center;
        let startOffset, relativeDelta, entry;
        if (contact === carrier && spin) {
          // 自转只改变方位，不会把圆弧上悬停的飞行者送进大气层。
          startOffset = this.position.clone().sub(contact.center);
          relativeDelta = this.position.clone().add(this.delta).sub(nextCenter)
            .applyAxisAngle(spinAxis, -spin).sub(startOffset);
          entry = sphereEntryFraction(startOffset, relativeDelta, new THREE.Vector3(), contact.radius);
        } else {
          entry = movingSphereEntryFraction(this.position, this.delta, contact.center, nextCenter, contact.radius);
        }
        if (entry !== null && entry < fraction) {
          fraction = entry;
          hit = { contact, fraction, startOffset, relativeDelta };
        }
      }
    }
    return hit;
  }

  update(dt, active, time = this.time + (active && Number.isFinite(dt) ? dt : 0)) {
    if (!Number.isFinite(time)) time = this.time;
    if (this.surfaceView) {
      this.followSurface(this.surfaceView.system, this.surfaceView.body, this.player, time);
      return null;
    }
    const seconds = Number.isFinite(dt) ? THREE.MathUtils.clamp(dt, 0, 0.15) : 0;
    const keys = this.player.keys;
    if (this.launchAscent && (!active || keys !== this.launchAscent.keys || !keys.Space)) this.launchAscent = null;
    this.speed = 0;
    this.velocity.set(0, 0, 0);
    this.warning = null;
    let landing = null;
    if (seconds > 0 && (active || time !== this.time)) {
      const altitude = this.closeSurface?.altitude ?? APPROACH_ALTITUDE;
      this.orbitRoll *= Math.exp(-seconds * 1.8 * smoothBand(altitude, HANDOFF_ALTITUDE, HANDOFF_ALTITUDE + 250));
      const delta = active ? this.movement().multiplyScalar(seconds) : this.delta.set(0, 0, 0);
      const propulsionSpeed = delta.length() / seconds;
      const carry = this.carryWithSurface(time, this.closeSurface?.planet);
      const { spin, axis } = carry;
      const hit = this.firstContact(time, this.closeSurface?.planet, spin, axis);
      let stop = hit?.fraction ?? 1;
      if (hit && !hit.contact.body) stop = Math.max(0, stop - 0.035 / delta.length());
      const start = this.position.clone();
      this.position.addScaledVector(delta, stop);
      this.player.yaw += spin * stop;
      this.launchAscent?.normal.applyAxisAngle(axis, spin * stop);
      if (hit) {
        const { contact, fraction, startOffset, relativeDelta } = hit;
        if (!contact.body) {
          this.warning = '已接近恒星表面';
        } else {
          const contactTime = this.time + (time - this.time) * fraction;
          const contactCenter = spacePlanetPosition(contact.system, contact.body, contactTime);
          if (startOffset) {
            this.position.copy(startOffset).addScaledVector(relativeDelta, fraction)
              .applyAxisAngle(axis, spin * fraction).add(contactCenter);
          }
          const entry = spaceToSurface(contact.body, contactCenter, {
            x: this.position.x, y: this.position.y, z: this.position.z,
            yaw: this.player.yaw, pitch: this.player.pitch, roll: this.orbitRoll,
          }, this.chartReference(contact.system, contact.body), bodyOrientation(contact.system, contact.body, contactTime));
          entry.y = Math.min(entry.y - SURFACE_EYE, HANDOFF_ALTITUDE - 1e-5);
          landing = { system: contact.system, body: contact.body, entry, remainingSeconds: seconds * (1 - fraction) };
          time = contactTime;
        }
      }
      this.velocity.copy(this.position).sub(start).multiplyScalar(1 / seconds);
      this.speed = propulsionSpeed * stop;
    }
    this.time = time;
    this.syncView();
    return landing;
  }

  bearing(center) {
    const inverseView = this.camera.quaternion.clone().invert();
    const view = center.clone().sub(this.position).applyQuaternion(inverseView);
    const depth = Math.max(1e-6, Math.abs(view.z) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    const x = view.x / (depth * this.camera.aspect), y = view.y / depth;
    const behind = view.z >= 0;
    const scale = Math.max(1, Math.abs(x), Math.abs(y));
    if (behind && Math.abs(x) + Math.abs(y) < 0.001) return { x: 1, y: 0, behind };
    return { x: x / scale, y: y / scale, behind };
  }

  status() {
    const { x, y, z } = this.mapPosition;
    const marker = this.target;
    const distance = marker ? marker.center.distanceTo(this.position) : null;
    return {
      x, y, z, systems: this.systems, nearestSystem: this.nearestSystem,
      location: this.currentSystem ? this.currentSystem.name + ' · 太空' : '星际空间',
      target: marker ? marker.system.name + (marker.body ? ' · ' + marker.body.name : '') : null,
      distance: distance === null ? null
        : distance >= SPACE_UNITS_PER_LY / 2 ? (distance / SPACE_UNITS_PER_LY).toFixed(2) + ' 光年'
          : Math.round(distance).toLocaleString('zh-CN') + ' 航行单位',
      bearing: marker ? this.bearing(marker.center) : null,
      speed: this.speed, warning: this.warning,
    };
  }

  dispose() {
    disposeGroup(this.scene, this.sphere);
    this.local = null;
    this.glow?.dispose();
    this.sphere?.dispose();
    this.scene.clear();
  }
}
