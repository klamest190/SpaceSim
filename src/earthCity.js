import * as THREE from 'three';
import { dirOf } from './earthTerrain';
import { LANDMARKS } from './landmarks';
import {
  CAR_FRAG, CAR_VERT, CAST_FRAG, HOUSE_CAST, HOUSE_FRAG, HOUSE_VERT, LAMP_FRAG, LAMP_VERT, TREE_CAST, TREE_FRAG, TREE_VERT,
} from './earthCityShader';

// Cities on the Earth's true ground, for the realistic mode: every house, bridge, street, wood and avenue where
// OpenStreetMap has it, street lamps and traffic, and the great landmarks built by hand (landmarks.js). Loaded round
// the ship in tiles of one to two kilometres by earthCityWorker.js; tall and wide houses from far off, the small ones,
// trees and cars near by. The houses throw shadows, and a ship runs into them.

const KM = 100;                      // km per unit
const M = 1e-5;                      // units per metre
const Z = 14;
const N = 2 ** Z;
const CIRC = 40030.1736;
const CEIL_KM = 16;                  // no houses are loaded higher over the ground than this
const BIG_KM = 9.5;                  // tall houses, bridges, lamps
const SMALL_KM = 3.4;                // everything else
const TREE_KM = 2.3;
const FINE_TREE_KM = 0.22;
const CAR_KM = 1.6;
const MARK_KM = 60;                  // landmarks
const KEEP = 1.25;                   // dropped only this much further off
const MAX_JOBS = 6;
const MAX_STREETS = 5;
const STREET_MIN = 14;               // zooms of the ground that carry a picture of the streets
const GROW_S = 1.1;
const SHADOW_N = 2048;
const NEAR_M = 420;                  // half the width of the fine shadow picture, and of the wide one
const FAR_M = 3600;
const DEPTH_M = 9000;
const TILE_ROOFS = 512;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _n = new THREE.Matrix4();
const mercV = (lat) => 0.5 - Math.asinh(Math.tan(lat)) / (2 * Math.PI);
const mod = (a, n) => ((a % n) + n) % n;

// x east, y up, z south at a place of the globe, in its own frame
function standAt(o, lat, lon, h, radius) {
  const up = dirOf(lat, lon, new THREE.Vector3());
  const east = new THREE.Vector3(-Math.sin(lon), 0, -Math.cos(lon));
  const south = new THREE.Vector3().crossVectors(east, up);
  o.quaternion.setFromRotationMatrix(_m.makeBasis(east, up, south));
  o.position.copy(up).multiplyScalar(radius + h * M);
  o.scale.setScalar(M);
}

export class EarthCity {
  constructor(sim, { l2r }) {
    this.sim = sim;
    this.terrain = sim.terrain;
    this.earth = sim.earth;
    this.l2r = l2r;
    this.group = new THREE.Group();
    this.terrain.group.add(this.group);
    this.tiles = new Map();
    this.marks = LANDMARKS.map((l, i) => ({
      l, i, key: `mark/${i}`, state: 'new', dir: dirOf((l.lat * Math.PI) / 180, (l.lon * Math.PI) / 180, new THREE.Vector3()), d: Infinity, h: 0,
    }));
    this.jobs = new Map();
    this.arrived = [];
    this.streets = 0;
    this.time = 0;
    this.bad = new Map();
    this.worker = null;
    // read by the ground's shader too (earthTerrain.js)
    this.none = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    this.none.needsUpdate = true;
    this.shadowUniforms = {
      uCsMap: { value: this.none }, uCsNear: { value: new THREE.Matrix4() }, uCsFar: { value: new THREE.Matrix4() },
      uCsOn: { value: 0 }, uCsBias: { value: new THREE.Vector2(0.6 / DEPTH_M / 2, 3.2 / DEPTH_M / 2) },
    };
    this.cast = [0, 1].map((k) => ({ half: k ? FAR_M : NEAR_M, at: new THREE.Vector3(), sun: new THREE.Vector3(), vp: new THREE.Matrix4(), fresh: false }));
    this.changed = false;
    this.castWait = 0;
  }

  wake() {
    if (this.worker) return;
    this.worker = new Worker(new URL('./earthCityWorker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.arrived.push(e.data);
    const body = this.earth.body;
    this.uniforms = {
      ...body.uniforms, ...this.sim.clouds.shadowUniforms, ...this.shadowUniforms,
      uGrow: { value: 1 }, uWide: { value: 1000 }, uPic: { value: this.none }, uPicT: { value: new THREE.Vector4() },
      uClock: { value: 0 }, uSecs: { value: 0 }, uPxM: { value: 1000 }, uClearAt: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    const defines = { ...body.atmoDefines, AIR_STEPS: '8' };
    const make = (vertexShader, fragmentShader, o = {}) => new THREE.ShaderMaterial({ defines: { ...defines, ...o.defines }, uniforms: this.uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide, ...o.more });
    this.mat = {
      house: make(HOUSE_VERT, HOUSE_FRAG),
      tree: make(TREE_VERT, TREE_FRAG),
      car: make(CAR_VERT, CAR_FRAG),
    };
    const light = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
    this.mat.lamp = make(LAMP_VERT, LAMP_FRAG, { more: light });
    this.mat.carLamp = make(LAMP_VERT, LAMP_FRAG, { more: light, defines: { CARS: '' } });
    this.mat.houseCast = new THREE.ShaderMaterial({ vertexShader: HOUSE_CAST, fragmentShader: CAST_FRAG, side: THREE.DoubleSide });
    this.mat.treeCast = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: TREE_CAST, fragmentShader: CAST_FRAG, side: THREE.DoubleSide });

    this.treeGeo = [treeShape(2), treeShape(0)];
    this.carGeo = carShape();
    this.shadowScene = new THREE.Scene();
    this.shadowScene.matrixWorldAutoUpdate = false;
    this.shadowCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.shadowCam.matrixAutoUpdate = false;
    this.rt = new THREE.WebGLRenderTarget(SHADOW_N * 2, SHADOW_N, { format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    this.rt.depthTexture = new THREE.DepthTexture(SHADOW_N * 2, SHADOW_N, THREE.FloatType);
    this.rt.scissorTest = true;
    this.shadowUniforms.uCsMap.value = this.rt.depthTexture;
  }

  // ----- each frame, after the ground has chosen its pieces --------------------------------------------------------------

  update(camera, dt) {
    this.time += dt;
    const T = this.terrain;
    const eyes = T.on ? T.eyes : null;
    const alt = T.on ? T.altKm - Math.max(0, T.heightAt(...this.latLonOfDir(T.camB)) / 1000) : Infinity;
    this.altKm = alt;
    const low = eyes && (alt < MARK_KM || T.focus);
    if (!low && !this.worker) return;
    this.receive();
    if (!low) {
      this.shadowUniforms.uCsOn.value = 0;
      if (this.tiles.size) this.tiles.forEach((t) => this.dropTile(t));
      this.marks.forEach((m) => this.dropMark(m));
      return;
    }
    this.wake();
    const u = this.uniforms;
    u.uClock.value = mod((this.sim.days + 0.5) * 24, 24);
    u.uSecs.value = this.time % 3600;
    u.uPxM.value = (this.sim.renderer.domElement.height / 2) / Math.tan((camera.fov * Math.PI) / 360);
    this.wanted = [];
    this.lookTiles(eyes, alt);
    this.lookMarks(eyes);
    this.request();
    this.lookStreets();
    this.grow(dt);
    this.castShadows(camera, dt, alt);
  }

  latLonOfDir(p) {
    const r = p.length();
    return [Math.asin(THREE.MathUtils.clamp(p.y / r, -1, 1)), -Math.atan2(p.z, p.x)];
  }

  lookTiles(eyes, alt) {
    const T = this.terrain;
    this.tiles.forEach((t) => { t.d = Infinity; });
    eyes.forEach((e, k) => {
      if (k === 0 && alt > CEIL_KM) return;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * e.v)));
      const wide = (CIRC / N) * Math.cos(lat);
      const reach = Math.ceil(BIG_KM / wide);
      if (reach > 40) return;               // near the poles nobody builds
      const cx = Math.floor(e.u * N), cy = Math.floor(e.v * N);
      for (let j = -reach; j <= reach; j++) {
        for (let i = -reach; i <= reach; i++) {
          const x = mod(cx + i, N), y = cy + j;
          if (y < 0 || y >= N) continue;
          const key = `${x}/${y}`;
          let t = this.tiles.get(key);
          const probe = t || { x, y, N, hi: 0, lo: 0 };
          const d = T.distTo(probe, e);
          if (d > BIG_KM) continue;
          if (!t) this.tiles.set(key, t = { key, x, y, N, hi: 0, lo: 0, big: 'new', small: 'new', d: Infinity, grow: 0, growSmall: 0, parts: [], roofs: null });
          t.d = Math.min(t.d, d);
        }
      }
    });
    this.tiles.forEach((t) => {
      if (t.d === Infinity) {
        t.far = (t.far || 0) + 1;
        if (t.far > 90) this.dropTile(t);
        return;
      }
      t.far = 0;
      if (t.big === 'new') this.want(`big/${t.key}`, { type: 'big', x: t.x, y: t.y }, t.d, t);
      if (t.small === 'new' && t.d < SMALL_KM) this.want(`small/${t.key}`, { type: 'small', x: t.x, y: t.y }, t.d + 0.4, t);
      if (t.small === 'ready' && t.d > SMALL_KM * KEEP) this.dropSmall(t);
      if (t.houses2) t.houses2.visible = t.d < SMALL_KM * KEEP;
      if (t.trees) {
        t.trees.forEach((p) => {
          let d = Infinity;
          // the parts lie 4 × 4 in the tile
          eyes.forEach((e) => { d = Math.min(d, T.distTo({ x: t.x * 4 + p.i, y: t.y * 4 + p.j, N: N * 4, hi: t.hi, lo: 0 }, e)); });
          p.near.visible = d < FINE_TREE_KM;
          p.far.visible = !p.near.visible && d < TREE_KM;
          p.cast.visible = d < 1.2;
        });
      }
      if (t.cars) t.cars.visible = t.d < CAR_KM;
      if (t.carLamps) t.carLamps.visible = t.d < 6;
    });
  }

  lookMarks(eyes) {
    const T = this.terrain;
    const R = this.earth.radius;
    this.marks.forEach((m) => {
      m.d = Infinity;
      eyes.forEach((e) => { m.d = Math.min(m.d, _v.copy(m.dir).multiplyScalar(R + m.h * M).distanceTo(e.p) * KM); });
      if (!m.l.build) return;
      if (m.d < MARK_KM && m.state === 'new') this.want(m.key, { type: 'landmark', i: m.i }, m.d * 0.15, m);
      if (m.d > MARK_KM * KEEP) this.dropMark(m);
      if (m.mesh) m.mesh.visible = m.d < MARK_KM * KEEP && T.on;
    });
  }

  want(key, msg, d, of) {
    const b = this.bad.get(key);
    if (b !== undefined && this.time - b < 12) return;
    this.wanted.push({ key, msg: { ...msg, key }, d, of });
  }

  request() {
    let busy = 0;
    this.jobs.forEach((j) => { if (j.msg.type !== 'streets') busy++; });
    this.wanted.sort((a, b) => a.d - b.d);
    for (const w of this.wanted) {
      if (busy >= MAX_JOBS) break;
      busy++;
      if (w.msg.type === 'big') w.of.big = 'loading';
      else if (w.msg.type === 'small') w.of.small = 'loading';
      else w.of.state = 'loading';
      this.jobs.set(w.key, w);
      this.worker.postMessage(w.msg);
    }
  }

  // The pictures of the streets, for the pieces of ground being drawn
  lookStreets() {
    const T = this.terrain;
    const list = [];
    T.drawList.forEach((n) => {
      if (n.z < STREET_MIN) return;
      if (!n.streets) list.push(n);
      let a = n;
      while (a && a.z >= STREET_MIN && !(a.streets && a.streets.tex)) a = a.parent;
      if (!a || a.z < STREET_MIN) { n.road = null; return; }
      const s = 2 ** (n.z - a.z);
      n.road = n.road || { t: new THREE.Vector4() };
      n.road.tex = a.streets.tex;
      n.road.t.set(n.x / s - a.x, n.y / s - a.y, 1 / s, 1);
    });
    if (this.streets >= MAX_STREETS || !list.length) return;
    const e = T.eyes[0];
    list.forEach((n) => { n.sd = T.distTo(n, e) / n.size + (n.z === STREET_MIN ? -2 : 0); });
    list.sort((a, b) => a.sd - b.sd);
    for (const n of list) {
      if (this.streets >= MAX_STREETS) break;
      const key = `streets/${n.key}`;
      const b = this.bad.get(key);
      if (b !== undefined && this.time - b < 12) continue;
      n.streets = { tex: null };
      this.streets++;
      this.jobs.set(key, { key, msg: { type: 'streets' }, of: n });
      this.worker.postMessage({ type: 'streets', key, z: n.z, x: n.x, y: n.y });
    }
  }

  receive() {
    for (let i = 0; i < 2 && this.arrived.length; i++) {
      const r = this.arrived.shift();
      const j = this.jobs.get(r.key);
      if (!j) continue;
      this.jobs.delete(r.key);
      const { type } = j.msg;
      if (type === 'streets') {
        this.streets--;
        this.gotStreets(j.of, r);
        i -= 0.5;
        continue;
      }
      if (!r.ok) {
        if (!r.cancelled) { this.bad.set(r.key, this.time); if (r.error) console.warn('Stadt', r.key, r.error); }
        if (type === 'big') j.of.big = 'new'; else if (type === 'small') j.of.small = 'new'; else j.of.state = 'new';
        continue;
      }
      if (type === 'landmark') this.gotMark(j.of, r);
      else if (this.tiles.get(j.of.key) !== j.of) continue;
      else if (type === 'big') this.gotBig(j.of, r);
      else this.gotSmall(j.of, r);
      this.changed = true;
    }
  }

  gotStreets(n, r) {
    if (!r.ok) {
      n.streets = null;
      this.bad.set(r.key, this.time);
      return;
    }
    // the piece may be gone by now
    if (this.terrain.nodes.get(n.key) !== n || !r.pic) return;
    const t = new THREE.DataTexture(r.pic, 512, 512);
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    n.streets.tex = t;
  }

  // ----- meshes ------------------------------------------------------------------------------------------------------------

  meshOf(a, of, growKey) {
    if (!a) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.pos, 3));
    g.setAttribute('aUv', new THREE.BufferAttribute(a.uv, 3));
    g.setAttribute('aNor', new THREE.BufferAttribute(a.nor, 4, true));
    g.setAttribute('aCol', new THREE.BufferAttribute(a.col, 4, true));
    g.setAttribute('aInf', new THREE.BufferAttribute(a.inf, 4, true));
    g.setIndex(new THREE.BufferAttribute(a.idx, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.mat.house);
    const u = this.uniforms;
    mesh.onBeforeRender = () => {
      u.uGrow.value = 1 - (1 - of[growKey]) ** 3;
      u.uWide.value = of.wide || 1e6;
      const p = of.pic;
      u.uPic.value = p ? p.tex : this.none;
      if (p) u.uPicT.value.copy(p.t); else u.uPicT.value.set(0, 0, 0, 0);
      this.mat.house.uniformsNeedUpdate = true;
    };
    const cast = new THREE.Mesh(g, this.mat.houseCast);
    mesh.userData.cast = cast;
    return mesh;
  }

  // Into the world at a place, and into the Sun's picture
  stand(o, at, list) {
    const { mesh, cast } = o;
    standAt(mesh, at.lat, at.lon, at.h, this.earth.radius);
    if (at.east) mesh.position.add(_v.set(at.east, 0, -at.north).multiplyScalar(M).applyQuaternion(mesh.quaternion));
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    list.push(mesh);
    if (cast) {
      cast.matrixAutoUpdate = false;
      cast.matrix.copy(mesh.matrix);
      cast.matrixWorld.copy(mesh.matrix);
      this.shadowScene.add(cast);
      list.push(cast);
    }
  }

  gotBig(t, r) {
    t.big = 'ready';
    t.at = r.at;
    t.wide = r.at.wide;
    t.hi = r.at.h;
    const mesh = this.meshOf(r.mesh, t, 'grow');
    if (mesh) this.stand({ mesh, cast: mesh.userData.cast }, r.at, t.parts);
    if (r.lamps.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((r.lamps.length / 4) * 3), 3));
      g.setAttribute('aLamp', new THREE.BufferAttribute(r.lamps, 4));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), t.wide * 0.75 + 200);
      this.stand({ mesh: new THREE.Points(g, this.mat.lamp) }, r.at, t.parts);
    }
    if (r.cars.length) {
      const n = r.cars.length / 8;
      const sphere = new THREE.Sphere(new THREE.Vector3(), t.wide * 0.75 + 200);
      const pts = new THREE.BufferGeometry();
      const buf = new THREE.InterleavedBuffer(r.cars, 8);
      pts.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const ins = new THREE.InstancedBufferGeometry();
      ins.setAttribute('position', this.carGeo.attributes.position);
      ins.setAttribute('normal', this.carGeo.attributes.normal);
      ins.setIndex(this.carGeo.index);
      ins.instanceCount = n;
      const ibuf = new THREE.InstancedInterleavedBuffer(r.cars, 8);
      [['aFrom', 3, 0], ['aTo', 3, 3], ['aRun', 2, 6]].forEach(([k, s, o]) => {
        pts.setAttribute(k, new THREE.InterleavedBufferAttribute(buf, s, o));
        ins.setAttribute(k, new THREE.InterleavedBufferAttribute(ibuf, s, o));
      });
      pts.boundingSphere = ins.boundingSphere = sphere;
      t.cars = new THREE.Mesh(ins, this.mat.car);
      t.carLamps = new THREE.Points(pts, this.mat.carLamp);
      this.stand({ mesh: t.cars }, r.at, t.parts);
      this.stand({ mesh: t.carLamps }, r.at, t.parts);
    }
  }

  gotSmall(t, r) {
    t.small = 'ready';
    t.growSmall = 0;
    t.smallParts = [];
    t.roofs = r.roofs;
    t.wide = r.at.wide;
    t.hi = r.at.h;
    const mesh = this.meshOf(r.mesh, t, 'growSmall');
    if (mesh) {
      t.houses2 = mesh;
      this.stand({ mesh, cast: mesh.userData.cast }, r.at, t.smallParts);
    }
    t.trees = [];
    r.trees.forEach((p, i) => {
      const n = p.kind.length;
      if (!n) return;
      const at = new THREE.InstancedBufferAttribute(p.at, 4), kind = new THREE.InstancedBufferAttribute(p.kind, 1);
      const sphere = new THREE.Sphere();
      const box = new THREE.Box3();
      for (let k = 0; k < n; k++) box.expandByPoint(_v.fromArray(p.at, k * 4));
      box.getBoundingSphere(sphere);
      sphere.radius += 25;
      const of = this.treeGeo.map((g) => {
        const ins = new THREE.InstancedBufferGeometry();
        Object.keys(g.attributes).forEach((k) => ins.setAttribute(k, g.attributes[k]));
        ins.setIndex(g.index);
        ins.setAttribute('aTree', at);
        ins.setAttribute('aKind', kind);
        ins.instanceCount = n;
        ins.boundingSphere = sphere;
        return ins;
      });
      const near = new THREE.Mesh(of[0], this.mat.tree), far = new THREE.Mesh(of[1], this.mat.tree);
      const cast = new THREE.Mesh(of[1], this.mat.treeCast);
      near.visible = far.visible = cast.visible = false;
      // none where the ship stands
      const clear = (o) => () => {
        const c = this.uniforms.uClearAt.value;
        if (this.sim.lander.active) {
          _v.copy(this.sim.lander.siteB).multiplyScalar(this.earth.radius + r.at.h * M).applyMatrix4(_n.copy(o.matrix).invert());
          c.set(_v.x, _v.y, _v.z, 16);
        } else c.set(0, 0, 0, 0);
        o.material.uniformsNeedUpdate = true;
      };
      [near, far, cast].forEach((o) => { o.onBeforeRender = clear(o); });
      this.stand({ mesh: near, cast }, r.at, t.smallParts);
      this.stand({ mesh: far }, r.at, t.smallParts);
      t.trees.push({ i: i % 4, j: i >> 2, near, far, cast });
    });
  }

  gotMark(m, r) {
    m.state = 'ready';
    m.h = r.h;
    m.grow = 1;
    m.parts = [];
    m.off = [r.east, r.north];
    const mesh = this.meshOf(r.mesh, m, 'grow');
    this.stand({ mesh, cast: mesh.userData.cast }, { lat: (m.l.lat * Math.PI) / 180, lon: (m.l.lon * Math.PI) / 180, h: r.h, east: r.east, north: r.north }, m.parts);
    m.mesh = mesh;
  }

  dropParts(list) {
    (list || []).forEach((o) => {
      o.removeFromParent();
      const g = o.geometry;
      // shapes shared by all trees and cars stay
      if (g.isInstancedBufferGeometry) {
        ['position', 'normal', 'aPart'].forEach((k) => g.deleteAttribute(k));
        g.setIndex(null);
      }
      g.dispose();
    });
  }

  dropSmall(t) {
    this.dropParts(t.smallParts);
    t.smallParts = [];
    t.small = 'new';
    t.houses2 = t.trees = t.roofs = null;
  }

  dropTile(t) {
    ['big', 'small'].forEach((k) => { const key = `${k}/${t.key}`; if (this.jobs.has(key)) { this.worker.postMessage({ type: 'cancel', key }); this.jobs.delete(key); } });
    this.dropSmall(t);
    this.dropParts(t.parts);
    this.tiles.delete(t.key);
  }

  dropMark(m) {
    if (m.state !== 'ready') return;
    this.dropParts(m.parts);
    m.mesh = null;
    m.state = 'new';
  }

  grow(dt) {
    this.tiles.forEach((t) => {
      if (t.big === 'ready') t.grow = Math.min(1, t.grow + dt / GROW_S);
      if (t.small === 'ready') t.growSmall = Math.min(1, t.growSmall + dt / GROW_S);
      if (t.big === 'ready' || t.small === 'ready') {
        // the satellite's picture under it, for the roofs
        const n = this.terrain.nodes.get(`13/${t.x >> 1}/${t.y >> 1}`);
        t.pic = n && n.pic ? { tex: n.pic, t: (t.picT || (t.picT = new THREE.Vector4())).set((t.x & 1) * 0.5, (t.y & 1) * 0.5, 0.5, 1) } : null;
      }
    });
  }

  // ----- shadows -----------------------------------------------------------------------------------------------------------------

  castShadows(camera, dt, alt) {
    const U = this.shadowUniforms;
    const G = this.terrain.group;
    _q.copy(G.quaternion).invert();
    const sun = _w.copy(this.sim.toSun).applyQuaternion(_q);
    const cam = this.terrain.camB;
    const up = cam.clone().normalize();
    if (sun.dot(up) < 0.02 || alt > 9) {
      U.uCsOn.value = 0;
      return;
    }
    this.castWait -= dt;
    const [lat, lon] = this.latLonOfDir(cam);
    const ground = this.earth.radius + this.terrain.heightAt(lat, lon) * M;
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).applyQuaternion(_q);
    ahead.addScaledVector(up, -ahead.dot(up)).normalize();
    const { renderer } = this.sim;
    this.cast.forEach((c, k) => {
      // higher up the fine picture widens
      const half = k ? FAR_M : THREE.MathUtils.clamp(alt * 700, NEAR_M, 1500);
      const want = up.clone().multiplyScalar(ground).addScaledVector(ahead, (k ? 2200 : half * 0.75) * M);
      const moved = want.distanceTo(c.at) / M;
      const stale = !c.fresh || moved > half * 0.12 || Math.abs(half / c.half - 1) > 0.25 || c.sun.angleTo(sun) > 0.004 || (this.changed && this.castWait <= 0);
      if (!stale) return;
      c.fresh = true;
      c.half = half;
      c.at.copy(want);
      c.sun.copy(sun);
      const s = this.shadowCam;
      const e = half * M;
      s.left = s.bottom = -e;
      s.right = s.top = e;
      s.near = 0;
      s.far = 2 * DEPTH_M * M;
      s.updateProjectionMatrix();
      s.position.copy(want).addScaledVector(sun, DEPTH_M * M);
      _m.lookAt(s.position, want, Math.abs(sun.y) > 0.9 ? _v.set(1, 0, 0) : _v.set(0, 1, 0));
      s.matrix.copy(_m).setPosition(s.position);
      s.matrixWorld.copy(s.matrix);
      s.matrixWorldInverse.copy(s.matrix).invert();
      s.matrixWorldAutoUpdate = false;
      c.vp.makeTranslation(0.5, 0.5, 0.5).multiply(_n.makeScale(0.5, 0.5, 0.5)).multiply(s.projectionMatrix).multiply(s.matrixWorldInverse);
      const was = renderer.getRenderTarget();
      const auto = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      this.rt.viewport.set(k * SHADOW_N, 0, SHADOW_N, SHADOW_N);
      this.rt.scissor.set(k * SHADOW_N, 0, SHADOW_N, SHADOW_N);
      renderer.setRenderTarget(this.rt);
      renderer.clear(true, true, false);
      renderer.render(this.shadowScene, s);
      renderer.setRenderTarget(was);
      renderer.shadowMap.autoUpdate = auto;
    });
    if (this.changed && this.castWait <= 0) {
      this.changed = false;
      this.castWait = 0.5;
    }
    U.uCsOn.value = 1;
    // camera space -> the globe's own frame -> the Sun's picture
    _n.copy(G.matrixWorld).invert().multiply(camera.matrixWorld);
    U.uCsNear.value.multiplyMatrices(this.cast[0].vp, _n);
    U.uCsFar.value.multiplyMatrices(this.cast[1].vp, _n);
  }

  // ----- for the ship and whoever walks here ------------------------------------------------------------------------------------------

  // Height (m over the sphere) of the roof at a place, -Infinity where nothing stands
  roofAt(lat, lon) {
    let top = -Infinity;
    const u = mod(lon / (2 * Math.PI) + 0.5, 1) * N, v = mercV(lat) * N;
    const t = this.tiles.get(`${Math.floor(u)}/${Math.floor(v)}`);
    if (t && t.roofs) {
      const h = t.roofs[Math.floor((v % 1) * TILE_ROOFS) * TILE_ROOFS + Math.floor((u % 1) * TILE_ROOFS)];
      if (h > -9000) top = h;
    }
    for (const m of this.marks) {
      if (m.d > 3 || m.state !== 'ready' || !m.l.solid.length) continue;
      const la = (m.l.lat * Math.PI) / 180;
      const e = (lon - (m.l.lon * Math.PI) / 180) * Math.cos(la) * 6371000 - m.off[0], s = -((lat - la) * 6371000 - m.off[1]);
      const b = (m.l.brg * Math.PI) / 180, c = Math.cos(b), n = Math.sin(b);
      const x = e * c + s * n, z = -e * n + s * c;
      m.l.solid.forEach(([sx, sz, r, h]) => { if (Math.hypot(x - sx, z - sz) < r) top = Math.max(top, m.h + h); });
    }
    return top;
  }

  // Whether the houses about a place are known yet
  knows(lat, lon) {
    const t = this.tiles.get(`${Math.floor(mod(lon / (2 * Math.PI) + 0.5, 1) * N)}/${Math.floor(mercV(lat) * N)}`);
    return !!(t && t.roofs);
  }

  status() {
    let big = 0, small = 0, tri = 0;
    this.tiles.forEach((t) => { if (t.big === 'ready') big++; if (t.small === 'ready') small++; });
    this.group.children.forEach((o) => { if (o.visible && o.geometry.index) tri += (o.geometry.index.count / 3) * (o.geometry.instanceCount || 1); });
    return { alt: this.altKm, tiles: this.tiles.size, big, small, jobs: this.jobs.size, busy: this.jobs.size + (this.wanted ? this.wanted.length : 0), marks: this.marks.filter((m) => m.state === 'ready').length, tri: Math.round(tri), bad: this.bad.size };
  }
}

// A trunk and a ball of leaves (bent into its kind in the shader)
function treeShape(detail) {
  const ball = new THREE.IcosahedronGeometry(1, detail);
  const trunk = new THREE.CylinderGeometry(0.018, 0.03, 1, detail ? 7 : 3, 1, true).toNonIndexed();
  trunk.translate(0, 0.5, 0);
  const a = ball.attributes, b = trunk.attributes;
  const n = a.position.count, k = b.position.count;
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array((n + k) * 3), nor = new Float32Array((n + k) * 3), part = new Float32Array(n + k);
  pos.set(a.position.array);
  pos.set(b.position.array, n * 3);
  // the ball lit as a round thing
  nor.set(a.position.array);
  nor.set(b.normal.array, n * 3);
  part.fill(1, 0, n);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  g.setIndex(Array.from({ length: n + k }, (_, i) => i));
  return g;
}

// A car, 4.4 m long, its front at -z
function carShape() {
  const pos = [], nor = [];
  const slab = (y0, y1, w0, w1, a0, b0, a1, b1) => {
    const B = [[-w0, y0, a0], [w0, y0, a0], [w0, y0, b0], [-w0, y0, b0]], T = [[-w1, y1, a1], [w1, y1, a1], [w1, y1, b1], [-w1, y1, b1]];
    const quad = (a, b, c, d) => {
      const n = new THREE.Vector3().subVectors(new THREE.Vector3(...b), new THREE.Vector3(...a)).cross(new THREE.Vector3().subVectors(new THREE.Vector3(...d), new THREE.Vector3(...a))).normalize();
      if (n.dot(new THREE.Vector3(a[0] + c[0], a[1] + c[1] - y0 - y1, a[2] + c[2] - a0 - b0)) < 0) n.negate();
      [a, b, c, a, c, d].forEach((p) => { pos.push(...p); nor.push(n.x, n.y, n.z); });
    };
    for (let i = 0; i < 4; i++) quad(B[i], B[(i + 1) % 4], T[(i + 1) % 4], T[i]);
    quad(...T);
  };
  slab(0.12, 0.34, 0.86, 0.86, -1.9, 1.9, -1.9, 1.9);
  slab(0.34, 0.86, 0.9, 0.86, -2.2, 2.2, -2.1, 2.15);
  slab(0.86, 1.36, 0.8, 0.62, -0.95, 1.75, -0.3, 1.2);
  slab(1.36, 1.44, 0.62, 0.58, -0.3, 1.2, -0.2, 1.1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(Array.from({ length: pos.length / 3 }, (_, i) => i));
  return g;
}
