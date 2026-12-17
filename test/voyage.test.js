import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCK } from '../js/block-ids.js';
import { createPlanet } from '../js/planets.js';
import { loadSave, writeSave } from '../js/save.js';
import { bodyOrientation, solarTimeOfDay } from '../js/orbits.js';
import { spaceToSurface, surfaceToSpace } from '../js/planet-frame.js';
import { spacePlanetPosition } from '../js/space-navigation.js';
import { HEIGHT } from '../js/terrain-common.js';
import { archiveUrl, openVoyage, spaceUrl, surfaceUrl } from '../js/voyage.js';

const enter = (search = '') => openVoyage(new URLSearchParams(search));
const VOYAGES_KEY = 'mineweb_voyages_v1';

function updateStoredRegion(seed, update) {
  const store = JSON.parse(localStorage.getItem(VOYAGES_KEY));
  update(store.galaxies[seed]);
  localStorage.setItem(VOYAGES_KEY, JSON.stringify(store));
}

function equalWithin(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
}

function memoryStorage(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map();
  const stats = { reads: 0, writes: 0, full: false };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(key) {
        stats.reads++;
        return values.get(key) ?? null;
      },
      setItem(key, value) {
        if (stats.full) throw new Error('QuotaExceededError');
        values.set(key, value);
        stats.writes++;
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  return stats;
}

function checkpoint(x, block, health = 18) {
  return {
    player: { x, y: 25, z: 10, yaw: 0.25, pitch: 0, hp: health, air: 12, gamemode: 'creative', slotIndex: 2 },
    inventory: [{ id: block, count: 5 }],
    armor: [null, null, null, null],
    settings: { renderDist: 3 },
    edits: { '0|0': { '1,1,1': block } },
    time: 0.65,
  };
}

test('跃迁一次写入，旅行者共享物品，重访恢复各自地表', (t) => {
  const storage = memoryStorage(t);
  const home = enter('seed=12345');
  const stale = enter('galaxy=12345');
  assert.equal(home.system.id, 'home');
  assert.equal(home.body.id, 'p2');
  assert.equal(home.restored, false);
  assert.equal(storage.writes, 0);
  const system = home.galaxy.systems[1];
  const body = system.planets[1];
  const start = checkpoint(12, BLOCK.STONE);
  assert.equal(home.voyage.save(home.system, home.body, start, { nextSystem: system, nextBody: body }), true);
  assert.equal(storage.writes, 1);
  assert.equal(stale.voyage.save(stale.system, stale.body, start), false);
  assert.match(stale.voyage.error, /另一页面/);
  assert.equal(storage.writes, 1);

  const landing = enter();
  assert.equal(landing.galaxy.seed, 12345);
  assert.equal(landing.system.id, system.id);
  assert.equal(landing.body.id, body.id);
  assert.equal(landing.restored, false);
  assert.equal(landing.save.edits, undefined);
  assert.equal(landing.save.player.x, undefined);
  assert.equal(landing.save.player.slotIndex, 2);
  assert.deepEqual(landing.save.inventory, start.inventory);

  const local = checkpoint(35, BLOCK.GOLD_ORE, 13);
  assert.equal(landing.voyage.save(landing.system, landing.body, local), true);
  const back = enter('galaxy=12345&system=home&body=p2');
  assert.equal(back.restored, true);
  assert.deepEqual(back.save.edits, start.edits);
  assert.equal(back.save.player.x, start.player.x);
  assert.equal(back.save.player.hp, 13);
  assert.deepEqual(back.save.inventory, local.inventory);

  const reset = enter('new=1');
  assert.equal(reset.body.id, body.id);
  assert.equal(reset.restored, false);
  assert.equal(reset.save.edits, undefined);
  assert.equal(reset.save.player.x, undefined);
  assert.equal(reset.save.player.hp, local.player.hp);
  assert.equal(reset.voyage.save(reset.system, reset.body, { ...local, edits: {} }), true);
  assert.deepEqual(enter().save.edits, {});
  assert.deepEqual(enter('planet=life').save.edits, start.edits);
});

test('按类型进入冰封星球，重访恢复单独保存的冰块改动', (t) => {
  memoryStorage(t);
  const ice = enter('galaxy=12345&planet=ice');
  assert.equal(ice.system.id, 'home');
  assert.equal(ice.body.id, 'p5');
  assert.equal(ice.body.config.type, 'ice');
  const snapshot = checkpoint(12, BLOCK.ICE);
  assert.ok(ice.voyage.save(ice.system, ice.body, snapshot));

  const home = enter('galaxy=12345&system=home&body=p2');
  assert.equal(home.restored, false);
  assert.equal(home.save.edits, undefined);
  assert.deepEqual(home.save.inventory, snapshot.inventory);
  const resumed = enter('galaxy=12345&system=home&body=p5');
  assert.equal(resumed.restored, true);
  assert.deepEqual(resumed.save.edits, snapshot.edits);
});

test('飞行座标和远区航点随最近出发地恢复，显式地表地址优先', (t) => {
  const storage = memoryStorage(t);
  const ordinary = createPlanet();
  assert.ok(writeSave(ordinary, { ...checkpoint(1535, BLOCK.LEAVES), seed: 73 }));
  const oldRecord = loadSave(ordinary);
  const home = enter('galaxy=73');
  const target = home.galaxy.getSystem('g-201:0:452');
  const body = target.planets[1];
  const flight = {
    x: -72134.125, y: 563.2, z: 123456.75, yaw: 1, pitch: 0.25,
    targetSystemId: target.id, targetBodyId: body.id,
  };
  const waypoint = { systemId: target.id, planetId: body.id };
  const start = checkpoint(16, BLOCK.STONE);
  start.player.gamemode = 'spectator';
  assert.ok(home.voyage.save(home.system, home.body, start, { flight, waypoint }));
  assert.equal(storage.writes, 2);
  const startingAddress = 'http://localhost:3000/?debug=1&galaxy=1&space=1&system=s2&body=p1&life=lush&arrive=1&new=1&mode=survival#preview';
  const airborne = spaceUrl(startingAddress, home.galaxy);
  assert.equal(airborne.href, 'http://localhost:3000/?debug=1&galaxy=73&space=1#preview');
  for (const query of [
    '', 'galaxy=73', airborne.search, 'galaxy=73&mode=spectator',
    'galaxy=73&mode=survival&space=1', 'galaxy=73&mode=creative&space=1',
  ]) {
    const resumed = enter(query);
    assert.equal(resumed.system.id, 'home');
    assert.equal(resumed.body.id, 'p2');
    assert.deepEqual(resumed.flightState, flight);
    assert.deepEqual(resumed.waypoint, waypoint);
    assert.deepEqual(resumed.save.inventory, start.inventory);
    assert.deepEqual(resumed.save.edits, start.edits);
  }
  for (const query of [
    'galaxy=73&space=0',
    'galaxy=73&system=home&body=p2&space=1',
    'galaxy=73&system=invalid&space=1',
    'galaxy=73&planet=life&space=1',
    'galaxy=73&new=1&space=1',
    'galaxy=73&archive=life&space=1',
    'galaxy=invalid&space=1',
  ]) assert.equal(enter(query).flightState, null, query);
  const past = enter('galaxy=73&archive=life');
  assert.deepEqual(past.save, oldRecord);
  assert.equal(archiveUrl(airborne, past.archive).href, 'http://localhost:3000/?debug=1&archive=life#preview');
  const destination = surfaceUrl(airborne, home.galaxy, target, body);
  assert.equal(destination.searchParams.has('space'), false);
  assert.equal(destination.searchParams.get('system'), target.id);
  assert.equal(enter(destination.search).body.id, body.id);

  const key = 'mineweb_voyages_v1';
  const corrupt = (edit) => {
    const stored = JSON.parse(localStorage.getItem(key));
    edit(stored.galaxies[73]);
    localStorage.setItem(key, JSON.stringify(stored));
  };
  corrupt(record => {
    record.current.flight.targetSystemId = 'invalid';
    record.waypoint.planetId = 'invalid';
  });
  assert.deepEqual(enter().flightState, { ...flight, targetSystemId: null, targetBodyId: null });
  assert.equal(enter().waypoint, null);
  corrupt(record => { record.current.flight.x = Number.MAX_SAFE_INTEGER; });
  assert.equal(enter().flightState, null);
  assert.deepEqual(enter().save.edits, start.edits);
  corrupt(record => {
    record.current.flight = flight;
    record.current.bodyId = 'invalid';
  });
  assert.equal(enter().flightState, null);
  assert.deepEqual(loadSave(ordinary), oldRecord);
});

test('生存和创造保存太空检查点、入层飞行和着陆后的状态', (t) => {
  memoryStorage(t);
  for (const [seed, gamemode] of [[71, 'survival'], [72, 'creative']]) {
    const { voyage, system, body } = enter(`galaxy=${seed}`);
    const start = checkpoint(16, BLOCK.STONE);
    Object.assign(start.player, { y: 175, gamemode, flying: true });
    const flight = { x: 800, y: 137, z: 80, yaw: 0.8, pitch: 0.4, targetSystemId: null, targetBodyId: null };
    assert.ok(voyage.save(system, body, start, { flight }));
    assert.deepEqual(enter(`galaxy=${seed}&space=0`).save.player, start.player);

    const resumed = enter(`galaxy=${seed}&space=1`);
    assert.deepEqual(resumed.flightState, flight);
    assert.equal(resumed.save.player.gamemode, gamemode);
    const nextBody = system.planets[0];
    const entry = { x: 8, y: 175.9, z: 10, yaw: 0.25, pitch: 0.2, flying: true };
    assert.ok(resumed.voyage.stage(system, body, start, { nextBody, entry }));
    assert.ok(resumed.voyage.flush());

    const arrived = enter(`galaxy=${seed}`);
    assert.equal(arrived.flightState, null);
    assert.equal(arrived.body.id, nextBody.id);
    assert.equal(arrived.save.player.gamemode, gamemode);
    assert.equal(arrived.save.player.flying, true);
    assert.deepEqual(arrived.save.inventory, start.inventory);
    if (gamemode === 'survival') {
      arrived.save.player.autoLand = true;
      assert.ok(arrived.voyage.save(system, nextBody, arrived.save));
      assert.equal(enter(`galaxy=${seed}`).save.player.autoLand, true);
    }

    const grounded = checkpoint(8, BLOCK.STONE);
    grounded.player.gamemode = gamemode;
    assert.ok(arrived.voyage.save(system, nextBody, grounded));
    assert.deepEqual(enter(`galaxy=${seed}`).save.player, grounded.player);
  }
});

test('飞入其他行星时只更新目的地落点，各行星改动和旅行物品分别保留', (t) => {
  const storage = memoryStorage(t);
  const remote = enter('galaxy=-77&system=g301:0:-202&body=p1');
  const remoteState = { ...checkpoint(39, BLOCK.GOLD_ORE), signs: { '0,12,0': '远方居所' } };
  assert.equal(remote.system.id, 'g301:0:-202');
  assert.ok(remote.voyage.save(remote.system, remote.body, remoteState));
  const home = enter('galaxy=-77&system=home&body=p2');
  // 同一地址由独立模型对象解析，星系和行星不依赖对象引用。
  const destination = home.galaxy.getSystem(remote.system.id);
  assert.notEqual(destination, remote.system);
  const landing = { x: -184.25, y: 84, z: 842.75, yaw: 1.1, pitch: -0.6, roll: 0.3 };
  const start = checkpoint(16, BLOCK.STONE);
  start.player.gamemode = 'spectator';
  start.player.roll = -0.2;
  const flight = { x: 800, y: 137, z: 80, yaw: 0.8, pitch: 0.4, targetSystemId: null, targetBodyId: null };
  const waypoint = { systemId: remote.system.id, planetId: null };
  assert.ok(home.voyage.save(home.system, home.body, start, { flight, waypoint }));
  assert.ok(home.voyage.save(home.system, home.body, start, {
    nextSystem: destination, nextBody: remote.body, entry: landing,
  }));
  assert.equal(storage.writes, 3);
  assert.deepEqual(home.voyage.surface(destination, remote.body).player, landing);
  const landed = enter();
  assert.equal(landed.system.id, remote.system.id);
  assert.equal(landed.flightState, null);
  assert.deepEqual(landed.waypoint, waypoint);
  assert.deepEqual(landed.save.player, { ...landing, hp: 18, air: 12, gamemode: 'spectator', slotIndex: 2 });
  assert.deepEqual(landed.save.edits, remoteState.edits);
  assert.deepEqual(landed.save.signs, remoteState.signs);
  assert.deepEqual(landed.save.inventory, start.inventory);
  const { voyage, system, body } = landed;
  assert.deepEqual(voyage.surface(home.system, home.body).edits, start.edits);
  assert.equal(enter('planet=life').save.player.roll, -0.2);

  const newPose = { ...landing, y: 75, yaw: 0.2, roll: Infinity };
  assert.ok(voyage.save(system, body, { ...landed.save, edits: { '0|0': { '2,2,2': BLOCK.IRON_ORE } } },
    { entry: newPose, waypoint: null }));
  const samePlanet = enter();
  assert.equal(samePlanet.waypoint, null);
  assert.equal(samePlanet.save.player.y, newPose.y);
  assert.equal(Object.hasOwn(samePlanet.save.player, 'roll'), false);
  assert.deepEqual(samePlanet.save.edits, { '0|0': { '2,2,2': BLOCK.IRON_ORE } });
});

test('环绕与过极后的存档共用规范建筑，恢复时保留相同图幅和镜头', (t) => {
  memoryStorage(t);
  const seed = 81;
  const historical = { ...checkpoint(-44444, BLOCK.LOG), seed: 21 };
  assert.ok(writeSave(null, historical));
  const home = enter(`galaxy=${seed}`);
  const { voyage, system, body } = home;
  const size = body.sizeBlocks, half = size / 2;
  const base = checkpoint(23.25, BLOCK.GLASS);
  const orientation = { yaw: -2.75, pitch: 0.5, roll: -0.125 };

  for (const [lap, z, storedZ] of [
    [-16, half + 31.5, half - 31.5],
    [5, -half - 42.75, -half + 42.75],
    [17, -size, 0],
  ]) {
    const pose = { x: base.player.x, y: base.player.y, z, ...orientation };
    const player = { ...base.player, ...pose, x: pose.x + lap * size, z: z - 2 * lap * size };
    const state = { ...base, player };
    assert.ok(voyage.save(system, body, state));
    const savedSurfaces = JSON.parse(localStorage.getItem('mineweb_voyages_v1')).galaxies[seed].surfaces;
    assert.deepEqual(Object.keys(savedSurfaces), [`${system.id}/${body.id}`]);
    const stored = savedSurfaces[`${system.id}/${body.id}`];
    assert.deepEqual(stored.edits, base.edits);
    assert.deepEqual(stored.player, { ...pose, x: pose.x - half, z: storedZ, polarChart: true });
    assert.deepEqual(voyage.surface(system, body).player, pose);
    const resumed = enter(`galaxy=${seed}`);
    const expected = { ...base.player, ...pose };
    assert.deepEqual(resumed.save.player, expected);
    const archive = enter(`galaxy=${seed}&archive=legacy`);
    assert.deepEqual(archive.save.player, historical.player);
    assert.deepEqual(archive.archiveOrbit.save.player, expected);
  }
});

test('入层落点接收展开坐标，正好过南北极的存档在同一张图幅恢复', (t) => {
  const storage = memoryStorage(t);
  const seed = 406;
  const home = enter(`galaxy=${seed}`);
  const { voyage, system, body, galaxy } = home;
  const size = body.sizeBlocks, half = size / 2;
  const source = checkpoint(9.5, BLOCK.IRON_ORE);
  source.player.roll = 0;
  assert.ok(voyage.save(system, body, source));
  assert.deepEqual(enter(`galaxy=${seed}`).save.player, source.player, '旧规范坐标按原朝向恢复');

  const otherSystem = galaxy.getSystem('g9:0:-6');
  const otherBody = otherSystem.planets[0];
  assert.ok(voyage.save(system, body, source, { nextSystem: otherSystem, nextBody: otherBody }));
  const traveler = enter(`galaxy=${seed}`);
  const takeoff = checkpoint(61, BLOCK.GOLD_ORE);

  // 目的地尺寸与出发地无关，分别覆盖南北两极与跨极后的镜像图幅。
  for (const [z, latitudeTurn, storedZ, reflected] of [
    [half, -3, half, false],
    [-half, 4, -half, false],
    [-half - 8.25, 4, -half + 8.25, true],
  ]) {
    const pose = { x: -half, y: 150.75, z, yaw: -0.2, pitch: -0.4, roll: 0.375 };
    const entry = { ...pose, x: pose.x + 3 * size, z: z + 2 * latitudeTurn * size };
    const options = { nextSystem: system, nextBody: body, entry };
    assert.ok(traveler.voyage.stage(otherSystem, otherBody, takeoff, options));
    assert.deepEqual(traveler.voyage.surface(system, body).player, pose);
    assert.ok(traveler.voyage.flush());
    const stored = JSON.parse(localStorage.getItem('mineweb_voyages_v1')).galaxies[seed].surfaces['home/p2'];
    assert.deepEqual(stored.player, { ...pose, ...(reflected ? { polarChart: true, x: 0 } : {}), z: storedZ });
    const resumed = enter(`galaxy=${seed}`);
    assert.deepEqual(resumed.save.player, { ...takeoff.player, ...pose });
    assert.deepEqual(resumed.save.edits, source.edits);
    assert.deepEqual(resumed.save.inventory, takeoff.inventory);
  }

  const writes = storage.writes;
  const invalid = { x: Number.MAX_SAFE_INTEGER, y: 150, z: 0, yaw: 0, pitch: 0 };
  const options = { nextSystem: system, nextBody: body, entry: invalid };
  assert.equal(traveler.voyage.save(otherSystem, otherBody, takeoff, options), false);
  assert.match(traveler.voyage.error, /位置无法保存/);
  assert.equal(storage.writes, writes);
});

test('实际飞行写入失败时只更新本会话，未启用时连内存也不改', (t) => {
  const storage = memoryStorage(t);
  const mover = enter('galaxy=22');
  const { system, body, voyage } = mover;
  const start = checkpoint(18, BLOCK.STONE);
  assert.ok(voyage.save(system, body, start));
  storage.full = true;
  const nextSystem = mover.galaxy.getSystem('g8:0:-7');
  const nextBody = nextSystem.planets[0];
  const changed = checkpoint(31, BLOCK.LOG);
  const entry = { x: 61, y: 105, z: -24, yaw: 1, pitch: -0.8 };
  const options = { nextSystem, nextBody, entry };
  assert.equal(voyage.save(system, body, changed, options), false);
  assert.equal(voyage.surface(nextSystem, nextBody), null);
  assert.equal(voyage.surface(system, body).player.x, 18);
  assert.equal(voyage.save(system, body, changed, { ...options, keepInMemoryOnError: true }), false);
  assert.equal(voyage.surface(system, body).player.x, 31);
  assert.deepEqual(voyage.surface(nextSystem, nextBody).player, entry);
  assert.equal(storage.writes, 1);
  assert.equal(enter().save.player.x, 18);
  assert.match(voyage.error, /无法保存/);

  storage.full = false;
  const another = enter('galaxy=22');
  assert.ok(another.voyage.save(another.system, another.body, checkpoint(45, BLOCK.GLASS)));
  assert.equal(voyage.save(nextSystem, nextBody, checkpoint(57, BLOCK.GOLD_ORE), {
    nextSystem: system, nextBody: body, entry, keepInMemoryOnError: true,
  }), false);
  assert.match(voyage.error, /另一页面/);
  assert.equal(voyage.surface(nextSystem, nextBody).player.x, 57);
  assert.deepEqual(voyage.surface(system, body).edits, changed.edits);
  assert.deepEqual(voyage.surface(system, body).player, entry);
  assert.equal(enter().save.player.x, 45);
  assert.equal(storage.writes, 2);
});

test('暂存多次起降不访问存储，最后一次暂存可重试后原子合并', (t) => {
  const storage = memoryStorage(t);
  const { voyage, system, body, galaxy } = enter('galaxy=431');
  const original = checkpoint(14, BLOCK.STONE);
  assert.ok(voyage.save(system, body, original));

  const nextSystem = galaxy.getSystem('g14:0:-32');
  const nextBody = nextSystem.planets[1];
  const start = checkpoint(85, BLOCK.LOG);
  const end = checkpoint(72, BLOCK.GOLD_ORE);
  const entry = { x: 42, y: 150, z: -41, pitch: -0.6, yaw: 0.2, roll: 0 };
  const reads = storage.reads;
  assert.ok(voyage.stage(system, body, start, { nextSystem, nextBody, entry }));
  assert.deepEqual(voyage.surface(nextSystem, nextBody).player, entry);
  assert.ok(voyage.stage(nextSystem, nextBody, end));
  end.settings.renderDist = 5;
  assert.equal(voyage.stage(nextSystem, { id: 'missing' }, end), false);
  assert.equal(storage.reads, reads);
  assert.equal(storage.writes, 1);
  assert.equal(enter().save.player.x, original.player.x);

  storage.full = true;
  assert.equal(voyage.flush(), false);
  assert.match(voyage.error, /无法保存/);
  assert.deepEqual(voyage.surface(nextSystem, nextBody).edits, end.edits);
  storage.full = false;
  assert.ok(voyage.flush());
  assert.ok(voyage.flush());
  assert.equal(storage.writes, 2);
  assert.equal(enter().body.id, nextBody.id);
  assert.deepEqual(enter().save.inventory, end.inventory);
  assert.equal(enter().save.settings.renderDist, 3);
  assert.deepEqual(enter('planet=life').save.edits, start.edits);
});

test('并发修订拒绝冲突的暂存，立即写入可替代同页尚未提交的暂存', (t) => {
  const storage = memoryStorage(t);
  const staged = enter('galaxy=983');
  const concurrent = enter('galaxy=983');
  assert.ok(staged.voyage.stage(staged.system, staged.body, checkpoint(35, BLOCK.LOG)));
  assert.ok(concurrent.voyage.save(concurrent.system, concurrent.body, checkpoint(36, BLOCK.GLASS)));
  assert.equal(staged.voyage.flush(), false);
  assert.match(staged.voyage.error, /另一页面/);
  assert.equal(staged.voyage.surface(staged.system, staged.body).player.x, 35);

  assert.ok(concurrent.voyage.stage(concurrent.system, concurrent.body, checkpoint(37, BLOCK.GOLD_ORE)));
  assert.ok(concurrent.voyage.save(concurrent.system, concurrent.body, checkpoint(38, BLOCK.IRON_ORE)));
  assert.ok(concurrent.voyage.flush());
  assert.equal(storage.writes, 2);
  assert.equal(enter().save.player.x, 38);
});

test('星区隔离，损坏的目的地和写入失败都不会重置已有地表', (t) => {
  const storage = memoryStorage(t);
  const first = enter('galaxy=77');
  const second = enter('galaxy=-21');
  assert.equal(first.voyage.save(first.system, first.body, checkpoint(11, BLOCK.STONE)), true);
  assert.equal(second.voyage.save(second.system, second.body, checkpoint(22, BLOCK.GRASS)), true);
  assert.equal(enter().galaxy.seed, -21);
  const queries = [
    'galaxy=-21&system=s99&body=p2&new=1',
    'galaxy=-21&planet=unknown&new=1',
    'galaxy=-21&planet=life&life=unknown&new=1',
    'galaxy=-21&planet=legacy&new=1',
    'galaxy=-21&archive=ocean&new=1',
    'galaxy=nan&new=1',
  ];
  for (const query of queries) assert.equal(enter(query).save.player.x, 22, query);
  assert.equal(enter('galaxy=77').save.player.x, 11);
  for (const richness of ['sparse', 'normal', 'lush']) {
    const match = enter(`galaxy=77&planet=life&life=${richness}`);
    assert.equal(match.body.config.type, 'life');
    assert.equal(match.body.config.richness, richness);
    assert.equal(match.body.inHabitableZone, true);
  }

  const failure = enter('galaxy=-21');
  storage.full = true;
  const next = failure.galaxy.systems[1];
  assert.equal(failure.voyage.save(failure.system, failure.body, checkpoint(100, BLOCK.GLASS),
    { nextSystem: next, nextBody: next.planets[0] }), false);
  assert.match(failure.voyage.error, /无法保存/);
  assert.equal(storage.writes, 2);
  assert.equal(enter().system.id, 'home');
  assert.equal(enter().save.player.x, 22);
});

test('后台自动保存保留最近访问的星区，无法识别的存档不被覆盖', (t) => {
  memoryStorage(t);
  const first = enter('galaxy=7'), recent = enter('galaxy=8');
  const state = checkpoint(5, BLOCK.STONE);
  assert.ok(first.voyage.save(first.system, first.body, state));
  assert.ok(recent.voyage.save(recent.system, recent.body, state));
  assert.ok(first.voyage.save(first.system, first.body, state, { foreground: false }));
  assert.equal(enter().galaxy.seed, 8);

  const key = 'mineweb_voyages_v1';
  for (const unreadable of ['{', '{"v":2,"galaxies":{}}']) {
    localStorage.setItem(key, unreadable);
    const fresh = enter('galaxy=7');
    assert.equal(fresh.voyage.save(fresh.system, fresh.body, state), false);
    assert.equal(localStorage.getItem(key), unreadable);
  }
});

test('旧家园只复制边界内存档，历史档可按相同种子继续或单独复位', (t) => {
  const storage = memoryStorage(t);
  const ordinary = createPlanet();
  const previous = {
    ...checkpoint(76799.8, BLOCK.GLASS),
    seed: 2718,
    edits: {
      '-4800|-4800': { '0,12,0': BLOCK.GLASS, '16,12,0': BLOCK.STONE, [`0,${HEIGHT},0`]: BLOCK.LEAVES },
      '4799|4799': { '15,12,15': BLOCK.STONE },
      '4800|4799': { '0,12,0': BLOCK.GLASS },
    },
    meta: { '-4800|0': { '0,13,0': 2 }, '-4801|0': { '15,13,0': 2 } },
    containers: { '-76800,13,0': [], '-76801,13,0': [] },
    signs: { '76799,63,0': '家园', '76800,63,0': '外部', [`0,${HEIGHT},0`]: '上方' },
    boats: [{ x: 76799, y: 30, z: 0 }, { x: 76800, y: 30, z: 0 }],
    persistentLeaves: ['0,30,76799', '0,30,76800'],
  };
  assert.equal(writeSave(ordinary, previous), true);
  assert.equal(writeSave(null, { ...checkpoint(180000, BLOCK.LOG), seed: 7 }), true);
  const oldRecord = loadSave(ordinary);
  const migrated = enter();
  assert.equal(storage.writes, 2);
  assert.equal(migrated.restored, true);
  assert.equal(migrated.seed, previous.seed);
  assert.equal(migrated.save.player.x, undefined);
  assert.equal(migrated.save.player.yaw, previous.player.yaw);
  assert.deepEqual(migrated.save.inventory, previous.inventory);
  assert.deepEqual(migrated.save.edits, {
    '-4800|-4800': { '0,12,0': BLOCK.GLASS },
    '4799|4799': { '15,12,15': BLOCK.STONE },
  });
  assert.deepEqual(migrated.save.meta, { '-4800|0': { '0,13,0': 2 } });
  assert.deepEqual(migrated.save.signs, { '76799,63,0': '家园' });
  assert.deepEqual(migrated.save.containers, { '-76800,13,0': [] });
  assert.deepEqual(migrated.save.boats, previous.boats.slice(0, 1));
  assert.deepEqual(migrated.save.persistentLeaves, ['0,30,76799']);
  const legacy = enter('planet=legacy');
  assert.equal(legacy.archive.typeKey, 'legacy');
  assert.equal(legacy.save.player.x, 180000);
  assert.equal(legacy.system, null);
  assert.equal(legacy.archiveOrbit.system.id, 'home');
  assert.equal(legacy.archiveOrbit.body.id, migrated.body.id);
  assert.deepEqual(legacy.archiveOrbit.save, migrated.save);
  assert.deepEqual(migrated.archives.map(({ typeKey }) => typeKey), ['legacy', 'life:normal']);
  const past = enter('archive=life');
  assert.equal(past.restored, true);
  assert.equal(past.save.player.x, 76799.8);
  const rebuild = enter('archive=life&new=1');
  assert.equal(rebuild.seed, previous.seed);
  assert.equal(rebuild.restored, false);
  assert.equal(rebuild.save.player.x, undefined);
  assert.deepEqual(rebuild.save.inventory, previous.inventory);
  assert.deepEqual(loadSave(ordinary), oldRecord);

  const noisyUrl = 'http://localhost:3000/?debug=1&galaxy=99&system=home&body=p2&seed=9&mode=creative&arrive=1&new=1&planet=legacy#preview';
  assert.equal(surfaceUrl(noisyUrl, migrated.galaxy, migrated.system, migrated.body).href,
    'http://localhost:3000/?debug=1&galaxy=2718&system=home&body=p2#preview');
  assert.equal(archiveUrl(noisyUrl, past.archive).href, 'http://localhost:3000/?debug=1&archive=life#preview');
});

test('历史存档的轨道按类型和旺盛度匹配，进入星区只恢复星区角色和对应地表', (t) => {
  const storage = memoryStorage(t);
  const sparse = createPlanet('life', 'sparse');
  const archive = { ...checkpoint(27, BLOCK.GLASS), seed: 671 };
  assert.ok(writeSave(sparse, archive));
  const unvisited = enter('galaxy=671&archive=life&life=sparse');
  assert.equal(unvisited.archiveOrbit.body.config.richness, 'sparse');
  assert.equal(unvisited.archiveOrbit.save, null);

  const star = enter('galaxy=671&planet=life&life=sparse');
  const state = checkpoint(87, BLOCK.IRON_ORE);
  assert.ok(star.voyage.save(star.system, star.body, state));
  const departure = enter('galaxy=671&archive=life&life=sparse');
  assert.deepEqual(departure.save.inventory, archive.inventory);
  assert.equal(departure.archiveOrbit.system.id, star.system.id);
  assert.equal(departure.archiveOrbit.body.id, star.body.id);
  assert.deepEqual(departure.archiveOrbit.save.inventory, state.inventory);
  assert.deepEqual(departure.archiveOrbit.save.edits, state.edits);
  assert.equal(storage.writes, 2);
  assert.deepEqual(loadSave(sparse).inventory, archive.inventory);
});

test('星区时钟与飞行、快速跃迁、重开地表一起保存，换行星继续同一时刻', (t) => {
  const storage = memoryStorage(t);
  const home = enter('galaxy=445');
  const stale = enter('galaxy=445');
  const { system, body, voyage } = home;
  const nextSystem = home.galaxy.getSystem('g12:0:-8');
  const nextBody = nextSystem.planets[0];
  const start = { ...checkpoint(21, BLOCK.GLASS), simulationSeconds: 320.75 };
  assert.equal(home.simulationSeconds, 0);
  assert.ok(voyage.stage(system, body, start, { nextSystem, nextBody }));
  assert.equal(storage.writes, 0);
  assert.ok(voyage.flush());
  const landed = enter();
  assert.equal(landed.body.id, nextBody.id);
  assert.equal(landed.simulationSeconds, start.simulationSeconds);
  assert.equal(enter('galaxy=445&system=home&body=p2').simulationSeconds, start.simulationSeconds);
  assert.equal(landed.voyage.surface(system, body).simulationSeconds, undefined);

  const local = checkpoint(44, BLOCK.LOG);
  const flying = { ...local, simulationSeconds: 908.375 };
  const flight = { x: 1234, y: -56, z: 789, yaw: 0.4, pitch: -0.2, targetSystemId: null, targetBodyId: null };
  assert.ok(landed.voyage.stage(nextSystem, nextBody, flying, { flight }));
  assert.ok(landed.voyage.stage(nextSystem, nextBody, local, { flight }), '省略时刻沿用暂存时刻');
  assert.ok(landed.voyage.flush());
  const resumed = enter('galaxy=445&space=1');
  assert.equal(resumed.simulationSeconds, flying.simulationSeconds);
  assert.deepEqual(resumed.flightState, flight);

  const reset = enter('galaxy=445&system=home&body=p2&new=1');
  assert.equal(reset.restored, false);
  assert.equal(reset.flightState, null);
  assert.equal(reset.simulationSeconds, flying.simulationSeconds);
  assert.ok(reset.voyage.save(system, body, checkpoint(10, BLOCK.STONE)));
  assert.equal(enter().simulationSeconds, flying.simulationSeconds);
  assert.equal(stale.voyage.save(system, body, start), false, '其他页面旧修订无法回写时刻');
  assert.equal(enter().simulationSeconds, flying.simulationSeconds);
  assert.equal(enter('galaxy=446').simulationSeconds, 0);
});

test('无效时刻不写入也不覆盖暂存，损坏的旧地表时刻以初始时间恢复', (t) => {
  const storage = memoryStorage(t);
  const setup = enter('galaxy=539');
  const { system, body, voyage } = setup;
  const snapshot = checkpoint(11, BLOCK.IRON_ORE);
  assert.ok(voyage.stage(system, body, { ...snapshot, simulationSeconds: 1294.75 }));
  for (const simulationSeconds of [undefined, null, -1, Infinity, NaN, '140', Number.MAX_SAFE_INTEGER]) {
    assert.equal(voyage.stage(system, body, { ...snapshot, simulationSeconds }), false);
    assert.match(voyage.error, /星区时刻/);
    assert.equal(voyage.save(system, body, { ...snapshot, simulationSeconds }), false);
  }
  assert.equal(storage.writes, 0);
  assert.ok(voyage.flush());
  assert.equal(enter().simulationSeconds, 1294.75);

  updateStoredRegion(539, (record) => {
    record.simulationSeconds = null;
    record.surfaces['home/p2'].time = 99;
  });
  assert.equal(enter().simulationSeconds, 0);
});

test('没有星区时钟的地表档用最后保存星球的经度和地方时迁入', (t) => {
  memoryStorage(t);
  const home = enter('galaxy=625');
  const homeState = { ...checkpoint(123, BLOCK.GLASS), time: 0.81 };
  assert.ok(home.voyage.save(home.system, home.body, homeState));
  const remote = enter('galaxy=625&system=s1&body=p1');
  const remoteState = { ...checkpoint(112, BLOCK.COAL_ORE), time: 0.42 };
  remoteState.player.z = remote.body.sizeBlocks / 2 + 40;
  assert.ok(remote.voyage.save(remote.system, remote.body, remoteState));
  updateStoredRegion(625, (record) => { delete record.simulationSeconds; });
  const migrated = enter('galaxy=625&system=home&body=p2');
  const canonicalX = remoteState.player.x - remote.body.sizeBlocks / 2;
  equalWithin(solarTimeOfDay(remote.system, remote.body, migrated.simulationSeconds, canonicalX), remoteState.time);
  assert.equal(enter().simulationSeconds, migrated.simulationSeconds);

  updateStoredRegion(625, (record) => { record.current.bodyId = 'unknown'; });
  equalWithin(solarTimeOfDay(home.system, home.body, enter().simulationSeconds, homeState.player.x), homeState.time);

  const archive = { ...checkpoint(62, BLOCK.STONE), time: 0.17, seed: 681 };
  const ordinary = createPlanet();
  assert.ok(writeSave(ordinary, archive));
  const historical = enter('galaxy=681&archive=life');
  const { system, body } = historical.archiveOrbit;
  equalWithin(solarTimeOfDay(system, body, historical.simulationSeconds, archive.player.x), archive.time);
  assert.equal(enter('galaxy=681').simulationSeconds, historical.simulationSeconds);
  assert.equal(loadSave(ordinary).simulationSeconds, undefined, '独立历史档保留原时钟格式');
});

test('旧飞行档在零时保持轨道中心并迁入本体坐标，只迁移一次', (t) => {
  memoryStorage(t);
  const home = enter('galaxy=634');
  const { system, body, voyage } = home;
  const center = spacePlanetPosition(system, body);
  const surface = { x: 381.5, y: 205.62, z: 778.5, yaw: 0.3, pitch: -0.12, roll: 0.25 };
  const flight = {
    ...surfaceToSpace(body, center, surface),
    targetSystemId: 'home', targetBodyId: 'p4',
    surfaceChart: { systemId: 'home', bodyId: 'p2', x: surface.x, z: surface.z },
  };
  const snapshot = { ...checkpoint(101, BLOCK.STONE), time: 0.9 };
  assert.ok(voyage.save(system, body, snapshot, { flight }));
  updateStoredRegion(634, (record) => { delete record.simulationSeconds; });
  const explicitLanding = enter('galaxy=634&system=home&body=p2');
  assert.equal(explicitLanding.simulationSeconds, 0, '深链不能改变旧飞行档使用的初始相位');
  assert.equal(explicitLanding.flightState, null);

  const migrated = enter('galaxy=634&space=1');
  assert.equal(migrated.simulationSeconds, 0);
  assert.notEqual(migrated.flightState.x, flight.x);
  assert.equal(migrated.flightState.targetBodyId, flight.targetBodyId);
  const landed = spaceToSurface(body, center, migrated.flightState, surface, bodyOrientation(system, body));
  for (const axis of ['x', 'y', 'z', 'yaw', 'pitch', 'roll']) equalWithin(landed[axis], surface[axis]);
  assert.ok(migrated.voyage.save(system, body, snapshot, { flight: migrated.flightState }));
  assert.deepEqual(enter().flightState, migrated.flightState);
});
