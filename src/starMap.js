import * as THREE from 'three';
import { planetPosition } from './ephemeris';
import { displayName } from './names';
import { controls } from './controls';
import { spaceAudio } from './audio';
import { ALL_SYSTEMS, SOL, LY_PC, starKind } from './nearStars';
import { starColor } from './solarSystem';

// The star map of the realistic mode (N): the solar system seen from above the ecliptic, every planet where it
// stands today, on its true orbit. Click a body to mark it as the target, double click (or Enter) to fly there.
// Beside it the moons of the chosen planet, as they stand around it right now.
//
// Distances in the solar system span a factor of 80 (Mercury to Neptune), so the map squeezes them: the angle round
// the Sun is true, the distance from it is drawn on a logarithmic scale.
//
// The mouse wheel zooms in on the body under the pointer, down to a planet and its moons (the Moon round the Earth):
// the log scale is then drawn round that body instead of the Sun, so its moons stand where they really are.
//
// The page NACHBARSTERNE: the Sun's neighbours within 17 light years, seen at a slant from above the ecliptic with
// a line from each star down to the plane through the system the ship is in; drag to turn it, wheel to zoom.
// Click a star for its data sheet, double click (or Enter) to jump there.
//
// It stands in for the career's nav computer (game.ui.navMap): the game already routes N, Esc, Enter and the arrow
// keys to whatever sits there, and keeps the pause menu shut while it is open.

const SQUEEZE_AU = 0.25;      // the log scale is linear below this
const OUTER_AU = 50;          // Pluto's farthest point: the edge of the map
const HIT_PX = 16;
const MAX_ZOOM = 400000;      // at the most: the inner moons of Mars a good way apart
const MOON_MIN_PX = 9;        // moons are drawn once they stand this far clear of their planet
const PLANET_ORBITS = { Mercury: 1, Venus: 1, Earth: 1, Mars: 1, Jupiter: 1, Saturn: 1, Uranus: 1, Neptune: 1 };
const REDRAW = 1 / 15;        // seconds between redraws while open (positions move with the time lapse)
const AU_KM = 149597870.7;
const C_KM_S = 299792.458;
const NEAR_SPAN_LY = 17.5;    // the neighbourhood map shows this far round the system the ship is in
// Orbital periods in days, to draw each orbit once round
const PERIOD = {
  Mercury: 87.969, Venus: 224.701, Earth: 365.256, Mars: 686.98,
  Jupiter: 4332.59, Saturn: 10759.22, Uranus: 30688.5, Neptune: 60182,
  Ceres: 1680.5, Vesta: 1324.7, Pluto: 90560, Halley: 27510, Encke: 1206,
};
// The comets' orbits are sampled finer: they sweep round the Sun in a few weeks of a long period
const SAMPLES = { Halley: 2400, Encke: 600, Pluto: 400 };
const DOT = { Sun: 9, Mercury: 3, Venus: 4.5, Earth: 4.5, Mars: 3.5, Jupiter: 7, Saturn: 6.5, Uranus: 5, Neptune: 5, Ceres: 2.5, Vesta: 2.2, Pluto: 2.8, Halley: 2, Encke: 2 };
const COLOR = {
  Sun: '#fff3c4', Mercury: '#b9b2a8', Venus: '#e8d6a8', Earth: '#7fb4ff', Mars: '#e0835a',
  Jupiter: '#d9b48a', Saturn: '#e6d29a', Uranus: '#9fe3e6', Neptune: '#6f8dff',
  Ceres: '#a8a29a', Vesta: '#c8c0b4', Pluto: '#e0c2a0', Halley: '#bff0ff', Encke: '#bff0ff',
};

function fmtKm(km) {
  if (km > 0.05 * 9.4607305e12) return `${(km / 9.4607305e12).toLocaleString('de-DE', { maximumFractionDigits: 2 })} Lj`;
  if (km < 1e6) return `${Math.round(km).toLocaleString('de-DE')} km`;
  if (km < 0.1 * AU_KM) return `${(km / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 2 })} Mio. km`;
  return `${(km / AU_KM).toLocaleString('de-DE', { maximumFractionDigits: 2 })} AE`;
}

function fmtSolar(v) {
  return v.toLocaleString('de-DE', { maximumSignificantDigits: v < 0.01 ? 2 : 3 });
}

function fmtLight(km) {
  const s = km / C_KM_S;
  if (s < 60) return `${s.toLocaleString('de-DE', { maximumFractionDigits: 1 })} s`;
  if (s < 3600) return `${(s / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 })} min`;
  return `${(s / 3600).toLocaleString('de-DE', { maximumFractionDigits: 1 })} h`;
}

export class StarMap {
  constructor(sim, { km, toReal }) {
    this.sim = sim;
    this.game = sim.game;
    this.km = km;          // kilometres per unit of realSim
    this.toReal = toReal;  // ephemeris units -> realSim units
    this.isOpen = false;
    this.hover = null;
    this.items = [];       // what can be clicked on the big map: { p, x, y }
    this.moonItems = [];   // and on the moon map
    this.orbitCache = new Map();
    this.zoom = 1;
    this.focus = null;              // the body the map is zoomed in on (null: the Sun)
    this.centre = new THREE.Vector3();   // where the map is centred now, relative to the Sun (eases to the focus)
    this.tab = 'sys';                    // 'sys': the solar system; 'orbit': the orbit planner; 'stars': the neighbours
    this.nAz = 0.5;                      // the neighbourhood map's turn and tilt (radians) and zoom
    this.nEl = 0.42;
    this.nZoom = 1;
    this.build();
  }

  build() {
    const root = document.createElement('div');
    root.className = 'sm-screen hidden';
    root.innerHTML = `
      <div class="sm-frame">
        <div class="sm-head">
          <span class="sm-title">STERNENKARTE</span>
          <span class="sm-date"></span>
          <span class="sm-tabs"><span class="sm-tab sm-on" data-tab="sys">SONNENSYSTEM</span><span class="sm-tab" data-tab="orbit">BAHN</span><span class="sm-tab" data-tab="stars">NACHBARSTERNE</span></span>
          <span class="sm-hint"></span>
        </div>
        <div class="sm-body">
          <canvas class="sm-map"></canvas>
          <div class="sm-side">
            <div class="sm-info"></div>
            <canvas class="sm-moons"></canvas>
            <div class="sm-chips"></div>
            <button class="metal-btn sm-go">Hinfliegen [Enter]</button>
            <div class="sm-keys">, . Zeitraffer · 0 jetzt · 5 Namen im All an/aus</div>
            <div class="sm-plan hidden"></div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(root);
    this.root = root;
    this.dateEl = root.querySelector('.sm-date');
    this.canvas = root.querySelector('.sm-map');
    this.moonCanvas = root.querySelector('.sm-moons');
    this.info = root.querySelector('.sm-info');
    this.chips = root.querySelector('.sm-chips');
    this.hint = root.querySelector('.sm-hint');
    this.plan = root.querySelector('.sm-plan');
    this.sysSide = ['.sm-info', '.sm-moons', '.sm-chips', '.sm-go', '.sm-keys'].map((q) => root.querySelector(q));
    this.sim.planner.buildPanel(this.plan);
    this.sim.planner.onEdit = () => this.draw();
    root.querySelector('.sm-tabs').addEventListener('click', (e) => {
      const t = e.target.closest('[data-tab]');
      if (t) this.setTab(t.dataset.tab);
    });
    // Tab: on through the pages (away from the Sun only the neighbours)
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || e.code !== 'Tab') return;
      e.preventDefault();
      if (this.sim.away) return;
      this.setTab({ sys: 'orbit', orbit: 'stars', stars: 'sys' }[this.tab]);
    });
    // The neighbourhood map turns when dragged
    this.canvas.addEventListener('mousedown', (e) => {
      if (this.tab !== 'stars') return;
      this.drag = { x: e.clientX, y: e.clientY, moved: 0 };
    });
    window.addEventListener('mouseup', () => {
      if (this.drag) setTimeout(() => { this.drag = null; }, 0);
    });
    this.canvas.addEventListener('mousemove', (e) => {
      if (this.tab !== 'stars' || !this.drag || !(e.buttons & 1)) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      this.drag.moved += Math.abs(dx) + Math.abs(dy);
      this.nAz += dx * 0.008;
      this.nEl = THREE.MathUtils.clamp(this.nEl + dy * 0.006, 0.05, 1.5);
      this.draw();
    });

    const pick = (items, canvas, e) => {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let best = null, bestD = HIT_PX;
      items.forEach((it) => {
        const d = Math.hypot(it.x - x, it.y - y);
        if (d < bestD) { bestD = d; best = it.p; }
      });
      return best;
    };
    const planning = (canvas) => canvas === this.canvas && this.tab === 'orbit';
    [[this.canvas, () => this.items], [this.moonCanvas, () => this.moonItems]].forEach(([canvas, items]) => {
      canvas.addEventListener('mousemove', (e) => {
        if (planning(canvas)) {
          const r = canvas.getBoundingClientRect();
          const x = e.clientX - r.left, y = e.clientY - r.top;
          canvas.style.cursor = this.sim.planner.mapPts.some((p) => Math.hypot(p.x - x, p.y - y) < 22) ? 'crosshair' : 'default';
          return;
        }
        const p = pick(items(), canvas, e);
        if (p !== this.hover) { this.hover = p; this.draw(); }
        canvas.style.cursor = p ? 'pointer' : 'default';
      });
      canvas.addEventListener('mouseleave', () => { this.hover = null; this.draw(); });
      canvas.addEventListener('click', (e) => {
        if (this.drag && this.drag.moved > 5) return;
        if (planning(canvas)) {
          const r = canvas.getBoundingClientRect();
          if (this.sim.planner.mapClick(e.clientX - r.left, e.clientY - r.top)) this.draw();
          return;
        }
        const p = pick(items(), canvas, e);
        if (p) this.choose(p);
      });
      canvas.addEventListener('dblclick', (e) => {
        if (planning(canvas)) return;
        const p = pick(items(), canvas, e);
        if (p) { this.choose(p, true); this.warp(); }
      });
    });
    // The wheel zooms in on the body nearest the pointer, out back to the whole system
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const k = Math.exp(-Math.max(-300, Math.min(300, e.deltaY)) * 0.0025);
      if (this.tab === 'orbit') {
        this.sim.planner.mapWheel(k);
        this.draw();
        return;
      }
      if (this.tab === 'stars') {
        this.nZoom = THREE.MathUtils.clamp(this.nZoom * k, 0.7, 12);
        this.draw();
        return;
      }
      const zoom = THREE.MathUtils.clamp(this.zoom * k, 1, MAX_ZOOM);
      if (k > 1) {
        const r = this.canvas.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        let best = null, bestD = 90;
        this.items.forEach((it) => {
          const d = Math.hypot(it.x - x, it.y - y);
          if (d < bestD) { bestD = d; best = it.p; }
        });
        // Zooming in on a moon centres its planet: the moons are what the zoom is for
        if (best && best !== this.sim.sun) this.focus = best.parent || best;
      }
      this.zoom = zoom;
      if (this.zoom < 1.05) this.focus = null;
      this.draw();
    }, { passive: false });
    this.chips.addEventListener('click', (e) => {
      const el = e.target.closest('[data-body]');
      if (el) this.choose(this.sim.findBody(el.dataset.body));
    });
    this.chips.addEventListener('dblclick', (e) => { if (e.target.closest('[data-body]')) this.warp(); });
    root.querySelector('.sm-go').addEventListener('click', () => this.warp());
    window.addEventListener('resize', () => { if (this.isOpen) this.layout(); });
  }

  // ----- what the game calls (as on the career's nav computer) -------------------------------

  canOpen() {
    const g = this.game;
    return g.simRunning && !g.paused && g.flying();
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  open() {
    if (this.isOpen || !this.canOpen()) return;
    this.isOpen = true;
    this.root.classList.remove('hidden');
    // Away from the Sun there is no solar system to show: the neighbours
    this.root.querySelectorAll('.sm-tab').forEach((t) => { t.style.display = this.sim.away && t.dataset.tab !== 'stars' ? 'none' : ''; });
    this.setTab(this.sim.away ? 'stars' : this.tab, true);
    document.exitPointerLock();
    this.layout();
    spaceAudio.playBeep();
  }

  close(relock = true) {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.hover = null;
    this.root.classList.add('hidden');
    if (relock) controls.requestLock();
  }

  // Arrow keys: through all bodies in order (the Sun, each planet followed by its moons)
  moveSelection(dir) {
    const list = this.tab === 'stars' ? this.nearList().map((n) => n.p) : this.sim.orderedBodies();
    const i = list.indexOf(this.sim.target);
    this.choose(list[((i < 0 ? 0 : i + dir) + list.length) % list.length]);
  }

  setTab(tab, quiet = false) {
    this.tab = tab;
    this.root.querySelectorAll('.sm-tab').forEach((t) => t.classList.toggle('sm-on', t.dataset.tab === tab));
    const orbit = tab === 'orbit';
    this.sysSide.forEach((el) => el.classList.toggle('sm-off', orbit));
    this.plan.classList.toggle('hidden', !orbit);
    this.hint.textContent = orbit
      ? 'Klick auf die Bahn: Manöver setzen · Mausrad: zoomen · Tab: Nachbarsterne · N schließen'
      : tab === 'stars'
        ? `Klick: Stern markieren · Doppelklick / Enter: Sprung · Ziehen: drehen · Mausrad: zoomen · ↑ ↓ blättern${this.sim.away ? '' : ' · Tab: Sonnensystem'} · N schließen`
        : 'Klick: Ziel markieren · Doppelklick / Enter: hinfliegen · Mausrad: zoomen · ↑ ↓ blättern · Tab: Bahn · N schließen';
    if (!quiet) spaceAudio.playBeep();
    this.draw();
  }

  // Enter, double click, the button: fly to the marked body
  warp() {
    if (this.tab === 'orbit') return;
    const t = this.sim.target;
    if (!t || !this.game.flying()) return;
    this.close();
    this.sim.startGoto(t);
  }

  buildEntries() {}

  update() {
    if (!this.isOpen) return;
    const now = performance.now() / 1000;
    if (now - (this.drawnAt || 0) < REDRAW) return;
    this.drawnAt = now;
    this.draw();
  }

  // ----- drawing ------------------------------------------------------------------------------

  choose(p, silent = false) {
    if (!p) return;
    this.sim.selectTarget(p, false);
    if (!silent) spaceAudio.playBeep();
    this.draw();
  }

  layout() {
    const fit = (canvas) => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { ctx, w: r.width, h: r.height };
    };
    this.view = fit(this.canvas);
    this.moonView = fit(this.moonCanvas);
    this.draw();
  }

  // Map position of a point given in realSim units relative to the Sun: true angle, squeezed distance
  project(pos, cx, cy, R, out = { x: 0, y: 0 }) {
    const dx = pos.x - this.centre.x, dz = pos.z - this.centre.z;
    const au = Math.hypot(dx, dz) * this.km / AU_KM;
    const r = this.radiusAt(au, R);
    const ang = Math.atan2(dz, dx);  // seen from ecliptic north: +x right, +z down (ecliptic +y up)
    out.x = cx + Math.cos(ang) * r;
    out.y = cy + Math.sin(ang) * r;
    return out;
  }

  // Drawn distance from the centre for a true one (AU)
  radiusAt(au, R) {
    const sq = SQUEEZE_AU / this.zoom;
    return (R * Math.log1p(au / sq)) / Math.log1p(OUTER_AU / this.zoom / sq);
  }

  // One orbit, sampled from the ephemeris (it changes so slowly that one sampling serves the whole flight)
  orbit(name) {
    if (!this.orbitCache.has(name)) {
      const pts = [];
      const v = new THREE.Vector3();
      const n = SAMPLES[name] || 160;
      for (let i = 0; i < n; i++) {
        planetPosition(name, this.sim.days + (PERIOD[name] * i) / n, v);
        pts.push(v.clone().multiplyScalar(this.toReal));
      }
      this.orbitCache.set(name, pts);
    }
    return this.orbitCache.get(name);
  }

  draw() {
    if (!this.isOpen || !this.view) return;
    const sim = this.sim;
    const { ctx, w, h } = this.view;
    const cx = w / 2, cy = h / 2;
    const R = Math.min(w, h) / 2 - 26;
    const date = new Date(Date.UTC(2000, 0, 1, 12) + sim.days * 86400000);
    if (this.tab === 'stars') {
      this.dateEl.textContent = `${date.toLocaleDateString('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })} · ${sim.system === SOL ? 'SONNENSYSTEM' : sim.system.name.toUpperCase()}`;
      this.drawNear(ctx, w, h);
      return;
    }
    if (this.tab === 'orbit') {
      this.dateEl.textContent = `${date.toLocaleDateString('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })} ${date.toLocaleTimeString('de-DE', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })} UTC`;
      sim.planner.drawMap(ctx, w, h);
      sim.planner.updatePanel();
      return;
    }
    this.dateEl.textContent = `${date.toLocaleDateString('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })} ${date.toLocaleTimeString('de-DE', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })} UTC`;

    ctx.clearRect(0, 0, w, h);
    // The centre eases over to the body zoomed in on (it moves with it)
    const sunPos = sim.sun.group.position;
    const want = this.focus ? this.focus.group.position.clone().sub(sunPos) : new THREE.Vector3();
    const jump = this.centre.distanceTo(want);
    if (jump * this.km / AU_KM * this.zoom < 0.002) this.centre.copy(want);
    else this.centre.lerp(want, 0.35);
    // Distance rings, for a feeling of scale: 1, 2, 5, 10 ... of what fits at this zoom
    ctx.font = '13px "VT323", monospace';
    ctx.textAlign = 'left';
    const outer = OUTER_AU / this.zoom;
    const rings = [];
    // close in round kilometres (1.000, 10.000, 100.000 km ...), further out round AU
    const unit = outer < 0.1 ? 1 / AU_KM : 1;
    for (let e = -6; e <= 9; e++) [1, 2, 5].forEach((m) => { const au = m * 10 ** e * unit; if (au <= outer * 1.05 && au >= outer / 60) rings.push(au); });
    const keep = this.zoom < 1.05 ? [1, 5, 10, 30, 50] : rings.filter((au) => { const v = au / unit; return Math.round(v / 10 ** Math.floor(Math.log10(v) + 1e-9)) !== 2; });
    keep.forEach((au) => {
      const r = this.radiusAt(au, R);
      ctx.strokeStyle = 'rgba(92, 255, 122, 0.07)';
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(92, 255, 122, 0.3)';
      ctx.fillText(au >= 0.1 ? `${au.toLocaleString('de-DE')} AE` : fmtKm(Math.round(au * AU_KM)), cx + r * 0.707 + 3, cy - r * 0.707 - 3);
    });

    const planets = sim.planets.filter((p) => !p.parent && p !== sim.sun);
    const q = { x: 0, y: 0 };
    // Orbits
    planets.forEach((p) => {
      // Zoomed in on a planet its own orbit runs straight through the middle: left out
      if (p === this.focus && this.zoom > 20) return;
      const pts = this.orbit(p.name);
      const marked = p === sim.target || (sim.target && sim.target.parent === p);
      const minor = !(p.name in PLANET_ORBITS);
      ctx.strokeStyle = marked ? 'rgba(255, 176, 0, 0.45)' : minor ? 'rgba(92, 255, 122, 0.12)' : 'rgba(92, 255, 122, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash(minor && !marked ? [3, 4] : []);
      ctx.beginPath();
      pts.forEach((v, i) => {
        this.project(v, cx, cy, R, q);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    });

    // The Sun and the planets where they are now
    this.items = [];
    // The planet the ship is at (within a tenth of an AU), if any
    const host = sim.frame ? (sim.frame.host || sim.frame.parent || sim.frame) : null;
    this.here = host && host !== sim.sun && host.group.position.distanceTo(sim.shipPos) * this.km < 0.1 * AU_KM ? host : null;
    const rel = new THREE.Vector3();
    [sim.sun, ...planets].forEach((p) => {
      const pos = this.project(rel.copy(p.group.position).sub(sunPos), cx, cy, R, {});
      this.items.push({ p, x: pos.x, y: pos.y });
      const r = DOT[p.name] || 3;
      if (p === sim.sun) {
        const glow = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, r * 3);
        glow.addColorStop(0, 'rgba(255, 236, 170, 0.9)');
        glow.addColorStop(1, 'rgba(255, 200, 80, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = COLOR[p.name] || '#ccc';
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (p.comet) {
        const c = sim.comets.list.find((k) => k.body === p);
        if (c && c.activity > 0.02) {
          const ang = Math.atan2(pos.y - cy, pos.x - cx);
          const len = 10 + 26 * Math.min(1.3, c.activity);
          const g = ctx.createLinearGradient(pos.x, pos.y, pos.x + Math.cos(ang) * len, pos.y + Math.sin(ang) * len);
          g.addColorStop(0, 'rgba(190, 240, 255, 0.85)');
          g.addColorStop(1, 'rgba(190, 240, 255, 0)');
          ctx.strokeStyle = g;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(pos.x, pos.y);
          ctx.lineTo(pos.x + Math.cos(ang) * len, pos.y + Math.sin(ang) * len);
          ctx.stroke();
          ctx.lineWidth = 1;
        }
      }
      if (p.name === 'Saturn') {
        ctx.strokeStyle = 'rgba(230, 210, 154, 0.8)';
        ctx.beginPath();
        ctx.ellipse(pos.x, pos.y, r * 1.9, r * 0.6, -0.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      this.drawMark(ctx, p, pos.x, pos.y, r);
    });

    // Moons, once they stand clear of their planet: on the ring through them round the planet zoomed in on
    planets.forEach((p) => {
      if (!p.moons || !p.moons.length) return;
      const pp = this.items.find((it) => it.p === p);
      p.moons.forEach((m) => {
        const pos = this.project(rel.copy(m.group.position).sub(sunPos), cx, cy, R, {});
        const d = Math.hypot(pos.x - pp.x, pos.y - pp.y);
        if (d < MOON_MIN_PX || pos.x < -40 || pos.y < -40 || pos.x > w + 40 || pos.y > h + 40) return;
        if (p === this.focus) {
          ctx.strokeStyle = m === sim.target ? 'rgba(255, 176, 0, 0.4)' : 'rgba(92, 255, 122, 0.14)';
          ctx.beginPath();
          ctx.arc(pp.x, pp.y, d, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = '#d8d8d0';
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
        this.items.push({ p: m, x: pos.x, y: pos.y });
        this.drawMark(ctx, m, pos.x, pos.y, 2.5);
      });
    });

    // Zoom level, bottom left
    if (this.zoom > 1.05) {
      ctx.font = '14px "VT323", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(92, 255, 122, 0.55)';
      ctx.fillText(`ZOOM ×${Math.round(this.zoom).toLocaleString('de-DE')}${this.focus ? ` · ${displayName(this.focus.name)}` : ''} · Mausrad zurück`, 10, h - 10);
    }

    // Where I am: a triangle; beside a planet its name gets "· du", out in the open it says DU
    this.project(rel.copy(sim.shipPos).sub(sunPos), cx, cy, R, q);
    const near = this.items.some((it) => Math.hypot(it.x - q.x, it.y - q.y) < 14);
    ctx.fillStyle = '#ffb000';
    ctx.strokeStyle = '#ffb000';
    ctx.beginPath();
    ctx.moveTo(q.x, q.y - 7);
    ctx.lineTo(q.x + 5, q.y + 4);
    ctx.lineTo(q.x - 5, q.y + 4);
    ctx.closePath();
    ctx.stroke();
    if (!near) {
      ctx.font = '14px "VT323", monospace';
      ctx.textAlign = 'right';
      ctx.fillText('DU', q.x - 8, q.y + 12);
    }

    this.drawSide();
  }

  // ----- the neighbourhood -------------------------------------------------------------------

  // Every system with what stands for it here: the star of the system the ship is in, else its target
  nearList() {
    const sim = this.sim;
    const here = sim.system;
    return ALL_SYSTEMS.map((sys) => ({
      sys,
      p: sys === here ? sim.sun : sim.stars.targetOf(sys),
      ly: sys.pos.distanceTo(here.pos) / LY_PC,
    })).sort((a, b) => a.ly - b.ly);
  }

  drawNear(ctx, w, h) {
    const sim = this.sim;
    const here = sim.system;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2 + 10;
    const k = ((Math.min(w, h) / 2 - 30) / NEAR_SPAN_LY) * this.nZoom;
    const ca = Math.cos(this.nAz), sa = Math.sin(this.nAz);
    const se = Math.sin(this.nEl), ce = Math.cos(this.nEl);
    // light years relative to the system here, ecliptic axes (+y north) -> screen; also the foot on the plane
    const proj = (pc, out = {}) => {
      const x = (pc.x - here.pos.x) / LY_PC, y = (pc.y - here.pos.y) / LY_PC, z = (pc.z - here.pos.z) / LY_PC;
      const xr = x * ca - z * sa, zr = x * sa + z * ca;
      out.x = cx + xr * k;
      out.y = cy + (zr * se - y * ce) * k;
      out.fy = cy + zr * se * k;
      out.depth = zr * ce + y * se;
      return out;
    };
    // Rings on the plane, every five light years
    ctx.font = '13px "VT323", monospace';
    ctx.textAlign = 'left';
    for (let r = 5; r <= 20; r += 5) {
      ctx.strokeStyle = 'rgba(92, 255, 122, 0.09)';
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * k, Math.max(0.5, r * k * se), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(92, 255, 122, 0.3)';
      ctx.fillText(`${r} Lj`, cx + r * k + 4, cy + 4);
    }
    // Towards Earth's sky: where the ecliptic's spring point lies, as a short arrow on the plane
    this.items = [];
    this.here = sim.sun;
    const list = this.nearList().map((n) => ({ ...n, s: proj(n.sys.pos) }));
    list.sort((a, b) => b.s.depth - a.s.depth);
    const c = new THREE.Color();
    list.forEach(({ sys, p, s }) => {
      if (s.x < -60 || s.x > w + 60 || s.y < -60 || s.y > h + 60) return;
      // the drop line to the plane, and its foot
      ctx.strokeStyle = s.y < s.fy ? 'rgba(92, 255, 122, 0.28)' : 'rgba(92, 255, 122, 0.16)';
      ctx.setLineDash(s.y < s.fy ? [] : [2, 3]);
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x, s.fy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(92, 255, 122, 0.35)';
      ctx.fillRect(s.x - 2, s.fy - 0.5, 4, 1);
      // the star: its colour, its size by its light
      const lum = sys.stars.reduce((a, st) => a + st.L, 0);
      const r = THREE.MathUtils.clamp(2.6 + 1.1 * Math.log10(lum), 1.6, 6.5);
      starColor(sys.stars[0].T, c);
      const css = `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;
      const glow = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r * 3);
      glow.addColorStop(0, `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, 0.45)`);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = css;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fill();
      this.items.push({ p, x: s.x, y: s.y, r, name: (sys === SOL ? 'Sonne' : sys.name) + (sys === here ? ' · du' : '') });
      this.drawMark(ctx, p, s.x, s.y, r, '');
    });
    // Names on top, each where it does not cover another: the marked, the one under the mouse and here first
    const placed = [];
    const first = (it) => (it.p === sim.target ? 0 : it.p === this.hover ? 1 : it.p === sim.sun ? 2 : 3);
    ctx.font = '16px "VT323", monospace';
    this.items.slice().sort((a, b) => first(a) - first(b)).forEach((it) => {
      const tw = ctx.measureText(it.name).width;
      const spots = [[it.r + 5, -it.r - 2, 'left'], [it.r + 5, it.r + 12, 'left'], [-it.r - 5, -it.r - 2, 'right'], [-it.r - 5, it.r + 12, 'right']];
      for (const [dx, dy, align] of spots) {
        const x0 = align === 'left' ? it.x + dx : it.x + dx - tw;
        const box = { x0: x0 - 2, x1: x0 + tw + 2, y0: it.y + dy - 13, y1: it.y + dy + 3 };
        if (placed.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) continue;
        placed.push(box);
        ctx.textAlign = align;
        ctx.fillStyle = it.p === sim.target ? '#ffb000' : (it.p === this.hover ? '#b8ffc6' : 'rgba(92, 255, 122, 0.8)');
        ctx.fillText(it.name, it.x + dx, it.y + dy);
        return;
      }
    });
    // The ship (on a jump, on its way between them)
    const q = proj(sim.obsPc);
    if (q.x > 0 && q.x < w && q.y > 0 && q.y < h && sim.obsPc.distanceTo(here.pos) / LY_PC > 0.02) {
      ctx.strokeStyle = '#ffb000';
      ctx.beginPath();
      ctx.moveTo(q.x, q.y - 7);
      ctx.lineTo(q.x + 5, q.y + 4);
      ctx.lineTo(q.x - 5, q.y + 4);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.font = '14px "VT323", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(92, 255, 122, 0.55)';
    ctx.fillText('Ebene: Ekliptik durch das System hier · Linien zur Ebene · durchgezogen: darüber, gestrichelt: darunter', 10, h - 10);
    this.drawNearSide(list);
  }

  // The marked star's data sheet; the systems as buttons, nearest first
  drawNearSide(list) {
    const sim = this.sim;
    const t = sim.target;
    const sys = t && (t.isStarTarget ? t.sys : t.isStar || t === sim.sun ? sim.system : null);
    if (!sys) {
      this.info.innerHTML = '<p class="sm-dim">Klicke einen Stern an: Daten, Entfernung, Sprung.</p>';
    } else {
      const ly = sys.pos.distanceTo(sim.obsPc) / LY_PC;
      const fromSun = sys.pos.length() / LY_PC;
      const rows = sys.stars.map((st) => `<p><b>${st.name}</b> · ${starKind(st)}<br><span class="sm-dim">${Math.round(st.T).toLocaleString('de-DE')} K · ${fmtSolar(st.R)} R☉ · ${fmtSolar(st.L)} L☉ · ${fmtSolar(st.M)} M☉</span></p>`).join('');
      this.info.innerHTML = `
        <p class="sm-name">${(sys === SOL ? 'Sonnensystem' : sys.name).toUpperCase()}</p>
        ${rows}
        <p>Entfernung <b>${ly < 0.01 ? 'hier' : `${ly.toLocaleString('de-DE', { maximumFractionDigits: 2 })} Lj`}</b>${sys !== SOL ? ` · von der Sonne ${fromSun.toLocaleString('de-DE', { maximumFractionDigits: 2 })} Lj` : ''}</p>
        <p>Licht braucht <b>${ly < 0.01 ? '–' : `${ly.toLocaleString('de-DE', { maximumFractionDigits: 1 })} Jahre`}</b></p>`;
    }
    const chipHtml = list.slice().sort((a, b) => a.ly - b.ly)
      .map(({ sys: s, p }) => `<span class="sm-chip${p === t ? ' sm-sel' : ''}${s === sim.system ? ' sm-host' : ''}" data-body="${p.name}">${s === SOL ? 'Sonne' : s.name}</span>`).join('');
    if (chipHtml !== this.chipHtml) {
      this.chips.innerHTML = chipHtml;
      this.chipHtml = chipHtml;
    }
    this.moonCanvas.classList.add('hidden');
    this.moonItems = [];
  }

  // Name beside a body; brackets round the marked target, a ring round the one under the mouse
  drawMark(ctx, p, x, y, r, label = null) {
    const sim = this.sim;
    const marked = p === sim.target || (sim.target && sim.target.parent === p);
    ctx.font = '16px "VT323", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = marked ? '#ffb000' : (p === this.hover ? '#b8ffc6' : 'rgba(92, 255, 122, 0.8)');
    if (label !== '') ctx.fillText((label || displayName(p.name)) + (p === this.here ? ' · du' : ''), x + r + 5, y - r - 2);
    if (p === this.hover) {
      ctx.strokeStyle = 'rgba(184, 255, 198, 0.8)';
      ctx.beginPath();
      ctx.arc(x, y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (p === sim.target) {
      const s = r + 8, k = 5;
      ctx.strokeStyle = '#ffb000';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
        ctx.moveTo(x + sx * s, y + sy * (s - k));
        ctx.lineTo(x + sx * s, y + sy * s);
        ctx.lineTo(x + sx * (s - k), y + sy * s);
      });
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }

  // The marked body: facts, its moons (or its planet and sister moons) as a small map and as buttons
  drawSide() {
    const sim = this.sim;
    const t = sim.target;
    const host = t ? (t.host || t.parent || t) : null;
    if (!t) {
      this.info.innerHTML = '<p class="sm-dim">Kein Ziel markiert. Klicke einen Planeten an.</p>';
    } else {
      const km = Math.max(0, t.group.position.distanceTo(sim.shipPos) * this.km - t.radius * this.km);
      const kind = t.isCraft ? t.def.kind : t.parent ? `Mond von ${displayName(t.parent.name)}` : (t.info && t.info.kind) || '';
      this.info.innerHTML = `
        <p class="sm-name">${displayName(t.name).toUpperCase()}</p>
        <p class="sm-dim">${kind}</p>
        <p>Entfernung <b>${fmtKm(km)}</b></p>
        <p>Licht braucht <b>${fmtLight(km)}</b></p>`;
    }
    const moons = host && host !== sim.sun ? (host.moons || []).slice().sort((a, b) => a.orbit.a - b.orbit.a) : [];
    // At Earth the big spacecraft as well
    const crafts = host === sim.earth && sim.crafts ? sim.crafts.list.filter((c) => c.major) : [];
    const chipHtml = moons.length
      ? [host, ...moons, ...crafts].map((p) => `<span class="sm-chip${p === t ? ' sm-sel' : ''}${p === host ? ' sm-host' : ''}" data-body="${p.name}">${displayName(p.name)}</span>`).join('')
      : '';
    if (chipHtml !== this.chipHtml) {
      this.chips.innerHTML = chipHtml;
      this.chipHtml = chipHtml;
    }
    this.moonCanvas.classList.toggle('hidden', !moons.length);
    this.moonItems = [];
    if (!moons.length || !this.moonView) return;

    // The moons round their planet, seen from ecliptic north. The direction is true, the distance drawn by its
    // square root, so the inner moons stand clear of the planet
    const { ctx, w, h } = this.moonView;
    const cx = w / 2, cy = h / 2;
    ctx.clearRect(0, 0, w, h);
    const far = Math.sqrt(Math.max(...moons.map((m) => m.orbit.a)) / this.km);
    const span = Math.min(w, h) / 2 - 22;
    const radius = (d) => (Math.sqrt(d) / far) * span;
    ctx.strokeStyle = 'rgba(92, 255, 122, 0.18)';
    moons.forEach((m) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius(m.orbit.a / this.km), 0, Math.PI * 2);
      ctx.stroke();
    });
    const hr = 6;
    ctx.fillStyle = COLOR[host.name] || '#ccc';
    ctx.beginPath();
    ctx.arc(cx, cy, hr, 0, Math.PI * 2);
    ctx.fill();
    this.moonItems.push({ p: host, x: cx, y: cy });
    this.drawMark(ctx, host, cx, cy, hr);
    // Towards the Sun, so the lit side reads
    const toSun = sim.sun.group.position.clone().sub(host.group.position);
    const a = Math.atan2(toSun.z, toSun.x);
    ctx.fillStyle = 'rgba(255, 236, 170, 0.6)';
    ctx.font = '13px "VT323", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('☉', cx + Math.cos(a) * (Math.min(w, h) / 2 - 8), cy + Math.sin(a) * (Math.min(w, h) / 2 - 8) + 4);
    const rel = new THREE.Vector3();
    moons.forEach((m) => {
      rel.copy(m.group.position).sub(host.group.position);
      const d = Math.hypot(rel.x, rel.z) || 1;
      const x = cx + (rel.x / d) * radius(d), y = cy + (rel.z / d) * radius(d);
      ctx.fillStyle = '#d8d8d0';
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      this.moonItems.push({ p: m, x, y });
      this.drawMark(ctx, m, x, y, 2.5);
    });
  }
}
