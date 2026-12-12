// Landed water as a set-piece: trembling dome-boulders that merge and roll, rivulet floods when
// vein ridges breach, the dew necklace of lenses, the advancing puddle-sea with ring systems,
// and the leaf-edge waterfall.
import {
  SphereGeometry, CircleGeometry, BufferGeometry, Float32BufferAttribute, InstancedMesh,
  MeshPhysicalMaterial, ShaderMaterial, Mesh, Matrix4, Quaternion, Vector3, Vector4, Color,
  DoubleSide, DynamicDrawUsage, TubeGeometry, CatmullRomCurve3,
} from 'three';
import { U, S, bus, QUALITY } from './state.js';
import { groundAt, leafBaseHeight, uOfZ, leafWidth, registerSurface, flexAt, FLEX_GLSL, soilHeight } from './leaf.js';
import { NOISE, FOG } from './glsl.js';

const _m = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3();

// ==================================================================== puddle sea
const PUDDLE_FRAG = /* glsl */ `
precision highp float;
${NOISE}
${FOG}
#define RINGS 16
uniform float uTime, uRainRate, uSunBreak, uSunLine, uLevel;
uniform vec3 uSunDir, uSunColor, uSkyHorizon, uSkyTop, uCamPos;
uniform vec4 uRings[RINGS];
varying vec3 vW; varying vec2 vUv;
float ringH(vec2 p, out vec2 grad){
  float h = 0.0; grad = vec2(0.0);
  for (int i = 0; i < RINGS; i++){
    vec4 rg = uRings[i];
    if (rg.w <= 0.001) continue;
    float age = uTime - rg.z;
    if (age < 0.0 || age > 4.0) continue;
    vec2 d = p - rg.xy;
    float dist = length(d) + 1e-4;
    float front = 9.0 * age;
    float x = dist - front;
    float width = 1.6 + 2.6 * age;
    float env = exp(-x * x / (width * width)) * exp(-age * 1.1);
    float k = 2.4;
    float ph = k * x;
    float wave = cos(ph) * env * rg.w;
    float dwave = -sin(ph) * k * env * rg.w;
    h += wave;
    grad += dwave * (d / dist);
  }
  return h;
}
void main(){
  vec2 p = vW.xz;
  vec2 grad;
  float h = ringH(p, grad);

  // rain chop — overlapping micro ring systems hammered into the surface
  float chopAmp = 0.05 + uRainRate * 0.14;
  float c1 = fbm(p * 1.4 + vec2(uTime * 1.7, -uTime * 1.3));
  float c2 = fbm(p * 3.1 - vec2(uTime * 2.3, uTime * 1.9));
  h += (c1 - 0.5) * chopAmp + (c2 - 0.5) * chopAmp * 0.6;
  vec2 chopG = vec2(
    fbm(p * 1.4 + vec2(uTime * 1.7, -uTime * 1.3) + vec2(0.12, 0.0)) - c1,
    fbm(p * 1.4 + vec2(uTime * 1.7, -uTime * 1.3) + vec2(0.0, 0.12)) - c1
  ) * chopAmp * 5.0;

  vec3 N = normalize(vec3(-(grad.x + chopG.x), 1.6, -(grad.y + chopG.y)));
  vec3 V = normalize(uCamPos - vW);
  vec3 L = normalize(uSunDir);

  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  vec3 R = reflect(-V, N);

  // reflected world: pearl sky above, garden green at the grazing band
  vec3 sky = mix(uSkyHorizon, uSkyTop, clamp(R.y * 1.4, 0.0, 1.0));
  sky = mix(sky, vec3(0.10, 0.30, 0.13), smoothstep(0.32, 0.0, abs(R.y)) * 0.55);
  float sunSpec = pow(max(dot(R, L), 0.0), 420.0) * 5.0
                + pow(max(dot(R, L), 0.0), 60.0) * 0.7;

  vec3 deep = vec3(0.045, 0.075, 0.055);
  vec3 col = mix(deep, sky, 0.45 + 0.55 * fres);
  col += uSunColor * sunSpec * (0.6 + uRainRate * 0.8);

  // sunline sweeps across the sea and sets it on fire
  float ig = exp(-abs(vW.x - uSunLine) * 0.030) * uSunBreak;
  col += uSunColor * ig * (sunSpec * 4.0 + fres * 1.4 + 0.25);

  // sparkle dust during the break
  float sp = step(0.9985, hash12(floor(p * 9.0) + floor(uTime * 3.0)));
  col += uSunColor * sp * uSunBreak * 1.6;

  col = applyFog(col, length(vW - uCamPos));
  gl_FragColor = vec4(col, 0.96);
}
`;

function createPuddle(){
  const geo = new CircleGeometry(1, 110);
  geo.rotateX(-Math.PI / 2);
  const rings = [];
  for (let i = 0; i < 16; i++) rings.push(new Vector4(0, 0, -100, 0));
  let ringHead = 0;
  const mat = new ShaderMaterial({
    vertexShader: /* glsl */ `
      ${FOG}
      varying vec3 vW; varying vec2 vUv;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: PUDDLE_FRAG,
    uniforms: {
      uTime: U.uTime, uRainRate: U.uRainRate, uSunBreak: U.uSunBreak, uSunLine: U.uSunLine,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uSkyHorizon: U.uSkyHorizon,
      uSkyTop: U.uSkyTop, uCamPos: U.uCamPos,
      uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
      uRings: { value: rings }, uLevel: { value: 0 },
    },
    transparent: true, depthWrite: false, side: DoubleSide, fog: false,
  });
  const mesh = new Mesh(geo, mat);
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;

  const state = { R: 22, acc: 0, level: -1.0, cx: -58, cz: 8 };

  const surface = (x, z) => {
    const d = Math.hypot(x - state.cx, z - state.cz);
    if (d < state.R * 0.985) return state.level;
    return null;
  };
  registerSurface(surface);

  function pushRing(x, z, amp){
    const v = rings[ringHead];
    v.set(x, z, U.uTime.value, amp);
    ringHead = (ringHead + 1) % rings.length;
  }

  function update(dt){
    // accumulation: rain fills, afterstorm evaporates a little
    state.acc = Math.max(0, state.acc + (S.rate * 0.55 - 0.34) * dt);
    state.R = 20 + Math.min(state.acc, 42) * 0.75;
    state.level = -1.15 + Math.min(state.acc, 42) * 0.02;
    mesh.position.set(state.cx, state.level, state.cz);
    mesh.scale.set(state.R, 1, state.R);
    mat.uniforms.uLevel.value = state.level;
    U.uPuddleR.value = state.R;
  }

  return { mesh, state, pushRing, update, surface, cx: state.cx, cz: state.cz, get R(){ return state.R; } };
}

// ==================================================================== domes
function makeDomeMaterial(){
  const mat = new MeshPhysicalMaterial({
    color: new Color('#e9fbf6'), transmission: 1.0, roughness: 0.045,
    metalness: 0, ior: 1.33, thickness: 1.8, clearcoat: 0.5, clearcoatRoughness: 0.08,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.uniforms.uBeePos = U.uBeePos;
    sh.uniforms.uBeeStr = U.uBeeStr;
    sh.uniforms.uImpacts = U.uImpacts;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aTremor;
        attribute float aSeedD;
        uniform float uTime, uBeeStr;
        uniform vec3 uBeePos;
        uniform vec4 uImpacts[14];
        varying vec3 vWorldD;
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          // surface-tension tremble
          float tr = aTremor;
          transformed += normal * tr * 0.10 *
            sin(uTime * 26.0 + aSeedD * 51.0 + position.y * 7.0 + position.x * 5.0);
          transformed.y *= 1.0 - tr * 0.16;
        }
      `)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vWorldD = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        {
          // bumblebee downdraft flattens the domes beneath it
          float bd = distance(vWorldD, uBeePos);
          float flat_ = uBeeStr * smoothstep(54.0, 8.0, bd);
          if (flat_ > 0.001){
            vec4 wp4 = vec4(vWorldD, 1.0);
            // re-project flattened position: squash y, spread xz around instance root
            vec4 root4 = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            vec3 rel = wp4.xyz - root4.xyz;
            rel.y *= 1.0 - 0.78 * flat_;
            rel.xz *= 1.0 + 0.34 * flat_;
            vec4 mv = viewMatrix * vec4(root4.xyz + rel, 1.0);
            gl_Position = projectionMatrix * mv;
          }
        }
      `);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorldD;
      `);
  };
  return mat;
}

function createDomes(puddle){
  const N = QUALITY.high.domes;
  const geo = new SphereGeometry(1, 20, 14);
  const tremor = new Float32Array(N), seedD = new Float32Array(N);
  for (let i = 0; i < N; i++) seedD[i] = Math.random();
  geo.setAttribute('aTremor', new Float32BufferAttribute(tremor, 1));
  geo.setAttribute('aSeedD', new Float32BufferAttribute(seedD, 1));
  const mat = makeDomeMaterial();
  const mesh = new InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);

  const dx = new Float32Array(N), dz = new Float32Array(N), dr = new Float32Array(N);
  const dv = new Float32Array(N);          // volume ~ r^3
  const dtx = new Float32Array(N), dtz = new Float32Array(N);   // velocity
  const dtrem = new Float32Array(N), dage = new Float32Array(N);
  const dalive = new Uint8Array(N), dseed = new Float32Array(N);
  const dlast = new Float32Array(N);       // last vein phase for breach detection
  let seedCount = 0;

  function spawn(x, z, r){
    let alive = 0;
    for (let i = 0; i < N; i++) if (dalive[i]) alive++;
    if (alive >= S.limits.domes) return -1;
    for (let i = 0; i < N; i++){
      if (!dalive[i]){
        dalive[i] = 1;
        dx[i] = x; dz[i] = z;
        dr[i] = r; dv[i] = r * r * r;
        dtx[i] = 0; dtz[i] = 0;
        dtrem[i] = 0.5; dage[i] = 0;
        dseed[i] = Math.random();
        dlast[i] = veinPhase(x, z);
        return i;
      }
    }
    return -1;
  }
  function veinPhase(x, z){
    const u = uOfZ(z);
    if (u < 0 || u > 1) return 0;
    const W = leafWidth(u);
    if (W <= 0.01) return 0;
    const v = x / W;
    return u * 9.0 - Math.abs(v) * 1.35;
  }

  // seed a few domes across the leaf
  for (let k = 0; k < 26; k++){
    const z = -34 + Math.random() * 96;
    const u = uOfZ(z);
    const W = leafWidth(u);
    const x = (Math.random() * 2 - 1) * W * 0.9;
    if (Number.isNaN(leafBaseHeight(x, z))) continue;
    spawn(x, z, 0.22 + Math.random() * 0.55);
    seedCount++;
  }

  function deposit(x, z, vol){
    // join nearest dome within reach, else open a new one
    let best = -1, bd = 1e9;
    for (let i = 0; i < N; i++){
      if (!dalive[i]) continue;
      const d = Math.hypot(dx[i] - x, dz[i] - z);
      if (d < dr[i] + 1.6 && d < bd){ bd = d; best = i; }
    }
    if (best >= 0){
      dv[best] += vol;
      dr[best] = Math.cbrt(dv[best]);
      dtrem[best] = Math.min(1, dtrem[best] + 0.55);
    } else {
      spawn(x, z, Math.min(1.6, Math.cbrt(vol) * 1.35));
    }
  }

  bus.on('impact', (e) => {
    deposit(e.x, e.z, Math.pow(e.r, 3) * 0.34);
  });
  bus.on('bead', (e) => {
    if (Math.random() < 0.55) deposit(e.x, e.z, Math.pow(e.r, 3) * 1.6);
    if (beadPool.length) tryDropBead(e.x, e.z, e.r);
  });

  // ---- bead pool (surface beads for domes to swallow)
  const beadPool = [];
  const BEAD_N = 70;
  const beadGeo = new SphereGeometry(1, 12, 9);
  const beadMat = new MeshPhysicalMaterial({
    color: new Color('#e7fbf5'), transmission: 0.96, roughness: 0.05,
    ior: 1.33, thickness: 0.6, metalness: 0,
  });
  const beadMesh = new InstancedMesh(beadGeo, beadMat, BEAD_N);
  beadMesh.frustumCulled = false;
  beadMesh.instanceMatrix.setUsage(DynamicDrawUsage);
  for (let i = 0; i < BEAD_N; i++){
    beadPool.push({ x: 0, z: 0, r: 0, alive: 0, shake: 0, ph: Math.random() * 6.28 });
  }
  function fillBead(x, z, r){
    for (const b of beadPool){
      if (!b.alive){
        b.alive = 1; b.x = x; b.z = z; b.r = r; b.shake = 0.4;
        return true;
      }
    }
    return false;
  }
  function tryDropBead(x, z, r){
    // splash beads become surface beads on the leaf
    if (!Number.isNaN(leafBaseHeight(x, z))) fillBead(x, z, Math.max(0.10, r));
  }
  // pre-fill some beads so the thesis shot always has targets
  for (let i = 0; i < 34; i++){
    const z = -34 + Math.random() * 96;
    const u = uOfZ(z);
    const W = leafWidth(u);
    const x = (Math.random() * 2 - 1) * W * 0.92;
    if (!Number.isNaN(leafBaseHeight(x, z))) fillBead(x, z, 0.12 + Math.random() * 0.3);
  }
  bus.on('impact', (e) => {
    for (const b of beadPool){
      if (!b.alive) continue;
      const d = Math.hypot(b.x - e.x, b.z - e.z);
      if (d < 6) b.shake = Math.min(1, b.shake + 0.7 * (1 - d / 6));
    }
  });

  const breathers = { pairChecks: 0 };

  function update(dt){
    const e = 0.9;
    const cam = U.uCamPos.value;
    let anyAlive = 0;
    for (let i = 0; i < N; i++){
      if (!dalive[i]){ continue; }
      anyAlive++;
      dage[i] += dt;
      dtrem[i] *= Math.exp(-2.6 * dt);

      // creep downslope
      const hL = groundAt(dx[i] - e, dz[i]), hR = groundAt(dx[i] + e, dz[i]);
      const hD = groundAt(dx[i], dz[i] - e), hU = groundAt(dx[i], dz[i] + e);
      const gx = (hR - hL) / (2 * e), gz = (hU - hD) / (2 * e);
      const slope = Math.hypot(gx, gz);
      const pull = Math.min(slope, 1.4) * (4.5 + dr[i] * 7.0);
      if (slope > 1e-4){
        dtx[i] += (-gx / slope) * pull * dt;
        dtz[i] += (-gz / slope) * pull * dt;
      }
      // friction + gentle spread
      const fr = Math.exp(-2.4 * dt);
      dtx[i] *= fr; dtz[i] *= fr;
      const sp = Math.hypot(dtx[i], dtz[i]);
      const maxSp = 5 + dr[i] * 4;
      if (sp > maxSp){ dtx[i] *= maxSp / sp; dtz[i] *= maxSp / sp; }

      const nx = dx[i] + dtx[i] * dt, nz = dz[i] + dtz[i] * dt;

      // vein-ridge breach → rivulet flood
      const ph = veinPhase(nx, nz);
      if (dr[i] > 0.95 && slope > 0.30 && Math.floor(ph) !== Math.floor(dlast[i]) && sp > 1.2){
        dtrem[i] = 1;
        bus.emit('breach', { x: nx, z: nz, vol: dv[i], r: dr[i] });
        dtx[i] *= 0.3; dtz[i] *= 0.3;
      }
      dlast[i] = ph;

      // absorb beads it rolls over (the material thesis in one shot)
      for (const b of beadPool){
        if (!b.alive) continue;
        const d = Math.hypot(b.x - nx, b.z - nz);
        if (d < dr[i] + b.r * 0.8){
          b.alive = 0;
          dv[i] += Math.pow(b.r, 3) * 2.2;
          dr[i] = Math.cbrt(dv[i]);
          dtrem[i] = Math.min(1, dtrem[i] + 0.8);
        }
      }

      // swallow whole if it rolls into the puddle-sea
      const pd = Math.hypot(nx - puddle.cx, nz - puddle.cz);
      if (pd < puddle.R * 0.92){
        dalive[i] = 0;
        puddle.state.acc += dv[i] * 0.05;
        continue;
      }

      dx[i] = nx; dz[i] = nz;
      if (dr[i] > 3.4){ dv[i] = Math.pow(3.4, 3); dr[i] = 3.4; }  // cap size
    }

    // merges (every frame, cheap at these counts)
    for (let i = 0; i < N; i++){
      if (!dalive[i]) continue;
      for (let j = i + 1; j < N; j++){
        if (!dalive[j]) continue;
        const d = Math.hypot(dx[i] - dx[j], dz[i] - dz[j]);
        if (d < (dr[i] + dr[j]) * 0.68){
          const [a, b] = dr[i] >= dr[j] ? [i, j] : [j, i];
          dv[a] += dv[b] * 0.92;
          dr[a] = Math.cbrt(dv[a]);
          dalive[b] = 0;
          dtrem[a] = Math.min(1, dtrem[a] + 0.9);
        }
      }
    }

    // write matrices
    for (let i = 0; i < N; i++){
      if (!dalive[i]){
        _m.makeScale(0.0001, 0.0001, 0.0001); _m.setPosition(0, -1000, 0);
        mesh.setMatrixAt(i, _m);
        tremor[i] = 0;
        continue;
      }
      const r = dr[i];
      const h = groundAt(dx[i], dz[i]);
      const flat = 0.58 + 0.10 * Math.min(1, dtrem[i]);
      _p.set(dx[i], h + r * 0.34, dz[i]);
      _s.set(r, r * flat, r);
      _q.identity();
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m);
      tremor[i] = dtrem[i];
    }
    mesh.instanceMatrix.needsUpdate = true;
    geo.attributes.aTremor.needsUpdate = true;

    // beads on the surface
    for (let i = 0; i < BEAD_N; i++){
      const b = beadPool[i];
      if (!b.alive){
        _m.makeScale(0.0001, 0.0001, 0.0001); _m.setPosition(0, -1000, 0);
        beadMesh.setMatrixAt(i, _m);
        continue;
      }
      b.shake *= Math.exp(-3.0 * dt);
      const jit = Math.sin(U.uTime.value * 22 + b.ph) * b.shake * 0.10;
      const h = groundAt(b.x, b.z);
      _p.set(b.x, h + b.r * 0.42 + jit, b.z);
      _s.set(b.r, b.r * 0.86, b.r);
      _q.identity();
      _m.compose(_p, _q, _s);
      beadMesh.setMatrixAt(i, _m);
    }
    beadMesh.instanceMatrix.needsUpdate = true;
  }

  return { mesh, beadMesh, deposit, update, spawn };
}

// ==================================================================== rivulets
function buildRivuletPath(seedU, side){
  const pts = [];
  let u = seedU, v = side * (0.15 + Math.random() * 0.5);
  for (let s = 0; s < 70; s++){
    const W = leafWidth(u);
    const x = v * W, z = (u - 0.40) * 110;
    const h = leafBaseHeight(x, z);
    if (Number.isNaN(h)) break;
    pts.push(new Vector3(x, h, z));
    if (Math.abs(v) > 0.96 || u > 0.995) break;
    // downhill step in (u,v) space
    const e = 0.012;
    const hU = leafBaseHeight(v * leafWidth(u + e), (u + e - 0.40) * 110);
    const hV = leafBaseHeight(Math.min(0.999, v + e) * W, z);
    let du = Number.isNaN(hU) ? -0.3 : (hU - h) ;
    let dv = Number.isNaN(hV) ? 0 : (hV - h);
    // prefer heading outward & downward
    u += (-du * 0.6 + 0.010) * 0.9;
    v += Math.sign(v || 1) * (0.012 + Math.max(0, -dv) * 0.4);
    v = Math.max(-1.02, Math.min(1.02, v));
    u = Math.max(0.02, Math.min(1.005, u));
  }
  return pts;
}

function buildRivuletMesh(pts){
  if (pts.length < 6) return null;
  const verts = [], uvs = [], idx = [];
  let arc = 0;
  const arcs = [0];
  for (let i = 1; i < pts.length; i++){ arc += pts[i].distanceTo(pts[i - 1]); arcs.push(arc); }
  const total = arc || 1;
  const up = new Vector3(0, 1, 0), tan = new Vector3(), sideV = new Vector3();
  for (let i = 0; i < pts.length; i++){
    const p = pts[i];
    if (i < pts.length - 1) tan.subVectors(pts[i + 1], p); else tan.subVectors(p, pts[i - 1]);
    tan.y = 0; tan.normalize();
    sideV.crossVectors(tan, up).normalize();
    const w = 0.55 + 0.5 * Math.sin(Math.min(arcs[i] / total, 1) * Math.PI);
    const h = (leafBaseHeight(p.x, p.z) || 0) + 0.10;
    verts.push(p.x - sideV.x * w, h, p.z - sideV.z * w);
    verts.push(p.x + sideV.x * w, h, p.z + sideV.z * w);
    const t = arcs[i] / total;
    uvs.push(t, 0, t, 1);
  }
  for (let i = 0; i < pts.length - 1; i++){
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();

  const mat = new ShaderMaterial({
    vertexShader: /* glsl */ `
      ${FOG}
      ${FLEX_GLSL}
      uniform float uTime;
      varying vec3 vW; varying vec2 vUv;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        wp.y += flexAt(wp.xz, uTime);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${NOISE}
      ${FOG}
      uniform float uTime, uHead, uAmt, uSunBreak, uSunLine, uRainRate;
      uniform vec3 uSunDir, uSunColor, uCamPos;
      varying vec3 vW; varying vec2 vUv;
      void main(){
        float head = uHead;
        float vis = smoothstep(head, head - 0.06, vUv.x) * step(vUv.x, head + 0.001);
        if (vis < 0.01 || uAmt < 0.01) discard;
        // rushing water: scrolling ripple + foam veins
        float flow = fbm(vec2(vUv.x * 26.0 - uTime * 3.4, vUv.y * 5.0));
        float foam = smoothstep(0.62, 0.95, flow);
        float edge = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
        vec3 N = normalize(vec3((flow - 0.5) * 0.8, 1.4, (fbm(vec2(vUv.x * 18.0 - uTime * 3.0, vUv.y * 7.0 + 3.0)) - 0.5) * 0.8));
        vec3 V = normalize(uCamPos - vW);
        vec3 L = normalize(uSunDir);
        vec3 R = reflect(-V, N);
        float spec = pow(max(dot(R, L), 0.0), 90.0) * 2.2;
        float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.5);
        vec3 col = mix(vec3(0.35, 0.62, 0.55), vec3(0.85, 0.97, 0.94), fres * 0.8 + foam * 0.5);
        col += uSunColor * (spec + foam * 0.4);
        float ig = exp(-abs(vW.x - uSunLine) * 0.03) * uSunBreak;
        col += uSunColor * ig * (spec * 3.0 + 0.4);
        float a = (0.42 + fres * 0.5 + foam * 0.3) * edge * uAmt * vis;
        col = applyFog(col, length(vW - uCamPos));
        gl_FragColor = vec4(col, clamp(a, 0.0, 0.95));
      }`,
    uniforms: {
      uTime: U.uTime, uHead: { value: 0 }, uAmt: { value: 0 },
      uSunBreak: U.uSunBreak, uSunLine: U.uSunLine, uRainRate: U.uRainRate,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uCamPos: U.uCamPos,
      uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
      uImpacts: U.uImpacts,
    },
    transparent: true, depthWrite: false, side: DoubleSide, fog: false,
  });
  const mesh = new Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, mat, state: { head: 0, amt: 0, mode: 'idle', t: 0 } };
}

function createRivulets(){
  const paths = [];
  const defs = [
    [0.62, 1], [0.55, -1], [0.74, 1], [0.70, -1],
    [0.46, 1], [0.44, -1], [0.84, 1], [0.82, -1],
  ];
  for (const [u, side] of defs){
    const pts = buildRivuletPath(u, side);
    const r = buildRivuletMesh(pts);
    if (r) paths.push(r);
  }
  function trigger(x, z){
    let best = null, bd = 1e9;
    for (const p of paths){
      if (p.state.mode !== 'idle') continue;
      const a = p.mesh.geometry.attributes.position;
      const px = a.getX(0), pz = a.getZ(0);
      const d = Math.hypot(px - x, pz - z);
      if (d < bd){ bd = d; best = p; }
    }
    if (!best){
      for (const p of paths){ if (p.state.mode === 'idle'){ best = p; bd = 0; break; } }
    }
    if (best){
      best.state.mode = 'flow';
      best.state.t = 0;
      best.state.head = 0;
      best.state.amt = 1;
    }
  }
  bus.on('breach', (e) => trigger(e.x, e.z));

  function update(dt){
    // crescendo keeps the leaf flooding
    if (S.rate > 1.45 && Math.random() < dt * 0.55) trigger(0, 0);
    for (const p of paths){
      const st = p.state;
      if (st.mode === 'idle'){
        if (st.amt > 0){
          st.amt = Math.max(0, st.amt - dt * 0.5);
          if (st.amt === 0) st.head = 0;
        }
      } else if (st.mode === 'flow'){
        st.head += dt * 0.85;
        if (st.head >= 1){ st.head = 1; st.mode = 'drain'; st.t = 0; }
      } else if (st.mode === 'drain'){
        st.t += dt;
        if (st.t > 1.6){ st.mode = 'idle'; }
      }
      // waterfall roar extends flows during cloudburst
      const boost = S.waterfall > 0.8 ? 0.25 : 0;
      p.mat.uniforms.uHead.value = Math.min(1, st.head);
      p.mat.uniforms.uAmt.value = Math.min(1, st.amt + (st.mode !== 'idle' ? boost : 0));
      p.mesh.visible = p.mat.uniforms.uAmt.value > 0.01 && st.head > 0.001;
    }
  }
  return { paths, trigger, update };
}

// ==================================================================== dew necklace
function createDew(tips){
  // find two facing tips across the canyon (left tip vs right tip, closest pair)
  let left = null, right = null;
  let best = -1;
  for (let i = 0; i < tips.length; i++){
    for (let j = i + 1; j < tips.length; j++){
      let a = tips[i], b = tips[j];
      if (a.x > b.x){ const tmp = a; a = b; b = tmp; }   // a = left, b = right
      if (a.x > -12 || b.x < 12) continue;
      const d = Math.hypot(a.x - b.x, a.z - b.z) + Math.abs(a.y - b.y) * 1.5;
      if (d > 34 && d < 150 && (best < 0 || d < best)){ best = d; left = a; right = b; }
    }
  }
  if (!left || !right){
    // designed fallback spanning the canyon
    left = { x: -36, y: 66, z: 34 };
    right = { x: 34, y: 74, z: 52 };
  }
  const A = new Vector3(left.x, left.y, left.z);
  const B = new Vector3(right.x, right.y, right.z);
  const sag = Math.hypot(B.x - A.x, B.z - A.z) * 0.16;
  const pts = [];
  for (let i = 0; i <= 40; i++){
    const t = i / 40;
    const p = new Vector3().lerpVectors(A, B, t);
    p.y -= Math.sin(Math.PI * t) * sag;
    pts.push(p);
  }
  const curve = new CatmullRomCurve3(pts);
  const line = new Mesh(
    new TubeGeometry(curve, 60, 0.055, 5, false),
    new MeshPhysicalMaterial({ color: new Color('#cfd8d2'), roughness: 0.4, metalness: 0.1 })
  );
  line.frustumCulled = false;

  const N = QUALITY.high.dew;
  const geo = new SphereGeometry(1, 18, 14);
  const mat = new MeshPhysicalMaterial({
    color: new Color('#e9fdf8'), transmission: 1.0, roughness: 0.03,
    ior: 1.34, thickness: 1.2, metalness: 0,
  });
  const mesh = new InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);

  const beads = [];
  for (let i = 0; i < N; i++){
    const t = (i + 0.5) / N;
    beads.push({
      t: Math.min(0.985, Math.max(0.015, t + (Math.random() - 0.5) * 0.03)),
      r: 0.16 + Math.pow(Math.random(), 1.6) * 0.85,
      ph: Math.random() * 6.28,
      shake: 0,
      slide: 0,
    });
  }

  bus.on('impact', (e) => {
    // impacts ring the necklace
    for (const b of beads){
      const p = curve.getPointAt(b.t);
      const d = Math.hypot(p.x - e.x, p.z - e.z);
      if (d < 26) b.shake = Math.min(1, b.shake + 0.8 * (1 - d / 26));
    }
  });

  const tmp = new Vector3();
  function update(dt, t){
    const wind = U.uWind.value;
    mesh.count = Math.min(N, S.limits.dew);
    for (let i = 0; i < mesh.count; i++){
      const b = beads[i];
      b.shake *= Math.exp(-2.2 * dt);
      // slow slide along the line during the drips
      if (S.drip > 0.4 && Math.random() < dt * 0.05) b.slide = 0.02 + Math.random() * 0.03;
      if (b.slide > 0){
        b.t += b.slide * dt;
        if (b.t > 0.97){ b.t = 0.97; b.slide = 0; }
      }
      curve.getPointAt(b.t, tmp);
      const sway = Math.sin(t * 0.8 + b.t * 5.0) * (0.35 + wind.x * 0.5) * Math.sin(Math.PI * b.t);
      const shk = Math.sin(t * 19 + b.ph) * b.shake * 0.5;
      _p.set(tmp.x + sway * 0.4, tmp.y - b.r * 0.72 + shk, tmp.z + sway * 0.25);
      _s.set(b.r, b.r, b.r);
      _q.identity();
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  return { line, mesh, beads, curve, A, B, update };
}

// ==================================================================== waterfall
function createWaterfall(){
  // sheet pouring off the curled right edge near the tip
  const S_SEG = 26, F_SEG = 14;
  const verts = [], uvs = [], idx = [];
  const edgePts = [];
  for (let i = 0; i <= S_SEG; i++){
    const u = 0.72 + (i / S_SEG) * 0.26;
    edgePts.push(u);
  }
  const p0 = new Vector3(), p1 = new Vector3(), tangent = new Vector3();
  const sideV = new Vector3();
  for (let i = 0; i <= S_SEG; i++){
    const u = edgePts[i];
    const W = leafWidth(u);
    const ex = W * 0.985, ez = (u - 0.40) * 110;
    const ey = leafBaseHeight(ex, ez) + 0.12;
    // outward normal (horizontal) — right side points +x
    const u2 = Math.min(1, u + 0.02);
    p0.set(ex, ey, ez);
    p1.set(leafWidth(u2) * 0.985, 0, (u2 - 0.40) * 110);
    tangent.set(p1.x - p0.x, 0, p1.z - p0.z).normalize();
    sideV.set(tangent.z, 0, -tangent.x);
    if (sideV.x < 0) sideV.multiplyScalar(-1);
    for (let f = 0; f <= F_SEG; f++){
      const ff = f / F_SEG;
      const dist = ff * 7.5;
      const x = ex + sideV.x * dist;
      const z = ez + sideV.z * dist;
      const soil = groundAt(x, z);
      const y = ey + (soil - ey) * Math.pow(ff, 1.55) - Math.sin(ff * Math.PI) * 0.8;
      verts.push(x, y, z);
      uvs.push(i / S_SEG, ff);
    }
  }
  const row = F_SEG + 1;
  for (let i = 0; i < S_SEG; i++){
    for (let f = 0; f < F_SEG; f++){
      const a = i * row + f, b = a + row;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();

  const mat = new ShaderMaterial({
    vertexShader: /* glsl */ `
      ${FOG}
      ${FLEX_GLSL}
      uniform float uTime;
      varying vec3 vW; varying vec2 vUv;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        // the lip rides the flexing leaf; the falling sheet below does not
        wp.y += flexAt(wp.xz, uTime) * (1.0 - clamp(vUv.y * 2.2, 0.0, 1.0));
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${NOISE}
      ${FOG}
      uniform float uTime, uAmt, uSunBreak, uSunLine, uRainRate;
      uniform vec3 uSunDir, uSunColor, uCamPos;
      varying vec3 vW; varying vec2 vUv;
      void main(){
        if (uAmt < 0.02) discard;
        // vertical rushing streaks
        float speed = 2.6 + uAmt * 2.2;
        float streak = fbm(vec2(vUv.x * 30.0, vUv.y * 6.0 - uTime * speed));
        float rope = fbm(vec2(vUv.x * 60.0 + 7.0, vUv.y * 3.0 - uTime * speed * 0.8));
        float foamTop = smoothstep(0.22, 0.0, vUv.y);
        float foamBottom = smoothstep(0.78, 1.0, vUv.y);
        float foam = foamTop * 0.8 + foamBottom * 0.65 + smoothstep(0.68, 0.95, streak) * 0.5;
        vec3 N = normalize(vec3((streak - 0.5) * 1.1, 0.35, (rope - 0.5) * 0.7));
        vec3 V = normalize(uCamPos - vW);
        vec3 L = normalize(uSunDir);
        vec3 R = reflect(-V, N);
        float spec = pow(max(dot(R, L), 0.0), 80.0) * 2.4;
        float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.2);
        vec3 col = mix(vec3(0.5, 0.75, 0.7), vec3(0.9, 0.99, 0.97), fres + foam * 0.4);
        col += uSunColor * (spec + foam * 0.35);
        float ig = exp(-abs(vW.x - uSunLine) * 0.03) * uSunBreak;
        col += uSunColor * ig * (spec * 3.0 + 0.5);
        float a = (0.35 + fres * 0.5 + foam * 0.35) * uAmt;
        a *= smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x);
        col = applyFog(col, length(vW - uCamPos));
        gl_FragColor = vec4(col, clamp(a, 0.0, 0.96));
      }`,
    uniforms: {
      uTime: U.uTime, uAmt: { value: 0.3 }, uSunBreak: U.uSunBreak, uSunLine: U.uSunLine,
      uRainRate: U.uRainRate, uSunDir: U.uSunDir, uSunColor: U.uSunColor, uCamPos: U.uCamPos,
      uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
      uImpacts: U.uImpacts,
    },
    transparent: true, depthWrite: false, side: DoubleSide, fog: false,
  });
  const mesh = new Mesh(g, mat);
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;

  // lip points for afterstorm drips
  const lipTips = [];
  for (let i = 0; i < S_SEG; i += 3){
    const u = edgePts[i];
    const W = leafWidth(u);
    lipTips.push({ x: W * 0.985, y: leafBaseHeight(W * 0.985, (u - 0.40) * 110), z: (u - 0.40) * 110 });
  }

  let dripAcc = 0;
  function update(dt){
    mat.uniforms.uAmt.value = S.waterfall;
    mesh.visible = S.waterfall > 0.02;
    // roaring lip throws beads into the canyon
    if (S.waterfall > 0.5){
      dripAcc += dt * S.waterfall * 6.0;
      while (dripAcc >= 1){
        dripAcc -= 1;
        const tip = lipTips[(Math.random() * lipTips.length) | 0];
        if (tip) bus.emit('dripFrom', { x: tip.x + 2.2, y: tip.y - 0.5, z: tip.z, r: 0.18 + Math.random() * 0.35 });
      }
    }
  }
  return { mesh, update, lipTips };
}

// ==================================================================== assembly
export function createWater(limits, floraTips){
  const group = { meshes: [], update(){} };

  const puddle = createPuddle();
  group.meshes.push(puddle.mesh);
  group.puddle = puddle;

  const domes = createDomes(puddle);
  group.meshes.push(domes.mesh, domes.beadMesh);
  group.domes = domes;

  const rivulets = createRivulets();
  group.meshes.push(...rivulets.paths.map((p) => p.mesh));
  group.rivulets = rivulets;

  const dew = createDew(floraTips || []);
  group.meshes.push(dew.line, dew.mesh);
  group.dew = dew;

  const fall = createWaterfall();
  group.meshes.push(fall.mesh);
  group.waterfall = fall;

  // impact → puddle rings
  bus.on('impact', (e) => {
    const d = Math.hypot(e.x - puddle.cx, e.z - puddle.cz);
    if (d < puddle.R * 1.05) puddle.pushRing(e.x, e.z, 0.30 + e.r * 0.42);
  });
  bus.on('bead', (e) => {
    const d = Math.hypot(e.x - puddle.cx, e.z - puddle.cz);
    if (d < puddle.R) puddle.pushRing(e.x, e.z, 0.12);
  });

  group.update = (dt, t) => {
    puddle.update(dt);
    domes.update(dt);
    rivulets.update(dt);
    dew.update(dt, t);
    fall.update(dt);
  };
  return group;
}
