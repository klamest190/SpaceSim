import * as THREE from 'three';
import { buildAstronaut } from './astronaut';
import { controls } from './controls';
import { sfx } from './sfx';
import { pilotSettings } from './spaceship';
import { INTERIOR_SCALE, FLOOR_Y, HATCH } from './shipInterior';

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
const PUFFS = 90;
// On the ground of the Moon or Mars (landing.js): walking and hopping in a sixth or a third of Earth's pull
const FEET = 1.23;                 // m from the middle of the body down to the soles
const WALK = 1.4, LOPE = 3.0;      // m/s; running on the Moon is a bounding lope
const HOP = 2.2;                   // m/s up: a hop of one and a half metres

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
    this.ray = new THREE.Raycaster();
    this.ray.camera = game.camera;   // the ship's nav lights are sprites, which need it

    // Jetpack puffs: cold gas, gone in a moment
    this.puffs = Array.from({ length: PUFFS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 }));
    this.puffGeo = new THREE.BufferGeometry();
    this.puffGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3));
    this.puffGeo.setDrawRange(0, 0);
    this.puffPoints = new THREE.Points(this.puffGeo, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 0.012, transparent: true, opacity: 0.45, depthWrite: false, sizeAttenuation: true }));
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
      <div class="walk-hint" id="eva-hint">WASD schieben · Leertaste / Strg hoch, runter · Q / E rollen · Shift stark · X bremsen · H zurück · V Ansicht · F an der Luke: einsteigen</div>`;
    document.getElementById('hud').appendChild(hud);
    this.hud = hud;
    this.infoEl = hud.querySelector('#eva-info');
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
    const ld = g.real && g.real.lander;
    this.surface = !!(ld && ld.state === 'landed');
    if (this.surface) {
      // Down the ladder onto the ground under the hatch
      this.pos.set(this.outer.x, ld.groundUnderShip(this.outer.x, this.outer.z) + FEET, this.outer.z);
      this.vel.set(0, 0, 0);
      this.yaw = 0;
      this.pitch = -0.12;
      this.puffPoints.material.color.setHex(ld.dustColor);
      this.puffPoints.material.size = 0.008;
    } else {
      this.pos.copy(this.outer).add(_v.set(0, -BELOW, 0));
      this.vel.set(0, -0.25, 0);
      this.puffPoints.material.color.setHex(0xdfe8ff);
      this.puffPoints.material.size = 0.012;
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
      ? 'WASD gehen · Shift laufen · Leertaste hüpfen · V Ansicht · F unter der Luke: einsteigen'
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
    this.model.visible = false;
    this.hatchMesh.visible = false;
    this.puffPoints.visible = false;
    this.fadeTarget = 0;
    document.body.classList.remove('eva', 'eva-fp');
  }

  use() {
    if (this.step === 'space' && this.nearHatch()) this.climbIn();
  }

  nearHatch() {
    return this.pos.distanceTo(this.outer) < REACH;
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
  walkMoon(dt) {
    const ld = this.game.real.lander;
    const w = controls.walk;
    const look = controls.look;
    const sens = LOOK_SENS * pilotSettings.sensitivity;
    this.yaw -= look.x * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * sens * (pilotSettings.invertY ? -1 : 1), this.firstPerson ? -0.85 : -1.25, 1.0);
    look.x = look.y = 0;
    this.quat.setFromAxisAngle(Y, this.yaw);
    const ground = (x, z) => ld.groundUnderShip(x, z) + FEET;
    const onGround = this.pos.y <= ground(this.pos.x, this.pos.z) + 0.03;
    const fwd = (w.fwd ? 1 : 0) - (w.back ? 1 : 0);
    const side = (w.right ? 1 : 0) - (w.left ? 1 : 0);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    _w.set(-sin * fwd + cos * side, 0, -cos * fwd - sin * side);
    if (_w.lengthSq() > 1) _w.normalize();
    const moving = _w.lengthSq() > 0;
    _w.multiplyScalar(w.run ? LOPE : WALK);
    // Little grip on loose dust: speed comes and goes softly. Between the hops of a stride the legs still steer a
    // little (not quite physics, but a lope you can play)
    const grip = 1 - Math.exp(-dt * (onGround ? 5 : 1.6));
    this.vel.x += (_w.x - this.vel.x) * grip;
    this.vel.z += (_w.z - this.vel.z) * grip;
    if (onGround) {
      if (w.jump) this.vel.y = HOP;
      else if (moving && w.run) this.vel.y = 1.0;    // the lope: every stride a small hop
      else if (moving) this.vel.y = 0.35;
      else this.vel.y = 0;
    } else {
      this.vel.y -= ld.gravity * dt;
    }
    this.thrusting = false;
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
    const push = (lx, lz, r) => {
      const dx = this.pos.x - lx, dz = this.pos.z - lz;
      const d = Math.hypot(dx, dz);
      if (d < r && d > 1e-4) {
        this.pos.x = lx + (dx / d) * r;
        this.pos.z = lz + (dz / d) * r;
      }
    };
    [[-2.6, -3.2], [2.6, -3.2], [-2.6, 6], [2.6, 6]].forEach(([lx, lz]) => push(lx, lz, 0.75));
    // the rocks are placed in the ground's frame: the ship stands over its origin
    const above = this.pos.y - FEET - ld.groundUnderShip(this.pos.x, this.pos.z);
    (ld.rockList || []).forEach(([rx, rz, rs]) => {
      if (Math.abs(rx - this.pos.x) > rs + 0.4 || Math.abs(rz - this.pos.z) > rs + 0.4) return;
      if (above < rs * 0.8) push(rx, rz, rs + 0.3);
    });
    this.air = this.pos.y > ground(this.pos.x, this.pos.z) + 0.05;
    this.updatePuffs(dt, null);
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

    const fp = this.firstPerson && this.step === 'space';
    this.model.visible = true;
    this.suit.setFirstPerson(fp);
    // the suit's limbs: walking, loping, hopping on the Moon, or hanging in weightlessness
    const dt = Math.min(0.05, this.dt || 1 / 60);
    if (this.surface) {
      this.suit.animate({ mode: 'ground', speed: Math.hypot(this.vel.x, this.vel.z), air: !!this.air, run: !!controls.walk.run, dt });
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
      const floor = ld.groundUnderShip(_a.x, _a.z) + 0.35;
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

  updatePuffs(dt, acc) {
    const ship = this.game.ship;
    if (this.thrusting && this.step === 'space') {
      this.puffTimer += dt;
      while (this.puffTimer > 0.025) {
        this.puffTimer -= 0.025;
        const p = this.puffs.find((x) => x.life <= 0);
        if (!p) break;
        // From the backpack corner that faces away from the push
        _v.copy(acc).normalize();
        _inv.copy(this.quat).invert();
        _w.copy(_v).applyQuaternion(_inv);
        p.p.set(-Math.sign(_w.x || 1) * 0.29, 0.06 - Math.sign(_w.y || 1) * 0.36, 0.29).applyQuaternion(this.quat).add(this.pos);
        p.v.copy(this.vel).addScaledVector(_v, -2.2).add(_w.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.6));
        p.life = 0.35 + Math.random() * 0.2;
        p.ground = false;
      }
    }
    const arr = this.puffGeo.attributes.position.array;
    let n = 0;
    const ld = this.surface ? this.game.real.lander : null;
    this.puffs.forEach((p) => {
      if (p.life <= 0) return;
      p.life -= dt;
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
    this.infoEl.innerHTML = this.surface
      ? `${g.real.lander.label.toUpperCase()} · ${g.real.lander.placeName()}<br>SCHIFF ${fmtDist(Math.hypot(this.pos.x - this.outer.x, this.pos.z - this.outer.z))} · ${fmt(Math.hypot(this.vel.x, this.vel.z))} m/s`
      : `SCHIFF ${fmtDist(d)} · ${fmt(sp)} m/s${this.home ? ' · <b>RÜCKFLUG</b>' : ''}${far ? '<br><span class="warn">Weit draußen: H fliegt zurück</span>' : ''}`;
    // The hatch marker: where it is on screen, or at the edge towards it
    _v.copy(this.hatchMesh.position).project(g.camera);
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
    this.markEl.textContent = d < REACH ? 'LUKE' : `LUKE ${fmtDist(d)}`;
    const near = this.nearHatch();
    this.promptEl.textContent = '[F] Einsteigen';
    this.promptEl.classList.toggle('hidden', !near);
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hintEl.classList.add('faded');
    }
  }
}

