// Reads vector map tiles (Mapbox Vector Tile, version 2): just what earthCityWorker.js needs, no library.
// readTile(bytes, wanted) -> { layer: { extent, features: [{ type, props, rings }] } }
// type 1 points, 2 lines, 3 areas; rings: arrays of flat [x, y, x, y, ...] in the tile's own steps (0 .. extent).

const utf8 = new TextDecoder();

class Reader {
  constructor(b, at = 0, end = b.length) {
    this.b = b;
    this.at = at;
    this.end = end;
  }

  varint() {
    const { b } = this;
    let r = 0, k = 1;
    for (;;) {
      const c = b[this.at++];
      r += (c & 127) * k;
      if (c < 128) return r;
      k *= 128;
    }
  }

  sub() {
    const n = this.varint();
    const r = new Reader(this.b, this.at, this.at + n);
    this.at += n;
    return r;
  }

  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.at += 8;
    else if (wire === 2) this.at += this.varint();
    else this.at += 4;
  }
}

const unzig = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);

function readValue(r) {
  const v = new DataView(r.b.buffer, r.b.byteOffset);
  let out = null;
  while (r.at < r.end) {
    const t = r.varint();
    const f = t >>> 3;
    if (f === 1) {
      const s = r.sub();
      out = utf8.decode(s.b.subarray(s.at, s.end));
    } else if (f === 2) { out = v.getFloat32(r.at, true); r.at += 4; }
    else if (f === 3) { out = v.getFloat64(r.at, true); r.at += 8; }
    else if (f === 4 || f === 5) out = r.varint();
    else if (f === 6) out = unzig(r.varint());
    else if (f === 7) out = !!r.varint();
    else r.skip(t & 7);
  }
  return out;
}

function readGeometry(r, type) {
  const rings = [];
  let cur = null, x = 0, y = 0;
  while (r.at < r.end) {
    const c = r.varint();
    const cmd = c & 7, n = c >>> 3;
    if (cmd === 7) continue;
    for (let i = 0; i < n; i++) {
      x += unzig(r.varint());
      y += unzig(r.varint());
      if (cmd === 1 && (type !== 1 || !cur)) rings.push(cur = []);
      cur.push(x, y);
    }
  }
  return rings;
}

function readLayer(r, wanted) {
  const keys = [], values = [], raw = [];
  let name = '', extent = 4096;
  while (r.at < r.end) {
    const t = r.varint();
    const f = t >>> 3;
    if (f === 1) {
      const s = r.sub();
      name = utf8.decode(s.b.subarray(s.at, s.end));
      if (wanted && !wanted.includes(name)) return null;
    } else if (f === 2) raw.push(r.sub());
    else if (f === 3) { const s = r.sub(); keys.push(utf8.decode(s.b.subarray(s.at, s.end))); }
    else if (f === 4) values.push(readValue(r.sub()));
    else if (f === 5) extent = r.varint();
    else r.skip(t & 7);
  }
  const features = raw.map((q) => {
    let type = 0, geo = null;
    const props = {};
    while (q.at < q.end) {
      const t = q.varint();
      const f = t >>> 3;
      if (f === 2) { const s = q.sub(); while (s.at < s.end) props[keys[s.varint()]] = values[s.varint()]; }
      else if (f === 3) type = q.varint();
      else if (f === 4) geo = q.sub();
      else q.skip(t & 7);
    }
    return { type, props, rings: geo ? readGeometry(geo, type) : [] };
  });
  return [name, { extent, features }];
}

export function readTile(bytes, wanted) {
  const r = new Reader(bytes);
  const out = {};
  while (r.at < r.end) {
    const t = r.varint();
    if (t >>> 3 === 3) {
      const l = readLayer(r.sub(), wanted);
      if (l) out[l[0]] = l[1];
    } else r.skip(t & 7);
  }
  return out;
}
