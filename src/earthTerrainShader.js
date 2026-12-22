import { NOISE_GLSL, ATMOSPHERE_GLSL, ECLIPSE_GLSL, DETAIL_GLSL } from './planetShaders';
import { SHADOW_GLSL } from './moonShadow';
import { CLOUD_SHADOW_GLSL } from './earthClouds';
import { CITY_SHADOW_GLSL } from './earthCityShader';

// The shader of Earth's true ground (earthTerrain.js): the globe's own maps from high up, the satellite's picture and
// the relief lower down, grain and stones near the eye; water with waves that mirror the sky; lamps at night; all in
// the light the air lets through and in the shade of the clouds.

export const SPLIT = 1.5;             // a piece splits nearer than this many of its widths
export const WRAP_M = 1024;           // the ground's grain repeats after this many metres
export const M = 1e-5;                // units per metre

export const TERRAIN_VERT = /* glsl */ `
attribute vec2 aGrid;
attribute float aMorph;
uniform vec3 uCenter;        // middle of the piece in the globe's own frame
uniform float uSize;         // width of the piece (units)
uniform float uGrow;         // 0 just appeared .. 1 settled
uniform float uBlend;
uniform float uRadius;
varying vec2 vGrid;
varying vec3 vView;
varying vec3 vObj;
varying float vMorph;
varying float vW;
void main() {
  vGrid = aGrid;
  vec3 full = uCenter + position;
  float r = length(full);
  vec3 up = full / r;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = length(mv.xyz);
  // by distance: its own shape near, its parent's where the parent takes over
  float m = smoothstep(${(SPLIT * 1.15).toFixed(3)}, ${(SPLIT * 1.95).toFixed(3)}, d / uSize);
  m = max(m, 1.0 - uGrow);
  vMorph = m;
  // high up the heights sink back into the globe
  float h = r - uRadius;
  mv.xyz += mat3(modelViewMatrix) * (up * (aMorph * m * uBlend - h * (1.0 - uBlend)));
  vView = mv.xyz;
  vObj = full;
  gl_Position = projectionMatrix * mv;
  vW = gl_Position.w;
}`;

export const TERRAIN_FRAG = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uSunDir;
uniform vec3 uCamLocal;
uniform float uRadius;
uniform float uLight;
uniform float uTime;
uniform sampler2D uColorMap;
uniform sampler2D uAuxMap;
uniform vec3 uPole;           // the Earth's axis in the world
uniform float uBlend;
uniform sampler2D uSlopes;    // slope east, slope north, depth of the sea, height (m)
uniform sampler2D uPic;       // own picture, water in alpha
uniform sampler2D uPicUp;     // the parent's
uniform vec4 uPicT;           // offset and size of this piece in them; w: there is one
uniform vec4 uPicUpT;
uniform vec4 uOrg;            // metres of the piece's corner (mod ${WRAP_M}), its width in metres, its zoom
uniform sampler2D uNoise;
uniform highp sampler2DArray uGround;   // four grounds: colours, then slopes
uniform sampler2D uCity;      // streets: carriageway, white lines, water, paved ground (earthCityWorker.js)
uniform vec4 uCityT;
uniform float logDepthBufFC;
uniform float uUnitsPerShip;  // units here per unit of the ship's world, for its shadow
varying vec2 vGrid;
varying vec3 vView;
varying vec3 vObj;
varying float vMorph;
varying float vW;
${ATMOSPHERE_GLSL}
${ECLIPSE_GLSL}
#define EARTH
#define SURFACE_DETAIL
${DETAIL_GLSL}
${SHADOW_GLSL}
${CLOUD_SHADOW_GLSL}
${CITY_SHADOW_GLSL}

vec3 groundCol(float layer, vec2 m) {
  // three sizes of the same ground, one turned: no repeating pattern to be seen
  vec3 a = texture(uGround, vec3(m * 0.5, layer)).rgb;
  vec3 b = texture(uGround, vec3(vec2(m.y, -m.x) / 16.0, layer)).rgb;
  vec3 c = texture(uGround, vec3(m / 128.0, layer)).rgb;
  vec3 r = (a / 0.4627) * mix(vec3(1.0), b / 0.4627, 0.75) * mix(vec3(1.0), c / 0.4627, 0.5);
  return r * r;
}
vec2 groundNor(float layer, vec2 m) {
  vec2 a = texture(uGround, vec3(m * 0.5, layer + 4.0)).rg * 2.0 - 1.0;
  vec2 b = texture(uGround, vec3(vec2(m.y, -m.x) / 16.0, layer + 4.0)).rg * 2.0 - 1.0;
  return a + vec2(-b.y, b.x) * 0.8;
}

// The satellite's colours as they would look by eye: its pictures are stretched and a little dark in the greens
vec3 picLinear(vec4 c) {
  vec3 l = toLinear(c.rgb);
  float y = dot(l, vec3(0.2126, 0.7152, 0.0722));
  // woods are all but navy in them: the dark green of firs, as light or dark as they are there
  float wood = (1.0 - smoothstep(0.2, 0.6, c.a)) * (1.0 - smoothstep(0.012, 0.036, y));
  l = mix(l, vec3(0.013, 0.0205, 0.0072) * (0.55 + y * 34.0), wood * 0.85);
  y = dot(l, vec3(0.2126, 0.7152, 0.0722));
  l = mix(vec3(y), l, 0.78) * vec3(1.07, 1.0, 0.9);
  // woods and meadows come out far too dark in them, snow and sand about right
  l = 2.6 * l / (1.0 + 2.0 * l) + 0.004;
  // and their green is emerald: leaves and grass are olive
  y = dot(l, vec3(0.2126, 0.7152, 0.0722));
  float veg = smoothstep(0.0, 0.35, (l.g - max(l.r, l.b * 0.9)) / max(l.g, 1e-4));
  return mix(l, y * vec3(0.92, 1.08, 0.46), 0.6 * veg);
}

// Slopes of small waves: five trains of them running across each other; rough: those too small for the pixel
vec2 waves(vec2 m, float distM, out float rough) {
  vec2 s = vec2(0.0);
  rough = 0.0;
  float px = distM * 0.0012;          // metres per pixel, about
  for (int i = 0; i < 5; i++) {
    float len;
    float amp = i == 0 ? 0.03 : i == 1 ? 0.04 : i == 2 ? 0.05 : i == 3 ? 0.055 : 0.055;
    // each train turned its own way: no pattern that repeats (whole numbers, so the pieces still join)
    vec3 tw = i == 0 ? vec3(3.0, 1.0, 256.0) : i == 1 ? vec3(2.0, -3.0, 128.0) : i == 2 ? vec3(1.0, 4.0, 64.0) : i == 3 ? vec3(5.0, -3.0, 64.0) : vec3(3.0, 5.0, 32.0);
    mat2 turn = mat2(tw.x, tw.y, -tw.y, tw.x);
    len = tw.z / length(tw.xy);
    vec2 dir = i == 0 ? vec2(0.9, 0.4) : i == 1 ? vec2(0.5, 0.86) : i == 2 ? vec2(1.0, -0.2) : i == 3 ? vec2(0.2, 1.0) : vec2(-0.7, 0.7);
    vec2 n = (texture(uNoise, turn * m / tw.z + dir * uTime * 0.35 / sqrt(len)).rg - 0.5) * turn / length(tw.xy);
    float seen = 1.0 - smoothstep(0.1, 0.5, px / (len / 12.0));
    s += n * amp * 2.0 * seen;
    rough += amp * amp * (1.0 - seen) * 0.25;
  }
  rough = sqrt(rough + 0.0004);
  return s;
}

void main() {
  gl_FragDepth = (vW < 0.01 ? vW * (1.0 - vW * (0.5 - vW / 3.0)) * 1.4426950 : log2(1.0 + vW)) * logDepthBufFC * 0.5;

  vec3 toP = (vec4(vView, 0.0) * viewMatrix).xyz;   // from the eye to the ground, world directions
  float dist = length(toP);
  float distM = dist * 1.0e5;
  vec3 rd = toP / dist;
  vec3 V = -rd;
  vec3 P = uCamLocal + toP;
  vec3 up = normalize(P);
  vec3 east = normalize(cross(uPole, up));
  vec3 north = cross(up, east);
  vec3 L = uSunDir;
  float geo = dot(up, L);
  vec3 o = normalize(vObj);

  // What the globe shows here: the season's map with the fine tiles laid over it, the sea, the lamps
  vec2 uv = sphereUV(o);
  vec4 tex = texture2D(uColorMap, uv);
  vec3 base = toLinear(tex.rgb);
  float ocean = tex.a;
  float lamps = texture2D(uAuxMap, uv).r;
  {
    vec2 ll = vec2(-atan(o.z, o.x), asin(clamp(o.y, -1.0, 1.0))) * (180.0 / PI);
    vec2 llx = dFdx(ll);
    vec2 lly = dFdy(ll);
    llx.x -= 360.0 * floor(llx.x / 360.0 + 0.5);
    lly.x -= 360.0 * floor(lly.x / 360.0 + 0.5);
    vec3 ratio = vec3(1.0);
    detailLevel(uDetail0, 0, ll, llx, lly, ratio, ocean, lamps);
    detailLevel(uDetail1, 1, ll, llx, lly, ratio, ocean, lamps);
    detailLevel(uDetail2, 2, ll, llx, lly, ratio, ocean, lamps);
    detailLevel(uDetail3, 3, ll, llx, lly, ratio, ocean, lamps);
    base *= ratio;
  }
  vec4 sl = texture2D(uSlopes, (vGrid * 128.0 + 0.5) / 129.0);

  // The satellite's picture, out of the parent's
  vec4 own = texture2D(uPic, uPicT.xy + vGrid * uPicT.z);
  vec4 par = texture2D(uPicUp, uPicUpT.xy + vGrid * uPicUpT.z);
  vec3 cOwn = uPicT.w > 0.5 ? picLinear(own) : base;
  vec3 cPar = uPicUpT.w > 0.5 ? picLinear(par) : base;
  float wOwn = uPicT.w > 0.5 ? own.a : ocean;
  float wPar = uPicUpT.w > 0.5 ? par.a : ocean;
  vec3 albedo = mix(base, mix(cOwn, cPar, vMorph), uBlend);
  float water = mix(ocean, mix(wOwn, wPar, vMorph), uBlend);
  float hasPic = uBlend * mix(uPicT.w, uPicUpT.w, vMorph);
  water = smoothstep(0.35, 0.65, water);
  // what people have mapped here: streets, squares, and shores sharper than the satellite's
  vec4 city = texture2D(uCity, uCityT.xy + vGrid * uCityT.z) * uCityT.w * uBlend;
  water = mix(water, smoothstep(0.35, 0.65, city.b), uCityT.w * uBlend);
  float road = city.r * (1.0 - water);
  float paved = max(city.a, road);

  vec2 slope = sl.xy * uBlend;
  float steep = length(sl.xy);
  // the picture carries the light of its own morning: the relief only adds to it
  slope *= mix(1.0, 0.75, hasPic);
  float hM = max(length(P) - uRadius, 0.0);
  vec2 m = uOrg.xy + vGrid * uOrg.z;

  vec3 sh = eclipse(P, L);
  float cloudLight = cloudShadowAt(P, L, o, distM);
  vec3 beam = vec3(1.08) * uLight * airTrans(hM, geo, uRadius) * sunOver(hM, geo, uRadius) * sh;
  vec3 skyE = skyLight(hM, geo, uRadius) * uSunE * sh * 1.25;
  // under cloud the sky is grey instead of blue, and a good part of the Sun's light comes down through it
  vec3 overcast = beam * max(geo, 0.0) * 0.4 + vec3(dot(skyE, vec3(0.333)));
  skyE = mix(overcast, skyE, 0.35 + 0.65 * cloudLight);
  beam *= cloudLight;

  vec3 color = vec3(0.0);
  if (water < 0.99) {
    vec3 a = albedo;
    float nearK = 1.0 - smoothstep(900.0, 6000.0, distM);
    if (uOrg.w > 11.5 && nearK > 0.0) {
      // What grows or lies here, read off the colour: grass and leaves, rock and scree, sand, meadow and soil; snow
      vec3 s = pow(a, vec3(1.0 / 2.2));
      float lum = dot(s, vec3(0.333));
      float sat = max(s.r, max(s.g, s.b)) - min(s.r, min(s.g, s.b));
      float snow = smoothstep(0.62, 0.78, lum) * (1.0 - smoothstep(0.08, 0.2, sat));
      float green = smoothstep(0.0, 0.05, s.g - max(s.r, s.b));
      float sand = smoothstep(0.06, 0.16, s.r - s.b) * smoothstep(0.36, 0.5, lum) * (1.0 - green);
      float rock = max(smoothstep(0.5, 0.95, steep), (1.0 - green) * (1.0 - sand) * (1.0 - smoothstep(0.04, 0.12, sat)));
      float soil = max(0.0, 1.0 - green - sand - rock) + 0.35 * green;
      float tot = green + sand + rock + soil + 1e-3;
      vec3 d = groundCol(0.0, m) * green + groundCol(1.0, m) * rock + groundCol(2.0, m) * sand + groundCol(3.0, m) * soil;
      vec2 dn = groundNor(0.0, m) * green + groundNor(1.0, m) * rock * 1.3 + groundNor(2.0, m) * sand * 0.7 + groundNor(3.0, m) * soil;
      vec3 ratio = d / tot;
      // middle sizes: patches of tens to hundreds of metres the 10 m pixels blur away
      vec4 n1 = texture(uNoise, m / 256.0), n2 = texture(uNoise, m / 64.0);
      float patchy = 1.0 + ((n1.b - 0.5) * 0.35 + (n2.b - 0.5) * 0.4) * (1.0 - snow);
      ratio = mix(ratio, vec3(1.0 + (n2.b - 0.5) * 0.06), snow);
      // on made ground no grass and no gravel
      ratio = mix(ratio, vec3(1.0), clamp(paved * 1.25, 0.0, 1.0));
      patchy = mix(patchy, 1.0, paved);
      dn *= 1.0 - 0.94 * clamp(paved * 1.25, 0.0, 1.0);
      a *= mix(vec3(1.0), clamp(ratio, vec3(0.12), vec3(3.5)) * patchy, nearK);
      slope += -dn / tot * mix(0.6, 0.1, snow) * nearK * (1.0 - smoothstep(60.0, 500.0, distM));
    }
    if (uCityT.w > 0.5) {
      // stone and concrete where the ground is built over, asphalt on the roads
      vec4 g1 = texture(uNoise, m / 8.0), g2 = texture(uNoise, m / 32.0);
      float grain = (0.9 + 0.2 * g1.a) * (0.82 + 0.36 * g2.b);
      float py = dot(a, vec3(0.2126, 0.7152, 0.0722));
      vec3 stone = mix(vec3(0.17, 0.162, 0.15), a * (0.16 / max(py, 0.05)), 0.35) * grain;
      a = mix(a, stone, city.a * 0.8);
      a = mix(a, vec3(0.05, 0.051, 0.054) * grain, road * 0.93);
      a = mix(a, vec3(0.5, 0.5, 0.47), city.g * road * 0.85);
      slope *= 1.0 - 0.5 * paved;
    }
    vec3 N = normalize(up - slope.x * east - slope.y * north);
    float lit = max(dot(N, L), 0.0);
    float shade = uBlend > 0.99 ? moonShadow(vView / uUnitsPerShip) * (distM < 9000.0 ? cityShadow(vView) : 1.0) : 1.0;
    float open = 0.62 + 0.38 * dot(N, up);
    color = a * (beam * lit * shade + skyE * open + beam * max(geo, 0.0) * 0.06 * (1.0 - dot(N, up)));
  }
  if (water > 0.01) {
    // Water: what comes back up out of it (light shallows, the deep navy), the sky mirrored in the waves, the Sun's
    // glitter path
    float rough;
    vec2 ws = waves(m, distM, rough);
    if (uOrg.w < 9.5) { ws = vec2(0.0); rough = 0.11; }
    vec3 N = normalize(up - ws.x * east - ws.y * north);
    float nv = max(dot(N, V), 0.02);
    float fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0) / (1.0 + 18.0 * rough * rough * (1.0 - nv));
    vec3 body = albedo * (beam * max(geo, 0.0) + skyE) * 0.9;
    vec3 rr = reflect(rd, N);
    rr = normalize(rr + up * max(0.0, 0.02 - dot(rr, up)));
    vec3 skyR, tR;
    airRay(up * (uRadius + max(hM, 1e-6)), rr, 1e9, L, uRadius, 7, skyR, tR);
    skyR = mix(skyE * 1.1, skyR * sh, 0.35 + 0.65 * cloudLight);
    vec3 Hh = normalize(L + V);
    float nh = max(dot(N, Hh), 1e-3);
    float a2 = max(rough * rough * 2.0, 0.0006);
    float c2 = nh * nh;
    float D = exp((c2 - 1.0) / (c2 * a2)) / (PI * a2 * c2 * c2);
    float fH = 0.02 + 0.98 * pow(1.0 - max(dot(V, Hh), 0.0), 5.0);
    vec3 glint = beam * min(D * fH / (4.0 * max(nv, 0.12)) * PI, 3.5) * smoothstep(0.0, 0.05, geo) * mix(0.1, 1.0, uBlend);
    color = mix(color, body * (1.0 - fres) + skyR * fres + glint, water);
  }

  // Lamps at night: from afar as the satellite sees them, near by single points of light
  float night = 1.0 - smoothstep(-0.12, 0.04, geo);
  if (night > 0.0 && lamps > 0.005) {
    vec3 cityCol = mix(vec3(1.0, 0.58, 0.24), vec3(1.0, 0.86, 0.66), smoothstep(0.45, 1.0, lamps));
    float spread = 0.55;
    // where the picture shows streets and roofs, not over the woods between
    vec3 sc = pow(albedo, vec3(1.0 / 2.2));
    float grey = 1.0 - smoothstep(0.05, 0.17, max(sc.r, max(sc.g, sc.b)) - min(sc.r, min(sc.g, sc.b)));
    float built = 0.12 + 1.5 * grey * smoothstep(0.3, 0.5, dot(sc, vec3(0.3333)));
    built = mix(1.0, built * (0.25 + 0.75 * lamps), hasPic);
    spread *= built * mix(1.0, 0.3, hasPic);
    float near = 1.0 - smoothstep(6000.0, 40000.0, distM);
    if (uOrg.w > 8.5 && near > 0.0) {
      float pts = 0.0;
      for (int i = 0; i < 2; i++) {
        float cell = i == 0 ? 64.0 : 32.0;
        vec2 q = m / cell + (i == 0 ? 0.0 : 0.37);
        vec4 hN = texelFetch(uNoise, ivec2(mod(floor(q) * vec2(37.0, 17.0), 256.0)), 0);
        vec2 c = fract(q) - 0.12 - 0.76 * vec2(hN.a, fract(hN.a * 37.7 + hN.b * 5.0));
        float rad = max(1.5, distM * 0.0011) / cell;
        pts += step(0.8 - lamps * 0.35, fract(hN.a * 91.7)) * exp(-dot(c, c) / (rad * rad)) * min(1.0, 0.02 / (rad * rad)) * 2.2;
      }
      spread = mix(spread, (pts * 1.1 + 0.02) * min(built * 1.4, 1.2), near * (1.0 - water));
    }
    // where the streets are known, the light lies on them (the lamps themselves: earthCity.js)
    spread = mix(spread, (road * 0.13 + paved * 0.035 + 0.006) * (0.55 + 0.9 * texture(uNoise, m / 32.0).b), uCityT.w * uBlend);
    color += cityCol * lamps * night * mix(2.6, lamps * 1.7 * spread, uBlend) * (0.35 + 0.65 * cloudLight);
  }
  color += albedo * 0.0025;

  vec3 inscatter, transmit;
  atmosphere(uCamLocal, rd, dist, L, uRadius, inscatter, transmit);
  color = color * transmit + inscatter;
  gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
}`;
