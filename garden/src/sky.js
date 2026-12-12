// Sky dome (bright pearl storm-light), sun disc + god-ray shafts, rainbow arc, rising mist wisps.
import {
  SphereGeometry, Mesh, ShaderMaterial, BackSide, AdditiveBlending, NormalBlending,
  PlaneGeometry, DoubleSide, TorusGeometry,
} from 'three';
import { U, S } from './state.js';
import { NOISE } from './glsl.js';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform float uTime, uPhase, uSunBreak, uRainRate;
uniform vec3 uSunDir, uSunColor, uSkyHorizon, uSkyTop;
uniform vec3 uFogColor;
${NOISE}
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);

  // bright pearl gradient — a storm in a bright world
  vec3 col = mix(uSkyHorizon, uSkyTop, smoothstep(0.02, 0.55, h));

  // warm glow around the sun
  float sunDot = max(dot(d, uSunDir), 0.0);
  float halo = pow(sunDot, 6.0) * 0.5 + pow(sunDot, 60.0) * 1.4;
  col += uSunColor * halo * (0.55 + uSunBreak * 1.5);

  // drifting cloud deck — luminous grey bellies, never gloomy
  vec2 cuv = d.xz / max(0.14, d.y + 0.34);
  float clouds = fbm(cuv * 1.35 + vec2(uTime * 0.010, uTime * 0.004) + uPhase * 3.0);
  float deck = smoothstep(0.36, 0.78, clouds) * smoothstep(-0.05, 0.35, d.y);
  // open a hole toward the sun during the break
  float gap = uSunBreak * smoothstep(0.30, 0.92, sunDot);
  deck *= 1.0 - gap * 0.85;
  vec3 cloudDark = mix(vec3(0.62, 0.66, 0.68), vec3(0.45, 0.50, 0.54), uRainRate * 0.35);
  vec3 cloudLit = vec3(1.05, 1.02, 0.96);
  float belly = smoothstep(0.0, 1.0, clouds);
  vec3 cloudCol = mix(cloudDark, cloudLit, belly * (0.45 + uSunBreak * 0.55 + pow(sunDot, 3.0) * 0.6));
  col = mix(col, cloudCol, deck * 0.85);

  // silver rim where sun meets cloud edge
  col += uSunColor * deck * (1.0 - deck) * pow(sunDot, 4.0) * (0.8 + uSunBreak * 1.6);

  // horizon haze
  col = mix(col, uFogColor, smoothstep(0.16, -0.08, d.y) * 0.9);

  // faint high sparkle during break
  float sp = step(0.9975, hash12(floor(d.xy * 420.0) + floor(d.z * 170.0)));
  col += sp * uSunBreak * 0.6 * smoothstep(0.2, 0.6, d.y);

  gl_FragColor = vec4(col, 1.0);
}
`;

const SHAFT_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SHAFT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime, uSunBreak, uAmt, uSeed;
uniform vec3 uSunColor;
${NOISE}
void main(){
  // soft-edged beam along uv.y, broken by drifting noise
  float edge = smoothstep(0.0, 0.34, vUv.x) * smoothstep(1.0, 0.66, vUv.x);
  float fall = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.45, vUv.y);
  float n = fbm3(vec2(vUv.x * 3.0 + uSeed, vUv.y * 5.5 - uTime * 0.05));
  float body = edge * fall * (0.45 + 0.55 * n);
  float a = body * uAmt * (0.16 + uSunBreak * 0.5);
  gl_FragColor = vec4(uSunColor * a * 1.35, a);
}
`;

const RAINBOW_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uAmt, uTime;
vec3 spectrum(float t){
  t = clamp(t, 0.0, 1.0);
  vec3 c;
  if (t < 0.2)      c = mix(vec3(0.9,0.1,0.15), vec3(0.95,0.55,0.1), t / 0.2);
  else if (t < 0.4) c = mix(vec3(0.95,0.55,0.1), vec3(0.95,0.9,0.2), (t-0.2)/0.2);
  else if (t < 0.6) c = mix(vec3(0.95,0.9,0.2), vec3(0.2,0.85,0.45), (t-0.4)/0.2);
  else if (t < 0.8) c = mix(vec3(0.2,0.85,0.45), vec3(0.25,0.5,0.95), (t-0.6)/0.2);
  else              c = mix(vec3(0.25,0.5,0.95), vec3(0.55,0.3,0.9), (t-0.8)/0.2);
  return c;
}
void main(){
  // vUv.x along arc, vUv.y across band
  float band = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
  vec3 col = spectrum(vUv.y);
  float ends = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
  float shimmer = 0.85 + 0.15 * sin(vUv.x * 40.0 + uTime * 0.7);
  float a = band * ends * uAmt * 0.34 * shimmer;
  gl_FragColor = vec4(col * a * 1.6, a);
}
`;

const MIST_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vWorld;
uniform float uTime, uAmt, uSeed;
uniform vec3 uSunColor, uCamPos;
${NOISE}
void main(){
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float soft = smoothstep(1.0, 0.1, r);
  float n = fbm(vUv * 3.2 + vec2(uSeed * 7.0, uSeed) + vec2(uTime * 0.02, uTime * 0.035));
  float a = soft * smoothstep(0.32, 0.8, n) * uAmt * 0.20;
  vec3 col = mix(vec3(0.92, 0.97, 0.94), uSunColor, 0.35);
  float dist = length(vWorld - uCamPos);
  a *= smoothstep(4.0, 18.0, dist);
  gl_FragColor = vec4(col * a, a);
}
`;

export function createSky(){
  const group = { meshes: [], update(dt, t){} };

  // ---- sky dome
  const skyMat = new ShaderMaterial({
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
    uniforms: {
      uTime: U.uTime, uPhase: U.uPhase, uSunBreak: U.uSunBreak, uRainRate: U.uRainRate,
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uSkyHorizon: U.uSkyHorizon,
      uSkyTop: U.uSkyTop, uFogColor: U.uFogColor,
    },
    side: BackSide, depthWrite: false, fog: false,
  });
  const sky = new Mesh(new SphereGeometry(900, 32, 20), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  group.meshes.push(sky);
  group.sky = sky;

  // ---- sun shafts: tall soft beams angled with the sun through the canyon
  const shafts = [];
  const shaftGeo = new PlaneGeometry(1, 1, 1, 1);
  const shaftDefs = [
    { x: -46, z: 60, w: 42, h: 340, seed: 1.3 },
    { x: 18, z: 95, w: 60, h: 380, seed: 2.7 },
    { x: -8, z: 30, w: 26, h: 300, seed: 4.1 },
    { x: 62, z: 70, w: 38, h: 330, seed: 5.6 },
    { x: -80, z: 20, w: 50, h: 360, seed: 7.2 },
    { x: 95, z: 130, w: 70, h: 420, seed: 8.8 },
  ];
  for (const d of shaftDefs){
    const mat = new ShaderMaterial({
      vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG,
      uniforms: { uTime: U.uTime, uSunBreak: U.uSunBreak, uSunColor: U.uSunColor,
                  uAmt: { value: 1 }, uSeed: { value: d.seed } },
      transparent: true, depthWrite: false, side: DoubleSide,
      blending: AdditiveBlending, fog: false,
    });
    const m = new Mesh(shaftGeo, mat);
    m.scale.set(d.w, d.h, 1);
    m.position.set(d.x, d.h * 0.36, d.z);
    // tilt beam along sun direction (projected): lean top toward sun azimuth
    m.rotation.z = -0.34;
    m.rotation.y = Math.atan2(U.uSunDir.value.x, U.uSunDir.value.z) + Math.PI;
    m.renderOrder = 6;
    shafts.push(m);
    group.meshes.push(m);
  }
  group.shafts = shafts;

  // ---- rainbow arc between the grass towers
  const rainbowMat = new ShaderMaterial({
    vertexShader: SHAFT_VERT, fragmentShader: RAINBOW_FRAG,
    uniforms: { uAmt: { value: 0 }, uTime: U.uTime },
    transparent: true, depthWrite: false, side: DoubleSide,
    blending: AdditiveBlending, fog: false,
  });
  const rainbow = new Mesh(new TorusGeometry(190, 9, 3, 90, Math.PI * 0.62), rainbowMat);
  rainbow.position.set(10, -30, 300);
  rainbow.rotation.z = Math.PI * 0.19;
  rainbow.renderOrder = 5;
  rainbow.frustumCulled = false;
  group.meshes.push(rainbow);
  group.rainbow = rainbow;
  group.rainbowMat = rainbowMat;

  // ---- rising mist wisps (soft billboards near the ground)
  const mistGeo = new PlaneGeometry(1, 1);
  const mists = [];
  for (let i = 0; i < 12; i++){
    const mat = new ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vWorld;
        void main(){
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: MIST_FRAG,
      uniforms: { uTime: U.uTime, uAmt: { value: 0.4 }, uSeed: { value: i * 0.618 },
                  uSunColor: U.uSunColor, uCamPos: U.uCamPos },
      transparent: true, depthWrite: false, side: DoubleSide,
      blending: NormalBlending, fog: false,
    });
    const m = new Mesh(mistGeo, mat);
    const a = (i / 12) * Math.PI * 2 + i;
    const r = 45 + (i % 4) * 34;
    m.position.set(Math.cos(a) * r, 4 + (i % 3) * 5, Math.sin(a) * r + 30);
    m.scale.set(60 + (i % 5) * 26, 34 + (i % 3) * 16, 1);
    m.renderOrder = 7;
    mists.push(m);
    group.meshes.push(m);
  }
  group.mists = mists;

  group.update = (dt, t) => {
    // rainbow visibility
    group.rainbowMat.uniforms.uAmt.value = S.rainbow;
    rainbow.visible = S.rainbow > 0.01;
    // mist amount follows storm; wisps rise slowly and face the camera horizontally
    const cam = U.uCamPos.value;
    for (const m of mists){
      m.material.uniforms.uAmt.value = S.mist * (0.55 + 0.45 * Math.sin(t * 0.2 + m.position.x));
      m.position.y += dt * 0.55;
      if (m.position.y > 34) m.position.y = 3;
      m.lookAt(cam.x, m.position.y, cam.z);
    }
    // shaft intensity: present always, blazing during break
    for (const s of shafts) s.material.uniforms.uAmt.value = 0.6 + S.sunBreak * 1.4;
    // keep sky centered on camera
    sky.position.copy(U.uCamPos.value);
  };

  return group;
}
