import * as THREE from 'three';
import { DRIFT_MS, earthAir, LowFlight, SOFT_MS } from './lowFlight';
import { sfx } from './sfx';

// Flying low over the Earth in the realistic mode (earthTerrain.js draws the ground, earthClouds.js the clouds):
// the air carries the ship along with the turning Earth, the ground is where it is seen, and the light on the hull is
// the light down there: the Sun reddened and dimmed by the air and the clouds, the rest from the blue sky.
//
// With true gravity on, orbits end where the air begins: below 90 km the ship flies on its wings, its lift jets and
// its engine through air that gets thicker (lowFlight.js; no fire, no shaking). With the stabilizer off that is all up
// to the pilot, stall included. Climbing out above 100 km it keeps its speed and falls freely again: a true orbit
// takes 7,8 km/s, B burns for it. Slow and close to the ground the legs come out, and it can be set down by hand.

const KM = 100;                      // km per unit
const CARRY_KM = [60, 400];          // turned along with the Earth fully below, not at all above
const AIR_IN = 90;
const AIR_OUT = 100;
const M = 1e-5;                      // units per metre
const TURN = 7.292e-5;               // rad/s: the turning Earth
export const HOVER_M = 5;            // the ship's centre stays this far over the ground
const EYE_M = 1.6;                   // and the camera behind it this far

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _p = new THREE.Quaternion();
const _c = new THREE.Color();

export class EarthFlight {
  constructor(sim, { l2r, realtime, rateAir }) {
    this.sim = sim;
    this.earth = sim.earth;
    this.l2r = l2r;
    this.realtime = realtime;
    this.rateAir = rateAir;
    this.low = new LowFlight();
    this.agl = Infinity;             // metres under the ship (its centre stands HOVER_M over the ground)
    this.air = {};
    this.qLast = null;
    this.inAir = false;              // gravity on, but the air carries the ship
    this.airVel = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.beam = new THREE.Vector3(1, 1, 1);
    this.sky = new THREE.Vector3();
    this.share = 0;                  // how much air there is about the ship: 0 in space .. 1 low down
    this.cloud = 1;                  // the sunlight the clouds leave the ship
    this.exposure = 1;
    this.glare = 1;
    this.lit = false;
  }

  // Height of the ship over the sphere (km)
  heightKm(pos = this.sim.shipPos) {
    return (pos.distanceTo(this.earth.group.position) - this.earth.radius) * KM;
  }

  // Metres between the ship and the ground under it; far up or elsewhere: Infinity
  overGround() {
    const { sim } = this;
    if (sim.away || !sim.terrain.on) return Infinity;
    return this.heightKm() * 1000 - sim.terrain.heightUnder(sim.shipPos);
  }

  // Once a frame, after the bodies have moved on: the Earth's turn since the last frame, shared by what flies low
  carry(delta) {
    const { sim } = this;
    const mesh = this.earth.body.mesh;
    mesh.updateWorldMatrix(true, false);
    mesh.getWorldQuaternion(_q);
    const last = this.qLast;
    if (!last) {
      this.qLast = _q.clone();
      return;
    }
    _p.copy(_q).multiply(last.invert());
    last.copy(_q);
    const free = !sim.away && !sim.goto && !sim.tour.active && !sim.lander.active && !sim.crafts.docked && sim.frame === this.earth;
    const h = free ? (sim.offset.length() - this.earth.radius) * KM : Infinity;
    this.enterAir(free, h);
    if (!free || sim.gravityLive()) return;
    const w = this.inAir ? 1 : 1 - THREE.MathUtils.smoothstep(h, CARRY_KM[0], CARRY_KM[1]);
    if (w <= 0) return;
    _q.identity().slerp(_p, w);
    const ship = sim.game.ship;
    sim.offset.applyQuaternion(_q);
    ship.quaternion.premultiply(_q).normalize();
    ship.mesh.quaternion.copy(ship.quaternion);
    ship.velocity.applyQuaternion(_q);
    if (this.inAir) this.airVel.applyQuaternion(_q);
  }

  // The Earth's turn as a vector (rad/s, world)
  spinAxis(out) {
    return out.set(0, 1, 0).applyQuaternion(this.qLast).multiplyScalar(TURN);
  }

  enterAir(free, h) {
    const { sim } = this;
    const was = this.inAir;
    this.inAir = free && sim.gravityOn && (was ? h < AIR_OUT : h < AIR_IN && (sim.terrain.on || h < 20));
    if (this.inAir === was) return;
    this.spinAxis(_w);
    if (this.inAir) {
      // its speed over the turning air
      this.airVel.copy(sim.vel).sub(_v.crossVectors(_w, sim.offset));
      sim.vel.set(0, 0, 0);
      sim.holdBurn = null;
      this.low.reset();
      const steady = sim.game.ship.flightAssist;
      sim.game.hud.toast(steady ? 'In der Lufthülle · der Bordrechner fliegt mit, W / S stellen das Tempo' : 'In der Lufthülle · Stabilisator aus: nur die Flügel tragen', 'info');
    } else {
      if (free && sim.gravityOn) {
        sim.vel.copy(this.airVel).add(_v.crossVectors(_w, sim.offset));
        sim.game.ship.throttle = 0;
        sim.game.hud.toast('Über der Lufthülle · freier Fall · [B] auf Kreisbahn', 'info');
      }
      this.airVel.set(0, 0, 0);
    }
  }

  // Before the ship's own update: its engines, wings and jets are flown from here
  beforeShip(share) {
    this.low.hold(this.sim.game.ship, share);
  }

  // One frame of flight. rate: the time lapse
  fly(delta, rate) {
    const { sim, low } = this;
    const { ship } = sim.game;
    const E = this.earth;
    const c = E.group.position;
    const o = sim.offset;
    const v = _v.copy(this.airVel).divideScalar(M);
    const up = this.up.copy(o).normalize();
    const floor = this.floor(sim.shipPos.copy(c).add(o)) - E.radius;
    let h = o.length() - E.radius;
    this.agl = (h - floor) / M;
    // the time lapse only for the long way down through the thin air
    const fast = h * KM > 25 && v.length() > 1200;
    if (sim.rateIndex > (fast ? this.rateAir : this.realtime)) sim.rateIndex = fast ? this.rateAir : this.realtime;
    const precise = low.pickPrecise(this.agl, v, ship.throttle);
    const ctl = low.read(sim.game, this.agl, delta);
    const total = delta * Math.min(rate, 10);
    const n = Math.max(1, Math.ceil(total / 0.02));
    const dt = total / n;
    const spin = this.spinAxis(_w);
    const cor = this.cor || (this.cor = new THREE.Vector3());
    const mu = E.mu * 1e15;          // m³/s²
    let dv = 0;
    const felt = this.sum || (this.sum = new THREE.Vector3());
    felt.set(0, 0, 0);
    for (let i = 0; i < n; i++) {
      const rm = o.length() / M;
      up.copy(o).normalize();
      earthAir(rm - E.radius / M, this.air);
      low.step(ship.quaternion, v, up, mu / (rm * rm), this.air, dt, ctl);
      dv += low.dv;
      felt.add(low.felt);
      // seen from the turning Earth: what bends the way of anything fast
      v.addScaledVector(cor.crossVectors(spin, v), -2 * dt);
      v.addScaledVector(cor.crossVectors(spin, o).cross(spin), dt / M);
      o.addScaledVector(v, dt * M);
    }
    sim.felt.copy(felt).divideScalar(n);
    sim.mass.burn(dv);
    this.airVel.copy(v).multiplyScalar(M);
    low.level(ship, up, this.agl, delta);
    if (low.stalled && low.warned <= 0) {
      low.warned = 5;
      sfx.klaxon();
      sim.game.hud.toast('Strömungsabriss! Nase runter und Schub, oder Stabilisator an [F]', 'warn');
    }

    // Down on the ground
    h = o.length() - E.radius;
    this.agl = (h - floor) / M;
    sim.lander.showLegs(precise && this.agl < 45 && this.airVel.length() < 30 * M ? THREE.MathUtils.smoothstep(this.agl, 45, 22) : 0);
    if (this.agl > 0) return;
    o.setLength(E.radius + floor);
    up.copy(o).normalize();
    this.agl = 0;
    const sink = -v.dot(up);
    const drift = Math.sqrt(Math.max(0, v.lengthSq() - sink * sink));
    if (sink <= 0) return;
    if (sink < SOFT_MS && drift < DRIFT_MS && !sim.game.onFoot.active && sim.lander.touchDown()) return;
    // too hard, too steep, or water: it bounces
    low.bump(sim.game, this.airVel, up, sink, drift, M, sim.lander.noGround);
  }

  // Moving into something along n (outwards): that part of the speed is gone
  stopInto(n) {
    const into = this.airVel.dot(n);
    if (into < 0) this.airVel.addScaledVector(n, -into);
  }

  // From the autopilot's descent or off the ground into the pilot's hands. sink: m/s down
  takeOver(sink) {
    const { sim } = this;
    this.inAir = true;
    this.low.reset();
    this.low.precise = true;
    this.airVel.copy(sim.offset).normalize().multiplyScalar(-sink * M);
    sim.vel.set(0, 0, 0);
    sim.game.ship.throttle = 0;
    sim.game.ship.flightAssist = true;
  }

  // One line for the left panel
  stateText() {
    const { low } = this;
    if (low.precise) return `Schwebeflug · ${Math.round(Math.max(0, this.agl))} m über Grund`;
    if (low.stalled) return 'STRÖMUNGSABRISS';
    const mach = low.mach >= 0.1 ? `Mach ${low.mach.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'Schwebend';
    return low.q > 50 && !this.sim.game.ship.flightAssist ? `${mach} · Anstellwinkel ${Math.round(low.alpha * 57.3)}°` : `Lufthülle · ${mach}`;
  }

  // The least distance from the Earth's centre for something at pos (units), m over the ground
  floor(pos, m = HOVER_M) {
    return this.earth.radius + (this.sim.terrain.heightUnder(pos) + m) * 1e-5;
  }

  // Houses are solid: into a wall the ship stops where it last was free, on a roof it comes to rest
  houses() {
    const { sim } = this;
    const T = sim.terrain;
    if (sim.away || !T.on || T.altKm > 3) {
      this.freeAt = null;
      return;
    }
    const E = this.earth;
    const h = this.heightKm() * 1000;
    const [lat, lon] = T.latLonOf(sim.shipPos);
    const top = sim.city.roofAt(lat, lon) + 3.5;
    const q = E.body.mesh.getWorldQuaternion(_q);
    if (h >= top) {
      this.freeAt = (this.freeAt || new THREE.Vector3()).copy(sim.offset).applyQuaternion(_p.copy(q).invert());
      this.freeH = h;
      return;
    }
    const ship = sim.game.ship;
    // the speed that counts here, in the ship's units (10 m/s)
    const v = this.inAir ? this.airVel : ship.velocity;
    const ms = (this.inAir ? 1 / M : 10);
    // from above, or loaded round the ship: up onto the roof
    if (!this.freeAt || this.freeH >= top - 0.5) {
      sim.offset.setLength(E.radius + top * 1e-5);
      _v.copy(sim.offset).normalize();
      const down = v.dot(_v);
      if (down < 0) v.addScaledVector(_v, -down);
    } else {
      if (v.length() * ms > 12) {
        ship.shake = Math.max(ship.shake || 0, 0.7);
        sfx.footstep(true, false);
      }
      sim.offset.copy(this.freeAt).applyQuaternion(q);
      v.multiplyScalar(-0.12);
      ship.throttle = 0;
    }
    sim.shipPos.copy(E.group.position).add(sim.offset);
  }

  // The camera behind the ship never goes under the ground
  guardCamera() {
    const { sim } = this;
    if (!sim.terrain.on || sim.away || sim.game.onFoot.active) return;
    const cam = sim.camera;
    _v.copy(cam.position).sub(this.earth.group.position);
    const r = _v.length();
    if ((r - this.earth.radius) * KM > 12) return;
    const lift = this.floor(cam.position, EYE_M) - r;
    if (lift <= 0) return;
    _v.divideScalar(r);
    cam.position.addScaledVector(_v, lift);
    const gc = sim.game.camera;
    gc.position.addScaledVector(_v, lift / this.l2r);
    gc.updateMatrixWorld();
  }

  // The sunlight the clouds over the ship leave it (the shaders' sum, coarser, from the same map)
  cloudLight(hKm) {
    const aux = this.sim.maps.aux;
    const u = this.earth.body.uniforms;
    if (!aux || !u.uCloudInv) return 1;
    const top = u.uCloudAlt.value * KM;
    if (hKm > top) return 1;
    const mu = Math.max(this.up.dot(this.sim.toSun), 0.12);
    const rise = Math.max(top * 0.3 - hKm, 0) / KM;
    _v.copy(this.sim.shipPos).sub(this.earth.group.position).addScaledVector(this.sim.toSun, rise / mu).applyMatrix3(u.uCloudInv.value).normalize();
    const { width: w, height: h, data } = aux.image;
    const x = (Math.atan2(_v.z, _v.x) / (2 * Math.PI) + 0.5) * w - 0.5;
    const y = THREE.MathUtils.clamp((Math.asin(THREE.MathUtils.clamp(_v.y, -1, 1)) / Math.PI + 0.5) * h - 0.5, 0, h - 1.001);
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const px = (a, b) => data[(b * w + ((a % w) + w) % w) * 4 + 1] / 255;
    const c = (px(i, j) * (1 - fx) + px(i + 1, j) * fx) * (1 - fy) + (px(i, j + 1) * (1 - fx) + px(i + 1, j + 1) * fx) * fy;
    const cov = THREE.MathUtils.smoothstep(c, 0.2, 1) * 0.92;
    return 0.12 + 0.88 * Math.exp(-cov * cov * 6 * (1 - hKm / top));
  }

  // After the ship has been lit for space: the light down here
  light(dt) {
    const { sim } = this;
    const { game } = sim;
    const sun = game.solarSystem.sunLight;
    const { hemi } = sim.lander;
    const air = this.earth.body.air;
    const hKm = sim.away || !air ? Infinity : this.heightKm();
    const k = hKm < 130 ? air.share(hKm / KM) : 0;
    this.share = k;
    if (k <= 0.001) {
      if (this.lit) {
        this.lit = false;
        hemi.intensity = 0;
        game.scene.environmentIntensity = 1;
        sim.skyThrough = 1;
        this.exposure = 1;
        this.glare = 1;
      }
      return;
    }
    this.lit = true;
    this.up.copy(sim.shipPos).sub(this.earth.group.position).normalize();
    const mu = this.up.dot(sim.toSun);
    air.beam(hKm / KM, mu, this.beam);
    air.sky(hKm / KM, mu, this.sky);
    const u = this.earth.body.uniforms;
    const ease = 1 - Math.exp(-dt * 1.5);
    this.cloud += (this.cloudLight(hKm) - this.cloud) * ease;
    const { beam, sky, cloud } = this;
    const avg = (beam.x + beam.y + beam.z) / 3;
    const full = sim.sunPower * (u.uLight.value / this.earth.baseLight);
    sun.intensity = THREE.MathUtils.lerp(sun.intensity, full * avg * cloud, k);
    const n = Math.max(avg, 1e-4);
    sun.color.lerp(_c.setRGB(beam.x / n, beam.y / n, beam.z / n), k);
    // the sky in the units of the ship's sunlight; under cloud it is grey, and part of the beam comes down through it
    sky.multiplyScalar(u.uSunE.value / (1.08 * u.uLight.value));
    const grey = (sky.x + sky.y + sky.z) / 3 + avg * Math.max(mu, 0) * 0.4;
    const g = (1 - cloud) * 0.74;
    sky.set(THREE.MathUtils.lerp(sky.x, grey, g), THREE.MathUtils.lerp(sky.y, grey, g), THREE.MathUtils.lerp(sky.z, grey, g));
    hemi.color.setRGB(sky.x, sky.y, sky.z);
    const lit = avg * Math.max(mu, 0) * cloud;
    hemi.groundColor.setRGB((beam.x * lit + sky.x) * 0.11, (beam.y * lit + sky.y) * 0.12, (beam.z * lit + sky.z) * 0.09);
    hemi.intensity = full * k;
    hemi.position.copy(this.up);
    const fill = game.solarSystem.fillLight;
    fill.intensity *= 1 - k;
    game.scene.environmentIntensity = THREE.MathUtils.lerp(1, 0.3, k);
    // By day the sky drowns the stars
    sim.skyThrough = 1 - k * THREE.MathUtils.smoothstep(mu, -0.28, -0.1);
    // The eye opens up as the day fades, and closes a little again for lamps and stars
    const level = avg * Math.max(mu, 0) * cloud + (sky.x + sky.y + sky.z) / 3;
    const open = THREE.MathUtils.clamp((0.95 / Math.max(level, 0.01)) ** 0.42, 1, 3);
    const want = THREE.MathUtils.lerp(1, THREE.MathUtils.lerp(1.1, open, THREE.MathUtils.smoothstep(mu, -0.2, -0.06)), k);
    this.exposure += (want - this.exposure) * ease;
    this.glare = THREE.MathUtils.lerp(1, Math.max(beam.x, beam.y) * cloud * cloud, k);
  }
}
