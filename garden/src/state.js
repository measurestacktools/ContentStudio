// Shared mutable state, storm-cycle curves, quality presets, impact bus, common uniforms.
import { Vector2, Vector3, Vector4, Color } from 'three';

// ---------------------------------------------------------------- quality
export const QUALITY = {
  high:   { drops: 720, splash: 340, domes: 180, dew: 64, grains: 820, blades: 700, hairs: 380,
            crowns: 6, dofSamples: 24, bloomScale: 0.5, dpr: 2,    shafts: 5, mist: 12 },
  medium: { drops: 470, splash: 220, domes: 124, dew: 46, grains: 540, blades: 470, hairs: 250,
            crowns: 5, dofSamples: 16, bloomScale: 0.4, dpr: 1.75, shafts: 4, mist: 9  },
  low:    { drops: 290, splash: 130, domes: 82,  dew: 32, grains: 340, blades: 300, hairs: 150,
            crowns: 4, dofSamples: 10, bloomScale: 0.32, dpr: 1.25, shafts: 3, mist: 6  },
};

export const S = {
  quality: 'high',
  limits: { ...QUALITY.high },
  // time dilation
  macro: true,
  timeScale: 0.1,
  // storm cycle
  phase: 0.10,          // 0..1 grand cycle
  autoPhase: true,
  scrubHold: 0,
  cycle: 240,           // seconds per full cycle (wall clock)
  rate: 0.85,           // current rain rate multiplier
  sunBreak: 0,
  rainbow: 0,
  waterfall: 0.3,
  mist: 0,
  drip: 0,              // afterstorm bead-release amount
  sparkle: 0,
  // gameplay
  creaturesOn: true,
  photo: false,
  locked: false,        // pointer lock
  elapsed: 0,           // wall seconds since start
  simTime: 0,           // dilated seconds
  shake: 0,
};

export const PHASE_NAMES = [
  [0.30, 'steady bombardment'],
  [0.46, 'cloudburst rising'],
  [0.545, 'the break'],
  [0.72, 'sun-break sparkle'],
  [0.885, 'the long drips'],
  [1.01, 'the sky closes'],
];
export function phaseLabel(p){
  for (const [end, name] of PHASE_NAMES) if (p < end) return name;
  return 'steady bombardment';
}

// ---------------------------------------------------------------- uniforms
const IMPACT_N = 14;
function makeImpacts(){
  const a = [];
  for (let i = 0; i < IMPACT_N; i++) a.push(new Vector4(0, 0, -1e4, 0));
  return a;
}

export const U = {
  uTime:      { value: 0 },   // dilated time (seconds)
  uRawTime:   { value: 0 },   // wall time
  uPhase:     { value: S.phase },
  uRainRate:  { value: S.rate },
  uSunBreak:  { value: 0 },
  uSunLine:   { value: -1e4 },
  // Sun sits ahead of the default view (+z) so everything is backlit / rim-lit
  uSunDir:    { value: new Vector3(0.30, 0.44, 0.85).normalize() },
  uSunColor:  { value: new Color('#fff0d2') },
  uSkyHorizon:{ value: new Color('#eef4ee') },
  uSkyTop:    { value: new Color('#c9d4d8') },
  uFogColor:  { value: new Color('#e9f0ea') },
  uFogDensity:{ value: 0.0031 },
  uWind:      { value: new Vector2(0.9, 0.35) },
  uSparkle:   { value: 0 },
  uCamPos:    { value: new Vector3() },
  uBeePos:    { value: new Vector3(0, 70, 10) },
  uBeeStr:    { value: 0 },
  uImpacts:   { value: makeImpacts() },
  uDrip:      { value: 0 },
  uWaterfall: { value: 0.3 },
  uPuddleR:   { value: 26 },
};

let impHead = 0;
/** Push a flex/ripple impact event into the shared ring buffer (sim time). */
export function pushImpact(x, z, amp){
  const v = U.uImpacts.value[impHead];
  v.set(x, z, U.uTime.value, amp);
  impHead = (impHead + 1) % IMPACT_N;
}

// ---------------------------------------------------------------- event bus
const listeners = new Map();
export const bus = {
  on(ev, fn){
    if (!listeners.has(ev)) listeners.set(ev, []);
    listeners.get(ev).push(fn);
    return fn;
  },
  emit(ev, data){
    const l = listeners.get(ev);
    if (l) for (let i = 0; i < l.length; i++) l[i](data);
  },
};

// ---------------------------------------------------------------- curves
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

export function rateAt(p){
  if (p < 0.30) return 0.85 + 0.15 * Math.sin(p * 41.0);
  if (p < 0.46) return lerp(0.85, 2.1, smooth(0.30, 0.46, p));      // cloudburst crescendo
  if (p < 0.545) return lerp(2.1, 0.10, smooth(0.46, 0.545, p));    // the break
  if (p < 0.72) return 0.05;                                        // sparkle stillness
  if (p < 0.885) return 0.03;                                       // drips
  return lerp(0.06, 0.85, smooth(0.885, 1.0, p));                   // sky closes
}
export function sunAt(p){
  if (p < 0.465) return 0;
  if (p < 0.575) return smooth(0.465, 0.575, p);
  if (p < 0.70) return 1;
  if (p < 0.85) return 1 - smooth(0.70, 0.85, p);
  return 0;
}
export function rainbowAt(p){
  if (p < 0.545 || p > 0.80) return 0;
  return smooth(0.545, 0.60, p) * (1 - smooth(0.74, 0.80, p));
}
export function dripAt(p){
  if (p < 0.70 || p > 0.94) return 0;
  return smooth(0.70, 0.76, p) * (1 - smooth(0.90, 0.94, p));
}
export function waterfallAt(p){
  const burst = p > 0.30 && p < 0.545 ? smooth(0.30, 0.44, p) * (1 - smooth(0.47, 0.545, p)) : 0;
  const base = p < 0.55 ? 0.28 : lerp(0.28, 0.06, smooth(0.55, 0.75, p));
  return clamp(base + burst * 0.95, 0, 1.25);
}
export function mistAt(p){
  const breakMist = sunAt(p) * 0.85;
  const rainMist = clamp(rateAt(p) * 0.16, 0, 0.3);
  return clamp(breakMist + rainMist, 0, 1);
}

/** Advance the storm clock (wall dt) and refresh derived values. */
export function updateStorm(rawDt){
  S.elapsed += rawDt;
  if (S.scrubHold > 0) S.scrubHold -= rawDt;
  else if (S.autoPhase) S.phase = (S.phase + rawDt / S.cycle) % 1;
  const p = S.phase;

  S.rate = rateAt(p);
  S.sunBreak = sunAt(p);
  S.rainbow = rainbowAt(p);
  S.drip = dripAt(p);
  S.waterfall = waterfallAt(p);
  S.mist = mistAt(p);
  S.sparkle = S.sunBreak;

  // traveling sunline sweeps across the terrain during the break
  if (p >= 0.50 && p <= 0.735){
    U.uSunLine.value = lerp(-170, 170, (p - 0.50) / 0.235);
  } else {
    U.uSunLine.value = -1e4;
  }

  // slow wind rotation + gusts with rate
  const w = U.uWind.value;
  const ang = 0.4 + 0.35 * Math.sin(S.elapsed * 0.021);
  const str = 0.55 + S.rate * 0.55 + S.sunBreak * -0.25;
  w.set(Math.cos(ang) * str, Math.sin(ang * 1.3) * str);

  U.uPhase.value = p;
  U.uRainRate.value = S.rate;
  U.uSunBreak.value = S.sunBreak;
  U.uSparkle.value = S.sparkle;
  U.uDrip.value = S.drip;
  U.uWaterfall.value = S.waterfall;
}

export function setQuality(q){
  if (!QUALITY[q]) return;
  S.quality = q;
  S.limits = { ...QUALITY[q] };
}

/** Smoothly approach helpers */
export const M = { clamp, smooth, lerp };
