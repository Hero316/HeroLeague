// QR-Code als kleines PNG für E-Mails (dort geht kein SVG). 1 Bit Graustufen,
// ohne Bild-Bibliothek: Matrix aus `uqr`, Datei von Hand zusammengesetzt.
import { deflateSync } from 'node:zlib';
import { encode } from 'uqr';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function qrPng(text: string, scale = 16): Buffer {
  const { data, size } = encode(text, { ecc: 'M', border: 4 });
  const px = size * scale;
  const rowBytes = Math.ceil(px / 8);
  const raw = Buffer.alloc((rowBytes + 1) * px); // je Zeile 1 Filter-Byte (0)
  for (let y = 0; y < px; y++) {
    const cells = data[Math.floor(y / scale)];
    for (let x = 0; x < px; x++) {
      if (!cells[Math.floor(x / scale)]) raw[y * (rowBytes + 1) + 1 + (x >> 3)] |= 0x80 >> (x & 7); // hell = 1
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(px, 0);
  head.writeUInt32BE(px, 4);
  head[8] = 1; // 1 Bit, Graustufen, Rest 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
