import * as THREE from 'three';
import { buildAstronaut } from './astronaut';
import { controls } from './controls';
import { sfx } from './sfx';
import { pilotSettings } from './spaceship';
import { INTERIOR_SCALE, FLOOR_Y, HATCH, LOCK, SEATED_EYE } from './shipInterior';

// Out through the floor hatch of the cargo bay: a spacewalk with a jetpack while the ship holds its position.
// The astronaut lives in the ship's own frame (metres, -Z forward), so wherever the ship sits in the true solar
// system, it stays put beside you. No air to run out of, no tether: the jetpack never runs dry (no survival here),
// and H brings you home if you lose the ship. WASD push, Space / Ctrl up and down, Q / E roll, Shift pushes harder,
// X brakes to a stop, V switches between the view through the visor (the default) and over the shoulder, F at the
// hatch climbs in. The suit itself is in astronaut.js.

const S = INTERIOR_SCALE;          // world units per metre
const THRUST = 0.9;                // m/s², about what a real jetpack (the MMU) manages
const BOOST = 3.2;
const ROLL_RATE = 1.3;             // rad/s
const LOOK_SENS = 0.0021;
const REACH = 2.6;                 // m: close enough to the outer hatch to climb back in
const BELOW = 1.4;                 // m under the hull where you float out, and where H brings you back to
const HOME_SPEED = 6;              // m/s at most on the way back
const FADE = 0.45;                 // s to black and back while the hatch cycles
const PUFFS = 170;
// On the ground of the Moon or Mars (landing.js): walking and hopping in a sixth or a third of Earth's pull
const FEET = 1.23;                 // m from the middle of the body down to the soles
const WALK = 1.4, LOPE = 3.0;      // m/s; running on the Moon is a bounding lope
const HOP = 2.2;                   // m/s up: a hop of one and a half metres
// The boost pack on the ground: tap Space to hop, hold it (or press again in the air) and the pack pushes. It carries
// the weight and lifts a little more, the same everywhere; how high and how long that throws you is up to the
// gravity: some 20 m on the Moon, 9 on Mars, 5 on the Earth. A burst is short and comes back by itself.
const PACK_LIFT = 3.4;             // m/s² over the weight
const PACK_PUSH = 5.5;             // m/s² to the side while it burns
const PACK_SPEED = 7.5, PACK_FAST = 11;    // m/s along the ground, at most (Shift: fast)
const PACK_S = 1.5;                // s of push
const PACK_DELAY = 0.16;           // s Space is held before the pack fires after a hop
const PACK_BACK = 1.6, PACK_BACK_AIR = 0.16;   // how fast it comes back on the ground, and in the air
const AIR_STEER = 1.5;             // m/s²: what legs and small nozzles do in the air
const SOFT = 2.6;                  // m/s: the pack breaks a fall down to this by itself
// The floor lock behind the pilot seat (landed only): out of the seat, down on the lift, onto the ground, without a cut
const LIFT_SPEED = 1.1;            // m/s
const EYE_UP = 1.68;               // m: the eyes over the deck when standing (as in onFoot.js)
const BLEND = 0.45;                // s to ease the eyes from the walker's to the suit's, or back
const LOCK_LOOK = 0.9;             // rad: how far the mouse may turn the head while the lock cycles
const SHAFT_FOOT = LOCK.low - 0.12;    // the shaft's lower end, where the ship's outside begins

function smooth(t) {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
}

function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _a = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _inv = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

function fmt(x, d = 1) {
  return x.toFixed(d).replace('.', ',');
}

function fmtDist(m) {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${fmt(m / 1000, m < 10000 ? 2 : 1)} km`;
}

// A soft round puff
function puffSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

// The outer side of the floor hatch on the hull: a dark ring, the lid, a green lamp to find it by
function buildOuterHatch() {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.05, 10, 32), new THREE.MeshStandardMaterial({ color: 0x2e3032, roughness: 0.5, metalness: 0.5 }));
  ring.rotation.x = Math.PI / 2;
  g.add(ring);
  const lid = new THREE.Mesh(new THREE.CircleGeometry(0.5, 32), new THREE.MeshStandardMaterial({ color: 0x55595d, roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide }));
  lid.rotation.x = Math.PI / 2;
  lid.position.y = -0.005;
  g.add(lid);
  const stripe = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.44, 32), new THREE.MeshStandardMaterial({ color: 0xc07a24, roughness: 0.6, side: THREE.DoubleSide }));
  stripe.rotation.x = Math.PI / 2;
  stripe.position.y = -0.01;
  g.add(stripe);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: 0x40ff80 }));
  lamp.position.set(0.62, -0.03, 0);
  g.add(lamp);
  g.userData.lamp = lamp;
  g.scale.setScalar(S);
  g.visible = false;
  return g;
}

// Outside, under the bridge: the floor lock's shaft below the belly (the hull hides the rest) with its cover far up
// inside, and the lift plate on two cables. Built in metres around the lock's centre; y as in the ship.
function buildLift() {
  const g = new THREE.Group();
  const hull = new THREE.MeshStandardMaterial({ color: 0x9a9ea2, roughness: 0.55, metalness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 0.8, metalness: 0.2 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xc07a24, roughness: 0.6 });
  const { h } = LOCK;
  const y0 = SHAFT_FOOT, y1 = FLOOR_Y - 0.1, t = 0.06;
  const box = (mat, w, hh, d, x, y, z, parent = g) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  box(hull, t, y1 - y0, 2 * h + 2 * t, -h - t / 2, (y0 + y1) / 2, 0);
  box(hull, t, y1 - y0, 2 * h + 2 * t, h + t / 2, (y0 + y1) / 2, 0);
  box(hull, 2 * h, y1 - y0, t, 0, (y0 + y1) / 2, -h - t / 2);
  box(hull, 2 * h, y1 - y0, t, 0, (y0 + y1) / 2, h + t / 2);
  box(dark, 2 * h, 0.06, 2 * h, 0, y1 - 0.03, 0);
  [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(([sx, sz]) => {
    box(trim, sx ? 0.03 : 2 * h + 2 * t + 0.02, 0.12, sx ? 2 * h + 2 * t + 0.02 : 0.03, sx * (h + t), y0 + 0.06, sz * (h + t));
  });
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: 0x40ff80 }));
  lamp.position.set(h + t + 0.06, y0 + 0.08, 0);
  g.add(lamp);
  const plate = new THREE.Group();
  box(hull, 2 * h - 0.02, 0.1, 2 * h - 0.02, 0, -0.05, 0, plate);
  [[-1, 0], [1, 0], [0, -1], [0, 1]].forEach(([sx, sz]) => {
    box(trim, sx ? 0.05 : 2 * h - 0.04, 0.008, sx ? 2 * h - 0.04 : 0.05, sx * (h - 0.05), 0.004, sz * (h - 0.05), plate);
  });
  g.add(plate);
  const cables = [-1, 1].map((s) => {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6), dark);
    c.position.set(s * (h - 0.08), 0, s * (h - 0.08));
    g.add(c);
    return c;
  });
  g.userData = { plate, cables, lamp };
  g.scale.setScalar(S);
  g.visible = false;
  return g;
}

export class Eva {
  constructor(game, onFoot) {
    this.game = game;
    this.onFoot = onFoot;
    this.active = false;          // outside (or on the way out / in)
    this.step = null;             // 'out' | 'space' | 'in'
    this.t = 0;
    this.pos = new THREE.Vector3();   // ship metres
    this.vel = new THREE.Vector3();   // m/s in the ship's frame
    this.quat = new THREE.Quaternion();
    this.home = false;
    this.pack = 1;                     // what the boost pack has left, 0..1
    this.packAcc = new THREE.Vector3();
    this.wantDir = new THREE.Vector3();
    this.held = 0;
    this.jetTimer = 0;
    this.jumpWas = this.burning = this.braking = this.flying = this.onHull = false;
    this.hullY = -Infinity;
    this.surface = false;              // on the Moon's ground instead of floating
    this.yaw = 0;
    this.pitch = 0;
    this.fade = 0;
    this.fadeTarget = 0;
    this.thrusting = false;
    this.outer = new THREE.Vector3(0, FLOOR_Y - 0.6, HATCH.z);  // the hatch on the hull, found by a ray at the start

    this.suit = buildAstronaut();
    this.model = this.suit.group;
    this.model.scale.setScalar(S);
    this.firstPerson = true;          // through the visor, unless V asks for the view from behind
    this.model.visible = false;
    game.scene.add(this.model);
    this.hatchMesh = buildOuterHatch();
    game.scene.add(this.hatchMesh);
    this.liftMesh = buildLift();
    game.scene.add(this.liftMesh);
    this.via = 'hatch';              // out through the cargo bay's floor hatch, or 'lock': the floor lock's lift
    this.lk = null;                  // the floor lock's cycle while it runs
    this.liftY = FLOOR_Y;            // the lift plate's top, metres in the ship
    this.ray = new THREE.Raycaster();
    this.ray.camera = game.camera;   // the ship's nav lights are sprites, which need it

    // Jetpack puffs: cold gas, gone in a moment
    this.puffs = Array.from({ length: PUFFS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 }));
    this.puffGeo = new THREE.BufferGeometry();
    this.puffGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3));
    this.puffGeo.setDrawRange(0, 0);
    this.puffPoints = new THREE.Points(this.puffGeo, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 0.012, transparent: true, opacity: 0.45, depthWrite: false, sizeAttenuation: true, map: puffSprite() }));
    this.puffPoints.frustumCulled = false;
    this.puffPoints.visible = false;
    game.scene.add(this.puffPoints);
    this.puffTimer = 0;

    this.buildHud();
    controls.onPress('evacam', () => { if (this.step === 'space') this.firstPerson = !this.firstPerson; });
    controls.onPress('evahome', () => {
      if (this.step !== 'space' || this.surface) return;
      this.home = !this.home;
      this.game.hud.toast(this.home ? 'Jetpack fliegt dich zur Luke zurück' : 'Rückflug aus', 'info');
    });
  }

  buildHud() {
    const hud = document.createElement('div');
    hud.id = 'eva-hud';
    hud.className = 'eva-hud';
    hud.innerHTML = `
      <div class="eva-visor"></div>
      <div class="walk-dot"></div>
      <div class="walk-room">EVA · JETPACK</div>
      <div class="eva-info" id="eva-info"></div>
      <div class="eva-mark" id="eva-mark">LUKE</div>
      <div class="walk-prompt hidden" id="eva-prompt"></div>
      <div class="eva-pack" id="eva-pack"><i></i></div>
      <div class="walk-hint" id="eva-hint">WASD schieben · Leertaste / Strg hoch, runter · Q / E rollen · Shift stark · X bremsen · H zurück · V Ansicht · F an der Luke: einsteigen</div>`;
    document.getElementById('hud').appendChild(hud);
    this.hud = hud;
    this.infoEl = hud.querySelector('#eva-info');
    this.packEl = hud.querySelector('#eva-pack');
    this.markEl = hud.querySelector('#eva-mark');
    this.promptEl = hud.querySelector('#eva-prompt');
    this.hintEl = hud.querySelector('#eva-hint');
    const fade = document.createElement('div');
    fade.className = 'eva-fade';
    document.body.appendChild(fade);
    this.fadeEl = fade;
  }

  // Why the hatch stays shut, or null
  blockedReason() {
    const g = this.game;
    if (!g.real) return 'Bodenluke verriegelt: Aussteigen geht nur im Realmodus.';
    if (g.real.goto) return 'Nicht während des Flugs zum Ziel.';
    const ld = g.real.lander;
    if (ld && ld.active && ld.state !== 'landed') return 'Nicht während der Landung.';
    if (this.onFoot.alertKind && this.onFoot.alertKind !== 'heat') return 'Jetzt aussteigen? Draußen ist Alarm!';
    return null;
  }

  // At the hatch in the cargo bay: the lid opens, you drop out under the ship
  start() {
    const reason = this.blockedReason();
    if (reason) {
      sfx.denied();
      this.game.hud.toast(reason, 'warn');
      return;
    }
    this.park();
    this.findOuterHatch();
    this.active = true;
    this.step = 'out';
    this.t = 0;
    this.fadeTarget = 1;
    this.onFoot.phase = 'eva';
    this.onFoot.promptEl.classList.add('hidden');
    sfx.door();
  }

  // The ship holds still where it is while nobody is aboard
  park() {
    const ship = this.game.ship;
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.boosting = false;
    ship.rotationSpeed.pitch = ship.rotationSpeed.yaw = ship.rotationSpeed.roll = 0;
    if (ship.autopilotActive && ship.toggleAutopilot) ship.toggleAutopilot();
  }

  // Where the hull's underside is below the hatch: a ray up from far beneath the ship
  findOuterHatch() {
    const ship = this.game.ship;
    ship.mesh.updateMatrixWorld(true);
    _v.set(HATCH.x, -60, HATCH.z).multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
    _w.copy(Y).applyQuaternion(ship.quaternion);
    this.ray.set(_v, _w);
    this.ray.far = 70 * S;
    const hit = this.hullHits()[0];
    if (hit) {
      _inv.copy(ship.quaternion).invert();
      _a.copy(hit.point).sub(ship.position).applyQuaternion(_inv).divideScalar(S);
      this.outer.set(HATCH.x, Math.min(_a.y, FLOOR_Y - 0.2), HATCH.z);
    }
  }

  // The hull's solid surfaces along the current ray (not the glow of the engines or the lights)
  hullHits() {
    return this.ray.intersectObject(this.game.ship.mesh, true).filter((h) => {
      const m = h.object.material;
      return h.object.isMesh && m && !m.transparent && m.blending !== THREE.AdditiveBlending;
    });
  }

  // Out in space: placed under the hatch, drifting gently away from the hull
  enterSpace() {
    const g = this.game;
    this.step = 'space';
    this.via = 'hatch';
    const ld = g.real && g.real.lander;
    this.surface = !!(ld && ld.state === 'landed');
    if (this.surface) {
      // Down the ladder onto the ground under the hatch
      this.pos.set(this.outer.x, ld.groundUnderShip(this.outer.x, this.outer.z) + FEET, this.outer.z);
      this.vel.set(0, 0, 0);
      this.yaw = 0;
      this.pitch = -0.12;
      this.puffPoints.material.color.setHex(ld.dustColor);
      this.puffPoints.material.size = 0.022;
    } else {
      this.pos.copy(this.outer).add(_v.set(0, -BELOW, 0));
      this.vel.set(0, -0.25, 0);
      this.puffPoints.material.color.setHex(0xdfe8ff);
      this.puffPoints.material.size = 0.026;
    }
    // Facing forward along the ship, head towards its belly
    this.quat.identity();
    this.home = false;
    this.speedOver = 0;
    this.onFoot.interior.group.visible = false;
    g.ship.mesh.visible = true;
    this.model.visible = true;
    this.hatchMesh.visible = true;
    this.puffPoints.visible = true;
    this.puffs.forEach((p) => { p.life = 0; });
    document.body.classList.add('eva');
    this.hintEl.classList.remove('faded');
    this.hintTimer = 12;
    this.fadeTarget = 0;
    this.hud.querySelector('.walk-room').textContent = this.surface ? `EVA · ${g.real.lander.surfaceTitle}` : 'EVA · JETPACK';
    this.hintEl.textContent = this.surface
      ? 'WASD gehen · Shift laufen · Leertaste hüpfen, halten: Boost-Pack · V Ansicht · F unter der Luke: einsteigen'
      : 'WASD schieben · Leertaste / Strg hoch, runter · Q / E rollen · Shift stark · X bremsen · H zurück · V Ansicht · F an der Luke: einsteigen';
    g.hud.toast(this.surface ? g.real.lander.standText : 'Draußen. Das Schiff hält seine Position.', 'info');
  }

  // Back in through the hatch
  climbIn() {
    if (this.step !== 'space') return;
    this.step = 'in';
    this.t = 0;
    this.fadeTarget = 1;
    this.home = false;
    sfx.door();
  }

  finishIn() {
    const of = this.onFoot;
    this.active = false;
    this.step = null;
    this.model.visible = false;
    this.hatchMesh.visible = false;
    this.puffPoints.visible = false;
    document.body.classList.remove('eva', 'eva-fp');
    of.interior.group.visible = true;
    of.phase = 'walking';
    of.pos.set(HATCH.x, FLOOR_Y, HATCH.z - 1.0);
    of.vel.set(0, 0, 0);
    of.jumpY = of.vy = 0;
    of.yaw = 0;
    of.pitch = -0.1;
    of.eye.set(of.pos.x, FLOOR_Y + 1.68, of.pos.z);
    this.fadeTarget = 0;
    sfx.harness(false);
  }

  // Something calls the pilot back at once (the ship destroyed, docking): no walk back
  abort() {
    if (!this.active) return;
    this.active = false;
    this.step = null;
    this.resetLock();
    this.model.visible = false;
    this.hatchMesh.visible = false;
    this.puffPoints.visible = false;
    this.fadeTarget = 0;
    document.body.classList.remove('eva', 'eva-fp');
  }

  use() {
    if (this.step !== 'space') return;
    if (this.via === 'lock') {
      if (this.nearLift()) this.lockIn();
    } else if (this.nearHatch()) this.climbIn();
  }

  nearHatch() {
    if (this.via === 'lock') return this.nearLift();
    return this.pos.distanceTo(this.outer) < REACH;
  }

  // Standing on (or right beside) the lift plate on the ground
  nearLift() {
    return this.surface && Math.hypot(this.pos.x - LOCK.x, this.pos.z - LOCK.z) < 1.1 && this.pos.y - FEET - this.liftY < 0.6;
  }

  // Every frame, out of the seat: the fade, and while outside everything else
  updateFade(dt) {
    const k = Math.min(1, dt / FADE);
    this.fade += Math.sign(this.fadeTarget - this.fade) * Math.min(Math.abs(this.fadeTarget - this.fade), k);
    this.fadeEl.style.opacity = this.fade.toFixed(3);
    this.fadeEl.style.display = this.fade > 0.001 ? 'block' : 'none';
  }

  update(dt) {
    const g = this.game;
    const ship = g.ship;
    this.dt = dt;
    this.park();
    if (this.step === 'lockOut' || this.step === 'lockIn') {
      this.updateLock(dt);
      return;
    }
    if (this.step === 'out') {
      // Still inside while the lid opens: the walker's view, going dark
      this.onFoot.placeCamera();
      this.onFoot.interior.update(dt, ship, g.solarSystem, this.onFoot.eye, this.onFoot.interiorState(false));
      this.t += dt;
      if (this.fade >= 0.999) this.enterSpace();
      return;
    }
    if (this.step === 'in') {
      this.t += dt;
      this.fly(dt, true);
      this.placeCamera();
      if (this.fade >= 0.999) this.finishIn();
      return;
    }
    this.fly(dt, false);
    this.placeCamera();
    this.updateHud(dt);
  }

  fly(dt, still) {
    if (this.surface && !still) {
      this.walkMoon(dt);
      return;
    }
    const w = controls.walk;
    const look = controls.look;
    // Mouse turns the astronaut: yaw about the body's up, pitch about its right; Q / E roll
    if (!still) {
      const sens = LOOK_SENS * pilotSettings.sensitivity;
      this.quat.multiply(_q.setFromAxisAngle(Y, -look.x * sens));
      this.quat.multiply(_q.setFromAxisAngle(X, -look.y * sens * (pilotSettings.invertY ? -1 : 1)));
      const roll = (w.rollL ? 1 : 0) - (w.rollR ? 1 : 0);
      if (roll) this.quat.multiply(_q.setFromAxisAngle(Z, roll * ROLL_RATE * dt));
      this.quat.normalize();
    }
    look.x = look.y = 0;

    // Thrust in the body's axes
    _a.set(0, 0, 0);
    if (!still) {
      _v.set((w.right ? 1 : 0) - (w.left ? 1 : 0), (w.jump ? 1 : 0) - (w.down ? 1 : 0), (w.back ? 1 : 0) - (w.fwd ? 1 : 0));
      if (_v.lengthSq() > 0) {
        this.home = false;
        _v.normalize().multiplyScalar(w.run ? BOOST : THRUST).applyQuaternion(this.quat);
        _a.copy(_v);
      }
      if (w.brake) {
        this.home = false;
        const sp = this.vel.length();
        if (sp > 1e-4) _a.copy(this.vel).multiplyScalar(-Math.min(BOOST, sp / dt) / sp);
      } else if (this.home) {
        // Towards the spot under the hatch, slowing on the way in
        _w.copy(this.outer).add(_v.set(0, -BELOW, 0)).sub(this.pos);
        const d = _w.length();
        if (d < 0.6 && this.vel.length() < 0.3) {
          this.home = false;
          this.game.hud.toast('An der Luke: F zum Einsteigen', 'info');
        }
        const want = _w.multiplyScalar(Math.min(HOME_SPEED, d * 0.6) / Math.max(d, 1e-6));
        _v.copy(want).sub(this.vel);
        const need = _v.length();
        if (need > 1e-4) _a.copy(_v).multiplyScalar(Math.min(BOOST, need / Math.max(dt, 1e-3)) / need);
      }
    } else {
      // Climbing in: drawn the last bit to the hatch
      _w.copy(this.outer).add(_v.set(0, -0.6, 0)).sub(this.pos);
      this.vel.copy(_w).multiplyScalar(2.5);
    }
    this.thrusting = _a.lengthSq() > 1e-6;
    this.vel.addScaledVector(_a, dt);

    // The hull is solid: a ray along the move, bounce softly off what it meets
    const step = this.vel.length() * dt;
    if (step > 1e-6 && !still) {
      const ship = this.game.ship;
      _v.copy(this.pos).multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
      _w.copy(this.vel).normalize().applyQuaternion(ship.quaternion);
      this.ray.set(_v, _w);
      this.ray.far = (step + 0.45) * S;
      const hit = this.hullHits()[0];
      if (hit && hit.face) {
        const n = _w.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).applyQuaternion(_inv.copy(ship.quaternion).invert());
        if (n.dot(this.vel) > 0) n.negate();
        const into = this.vel.dot(n);
        this.vel.addScaledVector(n, -1.3 * into);
        if (-into > 0.8) sfx.footstep(false, false);
      }
    }
    this.pos.addScaledVector(this.vel, dt);
    this.updatePuffs(dt, _a);
  }

  // On the ground: walk where you look, hop, land in a little cloud of dust that falls straight back
  // What one can stand on at a place: the ground, the lift plate, a roof or the ship's back, if the feet are above it
  footing(x, z) {
    const ld = this.game.real.lander;
    let y = ld.groundUnderShip(x, z);
    if (this.via === 'lock' && Math.abs(x - LOCK.x) < LOCK.h && Math.abs(z - LOCK.z) < LOCK.h) y = Math.max(y, this.liftY);
    const feet = this.pos.y - FEET;
    const roof = ld.roofUnderShip(x, z);
    if (roof > y && feet > roof - 0.6) y = roof;
    if (this.hullY > y && feet > this.hullY - 0.6) y = this.hullY;
    return y;
  }

  // The ship's hull near by: its top under the feet, and nothing goes through it
  touchHull(dt) {
    this.hullY = -Infinity;
    const ship = this.game.ship;
    if (Math.hypot(this.pos.x, this.pos.z) > 22 || (this.vel.y <= 0.5 && !this.air)) {
      // walking under it or away from it; but someone standing on its back stays there
      if (!this.onHull) return;
    }
    const cast = (dir, far, from = 0) => {
      _v.copy(this.pos);
      _v.y += from;
      _v.multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
      this.ray.set(_v, _a.copy(dir).applyQuaternion(ship.quaternion));
      this.ray.far = far * S;
      return this.hullHits()[0];
    };
    const down = cast(_w.set(0, -1, 0), 14);
    if (down) this.hullY = this.pos.y - down.distance / S;
    const sp = this.vel.length();
    if (sp < 0.05) return;
    const hit = cast(_w.copy(this.vel).divideScalar(sp), sp * dt + 0.5, 0.2);
    if (!hit || !hit.face) return;
    const n = _w.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).applyQuaternion(_inv.copy(ship.quaternion).invert());
    if (n.dot(this.vel) > 0) n.negate();
    if (n.y > 0.6) return;                 // the top: landed on, not bounced off
    const into = this.vel.dot(n);
    this.vel.addScaledVector(n, -1.1 * into);
    if (-into > 1.5) sfx.footstep(true, false);
  }

  // The pack in the air. want: where the walker leans (length 0..1). Returns the push (m/s², for the puffs) or null
  boostPack(dt, want, onGround, g) {
    const w = controls.walk;
    const press = w.jump && !this.jumpWas;
    this.jumpWas = w.jump;
    if (onGround) {
      this.pack = Math.min(1, this.pack + (dt * PACK_BACK) / PACK_S);
      this.burning = false;
      this.held = 0;
      return null;
    }
    this.held = w.jump ? this.held + dt : 0;
    if (press && !onGround) this.held = PACK_DELAY;          // again in the air: at once
    const was = this.burning;
    this.burning = this.held >= PACK_DELAY && this.pack > (was ? 0 : 0.08);
    const acc = this.packAcc.set(0, 0, 0);
    if (this.burning) {
      this.pack = Math.max(0, this.pack - dt / PACK_S);
      // a kick at the start: a fall is caught, a rise goes on
      if (!was) {
        this.vel.y = Math.max(this.vel.y, Math.min(this.vel.y + 2.2, 0.8));
        sfx.packKick();
      }
      const top = w.run ? PACK_FAST : PACK_SPEED;
      acc.copy(want).multiplyScalar(PACK_PUSH);
      acc.y = g + PACK_LIFT;
      const flat = Math.hypot(this.vel.x, this.vel.z);
      this.vel.addScaledVector(acc, dt);
      const now = Math.hypot(this.vel.x, this.vel.z), max = Math.max(top, flat);
      if (now > max) { this.vel.x *= max / now; this.vel.z *= max / now; }
      return acc;
    }
    this.pack = Math.min(1, this.pack + (dt * PACK_BACK_AIR) / PACK_S);
    // Falling hard: just before the ground the pack breaks the fall
    const h = this.pos.y - FEET - this.footing(this.pos.x, this.pos.z);
    if (this.vel.y < -SOFT - 0.6 && h > 0) {
      const need = (this.vel.y * this.vel.y - SOFT * SOFT) / (2 * Math.max(h, 0.05));
      if (this.braking || need > 9) {
        this.braking = true;
        acc.y = Math.min(g + need, g + 60);
        this.vel.y = Math.min(this.vel.y + acc.y * dt, -SOFT * 0.8);
        return acc;
      }
    } else this.braking = false;
    return null;
  }

  walkMoon(dt) {
    const ld = this.game.real.lander;
    const w = controls.walk;
    const look = controls.look;
    const sens = LOOK_SENS * pilotSettings.sensitivity;
    this.yaw -= look.x * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * sens * (pilotSettings.invertY ? -1 : 1), this.firstPerson ? -0.85 : -1.25, 1.0);
    look.x = look.y = 0;
    this.quat.setFromAxisAngle(Y, this.yaw);
    this.touchHull(dt);
    const ground = (x, z) => this.footing(x, z) + FEET;
    const onGround = this.pos.y <= ground(this.pos.x, this.pos.z) + 0.03 && this.vel.y <= 1.2;
    const fwd = (w.fwd ? 1 : 0) - (w.back ? 1 : 0);
    const side = (w.right ? 1 : 0) - (w.left ? 1 : 0);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    _w.set(-sin * fwd + cos * side, 0, -cos * fwd - sin * side);
    if (_w.lengthSq() > 1) _w.normalize();
    const moving = _w.lengthSq() > 0;
    const want = this.wantDir.copy(_w);
    const jump = w.jump && !this.jumpWas;
    const push = this.boostPack(dt, want, onGround, ld.gravity);
    _w.multiplyScalar(w.run ? LOPE : WALK);
    // Little grip on loose dust: speed comes and goes softly. Between the hops of a stride the legs still steer a
    // little (not quite physics, but a lope you can play). Thrown by the pack, the swing carries on; steering bends it
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (onGround || (!this.flying && speed < LOPE * 1.1)) {
      const grip = 1 - Math.exp(-dt * (onGround ? (speed > LOPE * 1.2 ? 2.6 : 5) : 1.6));
      this.vel.x += (_w.x - this.vel.x) * grip;
      this.vel.z += (_w.z - this.vel.z) * grip;
    } else if (moving && !push) {
      this.vel.addScaledVector(want, AIR_STEER * dt);
      const now = Math.hypot(this.vel.x, this.vel.z), max = Math.max(LOPE, speed);
      if (now > max) { this.vel.x *= max / now; this.vel.z *= max / now; }
    }
    if (onGround) {
      if (jump) this.vel.y = Math.max(HOP, 0.5 * ld.gravity * 0.62);
      else if (moving && w.run) this.vel.y = 1.0;    // the lope: every stride a small hop
      else if (moving) this.vel.y = 0.35;
      else this.vel.y = 0;
    } else {
      this.vel.y -= ld.gravity * dt;
    }
    this.thrusting = !!push;
    // walls of houses (Earth): along them, not through
    const feet = this.pos.y - FEET;
    const wall = (x, z) => ld.roofUnderShip(x, z) > Math.max(feet + 0.5, ld.groundUnderShip(x, z) + 1.2);
    if (!wall(this.pos.x, this.pos.z)) {
      if (wall(this.pos.x + this.vel.x * dt, this.pos.z)) this.vel.x = 0;
      if (wall(this.pos.x, this.pos.z + this.vel.z * dt)) this.vel.z = 0;
    }
    this.pos.addScaledVector(this.vel, dt);
    const g = ground(this.pos.x, this.pos.z);
    if (this.pos.y < g) {
      if (this.vel.y < -0.4) {
        this.suit.land(Math.min(1, (-this.vel.y - 0.4) / 2.2));
        this.kickDust(Math.min(14, 3 + Math.hypot(this.vel.x, this.vel.z) * 3 + -this.vel.y * 2));
        if (this.vel.y < -1.6) sfx.footstep(true, false);
      }
      this.pos.y = g;
      this.vel.y = 0;
    }
    // Not into the ship's legs, nor through the boulders (unless hopping over them)
    const shove = (lx, lz, r) => {
      const dx = this.pos.x - lx, dz = this.pos.z - lz;
      const d = Math.hypot(dx, dz);
      if (d < r && d > 1e-4) {
        this.pos.x = lx + (dx / d) * r;
        this.pos.z = lz + (dz / d) * r;
      }
    };
    [[-2.6, -3.2], [2.6, -3.2], [-2.6, 6], [2.6, 6]].forEach(([lx, lz]) => { if (this.pos.y - FEET < -1) shove(lx, lz, 0.75); });
    // the rocks are placed in the ground's frame: the ship stands over its origin
    const above = this.pos.y - FEET - ld.groundUnderShip(this.pos.x, this.pos.z);
    (ld.rockList || []).forEach(([rx, rz, rs]) => {
      if (Math.abs(rx - this.pos.x) > rs + 0.4 || Math.abs(rz - this.pos.z) > rs + 0.4) return;
      if (above < rs * 0.8) shove(rx, rz, rs + 0.3);
    });
    const high = this.pos.y - ground(this.pos.x, this.pos.z);
    this.air = high > 0.05;
    this.onHull = !this.air && this.hullY > ld.groundUnderShip(this.pos.x, this.pos.z) + 0.5;
    // off on the pack: the legs hang still until the next landing
    this.flying = this.air && (this.flying || !!push);
    this.jetSound(dt, push ? 1 : 0);
    // the jet blows the dust away under it
    if (push && high < 4 && Math.random() < dt * 40) this.kickDust(2);
    this.updatePuffs(dt, push);
  }

  jetSound(dt, level) {
    this.jetTimer = Math.max(0, this.jetTimer - dt);
    if (!level || this.jetTimer > 0) return;
    this.jetTimer = 0.09;
    sfx.packJet();
  }

  // Dust from the boots: grains on clean parabolas, no air to hold them up
  kickDust(n) {
    for (let i = 0; i < n; i++) {
      const p = this.puffs.find((x) => x.life <= 0);
      if (!p) return;
      const a = Math.random() * Math.PI * 2, s = 0.4 + Math.random() * 1.2;
      p.p.set(this.pos.x + Math.cos(a) * 0.15, this.pos.y - FEET + 0.05, this.pos.z + Math.sin(a) * 0.15);
      p.v.set(Math.cos(a) * s + this.vel.x * 0.4, 0.6 + Math.random() * 1.4, Math.sin(a) * s + this.vel.z * 0.4);
      p.life = 2.5;
      p.ground = true;
    }
  }

  placeCamera() {
    const g = this.game;
    const ship = g.ship;
    const cam = g.camera;
    // The model, in the world
    _v.copy(this.pos).multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
    this.model.position.copy(_v);
    this.model.quaternion.copy(ship.quaternion).multiply(this.quat);
    // The hatch on the hull, its lamp blinking
    this.hatchMesh.position.copy(this.outer).multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
    this.hatchMesh.quaternion.copy(ship.quaternion);
    this.hatchMesh.userData.lamp.visible = Math.floor(performance.now() / 600) % 2 === 0;
    if (this.via === 'lock' || this.lk) this.placeLift();

    const fp = (this.firstPerson && this.step === 'space') || this.step === 'lockOut' || this.step === 'lockIn';
    this.model.visible = true;
    this.suit.setFirstPerson(fp);
    // the suit's limbs: walking, loping, hopping on the Moon, or hanging in weightlessness
    const dt = Math.min(0.05, this.dt || 1 / 60);
    if (this.surface) {
      this.suit.animate({ mode: 'ground', speed: this.flying ? 0 : Math.hypot(this.vel.x, this.vel.z), air: !!this.air, run: !!controls.walk.run && !this.flying, dt });
    } else {
      this.suit.animate({ mode: 'float', dt });
    }
    // the ground's own shade (a crater wall, a hill) where you stand
    this.suit.ground.value = this.surface ? g.real.lander.shadeAt(this.pos.x, this.pos.z) : 1;
    this.model.updateMatrixWorld(true);
    if (this.surface) {
      _q.setFromAxisAngle(X, this.pitch);
      _q2.copy(this.quat).multiply(_q);
      document.body.classList.toggle('eva-fp', fp);
      if (fp) {
        // the eyes ride with the body: every stride and landing is felt
        this.suit.eye(_a);
        cam.position.copy(_a);
        cam.quaternion.copy(ship.quaternion).multiply(_q2);
        cam.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
        ship.mesh.visible = true;
        return;
      }
      _w.set(0, 0.55, 3.8).applyQuaternion(_q2);
      _w.y += 0.35;
      _a.copy(this.pos).add(_w);
      // never under the ground
      const ld = g.real.lander;
      const floor = this.footing(_a.x, _a.z) + 0.35;
      if (_a.y < floor) _a.y = floor;
      cam.position.copy(_a).multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
      cam.quaternion.copy(ship.quaternion).multiply(_q2);
      cam.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
      ship.mesh.visible = true;
      return;
    }
    document.body.classList.toggle('eva-fp', fp);
    if (fp) {
      this.suit.eye(cam.position);
      cam.quaternion.copy(this.model.quaternion);
      cam.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
      ship.mesh.visible = true;
      return;
    }
    _w.set(0, 0.75, 3.4).applyQuaternion(this.quat).multiplyScalar(S).applyQuaternion(ship.quaternion);
    cam.position.copy(_v).add(_w);
    cam.quaternion.copy(this.model.quaternion);
    if (!fp) cam.quaternion.multiply(_q2.setFromAxisAngle(X, -0.12));
    cam.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    ship.mesh.visible = true;
  }

  // ----- the floor lock: from the seat (or the bridge) down onto the ground, and back, in one unbroken move -----

  // E in the seat once landed, or E at the lock on the bridge
  lockOut() {
    const g = this.game;
    const of = this.onFoot;
    const ld = g.real && g.real.lander;
    if (this.active) return;
    if (!ld || ld.state !== 'landed') {
      sfx.denied();
      g.hud.toast('Die Bodenschleuse öffnet nur am Boden. Für einen Weltraumspaziergang: Bodenluke im Frachtraum.', 'info');
      return;
    }
    const reason = this.blockedReason();
    if (reason) {
      sfx.denied();
      g.hud.toast(reason, 'warn');
      return;
    }
    const seated = !of.active;
    if (seated) {
      const first = of.firstTime;
      of.firstTime = false;
      of.standUp();
      of.firstTime = first;
      if (!of.active) return;
    } else if (of.phase !== 'walking') return;
    of.hintEl.classList.add('faded');
    of.promptEl.classList.add('hidden');
    this.park();
    this.active = true;
    this.step = 'lockOut';
    of.phase = 'eva';
    this.surface = true;
    this.via = 'lock';
    this.firstPerson = true;
    this.groundY = ld.groundUnderShip(LOCK.x, LOCK.z);
    this.outer.set(LOCK.x, SHAFT_FOOT, LOCK.z);
    // From the seat: up, a step to the left behind it, onto the plate; from elsewhere on the bridge straight there
    const start = seated ? SEATED_EYE.clone() : of.eye.clone();
    const end = new THREE.Vector3(LOCK.x, FLOOR_Y + EYE_UP, LOCK.z);
    const pts = seated ? [start, new THREE.Vector3(-0.62, FLOOR_Y + EYE_UP + 0.02, -3.35), end] : [start, start.clone().lerp(end, 0.5), end];
    const walk = seated ? 1.7 : THREE.MathUtils.clamp(start.distanceTo(end) / 1.3, 0.5, 2.5);
    const down1 = (FLOOR_Y - LOCK.low) / LIFT_SPEED;
    const down2 = Math.max(0.5, (LOCK.low - (this.groundY + 0.1)) / LIFT_SPEED);
    this.lk = {
      dir: 'out', i: 0, t: 0, mode: 'ship', blendT: BLEND, blend: new THREE.Vector3(), last: new THREE.Vector3(),
      curve: new THREE.CatmullRomCurve3(pts), yaw0: seated ? 0 : wrap(of.yaw), pitch0: seated ? 0 : of.pitch, seated,
      lookYaw: 0, lookPitch: 0, eye: new THREE.Vector3().copy(start), shut: 0, green: true, steps: 0,
      phases: [
        { name: 'walk', d: walk }, { name: 'wait', d: 0.35 }, { name: 'down1', d: down1 }, { name: 'shut', d: 0.6 },
        { name: 'vent', d: 1.4 }, { name: 'down2', d: down2 }, { name: 'off', d: 1.0 },
      ],
    };
    this.liftY = FLOOR_Y;
    this.lockCue('walk');
  }

  // F on the lift plate outside: up into the shaft, the air back in, up through the deck onto the bridge
  lockIn() {
    const ld = this.game.real.lander;
    this.groundY = ld.groundUnderShip(LOCK.x, LOCK.z);
    const up2 = Math.max(0.5, (LOCK.low - this.liftY) / LIFT_SPEED);
    const up1 = (FLOOR_Y - LOCK.low) / LIFT_SPEED;
    this.step = 'lockIn';
    this.vel.set(0, 0, 0);
    this.lk = {
      dir: 'in', i: 0, t: 0, mode: 'suit', blendT: BLEND, blend: new THREE.Vector3(), last: new THREE.Vector3(),
      from: this.pos.clone(), lookYaw: 0, lookPitch: 0, eye: new THREE.Vector3(), shut: 1, green: true,
      phases: [
        { name: 'step', d: 0.7 }, { name: 'up2', d: up2 }, { name: 'vent', d: 1.4 }, { name: 'open', d: 0.6 },
        { name: 'up1', d: up1 }, { name: 'off', d: 0.15 },
      ],
    };
    this.promptEl.classList.add('hidden');
    this.markEl.style.display = 'none';
    this.hintEl.classList.add('faded');
    this.lockCue('step');
  }

  // What happens as each step of the cycle begins
  lockCue(name) {
    const g = this.game;
    const L = this.lk;
    const out = L.dir === 'out';
    if (name === 'wait') {
      L.baseYaw = 0;
      L.basePitch = -0.3;
      L.lookYaw = L.lookPitch = 0;
      sfx.footstep(false, false);
      this.infoEl.textContent = 'BODENSCHLEUSE · LIFT';
    } else if (name === 'down1' || name === 'up2' || name === 'up1') {
      sfx.liftMotor(L.phases[L.i].d);
      if (name === 'up2') {
        this.infoEl.textContent = 'LIFT AUFWÄRTS';
        L.baseYaw = this.yaw;
        L.basePitch = this.pitch;
        L.lookYaw = L.lookPitch = 0;
      }
    } else if (name === 'down2') {
      sfx.liftMotor(L.phases[L.i].d);
      sfx.door();
      this.infoEl.textContent = 'SCHLEUSE OFFEN · LIFT ABWÄRTS';
      // The suit takes over the eyes: the visor, its HUD, the body below
      this.setLockMode('suit');
    } else if (name === 'shut' || name === 'open') {
      sfx.door();
    } else if (name === 'vent') {
      sfx.airlockVent(1.25);
      L.green = false;
      if (out) {
        document.body.classList.add('eva', 'eva-fp');
        this.markEl.style.display = 'none';
        this.promptEl.classList.add('hidden');
        this.hintEl.classList.add('faded');
        this.hud.querySelector('.walk-room').textContent = `EVA · ${g.real.lander.surfaceTitle}`;
        this.infoEl.textContent = 'SCHLEUSE · DRUCK WIRD ABGELASSEN';
      } else {
        L.eye.set(LOCK.x, this.liftY + EYE_UP, LOCK.z);
        this.setLockMode('ship');
        document.body.classList.remove('eva', 'eva-fp');
        this.infoEl.textContent = '';
      }
    }
  }

  setLockMode(mode) {
    const L = this.lk;
    if (L.mode === mode) return;
    L.mode = mode;
    L.blendT = 0;
    L.switched = true;   // the offset is measured once the new camera is placed
    if (mode === 'suit') {
      this.yaw = this.onFoot.yaw;
      this.pitch = this.onFoot.pitch;
      this.model.visible = true;
    } else {
      this.onFoot.yaw = this.yaw;
      this.onFoot.pitch = this.pitch;
      this.model.visible = false;
    }
    L.baseYaw = this.yaw;
    L.basePitch = this.pitch;
    L.lookYaw = L.lookPitch = 0;
  }

  updateLock(dt) {
    const g = this.game;
    const of = this.onFoot;
    const L = this.lk;
    L.t += dt;
    let ph = L.phases[L.i];
    while (L.t >= ph.d) {
      L.t -= ph.d;
      if (ph.name === 'vent') L.green = true;
      L.i++;
      if (L.i >= L.phases.length) {
        this.lockDone();
        return;
      }
      ph = L.phases[L.i];
      this.lockCue(ph.name);
    }
    const k = L.t / ph.d;
    const s = smooth(k);
    // The mouse turns the head a little while the lift runs (not while walking to the plate)
    const look = controls.look;
    const sens = LOOK_SENS * pilotSettings.sensitivity;
    if (ph.name !== 'walk' && ph.name !== 'step') {
      L.lookYaw = THREE.MathUtils.clamp(L.lookYaw - look.x * sens, -LOCK_LOOK, LOCK_LOOK);
      L.lookPitch = THREE.MathUtils.clamp(L.lookPitch - look.y * sens * (pilotSettings.invertY ? -1 : 1), -0.9, 0.7);
    }
    look.x = look.y = 0;
    const ld = g.real.lander;
    switch (ph.name) {
      case 'walk': {
        L.curve.getPointAt(s, L.eye);
        L.eye.y += Math.sin(Math.PI * s) * 0.05;
        const turn = L.seated ? 0.55 : 0;
        this.onFoot.yaw = L.yaw0 + (0 - L.yaw0) * s + turn * Math.sin(Math.PI * s);
        this.onFoot.pitch = L.pitch0 + (-0.3 - L.pitch0) * s - 0.25 * Math.sin(Math.PI * s);
        const step = Math.floor(k * (L.seated ? 3 : 2));
        if (step > L.steps) { L.steps = step; sfx.footstep(false, false); }
        break;
      }
      case 'wait':
        L.eye.set(LOCK.x, FLOOR_Y + EYE_UP, LOCK.z);
        break;
      case 'down1':
      case 'up1':
        this.liftY = ph.name === 'down1' ? FLOOR_Y + (LOCK.low - FLOOR_Y) * s : LOCK.low + (FLOOR_Y - LOCK.low) * s;
        L.eye.set(LOCK.x, this.liftY + EYE_UP, LOCK.z);
        break;
      case 'shut':
        L.shut = s;
        break;
      case 'open':
        L.shut = 1 - s;
        break;
      case 'down2':
      case 'up2': {
        const bottom = this.groundY + 0.1;
        this.liftY = ph.name === 'down2' ? LOCK.low + (bottom - LOCK.low) * s : bottom + (LOCK.low - bottom) * s;
        this.pos.set(LOCK.x, this.liftY + FEET, LOCK.z);
        break;
      }
      case 'off': {
        if (L.dir !== 'out') break;
        // a stride off the plate, out from under the ship's belly
        if (!L.offFrom) L.offFrom = this.pos.clone();
        const fx = -Math.sin(L.baseYaw), fz = -Math.cos(L.baseYaw);
        const d = 0.9 * s;
        this.pos.x = L.offFrom.x + fx * d;
        this.pos.z = L.offFrom.z + fz * d;
        const plate = Math.abs(this.pos.x - LOCK.x) < LOCK.h && Math.abs(this.pos.z - LOCK.z) < LOCK.h;
        this.pos.y = (plate ? Math.max(ld.groundUnderShip(this.pos.x, this.pos.z), this.liftY) : ld.groundUnderShip(this.pos.x, this.pos.z)) + FEET;
        this.walkSpeed = 0.9 * Math.sin(Math.PI * k) * 1.6;
        if (k > 0.3 && !L.stepped) { L.stepped = true; sfx.footstep(false, false); }
        break;
      }
      case 'step': {
        // onto the middle of the plate, wherever you stood beside it
        this.pos.x = L.from.x + (LOCK.x - L.from.x) * s;
        this.pos.z = L.from.z + (LOCK.z - L.from.z) * s;
        this.pos.y = Math.max(ld.groundUnderShip(this.pos.x, this.pos.z), this.liftY) + FEET;
        this.pitch += (-0.15 - this.pitch) * Math.min(1, dt * 3);
        if (k > 0.5 && !L.stepped) { L.stepped = true; sfx.footstep(false, false); }
        break;
      }
      default:
        break;
    }
    // Where the head points: a base that the cycle moves, plus what the mouse adds
    if (ph.name === 'down1') L.basePitch = -0.3 + 0.25 * s;
    // riding down out of the belly the eyes go to the ground coming up, stepping off they come up to the horizon
    if (ph.name === 'down2') L.basePitch = -0.05 - 0.5 * smooth(k * 2.5);
    if (ph.name === 'off' && L.dir === 'out') L.basePitch = -0.55 + 0.45 * s;
    if (ph.name !== 'walk' && ph.name !== 'step') {
      if (L.mode === 'ship') {
        of.yaw = L.baseYaw + L.lookYaw;
        of.pitch = L.basePitch + L.lookPitch;
      } else {
        this.yaw = L.baseYaw + L.lookYaw;
        this.pitch = THREE.MathUtils.clamp(L.basePitch + L.lookPitch, -0.85, 1.0);
      }
    }
    this.placeLockCamera(dt);
  }

  // The eyes: the walker's in the ship, or the suit's; eased across the switch, the ship and its inside swapped
  // where the shaft meets the outside
  placeLockCamera(dt) {
    const g = this.game;
    const of = this.onFoot;
    const ship = g.ship;
    const cam = g.camera;
    const L = this.lk;
    const it = of.interior;
    it.setLock(this.liftY, L.shut, L.green);
    if (L.mode === 'ship') {
      of.eye.copy(L.eye);
      of.placeCamera();
      this.model.visible = false;
    } else {
      this.vel.set(0, 0, this.walkSpeed || 0);
      this.walkSpeed = 0;
      this.air = false;
      this.quat.setFromAxisAngle(Y, this.yaw);
      this.placeCamera();
    }
    // The camera in the ship's metres
    _inv.copy(ship.quaternion).invert();
    _a.copy(cam.position).sub(ship.position).applyQuaternion(_inv).divideScalar(S);
    if (L.switched) {
      L.switched = false;
      L.blend.copy(L.last).sub(_a);
      if (L.blend.length() > 1.5) L.blend.set(0, 0, 0);
    }
    if (L.blendT < BLEND) {
      L.blendT += dt;
      const w = 1 - smooth(L.blendT / BLEND);
      _a.addScaledVector(L.blend, w);
      _w.copy(L.blend).multiplyScalar(w * S).applyQuaternion(ship.quaternion);
      cam.position.add(_w);
    }
    L.last.copy(_a);
    // inside: above the shaft's foot and within it (or anywhere up in the ship)
    const inShaft = Math.abs(_a.x - LOCK.x) < LOCK.h + 0.05 && Math.abs(_a.z - LOCK.z) < LOCK.h + 0.05;
    const inside = _a.y > SHAFT_FOOT && (inShaft || _a.y > FLOOR_Y - 0.1);
    ship.mesh.visible = !inside;
    it.group.visible = inside;
    this.liftMesh.visible = !inside;
    this.hatchMesh.visible = false;
    if (inside) it.update(dt, ship, g.solarSystem, _a, of.interiorState(false));
    this.placeLift();
  }

  // The outside lift: under the bridge, the plate where it is, the cables up to the shaft
  placeLift() {
    const ship = this.game.ship;
    const lm = this.liftMesh;
    lm.position.set(LOCK.x, 0, LOCK.z).multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
    lm.quaternion.copy(ship.quaternion);
    const u = lm.userData;
    u.plate.position.y = this.liftY;
    const len = Math.max(0.01, SHAFT_FOOT - this.liftY);
    u.cables.forEach((c) => {
      c.scale.y = len;
      c.position.y = this.liftY + len / 2;
      c.visible = len > 0.05;
    });
    u.lamp.visible = Math.floor(performance.now() / 600) % 2 === 0;
  }

  lockDone() {
    const g = this.game;
    const of = this.onFoot;
    const L = this.lk;
    this.lk = null;
    if (L.dir === 'out') {
      // On the ground: the suit is yours
      this.step = 'space';
      this.via = 'lock';
      this.liftY = this.groundY + 0.1;
      of.interior.group.visible = false;
      g.ship.mesh.visible = true;
      this.liftMesh.visible = true;
      this.model.visible = true;
      this.puffPoints.material.color.setHex(g.real.lander.dustColor);
      this.puffPoints.material.size = 0.022;
      this.puffPoints.visible = true;
      this.puffs.forEach((p) => { p.life = 0; });
      this.home = false;
      this.speedOver = 0;
      this.markEl.style.display = '';
      this.hintEl.classList.remove('faded');
      this.hintTimer = 12;
      this.hintEl.textContent = 'WASD gehen · Shift laufen · Leertaste hüpfen, halten: Boost-Pack · V Ansicht · F auf dem Lift: einsteigen';
      g.hud.toast(g.real.lander.standText, 'info');
      return;
    }
    // Back on the bridge, standing on the plate
    this.active = false;
    this.step = null;
    this.model.visible = false;
    this.liftMesh.visible = false;
    this.puffPoints.visible = false;
    this.markEl.style.display = '';
    document.body.classList.remove('eva', 'eva-fp');
    of.interior.setLock(FLOOR_Y, 0, true);
    this.liftY = FLOOR_Y;
    of.interior.group.visible = true;
    of.phase = 'walking';
    of.pos.set(LOCK.x, FLOOR_Y, LOCK.z);
    of.vel.set(0, 0, 0);
    of.jumpY = of.vy = 0;
    of.eye.set(LOCK.x, FLOOR_Y + EYE_UP, LOCK.z);
    g.hud.toast('Zurück an Bord. Zum Abheben: an den Pilotensitz, dann L', 'info');
  }

  // Back to rest: the plate up in the deck, the cover open, nothing outside
  resetLock() {
    this.lk = null;
    this.liftY = FLOOR_Y;
    this.liftMesh.visible = false;
    this.onFoot.interior.setLock(FLOOR_Y, 0, true);
    this.markEl.style.display = '';
  }

  updatePuffs(dt, acc) {
    const ship = this.game.ship;
    if (this.thrusting && this.step === 'space') {
      this.puffTimer += dt;
      const every = this.surface ? 0.008 : 0.025;
      while (this.puffTimer > every) {
        this.puffTimer -= every;
        const p = this.puffs.find((x) => x.life <= 0);
        if (!p) break;
        // From the backpack corner that faces away from the push
        _v.copy(acc).normalize();
        _inv.copy(this.quat).invert();
        _w.copy(_v).applyQuaternion(_inv);
        p.p.set(this.surface ? (Math.random() < 0.5 ? -0.24 : 0.24) : -Math.sign(_w.x || 1) * 0.29, 0.06 - Math.sign(_w.y || 1) * 0.36, 0.29).applyQuaternion(this.quat).add(this.pos);
        p.v.copy(this.vel).addScaledVector(_v, this.surface ? -6 : -2.2).add(_w.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.6));
        p.life = 0.35 + Math.random() * 0.2;
        // spread over the frame, so the jet is a stream and not beads
        p.p.addScaledVector(p.v, Math.random() * dt);
        p.ground = false;
      }
    }
    const arr = this.puffGeo.attributes.position.array;
    let n = 0;
    const ld = this.surface ? this.game.real.lander : null;
    this.puffs.forEach((p) => {
      if (p.life <= 0) return;
      p.life -= dt;
      if (ld && !p.ground && p.p.y < ld.groundUnderShip(p.p.x, p.p.z) + 0.05) { p.v.y = 0; p.v.x *= 1.05; p.v.z *= 1.05; }
      if (ld && p.ground) {
        p.v.y -= ld.gravity * dt;
        if (p.p.y < ld.groundUnderShip(p.p.x, p.p.z)) { p.life = 0; return; }
      }
      p.p.addScaledVector(p.v, dt);
      _v.copy(p.p).multiplyScalar(S).applyQuaternion(ship.quaternion).add(ship.position);
      arr[n * 3] = _v.x;
      arr[n * 3 + 1] = _v.y;
      arr[n * 3 + 2] = _v.z;
      n++;
    });
    this.puffGeo.setDrawRange(0, n);
    this.puffGeo.attributes.position.needsUpdate = true;
  }

  updateHud(dt) {
    const g = this.game;
    const d = this.pos.distanceTo(this.outer);
    const sp = this.vel.length();
    const far = d > 1000;
    // the pack's charge: a thin line, only while it is not full
    this.packEl.classList.toggle('on', this.surface && this.pack < 0.98);
    this.packEl.firstChild.style.transform = `scaleX(${this.pack.toFixed(3)})`;
    this.infoEl.innerHTML = this.surface
      ? `${g.real.lander.label.toUpperCase()} · ${g.real.lander.placeName()}<br>SCHIFF ${fmtDist(Math.hypot(this.pos.x - this.outer.x, this.pos.z - this.outer.z))} · ${fmt(Math.hypot(this.vel.x, this.vel.z))} m/s${this.flying ? ` · HÖHE ${fmt(Math.max(0, this.pos.y - FEET - g.real.lander.groundUnderShip(this.pos.x, this.pos.z)))} m` : ''}`
      : `SCHIFF ${fmtDist(d)} · ${fmt(sp)} m/s${this.home ? ' · <b>RÜCKFLUG</b>' : ''}${far ? '<br><span class="warn">Weit draußen: H fliegt zurück</span>' : ''}`;
    // The hatch marker: where it is on screen, or at the edge towards it
    const lift = this.via === 'lock';
    if (lift) _v.set(LOCK.x, this.liftY, LOCK.z).multiplyScalar(S).applyQuaternion(g.ship.quaternion).add(g.ship.position).project(g.camera);
    else _v.copy(this.hatchMesh.position).project(g.camera);
    const behind = _v.z > 1;
    let x = _v.x, y = _v.y;
    if (behind) { x = -x; y = -y; }
    const edge = behind || Math.abs(x) > 0.92 || Math.abs(y) > 0.88;
    if (edge) {
      const k = 1 / Math.max(Math.abs(x) / 0.92, Math.abs(y) / 0.88, 1e-6);
      x *= k;
      y *= k;
    }
    this.markEl.style.left = `${((x + 1) / 2) * 100}%`;
    this.markEl.style.top = `${((1 - y) / 2) * 100}%`;
    this.markEl.classList.toggle('edge', edge);
    const dl = lift ? Math.hypot(this.pos.x - LOCK.x, this.pos.z - LOCK.z) : d;
    const word = lift ? 'LIFT' : 'LUKE';
    this.markEl.textContent = dl < REACH ? word : `${word} ${fmtDist(dl)}`;
    const near = this.nearHatch();
    this.promptEl.textContent = lift ? '[F] Lift: einsteigen' : '[F] Einsteigen';
    this.promptEl.classList.toggle('hidden', !near);
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hintEl.classList.add('faded');
    }
  }
}

