import * as THREE from 'three';
import { SurfaceDetail, DETAIL_BODIES } from './surfaceDetail';

// The real faces of the bodies for the realistic mode: global maps from spacecraft, public domain (NASA, USGS; the
// sources are listed in public/maps/QUELLEN.md). They replace the career's invented surfaces on the true-size
// bodies of realSim.js once loaded; until then the invented ones stand in.
//
// The planet shaders look a map up by longitude atan(z, x) with east longitudes running towards -z, so a map with
// east to the right is mirrored left to right here, and turned upside down for a data texture (row 0 = south).
// What the shaders read: colour in rgb; alpha is the ocean mask on Earth and the height elsewhere. Earth's second
// map: city lights (r), clouds (g), height (b). Io's second map: glowing lava (r).

const BASE = `${import.meta.env.BASE_URL}maps/`;

// color: the map; height: a laser altimeter's elevation map (16 bits: metres + 10.000 in red and green) for the
// relief, with relief: its exaggeration (1 = true; a little more reads better from orbit, where the map's own
// shading already carries the small features); tint: a black-and-white map coloured by the body's true hue;
// grey: a false-colour map read as brightness only; lava: glowing paterae
const MAPS = {
  Mercury: { color: 'mercury.jpg', height: 'mercury_height.png', relief: 1.4, tint: [1.0, 0.93, 0.84] },
  Moon: { color: 'moon.jpg', height: 'moon_height.png', relief: 1.4 },
  Mars: { color: 'mars.jpg', height: 'mars_height.png', relief: 1.4 },
  Jupiter: { color: 'jupiter.jpg' },
  Io: { color: 'io.jpg', lava: true },
  Europa: { color: 'europa.jpg', tint: [1.0, 0.93, 0.82] },
  Ganymede: { color: 'ganymede.jpg' },
  Callisto: { color: 'callisto.jpg', tint: [0.96, 0.86, 0.74] },
  Enceladus: { color: 'enceladus.jpg', grey: true, tint: [0.97, 0.99, 1.0] },
  // The bodies only the realistic mode has (realBodies.js). Most maps are black and white: tinted to the body's hue
  Phobos: { color: 'phobos.jpg', tint: [0.95, 0.86, 0.76] },
  Ceres: { color: 'ceres.jpg', tint: [0.92, 0.9, 0.86] },
  Vesta: { color: 'vesta.jpg', tint: [1.0, 0.94, 0.86] },
  Mimas: { color: 'mimas.jpg', grey: true, tint: [0.98, 0.98, 1.0] },
  Tethys: { color: 'tethys.jpg', tint: [1.0, 0.99, 0.97] },
  Dione: { color: 'dione.jpg', tint: [1.0, 0.99, 0.97] },
  Rhea: { color: 'rhea.jpg', tint: [1.0, 0.98, 0.95] },
  Iapetus: { color: 'iapetus.jpg', tint: [1.0, 0.95, 0.88] },
  Miranda: { color: 'miranda.jpg', tint: [0.95, 0.95, 0.97] },
  Ariel: { color: 'ariel.jpg', tint: [0.95, 0.95, 0.97] },
  Umbriel: { color: 'umbriel.jpg', tint: [0.92, 0.92, 0.94] },
  Titania: { color: 'titania.jpg', tint: [0.96, 0.94, 0.92] },
  Oberon: { color: 'oberon.jpg', tint: [0.96, 0.93, 0.9] },
  Pluto: { color: 'pluto.jpg' },
  Charon: { color: 'charon.jpg', tint: [0.96, 0.92, 0.88] },
};
// Earth by the season: Blue Marble for January, April, July and October (snow and green follow the date)
const EARTH_MONTHS = [1, 4, 7, 10];

let flat = null;
function flatHeight() {
  if (!flat) {
    flat = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    flat.needsUpdate = true;
  }
  return flat;
}

// An elevation map as a texture: kilometres in half floats (red), laid out like the colour maps (makeTexture), with
// its mip levels averaged here (the GPU cannot always make them for float textures)
function heightTexture(img) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const d = pixels(img);
  let level = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * w;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      level[row + (w - 1 - x)] = (d[i] * 256 + d[i + 1] - 10000) / 1000;
    }
  }
  const mipmaps = [];
  let lw = w, lh = h;
  for (;;) {
    const half = new Uint16Array(lw * lh);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(level[i]);
    mipmaps.push({ data: half, width: lw, height: lh });
    if (lw === 1 && lh === 1) break;
    const nw = Math.max(1, lw >> 1), nh = Math.max(1, lh >> 1);
    const next = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      const y0 = Math.min(lh - 1, y * 2), y1 = Math.min(lh - 1, y * 2 + 1);
      for (let x = 0; x < nw; x++) {
        const x0 = Math.min(lw - 1, x * 2), x1 = Math.min(lw - 1, x * 2 + 1);
        next[y * nw + x] = 0.25 * (level[y0 * lw + x0] + level[y0 * lw + x1] + level[y1 * lw + x0] + level[y1 * lw + x1]);
      }
    }
    level = next;
    lw = nw;
    lh = nh;
  }
  const tex = new THREE.DataTexture(mipmaps[0].data, w, h, THREE.RedFormat, THREE.HalfFloatType);
  tex.mipmaps = mipmaps;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Karte fehlt: ${file}`));
    img.src = BASE + file;
  });
}

// The pixels of an image at a given size (rgba, rows from the north)
function pixels(img, w = img.naturalWidth, h = img.naturalHeight) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

// A data texture laid out for the planet shaders; fill(i, x, y, out) writes the rgba of map pixel (x, y)
function makeTexture(renderer, w, h, fill) {
  const data = new Uint8Array(w * h * 4);
  const px = [0, 0, 0, 255];
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * w;
    for (let x = 0; x < w; x++) {
      fill((y * w + x) * 4, x, y, px);
      const o = (row + (w - 1 - x)) * 4;
      data[o] = px[0];
      data[o + 1] = px[1];
      data[o + 2] = px[2];
      data[o + 3] = px[3];
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.needsUpdate = true;
  return tex;
}

export class RealMaps {
  constructor(sim) {
    this.sim = sim;
    this.renderer = sim.renderer;
    this.earthMonth = null;
    this.earthImages = new Map();
    this.loading = false;
    this.done = [];
    // Fine tiles under the ship, streamed while flying low over Earth, the Moon, Mars and Mercury
    this.details = [];
    DETAIL_BODIES.forEach((name) => {
      const p = this.body(name);
      if (!p) return;
      try {
        this.details.push(new SurfaceDetail(sim, p, name));
      } catch (e) {
        console.warn(e);
      }
    });
    this.earthDetail = this.details.find((d) => d.body.name === 'Earth') || null;
    // The relief of the bodies with an elevation map: a shader of its own from the start (no recompiling later),
    // flat until the map is in
    Object.entries(MAPS).forEach(([name, spec]) => {
      const p = spec.height && this.body(name);
      if (!p) return;
      const mat = p.body.mesh.material;
      mat.defines.HEIGHT_MAP = '';
      mat.needsUpdate = true;
      p.body.uniforms.uHeightMap.value = flatHeight();
      p.body.uniforms.uHeightScale.value = 0;
    });
    this.load().catch((e) => console.warn(e));
  }

  // The fine tiles round the point below the camera (only for the body it is near)
  updateDetail(camera, dt) {
    this.details.forEach((d) => d.update(camera, dt));
  }

  body(name) {
    return (this.sim.solPlanets || this.sim.planets).find((p) => p.name === name);
  }

  async load() {
    // Earth first (it is where the flight starts), then the rest one after another, so the browser stays smooth
    await this.loadEarth(this.monthFor(this.sim.days));
    for (const [name, spec] of Object.entries(MAPS)) {
      try {
        await this.loadBody(name, spec);
        this.done.push(name);
      } catch (e) {
        console.warn(e);
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  monthFor(days) {
    const m = new Date(Date.UTC(2000, 0, 1, 12) + days * 86400000).getUTCMonth() + 1;
    // the nearest of the four seasons' maps, counted round the year
    let best = EARTH_MONTHS[0];
    let bestD = 13;
    EARTH_MONTHS.forEach((k) => {
      const d = Math.min(Math.abs(m - k), 12 - Math.abs(m - k));
      if (d < bestD) { bestD = d; best = k; }
    });
    return best;
  }

  // The season's map once the date has moved on (time lapse)
  update(days) {
    if (this.earthMonth === null || this.loading) return;
    const want = this.monthFor(days);
    if (want !== this.earthMonth) this.loadEarth(want).catch((e) => console.warn(e));
  }

  async loadEarth(month) {
    this.loading = true;
    const earth = this.body('Earth');
    const u = earth.body.uniforms;
    const file = `earth_day_${String(month).padStart(2, '0')}.jpg`;
    const day = await loadImage(file);
    const w = day.naturalWidth, h = day.naturalHeight;
    const d = pixels(day);
    // Colour, and open water in alpha: Blue Marble's sea is a deep, even navy, darker and bluer than any land
    const color = makeTexture(this.renderer, w, h, (i, x, y, out) => {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      out[0] = r;
      out[1] = g;
      out[2] = b;
      const blue = THREE.MathUtils.clamp((b - Math.max(r, g) - 4) / 14, 0, 1);
      const dark = THREE.MathUtils.clamp((95 - (r + g + b) / 3) / 30, 0, 1);
      out[3] = Math.round(blue * dark * 255);
    });
    if (!this.aux) {
      const [lightsImg, cloudsImg] = await Promise.all([loadImage('earth_night.jpg'), loadImage('earth_clouds.jpg')]);
      const L = pixels(lightsImg, w, h);
      const C = pixels(cloudsImg, w, h);
      this.aux = makeTexture(this.renderer, w, h, (i, x, y, out) => {
        out[0] = L[i];
        out[1] = C[i];
        out[2] = 0;   // no height map for Earth: the day map carries its own shaded relief
        out[3] = 255;
      });
      u.uAuxMap.value = this.aux;
    }
    const old = this.earthMonth !== null ? u.uColorMap.value : null;
    u.uColorMap.value = color;
    u.uBump.value = 0;
    if (old) old.dispose();
    this.earthMonth = month;
    this.loading = false;
  }

  async loadBody(name, spec) {
    const p = this.body(name);
    if (!p) return;
    const u = p.body.uniforms;
    const img = await loadImage(spec.color);
    const w = img.naturalWidth, h = img.naturalHeight;
    const c = pixels(img);
    const tint = spec.tint || [1, 1, 1];
    const lum = (i) => 0.299 * c[i] + 0.587 * c[i + 1] + 0.114 * c[i + 2];
    u.uColorMap.value = makeTexture(this.renderer, w, h, (i, x, y, out) => {
      if (spec.tint || spec.grey) {
        const l = lum(i);
        out[0] = Math.min(255, l * tint[0]);
        out[1] = Math.min(255, l * tint[1]);
        out[2] = Math.min(255, l * tint[2]);
      } else {
        out[0] = c[i];
        out[1] = c[i + 1];
        out[2] = c[i + 2];
      }
      // level ground in the old relief channel: the relief comes from the elevation map, or from the map's shading
      out[3] = 128;
    });
    u.uBump.value = 0;
    if (spec.height) {
      const old = u.uHeightMap.value;
      u.uHeightMap.value = heightTexture(await loadImage(spec.height));
      if (old && old !== flat) old.dispose();
      // world units per kilometre: the body's radius in units over its true radius
      u.uHeightScale.value = (spec.relief || 1) * p.data.radius / p.data.realRadius;
    }
    if (spec.lava) {
      // Io's dark paterae are its hot volcanic centres: they glow on the night side
      u.uAuxMap.value = makeTexture(this.renderer, w / 2, h / 2, (i, x, y, out) => {
        const j = ((y * 2) * w + x * 2) * 4;
        const l = lum(j);
        const red = c[j] - (c[j + 1] + c[j + 2]) * 0.5;
        out[0] = Math.round(THREE.MathUtils.clamp((55 - l) / 40, 0, 1) * 255 * (red > -10 ? 1 : 0.4));
        out[1] = 0;
        out[2] = 0;
        out[3] = 255;
      });
    }
  }
}
