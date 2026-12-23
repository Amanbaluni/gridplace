import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";

// A tiny PNG writer for the tests: the app paints 1000 x 1000 wplace tiles with drawImage, so the
// stub has to be at least that big. A solid colour compresses to almost nothing.

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(buffer) {
  let c = -1;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, "ascii");
  const body = Buffer.concat([name, data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encode(width, height, colorAt) {
  const stride = width * 3 + 1;   // one filter byte per row
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0;   // no filter
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colorAt(x, y);
      const at = row + 1 + x * 3;
      raw[at] = r;
      raw[at + 1] = g;
      raw[at + 2] = b;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;    // bit depth
  header[9] = 2;    // truecolour, no alpha

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function solidPng(width, height, color) {
  return encode(width, height, () => color);
}

// One differently coloured pixel, for the smallest possible edit.
export function spotPng(width, height, color, spotX, spotY, spot) {
  return encode(width, height, (x, y) => (x === spotX && y === spotY ? spot : color));
}

// RGBA variant (colour type 6): stats fixtures need real alpha — unpainted
// (transparent) live pixels and transparent template pixels.
export function rgbaPng(width, height, colorAt) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = colorAt(x, y);
      const at = row + 1 + x * 4;
      raw[at] = r; raw[at + 1] = g; raw[at + 2] = b; raw[at + 3] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;    // truecolour with alpha
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// The stats Worker bundle wire format (see worker/src/bundle.js): 4-byte BE
// manifest length + JSON {v, etag, tiles:[{tx,ty,bytes}]} + concatenated PNGs.
// The manifest etag is the sha256 of the concatenated tile PNGs (test-local
// stand-in for the Worker's composite tile-ETag fingerprint).
export function tileBundlePng(tiles) {
  const hash = createHash("sha256");
  for (const t of tiles) hash.update(t.png);
  const manifest = Buffer.from(JSON.stringify({
    v: 1,
    etag: hash.digest("hex"),
    tiles: tiles.map((t) => ({ tx: t.tx, ty: t.ty, bytes: t.png.length })),
  }));
  const head = Buffer.alloc(4);
  head.writeUInt32BE(manifest.length, 0);
  return Buffer.concat([head, manifest, ...tiles.map((t) => t.png)]);
}

// Left / right split, for edits that affect only part of a tile. `splitX` is the first pixel of the
// right-hand colour.
export function splitPng(width, height, left, right, splitX = Math.floor(width / 2)) {
  return encode(width, height, (x) => (x < splitX ? left : right));
}
