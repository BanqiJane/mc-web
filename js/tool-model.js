import * as THREE from 'three';
import { getItemIcon } from './blocks.js';

const geometries = new Map();

/** 将物品栏像素挤出一个像素厚。模型以图标中心为原点，整张图宽 1。 */
export function getToolGeometry(id) {
  if (geometries.has(id)) return geometries.get(id);
  const icon = getItemIcon(id);
  const size = icon.width;
  const rgba = icon.getContext('2d').getImageData(0, 0, size, size).data;
  const solid = (x, y) => x >= 0 && x < size && y >= 0 && y < size &&
    rgba[(y * size + x) * 4 + 3] !== 0;

  const positions = [], colors = [], indices = [];
  const color = new THREE.Color();
  const halfDepth = 0.5 / size;
  function face(a, b, c, d, shade = 1) {
    const start = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) colors.push(color.r * shade, color.g * shade, color.b * shade);
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!solid(x, y)) continue;
      const i = (y * size + x) * 4;
      color.setRGB(rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255, THREE.SRGBColorSpace);
      const left = x / size - 0.5, right = (x + 1) / size - 0.5;
      const top = 0.5 - y / size, bottom = 0.5 - (y + 1) / size;
      // 角点从左下开始，沿正面逆时针排列。只在不透明像素的外缘封边。
      const front = [[left, bottom, halfDepth], [right, bottom, halfDepth],
        [right, top, halfDepth], [left, top, halfDepth]];
      const back = front.map(([vx, vy]) => [vx, vy, -halfDepth]);
      face(front[0], front[1], front[2], front[3]);
      face(back[3], back[2], back[1], back[0]);
      if (!solid(x - 1, y)) face(back[0], front[0], front[3], back[3], 0.85);
      if (!solid(x + 1, y)) face(front[1], back[1], back[2], front[2], 0.75);
      if (!solid(x, y - 1)) face(front[3], front[2], back[2], back[3], 0.95);
      if (!solid(x, y + 1)) face(back[0], back[1], front[1], front[0], 0.65);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.userData.shared = true;
  geometries.set(id, geometry);
  return geometry;
}
