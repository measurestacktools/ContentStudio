// The garden as epic terrain: soil + glistening grain boulders, the cliff pebble, the canyon of
// grass-blade towers, the furred stem rising to the poppy canopy, and the fallen-petal pavilion.
import {
  PlaneGeometry, SphereGeometry, BufferGeometry, Float32BufferAttribute, Mesh,
  ShaderMaterial, InstancedMesh, MeshStandardMaterial, DoubleSide, Color, Vector3,
  Matrix4, Quaternion, Object3D, CatmullRomCurve3, TubeGeometry, CircleGeometry,
  ConeGeometry, Euler,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, S } from './state.js';
import { NOISE, FOG } from './glsl.js';
import { soilHeight, groundAt, leafBaseHeight, uOfZ, leafWidth, jfbm, puddleBasin } from './leaf.js';

// ------------------------------------------------------------------ soil
const SOIL_VERT = /* glsl */ `
${FOG}
varying vec3 vWorld; varying vec3 vN; varying float vDist;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 mv = viewMatrix * wp;
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;
const SOIL_FRAG = /* glsl */ `
precision highp float;
${NOISE}
${FOG}
uniform float uTime, uRainRate, uSunBreak, uSunLine;
uniform vec3 uSunDir, uSunColor, uSkyHorizon, uCamPos;
varying vec3 vWorld; varying vec3 vN; varying float vDist;
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uSunDir);

  float n1 = fbm(vWorld.xz * 0.30);
  float n2 = fbm(vWorld.xz * 1.4 + 31.0);
  vec3 dark = vec3(0.10, 0.066, 0.042);
  vec3 mid  = vec3(0.24, 0.155, 0.088);
  vec3 col = mix(dark, mid, n1 * 0.8 + n2 * 0.3);
  col *= 0.85 + 0.3 * fbm(vWorld.xz * 5.0);

  float ndl = clamp((dot(N, L) + 0.5) / 1.5, 0.0, 1.0);
  vec3 outCol = col * (vec3(0.32, 0.36, 0.34) * 0.9 + uSunColor * ndl * 1.25);

  // rain-wet sheen + quartz sparkle
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 70.0) * (0.35 + uRainRate * 1.1);
  float spark = pow(max(dot(N, H), 0.0), 300.0) * step(0.985, hash12(floor(vWorld.xz * 7.0))) * 2.0;
  outCol += uSunColor * (spec + spark);

  float ignite = exp(-abs(vWorld.x - uSunLine) * 0.035) * uSunBreak;
  outCol += uSunColor * ignite * (spec * 3.0 + spark * 3.0);

  // rim of backlit dust
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  outCol += uSkyHorizon * fres * 0.12;

  outCol = applyFog(outCol, vDist);
  gl_FragColor = vec4(outCol, 1.0);
}
`;

function buildSoil(){
  const g = new PlaneGeometry(900, 900, 150, 150);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++){
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, soilHeight(x, z));
  }
  g.computeVertexNormals();
  const mat = new ShaderMaterial({
    vertexShader: SOIL_VERT, fragmentShader: SOIL_FRAG,
    uniforms: {
      uTime: U.uTime, uRainRate: U.uRainRate, uSunBreak: U.uSunBreak, uSunLine: U.uSunLine,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uSkyHorizon: U.uSkyHorizon,
      uCamPos: U.uCamPos, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
    },
    fog: false,
  });
  const m = new Mesh(g, mat);
  m.name = 'soil';
  return m;
}

// ------------------------------------------------------------------ grains (boulder field)
function buildGrains(count){
  const geo = new SphereGeometry(1, 10, 8);
  // roughen into grit
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++){
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = jfbm(x * 2.3 + 5, z * 2.3 + y * 1.7);
    const s = 0.78 + 0.42 * n;
    p.setXYZ(i, x * s, y * s * 0.86, z * s);
  }
  geo.computeVertexNormals();
  const mat = new MeshStandardMaterial({
    roughness: 0.28, metalness: 0.06, flatShading: false,
    emissive: new Color('#0b0704'),
  });
  const mesh = new InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const m = new Matrix4(), q = new Quaternion(), pos = new Vector3(), scl = new Vector3();
  const eu = new Euler();
  const col = new Color();
  const palette = [
    ['#8a6a3c', 0.35], ['#6b4a28', 0.3], ['#b99a63', 0.14],
    ['#d9d2c2', 0.1], ['#4a3623', 0.11],
  ];
  let placed = 0, guard = 0;
  while (placed < count && guard++ < count * 30){
    const a = Math.random() * Math.PI * 2;
    const r = 34 + Math.pow(Math.random(), 0.6) * 300;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    // keep the puddle basin and leaf footprint clearer
    const pd = Math.hypot(x - puddleBasin.x, z - puddleBasin.z);
    if (pd < puddleBasin.r * 0.72) continue;
    if (!Number.isNaN(leafBaseHeight(x, z)) && Math.random() < 0.85) continue;
    const y = soilHeight(x, z);
    const big = Math.random() < 0.12;
    const s = big ? 1.4 + Math.random() * 2.4 : 0.35 + Math.random() * 1.15;
    pos.set(x, y + s * 0.25, z);
    eu.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    q.setFromEuler(eu);
    scl.set(s * (0.8 + Math.random() * 0.5), s * (0.7 + Math.random() * 0.5), s * (0.8 + Math.random() * 0.5));
    m.compose(pos, q, scl);
    mesh.setMatrixAt(placed, m);
    let pick = Math.random(), acc = 0, hex = palette[0][0];
    for (const [h, wgt] of palette){ acc += wgt; if (pick <= acc){ hex = h; break; } }
    col.set(hex).multiplyScalar(0.75 + Math.random() * 0.5);
    mesh.setColorAt(placed, col);
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

// ------------------------------------------------------------------ cliff pebble
function buildPebble(){
  const geo = new SphereGeometry(11, 36, 26);
  const p = geo.attributes.position;
  const colAttr = new Float32Array(p.count * 3);
  const v = new Vector3();
  for (let i = 0; i < p.count; i++){
    v.fromBufferAttribute(p, i);
    const n = jfbm(v.x * 0.35 + 2, v.z * 0.35 + v.y * 0.3);
    const n2 = jfbm(v.x * 1.4, v.z * 1.4 + 8);
    v.multiplyScalar(0.82 + 0.30 * n + 0.08 * n2);
    p.setXYZ(i, v.x, v.y, v.z);
    // rain-streaked strata: darker bands running down
    const streak = 0.5 + 0.5 * Math.sin(v.x * 1.6 + n * 5.0 + v.y * 0.35);
    const band = Math.pow(streak, 2.4);
    const g = 0.30 + 0.34 * n2 - band * 0.22;
    colAttr[i * 3] = g * 0.92;
    colAttr[i * 3 + 1] = g * 0.94;
    colAttr[i * 3 + 2] = g;
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new Float32BufferAttribute(colAttr, 3));
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.05 });
  const m = new Mesh(geo, mat);
  const px = 54, pz = 46;
  m.position.set(px, soilHeight(px, pz) + 4.5, pz);
  m.rotation.set(0.2, 1.1, -0.12);
  m.scale.set(1.15, 0.9, 1.35);
  m.name = 'pebble';
  return m;
}

// ------------------------------------------------------------------ grass towers
const GRASS_VERT = /* glsl */ `
${FOG}
attribute float aPhase;
attribute float aHue;
uniform float uTime;
uniform vec2 uWind;
uniform vec3 uBeePos;
uniform float uBeeStr;
varying vec3 vWorld; varying vec3 vN; varying float vY; varying float vHue;
varying float vFold; varying float vDist; varying float vLean;
void main(){
  vY = position.y;
  vHue = aHue;
  vFold = position.x;

  mat3 im = mat3(instanceMatrix);
  vec3 iX = normalize(im[0]);
  vec3 iY = normalize(im[1]);
  vec3 sxv = im[0];
  float sx = length(sxv);

  vec4 root = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);

  // lean direction: wind + per-blade randomness, horizontal
  vec2 wd = uWind;
  float wl = max(length(wd), 0.001);
  vec2 wdir = wd / wl;
  float rand = sin(aPhase * 37.0) * 0.5;
  vec2 d2 = normalize(wdir + vec2(-wdir.y, wdir.x) * rand * 0.55);
  vec3 d = vec3(d2.x, 0.0, d2.y);

  // bee downdraft shoves blades away and flattens them
  vec3 fromBee = root.xyz - uBeePos;
  fromBee.y = 0.0;
  float bd = length(fromBee);
  float bpush = uBeeStr * smoothstep(52.0, 6.0, bd);
  if (bpush > 0.001){
    d = normalize(d + normalize(fromBee + vec3(0.001)) * bpush * 1.8);
  }

  float gust = sin(uTime * 1.25 + aPhase * 6.28) * 0.6 + sin(uTime * 2.9 + aPhase * 17.0) * 0.4;
  float windAmt = wl;
  float theta = 0.13
    + windAmt * (0.16 + 0.30 * fract(aPhase * 7.31))
    + gust * (0.07 + 0.16 * windAmt)
    + bpush * 0.62;

  float bladeLen = length(im[1]);
  float s = position.y * bladeLen;
  float phi = theta * position.y;

  vec3 P, T;
  if (phi < 0.002){
    P = iY * s;
    T = iY;
  } else {
    float R = s / phi;
    P = d * (R * (1.0 - cos(phi))) + iY * (R * sin(phi));
    T = iY * cos(phi) + d * sin(phi);
  }
  vec3 wdir3 = iX;
  vec3 N = normalize(cross(wdir3, T));

  vec3 wp = root.xyz + P + wdir3 * (position.x * sx) + N * (position.z * sx);
  vWorld = wp;
  vN = N;
  vLean = theta;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

const GRASS_FRAG = /* glsl */ `
precision highp float;
${NOISE}
${FOG}
uniform float uTime, uRainRate, uSunBreak, uSunLine;
uniform vec3 uSunDir, uSunColor, uSkyHorizon, uCamPos;
varying vec3 vWorld; varying vec3 vN; varying float vY; varying float vHue;
varying float vFold; varying float vDist; varying float vLean;
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uSunDir);

  // blade color: dark base → luminous tip, hue jitter
  vec3 base = vec3(0.035, 0.13, 0.05);
  vec3 tip  = vec3(0.34, 0.72, 0.26);
  vec3 col = mix(base, tip, smoothstep(0.0, 0.85, vY));
  col *= 0.85 + 0.35 * vHue;
  // center vein + translucent edges
  float vein = smoothstep(0.10, 0.0, abs(vFold));
  col *= 1.0 - vein * 0.28;
  float edge = smoothstep(0.34, 0.5, abs(vFold));
  col = mix(col, col * 1.5 + vec3(0.05, 0.1, 0.03), edge * 0.5);

  float ndl = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
  vec3 lit = col * (vec3(0.30, 0.40, 0.36) + uSunColor * ndl * 1.55);

  // backlit glow — sun through the blade
  float back = pow(clamp(dot(V, -L), 0.0, 1.0), 1.7);
  vec3 glow = vec3(0.45, 0.95, 0.30) * back * (0.45 + 0.65 * vY);
  lit += glow * (0.55 + uSunBreak * 1.35);

  // wet streak specular along the length
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 90.0) * (0.4 + uRainRate * 1.2);
  float ignite = exp(-abs(vWorld.x - uSunLine) * 0.035) * uSunBreak;
  lit += uSunColor * (spec + ignite * spec * 3.5);

  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.5);
  lit += uSkyHorizon * fres * (0.22 + uSunBreak * 0.25);

  lit = applyFog(lit, vDist);
  gl_FragColor = vec4(lit, 1.0);
}
`;

function buildGrass(count){
  // unit blade: 3 columns × 15 rows, width profile tapered, center fold raised
  const ROWS = 14;
  const verts = [], uvs = [], idx = [];
  for (let r = 0; r <= ROWS; r++){
    const y = r / ROWS;
    const w = Math.pow(1 - y, 0.72) * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(y * 1.9, 1)));
    const fold = 0.11 * Math.sin(Math.PI * Math.min(y * 1.4, 1)) * w;
    for (let c = 0; c < 3; c++){
      const xc = c - 1;                       // -1, 0, 1
      verts.push(xc * 0.5 * w, y, c === 1 ? fold : 0);
      uvs.push(c / 2, y);
    }
  }
  for (let r = 0; r < ROWS; r++){
    for (let c = 0; c < 2; c++){
      const a = r * 3 + c, b = a + 3;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);

  const mat = new ShaderMaterial({
    vertexShader: GRASS_VERT, fragmentShader: GRASS_FRAG,
    uniforms: {
      uTime: U.uTime, uWind: U.uWind, uBeePos: U.uBeePos, uBeeStr: U.uBeeStr,
      uRainRate: U.uRainRate, uSunBreak: U.uSunBreak, uSunLine: U.uSunLine,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uSkyHorizon: U.uSkyHorizon,
      uCamPos: U.uCamPos, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
    },
    side: DoubleSide, fog: false,
  });
  const mesh = new InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;

  const m = new Matrix4(), q = new Quaternion(), pos = new Vector3(), scl = new Vector3();
  const eu = new Euler();
  const tips = [];
  const phase = new Float32Array(count), hue = new Float32Array(count);

  const place = (x, z, h, w) => {
    const y = Number.isNaN(leafBaseHeight(x, z)) ? soilHeight(x, z) : leafBaseHeight(x, z) - 0.35;
    pos.set(x, y, z);
    eu.set((Math.random() - 0.5) * 0.14, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.14);
    q.setFromEuler(eu);
    scl.set(w, h, w);
    m.compose(pos, q, scl);
    return { x, y, z, h };
  };

  let i = 0;
  // canyon walls flanking the leaf, rising with distance
  const canyonN = Math.floor(count * 0.36);
  for (; i < canyonN; i++){
    const side = i % 2 === 0 ? -1 : 1;
    const z = -55 + Math.pow(Math.random(), 0.85) * 240;
    const gap = 33 + Math.max(0, z + 40) * 0.22;
    const x = side * (gap + Math.random() * 55 + jfbm(z * 0.03, side * 3) * 26);
    const h = 45 + Math.random() * 120 + Math.max(0, z) * 0.35;
    const d = place(x, z, h, 1.6 + Math.random() * 2.6);
    if (Math.random() < 0.14) tips.push(d);
  }
  // far ring — the silver horizon of towers
  const ringN = Math.floor(count * 0.44);
  const ringEnd = i + ringN;
  for (; i < ringEnd; i++){
    const a = Math.random() * Math.PI * 2;
    const r = 110 + Math.pow(Math.random(), 0.7) * 240;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 70 + Math.random() * 190;
    const d = place(x, z, h, 2.2 + Math.random() * 3.4);
    if (Math.random() < 0.1) tips.push(d);
  }
  // foreground framing + near-leaf sprouts
  for (; i < count; i++){
    const mode = Math.random();
    if (mode < 0.45){
      // tall framing blades near the camera
      const side = Math.random() < 0.5 ? -1 : 1;
      const x = side * (36 + Math.random() * 34);
      const z = -70 + Math.random() * 70;
      const d = place(x, z, 55 + Math.random() * 95, 2.0 + Math.random() * 2.4);
      if (Math.random() < 0.3) tips.push(d);
    } else {
      // short sprouts right at the leaf margin
      const z = -50 + Math.random() * 160;
      const u = uOfZ(z);
      const side = Math.random() < 0.5 ? -1 : 1;
      const W = leafWidth(u);
      const x = side * (W + 1 + Math.random() * 16);
      if (Number.isNaN(leafBaseHeight(x, z)) || Math.random() < 0.7){
        const d = place(x, z, 10 + Math.random() * 26, 1.0 + Math.random() * 1.4);
        if (Math.random() < 0.2) tips.push(d);
      } else i--;
    }
  }

  for (let k = 0; k < mesh.count; k++){
    phase[k] = Math.random();
    hue[k] = Math.random();
  }
  geo.setAttribute('aPhase', new Float32BufferAttribute(phase, 1));
  geo.setAttribute('aHue', new Float32BufferAttribute(hue, 1));
  mesh.instanceMatrix.needsUpdate = true;
  return { mesh, tips };
}

// ------------------------------------------------------------------ poppy canopy
function petalSector(radius, ang0, angSpan, cup, segR = 10, segA = 8){
  const g = new BufferGeometry();
  const verts = [], uvs = [], idx = [];
  for (let r = 0; r <= segR; r++){
    const s = r / segR;
    for (let a = 0; a <= segA; a++){
      const t = a / segA;                      // 0..1 across the sector
      const ang = ang0 + (t - 0.5) * angSpan * (0.55 + 0.45 * s);
      const rr = s * radius;
      const x = Math.sin(ang) * rr;
      const z = Math.cos(ang) * rr;
      // cupped silk: edges lift, outer lip droops
      const y = cup * (Math.pow(t - 0.5, 2) * 4.0) * s * radius * 0.30
              + Math.sin(s * Math.PI * 0.85) * radius * 0.16
              - Math.pow(s, 3.2) * radius * 0.22;
      verts.push(x, y, z);
      uvs.push(s, t);
    }
  }
  const row = segA + 1;
  for (let r = 0; r < segR; r++){
    for (let a = 0; a < segA; a++){
      const i0 = r * row + a, i1 = i0 + row;
      idx.push(i0, i1, i0 + 1, i1, i1 + 1, i0 + 1);
    }
  }
  g.setAttribute('position', new Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const POPPY_FRAG = /* glsl */ `
precision highp float;
${NOISE}
${FOG}
uniform float uTime, uSunBreak, uSunLine;
uniform vec3 uSunDir, uSunColor, uCamPos;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying float vDist;
void main(){
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uSunDir);

  float s = vUv.x, t = abs(vUv.y - 0.5) * 2.0;
  // stained-glass red: deep heart, luminous rim
  vec3 deep = vec3(0.42, 0.02, 0.05);
  vec3 hot  = vec3(0.95, 0.16, 0.12);
  vec3 col = mix(deep, hot, smoothstep(0.1, 1.0, s) * 0.7 + 0.3 * fbm(vUv * 6.0));

  // radial silk veins
  float vein = abs(fract(t * 14.0 + fbm(vUv * 3.0) * 0.7) - 0.5) * 2.0;
  col *= 0.82 + 0.30 * smoothstep(0.2, 0.9, vein);

  float ndl = clamp((dot(N, L) + 0.6) / 1.6, 0.0, 1.0);
  vec3 lit = col * (vec3(0.4, 0.22, 0.24) + uSunColor * ndl * 1.1);

  // sun through the petal — glowing red ceiling
  float back = pow(clamp(dot(V, -L), 0.0, 1.0), 1.4);
  lit += vec3(1.0, 0.14, 0.07) * back * (0.55 + uSunBreak * 1.9);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 40.0) * 0.8;
  float ignite = exp(-abs(vWorld.x - uSunLine) * 0.035) * uSunBreak;
  lit += uSunColor * (spec + ignite * 2.5);

  lit = applyFog(lit, vDist);
  gl_FragColor = vec4(lit, 1.0);
}
`;

function buildPoppy(){
  const group = [];
  const petals = [];
  for (let k = 0; k < 6; k++){
    const g = petalSector(30, (k / 6) * Math.PI * 2, (Math.PI * 2) / 6 * 1.25, 1.0);
    petals.push(g);
  }
  const merged = mergeGeometries(petals, false);
  const mat = new ShaderMaterial({
    vertexShader: /* glsl */ `
      ${FOG}
      uniform float uTime;
      varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying float vDist;
      void main(){
        vUv = uv;
        vec3 p = position;
        // silk ripple in the wind
        p.y += sin(uTime * 0.9 + position.x * 0.22 + position.z * 0.18) * 0.9
             * smoothstep(6.0, 28.0, length(position.xz));
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 mv = viewMatrix * wp;
        vDist = length(mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: POPPY_FRAG,
    uniforms: {
      uTime: U.uTime, uSunBreak: U.uSunBreak, uSunLine: U.uSunLine,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uCamPos: U.uCamPos,
      uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
    },
    side: DoubleSide, fog: false,
  });
  const canopy = new Mesh(merged, mat);

  // dark stamen heart
  const heart = new Mesh(
    new SphereGeometry(7, 18, 12),
    new MeshStandardMaterial({ color: new Color('#2a0d16'), roughness: 0.7 })
  );
  heart.scale.set(1, 0.55, 1);

  const pos = new Vector3(-56, 300, 84);
  const anchor = new Object3D();
  anchor.position.copy(pos);
  anchor.rotation.set(-0.35, 0.4, 0.14);
  anchor.add(canopy, heart);
  group.push(anchor);
  return { object: anchor, position: pos };
}

// ------------------------------------------------------------------ furred stem
function buildStem(tip){
  const base = new Vector3(-46, soilHeight(-46, 64), 64);
  const curve = new CatmullRomCurve3([
    base,
    new Vector3(-50, 90, 66),
    new Vector3(-44, 180, 74),
    new Vector3(-52, 250, 80),
    new Vector3(tip.x, tip.y + 6, tip.z),
  ]);
  const tube = new TubeGeometry(curve, 60, 2.6, 10, false);
  const mat = new MeshStandardMaterial({ color: new Color('#4f7a3a'), roughness: 0.6 });
  const mesh = new Mesh(tube, mat);

  // fur: bristles along the curve
  const N = 420;
  const bristle = new ConeGeometry(0.14, 1, 4);
  bristle.translate(0, 0.5, 0);
  const bmat = new MeshStandardMaterial({
    color: new Color('#cfe6b8'), roughness: 0.5, emissive: new Color('#18240f'),
  });
  const inst = new InstancedMesh(bristle, bmat, N);
  const m = new Matrix4(), q = new Quaternion(), p = new Vector3(), s = new Vector3();
  const up = new Vector3(0, 1, 0), dir = new Vector3(), tan = new Vector3(), nrm = new Vector3();
  for (let i = 0; i < N; i++){
    const t = i / N + Math.random() * 0.004;
    curve.getPointAt(Math.min(t, 1), p);
    curve.getTangentAt(Math.min(t, 1), tan);
    nrm.set(tan.z, 0, -tan.x).normalize();
    const ang = Math.random() * Math.PI * 2;
    dir.copy(nrm).multiplyScalar(Math.cos(ang)).addScaledVector(new Vector3(0, 1, 0), Math.sin(ang) * 0.55 + 0.35).normalize();
    q.setFromUnitVectors(up, dir);
    const len = 1.6 + Math.random() * 2.6;
    s.set(1, len, 1);
    m.compose(p.clone().addScaledVector(dir, 2.2), q, s);
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.frustumCulled = false;
  return { mesh, fuzz: inst, curve };
}

// ------------------------------------------------------------------ petal pavilion
function buildPavilion(){
  const SEG_L = 44, SEG_W = 22;
  const LEN = 34, WID = 20, ARCH = 8.5;
  const verts = [], uvs = [], idx = [];
  for (let i = 0; i <= SEG_L; i++){
    const t = i / SEG_L;
    const x = (t - 0.5) * LEN;
    for (let j = 0; j <= SEG_W; j++){
      const w = j / SEG_W * 2 - 1;
      const span = WID * (0.75 + 0.25 * Math.sin(Math.PI * t));
      const z = w * span * 0.5;
      // arched silk roof with drooping eaves + gentle twist
      let y = ARCH * Math.cos(w * Math.PI * 0.5);
      y += Math.sin(t * Math.PI) * 2.2;
      y -= Math.pow(Math.abs(w), 3) * 3.4;
      y += Math.sin(t * 9.0 + w * 3.0) * 0.35;
      verts.push(x, y, z);
      uvs.push(t, j / SEG_W);
    }
  }
  const row = SEG_W + 1;
  for (let i = 0; i < SEG_L; i++){
    for (let j = 0; j < SEG_W; j++){
      const a = i * row + j, b = a + row;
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
      varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying float vDist;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 mv = viewMatrix * wp;
        vDist = length(mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${NOISE}
      ${FOG}
      uniform float uTime, uSunBreak, uRainRate;
      uniform vec3 uSunDir, uSunColor, uSkyHorizon, uCamPos;
      varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying float vDist;
      void main(){
        vec3 N = normalize(vN);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(uCamPos - vWorld);
        vec3 L = normalize(uSunDir);
        float t = vUv.x, w = abs(vUv.y - 0.5) * 2.0;
        vec3 deep = vec3(0.55, 0.13, 0.24);
        vec3 pale = vec3(0.96, 0.62, 0.66);
        vec3 col = mix(deep, pale, smoothstep(0.0, 1.0, t) * 0.6 + 0.35 * (1.0 - w));
        col *= 0.9 + 0.18 * fbm(vUv * vec2(14.0, 6.0));
        float ndl = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
        vec3 lit = col * (vec3(0.36, 0.3, 0.33) + uSunColor * ndl * 1.15);
        float back = pow(clamp(dot(V, -L), 0.0, 1.0), 1.6);
        lit += vec3(1.0, 0.5, 0.55) * back * (0.35 + uSunBreak * 0.85);
        // satin sheen running across the silk
        vec3 H = normalize(L + V);
        float sheen = pow(max(dot(N, H), 0.0), 22.0) * (0.5 + uRainRate * 0.6);
        lit += uSunColor * sheen * 0.8;
        lit = applyFog(lit, vDist);
        gl_FragColor = vec4(lit, 1.0);
      }`,
    uniforms: {
      uTime: U.uTime, uSunBreak: U.uSunBreak, uRainRate: U.uRainRate,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uSkyHorizon: U.uSkyHorizon,
      uCamPos: U.uCamPos, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
    },
    side: DoubleSide, fog: false,
  });
  const mesh = new Mesh(g, mat);
  const px = 40, pz = -8;
  mesh.position.set(px, soilHeight(px, pz) + 1.2, pz);
  mesh.rotation.y = -0.5;
  mesh.name = 'pavilion';
  return { mesh, center: new Vector3(px, soilHeight(px, pz) + 1.2, pz) };
}

// ------------------------------------------------------------------ assembly
export function createFlora(limits){
  const group = { meshes: [], tips: [], update(){} };

  const soil = buildSoil();
  group.meshes.push(soil); group.soil = soil;

  const grains = buildGrains(limits.grains);
  group.meshes.push(grains); group.grains = grains;

  const pebble = buildPebble();
  group.meshes.push(pebble); group.pebble = pebble;

  const { mesh: grass, tips } = buildGrass(limits.blades);
  group.meshes.push(grass); group.grass = grass; group.tips = tips;

  const poppy = buildPoppy();
  group.meshes.push(poppy.object); group.poppy = poppy;

  const stem = buildStem(poppy.position);
  group.meshes.push(stem.mesh, stem.fuzz); group.stem = stem;

  const pavilion = buildPavilion();
  group.meshes.push(pavilion.mesh); group.pavilion = pavilion;

  group.update = (dt, t) => {
    // canopy sways with the storm
    poppy.object.rotation.z = 0.14 + Math.sin(t * 0.35) * (0.02 + 0.05 * U.uWind.value.x);
    poppy.object.rotation.x = -0.35 + Math.sin(t * 0.27 + 1.7) * 0.02;
  };

  return group;
}
