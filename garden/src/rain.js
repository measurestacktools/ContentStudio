// Water as the hero: instanced refractive falling drops (wobbling, backlit), impact detection,
// sculpted crown splashes, and ballistic splash droplets — all pooled, all dilated.
import {
  SphereGeometry, CylinderGeometry, InstancedMesh, InstancedBufferAttribute,
  MeshPhysicalMaterial, ShaderMaterial,
  Matrix4, Quaternion, Vector3, Color, DoubleSide, DynamicDrawUsage, Mesh,
} from 'three';
import { U, S, bus, QUALITY } from './state.js';
import { groundAt } from './leaf.js';
import { NOISE } from './glsl.js';

const G = 200;            // gravity (sim units/s²) — tuned for macro-dilated fall times
const SPAWN_Y = [70, 155];

// ------------------------------------------------------------------ drop material
function makeDropMaterial(){
  const mat = new MeshPhysicalMaterial({
    color: new Color('#eafcf7'),
    transmission: 1.0,
    roughness: 0.03,
    metalness: 0,
    ior: 1.33,
    thickness: 1.4,
    specularIntensity: 1.0,
    clearcoat: 0.4,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.0,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.uniforms.uSunDir = U.uSunDir;
    sh.uniforms.uSunColor = U.uSunColor;
    sh.uniforms.uCamPos = U.uCamPos;
    sh.uniforms.uSunBreak = U.uSunBreak;
    sh.uniforms.uSparkle = U.uSparkle;
    sh.uniforms.uSunLine = U.uSunLine;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aSeed;
        uniform float uTime;
        varying vec3 vWorldW;
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          // surface wobble — soft body alive under tension
          float w = sin(position.y * 5.0 + uTime * 8.0 + aSeed * 39.0) * 0.05
                  + sin(position.x * 7.0 - uTime * 6.5 + aSeed * 17.0) * 0.035;
          transformed += normal * w;
        }
      `)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vWorldW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      `);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime, uSunBreak, uSparkle, uSunLine;
        uniform vec3 uSunDir, uSunColor, uCamPos;
        varying vec3 vWorldW;
      `)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 Vw = normalize(uCamPos - vWorldW);
          float fres = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.0);
          float back = pow(clamp(dot(Vw, -uSunDir), 0.0, 1.0), 1.8);
          // a drop falling between eye and sun burns like a lamp
          vec3 glow = uSunColor * (0.10 + back * 1.55) * (fres * 1.35 + 0.30);
          // caustic heart: bright core when backlit
          glow += uSunColor * back * 0.55 * (1.0 - fres);
          // sunline ignition
          glow += uSunColor * exp(-abs(vWorldW.x - uSunLine) * 0.035) * uSparkle * (fres + 0.4) * 1.2;
          totalEmissiveRadiance += glow;
        }
      `);
  };
  return mat;
}

// ------------------------------------------------------------------ crown material + geometry
function makeCrownGeometry(){
  return new CylinderGeometry(1, 0.72, 1, 40, 14, true);
}

const CROWN_VERT = /* glsl */ `
uniform float uT, uSeed, uSize;
varying vec3 vW; varying vec3 vN; varying float vT; varying float vYn;
void main(){
  float t = clamp(uT, 0.0, 1.0);
  float yn = position.y + 0.5;                       // 0 base → 1 rim
  float a = atan(position.x, position.z);
  vec2 dir = length(position.xz) > 1e-4 ? normalize(position.xz) : vec2(0.0, 1.0);

  float finger  = pow(0.5 + 0.5 * sin(a * 9.0 + uSeed * 21.0), 2.0);
  float finger2 = pow(0.5 + 0.5 * sin(a * 15.0 - uSeed * 13.0), 3.0);
  float rim = smoothstep(0.45, 1.0, yn);

  // bloom: rise → flare → collapse
  float rise = smoothstep(0.0, 0.30, t);
  float H = uSize * (0.55 + 2.3 * rise) * (1.0 - smoothstep(0.5, 1.0, t) * 0.85);
  float R = uSize * (0.5 + 1.45 * smoothstep(0.0, 0.72, t));

  float wall = 1.0 + 0.38 * sin(yn * 3.14159) * (1.0 - 0.4 * t);
  float rr = R * mix(0.70, 1.06, yn) * wall;
  rr += rim * uSize * 0.55 * (0.25 + 0.75 * t) * (0.35 + 0.65 * finger);

  float spike = (finger * 0.85 + finger2 * 0.5) * rim * uSize * 1.15 * (1.0 - 0.55 * t);
  float yy = yn * H + spike;
  // rim folds down as the crown dies
  yy *= 1.0 - smoothstep(0.55, 1.0, t) * rim * 0.8;
  // slight outward lean of fingers
  vec3 p = vec3(dir.x * rr, yy, dir.y * rr);

  vec4 wp = modelMatrix * vec4(p, 1.0);
  vW = wp.xyz;
  vT = t;
  vYn = yn;
  vec3 n = normalize(vec3(dir.x * 1.0, 0.62 - yn * 0.45, dir.y));
  vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CROWN_FRAG = /* glsl */ `
precision highp float;
uniform float uT, uSeed, uSize, uSunBreak, uSparkle, uSunLine;
uniform vec3 uSunDir, uSunColor, uCamPos, uSkyHorizon;
varying vec3 vW; varying vec3 vN; varying float vT; varying float vYn;
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vW);
  vec3 L = normalize(uSunDir);

  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.1);
  float back = pow(clamp(dot(V, -L), 0.0, 1.0), 1.6);

  vec3 col = mix(vec3(0.78, 0.93, 0.97), uSunColor, 0.30);
  col *= 0.85 + 0.45 * vYn;
  col += uSunColor * (fres * 1.5 + back * 1.1);
  col += vec3(1.0) * pow(fres, 7.0) * 2.4;

  // sunline ignition across the splash
  float ig = exp(-abs(vW.x - uSunLine) * 0.035) * uSparkle;
  col += uSunColor * ig * (fres * 3.0 + 0.8);

  float alpha = (0.30 + fres * 0.72) * (1.0 - smoothstep(0.70, 1.0, vT));
  alpha *= smoothstep(0.0, 0.06, vT);
  // thin out as it collapses
  alpha *= mix(1.0, 0.55, smoothstep(0.5, 1.0, vT));
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

// ------------------------------------------------------------------ assembly
export function createRain(limits, dripTips){
  const group = { meshes: [], update(){} };

  // ---------------- falling drops
  const N = QUALITY.high.drops;
  const dropGeo = new SphereGeometry(1, 22, 16);
  const seeds = new Float32Array(N);
  for (let i = 0; i < N; i++) seeds[i] = Math.random();
  dropGeo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 1));
  const dropMat = makeDropMaterial();
  const drops = new InstancedMesh(dropGeo, dropMat, N);
  drops.frustumCulled = false;
  drops.instanceMatrix.setUsage(DynamicDrawUsage);

  const px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N);
  const vx = new Float32Array(N), vy = new Float32Array(N), vz = new Float32Array(N);
  const rr = new Float32Array(N), ph = new Float32Array(N);
  const dead = new Float32Array(N), hero = new Int8Array(N);

  /** How many drops are currently allowed to exist (storm density × quality). */
  function activeDrops(){
    const frac = Math.min(1, Math.max(0.03, S.rate / 0.9)) * (S.limits.drops / QUALITY.high.drops);
    return Math.max(24, Math.floor(N * frac));
  }

  const M = new Matrix4(), Q = new Quaternion(), P = new Vector3(), SC = new Vector3();
  const AX = new Vector3(1, 0.24, 0.1).normalize();

  const zone = { x: 0, z: 20, r: 0, on: false };
  const fwd = new Vector3(0, 0, 1);

  function pickSpawn(i, camPos, camDir){
    const roll = Math.random();
    let lx, lz, tx, tz;
    if (roll < 0.14 && camPos){
      // targeted strike a body-length ahead of the viewer
      const dist = 4 + Math.random() * 13;
      const side = (Math.random() - 0.5) * 6;
      tx = camPos.x + camDir.x * dist + camDir.z * side;
      tz = camPos.z + camDir.z * dist - camDir.x * side;
      lx = tx; lz = tz;
    } else if (zone.on && roll < 0.42){
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * zone.r;
      lx = zone.x + Math.cos(a) * d;
      lz = zone.z + Math.sin(a) * d;
      tx = lx; tz = lz;
    } else {
      lx = (Math.random() - 0.5) * 300;
      lz = -80 + Math.random() * 320;
      tx = lx; tz = lz;
    }
    const y = SPAWN_Y[0] + Math.random() * (SPAWN_Y[1] - SPAWN_Y[0]);
    // compensate wind drift so the drop lands near its target
    const fallT = 1.0;
    const w = U.uWind.value;
    px[i] = tx - w.x * 3.0 * fallT * 0.5;
    pz[i] = tz - w.y * 3.0 * fallT * 0.5;
    py[i] = y;
    vx[i] = w.x * 3.0 * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 2.0;
    vz[i] = w.y * 3.0 * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 2.0;
    vy[i] = -(18 + Math.random() * 26);
    rr[i] = Math.pow(Math.random(), 1.7) * 1.7 + 0.42;
    if (Math.random() < 0.06) rr[i] = 2.1 + Math.random() * 1.3;   // occasional giant
    ph[i] = Math.random() * 6.28;
    dead[i] = 0;
    hero[i] = 0;
  }

  function spawnHeroDrop(camPos, camDir){
    // find a dead slot or the farthest active drop
    const nD = activeDrops();
    let slot = -1;
    for (let i = 0; i < nD; i++) if (dead[i] > 0){ slot = i; break; }
    if (slot < 0){
      let best = -1, bd = -1;
      for (let i = 0; i < nD; i++){
        const d = (px[i] - camPos.x) ** 2 + (pz[i] - camPos.z) ** 2;
        if (d > bd){ bd = d; best = i; }
      }
      slot = best;
    }
    if (slot < 0) return -1;
    const dist = 9 + Math.random() * 5;
    const tx = camPos.x + camDir.x * dist;
    const tz = camPos.z + camDir.z * dist;
    const w = U.uWind.value;
    px[slot] = tx - w.x * 1.5;
    pz[slot] = tz - w.y * 1.5;
    py[slot] = Math.max(camPos.y + 46, 80);
    vx[slot] = w.x * 3.0; vz[slot] = w.y * 3.0;
    vy[slot] = -24;
    rr[slot] = 1.5 + Math.random() * 0.7;
    ph[slot] = 0;
    dead[slot] = 0;
    hero[slot] = 1;
    if (slot >= activeDrops()) hero[slot] = 0;
    return slot;
  }

  // ---------------- crown pool
  const NC = limits.crowns;
  const crownGeo = makeCrownGeometry();
  const crowns = [];
  for (let i = 0; i < NC; i++){
    const mat = new ShaderMaterial({
      vertexShader: CROWN_VERT, fragmentShader: CROWN_FRAG,
      uniforms: {
        uT: { value: 1 }, uSeed: { value: Math.random() }, uSize: { value: 1 },
        uSunBreak: U.uSunBreak, uSparkle: U.uSparkle, uSunLine: U.uSunLine,
        uSunDir: U.uSunDir, uSunColor: U.uSunColor, uCamPos: U.uCamPos,
        uSkyHorizon: U.uSkyHorizon,
      },
      transparent: true, depthWrite: false, side: DoubleSide, fog: false,
    });
    const mesh = new Mesh(crownGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 8;
    crowns.push({ mesh, mat, t: 1, dur: 1, live: false });
    group.meshes.push(mesh);
  }
  let crownIdx = 0;
  function triggerCrown(x, y, z, size){
    const c = crowns[crownIdx];
    crownIdx = (crownIdx + 1) % crowns.length;
    c.mesh.position.set(x, y - 0.12, z);
    c.mat.uniforms.uSeed.value = Math.random();
    c.mat.uniforms.uSize.value = size;
    c.t = 0;
    c.dur = 0.34 + size * 0.06;      // sim seconds — blooms readably at macro speed
    c.live = true;
    c.mesh.visible = true;
  }

  // ---------------- splash droplets
  const NS = limits.splash;
  const splashGeo = new SphereGeometry(1, 12, 9);
  const sSeeds = new Float32Array(NS);
  for (let i = 0; i < NS; i++) sSeeds[i] = Math.random();
  splashGeo.setAttribute('aSeed', new InstancedBufferAttribute(sSeeds, 1));
  const splashMat = makeDropMaterial();
  const splash = new InstancedMesh(splashGeo, splashMat, NS);
  splash.frustumCulled = false;
  splash.instanceMatrix.setUsage(DynamicDrawUsage);

  const sx = new Float32Array(NS), sy = new Float32Array(NS), sz = new Float32Array(NS);
  const svx = new Float32Array(NS), svy = new Float32Array(NS), svz = new Float32Array(NS);
  const sr = new Float32Array(NS), sl = new Float32Array(NS), sb = new Int8Array(NS);
  let splashHead = 0;

  function spawnSplash(x, y, z, dropR, count){
    const span = Math.min(NS, S.limits.splash);
    for (let k = 0; k < count; k++){
      const i = splashHead % span;
      splashHead = (splashHead + 1) % span;
      const a = Math.random() * Math.PI * 2;
      const sp = (2.5 + Math.random() * 7.5) * (0.55 + dropR * 0.45);
      sx[i] = x + Math.cos(a) * dropR * 0.5;
      sy[i] = y + dropR * 0.35;
      sz[i] = z + Math.sin(a) * dropR * 0.5;
      svx[i] = Math.cos(a) * sp;
      svz[i] = Math.sin(a) * sp;
      svy[i] = 3.5 + Math.random() * 9.5 * (0.6 + dropR * 0.35);
      sr[i] = 0.05 + Math.random() * Math.min(0.30, 0.08 + dropR * 0.13);
      sl[i] = 0.001;
      sb[i] = 0;
    }
  }

  // ---------------- drip release (afterstorm: beads from every tip)
  let dripAcc = 0;
  const tips = dripTips || [];

  // ---------------- hero tracking
  let heroSlot = -1;
  group.requestHero = (camPos, camDir) => { heroSlot = spawnHeroDrop(camPos, camDir); return heroSlot >= 0; };
  group.heroPos = () => {
    if (heroSlot >= 0 && dead[heroSlot] <= 0 && hero[heroSlot]){
      return P.set(px[heroSlot], py[heroSlot], pz[heroSlot]);
    }
    return null;
  };
  group.setZone = (x, z, r) => { if (r === null){ zone.on = false; } else { zone.on = true; zone.x = x; zone.z = z; zone.r = r; } };
  group.drops = drops;

  // water elsewhere (waterfall lip) can ask for a bead release
  bus.on('dripFrom', (e) => {
    for (let k = 0; k < 6; k++){
      const i = (Math.random() * activeDrops()) | 0;
      if (i >= 0 && dead[i] > 0){
        px[i] = e.x; py[i] = e.y; pz[i] = e.z;
        vx[i] = (Math.random() - 0.5) * 1.0;
        vz[i] = (Math.random() - 0.5) * 1.0;
        vy[i] = -0.4;
        rr[i] = e.r || 0.25;
        ph[i] = Math.random() * 6.28;
        dead[i] = 0;
        hero[i] = 0;
        break;
      }
    }
  });

  // ---------------- update
  const camDirTmp = new Vector3();
  group.update = (dt, t, camera) => {
    const w = U.uWind.value;
    const camPos = camera ? camera.position : null;
    if (camera) camDirTmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const nD = activeDrops();
    drops.count = nD;

    // --- fall & impacts
    for (let i = 0; i < nD; i++){
      if (dead[i] > 0){
        dead[i] -= dt;
        if (dead[i] <= 0) pickSpawn(i, camPos, camDirTmp);
        // park far away
        M.makeScale(0.0001, 0.0001, 0.0001);
        M.setPosition(0, -1000, 0);
        drops.setMatrixAt(i, M);
        continue;
      }
      vy[i] -= G * dt;
      if (vy[i] < -58) vy[i] = -58;
      // wind drift toward terminal
      vx[i] += (w.x * 3.4 - vx[i]) * dt * 1.1;
      vz[i] += (w.y * 3.4 - vz[i]) * dt * 1.1;
      px[i] += vx[i] * dt;
      py[i] += vy[i] * dt;
      pz[i] += vz[i] * dt;
      ph[i] += dt * (5.5 + rr[i] * 2.0);

      const h = groundAt(px[i], pz[i]);
      if (py[i] - rr[i] * 0.75 <= h){
        const r = rr[i];
        triggerCrown(px[i], h, pz[i], r * (2.6 + Math.random() * 1.0));
        const sc = Math.min(24, Math.round((5 + r * 7) * (S.limits.splash / 340)));
        spawnSplash(px[i], h, pz[i], r, sc);
        bus.emit('impact', {
          x: px[i], z: pz[i], y: h, r,
          amp: 0.30 + r * 0.5,
        });
        if (hero[i]){ hero[i] = 0; if (heroSlot === i) heroSlot = -1; }
        dead[i] = (0.15 + Math.random() * 0.9) / Math.max(S.rate, 0.05);
        continue;
      }
      if (py[i] < -40){ dead[i] = Math.random() * 0.5; continue; }

      // compose with squash-stretch + spin
      const stretch = 1.10 + 0.13 * Math.sin(ph[i]);
      const sq = 1.0 / Math.sqrt(stretch);
      Q.setFromAxisAngle(AX, ph[i] * 0.4);
      SC.set(r2(rr[i] * sq), r2(rr[i] * stretch), r2(rr[i] * sq));
      P.set(px[i], py[i], pz[i]);
      M.compose(P, Q, SC);
      drops.setMatrixAt(i, M);
    }
    drops.instanceMatrix.needsUpdate = true;

    // --- splashes (quality caps how many live instances we touch)
    const nS = Math.min(NS, S.limits.splash);
    splash.count = nS;
    for (let i = 0; i < nS; i++){
      if (sl[i] <= 0){
        M.makeScale(0.0001, 0.0001, 0.0001); M.setPosition(0, -1000, 0);
        splash.setMatrixAt(i, M);
        continue;
      }
      sl[i] += dt;
      if (sb[i] === 0){
        svy[i] -= G * dt;
        sx[i] += svx[i] * dt; sy[i] += svy[i] * dt; sz[i] += svz[i] * dt;
        const h = groundAt(sx[i], sz[i]);
        if (sy[i] - sr[i] <= h){
          // land: bounce once, then drink into the ground water
          if (Math.abs(svy[i]) > 6 && Math.random() < 0.5){
            svy[i] = Math.abs(svy[i]) * 0.32;
            svx[i] *= 0.5; svz[i] *= 0.5;
            sy[i] = h + sr[i];
          } else {
            sb[i] = 1;
            sy[i] = h + sr[i] * 0.4;
            bus.emit('bead', { x: sx[i], z: sz[i], r: sr[i], y: h });
          }
        }
      } else {
        // settle & sink
        sr[i] *= (1 - dt * 1.4);
        sy[i] -= dt * 0.08;
        if (sl[i] > 2.6 || sr[i] < 0.015){ sl[i] = 0; continue; }
      }
      Q.identity();
      SC.setScalar(Math.max(sr[i], 0.001));
      P.set(sx[i], sy[i], sz[i]);
      M.compose(P, Q, SC);
      splash.setMatrixAt(i, M);
    }
    splash.instanceMatrix.needsUpdate = true;

    // --- crowns
    for (const c of crowns){
      if (!c.live) continue;
      c.t += dt / c.dur;
      c.mat.uniforms.uT.value = c.t;
      if (c.t >= 1){ c.live = false; c.mesh.visible = false; }
    }

    // --- afterstorm drips from blades, tips, leaf edge
    if (S.drip > 0.02 && tips.length){
      dripAcc += dt * S.drip * (tips.length * 0.30);
      while (dripAcc >= 1){
        dripAcc -= 1;
        const tp = tips[(Math.random() * tips.length) | 0];
        if (!tp) continue;
        // reuse a dead slot inside the active window
        for (let k = 0; k < 8; k++){
          const i = (Math.random() * nD) | 0;
          if (dead[i] > 0){
            px[i] = tp.x; py[i] = tp.y; pz[i] = tp.z;
            vx[i] = (Math.random() - 0.5) * 1.2;
            vz[i] = (Math.random() - 0.5) * 1.2;
            vy[i] = -0.5;
            rr[i] = 0.16 + Math.random() * 0.3;
            ph[i] = Math.random() * 6.28;
            dead[i] = 0;
            hero[i] = 0;
            break;
          }
        }
      }
    }
  };

  function r2(v){ return v; }

  // initial fill — the bombardment is already in progress on frame one
  for (let i = 0; i < N; i++){
    dead[i] = Math.random() * 0.5;
    rr[i] = 0.5;
  }

  group.meshes.push(drops, splash);
  return group;
}
