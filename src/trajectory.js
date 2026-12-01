import * as THREE from 'three';
import { gravityRadius, gravityMu } from './spaceship';
import { flightFloor, atmosphereTop } from './solarSystem';
import { displayName } from './names';

// Where the ship is going to fall. With the stabilizer off the ship coasts on a real trajectory through the
// gravity of whatever is near; this draws it as a line and marks periapsis (PE, lowest point) and, on a closed
// orbit, apoapsis (AP, highest point), so a swing-by, an aerobraking pass or an orbit can be flown on purpose:
// amber for a free pass, green for a stable orbit, cyan where the path dips into an atmosphere, red where it ends
// on the ground. A closed orbit is drawn all the way round; its numbers come from the two-body solution
// (vis-viva), the line itself from stepping through every body's pull.

const STEP = 0.25;        // seconds per integration step
const STEPS = 480;        // two minutes ahead on an open path
const MAX_STEPS = 2880;   // a closed orbit is followed once round, up to twelve minutes
const SAMPLE = 4;         // every fourth step becomes a point of the line
const POINTS = MAX_STEPS / SAMPLE + 2;
const REFRESH = 0.12;

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _d = new THREE.Vector3();

export class Trajectory {
  constructor(game) {
    this.game = game;
    this.timer = 0;
    this.body = null;
    this.info = null;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(POINTS * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffb000, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.line.frustumCulled = false;
    this.line.visible = false;
    this.line.renderOrder = 7;
    game.scene.add(this.line);

    this.marker = this.makeMarker('PE');
    this.apMarker = this.makeMarker('AP');
    this.apRel = new THREE.Vector3();
    this.hasAp = false;
  }

  // A small diamond with its label under it, always the same size on screen
  makeMarker(label) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 96;
    const g = c.getContext('2d');
    g.strokeStyle = '#fff';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(32, 6); g.lineTo(58, 32); g.lineTo(32, 58); g.lineTo(6, 32);
    g.closePath();
    g.stroke();
    g.fillStyle = '#fff';
    g.font = 'bold 26px monospace';
    g.textAlign = 'center';
    g.fillText(label, 32, 90);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: 0xffb000, transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false }));
    sprite.center.set(0.5, 0.667);
    sprite.scale.set(0.035, 0.0525, 1);
    sprite.visible = false;
    sprite.renderOrder = 8;
    this.game.scene.add(sprite);
    return sprite;
  }

  // The body whose gravity dominates here
  dominant(pos) {
    let best = null;
    let bestD = Infinity;
    for (const p of this.game.solarSystem.planets) {
      const d = p.group.position.distanceTo(pos);
      if (d < gravityRadius(p) && d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  update(delta) {
    const g = this.game;
    const ship = g.ship;
    const free = !ship.flightAssist && !ship.autopilotActive;
    const parked = ship.isInParkingOrbit();
    const on = (free || parked) && !g.surface.active && !ship.isWarping && !ship.isDocked && !ship.isDestroyed;
    const body = parked ? ship.orbitBody : on ? this.dominant(ship.position) : null;
    if (!body) {
      this.line.visible = false;
      this.marker.visible = false;
      this.apMarker.visible = false;
      this.info = null;
      this.impact = false;
      this.body = null;
      return;
    }
    this.timer -= delta;
    if (this.timer <= 0 || this.body !== body || this.parked !== parked) {
      this.timer = parked ? REFRESH * 4 : REFRESH;
      this.body = body;
      this.parked = parked;
      this.predict(body);
    }
    // The path is kept relative to the body, so it rides along with it between refreshes
    this.line.position.copy(body.group.position);
    this.line.visible = true;
    this.marker.visible = this.hasMarker;
    if (this.hasMarker) this.marker.position.copy(body.group.position).add(this.markerRel);
    this.apMarker.visible = this.hasAp;
    if (this.hasAp) this.apMarker.position.copy(body.group.position).add(this.apRel);
  }

  // The two-body orbit around `body` for a position and velocity relative to it: periapsis and apoapsis distances
  // from the centre, eccentricity and period, or null for an open path (escape)
  static elements(body, p, v) {
    const mu = gravityMu(body);
    const r = p.length();
    const energy = v.lengthSq() / 2 - mu / r;
    if (energy >= 0) return null;
    const a = -mu / (2 * energy);
    const h = _d.crossVectors(p, v).length();
    const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)));
    return { pe: a * (1 - e), ap: a * (1 + e), period: 2 * Math.PI * Math.sqrt((a * a * a) / mu), e };
  }

  predict(body) {
    const g = this.game;
    const ship = g.ship;
    const planets = g.solarSystem.planets;
    const centre = body.group.position;
    const others = planets.filter((p) => p !== body && p.group.position.distanceTo(centre) < gravityRadius(p) + gravityRadius(body));
    const pos = this.line.geometry.attributes.position;
    const limit = ship.limiterSpeed();
    const floor = body.name === 'Sun' ? body.radius * 1.02 : flightFloor(body);
    const top = body.name === 'Sun' ? 0 : atmosphereTop(body);
    const reach = gravityRadius(body) * 1.15;

    _p.copy(ship.position).sub(centre);
    _v.copy(ship.velocity).sub(body.velocity || _a.set(0, 0, 0));
    // A closed orbit that stays inside this body's reach is followed once round; an open path two minutes ahead
    const orbit = body.name === 'Sun' && !this.parked ? null : Trajectory.elements(body, _p, _v);
    const closed = !!(orbit && orbit.ap < gravityRadius(body));
    const steps = closed ? Math.min(MAX_STEPS, Math.ceil(orbit.period / STEP / SAMPLE) * SAMPLE + SAMPLE) : STEPS;
    let maxD = _p.length();
    this.apRel.copy(_p);
    let minD = _p.length();
    let minT = 0;
    let n = 0;
    let end = 'coast';
    let airT = -1;
    this.markerRel = this.markerRel || new THREE.Vector3();
    this.markerRel.copy(_p);
    pos.setXYZ(n++, _p.x, _p.y, _p.z);
    for (let i = 1; i <= steps; i++) {
      const d = _p.length();
      _a.copy(_p).multiplyScalar(-body.data.gravity * (body.radius / d) ** 2 / d);
      for (const o of others) {
        _d.copy(o.group.position).sub(centre).sub(_p);
        const od = _d.length();
        if (od < gravityRadius(o) && od > o.radius * 0.5) _a.addScaledVector(_d, o.data.gravity * (o.radius / od) ** 2 / od);
      }
      _v.addScaledVector(_a, STEP);
      if (_v.length() > limit) _v.setLength(limit);
      _p.addScaledVector(_v, STEP);
      const nd = _p.length();
      if (nd < minD) {
        minD = nd;
        minT = i * STEP;
        this.markerRel.copy(_p);
      }
      if (nd > maxD) {
        maxD = nd;
        this.apRel.copy(_p);
      }
      if (airT < 0 && top > body.radius && nd < top) airT = i * STEP;
      if (i % SAMPLE === 0) pos.setXYZ(n++, _p.x, _p.y, _p.z);
      if (nd <= floor) { end = 'impact'; minT = i * STEP; this.markerRel.copy(_p); break; }
      if (nd > reach) { end = 'escape'; break; }
    }
    pos.needsUpdate = true;
    this.line.geometry.setDrawRange(0, n);

    const km = (dist) => Math.max(0, Math.round((dist - body.radius) * (body.data.realRadius / body.radius))).toLocaleString('de-DE');
    const name = displayName(body.name);
    const ground = !!(body.name !== 'Sun' && end === 'impact' && top <= body.radius);
    const air = airT >= 0;
    this.impact = ground || (body.name === 'Sun' && end === 'impact');
    const color = this.impact ? 0xff3b2f : air ? 0x40e0ff : 0xffb000;
    this.line.material.color.setHex(color);
    this.marker.material.color.setHex(color);
    // On a closed orbit PE and AP come from the exact two-body solution; on a near-circle they mean nothing
    const stable = closed && !air && end !== 'impact';
    const round = closed && orbit.e < 0.02;
    if (closed && end !== 'impact') {
      this.markerRel.setLength(orbit.pe);
      this.apRel.setLength(orbit.ap);
    }
    this.hasMarker = (minT > 1 || closed) && !(stable && round);
    this.hasAp = stable && !round;
    if (stable) {
      this.line.material.color.setHex(0x7dff9a);
      this.marker.material.color.setHex(0x7dff9a);
    }
    this.apMarker.material.color.setHex(stable ? 0x7dff9a : color);
    const lap = (t) => {
      const sec = Math.round(t);
      return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    };
    if (ground || (body.name === 'Sun' && end === 'impact')) this.info = `KOLLISIONSKURS ${name.toUpperCase()} · ${Math.round(minT)} s`;
    else if (air) this.info = `ATMOSPHÄRE ${name.toUpperCase()} in ${Math.round(airT)} s · tiefster Punkt ${km(Math.max(minD, floor))} km`;
    else if (stable && this.parked) this.info = `PARKORBIT ${name.toUpperCase()} · ${km(orbit.pe)} km · Umlauf ${lap(orbit.period)} min`;
    else if (stable && round) this.info = `KREISBAHN ${name.toUpperCase()} · ${km((orbit.pe + orbit.ap) / 2)} km · Umlauf ${lap(orbit.period)} min`;
    else if (stable) this.info = `ORBIT ${name.toUpperCase()} · PE ${km(orbit.pe)} km · AP ${km(orbit.ap)} km · Umlauf ${lap(orbit.period)} min`;
    else if (minT > 1) this.info = `NÄCHSTER PUNKT ${km(minD)} km über ${name} · ${Math.round(minT)} s`;
    else this.info = end === 'escape' ? `FLUCHTBAHN · ${name} bleibt zurück` : `STEIGFLUG · ${km(minD)} km über ${name}`;
  }
}
