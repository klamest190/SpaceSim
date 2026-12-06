import * as THREE from 'three';

// What a jump looks like from the cockpit (the realistic mode's long flight, realSim.startGoto): light streaks race
// past faster and longer as the ship speeds up inside a faint tunnel of light filaments, a soft glow sits at the
// vanishing point, and near the end it all slows and pulls back. Kept muted: no flashes, nothing glaring.
//
// The streaks and the tunnel live in the game's scene around the ship (so the cockpit hides them where the hull
// is in the way); the shimmer at the edges is a screen overlay.

const STREAKS = 1100;
const SPAN = 3200;           // ship-world units (10 m) of streaks ahead of the ship
const BEHIND = 140;          // and this far behind it, where they fade out
const R_MIN = 9;
const R_MAX = 190;
const TUNNEL_R = 230;
const TUNNEL_LEN = 3400;

const STREAK_VERTEX = /* glsl */ `
  attribute vec3 aBase;   // x, y across the flow; z: where along the span it starts
  attribute float aRand;
  uniform float uFlow;     // how far the streaks have flowed (units)
  uniform float uLen;      // streak length (units)
  uniform float uWidth;    // width, as a share of the distance to the eye (about a pixel or two)
  uniform vec3 uCam;       // the eye in this group's space
  varying float vAlong;
  varying float vSide;
  varying float vFade;
  void main() {
    float span = ${SPAN.toFixed(1)} + ${BEHIND.toFixed(1)};
    float speed = 0.55 + 0.9 * aRand;
    float z = mod(aBase.z + uFlow * speed, span) - ${SPAN.toFixed(1)};
    float len = uLen * (0.45 + 1.1 * aRand);
    vec3 head = vec3(aBase.xy, z);
    vec3 tail = vec3(aBase.xy, z - len);
    vec3 p = mix(tail, head, position.y);
    vec3 toCam = uCam - p;
    float dist = length(toCam);
    vec3 side = normalize(cross(vec3(0.0, 0.0, 1.0), toCam / max(dist, 1e-3)));
    p += side * position.x * uWidth * dist * (0.7 + 0.6 * aRand);
    vAlong = position.y;
    vSide = position.x;
    // Born out of the dark far ahead, gone once they pass the ship
    vFade = smoothstep(-${SPAN.toFixed(1)}, -${(SPAN * 0.55).toFixed(1)}, z) * (1.0 - smoothstep(0.0, ${BEHIND.toFixed(1)}, z - len * 0.5));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const STREAK_FRAGMENT = /* glsl */ `
  uniform float uIntensity;
  uniform vec3 uHead;
  uniform vec3 uTail;
  varying float vAlong;
  varying float vSide;
  varying float vFade;
  void main() {
    float across = 1.0 - abs(vSide);
    float core = across * across;
    // Bright, white-hot head, the tail cooling to blue and fading
    vec3 col = mix(uTail, uHead, vAlong * vAlong);
    float a = core * (0.15 + 0.85 * vAlong) * vFade * uIntensity;
    gl_FragColor = vec4(col * a, a);
  }
`;

const TUNNEL_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const TUNNEL_FRAGMENT = /* glsl */ `
  uniform float uFlow;
  uniform float uIntensity;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    // Long filaments of light around the ship, drawn out along the flight, slowly twisting
    float along = vUv.y * 14.0 + uFlow * 0.0042;
    float around = vUv.x * 48.0 + along * 0.35;
    float n = noise(vec2(around, along * 0.5)) * 0.6 + noise(vec2(around * 2.3, along * 1.7)) * 0.4;
    float fil = pow(smoothstep(0.45, 1.0, n), 2.2);
    float ends = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y));
    vec3 col = mix(vec3(0.25, 0.45, 1.6), vec3(1.1, 0.55, 1.8), noise(vec2(around * 0.2, along * 0.1)));
    float a = fil * ends * uIntensity;
    gl_FragColor = vec4(col * a, a);
  }
`;

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.12, 'rgba(255,255,255,0.65)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

const _cam = new THREE.Vector3();
const _m = new THREE.Matrix4();

export class HyperJump {
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.renderOrder = 5;
    game.scene.add(this.group);
    this.flow = 0;
    this.level = 0;      // how strongly the jump shows (0 off .. 1 full speed)

    // Streaks: one quad per streak, turned about its own axis to face the eye
    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const base = new Float32Array(STREAKS * 3);
    const rand = new Float32Array(STREAKS);
    for (let i = 0; i < STREAKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = R_MIN + (R_MAX - R_MIN) * Math.pow(Math.random(), 1.6);
      base[i * 3] = Math.cos(a) * r;
      base[i * 3 + 1] = Math.sin(a) * r;
      base[i * 3 + 2] = Math.random() * (SPAN + BEHIND);
      rand[i] = Math.random();
    }
    quad.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 3));
    quad.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 1));
    quad.instanceCount = STREAKS;
    this.streakUniforms = {
      uFlow: { value: 0 },
      uLen: { value: 10 },
      uWidth: { value: 0.0016 },
      uCam: { value: new THREE.Vector3() },
      uIntensity: { value: 0 },
      uHead: { value: new THREE.Color(1.2, 1.3, 1.6) },
      uTail: { value: new THREE.Color(0.15, 0.3, 0.9) },
    };
    this.streaks = new THREE.Mesh(quad, new THREE.ShaderMaterial({
      uniforms: this.streakUniforms,
      vertexShader: STREAK_VERTEX,
      fragmentShader: STREAK_FRAGMENT,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    }));
    this.streaks.frustumCulled = false;
    this.group.add(this.streaks);

    // The tunnel of filaments, open at both ends, seen from inside
    const tube = new THREE.CylinderGeometry(TUNNEL_R, TUNNEL_R, TUNNEL_LEN, 48, 1, true);
    tube.rotateX(-Math.PI / 2);
    tube.translate(0, 0, -TUNNEL_LEN / 2 + BEHIND);
    this.tunnelUniforms = { uFlow: { value: 0 }, uIntensity: { value: 0 } };
    this.tunnel = new THREE.Mesh(tube, new THREE.ShaderMaterial({
      uniforms: this.tunnelUniforms,
      vertexShader: TUNNEL_VERTEX,
      fragmentShader: TUNNEL_FRAGMENT,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      side: THREE.BackSide,
    }));
    this.tunnel.frustumCulled = false;
    this.group.add(this.tunnel);

    // The glow at the vanishing point, where everything streams from
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.glow.position.set(0, 0, -SPAN * 0.9);
    this.glowColor = new THREE.Color(0.75, 0.85, 1.4);
    this.group.add(this.glow);

    // Screen: a faint blue shimmer at the edges while in the jump
    this.veil = document.createElement('div');
    this.veil.className = 'hyper-veil';
    document.body.append(this.veil);
  }

  // level: 0..1 how fast the jump runs (streaks, tunnel, glow)
  update(dt, level) {
    this.level += (level - this.level) * Math.min(1, dt * 6);
    const on = this.level > 0.002;
    this.group.visible = on;
    const veil = this.level * 0.4;
    this.veil.style.opacity = veil.toFixed(3);
    this.veil.classList.toggle('on', on);
    if (!on) return;
    const ship = this.game.ship;
    this.group.position.copy(ship.mesh.position);
    this.group.quaternion.copy(ship.mesh.quaternion);
    this.group.updateMatrixWorld();
    const k = this.level;
    // Streaks: racing past, ever longer
    const speed = 30 + k * k * 5200;
    this.flow += speed * dt;
    const u = this.streakUniforms;
    u.uFlow.value = this.flow;
    u.uLen.value = 3 + k * k * 520;
    u.uIntensity.value = k * 0.7;
    const cam = this.game.camera;
    cam.getWorldPosition(_cam);
    u.uCam.value.copy(_cam).applyMatrix4(_m.copy(this.group.matrixWorld).invert());
    this.tunnelUniforms.uFlow.value = this.flow;
    this.tunnelUniforms.uIntensity.value = Math.max(0, k - 0.15) * 0.3;
    this.glow.scale.setScalar(120 + k * 480);
    this.glow.material.color.copy(this.glowColor).multiplyScalar(k * 0.4);
  }
}
