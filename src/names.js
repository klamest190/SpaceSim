import { STATION_DEFS } from './world';

// German display names for bodies whose internal ids are English, and the short names of stations
const DE_NAMES = {
  Sun: 'Sonne',
  Mercury: 'Merkur',
  Venus: 'Venus',
  Earth: 'Erde',
  Mars: 'Mars',
  Jupiter: 'Jupiter',
  Saturn: 'Saturn',
  Uranus: 'Uranus',
  Neptune: 'Neptun',
  Moon: 'Mond',
  Io: 'Io',
  Europa: 'Europa',
  Titan: 'Titan',
  Ganymede: 'Ganymed',
  Callisto: 'Kallisto',
  Enceladus: 'Enceladus',
  Triton: 'Triton',
  // the realistic mode's further bodies (realBodies.js)
  Ceres: 'Ceres',
  Vesta: 'Vesta',
  Pluto: 'Pluto',
  Charon: 'Charon',
  Phobos: 'Phobos',
  Deimos: 'Deimos',
  Mimas: 'Mimas',
  Tethys: 'Tethys',
  Dione: 'Dione',
  Rhea: 'Rhea',
  Iapetus: 'Iapetus',
  Miranda: 'Miranda',
  Ariel: 'Ariel',
  Umbriel: 'Umbriel',
  Titania: 'Titania',
  Oberon: 'Oberon',
  Halley: 'Halley',
  Encke: 'Encke',
};
STATION_DEFS.forEach((d) => { DE_NAMES[d.name] = d.short; });

export function displayName(name) {
  return DE_NAMES[name] || name;
}
