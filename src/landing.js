import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { controls } from './controls';
import { dirOf } from './earthTerrain';
import { DRIFT_MS, LowFlight, SOFT_MS, STEEP } from './lowFlight';
import { MOON_SHADOW, SHADOW_GLSL, SHADOW_LAYER, patchMoonShadow } from './moonShadow';

// Landing on the Earth, the Moon, Mars, Mercury and the larger icy and rocky worlds (realistic mode, L when close
// enough) and the ground you then walk on. The autopilot comes down by itself; below 5 km the pilot can take over
// with Space (state 'hand', flown by lowFlight.js; over the Earth earthFlight.js), hover about and set the ship down
// wherever the ground is level enough, and lift off by hand the same way.
//
// Earth's ground is streamed and drawn by earthTerrain.js whether one lands or not; here only a dry, level spot on it
// is picked and the ship set down there. What follows is all the others:
//
// Under the ship a piece of the true body is built at full scale: the lie of the land from a laser altimeter's
// height map (the Moon: LRO LOLA, about 10 km a pixel; Mars: MGS MOLA, about 7 km a pixel), its colour from the
// spacecraft maps, and on top what no map that coarse shows. On the Moon: craters of every size down to a few
// metres, older ones worn shallow, fresh ones with bright ejecta, a gentle roll of the regolith, boulders. On Mars:
// rough hills of every size, worn and half-buried craters, fields of dark sand ripples, scattered rock. Square
// patches, each finer than the one round it; beyond the outermost, over the horizon, the body of the backdrop takes
// over.
//
// The Moon's light is its own: dust reflects light back towards the Sun (lunar-Lambert), so the full face looks
// flat and a low Sun throws long, hard, black shadows. Mars has air: a thin, dusty sky the colour of butterscotch
// by day and blue round the setting Sun, haze that swallows the far hills, and light from the whole sky that keeps
// the shadows a warm brown instead of black. The shadows are traced on the height field towards the Sun and kept up
// to date as it moves.
//
// The ship, landed, sits pinned to that spot of the turning body: realSim asks pin() for its position each frame.
// What stands on the ground (ship, legs, boulders, the astronaut) throws its shadow on it through a depth picture
// from the Sun (moonShadow.js), the same picture darkens the astronaut where he stands in the ship's shade.

const UNIT = 0.1;                         // ship-world units per metre (as the ship's interior)
export const CLEAR = 4.6;                 // the ship's centre over the ground, standing on its legs (m)
const RANGE_RADII = 3.45;                 // L lands from this many radii up or lower (an X flight stops 2.2 radii up)

// ----- the bodies one can land on ---------------------------------------------------------------------------

// Crater fields: one crater (or none) in each cell of a grid of this size, with this chance
const LAYERS = [
  { cell: 3200, p: 0.45 }, { cell: 1100, p: 0.5 }, { cell: 380, p: 0.55 },
  { cell: 130, p: 0.6 }, { cell: 45, p: 0.65 }, { cell: 16, p: 0.7 }, { cell: 6, p: 0.6 },
];

const BODIES = {
  Earth: {
    label: 'Erde', dative: 'der Erde', surface: 'ERDOBERFLÄCHE', R: 6371000, gravity: 9.81, ascent: 120000,
    terrain: true, maxKm: 2000,
    dust: 0x8a7a62,
    standText: 'Du stehst auf der Erde. Volle Schwere: Leertaste springt, halten zündet das Boost-Pack.',
    places: [
      ['Alpen', 46.5, 9.5, 260], ['Jungfrau-Region', 46.54, 7.98, 25], ['Zugspitze', 47.42, 10.99, 15], ['Mont Blanc', 45.83, 6.86, 20],
      ['Himalaya', 28.3, 86, 350], ['Mount Everest', 27.99, 86.93, 25], ['Sahara', 23.5, 8, 1700], ['Namib', -24.5, 15.2, 250],
      ['Grand Canyon', 36.1, -112.1, 60], ['Yosemite', 37.75, -119.55, 35], ['Death Valley', 36.4, -116.9, 70], ['Monument Valley', 36.98, -110.1, 25],
      ['Patagonien', -49.5, -71.5, 450], ['Amazonien', -4.5, -63, 1300], ['Anden', -15, -71.5, 450], ['Serengeti', -2.4, 34.8, 120],
      ['Island', 64.9, -18.6, 260], ['Grönland', 73, -41, 900], ['Antarktis', -80, 40, 2200], ['Outback', -25, 133, 900],
      ['Hawaii', 19.6, -155.5, 70], ['Kilimandscharo', -3.07, 37.35, 35], ['Fuji', 35.36, 138.73, 25], ['Ätna', 37.75, 14.99, 25],
      ['Berlin', 52.52, 13.4, 22], ['Hamburg', 53.55, 10, 18], ['München', 48.14, 11.58, 15], ['Köln', 50.94, 6.96, 13], ['Frankfurt', 50.11, 8.68, 12],
      ['Paris', 48.86, 2.35, 20], ['London', 51.51, -0.12, 28], ['Rom', 41.9, 12.5, 16], ['Dubai', 25.15, 55.25, 25], ['New York', 40.72, -73.97, 22],
      ['Rio de Janeiro', -22.93, -43.3, 25], ['Kapstadt', -33.95, 18.5, 25], ['Sydney', -33.87, 151.1, 25], ['Tokio', 35.69, 139.7, 30],
      ['San Francisco', 37.76, -122.44, 15], ['Kap Canaveral', 28.5, -80.65, 25],
      ['Deutschland', 51.1, 10.3, 330], ['Frankreich', 46.6, 2.4, 400], ['Spanien', 40.2, -3.6, 400], ['Italien', 42.8, 12.6, 250],
    ],
  },
  Moon: {
    label: 'Mond', dative: 'dem Mond', surface: 'MONDOBERFLÄCHE', R: 1737400, gravity: 1.62, ascent: 25000,
    heightUrl: '/maps/moon_height.png', colorUrl: '/maps/moon.jpg',
    // 16 bits in red (high byte) and green (low byte), metres + 10.000 over 1737.4 km (as Mars)
    height: (map, lat, lon) => sampleMap(map, lat, lon, 0) * 256 + sampleMap(map, lat, lon, 1) - 10000,
    // The patches: half their width, points along a side, the smallest crater cell they show, how far a shadow is traced
    patches: [
      { half: 36000, n: 361, minCell: 1100, trace: 40000, fade: true },
      { half: 6000, n: 401, minCell: 130, trace: 14000 },
      { half: 1000, n: 501, minCell: 16, trace: 3000 },
      // round the ship, where you walk: half a metre between points, craters down to a metre or two
      { half: 120, n: 481, minCell: 6, trace: 3000 },
    ],
    craterDensity: (alb) => 0.6 + 0.7 * smooth(0.28, 0.5, alb),
    lunar: [1.4, 0.3],                    // lunar-Lambert: Lommel-Seeliger share, Lambert share
    rockTint: [1.35, 1.32, 1.3],
    dust: 0x8f8b84,
    standText: 'Du stehst auf dem Mond. Ein Sechstel der Erdschwere: Leertaste hüpft, halten zündet das Boost-Pack.',
    places: [
      ['Landestelle Apollo 11', 0.674, 23.473, 25], ['Landestelle Apollo 17', 20.19, 30.77, 25],
      ['Tycho', -43.3, -11.2, 50], ['Kopernikus', 9.62, -20.08, 55], ['Shackleton-Krater', -89.9, 0, 40],
      ['Mare Tranquillitatis', 8.5, 31.4, 440], ['Mare Serenitatis', 28, 17.5, 350], ['Mare Crisium', 17, 59.1, 290],
      ['Mare Imbrium', 32.8, -15.6, 580], ['Oceanus Procellarum', 18.4, -57.4, 1300], ['Mare Nubium', -21.3, -16.6, 360],
      ['Südpol-Aitken-Becken', -53, -169, 1250],
    ],
  },
  Mars: {
    label: 'Mars', dative: 'dem Mars', surface: 'MARSOBERFLÄCHE', R: 3389500, gravity: 3.71, ascent: 90000,
    heightUrl: '/maps/mars_height.png', colorUrl: '/maps/mars.jpg',
    // 16 bits in red (high byte) and green (low byte), metres + 10.000 over the areoid
    height: (map, lat, lon) => sampleMap(map, lat, lon, 0) * 256 + sampleMap(map, lat, lon, 1) - 10000,
    patches: [
      { half: 150000, n: 301, minCell: 3200, minWl: 1600, trace: 60000, fade: true },
      { half: 20000, n: 321, minCell: 1100, minWl: 250, trace: 30000 },
      { half: 2500, n: 401, minCell: 130, minWl: 25, trace: 6000 },
      { half: 600, n: 401, minCell: 16, minWl: 6, trace: 3000 },
      { half: 120, n: 481, minCell: 6, minWl: 1, trace: 3000 },
    ],
    // Fewer craters than on the Moon, and worn: wind, water long ago and dust have filled most of them
    craterDensity: () => 0.42,
    worn: true,
    lunar: [0.35, 0.8],
    rockTint: [1.25, 1.08, 0.98],
    dust: 0xa8785a,
    // The dusty air: vertical optical depth from the datum per colour, the dust's single-scattering albedo (it
    // swallows blue), its forward scattering (stronger in blue: the blue glow round the Sun), scale height
    atmo: { tau: [0.48, 0.52, 0.6], omega: [0.97, 0.88, 0.7], g: [0.58, 0.66, 0.84], H: 11100, ms: 1.0 },
    standText: 'Du stehst auf dem Mars. Gut ein Drittel der Erdschwere: Leertaste hüpft, halten zündet das Boost-Pack.',
    places: [
      ['Olympus Mons', 18.65, -133.8, 320], ['Arsia Mons', -8.26, -120.1, 220], ['Pavonis Mons', 1.48, -112.96, 190],
      ['Ascraeus Mons', 11.92, -104.08, 230], ['Elysium Mons', 25.02, 147.21, 200], ['Gale-Krater (Curiosity)', -5.4, 137.8, 80],
      ['Jezero-Krater (Perseverance)', 18.38, 77.58, 25], ['Gusev-Krater (Spirit)', -14.5, 175.4, 85],
      ['Meridiani Planum (Opportunity)', -1.95, -5.53, 450], ['Chryse Planitia (Viking 1)', 22.27, -47.95, 800],
      ['Utopia Planitia', 46.7, 117.5, 1650], ['Hellas Planitia', -42.4, 70.5, 1150], ['Argyre Planitia', -49.7, -43.4, 450],
      ['Valles Marineris', -13.9, -59.2, 1500], ['Tharsis', 0, -110, 2000], ['Planum Boreum (Nordpolkappe)', 88, 15, 550],
      ['Planum Australe (Südpolkappe)', -84, 160, 550], ['Arabia Terra', 21, 6, 2200],
    ],
  },
};

// The smaller and the farther worlds share the Moon's way of building. Only Mercury has a height map here; the others'
// lie of the land is made up, in keeping with what their pictures show: craters (density), hills (their height
// against Mars's), ridges (m: the double ridges of Europa, the folds of Enceladus and Io).
const PATCHES_SMALL = [
  { half: 16000, n: 361, minCell: 380, minWl: 400, trace: 18000, fade: true },
  { half: 4000, n: 401, minCell: 130, minWl: 60, trace: 9000 },
  { half: 800, n: 501, minCell: 16, minWl: 12, trace: 2500 },
  { half: 120, n: 481, minCell: 6, minWl: 2, trace: 2500 },
];
const G_TEXT = (g) => `${(g / 9.81).toLocaleString('de-DE', { maximumFractionDigits: g < 0.5 ? 3 : 2 })} g`;

function world(name, label, dative, surface, Rkm, gravity, o) {
  BODIES[name] = {
    label, dative, surface: `${surface}OBERFLÄCHE`, R: Rkm * 1000, gravity, ascent: 25000,
    colorUrl: `/maps/${name.toLowerCase()}.jpg`,
    patches: PATCHES_SMALL,
    craterDensity: () => o.density,
    lunar: o.ice ? [0.7, 0.62] : [1.3, 0.34],
    rockTint: o.ice ? [1.1, 1.1, 1.12] : [1.35, 1.32, 1.3],
    standText: `Du stehst auf ${dative}. Schwere: ${G_TEXT(gravity)}. Leertaste hüpft, halten zündet das Boost-Pack.`,
    hills: 0.2, ridges: 0, tint: [1, 1, 1],
    ...o,
  };
}
world('Mercury', 'Merkur', 'dem Merkur', 'MERKUR', 2439.4, 3.7, {
  heightUrl: '/maps/mercury_height.png', height: BODIES.Moon.height, patches: BODIES.Moon.patches,
  density: 0.95, tint: [1, 0.93, 0.84], dust: 0x857a6c,
  places: [['Caloris-Becken', 30.5, 170.2, 775], ['Rachmaninoff', 27.6, 57.6, 145], ['Hokusai', 57.8, 16.8, 50], ['Raditladi', 27, 119, 130]],
});
world('Ceres', 'Ceres', 'Ceres', 'CERES-', 469.7, 0.284, {
  density: 0.9, hills: 0.5, tint: [0.92, 0.9, 0.86], dust: 0x74706a,
  places: [['Occator (helle Salzflecken)', 19.8, -120.7, 46], ['Ahuna Mons', -10.5, -44, 12], ['Kerwan', -10.8, 124, 142]],
});
world('Io', 'Io', 'Io', 'IO-', 1821.6, 1.796, {
  density: 0, hills: 0.25, ridges: 9, tint: [1.04, 0.95, 1.1], dust: 0xb8a458,
  places: [['Loki Patera', 13, 51.2, 100], ['Pele', -18.7, 104.7, 150], ['Prometheus', -1.5, -153.9, 60]],
});
world('Europa', 'Europa', 'Europa', 'EUROPA-', 1560.8, 1.314, {
  ice: true, density: 0.05, hills: 0.1, ridges: 60, tint: [1, 0.96, 0.88], bright: 1.3, dust: 0xc8c0b0,
  places: [['Pwyll', -25.2, 88.6, 20], ['Conamara Chaos', 9.7, 87.3, 60]],
});
world('Ganymede', 'Ganymed', 'Ganymed', 'GANYMED-', 2634.1, 1.428, {
  ice: true, density: 0.55, hills: 0.25, ridges: 45, grey: true, tint: [1, 0.95, 0.88], bright: 1.3, dust: 0x9a948a,
  places: [['Osiris', -38, -166.4, 55], ['Galileo Regio', 35.6, -137.6, 1600]],
});
world('Callisto', 'Kallisto', 'Kallisto', 'KALLISTO-', 2410.3, 1.235, {
  ice: true, density: 1, hills: 0.35, grey: true, tint: [1, 0.92, 0.82], bright: 2.4, dust: 0x7a7064,
  places: [['Valhalla', 14.7, -56, 1500], ['Asgard', 32, -139.9, 800]],
});
world('Enceladus', 'Enceladus', 'Enceladus', 'ENCELADUS-', 252.1, 0.113, {
  ice: true, density: 0.12, hills: 0.25, ridges: 50, tint: [0.97, 0.99, 1], grey: true, bright: 1.6, dust: 0xe4e8ec,
  places: [['Tigerstreifen (Südpol)', -85, 0, 70]],
});
world('Tethys', 'Tethys', 'Tethys', 'TETHYS-', 531.1, 0.146, {
  ice: true, density: 1, hills: 0.35, bright: 1.35, dust: 0xd0d0cc, places: [['Odysseus', 32.8, -128.9, 220]],
});
world('Dione', 'Dione', 'Dione', 'DIONE-', 561.4, 0.232, { ice: true, density: 0.9, hills: 0.3, ridges: 20, bright: 1.2, dust: 0xc4c4c0, places: [] });
world('Rhea', 'Rhea', 'Rhea', 'RHEA-', 763.8, 0.264, {
  ice: true, density: 1, hills: 0.35, bright: 1.2, dust: 0xc4c2bc, places: [['Inktomi', -14.1, -112.1, 25]],
});
world('Iapetus', 'Iapetus', 'Iapetus', 'IAPETUS-', 734.5, 0.223, { ice: true, density: 1, hills: 0.5, bright: 2, tint: [1, 0.95, 0.88], dust: 0x8a8070, places: [] });
world('Pluto', 'Pluto', 'Pluto', 'PLUTO-', 1188.3, 0.62, {
  ice: true, density: 0.3, hills: 0.3, ridges: 12, bright: 1.5, dust: 0xc8b49c, places: [['Sputnik Planitia', 25, 175, 500]],
});
world('Charon', 'Charon', 'Charon', 'CHARON-', 606, 0.288, {
  ice: true, density: 0.8, hills: 0.4, tint: [0.96, 0.92, 0.88], dust: 0x8c8680, places: [['Mordor Macula', 75, 0, 240]],
});

const PADS = [[0, 0], [-2.6, -3.2], [2.6, -3.2], [-2.6, 6], [2.6, 6]];   // the legs, in the ship's metres
const HAND_KM = 5;            // the pilot may take over below this height (km)
const AWAY_KM = 7;            // and above this the ship is free again

// ----- hashing and noise (plain integer hashes: the same numbers every landing at the same spot) --------------

function hash3(i, j, k) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(k | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, z, seed) {
  const i = Math.floor(x), j = Math.floor(z);
  const fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash3(i, j, seed), b = hash3(i + 1, j, seed), c = hash3(i, j + 1, seed), d = hash3(i + 1, j + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// A crater's profile: s = distance over its radius, D its diameter, a how fresh (worn ones shallow)
function craterHeight(s, D, a) {
  if (s >= 2.4) return 0;
  const depth = 0.19 * D * a, rim = 0.035 * D * a;
  if (s < 1) {
    let h = depth * (s * s - 1) + rim * s ** 6;
    // big craters have flat floors
    if (D > 700) h = Math.max(h, -depth * 0.72);
    return h;
  }
  return rim * s ** -4 * (1 - smooth(1.6, 2.4, s));
}

// ----- the maps (loaded once per body) ------------------------------------------------------------------------

function loadPixels(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      resolve({ w: img.width, h: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data });
    };
    img.onerror = reject;
    img.src = url;
  });
}

// Bilinear sample of a map at latitude / east longitude (radians); channel c
function sampleMap(map, lat, lon, c) {
  const u = ((lon / (2 * Math.PI) + 0.5) % 1 + 1) % 1 * map.w - 0.5;
  const v = THREE.MathUtils.clamp((0.5 - lat / Math.PI) * map.h - 0.5, 0, map.h - 1.001);
  const x0 = Math.floor(u), y0 = Math.floor(v);
  const fx = u - x0, fy = v - y0;
  const px = (x, y) => map.data[((y * map.w) + ((x % map.w) + map.w) % map.w) * 4 + c];
  const a = px(x0, y0), b = px(x0 + 1, y0), d = px(x0, y0 + 1), e = px(x0 + 1, y0 + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
}

// ----- the dusty sky of Mars (the same sums in the shaders and here, for the light on the ship) --------------

// Air mass along a ray of elevation sine s through an atmosphere of scale height H on a round planet (about 22 at
// the horizon for Mars)
function airmass(s, c) {
  return 1 / (0.5 * s + Math.sqrt(0.25 * s * s + c * c));
}

const SKY_GLSL = /* glsl */ `
uniform vec3 uTau;
uniform vec3 uOmega;
uniform vec3 uG;
uniform float uHs;
uniform float uMs;
uniform float uAirC;
uniform float uCamH;
uniform vec3 uIso;
float airmass(float s) { return 1.0 / (0.5 * s + sqrt(0.25 * s * s + uAirC * uAirC)); }
vec3 hgPhase(float mu, vec3 g) {
  vec3 g2 = g * g;
  return (1.0 - g2) / (12.566371 * pow(1.0 + g2 - 2.0 * g * mu, vec3(1.5)));
}
// Sunlight left at height h (m over the datum)
vec3 sunAt(float h) {
  float s = uSun.y;
  return exp(-uTau * exp(-h / uHs) * airmass(s)) * smoothstep(-0.012, 0.006, s);
}
// Sky light from height h along rd (local, y up); tv: what of the light from behind gets through
vec3 skyL(vec3 rd, float h, out vec3 tv) {
  vec3 tau = uTau * exp(-h / uHs);
  float s = uSun.y;
  float mv = airmass(max(rd.y, 0.0)), ms = airmass(s);
  vec3 Ts = exp(-tau * ms), Tv = exp(-tau * mv);
  tv = Tv;
  float d = mv - ms;
  vec3 path = abs(d) > 1e-3 ? mv / d * (Ts - Tv) : tau * mv * Ts;
  float lit = smoothstep(-0.2, 0.02, s);
  vec3 single = uOmega * hgPhase(dot(rd, uSun), uG) * path;
  // the light scattered many times: as much as lights the ground, brighter towards the horizon
  vec3 multi = uIso * (1.0 - Tv) / max(1.0 - exp(-tau), vec3(1e-3)) * uMs;
  return uSunI * (3.14159 * single * lit + multi);
}
`;

// ----- the shader: lunar-Lambert light, traced shadows, fine grain close up; on Mars sky light and haze -------

const VERT = `
attribute float aShadow;
varying vec3 vN;
varying vec3 vP;
varying vec3 vC;
varying float vS;
varying vec3 vShView;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vShView = (modelViewMatrix * vec4(position, 1.0)).xyz;
  vN = normal;
  vP = position;
  vC = color;
  vS = aShadow;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const FRAG = `
uniform vec3 uSun;
uniform float uSunI;
uniform vec3 uEarth;
uniform float uEarthI;
uniform vec3 uCam;
uniform float uHole;
uniform vec2 uHoleC;
uniform vec2 uLunar;
uniform float uR;
#ifdef ATMO
uniform vec3 uSkyE;
uniform vec3 uBounce;
uniform vec3 uBeam;
uniform vec3 uCirc;
#endif
varying vec3 vN;
varying vec3 vP;
varying vec3 vC;
varying float vS;
varying vec3 vShView;
#include <common>
#include <logdepthbuf_pars_fragment>
${SHADOW_GLSL}
#ifdef ATMO
${SKY_GLSL}
#endif
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y);
}
// the slope of the regolith's grain, a few scales from a hand's width to a few metres
vec2 grain(vec2 p) {
  vec2 g = vec2(0.0);
  float a = 0.5, s = 0.45;
  for (int k = 0; k < 4; k++) {
    float e = 0.05 / s;
    float c = vnoise(p * s);
    g += a * vec2(vnoise((p + vec2(e, 0.0)) * s) - c, vnoise((p + vec2(0.0, e)) * s) - c) / e;
    s *= 2.3;
    a *= 0.55;
  }
  return g;
}
void main() {
  #include <logdepthbuf_fragment>
  if (uHole > 0.0 && max(abs(vP.x - uHoleC.x), abs(vP.z - uHoleC.y)) < uHole) discard;
  vec3 n = normalize(vN);
  vec3 toCam = uCam - vP;
  float dist = length(toCam);
  float near = 1.0 - smoothstep(25.0, 260.0, dist);
  if (near > 0.0) {
    vec2 g = grain(vP.xz);
    n = normalize(n + vec3(-g.x, 0.0, -g.y) * 0.11 * near);
  }
  vec3 v = toCam / dist;
  float ci = max(dot(n, uSun), 0.0);
  float ce = max(dot(n, v), 0.03);
  // lunar-Lambert: Lommel-Seeliger and Lambert mixed
  float refl = uLunar.x * ci / (ci + ce) + uLunar.y * ci;
  // fine speckle in the albedo near by
  float speck = mix(1.0, 0.82 + 0.36 * vnoise(vP.xz * 3.1), near);
  float shade = vS * moonShadow(vShView);
#ifdef ATMO
  // height over the datum (the patch bends away with the curvature)
  float hP = vP.y + dot(vP.xz, vP.xz) / (2.0 * uR);
  vec3 direct = uSunI * uBeam * refl * shade;
  // the whole sky's light, and a little thrown back up off the ground
  vec3 sky = uSkyE * (0.6 + 0.4 * n.y) + uBounce * (0.5 - 0.5 * n.y);
  // the bright glow round the Sun: wide, so it casts no hard shadow, but it lights what faces the Sun more
  vec3 lobe = normalize(uSun + vec3(0.0, 0.6, 0.0));
  sky += uCirc * max(0.2 + 0.8 * dot(n, lobe), 0.0) / (0.2 + 0.8 * lobe.y);
  vec3 col = vC * speck * (direct + sky);
  // Haze between here and the eye: as much of the far ground lost as sky light gained
  float dh = hP - uCamH;
  float dens = abs(dh) > 1.0 ? uHs * (exp(-uCamH / uHs) - exp(-hP / uHs)) / dh : exp(-hP / uHs);
  vec3 T = exp(-uTau / uHs * dist * dens);
  vec3 dir = -v;
  dir.y = max(dir.y, 0.02);
  vec3 tv;
  vec3 L = skyL(normalize(dir), uCamH, tv);
  col = col * T + L * min((1.0 - T) / max(1.0 - tv, vec3(0.02)), vec3(1.0));
#else
  vec3 col = vC * speck * (uSunI * refl * shade + uEarthI * max(dot(n, uEarth), 0.0));
#endif
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// The sky round the camera on Mars: drawn first, over the black of space by day, letting the stars through at night
const DOME_VERT = `
varying vec3 vDir;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const DOME_FRAG = `
uniform vec3 uSun;
uniform float uSunI;
uniform float uSunCos;
uniform vec3 uGround;
varying vec3 vDir;
#include <common>
#include <logdepthbuf_pars_fragment>
${SKY_GLSL}
void main() {
  #include <logdepthbuf_fragment>
  vec3 rd = normalize(vDir);
  // how much air there is about the camera: nothing of the dome left high above
  float air = smoothstep(0.015, 0.25, exp(-uCamH / uHs));
  vec3 tv;
  vec3 col;
  float alpha;
  if (rd.y > -0.015) {
    col = skyL(rd, uCamH, tv);
    // the Sun's disc, dimmed and reddened by the dust
    float mu = dot(rd, uSun);
    float disc = smoothstep(uSunCos - 0.000012, uSunCos + 0.000006, mu);
    col += uSunI * 14.0 * disc * sunAt(uCamH);
    // By day the sky hides the stars; at night it only dims them
    float day = smoothstep(-0.17, -0.03, uSun.y);
    alpha = max(1.0 - dot(tv, vec3(1.0 / 3.0)), day * air);
  } else {
    // where no patch of ground covers (far past the horizon): hazy ground
    vec3 h = vec3(rd.x, 0.02, rd.z);
    col = skyL(normalize(h), uCamH, tv) * 0.85 + uGround;
    alpha = air;
  }
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _c = new THREE.Color();
const _q2 = new THREE.Quaternion();
const _y = new THREE.Vector3(0, 1, 0);
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _o = {};

// Named places of the Earth: [name, latitude, longitude, reach (km)] (also the travel list, earthTour.js)
export const EARTH_PLACES = BODIES.Earth.places;

export class Lander {
  constructor(sim, { km, l2r }) {
    this.sim = sim;
    this.game = sim.game;
    this.km = km;
    this.l2r = l2r;
    this.state = 'off';          // 'descent' | 'landed' | 'ascent' | 'hand'
    this.px = this.pz = 0;       // where the ship is, east and south of the site (m); its height is alt
    this.yaw = 0;                // landed by hand: the nose's bearing in the site's frame
    this.low = new LowFlight();
    this.handVel = new THREE.Vector3();   // m/s over the ground, world axes
    this.spinVec = new THREE.Vector3();   // the body's turn (rad/s, world)
    this.byHand = false;
    this.settle = 1;             // just set down: 0..1 while the ship levels out on its legs
    this.noGround = '';
    this.rockSite = [];
    this.group = new THREE.Group();
    this.group.scale.setScalar(UNIT);
    this.group.visible = false;
    this.game.scene.add(this.group);
    this.patches = [];
    this.siteNow = new THREE.Vector3();   // where the ship is on its way there (Earth: it may glide to the coast)
    this.heading = 0;                     // Earth: the bearing the nose keeps
    this.siteB = new THREE.Vector3();     // the landing site: up, in the body's own turning frame
    this.basis = new THREE.Quaternion();  // the site's east / up / south in the world
    this.up = new THREE.Vector3();
    this.siteReal = new THREE.Vector3();
    this.alt = 0;                         // ship centre over the site's ground (m)
    this.hSite = 0;
    this.legK = 0;
    this.maps = {};                       // per body: { height, color }
    this.mapsLoading = {};
    this.cfg = BODIES.Moon;
    this.body = null;
    this.e0k = 1;                         // sunlight here over sunlight at 1 AU, unshadowed (from lightShip)
    this.skyE = new THREE.Vector3();
    this.bounce = new THREE.Vector3();
    this.beam = new THREE.Vector3();
    this.circ = new THREE.Vector3();
    this.skyTimer = 0;
    this.adapt = 1;                       // the eye's adaptation to a dim sky (dusk on Mars)
    this.adaptTarget = 1;
    this.legs = this.buildLegs();
    this.game.scene.add(this.legs);
    this.setupShadow();
    this.buildDome();
    // The sky's light on ship, legs, boulders and astronaut (Mars); always in the scene so no shader recompiles
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 0);
    this.game.scene.add(this.hemi);
    this.sunLocal = new THREE.Vector3(0, 1, 0);
  }

  material(hole) {
    const c = this.cfg;
    const a = c.atmo;
    const uniforms = {
      uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunI: { value: 2.2 },
      uEarth: { value: new THREE.Vector3(0, 1, 0) }, uEarthI: { value: 0 },
      uCam: { value: new THREE.Vector3() }, uHole: { value: hole }, uHoleC: { value: new THREE.Vector2() },
      uLunar: { value: new THREE.Vector2(c.lunar[0], c.lunar[1]) },
      uR: { value: c.R },
      ...MOON_SHADOW,
    };
    if (a) Object.assign(uniforms, this.skyUniforms, { uSkyE: { value: this.skyE }, uBounce: { value: this.bounce }, uBeam: { value: this.beam }, uCirc: { value: this.circ } });
    return new THREE.ShaderMaterial({
      vertexColors: true,
      defines: a ? { ATMO: '' } : {},
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
    });
  }

  get active() {
    return this.state !== 'off';
  }

  // ----- when L may be pressed -----------------------------------------------------------------

  altitudeKm(body = this.body) {
    return (body.group.position.distanceTo(this.sim.shipPos) - body.radius) * this.km;
  }

  // The body one could set down on from here: the nearest of those with ground to land on, close enough
  candidate() {
    let best = null;
    let alt = Infinity;
    for (const name of Object.keys(BODIES)) {
      const b = this.sim.planets.find((p) => p.name === name);
      if (!b) continue;
      const a = this.altitudeKm(b);
      if (a < (BODIES[name].maxKm || (b.radius * this.km) * RANGE_RADII) && a < alt) {
        best = b;
        alt = a;
      }
    }
    return best;
  }

  canLand() {
    const g = this.game;
    return this.state === 'off' && !this.sim.goto && !this.sim.crafts.docked && g.flying() && !g.onFoot.active && !!this.candidate();
  }

  // Whether this target (a body's proxy) is one L would land on now
  canLandOn(target) {
    if (!this.canLand()) return false;
    const b = this.candidate();
    return !!b && target === b.proxy;
  }

  // "Auf dem Mars landen"
  landPrompt() {
    const b = this.candidate();
    return b ? `Auf ${BODIES[b.name].dative} landen` : '';
  }

  get label() {
    return this.cfg.label;
  }

  get surfaceTitle() {
    return this.cfg.surface;
  }

  get gravity() {
    return this.cfg.gravity;
  }

  get dustColor() {
    return this.cfg.dust;
  }

  get standText() {
    return this.cfg.standText;
  }

  // L: land when near, lift off when down; false if L means nothing here (it vents the reactor then)
  handleKey() {
    const g = this.game;
    if (this.state === 'landed') {
      if (g.onFoot.active) {
        g.hud.toast('Erst zurück an den Pilotensitz, dann abheben', 'info');
        return true;
      }
      this.liftOff();
      return true;
    }
    if (this.state === 'hand') {
      this.handBack();
      return true;
    }
    if (this.state !== 'off') return true;
    if (this.canLand()) {
      this.land(this.candidate());
      return true;
    }
    return false;
  }

  // ----- landing ---------------------------------------------------------------------------------

  async land(body) {
    const sim = this.sim;
    const g = this.game;
    this.body = body;
    this.cfg = BODIES[body.name];
    this.R = this.cfg.R;
    sim.setFrame(body);
    // The site straight under the ship, in the body's own frame
    const qm = this.bodyQuat(_q);
    this.siteB.copy(sim.shipPos).sub(body.group.position).normalize().applyQuaternion(qm.invert());
    const lat = Math.asin(THREE.MathUtils.clamp(this.siteB.y, -1, 1));
    const lon = -Math.atan2(this.siteB.z, this.siteB.x);
    this.lat = lat;
    this.lon = lon;
    this.siteNow.copy(this.siteB);
    this.heading = 0;
    this.px = this.pz = this.yaw = 0;
    this.byHand = false;
    this.tapsSeen = controls.liftTaps || 0;
    if (this.cfg.terrain && !this.pickLand()) return;
    this.state = 'descent';
    this.startAlt = this.altitudeKm() * 1000;
    this.fromQuat = g.ship.quaternion.clone();
    this.t = 0;
    this.hSite = 0;
    this.ready = false;
    this.legK = 0;
    g.hud.toast(`Landeanflug: ${this.placeName()}`, 'info');
    if (this.cfg.terrain) {
      this.dur = THREE.MathUtils.clamp(8 + Math.log10(Math.max(this.startAlt, 100) / 100) * 3.4, 9, 24);
      this.hullShadows();
      return;
    }
    const name = body.name;
    if (!this.maps[name]) {
      this.mapsLoading[name] = this.mapsLoading[name] || Promise.all([this.cfg.heightUrl ? loadPixels(this.cfg.heightUrl) : null, loadPixels(this.cfg.colorUrl)]);
      try {
        const [height, color] = await this.mapsLoading[name];
        this.maps[name] = { height, color };
      } catch (e) {
        this.mapsLoading[name] = null;
        this.state = 'off';
        g.hud.toast(`Landung abgebrochen: Karten von ${this.cfg.label} fehlen`, 'warn');
        return;
      }
    }
    if (this.state !== 'descent' || this.body !== body) return;
    this.mapSet = this.maps[name];
    this.seed = (Math.round(lat * 573) * 7919 + Math.round(lon * 573)) | 0;
    this.hSite = this.macroHeight(0, 0);
    this.density = this.cfg.craterDensity(this.macroAlbedo(0, 0)[0]);
    this.dur = THREE.MathUtils.clamp(5 + Math.log10(Math.max(this.startAlt, 100) / 100) * 2.4, 6, 16);
    // Mars: a little longer, down through the air
    if (this.cfg.atmo) this.dur += 3;
    this.windDir = hash3(7, 7, this.seed) * Math.PI;
    this.buildJob = this.buildAll();
    this.hullShadows();
  }

  // the ship's solid hull throws a shadow (not its glass, glows and lamps)
  hullShadows() {
    this.game.ship.mesh.traverse((o) => {
      const m = o.material;
      if (o.isMesh && m && !m.transparent && m.blending !== THREE.AdditiveBlending) o.layers.enable(SHADOW_LAYER);
    });
  }

  // ----- Earth: a dry, level spot ------------------------------------------------------------------------------

  // Open water at a place: from the satellite's picture where it is loaded, else from the globe's map
  isSea(lat, lon) {
    const w = this.sim.terrain.waterAt(lat, lon);
    if (w !== null) return w > 0.4;
    const tex = this.body.body.uniforms.uColorMap.value;
    const img = tex && tex.image;
    if (!img || !img.data) return false;
    const x = Math.floor((((lon / (2 * Math.PI) + 0.5) % 1) + 1) % 1 * img.width);
    const y = THREE.MathUtils.clamp(Math.floor((0.5 - lat / Math.PI) * img.height), 0, img.height - 1);
    return img.data[((img.height - 1 - y) * img.width + (img.width - 1 - x)) * 4 + 3] > 110;
  }

  setSite(lat, lon) {
    this.lat = lat;
    this.lon = lon;
    dirOf(lat, lon, this.siteB);
    this.sim.terrain.focus = { dir: this.siteB.clone(), h: this.sim.terrain.heightAt(lat, lon) };
  }

  // The nearest land to the site within km, in rings; null: only sea
  nearestLand(km, from) {
    const la = this.lat, lo = this.lon;
    for (let d = from; d <= km; d *= 1.18) {
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2 + d;
        const lat = la + (d * 1000 * Math.cos(a)) / this.R;
        if (Math.abs(lat) > 1.48) continue;
        const lon = lo + (d * 1000 * Math.sin(a)) / (this.R * Math.cos(la));
        if (!this.isSea(lat, lon)) return [lat, lon];
      }
    }
    return null;
  }

  // Where to come down: straight below, or on the nearest coast in reach; false if there is nothing but sea
  pickLand() {
    const g = this.game;
    const fly = this.altitudeKm();
    if (Math.abs(this.lat) > 1.47) {
      g.hud.toast('So nah am Pol geht keine Landung', 'warn');
      return false;
    }
    if (this.isSea(this.lat, this.lon)) {
      const at = this.nearestLand(Math.max(25, fly * 1.3), 1);
      if (!at) {
        g.hud.toast('Unter dir ist nur Meer · für die Landung näher an Land fliegen', 'warn');
        return false;
      }
      [this.lat, this.lon] = at;
    }
    this.setSite(this.lat, this.lon);
    this.refined = false;
    this.waited = 0;
    this.baseNow = null;
    // the nose keeps its bearing
    const qm = this.bodyQuat(_q);
    const up = _v.copy(this.siteB).applyQuaternion(qm);
    const east = _w.set(0, 1, 0).applyQuaternion(qm).cross(up).normalize().clone();
    const north = up.clone().cross(east);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(g.ship.quaternion);
    const e = fwd.dot(east), n = fwd.dot(north);
    this.heading = Math.hypot(e, n) > 0.05 ? Math.atan2(e, n) : 0;
    return true;
  }

  // Each frame of the descent: once the pieces about the site are there, a level and dry spot close by; once the
  // finest are, the ground counts as ready
  prepareTerrain(dt) {
    const T = this.sim.terrain;
    this.hSite = T.heightAt(this.lat, this.lon);
    T.focus.h = this.hSite;
    this.waited += dt;
    // (the houses first, so as not to come down on one)
    if (!this.refined && T.lastZ >= 14 && (this.waited > 9 || this.sim.city.knows(this.lat, this.lon))) {
      this.refined = true;
      if (this.isSea(this.lat, this.lon)) {
        const at = this.nearestLand(12, 0.05);
        if (at) {
          this.setSite(at[0], at[1]);
          return;
        }
      }
      let best = Infinity;
      let site = null;
      for (let i = 0; i < 260; i++) {
        const d = 520 * Math.sqrt(i / 260), a = i * 2.39996;
        const lat = this.lat + (d * Math.cos(a)) / this.R, lon = this.lon + (d * Math.sin(a)) / (this.R * Math.cos(this.lat));
        // a good way from the water
        let shore = this.isSea(lat, lon);
        // nor on a house or in its shadow
        const C = this.sim.city;
        for (let k = 0; k < 8 && !shore; k++) shore = C.roofAt(lat + (13 * Math.cos(k * 0.785)) / this.R, lon + (13 * Math.sin(k * 0.785)) / (this.R * Math.cos(lat))) > -Infinity;
        if (!shore && C.roofAt(lat, lon) > -Infinity) shore = true;
        for (let k = 0; k < 6 && !shore; k++) shore = this.isSea(lat + (70 * Math.cos(k * 1.047)) / this.R, lon + (70 * Math.sin(k * 1.047)) / (this.R * Math.cos(lat)));
        if (shore) continue;
        const s = 14 / this.R, se = s / Math.cos(lat);
        const tilt = Math.hypot(T.heightAt(lat + s, lon) - T.heightAt(lat - s, lon), T.heightAt(lat, lon + se) - T.heightAt(lat, lon - se)) / 28;
        const score = tilt + d * 0.00015;
        if (score < best) {
          best = score;
          site = [lat, lon];
        }
      }
      if (site) this.setSite(site[0], site[1]);
      return;
    }
    const settled = this.siteNow.angleTo(this.siteB) * this.R < 0.5;
    const z = T.lastZ;
    if (settled && this.refined && (z >= 19 || (this.waited > 25 && z >= 8))) {
      this.siteNow.copy(this.siteB);
      this.hGround = this.standHeight();
      this.hSite = this.hGround;
      this.rockList = [];
      this.ready = true;
    } else if (this.waited > 45 && z < 8) {
      this.finish('Landung abgebrochen: das Gelände lädt nicht (Internetverbindung?)', 'warn');
    }
  }

  liftOff() {
    this.byHand = false;
    this.fromQuat = this.game.ship.quaternion.clone();
    this.hSite = this.hGround;
    this.state = 'ascent';
    this.t = 0;
    this.fromAlt = this.alt;
    this.game.hud.toast('Abheben', 'info');
  }

  // Latitude and longitude, and the named place the site lies in (the smallest that holds it)
  placeName() {
    const d = (r) => Math.abs(r * THREE.MathUtils.RAD2DEG).toFixed(1).replace('.', ',');
    const [lat, lon] = this.latLon(this.px, this.pz);
    const at = `${d(lat)}° ${lat >= 0 ? 'N' : 'S'} · ${d(lon)}° ${lon >= 0 ? 'O' : 'W'}`;
    const R = this.cfg.R / 1000;
    let best = null;
    let bestR = Infinity;
    for (const [name, la, lo, r] of this.cfg.places || []) {
      const p1 = la * THREE.MathUtils.DEG2RAD, l1 = lo * THREE.MathUtils.DEG2RAD;
      const c = Math.sin(lat) * Math.sin(p1) + Math.cos(lat) * Math.cos(p1) * Math.cos(lon - l1);
      const km = Math.acos(THREE.MathUtils.clamp(c, -1, 1)) * R;
      if (km < r && r < bestR) {
        best = name;
        bestR = r;
      }
    }
    return best ? `${best} · ${at}` : at;
  }

  bodyQuat(out) {
    const mesh = this.body.body.mesh;
    mesh.updateWorldMatrix(true, false);
    return mesh.getWorldQuaternion(out);
  }

  // ----- the ground -------------------------------------------------------------------------------

  // local metres (x east, z south) to latitude / east longitude
  latLon(x, z) {
    if (this.cfg.terrain) {
      // right and back of the ship, turned to east and north
      const c = Math.cos(this.heading), s = Math.sin(this.heading);
      const e = x * c - z * s, n = -x * s - z * c;
      return [this.lat + n / this.R, this.lon + e / (this.R * Math.cos(this.lat))];
    }
    const lat = this.lat - z / this.R;
    const lon = this.lon + x / (this.R * Math.max(0.05, Math.cos(this.lat)));
    return [lat, lon];
  }

  macroHeight(x, z) {
    const [lat, lon] = this.latLon(x, z);
    return this.cfg.height ? this.cfg.height(this.mapSet.height, lat, lon) : 0;
  }

  macroAlbedo(x, z) {
    const [lat, lon] = this.latLon(x, z);
    const m = this.mapSet.color;
    const a = [sampleMap(m, lat, lon, 0) / 255, sampleMap(m, lat, lon, 1) / 255, sampleMap(m, lat, lon, 2) / 255];
    const t = this.cfg.tint;
    if (!t) return a;
    if (this.cfg.grey) a[0] = a[1] = a[2] = (a[0] + a[1] + a[2]) / 3;
    const k = this.cfg.bright || 1;
    return [a[0] * t[0] * k, a[1] * t[1] * k, a[2] * t[2] * k];
  }

  // Height (m over the mean radius) and brightness at a point, with craters down to minCell; on Mars also hills
  // down to the wavelength minWl and dark sand (out.sand 0..1)
  sample(x, z, P, out) {
    const minCell = P.minCell;
    const worn = this.cfg.worn;
    let h = this.macroHeight(x, z);
    let bright = 0;
    let sand = 0;
    if (worn) {
      // Rough land of every size the height map is too coarse to show: hills a few tens of metres high a few
      // kilometres apart, down to knobs a few centimetres high; some regions rougher than others
      const rough = 0.45 + 1.1 * valueNoise(x / 23000, z / 23000, this.seed + 11);
      let wl = 3200;
      let o = 0;
      while (wl >= P.minWl) {
        h += (valueNoise(x / wl, z / wl, this.seed + 20 + o) - 0.5) * 2 * 0.148 * wl ** 0.7 * rough;
        wl *= 0.5;
        o++;
      }
      // Dark sand gathered into fields of ripples across the wind
      sand = smooth(0.52, 0.72, valueNoise(x / 1400, z / 1400, this.seed + 40) + 0.25 * (valueNoise(x / 260, z / 260, this.seed + 41) - 0.5));
      if (sand > 0 && P.minWl < 30) {
        const ca = Math.cos(this.windDir), sa = Math.sin(this.windDir);
        const u = x * ca + z * sa + (valueNoise(x / 180, z / 180, this.seed + 42) - 0.5) * 60;
        const wl2 = 34 + 10 * valueNoise(x / 400, z / 400, this.seed + 43);
        const f = ((u / wl2) % 1 + 1) % 1;
        // a gentle slope up wind, a steep slip face down wind
        const prof = f < 0.72 ? f / 0.72 : (1 - f) / 0.28;
        h += sand * 1.3 * (prof * prof * (3 - 2 * prof) - 0.5);
        if (P.minWl < 2) {
          const f2 = ((u / 2.6 + valueNoise(x / 9, z / 9, this.seed + 44) * 1.4) % 1 + 1) % 1;
          h += sand * 0.06 * Math.sin(f2 * Math.PI * 2);
        }
      }
    } else {
      // the regolith's slow roll
      h += (valueNoise(x / 900, z / 900, this.seed + 1) - 0.5) * 14 + (valueNoise(x / 210, z / 210, this.seed + 2) - 0.5) * 3.2;
      const { hills, ridges } = this.cfg;
      if (hills) {
        for (let wl = 3200, o = 0; wl >= (P.minWl || P.minCell * 0.6); wl *= 0.5, o++) {
          h += (valueNoise(x / wl, z / wl, this.seed + 20 + o) - 0.5) * 0.3 * wl ** 0.7 * hills;
        }
      }
      if (ridges) {
        // long ridges, in pairs with a groove between them, crossing at random
        for (let i = 0; i < 2; i++) {
          const wl = i ? 700 : 2600;
          const d = Math.abs(valueNoise((x + z * (i ? 0.7 : -0.4)) / wl, (z - x * (i ? 0.7 : -0.4)) / (wl * 3.5), this.seed + 60 + i) - 0.5);
          h += ridges * (i ? 0.25 : 1) * (Math.exp(-((d / 0.05) ** 2)) - 0.55 * Math.exp(-((d / 0.014) ** 2)));
        }
      }
    }
    for (let L = 0; L < LAYERS.length; L++) {
      const { cell, p } = LAYERS[L];
      if (cell < minCell) break;
      const ci = Math.floor(x / cell), cj = Math.floor(z / cell);
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          const i = ci + di, j = cj + dj;
          if (hash3(i, j, this.seed + L * 31) > p * this.density) continue;
          const cx = (i + 0.15 + 0.7 * hash3(i, j, this.seed + L * 31 + 1)) * cell;
          const cz = (j + 0.15 + 0.7 * hash3(i, j, this.seed + L * 31 + 2)) * cell;
          const R = cell * (0.12 + 0.3 * hash3(i, j, this.seed + L * 31 + 3));
          const dx = x - cx, dz = z - cz;
          const d2 = dx * dx + dz * dz;
          if (d2 > 5.76 * R * R) continue;
          const s = Math.sqrt(d2) / R;
          let a = 0.25 + 0.75 * hash3(i, j, this.seed + L * 31 + 4) ** 1.6;
          // Mars: worn down and half filled
          if (worn) a *= 0.55;
          h += craterHeight(s, 2 * R, a);
          if (!worn && a > 0.8) bright += ((a - 0.8) / 0.2) * (s < 1 ? 0.35 : 0.5 * Math.exp(-(s - 1) * 2.2));
          // sand collects in the floors of small craters
          if (worn && s < 0.8 && R < 60) sand = Math.max(sand, 0.7 * (1 - s / 0.8));
        }
      }
    }
    out.h = h;
    out.bright = bright;
    out.sand = sand;
    return out;
  }

  // The colour of the ground at a point (linear)
  groundColor(x, z, s, col, k) {
    const alb = this.macroAlbedo(x, z);
    if (this.cfg.worn) {
      // bright dust and darker, greyer basalt sand, mottled
      const mot = 0.86 + 0.28 * valueNoise(x / 70, z / 70, this.seed + 50) + 0.1 * (valueNoise(x / 7, z / 7, this.seed + 51) - 0.5);
      const sd = s.sand * 0.75;
      // the maps from orbit are dim and a little grey: the ground as a rover's camera shows it
      const tint = [1.42 * (1 - sd * 0.42), 1.3 * (1 - sd * 0.5), 1.18 * (1 - sd * 0.5)];
      for (let ch = 0; ch < 3; ch++) col[k * 3 + ch] = Math.min(1, (alb[ch] * tint[ch] * mot) ** 2.2);
      return;
    }
    const b = 1 + s.bright;
    for (let ch = 0; ch < 3; ch++) col[k * 3 + ch] = Math.min(1, (alb[ch] * b) ** 2.2);
  }

  // Builds the patches a few rows a frame (a generator: next() each frame until done)
  *buildAll() {
    this.disposePatches();
    for (let pi = 0; pi < this.cfg.patches.length; pi++) {
      this.patches.push(yield* this.buildPatch(pi, 0, 0));
      yield;
    }
    this.linkPatches();
    this.buildRocks();
    this.hGround = this.standHeight();
    this.ready = true;
    this.shadowSun = null;
  }

  // The highest of the ship's pads where it is (site metres)
  standHeight() {
    return Math.max(...PADS.map(([x, z]) => this.heightAt(...this.toSite(x, z))));
  }

  // A place in the ship's own metres (right, back) to the site's (east, south)
  toSite(x, z) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return [this.px + x * c - z * s, this.pz + x * s + z * c];
  }

  // One patch round (cx, cz)
  *buildPatch(pi, cx, cz) {
    const s = { h: 0, bright: 0, sand: 0 };
    const PATCHES = this.cfg.patches;
    const P = PATCHES[pi];
    const old = this.patches[pi];
    const n = P.n, half = P.half, step = (2 * half) / (n - 1);
    const pos = new Float32Array(n * n * 3);
    const col = new Float32Array(n * n * 3);
    const heights = new Float32Array(n * n);
    const shadow = new Float32Array(n * n).fill(1);
    for (let r = 0; r < n; r++) {
      const z = cz - half + r * step;
      for (let c = 0; c < n; c++) {
        const x = cx - half + c * step;
        this.sample(x, z, P, s);
        let h = s.h;
        // The outermost patch fades into the body of the backdrop at its edge
        if (P.fade) h *= 1 - smooth(0.55, 0.97, Math.max(Math.abs(x), Math.abs(z)) / half);
        h -= (x * x + z * z) / (2 * this.R);
        const k = r * n + c;
        heights[k] = h;
        // a skirt round the finer patches, hiding any crack against the coarser one beneath
        const edge = !P.fade && (r === 0 || c === 0 || r === n - 1 || c === n - 1);
        pos[k * 3] = x;
        pos[k * 3 + 1] = h - (edge ? step * 2 : 0);
        pos[k * 3 + 2] = z;
        this.groundColor(x, z, s, col, k);
        if (old) shadow[k] = this.shadeSite(x, z);
      }
      if (r % 24 === 23) yield;
    }
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let q = 0;
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n - 1; c++) {
        const a = r * n + c, b = a + 1, d = a + n, e = d + 1;
        idx[q++] = a; idx[q++] = d; idx[q++] = b;
        idx[q++] = b; idx[q++] = d; idx[q++] = e;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aShadow', new THREE.BufferAttribute(shadow, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const next = PATCHES[pi + 1];
    const mat = this.material(next ? next.half - step * 0.5 : 0);
    // the coarser patch yields where they overlap
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = 2 * (PATCHES.length - pi);
    mat.polygonOffsetUnits = 2 * (PATCHES.length - pi);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return { ...P, cx, cz, step, heights, mesh, shadow };
  }

  // The finer patches keep up with a ship flown by hand, one at a time, the coarse ones first
  followPatches(dt) {
    if (!this.ready || this.cfg.terrain) return;
    if (!this.followJob) {
      const landed = this.state === 'landed';
      for (let pi = 1; pi < this.patches.length; pi++) {
        const P = this.patches[pi];
        if (Math.max(Math.abs(this.px - P.cx), Math.abs(this.pz - P.cz)) < P.half * (landed ? 0.2 : 0.35) || this.over > P.half * 6) continue;
        // a little ahead of where it is going
        const v = _p.copy(this.handVel).applyQuaternion(_q2.copy(this.basis).invert()).multiplyScalar(landed ? 0 : 0.9).clampLength(0, P.half * 0.4);
        const grid = this.patches[pi - 1].step;
        this.followAt = pi;
        this.followJob = this.buildPatch(pi, Math.round((this.px + v.x) / grid) * grid, Math.round((this.pz + v.z) / grid) * grid);
        break;
      }
      if (!this.followJob) return;
    }
    const step = this.followJob.next();
    if (!step.done) return;
    this.followJob = null;
    const pi = this.followAt;
    const old = this.patches[pi];
    this.group.remove(old.mesh);
    old.mesh.geometry.dispose();
    old.mesh.material.dispose();
    this.patches[pi] = step.value;
    this.linkPatches();
    this.shadowSun = null;
  }

  // Everyone's hole lies under the next finer patch
  linkPatches() {
    this.patches.forEach((P, i) => {
      const next = this.patches[i + 1];
      if (next) P.mesh.material.uniforms.uHoleC.value.set(next.cx, next.cz);
      if (P.mesh.parent !== this.group) this.group.add(P.mesh);
    });
  }

  disposePatches() {
    this.patches.forEach((p) => {
      this.group.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    });
    this.patches = [];
    if (this.rocks) {
      this.group.remove(this.rocks);
      this.rocks.geometry.dispose();
      this.rocks.material.dispose();
      this.rocks = null;
    }
  }

  // Ground height (m, in the site's flat frame, curvature included) from the finest patch that has the point
  heightAt(x, z) {
    if (this.cfg.terrain) {
      const [lat, lon] = this.latLon(x, z);
      return this.sim.terrain.heightAt(lat, lon) - (x * x + z * z) / (2 * this.R);
    }
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const P = this.patches[i];
      const u = (x - P.cx + P.half) / P.step, v = (z - P.cz + P.half) / P.step;
      if (u < 0 || v < 0 || u > P.n - 1.001 || v > P.n - 1.001) continue;
      const c = Math.floor(u), r = Math.floor(v);
      const fx = u - c, fz = v - r;
      const H = P.heights, n = P.n, k = r * n + c;
      return (H[k] * (1 - fx) + H[k + 1] * fx) * (1 - fz) + (H[k + n] * (1 - fx) + H[k + n + 1] * fx) * fz;
    }
    return this.hSite - (x * x + z * z) / (2 * this.R);
  }

  // Boulders: thousands of them near the ship, a few metres at most, with the size spread of real ones
  buildRocks() {
    const mars = !!this.cfg.worn;
    const N = mars ? 2200 : 1400;
    // indexed, so the bumps stay smooth rather than faceted; Mars's wind-cut rocks keep their facets
    const base = mars ? new THREE.IcosahedronGeometry(1, 1) : mergeVertices(new THREE.IcosahedronGeometry(1, 3));
    const p = base.attributes.position;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const k = 1 + (valueNoise(_v.x * 1.7 + 5, _v.z * 1.7 + _v.y * 1.3, 77) - 0.5) * (mars ? 0.8 : 0.55);
      _v.multiplyScalar(k);
      _v.y *= mars ? 0.7 : 0.62;
      p.setXYZ(i, _v.x, _v.y, _v.z);
    }
    base.computeVertexNormals();
    const mat = patchMoonShadow(new THREE.MeshStandardMaterial({ color: 0x8d8a85, roughness: mars ? 0.9 : 1, metalness: 0, flatShading: mars }), { value: 1 });
    const rocks = new THREE.InstancedMesh(base, mat, N);
    rocks.layers.enable(SHADOW_LAYER);
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    const tint = this.cfg.rockTint;
    let n = 0;
    this.rockSite = [];
    for (let i = 0; i < N * 3 && n < N; i++) {
      const r = 14 + 900 * hash3(i, 1, this.seed + 900) ** 1.7;
      const a = hash3(i, 2, this.seed + 900) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const size = 0.1 + (mars ? 1.1 : 1.4) * hash3(i, 3, this.seed + 900) ** 7;
      dummy.position.set(x, this.heightAt(x, z) + size * 0.25, z);
      dummy.rotation.set(hash3(i, 4, this.seed) * 0.6, hash3(i, 5, this.seed) * 6.3, hash3(i, 6, this.seed) * 0.6);
      dummy.scale.set(size * (0.8 + 0.5 * hash3(i, 7, this.seed)), size, size * (0.8 + 0.5 * hash3(i, 8, this.seed)));
      dummy.updateMatrix();
      rocks.setMatrixAt(n, dummy.matrix);
      const alb = this.macroAlbedo(x, z);
      const shade = mars ? 0.75 + 0.35 * hash3(i, 9, this.seed) : 1;
      c.setRGB(alb[0] * tint[0] * shade, alb[1] * tint[1] * shade, alb[2] * tint[2] * shade, THREE.SRGBColorSpace);
      // the bigger ones stop a walker
      if (size > 0.3) this.rockSite.push([x, z, size * 0.95]);
      rocks.setColorAt(n, c);
      n++;
    }
    rocks.count = n;
    rocks.frustumCulled = false;
    this.rocks = rocks;
    this.group.add(rocks);
    this.placeRocks();
  }

  // The boulders as the walker meets them, in the landed ship's metres; none is left under the ship
  placeRocks() {
    this.rockList = [];
    if (!this.rocks) return;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    for (let i = 0; i < this.rocks.count; i++) {
      this.rocks.getMatrixAt(i, _m);
      const dx = _m.elements[12] - this.px, dz = _m.elements[14] - this.pz;
      if (dx * dx + dz * dz > 100) continue;
      this.rocks.setMatrixAt(i, _m.makeScale(0, 0, 0));
      this.rocks.instanceMatrix.needsUpdate = true;
    }
    this.rockSite.forEach(([x, z, r]) => {
      const dx = x - this.px, dz = z - this.pz;
      if (dx * dx + dz * dz > 100) this.rockList.push([dx * c + dz * s, -dx * s + dz * c, r]);
    });
  }

  // ----- the sky (Mars) ----------------------------------------------------------------------------

  buildDome() {
    const a = BODIES.Mars.atmo;
    this.skyUniforms = {
      uTau: { value: new THREE.Vector3().fromArray(a.tau) },
      uOmega: { value: new THREE.Vector3().fromArray(a.omega) },
      uG: { value: new THREE.Vector3().fromArray(a.g) },
      uHs: { value: a.H },
      uMs: { value: a.ms },
      uAirC: { value: Math.sqrt((2 * a.H) / (Math.PI * BODIES.Mars.R)) },
      uCamH: { value: 0 },
      uIso: { value: new THREE.Vector3() },
    };
    this.domeUniforms = {
      ...this.skyUniforms,
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunI: { value: 0.3 },
      uSunCos: { value: Math.cos(0.0031) },
      uGround: { value: new THREE.Vector3() },
    };
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(2000, 96, 48),
      new THREE.ShaderMaterial({
        uniforms: this.domeUniforms,
        vertexShader: DOME_VERT,
        fragmentShader: DOME_FRAG,
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.dome.renderOrder = -1000;
    this.dome.frustumCulled = false;
    this.dome.visible = false;
    this.group.add(this.dome);
  }

  // The same sky in numbers, per colour and per unit of sunlight at the top: the beam left of the Sun after the
  // dust, the sky's light on level ground, and what the ground throws back up. Dust scatters mostly forwards, so
  // most of what it takes from the beam still reaches the ground, as a bright glow round the Sun and as sky light.
  updateSkyLight(sun, camH, e0) {
    const a = this.cfg.atmo;
    const c = this.skyUniforms.uAirC.value;
    const rho = Math.exp(-camH / a.H);
    const s = sun.y;
    const ms = airmass(s, c);
    const vis = smooth(-0.012, 0.006, s);
    const mu = Math.max(s, 0);
    // the sky stays lit a while after sunset (dust high up still in the Sun)
    const muSky = Math.max(s + 0.1, 0) / 1.1;
    const beam = [], iso = [], sunT = [];
    for (let ch = 0; ch < 3; ch++) {
      const tau = a.tau[ch] * rho;
      const Tsun = Math.exp(-tau * ms);
      const fwd = 0.5 * (1 + a.g[ch]) * 0.95;
      const Tglob = Math.exp(-tau * (1 - a.omega[ch] * fwd) * ms);
      const diff = Math.max(Tglob - Tsun, 0) * muSky;
      sunT[ch] = Tsun * vis;
      beam[ch] = Tsun * vis;
      // light scattered many times has been through the dust's absorption many times: it comes out redder
      iso[ch] = diff * (a.omega[ch] / a.omega[0]) ** 2.5;
    }
    this.beam.fromArray(beam);
    this.skyUniforms.uIso.value.fromArray(iso);
    // The light of the sky as the dome draws it, on level ground: from round the Sun (within 60°) and the rest
    const lit = smooth(-0.2, 0.02, s);
    const near = [0, 0, 0], far = [0, 0, 0];
    const NT = 8, NP = 24;
    for (let i = 0; i < NT; i++) {
      const t0 = (i / NT) * Math.PI / 2, t1 = ((i + 1) / NT) * Math.PI / 2;
      const el = (t0 + t1) / 2;
      // cos(theta) d(omega) of the band, over pi
      const w = (Math.sin(t1) ** 2 - Math.sin(t0) ** 2) / NP;
      const v = Math.sin(el);
      const mv = airmass(v, c);
      for (let j = 0; j < NP; j++) {
        const az = ((j + 0.5) / NP) * Math.PI * 2;
        _v.set(Math.cos(el) * Math.cos(az), v, Math.cos(el) * Math.sin(az));
        const cosS = _v.dot(sun);
        const bin = cosS > 0.5 ? near : far;
        for (let ch = 0; ch < 3; ch++) {
          const tau = a.tau[ch] * rho;
          const Ts = Math.exp(-tau * ms), Tv = Math.exp(-tau * mv);
          const d = mv - ms;
          const path = Math.abs(d) > 1e-3 ? (mv / d) * (Ts - Tv) : tau * mv * Ts;
          const g = a.g[ch], g2 = g * g;
          const phase = (1 - g2) / (4 * Math.PI * (1 + g2 - 2 * g * cosS) ** 1.5);
          const L = Math.PI * a.omega[ch] * phase * path * lit + (iso[ch] * (1 - Tv) / Math.max(1 - Math.exp(-tau), 1e-3)) * a.ms;
          bin[ch] += L * w;
        }
      }
    }
    // At dusk the bright sky would leave the ground a black silhouette; for the eye on the ground (and to keep it
    // playable) the shaded ground gets up to three times the sky's light while the Sun is low
    const dusk = 1 + 2 * (1 - smooth(0.04, 0.35, s)) * smooth(-0.25, -0.05, s);
    this.dusk = dusk;
    this.skyE.fromArray(far).multiplyScalar(e0 * dusk);
    this.circ.fromArray(near).multiplyScalar(e0 * dusk);
    // ground thrown back: about the albedo of dusty ground, less in blue
    const ground = [0.3, 0.17, 0.1];
    this.bounce.set(...[0, 1, 2].map((ch) => (beam[ch] * mu + near[ch] + far[ch]) * ground[ch] * e0));
    this.sunT = sunT;
    // How bright level ground is here, against about 0.35 at noon: dusk makes the eye open up, up to six times
    const level = [0, 1, 2].reduce((t, ch) => t + beam[ch] * mu + near[ch] + far[ch], 0) / 3;
    this.adaptTarget = THREE.MathUtils.clamp((0.3 / Math.max(level, 1e-4)) ** 0.75, 1, 6);
  }

  // How much the air about the camera counts (1 on the ground, 0 high above Mars or anywhere on the Moon)
  airShare() {
    if (this.state === 'off' || !this.cfg.atmo) return 0;
    return smooth(0.015, 0.25, Math.exp(-(this.camH || 0) / this.cfg.atmo.H));
  }

  // Out where the Sun is weak the eye has opened up: snow still looks like snow
  farEye() {
    return this.body.name === 'Moon' ? 1 : Math.max(1, Math.max(this.e0k, 0.02) ** -0.7);
  }

  // The Sun's glare on the eye and the canopy (glare.js): dimmed with the beam through the dust
  glareScale() {
    const air = this.airShare();
    if (air <= 0 || !this.sunT) return 1;
    const t = (this.sunT[0] + this.sunT[1] + this.sunT[2]) / 3;
    return THREE.MathUtils.lerp(1, t * t * 0.6, air);
  }

  // ----- shadows: for each point, does the ground towards the Sun rise above it? --------------------------

  updateShadows(sun) {
    if (!this.ready) return;
    // A new pass when the Sun has moved a twentieth of a degree
    if (!this.shadowSun || this.shadowSun.angleTo(sun) > 0.0009) {
      if (!this.shadowJob) {
        this.shadowSun = sun.clone();
        this.shadowJob = this.traceShadows(sun.clone());
      }
    }
    if (this.shadowJob && this.shadowJob.next().done) this.shadowJob = null;
  }

  *traceShadows(sun) {
    const flat = Math.hypot(sun.x, sun.z);
    const tanSun = sun.y / Math.max(flat, 1e-6);
    const dx = sun.x / Math.max(flat, 1e-6), dz = sun.z / Math.max(flat, 1e-6);
    const halfSun = 0.0047 * (this.cfg.atmo ? 0.66 : 1);   // the Sun's half width, radians: the soft edge of every shadow
    let budget = 0;
    for (let pi = this.patches.length - 1; pi >= 0; pi--) {
      const P = this.patches[pi];
      const n = P.n;
      const attr = P.mesh.geometry.attributes.aShadow;
      const out = attr.array;
      for (let k = 0; k < n * n; k++) {
        if (sun.y < -0.01) {
          out[k] = 0;
        } else {
          const x = P.cx - P.half + (k % n) * P.step, z = P.cz - P.half + Math.floor(k / n) * P.step;
          const h0 = P.heights[k] + 0.3;
          let best = -1e9;
          for (let t = P.step * 0.8; t < P.trace; t *= 1.13) {
            const tan = (this.heightAt(x + dx * t, z + dz * t) - h0) / t;
            if (tan > best) best = tan;
            if (best > tanSun + 0.02) break;
          }
          const diff = Math.atan(tanSun) - Math.atan(best);
          out[k] = smooth(-halfSun, halfSun, diff);
        }
        if (++budget > 14000) {
          budget = 0;
          attr.needsUpdate = true;
          yield;
        }
      }
      attr.needsUpdate = true;
    }
  }

  // ----- the landing legs -----------------------------------------------------------------------------

  buildLegs() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x6a6e72, roughness: 0.55, metalness: 0.5 });
    const ochre = new THREE.MeshStandardMaterial({ color: 0xc07a24, roughness: 0.6 });
    this.legParts = [];
    [[-1, -3.2], [1, -3.2], [-1, 6.0], [1, 6.0]].forEach(([sx, z]) => {
      const leg = new THREE.Group();
      leg.position.set(sx * 1.7, -1.7, z);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1, 10), metal);
      leg.add(strut);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.12, 16), ochre);
      leg.add(pad);
      g.add(leg);
      this.legParts.push({ leg, strut, pad, sx });
    });
    g.traverse((o) => { if (o.isMesh) o.layers.enable(SHADOW_LAYER); });
    g.scale.setScalar(UNIT);
    g.visible = false;
    return g;
  }

  updateLegs() {
    const ship = this.game.ship;
    const k = this.legK;
    this.legs.visible = k > 0.001;
    if (!this.legs.visible) return;
    this.legs.position.copy(ship.position);
    this.legs.quaternion.copy(ship.quaternion);
    // From the hull down and out to the pad on the ground
    const reach = (CLEAR - 1.7) * k;
    this.legParts.forEach(({ strut, pad, sx }) => {
      const foot = _w.set(sx * 0.9 * k, -reach, 0);
      strut.position.copy(foot).multiplyScalar(0.5);
      strut.scale.set(1, Math.max(0.01, foot.length()), 1);
      strut.quaternion.setFromUnitVectors(_v.set(0, 1, 0), foot.clone().normalize().negate());
      pad.position.copy(foot);
      pad.visible = k > 0.6;
    });
  }

  // ----- each frame -------------------------------------------------------------------------------------

  // Before the ship moves: it does not, while landing, landed or lifting off
  beforeShip(share) {
    const ship = this.game.ship;
    if (this.state === 'hand') {
      this.low.hold(ship, share);
      return;
    }
    // Space takes over or lifts off here: the guns stay safed
    ship.dockingMode = true;
    ship.velocity.set(0, 0, 0);
    ship.throttle = 0;
    ship.boosting = false;
    ship.stopTurning();
    // level with the ground at the site, nose to the north
    const k = this.state === 'descent' ? smooth(0, 0.35, this.t) : smooth(0, 1, this.settle);
    _q.copy(this.basis);
    if (this.yaw) _q.multiply(_q2.setFromAxisAngle(_y, -this.yaw));
    ship.quaternion.slerpQuaternions(this.fromQuat || _q, _q, k);
    ship.mesh.quaternion.copy(ship.quaternion);
  }

  // ----- flying by hand ------------------------------------------------------------------------------

  // Metres between the legs and the ground
  get over() {
    if (this.state === 'hand') return this.alt - CLEAR - this.heightAt(this.px, this.pz);
    return this.alt - CLEAR - (this.ready ? this.hGround : this.hSite);
  }

  canTakeOver() {
    return this.state === 'descent' && this.sim.gravityOn && this.ready && this.over < HAND_KM * 1000 && this.over > 3 && !this.game.onFoot.active;
  }

  // Space, once per press
  spacePressed() {
    const n = controls.liftTaps || 0;
    const hit = n !== this.tapsSeen;
    this.tapsSeen = n;
    return hit;
  }

  // From the autopilot's descent, or off the ground (sink < 0), into the pilot's hands
  takeOver(sink) {
    const g = this.game;
    this.byHand = true;
    g.ship.throttle = 0;
    if (this.cfg.terrain) {
      this.finish(null);
      this.sim.flight.takeOver(sink);
    } else {
      this.state = 'hand';
      this.low.reset();
      this.low.precise = true;
      this.handVel.copy(this.up).multiplyScalar(-sink);
      g.ship.flightAssist = true;
    }
    g.hud.toast(sink > 0 ? 'Du fliegst: sanft aufsetzen, unter 4 m/s · [L] gibt an den Autopiloten zurück' : 'Abgehoben: du fliegst', 'info');
  }

  // L while flying by hand: the autopilot sets the ship down here
  handBack() {
    this.state = 'descent';
    this.byHand = false;
    this.t = 0;
    this.fromQuat = this.game.ship.quaternion.clone();
    this.yaw = this.noseYaw();
    this.hGround = this.standHeight();
    this.startAlt = this.alt;
    this.hSite = this.hGround;
    this.dur = THREE.MathUtils.clamp(3 + Math.log10(Math.max(this.over, 10)) * 2, 4, 12);
    this.game.hud.toast('Autopilot landet', 'info');
  }

  // The nose's bearing over the ground, in the site's frame
  noseYaw() {
    const f = _p.set(0, 0, -1).applyQuaternion(this.game.ship.quaternion).applyQuaternion(_q2.copy(this.basis).invert());
    if (Math.hypot(f.x, f.z) < 0.05) return 0;
    return Math.atan2(f.x, -f.z);
  }

  // One frame by hand over an airless ground or through the thin air of Mars
  flyHand(dt) {
    const { sim, low } = this;
    const { ship } = this.game;
    const v = this.handVel;
    if (sim.rateIndex > 1) sim.rateIndex = 1;
    const inv = _q2.copy(this.basis).invert().clone();
    low.pickPrecise(this.over, v, ship.throttle);
    const o = low.read(this.game, this.over, dt);
    const n = Math.max(1, Math.ceil(dt / 0.02));
    const h = dt / n;
    let dv = 0;
    for (let i = 0; i < n; i++) {
      this.up.set(this.px, this.R + this.alt, this.pz);
      const rk = this.R / this.up.length();
      this.up.normalize().applyQuaternion(this.basis);
      let air = null;
      if (this.cfg.atmo) {
        air = _o;
        air.rho = 0.02 * Math.exp(-this.alt / this.cfg.atmo.H);
        air.sound = 240;
      }
      low.step(ship.quaternion, v, this.up, this.gravity * rk * rk, air, h, o);
      sim.felt.addScaledVector(low.felt, 1 / n);
      dv += low.dv;
      _p.copy(v).applyQuaternion(inv);
      this.px += _p.x * h;
      this.alt += _p.y * h;
      this.pz += _p.z * h;
    }
    sim.mass.burn(dv);
    // The edge of the ground built here
    const edge = this.patches[0].half * 0.5;
    const far = Math.hypot(this.px, this.pz);
    if (far > edge) {
      _n.set(this.px / far, 0, this.pz / far).applyQuaternion(this.basis);
      const out = v.dot(_n);
      if (out > 0) v.addScaledVector(_n, -out);
      this.px *= edge / far;
      this.pz *= edge / far;
      if (low.denied <= 0) {
        low.denied = 6;
        this.game.hud.toast('Weiter reicht das Gelände hier nicht · hoch steigen und woanders landen', 'info');
      }
    }
    const over = this.over;
    this.legK = low.precise ? smooth(45, 22, over) : 0;
    low.level(ship, this.up, over, dt);
    if (over > AWAY_KM * 1000 && this.alt > 4000) {
      this.leave();
      return;
    }
    if (over > 0) return;
    this.alt -= over;
    const sink = -v.dot(this.up);
    const drift = Math.sqrt(Math.max(0, v.lengthSq() - sink * sink));
    if (sink <= 0) return;
    if (sink < SOFT_MS && drift < DRIFT_MS && !this.game.onFoot.active && this.touchDown()) return;
    low.bump(this.game, v, this.up, sink, drift, 1, this.noGround);
  }

  // High enough: free fall again, with the speed it has
  leave() {
    const { sim } = this;
    this.setOffset();
    sim.vel.copy(this.handVel).multiplyScalar(1e-5).add(_v.crossVectors(this.spinVec, sim.offset));
    this.game.ship.throttle = 0;
    this.finish('Freier Fall · [B] auf Kreisbahn', 'info');
  }

  // The legs touch, slowly: does the ship stand here? (Earth: from earthFlight.js)
  touchDown() {
    const { sim } = this;
    const { ship } = this.game;
    this.noGround = '';
    if (this.state !== 'hand') {
      const earth = sim.flight.earth;
      this.body = earth;
      this.cfg = BODIES.Earth;
      this.R = this.cfg.R;
      const [lat, lon] = sim.terrain.latLonOf(sim.shipPos);
      if (this.isSea(lat, lon)) {
        this.noGround = 'Hier ist Wasser: an Land aufsetzen';
        return false;
      }
      this.setSite(lat, lon);
      this.siteNow.copy(this.siteB);
      this.px = this.pz = this.yaw = this.heading = 0;
      this.orient();
      this.heading = this.noseYaw();
      this.orient();
    } else {
      this.yaw = this.noseYaw();
    }
    const hs = PADS.map(([x, z]) => this.heightAt(...this.toSite(x, z)));
    const slope = Math.max(Math.abs(hs[1] - hs[2]) / 5.2, Math.abs(hs[3] - hs[4]) / 5.2, Math.abs(hs[1] - hs[3]) / 9.2, Math.abs(hs[2] - hs[4]) / 9.2);
    if (slope > STEEP) {
      this.noGround = 'Zu steil zum Stehen: eine ebenere Stelle suchen';
      if (this.cfg.terrain) sim.terrain.focus = null;
      return false;
    }
    this.hGround = this.hSite = Math.max(...hs);
    this.baseNow = this.hGround;
    this.alt = this.hGround + CLEAR;
    this.fromQuat = ship.quaternion.clone();
    this.settle = 0;
    this.state = 'landed';
    this.ready = true;
    this.byHand = true;
    this.legK = 1;
    this.handVel.set(0, 0, 0);
    this.tapsSeen = controls.liftTaps || 0;
    ship.throttle = 0;
    if (this.cfg.terrain) {
      this.rockList = [];
      this.hullShadows();
    } else {
      this.placeRocks();
    }
    this.setOffset();
    ship.shake = Math.max(ship.shake || 0, 0.25);
    this.game.hud.toast(`Von Hand gelandet · ${this.placeName()}`, 'info');
    return true;
  }

  // Legs out while flying low over the Earth
  showLegs(k) {
    this.legK = k;
  }

  stateText() {
    if (this.state === 'descent') return 'Autopilot landet';
    if (this.state === 'landed') return 'Gelandet';
    if (this.state === 'ascent') return 'Steigflug';
    const m = Math.round(Math.max(0, this.over));
    return this.low.precise ? `Schwebeflug · ${m} m über Grund` : `Handflug · ${Math.round(this.low.speed).toLocaleString('de-DE')} m/s`;
  }

  // The site's east, up and south in the world
  orient() {
    const qm = this.bodyQuat(_q);
    this.up.copy(this.siteNow).applyQuaternion(qm);
    const east = _v.set(0, 1, 0).applyQuaternion(qm).cross(this.up).normalize();
    const south = _w.crossVectors(east, this.up);
    this.basis.setFromRotationMatrix(_m.makeBasis(east, this.up, south));
    if (this.heading) this.basis.multiply(_q2.setFromAxisAngle(_y, -this.heading));
  }

  // The ship from the site's metres into the true solar system
  setOffset() {
    const k = 1 / 1000 / this.km;
    this.up.set(0, 1, 0).applyQuaternion(this.basis);
    this.siteReal.copy(this.body.group.position).addScaledVector(this.up, this.body.radius);
    this.sim.offset.set(this.px * k, this.body.radius + this.alt * k, this.pz * k).applyQuaternion(this.basis);
  }

  // How fast the body turns, from one frame to the next (real time)
  measureSpin(dt) {
    const q = this.bodyQuat(_q);
    if (this.qBefore && dt > 0) {
      _q2.copy(q).multiply(this.qBefore.invert());
      this.spinVec.set(_q2.x, _q2.y, _q2.z).multiplyScalar((2 * Math.sign(_q2.w || 1)) / dt);
    }
    this.qBefore = (this.qBefore || new THREE.Quaternion()).copy(q);
  }

  // In realSim.sync, instead of the ship's own move: where the ship is over the turning body
  pin(dt) {
    const sim = this.sim;
    const g = this.game;
    if (this.buildJob && this.buildJob.next().done) this.buildJob = null;
    if (this.cfg.terrain && this.state === 'descent') {
      if (!this.ready) this.prepareTerrain(dt);
      if (this.state === 'off') return;
      this.siteNow.lerp(this.siteB, 1 - Math.exp(-dt * 2)).normalize();
    } else {
      this.siteNow.copy(this.siteB);
    }
    this.orient();
    this.settle = Math.min(1, this.settle + dt / 1.2);
    const space = this.spacePressed();
    if (space && this.canTakeOver()) {
      // as fast as the autopilot was coming down, but no faster than one can catch
      const sink = THREE.MathUtils.clamp((this.altBefore - this.alt) / Math.max(dt, 1e-3), 1, Math.min(120, 1 + this.over * 0.25));
      this.takeOver(sink);
    } else if (space && this.state === 'landed' && sim.gravityOn && !g.onFoot.active && this.settle >= 1) {
      this.takeOver(-3);
    }
    if (this.state === 'off') return;
    this.altBefore = this.alt;
    this.followPatches(dt);
    if (this.state === 'hand') {
      this.measureSpin(dt);
      if (dt > 0) this.flyHand(dt);
      if (this.state !== 'off') this.setOffset();
      return;
    }
    // the ground under a landed ship may still sharpen
    if (this.state === 'landed' && !g.onFoot.active) this.hGround += (this.standHeight() - this.hGround) * (1 - Math.exp(-dt * 2));

    let base = this.ready ? this.hGround : this.hSite;
    if (this.cfg.terrain) {
      // the ground's height gets finer on the way down: no jolts from it
      this.baseNow = this.baseNow === null || this.state !== 'descent' ? base : THREE.MathUtils.lerp(base, this.baseNow, Math.exp(-dt * 2.5));
      base = this.baseNow;
    }
    const ground = base + CLEAR;
    if (this.state === 'descent') {
      // Only once the ground is ready does the ship come all the way down
      const limit = this.ready ? 1 : 0.6;
      this.t = Math.min(limit, this.t + dt / (this.dur || 10));
      const k = this.t * this.t * this.t * (this.t * (this.t * 6 - 15) + 10);
      const a0 = Math.max(this.startAlt - this.hSite, CLEAR + 1);
      this.alt = Math.exp(THREE.MathUtils.lerp(Math.log(a0), Math.log(CLEAR), k)) + base;
      this.legK = smooth(320, 40, this.alt - base);
      if (this.t >= 1) {
        this.state = 'landed';
        this.settle = 1;
        this.placeRocks();
        this.alt = ground;
        g.hud.toast(`Gelandet · ${this.placeName()} · U aufstehen, im Frachtraum die Bodenluke`, 'info');
        g.ship.shake = Math.max(g.ship.shake || 0, 0.4);
      }
    } else if (this.state === 'landed') {
      this.alt = ground;
      this.legK = 1;
    } else if (this.state === 'ascent') {
      // up past the air (Mars) or a few tens of kilometres (the Moon), then free again
      this.t = Math.min(1, this.t + dt / (this.cfg.terrain ? 14 : this.cfg.atmo ? 10 : 7));
      const k = this.t * this.t;
      this.alt = this.hSite + Math.exp(THREE.MathUtils.lerp(Math.log(CLEAR), Math.log(this.cfg.ascent), k));
      this.legK = smooth(150, 30, this.alt - this.hSite);
      if (this.t >= 1) this.finish();
    }
    if (this.state === 'off') return;
    this.setOffset();
  }

  // After realSim has placed the ship: the ground and its light
  place() {
    const atmo = this.cfg.atmo;
    // the streaks of space dust (fx.js) show speed against the stars; over the ground they only confuse
    const fx = this.game.fx;
    if (fx && fx.dust) fx.dust.visible = this.state === 'off' && this.sim.flight.share < 0.02;
    if (this.state === 'off') {
      this.dome.visible = false;
      this.updateLegs();
      // flying low over the Earth, the ship's shadow runs over the ground
      const low = this.sim.flight.overGround() < 400;
      if (low && !this.hullCasts) {
        this.hullCasts = true;
        this.hullShadows();
      }
      if (low || MOON_SHADOW.uShOn.value > 0) {
        this.up.copy(this.sim.flight.up);
        this.renderShadow(low);
      }
      return;
    }
    const sim = this.sim;
    const g = this.game;
    const ship = g.ship;
    // ground origin in the ship's world: the site point, relative to the ship
    this.group.position.copy(this.siteReal).sub(sim.shipPos).divideScalar(this.l2r).add(ship.position);
    this.group.quaternion.copy(this.basis);
    this.group.visible = this.patches.length > 0 || !!atmo;
    this.updateLegs();
    if (this.cfg.terrain) {
      this.sunLocal.copy(sim.toSun).applyQuaternion(_q.copy(this.basis).invert());
      this.renderShadow(this.state === 'landed' || this.alt - this.hSite < 400);
      return;
    }
    if (!this.group.visible) return;
    this.group.updateMatrixWorld(true);
    _q.copy(this.basis).invert();
    const sun = this.sunLocal.copy(sim.toSun).applyQuaternion(_q);
    const cam = this.group.worldToLocal(g.camera.position.clone());
    const vis = sim.sunVisibilityAt ? sim.sunVisibilityAt(sim.shipPos) : 1;
    // as bright as the ship's hull in the same sunlight (three's lights divide a Lambert surface by pi)
    // On Mars the eye has got used to the weaker Sun out there (a camera would expose for it too)
    this.adapt += (this.adaptTarget - this.adapt) * 0.03;
    const e0 = 0.34 * (atmo ? THREE.MathUtils.lerp(1, this.adapt, this.airShare()) : this.e0k * this.farEye());
    if (atmo) {
      // On Mars the planet's own shadow is the night: the sky works that out itself
      const camH = cam.y + (cam.x * cam.x + cam.z * cam.z) / (2 * this.R);
      this.skyUniforms.uCamH.value = camH;
      this.camH = camH;
      this.skyTimer -= 1;
      if (this.skyTimer <= 0 || !this.sunT) {
        this.skyTimer = 6;
        this.updateSkyLight(sun, camH, e0);
      }
      const du = this.domeUniforms;
      du.uSun.value.copy(sun);
      du.uSunI.value = e0;
      du.uSunCos.value = Math.cos(0.00465 * (1 / Math.max(0.3, sim.shipPos.length() * this.km / 149597870.7)));
      du.uGround.value.copy(this.bounce).multiplyScalar(0.6);
      this.dome.position.copy(cam);
      this.dome.visible = true;
    } else {
      this.dome.visible = false;
    }
    const earth = (sim.solPlanets || sim.planets).find((p) => p.name === 'Earth');
    const toEarth = _w.copy(earth.group.position).sub(this.siteReal).normalize().applyQuaternion(_q);
    // Earthshine: the more of Earth's day side faces the Moon, the brighter the night
    const earthLit = 0.5 * (1 + sim.toSun.dot(_v.copy(this.siteReal).sub(earth.group.position).normalize()));
    this.patches.forEach((p) => {
      const u = p.mesh.material.uniforms;
      u.uSun.value.copy(sun);
      u.uSunI.value = atmo ? e0 : e0 * vis;
      u.uEarth.value.copy(toEarth);
      u.uEarthI.value = this.body.name === 'Moon' ? 0.012 * earthLit : 0;
      u.uCam.value.copy(cam);
    });
    this.updateShadows(sun);
    this.renderShadow((this.state === 'landed' || (this.state !== 'ascent' && this.over < 400)) && this.patches.length > 0);
  }

  // After realSim has lit the ship: on Mars the sunlight comes through the dust, and the sky lights the rest
  afterLight() {
    const sim = this.sim;
    const ss = this.game.solarSystem;
    const light = ss.sunLight;
    // sunlight here, unshadowed, over that at 1 AU (for the ground's own light next frame)
    const vis = sim.sunVisibilityAt(sim.shipPos);
    this.e0k = vis > 0.001 ? light.intensity / (sim.sunPower * vis) : this.e0k;
    const on = this.state !== 'off' && this.cfg.atmo && this.sunT;
    const scene = this.game.scene;
    if (!on) {
      if (this.hemi.intensity !== 0) {
        this.hemi.intensity = 0;
        light.color.setRGB(1, 1, 1);
        scene.environmentIntensity = 1;
      }
      return;
    }
    const air = this.airShare();
    const mu = Math.max(this.sunLocal.y, 0.3);
    const t = _w.copy(this.circ).divideScalar(0.34 * this.adapt * mu).add(this.beam);
    const avg = (t.x + t.y + t.z) / 3;
    // Here the dust decides about the Sun (the planet's own shadow included), not the bare sphere
    const unshadowed = sim.sunPower * THREE.MathUtils.lerp(1, this.adapt, air);
    light.intensity = THREE.MathUtils.lerp(light.intensity, unshadowed * avg, air);
    _c.setRGB(t.x / Math.max(avg, 1e-4), t.y / Math.max(avg, 1e-4), t.z / Math.max(avg, 1e-4));
    light.color.setRGB(1, 1, 1).lerp(_c, air);
    // ground and sky in the ship's light units: as the ground's e0 to the hull's sunPower
    // skyE and bounce already hold the eye's adaptation; the ship's light paint needs no lift at dusk
    const k = ((sim.sunPower / 0.34) * air) / (this.dusk || 1);
    this.hemi.color.setRGB(this.skyE.x, this.skyE.y, this.skyE.z).multiplyScalar(k);
    this.hemi.groundColor.setRGB(this.bounce.x, this.bounce.y, this.bounce.z).multiplyScalar(k);
    this.hemi.intensity = 1;
    // The reflections (envProbe) show space and the planet from outside: under the Martian sky they fade
    scene.environmentIntensity = THREE.MathUtils.lerp(1, 0.15, air);
    // straight up, in the world
    this.hemi.position.copy(this.up);
  }

  // ----- shadows of what stands on the ground: a depth picture from the Sun ---------------------------

  setupShadow() {
    const N = 2048;
    const depth = new THREE.DepthTexture(N, N);
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.shRT = new THREE.WebGLRenderTarget(N, N, { depthTexture: depth, depthBuffer: true });
    this.shCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.shCam.layers.set(SHADOW_LAYER);
    this.shMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    this.shVP = new THREE.Matrix4();
    this.shBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    MOON_SHADOW.uShMap.value = depth;
    MOON_SHADOW.uShTexel.value = 1 / N;
    // Whichever camera draws the scene: from its view space into the picture
    const scene = this.game.scene;
    const prev = scene.onBeforeRender;
    scene.onBeforeRender = (renderer, sc, camera, target) => {
      if (prev) prev(renderer, sc, camera, target);
      if (camera !== this.shCam && MOON_SHADOW.uShOn.value > 0) MOON_SHADOW.uShFromView.value.multiplyMatrices(this.shVP, camera.matrixWorld);
    };
    // The Earth's ground is drawn with the true solar system: its camera looks as the game's does, only in other units
    this.sim.scene.onBeforeRender = () => {
      if (MOON_SHADOW.uShOn.value > 0) MOON_SHADOW.uShFromView.value.multiplyMatrices(this.shVP, this.game.camera.matrixWorld);
    };
  }

  renderShadow(on) {
    const sim = this.sim;
    const g = this.game;
    const ship = g.ship;
    const sun = sim.toSun;
    // the Sun's height over the site's horizon
    if (!on || sun.dot(this.up) < 0.003) {
      MOON_SHADOW.uShOn.value = 0;
      return;
    }
    // The picture covers the ship and, if outside, the astronaut, and the ground between
    const eva = g.onFoot && g.onFoot.eva;
    let fx = 0, fz = 0, half = 30;
    if (eva && eva.active && eva.surface) {
      fx = eva.pos.x * 0.5;
      fz = eva.pos.z * 0.5;
      half = Math.min(260, Math.max(30, Math.hypot(eva.pos.x, eva.pos.z) * 0.5 + 24));
    }
    const focus = _v.set(fx, 0, fz).multiplyScalar(UNIT).applyQuaternion(ship.quaternion).add(ship.position);
    const cam = this.shCam;
    const back = 600 * UNIT;
    cam.position.copy(focus).addScaledVector(sun, back);
    cam.up.copy(Math.abs(sun.y) > 0.95 ? _w.set(1, 0, 0) : _w.set(0, 1, 0));
    cam.lookAt(focus);
    cam.left = -half * UNIT;
    cam.right = half * UNIT;
    cam.top = half * UNIT;
    cam.bottom = -half * UNIT;
    cam.near = 0;
    cam.far = back * 2.5;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    this.shVP.multiplyMatrices(this.shBias, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // a few centimetres of bias, in the picture's depth range
    MOON_SHADOW.uShBias.value = 0.04 / (back * 2.5 / UNIT);

    const r = g.renderer;
    const scene = g.scene;
    const prevTarget = r.getRenderTarget();
    const bg = scene.background;
    const ov = scene.overrideMaterial;
    const domeOn = this.dome.visible;
    this.dome.visible = false;
    scene.background = null;
    scene.overrideMaterial = this.shMat;
    r.setRenderTarget(this.shRT);
    r.clear(true, true, false);
    r.render(scene, cam);
    r.setRenderTarget(prevTarget);
    scene.background = bg;
    scene.overrideMaterial = ov;
    this.dome.visible = domeOn;
    MOON_SHADOW.uShOn.value = 1;
  }

  // The ground's own traced shade (0 dark, 1 in the Sun) at a point in the ship's metres
  shadeAt(x, z) {
    if (!this.ready) return 1;
    if (this.cfg.terrain) {
      // a hill between here and the Sun
      const sun = this.sunLocal;
      const flat = Math.max(Math.hypot(sun.x, sun.z), 1e-6);
      const h0 = this.heightAt(x, z) + 1;
      let best = -1;
      for (let t = 4; t < 12000; t *= 1.25) best = Math.max(best, (this.heightAt(x + (sun.x / flat) * t, z + (sun.z / flat) * t) - h0) / t);
      return smooth(-0.006, 0.006, sun.y / flat - best);
    }
    return this.shadeSite(...this.toSite(x, z));
  }

  shadeSite(x, z) {
    let s = 1;
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const P = this.patches[i];
      const u = (x - P.cx + P.half) / P.step, v = (z - P.cz + P.half) / P.step;
      if (u < 0 || v < 0 || u > P.n - 1.001 || v > P.n - 1.001) continue;
      const S = P.mesh.geometry.attributes.aShadow.array;
      const k = Math.round(v) * P.n + Math.round(u);
      s = S[k];
      break;
    }
    return s;
  }

  // Up and away: the ground goes, the ship is the realistic mode's own again
  finish(text = 'Im Orbit', kind = 'info') {
    this.state = 'off';
    this.sim.terrain.focus = null;
    MOON_SHADOW.uShOn.value = 0;
    this.group.visible = false;
    this.dome.visible = false;
    this.legs.visible = false;
    this.legK = 0;
    this.buildJob = null;
    this.followJob = null;
    this.qBefore = null;
    this.shadowJob = null;
    this.disposePatches();
    this.ready = false;
    this.sunT = null;
    if (text) this.game.hud.toast(text, kind);
  }

  // ----- for the astronaut (eva.js): ground under a point in the ship's own metres ----------------------

  // The roof of a house at a point, as groundUnderShip gives the ground (Earth); -Infinity: none
  roofUnderShip(x, z) {
    if (!this.cfg.terrain) return -Infinity;
    return this.sim.city.roofAt(...this.latLon(x, z)) - this.alt;
  }

  groundUnderShip(x, z) {
    return this.heightAt(...this.toSite(x, z)) - this.alt;
  }
}
