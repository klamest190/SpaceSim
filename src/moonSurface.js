import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MOON_SHADOW, SHADOW_GLSL, SHADOW_LAYER, patchMoonShadow } from './moonShadow';

// Landing on the Moon (realistic mode, L near the Moon) and the ground you then walk on.
//
// Under the ship a piece of the true Moon is built at full scale: the lie of the land from the LOLA height map
// (NASA's Lunar Reconnaissance Orbiter, 1024 x 512, about 10 km a pixel), its brightness from the LROC colour map
// (maria dark, highlands bright), and on top what no map that coarse shows: craters of every size down to a few
// metres, older ones worn shallow, fresh ones with bright ejecta, a gentle roll of the regolith, boulders. Four
// square patches, each finer than the one round it (0,5 m, 4 m, 30 m and 200 m between points), out to 36 km; beyond,
// over the horizon, the Moon of the backdrop takes over.
//
// The light is the Moon's own: dust reflects light back towards the Sun (lunar-Lambert), so the full face looks
// flat and a low Sun throws long, hard shadows. The shadows are traced on the height field towards the Sun and kept
// up to date as it moves (the time lapse turns a lunar day of 29.5 days into a few minutes at 1 h/s).
//
// The ship, landed, sits pinned to that spot of the turning Moon: realSim asks pin() for its position each frame.
// What stands on the ground (ship, legs, boulders, the astronaut) throws its shadow on it through a depth picture
// from the Sun (moonShadow.js), the same picture darkens the astronaut where he stands in the ship's shade.

const R_M = 1737400;                     // the Moon's mean radius, metres
const UNIT = 0.1;                         // ship-world units per metre (as the ship's interior)
export const CLEAR = 4.6;                 // the ship's centre over the ground, standing on its legs (m)
const H_LOW = -9130, H_SPAN = 19890;      // what 0 and 255 in the 8-bit LOLA map stand for (m)
const RANGE_KM = 6000;                    // L lands from this high or lower (the X flight stops 3.800 km out)
const GRAVITY = 1.62;

// Crater fields: one crater (or none) in each cell of a grid of this size, with this chance
const LAYERS = [
  { cell: 3200, p: 0.45 }, { cell: 1100, p: 0.5 }, { cell: 380, p: 0.55 },
  { cell: 130, p: 0.6 }, { cell: 45, p: 0.65 }, { cell: 16, p: 0.7 }, { cell: 6, p: 0.6 },
];
// The patches: half their width, points along a side, the smallest crater cell they show, how far a shadow is traced
const PATCHES = [
  { half: 36000, n: 361, minCell: 1100, trace: 40000, fade: true },
  { half: 6000, n: 401, minCell: 130, trace: 14000 },
  { half: 1000, n: 501, minCell: 16, trace: 3000 },
  // round the ship, where you walk: half a metre between points, craters down to a metre or two
  { half: 120, n: 481, minCell: 6, trace: 3000 },
];

// ----- hashing and noise (plain integer hashes: the same numbers every landing at the same spot) --------------

function hash3(i, j, k) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(k | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, z, seed) {
  const i = Math.floor(x), j = Math.floor(z);
  const fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash3(i, j, seed), b = hash3(i + 1, j, seed), c = hash3(i, j + 1, seed), d = hash3(i + 1, j + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// A crater's profile: s = distance over its radius, D its diameter, a how fresh (worn ones shallow)
function craterHeight(s, D, a) {
  if (s >= 2.4) return 0;
  const depth = 0.19 * D * a, rim = 0.035 * D * a;
  if (s < 1) {
    let h = depth * (s * s - 1) + rim * s ** 6;
    // big craters have flat floors
    if (D > 700) h = Math.max(h, -depth * 0.72);
    return h;
  }
  return rim * s ** -4 * (1 - smooth(1.6, 2.4, s));
}

// ----- the maps (loaded once) ------------------------------------------------------------------------------

function loadPixels(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      resolve({ w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data });
    };
    img.onerror = reject;
    img.src = url;
  });
}

// Bilinear sample of a map at latitude / east longitude (radians); channel c
function sampleMap(map, lat, lon, c) {
  const u = ((lon / (2 * Math.PI) + 0.5) % 1 + 1) % 1 * map.w - 0.5;
  const v = THREE.MathUtils.clamp((0.5 - lat / Math.PI) * map.h - 0.5, 0, map.h - 1.001);
  const x0 = Math.floor(u), y0 = Math.floor(v);
  const fx = u - x0, fy = v - y0;
  const px = (x, y) => map.data[((y * map.w) + ((x % map.w) + map.w) % map.w) * 4 + c];
  const a = px(x0, y0), b = px(x0 + 1, y0), d = px(x0, y0 + 1), e = px(x0 + 1, y0 + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
}

// ----- the shader: lunar-Lambert light, traced shadows, fine grain close up ---------------------------------

const VERT = `
attribute float aShadow;
varying vec3 vN;
varying vec3 vP;
varying vec3 vC;
varying float vS;
varying vec3 vShView;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vShView = (modelViewMatrix * vec4(position, 1.0)).xyz;
  vN = normal;
  vP = position;
  vC = color;
  vS = aShadow;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const FRAG = `
uniform vec3 uSun;
uniform float uSunI;
uniform vec3 uEarth;
uniform float uEarthI;
uniform vec3 uCam;
uniform float uHole;
varying vec3 vN;
varying vec3 vP;
varying vec3 vC;
varying float vS;
varying vec3 vShView;
#include <common>
#include <logdepthbuf_pars_fragment>
${SHADOW_GLSL}
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y);
}
// the slope of the regolith's grain, a few scales from a hand's width to a few metres
vec2 grain(vec2 p) {
  vec2 g = vec2(0.0);
  float a = 0.5, s = 0.45;
  for (int k = 0; k < 4; k++) {
    float e = 0.05 / s;
    float c = vnoise(p * s);
    g += a * vec2(vnoise((p + vec2(e, 0.0)) * s) - c, vnoise((p + vec2(0.0, e)) * s) - c) / e;
    s *= 2.3;
    a *= 0.55;
  }
  return g;
}
void main() {
  #include <logdepthbuf_fragment>
  if (uHole > 0.0 && max(abs(vP.x), abs(vP.z)) < uHole) discard;
  vec3 n = normalize(vN);
  float dist = length(uCam - vP);
  float near = 1.0 - smoothstep(25.0, 260.0, dist);
  if (near > 0.0) {
    vec2 g = grain(vP.xz);
    n = normalize(n + vec3(-g.x, 0.0, -g.y) * 0.11 * near);
  }
  vec3 v = normalize(uCam - vP);
  float ci = max(dot(n, uSun), 0.0);
  float ce = max(dot(n, v), 0.03);
  // lunar-Lambert: mostly Lommel-Seeliger, a little Lambert
  float refl = 1.4 * ci / (ci + ce) + 0.3 * ci;
  // fine speckle in the albedo near by
  float speck = mix(1.0, 0.82 + 0.36 * vnoise(vP.xz * 3.1), near);
  vec3 col = vC * speck * (uSunI * refl * vS * moonShadow(vShView) + uEarthI * max(dot(n, uEarth), 0.0));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();

export class MoonSurface {
  constructor(sim, { km, l2r }) {
    this.sim = sim;
    this.game = sim.game;
    this.km = km;
    this.l2r = l2r;
    this.state = 'off';          // 'descent' | 'landed' | 'ascent'
    this.group = new THREE.Group();
    this.group.scale.setScalar(UNIT);
    this.group.visible = false;
    this.game.scene.add(this.group);
    this.patches = [];
    this.siteB = new THREE.Vector3();     // the landing site: up, in the Moon's own turning frame
    this.basis = new THREE.Quaternion();  // the site's east / up / south in the world
    this.up = new THREE.Vector3();
    this.siteReal = new THREE.Vector3();
    this.alt = 0;                         // ship centre over the site's ground (m)
    this.hSite = 0;
    this.legK = 0;
    this.maps = null;
    this.mapsLoading = null;
    this.legs = this.buildLegs();
    this.game.scene.add(this.legs);
    this.setupShadow();
    this.material = (hole) => new THREE.ShaderMaterial({
      vertexColors: true,
      uniforms: {
        uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunI: { value: 2.2 },
        uEarth: { value: new THREE.Vector3(0, 1, 0) }, uEarthI: { value: 0 },
        uCam: { value: new THREE.Vector3() }, uHole: { value: hole },
        ...MOON_SHADOW,
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
    });
  }

  get active() {
    return this.state !== 'off';
  }

  get moon() {
    return this.sim.moon;
  }

  // ----- when L may be pressed -----------------------------------------------------------------

  altitudeKm() {
    const m = this.moon;
    return (m.group.position.distanceTo(this.sim.shipPos) - m.radius) * this.km;
  }

  canLand() {
    const g = this.game;
    return this.state === 'off' && !this.sim.goto && g.flying() && !g.onFoot.active && this.altitudeKm() < RANGE_KM;
  }

  // L: land when near the Moon, lift off when down; false if L means nothing here (it vents the reactor then)
  handleKey() {
    const g = this.game;
    if (this.state === 'landed') {
      if (g.onFoot.active) {
        g.hud.toast('Erst zurück an den Pilotensitz, dann abheben', 'info');
        return true;
      }
      this.liftOff();
      return true;
    }
    if (this.state !== 'off') return true;
    if (this.canLand()) {
      this.land();
      return true;
    }
    return false;
  }

  // ----- landing ---------------------------------------------------------------------------------

  async land() {
    const sim = this.sim;
    const g = this.game;
    sim.setFrame(this.moon);
    // The site straight under the ship, in the Moon's own frame
    const qm = this.moonQuat(_q);
    this.siteB.copy(sim.shipPos).sub(this.moon.group.position).normalize().applyQuaternion(qm.invert());
    const lat = Math.asin(THREE.MathUtils.clamp(this.siteB.y, -1, 1));
    const lon = -Math.atan2(this.siteB.z, this.siteB.x);
    this.lat = lat;
    this.lon = lon;
    this.state = 'descent';
    this.startAlt = this.altitudeKm() * 1000;
    this.fromQuat = g.ship.quaternion.clone();
    this.t = 0;
    this.hSite = 0;
    this.ready = false;
    this.legK = 0;
    g.hud.toast(`Landeanflug: ${this.placeName()}`, 'info');
    if (!this.maps) {
      this.mapsLoading = this.mapsLoading || Promise.all([loadPixels('/maps/moon_height.jpg'), loadPixels('/maps/moon.jpg')]);
      try {
        const [height, color] = await this.mapsLoading;
        this.maps = { height, color };
      } catch (e) {
        this.state = 'off';
        g.hud.toast('Landung abgebrochen: Mondkarten fehlen', 'warn');
        return;
      }
    }
    if (this.state !== 'descent') return;
    this.seed = (Math.round(lat * 573) * 7919 + Math.round(lon * 573)) | 0;
    this.hSite = this.macroHeight(0, 0);
    this.density = 0.6 + 0.7 * smooth(0.28, 0.5, this.macroAlbedo(0, 0)[0]);
    this.dur = THREE.MathUtils.clamp(5 + Math.log10(Math.max(this.startAlt, 100) / 100) * 2.4, 6, 16);
    this.buildJob = this.buildAll();
    // the ship's solid hull throws a shadow (not its glass, glows and lamps)
    g.ship.mesh.traverse((o) => {
      const m = o.material;
      if (o.isMesh && m && !m.transparent && m.blending !== THREE.AdditiveBlending) o.layers.enable(SHADOW_LAYER);
    });
  }

  liftOff() {
    this.state = 'ascent';
    this.t = 0;
    this.fromAlt = this.alt;
    this.game.hud.toast('Abheben', 'info');
  }

  placeName() {
    const d = (r) => Math.abs(r * THREE.MathUtils.RAD2DEG).toFixed(1).replace('.', ',');
    return `${d(this.lat)}° ${this.lat >= 0 ? 'N' : 'S'} · ${d(this.lon)}° ${this.lon >= 0 ? 'O' : 'W'}`;
  }

  moonQuat(out) {
    const mesh = this.moon.body.mesh;
    mesh.updateWorldMatrix(true, false);
    return mesh.getWorldQuaternion(out);
  }

  // ----- the ground -------------------------------------------------------------------------------

  // local metres (x east, z south) to latitude / east longitude
  latLon(x, z) {
    const lat = this.lat - z / R_M;
    const lon = this.lon + x / (R_M * Math.max(0.05, Math.cos(this.lat)));
    return [lat, lon];
  }

  macroHeight(x, z) {
    const [lat, lon] = this.latLon(x, z);
    return H_LOW + (sampleMap(this.maps.height, lat, lon, 0) / 255) * H_SPAN;
  }

  macroAlbedo(x, z) {
    const [lat, lon] = this.latLon(x, z);
    const m = this.maps.color;
    return [sampleMap(m, lat, lon, 0) / 255, sampleMap(m, lat, lon, 1) / 255, sampleMap(m, lat, lon, 2) / 255];
  }

  // Height (m over the Moon's mean radius) and brightness at a point, with craters down to minCell
  sample(x, z, minCell, out) {
    let h = this.macroHeight(x, z);
    let bright = 0;
    // the regolith's slow roll
    h += (valueNoise(x / 900, z / 900, this.seed + 1) - 0.5) * 14 + (valueNoise(x / 210, z / 210, this.seed + 2) - 0.5) * 3.2;
    for (let L = 0; L < LAYERS.length; L++) {
      const { cell, p } = LAYERS[L];
      if (cell < minCell) break;
      const ci = Math.floor(x / cell), cj = Math.floor(z / cell);
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          const i = ci + di, j = cj + dj;
          if (hash3(i, j, this.seed + L * 31) > p * this.density) continue;
          const cx = (i + 0.15 + 0.7 * hash3(i, j, this.seed + L * 31 + 1)) * cell;
          const cz = (j + 0.15 + 0.7 * hash3(i, j, this.seed + L * 31 + 2)) * cell;
          const R = cell * (0.12 + 0.3 * hash3(i, j, this.seed + L * 31 + 3));
          const dx = x - cx, dz = z - cz;
          const d2 = dx * dx + dz * dz;
          if (d2 > 5.76 * R * R) continue;
          const s = Math.sqrt(d2) / R;
          const a = 0.25 + 0.75 * hash3(i, j, this.seed + L * 31 + 4) ** 1.6;
          h += craterHeight(s, 2 * R, a);
          if (a > 0.8) bright += ((a - 0.8) / 0.2) * (s < 1 ? 0.35 : 0.5 * Math.exp(-(s - 1) * 2.2));
        }
      }
    }
    out.h = h;
    out.bright = bright;
    return out;
  }

  // Builds the patches a few rows a frame (a generator: next() each frame until done)
  *buildAll() {
    this.disposePatches();
    const s = { h: 0, bright: 0 };
    for (let pi = 0; pi < PATCHES.length; pi++) {
      const P = PATCHES[pi];
      const n = P.n, half = P.half, step = (2 * half) / (n - 1);
      const pos = new Float32Array(n * n * 3);
      const col = new Float32Array(n * n * 3);
      const heights = new Float32Array(n * n);
      const shadow = new Float32Array(n * n).fill(1);
      for (let r = 0; r < n; r++) {
        const z = -half + r * step;
        for (let c = 0; c < n; c++) {
          const x = -half + c * step;
          this.sample(x, z, P.minCell, s);
          let h = s.h;
          // The outermost patch fades into the Moon of the backdrop at its edge
          if (P.fade) h *= 1 - smooth(0.55, 0.97, Math.max(Math.abs(x), Math.abs(z)) / half);
          h -= (x * x + z * z) / (2 * R_M);
          const k = r * n + c;
          heights[k] = h;
          // a skirt round the finer patches, hiding any crack against the coarser one beneath
          const edge = !P.fade && (r === 0 || c === 0 || r === n - 1 || c === n - 1);
          pos[k * 3] = x;
          pos[k * 3 + 1] = h - (edge ? step * 2 : 0);
          pos[k * 3 + 2] = z;
          const alb = this.macroAlbedo(x, z);
          const b = 1 + s.bright;
          for (let ch = 0; ch < 3; ch++) col[k * 3 + ch] = Math.min(1, (alb[ch] * b) ** 2.2);
        }
        if (r % 24 === 23) yield;
      }
      const idx = new Uint32Array((n - 1) * (n - 1) * 6);
      let q = 0;
      for (let r = 0; r < n - 1; r++) {
        for (let c = 0; c < n - 1; c++) {
          const a = r * n + c, b = a + 1, d = a + n, e = d + 1;
          idx[q++] = a; idx[q++] = d; idx[q++] = b;
          idx[q++] = b; idx[q++] = d; idx[q++] = e;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aShadow', new THREE.BufferAttribute(shadow, 1));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeVertexNormals();
      const next = PATCHES[pi + 1];
      const mat = this.material(next ? next.half - step * 0.5 : 0);
      // the coarser patch yields where they overlap
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = 2 * (PATCHES.length - pi);
      mat.polygonOffsetUnits = 2 * (PATCHES.length - pi);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.patches.push({ ...P, step, heights, mesh, shadow });
      yield;
    }
    this.buildRocks();
    // The ship stands on its highest pad
    const pads = [[0, 0], [-2.6, -3.2], [2.6, -3.2], [-2.6, 6], [2.6, 6]];
    this.hGround = Math.max(...pads.map(([x, z]) => this.heightAt(x, z)));
    this.ready = true;
    this.shadowSun = null;
  }

  disposePatches() {
    this.patches.forEach((p) => {
      this.group.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    });
    this.patches = [];
    if (this.rocks) {
      this.group.remove(this.rocks);
      this.rocks.geometry.dispose();
      this.rocks.material.dispose();
      this.rocks = null;
    }
  }

  // Ground height (m, in the site's flat frame, curvature included) from the finest patch that has the point
  heightAt(x, z) {
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const P = this.patches[i];
      const u = (x + P.half) / P.step, v = (z + P.half) / P.step;
      if (u < 0 || v < 0 || u > P.n - 1.001 || v > P.n - 1.001) continue;
      const c = Math.floor(u), r = Math.floor(v);
      const fx = u - c, fz = v - r;
      const H = P.heights, n = P.n, k = r * n + c;
      return (H[k] * (1 - fx) + H[k + 1] * fx) * (1 - fz) + (H[k + n] * (1 - fx) + H[k + n + 1] * fx) * fz;
    }
    return this.hSite - (x * x + z * z) / (2 * R_M);
  }

  // Boulders: thousands of them near the ship, a few metres at most, with the size spread of real ones
  buildRocks() {
    const N = 1400;
    // indexed, so the bumps stay smooth rather than faceted
    const base = mergeVertices(new THREE.IcosahedronGeometry(1, 3));
    const p = base.attributes.position;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const k = 1 + (valueNoise(_v.x * 1.7 + 5, _v.z * 1.7 + _v.y * 1.3, 77) - 0.5) * 0.55;
      _v.multiplyScalar(k);
      _v.y *= 0.62;
      p.setXYZ(i, _v.x, _v.y, _v.z);
    }
    base.computeVertexNormals();
    const mat = patchMoonShadow(new THREE.MeshStandardMaterial({ color: 0x8d8a85, roughness: 1, metalness: 0 }), { value: 1 });
    const rocks = new THREE.InstancedMesh(base, mat, N);
    rocks.layers.enable(SHADOW_LAYER);
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    let n = 0;
    this.rockList = [];
    for (let i = 0; i < N * 3 && n < N; i++) {
      const r = 14 + 900 * hash3(i, 1, this.seed + 900) ** 1.7;
      const a = hash3(i, 2, this.seed + 900) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const size = 0.1 + 1.4 * hash3(i, 3, this.seed + 900) ** 7;
      dummy.position.set(x, this.heightAt(x, z) + size * 0.25, z);
      dummy.rotation.set(hash3(i, 4, this.seed) * 0.6, hash3(i, 5, this.seed) * 6.3, hash3(i, 6, this.seed) * 0.6);
      dummy.scale.set(size * (0.8 + 0.5 * hash3(i, 7, this.seed)), size, size * (0.8 + 0.5 * hash3(i, 8, this.seed)));
      dummy.updateMatrix();
      rocks.setMatrixAt(n, dummy.matrix);
      const alb = this.macroAlbedo(x, z);
      c.setRGB(alb[0] * 1.35, alb[1] * 1.32, alb[2] * 1.3, THREE.SRGBColorSpace);
      // the bigger ones stop a walker
      if (size > 0.3) this.rockList.push([x, z, size * 0.95]);
      rocks.setColorAt(n, c);
      n++;
    }
    rocks.count = n;
    rocks.frustumCulled = false;
    this.rocks = rocks;
    this.group.add(rocks);
  }

  // ----- shadows: for each point, does the ground towards the Sun rise above it? --------------------------

  updateShadows(sun) {
    if (!this.ready) return;
    // A new pass when the Sun has moved a twentieth of a degree
    if (!this.shadowSun || this.shadowSun.angleTo(sun) > 0.0009) {
      if (!this.shadowJob) {
        this.shadowSun = sun.clone();
        this.shadowJob = this.traceShadows(sun.clone());
      }
    }
    if (this.shadowJob && this.shadowJob.next().done) this.shadowJob = null;
  }

  *traceShadows(sun) {
    const flat = Math.hypot(sun.x, sun.z);
    const tanSun = sun.y / Math.max(flat, 1e-6);
    const dx = sun.x / Math.max(flat, 1e-6), dz = sun.z / Math.max(flat, 1e-6);
    const halfSun = 0.0047;   // the Sun's half width, radians: the soft edge of every shadow
    let budget = 0;
    for (let pi = this.patches.length - 1; pi >= 0; pi--) {
      const P = this.patches[pi];
      const n = P.n;
      const attr = P.mesh.geometry.attributes.aShadow;
      const out = attr.array;
      for (let k = 0; k < n * n; k++) {
        if (sun.y < -0.01) {
          out[k] = 0;
        } else {
          const x = -P.half + (k % n) * P.step, z = -P.half + Math.floor(k / n) * P.step;
          const h0 = P.heights[k] + 0.3;
          let best = -1e9;
          for (let t = P.step * 0.8; t < P.trace; t *= 1.13) {
            const tan = (this.heightAt(x + dx * t, z + dz * t) - h0) / t;
            if (tan > best) best = tan;
            if (best > tanSun + 0.02) break;
          }
          const diff = Math.atan(tanSun) - Math.atan(best);
          out[k] = smooth(-halfSun, halfSun, diff);
        }
        if (++budget > 14000) {
          budget = 0;
          attr.needsUpdate = true;
          yield;
        }
      }
      attr.needsUpdate = true;
    }
  }

  // ----- the landing legs -----------------------------------------------------------------------------

  buildLegs() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x6a6e72, roughness: 0.55, metalness: 0.5 });
    const ochre = new THREE.MeshStandardMaterial({ color: 0xc07a24, roughness: 0.6 });
    this.legParts = [];
    [[-1, -3.2], [1, -3.2], [-1, 6.0], [1, 6.0]].forEach(([sx, z]) => {
      const leg = new THREE.Group();
      leg.position.set(sx * 1.7, -1.7, z);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1, 10), metal);
      leg.add(strut);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.12, 16), ochre);
      leg.add(pad);
      g.add(leg);
      this.legParts.push({ leg, strut, pad, sx });
    });
    g.traverse((o) => { if (o.isMesh) o.layers.enable(SHADOW_LAYER); });
    g.scale.setScalar(UNIT);
    g.visible = false;
    return g;
  }

  updateLegs() {
    const ship = this.game.ship;
    const k = this.legK;
    this.legs.visible = k > 0.001;
    if (!this.legs.visible) return;
    this.legs.position.copy(ship.position);
    this.legs.quaternion.copy(ship.quaternion);
    // From the hull down and out to the pad on the ground
    const reach = (CLEAR - 1.7) * k;
    this.legParts.forEach(({ strut, pad, sx }) => {
      const foot = _w.set(sx * 0.9 * k, -reach, 0);
      strut.position.copy(foot).multiplyScalar(0.5);
      strut.scale.set(1, Math.max(0.01, foot.length()), 1);
      strut.quaternion.setFromUnitVectors(_v.set(0, 1, 0), foot.clone().normalize().negate());
      pad.position.copy(foot);
      pad.visible = k > 0.6;
    });
  }

  // ----- each frame -------------------------------------------------------------------------------------

  // Before the ship moves: it does not, while landing, landed or lifting off
  beforeShip() {
    const ship = this.game.ship;
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.boosting = false;
    ship.rotationSpeed.pitch = ship.rotationSpeed.yaw = ship.rotationSpeed.roll = 0;
    // level with the ground at the site, nose to the north
    const k = this.state === 'descent' ? smooth(0, 0.35, this.t) : 1;
    ship.quaternion.slerpQuaternions(this.fromQuat || this.basis, this.basis, k);
    ship.mesh.quaternion.copy(ship.quaternion);
  }

  // In realSim.sync, instead of the ship's own move: where the ship is over the turning Moon
  pin(dt) {
    const sim = this.sim;
    const g = this.game;
    if (this.buildJob && this.buildJob.next().done) this.buildJob = null;
    const moon = this.moon;
    const qm = this.moonQuat(_q);
    this.up.copy(this.siteB).applyQuaternion(qm);
    // east, up, south of the site in the world
    const east = _v.set(0, 1, 0).applyQuaternion(qm).cross(this.up).normalize();
    const south = _w.crossVectors(east, this.up);
    this.basis.setFromRotationMatrix(_m.makeBasis(east, this.up, south));

    const base = this.ready ? this.hGround : this.hSite;
    const ground = base + CLEAR;
    if (this.state === 'descent') {
      // Only once the ground is ready does the ship come all the way down
      const limit = this.ready ? 1 : 0.6;
      this.t = Math.min(limit, this.t + dt / (this.dur || 10));
      const k = this.t * this.t * this.t * (this.t * (this.t * 6 - 15) + 10);
      const a0 = Math.max(this.startAlt - this.hSite, CLEAR + 1);
      this.alt = Math.exp(THREE.MathUtils.lerp(Math.log(a0), Math.log(CLEAR), k)) + base;
      this.legK = smooth(320, 40, this.alt - base);
      if (this.t >= 1) {
        this.state = 'landed';
        this.alt = ground;
        g.hud.toast(`Gelandet · ${this.placeName()} · U aufstehen, im Frachtraum die Bodenluke`, 'info');
        g.ship.shake = Math.max(g.ship.shake || 0, 0.4);
      }
    } else if (this.state === 'landed') {
      this.alt = ground;
      this.legK = 1;
    } else if (this.state === 'ascent') {
      this.t = Math.min(1, this.t + dt / 7);
      const k = this.t * this.t;
      this.alt = this.hSite + Math.exp(THREE.MathUtils.lerp(Math.log(CLEAR), Math.log(25000), k));
      this.legK = smooth(150, 30, this.alt - this.hSite);
      if (this.t >= 1) this.finish();
    }
    if (this.state === 'off') return;
    // R in realSim units plus the altitude
    const r = moon.radius + this.alt / 1000 / this.km;
    sim.offset.copy(this.up).multiplyScalar(r);
    this.siteReal.copy(moon.group.position).addScaledVector(this.up, moon.radius);
  }

  // After realSim has placed the ship: the ground and its light
  place() {
    if (this.state === 'off') return;
    const sim = this.sim;
    const g = this.game;
    const ship = g.ship;
    // ground origin in the ship's world: the site point, relative to the ship
    this.group.position.copy(this.siteReal).sub(sim.shipPos).divideScalar(this.l2r).add(ship.position);
    this.group.quaternion.copy(this.basis);
    this.group.visible = this.patches.length > 0;
    this.updateLegs();
    if (!this.group.visible) return;
    this.group.updateMatrixWorld(true);
    _q.copy(this.basis).invert();
    const sun = _v.copy(sim.toSun).applyQuaternion(_q);
    const earth = sim.planets.find((p) => p.name === 'Earth');
    const toEarth = _w.copy(earth.group.position).sub(this.siteReal).normalize().applyQuaternion(_q);
    // Earthshine: the more of Earth's day side faces the Moon, the brighter the night
    const earthLit = 0.5 * (1 + _v.clone().copy(sim.toSun).dot(_w.copy(this.siteReal).sub(earth.group.position).normalize()));
    const cam = this.group.worldToLocal(g.camera.position.clone());
    const vis = sim.sunVisibilityAt ? sim.sunVisibilityAt(sim.shipPos) : 1;
    this.patches.forEach((p) => {
      const u = p.mesh.material.uniforms;
      u.uSun.value.copy(sun);
      // as bright as the ship's hull in the same sunlight (three's lights divide a Lambert surface by pi)
      u.uSunI.value = 0.34 * vis;
      u.uEarth.value.copy(toEarth);
      u.uEarthI.value = 0.012 * earthLit;
      u.uCam.value.copy(cam);
    });
    this.updateShadows(sun);
    this.renderShadow();
  }

  // ----- shadows of what stands on the ground: a depth picture from the Sun ---------------------------

  setupShadow() {
    const N = 2048;
    const depth = new THREE.DepthTexture(N, N);
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.shRT = new THREE.WebGLRenderTarget(N, N, { depthTexture: depth, depthBuffer: true });
    this.shCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.shCam.layers.set(SHADOW_LAYER);
    this.shMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    this.shVP = new THREE.Matrix4();
    this.shBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    MOON_SHADOW.uShMap.value = depth;
    MOON_SHADOW.uShTexel.value = 1 / N;
    // Whichever camera draws the scene: from its view space into the picture
    const scene = this.game.scene;
    const prev = scene.onBeforeRender;
    scene.onBeforeRender = (renderer, sc, camera, target) => {
      if (prev) prev(renderer, sc, camera, target);
      if (camera !== this.shCam && MOON_SHADOW.uShOn.value > 0) MOON_SHADOW.uShFromView.value.multiplyMatrices(this.shVP, camera.matrixWorld);
    };
  }

  renderShadow() {
    const sim = this.sim;
    const g = this.game;
    const ship = g.ship;
    const sun = sim.toSun;
    const on = this.state === 'landed' || (this.state === 'descent' && this.alt - this.hSite < 400);
    // the Sun's height over the site's horizon
    if (!on || this.patches.length === 0 || sun.dot(this.up) < 0.003) {
      MOON_SHADOW.uShOn.value = 0;
      return;
    }
    // The picture covers the ship and, if outside, the astronaut, and the ground between
    const eva = g.onFoot && g.onFoot.eva;
    let fx = 0, fz = 0, half = 30;
    if (eva && eva.active && eva.surface) {
      fx = eva.pos.x * 0.5;
      fz = eva.pos.z * 0.5;
      half = Math.min(260, Math.max(30, Math.hypot(eva.pos.x, eva.pos.z) * 0.5 + 24));
    }
    const focus = _v.set(fx, 0, fz).multiplyScalar(UNIT).applyQuaternion(ship.quaternion).add(ship.position);
    const cam = this.shCam;
    const back = 600 * UNIT;
    cam.position.copy(focus).addScaledVector(sun, back);
    cam.up.copy(Math.abs(sun.y) > 0.95 ? _w.set(1, 0, 0) : _w.set(0, 1, 0));
    cam.lookAt(focus);
    cam.left = -half * UNIT;
    cam.right = half * UNIT;
    cam.top = half * UNIT;
    cam.bottom = -half * UNIT;
    cam.near = 0;
    cam.far = back * 2.5;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    this.shVP.multiplyMatrices(this.shBias, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // a few centimetres of bias, in the picture's depth range
    MOON_SHADOW.uShBias.value = 0.04 / (back * 2.5 / UNIT);

    const r = g.renderer;
    const scene = g.scene;
    const prevTarget = r.getRenderTarget();
    const bg = scene.background;
    const ov = scene.overrideMaterial;
    scene.background = null;
    scene.overrideMaterial = this.shMat;
    r.setRenderTarget(this.shRT);
    r.clear(true, true, false);
    r.render(scene, cam);
    r.setRenderTarget(prevTarget);
    scene.background = bg;
    scene.overrideMaterial = ov;
    MOON_SHADOW.uShOn.value = 1;
  }

  // The ground's own traced shade (0 dark, 1 in the Sun) at a point in the ship's metres
  shadeAt(x, z) {
    if (!this.ready) return 1;
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const P = this.patches[i];
      const u = (x + P.half) / P.step, v = (z + P.half) / P.step;
      if (u < 0 || v < 0 || u > P.n - 1.001 || v > P.n - 1.001) continue;
      const S = P.mesh.geometry.attributes.aShadow.array;
      const k = Math.round(v) * P.n + Math.round(u);
      return S[k];
    }
    return 1;
  }

  // Up and away: the ground goes, the ship is the realistic mode's own again
  finish() {
    this.state = 'off';
    MOON_SHADOW.uShOn.value = 0;
    this.group.visible = false;
    this.legs.visible = false;
    this.legK = 0;
    this.buildJob = null;
    this.shadowJob = null;
    this.disposePatches();
    this.ready = false;
    this.game.hud.toast('Im Orbit', 'info');
  }

  // ----- for the astronaut (eva.js): ground under a point in the ship's own metres ----------------------

  groundUnderShip(x, z) {
    return this.heightAt(x, z) - this.alt;
  }

  get gravity() {
    return GRAVITY;
  }
}
