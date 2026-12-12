// Macro wildlife: the furred airship bee, the ant convoy under the petal, the snail barge on the
// leaf edge, the jeweled ladybird, the comic springtail, and the spider on its bead-strung line.
import {
  SphereGeometry, CapsuleGeometry, CylinderGeometry, PlaneGeometry, CircleGeometry,
  BufferGeometry, Float32BufferAttribute, Mesh, Group, ShaderMaterial, MeshStandardMaterial,
  MeshPhysicalMaterial, InstancedMesh, Vector3, Quaternion, Color, DoubleSide,
  DynamicDrawUsage, AdditiveBlending, NormalBlending, Object3D, Euler,
} from 'three';
import { U, S, bus } from './state.js';
import { groundAt, leafBaseHeight, leafWidth } from './leaf.js';
import { NOISE } from './glsl.js';

const _v = new Vector3(), _v2 = new Vector3(), _q = new Quaternion(), _e = new Euler();

function std(color, opts = {}){
  return new MeshStandardMaterial(Object.assign({ color: new Color(color), roughness: 0.5, metalness: 0.05 }, opts));
}
function ellip(rx, ry, rz, mat, seg = 18){
  const m = new Mesh(new SphereGeometry(1, seg, Math.max(10, seg - 6)), mat);
  m.scale.set(rx, ry, rz);
  return m;
}
function limb(len, r, mat){
  const g = new CylinderGeometry(r * 0.7, r, len, 6);
  g.translate(0, -len / 2, 0);
  return new Mesh(g, mat);
}

// soft contact blob shadow
const BLOB_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uAmt;
void main(){
  float d = length(vUv - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.1, d) * uAmt;
  gl_FragColor = vec4(0.01, 0.03, 0.015, a * 0.5);
}
`;
function blobShadow(radius){
  const m = new Mesh(
    new CircleGeometry(1, 24),
    new ShaderMaterial({
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: BLOB_FRAG,
      uniforms: { uAmt: { value: 0.55 } },
      transparent: true, depthWrite: false, fog: false,
    })
  );
  m.rotation.x = -Math.PI / 2;
  m.scale.set(radius, radius, 1);
  m.renderOrder = 2;
  return m;
}

// ==================================================================== bee
const BEE_BODY_FRAG_HEAD = /* glsl */ `
  varying vec3 vBeePos; varying vec3 vBeeN;
`;
function makeBeeBodyMaterial(){
  const mat = new MeshStandardMaterial({ color: new Color('#e8b923'), roughness: 0.72, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSunDir = U.uSunDir;
    sh.uniforms.uSunColor = U.uSunColor;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n varying vec3 vBeeLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vBeeLocal = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBeeLocal;
        uniform vec3 uSunDir, uSunColor;
        ${NOISE}
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float z = vBeeLocal.z;                     // -1 head-ward … +1 tail-ward
          // thorax black, abdomen banded
          float thorax = smoothstep(0.15, -0.05, z);
          float band = step(0.5, fract((z + 0.15) * 2.1 + 0.25));
          vec3 yellow = vec3(0.93, 0.72, 0.10);
          vec3 black  = vec3(0.07, 0.055, 0.04);
          vec3 c = mix(mix(yellow, black, band), black, thorax);
          // mottled fur breakup
          c *= 0.85 + 0.3 * vnoise(vBeeLocal.xy * 9.0 + vBeeLocal.z * 5.0);
          diffuseColor.rgb = c;
        }
      `)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float rim = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.2);
          totalEmissiveRadiance += uSunColor * rim * 0.35;
        }
      `);
  };
  return mat;
}

function makeFurShellMaterial(uShell, seed){
  return new ShaderMaterial({
    vertexShader: /* glsl */ `
      uniform float uShell;
      varying vec3 vPos; varying vec3 vN; varying vec3 vWp;
      void main(){
        vPos = position;
        vN = normalize(normalMatrix * normal);
        vec3 p = position + normal * uShell;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${NOISE}
      uniform float uShell, uSeed, uSunBreak;
      uniform vec3 uSunDir, uSunColor, uCamPos;
      varying vec3 vPos; varying vec3 vN; varying vec3 vWp;
      void main(){
        float z = vPos.z;
        float thorax = smoothstep(0.15, -0.05, z);
        float band = step(0.5, fract((z + 0.15) * 2.1 + 0.25));
        vec3 yellow = vec3(0.95, 0.74, 0.12);
        vec3 black  = vec3(0.07, 0.055, 0.04);
        vec3 c = mix(mix(yellow, black, band), black, thorax);
        // fur strands
        float strands = hash12(floor(vPos.xy * 26.0 + vPos.z * 18.0 + uSeed));
        float a = step(uShell * 3.4, strands) * (1.0 - uShell * 2.2);
        if (a < 0.06) discard;
        // backlit fur halo
        vec3 V = normalize(uCamPos - vWp);
        float back = pow(clamp(dot(V, -uSunDir), 0.0, 1.0), 1.5);
        c += uSunColor * back * 0.5;
        float rim = pow(1.0 - clamp(dot(normalize(vN), V), 0.0, 1.0), 1.6);
        c += uSunColor * rim * (0.4 + uSunBreak * 0.5);
        gl_FragColor = vec4(c, a * 0.85);
      }`,
    uniforms: {
      uShell: { value: uShell }, uSeed: { value: seed },
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uCamPos: U.uCamPos,
      uSunBreak: U.uSunBreak,
    },
    transparent: true, depthWrite: false, side: DoubleSide, fog: false,
  });
}

function makeWingMaterial(){
  return new ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vWp;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${NOISE}
      uniform float uTime, uGhost;
      uniform vec3 uCamPos, uSunColor;
      varying vec2 vUv; varying vec3 vWp;
      void main(){
        vec2 p = vUv - vec2(0.15, 0.5);
        float len = length(p * vec2(1.0, 1.7));
        float shape = smoothstep(1.0, 0.55, len);
        if (shape < 0.02) discard;
        // membrane veins + iridescent shimmer
        float veins = 0.75 + 0.25 * sin(atan(p.y, p.x) * 22.0);
        float shimmer = 0.55 + 0.45 * sin(uTime * 30.0 + vWp.x * 0.4 + vWp.z * 0.3);
        vec3 col = mix(vec3(0.85, 0.93, 1.0), uSunColor, 0.4) * veins;
        col += vec3(0.4, 0.6, 0.9) * shimmer * 0.35;
        float a = shape * (0.30 + 0.35 * shimmer) * (1.0 - uGhost * 0.6);
        gl_FragColor = vec4(col, a);
      }`,
    uniforms: {
      uTime: U.uTime, uGhost: { value: 0 },
      uCamPos: U.uCamPos, uSunColor: U.uSunColor,
    },
    transparent: true, depthWrite: false, side: DoubleSide,
    blending: AdditiveBlending, fog: false,
  });
}

function buildBee(){
  const bee = new Group();
  const bodyMat = makeBeeBodyMaterial();
  const dark = std('#14100b', { roughness: 0.6 });

  const body = ellip(6.4, 6.0, 11.5, bodyMat, 24);
  body.position.z = 1.5;
  bee.add(body);

  const head = ellip(4.2, 4.0, 3.8, dark, 18);
  head.position.z = -10.5;
  bee.add(head);

  // fur shells on body + head
  const shells = [];
  const shellDefs = [
    { geo: body.geometry, off: 6.4, pos: body.position, scl: body.scale, seed: 3.1 },
    { geo: head.geometry, off: 4.2, pos: head.position, scl: head.scale, seed: 7.7 },
  ];
  for (const d of shellDefs){
    for (let s = 0; s < 3; s++){
      const sh = new Mesh(d.geo, makeFurShellMaterial(0.035 + s * 0.05, d.seed + s));
      sh.position.copy(d.pos);
      sh.scale.copy(d.scl);
      bee.add(sh);
      shells.push(sh);
    }
  }

  // eyes
  const eyeMat = std('#0b0d10', { roughness: 0.15, metalness: 0.3 });
  const eyeL = ellip(1.5, 1.9, 1.4, eyeMat, 12); eyeL.position.set(-2.6, 0.8, -12.2);
  const eyeR = eyeL.clone(); eyeR.position.x = 2.6;
  bee.add(eyeL, eyeR);

  // antennae
  const antennae = [];
  for (const s of [-1, 1]){
    const piv = new Object3D();
    piv.position.set(s * 1.4, 2.2, -13.2);
    const a1 = limb(3.4, 0.28, dark);
    a1.rotation.z = s * 0.5; a1.rotation.x = -0.7;
    const piv2 = new Object3D();
    piv2.position.set(s * 1.6, 1.4, -1.9);
    const a2 = limb(2.6, 0.2, dark);
    a2.rotation.x = -1.1;
    piv2.add(a2);
    piv.add(a1, piv2);
    bee.add(piv);
    antennae.push(piv);
  }

  // legs (tucked, slight dangle)
  const legs = [];
  for (let i = 0; i < 6; i++){
    const s = i < 3 ? -1 : 1;
    const k = i % 3;
    const piv = new Object3D();
    piv.position.set(s * 3.6, -2.6, -5 + k * 4.5);
    const up = limb(3.6, 0.34, dark);
    up.rotation.z = s * 1.15;
    const shin = limb(4.2, 0.26, dark);
    shin.position.set(s * 3.0, -1.6, 0);
    shin.rotation.z = s * -0.5;
    piv.add(up, shin);
    bee.add(piv);
    legs.push(piv);
  }

  // wings: fore + hind, plus motion ghosts
  const wingGeo = new PlaneGeometry(14, 7, 4, 2);
  wingGeo.translate(7, 0, 0);
  const wings = [];
  for (const s of [-1, 1]){
    for (let pair = 0; pair < 2; pair++){
      const piv = new Object3D();
      piv.position.set(s * 2.2, 4.6, -2 + pair * 4.0);
      piv.rotation.y = s > 0 ? 0 : Math.PI;
      const mat = makeWingMaterial();
      const w = new Mesh(wingGeo, mat);
      w.rotation.x = -Math.PI / 2;
      w.rotation.z = pair === 0 ? 0.2 : -0.15;
      // ghost blur copies
      const g1 = new Mesh(wingGeo, makeWingMaterial());
      g1.material.uniforms.uGhost.value = 0.7;
      g1.rotation.copy(w.rotation);
      const g2 = g1.clone();
      g2.material = makeWingMaterial();
      g2.material.uniforms.uGhost.value = 0.45;
      piv.add(w, g1, g2);
      bee.add(piv);
      wings.push({ piv, mat, ghosts: [g1.material, g2.material], s, pair });
    }
  }

  const shadow = blobShadow(14);
  bee.add(shadow);   // shadow stays below via update (kept as child, repositioned)

  return { group: bee, body, head, wings, antennae, legs, shadow, shells };
}

function updateBee(bee, dt, t){
  // patrol lemniscate-ish circle with dives and banking
  const omega = 1.02;
  const a = t * omega;
  const R = 82 + Math.sin(t * 0.11) * 20;
  const cx = 0, cz = 34;
  const x = cx + Math.cos(a) * R;
  const z = cz + Math.sin(a) * R * 0.72;
  const alt = 66 - S.sunBreak * 20 + S.rate * 9 + Math.sin(t * 0.47) * 7;
  const g = bee.group;
  g.position.set(x, alt, z);

  // heading = tangent
  const hx = -Math.sin(a), hz = Math.cos(a) * 0.72;
  const yaw = Math.atan2(hx, hz);
  const bank = -0.42 * Math.sin(a) - 0.12;
  g.rotation.set(Math.sin(t * 0.9) * 0.06, yaw, bank, 'YXZ');

  // wingbeat — slow-motion shimmer under macro time
  const beat = Math.sin(t * 26.0);
  for (const w of bee.wings){
    const dir = w.s * (w.pair === 0 ? 1 : -1);
    const ang = beat * 0.85 * dir + dir * 0.35;
    w.piv.rotation.z = ang;
    w.ghosts[0].uniforms.uGhost.value = 0.55 + 0.3 * Math.sin(t * 26.0 + 1.2);
    w.ghosts[1].uniforms.uGhost.value = 0.45 + 0.3 * Math.sin(t * 26.0 + 2.4);
  }
  // legs tuck & sway
  for (let i = 0; i < bee.legs.length; i++){
    bee.legs[i].rotation.x = Math.sin(t * 3.0 + i) * 0.10;
  }
  for (let i = 0; i < bee.antennae.length; i++){
    bee.antennae[i].rotation.x = Math.sin(t * 4.2 + i * 2.0) * 0.18 - 0.1;
  }
  // ground shadow follows on the terrain below
  const sh = bee.shadow;
  const gy = groundAt(x, z);
  sh.position.set(0, gy - alt, 0);
  sh.material.uniforms.uAmt.value = Math.max(0, 0.5 - (alt - gy) * 0.004);

  U.uBeePos.value.set(x, alt, z);
  U.uBeeStr.value = S.creaturesOn ? 1 : 0;
}

// ==================================================================== ants
function buildAnt(){
  const ant = new Group();
  const chitin = new MeshPhysicalMaterial({
    color: new Color('#17100a'), roughness: 0.32, metalness: 0.1,
    clearcoat: 0.75, clearcoatRoughness: 0.25,
  });
  const gaster = ellip(1.15, 0.95, 1.5, chitin, 14); gaster.position.z = 2.1;
  const thorax = ellip(0.62, 0.55, 0.95, chitin, 12); thorax.position.z = 0.2;
  const neck = ellip(0.3, 0.28, 0.3, chitin, 8); neck.position.z = 1.15;
  const head = ellip(0.72, 0.62, 0.66, chitin, 12); head.position.z = -1.05;
  ant.add(gaster, thorax, neck, head);

  const legs = [];
  for (let i = 0; i < 6; i++){
    const s = i < 3 ? -1 : 1;
    const k = i % 3;
    const piv = new Object3D();
    piv.position.set(s * 0.5, 0.15, -0.55 + k * 0.75);
    const up = limb(1.05, 0.075, chitin);
    up.rotation.z = s * 1.25;
    const shin = limb(1.15, 0.055, chitin);
    shin.position.set(s * 0.95, -0.45, 0);
    shin.rotation.z = s * -0.75;
    piv.add(up, shin);
    ant.add(piv);
    legs.push(piv);
  }
  const antennae = [];
  for (const s of [-1, 1]){
    const piv = new Object3D();
    piv.position.set(s * 0.3, 0.35, -1.55);
    const a1 = limb(0.9, 0.05, chitin);
    a1.rotation.z = s * 0.45; a1.rotation.x = -2.3;
    const elbow = new Object3D();
    elbow.position.set(s * 0.38, 0.72, -0.55);
    const a2 = limb(0.8, 0.04, chitin);
    a2.rotation.x = -0.9;
    elbow.add(a2);
    piv.add(a1, elbow);
    ant.add(piv);
    antennae.push({ piv, elbow });
  }
  return { group: ant, legs, antennae, gait: Math.random() * 6.28 };
}

function createAntColony(pavilionCenter){
  const ants = [];
  const N = 9;
  for (let i = 0; i < N; i++){
    const a = buildAnt();
    a.home = new Vector3(
      pavilionCenter.x + (Math.random() - 0.5) * 14,
      0,
      pavilionCenter.z + (Math.random() - 0.5) * 10,
    );
    a.pos = a.home.clone().add(new Vector3((Math.random() - 0.5) * 6, 0, (Math.random() - 0.5) * 5));
    a.target = a.pos.clone();
    a.speed = 0;
    a.state = 'idle';
    a.timer = Math.random() * 4;
    a.flick = 0;
    a.dangerX = 0; a.dangerZ = 0;
    a.scale = 1.5 + Math.random() * 0.6;
    a.group.scale.setScalar(a.scale);
    const sh = blobShadow(2.6);
    a.group.add(sh);
    a.shadow = sh;
    ants.push(a);
  }
  return ants;
}

function updateAnts(ants, dt, t){
  for (const a of ants){
    a.timer -= dt;
    a.flick = Math.max(0, a.flick - dt * 1.6);

    if (a.state === 'idle'){
      if (a.timer <= 0){
        // amble somewhere under the pavilion
        a.target.set(
          a.home.x + (Math.random() - 0.5) * 13,
          0,
          a.home.z + (Math.random() - 0.5) * 9,
        );
        a.state = 'walk';
        a.timer = 2 + Math.random() * 4;
      }
    } else if (a.state === 'walk'){
      const dx = a.target.x - a.pos.x, dz = a.target.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.6 || a.timer <= 0){ a.state = 'idle'; a.timer = 1 + Math.random() * 3; }
      else {
        const sp = 2.6;
        a.pos.x += dx / d * sp * dt;
        a.pos.z += dz / d * sp * dt;
        a.yaw = Math.atan2(dx, dz) + Math.PI;   // heads face local -z
        a.gait += dt * 9;
        a.moving = 1;
      }
    } else if (a.state === 'flee'){
      const dx = a.pos.x - a.dangerX, dz = a.pos.z - a.dangerZ;
      const d = Math.max(0.01, Math.hypot(dx, dz));
      const sp = 9;
      a.pos.x += dx / d * sp * dt;
      a.pos.z += dz / d * sp * dt;
      a.yaw = Math.atan2(dx, dz) + Math.PI;
      a.gait += dt * 22;
      a.moving = 1;
      if (a.timer <= 0){ a.state = 'walk'; a.timer = 2; a.target.copy(a.home); }
    }
    if (a.state === 'idle') a.moving = 0;

    // clamp to shelter zone
    const rx = a.pos.x - pavilionCenterRef.x, rz = a.pos.z - pavilionCenterRef.z;
    const rd = Math.hypot(rx, rz);
    if (rd > 11){
      a.pos.x = pavilionCenterRef.x + rx / rd * 11;
      a.pos.z = pavilionCenterRef.z + rz / rd * 11;
      a.state = 'idle'; a.timer = 0.5;
    }

    const gy = groundAt(a.pos.x, a.pos.z);
    a.group.position.set(a.pos.x, gy + 0.62, a.pos.z);
    if (a.yaw !== undefined) a.group.rotation.y = a.yaw;

    // tripod gait
    const ph = a.gait;
    for (let i = 0; i < a.legs.length; i++){
      const side = i < 3 ? 0 : Math.PI;
      const k = i % 3;
      a.legs[i].rotation.y = Math.sin(ph + k * 2.09 + side) * (a.moving ? 0.55 : 0.05);
      a.legs[i].rotation.x = a.moving ? Math.max(0, Math.sin(ph + k * 2.09 + side)) * 0.25 : 0;
    }
    // antennae flick — idle drift or panic at each impact thud
    const base = Math.sin(t * 3.1 + a.scale * 10) * 0.14;
    const panic = a.flick * Math.sin(t * 34 + a.scale * 20) * 0.7;
    for (const an of a.antennae){
      an.piv.rotation.x = base + panic - 0.15;
      an.elbow.rotation.x = Math.sin(t * 2.4 + base * 8) * 0.2 + panic * 0.5;
    }
    // shadow
    a.shadow.position.set(0, -0.6, 0);
    a.shadow.material.uniforms.uAmt.value = 0.4;
  }
}
let pavilionCenterRef = new Vector3();

// ==================================================================== ladybird
function buildLadybird(){
  const g = new Group();
  const shellMat = new MeshStandardMaterial({ color: new Color('#d43a24'), roughness: 0.28, metalness: 0.05 });
  shellMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n varying vec3 vLb;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vLb = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n varying vec3 vLb;\n' + `
        float spotHash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          // seven-ish black spots on the red dome + central suture
          vec2 p = vec2(atan(vLb.x, vLb.z) * 2.4, vLb.y * 2.6);
          float s = 0.0;
          for (int i = 0; i < 7; i++){
            vec2 c = vec2(float(i) * 1.9 - 5.7, mod(float(i), 2.0) * 1.4 - 0.7);
            s = max(s, smoothstep(0.42, 0.30, length(p - c)));
          }
          float seam = smoothstep(0.10, 0.03, abs(vLb.x));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.04), max(s, seam * 0.85));
        }
      `);
  };
  const shell = ellip(2.7, 1.7, 3.0, shellMat, 20);
  shell.position.y = 0.7;
  const head = ellip(1.2, 1.0, 1.1, std('#101010', { roughness: 0.4 }), 12);
  head.position.set(0, 0.55, -2.7);
  g.add(shell, head);

  const legs = [];
  const dark = std('#151312', { roughness: 0.5 });
  for (let i = 0; i < 6; i++){
    const s = i < 3 ? -1 : 1;
    const k = i % 3;
    const piv = new Object3D();
    piv.position.set(s * 1.6, 0.2, -1.4 + k * 1.4);
    const l = limb(1.3, 0.14, dark);
    l.rotation.z = s * 1.1;
    piv.add(l);
    g.add(piv);
    legs.push(piv);
  }
  // jeweled droplets riding the wing-cases
  const beadMat = new MeshPhysicalMaterial({
    color: new Color('#e9fbf7'), transmission: 0.9, roughness: 0.05, ior: 1.33, thickness: 0.4,
  });
  const beads = [];
  for (let i = 0; i < 6; i++){
    const b = new Mesh(new SphereGeometry(1, 10, 8), beadMat);
    const a = (i / 6) * Math.PI * 2;
    b.scale.setScalar(0.16 + Math.random() * 0.2);
    b.position.set(Math.cos(a) * 1.5, 2.15 + Math.random() * 0.3, Math.sin(a) * 1.7 + 0.3);
    g.add(b);
    beads.push(b);
  }
  const sh = blobShadow(3.4);
  sh.position.y = -0.1;
  g.add(sh);
  return { group: g, legs, beads, shadow: sh };
}

// ==================================================================== snail
function buildSpiralShell(){
  const TH = 42, RAD = 12;
  const verts = [], uvs = [], idx = [];
  const turns = 4.2;
  for (let i = 0; i <= TH; i++){
    const t = i / TH;
    const th = t * turns * Math.PI * 2;
    const sr = 0.55 * Math.exp(0.175 * th);          // spiral radius
    const cx = Math.cos(th) * sr, cy = Math.sin(th) * sr;
    const tube = sr * 0.46 + 0.22;
    // frame: in-plane normal (radial), out-of-plane (z)
    const nx = Math.cos(th), ny = Math.sin(th);
    for (let j = 0; j <= RAD; j++){
      const ph = (j / RAD) * Math.PI * 2;
      const x = cx + nx * Math.cos(ph) * tube;
      const y = cy + ny * Math.cos(ph) * tube;
      const z = Math.sin(ph) * tube;
      verts.push(x, y, z);
      uvs.push(t, j / RAD);
    }
  }
  const row = RAD + 1;
  for (let i = 0; i < TH; i++){
    for (let j = 0; j < RAD; j++){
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

function buildSnail(){
  const g = new Group();
  const shellMat = new MeshPhysicalMaterial({
    color: new Color('#d99a4e'), transmission: 0.72, roughness: 0.14,
    ior: 1.42, thickness: 2.4, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2,
    iridescence: 0.35, iridescenceIOR: 1.3,
  });
  const shell = new Mesh(buildSpiralShell(), shellMat);
  shell.scale.setScalar(0.62);
  shell.position.set(0, 3.4, 0.4);
  shell.rotation.y = Math.PI / 2;
  g.add(shell);

  const flesh = new MeshPhysicalMaterial({
    color: new Color('#cfc39f'), roughness: 0.42, metalness: 0,
    clearcoat: 0.5, clearcoatRoughness: 0.35,
  });
  flesh.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // peristalsis ripple along the foot
        transformed.y += sin(position.x * 2.2 - uTime * 2.4) * 0.10 * step(-1.2, position.y);
        transformed.z += sin(position.x * 1.7 - uTime * 2.0) * 0.05;
      `);
  };
  const foot = ellip(4.6, 1.1, 2.0, flesh, 18);
  foot.position.y = 0.9;
  const neck = ellip(1.5, 1.4, 2.2, flesh, 12);
  neck.position.set(3.6, 1.6, 0);
  const head = ellip(1.4, 1.2, 1.4, flesh, 12);
  head.position.set(5.0, 2.0, 0);
  g.add(foot, neck, head);

  // eye stalks
  const stalks = [];
  for (const s of [-1, 1]){
    const piv = new Object3D();
    piv.position.set(5.4, 2.6, s * 0.7);
    const st = limb(2.4, 0.22, flesh);
    st.rotation.z = Math.PI + 0.5;   // points up-forward
    st.rotation.x = s * 0.35;
    const eye = new Mesh(new SphereGeometry(0.34, 10, 8), std('#14140f', { roughness: 0.2 }));
    eye.position.y = -2.3;
    st.add(eye);
    piv.add(st);
    g.add(piv);
    stalks.push(piv);
  }

  // rain beading on the shell
  const beadMat = new MeshPhysicalMaterial({
    color: new Color('#eafbf6'), transmission: 0.92, roughness: 0.05, ior: 1.33, thickness: 0.5,
  });
  for (let i = 0; i < 8; i++){
    const b = new Mesh(new SphereGeometry(1, 10, 8), beadMat);
    const a = Math.random() * Math.PI * 2;
    const rr2 = 1.4 + Math.random() * 2.2;
    b.scale.setScalar(0.18 + Math.random() * 0.26);
    b.position.set(Math.cos(a) * rr2 * 0.5, 4.6 + Math.random() * 1.4, Math.sin(a) * rr2 * 0.5 + 0.4);
    g.add(b);
  }
  const sh = blobShadow(5.5);
  sh.position.y = 0.05;
  g.add(sh);
  return { group: g, stalks, shell, shadow: sh };
}

// ==================================================================== springtail
function buildSpringtail(){
  const g = new Group();
  const body = ellip(1.5, 0.85, 0.8, std('#5b7fb5', { roughness: 0.55 }), 12);
  const head = ellip(0.5, 0.45, 0.45, std('#3c567c', { roughness: 0.6 }), 8);
  head.position.x = 1.5;
  g.add(body, head);
  const antMat = std('#8aa6c9', { roughness: 0.6 });
  for (const s of [-1, 1]){
    const a = limb(1.3, 0.06, antMat);
    a.position.set(1.7, 0.2, s * 0.3);
    a.rotation.z = Math.PI - 0.7;
    a.rotation.x = s * 0.5;
    g.add(a);
  }
  // fur coating hint
  const shell = new Mesh(body.geometry, new ShaderMaterial({
    vertexShader: `uniform float uShell; varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * uShell, 1.0); }`,
    fragmentShader: `
      precision highp float;
      ${NOISE}
      uniform float uShell; varying vec3 vP;
      void main(){
        float n = hash12(floor(vP.xy * 30.0 + vP.z * 22.0));
        if (n < 0.5 + uShell * 3.0) discard;
        gl_FragColor = vec4(0.62, 0.74, 0.9, 0.6);
      }`,
    uniforms: { uShell: { value: 0.10 } },
    transparent: true, depthWrite: false, side: DoubleSide, fog: false,
  }));
  shell.scale.copy(body.scale);
  g.add(shell);
  const sh = blobShadow(1.6);
  g.add(sh);
  return { group: g, shadow: sh };
}

// ==================================================================== assembly
export function createCreatures(pavilionCenter, dew){
  const group = { meshes: [], update(){} };
  pavilionCenterRef.copy(pavilionCenter);

  // ---- bee
  const bee = buildBee();
  group.meshes.push(bee.group);
  group.bee = bee;

  // ---- ants
  const ants = createAntColony(pavilionCenter);
  for (const a of ants) group.meshes.push(a.group);
  group.ants = ants;

  // ---- ladybird: wanders from the soil toward the pavilion
  const lb = buildLadybird();
  group.meshes.push(lb.group);
  const lbState = {
    pos: new Vector3(pavilionCenter.x - 26, 0, pavilionCenter.z + 16),
    target: new Vector3(), yaw: 0, mode: 'pause', timer: 1.5, gait: 0,
  };
  group.ladybird = lb;

  // ---- snail on the leaf's curled edge
  const snail = buildSnail();
  group.meshes.push(snail.group);
  const snailState = { u: 0.34, dir: 1, speed: 0.045, rock: 0 };

  // ---- springtail near the impacts
  const st = buildSpringtail();
  group.meshes.push(st.group);
  const stState = {
    pos: new Vector3(6, 0, -6), vel: new Vector3(), mode: 'idle',
    timer: 1, charge: 0, spin: 0, squash: 0,
  };
  // put it somewhere on the leaf
  stState.pos.set(8, 0, 4);

  // ---- spider on the dew line
  const spider = new Group();
  const spMat = std('#4a4438', { roughness: 0.6 });
  const spAbd = ellip(1.1, 0.9, 1.5, spMat, 12); spAbd.position.z = 1.4;
  const spCap = ellip(0.8, 0.6, 0.8, std('#2e2a22', { roughness: 0.55 }), 10);
  spider.add(spAbd, spCap);
  const spLegs = [];
  for (let i = 0; i < 8; i++){
    const s = i < 4 ? -1 : 1;
    const k = i % 4;
    const piv = new Object3D();
    piv.position.set(s * 0.5, 0.2, -0.4 + k * 0.35);
    const up = limb(1.7, 0.08, spMat);
    up.rotation.z = s * 1.35;
    up.rotation.x = (k - 1.5) * 0.35;
    const shin = limb(1.9, 0.06, spMat);
    shin.position.set(s * 1.6, -0.6, (k - 1.5) * 0.5);
    shin.rotation.z = s * -0.95;
    shin.rotation.x = (k - 1.5) * -0.2;
    piv.add(up, shin);
    spider.add(piv);
    spLegs.push(piv);
  }
  group.meshes.push(spider);
  group.spider = spider;

  // ---- listeners
  bus.on('impact', (e) => {
    if (!S.creaturesOn) return;
    // ants flinch at the thud
    for (const a of ants){
      const d = Math.hypot(a.pos.x - e.x, a.pos.z - e.z);
      if (d < 22){
        a.state = 'flee';
        a.timer = 0.7 + Math.random() * 0.7;
        a.flick = 1;
        a.dangerX = e.x;
        a.dangerZ = e.z;
      }
    }
    // springtail catapults away
    const d = Math.hypot(stState.pos.x - e.x, stState.pos.z - e.z);
    if (d < 14 && stState.mode === 'idle'){
      stState.mode = 'charge';
      stState.charge = 0.28;
      stState.aim = Math.atan2(stState.pos.z - e.z, stState.pos.x - e.x) + (Math.random() - 0.5) * 0.7;
      stState.squash = 1;
    }
  });

  // ---- update
  group.update = (dt, t) => {
    if (!S.creaturesOn){
      U.uBeeStr.value = 0;
      return;
    }
    updateBee(bee, dt, t);
    updateAnts(ants, dt, t);

    // ladybird trundles toward shelter, pausing in the hammering
    lbState.timer -= dt;
    if (lbState.mode === 'pause'){
      if (lbState.timer <= 0){
        // choose next waypoint: toward pavilion, sometimes across the leaf edge
        const nearP = Math.random() < 0.7;
        if (nearP){
          lbState.target.set(
            pavilionCenter.x + (Math.random() - 0.5) * 22,
            0,
            pavilionCenter.z + (Math.random() - 0.5) * 18,
          );
        } else {
          lbState.target.set(
            lbState.pos.x + (Math.random() - 0.5) * 30,
            0,
            lbState.pos.z + (Math.random() - 0.5) * 30,
          );
        }
        lbState.mode = 'walk';
        lbState.timer = 3 + Math.random() * 5;
      }
    } else {
      const dx = lbState.target.x - lbState.pos.x, dz = lbState.target.z - lbState.pos.z;
      const d = Math.hypot(dx, dz);
      const rainHold = S.rate > 1.4 && Math.random() < 0.02;   // hunkers down in cloudburst
      if (d < 0.8 || lbState.timer <= 0 || rainHold){
        lbState.mode = 'pause';
        lbState.timer = 1.5 + Math.random() * (S.rate > 1.2 ? 5 : 3);
      } else {
        const sp = 2.2;
        lbState.pos.x += dx / d * sp * dt;
        lbState.pos.z += dz / d * sp * dt;
        lbState.yaw = Math.atan2(dx, dz) + Math.PI;   // head faces local -z
        lbState.gait += dt * 8;
      }
    }
    {
      const gy = groundAt(lbState.pos.x, lbState.pos.z);
      lb.group.position.set(lbState.pos.x, gy + 0.1, lbState.pos.z);
      if (lbState.yaw !== undefined) lb.group.rotation.y = lbState.yaw;
      const rock = Math.sin(lbState.gait) * (lbState.mode === 'walk' ? 0.12 : 0.02);
      lb.group.rotation.z = rock;
      for (let i = 0; i < lb.legs.length; i++){
        lb.legs[i].rotation.y = Math.sin(lbState.gait + i * 2.1) * (lbState.mode === 'walk' ? 0.5 : 0.05);
      }
      lb.shadow.material.uniforms.uAmt.value = 0.45;
    }

    // snail barge crawls the curled edge
    snailState.u += snailState.speed * snailState.dir * dt;
    if (snailState.u > 0.86){ snailState.u = 0.86; snailState.dir = -1; }
    if (snailState.u < 0.30){ snailState.u = 0.30; snailState.dir = 1; }
    {
      const u = snailState.u;
      const W = leafWidth(u);
      const x = W * 0.86, z = (u - 0.40) * 110;
      const y = leafBaseHeight(x, z);
      const u2 = u + 0.01 * snailState.dir;
      const W2 = leafWidth(u2);
      const x2 = W2 * 0.86, z2 = (u2 - 0.40) * 110;
      const yaw = Math.atan2(-(z2 - z), x2 - x);     // snail head faces local +x
      snailState.rock += dt;
      snail.group.position.set(x, (Number.isNaN(y) ? 0 : y) + 0.2, z);
      snail.group.rotation.y = yaw;
      snail.group.rotation.z = Math.sin(snailState.rock * 1.4) * 0.05;
      for (const s of snail.stalks) s.rotation.z = Math.sin(snailState.rock * 2.2 + s.position.z) * 0.16;
      snail.shadow.material.uniforms.uAmt.value = 0.4;
    }

    // springtail state machine
    {
      const stt = stState;
      stt.timer -= dt;
      const gy = groundAt(stt.pos.x, stt.pos.z);
      if (stt.mode === 'idle'){
        stt.squash = Math.max(0, stt.squash - dt * 3);
        if (stt.timer <= 0){
          // little hop
          stt.pos.y = gy;
          stt.vel.set((Math.random() - 0.5) * 5, 4.5, (Math.random() - 0.5) * 5);
          stt.mode = 'air';
          stt.spin = 0;
        }
      } else if (stt.mode === 'charge'){
        stt.charge -= dt;
        stt.squash = 1;
        if (stt.charge <= 0){
          stt.pos.y = gy;
          const sp = 13 + Math.random() * 6;
          stt.vel.set(Math.cos(stt.aim) * sp, 11 + Math.random() * 5, Math.sin(stt.aim) * sp);
          stt.mode = 'air';
          stt.spin = 14;
          stt.squash = -0.6;
        }
      } else if (stt.mode === 'air'){
        stt.vel.y -= 34 * dt;
        stt.pos.x += stt.vel.x * dt;
        stt.pos.z += stt.vel.z * dt;
        stt.pos.y += stt.vel.y * dt;
        stt.squash = Math.sin(t * 22) * 0.25;
        if (stt.pos.y <= gy && stt.vel.y < 0){
          stt.pos.y = gy;
          // comic landing bounce
          stt.mode = 'bounce';
          stt.timer = 0.55;
          stt.squash = 1;
          stt.vel.multiplyScalar(0.35);
          stt.vel.y = Math.abs(stt.vel.y) * 0.5 + 3;
        }
      } else if (stt.mode === 'bounce'){
        stt.vel.y -= 40 * dt;
        stt.pos.x += stt.vel.x * dt;
        stt.pos.z += stt.vel.z * dt;
        stt.pos.y += stt.vel.y * dt;
        stt.squash = Math.max(0, 1 - Math.abs(stt.pos.y - gy) * 1.4);
        if (stt.pos.y <= gy && stt.vel.y < 0){
          if (stt.timer > 0 && Math.abs(stt.vel.y) > 2.5){
            stt.vel.y = Math.abs(stt.vel.y) * 0.45;
            stt.pos.y = gy;
          } else {
            stt.mode = 'idle';
            stt.timer = 1.5 + Math.random() * 3;
            stt.pos.y = gy;
          }
        }
      }
      stt.pos.x = Math.max(-100, Math.min(100, stt.pos.x));
      stt.pos.z = Math.max(-60, Math.min(140, stt.pos.z));
      st.group.position.set(stt.pos.x, (stt.mode === 'idle' ? gy : stt.pos.y) + 0.85, stt.pos.z);
      st.group.rotation.y = Math.atan2(-(stt.vel.z || 0.001), (stt.vel.x || 1));
      st.group.rotation.z = (stt.spin || 0) * (stt.mode === 'air' ? 0.4 : 0);
      const sq = 1 - 0.45 * Math.max(-0.6, Math.min(1, stt.squash));
      st.group.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
      st.shadow.material.uniforms.uAmt.value = 0.4;
    }

    // spider tends the necklace
    {
      if (!dew) return;
      spider.userData.t = spider.userData.t ?? 0.45;
      spider.userData.t += Math.sin(t * 0.13) * dt * 0.012;
      const tt = Math.max(0.05, Math.min(0.95, spider.userData.t));
      dew.curve.getPointAt(tt, _v);
      spider.position.set(_v.x, _v.y + 1.6, _v.z);
      dew.curve.getTangentAt(tt, _v2);
      spider.rotation.y = Math.atan2(_v2.x, _v2.z) + Math.PI / 2;
      spider.rotation.z = Math.sin(t * 0.7) * 0.08;
      // leg idle + tending taps
      for (let i = 0; i < spLegs.length; i++){
        spLegs[i].rotation.x = Math.sin(t * 2.2 + i * 1.3) * 0.10;
      }
      if (Math.random() < dt * 0.5 && dew.beads){
        // tap the nearest bead — it trembles
        let bi = -1, bd = 1e9;
        for (let i = 0; i < dew.beads.length; i++){
          const d = Math.abs(dew.beads[i].t - tt);
          if (d < bd){ bd = d; bi = i; }
        }
        if (bi >= 0 && bd < 0.12) dew.beads[bi].shake = 1;
      }
    }
  };

  return group;
}
