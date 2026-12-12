/**
 * Bağımlılıksız, deterministik 2D QR-benzeri şablon işaretçi (marker) çizici.
 * templateId metninden yüksek kontrastlı 21x21 kare matris üretir
 * (3 köşe konum bulucu kare + zamanlama çizgileri + veri bitleri).
 */

function fnv1a32(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function createPrng(seedStr) {
  let s1 = fnv1a32(seedStr || '0') || 0x12345678;
  let s2 = fnv1a32(`lgs:${seedStr || '0'}:v1`) || 0x9abcdef0;
  return () => {
    s1 ^= s1 << 13;
    s1 ^= s1 >>> 17;
    s1 ^= s1 << 5;
    s2 = (Math.imul(s2, 1664525) + 1013904223) >>> 0;
    return ((s1 ^ s2) >>> 0) / 0x100000000;
  };
}

function buildMarkerMatrix(text, size = 21) {
  const n = size;
  const grid = Array.from({ length: n }, () => new Uint8Array(n)); // 0=white, 1=black
  const reserved = Array.from({ length: n }, () => new Uint8Array(n));

  const setFinder = (ox, oy) => {
    // 7x7 konum bulucu + çevresinde 1 modül beyaz ayırıcı (separator)
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const x = ox + dx;
        const y = oy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        reserved[y][x] = 1;
        if (dx === -1 || dx === 7 || dy === -1 || dy === 7) {
          grid[y][x] = 0;
        } else if (dx === 0 || dx === 6 || dy === 0 || dy === 6) {
          grid[y][x] = 1;
        } else if (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4) {
          grid[y][x] = 1;
        } else {
          grid[y][x] = 0;
        }
      }
    }
  };

  // 3 köşe konum bulucu kare (TL, TR, BL)
  setFinder(0, 0);
  setFinder(n - 7, 0);
  setFinder(0, n - 7);

  // Zamanlama çizgileri (satır 6, sütun 6)
  for (let i = 8; i < n - 8; i += 1) {
    reserved[6][i] = 1;
    grid[6][i] = i % 2 === 0 ? 1 : 0;
    reserved[i][6] = 1;
    grid[i][6] = i % 2 === 0 ? 1 : 0;
  }

  // Sabit koyu modül + sağ-alt küçük hizalama çapası
  reserved[n - 8][8] = 1;
  grid[n - 8][8] = 1;

  // Metin baytlarını veri alanına deterministik yerleştir
  const payload = String(text ?? '');
  const bytes = [];
  for (let i = 0; i < payload.length; i += 1) {
    bytes.push(payload.charCodeAt(i) & 0xff);
  }
  if (bytes.length === 0) bytes.push(0x4c, 0x47, 0x53);

  const rand = createPrng(payload);
  let bitIdx = 0;

  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (reserved[y][x]) continue;
      const byteVal = bytes[Math.floor(bitIdx / 8) % bytes.length];
      const payloadBit = (byteVal >> (bitIdx % 8)) & 1;
      const maskBit = rand() >= 0.5 ? 1 : 0;
      grid[y][x] = payloadBit ^ maskBit;
      bitIdx += 1;
    }
  }

  return grid;
}

/**
 * Verilen canvas context üzerinde (x, y) noktasına size x size boyutunda
 * deterministik 2D QR-benzeri kare matris çizer.
 */
export function drawMarkerCodeOnCanvas(ctx, x, y, size, text) {
  if (!ctx || size <= 0) return;

  const modules = 21;
  const quiet = size * 0.045;
  const innerSize = size - quiet * 2;
  const cell = innerSize / modules;
  const matrix = buildMarkerMatrix(String(text ?? ''), modules);

  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x, y, size, size);

  ctx.fillStyle = '#000000';
  const ox = x + quiet;
  const oy = y + quiet;
  for (let r = 0; r < modules; r += 1) {
    for (let c = 0; c < modules; c += 1) {
      if (matrix[r][c]) {
        // Hafif +0.02 genişlik dikiş boşluğu oluşmasını engeller
        ctx.fillRect(ox + c * cell, oy + r * cell, cell + 0.03, cell + 0.03);
      }
    }
  }
  ctx.restore();
}

/**
 * İsteğe bağlı offscreen canvas üretici yardımcı.
 */
export function createMarkerCodeCanvas(text, sizePx = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = sizePx;
  canvas.height = sizePx;
  const ctx = canvas.getContext('2d');
  drawMarkerCodeOnCanvas(ctx, 0, 0, sizePx, text);
  return canvas;
}
