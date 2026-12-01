import * as THREE from 'three';
import { sfx } from './sfx';
import { spaceAudio } from './audio';
import { GOODS } from './world';
import { CEIL_Y, INTERIOR_SCALE } from './shipInterior';

// The ship as a machine to run, not a meter to refill:
//
// Power distribution, the old fighter-pilot way: six units of reactor power across shields, weapons and engines,
// at most four in one. ← shields, → weapons, ↑ engines, ↓ even split. More in a system makes it recharge (or
// push) harder, less makes it slower: a choice for every fight and every run, never a way to die.
//
// Hull breaches: a hard hit through the shields can hole the cargo bay or the engine room. The bulkhead doors
// hold the rest of the ship, so nobody suffocates, but the holed room vents: cargo tumbles out through the gap
// (a crate drifts away behind the ship, to be scooped back with the tractor beam), or the engine room loses
// pressure and the engine suffers. Walk there and hold E at the hole to weld a patch over it; Jo the mechanic
// does it on her own when things are calm; any station's dock crew seals it when you dock.
//
// Repairs aboard: E at the switch cabinet in the engine room patches the worst-hit subsystem back up to 80 %.
// The rest takes a shipyard.

const POWER_TOTAL = 6;
const POWER_MAX = 4;
const KEYS = ['s', 'w', 'a'];
const NAMES = { s: 'Schilde', w: 'Waffen', a: 'Antrieb' };
const BREACH_ROOMS = {
  cargo: { name: 'Frachtraum', short: 'FRACHTRAUM' },
  engine: { name: 'Maschinenraum', short: 'MASCHINENRAUM' },
};
const MAX_BREACHES = 2;
const CARGO_LOSS_EVERY = 7;     // seconds per ton venting out of a holed cargo bay
const ENGINE_FLOOR = 0.55;      // a holed engine room wears the engine down to this
const ENGINE_WEAR = 0.012;      // per second
const FIELD_REPAIR_MAX = 0.8;   // what can be fixed aboard
const FIELD_REPAIR_STEP = 0.35;
const REPAIR_SPOT = new THREE.Vector3(1.45, 0.9, 9.4);  // in front of the engineering panel, ship metres

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

// A hole torn through the plating: soot round it, a hot glowing edge, petals of metal bent inwards, stars beyond.
// Or the plate welded over it afterwards.
function holeTexture(patched) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const C = S / 2;
  if (patched) {
    g.fillStyle = '#6a6e73';
    g.fillRect(30, 30, S - 60, S - 60);
    g.strokeStyle = '#8f7650';
    g.lineWidth = 9;
    g.strokeRect(34, 34, S - 68, S - 68);
    g.strokeStyle = 'rgba(40, 30, 20, 0.6)';
    g.lineWidth = 2;
    for (let i = 0; i < 40; i++) {
      const t = i / 40;
      g.beginPath();
      g.arc(34 + t * (S - 68), 34, 4, 0, Math.PI);
      g.arc(34 + t * (S - 68), S - 34, 4, 0, Math.PI);
      g.stroke();
    }
    g.fillStyle = '#3a3d41';
    [[48, 48], [S - 48, 48], [48, S - 48], [S - 48, S - 48]].forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill(); });
  } else {
    // Torn outline: a radius made of a few uneven waves and a lot of small jags
    const pts = [];
    const N = 72;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const r = 52 + Math.sin(a * 3 + 1.3) * 10 + Math.sin(a * 7 + 0.4) * 6 + ((i * 7919) % 13) - 6;
      pts.push([C + Math.cos(a) * r, C + Math.sin(a) * r * 0.86]);
    }
    const path = (k = 1) => {
      g.beginPath();
      pts.forEach(([x, y], i) => { const px = C + (x - C) * k, py = C + (y - C) * k; i ? g.lineTo(px, py) : g.moveTo(px, py); });
      g.closePath();
    };
    // Soot and scorching round the hole
    const soot = g.createRadialGradient(C, C, 40, C, C, 122);
    soot.addColorStop(0, 'rgba(18, 12, 8, 0.95)');
    soot.addColorStop(0.55, 'rgba(30, 20, 12, 0.6)');
    soot.addColorStop(1, 'rgba(30, 20, 12, 0)');
    g.fillStyle = soot;
    g.fillRect(0, 0, S, S);
    // Petals of plating bent inwards, lit at their tips
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3 * Math.sin(i * 5);
      const r0 = 60, r1 = 30 + (i % 3) * 7, w = 0.22 + (i % 2) * 0.1;
      g.beginPath();
      g.moveTo(C + Math.cos(a - w) * r0, C + Math.sin(a - w) * r0 * 0.86);
      g.lineTo(C + Math.cos(a) * r1, C + Math.sin(a) * r1 * 0.86);
      g.lineTo(C + Math.cos(a + w) * r0, C + Math.sin(a + w) * r0 * 0.86);
      g.closePath();
      g.fillStyle = i % 2 ? '#55575b' : '#3f4145';
      g.fill();
    }
    // The gap: black, with stars
    g.fillStyle = '#010102';
    path(0.72);
    g.fill();
    g.fillStyle = '#d8e0ff';
    for (let i = 0; i < 9; i++) g.fillRect(C - 26 + ((i * 37) % 52), C - 20 + ((i * 53) % 40), 2, 2);
    // Hot torn edge: orange glow, a yellow core where the metal is still glowing
    g.save();
    g.shadowColor = '#ff6a10';
    g.shadowBlur = 16;
    g.strokeStyle = 'rgba(255, 110, 30, 0.9)';
    g.lineWidth = 5;
    path(0.98);
    g.stroke();
    g.restore();
    g.strokeStyle = 'rgba(255, 220, 120, 0.85)';
    g.lineWidth = 1.5;
    path(0.97);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class ShipSystems {
  constructor(game) {
    this.game = game;
    this.power = { s: 2, w: 2, a: 2 };
    this.breaches = [];
    this.work = null;          // { id, t, need } while welding or repairing
    this.cargoTimer = 0;
    this.ventTimer = 0;
    this.joTimer = 0;
    this.hiss = null;
    this.textures = { hole: holeTexture(false), patch: holeTexture(true) };

    // The repair cabinet aboard
    game.onFoot.interior.interact('repair', REPAIR_SPOT.x, REPAIR_SPOT.z, 1.0, 'Schaltschrank: Systeme flicken');

    this.pipsEl = document.getElementById('power-pips');
    if (this.pipsEl) {
      this.pipCells = {};
      this.pipsEl.innerHTML = '';
      KEYS.forEach((k) => {
        const group = document.createElement('span');
        group.className = 'pip-group';
        group.dataset.k = k;
        group.innerHTML = `<em>${k.toUpperCase()}</em>`;
        this.pipCells[k] = [];
        for (let i = 0; i < POWER_MAX; i++) {
          const cell = document.createElement('i');
          group.appendChild(cell);
          this.pipCells[k].push(cell);
        }
        this.pipsEl.appendChild(group);
      });
    }
    this.extPower = document.getElementById('ext-power');
    this.planBreach = { cargo: document.getElementById('plan-breach-cargo'), engine: document.getElementById('plan-breach-engine') };
    this.renderPips();
  }

  // ----- power ---------------------------------------------------------------------------------------

  // 0.5 with no power, 1 at the even split, 1.5 with all four units
  mult(k) {
    return 0.5 + this.power[k] * 0.25;
  }

  // Engines: a little more push and top speed with more power
  thrustMult() {
    return 0.8 + this.power.a * 0.1;
  }

  speedMult() {
    return 0.92 + this.power.a * 0.04;
  }

  addPower(k) {
    const p = this.power;
    if (p[k] >= POWER_MAX) {
      sfx.denied();
      return;
    }
    // Take the unit from whichever other system has the most
    const others = KEYS.filter((o) => o !== k && p[o] > 0).sort((a, b) => p[b] - p[a]);
    if (!others.length) return;
    p[others[0]] -= 1;
    p[k] += 1;
    spaceAudio.playBeep();
    this.renderPips();
    this.game.hud.toast(`Energie: ${KEYS.map((o) => `${NAMES[o]} ${p[o]}`).join(' · ')}`, 'info');
  }

  // A fresh career: back to the even split
  resetPower() {
    KEYS.forEach((k) => { this.power[k] = POWER_TOTAL / 3; });
    this.renderPips();
  }

  balance() {
    KEYS.forEach((k) => { this.power[k] = POWER_TOTAL / 3; });
    spaceAudio.playBeep();
    this.renderPips();
    this.game.hud.toast('Energie gleichmäßig verteilt', 'info');
  }

  renderPips() {
    if (this.pipCells) {
      KEYS.forEach((k) => this.pipCells[k].forEach((cell, i) => cell.classList.toggle('on', i < this.power[k])));
    }
    if (this.extPower) this.extPower.textContent = KEYS.map((k) => `${k.toUpperCase()}${this.power[k]}`).join(' ');
  }

  // ----- hull breaches ----------------------------------------------------------------------------------

  openBreaches() {
    return this.breaches.filter((b) => !b.patched);
  }

  // A hit that went through to the hull; `local` is the hit point in ship units
  onHullHit(local, damage) {
    const ship = this.game.ship;
    if (ship.isDestroyed || this.openBreaches().length >= MAX_BREACHES) return;
    // The cockpit is armoured; hits from aft hole the engine room, from the flanks the cargo bay
    if (local.z < -0.2) return;
    const chance = Math.min(0.45, damage * 0.022);
    if (Math.random() > chance) return;
    const room = local.z > 0.85 ? 'engine' : 'cargo';
    if (this.breaches.some((b) => b.room === room && !b.patched)) return;
    this.addBreach(room, local.x >= 0 ? 1 : -1);
  }

  addBreach(room, side) {
    const g = this.game;
    const it = g.onFoot.interior;
    // Cargo bay: in the ceiling over the aisle (the walls are stacked with crates); engine room: the port wall
    let pos, normal;
    if (room === 'cargo') {
      pos = new THREE.Vector3(side * (0.35 + Math.random() * 0.35), CEIL_Y - 0.012, 4.6 + Math.random() * 2.4);
      normal = new THREE.Vector3(0, -1, 0);
    } else {
      pos = new THREE.Vector3(-(2.0 - 0.075), 1.05 + Math.random() * 0.3, 9.3 + Math.random() * 1.5);
      normal = new THREE.Vector3(1, 0, 0);
    }
    const mat = new THREE.MeshBasicMaterial({ map: this.textures.hole, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), mat);
    mesh.position.copy(pos);
    mesh.lookAt(_v.copy(pos).add(normal));
    mesh.renderOrder = 3;
    it.group.add(mesh);
    const id = `breach:${room}`;
    const spot = room === 'cargo' ? new THREE.Vector3(pos.x, 0.9, pos.z) : new THREE.Vector3(pos.x + 0.6, 0.9, pos.z);
    const interact = { id, pos: spot, radius: 1.5, prompt: `Leck im ${BREACH_ROOMS[room].name} abdichten` };
    it.interactables.push(interact);
    const b = { room, side, pos, normal, mesh, interact, patched: false };
    this.breaches = this.breaches.filter((x) => x.room !== room || !x.patched || (this.removeBreach(x), false));
    this.breaches.push(b);
    g.hud.toast(`HÜLLENBRUCH: ${BREACH_ROOMS[room].name} verliert Druck. Schotten dicht.`, 'bad');
    sfx.klaxon();
  }

  removeBreach(b) {
    const it = this.game.onFoot.interior;
    it.group.remove(b.mesh);
    b.mesh.geometry.dispose();
    b.mesh.material.dispose();
    const i = it.interactables.indexOf(b.interact);
    if (i >= 0) it.interactables.splice(i, 1);
  }

  patch(b, by) {
    if (b.patched) return;
    b.patched = true;
    b.mesh.material.map = this.textures.patch;
    b.mesh.material.needsUpdate = true;
    b.mesh.scale.setScalar(0.85);
    const it = this.game.onFoot.interior;
    const i = it.interactables.indexOf(b.interact);
    if (i >= 0) it.interactables.splice(i, 1);
    this.game.hud.toast(`${by}: Leck im ${BREACH_ROOMS[b.room].name} abgedichtet. Druck steigt wieder.`, 'gain');
  }

  // Docked (or a new game): the dock crew welds properly; the plates come off with the next refit
  clearAll() {
    this.breaches.forEach((b) => this.removeBreach(b));
    this.breaches = [];
    this.work = null;
  }

  // ----- work aboard: welding a patch, repairing a system ----------------------------------------------

  startWork(id) {
    const g = this.game;
    const tech = g.story.level('technik');
    if (id === 'repair') {
      const worst = this.worstSystem();
      if (!worst) {
        sfx.denied();
        g.hud.toast('Alle Systeme laufen. Was jetzt noch fehlt, schafft nur eine Werft.', 'info');
        return;
      }
      this.work = { id, t: 0, need: Math.max(3, 7 - tech * 0.8), system: worst };
    } else {
      this.work = { id, t: 0, need: Math.max(2.5, 5 - tech * 0.6) };
    }
    sfx.harness(true);
  }

  worstSystem() {
    const sys = this.game.ship.systems;
    let worst = null;
    Object.keys(sys).forEach((k) => { if (sys[k] < FIELD_REPAIR_MAX - 0.01 && (!worst || sys[k] < sys[worst])) worst = k; });
    return worst;
  }

  updateWork(dt) {
    const g = this.game;
    const of = g.onFoot;
    const w = this.work;
    if (!w) return;
    const focus = of.active && of.phase === 'walking' ? of.focus : null;
    if (!focus || focus.id !== w.id) {
      this.work = null;
      this.restorePrompts();
      return;
    }
    w.t += dt;
    const k = Math.min(1, w.t / w.need);
    // Sparks where the work is
    this.sparkTimer = (this.sparkTimer || 0) - dt;
    if (this.sparkTimer <= 0) {
      this.sparkTimer = 0.09;
      const at = w.id === 'repair' ? _v.set(1.95, 0.85, 9.4) : this.breaches.find((b) => b.interact.id === w.id)?.pos;
      if (at) {
        const world = g.onFoot.interior.group.localToWorld(_w.copy(at));
        g.fx.sparks(world, 4, 0.25, { color: w.id === 'repair' ? 0x9fd8ff : 0xffc070, hdr: 2.2, life: 0.35, vel: g.ship.velocity });
      }
      if (Math.random() < 0.5) sfx.rcs(0.3, 0);
    }
    const label = w.id === 'repair' ? `Repariere ${SYSTEM_NAMES[w.system]}` : 'Schweiße die Platte ein';
    focus.prompt = `${label} · ${Math.round(k * 100)} %`;
    if (k < 1) return;
    this.work = null;
    if (w.id === 'repair') {
      const sys = g.ship.systems;
      sys[w.system] = Math.min(FIELD_REPAIR_MAX, sys[w.system] + FIELD_REPAIR_STEP);
      g.story.gain('technik', 6);
      g.hud.toast(`${SYSTEM_NAMES[w.system]} geflickt: ${Math.round(sys[w.system] * 100)} % · Technik +6`, 'gain');
      sfx.dockClamp();
    } else {
      const b = this.breaches.find((x) => x.interact.id === w.id);
      if (b) this.patch(b, 'Du');
      g.story.gain('technik', 8);
      sfx.dockClamp();
    }
    this.restorePrompts();
  }

  restorePrompts() {
    const it = this.game.onFoot.interior;
    it.interactables.forEach((o) => {
      if (o.id === 'repair') o.prompt = 'Schaltschrank: Systeme flicken';
      const b = this.breaches.find((x) => x.interact === o);
      if (b) o.prompt = `Leck im ${BREACH_ROOMS[b.room].name} abdichten`;
    });
  }

  // ----- every frame ------------------------------------------------------------------------------------

  update(dt) {
    const g = this.game;
    const ship = g.ship;
    if (ship.isDocked) {
      if (this.breaches.length) {
        const open = this.openBreaches().length;
        this.clearAll();
        if (open) g.hud.toast('Die Dockmannschaft hat die Hülle versiegelt.', 'info');
      }
      this.setHiss(0);
      this.updatePlan();
      return;
    }
    this.updateWork(dt);
    const open = this.openBreaches();
    this.updatePlan();
    if (!open.length || ship.isDestroyed) {
      this.setHiss(0);
      return;
    }

    for (const b of open) {
      if (b.room === 'cargo') this.ventCargo(dt);
      else if (ship.systems.engine > ENGINE_FLOOR) ship.systems.engine = Math.max(ENGINE_FLOOR, ship.systems.engine - ENGINE_WEAR * dt);
    }

    // Air streaming out through the holes, seen from outside
    this.ventTimer -= dt;
    if (this.ventTimer <= 0 && !ship.isWarping) {
      this.ventTimer = 0.1;
      for (const b of open) {
        const local = _v.set(b.side * 0.32, b.room === 'cargo' ? 0.28 : 0.05, b.pos.z * INTERIOR_SCALE);
        if (b.room === 'engine') local.x = -0.32;
        const world = local.applyQuaternion(ship.quaternion).add(ship.position);
        const out = _w.set(b.room === 'cargo' ? 0 : -1, b.room === 'cargo' ? 1 : 0, 0).applyQuaternion(ship.quaternion).multiplyScalar(2.5).add(ship.velocity);
        g.fx.puff(world, { color: 0xe8eef6, hdr: 0.35, from: 0.06, to: 0.5, life: 0.5, vel: out });
      }
    }

    // Inside: a haze pulled towards the hole
    if (g.onFoot.active) {
      this.mistTimer = (this.mistTimer || 0) - dt;
      if (this.mistTimer <= 0) {
        this.mistTimer = 0.07;
        const it = g.onFoot.interior;
        for (const b of open) {
          const from = _v.copy(b.pos).addScaledVector(b.normal, 0.5 + Math.random() * 0.4);
          from.x += (Math.random() - 0.5) * 0.6;
          from.z += (Math.random() - 0.5) * 0.6;
          const worldFrom = it.group.localToWorld(from.clone());
          const worldTo = it.group.localToWorld(_w.copy(b.pos));
          const vel = worldTo.sub(worldFrom).multiplyScalar(2.2).add(ship.velocity);
          g.fx.puff(worldFrom, { color: 0xdfe6ee, hdr: 0.12, from: 0.03, to: 0.01, life: 0.45, vel });
        }
      }
    }

    // Jo welds on her own when nothing is shooting
    if (g.crew.has('jo')) {
      const calm = performance.now() - (ship.lastHullHit || 0) > 6000 && !g.hostilesNear(1200);
      this.joTimer = calm ? this.joTimer + dt : 0;
      if (this.joTimer > 20) {
        this.joTimer = 0;
        this.patch(open[0], 'Jo');
      }
    }

    // The hiss of escaping air, loud in the holed room, faint beyond the bulkhead
    let level = 0;
    if (g.onFoot.active) {
      const eye = g.onFoot.eye;
      for (const b of open) {
        const d = eye.distanceTo(b.pos);
        const sameRoom = g.onFoot.interior.roomName(eye.z) === g.onFoot.interior.roomName(b.pos.z);
        level = Math.max(level, (sameRoom ? 1 : 0.15) * THREE.MathUtils.clamp(1.4 - d * 0.18, 0.1, 1));
      }
    } else {
      level = 0.06;
    }
    this.setHiss(level);
  }

  ventCargo(dt) {
    const g = this.game;
    const ship = g.ship;
    this.cargoTimer += dt;
    if (this.cargoTimer < CARGO_LOSS_EVERY) return;
    this.cargoTimer = 0;
    const goods = Object.keys(ship.cargo).filter((k) => ship.cargo[k] > 0);
    if (!goods.length) return;
    const k = goods[Math.floor(Math.random() * goods.length)];
    ship.cargo[k] -= 1;
    // The crate tumbles out behind the ship: the tractor beam can fetch it back
    const back = _v.set((Math.random() - 0.5) * 0.6, 0.5, 1).normalize().applyQuaternion(ship.quaternion);
    g.spawnLoot(ship.position.clone().addScaledVector(back, 5), k, 1, 0, { velocity: back.clone().multiplyScalar(2.5).add(ship.velocity) });
    g.hud.toast(`Durch das Leck ins All gesaugt: 1 t ${GOODS[k].name}`, 'warn');
  }

  setHiss(level) {
    const a = spaceAudio;
    if (!a.initialized || !a.ctx) return;
    if (!this.hiss) {
      if (level <= 0.001) return;
      const src = a.noiseSource('white', true);
      const filter = a.filter('highpass', 2200, 0.6);
      const gain = a.gain(0);
      src.connect(filter).connect(gain);
      a.out(gain, { reverb: 0.1 });
      src.start();
      this.hiss = { src, gain };
    }
    const target = a.muted ? 0 : level * 0.09;
    this.hiss.gain.gain.setTargetAtTime(target, a.ctx.currentTime, 0.15);
  }

  // The ship plan on the VDU: holed rooms blink red, patched ones show amber
  updatePlan() {
    Object.entries(this.planBreach).forEach(([room, el]) => {
      if (!el) return;
      const b = this.breaches.find((x) => x.room === room);
      const state = !b ? '' : b.patched ? 'patched' : 'open';
      if (el.dataset.state !== state) {
        el.dataset.state = state;
        el.setAttribute('class', `plan-breach ${state}`);
      }
    });
  }
}

const SYSTEM_NAMES = { engine: 'Antrieb', weapons: 'Waffen', sensors: 'Sensoren', warp: 'Sprungantrieb' };

