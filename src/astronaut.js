import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { patchMoonShadow, SHADOW_LAYER } from './moonShadow';

// The astronaut in a lunar EVA suit, in metres round the middle of the body, facing -Z, soles 1,23 m down.
//
// Built like the real thing rather than a toy: a soft suit of white beta cloth over a quilted layer, with
// convolute bellows at shoulders, elbows, waist, knees and ankles, metal bearing rings at neck and wrists, a hard
// helmet shell with the gold sun visor down, a life-support backpack with its cover and the oxygen purge unit on
// top, the control box on the chest with its two hoses, overshoes with ribbed soles, and grey lunar dust that
// climbs up the legs. A skeleton of pivots (hips, knees, ankles, shoulders, elbows) lets it walk, lope, hop, land
// and hang in weightlessness; in the view through the visor the helmet is hidden and you see your own arms, chest
// and boots.

const SOLE = 1.23;

// ----- cloth: a fine weave, quilting seams and a little puckering, as a normal map ----------------------------

let clothCache = null;
function clothMaps() {
  if (clothCache) return clothCache;
  const N = 256;
  const h = new Float32Array(N * N);
  const rnd = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // weave: over-under threads
      const wx = Math.sin((x / N) * Math.PI * 2 * 48), wy = Math.sin((y / N) * Math.PI * 2 * 48);
      let v = 0.06 * (wx * 0.5 + 0.5) * (wy > 0 ? 1 : 0.6) + 0.06 * (wy * 0.5 + 0.5) * (wx > 0 ? 0.6 : 1);
      // quilted panels: stitched seams sink in, the cloth between puffs out a little
      const qx = (x % 64) / 64, qy = (y % 86) / 86;
      const pad = Math.sin(qx * Math.PI) * Math.sin(qy * Math.PI);
      v += 0.9 * Math.pow(pad, 0.6);
      if (x % 64 < 2 || y % 86 < 2) v -= 0.4;
      v += (rnd(x, y) - 0.5) * 0.12;
      h[y * N + x] = v;
    }
  }
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(N, N);
  const at = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 1.4;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 1.4;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * N + x) * 4;
      img.data[i] = (-dx / l * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255;
      img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const normal = new THREE.CanvasTexture(cv);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(1, 1);
  normal.anisotropy = 4;
  clothCache = { normal };
  return clothCache;
}

// ----- shapes -----------------------------------------------------------------------------------------------

// A soft limb hanging down from its pivot: a tube from radius r0 at the top to r1 at length len, with convolute
// ribs over the given stretches (0..1 along it) and a few loose folds in the cloth
function limb(len, r0, r1, ribs = [], { flatZ = 1, folds = 0.004, cap = true } = {}) {
  const pts = [];
  const M = 48;
  for (let i = 0; i <= M; i++) {
    const t = i / M;
    let r = THREE.MathUtils.lerp(r0, r1, t);
    // rounded ends
    if (cap) {
      const e0 = Math.min(1, t / 0.06), e1 = Math.min(1, (1 - t) / 0.06);
      r *= Math.sqrt(1 - (1 - e0) ** 2) * Math.sqrt(1 - (1 - e1) ** 2);
    }
    for (const [a, b, n] of ribs) {
      if (t >= a && t <= b) r += 0.011 * Math.sin(((t - a) / (b - a)) * Math.PI * n) ** 2;
    }
    pts.push(new THREE.Vector2(Math.max(r, 0.0005), -t * len));
  }
  const geo = new THREE.LatheGeometry(pts, 28);
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const ang = Math.atan2(v.z, v.x);
    // loose cloth: slow folds round and along the limb
    const k = 1 + (folds * (Math.sin(ang * 3 + v.y * 23) + 0.6 * Math.sin(ang * 5 - v.y * 37))) / Math.max(r0, 0.05);
    v.x *= k;
    v.z *= k * flatZ;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

// A body of revolution from (radius, height) pairs, top to bottom, squashed front to back
function profile(pairs, flatZ, folds) {
  const pts = pairs.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, 36);
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const ang = Math.atan2(v.z, v.x);
    const k = 1 + folds * (Math.sin(ang * 4 + v.y * 19) + 0.5 * Math.sin(ang * 7 - v.y * 31));
    p.setXYZ(i, v.x * k, v.y, v.z * k * flatZ);
  }
  geo.computeVertexNormals();
  return geo;
}

// A tube along a curve of points
function hose(points, r) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(curve, 24, r, 10, false);
}

// ----- the build ----------------------------------------------------------------------------------------------

export function buildAstronaut() {
  const { normal } = clothMaps();
  const root = new THREE.Group();
  const mats = [];
  const M = (o, cloth = false) => {
    const m = new THREE.MeshStandardMaterial(o);
    if (cloth) {
      m.normalMap = normal;
      m.normalScale = new THREE.Vector2(0.55, 0.55);
      m.vertexColors = true;
    }
    mats.push(m);
    return m;
  };
  // White beta cloth; the vertex colours carry the dust (grey from the boots up)
  const cloth = M({ color: 0xffffff, roughness: 0.92, metalness: 0 }, true);
  const shell = M({ color: 0xeeece6, roughness: 0.38, metalness: 0.05 });
  const steel = M({ color: 0xb8bcc0, roughness: 0.32, metalness: 0.85 });
  const dark = M({ color: 0x2a2c2f, roughness: 0.55, metalness: 0.3 });
  const red = M({ color: 0xb0262a, roughness: 0.4, metalness: 0.5 });
  const blue = M({ color: 0x2b55a8, roughness: 0.4, metalness: 0.5 });
  const glove = M({ color: 0xd9dcde, roughness: 0.75, metalness: 0 }, true);
  const tip = M({ color: 0x4f6f97, roughness: 0.6, metalness: 0 });
  const rubber = M({ color: 0x55585c, roughness: 0.95, metalness: 0 });
  const grey = M({ color: 0x8e9297, roughness: 0.55, metalness: 0.35 });
  const visor = M({ color: 0xe0b04a, roughness: 0.07, metalness: 1.0, envMapIntensity: 2.2 });
  const glass = M({ color: 0x0b0d10, roughness: 0.05, metalness: 0.9 });
  const lampGreen = new THREE.MeshBasicMaterial({ color: 0x40ff80 });
  const lampAmber = new THREE.MeshBasicMaterial({ color: 0xffb000 });

  const piv = {};
  // A pivot at a point given in the body's rest coordinates
  const pivot = (name, parent, at) => {
    const g = new THREE.Group();
    g.userData.at = new THREE.Vector3(...at);
    g.position.copy(g.userData.at).sub(parent.userData.at || new THREE.Vector3());
    parent.add(g);
    piv[name] = g;
    return g;
  };
  root.userData.at = new THREE.Vector3();
  const add = (parent, geo, mat, at, rot, scale) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...at).sub(parent.userData.at);
    if (rot) m.rotation.set(...rot);
    if (scale) m.scale.set(...scale);
    parent.add(m);
    return m;
  };

  const hips = pivot('hips', root, [0, 0, 0]);
  const torso = pivot('torso', hips, [0, -0.1, 0]);
  const head = pivot('head', torso, [0, 0.43, 0]);

  // --- torso: the hard upper torso under the cloth, waist bellows, the brief
  add(torso, profile([[0.001, 0.45], [0.11, 0.445], [0.15, 0.415], [0.18, 0.36], [0.19, 0.24], [0.182, 0.1], [0.165, 0.0], [0.155, -0.06], [0.001, -0.07]], 0.74, 0.012), cloth, [0, 0, 0]);
  add(torso, limb(0.14, 0.155, 0.15, [[0.05, 0.95, 4]], { flatZ: 0.76, folds: 0.002, cap: false }), cloth, [0, -0.03, 0]);
  add(hips, limb(0.26, 0.16, 0.13, [], { flatZ: 0.82, folds: 0.003 }), cloth, [0, -0.12, 0]);
  // shoulders: a broad yoke
  add(torso, new THREE.SphereGeometry(0.175, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), cloth, [0, 0.29, 0], null, [1.25, 0.6, 0.85]);
  // neck ring with its latch
  add(torso, new THREE.TorusGeometry(0.115, 0.018, 10, 32), steel, [0, 0.43, 0], [Math.PI / 2, 0, 0]);
  add(torso, new THREE.CylinderGeometry(0.118, 0.13, 0.04, 32, 1, true), red, [0, 0.41, 0]);
  // chest control box (dials, switches, the two status lamps)
  add(torso, new RoundedBoxGeometry(0.25, 0.12, 0.09, 2, 0.015), shell, [0, 0.2, -0.165]);
  add(torso, new THREE.BoxGeometry(0.2, 0.05, 0.005), dark, [0, 0.22, -0.212]);
  [-0.08, -0.03, 0.03, 0.08].forEach((x, i) => {
    add(torso, new THREE.CylinderGeometry(0.012, 0.012, 0.02, 12), i % 2 ? grey : dark, [x, 0.17, -0.215], [Math.PI / 2, 0, 0]);
  });
  add(torso, new THREE.BoxGeometry(0.018, 0.01, 0.004), lampGreen, [-0.06, 0.235, -0.215]);
  add(torso, new THREE.BoxGeometry(0.018, 0.01, 0.004), lampAmber, [0.06, 0.235, -0.215]);
  // connectors on the chest and the hoses to the backpack
  [[-1, blue], [1, red]].forEach(([s, mat]) => {
    add(torso, new THREE.CylinderGeometry(0.026, 0.026, 0.035, 16), mat, [s * 0.09, 0.06, -0.165], [Math.PI / 2, 0, 0]);
    add(torso, hose([[s * 0.09, 0.06, -0.18], [s * 0.15, 0.0, -0.19], [s * 0.2, -0.04, -0.1], [s * 0.21, 0.0, 0.06], [s * 0.2, 0.04, 0.17]], 0.016), grey, [0, 0, 0]);
  });

  // --- the backpack: cover, purge unit on top, its frame, the jetpack's nozzles at the corners
  add(torso, new RoundedBoxGeometry(0.47, 0.6, 0.23, 3, 0.05), cloth, [0, 0.12, 0.27]);
  add(torso, new RoundedBoxGeometry(0.4, 0.15, 0.2, 2, 0.04), cloth, [0, 0.5, 0.25]);
  add(torso, new THREE.BoxGeometry(0.49, 0.018, 0.24), grey, [0, 0.42, 0.27]);
  add(torso, new THREE.BoxGeometry(0.03, 0.6, 0.03), grey, [-0.245, 0.12, 0.17]);
  add(torso, new THREE.BoxGeometry(0.03, 0.6, 0.03), grey, [0.245, 0.12, 0.17]);
  add(torso, new THREE.CylinderGeometry(0.006, 0.006, 0.32, 6), steel, [0.17, 0.72, 0.3]);
  [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([sx, sy]) => {
    add(torso, new THREE.CylinderGeometry(0.018, 0.026, 0.05, 10), dark, [sx * 0.25, sy * 0.27 + 0.12, 0.36], [0, 0, (sx * Math.PI) / 2]);
  });

  // --- helmet: the hard shell over the clear bubble, the gold visor down, the side blinders
  const helmet = new THREE.Group();
  helmet.userData.at = head.userData.at;
  head.add(helmet);
  const hc = [0, 0.565, 0.0];
  const R = 0.172;
  const front = Math.PI * 1.5;
  const vw = 1.05;          // half the visor's width round the helmet (rad)
  const vTop = 0.34 * Math.PI, vBot = 0.7 * Math.PI;
  add(helmet, new THREE.SphereGeometry(R, 40, 28, front - vw, vw * 2, vTop, vBot - vTop), visor, hc);
  add(helmet, new THREE.SphereGeometry(R * 1.035, 40, 28, front + vw, Math.PI * 2 - vw * 2, 0, Math.PI * 0.74), shell, hc);
  add(helmet, new THREE.SphereGeometry(R * 1.035, 40, 12, front - vw - 0.02, vw * 2 + 0.04, 0, vTop + 0.02), shell, hc);
  add(helmet, new THREE.SphereGeometry(R * 0.99, 40, 10, front - vw, vw * 2, vBot, 0.08 * Math.PI), glass, hc);
  // a lamp each side
  [-1, 1].forEach((s) => {
    add(helmet, new RoundedBoxGeometry(0.05, 0.05, 0.08, 2, 0.01), shell, [s * 0.165, 0.6, -0.04]);
    add(helmet, new THREE.CircleGeometry(0.016, 16), glass, [s * 0.165, 0.6, -0.081], [0, Math.PI, 0]);
  });

  // --- arms: shoulder bearing, upper arm, elbow bellows, forearm, wrist ring, glove
  [-1, 1].forEach((s) => {
    const side = s < 0 ? 'L' : 'R';
    const sh = pivot('shoulder' + side, torso, [s * 0.235, 0.3, 0.0]);
    add(sh, new THREE.SphereGeometry(0.085, 18, 14), cloth, [s * 0.235, 0.3, 0]);
    add(sh, limb(0.3, 0.078, 0.068, [[0.0, 0.18, 2], [0.8, 1.0, 3]], { folds: 0.004 }), cloth, [s * 0.24, 0.29, 0]);
    if (s < 0) {
      add(sh, new THREE.CylinderGeometry(0.081, 0.081, 0.02, 20, 1, true), red, [s * 0.24, 0.16, 0]);
      add(sh, new THREE.CylinderGeometry(0.081, 0.081, 0.02, 20, 1, true), red, [s * 0.24, 0.12, 0]);
    }
    const el = pivot('elbow' + side, sh, [s * 0.24, 0.0, 0]);
    add(el, limb(0.27, 0.066, 0.056, [[0.0, 0.16, 3]], { folds: 0.0035 }), cloth, [s * 0.24, 0.0, 0]);
    add(el, new THREE.TorusGeometry(0.052, 0.012, 8, 24), s < 0 ? red : blue, [s * 0.24, -0.27, 0], [Math.PI / 2, 0, 0]);
    const wr = pivot('wrist' + side, el, [s * 0.24, -0.28, 0]);
    // gauntlet, palm, the fingers curled a little, thumb, blue rubber tips
    add(wr, limb(0.09, 0.058, 0.05, [], { folds: 0.003 }), glove, [s * 0.24, -0.27, 0]);
    add(wr, new RoundedBoxGeometry(0.05, 0.1, 0.085, 2, 0.022), glove, [s * 0.24, -0.4, 0]);
    add(wr, new RoundedBoxGeometry(0.045, 0.075, 0.08, 2, 0.02), glove, [s * 0.242, -0.475, -0.012], [-0.35, 0, 0]);
    add(wr, new RoundedBoxGeometry(0.047, 0.02, 0.078, 2, 0.008), tip, [s * 0.242, -0.508, -0.03], [-0.35, 0, 0]);
    add(wr, new THREE.CapsuleGeometry(0.014, 0.05, 4, 10), glove, [s * 0.22, -0.42, -0.05], [-0.7, 0, s * 0.3]);
  });

  // --- legs: hip bearing, thigh, knee bellows, lower leg, ankle bellows, overshoe with its ribbed sole
  [-1, 1].forEach((s) => {
    const side = s < 0 ? 'L' : 'R';
    const hp = pivot('hip' + side, hips, [s * 0.11, -0.3, 0]);
    add(hp, limb(0.44, 0.098, 0.08, [[0.83, 1.0, 4]], { folds: 0.005 }), cloth, [s * 0.11, -0.27, 0]);
    const kn = pivot('knee' + side, hp, [s * 0.11, -0.71, 0]);
    add(kn, limb(0.38, 0.082, 0.07, [[0.85, 1.0, 2]], { folds: 0.005 }), cloth, [s * 0.11, -0.71, 0]);
    const an = pivot('ankle' + side, kn, [s * 0.11, -1.08, 0]);
    add(an, new RoundedBoxGeometry(0.13, 0.12, 0.27, 3, 0.04), cloth, [s * 0.11, -1.15, -0.04]);
    add(an, new RoundedBoxGeometry(0.14, 0.035, 0.29, 2, 0.012), rubber, [s * 0.11, -1.212, -0.04]);
    for (let i = 0; i < 6; i++) {
      add(an, new THREE.BoxGeometry(0.142, 0.01, 0.014), dark, [s * 0.11, -1.227, -0.16 + i * 0.048]);
    }
    add(an, new THREE.BoxGeometry(0.135, 0.018, 0.1), blue, [s * 0.11, -1.1, -0.1], [0.4, 0, 0]);
  });

  // Dust: the vertex colours of the cloth go grey towards the soles and on the knees, by the rest pose
  root.updateMatrixWorld(true);
  const dustC = new THREE.Color(0x8f8a82);
  const white = new THREE.Color(0xf1efe9);
  const tmp = new THREE.Color();
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || !o.material.vertexColors) return;
    const p = o.geometry.attributes.position;
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      let d = THREE.MathUtils.smoothstep(-v.y, 0.55, 1.2) * 0.85;
      // the knees and the front of the shins, where a fall or a kneel leaves it
      d = Math.max(d, THREE.MathUtils.smoothstep(-v.y, 0.62, 0.8) * (v.z < -0.03 ? 0.45 : 0));
      d *= 0.75 + 0.25 * Math.sin(v.x * 41 + v.z * 23 + v.y * 17);
      tmp.copy(o.material === glove ? new THREE.Color(0xdadde0) : white).lerp(dustC, THREE.MathUtils.clamp(d, 0, 1));
      col[i * 3] = tmp.r;
      col[i * 3 + 1] = tmp.g;
      col[i * 3 + 2] = tmp.b;
    }
    o.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  });

  // Shadows on the Moon: everything casts, everything (but the lamps) darkens in shade
  const ground = { value: 1 };
  mats.forEach((m) => patchMoonShadow(m, ground));
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = o.receiveShadow = false;
      o.layers.enable(SHADOW_LAYER);
    }
  });

  return new Astronaut(root, piv, helmet, ground);
}

// ----- the moving parts -----------------------------------------------------------------------------------------

class Astronaut {
  constructor(group, piv, helmet, ground) {
    this.group = group;
    this.p = piv;
    this.helmet = helmet;
    this.ground = ground;       // shared uniform: the ground's traced shade where you stand
    this.phase = 0;
    this.crouch = 0;
    this.t = 0;
    this.firstPerson = false;
  }

  // In the view through the visor the helmet would fill it: it still throws its shadow, but the eye skips it
  setFirstPerson(on) {
    if (on === this.firstPerson) return;
    this.firstPerson = on;
    this.helmet.traverse((o) => {
      if (!o.isMesh) return;
      if (on) o.layers.disable(0);
      else o.layers.enable(0);
    });
  }

  // Where the eyes are, in the world
  eye(target) {
    this.p.head.updateWorldMatrix(true, false);
    return this.p.head.localToWorld(target.set(0, 0.13, -0.11));
  }

  // A thump on landing from a hop: the knees give, then straighten
  land(strength) {
    this.crouch = Math.min(1, Math.max(this.crouch, strength));
  }

  // pose: { mode: 'float' | 'ground', speed (m/s over the ground), air (true between hops), run, dt }
  animate({ mode, speed = 0, air = false, run = false, dt }) {
    const p = this.p;
    this.t += dt;
    this.crouch = Math.max(0, this.crouch - dt * 3.2);
    const c = this.crouch;
    let thL = 0, thR = 0, knL = 0, knR = 0, shL = 0, shR = 0, elL = 0.35, elR = 0.35, lean = 0, bob = 0, armOut = 0.12;
    if (mode === 'float') {
      // weightless: the suit settles into its own neutral shape, knees and elbows bent, hands at the controls
      const d = Math.sin(this.t * 0.7) * 0.04;
      thL = 0.25 + d; thR = 0.22 - d;
      knL = 0.55; knR = 0.6;
      shL = shR = 0.35;
      elL = elR = 1.05;
      lean = -0.05;
      armOut = 0.2;
    } else {
      // stride length grows with speed; the phase follows the ground covered
      const stride = run ? 1.6 : 0.75;
      this.phase += (speed * dt / stride) * Math.PI * 2;
      const ph = this.phase;
      const k = THREE.MathUtils.clamp(speed / (run ? 2.6 : 1.3), 0, 1);
      if (run) {
        // the lope: one foot leads, the other follows close behind, both off the ground between
        thL = Math.sin(ph) * 0.45 * k + 0.1 * k;
        thR = Math.sin(ph - 0.9) * 0.45 * k + 0.1 * k;
        knL = (0.25 + 0.45 * Math.max(0, Math.sin(ph + 1.4))) * k;
        knR = (0.25 + 0.45 * Math.max(0, Math.sin(ph + 0.5))) * k;
        lean = -0.22 * k;
        bob = 0;
      } else {
        thL = Math.sin(ph) * 0.38 * k;
        thR = -Math.sin(ph) * 0.38 * k;
        knL = (0.08 + 0.5 * Math.max(0, Math.sin(ph + 1.3))) * k;
        knR = (0.08 + 0.5 * Math.max(0, Math.sin(ph + 1.3 + Math.PI))) * k;
        lean = -0.12 * k;
        bob = Math.abs(Math.cos(ph)) * 0.025 * k;
      }
      // the stiff suit swings the arms only a little
      shL = -thL * 0.35 + 0.08;
      shR = -thR * 0.35 + 0.08;
      elL = 0.4 + 0.15 * k;
      elR = 0.4 + 0.15 * k;
      if (air && !run) {
        // a standing hop: legs tuck a little under
        thL += 0.2; thR += 0.2; knL += 0.4; knR += 0.4;
      }
      // breathing, standing still
      const br = Math.sin(this.t * 1.6) * 0.01 * (1 - k);
      lean += br;
    }
    // landing: knees give, the body sinks and leans
    thL += c * 0.45; thR += c * 0.45; knL += c * 0.9; knR += c * 0.9; lean -= c * 0.25;
    // on the ground the lower foot carries the body: the hips come down by what the bent legs lose in height
    if (mode === 'ground') {
      const reach = (th, kn) => 0.41 * Math.cos(th) + 0.37 * Math.cos(th - kn);
      p.hips.position.y = bob - (0.78 - Math.max(reach(thL, knL), reach(thR, knR)));
    } else {
      p.hips.position.y = 0;
    }
    p.torso.rotation.x = lean;
    p.hipL.rotation.x = thL;
    p.hipR.rotation.x = thR;
    p.kneeL.rotation.x = -knL;
    p.kneeR.rotation.x = -knR;
    p.ankleL.rotation.x = mode === 'float' ? -0.25 : -(thL - knL);
    p.ankleR.rotation.x = mode === 'float' ? -0.25 : -(thR - knR);
    p.hipL.rotation.z = -0.03;
    p.hipR.rotation.z = 0.03;
    p.shoulderL.rotation.set(shL, 0, -armOut);
    p.shoulderR.rotation.set(shR, 0, armOut);
    p.elbowL.rotation.x = elL;
    p.elbowR.rotation.x = elR;
    p.wristL.rotation.x = 0.1;
    p.wristR.rotation.x = 0.1;
    // head stays level with the view: the torso's lean is taken back at the neck
    p.head.rotation.x = -lean * 0.8;
  }

  // From the middle of the body down to the soles, in the current pose
  get soles() {
    return SOLE;
  }
}

export const ASTRONAUT_SOLES = SOLE;
