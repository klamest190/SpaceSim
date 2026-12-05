import * as THREE from 'three';

// Earth sharp up close: the global maps (realMaps.js) have about 10 km per pixel, which looks soft and blocky from
// low orbit. Under the ship, finer tiles stream in from NASA's Global Imagery Browse Services (GIBS, public domain):
// Blue Marble Next Generation down to 500 m per pixel by day, Black Marble (VIIRS 2016) at the same scale by night.
//
// Four rings of detail (clipmaps) follow the point below the camera, each a 4 × 4 window of 512-pixel tiles held
// in one 2048² texture: level 4 (~4 km/px, 72° wide), 5 (2 km, 36°), 6 (1 km, 18°) and 7 (500 m, 9°). The window
// wraps round in its texture (tile x sits in slot x mod 4), so moving on loads only the new row or column.
// The finer levels switch on only low enough to see them.
//
// The tiles are one map for the whole year; the season stays the global map's: the surface shader takes only the
// fine structure from a tile (tile / tile blurred to the global map's scale) and lays it over the season's colour.
// Coastlines (ocean mask) and city lights come from the tiles directly. Without a connection nothing changes.

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const DAY = (z, y, x) => `${GIBS}/BlueMarble_NextGeneration/default/default/500m/${z}/${y}/${x}.jpeg`;
const NIGHT = (z, y, x) => `${GIBS}/VIIRS_Black_Marble/default/2016-01-01/500m/${z}/${y}/${x}.png`;

const TILE = 512;
const N = 4;                       // tiles per window side
const SIZE = TILE * N;
// zoom level of the 500 m set, and the altitude (km) below which it is worth loading
const LEVELS = [
  { z: 4, below: 10000 },
  { z: 5, below: 5000 },
  { z: 6, below: 2500 },
  { z: 7, below: 1200 },
];
const BASE_DEG_PER_PX = 360 / 4096;   // the global map
const MAX_LOADS = 6;
const RETRY_MS = 30000;
const CACHE_TILES = 24;
const FADE_S = 0.6;

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

function loadBitmap(url, signal) {
  return fetch(url, { signal, mode: 'cors' }).then((r) => {
    if (!r.ok) throw new Error(`GIBS ${r.status}`);
    return r.blob();
  }).then((b) => createImageBitmap(b));
}

export class EarthDetail {
  constructor(sim, body) {
    this.sim = sim;
    this.renderer = sim.renderer;
    this.body = body;
    this.cache = new Map();          // key -> rgba (most recent last)
    this.loading = new Map();        // key -> AbortController
    this.failed = new Map();         // key -> time it failed
    this.active = 0;
    this.offline = false;
    this.canvas = document.createElement('canvas');
    this.canvas.width = TILE;
    this.canvas.height = TILE;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.src = new THREE.DataTexture(new Uint8Array(TILE * TILE * 4), TILE, TILE);
    this.dst = new THREE.Vector2();

    const u = body.body.uniforms;
    this.levels = LEVELS.map((def, i) => {
      const tileDeg = 288 / 2 ** def.z;
      const tex = new THREE.DataTexture(new Uint8Array(SIZE * SIZE * 4), SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      tex.needsUpdate = true;
      this.renderer.initTexture(tex);
      tex.image.data = null;          // on the GPU now; tiles go in piece by piece
      return {
        ...def,
        index: i,
        tex,
        tileDeg,
        W: Math.round(360 / tileDeg),
        H: Math.round(180 / tileDeg),
        x0: -1,
        y0: -1,
        on: false,
        slots: Array.from({ length: N * N }, () => ({ key: null, fade: 0 })),
        // blur from this level's texel to the global map's, in mip levels
        baseLod: Math.log2(BASE_DEG_PER_PX / (tileDeg / TILE)),
      };
    });
    u.uDetail0 = { value: this.levels[0].tex };
    u.uDetail1 = { value: this.levels[1].tex };
    u.uDetail2 = { value: this.levels[2].tex };
    u.uDetail3 = { value: this.levels[3].tex };
    u.uDetailWin = { value: this.levels.map(() => new THREE.Vector4(0, 0, 0, 1)) };
    u.uDetailOk = { value: new Float32Array(LEVELS.length * N * N) };
    u.uDetailBaseLod = { value: this.levels.map((l) => l.baseLod) };
    this.uniforms = u;
    const mat = body.body.mesh.material;
    mat.defines.EARTH_DETAIL = '';
    mat.needsUpdate = true;
    // The clouds get frayed edges close up (see CLOUD_WARP)
    const clouds = body.body.clouds;
    if (clouds) {
      clouds.material.defines.CLOUD_WARP = '';
      clouds.material.needsUpdate = true;
    }
  }

  // The point below the camera (degrees east, north) and the height above the ground (km)
  subPoint(camera, kmPerUnit) {
    const mesh = this.body.body.mesh;
    mesh.updateWorldMatrix(true, false);
    _v.copy(camera.position).applyMatrix4(_m.copy(mesh.matrixWorld).invert());
    const r = _v.length();
    const lon = -Math.atan2(_v.z, _v.x) * THREE.MathUtils.RAD2DEG;
    const lat = Math.asin(THREE.MathUtils.clamp(_v.y / r, -1, 1)) * THREE.MathUtils.RAD2DEG;
    // mesh scale is the radius: r is in radii
    return { lon, lat, alt: (r - 1) * this.body.radius * kmPerUnit };
  }

  update(camera, kmPerUnit, dt) {
    const { lon, lat, alt } = this.subPoint(camera, kmPerUnit);
    const ok = this.uniforms.uDetailOk.value;
    const win = this.uniforms.uDetailWin.value;
    this.levels.forEach((L) => {
      // switch on below its height, off again a little higher up (no flicker on the edge)
      L.on = alt < L.below * (L.on ? 1.25 : 1);
      if (L.on) this.place(L, lon, lat);
      win[L.index].set(L.x0, L.y0, L.on ? L.tileDeg : 0, L.W);
      L.slots.forEach((s, k) => {
        const want = L.on && s.key && s.key === this.wanted(L, k);
        s.fade = want ? Math.min(1, s.fade + dt / FADE_S) : 0;
        ok[L.index * N * N + k] = s.fade;
      });
    });
    this.pump(lon, lat);
  }

  // Centre the window on the point below
  place(L, lon, lat) {
    const tx = (lon + 180) / L.tileDeg;
    const ty = (90 - lat) / L.tileDeg;
    const x0 = (((Math.floor(tx - N / 2 + 0.5)) % L.W) + L.W) % L.W;
    const y0 = THREE.MathUtils.clamp(Math.floor(ty - N / 2 + 0.5), 0, L.H - N);
    if (x0 === L.x0 && y0 === L.y0) return;
    L.x0 = x0;
    L.y0 = y0;
  }

  // The tile a slot should hold for the window where it is now
  wanted(L, k) {
    const sx = k % N, sy = Math.floor(k / N);
    // the column in the window whose x mod N is sx (W is a multiple of N)
    const x = L.x0 + ((sx - (L.x0 % N) + N) % N);
    const y = L.y0 + ((sy - (L.y0 % N) + N) % N);
    return `${L.z}/${y}/${x % L.W}`;
  }

  // Fill slots that hold the wrong tile: from the cache at once, otherwise ask GIBS (coarse levels first, the
  // middle of each window first)
  pump() {
    const now = performance.now();
    const todo = [];
    this.levels.forEach((L) => {
      if (!L.on) return;
      L.slots.forEach((s, k) => {
        const key = this.wanted(L, k);
        if (s.key === key) return;
        if (this.cache.has(key)) {
          this.upload(L, k, key, this.cache.get(key));
          return;
        }
        if (this.loading.has(key)) return;
        const failedAt = this.failed.get(key);
        if (failedAt && now - failedAt < RETRY_MS) return;
        const [, y, x] = key.split('/').map(Number);
        const dx = Math.min(Math.abs(x - L.x0 - 1.5), L.W - Math.abs(x - L.x0 - 1.5));
        todo.push({ L, key, prio: L.index * 100 + dx + Math.abs(y - L.y0 - 1.5) });
      });
    });
    // Requests for tiles no window wants any more are dropped
    this.loading.forEach((ctl, key) => {
      if (!this.levels.some((L) => L.on && L.slots.some((s, k) => this.wanted(L, k) === key))) {
        ctl.abort();
        this.loading.delete(key);
      }
    });
    todo.sort((a, b) => a.prio - b.prio);
    for (const t of todo) {
      if (this.loading.size >= MAX_LOADS) break;
      this.fetchTile(t.key);
    }
  }

  async fetchTile(key) {
    const ctl = new AbortController();
    this.loading.set(key, ctl);
    const [z, y, x] = key.split('/');
    try {
      const [day, night] = await Promise.all([
        loadBitmap(DAY(z, y, x), ctl.signal),
        loadBitmap(NIGHT(z, y, x), ctl.signal).catch(() => null),
      ]);
      if (ctl.signal.aborted) return;
      const ctx = this.ctx;
      ctx.drawImage(day, 0, 0, TILE, TILE);
      const d = ctx.getImageData(0, 0, TILE, TILE).data;
      let n = null;
      if (night) {
        ctx.clearRect(0, 0, TILE, TILE);
        ctx.drawImage(night, 0, 0, TILE, TILE);
        n = ctx.getImageData(0, 0, TILE, TILE).data;
        night.close();
      }
      day.close();
      // Colour by day, city lights in alpha. Black Marble also shows the land by moonlight, navy blue (and snow
      // and ice quite bright): only the yellow-white of the lamps is kept, red well above blue
      const rgba = new Uint8Array(TILE * TILE * 4);
      for (let i = 0; i < rgba.length; i += 4) {
        rgba[i] = d[i];
        rgba[i + 1] = d[i + 1];
        rgba[i + 2] = d[i + 2];
        rgba[i + 3] = n ? Math.max(0, Math.min(255, (n[i] - 0.55 * n[i + 2] - 4) * 2.2)) : 0;
      }
      this.remember(key, rgba);
      this.failed.delete(key);
      this.offline = false;
      // Into every slot that wants it now
      this.levels.forEach((L) => {
        if (!L.on) return;
        L.slots.forEach((s, k) => { if (s.key !== key && this.wanted(L, k) === key) this.upload(L, k, key, rgba); });
      });
    } catch (e) {
      if (!ctl.signal.aborted) {
        this.failed.set(key, performance.now());
        this.offline = true;
      }
    } finally {
      if (this.loading.get(key) === ctl) this.loading.delete(key);
    }
  }

  remember(key, rgba) {
    this.cache.delete(key);
    this.cache.set(key, rgba);
    while (this.cache.size > CACHE_TILES) this.cache.delete(this.cache.keys().next().value);
  }

  upload(L, k, key, rgba) {
    const sx = k % N, sy = Math.floor(k / N);
    this.src.image.data = rgba;
    this.dst.set(sx * TILE, sy * TILE);
    this.renderer.copyTextureToTexture(this.src, L.tex, null, this.dst);
    L.slots[k].key = key;
    L.slots[k].fade = 0;
  }

  // For the HUD and tests: how many tiles each level has in place
  status() {
    return this.levels.map((L) => `${L.z}:${L.on ? L.slots.filter((s, k) => s.key === this.wanted(L, k)).length : '-'}`).join(' ');
  }
}
