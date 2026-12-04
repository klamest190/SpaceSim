import * as THREE from 'three';

// The real spacecraft of the realistic mode, built in metres from their true layouts (simplified, but every big
// part where it is and as large as it is). Model axes: +X the way it flies (ram), +Y away from Earth (zenith),
// +Z = X × Y, the side of the orbit's north. Solar wings track the Sun about their mast (userData.trackers);
// userData.hulls are boxes for bumping into; userData.port is a docking port: point and outward axis.

// ----- materials (shared) ------------------------------------------------------------------------

function canvasTexture(w, h, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  return t;
}

let MATS = null;
function mats() {
  if (MATS) return MATS;
  // Solar cells: dark blue-violet cells in a fine copper grid
  const cells = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#c9a25e';
    g.fillRect(0, 0, w, h);
    const n = 8;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const k = 22 + ((x * 7 + y * 13) % 5) * 3;
        g.fillStyle = `rgb(${k + 6}, ${k + 14}, ${k + 70})`;
        g.fillRect(x * (w / n) + 1, y * (h / n) + 1, w / n - 2, h / n - 2);
      }
    }
  });
  // Insulation blankets: white cloth panels with quilted seams
  const blanket = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#e9e7e1';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const v = 215 + Math.random() * 30;
      g.fillStyle = `rgba(${v}, ${v}, ${v - 4}, 0.35)`;
      g.fillRect(Math.random() * w, Math.random() * h, 3 + Math.random() * 8, 2 + Math.random() * 5);
    }
    g.strokeStyle = 'rgba(150, 148, 140, 0.55)';
    g.lineWidth = 2;
    for (let x = 0; x <= w; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 0; y <= h; y += 85) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  });
  // Gold foil: crinkled, its brightness shifting patch by patch
  const foil = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#c99a3a';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) {
      const v = Math.random();
      g.fillStyle = v > 0.5 ? `rgba(255, 226, 140, ${0.15 + v * 0.2})` : `rgba(110, 70, 20, ${0.15 + v * 0.3})`;
      g.beginPath();
      const x = Math.random() * w, y = Math.random() * h;
      g.moveTo(x, y);
      g.lineTo(x + (Math.random() - 0.5) * 30, y + (Math.random() - 0.5) * 30);
      g.lineTo(x + (Math.random() - 0.5) * 30, y + (Math.random() - 0.5) * 30);
      g.fill();
    }
  });
  const silverFoil = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#c8ccd0';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 600; i++) {
      const v = 150 + Math.random() * 100;
      g.fillStyle = `rgba(${v}, ${v}, ${v + 6}, 0.3)`;
      g.fillRect(Math.random() * w, Math.random() * h, 4 + Math.random() * 18, 3 + Math.random() * 10);
    }
  });
  MATS = {
    cells: new THREE.MeshStandardMaterial({ map: cells, color: 0xffffff, metalness: 0.5, roughness: 0.28, side: THREE.FrontSide }),
    cellBack: new THREE.MeshStandardMaterial({ color: 0xb48a52, metalness: 0.2, roughness: 0.7, side: THREE.FrontSide }),
    module: new THREE.MeshStandardMaterial({ map: blanket, color: 0xffffff, metalness: 0.05, roughness: 0.8 }),
    grey: new THREE.MeshStandardMaterial({ color: 0x9a9c9e, metalness: 0.6, roughness: 0.45 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.5, roughness: 0.6 }),
    truss: new THREE.MeshStandardMaterial({ color: 0xb9b8b2, metalness: 0.55, roughness: 0.5 }),
    radiator: new THREE.MeshStandardMaterial({ color: 0xf3f3f1, metalness: 0.05, roughness: 0.55, side: THREE.DoubleSide }),
    gold: new THREE.MeshStandardMaterial({ map: foil, color: 0xffffff, metalness: 0.9, roughness: 0.38 }),
    silver: new THREE.MeshStandardMaterial({ map: silverFoil, color: 0xffffff, metalness: 0.85, roughness: 0.32 }),
    mirror: new THREE.MeshStandardMaterial({ color: 0xffc85a, metalness: 1, roughness: 0.1 }),
    shield: new THREE.MeshStandardMaterial({ color: 0xc9bde0, metalness: 0.9, roughness: 0.22, side: THREE.DoubleSide }),
    shieldLow: new THREE.MeshStandardMaterial({ color: 0xd6d7de, metalness: 0.92, roughness: 0.2, side: THREE.DoubleSide }),
    white: new THREE.MeshStandardMaterial({ color: 0xe4e4e0, metalness: 0.1, roughness: 0.6 }),
    portLight: new THREE.MeshBasicMaterial({ color: 0x66ff88 }),
    portRing: new THREE.MeshStandardMaterial({ color: 0x8a8d90, metalness: 0.8, roughness: 0.3, emissive: 0x113318 }),
  };
  return MATS;
}

// ----- building blocks -----------------------------------------------------------------------------

const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

// A pressurised module: a cylinder from a to b along an axis ('x', 'y' or 'z'), with end domes
function module(parent, axis, from, to, at, radius, mat, hulls) {
  const len = Math.abs(to - from);
  const geo = new THREE.CylinderGeometry(radius, radius, len, 24, 1);
  const m = new THREE.Mesh(geo, mat);
  const mid = (from + to) / 2;
  const pos = new THREE.Vector3(at[0], at[1], at[2]);
  pos[axis] = mid;
  m.position.copy(pos);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  parent.add(m);
  // Rings where the panels of the hull meet
  const ringGeo = new THREE.TorusGeometry(radius * 1.005, radius * 0.025, 4, 24);
  for (let k = 1; k < Math.floor(len / 2.4); k++) {
    const r = new THREE.Mesh(ringGeo, mats().grey);
    const p = pos.clone();
    p[axis] = Math.min(from, to) + k * (len / Math.floor(len / 2.4));
    r.position.copy(p);
    if (axis === 'x') r.rotation.y = Math.PI / 2;
    if (axis === 'y') r.rotation.x = Math.PI / 2;
    parent.add(r);
  }
  if (hulls) {
    const half = new THREE.Vector3(radius, radius, radius);
    half[axis] = len / 2;
    hulls.push({ center: pos.clone(), half });
  }
  return m;
}

function box(parent, size, pos, mat, hulls) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat);
  m.position.set(pos[0], pos[1], pos[2]);
  parent.add(m);
  if (hulls) hulls.push({ center: m.position.clone(), half: new THREE.Vector3(size[0] / 2, size[1] / 2, size[2] / 2) });
  return m;
}

// A solar wing: a blanket `length` long and `width` wide, cells on one face (local +X), the back plain; its long
// axis along local Y, starting at the origin. Mast down the middle.
function wing(length, width, gap = 0) {
  const g = new THREE.Group();
  const m = mats();
  const front = new THREE.Mesh(new THREE.PlaneGeometry(width, length), m.cells);
  front.material = m.cells.clone();
  front.material.map = m.cells.map.clone();
  front.material.map.repeat.set(Math.max(1, width / 2.2), Math.max(1, length / 2.2));
  front.material.map.needsUpdate = true;
  front.rotation.y = Math.PI / 2;
  front.position.set(0.02, gap + length / 2, 0);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(width, length), m.cellBack);
  back.rotation.y = -Math.PI / 2;
  back.position.set(-0.02, gap + length / 2, 0);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, length + gap, 6), m.grey);
  mast.position.set(0, (length + gap) / 2, 0);
  g.add(front, back, mast);
  return g;
}

// A pair of wings out of one hub, both ways along local Y; the hub turns about `axis` (square to the wings) so
// the cells face the Sun (as the ISS's arrays turn about the truss)
function wingPair(parent, pos, length, width, axis, trackers, gap = 0.6) {
  const pivot = new THREE.Group();
  pivot.position.set(pos[0], pos[1], pos[2]);
  const a = wing(length, width, gap);
  const b = wing(length, width, gap);
  b.rotation.x = Math.PI;
  pivot.add(a, b);
  parent.add(pivot);
  trackers.push({ obj: pivot, type: 'hub', axis: AX[axis] });
  return pivot;
}

// One wing out along `dir`, turning about its own long axis to the Sun (as satellites' wings do)
function wingMast(parent, pos, length, width, dir, trackers, gap = 0.6) {
  const pivot = new THREE.Group();
  pivot.position.set(pos[0], pos[1], pos[2]);
  pivot.add(wing(length, width, gap));
  parent.add(pivot);
  trackers.push({ obj: pivot, type: 'mast', axis: dir.clone().normalize() });
  return pivot;
}

// A truss: four rails with cross bracing, from z0 to z1 along Z, `w` wide, centred at (x, y)
function truss(parent, x, y, z0, z1, w) {
  const m = mats();
  const len = z1 - z0;
  const rail = new THREE.CylinderGeometry(0.12, 0.12, len, 6);
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
    const r = new THREE.Mesh(rail, m.truss);
    r.rotation.x = Math.PI / 2;
    r.position.set(x + (sx * w) / 2, y + (sy * w) / 2, (z0 + z1) / 2);
    parent.add(r);
  });
  // Diagonal braces on all four faces, one bay every `w` metres (instanced)
  const bays = Math.max(1, Math.round(len / w));
  const diag = Math.hypot(w, len / bays);
  const brace = new THREE.CylinderGeometry(0.06, 0.06, diag, 4);
  const inst = new THREE.InstancedMesh(brace, m.truss, bays * 4);
  const o = new THREE.Object3D();
  let n = 0;
  const step = len / bays;
  for (let i = 0; i < bays; i++) {
    const zc = z0 + (i + 0.5) * step;
    const ang = Math.atan2(step, w) * (i % 2 ? 1 : -1);
    // top and bottom faces (in X-Z), front and back (in Y-Z)
    [[0, w / 2, 'xz'], [0, -w / 2, 'xz'], [w / 2, 0, 'yz'], [-w / 2, 0, 'yz']].forEach(([dx, dy, plane]) => {
      o.position.set(x + dx, y + dy, zc);
      o.rotation.set(0, 0, 0);
      if (plane === 'xz') { o.rotation.z = Math.PI / 2; o.rotateX(ang); } else { o.rotateX(Math.PI / 2 - ang); }
      o.updateMatrix();
      inst.setMatrixAt(n++, o.matrix);
    });
  }
  parent.add(inst);
}

// The docking port: a ring with blinking lead lights round it, at `pos`, facing out along `axis`
function port(parent, pos, axis, radius = 0.8) {
  const m = mats();
  const g = new THREE.Group();
  g.position.set(pos[0], pos[1], pos[2]);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.12, 8, 24), m.portRing);
  g.add(ring);
  const lights = [];
  for (let i = 0; i < 4; i++) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), m.portLight.clone());
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    l.position.set(Math.cos(a) * (radius + 0.35), Math.sin(a) * (radius + 0.35), 0.05);
    g.add(l);
    lights.push(l);
  }
  // A target cross on the face, as real ports carry for the camera
  const cross = new THREE.Group();
  [[1.2, 0.08], [0.08, 1.2]].forEach(([w, h]) => {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: 0x1a1a1a, side: THREE.DoubleSide }));
    b.position.z = 0.02;
    cross.add(b);
  });
  g.add(cross);
  parent.add(g);
  return { point: new THREE.Vector3(pos[0], pos[1], pos[2]), axis: axis.clone().normalize(), lights };
}

// ----- the craft ---------------------------------------------------------------------------------

// The International Space Station: the pressurised modules from the Russian end (aft) to Harmony (forward) along
// the flight direction, the 109 m truss across it, eight solar wings 35 m long, radiators, docking port IDA-2 on
// Harmony's front
function buildISS() {
  const m = mats();
  const g = new THREE.Group();
  const hulls = [];
  const trackers = [];
  // Russian segment
  module(g, 'x', -25, -18, [0, 0, 0], 1.35, m.module, hulls);       // Progress, docked aft
  module(g, 'x', -18, -5, [0, 0, 0], 2.1, m.module, hulls);         // Zvezda
  module(g, 'x', -5, 7.5, [0, 0, 0], 2.05, m.module, hulls);        // Zarya
  module(g, 'y', -2, -14, [-8, 0, 0], 2.05, m.module, hulls);       // Nauka, nadir
  module(g, 'y', 2, 6, [-8, 0, 0], 1.25, m.module, hulls);          // Poisk, zenith
  module(g, 'y', -14, -20, [-8, 0, 0], 1.1, m.module, hulls);       // Soyuz below Nauka
  [1, -1].forEach((s) => wingMast(g, [-14, 0, s * 2.1], 13, 3.3, new THREE.Vector3(0, 0, s), trackers)); // Zvezda's wings
  // US segment
  module(g, 'x', 7.5, 13.5, [0, 0, 0], 2.3, m.module, hulls);       // Unity
  module(g, 'x', 13.5, 22, [0, 0, 0], 2.15, m.module, hulls);       // Destiny
  module(g, 'x', 22, 29.2, [0, 0, 0], 2.2, m.module, hulls);        // Harmony
  module(g, 'x', 29.2, 31.2, [0, 0, 0], 0.95, m.grey, hulls);       // PMA-2 and IDA-2
  module(g, 'z', 2.2, 9, [25.6, 0, 0], 2.25, m.module, hulls);      // Columbus
  module(g, 'z', -2.2, -13.4, [25.6, 0, 0], 2.2, m.module, hulls);  // Kibo
  box(g, [5, 1.2, 6], [25.6, 0, -16.6], m.white, hulls);            // Kibo's exposed platform
  module(g, 'z', -2.3, -9, [10.5, 0, 0], 2.25, m.module, hulls);    // Tranquility
  const cupola = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.5, 1.5, 7), m.grey);
  cupola.position.set(10.5, -2.9, -6);
  g.add(cupola);
  module(g, 'y', -2.2, -6.5, [25.6, 0, 0], 1.3, m.module, hulls);   // Dragon below Harmony
  // Truss: on struts above Destiny, 109 m across the flight path
  truss(g, 17, 5, -54.5, 54.5, 4.4);
  box(g, [2, 3, 2], [17, 3, 0], m.truss);
  hulls.push({ center: new THREE.Vector3(17, 5, 0), half: new THREE.Vector3(2.4, 2.4, 54.5) });
  // Heat radiators below the middle of the truss, edge-on to the Sun
  [-1, 1].forEach((s) => {
    for (let k = 0; k < 3; k++) {
      const r = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 23), m.radiator);
      r.position.set(17 + (k - 1) * 0.5, 5 - 11.5 - 2.2, s * (10 + k * 1.2));
      r.rotation.y = Math.PI / 2;
      g.add(r);
    }
  });
  // Four arrays (eight wings) at the truss ends, turning about the truss to the Sun
  [-47, -36, 36, 47].forEach((z) => wingPair(g, [17, 5, z], 34.5, 11.6, 'z', trackers, 0.8));
  // Small radiators at the array roots
  [-41.5, 41.5].forEach((z) => {
    const r = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 13), m.radiator);
    r.position.set(17, 5 + 8.5, z);
    g.add(r);
  });
  const dock = port(g, [31.25, 0, 0], new THREE.Vector3(1, 0, 0), 0.8);
  g.userData = { hulls, trackers, port: dock, size: 109 };
  return g;
}

// China's Tiangong: the core module Tianhe, the node at its front with the forward port, the lab modules Wentian
// and Mengtian across it (a T), their big wings at the outer ends
function buildTiangong() {
  const m = mats();
  const g = new THREE.Group();
  const hulls = [];
  const trackers = [];
  module(g, 'x', -18, -8.6, [0, 0, 0], 1.68, m.module, hulls);      // Tianzhou cargo ship, aft
  module(g, 'x', -8.6, 3, [0, 0, 0], 2.1, m.module, hulls);         // Tianhe, wide part
  module(g, 'x', 3, 7.6, [0, 0, 0], 1.4, m.module, hulls);          // Tianhe, small cabin
  const node = new THREE.Mesh(new THREE.SphereGeometry(1.4, 20, 14), m.module);
  node.position.set(8.9, 0, 0);
  g.add(node);
  hulls.push({ center: new THREE.Vector3(8.9, 0, 0), half: new THREE.Vector3(1.4, 1.4, 1.4) });
  module(g, 'x', 10.3, 11.3, [0, 0, 0], 0.75, m.grey, hulls);       // forward docking port
  module(g, 'z', 1.4, 19.3, [8.9, 0, 0], 2.1, m.module, hulls);     // Wentian
  module(g, 'z', -1.4, -19.3, [8.9, 0, 0], 2.1, m.module, hulls);   // Mengtian
  module(g, 'y', -1.4, -9, [8.9, 0, 0], 1.4, m.module, hulls);      // Shenzhou, nadir
  [19.8, -19.8].forEach((z) => wingPair(g, [8.9, 0, z], 27, 4.2, 'z', trackers, 0.6));
  [1, -1].forEach((s) => wingMast(g, [-4, 0, s * 2.1], 12, 2.8, new THREE.Vector3(0, 0, s), trackers)); // Tianhe's wings
  const dock = port(g, [11.4, 0, 0], new THREE.Vector3(1, 0, 0), 0.65);
  g.userData = { hulls, trackers, port: dock, size: 55 };
  return g;
}

// The Hubble Space Telescope: 13,2 m tube in silver foil along +X (the aperture forward), its door open, two
// rigid solar wings, two dish antennas on booms
function buildHubble() {
  const m = mats();
  const g = new THREE.Group();
  const hulls = [];
  module(g, 'x', -6.6, -1.6, [0, 0, 0], 2.1, m.silver, hulls);
  module(g, 'x', -1.6, 6.6, [0, 0, 0], 1.55, m.silver, hulls);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.56, 0.08, 6, 24), m.dark);
  ring.position.x = 6.6;
  ring.rotation.y = Math.PI / 2;
  g.add(ring);
  const door = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.12, 24), m.silver);
  door.position.set(7.4, 1.6, 0);
  door.rotation.z = 0.25;
  g.add(door);
  const inside = new THREE.Mesh(new THREE.CircleGeometry(1.5, 24), m.dark);
  inside.position.x = 6.62;
  inside.rotation.y = Math.PI / 2;
  g.add(inside);
  [-1, 1].forEach((s) => {
    const arm = new THREE.Group();
    arm.position.set(-0.5, 0, s * 2.1);
    const panel = wing(6.2, 2.45, 0.8);
    panel.rotation.x = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    panel.rotation.y = Math.PI / 2;
    arm.add(panel);
    g.add(arm);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.6, 5), m.grey);
    boom.position.set(-2.5, s * 2.3, 0);
    g.add(boom);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.65, 16, 8, 0, Math.PI * 2, 0, 0.9), m.white);
    dish.position.set(-2.5, s * 4.6, 0);
    dish.rotation.x = s > 0 ? 0 : Math.PI;
    g.add(dish);
  });
  g.userData = { hulls, trackers: [], port: null, size: 13.2 };
  return g;
}

// The James Webb Space Telescope: its sunshield of five layers (21 × 14 m) facing the Sun along +Y, the gold
// mirror of 18 hexagons on the cold side, the secondary mirror on three struts, the bus with its solar panel under
// the shield
function buildJWST() {
  const m = mats();
  const g = new THREE.Group();
  const hulls = [];
  // The sunshield: an elongated hexagon in the X-Z plane, layer above layer
  const shape = new THREE.Shape();
  const L = 10.6, W = 7.1;
  [[L, 0], [L * 0.45, W], [-L * 0.45, W], [-L, 0], [-L * 0.45, -W], [L * 0.45, -W]].forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z)));
  shape.closePath();
  const shieldGeo = new THREE.ShapeGeometry(shape);
  shieldGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Mesh(shieldGeo, i === 0 ? m.shield : m.shieldLow);
    const k = 1 - i * 0.035;
    s.scale.set(k, 1, k);
    s.position.y = -i * 0.28;
    g.add(s);
  }
  hulls.push({ center: new THREE.Vector3(0, -0.6, 0), half: new THREE.Vector3(L, 0.8, W) });
  // Bus and solar panel on the warm side
  box(g, [2.2, 1.6, 2.2], [0, 1.0, 0], m.gold, hulls);
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(5.9, 1.4), m.cells);
  panel.rotation.x = -Math.PI / 2;
  panel.position.set(-3.2, 1.85, 0);
  g.add(panel);
  // The optics on the cold side: the primary mirror looks along +X, tipped back
  const optics = new THREE.Group();
  optics.position.set(1.0, -4.6, 0);
  optics.rotation.z = -0.15;
  g.add(optics);
  const hex = new THREE.CylinderGeometry(0.75, 0.75, 0.08, 6);
  hex.rotateZ(Math.PI / 2);
  hex.rotateX(Math.PI / 6);
  const spots = [[0, 0]];
  const d = 1.32;
  for (let ring = 1; ring <= 2; ring++) {
    for (let k = 0; k < 6; k++) {
      for (let j = 0; j < ring; j++) {
        const a0 = (k / 6) * Math.PI * 2, a1 = ((k + 1) / 6) * Math.PI * 2;
        const px = ring * Math.cos(a0) + j * (Math.cos(a1) - Math.cos(a0));
        const py = ring * Math.sin(a0) + j * (Math.sin(a1) - Math.sin(a0));
        spots.push([px * d, py * d]);
      }
    }
  }
  spots.slice(1).forEach(([y, z]) => {
    const seg = new THREE.Mesh(hex, m.mirror);
    seg.position.set(-0.02 * (y * y + z * z), y, z);
    optics.add(seg);
  });
  const back = box(optics, [0.6, 6.4, 6.4], [-0.5, 0, 0], m.dark);
  back.scale.set(1, 0.95, 0.95);
  hulls.push({ center: new THREE.Vector3(1.0, -4.6, 0), half: new THREE.Vector3(1.2, 3.3, 3.3) });
  const sec = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.1, 16), m.mirror);
  sec.rotation.z = Math.PI / 2;
  sec.position.set(7.2, 0, 0);
  optics.add(sec);
  [[3.1, 0], [-1.55, 2.7], [-1.55, -2.7]].forEach(([y, z]) => {
    const from = new THREE.Vector3(0.2, y, z), to = new THREE.Vector3(7.1, 0, 0);
    const len = from.distanceTo(to);
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, len, 5), m.dark);
    strut.position.copy(from).add(to).multiplyScalar(0.5);
    strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    optics.add(strut);
  });
  g.userData = { hulls, trackers: [], port: null, size: 21 };
  return g;
}

// A GPS satellite (block IIR/IIF): gold bus, the antenna array facing Earth, two wings across the orbit
function buildGPS() {
  const m = mats();
  const g = new THREE.Group();
  const hulls = [];
  const trackers = [];
  box(g, [1.9, 1.9, 1.6], [0, 0, 0], m.gold, hulls);
  box(g, [1.6, 0.25, 1.4], [0, -1.08, 0], m.white);
  for (let i = 0; i < 12; i++) {
    const h = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.5, 5), m.white);
    const a = (i / 12) * Math.PI * 2;
    h.position.set(Math.cos(a) * 0.55, -1.4, Math.sin(a) * 0.55);
    g.add(h);
  }
  [1, -1].forEach((s) => wingMast(g, [0, 0, s * 0.8], 5.2, 2.0, new THREE.Vector3(0, 0, s), trackers, 0.9));
  g.userData = { hulls, trackers, port: null, size: 11.6 };
  return g;
}

// A geostationary communications satellite: a box of a bus in gold foil, white radiators north and south, two big
// dish reflectors east and west, long wings north and south
function buildGEO() {
  const m = mats();
  const g = new THREE.Group();
  const hulls = [];
  const trackers = [];
  box(g, [2.6, 3.6, 2.6], [0, 0, 0], m.gold, hulls);
  [1, -1].forEach((s) => {
    const r = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 3.4), m.radiator);
    r.position.set(0, 0, s * 1.31);
    g.add(r);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(1.5, 18, 8, 0, Math.PI * 2, 0, 0.75), m.white);
    dish.position.set(s * 2.4, -0.8, 0);
    dish.rotation.z = s > 0 ? Math.PI / 2 + 0.5 : -Math.PI / 2 - 0.5;
    g.add(dish);
    wingMast(g, [0, 0, s * 1.3], 14, 2.4, new THREE.Vector3(0, 0, s), trackers, 1.6);
  });
  box(g, [1.2, 0.8, 1.2], [0, -2.2, 0], m.grey);
  g.userData = { hulls, trackers, port: null, size: 34 };
  return g;
}

const BUILDERS = { iss: buildISS, tiangong: buildTiangong, hubble: buildHubble, jwst: buildJWST, gps: buildGPS, geo: buildGEO };

export function buildCraftModel(kind) {
  const g = BUILDERS[kind]();
  g.traverse((o) => {
    if (o.isMesh) o.frustumCulled = true;
  });
  return g;
}

// Solar wings to the Sun. sunLocal: the direction to the Sun in the model's axes. A hub's wings stay square to its
// axis and the cells face the Sun squarely; a mast's wing turns about its own length as far as that allows.
const _n = new THREE.Vector3();
const _l = new THREE.Vector3();
const _w = new THREE.Vector3();
const _m = new THREE.Matrix4();
export function trackSun(model, sunLocal) {
  model.userData.trackers.forEach(({ obj, type, axis }) => {
    if (type === 'hub') {
      _l.crossVectors(axis, sunLocal);
      if (_l.lengthSq() < 1e-8) return;
      _l.normalize();
      _n.copy(sunLocal).addScaledVector(_l, -sunLocal.dot(_l)).normalize();
      _w.crossVectors(_n, _l);
      obj.quaternion.setFromRotationMatrix(_m.makeBasis(_n, _l, _w));
    } else {
      _n.copy(sunLocal).addScaledVector(axis, -sunLocal.dot(axis));
      if (_n.lengthSq() < 1e-8) return;
      _n.normalize();
      _w.crossVectors(_n, axis);
      obj.quaternion.setFromRotationMatrix(_m.makeBasis(_n, axis, _w));
    }
  });
}
