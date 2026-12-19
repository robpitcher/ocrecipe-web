import sharp from "sharp";

export type RecipeImageContainerFamily =
  | "bmp"
  | "gif"
  | "ico"
  | "jpeg"
  | "mpo"
  | "png"
  | "tiff"
  | "webp";

export class RecipeImageContainerValidationError extends Error {
  readonly invalidDimensions: boolean;

  constructor(invalidDimensions = false) {
    super("The recipe image container is invalid.");
    this.name = "RecipeImageContainerValidationError";
    this.invalidDimensions = invalidDimensions;
  }
}

export interface RecipeImageContainerValidationOptions {
  readonly maximumDimension: number;
  readonly minimumDimension: number;
}

export interface ValidatedRecipeImageContainer {
  readonly height: number;
  readonly width: number;
}

interface ImageDimensions {
  readonly height: number;
  readonly width: number;
}

interface JpegImage {
  readonly dimensions: ImageDimensions;
  readonly end: number;
  readonly mpfImageCount?: number;
}

interface TiffEntry {
  readonly count: number;
  readonly dataOffset: number;
  readonly tag: number;
  readonly type: number;
}

interface TiffEntryReader {
  readonly endian: "big" | "little";
  readonly inlineSize: number;
}

const pngSignature = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
]);
const maximumTiffValueCount = 1_000_000;
const maximumIcoEntries = 256;

const pngCrcTable = (() => {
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

function invalidContainer(): never {
  throw new RecipeImageContainerValidationError();
}

function invalidDimensions(): never {
  throw new RecipeImageContainerValidationError(true);
}

function require(condition: unknown): asserts condition {
  if (!condition) {
    invalidContainer();
  }
}

function rangeFits(
  byteLength: number,
  offset: number,
  length: number
): boolean {
  return (
    Number.isSafeInteger(offset) &&
    Number.isSafeInteger(length) &&
    offset >= 0 &&
    length >= 0 &&
    offset <= byteLength &&
    length <= byteLength - offset
  );
}

function requireRange(
  bytes: Buffer,
  offset: number,
  length: number
): void {
  require(rangeFits(bytes.byteLength, offset, length));
}

function requireZeroPadding(
  bytes: Buffer,
  ranges: readonly { readonly end: number; readonly start: number }[],
  start: number,
  end: number
): void {
  const sorted = [...ranges].sort(
    (left, right) => left.start - right.start
  );
  let cursor = start;
  for (const range of sorted) {
    require(range.start >= start && range.end <= end);
    if (range.start > cursor) {
      require(bytes.subarray(cursor, range.start).every((byte) => byte === 0));
    }
    cursor = Math.max(cursor, range.end);
  }
  if (cursor < end) {
    require(bytes.subarray(cursor, end).every((byte) => byte === 0));
  }
}

function readUInt16(
  bytes: Buffer,
  offset: number,
  endian: "big" | "little"
): number {
  requireRange(bytes, offset, 2);
  return endian === "little"
    ? bytes.readUInt16LE(offset)
    : bytes.readUInt16BE(offset);
}

function readUInt32(
  bytes: Buffer,
  offset: number,
  endian: "big" | "little"
): number {
  requireRange(bytes, offset, 4);
  return endian === "little"
    ? bytes.readUInt32LE(offset)
    : bytes.readUInt32BE(offset);
}

function readUInt64Number(
  bytes: Buffer,
  offset: number,
  endian: "big" | "little"
): number {
  requireRange(bytes, offset, 8);
  const value =
    endian === "little"
      ? bytes.readBigUInt64LE(offset)
      : bytes.readBigUInt64BE(offset);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    invalidContainer();
  }
  return Number(value);
}

function validateDimensions(
  dimensions: readonly ImageDimensions[],
  options: RecipeImageContainerValidationOptions
): void {
  require(dimensions.length > 0);
  for (const value of dimensions) {
    if (
      !Number.isSafeInteger(value.width) ||
      !Number.isSafeInteger(value.height) ||
      value.width < options.minimumDimension ||
      value.height < options.minimumDimension ||
      value.width > options.maximumDimension ||
      value.height > options.maximumDimension
    ) {
      invalidDimensions();
    }
  }
}

async function decodeSharpImage(
  bytes: Buffer,
  format: "gif" | "jpeg" | "png" | "tiff" | "webp",
  expected: ImageDimensions,
  options: RecipeImageContainerValidationOptions
): Promise<void> {
  const image = sharp(bytes, {
    animated: true,
    failOn: "warning",
    limitInputChannels: 4,
    limitInputPixels: options.maximumDimension * options.maximumDimension,
    pages: -1
  });
  const metadata = await image.metadata();
  require(metadata.format === format);
  require(metadata.width === expected.width);
  const metadataHeight = metadata.pageHeight ?? metadata.height;
  require(metadataHeight === expected.height);
  await image
    .clone()
    .resize(1, 1, { fit: "fill" })
    .raw()
    .toBuffer();
}

function pngCrc32(bytes: Buffer): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    const tableValue = pngCrcTable[(crc ^ byte) & 0xff];
    if (tableValue === undefined) {
      invalidContainer();
    }
    crc = tableValue ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function parsePng(bytes: Buffer): ImageDimensions {
  require(
    bytes.length >= 8 &&
      bytes.subarray(0, pngSignature.byteLength).equals(pngSignature)
  );
  let offset = pngSignature.byteLength;
  let dimensions: ImageDimensions | undefined;
  let sawHeader = false;
  let sawPalette = false;
  let sawImageData = false;
  let imageDataEnded = false;
  let ended = false;

  while (offset < bytes.length) {
    requireRange(bytes, offset, 12);
    const length = bytes.readUInt32BE(offset);
    require(length <= 2_147_483_647);
    const chunkEnd = offset + 12 + length;
    require(chunkEnd >= offset && chunkEnd <= bytes.length);
    const type = bytes.subarray(offset + 4, offset + 8).toString("ascii");
    const chunkData = bytes.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = bytes.readUInt32BE(offset + 8 + length);
    const actualCrc = pngCrc32(
      bytes.subarray(offset + 4, offset + 8 + length)
    );
    require(actualCrc === expectedCrc);

    if (!sawHeader) {
      require(type === "IHDR" && length === 13);
      const width = chunkData.readUInt32BE(0);
      const height = chunkData.readUInt32BE(4);
      const bitDepth = chunkData[8];
      const colorType = chunkData[9];
      require(
        bitDepth !== undefined &&
          colorType !== undefined &&
          ((colorType === 0 &&
            [1, 2, 4, 8, 16].includes(bitDepth)) ||
            (colorType === 2 &&
              [8, 16].includes(bitDepth)) ||
            (colorType === 3 &&
              [1, 2, 4, 8].includes(bitDepth)) ||
            (colorType === 4 &&
              [8, 16].includes(bitDepth)) ||
            (colorType === 6 &&
              [8, 16].includes(bitDepth)))
      );
      require(
        chunkData[10] === 0 &&
          chunkData[11] === 0 &&
          (chunkData[12] === 0 || chunkData[12] === 1)
      );
      dimensions = { width, height };
      sawHeader = true;
    } else {
      const firstTypeByte = type.charCodeAt(0);
      const knownCritical =
        type === "PLTE" || type === "IDAT" || type === "IEND";
      require(knownCritical || Boolean(firstTypeByte & 0x20));

      if (type === "PLTE") {
        require(!sawPalette && !sawImageData && length > 0);
        require(length % 3 === 0 && length <= 768);
        sawPalette = true;
      } else if (type === "IDAT") {
        require(!imageDataEnded && length > 0);
        sawImageData = true;
      } else if (type === "IEND") {
        require(length === 0 && sawImageData);
        require(chunkEnd === bytes.length);
        ended = true;
      } else if (sawImageData) {
        imageDataEnded = true;
      }
    }

    offset = chunkEnd;
    if (ended) {
      break;
    }
  }

  require(ended && dimensions !== undefined);
  return dimensions;
}

function parseMpfImageCount(bytes: Buffer): number | undefined {
  if (
    bytes.byteLength < 4 ||
    bytes[0] !== 0x4d ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0
  ) {
    return undefined;
  }
  require(bytes.length >= 12);
  const endian =
    bytes[4] === 0x49 && bytes[5] === 0x49
      ? "little"
      : bytes[4] === 0x4d && bytes[5] === 0x4d
        ? "big"
        : undefined;
  require(endian !== undefined);
  require(readUInt16(bytes, 6, endian) === 42);
  const ifdOffset = readUInt32(bytes, 8, endian);
  require(ifdOffset >= 8);
  requireRange(bytes, 4 + ifdOffset, 2);
  const countOffset = 4 + ifdOffset;
  const entryCount = readUInt16(bytes, countOffset, endian);
  require(entryCount <= 128);
  const entriesEnd = countOffset + 2 + entryCount * 12;
  requireRange(bytes, entriesEnd, 4);
  let imageCount: number | undefined;
  let imageEntryBytes: number | undefined;

  for (let index = 0; index < entryCount; index += 1) {
    const entryOffset = countOffset + 2 + index * 12;
    const tag = readUInt16(bytes, entryOffset, endian);
    const type = readUInt16(bytes, entryOffset + 2, endian);
    const count = readUInt32(bytes, entryOffset + 4, endian);
    if (tag === 0xb001) {
      require(type === 4 && count === 1);
      imageCount = readUInt32(bytes, entryOffset + 8, endian);
    } else if (tag === 0xb002) {
      require(type === 7 && count % 16 === 0);
      imageEntryBytes = count;
      const dataOffset =
        count <= 4
          ? entryOffset + 8
          : 4 + readUInt32(bytes, entryOffset + 8, endian);
      requireRange(bytes, dataOffset, count);
    }
  }

  require(readUInt32(bytes, entriesEnd, endian) === 0);
  require(imageCount !== undefined && imageCount >= 2);
  require(imageEntryBytes === imageCount * 16);
  return imageCount;
}

const jpegSofMarkers = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb,
  0xcd, 0xce, 0xcf
]);
const maximumJpegImages = 8;

function parseJpeg(
  bytes: Buffer,
  offset = 0
): JpegImage {
  requireRange(bytes, offset, 2);
  require(bytes[offset] === 0xff && bytes[offset + 1] === 0xd8);
  let cursor = offset + 2;
  let dimensions: ImageDimensions | undefined;
  let sawScan = false;
  let mpfImageCount: number | undefined;

  while (cursor < bytes.length) {
    require(bytes[cursor] === 0xff);
    while (cursor < bytes.length && bytes[cursor] === 0xff) {
      cursor += 1;
    }
    require(cursor < bytes.length);
    const marker = bytes[cursor];
    require(marker !== undefined);
    cursor += 1;

    if (marker === 0x00) {
      invalidContainer();
    }
    if (marker === 0xd9) {
      require(dimensions !== undefined && sawScan);
      return {
        dimensions,
        end: cursor,
        ...(mpfImageCount === undefined ? {} : { mpfImageCount })
      };
    }
    require(marker !== 0xd8);
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      invalidContainer();
    }

    requireRange(bytes, cursor, 2);
    const segmentLength = bytes.readUInt16BE(cursor);
    require(segmentLength >= 2);
    const segmentEnd = cursor + segmentLength;
    require(segmentEnd <= bytes.length);
    const payloadStart = cursor + 2;

    if (jpegSofMarkers.has(marker)) {
      require(segmentLength >= 8);
      require(bytes[payloadStart] !== 0);
      const parsed = {
        height: bytes.readUInt16BE(payloadStart + 1),
        width: bytes.readUInt16BE(payloadStart + 3)
      };
      if (dimensions === undefined) {
        dimensions = parsed;
      } else {
        require(
          dimensions.width === parsed.width &&
            dimensions.height === parsed.height
        );
      }
    } else if (marker === 0xe2) {
      const mpf = parseMpfImageCount(
        bytes.subarray(payloadStart, segmentEnd)
      );
      if (mpf !== undefined) {
        require(mpfImageCount === undefined);
        mpfImageCount = mpf;
      }
    }

    cursor = segmentEnd;
    if (marker === 0xda) {
      require(dimensions !== undefined && segmentLength >= 6);
      sawScan = true;
      while (cursor < bytes.length) {
        if (bytes[cursor] !== 0xff) {
          cursor += 1;
          continue;
        }
        const markerStart = cursor;
        while (cursor < bytes.length && bytes[cursor] === 0xff) {
          cursor += 1;
        }
        require(cursor < bytes.length);
        const scanMarker = bytes[cursor];
        require(scanMarker !== undefined);
        if (scanMarker === 0) {
          cursor += 1;
          continue;
        }
        if (scanMarker >= 0xd0 && scanMarker <= 0xd7) {
          cursor += 1;
          continue;
        }
        cursor = markerStart;
        break;
      }
    }
  }

  invalidContainer();
}

function skipGifSubBlocks(
  bytes: Buffer,
  offset: number
): number {
  let cursor = offset;
  while (cursor < bytes.length) {
    const length = bytes[cursor];
    require(length !== undefined);
    cursor += 1;
    if (length === 0) {
      return cursor;
    }
    requireRange(bytes, cursor, length);
    cursor += length;
  }
  invalidContainer();
}

function parseGif(bytes: Buffer): {
  readonly dimensions: ImageDimensions;
  readonly frames: readonly ImageDimensions[];
} {
  require(bytes.length >= 14);
  const signature = bytes.toString("ascii", 0, 6);
  require(signature === "GIF87a" || signature === "GIF89a");
  const dimensions = {
    width: bytes.readUInt16LE(6),
    height: bytes.readUInt16LE(8)
  };
  const packed = bytes[10];
  require(packed !== undefined);
  let cursor = 13;
  if (packed & 0x80) {
    cursor += 3 * 2 ** ((packed & 0x07) + 1);
  }
  require(cursor <= bytes.length);
  const frames: ImageDimensions[] = [];

  while (cursor < bytes.length) {
    const marker = bytes[cursor];
    require(marker !== undefined);
    cursor += 1;
    if (marker === 0x3b) {
      require(cursor === bytes.length && frames.length > 0);
      return { dimensions, frames };
    }
    if (marker === 0x2c) {
      requireRange(bytes, cursor, 9);
      const frame = {
        width: bytes.readUInt16LE(cursor + 4),
        height: bytes.readUInt16LE(cursor + 6)
      };
      const imagePacked = bytes[cursor + 8];
      require(imagePacked !== undefined);
      cursor += 9;
      if (imagePacked & 0x80) {
        cursor += 3 * 2 ** ((imagePacked & 0x07) + 1);
      }
      requireRange(bytes, cursor, 1);
      const minimumCodeSize = bytes[cursor];
      require(minimumCodeSize !== undefined);
      require(minimumCodeSize >= 2 && minimumCodeSize <= 8);
      cursor = skipGifSubBlocks(bytes, cursor + 1);
      frames.push(frame);
    } else if (marker === 0x21) {
      requireRange(bytes, cursor, 1);
      cursor += 1;
      cursor = skipGifSubBlocks(bytes, cursor);
    } else {
      invalidContainer();
    }
  }

  invalidContainer();
}

function parseBitmapDimensions(
  bytes: Buffer,
  dibOffset: number,
  iconHeight?: number
): {
  readonly bitDepth: number;
  readonly colors: number;
  readonly compression: number;
  readonly height: number;
  readonly paletteOffset: number;
  readonly rawSize: number;
  readonly width: number;
} {
  requireRange(bytes, dibOffset, 4);
  const headerSize = bytes.readUInt32LE(dibOffset);
  if (headerSize === 12) {
    requireRange(bytes, dibOffset, 12);
    const width = bytes.readUInt16LE(dibOffset + 4);
    const height = bytes.readUInt16LE(dibOffset + 6);
    const bitDepth = bytes.readUInt16LE(dibOffset + 10);
    const resolvedHeight = iconHeight ?? height;
    require(bytes.readUInt16LE(dibOffset + 8) === 1);
    return {
      bitDepth,
      colors: bitDepth <= 8 ? 2 ** bitDepth : 0,
      compression: 0,
      height: resolvedHeight,
      paletteOffset: dibOffset + 12,
      rawSize: 0,
      width
    };
  }

  require([40, 52, 56, 108, 124].includes(headerSize));
  requireRange(bytes, dibOffset, headerSize);
  const width = bytes.readInt32LE(dibOffset + 4);
  const signedHeight = bytes.readInt32LE(dibOffset + 8);
  const height =
    iconHeight ?? Math.abs(signedHeight);
  const bitDepth = bytes.readUInt16LE(dibOffset + 14);
  const compression = bytes.readUInt32LE(dibOffset + 16);
  const rawSize = bytes.readUInt32LE(dibOffset + 20);
  const storedColors = bytes.readUInt32LE(dibOffset + 32);
  require(
    width > 0 &&
      signedHeight !== 0 &&
      bytes.readUInt16LE(dibOffset + 12) === 1
  );
  if (iconHeight !== undefined) {
    require(signedHeight > 0 && signedHeight === height * 2);
  }
  const colors =
    bitDepth <= 8
      ? storedColors === 0
        ? 2 ** bitDepth
        : storedColors
      : storedColors;
  let paletteOffset = dibOffset + headerSize;
  if (
    headerSize === 40 &&
      (compression === 3 || compression === 6)
  ) {
    const maskBytes = compression === 6 ? 16 : 12;
    requireRange(bytes, paletteOffset, maskBytes);
    paletteOffset += maskBytes;
  }
  return {
    bitDepth,
    colors,
    compression,
    height,
    paletteOffset,
    rawSize,
    width
  };
}

function bitmapStride(width: number, bitDepth: number): number {
  const bits = width * bitDepth;
  require(Number.isSafeInteger(bits));
  return Math.ceil(bits / 32) * 4;
}

function validatePaletteIndexes(
  bytes: Buffer,
  start: number,
  end: number,
  bitDepth: number,
  colorCount: number,
  width: number,
  height: number
): void {
  if (bitDepth > 8 || colorCount === 2 ** bitDepth) {
    return;
  }
  const stride = bitmapStride(width, bitDepth);
  require(end - start >= stride * height);
  for (let row = 0; row < height; row += 1) {
    const rowStart = start + row * stride;
    const rowBytes = Math.ceil((width * bitDepth) / 8);
    for (let byteIndex = 0; byteIndex < rowBytes; byteIndex += 1) {
      const value = bytes[rowStart + byteIndex];
      require(value !== undefined);
      if (bitDepth === 8) {
        require(value < colorCount);
      } else if (bitDepth === 4) {
        require((value >>> 4) < colorCount);
        if (byteIndex * 2 + 1 < width) {
          require((value & 0x0f) < colorCount);
        }
      } else if (bitDepth === 2) {
        for (let pixel = 0; pixel < 4 && byteIndex * 4 + pixel < width; pixel += 1) {
          require(((value >>> (6 - pixel * 2)) & 0x03) < colorCount);
        }
      } else {
        for (let pixel = 0; pixel < 8 && byteIndex * 8 + pixel < width; pixel += 1) {
          require(((value >>> (7 - pixel)) & 0x01) < colorCount);
        }
      }
    }
  }
}

function validateRleBitmap(
  bytes: Buffer,
  start: number,
  end: number,
  bitDepth: 4 | 8,
  colorCount: number,
  width: number,
  height: number
): void {
  let cursor = start;
  let x = 0;
  let y = 0;
  let ended = false;
  const checkIndex = (index: number): void => {
    require(index < colorCount);
  };
  const advance = (count: number): void => {
    require(count <= width - x);
    x += count;
  };

  while (cursor < end && !ended) {
    requireRange(bytes, cursor, 2);
    const count = bytes[cursor];
    const value = bytes[cursor + 1];
    require(count !== undefined && value !== undefined);
    cursor += 2;
    if (count > 0) {
      advance(count);
      if (bitDepth === 8) {
        checkIndex(value);
      } else {
        checkIndex(value >>> 4);
        if (count > 1) {
          checkIndex(value & 0x0f);
        }
      }
    } else if (value === 0) {
      require(x <= width);
      x = 0;
      y += 1;
      require(y <= height);
    } else if (value === 1) {
      ended = true;
    } else if (value === 2) {
      requireRange(bytes, cursor, 2);
      const dx = bytes[cursor];
      const dy = bytes[cursor + 1];
      require(dx !== undefined && dy !== undefined);
      cursor += 2;
      require(dx <= width - x && dy <= height - y);
      x += dx;
      y += dy;
    } else {
      requireRange(bytes, cursor, value);
      for (let index = 0; index < value; index += 1) {
        const packed = bytes[cursor + Math.floor(index / (bitDepth === 8 ? 1 : 2))];
        require(packed !== undefined);
        if (bitDepth === 8) {
          checkIndex(packed);
        } else {
          const paletteIndex =
            index % 2 === 0 ? packed >>> 4 : packed & 0x0f;
          checkIndex(paletteIndex);
        }
      }
      advance(value);
      const encodedBytes = Math.ceil(value * bitDepth / 8);
      cursor += encodedBytes;
      const padded = encodedBytes;
      if (padded % 2 !== 0) {
        requireRange(bytes, cursor, 1);
        cursor += 1;
      }
    }
  }

  require(ended && cursor === end);
}

function parseBmp(bytes: Buffer): ImageDimensions {
  require(bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d);
  const fileSize = bytes.readUInt32LE(2);
  require(fileSize === bytes.length);
  require(bytes.readUInt16LE(6) === 0 && bytes.readUInt16LE(8) === 0);
  const pixelOffset = bytes.readUInt32LE(10);
  require(pixelOffset >= 26 && pixelOffset < bytes.length);
  const structure = parseBitmapDimensions(bytes, 14);
  let pixelEnd = bytes.length;
  const headerSize = bytes.readUInt32LE(14);
  if (headerSize === 124) {
    const profileOffset = bytes.readUInt32LE(14 + 112);
    const profileSize = bytes.readUInt32LE(14 + 116);
    if (profileSize > 0) {
      const profileStart = 14 + profileOffset;
      require(profileStart >= pixelOffset);
      requireRange(bytes, profileStart, profileSize);
      require(profileStart + profileSize === bytes.length);
      pixelEnd = profileStart;
    }
  }
  validateBitmapPayload(
    bytes,
    structure,
    pixelOffset,
    pixelEnd,
    4
  );
  return { width: structure.width, height: structure.height };
}

function validateBitmapPayload(
  bytes: Buffer,
  structure: ReturnType<typeof parseBitmapDimensions>,
  pixelOffset: number,
  end: number,
  paletteEntrySize: 3 | 4
): void {
  const {
    bitDepth,
    colors,
    compression,
    height,
    paletteOffset,
    rawSize: declaredRawSize,
    width
  } =
    structure;
  require([1, 2, 4, 8, 16, 24, 32].includes(bitDepth));
  require(
    compression === 0 ||
      compression === 3 ||
      compression === 6 ||
      (compression === 1 && bitDepth === 8) ||
      (compression === 2 && bitDepth === 4)
  );
  require(width > 0 && height > 0);
  if (bitDepth <= 8) {
    require(colors > 0 && colors <= 2 ** bitDepth);
  }
  const paletteBytes = bitDepth <= 8 ? colors * paletteEntrySize : 0;
  require(paletteOffset + paletteBytes === pixelOffset);
  requireRange(bytes, pixelOffset, end - pixelOffset);

  const rawSize =
    end - pixelOffset;
  if (compression === 1 || compression === 2) {
    require(bitDepth === 4 || bitDepth === 8);
    require(
      declaredRawSize === 0 || declaredRawSize === rawSize
    );
    validateRleBitmap(
      bytes,
      pixelOffset,
      end,
      bitDepth,
      colors,
      width,
      height
    );
    return;
  }

  const expected = bitmapStride(width, bitDepth) * height;
  require(rawSize === expected);
  require(
    declaredRawSize === 0 || declaredRawSize === rawSize
  );
  validatePaletteIndexes(
    bytes,
    pixelOffset,
    end,
    bitDepth,
    colors,
    width,
    height
  );
}

function parseIco(bytes: Buffer): readonly ImageDimensions[] {
  require(bytes.length >= 6);
  require(
    bytes.readUInt16LE(0) === 0 && bytes.readUInt16LE(2) === 1
  );
  const count = bytes.readUInt16LE(4);
  require(count > 0 && count <= maximumIcoEntries);
  const directoryEnd = 6 + count * 16;
  requireRange(bytes, 6, count * 16);
  const ranges: Array<{ readonly end: number; readonly start: number }> = [];
  const dimensions: ImageDimensions[] = [];
  const entries: Array<{
    readonly height: number;
    readonly length: number;
    readonly offset: number;
    readonly width: number;
  }> = [];

  for (let index = 0; index < count; index += 1) {
    const directoryOffset = 6 + index * 16;
    const storedWidth = bytes[directoryOffset];
    const storedHeight = bytes[directoryOffset + 1];
    require(storedWidth !== undefined && storedHeight !== undefined);
    const width = storedWidth === 0 ? 256 : storedWidth;
    const height = storedHeight === 0 ? 256 : storedHeight;
    require(bytes[directoryOffset + 3] === 0);
    const length = bytes.readUInt32LE(directoryOffset + 8);
    const imageOffset = bytes.readUInt32LE(directoryOffset + 12);
    require(length > 0 && imageOffset >= directoryEnd);
    requireRange(bytes, imageOffset, length);
    ranges.push({ start: imageOffset, end: imageOffset + length });
    entries.push({ width, height, length, offset: imageOffset });
  }

  const sortedRanges = [...ranges].sort(
    (left, right) => left.start - right.start
  );
  for (let index = 1; index < sortedRanges.length; index += 1) {
    const previous = sortedRanges[index - 1];
    const current = sortedRanges[index];
    require(previous !== undefined && current !== undefined);
    require(previous.end <= current.start);
  }
  require(sortedRanges.some((range) => range.end === bytes.length));
  requireZeroPadding(bytes, sortedRanges, directoryEnd, bytes.length);

  for (const entry of entries) {
    const payload = bytes.subarray(
      entry.offset,
      entry.offset + entry.length
    );
    if (
      payload.length >= pngSignature.length &&
      payload.subarray(0, pngSignature.length).equals(pngSignature)
    ) {
      const parsed = parsePng(payload);
      require(parsed.width === entry.width && parsed.height === entry.height);
      dimensions.push(parsed);
      continue;
    }

    const structure = parseBitmapDimensions(
      payload,
      0,
      entry.height
    );
    require(
      structure.width === entry.width &&
        structure.height === entry.height
    );
    const paletteEntrySize = bytes.readUInt32LE(entry.offset) === 12 ? 3 : 4;
    const pixelOffset =
      structure.paletteOffset +
      (structure.bitDepth <= 8
        ? structure.colors * paletteEntrySize
        : 0);
    const xorLength =
      bitmapStride(entry.width, structure.bitDepth) * entry.height;
    const andLength = bitmapStride(entry.width, 1) * entry.height;
    require(pixelOffset + xorLength + andLength === payload.length);
    validateBitmapPayload(
      payload,
      structure,
      pixelOffset,
      pixelOffset + xorLength,
      paletteEntrySize
    );
    validateMaskPixels(payload, pixelOffset + xorLength, payload.length);
    dimensions.push({ width: entry.width, height: entry.height });
  }

  return dimensions;
}

function validateMaskPixels(
  bytes: Buffer,
  start: number,
  end: number
): void {
  requireRange(bytes, start, end - start);
}

function parseVp8Dimensions(bytes: Buffer): ImageDimensions {
  require(bytes.length >= 10);
  require(((bytes[0] ?? 1) & 1) === 0);
  require(
    bytes[3] === 0x9d && bytes[4] === 0x01 && bytes[5] === 0x2a
  );
  return {
    width: bytes.readUInt16LE(6) & 0x3f_ff,
    height: bytes.readUInt16LE(8) & 0x3f_ff
  };
}

function parseVp8lDimensions(bytes: Buffer): ImageDimensions {
  require(bytes.length >= 5 && bytes[0] === 0x2f);
  const packed = bytes.readUInt32LE(1);
  return {
    width: (packed & 0x3f_ff) + 1,
    height: ((packed >>> 14) & 0x3f_ff) + 1
  };
}

function parseWebpChunks(
  bytes: Buffer,
  start: number,
  end: number,
  nested: boolean
): Array<{
  readonly dataEnd: number;
  readonly dataStart: number;
  readonly type: string;
}> {
  const chunks: Array<{
    readonly dataEnd: number;
    readonly dataStart: number;
    readonly type: string;
  }> = [];
  let cursor = start;
  while (cursor < end) {
    requireRange(bytes, cursor, 8);
    const type = bytes.toString("ascii", cursor, cursor + 4);
    const size = bytes.readUInt32LE(cursor + 4);
    const dataStart = cursor + 8;
    const dataEnd = dataStart + size;
    require(dataEnd <= end);
    const paddedEnd = dataEnd + (size % 2);
    require(paddedEnd <= end);
    if (size % 2 === 1) {
      require(bytes[dataEnd] === 0);
    }
    require(
      !nested ||
        type === "ALPH" ||
        type === "VP8 " ||
        type === "VP8L"
    );
    chunks.push({ type, dataStart, dataEnd });
    cursor = paddedEnd;
  }
  require(cursor === end);
  return chunks;
}

function parseWebp(bytes: Buffer): {
  readonly dimensions: ImageDimensions;
  readonly frameCount: number;
} {
  require(bytes.length >= 12);
  require(
    bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP"
  );
  const declaredSize = bytes.readUInt32LE(4);
  require(declaredSize + 8 === bytes.length);
  const chunks = parseWebpChunks(bytes, 12, bytes.length, false);
  require(chunks.length > 0);
  let dimensions: ImageDimensions;
  let frameCount = 1;

  for (const chunk of chunks) {
    require(
      [
        "VP8 ",
        "VP8L",
        "VP8X",
        "ICCP",
        "ANIM",
        "ANMF",
        "ALPH",
        "EXIF",
        "XMP "
      ].includes(chunk.type)
    );
  }

  const extended = chunks.find((chunk) => chunk.type === "VP8X");
  const simple = chunks.filter(
    (chunk) => chunk.type === "VP8 " || chunk.type === "VP8L"
  );
  if (extended === undefined) {
    require(
      chunks.length === 1 &&
        simple.length === 1 &&
        chunks[0] === simple[0]
    );
    require(
      !chunks.some(
        (chunk) =>
          chunk.type === "ANIM" ||
          chunk.type === "ANMF" ||
          chunk.type === "ALPH"
      )
    );
    const primary = simple[0];
    require(primary !== undefined);
    if (primary.type !== "VP8 ") {
      dimensions = parseVp8lDimensions(
        bytes.subarray(primary.dataStart, primary.dataEnd)
      );
      return { dimensions, frameCount };
    }
    dimensions = parseVp8Dimensions(
      bytes.subarray(primary.dataStart, primary.dataEnd)
    );
    return { dimensions, frameCount };
  }

  require(chunks[0] === extended);
  const size = extended.dataEnd - extended.dataStart;
  require(size === 10);
  const flags = bytes[extended.dataStart];
  require(flags !== undefined && (flags & 0xc1) === 0);
  require(
    bytes[extended.dataStart + 1] === 0 &&
      bytes[extended.dataStart + 2] === 0 &&
      bytes[extended.dataStart + 3] === 0
  );
  dimensions = {
    width:
      1 +
      bytes.readUIntLE(extended.dataStart + 4, 3),
    height:
      1 +
      bytes.readUIntLE(extended.dataStart + 7, 3)
  };
  const animationChunks = chunks.filter(
    (chunk) => chunk.type === "ANIM"
  );
  const frames = chunks.filter((chunk) => chunk.type === "ANMF");
  require(animationChunks.length <= 1);
  const animation = animationChunks.length === 1;
  require(animation === (frames.length > 0));
  require(animation === Boolean(flags & 0x02));
  require(
    animation ||
      (simple.length === 1 &&
        chunks.filter((chunk) => chunk.type === "ALPH").length <= 1)
  );
  if (animation) {
    const animationChunk = animationChunks[0];
    require(
      animationChunk !== undefined &&
        animationChunk.dataEnd - animationChunk.dataStart === 6
    );
    require(simple.length === 0);
  } else {
    const image = simple[0];
    require(image !== undefined);
    const imageDimensions =
      image.type === "VP8 "
        ? parseVp8Dimensions(
            bytes.subarray(image.dataStart, image.dataEnd)
          )
        : parseVp8lDimensions(
            bytes.subarray(image.dataStart, image.dataEnd)
          );
    require(
      imageDimensions.width <= dimensions.width &&
        imageDimensions.height <= dimensions.height
    );
  }

  frameCount = Math.max(1, frames.length);
  for (const chunk of frames) {
    require(chunk.dataEnd - chunk.dataStart >= 16);
    const x = bytes.readUIntLE(chunk.dataStart, 3);
    const y = bytes.readUIntLE(chunk.dataStart + 3, 3);
    const frameWidth = bytes.readUIntLE(chunk.dataStart + 6, 3) + 1;
    const frameHeight = bytes.readUIntLE(chunk.dataStart + 9, 3) + 1;
    require(
      x + frameWidth <= dimensions.width &&
        y + frameHeight <= dimensions.height
    );
    const nested = parseWebpChunks(
      bytes,
      chunk.dataStart + 16,
      chunk.dataEnd,
      true
    );
    require(nested.length === 1 || nested.length === 2);
    const imageChunks = nested.filter(
      (part) => part.type === "VP8 " || part.type === "VP8L"
    );
    require(imageChunks.length === 1);
    const image = imageChunks[0];
    require(image !== undefined);
    const frameDimensions =
      image.type === "VP8 "
        ? parseVp8Dimensions(
            bytes.subarray(image.dataStart, image.dataEnd)
          )
        : parseVp8lDimensions(
            bytes.subarray(image.dataStart, image.dataEnd)
          );
    require(
      frameDimensions.width === frameWidth &&
        frameDimensions.height === frameHeight
    );
    if (nested.some((part) => part.type === "ALPH")) {
      require(image.type === "VP8 ");
    }
  }
  return { dimensions, frameCount };
}

function tiffTypeSize(type: number): number | undefined {
  switch (type) {
    case 1:
    case 2:
    case 6:
    case 7:
      return 1;
    case 3:
    case 8:
      return 2;
    case 4:
    case 9:
    case 11:
    case 13:
      return 4;
    case 5:
    case 10:
    case 12:
      return 8;
    case 16:
    case 17:
    case 18:
      return 8;
    default:
      return undefined;
  }
}

function readTiffEntryNumber(
  bytes: Buffer,
  entry: TiffEntry,
  index: number,
  reader: TiffEntryReader
): number {
  const valueSize = tiffTypeSize(entry.type);
  require(valueSize !== undefined);
  require(index >= 0 && index < entry.count);
  const offset = entry.dataOffset + index * valueSize;
  if (entry.type === 3 || entry.type === 8) {
    const raw = readUInt16(bytes, offset, reader.endian);
    return entry.type === 8 && raw >= 0x8000 ? raw - 0x1_0000 : raw;
  }
  if (entry.type === 4 || entry.type === 13) {
    return readUInt32(bytes, offset, reader.endian);
  }
  if (entry.type === 16 || entry.type === 17 || entry.type === 18) {
    return readUInt64Number(bytes, offset, reader.endian);
  }
  if (entry.type === 1) {
    requireRange(bytes, offset, 1);
    const value = bytes[offset];
    require(value !== undefined);
    return value;
  }
  invalidContainer();
}

function addTiffValueRange(
  bytes: Buffer,
  entryBase: number,
  entry: TiffEntry,
  ranges: Array<{ readonly end: number; readonly start: number }>,
  reader: TiffEntryReader
): TiffEntry {
  const valueSize = tiffTypeSize(entry.type);
  require(valueSize !== undefined);
  require(entry.count <= maximumTiffValueCount);
  const byteLength = entry.count * valueSize;
  require(Number.isSafeInteger(byteLength));
  if (byteLength <= reader.inlineSize) {
    const dataOffset = entryBase;
    ranges.push({ start: dataOffset, end: dataOffset + byteLength });
    return { ...entry, dataOffset };
  }
  requireRange(bytes, entry.dataOffset, byteLength);
  ranges.push({
    start: entry.dataOffset,
    end: entry.dataOffset + byteLength
  });
  return entry;
}

function parseTiff(bytes: Buffer): readonly ImageDimensions[] {
  require(bytes.length >= 8);
  const endian =
    bytes[0] === 0x49 && bytes[1] === 0x49
      ? "little"
      : bytes[0] === 0x4d && bytes[1] === 0x4d
        ? "big"
        : undefined;
  require(endian !== undefined);
  const magic = readUInt16(bytes, 2, endian);
  require(magic === 42 || magic === 43);
  const bigTiff = magic === 43;
  let firstIfd: number;
  if (bigTiff) {
    requireRange(bytes, 4, 12);
    require(readUInt16(bytes, 4, endian) === 8);
    require(readUInt16(bytes, 6, endian) === 0);
    firstIfd = readUInt64Number(bytes, 8, endian);
  } else {
    firstIfd = readUInt32(bytes, 4, endian);
  }
  require(firstIfd >= (bigTiff ? 16 : 8));

  const queue = [firstIfd];
  const visited = new Set<number>();
  const dimensions: ImageDimensions[] = [];
  const ranges: Array<{ readonly end: number; readonly start: number }> = [
    { start: 0, end: bigTiff ? 16 : 8 }
  ];
  const reader: TiffEntryReader = {
    endian,
    inlineSize: bigTiff ? 8 : 4
  };

  while (queue.length > 0) {
    const ifdOffset = queue.shift();
    require(ifdOffset !== undefined);
    if (visited.has(ifdOffset)) {
      invalidContainer();
    }
    visited.add(ifdOffset);

    const countBytes = bigTiff ? 8 : 2;
    requireRange(bytes, ifdOffset, countBytes);
    const entryCount = bigTiff
      ? readUInt64Number(bytes, ifdOffset, endian)
      : readUInt16(bytes, ifdOffset, endian);
    require(entryCount <= 65_536);
    const entrySize = bigTiff ? 20 : 12;
    const entriesStart = ifdOffset + countBytes;
    const entriesLength = entryCount * entrySize;
    const nextOffset = entriesStart + entriesLength;
    requireRange(bytes, nextOffset, reader.inlineSize);
    ranges.push({
      start: ifdOffset,
      end: nextOffset + reader.inlineSize
    });
    const parsedEntries: TiffEntry[] = [];

    for (let index = 0; index < entryCount; index += 1) {
      const entryOffset = entriesStart + index * entrySize;
      const tag = readUInt16(bytes, entryOffset, endian);
      const type = readUInt16(bytes, entryOffset + 2, endian);
      const count = bigTiff
        ? readUInt64Number(bytes, entryOffset + 4, endian)
        : readUInt32(bytes, entryOffset + 4, endian);
      const valueField =
        entryOffset + (bigTiff ? 12 : 8);
      const inlineOrOffset = bigTiff
        ? readUInt64Number(bytes, valueField, endian)
        : readUInt32(bytes, valueField, endian);
      const rawEntry: TiffEntry = {
        tag,
        type,
        count,
        dataOffset: inlineOrOffset
      };
      const parsed = addTiffValueRange(
        bytes,
        valueField,
        rawEntry,
        ranges,
        reader
      );
      parsedEntries.push(parsed);
    }

    const nextIfd = bigTiff
      ? readUInt64Number(bytes, nextOffset, endian)
      : readUInt32(bytes, nextOffset, endian);
    if (nextIfd !== 0) {
      queue.push(nextIfd);
    }

    const byTag = (tag: number): TiffEntry | undefined =>
      parsedEntries.find((entry) => entry.tag === tag);
    const widthEntry = byTag(256);
    const heightEntry = byTag(257);
    if (widthEntry !== undefined && heightEntry !== undefined) {
      require(widthEntry.count >= 1 && heightEntry.count >= 1);
      dimensions.push({
        width: readTiffEntryNumber(bytes, widthEntry, 0, reader),
        height: readTiffEntryNumber(bytes, heightEntry, 0, reader)
      });
    }

    for (const tag of [330, 34_665, 34_853, 40_965]) {
      const entry = byTag(tag);
      if (entry === undefined) {
        continue;
      }
      for (let index = 0; index < entry.count; index += 1) {
        const target = readTiffEntryNumber(
          bytes,
          entry,
          index,
          reader
        );
        require(target > 0);
        queue.push(target);
      }
    }

    const offsetCountPairs: readonly (readonly [number, number])[] = [
      [273, 279],
      [324, 325]
    ];
    for (const [offsetTag, countTag] of offsetCountPairs) {
      const offsets = byTag(offsetTag);
      const lengths = byTag(countTag);
      if (offsets === undefined && lengths === undefined) {
        continue;
      }
      require(offsets !== undefined && lengths !== undefined);
      require(
        offsets.count === lengths.count &&
          offsets.count > 0 &&
          offsets.count <= maximumTiffValueCount
      );
      for (let index = 0; index < offsets.count; index += 1) {
        const start = readTiffEntryNumber(
          bytes,
          offsets,
          index,
          reader
        );
        const length = readTiffEntryNumber(
          bytes,
          lengths,
          index,
          reader
        );
        require(length > 0 && rangeFits(bytes.length, start, length));
        ranges.push({ start, end: start + length });
      }
    }

    const jpegOffset = byTag(513);
    const jpegLength = byTag(514);
    if (jpegOffset !== undefined || jpegLength !== undefined) {
      require(
        jpegOffset !== undefined &&
          jpegLength !== undefined &&
          jpegOffset.count > 0 &&
          jpegLength.count === jpegOffset.count
      );
      for (let index = 0; index < jpegOffset.count; index += 1) {
        const start = readTiffEntryNumber(
          bytes,
          jpegOffset,
          index,
          reader
        );
        const length = readTiffEntryNumber(
          bytes,
          jpegLength,
          index,
          reader
        );
        require(length > 0 && rangeFits(bytes.length, start, length));
        ranges.push({ start, end: start + length });
      }
    }
  }

  require(dimensions.length > 0);
  const maximumEnd = ranges.reduce(
    (largest, range) => Math.max(largest, range.end),
    0
  );
  require(maximumEnd === bytes.length);
  requireZeroPadding(bytes, ranges, 0, bytes.length);
  return dimensions;
}

async function validateJpegContainer(
  bytes: Buffer,
  mpo: boolean,
  options: RecipeImageContainerValidationOptions
): Promise<ImageDimensions> {
  const images: JpegImage[] = [];
  let cursor = 0;
  do {
    const parsed = parseJpeg(bytes, cursor);
    images.push(parsed);
    cursor = parsed.end;
  } while (cursor < bytes.length);

  const primary = images[0];
  if (mpo || primary?.mpfImageCount !== undefined) {
    require(primary !== undefined && primary.mpfImageCount === images.length);
    require(images.length >= 2);
    require(images.length <= maximumJpegImages);
  } else {
    require(images.length === 1 && images[0]?.mpfImageCount === undefined);
  }

  validateDimensions(
    images.map((image) => image.dimensions),
    options
  );
  for (let index = 0; index < images.length; index += 1) {
    const start = index === 0 ? 0 : images[index - 1]?.end;
    const end = images[index]?.end;
    const dimensions = images[index]?.dimensions;
    require(
      start !== undefined &&
        end !== undefined &&
        dimensions !== undefined
    );
    await decodeSharpImage(
      bytes.subarray(start, end),
      "jpeg",
      dimensions,
      options
    );
  }
  const primaryImage = images[0];
  require(primaryImage !== undefined);
  return primaryImage.dimensions;
}

export async function validateRecipeImageContainer(
  input: Uint8Array,
  family: RecipeImageContainerFamily,
  options: RecipeImageContainerValidationOptions
): Promise<ValidatedRecipeImageContainer> {
  const bytes = Buffer.from(input);
  try {
    if (family === "png") {
      const dimensions = parsePng(bytes);
      validateDimensions([dimensions], options);
      await decodeSharpImage(bytes, "png", dimensions, options);
      return dimensions;
    }
    if (family === "jpeg" || family === "mpo") {
      return await validateJpegContainer(
        bytes,
        family === "mpo",
        options
      );
    }
    if (family === "gif") {
      const parsed = parseGif(bytes);
      validateDimensions(
        [parsed.dimensions, ...parsed.frames],
        options
      );
      await decodeSharpImage(bytes, "gif", parsed.dimensions, options);
      return parsed.dimensions;
    }
    if (family === "webp") {
      const parsed = parseWebp(bytes);
      validateDimensions([parsed.dimensions], options);
      await decodeSharpImage(
        bytes,
        "webp",
        parsed.dimensions,
        options
      );
      return parsed.dimensions;
    }
    if (family === "tiff") {
      const dimensions = parseTiff(bytes);
      validateDimensions(dimensions, options);
      const primary = dimensions[0];
      require(primary !== undefined);
      await decodeSharpImage(
        bytes,
        "tiff",
        primary,
        options
      );
      return primary;
    }
    if (family === "bmp") {
      const dimensions = parseBmp(bytes);
      validateDimensions([dimensions], options);
      return dimensions;
    }

    const dimensions = parseIco(bytes);
    validateDimensions(dimensions, options);
    for (let index = 0; index < dimensions.length; index += 1) {
      const directoryOffset = 6 + index * 16;
      const length = bytes.readUInt32LE(directoryOffset + 8);
      const offset = bytes.readUInt32LE(directoryOffset + 12);
      const payload = bytes.subarray(offset, offset + length);
      if (payload.subarray(0, pngSignature.length).equals(pngSignature)) {
        const expected = dimensions[index];
        require(expected !== undefined);
        await decodeSharpImage(payload, "png", expected, options);
      }
    }
    const primary = dimensions[0];
    require(primary !== undefined);
    return primary;
  } catch (error: unknown) {
    if (error instanceof RecipeImageContainerValidationError) {
      throw error;
    }
    throw new RecipeImageContainerValidationError();
  }
}
