import * as THREE from 'three';
import { controls } from './controls';
import { spaceAudio } from './audio';
import { dirOf } from './earthTerrain';
import { EARTH_PLACES } from './landing';
import { LANDMARKS } from './landmarks';
import { sfx } from './sfx';

// Travel on the Earth (realistic mode, J): a list of sights, cities and landscapes; the autopilot flies there in one
// go, from orbit or from the last place, and hands the ship over with the sight before its nose. No cut, no loading
// screen: the path is as fast as it is high, so the ground comes up evenly. And the names of what lies about, written
// over it while flying low.

const M = 1e-5;                      // units per metre
const DEG = Math.PI / 180;
const STEPS = 240;
const LABEL_KM = 28;
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// Landscapes: how far off and how high one looks at them from, by their size (km across)
const NATURE = new Set(['Alpen', 'Jungfrau-Region', 'Zugspitze', 'Mont Blanc', 'Himalaya', 'Mount Everest', 'Sahara', 'Namib', 'Grand Canyon', 'Yosemite',
  'Death Valley', 'Monument Valley', 'Patagonien', 'Amazonien', 'Anden', 'Serengeti', 'Island', 'Hawaii', 'Kilimandscharo', 'Fuji', 'Ätna', 'Kap Canaveral']);
const SKIP = new Set(['Deutschland', 'Frankreich', 'Spanien', 'Italien', 'Grönland', 'Antarktis', 'Outback']);

function targets() {
  const out = LANDMARKS.map((l) => ({ name: l.name, kind: 'Sehenswürdigkeiten', lat: l.lat * DEG, lon: l.lon * DEG, H: l.H, view: l.view }));
  EARTH_PLACES.forEach(([name, lat, lon, r]) => {
    if (SKIP.has(name)) return;
    const wild = NATURE.has(name);
    const k = Math.min(r, 25);
    out.push({ name, kind: wild ? 'Landschaften' : 'Städte', lat: lat * DEG, lon: lon * DEG, H: 0, view: wild ? [k * 420, 1500 + k * 60, 200] : [3200, 900, 200] });
  });
  return out;
}

export class EarthTour {
  constructor(sim) {
    this.sim = sim;
    this.earth = sim.earth;
    this.list = targets();
    this.active = null;
    this.isOpen = false;
    this.pickAt = 0;
    this.build();
  }

  // ----- the list ------------------------------------------------------------------------------------------------------------

  build() {
    const root = document.createElement('div');
    root.className = 'tour hidden';
    root.innerHTML = `
      <div class="tour-head">REISEZIELE ERDE</div>
      <input class="tour-find" type="text" placeholder="Suchen …" spellcheck="false" autocomplete="off" aria-label="Reiseziel suchen">
      <div class="tour-list" role="listbox"></div>
      <div class="tour-foot">↑ ↓ wählen · Enter hinfliegen · Esc schließen</div>`;
    document.body.appendChild(root);
    this.root = root;
    this.input = root.querySelector('.tour-find');
    this.box = root.querySelector('.tour-list');
    // typing here does not fly the ship
    ['keydown', 'keyup', 'keypress'].forEach((k) => root.addEventListener(k, (e) => e.stopPropagation()));
    root.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') this.close();
      else if (e.code === 'ArrowDown') this.move(1);
      else if (e.code === 'ArrowUp') this.move(-1);
      else if (e.code === 'Enter' && this.shown[this.pickAt]) this.go(this.shown[this.pickAt]);
      else return;
      e.preventDefault();
    });
    this.input.addEventListener('input', () => { this.pickAt = 0; this.fill(); });
    this.box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (b) this.go(this.shown[Number(b.dataset.i)]);
    });
    this.labels = document.createElement('div');
    this.labels.className = 'tour-labels';
    document.body.appendChild(this.labels);
    this.pool = Array.from({ length: 9 }, () => {
      const el = document.createElement('div');
      el.className = 'tour-label hidden';
      this.labels.appendChild(el);
      return el;
    });
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  open() {
    const g = this.sim.game;
    if (this.isOpen || !g.flying()) return;
    const no = this.sim.away ? 'Die Reiseziele liegen auf der Erde · erst zurück ins Sonnensystem'
      : g.onFoot.active ? 'Erst zurück an den Pilotensitz' : this.sim.lander.active ? 'Erst abheben (L), dann weiterreisen'
        : this.sim.goto ? 'Erst ankommen, dann weiterreisen' : this.sim.crafts.docked ? 'Erst abdocken (G)' : g.ui.navMap.isOpen ? '' : null;
    if (no !== null) {
      if (no) g.hud.toast(no, 'warn');
      return;
    }
    this.isOpen = true;
    this.input.value = '';
    this.pickAt = 0;
    this.fill();
    this.root.classList.remove('hidden');
    document.exitPointerLock();
    spaceAudio.playBeep();
    this.input.focus();
  }

  close(relock = true) {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.add('hidden');
    this.input.blur();
    if (relock) controls.requestLock();
  }

  fill() {
    const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const q = plain(this.input.value.trim());
    this.shown = this.list.filter((t) => !q || plain(t.name).includes(q));
    let kind = '';
    this.box.innerHTML = this.shown.map((t, i) => {
      const head = t.kind !== kind ? `<div class="tour-kind">${kind = t.kind}</div>` : '';
      const h = this.sunHeight(t);
      const sun = h > 4 ? 'Tag' : h > -7 ? 'Dämmerung' : 'Nacht';
      return `${head}<button class="tour-item" role="option" data-i="${i}">${t.name}<span class="${h > 4 ? 'day' : ''}">${sun}</span></button>`;
    }).join('') || '<div class="tour-kind">Nichts gefunden</div>';
    this.mark();
  }

  // Degrees the Sun stands over the horizon there now
  sunHeight(t) {
    this.earth.body.mesh.getWorldQuaternion(_q);
    return Math.asin(THREE.MathUtils.clamp(dirOf(t.lat, t.lon, _v).applyQuaternion(_q).dot(_w.copy(this.earth.group.position).negate().normalize()), -1, 1)) / DEG;
  }

  move(d) {
    if (!this.shown.length) return;
    this.pickAt = (this.pickAt + d + this.shown.length) % this.shown.length;
    this.mark();
  }

  mark() {
    this.box.querySelectorAll('.tour-item').forEach((b, i) => {
      b.classList.toggle('on', i === this.pickAt);
      b.setAttribute('aria-selected', i === this.pickAt);
      if (i === this.pickAt) b.scrollIntoView({ block: 'nearest' });
    });
  }

  // ----- the flight ------------------------------------------------------------------------------------------------------------

  go(t) {
    this.close();
    const { sim } = this;
    const g = sim.game;
    const R = this.earth.radius;
    const [dist, high, from] = t.view;
    // where the ship ends up: that far from the sight, in the direction one looks from
    const a = from * DEG;
    const lat = t.lat + (dist * Math.cos(a)) / 6371000, lon = t.lon + (dist * Math.sin(a)) / (6371000 * Math.cos(t.lat));
    this.earth.body.mesh.getWorldQuaternion(_q);
    const inv = _q.clone().invert();
    const start = sim.shipPos.clone().sub(this.earth.group.position).applyQuaternion(inv);
    const a0 = Math.max(60, (start.length() - R) / M);
    const d0 = start.normalize(), d1 = dirOf(lat, lon, new THREE.Vector3());
    const way = d0.angleTo(d1) * 6371000;
    // up to a height that suits the way, then down again
    const top = Math.max(a0, high, Math.min(way * 0.35, 9e6));
    const l0 = Math.log(a0), l1 = Math.log(high);
    const hump = Math.max(0, Math.log(top) - (l0 + l1) / 2);
    const tall = (s) => Math.exp(l0 + (l1 - l0) * s + hump * 4 * s * (1 - s));
    // forward as fast as it is high
    const table = [0];
    for (let i = 1; i <= STEPS; i++) table.push(table[i - 1] + tall((i - 0.5) / STEPS));
    table.forEach((v, i) => { table[i] = v / table[STEPS]; });
    const time = THREE.MathUtils.clamp(6 + 2.7 * (Math.abs(Math.log10(top / a0)) + Math.log10(top / high)) + 2 * Math.log10(1 + way / high), 9, 30);
    this.active = {
      t, d0, d1, tall, table, time, s: 0, high,
      axis: new THREE.Vector3().crossVectors(d0, d1).normalize(), ang: d0.angleTo(d1),
      target: dirOf(t.lat, t.lon, new THREE.Vector3()),
      q0: g.ship.quaternion.clone().premultiply(inv),
      base: 0, aim: 0,
    };
    if (this.active.axis.lengthSq() < 0.5) this.active.axis.set(0, 1, 0);
    sim.holdBurn = null;
    if (sim.rateIndex !== undefined) sim.toRealtime();
    sim.setFrame(this.earth);
    sim.terrain.focus = { dir: d1.clone(), h: 0 };
    g.hud.toast(`Autopilot: ${t.name} · W oder S übernimmt`, 'info');
    sfx.targetLock();
  }

  // In place of the ship's own controls while the autopilot flies
  beforeShip() {
    const k = controls.keys;
    const { ship } = this.sim.game;
    if (k.throttleUp || k.throttleDown || k.boost || ship.isDestroyed) {
      this.end('Autopilot aus: Handsteuerung');
      return;
    }
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.stopTurning();
  }

  fly(dt) {
    const f = this.active;
    const { sim } = this;
    const T = sim.terrain;
    const R = this.earth.radius;
    f.s = Math.min(1, f.s + dt / f.time);
    const s = smoother(f.s);
    const x = s * STEPS, i = Math.min(STEPS - 1, Math.floor(x));
    const k = f.table[i] + (f.table[i + 1] - f.table[i]) * (x - i);
    const dir = f.d0.clone().applyAxisAngle(f.axis, f.ang * k);
    // the ground there, as it gets known
    const lat = Math.asin(THREE.MathUtils.clamp(f.d1.y, -1, 1)), lon = -Math.atan2(f.d1.z, f.d1.x);
    const ground = T.on ? Math.max(T.heightAt(lat, lon), T.heightAt(f.t.lat, f.t.lon)) : 0;
    const ease = 1 - Math.exp(-dt * 1.6);
    f.base += (ground - f.base) * ease;
    T.focus.h = f.base + f.high;
    f.aim += ((T.on ? T.heightAt(f.t.lat, f.t.lon) : 0) - f.aim) * ease;
    let h = f.tall(s) + f.base * THREE.MathUtils.smoothstep(f.s, 0.2, 0.8);
    // never into a hill on the way
    if (T.on) h = Math.max(h, T.heightAt(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), -Math.atan2(dir.z, dir.x)) + 60);
    const at = dir.clone().multiplyScalar(R + h * M);
    this.earth.body.mesh.getWorldQuaternion(_q);
    // the nose: from where it pointed to the sight; "up" leans forward, so that it also works straight down
    const goal = f.target.clone().multiplyScalar(R + (f.aim + (f.t.H || 0) * 0.45) * M);
    const ahead = f.target.clone().sub(f.d1);
    ahead.addScaledVector(dir, -ahead.dot(dir)).normalize();
    const up = dir.clone().addScaledVector(ahead, 0.35 * (1 - THREE.MathUtils.smoothstep(f.s, 0.75, 1)));
    const look = new THREE.Quaternion().setFromRotationMatrix(_m.lookAt(at, goal, up));
    const turn = f.q0.clone().slerp(look, THREE.MathUtils.smootherstep(f.s, 0, 0.4));
    const { ship } = sim.game;
    ship.quaternion.copy(turn.premultiply(_q)).normalize();
    ship.mesh.quaternion.copy(ship.quaternion);
    sim.offset.copy(at.applyQuaternion(_q));
    if (f.s >= 1) this.end(`${f.t.name} · du fliegst · L landet`);
  }

  end(text) {
    const { sim } = this;
    this.active = null;
    sim.terrain.focus = null;
    // at rest over the turning ground, the flight computer holding the ship up
    sim.game.ship.flightAssist = true;
    sim.flight.airVel.set(0, 0, 0);
    sim.vel.crossVectors(_w.set(0, 1, 0).applyQuaternion(this.earth.body.mesh.getWorldQuaternion(_q)).multiplyScalar(7.292e-5), sim.offset);
    sim.game.hud.toast(text, 'info');
  }

  // ----- names over what lies about ---------------------------------------------------------------------------------------------------

  updateLabels(show) {
    const { sim } = this;
    const T = sim.terrain;
    const on = show && T.on && sim.showLabels && !sim.away && sim.lander.state !== 'landed';
    let n = 0;
    if (on) {
      const cam = sim.camera;
      const R = this.earth.radius;
      const high = T.altKm > 25;
      const G = T.group;
      const list = [];
      this.list.forEach((t) => {
        const sight = t.kind === 'Sehenswürdigkeiten';
        if (high ? sight || T.altKm > 900 : t.kind === 'Städte') return;
        t.dir = t.dir || dirOf(t.lat, t.lon, new THREE.Vector3());
        const ground = T.heightAt(t.lat, t.lon);
        _v.copy(t.dir).multiplyScalar(R + (ground + (t.H || 0) * 1.08) * M);
        const d = _v.distanceTo(T.camB) / M;
        if (d > (high ? Math.min(2600, T.altKm * 5 + 200) : sight ? LABEL_KM : 160) * 1000 || d < Math.max(120, t.H * 1.2)) return;
        // over the horizon?
        if (Math.sqrt(2 * 6371000 * Math.max(1, T.altKm * 1000)) + Math.sqrt(2 * 6371000 * (t.H + 30 + (sight ? 0 : 2500))) < d) return;
        _v.applyQuaternion(G.quaternion).add(G.position).project(cam);
        if (_v.z > 1 || Math.abs(_v.x) > 0.95 || Math.abs(_v.y) > 0.9) return;
        list.push({ t, d, x: (_v.x * 0.5 + 0.5) * window.innerWidth, y: (-_v.y * 0.5 + 0.5) * window.innerHeight });
      });
      list.sort((a, b) => a.d - b.d);
      const taken = [];
      list.forEach((l) => {
        if (n >= this.pool.length || taken.some((o) => Math.abs(o.x - l.x) < 150 && Math.abs(o.y - l.y) < 34)) return;
        taken.push(l);
        const el = this.pool[n++];
        const km = l.d / 1000;
        const text = `${l.t.name}<span>${km < 1 ? `${Math.round(l.d / 10) * 10} m` : `${km < 10 ? km.toFixed(1).replace('.', ',') : Math.round(km)} km`}</span>`;
        if (el.dataset.text !== text) { el.dataset.text = text; el.innerHTML = text; }
        el.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, -100%)`;
        el.classList.remove('hidden');
      });
    }
    for (let i = n; i < this.pool.length; i++) this.pool[i].classList.add('hidden');
  }
}
