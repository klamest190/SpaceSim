import * as THREE from 'three';
import { fmtSeconds, groundRadius } from './realGravity';
import { displayName } from './names';
import { spaceAudio } from './audio';

// Orbit planning in the realistic mode with true gravity (the star map's second page, "BAHN"): the ship's orbit
// seen from above its plane, a manoeuvre node on it with its push split into prograde, radial and normal, the orbit
// it leads to drawn beside the present one, and an assistant for the flight to the Moon that finds the next window
// and the push it takes. Nothing flies itself: the cockpit shows where to point (the blue marker), how long until
// the burn and how much is left of it; the pilot burns with W. Time lapse steps down before a burn.
//
// The forecast is two-body (Kepler) in the body the ship falls around, the Moon's pull from where the path enters
// its sphere of influence: the same patched conics the ship itself flies by, so the plan holds.

const CYAN = 0x4fd2ff;
const CYAN_CSS = '#4fd2ff';
const GREEN_CSS = '#7dff9a';
const AMBER_CSS = '#ffb000';
const RED_CSS = '#ff5a3c';
const REFRESH = 0.25;            // seconds between forecasts
const SAMPLES = 256;
const ENC_SAMPLES = 480;
const MAX_POINTS = SAMPLES + 2;
const DONE_MS = 0.02;            // m/s left: the burn is done (a metre per second is ~1400 km at the Moon)
const INFO_LEAD = 15 * 60;       // the flight info line names the burn this long before it
const MOON_AIM_KM = 4000;        // first guess: pass this far from the Moon's centre (its pull draws it in)
const MOON_PE_KM = 150;          // then trimmed so the flyby's lowest point is this high over the Moon
const HORIZON = 30 * 86400;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _kr = new THREE.Vector3();
const _kv = new THREE.Vector3();
const _st = { C: 0, S: 0 };

// ----- two-body motion ---------------------------------------------------------------------------

function stumpff(z, out) {
  if (z > 1e-6) {
    const s = Math.sqrt(z);
    out.C = (1 - Math.cos(s)) / z;
    out.S = (s - Math.sin(s)) / (s * s * s);
  } else if (z < -1e-6) {
    const s = Math.sqrt(-z);
    out.C = (Math.cosh(s) - 1) / -z;
    out.S = (Math.sinh(s) - s) / (s * s * s);
  } else {
    out.C = 0.5 - z / 24;
    out.S = 1 / 6 - z / 120;
  }
  return out;
}

// Where a body on a free orbit is dt seconds on (universal variables: ellipse and hyperbola alike)
export function kepler(mu, r0v, v0v, dt, outR, outV) {
  _kr.copy(r0v);
  _kv.copy(v0v);
  const r0 = _kr.length();
  const vr0 = _kr.dot(_kv) / r0;
  const alpha = 2 / r0 - _kv.lengthSq() / mu;
  const sm = Math.sqrt(mu);
  if (alpha > 1e-12) dt %= (2 * Math.PI) / Math.sqrt(mu * alpha * alpha * alpha);
  let x = alpha > 1e-12 ? sm * alpha * dt : (sm * dt) / r0;
  for (let i = 0; i < 80; i++) {
    const z = alpha * x * x;
    stumpff(z, _st);
    const F = ((r0 * vr0) / sm) * x * x * _st.C + (1 - alpha * r0) * x * x * x * _st.S + r0 * x - sm * dt;
    const dF = ((r0 * vr0) / sm) * x * (1 - z * _st.S) + (1 - alpha * r0) * x * x * _st.C + r0;
    const dx = F / dF;
    x -= dx;
    if (!Number.isFinite(x)) { x = 0; break; }
    if (Math.abs(dx) < 1e-9 * Math.max(1, Math.abs(x))) break;
  }
  stumpff(alpha * x * x, _st);
  const f = 1 - ((x * x) / r0) * _st.C;
  const g = dt - ((x * x * x) / sm) * _st.S;
  outR.copy(_kr).multiplyScalar(f).addScaledVector(_kv, g);
  if (outV) {
    const r = outR.length();
    const fd = (sm / (r * r0)) * (alpha * x * x * x * _st.S - x);
    const gd = 1 - ((x * x) / r) * _st.C;
    outV.copy(_kr).multiplyScalar(fd).addScaledVector(_kv, gd);
  }
  return outR;
}

// The conic through a position and velocity: shape, axes (P to periapsis, Q a quarter turn on, h the normal) and
// where on it the body is now (true anomaly)
function conic(mu, r, v) {
  const rl = r.length();
  const h = new THREE.Vector3().crossVectors(r, v);
  const hl = h.length() || 1e-12;
  const eVec = new THREE.Vector3().copy(r).multiplyScalar(v.lengthSq() - mu / rl).addScaledVector(v, -r.dot(v)).divideScalar(mu);
  const e = eVec.length();
  const energy = v.lengthSq() / 2 - mu / rl;
  const a = -mu / (2 * energy);
  const p = (hl * hl) / mu;
  h.divideScalar(hl);
  const P = e > 1e-7 ? eVec.clone().divideScalar(e) : r.clone().divideScalar(rl);
  const Q = new THREE.Vector3().crossVectors(h, P);
  const closed = energy < 0;
  return {
    a, e, p, h, P, Q, closed,
    nu: Math.atan2(r.dot(Q), r.dot(P)),
    pe: p / (1 + e),
    ap: closed ? p / Math.max(1e-9, 1 - e) : Infinity,
    period: closed ? 2 * Math.PI * Math.sqrt((a * a * a) / mu) : Infinity,
  };
}

// Seconds from true anomaly nu0 forward to nu1
function anomalyTime(mu, c, nu0, nu1) {
  const e = c.e;
  if (c.closed) {
    const n = Math.sqrt(mu / (c.a * c.a * c.a));
    const M = (nu) => {
      const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
      return E - e * Math.sin(E);
    };
    let dM = M(nu1) - M(nu0);
    while (dM < 0) dM += 2 * Math.PI;
    return dM / n;
  }
  const n = Math.sqrt(mu / -(c.a * c.a * c.a));
  const M = (nu) => {
    const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
    return e * Math.sinh(F) - F;
  };
  return Math.max(0, (M(nu1) - M(nu0)) / n);
}

const clamp1 = (x) => Math.max(-1, Math.min(1, x));

// ----- the planner --------------------------------------------------------------------------------

export class OrbitPlanner {
  constructor(sim, km) {
    this.sim = sim;
    this.game = sim.game;
    this.km = km;
    this.ms = 1 / (km * 1000);       // units/s per m/s
    this.node = null;
    this.data = null;
    this.timer = 0;
    this.dirty = true;
    this.zoom = 1;
    this.info = null;
    this.burnDir = null;
    this.remaining = new THREE.Vector3();
    this.tNode = Infinity;
    this.burnTime = 0;
    this.throttleNow = 1;
    this.mapPts = [];

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.6, depthWrite: false }));
    this.line.frustumCulled = false;
    this.line.visible = false;
    this.line.renderOrder = 6;
    sim.scene.add(this.line);
    this.marker = sim.orbitView.makeMarker('MN');
    this.marker.material.color.setHex(CYAN);
    this.relLine = new THREE.Vector3();
  }

  // The body the ship falls round, if gravity acts on it now
  body() {
    const sim = this.sim;
    return sim.gravityLive() && !sim.frame.isCraft && sim.frame.mu > 0 ? sim.frame : null;
  }

  // The push of a node in the solar system's axes (units/s), from its parts along the orbit at the node
  dvWorld(n, rN, vN, out) {
    const pro = _a.copy(vN).normalize();
    const nor = _b.crossVectors(rN, vN).normalize();
    out.copy(pro).multiplyScalar(n.pro).addScaledVector(nor, n.nor);
    const rad = pro.cross(nor);               // pro × nor: away from the body
    return out.addScaledVector(rad, n.rad).multiplyScalar(this.ms);
  }

  // The path of a free orbit, sampled in time: once round a closed orbit, up to the edge of the sphere of
  // influence on an open one, cut short where it meets the ground
  path(mu, r, v, body, maxT = HORIZON) {
    const c = conic(mu, r, v);
    const floor = groundRadius(body);
    const soi = body.soi;
    let tEnd;
    let end;
    if (c.closed && c.ap < soi) {
      tEnd = c.period;
      end = 'closed';
    } else {
      const nuS = Math.acos(clamp1((c.p / soi - 1) / Math.max(c.e, 1e-9)));
      tEnd = c.nu < nuS ? anomalyTime(mu, c, c.nu, nuS) : 0;
      end = 'escape';
    }
    if (c.pe < floor && r.length() > floor * 0.999) {
      const nuF = -Math.acos(clamp1((c.p / floor - 1) / Math.max(c.e, 1e-9)));
      if (c.closed || c.nu < nuF) {
        const tImp = anomalyTime(mu, c, c.nu, nuF);
        if (tImp < tEnd || end === 'closed') {
          tEnd = Math.min(tImp, tEnd);
          end = 'impact';
        }
      }
    }
    tEnd = Math.min(tEnd, maxT);
    const pts = [];
    const times = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const t = (tEnd * i) / SAMPLES;
      pts.push(kepler(mu, r, v, t, new THREE.Vector3()));
      times.push(t);
    }
    return { c, pts, times, end, tEnd };
  }

  // The Moon's centre relative to Earth's (units) and its velocity (units/s) on a date
  moonState(days, pos, vel) {
    const sim = this.sim;
    sim.moonRel(days, pos);
    if (vel) {
      sim.moonRel(days + 60 / 86400, vel);
      sim.moonRel(days - 60 / 86400, _a);
      vel.sub(_a).divideScalar(120);
    }
    return pos;
  }

  // On a path round Earth: how close it comes to the Moon, and, if it enters its sphere of influence, how it then
  // passes it (closest point above its ground, or a hit)
  encounter(mu, r, v, days0, c, tMax) {
    const sim = this.sim;
    const moon = sim.moon;
    const m = new THREE.Vector3();
    const p = new THREE.Vector3();
    if (c.ap < 340000 / this.km - moon.soi) return null;
    const horizon = Math.min(tMax, HORIZON);
    if (!(horizon > 0)) return null;
    const dist = (t) => {
      kepler(mu, r, v, t, p);
      this.moonState(days0 + t / 86400, m);
      return p.distanceTo(m);
    };
    let best = 0;
    let bestD = Infinity;
    const step = horizon / ENC_SAMPLES;
    const ds = [];
    for (let i = 0; i <= ENC_SAMPLES; i++) {
      const d = dist(i * step);
      ds.push(d);
      if (d < bestD) { bestD = d; best = i; }
    }
    // Refine the closest approach (golden section between the neighbouring samples)
    let lo = Math.max(0, best - 1) * step;
    let hi = Math.min(ENC_SAMPLES, best + 1) * step;
    const gr = 0.381966;
    let x1 = lo + gr * (hi - lo), x2 = hi - gr * (hi - lo);
    let f1 = dist(x1), f2 = dist(x2);
    for (let k = 0; k < 40; k++) {
      if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = lo + gr * (hi - lo); f1 = dist(x1); } else { lo = x1; x1 = x2; f1 = f2; x2 = hi - gr * (hi - lo); f2 = dist(x2); }
    }
    const tMin = (lo + hi) / 2;
    const dMin = dist(tMin);
    const out = { tMin, dMin, days: days0 + tMin / 86400, enter: dMin < moon.soi };
    if (!out.enter) {
      out.moonAt = this.moonState(out.days, new THREE.Vector3());
      return out;
    }
    // Where it crosses into the sphere of influence: the last sample outside before the closest approach
    let i0 = best;
    while (i0 > 0 && ds[i0] < moon.soi) i0--;
    let a = i0 * step;
    let b = tMin;
    if (ds[i0] < moon.soi) b = a;   // inside from the start
    for (let k = 0; k < 40 && b > a; k++) {
      const mid = (a + b) / 2;
      if (dist(mid) > moon.soi) a = mid; else b = mid;
    }
    const tE = b;
    const rE = new THREE.Vector3();
    const vE = new THREE.Vector3();
    kepler(mu, r, v, tE, rE, vE);
    const mPos = new THREE.Vector3();
    const mVel = new THREE.Vector3();
    this.moonState(days0 + tE / 86400, mPos, mVel);
    const rel = rE.sub(mPos);
    const vrel = vE.sub(mVel);
    const fly = this.path(moon.mu, rel, vrel, moon);
    const mc = fly.c;
    out.tEnter = tE;
    out.daysEnter = days0 + tE / 86400;
    out.moonAt = mPos;
    out.flyby = fly.pts;
    out.pe = mc.pe;
    out.impact = mc.pe < groundRadius(moon);
    out.captured = mc.closed && mc.ap < moon.soi;
    return out;
  }

  // ----- the forecast ------------------------------------------------------------------------------

  refresh() {
    const sim = this.sim;
    const body = this.body();
    if (!body) {
      this.data = null;
      return;
    }
    const mu = body.mu;
    const r0 = sim.offset.clone();
    const v0 = sim.vel.clone();
    const cur = this.path(mu, r0, v0, body);
    const c = cur.c;
    const X = c.P.clone();
    const Y = new THREE.Vector3().crossVectors(c.h, X).normalize();
    const d = { body, mu, r0, v0, cur, X, Y, days: sim.days, enc: null };
    // Where the present orbit meets the Moon, if it reaches out that far (after a transfer burn)
    if (body === sim.earth && cur.end !== 'impact') {
      d.enc = this.encounter(mu, r0, v0, sim.days, c, cur.end === 'closed' ? c.period : cur.tEnd);
      if (d.enc && d.enc.enter) this.cutAtEncounter(cur, mu, r0, v0, d.enc);
    }
    const n = this.node;
    if (n && n.body !== body) {
      this.dropNode(`Manöver gelöscht: jetzt im Schwerefeld von ${displayName(body.name)}`);
    } else if (n) {
      const rN = new THREE.Vector3();
      const vN = new THREE.Vector3();
      let dv;
      let daysN;
      if (n.burning) {
        rN.copy(r0);
        vN.copy(v0);
        dv = n.fixed.clone().sub(n.done);
        daysN = sim.days;
      } else {
        const dt = Math.max(0, (n.days - sim.days) * 86400);
        kepler(mu, r0, v0, dt, rN, vN);
        dv = this.dvWorld(n, rN, vN, new THREE.Vector3());
        daysN = sim.days + dt / 86400;
      }
      const vP = vN.clone().add(dv);
      const plan = this.path(mu, rN, vP, body);
      const enc = body === sim.earth ? this.encounter(mu, rN, vP, daysN, plan.c, plan.end === 'closed' ? plan.c.period : plan.tEnd) : null;
      if (enc && enc.enter) this.cutAtEncounter(plan, mu, rN, vP, enc);
      d.node = { rN, vN, dv, vP, plan, enc, daysN };
    }
    this.data = d;
  }

  // On the way to the Moon a path ends where its pull takes over
  cutAtEncounter(path, mu, r, v, enc) {
    const keep = path.times.findIndex((t) => t > enc.tEnter);
    if (keep <= 0) return;
    path.pts.length = keep;
    path.times.length = keep;
    path.pts.push(kepler(mu, r, v, enc.tEnter, new THREE.Vector3()));
    path.times.push(enc.tEnter);
    path.toMoon = true;
  }

  // One line on what happens at the Moon (HTML)
  encounterText(enc) {
    const sim = this.sim;
    const when = fmtSeconds((enc.daysEnter - sim.days) * 86400);
    if (enc.impact) return `<b class="pl-bad">Trifft den Mond</b> · Ankunft in <b>${when}</b>`;
    const moonAlt = `${Math.max(0, Math.round((enc.pe - sim.moon.radius) * this.km)).toLocaleString('de-DE')} km`;
    return `<b>Mond</b> in ${when} · tiefster Punkt <b>${moonAlt}</b> über ihm${enc.captured ? ' · bleibt in seiner Bahn' : ''}`;
  }

  // ----- each frame ----------------------------------------------------------------------------------

  // The ship's own push this frame (units/s): counted against the burn once it has begun near the node
  onPush(vec, scale) {
    const n = this.node;
    if (!n || vec.lengthSq() < 1e-16) return;
    if (!n.burning) {
      const window = Math.max(120, this.burnTime * 0.75);
      if (!(this.tNode < window) || !this.data || !this.data.node) return;
      n.burning = true;
      n.fixed = this.data.node.dv.clone();
      n.done = new THREE.Vector3();
    }
    n.done.addScaledVector(vec, scale);
  }

  // The engines' push at full main thrust, m/s² (without the easing off at the end of a burn)
  accel() {
    return Math.max(0.1, this.rawAccel() / this.throttleNow);
  }

  rawAccel() {
    const ship = this.game.ship;
    const main = ship.thrusterPower ? ship.thrusterPower().main : 0;
    return main * 10;
  }

  // Before the ship's update: how much of the engines' push to use. Once a planned burn has less than a quarter second
  // at full push left, the push falls off with what is left, so the burn ends on the mark instead of a frame past it.
  throttle() {
    const n = this.node;
    this.throttleNow = 1;
    if (n && n.burning) {
      const full = this.rawAccel();
      const leftMs = this.remaining.length() / this.ms;
      if (full > 0) this.throttleNow = THREE.MathUtils.clamp((4 * leftMs) / full, 0.004, 1);
    }
    return this.throttleNow;
  }

  update(dt, show) {
    const sim = this.sim;
    const body = this.body();
    this.timer -= dt;
    if (this.timer <= 0 || this.dirty) {
      this.timer = REFRESH;
      this.dirty = false;
      this.refresh();
    }
    const n = this.node;
    const d = this.data;
    if (!body || !n || !d || !d.node) {
      this.line.visible = false;
      this.marker.visible = false;
      this.burnDir = null;
      this.info = null;
      this.tNode = Infinity;
      return;
    }
    if (n.burning) this.remaining.copy(n.fixed).sub(n.done);
    else this.remaining.copy(d.node.dv);
    const dvMs = this.remaining.length() / this.ms;
    const burnT = dvMs / this.accel();
    this.burnTime = burnT;
    this.tNode = (n.days - sim.days) * 86400;
    this.burnDir = dvMs > DONE_MS ? this.remaining.clone().normalize() : null;
    // A burn let go of with a crumb left (the engines off for two seconds) counts as done
    if (n.burning) n.idle = sim.pushing ? 0 : (n.idle || 0) + dt;

    if (n.burning && (this.remaining.dot(n.fixed) <= 0 || dvMs < DONE_MS || (n.idle > 2 && dvMs < 0.3))) {
      const left = this.remaining.dot(n.fixed) <= 0 ? 0 : dvMs;
      this.node = null;
      this.dirty = true;
      this.game.hud.toast(`Manöver ausgeführt${left > 0.05 ? ` · Rest ${fmtMs(left)}` : ''}${n.transfer ? ' · Kurs zum Mond prüfen: Sternenkarte [N], BAHN, Kurskorrektur' : ''}`, 'info');
      spaceAudio.playBeep();
      return;
    }

    const tStart = this.tNode - burnT / 2;
    if (!n.burning) sim.slowForBurn(tStart);
    const dvText = fmtMs(dvMs);
    if (n.burning) this.info = `MANÖVER LÄUFT · noch ${dvText} · etwa ${fmtSeconds(burnT)}`;
    else if (tStart < -Math.max(60, burnT)) this.info = 'MANÖVER VERPASST · Sternenkarte [N], Seite BAHN: neu planen';
    else if (tStart < 0) this.info = `JETZT ZÜNDEN · Nase auf den blauen Marker, W halten · ${dvText}`;
    else if (tStart < INFO_LEAD) this.info = `MANÖVER in ${fmtSeconds(tStart)} · ${dvText} · Brenndauer ${fmtSeconds(burnT)}`;
    else this.info = null;

    // The planned path in space, and the node on the present one
    const pts = d.node.plan.pts;
    const pos = this.line.geometry.attributes.position;
    const count = Math.min(pts.length, MAX_POINTS);
    for (let i = 0; i < count; i++) pos.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
    pos.needsUpdate = true;
    this.line.geometry.setDrawRange(0, count);
    this.line.position.copy(body.group.position);
    this.line.visible = show && count > 1;
    this.marker.visible = show && !n.burning;
    this.marker.position.copy(body.group.position).add(d.node.rN);
  }

  dropNode(message) {
    if (!this.node) return;
    this.node = null;
    this.dirty = true;
    if (message) this.game.hud.toast(message, 'info');
  }

  // ----- editing a node ------------------------------------------------------------------------------

  ensureData() {
    if (this.dirty || !this.data) {
      this.dirty = false;
      this.refresh();
    }
    return this.data;
  }

  setNodeTime(days) {
    const sim = this.sim;
    const body = this.body();
    if (!body) return;
    const t = Math.max(sim.days + 10 / 86400, days);
    if (this.node && this.node.burning) return;
    if (!this.node) this.node = { body, days: t, pro: 0, rad: 0, nor: 0, burning: false };
    else this.node.days = t;
    this.dirty = true;
  }

  act(cmd) {
    const sim = this.sim;
    const d = this.ensureData();
    if (!d) return;
    const n = this.node;
    const c = d.cur.c;
    const [what, axis, amount] = cmd.split(':');
    if (what === 'new') {
      const lead = c.closed ? Math.min(c.period / 4, 15 * 60) : 10 * 60;
      this.setNodeTime(sim.days + lead / 86400);
    } else if (what === 'del') {
      this.node = null;
      this.dirty = true;
    } else if (what === 'moon') {
      this.planMoonTransfer();
      return;
    } else if (!n || n.burning) {
      return;
    } else if (what === 't') {
      this.setNodeTime(n.days + Number(amount) / 86400);
    } else if (what === 'pe' || what === 'ap') {
      if (what === 'ap' && !c.closed) return;
      const t = anomalyTime(d.mu, c, c.nu, what === 'pe' ? 0 : Math.PI);
      this.setNodeTime(sim.days + (t < 5 && c.closed ? t + c.period : t) / 86400);
    } else if (what === 'circ') {
      // At the node: whatever it takes to fly on in a circle there
      const rN = new THREE.Vector3();
      const vN = new THREE.Vector3();
      kepler(d.mu, d.r0, d.v0, Math.max(0, (n.days - sim.days) * 86400), rN, vN);
      const hN = new THREE.Vector3().crossVectors(rN, vN).normalize();
      const want = new THREE.Vector3().crossVectors(hN, rN).normalize().multiplyScalar(Math.sqrt(d.mu / rN.length()));
      const dv = want.sub(vN);
      const pro = vN.clone().normalize();
      const rad = pro.clone().cross(hN);
      n.pro = Math.round(dv.dot(pro) / this.ms);
      n.rad = Math.round(dv.dot(rad) / this.ms);
      n.nor = 0;
    } else if (what === 'dv') {
      n[axis] = Math.round(n[axis] + Number(amount));
    }
    this.dirty = true;
  }

  // ----- the flight to the Moon ----------------------------------------------------------------------

  // From a near-circular orbit round Earth: the next time the Moon will stand in the orbit's plane is when to
  // arrive; half a transfer ellipse earlier, on the far side of the orbit from there, is when to burn. The push is
  // then trimmed so the path passes the Moon at MOON_AIM_KM (its pull bends it in on the way).
  planMoonTransfer() {
    const sim = this.sim;
    const g = this.game;
    this.dirty = true;
    const d = this.ensureData();   // the state of this very moment: the plan is sensitive to it
    if (!d || d.body !== sim.earth) {
      g.hud.toast('Mondtransfer: erst in eine Umlaufbahn um die Erde (Schwerkraft echt)', 'info');
      return;
    }
    const c = d.cur.c;
    if (this.onWayToMoon(d)) {
      this.planCorrection(d);
      return;
    }
    if (!c.closed || c.e > 0.05) {
      g.hud.toast('Mondtransfer: erst eine Kreisbahn um die Erde · [B] Bahn halten', 'info');
      return;
    }
    const mu = d.mu;
    const h = c.h;
    const r1 = c.a;
    const m = new THREE.Vector3();
    const side = (days) => h.dot(this.moonState(days, m).normalize());
    const hohmann = (r2) => Math.PI * Math.sqrt(((r1 + r2) / 2) ** 3 / mu);
    const now = sim.days;
    // Plane crossings of the Moon over the next 40 days
    const stepD = 2 / 24;
    let prev = side(now);
    let plan = null;
    for (let t = now + stepD; t < now + 40 && !plan; t += stepD) {
      const s = side(t);
      if (prev * s <= 0) {
        let lo = t - stepD, hi = t;
        for (let k = 0; k < 30; k++) {
          const mid = (lo + hi) / 2;
          if (side(lo) * side(mid) <= 0) hi = mid; else lo = mid;
        }
        const ta = (lo + hi) / 2;
        plan = this.windowFor(d, ta, hohmann);
      }
      prev = s;
    }
    if (!plan) {
      g.hud.toast('Kein Transferfenster in den nächsten 40 Tagen gefunden', 'warn');
      return;
    }
    this.node = { body: d.body, days: plan.days, pro: plan.dv, rad: 0, nor: 0, burning: false, transfer: true };
    this.dirty = true;
    this.ensureData();
    const enc = this.data && this.data.node && this.data.node.enc;
    const flight = fmtSeconds(((enc ? (enc.enter ? enc.daysEnter : enc.days) : plan.days + plan.T / 86400) - plan.days) * 86400);
    g.hud.toast(`Mondtransfer geplant · Zündung in ${fmtSeconds((plan.days - now) * 86400)} · ${fmtMs(plan.dv)} · Flugzeit ${flight}`, 'info');
    spaceAudio.playBeep();
  }

  // Already on a path out to the Moon (after the transfer burn)
  onWayToMoon(d) {
    return !!(d && d.body === this.sim.earth && d.enc && d.cur.c.ap * this.km > 250000);
  }

  // A small burn on the way, so the flyby's lowest point comes out at MOON_PE_KM: no burn is flown exactly, and a
  // metre per second at the start is hundreds of kilometres at the Moon. Half an hour ahead (sooner when the Moon is
  // near), split into prograde, radial and normal.
  planCorrection(d) {
    const sim = this.sim;
    const g = this.game;
    const mu = d.mu;
    let tc = 30 * 60;
    if (d.enc.enter) tc = Math.min(tc, d.enc.tEnter * 0.3);
    tc = Math.max(tc, 60);
    const days = sim.days + tc / 86400;
    const rN = new THREE.Vector3();
    const vN = new THREE.Vector3();
    kepler(mu, d.r0, d.v0, tc, rN, vN);
    const aimPe = sim.moon.radius + MOON_PE_KM / this.km;
    const n = { body: d.body, days, pro: 0, rad: 0, nor: 0, burning: false };
    const dv = new THREE.Vector3();
    const vP = new THREE.Vector3();
    const miss = () => {
      vP.copy(vN).add(this.dvWorld(n, rN, vN, dv));
      const cc = conic(mu, rN, vP);
      const enc = this.encounter(mu, rN, vP, days, cc, cc.closed ? cc.period : HORIZON);
      if (!enc) return Infinity;
      return enc.enter ? Math.abs(enc.pe - aimPe) : enc.dMin;
    };
    let best = miss();
    const before = best;
    // Pattern search along the three axes; started again with other step sizes should it stall short of the aim
    const run = (step) => {
      for (let k = 0; k < 80 && step > 0.004; k++) {
        let moved = false;
        for (const axis of ['pro', 'rad', 'nor']) {
          for (const sgn of [1, -1]) {
            n[axis] += sgn * step;
            const f = miss();
            if (f < best) {
              best = f;
              moved = true;
              break;
            }
            n[axis] -= sgn * step;
          }
          if (moved) break;
        }
        if (!moved) step /= 2;
      }
    };
    for (const step of [4, 1, 16, 0.25]) {
      if (best * this.km < 5) break;
      run(step);
    }
    const total = Math.hypot(n.pro, n.rad, n.nor);
    const tolerance = 25 / this.km;
    if (before < tolerance || total < 0.05) {
      g.hud.toast('Kurs passt: keine Korrektur nötig', 'info');
      return;
    }
    if (!(best < before)) {
      g.hud.toast('Keine Kurskorrektur gefunden', 'warn');
      return;
    }
    this.node = n;
    this.dirty = true;
    g.hud.toast(`Kurskorrektur geplant · Zündung in ${fmtSeconds(tc)} · ${fmtMs(total)}`, 'info');
    spaceAudio.playBeep();
  }

  // The burn for an arrival at the Moon at about `ta` (days), or null if that is too soon
  windowFor(d, ta, hohmann) {
    const sim = this.sim;
    const mu = d.mu;
    const c = d.cur.c;
    const m = new THREE.Vector3();
    const r2 = this.moonState(ta, m).length();
    let T = hohmann(r2);
    let tN = ta - T / 86400;
    if (tN < sim.days + 3 / 1440) return null;
    const n = (2 * Math.PI) / c.period;
    // The burn on the far side of the orbit from where the Moon will be
    const rN = new THREE.Vector3();
    const want = m.clone().normalize().negate().projectOnPlane(c.h).normalize();
    for (let k = 0; k < 3; k++) {
      kepler(mu, d.r0, d.v0, (tN - sim.days) * 86400, rN);
      const u = rN.normalize();
      const ang = Math.atan2(c.h.dot(_a.crossVectors(u, want)), u.dot(want));
      tN += ang / n / 86400;
    }
    while (tN < sim.days + 3 / 1440) tN += c.period / 86400;
    const rl = c.a;
    const vT = Math.sqrt(mu * (2 / rl - 2 / (rl + r2)));
    const vC = Math.sqrt(mu / rl);
    let dv = (vT - vC) / this.ms;
    // Trim push and moment so the path passes at the aimed distance
    // First by the closest approach on the Earth-only path, then by the lowest point of the flyby itself (patched
    // conics, as the ship flies): the Moon's pull would otherwise bend a near pass into a hit.
    const aim = MOON_AIM_KM / this.km;
    const aimPe = sim.moon.radius + MOON_PE_KM / this.km;
    const miss = (dvMs, days, flyby) => {
      const rr = new THREE.Vector3();
      const vv = new THREE.Vector3();
      kepler(mu, d.r0, d.v0, (days - sim.days) * 86400, rr, vv);
      vv.addScaledVector(vv.clone().normalize(), dvMs * this.ms);
      const cc = conic(mu, rr, vv);
      const enc = this.encounter(mu, rr, vv, days, cc, cc.closed ? Math.min(cc.period, T * 1.6) : T * 1.6);
      if (!enc) return Infinity;
      if (!flyby) return Math.abs(enc.dMin - aim);
      return enc.enter ? Math.abs(enc.pe - aimPe) : enc.dMin;   // outside the sphere of influence: get nearer first
    };
    const search = (flyby, sDv, sT, steps) => {
      let best = miss(dv, tN, flyby);
      for (let k = 0; k < steps && sDv > 0.01; k++) {
        let moved = false;
        for (const [ddv, dtt] of [[sDv, 0], [-sDv, 0], [0, sT], [0, -sT]]) {
          const days = tN + dtt;
          if (days < sim.days + 3 / 1440) continue;
          const f = miss(dv + ddv, days, flyby);
          if (f < best) {
            best = f;
            dv += ddv;
            tN = days;
            moved = true;
            break;
          }
        }
        if (!moved) {
          sDv /= 2;
          sT /= 2;
        }
      }
      return best;
    };
    search(false, 20, 20 / 1440, 14);
    search(true, 4, 2 / 1440, 80);
    T = hohmann(r2);
    return { days: tN, dv, T };
  }

  // ----- the map page ----------------------------------------------------------------------------------

  mapWheel(k) {
    this.zoom = THREE.MathUtils.clamp(this.zoom * k, 0.05, 400);
  }

  // A click on the present orbit puts the node there (or moves it there)
  mapClick(x, y) {
    let best = null;
    let bestD = 22;
    this.mapPts.forEach((p) => {
      const dd = Math.hypot(p.x - x, p.y - y);
      if (dd < bestD) { bestD = dd; best = p; }
    });
    if (!best) return false;
    this.setNodeTime(this.sim.days + best.t / 86400);
    spaceAudio.playBeep();
    return true;
  }

  drawMap(ctx, w, h) {
    const sim = this.sim;
    const d = this.ensureData();
    this.mapPts = [];
    ctx.clearRect(0, 0, w, h);
    ctx.font = '15px "VT323", monospace';
    ctx.textAlign = 'center';
    if (!d) {
      ctx.fillStyle = 'rgba(92, 255, 122, 0.75)';
      const lines = sim.gravityOn
        ? ['Bahnplanung im Schwerefeld eines Himmelskörpers.', 'Flieg zu einem Planeten oder Mond (X): dort fällst du auf einer Umlaufbahn.']
        : ['Bahnplanung braucht echte Schwerkraft.', 'Pausenmenü (Esc): Schwerkraft auf "Echt" stellen.'];
      lines.forEach((l, i) => ctx.fillText(l, w / 2, h / 2 - 10 + i * 22));
      return;
    }
    const body = d.body;
    const cx = w / 2;
    const cy = h / 2;
    const c = d.cur.c;
    const node = d.node;
    // What has to fit: the orbit, the planned one, the Moon when it matters
    let ext = d.cur.end === 'closed' ? c.ap : d.r0.length() * 2.5;
    if (d.enc && d.enc.enter) ext = Math.max(ext, d.enc.moonAt.length() + sim.moon.soi);
    if (node) {
      const pc = node.plan.c;
      if (node.enc && node.enc.moonAt && node.plan.c.ap > 2000) ext = Math.max(ext, node.enc.moonAt.length() + sim.moon.soi);
      else ext = Math.max(ext, node.plan.end === 'closed' ? pc.ap : d.r0.length() * 2.5);
    }
    ext = Math.max(ext, body.radius * 1.6) / this.zoom;
    const s = (Math.min(w, h) / 2 - 34) / ext;
    const P = (v, out = {}) => {
      out.x = cx + v.dot(d.X) * s;
      out.y = cy - v.dot(d.Y) * s;
      return out;
    };
    const line = (pts, color, width = 1.6, dash = null, offset = null) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.beginPath();
      pts.forEach((p, i) => {
        const q = P(offset ? _a.copy(p).add(offset) : p);
        if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const alt = (r) => `${Math.max(0, Math.round((r - body.radius) * this.km)).toLocaleString('de-DE')} km`;
    // Labels never on top of each other: each takes the first free place of a few beside where it belongs, or is
    // left out. The ship's spot is kept free.
    const taken = [];
    const free = (b) => !taken.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
    const keep = (x, y, r) => taken.push({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
    const shipQ = P(d.r0);
    keep(shipQ.x, shipQ.y, 9);
    const label = (text, x, y, align = 'center', shifts = [0, 13, -13, 26, -26]) => {
      ctx.font = '14px "VT323", monospace';
      ctx.textAlign = align;
      const tw = ctx.measureText(text).width;
      const x0 = align === 'center' ? x - tw / 2 : align === 'left' ? x : x - tw;
      for (const dy of shifts) {
        const b = { x0: x0 - 2, x1: x0 + tw + 2, y0: y + dy - 11, y1: y + dy + 3 };
        if (!free(b)) continue;
        taken.push(b);
        ctx.fillText(text, x, y + dy);
        return true;
      }
      return false;
    };
    const diamond = (q, color, text, below = true) => {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(q.x, q.y - 5); ctx.lineTo(q.x + 5, q.y); ctx.lineTo(q.x, q.y + 5); ctx.lineTo(q.x - 5, q.y);
      ctx.closePath();
      ctx.stroke();
      keep(q.x, q.y, 6);
      if (text) label(text, q.x, q.y + (below ? 17 : -9), 'center', below ? [0, 13, -26, 26] : [0, -13, 26, -26]);
    };
    // The apsides of an orbit, when it is large enough on the map to tell them apart
    const apsides = (cc, color, below, withAp) => {
      const pq = P(cc.P.clone().multiplyScalar(cc.pe));
      const aq = withAp ? P(cc.P.clone().multiplyScalar(-cc.ap)) : null;
      if (aq && Math.hypot(aq.x - pq.x, aq.y - pq.y) < 40) return;
      diamond(pq, color, `PE ${alt(cc.pe)}`, below);
      if (aq) diamond(aq, color, `AP ${alt(cc.ap)}`, below);
    };

    // The Moon's path round Earth over the next month, and where it is
    if (body === sim.earth && ext * s > 0 && ext > 150000 / this.km) {
      const mp = [];
      const m = new THREE.Vector3();
      for (let i = 0; i <= 80; i++) mp.push(this.moonState(sim.days + (i / 80) * 27.4, m).clone());
      line(mp, 'rgba(200, 200, 190, 0.25)', 1, [3, 5]);
      const q = P(this.moonState(sim.days, m));
      ctx.fillStyle = '#d8d8d0';
      ctx.beginPath();
      ctx.arc(q.x, q.y, Math.max(2.5, sim.moon.radius * s), 0, Math.PI * 2);
      ctx.fill();
      label('Mond jetzt', q.x + 7, q.y - 5, 'left', [0, 16, -14]);
    }

    // The body, to scale
    ctx.fillStyle = BODY_CSS[body.name] || '#9aa';
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(4, body.radius * s), 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '15px "VT323", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(10, 20, 14, 0.85)';
    if (body.radius * s > 30) ctx.fillText(displayName(body.name), cx, cy + 5);

    // The present orbit
    const curColor = d.cur.end === 'impact' ? RED_CSS : d.cur.end === 'escape' ? AMBER_CSS : GREEN_CSS;
    line(d.cur.pts, curColor, 1.8);
    d.cur.pts.forEach((p, i) => { const q = P(p); this.mapPts.push({ x: q.x, y: q.y, t: d.cur.times[i] }); });
    // The node first: its label matters most
    if (node) diamond(P(node.rN), CYAN_CSS, 'MN', false);
    if (c.e > 0.01 && d.cur.end !== 'impact') apsides(c, curColor, true, c.closed && !d.cur.toMoon);

    // The planned orbit, the Moon at the encounter (of the plan, or else of the present orbit)
    const enc = node ? node.enc : d.enc && d.enc.enter ? d.enc : null;
    if (node) {
      const pc = node.plan.c;
      const planColor = node.plan.end === 'impact' && !(enc && enc.enter) ? RED_CSS : CYAN_CSS;
      line(node.plan.pts, planColor, 1.6, [6, 4]);
      if (pc.e > 0.01 && node.plan.end === 'closed' && !(enc && enc.enter)) apsides(pc, planColor, false, true);
    }
    if (enc && enc.moonAt) {
      const q = P(enc.moonAt);
      ctx.strokeStyle = 'rgba(255, 176, 0, 0.55)';
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(q.x, q.y, sim.moon.soi * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#d8d8d0';
      ctx.beginPath();
      ctx.arc(q.x, q.y, Math.max(2.5, sim.moon.radius * s), 0, Math.PI * 2);
      ctx.fill();
      if (enc.flyby) line(enc.flyby, enc.impact ? RED_CSS : node ? CYAN_CSS : GREEN_CSS, 1.4, null, enc.moonAt);
      ctx.fillStyle = AMBER_CSS;
      label(enc.enter ? 'Mond bei Ankunft' : 'Mond beim nächsten Vorbeiflug', q.x + sim.moon.soi * s * 0.72 + 4, q.y - sim.moon.soi * s * 0.72, 'left', [0, -14, 14]);
    }

    // The ship: a triangle pointing along its motion
    const sq = shipQ;
    const vq = P(_b.copy(d.r0).addScaledVector(d.v0, 1));
    const ang = Math.atan2(vq.y - sq.y, vq.x - sq.x);
    ctx.save();
    ctx.translate(sq.x, sq.y);
    ctx.rotate(ang + Math.PI / 2);
    ctx.fillStyle = AMBER_CSS;
    ctx.beginPath();
    ctx.moveTo(0, -8); ctx.lineTo(5, 5); ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.font = '14px "VT323", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(92, 255, 122, 0.55)';
    ctx.fillText(`Draufsicht auf deine Bahnebene · ${displayName(body.name)} maßstäblich · Klick auf die grüne Bahn: Manöver dorthin · Mausrad: zoomen`, 10, h - 10);
  }

  // ----- the side panel ----------------------------------------------------------------------------------

  buildPanel(el) {
    const btn = (cmd, label, cls = '') => `<button class="pl-b ${cls}" data-cmd="${cmd}">${label}</button>`;
    const axis = (key, label) => `<div class="pl-axis"><span class="pl-lbl">${label}</span>${btn(`dv:${key}:-100`, '−100')}${btn(`dv:${key}:-10`, '−10')}${btn(`dv:${key}:-1`, '−1')}<b class="pl-val" data-v="${key}"></b>${btn(`dv:${key}:1`, '+1')}${btn(`dv:${key}:10`, '+10')}${btn(`dv:${key}:100`, '+100')}</div>`;
    el.innerHTML = `
      <p class="sm-name">BAHNPLANUNG</p>
      <p class="pl-cur"></p>
      <p class="pl-enc"></p>
      <div class="pl-off sm-dim"></div>
      <div class="pl-on">
        <p class="pl-when"></p>
        <div class="pl-row">${btn('t:-600', '−10 min')}${btn('t:-60', '−1 min')}${btn('t:60', '+1 min')}${btn('t:600', '+10 min')}</div>
        <div class="pl-row">${btn('pe', 'am PE')}${btn('ap', 'am AP')}${btn('circ', 'Kreisbahn')}</div>
        ${axis('pro', 'prograd')}
        ${axis('rad', 'radial')}
        ${axis('nor', 'normal')}
        <p class="pl-total"></p>
        <p class="pl-result"></p>
      </div>
      <div class="pl-row pl-main">${btn('new', 'Neues Manöver', 'pl-new')}${btn('moon', 'Mondtransfer', 'pl-moon')}${btn('del', 'Löschen', 'pl-del')}</div>
      <p class="sm-dim pl-hint">Zünden: Nase auf den blauen Manövermarker, W halten, bis der Rest null ist. Der Zeitraffer hält vorher an. Tab: zurück zur Sternenkarte.</p>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cmd]');
      if (!b) return;
      this.act(b.dataset.cmd);
      b.blur();
      this.onEdit && this.onEdit();
    });
    this.panel = {
      cur: el.querySelector('.pl-cur'),
      enc: el.querySelector('.pl-enc'),
      off: el.querySelector('.pl-off'),
      on: el.querySelector('.pl-on'),
      when: el.querySelector('.pl-when'),
      total: el.querySelector('.pl-total'),
      result: el.querySelector('.pl-result'),
      vals: [...el.querySelectorAll('.pl-val')],
      newB: el.querySelector('.pl-new'),
      delB: el.querySelector('.pl-del'),
      moonB: el.querySelector('.pl-moon'),
    };
  }

  updatePanel() {
    const p = this.panel;
    if (!p) return;
    const sim = this.sim;
    const d = this.ensureData();
    const set = (el, html) => { if (el.__h !== html) { el.__h = html; el.innerHTML = html; } };
    const show = (el, on) => el.classList.toggle('hidden', !on);
    if (!d) {
      set(p.cur, '');
      set(p.enc, '');
      set(p.off, sim.gravityOn ? 'Erst in eine Umlaufbahn um einen Himmelskörper.' : 'Schwerkraft ist aus (Pausenmenü).');
      show(p.off, true);
      show(p.on, false);
      [p.newB, p.delB, p.moonB].forEach((b) => show(b, false));
      return;
    }
    const body = d.body;
    const c = d.cur.c;
    const alt = (r) => `${Math.max(0, Math.round((r - body.radius) * this.km)).toLocaleString('de-DE')} km`;
    const name = displayName(body.name);
    let cur;
    if (d.cur.end === 'impact') cur = `Bahn um ${name}: <b class="pl-bad">endet am Boden</b>`;
    else if (d.cur.end === 'escape') cur = `Fluchtbahn: verlässt ${name}`;
    else if (c.e < 0.01) cur = `Kreisbahn um ${name} · <b>${alt((c.pe + c.ap) / 2)}</b> · Umlauf <b>${fmtSeconds(c.period)}</b>`;
    else cur = `Bahn um ${name} · PE <b>${alt(c.pe)}</b> · AP <b>${alt(c.ap)}</b> · Umlauf <b>${fmtSeconds(c.period)}</b>`;
    set(p.cur, cur);
    const n = this.node;
    set(p.enc, d.enc && d.enc.enter && !n ? `Auf dieser Bahn: ${this.encounterText(d.enc)}` : '');
    show(p.enc, !!(d.enc && d.enc.enter && !n));
    show(p.off, false);
    show(p.on, !!n);
    show(p.newB, !n);
    show(p.delB, !!n);
    show(p.moonB, body === sim.earth);
    set(p.moonB, this.onWayToMoon(d) ? 'Kurskorrektur' : 'Mondtransfer');
    if (!n || !d.node) return;
    const nd = d.node;
    const tn = (n.days - sim.days) * 86400;
    set(p.when, n.burning ? 'Manöver <b>läuft</b>' : tn < 0 ? 'Manöver <b class="pl-bad">verpasst</b>' : `Manöver in <b>${fmtSeconds(tn)}</b>`);
    p.vals.forEach((v) => { const x = n[v.dataset.v]; set(v, (Math.abs(x) < 10 && x !== Math.round(x) ? Math.round(x * 10) / 10 : Math.round(x)).toLocaleString('de-DE')); });
    const dvMs = nd.dv.length() / this.ms;
    set(p.total, `Δv <b>${fmtMs(dvMs)}</b> · Brenndauer <b>${fmtSeconds(dvMs / this.accel())}</b> · Treibstoff <b>${sim.mass.cost(dvMs).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t</b>`);
    const pc = nd.plan.c;
    const enc = nd.enc;
    let res;
    if (enc && enc.enter) {
      res = this.encounterText(enc);
    } else if (nd.plan.end === 'impact') {
      res = '<b class="pl-bad">Neue Bahn endet am Boden</b>';
    } else if (nd.plan.end === 'escape') {
      res = `Neue Bahn: <b>Flucht</b> aus dem Schwerefeld von ${name}`;
    } else {
      res = `Neue Bahn · PE <b>${alt(pc.pe)}</b> · AP <b>${alt(pc.ap)}</b> · Umlauf <b>${fmtSeconds(pc.period)}</b>`;
    }
    if (enc && !enc.enter && pc.ap * this.km > 250000) res += `<br>Mond verfehlt um <b>${Math.round((enc.dMin - sim.moon.soi) * this.km).toLocaleString('de-DE')} km</b> (Einflussbereich)`;
    set(p.result, res);
  }
}

const BODY_CSS = { Earth: '#4a8bd6', Moon: '#bdbdb5', Mars: '#c1643c', Venus: '#d9c38a', Mercury: '#9c948a' };

// Pushes in m/s, small ones with a decimal: '2,4 m/s', '3.086 m/s'
function fmtMs(v) {
  if (v < 9.95) return v.toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + ' m/s';
  return Math.round(v).toLocaleString('de-DE') + ' m/s';
}
