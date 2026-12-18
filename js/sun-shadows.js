// ============================================================
// sun-shadows.js — 太阳方向阴影贴图
// 以太阳方向把近处方块与实体渲染到深度贴图，供区块材质采样。
// ============================================================
import * as THREE from 'three';
import { leafTexture, LEAF_ALPHA_TEST } from './blocks.js';

const SHADOW_SIZE = 1024;
const SHADOW_EXTENT = 72;
const SHADOW_DISTANCE = 220;

/**
 * 独立于 three.js 内置阴影系统的轻量方向阴影。
 * 场景里的区块和实体临时移入一个只含深度材质的场景，渲染后恢复，
 * 因此不会干扰轨道视图、远景地形或云层的正常绘制。
 */
export class SunShadows {
  constructor(renderer, { size = SHADOW_SIZE, extent = SHADOW_EXTENT } = {}) {
    this.renderer = renderer;
    this.size = size;
    this.extent = extent;
    this.target = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.target.texture.generateMipmaps = false;
    this.texture = this.target.texture;
    this.depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
    });
    // 阴影贴图约 7 纹素/方块，带 Mipmap 的叶片贴图会被平均成近乎全不透明，
    // 导致叶洞无法透光；阴影专用副本关闭 Mipmap 并用最近邻采样以保留镂空。
    this.leafShadowTexture = leafTexture.clone();
    this.leafShadowTexture.minFilter = THREE.NearestFilter;
    this.leafShadowTexture.magFilter = THREE.NearestFilter;
    this.leafShadowTexture.generateMipmaps = false;
    this.leafShadowTexture.needsUpdate = true;
    // 树叶专用深度材质：采样叶片贴图并 alphaTest，让阳光穿过叶洞形成斑驳树影。
    // 只让树冠外壳（aShell=1）参与投影，避免多层叶片把每个叶洞重新叠实。
    this.leafDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: this.leafShadowTexture,
      alphaTest: LEAF_ALPHA_TEST,
      side: THREE.DoubleSide,
    });
    this.leafDepthMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aShell;\nvarying float vLeafShell;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeafShell = aShell;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vLeafShell;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vLeafShell < 0.5) discard;');
    };
    this.leafDepthMaterial.customProgramCacheKey = () => 'mineweb-leaf-shadow';
    this.camera = new THREE.OrthographicCamera(-extent, extent, extent, -extent, 1, SHADOW_DISTANCE * 2 + 16);
    this.camera.matrixAutoUpdate = true;
    this.matrix = new THREE.Matrix4();
    this.range = SHADOW_DISTANCE * 2 + 16;
    this.bias = new THREE.Matrix4().set(
      0.5, 0, 0, 0.5,
      0, 0.5, 0, 0.5,
      0, 0, 0.5, 0.5,
      0, 0, 0, 1,
    );
    this.scene = new THREE.Scene();
    this.scene.matrixAutoUpdate = false;
    this.scene.overrideMaterial = this.depthMaterial;
    this.enabled = false;
    this._clearColor = new THREE.Color();
    this._center = new THREE.Vector3();
    this._sun = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  setExtent(extent) {
    if (!(extent > 0) || extent === this.extent) return;
    this.extent = extent;
    this.camera.left = -extent;
    this.camera.right = extent;
    this.camera.top = extent;
    this.camera.bottom = -extent;
    this.camera.updateProjectionMatrix();
  }

  /**
   * 渲染一帧阴影贴图。worldScene / entityScene 会在绘制期间临时挂到内部场景。
   * center 通常为玩家所在位置，太阳方向指向太阳。
   */
  capture({ worldScene, entityScene = null, world = null, center, sunDirection }) {
    if (!worldScene || !center || !sunDirection || sunDirection.y <= 0.035) {
      this.enabled = false;
      return false;
    }
    const extent = this.extent;
    const camera = this.camera;
    this._center.copy(center);
    this._sun.copy(sunDirection).normalize();
    camera.left = -extent;
    camera.right = extent;
    camera.top = extent;
    camera.bottom = -extent;
    camera.position.copy(this._center).addScaledVector(this._sun, SHADOW_DISTANCE);
    if (Math.abs(this._sun.y) > 0.995) this._up.set(0, 0, 1);
    else this._up.set(0, 1, 0);
    camera.up.copy(this._up);
    // 太阳越低，地面沿视线方向离阴影相机越远，需要更长的视锥才能保留长影子。
    camera.far = SHADOW_DISTANCE / Math.max(0.05, this._sun.y) + extent * 2;
    camera.lookAt(this._center);
    camera.updateMatrixWorld(true);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    camera.updateProjectionMatrix();
    this.range = camera.far - camera.near;
    this.matrix.multiplyMatrices(this.bias, camera.projectionMatrix).multiply(camera.matrixWorldInverse);

    const worldParent = worldScene.parent;
    const entityParent = entityScene?.parent ?? null;
    const hidden = [];
    const leafMeshes = [];
    if (world) {
      for (const chunk of world.chunks.values()) {
        if (chunk.meshT?.visible) {
          chunk.meshT.visible = false;
          hidden.push(chunk.meshT);
        }
        // 树叶先跳过全不透明深度绘制，稍后单独用 alphaTest 深度材质绘制
        if (chunk.meshL?.visible) {
          chunk.meshL.visible = false;
          hidden.push(chunk.meshL);
          leafMeshes.push(chunk.meshL);
        }
      }
    }
    const renderer = this.renderer;
    const previousTarget = renderer.getRenderTarget();
    const previousAutoClear = renderer.autoClear;
    renderer.getClearColor(this._clearColor);
    const clearAlpha = renderer.getClearAlpha();
    let addedEntities = false;
    try {
      this.scene.add(worldScene);
      if (entityScene?.visible) {
        this.scene.add(entityScene);
        addedEntities = true;
      }
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0xffffff, 1);
      renderer.autoClear = true;
      renderer.render(this.scene, camera);

      if (leafMeshes.length) {
        // 第二遍：只保留树叶并关闭 overrideMaterial，颜色/深度缓冲沿用第一遍结果，
        // 透过 alphaTest 的叶片写入深度，叶洞则保留后方原有的阴影深度。
        const hiddenForLeaves = [];
        if (world) {
          for (const chunk of world.chunks.values()) {
            if (chunk.mesh?.visible) {
              chunk.mesh.visible = false;
              hiddenForLeaves.push(chunk.mesh);
            }
          }
        }
        const swapped = [];
        const entityVisible = entityScene?.visible ?? false;
        if (addedEntities) entityScene.visible = false;
        this.scene.overrideMaterial = null;
        for (const mesh of leafMeshes) {
          swapped.push([mesh, mesh.material]);
          mesh.material = this.leafDepthMaterial;
          mesh.visible = true;
        }
        renderer.autoClear = false;
        try {
          renderer.render(this.scene, camera);
        } finally {
          for (const [mesh, material] of swapped) {
            mesh.material = material;
            mesh.visible = false;
          }
          if (addedEntities) entityScene.visible = entityVisible;
          for (const mesh of hiddenForLeaves) mesh.visible = true;
          this.scene.overrideMaterial = this.depthMaterial;
        }
      }
      this.enabled = true;
      return true;
    } finally {
      renderer.setRenderTarget(previousTarget);
      renderer.setClearColor(this._clearColor, clearAlpha);
      renderer.autoClear = previousAutoClear;
      for (const mesh of hidden) mesh.visible = true;
      if (worldParent) worldParent.add(worldScene);
      else worldScene.removeFromParent();
      if (addedEntities) {
        if (entityParent) entityParent.add(entityScene);
        else entityScene.removeFromParent();
      }
    }
  }

  dispose() {
    this.target.dispose();
    this.depthMaterial.dispose();
    this.leafDepthMaterial.dispose();
    this.leafShadowTexture.dispose();
    this.scene.clear();
  }
}
