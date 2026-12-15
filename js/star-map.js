import { findBody, planetMoons, systemElevationLy } from './galaxy.js';
import { isTidallyLocked, orbitAngle, orbitPeriod, rotationAngle, rotationPeriod, solarDayPeriod } from './orbits.js';

const PLANET_COLORS = {
  life: '#9bda9c', mineral: '#b5becf', ocean: '#76bafa', desert: '#e4b578', ice: '#bcecf8',
  scorched: '#f07a4e',
};
const formatNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
const MAP_SPAN = 46; // 地图较短的一边所显示的光年数。
const MAP_INSET = 17;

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

/** 航线可能延伸到几个视窗以外，只绘制落在可视区的部分。 */
function clipRoute(origin, destination, width, height) {
  let start = 0, end = 1;
  const dx = destination.x - origin.x, dy = destination.y - origin.y;
  for (const [position, delta, extent] of [[origin.x, dx, width], [origin.y, dy, height]]) {
    if (!delta) {
      if (position < 0 || position > extent) return null;
      continue;
    }
    const atStart = -position / delta, atEnd = (extent - position) / delta;
    start = Math.max(start, Math.min(atStart, atEnd));
    end = Math.min(end, Math.max(atStart, atEnd));
    if (start >= end) return null;
  }
  return {
    x: origin.x + dx * start, y: origin.y + dy * start,
    dx: dx * (end - start), dy: dy * (end - start),
  };
}

export class StarMap {
  constructor(root, { onClose, onTravel, onWaypoint, getSimulationTime = () => 0 }) {
    this.root = root;
    this.onClose = onClose;
    this.onTravel = onTravel;
    this.onWaypoint = onWaypoint;
    this.getSimulationTime = getSimulationTime;
    this.orbitFrame = null;
    this.tickOrbits = this.tickOrbits.bind(this);
    this.trip = null;
    this.elements = {
      close: root.querySelector('#starMapClose'),
      location: root.querySelector('#starMapLocation'),
      count: root.querySelector('#starMapCount'),
      sector: root.querySelector('#starSectorPlot'),
      chart: root.querySelector('#starSectorChart'),
      points: root.querySelector('#starSystemPoints'),
      route: root.querySelector('#starRouteLine'),
      waypointLine: root.querySelector('#starWaypointLine'),
      pilot: root.querySelector('#starPilotMarker'),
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
    this.elements.center.addEventListener('click', () => {
      if (!this.isTravelling) this.setCenter(this.anchor.x, this.anchor.y);
    });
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
      if (!direction) return;
      event.preventDefault();
      this.pan(...direction);
    });
    sector.addEventListener('pointerdown', (event) => this.startDrag(event));
    sector.addEventListener('pointermove', (event) => this.updateDrag(event));
    sector.addEventListener('pointerup', (event) => this.endDrag(event, true));
    sector.addEventListener('lostpointercapture', (event) => this.endDrag(event, false));
    const resize = new ResizeObserver(() => {
      if (root.open) this.layoutSector();
    });
    resize.observe(sector);
  }

  get isTravelling() { return this.trip !== null; }

  open({ galaxy, currentSystemId, currentPlanetId, currentLocationLabel, position, waypoint, canSetWaypoint = !!this.onWaypoint }) {
    if (this.root.open) return;
    this.galaxy = galaxy;
    this.currentSystem = galaxy.getSystem(currentSystemId);
    this.currentPlanet = findBody(this.currentSystem, currentPlanetId);
    this.position = Number.isFinite(position?.x) && Number.isFinite(position?.y)
      ? { x: position.x, y: position.y, elevationLy: position.elevationLy }
      : this.currentSystem;
    this.anchor = this.position ?? { x: 0, y: 0 };
    this.elements.center.textContent = this.position ? '回到当前位置' : '回到家园星区';
    this.center = { x: this.anchor.x, y: this.anchor.y };
    this.canSetWaypoint = canSetWaypoint && !!this.onWaypoint;
    this.waypointSystem = waypoint ? galaxy.getSystem(waypoint.systemId) : null;
    this.waypoint = this.waypointSystem
      ? { systemId: this.waypointSystem.id, planetId: waypoint.planetId ?? null }
      : null;
    this.system = null;
    this.viewport = null;
    this.systemMarkers = new Map();
    this.elements.location.textContent = this.currentPlanet
      ? `当前位置 · ${this.currentSystem.name} / ${this.currentPlanet.name}`
      : `当前位置 · ${currentLocationLabel ?? '历史地表'}`;
    this.root.showModal();
    const [nearest] = galaxy.systemsNear(this.anchor.x, this.anchor.y);
    const initial = this.waypointSystem ?? this.currentSystem ?? nearest ?? galaxy.getSystem(galaxy.homeSystemId);
    this.selectSystem(initial);
    if (this.waypoint && initial.id === this.waypoint.systemId) {
      this.selectPlanet(findBody(initial, this.waypoint.planetId));
    }
    this.layoutSector();
    if (this.orbitFrame === null) this.orbitFrame = requestAnimationFrame(this.tickOrbits);
  }

  close() {
    if (this.orbitFrame !== null) {
      cancelAnimationFrame(this.orbitFrame);
      this.orbitFrame = null;
    }
    this.trip = null;
    delete this.root.dataset.travel;
    this.stopDrag();
    this.root.close();
  }

  setCenter(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.center = { x, y };
    this.layoutSector();
  }

  pan(dx, dy) {
    if (this.isTravelling || !this.viewport) return;
    const { width, height, pixelsPerLy } = this.viewport;
    this.setCenter(this.center.x + dx * width * 0.64 / pixelsPerLy,
      this.center.y + dy * height * 0.64 / pixelsPerLy);
  }

  startDrag(event) {
    if (event.button !== 0 || !event.isPrimary || this.isTravelling || !this.viewport
      || event.target.closest('button')) return;
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0 };
    this.elements.sector.setPointerCapture(event.pointerId);
    this.elements.sector.dataset.dragging = '';
  }

  updateDrag(event) {
    const drag = this.drag;
    if (event.pointerId !== drag?.id) return;
    drag.dx = event.clientX - drag.x;
    drag.dy = event.clientY - drag.y;
    this.elements.chart.style.transform = `translate(${drag.dx}px, ${drag.dy}px)`;
  }

  endDrag(event, commit) {
    if (event.pointerId !== this.drag?.id) return;
    this.updateDrag(event);
    const { dx, dy } = this.drag;
    this.stopDrag();
    if (!commit || Math.hypot(dx, dy) < 3) return;
    const scale = this.viewport.pixelsPerLy;
    this.setCenter(this.center.x - dx / scale, this.center.y + dy / scale);
  }

  stopDrag() {
    const id = this.drag?.id;
    this.drag = null;
    const { sector } = this.elements;
    if (id !== undefined && sector.hasPointerCapture(id)) sector.releasePointerCapture(id);
    delete sector.dataset.dragging;
    this.elements.chart.style.transform = '';
  }

  renderSector(visible) {
    const { points, systems } = this.elements;
    this.systemMarkers = new Map();
    points.replaceChildren();
    systems.replaceChildren();
    for (const system of visible) {
      const { name, star, id } = system;
      const point = marker('star-point', name, star.color);
      point.tabIndex = -1;
      point.style.setProperty('--marker-size', `${7 + Math.min(4, Math.sqrt(star.luminosity))}px`);
      const chip = marker('star-chip', name, star.color);
      const spectral = document.createElement('small');
      spectral.textContent = star.spectralType;
      chip.append(spectral);
      for (const button of [point, chip]) {
        button.dataset.system = id;
        if (this.currentPlanet && id === this.currentSystem.id) button.dataset.current = '';
        button.title = `${name} · ${star.spectralType} ${star.label}`;
        button.setAttribute('aria-label', button.title);
        button.addEventListener('click', () => this.selectSystem(system));
      }
      const position = this.project(system);
      point.style.left = `${position.x}px`;
      point.style.top = `${position.y}px`;
      if (position.y < 35) point.dataset.labelBelow = '';
      this.systemMarkers.set(id, { point, chip });
      points.append(point);
      systems.append(chip);
    }
    this.updateSystemMarkers();
    this.elements.count.textContent = `视野内 ${visible.length} 个恒星系`;
    systems.scrollTop = 0;
  }

  layoutSector() {
    const { sector, scale: scaleMarker } = this.elements;
    const { clientWidth: width, clientHeight: height } = sector;
    if (width < 80 || height < 70) return;
    const { x, y } = this.center;
    const previous = this.viewport;
    if (previous?.width === width && previous.height === height
      && previous.x === x && previous.y === y) return;
    const pixelsPerLy = (Math.min(width, height) - MAP_INSET * 2) / MAP_SPAN;
    this.viewport = { width, height, pixelsPerLy, x, y };
    const halfX = (width / 2 - MAP_INSET) / pixelsPerLy;
    const halfY = (height / 2 - MAP_INSET) / pixelsPerLy;
    const visible = this.galaxy.systemsNear(x, y, Math.hypot(halfX, halfY))
      .filter(system => Math.abs(system.x - x) <= halfX && Math.abs(system.y - y) <= halfY);
    this.renderSector(visible);
    const { pilot } = this.elements;
    pilot.hidden = !this.position || !!this.currentPlanet;
    if (!pilot.hidden) {
      const position = this.project(this.position);
      pilot.hidden = position.x < 0 || position.y < 0 || position.x > width || position.y > height;
      pilot.style.left = `${position.x}px`;
      pilot.style.top = `${position.y}px`;
    }
    scaleMarker.textContent = '10 光年';
    scaleMarker.style.width = `${10 * pixelsPerLy}px`;
    this.elements.chartCenter.textContent = `X ${number(Math.round(x))} · Y ${number(Math.round(y))} 光年`;
    this.renderRoutes();
  }

  project(position) {
    const { width, height, pixelsPerLy, x, y } = this.viewport;
    return { x: width / 2 + (position.x - x) * pixelsPerLy,
      y: height / 2 - (position.y - y) * pixelsPerLy };
  }

  drawRoute(line, destination) {
    line.hidden = true;
    if (!this.position || !destination || !this.viewport) return;
    const { width, height } = this.viewport;
    const clipped = clipRoute(this.project(this.position), this.project(destination), width, height);
    line.hidden = !clipped || Math.hypot(clipped.dx, clipped.dy) < 1;
    if (line.hidden) return;
    const { x, y, dx, dy } = clipped;
    line.style.left = `${x}px`;
    line.style.top = `${y}px`;
    line.style.width = `${Math.hypot(dx, dy)}px`;
    line.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
  }

  renderRoutes() {
    this.drawRoute(this.elements.waypointLine, this.waypointSystem);
    const sameRoute = this.waypointSystem?.id === this.system?.id;
    this.drawRoute(this.elements.route, sameRoute && !this.isTravelling ? null : this.system);
  }

  updateSystemMarkers() {
    for (const [id, { point, chip }] of this.systemMarkers) {
      for (const marker of [point, chip]) {
        marker.setAttribute('aria-pressed', id === this.system?.id);
        marker.toggleAttribute('data-waypoint', id === this.waypoint?.systemId);
      }
    }
  }

  selectSystem(system) {
    if (this.isTravelling || this.system?.id === system.id) return;
    this.system = system;
    this.updateSystemMarkers();
    this.renderOrbits();
    this.renderRoutes();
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
      point.style.setProperty('--marker-size', `${5 + planet.sizeBlocks / 600}px`);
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
        moonPoint.style.setProperty('--marker-size', `${3.5 + moon.sizeBlocks / 700}px`);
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

  tickOrbits() {
    this.orbitFrame = null;
    if (!this.root.open) return;
    this.updateOrbitPositions();
    this.orbitFrame = requestAnimationFrame(this.tickOrbits);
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
    const { system, position, currentSystem } = this;
    if (!position) return null;
    const elevation = Number.isFinite(position.elevationLy) ? position.elevationLy
      : currentSystem ? systemElevationLy(currentSystem) : 0;
    return Math.hypot(system.x - position.x, system.y - position.y, systemElevationLy(system) - elevation);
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
    const trip = { system, planet };
    const interstellar = system.id !== this.currentSystem?.id;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const jumpDuration = Math.min(1800, Math.round(800 + (this.routeDistance() ?? 0) * 22));
    const duration = reducedMotion ? 80 : interstellar ? jumpDuration : 420;
    this.trip = trip;
    this.root.dataset.travel = interstellar ? 'jump' : 'landing';
    this.root.style.setProperty('--travel-duration', `${duration}ms`);
    this.setStatus(interstellar ? `正在跃迁前往 ${system.name}` : `正在接近 ${planet.name}`);
    this.renderRoutes();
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
      this.renderRoutes();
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
