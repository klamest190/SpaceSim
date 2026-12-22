import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { ATMOSPHERE_GLSL, ECLIPSE_GLSL } from './planetShaders';

// Earth's clouds as true volumes for the realistic mode: one can fly over them, into them, through them and stand
// below them. Where they are and how thick comes from the satellite's cloud map; the shape the map is too coarse to
// show comes from a block of billowing noise. Every ray is marched through the layer (about 2 to 12 km up) until
// the cloud in its way has swallowed it, with the sunlight traced from each step through the cloud above.
//
// Drawn at half the resolution into a picture of its own and laid over the planet, in front of or behind the
// mountains as the depth of the scene says. Far out (above about 2.500 km) the globe's own cloud shell takes over.

const FADE_KM = [1600, 2600];         // the volumes hand over to the shell between these heights
const NOISE_N = 96;

const COVER_GLSL = /* glsl */ `
uniform highp sampler3D uCloudNoise;  // r: billows on billows, g: finer curls
uniform mat3 uCloudInv;               // world orientation -> the cloud map's
uniform float uCloudAlt;
uniform float uCloudBase;
vec4 bsplineC(float t) {
  float t2 = t * t;
  float s = 1.0 - t;
  return vec4(s * s * s, 4.0 - 6.0 * t2 + 3.0 * t2 * t, 1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t2 * t, t2 * t) / 6.0;
}
// How much cloud the map has over a point (its pixels are 10 to 20 km: read smoothly). x: cover for the shapes,
// y: how much of the light a bird's eye view of it loses
vec2 cloudCover(vec3 d) {
  vec2 uv = vec2(atan(d.z, d.x) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5);
  vec2 size = vec2(textureSize(uAuxMap, 0));
  vec2 p = uv * size - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  vec4 wx = bsplineC(f.x);
  vec4 wy = bsplineC(f.y);
  vec2 sx = vec2(wx.x + wx.y, wx.z + wx.w);
  vec2 sy = vec2(wy.x + wy.y, wy.z + wy.w);
  vec2 ox = vec2(-0.5 + wx.y / sx.x, 1.5 + wx.w / sx.y);
  vec2 oy = vec2(-0.5 + wy.y / sy.x, 1.5 + wy.w / sy.y);
  float c = sy.x * (sx.x * textureLod(uAuxMap, (i + vec2(ox.x, oy.x)) / size, 0.0).g + sx.y * textureLod(uAuxMap, (i + vec2(ox.y, oy.x)) / size, 0.0).g)
          + sy.y * (sx.x * textureLod(uAuxMap, (i + vec2(ox.x, oy.y)) / size, 0.0).g + sx.y * textureLod(uAuxMap, (i + vec2(ox.y, oy.y)) / size, 0.0).g);
  // the map's haze is no cloud; only its brightest parts are closed decks
  return vec2(smoothstep(0.2, 1.0, c) * 0.92, clamp((c - 0.1) / 0.87, 0.0, 0.985));
}
float gBulge;     // set with the density: 0 in the folds between the billows .. 1 on their brows
// Density (0..1) at a point of the cloud frame pc (units); h: its height in the layer 0..1; foot: size of what a
// pixel can tell apart there (units)
float cloudDensity(vec3 pc, float h, vec2 cover, float foot, bool fine) {
  float cov = cover.x;
  gBulge = 0.5;
  // from far off a pixel holds many clouds: their average, as thick as the map has it
  float far = smoothstep(0.004, 0.022, foot);
  if (cov < 0.02 && (far <= 0.0 || cover.y <= 0.01)) return 0.0;
  float lod = (log2(foot * 2.4 * ${NOISE_N.toFixed(1)}));
  vec4 big = textureLod(uCloudNoise, pc * 0.37 + 0.17, lod - 2.7);     // 270 km: what kind of cloud
  vec4 a = textureLod(uCloudNoise, pc * 2.4 + big.rgb * 0.35, lod);              // 42 km
  vec4 b = textureLod(uCloudNoise, pc * 10.3 + a.gbr * 0.3, lod + 2.1);          // 10 km
  // here smooth decks, there heaps
  float heap = smoothstep(0.25, 0.75, big.g);
  float shape = mix(a.r * 0.8 + b.r * 0.2 + 0.12, a.r * 0.45 + b.r * 0.55, heap);
  // thin cover stays low and flat, thick cover towers
  float top = 0.14 + 0.62 * cov * cov * mix(0.45, 1.15, heap) + 0.24 * (a.g - 0.4) * heap;
  float prof = smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(top * 0.5, max(top, 0.08), h));
  float d = (shape * prof - (1.0 - cov) * 0.78) / max(0.25 + 0.5 * cov, 0.1);
  if (d > 0.0 && fine) {
    float c = textureLod(uCloudNoise, pc * 41.0, lod + 4.1).g;      // 2,4 km
    float e = textureLod(uCloudNoise, pc * 149.0, lod + 5.95).g;    // 0,7 km
    float wisp = c * 0.65 + e * 0.35;
    gBulge = clamp((b.g * 0.35 + wisp * 0.65 - 0.2) * 1.7, 0.0, 1.0);
    d -= (1.0 - wisp) * 0.55 * (1.0 - min(d * 0.8, 1.0));
    if (foot < 0.0012 && d > 0.0) {
      // close by: tufts of a hundred metres and less, and no more hard skin
      float f = textureLod(uCloudNoise, pc * 900.0, lod + 8.55).g;
      float g = textureLod(uCloudNoise, pc * 4100.0, lod + 10.7).g;
      float k = 1.0 - smoothstep(0.0002, 0.0012, foot);
      gBulge = mix(gBulge, clamp(gBulge * 0.6 + (f * 0.65 + g * 0.35 - 0.2) * 0.7, 0.0, 1.0), k);
      d -= (1.0 - f * 0.65 - g * 0.35) * 0.4 * k * (1.0 - min(d * 1.2, 1.0));
    }
  }
  d = clamp(d, 0.0, 1.0);
  // thin cover is thin cloud
  d *= mix(0.12, 1.0, smoothstep(0.0, 0.45, cov));
  if (far > 0.0) {
    float tip = 0.12 + 0.5 * cover.y * cover.y + 0.15 * (a.r - 0.4) + 0.1 * (b.r - 0.4) * heap;
    float lay = smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(tip * 0.5, max(tip, 0.08), h));
    float od = -log(1.0 - cover.y * (0.8 + 0.4 * (b.r - 0.5) + 0.2 * a.r));
    gBulge = mix(gBulge, clamp(0.1 + cover.y * 0.45 + (a.r - 0.35) * 0.8 + (b.r - 0.35) * 0.5 + (big.r - 0.4) * 0.6, 0.0, 1.0), far);
    d = mix(d, clamp(od * lay / (190.0 * max(tip, 0.08) * 0.75), 0.0, 1.0), far);
  }
  return d;
}
`;

// For the ground: the share of the sunlight the clouds let through to P. Needs uAuxMap, uRadius, PI
export const CLOUD_SHADOW_GLSL = /* glsl */ `
uniform float uCloudVol;              // 1: clouds are volumes here, 0: the shell
${COVER_GLSL}
float cloudShadowAt(vec3 P, vec3 L, vec3 o, float distM) {
  vec3 up = normalize(P);
  float geo = max(dot(up, L), 0.12);
  float depth = uCloudAlt - uCloudBase;
  float od = 0.0;
  float foot = max(distM * 1.2e-8, 0.0015);
  for (int i = 0; i < 3; i++) {
    float h = i == 0 ? 0.07 : i == 1 ? 0.16 : 0.34;
    float rise = max(uCloudBase + h * depth - (length(P) - uRadius), 0.0);
    vec3 q = P + L * rise / geo;
    vec3 pc = uCloudInv * q;
    od += cloudDensity(pc, h, cloudCover(normalize(pc)), foot, false) * (i == 2 ? 2.0 : 1.0);
  }
  return 0.12 + 0.88 * exp(-od * 3.2);
}
`;

const NOISE_FRAG = /* glsl */ `
precision highp float;
uniform float uZ;
varying vec2 vUv;
vec3 h3(vec3 p) {
  p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
  return fract(sin(p) * 43758.5453123);
}
// Worley: 1 in the middle of a cell's bubble, 0 between them; repeats after n cells
float worley(vec3 p, float n) {
  p *= n;
  vec3 i = floor(p), f = fract(p);
  float d = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 r = g + h3(mod(i + g, n)) - f;
    d = min(d, dot(r, r));
  }
  return 1.0 - min(sqrt(d), 1.0);
}
float grad(vec3 p, float n) {
  p *= n;
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float s = 0.0;
  for (int x = 0; x <= 1; x++) for (int y = 0; y <= 1; y++) for (int z = 0; z <= 1; z++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 w = mix(1.0 - u, u, g);
    s += w.x * w.y * w.z * dot(h3(mod(i + g, n)) * 2.0 - 1.0, f - g);
  }
  return s;
}
void main() {
  vec3 p = vec3(vUv, uZ);
  float pn = grad(p, 4.0) * 0.6 + grad(p, 8.0) * 0.3 + grad(p, 16.0) * 0.15;
  float w1 = worley(p, 4.0) * 0.625 + worley(p, 8.0) * 0.25 + worley(p, 16.0) * 0.125;
  float w2 = worley(p, 8.0) * 0.625 + worley(p, 16.0) * 0.25 + worley(p, 32.0) * 0.125;
  // Perlin noise swollen into cauliflower by the bubbles
  float pw = clamp(0.5 + pn * 0.9, 0.0, 1.0);
  pw = clamp((pw - (1.0 - w1) * 0.55) / (1.0 - (1.0 - w1) * 0.55) * 1.15 + 0.1, 0.0, 1.0);
  gl_FragColor = vec4(pw, w2, w1, 1.0);
}`;

const QUAD_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DEPTH_GLSL = /* glsl */ `
uniform highp sampler2D uDepth;
uniform float uLogFar;                // log2(far + 1)
// distance along the view axis of what is drawn at a pixel (units); huge where there is only sky
float sceneW(vec2 uv) {
  float d = textureLod(uDepth, uv, 0.0).r;
  return d >= 0.99999 ? 1e9 : exp2(d * uLogFar) - 1.0;
}`;

const MARCH_FRAG = /* glsl */ `
precision highp float;
#include <common>
varying vec2 vUv;
uniform sampler2D uAuxMap;
uniform vec3 uCamLocal;
uniform vec3 uSunDir;
uniform float uRadius;
uniform float uLight;
uniform mat3 uCamRot;
uniform vec2 uTan;                    // half the view's width and height at distance 1
uniform float uPixel;                 // a pixel's angle
uniform float uWeight;
uniform float uTime;
${DEPTH_GLSL}
${ATMOSPHERE_GLSL}
${ECLIPSE_GLSL}
${COVER_GLSL}
#define SIGMA 2600.0                  // extinction per unit at full density: 26 per km
float hg(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * mu, 1e-3), 1.5);
}
void main() {
  vec3 dv = vec3((vUv * 2.0 - 1.0) * uTan, -1.0);
  float dl = length(dv);
  vec3 rd = uCamRot * (dv / dl);
  vec3 ro = uCamLocal;
  float Rb = uRadius + uCloudBase;
  float Rt = uRadius + uCloudAlt;
  float depth = Rt - Rb;
  gl_FragColor = vec4(0.0);
  vec2 tt = raySphere(ro, rd, Rt);
  if (tt.y <= 0.0 || tt.x > tt.y) return;
  float rc = length(ro);
  float t0 = max(tt.x, 0.0);
  float t1 = tt.y;
  vec2 tb = raySphere(ro, rd, Rb);
  if (rc < Rb) t0 = max(t0, tb.y);
  else if (tb.x > 0.0 && tb.x < tb.y) t1 = min(t1, tb.x);
  t1 = min(t1, sceneW(vUv) * dl);
  if (hitsSphere(ro, rd, uRadius * 0.9999)) t1 = min(t1, raySphere(ro, rd, uRadius * 0.9999).x);
  t1 = min(t1, t0 + 6.0);
  if (t1 <= t0) return;

  vec3 L = uSunDir;
  float mu = dot(rd, L);
  float path = t1 - t0;
  float dt0 = clamp(path / 56.0, 0.0006, 0.005);
  // ordered jitter, 4 × 4: the blur afterwards averages exactly one set of it
  vec2 px = floor(gl_FragCoord.xy);
  float jit = fract(52.9829189 * fract(dot(mod(px, 4.0) + 0.5, vec2(0.06711056, 0.00583715)) * 3.7));
  jit = (mod(px.x, 4.0) * 4.0 + mod(px.y + floor(mod(px.x, 4.0) * 2.5), 4.0) + 0.5) / 16.0;
  float t = t0 + dt0 * jit;
  float T = 1.0;
  vec3 sum = vec3(0.0);
  float tSum = 0.0;
  float gap = 1.0;
  vec3 mid = normalize(ro + rd * (t0 + min(path * 0.3, 0.5)));
  // broad light of many bounces, and the silver lining towards the Sun
  float ph0 = mix(hg(mu, 0.8), hg(mu, -0.25), 0.45);
  float ph1 = mix(hg(mu, 0.4), hg(mu, -0.12), 0.45);
  float ph2 = 1.0;
  // long strides through clear air; where one lands in cloud, back, and on in short ones
  float inside = 0.0;
  float last = 0.0;
  for (int i = 0; i < 120; i++) {
    if (t >= t1 || T < 0.012) break;
    float stride = dt0 + 0.036 * (t - t0);
    float dt = inside > 0.0 ? max(stride * 0.2, 0.0005) : stride * gap;
    dt = min(dt, t1 - t + 1e-6);
    vec3 p = ro + rd * t;
    float r = length(p);
    float h = (r - Rb) / depth;
    vec3 pc = uCloudInv * p;
    vec2 cov = cloudCover(pc / r);
    float foot = max(t * uPixel, dt * 0.12);
    float d = cloudDensity(pc, h, cov, foot, true);
    float brow = mix(0.58, 1.08, gBulge);
    if (d <= 0.001) {
      inside -= 1.0;
      gap = cov.y < 0.02 ? 2.2 : min(gap + 0.2, 1.6);
    } else if (inside <= 0.0 && last > 0.0) {
      t -= last * 0.85;
      inside = 7.0;
      last = 0.0;
      continue;
    } else {
      inside = 7.0;
      gap = 1.0;
      // how much cloud lies towards the Sun
      float od = 0.0;
      float s = 0.0012;
      float ls = 0.0;
      for (int j = 0; j < 5; j++) {
        vec3 q = p + L * (ls + s * 0.5);
        float rq = length(q);
        float hq = (rq - Rb) / depth;
        if (hq > 1.0) break;
        vec3 qc = uCloudInv * q;
        od += cloudDensity(qc, hq, cov, max(foot, s * 0.3), j < 2) * s;
        ls += s;
        s *= 2.1;
      }
      od *= SIGMA;
      vec3 up = p / r;
      float geo = dot(up, L);
      float hA = r - uRadius;
      vec3 beam = vec3(1.08) * uLight * airTrans(hA, geo, uRadius) * sunOver(hA, geo, uRadius);
      // the light inside a cloud has come many ways, not only straight through the reddening air
      beam = mix(beam, vec3(dot(beam, vec3(0.3, 0.5, 0.2))), 0.5);
      float ms = 0.62 * exp(-od) * min(ph0, 3.0) + 0.55 * exp(-od * 0.22) * ph1 + 0.46 * exp(-od * 0.035) * ph2;
      // freshly lit edges look a little darker than the body behind them
      float powder = 1.0 - 0.45 * exp(-d * 9.0 - od * 0.6);
      vec3 sky = skyLight(hA, geo, uRadius) * uSunE;
      vec3 S = (beam * ms * powder + sky * (0.7 + 0.8 * clamp(h * 1.6, 0.0, 1.0)) + beam * max(geo, 0.0) * 0.1) * brow;
      float st = exp(-d * SIGMA * dt);
      sum += T * (1.0 - st) * S;
      tSum += T * (1.0 - st) * t;
      T *= st;
    }
    last = dt;
    t += dt;
  }
  float a = 1.0 - T;
  if (a < 0.003) return;
  sum *= eclipse(mid * uRadius, L);
  vec3 ins, tr;
  airRay(ro, rd, tSum / a, L, uRadius, 10, ins, tr);
  // (the long way through the air at the horizon would leave only red of the white)
  tr = mix(tr, vec3(dot(tr, vec3(0.3333))), 0.55);
  vec3 col = sum * tr + ins * a;
  gl_FragColor = vec4(max(col, vec3(0.0)), a) * uWeight;
}`;

const MIX_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D uClouds;
uniform vec2 uTexel;                  // of the cloud picture
${DEPTH_GLSL}
void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  float w0 = sceneW(vUv);
  vec4 sum = vec4(0.0);
  float tot = 0.0;
  for (int i = 0; i < 4; i++) {
    for (int j = 0; j < 4; j++) {
      vec2 uv = vUv + (vec2(float(i), float(j)) - 1.5) * uTexel;
      float w = sceneW(uv);
      // not across the edge of a mountain
      float k = exp(-abs(log(w + 1e-5) - log(w0 + 1e-5)) * 6.0) + 1e-4;
      sum += textureLod(uClouds, uv, 0.0) * k;
      tot += k;
    }
  }
  sum /= tot;
  gl_FragColor = vec4(base.rgb * (1.0 - sum.a) + sum.rgb, base.a);
}`;

export class EarthClouds extends Pass {
  constructor(sim) {
    super();
    this.sim = sim;
    this.earth = sim.earth;
    this.weight = 0;
    this.enabled = false;
    this.needsSwap = true;
    const u = this.earth.body.uniforms;
    this.noise = null;
    this.noiseSlot = { value: null };
    this.shadowUniforms = { uCloudNoise: this.noiseSlot, uCloudVol: { value: 0 } };
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    const shared = { uDepth: { value: null }, uLogFar: { value: 1 } };
    this.march = new THREE.ShaderMaterial({
      defines: { ...this.earth.body.atmoDefines },
      uniforms: {
        ...u, ...this.shadowUniforms, ...shared,
        uCamRot: { value: new THREE.Matrix3() }, uTan: { value: new THREE.Vector2(1, 1) }, uPixel: { value: 0.001 }, uWeight: { value: 1 },
      },
      vertexShader: QUAD_VERT, fragmentShader: MARCH_FRAG, depthTest: false, depthWrite: false,
    });
    this.mixer = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uClouds: { value: this.rt.texture }, uTexel: { value: new THREE.Vector2() }, ...shared },
      vertexShader: QUAD_VERT, fragmentShader: MIX_FRAG, depthTest: false, depthWrite: false,
    });
    this.shared = shared;
    this.quad = new FullScreenQuad(this.march);
    this.bakeNoise(sim.renderer);
  }

  bakeNoise(renderer) {
    const N = NOISE_N;
    const rt = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false });
    rt.texture.wrapS = rt.texture.wrapT = rt.texture.wrapR = THREE.RepeatWrapping;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.generateMipmaps = true;
    const mat = new THREE.ShaderMaterial({ uniforms: { uZ: { value: 0 } }, vertexShader: QUAD_VERT, fragmentShader: NOISE_FRAG, depthTest: false, depthWrite: false });
    const quad = new FullScreenQuad(mat);
    const prev = renderer.getRenderTarget();
    for (let i = 0; i < N; i++) {
      mat.uniforms.uZ.value = (i + 0.5) / N;
      renderer.setRenderTarget(rt, i);
      quad.render(renderer);
    }
    renderer.setRenderTarget(prev);
    quad.dispose();
    mat.dispose();
    this.noiseSlot.value = rt.texture;
  }

  // Each frame, once the planet's uniforms are set: how much of the clouds is drawn as volumes
  update(altKm) {
    const on = !this.sim.away;
    this.weight = on ? 1 - THREE.MathUtils.smoothstep(altKm, FADE_KM[0], FADE_KM[1]) : 0;
    this.enabled = this.weight > 0.001;
    this.shadowUniforms.uCloudVol.value = this.weight;
    const shell = this.earth.body.clouds;
    shell.visible = this.weight < 0.999;
    this.earth.body.uniforms.uCloudShell.value = 1 - this.weight;
  }

  setSize(w, h) {
    // (on large screens no finer than about 500 lines: clouds are soft, the rays costly)
    const k = Math.min(0.5, 500 / h);
    const W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
    this.rt.setSize(W, H);
    this.mixer.uniforms.uTexel.value.set(1 / W, 1 / H);
    this.res = H;
  }

  render(renderer, writeBuffer, readBuffer) {
    const cam = this.sim.camera;
    const m = this.march.uniforms;
    this.shared.uDepth.value = readBuffer.depthTexture;
    this.shared.uLogFar.value = Math.log2(cam.far + 1);
    m.uCamRot.value.setFromMatrix4(cam.matrixWorld);
    const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    m.uTan.value.set(tan * cam.aspect, tan);
    m.uPixel.value = (2 * tan) / (this.res || 450);
    m.uWeight.value = this.weight;
    this.quad.material = this.march;
    renderer.setRenderTarget(this.rt);
    this.quad.render(renderer);
    this.mixer.uniforms.tDiffuse.value = readBuffer.texture;
    this.quad.material = this.mixer;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}
