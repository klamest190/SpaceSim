// What the workers over the Earth's ground share (earthTileWorker.js: the ground, earthCityWorker.js: what stands on it):
// polite loading, and the measured heights on a fine grid.

const DEM = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const DEM_MAX = 13;
export const CELLS = 64;
export const FINE = CELLS * 2;             // slope samples along a side
export const R = 63.71;                    // units of 100 km
export const M = 1e-5;                     // units per metre
export const CIRC = 40030173.6;            // metres round the sphere

// Land below sea level that is not sea: there the heights stay as measured. [south, north, west, east, lowest]
export const BASINS = [
  [30.7, 32.95, 35.3, 35.75, -440], [36.3, 48.8, 44.5, 55.2, -28], [32.4, 36.8, -117.4, -115, -90], [42, 43.3, 88, 90.6, -160],
  [11.3, 14.7, 40, 42.8, -160], [28.4, 30.7, 26, 29.2, -140], [-29.6, -27.4, 136.4, 138.1, -20], [33.4, 34.7, 6, 8.7, -40],
  [-49.8, -49.3, -68.7, -68, -110],
];

// Where the heights, measured from above, show a building as a hill (it stands there itself, landmarks.js): made level.
// [latitude, longitude, level within (m), as measured beyond (m), height (m)]
const LEVEL = [[29.97917, 31.1342, 165, 205, 63], [29.97598, 31.13074, 155, 195, 75.5], [29.97251, 31.12826, 80, 110, 71.5]];

const dems = new Map();             // elevation tiles: key -> promise of Float32Array(65536)

// The servers are free and shared: only a few requests at a time and so many a second (after a first handful), and
// when one refuses, a pause before it is asked again, longer each time
const LIMITS = { open: 8, perSecond: 24, burst: 90 };
const CLOUD = { open: 16, perSecond: 90, burst: 200 };       // Amazon's storage (heights) is built for more
const hosts = new Map();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function polite(url, job) {
  const host = new URL(url).host;
  let q = hosts.get(host);
  const lim = host.endsWith('amazonaws.com') ? CLOUD : LIMITS;
  if (!q) hosts.set(host, q = { n: 0, wait: [], tokens: lim.burst, at: performance.now(), until: 0, pause: 4000 });
  if (q.n >= lim.open) await new Promise((r) => q.wait.push(r));
  else q.n++;
  try {
    for (;;) {
      const now = performance.now();
      q.tokens = Math.min(lim.burst, q.tokens + ((now - q.at) / 1000) * lim.perSecond);
      q.at = now;
      if (now < q.until) await wait(q.until - now + 20);
      else if (q.tokens < 1) await wait(60);
      else break;
    }
    q.tokens--;
    const out = await job();
    q.pause = 4000;
    return out;
  } catch (e) {
    if (performance.now() > q.until) {
      q.until = performance.now() + q.pause;
      q.pause = Math.min(q.pause * 2, 60000);
      q.tokens = 0;
    }
    throw e;
  } finally {
    if (q.wait.length) q.wait.shift()();
    else q.n--;
  }
}

export async function bitmap(url) {
  const r = await fetch(url, { mode: 'cors' });
  if (r.status === 404) return null;                          // nothing there (far south, far north)
  if (!r.ok) throw new Error(`${r.status}`);
  const b = await r.blob();
  if (b.size < 400) return null;                               // an empty tile
  return createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

export async function retry(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 2) throw e;
    }
  }
}

function demTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  let p = dems.get(key);
  if (p) {
    dems.delete(key);
    dems.set(key, p);
    return p;
  }
  p = retry(async () => {
    const url = DEM(z, x, y);
    const bmp = await polite(url, () => bitmap(url));
    const out = new Float32Array(65536);
    if (!bmp) return out;
    const c = new OffscreenCanvas(256, 256);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const d = ctx.getImageData(0, 0, 256, 256).data;
    for (let i = 0; i < 65536; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    return out;
  });
  p.catch(() => dems.delete(key));
  dems.set(key, p);
  while (dems.size > 260) dems.delete(dems.keys().next().value);
  return p;
}


export const latOf = (v) => 2 * Math.atan(Math.exp(Math.PI * (1 - 2 * v))) - Math.PI / 2;

// ----- elevation on the fine grid (one sample beyond each edge, for the slopes) -------------------------------------

export const G = FINE + 3;
export async function elevation(z, x, y) {
  const dz = Math.min(Math.max(z - 1, 0), DEM_MAX);
  const n = 2 ** dz * 256;                       // elevation pixels round the world at this zoom
  const px = (g) => ((x + g / FINE) / 2 ** z) * n - 0.5;
  const py = (g) => ((y + g / FINE) / 2 ** z) * n - 0.5;
  const x0 = Math.floor(px(-1)) - 1, x1 = Math.floor(px(FINE + 1)) + 2;
  const y0 = Math.floor(py(-1)) - 1, y1 = Math.floor(py(FINE + 1)) + 2;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const src = new Float32Array(w * h);
  const jobs = [];
  for (let ty = Math.floor(Math.max(y0, 0) / 256); ty <= Math.floor(Math.min(y1, n - 1) / 256); ty++) {
    for (let tx = Math.floor(x0 / 256); tx <= Math.floor(x1 / 256); tx++) {
      const wx = ((tx % 2 ** dz) + 2 ** dz) % 2 ** dz;
      jobs.push(demTile(dz, wx, ty).then((d) => {
        for (let j = 0; j < h; j++) {
          const yy = Math.min(n - 1, Math.max(0, y0 + j));
          if (Math.floor(yy / 256) !== ty) continue;
          for (let i = Math.max(0, tx * 256 - x0); i < w && x0 + i < (tx + 1) * 256; i++) src[j * w + i] = d[(yy - ty * 256) * 256 + (x0 + i - tx * 256)];
        }
      }));
    }
  }
  await Promise.all(jobs);
  // cubic B-spline along x, then y: round hills where the pixels are stretched, no facets
  const B = (t) => {
    const s = 1 - t, t2 = t * t;
    return [(s * s * s) / 6, (4 - 6 * t2 + 3 * t2 * t) / 6, (1 + 3 * t + 3 * t2 - 3 * t2 * t) / 6, (t2 * t) / 6];
  };
  const tmp = new Float32Array(G * h);
  for (let i = 0; i < G; i++) {
    const p = px(i - 1), f = Math.floor(p), b = B(p - f), o = f - 1 - x0;
    for (let j = 0; j < h; j++) tmp[j * G + i] = src[j * w + o] * b[0] + src[j * w + o + 1] * b[1] + src[j * w + o + 2] * b[2] + src[j * w + o + 3] * b[3];
  }
  const out = new Float32Array(G * G);
  for (let j = 0; j < G; j++) {
    const p = py(j - 1), f = Math.floor(p), b = B(p - f), o = f - 1 - y0;
    for (let i = 0; i < G; i++) out[j * G + i] = tmp[o * G + i] * b[0] + tmp[(o + 1) * G + i] * b[1] + tmp[(o + 2) * G + i] * b[2] + tmp[(o + 3) * G + i] * b[3];
  }
  if (z > 7) LEVEL.forEach(([lat, lon, r0, r1, h]) => {
    const la = (lat * Math.PI) / 180;
    const wide = (CIRC / 2 ** z) * Math.cos(la);                 // metres along the piece
    const cx = ((lon + 180) / 360) * 2 ** z - x, cy = (0.5 - Math.asinh(Math.tan(la)) / (2 * Math.PI)) * 2 ** z - y;
    const m = r1 / wide;
    if (cx < -m || cx > 1 + m || cy < -m || cy > 1 + m) return;
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) {
        const d = Math.hypot((i - 1) / FINE - cx, (j - 1) / FINE - cy) * wide;
        if (d >= r1) continue;
        const t = Math.min(1, (r1 - d) / (r1 - r0));
        out[j * G + i] += (h - out[j * G + i]) * t * t * (3 - 2 * t);
      }
    }
  });
  return out;
}
