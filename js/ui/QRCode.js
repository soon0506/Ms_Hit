// Offline ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level M, Versions 1-10)
// Pure zero-dependency ES module for instant offline PWA QR sharing.

const EXP_TABLE = new Uint8Array(512);
const LOG_TABLE = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP_TABLE[i] = x;
    LOG_TABLE[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    EXP_TABLE[i] = EXP_TABLE[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP_TABLE[LOG_TABLE[a] + LOG_TABLE[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = EXP_TABLE[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecLen - 1] = gfMul(gen[ecLen], factor);
  }
  return rem;
}

// Level M (15% ECC) specs for Versions 1..10
// Each entry: { version, totalData, ecPerBlock, groups: [[count, dataPerBlock], ...], align: [...] }
const VERSION_SPECS_M = [
  null,
  { version: 1,  totalData: 16,  ecPerBlock: 10, groups: [[1, 16]],            align: [] },
  { version: 2,  totalData: 28,  ecPerBlock: 16, groups: [[1, 28]],            align: [6, 18] },
  { version: 3,  totalData: 44,  ecPerBlock: 26, groups: [[1, 44]],            align: [6, 22] },
  { version: 4,  totalData: 64,  ecPerBlock: 18, groups: [[2, 32]],            align: [6, 26] },
  { version: 5,  totalData: 86,  ecPerBlock: 24, groups: [[2, 43]],            align: [6, 30] },
  { version: 6,  totalData: 108, ecPerBlock: 16, groups: [[4, 27]],            align: [6, 34] },
  { version: 7,  totalData: 124, ecPerBlock: 18, groups: [[4, 31]],            align: [6, 22, 38] },
  { version: 8,  totalData: 154, ecPerBlock: 22, groups: [[2, 38], [2, 39]],   align: [6, 24, 42] },
  { version: 9,  totalData: 182, ecPerBlock: 22, groups: [[3, 36], [2, 37]],   align: [6, 26, 46] },
  { version: 10, totalData: 216, ecPerBlock: 26, groups: [[4, 43], [1, 44]],   align: [6, 28, 50] }
];

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r, _c) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
];

function computeFormatBits(maskIdx) {
  // Error correction level M indicator = 0b00
  const data = (0b00 << 3) | (maskIdx & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function selectSpec(byteLength) {
  for (let v = 1; v < VERSION_SPECS_M.length; v++) {
    const spec = VERSION_SPECS_M[v];
    const countBits = v >= 10 ? 16 : 8;
    const capacityBits = spec.totalData * 8;
    if (4 + countBits + byteLength * 8 <= capacityBits) {
      return spec;
    }
  }
  throw new Error('QR payload exceeds supported length (max 213 UTF-8 bytes).');
}

function encodeDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (value, length) => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >> i) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0b0100, 4);
  // Character count indicator
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  // Data bytes
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxBits = spec.totalData * 8;
  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, maxBits - bits.length);
  pushBits(0, terminatorLen);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.totalData);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i + b];
    }
    codewords[idx++] = val;
  }

  // Pad bytes alternating 0xEC, 0x11
  let padToggle = true;
  while (idx < spec.totalData) {
    codewords[idx++] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }
  return codewords;
}

function buildFinalBitStream(dataCodewords, spec) {
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (const [count, dataLen] of spec.groups) {
    for (let i = 0; i < count; i++) {
      const block = dataCodewords.slice(offset, offset + dataLen);
      offset += dataLen;
      dataBlocks.push(block);
      ecBlocks.push(rsComputeEcc(block, spec.ecPerBlock));
    }
  }

  const interleaved = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) interleaved.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      interleaved.push(ec[i]);
    }
  }

  const bitStream = [];
  for (const cw of interleaved) {
    for (let b = 7; b >= 0; b--) {
      bitStream.push((cw >> b) & 1);
    }
  }
  return bitStream;
}

function buildBaseMatrix(spec) {
  const size = spec.version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  // Finder patterns + 1-module white separator
  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inBorder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inBorder &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const centers = spec.align;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      // Skip corners overlapping finder patterns
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0)
      ) {
        continue;
      }
      const cr = centers[i];
      const cc = centers[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist !== 1);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
    if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
  }

  // Reserve format info areas + fixed dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][size - 1 - i] = 1;
  }
  for (let i = 0; i < 7; i++) {
    isFunc[size - 1 - i][8] = 1;
  }
  setFunc(size - 8, 8, true);

  // Version info areas (versions >= 7)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let k = 0; k < 18; k++) {
      const dark = ((vBits >> k) & 1) === 1;
      const a = Math.floor(k / 3);
      const b = size - 11 + (k % 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  return { size, modules, isFunc };
}

function placeDataBits(modules, isFunc, size, bitStream) {
  let bitIdx = 0;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // Skip vertical timing column
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunc[r][c]) {
          modules[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }
}

function writeFormatInfo(modules, size, maskIdx) {
  const bits = computeFormatBits(maskIdx);

  // Top-left around finder
  const tlCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (bits >> (14 - i)) & 1;
    const [r, c] = tlCoords[i];
    modules[r][c] = bit;
  }

  // Bottom-left vertical (bits 14..8)
  for (let i = 0; i < 7; i++) {
    modules[size - 1 - i][8] = (bits >> (14 - i)) & 1;
  }
  // Top-right horizontal (bits 7..0)
  for (let i = 0; i < 8; i++) {
    modules[8][size - 8 + i] = (bits >> (7 - i)) & 1;
  }
}

function computePenalty(modules, size) {
  let penalty = 0;

  // Rule 1: Runs of 5+ same-colored modules in rows and columns
  const scoreRun = (len) => (len >= 5 ? 3 + (len - 5) : 0);
  for (let r = 0; r < size; r++) {
    let runVal = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runVal) {
        runLen++;
      } else {
        penalty += scoreRun(runLen);
        runVal = modules[r][c];
        runLen = 1;
      }
    }
    penalty += scoreRun(runLen);
  }
  for (let c = 0; c < size; c++) {
    let runVal = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runVal) {
        runLen++;
      } else {
        penalty += scoreRun(runLen);
        runVal = modules[r][c];
        runLen = 1;
      }
    }
    penalty += scoreRun(runLen);
  }

  // Rule 2: 2x2 solid blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns preceded/followed by 4 light modules
  const matchPattern = (arr, start) => {
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    let m1 = true;
    let m2 = true;
    for (let k = 0; k < 11; k++) {
      const v = arr[start + k];
      if (v !== p1[k]) m1 = false;
      if (v !== p2[k]) m2 = false;
      if (!m1 && !m2) return false;
    }
    return true;
  };
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      if (matchPattern(modules[r], c)) penalty += 40;
    }
  }
  const colBuf = new Uint8Array(size);
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) colBuf[r] = modules[r][c];
    for (let r = 0; r <= size - 11; r++) {
      if (matchPattern(colBuf, r)) penalty += 40;
    }
  }

  // Rule 4: Dark/light balance
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs((darkCount * 100) / total - 50) / 5);
  penalty += k * 10;

  return penalty;
}

/**
 * Generates a QR Code matrix (array of Uint8Array rows with 0 = light, 1 = dark).
 * @param {string} text
 * @returns {{ size: number, version: number, modules: Uint8Array[] }}
 */
export function generateQRMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const spec = selectSpec(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const bitStream = buildFinalBitStream(dataCodewords, spec);
  const { size, modules: baseModules, isFunc } = buildBaseMatrix(spec);
  placeDataBits(baseModules, isFunc, size, bitStream);

  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestModules = null;

  for (let maskIdx = 0; maskIdx < 8; maskIdx++) {
    const candidate = baseModules.map((row) => new Uint8Array(row));
    const maskFn = MASK_FNS[maskIdx];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskFn(r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, size, maskIdx);
    const penalty = computePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = maskIdx;
      bestModules = candidate;
    }
  }

  return {
    size,
    version: spec.version,
    mask: bestMask,
    modules: bestModules
  };
}

/**
 * Renders a crisp, high-contrast SVG QR code element with 4-module white quiet zone.
 * @param {string} text
 * @param {{ margin?: number, label?: string }} [options]
 * @returns {SVGSVGElement}
 */
export function createQRCodeSVG(text, options = {}) {
  const margin = options.margin ?? 4;
  const label = options.label || `QR 코드: ${text}`;
  const { size, modules } = generateQRMatrix(text);
  const viewSize = size + margin * 2;

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${viewSize} ${viewSize}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.classList.add('qr-svg');

  const bg = document.createElementNS(svgNS, 'rect');
  bg.setAttribute('width', String(viewSize));
  bg.setAttribute('height', String(viewSize));
  bg.setAttribute('fill', '#ffffff');
  svg.appendChild(bg);

  // Merge adjacent dark modules per row into clean path spans (eliminates subpixel seams)
  const pathParts = [];
  for (let r = 0; r < size; r++) {
    const row = modules[r];
    let c = 0;
    while (c < size) {
      if (row[c]) {
        const startC = c;
        while (c < size && row[c]) c++;
        const runLen = c - startC;
        pathParts.push(`M${startC + margin} ${r + margin}h${runLen}v1h-${runLen}z`);
      } else {
        c++;
      }
    }
  }

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', pathParts.join(''));
  path.setAttribute('fill', '#000000');
  svg.appendChild(path);

  return svg;
}
