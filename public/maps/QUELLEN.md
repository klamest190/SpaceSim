# Quellen der Karten (Realmodus)

Alle Karten stammen von Raumsonden und Satelliten der NASA bzw. vom USGS und sind gemeinfrei
(Werke der US-Bundesregierung). Für das Spiel wurden sie verkleinert, als JPEG gespeichert und
teils farblich angeglichen (Lücken gefüllt, Graustufenkarten mit der echten Farbe des Körpers getönt).
Alle Karten sind zylindrisch (equirektangulär), Längengrad 0 in der Mitte, Osten rechts. Wo eine Sonde einen
Teil nie gesehen hat (Uranusmonde und Charon im Norden bzw. Süden, Plutos Süden), ist er mit der gegenüberliegenden
Seite (an der Mitte gespiegelt) gefüllt, und was dann noch fehlt, weich aus den Rändern verlaufen. Das ist also
nicht die echte Oberfläche, nur ein Platzhalter.

| Datei | Körper | Quelle |
|---|---|---|
| earth_day_01/04/07/10.jpg | Erde (Januar, April, Juli, Oktober) | NASA Earth Observatory, Blue Marble Next Generation (R. Stöckli), Monatskarten 2004 |
| earth_night.jpg | Erde, Stadtlichter | NASA Earth Observatory, Black Marble 2016 (Suomi NPP VIIRS) |
| earth_clouds.jpg | Erde, Wolken | NASA Visible Earth, „cloud_combined_2048“ (MODIS) |
| moon.jpg | Mond | NASA SVS, CGI Moon Kit: LRO LROC WAC Farbmosaik |
| moon_height.png | Mond, Höhen | NASA SVS, CGI Moon Kit: LRO LOLA Höhenmodell (ldem_16_uint, 1/16°), auf 1/8° gemittelt. Höhe über 1737,4 km + 10.000 m als 16 Bit: Rot = oberes Byte, Grün = unteres Byte |
| mercury.jpg | Merkur | NASA/JHU APL/Carnegie, MESSENGER MDIS Globalmosaik |
| mercury_height.png | Merkur, Höhen | USGS Astrogeology / NASA / JHU APL, MESSENGER „Global DEM 665 m v2“, auf 1/8° ausgedünnt und auf 4 m gerundet. Höhe über 2439,4 km + 10.000 m als 16 Bit wie beim Mond |
| mars.jpg | Mars | NASA/USGS, Viking MDIM 2.1 Farbmosaik |
| jupiter.jpg | Jupiter | NASA/JPL/Space Science Institute, Cassini, Zylinderkarte Dezember 2000 (PIA07782) |
| io.jpg | Io | USGS Astrogeology, Galileo SSI/Voyager Globalmosaik (ClrMerge, 1 km) |
| europa.jpg | Europa | USGS Astrogeology, Voyager/Galileo SSI Globalmosaik (500 m) |
| ganymede.jpg | Ganymed | USGS Astrogeology, Voyager/Galileo SSI Globalmosaik (1 km) |
| callisto.jpg | Kallisto | USGS Astrogeology, Voyager/Galileo SSI Globalmosaik (1 km) |
| enceladus.jpg | Enceladus | NASA/JPL-Caltech/Space Science Institute/LPI, Cassini ISS Globalkarte |
| phobos.jpg | Phobos | USGS Astrogeology / DLR, Viking-Globalmosaik (40 px/°) |
| ceres.jpg | Ceres | USGS Astrogeology / DLR, Dawn Framing Camera Globalmosaik (Okt. 2015) |
| vesta.jpg | Vesta | USGS Astrogeology, Dawn Framing Camera HAMO-Globalmosaik |
| mimas.jpg | Mimas | NASA/JPL-Caltech/Space Science Institute/LPI, Cassini-Farbkarte PIA18437 (als Graustufen) |
| tethys.jpg | Tethys | USGS Astrogeology, Cassini-Globalmosaik (293 m) |
| dione.jpg | Dione | USGS Astrogeology, Cassini/Voyager-Globalmosaik (154 m) |
| rhea.jpg | Rhea | USGS Astrogeology, Cassini/Voyager-Globalmosaik (417 m) |
| iapetus.jpg | Iapetus | USGS Astrogeology, Cassini/Voyager-Globalmosaik (783 m) |
| miranda.jpg, ariel.jpg, umbriel.jpg, titania.jpg, oberon.jpg | Uranusmonde | Caltech/JPL/USGS, Voyager-2-Mosaike (nur die Südhalbkugel wurde gesehen) |
| pluto.jpg | Pluto | NASA/JHU APL/SwRI, New Horizons Farbkarte |
| charon.jpg | Charon | USGS Astrogeology, New Horizons LORRI/MVIC-Globalmosaik (300 m) |

Ohne eigene Karte (dort verdecken Wolken oder Dunst die Oberfläche, es gibt keine gemeinfreie globale
Aufnahme, oder es ist ein Komet): Sonne, Venus, Saturn, Uranus, Neptun, Titan, Triton, Deimos, Halley, Encke.
Sie behalten die berechneten Oberflächen.

## Erde, Mond, Mars und Merkur aus der Nähe (wird beim Fliegen nachgeladen)

Unter dem Schiff lädt das Spiel feinere Kacheln nach (gemeinfrei):

- Erde: bis 500 m pro Pixel aus den NASA Global Imagery Browse Services (GIBS): tagsüber
  „BlueMarble_NextGeneration“, nachts „VIIRS_Black_Marble“ (2016).
- Mond: NASA Solar System Treks (trek.nasa.gov), LRO-WAC-Mosaik „LRO_WAC_Mosaic_Global_303ppd_v02“, bis etwa 80 m pro Pixel.
- Mars: NASA Solar System Treks, Viking-Farbmosaik „Mars_Viking_MDIM21_ClrMosaic_global_232m“, bis etwa 330 m pro Pixel.
- Merkur: NASA Solar System Treks, MESSENGER-MDIS-Mosaik „Mercury_MESSENGER_MDIS_Basemap_BDR_Mosaic_Global_166m“,
  bis etwa 230 m pro Pixel.

Das Spiel nimmt aus den Kacheln nur die feine Struktur, Farbe und Jahreszeit bleiben die der Karten oben.
Ohne Internet bleibt es bei den Karten oben.

Die Relief-Schattierung von Mond, Mars und Merkur aus der Umlaufbahn kommt aus moon_height.png, mars_height.png und
mercury_height.png.
Die Wolkenhöhen der Erde sind nicht gemessen: das Spiel leitet sie aus der Wolkendichte der Wolkenkarte ab
(dichte Wolken höher, in den Tropen am höchsten).

## Bahnen der Monde

`src/moonOrbits.js`: Bahnelemente, angepasst an die Positionen aus NASA/JPL Horizons für 2020 bis 2040. Die Abweichung liegt
dort unter 0,7°, nur bei Miranda bis 1,7°.

## Satelliten

Bahndaten: CelesTrak (öffentliche NORAD-Daten), alle 12 Stunden frisch geladen. Ohne Verbindung gelten die
eingebauten Daten: `src/realCraftData.js` (ISS, Tiangong, Hubble, GPS, Galileo, Stand 04.12.2026) und
`public/data/swarm.json` (Starlink, OneWeb, Kuiper, Stand 05.12.2026).

## Die Erde aus der Nähe (Landen und Tiefflug)

Unter etwa 1.000 km Höhe lädt das Spiel den echten Boden in Kacheln aus dem Internet (`src/earthTileWorker.js`), bis
etwa 24 Bilder je Sekunde und Server (Höhen von Amazons Speicher: 90), und nichts davon wird im Projekt gespeichert. Ohne Internet bleibt die glatte
Erdkugel.

| Was | Quelle | Lizenz |
|---|---|---|
| Höhen | Terrain Tiles (Mapzen / AWS Open Data, Format „terrarium“): SRTM, GMTED2010, ETOPO1 und Landesvermessungen, etwa 30 m | frei, mit Nennung |
| Satellitenbilder | Sentinel-2 cloudless – https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017), 10 m | CC BY 4.0 |
| Häuser, Straßen, Brücken, Wälder, Gewässer (`src/earthCityWorker.js`) | © OpenStreetMap-Mitwirkende, über OpenFreeMap (https://openfreemap.org), Schema © OpenMapTiles | ODbL, mit Nennung |
| ground/ground_color.jpg, ground_normal.jpg | Poly Haven: leafy_grass, rock_ground_02, gravelly_sand, forrest_ground_01, je vier untereinander | CC0 |

Die Farben der Satellitenbilder sind aufgehellt und etwas entsättigt. Relief unter etwa 30 m, Wellen und die Struktur des
Bodens sind berechnet. Sehenswürdigkeiten sind selbst gebaut (`src/landmarks.js`); Fassaden, Dachformen, Bäume und Verkehr
sind erfunden, wo die Karte nichts dazu sagt. Wo Wolken stehen, sagt earth_clouds.jpg; ihre Form ist berechnet.

## Landen (Taste L)

Die Höhen beim Landen auf Mond, Mars und Merkur sind gemessen:

| Datei | Körper | Quelle |
|---|---|---|
| moon_height.png | Mond | NASA SVS, CGI Moon Kit: LRO LOLA Höhenmodell (siehe oben) |
| mars_height.png | Mars | NASA/GSFC, Mars Global Surveyor MOLA, PDS MEGDR „MEGT90N000EB“ (1/16°, Median-Topographie über dem Areoid), auf 1/8° gemittelt und auf 4 m gerundet. Höhe + 10.000 m als 16 Bit: Rot = oberes Byte, Grün = unteres Byte |
| mercury_height.png | Merkur | MESSENGER-Höhenmodell (siehe oben) |

Für Ceres, Io, Europa, Ganymed, Kallisto, Enceladus, Tethys, Dione, Rhea, Iapetus, Pluto und Charon gibt es keine Höhenkarte
im Spiel: Ihre Farbe kommt aus den Karten oben, das Gelände ist erfunden, passend zu dem, was die Bilder zeigen.

Alles Feinere (Hügel, Krater unter etwa 10 km, Dünen, Felsen) wird beim Landen berechnet und ist erfunden, aber an jeder
Stelle bei jeder Landung gleich.

## Nachbarsterne (Sprung zu den Sternen)

- Entfernungen der hellen Sterne am Himmel (`src/starDistances.js`): Parallaxen aus dem Hipparcos-Katalog (ESA 1997),
  neue Reduktion von F. van Leeuwen (2007), VizieR-Katalog I/311, nach Ort und Helligkeit dem Yale Bright Star
  Catalogue zugeordnet. Sterne ohne brauchbare Parallaxe bleiben fest am Himmel.
- Die 30 nahen Systeme (`src/nearStars.js`): Orte, Entfernungen und Helligkeiten nach Gaia DR3 und Hipparcos;
  Spektraltypen, Temperaturen, Radien und Leuchtkräfte nach der Fachliteratur (gerundet). Die Bahnen der
  Doppelsterne (Alpha Centauri, Sirius, Procyon, 61 Cygni, 70 Ophiuchi, Luyten 726-8) folgen veröffentlichten
  Bahnelementen; einige davon sind nur ungefähr bekannt.
- Planeten um andere Sterne gibt es noch nicht im Spiel.
