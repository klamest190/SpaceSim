import * as THREE from 'three';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { PlanetBody } from './planets';
import { PLANET_DATA, MOON_DATA, SolarSystem, FILL_TINT, ZODIACAL_VERTEX, ZODIACAL_FRAGMENT } from './solarSystem';
import { createSkySphere, equatorialToGame } from './sky';
import { planetPosition, daysSinceJ2000, dateFromDays, AU as GAME_AU } from './ephemeris';
import { Plumes, PLUME_SETS } from './moons';
import { EyeAdaptation } from './exposure';
import { EnvProbe } from './envProbe';
import { displayName } from './names';
import { controls } from './controls';
import { spaceAudio } from './audio';
import { music } from './music';
import { units } from './units';
import { RealMaps } from './realMaps';
import { EARTH_AIR } from './trueAir';
import { EarthTerrain } from './earthTerrain';
import { EarthClouds } from './earthClouds';
import { EarthFlight } from './earthFlight';
import { EarthCity } from './earthCity';
import { EarthTour } from './earthTour';
import { RealSwarm } from './realSwarm';
import { StarMap } from './starMap';
import { EXTRA_BODIES, EXTRA_MOONS, BODY_ORDER } from './realBodies';
import { RealComets } from './realComets';
import { Lander } from './landing';
import { CAREER_ENABLED } from './modes';
import { assignGravity, groundRadius, OrbitView } from './realGravity';
import { hasMoonOrbit, moonAxisKm, moonPosition } from './moonOrbits';
import { ShipMass } from './shipMass';
import { PilotFeel } from './pilotFeel';
import { RealCrafts, CRAFT_FRAME_KM } from './realCraft';
import { OrbitPlanner } from './orbitPlanner';
import { SightScan } from './sightScan';
import { HyperJump } from './hyperJump';
import { RealStars, STAR_FADE, discTint } from './realStars';
import { SOL, ALL_SYSTEMS, companions, companionOffset, PC_KM, LY_KM } from './nearStars';

// The realistic mode: the career's own ship (cockpit, instruments, lasers, missiles, walking through it, all of it)
// in the real solar system, 1:1. No stations, no other ships, no pirates, no missions: the Sun, the eight planets and
// their great moons at their true sizes and true distances, where they stand today, turning at their true rates.
// No orbit lines or other drawn guides in space. Only the light is kept kind: the Sun stays a readable disc with a
// modest glow and never dazzles.
//
// How it fits together: the game (main.js, started with { real: true }) runs as always, but its own solar system is
// switched off and moved out of the way. The ship flies in the game's world as before, at its usual scale
// (1 unit = 10 m); every frame its movement there is added to its true position here, measured from the body it
// moves with. This module draws the true solar system first, from a camera that follows the game's camera, and the
// game draws the ship, the cockpit and its shots over it. The ship is lit by the true Sun and the nearest body.
// Long distances: X flies the ship to the target. Targets come from the star map (N), Pos1, or the sight: what the
// nose points at is scanned (sightScan.js) and becomes the target when the sight stays on it for a moment (or on R).
//
// The neighbour stars (nearStars.js) are targets too. One system is here at a time, its star at the origin: the
// solar system, or a foreign one whose stars are drawn by stand-in bodies (realStars.js). A jump to another star
// (startStarJump) is instant: the nose swings onto the star, the tunnel flares up for a moment and at its height the
// ship stands in the new system; the solar system's bodies then stay where they truly are, light years off and
// hidden, and the sky is drawn from where the eye now is.
//
// Started from the start screen with ?modus=real; the career's save is never read or written.

const KM = 100;                          // kilometres per unit here: Earth's radius is 63.7 units, an AU 1.5 million
const AU_KM = 149597870.7;
const TO_REAL = AU_KM / KM / GAME_AU;    // ephemeris.js works in the career's units (1 unit = 100.000 km)
const EARTH_MOON_MASS = 81.3006;         // Earth's mass over the Moon's: Earth sits off the barycentre by 1/82.3 of the way
// The giants' equatorial and polar radii (km): their spin of ten to seventeen hours flattens them, Saturn by a tenth
const GIANT_SHAPE = {
  Jupiter: [71492, 66854], Saturn: [60268, 54364], Uranus: [25559, 24973], Neptune: [24764, 24341],
};
const SKY_SCALE = 10000;                 // the star sphere pushed out past Neptune (its meshes are 1e5 units)
const DEG = Math.PI / 180;
const LOCAL_M = 10;                      // metres per unit of the ship's own world (as in the career)
const L2R = LOCAL_M / 1000 / KM;         // ship-world units -> units here
// The Sun's glare in the eye, kept to a third of the career's: a small bright disc with a soft halo, never a
// starburst over half the screen
const GLARE_KEEP = 0.3;
const GLOW_SPACE = 0.6;                  // the dazzle right round the disc: without haze a little tighter than on the ground
const ARRIVE_SUN_ANGLE = 40 * DEG;       // a flight ends this far round from the line to the Sun: a lit gibbous
const AIM_CONE = 10 * DEG;
const RECENTER = 20000;
// The jump (X): the nose swings onto the target and the ship leaps straight off, tearing away from where it was,
// and slows again on the way in (see startGoto)
const DEPART_FROM = 0.02;                // units (2 km): the first leap away from the start, from which it speeds up
const DEPART_SHARE = 0.3;                // share of the jump spent getting away; the rest goes into arriving
// The cruise drive: at true distances the ship's own 640 m/s would take a week to the Moon. Its movement counts for
// more the higher it is over the nearest surface: at full thrust it covers about a fifth of that height per second,
// so it crosses any gap in seconds and slows by itself on the way in; close to the ground it flies at its own speed.
const CRUISE_SHARE = 0.2;                // share of the height covered per second at the ship's full cruising speed
const CRUISE_REF = 64;                   // the ship's full speed in its own world (units/s, 640 m/s)
// True gravity (realGravity.js), when switched on. In a body's gravity field the ship falls freely: its engines
// then push only while W / S / Q / E / Shift are held, at a share of their full power (the career's 73 g would fling
// it out of any orbit in a second): about 5 g on the main engine, 9 g with the afterburner, more as the tank empties.
// Between the planets it falls round the Sun; hand flight there is slow going, X does the long ways.
const ORBIT_THRUST = 0.07;
const FALL_STEP = 0.01;                  // the ship's own integration step, times the local orbital time sqrt(r³/μ)
const MAX_FALL_STEPS = 5000;
const GROUND_FRICTION = 2;               // resting on the ground, sliding comes to rest within a second or two
// Bahn halten (B): the flight computer burns onto a circular orbit within a few seconds, or as long as it takes at 9 g
const HOLD_ACCEL = [0.0002, 0.0009];     // units/s² (20 to 90 m/s²: what a crew can bear)
const HOLD_TIME = 8;
// A jump between the stars: seconds for it (by the light years), and its three parts: tearing out of the system in
// log steps, the crossing at an even pace, slowing into the new system in log steps
const STAR_HOP = 1.4;                    // s: the whole flare of the tunnel on a jump to another star
const STAR_SWITCH = 0.45;                // share of it where the ship is suddenly there
const STAR_ROT_DAYS = 25;                // a foreign star turns about as slowly as the Sun

// Orientation and turning of the bodies (IAU): north pole on the sky (right ascension, declination, degrees),
// prime meridian at J2000 (w0, degrees) and the sidereal day in hours (negative: turns backwards). H: absolute
// magnitude, for how bright a body looks as a point of light. kind: how it is described.
const BODY_INFO = {
  Sun: { pole: [286.13, 63.87], w0: 84.176, rot: 609.12, kind: 'Stern (G2V)' },
  Mercury: { pole: [281.01, 61.42], w0: 329.548, rot: 1407.51, H: -0.6, kind: 'Gesteinsplanet' },
  Venus: { pole: [272.76, 67.16], w0: 160.2, rot: -5832.6, H: -4.47, kind: 'Gesteinsplanet' },
  Earth: { pole: [0, 90], w0: 190.147, rot: 23.9344696, H: -3.99, kind: 'Gesteinsplanet' },
  Mars: { pole: [317.68, 52.89], w0: 176.63, rot: 24.6229, H: -1.52, kind: 'Gesteinsplanet' },
  Jupiter: { pole: [268.06, 64.5], w0: 284.95, rot: 9.925, H: -9.4, kind: 'Gasriese' },
  Saturn: { pole: [40.59, 83.54], w0: 38.9, rot: 10.656, H: -8.88, kind: 'Gasriese' },
  Uranus: { pole: [257.31, -15.18], w0: 203.81, rot: -17.24, H: -7.19, kind: 'Eisriese' },
  Neptune: { pole: [299.36, 43.46], w0: 253.18, rot: 16.11, H: -6.87, kind: 'Eisriese' },
  Ceres: { pole: [291.421, 66.758], w0: 170.65, rot: 9.07417, H: 3.34, kind: 'Zwergplanet' },
  Vesta: { pole: [309.031, 42.235], w0: 285.39, rot: 5.342128, H: 3.25, kind: 'Protoplanet' },
  // Pluto turns once in 6,4 days, always the same face to Charon (lockedTo)
  Pluto: { pole: [132.993, -6.163], w0: 302.695, rot: -153.2935, H: -0.55, kind: 'Zwergplanet', lockedTo: 'Charon' },
  Halley: { w0: 0, rot: 52.8, kind: 'Komet' },
  Encke: { w0: 0, rot: 11.083, kind: 'Komet' },
};

// The moons: semi-major axis (km), orbital period (days) and brightness. Where they stand comes from moonOrbits.js
// (fitted to JPL's positions); Earth's Moon is computed apart.
const MOON_ORBITS = {
  Moon: { a: 384400, P: 27.321661, H: 0.21 },
  Io: { a: 421700, P: 1.769138, H: -1.68 },
  Europa: { a: 671034, P: 3.551181, H: -1.41 },
  Ganymede: { a: 1070412, P: 7.154553, H: -2.09 },
  Callisto: { a: 1882709, P: 16.689017, H: -1.05 },
  Titan: { a: 1221870, P: 15.945421, H: -1.28 },
  Enceladus: { a: 237948, P: 1.370218, H: 2.1 },
  Triton: { a: 354759, P: 5.876854, H: -1.24 },
  Phobos: { a: 9376, P: 0.31891, H: 11.8 },
  Deimos: { a: 23463, P: 1.26244, H: 12.89 },
  Mimas: { a: 185539, P: 0.942422, H: 3.3 },
  Tethys: { a: 294619, P: 1.887802, H: 0.6 },
  Dione: { a: 377396, P: 2.736915, H: 0.8 },
  Rhea: { a: 527108, P: 4.518212, H: 0.1 },
  Iapetus: { a: 3560820, P: 79.3215, H: 1.5 },
  Miranda: { a: 129390, P: 1.413479, H: 3.5 },
  Ariel: { a: 191020, P: 2.520379, H: 1.7 },
  Umbriel: { a: 266000, P: 4.144177, H: 2.1 },
  Titania: { a: 435910, P: 8.705872, H: 1.0 },
  Oberon: { a: 583520, P: 13.463239, H: 1.2 },
  Charon: { a: 19591, P: 6.387221, H: 1.0 },
};
const PLUTO_CHARON_MASS = 0.1218;        // Charon's mass over Pluto's: their common centre lies outside Pluto

// Sunlight on the bodies with distance from the Sun. Truly it falls with the square of the distance (Neptune gets a
// nine-hundredth of Earth's); the eye adapts to a good part of that, so the drawn light falls with the square root:
// Jupiter at 44 %, Neptune at 18 % of Earth's, Mercury a little brighter, never dazzling
// A small body's outline: the sphere pushed in and out by a few overlapping swells (its own copy of the geometry)
function lumpyGeometry(sphere, amount, seed) {
  const geo = sphere.clone();
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const lobes = [];
  for (let i = 0; i < 7; i++) {
    const a = seed * 12.9898 + i * 78.233;
    const r = (k) => { const x = Math.sin(a + k * 37.719) * 43758.5453; return x - Math.floor(x); };
    lobes.push({ dir: new THREE.Vector3(r(1) - 0.5, r(2) - 0.5, r(3) - 0.5).normalize(), w: (r(4) - 0.4) * (i < 3 ? 1 : 0.5), sharp: 2 + r(5) * 6 });
  }
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let k = 1;
    lobes.forEach((l) => { k += amount * l.w * Math.pow(Math.max(0, v.dot(l.dir)), l.sharp); });
    v.multiplyScalar(Math.max(0.55, k));
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeBoundingSphere();
  return geo;
}

function sunlightAt(au) {
  return THREE.MathUtils.clamp(1 / Math.sqrt(Math.max(au, 1e-3)), 0.14, 1.3);
}

// Time lapse steps: simulated seconds per real second. Real time by default, at most a day per second
const RATES = [
  [0, 'angehalten'], [1, 'Echtzeit'], [10, '10-fach'], [60, '1 min/s'], [600, '10 min/s'], [3600, '1 h/s'],
  [86400, '1 Tag/s'],
];
const REALTIME = 1;
const RATE_HOUR = 5;
const RATE_AIR = 2;                      // falling through the air: ten times real time at most

// Planets and moons as points of light while their disc is smaller than a pixel or two
const POINT_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aColor;
attribute float aSize;
uniform float uPx;
varying vec3 vCol;
varying float vSize;
void main() {
  vCol = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPx;
  vSize = gl_PointSize;
  #include <logdepthbuf_vertex>
}
`;
const POINT_FRAGMENT = /* glsl */ `
#include <logdepthbuf_pars_fragment>
varying vec3 vCol;
varying float vSize;
void main() {
  #include <logdepthbuf_fragment>
  if (vSize < 0.5 || dot(vCol, vCol) < 1e-8) discard;
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  float a = mix(1.0, exp(-r2 * 2.5), smoothstep(2.0, 4.5, vSize));
  gl_FragColor = vec4(vCol * a, 1.0);
}
`;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _Y = new THREE.Vector3(0, 1, 0);
const _up = new THREE.Vector3();
const _c = new THREE.Color();
const _c2 = new THREE.Color();

// A rotation whose x axis is X and whose y axis is Y (both unit, at right angles)
function basisQuat(X, Y, out = new THREE.Quaternion()) {
  const Z = _w.crossVectors(X, Y).normalize();
  return out.setFromRotationMatrix(_m.makeBasis(X, Y, Z));
}

// Ecliptic longitude / latitude (radians) and distance to game axes, as ephemeris.js maps them
function eclipticToGame(lon, lat, r, out) {
  const x = r * Math.cos(lat) * Math.cos(lon);
  const y = r * Math.cos(lat) * Math.sin(lon);
  const z = r * Math.sin(lat);
  return out.set(x, z, -y);
}

// The Moon seen from Earth's centre (low-precision lunar theory of the Astronomical Almanac, good to a few tenths
// of a degree): its phase, its height above the ecliptic and its distance all come out right. Units of this mode.
function moonGeocentric(days, out) {
  const T = days / 36525;
  const s = (a, b) => Math.sin((a + b * T) * DEG);
  const c = (a, b) => Math.cos((a + b * T) * DEG);
  const lon = 218.32 + 481267.881 * T + 6.29 * s(135.0, 477198.87) - 1.27 * s(259.3, -413335.36)
    + 0.66 * s(235.7, 890534.22) + 0.21 * s(269.9, 954397.74) - 0.19 * s(357.5, 35999.05) - 0.11 * s(186.5, 966404.03);
  const lat = 5.13 * s(93.3, 483202.02) + 0.28 * s(228.2, 960400.89) - 0.28 * s(318.3, 6003.15) - 0.17 * s(217.6, -407332.21);
  const par = 0.9508 + 0.0518 * c(135.0, 477198.87) + 0.0095 * c(259.3, -413335.36) + 0.0078 * c(235.7, 890534.22)
    + 0.0028 * c(269.9, 954397.74);
  const r = 6378.14 / Math.sin(par * DEG) / KM;
  return eclipticToGame(lon * DEG, lat * DEG, r, out);
}

// The Moon's orbit plane on a date: 5.145° to the ecliptic, its node sliding backwards once in 18.6 years
function moonOrbitPole(days, out) {
  const node = (125.04452 - 0.0529538083 * days) * DEG;
  const i = 5.145 * DEG;
  return out.set(Math.sin(i) * Math.sin(node), Math.cos(i), Math.sin(i) * Math.cos(node));
}

function fmtSecondsShort(s) {
  if (s < 120) return `${Math.max(0, Math.round(s))} s`;
  if (s < 7200) return `${Math.round(s / 60)} min`;
  if (s < 2 * 86400) return `${fmtNum(s / 3600, 1)} h`;
  return `${fmtNum(s / 86400, 1)} Tagen`;
}

function fmtNum(n, digits = 0) {
  return n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// A distance in km, readable at every scale
function fmtDist(km) {
  if (km > 0.05 * LY_KM) return `${fmtNum(km / LY_KM, 2)} Lj`;
  if (km < 10) return `${fmtNum(km * 1000)} m`;
  if (km < 1e6) return `${fmtNum(km)} km`;
  if (km < 0.05 * AU_KM) return `${fmtNum(km / 1e6, 2)} Mio. km`;
  return `${fmtNum(km / AU_KM, km < 10 * AU_KM ? 3 : 2)} AE`;
}

export class RealSim {
  constructor(game) {
    this.game = game;
    this.renderer = game.renderer;
    // What the shared helpers (eye adaptation, glare, sky, environment probe) expect of "the game" and of "the
    // solar system": this object is both, for the true solar system
    this.solarSystem = this;
    this.surface = null;
    this.simRunning = false;
    this.sunVisibility = 1;
    this.sunPower = game.solarSystem.sunLight.intensity;

    this.days = daysSinceJ2000();
    this.rateIndex = REALTIME;
    this.offset = new THREE.Vector3();   // the ship's true position relative to the body it moves with (JS doubles)
    this.shipPos = new THREE.Vector3();  // and in this mode's coordinates (the Sun at the origin)
    this.lastLocal = new THREE.Vector3();
    this.toSun = new THREE.Vector3(1, 0, 0);
    this.frame = null;
    this.target = null;
    this.goto = null;
    this.showLabels = true;
    this.time = 0;
    this.driveMult = 1;
    // True gravity: on or off (pause menu), the ship's velocity relative to its frame body (units per second), a
    // pending "settle into a circular orbit" (after X, lifting off the Moon, switching gravity on) and B's burn
    this.gravityOn = game.settings.gravity !== 'off';
    this.vel = new THREE.Vector3();
    this.frameShift = new THREE.Vector3();
    this.settleOrbit = false;
    this.holdBurn = null;
    this.grounded = false;
    this.wasLanding = false;
    this.localVel = new THREE.Vector3();
    this.felt = new THREE.Vector3();     // the acceleration the crew feels (m/s²): all but gravity
    this.mass = new ShipMass(game);
    this.feel = new PilotFeel(game);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.002, 2e10);
    this.buildSky();
    this.buildBodies();
    // The system the ship is in (the solar system to begin with); the Sun's bodies kept apart for when it is not
    this.system = SOL;
    this.away = false;
    this.solPlanets = this.planets;
    this.solSun = this.sun;
    this.solShift = new THREE.Vector3();
    this.obsPc = new THREE.Vector3();
    this.lum = 1;
    this.starBodies = [this.stars.makeBody(901), this.stars.makeBody(902)];
    this.buildPoints();
    this.orbitView = new OrbitView(this, KM);
    // Orbit planning: manoeuvre nodes and the flight to the Moon (the star map's page BAHN)
    this.planner = new OrbitPlanner(this, KM);
    this.comets = new RealComets(this, this.planets.filter((p) => p.comet), { km: KM, toReal: TO_REAL });
    // The true faces of the bodies (spacecraft maps), loaded in the background
    this.maps = new RealMaps(this);
    // Earth from close by: clouds one can fly through, and the true ground
    this.clouds = new EarthClouds(this);
    this.terrain = new EarthTerrain(this, { l2r: L2R });
    this.city = new EarthCity(this, { l2r: L2R });
    this.flight = new EarthFlight(this, { l2r: L2R, realtime: REALTIME, rateAir: RATE_AIR });
    // J: sights, cities and landscapes to fly to
    this.tour = new EarthTour(this);
    this.envProbe = new EnvProbe(this.renderer, this, this.sunPower);
    this.eyes = new EyeAdaptation(this);
    this.buildHud();
    this.starBodies.forEach((p) => this.markerShow.set(p.proxy, false));
    this.scan = new SightScan(this, { fmtDist }, KM);
    this.hyper = new HyperJump(game);
    this.bindKeys();
    this.updateBodies();
    assignGravity(this.planets, this.sun, KM);
    // The star map on N takes the place of the career's nav computer
    // The real spacecraft: ISS, Tiangong, Hubble, James Webb, GPS and the geostationary ring
    this.crafts = new RealCrafts(this, { km: KM, l2r: L2R });
    this.crafts.update();
    // Starlink, OneWeb and Kuiper: thousands of points of light in low orbit
    this.swarm = new RealSwarm(this, { km: KM });
    this.starMap = new StarMap(this, { km: KM, toReal: TO_REAL });
    this.lander = new Lander(this, { km: KM, l2r: L2R });
    this.stars.placeTargets(this.system);
    this.sunColor0 = game.solarSystem.sunLight.color.clone();
    game.ui.navMap = this.starMap;
    document.body.classList.add('real-mode');
  }

  // ----- setup ---------------------------------------------------------------------------------

  buildSky() {
    // The same real sky as in the career (its baked map reused): Milky Way, every naked-eye star where it is, the
    // zodiacal light
    this.skyGroup = new THREE.Group();
    this.scene.add(this.skyGroup);
    const skySphere = createSkySphere(this.renderer, this.game.solarSystem.skyTexture);
    this.skyTexture = skySphere.material.uniforms.uSky.value;
    this.skyGroup.add(skySphere);
    this.createStarfield();
    // The catalogue's stars as seen from wherever the eye is (realStars.js) in place of the fixed ones
    this.stars = new RealStars(this, { km: KM, l2r: L2R });
    const fixed = this.skyGroup.children.find((o) => o.isPoints);
    if (fixed) this.skyGroup.remove(fixed);
    this.skyGroup.add(this.stars.points);
    this.createGalaxies();
    this.zodiacal = new THREE.Mesh(
      new THREE.SphereGeometry(100000, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: { uSunDir: { value: new THREE.Vector3(1, 0, 0) }, uGain: { value: 1 }, uDust: { value: 1 } },
        vertexShader: ZODIACAL_VERTEX,
        fragmentShader: ZODIACAL_FRAGMENT,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.zodiacal.renderOrder = -6;
    this.zodiacal.frustumCulled = false;
    this.skyGroup.add(this.zodiacal);
    this.skyGroup.scale.setScalar(SKY_SCALE);
    this.skyAdapt = 1;
    this.skyThrough = 1;
  }

  buildBodies() {
    this.planets = [];
    const career = this.game.solarSystem.planets;
    const add = (src, seed, parent) => {
      const shape = GIANT_SHAPE[src.name];
      const data = { ...src, radius: (shape ? shape[0] : src.realRadius) / KM };
      if (shape) data.realRadius = shape[0];
      if (src.name === 'Earth') data.atmosphere = EARTH_AIR;
      // The career's body of the same name lends its baked maps: drawn here at its true size
      const twin = career.find((p) => p.name === (src.twin || src.name));
      const body = new PlanetBody(this.renderer, data, seed, twin ? twin.body : null);
      this.scene.add(body.group);
      if (shape) body.setOblate(shape[1] / shape[0]);
      const info = BODY_INFO[src.name] || {};
      const p = {
        name: src.name,
        data,
        body,
        group: body.group,
        mesh: body.mesh,
        radius: data.radius,
        parent: parent || null,
        info,
        orbit: MOON_ORBITS[src.name] || null,
        plane: new THREE.Quaternion(),
        H: info.H ?? (MOON_ORBITS[src.name] ? MOON_ORBITS[src.name].H : 0),
        comet: src.comet || null,
        baseLight: body.uniforms.uLight.value,
        baseSunE: body.uniforms.uSunE.value,
        // Never closer than this: a lumpy body's longest semi-axis
        reach: (src.axes ? Math.max(...src.axes) : src.realRadius) / KM,
      };
      // A lumpy body: its three axes (towards the planet, along the pole, across)
      if (src.axes) body.mesh.scale.set(src.axes[0] / KM, src.axes[1] / KM, src.axes[2] / KM);
      if (src.lumpy) body.mesh.geometry = lumpyGeometry(body.mesh.geometry, src.lumpy, seed);
      // Stand-in for the game's targeting and instruments: the same body, placed in the ship's own world
      p.proxy = { name: src.name, data, body, group: new THREE.Object3D(), radius: data.radius / L2R, parent: null, real: p };
      if (info.pole) {
        // True axis: the pole where it points on the sky, the prime meridian measured from the equator's node
        const pole = equatorialToGame(info.pole[0], info.pole[1]);
        const node = equatorialToGame(info.pole[0] + 90, 0);
        basisQuat(node, pole, body.tilt.quaternion);
      }
      this.planets.push(p);
      if (parent) (parent.moons = parent.moons || []).push(p);
      return p;
    };
    PLANET_DATA.forEach((d, i) => add(d, i * 17.0));
    EXTRA_BODIES.forEach((d, i) => add(d, 200 + i * 13.0));
    [...MOON_DATA, ...EXTRA_MOONS].forEach((d, k) => add(d, 300 + k * 23.0, this.planets.find((p) => p.name === d.parent)));
    this.planets.forEach((p) => { if (p.parent) p.proxy.parent = p.parent.proxy; });
    this.sun = this.planets[0];
    this.earth = this.planets.find((p) => p.name === 'Earth');
    this.moon = this.planets.find((p) => p.name === 'Moon');
    this.pluto = this.planets.find((p) => p.name === 'Pluto');
    this.charon = this.planets.find((p) => p.name === 'Charon');

    this.planets.forEach((m) => {
      if (m.parent && hasMoonOrbit(m.name)) m.orbit.a = moonAxisKm(m.name);
    });

    // Who can eclipse whom, as in the career: moons darken their planet, the planet and sister moons a moon
    this.planets.forEach((p) => {
      if (p === this.sun) return;
      const big = (list) => list.slice().sort((a, b) => b.radius - a.radius);
      p.casters = p.parent ? [p.parent, ...big(p.parent.moons.filter((m) => m !== p))] : big(p.moons || []);
    });

    this.plumes = [];
    this.planets.forEach((p) => {
      if (PLUME_SETS[p.name]) this.plumes.push({ moon: p, plumes: new Plumes(p.body, PLUME_SETS[p.name]) });
    });
  }

  buildPoints() {
    const n = this.planets.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1));
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: { uPx: { value: this.renderer.getPixelRatio() } },
      vertexShader: POINT_VERTEX,
      fragmentShader: POINT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.scene.add(this.points);
  }

  // Into the game: its own world off, this one drawn behind the ship, the flight started over Earth
  start() {
    const g = this.game;
    g.real = this;
    this.hideCareerWorld();
    units.kmPerUnit = LOCAL_M / 1000;
    units.kmsPerUnit = LOCAL_M / 1000;

    // The true solar system first, then the game's scene (ship, cockpit, shots) over it with fresh depth
    this.pass = new RenderPass(this.scene, this.camera);
    // (with a depth picture, so the clouds know what stands before them)
    [g.composer.renderTarget1, g.composer.renderTarget2].forEach((rt) => {
      rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height, THREE.FloatType);
      rt.dispose();
    });
    g.composer.insertPass(this.pass, 0);
    g.composer.insertPass(this.clouds, 1);
    g.renderPass.clear = false;
    g.renderPass.clearDepth = true;

    // Reflections on the hull from the true surroundings; the Sun from where it really is
    g.scene.environment = this.envProbe.texture;
    const ss = g.solarSystem;
    ss.sunDirFrom = (pos, out = new THREE.Vector3()) => out.copy(this.toSun);
    // At another star: the distance from the Sun that gives the same light (and heat on the hull)
    ss.sunDistanceAU = () => this.shipPos.length() * KM / AU_KM / Math.sqrt(this.lum);

    // A fresh ship, full racks; nothing of the career is loaded or saved
    const ship = g.ship;
    ship.fuel = ship.maxFuel;
    ship.missiles = ship.maxMissiles;
    ship.flares = ship.maxFlares;
    ship.fullRepair();

    const ui = g.ui;
    ui.startScreen.classList.add('hidden');
    ui.hud.classList.remove('hidden');
    spaceAudio.init();
    spaceAudio.setMute(g.settings.sound === false);
    // Browsers start sound only after a click
    const wake = () => { if (spaceAudio.ctx && spaceAudio.ctx.state === 'suspended') spaceAudio.ctx.resume(); };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    this.placeStart();
    g.simRunning = true;
    controls.start(document.getElementById('space-canvas'));
    music.start();
    ui.updateHUDStats();
    // The HUD's name markers: the true bodies instead of the career's
    ui.passiveMarkers.forEach((pm) => pm.element.remove());
    ui.passiveMarkers = [];
    this.orderedBodies().forEach((p) => ui.createMarkerElement(p.proxy, 'planet'));
    this.starBodies.forEach((p) => ui.createMarkerElement(p.proxy, 'planet'));

    // The pause menu: "Neues Spiel" starts the realistic mode afresh (ship at the start, the clock at now, nothing
    // landed); it asks once, since where you are is lost. No career difficulty picker from here.
    const oldBtn = document.getElementById('new-game-btn');
    if (oldBtn) {
      const newGame = oldBtn.cloneNode(true);   // without the career's listener
      oldBtn.replaceWith(newGame);
      newGame.classList.remove('hidden');
      let armed = null;
      newGame.addEventListener('click', () => {
        if (armed) {
          window.location.href = `${window.location.pathname}?modus=real`;
          return;
        }
        newGame.textContent = 'Wirklich neu starten?';
        newGame.classList.add('danger');
        armed = setTimeout(() => {
          armed = null;
          newGame.textContent = 'Neues Spiel';
          newGame.classList.remove('danger');
        }, 4000);
      });
    }
    // The pause menu's gravity switch (only in this mode)
    const gravSel = document.getElementById('set-gravity');
    if (gravSel) {
      gravSel.closest('.setting').style.display = '';
      gravSel.value = this.gravityOn ? 'real' : 'off';
      gravSel.addEventListener('change', () => {
        g.settings.gravity = gravSel.value;
        g.applySettings();
        this.setGravity(gravSel.value === 'real');
      });
    }
    // Whose pictures and heights the Earth from close by is made of
    const body = document.querySelector('#pause-screen .pause-body');
    if (body) {
      const credit = document.createElement('p');
      credit.className = 'pause-hint dim';
      credit.innerHTML = 'Erde: <a style="color:inherit" href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless – https://s2maps.eu</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 &amp; 2017), <a style="color:inherit" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, Farben angepasst · Höhen: Terrain Tiles (Mapzen, AWS Open Data) · Gebäude und Straßen: <a style="color:inherit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap-Mitwirkende</a>, <a style="color:inherit" href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, © OpenMapTiles';
      body.after(credit);
    }
    const actions = document.querySelector('#pause-screen .pause-actions');
    if (actions && CAREER_ENABLED) {
      const back = document.createElement('button');
      back.className = 'metal-btn';
      back.textContent = 'Zur Karriere';
      back.addEventListener('click', () => { window.location.href = window.location.pathname; });
      actions.insertBefore(back, actions.firstChild);
    }
  }

  // The career's planets, stations, rocks, comets and sky: hidden and far out of reach of the ship's gravity,
  // collisions and sensors (its update is not run in this mode, so they stay there)
  hideCareerWorld() {
    const ss = this.game.solarSystem;
    ss.skyGroup.visible = false;
    ss.planets.forEach((p, i) => {
      p.group.visible = false;
      p.group.position.set(4e9, 4e9 + i * 1e8, 0);
      p.currentPos.copy(p.group.position);
      p.velocity = new THREE.Vector3();
    });
    ss.stations.forEach((st) => {
      st.mesh.visible = false;
      st.hidden = true;
      st.mesh.position.set(-4e9, 4e9, 0);
      if (st.velocity) st.velocity.set(0, 0, 0);
    });
    // the career's faint belt dust (drawn on top of a planet's sky otherwise)
    if (ss.beltDust) ss.beltDust.visible = false;
    if (ss.asteroidGroup) {
      ss.asteroidGroup.visible = false;
      ss.asteroidGroup.position.set(0, -4e9, 0);
    }
    if (ss.comets) {
      ss.comets.list.forEach((c) => {
        [c.mesh, c.glow, c.ion, c.dust].forEach((o) => { if (o) o.visible = false; });
        c.mesh.position.set(0, 4e9, -4e9);
      });
    }
  }

  // The ship at rest at the height of the geostationary ring over Earth's day side, nose on Earth
  placeStart() {
    const g = this.game;
    const ship = g.ship;
    this.goto = null;
    ship.realCruise = false;
    const toSun = _v.copy(this.earth.group.position).negate().normalize();
    const dir = toSun.clone().applyAxisAngle(_Y, 70 * DEG).addScaledVector(_Y, 0.25).normalize();
    this.frame = this.earth;
    this.offset.copy(dir).multiplyScalar(42164 / KM);
    this.shipPos.copy(this.earth.group.position).add(this.offset);
    ship.position.set(0, 0, 0);
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.quaternion.setFromRotationMatrix(_m.lookAt(this.shipPos, this.earth.group.position, _Y));
    ship.mesh.position.copy(ship.position);
    ship.mesh.quaternion.copy(ship.quaternion);
    this.lastLocal.copy(ship.position);
    // With true gravity the ship starts on a circular orbit at this height: one lap a day
    this.vel.set(0, 0, 0);
    this.holdBurn = null;
    this.settleOrbit = this.gravityOn;
    this.updateProxies();
    this.selectTarget(this.earth, false);
  }

  // ----- where everything is -------------------------------------------------------------------

  updateBodies() {
    const days = this.days;
    const wall = this.time;
    this.placeBodies(days);
    this.turnBodies(days, wall);
    if (this.away) this.placeStars(days, wall);
  }

  // A foreign system: its primary at the origin, a companion where its orbit has it on the date, both turning
  placeStars(days, wall) {
    const sys = this.system;
    this.planets.forEach((p, i) => {
      if (i > 0) companionOffset(sys, p.star, days, p.group.position).multiplyScalar(AU_KM / KM);
      p.body.uniforms.uTime.value = wall;
      p.body.mesh.rotation.y = ((days / STAR_ROT_DAYS) % 1) * Math.PI * 2;
    });
  }

  // How fast body a moves relative to body b right now (units per second), from where both stand a little before
  // and a little after
  bodyVelocity(a, b, out = new THREE.Vector3()) {
    const h = 30;
    this.placeBodies(this.days + h / 86400);
    out.copy(a.group.position).sub(b.group.position);
    this.placeBodies(this.days - h / 86400);
    out.sub(_w.copy(a.group.position).sub(b.group.position)).divideScalar(2 * h);
    this.placeBodies(this.days);
    return out;
  }

  // Where every body stands on a date
  placeBodies(days) {
    const sun = this.solSun || this.sun;
    const sol = this.solPlanets || this.planets;
    sol.forEach((p) => {
      if (p === sun || p.parent) return;
      planetPosition(p.name, days, p.group.position).multiplyScalar(TO_REAL);
    });
    // Earth and Moon: the ephemeris gives their common centre of mass; Earth sits 4.700 km off it, opposite the Moon
    const moonOff = moonGeocentric(days, _v);
    this.earth.group.position.addScaledVector(moonOff, -1 / (EARTH_MOON_MASS + 1));
    this.moon.group.position.copy(this.earth.group.position).add(moonOff);
    const pole = moonOrbitPole(days, new THREE.Vector3());
    const node = new THREE.Vector3(0, 1, 0).cross(pole).normalize();
    basisQuat(node, pole, this.moon.plane);

    sol.forEach((m) => {
      if (!m.parent || m === this.moon) return;
      moonPosition(m.name, days, _v, m.plane).multiplyScalar(1 / KM);
      m.group.position.copy(m.parent.group.position).add(_v);
    });
    // The ephemeris gives the centre of the Pluto-Charon pair: Pluto sits 2.100 km off it, towards Charon's far side
    _v.copy(this.charon.group.position).sub(this.pluto.group.position).multiplyScalar(PLUTO_CHARON_MASS / (1 + PLUTO_CHARON_MASS));
    this.pluto.group.position.sub(_v);
    this.charon.group.position.sub(_v);
    // In another system the solar system stays where it truly is, light years off
    if (this.solShift && this.away) sol.forEach((p) => { if (p !== sun) p.group.position.add(this.solShift); });
    sun.group.position.copy(this.away ? this.solShift : _v.set(0, 0, 0));
  }

  // Turning: planets by their sidereal day from the prime meridian, moons keep one face to their planet
  turnBodies(days, wall) {
    (this.solPlanets || this.planets).forEach((p) => {
      const body = p.body;
      body.uniforms.uTime.value = wall;
      if (p.parent) {
        body.tilt.quaternion.copy(p.plane);
        _v.copy(p.group.position).sub(p.parent.group.position).applyQuaternion(_q.copy(p.plane).invert());
        body.mesh.rotation.y = Math.atan2(-_v.z, _v.x) + Math.PI;
        return;
      }
      const info = p.info;
      if (info.lockedTo) {
        // Its prime meridian on the companion, which it always faces
        const other = p === this.pluto ? this.charon : null;
        _v.copy(other.group.position).sub(p.group.position).applyQuaternion(_q.copy(body.tilt.quaternion).invert());
        body.mesh.rotation.y = Math.atan2(-_v.z, _v.x);
        return;
      }
      const W = (info.w0 + (360 * 24 * days) / info.rot) % 360;
      body.mesh.rotation.y = W * DEG;
      if (body.clouds) {
        // The clouds are a real satellite picture, so they stay roughly where they were seen (clear over the
        // deserts, thick in the storm belts) and only sway a few degrees east and west over the days
        body.clouds.rotation.y = body.mesh.rotation.y + 0.07 * Math.sin((days * 2 * Math.PI) / 9.3);
        body.uniforms.uCloudShift.value = body.mesh.rotation.y - body.clouds.rotation.y;
      }
    });
  }

  // The bodies in the ship's world, for the game's target display, reticle and aiming
  updateProxies() {
    const local = this.game.ship.position;
    this.planets.forEach((p) => {
      p.proxy.group.position.copy(p.group.position).sub(this.shipPos).divideScalar(L2R).add(local);
    });
    this.stars.targets.forEach((t) => {
      if (t.away) t.proxy.group.position.copy(t.group.position).sub(this.shipPos).divideScalar(L2R).add(local);
    });
  }

  // ----- the systems -----------------------------------------------------------------------------

  // Into another system: its star becomes the origin. The ship keeps its true place (shifted with the origin);
  // the solar system's bodies or the foreign stars' stand-ins come and go.
  switchSystem(sys) {
    const old = this.system;
    if (sys === old) return;
    const shift = _v.copy(sys.pos).sub(old.pos).multiplyScalar(PC_KM / KM);
    this.shipPos.sub(shift);
    this.system = sys;
    this.away = sys !== SOL;
    const [A, B] = this.starBodies;
    if (this.away) {
      this.solShift.copy(SOL.pos).sub(sys.pos).multiplyScalar(PC_KM / KM);
      this.stars.dress(A, sys, sys.stars[0]);
      const list = [A];
      const comp = companions(sys)[0];
      if (comp) {
        this.stars.dress(B, sys, comp);
        list.push(B);
      }
      this.planets = list;
      this.sun = A;
      this.lum = sys.stars[0].L;
    } else {
      this.solShift.set(0, 0, 0);
      this.planets = this.solPlanets;
      this.sun = this.solSun;
      this.lum = 1;
    }
    const here = new Set(this.planets);
    this.solPlanets.forEach((p) => {
      p.group.visible = !this.away;
      if (this.away) this.markerShow.set(p.proxy, false);
    });
    this.crafts.list.forEach((c) => { if (this.away) this.markerShow.set(c.proxy, false); });
    this.starBodies.forEach((p) => {
      p.group.visible = here.has(p);
      if (!here.has(p)) this.markerShow.set(p.proxy, false);
      const pm = this.game.ui.passiveMarkers.find((m) => m.object === p.proxy);
      if (pm) pm.element.querySelector('.marker-label').innerText = displayName(p.name).toUpperCase();
    });
    this.zodiacal.visible = !this.away;
    this.stars.placeTargets(sys);
    // The way home under the target display: Earth, or from another star the Sun
    const home = document.getElementById('btn-home-target');
    if (home) {
      home.title = this.away ? 'Sonne als Ziel [Pos1]' : 'Erde als Ziel [Pos1]';
      const word = home.querySelector('.vdu-long');
      if (word) word.textContent = this.away ? 'SONNE ' : 'ERDE ';
    }
    this.frame = this.sun;
    this.offset.copy(this.shipPos);
    this.vel.set(0, 0, 0);
    this.holdBurn = null;
    this.updateBodies();
    if (this.starMap.isOpen) this.starMap.draw();
  }

  // Flown there by hand (the cruise drive covers light years too): once the eye is nearer another star than this
  // one, that system takes over
  checkSystem() {
    const here = this.obsPc.distanceTo(this.system.pos);
    if (here < 0.05) return;
    let best = this.system;
    let bestD = here * 0.8;
    ALL_SYSTEMS.forEach((sys) => {
      const d = this.obsPc.distanceTo(sys.pos);
      if (d < bestD) { best = sys; bestD = d; }
    });
    if (best === this.system) return;
    this.switchSystem(best);
    this.game.hud.toast(best === SOL ? 'Zurück im Sonnensystem' : `Im System ${best.name}`, 'info');
  }

  // Pos1: Earth, or from another system the Sun (the way home)
  targetHome() {
    if (this.away) this.selectTarget(this.stars.targetOf(SOL));
    else this.selectByName('Earth');
  }

  setFrame(body) {
    if (this.frame === body) return;
    this.frame = body;
    this.offset.copy(this.shipPos).sub(body.group.position);
  }

  // The body the ship moves with: the one whose neighbourhood it is in (a moon before its planet), else the Sun
  pickFrame() {
    if (this.gravityOn) {
      this.pickGravityFrame();
      return;
    }
    // Close to a spacecraft the ship moves with it (it is what the ship flies relative to)
    const craft = this.crafts.nearest(CRAFT_FRAME_KM * (this.frame && this.frame.isCraft ? 1.1 : 1));
    if (craft) {
      this.setFrame(craft.craft);
      return;
    }
    let best = this.sun;
    let bestScore = Infinity;
    this.planets.forEach((p) => {
      if (p === this.sun) return;
      const d = p.group.position.distanceTo(this.shipPos) / p.radius;
      // A planet's reach scales with its size; stay with the current body a little longer (no flicker at the edge)
      const reach = (p.parent ? 120 : 400) * (p === this.frame ? 1.15 : 1);
      if (d < reach && d < bestScore) {
        best = p;
        bestScore = d;
      }
    });
    this.setFrame(best);
  }

  // With true gravity: the body whose pull governs here, the innermost sphere of influence the ship is in (a moon's
  // inside its planet's); out between the planets the Sun. Crossing from one into another keeps the ship's true motion:
  // its velocity is carried over into the new body's terms. (At another star nothing pulls: there the drive flies.)
  pickGravityFrame() {
    let best = this.sun;
    let bestSoi = Infinity;
    this.planets.forEach((p) => {
      if (p === this.sun) return;
      const reach = p.soi * (p === this.frame ? 1.02 : 1);
      if (p.soi < bestSoi && p.group.position.distanceTo(this.shipPos) < reach) {
        best = p;
        bestSoi = p.soi;
      }
    });
    // Out of every field (James Webb at L2): beside a spacecraft the ship moves with it, without a pull
    if (best === this.sun) {
      const craft = this.crafts.nearest(CRAFT_FRAME_KM * (this.frame && this.frame.isCraft ? 1.1 : 1));
      if (craft) best = craft.craft;
    }
    if (best === this.frame) return;
    const old = this.frame;
    if (best.isCraft || !old) {
      this.vel.set(0, 0, 0);
    } else if (old.isCraft) {
      // Moving with a spacecraft: its own velocity over Earth carries over
      this.vel.copy(old.vel);
      if (best !== this.earth) this.vel.add(this.bodyVelocity(this.earth, best, this.frameShift));
    } else {
      this.vel.add(this.bodyVelocity(old, best, this.frameShift));
    }
    // Into a field at a day per second the ship would be through it before anyone looked
    if (this.rateIndex > RATE_HOUR) this.rateIndex = RATE_HOUR;
    this.holdBurn = null;
    this.setFrame(best);
    if (!old || this.settleOrbit || old.isCraft || best.isCraft) return;
    const name = displayName(best === this.sun ? old.name : best.name);
    this.game.hud.toast(best === this.sun ? this.sun.mu > 0 ? `Schwerefeld von ${name} verlassen · auf Bahn um die Sonne` : `Schwerefeld von ${name} verlassen · Marschantrieb` : `Im Schwerefeld von ${name}`, 'info');
  }

  // True gravity acts on the ship right now: switched on, in a body's field, flying by itself
  gravityLive() {
    return this.gravityOn && !this.goto && !this.tour.active && !this.lander.active && !this.flight.inAir && !!this.frame && this.frame.mu > 0;
  }

  setGravity(on) {
    if (this.gravityOn === on) return;
    this.gravityOn = on;
    this.vel.set(0, 0, 0);
    this.holdBurn = null;
    this.settleOrbit = on;
    this.game.hud.toast(on ? 'Schwerkraft echt: das Schiff zieht seine Bahn · [B] Bahn halten' : 'Schwerkraft aus: das Schiff bleibt, wo es ist', 'info');
  }

  // Free fall around the frame body for dt seconds (velocity Verlet in steps of a hundredth of the local orbital
  // time, so orbits stay closed at every time lapse); the ground stops the fall
  fall(dt) {
    const p = this.frame;
    const mu = p.mu;
    const floor = groundRadius(p);
    const o = this.offset;
    const v = this.vel;
    this.grounded = false;
    let left = dt;
    for (let i = 0; i < MAX_FALL_STEPS && left > 1e-9; i++) {
      const r = o.length();
      const h = Math.min(left, FALL_STEP * Math.sqrt((r * r * r) / mu));
      v.addScaledVector(o, (-mu / (r * r * r)) * h * 0.5);
      o.addScaledVector(v, h);
      const r2 = o.length();
      v.addScaledVector(o, (-mu / (r2 * r2 * r2)) * h * 0.5);
      if (r2 < floor) this.touchGround(floor, h);
      left -= h;
    }
  }

  // On the ground: held at the limit, the speed into the ground gone, sliding along it coming to rest. Not while the
  // engines or B's burn push the ship, and not near orbital speed: then the ship skims the ground on its orbit.
  touchGround(floor, dt) {
    const o = this.offset;
    o.multiplyScalar(floor / o.length());
    const n = _w.copy(o).normalize();
    const up = this.vel.dot(n);
    if (up < 0) this.vel.addScaledVector(n, -up);
    const skim = this.vel.lengthSq() > 0.8 * (this.frame.mu / floor);
    if (!this.pushing && !this.holdBurn && !skim) {
      const keep = Math.exp(-GROUND_FRICTION * dt);
      const out = Math.max(0, up);
      this.vel.addScaledVector(n, -out).multiplyScalar(keep).addScaledVector(n, out);
    }
    this.grounded = true;
  }

  // The velocity of a circular orbit through the ship's place around the frame body: in the plane it already flies
  // in, or, with hardly any sideways motion, as close to the body's equator as the place allows and turning with it
  circularVelocity(out) {
    const p = this.frame;
    const r = this.offset;
    const rl = r.length();
    const vc = Math.sqrt(p.mu / rl);
    const up = _v.copy(r).divideScalar(rl);
    const axis = _w.crossVectors(r, this.vel);
    if (axis.length() < 0.2 * rl * vc) {
      const pole = axis.set(0, 1, 0).applyQuaternion(p.body.tilt.quaternion);
      if (p.info && p.info.rot < 0) pole.negate();
      pole.addScaledVector(up, -pole.dot(up));
      if (pole.lengthSq() < 1e-6) pole.set(1, 0, 0).addScaledVector(up, -up.x);
    }
    axis.normalize();
    return out.crossVectors(axis, up).multiplyScalar(vc);
  }

  // B: back onto a circular orbit. The flight computer burns for a few seconds (W / S / Q / E break off)
  holdOrbit() {
    const g = this.game;
    if (!g.flying() || g.onFoot.active || this.starMap.isOpen) return;
    if (!this.gravityOn) {
      g.hud.toast('Schwerkraft ist aus · einschalten im Pausenmenü (Esc)', 'info');
      return;
    }
    if (!this.gravityLive()) {
      g.hud.toast(this.goto || this.lander.active ? 'Nicht während des Fluges' : 'Hier trägt keine Bahn · in der Luft erst über 100 km steigen', 'info');
      return;
    }
    if (this.holdBurn) {
      this.holdBurn = null;
      g.hud.toast('Bahnmanöver abgebrochen', 'info');
      return;
    }
    this.holdBurn = { accel: 0 };
    if (this.rateIndex > REALTIME) this.rateIndex = REALTIME;
    g.hud.toast(`Bahn halten: Kreisbahn um ${displayName(this.frame.name)}`, 'info');
  }

  // B's burn, a step at a time: the velocity eased onto the circular one
  steerHold(dt) {
    const want = this.circularVelocity(this.holdWant || (this.holdWant = new THREE.Vector3()));
    const dv = want.sub(this.vel);
    const need = dv.length();
    if (!this.holdBurn.accel) this.holdBurn.accel = THREE.MathUtils.clamp(need / HOLD_TIME, HOLD_ACCEL[0], HOLD_ACCEL[1]);
    const step = Math.min(need, this.holdBurn.accel * dt);
    this.burnt(step, dv);
    if (need <= step * 1.0001) {
      this.vel.add(dv);
      this.holdBurn = null;
      this.game.hud.toast('Kreisbahn erreicht', 'info');
      return;
    }
    this.vel.addScaledVector(dv, step / need);
  }

  // Engines have pushed: dv (units/s) along dir. The crew feels it, the tank empties
  burnt(dv, dir) {
    const ms = dv * KM * 1000;
    this.mass.burn(ms);
    if (this.dt > 0) this.felt.addScaledVector(dir, ms / this.dt / Math.max(dir.length(), 1e-12));
  }

  // Falling fast in the time lapse: slower again before the ground (or the air) comes up
  guardRate() {
    const p = this.frame;
    const rate = RATES[this.rateIndex][0];
    if (rate <= 1 || !this.gravityLive()) return;
    const r = this.offset.length();
    const sink = -this.offset.dot(this.vel) / r;
    const left = r - (p === this.earth ? p.radius + 1.2 : groundRadius(p));
    // (an orbit's lowest point over the ground is no reason)
    if (sink <= 0 || !this.orbitView.impact || left > sink * rate * 4) return;
    this.rateIndex--;
  }

  nearestSurface(pos = this.shipPos) {
    let best = null;
    let alt = Infinity;
    this.planets.forEach((p) => {
      let h = p.group.position.distanceTo(pos) - p.radius;
      // over the Earth's true ground: the height over the land below
      if (p === this.earth && this.terrain.on) h = Math.max(0, h - this.terrain.heightUnder(pos) * 1e-5);
      if (h < alt) { alt = h; best = p; }
    });
    return { body: best, alt };
  }

  // Never into a body: the ship stops a few kilometres above the ground (the Sun: above its photosphere)
  keepClear() {
    this.planets.forEach((p) => {
      const rel = _w.copy(this.shipPos).sub(p.group.position);
      const min = p === this.sun ? p.radius * 1.02 : p === this.earth && this.terrain.on ? this.flight.floor(this.shipPos) : p.reach * 1.0004 + 0.004;
      const d = rel.length();
      if (d < min) {
        rel.multiplyScalar(min / Math.max(d, 1e-9));
        this.shipPos.copy(p.group.position).add(rel);
        this.offset.copy(this.shipPos).sub(this.frame.group.position);
        // Like touching down on a cushion: the ship's own speed into the ground is taken away
        const ship = this.game.ship;
        const n = rel.normalize();
        const into = ship.velocity.dot(n);
        if (into < 0) ship.velocity.addScaledVector(n, -into);
        if (this.flight.inAir) this.flight.stopInto(n);
        // Falling freely: the fall into this body stops too
        if (this.gravityLive()) {
          const fall = this.vel.dot(n);
          if (fall < 0) this.vel.addScaledVector(n, -fall);
        }
      }
    });
  }

  // ----- long flights (X) ----------------------------------------------------------------------

  flyToTarget() {
    const g = this.game;
    if (!g.flying()) return;
    if (this.goto) {
      this.endGoto('Flug abgebrochen');
      return;
    }
    if (!this.target) {
      g.hud.toast('Erst ein Ziel wählen: Sternenkarte (N) oder einen Körper ins Visier nehmen', 'info');
      return;
    }
    this.startGoto(this.target);
  }

  startGoto(t) {
    const g = this.game;
    const ship = g.ship;
    if (this.lander.state === 'hand') this.lander.leave();   // flying by hand over a moon: off it goes from here
    if (this.lander.active) {
      g.hud.toast(this.lander.state === 'landed' ? 'Erst abheben: L' : 'Nicht während der Landung', 'info');
      return;
    }
    this.selectTarget(t, false);
    if (t.isStarTarget) {
      this.startStarJump(t);
      return;
    }
    const from = this.shipPos.clone().sub(t.group.position);
    const dist = from.length();
    // A spacecraft: stop a few lengths off it, in front of its docking port if it has one
    const port = t.isCraft ? this.crafts.ensureModel(t).userData.port : null;
    const endDist = t.isCraft ? Math.max(t.radius * 12, 0.003) : t.radius * (t === this.sun ? 8 : t.data.rings ? 4.2 : 3.2);
    // Arrive on the day side, a little round from the line to the Sun (on the side we come from), so the body
    // shows as a broad lit gibbous with its terminator in view
    const endDir = from.clone().normalize();
    if (port) {
      endDir.copy(port.axis).applyQuaternion(t.quat);
    } else if (t !== this.sun) {
      const toSun = t.group.position.clone().negate().normalize();
      const side = from.clone().projectOnPlane(toSun);
      if (side.lengthSq() < 1e-8 * from.lengthSq()) side.crossVectors(toSun, _Y);
      side.normalize();
      endDir.copy(toSun).multiplyScalar(Math.cos(ARRIVE_SUN_ANGLE)).addScaledVector(side, Math.sin(ARRIVE_SUN_ANGLE)).normalize();
    }
    // Far from the ship's own origin, start its world afresh (the camera keeps its place beside the ship)
    if (ship.position.length() > RECENTER) {
      const shift = ship.position.clone();
      ship.position.sub(shift);
      ship.mesh.position.copy(ship.position);
      g.camera.position.sub(shift);
      this.lastLocal.copy(ship.position);
    }
    // The flight is planned in log distance. Going in, the distance to the target shrinks by the same factor each
    // moment, so the ship slows by itself as it closes in. Setting out, the distance from the start grows the same
    // way from a few metres, so it gathers speed; the two meet halfway (flyGoto gives the first part DEPART_SHARE
    // of the time). Already close, or leaving outwards: one log sweep from here to there.
    const turn = this.shipForward().angleTo(_v.copy(from).negate());
    const plan = {};
    if (dist > endDist * 1.6) {
      plan.mid = dist / 2;
      plan.sMin = Math.min(DEPART_FROM, plan.mid * 0.01);
      plan.out = Math.log(plan.mid / plan.sMin);
      plan.in = Math.log(plan.mid / endDist);
    }
    const span = plan.out ? plan.out + plan.in : Math.abs(Math.log(dist / endDist));
    this.goto = {
      target: t,
      phase: 'align',
      time: 0,
      align: THREE.MathUtils.clamp(0.35 + (turn / Math.PI) * 1.2, 0.4, 1.6),
      travel: THREE.MathUtils.clamp(4 + span * 0.2, 5, 10),
      reach: THREE.MathUtils.clamp((Math.log10(dist * KM) - 2) / 3, 0.35, 1),
      turnK: 0,
      level: 0,
      fromDir: from.clone().normalize(),
      toDir: endDir,
      r0: dist,
      endDist,
      plan,
      fromLog: Math.log(Math.max(dist, 1e-6)),
      toLog: Math.log(endDist),
      fromQuat: ship.quaternion.clone(),
      exited: false,
    };
    this.setFrame(t);
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.realCruise = true;
    g.hud.toast(`Sprung zu ${displayName(t.name)} · [X] abbrechen`, 'info');
  }

  // To another star: the nose swings onto it, then the jump (flyStarJump), at once: light years are too far to fly.
  // It ends on the side we came from, as far out as the star's light is about as strong as the Sun's on Earth (a red
  // dwarf close in, Sirius far out).
  startStarJump(t) {
    const g = this.game;
    const ship = g.ship;
    const from = this.shipPos.clone().sub(t.group.position);
    const dist = from.length();
    const st = t.star;
    const endDist = Math.max(t.radius * 15, 0.75 * Math.sqrt(st.L) * AU_KM / KM);
    if (ship.position.length() > RECENTER) {
      const shift = ship.position.clone();
      ship.position.sub(shift);
      ship.mesh.position.copy(ship.position);
      g.camera.position.sub(shift);
      this.lastLocal.copy(ship.position);
    }
    const turn = this.shipForward().angleTo(_v.copy(from).negate());
    const ly = dist * KM / LY_KM;
    this.goto = {
      star: true,
      target: t,
      phase: 'align',
      time: 0,
      align: THREE.MathUtils.clamp(0.35 + (turn / Math.PI) * 1.2, 0.4, 1.6),
      travel: STAR_HOP,
      reach: 1,
      turnK: 0,
      level: 0,
      fromDir: from.clone().normalize(),
      r0: dist,
      endDist,
      fromQuat: ship.quaternion.clone(),
      exited: false,
      switched: false,
    };
    this.setFrame(t);
    this.vel.set(0, 0, 0);
    this.holdBurn = null;
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.realCruise = true;
    g.hud.toast(`Sprung zu ${displayName(t.name)} · ${fmtNum(ly, 2)} Lichtjahre · [X] abbrechen`, 'info');
  }

  // One step of the jump between the stars (see startStarJump)
  flyStarJump(dt) {
    const g = this.goto;
    g.time += dt;
    if (g.phase === 'align') {
      g.turnK = THREE.MathUtils.smootherstep(g.time / g.align, 0, 1);
      if (g.time >= g.align) {
        g.phase = 'jump';
        g.time = 0;
        spaceAudio.hyperEnter();
      }
      return;
    }
    g.turnK = 1;
    // The tunnel flares up (the effect eases in behind the level), and at its height the ship is simply there
    const tau = Math.min(1, g.time / g.travel);
    if (!g.switched && tau >= STAR_SWITCH) {
      this.offset.copy(g.fromDir).multiplyScalar(g.endDist);
      this.arriveInSystem(g);
    }
    g.level = tau < STAR_SWITCH + 0.1 ? 1 : 0;
    spaceAudio.setHyper(g.level, true);
    const ship = this.game.ship;
    ship.shake = Math.max(ship.shake, 0.05 + 0.12 * g.level);
    if (!g.exited && tau > STAR_SWITCH + 0.1) this.exitJump();
    if (tau >= 1) {
      if (!g.switched) this.arriveInSystem(g);
      this.endGoto(`${displayName(this.sun.name)} erreicht · ${this.system === SOL ? 'Sonnensystem' : this.system.name}`);
    }
  }

  // Halfway through the jump: the target's system becomes the one the ship is in, its star the origin
  arriveInSystem(g) {
    const t = g.target;
    g.switched = true;
    const offset = this.offset.clone();
    this.switchSystem(t.sys);
    // The flight goes on towards the new system's star, now at the origin
    g.target = this.sun;
    this.frame = this.sun;
    this.offset.copy(offset);
    this.shipPos.copy(offset);
    this.selectTarget(this.sun, false);
  }

  endGoto(message) {
    const to = this.goto && this.goto.target;
    // Called off in the jump: the rush dies away (still turning the nose, nothing has happened yet)
    if (this.goto && this.goto.phase === 'jump' && !this.goto.exited) this.exitJump();
    this.goto = null;
    spaceAudio.setHyper(0, false);
    this.game.ship.realCruise = false;
    // With true gravity the flight ends on a circular orbit, not hanging still over the body; beside a spacecraft
    // the ship flies on with it
    this.settleOrbit = this.gravityOn && !(to && to.isCraft);
    if (message) this.game.hud.toast(message, 'info');
  }

  // Before the ship's own update: on a long flight it holds still in its world and turns its nose to the target;
  // a touch of the throttle or the afterburner takes over again
  beforeShip() {
    const g = this.game;
    const ship = g.ship;
    ship.orbitalThrust = 0;
    ship.airMode = false;
    ship.airflow = null;
    if (this.lander.active) {
      this.lander.beforeShip(ORBIT_THRUST);
      return;
    }
    if (this.tour.active) {
      this.tour.beforeShip();
      return;
    }
    const k = controls.keys;
    const live = !this.goto && this.gravityLive();
    if (live) ship.orbitalThrust = ORBIT_THRUST;
    // Beside a spacecraft: stabilizer, engines and precision mode as it needs; docked, the ship is held at the port
    this.crafts.proximity(live, ORBIT_THRUST, !this.goto);
    if (this.crafts.docked) {
      controls.mouseDelta.x = 0;
      controls.mouseDelta.y = 0;
      ship.stopTurning();
      return;
    }
    if (!this.goto && this.flight.inAir) {
      this.flight.beforeShip(ORBIT_THRUST);
      return;
    }
    if (live) {
      // The last second of a planned burn at gentler push, so it ends on the mark
      ship.orbitalThrust *= this.planner.throttle();
      // Falling freely: the engines push only while their keys are held (W ramps up, letting go cuts them), at
      // orbital strength; otherwise the ship coasts on its orbit. Holding still beside a spacecraft (stabilizer on)
      // the throttle sets the approach speed instead, as in the career.
      if (!ship.frameOverride && ((!k.throttleUp && !k.throttleDown) || (k.throttleUp && ship.throttle < 0) || (k.throttleDown && ship.throttle > 0))) ship.throttle = 0;
      const thrusting = k.throttleUp || k.throttleDown || k.boost || k.strafeLeft || k.strafeRight;
      if (thrusting && this.holdBurn) {
        this.holdBurn = null;
        g.hud.toast('Bahn halten abgebrochen: Handsteuerung', 'info');
      }
      // A burn is flown in real time: the time lapse stops for it
      if ((thrusting || this.holdBurn) && this.rateIndex > REALTIME) {
        this.rateIndex = REALTIME;
        g.hud.toast('Zeitraffer aus: Triebwerk läuft', 'info');
      }
    }
    if (!this.goto) return;
    if (k.throttleUp || k.throttleDown || k.boost || ship.isDestroyed) {
      this.endGoto('Flug abgebrochen: Handsteuerung');
      return;
    }
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.stopTurning();
    const up = _up.set(0, 1, 0).applyQuaternion(ship.quaternion);
    const look = _q.setFromRotationMatrix(_m.lookAt(this.shipPos, this.goto.target.group.position, up));
    ship.quaternion.slerpQuaternions(this.goto.fromQuat, look, this.goto.turnK);
    ship.mesh.quaternion.copy(ship.quaternion);
  }

  // One step of the jump: swing the nose round, then leap off and fly the planned sweep (see startGoto)
  flyGoto(dt) {
    const g = this.goto;
    const ship = this.game.ship;
    g.time += dt;
    if (g.phase === 'align') {
      g.turnK = THREE.MathUtils.smootherstep(g.time / g.align, 0, 1);
      if (g.time >= g.align) {
        g.phase = 'jump';
        g.time = 0;
        spaceAudio.hyperEnter();
      }
      return;
    }
    g.turnK = 1;
    // In the jump
    const tau = Math.min(1, g.time / g.travel);
    const p = g.plan;
    let r;
    let turn;
    // How strongly the jump shows (streaks, tunnel, drone): it flares up as the ship leaps off, holds, and fades
    // as it slows on the way in. A short hop shows only a taste of it.
    let level;
    if (p.out && tau < DEPART_SHARE) {
      // Setting out: the log distance from the start grows steadily, so the ship is off at once and ever faster
      const u = tau / DEPART_SHARE;
      r = g.r0 - p.sMin * Math.exp(p.out * u);
      turn = 0;
      level = THREE.MathUtils.smoothstep(u, 0, 0.5);
    } else if (p.out) {
      // Going in: the log distance to the target falls fast at first and ever slower, so it brakes to a stop
      const v = (tau - DEPART_SHARE) / (1 - DEPART_SHARE);
      const x = 1 - (1 - v) * (1 - v);
      r = p.mid * Math.exp(-p.in * x);
      turn = THREE.MathUtils.smoothstep(x, 0, 1);
      level = 1 - THREE.MathUtils.smoothstep(v, 0.3, 0.95);
    } else {
      const q = THREE.MathUtils.smoothstep(tau, 0, 1);
      r = Math.exp(THREE.MathUtils.lerp(g.fromLog, g.toLog, q));
      turn = q;
      level = Math.sin(Math.PI * tau);
    }
    // The direction turns along the great circle between start and end
    const ang = g.fromDir.angleTo(g.toDir);
    const dir = _v.copy(g.fromDir);
    if (ang > 1e-5) {
      const axis = _w.crossVectors(g.fromDir, g.toDir);
      if (axis.lengthSq() < 1e-12) axis.set(0, 1, 0);
      dir.applyAxisAngle(axis.normalize(), ang * turn);
    }
    this.offset.copy(dir).multiplyScalar(r);
    g.level = level * g.reach;
    spaceAudio.setHyper(g.level, true);
    ship.shake = Math.max(ship.shake, 0.05 + 0.12 * g.level);
    // Falling out: the rush dies away as it slows, a moment before it stops
    if (!g.exited && tau > 1 - (1 - DEPART_SHARE) * 0.3) this.exitJump();
    if (tau >= 1) this.endGoto(`${displayName(g.target.name)} erreicht`);
  }

  exitJump() {
    this.goto.exited = true;
    spaceAudio.hyperExit();
  }

  // ----- targets -------------------------------------------------------------------------------

  selectTarget(t, announce = true) {
    if (!t) return;
    this.target = t;
    this.game.setTarget(t.proxy);
    if (announce) this.game.hud.toast(`Ziel: ${displayName(t.name)} · [X] Hinfliegen`, 'info');
  }

  selectByName(name) {
    this.selectTarget(this.findBody(name));
  }

  // A body or spacecraft by name
  findBody(name) {
    return this.planets.find((p) => p.name === name) || this.crafts.list.find((c) => c.name === name)
      || this.stars.targets.find((t) => t.away && t.name === name);
  }

  shipForward(out = new THREE.Vector3()) {
    return out.set(0, 0, -1).applyQuaternion(this.game.ship.quaternion);
  }

  dirTo(p, out = new THREE.Vector3()) {
    return out.copy(p.group.position).sub(this.shipPos).normalize();
  }

  // The body under the crosshair: the nearest to its line within the cone, or a disc that covers it
  bodyUnderCrosshair(fwd) {
    let best = null;
    let bestDot = Math.cos(AIM_CONE);
    let nearest = Infinity;
    let onDisc = null;
    this.planets.forEach((p) => {
      const to = _w.copy(p.group.position).sub(this.shipPos);
      const along = to.dot(fwd);
      const dist = to.length();
      const dot = along / dist;
      if (dot > bestDot) {
        bestDot = dot;
        best = p;
      }
      if (along > 0 && to.lengthSq() - along * along < p.radius * p.radius && along < nearest) {
        nearest = along;
        onDisc = p;
      }
    });
    // The neighbour stars are points far behind everything
    this.stars.remoteTargets().forEach((t) => {
      const to = _w.copy(t.group.position).sub(this.shipPos);
      const dot = to.dot(fwd) / to.length();
      if (dot > bestDot && !onDisc) {
        bestDot = dot;
        best = t;
      }
    });
    // Spacecraft are points: the one nearest the line, unless a body's disc in front of it covers the crosshair
    (this.away ? [] : this.crafts.targetable()).forEach((c) => {
      const to = _w.copy(c.group.position).sub(this.shipPos);
      const dist = to.length();
      const dot = to.dot(fwd) / dist;
      if (dot > bestDot && !(onDisc && dist > nearest)) {
        bestDot = dot;
        best = c;
        if (onDisc && dot > Math.cos(AIM_CONE * 0.3)) onDisc = null;
      }
    });
    return onDisc || best;
  }

  targetUnderCrosshair(announce) {
    const t = this.bodyUnderCrosshair(this.shipForward());
    if (t) this.selectTarget(t, announce);
    return !!t;
  }

  // How much the ship's movement counts for out here (see CRUISE_SHARE); the speed readouts show the true speed
  updateDrive() {
    // In a gravity field the ship flies on its own engines alone
    if (this.gravityLive() || this.flight.inAir) {
      this.driveMult = 1;
      units.speedMult = 1;
      return;
    }
    let { alt } = this.nearestSurface();
    // Landing or landed: the true ground counts (Olympus Mons stands 20 km over the mean sphere)
    const ld = this.lander;
    if (ld.active) alt = Math.max(0, ld.over) / 1000 / KM;
    // A spacecraft close by counts like the ground: the drive eases off before it
    const near = this.crafts.nearest(5000);
    if (near) alt = Math.min(alt, near.km / KM);
    const altM = Math.max(0, alt) * KM * 1000;
    this.driveMult = Math.max(1, (altM * CRUISE_SHARE) / (CRUISE_REF * LOCAL_M));
    units.speedMult = this.driveMult;
  }

  altimeterText() {
    // Landing: the height over the true ground below, not over the body's mean sphere
    const ld = this.lander;
    if (this.flight.inAir && this.flight.agl < 3000) return `${fmtDist(Math.max(0, this.flight.agl) / 1000)} über Grund`;
    if (ld.active && ld.body) {
      return `${fmtDist(Math.max(0, ld.over) / 1000)} über ${displayName(ld.body.name)}`;
    }
    const { body, alt } = this.nearestSurface();
    if (!body || alt > body.radius * 60) return null;
    return `${fmtDist(Math.max(0, alt) * KM)} über ${displayName(body.name)}`;
  }

  // ----- each frame ----------------------------------------------------------------------------

  // After the game has moved the ship and its camera: carry the move over into the true solar system, follow the
  // camera, light the ship, draw
  sync(delta, frameTime) {
    const g = this.game;
    const ship = g.ship;
    this.dt = delta;
    this.felt.set(0, 0, 0);
    this.time += frameTime;
    if (delta > 0) this.days += (delta * RATES[this.rateIndex][0]) / 86400;
    this.updateBodies();
    this.crafts.update();
    this.maps.update(this.days);
    this.flight.carry(delta);

    if (this.goto) {
      if (delta > 0) {
        if (this.goto.star) this.flyStarJump(delta);
        else this.flyGoto(delta);
      }
    } else if (this.lander.active) {
      // Landing, landed or lifting off: pinned over a spot of the turning body
      this.lander.pin(delta);
    } else if (this.tour.active) {
      if (delta > 0) this.tour.fly(delta);
    } else if (this.flight.inAir) {
      // Low over the Earth with true gravity: wings, jets and drag (lowFlight.js)
      if (delta > 0) this.flight.fly(delta, Math.max(1, RATES[this.rateIndex][0]));
    } else {
      this.offset.addScaledVector(_v.copy(ship.position).sub(this.lastLocal), L2R * this.driveMult);
      if (this.gravityLive() && delta > 0) {
        // The ship's own push this frame goes into its orbit; its world falls along with it, so in that world it
        // is at rest again. Then the fall itself, as fast as the time lapse runs (real time when stopped).
        this.pushing = ship.velocity.lengthSq() > 1e-12;
        this.planner.onPush(ship.velocity, L2R);
        this.vel.addScaledVector(ship.velocity, L2R);
        if (this.pushing) this.burnt(ship.velocity.length() * L2R, _v.copy(ship.velocity));
        ship.velocity.set(0, 0, 0);
        if (this.holdBurn) this.steerHold(delta);
        this.fall(delta * Math.max(1, RATES[this.rateIndex][0]));
      }
    }
    this.lastLocal.copy(ship.position);
    this.shipPos.copy(this.frame.group.position).add(this.offset);
    this.guardRate();
    // Docked at a station: held at its port
    this.crafts.pinDocked();
    this.updateDrive();
    if (!this.goto && !this.lander.active && !this.tour.active) this.pickFrame();
    if (!this.lander.active && !this.tour.active) this.keepClear();
    if (!this.lander.active && !this.tour.active) this.flight.houses();
    if (!this.goto && !this.lander.active) this.crafts.contact(frameTime);
    // Lifting off the ground, arriving from a long flight or switching gravity on: straight onto a circular orbit
    if (this.wasLanding && !this.lander.active) this.settleOrbit = this.gravityOn && !this.lander.byHand;
    this.wasLanding = this.lander.active;
    if (this.settleOrbit && !this.goto && !this.lander.active) {
      this.settleOrbit = false;
      this.holdBurn = null;
      this.vel.set(0, 0, 0);
      if (this.gravityLive()) this.circularVelocity(this.vel);
    }
    const live = this.gravityLive();
    ship.orbitVelocity = live ? this.localVel.copy(this.vel).divideScalar(L2R)
      : this.flight.inAir ? this.localVel.copy(this.flight.airVel).divideScalar(L2R)
        : this.lander.state === 'hand' ? this.localVel.copy(this.lander.handVel).divideScalar(LOCAL_M) : null;
    if (!this.goto) ship.realCruise = !!this.holdBurn;
    this.toSun.copy(this.shipPos).negate().normalize();

    this.hyper.update(frameTime, this.goto ? this.goto.level : 0);
    this.syncCamera();
    // The eye among the stars: the sky is drawn from here
    this.obsPc.copy(this.camera.position).multiplyScalar(KM / PC_KM).add(this.system.pos);
    this.stars.setObserver(this.obsPc);
    if (!this.goto && !this.lander.active) this.checkSystem();
    this.lander.place();
    this.updateProxies();
    this.crafts.place();
    this.swarm.update();
    this.lightShip();
    this.lander.afterLight();
    this.flight.light(frameTime);
    // What the crew feels of it all, and what the ship weighs now
    if (delta > 0) {
      const ld = this.lander;
      // standing, or carried down and up by the autopilot: its own weight
      if (ld.active && ld.state !== 'hand') this.felt.copy(ld.up).multiplyScalar(ld.gravity);
      else if (this.tour.active) this.felt.copy(this.offset).setLength(9.81);
      const low = this.flight.inAir ? this.flight.low : ld.state === 'hand' ? ld.low : null;
      this.feel.update(delta, this.felt, low ? low.q : 0, low ? low.speed : 0);
      this.mass.update(delta, this.felt.lengthSq() > 0.01, ld.state === 'landed' || !!this.crafts.docked || !!this.goto);
    }
    this.updateView(frameTime);
    this.updateHud(frameTime);
    const show = g.simRunning && !this.clean && !(g.photo && g.photo.active) && !g.onFoot.active;
    this.orbitView.update(frameTime, live && g.simRunning, show);
    this.planner.update(frameTime, show);
  }

  syncCamera() {
    const gc = this.game.camera;
    gc.updateMatrixWorld();
    gc.getWorldPosition(_v);
    gc.getWorldQuaternion(this.camera.quaternion);
    this.camera.position.copy(_v).sub(this.game.ship.position).multiplyScalar(L2R).add(this.shipPos);
    this.flight.guardCamera();
    let dirty = false;
    if (this.camera.fov !== gc.fov || this.camera.aspect !== gc.aspect) {
      this.camera.fov = gc.fov;
      this.camera.aspect = gc.aspect;
      dirty = true;
    }
    // Near plane in step with the height, so close to the ground nothing clips and far out depth stays precise
    const { alt } = this.nearestSurface(this.camera.position);
    const near = THREE.MathUtils.clamp(alt * 0.05, this.terrain.on ? 0.000003 : 0.0005, 50);
    if (Math.abs(near - this.camera.near) / this.camera.near > 0.2) {
      this.camera.near = near;
      dirty = true;
    }
    if (dirty) this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  // The game's lights for the ship, cockpit and interior: the true Sun (gone in a shadow) and the nearest day side
  lightShip() {
    const g = this.game;
    const ss = g.solarSystem;
    const local = g.ship.position;
    const vis = this.sunVisibilityAt(this.shipPos);
    ss.sunVisibility = vis;
    ss.sunLight.position.copy(local).addScaledVector(this.toSun, 1000);
    ss.sunLight.target.position.copy(local);
    // A foreign star: as far from it as gives the same light (its luminosity), in its colour
    const light = sunlightAt(this.shipPos.length() * KM / AU_KM / Math.sqrt(this.lum));
    ss.sunLight.intensity = this.sunPower * vis * light;
    ss.sunLight.color.copy(this.sunColor0);
    if (this.away) {
      const t = this.sun.body.uniforms.uStarTint.value;
      ss.sunLight.color.multiply(_c.setRGB(t.x, t.y / 0.95, t.z / 0.86).lerp(_c2.setRGB(1, 1, 1), 0.35));
    }

    let best = null;
    let strength = 0;
    this.planets.forEach((p) => {
      if (p === this.sun || p.isStar) return;
      const d = p.group.position.distanceTo(this.shipPos);
      const k = Math.min(1, (p.radius / Math.max(d, p.radius)) ** 2);
      if (k > strength) { best = p; strength = k; }
    });
    const fill = ss.fillLight;
    if (!best || strength < 0.02) {
      fill.intensity = 0;
      return;
    }
    const up = _v.copy(this.shipPos).sub(best.group.position).normalize();
    const toSun = _w.copy(best.group.position).negate().normalize();
    const day = THREE.MathUtils.clamp(0.5 + 0.5 * up.dot(toSun), 0, 1);
    fill.color.set(FILL_TINT[best.name] || 0xb0b8c8);
    fill.intensity = this.sunPower * 1.15 * 0.3 * strength * day * sunlightAt(best.group.position.length() * KM / AU_KM);
    fill.position.copy(local).addScaledVector(up, -1000);
    fill.target.position.copy(local);
  }

  updateView(frameTime) {
    const cam = this.camera.position;
    this.skyGroup.position.copy(cam);
    const zu = this.zodiacal.material.uniforms;
    const sunDist = Math.max(cam.length(), 1);
    zu.uSunDir.value.copy(cam).multiplyScalar(-1 / sunDist);
    zu.uDust.value = THREE.MathUtils.clamp((AU_KM / KM) / sunDist, 0.25, 1.6) * this.skyThrough * (1 - 0.85 * this.flight.share);
    this.sunVisibility = this.sunVisibilityAt(cam);
    const corona = this.sun.body.corona;
    if (corona) corona.material.opacity = THREE.MathUtils.lerp(1, 0.25, this.sunVisibility);

    // Sunlight by the distance from the Sun (the atmospheres' too)
    this.planets.forEach((p) => {
      if (p === this.sun || p.isStar) return;
      const k = sunlightAt(p.group.position.length() * KM / AU_KM);
      p.body.uniforms.uLight.value = p.baseLight * k;
      p.body.uniforms.uSunE.value = p.baseSunE * k;
    });
    if (!this.away) this.comets.update(this.days, this.time, this.camera, this.renderer);

    // Eclipse casters and planetshine, as in the career
    this.planets.forEach((p) => {
      if (!p.casters) return;
      if (p.parent) this.updatePlanetshine(p);
      const slots = p.body.uniforms.uCasters.value;
      for (let i = 0; i < slots.length; i++) {
        const c = p.casters[i];
        if (c) slots[i].set(c.group.position.x - p.group.position.x, c.group.position.y - p.group.position.y, c.group.position.z - p.group.position.z, c.radius);
        else slots[i].set(0, 0, 0, 0);
      }
    });
    if (!this.away) this.maps.updateDetail(this.camera, frameTime);
    this.terrain.update(this.camera, frameTime);
    this.city.update(this.camera, frameTime);
    this.planets.forEach((p) => p.body.updateView(this.camera));
    this.clouds.update(this.terrain.altKm);
    if (!this.away) this.plumes.forEach(({ moon, plumes }) => plumes.update(this.camera, this.time, this.renderer, this.sunVisibilityAt(moon.group.position, moon)));

    this.updatePoints();
    this.envProbe.update(frameTime, this.shipPos);
    this.eyes.update(frameTime);
  }

  // The game's glare pass, fed with the true Sun; behind the canopy its dust and scratches catch it
  updateGlare() {
    const g = this.game;
    const glare = g.glare;
    glare.update(this);
    const u = glare.pass.uniforms;
    const f = this.flight;
    const left = this.lander.glareScale() * f.glare;
    // down in the air the disc is dimmer and redder, but no less the Sun
    const { x, y, z } = f.beam;
    const top = Math.max(x, y, z, 1e-3);
    u.uRef.value = Math.max(0.75, u.uRef.value * THREE.MathUtils.lerp(1, 0.2126 * x + 0.7152 * y + 0.0722 * z, f.share));
    u.uTint.value.set(1, 0.96 * THREE.MathUtils.lerp(1, y / top, f.share), 0.9 * THREE.MathUtils.lerp(1, z / top, f.share));
    u.uGlow.value = u.uStrength.value * left * THREE.MathUtils.lerp(GLOW_SPACE, 1, f.share);
    u.uStrength.value *= GLARE_KEEP * left;
    const seated = g.simRunning && g.ship.cameraMode === 'cockpit' && !g.onFoot.active && !(g.photo && g.photo.active);
    glare.pass.uniforms.uDirt.value = seated ? 1 : 0;
  }

  // Bodies too small to show a disc shine as points, as bright as they really are (magnitude from distance,
  // phase and size), on the scale the stars use
  updatePoints() {
    const cam = this.camera.position;
    const geo = this.points.geometry;
    const pos = geo.attributes.position.array;
    const col = geo.attributes.aColor.array;
    const size = geo.attributes.aSize.array;
    this.points.position.copy(cam);
    const pxPerRad = window.innerHeight / (2 * Math.tan((this.camera.fov / 2) * DEG));
    const gain = THREE.MathUtils.clamp(this.skyAdapt, 0.45, 1.3) * this.skyThrough;
    const c = new THREE.Color();
    this.planets.forEach((p, i) => {
      _v.copy(p.group.position).sub(cam);
      const d = _v.length();
      pos.set([_v.x, _v.y, _v.z], i * 3);
      const discPx = (2 * p.radius / Math.max(d, p.radius)) * pxPerRad;
      const fade = 1 - THREE.MathUtils.smoothstep(discPx, 1.5, 4);
      if (fade <= 0) {
        col.set([0, 0, 0], i * 3);
        size[i] = 0;
        return;
      }
      let lum;
      let sz;
      if (p === this.sun) {
        // From the outer planets the Sun is a dazzling star, but kept to a modest point; thousands of AU out it
        // hands over to its point in the sky (realStars.js)
        lum = 1.15 * (1 - THREE.MathUtils.smoothstep(d * KM / PC_KM, STAR_FADE[0], STAR_FADE[1]));
        sz = 6;
        const t = p.body.uniforms.uStarTint.value;
        c.setRGB(t.x, t.y * 0.96 / 0.95, t.z * 0.9 / 0.86);
      } else if (p.isStar) {
        // A companion star: as bright as it is from here
        const mag = p.star.absV + 5 * Math.log10(Math.max(d * KM / PC_KM, 1e-12) / 10);
        // a star tens of AU off outshines everything but the system's own: a dazzling point, bigger the brighter
        lum = Math.min(3, 0.9 * Math.sqrt(Math.pow(10, -0.4 * (mag - 1)))) * Math.max(gain, 1);
        sz = THREE.MathUtils.clamp(2 + (-mag - 2) * 0.45, 2, 11);
        const t = p.body.uniforms.uStarTint.value;
        c.setRGB(t.x, t.y, t.z);
      } else {
        const r = p.group.position.length() * KM / AU_KM;
        const delta = d * KM / AU_KM;
        const alpha = Math.acos(THREE.MathUtils.clamp(_w.copy(p.group.position).normalize().dot(_v.normalize()), -1, 1));
        const phase = Math.max(1e-4, (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI);
        const mag = p.comet
          ? p.comet.M1 + 5 * Math.log10(Math.max(delta, 1e-9)) + p.comet.K1 * Math.log10(Math.max(r, 1e-3))
          : p.H + 5 * Math.log10(Math.max(r * delta, 1e-9)) - 2.5 * Math.log10(phase);
        const flux = Math.pow(10, -0.4 * (mag - 1));
        lum = Math.min(3, 0.9 * Math.sqrt(flux)) * gain;
        sz = THREE.MathUtils.clamp(1.2 + 2.6 * Math.pow(flux, 0.35), 1.2, 8);
        c.set(FILL_TINT[p.name] || 0xdddddd);
        const vis = this.sunVisibilityAt(p.group.position, p);
        lum *= 0.05 + 0.95 * vis;
      }
      lum *= fade;
      col.set([c.r * lum, c.g * lum, c.b * lum], i * 3);
      size[i] = sz;
    });
    // Slots of bodies not in this system: dark
    for (let i = this.planets.length; i < size.length; i++) {
      col.set([0, 0, 0], i * 3);
      size[i] = 0;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aColor.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
  }

  // ----- keys of this mode (the ship's own keys stay the career's) -----------------------------

  bindKeys() {
    window.addEventListener('keydown', (e) => {
      const g = this.game;
      if (!g.simRunning || g.paused || e.repeat) return;
      switch (e.code) {
        case 'Comma': this.setRate(this.rateIndex - 1); break;
        case 'Period': this.setRate(this.rateIndex + 1); break;
        case 'Digit0': case 'Numpad0': this.resetTime(); break;
        case 'F2':
          e.preventDefault();
          this.toggleClean();
          break;
        case 'KeyB':
          this.holdOrbit();
          break;
        case 'Digit5': case 'Numpad5':
          this.showLabels = !this.showLabels;
          g.hud.toast(`Namen im All ${this.showLabels ? 'an' : 'aus'}`, 'info');
          break;
        default:
      }
    });
  }

  // F2: the outside view with nothing on the screen but space and the ship. From the cockpit it steps outside first;
  // going back into the cockpit (C) brings the instruments back.
  toggleClean() {
    const g = this.game;
    if (!this.clean && g.ship.cameraMode === 'cockpit') g.ship.cameraMode = 'chase';
    this.setClean(!this.clean);
  }

  setClean(on) {
    this.clean = on;
    document.body.classList.toggle('clean-view', on);
  }

  // The Moon relative to Earth on a date (units of this mode)
  moonRel(days, out) {
    return moonGeocentric(days, out);
  }

  // Before a planned burn the time lapse steps down, a step at a time, to real time at the burn
  slowForBurn(tStart) {
    const rate = RATES[this.rateIndex][0];
    if (rate <= 1 || tStart > rate * 8 + 20) return;
    this.rateIndex = Math.max(REALTIME, this.rateIndex - 1);
    this.game.hud.toast(`Zeitraffer: ${RATES[this.rateIndex][1]} · Manöver in ${fmtSecondsShort(tStart)}`, 'info');
  }

  resetTime() {
    this.days = daysSinceJ2000();
    this.rateIndex = REALTIME;
    this.game.hud.toast('Jetzt, in Echtzeit', 'info');
  }

  toRealtime() {
    this.rateIndex = REALTIME;
  }

  setRate(i) {
    this.rateIndex = THREE.MathUtils.clamp(i, 0, RATES.length - 1);
    this.game.hud.toast(`Zeitraffer: ${RATES[this.rateIndex][1]}`, 'info');
  }

  // Sun, then each planet followed by its moons
  orderedBodies() {
    if (this.away) return this.planets.slice();
    const out = [];
    const rank = (p) => BODY_ORDER.indexOf(p.name);
    this.planets.filter((p) => !p.parent).sort((a, b) => rank(a) - rank(b)).forEach((p) => {
      out.push(p);
      (p.moons || []).slice().sort((a, b) => a.orbit.a - b.orbit.a).forEach((m) => out.push(m));
      if (p === this.earth && this.crafts) this.crafts.list.filter((c) => c.major).forEach((c) => out.push(c));
    });
    return out;
  }

  // ----- HUD -----------------------------------------------------------------------------------

  buildHud() {
    const root = document.createElement('div');
    root.id = 'rs-hud';
    root.className = 'rs-hud';
    root.innerHTML = `
      <div class="rs-panel rs-left">
        <div class="rs-title">MASSSTAB 1:1</div>
        <div class="rs-date" id="rs-date"></div>
        <div class="rs-time">
          <button class="rs-tbtn" data-rate="-1" title="Langsamer [,]">◀</button>
          <span class="rs-rate" id="rs-rate"></span>
          <button class="rs-tbtn" data-rate="1" title="Schneller [.]">▶</button>
          <button class="rs-tbtn rs-now" data-rate="0" title="Zurück zu jetzt, Echtzeit [0]">JETZT</button>
        </div>
        <div class="rs-rate" id="rs-drive"></div>
        <div class="rs-rate" id="rs-load"></div>
        <div class="rs-rate" id="rs-mass"></div>
        <div class="rs-rate hidden" id="rs-system"></div>
        <div class="rs-keys"><b>N</b> Sternenkarte · <b>X</b> hinfliegen<br><b>J</b> Reiseziele auf der Erde<br><b>, .</b> Zeit · <b>F2</b> Anzeigen aus<span id="rs-key-hold"><br><b>B</b> Bahn halten</span></div>
        <div class="rs-land hidden" id="rs-land"></div>
      </div>
`;
    document.body.appendChild(root);
    this.hud = {
      root,
      date: root.querySelector('#rs-date'),
      rate: root.querySelector('#rs-rate'),
      drive: root.querySelector('#rs-drive'),
      load: root.querySelector('#rs-load'),
      mass: root.querySelector('#rs-mass'),
      system: root.querySelector('#rs-system'),
      land: root.querySelector('#rs-land'),
      keyHold: root.querySelector('#rs-key-hold'),
    };
    this.markerShow = new Map();

    // The time lapse by mouse as well: slower, faster, back to now in real time
    root.querySelector('.rs-time').addEventListener('click', (e) => {
      const b = e.target.closest('[data-rate]');
      if (!b) return;
      const step = Number(b.dataset.rate);
      if (step) this.setRate(this.rateIndex + step);
      else this.resetTime();
      b.blur();
    });

    this.hudTimer = 0;
  }

  markerVisible(proxy) {
    return this.markerShow.get(proxy) !== false;
  }

  // Whether another body stands in front of this one, seen from the camera
  hiddenBehind(p, d) {
    const cam = this.camera.position;
    const u = _v.copy(p.group.position).sub(cam).divideScalar(d);
    return this.planets.some((o) => {
      if (o === p) return false;
      const rel = _w.copy(o.group.position).sub(cam);
      const along = rel.dot(u);
      if (along <= 0 || along >= d) return false;
      return rel.lengthSq() - along * along < o.radius * o.radius;
    });
  }

  updateHud(frameTime) {
    const g = this.game;
    const cam = this.camera.position;
    // The panels of this mode go with the cockpit: not while walking through the ship or taking photos
    // Back in the cockpit (C, mouse wheel, standing up) the instruments come back
    if (this.clean && (g.ship.cameraMode === 'cockpit' || !g.simRunning)) this.setClean(false);
    const show = g.simRunning && !(g.photo && g.photo.active) && !g.onFoot.active;
    this.hud.root.classList.toggle('hidden', !show);
    this.scan.update(frameTime, show && !this.clean);
    this.tour.updateLabels(show && !this.clean);
    if (!show) return;

    // Which bodies the HUD may mark (ui.js asks markerVisible): not behind another body, not a moon crowding its
    // planet, not a disc that fills the view
    const w = window.innerWidth;
    const h = window.innerHeight;
    const screen = new Map();
    this.planets.forEach((p) => {
      _v.copy(p.group.position).project(this.camera);
      const inFront = _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1;
      screen.set(p, { x: (_v.x * 0.5 + 0.5) * w, y: (-_v.y * 0.5 + 0.5) * h, inFront });
    });
    this.planets.forEach((p) => {
      const s = screen.get(p);
      let showLabel = this.showLabels && s.inFront;
      // A moon's name only once it stands clear of its planet on screen
      if (showLabel && p.parent) {
        const ps = screen.get(p.parent);
        showLabel = Math.hypot(s.x - ps.x, s.y - ps.y) > 26;
      }
      const d = p.group.position.distanceTo(cam);
      if (showLabel && this.hiddenBehind(p, d)) showLabel = false;
      // No label on top of a body that fills the view
      const discPx = (p.radius / d) * h / (2 * Math.tan((this.camera.fov / 2) * DEG));
      if (discPx > h * 0.25) showLabel = false;
      this.markerShow.set(p.proxy, showLabel);
    });
    // The big spacecraft: named when clear of Earth on screen, in front, not too far, not filling the view
    const earthS = screen.get(this.earth);
    this.crafts.list.forEach((c) => {
      if (!c.major || this.away) return;
      _v.copy(c.group.position).project(this.camera);
      const d = c.group.position.distanceTo(cam);
      let showLabel = this.showLabels && _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1 && d * KM < 2e6;
      if (showLabel && c.def.id !== 'jwst') showLabel = Math.hypot((_v.x * 0.5 + 0.5) * w - earthS.x, (-_v.y * 0.5 + 0.5) * h - earthS.y) > 26;
      if (showLabel && this.hiddenBehind(c, d)) showLabel = false;
      if (showLabel && d * KM < 0.4) showLabel = false;
      this.markerShow.set(c.proxy, showLabel);
    });

    // The panels a few times a second
    this.hudTimer -= frameTime;
    if (this.hudTimer > 0) return;
    this.hudTimer = 0.1;
    const date = dateFromDays(this.days);
    this.hud.date.textContent = `${date.toLocaleDateString('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })} ${date.toLocaleTimeString('de-DE', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })} UTC`;
    this.hud.rate.textContent = this.rateIndex === REALTIME ? 'Echtzeit' : RATES[this.rateIndex][1];
    this.hud.rate.classList.toggle('rs-fast', this.rateIndex !== REALTIME);
    this.hud.drive.textContent = this.goto && this.goto.star ? 'Sprung zwischen den Sternen' : this.gravityLive() ? (this.frame === this.sun ? 'Bahn um die Sonne · freier Fall' : `Schwerefeld ${displayName(this.frame.name)} · freier Fall`)
      : this.flight.inAir ? this.flight.stateText()
        : this.lander.active ? this.lander.stateText()
      : this.driveMult > 1.5 ? `Marschantrieb ×${fmtNum(this.driveMult, 0)}` : 'Marschantrieb aus (nah am Boden)';
    this.hud.load.textContent = this.gravityOn ? this.feel.text() : '';
    this.hud.mass.textContent = this.gravityOn ? this.mass.text() : '';
    this.hud.keyHold.classList.toggle('hidden', !this.gravityOn);
    // Out among the stars: which system, and how far from home
    const sysText = this.away ? `System ${this.system.name} · ${fmtNum(this.obsPc.length() / 0.306601, 2)} Lj von der Sonne` : '';
    if (sysText !== this.sysText) {
      this.sysText = sysText;
      this.hud.system.textContent = sysText;
      this.hud.system.classList.toggle('hidden', !sysText);
    }
    // Landing on the Moon, Mars or Earth: L, when near enough; lifting off again
    const ld = this.lander;
    const landText = ld.state === 'landed' ? `<b>L</b> Abheben${this.gravityOn ? ' · <b>Leertaste</b> von Hand' : ''} · <b>E</b> aussteigen`
      : ld.state === 'hand' ? '<b>L</b> Autopilot landet · <b>Leertaste</b> hoch, <b>Umschalt</b> runter'
      : ld.state === 'descent' ? `${ld.canTakeOver() ? '<b>Leertaste</b> selbst landen · ' : ''}Landeanflug · ${fmtDist(Math.max(0, ld.over) / 1000)}`
        : ld.state === 'ascent' ? 'Steigflug' : ld.canLand() ? `<b>L</b> ${ld.landPrompt()}` : '';
    if (landText !== this.landText) {
      this.landText = landText;
      this.hud.land.innerHTML = landText;
      this.hud.land.classList.toggle('hidden', !landText);
    }
    // And beside the sight, where the eyes are: L the moment the ground is near enough, L again to lift off
    const game = this.game;
    const seated = !game.onFoot.active && game.flying();
    const prompt = !seated ? '' : ld.state === 'landed' ? '<span class="key">L</span>Abheben'
      : ld.canLand() ? `<span class="key">L</span>${ld.landPrompt()}` : '';
    if (prompt !== this.landPromptText) {
      this.landPromptText = prompt;
      if (!this.landPromptEl) {
        this.landPromptEl = document.createElement('div');
        this.landPromptEl.className = 'stand-prompt land-prompt hidden';
        document.getElementById('hud').appendChild(this.landPromptEl);
      }
      this.landPromptEl.innerHTML = prompt;
      this.landPromptEl.classList.toggle('hidden', !prompt);
    }

  }
}

// Sky, stars, galaxies and eclipse helpers are the career's own, borrowed from its solar system
Object.assign(RealSim.prototype, {
  createStarfield: SolarSystem.prototype.createStarfield,
  createGalaxies: SolarSystem.prototype.createGalaxies,
  createGalaxyTexture: SolarSystem.prototype.createGalaxyTexture,
  setSkyGain: SolarSystem.prototype.setSkyGain,
  sunVisibilityAt: SolarSystem.prototype.sunVisibilityAt,
  updatePlanetshine: SolarSystem.prototype.updatePlanetshine,
});
