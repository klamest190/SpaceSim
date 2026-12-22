import * as THREE from 'three';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { buildCraftModel, trackSun } from './realCraftModels';

// The miniature beside the sight scan's name: the body itself, small and turned to the light, so one look tells a
// planet from a moon, a ringed giant or a space station before jumping there.
// A planet is drawn from the true solar system's own scene (its own maps, clouds, air and rings, lit from where
// the Sun really is): a second camera sees only the focused body (a layer of its own). A craft gets a copy of its
// model in a little scene of its own. Either goes into a half-float buffer, then tone mapped onto the patch of the
// main canvas the miniature's canvas covers, and copied into that canvas in the same frame (as the missile camera
// does), so nothing extra is ever visible on screen.

const LAYER = 6;                 // the focused body's meshes, for the miniature's camera only
const FOV = 30;
const MAX_PHASE = 0.9;           // radians: seen at most this far round from the lit side
const MIN_LIGHT = 0.6;           // a far planet is lit at least this much in the miniature (Neptune stays visible)

const _toSun = new THREE.Vector3();
const _toShip = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _up = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _clear = new THREE.Color();

export class TargetMiniature {
  constructor(sim, canvas) {
    this.sim = sim;
    this.canvas = canvas;
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 10);
    this.camera.layers.set(LAYER);
    this.output = new OutputPass();
    this.output.renderToScreen = true;
    this.target = null;
    this.body = null;           // the planet whose meshes are on the layer
    // Crafts: a copy of the model in a lit scene of its own
    this.craftScene = new THREE.Scene();
    this.craftSun = new THREE.DirectionalLight(0xfff4e6, 4.5);
    this.craftScene.add(this.craftSun, this.craftSun.target, new THREE.AmbientLight(0x8090b0, 0.8));
    this.craftCamera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1000);
    this.models = {};
  }

  // The meshes of a body that make its look (no close-up detail tiles: those follow the main camera)
  parts(p) {
    const b = p.body;
    return [b.mesh, b.clouds, b.atmosphere, b.rings, b.corona].filter(Boolean);
  }

  setBody(p) {
    if (this.body === p) return;
    if (this.body) this.parts(this.body).forEach((o) => o.layers.disable(LAYER));
    this.body = p;
    if (p) this.parts(p).forEach((o) => o.layers.enable(LAYER));
  }

  model(kind) {
    let m = this.models[kind];
    if (!m) {
      m = buildCraftModel(kind);
      m.visible = false;
      this.craftScene.add(m);
      _box.setFromObject(m).getBoundingSphere(_sphere);
      m.userData.fit = { center: _sphere.center.clone(), radius: _sphere.radius };
      this.models[kind] = m;
    }
    return m;
  }

  // From where the miniature looks: the side towards the ship, but turned no more than MAX_PHASE away from the
  // Sun, so it shows mostly lit (a crescent at most)
  viewDir(center, out) {
    const sim = this.sim;
    _toSun.copy(center).negate();
    _toShip.copy(sim.shipPos).sub(center);
    if (_toSun.lengthSq() < 1e-12) return out.copy(_toShip).normalize(); // the Sun itself: from the ship
    _toSun.normalize();
    _toShip.normalize();
    const ang = Math.acos(THREE.MathUtils.clamp(_toSun.dot(_toShip), -1, 1));
    _axis.crossVectors(_toSun, _toShip);
    if (_axis.lengthSq() < 1e-10) _axis.set(0, 1, 0).cross(_toSun);
    if (_axis.lengthSq() < 1e-10) _axis.set(1, 0, 0);
    _axis.normalize();
    return out.copy(_toSun).applyAxisAngle(_axis, Math.min(ang, MAX_PHASE));
  }

  // focus: the body or craft the scan shows (null: nothing to draw)
  render(focus) {
    if (!focus) {
      this.setBody(null);
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8 || rect.right < 0 || rect.left > window.innerWidth || rect.bottom < 0) return;
    const renderer = this.sim.renderer;
    const pr = renderer.getPixelRatio();
    const bw = Math.max(1, Math.round(rect.width * pr));
    const bh = Math.max(1, Math.round(rect.height * pr));
    if (!this.target) this.target = new THREE.WebGLRenderTarget(bw, bh, { type: THREE.HalfFloatType });
    else if (this.target.width !== bw || this.target.height !== bh) this.target.setSize(bw, bh);

    const before = renderer.getRenderTarget();
    renderer.getClearColor(_clear);
    const clearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    if (focus.isCraft) {
      this.setBody(null);
      this.drawCraft(renderer, focus);
    } else if (focus.isStarTarget) {
      // Another system's star: a stand-in dressed as it, shown for the miniature only
      const m = this.sim.stars.miniFor(focus);
      this.setBody(m);
      m.group.visible = true;
      this.drawBody(renderer, m);
      m.group.visible = false;
    } else {
      this.setBody(focus);
      this.drawBody(renderer, focus);
    }

    // Tone mapped onto the patch of canvas under the miniature, then into its own canvas
    const x = rect.left;
    const y = window.innerHeight - rect.bottom;
    renderer.setRenderTarget(null);
    renderer.setScissorTest(true);
    renderer.setViewport(x, y, rect.width, rect.height);
    renderer.setScissor(x, y, rect.width, rect.height);
    this.output.render(renderer, null, this.target);
    renderer.setScissorTest(false);
    renderer.setRenderTarget(before);
    renderer.setClearColor(_clear, clearAlpha);
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);

    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    const ctx = this.canvas.getContext('2d');
    ctx.drawImage(renderer.domElement, rect.left * pr, rect.top * pr, bw, bh, 0, 0, bw, bh);
  }

  drawBody(renderer, p) {
    const sim = this.sim;
    const b = p.body;
    const center = p.group.position;
    const R = p.radius;
    const outer = b.rings && p.data.rings ? R * p.data.rings.outer : Math.max(b.atmosphereTop || R, p.reach || R);
    const dist = (outer / Math.sin((FOV / 2) * THREE.MathUtils.DEG2RAD)) * (b.rings ? 1.0 : 1.08);
    const cam = this.camera;
    this.viewDir(center, _dir);
    cam.position.copy(center).addScaledVector(_dir, dist);
    // The pole up
    b.tilt.getWorldQuaternion(_q);
    _up.set(0, 1, 0).applyQuaternion(_q);
    if (Math.abs(_up.dot(_dir)) > 0.98) _up.set(0, 0, 1);
    cam.up.copy(_up);
    cam.lookAt(center);
    cam.near = Math.max(dist - outer * 1.5, dist * 0.02);
    cam.far = dist + outer * 2;
    cam.aspect = 1;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    // Its view-dependent uniforms for this camera, a far planet lit a little more, all put back afterwards
    const u = b.uniforms;
    const light = u.uLight.value;
    const sunE = u.uSunE.value;
    if (p !== sim.sun && p.baseLight) {
      u.uLight.value = Math.max(light, p.baseLight * MIN_LIGHT);
      u.uSunE.value = Math.max(sunE, p.baseSunE * MIN_LIGHT);
    }
    b.updateView(cam);
    // The Earth from close by is drawn in pieces (earthTerrain.js): here the whole globe with its shell of clouds
    const near = p === sim.earth;
    const was = near && [u.uPolarOnly.value, u.uCloudShell.value, b.clouds.visible, sim.terrain.group.visible];
    if (near) {
      u.uPolarOnly.value = 0;
      u.uCloudShell.value = 1;
      b.clouds.visible = true;
      sim.terrain.group.visible = false;
    }
    renderer.render(sim.scene, cam);
    if (near) [u.uPolarOnly.value, u.uCloudShell.value, b.clouds.visible, sim.terrain.group.visible] = was;
    u.uLight.value = light;
    u.uSunE.value = sunE;
    b.updateView(sim.camera);
  }

  drawCraft(renderer, c) {
    const m = this.model(c.def.model);
    Object.values(this.models).forEach((o) => { o.visible = o === m; });
    // Its true attitude, its wings to the Sun
    m.quaternion.copy(c.quat);
    _toSun.copy(c.group.position).negate().normalize();
    trackSun(m, _dir.copy(_toSun).applyQuaternion(_q.copy(c.quat).invert()));
    m.updateMatrixWorld(true);
    const fit = m.userData.fit;
    const center = _axis.copy(fit.center).applyQuaternion(c.quat);
    const dist = (fit.radius / Math.sin((FOV / 2) * THREE.MathUtils.DEG2RAD)) * 0.8;   // the corners of its box stay empty
    const cam = this.craftCamera;
    this.viewDir(c.group.position, _dir);
    cam.position.copy(center).addScaledVector(_dir, dist);
    // The view's own up, so it sits as it does in the window
    _up.set(0, 1, 0).applyQuaternion(this.sim.camera.quaternion);
    if (Math.abs(_up.dot(_dir)) > 0.98) _up.set(0, 0, 1);
    cam.up.copy(_up);
    cam.lookAt(center);
    cam.near = Math.max(0.01, dist - fit.radius * 2);
    cam.far = dist + fit.radius * 2;
    cam.aspect = 1;
    cam.updateProjectionMatrix();
    this.craftSun.position.copy(center).addScaledVector(_toSun, fit.radius * 10);
    this.craftSun.target.position.copy(center);
    this.craftSun.target.updateMatrixWorld();
    this.craftScene.environment = this.sim.game.scene.environment;
    renderer.render(this.craftScene, cam);
  }
}
