import { STYLE } from './cityMesh';

// The sights of the Earth, built by hand at their true place, size and bearing (measured against OpenStreetMap's
// ground plans); the map's own blocks give way to them (earthCityWorker.js). Metres; x to the right, z to the back,
// y up from the ground at the site; `brg` turns the model's front (-z) to that bearing.
//
// Each: name, lat, lon, brg, H (height, for the view), clear: radius (m) within which the map's houses go, above:
// only their parts higher than this; solid: upright cylinders [x, z, radius, height] a ship runs into;
// view: [distance, height over ground, bearing one looks from] of the autopilot's stop.

const { PLAIN, STONE, MASONRY, GLASS, LATTICE, ARCADE, CLOCK, ROAD, FLAT, TILES } = STYLE;
const TAU = Math.PI * 2;
const ring = (n, f) => { for (let i = 0; i < n; i++) f((i / n) * TAU, i); };
const lerp = (a, b, t) => a + (b - a) * t;

function pyramid(m, side, h, cap) {
  const N = 40;
  // the courses of stone as steps one can see from near by
  for (let i = 0; i < N; i++) {
    const a = i / N, b = (i + 1) / N;
    m.paint(i / N > cap ? 0xd9c9a4 : 0xb99f73, STONE).info(20, 0.35, 5, h);
    const w = (side / 2) * (1 - a), w1 = (side / 2) * (1 - (a * 0.35 + b * 0.65));
    m.taper(0, 0, h * a, h * b, w, w, w1, w1, true);
  }
}

// A lattice tower's leg pair: four corner posts leaning in, with panels between
function latticeStage(m, y0, y1, w0, w1, post, cell, col) {
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  m.paint(col, PLAIN);
  c.forEach(([x, z]) => m.beam([x * w0, y0, z * w0], [x * w1, y1, z * w1], post, post * 0.8));
  m.paint(col, LATTICE).par4(cell);
  for (let i = 0; i < 4; i++) {
    const [ax, az] = c[i], [bx, bz] = c[(i + 1) % 4];
    m.quad([ax * w0, y0, az * w0], [bx * w0, y0, bz * w0], [bx * w1, y1, bz * w1], [ax * w1, y1, az * w1]);
  }
}

function eiffel(m) {
  const col = 0x7a5a40;
  m.info(3, 0.9, 6, 330);
  // the four legs: each a small lattice tower of its own, leaning in along the famous curve
  const half = (y) => 62.5 * Math.exp(-y / 78) * 0.985 + 1.2 * (1 - y / 330) + 1;
  const width = (y) => (y < 57 ? lerp(25, 15, y / 57) : lerp(15, 10, (y - 57) / 58));
  const legs = (y0, y1, n) => {
    for (let i = 0; i < n; i++) {
      const a = lerp(y0, y1, i / n), b = lerp(y0, y1, (i + 1) / n);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz]) => {
        const oa = half(a), ob = half(b), wa = width(a), wb = width(b);
        const P = (o, w, y) => [[sx * o, y, sz * o], [sx * (o - w), y, sz * o], [sx * (o - w), y, sz * (o - w)], [sx * o, y, sz * (o - w)]];
        const p = P(oa, wa, a), q = P(ob, wb, b);
        m.paint(col, PLAIN);
        for (let k = 0; k < 4; k++) m.beam(p[k], q[k], 1.5);
        m.paint(col, LATTICE).par4(5);
        for (let k = 0; k < 4; k++) m.quad(p[k], p[(k + 1) % 4], q[(k + 1) % 4], q[k]);
      });
    }
  };
  m.paint(0xb8a88c, STONE).par4(4);
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, z]) => m.box(x * 50, -3, z * 50, 27, 6, 27));
  legs(2, 57, 5);
  legs(61, 115, 4);
  // arches between the legs
  m.paint(col, PLAIN);
  for (let k = 0; k < 4; k++) {
    const pts = [], in2 = [];
    for (let i = 0; i <= 14; i++) {
      const a = Math.PI * (1 - i / 14);
      const y = 12 + 38 * Math.sin(a), y2 = 12 + 42 * Math.sin(a), o = half(y) - 1;
      const f = (q, h) => (k % 2 ? [k === 1 ? o : -o, h, q] : [q, h, k === 0 ? o : -o]);
      pts.push(f(37 * Math.cos(a), y));
      in2.push(f(40 * Math.cos(a), y2));
    }
    m.tube(pts, 1);
    m.tube(in2, 1);
  }
  // the platforms
  const deck = (y, w, h) => {
    m.paint(0x6b4e38, PLAIN).box(0, y, 0, w * 2, h, w * 2);
    m.paint(col, LATTICE).par4(3).box(0, y + h, 0, w * 2 + 1, 3, w * 2 + 1);
  };
  deck(57, 35.5, 4);
  deck(115, 20.5, 4);
  // the shaft
  const N = 12;
  for (let i = 0; i < N; i++) {
    const a = lerp(119, 276, i / N), b = lerp(119, 276, (i + 1) / N);
    latticeStage(m, a, b, half(a) + 0.6, half(b) + 0.6, 1.5, 4, col);
  }
  deck(276, 8.5, 3);
  m.paint(0x6b4e38, PLAIN).box(0, 282, 0, 9, 7, 9);
  m.dome(0, 289, 0, 4, { from: 0 });
  m.beam([0, 292, 0], [0, 330, 0], 1.6, 0.4);
}

function liberty(m) {
  const cu = 0x6fa892;
  m.info(5, 0.8, 4, 93);
  // the star fort, the plinth
  m.paint(0xb5a78c, STONE);
  const star = [];
  ring(22, (a, i) => { const r = i % 2 ? 36 : 50; star.push([Math.cos(a) * r, Math.sin(a) * r]); });
  star.forEach((p, i) => { const q = star[(i + 1) % star.length]; m.quad([p[0], -2, p[1]], [q[0], -2, q[1]], [q[0], 10, q[1]], [p[0], 10, p[1]]); m.tri([p[0], 10, p[1]], [q[0], 10, q[1]], [0, 10, 0]); });
  m.taper(0, 0, 10, 20, 14, 14, 11.5, 11.5);
  m.taper(0, 0, 20, 42, 9.8, 9.8, 7.2, 7.2);
  m.paint(0x8d8372, ARCADE).par4(3).taper(0, 0, 28, 36, 9.6, 9.6, 8.3, 8.3);
  m.paint(0xb5a78c, STONE).par4(4).taper(0, 0, 42, 47, 8.4, 8.4);
  // the robe: folds as a wavy lathe, turned in slices
  m.paint(cu, PLAIN);
  const rows = [[5.6, 47], [5.2, 52], [4.6, 60], [4.1, 67], [3.7, 73], [3.9, 77], [3.3, 80], [1.6, 82]];
  for (let r = 0; r + 1 < rows.length; r++) {
    ring(28, (a, i) => {
      const b = ((i + 1) / 28) * TAU;
      const f = (rad, t, y) => { const w = rad * (1 + 0.09 * Math.sin(t * 9 + y * 0.09) * (y < 76 ? 1 : 0.2)); return [Math.cos(t) * w, y, Math.sin(t) * w * 0.82]; };
      m.quad(f(rows[r][0], a, rows[r][1]), f(rows[r][0], b, rows[r][1]), f(rows[r + 1][0], b, rows[r + 1][1]), f(rows[r + 1][0], a, rows[r + 1][1]));
    });
  }
  m.dome(0, 84.6, -0.2, 2.1, { tall: 1.35, n: 16 });
  m.lathe(0, 0, [[2.3, 86], [2.5, 86.8], [2.1, 87.4]], 16);
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (0.08 + (0.84 * i) / 6);
    m.beam([Math.cos(a) * 2, 86.8 + Math.sin(a) * 0.8, 0], [Math.cos(a) * 5, 87 + Math.sin(a) * 3.8, -0.6], 0.5, 0.1);
  }
  // the raised arm with the torch, the tablet in the other
  m.beam([3, 79, 0], [4.6, 86, -0.6], 2.2, 1.5);
  m.beam([4.6, 86, -0.6], [4.9, 91.5, -0.8], 1.5, 1.1);
  m.lathe(4.9, -0.8, [[0.4, 90], [0.6, 92], [1.6, 93], [1.6, 93.6], [0.5, 93.7]], 12);
  m.paint(0xffc85a, PLAIN).info(5, 1, 0, 93).dome(4.9, 94.8, -0.8, 0.9, { tall: 1.7, n: 10 });
  m.paint(cu, PLAIN).info(5, 0.8, 0, 93);
  m.beam([-3, 78, 0], [-4.4, 72, -2.6], 2, 1.4);
  m.beam([-3.4, 69, -3.4], [-4.6, 76, -2.8], 2.6);
}

function sphinx(m) {
  m.paint(0xc2a878, STONE).info(9, 0.5, 3, 20);
  // facing the front: paws, body, chest, head with its cloth
  m.taper(0, 14, 0, 11, 9.5, 24, 6, 21);
  m.taper(0, -8, 0, 13, 6, 6, 4.4, 4);
  [-5.5, 5.5].forEach((x) => m.taper(x, -20, 0, 4, 2.4, 16, 1.9, 15));
  [-9, 9].forEach((x) => m.taper(x, 26, 0, 7, 3, 11, 2, 7));
  m.taper(0, -9, 11, 15.5, 3, 3, 2.7, 2.7);
  m.taper(0, -7.6, 11.5, 19.3, 5.4, 2.2, 3.2, 2.2);
  m.dome(0, 17, -10, 2.9, { tall: 1.15, n: 14 });
  m.taper(0, -9.2, 18, 20.2, 3.5, 3.4, 2.5, 2.6);
}

function brandenburg(m) {
  const st = 0xd8c8a4;
  m.info(4, 0.9, 3, 26).paint(st, STONE);
  // six pairs of columns; one passes through along z
  const xs = [-27.5, -16.6, -6.4, 6.4, 16.6, 27.5];
  xs.forEach((x) => {
    m.box(x, 0, 0, 2.2, 14.5, 9);
    [-6, 6].forEach((z) => { m.lathe(x, z, [[1.15, 0], [1.15, 0.8], [0.9, 1], [0.8, 13.6], [1.1, 14.5]], 16); });
  });
  m.box(0, 14.5, 0, 62, 2.4, 14.5);
  m.box(0, 16.9, 0, 60.5, 2.2, 13);
  m.box(0, 19.1, 0, 28, 2.6, 10);
  [-1, 1].forEach((s) => m.taper(s * 22, 0, 19.1, 20.1, 8, 6, 7, 5));
  // side houses
  m.paint(st, MASONRY).info(4, 0.6, 3, 13);
  [-1, 1].forEach((s) => { m.box(s * 40, 0, 6, 15, 9.5, 21); m.paint(0x8a7f6a, TILES).gable(s * 40, 9.5, 6, 16, 3, 22); m.paint(st, MASONRY); });
  // the quadriga
  m.paint(0x5f8f7c, PLAIN).info(4, 1, 0, 26);
  [-3.3, -1.1, 1.1, 3.3].forEach((x) => {
    m.box(x, 23, -2.4, 0.9, 1.3, 2.6);
    m.beam([x, 24, -3.4], [x, 25.6, -4.4], 0.7, 0.5);
    [-1, 1].forEach((q) => m.beam([x, 21.7, -2.4 + q], [x, 23.2, -2.4 + q], 0.35));
  });
  m.box(0, 22, 1, 2.6, 1.6, 2.6);
  m.lathe(0, 1, [[0.8, 23], [0.5, 25.2], [0.45, 26]], 10);
  m.beam([0.6, 24, 0.6], [0.8, 28, 0.2], 0.2);
}

function tvTower(m) {
  m.info(7, 0.6, 0, 368).paint(0xc9c6bf, PLAIN);
  m.lathe(0, 0, [[16, 0], [10, 6], [7.5, 20], [6, 60], [4.6, 200], [4.5, 250]], 24);
  m.paint(0xb8bec4, PLAIN).info(7, 0.4, 0, 368).dome(0, 219, 0, 16, { n: 32 });
  m.paint(0x3d4a55, GLASS).info(7, 0.6, 0, 240).lathe(0, 0, [[16.12, 214], [16.25, 219], [16.05, 223]], 32);
  m.paint(0xc9c6bf, PLAIN).cyl(0, 0, 6, 235, 252, 20);
  for (let i = 0; i < 10; i++) m.paint(i % 2 ? 0xe8e8e8 : 0xc23b2e, PLAIN).lathe(0, 0, [[lerp(3, 0.6, i / 10), 252 + i * 11.6], [lerp(3, 0.6, (i + 1) / 10), 252 + (i + 1) * 11.6]], 10);
}

// A gothic spire on a square tower
function spire(m, x, z, w, y0, y1, y2, col, roof) {
  m.paint(col, ARCADE).par4(4);
  const n = 3;
  for (let i = 0; i < n; i++) {
    const a = lerp(y0, y1, i / n), b = lerp(y0, y1, (i + 1) / n), k = 1 - i * 0.09;
    m.taper(x, z, a, b, (w / 2) * k, (w / 2) * k);
    m.paint(roof, PLAIN);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([p, q]) => m.lathe(x + (p * w * k) / 2, z + (q * w * k) / 2, [[w * 0.07, a], [w * 0.07, b - 1], [0, b + w * 0.35]], 6));
    m.paint(col, ARCADE);
  }
  m.paint(roof, PLAIN).lathe(x, z, [[w * 0.42, y1], [w * 0.4, y1 + 3], [w * 0.2, lerp(y1, y2, 0.52)], [0.3, y2 - 3], [0.9, y2 - 2], [0, y2]], 8, { turn: Math.PI / 8 });
}

function cologne(m) {
  // front (-z) is the west side
  const st = 0x6f675c;
  m.info(8, 0.75, 4, 157).paint(st, ARCADE);
  spire(m, -16, -54, 27, 0, 98, 157, st, 0x5b554c);
  spire(m, 16, -54, 27, 0, 98, 157, st, 0x5b554c);
  m.paint(st, ARCADE).box(0, 0, -54, 12, 60, 18);
  m.paint(0x4d5550, TILES).gable(0, 60, -54, 14, 16, 18);
  // nave, aisles, transept, choir
  m.paint(st, ARCADE).box(0, 0, 0, 15, 44, 100);
  m.paint(0x4d5550, TILES).gable(0, 44, 0, 16, 17, 102);
  m.paint(st, ARCADE).box(0, 0, 0, 45, 20, 90);
  m.paint(st, ARCADE).box(0, 0, 14, 84, 44, 15);
  m.paint(0x4d5550, TILES).gable(0, 44, 14, 86, 17, 16, true);
  m.paint(st, ARCADE).lathe(0, 50, [[22, 0], [22, 20], [7.5, 21], [7.5, 44], [0, 61]], 14);
  // flying buttresses with their pinnacles
  m.paint(0x625b51, PLAIN);
  for (let i = 0; i < 9; i++) {
    const z = -38 + i * 10.4;
    if (Math.abs(z - 14) < 9) continue;
    [-1, 1].forEach((s) => {
      m.beam([s * 20, 26, z], [s * 7.6, 40, z], 1);
      m.lathe(s * 20, z, [[1.3, 18], [1.3, 31], [0, 38]], 6);
    });
  }
  m.lathe(0, 14, [[3, 58], [2.6, 78], [0, 109]], 8);
}

function colosseum(m) {
  // long axis along z
  const A = 94, B = 78;
  m.info(6, 0.85, 7, 48).paint(0xc4ab85, ARCADE);
  const wall = (k, y0, y1, a0, a1, n, flip) => {
    for (let i = 0; i < n; i++) {
      const a = lerp(a0, a1, i / n), b = lerp(a0, a1, (i + 1) / n);
      const p = [Math.cos(a) * B * k, Math.sin(a) * A * k], q = [Math.cos(b) * B * k, Math.sin(b) * A * k];
      const l = 6.8;
      m.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], i * l);
      if (flip) {
        const s = [Math.cos(a) * B * flip, Math.sin(a) * A * flip], t = [Math.cos(b) * B * flip, Math.sin(b) * A * flip];
        m.quad([p[0], y1, p[1]], [q[0], y1, q[1]], [t[0], y1, t[1]], [s[0], y1, s[1]]);
      }
    }
  };
  // the outer ring stands on the north side only, stepped down where it broke off
  wall(1, 0, 48.5, 2.2, 5.6, 44, 0.955);
  wall(0.955, 0, 48.5, 2.2, 5.6, 44);
  wall(0.93, 0, 31, 0, TAU, 80, 0.86);
  // the seats, falling away to the arena
  m.paint(0xa8916c, STONE).par4(3);
  const N = 72;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU, b = ((i + 1) / N) * TAU;
    const f = (k, y, t) => [Math.cos(t) * B * k, y, Math.sin(t) * A * k];
    [[0.86, 31, 0.8, 24], [0.8, 20, 0.62, 10], [0.62, 6, 0.5, 2]].forEach(([k0, h0, k1, h1]) => {
      m.quad(f(k0, h0, a), f(k0, h0, b), f(k1, h1, b), f(k1, h1, a));
      m.quad(f(k1, h1, a), f(k1, h1, b), f(k1, 0, b), f(k1, 0, a));
    });
    if (i % 2) m.quad(f(0.86, 31, a), f(0.5, 2, a), f(0.5, 0, a), f(0.86, 0, a));
  }
  for (let i = -5; i <= 5; i++) m.box(i * 6, 0, 0, 1.2, 3.4, 78 * Math.sqrt(Math.max(0.05, 1 - (i / 6.2) ** 2)));
}

function bigBen(m) {
  const st = 0xc2a878;
  m.info(2, 0.9, 2, 96).paint(st, ARCADE);
  m.box(0, 0, 0, 12.4, 52, 12.4);
  m.paint(st, STONE).box(0, 52, 0, 13.6, 10.5, 13.6);
  m.paint(0xffffff, CLOCK).info(2, 1, 0, 96);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a), d = 6.88, r = 3.6;
    const i = m.n;
    m.grow(4, 6);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([u, v]) => m.vert(c * u * r - s * -d, 57.2 + v * r, s * u * r + c * -d, s, 0, -c, -u, v, 57));
    m.idx.set([i, i + 1, i + 2, i, i + 2, i + 3], m.ni);
    m.ni += 6;
  }
  m.info(2, 0.9, 2, 96).paint(st, ARCADE).box(0, 62.5, 0, 12.4, 6, 12.4);
  m.paint(0x4d5a58, TILES).taper(0, 0, 68.5, 77, 6.6, 6.6, 3.4, 3.4);
  m.paint(0xcaa84a, ARCADE).box(0, 77, 0, 6, 5, 6);
  m.paint(0x4d5a58, TILES).taper(0, 0, 82, 94, 3.3, 3.3, 0.2, 0.2);
  m.paint(0xcaa84a, PLAIN).beam([0, 93, 0], [0, 97, 0], 0.4, 0.1);
}

function towerBridge(m) {
  const st = 0xc4b698, bl = 0x4f86b0;
  // runs along z; the middle at the water
  [-41.5, 41.5].forEach((z) => {
    m.info(12, 0.8, 3, 65).paint(0xa89c86, STONE);
    m.lathe(0, z, [[17, -10], [17, 7.5], [0, 7.5]], 6, { squash: 0.62 });
    m.paint(st, ARCADE).par4(4).box(0, 7.5, z, 15, 38, 12);
    m.paint(0x59666c, TILES).taper(0, z, 45.5, 59, 6.6, 5.2, 1.4, 1.2);
    m.beam([0, 59, z], [0, 65, z], 0.8, 0.2);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([p, q]) => {
      m.paint(st, STONE).lathe(p * 7.5, z + q * 6, [[1.7, 7.5], [1.7, 48]], 8);
      m.paint(0x59666c, TILES).lathe(p * 7.5, z + q * 6, [[1.9, 48], [0, 56]], 8);
    });
  });
  // the high walkways, the roadway with its bascules
  m.paint(bl, LATTICE).par4(3);
  [-4.5, 4.5].forEach((x) => { m.box(x, 41, 0, 3, 3.6, 71); });
  m.paint(bl, PLAIN);
  [-4.5, 4.5].forEach((x) => { m.box(x, 40.6, 0, 3.2, 0.5, 71); m.box(x, 44.6, 0, 3.2, 0.4, 71); });
  m.paint(0x3a3d40, ROAD).box(0, 8, 0, 15, 1.2, 71);
  [-1, 1].forEach((s) => {
    m.paint(0x3a3d40, ROAD).box(0, 8, s * 92, 18, 1.2, 90);
    // the chains: from the tower tops down to the deck and up to the small towers at the ends
    [-8.4, 8.4].forEach((x) => {
      const p = [];
      for (let i = 0; i <= 10; i++) { const t = i / 10; p.push([x, 11 + 31 * (1 - t) ** 2, s * (48 + t * 62)]); }
      p.push([x, 22, s * 133]);
      m.paint(bl, PLAIN).tube(p, 1.4);
      p.forEach(([, y, z]) => m.beam([x, 9, z], [x, y, z], 0.35));
    });
    m.paint(st, ARCADE).par4(3);
    [-8, 8].forEach((x) => m.box(x, 0, s * 134, 4, 22, 6));
    m.box(0, 17, s * 134, 14, 5, 5);
    m.paint(0x59666c, TILES);
    [-8, 8].forEach((x) => m.taper(x, s * 134, 22, 27, 2.2, 3.2, 0.2, 0.4));
  });
}

function goldenGate(m) {
  const col = 0xb5452c;
  m.info(3, 0.8, 0, 227);
  // the middle of the main span; runs along z; y 0 is the sea
  const half = 640;
  const cable = (z) => (Math.abs(z) <= half ? 72 + 148 * (z / half) ** 2 : 220 - 150 * Math.min(1, (Math.abs(z) - half) / 343));
  [-half, half].forEach((z) => {
    m.paint(0x9a9184, STONE).par4(8).taper(0, z, -10, 13, 28, 14);
    m.paint(col, PLAIN);
    [-14, 14].forEach((x) => {
      [[13, 66, 5, 8], [66, 113, 4.6, 7.2], [113, 155, 4.1, 6.4], [155, 192, 3.7, 5.7], [192, 227, 3.3, 5]].forEach(([a, b, w, d]) => m.box(x, a, z, w * 1.5, b - a, d * 1.6));
    });
    [[104, 9], [146, 8], [183, 7], [217, 7]].forEach(([y, h]) => m.box(0, y, z, 24, h, 6));
    for (let i = 0; i < 2; i++) {
      m.beam([-11, 14 + i * 24, z], [11, 38 + i * 24, z], 2.2);
      m.beam([11, 14 + i * 24, z], [-11, 38 + i * 24, z], 2.2);
    }
  });
  const L = 983;
  m.paint(0x44464a, ROAD).box(0, 66, 0, 27, 1.2, L * 2);
  m.paint(col, LATTICE).par4(7);
  [-13.6, 13.6].forEach((x) => m.quad([x, 58.4, -L], [x, 58.4, L], [x, 66, L], [x, 66, -L]));
  m.paint(col, PLAIN);
  [-13.6, 13.6].forEach((x) => {
    m.beam([x, 58.4, -L], [x, 58.4, L], 0.9);
    m.beam([x, 67.6, -L], [x, 67.6, L], 0.4);
    const p = [];
    for (let i = -50; i <= 50; i++) p.push([x, cable((i / 50) * L), (i / 50) * L]);
    [-half, half].forEach((z) => p.push([x, 220, z]));
    p.sort((a, b) => a[2] - b[2]);
    m.tube(p, 1.1);
    for (let z = -L + 15; z < L; z += 15.2) if (Math.abs(Math.abs(z) - half) > 6) m.beam([x, 67, z], [x, cable(z), z], 0.28);
  });
  [-1, 1].forEach((s) => { m.paint(0xa89c8a, STONE).box(0, 0, s * (L + 4), 32, 68, 16); });
}

function onion(m, x, z, r, y, h, col, n = 20) {
  m.paint(col, PLAIN).lathe(x, z, [[r * 0.72, y], [r * 0.95, y + h * 0.14], [r, y + h * 0.27], [r * 0.86, y + h * 0.45], [r * 0.5, y + h * 0.64], [r * 0.16, y + h * 0.8], [r * 0.05, y + h * 0.92], [0, y + h]], n);
}

function taj(m) {
  const w = 0xf1ece2;
  m.info(1, 0.7, 6, 73).paint(w, STONE);
  m.box(0, -1, 0, 95, 7, 95);
  m.paint(w, ARCADE).par4(8);
  // an octagon: a square with cut corners
  const k = 28.5, c = 9;
  const P = [[-k + c, -k], [k - c, -k], [k, -k + c], [k, k - c], [k - c, k], [-k + c, k], [-k, k - c], [-k, -k + c]];
  P.forEach((p, i) => { const q = P[(i + 1) % 8]; m.quad([p[0], 6, p[1]], [q[0], 6, q[1]], [q[0], 27, q[1]], [p[0], 27, p[1]]); m.tri([p[0], 27, p[1]], [q[0], 27, q[1]], [0, 27, 0]); });
  // the great arches on each side
  m.par4(200);
  for (let i = 0; i < 4; i++) {
    m.place(0, 0, 0, i * 90 + (m.brg || 0));
    m.paint(w, STONE).par4(5).archWall(-10, 10, 6, 31, -29, 3, 5.6, 16);
    m.paint(0x9a8f80, PLAIN).quad([-6, 6, -27.6], [6, 6, -27.6], [6, 23, -27.6], [-6, 23, -27.6]);
  }
  m.place(0, 0, 0, m.brg || 0);
  m.paint(w, PLAIN).lathe(0, 0, [[9.6, 27], [9.6, 38]], 32);
  onion(m, 0, 0, 10.8, 38, 27, w, 36);
  m.paint(0xc9a64c, PLAIN).beam([0, 64, 0], [0, 73, 0], 0.7, 0.1);
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, z]) => {
    m.paint(w, ARCADE).par4(3).lathe(x * 16, z * 16, [[3.8, 27], [3.8, 33]], 12);
    onion(m, x * 16, z * 16, 4.3, 33, 9, w);
    m.paint(w, PLAIN).lathe(x * 43.5, z * 43.5, [[2.8, 6], [2.5, 17], [3.4, 17.4], [3.4, 18], [2.3, 18.2], [2.1, 28], [3, 28.4], [3, 29], [1.9, 29.2], [1.8, 38], [2.7, 38.4], [2.7, 39], [1.5, 39.4], [1.5, 42]], 14);
    onion(m, x * 43.5, z * 43.5, 1.8, 42, 5, w, 12);
  });
  // the long pool in front
  m.paint(0xcfc2ac, STONE).par4(4);
  [-8, 8].forEach((x) => m.box(x, -1, -150, 5, 1.6, 170));
  m.paint(0x2f5a63, GLASS).par4(0).box(0, -1, -150, 11, 1.1, 170);
}

function opera(m) {
  // front (-z): towards the harbour
  m.info(14, 0.7, 5, 67).paint(0xb89f88, STONE);
  m.taper(0, 8, -4, 5, 57, 88, 56, 86);
  m.taper(0, 14, 5, 12, 46, 62, 44, 56);
  // a shell: two halves of a ball meeting in a ridge that leans forward
  const shell = (cx, z0, len, w, h, dir) => {
    const N = 10, K = 9;
    m.paint(0xf4f0e6, PLAIN);
    [-1, 1].forEach((s) => {
      const f = (i, k) => {
        const t = i / N, q = k / K;              // t: along from the open mouth to the foot; q: ridge to ground
        const ridgeY = h * Math.sin(Math.PI * 0.5 * (1 - t) ** 0.72);
        const ridgeZ = z0 + dir * len * (t - 0.22 * Math.sin((1 - t) * 1.57));
        const a = q * Math.PI * 0.5;
        const wide = w * Math.sin(Math.PI * (0.32 + 0.68 * t)) ** 0.7;
        return [cx + s * wide * Math.sin(a), 11 + ridgeY * Math.cos(a) ** 0.8, lerp(ridgeZ, z0 + dir * len * lerp(0.28, 1, t), Math.sin(a))];
      };
      for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) m.quad(f(i, k), f(i + 1, k), f(i + 1, k + 1), f(i, k + 1));
      // the glass wall set back in the mouth
      m.paint(0x5a4a38, GLASS);
      for (let k = 0; k < K; k++) { const a = f(1, k), b = f(1, k + 1); m.quad([cx, 11, a[2]], [b[0], 11, b[2]], b, a); }
      m.paint(0xf4f0e6, PLAIN);
    });
  };
  [[-19, 1], [21, 0.86]].forEach(([x, k]) => {
    shell(x, -58, 44 * k, 17 * k, 32 * k, 1);
    shell(x, -34, 48 * k, 20 * k, 44 * k, 1);
    shell(x, -8, 50 * k, 22 * k, 56 * k, 1);
    shell(x, 62, 30 * k, 17 * k, 30 * k, -1);
  });
  shell(-38, 74, 22, 9, 17, -1);
  shell(-38, 56, 20, 9, 14, 1);
}

function harbourBridge(m) {
  const col = 0x59636a;
  m.info(15, 0.6, 9, 134);
  const half = 251.5;
  const lo = (z) => 8 + 98 * (1 - (z / half) ** 2);
  const hi = (z) => Math.max(lo(z) + 18, 66 + 68 * (1 - (z / half) ** 2));
  const N = 28;
  [-15, 15].forEach((x) => {
    for (let i = 0; i < N; i++) {
      const a = lerp(-half, half, i / N), b = lerp(-half, half, (i + 1) / N);
      m.paint(col, PLAIN);
      m.beam([x, lo(a), a], [x, lo(b), b], 3);
      m.beam([x, hi(a), a], [x, hi(b), b], 2.4);
      m.beam([x, lo(a), a], [x, hi(a), a], 1.6);
      if (i < N / 2) m.beam([x, hi(a), a], [x, lo(b), b], 1.4); else m.beam([x, lo(a), a], [x, hi(b), b], 1.4);
      if (lo(a) > 53) m.beam([x, 53, a], [x, lo(a), a], 0.9);
      if (i % 2 === 0 && x > 0) { m.beam([-15, hi(a), a], [15, hi(a), a], 1.2); m.beam([-15, hi(a), a], [15, hi(b), b], 0.9); }
    }
    m.beam([x, lo(half), half], [x, hi(half), half], 2);
  });
  m.paint(0x46494d, ROAD).box(0, 51, 0, 49, 2.4, 620);
  m.paint(col, LATTICE).par4(6);
  [-24, 24].forEach((x) => m.quad([x, 48, -310], [x, 48, 310], [x, 55, 310], [x, 55, -310]));
  m.paint(0xb8a88a, STONE).par4(6);
  [-1, 1].forEach((s) => [-26, 26].forEach((x) => { m.taper(x, s * 268, 0, 54, 9, 14); m.taper(x, s * 268, 54, 89, 6.5, 10, 5.5, 8.5); }));
}

function burjKhalifa(m) {
  m.info(11, 0.35, 0, 828).paint(0x8fa3b3, GLASS);
  // three wings that step back in a spiral
  const T = [[45, 0], [120, 1], [180, 2], [245, 0], [310, 1], [370, 2], [430, 0], [485, 1], [535, 2], [580, 0]];
  const wing = (k) => {
    const a = (k * TAU) / 3 + 0.35;
    let len = 58, y = 0;
    T.filter((t) => t[1] === k).concat([[600, k]]).forEach(([top]) => {
      const c = Math.cos(a), s = Math.sin(a), w = 10.5;
      const px = -s * w, pz = c * w;
      m.quad([px, y, pz], [c * len + px, y, s * len + pz], [c * len + px, top, s * len + pz], [px, top, pz]);
      m.quad([-px, y, -pz], [c * len - px, y, s * len - pz], [c * len - px, top, s * len - pz], [-px, top, -pz]);
      m.lathe(c * len, s * len, [[w, y], [w, top], [0, top]], 14);
      m.quad([px, top, pz], [c * len + px, top, s * len + pz], [c * len - px, top, s * len - pz], [-px, top, -pz]);
      y = top;
      len *= 0.72;
    });
  };
  [0, 1, 2].forEach(wing);
  m.lathe(0, 0, [[16, 0], [15, 600], [10, 602], [9, 650], [6.5, 652], [6, 700], [4, 702], [3.4, 750], [2, 752], [0.6, 828]], 18);
  m.paint(0xcfc8ba, FLAT).lathe(0, 0, [[74, 0], [74, 6], [0, 6]], 30);
}

function cristo(m) {
  m.info(5, 1, 3, 38).paint(0x4c4a46, STONE).taper(0, 0, -6, 8, 5, 5, 4.4, 4.4);
  m.paint(0xdedbd0, PLAIN);
  m.lathe(0, 0, [[3.1, 8], [2.6, 12], [2.35, 20], [2.7, 28], [2.4, 32], [1, 33.8]], 18, { squash: 0.75 });
  m.lathe(0, -0.1, [[1.05, 33.4], [1.35, 35], [1.3, 36.6], [0.7, 37.8], [0, 38]], 14);
  [-1, 1].forEach((s) => {
    // the arms with their hanging sleeves
    m.quad([s * 2, 32, 0], [s * 11.5, 31.2, 0], [s * 11.5, 29.2, 0.2], [s * 2.4, 25.6, 0.2]);
    m.beam([s * 1.6, 31.2, 0], [s * 11.6, 30.4, 0], 2.7, 1.8);
    m.beam([s * 11.6, 30.4, 0], [s * 14, 30.4, 0], 1.2, 0.7);
  });
}

function pisa(m) {
  // leans to the front by just under four degrees
  const t = 0.069;
  m.info(10, 0.9, 3, 57).paint(0xe6dfce, ARCADE);
  const lean = (i0) => { for (let i = i0; i < m.n; i++) { const y = m.pos[i * 3 + 1]; m.pos[i * 3 + 2] -= Math.cos(m.lean0) * y * t; m.pos[i * 3] += Math.sin(m.lean0) * y * t; } };
  m.lean0 = ((m.brg || 0) * Math.PI) / 180;
  const i0 = m.n;
  m.lathe(0, 0, [[7.8, 0], [7.8, 11]], 30);
  for (let k = 0; k < 6; k++) {
    const y = 11 + k * 6.05;
    m.paint(0xcfc6b2, PLAIN).lathe(0, 0, [[6.2, y], [6.2, y + 5.6]], 24);
    m.paint(0xe6dfce, PLAIN);
    ring(30, (a) => m.beam([Math.cos(a) * 7.4, y, Math.sin(a) * 7.4], [Math.cos(a) * 7.4, y + 5, Math.sin(a) * 7.4], 0.42));
    m.lathe(0, 0, [[6.2, y + 5], [7.8, y + 5.1], [7.8, y + 6.05], [6.2, y + 6.05]], 30);
  }
  m.paint(0xe6dfce, ARCADE).lathe(0, 0, [[5.6, 47.3], [5.6, 56], [0, 56.4]], 24);
  lean(i0);
}

function arcTriomphe(m) {
  const st = 0xcdbf9f;
  m.info(4, 0.95, 4, 50).paint(st, STONE);
  // one passes through along z
  m.archWall(-22.4, 22.4, 0, 38, 0, 22, 7.3, 22);
  m.paint(st, ARCADE).par4(45);
  [-22.5, 22.5].forEach((x) => m.quad([x, 0, -11], [x, 0, 11], [x, 38, 11], [x, 38, -11]));
  m.paint(st, STONE).par4(4);
  m.box(0, 38, 0, 47, 2.4, 24.5);
  m.box(0, 40.4, 0, 44, 8.2, 21.5);
  m.box(0, 48.6, 0, 45.4, 1.2, 23);
  [-1, 1].forEach((s) => [-14.8, 14.8].forEach((x) => m.taper(x, s * 11.6, 5, 17, 3.4, 1.4, 2, 0.8)));
}

function stPeters(m) {
  // the dome on the church the map has; front (-z) east
  const st = 0xd9cdb4;
  m.info(5, 0.85, 5, 136).paint(st, ARCADE);
  m.lathe(0, 0, [[27, 44], [27, 52], [24.5, 53], [24.5, 73], [26, 74], [26, 77]], 32);
  ring(16, (a) => m.paint(st, STONE).beam([Math.cos(a) * 26.4, 54, Math.sin(a) * 26.4], [Math.cos(a) * 26.4, 73, Math.sin(a) * 26.4], 2.6));
  m.paint(0x8a94a0, PLAIN).dome(0, 77, 0, 23.6, { from: 0, tall: 1.28, n: 40 });
  ring(16, (a) => {
    const p = [];
    for (let i = 0; i <= 10; i++) { const b = (i / 10) * 1.42; p.push([Math.cos(a) * 23.9 * Math.cos(b), 77 + 30.6 * Math.sin(b), Math.sin(a) * 23.9 * Math.cos(b)]); }
    m.paint(0xb8bcc0, PLAIN).tube(p, 0.9);
  });
  m.paint(st, ARCADE).par4(2).lathe(0, 0, [[5.2, 106], [5.2, 119]], 14);
  m.paint(0x8a94a0, PLAIN).lathe(0, 0, [[5.8, 119], [1, 128]], 14);
  m.paint(0xd0a94a, PLAIN).dome(0, 130, 0, 1.25, { n: 10 });
  m.beam([0, 131, 0], [0, 136.5, 0], 0.4);
  // the colonnade round the square
  m.paint(st, STONE).par4(4);
  for (let k = 0; k < 2; k++) {
    const s = k ? 1 : -1;
    for (let i = 0; i < 36; i++) {
      const a = lerp(-1.15, 1.15, i / 36), b = lerp(-1.15, 1.15, (i + 1) / 36);
      const P = (t, r) => [s * (28 + r * Math.cos(t)), -245 + r * Math.sin(t) * 1.02];
      const A = P(a, 72), B = P(b, 72), C = P(b, 88), D = P(a, 88);
      m.quad([A[0], 15, A[1]], [B[0], 15, B[1]], [C[0], 15, C[1]], [D[0], 15, D[1]]);
      m.quad([A[0], 15, A[1]], [B[0], 15, B[1]], [B[0], 19, B[1]], [A[0], 19, A[1]]);
      m.quad([D[0], 15, D[1]], [C[0], 15, C[1]], [C[0], 19, C[1]], [D[0], 19, D[1]]);
      [73, 78, 82, 87].forEach((r) => { const q = P(a, r); m.beam([q[0], 0, q[1]], [q[0], 15, q[1]], 1.5); });
    }
  }
  m.paint(0xb98a72, PLAIN).beam([0, 0, -245], [0, 41, -245], 2.8, 1.8);
}

function sagrada(m) {
  const st = 0xc2ab86;
  m.info(9, 0.8, 3, 172);
  m.paint(st, ARCADE).box(0, 0, 0, 30, 45, 84);
  m.paint(0x9a8a72, TILES).gable(0, 45, 0, 30, 10, 84);
  m.paint(st, ARCADE).box(0, 0, 14, 60, 42, 26);
  const tower = (x, z, r, h, tip) => {
    m.paint(st, ARCADE).par4(2).lathe(x, z, [[r, 0], [r * 0.98, h * 0.45], [r * 0.82, h * 0.7], [r * 0.45, h * 0.9], [r * 0.22, h * 0.97]], 14);
    m.paint(tip, PLAIN).lathe(x, z, [[r * 0.25, h * 0.96], [r * 0.4, h * 0.975], [0, h]], 8);
  };
  // the façades of the birth and of the passion, four towers each; the evangelists; Mary; the tower of Jesus
  [-1, 1].forEach((s) => [-13.5, -5, 5, 13.5].forEach((q) => tower(s * 32, 14 + q, 3.9, Math.abs(q) > 9 ? 98 : 107, 0xd8b24a)));
  [[-9, 5], [9, 5], [-9, 23], [9, 23]].forEach(([x, z]) => tower(x, z, 5, 135, 0xf0ead8));
  tower(0, 38, 6.4, 138, 0xeef2f4);
  tower(0, 14, 8.6, 160, 0xf0ead8);
  m.paint(0xf4f2ea, PLAIN).beam([0, 155, 14], [0, 172.5, 14], 2);
  m.beam([-6, 166, 14], [6, 166, 14], 2);
  m.beam([0, 166, 8], [0, 166, 20], 2);
}

function basil(m) {
  const br = 0xa8432e, wh = 0xe8e0d0;
  m.info(13, 0.9, 3, 60);
  m.paint(wh, ARCADE).lathe(0, 0, [[24, 0], [24, 9], [0, 10]], 8, { turn: Math.PI / 8 });
  const tw = (x, z, r, h, d, a, b) => {
    m.paint(br, ARCADE).par4(2).lathe(x, z, [[r, 8], [r, h * 0.62]], 8);
    m.paint(wh, PLAIN).lathe(x, z, [[r * 1.12, h * 0.6], [r * 1.12, h * 0.63], [r * 0.7, h * 0.66]], 8);
    m.paint(br, PLAIN).lathe(x, z, [[r * 0.68, h * 0.65], [r * 0.66, h * 0.76]], 12);
    // striped onions
    const S = 12;
    const P = [[0.72, 0], [0.96, 0.14], [1, 0.27], [0.86, 0.45], [0.5, 0.64], [0.16, 0.8], [0, 1]];
    for (let i = 0; i < S; i++) m.paint(i % 2 ? a : b, PLAIN).lathe(x, z, P.map(([p, q]) => [p * d, h * 0.75 + q * h * 0.25]), 2, { from: i / S, to: (i + 1) / S });
    m.paint(0xd8b24a, PLAIN).beam([x, h, z], [x, h + 3.5, z], 0.35, 0.1);
  };
  const C = [[0x2f7a4a, 0xd8b24a], [0x3a68b0, 0xf0f0f0], [0xb8322a, 0x2f7a4a], [0xd8b24a, 0x2f7a4a], [0x3a68b0, 0xd8b24a], [0xb8322a, 0xf0e6d0], [0x2f7a4a, 0xb8322a], [0x3a68b0, 0x7ab0d8]];
  ring(8, (a, i) => tw(Math.cos(a) * 15.5, Math.sin(a) * 15.5, i % 2 ? 3 : 4.1, i % 2 ? 30 : 38, i % 2 ? 3.5 : 4.6, ...C[i]));
  m.paint(br, ARCADE).lathe(0, 0, [[6, 9], [6, 28]], 8);
  m.paint(wh, PLAIN).lathe(0, 0, [[6.8, 27], [6.8, 29], [5.6, 31]], 8);
  m.paint(br, STONE).lathe(0, 0, [[5.6, 31], [1.8, 50]], 8);
  onion(m, 0, 0, 2.3, 50, 7, 0xd8b24a, 14);
  m.beam([0, 56, 0], [0, 61, 0], 0.4, 0.1);
}

function londonEye(m) {
  const R = 60, y0 = 70;
  m.info(2, 1, 4, 135);
  // the wheel stands across x (its plane is x-y)
  const at = (a, r, z) => [Math.cos(a) * r, y0 + Math.sin(a) * r, z];
  const N = 64;
  m.paint(0xe8ecef, PLAIN);
  [[R, -2.4], [R, 2.4], [R - 5, 0]].forEach(([r, z]) => { const p = []; for (let i = 0; i <= N; i++) p.push(at((i / N) * TAU, r, z)); m.tube(p, 0.8); });
  ring(64, (a, i) => {
    m.beam(at(a, R, i % 2 ? -2.4 : 2.4), at(a + 0.05, R - 5, 0), 0.35);
    m.beam([0, y0, i % 2 ? -4 : 4], at(a, R - 5, 0), 0.16);
  });
  m.lathe(0, 0, [[0.1, y0 - 2]], 3);
  m.beam([0, y0, -11], [0, y0, 6], 4);
  ring(32, (a) => {
    const c = at(a, R + 4, 0);
    m.paint(0xaecbdc, GLASS).par4(0).dome(c[0], c[1], c[2], 2.4, { n: 10 });
  });
  m.paint(0xe8ecef, PLAIN);
  [-1, 1].forEach((s) => m.beam([s * 21, 0, 24], [0, y0, 5], 3.4, 2));
  m.paint(0x8a8f94, FLAT).box(0, 0, 2, 60, 5, 12);
}

function neuschwanstein(m) {
  // long axis along z, front (-z) west: the palas
  const w = 0xe9e4d8, sl = 0x5a6878;
  m.info(16, 0.8, 3, 65);
  m.paint(0x8f8878, STONE).par4(5).taper(0, 0, -22, 0, 18, 62, 15, 60);
  const wall = (x, z, a, h, d, r) => { m.paint(w, MASONRY).box(x, 0, z, a, h, d); m.paint(sl, TILES).gable(x, h, z, a + 1, r, d + 1); };
  const tw = (x, z, r, h, cone) => { m.paint(w, MASONRY).lathe(x, z, [[r, 0], [r, h - 3], [r * 1.2, h - 2.4], [r * 1.2, h]], 16); m.paint(sl, TILES).lathe(x, z, [[r * 1.28, h], [0, h + cone]], 16); };
  wall(0, -34, 20, 34, 42, 13);
  wall(-7, 10, 11, 20, 46, 7);
  wall(9, 8, 9, 14, 40, 6);
  wall(0, 52, 26, 16, 12, 6);
  tw(9.5, -12, 4.2, 52, 13);
  tw(-9.5, -54, 2.8, 38, 9);
  tw(9.5, -54, 2.8, 38, 9);
  tw(-10, -14, 2.4, 40, 8);
  tw(-10, 34, 3.6, 34, 9);
  m.paint(w, MASONRY).box(8, 0, 32, 8, 38, 8);
  m.paint(sl, TILES).taper(8, 32, 38, 46, 4.6, 4.6, 0.2, 0.2);
  tw(-12, 52, 3, 21, 7);
  tw(12, 52, 3, 21, 7);
}

function tokyoTower(m) {
  m.info(3, 1, 6, 333);
  const half = (y) => 1.3 + 41 * Math.exp(-y / 62) * (1 - y / 420);
  const N = 20;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 252, b = ((i + 1) / N) * 252;
    const col = i >= 13 && i % 2 ? 0xeeeae2 : 0xe0522c;
    if (a < 40) {
      // open legs at the foot
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      m.paint(col, LATTICE).par4(5);
      c.forEach(([x, z]) => {
        const h0 = half(a), h1 = half(b), w = lerp(12, 8, a / 40);
        [[0, 1], [1, 0]].forEach(([p, q]) => m.quad([x * h0, a, z * h0], [x * (h0 - w * p), a, z * (h0 - w * q)], [x * (h1 - w * p), b, z * (h1 - w * q)], [x * h1, b, z * h1]));
        m.paint(col, PLAIN).beam([x * h0, a, z * h0], [x * h1, b, z * h1], 1.8);
        m.paint(col, LATTICE);
      });
    } else latticeStage(m, a, b, half(a), half(b), 1.5, 5, col);
  }
  m.paint(0xeeeae2, GLASS).box(0, 145, 0, 27, 9, 27);
  m.paint(0xeeeae2, PLAIN).box(0, 154, 0, 28, 1.5, 28);
  m.paint(0xeeeae2, GLASS).lathe(0, 0, [[5, 248], [6.4, 251], [6.4, 255], [4, 257]], 14);
  for (let i = 0; i < 7; i++) m.paint(i % 2 ? 0xeeeae2 : 0xe0522c, PLAIN).beam([0, 256 + i * 11, 0], [0, 267 + i * 11, 0], 2.2 - i * 0.25);
}

function skytree(m) {
  const c = 0xcfdbe2;
  m.info(4, 0.8, 8, 634).paint(c, LATTICE);
  // three-cornered at the foot, round higher up
  const N = 22;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 470, b = ((i + 1) / N) * 470;
    const f = (y) => { const r = lerp(37, 9.5, Math.min(1, y / 470) ** 0.62); const tri = Math.max(0, 1 - y / 300); return Array.from({ length: 12 }, (_, k) => { const t = (k / 12) * TAU; const q = 1 - 0.32 * tri * (0.5 - 0.5 * Math.cos(3 * t)); return [Math.cos(t) * r * q, y, Math.sin(t) * r * q]; }); };
    const p = f(a), q = f(b);
    for (let k = 0; k < 12; k++) {
      m.quad(p[k], p[(k + 1) % 12], q[(k + 1) % 12], q[k]);
      if (k % 2 === 0) { m.paint(c, PLAIN).beam(p[k], q[k], 1.6); m.paint(c, LATTICE); }
    }
  }
  m.paint(0xaebcc4, PLAIN).lathe(0, 0, [[4, 0], [4, 495]], 12);
  m.paint(0xb8c8d2, GLASS).lathe(0, 0, [[10, 336], [17, 345], [17.6, 356], [15, 360]], 28);
  m.lathe(0, 0, [[9, 442], [13.5, 446], [13.5, 455], [10, 458]], 28);
  m.paint(c, PLAIN).lathe(0, 0, [[4.4, 495], [3.6, 560], [3, 562], [2.4, 610], [1.2, 634]], 12);
}

function cnTower(m) {
  m.info(6, 0.8, 0, 553).paint(0xb8b4aa, PLAIN);
  for (let k = 0; k < 3; k++) {
    const a = (k * TAU) / 3, c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < 12; i++) {
      const y0 = (i / 12) * 338, y1 = ((i + 1) / 12) * 338;
      const r0 = lerp(33, 8, (i / 12) ** 0.6), r1 = lerp(33, 8, ((i + 1) / 12) ** 0.6), w = 3.2;
      m.quad([-s * w, y0, c * w], [c * r0 - s * w, y0, s * r0 + c * w], [c * r1 - s * w, y1, s * r1 + c * w], [-s * w, y1, c * w]);
      m.quad([s * w, y0, -c * w], [c * r0 + s * w, y0, s * r0 - c * w], [c * r1 + s * w, y1, s * r1 - c * w], [s * w, y1, -c * w]);
      m.quad([c * r0 - s * w, y0, s * r0 + c * w], [c * r0 + s * w, y0, s * r0 - c * w], [c * r1 + s * w, y1, s * r1 - c * w], [c * r1 - s * w, y1, s * r1 + c * w]);
    }
  }
  m.lathe(0, 0, [[7, 0], [6, 446]], 14);
  m.paint(0x8a9096, PLAIN).lathe(0, 0, [[9, 332], [21, 338], [22.8, 343], [21, 347]], 32);
  m.paint(0x3a4650, GLASS).lathe(0, 0, [[21, 347], [20.4, 354]], 32);
  m.paint(0xb8b4aa, PLAIN).lathe(0, 0, [[20.8, 354], [18, 362], [8, 369]], 32);
  m.paint(0x3a4650, GLASS).lathe(0, 0, [[6, 444], [8.6, 448], [8.2, 454], [4, 458]], 20);
  m.paint(0xd8d8d4, PLAIN).lathe(0, 0, [[3, 457], [2, 500], [1.4, 530], [0.4, 553]], 10);
}

function spaceNeedle(m) {
  m.info(6, 0.9, 0, 184).paint(0xe6e4dc, PLAIN);
  for (let k = 0; k < 3; k++) {
    const a = (k * TAU) / 3;
    [-0.13, 0.13].forEach((d) => {
      const p = [];
      for (let i = 0; i <= 14; i++) { const t = i / 14; const r = 17 - 27 * t + 25.5 * t * t - 4 * t ** 3; p.push([Math.cos(a + d * (0.4 + 2.2 / Math.max(r, 3))) * r, t * 146, Math.sin(a + d * (0.4 + 2.2 / Math.max(r, 3))) * r]); }
      m.tube(p, 1.7);
    });
  }
  m.paint(0xb8b8b4, PLAIN).lathe(0, 0, [[3, 0], [3, 146]], 6);
  m.paint(0xe6e4dc, PLAIN).lathe(0, 0, [[6, 146], [18.6, 151], [21, 153], [20.6, 154.4], [15, 155]], 36);
  m.paint(0x40525c, GLASS).lathe(0, 0, [[15, 155], [14.4, 158.5]], 36);
  m.paint(0xe6e4dc, PLAIN).lathe(0, 0, [[18, 158.5], [15, 161], [6, 166], [2.6, 168]], 36);
  m.lathe(0, 0, [[1.4, 168], [0.3, 184]], 8);
}

function stonehenge(m) {
  m.info(2, 0.2, 2, 7).paint(0x8c8a80, STONE);
  const stone = (r, a, w, h, d, tilt = 0) => { const c = Math.cos(a), s = Math.sin(a); m.place(c * r, 0, s * r, (a * 180) / Math.PI + 90 + tilt); m.taper(0, 0, -0.5, h, w / 2, d / 2, w * 0.43, d * 0.4); };
  // the sarsen ring, a third of it fallen, lintels where neighbours stand
  const up = (i) => ![7, 11, 12, 14, 15, 18, 19, 22, 23, 25, 26].includes(i);
  ring(30, (a, i) => {
    if (!up(i)) { if (i % 3 === 0) { m.place(Math.cos(a) * 17, 0, Math.sin(a) * 17, i * 40); m.box(0, -0.3, 0, 2.1, 1.1, 4); } return; }
    stone(15.4, a, 2.1, 4.1, 1.1);
    if (up(i + 1) && i !== 3 && i !== 20) { m.place(Math.cos(a + TAU / 60) * 15.4, 0, Math.sin(a + TAU / 60) * 15.4, ((a + TAU / 60) * 180) / Math.PI + 90); m.box(0, 4.1, 0, 3.3, 0.8, 1.1); }
  });
  // the great trilithons in their horseshoe
  [[-2.1, 6], [-1.05, 6.4], [0, 7.3], [1.05, 6.4], [2.1, 6]].forEach(([b, h], k) => {
    const a = b + Math.PI * 0.3;
    if (k !== 2) { [-0.2, 0.2].forEach((d) => stone(7.6, a + d, 2.3, h, 1.3)); m.place(Math.cos(a) * 7.6, 0, Math.sin(a) * 7.6, (a * 180) / Math.PI + 90); m.box(0, h, 0, 4.8, 1, 1.4); } else stone(7.6, a + 0.2, 2.4, h, 1.3);
  });
  ring(22, (a, i) => { if (i % 4) stone(11.5, a, 0.8, 1.2 + (i % 3) * 0.4, 0.6, i * 13); });
}

function gatewayArch(m) {
  m.info(1, 0.6, 0, 192).paint(0xc2c8cc, PLAIN);
  // the weighted catenary, along z; its cross-section a triangle that thins towards the top
  const N = 60, A = 21.0, B = 91.2 / Math.acosh(192 / 21 + 1);
  const f = (i) => { const z = 91.2 * Math.sin((i / N - 0.5) * Math.PI); return [z, 192 - A * (Math.cosh(z / B) - 1)]; };
  const sec = (i) => {
    const [z, y] = f(i), [z0, y0] = f(Math.max(0, i - 1)), [z1, y1] = f(Math.min(N, i + 1));
    const l = Math.hypot(z1 - z0, y1 - y0), nz = (y1 - y0) / l, ny = -(z1 - z0) / l;
    const w = lerp(8.2, 2.6, Math.max(0, y) / 192);
    // outer edge flat, inner edge a corner
    return [[-w, y - ny * w * 0.6, z - nz * w * 0.6], [w, y - ny * w * 0.6, z - nz * w * 0.6], [0, y + ny * w, z + nz * w]];
  };
  for (let i = 0; i < N; i++) { const a = sec(i), b = sec(i + 1); for (let k = 0; k < 3; k++) m.quad(a[k], b[k], b[(k + 1) % 3], a[(k + 1) % 3]); }
}

function obelisk(m) {
  m.info(3, 0.95, 5, 169).paint(0xd8d4c8, STONE).taper(0, 0, 0, 46, 8.4, 8.4, 7.7, 7.7, false);
  m.paint(0xcfc8ba, STONE).taper(0, 0, 46, 152.5, 7.7, 7.7, 5.25, 5.25, false);
  m.taper(0, 0, 152.5, 169.3, 5.25, 5.25, 0.1, 0.1);
}

function capitol(m) {
  // the dome on the building the map has
  const w = 0xefece2;
  m.info(4, 0.9, 3, 88).paint(w, ARCADE);
  m.lathe(0, 0, [[20.5, 20], [20.5, 27], [19, 28]], 32);
  m.paint(w, PLAIN).lathe(0, 0, [[14.6, 28], [14.6, 41]], 28);
  ring(36, (a) => m.beam([Math.cos(a) * 17.6, 28, Math.sin(a) * 17.6], [Math.cos(a) * 17.6, 39, Math.sin(a) * 17.6], 1));
  m.lathe(0, 0, [[18.6, 39], [18.6, 41.5], [15.6, 42]], 36);
  m.paint(w, ARCADE).lathe(0, 0, [[15.4, 41.5], [15.2, 50], [15.8, 51]], 36);
  m.paint(w, PLAIN).dome(0, 51, 0, 14.8, { from: 0, tall: 1.18, n: 36 });
  m.paint(w, ARCADE).par4(1).lathe(0, 0, [[4, 67], [4, 76]], 12);
  m.paint(w, PLAIN).lathe(0, 0, [[4.4, 76], [1.4, 81]], 12);
  m.paint(0x6a7a6c, PLAIN).lathe(0, 0, [[1, 81], [0.8, 86], [0, 88]], 8);
}

function reichstagDome(m) {
  m.info(5, 0.9, 3, 48);
  m.paint(0xcfe0e6, LATTICE).par4(2).dome(0, 26, 0, 19.5, { from: 0, tall: 1.12, n: 36 });
  m.paint(0xdfe6e8, PLAIN);
  ring(24, (a) => { const p = []; for (let i = 0; i <= 8; i++) { const b = (i / 8) * 1.45; p.push([Math.cos(a) * 19.6 * Math.cos(b), 26 + 22 * Math.sin(b), Math.sin(a) * 19.6 * Math.cos(b)]); } m.tube(p, 0.4); });
  m.lathe(0, 0, [[2, 25], [3, 32], [8, 44]], 18);
  // the ramps winding up
  for (let k = 0; k < 2; k++) for (let i = 0; i < 40; i++) {
    const f = (t, r) => { const y = 26 + 17 * t, q = Math.sqrt(Math.max(0.05, 1 - ((y - 26) / 22) ** 2)) * 19 - r; const a = t * 7.5 + k * Math.PI; return [Math.cos(a) * q, y, Math.sin(a) * q]; };
    m.quad(f(i / 40, 0.5), f((i + 1) / 40, 0.5), f((i + 1) / 40, 2.4), f(i / 40, 2.4));
  }
}

function elphi(m) {
  m.info(7, 0.5, 4, 110).paint(0x8f4a36, MASONRY);
  // a wedge: wide in the east (+z is the back); front (-z) points west down the river
  const foot = [[-11, -57], [11, -57], [42, 50], [-42, 50]];
  const wall = (y0, h, st, col) => foot.forEach((p, i) => {
    const q = foot[(i + 1) % 4], N = 14;
    m.paint(col, st);
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (let k = 0; k < N; k++) { const a = k / N, b = (k + 1) / N; const A = [lerp(p[0], q[0], a), lerp(p[1], q[1], a)], B = [lerp(p[0], q[0], b), lerp(p[1], q[1], b)]; m.quad([A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], h(B), B[1]], [A[0], h(A), A[1]], a * L); }
  });
  const roof = ([x, z]) => 86 + 9 * Math.abs(Math.sin((z + 57) * 0.055)) + 6 * Math.abs(Math.sin(x * 0.075 + 0.8)) - (z + 57) * 0.05 + (z < -50 ? 12 : 0);
  wall(0, () => 35, MASONRY, 0x8f4a36);
  m.paint(0x6a6f72, FLAT).quad(...foot.map(([x, z]) => [x, 35, z]));
  m.paint(0x9ab4c2, GLASS).info(7, 0.6, 0, 110);
  wall(38, roof, GLASS, 0x9ab4c2);
  const N = 18, K = 10;
  m.paint(0xeef0f0, PLAIN);
  const P = (i, k) => { const t = i / N, w = lerp(11, 42, t); const p = [lerp(-w, w, k / K), lerp(-57, 50, t)]; return [p[0], roof(p), p[1]]; };
  for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) m.quad(P(i, k), P(i + 1, k), P(i + 1, k + 1), P(i, k + 1));
}

function frauenkircheM(m) {
  const br = 0x9c5a44;
  m.info(8, 0.7, 3, 99);
  // front (-z) west
  m.paint(br, ARCADE).box(0, 0, 8, 38, 32, 92);
  m.paint(0x9a4a34, TILES).gable(0, 32, 8, 40, 27, 92);
  [-12, 12].forEach((x) => {
    m.paint(br, MASONRY).box(x, 0, -44, 13.5, 62, 13.5);
    m.lathe(x, -44, [[7, 62], [7, 82]], 8);
    m.paint(0x6fa08c, PLAIN).lathe(x, -44, [[6.4, 82], [7.6, 85], [7.4, 90], [5, 94], [1.6, 96.4], [0.5, 98.5], [0, 99]], 20);
  });
}

function frauenkircheDD(m) {
  const st = 0xd2bf98;
  m.info(8, 0.9, 3, 91).paint(st, ARCADE);
  m.taper(0, 0, 0, 26, 20.5, 20.5);
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, z]) => {
    m.paint(st, ARCADE).box(x * 17, 26, z * 17, 7.5, 20, 7.5);
    m.paint(st, STONE).lathe(x * 17, z * 17, [[4.4, 46], [2.4, 52], [2.4, 55], [0, 62]], 12);
  });
  m.paint(st, STONE).lathe(0, 0, [[20, 26], [17, 31], [14.5, 37], [13.4, 42]], 32);
  m.paint(st, ARCADE).lathe(0, 0, [[13.3, 42], [13.1, 50], [13.6, 51]], 32);
  m.paint(st, STONE).lathe(0, 0, [[13.2, 51], [12, 58], [9.4, 65], [5.4, 71], [4, 72]], 32);
  m.paint(st, ARCADE).par4(2).lathe(0, 0, [[3.8, 72], [3.8, 81]], 12);
  m.paint(0x7a8a80, PLAIN).lathe(0, 0, [[4.3, 81], [2, 85], [0.6, 87]], 12);
  m.paint(0xd8b24a, PLAIN).beam([0, 86, 0], [0, 91.2, 0], 0.5);
  m.beam([-1.4, 89.6, 0], [1.4, 89.6, 0], 0.4);
}

function petronas(m) {
  [[-26, -20], [26, 20]].forEach(([x, z]) => {
    m.info(9, 0.8, 0, 452).paint(0xb8c4cc, GLASS);
    const P = [[27, 0], [27, 238], [24.5, 240], [24.5, 292], [21.5, 294], [21.5, 322], [17, 324], [17, 350], [11.5, 352], [11.5, 368], [6.5, 370], [5, 378]];
    m.lathe(x, z, P, 16);
    // sixteen lobes
    ring(16, (a) => m.paint(0xd4dce0, PLAIN).beam([x + Math.cos(a) * 27, 0, z + Math.sin(a) * 27], [x + Math.cos(a) * 27, 240, z + Math.sin(a) * 27], 2));
    m.paint(0xd4dce0, PLAIN).lathe(x, z, [[4, 378], [3, 400], [1.6, 402], [1.2, 430], [0.3, 452]], 10);
    m.dome(x, 440, z, 2.2, { n: 8 });
  });
  const d = 1 - 27 / Math.hypot(26, 20);
  m.paint(0xc2ccd2, GLASS).beam([-26 * d, 172, -20 * d], [26 * d, 172, 20 * d], 7);
  [-1, 1].forEach((s) => m.paint(0xd4dce0, PLAIN).beam([s * 26 * d, 128, s * 20 * d], [0, 168, 0], 1.8));
}

function parthenon(m) {
  const st = 0xd9c8a2;
  m.info(8, 0.9, 2, 14).paint(st, STONE);
  // long axis along z; weathered: the middle open, one gable gone
  m.box(0, -1, 0, 33.5, 1.2, 72);
  m.box(0, 0, 0, 31.8, 0.6, 70.4);
  m.box(0, 0.6, 0, 30.9, 0.5, 69.5);
  const col = (x, z, h = 10.4) => m.lathe(x, z, [[0.96, 1.1], [0.88, 5], [0.74, h + 0.4], [1.15, h + 1], [1.15, h + 1.4]], 12);
  for (let i = 0; i < 17; i++) {
    const z = lerp(-33.6, 33.6, i / 16);
    [-14.4, 14.4].forEach((x) => { if (!(x > 0 && i > 6 && i < 9)) col(x, z); });
  }
  for (let i = 1; i < 7; i++) [-33.6, 33.6].forEach((z) => col(lerp(-14.4, 14.4, i / 7), z));
  [-29, 29].forEach((z) => { for (let i = 0; i < 6; i++) col(lerp(-10, 10, i / 5), z, 9.4); });
  m.box(-14.4, 11.8, 0, 2.4, 2.6, 69.4);
  m.box(14.4, 11.8, -20, 2.4, 2.6, 29);
  m.box(14.4, 11.8, 21, 2.4, 2.6, 27);
  [-33.6, 33.6].forEach((z) => m.box(0, 11.8, z, 31, 2.6, 2.4));
  m.tri([-15.6, 14.4, -34], [15.6, 14.4, -34], [0, 18, -34]);
  m.tri([-15.6, 14.4, -32.6], [15.6, 14.4, -32.6], [0, 18, -32.6]);
  m.quad([-15.6, 14.4, -34], [0, 18, -34], [0, 18, -32.6], [-15.6, 14.4, -32.6]);
  m.quad([15.6, 14.4, -34], [0, 18, -34], [0, 18, -32.6], [15.6, 14.4, -32.6]);
  [-1, 1].forEach((s) => m.box(s * 10, 1, 8, 1.3, 7, 36));
  m.box(0, 1, -22, 20, 8.5, 1.3);
}

function burjArab(m) {
  m.info(10, 0.9, 0, 321);
  m.paint(0xb8ad98, STONE).lathe(0, 0, [[62, -3], [62, 4], [0, 4]], 30);
  // two wings in a V at the back spar (+z), the sail bulging between them to the front
  const H = 300, N = 20;
  const wing = (t) => 46 * Math.sqrt(Math.max(0, 1 - t ** 2.3)) + 2;
  for (let i = 0; i < N; i++) {
    const a = i / N, b = (i + 1) / N, ya = 4 + a * H * 0.86, yb = 4 + b * H * 0.86;
    const P = (t, y, s) => [s * wing(t) * 0.86, y, 34 - wing(t) * 1.2];
    [-1, 1].forEach((s) => {
      m.paint(0xdfe8ee, GLASS).quad([0, ya, 34], P(a, ya, s), P(b, yb, s), [0, yb, 34], 0);
      m.paint(0xf4f4f0, PLAIN).beam(P(a, ya, s), P(b, yb, s), 3);
    });
    const K = 8;
    m.paint(0xf6f4ee, PLAIN);
    for (let k = 0; k < K; k++) {
      const S = (t, y, q) => { const l = P(t, y, -1), r = P(t, y, 1); return [lerp(l[0], r[0], q), y, lerp(l[2], r[2], q) - Math.sin(q * Math.PI) * wing(t) * 0.42]; };
      m.quad(S(a, ya, k / K), S(a, ya, (k + 1) / K), S(b, yb, (k + 1) / K), S(b, yb, k / K));
    }
  }
  m.paint(0xf4f4f0, PLAIN).beam([0, 4, 36], [0, 270, 36], 5, 4);
  m.beam([0, 262, 34], [0, 321, 26], 3, 0.8);
  m.paint(0xe8e8e4, FLAT).lathe(0, -22, [[4, 205], [12, 211], [12, 212], [0, 212]], 24);
}

function victoryColumn(m) {
  m.info(3, 0.9, 3, 67).paint(0x9a5a48, STONE).box(0, 0, 0, 19, 7.5, 19);
  m.paint(0xb8a07c, STONE).lathe(0, 0, [[8, 7.5], [8, 12.5], [0, 13]], 24);
  ring(16, (a) => m.beam([Math.cos(a) * 7.6, 7.5, Math.sin(a) * 7.6], [Math.cos(a) * 7.6, 12.6, Math.sin(a) * 7.6], 0.8));
  [[3.6, 13, 24], [3.4, 24, 35], [3.2, 35, 45.5], [3, 45.5, 53]].forEach(([r, a, b]) => { m.paint(0xbfa884, STONE).lathe(0, 0, [[r, a], [r - 0.15, b - 1]], 20); m.paint(0xd8b24a, PLAIN).lathe(0, 0, [[r + 0.2, b - 1], [r + 0.2, b]], 20); });
  m.paint(0xbfa884, STONE).box(0, 53, 0, 7, 1.4, 7);
  m.paint(0xe0b440, PLAIN).info(3, 1, 0, 67).lathe(0, 0, [[1.8, 58.4], [1.5, 61], [1, 64], [0.5, 65], [0.6, 66.2], [0, 67]], 12);
  m.lathe(0, 0, [[1.2, 54.4], [1.7, 58.4]], 12);
  [-1, 1].forEach((s) => m.quad([s * 0.6, 64.2, 0.4], [s * 4.6, 66.4, 1.6], [s * 3.6, 61.5, 1.4], [s * 0.6, 60.8, 0.4]));
  m.beam([1, 63.6, 0], [2.6, 66.8, -1.4], 0.5);
}

function castillo(m) {
  m.info(3, 0.6, 3, 30).paint(0xb8ae98, STONE);
  for (let i = 0; i < 9; i++) { const w = 27.6 - i * 2.35; m.taper(0, 0, i * 2.67, (i + 1) * 2.67, w, w, w - 0.9, w - 0.9); }
  for (let k = 0; k < 4; k++) {
    m.place(0, 0, 0, k * 90 + (m.brg || 0));
    // the four stairs
    m.quad([-4.4, 0, -33], [4.4, 0, -33], [4.4, 24, -8], [-4.4, 24, -8]);
    [-4.6, 4.6].forEach((x) => m.beam([x, 0.4, -33.4], [x, 24.8, -8], 1.2));
    [-4.4, 4.4].forEach((x) => m.tri([x, 0, -33], [x, 24, -8], [x, 0, -8]));
  }
  m.place(0, 0, 0, m.brg || 0);
  m.paint(0xb8ae98, ARCADE).par4(5).box(0, 24, 0, 13.4, 6, 16.5);
}

function angkor(m) {
  const st = 0x857c6c;
  m.info(5, 0.5, 3, 65).paint(st, STONE);
  m.box(0, 0, 0, 187, 3, 215);
  const gallery = (w, d, y, h, t) => {
    [[0, -d / 2, w, t], [0, d / 2, w, t], [-w / 2, 0, t, d], [w / 2, 0, t, d]].forEach(([x, z, a, b]) => {
      m.paint(st, ARCADE).par4(3).box(x, y, z, a, h, b);
      m.paint(0x6f685a, STONE).par4(2).gable(x, y + h, z, a, 3.4, b, a > b);
    });
  };
  gallery(180, 208, 3, 5, 6);
  m.paint(st, STONE).taper(0, 8, 3, 11, 57, 62, 52, 57);
  gallery(100, 112, 11, 5, 5);
  m.paint(st, STONE).taper(0, 8, 11, 23, 32, 32, 28, 28);
  const bud = (x, z, r, y, h) => { m.paint(st, STONE).par4(2).lathe(x, z, [[r, y], [r, y + h * 0.22], [r * 1.08, y + h * 0.26], [r * 0.98, y + h * 0.42], [r * 0.82, y + h * 0.6], [r * 0.58, y + h * 0.78], [r * 0.28, y + h * 0.92], [0, y + h]], 12); };
  bud(0, 8, 8.5, 23, 42);
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, z]) => bud(x * 25, 8 + z * 25, 5.4, 23, 27));
  // the causeway
  m.paint(st, STONE).box(0, 0, -280, 10, 2, 350);
}

function oneWtc(m) {
  m.info(12, 0.5, 0, 541).paint(0x9fb4c2, GLASS).box(0, 0, 0, 61, 57, 61);
  const a = 30.5, b = 30.5;
  const B = [[-a, -a], [a, -a], [a, a], [-a, a]], T = [[0, -b], [b, 0], [0, b], [-b, 0]];
  for (let i = 0; i < 4; i++) {
    const p = B[i], q = B[(i + 1) % 4], t = T[i], u = T[(i + 3) % 4];
    m.paint(0x8fa8ba, GLASS).tri([p[0], 57, p[1]], [q[0], 57, q[1]], [t[0], 417, t[1]]);
    m.paint(0xa8bcc8, GLASS).tri([t[0], 417, t[1]], [u[0], 417, u[1]], [p[0], 57, p[1]]);
  }
  m.paint(0x777c80, FLAT).quad(...T.map(([x, z]) => [x, 417, z]));
  m.paint(0xd4d8da, PLAIN).lathe(0, 0, [[14, 417], [14, 421]], 20);
  m.lathe(0, 0, [[3, 421], [1.6, 480], [0.4, 541]], 8);
}

const L = (name, lat, lon, brg, H, build, o = {}) => ({ name, lat, lon, brg, H, build, clear: 0, above: 0, solid: [], ...o });

export const LANDMARKS = [
  L('Eiffelturm', 48.85837, 2.29448, 44, 330, eiffel, { at: [1, -12], clear: 75, solid: [[0, 0, 34, 57], [0, 0, 18, 116], [0, 0, 8, 330]], view: [650, 170, 135] }),
  L('Brandenburger Tor', 52.51627, 13.37772, 84, 28, brandenburg, { at: [-1, 1], turn: 0, clear: 36, solid: [[0, 0, 12, 28]], view: [170, 45, 82] }),
  L('Berliner Fernsehturm', 52.52082, 13.40942, 0, 368, tvTower, { clear: 24, solid: [[0, 0, 7, 368], [0, 0, 17, 238]], view: [620, 190, 200] }),
  L('Reichstag', 52.51862, 13.3762, 0, 48, reichstagDome, { at: [-7, -3], clear: 25, above: 20, solid: [[0, 0, 19, 48]], view: [260, 75, 262] }),
  L('Siegessäule', 52.51454, 13.35012, 0, 67, victoryColumn, { at: [-1, -3], clear: 32, solid: [[0, 0, 5, 67]], view: [220, 60, 80] }),
  L('Kölner Dom', 50.9413, 6.95808, 268, 157, cologne, { at: [1, 1], clear: 62, solid: [[-16, -54, 14, 150], [16, -54, 14, 150], [0, -20, 12, 60], [0, 20, 14, 60]], view: [380, 120, 225] }),
  L('Elbphilharmonie', 53.54133, 9.98413, 266, 110, elphi, { at: [8, 0], clear: 55, solid: [[0, -30, 18, 105], [0, 10, 28, 100], [0, 32, 32, 98]], view: [420, 95, 245] }),
  L('Frauenkirche München', 48.13862, 11.57357, 269, 99, frauenkircheM, { at: [2, -4], clear: 50, solid: [[-12, -44, 8, 98], [12, -44, 8, 98]], view: [300, 100, 235] }),
  L('Frauenkirche Dresden', 51.0519, 13.74155, 13, 91, frauenkircheDD, { at: [2, 6], clear: 26, solid: [[0, 0, 20, 70]], view: [230, 75, 215] }),
  L('Schloss Neuschwanstein', 47.55757, 10.7498, 247, 65, neuschwanstein, { at: [-8, -3], clear: 72, solid: [[0, -30, 18, 48], [0, 20, 14, 30]], view: [330, 85, 200] }),
  L('Freiheitsstatue', 40.68925, -74.0445, 147, 93, liberty, { at: [-3, 0], clear: 62, solid: [[0, 0, 10, 93]], view: [230, 70, 147] }),
  L('One World Trade Center', 40.71297, -74.01317, 27, 541, oneWtc, { at: [-2, 3], clear: 40, solid: [[0, 0, 34, 420]], view: [1500, 380, 240] }),
  L('Empire State Building', 40.74844, -73.98566, 29, 443, null, { view: [1100, 380, 210] }),
  L('Golden Gate Bridge', 37.8199, -122.4785, 352.7, 227, goldenGate, { at: [-28.5, -20], sea: true, clear: 60, bridges: 1050, solid: [[-14, -640, 8, 227], [14, -640, 8, 227], [-14, 640, 8, 227], [14, 640, 8, 227]], view: [1500, 240, 255] }),
  L('Gateway Arch', 38.62469, -90.18476, 18, 192, gatewayArch, { at: [-15, 1], clear: 105, view: [480, 110, 108] }),
  L('Washington Monument', 38.88948, -77.03524, 0, 169, obelisk, { at: [0, -1], clear: 20, solid: [[0, 0, 9, 169]], view: [420, 90, 250] }),
  L('Kapitol', 38.88981, -77.00905, 0, 88, capitol, { at: [-2, 0], clear: 24, above: 19, solid: [[0, 0, 20, 85]], view: [360, 90, 285] }),
  L('Space Needle', 47.62051, -122.3493, 30, 184, spaceNeedle, { clear: 24, solid: [[0, 0, 6, 184], [0, 0, 21, 160]], view: [420, 130, 330] }),
  L('CN Tower', 43.64257, -79.38706, 13, 553, cnTower, { at: [-2, 2], clear: 36, solid: [[0, 0, 12, 553], [0, 0, 23, 368]], view: [950, 330, 200] }),
  L('Chichén Itzá', 20.68299, -88.56865, 24, 30, castillo, { at: [1, 0], clear: 48, solid: [[0, 0, 24, 14], [0, 0, 11, 30]], view: [170, 45, 0] }),
  L('Cristo Redentor', -22.95192, -43.21049, 82, 38, cristo, { clear: 14, solid: [[0, 0, 5, 38]], view: [140, 45, 82] }),
  L('Tower Bridge', 51.50546, -0.07536, 22.5, 65, towerBridge, { at: [-0.5, 6], sea: true, clear: 145, bridges: 170, solid: [[0, -41.5, 11, 62], [0, 41.5, 11, 62]], view: [360, 80, 110] }),
  L('Big Ben', 51.50073, -0.12463, 6, 96, bigBen, { at: [4, -3], clear: 9, solid: [[0, 0, 8, 96]], view: [240, 75, 20] }),
  L('London Eye', 51.50333, -0.11969, 97, 135, londonEye, { at: [1, 1], sea: true, clear: 38, view: [340, 85, 262] }),
  L('Stonehenge', 51.17888, -1.82622, 50, 7, stonehenge, { view: [75, 22, 200] }),
  L('Arc de Triomphe', 48.87379, 2.29504, 115, 50, arcTriomphe, { at: [0, -1], clear: 30, solid: [[-15, 0, 10, 50], [15, 0, 10, 50]], view: [260, 75, 118] }),
  L('Notre-Dame', 48.85296, 2.3499, 296, 96, null, { view: [260, 85, 250] }),
  L('Kolosseum', 41.89021, 12.49223, 109, 48, colosseum, { at: [2, 1], clear: 95, solid: [[0, 0, 74, 6]], view: [330, 110, 20] }),
  L('Petersdom', 41.90217, 12.45394, 90, 136, stPeters, { at: [-47, -1], clear: 60, above: 40, solid: [[0, 0, 26, 110]], view: [520, 130, 90] }),
  L('Schiefer Turm von Pisa', 43.72302, 10.3966, 180, 57, pisa, { at: [3, -2], clear: 11, solid: [[0, 0, 9, 57]], view: [140, 38, 250] }),
  L('Sagrada Família', 41.40363, 2.17436, 135, 172, sagrada, { at: [-1, -5], clear: 62, solid: [[0, 0, 32, 100], [0, 14, 10, 170]], view: [420, 140, 45] }),
  L('Akropolis', 37.97153, 23.72667, 77, 18, parthenon, { at: [-5, -3], clear: 42, solid: [[0, 0, 15, 14]], view: [170, 48, 300] }),
  L('Basilius-Kathedrale', 55.75252, 37.62309, 60, 61, basil, { at: [-1, -3], clear: 34, solid: [[0, 0, 20, 40]], view: [190, 48, 330] }),
  L('Cheops-Pyramide', 29.97917, 31.1342, 0, 138.5, (m) => pyramid(m, 230.3, 138.5, 2), { at: [1, 0], foot: 160, clear: 150, solid: [[0, 0, 105, 20], [0, 0, 80, 50], [0, 0, 50, 90], [0, 0, 20, 128]], view: [700, 150, 120] }),
  L('Chephren-Pyramide', 29.97611, 31.13081, 0, 136.4, (m) => pyramid(m, 215.3, 136.4, 0.77), { at: [-7, -13], foot: 150, clear: 100, solid: [[0, 0, 98, 20], [0, 0, 74, 50], [0, 0, 46, 90], [0, 0, 18, 126]], view: [700, 150, 150] }),
  L('Mykerinos-Pyramide', 29.9725, 31.12833, 0, 62, (m) => pyramid(m, 103.4, 62, 2), { at: [-7, 1], foot: 80, clear: 40, solid: [[0, 0, 46, 10], [0, 0, 24, 45]], view: [380, 90, 160] }),
  L('Sphinx', 29.97526, 31.13758, 90, 20, sphinx, { at: [-2, 2], clear: 42, solid: [[0, 10, 9, 13], [0, -8, 5, 20]], view: [150, 32, 95] }),
  L('Burj Khalifa', 25.1972, 55.27437, 0, 828, burjKhalifa, { at: [-1, 0], clear: 85, solid: [[0, 0, 60, 40], [0, 0, 42, 300], [0, 0, 24, 590], [0, 0, 8, 828]], view: [1700, 480, 330] }),
  L('Burj al Arab', 25.14125, 55.18529, 330, 321, burjArab, { at: [6, 6], clear: 60, solid: [[0, 10, 32, 260]], view: [720, 170, 290] }),
  L('Taj Mahal', 27.17501, 78.04216, 180, 73, taj, { at: [-7, 1], clear: 62, solid: [[0, 0, 30, 30], [0, 0, 11, 65]], view: [330, 75, 180] }),
  L('Angkor Wat', 13.41247, 103.86699, 270, 65, angkor, { at: [-10, -1], clear: 130, solid: [[0, 8, 28, 40]], view: [480, 130, 275] }),
  L('Petronas Towers', 3.15785, 101.71165, 0, 452, petronas, { at: [-3, -4], turn: 0, clear: 75, solid: [[-26, -20, 28, 380], [26, 20, 28, 380]], view: [1000, 260, 150] }),
  L('Tokyo Tower', 35.65858, 139.74543, 34, 333, tokyoTower, { at: [1, 1], clear: 45, above: 24, solid: [[0, 0, 16, 160], [0, 0, 7, 333]], view: [650, 180, 200] }),
  L('Tokyo Skytree', 35.71006, 139.8107, 24, 634, skytree, { at: [1, -2], clear: 34, solid: [[0, 0, 24, 200], [0, 0, 17, 500]], view: [1300, 330, 220] }),
  L('Opernhaus Sydney', -33.85678, 151.2153, 13, 67, opera, { at: [-14, -34], clear: 110, solid: [[-19, 0, 20, 50], [21, 0, 18, 45]], view: [400, 80, 60] }),
  L('Harbour Bridge Sydney', -33.85222, 151.21056, 27.4, 134, harbourBridge, { at: [2, 1], sea: true, clear: 60, bridges: 330, view: [800, 130, 80] }),
];

// Parts the map has under other names, close to a landmark: [lat, lon, radius] that go too
export const MORE_CLEAR = [
  [-33.8545, 151.2093, 45], [-33.8499, 151.2119, 45],
  [27.1750, 78.0416, 70],
];
