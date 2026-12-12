/**
 * Tarayıcı içinde %100 offline çalışan Optik Form PDF ve LGS Karne PDF Üreticisi.
 * backend/pdf_gen/form_generator.py ve backend/scoring/lgs_calculator.py ile
 * birebir aynı 6-noktalı koordinat sözleşmesini (layout_json) ve A4 1/2/4/6 yerleşimini üretir.
 */

import { drawMarkerCodeOnCanvas } from './qr_mini.js';

export const CORNER_MARKERS_NORM = [
  [0.025, 0.025], // TL
  [0.975, 0.025], // TR
  [0.975, 0.975], // BR
  [0.025, 0.975], // BL
];

export const SIX_MARKERS_NORM = [
  [0.025, 0.025], // TL
  [0.975, 0.025], // TR
  [0.025, 0.500], // ML
  [0.975, 0.500], // MR
  [0.975, 0.975], // BR
  [0.025, 0.975], // BL
];

const A4_W = 595.28;
const A4_H = 841.89;
const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
const PDF_DPI_SCALE = 2.5; // 180 DPI (1488x2105 px) - mobilde hızlı, baskıda keskin

function getJsPdfCtor() {
  const ctor =
    (typeof window !== 'undefined' && (window.jspdf?.jsPDF || window.jsPDF)) ||
    (typeof globalThis !== 'undefined' && (globalThis.jspdf?.jsPDF || globalThis.jsPDF));
  if (!ctor) {
    throw new Error('jsPDF kütüphanesi yüklenemedi. Sayfayı yenileyin veya önbelleği kontrol edin.');
  }
  return ctor;
}

function makeFont(sizePt, bold = false) {
  return `${bold ? '700' : '400'} ${sizePt}px ${FONT_FAMILY}`;
}

function round6(val) {
  return Math.round(val * 1e6) / 1e6;
}

function toNorm(cx, cyTop, radiusPt, formW, formH) {
  return {
    x: round6(cx / formW),
    y: round6(cyTop / formH),
    r: round6(radiusPt / Math.min(formW, formH)),
  };
}

function drawFittedText(ctx, text, x, yBaseline, maxWidth, startSize, bold = false, minSize = 5.8, align = 'left') {
  const str = String(text ?? '');
  let size = startSize;
  ctx.save();
  while (size > minSize) {
    ctx.font = makeFont(size, bold);
    if (ctx.measureText(str).width <= maxWidth) break;
    size -= 0.4;
  }
  ctx.font = makeFont(Math.max(minSize, size), bold);
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(str, x, yBaseline);
  ctx.restore();
}

function drawBubble(ctx, cx, cyTop, radius, label) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cyTop, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = '#1E293B';
  ctx.stroke();

  const labelFontSize = Math.max(5.0, Math.min(6.6, radius * 1.05));
  ctx.fillStyle = '#64748B';
  ctx.font = makeFont(labelFontSize, false);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(label), cx, cyTop + labelFontSize * 0.04);
  ctx.restore();
}

function drawFiducialMarkers(ctx, formW, formH, markerScale = 1.0) {
  const outerSize = 18.0 * markerScale;
  const midSize = 11.0 * markerScale;
  const innerSize = 5.5 * markerScale;

  ctx.save();
  for (const [normX, normY] of SIX_MARKERS_NORM) {
    const cx = normX * formW;
    const cy = normY * formH;

    ctx.fillStyle = '#000000';
    ctx.fillRect(cx - outerSize / 2, cy - outerSize / 2, outerSize, outerSize);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx - midSize / 2, cy - midSize / 2, midSize, midSize);

    ctx.fillStyle = '#000000';
    ctx.fillRect(cx - innerSize / 2, cy - innerSize / 2, innerSize, innerSize);
  }
  ctx.restore();
}

function drawScissorMark(ctx, cx, cy, vertical = true) {
  ctx.save();
  ctx.translate(cx, cy);
  if (!vertical) {
    ctx.rotate(Math.PI / 2);
  }
  ctx.strokeStyle = '#64748B';
  ctx.fillStyle = '#FFFFFF';
  ctx.lineWidth = 0.85;

  // Tutamak halkaları
  ctx.beginPath();
  ctx.arc(-2.4, 3.5, 1.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(2.4, 3.5, 1.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Bıçaklar
  ctx.beginPath();
  ctx.moveTo(-1.6, 2.0);
  ctx.lineTo(2.2, -4.2);
  ctx.moveTo(1.6, 2.0);
  ctx.lineTo(-2.2, -4.2);
  ctx.stroke();
  ctx.restore();
}

function drawCutLines(ctx, pageW, pageH, cols, rows) {
  if (cols <= 1 && rows <= 1) return;

  ctx.save();
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 0.75;
  ctx.setLineDash([4, 3]);

  for (let colIdx = 1; colIdx < cols; colIdx += 1) {
    const x = colIdx * (pageW / cols);
    ctx.beginPath();
    ctx.moveTo(x, 6.0);
    ctx.lineTo(x, pageH - 6.0);
    ctx.stroke();
    ctx.setLineDash([]);
    drawScissorMark(ctx, x, 14.0, true);
    drawScissorMark(ctx, x, pageH - 14.0, true);
    ctx.setLineDash([4, 3]);
  }

  for (let rowIdx = 1; rowIdx < rows; rowIdx += 1) {
    const y = rowIdx * (pageH / rows);
    ctx.beginPath();
    ctx.moveTo(6.0, y);
    ctx.lineTo(pageW - 6.0, y);
    ctx.stroke();
    ctx.setLineDash([]);
    drawScissorMark(ctx, 14.0, y, false);
    drawScissorMark(ctx, pageW - 14.0, y, false);
    ctx.setLineDash([4, 3]);
  }

  ctx.restore();
}

function buildColumnPlan(sections, templateType) {
  const maxChoices = sections.reduce(
    (mx, s) => Math.max(mx, Array.isArray(s.choices) && s.choices.length ? s.choices.length : 4),
    4
  );

  if (templateType === 'lgs_sayisal' && sections.length === 2 && sections.every((s) => s.question_count <= 25)) {
    return [
      2,
      [
        [{ sectionIdx: 0, startQ: 1, endQ: Number(sections[0].question_count) }],
        [{ sectionIdx: 1, startQ: 1, endQ: Number(sections[1].question_count) }],
      ],
    ];
  }

  if (templateType === 'lgs_sozel' && sections.length === 4 && sections.every((s) => s.question_count <= 25)) {
    return [
      3,
      [
        [{ sectionIdx: 0, startQ: 1, endQ: Number(sections[0].question_count) }],
        [
          { sectionIdx: 1, startQ: 1, endQ: Number(sections[1].question_count) },
          { sectionIdx: 2, startQ: 1, endQ: Number(sections[2].question_count) },
        ],
        [{ sectionIdx: 3, startQ: 1, endQ: Number(sections[3].question_count) }],
      ],
    ];
  }

  if (templateType === 'lgs_tam' && sections.length === 6) {
    const counts = sections.map((s) => Number(s.question_count));
    if (
      counts[0] === 20 &&
      counts[1] === 10 &&
      counts[2] === 10 &&
      counts[3] === 10 &&
      counts[4] === 20 &&
      counts[5] === 20
    ) {
      return [
        5,
        [
          [{ sectionIdx: 0, startQ: 1, endQ: 20 }],
          [
            { sectionIdx: 1, startQ: 1, endQ: 10 },
            { sectionIdx: 2, startQ: 1, endQ: 10 },
          ],
          [{ sectionIdx: 3, startQ: 1, endQ: 10 }],
          [{ sectionIdx: 4, startQ: 1, endQ: 20 }],
          [{ sectionIdx: 5, startQ: 1, endQ: 20 }],
        ],
      ];
    }
  }

  const maxCols = maxChoices >= 5 ? 4 : 5;
  const totalQ = sections.reduce((sum, s) => sum + Number(s.question_count || 0), 0);

  if (sections.length <= 3 && sections.every((s) => Number(s.question_count) <= 25)) {
    const numCols = Math.max(2, sections.length);
    if (sections.length === 1 && totalQ <= 20) {
      const mid = Math.floor((totalQ + 1) / 2);
      if (totalQ <= 12) {
        return [1, [[{ sectionIdx: 0, startQ: 1, endQ: totalQ }]]];
      }
      return [
        2,
        [
          [{ sectionIdx: 0, startQ: 1, endQ: mid }],
          [{ sectionIdx: 0, startQ: mid + 1, endQ: totalQ }],
        ],
      ];
    }
    if (sections.length <= numCols) {
      return [
        numCols,
        sections.map((s, i) => [{ sectionIdx: i, startQ: 1, endQ: Number(s.question_count) }]),
      ];
    }
  }

  const estHeadersRows = sections.length * 3;
  const targetRowsPerCol = Math.max(18, Math.floor((totalQ + estHeadersRows + maxCols - 1) / maxCols));
  const maxRowsPerCol = Math.min(30, Math.max(24, targetRowsPerCol));

  const columns = Array.from({ length: maxCols }, () => []);
  const colLoads = new Array(maxCols).fill(0);
  let curCol = 0;

  sections.forEach((sec, idx) => {
    let qStart = 1;
    const qTotal = Number(sec.question_count);
    while (qStart <= qTotal) {
      const remainingQ = qTotal - qStart + 1;
      const headerCost = columns[curCol].length > 0 ? 3 : 2;
      const availRows = maxRowsPerCol - colLoads[curCol] - headerCost;

      if (curCol < maxCols - 1 && columns[curCol].length > 0 && availRows < Math.min(8, remainingQ)) {
        curCol += 1;
        continue;
      }

      const takeQ = curCol < maxCols - 1 ? Math.min(remainingQ, Math.max(1, availRows)) : remainingQ;
      const qEnd = qStart + takeQ - 1;
      columns[curCol].push({ sectionIdx: idx, startQ, endQ: qEnd });
      colLoads[curCol] += takeQ + headerCost;
      qStart = qEnd + 1;

      if (qStart <= qTotal && curCol < maxCols - 1) {
        curCol += 1;
      }
    }
  });

  const nonEmpty = columns.filter((col) => col.length > 0);
  return [Math.max(1, nonEmpty.length), nonEmpty];
}

function drawSingleFormInBox({
  ctx,
  boxX,
  boxYTop,
  boxW,
  boxH,
  templateId,
  title,
  presetConfig,
  schoolName,
  studentNoDigits,
  markerScale = 1.0,
  formsPerPage = 1,
}) {
  const formW = 595.28;
  const formH = Math.max(480.0, formW * (boxH / Math.max(1.0, boxW)));
  const scale = boxW / formW;

  const templateType = String(presetConfig.template_type || 'custom').toLowerCase();
  const sectionsCfg = Array.isArray(presetConfig.sections) ? presetConfig.sections : [];
  const digits = Number(studentNoDigits);
  const isCompact = formH < 720.0 || formsPerPage >= 4;

  ctx.save();
  ctx.translate(boxX, boxYTop);
  ctx.scale(scale, scale);

  // 1) 6 Hizalama İşaretçisi (TL, TR, ML, MR, BR, BL)
  drawFiducialMarkers(ctx, formW, formH, markerScale);

  const contentLeft = 34.0;
  const contentRight = formW - 34.0;
  const contentWidth = contentRight - contentLeft; // 527.28pt
  const contentTopY = 34.0;
  const contentBottomY = formH - 28.0;

  // 2) Kompakt Üst Başlık Bandı + QR-benzeri İşaretçi Kodu
  const qrSize = isCompact ? 28.0 : 36.0;
  const qrX = contentRight - qrSize;
  const qrYTop = contentTopY;
  drawMarkerCodeOnCanvas(ctx, qrX, qrYTop, qrSize, String(templateId));

  ctx.fillStyle = '#475569';
  ctx.font = makeFont(5.0, false);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`ID:${templateId}`, qrX + qrSize / 2, qrYTop + qrSize + 5.5);

  const bannerW = contentWidth - qrSize - 6.0;
  const bannerH = isCompact ? 26.0 : 32.0;
  const bannerYTop = contentTopY;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(contentLeft, bannerYTop, bannerW, bannerH);
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(contentLeft, bannerYTop, bannerW, bannerH);

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(contentLeft, bannerYTop, 4.5, bannerH);

  const totalQuestions = sectionsCfg.reduce((sum, s) => sum + Number(s.question_count || 0), 0);

  ctx.fillStyle = '#0F172A';
  drawFittedText(
    ctx,
    schoolName || 'Genel LGS Sınavı',
    contentLeft + 10.0,
    bannerYTop + bannerH - (isCompact ? 15.0 : 19.0),
    bannerW - 86.0,
    isCompact ? 9.5 : 10.5,
    true,
    6.8,
    'left'
  );

  ctx.fillStyle = '#334155';
  drawFittedText(
    ctx,
    title || 'Optik Cevap Formu',
    contentLeft + 10.0,
    bannerYTop + bannerH - (isCompact ? 5.0 : 7.0),
    bannerW - 86.0,
    isCompact ? 7.5 : 8.2,
    false,
    6.0,
    'left'
  );

  ctx.fillStyle = '#0F172A';
  ctx.font = makeFont(isCompact ? 7.6 : 8.2, true);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('OPTİK CEVAP FORMU', contentLeft + bannerW - 8.0, bannerYTop + bannerH - (isCompact ? 14.5 : 18.5));

  ctx.fillStyle = '#475569';
  ctx.font = makeFont(isCompact ? 6.8 : 7.3, false);
  ctx.fillText(
    `${totalQuestions} Soru • ${sectionsCfg.length} Ders`,
    contentLeft + bannerW - 8.0,
    bannerYTop + bannerH - (isCompact ? 5.0 : 7.0)
  );

  // 3) Kimlik Alanı: Öğrenci Bilgileri + Kitapçık + Öğrenci No Matrisi
  const idTopY = bannerYTop + bannerH + (isCompact ? 8.0 : 10.0);
  const idHeight = isCompact ? 104.0 : 120.0;
  const idBottomY = idTopY + idHeight;

  const snoColPitch = digits <= 8 ? 16.5 : 14.5;
  const snoBoxW = Math.max(164.0, digits * snoColPitch + 26.0);
  const infoGap = 7.0;
  const infoBoxW = contentWidth - infoGap - snoBoxW;

  // Sol Kutu: Öğrenci Bilgileri & Kitapçık
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(contentLeft, idTopY, infoBoxW, idHeight);
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(contentLeft, idTopY, infoBoxW, idHeight);

  const hdrH = isCompact ? 13.5 : 15.0;
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(contentLeft, idTopY, infoBoxW, hdrH);
  ctx.strokeRect(contentLeft, idTopY, infoBoxW, hdrH);

  ctx.fillStyle = '#0F172A';
  ctx.font = makeFont(isCompact ? 7.0 : 7.6, true);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('ÖĞRENCİ BİLGİLERİ VE KİTAPÇIK', contentLeft + 7.0, idTopY + hdrH - 4.0);

  // Ad Soyad & Sınıf satırları
  ctx.fillStyle = '#334155';
  ctx.font = makeFont(isCompact ? 6.8 : 7.2, true);
  const nameY = idTopY + hdrH + (isCompact ? 13.0 : 15.0);
  const clsY = nameY + (isCompact ? 15.0 : 18.0);

  ctx.fillText('AD SOYAD :', contentLeft + 7.0, nameY);
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(contentLeft + 55.0, nameY + 2.0);
  ctx.lineTo(contentLeft + infoBoxW - 8.0, nameY + 2.0);
  ctx.stroke();

  ctx.fillText('SINIF / NO :', contentLeft + 7.0, clsY);
  ctx.beginPath();
  ctx.moveTo(contentLeft + 55.0, clsY + 2.0);
  ctx.lineTo(contentLeft + infoBoxW - 8.0, clsY + 2.0);
  ctx.stroke();

  const midDivY = clsY + (isCompact ? 9.0 : 11.0);
  ctx.strokeStyle = '#CBD5E1';
  ctx.beginPath();
  ctx.moveTo(contentLeft + 5.0, midDivY);
  ctx.lineTo(contentLeft + infoBoxW - 5.0, midDivY);
  ctx.stroke();

  // İşaretleme Kuralları
  ctx.fillStyle = '#334155';
  ctx.font = makeFont(isCompact ? 6.2 : 6.6, true);
  ctx.fillText('İŞARETLEME KURALLARI', contentLeft + 7.0, midDivY + 10.5);

  ctx.fillStyle = '#475569';
  ctx.font = makeFont(isCompact ? 5.7 : 6.1, false);
  const notes = isCompact
    ? ['• Baloncukları taşmadan tam doldurunuz.', '• Birden fazla şık işaretlemeyiniz.']
    : [
        '• Baloncukları kurşun kalemle tam doldurunuz.',
        '• Birden fazla şık işaretlemeyiniz.',
        '• Değişiklikte iz bırakmadan siliniz.',
      ];
  notes.forEach((line, idx) => {
    ctx.fillText(line, contentLeft + 7.0, midDivY + 20.0 + idx * 8.5);
  });

  // Kitapçık Türü alt kutusu
  const bookletBoxW = 88.0;
  const bookletBoxX = contentLeft + infoBoxW - bookletBoxW - 5.0;
  const bookletBoxBottomY = idBottomY - 4.0;
  const bookletBoxH = Math.max(24.0, bookletBoxBottomY - midDivY - 4.0);
  const bookletBoxTopY = bookletBoxBottomY - bookletBoxH;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(bookletBoxX, bookletBoxTopY, bookletBoxW, bookletBoxH);
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = '#64748B';
  ctx.strokeRect(bookletBoxX, bookletBoxTopY, bookletBoxW, bookletBoxH);

  ctx.fillStyle = '#0F172A';
  ctx.font = makeFont(6.8, true);
  ctx.textAlign = 'center';
  ctx.fillText('KİTAPÇIK', bookletBoxX + bookletBoxW / 2, bookletBoxTopY + 10.5);

  const bookletR = isCompact ? 5.8 : 6.4;
  const bookletCyTop = bookletBoxBottomY - Math.max(8.0, (bookletBoxH - 12.0) / 2);
  const bookletOptionsLayout = ['A', 'B'].map((bVal, idx) => {
    const bx = bookletBoxX + bookletBoxW / 2 + (idx === 0 ? -15.0 : 15.0);
    drawBubble(ctx, bx, bookletCyTop, bookletR, bVal);
    const norm = toNorm(bx, bookletCyTop, bookletR, formW, formH);
    return { value: bVal, ...norm };
  });

  // Sağ Kutu: Öğrenci Numarası Matrisi
  const snoBoxX = contentRight - snoBoxW;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(snoBoxX, idTopY, snoBoxW, idHeight);
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(snoBoxX, idTopY, snoBoxW, idHeight);

  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(snoBoxX, idTopY, snoBoxW, hdrH);
  ctx.strokeRect(snoBoxX, idTopY, snoBoxW, hdrH);

  ctx.fillStyle = '#0F172A';
  ctx.font = makeFont(isCompact ? 7.0 : 7.6, true);
  ctx.textAlign = 'center';
  ctx.fillText('ÖĞRENCİ NUMARASI', snoBoxX + snoBoxW / 2, idTopY + hdrH - 4.0);

  const snoGridW = (digits - 1) * snoColPitch;
  const snoFirstX = snoBoxX + (snoBoxW - snoGridW) / 2 + 5.0;
  const snoWriteH = isCompact ? 9.0 : 11.0;
  const snoWriteTopY = idTopY + hdrH + 2.5;
  const snoWriteBottomY = snoWriteTopY + snoWriteH;
  const snoAvailRowsH = idBottomY - 3.0 - snoWriteBottomY;
  const snoRowPitch = Math.max(7.4, Math.min(10.2, snoAvailRowsH / 10.0));
  const snoR = Math.max(3.3, Math.min(4.5, snoRowPitch * 0.44));
  const snoRow0YTop = snoWriteBottomY + snoRowPitch * 0.58;

  // Yazma kutucukları
  const boxCell = Math.min(12.5, snoColPitch - 2.5);
  for (let colIdx = 0; colIdx < digits; colIdx += 1) {
    const cx = snoFirstX + colIdx * snoColPitch;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(cx - boxCell / 2, snoWriteTopY, boxCell, snoWriteH);
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = '#64748B';
    ctx.strokeRect(cx - boxCell / 2, snoWriteTopY, boxCell, snoWriteH);
  }

  // Sol kenar rakam etiketleri (0-9)
  ctx.fillStyle = '#475569';
  ctx.font = makeFont(isCompact ? 5.6 : 6.0, true);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  const labelX = snoFirstX - snoR - 7.5;
  for (let dVal = 0; dVal < 10; dVal += 1) {
    const ryTop = snoRow0YTop + dVal * snoRowPitch;
    ctx.fillText(String(dVal), labelX, ryTop + 1.9);
  }

  const studentNoColumns = [];
  for (let colIdx = 0; colIdx < digits; colIdx += 1) {
    const cx = snoFirstX + colIdx * snoColPitch;
    const colBubbles = [];
    for (let dVal = 0; dVal < 10; dVal += 1) {
      const ryTop = snoRow0YTop + dVal * snoRowPitch;
      drawBubble(ctx, cx, ryTop, snoR, String(dVal));
      const norm = toNorm(cx, ryTop, snoR, formW, formH);
      colBubbles.push({ value: String(dVal), ...norm });
    }
    studentNoColumns.push(colBubbles);
  }

  // 4) Ders Blokları
  const gridTopY = idBottomY + (isCompact ? 7.0 : 9.0);
  const gridAvailH = contentBottomY - gridTopY;

  const [numCols, columnPlan] = buildColumnPlan(sectionsCfg, templateType);
  const colGap = numCols <= 2 ? 12.0 : numCols === 3 ? 9.0 : numCols === 4 ? 7.5 : 6.0;
  const colW = (contentWidth - colGap * (numCols - 1)) / numCols;

  const blockHeaderH = isCompact ? 16.5 : 19.0;
  const choiceHeaderH = isCompact ? 10.5 : 12.0;
  const blockBottomPad = isCompact ? 4.5 : 6.0;
  const interBlockGap = isCompact ? 6.5 : 9.0;

  let maxRowPitch = 28.0;
  for (const colBlocks of columnPlan) {
    const fixedH =
      colBlocks.length * (blockHeaderH + choiceHeaderH + blockBottomPad) +
      Math.max(0, colBlocks.length - 1) * interBlockGap;
    const totalColRows = colBlocks.reduce((acc, blk) => acc + (blk.endQ - blk.startQ + 1), 0);
    if (totalColRows > 0) {
      const availPitch = (gridAvailH - fixedH) / totalColRows;
      maxRowPitch = Math.min(maxRowPitch, availPitch);
    }
  }
  const rowPitch = Math.max(9.5, maxRowPitch);

  const maxChoices = sectionsCfg.reduce(
    (mx, s) => Math.max(mx, Array.isArray(s.choices) && s.choices.length ? s.choices.length : 4),
    4
  );
  const numAreaWInit = numCols >= 4 ? 18.0 : 22.0;
  const availBubblesW = Math.max(48.0, colW - numAreaWInit - 8.0);

  const maxRFromRow = rowPitch * 0.43;
  const maxRFromWidth = availBubblesW / (2.0 + (maxChoices - 1) * 2.55);
  const qRadius = Math.round(Math.max(4.6, Math.min(9.2, maxRFromRow, maxRFromWidth)) * 100) / 100;
  const idealChoicePitch = qRadius * 2.75;
  const maxChoicePitch = (availBubblesW - 2.0 * qRadius) / Math.max(1, maxChoices - 1);
  const choicePitch = Math.round(Math.max(qRadius * 2.35, Math.min(32.0, idealChoicePitch, maxChoicePitch)) * 100) / 100;

  const sectionQuestionsMap = sectionsCfg.map(() => []);

  columnPlan.forEach((colBlocks, colIdx) => {
    const colX = contentLeft + colIdx * (colW + colGap);
    let cursorY = gridTopY;

    colBlocks.forEach((blk, bIdx) => {
      if (bIdx > 0) cursorY += interBlockGap;

      const secIdx = blk.sectionIdx;
      const sec = sectionsCfg[secIdx];
      const choices = Array.isArray(sec.choices) && sec.choices.length ? sec.choices : ['A', 'B', 'C', 'D'];
      const startQ = blk.startQ;
      const endQ = blk.endQ;
      const qRows = endQ - startQ + 1;

      const blockH = blockHeaderH + choiceHeaderH + qRows * rowPitch + blockBottomPad;
      const blockBottomY = cursorY + blockH;

      // Blok dış çerçeve
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(colX, cursorY, colW, blockH);
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = '#334155';
      ctx.strokeRect(colX, cursorY, colW, blockH);

      // Ders başlık kutusu
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(colX, cursorY, colW, blockHeaderH);
      ctx.strokeRect(colX, cursorY, colW, blockHeaderH);

      let secTitle = String(sec.name);
      if (startQ > 1 || endQ < Number(sec.question_count)) {
        secTitle = `${secTitle} (${startQ}-${endQ})`;
      }

      ctx.fillStyle = '#0F172A';
      drawFittedText(
        ctx,
        secTitle,
        colX + colW / 2,
        cursorY + blockHeaderH - 6.0,
        colW - 8.0,
        8.2,
        true,
        5.6,
        'center'
      );

      // Yatay şık konumlandırma
      const numChoices = choices.length;
      const bubblesSpan = (numChoices - 1) * choicePitch + 2 * qRadius;
      const numAreaW = numCols >= 4 ? 18.0 : 21.0;
      const rightMargin = Math.max(4.5, (colW - numAreaW - bubblesSpan) / 2);
      const firstBubbleX = colX + colW - rightMargin - qRadius - (numChoices - 1) * choicePitch;
      const numRightX = firstBubbleX - qRadius - 4.5;

      // Şık başlık satırı
      const chY = cursorY + blockHeaderH + 8.5;
      ctx.fillStyle = '#334155';
      ctx.font = makeFont(6.8, true);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      choices.forEach((ch, cIdx) => {
        const bx = firstBubbleX + cIdx * choicePitch;
        ctx.fillText(String(ch), bx, chY);
      });

      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(colX + 3.0, cursorY + blockHeaderH + choiceHeaderH);
      ctx.lineTo(colX + colW - 3.0, cursorY + blockHeaderH + choiceHeaderH);
      ctx.stroke();

      // Soru satırları
      const firstRowCyTop = cursorY + blockHeaderH + choiceHeaderH + rowPitch * 0.55;
      for (let rIdx = 0; rIdx < qRows; rIdx += 1) {
        const qNum = startQ + rIdx;
        const cyTop = firstRowCyTop + rIdx * rowPitch;

        if (qNum % 5 === 0 && qNum < endQ) {
          const guideY = cyTop + rowPitch * 0.5;
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          ctx.moveTo(colX + 4.0, guideY);
          ctx.lineTo(colX + colW - 4.0, guideY);
          ctx.stroke();
        }

        ctx.fillStyle = '#1E293B';
        ctx.font = makeFont(7.2, true);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(`${qNum}.`, numRightX, cyTop + 2.4);

        const qBubbles = choices.map((ch, cIdx) => {
          const bx = firstBubbleX + cIdx * choicePitch;
          drawBubble(ctx, bx, cyTop, qRadius, ch);
          const norm = toNorm(bx, cyTop, qRadius, formW, formH);
          return { choice: String(ch), ...norm };
        });

        sectionQuestionsMap[secIdx].push({
          number: qNum,
          bubbles: qBubbles,
        });
      }

      cursorY = blockBottomY;
    });
  });

  // Alt bilgi satırı
  ctx.fillStyle = '#64748B';
  ctx.font = makeFont(6.5, false);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(
    'LGS Optik Okuma Sistemi • Köşelerdeki siyah kare işaretçileri karalamayınız ve katlamayınız.',
    contentLeft,
    contentBottomY + 10.0
  );
  ctx.textAlign = 'right';
  ctx.fillText(`Şablon: ${templateId}`, contentRight, contentBottomY + 10.0);

  ctx.restore();

  const sectionsLayout = sectionsCfg.map((sec, secIdx) => {
    const qs = [...sectionQuestionsMap[secIdx]].sort((a, b) => a.number - b.number);
    return {
      key: String(sec.key),
      name: String(sec.name),
      coefficient: Number(sec.coefficient ?? 1.0),
      question_count: Number(sec.question_count),
      choices: Array.isArray(sec.choices) && sec.choices.length ? [...sec.choices] : ['A', 'B', 'C', 'D'],
      questions: qs,
    };
  });

  const validTypes = new Set(['lgs_sozel', 'lgs_sayisal', 'lgs_tam', 'custom', 'generic_calibrated']);
  const validType = validTypes.has(templateType) ? templateType : 'custom';

  return {
    version: 1,
    template_type: validType,
    forms_per_page: formsPerPage,
    page_size: {
      width_px: 1000,
      height_px: Math.round((1000.0 * formH) / formW),
    },
    markers: {
      type: 'six_point_squares',
      corners: CORNER_MARKERS_NORM.map((pt) => [...pt]),
      points: SIX_MARKERS_NORM.map((pt) => [...pt]),
    },
    student_no: {
      digits,
      columns: studentNoColumns,
    },
    booklet: {
      options: bookletOptionsLayout,
    },
    sections: sectionsLayout,
  };
}

/**
 * Offline 6-noktalı optik form A4 PDF Blob ve layout_json üretir.
 * @returns {Promise<{ pdfBlob: Blob, layoutJson: Object }>}
 */
export async function generateOpticalFormPdfAndLayout(params = {}) {
  const templateId = params.templateId ?? params.template_id ?? '1';
  const title = params.title ?? 'Optik Cevap Formu';
  const presetConfig = params.presetConfig ?? params.preset_config ?? {};
  const schoolName = params.schoolName ?? params.school_name ?? 'Genel LGS Sınavı';
  const studentNoDigits = Number(params.studentNoDigits ?? params.student_no_digits ?? 5);
  const formsPerPage = Number(params.formsPerPage ?? params.forms_per_page ?? 1);

  const sectionsCfg = Array.isArray(presetConfig.sections) ? presetConfig.sections : [];
  if (sectionsCfg.length === 0) {
    throw new Error('presetConfig içinde en az bir ders (sections) bulunmalıdır.');
  }
  if (!Number.isFinite(studentNoDigits) || studentNoDigits < 3 || studentNoDigits > 10) {
    throw new Error('studentNoDigits 3 ile 10 arasında olmalıdır.');
  }

  const gridMap = {
    1: { pageW: A4_W, pageH: A4_H, cols: 1, rows: 1, cellPad: 0.0, markerScale: 1.0 },
    2: { pageW: A4_H, pageH: A4_W, cols: 2, rows: 1, cellPad: 3.0, markerScale: 1.15 },
    4: { pageW: A4_W, pageH: A4_H, cols: 2, rows: 2, cellPad: 3.0, markerScale: 1.35 },
    6: { pageW: A4_H, pageH: A4_W, cols: 3, rows: 2, cellPad: 3.0, markerScale: 1.45 },
  };
  const cfg = gridMap[formsPerPage];
  if (!cfg) {
    throw new Error('formsPerPage 1, 2, 4 veya 6 olmalıdır.');
  }

  const { pageW, pageH, cols, rows, cellPad, markerScale } = cfg;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(pageW * PDF_DPI_SCALE);
  canvas.height = Math.round(pageH * PDF_DPI_SCALE);

  const ctx = canvas.getContext('2d');
  ctx.scale(PDF_DPI_SCALE, PDF_DPI_SCALE);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pageW, pageH);

  const cellW = pageW / cols;
  const cellH = pageH / rows;
  let layoutJson = null;

  for (let rowIdx = 0; rowIdx < rows; rowIdx += 1) {
    for (let colIdx = 0; colIdx < cols; colIdx += 1) {
      const boxX = colIdx * cellW + cellPad;
      const boxYTop = rowIdx * cellH + cellPad;
      const boxW = cellW - 2.0 * cellPad;
      const boxH = cellH - 2.0 * cellPad;

      const cellLayout = drawSingleFormInBox({
        ctx,
        boxX,
        boxYTop,
        boxW,
        boxH,
        templateId,
        title,
        presetConfig,
        schoolName,
        studentNoDigits,
        markerScale,
        formsPerPage,
      });
      if (!layoutJson) {
        layoutJson = cellLayout;
      }
    }
  }

  if (formsPerPage > 1) {
    drawCutLines(ctx, pageW, pageH, cols, rows);
  }

  const jsPDFCtor = getJsPdfCtor();
  const doc = new jsPDFCtor({
    orientation: pageW > pageH ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });
  doc.addImage(canvas, 'PNG', 0, 0, pageW, pageH, undefined, 'FAST');
  const pdfBlob = doc.output('blob');

  return { pdfBlob, layoutJson };
}

// ============================================================================
// ÖĞRENCİ LGS KARNE PDF ÜRETİCİ (Tek Sınav & Sözel + Sayısal Birleşik)
// ============================================================================

function parseJsonSafe(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val;
}

function resolveAnswerKeyForBooklet(answerKey, booklet = 'A') {
  if (!answerKey || typeof answerKey !== 'object') return {};
  const entries = Object.entries(answerKey);
  if (entries.length === 0) return {};

  const isBookletKeyed = entries.some(([k, v]) => {
    const up = String(k).trim().toUpperCase();
    return ['A', 'B', 'C', 'D', 'E'].includes(up) && v && typeof v === 'object' && Object.values(v).some((inner) => inner && typeof inner === 'object');
  });

  if (!isBookletKeyed) return answerKey;

  const bKey = String(booklet || 'A').trim().toUpperCase();
  if (answerKey[bKey] && typeof answerKey[bKey] === 'object') return answerKey[bKey];
  for (const [k, v] of entries) {
    if (String(k).trim().toUpperCase() === bKey && v && typeof v === 'object') return v;
  }
  for (const fb of ['A', 'B', 'C', 'D', 'E']) {
    if (answerKey[fb] && typeof answerKey[fb] === 'object') return answerKey[fb];
  }
  return {};
}

function drawRoundedRect(ctx, x, y, w, h, r, fillStyle = null, strokeStyle = null, lineWidth = 1) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = strokeStyle;
    ctx.stroke();
  }
  ctx.restore();
}

function formatOptNum(val, digits = 2, prefix = '') {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return `${prefix}${Number(val).toFixed(digits)}`;
}

/**
 * Tek sınav veya Sözel+Sayısal Birleşik LGS Öğrenci Karnesini Türkçe A4 PDF Blob olarak döndürür.
 * @returns {Promise<Blob>}
 */
export async function generateStudentReportCardPdf({ student = {}, exam = {}, result = {}, combined = null } = {}) {
  const pageW = A4_W;
  const pageH = A4_H;
  const margin = 30.0;
  const contentW = pageW - 2 * margin;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(pageW * PDF_DPI_SCALE);
  canvas.height = Math.round(pageH * PDF_DPI_SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(PDF_DPI_SCALE, PDF_DPI_SCALE);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pageW, pageH);

  const navy = '#1E293B';
  const indigo = '#4F46E5';
  const slateBg = '#F8FAFC';
  const borderClr = '#CBD5E1';
  const textMuted = '#64748B';
  const green = '#16A34A';
  const red = '#DC2626';
  const amber = '#D97706';

  const isCombined = Boolean(combined) || Boolean(result.attendance_status);
  const stu = student || {};
  const ex = exam || {};
  const res = result || {};

  // 1) Üst Başlık Bandı
  const bannerH = 64.0;
  let y = margin;
  drawRoundedRect(ctx, margin, y, contentW, bannerH, 8, navy);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = makeFont(14.0, true);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(
    isCombined ? 'LGS BİRLEŞİK (SÖZEL + SAYISAL) ÖĞRENCİ KARNESİ' : 'LGS ÖĞRENCİ SINAV SONUÇ KARNESİ',
    margin + 16,
    y + 26
  );

  const schoolLabel =
    stu.school_name || ex.school_name || res.school_name || 'LGS Optik Okuma ve Ölçme Değerlendirme';
  const examName =
    (typeof combined === 'object' && combined?.exam_name) ||
    ex.name ||
    (isCombined ? 'Sözel + Sayısal Birleşik LGS' : 'Deneme Sınavı');
  ctx.font = makeFont(9.2, false);
  drawFittedText(ctx, `${schoolLabel}  |  ${examName}`, margin + 16, y + 44, contentW - 180, 9.2, false, 7.0, 'left');

  ctx.textAlign = 'right';
  ctx.font = makeFont(9.0, true);
  const dateLabel = ex.exam_date || (typeof combined === 'object' && combined?.exam_date) || '-';
  ctx.fillText(`Tarih: ${dateLabel}`, pageW - margin - 16, y + 26);

  ctx.font = makeFont(8.5, false);
  const scoringMode =
    res.scoring_mode ||
    (typeof combined === 'object' && combined?.scoring_mode) ||
    ex.scoring_mode ||
    'group_sd';
  const modeLabel = scoringMode === 'reference_sd' ? 'MEB Ref. Sapma' : 'Grup Std. Sapmalı';
  const rightSub = isCombined
    ? `${res.attendance_status || 'Birleşik'} • ${modeLabel}`
    : `Kitapçık: ${res.booklet || 'A'} • ${modeLabel}`;
  ctx.fillText(rightSub, pageW - margin - 16, y + 44);

  y += bannerH + 12;

  // 2) Öğrenci Bilgi Kutusu
  const infoH = 46.0;
  drawRoundedRect(ctx, margin, y, contentW, infoH, 6, slateBg, borderClr, 0.8);

  const fullName =
    stu.full_name ||
    res.student_name ||
    `${stu.first_name || ''} ${stu.last_name || ''}`.trim() ||
    `Öğrenci #${res.detected_student_no || res.student_no || '-'}`;
  const studentNo = stu.student_no || res.student_no || res.detected_student_no || '-';
  const className = stu.class_name || res.class_name || '-';

  ctx.fillStyle = textMuted;
  ctx.font = makeFont(7.8, false);
  ctx.textAlign = 'left';
  ctx.fillText('AD SOYAD', margin + 12, y + 15);
  ctx.fillText('ÖĞRENCİ NO', margin + 210, y + 15);
  ctx.fillText('SINIF', margin + 325, y + 15);
  ctx.fillText(isCombined ? 'SÖZEL / SAYISAL NET' : 'OKUMA MODU', margin + 410, y + 15);

  ctx.fillStyle = navy;
  drawFittedText(ctx, fullName, margin + 12, y + 33, 188, 10.2, true, 7.5, 'left');
  ctx.font = makeFont(10.0, true);
  ctx.fillText(String(studentNo), margin + 210, y + 33);
  ctx.fillText(String(className), margin + 325, y + 33);

  ctx.font = makeFont(9.2, false);
  if (isCombined) {
    const sozN = Number(res.sozel_net ?? 0).toFixed(2);
    const sayN = Number(res.sayisal_net ?? 0).toFixed(2);
    ctx.fillText(`${sozN} / ${sayN}`, margin + 410, y + 33);
  } else {
    ctx.fillText(String(res.scan_mode || 'live_template'), margin + 410, y + 33);
  }

  y += infoH + 12;

  // 3) 4 KPI Kartı (180-500 Ölçeği)
  const cardH = 56.0;
  const gap = 10.0;
  const cardW = (contentW - 3 * gap) / 4.0;

  const lgsScore = Number(res.lgs_score ?? 180.0);
  const pct = Number(res.percentile_estimate ?? 99.99);
  const totNet = Number(res.total_net ?? 0.0);
  const totC = Number(res.total_correct ?? 0);
  const totW = Number(res.total_wrong ?? 0);
  const totE = Number(res.total_empty ?? 0);

  const kpis = [
    ['LGS PUANI', lgsScore.toFixed(2), '/ 500.00 (Taban 180)', indigo],
    [
      'YÜZDELİK DİLİM',
      `%${pct.toFixed(2)}`,
      res.rank ? `Sıra: #${res.rank}` : 'Tahmini Sıralama',
      pct <= 15 ? green : navy,
    ],
    [
      'TOPLAM NET',
      totNet.toFixed(2),
      isCombined ? `Söz: ${Number(res.sozel_net ?? 0).toFixed(1)} | Say: ${Number(res.sayisal_net ?? 0).toFixed(1)}` : '3 Yanlış 1 Doğru',
      navy,
    ],
    ['D / Y / B', `${totC} / ${totW} / ${totE}`, 'Doğru / Yanlış / Boş', navy],
  ];

  kpis.forEach(([lbl, val, sub, valClr], i) => {
    const cx = margin + i * (cardW + gap);
    drawRoundedRect(ctx, cx, y, cardW, cardH, 6, '#FFFFFF', borderClr, 0.8);

    ctx.textAlign = 'center';
    ctx.fillStyle = textMuted;
    ctx.font = makeFont(7.3, true);
    ctx.fillText(lbl, cx + cardW / 2, y + 15);

    ctx.fillStyle = valClr;
    ctx.font = makeFont(14.5, true);
    ctx.fillText(val, cx + cardW / 2, y + 36);

    ctx.fillStyle = textMuted;
    ctx.font = makeFont(7.2, false);
    ctx.fillText(sub, cx + cardW / 2, y + 49);
  });

  y += cardH + 16;

  // 4) Ders Bazlı Standart Sapma & Performans Analizi Tablosu
  ctx.fillStyle = navy;
  ctx.font = makeFont(10.0, true);
  ctx.textAlign = 'left';
  ctx.fillText('DERS BAZLI PERFORMANS VE STANDART SAPMA ANALİZİ', margin, y);
  y += 8;

  const secScores = parseJsonSafe(res.section_scores ?? res.section_scores_json, {});
  const secList = secScores && typeof secScores === 'object' ? Object.values(secScores) : [];

  const colWidths = [108, 28, 32, 26, 26, 26, 40, 42, 42, 42, 47, 76.28]; // sum = 535.28 = contentW
  const headers = ['Ders Adı', 'Soru', 'Kats.', 'D', 'Y', 'B', 'Net', 'Grup Ort', 'Std (σ)', 'SP', 'Başarı %', 'Puan Katkısı'];
  const rowH = 20.0;

  ctx.fillStyle = navy;
  ctx.fillRect(margin, y, contentW, rowH);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = makeFont(7.4, true);
  let xCur = margin;
  headers.forEach((hTxt, idx) => {
    const cw = colWidths[idx];
    if (idx === 0) {
      ctx.textAlign = 'left';
      ctx.fillText(hTxt, xCur + 6, y + 13);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(hTxt, xCur + cw / 2, y + 13);
    }
    xCur += cw;
  });
  y += rowH;

  secList.forEach((sc, rIdx) => {
    const bg = rIdx % 2 === 0 ? '#FFFFFF' : slateBg;
    ctx.fillStyle = bg;
    ctx.fillRect(margin, y, contentW, rowH);
    ctx.strokeStyle = borderClr;
    ctx.lineWidth = 0.4;
    ctx.strokeRect(margin, y, contentW, rowH);

    const qCnt = Math.max(1, Number(sc.question_count ?? 0));
    const netVal = Number(sc.net ?? 0.0);
    const succ = (Math.max(0.0, netVal) / qCnt) * 100.0;

    const vals = [
      String(sc.name ?? sc.key ?? ''),
      String(sc.question_count ?? 0),
      Number(sc.coefficient ?? 1.0).toFixed(1),
      String(sc.correct ?? 0),
      String(sc.wrong ?? 0),
      String(sc.empty ?? 0),
      netVal.toFixed(2),
      formatOptNum(sc.mean, 2),
      formatOptNum(sc.std, 2),
      formatOptNum(sc.sp, 1),
      `%${succ.toFixed(1)}`,
      `+${Number(sc.weighted_contribution ?? 0.0).toFixed(2)}`,
    ];

    xCur = margin;
    vals.forEach((txt, cIdx) => {
      const cw = colWidths[cIdx];
      let clr = navy;
      if (cIdx === 3) clr = green;
      else if (cIdx === 4) clr = red;
      else if (cIdx === 6 || cIdx === 11) clr = indigo;

      ctx.fillStyle = clr;
      const isBold = cIdx === 0 || cIdx === 6 || cIdx === 9 || cIdx === 11;
      if (cIdx === 0) {
        drawFittedText(ctx, txt, xCur + 6, y + 13, cw - 10, 8.0, true, 6.2, 'left');
      } else {
        ctx.font = makeFont(7.9, isBold);
        ctx.textAlign = 'center';
        ctx.fillText(txt, xCur + cw / 2, y + 13);
      }
      xCur += cw;
    });
    y += rowH;
  });

  y += 16;

  // 5) Ders Başarı Oranı Bar Grafiği
  if (secList.length > 0 && y < pageH - 220) {
    ctx.fillStyle = navy;
    ctx.font = makeFont(9.8, true);
    ctx.textAlign = 'left';
    ctx.fillText('DERS BAŞARI ORANI (%)', margin, y);
    y += 12;

    const barMaxW = contentW - 170;
    secList.slice(0, 8).forEach((sc) => {
      const qCnt = Math.max(1, Number(sc.question_count ?? 1));
      const succ = Math.min(100.0, Math.max(0.0, (Number(sc.net ?? 0.0) / qCnt) * 100.0));

      ctx.fillStyle = navy;
      drawFittedText(ctx, String(sc.name ?? sc.key ?? ''), margin, y + 8, 114, 8.0, false, 6.5, 'left');

      const barX = margin + 120;
      drawRoundedRect(ctx, barX, y, barMaxW, 10, 3, '#E2E8F0');

      const fillClr = succ >= 70 ? green : succ >= 45 ? indigo : amber;
      const fillW = succ > 0 ? Math.max(2.0, barMaxW * (succ / 100.0)) : 0;
      if (fillW > 0) {
        drawRoundedRect(ctx, barX, y, fillW, 10, 3, fillClr);
      }

      ctx.fillStyle = navy;
      ctx.font = makeFont(8.0, true);
      ctx.textAlign = 'left';
      ctx.fillText(`%${succ.toFixed(1)}`, barX + barMaxW + 8, y + 8);
      y += 16;
    });

    y += 10;
  }

  // 6) Soru Bazlı Cevap Karşılaştırması (tek sınavda veya answers mevcutsa)
  const answers = parseJsonSafe(res.answers ?? res.answers_json, {});
  const rawAk = parseJsonSafe(ex.answer_key_json ?? ex.answer_key, {});
  const resolvedAk = resolveAnswerKeyForBooklet(rawAk, String(res.booklet || 'A'));

  if (secList.length > 0 && answers && Object.keys(answers).length > 0 && y < pageH - 100) {
    ctx.fillStyle = navy;
    ctx.font = makeFont(9.8, true);
    ctx.textAlign = 'left';
    ctx.fillText('SORU BAZLI CEVAP KARŞILAŞTIRMASI (Öğrenci / Doğru)', margin, y);
    y += 12;

    for (const sc of secList) {
      if (y > pageH - 56) break;
      const sk = String(sc.key || '');
      const qCnt = Number(sc.question_count || 0);
      const stuSec = answers[sk] || {};
      const keySec = resolvedAk[sk] || {};

      ctx.fillStyle = indigo;
      ctx.font = makeFont(8.0, true);
      ctx.textAlign = 'left';
      ctx.fillText(`${sc.name || sk}:`, margin, y);
      y += 11;

      const colsPerRow = 10;
      const cellW = contentW / colsPerRow;
      for (let qIdx = 1; qIdx <= qCnt; qIdx += 1) {
        const col = (qIdx - 1) % colsPerRow;
        if (col === 0 && qIdx > 1) {
          y += 11;
          if (y > pageH - 46) break;
        }
        const cx = margin + col * cellW;
        const sAns = String(stuSec[String(qIdx)] ?? '').trim().toUpperCase();
        const kAns = String(keySec[String(qIdx)] ?? '').trim().toUpperCase();

        let sDisp = sAns;
        let clr = navy;
        if (['', 'EMPTY', 'BOS', '-'].includes(sAns)) {
          sDisp = '-';
          clr = textMuted;
        } else if (sAns === 'MULTI' || sAns.length > 1) {
          sDisp = '*';
          clr = red;
        } else if (kAns && sAns === kAns) {
          clr = green;
        } else if (kAns) {
          clr = red;
        }

        ctx.fillStyle = clr;
        ctx.font = makeFont(7.2, false);
        const kDisp = kAns || '?';
        const qPad = String(qIdx).padStart(2, '0');
        ctx.fillText(`${qPad}:${sDisp}/${kDisp}`, cx, y);
      }

      y += 14;
    }
  }

  // Alt bilgi (Footer)
  ctx.strokeStyle = borderClr;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(margin, pageH - 34);
  ctx.lineTo(pageW - margin, pageH - 34);
  ctx.stroke();

  ctx.fillStyle = textMuted;
  ctx.font = makeFont(7.4, false);
  ctx.textAlign = 'left';
  ctx.fillText(
    'Not: LGS puanı 180-500 ölçeğinde (Taban 180, Tavan 500) standart sapma ve 3 yanlış 1 doğruyu götürür kuralına göre hesaplanmıştır.',
    margin,
    pageH - 20
  );

  const now = new Date();
  const ts = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  ctx.textAlign = 'right';
  ctx.fillText(`Oluşturulma: ${ts}`, pageW - margin, pageH - 20);

  const jsPDFCtor = getJsPdfCtor();
  const doc = new jsPDFCtor({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });
  doc.addImage(canvas, 'PNG', 0, 0, pageW, pageH, undefined, 'FAST');
  return doc.output('blob');
}
