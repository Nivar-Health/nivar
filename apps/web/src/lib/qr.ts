/**
 * ISO/IEC 18004 Spec-Compliant Pure-TypeScript QR Code Generator (Byte Mode).
 * Isomorphic (browser + Node.js, zero external dependencies).
 * Ported from brand/health-camp-poster/lib/qr.mjs for offline-resilient Digital Camp Passes.
 *
 * Supports Versions 1–10 and ECC levels L, M, Q, H with GF(256) Reed-Solomon error correction,
 * alignment patterns, all 8 ISO masks with 4-rule penalty scoring, BCH format/version codes,
 * and merged-path crisp SVG output with >= 4-module quiet zone.
 */

export type QrEccLevel = "L" | "M" | "Q" | "H";

export interface QrMatrixResult {
  version: number;
  ecc: QrEccLevel;
  mask: number;
  size: number;
  modules: Uint8Array[];
}

export interface QrSvgOptions {
  ecc?: QrEccLevel;
  quietZone?: number;
  darkColor?: string;
  lightColor?: string;
  size?: number;
  ariaLabel?: string;
}

// GF(256) arithmetic with primitive polynomial 0x11D (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return rem;
}

type EcEntry = readonly [totalData: number, ecPerBlock: number, groups: readonly (readonly [number, number])[]];

const EC_TABLE: Record<QrEccLevel, Record<number, EcEntry>> = {
  L: {
    1: [19, 7, [[1, 19]]],
    2: [34, 10, [[1, 34]]],
    3: [55, 15, [[1, 55]]],
    4: [80, 20, [[1, 80]]],
    5: [108, 26, [[1, 108]]],
    6: [136, 18, [[2, 68]]],
    7: [156, 20, [[2, 78]]],
    8: [194, 24, [[2, 97]]],
    9: [232, 30, [[2, 116]]],
    10: [274, 18, [[2, 68], [2, 69]]],
  },
  M: {
    1: [16, 10, [[1, 16]]],
    2: [28, 16, [[1, 28]]],
    3: [44, 26, [[1, 44]]],
    4: [64, 18, [[2, 32]]],
    5: [86, 24, [[2, 43]]],
    6: [108, 16, [[4, 27]]],
    7: [124, 18, [[4, 31]]],
    8: [154, 22, [[2, 38], [2, 39]]],
    9: [182, 22, [[3, 36], [2, 37]]],
    10: [216, 26, [[4, 43], [1, 44]]],
  },
  Q: {
    1: [13, 13, [[1, 13]]],
    2: [22, 22, [[1, 22]]],
    3: [34, 18, [[2, 17]]],
    4: [48, 26, [[2, 24]]],
    5: [62, 18, [[2, 15], [2, 16]]],
    6: [76, 24, [[4, 19]]],
    7: [88, 18, [[2, 14], [4, 15]]],
    8: [110, 22, [[4, 18], [2, 19]]],
    9: [132, 20, [[4, 16], [4, 17]]],
    10: [154, 24, [[6, 19], [2, 20]]],
  },
  H: {
    1: [9, 17, [[1, 9]]],
    2: [16, 28, [[1, 16]]],
    3: [26, 22, [[2, 13]]],
    4: [36, 16, [[4, 9]]],
    5: [46, 22, [[2, 11], [2, 12]]],
    6: [60, 28, [[4, 15]]],
    7: [66, 26, [[4, 13], [1, 14]]],
    8: [86, 26, [[4, 14], [2, 15]]],
    9: [100, 24, [[4, 12], [4, 13]]],
    10: [122, 28, [[6, 15], [2, 16]]],
  },
};

const ECC_FORMAT_BITS: Record<QrEccLevel, number> = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };

const ALIGNMENT_CENTERS: Record<number, readonly number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const REMAINDER_BITS: Record<number, number> = {
  1: 0,
  2: 7,
  3: 7,
  4: 7,
  5: 7,
  6: 7,
  7: 0,
  8: 0,
  9: 0,
  10: 0,
};

function pickVersion(byteLength: number, ecc: QrEccLevel): number {
  for (let v = 1; v <= 10; v++) {
    const [totalData] = EC_TABLE[ecc][v];
    const countBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= totalData * 8) return v;
  }
  throw new Error(`Payload (${byteLength} bytes) exceeds QR Version 10 capacity at ECC-${ecc}`);
}

function buildDataCodewords(bytes: Uint8Array, version: number, ecc: QrEccLevel): Uint8Array {
  const [totalData] = EC_TABLE[ecc][version];
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalData * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);

  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(totalData);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    out[idx++] = val;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (idx < totalData) {
    out[idx++] = padBytes[padIdx];
    padIdx ^= 1;
  }
  return out;
}

function interleaveCodewords(dataCodewords: Uint8Array, version: number, ecc: QrEccLevel): number[] {
  const [, ecPerBlock, groups] = EC_TABLE[ecc][version];
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (const [numBlocks, dataLen] of groups) {
    for (let b = 0; b < numBlocks; b++) {
      const slice = dataCodewords.subarray(offset, offset + dataLen);
      offset += dataLen;
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, ecPerBlock));
    }
  }

  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const result: number[] = [];

  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) result.push(block[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const block of ecBlocks) {
      result.push(block[i]);
    }
  }

  const bitStream: number[] = [];
  for (const byte of result) {
    for (let i = 7; i >= 0; i--) bitStream.push((byte >>> i) & 1);
  }
  for (let i = 0; i < REMAINDER_BITS[version]; i++) bitStream.push(0);
  return bitStream;
}

function computeFormatBits(ecc: QrEccLevel, mask: number): number {
  const data = (ECC_FORMAT_BITS[ecc] << 3) | mask;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 4; i >= 0; i--) {
    if ((rem >>> (i + 10)) & 1) rem ^= poly << i;
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0b1111100100101;
  for (let i = 5; i >= 0; i--) {
    if ((rem >>> (i + 12)) & 1) rem ^= poly << i;
  }
  return (version << 12) | rem;
}

function createBaseMatrix(version: number): {
  size: number;
  modules: Uint8Array[];
  isFunction: Uint8Array[];
} {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunction[r][c] = 1;
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inBorder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inBorder &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!isFunction[6][i]) setFunc(6, i, dark);
    if (!isFunction[i][6]) setFunc(i, 6, dark);
  }

  const centers = ALIGNMENT_CENTERS[version];
  for (const r of centers) {
    for (const c of centers) {
      if (isFunction[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  setFunc(4 * version + 9, 8, true);

  for (let i = 0; i <= 8; i++) {
    if (!isFunction[8][i]) setFunc(8, i, false);
    if (!isFunction[i][8]) setFunc(i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    if (!isFunction[8][i]) setFunc(8, i, false);
    if (!isFunction[i][8]) setFunc(i, 8, false);
  }

  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((vBits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  return { size, modules, isFunction };
}

function placeDataBits(modules: Uint8Array[], isFunction: Uint8Array[], bitStream: number[]): void {
  const size = modules.length;
  let bitIdx = 0;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFunction[r][c]) {
          modules[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }
}

function maskPredicate(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function writeFormatInfo(modules: Uint8Array[], ecc: QrEccLevel, mask: number): void {
  const size = modules.length;
  const bits = computeFormatBits(ecc, mask);
  const bitAt = (i: number) => (bits >>> i) & 1;

  const rowCols = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < 8; i++) modules[8][rowCols[i]] = bitAt(14 - i);

  const colRows = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < 7; i++) modules[colRows[i]][8] = bitAt(6 - i);

  for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = bitAt(14 - i);
  for (let i = 0; i < 8; i++) modules[8][size - 8 + i] = bitAt(7 - i);
}

function evaluatePenalty(modules: Uint8Array[]): number {
  const size = modules.length;
  let penalty = 0;

  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      let m1 = true;
      let m2 = true;
      for (let k = 0; k < 11; k++) {
        if (modules[r][c + k] !== p1[k]) m1 = false;
        if (modules[r][c + k] !== p2[k]) m2 = false;
      }
      if (m1 || m2) penalty += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      let m1 = true;
      let m2 = true;
      for (let k = 0; k < 11; k++) {
        if (modules[r + k][c] !== p1[k]) m1 = false;
        if (modules[r + k][c] !== p2[k]) m2 = false;
      }
      if (m1 || m2) penalty += 40;
    }
  }

  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) darkCount += modules[r][c];
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

/** Generate a spec-compliant QR matrix for any UTF-8 string up to Version 10. */
export function generateQrMatrix(text: string, opts: { ecc?: QrEccLevel } = {}): QrMatrixResult {
  const ecc: QrEccLevel = opts.ecc ?? "Q";
  const bytes = new TextEncoder().encode(text);
  const version = pickVersion(bytes.length, ecc);
  const dataCodewords = buildDataCodewords(bytes, version, ecc);
  const bitStream = interleaveCodewords(dataCodewords, version, ecc);
  const { size, modules: base, isFunction } = createBaseMatrix(version);
  placeDataBits(base, isFunction, bitStream);

  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestMatrix: Uint8Array[] = base;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r][c] && maskPredicate(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, ecc, mask);
    const score = evaluatePenalty(candidate);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  return { version, ecc, mask: bestMask, size, modules: bestMatrix };
}

/** Render a crisp, merged-path SVG QR code string with >= 4-module quiet zone. */
export function generateQrSvg(text: string, opts: QrSvgOptions = {}): string {
  const ecc: QrEccLevel = opts.ecc ?? "Q";
  const quietZone = Math.max(4, Math.floor(opts.quietZone ?? 4));
  const darkColor = opts.darkColor ?? "#012B36";
  const lightColor = opts.lightColor ?? "#FFFFFF";
  const pixelSize = opts.size ?? 180;
  const ariaLabel = (opts.ariaLabel ?? `QR code for ${text}`).replace(/"/g, "&quot;");

  const qr = generateQrMatrix(text, { ecc });
  const totalModules = qr.size + quietZone * 2;

  const pathParts: string[] = [];
  for (let r = 0; r < qr.size; r++) {
    let c = 0;
    while (c < qr.size) {
      if (qr.modules[r][c] === 1) {
        const start = c;
        while (c < qr.size && qr.modules[r][c] === 1) c++;
        const runLen = c - start;
        pathParts.push(`M${start + quietZone} ${r + quietZone}h${runLen}v1h-${runLen}z`);
      } else {
        c++;
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${totalModules}" width="${pixelSize}" height="${pixelSize}" role="img" aria-label="${ariaLabel}" shape-rendering="crispEdges">`,
    `<rect width="${totalModules}" height="${totalModules}" fill="${lightColor}"/>`,
    `<path d="${pathParts.join("")}" fill="${darkColor}"/>`,
    `</svg>`,
  ].join("");
}

/** Return an `<img>`-ready `data:image/svg+xml;charset=utf-8,...` URI for a QR code. */
export function generateQrDataUri(text: string, opts: QrSvgOptions = {}): string {
  const svg = generateQrSvg(text, opts);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
