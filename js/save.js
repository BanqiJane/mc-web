// ============================================================
// save.js — localStorage 存档（世界种子 + 方块改动 + 物品栏 + 时间）
// ============================================================
const LEGACY_SAVE_KEY = 'mineweb_save_v1';

function saveKey(planet) {
  if (!planet) return LEGACY_SAVE_KEY;
  return `mineweb_save_v2:${planet.type}${planet.richness ? `:${planet.richness}` : ''}`;
}

export function loadSave(planet) {
  try {
    const raw = localStorage.getItem(saveKey(planet));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.v !== (planet ? 2 : 1) || !Number.isFinite(data.seed)) return null;
    if (planet && (data.planet?.type !== planet.type || data.planet?.richness !== planet.richness)) return null;
    return data;
  } catch (e) {
    return null;
  }
}

export function writeSave(planet, data) {
  try {
    const payload = planet
      ? { ...data, v: 2, planet: { type: planet.type, richness: planet.richness } }
      : { ...data, v: 1 };
    localStorage.setItem(saveKey(planet), JSON.stringify(payload));
    return true;
  } catch (e) {
    console.warn('存档写入失败', e);
    return false;
  }
}
