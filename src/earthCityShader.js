import { NOISE_GLSL, ATMOSPHERE_GLSL } from './planetShaders';
import { CLOUD_SHADOW_GLSL } from './earthClouds';

// The shaders of what stands on the Earth's ground (earthCity.js): houses with their windows, landmarks, trees, cars and
// street lamps, in the same light, air and cloud shade as the ground they stand on (earthTerrainShader.js).

// Shadows of houses, landmarks and trees: two depth pictures from the Sun side by side in one texture, a fine one about
// the eye and a wide one. Read by the ground and by the houses themselves. vp: a point as the camera sees it
export const CITY_SHADOW_GLSL = /* glsl */ `
uniform highp sampler2D uCsMap;
uniform mat4 uCsNear;                 // camera space -> 0..1 in the picture, and depth
uniform mat4 uCsFar;
uniform float uCsOn;
uniform vec2 uCsBias;
float csTap(vec2 p, float z) {
  vec2 q = p - 0.5;
  vec2 f = fract(q);
  ivec2 i = ivec2(floor(q));
  float a = step(z, texelFetch(uCsMap, i, 0).r), b = step(z, texelFetch(uCsMap, i + ivec2(1, 0), 0).r);
  float c = step(z, texelFetch(uCsMap, i + ivec2(0, 1), 0).r), d = step(z, texelFetch(uCsMap, i + ivec2(1, 1), 0).r);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float csLook(vec3 s, float shift, float bias) {
  float n = float(textureSize(uCsMap, 0).y);
  vec2 p = vec2(s.x + shift, s.y) * n;
  float z = s.z - bias;
  return 0.25 * (csTap(p + vec2(-0.6, -0.3), z) + csTap(p + vec2(0.3, -0.6), z) + csTap(p + vec2(0.6, 0.3), z) + csTap(p + vec2(-0.3, 0.6), z));
}
float cityShadow(vec3 vp) {
  if (uCsOn < 0.5) return 1.0;
  vec3 s = (uCsNear * vec4(vp, 1.0)).xyz;
  vec2 e = abs(s.xy - 0.5);
  float inNear = 1.0 - smoothstep(0.44, 0.49, max(e.x, e.y));
  float near = inNear > 0.0 ? csLook(s, 0.0, uCsBias.x) : 1.0;
  if (inNear >= 1.0) return near;
  s = (uCsFar * vec4(vp, 1.0)).xyz;
  e = abs(s.xy - 0.5);
  float inFar = 1.0 - smoothstep(0.42, 0.49, max(e.x, e.y));
  float far = inFar > 0.0 ? mix(1.0, csLook(s, 1.0, uCsBias.y), inFar) : 1.0;
  return mix(far, near, inNear);
}
`;

const LOG_DEPTH = 'gl_FragDepth = (vW < 0.01 ? vW * (1.0 - vW * (0.5 - vW / 3.0)) * 1.4426950 : log2(1.0 + vW)) * logDepthBufFC * 0.5;';

// The light at a point, worked out per corner: beam and sky, and the air between it and the eye
const LIGHT_VERT = /* glsl */ `
${NOISE_GLSL.replace(/vec2 sphereUV[\s\S]*?\n}\n/, '').replace(/float detailOctaves[\s\S]*?\n}\n/, '')}
uniform vec3 uSunDir;
uniform vec3 uCamLocal;
uniform float uRadius;
uniform float uLight;
uniform sampler2D uAuxMap;
uniform float uTime;
${ATMOSPHERE_GLSL}
${CLOUD_SHADOW_GLSL}
varying vec3 vBeam;
varying vec3 vSky;
varying vec3 vIns;
varying vec3 vTr;
varying vec3 vToP;          // from the eye, world directions (units)
varying vec3 vView;
varying vec3 vUp;
varying float vNight;
varying float vW;
void lightAt(vec4 mv) {
  vView = mv.xyz;
  vToP = (vec4(mv.xyz, 0.0) * viewMatrix).xyz;
  float dist = max(length(vToP), 1e-9);
  vec3 P = uCamLocal + vToP;
  vUp = normalize(P);
  float h = max(length(P) - uRadius, 0.0);
  float geo = dot(vUp, uSunDir);
  float cl = cloudShadowAt(P, uSunDir, vUp, dist * 1.0e5);
  vBeam = vec3(1.08) * uLight * airTrans(h, geo, uRadius) * sunOver(h, geo, uRadius);
  vSky = skyLight(h, geo, uRadius) * uSunE * 1.25;
  vec3 overcast = vBeam * max(geo, 0.0) * 0.4 + vec3(dot(vSky, vec3(0.333)));
  vSky = mix(overcast, vSky, 0.35 + 0.65 * cl);
  vBeam *= cl;
  vNight = 1.0 - smoothstep(-0.12, 0.04, geo);
  atmosphere(uCamLocal, vToP / dist, dist, uSunDir, uRadius, vIns, vTr);
}
`;
const LIGHT_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform float logDepthBufFC;
varying vec3 vBeam;
varying vec3 vSky;
varying vec3 vIns;
varying vec3 vTr;
varying vec3 vToP;
varying vec3 vView;
varying vec3 vUp;
varying float vNight;
varying float vW;
${CITY_SHADOW_GLSL}
vec3 toLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
float h12(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void put(vec3 c) { gl_FragColor = vec4(max(c * vTr + vIns, vec3(0.0)), 1.0); }
`;

export const HOUSE_VERT = /* glsl */ `
${LIGHT_VERT}
attribute vec4 aNor;
attribute vec4 aCol;
attribute vec4 aInf;
attribute vec3 aUv;
uniform float uGrow;          // 0 just loaded .. 1 stands
uniform float uWide;          // width of the tile (m)
uniform vec4 uPicT;
varying vec3 vN;
varying vec3 vNview;
varying vec3 vCol;
varying vec3 vUv;
varying vec2 vPic;
flat varying vec4 vInf;       // seed 0..1, height (m), floodlight, parameter
flat varying float vStyle;
void main() {
  vec3 p = position;
  p.y -= max(aUv.z, 0.0) * (1.0 - uGrow);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(mat3(modelMatrix) * aNor.xyz);
  vNview = normalize(mat3(modelViewMatrix) * aNor.xyz);
  vCol = aCol.rgb;
  vStyle = floor(aCol.a * 255.0 + 0.5);
  vInf = vec4(aInf.x, aInf.y * 1020.0, aInf.z, floor(aInf.w * 255.0 + 0.5));
  vUv = aUv;
  vPic = uPicT.xy + (vec2(p.x, p.z) / uWide + 0.5) * uPicT.z;
  lightAt(mv);
  gl_Position = projectionMatrix * mv;
  vW = gl_Position.w;
}`;

export const HOUSE_FRAG = /* glsl */ `
${LIGHT_FRAG}
uniform sampler2D uPic;
uniform vec4 uPicT;
uniform float uClock;         // hours UTC
varying vec3 vN;
varying vec3 vNview;
varying vec3 vCol;
varying vec3 vUv;
varying vec2 vPic;
flat varying vec4 vInf;
flat varying float vStyle;

// How much of the pixel lies between a and b
float band(float x, float a, float b, float w) { return clamp((x - a) / w + 0.5, 0.0, 1.0) - clamp((x - b) / w + 0.5, 0.0, 1.0); }
vec3 mirrored(vec3 N, vec3 V, float sharp, float shade) {
  vec3 r = reflect(-V, N);
  float up = dot(r, vUp);
  vec3 sky = vSky * mix(1.9, 0.95, smoothstep(0.0, 0.7, up));
  vec3 street = (vSky * 0.35 + vBeam * 0.12) * vec3(0.5, 0.48, 0.45);
  vec3 c = mix(street, sky, smoothstep(-0.06, 0.07, up));
  float s = max(dot(r, uSunDir), 0.0);
  return c + vBeam * min(pow(s, sharp) * sharp * 0.012, 6.0) * shade;
}
const vec3 WARM = vec3(1.0, 0.66, 0.32);

void main() {
  ${LOG_DEPTH}
  vec3 V = -normalize(vToP);
  vec3 N = normalize(vN);
  float side = dot(N, V) < 0.0 ? -1.0 : 1.0;
  N *= side;
  float seed = vInf.x;
  float flood = vInf.z;
  float par = vInf.w;
  vec3 alb = toLinear(vCol);
  vec2 uv = vUv.xy;
  vec2 fw = max(fwidth(uv), vec2(1e-4));
  float hAbove = vUv.z;
  float lit = max(dot(N, uSunDir), 0.0);
  float shade = lit > 0.0 && dot(vBeam, vec3(1.0)) > 0.0 ? cityShadow(vView + vNview * side * (0.8e-5 + length(vToP) * 0.0009)) : 1.0;
  float open = mix(0.42, 1.0, smoothstep(0.0, 14.0, hAbove)) * (0.55 + 0.45 * dot(N, vUp)) + 0.12;
  vec3 mirror = vec3(0.0);
  vec3 glow = vec3(0.0);
  float dirt = h12(floor(uv * 0.7) + seed * 91.0);

  if (vStyle == 2.0 && par < 0.5) {
    // rows of windows, with frames and sills; the ground floor a little different
    float s2 = fract(seed * 13.7), s3 = fract(seed * 37.1);
    vec2 cellSize = vec2(2.3 + 1.5 * s2, 3.0 + 0.6 * s3);
    vec2 q = vec2(uv.x, uv.y - 0.3) / cellSize;
    vec2 w = max(fw / cellSize, vec2(1e-3));
    vec2 c = floor(q), f = q - c;
    vec2 hw = vec2(0.17 + 0.13 * fract(seed * 7.3), 0.24 + 0.09 * fract(seed * 5.1));
    float there = step(0.0, uv.y) * step((c.y + 0.85) * cellSize.y, vInf.y + 1.5);
    float blurK = smoothstep(0.35, 0.8, max(w.x, w.y));
    float win = band(f.x, 0.5 - hw.x, 0.5 + hw.x, w.x) * band(f.y, 0.54 - hw.y, 0.54 + hw.y, w.y);
    float frame = band(f.x, 0.43 - hw.x, 0.57 + hw.x, w.x) * band(f.y, 0.48 - hw.y, 0.58 + hw.y, w.y);
    float cross = band(f.x, 0.485, 0.515, w.x) + band(f.y, 0.64, 0.665, w.y);
    float mean = 4.0 * hw.x * hw.y;
    win = mix(win * (1.0 - 0.8 * min(cross, 1.0)), mean * 0.85, blurK) * there;
    frame = mix(frame, mean * 1.5, blurK) * there;
    alb *= 0.93 + 0.14 * dirt * (1.0 - blurK);
    alb = mix(alb, mix(alb, vec3(0.6), 0.35 + 0.3 * s2), max(frame - win, 0.0) * 0.8);
    // a band between the floors
    alb *= 1.0 - 0.18 * band(f.y, 0.0, 0.05, w.y) * step(0.5, s3) * (1.0 - blurK) * there;
    float r = h12(c + vec2(seed * 311.0, seed * 77.0));
    float curtain = step(0.6, fract(r * 7.7)) * (1.0 - blurK);
    float fres = 0.06 + 0.7 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
    mirror = mirrored(normalize(N + (vec3(r, fract(r * 5.3), fract(r * 9.1)) - 0.5) * 0.03), V, 700.0, shade) * fres * win;
    alb = mix(alb, mix(vec3(0.018, 0.02, 0.024), vec3(0.28, 0.26, 0.23), curtain), win);
    float on = mix(step(0.62, fract(r * 3.3)), 0.36, blurK);
    vec3 lamp = mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.85, 0.66), fract(r * 11.0));
    glow = lamp * win * on * vNight * (0.35 + 0.65 * fract(r * 17.0)) * 0.95;
  } else if (vStyle == 3.0) {
    // glass front: panes, thin bars, a darker strip at each floor
    vec2 cellSize = vec2(1.6, 3.7);
    vec2 q = uv / cellSize;
    vec2 w = max(fw / cellSize, vec2(1e-3));
    vec2 c = floor(q), f = q - c;
    float blurK = smoothstep(0.35, 0.9, max(w.x, w.y));
    float bars = clamp(band(f.x, 0.0, 0.06, w.x) + band(f.x, 0.94, 1.0, w.x), 0.0, 1.0);
    float strip = band(f.y, 0.0, 0.24, w.y);
    bars = mix(bars, 0.12, blurK);
    strip = mix(strip, 0.24, blurK);
    float r = h12(c + seed * 211.0);
    vec3 tilt = (vec3(r, fract(r * 5.3), fract(r * 9.1)) - 0.5) * 0.022 * (1.0 - blurK);
    float fres = 0.28 + 0.65 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
    mirror = mirrored(normalize(N + tilt), V, 1400.0, shade) * fres * (1.0 - bars) * (1.0 - 0.35 * strip) * mix(vec3(1.0), alb * 2.6, 0.4);
    alb = mix(alb * 0.4, alb * 0.8, max(bars, strip * 0.5));
    float floorOn = step(0.45, h12(vec2(c.y, seed * 57.0)));
    float on = mix(step(0.45, fract(r * 3.3)) * (0.25 + 0.75 * floorOn), 0.34, blurK);
    // some offices work late, most are dark; from afar still lighter and darker storeys
    float late = mix(0.12, 1.0, pow(fract(seed * 7.9), 2.0));
    on = mix(on * step(fract(r * 6.1), 0.25 + 0.75 * late), 0.3 * late * (0.4 + 1.2 * floorOn * (1.0 - smoothstep(0.5, 1.2, w.y)) + 0.3), blurK);
    glow = mix(vec3(1.0, 0.76, 0.48), vec3(0.85, 0.93, 1.0), fract(seed * 3.7)) * on * (1.0 - bars) * (1.0 - strip) * vNight * 0.55;
  } else if (vStyle == 7.0) {
    // arches: a round-headed opening in every bay, floor over floor
    float bay = par;
    vec2 cellSize = vec2(bay, bay * 1.65);
    vec2 q = uv / cellSize;
    vec2 w = max(fw / cellSize, vec2(1e-3));
    vec2 f = fract(q);
    float blurK = smoothstep(0.35, 0.9, max(w.x, w.y));
    float x = f.x - 0.5;
    float d = f.y < 0.58 ? abs(x) - 0.29 : length(vec2(x, (f.y - 0.58) * 1.65)) - 0.29;
    float hole = clamp(-d / max(w.x, 0.004) + 0.5, 0.0, 1.0) * band(f.y, 0.06, 2.0, w.y);
    float rim = clamp(0.5 - abs(d - 0.045) / max(w.x * 0.7, 0.012), 0.0, 1.0);
    hole = mix(hole, 0.42, blurK);
    alb *= 1.0 + 0.16 * rim * (1.0 - blurK) - 0.22 * band(f.y, 0.94, 1.0, w.y) * (1.0 - blurK);
    alb *= 0.9 + 0.2 * dirt;
    alb = mix(alb, alb * 0.14, hole);
    flood *= 1.0 - hole * 0.4;
  } else if (vStyle == 6.0) {
    // courses of blocks
    float ch = max(par, 1.0) * 0.25;
    vec2 q = vec2(uv.x / (ch * 2.1), uv.y / ch);
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 w = max(fw / vec2(ch * 2.1, ch), vec2(1e-3));
    vec2 c = floor(q), f = q - c;
    float blurK = smoothstep(0.3, 0.9, max(w.x, w.y));
    float joint = clamp(band(f.x, 0.0, 0.03, w.x) + band(f.y, 0.0, 0.06, w.y), 0.0, 1.0);
    alb *= mix(mix(0.82, 1.12, h12(c + seed * 9.0)) * (1.0 - 0.45 * joint), 0.95, blurK);
  } else if (vStyle == 5.0) {
    // open steelwork: edges and diagonals stay, the rest is air
    float p = max(par, 1.0);
    vec2 f = fract(uv / p);
    float w = max(fw.x, fw.y) / p;
    float d = min(min(abs(f.x - f.y), abs(f.x + f.y - 1.0)) * 0.7, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
    float cover = mix(clamp((0.055 - d) / max(w, 1e-3) + 0.5, 0.0, 1.0), 0.45, smoothstep(0.2, 0.6, w));
    if (cover < 0.15 + 0.7 * ign(gl_FragCoord.xy)) discard;
  } else if (vStyle == 8.0) {
    float r = length(uv);
    if (r > 1.0) discard;
    float a = atan(uv.x, uv.y);
    vec3 face = vec3(0.75, 0.73, 0.64);
    float tick = step(0.8, r) * step(abs(fract(a / 6.2831853 * 12.0 + 0.5) - 0.5), 0.05 / max(r, 0.1));
    float ha = uClock / 12.0 * 6.2831853, ma = fract(uClock) * 6.2831853;
    vec2 hd = vec2(sin(ha), cos(ha)), md = vec2(sin(ma), cos(ma));
    float hand = step(abs(uv.x * hd.y - uv.y * hd.x), 0.05) * step(-0.1, dot(uv, hd)) * step(dot(uv, hd), 0.55);
    hand = max(hand, step(abs(uv.x * md.y - uv.y * md.x), 0.032) * step(-0.15, dot(uv, md)) * step(dot(uv, md), 0.85));
    alb = mix(face, vec3(0.02), max(max(tick, hand), step(0.96, r)));
    glow = alb * vec3(1.0, 0.93, 0.7) * vNight * 1.4;
    flood = 0.0;
  } else if (vStyle == 9.0) {
    alb *= 0.85 + 0.3 * h12(floor(uv * 3.0));
  } else if (vStyle == 1.0) {
    // tiles in rows
    vec2 q = vec2(uv.x / 0.3, uv.y / 0.36);
    float far = smoothstep(0.3, 1.0, max(fw.x / 0.3, fw.y / 0.36));
    alb *= mix((0.8 + 0.3 * h12(floor(q) + seed * 40.0)) * (0.72 + 0.4 * fract(q.y)), 0.92, far) * (0.9 + 0.2 * dirt);
  } else if (vStyle == 0.0) {
    alb *= (0.82 + 0.3 * h12(floor(uv * 1.3))) * (0.9 + 0.2 * h12(floor(uv * 0.13) + seed));
  } else if (vStyle == 2.0) {
    alb *= 0.9 + 0.18 * dirt;
  }

  // roofs take on something of what the satellite sees there
  if (vStyle < 1.5 && uPicT.w > 0.5) {
    vec3 s = toLinear(texture2D(uPic, vPic).rgb) * vec3(2.3, 2.15, 1.95);
    alb = mix(alb, clamp(s, vec3(0.02), vec3(0.75)), vStyle < 0.5 ? 0.5 : 0.3);
  }

  vec3 color = alb * (vBeam * lit * shade + vSky * open + vBeam * max(dot(vUp, uSunDir), 0.0) * 0.1 * (1.0 - 0.6 * dot(N, vUp))) + mirror + glow;
  // floodlights from below; the glow of the streets on the lower floors
  float H = max(vInf.y, 8.0);
  color += alb * vNight * (WARM * 1.05 * flood * (0.35 + 0.85 * exp(-max(hAbove, 0.0) / (H * 0.55))) + WARM * 0.16 * exp(-max(hAbove, 0.0) / 9.0) + vec3(0.004, 0.005, 0.008));
  put(color);
}`;

// ----- trees: one ball of leaves bent into a round crown, a fir or a palm ------------------------------------------------

const TREE_SHAPE = /* glsl */ `
attribute vec4 aTree;         // foot (m), height
attribute float aKind;        // 0 round, 1 fir, 2 palm; the rest a random number
attribute float aPart;        // 0 trunk, 1 crown
uniform vec4 uClearAt;        // no trees within w metres of this spot (the ship's)
vec3 treeAt(vec3 p, out float kind, out float rand) {
  kind = floor(aKind + 0.01);
  rand = clamp((aKind - kind) * 5.0, 0.0, 1.0);
  vec3 q;
  if (aPart < 0.5) {
    float top = kind > 1.5 ? 0.95 : 0.45;
    q = vec3(p.x, p.y * top, p.z) * vec3(kind > 1.5 ? 0.6 : 1.0, 1.0, kind > 1.5 ? 0.6 : 1.0);
  } else if (kind < 0.5) {
    float b = sin(p.x * 5.0 + rand * 40.0) * sin(p.y * 6.0 + rand * 23.0) * sin(p.z * 5.0 + rand * 31.0);
    q = vec3(0.0, 0.6, 0.0) + p * vec3(0.33, 0.4, 0.33) * (1.0 + 0.3 * b) * mix(0.85, 1.15, rand);
  } else if (kind < 1.5) {
    float y = p.y * 0.5 + 0.5;
    vec2 d = p.xz / max(length(p.xz), 1e-3);
    float r = min(length(p.xz) * 3.0, 1.0) * 0.23 * (1.0 - y) * (0.78 + 0.3 * abs(sin(y * 17.0)));
    q = vec3(d.x * r, 0.1 + 0.9 * y, d.y * r);
  } else {
    float r = length(p.xz);
    float a = atan(p.z, p.x);
    float leaf = 0.35 + 0.65 * abs(cos(a * 3.5 + rand * 6.0));
    q = vec3(p.x * 0.34 * leaf, 0.97 + 0.03 * p.y - 0.2 * r * r * leaf, p.z * 0.34 * leaf);
  }
  float c = cos(rand * 6.28), s = sin(rand * 6.28);
  q.xz = mat2(c, -s, s, c) * q.xz;
  float gone = distance(aTree.xz, uClearAt.xz) < uClearAt.w ? 0.0 : 1.0;
  return aTree.xyz + q * aTree.w * gone;
}
`;

export const TREE_VERT = /* glsl */ `
${LIGHT_VERT}
${TREE_SHAPE}
varying vec3 vN;
varying vec3 vLeaf;
varying float vPart;
varying float vKind;
varying float vRand;
varying float vHigh;
void main() {
  float kind, rand;
  vec3 p = treeAt(position, kind, rand);
  vHigh = (p.y - aTree.y) / max(aTree.w, 0.1);
  p.xz += vec2(sin(uTime * 1.1 + aTree.x), cos(uTime * 0.9 + aTree.z)) * 0.02 * vHigh * vHigh * aTree.w * 0.4;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec3 n = kind > 1.5 && aPart > 0.5 ? vec3(0.0, 1.0, 0.0) : normalize(normal * (kind > 0.5 && aPart > 0.5 ? vec3(1.0, 0.45, 1.0) : vec3(1.0)));
  vN = normalize(mat3(modelMatrix) * n);
  vLeaf = position * 3.0 + rand * 50.0;
  vPart = aPart;
  vKind = kind;
  vRand = rand;
  lightAt(mv);
  gl_Position = projectionMatrix * mv;
  vW = gl_Position.w;
}`;

export const TREE_FRAG = /* glsl */ `
${LIGHT_FRAG}
varying vec3 vN;
varying vec3 vLeaf;
varying float vPart;
varying float vKind;
varying float vRand;
varying float vHigh;
float h13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float leaves(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x), mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x), mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
  ${LOG_DEPTH}
  vec3 V = -normalize(vToP);
  vec3 N = normalize(vN);
  float nv = dot(N, V);
  if (nv < 0.0 && vPart < 0.5) N = -N;
  float distM = length(vToP) * 1.0e5;
  float near = 1.0 - smoothstep(60.0, 260.0, distM);
  vec3 alb = vec3(0.075, 0.055, 0.04);
  float n = 0.5;
  if (vPart > 0.5) {
    n = leaves(vLeaf * 4.0) * 0.6 + leaves(vLeaf * 11.0) * 0.4;
    // a ragged outline instead of a smooth ball
    if (vKind < 1.5 && near > 0.0 && n < (0.62 - abs(nv) * 1.3) * near) discard;
    alb = vKind < 0.5 ? mix(vec3(0.05, 0.085, 0.022), vec3(0.095, 0.115, 0.032), vRand) : vKind < 1.5 ? mix(vec3(0.02, 0.042, 0.018), vec3(0.036, 0.06, 0.024), vRand) : vec3(0.07, 0.1, 0.03);
    alb *= mix(1.0, 0.35 + 1.3 * n, max(near, 0.25));
  }
  float lit = max(dot(N, uSunDir) * 0.75 + 0.25, 0.0);
  float shade = cityShadow(vView + vec3(0.0, 0.0, 1.0e-5));
  // light through the leaves
  float thru = vPart * 0.35 * pow(max(dot(-V, uSunDir), 0.0), 3.0);
  float open = mix(0.35, 1.0, smoothstep(0.1, 0.9, vHigh)) * (0.65 + 0.35 * dot(N, vUp));
  vec3 color = alb * (vBeam * (lit * shade * mix(0.55, 1.0, vHigh) + thru * shade) + vSky * open);
  color += alb * vNight * vec3(1.0, 0.66, 0.32) * 0.1;
  put(color);
}`;

// ----- cars: each runs up and down its own stretch of road ----------------------------------------------------------------------

const CAR_SHAPE = /* glsl */ `
attribute vec3 aFrom;
attribute vec3 aTo;
attribute vec2 aRun;          // m/s, where it starts
uniform float uSecs;
vec3 carFoot(out vec3 dir, out float size) {
  vec3 way = aTo - aFrom;
  float l = max(length(way), 1.0);
  dir = way / l;
  float s = fract(aRun.y + uSecs * aRun.x / l) * l;
  size = smoothstep(0.0, 7.0, s) * smoothstep(0.0, 7.0, l - s);
  return aFrom + dir * s;
}
`;
export const CAR_VERT = /* glsl */ `
${LIGHT_VERT}
${CAR_SHAPE}
varying vec3 vN;
varying vec3 vCar;
varying float vTint;
void main() {
  vec3 dir; float size;
  vec3 foot = carFoot(dir, size);
  vec3 side = normalize(cross(dir, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(side, dir);
  float big = fract(aRun.y * 71.3) > 0.9 ? 1.7 : 1.0;
  vec3 p = foot + (side * position.x + up * position.y * mix(1.0, 1.35, step(1.1, big)) - dir * position.z * big) * size;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(mat3(modelMatrix) * (side * normal.x + up * normal.y - dir * normal.z));
  vCar = position;
  vTint = fract(aRun.y * 37.7);
  lightAt(mv);
  gl_Position = projectionMatrix * mv;
  vW = gl_Position.w;
}`;
export const CAR_FRAG = /* glsl */ `
${LIGHT_FRAG}
varying vec3 vN;
varying vec3 vCar;
varying float vTint;
void main() {
  ${LOG_DEPTH}
  vec3 V = -normalize(vToP);
  vec3 N = normalize(vN);
  if (dot(N, V) < 0.0) N = -N;
  vec3 paint = vTint < 0.3 ? vec3(0.55) : vTint < 0.52 ? vec3(0.02) : vTint < 0.72 ? vec3(0.2, 0.21, 0.22) : vTint < 0.82 ? vec3(0.28, 0.02, 0.02) : vTint < 0.93 ? vec3(0.03, 0.08, 0.22) : vec3(0.5, 0.36, 0.04);
  float glass = step(0.875, vCar.y) * step(vCar.y, 1.35);
  float tyre = step(vCar.y, 0.34);
  vec3 alb = mix(mix(paint, vec3(0.015), glass), vec3(0.012), tyre);
  float shade = cityShadow(vView + vec3(0.0, 0.0, 0.5e-5));
  float lit = max(dot(N, uSunDir), 0.0);
  float s = pow(max(dot(reflect(-V, N), uSunDir), 0.0), 220.0) * 2.5;
  float fres = 0.05 + 0.5 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
  vec3 color = alb * (vBeam * lit * shade + vSky * (0.55 + 0.45 * dot(N, vUp))) + (vSky * fres + vBeam * s * shade) * (1.0 - tyre);
  float lamp = step(0.55, vCar.y) * step(vCar.y, 0.8) * step(0.5, abs(vCar.x));
  color += lamp * (step(vCar.z, -2.0) * vec3(1.0, 0.93, 0.8) * (0.25 + 2.2 * vNight) + step(2.0, vCar.z) * vec3(1.0, 0.04, 0.02) * (0.1 + 1.3 * vNight));
  put(color);
}`;

// ----- points of light: street lamps, and the head and tail lights of the cars ------------------------------------------------------

export const LAMP_VERT = /* glsl */ `
#ifdef CARS
${CAR_SHAPE}
#else
attribute vec4 aLamp;
#endif
uniform vec3 uSunDir;
uniform vec3 uCamLocal;
uniform float uRadius;
uniform float uPxM;           // pixels for a metre at a metre's distance
varying vec3 vCol;
varying float vW;
void main() {
#ifdef CARS
  vec3 dir; float size;
  vec3 p = carFoot(dir, size) + vec3(0.0, 0.7, 0.0);
  float glowM = 0.7;
#else
  vec3 p = aLamp.xyz;
  float size = 1.0;
  float glowM = 1.1;
#endif
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec3 toP = (vec4(mv.xyz, 0.0) * viewMatrix).xyz;
  float night = 1.0 - smoothstep(-0.12, 0.03, dot(normalize(uCamLocal + toP), uSunDir));
  float distM = length(mv.xyz) * 1.0e5;
#ifdef CARS
  float ahead = dot(normalize(mat3(modelViewMatrix) * dir), normalize(-mv.xyz));
  vCol = ahead > 0.0 ? vec3(1.0, 0.94, 0.82) * (0.35 + 0.9 * ahead) : vec3(1.0, 0.07, 0.03) * 0.75;
  vCol *= smoothstep(60.0, 140.0, distM);
#else
  vCol = aLamp.w > 4.5 ? vec3(1.0, 0.8, 0.55) : fract(aLamp.x * 0.013 + aLamp.z * 0.009) > 0.75 ? vec3(0.9, 0.93, 1.0) : vec3(1.0, 0.62, 0.27);
#endif
  float px = glowM * 2.0 * uPxM / distM;
  gl_PointSize = clamp(px, 1.7, 26.0);
  // too small to be seen as a disc: fainter instead of smaller, but never as faint as sums would have it
  vCol *= night * size * mix(0.32, 1.25, clamp(px / 1.7, 0.0, 1.0));
  gl_Position = projectionMatrix * mv;
  vW = gl_Position.w;
  if (night < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
export const LAMP_FRAG = /* glsl */ `
uniform float logDepthBufFC;
varying vec3 vCol;
varying float vW;
void main() {
  ${LOG_DEPTH}
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = dot(c, c);
  if (r > 1.0) discard;
  gl_FragColor = vec4(vCol * (exp(-r * 5.0) + 0.6 * exp(-r * 30.0)), 1.0);
}`;

// ----- into the Sun's depth picture ----------------------------------------------------------------------------------------------------

export const HOUSE_CAST = 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
export const TREE_CAST = /* glsl */ `
${TREE_SHAPE}
void main() {
  float a, b;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(treeAt(position, a, b), 1.0);
}`;
export const CAST_FRAG = 'void main() { gl_FragColor = vec4(1.0); }';
