import * as THREE from 'three';
import { BSC_DATA, BSC_COUNT } from './starCatalog';
import { BSC_DIST } from './starDistances';
import { equatorialToGame } from './sky';
import { starColor } from './solarSystem';
import { PlanetBody } from './planets';
import { SOL, NEAR_SYSTEMS, ALL_SYSTEMS, PC_KM, starKind, companionOffset } from './nearStars';

// The stars of the realistic mode as places: the night sky drawn from wherever the eye is (every naked-eye star at
// its true distance, so the near ones shift and change brightness on a jump between the stars), the neighbour
// systems as targets, and the bodies that stand in for a foreign system's stars once the ship is there.
//
// The sky: the Yale Bright Star Catalogue with the Hipparcos distances (starDistances.js), the neighbours from
// nearStars.js (most are too faint for the catalogue: Proxima, Barnard's Star, Wolf 359) and the Sun itself, which
// only shows once the eye is a few thousand AU away from it. Brightness and size as the career draws its stars, from
// the magnitude seen from the eye; a star nearer than STAR_FADE fades out (it is a body there, see realSim.js).

const STAR_DISTANCE = 120000;           // as the career's star sphere (solarSystem.js)
export const STAR_FADE = [0.01, 0.02];  // parsecs (2000 to 4000 AU): a star's point fades in over this
const FAR_PC = 1000;                    // stars without a measured distance: far enough that nothing shifts them
const SUN_KM = 696340;

const STAR_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aPc;
attribute float aAbs;
attribute vec3 aTint;
uniform vec3 uObs;
uniform float uGain;
uniform float uPx;
varying vec3 vCol;
varying float vSize;
void main() {
  vec3 rel = aPc - uObs;
  float d = max(length(rel), 1e-7);
  vec3 dir = rel / d;
  // Seen from here: the magnitude from the absolute one, then as the career draws a star of that magnitude
  float mag = aAbs + 5.0 * log(d / 10.0) / log(10.0);
  float flux = pow(10.0, -0.4 * (mag - 1.0));
  float fade = smoothstep(${STAR_FADE[0].toFixed(3)}, ${STAR_FADE[1].toFixed(3)}, d);
  float lum = min(4.0, 0.9 * sqrt(flux)) * fade;
  vCol = aTint * lum * uGain;
  vec4 mv = modelViewMatrix * vec4(dir * ${STAR_DISTANCE.toFixed(1)}, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = clamp(1.2 + 2.6 * pow(flux, 0.35), 1.2, 8.0);
  gl_PointSize = fade > 0.0 ? max(1.0, size * uPx * clamp(0.55 + 0.45 * uGain, 0.6, 1.2)) : 0.0;
  vSize = gl_PointSize;
  #include <logdepthbuf_vertex>
}
`;
const STAR_FRAGMENT = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying vec3 vCol;
varying float vSize;
void main() {
  #include <logdepthbuf_fragment>
  if (vSize < 0.5) discard;
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  float a = mix(1.0, exp(-r2 * 2.5), smoothstep(2.0, 4.5, vSize));
  gl_FragColor = vec4(vCol * a, 1.0);
}
`;

const _v = new THREE.Vector3();
const _c = new THREE.Color();
const _sunC = new THREE.Color();

// A star's disc colour: its temperature against the Sun's, applied to the Sun's own white, a little softened
export function discTint(kelvin, out = new THREE.Vector3()) {
  starColor(kelvin, _c);
  starColor(5772, _sunC);
  const r = _c.r / _sunC.r, g = _c.g / _sunC.g, b = _c.b / _sunC.b;
  const m = Math.max(r, g, b);
  out.set(r / m, g / m, b / m).lerp(_v.set(1, 1, 1), 0.2).multiply(_v.set(1, 0.95, 0.86));
  return out.multiplyScalar(1 / Math.max(out.x, out.y, out.z));
}

export class RealStars {
  // sim: the RealSim; km: kilometres per unit there; l2r: ship-world units to units there
  constructor(sim, { km, l2r }) {
    this.sim = sim;
    this.km = km;
    this.l2r = l2r;
    this.pcUnits = PC_KM / km;
    this.obs = new THREE.Vector3();
    this.buildSky();
    this.buildTargets();
  }

  // ----- the sky -------------------------------------------------------------------------------

  buildSky() {
    const bytes = Uint8Array.from(atob(BSC_DATA), (ch) => ch.charCodeAt(0));
    const cat = new Uint16Array(bytes.buffer);
    const db = Uint8Array.from(atob(BSC_DIST), (ch) => ch.charCodeAt(0));
    const dist = new Uint16Array(db.buffer);
    // The neighbours' entries in the catalogue are replaced by their own (exact distance, each star of a pair)
    const skip = new Set();
    const ra0 = [], dec0 = [], mag0 = [];
    for (let i = 0; i < BSC_COUNT; i++) {
      ra0.push(cat[i * 4] / 100);
      dec0.push(cat[i * 4 + 1] / 100 - 90);
      mag0.push(cat[i * 4 + 2] / 100 - 2);
    }
    const dirI = new THREE.Vector3();
    NEAR_SYSTEMS.forEach((sys) => {
      sys.stars.forEach((st) => {
        if (st.V > 6.8) return;
        let best = -1;
        let bestD = 0.15 * Math.PI / 180;
        for (let i = 0; i < BSC_COUNT; i++) {
          if (Math.abs(dec0[i] - sys.dec) > 0.2 || Math.abs(mag0[i] - st.V) > 0.7) continue;
          const d = equatorialToGame(ra0[i], dec0[i], dirI).angleTo(sys.dir);
          if (d < bestD) { bestD = d; best = i; }
        }
        if (best >= 0) skip.add(best);
      });
    });

    const list = [];
    for (let i = 0; i < BSC_COUNT; i++) {
      if (skip.has(i)) continue;
      const code = dist[i];
      const pc = code ? Math.pow(10, (code - 1) / 16000) : FAR_PC;
      list.push({ dir: equatorialToGame(ra0[i], dec0[i]), pc, abs: mag0[i] - 5 * Math.log10(pc / 10), T: cat[i * 4 + 3] * 10 });
    }
    // The neighbours, each star of a pair at its place, and the Sun
    this.nearIndex = new Map();
    ALL_SYSTEMS.forEach((sys) => {
      sys.stars.forEach((st) => {
        this.nearIndex.set(st, list.length);
        list.push({ sys, st, pc: 1, abs: st.absV, T: st.T });
      });
    });

    const n = list.length;
    const pos = new Float32Array(n * 3);
    const pcA = new Float32Array(n * 3);
    const abs = new Float32Array(n);
    const tint = new Float32Array(n * 3);
    list.forEach((s, i) => {
      if (s.sys) this.starPc(s.sys, s.st, 0, _v);
      else _v.copy(s.dir).multiplyScalar(s.pc);
      pcA.set([_v.x, _v.y, _v.z], i * 3);
      abs[i] = s.abs;
      starColor(s.T, _c);
      tint.set([_c.r, _c.g, _c.b], i * 3);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aPc', new THREE.BufferAttribute(pcA, 3));
    geo.setAttribute('aAbs', new THREE.BufferAttribute(abs, 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uGain: { value: 1 }, uPx: { value: this.sim.renderer.getPixelRatio() }, uObs: { value: this.obs } },
      vertexShader: STAR_VERTEX,
      fragmentShader: STAR_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.renderOrder = -5;
    this.points.frustumCulled = false;
    this.list = list;
  }

  // Where a star of a system stands, in parsecs from the Sun (a companion beside its primary)
  starPc(sys, st, days, out) {
    out.copy(sys.pos);
    if (st.orbit) out.addScaledVector(companionOffset(sys, st, days, new THREE.Vector3()), 1 / 206264.8);
    return out;
  }

  // The eye, in parsecs from the Sun
  setObserver(pc) {
    this.obs.copy(pc);
  }

  // ----- the neighbours as targets -----------------------------------------------------------

  buildTargets() {
    this.targets = ALL_SYSTEMS.map((sys) => {
      const st = sys.stars[0];
      const radius = (st.R * SUN_KM) / this.km;
      const name = sys === SOL ? 'Sonne' : sys.name;
      const data = { name, realRadius: st.R * SUN_KM, radius };
      const t = {
        name,
        kind: 'star',
        isStarTarget: true,
        sys,
        star: st,
        group: new THREE.Object3D(),
        radius,
        reach: radius,
        data,
        info: { kind: starKind(st) },
        parent: null,
      };
      t.proxy = { name, kind: 'star', spec: st.spec, group: new THREE.Object3D(), radius: radius / this.l2r, data, parent: null, real: t };
      return t;
    });
  }

  // The targets other than the system the ship is in, placed relative to it (units of realSim)
  placeTargets(here) {
    this.targets.forEach((t) => {
      t.group.position.copy(t.sys.pos).sub(here.pos).multiplyScalar(this.pcUnits);
      t.away = t.sys !== here;
    });
  }

  remoteTargets() {
    return this.targets.filter((t) => t.away);
  }

  targetOf(sys) {
    return this.targets.find((t) => t.sys === sys);
  }

  // ----- the bodies of a foreign system's stars ----------------------------------------------

  // A star drawn as the Sun is (granules, spots, limb, corona), re-dressed for each system
  makeBody(seed) {
    const sim = this.sim;
    const data = { name: 'Stern', isStar: true, realRadius: SUN_KM, radius: SUN_KM / this.km };
    const body = new PlanetBody(sim.renderer, data, seed);
    body.group.visible = false;
    sim.scene.add(body.group);
    const p = {
      name: data.name,
      data,
      body,
      group: body.group,
      mesh: body.mesh,
      radius: data.radius,
      parent: null,
      info: { kind: 'Stern' },
      orbit: null,
      plane: new THREE.Quaternion(),
      H: 0,
      comet: null,
      baseLight: body.uniforms.uLight.value,
      baseSunE: body.uniforms.uSunE.value,
      reach: data.radius,
      isStar: true,
      mu: 0,
      soi: 0,
    };
    p.proxy = { name: data.name, kind: 'star', spec: '', data, body, group: new THREE.Object3D(), radius: data.radius / this.l2r, parent: null, real: p };
    return p;
  }

  // The miniature beside the sight (targetMiniature.js) of a neighbour star: a third stand-in, out where it is
  miniFor(t) {
    if (!this.mini) this.mini = this.makeBody(903);
    if (this.mini.star !== t.star) this.dress(this.mini, t.sys, t.star);
    this.mini.group.position.copy(t.group.position);
    return this.mini;
  }

  dress(p, sys, st) {
    const radius = (st.R * SUN_KM) / this.km;
    p.name = st.name;
    p.data.name = st.name;
    p.data.realRadius = st.R * SUN_KM;
    p.data.radius = radius;
    p.radius = radius;
    p.reach = radius;
    p.sys = sys;
    p.star = st;
    p.info = { kind: starKind(st) };
    p.proxy.name = st.name;
    p.proxy.spec = st.spec;
    p.proxy.radius = radius / this.l2r;
    p.proxy.__wire = null;
    const b = p.body;
    b.radius = radius;
    b.atmosphereTop = radius;
    b.mesh.scale.setScalar(radius);
    b.uniforms.uRadius.value = radius;
    discTint(st.T, b.uniforms.uStarTint.value);
    if (b.corona) {
      b.corona.scale.setScalar(radius * 4.5);
      const t = b.uniforms.uStarTint.value;
      b.corona.material.color.setRGB(0.6 * t.x, 0.56 * t.y / 0.95, 0.5 * t.z / 0.86);
    }
  }
}

export { SOL, NEAR_SYSTEMS, ALL_SYSTEMS };
