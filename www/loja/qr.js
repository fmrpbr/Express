"use strict";
/* Loja própria — gerador de QR Code puro, sem dependências e sem rede,
 * para o link da loja (ex.: https://www.expressentregas.com.br/loja/?loja=rephone).
 * Modo byte (UTF-8), correção de erro nível M, versões 1–10 escolhidas
 * automaticamente: cabem até 213 bytes (URL ASCII de até 213 caracteres).
 * Testável em Node (qr.test.cjs) e reusado pela página via window.LojaQr. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LojaQr = api;
})(typeof self !== "undefined" ? self : this, function () {
  const MAX_VERSION = 10;
  // Nível M, indexado pela versão (posição 0 sem uso).
  const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  const NUM_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

  /* ---------- utilidades ---------- */

  function utf8Bytes(text) {
    const bytes = [];
    for (const ch of text) {
      let cp = ch.codePointAt(0);
      if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd; // surrogate solto
      if (cp < 0x80) bytes.push(cp);
      else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000)
        bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
    }
    return bytes;
  }

  // Módulos de dados (sem os de função) da versão; /8 = total de codewords.
  function numRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36; // informação de versão
    }
    return result;
  }

  function dataCodewords(ver) {
    return Math.floor(numRawDataModules(ver) / 8) - ECC_PER_BLOCK[ver] * NUM_BLOCKS[ver];
  }

  function fits(ver, byteLen) {
    const countBits = ver <= 9 ? 8 : 16;
    return 4 + countBits + byteLen * 8 <= dataCodewords(ver) * 8;
  }

  /* ---------- Reed–Solomon sobre GF(256), polinômio primitivo 0x11D ---------- */

  function gfMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      if (((y >>> i) & 1) !== 0) z ^= x;
    }
    return z;
  }

  function rsDivisor(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = gfMultiply(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = gfMultiply(root, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    const result = new Array(divisor.length).fill(0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      for (let i = 0; i < result.length; i++) result[i] ^= gfMultiply(divisor[i], factor);
    }
    return result;
  }

  /* ---------- codewords: dados + ECC intercalados por bloco ---------- */

  function buildCodewords(bytes, ver) {
    const capacityBits = dataCodewords(ver) * 8;
    const bits = [];
    const push = (value, length) => {
      for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    push(0b0100, 4); // modo byte
    push(bytes.length, ver <= 9 ? 8 : 16);
    for (const b of bytes) push(b, 8);
    push(0, Math.min(4, capacityBits - bits.length)); // terminador
    push(0, (8 - (bits.length % 8)) % 8); // alinha em byte
    for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) push(pad, 8);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      data.push(byte);
    }

    const numBlocks = NUM_BLOCKS[ver];
    const eccLen = ECC_PER_BLOCK[ver];
    const totalCodewords = Math.floor(numRawDataModules(ver) / 8);
    const shortBlockLen = Math.floor(totalCodewords / numBlocks);
    const numLong = totalCodewords % numBlocks;
    const divisor = rsDivisor(eccLen);

    const blocks = [];
    let offset = 0;
    for (let i = 0; i < numBlocks; i++) {
      const datLen = shortBlockLen - eccLen + (i >= numBlocks - numLong ? 1 : 0);
      const blockData = data.slice(offset, offset + datLen);
      offset += datLen;
      blocks.push({ data: blockData, ecc: rsRemainder(blockData, divisor) });
    }

    const result = [];
    const maxData = Math.max(...blocks.map((b) => b.data.length));
    for (let i = 0; i < maxData; i++)
      for (const block of blocks) if (i < block.data.length) result.push(block.data[i]);
    for (let i = 0; i < eccLen; i++) for (const block of blocks) result.push(block.ecc[i]);
    return result;
  }

  /* ---------- desenho da matriz ---------- */

  function alignmentPositions(ver, size) {
    if (ver === 1) return [];
    const num = Math.floor(ver / 7) + 2;
    const step = Math.floor((ver * 4 + num * 2 + 1) / (num * 2 - 2)) * 2;
    const positions = [6];
    for (let pos = size - 7, i = 0; i < num - 1; i++, pos -= step) positions.splice(1, 0, pos);
    return positions;
  }

  function getBit(value, i) {
    return ((value >>> i) & 1) !== 0;
  }

  // Matriz só com módulos de função; devolve também o mapa de função.
  function functionModules(ver) {
    const size = ver * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => {
      modules[y][x] = dark;
      isFunction[y][x] = true;
    };

    for (let i = 0; i < size; i++) {
      set(6, i, i % 2 === 0); // timing vertical
      set(i, 6, i % 2 === 0); // timing horizontal
    }

    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || x >= size || y < 0 || y >= size) continue;
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, dist !== 2 && dist !== 4);
        }
    };
    finder(3, 3);
    finder(size - 4, 3);
    finder(3, size - 4);

    const align = alignmentPositions(ver, size);
    for (let i = 0; i < align.length; i++)
      for (let j = 0; j < align.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) ||
            (i === align.length - 1 && j === 0)) continue; // sobre os finders
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++)
            set(align[j] + dx, align[i] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }

    drawFormatBits(modules, isFunction, 0); // reserva o espaço (valor final depois)

    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const dark = getBit(bits, i);
        set(size - 11 + (i % 3), Math.floor(i / 3), dark);
        set(Math.floor(i / 3), size - 11 + (i % 3), dark);
      }
    }
    return { modules, isFunction };
  }

  function drawFormatBits(modules, isFunction, mask) {
    const size = modules.length;
    const data = mask; // indicador do nível M é 00: (0 << 3) | máscara
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const set = (x, y, dark) => {
      modules[y][x] = dark;
      if (isFunction) isFunction[y][x] = true;
    };
    for (let i = 0; i <= 5; i++) set(8, i, getBit(bits, i));
    set(8, 7, getBit(bits, 6));
    set(8, 8, getBit(bits, 7));
    set(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, getBit(bits, i));
    set(8, size - 8, true); // módulo escuro fixo
  }

  function placeData(modules, isFunction, codewords) {
    const size = modules.length;
    let bitIndex = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // pula a coluna de timing
      for (let vert = 0; vert < size; vert++)
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (isFunction[y][x]) continue;
          // além dos codewords ficam os remainder bits (0), mascarados depois
          modules[y][x] = bitIndex < totalBits &&
            getBit(codewords[Math.floor(bitIndex / 8)], 7 - (bitIndex % 8));
          bitIndex++;
        }
    }
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  /* ---------- penalidades para escolher a máscara (regras ISO) ---------- */

  function penaltyScore(modules) {
    const size = modules.length;
    let score = 0;

    const lines = [];
    for (let y = 0; y < size; y++) lines.push(modules[y]);
    for (let x = 0; x < size; x++) lines.push(modules.map((row) => row[x]));

    for (const line of lines) {
      // sequências de 5+ módulos da mesma cor
      let runColor = line[0], runLen = 1;
      const runs = [];
      for (let i = 1; i < size; i++) {
        if (line[i] === runColor) runLen++;
        else { runs.push({ dark: runColor, len: runLen }); runColor = line[i]; runLen = 1; }
      }
      runs.push({ dark: runColor, len: runLen });
      for (const run of runs) if (run.len >= 5) score += 3 + (run.len - 5);

      // padrão tipo finder 1:1:3:1:1 com 4 módulos claros de um dos lados
      // (a quiet zone conta como claro além da borda)
      const padded = runs.map((r) => ({ ...r }));
      if (!padded[0].dark) padded[0].len += 4; else padded.unshift({ dark: false, len: 4 });
      const last = padded[padded.length - 1];
      if (!last.dark) last.len += 4; else padded.push({ dark: false, len: 4 });
      for (let i = 1; i + 5 < padded.length; i++) {
        const n = padded[i].len;
        const core = padded[i].dark && padded[i + 1].len === n &&
          padded[i + 2].len === n * 3 && padded[i + 3].len === n && padded[i + 4].len === n;
        if (!core) continue;
        if (padded[i - 1].len >= n * 4) score += 40;
        if (padded[i + 5].len >= n * 4) score += 40;
      }
    }

    // blocos 2x2 da mesma cor
    for (let y = 0; y < size - 1; y++)
      for (let x = 0; x < size - 1; x++)
        if (modules[y][x] === modules[y][x + 1] &&
            modules[y][x] === modules[y + 1][x] &&
            modules[y][x] === modules[y + 1][x + 1]) score += 3;

    // proporção de módulos escuros perto de 50%
    let dark = 0;
    for (const row of modules) for (const cell of row) if (cell) dark++;
    const total = size * size;
    const k = Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
    score += k * 10;
    return score;
  }

  /* ---------- API ---------- */

  /* Matriz de booleanos (true = módulo escuro), sem quiet zone.
   * Lança RangeError se o texto passar de 213 bytes em UTF-8. */
  function matrix(text) {
    if (typeof text !== "string") throw new TypeError("LojaQr.matrix: texto deve ser string");
    if (text.length === 0) throw new RangeError("LojaQr.matrix: texto vazio");
    const bytes = utf8Bytes(text);
    let ver = 0;
    for (let v = 1; v <= MAX_VERSION; v++) if (fits(v, bytes.length)) { ver = v; break; }
    if (ver === 0)
      throw new RangeError(
        `LojaQr.matrix: texto longo demais (${bytes.length} bytes; máximo 213 bytes em UTF-8)`
      );

    const { modules, isFunction } = functionModules(ver);
    placeData(modules, isFunction, buildCodewords(bytes, ver));

    let best = null, bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const candidate = modules.map((row) => row.slice());
      for (let y = 0; y < candidate.length; y++)
        for (let x = 0; x < candidate.length; x++)
          if (!isFunction[y][x] && MASKS[mask](x, y)) candidate[y][x] = !candidate[y][x];
      drawFormatBits(candidate, null, mask);
      const score = penaltyScore(candidate);
      if (score < bestScore) { bestScore = score; best = candidate; }
    }
    return best;
  }

  /* SVG com quiet zone de 4 módulos, fundo branco e módulos pretos.
   * size = lado em px (padrão 256). */
  function svg(text, size) {
    const px = size === undefined ? 256 : size;
    if (typeof px !== "number" || !Number.isFinite(px) || px <= 0)
      throw new TypeError("LojaQr.svg: size deve ser número positivo");
    const modules = matrix(text);
    const n = modules.length;
    const total = n + 8;
    let path = "";
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        if (modules[y][x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" ` +
      `viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" ` +
      `aria-label="QR Code do link da loja">` +
      `<rect width="${total}" height="${total}" fill="#fff"/>` +
      `<path d="${path}" fill="#000"/></svg>`;
  }

  return { matrix, svg };
});
