import * as THREE from 'three';
import { RAY_SPHERE, AIR_LUT_GLSL, TRUE_AIR_GLSL } from './airGlsl';

// Earth's air as it is, for the realistic mode: 100 km of it, half of it below 5.5 km, with the measured scattering
// of nitrogen and oxygen, of haze, and the ozone layer (values after Hillaire 2020 / Bruneton 2008). The career's
// Earth keeps its thick, painterly shell; this thin one needs finer sums, because near the horizon nearly all of the
// air along a ray lies in a short stretch of it.
//
// What is worked out once and kept in one small texture (uAirLut, 256 × 128, half floats):
//   rows 0..63   light left on the way from a height to the edge of space, by the direction's elevation
//   rows 64..95  light scattered more than once, by the Sun's elevation and the height (32 × 32, left)
//   rows 96..127 light of the whole sky on level ground, by the Sun's elevation and the height (64 × 32, left)
// The same numbers are read back once for the light on the ship (TrueAir.beam / sky).

const KM = 100;   // km per unit in the realistic mode

// In the terms of planets.js: shares of the shell, vertical optical depths
export const EARTH_AIR = {
  thickness: 100 / 6371,
  hR: 0.08, hM: 0.012,
  tauR: [0.0464, 0.1085, 0.2648], tauM: 0.0062, g: 0.8,
  sunE: 3.9, ground: 0.22,
  ozone: [0.0075, 0.021, 0.001],
  airglow: true,
  trueAir: true,
};

const BAKE_HEAD = /* glsl */ `
precision highp float;
varying vec2 vUv;
const float PI = 3.141592653589793;
uniform float uRadius;
uniform float uAtmoTop;
uniform float uHR;
uniform float uHM;
uniform vec3 uBetaR;
uniform float uBetaM;
uniform vec3 uOzone;
uniform float uGround;
uniform float uMieG;
${RAY_SPHERE}
float ozoneDensity(float h) { return max(0.0, 1.0 - abs(h / uHR - 3.1) / 1.9); }
vec3 extAt(float h) { return uBetaR * exp(-h / uHR) + vec3(uBetaM * 1.1 * exp(-h / uHM)) + uOzone * ozoneDensity(h); }
`;

const BAKE_TRANS = `${BAKE_HEAD}
void main() {
  vec2 q = (gl_FragCoord.xy - 0.5) / vec2(255.0, 63.0);
  float H = sqrt(uAtmoTop * uAtmoTop - uRadius * uRadius);
  float rho = H * q.y;
  float r = sqrt(rho * rho + uRadius * uRadius);
  float dMin = uAtmoTop - r;
  float dMax = rho + H;
  float d = dMin + q.x * (dMax - dMin);
  float mu = d < 1e-6 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 ro = vec3(0.0, r, 0.0);
  vec3 rd = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0);
  float tc = clamp(-r * mu, 0.0, d);
  vec3 od = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    float len = k == 0 ? tc : d - tc;
    float sg = k == 0 ? -1.0 : 1.0;
    for (int i = 0; i < 160; i++) {
      float x0 = float(i) / 160.0, x1 = float(i + 1) / 160.0;
      float a = len * x0 * x0, b = len * x1 * x1;
      float h = max(length(ro + rd * (tc + sg * 0.5 * (a + b))) - uRadius, 0.0);
      od += extAt(h) * (b - a);
    }
  }
  gl_FragColor = vec4(exp(-od), 1.0);
}`;

// Both need the transmittance rows already in place (read from a first picture)
const BAKE_MULTI = `${BAKE_HEAD}
${AIR_LUT_GLSL}
void main() {
  vec2 q = (gl_FragCoord.xy - vec2(0.5, 64.5)) / 31.0;
  float muS = q.x * 2.0 - 1.0;
  float h = max(q.y * q.y, 1e-5) * (uAtmoTop - uRadius) * 0.999;
  vec3 p = vec3(0.0, uRadius + h, 0.0);
  vec3 L = vec3(sqrt(max(0.0, 1.0 - muS * muS)), muS, 0.0);
  vec3 L2 = vec3(0.0), f2 = vec3(0.0);
  for (int i = 0; i < 128; i++) {
    float y = 1.0 - 2.0 * (float(i) + 0.5) / 128.0;
    float rad = sqrt(max(0.0, 1.0 - y * y));
    float phi = float(i) * 2.399963229728653;
    vec3 rd = vec3(cos(phi) * rad, y, sin(phi) * rad);
    vec2 tg = raySphere(p, rd, uRadius);
    bool ground = tg.x <= tg.y && tg.x > 0.0;
    float len = ground ? tg.x : raySphere(p, rd, uAtmoTop).y;
    vec3 T = vec3(1.0);
    for (int k = 0; k < 32; k++) {
      float x0 = float(k) / 32.0, x1 = float(k + 1) / 32.0;
      float a = len * x0 * x0, b = len * x1 * x1;
      vec3 s = p + rd * (0.5 * (a + b));
      float r = length(s);
      float hs = max(r - uRadius, 0.0);
      vec3 sca = uBetaR * exp(-hs / uHR) + vec3(uBetaM * exp(-hs / uHM));
      vec3 ext = extAt(hs);
      vec3 st = exp(-ext * (b - a));
      vec3 integ = T * sca * (1.0 - st) / max(ext, vec3(1e-9));
      float m = dot(s / r, L);
      L2 += integ * airTrans(hs, m, uRadius) * sunOver(hs, m, uRadius) / (4.0 * PI);
      f2 += integ;
      T *= st;
    }
    if (ground) {
      vec3 n = normalize(p + rd * len);
      float m = dot(n, L);
      L2 += T * airTrans(0.0, m, uRadius) * sunOver(0.0, m, uRadius) * max(m, 0.0) * uGround / PI;
    }
  }
  L2 /= 128.0;
  f2 /= 128.0;
  gl_FragColor = vec4(L2 / (1.0 - min(f2, vec3(0.95))), 1.0);
}`;

const BAKE_SKY = `${BAKE_HEAD}
#define MIE_SCA vec3(uBetaM)
#define MIE_EXT vec3(uBetaM * 1.1)
#define OZONE_EXT(o) (uOzone * (o))
const float uSunE = 1.0;
${AIR_LUT_GLSL}
${TRUE_AIR_GLSL}
void main() {
  vec2 q = (gl_FragCoord.xy - vec2(0.5, 96.5)) / vec2(63.0, 31.0);
  float mu = q.x * q.x * 1.3 - 0.3;
  float h = max(q.y * q.y, 1e-5) * (uAtmoTop - uRadius) * 0.999;
  vec3 p = vec3(0.0, uRadius + h, 0.0);
  vec3 L = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0);
  vec3 E = vec3(0.0);
  for (int i = 0; i < 96; i++) {
    // directions as a level surface sees them (cosine weighted)
    float u = (float(i) + 0.5) / 96.0;
    float y = sqrt(1.0 - u);
    float rad = sqrt(u);
    float phi = float(i) * 2.399963229728653;
    vec3 a, b;
    airRay(p, vec3(cos(phi) * rad, y, sin(phi) * rad), 1e9, L, uRadius, 24, a, b);
    E += a;
  }
  gl_FragColor = vec4(E / 96.0, 1.0);
}`;

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }';

export function bakeAirLut(renderer, u, atmo) {
  const W = 256, H = 128;
  const make = () => new THREE.WebGLRenderTarget(W, H, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  });
  const first = make();
  const target = make();
  const uniforms = {
    uRadius: u.uRadius, uAtmoTop: u.uAtmoTop, uHR: u.uHR, uHM: u.uHM, uBetaR: u.uBetaR, uBetaM: u.uBetaM, uOzone: u.uOzone,
    uMieG: u.uMieG, uGround: { value: atmo.ground ?? 0.2 }, uAirLut: { value: null },
  };
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1));
  quad.frustumCulled = false;
  scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = renderer.getRenderTarget();
  const auto = renderer.autoClear;
  renderer.autoClear = false;
  const draw = (frag, rt, x, y, w, h) => {
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    quad.material = mat;
    rt.viewport.set(x, y, w, h);
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    mat.dispose();
  };
  draw(BAKE_TRANS, first, 0, 0, 256, 64);
  draw(BAKE_TRANS, target, 0, 0, 256, 64);
  uniforms.uAirLut.value = first.texture;
  draw(BAKE_MULTI, target, 0, 64, 32, 32);
  draw(BAKE_MULTI, first, 0, 64, 32, 32);
  // (the sky's sum reads the first picture, which now holds both tables)
  draw(BAKE_SKY, target, 0, 96, 64, 32);
  target.viewport.set(0, 0, W, H);
  const raw = new Uint16Array(W * H * 4);
  renderer.readRenderTargetPixels(target, 0, 0, W, H, raw);
  renderer.setRenderTarget(prev);
  renderer.autoClear = auto;
  quad.geometry.dispose();
  first.dispose();
  const data = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = THREE.DataUtils.fromHalfFloat(raw[i]);
  return { texture: target.texture, data: new TrueAir(data, u.uRadius.value, u.uAtmoTop.value) };
}

// The table on the CPU: the beam of the Sun and the sky's light at a height, for the ship
export class TrueAir {
  constructor(data, R, top) {
    this.data = data;
    this.R = R;
    this.top = top;
  }

  tap(x, y, out) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const d = this.data;
    for (let c = 0; c < 3; c++) {
      const a = d[(y0 * 256 + x0) * 4 + c], b = d[(y0 * 256 + x0 + 1) * 4 + c];
      const e = d[((y0 + 1) * 256 + x0) * 4 + c], f = d[((y0 + 1) * 256 + x0 + 1) * 4 + c];
      out.setComponent(c, (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy);
    }
    return out;
  }

  // Share of the sunlight at height h (units) from elevation sine mu, the Earth's shadow included
  beam(h, mu, out) {
    const { R, top } = this;
    h = Math.max(h, 0);
    if (h >= top - R) return out.set(1, 1, 1).multiplyScalar(this.over(h, mu));
    const r = R + h;
    const H = Math.sqrt(top * top - R * R);
    const rho = Math.sqrt(h * (2 * R + h));
    const d = Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + top * top)));
    const x = THREE.MathUtils.clamp((d - (top - r)) / Math.max(rho + H - (top - r), 1e-6), 0, 1);
    this.tap(Math.min(x * 255, 254.999), Math.min((rho / H) * 63, 62.999), out);
    return out.multiplyScalar(this.over(h, mu));
  }

  over(h, mu) {
    const r = this.R + Math.max(h, 0);
    const hor = -Math.sqrt(Math.max(0, 1 - (this.R * this.R) / (r * r)));
    return THREE.MathUtils.smoothstep(mu - hor, -0.0052, 0.0052);
  }

  // Sky light on level ground over pi, for a Sun of strength 1
  sky(h, mu, out) {
    const x = Math.sqrt(THREE.MathUtils.clamp((mu + 0.3) / 1.3, 0, 1));
    const y = Math.sqrt(THREE.MathUtils.clamp(h / (this.top - this.R), 0, 1));
    return this.tap(Math.min(x * 63, 62.999), 96 + Math.min(y * 31, 30.999), out);
  }

  // How much air is about a height: 1 at the ground, 0 above about 60 km
  share(h) {
    return THREE.MathUtils.smoothstep(Math.exp((-h * KM) / 12), 0.006, 0.35);
  }
}
