import * as THREE from 'three';
import { spaceAudio as a } from './audio';

// Combat and world sounds, placed in space: louder when close, panned to where they happen relative to the nose.
// All synthesized on top of the primitives in audio.js and sent through its bus. Things outside the ship go
// through the sensor bus (opts.sensor, see audio.js); what reaches the hull itself (hits, the shock and debris
// of a close explosion) is heard directly.

const REF = 90;      // full volume inside this distance
const CUTOFF = 1800; // silent beyond this
const SHOCK_REACH = 70; // a blast this close throws gas and debris against the hull
const v = new THREE.Vector3();
const inv = new THREE.Quaternion();

class SFX {
  constructor() {
    this.listener = null;
    this.lastNpcLaser = 0;
    this.lastHit = 0;
    this.alarm = null;
  }

  get ready() {
    return a.initialized && !a.muted;
  }

  // Volume and pan for a sound at a world position
  place(pos) {
    if (!this.listener) return { level: 1, pan: 0 };
    const d = pos.distanceTo(this.listener.position);
    if (d > CUTOFF) return null;
    const level = d < REF ? 1 : (REF / d) ** 1.1;
    inv.copy(this.listener.quaternion).invert();
    v.copy(pos).sub(this.listener.position).applyQuaternion(inv);
    const pan = d > 1 ? THREE.MathUtils.clamp(v.x / Math.max(d, 1), -0.9, 0.9) : 0;
    return { level, pan };
  }

  // Short pitched tone: frequency sweep with an exponential envelope
  tone(t, type, f0, f1, dur, level, opts = {}) {
    const o = a.osc(type, f0);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = a.gain();
    a.envelope(g.gain, t, opts.attack || 0.002, Math.max(0.0002, level), dur);
    o.connect(g);
    a.out(g, { pan: opts.pan || 0, reverb: opts.reverb ?? 0.12, sensor: !!opts.sensor });
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // Burst of filtered noise
  burst(t, kind, ftype, freq, q, dur, level, opts = {}) {
    const n = a.noiseSource(kind);
    const f = a.filter(ftype, freq, q);
    if (opts.freqTo) {
      f.frequency.setValueAtTime(freq, t);
      f.frequency.exponentialRampToValueAtTime(opts.freqTo, t + dur);
    }
    const g = a.gain();
    a.envelope(g.gain, t, opts.attack || 0.002, Math.max(0.0002, level), dur);
    n.connect(f).connect(g);
    a.out(g, { pan: opts.pan || 0, reverb: opts.reverb ?? 0.15, sensor: !!opts.sensor });
    n.start(t, Math.random());
    n.stop(t + dur + 0.05);
  }

  // Each side's guns have their own voice: pirates bark low and dirty, police snap high and clean
  npcLaser(pos, faction) {
    if (!this.ready) return;
    const now = a.now;
    if (now - this.lastNpcLaser < 0.05) return;
    const place = this.place(pos);
    if (!place) return;
    this.lastNpcLaser = now;
    const f0 = faction === 'pirate' ? 900 : faction === 'police' ? 2100 : 1500;
    const type = faction === 'pirate' ? 'sawtooth' : 'triangle';
    this.tone(now, type, f0 * (0.92 + Math.random() * 0.16), f0 * 0.12, 0.16, 0.13 * place.level, { pan: place.pan, reverb: 0.25, sensor: true });
  }

  // My shot connected
  hitConfirm(onHull) {
    if (!this.ready) return;
    const t = a.now;
    if (t - this.lastHit < 0.05) return;
    this.lastHit = t;
    if (onHull) {
      this.burst(t, 'white', 'bandpass', 1800, 2, 0.07, 0.16);
      this.tone(t, 'square', 320, 180, 0.07, 0.05);
    } else {
      this.tone(t, 'sine', 2600, 3800, 0.06, 0.05, { reverb: 0.05 });
    }
  }

  // Bolts hitting my shields: an electric crackle sweeping down. Hull: a metal bang inside the cabin.
  shieldHit(pan = 0) {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'white', 'bandpass', 3400, 3, 0.2, 0.34, { pan, freqTo: 700, reverb: 0.3 });
    this.tone(t, 'sawtooth', 480, 90, 0.22, 0.17, { pan, reverb: 0.25 });
  }

  hullHit(pan = 0) {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'sine', 150, 42, 0.36, 0.62, { pan, reverb: 0.3 });
    this.burst(t, 'brown', 'lowpass', 900, 0.7, 0.3, 0.6, { pan });
    this.tone(t, 'square', 620, 230, 0.14, 0.14, { pan, reverb: 0.5 });
    this.burst(t + 0.05, 'white', 'highpass', 5000, 0.7, 0.14, 0.09, { pan, reverb: 0.2 }); // sparks in the cockpit
  }

  // The sensors' rendering of a blast, and when it was close, what actually hits the hull: the gas front and
  // then the debris, arriving a moment later
  explosionAt(pos, scale = 1) {
    if (!this.ready) return;
    const place = this.place(pos);
    if (!place) return;
    const t = a.now;
    const level = place.level * Math.min(1.1, 0.45 + scale * 0.35);
    const sensor = { pan: place.pan, sensor: true };
    this.tone(t, 'sine', 120, 26, 0.9 + scale * 0.3, 0.75 * level, { ...sensor, reverb: 0.5 });
    this.burst(t, 'brown', 'lowpass', 1400, 0.7, 0.9 + scale * 0.4, 0.95 * level, { ...sensor, freqTo: 180, reverb: 0.6 });
    this.burst(t, 'white', 'bandpass', 2400, 0.9, 0.22, 0.45 * level, { ...sensor, freqTo: 600, reverb: 0.4 });
    // the fireball crackling as it burns out, and a long low tail under it
    const bus = a.gain(1);
    a.out(bus, { pan: place.pan, reverb: 0.5, sensor: true });
    const cr = a.noiseSource('crackle', true);
    const crf = a.filter('bandpass', 3000, 0.6);
    const crg = a.gain();
    a.envelope(crg.gain, t + 0.04, 0.05, 1.8 * level, 1 + scale * 0.6);
    cr.connect(crf).connect(a.shaper(3)).connect(crg).connect(bus);
    cr.start(t);
    cr.stop(t + 1.8 + scale * 0.6);
    a.voice(bus, t + 0.03, 'sine', 48, 22, 1.8 + scale * 0.5, 0.02, 0.5 * level, 1.8 + scale * 0.5);
    const d = this.listener ? pos.distanceTo(this.listener.position) : Infinity;
    const reach = SHOCK_REACH * (0.7 + scale * 0.3);
    if (d < reach) this.hullShock((1 - d / reach) * Math.min(1.2, 0.6 + scale * 0.3), place.pan, 0.06 + d / 260);
  }

  // Gas and fragments striking the hull: a dull boom in the frame, then a rattle of pieces on the plating
  hullShock(k, pan = 0, delay = 0.1) {
    if (!this.ready || k <= 0.02) return;
    const t = a.now + delay;
    this.tone(t, 'sine', 70, 30, 0.5, 0.55 * k, { pan, reverb: 0.15 });
    this.burst(t, 'brown', 'lowpass', 500, 0.7, 0.35, 0.5 * k, { pan, reverb: 0.1 });
    const pieces = Math.round(3 + k * 9);
    for (let i = 0; i < pieces; i++) {
      const at = t + 0.12 + Math.random() * (0.35 + k * 0.6);
      const p = THREE.MathUtils.clamp(pan + (Math.random() - 0.5) * 1.2, -0.9, 0.9);
      this.burst(at, 'white', 'bandpass', 1800 + Math.random() * 3500, 3, 0.025 + Math.random() * 0.03, (0.05 + Math.random() * 0.12) * k, { pan: p, reverb: 0.05 });
      this.tone(at, 'triangle', 700 + Math.random() * 900, 300, 0.04, 0.03 * k, { pan: p, reverb: 0.05 });
    }
  }

  missileLaunch(pos) {
    if (!this.ready) return;
    const place = pos ? this.place(pos) : { level: 1, pan: 0 };
    if (!place) return;
    const t = a.now;
    const sensor = !!pos;
    this.burst(t, 'white', 'bandpass', 900, 1.2, 0.9, 0.42 * place.level, { pan: place.pan, freqTo: 3400, reverb: 0.35, attack: 0.02, sensor });
    this.tone(t, 'sawtooth', 110, 420, 0.65, 0.14 * place.level, { pan: place.pan, reverb: 0.3, sensor });
  }

  // Pylon release: a mechanical clunk in the airframe
  missileRelease(pan = 0, pos = null) {
    if (!this.ready) return;
    const place = pos ? this.place(pos) : { level: 1, pan };
    if (!place) return;
    const t = a.now;
    this.tone(t, 'square', 180, 70, 0.12, 0.22 * place.level, { pan: place.pan, reverb: 0.2 });
    this.burst(t, 'white', 'bandpass', 900, 3, 0.05, 0.22 * place.level, { pan: place.pan });
    this.burst(t + 0.06, 'white', 'highpass', 3500, 0.7, 0.18, 0.06 * place.level, { pan: place.pan });
  }

  // Motor ignition: a crack and a whump, then the motor itself: a roar with the crackle of a solid rocket in it and
  // a buzzing tear on top, falling in pitch and darkening as it pulls away
  missileIgnite(pos) {
    if (!this.ready) return;
    const place = this.place(pos);
    if (!place) return;
    const t = a.now;
    const l = place.level;
    const dur = 2.8;
    const bus = a.gain(1);
    a.out(bus, { pan: place.pan, reverb: 0.35, sensor: true });
    // ignition
    a.hiss(bus, t, 'white', 'highpass', 1800, 0.7, 0.001, 0.45 * l, 0.06);
    a.voice(bus, t, 'sine', 120, 45, 0.25, 0.004, 0.4 * l, 0.3);
    // roar, darkening as it goes
    a.hiss(bus, t + 0.02, 'brown', 'lowpass', 900, 0.7, 0.06, 0.6 * l, dur, 220, dur);
    // crackle: sparse clicks through a band, driven
    const cr = a.noiseSource('crackle', true);
    const crf = a.filter('bandpass', 2200, 0.7);
    crf.frequency.setValueAtTime(2600, t);
    crf.frequency.exponentialRampToValueAtTime(900, t + dur);
    const crg = a.gain();
    a.envelope(crg.gain, t + 0.03, 0.08, 1.6 * l, dur);
    cr.connect(crf).connect(a.shaper(3)).connect(crg).connect(bus);
    cr.start(t);
    cr.stop(t + dur + 0.2);
    // the tear: a band of noise chopped at the motor's buzz
    const tear = a.gain(0);
    const chop = a.osc('sawtooth', 34);
    chop.frequency.setValueAtTime(38, t);
    chop.frequency.exponentialRampToValueAtTime(24, t + dur);
    const depth = a.gain(0.6);
    chop.connect(depth).connect(tear.gain);
    a.hiss(tear, t + 0.03, 'pink', 'bandpass', 1500, 1.4, 0.1, 0.5 * l, dur, 600, dur);
    tear.connect(bus);
    chop.start(t);
    chop.stop(t + dur + 0.2);
  }

  // Searching for lock: a tick that speeds up. Locked: a steady double tone.
  lockTick() {
    if (!this.ready) return;
    this.tone(a.now, 'square', 1250, 1250, 0.035, 0.05, { reverb: 0.03 });
  }

  lockOn() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'square', 1850, 1850, 0.08, 0.075, { reverb: 0.03 });
    this.tone(t + 0.1, 'square', 1850, 1850, 0.08, 0.075, { reverb: 0.03 });
  }

  // The sight scan picking up a body: a soft sweep of the scanner and a quick run of data ticks
  scanBlip() {
    if (!this.ready) return;
    const t = a.now;
    if (t - (this.lastScan || 0) < 0.25) return;
    this.lastScan = t;
    this.burst(t, 'white', 'bandpass', 900, 4, 0.16, 0.025, { freqTo: 4200, reverb: 0.05, attack: 0.03 });
    [0, 1, 2, 3].forEach((i) => this.tone(t + 0.05 + i * 0.032, 'square', 1500 + i * 260 + Math.random() * 120, 1500 + i * 260, 0.018, 0.016, { reverb: 0.03 }));
  }

  // The sight held on a body long enough: it is the target now
  targetLock() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'sine', 1318, 1318, 0.07, 0.06, { reverb: 0.08 });
    this.tone(t + 0.08, 'sine', 1975, 1975, 0.14, 0.06, { reverb: 0.12 });
    this.tone(t + 0.08, 'triangle', 3950, 3950, 0.06, 0.012, { reverb: 0.1 });
  }

  lockLost() {
    if (!this.ready) return;
    this.tone(a.now, 'square', 900, 500, 0.15, 0.05, { reverb: 0.05 });
  }

  // A missile is coming: a hard, fast warble
  missileAlarmTick() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'square', 1700, 1000, 0.13, 0.14, { reverb: 0.03 });
    this.tone(t + 0.14, 'square', 1700, 1000, 0.13, 0.14, { reverb: 0.03 });
  }

  flare() {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'white', 'highpass', 2400, 0.8, 0.35, 0.22, { reverb: 0.3 });
    this.tone(t, 'sine', 900, 2800, 0.25, 0.05);
  }

  // Police siren: two falling yelps
  siren() {
    if (!this.ready) return;
    const t = a.now;
    [0, 0.42, 0.84].forEach((d) => {
      this.tone(t + d, 'sawtooth', 620, 1300, 0.2, 0.08, { reverb: 0.3, attack: 0.02 });
      this.tone(t + d + 0.2, 'sawtooth', 1300, 620, 0.2, 0.08, { reverb: 0.3, attack: 0.02 });
    });
  }

  klaxon() {
    if (!this.ready) return;
    const t = a.now;
    [0, 0.5].forEach((d) => this.tone(t + d, 'sawtooth', 240, 200, 0.4, 0.13, { reverb: 0.4, attack: 0.03 }));
  }

  // A pneumatic station door sliding open
  door() {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'white', 'bandpass', 700, 0.9, 0.32, 0.07, { reverb: 0.25, attack: 0.04 });
    this.tone(t, 'sine', 160, 90, 0.25, 0.05, { reverb: 0.2 });
  }

  // The floor lock: the air pumped out (or let back in) with a long hiss, the seals thumping at the end
  airlockVent(dur = 1.2) {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'white', 'bandpass', 2400, 0.7, dur, 0.05, { reverb: 0.3, attack: 0.12, freqTo: 900 });
    this.burst(t, 'pink', 'lowpass', 600, 0.7, dur, 0.04, { reverb: 0.3, attack: 0.2 });
    this.tone(t + dur, 'sine', 110, 55, 0.22, 0.07, { reverb: 0.3 });
  }

  // The lock's lift: a low motor whine for as long as it runs
  liftMotor(dur) {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'sawtooth', 62, 66, dur, 0.012, { reverb: 0.2, attack: 0.25 });
    this.tone(t, 'sine', 124, 132, dur, 0.02, { reverb: 0.2, attack: 0.25 });
  }

  // On foot inside the ship: a boot on deck plating, a little different each step
  footstep(run = false, glass = false) {
    if (!this.ready) return;
    const t = a.now;
    const f = (glass ? 900 : 420) * (0.85 + Math.random() * 0.3);
    this.burst(t, 'white', 'lowpass', f, 0.8, run ? 0.07 : 0.09, run ? 0.07 : 0.05, { reverb: 0.25, attack: 0.003 });
    this.tone(t, 'sine', glass ? 260 : 120, glass ? 200 : 70, 0.08, run ? 0.05 : 0.035, { reverb: 0.2 });
  }

  // Harness buckles: two metallic clicks and a rustle
  harness(open) {
    if (!this.ready) return;
    const t = a.now;
    const [f0, f1] = open ? [2600, 1900] : [1900, 2600];
    this.tone(t, 'square', f0, f0 * 0.9, 0.03, 0.04, { reverb: 0.15 });
    this.tone(t + 0.09, 'square', f1, f1 * 0.9, 0.03, 0.04, { reverb: 0.15 });
    this.burst(t + 0.02, 'pink', 'bandpass', 1800, 0.6, 0.35, 0.03, { reverb: 0.2, attack: 0.05 });
  }

  // The galley machine grinding and pouring
  coffee() {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'brown', 'bandpass', 300, 1.2, 1.1, 0.08, { reverb: 0.2, attack: 0.1 });
    this.burst(t + 1.0, 'pink', 'bandpass', 1400, 2.0, 1.4, 0.05, { reverb: 0.25, attack: 0.15 });
    this.tone(t + 2.5, 'sine', 1200, 1200, 0.12, 0.05, { reverb: 0.3 });
  }

  // The drinks box: the door seal letting go, a bottle clinking, a cap hissing off
  drink() {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'brown', 'lowpass', 400, 0.8, 0.12, 0.06, { reverb: 0.1 });
    this.tone(t + 0.25, 'sine', 2400, 2350, 0.18, 0.04, { reverb: 0.35 });
    this.tone(t + 0.31, 'sine', 3100, 3050, 0.12, 0.025, { reverb: 0.35 });
    this.burst(t + 0.7, 'white', 'highpass', 4500, 0.6, 0.32, 0.07, { reverb: 0.15, attack: 0.01 });
  }

  squelch() {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'white', 'bandpass', 2200, 1.4, 0.11, 0.1, { reverb: 0.05 });
    this.tone(t + 0.11, 'sine', 1400, 1400, 0.05, 0.035, { reverb: 0.05 });
  }

  coin() {
    if (!this.ready) return;
    const t = a.now;
    [1319, 1760, 2637].forEach((f, i) => this.tone(t + i * 0.07, 'triangle', f, f, 0.22, 0.09, { reverb: 0.3 }));
  }

  pickup() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'sine', 500, 1100, 0.14, 0.12, { reverb: 0.15 });
    this.burst(t, 'white', 'highpass', 3000, 0.7, 0.05, 0.05);
  }

  denied() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'square', 210, 200, 0.14, 0.08);
    this.tone(t + 0.17, 'square', 170, 160, 0.2, 0.08);
  }

  // A pulse of the manoeuvring jets, heard through the hull: a dull knock of the valve and a short cold-gas hiss
  rcs(level = 1, pan = 0) {
    if (!this.ready) return;
    const t = a.now;
    const l = 0.35 + 0.65 * Math.min(1, level);
    this.burst(t, 'white', 'bandpass', 2400 + Math.random() * 1200, 0.8, 0.07 + Math.random() * 0.03, 0.035 * l, { pan, reverb: 0.04, attack: 0.004 });
    this.tone(t, 'sine', 140 + Math.random() * 30, 60, 0.07, 0.05 * l, { pan, reverb: 0.02 });
  }

  // The boost pack of the suit: the kick of the valves, then the jet in short overlapping breaths
  packKick() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'sine', 120, 46, 0.22, 0.2, { reverb: 0.05 });
    this.burst(t, 'white', 'bandpass', 1500, 0.7, 0.22, 0.09, { freqTo: 700, reverb: 0.05, attack: 0.005 });
  }

  packJet() {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'pink', 'bandpass', 760 + Math.random() * 120, 0.6, 0.2, 0.07, { reverb: 0.03, attack: 0.05 });
    this.burst(t, 'brown', 'lowpass', 260, 0.7, 0.2, 0.09, { reverb: 0.02, attack: 0.05 });
  }

  // The hull taking up a load: a low groan of the frame and a tick or two of the plating
  hullCreak(k = 1) {
    if (!this.ready) return;
    const t = a.now;
    const f = 70 + Math.random() * 45;
    this.tone(t, 'triangle', f * 1.25, f, 0.55, 0.05 * k, { reverb: 0.35, attack: 0.12, pan: Math.random() - 0.5 });
    this.burst(t, 'brown', 'bandpass', f * 5, 9, 0.5, 0.16 * k, { reverb: 0.35, attack: 0.08, freqTo: f * 3.6 });
    this.burst(t + 0.2 + Math.random() * 0.3, 'white', 'bandpass', 1700, 6, 0.05, 0.035 * k, { reverb: 0.3, pan: Math.random() - 0.5 });
  }

  // A strained breath against the load: a short pull in, a longer one out
  breath(k = 1) {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'pink', 'bandpass', 1500, 1.1, 0.3, 0.035 + 0.05 * k, { reverb: 0.02, attack: 0.13, freqTo: 2100 });
    this.burst(t + 0.55, 'pink', 'bandpass', 900, 0.9, 0.7, 0.03 + 0.045 * k, { reverb: 0.02, attack: 0.1, freqTo: 480 });
  }

  dockClamp() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'sine', 95, 40, 0.5, 0.45, { reverb: 0.5 });
    this.burst(t + 0.02, 'white', 'bandpass', 1500, 2, 0.12, 0.2, { reverb: 0.5 });
    this.burst(t + 0.28, 'white', 'highpass', 2500, 0.8, 0.5, 0.05, { reverb: 0.4, attack: 0.05 }); // pressure equalizing
  }

  warpBy(pos) {
    if (!this.ready) return;
    const place = this.place(pos);
    if (!place) return;
    const t = a.now;
    this.tone(t, 'sawtooth', 240, 1800, 0.25, 0.14 * place.level, { pan: place.pan, reverb: 0.5, sensor: true });
    this.burst(t, 'pink', 'bandpass', 1200, 1, 0.5, 0.25 * place.level, { pan: place.pan, freqTo: 240, reverb: 0.5, sensor: true });
  }

  crash() {
    if (!this.ready) return;
    const t = a.now;
    this.tone(t, 'sine', 90, 30, 0.6, 0.75, { reverb: 0.3 });
    this.burst(t, 'brown', 'lowpass', 1800, 0.7, 0.5, 0.75);
    this.burst(t, 'white', 'bandpass', 2200, 1.2, 0.3, 0.35, { reverb: 0.4 });
  }

  // One tick of the dosimeter: a dry click, a little random in pitch and side
  geigerClick() {
    if (!this.ready) return;
    const t = a.now;
    this.burst(t, 'white', 'highpass', 3200 + Math.random() * 2500, 0.8, 0.012, 0.09, { reverb: 0, pan: (Math.random() - 0.5) * 0.4 });
  }

  // Space weather alert: three rising chirps over a low hum
  radiationAlarm() {
    if (!this.ready) return;
    const t = a.now;
    [0, 0.28, 0.56].forEach((d) => this.tone(t + d, 'square', 880, 1320, 0.18, 0.05, { reverb: 0.3, attack: 0.01 }));
    this.tone(t, 'sawtooth', 110, 104, 0.9, 0.06, { reverb: 0.4, attack: 0.05 });
  }
}

export const sfx = new SFX();
