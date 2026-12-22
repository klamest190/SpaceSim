import * as THREE from 'three';
import { displayName } from './names';
import { sfx } from './sfx';
import { TargetMiniature } from './targetMiniature';

// The sight scan of the realistic mode: whatever the nose points at is framed by corner brackets, and its name,
// distance and a miniature of it (planet, moon or station, see targetMiniature.js) stand beside the sight. Keeping the sight on it for a moment locks it as the target (X then flies
// there); the star map (N) picks targets that are not in view. No more cycling through bodies with T.

const LOCK_TIME = 0.9;       // seconds on the sight before a body becomes the target
const LOSE_TIME = 0.35;      // seconds off the sight before the scan lets go of it
const TEXT_EVERY = 0.15;     // the distance a few times a second
const MIN_BOX = 26;          // brackets at least this wide (px), around a point of light
const MAX_BOX = 300;         // a disc bigger than this is framed around the sight instead
const SIGHT_R = 75;          // the gun sight's ring (px), the label keeps clear of it
const DEG = Math.PI / 180;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class SightScan {
  // sim: the RealSim; fmt: its number formatters (fmtDist); km: kilometres per unit of its world
  constructor(sim, fmt, km) {
    this.sim = sim;
    this.fmt = fmt;
    this.km = km;
    this.focus = null;       // the body the scan shows
    this.lost = 0;           // how long the focus has been off the sight
    this.dwell = 0;          // how long the focus has been held (towards the lock)
    this.textTimer = 0;
    this.lockFlash = 0;

    const root = document.createElement('div');
    root.className = 'sight-scan hidden';
    root.innerHTML = `
      <div class="ss-box"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
      <div class="ss-card">
        <div class="ss-mini"><canvas></canvas></div>
        <div class="ss-text">
          <div class="ss-name"></div>
          <div class="ss-dist"></div>
          <div class="ss-lock-bar"><i></i></div>
        </div>
      </div>`;
    sim.hud.root.appendChild(root);
    this.el = {
      root,
      box: root.querySelector('.ss-box'),
      card: root.querySelector('.ss-card'),
      name: root.querySelector('.ss-name'),
      dist: root.querySelector('.ss-dist'),
      lockBar: root.querySelector('.ss-lock-bar i'),
    };
    this.mini = new TargetMiniature(sim, root.querySelector('.ss-mini canvas'));
  }

  // After the frame is drawn: the miniature of what the scan shows
  renderMini() {
    this.mini.render(this.focus && !this.el.root.classList.contains('hidden') ? this.focus : null);
  }

  // Every frame, after the bodies and the camera are placed. show: whether the cockpit's displays are up at all.
  update(dt, show) {
    const sim = this.sim;
    const g = sim.game;
    this.placeSight();
    const ok = show && g.simRunning && !g.ship.isDestroyed && !(g.ui.navMap && g.ui.navMap.isOpen)
      && !(sim.lander.active && sim.lander.state === 'landed');
    if (!ok) {
      this.setFocus(null);
      return;
    }
    // On a long flight the sight is on the destination; otherwise on whatever the nose points at
    const under = sim.goto ? sim.goto.target : sim.bodyUnderCrosshair(sim.shipForward(_w));
    if (under && under !== this.focus) {
      this.setFocus(under);
    } else if (!under && this.focus) {
      this.lost += dt;
      if (this.lost > LOSE_TIME) this.setFocus(null);
    } else {
      this.lost = 0;
    }
    if (!this.focus) return;

    // Held on the sight for a moment, it becomes the target
    const isTarget = this.focus === sim.target;
    if (!isTarget && !sim.goto && under === this.focus) {
      this.dwell += dt;
      if (this.dwell >= LOCK_TIME) {
        sim.selectTarget(this.focus, false);
        sfx.targetLock();
        this.lockFlash = 0.6;
        this.dwell = 0;
      }
    } else if (!isTarget) {
      this.dwell = Math.max(0, this.dwell - dt * 2);
    }
    if (this.lockFlash > 0) this.lockFlash -= dt;

    this.place();
    this.textTimer -= dt;
    if (this.textTimer <= 0) {
      this.textTimer = TEXT_EVERY;
      this.fillText();
    }
    this.fillLock();
  }

  // The gun sight on the ship's true nose (the career's sits fixed a little above the middle of the screen)
  placeSight() {
    const cam = this.sim.camera;
    _v.copy(this.sim.shipPos).addScaledVector(this.sim.shipForward(_w), 1e4).project(cam);
    if (!this.sightEl) this.sightEl = document.querySelector('.hud-center-sight');
    const ahead = _v.z < 1;
    const x = (_v.x * 0.5 + 0.5) * 100;
    const y = (-_v.y * 0.5 + 0.5) * 100;
    this.sightEl.style.left = `${x.toFixed(2)}%`;
    this.sightEl.style.top = `${y.toFixed(2)}%`;
    this.sightEl.style.visibility = ahead ? '' : 'hidden';
  }

  setFocus(p) {
    if (p === this.focus) return;
    this.focus = p;
    this.lost = 0;
    this.dwell = 0;
    this.textTimer = 0;
    const r = this.el.root;
    r.classList.toggle('hidden', !p);
    if (!p) return;
    // A fresh scan: the brackets close in and the name types out
    r.classList.remove('ss-scan');
    void r.offsetWidth; // restart the animation
    r.classList.add('ss-scan');
    this.el.name.textContent = displayName(p.name).toUpperCase();
    sfx.scanBlip();
  }

  // Brackets on the body (or around the sight, when it fills the view), the label beside them
  place() {
    const sim = this.sim;
    const cam = sim.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const p = this.focus;
    const d = p.group.position.distanceTo(cam.position);
    const pxPerRad = h / (2 * Math.tan((cam.fov / 2) * DEG));
    const radius = p.isCraft ? 0 : p.radius;
    const discPx = radius > 0 ? Math.atan(radius / Math.max(d, radius * 1.0001)) * pxPerRad : 0;
    // Where the sight is: the ship's nose, far ahead
    _v.copy(sim.shipPos).addScaledVector(sim.shipForward(_w), Math.max(d, 1)).project(cam);
    const sx = (_v.x * 0.5 + 0.5) * w;
    const sy = (-_v.y * 0.5 + 0.5) * h;
    let x = sx;
    let y = sy;
    let size = 64;
    _v.copy(p.group.position).project(cam);
    const onScreen = _v.z < 1 && Math.abs(_v.x) < 1.2 && Math.abs(_v.y) < 1.2;
    if (onScreen && discPx * 2 < MAX_BOX) {
      x = (_v.x * 0.5 + 0.5) * w;
      y = (-_v.y * 0.5 + 0.5) * h;
      size = Math.max(MIN_BOX, discPx * 2 + 16);
    }
    this.el.box.style.transform = `translate(${x - size / 2}px, ${y - size / 2}px)`;
    this.el.box.style.width = this.el.box.style.height = `${size}px`;
    // The label left of the sight (on the right sits the stand-up prompt), unless the body itself stands there
    const cw = this.el.card.offsetWidth || 220;
    const ch = this.el.card.offsetHeight || 76;
    let cx = Math.min(sx - SIGHT_R, x - size / 2) - 18 - cw;
    const flip = x < sx - SIGHT_R;
    if (flip) cx = Math.max(sx + SIGHT_R + 180, x + size / 2 + 16);
    this.el.card.classList.toggle('ss-right', flip);
    cx = THREE.MathUtils.clamp(cx, 12, w - cw - 12);
    const cy = THREE.MathUtils.clamp(Math.min(y, sy) - ch / 2, 150, h * 0.63 - ch);
    this.el.card.style.transform = `translate(${cx}px, ${cy}px)`;
  }

  // Amber once it is the target; the thin bar fills while the sight is held on it
  fillLock() {
    const sim = this.sim;
    const el = this.el;
    const isTarget = this.focus === sim.target || !!sim.goto;
    const k = isTarget ? 1 : this.dwell / LOCK_TIME;
    el.lockBar.style.transform = `scaleX(${k.toFixed(3)})`;
    el.root.classList.toggle('ss-target', isTarget);
    el.root.classList.toggle('ss-flash', this.lockFlash > 0);
  }

  fillText() {
    const sim = this.sim;
    const p = this.focus;
    const d = p.group.position.distanceTo(sim.shipPos);
    const km = d * this.km;
    // Close over a body its height counts, further out the distance
    const close = !p.isCraft && p !== sim.sun && d < p.radius * 25;
    const text = close ? `Höhe ${this.fmt.fmtDist(Math.max(0, p === sim.earth && sim.terrain.on ? sim.flight.overGround() / 1000 : km - p.data.realRadius))}` : this.fmt.fmtDist(km);
    if (text !== this.el.dist.textContent) this.el.dist.textContent = text;
  }
}
