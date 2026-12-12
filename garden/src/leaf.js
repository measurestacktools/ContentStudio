// The leaf plateau: parametric leaf terrain with vein ridges, cell shader, springy impact flex,
// trichome hairs with riding micro-dew, plus the shared height field (soil included) used by
// everything that stands, rolls or falls.
import {
  BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, DoubleSide,
  InstancedMesh, ConeGeometry, SphereGeometry, Matrix4, Quaternion, Vector3,
  MeshStandardMaterial, Object3D, Color,
} from 'three';
import { U, pushImpact, bus, S } from './state.js';
import { NOISE, FOG } from './glsl.js';

// ------------------------------------------------------------------ dimensions
export const L = 110;               // leaf length (units = mm/…, viewer eye ≈1.6)
const BASE_Z = -0.40 * L;           // z of leaf base (u=0)

export function leafWidth(u){
  const s = Math.sin(Math.PI * Math.min(Math.max(u, 0), 1));
  return 34 * (Math.pow(Math.max(s, 0), 0.72) * 0.94 + 0.06 * (1 - u));
}
export function uOfZ(z){ return z / L + 0.40; }

// ------------------------------------------------------------------ JS noise
function jhash12(x, y){
  let px = (x * 0.1031) % 1; if (px < 0) px += 1;
  let py = (y * 0.1030) % 1; if (py < 0) py += 1;
  let pz = (x * 0.0973) % 1; if (pz < 0) pz += 1;
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px = (px + d) % 1; py = (py + d) % 1; pz = (pz + d) % 1;
  return ((px + py) * pz) % 1;
}
function jnoise(x, y){
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = jhash12(ix, iy), b = jhash12(ix + 1, iy);
  const c = jhash12(ix, iy + 1), d = jhash12(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
export function jfbm(x, y){
  let v = 0, a = 0.5;
  for (let i = 0; i < 4; i++){ v += a * jnoise(x, y); x = x * 2.03 + 7.1; y = y * 2.11 + 3.7; a *= 0.5; }
  return v;
}

// ------------------------------------------------------------------ soil
const PUDDLE_BASIN = { x: -58, z: 8, r: 46, depth: 3.4 };
export function soilHeight(x, z){
  let h = 0.55 * jfbm(x * 0.045, z * 0.045) + 0.30 * jfbm(x * 0.16 + 9, z * 0.16) + 0.14 * jfbm(x * 0.5, z * 0.5 + 4);
  h -= 0.55;
  const dx = x - PUDDLE_BASIN.x, dz = z - PUDDLE_BASIN.z;
  const g = Math.exp(-(dx * dx + dz * dz) / (PUDDLE_BASIN.r * PUDDLE_BASIN.r));
  h -= PUDDLE_BASIN.depth * g;
  // rise toward the canyon walls
  const r = Math.hypot(x, z);
  h += Math.max(0, r - 150) * 0.05;
  return h;
}
export const puddleBasin = PUDDLE_BASIN;

// ------------------------------------------------------------------ static leaf height
export function leafBaseHeight(x, z){
  const u = uOfZ(z);
  if (u < 0 || u > 1) return NaN;
  const W = leafWidth(u);
  if (W <= 0.001 || Math.abs(x) > W) return NaN;
  const v = x / W;

  // gentle arch of the blade, tip drooping over the canyon
  let h = 0.85 + 1.5 * Math.sin(Math.PI * Math.min(u, 1)) - 0.4 * u;
  h -= smooth01(0.80, 1.0, u) * 3.0;

  // midrib ridge
  h += 1.18 * Math.exp(-v * v * 55) * (1 - 0.5 * u);

  // secondary veins sweeping toward the tip
  const q = u * 9.0 - Math.abs(v) * 1.35;
  const vr = Math.pow(1 - Math.abs(fract(q) - 0.5) * 2, 7);
  h += 0.34 * vr * (1 - Math.abs(v)) * (1 - smooth01(0.86, 1.0, u));

  // curled edges — stronger toward the tip (the waterfall lip)
  const edge = smooth01(0.55, 1.0, Math.abs(v));
  h += edge * edge * (1.1 + 3.4 * u);
  h += 0.35 * Math.sin(u * 21 + v * 4.0) * smooth01(0.7, 1.0, Math.abs(v));

  // broad undulation so it reads as landscape, not a plane
  h += 0.5 * (jfbm(x * 0.05 + 3, z * 0.05) - 0.5);
  return h;
}
function smooth01(a, b, x){ const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); }
function fract(x){ return x - Math.floor(x); }

// ------------------------------------------------------------------ flex (JS mirror of GLSL)
export function flexAt(x, z, t){
  const arr = U.uImpacts.value;
  let h = 0;
  for (let i = 0; i < arr.length; i++){
    const im = arr[i];
    if (im.w <= 0) continue;
    const d = t - im.z;
    if (d < 0 || d > 1.7) continue;
    const dx = x - im.x, dz = z - im.y;
    const r = Math.sqrt(dx * dx + dz * dz);
    const env = Math.exp(-d * 1.9);
    // near-field springy bow (down first)
    h -= im.w * 0.85 * Math.exp(-d * 2.4) * Math.exp(-(r * r) / (90 + 130 * d));
    // traveling ring rolling outward
    const ring = Math.cos(0.42 * r - 10.5 * d + Math.PI * 0.5);
    h += im.w * 0.5 * env * ring * Math.exp(-r * 0.02);
  }
  return h;
}

// ------------------------------------------------------------------ surfaces (puddle etc.)
const surfaces = [];
export function registerSurface(fn){ surfaces.push(fn); return fn; }

/** Full ground height: registered water surfaces → leaf (with flex) → soil. */
export function groundAt(x, z){
  for (let i = 0; i < surfaces.length; i++){
    const h = surfaces[i](x, z);
    if (h !== null && h !== undefined && !Number.isNaN(h)) return h;
  }
  const lh = leafBaseHeight(x, z);
  if (!Number.isNaN(lh)) return lh + flexAt(x, z, U.uTime.value);
  return soilHeight(x, z);
}
/** Leaf surface only (returns null off-leaf). */
export function leafAt(x, z){
  const lh = leafBaseHeight(x, z);
  if (Number.isNaN(lh)) return null;
  return lh + flexAt(x, z, U.uTime.value);
}

export function leafEdgePoint(u, side){
  const W = leafWidth(u);
  const x = side * W;
  const z = (u - 0.40) * L;
  const y = leafBaseHeight(x, z);
  return new Vector3(x, Number.isNaN(y) ? 0 : y, z);
}

// ------------------------------------------------------------------ GLSL flex
export const FLEX_GLSL = /* glsl */ `
uniform vec4 uImpacts[14];
float flexAt(vec2 p, float t){
  float h = 0.0;
  for (int i = 0; i < 14; i++){
    vec4 im = uImpacts[i];
    if (im.w <= 0.0) continue;
    float d = t - im.z;
    if (d < 0.0 || d > 1.7) continue;
    float r = length(p - im.xy);
    float env = exp(-d * 1.9);
    h -= im.w * 0.85 * exp(-d * 2.4) * exp(-(r * r) / (90.0 + 130.0 * d));
    float ring = cos(0.42 * r - 10.5 * d + 3.14159 * 0.5);
    h += im.w * 0.5 * env * ring * exp(-r * 0.02);
  }
  return h;
}
`;

// ------------------------------------------------------------------ leaf mesh
function buildLeafGeometry(){
  const NU = 190, NV = 150;
  const verts = [], uvs = [], idx = [];
  for (let i = 0; i <= NU; i++){
    const u = i / NU;
    const z = (u - 0.40) * L;
    const W = leafWidth(u);
    for (let j = 0; j <= NV; j++){
      const v = -1 + 2 * (j / NV);
      const x = v * W;
      let y = leafBaseHeight(x, z);
      if (Number.isNaN(y)) y = 0;
      verts.push(x, y, z);
      uvs.push(u, j / NV);
    }
  }
  const row = NV + 1;
  for (let i = 0; i < NU; i++){
    for (let j = 0; j < NV; j++){
      const a = i * row + j, b = a + row;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const LEAF_VERT = /* glsl */ `
${NOISE}
${FOG}
${FLEX_GLSL}
uniform float uTime;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vDist;
void main(){
  vUv = uv;
  vec3 p = position;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  float f = flexAt(wp.xz, uTime);
  wp.y += f;
  // perturb normal by the flex gradient
  float e = 0.75;
  float fx = flexAt(wp.xz + vec2(e, 0.0), uTime) - f;
  float fz = flexAt(wp.xz + vec2(0.0, e), uTime) - f;
  vec3 n = normalize(mat3(modelMatrix) * normal + vec3(-fx / e, 0.0, -fz / e));
  vWorld = wp.xyz;
  vNormal = n;
  vec4 mv = viewMatrix * wp;
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

const LEAF_FRAG = /* glsl */ `
precision highp float;
${NOISE}
${FOG}
uniform float uTime, uRainRate, uSunBreak, uSunLine, uSparkle;
uniform vec3 uSunDir, uSunColor, uSkyHorizon, uCamPos;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vDist;

void main(){
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uSunDir);

  float u = vUv.x;
  float v = vUv.y * 2.0 - 1.0;
  float av = abs(v);

  // ---- epidermal cells (worley) with relief
  vec2 cp = vWorld.xz * 1.55;
  vec3 w = worley(cp);
  float e = 0.14;
  float wx = worley(cp + vec2(e, 0.0)).x;
  float wy = worley(cp + vec2(0.0, e)).x;
  float cellH = w.x - 0.5 * (wx + wy - 2.0 * w.x) / e * 0.14;
  float wall = smoothstep(0.0, 0.10, w.y - w.x);          // 0 at cell walls
  vec3 T1 = normalize(vec3(1.0, 0.0, 0.0) - N * N.x);
  vec3 T2 = cross(N, T1);
  vec3 bumpN = normalize(N - (T1 * (wx - w.x) + T2 * (wy - w.x)) * 2.6);

  // ---- venation (crisp, fragment-level)
  float q = u * 9.0 - av * 1.35;
  float secondary = pow(1.0 - abs(fract(q) - 0.5) * 2.0, 9.0) * (1.0 - av);
  float midrib = exp(-v * v * 60.0);
  float vein = clamp(secondary * 0.9 + midrib * 1.2, 0.0, 1.0);
  float veinShadow = smoothstep(0.0, 0.35, vein) * 0.5;

  // ---- base color: saturated garden green, mottled
  float mottle = fbm(vWorld.xz * 0.35 + 17.0);
  float cells = fbm(vWorld.xz * 0.9);
  vec3 deep = vec3(0.045, 0.16, 0.055);
  vec3 lit  = vec3(0.16, 0.44, 0.13);
  vec3 col = mix(deep, lit, 0.35 + 0.5 * mottle + 0.25 * cells);
  col = mix(col, vec3(0.36, 0.55, 0.16), vein * 0.75);          // veins paler / yellower
  col *= 1.0 - veinShadow * 0.35;
  col *= 0.9 + 0.2 * wall;                                       // cell wall shading
  col = mix(col, col * vec3(0.85, 1.0, 0.9), 1.0 - wall * 0.4);

  // ---- lighting: pearl sky + warm sun + backlit translucency
  float ndl = dot(bumpN, L);
  float wrap = clamp((ndl + 0.45) / 1.45, 0.0, 1.0);
  vec3 skyAmb = mix(vec3(0.24, 0.34, 0.30), uSkyHorizon * 0.75, 0.5 + 0.5 * bumpN.y);
  vec3 lit1 = col * (skyAmb * 1.15 + uSunColor * wrap * 1.5);

  // sun shining through the blade — glowing green
  float back = pow(clamp(dot(V, -L), 0.0, 1.0), 2.2);
  vec3 trans = vec3(0.35, 0.85, 0.28) * back * (0.55 + 0.45 * (1.0 - vein)) * (0.5 + uSunColor.r * 0.5);
  lit1 += trans * (0.5 + uSunBreak * 1.1);

  // ---- wet specular: rain-slick highlights + per-cell glints
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(bumpN, H), 0.0), 120.0) * (0.5 + uRainRate * 1.3);
  float glint = pow(max(dot(N, H), 0.0), 30.0) * smoothstep(0.34, 0.02, w.x) * 0.8;
  vec3 water = uSunColor * (spec + glint);

  // traveling sunline ignites everything it crosses
  float ignite = exp(-abs(vWorld.x - uSunLine) * 0.035) * uSparkle;
  water += uSunColor * ignite * (spec * 3.0 + glint * 4.0 + 0.12);

  // grazing sheen
  float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  vec3 sheen = mix(uSkyHorizon, vec3(1.0), 0.4) * fres * (0.18 + uRainRate * 0.3 + uSunBreak * 0.35);

  vec3 outCol = lit1 + water + sheen;
  outCol = applyFog(outCol, vDist);
  gl_FragColor = vec4(outCol, 1.0);
}
`;

// ------------------------------------------------------------------ trichomes + riding dew
function buildHairs(count){
  const geo = new ConeGeometry(0.055, 1, 5, 1);
  geo.translate(0, 0.5, 0);
  const mat = new MeshStandardMaterial({
    color: new Color('#9fce8e'), roughness: 0.55, metalness: 0,
    emissive: new Color('#1c3a17'), transparent: false,
  });
  const uniforms = { uImpacts: U.uImpacts, uTime: U.uTime, uWind: U.uWind };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uImpacts = uniforms.uImpacts;
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uWind = uniforms.uWind;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec4 uImpacts[14]; uniform float uTime; uniform vec2 uWind;
        ${FLEX_GLSL.replace('uniform vec4 uImpacts[14];', '')}
      `)
      .replace('#include <project_vertex>', `#include <project_vertex>
        {
          vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec4 w0 = modelMatrix * iw;
          float flex = flexAt(w0.xz, uTime);
          float hf = position.y; // 0..1 along hair
          float sway = sin(uTime * 1.7 + w0.x * 0.6 + w0.z * 0.5) * 0.16
                     + uWind.x * 0.10 * hf * hf;
          mvPosition.x += sway * hf * hf * 1.4;
          mvPosition.z += sway * hf * hf * 0.6;
          mvPosition.y += (viewMatrix * vec4(0.0, flex, 0.0, 0.0)).y;
          gl_Position = projectionMatrix * mvPosition;
        }`);
  };
  const mesh = new InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const m = new Matrix4(), q = new Quaternion(), pos = new Vector3(), scl = new Vector3();
  const up = new Vector3(0, 1, 0), axis = new Vector3();
  const beads = [];
  let placed = 0, guard = 0;
  while (placed < count && guard++ < count * 40){
    const z = (Math.random() * 0.96 + 0.02 - 0.40) * L;
    const u = uOfZ(z);
    const W = leafWidth(u);
    const v = (Math.random() * 2 - 1) * 0.94;
    const x = v * W;
    const y = leafBaseHeight(x, z);
    if (Number.isNaN(y)) continue;
    const len = 1.0 + Math.random() * 1.7;
    // tilt outward + random lean
    axis.set(v * 0.55 + (Math.random() - 0.5) * 0.5, 1, (Math.random() - 0.5) * 0.7).normalize();
    q.setFromUnitVectors(up, axis);
    pos.set(x, y, z);
    scl.set(1 + Math.random() * 0.7, len, 1 + Math.random() * 0.7);
    m.compose(pos, q, scl);
    mesh.setMatrixAt(placed, m);
    if (Math.random() < 0.5) beads.push({ x, y, z, len, axis: axis.clone(), r: 0.10 + Math.random() * 0.16 });
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  return { mesh, beads };
}

function buildMicroBeads(beadList, flexUniforms){
  const geo = new SphereGeometry(1, 10, 8);
  const mat = new MeshStandardMaterial({
    color: new Color('#dff5ee'), roughness: 0.06, metalness: 0,
    transparent: true, opacity: 0.86, emissive: new Color('#20343a'),
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uImpacts = flexUniforms.uImpacts;
    sh.uniforms.uTime = flexUniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec4 uImpacts[14]; uniform float uTime;
        ${FLEX_GLSL.replace('uniform vec4 uImpacts[14];', '')}
      `)
      .replace('#include <project_vertex>', `#include <project_vertex>
        {
          vec4 w0 = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float flex = flexAt(w0.xz, uTime);
          mvPosition.y += (viewMatrix * vec4(0.0, flex, 0.0, 0.0)).y;
          gl_Position = projectionMatrix * mvPosition;
        }`);
  };
  const mesh = new InstancedMesh(geo, mat, Math.max(beadList.length, 1));
  const m = new Matrix4(), pos = new Vector3(), scl = new Vector3();
  for (let i = 0; i < beadList.length; i++){
    const b = beadList[i];
    pos.set(b.x + b.axis.x * b.len, b.y + b.axis.y * b.len, b.z + b.axis.z * b.len);
    scl.setScalar(b.r);
    m.compose(pos, new Quaternion(), scl);
    mesh.setMatrixAt(i, m);
  }
  mesh.count = beadList.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

// ------------------------------------------------------------------ assembly
export function createLeaf(limits){
  const group = { meshes: [], update(){} };

  const geo = buildLeafGeometry();
  const mat = new ShaderMaterial({
    vertexShader: LEAF_VERT, fragmentShader: LEAF_FRAG,
    uniforms: {
      uTime: U.uTime, uRainRate: U.uRainRate, uSunBreak: U.uSunBreak,
      uSunLine: U.uSunLine, uSparkle: U.uSparkle,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uSkyHorizon: U.uSkyHorizon,
      uCamPos: U.uCamPos, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity,
      uImpacts: U.uImpacts,
    },
    side: DoubleSide, fog: false,
  });
  const leaf = new Mesh(geo, mat);
  leaf.name = 'leaf';
  group.meshes.push(leaf);
  group.leaf = leaf;

  // trichomes + beads riding them
  const { mesh: hairs, beads } = buildHairs(limits.hairs);
  group.meshes.push(hairs);
  group.hairs = hairs;
  const micro = buildMicroBeads(beads, { uImpacts: U.uImpacts, uTime: U.uTime });
  group.meshes.push(micro);
  group.microBeads = micro;

  // drumming: nearby strikes bow the plateau — push into the shared ring on a throttle
  let lastPush = 0;
  bus.on('impact', (e) => {
    const now = U.uRawTime.value;
    if (now - lastPush < 0.05) return;
    lastPush = now;
    pushImpact(e.x, e.z, e.amp !== undefined ? e.amp : 0.5);
  });

  return group;
}
