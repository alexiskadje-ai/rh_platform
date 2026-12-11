function concat(parts: Buffer[]) {
  return Buffer.concat(parts);
}

/** Drop APP and comment segments (EXIF, XMP, IPTC). */
export function stripJpegMetadata(input: Buffer) {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) {
    throw new Error("Image illisible.");
  }
  const parts: Buffer[] = [input.subarray(0, 2)];
  let offset = 2;
  while (offset + 1 < input.length) {
    if (input[offset] !== 0xff) throw new Error("Image illisible.");
    const marker = input[offset + 1]!;
    if (marker === 0xd8) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(input.subarray(offset, offset + 2));
      return concat(parts);
    }
    if (marker === 0xda) {
      parts.push(input.subarray(offset));
      return concat(parts);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > input.length) throw new Error("Image illisible.");
    const length = input.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > input.length) throw new Error("Image illisible.");
    const drop = marker === 0xfe || (marker >= 0xe0 && marker <= 0xef);
    if (!drop) parts.push(input.subarray(offset, offset + 2 + length));
    offset += 2 + length;
  }
  throw new Error("Image illisible.");
}

const PNG_DROP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

export function stripPngMetadata(input: Buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (input.length < 8 || !input.subarray(0, 8).equals(signature)) {
    throw new Error("Image illisible.");
  }
  const parts: Buffer[] = [signature];
  let offset = 8;
  let ended = false;
  while (offset + 12 <= input.length) {
    const length = input.readUInt32BE(offset);
    const type = input.subarray(offset + 4, offset + 8).toString("ascii");
    const chunkEnd = offset + 12 + length;
    if (length > input.length || chunkEnd > input.length) throw new Error("Image illisible.");
    if (!PNG_DROP.has(type)) parts.push(input.subarray(offset, chunkEnd));
    offset = chunkEnd;
    if (type === "IEND") {
      ended = true;
      break;
    }
  }
  if (!ended) throw new Error("Image illisible.");
  return concat(parts);
}

const WEBP_DROP = new Set(["EXIF", "XMP "]);

export function stripWebpMetadata(input: Buffer) {
  if (input.length < 12 || input.subarray(0, 4).toString("ascii") !== "RIFF") {
    throw new Error("Image illisible.");
  }
  if (input.subarray(8, 12).toString("ascii") !== "WEBP") throw new Error("Image illisible.");
  const chunks: Buffer[] = [];
  let offset = 12;
  while (offset + 8 <= input.length) {
    const type = input.subarray(offset, offset + 4).toString("ascii");
    const size = input.readUInt32LE(offset + 4);
    const dataEnd = offset + 8 + size;
    const padded = dataEnd + (size % 2);
    if (dataEnd > input.length) throw new Error("Image illisible.");
    if (!WEBP_DROP.has(type)) chunks.push(input.subarray(offset, Math.min(padded, input.length)));
    offset = padded;
  }
  const body = concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(body.length + 4, 4);
  header.write("WEBP", 8, "ascii");
  return concat([header, body]);
}
