import * as THREE from 'three';
import { TAIL_VERTEX, TAIL_FRAGMENT, comaTexture } from './comets';
import { planetPosition } from './ephemeris';

// The comets of the realistic mode, Halley and Encke, on their true orbits (ephemeris.js). Their nuclei are bodies
// of realSim like the moons (target, fly there, land on them); this adds what the Sun's heat makes of them: the
// green coma and the two tails, the same as in the career but at true size. Inside about the orbit of Mars the ice
// starts to boil; Encke is heading in now (perihelion in February 2027), Halley sleeps out beyond Neptune's orbit.

const AU_KM = 149597870.7;
const TAIL_POINTS = 7000;
const ION_KM = 1.5e7;        // a bright ion tail reaches tens of millions of km; the dust tail is shorter and broader
const DUST_KM = 6e6;
const COMA_KM = 1e5;         // the visible coma: about a hundred thousand km across
const WAKE_AU = 1.0;         // activity 1 here, rising with the inverse square of the distance

const _away = new THREE.Vector3();
const _back = new THREE.Vector3();
const _side = new THREE.Vector3();
const _next = new THREE.Vector3();
const _size = new THREE.Vector2();
const UP = new THREE.Vector3(0, 1, 0);

export class RealComets {
  constructor(sim, bodies, { km, toReal }) {
    this.sim = sim;
    this.km = km;
    this.toReal = toReal;
    this.shared = { uTime: { value: 0 }, uPixelScale: { value: 500 } };
    const coma = comaTexture();
    this.list = bodies.map((p, ci) => {
      let seed = 4711 + ci * 97;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: coma, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      glow.renderOrder = 4;
      sim.scene.add(glow);
      const tail = (uniforms) => {
        const seeds = new Float32Array(TAIL_POINTS * 4);
        for (let i = 0; i < seeds.length; i++) seeds[i] = rand();
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TAIL_POINTS * 3), 3));
        geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            ...this.shared,
            uAway: { value: new THREE.Vector3(1, 0, 0) }, uBack: { value: new THREE.Vector3(0, 0, 1) }, uSide: { value: new THREE.Vector3(0, 0, 1) },
            uActivity: { value: 0 }, uLength: { value: 1 },
            ...uniforms,
          },
          vertexShader: TAIL_VERTEX,
          fragmentShader: TAIL_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false;
        pts.renderOrder = 4;
        sim.scene.add(pts);
        return pts;
      };
      const ion = tail({
        uColor: { value: new THREE.Vector3(0.008, 0.024, 0.075) }, uWidth: { value: 0.035 }, uCurve: { value: 0.0 },
        uRate: { value: 0.02 }, uKinks: { value: 1 }, uForward: { value: 0.5 },
      });
      const dust = tail({
        uColor: { value: new THREE.Vector3(0.05, 0.042, 0.027) }, uWidth: { value: 0.2 }, uCurve: { value: 0.55 },
        uRate: { value: 0.008 }, uKinks: { value: 0 }, uForward: { value: 5 },
      });
      return { body: p, glow, ion, dust, activity: 0, glowSize: 0 };
    });
  }

  // How much the ice boils at a distance from the Sun (AU)
  static activityAt(au) {
    return THREE.MathUtils.clamp((WAKE_AU / au) ** 2 - 0.1, 0, 1.6);
  }

  update(days, time, camera, renderer) {
    this.shared.uTime.value = time;
    const height = renderer ? renderer.getDrawingBufferSize(_size).y : window.innerHeight;
    this.shared.uPixelScale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const toReal = this.toReal;
    for (const c of this.list) {
      const pos = c.body.group.position;
      const au = pos.length() * this.km / AU_KM;
      const act = (c.activity = RealComets.activityAt(au));
      // Away from the Sun, and back along the orbit (from where it will be in a day)
      _away.copy(pos).normalize();
      planetPosition(c.body.name, days + 1, _next).multiplyScalar(toReal);
      _back.copy(pos).sub(_next);
      if (_back.lengthSq() < 1e-12) _back.set(0, 0, 1);
      _back.normalize();
      _side.crossVectors(_away, UP);
      if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
      _side.normalize();
      [[c.ion, ION_KM], [c.dust, DUST_KM]].forEach(([tail, km]) => {
        tail.visible = act > 0.01;
        tail.position.copy(pos);
        const u = tail.material.uniforms;
        u.uAway.value.copy(_away);
        u.uBack.value.copy(_back);
        u.uSide.value.copy(_side);
        u.uActivity.value = Math.min(1.3, act);
        u.uLength.value = (km / this.km) * (0.25 + 0.75 * Math.min(1.2, act));
      });
      c.glow.visible = act > 0.01;
      c.glow.position.copy(pos);
      c.glowSize = (COMA_KM / this.km) * (0.3 + act);
      c.glow.scale.setScalar(c.glowSize);
      // A thin haze: from inside it all but vanishes, and the dark nucleus shows
      const near = THREE.MathUtils.smoothstep(camera.position.distanceTo(pos), c.glowSize * 0.15, c.glowSize * 2.5);
      const k = act * (0.012 + 0.35 * near);
      c.glow.material.color.setRGB(0.5 * k, 0.9 * k, 0.6 * k);
    }
  }
}
