/**
 * %100 Saf JavaScript + Canvas 2D + TypedArray Çevrimdışı Optik Okuma (OMR) Motoru.
 * Dış WASM veya sunucu gerektirmez.
 *
 * İçerik:
 * - loadImageToCanvas, preprocessGray, evaluateBubbleGroup, readLayout
 * - scanTemplateFrame (6 noktalı & 4 köşeli konsantrik kare fiducial tespiti + perspektif düzeltme)
 * - saveCalibrationReference, autoDetectBubbleGrid, snapGridToBubbles,
 *   testReadReferenceImage, readGenericForm
 */

// ============================================================================
// 1. GÖRSEL YÜKLEME & CANVAS YARDIMCILARI
// ============================================================================

function createCanvas(width, height) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  throw new Error('Canvas 2D desteği bulunamadı.');
}

function cloneCanvas(srcCanvas) {
  const dst = createCanvas(srcCanvas.width, srcCanvas.height);
  const ctx = dst.getContext('2d');
  ctx.drawImage(srcCanvas, 0, 0);
  return dst;
}

function canvasToJpegDataUrl(canvas, quality = 0.9) {
  if (typeof canvas.toDataURL === 'function') {
    return canvas.toDataURL('image/jpeg', quality);
  }
  return '';
}

function loadHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Görsel yüklenemedi.'));
    img.src = src;
  });
}

export async function loadImageToCanvas(fileOrBlobOrDataUrl) {
  if (!fileOrBlobOrDataUrl) {
    throw new Error('Geçersiz görsel girdisi.');
  }

  // Halihazırda Canvas ise
  if (
    typeof fileOrBlobOrDataUrl === 'object' &&
    typeof fileOrBlobOrDataUrl.getContext === 'function' &&
    fileOrBlobOrDataUrl.width > 0
  ) {
    const canvas = cloneCanvas(fileOrBlobOrDataUrl);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { canvas, ctx, width: canvas.width, height: canvas.height, imageData };
  }

  let drawable = null;
  let revokeUrl = null;

  try {
    if (typeof fileOrBlobOrDataUrl === 'string') {
      if (typeof fetch === 'function' && typeof createImageBitmap === 'function') {
        try {
          const resp = await fetch(fileOrBlobOrDataUrl);
          const blob = await resp.blob();
          drawable = await createImageBitmap(blob);
        } catch {
          drawable = await loadHtmlImage(fileOrBlobOrDataUrl);
        }
      } else {
        drawable = await loadHtmlImage(fileOrBlobOrDataUrl);
      }
    } else if (typeof Blob !== 'undefined' && fileOrBlobOrDataUrl instanceof Blob) {
      if (typeof createImageBitmap === 'function') {
        try {
          drawable = await createImageBitmap(fileOrBlobOrDataUrl);
        } catch {
          revokeUrl = URL.createObjectURL(fileOrBlobOrDataUrl);
          drawable = await loadHtmlImage(revokeUrl);
        }
      } else {
        revokeUrl = URL.createObjectURL(fileOrBlobOrDataUrl);
        drawable = await loadHtmlImage(revokeUrl);
      }
    } else if (
      typeof fileOrBlobOrDataUrl === 'object' &&
      (fileOrBlobOrDataUrl.width > 0 || fileOrBlobOrDataUrl.naturalWidth > 0)
    ) {
      drawable = fileOrBlobOrDataUrl;
    } else {
      throw new Error('Desteklenmeyen görsel formatı.');
    }

    const w = drawable.naturalWidth || drawable.width;
    const h = drawable.naturalHeight || drawable.height;
    if (!w || !h) {
      throw new Error('Görsel boyutları okunamadı.');
    }

    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    return { canvas, ctx, width: w, height: h, imageData };
  } finally {
    if (drawable && typeof drawable.close === 'function') {
      try {
        drawable.close();
      } catch {
        // ignore
      }
    }
    if (revokeUrl) {
      try {
        URL.revokeObjectURL(revokeUrl);
      } catch {
        // ignore
      }
    }
  }
}

function resizeCanvas(srcCanvas, targetW, targetH) {
  const w = Math.max(1, Math.round(targetW));
  const h = Math.max(1, Math.round(targetH));
  const dst = createCanvas(w, h);
  const ctx = dst.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  return dst;
}

function rotateCanvas(srcCanvas, angle) {
  if (angle === 0) return srcCanvas;
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const dstW = angle === 90 || angle === 270 ? sh : sw;
  const dstH = angle === 90 || angle === 270 ? sw : sh;
  const dst = createCanvas(dstW, dstH);
  const ctx = dst.getContext('2d', { willReadFrequently: true });
  ctx.save();
  if (angle === 90) {
    ctx.translate(dstW, 0);
    ctx.rotate(Math.PI / 2);
  } else if (angle === 180) {
    ctx.translate(dstW, dstH);
    ctx.rotate(Math.PI);
  } else if (angle === 270) {
    ctx.translate(0, dstH);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.drawImage(srcCanvas, 0, 0);
  ctx.restore();
  return dst;
}

// ============================================================================
// 2. GRİ TONLAMA, DROPOUT INK & YEREL ARKA PLAN NORMALİZASYONU
// ============================================================================

function isRedDropoutRgba(data) {
  const totalPixels = data.length >> 2;
  if (totalPixels === 0) return false;
  const step = totalPixels > 250000 ? 4 : 1;
  let sumRG = 0;
  let pinkCount = 0;
  let sampled = 0;
  for (let p = 0; p < totalPixels; p += step) {
    const idx = p << 2;
    const diff = data[idx] - data[idx + 1]; // R - G
    sumRG += diff;
    if (diff > 25) pinkCount += 1;
    sampled += 1;
  }
  const meanRG = sumRG / Math.max(1, sampled);
  const pinkRatio = pinkCount / Math.max(1, sampled);
  return meanRG > 10.0 || pinkRatio > 0.02;
}

function extractLuminance(imageData) {
  const { data, width, height } = imageData;
  const len = width * height;
  const gray = new Uint8Array(len);
  for (let i = 0, p = 0; i < len; i += 1, p += 4) {
    gray[i] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
  }
  return gray;
}

function extractDropoutGray(imageData) {
  const { data, width, height } = imageData;
  const len = width * height;
  const redDropout = isRedDropoutRgba(data);
  const gray = new Uint8Array(len);
  if (redDropout) {
    // Pembe/kırmızı basılı şablonlarda Kırmızı kanal basılı çizgi/harfleri beyaza eritir
    for (let i = 0, p = 0; i < len; i += 1, p += 4) {
      gray[i] = data[p];
    }
  } else {
    for (let i = 0, p = 0; i < len; i += 1, p += 4) {
      gray[i] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
    }
  }
  return gray;
}

function extractGridDetectionGray(imageData) {
  const { data, width, height } = imageData;
  const len = width * height;
  const gray = new Uint8Array(len);
  for (let i = 0, p = 0; i < len; i += 1, p += 4) {
    // min(G, B): Pembe/kırmızı boş baloncukları yüksek kontrastla koyu tutar
    const g = data[p + 1];
    const b = data[p + 2];
    gray[i] = g < b ? g : b;
  }
  return gray;
}

function normalizeIllumination(gray, w, h) {
  const len = w * h;
  if (len === 0) return new Uint8Array(0);

  // Kutu/izgara tabanlı yerel kağıt parlaklık yüzeyi tahmini (85. persentil)
  const tile = Math.max(16, Math.floor(Math.min(w, h) / 26));
  const gx = Math.max(2, Math.ceil(w / tile));
  const gy = Math.max(2, Math.ceil(h / tile));
  const gridBg = new Float32Array(gx * gy);
  const hist = new Int32Array(256);

  for (let ty = 0; ty < gy; ty += 1) {
    const y0 = ty * tile;
    const y1 = Math.min(h, y0 + tile);
    for (let tx = 0; tx < gx; tx += 1) {
      const x0 = tx * tile;
      const x1 = Math.min(w, x0 + tile);
      hist.fill(0);
      let count = 0;
      const stride = (y1 - y0) * (x1 - x0) > 1024 ? 2 : 1;
      for (let y = y0; y < y1; y += stride) {
        const rowOff = y * w;
        for (let x = x0; x < x1; x += stride) {
          hist[gray[rowOff + x]] += 1;
          count += 1;
        }
      }
      const target = Math.max(1, Math.floor(count * 0.85));
      let acc = 0;
      let p85 = 255;
      for (let v = 0; v < 256; v += 1) {
        acc += hist[v];
        if (acc >= target) {
          p85 = v;
          break;
        }
      }
      gridBg[ty * gx + tx] = Math.max(20, p85);
    }
  }

  // 3x3 yumuşatma (gölge geçişlerini pürüzsüzleştir)
  const smoothBg = new Float32Array(gx * gy);
  for (let ty = 0; ty < gy; ty += 1) {
    for (let tx = 0; tx < gx; tx += 1) {
      let sum = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = ty + dy;
        if (ny < 0 || ny >= gy) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = tx + dx;
          if (nx < 0 || nx >= gx) continue;
          sum += gridBg[ny * gx + nx];
          cnt += 1;
        }
      }
      smoothBg[ty * gx + tx] = sum / Math.max(1, cnt);
    }
  }

  // Bilineer enterpolasyonla yerel arka plan bölme + kontrast normalizasyonu
  const divided = new Uint8Array(len);
  const divHist = new Int32Array(256);
  let totalSampled = 0;

  for (let y = 0; y < h; y += 1) {
    const fy = (y + 0.5) / tile - 0.5;
    const y0 = Math.max(0, Math.min(gy - 1, Math.floor(fy)));
    const y1 = Math.min(gy - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));

    const rowOff = y * w;
    for (let x = 0; x < w; x += 1) {
      const fx = (x + 0.5) / tile - 0.5;
      const x0 = Math.max(0, Math.min(gx - 1, Math.floor(fx)));
      const x1 = Math.min(gx - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));

      const b00 = smoothBg[y0 * gx + x0];
      const b10 = smoothBg[y0 * gx + x1];
      const b01 = smoothBg[y1 * gx + x0];
      const b11 = smoothBg[y1 * gx + x1];

      const bgVal =
        (b00 * (1 - wx) + b10 * wx) * (1 - wy) +
        (b01 * (1 - wx) + b11 * wx) * wy;

      const norm = Math.min(255, Math.max(0, Math.round((gray[rowOff + x] / Math.max(15, bgVal)) * 255)));
      divided[rowOff + x] = norm;
      if (((x + y) & 3) === 0) {
        divHist[norm] += 1;
        totalSampled += 1;
      }
    }
  }

  // Hafif kontrast germe (%2 - %98) ve 55/45 harmanlama
  let pLow = 0;
  let pHigh = 255;
  const lowTarget = Math.floor(totalSampled * 0.015);
  const highTarget = Math.floor(totalSampled * 0.985);
  let acc = 0;
  let foundLow = false;
  for (let v = 0; v < 256; v += 1) {
    acc += divHist[v];
    if (!foundLow && acc >= lowTarget) {
      pLow = v;
      foundLow = true;
    }
    if (acc >= highTarget) {
      pHigh = v;
      break;
    }
  }

  const span = pHigh - pLow;
  if (span < 30) {
    return divided;
  }

  const out = new Uint8Array(len);
  const invSpan = 255.0 / span;
  for (let i = 0; i < len; i += 1) {
    const v = divided[i];
    const stretched = Math.min(255, Math.max(0, Math.round((v - pLow) * invSpan)));
    out[i] = Math.min(255, Math.max(0, Math.round(v * 0.55 + stretched * 0.45)));
  }
  return out;
}

export function preprocessGray(imageData) {
  const raw = extractDropoutGray(imageData);
  return normalizeIllumination(raw, imageData.width, imageData.height);
}

// ============================================================================
// 3. BALONCUK SKORLAMA & LAYOUT OKUMA
// ============================================================================

function scoreSingleBubble(gray, w, h, cx, cy, rPx) {
  const outerR = 1.8 * rPx;
  const x0 = Math.max(0, Math.floor(cx - outerR - 1));
  const x1 = Math.min(w, Math.ceil(cx + outerR + 2));
  const y0 = Math.max(0, Math.floor(cy - outerR - 1));
  const y1 = Math.min(h, Math.ceil(cy + outerR + 2));

  if (x1 <= x0 || y1 <= y0) return 0.0;

  const innerR2 = (0.65 * rPx) * (0.65 * rPx);
  const ringMinR2 = (1.3 * rPx) * (1.3 * rPx);
  const ringMaxR2 = (1.8 * rPx) * (1.8 * rPx);

  let innerSum = 0;
  let innerCnt = 0;
  const ringVals = [];

  for (let y = y0; y < y1; y += 1) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const rowOff = y * w;
    for (let x = x0; x < x1; x += 1) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 <= innerR2) {
        innerSum += gray[rowOff + x];
        innerCnt += 1;
      } else if (d2 >= ringMinR2 && d2 <= ringMaxR2) {
        ringVals.push(gray[rowOff + x]);
      }
    }
  }

  let meanInner;
  if (innerCnt > 0) {
    meanInner = innerSum / innerCnt;
  } else {
    const ix = Math.max(0, Math.min(w - 1, Math.round(cx)));
    const iy = Math.max(0, Math.min(h - 1, Math.round(cy)));
    meanInner = gray[iy * w + ix];
  }

  let bgRef = 255.0;
  if (ringVals.length > 0) {
    ringVals.sort((a, b) => a - b);
    const idx75 = Math.min(ringVals.length - 1, Math.floor(0.75 * (ringVals.length - 1)));
    bgRef = ringVals[idx75];
  }

  bgRef = Math.max(bgRef, 40.0);
  const relDarkness = (bgRef - meanInner) / bgRef;
  return Math.min(1.0, Math.max(0.0, relDarkness));
}

export function evaluateBubbleGroup(gray, w, h, bubbles, valueKey = 'choice') {
  if (!Array.isArray(bubbles) || bubbles.length === 0) {
    return {
      selected: 'EMPTY',
      scores: {},
      low_confidence: true,
      reason: 'Baloncuk grubu boş',
    };
  }

  const scaleR = Math.min(w, h);
  const scores = {};

  for (const bubble of bubbles) {
    const val = String(bubble[valueKey] ?? bubble.value ?? bubble.choice ?? '');
    const cx = Number(bubble.x) * w;
    const cy = Number(bubble.y) * h;
    const rPx = Math.max(3.0, Number(bubble.r) * scaleR);
    scores[val] = Math.round(scoreSingleBubble(gray, w, h, cx, cy, rPx) * 10000) / 10000;
  }

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [topVal, topScore] = ranked[0];
  const [secondVal, secondScore] = ranked.length > 1 ? ranked[1] : ['', 0.0];
  const diff = topScore - secondScore;

  let aboveMultiThresh = 0;
  for (const [, s] of ranked) {
    if (s >= 0.42) aboveMultiThresh += 1;
  }
  const isMulti =
    aboveMultiThresh >= 2 &&
    (secondScore >= 0.75 * topScore || (topScore >= 0.45 && secondScore >= 0.45));

  if (isMulti) {
    return {
      selected: 'MULTI',
      scores,
      low_confidence: true,
      reason: `Çift işaretleme (${topVal}: ${topScore.toFixed(2)}, ${secondVal}: ${secondScore.toFixed(2)})`,
    };
  }

  if (topScore < 0.38) {
    const lowConf = topScore >= 0.28;
    return {
      selected: 'EMPTY',
      scores,
      low_confidence: lowConf,
      reason: lowConf ? `Sınırda silik iz (${topVal}: ${topScore.toFixed(2)})` : '',
    };
  }

  if (diff >= 0.12) {
    let lowConf = false;
    let reason = '';
    if (topScore < 0.44) {
      lowConf = true;
      reason = `Zayıf işaretleme (${topVal}: ${topScore.toFixed(2)})`;
    } else if (diff < 0.16 && secondScore >= 0.3) {
      lowConf = true;
      reason = `Yakın ikinci şık (${topVal}: ${topScore.toFixed(2)}, ${secondVal}: ${secondScore.toFixed(2)})`;
    }
    return {
      selected: topVal,
      scores,
      low_confidence: lowConf,
      reason,
    };
  }

  if (secondScore >= 0.38) {
    return {
      selected: 'MULTI',
      scores,
      low_confidence: true,
      reason: `Belirsiz çift işaretleme (${topVal}: ${topScore.toFixed(2)}, ${secondVal}: ${secondScore.toFixed(2)})`,
    };
  }

  return {
    selected: topVal,
    scores,
    low_confidence: true,
    reason: `Düşük kontrast farkı (${topVal}: ${topScore.toFixed(2)}, ${secondVal}: ${secondScore.toFixed(2)})`,
  };
}

function resolveBookletKey(answerKey, booklet = 'A') {
  if (!answerKey || typeof answerKey !== 'object') return {};
  let isBookletKeyed = false;
  for (const [k, v] of Object.entries(answerKey)) {
    const up = String(k).trim().toUpperCase();
    if (
      (up === 'A' || up === 'B' || up === 'C' || up === 'D' || up === 'E') &&
      v &&
      typeof v === 'object' &&
      !Array.isArray(v)
    ) {
      const vals = Object.values(v);
      if (vals.length === 0 || vals.some((inner) => inner && typeof inner === 'object')) {
        isBookletKeyed = true;
        break;
      }
    }
  }
  if (isBookletKeyed) {
    const bKey = String(booklet || 'A').trim().toUpperCase();
    if (answerKey[bKey] && typeof answerKey[bKey] === 'object') return answerKey[bKey];
    for (const [k, v] of Object.entries(answerKey)) {
      if (String(k).trim().toUpperCase() === bKey && v && typeof v === 'object') return v;
    }
    for (const fb of ['A', 'B', 'C', 'D', 'E']) {
      if (answerKey[fb] && typeof answerKey[fb] === 'object') return answerKey[fb];
    }
    return {};
  }
  return answerKey;
}

function drawCircleOverlay(ctx, cx, cy, rPx, strokeColor, lineWidth, fillRgba = null) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
  if (fillRgba) {
    ctx.fillStyle = fillRgba;
    ctx.fill();
  }
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = strokeColor;
  ctx.stroke();
  ctx.restore();
}

function drawGroupOverlay(ctx, w, h, bubbles, result, valueKey = 'choice', correctChoice = null) {
  const scaleR = Math.min(w, h);
  const selected = String(result.selected);
  const selectedNorm = selected.trim().toUpperCase();
  const lowConf = Boolean(result.low_confidence);
  const scores = result.scores || {};

  let correctNorm = correctChoice ? String(correctChoice).trim().toUpperCase() : '';
  if (correctNorm === '' || correctNorm === 'IPTAL' || correctNorm === '*') {
    correctNorm = '';
  }

  const CLR = {
    green: '#22C55E',
    greenFill: 'rgba(34, 197, 94, 0.36)',
    red: '#DC2626',
    redFill: 'rgba(220, 38, 38, 0.36)',
    blue: '#2563EB',
    blueFill: 'rgba(37, 99, 235, 0.22)',
    amber: '#F59E0B',
    amberFill: 'rgba(245, 158, 11, 0.38)',
    purple: '#9333EA',
    purpleFill: 'rgba(147, 51, 234, 0.34)',
    gray: 'rgba(148, 163, 184, 0.65)',
  };

  let topSuspect = null;
  let topScoreVal = -1;
  for (const [k, v] of Object.entries(scores)) {
    if (v > topScoreVal) {
      topScoreVal = v;
      topSuspect = k;
    }
  }

  for (const bubble of bubbles) {
    const rawVal = String(bubble[valueKey] ?? bubble.value ?? bubble.choice ?? '');
    const valNorm = rawVal.trim().toUpperCase();
    const cx = Number(bubble.x) * w;
    const cy = Number(bubble.y) * h;
    const rPx = Math.max(3, Number(bubble.r) * scaleR);
    const thick = Math.max(2.5, rPx * 0.25);

    if (correctNorm) {
      if (selectedNorm === correctNorm) {
        if (valNorm === selectedNorm) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.green, thick, CLR.greenFill);
        } else {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.gray, 1);
        }
      } else if (selectedNorm !== 'EMPTY' && selectedNorm !== 'MULTI') {
        if (valNorm === selectedNorm) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.red, thick, CLR.redFill);
          const d = Math.max(3, rPx * 0.5);
          ctx.save();
          ctx.strokeStyle = CLR.red;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(cx - d, cy - d);
          ctx.lineTo(cx + d, cy + d);
          ctx.moveTo(cx - d, cy + d);
          ctx.lineTo(cx + d, cy - d);
          ctx.stroke();
          ctx.restore();
        } else if (valNorm === correctNorm) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.blue, thick, CLR.blueFill);
        } else {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.gray, 1);
        }
      } else if (selectedNorm === 'EMPTY') {
        if (valNorm === correctNorm) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.amber, thick, CLR.amberFill);
        } else {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.gray, 1);
        }
      } else {
        // MULTI with answer key
        const isMarked = (scores[rawVal] || 0) >= 0.38 || rawVal === topSuspect;
        if (isMarked && valNorm === correctNorm) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.purple, thick, CLR.purpleFill);
          drawCircleOverlay(ctx, cx, cy, rPx + 3, CLR.blue, 2);
        } else if (isMarked) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.purple, thick, CLR.purpleFill);
        } else if (valNorm === correctNorm) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.blue, thick, CLR.blueFill);
        } else {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.gray, 1);
        }
      }
    } else {
      if (selected === 'MULTI') {
        if ((scores[rawVal] || 0) >= 0.38 || rawVal === topSuspect) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.red, 3, CLR.redFill);
        } else {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.gray, 1);
        }
      } else if (selected === 'EMPTY') {
        if (lowConf && rawVal === topSuspect) {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.amber, 2);
        } else {
          drawCircleOverlay(ctx, cx, cy, rPx, CLR.gray, 1);
        }
      } else if (rawVal === selected) {
        drawCircleOverlay(
          ctx,
          cx,
          cy,
          rPx,
          lowConf ? CLR.amber : CLR.green,
          3,
          lowConf ? CLR.amberFill : CLR.greenFill
        );
      } else {
        drawCircleOverlay(ctx, cx, cy, rPx, CLR.gray, 1);
      }
    }
  }
}

export function readLayout(canvas, layoutJson, answerKey = null) {
  const w = canvas.width;
  const h = canvas.height;
  const cleanCanvas = cloneCanvas(canvas);
  const overlayCanvas = cloneCanvas(canvas);
  const cleanCtx = cleanCanvas.getContext('2d', { willReadFrequently: true });
  const overlayCtx = overlayCanvas.getContext('2d');

  const imageData = cleanCtx.getImageData(0, 0, w, h);
  const gray = preprocessGray(imageData);
  const confSamples = [];

  // 1. Öğrenci numarası sütunları
  const studentNoChars = [];
  const studentCols = layoutJson?.student_no?.columns || [];
  for (const colBubbles of studentCols) {
    const res = evaluateBubbleGroup(gray, w, h, colBubbles, 'value');
    drawGroupOverlay(overlayCtx, w, h, colBubbles, res, 'value');
    const sel = res.selected;
    if (sel === 'EMPTY') {
      studentNoChars.push('_');
      confSamples.push(0.5);
    } else if (sel === 'MULTI') {
      studentNoChars.push('?');
      confSamples.push(0.35);
    } else {
      studentNoChars.push(sel);
      confSamples.push(res.low_confidence ? 0.65 : 1.0);
    }
  }
  const studentNo = studentNoChars.join('').replace(/^_+|_+$/g, '').replace(/_/g, '?');

  // 2. Kitapçık (A/B)
  let booklet = 'A';
  const bookletOptions = layoutJson?.booklet?.options || [];
  if (bookletOptions.length > 0) {
    const res = evaluateBubbleGroup(gray, w, h, bookletOptions, 'value');
    drawGroupOverlay(overlayCtx, w, h, bookletOptions, res, 'value');
    if (res.selected !== 'EMPTY' && res.selected !== 'MULTI') {
      booklet = res.selected;
      confSamples.push(res.low_confidence ? 0.7 : 1.0);
    } else {
      confSamples.push(0.5);
    }
  }

  // 3. Dersler ve Sorular
  const resolvedKey = resolveBookletKey(answerKey, booklet);
  const answers = {};
  const lowConfidenceQuestions = [];

  for (const section of layoutJson?.sections || []) {
    const secKey = String(section.key);
    const secName = String(section.name || secKey);
    const secAnswers = {};
    const secKeyMap =
      resolvedKey && typeof resolvedKey[secKey] === 'object' ? resolvedKey[secKey] : {};

    for (const question of section.questions || []) {
      const qNum = parseInt(question.number, 10);
      const qBubbles = question.bubbles || [];
      const res = evaluateBubbleGroup(gray, w, h, qBubbles, 'choice');
      const rawCorrect = secKeyMap[String(qNum)] ?? secKeyMap[qNum];
      const correctChoice = rawCorrect ? String(rawCorrect).trim().toUpperCase() : null;

      drawGroupOverlay(overlayCtx, w, h, qBubbles, res, 'choice', correctChoice);

      const sel = res.selected;
      secAnswers[String(qNum)] = sel;

      if (res.low_confidence) {
        lowConfidenceQuestions.push({
          section_key: secKey,
          section_name: secName,
          question_number: qNum,
          detected: sel,
          scores: res.scores,
          reason: res.reason,
        });
      }

      if (sel === 'MULTI') {
        confSamples.push(0.25);
      } else if (res.low_confidence) {
        confSamples.push(0.55);
      } else {
        confSamples.push(1.0);
      }
    }

    answers[secKey] = secAnswers;
  }

  let confidenceScore = 1.0;
  if (confSamples.length > 0) {
    const avg = confSamples.reduce((a, b) => a + b, 0) / confSamples.length;
    confidenceScore = Math.min(1.0, Math.max(0.0, Math.round(avg * 10000) / 10000));
  }

  return {
    student_no: studentNo,
    booklet,
    answers,
    low_confidence_questions: lowConfidenceQuestions,
    confidence_score: confidenceScore,
    debug_overlay_b64: canvasToJpegDataUrl(overlayCanvas, 0.9),
    warped_image_b64: canvasToJpegDataUrl(cleanCanvas, 0.9),
  };
}

// ============================================================================
// 4. 8x8 GAUSS-JORDAN PERSPEKTİF DÖNÜŞÜMÜ & WARPING
// ============================================================================

export function getPerspectiveTransform(src4, dst4) {
  // src4, dst4: [[x0,y0], [x1,y1], [x2,y2], [x3,y3]]
  // 8x8 doğrusal sistem: A * h = b
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i += 1) {
    const sx = Number(src4[i][0]);
    const sy = Number(src4[i][1]);
    const dx = Number(dst4[i][0]);
    const dy = Number(dst4[i][1]);
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const v = Math.abs(A[row][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = row;
      }
    }
    if (maxVal < 1e-10) {
      return null;
    }
    if (pivotRow !== col) {
      const tmpRow = A[col];
      A[col] = A[pivotRow];
      A[pivotRow] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivotRow];
      b[pivotRow] = tmpB;
    }

    const pivot = A[col][col];
    for (let j = col; j < n; j += 1) {
      A[col][j] /= pivot;
    }
    b[col] /= pivot;

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = A[row][col];
      if (factor === 0) continue;
      for (let j = col; j < n; j += 1) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  return new Float64Array([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1.0]);
}

function invert3x3(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[3], a11 = m[4], a12 = m[5];
  const a20 = m[6], a21 = m[7], a22 = m[8];

  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;

  const det = a00 * b01 + a01 * b11 + a02 * b21;
  if (Math.abs(det) < 1e-12) return null;
  const invDet = 1.0 / det;

  return new Float64Array([
    b01 * invDet,
    (-a22 * a01 + a02 * a21) * invDet,
    (a12 * a01 - a02 * a11) * invDet,
    b11 * invDet,
    (a22 * a00 - a02 * a20) * invDet,
    (-a12 * a00 + a02 * a10) * invDet,
    b21 * invDet,
    (-a21 * a00 + a01 * a20) * invDet,
    (a11 * a00 - a01 * a10) * invDet,
  ]);
}

function warpPerspectiveRegion(
  srcImageData,
  H_srcToDst,
  outW,
  outH,
  yStart = 0,
  yEnd = outH,
  borderMode = 'white'
) {
  const sw = srcImageData.width;
  const sh = srcImageData.height;
  const srcData = srcImageData.data;

  const invH = invert3x3(H_srcToDst);
  if (!invH) return null;

  const regionH = Math.max(1, yEnd - yStart);
  const outCanvas = createCanvas(outW, regionH);
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  const outImg = outCtx.createImageData(outW, regionH);
  const dstData = outImg.data;

  const h0 = invH[0], h1 = invH[1], h2 = invH[2];
  const h3 = invH[3], h4 = invH[4], h5 = invH[5];
  const h6 = invH[6], h7 = invH[7], h8 = invH[8];

  for (let y = yStart; y < yEnd; y += 1) {
    const dy = y - yStart;
    const rowOff = dy * outW * 4;
    const baseSx = h1 * y + h2;
    const baseSy = h4 * y + h5;
    const baseW = h7 * y + h8;

    for (let x = 0; x < outW; x += 1) {
      const denom = h6 * x + baseW;
      const idx = rowOff + (x << 2);
      if (Math.abs(denom) < 1e-8) {
        dstData[idx] = 255;
        dstData[idx + 1] = 255;
        dstData[idx + 2] = 255;
        dstData[idx + 3] = 255;
        continue;
      }
      const invD = 1.0 / denom;
      let sx = (h0 * x + baseSx) * invD;
      let sy = (h3 * x + baseSy) * invD;

      if (sx < 0 || sx >= sw - 1 || sy < 0 || sy >= sh - 1) {
        if (borderMode === 'replicate') {
          sx = Math.min(sw - 1.001, Math.max(0, sx));
          sy = Math.min(sh - 1.001, Math.max(0, sy));
        } else {
          dstData[idx] = 255;
          dstData[idx + 1] = 255;
          dstData[idx + 2] = 255;
          dstData[idx + 3] = 255;
          continue;
        }
      }

      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0;
      const y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const ifx = 1.0 - fx;
      const ify = 1.0 - fy;

      const w00 = ifx * ify;
      const w10 = fx * ify;
      const w01 = ifx * fy;
      const w11 = fx * fy;

      const p00 = (y0 * sw + x0) << 2;
      const p10 = (y0 * sw + x1) << 2;
      const p01 = (y1 * sw + x0) << 2;
      const p11 = (y1 * sw + x1) << 2;

      dstData[idx] = (srcData[p00] * w00 + srcData[p10] * w10 + srcData[p01] * w01 + srcData[p11] * w11) | 0;
      dstData[idx + 1] =
        (srcData[p00 + 1] * w00 + srcData[p10 + 1] * w10 + srcData[p01 + 1] * w01 + srcData[p11 + 1] * w11) | 0;
      dstData[idx + 2] =
        (srcData[p00 + 2] * w00 + srcData[p10 + 2] * w10 + srcData[p01 + 2] * w01 + srcData[p11 + 2] * w11) | 0;
      dstData[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

export function warpByMarkers(srcCanvas, corners4, targetCornersNorm, width = 1000, height = 1414) {
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  const srcImg = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
  const dst4 = targetCornersNorm.map((c) => [Number(c[0]) * width, Number(c[1]) * height]);
  const H = getPerspectiveTransform(corners4, dst4);
  if (!H) {
    return resizeCanvas(srcCanvas, width, height);
  }
  return warpPerspectiveRegion(srcImg, H, width, height, 0, height, 'white') || resizeCanvas(srcCanvas, width, height);
}

export function warpBySixMarkers(srcCanvas, pts6, targetSixNorm, width = 1000, height = 1414) {
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  const srcImg = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
  const dst6 = targetSixNorm.map((p) => [Number(p[0]) * width, Number(p[1]) * height]);

  // Üst yarı: TL(0), TR(1), MR(3), ML(2)
  const srcTop = [pts6[0], pts6[1], pts6[3], pts6[2]];
  const dstTop = [dst6[0], dst6[1], dst6[3], dst6[2]];
  const hTop = getPerspectiveTransform(srcTop, dstTop);

  // Alt yarı: ML(2), MR(3), BR(4), BL(5)
  const srcBot = [pts6[2], pts6[3], pts6[4], pts6[5]];
  const dstBot = [dst6[2], dst6[3], dst6[4], dst6[5]];
  const hBot = getPerspectiveTransform(srcBot, dstBot);

  if (!hTop || !hBot) {
    return warpByMarkers(
      srcCanvas,
      [pts6[0], pts6[1], pts6[4], pts6[5]],
      [targetSixNorm[0], targetSixNorm[1], targetSixNorm[4], targetSixNorm[5]],
      width,
      height
    );
  }

  const midY = Math.max(1, Math.min(height - 1, Math.round((dst6[2][1] + dst6[3][1]) * 0.5)));
  const topCanvas = warpPerspectiveRegion(srcImg, hTop, width, height, 0, midY, 'white');
  const botCanvas = warpPerspectiveRegion(srcImg, hBot, width, height, midY, height, 'white');

  const outCanvas = createCanvas(width, height);
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (topCanvas) outCtx.drawImage(topCanvas, 0, 0);
  if (botCanvas) outCtx.drawImage(botCanvas, 0, midY);
  return outCanvas;
}

// ============================================================================
// 5. INTEGRAL IMAGE ADAPTIVE THRESHOLD & KONSANTRİK KARE TESPİTİ
// ============================================================================

function buildIntegralImage(gray, w, h) {
  const stride = w + 1;
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let rowSum = 0;
    const srcOff = y * w;
    const dstOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < w; x += 1) {
      rowSum += gray[srcOff + x];
      integral[dstOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }
  return integral;
}

function adaptiveThresholdInv(gray, integral, w, h, blockSize, cVal) {
  const half = Math.max(2, blockSize >> 1);
  const stride = w + 1;
  const bin = new Uint8Array(w * h);

  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(h - 1, y + half);
    const iy0 = y0 * stride;
    const iy1 = (y1 + 1) * stride;
    const rowOff = y * w;

    for (let x = 0; x < w; x += 1) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(w - 1, x + half);
      const cnt = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[iy1 + x1 + 1] -
        integral[iy0 + x1 + 1] -
        integral[iy1 + x0] +
        integral[iy0 + x0];
      const mean = sum / cnt;
      bin[rowOff + x] = gray[rowOff + x] < mean - cVal ? 1 : 0;
    }
  }
  return bin;
}

function findConcentricMarkerCandidates(bin, w, h) {
  const len = w * h;
  const imgArea = len;
  const minOuterArea = Math.max(60, imgArea * 0.00008);
  const maxOuterArea = imgArea * 0.05;

  const labels = new Int32Array(len);
  const queue = new Int32Array(Math.min(len, 65536));
  const candidates = [];
  let labelId = 0;

  for (let start = 0; start < len; start += 1) {
    if (bin[start] !== 1 || labels[start] !== 0) continue;

    labelId += 1;
    let head = 0;
    let tail = 0;
    const overflow = [];

    labels[start] = labelId;
    queue[tail++] = start;

    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;

    while (head < tail || overflow.length > 0) {
      const idx = head < tail ? queue[head++] : overflow.pop();
      const y = (idx / w) | 0;
      const x = idx - y * w;

      area += 1;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      // 8-komşuluk veya 4-komşuluk (4-komşuluk çerçeveyi temiz korur)
      if (x > 0) {
        const n = idx - 1;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
      if (x + 1 < w) {
        const n = idx + 1;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
      if (y > 0) {
        const n = idx - w;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
      if (y + 1 < h) {
        const n = idx + w;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
    }

    if (area < minOuterArea || area > maxOuterArea) continue;

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 10 || bh < 10) continue;

    const aspect = Math.max(bw, bh) / Math.min(bw, bh);
    if (aspect > 1.75) continue;

    const boxArea = bw * bh;
    const fillRatio = area / boxArea;
    // İçi boş kare halka doluluk oranı ~0.35 - 0.85 arasıdır
    if (fillRatio < 0.25 || fillRatio > 0.86) continue;

    const oCx = sumX / area;
    const oCy = sumY / area;
    const halfW = bw * 0.5;
    const halfH = bh * 0.5;

    // Konsantrik 3 halkalı (siyah-beyaz-siyah) hedef doğrulaması
    let outerDark = 0;
    let outerTot = 0;
    let midWhite = 0;
    let midTot = 0;
    let innerDark = 0;
    let innerTot = 0;
    let innerSumX = 0;
    let innerSumY = 0;

    for (let y = minY; y <= maxY; y += 1) {
      const ny = Math.abs(y - oCy) / Math.max(1, halfH);
      const rowOff = y * w;
      for (let x = minX; x <= maxX; x += 1) {
        const nx = Math.abs(x - oCx) / Math.max(1, halfW);
        const rNorm = nx > ny ? nx : ny; // Chebyshev kare uzaklığı [0..1]
        const val = bin[rowOff + x];

        if (rNorm >= 0.7) {
          outerTot += 1;
          if (val === 1) outerDark += 1;
        } else if (rNorm >= 0.36 && rNorm <= 0.62) {
          midTot += 1;
          if (val === 0) midWhite += 1;
        } else if (rNorm <= 0.28) {
          innerTot += 1;
          if (val === 1) {
            innerDark += 1;
            innerSumX += x;
            innerSumY += y;
          }
        }
      }
    }

    const outerRatio = outerDark / Math.max(1, outerTot);
    const midRatio = midWhite / Math.max(1, midTot);
    const innerRatio = innerDark / Math.max(1, innerTot);

    if (outerRatio < 0.52 || midRatio < 0.52) continue;

    const side = Math.sqrt(boxArea);
    if (innerRatio >= 0.45 && innerDark >= 4) {
      const iCx = innerSumX / innerDark;
      const iCy = innerSumY / innerDark;
      const dist = Math.hypot(iCx - oCx, iCy - oCy);
      if (dist <= 0.25 * side) {
        const cx = (oCx + iCx) * 0.5;
        const cy = (oCy + iCy) * 0.5;
        const score =
          10.0 - 5.0 * (dist / Math.max(1, side)) - 0.5 * (aspect - 1.0) + (outerRatio + midRatio + innerRatio);
        candidates.push({ cx, cy, score, depth: 3 });
      }
    } else if (outerRatio >= 0.62 && midRatio >= 0.65) {
      const score = 4.0 - 0.5 * (aspect - 1.0) + outerRatio + midRatio;
      candidates.push({ cx: oCx, cy: oCy, score, depth: 2 });
    }
  }

  return candidates;
}

const DEFAULT_CORNERS_NORM = [
  [0.025, 0.025],
  [0.975, 0.025],
  [0.975, 0.975],
  [0.025, 0.975],
];

const DEFAULT_SIX_MARKERS_NORM = [
  [0.025, 0.025],
  [0.975, 0.025],
  [0.025, 0.5],
  [0.975, 0.5],
  [0.975, 0.975],
  [0.025, 0.975],
];

function detectMarkersOnCanvas(srcCanvas, needSix = false) {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const maxDim = Math.max(sw, sh);
  const detScale = maxDim > 1200 ? 1200.0 / maxDim : 1.0;
  const dw = Math.max(64, Math.round(sw * detScale));
  const dh = Math.max(64, Math.round(sh * detScale));

  const detCanvas = detScale < 1.0 ? resizeCanvas(srcCanvas, dw, dh) : srcCanvas;
  const detCtx = detCanvas.getContext('2d', { willReadFrequently: true });
  const detImg = detCtx.getImageData(0, 0, dw, dh);
  const gray = extractLuminance(detImg);
  const integral = buildIntegralImage(gray, dw, dh);

  const minD = Math.min(dw, dh);
  const passes = [
    [Math.max(15, Math.floor(minD / 26) | 1), 7],
    [Math.max(11, Math.floor(minD / 42) | 1), 5],
    [Math.max(21, Math.floor(minD / 16) | 1), 10],
  ];

  const halfW = dw * 0.5;
  const halfH = dh * 0.5;
  const cornerTargets = [
    [0.0, 0.0],
    [1.0, 0.0],
    [1.0, 1.0],
    [0.0, 1.0],
  ];

  let corners = null;
  let sixPts = null;

  for (const [blockSize, cVal] of passes) {
    const bin = adaptiveThresholdInv(gray, integral, dw, dh, blockSize, cVal);
    const cands = findConcentricMarkerCandidates(bin, dw, dh);
    if (cands.length === 0) continue;

    const quads = [[], [], [], []];
    for (const c of cands) {
      if (c.cx < halfW && c.cy < halfH) quads[0].push(c);
      else if (c.cx >= halfW && c.cy < halfH) quads[1].push(c);
      else if (c.cx >= halfW && c.cy >= halfH) quads[2].push(c);
      else quads[3].push(c);
    }

    if (quads.every((q) => q.length > 0)) {
      const selectedDet = quads.map((q, qIdx) => {
        const [tx, ty] = cornerTargets[qIdx];
        let best = q[0];
        let bestMetric = -Infinity;
        for (const item of q) {
          const metric =
            item.depth * 100.0 +
            item.score -
            3.5 * (Math.abs(item.cx / dw - tx) + Math.abs(item.cy / dh - ty));
          if (metric > bestMetric) {
            bestMetric = metric;
            best = item;
          }
        }
        return best;
      });

      corners = selectedDet.map((b) => [b.cx / detScale, b.cy / detScale]);

      if (needSix) {
        const [tl, tr, br, bl] = selectedDet;
        const midL = [(tl.cx + bl.cx) * 0.5, (tl.cy + bl.cy) * 0.5];
        const midR = [(tr.cx + br.cx) * 0.5, (tr.cy + br.cy) * 0.5];
        const leftLen = Math.hypot(bl.cx - tl.cx, bl.cy - tl.cy);
        const rightLen = Math.hypot(br.cx - tr.cx, br.cy - tr.cy);
        const tolL = Math.max(18.0, 0.16 * leftLen);
        const tolR = Math.max(18.0, 0.16 * rightLen);

        let bestML = null;
        let bestMLMetric = -Infinity;
        let bestMR = null;
        let bestMRMetric = -Infinity;

        for (const c of cands) {
          const dl = Math.hypot(c.cx - midL[0], c.cy - midL[1]);
          if (dl <= tolL) {
            const m = c.depth * 100.0 + c.score - 0.05 * dl;
            if (m > bestMLMetric) {
              bestMLMetric = m;
              bestML = c;
            }
          }
          const dr = Math.hypot(c.cx - midR[0], c.cy - midR[1]);
          if (dr <= tolR) {
            const m = c.depth * 100.0 + c.score - 0.05 * dr;
            if (m > bestMRMetric) {
              bestMRMetric = m;
              bestMR = c;
            }
          }
        }

        if (bestML && bestMR) {
          sixPts = [
            corners[0],
            corners[1],
            [bestML.cx / detScale, bestML.cy / detScale],
            [bestMR.cx / detScale, bestMR.cy / detScale],
            corners[2],
            corners[3],
          ];
        }
      }

      return { corners, sixPts, gray, detW: dw, detH: dh };
    }
  }

  return { corners: null, sixPts: null, gray, detW: dw, detH: dh };
}

function checkFrameQuality(gray, w, h, corners, detScaleW = 1.0, detScaleH = 1.0) {
  // Laplacian varyansı ile netlik (blur) ölçümü
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y += 2) {
    const off = y * w;
    for (let x = 1; x < w - 1; x += 2) {
      const idx = off + x;
      const lap =
        gray[idx - w] + gray[idx + w] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }
  const meanLap = sum / Math.max(1, count);
  const blurScore = Math.max(0, sumSq / Math.max(1, count) - meanLap * meanLap);

  const origW = w / detScaleW;
  const origH = h / detScaleH;
  const imgArea = Math.max(1, origW * origH);

  const [tl, tr, br, bl] = corners;
  const quadArea =
    0.5 *
    Math.abs(
      tl[0] * tr[1] -
        tr[0] * tl[1] +
        tr[0] * br[1] -
        br[0] * tr[1] +
        br[0] * bl[1] -
        bl[0] * br[1] +
        bl[0] * tl[1] -
        tl[0] * bl[1]
    );
  const areaRatio = quadArea / imgArea;

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const topLen = dist(tr, tl);
  const botLen = dist(br, bl);
  const leftLen = dist(bl, tl);
  const rightLen = dist(br, tr);
  const diag1 = dist(br, tl);
  const diag2 = dist(bl, tr);

  const hRatio = Math.min(topLen, botLen) / Math.max(topLen, botLen, 1e-5);
  const vRatio = Math.min(leftLen, rightLen) / Math.max(leftLen, rightLen, 1e-5);
  const diagRatio = Math.min(diag1, diag2) / Math.max(diag1, diag2, 1e-5);

  const skewOk = hRatio >= 0.7 && vRatio >= 0.7 && diagRatio >= 0.75 && areaRatio >= 0.2;

  return {
    blur_score: Math.round(blurScore * 100) / 100,
    area_ratio: Math.round(areaRatio * 10000) / 10000,
    skew_ok: skewOk,
    is_blurry: blurScore < 45.0,
    too_small: areaRatio < 0.25,
  };
}

export async function scanTemplateFrame(fileOrBlob, layoutJson, answerKey = null) {
  let loaded;
  try {
    loaded = await loadImageToCanvas(fileOrBlob);
  } catch {
    return {
      ok: false,
      message: 'Görsel çözümlenemedi. Lütfen geçerli bir görüntü gönderin.',
      quality: {},
      detected_student_no: '',
      student_no: '',
      booklet: 'A',
      answers: {},
      low_confidence_questions: [],
      confidence_score: 0.0,
      debug_overlay_b64: null,
      warped_image_b64: null,
    };
  }

  const { canvas, width: srcW, height: srcH } = loaded;
  const rawSix = layoutJson?.markers?.points;
  const targetSix =
    Array.isArray(rawSix) && rawSix.length === 6
      ? rawSix.map((p) => [Number(p[0]), Number(p[1])])
      : null;

  const det = detectMarkersOnCanvas(canvas, targetSix !== null);
  if (!det.corners) {
    return {
      ok: false,
      message:
        'Formun 4 köşe işaretçisi tespit edilemedi. Formu düz tutun ve tüm köşeleri kadraja alın.',
      quality: {},
      detected_student_no: '',
      student_no: '',
      booklet: 'A',
      answers: {},
      low_confidence_questions: [],
      confidence_score: 0.0,
      debug_overlay_b64: null,
      warped_image_b64: null,
    };
  }

  const quality = checkFrameQuality(
    det.gray,
    det.detW,
    det.detH,
    det.corners,
    det.detW / srcW,
    det.detH / srcH
  );

  const pageW = parseInt(layoutJson?.page_size?.width_px || 1000, 10);
  const pageH = parseInt(layoutJson?.page_size?.height_px || 1414, 10);

  let warpedCanvas;
  if (det.sixPts && targetSix) {
    warpedCanvas = warpBySixMarkers(canvas, det.sixPts, targetSix, pageW, pageH);
    quality.alignment_points = 6;
  } else {
    const rawCorners = layoutJson?.markers?.corners;
    const targetCorners =
      Array.isArray(rawCorners) && rawCorners.length === 4
        ? rawCorners.map((c) => [Number(c[0]), Number(c[1])])
        : DEFAULT_CORNERS_NORM;
    warpedCanvas = warpByMarkers(canvas, det.corners, targetCorners, pageW, pageH);
    quality.alignment_points = 4;
  }

  const readRes = readLayout(warpedCanvas, layoutJson, answerKey);

  let message = 'Okuma tamamlandı';
  if (quality.is_blurry) {
    message = 'Okuma tamamlandı (görüntü hafif bulanık, sonuçları kontrol edin)';
  } else if (!quality.skew_ok) {
    message = 'Okuma tamamlandı (perspektif eğikliği yüksek, sonuçları kontrol edin)';
  }

  return {
    ok: true,
    message,
    quality,
    detected_student_no: readRes.student_no,
    ...readRes,
  };
}

// ============================================================================
// 6. HAZIR OPTİK KALİBRASYON, OTOMATİK GRİD TESPİTİ & SNAP
// ============================================================================

function orderQuadPoints(pts4) {
  let tl = pts4[0], tr = pts4[0], br = pts4[0], bl = pts4[0];
  let minS = Infinity, maxS = -Infinity, minD = Infinity, maxD = -Infinity;
  for (const p of pts4) {
    const s = p[0] + p[1];
    const d = p[1] - p[0];
    if (s < minS) { minS = s; tl = p; }
    if (s > maxS) { maxS = s; br = p; }
    if (d < minD) { minD = d; tr = p; }
    if (d > maxD) { maxD = d; bl = p; }
  }
  return [tl, tr, br, bl];
}

function pointInQuad(px, py, quad) {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    if (Math.abs(cross) > 1e-6) {
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
  }
  return sign !== 0;
}

function detectDocumentQuadOnGray(gray, w, h) {
  // Dış kağıt sınırı tespiti (kağıt ile masa arka planı kontrastına göre)
  const gx = new Int16Array(w * h);
  const gy = new Int16Array(w * h);
  const edge = new Uint8Array(w * h);

  for (let y = 1; y < h - 1; y += 1) {
    const off = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = off + x;
      const dx =
        gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1] -
        (gray[i - w - 1] + 2 * gray[i - 1] + gray[i + w - 1]);
      const dy =
        gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1] -
        (gray[i - w - 1] + 2 * gray[i - w] + gray[i - w + 1]);
      gx[i] = dx;
      gy[i] = dy;
      const mag = Math.abs(dx) + Math.abs(dy);
      if (mag > 120) edge[i] = 1;
    }
  }

  // Parlak kağıt bileşeni tespiti (Otsu benzeri eşik ile kağıt maskesi)
  const hist = new Int32Array(256);
  for (let i = 0; i < w * h; i += 2) hist[gray[i]] += 1;
  let total = 0;
  for (let v = 0; v < 256; v += 1) total += hist[v];

  let sumAll = 0;
  for (let v = 0; v < 256; v += 1) sumAll += v * hist[v];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let otsu = 140;
  for (let t = 40; t < 230; t += 1) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const vBetween = wB * wF * (mB - mF) * (mB - mF);
    if (vBetween > maxVar) {
      maxVar = vBetween;
      otsu = t;
    }
  }

  // Eğer resmin kenar piksellerinin çoğu parlaksa kağıt arka plandan ayrışmıyor demektir
  let borderBright = 0;
  let borderCnt = 0;
  for (let x = 0; x < w; x += 4) {
    if (gray[x] >= 205) borderBright += 1;
    if (gray[(h - 1) * w + x] >= 205) borderBright += 1;
    borderCnt += 2;
  }
  for (let y = 0; y < h; y += 4) {
    if (gray[y * w] >= 205) borderBright += 1;
    if (gray[y * w + (w - 1)] >= 205) borderBright += 1;
    borderCnt += 2;
  }
  if (borderBright / Math.max(1, borderCnt) > 0.72) {
    return null;
  }

  // En büyük parlak bağlı bileşenin 4 uç köşesini (TL, TR, BR, BL) çıkar
  const paperThresh = Math.max(95, Math.min(195, otsu));
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let bestArea = 0;
  let bestQuad = null;

  for (let start = 0; start < w * h; start += 4) {
    if (gray[start] < paperThresh || visited[start]) continue;
    let head = 0;
    let tail = 0;
    visited[start] = 1;
    queue[tail++] = start;

    let area = 0;
    let tlPt = [w, h], trPt = [0, h], brPt = [0, 0], blPt = [w, 0];
    let minS = Infinity, maxS = -Infinity, minD = Infinity, maxD = -Infinity;

    while (head < tail) {
      const idx = queue[head++];
      const y = (idx / w) | 0;
      const x = idx - y * w;
      area += 1;

      const s = x + y;
      const d = y - x;
      if (s < minS) { minS = s; tlPt = [x, y]; }
      if (s > maxS) { maxS = s; brPt = [x, y]; }
      if (d < minD) { minD = d; trPt = [x, y]; }
      if (d > maxD) { maxD = d; blPt = [x, y]; }

      if (x > 0) {
        const n = idx - 1;
        if (!visited[n] && gray[n] >= paperThresh) { visited[n] = 1; queue[tail++] = n; }
      }
      if (x + 1 < w) {
        const n = idx + 1;
        if (!visited[n] && gray[n] >= paperThresh) { visited[n] = 1; queue[tail++] = n; }
      }
      if (y > 0) {
        const n = idx - w;
        if (!visited[n] && gray[n] >= paperThresh) { visited[n] = 1; queue[tail++] = n; }
      }
      if (y + 1 < h) {
        const n = idx + w;
        if (!visited[n] && gray[n] >= paperThresh) { visited[n] = 1; queue[tail++] = n; }
      }
    }

    if (area > bestArea && area >= 0.22 * w * h) {
      bestArea = area;
      bestQuad = [tlPt, trPt, brPt, blPt];
    }
  }

  if (!bestQuad) return null;

  // Kağıt dikdörtgenini doğrula
  const [tl, tr, br, bl] = bestQuad;
  const quadArea =
    0.5 *
    Math.abs(
      tl[0] * tr[1] - tr[0] * tl[1] +
      tr[0] * br[1] - br[0] * tr[1] +
      br[0] * bl[1] - bl[0] * br[1] +
      bl[0] * tl[1] - tl[0] * bl[1]
    );
  if (quadArea < 0.22 * w * h) return null;
  // Eğer iç doluluk oranı dörtgene uymuyorsa (çok girintili ise) reddet
  if (bestArea / Math.max(1, quadArea) < 0.78) return null;

  return bestQuad;
}

function detectDocumentAndWarp(srcCanvas, targetW, targetH) {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const detScale = Math.max(sw, sh) > 480 ? 480.0 / Math.max(sw, sh) : 1.0;
  const dw = Math.max(64, Math.round(sw * detScale));
  const dh = Math.max(64, Math.round(sh * detScale));

  const smallCanvas = detScale < 1.0 ? resizeCanvas(srcCanvas, dw, dh) : srcCanvas;
  const smallCtx = smallCanvas.getContext('2d', { willReadFrequently: true });
  const smallImg = smallCtx.getImageData(0, 0, dw, dh);
  const gray = extractLuminance(smallImg);

  const quadDet = detectDocumentQuadOnGray(gray, dw, dh);
  if (quadDet) {
    const srcQuad = orderQuadPoints(
      quadDet.map((p) => [p[0] / detScale, p[1] / detScale])
    );
    const dstQuad = [
      [0, 0],
      [targetW, 0],
      [targetW, targetH],
      [0, targetH],
    ];
    const H = getPerspectiveTransform(srcQuad, dstQuad);
    if (H) {
      const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
      const srcImg = srcCtx.getImageData(0, 0, sw, sh);
      const warped = warpPerspectiveRegion(srcImg, H, targetW, targetH, 0, targetH, 'replicate');
      if (warped) {
        return { canvas: warped, docDetected: true };
      }
    }
  }

  return { canvas: resizeCanvas(srcCanvas, targetW, targetH), docDetected: false };
}

function detectBubbleContoursFromGray(gridGray, w, h, minArea, maxArea, minCircularity = 0.52) {
  const normGray = normalizeIllumination(gridGray, w, h);
  const integral = buildIntegralImage(normGray, w, h);
  const blockSize = Math.max(15, Math.floor(Math.min(w, h) / 36) | 1);
  const bin = adaptiveThresholdInv(normGray, integral, w, h, blockSize, 8);

  const len = w * h;
  const labels = new Int32Array(len);
  const queue = new Int32Array(Math.min(len, 65536));
  const rawBubbles = [];
  let labelId = 0;

  for (let start = 0; start < len; start += 1) {
    if (bin[start] !== 1 || labels[start] !== 0) continue;

    labelId += 1;
    let head = 0;
    let tail = 0;
    const overflow = [];
    labels[start] = labelId;
    queue[tail++] = start;

    let area = 0;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    let sumX = 0, sumY = 0;

    while (head < tail || overflow.length > 0) {
      const idx = head < tail ? queue[head++] : overflow.pop();
      const y = (idx / w) | 0;
      const x = idx - y * w;
      area += 1;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0) {
        const n = idx - 1;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
      if (x + 1 < w) {
        const n = idx + 1;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
      if (y > 0) {
        const n = idx - w;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
      if (y + 1 < h) {
        const n = idx + w;
        if (bin[n] === 1 && labels[n] === 0) {
          labels[n] = labelId;
          if (tail < queue.length) queue[tail++] = n;
          else overflow.push(n);
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 6 || bh < 6) continue;
    const boxArea = bw * bh;
    if (boxArea < minArea || boxArea > maxArea * 1.45) continue;

    const aspect = bw / bh;
    if (aspect < 0.65 || aspect > 1.5) continue;

    // İçi boş halka bileşenlerde kutu doluluğu:
    // Katı kare: ~0.95 (reddet), daire halka: ~0.25-0.78, dolu daire: ~0.72-0.84
    const boxFill = area / boxArea;
    if (boxFill > 0.87 || boxFill < 0.16) continue;

    const cx = minX + bw * 0.5;
    const cy = minY + bh * 0.5;
    const diam = (bw + bh) * 0.5;
    const r = diam * 0.5;

    // Dairesel halka doğrulaması: halka çemberi üzerinde koyuluk vs köşe boşlukları
    let ringHits = 0;
    let ringTotal = 0;
    const angles = 12;
    for (let a = 0; a < angles; a += 1) {
      const ang = (a * Math.PI * 2) / angles;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      let hit = false;
      for (const rf of [0.82, 0.95, 1.08]) {
        const px = Math.round(cx + cosA * r * rf);
        const py = Math.round(cy + sinA * r * rf);
        if (px >= 0 && px < w && py >= 0 && py < h && bin[py * w + px] === 1) {
          hit = true;
          break;
        }
      }
      if (hit) ringHits += 1;
      ringTotal += 1;
    }

    const ringScore = ringHits / ringTotal;
    if (ringScore < minCircularity) continue;

    // Köşe pikselleri boş olmalı (kare ile daireyi ayırır)
    const corners = [
      [minX + 1, minY + 1],
      [maxX - 1, minY + 1],
      [minX + 1, maxY - 1],
      [maxX - 1, maxY - 1],
    ];
    let cornerDark = 0;
    for (const [kx, ky] of corners) {
      if (bin[ky * w + kx] === 1) cornerDark += 1;
    }
    if (cornerDark >= 3 && boxFill > 0.72) continue;

    // Kütle merkezi ile bbox merkezi birbirine yakın olmalı (simetri)
    const centX = sumX / area;
    const centY = sumY / area;
    if (Math.hypot(centX - cx, centY - cy) > 0.25 * diam) continue;

    rawBubbles.push({ cx, cy, diam, boxArea });
  }

  // Eş merkezli iç/dış halkaları tekilleştir (büyük olanı koru)
  rawBubbles.sort((a, b) => b.boxArea - a.boxArea);
  const bubbles = [];
  for (const b of rawBubbles) {
    const dup = bubbles.some(
      (ex) => Math.hypot(b.cx - ex.cx, b.cy - ex.cy) < 0.55 * Math.max(b.diam, ex.diam)
    );
    if (!dup) bubbles.push(b);
  }
  return bubbles;
}

function countAxisClusters(values, tolerance) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  let clusters = 1;
  let anchor = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] - anchor > tolerance) {
      clusters += 1;
    }
    anchor = sorted[i];
  }
  return clusters;
}

function medianOf(arr) {
  if (arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) * 0.5;
}

export function autoDetectBubbleGrid(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, w, h);
  const gridGray = extractGridDetectionGray(imgData);

  const imgArea = w * h;
  const minArea = Math.max(45.0, imgArea * 0.00004);
  const maxArea = imgArea * 0.0025;
  let bubbles = detectBubbleContoursFromGray(gridGray, w, h, minArea, maxArea, 0.58);
  if (bubbles.length < 4) return [];

  let medianD = medianOf(bubbles.map((b) => b.diam));
  bubbles = bubbles.filter((b) => b.diam >= 0.68 * medianD && b.diam <= 1.5 * medianD);
  if (bubbles.length < 4) return [];

  medianD = medianOf(bubbles.map((b) => b.diam));
  const rowTol = 0.65 * medianD;
  const colTol = 0.65 * medianD;
  const maxDx = 2.55 * medianD;
  const maxDy = 2.65 * medianD;

  const n = bubbles.length;
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i += 1) {
    const bi = bubbles[i];
    for (let j = i + 1; j < n; j += 1) {
      const bj = bubbles[j];
      const dx = Math.abs(bi.cx - bj.cx);
      const dy = Math.abs(bi.cy - bj.cy);
      const sameRow = dy <= rowTol && dx >= 0.5 * medianD && dx <= maxDx;
      const sameCol = dx <= colTol && dy >= 0.5 * medianD && dy <= maxDy;
      if (sameRow || sameCol) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  const visited = new Uint8Array(n);
  const blocks = [];

  for (let start = 0; start < n; start += 1) {
    if (visited[start]) continue;
    const comp = [];
    const queue = [start];
    visited[start] = 1;
    let qHead = 0;
    while (qHead < queue.length) {
      const u = queue[qHead++];
      comp.push(u);
      for (const v of adj[u]) {
        if (!visited[v]) {
          visited[v] = 1;
          queue.push(v);
        }
      }
    }
    if (comp.length < 4) continue;

    const xs = comp.map((k) => bubbles[k].cx);
    const ys = comp.map((k) => bubbles[k].cy);
    const ds = comp.map((k) => bubbles[k].diam);

    const rows = countAxisClusters(ys, rowTol);
    const cols = countAxisClusters(xs, colTol);
    if (rows < 2 || cols < 2) continue;

    const pad = 0.65 * medianOf(ds);
    const x0 = Math.max(0.0, Math.min(...xs) - pad);
    const y0 = Math.max(0.0, Math.min(...ys) - pad);
    const x1 = Math.min(w, Math.max(...xs) + pad);
    const y1 = Math.min(h, Math.max(...ys) + pad);

    blocks.push({
      x: Math.round((x0 / w) * 10000) / 10000,
      y: Math.round((y0 / h) * 10000) / 10000,
      w: Math.round(((x1 - x0) / w) * 10000) / 10000,
      h: Math.round(((y1 - y0) / h) * 10000) / 10000,
      rows,
      cols,
    });
  }

  blocks.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
  return blocks;
}

export async function saveCalibrationReference(fileOrBlob) {
  const { canvas: srcCanvas, width: srcW, height: srcH } = await loadImageToCanvas(fileOrBlob);
  const ratio = srcW / Math.max(1, srcH);

  let width;
  let height;
  if (srcW > srcH) {
    width = 1414;
    height = Math.max(400, Math.round(1414.0 * (srcH / srcW)));
  } else if (ratio >= 0.65 && ratio <= 0.78) {
    width = 1000;
    height = 1414;
  } else {
    height = 1414;
    width = Math.max(400, Math.round(1414.0 * ratio));
  }

  const { canvas: warped, docDetected } = detectDocumentAndWarp(srcCanvas, width, height);
  const detectedGrids = autoDetectBubbleGrid(warped);
  const previewB64 = canvasToJpegDataUrl(warped, 0.9);

  return {
    ok: true,
    width: warped.width,
    height: warped.height,
    doc_detected: docDetected,
    preview_b64: previewB64,
    detected_grids: detectedGrids,
  };
}

function collectBlockBubbleRefs(blockLayout) {
  const refs = [];
  if (Array.isArray(blockLayout?.questions)) {
    for (const q of blockLayout.questions) {
      if (q && Array.isArray(q.bubbles)) {
        for (const b of q.bubbles) {
          if (b && typeof b === 'object') refs.push(b);
        }
      }
    }
  }
  if (Array.isArray(blockLayout?.columns)) {
    for (const col of blockLayout.columns) {
      if (Array.isArray(col)) {
        for (const b of col) {
          if (b && typeof b === 'object') refs.push(b);
        }
      }
    }
  }
  if (Array.isArray(blockLayout?.options)) {
    for (const b of blockLayout.options) {
      if (b && typeof b === 'object') refs.push(b);
    }
  }
  if (refs.length === 0 && Array.isArray(blockLayout?.sections)) {
    for (const sec of blockLayout.sections) {
      if (sec && Array.isArray(sec.questions)) {
        for (const q of sec.questions) {
          if (q && Array.isArray(q.bubbles)) {
            for (const b of q.bubbles) {
              if (b && typeof b === 'object') refs.push(b);
            }
          }
        }
      }
    }
  }
  return refs;
}

function buildRingTemplate(rInt) {
  const pad = Math.round(1.55 * rInt) + 1;
  const kDim = 2 * pad + 1;
  const tmpl = new Float32Array(kDim * kDim);
  const ringBand = new Uint8Array(kDim * kDim);
  const tol = Math.max(1.0, 0.25 * rInt);

  let sum = 0;
  for (let y = 0; y < kDim; y += 1) {
    const dy = y - pad;
    for (let x = 0; x < kDim; x += 1) {
      const dx = x - pad;
      const dist = Math.hypot(dx, dy);
      const idx = y * kDim + x;
      if (Math.abs(dist - rInt) <= tol) {
        tmpl[idx] = 1.0;
        ringBand[idx] = 1;
      } else if (dist >= 1.3 * rInt && dist <= 1.6 * rInt) {
        tmpl[idx] = -0.5;
      }
      sum += tmpl[idx];
    }
  }

  const mean = sum / (kDim * kDim);
  let normSq = 0;
  for (let i = 0; i < tmpl.length; i += 1) {
    tmpl[i] -= mean;
    normSq += tmpl[i] * tmpl[i];
  }
  return { tmpl, ringBand, pad, kDim, tmplNorm: Math.sqrt(Math.max(1e-6, normSq)) };
}

function matchRingAtWindow(invGray, w, h, cx, cy, searchRad, maxAccept, ringInfo) {
  const { tmpl, ringBand, pad, kDim, tmplNorm } = ringInfo;
  const srInt = Math.ceil(searchRad);
  const cxRound = Math.round(cx);
  const cyRound = Math.round(cy);

  const minPx = Math.max(pad, cxRound - srInt);
  const maxPx = Math.min(w - pad - 1, cxRound + srInt);
  const minPy = Math.max(pad, cyRound - srInt);
  const maxPy = Math.min(h - pad - 1, cyRound + srInt);

  if (maxPx < minPx || maxPy < minPy) return null;

  let bestCorr = -1;
  let bestPx = cx;
  let bestPy = cy;
  const nPix = kDim * kDim;

  for (let py = minPy; py <= maxPy; py += 1) {
    for (let px = minPx; px <= maxPx; px += 1) {
      if (Math.hypot(px - cx, py - cy) > maxAccept) continue;
      let pSum = 0;
      let pSq = 0;
      let dot = 0;

      const x0 = px - pad;
      const y0 = py - pad;
      for (let ky = 0; ky < kDim; ky += 1) {
        const rowOff = (y0 + ky) * w + x0;
        const kOff = ky * kDim;
        for (let kx = 0; kx < kDim; kx += 1) {
          const pv = invGray[rowOff + kx];
          pSum += pv;
          pSq += pv * pv;
          dot += pv * tmpl[kOff + kx];
        }
      }
      const pMean = pSum / nPix;
      const pVar = Math.max(1e-6, pSq - nPix * pMean * pMean);
      const corr = dot / (Math.sqrt(pVar) * tmplNorm);
      if (corr > bestCorr) {
        bestCorr = corr;
        bestPx = px;
        bestPy = py;
      }
    }
  }

  if (bestCorr < 0.35 || Math.hypot(bestPx - cx, bestPy - cy) > maxAccept) {
    return null;
  }

  // Halka çizgisi üzerinde gerçek mürekkep olduğunu doğrula
  const rx0 = bestPx - pad;
  const ry0 = bestPy - pad;
  let ringSum = 0;
  let ringCnt = 0;
  for (let ky = 0; ky < kDim; ky += 1) {
    const rowOff = (ry0 + ky) * w + rx0;
    const kOff = ky * kDim;
    for (let kx = 0; kx < kDim; kx += 1) {
      if (ringBand[kOff + kx]) {
        ringSum += invGray[rowOff + kx];
        ringCnt += 1;
      }
    }
  }
  if (ringSum / Math.max(1, ringCnt) < 15.0) {
    return null;
  }

  return [bestPx - cx, bestPy - cy];
}

export async function snapGridToBubbles(refDataUrl, blockLayout) {
  const updatedBlock = JSON.parse(JSON.stringify(blockLayout || {}));
  let loaded;
  try {
    loaded = await loadImageToCanvas(refDataUrl);
  } catch {
    return {
      ok: false,
      message: 'Kalibrasyon referans görseli yüklenemedi.',
      block_layout: updatedBlock,
      snapped_count: 0,
      avg_shift_px: 0.0,
    };
  }

  const bubbleRefs = collectBlockBubbleRefs(updatedBlock);
  if (bubbleRefs.length === 0) {
    return { ok: true, block_layout: updatedBlock, snapped_count: 0, avg_shift_px: 0.0 };
  }

  const { width: w, height: h, imageData } = loaded;
  const scaleR = Math.min(w, h);
  const gridGray = extractGridDetectionGray(imageData);
  const normGray = normalizeIllumination(gridGray, w, h);
  const invGray = new Float32Array(w * h);
  for (let i = 0; i < invGray.length; i += 1) {
    invGray[i] = 255.0 - normGray[i];
  }

  const radiiPx = bubbleRefs.map((b) => Math.max(3.0, Number(b.r) * scaleR));
  const medR = medianOf(radiiPx);
  const minArea = Math.max(16.0, Math.PI * (0.45 * medR) ** 2);
  const maxArea = Math.max(100.0, Math.PI * (2.2 * medR) ** 2);
  const contours = detectBubbleContoursFromGray(gridGray, w, h, minArea, maxArea, 0.5);

  const ringCache = new Map();
  const candidates = [];

  for (let idx = 0; idx < bubbleRefs.length; idx += 1) {
    const b = bubbleRefs[idx];
    const rPx = radiiPx[idx];
    const cx = Number(b.x) * w;
    const cy = Number(b.y) * h;
    const searchRad = Math.max(8.0, 1.2 * rPx);
    const maxAccept = 1.2 * rPx < 8.0 ? Math.max(8.0, 1.3 * rPx) : 1.3 * rPx;

    let bestCnt = null;
    for (const c of contours) {
      if (c.diam < 0.55 * (2.0 * rPx) || c.diam > 1.65 * (2.0 * rPx)) continue;
      const dist = Math.hypot(c.cx - cx, c.cy - cy);
      if (dist <= searchRad && (!bestCnt || dist < bestCnt.dist)) {
        bestCnt = { cx: c.cx, cy: c.cy, dist };
      }
    }

    if (bestCnt && bestCnt.dist <= maxAccept) {
      candidates.push([bestCnt.cx - cx, bestCnt.cy - cy]);
      continue;
    }

    const rInt = Math.max(4, Math.round(rPx));
    if (!ringCache.has(rInt)) {
      ringCache.set(rInt, buildRingTemplate(rInt));
    }
    const ringShift = matchRingAtWindow(
      invGray,
      w,
      h,
      cx,
      cy,
      searchRad,
      maxAccept,
      ringCache.get(rInt)
    );
    candidates.push(ringShift);
  }

  const validShifts = candidates.filter((c) => c !== null);
  if (validShifts.length === 0) {
    return { ok: true, block_layout: updatedBlock, snapped_count: 0, avg_shift_px: 0.0 };
  }

  const medDx = medianOf(validShifts.map((s) => s[0]));
  const medDy = medianOf(validShifts.map((s) => s[1]));
  const medDist = Math.hypot(medDx, medDy);
  const allowMedianFallback = validShifts.length >= Math.max(2, Math.floor(bubbleRefs.length / 4));

  let snappedCount = 0;
  let totalShift = 0.0;

  for (let idx = 0; idx < bubbleRefs.length; idx += 1) {
    const b = bubbleRefs[idx];
    const rPx = radiiPx[idx];
    const cand = candidates[idx];
    const maxAccept = 1.2 * rPx < 8.0 ? Math.max(8.0, 1.3 * rPx) : 1.3 * rPx;
    const consistTol = Math.max(4.5, 0.75 * rPx);

    let useShift = null;
    if (cand && Math.hypot(cand[0] - medDx, cand[1] - medDy) <= consistTol) {
      useShift = cand;
    } else if (allowMedianFallback && medDist <= maxAccept) {
      useShift = [medDx, medDy];
    }

    if (!useShift) continue;

    const nx = Math.min(1.0, Math.max(0.0, (Number(b.x) * w + useShift[0]) / w));
    const ny = Math.min(1.0, Math.max(0.0, (Number(b.y) * h + useShift[1]) / h));
    b.x = Math.round(nx * 100000) / 100000;
    b.y = Math.round(ny * 100000) / 100000;
    totalShift += Math.hypot(useShift[0], useShift[1]);
    snappedCount += 1;
  }

  const avgShift = snappedCount > 0 ? Math.round((totalShift / snappedCount) * 100) / 100 : 0.0;
  return {
    ok: true,
    block_layout: updatedBlock,
    snapped_count: snappedCount,
    avg_shift_px: avgShift,
  };
}

export async function testReadReferenceImage(refDataUrl, layoutJson, answerKey = null) {
  let loaded;
  try {
    loaded = await loadImageToCanvas(refDataUrl);
  } catch {
    return {
      ok: false,
      message: 'Kalibrasyon referans görseli yüklenemedi.',
      detected_student_no: '',
      student_no: '',
      booklet: 'A',
      answers: {},
      low_confidence_questions: [],
      confidence_score: 0.0,
      debug_overlay_b64: null,
      warped_image_b64: null,
    };
  }

  const readRes = readLayout(loaded.canvas, layoutJson, answerKey);
  return {
    ok: true,
    message: 'Test okuma tamamlandı',
    detected_student_no: readRes.student_no,
    ...readRes,
  };
}

// ============================================================================
// 7. GENEL FORM HİZALAMA (HARRIS KÖŞE + ÇOKLU NCC + RANSAC HOMOGRAFİ)
// ============================================================================

function detectGridHarrisKeypoints(normGray, w, h) {
  // Shi-Tomasi / Harris köşe tepkisi + 8x10 uzamsal ızgarada tepe noktaları
  const cornerScore = new Float32Array(w * h);
  const ixArr = new Int16Array(w * h);
  const iyArr = new Int16Array(w * h);

  for (let y = 1; y < h - 1; y += 1) {
    const off = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = off + x;
      ixArr[i] = normGray[i + 1] - normGray[i - 1];
      iyArr[i] = normGray[i + w] - normGray[i - w];
    }
  }

  const margin = 12;
  for (let y = margin; y < h - margin; y += 2) {
    const off = y * w;
    for (let x = margin; x < w - margin; x += 2) {
      let sxx = 0, syy = 0, sxy = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        const rOff = (y + dy) * w;
        for (let dx = -2; dx <= 2; dx += 1) {
          const idx = rOff + x + dx;
          const gx = ixArr[idx];
          const gy = iyArr[idx];
          sxx += gx * gx;
          syy += gy * gy;
          sxy += gx * gy;
        }
      }
      const det = sxx * syy - sxy * sxy;
      const tr = sxx + syy;
      const r = det - 0.04 * tr * tr;
      if (r > 25000) {
        cornerScore[off + x] = r;
      }
    }
  }

  const cols = 8;
  const rows = 10;
  const cellW = w / cols;
  const cellH = h / rows;
  const kps = [];

  for (let gy = 0; gy < rows; gy += 1) {
    const y0 = Math.max(margin, Math.floor(gy * cellH));
    const y1 = Math.min(h - margin, Math.floor((gy + 1) * cellH));
    for (let gx = 0; gx < cols; gx += 1) {
      const x0 = Math.max(margin, Math.floor(gx * cellW));
      const x1 = Math.min(w - margin, Math.floor((gx + 1) * cellW));

      const cellPts = [];
      for (let y = y0; y < y1; y += 2) {
        const off = y * w;
        for (let x = x0; x < x1; x += 2) {
          const s = cornerScore[off + x];
          if (s > 0) cellPts.push({ x, y, s });
        }
      }
      cellPts.sort((a, b) => b.s - a.s);

      let kept = 0;
      const chosen = [];
      for (const p of cellPts) {
        if (chosen.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 10)) continue;
        chosen.push(p);
        kps.push(p);
        kept += 1;
        if (kept >= 4) break;
      }
    }
  }

  return kps;
}

function extractPatchDescriptors(normGray, w, h, kps) {
  // 9x9 alt-örneklenmiş normalize yama vektörü (adım=2 => 17x17 fiziksel alan)
  const dim = 81;
  const halfSpan = 8;
  const validKps = [];
  const descs = [];

  for (const kp of kps) {
    if (
      kp.x < halfSpan + 1 ||
      kp.x >= w - halfSpan - 1 ||
      kp.y < halfSpan + 1 ||
      kp.y >= h - halfSpan - 1
    ) {
      continue;
    }
    const vec = new Float32Array(dim);
    let sum = 0;
    let k = 0;
    for (let dy = -halfSpan; dy <= halfSpan; dy += 2) {
      const rowOff = (kp.y + dy) * w;
      for (let dx = -halfSpan; dx <= halfSpan; dx += 2) {
        const v = normGray[rowOff + kp.x + dx];
        vec[k++] = v;
        sum += v;
      }
    }
    const mean = sum / dim;
    let sq = 0;
    for (let i = 0; i < dim; i += 1) {
      vec[i] -= mean;
      sq += vec[i] * vec[i];
    }
    if (sq < 400) continue; // Düşük dokulu yamaları atla
    const invNorm = 1.0 / Math.sqrt(sq);
    for (let i = 0; i < dim; i += 1) vec[i] *= invNorm;

    validKps.push(kp);
    descs.push(vec);
  }

  return { kps: validKps, descs };
}

function matchDescriptors(tgtDesc, refDesc) {
  const matches = [];
  const tCount = tgtDesc.descs.length;
  const rCount = refDesc.descs.length;
  if (tCount < 8 || rCount < 8) return matches;

  for (let i = 0; i < tCount; i += 1) {
    const td = tgtDesc.descs[i];
    let bestSim = -1;
    let secondSim = -1;
    let bestIdx = -1;

    for (let j = 0; j < rCount; j += 1) {
      const rd = refDesc.descs[j];
      let dot = 0;
      for (let k = 0; k < 81; k += 1) {
        dot += td[k] * rd[k];
      }
      if (dot > bestSim) {
        secondSim = bestSim;
        bestSim = dot;
        bestIdx = j;
      } else if (dot > secondSim) {
        secondSim = dot;
      }
    }

    if (bestIdx >= 0 && bestSim >= 0.58) {
      const dist1 = 1.0 - bestSim;
      const dist2 = 1.0 - secondSim;
      if (dist1 < 0.82 * dist2 || bestSim >= 0.85) {
        matches.push({
          sx: tgtDesc.kps[i].x,
          sy: tgtDesc.kps[i].y,
          dx: refDesc.kps[bestIdx].x,
          dy: refDesc.kps[bestIdx].y,
          sim: bestSim,
        });
      }
    }
  }
  return matches;
}

function validateHomography(H, srcW, srcH, refW, refH, inlierDstPts) {
  if (!H) return false;
  // Span kontrolü: tek bir küçük noktada toplanmamış olmalı
  const xs = inlierDstPts.map((p) => p[0]).sort((a, b) => a - b);
  const ys = inlierDstPts.map((p) => p[1]).sort((a, b) => a - b);
  const p5 = Math.floor(0.05 * xs.length);
  const p95 = Math.min(xs.length - 1, Math.floor(0.95 * xs.length));
  const spanX = xs[p95] - xs[p5];
  const spanY = ys[p95] - ys[p5];
  if (spanX < 0.25 * refW || spanY < 0.25 * refH) return false;

  // Yönelim ve ölçek determinantı kontrolü
  const det2x2 = H[0] * H[4] - H[1] * H[3];
  if (det2x2 <= 0.05 || det2x2 > 20.0) return false;

  // Kaynak köşelerin dönüşümde konveks dörtgen kalması
  const corners = [
    [0, 0],
    [srcW, 0],
    [srcW, srcH],
    [0, srcH],
  ].map(([x, y]) => {
    const w = H[6] * x + H[7] * y + H[8];
    if (Math.abs(w) < 1e-6) return null;
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  });
  if (corners.some((c) => c === null)) return false;

  // Konvekslik (tüm çapraz çarpımlar aynı işaretli)
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const c = corners[(i + 2) % 4];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) < 1e-3) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function ransacHomography(matches, srcW, srcH, refW, refH, threshPx = 6.0, maxIters = 400) {
  const n = matches.length;
  if (n < 8) return { H: null, inliers: [] };

  // Deterministik LCG rastgele üreteci (tekrarlanabilirlik için)
  let seed = 133742;
  const randInt = (limit) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed % limit;
  };

  let bestH = null;
  let bestInliers = [];
  const t2 = threshPx * threshPx;

  for (let iter = 0; iter < maxIters; iter += 1) {
    const idxs = [];
    let guard = 0;
    while (idxs.length < 4 && guard < 32) {
      guard += 1;
      const r = randInt(n);
      if (!idxs.includes(r)) idxs.push(r);
    }
    if (idxs.length < 4) continue;

    const s4 = idxs.map((i) => [matches[i].sx, matches[i].sy]);
    const d4 = idxs.map((i) => [matches[i].dx, matches[i].dy]);
    const H = getPerspectiveTransform(s4, d4);
    if (!H) continue;

    const inliers = [];
    for (let i = 0; i < n; i += 1) {
      const m = matches[i];
      const w = H[6] * m.sx + H[7] * m.sy + H[8];
      if (Math.abs(w) < 1e-6) continue;
      const px = (H[0] * m.sx + H[1] * m.sy + H[2]) / w;
      const py = (H[3] * m.sx + H[4] * m.sy + H[5]) / w;
      const err2 = (px - m.dx) * (px - m.dx) + (py - m.dy) * (py - m.dy);
      if (err2 <= t2) {
        inliers.push(m);
      }
    }

    if (inliers.length > bestInliers.length && inliers.length >= 8) {
      const dstPts = inliers.map((m) => [m.dx, m.dy]);
      if (validateHomography(H, srcW, srcH, refW, refH, dstPts)) {
        bestH = H;
        bestInliers = inliers;
      }
    }
  }

  // En iyi 4 köşeye en yakın inlier noktalarıyla homografiyi rafine et
  if (bestH && bestInliers.length >= 12) {
    const quadTargets = [
      [0, 0],
      [refW, 0],
      [refW, refH],
      [0, refH],
    ];
    const extreme4 = quadTargets.map(([tx, ty]) => {
      let bestM = bestInliers[0];
      let bestDist = Infinity;
      for (const m of bestInliers) {
        const d = Math.hypot(m.dx - tx, m.dy - ty);
        if (d < bestDist) {
          bestDist = d;
          bestM = m;
        }
      }
      return bestM;
    });

    const unique = new Set(extreme4);
    if (unique.size === 4) {
      const refinedH = getPerspectiveTransform(
        extreme4.map((m) => [m.sx, m.sy]),
        extreme4.map((m) => [m.dx, m.dy])
      );
      if (refinedH) {
        const refInliers = [];
        for (const m of matches) {
          const w = refinedH[6] * m.sx + refinedH[7] * m.sy + refinedH[8];
          if (Math.abs(w) < 1e-6) continue;
          const px = (refinedH[0] * m.sx + refinedH[1] * m.sy + refinedH[2]) / w;
          const py = (refinedH[3] * m.sx + refinedH[4] * m.sy + refinedH[5]) / w;
          if ((px - m.dx) ** 2 + (py - m.dy) ** 2 <= t2) {
            refInliers.push(m);
          }
        }
        if (
          refInliers.length >= bestInliers.length &&
          validateHomography(refinedH, srcW, srcH, refW, refH, refInliers.map((m) => [m.dx, m.dy]))
        ) {
          bestH = refinedH;
          bestInliers = refInliers;
        }
      }
    }
  }

  return { H: bestH, inliers: bestInliers };
}

function multiRegionNccMatches(tgtGray, refGray, w, h) {
  // Referans ve ön-hizalanmış hedef üzerinde 4x6 alt-bölge NCC şablon eşlemesi
  const cols = 4;
  const rows = 6;
  const halfPatch = 11; // 23x23 yama
  const searchRad = Math.max(20, Math.round(Math.min(w, h) * 0.08));
  const matches = [];

  for (let r = 0; r < rows; r += 1) {
    const cy = Math.round(((r + 0.7) / (rows + 0.4)) * h);
    if (cy - halfPatch - searchRad < 0 || cy + halfPatch + searchRad >= h) continue;

    for (let c = 0; c < cols; c += 1) {
      const cx = Math.round(((c + 0.7) / (cols + 0.4)) * w);
      if (cx - halfPatch - searchRad < 0 || cx + halfPatch + searchRad >= w) continue;

      // Referans yamayı çıkar
      const pDim = 2 * halfPatch + 1;
      const refPatch = new Float32Array(pDim * pDim);
      let rSum = 0;
      let k = 0;
      for (let dy = -halfPatch; dy <= halfPatch; dy += 1) {
        const off = (cy + dy) * w + (cx - halfPatch);
        for (let dx = 0; dx < pDim; dx += 1) {
          const val = refGray[off + dx];
          refPatch[k++] = val;
          rSum += val;
        }
      }
      const nPix = pDim * pDim;
      const rMean = rSum / nPix;
      let rSq = 0;
      for (let i = 0; i < nPix; i += 1) {
        refPatch[i] -= rMean;
        rSq += refPatch[i] * refPatch[i];
      }
      if (rSq < 1500) continue; // Boş beyaz alanı atla
      const rNorm = Math.sqrt(rSq);

      // Kaba + ince arama (2px adım sonra 1px rafine)
      let bestNcc = -1;
      let bestX = cx;
      let bestY = cy;

      for (let sy = cy - searchRad; sy <= cy + searchRad; sy += 2) {
        for (let sx = cx - searchRad; sx <= cx + searchRad; sx += 2) {
          let tSum = 0;
          let tSq = 0;
          let dot = 0;
          for (let ky = -halfPatch; ky <= halfPatch; ky += 1) {
            const tOff = (sy + ky) * w + (sx - halfPatch);
            const kOff = (ky + halfPatch) * pDim;
            for (let kx = 0; kx < pDim; kx += 1) {
              const tv = tgtGray[tOff + kx];
              tSum += tv;
              tSq += tv * tv;
              dot += tv * refPatch[kOff + kx];
            }
          }
          const tVar = Math.max(1e-6, tSq - (tSum * tSum) / nPix);
          const ncc = dot / (Math.sqrt(tVar) * rNorm);
          if (ncc > bestNcc) {
            bestNcc = ncc;
            bestX = sx;
            bestY = sy;
          }
        }
      }

      // 1px ince arama
      const cBestX = bestX;
      const cBestY = bestY;
      for (let sy = cBestY - 1; sy <= cBestY + 1; sy += 1) {
        for (let sx = cBestX - 1; sx <= cBestX + 1; sx += 1) {
          let tSum = 0;
          let tSq = 0;
          let dot = 0;
          for (let ky = -halfPatch; ky <= halfPatch; ky += 1) {
            const tOff = (sy + ky) * w + (sx - halfPatch);
            const kOff = (ky + halfPatch) * pDim;
            for (let kx = 0; kx < pDim; kx += 1) {
              const tv = tgtGray[tOff + kx];
              tSum += tv;
              tSq += tv * tv;
              dot += tv * refPatch[kOff + kx];
            }
          }
          const tVar = Math.max(1e-6, tSq - (tSum * tSum) / nPix);
          const ncc = dot / (Math.sqrt(tVar) * rNorm);
          if (ncc > bestNcc) {
            bestNcc = ncc;
            bestX = sx;
            bestY = sy;
          }
        }
      }

      if (bestNcc >= 0.55) {
        matches.push({ sx: bestX, sy: bestY, dx: cx, dy: cy, sim: bestNcc });
      }
    }
  }
  return matches;
}

function alignSingleOrientation(targetCanvas, refWorkCanvas, refDesc, refWorkGray, refW, refH) {
  const workW = refWorkCanvas.width;
  const workH = refWorkCanvas.height;
  const refScaleX = refW / workW;
  const refScaleY = refH / workH;

  // Aşama 1: Harris köşe anahtar noktaları + yama tanımlayıcıları + RANSAC Homografi
  const tScale = Math.max(targetCanvas.width, targetCanvas.height) > 640
    ? 640.0 / Math.max(targetCanvas.width, targetCanvas.height)
    : 1.0;
  const tw = Math.max(64, Math.round(targetCanvas.width * tScale));
  const th = Math.max(64, Math.round(targetCanvas.height * tScale));
  const tgtWork = tScale < 1.0 ? resizeCanvas(targetCanvas, tw, th) : targetCanvas;
  const tgtCtx = tgtWork.getContext('2d', { willReadFrequently: true });
  const tgtGray = normalizeIllumination(
    extractLuminance(tgtCtx.getImageData(0, 0, tw, th)),
    tw,
    th
  );

  const tgtKps = detectGridHarrisKeypoints(tgtGray, tw, th);
  const tgtDesc = extractPatchDescriptors(tgtGray, tw, th, tgtKps);
  const matches = matchDescriptors(tgtDesc, refDesc);

  if (matches.length >= 12) {
    const { H, inliers } = ransacHomography(matches, tw, th, workW, workH, 6.0, 400);
    if (H && inliers.length >= 12) {
      // H matrisini tam çözünürlüğe ölçekle: Dst_full = S_ref * H * S_tgt^-1
      const origMatches = inliers.map((m) => ({
        sx: m.sx / tScale,
        sy: m.sy / tScale,
        dx: m.dx * refScaleX,
        dy: m.dy * refScaleY,
      }));
      const fullRes = ransacHomography(
        origMatches,
        targetCanvas.width,
        targetCanvas.height,
        refW,
        refH,
        10.0,
        120
      );
      if (fullRes.H && fullRes.inliers.length >= 12) {
        const srcCtx = targetCanvas.getContext('2d', { willReadFrequently: true });
        const srcImg = srcCtx.getImageData(0, 0, targetCanvas.width, targetCanvas.height);
        const aligned = warpPerspectiveRegion(
          srcImg,
          fullRes.H,
          refW,
          refH,
          0,
          refH,
          'white'
        );
        if (aligned) {
          return {
            aligned,
            inliers: fullRes.inliers.length,
            goodMatches: matches.length,
            method: 'harris_ransac',
          };
        }
      }
    }
  }

  // Aşama 2: Dış kağıt dörtgeni ön-hizalama + Çoklu alt-bölge NCC + RANSAC Homografi
  const { canvas: preWarped, docDetected } = detectDocumentAndWarp(targetCanvas, workW, workH);
  const preCtx = preWarped.getContext('2d', { willReadFrequently: true });
  const preGray = normalizeIllumination(
    extractLuminance(preCtx.getImageData(0, 0, workW, workH)),
    workW,
    workH
  );

  const nccMatches = multiRegionNccMatches(preGray, refWorkGray, workW, workH);
  if (nccMatches.length >= 10) {
    const { H: nccH, inliers: nccInliers } = ransacHomography(
      nccMatches,
      workW,
      workH,
      workW,
      workH,
      6.0,
      250
    );
    if (nccH && nccInliers.length >= 10) {
      const fullPre = docDetected
        ? detectDocumentAndWarp(targetCanvas, refW, refH).canvas
        : resizeCanvas(targetCanvas, refW, refH);
      const scaledMatches = nccInliers.map((m) => ({
        sx: m.sx * refScaleX,
        sy: m.sy * refScaleY,
        dx: m.dx * refScaleX,
        dy: m.dy * refScaleY,
      }));
      const { H: fullH } = ransacHomography(scaledMatches, refW, refH, refW, refH, 10.0, 80);
      if (fullH) {
        const fullCtx = fullPre.getContext('2d', { willReadFrequently: true });
        const fullImg = fullCtx.getImageData(0, 0, refW, refH);
        const aligned = warpPerspectiveRegion(fullImg, fullH, refW, refH, 0, refH, 'white');
        if (aligned) {
          return {
            aligned,
            inliers: nccInliers.length,
            goodMatches: nccMatches.length,
            method: docDetected ? 'doc_ncc_ransac' : 'grid_ncc_ransac',
          };
        }
      }
    }
  }

  return { aligned: null, inliers: 0, goodMatches: matches.length };
}

export async function readGenericForm(fileOrBlob, refDataUrl, layoutJson, answerKey = null) {
  let tgtLoaded;
  try {
    tgtLoaded = await loadImageToCanvas(fileOrBlob);
  } catch {
    return {
      ok: false,
      message: 'Görsel çözümlenemedi. Lütfen geçerli bir görüntü gönderin.',
      quality: {},
      detected_student_no: '',
      student_no: '',
      booklet: 'A',
      answers: {},
      low_confidence_questions: [],
      confidence_score: 0.0,
      debug_overlay_b64: null,
      warped_image_b64: null,
    };
  }

  let refLoaded;
  try {
    refLoaded = await loadImageToCanvas(refDataUrl);
  } catch {
    return {
      ok: false,
      message: 'Kalibrasyon referans görseli yüklenemedi.',
      quality: {},
      detected_student_no: '',
      student_no: '',
      booklet: 'A',
      answers: {},
      low_confidence_questions: [],
      confidence_score: 0.0,
      debug_overlay_b64: null,
      warped_image_b64: null,
    };
  }

  const refCanvas = refLoaded.canvas;
  const refW = refCanvas.width;
  const refH = refCanvas.height;

  const rScale = Math.max(refW, refH) > 640 ? 640.0 / Math.max(refW, refH) : 1.0;
  const rw = Math.max(64, Math.round(refW * rScale));
  const rh = Math.max(64, Math.round(refH * rScale));
  const refWork = rScale < 1.0 ? resizeCanvas(refCanvas, rw, rh) : refCanvas;
  const refWorkCtx = refWork.getContext('2d', { willReadFrequently: true });
  const refWorkGray = normalizeIllumination(
    extractLuminance(refWorkCtx.getImageData(0, 0, rw, rh)),
    rw,
    rh
  );
  const refKps = detectGridHarrisKeypoints(refWorkGray, rw, rh);
  const refDesc = extractPatchDescriptors(refWorkGray, rw, rh, refKps);

  if (refDesc.kps.length < 8) {
    return {
      ok: false,
      message: 'Referans görüntüde yeterli özellik noktası bulunamadı.',
      quality: { ok: false, inliers: 0, good_matches: 0, rotation: 0 },
      detected_student_no: '',
      student_no: '',
      booklet: 'A',
      answers: {},
      low_confidence_questions: [],
      confidence_score: 0.0,
      debug_overlay_b64: null,
      warped_image_b64: null,
    };
  }

  // 0° önce dene
  const res0 = alignSingleOrientation(
    tgtLoaded.canvas,
    refWork,
    refDesc,
    refWorkGray,
    refW,
    refH
  );
  if (res0.aligned && res0.inliers >= 12) {
    const readRes = readLayout(res0.aligned, layoutJson, answerKey);
    return {
      ok: true,
      message: 'Okuma tamamlandı',
      quality: {
        ok: true,
        inliers: res0.inliers,
        good_matches: res0.goodMatches,
        rotation: 0,
        method: res0.method,
      },
      detected_student_no: readRes.student_no,
      ...readRes,
    };
  }

  // Gerekirse 90°, 180°, 270° döndürerek dene
  let best = { ...res0, rotation: 0 };
  for (const angle of [90, 180, 270]) {
    const rotated = rotateCanvas(tgtLoaded.canvas, angle);
    const resR = alignSingleOrientation(rotated, refWork, refDesc, refWorkGray, refW, refH);
    if (resR.aligned && resR.inliers > best.inliers) {
      best = { ...resR, rotation: angle };
    }
  }

  if (best.aligned && best.inliers >= 10) {
    const readRes = readLayout(best.aligned, layoutJson, answerKey);
    return {
      ok: true,
      message: 'Okuma tamamlandı',
      quality: {
        ok: true,
        inliers: best.inliers,
        good_matches: best.goodMatches,
        rotation: best.rotation,
        method: best.method,
      },
      detected_student_no: readRes.student_no,
      ...readRes,
    };
  }

  return {
    ok: false,
    message: `Form referans şablona hizalanamadı (inlier: ${best.inliers}). Lütfen formun tamamını net ve ışıklı bir ortamda çekin.`,
    quality: {
      ok: false,
      inliers: best.inliers,
      good_matches: best.goodMatches,
      rotation: best.rotation,
    },
    detected_student_no: '',
    student_no: '',
    booklet: 'A',
    answers: {},
    low_confidence_questions: [],
    confidence_score: 0.0,
    debug_overlay_b64: null,
    warped_image_b64: null,
  };
}
