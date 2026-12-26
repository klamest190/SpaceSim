import * as THREE from 'three';
import { displayName } from './names';
import { sfx } from './sfx';

// True gravity for the realistic mode (switch in the pause menu: "Schwerkraft: Echt").
//
// Patched conics, as real flight planning does it: each body pulls only inside its sphere of influence (SOI), where
// it outweighs whatever it circles; there the ship falls freely around it and nothing else counts. Outside all of
// them (between the planets) it falls round the Sun, as the planets do. The strengths are the true ones:
// at 400 km over Earth the pull is 8,7 m/s², at the Moon's distance 0,003 m/s².
//
// The ship never crashes: the ground stays a limit, as without gravity. A falling path is shown red with a warning
// in time, and B (Bahn halten) puts the ship back on a circular orbit.

// Gravitational parameters GM in km³/s² (JPL)
const MU_KM = {
  Sun: 1.32712440018e11,
  Mercury: 22031.86,
  Venus: 324858.59,
  Earth: 398600.44,
  Moon: 4902.8,
  Mars: 42828.37,
  Phobos: 7.087e-4,
  Deimos: 9.62e-5,
  Jupiter: 126686534,
  Io: 5959.92,
  Europa: 3202.74,
  Ganymede: 9887.83,
  Callisto: 7179.29,
  Saturn: 37931187,
  Mimas: 2.5026,
  Enceladus: 7.2027,
  Tethys: 41.2067,
  Dione: 73.1146,
  Rhea: 153.9426,
  Titan: 8978.14,
  Iapetus: 120.5038,
  Uranus: 5793939,
  Miranda: 4.3,
  Ariel: 83.5,
  Umbriel: 85.1,
  Titania: 226.9,
  Oberon: 205.3,
  Neptune: 6836529,
  Triton: 1427.6,
  Pluto: 869.3,
  Charon: 106.1,
  Ceres: 62.63,
  Vesta: 17.29,
  Halley: 1.5e-5,
  Encke: 6.7e-7,
};
// A small body's SOI can lie inside the body itself (Phobos): it then reaches this many radii, so every body can be
// orbited (and an X flight, which ends 3,2 radii out, always arrives inside it)
const MIN_SOI_RADII = 3.5;

// Each body's pull (p.mu, units³/s²) and the reach of its pull (p.soi, units). km: kilometres per unit.
export function assignGravity(planets, sun, km) {
  const toUnits3 = 1 / (km * km * km);
  planets.forEach((p) => {
    p.mu = (MU_KM[p.name] || 0) * toUnits3;
  });
  planets.forEach((p) => {
    if (p === sun) {
      p.soi = Infinity;
      return;
    }
    const host = p.parent || sun;
    // Laplace's sphere of influence: a (m / M)^(2/5)
    const a = p.parent ? p.orbit.a / km : p.group.position.distanceTo(sun.group.position);
    const soi = host.mu > 0 && p.mu > 0 ? a * (p.mu / host.mu) ** 0.4 : 0;
    p.soi = Math.max(soi, p.radius * MIN_SOI_RADII);
  });
}

// Where the ship rests on a body: the same limit the mode has always kept (a few hundred metres over the highest
// point of the outline)
export function groundRadius(p) {
  if (p.soi === Infinity) return p.radius * 1.02;   // the Sun: a little above its face
  return p.reach * 1.0004 + 0.004;
}

// The two-body orbit for a position and velocity relative to the body: semi-major axis, eccentricity, periapsis and
// apoapsis distances, period (s), and the eccentricity vector (towards periapsis)
const _h = new THREE.Vector3();
export function orbitElements(mu, r, v, eVec = new THREE.Vector3()) {
  const rl = r.length();
  const v2 = v.lengthSq();
  const energy = v2 / 2 - mu / rl;
  const h = _h.crossVectors(r, v).length();
  eVec.copy(r).multiplyScalar(v2 - mu / rl).addScaledVector(v, -r.dot(v)).divideScalar(mu);
  const e = eVec.length();
  const p = (h * h) / mu;
  const closed = energy < 0;
  const a = closed ? -mu / (2 * energy) : Infinity;
  return {
    a,
    e,
    pe: p / (1 + e),
    ap: closed ? p / Math.max(1e-9, 1 - e) : Infinity,
    period: closed ? 2 * Math.PI * Math.sqrt((a * a * a) / mu) : Infinity,
    closed,
  };
}

// Seconds as the cockpit reads them
export function fmtSeconds(s) {
  if (!Number.isFinite(s)) return '∞';
  if (s < 60) return `${Math.max(0, Math.round(s))} s`;
  if (s < 3600) {
    const t = Math.round(s);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} min`;
  }
  if (s < 2 * 86400) {
    const m = Math.round(s / 60);
    return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`;
  }
  return `${(s / 86400).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Tage`;
}

const STEP_K = 0.02;        // integration step of the forecast, times the local orbital time sqrt(r³/μ)
const MAX_STEPS = 4000;
const MAX_POINTS = MAX_STEPS + 2;
const OPEN_HORIZON = 30 * 86400; // an open path is followed this far ahead at most
const REFRESH = 0.15;
const ROUND_E = 0.01;       // below this eccentricity an orbit counts as a circle
const GREEN = 0x7dff9a;
const AMBER = 0xffb000;
const RED = 0xff3b2f;

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _e = new THREE.Vector3();

// Where the ship is going to fall: the line of its path around the body it is in, with PE (lowest point) and AP
// (highest point), green on a stable orbit, amber on a path that leaves, red where it ends on the ground. Drawn in
// the true solar system, so the body itself hides the far side of the line.
export class OrbitView {
  constructor(sim, km) {
    this.sim = sim;
    this.km = km;
    this.timer = 0;
    this.info = null;
    this.impact = false;
    this.body = null;
    this.rel = new THREE.Vector3();

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: GREEN, transparent: true, opacity: 0.7, depthWrite: false }));
    this.line.frustumCulled = false;
    this.line.visible = false;
    this.line.renderOrder = 6;
    sim.scene.add(this.line);
    this.pe = this.makeMarker('PE');
    this.ap = this.makeMarker('AP');
    this.peRel = new THREE.Vector3();
    this.apRel = new THREE.Vector3();
  }

  // A small diamond with its label under it, always the same size on screen
  makeMarker(label) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 96;
    const g = c.getContext('2d');
    g.strokeStyle = '#fff';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(32, 6); g.lineTo(58, 32); g.lineTo(32, 58); g.lineTo(6, 32);
    g.closePath();
    g.stroke();
    g.fillStyle = '#fff';
    g.font = 'bold 26px monospace';
    g.textAlign = 'center';
    g.fillText(label, 32, 90);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: GREEN, transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false }));
    sprite.center.set(0.5, 0.667);
    sprite.scale.set(0.03, 0.045, 1);
    sprite.visible = false;
    sprite.renderOrder = 7;
    this.sim.scene.add(sprite);
    return sprite;
  }

  hide() {
    this.line.visible = false;
    this.pe.visible = false;
    this.ap.visible = false;
    this.info = null;
    this.body = null;
    this.setImpact(false);
  }

  setImpact(on) {
    if (on && !this.impact) {
      sfx.klaxon();
      this.sim.game.hud.toast('Kollisionskurs! [B] Bahn halten', 'warn');
    }
    this.impact = on;
  }

  // live: gravity acts on the ship now; show: the line may be drawn (not in the clean view, on foot or in photos)
  update(dt, live, show) {
    const sim = this.sim;
    if (!live) {
      this.hide();
      return;
    }
    const body = sim.frame;
    this.timer -= dt;
    if (this.timer <= 0 || this.body !== body) {
      this.timer = REFRESH;
      this.body = body;
      this.predict(body);
    }
    // The path is kept relative to the body, so it rides along with it between refreshes
    this.line.position.copy(body.group.position);
    this.line.visible = show && this.points > 1;
    this.pe.visible = show && this.hasPe;
    this.ap.visible = show && this.hasAp;
    if (this.hasPe) this.pe.position.copy(body.group.position).add(this.peRel);
    if (this.hasAp) this.ap.position.copy(body.group.position).add(this.apRel);
  }

  predict(body) {
    const sim = this.sim;
    const mu = body.mu;
    const floor = groundRadius(body);
    const name = displayName(body.name);
    const km = (r) => {
      const h = Math.max(0, (r - body.radius) * this.km);
      if (h < 5e6) return `${Math.round(h).toLocaleString('de-DE')} km`;
      return `${(h / 1.495978707e8).toLocaleString('de-DE', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} AE`;
    };
    const pos = this.line.geometry.attributes.position;
    _p.copy(sim.offset);
    _v.copy(sim.vel);
    const orbit = orbitElements(mu, _p, _v, _e);

    // Resting on the ground: no forecast, no alarm
    if (sim.grounded && _p.length() <= floor * 1.0005) {
      this.points = 0;
      this.hasPe = this.hasAp = false;
      this.info = `AUFGESETZT · ${name.toUpperCase()} · [B] Kreisbahn`;
      this.setImpact(false);
      return;
    }

    const closed = orbit.closed && orbit.ap < body.soi;
    const horizon = closed ? orbit.period : OPEN_HORIZON;
    let t = 0;
    let n = 0;
    let end = 'coast';
    let minR = _p.length();
    let minT = 0;
    pos.setXYZ(n++, _p.x, _p.y, _p.z);
    for (let i = 0; i < MAX_STEPS && t < horizon; i++) {
      const r = _p.length();
      const h = Math.min(horizon - t, STEP_K * Math.sqrt((r * r * r) / mu));
      _v.addScaledVector(_p, (-mu / (r * r * r)) * h * 0.5);
      _p.addScaledVector(_v, h);
      const r2 = _p.length();
      _v.addScaledVector(_p, (-mu / (r2 * r2 * r2)) * h * 0.5);
      t += h;
      pos.setXYZ(n++, _p.x, _p.y, _p.z);
      if (r2 < minR) {
        minR = r2;
        minT = t;
      }
      if (r2 <= floor) {
        end = 'impact';
        break;
      }
      if (r2 > body.soi) {
        end = 'escape';
        break;
      }
    }
    // A closed orbit ends where it began
    if (closed && end === 'coast') pos.setXYZ(n++, sim.offset.x, sim.offset.y, sim.offset.z);
    pos.needsUpdate = true;
    this.line.geometry.setDrawRange(0, n);
    this.points = n;

    const impact = end === 'impact';
    const stable = closed && !impact;
    const round = stable && orbit.e < ROUND_E;
    const color = impact ? RED : stable ? GREEN : AMBER;
    this.line.material.color.setHex(color);
    this.pe.material.color.setHex(color);
    this.ap.material.color.setHex(color);
    // PE and AP from the exact two-body solution; on a near-circle they mean nothing
    const dir = _e.lengthSq() > 1e-18 ? _e.normalize() : _p.copy(sim.offset).normalize();
    const peAhead = sim.offset.dot(sim.vel) < 0 || closed;
    this.hasPe = !round && !impact && peAhead && orbit.pe > floor;
    this.hasAp = stable && !round;
    this.peRel.copy(dir).multiplyScalar(orbit.pe);
    this.apRel.copy(dir).multiplyScalar(-orbit.ap);
    this.setImpact(impact);

    const N = name.toUpperCase();
    if (impact) this.info = `KOLLISIONSKURS ${N} · Aufschlag in ${fmtSeconds(t)} · [B] Bahn halten`;
    else if (round) this.info = `KREISBAHN ${N} · ${km((orbit.pe + orbit.ap) / 2)} · Umlauf ${fmtSeconds(orbit.period)}`;
    else if (stable) this.info = `ORBIT ${N} · PE ${km(orbit.pe)} · AP ${km(orbit.ap)} · Umlauf ${fmtSeconds(orbit.period)}`;
    else if (end === 'escape') this.info = `FLUCHTBAHN · verlässt ${name} in ${fmtSeconds(t)}`;
    else if (minT > 1) this.info = `VORBEIFLUG ${N} · tiefster Punkt ${km(minR)} in ${fmtSeconds(minT)}`;
    else this.info = `STEIGFLUG · ${km(sim.offset.length())} über ${name}`;
  }
}
