// GLSL of the realistic mode's thin, true air over Earth (trueAir.js makes the table it reads), and the ray against
// a sphere that all the planet shaders share.

// Ray against a sphere at the origin: entry and exit distance, or (1e9, -1e9) on a miss
export const RAY_SPHERE = /* glsl */ `
vec2 raySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float d = b * b - c;
  if (d < 0.0) return vec2(1e9, -1e9);
  d = sqrt(d);
  return vec2(-b - d, -b + d);
}

// Whether a ray from ro along rd runs into the sphere ahead of it
bool hitsSphere(vec3 ro, vec3 rd, float r) {
  vec2 t = raySphere(ro, rd, r);
  return t.x <= t.y && t.y > 0.0;
}
`;

// Reading the table; needs uAtmoTop. radius: the ground's
export const AIR_LUT_GLSL = /* glsl */ `
uniform sampler2D uAirLut;
// Share of the sunlight left at height h above the ground, coming from elevation sine mu (the planet's own shadow
// not included)
vec3 airTrans(float h, float mu, float radius) {
  h = max(h, 0.0);
  float r = radius + h;
  float top2 = uAtmoTop * uAtmoTop - radius * radius;
  float H = sqrt(top2);
  float rho = sqrt(max(0.0, h * (2.0 * radius + h)));
  float disc = r * r * (mu * mu - 1.0) + uAtmoTop * uAtmoTop;
  float d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  float dMin = uAtmoTop - r;
  float dMax = rho + H;
  vec2 uv = vec2(clamp((d - dMin) / max(dMax - dMin, 1e-6), 0.0, 1.0), clamp(rho / H, 0.0, 1.0));
  uv = (uv * vec2(255.0, 63.0) + 0.5) / vec2(256.0, 128.0);
  return textureLod(uAirLut, uv, 0.0).rgb;
}
// The Sun over the horizon of a point at height h: 1, below it: 0, its disc cut by it in between
float sunOver(float h, float mu, float radius) {
  float r = radius + max(h, 0.0);
  float hor = -sqrt(max(0.0, 1.0 - (radius * radius) / (r * r)));
  return smoothstep(-0.0052, 0.0052, mu - hor);
}
vec3 airMulti(float h, float mu, float radius) {
  vec2 uv = vec2(clamp(mu * 0.5 + 0.5, 0.0, 1.0), sqrt(clamp(h / (uAtmoTop - radius), 0.0, 1.0)));
  uv = (uv * 31.0 + vec2(0.5, 64.5)) / vec2(256.0, 128.0);
  return textureLod(uAirLut, uv, 0.0).rgb;
}
// Sky light on level ground over pi (times uSunE), from mu -0.3 to 1
vec3 skyLight(float h, float mu, float radius) {
  float x = clamp((mu + 0.3) / 1.3, 0.0, 1.0);
  vec2 uv = vec2(sqrt(x), sqrt(clamp(h / (uAtmoTop - radius), 0.0, 1.0)));
  uv = (uv * vec2(63.0, 31.0) + vec2(0.5, 96.5)) / vec2(256.0, 128.0);
  return textureLod(uAirLut, uv, 0.0).rgb;
}
`;

// The sum along a ray. Needs the uniforms of ATMOSPHERE_GLSL (declared there) and AIR_LUT_GLSL. The steps crowd round
// the lowest point of the ray, where the air is.
export const TRUE_AIR_GLSL = /* glsl */ `
#ifndef AIR_STEPS
#define AIR_STEPS 22
#endif
void airRay(vec3 ro, vec3 rd, float tMax, vec3 sunDir, float radius, int steps, out vec3 inscatter, out vec3 transmit) {
  inscatter = vec3(0.0);
  transmit = vec3(1.0);
  vec2 ta = raySphere(ro, rd, uAtmoTop);
  float t0 = max(ta.x, 0.0);
  float t1 = min(ta.y, tMax);
  if (t1 <= t0) return;
  float tc = clamp(-dot(ro, rd), t0, t1);
  float la = tc - t0;
  float lb = t1 - tc;
  // the air thins out: beyond a certain stretch from the lowest point there is nothing left to add
  int na = la < 1e-5 ? 0 : (lb < 1e-5 ? steps : steps / 2);
  int nb = steps - na;
  if (lb < 1e-5) nb = 0;
  float mu = dot(rd, sunDir);
  float phaseR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float g = uMieG;
  float phaseM = 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5));
  vec3 T = vec3(1.0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < na + nb; i++) {
    float a, b;
    if (i < na) {
      float x0 = 1.0 - float(i) / float(na);
      float x1 = 1.0 - float(i + 1) / float(na);
      a = tc - la * x0 * x0;
      b = tc - la * x1 * x1;
    } else {
      float x0 = float(i - na) / float(nb);
      float x1 = float(i - na + 1) / float(nb);
      a = tc + lb * x0 * x0;
      b = tc + lb * x1 * x1;
    }
    float ds = b - a;
    vec3 p = ro + rd * (0.5 * (a + b));
    float r = length(p);
    float h = max(r - radius, 0.0);
    float dR = exp(-h / uHR);
    float dM = exp(-h / uHM);
    vec3 sR = uBetaR * dR;
    vec3 sM = MIE_SCA * dM;
    vec3 ext = sR + MIE_EXT * dM + OZONE_EXT(ozoneDensity(h));
    float muS = dot(p / r, sunDir);
    vec3 S = (sR * phaseR + sM * phaseM) * airTrans(h, muS, radius) * sunOver(h, muS, radius)
      + (sR + sM) * airMulti(h, muS, radius);
    vec3 st = exp(-ext * ds);
    sum += T * S * (1.0 - st) / max(ext, vec3(1e-9));
    T *= st;
  }
  inscatter = uSunE * sum;
  transmit = T;
}
void atmosphere(vec3 ro, vec3 rd, float tMax, vec3 sunDir, float radius, out vec3 inscatter, out vec3 transmit) {
  airRay(ro, rd, tMax, sunDir, radius, AIR_STEPS, inscatter, transmit);
}
`;
