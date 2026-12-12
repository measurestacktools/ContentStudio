// Shared GLSL snippets: hashes, noise, cellular patterns, fog.
// Injected into custom ShaderMaterials via template strings.

export const NOISE = /* glsl */ `
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++){
    v += a * vnoise(p);
    p = r * p * 2.03 + 11.7;
    a *= 0.5;
  }
  return v;
}
float fbm3(vec2 p){
  float v = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++){
    v += a * vnoise(p);
    p = r * p * 2.11 + 7.3;
    a *= 0.5;
  }
  return v;
}
// Cellular / worley: returns vec3(F1, F2, cellHash)
vec3 worley(vec2 p){
  vec2 n = floor(p), f = fract(p);
  float f1 = 8.0, f2 = 8.0, id = 0.0;
  for (int j = -1; j <= 1; j++){
    for (int i = -1; i <= 1; i++){
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      float d = length(g + o - f);
      if (d < f1){ f2 = f1; f1 = d; id = hash12(n + g); }
      else if (d < f2){ f2 = d; }
    }
  }
  return vec3(f1, f2, id);
}
`;

export const FOG = /* glsl */ `
uniform vec3 uFogColor;
uniform float uFogDensity;
vec3 applyFog(vec3 col, float dist){
  float f = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  return mix(col, uFogColor, clamp(f, 0.0, 1.0));
}
`;

// Common uniforms shared by most world shaders (bound manually to each material).
import { Vector2, Vector3, Color } from 'three';
import { U } from './state.js';

export function worldUniforms(extra = {}){
  return Object.assign({
    uTime: U.uTime,
    uPhase: U.uPhase,
    uRainRate: U.uRainRate,
    uSunBreak: U.uSunBreak,
    uSunLine: U.uSunLine,
    uSunDir: U.uSunDir,
    uSunColor: U.uSunColor,
    uSkyHorizon: U.uSkyHorizon,
    uFogColor: U.uFogColor,
    uFogDensity: U.uFogDensity,
    uWind: U.uWind,
    uSparkle: U.uSparkle,
    uCamPos: U.uCamPos,
  }, extra);
}

export const SUN_DIR = new Vector3(0.30, 0.44, 0.85).normalize();
