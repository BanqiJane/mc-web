import * as THREE from 'three';
import { BLOCKS, COLS, TILE, atlasCanvas } from './blocks.js';
import { BLOCK } from './block-ids.js';
import { PlanetTerrain } from './planets.js';
import { SURFACE_DATUM, surfaceFrame, surfaceScale } from './planet-frame.js';
import { sampleVisibleTerrain } from './space-terrain.js';
import { nearestSurfacePoint } from './surface-topology.js';
import { CHUNK, TREE_SPECIES } from './terrain-common.js';

const PROJECT_DECLARATIONS = /* glsl */ `
uniform vec2 uPlanetAnchor;
uniform vec3 uPlanetEast, uPlanetUp, uPlanetSouth;
uniform float uPlanetSize, uPlanetDatum, uPlanetCurve, uPlanetRelief;
uniform vec3 uPlanetDetailRange;
varying vec2 vPlanetSurfacePosition;
`;

const PROJECT_VERTEX = /* glsl */ `
#include <project_vertex>
vPlanetSurfacePosition = vec2(0.0);
if (uPlanetCurve > 0.0 || uPlanetRelief != 1.0 || uPlanetDetailRange.z > 0.0) {
  vec3 positionOnSurface = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vPlanetSurfacePosition = positionOnSurface.xz - uPlanetAnchor;
  positionOnSurface.y = mix(uPlanetDatum, positionOnSurface.y, uPlanetRelief);
  vec3 curved = positionOnSurface;
  if (uPlanetCurve > 0.0) {
    vec2 angle = positionOnSurface.xz / uPlanetSize * vec2(6.28318530718, 3.14159265359);
    vec3 normal = vec3(sin(angle.x) * cos(angle.y), cos(angle.x) * cos(angle.y), sin(angle.y));
    float radius = uPlanetSize / 3.14159265359;
    vec3 directionInFrame = vec3(dot(uPlanetEast, normal), dot(uPlanetUp, normal), dot(uPlanetSouth, normal));
    curved = directionInFrame * (radius + positionOnSurface.y - uPlanetDatum)
      + vec3(uPlanetAnchor.x, uPlanetDatum - radius, uPlanetAnchor.y);
  }
  mvPosition = viewMatrix * vec4(mix(positionOnSurface, curved, uPlanetCurve), 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const ORBITAL_LIGHT_DECLARATIONS = /* glsl */ `
uniform vec3 uTerrainSun, uTerrainStarColor;
uniform float uTerrainLight, uTerrainOrbitalMix;
varying vec3 vTerrainLight;
`;

const ORBITAL_LIGHT_VERTEX = /* glsl */ `
vTerrainLight = vec3(uTerrainLight);
if (uTerrainOrbitalMix > 0.0) {
  vec2 angle = (modelMatrix * vec4(transformed, 1.0)).xz / uPlanetSize * vec2(6.28318530718, 3.14159265359);
  vec3 normal = vec3(sin(angle.x) * cos(angle.y), cos(angle.x) * cos(angle.y), sin(angle.y));
  float day = smoothstep(-0.12, 0.82, dot(normal, uTerrainSun));
  vec3 sunlight = (0.19 + 0.89 * day) * mix(vec3(1.0), uTerrainStarColor, 0.24 * day);
  float local = 1.0 - smoothstep(144.0, 398.0, length(vPlanetSurfacePosition));
  vTerrainLight = mix(vTerrainLight, sunlight, uTerrainOrbitalMix * (1.0 - local * uPlanetRelief));
}
`;

// 贴图、体素光照与雾都继续走原材质。投影只改顶点位置，透明层沿用原深度排序。
export function prepareAtmosphereMaterials(materials, { orbitalLighting = false, matchAtlas = false } = {}) {
  const uniforms = {
    uPlanetAnchor: { value: new THREE.Vector2() },
    uPlanetEast: { value: new THREE.Vector3() },
    uPlanetUp: { value: new THREE.Vector3() },
    uPlanetSouth: { value: new THREE.Vector3() },
    uPlanetSize: { value: 1 },
    uPlanetDatum: { value: SURFACE_DATUM },
    uPlanetCurve: { value: 0 },
    uPlanetRelief: { value: 1 },
    uPlanetOpacity: { value: 1 },
    uPlanetDetailRange: { value: new THREE.Vector3() },
    uPlanetLayerCoverage: { value: false },
  };
  if (orbitalLighting) {
    uniforms.uTerrainSun = { value: new THREE.Vector3() };
    uniforms.uTerrainStarColor = { value: new THREE.Color() };
    uniforms.uTerrainLight = { value: 1 };
    uniforms.uTerrainOrbitalMix = { value: 0 };
  }
  for (const material of new Set(materials.filter(Boolean))) {
    const compile = material.onBeforeCompile;
    const cacheKey = material.customProgramCacheKey();
    const transparent = material.transparent;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      const declarations = PROJECT_DECLARATIONS + (orbitalLighting ? ORBITAL_LIGHT_DECLARATIONS : '')
        + (matchAtlas ? '\nattribute vec3 aGroundColor;\n' : '');
      const atlasBlend = matchAtlas ? /* glsl */ `
        vec2 sourcePosition = (modelMatrix * vec4(transformed, 1.0)).xz - uPlanetAnchor;
        float detailColor = (1.0 - smoothstep(176.0, 384.0, length(sourcePosition))) * smoothstep(0.10, 0.75, uPlanetRelief);
        vColor.rgb = mix(vColor.rgb, aGroundColor, detailColor);
      ` : '';
      const vertex = PROJECT_VERTEX + (orbitalLighting ? ORBITAL_LIGHT_VERTEX : '') + atlasBlend;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + declarations)
        .replace('#include <project_vertex>', vertex);
      const detailFade = /* glsl */ `
        float layerOpacity = uPlanetOpacity;
        if (uPlanetDetailRange.z > 0.0) {
          float distanceOnSurface = length(vPlanetSurfacePosition);
          float edge = smoothstep(uPlanetDetailRange.x, uPlanetDetailRange.y, distanceOnSurface);
          layerOpacity *= 1.0 - uPlanetDetailRange.z * edge;
        }
      `;
      const fade = transparent ? 'if (layerOpacity <= 0.0) discard; diffuseColor.a *= layerOpacity;' : /* glsl */ `
        if (uPlanetLayerCoverage) {
          if (layerOpacity <= 0.0) discard;
        } else if (layerOpacity < 1.0) {
          float pattern = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (pattern >= layerOpacity) discard;
        }
      `;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uPlanetOpacity;\nuniform vec3 uPlanetDetailRange;\nuniform bool uPlanetLayerCoverage;\nvarying vec2 vPlanetSurfacePosition;')
        .replace('#include <alphatest_fragment>', detailFade + fade + '\n#include <alphatest_fragment>');
      if (!transparent) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', /* glsl */ `
          #include <dithering_fragment>
          if (uPlanetLayerCoverage) {
            gl_FragColor.rgb *= layerOpacity;
            gl_FragColor.a = layerOpacity;
          }
        `);
      }
      if (orbitalLighting) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainLight;')
          .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTerrainLight;');
      }
    };
    material.customProgramCacheKey = () => cacheKey + '|planet-surface-' + (transparent ? 'alpha' : 'opaque')
      + (orbitalLighting ? '-sun' : '') + (matchAtlas ? '-atlas' : '');
    material.needsUpdate = true;
  }
  return {
    update(body, x, z, { curve = 0, opacity = 1, relief = 1, light = 1, sunDirection, starColor, detailRange, layerCoverage = false } = {}) {
      uniforms.uPlanetCurve.value = curve;
      uniforms.uPlanetOpacity.value = opacity;
      uniforms.uPlanetRelief.value = relief;
      uniforms.uPlanetAnchor.value.set(x, z);
      uniforms.uPlanetLayerCoverage.value = layerCoverage;
      if (detailRange) {
        const inner = Math.max(0, detailRange.inner);
        const strength = THREE.MathUtils.clamp(detailRange.strength ?? 1, 0, 1);
        uniforms.uPlanetDetailRange.value.set(inner, Math.max(inner + 0.01, detailRange.outer), strength);
      } else {
        uniforms.uPlanetDetailRange.value.z = 0;
      }
      if (orbitalLighting) {
        uniforms.uTerrainLight.value = light;
        uniforms.uTerrainOrbitalMix.value = sunDirection ? curve : 0;
        if (sunDirection) {
          uniforms.uTerrainSun.value.copy(sunDirection);
          uniforms.uTerrainStarColor.value.set(starColor ?? 0xffffff);
        }
      }
      if (curve <= 0) return;
      const frame = surfaceFrame(x, z, body.sizeBlocks);
      uniforms.uPlanetSize.value = body.sizeBlocks;
      uniforms.uPlanetEast.value.copy(frame.east);
      uniforms.uPlanetUp.value.copy(frame.normal);
      uniforms.uPlanetSouth.value.copy(frame.south);
    },
    reset() {
      uniforms.uPlanetCurve.value = 0;
      uniforms.uPlanetOpacity.value = 1;
      uniforms.uPlanetRelief.value = 1;
      uniforms.uPlanetDetailRange.value.z = 0;
      uniforms.uPlanetLayerCoverage.value = false;
      if (orbitalLighting) uniforms.uTerrainOrbitalMix.value = 0;
    },
  };
}

const PREVIEW_ANCHOR_STEP = 4 * CHUNK;
const TREE_RADIUS = 248;
const TREE_FADE = { inner: 154, outer: TREE_RADIUS, strength: 1 };
const LINEAR = Float32Array.from({ length: 256 }, (_, channel) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

function readTerrainAtlasColors() {
  const { width, height } = atlasCanvas;
  const pixels = atlasCanvas.getContext('2d').getImageData(0, 0, width, height).data;
  const colors = [];
  for (const id of [BLOCK.GRASS, BLOCK.DIRT, BLOCK.SAND, BLOCK.STONE, BLOCK.GRAVEL, BLOCK.WATER, BLOCK.LEAVES, BLOCK.SNOW, BLOCK.ICE,
    BLOCK.LAVA, BLOCK.MAGMA_BLOCK, BLOCK.BLACKSTONE, BLOCK.BASALT, BLOCK.GRANITE,
    BLOCK.MUD, BLOCK.RED_SAND, BLOCK.SAVANNA_GRASS, BLOCK.PODZOL, BLOCK.PERMAFROST, BLOCK.TUNDRA_MOSS,
    BLOCK.JUNGLE_LEAVES, BLOCK.ACACIA_LEAVES, BLOCK.MANGROVE_LEAVES, BLOCK.DARK_OAK_LEAVES,
    BLOCK.POPLAR_LEAVES, BLOCK.POPLAR_LEAVES_GOLD, BLOCK.POPLAR_LEAVES_AMBER,
    BLOCK.BIRCH_LEAVES, BLOCK.SPRUCE_LEAVES, BLOCK.PINE_LEAVES]) {
    const tile = BLOCKS[id].tiles.top;
    const ox = tile % COLS * TILE, oy = Math.floor(tile / COLS) * TILE;
    let r = 0, g = 0, b = 0, weight = 0;
    for (let y = oy; y < oy + TILE; y++) for (let x = ox; x < ox + TILE; x++) {
      const offset = 4 * (y * width + x);
      const alpha = pixels[offset + 3];
      r += LINEAR[pixels[offset]] * alpha;
      g += LINEAR[pixels[offset + 1]] * alpha;
      b += LINEAR[pixels[offset + 2]] * alpha;
      weight += alpha;
    }
    colors[id] = [r / weight, g / weight, b / weight];
  }
  return colors;
}

// 和原方块图集一起在启动时取色，首段飞行无需再读回画布像素。
const TERRAIN_COLORS = readTerrainAtlasColors();

// 两层冠幅采用体素树的真实边界。高处俯视时，冠顶和侧面的色差仍能辨认树形。
function appendCrown(positions, colors, indices, x, z, { height, trunk, species, giant, flipZ }, leaf) {
  const first = positions.length / 3;
  const def = TREE_SPECIES[species];
  const radius = (giant ? def?.giantCrownRadius : def?.crownRadius) ?? 2.4;
  const topRadius = radius * 0.56;
  const cx = giant ? x + 0.5 : x;
  const cz = giant ? z + (flipZ ? -0.5 : 0.5) : z;
  const base = height + trunk - (giant ? 2.2 : 0.4);
  const top = height + trunk + (giant ? 4.2 : 2.7);
  positions.push(cx - radius, base, cz - radius, cx + radius, base, cz - radius, cx + radius, base, cz + radius, cx - radius, base, cz + radius);
  positions.push(cx - topRadius, top, cz - topRadius, cx + topRadius, top, cz - topRadius, cx + topRadius, top, cz + topRadius, cx - topRadius, top, cz + topRadius);
  for (let i = 0; i < 8; i++) {
    const shade = i < 4 ? 0.64 : 0.97;
    colors.push(leaf[0] * shade, leaf[1] * shade, leaf[2] * shade);
  }
  for (let i = 0; i < 4; i++) {
    const a = first + i, b = first + (i + 1) % 4;
    indices.push(a, a + 4, b, b, a + 4, b + 4);
  }
  indices.push(first + 4, first + 7, first + 5, first + 5, first + 7, first + 6);
}

export function sampleAxis(anchor, half, coarse) {
  const start = anchor - half, end = anchor + half;
  const farStep = Math.max(128, Math.ceil(half / 1024) * 128);
  const axis = [start];
  for (let value = start + 8; value < end; value += 8) {
    const distance = Math.abs(value - anchor);
    let step = farStep;
    if (distance <= 192) step = coarse ? 2 * CHUNK : 8;
    else if (!coarse && distance <= 384) step = CHUNK;
    else if (!coarse && distance <= 704) step = 2 * CHUNK;
    else if (distance <= 1088) step = 4 * CHUNK;
    else if (distance <= 2304) step = coarse ? 256 : 128;
    else if (distance <= 4864) step = Math.min(farStep, coarse ? 512 : 256);
    else if (distance <= 10240) step = Math.min(farStep, coarse ? 1024 : 512);
    else if (distance <= 24576) step = Math.min(farStep, coarse ? 4096 : 2048);
    if (value % step === 0) axis.push(value);
  }
  axis.push(end);
  return axis;
}

function previewMaterial() {
  // 包裹过极点的三角形在曲面上会换面，保留反射一侧的地貌。
  return new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: true, side: THREE.DoubleSide, forceSinglePass: true,
  });
}

function positionInChart(anchor, x, z, size) {
  const point = nearestSurfacePoint(anchor.x, anchor.z, x, z, size);
  const scaleZ = point.flipZ ? -1 : 1;
  return { x: point.x - anchor.x, z: point.z - scaleZ * anchor.z, scaleZ };
}

export class SurfacePreview {
  constructor(body) {
    this.body = body;
    this.terrain = new PlanetTerrain(body.seed, body.config, body.sizeBlocks);
    this.material = previewMaterial();
    this.projection = prepareAtmosphereMaterials([this.material], { orbitalLighting: true, matchAtlas: true });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.requestX = NaN;
    this.requestZ = NaN;
    this.build = null;
    this.coverage = null;
    this.treeBuild = null;
    if (this.terrain.treeChance) {
      const material = previewMaterial();
      this.treeProjection = prepareAtmosphereMaterials([material], { orbitalLighting: true });
      this.trees = new THREE.Mesh(new THREE.BufferGeometry(), material);
      this.trees.frustumCulled = false;
      this.trees.renderOrder = 1;
      this.mesh.add(this.trees);
    }
  }

  update(x, z, { curve = 0, relief = 1, opacity = 1, light = 1, sunDirection, starColor, isDetailed, budgetMs = 2 } = {}) {
    this.mesh.visible = opacity > 0;
    const changed = this.advanceGeometry(x, z, this.mesh.visible, budgetMs);
    if (this.coverage) this.updateCoverage(isDetailed, changed);
    if (!this.mesh.visible) return;
    this.updateChartPlacement(x, z);
    this.projection.update(this.body, x, z, { curve, relief, opacity, light, sunDirection, starColor });
    if (this.trees) {
      this.trees.visible = relief > 0.3;
      this.treeProjection.update(this.body, x, z, {
        curve, relief, opacity: opacity * THREE.MathUtils.smoothstep(relief, 0.3, 1),
        light, sunDirection, starColor, detailRange: TREE_FADE,
      });
    }
  }

  updateChartPlacement(x, z) {
    // 玩家经过接缝时，先将现有预览移到当前展开图，细化任务可以照常分帧完成。
    const size = this.body.sizeBlocks;
    const terrain = positionInChart(this.geometryAnchor, x, z, size);
    this.mesh.position.set(terrain.x, 0, terrain.z);
    this.mesh.scale.z = terrain.scaleZ;
    if (!this.treeAnchor) return;
    const trees = positionInChart(this.treeAnchor, x, z, size);
    this.trees.position.set(trees.x - terrain.x, 0, (trees.z - terrain.z) * terrain.scaleZ);
    this.trees.scale.z = trees.scaleZ * terrain.scaleZ;
  }

  // 接近大气层时也可以提前完成取样，不改当前绘制姿态。
  warm(x, z, budgetMs = 2) {
    if (this.advanceGeometry(x, z, false, budgetMs)) this.updateCoverage(null, true);
  }

  advanceGeometry(x, z, needsFallback, budgetMs) {
    const anchorX = Math.round(x / PREVIEW_ANCHOR_STEP) * PREVIEW_ANCHOR_STEP;
    const anchorZ = Math.round(z / PREVIEW_ANCHOR_STEP) * PREVIEW_ANCHOR_STEP;
    if (this.requestX !== anchorX || this.requestZ !== anchorZ) {
      this.requestX = anchorX;
      this.requestZ = anchorZ;
      // 始终保留一张完整的低分辨率地表，再用分帧生成的网格就地加密。
      this.build = this.buildGeometry(anchorX, anchorZ, false);
      if (this.trees) this.treeBuild = this.buildTrees(anchorX, anchorZ);
    }
    let changed = false;
    if (!this.coverage && needsFallback) {
      const coarse = this.buildGeometry(anchorX, anchorZ, true);
      let result = coarse.next();
      while (!result.done) result = coarse.next();
      this.replaceGeometry(result.value);
      changed = true;
    }
    const deadline = performance.now() + budgetMs;
    while ((this.build || this.treeBuild) && performance.now() < deadline) {
      if (this.build) {
        const result = this.build.next();
        if (result.done) {
          this.replaceGeometry(result.value);
          this.build = null;
          changed = true;
        }
      }
      if (this.treeBuild) {
        const result = this.treeBuild.next();
        if (result.done) {
          this.trees.geometry.dispose();
          this.trees.geometry = result.value.geometry;
          this.treeAnchor = result.value.anchor;
          this.treeBuild = null;
        }
      }
    }
    return changed;
  }

  *buildGeometry(anchorX, anchorZ, coarse) {
    const half = this.body.sizeBlocks / 2;
    const xAxis = sampleAxis(anchorX, half, coarse), zAxis = sampleAxis(anchorZ, half, coarse);
    const rowLength = xAxis.length;
    const positions = new Float32Array(rowLength * zAxis.length * 3);
    const colors = new Float32Array(positions.length);
    const groundColors = new Float32Array(positions.length);
    const atlas = TERRAIN_COLORS;
    const sample = {};
    let offset = 0;
    for (const z of zAxis) {
      for (const x of xAxis) {
        sampleVisibleTerrain(this.terrain, x, z, sample);
        positions[offset] = x;
        positions[offset + 1] = sample.y - 0.1;
        positions[offset + 2] = z;
        const canopy = 0.42 * (1 - (1 - sample.treeChance) ** 25);
        colors[offset] = THREE.MathUtils.lerp(LINEAR[sample.r], atlas[BLOCK.LEAVES][0], canopy);
        colors[offset + 1] = THREE.MathUtils.lerp(LINEAR[sample.g], atlas[BLOCK.LEAVES][1], canopy);
        colors[offset + 2] = THREE.MathUtils.lerp(LINEAR[sample.b], atlas[BLOCK.LEAVES][2], canopy);
        groundColors.set(atlas[sample.top] ?? atlas[BLOCK.STONE], offset);
        offset += 3;
      }
      yield;
    }

    const cells = [];
    const coverage = new Map();
    for (let row = 1; row < zAxis.length; row++) {
      for (let column = 1; column < rowLength; column++) {
        const cx = Math.floor(xAxis[column - 1] / CHUNK), cz = Math.floor(zAxis[row - 1] / CHUNK);
        let chunk = null;
        if (xAxis[column] <= (cx + 1) * CHUNK && zAxis[row] <= (cz + 1) * CHUNK) {
          const key = cx + '|' + cz;
          chunk = coverage.get(key);
          if (!chunk) {
            chunk = { cx, cz, detailed: false };
            coverage.set(key, chunk);
          }
        }
        cells.push({ index: rowLength * (row - 1) + column - 1, chunk });
      }
      yield;
    }
    const vertexCount = positions.length / 3;
    const IndexArray = vertexCount > 65535 ? Uint32Array : Uint16Array;
    const index = new THREE.BufferAttribute(new IndexArray(cells.length * 6), 1).setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aGroundColor', new THREE.BufferAttribute(groundColors, 3));
    geometry.setIndex(index);
    return { geometry, cells, coverage, rowLength, anchor: { x: anchorX, z: anchorZ } };
  }

  *buildTrees(anchorX, anchorZ) {
    const positions = [], colors = [], indices = [], tree = {};
    const leaf = TERRAIN_COLORS[BLOCK.LEAVES];
    // 镜头在下次换锚前最多偏离 32 格，保留一圈余量供移动中的渐隐。
    const edge = TREE_RADIUS + PREVIEW_ANCHOR_STEP / 2;
    const xMin = anchorX - edge, xMax = anchorX + edge;
    const zMin = anchorZ - edge, zMax = anchorZ + edge;
    for (let z = zMin; z < zMax; z++) {
      for (let x = xMin; x < xMax; x++) {
        const distance = (x - anchorX) ** 2 + (z - anchorZ) ** 2;
        if (distance > edge ** 2 || (distance > 176 ** 2 && ((x ^ z) & 1))) continue;
        if (this.terrain.treeAt(x, z, tree)) {
          const treeLeaf = TERRAIN_COLORS[tree.leaves] ?? leaf;
          appendCrown(positions, colors, indices, x + 0.5, z + 0.5, tree, treeLeaf);
        }
      }
      yield;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    return { geometry, anchor: { x: anchorX, z: anchorZ } };
  }

  replaceGeometry({ geometry, cells, coverage, rowLength, anchor }) {
    this.cells = cells;
    this.coverage = coverage;
    this.rowLength = rowLength;
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
    this.geometryAnchor = anchor;
  }

  updateCoverage(isDetailed, changed) {
    for (const chunk of this.coverage.values()) {
      const detailed = Boolean(isDetailed?.(chunk.cx, chunk.cz));
      if (detailed !== chunk.detailed) {
        changed = true;
        chunk.detailed = detailed;
      }
    }
    if (!changed) return;
    const geometry = this.mesh.geometry;
    const index = geometry.index;
    const rowLength = this.rowLength;
    let offset = 0;
    for (const cell of this.cells) {
      if (cell.chunk?.detailed) continue;
      const a = cell.index, b = a + 1, c = a + rowLength, d = c + 1;
      index.array[offset++] = a;
      index.array[offset++] = c;
      index.array[offset++] = b;
      index.array[offset++] = b;
      index.array[offset++] = c;
      index.array[offset++] = d;
    }
    geometry.setDrawRange(0, offset);
    index.needsUpdate = true;
  }

  dispose() {
    this.build = null;
    this.treeBuild = null;
    this.trees?.geometry.dispose();
    this.trees?.material.dispose();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

const AIR_PROFILES = {
  life: { color: '#78c8ee', scaleHeight: 42, density: 1.55 },
  ocean: { color: '#7dcbff', scaleHeight: 46, density: 1.7 },
  desert: { color: '#e4b582', scaleHeight: 31, density: 0.82 },
  mineral: { color: '#9294b4', scaleHeight: 20, density: 0.22 },
  ice: { color: '#b5dff5', scaleHeight: 34, density: 0.95 },
  scorched: { color: '#ff8a4d', scaleHeight: 18, density: 0 },
};

const ATMOSPHERE_VERTEX = /* glsl */ `
varying vec3 vShellPoint;
varying vec3 vPlanetCenter;
void main() {
  vShellPoint = (modelMatrix * vec4(position, 1.0)).xyz;
  vPlanetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vShellPoint, 1.0);
}
`;

const ATMOSPHERE_FRAGMENT = /* glsl */ `
varying vec3 vShellPoint;
varying vec3 vPlanetCenter;
uniform vec3 uAirColor;
uniform vec3 uSunlight;
uniform float uSunVisibility;
uniform float uSolidRadius;
uniform float uOuterRadius;
uniform float uScaleHeight;
uniform float uDensity;
uniform bool uInsideAtmosphere;

void main() {
  if (gl_FrontFacing == uInsideAtmosphere) discard;
  vec3 eye = cameraPosition - vPlanetCenter;
  vec3 ray = normalize(vShellPoint - cameraPosition);
  float projected = dot(ray, eye);
  float distanceSquared = dot(eye, eye);
  float closestSquared = max(0.0, distanceSquared - projected * projected);
  float airSpan = uOuterRadius * uOuterRadius - closestSquared;
  if (airSpan <= 0.0) discard;
  float entry = max(0.0, -projected - sqrt(airSpan));
  float exit = -projected + sqrt(airSpan);
  float groundSpan = uSolidRadius * uSolidRadius - closestSquared;
  if (groundSpan > 0.0) {
    float ground = -projected - sqrt(groundSpan);
    if (ground > 0.0) exit = min(exit, ground);
  }
  if (exit <= entry) discard;

  // 视线在壳内的路径越长，地平线附近的散射越强。夜半球保留少量蓝边。
  float stepLength = (exit - entry) / 6.0;
  float opticalDepth = 0.0;
  float sunWeightedDepth = 0.0;
  for (int i = 0; i < 6; i++) {
    vec3 point = eye + ray * (entry + (float(i) + 0.5) * stepLength);
    float altitude = max(0.0, length(point) - uSolidRadius);
    float density = exp(-altitude / uScaleHeight);
    float day = smoothstep(-0.30, 0.25, dot(normalize(point), uSunlight)) * uSunVisibility;
    opticalDepth += density;
    sunWeightedDepth += density * day;
  }
  float day = sunWeightedDepth / max(0.001, opticalDepth);
  float lens = uInsideAtmosphere ? 1.0 : mix(0.42, 1.0, smoothstep(0.42, 0.98, closestSquared / (uSolidRadius * uSolidRadius)));
  float alpha = (1.0 - exp(-lens * uDensity * opticalDepth * stepLength / uScaleHeight)) * mix(0.12, 1.0, day);
  float sunGlow = pow(max(0.0, dot(ray, uSunlight)), 5.0) * uSunVisibility;
  vec3 air = mix(uAirColor * 0.24, uAirColor, day);
  air = mix(air, vec3(1.0, 0.82, 0.63), sunGlow * day * 0.22);
  gl_FragColor = vec4(air, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createAtmosphereMesh(body, radius, outerRadius, sunlight) {
  const profile = body.config.atmosphere;
  const fallback = AIR_PROFILES[body.config.type] ?? AIR_PROFILES.mineral;
  const hasAtmosphere = profile ? profile.hasAtmosphere : fallback.density > 0;
  const color = profile?.airColor ?? fallback.color;
  const scaleHeight = profile?.scaleHeight ?? fallback.scaleHeight;
  const density = hasAtmosphere ? (profile?.density ?? fallback.density) : 0;
  // 巨型星球的地表与轨道半径比缩小后，为三维大气壳保留可见的光晕厚度下限，同时入层交接仍按真实海拔判定。
  const minVisualShell = radius * 0.032 * Math.max(0.55, profile?.thickness ?? 1);
  const shellOuterRadius = Math.max(outerRadius, radius + minVisualShell);
  const shellScale = (shellOuterRadius - radius) / Math.max(1e-5, outerRadius - radius);
  const material = new THREE.ShaderMaterial({
    vertexShader: ATMOSPHERE_VERTEX,
    fragmentShader: ATMOSPHERE_FRAGMENT,
    uniforms: {
      uAirColor: { value: new THREE.Color(color) },
      uSunlight: { value: new THREE.Vector3().copy(sunlight).normalize() },
      uSunVisibility: { value: 1 },
      uSolidRadius: { value: radius },
      uOuterRadius: { value: shellOuterRadius },
      uScaleHeight: { value: Math.max(1e-4, surfaceScale(body) * (scaleHeight || 1) * shellScale) },
      uDensity: { value: density },
      uInsideAtmosphere: { value: false },
    },
    side: THREE.DoubleSide,
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(shellOuterRadius, 44, 28), material);
  mesh.renderOrder = 4;
  mesh.visible = hasAtmosphere;
  return mesh;
}

export function updateAtmosphereView(mesh, cameraDistance) {
  if (!mesh.visible) return;
  const { uniforms } = mesh.material;
  const inside = cameraDistance < uniforms.uOuterRadius.value;
  uniforms.uInsideAtmosphere.value = inside;
  mesh.material.depthTest = !inside;
}
