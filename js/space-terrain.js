import { BLOCK } from './block-ids.js';
import { PlanetTerrain } from './planets.js';

// 贴图在进入局部星系时生成，保留海岸轮廓即可。
const MAP_WIDTH = 128;
const MAP_HEIGHT = 64;
const WATER = [[18, 53, 116], [54, 148, 167]];
const PLANTS = [[35, 91, 54], [133, 158, 74]];
const BEACH = [[199, 178, 129], [232, 223, 182]];
const SOIL = [[106, 80, 54], [154, 118, 82]];
const DUNES = [[154, 96, 52], [238, 204, 138]];
const ROCK = [[72, 80, 94], [166, 158, 143]];
const GRAVEL = [[86, 82, 78], [160, 153, 143]];
const ICE = [[106, 169, 209], [174, 218, 240]];
const SNOW = [[203, 223, 238], [245, 249, 255]];
const LAVA = [[168, 38, 10], [255, 196, 54]];
const BLACKSTONE = [[32, 27, 38], [70, 58, 74]];
const BASALT = [[48, 52, 62], [100, 104, 116]];
const GRANITE = [[112, 76, 68], [190, 158, 148]];
const MAGMA = [[54, 15, 10], [240, 92, 22]];

// 轨道贴图和地形代理都使用同一地表颜色与高度。颜色值采用 sRGB。
export function sampleVisibleTerrain(terrain, x, z, sample = {}) {
  const { type, seaLevel } = terrain.planet;
  const elevation = terrain.heightAt(x, z);
  let palette = ROCK;
  let blend = (elevation - 14) / 42;
  sample.y = elevation + 1;
  sample.top = BLOCK.STONE;
  sample.treeChance = 0;
  const waterfallTop = terrain.waterSurfaceAt?.(x, z) ?? null;
  if (waterfallTop !== null) {
    palette = WATER;
    blend = 0.9;
    sample.y = waterfallTop + 0.88;
    sample.top = BLOCK.WATER;
  } else if (elevation < seaLevel) {
    if (type === 'scorched') {
      palette = LAVA;
      blend = 0.82;
      sample.top = BLOCK.LAVA;
    } else {
      palette = WATER;
      blend = 1 - (seaLevel - elevation) / 12;
      sample.top = BLOCK.WATER;
    }
    sample.y = seaLevel + 0.88;
  } else {
    const surface = terrain.surfaceAt(x, z, elevation);
    sample.top = surface.top ?? BLOCK.STONE;
    sample.treeChance = terrain.treeChanceForSurface(surface, x, z);
    if (surface.top === BLOCK.GRASS) {
      palette = PLANTS;
      blend = (elevation - seaLevel) / 23;
    } else if (surface.top === BLOCK.SAND) {
      palette = type === 'desert' ? DUNES : BEACH;
      blend = type === 'desert' ? (elevation - 11) / 23 : (elevation - seaLevel) / 5;
    } else if (surface.top === BLOCK.DIRT) {
      palette = SOIL;
      blend = (elevation - seaLevel) / 10;
    } else if (surface.top === BLOCK.GRAVEL) {
      palette = GRAVEL;
      blend = (elevation - seaLevel) / 20;
    } else if (surface.top === BLOCK.ICE) {
      palette = ICE;
    } else if (surface.top === BLOCK.SNOW) {
      palette = SNOW;
    } else if (surface.top === BLOCK.BLACKSTONE) {
      palette = BLACKSTONE;
      blend = (elevation - seaLevel) / 24;
    } else if (surface.top === BLOCK.BASALT) {
      palette = BASALT;
      blend = (elevation - seaLevel) / 26;
    } else if (surface.top === BLOCK.GRANITE) {
      palette = GRANITE;
      blend = (elevation - seaLevel) / 24;
    } else if (surface.top === BLOCK.MAGMA_BLOCK) {
      palette = MAGMA;
      blend = 0.8;
    }
  }
  const shade = Math.max(0, Math.min(blend, 1));
  sample.r = Math.round(palette[0][0] * (1 - shade) + palette[1][0] * shade);
  sample.g = Math.round(palette[0][1] * (1 - shade) + palette[1][1] * shade);
  sample.b = Math.round(palette[0][2] * (1 - shade) + palette[1][2] * shade);
  return sample;
}

export function createOrbitalSurfaceMapJob(body, width = MAP_WIDTH, height = MAP_HEIGHT) {
  const terrain = new PlanetTerrain(body.seed, body.config, body.sizeBlocks);
  const pixels = new Uint8Array(width * height * 4);
  const gridCoordinate = (pixel, count) => Math.floor(((pixel + 0.5) / count - 0.5) * body.sizeBlocks);
  const columns = Int32Array.from({ length: width }, (_, column) => gridCoordinate(column, width));
  const sample = {};
  let row = 0;
  return {
    pixels, width, height,
    get ready() { return row === height; },
    nextRow() {
      if (row === height) return;
      const half = body.sizeBlocks / 2;
      // 贴图上下端对应真实极点，整一行使用已收拢为同一高度的两极地貌。
      const z = height < 2 ? gridCoordinate(row, height)
        : row === 0 ? -half : row === height - 1 ? half - 1 : gridCoordinate(row, height);
      for (let column = 0; column < width; column++) {
        sampleVisibleTerrain(terrain, columns[column], z, sample);
        const offset = (row * width + column) * 4;
        pixels[offset] = sample.r;
        pixels[offset + 1] = sample.g;
        pixels[offset + 2] = sample.b;
        pixels[offset + 3] = 255;
      }
      row++;
    },
  };
}

export function buildOrbitalSurfaceMap(body, width = MAP_WIDTH, height = MAP_HEIGHT) {
  const job = createOrbitalSurfaceMapJob(body, width, height);
  while (!job.ready) job.nextRow();
  return { pixels: job.pixels, width, height };
}
