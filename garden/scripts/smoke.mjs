// Headless smoke test: imports every garden module, builds the whole world, and runs
// simulation ticks without a GL context. `node garden/scripts/smoke.mjs`
import * as THREE from 'three';
import { S, U, updateStorm, bus, pushImpact, setQuality, QUALITY, phaseLabel, rateAt, sunAt } from '../src/state.js';
import { createSky } from '../src/sky.js';
import { createLeaf, groundAt, leafBaseHeight, flexAt, soilHeight, leafWidth } from '../src/leaf.js';
import { createFlora } from '../src/flora.js';
import { createRain } from '../src/rain.js';
import { createWater } from '../src/water.js';
import { createCreatures } from '../src/creatures.js';
import { Post } from '../src/post.js';
import { createControls } from '../src/controls.js';
import { initUI } from '../src/ui.js';
import { Color } from 'three';

let failures = 0;
function ok(cond, msg){
  if (!cond){ failures++; console.error('  ✗ ' + msg); }
  else console.log('  ✓ ' + msg);
}

console.log('[1] module imports');
ok(typeof createSky === 'function', 'sky');
ok(typeof createLeaf === 'function', 'leaf');
ok(typeof Post === 'function', 'post');
ok(typeof createControls === 'function', 'controls');
ok(typeof initUI === 'function', 'ui');

console.log('[2] terrain math');
const h0 = groundAt(0, 0);
ok(Number.isFinite(h0), `groundAt(0,0) finite (${h0.toFixed(3)})`);
const hLeaf = leafBaseHeight(0, 0);
ok(Number.isFinite(hLeaf), `leafBaseHeight(0,0) finite (${hLeaf.toFixed(3)})`);
const hSoil = soilHeight(60, -60);
ok(Number.isFinite(hSoil), `soilHeight finite (${hSoil.toFixed(3)})`);
ok(leafWidth(0.5) > 20, `leaf half-width at mid (${leafWidth(0.5).toFixed(1)})`);
ok(Number.isNaN(leafBaseHeight(500, 500)), 'off-leaf is NaN');
// flex wave sanity
pushImpact(0, 0, 1.0);
const f = flexAt(0, 0, U.uTime.value + 0.1);
ok(Number.isFinite(f) && Math.abs(f) < 3, `flexAt finite (${f.toFixed(3)})`);

console.log('[3] build world');
const sky = createSky();
ok(sky.meshes.length > 5, `sky meshes (${sky.meshes.length})`);
const leaf = createLeaf(S.limits);
ok(leaf.meshes.length === 3, `leaf meshes (${leaf.meshes.length})`);
const flora = createFlora(S.limits);
ok(flora.meshes.length >= 7, `flora meshes (${flora.meshes.length})`);
ok(flora.tips.length > 4, `blade drip tips (${flora.tips.length})`);
const rain = createRain(S.limits, flora.tips);
ok(rain.meshes.length >= 2, `rain meshes (${rain.meshes.length})`);
const water = createWater(S.limits, flora.tips);
ok(water.meshes.length >= 5, `water meshes (${water.meshes.length})`);
ok(water.rivulets.paths.length >= 4, `rivulet paths (${water.rivulets.paths.length})`);
ok(water.dew.beads.length > 10, `dew beads (${water.dew.beads.length})`);
const creatures = createCreatures(flora.pavilion.center, water.dew);
ok(creatures.meshes.length > 10, `creature meshes (${creatures.meshes.length})`);
ok(creatures.ants.length === 9, `ant convoy (${creatures.ants.length})`);

console.log('[4] simulation ticks');
const camera = new THREE.PerspectiveCamera(58, 1.6, 0.05, 1600);
camera.position.set(-3, groundAt(-3, -34) + 1.6, -34);
camera.lookAt(2, 4, 30);
camera.updateMatrixWorld();

let ticks = 600; // ~10s of sim
let bad = 0;
for (let i = 0; i < ticks; i++){
  const raw = 1 / 60;
  updateStorm(raw);
  const sdt = raw * S.timeScale;
  U.uRawTime.value += raw;
  U.uTime.value += sdt;
  const t = U.uTime.value;
  sky.update(sdt, t);
  flora.update(sdt, t);
  rain.update(sdt, t, camera);
  water.update(sdt, t);
  creatures.update(sdt, t);
  // hammer the event bus the way impacts do
  if (i % 12 === 0){
    const x = (Math.random() - 0.5) * 40;
    const z = Math.random() * 60 - 20;
    bus.emit('impact', { x, z, y: groundAt(x, z), r: 1.2, amp: 0.7 });
    bus.emit('bead', { x, z, r: 0.2, y: groundAt(x, z) });
    bus.emit('breach', { x, z, vol: 3, r: 1.4 });
    bus.emit('dripFrom', { x: 30, y: 5, z: 40, r: 0.3 });
  }
  if (!Number.isFinite(camera.position.x)) bad++;
}
ok(bad === 0, `camera stable across ${ticks} ticks`);

// verify drops actually fell and crowns triggered (event counters)
let impacts = 0;
const off = bus.on('impact', () => impacts++);
for (let i = 0; i < 600; i++){
  updateStorm(1 / 60);
  const sdt = (1 / 60) * S.timeScale;
  U.uRawTime.value += 1 / 60;
  U.uTime.value += sdt;
  rain.update(sdt, U.uTime.value, camera);
  water.update(sdt, U.uTime.value);
}
ok(impacts > 10, `rain produced impacts during ticks (${impacts})`);

console.log('[5] storm curves');
let minR = 9, maxR = 0, sunMax = 0;
for (let p = 0; p <= 1.001; p += 0.01){
  const r = rateAt(p), s = sunAt(p);
  minR = Math.min(minR, r); maxR = Math.max(maxR, r); sunMax = Math.max(sunMax, s);
  if (!Number.isFinite(r) || r < 0) ok(false, `rate finite at ${p}`);
}
ok(maxR > 1.8 && minR < 0.1, `rate range ${minR.toFixed(2)}…${maxR.toFixed(2)}`);
ok(sunMax === 1, 'sun reaches full break');
ok(phaseLabel(0.1).includes('bombardment'), 'phase label');
ok(phaseLabel(0.6).includes('sparkle'), 'phase label break');

console.log('[6] quality switching');
setQuality('low');
ok(S.limits.drops < QUALITY.high.drops, 'low quality reduces drops');
for (let i = 0; i < 60; i++){
  updateStorm(1 / 60);
  const sdt = (1 / 60) * S.timeScale;
  U.uTime.value += sdt;
  rain.update(sdt, U.uTime.value, camera);
  water.update(sdt, U.uTime.value);
}
ok(true, 'low-quality ticks run');
setQuality('high');

console.log('[7] presets math (no DOM)');
// exercise preset pose functions indirectly through ground queries
const pav = flora.pavilion.center;
ok(Number.isFinite(groundAt(pav.x, pav.z)), 'pavilion ground finite');
const pd = water.puddle.state;
ok(Number.isFinite(pd.level) && pd.R > 5, `puddle alive (R=${pd.R.toFixed(1)})`);

console.log('[8] controls + presets with a DOM stub');
// --- minimal DOM stubs so controls/ui can be exercised headlessly
function stubEl(extra = {}){
  return Object.assign({
    addEventListener(){}, removeEventListener(){},
    classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
    dataset: {}, value: '0', innerHTML: '', textContent: '',
    blur(){}, focus(){}, style: {},
  }, extra);
}
const presetBtns = Array.from({ length: 7 }, (_, i) => stubEl({ dataset: { p: String(i) } }));
const qualBtns = ['high', 'medium', 'low'].map((q) => stubEl({ dataset: { q } }));
const elements = {
  phase: stubEl({ value: '100' }), phaseName: stubEl(), hint: stubEl(),
  tMacro: stubEl(), tNorm: stubEl(), tBugs: stubEl(), tPhoto: stubEl(),
  loading: stubEl(),
};
const docStub = {
  getElementById: (id) => elements[id] || stubEl(),
  querySelectorAll: (sel) => sel.includes('preset') ? presetBtns : qualBtns,
  addEventListener(){}, exitPointerLock(){}, pointerLockElement: null,
  body: stubEl(),
};
const winStub = { addEventListener(){} };
const canvasStub = { addEventListener(){}, requestPointerLock(){}, style: {} };
const prevDoc = globalThis.document, prevWin = globalThis.window;
globalThis.document = docStub;
globalThis.window = winStub;

const camera2 = new THREE.PerspectiveCamera(58, 1.6, 0.05, 1600);
camera2.position.set(-3, 4, -34);
let photo = false;
const controls = createControls(camera2, canvasStub, {
  dew: water.dew,
  rain,
  getPavilionCenter: () => flora.pavilion.center,
  getPuddle: () => water.puddle.state,
  setFocus: () => {},
  onPreset: () => {},
  onPhoto: () => { photo = !photo; },
});
const ui = initUI({ setPreset: (i) => controls.applyPreset(i), setQuality: () => {}, setPhoto: () => {} });

for (let p = 0; p < 7; p++){
  controls.applyPreset(p);
  for (let i = 0; i < 150; i++){
    updateStorm(1 / 60);
    const sdt = (1 / 60) * S.timeScale;
    U.uRawTime.value += 1 / 60;
    U.uTime.value += sdt;
    controls.update(sdt, U.uTime.value, 1 / 60);
    controls.autofocus(1 / 60);
    rain.update(sdt, U.uTime.value, camera2);
    water.update(sdt, U.uTime.value);
    ui.tick();
    if (!Number.isFinite(camera2.position.x) || !Number.isFinite(camera2.position.y)){
      ok(false, `preset ${p + 1} produced non-finite camera`);
      break;
    }
  }
  ok(Number.isFinite(camera2.position.x), `preset ${p + 1} (${controls.presetNames[p]}) runs clean`);
}
// free-walk for a bit
controls.state.mode = 'walk';
controls.state.keys.add('KeyW');
for (let i = 0; i < 120; i++){
  controls.update(1 / 60, U.uTime.value, 1 / 60);
}
ok(Number.isFinite(camera2.position.x), 'walking runs clean');
controls.state.keys.delete('KeyW');
// flight
controls.state.mode = 'fly';
controls.state.keys.add('Space');
for (let i = 0; i < 60; i++) controls.update(1 / 60, U.uTime.value, 1 / 60);
ok(Number.isFinite(camera2.position.y), 'flight runs clean');

globalThis.document = prevDoc;
globalThis.window = prevWin;

console.log('');
if (failures){
  console.error(`SMOKE FAILED: ${failures} check(s)`);
  process.exit(1);
}
console.log('SMOKE OK');
