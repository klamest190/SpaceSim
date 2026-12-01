import * as THREE from 'three';
import { sfx } from './sfx';
import { displayName } from './names';

// Docking by hand. Every orbiting station keeps one face to its planet (like a real station held by the gravity
// gradient) and carries a docking arm on the far side, the side the autopilot already waits on. Out along that
// arm runs the approach corridor: a cone of sequenced lead-in lights, chasing towards the collar at its end.
// Inside the station's reach the stabilizer flies relative to the corridor (the station's orbit is a rotating
// frame), and near it the ship drops into precision mode: a gentle top speed, fine thrust, Space / Shift for up
// and down, guns safed. Fly the nose through the collar slowly and centred, and the clamps take the ship: free,
// and good for the flying skill. Too fast or skewed and the ship bounces off the collar. Anyone who'd rather
// not can call the station's pilot with G, for a fee.
//
// Distances on the docking display are in metres (1 unit = 10 m, the same scale as the walkable ship).

export const gateDistance = (st) => st.size + 11; // centre of the docking collar from the station's centre
export const DOCK_ZONE = 140;       // from the collar: display, lights, precision mode
export const DOCK_SPEED = 5;        // precision mode top speed, units/s
const CAPTURE_RADIUS = 2.0;         // how far off the axis the clamps still reach
const CAPTURE_SPEED = 1.0;          // closing speed the clamps can take
const CAPTURE_LATERAL = 0.8;        // sideways drift they can take
const CAPTURE_ALIGN = Math.cos(THREE.MathUtils.degToRad(20));
const SOFT_SPEED = 0.35;            // below this the docking counts as butter-smooth
const CRASH_SPEED = 2.0;            // above this a bump damages the hull
const COLLAR_RADIUS = 3.2;
const LIGHT_ROWS = 4;
const LIGHT_STEPS = 12;
const LIGHT_SPACING = 7;
const M = 10;                       // metres per unit

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const Z = new THREE.Vector3(0, 0, 1);

// The station the ship flies relative to: the targeted one within ten station sizes, else any within six
export function approachStation(ship, solarSystem) {
  const t = ship.targetObject;
  if (t && t.kind === 'station' && !t.hidden && t.mesh.position.distanceTo(ship.position) < t.size * 10) return t;
  let best = null;
  let bestD = Infinity;
  for (const st of solarSystem.stations) {
    if (st.hidden) continue;
    const d = st.mesh.position.distanceTo(ship.position);
    if (d < st.size * 6 && d < bestD) {
      best = st;
      bestD = d;
    }
  }
  return best;
}

// Unit vector from the station's body out through the station: the docking side
export function stationAxis(st, solarSystem, out = new THREE.Vector3()) {
  const parent = solarSystem.planets[st.planetIndex];
  out.copy(st.mesh.position).sub(parent.group.position);
  return out.lengthSq() > 1e-9 ? out.normalize() : out.set(1, 0, 0);
}

// Velocity of a point at `pos` riding along with the station's orbit (the corridor turns with it)
export function corridorVelocity(st, solarSystem, pos, out = new THREE.Vector3()) {
  const parent = solarSystem.planets[st.planetIndex];
  if (!st.omega || !parent.velocity) return out.copy(st.velocity || out.set(0, 0, 0));
  out.subVectors(pos, parent.group.position);
  return out.crossVectors(st.omega, out).add(parent.velocity);
}

function el(tag, cls, parent, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  parent.appendChild(e);
  return e;
}

// Round soft light, for the corridor lamps
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.65)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class Docking {
  constructor(game) {
    this.game = game;
    this.time = 0;
    this.station = null;
    this.state = 'far';
    this.messageTimer = 0;
    this.refusalTimer = 0;
    this.refusal = null;
    this.contactCooldown = 0;

    const tex = glowTexture();
    const lamp = (color, hdr) => new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(color).multiplyScalar(hdr), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.mats = {
      lead: lamp(0xd8ecff, 0.85),
      ok: lamp(0x40ff70, 1.4),
      warn: lamp(0xffb000, 1.4),
      bad: lamp(0xff3020, 1.4),
      idle: lamp(0xfff2d8, 0.9),
    };
    this.hullMat = new THREE.MeshStandardMaterial({ color: 0x8c9198, metalness: 0.65, roughness: 0.45 });
    this.trimMat = new THREE.MeshStandardMaterial({ color: 0xc8a040, metalness: 0.5, roughness: 0.5 });
    this.ports = new Map();
    game.solarSystem.stations.forEach((st) => this.ports.set(st, this.buildPort(st)));
    this.buildHud();
  }

  // ----- the hardware: arm, collar, lights ---------------------------------------------------------

  buildPort(st) {
    const port = new THREE.Group();
    const g = gateDistance(st);
    // The arm and its collar; pirate outposts (which don't keep a face to their planet) only get the lights
    if (!st.def.outpost) {
      const start = st.size * 0.35;
      const len = g - 1.8 - start;
      const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.2, len, 16, 1), this.hullMat);
      boom.rotation.x = Math.PI / 2;
      boom.position.z = start + len / 2;
      port.add(boom);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(COLLAR_RADIUS, 0.42, 10, 40), this.hullMat);
      collar.position.z = g - 1.8;
      port.add(collar);
      const lip = new THREE.Mesh(new THREE.TorusGeometry(COLLAR_RADIUS - 0.45, 0.12, 6, 40), this.trimMat);
      lip.position.z = g - 1.5;
      port.add(lip);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.28, COLLAR_RADIUS - 1.0, 0.5), this.hullMat);
        spoke.position.set(Math.cos(a) * (COLLAR_RADIUS + 0.9) / 2, Math.sin(a) * (COLLAR_RADIUS + 0.9) / 2, g - 1.9);
        spoke.rotation.z = a - Math.PI / 2;
        port.add(spoke);
      }
    }
    // Four lamps on the collar: green, amber or red for whether the clamps would take the ship as it is flying now
    const gate = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const s = new THREE.Sprite(this.mats.idle);
      s.position.set(Math.cos(a) * COLLAR_RADIUS, Math.sin(a) * COLLAR_RADIUS, g - 1.8);
      s.scale.setScalar(1.5);
      port.add(s);
      gate.push(s);
    }
    // The lead-in: four rows of lamps on a cone that narrows to the collar, a pulse running down them
    const lead = [];
    for (let r = 0; r < LIGHT_ROWS; r++) {
      const a = (r / LIGHT_ROWS) * Math.PI * 2 + Math.PI / 4;
      for (let i = 0; i < LIGHT_STEPS; i++) {
        const along = (i + 1) * LIGHT_SPACING;
        const rad = COLLAR_RADIUS + along * 0.11;
        const s = new THREE.Sprite(this.mats.lead);
        s.position.set(Math.cos(a) * rad, Math.sin(a) * rad, g - 1.8 + along);
        port.add(s);
        lead.push({ sprite: s, step: i });
      }
    }
    port.visible = false;
    st.mesh.add(port);
    return { port, gate, lead, axisLocal: new THREE.Vector3() };
  }

  // Point the port's +z along the docking axis, seen from inside the station's (possibly turning) frame
  alignPort(st, entry, axis) {
    _a.copy(axis).applyQuaternion(_q.copy(st.mesh.quaternion).invert());
    entry.port.quaternion.setFromUnitVectors(Z, _a);
  }

  // ----- the display -------------------------------------------------------------------------------

  buildHud() {
    const root = document.getElementById('hud') || document.body;
    this.hud = el('div', 'dock-display hidden', root);
    this.hudTitle = el('div', 'dock-title', this.hud);
    const grid = el('div', 'dock-grid', this.hud);
    const ils = el('div', 'dock-ils', grid);
    el('i', 'dock-ils-h', ils);
    el('i', 'dock-ils-v', ils);
    el('i', 'dock-ils-ring', ils);
    this.ilsDot = el('b', 'dock-ils-dot', ils);
    const nums = el('div', 'dock-nums', grid);
    const row = (label) => {
      const r = el('div', 'dock-row', nums);
      el('span', null, r, label);
      return el('b', null, r);
    };
    this.vDist = row('ABSTAND');
    this.vClose = row('ANNÄHERUNG');
    this.vRec = row('SOLL');
    this.vOff = row('VERSATZ');
    this.vAlign = row('LAGE');
    this.hudStatus = el('div', 'dock-status', this.hud);
    this.hudKeys = el('div', 'dock-keys', this.hud);
    this.marker = el('div', 'dock-gate-marker hidden', root);
    this.shown = false;
  }

  hideHud() {
    if (!this.shown) return;
    this.shown = false;
    this.hud.classList.add('hidden');
    this.marker.classList.add('hidden');
  }

  // ----- every frame -------------------------------------------------------------------------------

  update(delta) {
    const g = this.game;
    const ship = g.ship;
    this.time += delta;
    this.messageTimer = Math.max(0, this.messageTimer - delta);
    this.contactCooldown = Math.max(0, this.contactCooldown - delta);
    const flying = !ship.isDocked && !ship.isDestroyed && !ship.isWarping && !g.surface.active && !g.onFoot.active;
    const st = flying ? ship.frameStation : null;

    if (st !== this.station) {
      if (this.station) this.ports.get(this.station).port.visible = false;
      this.station = st;
      this.refusalTimer = 0;
    }
    if (!st) {
      ship.dockingMode = false;
      this.hideHud();
      return;
    }

    const ss = g.solarSystem;
    const axis = stationAxis(st, ss, new THREE.Vector3());
    const gate = st.mesh.position.clone().addScaledVector(axis, gateDistance(st));
    const rel = ship.position.clone().sub(gate);
    const along = rel.dot(axis);
    const lat = rel.clone().addScaledVector(axis, -along);
    const offset = lat.length();
    const relVel = ship.velocity.clone().sub(corridorVelocity(st, ss, ship.position, _b));
    const closing = -relVel.dot(axis);
    const latSpeed = _c.copy(relVel).addScaledVector(axis, closing).length();
    const fwd = _a.set(0, 0, -1).applyQuaternion(ship.quaternion);
    const align = -fwd.dot(axis);
    const dist = rel.length();

    // The station's word on docking, asked twice a second (it looks through the hostiles around)
    this.refusalTimer -= delta;
    if (this.refusalTimer <= 0) {
      this.refusalTimer = 0.5;
      this.refusal = g.dockRefusal(st);
    }

    const hostile = g.hostilesNear(800);
    const inZone = dist < DOCK_ZONE;
    const corridorRadius = COLLAR_RADIUS + Math.max(0, along) * 0.11;
    const inCorridor = along > -1 && along < DOCK_ZONE && offset < corridorRadius;
    // Precision mode only in the corridor (whoever just flies past a station keeps full speed); once in, it holds
    // until the ship is well clear of the corridor, so drifting off the axis on the final metres doesn't undo it
    const nearCorridor = inZone && along > -2 && offset < corridorRadius * 2.5;
    ship.dockingMode = !hostile && !ship.autopilotActive && (inZone && inCorridor || (ship.dockingMode && nearCorridor));
    const rec = THREE.MathUtils.clamp(0.4 + along * 0.06, 0.6, DOCK_SPEED);
    const okSpeed = closing <= CAPTURE_SPEED && latSpeed <= CAPTURE_LATERAL;
    const okAlign = align > CAPTURE_ALIGN;
    let state;
    if (this.refusal) state = 'denied';
    else if (hostile) state = 'hostile';
    else if (!inCorridor) state = 'outside';
    else if (!okAlign) state = 'tilt';
    else if (closing > rec * 1.6 || (along < 8 && !okSpeed)) state = 'fast';
    else state = 'ok';
    this.state = state;

    // The clamps, or the collar's bumpers
    if (!ship.autopilotActive && flying) {
      const atCollar = along < 1.2 && along > -1.5;
      // Only a ship moving in, and not one just bounced off the collar
      if (atCollar && offset < CAPTURE_RADIUS && okSpeed && okAlign && closing > 0.05 && this.contactCooldown <= 0 && !this.refusal && !hostile) {
        this.capture(st, closing);
        return;
      }
      if (along < -0.3 && along > -6 && offset < COLLAR_RADIUS + 1.3) this.contact(st, axis, gate, lat, relVel, closing, offset, okAlign);
    }

    this.updateLights(st, axis, state, dist);
    this.updateHud(st, { along, offset, closing, latSpeed, align, rec, lat, gate, state, inZone, inCorridor, dist });
  }

  // Bounced off the collar: back out along the axis, maybe a dent
  contact(st, axis, gate, lat, relVel, closing, offset, okAlign) {
    const g = this.game;
    const ship = g.ship;
    const base = corridorVelocity(st, g.solarSystem, ship.position, _b);
    ship.position.copy(gate).add(lat).addScaledVector(axis, 0.25);
    const sideways = _c.copy(relVel).addScaledVector(axis, closing).multiplyScalar(0.4);
    ship.velocity.copy(base).add(sideways).addScaledVector(axis, Math.max(0.4, closing * 0.35));
    ship.throttle = 0;
    ship.shake = Math.max(ship.shake, Math.min(0.8, 0.2 + closing * 0.15));
    const repeat = this.contactCooldown > 0;
    this.contactCooldown = 1.2;
    if (repeat) return;
    const point = gate.clone().add(lat).addScaledVector(axis, -1.5);
    if (closing > CRASH_SPEED) {
      sfx.crash();
      ship.applyHit((closing - CRASH_SPEED) * 9, point, { name: displayName(st.name) }, null, 'ram');
    } else {
      sfx.hitConfirm(true);
    }
    const why = this.refusal ? 'Klammern gesperrt' : closing > CAPTURE_SPEED ? `zu schnell (${(closing * M).toFixed(1).replace('.', ',')} m/s)` : !okAlign ? 'schräg angeflogen' : offset >= CAPTURE_RADIUS ? 'nicht mittig' : 'seitliche Drift';
    g.hud.toast(`Kontakt am Andockkragen: ${why}`, closing > CRASH_SPEED ? 'bad' : 'warn');
  }

  // The clamps take the ship
  capture(st, closing) {
    const g = this.game;
    const ship = g.ship;
    ship.dockingMode = false;
    this.hideHud();
    this.ports.get(st).port.visible = false;
    this.station = null;
    g.dockShip({ station: st, manual: true });
    if (!ship.isDocked) return;
    const soft = closing < SOFT_SPEED;
    g.story.gain('flug', soft ? 16 : 10);
    g.hud.toast(soft ? `Butterweich angedockt (${(closing * M).toFixed(1).replace('.', ',')} m/s) · Fliegen +16` : `Selbst angedockt · keine Lotsengebühr · Fliegen +10`, 'gain');
    if (!g.story.has('selbstAngedockt')) {
      g.story.set('selbstAngedockt');
      g.story.log(`Zum ersten Mal ohne Lotsen angedockt, an der ${displayName(st.name)}.`, 'skill');
    }
  }

  updateLights(st, axis, state, dist) {
    const entry = this.ports.get(st);
    const show = dist < DOCK_ZONE * 2.2;
    entry.port.visible = show;
    if (!show) return;
    this.alignPort(st, entry, axis);
    const mat = state === 'ok' ? this.mats.ok : state === 'fast' || state === 'tilt' ? this.mats.warn : state === 'denied' || state === 'hostile' ? this.mats.bad : this.mats.idle;
    // Red and amber blink, green and idle burn steadily
    const blink = (mat === this.mats.bad || mat === this.mats.warn) && (this.time * 2.5) % 1 > 0.6;
    entry.gate.forEach((s) => {
      s.material = mat;
      s.visible = !blink;
    });
    // A pulse running in towards the collar, twice a second, over a steady low glow
    const head = (1 - ((this.time * 0.9) % 1)) * LIGHT_STEPS;
    // Lamps right beside the camera would swell into blobs: they shrink when close
    const cam = this.game.camera.position;
    entry.lead.forEach(({ sprite, step }) => {
      const d = step - head;
      const pulse = d > -0.5 && d < 1.6 ? 1 - Math.abs(d - 0.5) / 1.1 : 0;
      const near = THREE.MathUtils.clamp(sprite.getWorldPosition(_c).distanceTo(cam) / 18, 0.12, 1);
      sprite.scale.setScalar((0.32 + 0.75 * Math.max(0, pulse)) * near);
    });
  }

  updateHud(st, s) {
    const g = this.game;
    const ship = g.ship;
    // Shown on the approach: in the corridor, close to the collar, or with this station as the target
    const wanted = s.inCorridor || ship.dockingMode || s.dist < 60 || (ship.targetObject === st && s.dist < DOCK_ZONE * 1.3);
    const show = wanted && !g.ui.navMap.isOpen && !g.ui.helpPage;
    if (!show) {
      this.hideHud();
      return;
    }
    if (!this.shown) {
      this.shown = true;
      this.hud.classList.remove('hidden');
    }
    const fee = g.pilotFee();
    this.hudTitle.textContent = `ANDOCKEN · ${displayName(st.name).toUpperCase()}`;
    const m = (u) => `${Math.round(u * M).toLocaleString('de-DE')} m`;
    const ms = (u) => `${(Math.abs(u) < 0.005 ? 0 : u * M).toFixed(1).replace('.', ',')} m/s`;
    this.vDist.textContent = m(Math.max(0, s.along));
    this.vClose.textContent = ms(s.closing);
    this.vClose.className = s.closing <= s.rec * 1.1 ? 'ok' : s.closing <= s.rec * 1.6 ? 'warn' : 'bad';
    this.vRec.textContent = `≤ ${ms(Math.min(s.rec, s.along < 8 ? CAPTURE_SPEED : s.rec))}`;
    this.vOff.textContent = m(s.offset);
    this.vOff.className = s.offset < CAPTURE_RADIUS ? 'ok' : s.offset < COLLAR_RADIUS + s.along * 0.11 ? 'warn' : 'bad';
    const tilt = Math.round(THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(s.align, -1, 1))));
    this.vAlign.textContent = `${tilt}°`;
    this.vAlign.className = s.align > CAPTURE_ALIGN ? 'ok' : 'bad';

    // Where the axis is, seen from the ship: the dot is the collar's centre line, the cross the ship
    const right = _a.set(1, 0, 0).applyQuaternion(ship.quaternion);
    const up = _b.set(0, 1, 0).applyQuaternion(ship.quaternion);
    const k = 34 / 6;
    const dx = THREE.MathUtils.clamp(-s.lat.dot(right) * k, -36, 36);
    const dy = THREE.MathUtils.clamp(s.lat.dot(up) * k, -36, 36);
    this.ilsDot.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    this.ilsDot.className = `dock-ils-dot ${s.offset < CAPTURE_RADIUS ? 'ok' : 'warn'}`;

    const STATUS = {
      denied: ['ANDOCKEN VERWEIGERT', 'bad'],
      hostile: ['FEINDKONTAKT · KORRIDOR GESPERRT', 'bad'],
      outside: ['AUSSERHALB DES KORRIDORS · DEN LEITLICHTERN FOLGEN', 'warn'],
      tilt: ['NASE AUF DEN ANDOCKKRAGEN RICHTEN', 'warn'],
      fast: ['ZU SCHNELL · BREMSEN MIT S', 'bad'],
      ok: [s.along < 15 ? 'KLAMMERN BEREIT · LANGSAM HINEIN' : 'IM KORRIDOR · FREIGABE', 'ok'],
    };
    const [text, cls] = STATUS[s.state];
    this.hudStatus.textContent = text;
    this.hudStatus.className = `dock-status ${cls}`;
    const keys = ship.autopilotActive
      ? `X selbst fliegen · G Lotse${fee ? ` (${fee} Cr)` : ''}`
      : `W/S Tempo · Q/E seitlich · Leertaste/Umschalt hoch/runter
G Lotse${fee ? ` (${fee} Cr)` : ''}`;
    if (this.hudKeys.textContent !== keys) this.hudKeys.textContent = keys;

    // A bracket on the collar itself
    const p = s.gate.clone().project(g.camera);
    const onScreen = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1;
    this.marker.classList.toggle('hidden', !onScreen);
    if (onScreen) {
      const x = (p.x * 0.5 + 0.5) * window.innerWidth;
      const y = (-p.y * 0.5 + 0.5) * window.innerHeight;
      this.marker.style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px)`;
      this.marker.dataset.state = s.state;
    }
  }
}
