import * as THREE from 'three';
import { equatorialToGame } from './sky';
import { daysSinceJ2000 } from './ephemeris';
import { buildCraftModel, trackSun } from './realCraftModels';
import { FALLBACK } from './realCraftData';
import { sfx } from './sfx';

// Real spacecraft in the realistic mode: the ISS, China's Tiangong, Hubble, the James Webb telescope at L2, the GPS
// and Galileo navigation satellites and the ring of geostationary satellites (the big swarms of Starlink, OneWeb and
// Kuiper are points only, see realSwarm.js). Each flies where it really is today: the orbital
// elements come from CelesTrak (public NORAD data), fetched at most every 12 hours and kept in the browser; without
// a connection the elements of 2026-12-04 built into realCraftData.js stand in (and the ring of geostationary
// satellites stays empty). Orbits are propagated as Kepler ellipses with Earth's flattening (J2) turning their planes
// and the slow sink of the low ones by drag; good to a few kilometres for a day or two, as the data is fresh.
//
// Far away they shine as points of light, as bright as they truly are (the ISS outshines every star when the Sun
// is on it, and vanishes in Earth's shadow); close up they are models in their true size, solar wings turned to
// the Sun. The ISS and Tiangong can be docked at, at their forward ports.

const MU_E = 398600.4418;          // km³/s²
const RE = 6378.137;               // km
const J2 = 1.08263e-3;
const CACHE_KEY = 'spacesim-gp-v1';
const REFRESH_MS = 12 * 3600 * 1000;
const SOURCES = { iss: 'CATNR=25544', css: 'CATNR=48274', hst: 'CATNR=20580', gps: 'GROUP=gps-ops', galileo: 'GROUP=galileo', geo: 'GROUP=geo' };
const URL = (q) => `https://celestrak.org/NORAD/elements/gp.php?${q}&FORMAT=json`;
const DEG = Math.PI / 180;

// Close to a craft: within this the cruise drive gives way and, without gravity, the ship moves with it
export const CRAFT_FRAME_KM = 50;
const PROX_KM = 10;                // with gravity: the stabilizer holds the ship at rest next to it (stabilizer on)
const FINE_KM = 2;                 // the engines on a fine setting
const DOCK_ZONE_M = 500;           // precision mode before a port
const DOCK_SPEED = 0.2;            // ship units/s (2 m/s) at full throttle in precision mode
const SHIP_R_M = 7;                // the ship as a ball for bumping into a craft
const CAPTURE_AXIAL_M = 0.6;
const CAPTURE_LATERAL_M = 1.2;
const CAPTURE_SPEED = 0.8;         // m/s
const CAPTURE_ANGLE = 12 * DEG;
const MODEL_RANGE = 135000;        // ship units (1.350 km): beyond, only the point of light
const MINOR_RANGE_KM = 5000;       // GPS and geostationary satellites can be targeted from this close

// The four big ones. H: brightness at 1.000 km, half lit (standard magnitude)
const MAJORS = [
  {
    id: 'iss', name: 'ISS', model: 'iss', H: -1.3, attitude: 'lvlh', dock: 'Andockstutzen IDA-2 vorn am Harmony-Modul',
    kind: 'Internationale Raumstation', short: 'RAUMSTATION',
    fact: 'Seit dem Jahr 2000 ununterbrochen bewohnt. 109 m breit, 420 t schwer; umrundet die Erde rund 15½-mal am Tag.',
  },
  {
    id: 'css', name: 'Tiangong', model: 'tiangong', H: -0.3, attitude: 'lvlh', dock: 'Bugstutzen am Knoten des Kernmoduls Tianhe',
    kind: 'Chinesische Raumstation', short: 'RAUMSTATION',
    fact: 'Kernmodul Tianhe mit den Labormodulen Wentian und Mengtian, seit 2022 vollständig, meist mit drei Taikonauten.',
  },
  {
    id: 'hst', name: 'Hubble', model: 'hubble', H: 2.2, attitude: 'inertial', kind: 'Weltraumteleskop', short: 'TELESKOP',
    fact: 'Seit 1990 im All, Spiegel 2,4 m. Fünfmal von Shuttle-Crews repariert und aufgerüstet. Schaut hier gerade zur Andromedagalaxie.',
  },
  {
    id: 'jwst', name: 'James Webb', model: 'jwst', H: 1.0, attitude: 'sun', kind: 'Weltraumteleskop am Lagrange-Punkt L2', short: 'TELESKOP',
    fact: 'Seit 2022 1,5 Mio. km hinter der Erde. Der Sonnenschild ist so groß wie ein Tennisplatz, dahinter ist es kälter als −230 °C. (Halo-Bahn um L2 genähert.)',
  },
];
const GPS_DEF = {
  model: 'gps', H: 4.8, attitude: 'lvlh', kind: 'Navigationssatellit (GPS)', short: 'NAVIGATION',
  fact: 'Eins von gut 30 GPS-Satelliten in 20.200 km Höhe auf sechs Bahnebenen. An Bord gehen Atomuhren auf die Milliardstelsekunde genau.',
};
const GALILEO_DEF = {
  model: 'gps', H: 5.0, attitude: 'lvlh', kind: 'Navigationssatellit (Galileo)', short: 'NAVIGATION',
  fact: 'Europas Satellitennavigation: rund 30 Satelliten in 23.222 km Höhe auf drei Bahnebenen, mit Wasserstoff-Maser-Uhren an Bord. Galileo ortet auf etwa einen Meter genau.',
};
const GEO_DEF = {
  model: 'geo', H: 4.2, attitude: 'lvlh', kind: 'Geostationärer Satellit', short: 'GEOSTATIONÄR',
  fact: 'In 35.786 km Höhe dauert ein Umlauf einen Sterntag: der Satellit steht scheinbar still über einem Punkt am Äquator.',
};
const SIZE_M = { iss: 109, tiangong: 55, hubble: 13.2, jwst: 21, gps: 11.6, geo: 34 };

// Equatorial axes (J2000) in game axes
const EX = equatorialToGame(0, 0);
const EY = equatorialToGame(90, 0);
const EZ = equatorialToGame(0, 90);
const ECL_N = new THREE.Vector3(0, 1, 0);
const HUBBLE_AXIS = equatorialToGame(10.68, 41.27);   // the Andromeda galaxy

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();

// ----- elements and orbits -------------------------------------------------------------------------

// [name, NORAD no., epoch, mean motion (rev/day), e, i, RAAN, arg. of perigee, mean anomaly, n-dot/2] or a CelesTrak
// OMM record, to what propagate() needs
function parseElements(r) {
  const f = Array.isArray(r) ? r : [r.OBJECT_NAME, r.NORAD_CAT_ID, r.EPOCH, r.MEAN_MOTION, r.ECCENTRICITY, r.INCLINATION,
    r.RA_OF_ASC_NODE, r.ARG_OF_PERICENTER, r.MEAN_ANOMALY, r.MEAN_MOTION_DOT];
  const [name, catnr, epoch, mm, e, inc, raan, argp, ma, ndot] = f;
  const n = (mm * 2 * Math.PI) / 86400;
  const a = Math.cbrt(MU_E / (n * n));
  const i = inc * DEG;
  const p = a * (1 - e * e);
  const k = n * J2 * (RE / p) ** 2;
  return {
    name: String(name).trim(),
    catnr,
    epoch: daysSinceJ2000(new Date(`${epoch}Z`)),
    epochText: epoch,
    n, a, e, i,
    raan: raan * DEG,
    argp: argp * DEG,
    M0: ma * DEG,
    ndot: ndot || 0,
    dRaan: -1.5 * k * Math.cos(i),
    dArgp: 0.75 * k * (5 * Math.cos(i) ** 2 - 1),
  };
}

// Position (km) and velocity (km/s) relative to Earth's centre, in game axes, at a date (days since J2000)
function propagate(el, days, pos, vel) {
  const dtd = days - el.epoch;
  const t = dtd * 86400;
  const M = el.M0 + el.n * t + 2 * Math.PI * el.ndot * dtd * dtd;
  const e = el.e;
  let E = M;
  for (let k = 0; k < 6; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const cE = Math.cos(E), sE = Math.sin(E);
  const a = el.a;
  const rr = a * (1 - e * cE);
  const s = Math.sqrt(1 - e * e);
  const xp = a * (cE - e), yp = a * s * sE;
  // The true rate of the mean anomaly (with the drag's speed-up), so the velocity matches the positions
  const vk = (a * (el.n + (4 * Math.PI * el.ndot * dtd) / 86400)) / (1 - e * cE);
  const vxp = -sE * vk, vyp = s * cE * vk;
  const O = el.raan + el.dRaan * t, w = el.argp + el.dArgp * t, i = el.i;
  const cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(i), si = Math.sin(i);
  // Perifocal to equatorial
  const px = cO * cw - sO * sw * ci, qx = -cO * sw - sO * cw * ci;
  const py = sO * cw + cO * sw * ci, qy = -sO * sw + cO * cw * ci;
  const pz = sw * si, qz = cw * si;
  const x = px * xp + qx * yp, y = py * xp + qy * yp, z = pz * xp + qz * yp;
  pos.set(0, 0, 0).addScaledVector(EX, x).addScaledVector(EY, y).addScaledVector(EZ, z);
  if (vel) {
    let vx = px * vxp + qx * vyp, vy = py * vxp + qy * vyp, vz = pz * vxp + qz * vyp;
    // The turning plane and ellipse (J2) move the craft as well, a few m/s: the node about the pole, the perigee
    // about the orbit's normal
    const hx = sO * si, hy = -cO * si, hz = ci;
    vx += -el.dRaan * y + el.dArgp * (hy * z - hz * y);
    vy += el.dRaan * x + el.dArgp * (hz * x - hx * z);
    vz += el.dArgp * (hx * y - hy * x);
    vel.set(0, 0, 0).addScaledVector(EX, vx).addScaledVector(EY, vy).addScaledVector(EZ, vz);
  }
  return rr;
}

// James Webb: L2, 1,5 million km beyond Earth on the line from the Sun, on a halo orbit round it (sizes and period
// of its real orbit, phase made up). Relative to Earth, km and km/s
const L2_KM = 1.5e6;
const HALO = { side: 800000, north: 250000, period: 178 };
function jwstState(days, earthPos, pos, vel) {
  const dir = _a.copy(earthPos).normalize();
  const side = _b.crossVectors(dir, ECL_N).normalize();
  const w = (2 * Math.PI) / (HALO.period * 86400);
  const ph = ((days - 9000) / HALO.period) * 2 * Math.PI;
  pos.copy(dir).multiplyScalar(L2_KM).addScaledVector(side, HALO.side * Math.cos(ph)).addScaledVector(ECL_N, HALO.north * Math.sin(ph));
  // L2 turns round the Sun with Earth (once a year), the halo on top
  const year = (2 * Math.PI) / (365.256 * 86400);
  vel.crossVectors(_c.copy(ECL_N).multiplyScalar(year), pos);
  vel.addScaledVector(side, -HALO.side * w * Math.sin(ph)).addScaledVector(ECL_N, HALO.north * w * Math.cos(ph));
}

// ----- the craft ----------------------------------------------------------------------------------

function labelFor(name, group) {
  if (group === 'gps') {
    const prn = name.match(/PRN\s*(\d+)/);
    return prn ? `GPS PRN ${Number(prn[1])}` : name;
  }
  if (group === 'galileo') {
    const m = name.match(/GALILEO[- ]?([^)]*)/);
    return m ? `Galileo ${m[1]}` : name;
  }
  return name.replace(/\s+/g, ' ');
}

const POINT_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aColor;
attribute float aSize;
uniform float uPx;
varying vec3 vCol;
void main() {
  vCol = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPx;
  #include <logdepthbuf_vertex>
}
`;
const POINT_FRAGMENT = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying vec3 vCol;
void main() {
  #include <logdepthbuf_fragment>
  if (dot(vCol, vCol) < 1e-8) discard;
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  gl_FragColor = vec4(vCol * mix(1.0, exp(-r2 * 2.5), 0.6), 1.0);
}
`;

export class RealCrafts {
  constructor(sim, { km, l2r }) {
    this.sim = sim;
    this.game = sim.game;
    this.km = km;
    this.l2r = l2r;
    this.list = [];
    this.byKey = new Map();
    this.docked = null;
    this.contactCool = 0;
    this.dockInfo = null;
    this.source = 'eingebaut';
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();

    MAJORS.forEach((def) => this.add(def.id, def, null, true));
    this.buildPoints(64);
    this.buildDockPanel();

    // Elements: the browser's copy if there is one, else the built-in ones; fresh ones fetched in the background
    const cache = this.readCache();
    this.apply(cache ? cache.data : null, cache ? cache.at : null);
    if (!cache || Date.now() - cache.at > REFRESH_MS) this.fetchAll();
  }

  add(key, def, el, major = false) {
    const c = {
      key,
      def,
      el,
      name: def.name || (el ? el.name : key),
      isCraft: true,
      major,
      group: new THREE.Object3D(),   // where it is, in realSim's coordinates (as the bodies' groups)
      rel: new THREE.Vector3(),      // relative to Earth's centre, realSim units
      vel: new THREE.Vector3(),      // relative to Earth, realSim units per second
      quat: new THREE.Quaternion(),
      prevQuat: new THREE.Quaternion(),
      model: null,
      lit: 1,
      host: this.sim.earth,
    };
    c.radius = (SIZE_M[def.model] / 2) / 1000 / this.km;
    const proxy = { name: c.name, kind: 'craft', craft: c, group: new THREE.Object3D() };
    Object.defineProperty(proxy, 'mesh', { get: () => this.ensureModel(c) });
    c.proxy = proxy;
    this.list.push(c);
    this.byKey.set(key, c);
    return c;
  }

  // ----- the data --------------------------------------------------------------------------------

  readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      const c = raw ? JSON.parse(raw) : null;
      return c && c.data ? c : null;
    } catch (e) {
      return null;
    }
  }

  async fetchAll() {
    try {
      const get = async (q) => {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 15000);
        try {
          const r = await fetch(URL(q), { signal: ctl.signal });
          if (!r.ok) throw new Error(String(r.status));
          return await r.json();
        } finally {
          clearTimeout(timer);
        }
      };
      const keys = Object.keys(SOURCES);
      const got = await Promise.all(keys.map((k) => get(SOURCES[k]).catch(() => null)));
      const old = this.readCache();
      const data = old ? { ...old.data } : {};
      let any = false;
      keys.forEach((k, i) => {
        const rows = got[i];
        if (!Array.isArray(rows) || !rows.length) return;
        const trim = rows.map((r) => [r.OBJECT_NAME, r.NORAD_CAT_ID, r.EPOCH, r.MEAN_MOTION, r.ECCENTRICITY, r.INCLINATION,
          r.RA_OF_ASC_NODE, r.ARG_OF_PERICENTER, r.MEAN_ANOMALY, r.MEAN_MOTION_DOT]);
        data[k] = k === 'iss' || k === 'css' || k === 'hst' ? trim[0] : trim;
        any = true;
      });
      if (!any) return;
      const at = Date.now();
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at, data })); } catch (e) { /* full: keep going */ }
      this.apply(data, at);
    } catch (e) {
      // Offline: the elements already in use stay
    }
  }

  // Elements into the craft: the four big ones, the GPS satellites, the geostationary ring
  apply(data, at) {
    const d = data || {};
    ['iss', 'css', 'hst'].forEach((k) => {
      const row = d[k] || FALLBACK[k];
      this.byKey.get(k).el = parseElements(row);
    });
    (d.gps || FALLBACK.gps).forEach((row) => {
      const el = parseElements(row);
      const key = `n${el.catnr}`;
      const c = this.byKey.get(key) || this.add(key, { ...GPS_DEF, name: labelFor(el.name, 'gps') }, el);
      c.el = el;
    });
    (d.galileo || FALLBACK.galileo).forEach((row) => {
      const el = parseElements(row);
      const key = `n${el.catnr}`;
      const c = this.byKey.get(key) || this.add(key, { ...GALILEO_DEF, name: labelFor(el.name, 'galileo') }, el);
      c.el = el;
    });
    (d.geo || []).forEach((row) => {
      const el = parseElements(row);
      if (el.n * 86400 / (2 * Math.PI) < 0.9 || el.n * 86400 / (2 * Math.PI) > 1.1) return;
      const key = `n${el.catnr}`;
      if (this.byKey.has(key)) { this.byKey.get(key).el = el; return; }
      this.add(key, { ...GEO_DEF, name: labelFor(el.name, 'geo') }, el);
    });
    this.source = data && at ? `CelesTrak, abgerufen ${new Date(at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'eingebaut (Stand 04.12.2026)';
    if (this.points && this.list.length > this.capacity) this.buildPoints(this.list.length + 32);
  }

  // ----- each frame ------------------------------------------------------------------------------

  // Where everything is now (before the ship moves with or relative to any of them)
  update() {
    const sim = this.sim;
    const days = sim.days;
    const earth = sim.earth.group.position;
    const k = 1 / this.km;
    this.list.forEach((c) => {
      c.prevQuat.copy(c.quat);
      if (c.def.id === 'jwst') {
        jwstState(days, earth, this.pos, this.vel);
      } else if (c.el) {
        propagate(c.el, days, this.pos, this.vel);
      } else {
        return;
      }
      c.rel.copy(this.pos).multiplyScalar(k);
      c.vel.copy(this.vel).multiplyScalar(k);
      c.group.position.copy(earth).add(c.rel);
      this.attitude(c);
      // Moving with it (no gravity): the ship turns round it with it, so its port stays where it was in view
      if (sim.frame === c && c.placed && !sim.gravityLive() && !sim.goto) {
        _q.copy(c.quat).multiply(_q2.copy(c.prevQuat).invert());
        sim.offset.applyQuaternion(_q);
      }
      c.placed = true;
      // In Earth's shadow (a cylinder behind it, as seen from the Sun)
      const toSun = _a.copy(c.group.position).negate().normalize();
      const along = c.rel.dot(toSun);
      const across = _b.copy(c.rel).addScaledVector(toSun, -along).length();
      c.lit = along < 0 && across < sim.earth.radius ? 0 : 1;
    });
  }

  attitude(c) {
    const a = c.def.attitude;
    let X, Y;
    if (a === 'lvlh') {
      // Nose along the flight path, top away from Earth
      Y = _a.copy(c.rel).normalize();
      X = _b.copy(c.vel).addScaledVector(Y, -c.vel.dot(Y)).normalize();
    } else if (a === 'sun') {
      Y = _a.copy(c.group.position).negate().normalize();
      X = _b.crossVectors(Y, ECL_N).normalize();
    } else {
      X = _b.copy(HUBBLE_AXIS);
      const toSun = _c.copy(c.group.position).negate().normalize();
      Y = _a.copy(toSun).addScaledVector(X, -toSun.dot(X)).normalize();
    }
    const Z = _c.crossVectors(X, Y).normalize();
    c.quat.setFromRotationMatrix(_m.makeBasis(X, Y, Z));
  }

  ensureModel(c) {
    if (!c.model) {
      c.model = buildCraftModel(c.def.model);
      c.model.scale.setScalar(1 / (this.l2r * this.km * 1000));   // metres to ship units
      c.model.visible = false;
      this.game.scene.add(c.model);
    }
    return c.model;
  }

  // A point given in the craft's own metres, in realSim coordinates
  toReal(c, local, out) {
    return out.copy(local).applyQuaternion(c.quat).multiplyScalar(1 / (this.km * 1000)).add(c.group.position);
  }

  // A realSim position in the craft's own metres
  toLocal(c, real, out) {
    return out.copy(real).sub(c.group.position).multiplyScalar(this.km * 1000).applyQuaternion(_q.copy(c.quat).invert());
  }

  // Ship units for a realSim position
  toShip(real, out) {
    const sim = this.sim;
    return out.copy(real).sub(sim.shipPos).divideScalar(this.l2r).add(this.game.ship.position);
  }

  // Which crafts can be picked out as targets from here: the four big ones always, the others when close
  targetable() {
    const ship = this.sim.shipPos;
    const reach = MINOR_RANGE_KM / this.km;
    return this.list.filter((c) => c.major || c.group.position.distanceTo(ship) < reach);
  }

  nearest(maxKm) {
    let best = null;
    let bestD = maxKm / this.km;
    this.list.forEach((c) => {
      const d = c.group.position.distanceTo(this.sim.shipPos);
      if (d < bestD) { bestD = d; best = c; }
    });
    return best ? { craft: best, km: bestD * this.km } : null;
  }

  // ----- flying next to them (before the ship's own update) --------------------------------------

  // Sets how the ship flies close to a craft. orbitThrust: the engines' share in free fall
  proximity(live, orbitThrust) {
    const g = this.game;
    const ship = g.ship;
    const sim = this.sim;
    ship.frameOverride = null;
    ship.dockingMode = false;
    ship.dockSpeed = 0;
    const near = this.nearest(PROX_KM);
    this.near = near;
    if (this.docked) {
      ship.velocity.set(0, 0, 0);
      ship.throttle = 0;
      ship.rotationSpeed.pitch = ship.rotationSpeed.yaw = ship.rotationSpeed.roll = 0;
      ship.stick.x = ship.stick.y = 0;
      ship.quaternion.copy(this.docked.craft.quat).multiply(this.docked.rel);
      ship.mesh.quaternion.copy(ship.quaternion);
      return;
    }
    if (!near) return;
    const c = near.craft;
    if (live) {
      if (near.km < FINE_KM) ship.orbitalThrust = orbitThrust * 0.2;
      // Stabilizer on: at rest next to the craft (its velocity matched), W / S set the approach speed
      if (ship.flightAssist) {
        ship.frameOverride = (this.frameVel || (this.frameVel = new THREE.Vector3())).copy(c.vel).sub(sim.vel).divideScalar(this.l2r);
      }
    }
    const port = c.model && c.model.userData.port;
    if (port && this.portDistanceM(c) < DOCK_ZONE_M) {
      ship.dockingMode = true;
      ship.dockSpeed = DOCK_SPEED;
    }
  }

  portDistanceM(c) {
    const port = c.model && c.model.userData.port;
    if (!port) return Infinity;
    this.toReal(c, port.point, _a);
    return _a.distanceTo(this.noseReal(_b)) * this.km * 1000;
  }

  // The tip of the ship's nose (its docking collar) in realSim coordinates
  noseReal(out) {
    const ship = this.game.ship;
    const nose = ship.jetBox ? -ship.jetBox.min.z : 1.6;
    _c.set(0, 0, -nose).applyQuaternion(ship.quaternion);
    return out.copy(this.sim.shipPos).addScaledVector(_c, this.l2r);
  }

  // ----- after the ship has moved: docked, docking, bumping --------------------------------------

  // Docked: the ship held at the port, moving with the craft
  pinDocked() {
    const d = this.docked;
    if (!d) return false;
    const sim = this.sim;
    const ship = this.game.ship;
    const c = d.craft;
    ship.quaternion.copy(c.quat).multiply(d.rel);
    ship.mesh.quaternion.copy(ship.quaternion);
    const port = c.model.userData.port;
    const nose = ship.jetBox ? -ship.jetBox.min.z : 1.6;
    this.toReal(c, port.point, _a);
    _b.set(0, 0, -nose).applyQuaternion(ship.quaternion);
    sim.shipPos.copy(_a).addScaledVector(_b, -this.l2r);
    sim.offset.copy(sim.shipPos).sub(sim.frame.group.position);
    if (sim.frame === sim.earth) sim.vel.copy(c.vel);
    return true;
  }

  undock() {
    const d = this.docked;
    if (!d) return false;
    const sim = this.sim;
    const c = d.craft;
    this.docked = null;
    const axis = _a.copy(c.model.userData.port.axis).applyQuaternion(c.quat);
    sim.offset.addScaledVector(axis, 4 / (this.km * 1000));
    if (sim.gravityLive()) sim.vel.copy(c.vel).addScaledVector(axis, 0.3 / (this.km * 1000));
    this.game.hud.toast(`Abgedockt von ${c.name}`, 'info');
    sfx.dockClamp();
    return true;
  }

  // The ship against a craft: captured at the port when slow, straight and centred; bounced off it otherwise;
  // kept out of its modules, wings and truss. dt: seconds of this frame
  contact(dt) {
    this.contactCool = Math.max(0, this.contactCool - dt);
    this.dockInfo = null;
    if (this.docked || dt <= 0) return;
    const near = this.nearest(0.5);
    if (!near || !near.craft.model) return;
    const c = near.craft;
    const sim = this.sim;
    const ship = this.game.ship;
    const model = c.model;
    const port = model.userData.port;
    const toM = this.km * 1000;

    // The port: how far the nose is in front of it, how far off its axis, how straight, how fast it closes
    if (port) {
      const nose = this.toLocal(c, this.noseReal(_a), _b);
      const rel = nose.sub(port.point);
      const axial = rel.dot(port.axis);
      const lateral = rel.addScaledVector(port.axis, -axial).length();
      const fwd = _a.set(0, 0, -1).applyQuaternion(ship.quaternion).applyQuaternion(_q.copy(c.quat).invert());
      const angle = Math.acos(THREE.MathUtils.clamp(-fwd.dot(port.axis), -1, 1));
      const closing = this.lastAxial !== undefined && this.lastAxialCraft === c ? (this.lastAxial - axial) / dt : 0;
      this.closing = this.lastAxialCraft === c ? THREE.MathUtils.lerp(this.closing || 0, closing, 0.2) : 0;
      this.lastAxial = axial;
      this.lastAxialCraft = c;
      this.dockInfo = { craft: c, axial, lateral, angle, closing: this.closing };
      if (axial < CAPTURE_AXIAL_M && axial > -2 && lateral < CAPTURE_LATERAL_M) {
        if (this.closing <= CAPTURE_SPEED && angle <= CAPTURE_ANGLE) {
          this.capture(c);
          return;
        }
        // Too fast or askew: the collar knocks the ship back out
        const why = this.closing > CAPTURE_SPEED ? `zu schnell (${this.closing.toLocaleString('de-DE', { maximumFractionDigits: 1 })} m/s)` : 'schief angesetzt';
        this.push(c, port.axis, CAPTURE_AXIAL_M - axial + 0.3, 0.25);
        if (this.contactCool <= 0) {
          this.game.hud.toast(`Andockring prallt ab: ${why}`, 'warn');
          ship.shake = Math.max(ship.shake, 0.4);
          sfx.dockClamp();
          this.contactCool = 1.5;
        }
        return;
      }
      // Lining up in front of the port: the modules behind it don't count as a bump
      if (axial > -2 && axial < 40 && lateral < 6) return;
    }

    // Bumping: the ship as a ball against the craft's boxes
    const centre = this.toLocal(c, sim.shipPos, _c);
    for (const h of model.userData.hulls) {
      const dx = THREE.MathUtils.clamp(centre.x, h.center.x - h.half.x, h.center.x + h.half.x);
      const dy = THREE.MathUtils.clamp(centre.y, h.center.y - h.half.y, h.center.y + h.half.y);
      const dz = THREE.MathUtils.clamp(centre.z, h.center.z - h.half.z, h.center.z + h.half.z);
      const n = _b.set(centre.x - dx, centre.y - dy, centre.z - dz);
      const d = n.length();
      if (d >= SHIP_R_M) continue;
      if (d < 1e-6) n.copy(centre).sub(h.center).normalize(); else n.divideScalar(d);
      this.push(c, n, SHIP_R_M - d, 0.15);
      if (this.contactCool <= 0) {
        this.game.hud.toast(`Kontakt mit ${c.name}!`, 'warn');
        ship.shake = Math.max(ship.shake, 0.5);
        sfx.hullHit(0);
        this.contactCool = 1.5;
      }
      break;
    }
  }

  // Out along `nLocal` (craft axes) by `depth` metres; the speed into the craft turned round to `bounce` m/s
  push(c, nLocal, depth, bounce) {
    const sim = this.sim;
    const ship = this.game.ship;
    const toM = this.km * 1000;
    const n = _a.copy(nLocal).applyQuaternion(c.quat).normalize();
    sim.offset.addScaledVector(n, depth / toM);
    sim.shipPos.addScaledVector(n, depth / toM);
    if (sim.gravityLive()) {
      const relV = _b.copy(sim.vel).sub(c.vel);
      const into = relV.dot(n);
      if (into < 0) sim.vel.addScaledVector(n, -into + bounce / toM);
    } else {
      const into = ship.velocity.dot(n);
      if (into < 0) ship.velocity.addScaledVector(n, -into + bounce / 10);
    }
  }

  capture(c) {
    const ship = this.game.ship;
    const port = c.model.userData.port;
    // Squared up: the nose straight into the port, the roll kept as it came in
    const inv = _q.copy(c.quat).invert();
    const rel = inv.multiply(ship.quaternion);
    const fwd = _a.set(0, 0, -1).applyQuaternion(rel);
    rel.premultiply(new THREE.Quaternion().setFromUnitVectors(fwd, _b.copy(port.axis).negate()));
    this.docked = { craft: c, rel: rel.clone() };
    ship.throttle = 0;
    ship.velocity.set(0, 0, 0);
    this.game.hud.toast(`Angedockt an ${c.name} · ${c.def.dock} · [G] Abdocken`, 'info');
    sfx.dockClamp();
  }

  // ----- drawing ---------------------------------------------------------------------------------

  buildPoints(n) {
    if (this.points) {
      this.sim.scene.remove(this.points);
      this.points.geometry.dispose();
    }
    this.capacity = n;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1));
    this.points = new THREE.Points(geo, this.pointMat || (this.pointMat = new THREE.ShaderMaterial({
      uniforms: { uPx: { value: this.sim.renderer.getPixelRatio() } },
      vertexShader: POINT_VERTEX,
      fragmentShader: POINT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.sim.scene.add(this.points);
  }

  // Models where they are in the ship's world, points of light where they are too small for a model, the HUD's
  // stand-ins where the instruments look for them
  place() {
    const sim = this.sim;
    const g = this.game;
    const cam = sim.camera.position;
    const geo = this.points.geometry;
    const pos = geo.attributes.position.array;
    const col = geo.attributes.aColor.array;
    const size = geo.attributes.aSize.array;
    this.points.position.copy(cam);
    const pxPerRad = window.innerHeight / (2 * Math.tan((sim.camera.fov / 2) * DEG));
    const gain = THREE.MathUtils.clamp(sim.skyAdapt || 1, 0.45, 1.3) * sim.skyThrough;
    this.list.forEach((c, i) => {
      const local = this.toShip(c.group.position, c.proxy.group.position);
      _a.copy(c.group.position).sub(cam);
      const dKm = Math.max(_a.length() * this.km, 1e-3);
      const sizeM = SIZE_M[c.def.model];
      const discPx = (sizeM / (dKm * 1000)) * pxPerRad;
      const showModel = discPx > 1.2 && local.distanceTo(g.ship.position) < MODEL_RANGE;
      if (showModel || c.model) {
        const m = this.ensureModel(c);
        m.visible = showModel;
        if (showModel) {
          m.position.copy(local);
          m.quaternion.copy(c.quat);
          trackSun(m, _b.copy(c.group.position).negate().normalize().applyQuaternion(_q.copy(c.quat).invert()));
          this.blinkPort(m);
        }
      }
      // A dockable craft's stand-in sits on its port once close, so the target marker and range lead there
      if (c.model && c.model.userData.port && dKm < 5) this.toShip(this.toReal(c, c.model.userData.port.point, _b), c.proxy.group.position);
      if (i >= this.capacity) return;
      pos[i * 3] = _a.x; pos[i * 3 + 1] = _a.y; pos[i * 3 + 2] = _a.z;
      const fade = 1 - THREE.MathUtils.smoothstep(discPx, 1.5, 4);
      if (fade <= 0 || !c.lit) {
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0;
        size[i] = 0;
        return;
      }
      // Brightness: distance and phase (lit from the Sun, seen from here)
      const toSun = _b.copy(c.group.position).negate().normalize();
      const alpha = Math.acos(THREE.MathUtils.clamp(toSun.dot(_d.copy(_a).negate().normalize()), -1, 1));
      const phase = Math.max(1e-3, (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI);
      const mag = c.def.H + 5 * Math.log10(dKm / 1000) - 2.5 * Math.log10(phase / 0.5);
      const flux = Math.pow(10, -0.4 * (mag - 1));
      const lum = Math.min(3, 0.9 * Math.sqrt(flux)) * gain * fade;
      const sz = THREE.MathUtils.clamp(1.2 + 2.6 * Math.pow(flux, 0.35), 1.2, 6);
      if (lum < 0.02) {
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0;
        size[i] = 0;
        return;
      }
      col[i * 3] = lum; col[i * 3 + 1] = lum * 0.97; col[i * 3 + 2] = lum * 0.92;
      size[i] = sz;
    });
    for (let i = this.list.length; i < this.capacity; i++) { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0; size[i] = 0; }
    geo.setDrawRange(0, Math.min(this.list.length, this.capacity));
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aColor.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    this.updateDockPanel();
  }

  blinkPort(m) {
    const port = m.userData.port;
    if (!port) return;
    const t = performance.now() / 1000;
    port.lights.forEach((l, k) => {
      const on = (Math.floor(t * 2) + k) % 4 === 0 || (this.docked && this.docked.craft.model === m);
      l.material.color.setHex(on ? 0x66ff88 : 0x0b2a12);
    });
  }

  // ----- the docking display ---------------------------------------------------------------------

  buildDockPanel() {
    const el = document.createElement('div');
    el.className = 'rs-panel rs-dock hidden';
    this.panel = el;
    const attach = () => {
      if (this.sim.hud && this.sim.hud.root) this.sim.hud.root.appendChild(el);
      else document.body.appendChild(el);
    };
    attach();
    this.panelText = '';
  }

  updateDockPanel() {
    const sim = this.sim;
    const t = sim.target;
    let html = '';
    if (this.docked) {
      const c = this.docked.craft;
      html = `<div class="rs-title">ANGEDOCKT · ${c.name.toUpperCase()}</div><p>${c.def.dock}</p><p><b>G</b> Abdocken</p>`;
    } else if (t && t.isCraft && t.model && t.model.userData.port) {
      const dM = this.portDistanceM(t);
      if (dM < 3000) {
        const info = this.dockInfo && this.dockInfo.craft === t ? this.dockInfo : null;
        const ok = (v, lim) => (v <= lim ? 'rs-ok' : 'rs-bad');
        const fmt = (v, d = 1) => v.toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d });
        html = `<div class="rs-title">ANDOCKEN · ${t.name.toUpperCase()}</div><p class="rs-dim">${t.def.dock}</p>
          <p>Abstand zum Stutzen <b>${dM < 1000 ? `${fmt(dM, dM < 100 ? 1 : 0)} m` : `${fmt(dM / 1000, 2)} km`}</b></p>`;
        if (info) {
          html += `<p>Annäherung <b class="${ok(info.closing, CAPTURE_SPEED)}">${fmt(info.closing, 2)} m/s</b> · Versatz <b class="${ok(info.lateral, CAPTURE_LATERAL_M)}">${fmt(info.lateral, 1)} m</b> · Winkel <b class="${ok(info.angle, CAPTURE_ANGLE)}">${fmt(info.angle / DEG, 0)}°</b></p>`;
        }
        html += `<p class="rs-dim">Nase in den Ring: unter ${fmt(CAPTURE_SPEED, 1)} m/s, ${fmt(CAPTURE_LATERAL_M, 1)} m und ${CAPTURE_ANGLE / DEG}°. Stabilisator an hält dich still neben der Station, W/S geben die Annäherung, Q/E und Leertaste/Umschalt schieben seitlich.</p>`;
      }
    }
    if (html !== this.panelText) {
      this.panelText = html;
      this.panel.innerHTML = html;
      this.panel.classList.toggle('hidden', !html);
    }
  }

  // ----- what the info panel says ----------------------------------------------------------------

  infoHtml(c, fmtDist) {
    const sim = this.sim;
    const km = c.group.position.distanceTo(sim.shipPos) * this.km;
    const alt = c.rel.length() * this.km - sim.earth.radius * this.km;
    let orbit = '';
    if (c.el) {
      const per = (2 * Math.PI) / c.el.n;
      const perText = per < 7200 ? `${Math.round(per / 60)} min` : `${(per / 3600).toLocaleString('de-DE', { maximumFractionDigits: 1 })} h`;
      orbit = `<p>Höhe <b>${Math.round(alt).toLocaleString('de-DE')} km</b> · Neigung <b>${(c.el.i / DEG).toLocaleString('de-DE', { maximumFractionDigits: 1 })}°</b> · Umlauf <b>${perText}</b></p>`;
    } else {
      orbit = `<p>Abstand zur Erde <b>${fmtDist(c.rel.length() * this.km)}</b></p>`;
    }
    const v = c.vel.length() * this.km;
    const rel = _a.copy(c.vel).sub(sim.gravityLive() ? sim.vel : _b.set(0, 0, 0)).length() * this.km * 1000;
    const relText = sim.gravityLive() ? ` · relativ zu dir <b>${rel < 1000 ? `${Math.round(rel)} m/s` : `${(rel / 1000).toLocaleString('de-DE', { maximumFractionDigits: 2 })} km/s`}</b>` : '';
    return `
      <div class="rs-title">${c.name.toUpperCase()} <span class="rs-dim">${c.def.kind}</span></div>
      <p>Entfernung <b>${fmtDist(km)}</b>${c.lit ? '' : ' · <b>im Erdschatten</b>'}</p>
      ${orbit}
      <p>Bahngeschwindigkeit <b>${v.toLocaleString('de-DE', { maximumFractionDigits: 2 })} km/s</b>${relText}</p>
      <p class="rs-fact">${c.def.fact}</p>
      <p class="rs-dim">Bahndaten: ${c.def.id === 'jwst' ? 'genähert' : this.source}</p>`;
  }
}

