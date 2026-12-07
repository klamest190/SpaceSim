import * as THREE from 'three';
import { equatorialToGame } from './sky';

// The Sun's neighbours: every star system within about 17 light years that one can jump to in the realistic mode
// (realSim.js, realStars.js), with what is known of its stars. Positions J2000 (right ascension h m s, declination
// ° ' "), distances in light years from the parallaxes (Gaia DR3 where it has them, else Hipparcos), the stars'
// temperature (K), radius, luminosity and mass in solar units and their visual magnitude seen from Earth.
//
// Binaries: the companion's orbit round the primary as astronomers give it for a visual binary (Campbell elements:
// period in years, time of periastron as a year, eccentricity, semi-major axis in AU, inclination, position angle of
// the node and argument of periastron in degrees), so the pair stands where it really does on the date.

export const LY_PC = 0.306601;                 // parsecs per light year
export const PC_KM = 3.0856776e13;
export const LY_KM = 9.4607305e12;

// id, name, [ra h m s], [dec ° ' "], light years, stars
export const SOL_ID = 'sol';
const RAW = [
  ['alphacen', 'Alpha Centauri', [14, 39, 36.49], [-60, 50, 2.4], 4.344, [
    { name: 'Alpha Centauri A', spec: 'G2V', T: 5790, R: 1.2234, L: 1.519, M: 1.079, V: 0.01 },
    { name: 'Alpha Centauri B', spec: 'K1V', T: 5260, R: 0.8632, L: 0.5002, M: 0.909, V: 1.33,
      orbit: { P: 79.929, T: 1955.59, e: 0.524, a: 23.52, i: 79.32, node: 205.06, peri: 232.15 } },
  ]],
  ['proxima', 'Proxima Centauri', [14, 29, 42.95], [-62, 40, 46.2], 4.2465, [
    { name: 'Proxima Centauri', spec: 'M5,5V', T: 3042, R: 0.1542, L: 0.00155, M: 0.122, V: 11.13 },
  ]],
  ['barnard', 'Barnards Stern', [17, 57, 48.5], [4, 41, 36.1], 5.963, [
    { name: 'Barnards Stern', spec: 'M4V', T: 3195, R: 0.187, L: 0.0034, M: 0.162, V: 9.51 },
  ]],
  ['wolf359', 'Wolf 359', [10, 56, 28.92], [7, 0, 52], 7.856, [
    { name: 'Wolf 359', spec: 'M6V', T: 2749, R: 0.144, L: 0.00106, M: 0.11, V: 13.51 },
  ]],
  ['lalande21185', 'Lalande 21185', [11, 3, 20.19], [35, 58, 11.6], 8.304, [
    { name: 'Lalande 21185', spec: 'M2V', T: 3547, R: 0.392, L: 0.0195, M: 0.389, V: 7.52 },
  ]],
  ['sirius', 'Sirius', [6, 45, 8.92], [-16, 42, 58], 8.611, [
    { name: 'Sirius A', spec: 'A1V', T: 9940, R: 1.711, L: 25.4, M: 2.063, V: -1.46 },
    { name: 'Sirius B', spec: 'DA2 · Weißer Zwerg', T: 25000, R: 0.0084, L: 0.056, M: 1.018, V: 8.44, dwarf: true,
      orbit: { P: 50.128, T: 1994.572, e: 0.5914, a: 19.77, i: 136.34, node: 45.4, peri: 149.16 } },
  ]],
  ['luyten726', 'Luyten 726-8', [1, 39, 1.3], [-17, 57, 1], 8.79, [
    { name: 'Luyten 726-8 A', spec: 'M5,5V', T: 2670, R: 0.14, L: 0.00061, M: 0.102, V: 12.54 },
    { name: 'Luyten 726-8 B', spec: 'M6V', T: 2650, R: 0.14, L: 0.0004, M: 0.1, V: 12.99,
      orbit: { P: 26.28, T: 2008.0, e: 0.62, a: 5.5, i: 127.3, node: 147, peri: 286 } },
  ]],
  ['ross154', 'Ross 154', [18, 49, 49.36], [-23, 50, 10.4], 9.705, [
    { name: 'Ross 154', spec: 'M3,5V', T: 3248, R: 0.24, L: 0.0038, M: 0.17, V: 10.44 },
  ]],
  ['ross248', 'Ross 248', [23, 41, 54.99], [44, 10, 30.3], 10.3, [
    { name: 'Ross 248', spec: 'M6V', T: 2799, R: 0.16, L: 0.0018, M: 0.136, V: 12.29 },
  ]],
  ['epseri', 'Epsilon Eridani', [3, 32, 55.84], [-9, 27, 29.7], 10.475, [
    { name: 'Epsilon Eridani', spec: 'K2V', T: 5084, R: 0.735, L: 0.32, M: 0.82, V: 3.73 },
  ]],
  ['lacaille9352', 'Lacaille 9352', [23, 5, 52.04], [-35, 51, 11], 10.72, [
    { name: 'Lacaille 9352', spec: 'M0,5V', T: 3688, R: 0.474, L: 0.0368, M: 0.486, V: 7.34 },
  ]],
  ['ross128', 'Ross 128', [11, 47, 44.4], [0, 48, 16.4], 11.007, [
    { name: 'Ross 128', spec: 'M4V', T: 3192, R: 0.197, L: 0.00362, M: 0.168, V: 11.13 },
  ]],
  ['61cyg', '61 Cygni', [21, 6, 53.94], [38, 44, 57.9], 11.403, [
    { name: '61 Cygni A', spec: 'K5V', T: 4526, R: 0.665, L: 0.153, M: 0.70, V: 5.21 },
    { name: '61 Cygni B', spec: 'K7V', T: 4077, R: 0.595, L: 0.085, M: 0.63, V: 6.03,
      orbit: { P: 678, T: 1709, e: 0.4, a: 84.9, i: 51, node: 178, peri: 149 } },
  ]],
  ['procyon', 'Procyon', [7, 39, 18.12], [5, 13, 30], 11.46, [
    { name: 'Procyon A', spec: 'F5IV-V', T: 6530, R: 2.048, L: 6.93, M: 1.499, V: 0.34 },
    { name: 'Procyon B', spec: 'DQZ · Weißer Zwerg', T: 7740, R: 0.01234, L: 0.00049, M: 0.602, V: 10.7, dwarf: true,
      orbit: { P: 40.84, T: 1967.97, e: 0.40, a: 15.2, i: 31.1, node: 97.3, peri: 92.2 } },
  ]],
  ['groombridge34', 'Groombridge 34', [0, 18, 22.89], [44, 1, 22.6], 11.62, [
    { name: 'Groombridge 34 A', spec: 'M1,5V', T: 3700, R: 0.38, L: 0.022, M: 0.38, V: 8.08 },
  ]],
  ['epsind', 'Epsilon Indi', [22, 3, 21.66], [-56, 47, 9.5], 11.87, [
    { name: 'Epsilon Indi A', spec: 'K5V', T: 4630, R: 0.711, L: 0.21, M: 0.76, V: 4.69 },
  ]],
  ['taucet', 'Tau Ceti', [1, 44, 4.08], [-15, 56, 14.9], 11.912, [
    { name: 'Tau Ceti', spec: 'G8V', T: 5344, R: 0.793, L: 0.52, M: 0.783, V: 3.5 },
  ]],
  ['gj1061', 'GJ 1061', [3, 35, 59.7], [-44, 30, 45.7], 11.98, [
    { name: 'GJ 1061', spec: 'M5,5V', T: 2953, R: 0.156, L: 0.0017, M: 0.113, V: 13.03 },
  ]],
  ['yzceti', 'YZ Ceti', [1, 12, 30.64], [-16, 59, 56.4], 12.11, [
    { name: 'YZ Ceti', spec: 'M4,5V', T: 3151, R: 0.157, L: 0.0022, M: 0.13, V: 12.07 },
  ]],
  ['luyten', 'Luytens Stern', [7, 27, 24.5], [5, 13, 32.8], 12.35, [
    { name: 'Luytens Stern', spec: 'M3,5V', T: 3382, R: 0.293, L: 0.0088, M: 0.29, V: 9.87 },
  ]],
  ['teegarden', 'Teegardens Stern', [2, 53, 0.85], [16, 52, 53.3], 12.5, [
    { name: 'Teegardens Stern', spec: 'M7V', T: 2904, R: 0.107, L: 0.00073, M: 0.097, V: 15.13 },
  ]],
  ['kapteyn', 'Kapteyns Stern', [5, 11, 40.59], [-45, 1, 6.4], 12.83, [
    { name: 'Kapteyns Stern', spec: 'sdM1', T: 3570, R: 0.291, L: 0.012, M: 0.274, V: 8.85 },
  ]],
  ['lacaille8760', 'Lacaille 8760', [21, 17, 15.27], [-38, 52, 2.5], 12.95, [
    { name: 'Lacaille 8760', spec: 'M0V', T: 3800, R: 0.51, L: 0.072, M: 0.6, V: 6.67 },
  ]],
  ['kruger60', 'Krüger 60', [22, 27, 59.47], [57, 41, 45.1], 13.07, [
    { name: 'Krüger 60 A', spec: 'M3V', T: 3180, R: 0.35, L: 0.01, M: 0.27, V: 9.79 },
  ]],
  ['wolf1061', 'Wolf 1061', [16, 30, 18.06], [-12, 39, 45.3], 14.05, [
    { name: 'Wolf 1061', spec: 'M3V', T: 3342, R: 0.307, L: 0.0094, M: 0.294, V: 10.07 },
  ]],
  ['vanmaanen', 'Van Maanens Stern', [0, 49, 9.9], [5, 23, 19], 14.07, [
    { name: 'Van Maanens Stern', spec: 'DZ8 · Weißer Zwerg', T: 6220, R: 0.011, L: 0.00017, M: 0.68, V: 12.37, dwarf: true },
  ]],
  ['gj876', 'Gliese 876', [22, 53, 16.73], [-14, 15, 49.3], 15.24, [
    { name: 'Gliese 876', spec: 'M4V', T: 3348, R: 0.376, L: 0.0122, M: 0.37, V: 10.17 },
  ]],
  ['40eri', '40 Eridani', [4, 15, 16.32], [-7, 39, 10.3], 16.26, [
    { name: '40 Eridani A', spec: 'K0,5V', T: 5126, R: 0.81, L: 0.457, M: 0.78, V: 4.43 },
  ]],
  ['70oph', '70 Ophiuchi', [18, 5, 27.29], [2, 30, 0.4], 16.58, [
    { name: '70 Ophiuchi A', spec: 'K0V', T: 5300, R: 0.83, L: 0.6, M: 0.9, V: 4.2 },
    { name: '70 Ophiuchi B', spec: 'K4V', T: 4390, R: 0.67, L: 0.15, M: 0.7, V: 6.0,
      orbit: { P: 88.38, T: 1984.24, e: 0.499, a: 23.1, i: 121.1, node: 302.1, peri: 194 } },
  ]],
  ['altair', 'Altair', [19, 50, 46.99], [8, 52, 5.9], 16.73, [
    { name: 'Altair', spec: 'A7V', T: 7700, R: 1.79, L: 10.6, M: 1.86, V: 0.76 },
  ]],
];

const DEG = Math.PI / 180;

function makeSystem(id, name, ra, dec, ly, stars) {
  const raDeg = ra ? (ra[0] + ra[1] / 60 + ra[2] / 3600) * 15 : 0;
  const s = dec ? Math.sign(dec[0]) || 1 : 1;
  const decDeg = dec ? s * (Math.abs(dec[0]) + dec[1] / 60 + dec[2] / 3600) : 0;
  const pc = ly * LY_PC;
  const dir = equatorialToGame(raDeg, decDeg);
  // On the sky at the system: north (declination up) and east (right ascension up), in game axes
  const north = equatorialToGame(raDeg, decDeg + 0.01).sub(dir).normalize();
  const east = new THREE.Vector3().crossVectors(north, dir).normalize();
  stars.forEach((st) => {
    // Absolute visual magnitude, from the brightness seen from here
    st.absV = ly > 0 ? st.V - 5 * Math.log10(pc / 10) : st.V;
  });
  return { id, name, ra: raDeg, dec: decDeg, ly, pc, dir, north, east, pos: dir.clone().multiplyScalar(pc), stars };
}

export const SOL = makeSystem(SOL_ID, 'Sonnensystem', null, null, 0, [
  { name: 'Sonne', spec: 'G2V', T: 5772, R: 1, L: 1, M: 1, V: 4.83 },
]);
export const NEAR_SYSTEMS = RAW.map((r) => makeSystem(...r));
export const ALL_SYSTEMS = [SOL, ...NEAR_SYSTEMS];

// Where the companion stands relative to the primary on a date (days from J2000), in AU along game axes
export function companionOffset(sys, star, days, out = new THREE.Vector3()) {
  const o = star.orbit;
  if (!o) return out.set(0, 0, 0);
  const year = 2000 + days / 365.25;
  const M = (2 * Math.PI * (((year - o.T) / o.P) % 1));
  let E = M;
  for (let k = 0; k < 12; k++) E -= (E - o.e * Math.sin(E) - M) / (1 - o.e * Math.cos(E));
  const X = Math.cos(E) - o.e;
  const Y = Math.sqrt(1 - o.e * o.e) * Math.sin(E);
  const w = o.peri * DEG, W = o.node * DEG, i = o.i * DEG;
  // Thiele-Innes constants: x towards north, y towards east, z along the line of sight
  const A = o.a * (Math.cos(w) * Math.cos(W) - Math.sin(w) * Math.sin(W) * Math.cos(i));
  const B = o.a * (Math.cos(w) * Math.sin(W) + Math.sin(w) * Math.cos(W) * Math.cos(i));
  const F = o.a * (-Math.sin(w) * Math.cos(W) - Math.cos(w) * Math.sin(W) * Math.cos(i));
  const G = o.a * (-Math.sin(w) * Math.sin(W) + Math.cos(w) * Math.cos(W) * Math.cos(i));
  const C = o.a * Math.sin(w) * Math.sin(i);
  const H = o.a * Math.cos(w) * Math.sin(i);
  const x = A * X + F * Y;
  const y = B * X + G * Y;
  const z = C * X + H * Y;
  return out.copy(sys.north).multiplyScalar(x).addScaledVector(sys.east, y).addScaledVector(sys.dir, z);
}

// The companions a system shows as bodies of their own (those with an orbit round the primary)
export function companions(sys) {
  return sys.stars.slice(1).filter((s) => s.orbit);
}

// German: "Stern der Klasse M5,5V" and the like for the data sheets
export function starKind(st) {
  if (st.dwarf) return `Weißer Zwerg (${st.spec.split(' ')[0]})`;
  const cls = st.spec[0];
  const kind = { O: 'Blauer Riese', B: 'Blauweißer Stern', A: 'Weißer Stern', F: 'Gelbweißer Stern', G: 'Gelber Zwerg', K: 'Oranger Zwerg', M: 'Roter Zwerg' }[cls];
  if (st.spec.startsWith('sd')) return `Roter Unterzwerg (${st.spec})`;
  return `${kind || 'Stern'} (${st.spec})`;
}
