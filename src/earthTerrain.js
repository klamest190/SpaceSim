import * as THREE from 'three';
import { MOON_SHADOW } from './moonShadow';
import { TERRAIN_VERT, TERRAIN_FRAG, SPLIT, WRAP_M, M } from './earthTerrainShader';

// Earth's true ground for the realistic mode, from orbit down to the grass: no loading screen, no second scene. Below
// about 1.000 km the smooth globe hands over to a mesh of square pieces (Web Mercator tiles) that split into four,
// again and again, the nearer the eye comes: pieces 10.000 km wide down to 80 m, with the land's real heights
// (Terrain Tiles: SRTM and national surveys, about 30 m) and real colours (Sentinel-2 cloudless, 10 m), finer relief
// and grain added where the measurements end. earthTileWorker.js loads and builds the pieces.
//
// Nothing jumps: up high the mesh draws exactly what the globe draws (the same maps, the same light); height, relief
// and the satellite's colours fade in on the way down. And each new piece starts in the shape and colour of the
// coarser one it replaces and grows into its own with the distance.

const KM = 100;                       // km per unit
const WAKE_KM = 1400;                 // pieces are asked for below this height...
const ON_KM = 1000;                   // ...and drawn below this one
const BLEND_KM = [320, 900];          // heights and colours fade in between these heights
const ROOT_Z = 2;
const ROOTS = 2 ** ROOT_Z;
const MAX_Z = 19;
const PIC_MIN = 8;                    // as in earthTileWorker.js
const PIC_MAX = 13;
const CELLS = 64;
const MAX_JOBS = 14;
const UPLOADS = 3;                    // pieces put on the graphics card per frame
const KEEP_S = 5;                     // seconds an unused piece is kept
const GROW_S = 0.7;                   // seconds a new piece takes to grow out of its parent
const CIRC = 40030.1736;              // km round the sphere
const LAT_MAX = 1.4843;               // the tiles end at 85.05 degrees

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _f = new THREE.Frustum();
const _s = new THREE.Sphere();

const latOf = (v) => 2 * Math.atan(Math.exp(Math.PI * (1 - 2 * v))) - Math.PI / 2;
const mercV = (lat) => 0.5 - Math.asinh(Math.tan(lat)) / (2 * Math.PI);
// latitude, east longitude -> direction in the globe's own frame
export const dirOf = (lat, lon, out) => out.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
const mod = (a, n) => ((a % n) + n) % n;

// Smooth repeating noise, 256 × 256: its slopes in r and g, itself in b, plain random numbers in a
function noiseTexture() {
  const N = 256;
  const rnd = (i, j, k) => {
    const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const h = new Float32Array(N * N);
  [[8, 1], [16, 0.6], [32, 0.36], [64, 0.2], [128, 0.1]].forEach(([c, a], k) => {
    const lat = new Float32Array(c * c);
    for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) lat[j * c + i] = rnd(i, j, k);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = (x / N) * c, v = (y / N) * c;
        const i = Math.floor(u), j = Math.floor(v);
        const f = u - i, g = v - j;
        const s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g);
        const i1 = (i + 1) % c, j1 = (j + 1) % c;
        h[y * N + x] += a * ((lat[j * c + i] * (1 - s) + lat[j * c + i1] * s) * (1 - t) + (lat[j1 * c + i] * (1 - s) + lat[j1 * c + i1] * s) * t - 0.5);
      }
    }
  });
  const d = new Uint8Array(N * N * 4);
  const at = (p, q) => h[mod(q, N) * N + mod(p, N)];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const o = (y * N + x) * 4;
      d[o] = THREE.MathUtils.clamp(128 + (at(x + 1, y) - at(x - 1, y)) * 900, 0, 255);
      d[o + 1] = THREE.MathUtils.clamp(128 + (at(x, y + 1) - at(x, y - 1)) * 900, 0, 255);
      d[o + 2] = THREE.MathUtils.clamp(128 + h[y * N + x] * 150, 0, 255);
      d[o + 3] = Math.floor(rnd(x, y, 9) * 255);
    }
  }
  const t = new THREE.DataTexture(d, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// Two pictures of four grounds under each other (colours, slopes) -> a texture with eight layers (plain until they are
// in). One texture, since the ground's shader is at the limit of how many it may read.
function layerTexture(urls) {
  const S = 1024;
  const plain = new THREE.DataArrayTexture(new Uint8Array(4 * 8).map((_, i) => (i < 16 ? 118 : 128)), 1, 1, 8);
  plain.needsUpdate = true;
  const slot = { value: plain };
  const data = new Uint8Array(S * S * 4 * 8);
  let left = urls.length;
  urls.forEach((url, k) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = S;
      c.height = S * 4;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      data.set(ctx.getImageData(0, 0, S, S * 4).data, k * S * S * 16);
      if (--left === 0) done();
    };
    img.src = url;
  });
  const done = () => {
    const full = new THREE.DataArrayTexture(data, S, S, 8);
    full.wrapS = full.wrapT = THREE.RepeatWrapping;
    full.minFilter = THREE.LinearMipmapLinearFilter;
    full.magFilter = THREE.LinearFilter;
    full.generateMipmaps = true;
    full.anisotropy = 8;
    full.needsUpdate = true;
    slot.value = full;
    plain.dispose();
  };
  return slot;
}

export class EarthTerrain {
  constructor(sim, { l2r }) {
    this.sim = sim;
    this.earth = sim.earth;
    this.l2r = l2r;
    this.group = new THREE.Group();
    this.group.visible = false;
    sim.scene.add(this.group);
    this.nodes = new Map();
    this.jobs = new Map();
    this.arrived = [];
    this.wanted = [];
    this.drawList = [];
    this.failed = new Map();
    this.frame = 0;
    this.time = 0;
    this.on = false;                 // whether the pieces are drawn in place of the globe
    this.blend = 0;
    this.altKm = Infinity;
    this.camB = new THREE.Vector3();
    this.focus = null;               // a landing site being prepared: { dir (unit, globe's frame), h (m) }
    this.qInv = new THREE.Quaternion();
    this.worker = null;
  }

  // Made on the first approach: the worker, the material, the ground's grain
  wake() {
    if (this.worker) return;
    this.worker = new Worker(new URL('./earthTileWorker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.arrived.push(e.data);
    const S = CELLS + 1;
    const N = S * S + 4 * S;
    const grid = new Float32Array(N * 2);
    const idx = [];
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        grid.set([i / CELLS, j / CELLS], (j * S + i) * 2);
        if (i < CELLS && j < CELLS) {
          const a = j * S + i;
          idx.push(a, a + S, a + 1, a + 1, a + S, a + S + 1);
        }
      }
    }
    // the skirt: north, south, west, east
    for (let e = 0; e < 4; e++) {
      for (let t = 0; t < S; t++) {
        const i = e < 2 ? t : e === 2 ? 0 : CELLS, j = e === 0 ? 0 : e === 1 ? CELLS : t;
        const o = S * S + e * S + t;
        grid.set([i / CELLS, j / CELLS], o * 2);
        if (t < CELLS) {
          const a = j * S + i, b = e < 2 ? a + 1 : a + S;
          if (e === 0 || e === 3) idx.push(a, b, o, b, o + 1, o);
          else idx.push(a, o, b, b, o, o + 1);
        }
      }
    }
    this.grid = new THREE.BufferAttribute(grid, 2);
    this.index = new THREE.BufferAttribute(new Uint16Array(idx), 1);
    const base = import.meta.env.BASE_URL;
    this.none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    this.none.needsUpdate = true;
    this.uniforms = {
      ...this.earth.body.uniforms,
      uCenter: { value: new THREE.Vector3() }, uSize: { value: 1 }, uGrow: { value: 1 }, uBlend: { value: 0 },
      uPole: { value: new THREE.Vector3(0, 1, 0) },
      uSlopes: { value: this.none }, uPic: { value: this.none }, uPicUp: { value: this.none },
      uPicT: { value: new THREE.Vector4() }, uPicUpT: { value: new THREE.Vector4() }, uOrg: { value: new THREE.Vector4() },
      uNoise: { value: noiseTexture() },
      uGround: layerTexture([`${base}maps/ground/ground_color.jpg`, `${base}maps/ground/ground_normal.jpg`]),
      uCity: { value: this.none }, uCityT: { value: new THREE.Vector4() },
      ...this.sim.city.shadowUniforms,
      uUnitsPerShip: { value: this.l2r },
      ...this.sim.clouds.shadowUniforms,
      ...MOON_SHADOW,
    };
    this.material = new THREE.ShaderMaterial({
      defines: { ...this.earth.body.atmoDefines, AIR_STEPS: '14' },
      uniforms: this.uniforms,
      vertexShader: TERRAIN_VERT,
      fragmentShader: TERRAIN_FRAG,
    });
  }

  node(z, x, y) {
    const key = `${z}/${x}/${y}`;
    let n = this.nodes.get(key);
    if (n) return n;
    const N = 2 ** z;
    const lat = latOf((y + 0.5) / N);
    n = {
      key, z, x, y, N,
      size: (CIRC / N) * Math.cos(lat),
      parent: z > ROOT_Z ? this.node(z - 1, x >> 1, y >> 1) : null,
      state: 'new', mesh: null, used: this.time, wantedAt: 0, drawn: -10, grow: 1, hi: 0, lo: 0,
      dir: dirOf(lat, ((x + 0.5) / N) * 2 * Math.PI - Math.PI, new THREE.Vector3()),
      // half the diagonal; mercator pieces are a little wider towards the equator
      reach: (CIRC / N) * Math.cos(Math.min(Math.abs(latOf(y / N)), Math.abs(latOf((y + 1) / N)))) * 0.75,
    };
    this.nodes.set(key, n);
    return n;
  }

  // Distance (km) from an eye (see eye()) to the nearest spot of a piece
  distTo(n, e) {
    const x = e.u + Math.round((n.x + 0.5) / n.N - e.u);
    const cx = THREE.MathUtils.clamp(x, n.x / n.N, (n.x + 1) / n.N);
    const cy = THREE.MathUtils.clamp(e.v, n.y / n.N, (n.y + 1) / n.N);
    const over = Math.min(e.h, n.hi * M);      // the ground at about its highest, never above the eye
    dirOf(latOf(cy), cx * 2 * Math.PI - Math.PI, _v).multiplyScalar(this.earth.radius + Math.max(over, n.lo * M));
    return Math.max(0.0005, _v.distanceTo(e.p) * KM);
  }

  eye(p) {
    const r = p.length();
    const lat = THREE.MathUtils.clamp(Math.asin(p.y / r), -LAT_MAX, LAT_MAX);
    return { p, u: -Math.atan2(p.z, p.x) / (2 * Math.PI) + 0.5, v: mercV(lat), h: r - this.earth.radius };
  }

  update(camera, dt) {
    this.time += dt;
    this.frame++;
    const R = this.earth.radius;
    const rel = _v.copy(camera.position).sub(this.earth.group.position);
    const alt = (rel.length() - R) * KM;
    this.altKm = alt;
    if (this.sim.away || (alt > WAKE_KM * 1.3 && !this.focus)) {
      if (this.on) this.show(false);
      if (this.nodes.size) this.clear();
      return;
    }
    if (alt > WAKE_KM && !this.worker && !this.focus) return;
    this.wake();
    const mesh = this.earth.body.mesh;
    mesh.updateWorldMatrix(true, false);
    mesh.getWorldQuaternion(_q);
    this.group.position.copy(this.earth.group.position);
    this.group.quaternion.copy(_q);
    this.group.updateMatrixWorld();
    this.uniforms.uPole.value.set(0, 1, 0).applyQuaternion(_q);
    this.qInv.copy(_q).invert();
    this.camB.copy(rel).applyQuaternion(this.qInv);
    this.blend = 1 - THREE.MathUtils.smoothstep(alt, BLEND_KM[0], BLEND_KM[1]);
    this.uniforms.uBlend.value = this.blend;
    this.receive();

    // The eyes that decide how fine it must be: the camera, and a landing site on the way down
    this.eyes = [this.eye(this.camB)];
    if (this.focus) this.eyes.push(this.eye(this.focus.dir.clone().multiplyScalar(R + (this.focus.h + 25) * M)));
    camera.updateMatrixWorld();
    _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    // how far round the globe anything can stand over the horizon (mountains of 9 km)
    this.horizon = Math.acos(Math.min(1, R / Math.max(this.camB.length(), R * 1.0000001))) + Math.acos(R / (R + 9 / KM));

    this.wanted = [];
    this.drawList = [];
    let roots = 0;
    for (let y = 0; y < ROOTS; y++) {
      for (let x = 0; x < ROOTS; x++) {
        const n = this.node(ROOT_Z, x, y);
        this.visit(n);
        if (n.state === 'ready') roots++;
      }
    }
    this.request();
    const want = roots === ROOTS * ROOTS && alt < ON_KM * (this.on ? 1.05 : 1);
    if (want !== this.on) this.show(want);
    if (this.on) this.place(dt);
    this.prune();
  }

  show(on) {
    this.on = on;
    this.group.visible = on;
    // the globe stays only round the poles, past the tiles
    this.earth.body.uniforms.uPolarOnly.value = on ? 1 : 0;
  }

  visit(n) {
    n.used = this.time;
    if (n.state !== 'ready') {
      this.want(n, 0);
      return;
    }
    let d = this.distTo(n, this.eyes[0]);
    // behind the pilot's back half as fine will do, except close by
    if (d > 2 && !this.inView(n)) d *= d > 10 ? 3 : 2;
    if (this.eyes[1]) d = Math.min(d, this.distTo(n, this.eyes[1]));
    // Past the horizon nothing needs to be fine, or drawn at all
    const ang = Math.acos(THREE.MathUtils.clamp(n.dir.dot(this.camB) / this.camB.length(), -1, 1));
    const over = ang - n.reach / (KM * this.earth.radius) > this.horizon;
    if (n.z < MAX_Z && d < n.size * SPLIT && (!over || this.focus)) {
      const kids = [];
      let all = true;
      for (let i = 0; i < 4; i++) {
        const k = this.node(n.z + 1, n.x * 2 + (i & 1), n.y * 2 + (i >> 1));
        k.used = this.time;
        kids.push(k);
        if (k.state !== 'ready') {
          all = false;
          this.want(k, d);
        }
      }
      if (all) {
        kids.forEach((k) => this.visit(k));
        return;
      }
    }
    if (!over) this.drawList.push(n);
  }

  want(n, d) {
    n.wantedAt = this.time;
    if (n.state !== 'new') return;
    const bad = this.failed.get(n.key);
    if (bad !== undefined && this.time - bad < 6) return;
    // what is in view first, and what looks largest
    const seen = this.inView(n) ? 1 : 0.25;
    n.prio = d === 0 ? Infinity : (n.size / Math.max(d, 0.001)) * seen + (12 - n.z) * 0.01;
    this.wanted.push(n);
  }

  inView(n) {
    _s.center.copy(n.dir).multiplyScalar(this.earth.radius).applyQuaternion(this.group.quaternion).add(this.group.position);
    _s.radius = (n.reach + 4) / KM;
    return _f.intersectsSphere(_s);
  }

  request() {
    // pieces nobody wants any more are called off
    this.jobs.forEach((n, key) => {
      if (n.state === 'loading' && this.time - n.wantedAt > 1.2) {
        this.worker.postMessage({ type: 'cancel', key });
        n.state = 'stale';
      }
    });
    this.wanted.sort((a, b) => b.prio - a.prio);
    for (const n of this.wanted) {
      if (this.jobs.size >= MAX_JOBS) break;
      n.state = 'loading';
      this.jobs.set(n.key, n);
      this.worker.postMessage({ type: 'build', key: n.key, z: n.z, x: n.x, y: n.y });
    }
  }

  receive() {
    for (let i = 0; i < UPLOADS && this.arrived.length; i++) {
      const t = this.arrived.shift();
      this.jobs.delete(t.key);
      const n = this.nodes.get(t.key);
      if (!n) {
        if (t.ok) this.worker.postMessage({ type: 'drop', key: t.key });
      } else if (t.ok) {
        this.failed.delete(t.key);
        this.build(n, t);
      } else {
        n.state = 'new';
        if (!t.cancelled) this.failed.set(t.key, this.time);
      }
    }
  }

  build(n, t) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(t.pos, 3));
    geo.setAttribute('aMorph', new THREE.BufferAttribute(t.morph, 1));
    geo.setAttribute('aGrid', this.grid);
    geo.setIndex(this.index);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), (n.reach + Math.max(Math.abs(t.hi), t.hi - t.lo) / 1000 + 0.05) / KM);
    n.slopes = new THREE.DataTexture(t.slopes, 129, 129, THREE.RGBAFormat, THREE.HalfFloatType);
    n.slopes.minFilter = THREE.LinearMipmapLinearFilter;
    n.slopes.magFilter = THREE.LinearFilter;
    n.slopes.generateMipmaps = true;
    n.slopes.anisotropy = 4;
    n.slopes.needsUpdate = true;
    if (t.pic) {
      n.pic = new THREE.DataTexture(t.pic, 512, 512);
      n.pic.minFilter = THREE.LinearMipmapLinearFilter;
      n.pic.magFilter = THREE.LinearFilter;
      n.pic.generateMipmaps = true;
      n.pic.anisotropy = 8;
      n.pic.needsUpdate = true;
    }
    n.heights = t.heights;
    n.hi = t.hi;
    n.lo = t.lo;
    n.center = new THREE.Vector3().fromArray(t.center);
    n.picT = this.picOf(n, n);
    n.picUpT = this.picOf(n, n.parent);
    const wM = (CIRC * 1000) / n.N;
    n.org = new THREE.Vector4((n.x * wM) % WRAP_M, (n.y * wM) % WRAP_M, wM, n.z);
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.position.copy(n.center);
    mesh.visible = false;
    const u = this.uniforms;
    mesh.onBeforeRender = () => {
      u.uCenter.value.copy(n.center);
      u.uSize.value = n.size / KM;
      u.uGrow.value = n.grow;
      u.uSlopes.value = n.slopes;
      u.uPic.value = n.picT.tex;
      u.uPicT.value.copy(n.picT.t);
      u.uPicUp.value = n.picUpT.tex;
      u.uPicUpT.value.copy(n.picUpT.t);
      u.uOrg.value.copy(n.org);
      u.uCity.value = n.road ? n.road.tex : this.none;
      if (n.road) u.uCityT.value.copy(n.road.t); else u.uCityT.value.set(0, 0, 0, 0);
      this.material.uniformsNeedUpdate = true;
    };
    this.group.add(mesh);
    n.mesh = mesh;
    n.state = 'ready';
  }

  // The picture of piece `of` (n itself or its parent) as seen from n: of's own, or the section of the ancestor's at
  // the finest zoom there is
  picOf(n, of) {
    const none = { tex: this.none, t: new THREE.Vector4(0, 0, 0, 0) };
    let a = of;
    while (a && a.z > PIC_MAX) a = a.parent;
    if (!a || a.z < PIC_MIN || !a.pic) return none;
    const s = 2 ** (n.z - a.z);
    return { tex: a.pic, t: new THREE.Vector4(n.x / s - a.x, n.y / s - a.y, 1 / s, 1) };
  }

  place(dt) {
    const f = this.frame;
    this.drawList.forEach((n) => {
      // new where its parent was just now: it grows out of it
      if (n.drawn !== f - 1) n.grow = n.parent && n.parent.drawn === f - 1 ? 0 : 1;
      n.drawn = f;
      n.grow = Math.min(1, n.grow + dt / GROW_S);
    });
    this.nodes.forEach((n) => { if (n.mesh) n.mesh.visible = n.drawn === f; });
  }

  prune() {
    if (this.frame % 30) return;
    const keep = this.nodes.size > 900 ? 1.5 : KEEP_S;
    this.nodes.forEach((n, key) => {
      if (n.z === ROOT_Z || this.time - n.used < keep || this.jobs.has(key)) return;
      // not while something hangs on it
      for (let i = 0; i < 4; i++) if (this.nodes.has(`${n.z + 1}/${n.x * 2 + (i & 1)}/${n.y * 2 + (i >> 1)}`)) return;
      this.drop(n, key);
    });
  }

  drop(n, key) {
    if (n.mesh) {
      this.group.remove(n.mesh);
      // the grid and the index belong to all pieces
      n.mesh.geometry.deleteAttribute('aGrid');
      n.mesh.geometry.setIndex(null);
      n.mesh.geometry.dispose();
      n.slopes.dispose();
      if (n.pic) n.pic.dispose();
      if (n.streets && n.streets.tex) n.streets.tex.dispose();
    }
    this.nodes.delete(key);
    this.worker.postMessage({ type: 'drop', key });
  }

  clear() {
    this.jobs.forEach((n, key) => this.worker.postMessage({ type: 'cancel', key }));
    this.nodes.forEach((n, key) => this.drop(n, key));
  }

  // ----- for the ship and whoever walks here --------------------------------------------------------------------

  // Height of the ground (m over the sphere) at latitude and longitude (radians), from the finest piece there is
  heightAt(lat, lon) {
    const u = mod(lon / (2 * Math.PI) + 0.5, 1);
    const v = THREE.MathUtils.clamp(mercV(THREE.MathUtils.clamp(lat, -LAT_MAX, LAT_MAX)), 0, 0.9999999);
    let best = null;
    for (let z = ROOT_Z; z <= MAX_Z; z++) {
      const N = 2 ** z;
      const n = this.nodes.get(`${z}/${Math.floor(u * N)}/${Math.floor(v * N)}`);
      if (!n || !n.heights) break;
      best = n;
    }
    this.lastZ = best ? best.z : -1;
    if (!best) return 0;
    const S = CELLS + 1;
    const a = THREE.MathUtils.clamp((u * best.N - best.x) * CELLS, 0, CELLS - 1e-6);
    const b = THREE.MathUtils.clamp((v * best.N - best.y) * CELLS, 0, CELLS - 1e-6);
    const i = Math.floor(a), j = Math.floor(b);
    const fx = a - i, fy = b - j;
    const H = best.heights;
    const h01 = H[j * S + i + 1], h10 = H[(j + 1) * S + i];
    // on the triangle that is drawn there
    if (fx + fy < 1) {
      const h00 = H[j * S + i];
      return h00 + (h01 - h00) * fx + (h10 - h00) * fy;
    }
    const h11 = H[(j + 1) * S + i + 1];
    return h11 + (h10 - h11) * (1 - fx) + (h01 - h11) * (1 - fy);
  }

  // Latitude and longitude (radians) under a point of the true solar system
  latLonOf(pos) {
    _v.copy(pos).sub(this.earth.group.position).applyQuaternion(this.qInv);
    const r = _v.length();
    return [Math.asin(THREE.MathUtils.clamp(_v.y / r, -1, 1)), -Math.atan2(_v.z, _v.x)];
  }

  // The ground's height (m) under such a point, as it is drawn now; 0 while the mesh is not there
  heightUnder(pos) {
    if (!this.on) return 0;
    const [lat, lon] = this.latLonOf(pos);
    return this.heightAt(lat, lon) * this.blend;
  }

  // Open water at a place (0..1), from the picture of the piece there; null: not known yet
  waterAt(lat, lon) {
    const u = mod(lon / (2 * Math.PI) + 0.5, 1), v = mercV(lat);
    for (let z = PIC_MAX; z >= PIC_MIN; z--) {
      const N = 2 ** z;
      const n = this.nodes.get(`${z}/${Math.floor(u * N)}/${Math.floor(v * N)}`);
      if (!n || !n.pic) continue;
      const i = Math.floor((u * N - n.x) * 512), j = Math.floor((v * N - n.y) * 512);
      return n.pic.image.data[(j * 512 + i) * 4 + 3] / 255;
    }
    return null;
  }

  status() {
    const z = {};
    this.drawList.forEach((n) => { z[n.z] = (z[n.z] || 0) + 1; });
    return { on: this.on, alt: this.altKm, blend: this.blend, nodes: this.nodes.size, drawn: this.drawList.length, jobs: this.jobs.size, wanted: this.wanted.length, failed: this.failed.size, z };
  }
}
