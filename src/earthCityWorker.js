// What people have put on the Earth's ground, for earthCity.js, off the main thread: loads OpenStreetMap's vector tiles
// (OpenFreeMap, zoom 14) and makes of them houses, bridges, trees, street lamps and cars, and pictures of streets,
// water and squares that the ground's shader lays over the satellite's (earthTerrainShader.js). The landmarks
// (landmarks.js) are set at their places on the same measured heights.
//
// A tile's things are given in metres round its middle: x east, y up, z south.

import earcut from 'three/src/extras/lib/earcut.js';
import { BASINS, CIRC, FINE, G, M, R, elevation, latOf, polite, retry } from './earthDem';
import { CityMesh, STYLE } from './cityMesh';
import { LANDMARKS, MORE_CLEAR } from './landmarks';
import { readTile } from './mvt';

const SOURCE = 'https://tiles.openfreemap.org/planet';
const LAYERS = ['building', 'transportation', 'landcover', 'landuse', 'water', 'park', 'aeroway'];
const Z = 14;
const E = 4096;                     // steps along a tile's side
const EARTH_M = R / M;
const PIC = 512;                    // pixels of a street picture
const ROOFS = 512;                  // cells of the grid of roof heights

const BIG_H = 17;                   // these are seen from far: at least this high...
const BIG_AREA = 1400;              // ...or this wide

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
function rnd(a, b, c = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];

// ----- how people build round the world ------------------------------------------------------------------------------

const WALLS = {
  eu: [0xe8dfcf, 0xd9ccb4, 0xc9bca6, 0xefe8dc, 0xd8d3c9, 0xb39a85, 0xc4b09c, 0xa89a8c, 0xe0d0b4, 0xdad6ce],
  na: [0x8c5a48, 0x9c6b54, 0xb09a86, 0xa8a29a, 0xc9bfae, 0x7d7a76, 0xd0c8b8, 0x6e5a4c, 0xb8b2a6],
  me: [0xdcc7a0, 0xcdb48a, 0xe6d8bc, 0xc2a97f, 0xd8cbb0],
  asia: [0xd8d6d0, 0xc8c4bc, 0xb9b4aa, 0xe4e0d8, 0xa9a59c, 0xcfc2b0],
  other: [0xe6ddcc, 0xd0bb9c, 0xbf9a80, 0xdcd6c8, 0xb7c2c4, 0xdcc8a2],
};
const GLASSES = [0x8496a2, 0x71828d, 0x93a4ad, 0x67757f, 0x9ca8ad, 0x9a9184, 0x82979b];
const TILE_ROOFS = {
  eu: [0x9c4f35, 0x8a4630, 0xa65d40, 0x7a4636, 0x5b5450, 0x8f5a44],
  na: [0x5a5550, 0x6b625a, 0x4a4644, 0x7a6a5c],
  me: [0xb08a62, 0xa87c58],
  asia: [0x4c5560, 0x5e6468, 0x6b5a50, 0x50606c],
  other: [0xa8583c, 0x8c5a44, 0x9a8a78],
};
// Colours from the map are often garish: greyer, and neither black nor white
function calm(c) {
  const v = [c >> 16, (c >> 8) & 255, c & 255];
  const y = v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11;
  const [r, g, b] = v.map((a) => Math.round(clamp(y + (a - y) * 0.55, 34, 236)));
  return (r << 16) | (g << 8) | b;
}
const FLAT_ROOFS = [0x8a8780, 0x77746e, 0x9c988e, 0x6a6864, 0xa6a196];
const PITCHED = { eu: 0.93, na: 0.85, me: 0.06, asia: 0.45, other: 0.5 };
function regionOf(lat, lon) {
  if (lon > -25 && lon < 40 && lat > 36) return 'eu';
  if (lon < -50 && lat > 24) return 'na';
  if (lon > -18 && lon < 62 && lat > 12) return 'me';
  if (lon > 62 && lat > 0) return 'asia';
  return 'other';
}

// ----- tiles -------------------------------------------------------------------------------------------------------------

let source = null;                  // address of the current tiles, from the service's own description
function address() {
  source = source || retry(async () => {
    const r = await fetch(SOURCE);
    if (!r.ok) throw new Error(`${r.status}`);
    return (await r.json()).tiles[0];
  });
  source.catch(() => { source = null; });
  return source;
}

const tiles = new Map();            // x/y -> promise of the read tile
function tile(x, y) {
  const key = `${x}/${y}`;
  let p = tiles.get(key);
  if (p) {
    tiles.delete(key);
    tiles.set(key, p);
    return p;
  }
  p = load(x, y);
  p.catch(() => tiles.delete(key));
  tiles.set(key, p);
  while (tiles.size > 48) tiles.delete(tiles.keys().next().value);
  return p;
}

async function load(x, y) {
  const base = await address();
  const url = base.replace('{z}', Z).replace('{x}', x).replace('{y}', y);
  const [bytes, elev] = await Promise.all([
    retry(() => polite(url, async () => {
      const r = await fetch(url);
      if (r.status === 404 || r.status === 204) return null;
      if (!r.ok) throw new Error(`${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    })),
    elevation(Z, x, y),
  ]);
  return new Tile(x, y, bytes && bytes.length ? readTile(bytes, LAYERS) : {}, elev);
}

// Street widths (m) and how they are ranked
const ROADS = {
  motorway: [12, 6], trunk: [11, 5], primary: [11, 4], secondary: [9.5, 3], tertiary: [8, 3], minor: [6, 2], busway: [6, 2],
  service: [3.6, 1], track: [2.6, 0], raceway: [10, 2], path: [2, 0], rail: [3, 0], transit: [3, 0],
};
const PAVED = new Set(['residential', 'commercial', 'industrial', 'retail', 'railway', 'bus_station', 'garages', 'quarter', 'suburb', 'neighbourhood']);
const GREEN = new Set(['cemetery', 'pitch', 'playground', 'zoo', 'theme_park']);

class Tile {
  constructor(x, y, data, elev) {
    this.x = x;
    this.y = y;
    this.elev = elev;
    this.n = 2 ** Z;
    this.latC = latOf((y + 0.5) / this.n);
    this.lonC = ((x + 0.5) / this.n) * 2 * Math.PI - Math.PI;
    this.lat = (this.latC * 180) / Math.PI;
    this.lon = (this.lonC * 180) / Math.PI;
    this.wide = (CIRC / this.n) * Math.cos(this.latC);     // metres along a side
    this.mpp = this.wide / E;                              // metres per step
    this.region = regionOf(this.lat, this.lon);
    const b = BASINS.find((q) => this.lat > q[0] && this.lat < q[1] && this.lon > q[2] && this.lon < q[3]);
    this.low = b ? b[4] : 0;
    this.sinC = Math.sin(this.latC);
    this.cosC = Math.cos(this.latC);
    this.hC = this.ground(E / 2, E / 2);
    this.layers = data;
    this.clears = this.findClears();
    this.sort();
  }

  // Measured height of the ground (m) at a step of the tile
  ground(px, py) {
    const a = clamp((px / E) * FINE + 1, 0, G - 1.001), b = clamp((py / E) * FINE + 1, 0, G - 1.001);
    const i = Math.floor(a), j = Math.floor(b), f = a - i, g = b - j, e = this.elev, k = j * G + i;
    return Math.max(this.low, (e[k] * (1 - f) + e[k + 1] * f) * (1 - g) + (e[k + G] * (1 - f) + e[k + G + 1] * f) * g);
  }

  // Metres round the middle of the tile, for a step of it and a height over the sea; the Earth's bend included
  local(px, py, h) {
    const lat = latOf((this.y + py / E) / this.n);
    const dl = ((px / E - 0.5) / this.n) * 2 * Math.PI;
    const r = EARTH_M + h, c = Math.cos(lat), s = Math.sin(lat), cd = Math.cos(dl);
    return [
      r * c * Math.sin(dl),
      r * (s * this.sinC + c * cd * this.cosC) - (EARTH_M + this.hC),
      -r * (s * this.cosC - c * cd * this.sinC),
    ];
  }

  stepOf(lat, lon) {
    const la = (lat * Math.PI) / 180;
    return [((lon + 180) / 360) * this.n * E - this.x * E, (0.5 - Math.asinh(Math.tan(la)) / (2 * Math.PI)) * this.n * E - this.y * E];
  }

  // Where the map's houses and bridges make room for a landmark built by hand
  findClears() {
    const out = [];
    const add = (lat, lon, r, above, bridges) => {
      const [x, y] = this.stepOf(lat, lon);
      const reach = Math.max(r, bridges) / this.mpp;
      if (x > -reach && y > -reach && x < E + reach && y < E + reach) out.push({ x, y, r: r / this.mpp, above, bridges: bridges / this.mpp });
    };
    LANDMARKS.forEach((l) => { if (l.build && (l.clear || l.bridges)) add(l.lat, l.lon, l.clear, l.above, l.bridges || 0); });
    MORE_CLEAR.forEach(([la, lo, r]) => add(la, lo, r, 0, 0));
    return out;
  }

  // The map's features by what becomes of them
  sort() {
    const L = this.layers;
    const list = (n) => (L[n] ? L[n].features : []);
    this.buildings = [];
    list('building').forEach((f) => {
      if (f.type !== 3 || f.props.hide_3d) return;
      // rings: an outer one (clockwise on the map), then its courtyards
      let cur = null;
      f.rings.forEach((r) => {
        const a = area(r);
        if (a > 0) this.buildings.push(cur = { props: f.props, rings: [r], a: a * this.mpp * this.mpp });
        else if (cur && a < 0) cur.rings.push(r);
      });
    });
    this.roads = [];
    this.bridges = [];
    this.squares = [];
    list('transportation').forEach((f) => {
      const p = f.props;
      const cls = String(p.class || '').replace('_construction', '');
      if (p.brunnel === 'tunnel' || cls === 'ferry' || cls === 'aerialway' || p.subclass === 'corridor') return;
      if (f.type === 3) {
        if (cls !== 'bridge') this.squares.push(f.rings);
        return;
      }
      const w = ROADS[cls] || (cls === 'pier' ? [3, 0] : null);
      if (!w || f.type !== 2) return;
      const wide = w[0] * (p.ramp ? 0.6 : 1);
      f.rings.forEach((r) => (p.brunnel === 'bridge' ? this.bridges : this.roads).push({ r, cls, w: wide, rank: w[1], layer: p.layer || 0 }));
    });
    this.water = list('water').filter((f) => f.type === 3 && f.props.brunnel !== 'tunnel').map((f) => f.rings);
    this.paved = list('landuse').filter((f) => f.type === 3 && PAVED.has(f.props.class)).map((f) => f.rings);
    this.runways = list('aeroway').filter((f) => f.type === 2).flatMap((f) => f.rings.map((r) => ({ r, w: f.props.class === 'runway' ? 45 : 18, strip: f.props.class === 'runway' })));
    this.aprons = list('aeroway').filter((f) => f.type === 3).map((f) => f.rings);
    this.woods = [];
    this.greens = [];
    list('landcover').forEach((f) => {
      if (f.type !== 3) return;
      const c = f.props.class, s = f.props.subclass;
      if (c === 'wood') this.woods.push(f.rings);
      else if (c === 'grass' && s !== 'grassland' && s !== 'fell') this.greens.push({ rings: f.rings, trees: { park: 0.22, garden: 0.16, scrub: 0.35, recreation_ground: 0.08, allotments: 0.18, grass: 0.09 }[s] || 0 });
    });
    list('landuse').forEach((f) => { if (f.type === 3 && GREEN.has(f.props.class)) this.greens.push({ rings: f.rings, trees: f.props.class === 'cemetery' ? 0.25 : 0 }); });
    this.paths = null;
  }

  // ring: the outline of a house; one cut in two by the tile's edge has its middle elsewhere, so there its nearest side counts
  cleared(cx, cy, minH, bridge, ring) {
    let box = null;
    if (ring && this.clears.length) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
      if (x0 <= 0 || y0 <= 0 || x1 >= E || y1 >= E) box = [x0, x1, y0, y1];
    }
    return this.clears.some((c) => {
      let d = Math.hypot(cx - c.x, cy - c.y);
      if (box) d = Math.min(d, 1.4 * Math.hypot(Math.max(box[0] - c.x, 0, c.x - box[1]), Math.max(box[2] - c.y, 0, c.y - box[3])));
      return bridge ? d < c.bridges : d < c.r && minH >= c.above;
    });
  }
}

function area(r) {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
}

// A ring cut off at the tile's edge (the map's tiles overlap a little; two halves would flicker in each other)
function clip(r) {
  let inside = true;
  for (let i = 0; i < r.length && inside; i++) inside = r[i] >= 0 && r[i] <= E;
  if (inside) return r;
  for (let side = 0; side < 4 && r.length; side++) {
    const ax = side & 1, lim = side < 2 ? 0 : E, sg = side < 2 ? 1 : -1;
    const out = [];
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const a = (r[j + ax] - lim) * sg, b = (r[i + ax] - lim) * sg;
      if ((a < 0) !== (b < 0)) { const t = a / (a - b); out.push(lerp(r[j], r[i], t), lerp(r[j + 1], r[i + 1], t)); }
      if (b >= 0) out.push(r[i], r[i + 1]);
    }
    r = out;
  }
  return r;
}

// ----- houses --------------------------------------------------------------------------------------------------------------

function houses(t, big) {
  const m = new CityMesh();
  const { mpp } = t;
  for (const b of t.buildings) {
    let h = b.props.render_height || 0;
    const h0 = b.props.render_min_height || 0;
    const outer = b.rings[0];
    let cx = 0, cy = 0;
    for (let i = 0; i < outer.length; i += 2) { cx += outer[i]; cy += outer[i + 1]; }
    cx /= outer.length / 2;
    cy /= outer.length / 2;
    const s1 = rnd(cx / 4, cy / 4, h), s2 = rnd(cy / 4, cx / 4, 7), s3 = rnd(cx / 3, cy / 5, 11);
    // the map says 5 m where it knows no height: something likely instead
    if (h === 5 && !h0) h = b.a < 60 ? 3.2 : b.a < 260 ? 6 + s1 * 2.5 : t.region === 'na' ? 7 + s1 * 8 : 9 + s1 * 8;
    if (h - h0 < 0.8) continue;
    if (((h >= BIG_H || b.a >= BIG_AREA) ? 1 : 0) !== (big ? 1 : 0)) continue;
    if (t.cleared(cx, cy, h0, false, outer)) continue;
    const rings = b.rings.map(clip).filter((r) => r.length >= 6);
    if (!rings.length || rings[0].length < 6) continue;

    // the lowest ground under it; its height counts from the middle
    let low = Infinity, sum = 0;
    const o = rings[0];
    for (let i = 0; i < o.length; i += 2) { const g = t.ground(o[i], o[i + 1]); low = Math.min(low, g); sum += g; }
    const base = lerp(low, sum / (o.length / 2), 0.5);
    const at = (r, i) => { const p = t.local(r[i], r[i + 1], base); return [p[0], p[2], p[1]]; };
    const P = rings.map((r) => { const q = []; for (let i = 0; i < r.length; i += 2) q.push(at(r, i)); return q; });
    const y = P[0][0][2];
    m.place(0, y, 0, 0);

    // what it is made of (a landmark that stands on the map's own house: old stone)
    const stone = t.clears.some((c) => c.above > 0 && Math.hypot(cx - c.x, cy - c.y) * mpp < 75);
    const own = /^#[0-9a-f]{6}$/i.test(b.props.colour || '') ? calm(parseInt(b.props.colour.slice(1), 16)) : stone ? 0xc4b79c : null;
    const glass = own === null && (h > 90 ? s2 < 0.75 : h > 38 ? s2 < 0.45 : h > 20 && b.a > 900 ? s2 < 0.2 : false);
    const wall = own !== null ? own : glass ? pick(GLASSES, s1) : pick(WALLS[t.region], s1);
    const style = glass ? STYLE.GLASS : STYLE.MASONRY;
    m.info(Math.floor(s3 * 255), 0, b.a < 45 || h < 3.4 ? 1 : 0, h);

    // a plain four-cornered house of moderate size gets a gable
    const quad = !h0 && rings.length === 1 && b.a < 520 && h < 15 && s2 < PITCHED[t.region] ? rectOf(P[0]) : null;
    if (quad) {
      const [a, b1, c, d] = quad;              // a-b: the long side
      const W = Math.hypot(d[0] - a[0], d[1] - a[1]);
      const rise = Math.min(W * (t.region === 'eu' ? 0.42 : 0.3), 5.5, h * 0.6);
      const eave = Math.max(h - rise, 2.4);
      const top = eave + rise;
      m.paint(wall, style);
      const X = [a, b1, c, d];
      for (let i = 0; i < 4; i++) { const p = X[i], q = X[(i + 1) % 4]; m.quad([p[0], -3, p[1]], [q[0], -3, q[1]], [q[0], eave, q[1]], [p[0], eave, p[1]], i * 7); }
      const m1 = [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2], m2 = [(b1[0] + c[0]) / 2, (b1[1] + c[1]) / 2];
      m.tri([d[0], eave, d[1]], [a[0], eave, a[1]], [m1[0], top, m1[1]]);
      m.tri([b1[0], eave, b1[1]], [c[0], eave, c[1]], [m2[0], top, m2[1]]);
      // eaves stand out a little
      const L = Math.hypot(b1[0] - a[0], b1[1] - a[1]) || 1;
      const ux = ((b1[0] - a[0]) / L) * 0.35, uz = ((b1[1] - a[1]) / L) * 0.35, vx = ((d[0] - a[0]) / W) * 0.45, vz = ((d[1] - a[1]) / W) * 0.45;
      const dy = (0.45 * rise) / (W / 2);
      m.paint(pick(TILE_ROOFS[t.region], s3), STYLE.TILES);
      const r1 = [m1[0] - ux, top + 0.12, m1[1] - uz], r2 = [m2[0] + ux, top + 0.12, m2[1] + uz];
      m.quad([a[0] - ux - vx, eave - dy, a[1] - uz - vz], [b1[0] + ux - vx, eave - dy, b1[1] + uz - vz], r2, r1);
      m.quad([d[0] - ux + vx, eave - dy, d[1] - uz + vz], [c[0] + ux + vx, eave - dy, c[1] + uz + vz], r2, r1);
      // a chimney
      if (s1 > 0.4 && h > 5) { m.paint(0x7a5648, STYLE.PLAIN); m.box(lerp(m1[0], m2[0], 0.3), top - 1, lerp(m1[1], m2[1], 0.3), 0.7, 1.9, 0.7); }
      continue;
    }

    // walls
    const mansard = !h0 && !glass && t.region === 'eu' && h > 11 && h < 32 && b.a > 120 && s2 < 0.7 ? shrink(P, 2.6) : null;
    const slope = mansard ? 3.6 : 0;
    m.paint(wall, style);
    const y0 = h0 > 0 ? h0 : -4;
    P.forEach((q, ri) => {
      const r = rings[ri];
      let u = 0;
      for (let i = 0; i < q.length; i++) {
        const j = (i + 1) % q.length, a = q[i], c = q[j];
        const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        // no wall along the tile's edge: the house goes on next door
        const edge = (k) => (r[i * 2 + k] === r[j * 2 + k]) && (r[i * 2 + k] === 0 || r[i * 2 + k] === E);
        if (len > 0.05 && !edge(0) && !edge(1)) m.quad([a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], h - slope, c[1]], [a[0], h - slope, a[1]], u);
        u += len;
      }
    });
    if (mansard) {
      m.paint(s3 < 0.5 ? pick(TILE_ROOFS.eu, s1) : 0x66707a, STYLE.TILES);
      P.forEach((q, ri) => q.forEach((a, i) => {
        const j = (i + 1) % q.length, c = q[j], d = mansard[ri][j], e = mansard[ri][i];
        m.quad([a[0], h - slope, a[1]], [c[0], h - slope, c[1]], [d[0], h, d[1]], [e[0], h, e[1]]);
      }));
    }
    // the roof; the underside of what hangs in the air
    cap(m, mansard || P, h, glass || h > 25 ? pick(FLAT_ROOFS, s3) : b.a < 260 && s2 < PITCHED[t.region] ? pick(TILE_ROOFS[t.region], s3) : pick(FLAT_ROOFS, s3));
    if (h0 > 2.5) cap(m, P, h0, 0x8a8780);
    // plant rooms, lift houses
    if (h > 14 && b.a > 260 && !mansard) {
      const k = b.a > 1200 ? 3 : 1;
      for (let i = 0; i < k; i++) {
        const a = P[0][Math.floor(rnd(cx, cy, i) * P[0].length)], c = P[0][Math.floor(rnd(cy, cx, i + 5) * P[0].length)];
        const x = (a[0] + c[0]) / 2, z = (a[1] + c[1]) / 2, w = 3 + rnd(cx, i, 3) * 5;
        if (!inside(P, x, z, w * 0.8)) continue;
        m.paint(0x8c8a84, STYLE.PLAIN).box(x, h, z, w, 2.2 + s1 * 1.6, w * 0.8);
      }
    }
  }
  return m;
}

function cap(m, P, h, col) {
  const flat = [], holes = [];
  P.forEach((q, i) => { if (i) holes.push(flat.length / 2); q.forEach((p) => flat.push(p[0], p[1])); });
  const tri = earcut(flat, holes);
  m.paint(col, STYLE.FLAT);
  m.grow(flat.length / 2, tri.length);
  const o = m.n;
  for (let i = 0; i < flat.length; i += 2) m.vert(flat[i], h, flat[i + 1], 0, 1, 0, flat[i], flat[i + 1], h);
  for (let i = 0; i < tri.length; i++) m.idx[m.ni++] = o + tri[i];
}

function inside(P, x, z, r) {
  let c = false;
  for (const q of P) {
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const a = q[i], b = q[j];
      if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      if (Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) < r) return false;
    }
  }
  return c;
}

// The four corners of a nearly right-angled house, long side first; null if it is none
function rectOf(q) {
  const c = q.filter((p, i) => {
    const a = q[(i + q.length - 1) % q.length], b = q[(i + 1) % q.length];
    const x1 = p[0] - a[0], y1 = p[1] - a[1], x2 = b[0] - p[0], y2 = b[1] - p[1];
    return Math.abs(x1 * y2 - y1 * x2) > 0.12 * Math.hypot(x1, y1) * Math.hypot(x2, y2);
  });
  if (c.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4], d = c[(i + 3) % 4];
    const x1 = b[0] - a[0], y1 = b[1] - a[1], x2 = d[0] - a[0], y2 = d[1] - a[1];
    if (Math.abs(x1 * x2 + y1 * y2) > 0.2 * Math.hypot(x1, y1) * Math.hypot(x2, y2)) return null;
  }
  const l = (i) => Math.hypot(c[(i + 1) % 4][0] - c[i][0], c[(i + 1) % 4][1] - c[i][1]);
  return l(0) >= l(1) ? c : [c[1], c[2], c[3], c[0]];
}

// The rings moved inwards by d metres (courtyards outwards); null if that does not come out clean
function shrink(P, d) {
  const sign = (q) => { let a = 0; q.forEach((p, i) => { const b = q[(i + 1) % q.length]; a += p[0] * b[1] - b[0] * p[1]; }); return a; };
  const out = [];
  for (let k = 0; k < P.length; k++) {
    const q = P[k];
    if (q.length > 40) return null;
    const A = sign(q), s = A > 0 ? 1 : -1, inn = k ? -s : s;
    const r = q.map((p, i) => {
      const a = q[(i + q.length - 1) % q.length], b = q[(i + 1) % q.length];
      const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
      const n1 = [(-(p[1] - a[1]) / l1), (p[0] - a[0]) / l1], n2 = [(-(b[1] - p[1]) / l2), (b[0] - p[0]) / l2];
      const c = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      const f = (inn * d) / Math.max(c, 0.6);
      return [p[0] + (n1[0] + n2[0]) * f, p[1] + (n1[1] + n2[1]) * f];
    });
    for (let i = 0; i < q.length; i++) {
      const j = (i + 1) % q.length;
      // an edge that turned round
      if ((q[j][0] - q[i][0]) * (r[j][0] - r[i][0]) + (q[j][1] - q[i][1]) * (r[j][1] - r[i][1]) < 0) return null;
    }
    const B = sign(r);
    if (B * A <= 0 || (!k && Math.abs(B) < Math.abs(A) * 0.3)) return null;
    out.push(r);
  }
  return out;
}

// ----- bridges ---------------------------------------------------------------------------------------------------------------

function bridges(t, m) {
  const s = t.mpp;
  t.bridges.forEach(({ r, cls, w, layer }) => {
    const mid = (r.length >> 2) * 2;
    if (t.cleared(r[mid], r[mid + 1], 0, true)) return;
    const pts = [];
    let len = 0;
    for (let i = 0; i < r.length; i += 2) {
      if (i) {
        const dx = r[i] - r[i - 2], dy = r[i + 1] - r[i - 1], l = Math.hypot(dx, dy) * s;
        const n = Math.max(1, Math.ceil(l / 25));
        for (let k = 1; k <= n; k++) pts.push([r[i - 2] + (dx * k) / n, r[i - 1] + (dy * k) / n, len + (l * k) / n]);
        len += l;
      } else pts.push([r[0], r[1], 0]);
    }
    if (len < 6) return;
    const out = (p) => p[0] < 1 || p[1] < 1 || p[0] > E - 1 || p[1] > E - 1;
    const a = pts[0], b = pts[pts.length - 1], ca = out(a), cb = out(b);
    const ga = t.ground(a[0], a[1]), gb = t.ground(b[0], b[1]);
    const rail = cls === 'path' || cls === 'pier';
    const lift = cls === 'pier' ? 1.2 : (len > 260 ? 13 : len > 90 ? 7 : 4.8) + Math.max(0, layer - 1) * 5;
    const ramp = Math.min(len * 0.4, 110);
    const line = pts.map(([x, y, d]) => {
      const ka = ca ? 1 : clamp(d / ramp, 0, 1), kb = cb ? 1 : clamp((len - d) / ramp, 0, 1);
      const k = Math.min(ka, kb);
      const g = t.ground(x, y);
      const straight = !ca && !cb ? lerp(ga, gb, d / len) : g;
      return { x, y, g, h: Math.max(straight, g) + 0.35 + lift * k * k * (3 - 2 * k) };
    });
    const P = line.map((p) => t.local(p.x, p.y, p.h));
    m.place(0, 0, 0, 0).info(40, 0, 0, 8);
    const side = P.map((p, i) => {
      const q = P[Math.max(0, i - 1)], n = P[Math.min(P.length - 1, i + 1)];
      const dx = n[0] - q[0], dz = n[2] - q[2], l = Math.hypot(dx, dz) || 1;
      return [(-dz / l) * (w / 2), (dx / l) * (w / 2)];
    });
    const thick = rail ? 0.4 : 1.3;
    for (let i = 0; i + 1 < P.length; i++) {
      const p = P[i], q = P[i + 1], c = side[i], d = side[i + 1];
      const A = [p[0] + c[0], p[1], p[2] + c[1]], B = [q[0] + d[0], q[1], q[2] + d[1]], C = [q[0] - d[0], q[1], q[2] - d[1]], D = [p[0] - c[0], p[1], p[2] - c[1]];
      m.paint(rail ? 0x8c8478 : 0x3c3e41, rail ? STYLE.PLAIN : STYLE.ROAD).quad(A, B, C, D);
      m.paint(0xa39c90, STYLE.PLAIN);
      const down = (v, k) => [v[0], v[1] + k, v[2]];
      [[A, B], [D, C]].forEach(([u, v]) => m.quad(down(u, -thick), down(v, -thick), down(v, 0.9), down(u, 0.9)));
      m.quad(down(A, -thick), down(B, -thick), down(C, -thick), down(D, -thick));
      if (!rail && i % 2 === 1 && line[i].h - line[i].g > 4.5) m.box(p[0], p[1] - (line[i].h - line[i].g) - 4, p[2], 1.8, line[i].h - line[i].g + 3, 1.8);
    }
  });
}

// ----- a grid over the tile: roof heights, and where trees can stand -----------------------------------------------------------

// Fills the cells of an n × n grid whose middles lie inside the rings (even-odd)
function fill(rings, n, put) {
  const k = n / E;
  let y0 = Infinity, y1 = -Infinity;
  rings.forEach((r) => { for (let i = 1; i < r.length; i += 2) { y0 = Math.min(y0, r[i]); y1 = Math.max(y1, r[i]); } });
  const cuts = [];
  for (let j = Math.max(0, Math.ceil(y0 * k - 0.5)); j <= Math.min(n - 1, Math.floor(y1 * k - 0.5)); j++) {
    const y = (j + 0.5) / k;
    cuts.length = 0;
    for (const r of rings) {
      for (let i = 0, p = r.length - 2; i < r.length; p = i, i += 2) {
        if ((r[i + 1] > y) !== (r[p + 1] > y)) cuts.push(((r[p] - r[i]) * (y - r[i + 1])) / (r[p + 1] - r[i + 1]) + r[i]);
      }
    }
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2) {
      for (let i = Math.max(0, Math.ceil(cuts[c] * k - 0.5)); i <= Math.min(n - 1, Math.floor(cuts[c + 1] * k - 0.5)); i++) put(j * n + i);
    }
  }
}

function roofGrid(t) {
  const g = new Float32Array(ROOFS * ROOFS).fill(-1e4);
  t.buildings.forEach((b) => {
    const h = b.props.render_height || 0, h0 = b.props.render_min_height || 0;
    const o = b.rings[0];
    if (h0 > 12 || h < 2 || t.cleared(o[0], o[1], h0, false)) return;
    const top = t.ground(o[0], o[1]) + (h === 5 ? 9 : h);
    fill(b.rings, ROOFS, (i) => { if (top > g[i]) g[i] = top; });
  });
  return g;
}

function trees(t) {
  const n = ROOFS;
  const d = new Uint8Array(n * n);          // how likely a tree is here, in 255ths
  t.woods.forEach((r) => fill(r, n, (i) => { d[i] = 255; }));
  t.greens.forEach((g) => fill(g.rings, n, (i) => { d[i] = Math.max(d[i] === 255 ? 200 : 0, g.trees * 255); }));
  t.paved.forEach((r) => fill(r, n, (i) => { if (!d[i]) d[i] = 9; }));
  t.water.forEach((r) => fill(r, n, (i) => { d[i] = 0; }));
  t.squares.forEach((r) => fill(r, n, (i) => { d[i] = Math.min(d[i], 6); }));
  t.aprons.forEach((r) => fill(r, n, (i) => { d[i] = 0; }));
  const k = n / E;
  const along = (r, step, f) => {
    let left = step / 2;
    for (let i = 2; i < r.length; i += 2) {
      const dx = r[i] - r[i - 2], dy = r[i + 1] - r[i - 1], l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      while (left < l) { f(r[i - 2] + (dx * left) / l, r[i - 1] + (dy * left) / l, -dy / l, dx / l); left += step; }
      left -= l;
    }
  };
  const wipe = (r, w) => along(r, 0.6 / k, (x, y) => {
    const c = Math.ceil((w / 2 / t.mpp) * k);
    const i = Math.floor(x * k), j = Math.floor(y * k);
    for (let b = -c; b <= c; b++) for (let a = -c; a <= c; a++) if (i + a >= 0 && j + b >= 0 && i + a < n && j + b < n) d[(j + b) * n + i + a] = 0;
  });
  // the carriageways themselves, for the avenues' trees: next to one road may be on another
  const lanes = new Uint8Array(n * n);
  t.roads.forEach((r) => {
    if (r.cls === 'path') return;
    wipe(r.r, r.w);
    const w = ((r.w / 2 + 0.8) / t.mpp) * k, c = Math.ceil(w);
    along(r.r, 0.6 / k, (x, y) => {
      const i = Math.floor(x * k), j = Math.floor(y * k);
      for (let b = -c; b <= c; b++) for (let a = -c; a <= c; a++) if (i + a >= 0 && j + b >= 0 && i + a < n && j + b < n && Math.hypot(i + a + 0.5 - x * k, j + b + 0.5 - y * k) < w) lanes[(j + b) * n + i + a] = 1;
    });
  });
  t.runways.forEach((r) => wipe(r.r, r.w));
  t.buildings.forEach((b) => fill(b.rings, n, (i) => { d[i] = 0; }));
  const list = [];
  const high = t.hC > 1300 - Math.abs(t.lat) * 14;
  const fir = Math.abs(t.lat) > 58 || high ? 0.85 : t.region === 'eu' || t.region === 'na' ? 0.3 : 0.04;
  const palm = Math.abs(t.lat) < 27 && !high;
  const dry = t.region === 'me' && t.lat < 33 ? 0.22 : 1;
  const put = (x, y, size, wood) => {
    const s = rnd(x * 3, y * 3, 5);
    // 0 round crown .. 1 fir; 2: palm
    const kind = wood && s < fir ? 1 : palm && !wood && s < 0.6 ? 2 : 0;
    list.push([x, y, size * (0.7 + 0.6 * rnd(x, y, 9)), kind + rnd(y, x, 2) * 0.2]);
  };
  // crowns 6 to 9 m apart in a wood
  const cell = 7.5 / t.mpp, N = Math.floor(E / cell);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = (i + rnd(i + t.x * 977, j + t.y * 977, 1)) * cell, y = (j + rnd(i + t.x * 977, j + t.y * 977, 2)) * cell;
      const p = d[Math.min(n - 1, Math.floor(y * k)) * n + Math.min(n - 1, Math.floor(x * k))];
      if (p && rnd(i + t.x * 977, j + t.y * 977, 3) * 255 < p * 0.8 * (p === 255 ? 1 : dry)) put(x, y, p === 255 ? 15 : 10, p > 190);
    }
  }
  // avenues
  if (t.region !== 'me') {
    t.roads.forEach((r) => {
      if (r.rank < 2 || r.rank > 4) return;
      const off = (r.w / 2 + 2.4) / t.mpp, chance = r.rank === 2 ? 0.2 : 0.42;
      along(r.r, 13 / t.mpp, (x, y, nx, ny) => [-1, 1].forEach((s) => {
        const a = x + nx * off * s, b = y + ny * off * s;
        if (a < 0 || b < 0 || a >= E || b >= E || rnd(a, b, 4) > chance) return;
        const at = Math.floor(b * k) * n + Math.floor(a * k);
        if (lanes[at]) return;
        const q = d[at];
        if (q || rnd(b, a, 6) < 0.4) put(a, b, 8.5, false);
      }));
    });
  }
  // in 4 × 4 parts, so only the near ones need to be drawn
  const part = Array.from({ length: 16 }, () => []);
  list.forEach((q) => part[Math.min(3, Math.floor((q[1] / E) * 4)) * 4 + Math.min(3, Math.floor((q[0] / E) * 4))].push(q));
  return part.map((l) => {
    const a = new Float32Array(l.length * 4), kind = new Float32Array(l.length);
    l.forEach(([x, y, h, kd], i) => { const p = t.local(x, y, t.ground(x, y) - 0.3); a.set([p[0], p[1], p[2], h], i * 4); kind[i] = kd; });
    return { at: a, kind };
  });
}

// ----- street lamps and traffic ------------------------------------------------------------------------------------------------

function traffic(t) {
  const lamps = [], cars = [];
  const h = (x, y) => t.local(x, y, t.ground(x, y));
  t.roads.forEach(({ r, cls, w, rank }) => {
    if (rank < 1) return;
    const town = rank < 6;
    let left = 14 / t.mpp, side = 1;
    const step = (rank >= 4 ? 34 : rank === 1 ? 60 : 42) / t.mpp;
    for (let i = 2; i < r.length; i += 2) {
      const dx = r[i] - r[i - 2], dy = r[i + 1] - r[i - 1], l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      const nx = -dy / l, ny = dx / l;
      if (town) {
        while (left < l) {
          const x = r[i - 2] + (dx * left) / l + (nx * side * w * 0.5) / t.mpp, y = r[i - 1] + (dy * left) / l + (ny * side * w * 0.5) / t.mpp;
          if (x >= 0 && y >= 0 && x < E && y < E) { const p = h(x, y); lamps.push(p[0], p[1] + (rank >= 4 ? 10 : 6.5), p[2], rank); }
          left += step;
          side = -side;
        }
        left -= l;
      }
      // cars on the longer straights, both ways, each looping over its own stretch
      const m = l * t.mpp;
      if (rank < 2 || m < 45) continue;
      const a = h(r[i - 2], r[i - 1]), b = h(r[i], r[i + 1]);
      const per = rank === 6 ? 45 : rank >= 4 ? 40 : rank === 3 ? 65 : 160;
      const oneway = rank === 6 || rank === 5;
      const n = Math.floor(m / per + rnd(r[i], r[i + 1], 1));
      const v = rank === 6 ? 32 : rank >= 4 ? 14 : 10;
      for (let c = 0; c < n; c++) {
        const s = oneway || c % 2 ? 1 : -1;
        const lane = (oneway ? (c % 3) - 1 : 0.5) * (oneway ? 3.4 : w * 0.5);
        const ox = nx * lane * s, oz = ny * lane * s;
        const p = s > 0 ? a : b, q = s > 0 ? b : a;
        cars.push(p[0] + ox, p[1] + 0.05, p[2] + oz, q[0] + ox, q[1] + 0.05, q[2] + oz, v * (0.8 + 0.4 * rnd(c, r[i], 3)), rnd(c, r[i + 1], 8));
      }
    }
  });
  return { lamps: new Float32Array(lamps), cars: new Float32Array(cars) };
}

// ----- pictures of the streets --------------------------------------------------------------------------------------------------

const boards = [0, 1].map(() => {
  const c = new OffscreenCanvas(PIC, PIC);
  return c.getContext('2d', { willReadFrequently: true, alpha: false });
});

function prepare(t) {
  if (t.paths) return t.paths;
  const areaPath = (list) => { const p = new Path2D(); list.forEach((rings) => rings.forEach((r) => { p.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]); p.closePath(); })); return p; };
  const linePath = (list) => { const p = new Path2D(); list.forEach((r) => { p.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]); }); return p; };
  const byClass = {};
  t.roads.forEach((r) => { const k = `${r.cls}|${r.w}`; (byClass[k] = byClass[k] || { ...r, list: [] }).list.push(r.r); });
  t.paths = {
    paved: areaPath(t.paved), green: areaPath(t.greens.map((g) => g.rings).concat(t.woods)), water: areaPath(t.water),
    squares: areaPath(t.squares.concat(t.aprons)), houses: areaPath(t.buildings.map((b) => b.rings)),
    roads: Object.values(byClass).sort((a, b) => a.rank - b.rank).map((r) => ({ ...r, path: linePath(r.list) })),
    runways: t.runways.map((r) => ({ ...r, path: linePath([r.r]) })),
  };
  return t.paths;
}

// Red: carriageway, green: white lines on it, blue: water, alpha: paved ground
function streets(t, z, x, y) {
  const p = prepare(t);
  const s = 2 ** (z - Z), k = (PIC * s) / E;
  const ox = -(x / s - t.x) * E * k, oy = -(y / s - t.y) * E * k;
  const px = 1 / k;                                  // a pixel in steps of the tile
  const mpp = t.mpp;
  const [a, b] = boards;
  [a, b].forEach((c) => { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#000'; c.fillRect(0, 0, PIC, PIC); c.setTransform(k, 0, 0, k, ox, oy); c.lineCap = 'round'; c.lineJoin = 'round'; });
  const line = (c, path, w, col, dash) => { c.strokeStyle = col; c.lineWidth = Math.max(w / mpp, 0.8 * px); c.setLineDash(dash ? dash.map((d) => d / mpp) : []); c.lineCap = dash ? 'butt' : 'round'; c.stroke(path); };
  // b: red water, green paved
  b.fillStyle = 'rgb(0,150,0)';
  b.fill(p.paved, 'evenodd');
  b.fillStyle = '#000';
  b.fill(p.green, 'nonzero');
  b.fillStyle = 'rgb(255,0,0)';
  b.fill(p.water, 'evenodd');
  b.fillStyle = 'rgb(0,255,0)';
  b.fill(p.squares, 'nonzero');
  b.fill(p.houses, 'nonzero');
  p.roads.forEach((r) => { if (r.rank >= 2 && r.rank < 6 && r.cls !== 'track') line(b, r.path, r.w + 4.5, 'rgb(0,255,0)'); });
  p.roads.forEach((r) => {
    if (r.cls === 'path') line(b, r.path, r.w, 'rgb(0,215,0)');
    else if (r.cls === 'track') line(b, r.path, r.w, 'rgb(0,130,0)');
    else if (r.cls === 'rail' || r.cls === 'transit') line(b, r.path, r.w + 1.4, 'rgb(0,170,0)');
    else line(a, r.path, r.w, 'rgb(255,0,0)');
  });
  p.runways.forEach((r) => line(a, r.path, r.w, 'rgb(255,0,0)'));
  if (z >= 16) {
    p.roads.forEach((r) => {
      if (r.cls === 'rail' || r.cls === 'transit') { line(b, r.path, 1.7, 'rgb(0,255,0)'); line(a, r.path, 1.55, 'rgb(90,160,0)'); line(a, r.path, 1.3, 'rgb(120,0,0)'); return; }
      if (r.rank < 2 || r.w < 5.5) return;
      if (r.rank >= 3) {
        // the edges, then the carriageway again inside them
        line(a, r.path, r.w - 0.7, 'rgb(255,190,0)');
        line(a, r.path, r.w - 1.05, 'rgb(255,0,0)');
      }
      line(a, r.path, 0.16, 'rgb(255,220,0)', r.rank === 6 ? [6, 12] : [3, 5]);
    });
    p.runways.forEach((r) => { if (r.strip) line(a, r.path, 0.9, 'rgb(255,255,0)', [30, 20]); });
  }
  const A = a.getImageData(0, 0, PIC, PIC).data, B = b.getImageData(0, 0, PIC, PIC).data;
  const out = new Uint8Array(PIC * PIC * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = A[i];
    out[i + 1] = A[i + 1];
    out[i + 2] = B[i];
    out[i + 3] = B[i + 1];
  }
  return out;
}

// ----- landmarks -----------------------------------------------------------------------------------------------------------------

async function landmark(i) {
  const l = LANDMARKS[i];
  const la = (l.lat * Math.PI) / 180;
  const n = 2 ** Z;
  const x = Math.floor(((l.lon + 180) / 360) * n), y = Math.floor((0.5 - Math.asinh(Math.tan(la)) / (2 * Math.PI)) * n);
  const t = new Tile(x, y, {}, await elevation(Z, x, y));
  const [e, nn] = l.at || [0, 0];
  const [px, py] = t.stepOf(l.lat, l.lon);
  let h = 0;
  if (!l.sea) {
    // the middle of what is measured about it: single peaks are the thing itself, seen from above
    const v = [];
    for (let k = 0; k < 24; k++) { const a = k * 2.4, r = (k / 24) * Math.max(20, Math.min(l.clear, 60)); v.push(t.ground(px + (e + r * Math.cos(a)) / t.mpp, py - (nn + r * Math.sin(a)) / t.mpp)); }
    v.sort((a, b) => a - b);
    h = v[l.name === 'Cristo Redentor' ? 21 : 9];
    if (l.foot) {
      // so big that the measured heights show it as a hill: the ground is what lies about it
      const w = [];
      for (let k = 0; k < 24; k++) { const a = k * 0.2618; w.push(t.ground(px + (e + l.foot * Math.cos(a)) / t.mpp, py - (nn + l.foot * Math.sin(a)) / t.mpp)); }
      h = w.sort((a, b) => a - b)[6];
    }
  }
  const m = new CityMesh();
  m.brg = l.brg;
  m.place(0, 0, 0, l.brg);
  l.build(m);
  return { mesh: m.take(), h, east: e, north: nn };
}

// ----- jobs --------------------------------------------------------------------------------------------------------------------------

const off = new Set();
const buffers = (o, list = []) => {
  if (ArrayBuffer.isView(o)) { if (!list.includes(o.buffer)) list.push(o.buffer); } else if (o && typeof o === 'object') Object.values(o).forEach((v) => buffers(v, list));
  return list;
};

async function work(m) {
  if (m.type === 'landmark') return landmark(m.i);
  if (m.type === 'streets') {
    const s = 2 ** (m.z - Z);
    const t = await tile(Math.floor(m.x / s), Math.floor(m.y / s));
    if (off.has(m.key)) return null;
    // nothing drawn on it, not even water: no picture needed
    if (!t.roads.length && !t.water.length && !t.paved.length) return { pic: null };
    return { pic: streets(t, m.z, m.x, m.y) };
  }
  const t = await tile(m.x, m.y);
  if (off.has(m.key)) return null;
  const at = { lat: t.latC, lon: t.lonC, h: t.hC, wide: t.wide };
  if (m.type === 'big') {
    const c = houses(t, true);
    bridges(t, c);
    return { at, mesh: c.take(), ...traffic(t) };
  }
  return { at, mesh: houses(t, false).take(), trees: trees(t), roofs: roofGrid(t) };
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'cancel') {
    off.add(m.key);
    return;
  }
  try {
    const r = await work(m);
    if (r) self.postMessage({ key: m.key, ok: true, ...r }, buffers(r));
    else self.postMessage({ key: m.key, ok: false, cancelled: true });
  } catch (err) {
    self.postMessage({ key: m.key, ok: false, error: String((err && err.stack) || err) });
  }
  off.delete(m.key);
};
