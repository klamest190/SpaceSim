import * as THREE from 'three';
import { controls } from './controls';
import { sfx } from './sfx';

// How the ship flies where something carries it or pulls at it: in the Earth's air, in the thin air of Mars, and
// low over an airless ground (earthFlight.js, landing.js). Metres, seconds, world axes; the velocity is relative to
// the air and the ground, both turning with the body.
//
// Stabilizer on: the flight computer flies. The throttle sets a speed along the nose; wings and lift jets hold the
// ship up, so it can hover, and it slides through a turn no tighter than wings and jets can pull it round.
// Stabilizer off: the bare ship. The wings lift as much as the air under them allows (angle of attack, speed,
// density), beyond the stalling angle the flow breaks off, and without air or thrust it falls.

const WING_LOAD = 333;       // kg/m²: 60 t on 180 m² of wing and body; it stalls at some 65 m/s at sea level
const CD0 = 0.026;           // drag of the clean hull
const INDUCED = 0.11;        // and what lift costs
const LIFT_SLOPE = 3.6;      // per radian
export const STALL = 0.3;    // rad (17°)
const CL_MAX = 1.2;
const G_LIMIT = 70;          // m/s²: the computer never pulls harder
const Q_MAX = 120000;        // Pa: the speed the throttle stands for keeps to this much ram pressure
const V_MAX = 3000;
const AIR_BRAKE = 50;        // m/s²: the least the computer brakes with
export const SOFT_MS = 4.5;   // m/s: down harder than this and it bounces
export const DRIFT_MS = 9;    // and sideways
export const STEEP = 0.27;    // the steepest ground it stands on (tangent)
const PRECISE_V = 25;        // m/s over the ground at most in precision mode, at this throttle
const HOVER_THROTTLE = 0.55;
export const PRECISE_AGL = 120;

// The Earth's air (1976 standard atmosphere, in three pieces): density (kg/m³) and speed of sound (m/s)
export function earthAir(h, out = {}) {
  const z = Math.max(-400, h);
  out.rho = z < 11000 ? 1.225 * (1 - 2.2558e-5 * z) ** 4.2559 : z < 25000 ? 0.3639 * Math.exp(-(z - 11000) / 6341.6) : 0.04 * Math.exp(-(z - 25000) / 7000);
  out.sound = z < 11000 ? 340.3 - 0.0041 * z : 295;
  return out;
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _g = new THREE.Vector3();
const _d = new THREE.Vector3();
const _want = new THREE.Vector3();
const _acc = new THREE.Vector3();
const _lat = new THREE.Vector3();
const _h = new THREE.Vector3();
const _n = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _r4 = new THREE.Quaternion();
const clamp = THREE.MathUtils.clamp;

export class LowFlight {
  constructor() {
    this.felt = new THREE.Vector3();   // what presses the pilot into the seat: everything but gravity (m/s²)
    this.ctl = { power: {} };
    this.bounced = 0;
    this.warned = 0;
    this.denied = 0;
    this.use = new THREE.Vector3();    // share of the jets working, ship axes (for the puffs)
    this.reset();
  }

  reset() {
    this.felt.set(0, 0, 0);
    this.use.set(0, 0, 0);
    this.q = 0;
    this.mach = 0;
    this.speed = 0;
    this.alpha = 0;
    this.beta = 0;
    this.stalled = false;
    this.dv = 0;
    this.precise = false;
  }

  // Slow and close to the ground the ship goes into precision mode: Space up, Shift down, W / S along the ground.
  // Throttle past the half and it flies off again
  pickPrecise(agl, v, throttle) {
    const s = v.length();
    if (throttle > HOVER_THROTTLE) return (this.precise = false);
    this.precise = this.precise ? agl < PRECISE_AGL * 1.25 && s < 45 : agl < PRECISE_AGL && s < 32;
    return this.precise;
  }

  // One step. v: velocity (changed); up: away from the ground; g: gravity (m/s²); air: { rho, sound };
  // o: { assist, throttle, boosting, strafe, lift, agl, power: { main, retro, rcs } in m/s² }
  step(q, v, up, g, air, dt, o) {
    const f = _f.set(0, 0, -1).applyQuaternion(q);
    const r = _r.set(1, 0, 0).applyQuaternion(q);
    const u = _u.set(0, 1, 0).applyQuaternion(q);
    const V = v.length();
    const rho = air ? air.rho : 0;
    const qd = 0.5 * rho * V * V;
    this.q = qd;
    this.speed = V;
    this.mach = air && air.sound ? V / air.sound : 0;
    const vf = v.dot(f), vr = v.dot(r), vu = v.dot(u);
    this.alpha = V > 1 ? Math.atan2(-vu, vf) : 0;
    this.beta = V > 1 ? Math.atan2(vr, Math.hypot(vf, vu)) : 0;
    const p = o.power;
    // drag along the way the ship goes, more of it about the speed of sound
    const wave = 0.024 * Math.exp(-(((this.mach - 1.1) / 0.28) ** 2)) + (this.mach > 1.1 ? 0.01 : 0);
    const grav = _g.copy(up).multiplyScalar(g);
    const back = _d.copy(v).multiplyScalar(V > 0.01 ? -1 / V : 0);
    let main = 0;
    let jets = 0;
    this.felt.set(0, 0, 0);

    if (o.assist) {
      // The velocity wanted
      const want = _want;
      if (this.precise) {
        const h = _h.copy(f).addScaledVector(up, -f.dot(up));
        if (h.lengthSq() < 0.05) h.copy(u).addScaledVector(up, -u.dot(up));
        h.normalize();
        const side = _n.crossVectors(h, up);
        // down no faster than the height left allows: it always touches down softly
        const sink = Math.min(8, 1 + Math.max(0, o.agl) * 0.16);
        want.copy(h).multiplyScalar((o.throttle / HOVER_THROTTLE) * PRECISE_V).addScaledVector(side, o.strafe * 8)
          .addScaledVector(up, o.lift > 0 ? 7 : o.lift < 0 ? -sink : 0);
      } else {
        const vmax = this.topSpeed(rho, o.agl);
        want.copy(f).multiplyScalar(o.boosting ? vmax * 1.6 : o.throttle * vmax).addScaledVector(r, o.strafe * Math.min(60, 8 + vmax * 0.1));
      }
      const acc = _acc.copy(want).sub(v).divideScalar(this.precise ? 0.5 : 0.7);
      const drag = back.multiplyScalar((qd * (CD0 + wave)) / WING_LOAD);
      const wing = Math.min(80, (qd * CL_MAX) / WING_LOAD);
      // Along the nose: engine or brakes, against drag and the share of the weight that hangs there
      const along = clamp(acc.dot(f) + grav.dot(f) - drag.dot(f), -Math.max(AIR_BRAKE, p.retro), p.main);
      // Across it: first the weight, then the turn, as far as wings and jets reach
      const lift = _lat.copy(grav).addScaledVector(f, -grav.dot(f));
      const turn = acc.sub(drag);
      turn.addScaledVector(f, -turn.dot(f));
      const room = Math.max(0, Math.min(G_LIMIT, wing + p.rcs) - lift.length());
      if (turn.length() > room) turn.setLength(room);
      lift.add(turn);
      const need = lift.length();
      const byWing = Math.min(need, wing);
      const cl = qd > 50 ? (byWing * WING_LOAD) / qd : 0;
      this.felt.copy(f).multiplyScalar(along).add(lift).add(drag);
      if (V > 1) this.felt.addScaledVector(v, -((qd * INDUCED * cl * cl) / WING_LOAD) / V);
      jets = need > wing ? 1 - wing / need : 0;
      this.use.set(lift.dot(r), lift.dot(u), 0).multiplyScalar(jets / Math.max(p.rcs, 1));
      this.use.z = along > 0 ? along / Math.max(p.main, 1) : along / Math.max(p.retro, 1);
      main = Math.abs(along) + need * jets;
      this.stalled = false;
    } else {
      const a = this.alpha;
      const A = Math.abs(a);
      const broken = THREE.MathUtils.smoothstep(A, STALL, STALL + 0.14);
      // attached flow up to the stall, a flat plate in the wind beyond it
      const cl = THREE.MathUtils.lerp(LIFT_SLOPE * clamp(a, -STALL - 0.05, STALL + 0.05), 0.75 * Math.sin(2 * a), broken);
      const cd = CD0 + wave + INDUCED * cl * cl * (1 - broken) + 1.7 * Math.sin(a) ** 2 * broken + 0.9 * Math.sin(this.beta) ** 2;
      const k = qd / WING_LOAD;
      if (V > 0.5) {
        const lift = _lat.copy(u).addScaledVector(v, -vu / (V * V));
        if (lift.lengthSq() > 1e-6) this.felt.addScaledVector(lift.normalize(), k * cl);
        const side = _n.copy(r).addScaledVector(v, -vr / (V * V));
        if (side.lengthSq() > 1e-6) this.felt.addScaledVector(side.normalize(), -k * 1.1 * Math.sin(this.beta));
        this.felt.addScaledVector(back, k * cd);
      }
      const push = o.boosting ? 1 : o.throttle;
      const along = push > 0 ? push * p.main : Math.max(-1, push / 0.35) * p.retro;
      this.felt.addScaledVector(f, along).addScaledVector(r, o.strafe * p.rcs).addScaledVector(u, o.lift * p.rcs);
      this.use.set(o.strafe, o.lift, push > 0 ? push : push / 0.35);
      main = Math.abs(along) + (Math.abs(o.strafe) + Math.abs(o.lift)) * p.rcs;
      // stalled: the flow has broken off, or there is too little of it to carry the weight
      this.stalled = !!air && rho > 0.02 && o.agl > 15 && (broken > 0.4 && qd > 300 || k * CL_MAX < g * 0.8);
    }
    // (the hull's limit; at such speeds the air is far too thick to be flying in)
    if (this.felt.length() > 118) this.felt.setLength(118);
    v.addScaledVector(this.felt, dt).addScaledVector(grav, -dt);
    this.dv = main * dt;   // what the engines did, for the propellant
  }

  // What the pilot wants, for step(). On foot the computer holds the ship
  read(game, agl, delta) {
    const { ship } = game;
    const k = controls.keys;
    const onFoot = game.onFoot.active;
    const o = this.ctl;
    const power = ship.thrusterPower();
    o.assist = ship.flightAssist || onFoot;
    o.throttle = ship.throttle;
    o.boosting = ship.boosting;
    o.strafe = (k.strafeRight ? 1 : 0) - (k.strafeLeft ? 1 : 0);
    o.lift = this.precise ? (k.lift ? 1 : 0) - (k.boost ? 1 : 0) : 0;
    o.agl = agl;
    o.power.main = power.main * 10;
    o.power.retro = power.retro * 10;
    o.power.rcs = power.rcs * 10;
    if (this.precise && !this.wasPrecise && !LowFlight.hinted) {
      LowFlight.hinted = true;
      game.hud.toast('Schwebeflug: Leertaste hoch, Umschalt runter, Q / E seitlich, W / S vor und zurück', 'info');
    }
    this.wasPrecise = this.precise;
    this.bounced = Math.max(0, this.bounced - delta);
    this.warned = Math.max(0, this.warned - delta);
    this.denied = Math.max(0, this.denied - delta);
    return o;
  }

  // Before the ship's own update: engines, wings and jets are flown from here
  hold(ship, share) {
    ship.orbitalThrust = share;
    ship.airMode = true;
    ship.dockingMode = this.precise;
    ship.airflow = this.q > 0 ? this : null;
    ship.airUse.copy(this.use);
    ship.velocity.set(0, 0, 0);
  }

  // The last metres down with the stabilizer on: the computer levels the ship for its legs
  level(ship, up, agl, dt) {
    if (!this.precise || !this.ctl.assist || agl > 14) return;
    _s.set(0, 1, 0).applyQuaternion(ship.quaternion);
    _q.setFromUnitVectors(_s, up);
    ship.quaternion.premultiply(_r4.identity().slerp(_q, 1 - Math.exp(-dt * 1.6))).normalize();
    ship.mesh.quaternion.copy(ship.quaternion);
  }

  // Ground, a roof or the sea met harder than the legs take, or no place to stand (why): v changes.
  // k: v's units per m/s
  bump(game, v, up, sink, drift, k, why) {
    v.addScaledVector(up, (sink + Math.min(8, sink * 0.25)) * k);
    _s.copy(v).addScaledVector(up, -v.dot(up));
    v.addScaledVector(_s, -0.45);
    if (sink > SOFT_MS || drift > DRIFT_MS) {
      if (this.bounced > 0) return;
      this.bounced = 1.5;
      game.ship.shake = Math.max(game.ship.shake || 0, Math.min(1, 0.3 + sink / 40));
      sfx.hullHit(0);
      game.hud.toast(`Harte Bodenberührung: ${Math.round(Math.max(sink, drift))} m/s`, 'warn');
    } else if (why && this.denied <= 0) {
      this.denied = 5;
      game.hud.toast(why, 'warn');
    }
  }

  // The speed full throttle stands for: by the density of the air; without air by the height
  topSpeed(rho, agl) {
    if (rho > 1e-9) {
      const byAir = Math.min(V_MAX, Math.sqrt((2 * Q_MAX) / rho));
      return rho > 0.03 ? byAir : Math.min(byAir, 60 + Math.max(0, agl) * 0.25);
    }
    return Math.min(1500, 30 + Math.max(0, agl) * 0.2);
  }
}
