import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCK } from '../js/block-ids.js';
import { createPlanet } from '../js/planets.js';
import { loadSave, writeSave } from '../js/save.js';

test('旧档可读，星球存档按类型与旺盛度隔离并校验标签', (t) => {
  const legacy = { v: 1, seed: 7, edits: { '0|0': { '2,3,4': BLOCK.GLASS } } };
  const records = new Map([['mineweb_save_v1', JSON.stringify(legacy)]]);
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
  });
  t.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  });

  assert.deepEqual(loadSave(null), legacy);
  const normal = createPlanet();
  const lush = createPlanet('life', 'lush');
  const ocean = createPlanet('ocean');
  const snapshots = [
    [normal, { seed: 11, edits: { '0|0': { '2,3,4': BLOCK.STONE } } }],
    [lush, { seed: 12, edits: { '0|0': { '2,3,4': BLOCK.LOG } } }],
    [ocean, { seed: 13, edits: { '0|0': { '2,3,4': BLOCK.SAND } } }],
  ];
  for (const [planet, data] of snapshots) assert.equal(writeSave(planet, data), true);
  assert.equal(loadSave(createPlanet('life', 'sparse')), null);

  const rebuilt = { seed: 21, edits: {} };
  assert.equal(writeSave(normal, rebuilt), true);
  for (const [planet, previous] of snapshots) {
    const { type, richness } = planet;
    assert.deepEqual(loadSave(planet), {
      ...(planet === normal ? rebuilt : previous),
      v: 2,
      planet: { type, richness },
    });
  }
  assert.deepEqual(loadSave(null), legacy);

  for (const invalid of ['{', JSON.stringify(loadSave(lush)), JSON.stringify(loadSave(ocean))]) {
    records.set('mineweb_save_v2:life:normal', invalid);
    assert.equal(loadSave(normal), null);
  }
});
