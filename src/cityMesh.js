// Puts together the meshes of what stands on the Earth's ground: houses, bridges, landmarks (earthCityWorker.js,
// landmarks.js). Everything in metres: x to the right (east), y up, z back (south). The faces need no fixed winding:
// the shader (earthCityShader.js) turns their normals to the eye.

// How a face is painted
export const STYLE = {
  FLAT: 0,        // flat roof
  TILES: 1,       // pitched roof
  MASONRY: 2,     // wall with windows
  GLASS: 3,       // glass front
  PLAIN: 4,       // as coloured
  LATTICE: 5,     // open steelwork (par: size of a field in metres)
  STONE: 6,       // blocks of stone (par: height of a course in quarter metres)
  ARCADE: 7,      // rows of arches (par: width of a bay in metres)
  CLOCK: 8,       // a clock face, uv from -1 to 1
  ROAD: 9,        // carriageway, uv across in metres
};

export class CityMesh {
  constructor() {
    this.cap = 4096;
    this.n = 0;
    this.pos = new Float32Array(this.cap * 3);
    this.uv = new Float32Array(this.cap * 3);
    this.nor = new Int8Array(this.cap * 4);
    this.col = new Uint8Array(this.cap * 4);
    this.inf = new Uint8Array(this.cap * 4);
    this.idx = new Uint32Array(8192);
    this.ni = 0;
    this.paint(0xcccccc, STYLE.PLAIN);
    this.info(0, 0, 0, 10);
    this.place(0, 0, 0, 0);
  }

  // Colour (0xrrggbb) and style of what follows
  paint(hex, style = this.style) {
    this.r = (hex >> 16) & 255;
    this.g = (hex >> 8) & 255;
    this.b = hex & 255;
    this.style = style;
    return this;
  }

  // seed 0..255; flood: how brightly it is lit at night 0..1; par: see STYLE; H: height of the whole thing (m)
  info(seed, flood, par, H) {
    this.seed = seed;
    this.flood = Math.round(flood * 255);
    this.par = par;
    this.H = Math.min(255, Math.round(H / 4));
    return this;
  }

  par4(par) {
    this.par = par;
    return this;
  }

  // Where what follows goes: moved to x, y, z, its back-to-front axis turned to the bearing (degrees), its foot at y
  place(x, y, z, bearing, scale = 1) {
    this.tx = x;
    this.ty = y;
    this.tz = z;
    this.c = Math.cos((bearing * Math.PI) / 180) * scale;
    this.s = Math.sin((bearing * Math.PI) / 180) * scale;
    this.k = scale;
    return this;
  }

  grow(v, i) {
    if (this.n + v > this.cap) {
      while (this.n + v > this.cap) this.cap *= 2;
      const up = (a, k) => { const b = new a.constructor(this.cap * k); b.set(a); return b; };
      this.pos = up(this.pos, 3);
      this.uv = up(this.uv, 3);
      this.nor = up(this.nor, 4);
      this.col = up(this.col, 4);
      this.inf = up(this.inf, 4);
    }
    if (this.ni + i > this.idx.length) {
      let l = this.idx.length;
      while (this.ni + i > l) l *= 2;
      const b = new Uint32Array(l);
      b.set(this.idx);
      this.idx = b;
    }
  }

  // A corner: position, normal (both before place()), uv, height over the foot
  vert(x, y, z, nx, ny, nz, u, v, h = y) {
    const { n, c, s, k } = this;
    this.pos[n * 3] = x * c - z * s + this.tx;
    this.pos[n * 3 + 1] = y * k + this.ty;
    this.pos[n * 3 + 2] = x * s + z * c + this.tz;
    this.nor[n * 4] = Math.round(((nx * c - nz * s) / k) * 127);
    this.nor[n * 4 + 1] = Math.round(ny * 127);
    this.nor[n * 4 + 2] = Math.round(((nx * s + nz * c) / k) * 127);
    this.uv[n * 3] = u;
    this.uv[n * 3 + 1] = v;
    this.uv[n * 3 + 2] = h * k;
    const o = n * 4;
    this.col[o] = this.r;
    this.col[o + 1] = this.g;
    this.col[o + 2] = this.b;
    this.col[o + 3] = this.style;
    this.inf[o] = this.seed;
    this.inf[o + 1] = this.H;
    this.inf[o + 2] = this.flood;
    this.inf[o + 3] = this.par;
    return this.n++;
  }

  tri(a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.grow(3, 3);
    const w = Math.hypot(ux, uz);
    const at = (p) => (w > 0.01 ? ((p[0] - a[0]) * ux + (p[2] - a[2]) * uz) / w : 0);
    const i = this.vert(a[0], a[1], a[2], nx, ny, nz, 0, a[1]);
    this.vert(b[0], b[1], b[2], nx, ny, nz, at(b), b[1]);
    this.vert(c[0], c[1], c[2], nx, ny, nz, at(c), c[1]);
    this.idx[this.ni++] = i;
    this.idx[this.ni++] = i + 1;
    this.idx[this.ni++] = i + 2;
  }

  // Four corners round; a -> b runs along the bottom. On slopes v runs up the slope
  quad(a, b, c, d, u0 = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    // from the diagonal too, so it also works with two corners in one
    let nx = uy * wz - uz * wy + (wy * vz - wz * vy), ny = uz * wx - ux * wz + (wz * vx - wx * vz), nz = ux * wy - uy * wx + (wx * vy - wy * vx);
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const w = Math.hypot(ux, uy, uz) || 1;
    const slope = Math.abs(ny) > 0.2;
    const up = Math.hypot(vx, vy, vz);
    const along = (p) => ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy + (p[2] - a[2]) * uz) / w;
    this.grow(4, 6);
    const i = this.vert(a[0], a[1], a[2], nx, ny, nz, u0, slope ? 0 : a[1], a[1]);
    this.vert(b[0], b[1], b[2], nx, ny, nz, u0 + w, slope ? 0 : b[1], b[1]);
    this.vert(c[0], c[1], c[2], nx, ny, nz, u0 + along(c), slope ? up : c[1], c[1]);
    this.vert(d[0], d[1], d[2], nx, ny, nz, u0 + along(d), slope ? up : d[1], d[1]);
    this.idx.set([i, i + 1, i + 2, i, i + 2, i + 3], this.ni);
    this.ni += 6;
  }

  // A block tapering from half sizes w0 × d0 to w1 × d1
  taper(x, z, y0, y1, w0, d0, w1 = w0, d1 = d0, top = true) {
    const b = [[-w0, -d0], [w0, -d0], [w0, d0], [-w0, d0]], t = [[-w1, -d1], [w1, -d1], [w1, d1], [-w1, d1]];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad([x + b[i][0], y0, z + b[i][1]], [x + b[j][0], y0, z + b[j][1]], [x + t[j][0], y1, z + t[j][1]], [x + t[i][0], y1, z + t[i][1]]);
    }
    if (top && w1 > 0.01 && d1 > 0.01) this.quad(...t.map(([a, c]) => [x + a, y1, z + c]));
  }

  // A box from its middle: full width (x), height, depth (z)
  box(x, y0, z, w, h, d) {
    this.taper(x, z, y0, y0 + h, w / 2, d / 2);
  }

  // A gabled roof over a w × d box, the ridge along z (or along x)
  gable(x, y0, z, w, h, d, alongX = false) {
    const p = (a, y, b) => (alongX ? [x + b, y, z + a] : [x + a, y, z + b]);
    const W = (alongX ? d : w) / 2, D = (alongX ? w : d) / 2;
    this.quad(p(-W, y0, -D), p(-W, y0, D), p(0, y0 + h, D), p(0, y0 + h, -D));
    this.quad(p(W, y0, -D), p(W, y0, D), p(0, y0 + h, D), p(0, y0 + h, -D));
    this.tri(p(-W, y0, -D), p(W, y0, -D), p(0, y0 + h, -D));
    this.tri(p(-W, y0, D), p(W, y0, D), p(0, y0 + h, D));
  }

  // Turned on a lathe: profile [[radius, height], ...] from the bottom up, n sides; squash: z over x
  lathe(x, z, profile, n = 24, { squash = 1, turn = 0, from = 0, to = 1 } = {}) {
    const rows = profile.length;
    this.grow(rows * (n + 1) * 2, (rows - 1) * n * 6);
    let v = 0;
    for (let r = 0; r + 1 < rows; r++) {
      const [r0, y0] = profile[r], [r1, y1] = profile[r + 1];
      const l = Math.hypot(r1 - r0, y1 - y0) || 1;
      const nr = (y1 - y0) / l, ny = -(r1 - r0) / l;
      // smooth over gentle bends, hard over edges
      const nrm = (q) => {
        if (q < 0 || q + 1 >= rows) return [nr, ny];
        const a = profile[q], b = profile[q + 1];
        const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const o = [(b[1] - a[1]) / m, -(b[0] - a[0]) / m];
        if (o[0] * nr + o[1] * ny < 0.75) return [nr, ny];
        const s = [o[0] + nr, o[1] + ny], h = Math.hypot(...s);
        return [s[0] / h, s[1] / h];
      };
      const n0 = nrm(r - 1), n1 = nrm(r + 1);
      const first = this.n;
      const big = Math.max(r0, r1);
      for (let i = 0; i <= n; i++) {
        const f = from + ((to - from) * i) / n;
        const a = f * Math.PI * 2 + turn;
        const c = Math.cos(a), s = Math.sin(a);
        this.vert(x + c * r0, y0, z + s * r0 * squash, c * n0[0], n0[1], s * n0[0], f * Math.PI * 2 * big, Math.abs(ny) > 0.8 ? r0 : y0, y0);
        this.vert(x + c * r1, y1, z + s * r1 * squash, c * n1[0], n1[1], s * n1[0], f * Math.PI * 2 * big, Math.abs(ny) > 0.8 ? r1 : y1, y1);
      }
      for (let i = 0; i < n; i++) {
        const o = first + i * 2;
        this.idx.set([o, o + 2, o + 1, o + 1, o + 2, o + 3], this.ni);
        this.ni += 6;
      }
      v += l;
    }
    return v;
  }

  cyl(x, z, r, y0, y1, n = 16) {
    this.lathe(x, z, [[r, y0], [r, y1], [0, y1]], n);
  }

  // A ball, or the part of it above from (−1 bottom .. 1 top); tall stretches it
  dome(x, y, z, r, { from = -1, tall = 1, n = 24 } = {}) {
    const p = [];
    const a0 = Math.asin(from), K = Math.max(4, Math.round(n / 3));
    for (let i = 0; i <= K; i++) {
      const a = a0 + ((Math.PI / 2 - a0) * i) / K;
      p.push([Math.max(0, r * Math.cos(a)), y + r * tall * Math.sin(a)]);
    }
    this.lathe(x, z, p, n);
  }

  // A square bar from p to q, w thick (w1 at the far end)
  beam(p, q, w, w1 = w) {
    const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const l = Math.hypot(...d) || 1;
    d.forEach((v, i) => { d[i] = v / l; });
    let a = Math.abs(d[1]) > 0.95 ? [1, 0, 0] : [d[2], 0, -d[0]];
    const la = Math.hypot(...a);
    a = a.map((v) => v / la);
    const b = [d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]];
    const at = (o, s, i, j) => [o[0] + (a[0] * i + b[0] * j) * s, o[1] + (a[1] * i + b[1] * j) * s, o[2] + (a[2] * i + b[2] * j) * s];
    const k = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(at(p, w, ...k[i]), at(p, w, ...k[j]), at(q, w1, ...k[j]), at(q, w1, ...k[i]));
    }
  }

  // A bar along a line of points
  tube(points, w) {
    for (let i = 0; i + 1 < points.length; i++) this.beam(points[i], points[i + 1], w);
  }

  // A wall x0..x1 (across) and y0..y1 at depth z, with a round-headed opening half as wide as o, its arch
  // starting at height s; t: how deep
  archWall(x0, x1, y0, y1, z, t, o, s) {
    const m = (x0 + x1) / 2, K = 10;
    [z - t / 2, z + t / 2].forEach((q) => {
      this.quad([x0, y0, q], [m - o, y0, q], [m - o, y1, q], [x0, y1, q]);
      this.quad([m + o, y0, q], [x1, y0, q], [x1, y1, q], [m + o, y1, q]);
      for (let i = 0; i < K; i++) {
        const a = Math.PI * (1 - i / K), b = Math.PI * (1 - (i + 1) / K);
        const xa = m + o * Math.cos(a), xb = m + o * Math.cos(b);
        this.quad([xa, s + o * Math.sin(a), q], [xb, s + o * Math.sin(b), q], [xb, y1, q], [xa, y1, q]);
      }
    });
    const f = z - t / 2, b = z + t / 2;
    for (let i = 0; i < K; i++) {
      const p = Math.PI * (1 - i / K), q = Math.PI * (1 - (i + 1) / K);
      const A = [m + o * Math.cos(p), s + o * Math.sin(p)], B = [m + o * Math.cos(q), s + o * Math.sin(q)];
      this.quad([A[0], A[1], f], [B[0], B[1], f], [B[0], B[1], b], [A[0], A[1], b]);
    }
    [m - o, m + o].forEach((x) => this.quad([x, y0, f], [x, y0, b], [x, s, b], [x, s, f]));
    [x0, x1].forEach((x) => this.quad([x, y0, f], [x, y0, b], [x, y1, b], [x, y1, f]));
    this.quad([x0, y1, f], [x1, y1, f], [x1, y1, b], [x0, y1, b]);
  }

  // The finished arrays (their buffers can be handed over), or null when empty
  take() {
    if (!this.ni) return null;
    const { n } = this;
    return {
      pos: this.pos.slice(0, n * 3), uv: this.uv.slice(0, n * 3), nor: this.nor.slice(0, n * 4), col: this.col.slice(0, n * 4), inf: this.inf.slice(0, n * 4),
      idx: n < 65536 ? Uint16Array.from(this.idx.subarray(0, this.ni)) : this.idx.slice(0, this.ni),
    };
  }
}
