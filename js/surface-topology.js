/** A longitude chart centered on the existing coordinates in planetary saves. */
export function wrapSurfaceX(x, size) {
  if (size === null || (x >= -size / 2 && x < size / 2)) return x;
  return x - size * Math.floor((x + size / 2) / size);
}

/** Each crossing of a pole reflects latitude and shifts longitude by half a turn. */
export function surfacePoint(x, z, size) {
  if (size === null) return { x, z, flipZ: false };
  // Either longitude chart describes an exact pole. Keep the base chart's orientation there.
  if (Math.abs(z) <= size / 2) return { x: wrapSurfaceX(x, size), z, flipZ: false };
  const band = Math.floor((z + size / 2) / size);
  const flipZ = band % 2 !== 0;
  return {
    x: wrapSurfaceX(x + (flipZ ? size / 2 : 0), size),
    z: (z - band * size) * (flipZ ? -1 : 1),
    flipZ,
  };
}

/** Reflect the center of an integer cell so it never addresses an out-of-range row. */
export function surfaceBlock(x, z, size) {
  if (size === null) return { x, z, flipZ: false };
  const band = Math.floor((z + size / 2) / size);
  const flipZ = band % 2 !== 0;
  return {
    x: wrapSurfaceX(x + (flipZ ? size / 2 : 0), size),
    z: flipZ ? band * size - 1 - z : z - band * size,
    flipZ,
  };
}

/** Locate the same surface point in the continuous chart used by a nearby observer. */
export function nearestSurfacePoint(x, z, referenceX, referenceZ, size) {
  if (size === null) return { x, z, flipZ: false };
  const point = surfacePoint(x, z, size);
  const referenceBand = Math.abs(referenceZ) <= size / 2 ? 0 : Math.floor((referenceZ + size / 2) / size);
  let nearestX = x, nearestZ = z, nearestFlip = false, distance = Infinity;
  for (const offset of [0, -1, 1]) {
    const band = referenceBand + offset;
    const flip = band % 2 !== 0;
    const baseX = point.x - (flip ? size / 2 : 0);
    const turns = Math.floor((baseX - referenceX + size / 2) / size);
    const imageX = baseX - turns * size;
    const dx = imageX - referenceX;
    const imageZ = band * size + (flip ? -point.z : point.z);
    const dz = imageZ - referenceZ;
    const candidate = dx * dx + dz * dz;
    if (candidate < distance) {
      nearestX = imageX;
      nearestZ = imageZ;
      nearestFlip = flip !== point.flipZ;
      distance = candidate;
    }
  }
  return { x: nearestX, z: nearestZ, flipZ: nearestFlip };
}
