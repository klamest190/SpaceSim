// Builds the pieces of Earth's ground for earthTerrain.js, off the main thread: loads the elevation and picture tiles,
// works out heights (with fine relief the measurements do not show), slopes, open water, and how the piece differs
// from the coarser one it replaces, so it can grow out of it without a jump.
//
// A piece is one Web Mercator tile z/x/y: 64 × 64 cells of ground, slopes at twice that, and (z 8 to 13) a picture
// of 512 pixels from four tiles of the next zoom. Deeper pieces use a section of their z-13 ancestor's picture.

import { BASINS, CELLS, CIRC, FINE, G, M, R, bitmap, elevation, latOf, polite, retry } from './earthDem';

const PIC = (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`;
const PIC_MIN = 8;                  // pieces from this zoom carry a picture of their own...
const PIC_MAX = 13;                 // ...down to this one

const masks = new Map();            // water of the z-13 pictures: key -> Uint8Array(512²)
const heights = new Map();          // piece -> Float32Array(65²), for the pieces under it
const cancelled = new Set();        // pieces called off while they were being made
const busy = new Set();

// ----- noise: the same at the same place in every piece (whole numbers of a world-wide grid) -----------------------

function hash(i, j, k) {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(k, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, k) {
  const i = Math.floor(x), j = Math.floor(y);
  const fx = x - i, fy = y - j;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash(i, j, k), b = hash(i + 1, j, k), c = hash(i, j + 1, k), d = hash(i + 1, j + 1, k);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// half floats for the slope texture
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function half(v) {
  f32[0] = v;
  const x = u32[0];
  const s = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 0xff) - 112;
  if (e <= 0) return s;
  if (e >= 31) return s | 0x7bff;
  return s | (e << 10) | ((x >>> 13) & 0x3ff);
}

// ----- the picture: four tiles in one, open water in alpha ------------------------------------------------------------

async function picture(z, x, y) {
  const bmps = await Promise.all([0, 1, 2, 3].map((i) => retry(() => {
    const url = PIC(z + 1, 2 * x + (i & 1), 2 * y + (i >> 1));
    return polite(url, () => bitmap(url));
  })));
  if (bmps.some((b) => !b)) {
    bmps.forEach((b) => b && b.close());
    return null;
  }
  const c = new OffscreenCanvas(512, 512);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  bmps.forEach((b, i) => {
    ctx.drawImage(b, (i & 1) * 256, (i >> 1) * 256);
    b.close();
  });
  return new Uint8Array(ctx.getImageData(0, 0, 512, 512).data.buffer);
}

// Mean over a square of 2 r + 1 pixels round each, of a 512 × 512 field
const blurTmp = new Float32Array(512 * 512);
function blur(f, r) {
  for (let pass = 0; pass < 2; pass++) {
    const a = pass ? blurTmp : f, b = pass ? f : blurTmp;
    const si = pass ? 512 : 1, sj = pass ? 1 : 512;
    for (let j = 0; j < 512; j++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += a[j * sj + Math.max(0, i) * si];
      for (let i = 0; i < 512; i++) {
        b[j * sj + i * si] = sum / (2 * r + 1);
        sum += a[j * sj + Math.min(511, i + r + 1) * si] - a[j * sj + Math.max(0, i - r) * si];
      }
    }
  }
}

const wet = new Float32Array(512 * 512);
const level = new Float32Array(512 * 512);
function waterInto(pic, elev, sea, spacing) {
  // lakes lie dead level in the fine heights; in the coarse ones their shores tilt them a little
  const flat = spacing < 60 ? [0.006, 0.022] : [0.015, 0.045];
  for (let j = 0; j < 512; j++) {
    const gj = Math.min(G - 2, 1 + ((j + 0.5) / 512) * FINE | 0);
    for (let i = 0; i < 512; i++) {
      const o = (j * 512 + i) * 4;
      const r = pic[o], g = pic[o + 1], b = pic[o + 2];
      const k = gj * G + Math.min(G - 2, 1 + ((i + 0.5) / 512) * FINE | 0);
      const mean = (r + g + b) / 3;
      // the deep navy of the sea; lakes and rivers: darker than land, bluer than it, and level
      const navy = Math.min(1, Math.max(0, (b - Math.max(r, g) - 4) / 14)) * Math.min(1, Math.max(0, (105 - mean) / 30));
      const teal = Math.min(1, Math.max(0, (b - g + 2) / 7)) * Math.min(1, Math.max(0, (b - r - 8) / 14)) * Math.min(1, Math.max(0, (120 - mean) / 30));
      const slope = Math.hypot(elev[k + 1] - elev[k - 1], elev[k + G] - elev[k - G]) / (2 * spacing);
      wet[j * 512 + i] = Math.max(navy, teal);
      level[j * 512 + i] = 1 - smooth(flat[0], flat[1], slope);
      // below sea level and not plainly land: sea, whatever its colour (shallows, mud)
      pic[o + 3] = sea && elev[k] < -0.5 && !(r > b + 14 || g > b + 14) ? 255 : 0;
    }
  }
  // Seams in the measured heights run across lakes, and a wave or a boat is no island: what counts is whether most
  // of what lies about is level and looks wet
  blur(level, 7);
  blur(wet, 2);
  for (let i = 0; i < 512 * 512; i++) {
    const w = smooth(0.3, 0.55, wet[i]) * smooth(0.3, 0.55, level[i]);
    pic[i * 4 + 3] = Math.max(pic[i * 4 + 3], Math.round(w * 255));
  }
}

// ----- a piece ----------------------------------------------------------------------------------------------------------

async function build({ key, z, x, y }) {
  const n = 2 ** z;
  const wantPic = z >= PIC_MIN && z <= PIC_MAX;
  const [elev, pic] = await Promise.all([elevation(z, x, y), wantPic ? picture(z, x, y) : null]);
  if (cancelled.delete(key)) return null;

  const latC = latOf((y + 0.5) / n);
  const lonC = ((x + 0.5) / n) * 2 * Math.PI - Math.PI;
  const latD = (latC * 180) / Math.PI, lonD = (lonC * 180) / Math.PI;
  const spacing = (CIRC * Math.cos(latC)) / n / FINE;
  const basin = BASINS.find((b) => latD > b[0] && latD < b[1] && lonD > b[2] && lonD < b[3]);
  if (pic) waterInto(pic, elev, !basin, spacing);

  // the water of the picture this piece shows
  let mask = null, mz = 0, mx = 0, my = 0;
  if (z >= PIC_MAX) {
    const s = 2 ** (z - PIC_MAX);
    const ax = Math.floor(x / s), ay = Math.floor(y / s);
    const ak = `${PIC_MAX}/${ax}/${ay}`;
    if (z === PIC_MAX && pic) {
      const m = new Uint8Array(512 * 512);
      for (let i = 0; i < m.length; i++) m[i] = pic[i * 4 + 3];
      masks.set(ak, m);
    }
    mask = masks.get(ak) || null;
    mz = 512 / s;
    mx = (x / s - ax) * 512;
    my = (y / s - ay) * 512;
  }
  const waterAt = (gi, gj) => {
    const px = mx + (gi / FINE) * mz - 0.5, py = my + (gj / FINE) * mz - 0.5;
    const i = Math.min(510, Math.max(0, Math.floor(px))), j = Math.min(510, Math.max(0, Math.floor(py)));
    const fx = Math.min(1, Math.max(0, px - i)), fy = Math.min(1, Math.max(0, py - j));
    const a = mask[j * 512 + i], b = mask[j * 512 + i + 1], c = mask[(j + 1) * 512 + i], d = mask[(j + 1) * 512 + i + 1];
    return ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy) / 255;
  };

  // Heights: the sea level, and on land relief finer than the measurements, from about 150 m down to twice the cell,
  // rougher where the land is steep. Not on water.
  const cosC = Math.cos(latC);
  const H = new Float32Array(G * G);
  const kMax = Math.min(z + 5, 25);
  const u0 = x / n, v0 = y / n, du = 1 / n / FINE;
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const k = j * G + i;
      const e = elev[k];
      let h = basin ? Math.max(e, basin[4]) : Math.max(e, 0);
      if (kMax >= 18 && (basin || e > 0.2)) {
        const w = mask ? waterAt(i - 1, j - 1) : 0;
        if (w < 0.95) {
          const i1 = Math.min(G - 1, i + 1), i0 = Math.max(0, i - 1), j1 = Math.min(G - 1, j + 1), j0 = Math.max(0, j - 1);
          const sl = Math.hypot((elev[j * G + i1] - elev[j * G + i0]) / (i1 - i0), (elev[j1 * G + i] - elev[j0 * G + i]) / (j1 - j0)) / spacing;
          const rough = (0.1 + 1.5 * smooth(0.04, 0.7, sl)) * (1 - w) * (basin ? 1 : smooth(0.2, 4, e));
          const u = u0 + (i - 1) * du, v = v0 + (j - 1) * du;
          let sum = 0;
          for (let o = 18; o <= kMax; o++) {
            const wl = (CIRC * cosC) / 2 ** o;
            const q = noise(u * 2 ** o, v * 2 ** o, o) - 0.5;
            // ridges on steep rock, soft swells on the flat
            sum += (sl > 0.5 ? (0.25 - Math.abs(q)) * 1.6 : q * 2) * 0.03 * wl ** 0.86;
          }
          h += sum * rough;
        }
      }
      H[k] = h;
    }
  }

  // Slopes east and north, and how deep the water is
  const slopes = new Uint16Array((FINE + 1) * (FINE + 1) * 4);
  for (let j = 0; j <= FINE; j++) {
    for (let i = 0; i <= FINE; i++) {
      const k = (j + 1) * G + i + 1;
      const o = (j * (FINE + 1) + i) * 4;
      slopes[o] = half((H[k + 1] - H[k - 1]) / (2 * spacing));
      slopes[o + 1] = half((H[k - G] - H[k + G]) / (2 * spacing));
      slopes[o + 2] = half(basin ? 0 : Math.max(0, -elev[k]));
      slopes[o + 3] = half(H[k]);
    }
  }

  // The corner points, relative to the middle of the piece, with a skirt round the edge that hides any gap to a
  // coarser neighbour
  const S = CELLS + 1;
  const N = S * S + 4 * S;
  const own = new Float32Array(S * S);
  const pos = new Float32Array(N * 3);
  const morph = new Float32Array(N);
  const dir = (lat, lon) => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon)];
  const hMid = H[(CELLS + 1) * G + CELLS + 1];
  const dc = dir(latC, lonC);
  const center = dc.map((v) => v * (R + hMid * M));
  let lo = Infinity, hi = -Infinity;
  const up = heights.get(`${z - 1}/${x >> 1}/${y >> 1}`);
  const qx = (x & 1) * (CELLS / 2), qy = (y & 1) * (CELLS / 2);
  const lats = [], lons = [];
  for (let i = 0; i < S; i++) {
    const la = latOf((y + i / CELLS) / n), lo2 = ((x + i / CELLS) / n) * 2 * Math.PI - Math.PI;
    lats.push([Math.cos(la), Math.sin(la)]);
    lons.push([Math.cos(lo2), -Math.sin(lo2)]);
  }
  const put = (o, i, j, h) => {
    const r = R + h * M;
    pos[o * 3] = r * lats[j][0] * lons[i][0] - center[0];
    pos[o * 3 + 1] = r * lats[j][1] - center[1];
    pos[o * 3 + 2] = r * lats[j][0] * lons[i][1] - center[2];
  };
  const parentAt = (i, j) => {
    const a = qx + i / 2, b = qy + j / 2;
    const i0 = Math.floor(a), j0 = Math.floor(b), i1 = Math.ceil(a), j1 = Math.ceil(b);
    // along the diagonal the parent's triangles share, as they are drawn
    if (i0 !== i1 && j0 !== j1) return 0.5 * (up[j1 * S + i0] + up[j0 * S + i1]);
    return 0.25 * (up[j0 * S + i0] + up[j0 * S + i1] + up[j1 * S + i0] + up[j1 * S + i1]);
  };
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const o = j * S + i;
      const h = H[(j * 2 + 1) * G + i * 2 + 1];
      own[o] = h;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
      put(o, i, j, h);
      morph[o] = up ? (parentAt(i, j) - h) * M : 0;
    }
  }
  const drop = Math.max(spacing * 6, (hi - lo) * 0.06);
  for (let e = 0; e < 4; e++) {
    for (let t = 0; t < S; t++) {
      const i = e < 2 ? t : e === 2 ? 0 : CELLS, j = e === 0 ? 0 : e === 1 ? CELLS : t;
      const o = S * S + e * S + t;
      put(o, i, j, own[j * S + i] - drop);
      morph[o] = morph[j * S + i];
    }
  }
  heights.set(key, own);
  return { key, ok: true, pos, morph, slopes, heights: own.slice(), pic, center, lo, hi, water: mask ? waterAt(CELLS, CELLS) : 0 };
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'drop') {
    heights.delete(m.key);
    masks.delete(m.key);
    return;
  }
  if (m.type === 'cancel') {
    if (busy.has(m.key)) cancelled.add(m.key);
    return;
  }
  busy.add(m.key);
  try {
    const t = await build(m);
    busy.delete(m.key);
    if (!t) {
      self.postMessage({ key: m.key, ok: false, cancelled: true });
      return;
    }
    const list = [t.pos.buffer, t.morph.buffer, t.slopes.buffer, t.heights.buffer];
    if (t.pic) list.push(t.pic.buffer);
    self.postMessage(t, list);
  } catch (err) {
    busy.delete(m.key);
    cancelled.delete(m.key);
    self.postMessage({ key: m.key, ok: false, error: String(err) });
  }
};
