import * as THREE from 'three';
import { findBody, planetMoons } from './galaxy.js';
import { isTidallyLocked, orbitAngle, orbitPeriod, rotationAngle, rotationPeriod, solarDayPeriod } from './orbits.js';

const PLANET_COLORS = {
  life: '#9bda9c', mineral: '#b5becf', ocean: '#76bafa', desert: '#e4b578', ice: '#bcecf8',
  scorched: '#f07a4e',
};
const formatNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const MAP_FOV = 48;
const MAP_MIN_DISTANCE = 9;
const MAP_MAX_DISTANCE = 190;
const MAP_DEFAULT_DISTANCE = 48;
const MAP_MAX_VISIBLE = 280;
const MAP_LABEL_DISTANCE = 42;
const MAP_QUERY_LIMIT = 320;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function number(value) { return formatNumber.format(value); }

function atmosphereFact(atmosphere) {
  if (!atmosphere?.hasAtmosphere) return '无大气（真空）';
  if (atmosphere.tier === 'thin') return `稀薄大气 · 密度 ${number(atmosphere.density)}`;
  if (atmosphere.tier === 'variable') {
    return `稀薄至厚实大气 · 厚度 ${number(atmosphere.thickness)}× · 密度 ${number(atmosphere.density)}`;
  }
  return '有大气与云层';
}

function periodLabel(seconds) {
  const duration = Math.round(seconds);
  const hours = Math.floor(duration / 3600);
  const minutes = Math.floor(duration % 3600 / 60);
  const remaining = duration % 60;
  if (hours) return minutes ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
  if (minutes) return remaining ? `${minutes} 分钟 ${remaining} 秒` : `${minutes} 分钟`;
  return `${duration} 秒`;
}

function marker(className, label, color) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.style.setProperty('--star-color', color);
  const dot = document.createElement('i');
  dot.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = label;
  button.append(dot, text);
  return button;
}

/** 星点与光晕共用的软圆贴图。 */
function makeGlowTexture(size = 96) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const half = size / 2;
  const gradient = context.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.16, 'rgba(255,255,255,0.96)');
  gradient.addColorStop(0.38, 'rgba(255,255,255,0.42)');
  gradient.addColorStop(0.72, 'rgba(255,255,255,0.08)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** 选中、航点和当前位置的圆环贴图。 */
function makeRingTexture(dashed = false) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  context.strokeStyle = '#ffffff';
  context.lineWidth = 5;
  if (dashed) context.setLineDash([13, 10]);
  context.beginPath();
  context.arc(size / 2, size / 2, 52, 0, TAU);
  context.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeBackdropStars() {
  const count = 1100;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const u = Math.random() * 2 - 1;
    const angle = Math.random() * TAU;
    const radius = 640 + Math.random() * 360;
    const ring = Math.sqrt(1 - u * u);
    positions[i * 3] = radius * ring * Math.cos(angle);
    positions[i * 3 + 1] = radius * u;
    positions[i * 3 + 2] = radius * ring * Math.sin(angle);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0x9fc4e0, size: 1.35, sizeAttenuation: false,
    transparent: true, opacity: 0.55, depthWrite: false,
  });
  const stars = new THREE.Points(geometry, material);
  stars.frustumCulled = false;
  return stars;
}

function makeDashedLine(color, opacity) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const material = new THREE.LineDashedMaterial({
    color, transparent: true, opacity, dashSize: 2, gapSize: 1.4, depthWrite: false,
  });
  const line = new THREE.Line(geometry, material);
  line.frustumCulled = false;
  line.visible = false;
  return line;
}

function setLinePoints(line, start, end) {
  if (!line) return;
  if (!start || !end) {
    line.visible = false;
    return;
  }
  const length = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
  line.visible = length > 0.001;
  if (!line.visible) return;
  const position = line.geometry.attributes.position;
  position.setXYZ(0, start.x, start.y, start.z);
  position.setXYZ(1, end.x, end.y, end.z);
  position.needsUpdate = true;
  line.geometry.computeBoundingSphere();
  const dash = clamp(length / 70, 0.55, 7);
  line.material.dashSize = dash;
  line.material.gapSize = dash * 0.72;
  line.computeLineDistances();
}

export class StarMap {
  constructor(root, { onClose, onTravel, onWaypoint, getSimulationTime = () => 0 }) {
    this.root = root;
    this.onClose = onClose;
    this.onTravel = onTravel;
    this.onWaypoint = onWaypoint;
    this.getSimulationTime = getSimulationTime;
    this.mapFrame = null;
    this.tickMap = this.tickMap.bind(this);
    this.trip = null;
    this.map = null;
    this.mapState = null;
    this.viewport = null;
    this.visibleSystems = [];
    this.starObjects = new Map();
    this.hitSprites = [];
    this.systemMarkers = new Map();
    this.planetMarkers = new Map();
    this.query = null;
    this.sectorSignature = null;
    this.scaleDistance = null;
    this.centerLabel = '';
    this.hovered = null;
    this.pointers = new Map();
    this.drag = null;
    this.pinch = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.elements = {
      close: root.querySelector('#starMapClose'),
      location: root.querySelector('#starMapLocation'),
      count: root.querySelector('#starMapCount'),
      sector: root.querySelector('#starSectorPlot'),
      canvas: root.querySelector('#starSectorCanvas'),
      labels: root.querySelector('#starSectorLabels'),
      scale: root.querySelector('#starScale'),
      chartCenter: root.querySelector('#starChartCenter'),
      systems: root.querySelector('#starSystemList'),
      center: root.querySelector('#starCenterMap'),
      systemName: root.querySelector('#starSystemHeading'),
      spectrum: root.querySelector('#starSpectrum'),
      systemFacts: root.querySelector('#starSystemFacts'),
      orbits: root.querySelector('#starOrbitPlot'),
      planets: root.querySelector('#starPlanetList'),
      destination: root.querySelector('#starDestination'),
      planetFacts: root.querySelector('#starPlanetFacts'),
      periods: root.querySelector('#starPlanetPeriods'),
      status: root.querySelector('#starTravelStatus'),
      travel: root.querySelector('#btnTravelPlanet'),
      waypoint: root.querySelector('#btnStarWaypoint'),
    };
    this.panButtons = [...root.querySelectorAll('[data-pan]')];
    this.elements.close.addEventListener('click', () => this.onClose());
    this.elements.travel.addEventListener('click', () => this.travel());
    this.elements.waypoint.addEventListener('click', () => this.setWaypoint());
    this.elements.center.addEventListener('click', () => this.resetView());
    for (const button of this.panButtons) {
      const [x, y] = button.dataset.pan.split(',').map(Number);
      button.addEventListener('click', () => this.pan(x, y));
    }
    root.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (!this.isTravelling) this.onClose();
    });
    const { sector } = this.elements;
    sector.addEventListener('keydown', (event) => {
      const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, -1], ArrowUp: [0, 1] }[event.key];
      if (direction) {
        event.preventDefault();
        this.pan(...direction);
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        this.zoomBy(0.82);
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        this.zoomBy(1.22);
      }
    });
    sector.addEventListener('pointerdown', (event) => this.startDrag(event));
    sector.addEventListener('pointermove', (event) => this.updatePointer(event));
    sector.addEventListener('pointerup', (event) => this.endDrag(event, true));
    sector.addEventListener('pointercancel', (event) => this.endDrag(event, false));
    sector.addEventListener('lostpointercapture', (event) => this.endDrag(event, false));
    sector.addEventListener('pointerleave', () => {
      if (!this.drag && !this.pinch) this.setHover(null);
    });
    sector.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    sector.addEventListener('contextmenu', (event) => event.preventDefault());
    const resize = new ResizeObserver(() => {
      if (root.open) this.layoutSector();
    });
    resize.observe(sector);
  }

  get isTravelling() { return this.trip !== null; }

  get mapCamera() { return this.map?.camera ?? null; }

  initMap() {
    if (this.map) return;
    const { canvas } = this.elements;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(MAP_FOV, 1, 0.1, 1600);
    const starGroup = new THREE.Group();
    scene.add(starGroup);

    // 银道面参考网格。它跟随焦点平移，但不进入星空球。
    const grid = new THREE.GridHelper(240, 24, 0x3a627d, 0x1f3548);
    grid.material.transparent = true;
    grid.material.opacity = 0.24;
    grid.material.depthWrite = false;
    scene.add(grid);

    const backdrop = makeBackdropStars();
    scene.add(backdrop);

    const textures = {
      glow: makeGlowTexture(),
      ring: makeRingTexture(false),
      dashed: makeRingTexture(true),
    };
    const route = makeDashedLine(0x83e5e8, 0.8);
    const waypointLine = makeDashedLine(0xf8cb7e, 0.8);
    scene.add(route, waypointLine);

    const pilot = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.15, 0),
      new THREE.MeshBasicMaterial({ color: 0x7ce7f1, toneMapped: false }),
    );
    pilot.visible = false;
    const pilotRing = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.ring, color: 0x7ce7f1, transparent: true, opacity: 0.9,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    pilotRing.scale.setScalar(5.2);
    pilotRing.visible = false;
    scene.add(pilot, pilotRing);

    const travelDot = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.glow, color: 0xffffff, transparent: true, opacity: 1,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    travelDot.scale.setScalar(4.5);
    travelDot.visible = false;
    scene.add(travelDot);

    this.map = { renderer, scene, camera, starGroup, grid, backdrop, textures, route, waypointLine, pilot, pilotRing, travelDot };
    this.mapState = {
      focus: new THREE.Vector3(), yaw: 0.72, pitch: 0.5, distance: MAP_DEFAULT_DISTANCE,
    };
  }

  open({ galaxy, currentSystemId, currentPlanetId, currentLocationLabel, position, waypoint, canSetWaypoint = !!this.onWaypoint }) {
    if (this.root.open) return;
    this.galaxy = galaxy;
    this.currentSystem = galaxy.getSystem(currentSystemId);
    this.currentPlanet = findBody(this.currentSystem, currentPlanetId);
    this.position = [position?.x, position?.y, position?.z].every(Number.isFinite)
      ? { x: position.x, y: position.y, z: position.z }
      : this.currentSystem
        ? { x: this.currentSystem.x, y: this.currentSystem.y, z: this.currentSystem.z }
        : null;
    this.anchor = this.position ?? { x: 0, y: 0, z: 0 };
    this.elements.center.textContent = this.position ? '回到当前位置' : '回到家园星区';
    this.canSetWaypoint = canSetWaypoint && !!this.onWaypoint;
    this.waypointSystem = waypoint ? galaxy.getSystem(waypoint.systemId) : null;
    this.waypoint = this.waypointSystem
      ? { systemId: this.waypointSystem.id, planetId: waypoint.planetId ?? null }
      : null;
    this.system = null;
    this.viewport = null;
    this.systemMarkers = new Map();
    this.planetMarkers = new Map();
    this.visibleSystems = [];
    this.sectorSignature = null;
    this.query = null;
    this.scaleDistance = null;
    this.hovered = null;
    this.clearStarObjects();
    this.elements.location.textContent = this.currentPlanet
      ? `当前位置 · ${this.currentSystem.name} / ${this.currentPlanet.name}`
      : `当前位置 · ${currentLocationLabel ?? '历史地表'}`;
    this.root.showModal();
    this.initMap();
    this.resetView(false);

    const [nearest] = galaxy.systemsNear(this.anchor.x, this.anchor.y, this.anchor.z, 44, 1);
    const initial = this.waypointSystem ?? this.currentSystem ?? nearest ?? galaxy.getSystem(galaxy.homeSystemId);
    this.layoutSector();
    this.selectSystem(initial);
    if (this.waypoint && initial.id === this.waypoint.systemId) {
      this.selectPlanet(findBody(initial, this.waypoint.planetId));
    }
    if (this.mapFrame === null) this.mapFrame = requestAnimationFrame(this.tickMap);
  }

  close() {
    if (this.mapFrame !== null) {
      cancelAnimationFrame(this.mapFrame);
      this.mapFrame = null;
    }
    this.trip = null;
    delete this.root.dataset.travel;
    this.stopDrag();
    this.setHover(null);
    if (this.map) {
      setLinePoints(this.map.route, null, null);
      setLinePoints(this.map.waypointLine, null, null);
    }
    this.clearStarObjects();
    this.systemMarkers = new Map();
    this.visibleSystems = [];
    this.sectorSignature = null;
    this.query = null;
    this.root.close();
  }

  clearStarObjects() {
    for (const object of this.starObjects.values()) this.disposeStarObject(object);
    this.starObjects = new Map();
    this.hitSprites = [];
    this.elements.labels?.replaceChildren();
  }

  disposeStarObject(object) {
    object.group.removeFromParent();
    for (const sprite of [object.star, object.glow, object.selectedRing, object.waypointRing, object.currentRing]) {
      sprite.material?.dispose();
    }
    object.label.remove();
  }

  resetView(refresh = true) {
    if (!this.mapState) return;
    const focus = this.position ?? this.anchor;
    this.mapState.focus.set(focus.x, focus.y, focus.z);
    this.mapState.yaw = 0.72;
    this.mapState.pitch = 0.5;
    this.mapState.distance = MAP_DEFAULT_DISTANCE;
    this.query = null;
    if (refresh) {
      this.layoutSector();
      this.refreshVisibleSystems(true);
    }
  }

  pan(dx, dy) {
    if (this.isTravelling || !this.mapState) return;
    this.mapState.yaw -= dx * 0.34;
    this.mapState.pitch = clamp(this.mapState.pitch + dy * 0.28, -1.34, 1.34);
  }

  zoomBy(factor) {
    if (this.isTravelling || !this.mapState) return;
    this.mapState.distance = clamp(this.mapState.distance * factor, MAP_MIN_DISTANCE, MAP_MAX_DISTANCE);
    this.query = null;
  }

  onWheel(event) {
    if (this.isTravelling || !this.mapState) return;
    event.preventDefault();
    this.zoomBy(Math.exp(event.deltaY * 0.0012));
  }

  startDrag(event) {
    if (this.isTravelling || !this.mapState) return;
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    if (event.target.closest?.('button')) return;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.elements.sector.setPointerCapture(event.pointerId);
    if (this.pointers.size === 1) {
      this.drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        mode: event.button === 0 && !event.shiftKey ? 'orbit' : 'pan',
        moved: false,
      };
      this.elements.sector.dataset.dragging = '';
    } else if (this.pointers.size === 2) {
      this.beginPinch();
    }
  }

  beginPinch() {
    const [a, b] = [...this.pointers.values()];
    this.pinch = {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      zoom: this.mapState.distance,
    };
    this.drag = null;
  }

  updatePointer(event) {
    if (this.pointers.has(event.pointerId)) {
      this.updateDrag(event);
      return;
    }
    this.setHover(this.pickSystem(event));
  }

  updateDrag(event) {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.mapState.distance = clamp(this.pinch.zoom * (this.pinch.distance / distance), MAP_MIN_DISTANCE, MAP_MAX_DISTANCE);
      this.panPixels(center.x - this.pinch.center.x, center.y - this.pinch.center.y);
      this.pinch.center = center;
      this.query = null;
      return;
    }
    if (!this.drag || event.pointerId !== this.drag.id) return;
    const dx = event.clientX - this.drag.x;
    const dy = event.clientY - this.drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) this.drag.moved = true;
    if (this.drag.mode === 'orbit') {
      this.mapState.yaw -= dx * 0.006;
      this.mapState.pitch = clamp(this.mapState.pitch + dy * 0.005, -1.34, 1.34);
    } else {
      this.panPixels(dx, dy);
    }
    this.drag.x = event.clientX;
    this.drag.y = event.clientY;
  }

  panPixels(dx, dy) {
    if (!this.viewport || !this.mapState) return;
    const { height } = this.viewport;
    const scale = 2 * this.mapState.distance * Math.tan(MAP_FOV * DEG / 2) / Math.max(1, height);
    this.updateMapCamera();
    const right = new THREE.Vector3().setFromMatrixColumn(this.mapCamera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.mapCamera.matrixWorld, 1);
    this.mapState.focus.addScaledVector(right, -dx * scale);
    this.mapState.focus.addScaledVector(up, dy * scale);
    this.query = null;
  }

  endDrag(event, commit) {
    if (!this.pointers.has(event.pointerId)) return;
    const dragged = this.drag?.id === event.pointerId ? this.drag.moved : !!this.pinch;
    this.pointers.delete(event.pointerId);
    const { sector } = this.elements;
    if (sector.hasPointerCapture(event.pointerId)) sector.releasePointerCapture(event.pointerId);
    if (this.pointers.size === 0) {
      this.drag = null;
      this.pinch = null;
      delete sector.dataset.dragging;
      if (commit && !dragged) {
        const id = this.pickSystem(event);
        const system = id ? this.galaxy.getSystem(id) : null;
        if (system) this.selectSystem(system);
      }
      return;
    }
    if (this.pointers.size === 1) {
      const [id, point] = this.pointers.entries().next().value;
      this.pinch = null;
      this.drag = { id, x: point.x, y: point.y, mode: 'orbit', moved: true };
    }
  }

  stopDrag() {
    const { sector } = this.elements;
    for (const id of this.pointers.keys()) {
      if (sector.hasPointerCapture(id)) sector.releasePointerCapture(id);
    }
    this.pointers.clear();
    this.drag = null;
    this.pinch = null;
    delete sector.dataset.dragging;
  }

  pickSystem(event) {
    if (!this.map || !this.viewport || !this.hitSprites.length) return null;
    const rect = this.elements.sector.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointer.set(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.mapCamera);
    const hit = this.raycaster.intersectObjects(this.hitSprites, false)[0];
    return hit?.object.userData.systemId ?? null;
  }

  setHover(id) {
    if (this.hovered === id) return;
    this.hovered = id;
    this.elements.sector.style.cursor = id ? 'pointer' : '';
  }

  layoutSector() {
    const { sector } = this.elements;
    const { clientWidth: width, clientHeight: height } = sector;
    if (width < 80 || height < 70 || !this.map) return;
    const previous = this.viewport;
    const resized = !previous || previous.width !== width || previous.height !== height;
    this.viewport = { width, height };
    this.map.renderer.setSize(width, height, false);
    this.map.camera.aspect = width / height;
    this.map.camera.updateProjectionMatrix();
    this.updateMapCamera();
    if (resized || !this.query) this.refreshVisibleSystems(true);
    this.updateScale();
  }

  updateScale() {
    if (!this.viewport || !this.mapState) return;
    const { height } = this.viewport;
    const pixelsPerLy = height / (2 * this.mapState.distance * Math.tan(MAP_FOV * DEG / 2));
    const steps = [1, 2, 5, 10, 20, 50, 100, 200];
    let length = steps[0];
    for (const step of steps) if (step * pixelsPerLy <= 150) length = step;
    if (length * pixelsPerLy < 26) {
      length = steps.find((step) => step * pixelsPerLy >= 26) ?? steps.at(-1);
    }
    this.elements.scale.textContent = `${length} 光年`;
    this.elements.scale.style.width = `${length * pixelsPerLy}px`;
    this.scaleDistance = this.mapState.distance;
  }

  updateMapCamera() {
    if (!this.map || !this.mapState) return;
    const { focus, yaw, pitch, distance } = this.mapState;
    const horizontal = Math.cos(pitch);
    this.mapCamera.position.set(
      focus.x + distance * horizontal * Math.sin(yaw),
      focus.y + distance * Math.sin(pitch),
      focus.z + distance * horizontal * Math.cos(yaw),
    );
    this.mapCamera.lookAt(focus);
    this.mapCamera.updateMatrixWorld();
    this.map.grid.position.set(focus.x, 0, focus.z);
    this.map.backdrop.position.copy(this.mapCamera.position);
  }

  refreshVisibleSystems(force = false) {
    if (!this.map || !this.mapState || !this.galaxy || !this.viewport) return;
    const { focus, distance } = this.mapState;
    const aspect = Math.max(1, this.mapCamera.aspect);
    const radius = clamp(distance * Math.tan(MAP_FOV * DEG / 2) * aspect * 1.15 + 10, 18, 120);
    const previous = this.query;
    if (!force && previous
      && previous.focus.distanceToSquared(focus) < 4 && Math.abs(previous.radius - radius) < 4) return;
    this.query = { focus: focus.clone(), radius };
    let nearby;
    try {
      nearby = this.galaxy.systemsNear(focus.x, focus.y, focus.z, radius, MAP_QUERY_LIMIT);
    } catch {
      nearby = this.galaxy.systemsNear(focus.x, focus.y, focus.z, radius * 0.55, MAP_QUERY_LIMIT);
      this.query.radius = radius * 0.55;
    }
    const visible = nearby.slice(0, MAP_MAX_VISIBLE);
    const seen = new Set(visible.map((system) => system.id));
    for (const system of [this.currentSystem, this.system, this.waypointSystem]) {
      if (system && !seen.has(system.id)) {
        visible.push(system);
        seen.add(system.id);
      }
    }
    this.renderSector(visible);
  }

  renderSector(visible) {
    const { systems, count } = this.elements;
    this.visibleSystems = visible;
    const signature = visible.map((system) => system.id).join('|');
    if (signature === this.sectorSignature) return;
    this.sectorSignature = signature;

    const ids = new Set(visible.map((system) => system.id));
    for (const [id, object] of this.starObjects) {
      if (ids.has(id)) continue;
      this.disposeStarObject(object);
      this.starObjects.delete(id);
    }
    for (const system of visible) {
      if (!this.starObjects.has(system.id)) this.createStarObject(system);
    }
    this.hitSprites = [...this.starObjects.values()].flatMap((object) => [object.glow, object.star]);

    systems.replaceChildren();
    this.systemMarkers = new Map();
    for (const system of visible) {
      const { name, star, id } = system;
      const chip = marker('star-chip', name, star.color);
      const spectral = document.createElement('small');
      spectral.textContent = star.spectralType;
      chip.append(spectral);
      chip.dataset.system = id;
      if (this.currentPlanet && id === this.currentSystem?.id) chip.dataset.current = '';
      chip.title = `${name} · ${star.spectralType} ${star.label}`;
      chip.setAttribute('aria-label', chip.title);
      chip.addEventListener('click', () => this.selectSystem(system));
      this.systemMarkers.set(id, { chip });
      systems.append(chip);
    }
    this.updateSystemMarkers();
    count.textContent = `视野内 ${visible.length} 个恒星系`;
    systems.scrollTop = 0;
  }

  createStarObject(system) {
    const { textures } = this.map;
    const group = new THREE.Group();
    group.position.set(system.x, system.y, system.z);
    const color = new THREE.Color(system.star.color);
    const size = 0.65 + 0.78 * Math.sqrt(system.star.luminosity);

    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.glow, color, transparent: true, opacity: 0.28,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    glow.scale.setScalar(size * 4.4);
    glow.userData.systemId = system.id;

    const star = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.glow, color, transparent: true, opacity: 0.96,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    star.scale.setScalar(size);
    star.userData.systemId = system.id;

    const ringMaterial = (ringColor) => new THREE.SpriteMaterial({
      map: textures.ring, color: ringColor, transparent: true, opacity: 0.92,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const selectedRing = new THREE.Sprite(ringMaterial(0x97ebef));
    selectedRing.scale.setScalar(size * 4.8);
    selectedRing.visible = false;
    const waypointRing = new THREE.Sprite(ringMaterial(0xf8cb7e));
    waypointRing.scale.setScalar(size * 5.5);
    waypointRing.visible = false;
    const currentRing = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.dashed, color: 0xd7fbff, transparent: true, opacity: 0.88,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    currentRing.scale.setScalar(size * 3.8);
    currentRing.visible = false;

    group.add(glow, star, selectedRing, waypointRing, currentRing);
    this.map.starGroup.add(group);

    const label = document.createElement('button');
    label.type = 'button';
    label.tabIndex = -1;
    label.className = 'star-3d-label';
    label.dataset.system = system.id;
    const name = document.createElement('span');
    name.textContent = system.name;
    const spectral = document.createElement('small');
    spectral.textContent = system.star.spectralType;
    label.append(name, spectral);
    label.title = `${system.name} · ${system.star.spectralType} ${system.star.label}`;
    label.setAttribute('aria-label', label.title);
    label.addEventListener('click', (event) => {
      event.stopPropagation();
      this.selectSystem(system);
    });
    label.addEventListener('pointerdown', (event) => event.stopPropagation());
    this.elements.labels.append(label);

    const object = {
      system, group, glow, star, selectedRing, waypointRing, currentRing, label, size,
      labelWidth: 16 + [...system.name].length * 9.8 + system.star.spectralType.length * 5.4,
    };
    this.starObjects.set(system.id, object);
    return object;
  }

  updateSystemMarkers() {
    for (const [id, { chip }] of this.systemMarkers) {
      chip.setAttribute('aria-pressed', String(id === this.system?.id));
      chip.toggleAttribute('data-waypoint', id === this.waypoint?.systemId);
    }
  }

  updateMapVisuals() {
    if (!this.map || !this.mapState) return;
    const { pilot, pilotRing, travelDot } = this.map;
    if (this.position) {
      pilot.visible = true;
      pilotRing.visible = true;
      pilot.position.set(this.position.x, this.position.y, this.position.z);
      pilotRing.position.copy(pilot.position);
      pilot.rotation.y += 0.012;
    } else {
      pilot.visible = false;
      pilotRing.visible = false;
    }

    for (const object of this.starObjects.values()) {
      const id = object.system.id;
      const selected = id === this.system?.id;
      const current = id === this.currentSystem?.id;
      const waypoint = id === this.waypoint?.systemId;
      const hovered = id === this.hovered;
      object.selectedRing.visible = selected;
      object.waypointRing.visible = waypoint;
      object.currentRing.visible = current;
      object.glow.material.opacity = hovered ? 0.58 : 0.28;
      object.star.material.opacity = hovered ? 1 : 0.96;
    }

    if (this.trip) {
      const progress = clamp((performance.now() - this.trip.started) / Math.max(1, this.trip.duration), 0, 1);
      const start = this.trip.from;
      const end = this.trip.system;
      travelDot.visible = true;
      travelDot.position.set(
        start.x + (end.x - start.x) * progress,
        start.y + (end.y - start.y) * progress,
        start.z + (end.z - start.z) * progress,
      );
    } else {
      travelDot.visible = false;
    }
  }

  updateLabels() {
    if (!this.viewport || !this.map) return;
    const { width, height } = this.viewport;
    const namesVisible = this.mapState.distance < MAP_LABEL_DISTANCE;
    const cameraPosition = this.mapCamera.position;
    const entries = [];
    for (const object of this.starObjects.values()) {
      const { label, group, system } = object;
      const projected = group.position.clone().project(this.mapCamera);
      const selected = system.id === this.system?.id;
      const current = system.id === this.currentSystem?.id;
      const waypoint = system.id === this.waypoint?.systemId;
      const hovered = system.id === this.hovered;
      const major = selected || current || waypoint || hovered;
      label.classList.toggle('is-major', major);
      label.setAttribute('aria-pressed', String(selected));
      label.toggleAttribute('data-waypoint', waypoint);
      label.toggleAttribute('data-current', current);
      const onScreen = projected.z > -1 && projected.z < 1
        && projected.x > -1.08 && projected.x < 1.08
        && projected.y > -1.08 && projected.y < 1.08;
      if (!onScreen || (!namesVisible && !major)) {
        label.classList.remove('is-visible');
        continue;
      }
      entries.push({
        label,
        x: (projected.x * 0.5 + 0.5) * width,
        y: (-projected.y * 0.5 + 0.5) * height,
        priority: selected ? 0 : waypoint ? 1 : current ? 2 : hovered ? 3 : 4,
        width: object.labelWidth,
        cameraDistance: cameraPosition.distanceToSquared(group.position),
      });
    }

    // 近景显示全部星名时按优先级贪心避让，避免标签堆叠成一片。
    entries.sort((a, b) => a.priority - b.priority || a.cameraDistance - b.cameraDistance);
    const boxes = [];
    for (const entry of entries) {
      const top = entry.y + 12;
      const left = entry.x - entry.width / 2;
      let visible = left >= 1 && left + entry.width <= width - 1
        && top >= 1 && top + 18 <= height - 1;
      if (visible) {
        for (const box of boxes) {
          if (left < box.right + 2 && left + entry.width + 2 > box.left
            && top < box.bottom + 2 && top + 18 + 2 > box.top) {
            visible = false;
            break;
          }
        }
      }
      entry.label.classList.toggle('is-visible', visible);
      if (!visible) continue;
      boxes.push({ left, right: left + entry.width, top, bottom: top + 18 });
      entry.label.style.left = `${entry.x}px`;
      entry.label.style.top = `${top}px`;
    }
  }

  updateRoutes() {
    if (!this.map) return;
    const selected = this.system;
    const waypoint = this.waypointSystem;
    const sameRoute = waypoint && selected && waypoint.id === selected.id;
    setLinePoints(this.map.waypointLine, this.position, waypoint);
    setLinePoints(this.map.route, sameRoute && !this.isTravelling ? null : this.position, selected);
  }

  tickMap() {
    this.mapFrame = null;
    if (!this.root.open) return;
    this.updateOrbitPositions();
    this.updateMapCamera();
    this.refreshVisibleSystems();
    this.updateMapVisuals();
    this.updateLabels();
    this.updateRoutes();
    if (this.scaleDistance !== this.mapState.distance) this.updateScale();
    const focus = this.mapState.focus;
    const label = `X ${Math.round(focus.x)} · Y ${Math.round(focus.y)} · Z ${Math.round(focus.z)} 光年`;
    if (label !== this.centerLabel) {
      this.centerLabel = label;
      this.elements.chartCenter.textContent = label;
    }
    this.map.renderer.render(this.map.scene, this.map.camera);
    this.mapFrame = requestAnimationFrame(this.tickMap);
  }

  selectSystem(system) {
    if (!system || this.isTravelling || this.system?.id === system.id) return;
    this.system = system;
    this.updateSystemMarkers();
    this.renderOrbits();
    this.updateRoutes();
    const preferred = system.id === this.currentSystem?.id && this.currentPlanet
      ? findBody(system, this.currentPlanet.id)
      : system.planets.find(planet => planet.config.type === 'life');
    this.selectPlanet(preferred ?? system.planets[0]);
  }

  renderOrbits() {
    const { name, star, habitableZone: zone, planets } = this.system;
    const { systemName, spectrum, systemFacts, orbits, planets: list } = this.elements;
    systemName.textContent = name;
    spectrum.textContent = `${star.spectralType} · ${star.label}`;
    spectrum.style.setProperty('--star-color', star.color);
    systemFacts.textContent = `${number(star.temperature)} K · 光度 ${number(star.luminosity)} L⊙ · 宜居带 ${number(zone.inner)}–${number(zone.outer)} AU`;
    orbits.replaceChildren();
    list.replaceChildren();
    this.planetMarkers = new Map();

    const nearest = Math.min(planets[0].orbitAU, zone.inner);
    const farthest = Math.max(planets.at(-1).orbitAU, zone.outer);
    const radius = (au) => 44 * Math.log1p(au / nearest) / Math.log1p(farthest / nearest);
    const band = document.createElement('div');
    band.className = 'star-habitable-ring';
    band.setAttribute('aria-hidden', 'true');
    const outside = radius(zone.outer);
    const inside = 100 * radius(zone.inner) / outside;
    band.style.width = band.style.height = `${outside * 2}%`;
    band.style.background = `radial-gradient(ellipse closest-side, transparent ${inside}%, #98d6a654 ${inside}%, #98d6a652 100%, transparent 100%)`;
    orbits.append(band);
    const sun = document.createElement('button');
    sun.type = 'button';
    sun.className = 'star-central-body';
    sun.tabIndex = -1;
    sun.style.setProperty('--star-color', star.color);
    const sunChip = marker('star-chip', '恒星系', star.color);
    for (const button of [sun, sunChip]) {
      button.dataset.target = 'star';
      button.title = `${name} · 恒星系航点`;
      button.setAttribute('aria-label', button.title);
      button.addEventListener('click', () => this.selectPlanet(null));
    }
    this.planetMarkers.set(null, { point: sun, chip: sunChip });
    list.append(sunChip);

    for (const planet of planets) {
      const distance = radius(planet.orbitAU);
      const ring = document.createElement('div');
      ring.className = 'star-orbit-ring';
      ring.style.width = ring.style.height = `${distance * 2}%`;
      ring.setAttribute('aria-hidden', 'true');
      orbits.append(ring);

      const color = PLANET_COLORS[planet.config.type];
      const point = marker('star-point star-orbit-planet', planet.name, color);
      point.tabIndex = -1;
      point.style.setProperty('--marker-size', `${Math.min(26, 5 + planet.sizeBlocks / 30000)}px`);
      const chip = marker('star-chip', planet.name, color);
      const orbit = document.createElement('small');
      orbit.textContent = `${number(planet.orbitAU)} AU`;
      chip.append(orbit);
      for (const button of [point, chip]) {
        button.dataset.planet = planet.id;
        if (this.system.id === this.currentSystem?.id && planet.id === this.currentPlanet?.id) {
          button.dataset.current = '';
        }
        button.title = `${planet.name} · ${planet.config.label}`;
        button.setAttribute('aria-label', button.title);
        button.addEventListener('click', () => this.selectPlanet(planet));
      }
      this.planetMarkers.set(planet.id, { point, chip, ring, planet, distance });
      orbits.append(point);
      list.append(chip);

      for (const moon of planetMoons(this.system, planet.id)) {
        const moonColor = PLANET_COLORS[moon.config.type];
        const moonPoint = marker('star-point star-orbit-planet', moon.name, moonColor);
        moonPoint.tabIndex = -1;
        moonPoint.style.setProperty('--marker-size', `${Math.min(18, 3.5 + moon.sizeBlocks / 35000)}px`);
        const moonChip = marker('star-chip', `↳ ${moon.name}`, moonColor);
        const tag = document.createElement('small');
        tag.textContent = '卫星';
        moonChip.append(tag);
        for (const button of [moonPoint, moonChip]) {
          button.dataset.planet = moon.id;
          if (this.system.id === this.currentSystem?.id && moon.id === this.currentPlanet?.id) {
            button.dataset.current = '';
          }
          button.title = `${moon.name} · ${moon.config.label}`;
          button.setAttribute('aria-label', button.title);
          button.addEventListener('click', () => this.selectPlanet(moon));
        }
        this.planetMarkers.set(moon.id, {
          point: moonPoint, chip: moonChip, ring: null, planet: moon,
          parentId: planet.id, moonDistance: 5.2 + moon.moonIndex * 3.2,
        });
        orbits.append(moonPoint);
        list.append(moonChip);
      }
    }
    orbits.append(sun);
    this.orbitTime = null;
    this.updateOrbitPositions();
  }

  updateOrbitPositions() {
    const clock = this.getSimulationTime();
    const seconds = Number.isFinite(clock) ? clock : 0;
    if (seconds === this.orbitTime) return;
    this.orbitTime = seconds;

    const hostCoords = new Map();
    for (const { point, planet, distance } of this.planetMarkers.values()) {
      if (!planet || planet.isMoon) continue;
      const angle = orbitAngle(this.system, planet, seconds);
      const x = 50 + distance * Math.cos(angle);
      const y = 50 + distance * Math.sin(angle);
      hostCoords.set(planet.id, { x, y });
      point.style.left = `${x}%`;
      point.style.top = `${y}%`;
      point.toggleAttribute('data-label-above', y > 78);
      point.style.setProperty('--planet-rotation', `${rotationAngle(this.system, planet, seconds)}rad`);
    }
    for (const { point, planet, parentId, moonDistance } of this.planetMarkers.values()) {
      if (!planet?.isMoon) continue;
      const host = hostCoords.get(parentId);
      if (!host) continue;
      const angle = orbitAngle(this.system, planet, seconds);
      const x = host.x + moonDistance * Math.cos(angle);
      const y = host.y + moonDistance * Math.sin(angle);
      point.style.left = `${x}%`;
      point.style.top = `${y}%`;
      point.toggleAttribute('data-label-above', y > 78);
      point.style.setProperty('--planet-rotation', `${rotationAngle(this.system, planet, seconds)}rad`);
    }
  }

  selectPlanet(planet) {
    if (this.isTravelling) return;
    this.planet = planet;
    const planetId = planet?.id ?? null;
    for (const [id, { point, chip, ring }] of this.planetMarkers) {
      const selected = id === planetId;
      const pinned = this.system.id === this.waypoint?.systemId && id === this.waypoint.planetId;
      for (const marker of [point, chip]) {
        marker.setAttribute('aria-pressed', selected);
        marker.toggleAttribute('data-waypoint', pinned);
      }
      ring?.classList.toggle('is-selected', selected);
    }
    this.setStatus('');
    this.renderDestination();
  }

  routeDistance() {
    const { system, position } = this;
    if (!position || !system) return null;
    return Math.hypot(system.x - position.x, system.y - position.y, system.z - position.z);
  }

  renderDestination() {
    const { destination, planetFacts, periods, travel, close, waypoint } = this.elements;
    const { planet, system, currentSystem } = this;
    const interstellar = system.id !== currentSystem?.id;
    const localPlanet = !interstellar && !!planet && planet.id === this.currentPlanet?.id;
    const facts = planet ? [
      planet.config.label,
      atmosphereFact(planet.config.atmosphere),
      planet.isMoon ? '天然卫星' : (planet.inHabitableZone ? '宜居带内' : '宜居带外'),
      ...(planet.isMoon ? [] : [`${number(planet.orbitAU)} AU`]),
      ...(!planet.isMoon && planetMoons(system, planet.id).length ? [`${planetMoons(system, planet.id).length} 颗卫星`] : []),
      ...(Number.isFinite(planet.axialTilt) ? [`自转轴倾角 ${number(planet.axialTilt / DEG)}°`] : []),
      ...(Number.isFinite(planet.inclination) ? [`轨道倾角 ${number(planet.inclination / DEG)}°`] : []),
      `赤道一圈 ${number(planet.sizeBlocks)} 格`,
    ] : [system.star.label, `${system.planets.length} 颗行星`];
    if (interstellar && this.position) {
      const ly = this.routeDistance();
      facts.push(`航程 ${ly.toFixed(1)} 光年`);
    }
    destination.textContent = planet ? `${system.name} / ${planet.name}` : system.name;
    planetFacts.textContent = facts.join(' · ');
    periods.hidden = !planet;
    const spinNote = planet?.isMoon
      ? (isTidallyLocked(system, planet) ? '（潮汐锁定）' : '（独立自转）')
      : '';
    periods.textContent = planet ? [
      `公转一圈 ${periodLabel(orbitPeriod(system, planet))}`,
      `自转一圈 ${periodLabel(rotationPeriod(system, planet))}${spinNote}`,
      `太阳日 ${periodLabel(solarDayPeriod(system, planet))}`,
    ].join(' · ') : '';
    travel.disabled = !planet || localPlanet || this.isTravelling;
    close.disabled = this.isTravelling;
    waypoint.hidden = !this.canSetWaypoint;
    waypoint.disabled = this.isTravelling;
    waypoint.textContent = this.isSelectedWaypoint() ? '清除航点' : '设为航点';
    for (const button of [...this.panButtons, this.elements.center]) button.disabled = this.isTravelling;
    if (!planet) travel.textContent = '选择登陆行星';
    else if (localPlanet) travel.textContent = '已在此处';
    else if (this.isTravelling) travel.textContent = interstellar ? '跃迁中…' : '登陆中…';
    else travel.textContent = interstellar ? '快捷跃迁' : '快捷登陆';
  }

  isSelectedWaypoint() {
    return this.waypoint?.systemId === this.system.id
      && this.waypoint.planetId === (this.planet?.id ?? null);
  }

  setWaypoint() {
    if (!this.canSetWaypoint || this.isTravelling) return;
    const clear = this.isSelectedWaypoint();
    const outcome = this.onWaypoint(clear ? null : this.system, clear ? null : this.planet);
    if (outcome === false || typeof outcome === 'string') {
      this.setStatus(outcome || '航点设置失败，请重试。');
      return;
    }
    this.onClose();
  }

  setStatus(message) {
    const status = this.elements.status;
    status.textContent = message;
    status.hidden = !message;
  }

  async travel() {
    if (this.elements.travel.disabled) return;
    const { system, planet } = this;
    const interstellar = system.id !== this.currentSystem?.id;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const jumpDuration = Math.min(1800, Math.round(800 + (this.routeDistance() ?? 0) * 22));
    const duration = reducedMotion ? 80 : interstellar ? jumpDuration : 420;
    const trip = {
      system, planet, from: this.position ?? this.currentSystem, duration,
      started: performance.now(),
    };
    this.trip = trip;
    this.root.dataset.travel = interstellar ? 'jump' : 'landing';
    this.root.style.setProperty('--travel-duration', `${duration}ms`);
    this.setStatus(interstellar ? `正在跃迁前往 ${system.name}` : `正在接近 ${planet.name}`);
    this.updateRoutes();
    this.renderDestination();
    await new Promise(resolve => setTimeout(resolve, duration));
    if (this.trip !== trip) return;

    let outcome;
    try {
      outcome = await this.onTravel(system, planet);
    } catch (error) {
      console.warn('星际导航', error);
      outcome = false;
    }
    if (this.trip !== trip) return;
    if (outcome === false || typeof outcome === 'string') {
      this.trip = null;
      delete this.root.dataset.travel;
      this.updateRoutes();
      this.setStatus(outcome || '航程未完成，请重试。');
      this.renderDestination();
    }
  }
}

export class SpaceHUD {
  constructor(root) {
    this.root = root;
    this.ui = root.parentElement;
    this.launchHint = this.ui.querySelector('#spaceLaunchHint');
    this.mode = root.querySelector('#spaceMode');
    this.location = root.querySelector('#spaceLocation');
    this.speed = root.querySelector('#spaceSpeed');
    this.targetCard = root.querySelector('#spaceTargetCard');
    this.target = root.querySelector('#spaceTarget');
    this.distance = root.querySelector('#spaceDistance');
    this.bearing = root.querySelector('#spaceBearing');
    this.hint = root.querySelector('.space-flight-hint');
    this.blendAmount = 0;
  }

  show() {
    this.blend(1);
  }

  hide() {
    this.blend(0);
  }

  blend(amount) {
    const next = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    const previous = this.blendAmount;
    if (next === previous) return;
    this.blendAmount = next;

    const mixing = next > 0 && next < 1;
    const wasMixing = previous > 0 && previous < 1;
    if ((next === 0) !== (previous === 0)) this.root.classList.toggle('hidden', next === 0);
    if ((next === 1) !== (previous === 1)) this.ui.classList.toggle('in-space', next === 1);
    if (mixing !== wasMixing) this.ui.classList.toggle('space-hud-transition', mixing);
    if (mixing) this.ui.style.setProperty('--space-hud-blend', next);
    else if (wasMixing) this.ui.style.removeProperty('--space-hud-blend');
  }

  setMode(label) {
    this.mode.textContent = label;
  }

  setLaunchHint(text = '') {
    this.launchHint.textContent = text ?? '';
    this.launchHint.classList.toggle('hidden', !text);
  }

  update({ location, target, distance, speed, bearing, warning }) {
    const velocity = Number.isFinite(speed) ? speed : 0;
    const speedText = `${number(velocity < 10 ? Math.round(velocity * 10) / 10 : Math.round(velocity))} 航行单位/秒`;
    const locationText = location ?? '星际空间';
    if (this.location.textContent !== locationText) this.location.textContent = locationText;
    if (this.speed.textContent !== speedText) this.speed.textContent = speedText;
    const hint = warning ?? '飞近行星即可进入大气层';
    if (this.hint.textContent !== hint) this.hint.textContent = hint;
    this.hint.toggleAttribute('data-warning', !!warning);
    this.targetCard.toggleAttribute('hidden', !target);
    if (target) {
      if (this.target.textContent !== target) this.target.textContent = target;
      if (this.distance.textContent !== distance) this.distance.textContent = distance ?? '';
    }

    this.bearing.hidden = !target || !Number.isFinite(bearing?.x) || !Number.isFinite(bearing?.y);
    if (this.bearing.hidden) return;
    let { x, y } = bearing;
    if (bearing.behind && Math.abs(x) + Math.abs(y) < 0.05) y = -1;
    const extent = Math.max(Math.abs(x), Math.abs(y));
    const offscreen = bearing.behind || extent >= 0.96;
    if (offscreen && extent) { x /= extent; y /= extent; }
    this.bearing.toggleAttribute('data-offscreen', offscreen);
    this.bearing.style.left = `${50 + x * 45}%`;
    this.bearing.style.top = `${50 - y * 42}%`;
    this.bearing.style.setProperty('--bearing-angle', `${Math.atan2(-y, x)}rad`);
  }
}
