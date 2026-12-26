import * as THREE from 'three';
import { spaceAudio } from './audio';
import { sfx } from './sfx';

// What acceleration does to the pilot (realistic mode): the engine presses the head back into the seat, braking
// throws it forward, a hard turn pulls it down and drains the colour out of the view; breathing turns heavy, the
// hull creaks when the load comes on. In free fall there is none of it, and no weight either.
// Everything is small enough to fly through; it never takes the controls away.

const G = 9.81;
const PER_G = 0.0016;        // units (1 unit = 10 m) the head gives per g: 1.6 cm
const REACH = 0.008;         // and at most: 8 cm
const STIFF = 60;            // the neck: a damped spring
const DAMP = 11;

const _a = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _off = new THREE.Vector3();

export class PilotFeel {
  constructor(game) {
    this.game = game;
    this.load = new THREE.Vector3();      // the load in g, ship axes: x right, y up (into the seat), z back
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.g = 0;
    this.strain = 0;
    this.breath = 0;
    this.jolt = 0;
    this.creakWait = 0;
    this.shown = -1;
    this.veil = document.createElement('div');
    this.veil.id = 'g-veil';
    document.body.appendChild(this.veil);
    game.ship.feel = this;
  }

  // felt: the acceleration of everything but gravity (m/s², world); wind: ram pressure outside (Pa); speed (m/s)
  update(dt, felt, wind = 0, speed = 0) {
    if (dt <= 0) return;
    const { ship } = this.game;
    _a.copy(felt).divideScalar(G).applyQuaternion(_q.copy(ship.quaternion).invert());
    if (_a.length() > 14) _a.setLength(14);
    const before = this.g;
    this.load.lerp(_a, 1 - Math.exp(-dt * 14));
    this.g = this.load.length();
    // the head on its spring: it stays behind as the ship leaps
    const steps = Math.ceil(dt / 0.012);
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      _off.copy(this.load).multiplyScalar(-PER_G * STIFF).addScaledVector(this.pos, -STIFF).addScaledVector(this.vel, -DAMP);
      this.vel.addScaledVector(_off, h);
      this.pos.addScaledVector(this.vel, h);
    }
    if (this.pos.length() > REACH) this.pos.setLength(REACH);

    // Blood leaves the head when the load goes from head to foot; lying back into it one bears far more
    const down = Math.max(0, Math.abs(this.load.y) - 4.2) * 0.16;
    const chest = Math.max(0, this.g - 7) * 0.03;
    const goal = Math.min(0.72, (down + chest) * 1.6);
    this.strain += (goal - this.strain) * (1 - Math.exp(-dt * (goal > this.strain ? 0.7 : 1.6)));
    const seated = ship.cameraMode === 'cockpit' && !this.game.onFoot.active;
    const shown = seated && this.strain > 0.015 ? Math.round(this.strain * 50) / 50 : 0;
    if (shown !== this.shown) {
      this.shown = shown;
      this.veil.style.opacity = shown;
    }
    this.sounds(dt, Math.abs(this.g - before) / dt, wind, speed);
  }

  sounds(dt, change, wind, speed) {
    this.creakWait -= dt;
    this.jolt = Math.max(this.jolt * Math.exp(-dt * 6), change);
    if (!spaceAudio.initialized || !spaceAudio.ctx || spaceAudio.muted) return;
    // The frame takes up the load
    if (this.jolt > 9 && this.g > 1.2 && this.creakWait <= 0) {
      this.creakWait = 1.1 + Math.random() * 1.6;
      sfx.hullCreak(Math.min(1, this.g / 7));
    }
    // Straining to breathe: short pulls of air against the load
    if (this.g > 3.2 && !this.game.onFoot.active) {
      this.breath -= dt;
      if (this.breath <= 0) {
        const k = Math.min(1, (this.g - 2.6) / 5);
        this.breath = 2.7 - k * 0.9;
        sfx.breath(k);
      }
    } else this.breath = Math.min(this.breath, 0.8);
    // Air rushing along the hull
    const level = wind > 20 ? Math.min(0.16, 0.022 * Math.log10(wind / 20)) * (speed > 5 ? 1 : 0) : 0;
    if (level > 0 && !this.windNode) this.startWind();
    if (this.windNode) {
      spaceAudio.ramp(this.windGain.gain, level, 0.25);
      spaceAudio.ramp(this.windTone.frequency, 260 + Math.min(1500, speed * 1.6), 0.3);
    }
  }

  startWind() {
    this.windNode = spaceAudio.noiseSource('pink', true);
    this.windTone = spaceAudio.filter('bandpass', 400, 0.5);
    this.windGain = spaceAudio.gain(0);
    this.windNode.connect(this.windTone).connect(this.windGain);
    spaceAudio.out(this.windGain, { reverb: 0.05 });
    this.windNode.start();
  }

  // After the camera is in the seat
  apply(camera, ship) {
    if (ship.cameraMode !== 'cockpit') return;
    camera.position.add(_off.copy(this.pos).applyQuaternion(ship.quaternion));
    camera.rotateX(THREE.MathUtils.clamp(-this.pos.z * 1.1 + this.pos.y * 1.6, -0.02, 0.02));
    camera.rotateZ(THREE.MathUtils.clamp(-this.pos.x * 2, -0.02, 0.02));
  }

  text() {
    return this.g > 0.08 ? `Belastung ${this.g.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} g` : 'Schwerelos';
  }
}
