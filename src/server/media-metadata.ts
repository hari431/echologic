import { sniffVideoMime, type AllowedVideoMime } from "../extract/limits.js";

export type MediaProbe = {
  container: AllowedVideoMime;
  durationMs: number | null;
  durationVerified: boolean;
};

const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const INFO_ID = 0x1549a966;
const TIMECODE_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;
const MAX_HEADER_SCAN_BYTES = 2 * 1024 * 1024;

function readElementId(bytes: Uint8Array, pos: number): { id: number; length: number } | null {
  if (pos >= bytes.length) return null;
  const first = bytes[pos] as number;
  let length = 0;
  if (first & 0x80) length = 1;
  else if (first & 0x40) length = 2;
  else if (first & 0x20) length = 3;
  else if (first & 0x10) length = 4;
  else return null;
  if (pos + length > bytes.length) return null;
  let id = 0;
  for (let i = 0; i < length; i += 1) id = id * 256 + (bytes[pos + i] as number);
  return { id, length };
}

function readElementSize(bytes: Uint8Array, pos: number): { size: number; length: number } | null {
  if (pos >= bytes.length) return null;
  const first = bytes[pos] as number;
  let length = 0;
  let mask = 0;
  if (first & 0x80) {
    length = 1;
    mask = 0x7f;
  } else if (first & 0x40) {
    length = 2;
    mask = 0x3f;
  } else if (first & 0x20) {
    length = 3;
    mask = 0x1f;
  } else if (first & 0x10) {
    length = 4;
    mask = 0x0f;
  } else if (first & 0x08) {
    length = 5;
    mask = 0x07;
  } else if (first & 0x04) {
    length = 6;
    mask = 0x03;
  } else if (first & 0x02) {
    length = 7;
    mask = 0x01;
  } else if (first & 0x01) {
    length = 8;
    mask = 0x00;
  } else {
    return null;
  }
  if (pos + length > bytes.length) return null;
  let value = BigInt(first & mask);
  let allOnes = (first & mask) === mask;
  for (let i = 1; i < length; i += 1) {
    const byte = bytes[pos + i] as number;
    value = (value << 8n) | BigInt(byte);
    if (byte !== 0xff) allOnes = false;
  }
  if (allOnes) return { size: -1, length };
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { size: Number(value), length };
}

type ElementHeader = { id: number; dataStart: number; size: number };

function readHeader(bytes: Uint8Array, pos: number): { header: ElementHeader; next: number } | null {
  const idPart = readElementId(bytes, pos);
  if (idPart === null) return null;
  const sizePart = readElementSize(bytes, pos + idPart.length);
  if (sizePart === null) return null;
  const dataStart = pos + idPart.length + sizePart.length;
  if (dataStart > bytes.length) return null;
  return { header: { id: idPart.id, dataStart, size: sizePart.size }, next: pos + idPart.length + sizePart.length };
}

function readUnsigned(bytes: Uint8Array, start: number, length: number): number | null {
  if (length < 1 || length > 8 || start + length > bytes.length) return null;
  let value = BigInt(0);
  for (let i = 0; i < length; i += 1) value = (value << 8n) | BigInt(bytes[start + i] as number);
  return value > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(value);
}

function readFloat(bytes: Uint8Array, start: number, length: number): number | null {
  if (start + length > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, length);
  if (length === 4) return view.getFloat32(0, false);
  if (length === 8) return view.getFloat64(0, false);
  return null;
}

function webmDurationMs(bytes: Uint8Array): number | null {
  const limit = Math.min(bytes.length, MAX_HEADER_SCAN_BYTES);
  let pos = 0;
  let iterations = 0;
  while (pos < limit && iterations < 2048) {
    iterations += 1;
    const parsed = readHeader(bytes, pos);
    if (parsed === null) break;
    const { header } = parsed;
    if (header.id === EBML_ID) {
      if (header.size < 0) break;
      pos = header.dataStart + header.size;
      continue;
    }
    if (header.id === SEGMENT_ID) {
      const segmentEnd = header.size < 0 ? limit : Math.min(limit, header.dataStart + header.size);
      let childPos = header.dataStart;
      let childIterations = 0;
      while (childPos < segmentEnd && childIterations < 4096) {
        childIterations += 1;
        const child = readHeader(bytes, childPos);
        if (child === null) break;
        if (child.header.id === INFO_ID) {
          const infoEnd = child.header.size < 0 ? segmentEnd : Math.min(segmentEnd, child.header.dataStart + child.header.size);
          let infoPos = child.header.dataStart;
          let scale = 1_000_000;
          let duration: number | null = null;
          let infoIterations = 0;
          while (infoPos < infoEnd && infoIterations < 256) {
            infoIterations += 1;
            const field = readHeader(bytes, infoPos);
            if (field === null) break;
            const size = field.header.size;
            if (size < 0) break;
            const dataStart = field.header.dataStart;
            if (field.header.id === TIMECODE_SCALE_ID) {
              const value = readUnsigned(bytes, dataStart, size);
              if (value !== null && value > 0) scale = value;
            } else if (field.header.id === DURATION_ID) {
              const value = readFloat(bytes, dataStart, size);
              if (value !== null && Number.isFinite(value) && value > 0) duration = value;
            }
            infoPos = dataStart + size;
          }
          if (duration !== null) {
            const ms = Math.round((duration * scale) / 1_000_000);
            return ms > 0 ? ms : null;
          }
          return null;
        }
        if (child.header.size < 0) break;
        childPos = child.header.dataStart + child.header.size;
      }
      return null;
    }
    if (header.size < 0) break;
    pos = header.dataStart + header.size;
  }
  return null;
}

function fourCc(bytes: Uint8Array, pos: number): string {
  return String.fromCharCode(bytes[pos] as number, bytes[pos + 1] as number, bytes[pos + 2] as number, bytes[pos + 3] as number);
}

function mp4MvhdDurationMs(bytes: Uint8Array, start: number, end: number): number | null {
  let pos = start;
  let iterations = 0;
  while (pos + 8 <= end && iterations < 512) {
    iterations += 1;
    const view = new DataView(bytes.buffer, bytes.byteOffset + pos, Math.min(16, end - pos));
    let size = view.getUint32(0, false);
    const type = fourCc(bytes, pos + 4);
    let headerLength = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      const large = new DataView(bytes.buffer, bytes.byteOffset + pos + 8, 8).getBigUint64(0, false);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(large);
      headerLength = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerLength) break;
    const dataStart = pos + headerLength;
    const dataEnd = Math.min(pos + size, end);
    if (type === "mvhd" && dataEnd - dataStart >= 20) {
      const version = bytes[dataStart] as number;
      let timescale: number;
      let duration: number;
      if (version === 1) {
        if (dataEnd - dataStart < 32) return null;
        timescale = new DataView(bytes.buffer, bytes.byteOffset + dataStart + 20, 4).getUint32(0, false);
        const big = new DataView(bytes.buffer, bytes.byteOffset + dataStart + 24, 8).getBigUint64(0, false);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
        duration = Number(big);
      } else {
        timescale = new DataView(bytes.buffer, bytes.byteOffset + dataStart + 12, 4).getUint32(0, false);
        duration = new DataView(bytes.buffer, bytes.byteOffset + dataStart + 16, 4).getUint32(0, false);
      }
      if (timescale <= 0 || duration <= 0 || duration === 0xffffffff) return null;
      const ms = Math.round((duration / timescale) * 1000);
      return ms > 0 ? ms : null;
    }
    pos = dataEnd;
  }
  return null;
}

function mp4DurationMs(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  let iterations = 0;
  while (pos + 8 <= bytes.length && iterations < 1024) {
    iterations += 1;
    let size = view.getUint32(pos, false);
    const type = fourCc(bytes, pos + 4);
    let headerLength = 8;
    if (size === 1) {
      if (pos + 16 > bytes.length) break;
      const large = new DataView(bytes.buffer, bytes.byteOffset + pos + 8, 8).getBigUint64(0, false);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(large);
      headerLength = 16;
    } else if (size === 0) {
      size = bytes.length - pos;
    }
    if (size < headerLength) break;
    if (type === "moov") return mp4MvhdDurationMs(bytes, pos + headerLength, Math.min(pos + size, bytes.length));
    pos += size;
  }
  return null;
}

/** Parses real container metadata (WebM duration or MP4 mvhd) instead of trusting client values. */
export function probeMediaMetadata(bytes: Uint8Array): MediaProbe | null {
  const container = sniffVideoMime(bytes);
  if (container === null) return null;
  const durationMs = container === "video/webm" ? webmDurationMs(bytes) : mp4DurationMs(bytes);
  return { container, durationMs, durationVerified: durationMs !== null };
}
