import { deflateSync } from "node:zlib";
import sharp from "sharp";
import type { ImageMimeType } from "@ocrecipe/shared";

export interface RecipeImageFixture {
  readonly bytes: Buffer;
  readonly contentType: ImageMimeType;
  readonly label: string;
}

const crcTable = (() => {
  const values = new Uint32Array(256);
  for (let index = 0; index < values.length; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value =
        value & 1
          ? 0xed_b8_83_20 ^ (value >>> 1)
          : value >>> 1;
    }
    values[index] = value >>> 0;
  }
  return values;
})();

function crc32(value: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of value) {
    const tableValue = crcTable[(crc ^ byte) & 0xff];
    if (tableValue === undefined) {
      throw new Error("PNG checksum table is invalid.");
    }
    crc = tableValue ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const chunk = Buffer.alloc(12 + data.byteLength);
  chunk.writeUInt32BE(data.byteLength, 0);
  typeBytes.copy(chunk, 4);
  chunk.set(data, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 8 + data.byteLength);
  return chunk;
}

export function createPng(
  width = 64,
  height = 64,
  red = 0,
  green = 0,
  blue = 0
): Buffer {
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
  ]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let row = 0; row < height; row += 1) {
    const rowOffset = row * (width * 4 + 1);
    for (let column = 0; column < width; column += 1) {
      const pixelOffset = rowOffset + 1 + column * 4;
      rows[pixelOffset] = red;
      rows[pixelOffset + 1] = green;
      rows[pixelOffset + 2] = blue;
      rows[pixelOffset + 3] = 0xff;
    }
  }
  return Buffer.concat([
    signature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

export function createBmp(width = 64, height = 64): Buffer {
  const rowLength = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowLength * height;
  const bytes = Buffer.alloc(54 + pixelBytes);
  bytes.write("BM", 0, "ascii");
  bytes.writeUInt32LE(bytes.length, 2);
  bytes.writeUInt32LE(54, 10);
  bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(width, 18);
  bytes.writeInt32LE(height, 22);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(24, 28);
  bytes.writeUInt32LE(pixelBytes, 34);
  for (let row = 0; row < height; row += 1) {
    const start = 54 + row * rowLength;
    bytes.fill(0x7f, start, start + width * 3);
  }
  return bytes;
}

export function createIco(png = createPng()): Buffer {
  const bytes = Buffer.alloc(22 + png.length);
  bytes.writeUInt16LE(0, 0);
  bytes.writeUInt16LE(1, 2);
  bytes.writeUInt16LE(1, 4);
  bytes[6] = 64;
  bytes[7] = 64;
  bytes[8] = 0;
  bytes[9] = 0;
  bytes.writeUInt16LE(1, 10);
  bytes.writeUInt16LE(32, 12);
  bytes.writeUInt32LE(png.length, 14);
  bytes.writeUInt32LE(22, 18);
  png.copy(bytes, 22);
  return bytes;
}

function createMpo(primary: Buffer, secondary: Buffer): Buffer {
  const mpf = Buffer.alloc(86);
  mpf.write("MPF\0", 0, "ascii");
  mpf.write("II", 4, "ascii");
  mpf.writeUInt16LE(42, 6);
  mpf.writeUInt32LE(8, 8);
  mpf.writeUInt16LE(3, 12);

  const version = 14;
  mpf.writeUInt16LE(0xb000, version);
  mpf.writeUInt16LE(7, version + 2);
  mpf.writeUInt32LE(4, version + 4);
  mpf.write("0100", version + 8, "ascii");

  const imageCount = version + 12;
  mpf.writeUInt16LE(0xb001, imageCount);
  mpf.writeUInt16LE(4, imageCount + 2);
  mpf.writeUInt32LE(1, imageCount + 4);
  mpf.writeUInt32LE(2, imageCount + 8);

  const entries = imageCount + 12;
  mpf.writeUInt16LE(0xb002, entries);
  mpf.writeUInt16LE(7, entries + 2);
  mpf.writeUInt32LE(32, entries + 4);
  mpf.writeUInt32LE(50, entries + 8);
  mpf.writeUInt32LE(0, entries + 12);

  const mpEntries = entries + 16;
  mpf.writeUInt32BE(0x00_02_00_00, mpEntries);
  mpf.writeUInt32LE(primary.length + 90, mpEntries + 4);
  mpf.writeUInt32LE(0, mpEntries + 8);
  mpf.writeUInt32LE(0, mpEntries + 12);
  mpf.writeUInt32LE(0, mpEntries + 16);
  mpf.writeUInt32LE(secondary.length, mpEntries + 20);
  mpf.writeUInt32LE(primary.length + 90 - 4, mpEntries + 24);

  const marker = Buffer.alloc(4 + mpf.length);
  marker[0] = 0xff;
  marker[1] = 0xe2;
  marker.writeUInt16BE(2 + mpf.length, 2);
  mpf.copy(marker, 4);
  return Buffer.concat([
    primary.subarray(0, 2),
    marker,
    primary.subarray(2),
    secondary
  ]);
}

export async function createRecipeImageFixtures(): Promise<
  readonly RecipeImageFixture[]
> {
  const source = sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: { r: 20, g: 90, b: 160 }
    }
  });
  const jpeg = await source.clone().jpeg().toBuffer();
  return [
    { bytes: jpeg, contentType: "image/jpeg", label: "JPEG" },
    { bytes: createPng(), contentType: "image/png", label: "PNG" },
    {
      bytes: await source.clone().gif().toBuffer(),
      contentType: "image/gif",
      label: "GIF"
    },
    { bytes: createBmp(), contentType: "image/bmp", label: "BMP" },
    {
      bytes: await source.clone().webp().toBuffer(),
      contentType: "image/webp",
      label: "WEBP"
    },
    {
      bytes: createIco(),
      contentType: "image/x-icon",
      label: "ICO"
    },
    {
      bytes: await source.clone().tiff().toBuffer(),
      contentType: "image/tiff",
      label: "TIFF"
    },
    {
      bytes: createMpo(jpeg, jpeg),
      contentType: "image/mpo",
      label: "MPO"
    }
  ];
}
