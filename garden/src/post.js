// The standing post effect: shallow macro depth-of-field with creamy bokeh, HDR bloom,
// traveling-sun flare, ACES grade — this is what sells the millimeter scale.
import {
  WebGLRenderTarget, DepthTexture, UnsignedIntType, DepthFormat, HalfFloatType,
  LinearFilter, ShaderMaterial, Mesh, PlaneGeometry, OrthographicCamera, Scene,
  Vector2, NoColorSpace,
} from 'three';
import { U, S } from './state.js';

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// ---------------------------------------------------------------- bright pass
const BRIGHT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tSrc;
uniform float uThreshold;
void main(){
  vec3 c = texture2D(tSrc, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = max(0.0, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * k, 1.0);
}
`;

// ---------------------------------------------------------------- separable blur
const BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tSrc;
uniform vec2 uDir;      // texel-space direction
void main(){
  vec3 acc = texture2D(tSrc, vUv).rgb * 0.227027;
  vec2 o1 = uDir * 1.3846153846;
  vec2 o2 = uDir * 3.2307692308;
  acc += texture2D(tSrc, vUv + o1).rgb * 0.3162162162;
  acc += texture2D(tSrc, vUv - o1).rgb * 0.3162162162;
  acc += texture2D(tSrc, vUv + o2).rgb * 0.0702702703;
  acc += texture2D(tSrc, vUv - o2).rgb * 0.0702702703;
  gl_FragColor = vec4(acc, 1.0);
}
`;

// ---------------------------------------------------------------- composite
function compositeFrag(samples){
  return /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene, tDepth, tBloom;
uniform vec2 uResolution;
uniform float uNear, uFar;
uniform float uFocus;          // focus distance (world units)
uniform float uAperture;       // blur strength
uniform float uMaxBlur;        // pixels
uniform float uBloomAmt;
uniform float uTime, uSunBreak, uSparkle;
uniform vec2 uSunScreen;       // sun position in uv (-10 offscreen)
uniform vec3 uSunColor;
uniform float uExposure;
uniform float uVignette;

float viewZof(float d){
  // perspective depth [0,1] → view-space z (negative)
  return (uNear * uFar) / ((uFar - uNear) * d - uFar);
}
float cocOf(float viewZ){
  float dist = -viewZ;
  // macro bokeh: near field blooms fast, far field settles
  float c = abs(dist - uFocus) / max(dist, 0.001);
  c *= uAperture;
  // stronger blur in front of the focal plane (classic macro look)
  if (dist < uFocus) c *= 1.6;
  return clamp(c, 0.0, 1.0);
}
vec3 aces(vec3 x){
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float hash12g(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main(){
  vec2 texel = 1.0 / uResolution;

  // ---- depth & CoC
  float d = texture2D(tDepth, vUv).x;
  float viewZ = viewZof(d);
  float coc = cocOf(viewZ);
  float blurPx = coc * uMaxBlur;

  // ---- scene fetch with light FXAA when sharp
  vec3 center = texture2D(tScene, vUv).rgb;
  if (blurPx < 1.2){
    vec3 n = texture2D(tScene, vUv + vec2(0.0, texel.y)).rgb;
    vec3 s = texture2D(tScene, vUv - vec2(0.0, texel.y)).rgb;
    vec3 e = texture2D(tScene, vUv + vec2(texel.x, 0.0)).rgb;
    vec3 w = texture2D(tScene, vUv - vec2(texel.x, 0.0)).rgb;
    float lc = dot(center, vec3(0.299, 0.587, 0.114));
    float ln = dot(n, vec3(0.299, 0.587, 0.114));
    float ls = dot(s, vec3(0.299, 0.587, 0.114));
    float le = dot(e, vec3(0.299, 0.587, 0.114));
    float lw = dot(w, vec3(0.299, 0.587, 0.114));
    float mx = max(lc, max(max(ln, ls), max(le, lw)));
    float mn = min(lc, min(min(ln, ls), min(le, lw)));
    float contrast = mx - mn;
    if (contrast > 0.16){
      vec2 dir = vec2(-(ln - ls), le - lw);
      dir = normalize(dir + 1e-5) * texel * 1.4;
      vec3 a = texture2D(tScene, vUv + dir).rgb;
      vec3 b = texture2D(tScene, vUv - dir).rgb;
      center = mix(center, (a + b) * 0.5, 0.45);
    }
  }

  // ---- bokeh gather (golden-spiral taps; count set by quality)
  vec3 color = center;
  if (blurPx > 1.0){
    const int N = __SAMPLES__;
    float total = 1.0;
    vec3 acc = center;
    float rot = hash12g(vUv * uResolution) * 6.2831;
    float cr = cos(rot), sr = sin(rot);
    for (int i = 0; i < N; i++){
      float fi = float(i) + 0.5;
      // golden-angle spiral → creamy disc
      float ang = fi * 2.399963 + rot;
      float rad = sqrt(fi / float(N));
      vec2 off = vec2(cos(ang), sin(ang)) * rad * blurPx * texel;
      vec2 uv2 = vUv + off;
      float d2 = texture2D(tDepth, uv2).x;
      float coc2 = cocOf(viewZof(d2)) * uMaxBlur;
      // avoid sharp foreground bleeding into blur (weight by tap's own CoC)
      float w = clamp(coc2 / max(blurPx, 0.001), 0.15, 1.0);
      // slight ring bias for that bokeh disc look
      w *= 0.75 + 0.5 * rad;
      acc += texture2D(tScene, uv2).rgb * w;
      total += w;
    }
    color = acc / total;
  }

  // ---- bloom
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  color += bloom * uBloomAmt;

  // ---- sun flare during the break (radial god-streaks)
  if (uSunBreak > 0.01 && uSunScreen.x > -5.0){
    vec2 toSun = uSunScreen - vUv;
    float dist = length(toSun * vec2(uResolution.x / uResolution.y, 1.0));
    vec3 streak = vec3(0.0);
    for (int i = 1; i <= 6; i++){
      float t = float(i) / 6.0;
      vec2 suv = vUv + toSun * t * 0.55;
      streak += texture2D(tBloom, suv).rgb;
    }
    streak /= 6.0;
    float fall = exp(-dist * 2.6);
    color += uSunColor * (streak * 2.0 + 0.06) * fall * uSunBreak * 0.8;
  }

  // ---- grade
  color *= uExposure;
  color = aces(color);
  // gentle filmic lift: warm highlights, green shadows
  color = pow(color, vec3(0.96, 0.98, 1.0));
  color += vec3(0.012, 0.02, 0.012) * (1.0 - color);
  color = mix(color, color * vec3(1.04, 1.0, 0.94), smoothstep(0.55, 1.0, dot(color, vec3(0.33))));

  // vignette + grain
  vec2 vg = vUv - 0.5;
  float vig = 1.0 - dot(vg, vg) * uVignette;
  color *= vig;
  color += (hash12g(vUv * uResolution + fract(uTime) * 371.0) - 0.5) * 0.022;

  // linear → sRGB
  color = clamp(color, 0.0, 1.0);
  vec3 srgb = mix(color * 12.92, 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
  gl_FragColor = vec4(srgb, 1.0);
}
`;
}

// exported for headless validation
export const POST_SHADERS = { FS_VERT, BRIGHT_FRAG, BLUR_FRAG, compositeFrag };

export class Post {
  constructor(renderer, camera, scene){
    this.renderer = renderer;
    this.camera = camera;
    this.scene = scene;
    this.fsScene = new Scene();
    this.fsCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new Mesh(new PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false;
    this.fsScene.add(this.quad);

    this.focus = 18;
    this.focusTarget = 18;
    this.samples = { high: 24, medium: 16, low: 10 };

    this._buildTargets(1, 1);
    this._buildMaterials();
  }

  _buildTargets(w, h){
    const r = this.renderer;
    if (this.rt){ this.rt.dispose(); this.bright.dispose(); this.blurA.dispose(); this.blurB.dispose(); }
    const depthTexture = new DepthTexture(Math.max(2, w), Math.max(2, h));
    depthTexture.type = UnsignedIntType;
    depthTexture.format = DepthFormat;
    this.rt = new WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
      type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter,
      depthBuffer: true, depthTexture,
    });
    this.rt.texture.colorSpace = NoColorSpace;
    const bw = Math.max(2, Math.floor(w * S.limits.bloomScale));
    const bh = Math.max(2, Math.floor(h * S.limits.bloomScale));
    this.bright = new WebGLRenderTarget(bw, bh, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter });
    this.blurA = new WebGLRenderTarget(bw, bh, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter });
    this.blurB = new WebGLRenderTarget(bw, bh, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter });
    this.w = w; this.h = h;
  }

  _buildMaterials(){
    const mk = (frag, uniforms) => new ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false,
    });
    this.brightMat = mk(BRIGHT_FRAG, {
      tSrc: { value: null }, uThreshold: { value: 0.82 },
    });
    this.blurMat = mk(BLUR_FRAG, {
      tSrc: { value: null }, uDir: { value: new Vector2() },
    });
    this._rebuildComposite();
  }

  _rebuildComposite(){
    const n = this.samples[S.quality] || 16;
    if (this.compMat) this.compMat.dispose();
    this.compMat = new ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: compositeFrag(n).replace('__SAMPLES__', String(n)),
      uniforms: {
        tScene: { value: this.rt ? this.rt.texture : null },
        tDepth: { value: this.rt ? this.rt.depthTexture : null },
        tBloom: { value: this.blurA.texture },
        uResolution: { value: new Vector2(1, 1) },
        uNear: { value: 0.05 }, uFar: { value: 1600 },
        uFocus: { value: 18 }, uAperture: { value: 0.85 },
        uMaxBlur: { value: 26 },
        uBloomAmt: { value: 0.75 },
        uTime: U.uRawTime, uSunBreak: U.uSunBreak, uSparkle: U.uSparkle,
        uSunScreen: { value: new Vector2(-10, -10) },
        uSunColor: U.uSunColor,
        uExposure: { value: 1.18 },
        uVignette: { value: 0.85 },
      },
      depthTest: false, depthWrite: false,
    });
    if (this.compMat.uniforms.tScene && this.rt){
      this.compMat.uniforms.tScene.value = this.rt.texture;
      this.compMat.uniforms.tDepth.value = this.rt.depthTexture;
    }
  }

  setQuality(){
    this._rebuildComposite();
  }

  setSize(w, h, dpr){
    const pw = Math.max(2, Math.floor(w * dpr));
    const ph = Math.max(2, Math.floor(h * dpr));
    if (pw === this.w && ph === this.h && this._dpr === dpr) return;
    this._dpr = dpr;
    this._buildTargets(pw, ph);
    this._rebuildComposite();
    this.compMat.uniforms.uResolution.value.set(pw, ph);
    this._pw = pw; this._ph = ph;
  }

  setFocus(f){ this.focusTarget = f; }

  render(dt, sunScreen){
    const r = this.renderer;

    // smooth focus pull (autofocus breathes gently, macro-style)
    this.focus += (this.focusTarget - this.focus) * Math.min(1, dt * 3.2);

    // 1) scene → rt
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(this.scene, this.camera);

    // 2) bright pass
    this.brightMat.uniforms.tSrc.value = this.rt.texture;
    this._pass(this.brightMat, this.bright);

    // 3) blur ping-pong (two iterations)
    const bw = this.bright.width, bh = this.bright.height;
    this.blurMat.uniforms.tSrc.value = this.bright.texture;
    this.blurMat.uniforms.uDir.value.set(1.6 / bw, 0);
    this._pass(this.blurMat, this.blurA);
    this.blurMat.uniforms.tSrc.value = this.blurA.texture;
    this.blurMat.uniforms.uDir.value.set(0, 1.6 / bh);
    this._pass(this.blurMat, this.blurB);
    this.blurMat.uniforms.tSrc.value = this.blurB.texture;
    this.blurMat.uniforms.uDir.value.set(3.2 / bw, 0);
    this._pass(this.blurMat, this.blurA);

    // 4) composite → screen
    const u = this.compMat.uniforms;
    u.tScene.value = this.rt.texture;
    u.tDepth.value = this.rt.depthTexture;
    u.tBloom.value = this.blurA.texture;
    u.uFocus.value = this.focus;
    u.uNear.value = this.camera.near;
    u.uFar.value = this.camera.far;
    if (sunScreen) u.uSunScreen.value.copy(sunScreen);
    r.setRenderTarget(null);
    this._draw(this.compMat);
  }

  _pass(mat, target){
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.fsCam);
  }
  _draw(mat){
    this.quad.material = mat;
    this.renderer.render(this.fsScene, this.fsCam);
  }
}
