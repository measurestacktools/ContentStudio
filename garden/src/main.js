// Rainstorm at one millimeter — bootstrap, loop, and wiring.
import {
  WebGLRenderer, Scene, FogExp2, PerspectiveCamera, DirectionalLight, HemisphereLight,
  AmbientLight, Vector3, Vector2, Color, NoToneMapping,
} from 'three';
import { U, S, QUALITY, updateStorm, setQuality, bus } from './state.js';
import { createSky } from './sky.js';
import { createLeaf, groundAt } from './leaf.js';
import { createFlora } from './flora.js';
import { createRain } from './rain.js';
import { createWater } from './water.js';
import { createCreatures } from './creatures.js';
import { Post } from './post.js';
import { createControls } from './controls.js';
import { initUI } from './ui.js';

function start(){
  const canvas = document.getElementById('c');
  const renderer = new WebGLRenderer({
    canvas, antialias: false, stencil: false, depth: true,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = NoToneMapping;          // graded manually in post
  renderer.setClearColor(0x0a140e, 1);
  if ('transmissionResolutionScale' in renderer) renderer.transmissionResolutionScale = 0.55;

  const scene = new Scene();
  scene.fog = new FogExp2(U.uFogColor.value.getHex(), U.uFogDensity.value);

  const camera = new PerspectiveCamera(58, 1, 0.05, 1600);
  camera.position.set(-3, 4, -34);

  // ---- light: bright pearl storm-light, warm sun breaking through
  const sun = new DirectionalLight(U.uSunColor.value, 2.6);
  scene.add(sun, sun.target);
  const hemi = new HemisphereLight(U.uSkyHorizon.value, new Color('#2c4a26'), 1.05);
  scene.add(hemi);
  const amb = new AmbientLight(new Color('#cfe0d4'), 0.35);
  scene.add(amb);

  // ---- world
  const sky = createSky();
  const leaf = createLeaf(S.limits);
  const flora = createFlora(S.limits);
  const rain = createRain(S.limits, flora.tips);
  const water = createWater(S.limits, flora.tips);
  const creatures = createCreatures(flora.pavilion.center, water.dew);

  for (const g of [sky, leaf, flora, rain, water, creatures]){
    for (const m of g.meshes) scene.add(m);
  }

  // ---- post + controls + ui
  const post = new Post(renderer, camera, scene);
  const controls = createControls(camera, canvas, {
    dew: water.dew,
    rain,
    getPavilionCenter: () => flora.pavilion.center,
    getPuddle: () => water.puddle.state,
    setFocus: (f) => post.setFocus(f),
    onPreset: (i) => uiRef && uiRef.syncPreset(i),
    onPhoto: () => togglePhoto(),
  });

  let uiRef = null;
  function togglePhoto(){
    S.photo = !S.photo;
    uiRef && uiRef.syncPhoto(S.photo);
    controls.clearManualFocus();
  }

  const ui = initUI({
    setPreset: (i) => controls.applyPreset(i),
    setQuality: (q) => {
      setQuality(q);
      post.setQuality();
      resize();
    },
    setPhoto: () => togglePhoto(),
    onPhase: () => {},
  });
  uiRef = ui;
  ui.syncPreset(0);

  // ---- resize
  let vw = 1, vh = 1, dpr = 1;
  function resize(){
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, S.limits.dpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(vw, vh, false);
    camera.aspect = vw / vh;
    camera.updateProjectionMatrix();
    post.setSize(vw, vh, dpr);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---- sun screen position (for the break flare)
  const sunScreen = new Vector2(-10, -10);
  const sunPoint = new Vector3();
  function updateSunScreen(){
    sunPoint.copy(camera.position).addScaledVector(U.uSunDir.value, 700);
    sunPoint.project(camera);
    if (sunPoint.z < 1){
      sunScreen.set(sunPoint.x * 0.5 + 0.5, sunPoint.y * 0.5 + 0.5);
    } else {
      sunScreen.set(-10, -10);
    }
  }

  // ---- boot pose
  controls.applyPreset(0, true);

  // ---- loop
  let last = performance.now();
  let started = false;
  const loading = document.getElementById('loading');

  function frame(now){
    requestAnimationFrame(frame);
    let rawDt = (now - last) / 1000;
    last = now;
    if (!(rawDt > 0)) rawDt = 0.016;
    rawDt = Math.min(rawDt, 0.05);

    // clocks: weather runs on wall time; the world runs dilated
    updateStorm(rawDt);
    const sdt = rawDt * S.timeScale;
    U.uRawTime.value += rawDt;
    U.uTime.value += sdt;
    const t = U.uTime.value;

    // the viewer moves at a responsive in-between rate
    const cdt = rawDt * Math.sqrt(S.timeScale);
    controls.update(cdt, t, rawDt);
    controls.autofocus(rawDt);

    // world systems
    sky.update(sdt, t);
    flora.update(sdt, t);
    rain.update(sdt, t, camera);
    water.update(sdt, t);
    if (S.creaturesOn){
      creatures.update(sdt, t);
    } else {
      U.uBeeStr.value = 0;
      for (const m of creatures.meshes) m.visible = false;
    }
    if (S.creaturesOn){
      for (const m of creatures.meshes) m.visible = true;
    }

    // camera → shared uniforms
    U.uCamPos.value.copy(camera.position);
    sun.position.copy(camera.position).addScaledVector(U.uSunDir.value, 160);
    sun.target.position.copy(camera.position);
    sun.target.updateMatrixWorld();

    updateSunScreen();
    post.render(rawDt, sunScreen);
    ui.tick();

    if (!started){
      started = true;
      loading.classList.add('gone');
    }
  }
  requestAnimationFrame(frame);
}

if (typeof document !== 'undefined'){
  start();
}
