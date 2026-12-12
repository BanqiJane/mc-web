import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { BLOCK } from '../js/block-ids.js';
import { createGalaxy } from '../js/galaxy.js';
import { LegacyTerrain } from '../js/legacy-terrain.js';
import { createPlanet, PlanetTerrain } from '../js/planets.js';
import { surfaceBlock } from '../js/surface-topology.js';
import { buildOrbitalSurfaceMap } from '../js/space-terrain.js';
import { CHUNK, HEIGHT } from '../js/terrain-common.js';

const seed = 12345;
const planetTypes = ['life', 'mineral', 'ocean', 'desert', 'ice'];
const columnsPerChunk = CHUNK * CHUNK;
const ores = [BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE, BLOCK.DIAMOND_ORE];
const groundPlants = [BLOCK.TALL_GRASS, BLOCK.FLOWER_YELLOW, BLOCK.FLOWER_RED];
const plants = [BLOCK.LOG, BLOCK.LEAVES, BLOCK.CACTUS, ...groundPlants];

function generate(terrain, cx, cz) {
  const data = new Uint8Array(columnsPerChunk * HEIGHT);
  terrain.generateChunk(cx, cz, data);
  return data;
}

function survey(terrain, cx, cz, radius) {
  const blocks = new Uint32Array(256);
  const surfaces = new Uint32Array(256);
  for (let z = cz - radius; z <= cz + radius; z++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      const data = generate(terrain, x, z);
      for (const id of data) blocks[id]++;
      for (let col = 0; col < columnsPerChunk; col++) {
        let i = (HEIGHT - 1) * columnsPerChunk + col;
        while (i >= columnsPerChunk && data[i] === BLOCK.AIR) i -= columnsPerChunk;
        surfaces[data[i]]++;
      }
    }
  }
  const waterColumns = surfaces[BLOCK.WATER];
  const dryColumns = (2 * radius + 1) ** 2 * columnsPerChunk - waterColumns;
  return { blocks, surfaces, waterColumns, dryColumns };
}

function count(blocks, ids) {
  return ids.reduce((sum, id) => sum + blocks[id], 0);
}

function chunkHash(terrain, [cx, cz]) {
  return createHash('sha256').update(generate(terrain, cx, cz)).digest('hex');
}

test('生命星球默认普通旺盛度，树木和植被随旺盛度增加', () => {
  assert.deepEqual(createPlanet(), createPlanet('life', 'normal'));
  const [sparse, normal, lush] = ['sparse', 'normal', 'lush'].map((richness) =>
    survey(new PlanetTerrain(seed, createPlanet('life', richness)), 0, 0, 3).blocks,
  );
  assert.ok(normal[BLOCK.GRASS] > 0);
  assert.ok(normal[BLOCK.LOG] > sparse[BLOCK.LOG]);
  assert.ok(lush[BLOCK.LOG] > normal[BLOCK.LOG]);
  assert.ok(count(normal, groundPlants) > count(sparse, groundPlants));
  assert.ok(count(lush, groundPlants) > count(normal, groundPlants));
});

test('矿藏星球只生成岩石和矿物，矿石比例显著高于生命星球', () => {
  const life = survey(new PlanetTerrain(seed, createPlanet('life')), 0, 0, 3).blocks;
  const mineral = survey(new PlanetTerrain(seed, createPlanet('mineral')), 0, 0, 3).blocks;
  const rockAndOre = [BLOCK.STONE, ...ores];
  const allowed = [BLOCK.AIR, BLOCK.BEDROCK, ...rockAndOre];
  const generated = [...mineral.keys()].filter((id) => mineral[id] > 0);
  assert.deepEqual(generated.filter((id) => !allowed.includes(id)), []);
  assert.ok(ores.every((id) => mineral[id] > 0));
  const lifeOreRatio = count(life, ores) / count(life, rockAndOre);
  const mineralOreRatio = count(mineral, ores) / count(mineral, rockAndOre);
  assert.ok(mineralOreRatio > 1.5 * lifeOreRatio);
});

test('海洋星球在出生地附近有海岛，远海大部分地表被水覆盖', () => {
  const planet = createPlanet('ocean');
  const terrain = new PlanetTerrain(seed, planet);
  const nearOrigin = survey(terrain, 0, 0, 1);
  const remote = survey(terrain, -18, 17, 3);
  assert.ok(nearOrigin.dryColumns > 0);
  assert.ok(nearOrigin.waterColumns > 0);
  assert.ok(terrain.heightAt(8, 8) > planet.seaLevel);
  assert.ok(remote.waterColumns > 4 * remote.dryColumns);
  assert.ok(remote.blocks[BLOCK.WATER] > remote.waterColumns);
  assert.ok(remote.blocks[BLOCK.STONE] > 0);
});

test('沙漠星球以沙为地表，只有少数种子能生成稀疏仙人掌', () => {
  const desert = createPlanet('desert');
  const candidates = Array.from({ length: 512 }, (_, worldSeed) => new PlanetTerrain(worldSeed, desert));
  const withLife = candidates.filter((terrain) => terrain.desertHasLife);
  assert.ok(withLife.length > 0 && withLife.length < 32);

  const sterile = survey(new PlanetTerrain(seed, desert), 0, 0, 3);
  assert.ok(sterile.surfaces[BLOCK.SAND] > sterile.dryColumns * 0.75);
  assert.equal(sterile.waterColumns, 0);
  assert.equal(count(sterile.blocks, plants), 0);

  const living = survey(withLife[0], 0, 0, 4);
  assert.ok(living.blocks[BLOCK.CACTUS] > 0);
  assert.ok(living.blocks[BLOCK.CACTUS] < living.dryColumns / 50);
  assert.equal(count(living.blocks, plants), living.blocks[BLOCK.CACTUS]);

  const outsideHabitableZone = new PlanetTerrain(withLife[0].seed, { ...desert, allowLife: false });
  assert.equal(outsideHabitableZone.desertHasLife, false);
  assert.equal(survey(outsideHabitableZone, 0, 0, 4).blocks[BLOCK.CACTUS], 0);
});

test('冰封星球有冰雪地表、冰层与地下矿脉', () => {
  const config = createPlanet('ice');
  const terrain = new PlanetTerrain(seed, config, 2048);
  const { blocks, surfaces, dryColumns, waterColumns } = survey(terrain, 0, 0, 4);
  assert.equal(config.label, '冰封星球');
  assert.equal(config.faunaDensity, 0);
  assert.ok(surfaces[BLOCK.ICE] > 0 && surfaces[BLOCK.SNOW] > 0);
  assert.equal(surfaces[BLOCK.ICE] + surfaces[BLOCK.SNOW], dryColumns);
  assert.ok(blocks[BLOCK.ICE] > surfaces[BLOCK.ICE]);
  assert.ok(blocks[BLOCK.STONE] > 0 && count(blocks, ores) > 0);
  assert.equal(waterColumns, 0);
  assert.equal(count(blocks, plants), 0);
});

test('冰封海洋和河道在完整冰盖下生成液态水', () => {
  const body = createGalaxy(seed).getSystem('home').planets.at(-1);
  const terrain = new PlanetTerrain(body.seed, body.config, body.sizeBlocks);
  const columnAt = (x, z) => {
    const chunk = generate(terrain, Math.floor(x / CHUNK), Math.floor(z / CHUNK));
    const offset = (z & (CHUNK - 1)) * CHUNK + (x & (CHUNK - 1));
    return Array.from({ length: HEIGHT }, (_, y) => chunk[y * columnsPerChunk + offset]);
  };
  const checkWater = (x, z, cap, region) => {
    const top = terrain.heightAt(x, z);
    const blocks = columnAt(x, z);
    assert.equal(terrain.regionAt(x, z), region);
    assert.ok(blocks.slice(top + 1).every(id => id === BLOCK.AIR));
    const waterTop = top - cap;
    assert.deepEqual(blocks.slice(waterTop + 1, top + 1), Array(cap).fill(BLOCK.ICE));
    const depth = blocks.filter(id => id === BLOCK.WATER).length;
    assert.ok(depth >= 3);
    assert.deepEqual(blocks.slice(waterTop - depth + 1, waterTop + 1), Array(depth).fill(BLOCK.WATER));
    assert.ok([BLOCK.STONE, ...ores].includes(blocks[waterTop - depth]));
    return depth;
  };

  const nearShore = checkWater(-43, -64, 2, '冰封海洋');
  const offshore = checkWater(-8, -160, 2, '冰封海洋');
  assert.ok(offshore > nearShore);
  assert.equal(checkWater(7, 8, 1, '冰封河道'), 4);
  assert.equal(terrain.regionAt(26, -12), '冰川');
  assert.ok(!columnAt(26, -12).includes(BLOCK.WATER));
});

test('同一种子和星球在负坐标区块交界不受生成顺序影响', () => {
  const coords = [[-2, -1], [-1, -1], [0, -1]];
  for (const type of planetTypes) {
    const planet = createPlanet(type, 'lush');
    const forward = new PlanetTerrain(seed, planet);
    const backward = new PlanetTerrain(seed, planet);
    const expected = coords.map((coord) => chunkHash(forward, coord));
    const reordered = [...coords].reverse().map((coord) => chunkHash(backward, coord)).reverse();
    assert.deepEqual(reordered, expected, type);
    assert.deepEqual(coords.map((coord) => chunkHash(forward, coord)), expected, type);
    assert.notEqual(chunkHash(new PlanetTerrain(seed + 1, planet), coords[1]), expected[1], type);
  }
});

test('跨接缝的树冠仍用规范经纬度计算树根', () => {
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), 32);
  const heightAt = terrain.heightAt.bind(terrain);
  terrain.heightAt = (x, z) => {
    assert.ok(x >= -16 && x < 16 && z >= -16 && z < 16, `越界树根 ${x},${z}`);
    return heightAt(x, z);
  };
  for (const x of [-1, 0]) {
    for (const z of [-1, 0]) generate(terrain, x, z);
  }
});

test('整圈都使用同一组地形和区块数据，经线接缝延续西侧原形', () => {
  const size = 1024, half = size / 2;
  for (const type of planetTypes) {
    const config = createPlanet(type);
    const planet = new PlanetTerrain(seed, config, size);
    const original = new PlanetTerrain(seed, config);
    assert.deepEqual(generate(planet, 0, 0), generate(original, 0, 0));
    for (const z of [-73, 0, 45, 111]) {
      assert.equal(planet.heightAt(half - 1, z), original.heightAt(-half - 1, z));
      assert.equal(planet.regionAt(half - 1, z), original.regionAt(-half - 1, z));
      for (const x of [-half, -half + 1, 8, half - 1]) {
        assert.equal(planet.heightAt(x + size, z), planet.heightAt(x, z));
        assert.equal(planet.regionAt(x - 2 * size, z), planet.regionAt(x, z));
      }
    }
    for (const cx of [-half / CHUNK, half / CHUNK - 1, 0]) {
      assert.deepEqual(generate(planet, cx + size / CHUNK, 0), generate(planet, cx, 0));
    }
  }
});

test('树冠在同一棵树上的经向接缝两边都生长', () => {
  const size = 1536, half = size / 2;
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), size);
  let z = 0;
  let root;
  while (z < half / 2) {
    root = terrain.treeAt(-half, z);
    if (root && terrain.heightAt(half - 1, z) < root.height + root.trunk) break;
    z++;
  }
  assert.ok(root && z < half / 2);
  const onEast = terrain.treeAt(half, z);
  assert.deepEqual(onEast, root);
  const east = generate(terrain, half / CHUNK - 1, Math.floor(z / CHUNK));
  const west = generate(terrain, -half / CHUNK, Math.floor(z / CHUNK));
  const row = (root.height + root.trunk + 1) * columnsPerChunk + (z % CHUNK) * CHUNK;
  assert.equal(east[row + CHUNK - 1], BLOCK.LEAVES);
  assert.equal(west[row], BLOCK.LEAVES);
});

test('过去两极继续同一块地表，球面贴图的极点各自收拢', () => {
  const size = 1536, half = size / 2;
  for (const type of planetTypes) {
    const config = createPlanet(type);
    const terrain = new PlanetTerrain(seed, config, size);
    const { pixels, width, height } = buildOrbitalSurfaceMap({ seed, config, sizeBlocks: size }, 32, 16);
    for (const pole of [-1, 1]) {
      const lastZ = pole > 0 ? half - 1 : -half;
      const outside = lastZ + pole;
      const heightAtPole = terrain.heightAt(0, lastZ);
      const row = pole > 0 ? height - 1 : 0;
      for (let x = -half; x < half; x += 29) {
        const folded = surfaceBlock(x, outside, size);
        assert.equal(terrain.heightAt(x, lastZ), heightAtPole);
        assert.equal(terrain.heightAt(x, outside), terrain.heightAt(folded.x, folded.z));
        assert.equal(terrain.regionAt(x, outside), terrain.regionAt(folded.x, folded.z));
      }
      const start = row * width * 4;
      for (let x = 1; x < width; x++) {
        assert.deepEqual(pixels.subarray(start + 4 * x, start + 4 * x + 4), pixels.subarray(start, start + 4));
      }
    }
  }
});

test('旧存档使用的基础区块与原版生成器一致', () => {
  const terrain = new LegacyTerrain(seed);
  assert.deepEqual(
    [[-1, -1], [0, 0], [1, 1]].map((coord) => chunkHash(terrain, coord)),
    [
      'd5a91366018bacd776f73d88ff764c932e35de1116e8ab5052cab4eb66694ea9',
      'a02bd059d88b38d484d6db1d1c5ff97ec99a035e814142a3ea70fa7929656d26',
      'ba7c3301308a102976287c02b69d504f364c28ebdaa6f248618a0e5bd3f0e6e4',
    ],
  );
});
