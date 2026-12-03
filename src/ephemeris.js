import * as THREE from 'three';

// Where the planets really are. Keplerian elements of the eight planets (Earth: the Earth-Moon barycentre) for the
// J2000 ecliptic and equinox, with their drift per century: E. M. Standish, "Keplerian Elements for Approximate
// Positions of the Major Planets" (JPL), valid 1800-2050 to well under a degree. Each orbit is a real ellipse
// with its real tilt; a planet's place on it follows from the date.
//
// The game starts on today's date and then runs on in its own time lapse (DAYS_PER_SECOND), so the sky the pilot
// sees on day one is the real one: Jupiter, Saturn and the Sun stand among the same stars as tonight.

//            a (AU)                     e                        I (deg)                  L (deg)                         long. peri (deg)           long. node (deg)
const ELEMENTS = {
  Mercury: [[0.38709927, 0.00000037], [0.20563593, 0.00001906], [7.00497902, -0.00594749], [252.25032350, 149472.67411175], [77.45779628, 0.16047689], [48.33076593, -0.12534081]],
  Venus: [[0.72333566, 0.00000390], [0.00677672, -0.00004107], [3.39467605, -0.00078890], [181.97909950, 58517.81538729], [131.60246718, 0.00268329], [76.67984255, -0.27769418]],
  Earth: [[1.00000261, 0.00000562], [0.01671123, -0.00004392], [-0.00001531, -0.01294668], [100.46457166, 35999.37244981], [102.93768193, 0.32327364], [0, 0]],
  Mars: [[1.52371034, 0.00001847], [0.09339410, 0.00007882], [1.84969142, -0.00813131], [-4.55343205, 19140.30268499], [-23.94362959, 0.44441088], [49.55953891, -0.29257343]],
  Jupiter: [[5.20288700, -0.00011607], [0.04838624, -0.00013253], [1.30439695, -0.00183714], [34.39644051, 3034.74612775], [14.72847983, 0.21252668], [100.47390909, 0.20469106]],
  Saturn: [[9.53667594, -0.00125060], [0.05386179, -0.00050991], [2.48599187, 0.00193609], [49.95424423, 1222.49362201], [92.59887831, -0.41897216], [113.66242448, -0.28867794]],
  Uranus: [[19.18916464, -0.00196176], [0.04725744, -0.00004397], [0.77263783, -0.00242939], [313.23810451, 428.48202785], [170.95427630, 0.40805281], [74.01692503, 0.04240589]],
  Neptune: [[30.06992276, 0.00026291], [0.00859048, 0.00005105], [1.77004347, 0.00035372], [-55.12002969, 218.45945325], [44.96476227, -0.32241464], [131.78422574, -0.00508664]],
  // Dwarf planets and comets for the realistic mode: osculating elements from the JPL Small-Body Database (Pluto
  // epoch 2016, Ceres and Vesta 2026, Halley 1968, Encke 2025), carried to J2000 by their mean motion. Without the
  // planets' pull they drift slowly away from the truth, but stay within a few degrees for decades round today.
  Pluto: [[39.58862939, 0], [0.25183788, 0], [17.14771141, 0], [238.77189282, 144.52354285], [224.00138557, 0], [110.29238405, 0]],
  Ceres: [[2.76555260, 0], [0.07969230, 0], [10.58802780, 0], [158.74556449, 7827.47005993], [153.54284135, 0], [80.24862682, 0]],
  Vesta: [[2.36136597, 0], [0.09020374, 0], [7.14392555, 0], [233.74900905, 9920.86064867], [255.16994109, 0], [103.70129327, 0]],
  Halley: [[17.92863505, 0], [0.96793600, 0], [162.19053004, 0], [237.23068671, 474.21300290], [171.34037867, 0], [59.09894721, 0]],
  Encke: [[2.21824020, 0], [0.84705771, 0], [11.34200234, 0], [87.33368572, 10896.35992160], [161.29442298, 0], [334.01340586, 0]],
};

export const AU = 1495.978707;       // game units (1 unit = 100.000 km)
// The game's time lapse, as before: an Earth year in about three hours of play (0.032 days per second)
export const DAYS_PER_SECOND = 0.08 / 2.5;
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
const DEG = Math.PI / 180;

// Days since J2000.0 (1 January 2000, 12:00 TT) for a JS date
export function daysSinceJ2000(date = new Date()) {
  return (date.getTime() - J2000_MS) / 86400000;
}

export function dateFromDays(days) {
  return new Date(J2000_MS + days * 86400000);
}

export function hasElements(name) {
  return !!ELEMENTS[name];
}

// Heliocentric position of a planet `days` after J2000, in game units and game axes (ecliptic north = +y,
// the vernal equinox along +x, matching the star sky in sky.js)
export function planetPosition(name, days, out = new THREE.Vector3()) {
  const el = ELEMENTS[name];
  if (!el) return out.set(0, 0, 0);
  const T = days / 36525;
  const v = (i) => el[i][0] + el[i][1] * T;
  const a = v(0), e = v(1), I = v(2) * DEG, L = v(3) * DEG, peri = v(4) * DEG, node = v(5) * DEG;
  const w = peri - node;
  let M = (L - peri) % (2 * Math.PI);
  if (M > Math.PI) M -= 2 * Math.PI;
  if (M < -Math.PI) M += 2 * Math.PI;
  // Kepler's equation, M = E - e sin E, by Newton's method (the start after Danby holds for comets' e near 1 too)
  let E = M + 0.85 * e * Math.sign(Math.sin(M) || 1);
  for (let k = 0; k < 40; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-12) break;
  }
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cN = Math.cos(node), sN = Math.sin(node), cI = Math.cos(I), sI = Math.sin(I);
  const x = (cw * cN - sw * sN * cI) * xp + (-sw * cN - cw * sN * cI) * yp;
  const y = (cw * sN + sw * cN * cI) * xp + (-sw * sN + cw * cN * cI) * yp;
  const z = sw * sI * xp + cw * sI * yp;
  // Ecliptic (x, y, z) -> game (x, z, -y), as equatorialToGame does for the stars
  return out.set(x * AU, z * AU, -y * AU);
}
