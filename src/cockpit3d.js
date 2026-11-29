import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from 'three/examples/jsm/renderers/CSS3DRenderer.js';
import { INTERIOR_SCALE, PANELS, PANEL_PX, SEATED_EYE } from './shipInterior';

// The cockpit as a room, not a picture: in the pilot seat the walkable bridge is drawn around you (canopy posts,
// roof, side windows, the dash, the stick), and the live cockpit panels (target, binnacle, ship, breakers,
// overhead switches) hang on it as real planes in space. They stay ordinary DOM, so every readout and button
// works as before; a CSS3D camera that copies the game camera, in ship space, puts them in perspective.
// Head-look, shake and standing up all move the view through the room; in atmospheric flight the room moves
// into the local scene with the ship. "Klassisch" in the settings brings back the flat cockpit frame.

const MM = 1000;  // the CSS scene is in millimetres: one CSS pixel on a panel is PANEL_PX * MM mm

// The DOM pieces that move into the room, and where
const ITEMS = [
  { sel: '.cockpit-dashboard .dash-left', pose: 'left' },
  { sel: '.cockpit-dashboard .binnacle', pose: 'binnacle' },
  { sel: '.cockpit-dashboard .dash-right', pose: 'right' },
  { sel: '#side-console-left', pose: 'sideL' },
  { sel: '#side-console-right', pose: 'sideR' },
  { sel: '.hud-top-bar', pose: 'overhead' },
];

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

export class Cockpit3D {
  constructor(game) {
    this.game = game;
    this.renderer = new CSS3DRenderer();
    this.renderer.domElement.className = 'cockpit3d-view';
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 1, 100000);
    this.container = document.querySelector('.cockpit-dashboard');
    this.items = ITEMS.map((it) => ({ ...it, el: document.querySelector(it.sel), obj: null, parent: null, next: null })).filter((it) => it.el);
    this.attached = false;
    window.addEventListener('resize', () => this.renderer.setSize(window.innerWidth, window.innerHeight));
  }

  get enabled() {
    return this.game.settings.cockpit3d !== false;
  }

  // Is the 3D cockpit in charge right now? Not in photo mode, not before the flight starts
  wanted() {
    const g = this.game;
    return this.enabled && g.simRunning && !!g.ship && !(g.photo && g.photo.active);
  }

  attach() {
    if (this.attached) return;
    this.attached = true;
    this.items.forEach((it) => {
      it.parent = it.el.parentNode;
      it.next = it.el.nextSibling;
      it.el.classList.add('c3d');
      const obj = new CSS3DObject(it.el);
      const pose = PANELS[it.pose];
      obj.position.copy(pose.pos).multiplyScalar(MM);
      obj.quaternion.copy(pose.q);
      obj.scale.setScalar(PANEL_PX * MM * (pose.k || 1));
      this.scene.add(obj);
      it.obj = obj;
    });
    this.container.appendChild(this.renderer.domElement);
    document.body.classList.add('cockpit-3d');
    // The flat frame's head-look shift no longer applies
    this.game.ui.cockpitLayer.style.transform = '';
    this.game.ui.commVdu.style.transform = '';
  }

  detach() {
    if (!this.attached) return;
    this.attached = false;
    this.items.forEach((it) => {
      this.scene.remove(it.obj);   // takes the element out of the CSS3D view
      it.obj = null;
      it.el.classList.remove('c3d');
      ['position', 'pointerEvents', 'userSelect', 'transform', 'display'].forEach((k) => { it.el.style[k] = ''; });
      it.el.removeAttribute('draggable');
      if (it.next && it.next.parentNode === it.parent) it.parent.insertBefore(it.el, it.next);
      else it.parent.appendChild(it.el);
    });
    this.renderer.domElement.remove();
    document.body.classList.remove('cockpit-3d');
  }

  // Every frame, after the camera is placed and before the scene is drawn
  update(dt) {
    const g = this.game;
    const want = this.wanted();
    if (want !== this.attached) want ? this.attach() : this.detach();

    const interior = g.onFoot.interior;
    const ship = g.ship;
    const seatedView = want && ship.cameraMode === 'cockpit' && !ship.isDestroyed;
    const walking = g.onFoot.active;
    const showInterior = seatedView || walking;
    if (!walking) {
      interior.group.visible = seatedView;
      if (seatedView) ship.mesh.visible = false;
    }
    // Inside, the near plane comes in to a few centimetres (the logarithmic depth buffer keeps the far planets)
    const near = showInterior ? 0.004 : 0.05;
    if (g.camera.near !== near) {
      g.camera.near = near;
      g.camera.updateProjectionMatrix();
    }
    if (!want) return;

    // The room is drawn in whatever scene is on screen: space, or the local scene of atmospheric flight
    const surface = g.surface && g.surface.active ? g.surface : null;
    const place = surface ? ship.mesh : ship;
    const scene = g.renderPass.scene;
    if (interior.group.parent !== scene) scene.add(interior.group);
    if (seatedView && !walking) {
      interior.update(dt, ship, g.solarSystem, SEATED_EYE, { ...g.onFoot.interiorState(this.alert()), place });
    }

    // The live panels show while seated and while getting up or sitting down; walking, the canvas screens
    // beneath them take over (furniture and the seat would have to hide the panels, which DOM cannot do)
    const phase = g.onFoot.phase;
    const showPanels = seatedView && (!walking || phase === 'standing' || phase === 'sitting');
    this.renderer.domElement.style.display = showPanels ? '' : 'none';
    if (!showPanels) return;

    // The CSS camera: the game camera expressed in ship space, in millimetres
    const cam = g.camera;
    _q.copy(place.quaternion).invert();
    _v.copy(cam.position).sub(place.position).applyQuaternion(_q).divideScalar(INTERIOR_SCALE).multiplyScalar(MM);
    this.camera.position.copy(_v);
    this.camera.quaternion.copy(_q).multiply(cam.quaternion);
    if (this.camera.fov !== cam.fov || this.camera.aspect !== cam.aspect) {
      this.camera.fov = cam.fov;
      this.camera.aspect = cam.aspect;
      this.camera.updateProjectionMatrix();
    }
    this.renderer.render(this.scene, this.camera);
  }

  // Where an element inside one of the panels shows on screen: the largest upright rectangle inside its projected
  // outline, so a view drawn there (the missile camera) stays hidden behind the panel. Null when it is not shown.
  screenRect(el) {
    if (!this.attached || this.renderer.domElement.style.display === 'none') return null;
    const item = this.items.find((it) => it.el.contains(el));
    if (!item || !item.obj) return null;
    let x = 0, y = 0, node = el;
    while (node && node !== item.el) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent;
    }
    if (node !== item.el) return null;
    const W = item.el.offsetWidth, H = item.el.offsetHeight;
    const w = el.offsetWidth, h = el.offsetHeight;
    const cam = this.camera;
    cam.updateMatrixWorld();
    item.obj.updateMatrixWorld();
    const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => {
      _v.set(px - W / 2, -(py - H / 2), 0).applyMatrix4(item.obj.matrixWorld).project(cam);
      if (_v.z > 1) return null;
      return [(_v.x * 0.5 + 0.5) * window.innerWidth, (-_v.y * 0.5 + 0.5) * window.innerHeight];
    });
    if (pts.some((p) => !p)) return null;
    const left = Math.max(pts[0][0], pts[2][0]), right = Math.min(pts[1][0], pts[3][0]);
    const top = Math.max(pts[0][1], pts[1][1]), bottom = Math.min(pts[2][1], pts[3][1]);
    if (right - left < 4 || bottom - top < 4) return null;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  // Red lamps on the bridge when something is shooting at you or about to hit
  alert() {
    const g = this.game;
    const ship = g.ship;
    return ship.incomingMissiles > 0 || g.hostilesNear(ship.sensorRange * 0.6) || ship.hull / ship.maxHull < 0.3;
  }
}
