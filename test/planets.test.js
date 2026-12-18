import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  BLOCK, LEAVES_BLOCKS, LEAVES_TO_SAPLING, LOG_BLOCKS, PLANT_BLOCKS,
  SAPLING_BLOCKS, SAPLING_TO_SPECIES, isGrassLikeBlock, isLeavesBlock,
} from '../js/block-ids.js';
import { createGalaxy } from '../js/galaxy.js';
import { LegacyTerrain } from '../js/legacy-terrain.js';
import { atmosphereStrength, createPlanet, PlanetTerrain } from '../js/planets.js';
import { surfaceBlock } from '../js/surface-topology.js';
import { buildOrbitalSurfaceMap, sampleVisibleTerrain } from '../js/space-terrain.js';
import { CHUNK, DEPTH, HEIGHT, TREE_SPECIES, findGiantSaplingOrigin, growSaplingAt } from '../js/terrain-common.js';
import { LEAF_TILE_INDEX, LEAF_TILE_UV, LEAF_FROND_A_UV, LEAF_FROND_B_UV } from '../js/leaf-textures.js';

const seed = 12345;
const planetTypes = ['life', 'mineral', 'ocean', 'desert', 'ice', 'scorched'];
const columnsPerChunk = CHUNK * CHUNK;
const ores = [BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE, BLOCK.DIAMOND_ORE];
const groundPlants = [...PLANT_BLOCKS];
const plants = [...LOG_BLOCKS, ...LEAVES_BLOCKS, BLOCK.MANGROVE_ROOTS, BLOCK.CACTUS, ...groundPlants];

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
  assert.ok(normal[BLOCK.GRASS] + normal[BLOCK.SAVANNA_GRASS] > 0);
  assert.ok(count(normal, LOG_BLOCKS) > count(sparse, LOG_BLOCKS));
  assert.ok(count(lush, LOG_BLOCKS) > count(normal, LOG_BLOCKS));
  assert.ok(count(normal, groundPlants) > count(sparse, groundPlants));
  assert.ok(count(lush, groundPlants) > count(normal, groundPlants));
});

test('矿藏星球只生成岩石、深层方块、沙砾和矿物，矿石比例显著高于生命星球', () => {
  const life = survey(new PlanetTerrain(seed, createPlanet('life')), 0, 0, 3).blocks;
  const mineralSurvey = survey(new PlanetTerrain(seed, createPlanet('mineral')), 0, 0, 3);
  const mineral = mineralSurvey.blocks;
  const allOres = [
    BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE,
    BLOCK.DEEPSLATE_COAL_ORE, BLOCK.DEEPSLATE_IRON_ORE, BLOCK.DEEPSLATE_GOLD_ORE, BLOCK.DEEPSLATE_DIAMOND_ORE,
  ];
  const rockAndOre = [BLOCK.STONE, BLOCK.DEEPSLATE, BLOCK.BASALT, BLOCK.LAVA, BLOCK.MAGMA_BLOCK, ...allOres];
  const allowed = [BLOCK.AIR, BLOCK.BEDROCK, BLOCK.GRAVEL, ...rockAndOre];
  const generated = [...mineral.keys()].filter((id) => mineral[id] > 0);
  assert.deepEqual(generated.filter((id) => !allowed.includes(id)), []);
  assert.ok(allOres.every((id) => mineral[id] > 0));
  assert.ok(mineral[BLOCK.DEEPSLATE] > 0 && mineral[BLOCK.LAVA] > 0 && mineral[BLOCK.MAGMA_BLOCK] > 0);
  assert.ok(mineralSurvey.surfaces[BLOCK.GRAVEL] > mineralSurvey.dryColumns * 0.9,
    '矿藏星球表面应基本由沙砾覆盖');
  const lifeOreRatio = count(life, allOres) / count(life, rockAndOre);
  const mineralOreRatio = count(mineral, allOres) / count(mineral, rockAndOre);
  assert.ok(mineralOreRatio > 1.5 * lifeOreRatio);
});

test('矿藏星球以沙砾为主，少量岩石山与岩石平原出露', () => {
  const terrain = new PlanetTerrain(seed, createPlanet('mineral'), 3072);
  const regions = new Map();
  let total = 0;
  for (let z = -1536; z < 1536; z += 24) {
    for (let x = -1536; x < 1536; x += 24) {
      const label = terrain.regionAt(x, z);
      regions.set(label, (regions.get(label) ?? 0) + 1);
      total++;
    }
  }
  const mountains = regions.get('岩石山') ?? 0;
  const plains = regions.get('岩石平原') ?? 0;
  const gravel = (regions.get('断崖台地') ?? 0) + (regions.get('砾石荒原') ?? 0);
  assert.ok(mountains > 0 && plains > 0, '应生成两种岩石地貌');
  assert.ok(mountains + plains < total * 0.15, '岩石地貌合计应保持小概率');
  assert.ok(gravel > total * 0.8, '沙砾仍应覆盖绝大部分地表');
});

test('沙漠、冰封和炙热星球有三档大气，真空最常见且厚度密度随机', () => {
  const types = ['desert', 'ice', 'scorched'];
  for (const type of types) {
    const none = createPlanet(type, 'normal', 0.10).atmosphere;
    assert.equal(none.tier, 'none');
    assert.equal(none.hasAtmosphere, false);
    assert.equal(none.hasClouds, false);
    assert.equal(none.thickness, 0);
    assert.equal(none.density, 0);

    const thin = createPlanet(type, 'normal', 0.70).atmosphere;
    assert.equal(thin.tier, 'thin');
    assert.equal(thin.hasAtmosphere, true);
    assert.ok(thin.thickness >= 0.62 && thin.thickness < 0.75);
    assert.ok(thin.density >= 0.18 && thin.density < 0.30);
    assert.ok(thin.scaleHeight >= 18);

    const variable = createPlanet(type, 'normal', 0.95).atmosphere;
    assert.equal(variable.tier, 'variable');
    assert.equal(variable.hasAtmosphere, true);
    assert.ok(variable.thickness >= 0.78 && variable.thickness <= 1.5);
    assert.ok(variable.density >= 0.24 && variable.density <= 1.24);
  }

  assert.deepEqual(createPlanet('desert', 'normal', 0.93), createPlanet('desert', 'normal', 0.93));
  const variableProfiles = Array.from({ length: 16 }, (_, i) =>
    createPlanet('ice', 'normal', 0.89 + i * 0.0065).atmosphere);
  assert.ok(new Set(variableProfiles.map(p => p.thickness.toFixed(4))).size > 8);
  assert.ok(new Set(variableProfiles.map(p => p.density.toFixed(4))).size > 8);
  assert.equal(atmosphereStrength(createPlanet('desert', 'normal', 0.1).atmosphere), 0);
  assert.ok(atmosphereStrength(createPlanet('desert', 'normal', 0.95).atmosphere) > 0);

  const counts = { none: 0, thin: 0, variable: 0 };
  for (let worldSeed = 1; worldSeed <= 32; worldSeed++) {
    for (const system of createGalaxy(worldSeed).systems) {
      for (const body of [...system.planets, ...system.moons]) {
        if (types.includes(body.config.type)) counts[body.config.atmosphere.tier]++;
      }
    }
  }
  assert.ok(counts.none > counts.thin, `真空应最常见：${JSON.stringify(counts)}`);
  assert.ok(counts.thin > counts.variable, `稀薄大气应多于稀薄至厚实：${JSON.stringify(counts)}`);
});

test('炙热星球遍布岩浆与火山岩，地底有玄武岩脉络，钻石和黄金略高于其他星球', () => {
  const config = createPlanet('scorched');
  const terrain = new PlanetTerrain(seed, config, 3072);
  const { blocks, surfaces } = survey(terrain, 0, 0, 4);
  assert.equal(config.label, '炙热星球');
  assert.equal(config.atmosphere.hasAtmosphere, false);
  assert.ok(terrain.heightAt(8, 8) > config.seaLevel, '出生台地应高于岩浆海');
  assert.ok(surfaces[BLOCK.LAVA] > (surfaces[BLOCK.LAVA] + surfaces[BLOCK.BASALT]) * 0.2,
    '岩浆海应覆盖显著面积');
  for (const [id, label] of [
    [BLOCK.LAVA, '岩浆'], [BLOCK.MAGMA_BLOCK, '岩浆块'], [BLOCK.BLACKSTONE, '黑石'],
    [BLOCK.BASALT, '玄武岩'], [BLOCK.GRANITE, '花岗岩'], [BLOCK.GRAVEL, '沙砾'],
  ]) {
    assert.ok(blocks[id] > 0, `地表应生成${label}`);
  }

  const deepRates = (type) => {
    const counts = survey(new PlanetTerrain(seed, createPlanet(type)), 0, 0, 3).blocks;
    const deepRock = counts[BLOCK.DEEPSLATE] + counts[BLOCK.DEEPSLATE_COAL_ORE]
      + counts[BLOCK.DEEPSLATE_IRON_ORE] + counts[BLOCK.DEEPSLATE_GOLD_ORE]
      + counts[BLOCK.DEEPSLATE_DIAMOND_ORE];
    return {
      basalt: counts[BLOCK.BASALT],
      diamond: counts[BLOCK.DEEPSLATE_DIAMOND_ORE] / deepRock,
      gold: counts[BLOCK.DEEPSLATE_GOLD_ORE] / deepRock,
    };
  };
  const life = deepRates('life');
  const mineral = deepRates('mineral');
  const scorched = deepRates('scorched');
  assert.ok(life.basalt > 0, '普通星球地底也应生成干涸的玄武岩脉络');
  assert.ok(life.diamond < 0.004 && life.gold < 0.012, '普通星球的钻石和黄金概率应已下调');
  assert.ok(scorched.diamond > mineral.diamond && scorched.diamond > life.diamond);
  assert.ok(scorched.gold > mineral.gold && scorched.gold > life.gold);
});

test('深层世界高度扩展，钻石仅在深层生成且黄金在深层概率更高', () => {
  const terrain = new PlanetTerrain(seed, createPlanet('life'));
  let maxH = 0;
  let upperGold = 0, upperRock = 0, deepGold = 0, deepRock = 0;
  let upperDiamond = 0, deepDiamond = 0;
  let undergroundGravel = 0;
  for (let cz = -4; cz <= 4; cz++) {
    for (let cx = -4; cx <= 4; cx++) {
      const chunk = generate(terrain, cx, cz);
      for (let z = 0; z < CHUNK; z++) {
        for (let x = 0; x < CHUNK; x++) {
          const h = terrain.heightAt(cx * CHUNK + x, cz * CHUNK + z);
          if (h > maxH) maxH = h;
          const col = z * CHUNK + x;
          for (let y = 1; y < HEIGHT; y++) {
            const id = chunk[y * columnsPerChunk + col];
            if (id === BLOCK.DIAMOND_ORE) upperDiamond++;
            if (id === BLOCK.DEEPSLATE_DIAMOND_ORE) deepDiamond++;
            if (id === BLOCK.GOLD_ORE) upperGold++;
            if (id === BLOCK.DEEPSLATE_GOLD_ORE) deepGold++;
            if (id === BLOCK.GRAVEL && y < h - 8) undergroundGravel++;
            if (id === BLOCK.STONE || id === BLOCK.COAL_ORE || id === BLOCK.IRON_ORE || id === BLOCK.GOLD_ORE) upperRock++;
            if (id === BLOCK.DEEPSLATE || id === BLOCK.DEEPSLATE_COAL_ORE || id === BLOCK.DEEPSLATE_IRON_ORE || id === BLOCK.DEEPSLATE_GOLD_ORE || id === BLOCK.DEEPSLATE_DIAMOND_ORE) deepRock++;
          }
        }
      }
    }
  }
  assert.ok(maxH > 72 + DEPTH, `山脉高度应显著提升 (maxH=${maxH})`);
  assert.equal(upperDiamond, 0, '钻石不应在浅层生成');
  assert.ok(deepDiamond > 0, '深层应生成深层钻石矿石');
  assert.ok(deepGold / deepRock > upperGold / upperRock, '黄金在深层应拥有更高的生成概率');
  assert.ok(undergroundGravel > 0, '地下应生成沙砾团块');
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
  assert.ok(remote.blocks[BLOCK.GRAVEL] > 0, '海床应生成沙砾');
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
  assert.ok(surfaces[BLOCK.ICE] > 0 && surfaces[BLOCK.SNOW] > 0 && surfaces[BLOCK.SNOW_LAYER] > 0);
  assert.equal(
    surfaces[BLOCK.ICE] + surfaces[BLOCK.SNOW] + surfaces[BLOCK.SNOW_LAYER] + surfaces[BLOCK.STONE],
    dryColumns,
  );
  assert.ok(blocks[BLOCK.ICE] > surfaces[BLOCK.ICE]);
  assert.ok(blocks[BLOCK.STONE] > 0 && count(blocks, ores) > 0);
  assert.equal(waterColumns, 0);
  assert.equal(count(blocks, plants), 0);
});

test('沙漠、冰封和海洋星球地下自然生成连续矿脉与矿道，且海床和冰盖保持密封', () => {
  const veinOres = new Set([
    BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE, BLOCK.DIAMOND_ORE,
    BLOCK.DEEPSLATE_COAL_ORE, BLOCK.DEEPSLATE_IRON_ORE,
    BLOCK.DEEPSLATE_GOLD_ORE, BLOCK.DEEPSLATE_DIAMOND_ORE,
  ]);
  const radius = 1;
  const size = CHUNK * (2 * radius + 1);
  const maxH = HEIGHT;

  for (const type of ['desert', 'ice', 'ocean']) {
    for (const s of [seed, 7919]) {
      const config = createPlanet(type);
      const terrain = new PlanetTerrain(s, config);
      const grid = new Uint8Array(size * size * maxH);
      let undergroundAir = 0;
      let oreBlocks = 0;
      let oreOutsideWall = 0;

      for (let cz = -radius; cz <= radius; cz++) {
        for (let cx = -radius; cx <= radius; cx++) {
          const chunk = generate(terrain, cx, cz);
          for (let z = 0; z < CHUNK; z++) {
            for (let x = 0; x < CHUNK; x++) {
              const wx = cx * CHUNK + x;
              const wz = cz * CHUNK + z;
              const height = terrain.heightAt(wx, wz);
              const surface = terrain.surfaceAt(wx, wz, height);
              const column = z * CHUNK + x;
              const at = (y) => chunk[column + y * columnsPerChunk];
              for (let y = 1; y <= height; y++) {
                const id = at(y);
                if (veinOres.has(id)) {
                  const gx = wx + radius * CHUNK;
                  const gz = wz + radius * CHUNK;
                  grid[(y * size + gz) * size + gx] = 1;
                  oreBlocks++;
                  if (!terrain.inTunnelWallAt(wx, y, wz)) oreOutsideWall++;
                }
                if (y >= 3 && y <= height - 8 && (id === BLOCK.AIR || id === BLOCK.LAVA)) undergroundAir++;
              }
              if (type === 'desert') {
                for (let y = height - 3; y <= height; y++) assert.notEqual(at(y), BLOCK.AIR);
              } else if (type === 'ocean') {
                if (height < config.seaLevel) {
                  for (let y = height - 2; y <= height; y++) {
                    assert.notEqual(at(y), BLOCK.AIR, '海洋海床不应被地下矿道挖穿');
                  }
                  for (let y = height + 1; y <= config.seaLevel; y++) assert.equal(at(y), BLOCK.WATER);
                }
              } else {
                const depth = terrain.frozenWaterDepth(wx, wz, surface);
                if (depth > 0) {
                  assert.equal(at(height), BLOCK.ICE);
                  const stoneTop = height - surface.depth - depth;
                  for (let y = stoneTop - 3; y <= stoneTop; y++) {
                    assert.ok(at(y) !== BLOCK.AIR && at(y) !== BLOCK.WATER,
                      '冰封星球的冰盖与水层下方应保留完整岩层顶板');
                  }
                }
              }
            }
          }
        }
      }

      assert.ok(undergroundAir > 12000, `${type}(${s}) 地下应有更多更长的自然矿道与洞穴 (air=${undergroundAir})`);
      assert.ok(oreBlocks > 1200, `${type}(${s}) 地下应有自然矿脉 (ore=${oreBlocks})`);
      assert.equal(oreOutsideWall, 0, `${type}(${s}) 矿物应全部集中在矿道壁上，实心岩石层不再生成矿脉`);

      const seen = new Uint8Array(grid.length);
      let largest = 0;
      let largeClusters = 0;
      for (let start = 0; start < grid.length; start++) {
        if (!grid[start] || seen[start]) continue;
        const stack = [start];
        seen[start] = 1;
        let count = 0;
        while (stack.length) {
          const j = stack.pop();
          count++;
          const gx = j % size;
          const gz = Math.floor(j / size) % size;
          const y = Math.floor(j / (size * size));
          for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
            const nx = gx + dx, ny = y + dy, nz = gz + dz;
            if (nx < 0 || nx >= size || nz < 0 || nz >= size || ny < 0 || ny >= maxH) continue;
            const k = (ny * size + nz) * size + nx;
            if (grid[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
          }
        }
        if (count > largest) largest = count;
        if (count >= 5) largeClusters++;
      }
      assert.ok(largeClusters > 60, `${type}(${s}) 应形成多条连续矿脉`);
      assert.ok(largest >= 15, `${type}(${s}) 应存在沿矿道壁延伸的主矿脉 (largest=${largest})`);
    }
  }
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

  let seaShallow = null, seaDeep = null, river = null, glacier = null;
  for (let z = -180; z <= 180; z += 4) {
    for (let x = -180; x <= 180; x += 4) {
      const region = terrain.regionAt(x, z);
      if (region === '冰封海洋') {
        const depth = columnAt(x, z).filter(id => id === BLOCK.WATER).length;
        if (!seaShallow || depth < seaShallow.depth) seaShallow = { x, z, depth };
        if (!seaDeep || depth > seaDeep.depth) seaDeep = { x, z, depth };
      } else if (region === '冰封河道' && !river) {
        river = { x, z };
      } else if (region === '冰川' && !glacier) {
        glacier = { x, z };
      }
    }
  }
  assert.ok(seaShallow && seaDeep && river && glacier);
  const nearShore = checkWater(seaShallow.x, seaShallow.z, 2, '冰封海洋');
  const offshore = checkWater(seaDeep.x, seaDeep.z, 2, '冰封海洋');
  assert.ok(offshore > nearShore);
  assert.equal(checkWater(river.x, river.z, 1, '冰封河道'), 4);
  assert.equal(terrain.regionAt(glacier.x, glacier.z), '冰川');
  assert.ok(!columnAt(glacier.x, glacier.z).includes(BLOCK.WATER));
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
  const expectedLeaf = root.leaves ?? BLOCK.LEAVES;
  let eastHasLeaf = false;
  let westHasLeaf = false;
  for (let y = root.height + 1; y <= root.height + root.trunk + 3; y++) {
    for (let dz = -2; dz <= 2; dz++) {
      const lz = ((z + dz) % CHUNK + CHUNK) % CHUNK;
      if (east[y * columnsPerChunk + lz * CHUNK + CHUNK - 1] === expectedLeaf) eastHasLeaf = true;
      if (west[y * columnsPerChunk + lz * CHUNK] === expectedLeaf) westHasLeaf = true;
    }
  }
  assert.ok(eastHasLeaf && westHasLeaf, `树种 ${root.species} 的树冠应在经向接缝两侧均生长`);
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
  const classicTop = columnsPerChunk * 64;
  assert.deepEqual(
    [[-1, -1], [0, 0], [1, 1]].map((coord) => {
      const data = generate(terrain, ...coord);
      assert.ok(data.subarray(classicTop).every((id) => id === BLOCK.AIR));
      return createHash('sha256').update(data.subarray(0, classicTop)).digest('hex');
    }),
    [
      'd5a91366018bacd776f73d88ff764c932e35de1116e8ab5052cab4eb66694ea9',
      'a02bd059d88b38d484d6db1d1c5ff97ec99a035e814142a3ea70fa7929656d26',
      'ba7c3301308a102976287c02b69d504f364c28ebdaa6f248618a0e5bd3f0e6e4',
    ],
  );
});

test('高山可自然突破旧上限且山顶不会被强行削平', () => {
  const oldCap = 118 + DEPTH;
  for (const [type, testSeed, minPeak] of [['life', seed, 140 + DEPTH], ['ice', 3, 135 + DEPTH]]) {
    const terrain = new PlanetTerrain(testSeed, createPlanet(type));
    let peak = { x: 0, z: 0, h: 0 };
    let countAt118 = 0;
    let countAbove118 = 0;
    for (let z = -1536; z < 1536; z += 8) {
      for (let x = -1536; x < 1536; x += 8) {
        const h = terrain.heightAt(x, z);
        if (h === oldCap) countAt118++;
        if (h > oldCap) countAbove118++;
        if (h > peak.h) peak = { x, z, h };
      }
    }
    assert.ok(peak.h >= minPeak, `${type} 星球主峰高度应突破旧上限 (${peak.h} < ${minPeak})`);
    assert.ok(countAbove118 > countAt118 * 4, `${type} 星球不应在 y=${oldCap} 堆积截断平台`);

    const cx = Math.floor(peak.x / CHUNK);
    const cz = Math.floor(peak.z / CHUNK);
    const data = generate(terrain, cx, cz);
    const lx = ((peak.x % CHUNK) + CHUNK) % CHUNK;
    const lz = ((peak.z % CHUNK) + CHUNK) % CHUNK;
    const col = lz * CHUNK + lx;
    assert.notEqual(data[peak.h * columnsPerChunk + col], BLOCK.AIR, '主峰顶点应实际生成实体方块');
    assert.equal(data[(HEIGHT - 1) * columnsPerChunk + col], BLOCK.AIR, '世界顶部仍留有余量空间');
  }
});

test('高山参照原版生成多格厚雪块、陡崖裸岩与雪线顶层雪', () => {
  const terrain = new PlanetTerrain(seed, createPlanet('life'));
  // 先找到一座高山主峰所在的区域进行逐列核查
  let peak = { x: 0, z: 0, h: 0 };
  for (let z = -1536; z < 1536; z += 16) {
    for (let x = -1536; x < 1536; x += 16) {
      const h = terrain.heightAt(x, z);
      if (h > peak.h) peak = { x, z, h };
    }
  }
  const pcx = Math.floor(peak.x / CHUNK);
  const pcz = Math.floor(peak.z / CHUNK);

  let multiBlockSnow = 0;
  let maxSnowDepth = 0;
  let summitSnowCaps = 0;
  let transitionSnowCaps = 0;
  let steepBareRock = 0;
  let gravelPeaks = 0;

  for (let cz = pcz - 6; cz <= pcz + 6; cz++) {
    for (let cx = pcx - 6; cx <= pcx + 6; cx++) {
      const data = generate(terrain, cx, cz);
      for (let lz = 0; lz < CHUNK; lz++) {
        for (let lx = 0; lx < CHUNK; lx++) {
          const wx = cx * CHUNK + lx;
          const wz = cz * CHUNK + lz;
          const h = terrain.heightAt(wx, wz);
          const snowLine = terrain.snowLineAt(wx, wz);
          const col = lz * CHUNK + lx;
          if (h >= 70 + DEPTH && h < snowLine && terrain.surfaceAt(wx, wz, h).top === BLOCK.GRAVEL) gravelPeaks++;
          let snowCount = 0;
          for (let y = h; y > 0 && data[y * columnsPerChunk + col] === BLOCK.SNOW; y--) {
            snowCount++;
          }
          if (snowCount >= 3) multiBlockSnow++;
          if (snowCount > maxSnowDepth) maxSnowDepth = snowCount;

          const cap = data[(h + 1) * columnsPerChunk + col] === BLOCK.SNOW_LAYER;
          if (h >= snowLine && cap) summitSnowCaps++;
          if (h < snowLine && h >= snowLine - 6 && cap) transitionSnowCaps++;
          if (h >= snowLine && terrain.slopeAt(wx, wz, h) >= 3 && data[h * columnsPerChunk + col] === BLOCK.STONE) {
            steepBareRock++;
          }
        }
      }
    }
  }

  assert.ok(multiBlockSnow > 100, `山顶与缓坡应生成大面积 3 格以上积雪 (multiBlockSnow=${multiBlockSnow})`);
  assert.ok(maxSnowDepth >= 5 && maxSnowDepth <= 6, `高山积雪厚度应达 5~6 格 (maxSnowDepth=${maxSnowDepth})`);
  assert.ok(summitSnowCaps > 50, `积雪表面应铺设 1/8 格顶层雪 (summitSnowCaps=${summitSnowCaps})`);
  assert.ok(transitionSnowCaps > 10, `雪线过渡带应生成参差的顶层雪 (transitionSnowCaps=${transitionSnowCaps})`);
  assert.ok(steepBareRock > 0, '高山陡峭崖壁应裸露岩石而非悬空挂厚雪');
  assert.ok(gravelPeaks > 0, '雪线以下的山顶和高坡应出露沙砾');
});

test('生命星球内陆河流具备充足河道宽度、水深与平滑河岸过渡', () => {
  const planet = createPlanet('life');
  const terrain = new PlanetTerrain(seed, planet);
  const { seaLevel } = planet;
  const crossings = [];

  for (let z = -1400; z <= 1400; z += 40) {
    let runStart = null;
    let deepest = null;
    let leftLand = false;
    let dryStreak = 0;

    for (let x = -1400; x <= 1400; x++) {
      const h = terrain.heightAt(x, z);
      if (h < seaLevel) {
        if (runStart === null) {
          runStart = x;
          deepest = { x, z, depth: seaLevel - h };
          leftLand = dryStreak >= 20;
        } else if (seaLevel - h > deepest.depth) {
          deepest = { x, z, depth: seaLevel - h };
        }
        dryStreak = 0;
      } else {
        if (runStart !== null) {
          const width = x - runStart;
          // 两侧都有连续陆地且跨度不超过海洋尺度，即为内陆河道断面
          if (leftLand && width <= 80) {
            let rightDry = 0;
            for (let rx = x; rx < x + 20; rx++) {
              if (terrain.heightAt(rx, z) >= seaLevel) rightDry++;
              else break;
            }
            if (rightDry >= 20) crossings.push({ xStart: runStart, xEnd: x, width, ...deepest });
          }
          runStart = null;
          deepest = null;
        }
        dryStreak++;
      }
    }
  }

  assert.ok(crossings.length >= 20, `应能稳定探测到多条内陆河道断面 (count=${crossings.length})`);
  const sortedWidths = crossings.map(c => c.width).sort((a, b) => a - b);
  const sortedDepths = crossings.map(c => c.depth).sort((a, b) => a - b);
  const medianWidth = sortedWidths[Math.floor(sortedWidths.length / 2)];
  const medianDepth = sortedDepths[Math.floor(sortedDepths.length / 2)];

  assert.ok(medianWidth >= 12, `内陆河道中位宽度应充足 (medianWidth=${medianWidth})`);
  assert.ok(medianDepth >= 6, `内陆河道中位中心水深应达 6 格以上 (medianDepth=${medianDepth})`);

  // 核查河岸带既有自然起伏（不全是人工抹平缓坡），又无垂直断崖，且包含草地、沙子、泥土、石头多元材质
  let bankSteps = 0;
  let twoBlockSteps = 0;
  let smoothSteps = 0;
  let maxShoreStep = 0;
  const shoreTops = new Map();
  const bedTops = new Map();
  for (const c of crossings) {
    let prev = terrain.heightAt(c.xStart - 10, c.z);
    for (let x = c.xStart - 9; x <= c.xEnd + 10; x++) {
      const curr = terrain.heightAt(x, c.z);
      const step = Math.abs(curr - prev);
      bankSteps++;
      if (step === 2) twoBlockSteps++;
      if (step <= 2) smoothSteps++;
      const nearShore = Math.abs(x - c.xStart) <= 6 || Math.abs(x - c.xEnd) <= 6;
      if (nearShore && step > maxShoreStep) maxShoreStep = step;
      const top = terrain.surfaceAt(x, c.z, curr).top;
      if (curr < seaLevel) {
        bedTops.set(top, (bedTops.get(top) ?? 0) + 1);
      } else if (Math.abs(x - c.xStart) <= 4 || Math.abs(x - c.xEnd) <= 4) {
        shoreTops.set(top, (shoreTops.get(top) ?? 0) + 1);
      }
      prev = curr;
    }
  }
  assert.ok(maxShoreStep <= 3, `河岸水陆交界处不应出现断崖跳变 (maxShoreStep=${maxShoreStep})`);
  assert.ok(smoothSteps / bankSteps >= 0.99, `河岸过渡(<=2格)比例应达 99% 以上 (${smoothSteps}/${bankSteps})`);
  assert.ok(twoBlockSteps >= 80, `河岸应保留自然起伏微坎而非完全抹平 (twoBlockSteps=${twoBlockSteps})`);

  const totalShore = [...shoreTops.values()].reduce((a, b) => a + b, 0);
  for (const id of [BLOCK.GRASS, BLOCK.SAND, BLOCK.DIRT, BLOCK.STONE]) {
    assert.ok((shoreTops.get(id) ?? 0) > 0, `河岸应生成材质 ${id}`);
  }
  assert.ok((shoreTops.get(BLOCK.SAND) ?? 0) < totalShore * 0.45, '河岸不应全由沙子覆盖');
  for (const id of [BLOCK.SAND, BLOCK.DIRT, BLOCK.STONE, BLOCK.GRAVEL]) {
    assert.ok((bedTops.get(id) ?? 0) > 0, `河床应生成材质 ${id}`);
  }

  // 抽样最深处实际生成区块，核实水体方块连续填充且河床不漏空
  const sample = crossings[Math.floor(crossings.length / 2)];
  const cx = Math.floor(sample.x / CHUNK);
  const cz = Math.floor(sample.z / CHUNK);
  const data = generate(terrain, cx, cz);
  const lx = ((sample.x % CHUNK) + CHUNK) % CHUNK;
  const lz = ((sample.z % CHUNK) + CHUNK) % CHUNK;
  const col = lz * CHUNK + lx;
  let waterCount = 0;
  for (let y = 1; y <= seaLevel; y++) {
    if (data[y * columnsPerChunk + col] === BLOCK.WATER) waterCount++;
  }
  assert.equal(waterCount, sample.depth, '河道区块中的实际水体厚度应与河床深度一致');
  assert.notEqual(data[(seaLevel - sample.depth) * columnsPerChunk + col], BLOCK.AIR, '河床底部应为密实沙土/岩石');
});

test('生命星球生成 3~4 处山间瀑布，其他星球没有瀑布', () => {
  for (const s of [12345, 7919, 277165]) {
    const terrain = new PlanetTerrain(s, createPlanet('life'), 3072);
    const sites = terrain.waterfalls;
    assert.ok(sites.length >= 3 && sites.length <= 4, `生命星球应有 3~4 处瀑布 (count=${sites.length}, seed=${s})`);
    const nearest = Math.min(...sites.map(site => Math.hypot(site.x - 8, site.z - 8)));
    assert.ok(nearest <= 360, `出生地附近应能找到瀑布 (最近=${nearest.toFixed(0)}, seed=${s})`);
    for (const site of sites) {
      assert.ok(site.top - site.bottom >= 8, '瀑布落差应不少于 8 格');
      assert.ok(site.bottom >= terrain.planet.seaLevel + 2, '瀑底应高于海平面，避免倒灌进海');
      assert.ok(site.top <= 122 + DEPTH, '瀑布源头不应超出山顶高度上限');
      for (const other of sites) {
        if (other === site) continue;
        assert.ok(Math.hypot(other.x - site.x, other.z - site.z) >= 150, '两处瀑布应保持足够间距');
      }
    }
    const again = new PlanetTerrain(s, createPlanet('life'), 3072);
    assert.deepEqual(terrain.waterfalls, again.waterfalls, '同一种子应生成相同的瀑布');

    const large = new PlanetTerrain(s, createPlanet('life'), 153600);
    assert.ok(large.waterfalls.length > sites.length && large.waterfalls.length <= 48,
      `放大 50 倍的生命星球应按尺度生成更多瀑布 (count=${large.waterfalls.length}, seed=${s})`);
  }

  for (const type of ['mineral', 'ocean', 'desert', 'ice', 'scorched']) {
    const terrain = new PlanetTerrain(seed, createPlanet(type), 3072);
    assert.equal(terrain.waterfalls.length, 0, `${type} 星球不应生成瀑布`);
    assert.equal(terrain.waterfallColumns.size, 0);
    assert.equal(terrain.waterSurfaceAt(0, 0), null);
  }
});

test('瀑布从山涧、落崖到深潭水体连续，水柱底部有支撑且被河道环抱', () => {
  const labels = new Set();
  for (const s of [12345, 7919, 277165]) {
    const terrain = new PlanetTerrain(s, createPlanet('life'), 3072);
    const cache = new Map();
    for (const site of terrain.waterfalls) {
      let cliffColumns = 0;
      let lipColumns = 0;
      let poolColumns = 0;
      for (const [key, column] of terrain.waterfallColumns) {
        const [wx, wz] = key.split(',').map(Number);
        if (Math.hypot(wx - site.x, wz - site.z) > 30) continue;
        labels.add(column.surface.label);
        const cx = Math.floor(wx / CHUNK);
        const cz = Math.floor(wz / CHUNK);
        const ck = cx + '|' + cz;
        if (!cache.has(ck)) cache.set(ck, generate(terrain, cx, cz));
        const data = cache.get(ck);
        const lx = ((wx % CHUNK) + CHUNK) % CHUNK;
        const lz = ((wz % CHUNK) + CHUNK) % CHUNK;
        const offset = lz * CHUNK + lx;
        const at = (y) => data[offset + y * columnsPerChunk];
        for (let y = column.bottom; y <= column.top; y++) {
          assert.equal(at(y), BLOCK.WATER, `瀑布水柱应连续填充 (seed=${s}, x=${wx}, z=${wz}, y=${y})`);
        }
        assert.notEqual(at(column.bottom - 1), BLOCK.AIR,
          `水柱底部必须有实体或水体支撑，不能悬空 (seed=${s}, x=${wx}, z=${wz})`);
        const above = at(column.top + 1);
        assert.ok(above === BLOCK.AIR || isLeavesBlock(above),
          `瀑布顶面不应被其他方块掩埋 (seed=${s}, x=${wx}, z=${wz}, above=${above})`);
        if (column.surface.label === '瀑布崖') {
          cliffColumns++;
          assert.equal(column.top, site.top, '落水帘顶端应与唇口齐平');
          assert.ok(column.bottom <= site.bottom - 1, '落水帘底部应接到深潭水面');
        } else if (column.surface.label === '瀑布深潭') {
          if (column.top === site.bottom) poolColumns++;
          assert.ok(column.top <= site.top, '深潭水面不应高于上游河面');
          assert.equal(column.bed, BLOCK.GRAVEL, '深潭底部应铺砾石');
        } else if (column.surface.label === '山涧') {
          lipColumns++;
          assert.equal(column.top, site.top, '山涧与唇口水面应与源头齐平');
        }
      }
      assert.ok(cliffColumns > 0, '每处瀑布都应有垂直落水帘');
      assert.ok(lipColumns > 0, '每处瀑布都应有山涧或唇口');
      assert.ok(poolColumns > 0, '每处瀑布都应有瀑底深潭');
      assert.equal(terrain.waterSurfaceAt(site.x, site.z), site.top);
      // 落崖处的地形已被削低成槽，避免水柱埋在岩体里
      const cliffSample = [...terrain.waterfallColumns.entries()]
        .find(([key, column]) => column.surface.label === '瀑布崖'
          && Math.hypot(Number(key.split(',')[0]) - site.x, Number(key.split(',')[1]) - site.z) < 30);
      assert.ok(cliffSample);
      const [cliffX, cliffZ] = cliffSample[0].split(',').map(Number);
      assert.ok(terrain.heightAt(cliffX, cliffZ) <= site.bottom - 2);
    }
  }
  assert.ok(labels.has('山涧') && labels.has('瀑布崖') && labels.has('瀑布深潭'));
});

test('轨道贴图与近地预览把瀑布采样为水面高度', () => {
  const terrain = new PlanetTerrain(seed, createPlanet('life'), 3072);
  const site = terrain.waterfalls[0];
  const sample = sampleVisibleTerrain(terrain, site.x, site.z);
  assert.equal(sample.top, BLOCK.WATER);
  assert.equal(sample.y, terrain.waterSurfaceAt(site.x, site.z) + 0.88);
  assert.ok(sample.g > sample.r && sample.b > sample.r && sample.g > sample.b, '瀑布与山涧像素应呈清绿色水面');
  const pool = [...terrain.waterfallColumns.entries()]
    .find(([key, column]) => column.surface.label === '瀑布深潭' && column.top === site.bottom
      && Math.hypot(Number(key.split(',')[0]) - site.x, Number(key.split(',')[1]) - site.z) < 30);
  assert.ok(pool);
  const [px, pz] = pool[0].split(',').map(Number);
  const poolSample = sampleVisibleTerrain(terrain, px, pz);
  assert.equal(poolSample.top, BLOCK.WATER);
  assert.equal(poolSample.y, site.bottom + 0.88);
});

test('生命星球两极为平缓的极地雪原与冰封海洋，不再形成环比全球的裸岩长堤', () => {
  const size = 3072, half = size / 2;
  const planet = createPlanet('life', 'lush');
  const terrain = new PlanetTerrain(seed, planet, size);
  const { seaLevel } = planet;

  for (const pole of [-1, 1]) {
    const poleZ = pole > 0 ? half - 1 : -half;
    const poleHeight = terrain.heightAt(0, poleZ);
    assert.ok(poleHeight >= seaLevel + 3 && poleHeight <= seaLevel + 10,
      `极点高度应贴近海平面之上的平缓雪原 (poleHeight=${poleHeight})`);
    assert.equal(terrain.regionAt(0, poleZ), '雪原');

    let snowFields = 0;
    let frozenSeas = 0;
    let ridges = 0;
    let maxSlope = 0;
    let variedNearPole = 0;
    let seaIceSample = null;
    let snowFieldSample = null;
    let subPolarSnowGrass = 0;

    for (let dz = -140; dz <= 140; dz += 4) {
      const z = (pole > 0 ? half : -half) + dz;
      for (let x = -half; x < half; x += 24) {
        const h = terrain.heightAt(x, z);
        const region = terrain.regionAt(x, z);
        if (region === '雪原') {
          snowFields++;
          if (!snowFieldSample && Math.abs(dz) <= 24) snowFieldSample = { x, z };
        } else if (region === '冰封海洋') {
          frozenSeas++;
          if (!seaIceSample && terrain.lifePolarUnfrozenHeightAt(x, z) <= seaLevel - 5) {
            seaIceSample = { x, z };
          }
        }
        if (Math.abs(dz) <= 72) {
          if (region === '岩岭') ridges++;
          const stepX = Math.abs(terrain.heightAt(x + 1, z) - h);
          const stepZ = Math.abs(terrain.heightAt(x, z + 1) - h);
          if (stepX > maxSlope) maxSlope = stepX;
          if (stepZ > maxSlope) maxSlope = stepZ;
        }
        if (Math.abs(dz) === 8 && h !== poleHeight) variedNearPole++;
      }
    }

    assert.equal(ridges, 0, '极核区域不应再生成裸露的岩岭长堤');
    assert.ok(maxSlope <= 2, `极核地势应保持平缓自然过渡 (maxSlope=${maxSlope})`);
    assert.ok(snowFields > 200, `两极应形成广阔的极地雪原 (snowFields=${snowFields})`);
    assert.ok(frozenSeas > 20, `极地海域应冻结为冰封海洋 (frozenSeas=${frozenSeas})`);
    assert.ok(variedNearPole > 20, '极线两侧应有二维柔和起伏而非宽阔笔直平顶台面');
    assert.ok(snowFieldSample && seaIceSample, '应能采样到极地雪原与深水冰封海洋');

    // 校验极地雪原区块：表层积雪 + 下覆冻土冰层，无树木
    {
      const cx = Math.floor(snowFieldSample.x / CHUNK);
      const cz = Math.floor(snowFieldSample.z / CHUNK);
      const data = generate(terrain, cx, cz);
      const lx = ((snowFieldSample.x % CHUNK) + CHUNK) % CHUNK;
      const lz = ((snowFieldSample.z % CHUNK) + CHUNK) % CHUNK;
      const col = lz * CHUNK + lx;
      const h = terrain.heightAt(snowFieldSample.x, snowFieldSample.z);
      assert.equal(data[h * columnsPerChunk + col], BLOCK.SNOW);
      let hasIceBelow = false;
      for (let y = Math.max(1, h - 5); y < h; y++) {
        if (data[y * columnsPerChunk + col] === BLOCK.ICE) hasIceBelow = true;
      }
      assert.ok(hasIceBelow, '极地雪原积雪下方应有冻土冰层');
      assert.equal(terrain.treeAt(snowFieldSample.x, snowFieldSample.z), null, '极地雪原不应长树');
    }

    // 校验极地冰封海洋区块：冰盖与海平面齐平，冰层下方保留液态海水
    {
      const cx = Math.floor(seaIceSample.x / CHUNK);
      const cz = Math.floor(seaIceSample.z / CHUNK);
      const data = generate(terrain, cx, cz);
      const lx = ((seaIceSample.x % CHUNK) + CHUNK) % CHUNK;
      const lz = ((seaIceSample.z % CHUNK) + CHUNK) % CHUNK;
      const col = lz * CHUNK + lx;
      const h = terrain.heightAt(seaIceSample.x, seaIceSample.z);
      assert.equal(h, seaLevel, '极地海冰顶面应与海平面齐平');
      assert.equal(data[h * columnsPerChunk + col], BLOCK.ICE);
      let waterBelow = 0;
      for (let y = 1; y < h; y++) {
        if (data[y * columnsPerChunk + col] === BLOCK.WATER) waterBelow++;
      }
      assert.ok(waterBelow >= 3, `极地海冰下方应保留液态海水 (waterBelow=${waterBelow})`);
    }

    // 校验亚极地过渡带：草地/林地与雪原交界处出现斑驳顶层雪
    const edgeZ = pole > 0 ? half - 150 : -half + 150;
    const edgeCz = Math.floor(edgeZ / CHUNK);
    for (let cx = -12; cx < 12; cx++) {
      const data = generate(terrain, cx, edgeCz);
      for (let lz = 0; lz < CHUNK; lz++) {
        for (let lx = 0; lx < CHUNK; lx++) {
          const wx = cx * CHUNK + lx;
          const wz = edgeCz * CHUNK + lz;
          const h = terrain.heightAt(wx, wz);
          const col = lz * CHUNK + lx;
          const topId = data[h * columnsPerChunk + col];
          if ((isGrassLikeBlock(topId) || topId === BLOCK.PERMAFROST)
            && data[(h + 1) * columnsPerChunk + col] === BLOCK.SNOW_LAYER) {
            subPolarSnowGrass++;
          }
        }
      }
    }
    assert.ok(subPolarSnowGrass > 0, '亚极地草地过渡带应生成斑驳顶层雪');
  }
});

test('全部星球类型的两极均平滑贴合当地基准地貌，无人工高墙、跨海大坝或劈岛海峡', () => {
  const size = 2560, half = size / 2;
  let sawScorchedLavaPole = false;
  let sawScorchedBasaltPole = false;

  for (const type of ['ice', 'mineral', 'desert', 'ocean', 'scorched']) {
    for (const s of [12345, 7919, 277165]) {
      const config = createPlanet(type);
      const terrain = new PlanetTerrain(s, config, size);
      const { seaLevel } = config;

      for (const [idx, pole] of [-1, 1].entries()) {
        const poleZ = pole > 0 ? half - 1 : -half;
        const baseZ = pole > 0 ? half : -half;
        const poleHeight = terrain.heightAt(0, poleZ);
        assert.equal(poleHeight, terrain.polarHeight[idx]);

        if (type === 'scorched') {
          if (poleHeight < seaLevel) sawScorchedLavaPole = true;
          else sawScorchedBasaltPole = true;
        }
        if (type === 'ice') {
          assert.ok(poleHeight >= 46 + DEPTH && poleHeight <= 58 + DEPTH,
            `冰封星球极点不应再拔起高雪墙 (poleHeight=${poleHeight})`);
        }
        if (type === 'ocean') {
          assert.ok(poleHeight < seaLevel - 12, '海洋星球极点应保持深海海盆');
        }

        let maxSlope = 0;
        let variedNearPole = 0;
        for (let dz = -64; dz <= 64; dz += 4) {
          const z = baseZ + dz;
          for (let x = -half; x < half; x += 32) {
            const h = terrain.heightAt(x, z);
            const sx = Math.abs(terrain.heightAt(x + 1, z) - h);
            const sz = Math.abs(terrain.heightAt(x, z + 1) - h);
            if (sx > maxSlope) maxSlope = sx;
            if (sz > maxSlope) maxSlope = sz;
            if (Math.abs(dz) === 12 && h !== poleHeight) variedNearPole++;

            if (type === 'ocean' && Math.abs(dz) <= 36) {
              assert.ok(h < seaLevel, '海洋星球极核不应出现被直线劈开的海岛残片');
            }
            if (type === 'scorched' && poleHeight < seaLevel && Math.abs(dz) <= 32) {
              assert.ok(h < seaLevel, '炙热星球熔岩海极冠内不应筑起跨海玄武岩大坝');
            }
          }
        }

        assert.ok(maxSlope <= 3, `${type} 星球 (seed=${s}) 极区坡度应平缓自然 (maxSlope=${maxSlope})`);
        if (poleHeight > 46 + DEPTH || type !== 'ice') {
          assert.ok(variedNearPole > 8, `${type} 星球 (seed=${s}) 极线外围应呈二维自然起伏而非宽平顶直堤`);
        }
      }
    }
  }

  assert.ok(sawScorchedLavaPole && sawScorchedBasaltPole,
    '炙热星球应能根据极圈当地海拔动态形成熔岩海极冠或平缓玄武岩极盖');
});

test('生命星球按纬度分布热带、温带、寒带，各气候带生成对应地貌与树木', () => {
  const size = 3072, half = size / 2;
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), size);

  // 1) 校验南北半球均按 赤道(热带) -> 中纬(温带) -> 高纬(寒带) 分布
  assert.equal(terrain.climateZoneAt(0, 0), 'tropical');
  assert.equal(terrain.climateZoneAt(0, Math.round(half * 0.48)), 'temperate');
  assert.equal(terrain.climateZoneAt(0, -Math.round(half * 0.48)), 'temperate');
  assert.equal(terrain.climateZoneAt(0, Math.round(half * 0.78)), 'frigid');
  assert.equal(terrain.climateZoneAt(0, -Math.round(half * 0.78)), 'frigid');

  // 2) 按三个气候带采样地貌名称与树种
  const regionsByZone = { tropical: new Set(), temperate: new Set(), frigid: new Set() };
  const speciesByZone = { tropical: new Set(), temperate: new Set(), frigid: new Set() };
  const treeSamples = new Map();

  for (let z = -half + 24; z < half - 24; z += 12) {
    for (let x = -half; x < half; x += 12) {
      const zone = terrain.climateZoneAt(x, z);
      const region = terrain.regionAt(x, z);
      regionsByZone[zone].add(region);
      const tree = terrain.treeAt(x, z);
      if (tree) {
        speciesByZone[zone].add(tree.species);
        if (!treeSamples.has(tree.species)) treeSamples.set(tree.species, { ...tree });
      }
    }
  }

  for (const label of ['热带沙漠', '热带红漠', '热带草原', '热带雨林', '热带季雨林', '热带沼泽', '热带海洋']) {
    assert.ok(regionsByZone.tropical.has(label), `热带应生成地貌：${label}`);
  }
  for (const label of ['温带沼泽', '温带阔叶林', '黑森林', '白桦林', '杨树林', '温带草原', '温带荒原', '温带海洋']) {
    assert.ok(regionsByZone.temperate.has(label), `温带应生成地貌：${label}`);
  }
  for (const label of ['冻土层', '寒带草原', '寒带苔原', '针叶林', '雪原', '冰封海洋']) {
    assert.ok(regionsByZone.frigid.has(label), `寒带应生成地貌：${label}`);
  }

  for (const sp of ['jungle', 'acacia', 'mangrove']) {
    assert.ok(speciesByZone.tropical.has(sp), `热带应生成树种：${sp}`);
  }
  for (const sp of ['oak', 'dark_oak', 'poplar', 'birch']) {
    assert.ok(speciesByZone.temperate.has(sp), `温带应生成树种：${sp}`);
  }
  for (const sp of ['spruce', 'pine']) {
    assert.ok(speciesByZone.frigid.has(sp), `寒带应生成树种：${sp}`);
  }

  // 3) 对全部 9 种树种的真实区块进行生成核验，确认原木与树叶（及红树根）均实际写入
  const expectedBlocks = {
    jungle: [BLOCK.JUNGLE_LOG, BLOCK.JUNGLE_LEAVES],
    acacia: [BLOCK.ACACIA_LOG, BLOCK.ACACIA_LEAVES],
    mangrove: [BLOCK.MANGROVE_LOG, BLOCK.MANGROVE_LEAVES, BLOCK.MANGROVE_ROOTS],
    oak: [BLOCK.LOG, BLOCK.LEAVES],
    dark_oak: [BLOCK.DARK_OAK_LOG, BLOCK.DARK_OAK_LEAVES],
    poplar: [BLOCK.POPLAR_LOG, [BLOCK.POPLAR_LEAVES, BLOCK.POPLAR_LEAVES_GOLD, BLOCK.POPLAR_LEAVES_AMBER]],
    birch: [BLOCK.BIRCH_LOG, BLOCK.BIRCH_LEAVES],
    spruce: [BLOCK.SPRUCE_LOG, BLOCK.SPRUCE_LEAVES],
    pine: [BLOCK.PINE_LOG, BLOCK.PINE_LEAVES],
  };
  for (const [sp, ids] of Object.entries(expectedBlocks)) {
    const sample = treeSamples.get(sp);
    assert.ok(sample, `应采样到树种 ${sp}`);
    const cx = Math.floor(sample.x / CHUNK);
    const cz = Math.floor(sample.z / CHUNK);
    const blocks = survey(terrain, cx, cz, 1).blocks;
    for (const id of ids) {
      if (Array.isArray(id)) {
        assert.ok(id.some(v => blocks[v] > 0), `树种 ${sp} 所在区块应实际生成方块 ${id.join('/')}`);
      } else {
        assert.ok(blocks[id] > 0, `树种 ${sp} 所在区块应实际生成方块 ${id}`);
      }
    }
  }
});

test('生命星球热带完全不生成雪顶高山与积雪，高山比例显著低于温带和寒带', () => {
  const size = 3072, half = size / 2;
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), size);
  let tropicalCount = 0;
  let tropicalHighPeak = 0;
  let temperateCount = 0;
  let temperateHighPeak = 0;
  let temperateSnow = 0;
  let highestTropical = { x: 0, z: 0, h: 0 };

  for (let z = -half + 24; z < half - 24; z += 8) {
    for (let x = -half; x < half; x += 8) {
      const zone = terrain.climateZoneAt(x, z);
      const h = terrain.heightAt(x, z);
      const region = terrain.regionAt(x, z);
      if (zone === 'tropical') {
        tropicalCount++;
        assert.notEqual(region, '雪岭', `热带不应生成雪岭 (${x},${z}, h=${h})`);
        assert.notEqual(region, '雪原', `热带不应生成雪原 (${x},${z}, h=${h})`);
        if (region === '岩岭' || region === '砾石山顶') tropicalHighPeak++;
        if (h > highestTropical.h) highestTropical = { x, z, h };
      } else if (zone === 'temperate') {
        temperateCount++;
        if (region === '雪岭') temperateSnow++;
        if (region === '岩岭' || region === '砾石山顶' || region === '雪岭') temperateHighPeak++;
      }
    }
  }

  assert.ok(tropicalCount > 0 && temperateCount > 0);
  assert.ok(temperateSnow > 100, `温带应继续正常生成雪顶高山 (temperateSnow=${temperateSnow})`);
  assert.ok(
    tropicalHighPeak / tropicalCount < (temperateHighPeak / temperateCount) * 0.4,
    `热带高山裸岩占比应显著低于温带 (${(tropicalHighPeak / tropicalCount * 100).toFixed(2)}% vs ${(temperateHighPeak / temperateCount * 100).toFixed(2)}%)`,
  );

  // 核实热带最高峰所在区块中完全不含雪块与顶层雪
  const pcx = Math.floor(highestTropical.x / CHUNK);
  const pcz = Math.floor(highestTropical.z / CHUNK);
  const peakBlocks = survey(terrain, pcx, pcz, 1).blocks;
  assert.equal(peakBlocks[BLOCK.SNOW], 0, '热带最高峰周边区块不应生成雪块');
  assert.equal(peakBlocks[BLOCK.SNOW_LAYER], 0, '热带最高峰周边区块不应生成顶层雪');

  // 从热带出生点传送至雪岭时应跨气候带定位到温带/寒带雪山
  const snowDest = terrain.findNearestRegion(8, 8, '雪岭');
  assert.ok(snowDest, '应能定位到温带或寒带的雪岭');
  assert.equal(terrain.regionAt(snowDest.x, snowDest.z), '雪岭');
  assert.notEqual(terrain.climateZoneAt(snowDest.x, snowDest.z), 'tropical');
});

test('生命星球各大陆生物群系成片生成，具备大尺度面积且不再被高频噪声切碎', () => {
  const size = 153600;
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), size);
  const measureWindow = (zCenter) => {
    const step = 16;
    const radius = 2560;
    const nx = (radius * 2) / step;
    const grid = new Array(nx * nx);
    for (let iz = 0; iz < nx; iz++) {
      const z = zCenter - radius + iz * step + step / 2;
      for (let ix = 0; ix < nx; ix++) {
        const x = -radius + ix * step + step / 2;
        grid[iz * nx + ix] = terrain.regionAt(x, z);
      }
    }
    const seen = new Uint8Array(nx * nx);
    const maxDiam = new Map();
    for (let i = 0; i < grid.length; i++) {
      if (seen[i]) continue;
      const label = grid[i];
      seen[i] = 1;
      const stack = [i];
      let cells = 0;
      while (stack.length) {
        const cur = stack.pop();
        cells++;
        const cx = cur % nx;
        const cz = (cur / nx) | 0;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x2 = cx + dx;
          const z2 = cz + dz;
          if (x2 < 0 || x2 >= nx || z2 < 0 || z2 >= nx) continue;
          const next = z2 * nx + x2;
          if (!seen[next] && grid[next] === label) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
      const diam = Math.round(Math.sqrt(cells * step * step * 4 / Math.PI));
      if (diam > (maxDiam.get(label) ?? 0)) maxDiam.set(label, diam);
    }
    return maxDiam;
  };

  const tropical = measureWindow(8000);
  for (const [label, minDiam] of [
    ['热带沙漠', 320], ['热带红漠', 260], ['热带草原', 280],
    ['热带雨林', 300], ['热带季雨林', 220], ['热带沼泽', 140],
  ]) {
    assert.ok((tropical.get(label) ?? 0) >= minDiam,
      `${label} 最大连片等效直径应不小于 ${minDiam} 格（当前 ${tropical.get(label) ?? 0}）`);
  }

  const temperate = measureWindow(38000);
  for (const [label, minDiam] of [
    ['温带阔叶林', 220], ['黑森林', 240], ['白桦林', 220],
    ['杨树林', 220], ['温带草原', 280], ['温带荒原', 300], ['温带沼泽', 160],
  ]) {
    assert.ok((temperate.get(label) ?? 0) >= minDiam,
      `${label} 最大连片等效直径应不小于 ${minDiam} 格（当前 ${temperate.get(label) ?? 0}）`);
  }

  const frigid = measureWindow(60000);
  for (const [label, minDiam] of [
    ['针叶林', 360], ['寒带草原', 240], ['寒带苔原', 280], ['冻土层', 280],
  ]) {
    assert.ok((frigid.get(label) ?? 0) >= minDiam,
      `${label} 最大连片等效直径应不小于 ${minDiam} 格（当前 ${frigid.get(label) ?? 0}）`);
  }
});

test('生命星球按气候带生成大面积海洋，冰封海洋为连续海冰并保留冰下深水', () => {
  const size = 3072, half = size / 2;
  const planet = createPlanet('life', 'lush');
  const terrain = new PlanetTerrain(seed, planet, size);
  const { seaLevel } = planet;
  const oceanLabels = ['热带海洋', '温带海洋', '冰封海洋'];
  const expectedClimate = ['tropical', 'temperate', 'frigid'];

  // 1) 地貌分组列表：海洋按所属气候带归档
  const groups = Object.fromEntries(terrain.availableRegions().map(({ group, labels }) => [group, labels]));
  assert.ok(groups['热带'].includes('热带海洋'));
  assert.ok(groups['温带'].includes('温带海洋'));
  assert.ok(groups['寒带'].includes('冰封海洋'));

  // 2) 全星球网格采样：海洋应占据足够大的面积，且三带海洋均有实际深度
  const step = 16;
  const nx = size / step;
  const cells = new Int8Array(nx * nx).fill(-1);
  const stats = oceanLabels.map(() => ({ count: 0, depthSum: 0, deep: 0, maxDepth: 0 }));
  let oceanTotal = 0;
  for (let iz = 0; iz < nx; iz++) {
    const z = -half + iz * step + step / 2;
    for (let ix = 0; ix < nx; ix++) {
      const x = -half + ix * step + step / 2;
      const label = terrain.regionAt(x, z);
      const index = oceanLabels.indexOf(label);
      if (index < 0) continue;
      cells[iz * nx + ix] = index;
      assert.equal(terrain.climateZoneAt(x, z), expectedClimate[index]);
      const bed = label === '冰封海洋'
        ? terrain.lifePolarUnfrozenHeightAt(x, z)
        : terrain.heightAt(x, z);
      const depth = seaLevel - bed;
      stats[index].count++;
      stats[index].depthSum += depth;
      if (depth >= 6) stats[index].deep++;
      if (depth > stats[index].maxDepth) stats[index].maxDepth = depth;
      oceanTotal++;
    }
  }
  const total = nx * nx;
  assert.ok(oceanTotal >= total * 0.14, `生命星球应拥有大面积海洋 (${(oceanTotal / total * 100).toFixed(1)}%)`);
  for (const [index, label] of oceanLabels.entries()) {
    const s = stats[index];
    assert.ok(s.count >= total * 0.02, `${label}应形成稳定的大片海域 (samples=${s.count})`);
    const avgDepth = s.depthSum / s.count;
    assert.ok(avgDepth >= 5, `${label}应具备实际深度 (avgDepth=${avgDepth.toFixed(1)})`);
    assert.ok(s.deep / s.count >= 0.4, `${label}应保留大片深水区 (deep=${s.deep}/${s.count})`);
    assert.ok(s.maxDepth >= 12, `${label}应存在深海区域 (maxDepth=${s.maxDepth})`);
  }

  // 3) 冰封海洋最大连通片区应远超河道尺度，体现为真正的大片冰封海域
  const frozenIndex = oceanLabels.indexOf('冰封海洋');
  const seen = new Uint8Array(nx * nx);
  const stack = [];
  let largestFrozen = 0;
  for (let start = 0; start < cells.length; start++) {
    if (cells[start] !== frozenIndex || seen[start]) continue;
    seen[start] = 1;
    stack.push(start);
    let count = 0;
    while (stack.length) {
      const cell = stack.pop();
      count++;
      const cx = cell % nx, cz = Math.floor(cell / nx);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx2 = cx + dx, nz2 = cz + dz;
        if (nx2 < 0 || nx2 >= nx || nz2 < 0 || nz2 >= nx) continue;
        const next = nz2 * nx + nx2;
        if (cells[next] !== frozenIndex || seen[next]) continue;
        seen[next] = 1;
        stack.push(next);
      }
    }
    if (count > largestFrozen) largestFrozen = count;
  }
  assert.ok(largestFrozen >= 400, `冰封海洋应连成大片海域 (largestCells=${largestFrozen})`);

  // 4) 出生点保持陆地，冰封海洋传送落点位于开阔深水区，实际区块冰盖下充满液态海水
  assert.ok(terrain.heightAt(8, 8) >= seaLevel, '出生点应保持陆地');
  const seaDest = terrain.findNearestRegion(8, 8, '冰封海洋');
  assert.ok(seaDest, '应能定位冰封海洋');
  assert.equal(terrain.regionAt(seaDest.x, seaDest.z), '冰封海洋');
  const seaBed = terrain.lifePolarUnfrozenHeightAt(seaDest.x, seaDest.z);
  assert.ok(seaLevel - seaBed >= 6, `冰封海洋传送点应位于深水区 (depth=${seaLevel - seaBed})`);
  for (const [dx, dz] of [[40, 0], [-40, 0], [0, 40], [0, -40]]) {
    assert.equal(terrain.regionAt(seaDest.x + dx, seaDest.z + dz), '冰封海洋');
  }
  const seaCx = Math.floor(seaDest.x / CHUNK), seaCz = Math.floor(seaDest.z / CHUNK);
  const seaData = generate(terrain, seaCx, seaCz);
  const seaCol = ((seaDest.z & (CHUNK - 1)) * CHUNK) + (seaDest.x & (CHUNK - 1));
  const seaTop = terrain.heightAt(seaDest.x, seaDest.z);
  assert.equal(seaTop, seaLevel);
  assert.equal(seaData[seaTop * columnsPerChunk + seaCol], BLOCK.ICE);
  let waterBelow = 0;
  for (let y = 1; y < seaTop; y++) {
    if (seaData[y * columnsPerChunk + seaCol] === BLOCK.WATER) waterBelow++;
  }
  assert.ok(waterBelow >= 5, `冰下应保留充足液态海水 (waterBelow=${waterBelow})`);
});

test('地貌传送可列出星球全部地貌、定位最近目标，且已在目标地貌内时跳至下一个独立区域', () => {
  const size = 3072;
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), size);

  // 1) 校验可用地貌清单覆盖三大气候带核心地貌与海洋地貌
  const allLabels = terrain.availableRegions().flatMap(g => g.labels);
  for (const label of [
    '热带雨林', '热带草原', '热带沙漠', '热带沼泽', '热带海洋',
    '温带阔叶林', '黑森林', '白桦林', '杨树林', '温带沼泽', '温带海洋',
    '针叶林', '寒带草原', '寒带苔原', '冻土层', '雪原', '冰封海洋',
  ]) {
    assert.ok(allLabels.includes(label), `生命星球地貌传送列表应包含：${label}`);
  }

  // 2) 从出生点传送到不同气候带目标地貌（含三大气候带海洋）
  const oceanLabels = new Set(['热带海洋', '温带海洋', '冰封海洋']);
  for (const target of [
    '热带沙漠', '热带草原', '白桦林', '黑森林', '寒带苔原', '冻土层', '瀑布深潭',
    '热带海洋', '温带海洋', '冰封海洋',
  ]) {
    const dest = terrain.findNearestRegion(8, 8, target);
    assert.ok(dest, `应能从出生点定位到最近「${target}」`);
    assert.equal(terrain.regionAt(dest.x, dest.z), target);
    assert.ok(dest.distance > 0);
    if (oceanLabels.has(target)) {
      const bed = target === '冰封海洋'
        ? terrain.lifePolarUnfrozenHeightAt(dest.x, dest.z)
        : terrain.heightAt(dest.x, dest.z);
      assert.ok(terrain.planet.seaLevel - bed >= 6, `「${target}」传送点应位于深水区`);
      for (const [dx, dz] of [[40, 0], [-40, 0], [0, 40], [0, -40]]) {
        assert.equal(terrain.regionAt(dest.x + dx, dest.z + dz), target, `「${target}」传送点应位于开阔海域`);
      }
    }
  }

  // 3) 当前已站在目标地貌内时，应跳过当前连通区域，传送到被其他地貌隔开的下一个独立区域
  const firstDesert = terrain.findNearestRegion(8, 8, '热带沙漠');
  assert.ok(firstDesert);
  const nextDesert = terrain.findNearestRegion(firstDesert.x, firstDesert.z, '热带沙漠');
  assert.ok(nextDesert, '位于热带沙漠内时应能找到下一个独立热带沙漠区域');
  assert.equal(terrain.regionAt(nextDesert.x, nextDesert.z), '热带沙漠');
  assert.ok(Math.hypot(nextDesert.x - firstDesert.x, nextDesert.z - firstDesert.z) >= 16);
  // 校验两者连线上存在非目标地貌间隔（确认不是同一片连续区域）
  let sawGap = false;
  for (let i = 1; i < 40; i++) {
    const t = i / 40;
    const mx = Math.round(firstDesert.x + (nextDesert.x - firstDesert.x) * t);
    const mz = Math.round(firstDesert.z + (nextDesert.z - firstDesert.z) * t);
    if (terrain.regionAt(mx, mz) !== '热带沙漠') { sawGap = true; break; }
  }
  assert.ok(sawGap, '二次传送应跨越其他地貌落到新的独立区域，而非停留在同一片区');

  // 4) 超大 50x 尺度星球（153600 格）也能快速跨气候带找到寒带地貌与冰封海洋
  const huge = new PlanetTerrain(seed, createPlanet('life', 'normal'), 153600);
  const t0 = performance.now();
  const tundra = huge.findNearestRegion(8, 8, '寒带苔原');
  const elapsed = performance.now() - t0;
  assert.ok(tundra, '153600 格大星球应能跨气候带定位寒带苔原');
  assert.equal(huge.regionAt(tundra.x, tundra.z), '寒带苔原');
  assert.ok(elapsed < 250, `跨气候带查找应保持高性能 (elapsed=${elapsed.toFixed(1)}ms)`);

  const t1 = performance.now();
  const frozenSea = huge.findNearestRegion(8, 8, '冰封海洋');
  const seaElapsed = performance.now() - t1;
  assert.ok(frozenSea, '153600 格大星球应能定位冰封海洋');
  assert.equal(huge.regionAt(frozenSea.x, frozenSea.z), '冰封海洋');
  assert.ok(huge.planet.seaLevel - huge.lifePolarUnfrozenHeightAt(frozenSea.x, frozenSea.z) >= 6,
    '大星球冰封海洋传送点应具有足够水深');
  assert.ok(seaElapsed < 500, `大星球冰封海洋查找应保持高性能 (elapsed=${seaElapsed.toFixed(1)}ms)`);
});

test('杨树具备绿/金黄/橙红三种叶色，沼泽与河流呈现各自独特的水体颜色', () => {
  const size = 3072, half = size / 2;
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), size);

  // 1) 在温带采样杨树，验证三种叶色均能生成并写入真实区块
  const poplarLeafSamples = new Map();
  for (let z = Math.round(half * 0.34); z < Math.round(half * 0.65); z += 6) {
    for (let x = -half; x < half; x += 6) {
      const tree = terrain.treeAt(x, z);
      if (tree && tree.species === 'poplar' && !poplarLeafSamples.has(tree.leaves)) {
        poplarLeafSamples.set(tree.leaves, { ...tree });
      }
    }
    if (poplarLeafSamples.size === 3) break;
  }
  for (const leafId of [BLOCK.POPLAR_LEAVES, BLOCK.POPLAR_LEAVES_GOLD, BLOCK.POPLAR_LEAVES_AMBER]) {
    const sample = poplarLeafSamples.get(leafId);
    assert.ok(sample, `杨树应生成叶色方块 ${leafId}`);
    const blocks = survey(terrain, Math.floor(sample.x / CHUNK), Math.floor(sample.z / CHUNK), 1).blocks;
    assert.ok(blocks[leafId] > 0, `杨树所在区块应实际写入叶色方块 ${leafId}`);
  }

  // 2) 校验海洋（蓝）、内陆河流（清绿）、温带沼泽（原版浑浊绿褐）、热带沼泽（原版红树林浑浊青绿）水色
  const { seaLevel } = terrain.planet;
  let oceanColor = null, riverColor = null, tempSwampColor = null, tropSwampColor = null;
  for (let z = -half + 64; z < half - 64; z += 16) {
    for (let x = -half; x < half; x += 16) {
      const h = terrain.heightAt(x, z);
      const region = terrain.regionAt(x, z);
      const openOcean = region === '热带海洋' || region === '温带海洋';
      if (!oceanColor && openOcean && h < seaLevel - 8) {
        const c = terrain.waterColorAt(x, z, h);
        if (c[2] > 0.75) oceanColor = c;
      } else if (!riverColor && h < seaLevel && (region === '泥质河床' || region === '岩石河床' || region === '砾石河床')) {
        const c = terrain.waterColorAt(x, z, h);
        if (c[1] > c[2] && c[1] > 0.65) riverColor = c;
      } else if (!tempSwampColor && region === '温带沼泽') {
        tempSwampColor = terrain.waterColorAt(x, z, seaLevel - 1);
      } else if (!tropSwampColor && region === '热带沼泽') {
        tropSwampColor = terrain.waterColorAt(x, z, seaLevel - 1);
      }
    }
  }
  assert.ok(oceanColor, '应采样到海洋水色');
  assert.ok(riverColor, '应采样到内陆河流清绿水色');
  assert.ok(tempSwampColor, '应采样到温带沼泽水色');
  assert.ok(tropSwampColor, '应采样到热带沼泽水色');

  assert.ok(oceanColor[2] > oceanColor[1] && oceanColor[1] > oceanColor[0], '海洋水体应呈蓝色');
  assert.ok(riverColor[1] > riverColor[2] && riverColor[1] > oceanColor[1] + 0.15, '河流水体应呈明亮清绿色');
  assert.ok(tempSwampColor[1] > tempSwampColor[2] && tempSwampColor[0] > oceanColor[0] + 0.10, '温带沼泽水体应呈原版浑浊绿褐色');
  assert.ok(tropSwampColor[1] > tropSwampColor[0] && tropSwampColor[2] < oceanColor[2] - 0.30, '热带沼泽水体应呈原版红树林浑浊青绿色');
});

test('除红树外，其余树种小概率自然生成 2×2 高大巨树并写入完整四格树干', () => {
  const size = 3072, half = size / 2;
  const terrain = new PlanetTerrain(seed, createPlanet('life', 'lush'), size);
  let totalEligible = 0, giantEligible = 0;
  let mangroveTotal = 0, mangroveGiant = 0;
  const giantSamples = new Map();

  for (let z = -half + 64; z < half - 64; z += 4) {
    for (let x = -half; x < half; x += 4) {
      const tree = terrain.treeAt(x, z);
      if (!tree) continue;
      if (tree.species === 'mangrove') {
        mangroveTotal++;
        if (tree.giant) mangroveGiant++;
      } else {
        totalEligible++;
        if (tree.giant) {
          giantEligible++;
          if (!giantSamples.has(tree.species)) giantSamples.set(tree.species, { ...tree });
        }
      }
    }
  }

  assert.ok(totalEligible > 200, '应采样到充足的非红树树木');
  assert.ok(giantEligible > 0, '应小概率自然生成 2×2 高大巨树');
  const ratio = giantEligible / totalEligible;
  assert.ok(ratio > 0.01 && ratio < 0.20, `巨树生成比例应为小概率，当前为 ${(ratio * 100).toFixed(2)}%`);
  assert.ok(mangroveTotal > 0, '应采样到红树林');
  assert.equal(mangroveGiant, 0, '红树林不应生成 2×2 高大巨树');

  // 对多种自然生成的 2×2 巨树逐一校验真实区块中的 2×2 原木柱与树干高度
  assert.ok(giantSamples.size >= 6, `应覆盖多数可巨型化树种（当前 ${giantSamples.size} 种）`);
  for (const [species, sample] of giantSamples.entries()) {
    const def = TREE_SPECIES[species];
    assert.ok(sample.trunk >= def.giantMinTrunk && sample.trunk <= def.giantMaxTrunk,
      `巨型 ${species} 树干高度 ${sample.trunk} 应在 [${def.giantMinTrunk}, ${def.giantMaxTrunk}] 内`);
    const baseY = sample.height + 1;
    const chunkCache = new Map();
    const blockAt = (wx, wy, wz) => {
      const cx = Math.floor(wx / CHUNK), cz = Math.floor(wz / CHUNK);
      const key = `${cx},${cz}`;
      let data = chunkCache.get(key);
      if (!data) {
        data = generate(terrain, cx, cz);
        chunkCache.set(key, data);
      }
      const lx = ((wx % CHUNK) + CHUNK) % CHUNK;
      const lz = ((wz % CHUNK) + CHUNK) % CHUNK;
      return data[(wy * CHUNK + lz) * CHUNK + lx];
    };
    for (let dx = 0; dx <= 1; dx++) {
      for (let dz = 0; dz <= 1; dz++) {
        assert.equal(blockAt(sample.x + dx, baseY + 1, sample.z + dz), def.log,
          `巨型 ${species} 在 (${sample.x + dx}, ${baseY + 1}, ${sample.z + dz}) 应为 2×2 原木树干`);
      }
    }
  }
});

test('种植 2×2 四株同种树苗长成高大巨树，单株长普通树，红树不触发 2×2 巨树规则', () => {
  // 校验全部 11 种树叶均映射到对应树苗，全部 9 种树苗均映射到树种
  for (const leafId of LEAVES_BLOCKS) {
    assert.ok(SAPLING_BLOCKS.includes(LEAVES_TO_SAPLING[leafId]), `树叶 ${leafId} 应映射有效树苗`);
  }
  assert.equal(SAPLING_BLOCKS.length, 9);

  const makeMockWorld = () => {
    const map = new Map();
    return {
      contains: () => true,
      getBlock: (x, y, z) => {
        if (y === 40) return BLOCK.GRASS;
        return map.get(`${x},${y},${z}`) ?? BLOCK.AIR;
      },
      setBlock: (x, y, z, id) => {
        if (id === BLOCK.AIR) map.delete(`${x},${y},${z}`);
        else map.set(`${x},${y},${z}`, id);
      },
      countBlock: (id) => {
        let n = 0;
        for (const v of map.values()) if (v === id) n++;
        return n;
      },
    };
  };

  for (const saplingId of SAPLING_BLOCKS) {
    const species = SAPLING_TO_SPECIES[saplingId];
    const def = TREE_SPECIES[species];

    // 1) 单株种植 -> 普通树
    const wSingle = makeMockWorld();
    wSingle.setBlock(0, 41, 0, saplingId);
    const single = growSaplingAt(wSingle, 0, 41, 0, () => 0.5);
    assert.ok(single && single.grown, `单株 ${species} 树苗应成功生长`);
    assert.equal(single.giant, false, `单株 ${species} 不应长成巨树`);
    assert.ok(wSingle.countBlock(def.log) > 0, `单株 ${species} 应生成对应原木`);
    assert.ok(wSingle.countBlock(single.leaves) > 0, `单株 ${species} 应生成对应树叶`);

    // 2) 2×2 四株同种种植（从东南角 (1, 41, 1) 触发）
    const wQuad = makeMockWorld();
    for (let dx = 0; dx <= 1; dx++) {
      for (let dz = 0; dz <= 1; dz++) {
        wQuad.setBlock(dx, 41, dz, saplingId);
      }
    }
    if (species === 'mangrove') {
      assert.equal(findGiantSaplingOrigin(wQuad, 1, 41, 1, saplingId), null, '红树不应识别为 2×2 巨树方阵');
      const res = growSaplingAt(wQuad, 1, 41, 1, () => 0.5);
      assert.ok(res && res.grown && !res.giant, '红树四格种植仍按普通红树生长');
      assert.ok(wQuad.countBlock(BLOCK.MANGROVE_ROOTS) > 0, '红树应生成红树根');
    } else {
      assert.deepEqual(findGiantSaplingOrigin(wQuad, 1, 41, 1, saplingId), { x: 0, z: 0 },
        `${species} 2×2 树苗方阵应定位到原点 (0, 0)`);
      // 若上方被方块遮挡，2×2 巨树应等待而不退化为单株小树
      wQuad.setBlock(0, 45, 0, BLOCK.STONE);
      assert.equal(growSaplingAt(wQuad, 1, 41, 1, () => 0.5), null, `${species} 巨树空间受阻时应暂不生长`);
      assert.equal(wQuad.getBlock(1, 41, 1), saplingId, '空间受阻时树苗应保持原状');
      wQuad.setBlock(0, 45, 0, BLOCK.AIR);

      const res = growSaplingAt(wQuad, 1, 41, 1, () => 0.5);
      assert.ok(res && res.grown && res.giant, `2×2 四株 ${species} 树苗应长成高大巨树`);
      assert.ok(res.trunkHeight >= def.giantMinTrunk && res.trunkHeight <= def.giantMaxTrunk);
      assert.equal(wQuad.countBlock(saplingId), 0, `巨型 ${species} 生长后四株树苗均应消耗`);
      for (let dx = 0; dx <= 1; dx++) {
        for (let dz = 0; dz <= 1; dz++) {
          assert.equal(wQuad.getBlock(dx, 41, dz), def.log, `巨型 ${species} 基部 (${dx}, 41, ${dz}) 应为原木`);
          assert.equal(wQuad.getBlock(dx, 44, dz), def.log, `巨型 ${species} 树干 (${dx}, 44, ${dz}) 应为 2×2 原木`);
        }
      }
      assert.ok(wQuad.countBlock(res.leaves) > 40, `巨型 ${species} 应具备充沛巨型树冠`);
    }
  }
});

test('高清树叶图集槽位与 UV 完整覆盖全部 11 种树叶方块且互不重叠', () => {
  const seenSlots = new Set();
  for (const leafId of LEAVES_BLOCKS) {
    const slot = LEAF_TILE_INDEX[leafId];
    assert.equal(typeof slot, 'number', `树叶方块 ${leafId} 应映射高清图集槽位`);
    assert.ok(!seenSlots.has(slot), `树叶槽位 ${slot} 不应重复`);
    seenSlots.add(slot);
    const uv = LEAF_TILE_UV[slot];
    assert.ok(uv, `槽位 ${slot} 应具有 UV 范围`);
    assert.ok(uv.u0 >= 0 && uv.u0 < uv.u1 && uv.u1 <= 1, `槽位 ${slot} 的 U 范围应有效`);
    assert.ok(uv.v0 >= 0 && uv.v0 < uv.v1 && uv.v1 <= 1, `槽位 ${slot} 的 V 范围应有效`);
    for (const frondUV of [LEAF_FROND_A_UV[slot], LEAF_FROND_B_UV[slot]]) {
      assert.ok(frondUV, `槽位 ${slot} 应具有交叉叶簇 UV 范围`);
      assert.ok(frondUV.u0 >= 0 && frondUV.u0 < frondUV.u1 && frondUV.u1 <= 1, `槽位 ${slot} 叶簇 U 范围应有效`);
      assert.ok(
        frondUV.vBotAir >= 0 && frondUV.vBotAir < frondUV.vBotFloor && frondUV.vBotFloor < frondUV.vTop && frondUV.vTop <= 1,
        `槽位 ${slot} 叶簇 V 范围应有效`,
      );
    }
  }
  assert.equal(seenSlots.size, 11);
});

test('所有星球的地底都生成相互连通、更长更多的自然矿道，矿物集中在矿道壁且实心岩层降概率', () => {
  const oreIds = new Set([
    BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE, BLOCK.DIAMOND_ORE,
    BLOCK.DEEPSLATE_COAL_ORE, BLOCK.DEEPSLATE_IRON_ORE,
    BLOCK.DEEPSLATE_GOLD_ORE, BLOCK.DEEPSLATE_DIAMOND_ORE,
  ]);
  const radius = 1;
  const size = CHUNK * (2 * radius + 1);

  for (const type of planetTypes) {
    const terrain = new PlanetTerrain(seed, createPlanet(type));
    const grid = new Uint8Array(size * size * HEIGHT);
    let undergroundAir = 0, wallOre = 0, rockOre = 0, wallRock = 0, solidRock = 0;

    for (let cz = -radius; cz <= radius; cz++) {
      for (let cx = -radius; cx <= radius; cx++) {
        const chunk = generate(terrain, cx, cz);
        for (let z = 0; z < CHUNK; z++) {
          for (let x = 0; x < CHUNK; x++) {
            const wx = cx * CHUNK + x;
            const wz = cz * CHUNK + z;
            const height = terrain.heightAt(wx, wz);
            const column = z * CHUNK + x;
            for (let y = 3; y <= height - 8; y++) {
              const id = chunk[column + y * columnsPerChunk];
              const inWall = terrain.inTunnelWallAt(wx, y, wz);
              if (id === BLOCK.AIR || id === BLOCK.LAVA) {
                undergroundAir++;
                grid[(y * size + wz + radius * CHUNK) * size + wx + radius * CHUNK] = 1;
              } else if (oreIds.has(id)) {
                if (inWall) wallOre++; else rockOre++;
              } else if (id === BLOCK.STONE || id === BLOCK.DEEPSLATE) {
                if (inWall) wallRock++; else solidRock++;
              }
            }
          }
        }
      }
    }

    // 地下空腔的最大连通网络：矿道彼此相连，而不是一堆互不相干的小洞。
    const seen = new Uint8Array(grid.length);
    let largest = 0;
    for (let start = 0; start < grid.length; start++) {
      if (!grid[start] || seen[start]) continue;
      const stack = [start];
      seen[start] = 1;
      let count = 0;
      while (stack.length) {
        const j = stack.pop();
        count++;
        const gx = j % size;
        const gz = Math.floor(j / size) % size;
        const y = Math.floor(j / (size * size));
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
          const nx = gx + dx, ny = y + dy, nz = gz + dz;
          if (nx < 0 || nx >= size || nz < 0 || nz >= size || ny < 0 || ny >= HEIGHT) continue;
          const k = (ny * size + nz) * size + nx;
          if (grid[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
        }
      }
      if (count > largest) largest = count;
    }

    assert.ok(undergroundAir > 15000, `${type} 星球地下应有更多更长的自然矿道 (air=${undergroundAir})`);
    assert.ok(largest > 10000, `${type} 星球矿道应相互连通成网 (largest=${largest})`);

    if (type === 'desert' || type === 'ice' || type === 'ocean') {
      assert.equal(rockOre, 0, `${type} 星球实心岩石层不应再生成矿物`);
    } else {
      const rockDensity = rockOre / Math.max(1, solidRock);
      const wallDensity = wallOre / Math.max(1, wallRock);
      // 矿藏与炙热星球本来就是富矿星球，只要求实心岩层明显低于旧版（矿物星球约 27%、炙热星球约 24%）。
      const rockLimit = type === 'mineral' || type === 'scorched' ? 0.12 : 0.02;
      assert.ok(rockDensity < rockLimit, `${type} 星球实心岩石层的矿物概率应下调 (density=${rockDensity.toFixed(4)})`);
      assert.ok(wallDensity > rockDensity, `${type} 星球矿物应集中在矿道壁 (wall=${wallDensity.toFixed(4)})`);
      assert.ok(wallDensity < 0.1, `${type} 星球矿道壁不应挂满矿物 (wall=${wallDensity.toFixed(4)})`);
    }
  }
});
