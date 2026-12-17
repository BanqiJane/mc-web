import * as THREE from 'three';
import { matChunkOpaque, matChunkTrans, matChunkLeaves } from './blocks.js';
import { HANDOFF_ALTITUDE, SURFACE_DATUM, smoothBand, surfaceFrame, orbitVectorToSurface } from './planet-frame.js';
import { unrotateBodyVector } from './orbits.js';
import { CHUNK, HEIGHT } from './terrain-common.js';
import { atmosphereStrength } from './planets.js';
import { prepareAtmosphereMaterials, SurfacePreview } from './surface-preview.js';

// 两端各留一段完全相同的渲染：低处是普通方块场景，高处只有轨道场景。
export const PREPARE_HEIGHT = HEIGHT - 10;
export const LOWER_SKY = HEIGHT;
const UPPER_SKY = HANDOFF_ALTITUDE - 16;

function fullscreenScene(material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const triangle = new THREE.Mesh(geometry, material);
  triangle.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(triangle);
  return scene;
}

// 低空用当地昼夜的天空色衔接原场景。斜向视线穿过更多空气，
// 到高处后完全由轨道场景中的三维大气壳决定天空和地平线。
function makeLocalAir() {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: {
      sky: { value: new THREE.Color() }, density: { value: 1 },
      upInView: { value: new THREE.Vector3() }, viewExtent: { value: new THREE.Vector2() },
    },
    vertexShader: `
      varying vec2 screenPosition;
      void main() {
        screenPosition = position.xy;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      varying vec2 screenPosition;
      uniform vec3 sky, upInView;
      uniform vec2 viewExtent;
      uniform float density;
      void main() {
        vec3 ray = normalize(vec3(screenPosition * viewExtent, -1.0));
        float elevation = abs(dot(ray, upInView));
        float thickness = mix(2.1, 1.0, smoothstep(0.0, 0.60, elevation));
        float opacity = 1.0 - pow(max(0.0, 1.0 - density), thickness);
        gl_FragColor = vec4(sky, opacity);
        #include <colorspace_fragment>
      }`,
  });
  return { scene: fullscreenScene(material), uniforms: material.uniforms };
}

function makeDetailLayer() {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: true, stencilBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  });
  const material = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { detailMap: { value: target.texture }, weight: { value: 1 } },
    vertexShader: `
      varying vec2 sampleUV;
      void main() {
        sampleUV = 0.5 * position.xy + 0.5;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      varying vec2 sampleUV;
      uniform sampler2D detailMap;
      uniform float weight;
      void main() {
        vec4 texel = texture2D(detailMap, sampleUV);
        if (texel.a < 0.001) discard;
        gl_FragColor = vec4(texel.rgb / texel.a, texel.a * weight);
        #include <colorspace_fragment>
      }`,
  });
  return { scene: fullscreenScene(material), target, weight: material.uniforms.weight };
}

/** 把同一眼点的轨道背景、中距地貌与可交互区块按深度从远到近绘制。 */
export class PlanetView {
  constructor(clouds) {
    this.chunkProjection = prepareAtmosphereMaterials([matChunkOpaque, matChunkTrans, matChunkLeaves]);
    this.cloudProjection = prepareAtmosphereMaterials([clouds.mat]);
    this.air = makeLocalAir();
    this.detail = makeDetailLayer();
    this.size = new THREE.Vector2();
    this.clearColor = new THREE.Color();
    this.inverseView = new THREE.Quaternion();
    this.sunTurn = new THREE.Quaternion();
    this.sunBasis = new THREE.Quaternion();
    this.originalSun = new THREE.Vector3();
    this.orbitSun = new THREE.Vector3();
    this.landscape = new THREE.Scene();
    this.uploadScene = new THREE.Scene();
    this.uploadTarget = new THREE.WebGLRenderTarget(2, 2, { colorSpace: THREE.LinearSRGBColorSpace });
    this.uploadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2);
    this.detailPrimed = false;
    this.preview = null;
  }

  // 网格在未挂载的目标世界完成时就上传共享的顶点/索引缓冲，首次可见只需绘制。
  warmChunk(renderer, chunk, fog) {
    if (!chunk?.meshed) return;
    for (const mesh of [chunk.mesh, chunk.meshT, chunk.meshL]) {
      if (!mesh) continue;
      const copy = mesh.clone(false);
      copy.frustumCulled = false;
      this.uploadScene.add(copy);
    }
    if (!this.uploadScene.children.length) return;
    const previousTarget = renderer.getRenderTarget();
    this.uploadScene.fog = fog;
    try {
      renderer.setRenderTarget(this.uploadTarget);
      renderer.render(this.uploadScene, this.uploadCamera);
    } finally {
      renderer.setRenderTarget(previousTarget);
      this.uploadScene.clear();
    }
  }

  prepare(body, x, z) {
    const current = this.preview?.body;
    if (current && current.seed === body.seed && current.sizeBlocks === body.sizeBlocks
      && current.config.type === body.config.type && current.config.richness === body.config.richness) return;
    this.clear();
    this.preview = new SurfacePreview(body);
    this.landscape.add(this.preview.mesh);
    this.preview.update(x, z, { opacity: 0 });
    this.warmPhase = 0;
  }

  warmResources(renderer, orbit, camera, groundScene) {
    if (!this.preview) return;
    if (this.warmPhase === 0) {
      renderer.getDrawingBufferSize(this.size);
      this.detail.target.setSize(this.size.x, this.size.y);
      renderer.initRenderTarget?.(this.detail.target);
      renderer.initRenderTarget?.(this.uploadTarget);
      this.landscape.fog = groundScene.fog;
      // 输出到线性 RGBA 的区块程序和直接输出到画布的程序不同，首飞前实际提交一次。
      if (!this.detailPrimed) {
        const target = renderer.getRenderTarget();
        try {
          renderer.setRenderTarget(this.detail.target);
          renderer.render(groundScene, camera);
          this.detailPrimed = true;
        } finally {
          renderer.setRenderTarget(target);
        }
      }
    } else if (this.warmPhase <= 4 && renderer.compileAsync) {
      const scenes = [this.air.scene, this.detail.scene, this.landscape, orbit.scene];
      renderer.compileAsync(scenes[this.warmPhase - 1], this.warmPhase === 4 ? orbit.camera : camera)
        .catch(() => {}); // 模型若在预编译期间因掉头离开，实际绘制会按需编译。
    }
    if (this.warmPhase === 5) {
      // 在低空画面遮住远景时预先创建真实材质所需的顶点绑定和采样器。
      const wasVisible = this.preview.mesh.visible;
      this.preview.mesh.visible = true;
      renderer.render(this.landscape, camera);
      this.preview.mesh.visible = wasVisible;
      renderer.render(this.air.scene, camera);
      renderer.render(this.detail.scene, camera);
      renderer.render(orbit.scene, orbit.camera);
    }
    if (this.warmPhase <= 5) this.warmPhase++;
  }

  clear() {
    this.preview?.dispose();
    this.preview = null;
  }

  render(renderer, scene, camera, orbit, world, { sun, skyBodies, stars, entities, skyColor, light, chartOffset, system, fallbackTerrain }) {
    const body = this.preview.body;
    const atmosphere = body.config.atmosphere;
    const hasAtmosphere = atmosphere?.hasAtmosphere !== false;
    const airStrength = atmosphereStrength(atmosphere);
    const x = camera.position.x - chartOffset.x, z = camera.position.z - chartOffset.y;
    const y = camera.position.y;
    renderer.render(orbit.scene, orbit.camera);
    if (y >= UPPER_SKY) return;

    const curve = smoothBand(y, LOWER_SKY, LOWER_SKY + 44);
    const detail = 1 - smoothBand(y, LOWER_SKY + 32, LOWER_SKY + 64);
    const relief = 1 - smoothBand(y, LOWER_SKY + 48, UPPER_SKY);
    const distantTerrain = smoothBand(y, LOWER_SKY, LOWER_SKY + 22);
    const landscape = Math.max(fallbackTerrain, distantTerrain) * (1 - smoothBand(y, LOWER_SKY + 60, UPPER_SKY));
    const density = 1 - smoothBand(y, LOWER_SKY + 16, LOWER_SKY + 78);
    const airDensity = hasAtmosphere ? density * airStrength : 0;
    const { fog } = scene;
    const oldNear = fog.near, oldFar = fog.far, oldClip = camera.far;
    const background = scene.background, autoClear = renderer.autoClear;
    const oldChunkSide = matChunkOpaque.side;
    const oldLeavesSide = matChunkLeaves.side;
    const starOpacity = stars.opacity;
    renderer.autoClear = false;
    scene.background = null;
    // 相机位于真实块坐标。扩大高空地形绘制距离，逐步露出弯曲地平线。
    const distance = smoothBand(y, LOWER_SKY, LOWER_SKY + 76);
    const radius = body.sizeBlocks / Math.PI;
    const altitude = Math.max(256, y - SURFACE_DATUM + 128);
    const horizonFar = Math.min(body.sizeBlocks, Math.max(4096, Math.ceil(Math.sqrt(2 * radius * altitude) * 2.2)));
    const far = Math.max(oldClip, horizonFar);
    camera.far = far;
    camera.updateProjectionMatrix();
    fog.near = oldNear * (far * 0.30 / oldNear) ** distance;
    fog.far = oldFar * (far / oldFar) ** distance;
    const detailRadius = world.renderDist * CHUNK;
    const options = { curve, relief, opacity: 1, layerCoverage: true,
      detailRange: { inner: detailRadius * 0.39, outer: detailRadius * 0.97, strength: distantTerrain },
    };
    scene.position.set(-chartOffset.x, 0, -chartOffset.y);
    camera.position.x = x;
    camera.position.z = z;
    const disk = orbit.local?.planetViews.find(v => v.planet.body.id === body.id);
    const sunDirection = disk?.mesh.material.uniforms.sunlight.value;
    this.chunkProjection.update(body, x, z, options);
    this.cloudProjection.update(body, x, z, { curve, relief, opacity: density });
    this.preview.update(x, z, {
      curve, relief, opacity: landscape, light, sunDirection, starColor: system.star.color,
    });

    try {
      if (airDensity > 0) {
        const u = this.air.uniforms;
        const tangent = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
        u.density.value = airDensity;
        u.sky.value.copy(skyColor);
        u.upInView.value.set(0, 1, 0).applyQuaternion(this.inverseView.copy(camera.quaternion).invert());
        u.viewExtent.value.set(tangent * camera.aspect, tangent);
        renderer.render(this.air.scene, camera);
      }
      if (this.preview.mesh.visible) {
        this.landscape.fog = fog;
        renderer.clearDepth();
        renderer.render(this.landscape, camera);
      }
      this.originalSun.copy(sun.position);
      if (sunDirection) {
        // 高空看到的是从实际眼点指向恒星的射线，补上近景压缩比例下可见的视差。
        const frame = surfaceFrame(x, z, body.sizeBlocks);
        this.orbitSun.copy(orbit.local.layout.star.center).sub(orbit.position).normalize();
        const bodyRay = unrotateBodyVector(disk.planet.orientation, this.orbitSun);
        this.orbitSun.copy(orbitVectorToSurface(frame, bodyRay)).normalize();
        const groundSun = sun.position.sub(camera.position);
        groundSun.x -= chartOffset.x; groundSun.z -= chartOffset.y;
        groundSun.normalize();
        this.sunTurn.setFromUnitVectors(groundSun, this.orbitSun);
        this.sunBasis.identity().slerp(this.sunTurn, smoothBand(y, LOWER_SKY, LOWER_SKY + 40));
        sun.position.applyQuaternion(this.sunBasis).multiplyScalar(340).add(camera.position);
        sun.position.x += chartOffset.x; sun.position.z += chartOffset.y;
        sun.lookAt(camera.position);
      }
      sun.material.opacity = density;
      if (skyBodies) skyBodies.setOpacity(density);
      stars.opacity *= density;
      world.scene.visible = detail > 0;
      // 展开图跨极时，贴近极点的曲面三角形会换面。
      if (curve > 0 && Math.cos(z * Math.PI / body.sizeBlocks) < Math.sin(detailRadius * Math.PI / body.sizeBlocks)) {
        matChunkOpaque.side = THREE.DoubleSide;
        matChunkLeaves.side = THREE.DoubleSide;
      }
      if (curve > 0) for (const mesh of world.scene.children) mesh.frustumCulled = false;
      entities.visible = detail > 0;
      const eastScale = THREE.MathUtils.lerp(1, 2 * Math.cos(z * Math.PI / body.sizeBlocks), curve);
      entities.scale.set(eastScale, relief, 1);
      entities.position.set((x + chartOffset.x) * (1 - eastScale), SURFACE_DATUM * (1 - relief), 0);
      if (detail > 0) {
        // 在独立深度缓冲内照常剔面、遮挡，再整体平滑合成；远处树冠与透明水面不会变成噪点。
        const previousTarget = renderer.getRenderTarget();
        const clearAlpha = renderer.getClearAlpha();
        renderer.getClearColor(this.clearColor);
        renderer.getDrawingBufferSize(this.size);
        this.detail.target.setSize(this.size.x, this.size.y);
        try {
          renderer.setRenderTarget(this.detail.target);
          renderer.setClearColor(0, 0);
          renderer.clear();
          renderer.render(scene, camera);
        } finally {
          renderer.setRenderTarget(previousTarget);
          renderer.setClearColor(this.clearColor, clearAlpha);
        }
        this.detail.weight.value = detail;
        renderer.render(this.detail.scene, camera);
      }
    } finally {
      this.chunkProjection.reset();
      this.cloudProjection.reset();
      matChunkOpaque.side = oldChunkSide;
      matChunkLeaves.side = oldLeavesSide;
      world.scene.visible = entities.visible = true;
      for (const mesh of world.scene.children) mesh.frustumCulled = true;
      entities.scale.setScalar(1);
      entities.position.set(0, 0, 0);
      sun.material.opacity = 1;
      if (skyBodies) skyBodies.setOpacity(1);
      sun.position.copy(this.originalSun);
      stars.opacity = starOpacity;
      fog.near = oldNear;
      fog.far = oldFar;
      camera.far = oldClip;
      camera.position.x += chartOffset.x;
      camera.position.z += chartOffset.y;
      scene.position.set(0, 0, 0);
      camera.updateProjectionMatrix();
      scene.background = background;
      renderer.autoClear = autoClear;
    }
  }
}
