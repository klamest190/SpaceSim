import * as THREE from 'three';
import { equatorialToGame } from './sky';

// The big swarms of internet satellites in low orbit: Starlink (over 11,000), OneWeb and Amazon's Kuiper, each
// where it really is. Too many to be crafts of their own, they are points of light only: a few metres across, they
// shine faintly (about 5th magnitude from 550 km) while the Sun is on them and vanish in Earth's shadow, so from low
// orbit a stream of slow "stars" drifts by after sunset and before sunrise, freshly launched ones in a line.
//
// Elements: CelesTrak's public NORAD data, fetched at most every 12 hours and kept in the browser; without a
// connection (or while CelesTrak asks to wait) the copy of 2026-12-05 in public/data/swarm.json stands in.
// Orbits are near circles: Kepler with Earth's flattening (J2) turning the planes and drag for the low ones.
// Brightness and shadow are worked out on the graphics card.

const MU_E = 398600.4418;
const RE = 6378.137;
const J2 = 1.08263e-3;
const DEG = Math.PI / 180;
const CACHE_KEY = 'spacesim-swarm-v1';
const REFRESH_MS = 12 * 3600 * 1000;
const URL = (g) => `https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=json`;
const BUNDLED = `${import.meta.env.BASE_URL}data/swarm.json`;
// H: brightness at 1,000 km, half lit (standard magnitude); a tint for the eye
const GROUPS = {
  starlink: { H: 5.6, label: 'Starlink' },
  oneweb: { H: 6.6, label: 'OneWeb' },
  kuiper: { H: 6.0, label: 'Kuiper' },
};

const EX = equatorialToGame(0, 0);
const EY = equatorialToGame(90, 0);
const EZ = equatorialToGame(0, 90);
const J2000 = Date.UTC(2000, 0, 1, 12);

const VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aH;
uniform vec3 uEarth;      // Earth's centre relative to the camera (units)
uniform float uEarthR;
uniform vec3 uSunDir;     // towards the Sun
uniform float uKm;        // km per unit
uniform float uPx;
uniform float uGain;
varying float vLum;
void main() {
  vec3 rel = position - uEarth;
  float along = dot(rel, uSunDir);
  float across = length(rel - uSunDir * along);
  float lit = along < 0.0 ? smoothstep(uEarthR * 0.995, uEarthR * 1.01, across) : 1.0;
  float dKm = max(length(position) * uKm, 0.001);
  float c = clamp(dot(uSunDir, -normalize(position)), -1.0, 1.0);
  float a = acos(c);
  float phase = max(1e-3, (sin(a) + (PI - a) * c) / PI);
  float mag = aH + 5.0 * log(dKm / 1000.0) / log(10.0) - 2.5 * log(phase / 0.5) / log(10.0);
  float flux = pow(10.0, -0.4 * (mag - 1.0));
  vLum = min(2.0, 0.9 * sqrt(flux)) * uGain * lit;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = vLum < 0.015 ? 0.0 : clamp(1.2 + 2.6 * pow(flux, 0.35), 1.2, 4.0) * uPx;
  #include <logdepthbuf_vertex>
}
`;
const FRAGMENT = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying float vLum;
void main() {
  #include <logdepthbuf_fragment>
  if (vLum < 0.015) discard;
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  gl_FragColor = vec4(vec3(1.0, 0.97, 0.92) * vLum * mix(1.0, exp(-r2 * 2.5), 0.6), 1.0);
}
`;

export class RealSwarm {
  constructor(sim, { km }) {
    this.sim = sim;
    this.km = km;
    this.count = 0;
    this.source = '';
    this.counts = {};
    this.el = null;          // per satellite: a, n, i, raan0, dRaan, u0, du, ndot, epoch (Float64)
    const cache = this.readCache();
    if (cache) this.apply(cache.data, `CelesTrak, abgerufen ${new Date(cache.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`);
    else this.loadBundled();
    if (!cache || Date.now() - cache.at > REFRESH_MS) setTimeout(() => this.fetchAll(), 8000);
  }

  readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      const c = raw ? JSON.parse(raw) : null;
      return c && c.data && c.data.starlink ? c : null;
    } catch (e) {
      return null;
    }
  }

  async loadBundled() {
    try {
      const r = await fetch(BUNDLED);
      const j = await r.json();
      if (!this.count) this.apply(j.groups, `eingebaut (Stand ${j.at.split('-').reverse().join('.')})`);
    } catch (e) {
      console.warn('Satellitenschwärme fehlen', e);
    }
  }

  async fetchAll() {
    const data = {};
    for (const g of Object.keys(GROUPS)) {
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 30000);
        const r = await fetch(URL(g), { signal: ctl.signal });
        clearTimeout(timer);
        // CelesTrak answers 403 when the same data was fetched less than two hours ago: keep what there is
        if (!r.ok) return;
        const rows = await r.json();
        data[g] = rows.filter((x) => x.MEAN_MOTION > 11).map((x) => [x.NORAD_CAT_ID,
          (Date.parse(`${x.EPOCH}Z`) - J2000) / 86400000, x.MEAN_MOTION, x.ECCENTRICITY, x.INCLINATION,
          x.RA_OF_ASC_NODE, x.ARG_OF_PERICENTER, x.MEAN_ANOMALY, x.MEAN_MOTION_DOT || 0]);
      } catch (e) {
        return;
      }
    }
    const at = Date.now();
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at, data })); } catch (e) { /* full: use it anyway */ }
    this.apply(data, `CelesTrak, abgerufen ${new Date(at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`);
  }

  // Rows [catnr, epoch (days since J2000), rev/day, e, i, RAAN, arg. perigee, mean anomaly, n-dot/2] into flat
  // arrays: near circles, so the position along the orbit is the argument of latitude u = ω + M
  apply(groups, source) {
    const rows = [];
    Object.keys(GROUPS).forEach((g) => {
      (groups[g] || []).forEach((r) => rows.push([g, r]));
      this.counts[g] = (groups[g] || []).length;
    });
    const n = rows.length;
    const F = 9;
    const el = new Float64Array(n * F);
    const H = new Float32Array(n);
    rows.forEach(([g, r], k) => {
      const [, epoch, mm, e, inc, raan, argp, ma, ndot] = r;
      const nRad = (mm * 2 * Math.PI) / 86400;
      const a = Math.cbrt(MU_E / (nRad * nRad));
      const i = inc * DEG;
      const p = a * (1 - e * e);
      const kk = nRad * J2 * (RE / p) ** 2;
      const o = k * F;
      el[o] = a;
      el[o + 1] = epoch;
      el[o + 2] = i;
      el[o + 3] = raan * DEG;
      el[o + 4] = -1.5 * kk * Math.cos(i);                                       // node drift, rad/s
      el[o + 5] = (argp + ma) * DEG;                                              // u at epoch
      el[o + 6] = nRad + 0.75 * kk * (5 * Math.cos(i) ** 2 - 1);                // du/dt: mean motion and perigee turn
      el[o + 7] = ndot * 2 * Math.PI;                                             // rad/day²
      el[o + 8] = 0;
      H[k] = GROUPS[g].H;
    });
    this.el = el;
    this.count = n;
    this.source = source;
    this.build(H);
  }

  build(H) {
    const sim = this.sim;
    if (this.points) {
      sim.scene.remove(this.points);
      this.points.geometry.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.count * 3), 3));
    geo.setAttribute('aH', new THREE.BufferAttribute(H, 1));
    this.mat = this.mat || new THREE.ShaderMaterial({
      uniforms: {
        uEarth: { value: new THREE.Vector3() },
        uEarthR: { value: 1 },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uKm: { value: this.km },
        uPx: { value: sim.renderer.getPixelRatio() },
        uGain: { value: 1 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    sim.scene.add(this.points);
  }

  // Each frame, after the camera has followed the ship
  update() {
    if (!this.points) return;
    const sim = this.sim;
    const cam = sim.camera.position;
    const earth = sim.earth.group.position;
    const u = this.mat.uniforms;
    const show = cam.distanceTo(earth) * this.km < 200000;
    this.points.visible = show;
    if (!show) return;
    this.points.position.copy(cam);
    u.uEarth.value.copy(earth).sub(cam);
    u.uEarthR.value = sim.earth.radius;
    u.uSunDir.value.copy(earth).negate().normalize();
    u.uGain.value = THREE.MathUtils.clamp(sim.skyAdapt || 1, 0.45, 1.3) * sim.skyThrough;
    const days = sim.days;
    const k = 1 / this.km;
    // Earth's centre from the camera, in km (doubles), so the points stay exact close up
    const ex = (earth.x - cam.x) * this.km, ey = (earth.y - cam.y) * this.km, ez = (earth.z - cam.z) * this.km;
    const pos = this.points.geometry.attributes.position.array;
    const el = this.el;
    for (let s = 0, o = 0; s < this.count; s++, o += 9) {
      const dtd = days - el[o + 1];
      const t = dtd * 86400;
      const a = el[o];
      const uu = el[o + 5] + el[o + 6] * t + el[o + 7] * dtd * dtd;
      const O = el[o + 3] + el[o + 4] * t;
      const i = el[o + 2];
      const cu = Math.cos(uu), su = Math.sin(uu), cO = Math.cos(O), sO = Math.sin(O), ci = Math.cos(i), si = Math.sin(i);
      // equatorial J2000
      const x = a * (cO * cu - sO * su * ci);
      const y = a * (sO * cu + cO * su * ci);
      const z = a * (su * si);
      pos[s * 3] = (ex + EX.x * x + EY.x * y + EZ.x * z) * k;
      pos[s * 3 + 1] = (ey + EX.y * x + EY.y * y + EZ.y * z) * k;
      pos[s * 3 + 2] = (ez + EX.z * x + EY.z * y + EZ.z * z) * k;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }

  // How many of each, for the info panel
  summary() {
    return Object.keys(GROUPS).map((g) => `${GROUPS[g].label} ${(this.counts[g] || 0).toLocaleString('de-DE')}`).join(' · ');
  }
}
