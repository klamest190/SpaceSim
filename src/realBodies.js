// The bodies the realistic mode adds to the career's nine planets and eight moons: the dwarf planets Pluto and
// Ceres, the protoplanet Vesta, Mars's two little moons, five more moons of Saturn, Uranus's five large moons,
// Pluto's Charon and the comets Halley and Encke. Each borrows a baked surface from a career body of similar
// look (twin) until the spacecraft map in realMaps.js has loaded over it.
//
// realRadius: mean radius (km); axes: the three semi-axes (km) of a lumpy body, the first towards its planet,
// the second along its pole; lumpy: how far bumps and hollows push its outline in or out (share of the radius);
// light: brightness of the surface against the twin's (albedo); details.funFact for
// the target panel. Sizes and orbits after NASA/JPL fact sheets.

export const EXTRA_BODIES = [
  {
    name: 'Ceres', twin: 'Moon', realRadius: 469.7, light: 0.75, orbitPeriod: 1680.5,
    details: { funFact: 'Der größte Körper im Asteroidengürtel und der einzige Zwergplanet im inneren Sonnensystem. Die hellen Flecken im Krater Occator sind Salz aus einem Sole-Reservoir unter der Kruste.' },
  },
  {
    name: 'Vesta', twin: 'Moon', realRadius: 262.7, axes: [286.3, 223.2, 278.6], light: 1.35, orbitPeriod: 1324.7,
    details: { funFact: 'Ein Protoplanet, der nie ganz zum Planeten wurde. Der Einschlag, der das Becken Rheasilvia am Südpol schlug, warf ein Prozent von Vesta ins All; Brocken davon fallen als Meteoriten auf die Erde.' },
  },
  {
    name: 'Pluto', twin: 'Triton', realRadius: 1188.3, light: 1.0, orbitPeriod: 90560,
    details: { funFact: 'Das helle „Herz“ Tombaugh Regio ist ein Gletscher aus Stickstoffeis. Pluto und Charon zeigen einander immer dieselbe Seite und kreisen um einen Punkt zwischen ihnen.' },
  },
  {
    name: 'Halley', twin: 'Mercury', realRadius: 5.5, axes: [7.5, 4.1, 4.1], light: 0.2, lumpy: 0.22, orbitPeriod: 27510, comet: { M1: 5.5, K1: 8 },
    details: { funFact: 'Kehrt alle 75 Jahre zurück, zuletzt 1986, wieder im Juli 2061. Jetzt ist er fast am fernsten Punkt seiner Bahn: ein dunkler, kalter Brocken ohne Schweif, schwärzer als Kohle.' },
  },
  {
    name: 'Encke', twin: 'Mercury', realRadius: 2.4, axes: [3.0, 1.9, 2.3], light: 0.2, lumpy: 0.2, orbitPeriod: 1206, comet: { M1: 15.9, K1: 4.5 },
    details: { funFact: 'Der Komet mit der kürzesten bekannten Umlaufzeit: alle 3,3 Jahre an der Sonne, zuletzt im Oktober 2023, wieder im Februar 2027. Seine Staubspur bringt im November die Tauriden-Sternschnuppen.' },
  },
];

export const EXTRA_MOONS = [
  {
    name: 'Phobos', parent: 'Mars', twin: 'Moon', realRadius: 11.1, axes: [13.0, 9.1, 11.4], light: 0.5, lumpy: 0.06,
    details: { funFact: 'Rast in 7 h 39 min um den Mars, schneller als der Mars sich dreht: dort geht er im Westen auf. Er sinkt langsam und wird in etwa 50 Millionen Jahren zerbrechen.' },
  },
  {
    name: 'Deimos', parent: 'Mars', twin: 'Mercury', realRadius: 6.2, axes: [7.8, 5.1, 6.0], light: 0.5, lumpy: 0.08,
    details: { funFact: 'Vom Mars aus nur ein heller Stern, kaum als Scheibe zu sehen. Sein Staub hat die Krater fast zugeschüttet: die Oberfläche wirkt glatt.' },
  },
  {
    name: 'Mimas', parent: 'Saturn', twin: 'Enceladus', realRadius: 198.2, light: 0.85,
    details: { funFact: 'Der Krater Herschel ist ein Drittel so breit wie der ganze Mond. Der Einschlag hätte ihn beinahe zerrissen.' },
  },
  {
    name: 'Tethys', parent: 'Saturn', twin: 'Enceladus', realRadius: 531.1, light: 0.95,
    details: { funFact: 'Fast reines Wassereis. Der Graben Ithaca Chasma zieht sich über drei Viertel des Mondes, 100 km breit und bis zu 3 km tief.' },
  },
  {
    name: 'Dione', parent: 'Saturn', twin: 'Enceladus', realRadius: 561.4, light: 0.85,
    details: { funFact: 'Die hellen Schlieren auf der Rückseite sind keine Wolken, sondern Eisklippen, hunderte Meter hoch, an Brüchen der Kruste.' },
  },
  {
    name: 'Rhea', parent: 'Saturn', twin: 'Enceladus', realRadius: 763.8, light: 0.8,
    details: { funFact: 'Saturns zweitgrößter Mond: ein Ball aus Eis und etwas Gestein, über und über verkratert, mit einer hauchdünnen Hülle aus Sauerstoff.' },
  },
  {
    name: 'Iapetus', parent: 'Saturn', twin: 'Enceladus', realRadius: 734.5, light: 0.75,
    details: { funFact: 'Zweifarbig: die vorauseilende Seite schwarz wie Asphalt, die andere hell wie Schnee. Um den Äquator läuft ein Wall, bis zu 20 km hoch.' },
  },
  {
    name: 'Miranda', parent: 'Uranus', twin: 'Ganymede', realRadius: 235.8, light: 0.9,
    details: { funFact: 'Ein Flickwerk aus völlig verschiedenen Landschaften. Die Klippe Verona Rupes ist rund 20 km hoch, die höchste im Sonnensystem.' },
  },
  {
    name: 'Ariel', parent: 'Uranus', twin: 'Ganymede', realRadius: 578.9, light: 0.95,
    details: { funFact: 'Der hellste der Uranusmonde, mit der jüngsten Oberfläche: lange Gräben, deren Böden einst von Eis-Lava geflutet wurden.' },
  },
  {
    name: 'Umbriel', parent: 'Uranus', twin: 'Callisto', realRadius: 584.7, light: 0.7,
    details: { funFact: 'Der dunkelste der großen Uranusmonde. Rätselhaft ist der helle Ring im Krater Wunda nahe seinem Äquator.' },
  },
  {
    name: 'Titania', parent: 'Uranus', twin: 'Ganymede', realRadius: 788.9, light: 0.85,
    details: { funFact: 'Der größte Mond des Uranus. Wie alle Uranusmonde liegt seine Bahn fast senkrecht zur Bahn der Planeten, weil Uranus auf der Seite liegt.' },
  },
  {
    name: 'Oberon', parent: 'Uranus', twin: 'Callisto', realRadius: 761.4, light: 0.8,
    details: { funFact: 'Der äußerste große Uranusmond, alt und verkratert. Manche Kraterböden sind mit dunklem Material gefüllt.' },
  },
  {
    name: 'Charon', parent: 'Pluto', twin: 'Callisto', realRadius: 606, light: 1.1,
    details: { funFact: 'Halb so groß wie Pluto: eher ein Doppelplanet als ein Mond. Die rötliche Kappe am Nordpol ist Gas, das Pluto verliert und das auf Charon gefriert.' },
  },
];

// The order the bodies are listed and cycled in: outwards from the Sun, the comets last
export const BODY_ORDER = ['Sun', 'Mercury', 'Venus', 'Earth', 'Mars', 'Vesta', 'Ceres', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto', 'Halley', 'Encke'];
