import * as THREE from 'three';

// Where the moons of the other planets really stand (the realistic mode; Earth's Moon is computed in realSim.js).
//
// Each orbit is an ellipse that slowly turns: tipped against a fixed plane (close to the planet's equator, for the
// far moons towards its orbit) whose pole it circles, with its lowest point moving round. The numbers were fitted to
// JPL Horizons' positions from 2020 to 2040 and stay within half a degree of them there (Miranda within two), the
// great moons within a tenth or two. Mimas also swings ahead and behind over decades, in step with Tethys: q.
//
// [pole longitude, pole latitude (ecliptic J2000), tilt against that pole's plane, node, node's turn per year,
//  mean longitude, its motion per day, eccentricity, longitude of the lowest point, its turn per year,
//  semi-major axis (km), drift of the longitude over ten years, squared]; angles in degrees, at EPOCH
const EPOCH = 9855.5;   // days after J2000.0: 2026-12-26, 0 h
const ELEMENTS = {
  Phobos: [352.8436, 63.2907, 1.08, 153.3512, -159.1421, 64.7902, 1128.84494477, 0.0151, 313.8504, 158.9423, 9375, 0.125],
  Deimos: [352.7664, 64.1953, 1.7722, 194.7731, -6.6555, 110.8742, 285.16180831, 0.00013, 6.03, 17506.308, 23457, 0.031],
  Io: [247.7222, 87.7882, 0.0345, 52.1561, -48.9117, 325.8854, 203.48895771, 0.00414, 341.4389, -270.117, 421765, 0],
  Europa: [247.8042, 87.7811, 0.4574, 243.6167, -12.0423, 333.5368, 101.37472202, 0.00926, 161.1918, -270.0881, 671063, 0],
  Ganymede: [247.8608, 87.7887, 0.1406, 19.1356, -4.643, 67.3285, 50.3176072, 0.00217, 0.5581, 2.2044, 1070457, 0],
  Callisto: [261.2638, 88.1333, 0.4872, 272.6087, -0.2679, 281.6448, 21.57107093, 0.00723, 19.5736, 0.6409, 1882747, 0],
  Mimas: [79.5254, 61.9486, 1.5761, 2.695, -365.0683, 304.8093, 381.9957794, 0.01961, 250.0859, 365.5943, 185534, 14.434],
  Enceladus: [79.5248, 61.9485, 0.0083, 146.5568, -151.7661, 16.4297, 262.73188836, 0.00474, 221.773, 123.4375, 238033, 0],
  Tethys: [79.5221, 61.9494, 1.0917, 69.9794, -72.2637, 13.7384, 190.69785083, 0, 26.8913, -132905.4652, 294672, -0.702],
  Dione: [79.5182, 61.9516, 0.0284, 139.6313, -30.1151, 119.4708, 131.53493109, 0.0011, 281.6312, 310.4148, 377408, 0],
  Rhea: [79.4915, 61.9791, 0.3365, 39.6646, -10.0387, 237.4803, 79.69007789, 0.00083, 177.7635, 294.8255, 527292, -0.02],
  Titan: [79.0243, 62.2967, 0.0242, 106.9443, 11.8247, 355.4333, 22.57697209, 0.02871, 178.4779, 0.5128, 1221871, 0.01],
  Iapetus: [48.8867, 73.0935, 0.1127, 209.0741, -280.5315, 162.2548, 4.53794149, 0.02858, 232.3159, 0.0911, 3560715, -0.048],
  Miranda: [77.699, -7.6642, 4.445, 269.9092, -20.2828, 147.3949, 254.69062437, 0.00053, 62.4281, 820.798, 129833, 0],
  Ariel: [83.0236, -6.7163, 5.4149, 280.9967, 0.0005, 315.4651, 142.83563011, 0.00015, 253.5007, -263.7595, 190929, 0.13],
  Umbriel: [77.6644, -7.736, 0.0637, 109.0621, -3.4517, 302.379, 86.86887414, 0.00369, 63.301, 3.2523, 265983, 0],
  Titania: [77.6494, -7.7616, 0.0016, 257.8166, 244.9414, 295.368, 41.35141961, 0.00047, 328.4919, -6710.9477, 436299, 0.001],
  Oberon: [76.2744, -3.8188, 4.3294, 19.1615, -0.029, 358.3138, 26.73948944, 0.00043, 207.3491, 960.9096, 583396, 0],
  Triton: [139.214, -61.9152, 23.1173, 192.5089, -0.5249, 86.1644, 61.25726065, 0.00013, 114.7645, 0.4075, 354759, 0],
  Charon: [137.3938, -22.8891, 0.0015, 207.2176, -3.2579, 322.1714, 56.36253076, 0.00016, 172.491, 0.0023, 19596, 0],
};

const DEG = Math.PI / 180;
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();

// Directions on the ecliptic -> game axes (ecliptic north = +y)
const toGame = (x, y, z, out) => out.set(x, z, -y);

const frames = {};
Object.entries(ELEMENTS).forEach(([name, e]) => {
  const lon = e[0] * DEG, lat = e[1] * DEG;
  const px = Math.cos(lat) * Math.cos(lon), py = Math.cos(lat) * Math.sin(lon), pz = Math.sin(lat);
  // the plane's axes: X where it rises through the ecliptic, Y a quarter turn on, Z its pole
  const X = toGame(-Math.sin(lon), Math.cos(lon), 0, new THREE.Vector3());
  const Z = toGame(px, py, pz, new THREE.Vector3());
  frames[name] = { X, Z, Y: new THREE.Vector3().crossVectors(Z, X) };
});

export const hasMoonOrbit = (name) => name in ELEMENTS;
export const moonAxisKm = (name) => ELEMENTS[name][10];

// The moon's place relative to its planet (km, game axes) at a date (days after J2000); plane: gets the turn of its
// orbit's plane (its y axis the way it circles, by the right hand)
export function moonPosition(name, days, out, plane = null) {
  const e = ELEMENTS[name];
  const f = frames[name];
  const t = days - EPOCH;
  const years = t / 365.25;
  const slow = THREE.MathUtils.clamp(years / 10, -1.5, 1.5);
  const tilt = e[2] * DEG;
  const node = (e[3] + e[4] * years) * DEG;
  const L = (e[5] + e[6] * t + e[11] * slow * slow) * DEG;
  const ecc = e[7];
  const peri = (e[8] + e[9] * years) * DEG;
  const M = L - peri;
  let E = M + ecc * Math.sin(M);
  for (let i = 0; i < 4; i++) E -= (E - ecc * Math.sin(E) - M) / (1 - ecc * Math.cos(E));
  const x = Math.cos(E) - ecc, y = Math.sqrt(1 - ecc * ecc) * Math.sin(E);
  const r = e[10] * Math.hypot(x, y);
  const u = Math.atan2(y, x) + peri - node;
  const cn = Math.cos(node), sn = Math.sin(node), ci = Math.cos(tilt), si = Math.sin(tilt);
  const cu = Math.cos(u), su = Math.sin(u);
  out.set(0, 0, 0)
    .addScaledVector(f.X, r * (cu * cn - su * sn * ci))
    .addScaledVector(f.Y, r * (cu * sn + su * cn * ci))
    .addScaledVector(f.Z, r * su * si);
  if (plane) {
    _n.set(0, 0, 0).addScaledVector(f.X, sn * si).addScaledVector(f.Y, -cn * si).addScaledVector(f.Z, ci).normalize();
    _x.copy(f.X).addScaledVector(_n, -f.X.dot(_n)).normalize();
    _y.copy(_n);
    _z.crossVectors(_x, _y);
    plane.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  }
  return out;
}
