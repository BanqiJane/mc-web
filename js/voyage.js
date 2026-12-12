import { createGalaxy } from './galaxy.js';
import { createPlanet } from './planets.js';
import { loadSave } from './save.js';
import { secondsForSolarTime } from './orbits.js';
import { migrateStaticFlight, readFlightCheckpoint } from './space-navigation.js';
import { CHUNK, HEIGHT } from './terrain-common.js';
import { surfacePoint, wrapSurfaceX } from './surface-topology.js';

const SAVE_KEY = 'mineweb_voyages_v1';
const OLD_HOME_CONFIG = createPlanet();
const ARCHIVES = [
  { typeKey: 'legacy', label: '旧世界', config: null },
  ...[
    OLD_HOME_CONFIG, createPlanet('life', 'sparse'), createPlanet('life', 'lush'),
    createPlanet('mineral'), createPlanet('ocean'), createPlanet('desert'),
  ].map((config) => ({
    typeKey: config.richness ? `${config.type}:${config.richness}` : config.type,
    label: config.label,
    config,
  })),
];

function readStore() {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw === null) return { v: 1, latestSeed: null, galaxies: {} };
  const data = JSON.parse(raw);
  if (data?.v !== 1 || !data.galaxies || typeof data.galaxies !== 'object' || Array.isArray(data.galaxies)) {
    throw new Error('无法识别星区存档格式');
  }
  return data;
}

function regionSave(store, seed) {
  const region = store.galaxies[seed];
  return Number.isSafeInteger(region?.revision) && region.revision > 0 ? region : null;
}

function parseSeed(value) {
  const text = value?.trim();
  const seed = Number(text);
  return /^[+-]?\d+$/.test(text ?? '') && Number.isSafeInteger(seed) ? seed | 0 : null;
}

function travelerFrom(snapshot) {
  const { inventory, armor, settings } = snapshot;
  const { hp, air, gamemode, slotIndex } = snapshot.player ?? {};
  return {
    inventory, armor, settings: settings && { ...settings },
    player: { hp, air, gamemode, slotIndex },
  };
}

function withFiniteRoll({ roll, ...pose }) {
  return Number.isFinite(roll) ? { ...pose, roll } : pose;
}

function withoutInvalidSavedRoll(saved) {
  if (!saved?.player || !Object.hasOwn(saved.player, 'roll') || Number.isFinite(saved.player.roll)) return saved;
  return { ...saved, player: withFiniteRoll(saved.player) };
}

function safePosition(x, y, z) {
  return [x, y, z].every(value => Number.isFinite(value) && Math.abs(value) < Number.MAX_SAFE_INTEGER);
}

function encodeSurfacePosition(x, y, z, size) {
  if (!safePosition(x, y, z)) return {};
  // 先减去完整的绕行周期，正好位于极点时会落在一致的展开图幅。
  const longitude = wrapSurfaceX(x % size, size);
  const latitude = wrapSurfaceX(z % (2 * size), 2 * size);
  const point = surfacePoint(longitude, latitude, size);
  return { x: point.x || 0, y, z: point.z || 0, ...(point.flipZ ? { polarChart: true } : {}) };
}

function readSavedSurface(saved, body) {
  if (!saved?.player || !Object.hasOwn(saved.player, 'polarChart')) return withoutInvalidSavedRoll(saved);
  const { polarChart, ...pose } = saved.player;
  const size = body.sizeBlocks;
  // 恢复镜像图幅的视线基底，避免跨极后读档时镜头被转向。
  if (polarChart === true && safePosition(pose.x, pose.y, pose.z)
    && pose.x >= -size / 2 && pose.x < size / 2 && Math.abs(pose.z) <= size / 2) {
    pose.x = wrapSurfaceX(pose.x - size / 2, size);
    pose.z = (pose.z > 0 ? size : -size) - pose.z;
  }
  return { ...saved, player: withFiniteRoll(pose) };
}

function surfaceFlightFrom({ flying, autoLand }) {
  return flying === true ? { flying: true, ...(autoLand === true ? { autoLand: true } : {}) } : {};
}

function surfaceFrom(snapshot, size = null) {
  const { time, edits, meta, containers, signs, boats, persistentLeaves } = snapshot;
  const pose = snapshot.player ?? {};
  const { x, y, z, yaw, pitch, roll } = pose;
  const position = size === null ? { x, y, z } : encodeSurfacePosition(x, y, z, size);
  const player = withFiniteRoll({ ...position, yaw, pitch, roll, ...surfaceFlightFrom(pose) });
  return { time, edits, meta, containers, signs, boats, persistentLeaves, player };
}

function mergeSave(seed, surface, traveler) {
  if (!surface && !traveler) return null;
  const player = withFiniteRoll({ ...surface?.player, ...traveler?.player });
  return { ...surface, ...traveler, seed, player };
}

function coordinates(text, delimiter, count) {
  if (typeof text !== 'string') return null;
  const parts = text.split(delimiter);
  if (parts.length !== count || !parts.every((value) => /^-?\d+$/.test(value))) return null;
  const values = parts.map(Number);
  return values.every(Number.isSafeInteger) ? values : null;
}

function cropHome(snapshot, size) {
  const surface = surfaceFrom(snapshot);
  const half = size / 2;
  const inside = (x, z) => x >= -half && x < half && z >= -half && z < half;
  const worldCell = (key) => {
    const point = coordinates(key, ',', 3);
    return point && inside(point[0], point[2]) && point[1] >= 0 && point[1] < HEIGHT;
  };
  const cropWorldCells = (data) => Object.fromEntries(
    Object.entries(data ?? {}).filter(([key]) => worldCell(key)),
  );
  const cropChunks = (data) => {
    const result = {};
    for (const [key, cells] of Object.entries(data ?? {})) {
      const point = coordinates(key, '|', 2);
      if (!point || !inside(point[0] * CHUNK, point[1] * CHUNK)) continue;
      const validCells = Object.entries(cells ?? {}).filter(([cell]) => {
        const p = coordinates(cell, ',', 3);
        return p && p[0] >= 0 && p[0] < CHUNK && p[1] >= 0 && p[1] < HEIGHT && p[2] >= 0 && p[2] < CHUNK;
      });
      if (validCells.length) result[key] = Object.fromEntries(validCells);
    }
    return result;
  };
  const { x, y, z, ...orientation } = surface.player;
  const positionFits = [x, y, z].every(Number.isFinite) && inside(x - 0.3, z - 0.3) && inside(x + 0.3, z + 0.3);
  return {
    time: surface.time,
    player: positionFits ? surface.player : orientation,
    edits: cropChunks(surface.edits),
    meta: cropChunks(surface.meta),
    containers: cropWorldCells(surface.containers),
    signs: cropWorldCells(surface.signs),
    boats: Array.isArray(surface.boats) ? surface.boats.filter((boat) => boat && (
      [boat.x, boat.y, boat.z].every(Number.isFinite) && Math.max(Math.abs(boat.x), Math.abs(boat.z)) <= half - 1
    )) : [],
    persistentLeaves: Array.isArray(surface.persistentLeaves) ? surface.persistentLeaves.filter(worldCell) : [],
  };
}

function targetAt(galaxy, systemId, bodyId) {
  const system = galaxy.getSystem(systemId);
  if (!system) return null;
  const body = bodyId === null
    ? system.planets.find((body) => body.config.type === 'life') ?? system.planets[0]
    : system.planets.find((body) => body.id === bodyId);
  return body ? { system, body } : null;
}

function targetOfType(galaxy, type, richness) {
  for (const system of galaxy.systems) {
    const body = system.planets.find(({ config }) => config.type === type
      && (type !== 'life' || config.richness === (richness ?? 'normal')));
    if (body) return { system, body };
  }
  return null;
}

function surfaceKey(system, body) {
  return `${system.id}/${body.id}`;
}

function validSimulationSeconds(value) {
  return Number.isFinite(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
}

function legacySimulationSeconds(surfaces, recent, home) {
  for (const target of [recent, home]) {
    if (!target) continue;
    const { system, body } = target;
    const surface = surfaces[surfaceKey(system, body)];
    if (!Number.isFinite(surface?.time) || surface.time < 0 || surface.time >= 1) continue;
    const { x, z } = surface.player ?? {};
    const longitude = safePosition(x, 0, z) ? surfacePoint(x, z, body.sizeBlocks).x : 0;
    return secondsForSolarTime(system, body, 0, longitude, surface.time);
  }
  return 0;
}

function readWaypoint(galaxy, waypoint) {
  const system = galaxy.getSystem(waypoint?.systemId);
  const planetId = waypoint?.planetId;
  if (!system || (planetId !== null && !system.planets.some(body => body.id === planetId))) return null;
  return { systemId: system.id, planetId };
}

function readSurfaceEntry(body, entry) {
  if (!entry) return null;
  const { x, y, z, yaw, pitch, roll } = entry;
  if (!safePosition(x, y, z) || !Number.isFinite(yaw) || !Number.isFinite(pitch)) return null;
  return withFiniteRoll({ ...encodeSurfacePosition(x, y, z, body.sizeBlocks), yaw, pitch, roll, ...surfaceFlightFrom(entry) });
}

function makeVoyage(galaxy, region, surfaces, waypoint, simulationSeconds) {
  let revision = region?.revision ?? 0;
  let pending = null;

  function prepare(system, body, snapshot, {
    nextSystem = system, nextBody = body, foreground = true, flight = null, waypoint: selection, entry = null,
  }) {
    const source = typeof body?.id === 'string' ? targetAt(galaxy, system?.id, body.id) : null;
    const destination = typeof nextBody?.id === 'string' ? targetAt(galaxy, nextSystem?.id, nextBody.id) : null;
    if (!source || !destination) return { error: '航线上的星球不存在' };
    const seconds = Object.hasOwn(snapshot, 'simulationSeconds') ? snapshot.simulationSeconds : simulationSeconds;
    if (!validSimulationSeconds(seconds)) return { error: '星区时刻无法保存' };

    const flightState = readFlightCheckpoint(galaxy, flight);
    const landing = readSurfaceEntry(destination.body, entry);
    const nextWaypoint = selection === undefined ? waypoint : readWaypoint(galaxy, selection);
    if ((flight !== null && !flightState) || (entry !== null && !landing) || (flightState && landing)) {
      return { error: '飞行位置无法保存' };
    }
    if (selection != null && !nextWaypoint) return { error: '航点不存在' };

    const nextSurfaces = {
      ...surfaces,
      [surfaceKey(source.system, source.body)]: surfaceFrom(snapshot, source.body.sizeBlocks),
    };
    if (landing) {
      const key = surfaceKey(destination.system, destination.body);
      nextSurfaces[key] = { ...nextSurfaces[key], player: landing };
    }
    const currentLocation = flightState ? source : destination;
    return {
      foreground,
      record: {
        simulationSeconds: seconds,
        current: {
          systemId: currentLocation.system.id,
          bodyId: currentLocation.body.id,
          ...(flightState ? { flight: flightState } : {}),
        },
        waypoint: nextWaypoint,
        traveler: travelerFrom(snapshot),
        surfaces: nextSurfaces,
      },
    };
  }

  function remember({ record }) {
    surfaces = record.surfaces;
    waypoint = record.waypoint;
    simulationSeconds = record.simulationSeconds;
  }

  function write({ foreground, record }) {
    try {
      const store = readStore();
      const current = regionSave(store, galaxy.seed);
      if ((current?.revision ?? 0) !== revision) return '这个星区已在另一页面更新，请重新加载后继续';

      const nextRevision = revision + 1;
      if (foreground || store.latestSeed === null) store.latestSeed = galaxy.seed;
      store.galaxies[galaxy.seed] = { revision: nextRevision, ...record };
      // 星区时刻、飞行位置、目的地、共享角色和相关地表在同一次写入中提交。
      localStorage.setItem(SAVE_KEY, JSON.stringify(store));
      revision = nextRevision;
      return '';
    } catch {
      return '浏览器无法保存星区进度';
    }
  }

  return {
    error: '',
    surface(system, body) {
      return system && body ? readSavedSurface(surfaces[surfaceKey(system, body)] ?? null, body) : null;
    },
    stage(system, body, snapshot, options = {}) {
      const next = prepare(system, body, snapshot, options);
      if (next.error) {
        this.error = next.error;
        return false;
      }
      remember(next);
      pending = next;
      this.error = '';
      return true;
    },
    flush() {
      if (!pending) return true;
      this.error = write(pending);
      if (this.error) return false;
      pending = null;
      return true;
    },
    save(system, body, snapshot, options = {}) {
      const next = prepare(system, body, snapshot, options);
      if (next.error) {
        this.error = next.error;
        return false;
      }
      this.error = write(next);
      if (this.error) {
        if (options.keepInMemoryOnError) {
          remember(next);
          if (pending) pending = next;
        }
        return false;
      }
      remember(next);
      pending = null;
      return true;
    },
  };
}

/** 解析星区地址，按需恢复当前地表。旧档迁入的数据等下一次成功保存再提交。 */
export function openVoyage(qs) {
  let store;
  try { store = readStore(); } catch { store = { galaxies: {} }; }
  const ordinary = loadSave(OLD_HOME_CONFIG);
  const seedParam = qs.get('galaxy') ?? qs.get('seed');
  const explicitSeed = parseSeed(seedParam);
  const latest = Number.isSafeInteger(store.latestSeed) && regionSave(store, store.latestSeed)
    ? store.latestSeed : null;
  const galaxy = createGalaxy(explicitSeed ?? latest ?? ordinary?.seed ?? (Math.random() * 2 ** 32));
  const region = regionSave(store, galaxy.seed);
  const home = targetAt(galaxy, galaxy.homeSystemId, galaxy.homePlanetId);

  const type = qs.get('planet')?.trim().toLowerCase() ?? null;
  const richness = qs.get('life')?.trim().toLowerCase() ?? null;
  const archiveType = qs.get('archive')?.trim().toLowerCase() ?? (type === 'legacy' ? type : null);
  const archiveKey = archiveType === 'life' ? `life:${richness ?? 'normal'}` : archiveType;
  const archives = [];
  let archive = null, archiveSave = null;
  for (const option of ARCHIVES) {
    const saved = option.config === OLD_HOME_CONFIG ? ordinary : loadSave(option.config);
    if (!saved) continue;
    archives.push(option);
    if (option.typeKey === archiveKey && (archiveType === 'life' || richness === null)) {
      archive = option;
      archiveSave = saved;
    }
  }

  const systemId = qs.get('system');
  const bodyId = qs.get('body');
  const positional = systemId !== null || bodyId !== null;
  const alias = archiveType === null && (type !== null || richness !== null);
  const requested = positional
    ? targetAt(galaxy, systemId ?? galaxy.homeSystemId, bodyId)
    : alias ? targetOfType(galaxy, type ?? 'life', richness) : null;
  const addressValid = archive
    ? !positional && (!qs.has('archive') || type === null)
    : archiveType === null && (!positional || !alias) && (!(positional || alias) || requested !== null);
  const reset = qs.get('new') === '1' && (seedParam === null || explicitSeed !== null) && addressValid;

  let surfaces = region?.surfaces ?? {};
  let traveler = region?.traveler ?? null;
  if (!region && ordinary && (ordinary.seed | 0) === galaxy.seed) {
    surfaces = { [surfaceKey(home.system, home.body)]: cropHome(ordinary, home.body.sizeBlocks) };
    traveler = travelerFrom(ordinary);
  }
  const waypoint = readWaypoint(galaxy, region?.waypoint);
  const recent = region?.current && targetAt(galaxy, region.current.systemId, region.current.bodyId);
  const savedFlight = recent ? readFlightCheckpoint(galaxy, region.current.flight) : null;
  // 迁移基于最后存档的地点。旧空中坐标仍以轨道的初始相位为基准。
  const simulationSeconds = validSimulationSeconds(region?.simulationSeconds)
    ? region.simulationSeconds
    : savedFlight ? 0 : legacySimulationSeconds(surfaces, recent, home);
  const voyage = makeVoyage(galaxy, region, surfaces, waypoint, simulationSeconds);
  if (archive) {
    const save = reset ? mergeSave(archiveSave.seed, null, travelerFrom(archiveSave)) : withoutInvalidSavedRoll(archiveSave);
    const orbit = archive.config ? targetOfType(galaxy, archive.config.type, archive.config.richness) : home;
    const archiveOrbit = orbit && {
      ...orbit,
      save: mergeSave(orbit.body.seed, voyage.surface(orbit.system, orbit.body), traveler),
    };
    return { galaxy, system: null, body: null, archive, archives, seed: archiveSave.seed, save, restored: !reset,
      voyage, flightState: null, waypoint, archiveOrbit, simulationSeconds };
  }

  const { system, body } = requested ?? recent ?? home;
  const surface = reset ? null : voyage.surface(system, body);
  const space = qs.get('space');
  const canResumeFlight = recent && addressValid && !positional && !alias && !qs.has('new')
    && (seedParam === null || explicitSeed !== null) && (space === null || space === '1');
  let flightState = canResumeFlight ? savedFlight : null;
  if (flightState && !Object.hasOwn(region, 'simulationSeconds')) {
    flightState = migrateStaticFlight(galaxy, flightState, recent.system, recent.body);
  }
  return {
    galaxy, system, body, archive: null, archives, seed: body.seed, restored: Boolean(surface),
    save: mergeSave(body.seed, surface, traveler),
    voyage,
    flightState, waypoint, simulationSeconds,
  };
}

function cleanAddress(baseHref) {
  const url = new URL(baseHref);
  for (const key of ['galaxy', 'system', 'body', 'archive', 'planet', 'life', 'seed', 'new', 'arrive', 'mode', 'space']) {
    url.searchParams.delete(key);
  }
  return url;
}

export function surfaceUrl(baseHref, galaxy, system, body) {
  const url = cleanAddress(baseHref);
  url.searchParams.set('galaxy', galaxy.seed);
  url.searchParams.set('system', system.id);
  url.searchParams.set('body', body.id);
  return url;
}

export function spaceUrl(baseHref, galaxy) {
  const url = cleanAddress(baseHref);
  url.searchParams.set('galaxy', galaxy.seed);
  url.searchParams.set('space', '1');
  return url;
}

export function archiveUrl(baseHref, archive) {
  const url = cleanAddress(baseHref);
  url.searchParams.set('archive', archive.config?.type ?? 'legacy');
  if (archive.config?.richness && archive.config.richness !== 'normal') {
    url.searchParams.set('life', archive.config.richness);
  }
  return url;
}
