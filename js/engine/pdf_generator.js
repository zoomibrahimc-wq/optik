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

  // 3) 4 KPI Kartı (2026 MEB MSP 100-500 Ölçeği)
  const cardH = 56.0;
  const gap = 10.0;
  const cardW = (contentW - 3 * gap) / 4.0;

  const lgsScore = Number(res.lgs_score ?? 100.0);
  const pct = Number(res.percentile_estimate ?? 99.99);
  const totNet = Number(res.total_net ?? 0.0);
  const totC = Number(res.total_correct ?? 0);
  const totW = Number(res.total_wrong ?? 0);
  const totE = Number(res.total_empty ?? 0);

  const kpis = [
    ['LGS PUANI', lgsScore.toFixed(2), '/ 500.00 (Taban 100 • Boş 200)', indigo],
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
    'Not: 2026 MEB Merkezî Sınav Raporu MSP (100-500 ölçeği, Boş: 200, Tam: 500, TASP ve 3 yanlış 1 doğru) formülüne göre hesaplanmıştır.',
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

// ============================================================================
// ÇOK SAYFALI YATAY (LANDSCAPE) A4 PDF SAYFALAMA YÖNETİCİSİ & RAPORLAR
// ============================================================================

const LAND_W = A4_H; // 841.89 pt
const LAND_H = A4_W; // 595.28 pt
const LAND_DPI_SCALE = 2.0;

const SHORT_SUBJECT_NAMES = {
  turkce: 'Türkçe',
  inkilap: 'İnkılap',
  din: 'Din K.',
  ingilizce: 'İngilizce',
  matematik: 'Matematik',
  fen: 'Fen B.',
};

const CANONICAL_LGS_ORDER = ['turkce', 'inkilap', 'din', 'ingilizce', 'matematik', 'fen'];

function formatDateTr(val) {
  const s = String(val || '').trim();
  if (!s) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  return s;
}

function getShortSubjectLabel(secKey, secName) {
  const k = String(secKey || '').trim().toLowerCase();
  if (SHORT_SUBJECT_NAMES[k]) return SHORT_SUBJECT_NAMES[k];
  return String(secName || secKey || '').trim() || k;
}

function getTimestampTr() {
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function createLandscapePaginator({ margin = 28.0, footerLeftText = '' } = {}) {
  const jsPDFCtor = getJsPdfCtor();
  const contentW = LAND_W - 2 * margin;
  const maxY = LAND_H - 36.0;
  const pages = [];

  function allocPage() {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(LAND_W * LAND_DPI_SCALE);
    canvas.height = Math.round(LAND_H * LAND_DPI_SCALE);
    const ctx = canvas.getContext('2d');
    ctx.scale(LAND_DPI_SCALE, LAND_DPI_SCALE);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, LAND_W, LAND_H);
    const pageObj = { canvas, ctx, y: margin };
    pages.push(pageObj);
    return pageObj;
  }

  let current = allocPage();

  const paginator = {
    margin,
    contentW,
    maxY,
    get ctx() {
      return current.ctx;
    },
    get y() {
      return current.y;
    },
    set y(val) {
      current.y = val;
    },
    newPage(onNewPage = null) {
      current = allocPage();
      if (typeof onNewPage === 'function') {
        onNewPage(paginator);
      }
      return current;
    },
    ensureSpace(neededH, onPageBreak = null) {
      if (current.y + neededH > maxY) {
        paginator.newPage(onPageBreak);
        return true;
      }
      return false;
    },
    finish() {
      const doc = new jsPDFCtor({
        orientation: 'landscape',
        unit: 'pt',
        format: 'a4',
        compress: true,
      });
      const ts = getTimestampTr();
      const totalPages = pages.length;

      pages.forEach((p, idx) => {
        const ctx = p.ctx;
        ctx.save();
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(margin, LAND_H - 28);
        ctx.lineTo(LAND_W - margin, LAND_H - 28);
        ctx.stroke();

        ctx.fillStyle = '#64748B';
        ctx.font = makeFont(7.2, false);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        if (footerLeftText) {
          drawFittedText(ctx, footerLeftText, margin, LAND_H - 15, contentW - 180, 7.2, false, 6.0, 'left');
        }
        ctx.textAlign = 'right';
        ctx.fillText(`Oluşturulma: ${ts}  •  Sayfa ${idx + 1} / ${totalPages}`, LAND_W - margin, LAND_H - 15);
        ctx.restore();

        if (idx > 0) {
          doc.addPage('a4', 'landscape');
        }
        doc.addImage(p.canvas, 'PNG', 0, 0, LAND_W, LAND_H, undefined, 'FAST');
        p.canvas.width = 0;
        p.canvas.height = 0;
      });

      return doc.output('blob');
    },
  };

  return paginator;
}

function drawLandscapeKpiRow(ctx, x, y, totalW, kpis, height = 50.0) {
  const gap = 8.0;
  const cardW = (totalW - (kpis.length - 1) * gap) / Math.max(1, kpis.length);
  kpis.forEach(([label, value, sub, valColor], idx) => {
    const cx = x + idx * (cardW + gap);
    drawRoundedRect(ctx, cx, y, cardW, height, 6, '#FFFFFF', '#CBD5E1', 0.8);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#64748B';
    drawFittedText(ctx, label, cx + cardW / 2, y + 14.5, cardW - 10, 7.2, true, 5.8, 'center');

    ctx.fillStyle = valColor || '#1E293B';
    drawFittedText(ctx, value, cx + cardW / 2, y + 32.5, cardW - 10, 13.5, true, 9.0, 'center');

    ctx.fillStyle = '#64748B';
    drawFittedText(ctx, sub || '', cx + cardW / 2, y + 44.5, cardW - 10, 6.8, false, 5.5, 'center');
    ctx.restore();
  });
}

function drawContinuationBanner(pg, leftTitle, rightSub = '') {
  const ctx = pg.ctx;
  const x = pg.margin;
  const w = pg.contentW;
  drawRoundedRect(ctx, x, pg.y, w, 24, 5, '#1E293B');
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'alphabetic';
  drawFittedText(ctx, leftTitle, x + 10, pg.y + 15.5, w - 180, 9.0, true, 7.0, 'left');
  if (rightSub) {
    ctx.fillStyle = '#CBD5E1';
    drawFittedText(ctx, rightSub, x + w - 10, pg.y + 15.5, 165, 7.8, false, 6.2, 'right');
  }
  ctx.restore();
  pg.y += 32;
}

function drawSectionHeading(pg, title, rightHint = '') {
  const ctx = pg.ctx;
  ctx.save();
  ctx.fillStyle = '#0F172A';
  ctx.font = makeFont(10.0, true);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(title, pg.margin, pg.y + 10);
  if (rightHint) {
    ctx.fillStyle = '#64748B';
    ctx.font = makeFont(7.8, false);
    ctx.textAlign = 'right';
    ctx.fillText(rightHint, pg.margin + pg.contentW, pg.y + 10);
  }
  ctx.restore();
  pg.y += 16;
}

function drawSimpleTableHeader(ctx, x, y, colDefs, hdrH = 22.0) {
  const totalW = colDefs.reduce((s, c) => s + c.w, 0);
  ctx.save();
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(x, y, totalW, hdrH);
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'alphabetic';
  let curX = x;
  for (const col of colDefs) {
    const align = col.align || 'center';
    if (col.subLabel) {
      const tx = align === 'left' ? curX + 6 : align === 'right' ? curX + col.w - 6 : curX + col.w / 2;
      drawFittedText(ctx, col.label, tx, y + 10.5, col.w - 6, 7.3, true, 5.5, align);
      ctx.fillStyle = '#CBD5E1';
      drawFittedText(ctx, col.subLabel, tx, y + 19.5, col.w - 6, 6.1, false, 5.0, align);
      ctx.fillStyle = '#FFFFFF';
    } else {
      const tx = align === 'left' ? curX + 6 : align === 'right' ? curX + col.w - 6 : curX + col.w / 2;
      drawFittedText(ctx, col.label, tx, y + hdrH / 2 + 2.8, col.w - 8, 7.6, true, 5.6, align);
    }
    curX += col.w;
  }
  ctx.restore();
}

/**
 * Tek sınav veya Sözel+Sayısal Birleşik LGS Sınav Genel Analiz Raporunu
 * çok sayfalı Yatay (Landscape) A4 PDF Blob olarak üretir.
 * @param {Object} report buildExamReport / buildCombinedLgsReport çıktısı
 * @returns {Promise<Blob>}
 */
export async function generateExamReportPdf(report = {}) {
  const rep = report || {};
  const summary = rep.summary || rep.exam_summary || {};
  const isCombined = Boolean(rep.is_combined);
  const sections = Array.isArray(rep.section_averages) ? rep.section_averages : [];
  const rankings = Array.isArray(rep.rankings) ? rep.rankings : [];
  const classAverages = Array.isArray(rep.class_averages) ? rep.class_averages : [];
  const itemAnalysis = Array.isArray(rep.item_analysis) ? rep.item_analysis : [];

  const scoringMode = rep.scoring_mode || summary.scoring_mode || 'reference_sd';
  const modeLabel = scoringMode === 'group_sd' ? 'Grup Std. Sapmalı' : 'MEB Ref. Sapmalı';
  const examName = summary.exam_name || (isCombined ? 'Sözel + Sayısal Birleşik LGS' : 'LGS Deneme Sınavı');
  const dateLabel = formatDateTr(summary.exam_date);

  const pg = createLandscapePaginator({
    margin: 28.0,
    footerLeftText: `${examName} • Tarih: ${dateLabel} • 2026 MEB MSP (100-500, Boş: 200 • 3 Yanlış 1 Doğru)`,
  });

  const navy = '#1E293B';
  const indigo = '#4F46E5';
  const slateBg = '#F8FAFC';
  const borderClr = '#CBD5E1';
  const textMuted = '#64748B';
  const green = '#16A34A';
  const red = '#DC2626';
  const amber = '#D97706';

  // 1) Üst Koyu Lacivert Başlık Bandı
  const bannerH = 58.0;
  drawRoundedRect(pg.ctx, pg.margin, pg.y, pg.contentW, bannerH, 8, navy);
  {
    const ctx = pg.ctx;
    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'alphabetic';
    const mainTitle = isCombined
      ? 'SÖZEL + SAYISAL BİRLEŞİK LGS ANALİZ RAPORU'
      : 'LGS SINAV GENEL ANALİZ RAPORU';
    drawFittedText(ctx, mainTitle, pg.margin + 16, pg.y + 24, pg.contentW - 230, 14.0, true, 10.0, 'left');

    ctx.fillStyle = '#E2E8F0';
    drawFittedText(ctx, examName, pg.margin + 16, pg.y + 44, pg.contentW - 240, 9.8, false, 7.2, 'left');

    ctx.fillStyle = '#FFFFFF';
    drawFittedText(ctx, `Tarih: ${dateLabel}`, pg.margin + pg.contentW - 16, pg.y + 24, 200, 9.5, true, 7.5, 'right');

    ctx.fillStyle = '#CBD5E1';
    drawFittedText(
      ctx,
      `${modeLabel} • 2026 MEB MSP (100–500)`,
      pg.margin + pg.contentW - 16,
      pg.y + 44,
      210,
      8.2,
      false,
      6.5,
      'right'
    );
    ctx.restore();
  }
  pg.y += bannerH + 10;

  // 2) KPI Kartları
  const pCount = Number(summary.participant_count ?? rankings.length ?? 0);
  const fullAtt = Number(summary.full_attendance_count ?? pCount);
  const avgLgs = Number(summary.avg_lgs_score ?? 0);
  const maxLgs = Number(summary.max_lgs_score ?? 0);
  const minLgs = Number(summary.min_lgs_score ?? 0);
  const avgNet = Number(summary.avg_total_net ?? 0);
  const avgC = Number(summary.avg_total_correct ?? 0);
  const avgW = Number(summary.avg_total_wrong ?? 0);

  const kpis = [
    [
      'KATILIMCI',
      String(pCount),
      isCombined ? `Tam Katılım: ${fullAtt}` : `${classAverages.length} Şube / Grup`,
      navy,
    ],
    ['ORTALAMA LGS', avgLgs.toFixed(2), `En Düşük: ${minLgs.toFixed(2)}`, indigo],
    ['EN YÜKSEK LGS', maxLgs.toFixed(2), '/ 500.00 (Taban 100 • Boş 200)', green],
    ['ORTALAMA NET', avgNet.toFixed(2), `Ort. D/Y: ${avgC.toFixed(1)} / ${avgW.toFixed(1)}`, navy],
  ];
  if (isCombined) {
    kpis.push(
      ['ORT. SÖZEL NET', Number(summary.avg_sozel_net ?? 0).toFixed(2), 'Sözel Oturum', indigo],
      ['ORT. SAYISAL NET', Number(summary.avg_sayisal_net ?? 0).toFixed(2), 'Sayısal Oturum', indigo]
    );
  }
  drawLandscapeKpiRow(pg.ctx, pg.margin, pg.y, pg.contentW, kpis, 50.0);
  pg.y += 60;

  // 3) Ders Bazlı Ayrıntılı Analiz Tablosu
  const secCols = [
    { label: 'Ders Adı', w: 175.89, align: 'left' },
    { label: 'Soru', w: 50, align: 'center' },
    { label: 'Katsayı', w: 55, align: 'center' },
    { label: 'Ort. D', w: 65, align: 'center' },
    { label: 'Ort. Y', w: 65, align: 'center' },
    { label: 'Ort. B', w: 65, align: 'center' },
    { label: 'Ort. Net', w: 75, align: 'center' },
    { label: 'Std (σ)', w: 70, align: 'center' },
    { label: '1 Net Puanı', w: 85, align: 'center' },
    { label: 'Başarı %', w: 80, align: 'center' },
  ];
  const secRowH = 20.0;
  const secHdrH = 22.0;

  pg.ensureSpace(16 + secHdrH + secRowH);
  drawSectionHeading(pg, 'DERS BAZLI AYRINTILI ANALİZ TABLOSU', `${sections.length} Ders`);
  drawSimpleTableHeader(pg.ctx, pg.margin, pg.y, secCols, secHdrH);
  pg.y += secHdrH;

  if (sections.length === 0) {
    pg.ctx.fillStyle = slateBg;
    pg.ctx.fillRect(pg.margin, pg.y, pg.contentW, secRowH);
    pg.ctx.strokeStyle = borderClr;
    pg.ctx.strokeRect(pg.margin, pg.y, pg.contentW, secRowH);
    pg.ctx.fillStyle = textMuted;
    drawFittedText(pg.ctx, 'Ders bazlı istatistik bulunamadı.', pg.margin + pg.contentW / 2, pg.y + 13, 300, 8.2, false, 6.5, 'center');
    pg.y += secRowH;
  } else {
    sections.forEach((sec, idx) => {
      pg.ensureSpace(secRowH, (p) => {
        drawContinuationBanner(p, `${examName} — Ders Bazlı Analiz (Devam)`, `Tarih: ${dateLabel}`);
        drawSimpleTableHeader(p.ctx, p.margin, p.y, secCols, secHdrH);
        p.y += secHdrH;
      });

      const ctx = pg.ctx;
      const bg = idx % 2 === 0 ? '#FFFFFF' : slateBg;
      ctx.fillStyle = bg;
      ctx.fillRect(pg.margin, pg.y, pg.contentW, secRowH);
      ctx.strokeStyle = borderClr;
      ctx.lineWidth = 0.4;
      ctx.strokeRect(pg.margin, pg.y, pg.contentW, secRowH);

      const vals = [
        String(sec.name ?? sec.key ?? ''),
        String(sec.question_count ?? 0),
        Number(sec.coefficient ?? 1.0).toFixed(1),
        Number(sec.avg_correct ?? 0).toFixed(2),
        Number(sec.avg_wrong ?? 0).toFixed(2),
        Number(sec.avg_empty ?? 0).toFixed(2),
        Number(sec.avg_net ?? 0).toFixed(2),
        Number(sec.std_dev ?? sec.std ?? 0).toFixed(2),
        Number(sec.point_per_net ?? 0).toFixed(2),
        `%${Number(sec.success_rate ?? 0).toFixed(1)}`,
      ];

      let cx = pg.margin;
      vals.forEach((txt, cIdx) => {
        const col = secCols[cIdx];
        ctx.fillStyle = cIdx === 6 || cIdx === 8 ? indigo : cIdx === 9 ? (Number(sec.success_rate ?? 0) >= 60 ? green : navy) : navy;
        const bold = cIdx === 0 || cIdx === 6 || cIdx === 9;
        const tx = col.align === 'left' ? cx + 6 : cx + col.w / 2;
        drawFittedText(ctx, txt, tx, pg.y + 13.5, col.w - 8, 8.0, bold, 6.0, col.align);
        cx += col.w;
      });
      pg.y += secRowH;
    });
  }
  pg.y += 14;

  // 4) Öğrenci Başarı Sıralaması — Tüm Dersler Ayrıntılı Tablosu
  const nSec = sections.length;
  const fixedRankW = isCombined
    ? { rank: 26, stu: nSec > 6 ? 116 : 138, cls: 44, att: 68, totNet: 50, lgs: 54, pct: 44 }
    : { rank: 26, stu: nSec > 6 ? 124 : 154, cls: 48, att: 44, totNet: 52, lgs: 56, pct: 46 };
  const fixedSum = Object.values(fixedRankW).reduce((a, b) => a + b, 0);
  const availSubjW = Math.max(0, pg.contentW - fixedSum);
  const subjColW = nSec > 0 ? availSubjW / nSec : 0;
  const showSubjDy = subjColW >= 44.0;

  const rankCols = [
    { label: '#', w: fixedRankW.rank, align: 'center' },
    { label: 'Öğrenci / No', w: nSec > 0 ? fixedRankW.stu : fixedRankW.stu + availSubjW, align: 'left' },
    { label: 'Sınıf', w: fixedRankW.cls, align: 'center' },
    { label: isCombined ? 'Katılım / Kit.' : 'Kitapçık', w: fixedRankW.att, align: 'center' },
    ...sections.map((sec) => ({
      label: getShortSubjectLabel(sec.key, sec.name),
      subLabel: `(${sec.question_count ?? 0}S)`,
      w: subjColW,
      align: 'center',
      secKey: String(sec.key),
    })),
    { label: 'Top. Net', w: fixedRankW.totNet, align: 'center' },
    { label: 'LGS Puan', w: fixedRankW.lgs, align: 'center' },
    { label: 'Dilim %', w: fixedRankW.pct, align: 'center' },
  ];

  const rankHdrH = 24.0;
  const rankRowH = 24.0;

  pg.ensureSpace(16 + rankHdrH + rankRowH);
  drawSectionHeading(
    pg,
    'ÖĞRENCİ BAŞARI SIRALAMASI — TÜM DERSLER AYRINTILI TABLOSU',
    `${rankings.length} Öğrenci`
  );
  drawSimpleTableHeader(pg.ctx, pg.margin, pg.y, rankCols, rankHdrH);
  pg.y += rankHdrH;

  if (rankings.length === 0) {
    pg.ctx.fillStyle = slateBg;
    pg.ctx.fillRect(pg.margin, pg.y, pg.contentW, rankRowH);
    pg.ctx.strokeStyle = borderClr;
    pg.ctx.strokeRect(pg.margin, pg.y, pg.contentW, rankRowH);
    pg.ctx.fillStyle = textMuted;
    drawFittedText(pg.ctx, 'Henüz kayıtlı öğrenci sonucu bulunmuyor.', pg.margin + pg.contentW / 2, pg.y + 15, 320, 8.2, false, 6.5, 'center');
    pg.y += rankRowH;
  } else {
    rankings.forEach((r, idx) => {
      pg.ensureSpace(rankRowH, (p) => {
        drawContinuationBanner(
          p,
          `${examName} — Öğrenci Başarı Sıralaması (Devam)`,
          `Tarih: ${dateLabel}`
        );
        drawSimpleTableHeader(p.ctx, p.margin, p.y, rankCols, rankHdrH);
        p.y += rankHdrH;
      });

      const ctx = pg.ctx;
      const bg = idx % 2 === 0 ? '#FFFFFF' : slateBg;
      ctx.fillStyle = bg;
      ctx.fillRect(pg.margin, pg.y, pg.contentW, rankRowH);
      ctx.strokeStyle = borderClr;
      ctx.lineWidth = 0.4;
      ctx.strokeRect(pg.margin, pg.y, pg.contentW, rankRowH);

      let cx = pg.margin;

      // 0: #
      ctx.fillStyle = r.rank <= 3 ? indigo : navy;
      drawFittedText(ctx, String(r.rank ?? idx + 1), cx + rankCols[0].w / 2, pg.y + 15, rankCols[0].w - 4, 8.0, true, 6.0, 'center');
      cx += rankCols[0].w;

      // 1: Öğrenci / No
      ctx.fillStyle = navy;
      drawFittedText(ctx, String(r.student_name || 'Öğrenci'), cx + 5, pg.y + 11, rankCols[1].w - 8, 7.8, true, 5.8, 'left');
      ctx.fillStyle = textMuted;
      drawFittedText(ctx, `No: ${r.student_no || '-'}`, cx + 5, pg.y + 20.5, rankCols[1].w - 8, 6.5, false, 5.2, 'left');
      cx += rankCols[1].w;

      // 2: Sınıf
      ctx.fillStyle = navy;
      drawFittedText(ctx, String(r.class_name || '-'), cx + rankCols[2].w / 2, pg.y + 15, rankCols[2].w - 4, 7.6, false, 5.6, 'center');
      cx += rankCols[2].w;

      // 3: Katılım / Kitapçık
      if (isCombined) {
        const attShort =
          r.attendance_status === 'Tam Katılım'
            ? 'Tam'
            : r.attendance_status === 'Sadece Sözel'
            ? 'Sözel'
            : r.attendance_status === 'Sadece Sayısal'
            ? 'Sayısal'
            : String(r.attendance_status || '-');
        ctx.fillStyle = r.attendance_status === 'Tam Katılım' ? green : amber;
        drawFittedText(ctx, attShort, cx + rankCols[3].w / 2, pg.y + 11, rankCols[3].w - 4, 7.2, true, 5.4, 'center');
        ctx.fillStyle = textMuted;
        drawFittedText(ctx, `Kit: ${r.booklet || 'A'}`, cx + rankCols[3].w / 2, pg.y + 20.5, rankCols[3].w - 4, 6.4, false, 5.0, 'center');
      } else {
        ctx.fillStyle = navy;
        drawFittedText(ctx, String(r.booklet || 'A'), cx + rankCols[3].w / 2, pg.y + 15, rankCols[3].w - 4, 7.8, true, 5.8, 'center');
      }
      cx += rankCols[3].w;

      // 4..4+nSec-1: Her ders kolonu
      const scMap = r.section_scores || {};
      for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
        const col = rankCols[4 + sIdx];
        const sc = scMap[col.secKey];
        if (sc && typeof sc === 'object') {
          const netStr = Number(sc.net ?? 0).toFixed(2);
          ctx.fillStyle = navy;
          if (showSubjDy) {
            drawFittedText(ctx, netStr, cx + col.w / 2, pg.y + 11, col.w - 4, 7.6, true, 5.6, 'center');
            ctx.fillStyle = textMuted;
            drawFittedText(
              ctx,
              `${sc.correct ?? 0}D/${sc.wrong ?? 0}Y`,
              cx + col.w / 2,
              pg.y + 20.5,
              col.w - 4,
              6.1,
              false,
              4.9,
              'center'
            );
          } else {
            drawFittedText(ctx, netStr, cx + col.w / 2, pg.y + 15, col.w - 4, 7.3, true, 5.2, 'center');
          }
        } else {
          ctx.fillStyle = textMuted;
          drawFittedText(ctx, '—', cx + col.w / 2, pg.y + 15, col.w - 4, 7.5, false, 5.5, 'center');
        }
        cx += col.w;
      }

      // Top. Net
      const idxTot = 4 + sections.length;
      ctx.fillStyle = navy;
      drawFittedText(ctx, Number(r.total_net ?? 0).toFixed(2), cx + rankCols[idxTot].w / 2, pg.y + 15, rankCols[idxTot].w - 4, 8.0, true, 6.0, 'center');
      cx += rankCols[idxTot].w;

      // LGS Puan
      ctx.fillStyle = indigo;
      drawFittedText(ctx, Number(r.lgs_score ?? 100).toFixed(2), cx + rankCols[idxTot + 1].w / 2, pg.y + 15, rankCols[idxTot + 1].w - 4, 8.2, true, 6.2, 'center');
      cx += rankCols[idxTot + 1].w;

      // Dilim %
      const pctVal = Number(r.percentile_estimate ?? 99.99);
      ctx.fillStyle = pctVal <= 10 ? green : navy;
      drawFittedText(ctx, `%${pctVal.toFixed(2)}`, cx + rankCols[idxTot + 2].w / 2, pg.y + 15, rankCols[idxTot + 2].w - 4, 7.6, true, 5.6, 'center');

      pg.y += rankRowH;
    });
  }
  pg.y += 14;

  // 5) Sınıf / Şube Ortalamaları Tablosu
  if (classAverages.length > 0) {
    const clsFixedSum = 100 + 48 + 64 + 64 + 64 + 58; // 398
    const clsSubjW = nSec > 0 ? (pg.contentW - clsFixedSum) / nSec : 0;
    const clsCols = [
      { label: 'Sınıf / Şube', w: nSec > 0 ? 100 : 100 + (pg.contentW - clsFixedSum), align: 'left' },
      { label: 'Öğrenci', w: 48, align: 'center' },
      { label: 'Ort. LGS', w: 64, align: 'center' },
      { label: 'En Yük. LGS', w: 64, align: 'center' },
      { label: 'En Düş. LGS', w: 64, align: 'center' },
      { label: 'Ort. Net', w: 58, align: 'center' },
      ...sections.map((sec) => ({
        label: getShortSubjectLabel(sec.key, sec.name),
        subLabel: 'Ort. Net',
        w: clsSubjW,
        align: 'center',
        secKey: String(sec.key),
      })),
    ];

    const clsHdrH = 22.0;
    const clsRowH = 20.0;

    pg.ensureSpace(16 + clsHdrH + clsRowH);
    drawSectionHeading(pg, 'SINIF / ŞUBE ORTALAMALARI TABLOSU', `${classAverages.length} Şube`);
    drawSimpleTableHeader(pg.ctx, pg.margin, pg.y, clsCols, clsHdrH);
    pg.y += clsHdrH;

    classAverages.forEach((cls, idx) => {
      pg.ensureSpace(clsRowH, (p) => {
        drawContinuationBanner(p, `${examName} — Sınıf / Şube Ortalamaları (Devam)`, `Tarih: ${dateLabel}`);
        drawSimpleTableHeader(p.ctx, p.margin, p.y, clsCols, clsHdrH);
        p.y += clsHdrH;
      });

      const ctx = pg.ctx;
      ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : slateBg;
      ctx.fillRect(pg.margin, pg.y, pg.contentW, clsRowH);
      ctx.strokeStyle = borderClr;
      ctx.lineWidth = 0.4;
      ctx.strokeRect(pg.margin, pg.y, pg.contentW, clsRowH);

      const vals = [
        String(cls.class_name || '-'),
        String(cls.student_count ?? 0),
        Number(cls.avg_lgs_score ?? 0).toFixed(2),
        Number(cls.max_lgs_score ?? 0).toFixed(2),
        Number(cls.min_lgs_score ?? 0).toFixed(2),
        Number(cls.avg_total_net ?? 0).toFixed(2),
        ...sections.map((sec) => {
          const v = cls.section_avg_nets?.[String(sec.key)];
          return v !== undefined && v !== null ? Number(v).toFixed(2) : '—';
        }),
      ];

      let cx = pg.margin;
      vals.forEach((txt, cIdx) => {
        const col = clsCols[cIdx];
        ctx.fillStyle = cIdx === 2 ? indigo : cIdx === 3 ? green : navy;
        const bold = cIdx === 0 || cIdx === 2 || cIdx === 5;
        const tx = col.align === 'left' ? cx + 6 : cx + col.w / 2;
        drawFittedText(ctx, txt, tx, pg.y + 13.5, col.w - 6, 7.8, bold, 5.6, col.align);
        cx += col.w;
      });
      pg.y += clsRowH;
    });
    pg.y += 14;
  }

  // 6) En Zorlu Sorular (Madde Analizi - İlk 15)
  if (itemAnalysis.length > 0) {
    const hardest = [...itemAnalysis]
      .filter((it) => Number(it.total_responses ?? 0) > 0)
      .sort((a, b) => {
        const diff = Number(a.correct_rate ?? 0) - Number(b.correct_rate ?? 0);
        if (diff !== 0) return diff;
        return Number(b.wrong_count ?? 0) - Number(a.wrong_count ?? 0);
      })
      .slice(0, 15);

    if (hardest.length > 0) {
      const itemCols = [
        { label: '#', w: 36, align: 'center' },
        { label: 'Ders', w: 160, align: 'left' },
        { label: 'Soru', w: 46, align: 'center' },
        { label: 'Doğru Şık', w: 64, align: 'center' },
        { label: 'Doğru Say.', w: 72, align: 'center' },
        { label: 'Yanlış Say.', w: 72, align: 'center' },
        { label: 'Boş Say.', w: 66, align: 'center' },
        { label: 'Çeldirici', w: 70, align: 'center' },
        { label: 'Doğruluk %', w: 85, align: 'center' },
        { label: 'Zorluk Düzeyi', w: 114.89, align: 'center' },
      ];
      const itemHdrH = 22.0;
      const itemRowH = 19.0;

      pg.ensureSpace(16 + itemHdrH + itemRowH);
      drawSectionHeading(pg, 'EN ZORLU SORULAR (MADDE ANALİZİ — İLK 15)', `${hardest.length} Soru`);
      drawSimpleTableHeader(pg.ctx, pg.margin, pg.y, itemCols, itemHdrH);
      pg.y += itemHdrH;

      hardest.forEach((it, idx) => {
        pg.ensureSpace(itemRowH, (p) => {
          drawContinuationBanner(p, `${examName} — En Zorlu Sorular (Devam)`, `Tarih: ${dateLabel}`);
          drawSimpleTableHeader(p.ctx, p.margin, p.y, itemCols, itemHdrH);
          p.y += itemHdrH;
        });

        const ctx = pg.ctx;
        ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : slateBg;
        ctx.fillRect(pg.margin, pg.y, pg.contentW, itemRowH);
        ctx.strokeStyle = borderClr;
        ctx.lineWidth = 0.4;
        ctx.strokeRect(pg.margin, pg.y, pg.contentW, itemRowH);

        const rate = Number(it.correct_rate ?? 0);
        const diffLbl = String(it.difficulty_level || '-');
        const rateClr = rate < 20 ? red : rate < 40 ? amber : rate < 70 ? indigo : green;

        const vals = [
          String(idx + 1),
          String(it.section_name || it.section_key || '-'),
          `S.${it.question_number ?? '-'}`,
          String(it.correct_choice || '-'),
          String(it.correct_count ?? 0),
          String(it.wrong_count ?? 0),
          String(it.empty_count ?? 0),
          String(it.most_common_distractor || '—'),
          `%${rate.toFixed(1)}`,
          diffLbl,
        ];

        let cx = pg.margin;
        vals.forEach((txt, cIdx) => {
          const col = itemCols[cIdx];
          ctx.fillStyle =
            cIdx === 4 ? green : cIdx === 5 ? red : cIdx === 8 || cIdx === 9 ? rateClr : navy;
          const bold = cIdx === 1 || cIdx === 3 || cIdx === 8 || cIdx === 9;
          const tx = col.align === 'left' ? cx + 6 : cx + col.w / 2;
          drawFittedText(ctx, txt, tx, pg.y + 13, col.w - 8, 7.8, bold, 5.8, col.align);
          cx += col.w;
        });
        pg.y += itemRowH;
      });
    }
  }

  return pg.finish();
}

/**
 * Öğrencinin girdiği tüm sınavların gelişim & karşılaştırma ek raporunu
 * çok sayfalı Yatay (Landscape) A4 PDF Blob olarak üretir.
 * @param {Object} history buildStudentHistory çıktısı
 * @returns {Promise<Blob>}
 */
export async function generateStudentAllExamsPdf(history = {}) {
  const hist = history || {};
  const stu = hist.student || {};
  const summary = hist.summary || {};
  const exams = Array.isArray(hist.exams) ? hist.exams : [];
  const subjectAverages = Array.isArray(hist.subject_averages) ? hist.subject_averages : [];

  const fullName =
    stu.full_name ||
    `${stu.first_name || ''} ${stu.last_name || ''}`.trim() ||
    `Öğrenci #${stu.student_no || stu.id || '-'}`;
  const studentNo = stu.student_no || '-';
  const schoolName = stu.school_name || 'Belirtilmemiş';
  const className = stu.class_name || '-';
  const examCount = Number(summary.exam_count ?? exams.length ?? 0);

  const pg = createLandscapePaginator({
    margin: 28.0,
    footerLeftText: `${fullName} (No: ${studentNo}) • Tüm Sınavlar Ek Raporu • 2026 MEB MSP (100–500)`,
  });

  const navy = '#1E293B';
  const indigo = '#4F46E5';
  const slateBg = '#F8FAFC';
  const borderClr = '#CBD5E1';
  const textMuted = '#64748B';
  const green = '#16A34A';

  // 1) Üst Başlık Bandı
  const bannerH = 60.0;
  drawRoundedRect(pg.ctx, pg.margin, pg.y, pg.contentW, bannerH, 8, navy);
  {
    const ctx = pg.ctx;
    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'alphabetic';
    drawFittedText(
      ctx,
      'TÜM SINAVLAR ÖĞRENCİ GELİŞİM & ANALİZ EK RAPORU',
      pg.margin + 16,
      pg.y + 24,
      pg.contentW - 210,
      14.0,
      true,
      10.0,
      'left'
    );

    ctx.fillStyle = '#E2E8F0';
    drawFittedText(
      ctx,
      `${fullName}  •  No: ${studentNo}  •  Okul: ${schoolName}  •  Sınıf: ${className}`,
      pg.margin + 16,
      pg.y + 45,
      pg.contentW - 220,
      9.5,
      false,
      7.0,
      'left'
    );

    ctx.fillStyle = '#FFFFFF';
    drawFittedText(
      ctx,
      `Toplam Sınav: ${examCount}`,
      pg.margin + pg.contentW - 16,
      pg.y + 24,
      180,
      9.6,
      true,
      7.5,
      'right'
    );
    ctx.fillStyle = '#CBD5E1';
    drawFittedText(
      ctx,
      '2026 MEB MSP (100–500 SD)',
      pg.margin + pg.contentW - 16,
      pg.y + 45,
      180,
      8.2,
      false,
      6.5,
      'right'
    );
    ctx.restore();
  }
  pg.y += bannerH + 10;

  // 2) 5 KPI Kartı
  const kpis = [
    ['GİRİLEN SINAV', String(examCount), 'Kronolojik Kayıt', navy],
    ['SON LGS PUANI', Number(summary.latest_lgs_score ?? 0).toFixed(2), '/ 500.00', indigo],
    ['ORTALAMA LGS', Number(summary.avg_lgs_score ?? 0).toFixed(2), 'Tüm Sınavlar', navy],
    ['EN YÜKSEK LGS', Number(summary.best_lgs_score ?? 0).toFixed(2), 'Kişisel En İyi', green],
    ['ORTALAMA NET', Number(summary.avg_total_net ?? 0).toFixed(2), '3 Yanlış 1 Doğru', navy],
  ];
  drawLandscapeKpiRow(pg.ctx, pg.margin, pg.y, pg.contentW, kpis, 50.0);
  pg.y += 60;

  // 3) Ders Bazlı Genel Ortalama Tablosu
  const avgCols = [
    { label: 'Ders Adı', w: 215.89, align: 'left' },
    { label: 'Sınav Sayısı', w: 85, align: 'center' },
    { label: 'Ort. D', w: 95, align: 'center' },
    { label: 'Ort. Y', w: 95, align: 'center' },
    { label: 'Ort. B', w: 95, align: 'center' },
    { label: 'Ort. Net', w: 100, align: 'center' },
    { label: 'Başarı %', w: 100, align: 'center' },
  ];
  const avgHdrH = 22.0;
  const avgRowH = 20.0;

  pg.ensureSpace(16 + avgHdrH + avgRowH);
  drawSectionHeading(pg, 'DERS BAZLI GENEL ORTALAMA TABLOSU', `${subjectAverages.length} Ders`);
  drawSimpleTableHeader(pg.ctx, pg.margin, pg.y, avgCols, avgHdrH);
  pg.y += avgHdrH;

  if (subjectAverages.length === 0) {
    pg.ctx.fillStyle = slateBg;
    pg.ctx.fillRect(pg.margin, pg.y, pg.contentW, avgRowH);
    pg.ctx.strokeStyle = borderClr;
    pg.ctx.strokeRect(pg.margin, pg.y, pg.contentW, avgRowH);
    pg.ctx.fillStyle = textMuted;
    drawFittedText(pg.ctx, 'Henüz ders ortalaması verisi yok.', pg.margin + pg.contentW / 2, pg.y + 13, 280, 8.2, false, 6.5, 'center');
    pg.y += avgRowH;
  } else {
    subjectAverages.forEach((sa, idx) => {
      pg.ensureSpace(avgRowH, (p) => {
        drawContinuationBanner(p, `${fullName} — Ders Bazlı Ortalama (Devam)`, `No: ${studentNo}`);
        drawSimpleTableHeader(p.ctx, p.margin, p.y, avgCols, avgHdrH);
        p.y += avgHdrH;
      });

      const ctx = pg.ctx;
      ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : slateBg;
      ctx.fillRect(pg.margin, pg.y, pg.contentW, avgRowH);
      ctx.strokeStyle = borderClr;
      ctx.lineWidth = 0.4;
      ctx.strokeRect(pg.margin, pg.y, pg.contentW, avgRowH);

      const succ = Number(sa.success_percentage ?? 0);
      const vals = [
        String(sa.name || sa.key || '-'),
        String(sa.exam_count ?? 0),
        Number(sa.avg_correct ?? 0).toFixed(2),
        Number(sa.avg_wrong ?? 0).toFixed(2),
        Number(sa.avg_empty ?? 0).toFixed(2),
        Number(sa.avg_net ?? 0).toFixed(2),
        `%${succ.toFixed(1)}`,
      ];

      let cx = pg.margin;
      vals.forEach((txt, cIdx) => {
        const col = avgCols[cIdx];
        ctx.fillStyle = cIdx === 5 ? indigo : cIdx === 6 ? (succ >= 60 ? green : navy) : navy;
        const bold = cIdx === 0 || cIdx === 5 || cIdx === 6;
        const tx = col.align === 'left' ? cx + 6 : cx + col.w / 2;
        drawFittedText(ctx, txt, tx, pg.y + 13.5, col.w - 8, 8.0, bold, 6.0, col.align);
        cx += col.w;
      });
      pg.y += avgRowH;
    });
  }
  pg.y += 14;

  // 4) Girdiği Tüm Sınavlar Karşılaştırma Tablosu (Kronolojik)
  const subjectMap = new Map();
  for (const sa of subjectAverages) {
    const k = String(sa.key || '').trim();
    if (k && !subjectMap.has(k)) {
      subjectMap.set(k, String(sa.name || k));
    }
  }
  for (const exItem of exams) {
    const scObj = parseJsonSafe(exItem.section_scores, {});
    if (scObj && typeof scObj === 'object') {
      for (const [k, sc] of Object.entries(scObj)) {
        if (!subjectMap.has(k)) {
          subjectMap.set(k, String((sc && sc.name) || k));
        }
      }
    }
  }

  const orderedSubjKeys = [
    ...CANONICAL_LGS_ORDER.filter((k) => subjectMap.has(k)),
    ...Array.from(subjectMap.keys()).filter((k) => !CANONICAL_LGS_ORDER.includes(k)),
  ];

  const nSubj = orderedSubjKeys.length;
  const fixedExamW = {
    date: 64,
    name: nSubj > 6 ? 140 : 168,
    dyb: 66,
    totNet: 54,
    lgs: 60,
    pct: 48,
  };
  const fixedExamSum = Object.values(fixedExamW).reduce((a, b) => a + b, 0);
  const availExamSubjW = Math.max(0, pg.contentW - fixedExamSum);
  const examSubjColW = nSubj > 0 ? availExamSubjW / nSubj : 0;

  const examCols = [
    { label: 'Tarih', w: fixedExamW.date, align: 'center' },
    { label: 'Sınav Adı', w: nSubj > 0 ? fixedExamW.name : fixedExamW.name + availExamSubjW, align: 'left' },
    ...orderedSubjKeys.map((k) => ({
      label: getShortSubjectLabel(k, subjectMap.get(k)),
      subLabel: 'Net',
      w: examSubjColW,
      align: 'center',
      secKey: k,
    })),
    { label: 'D / Y / B', w: fixedExamW.dyb, align: 'center' },
    { label: 'Top. Net', w: fixedExamW.totNet, align: 'center' },
    { label: 'LGS Puan', w: fixedExamW.lgs, align: 'center' },
    { label: 'Dilim %', w: fixedExamW.pct, align: 'center' },
  ];

  const exHdrH = 24.0;
  const exRowH = 22.0;

  pg.ensureSpace(16 + exHdrH + exRowH);
  drawSectionHeading(
    pg,
    'GİRDİĞİ TÜM SINAVLAR KARŞILAŞTIRMA TABLOSU (KRONOLOJİK)',
    `${exams.length} Sınav`
  );
  drawSimpleTableHeader(pg.ctx, pg.margin, pg.y, examCols, exHdrH);
  pg.y += exHdrH;

  if (exams.length === 0) {
    pg.ctx.fillStyle = slateBg;
    pg.ctx.fillRect(pg.margin, pg.y, pg.contentW, exRowH);
    pg.ctx.strokeStyle = borderClr;
    pg.ctx.strokeRect(pg.margin, pg.y, pg.contentW, exRowH);
    pg.ctx.fillStyle = textMuted;
    drawFittedText(pg.ctx, 'Öğrenciye ait sınav sonucu bulunmuyor.', pg.margin + pg.contentW / 2, pg.y + 14, 300, 8.2, false, 6.5, 'center');
    pg.y += exRowH;
  } else {
    exams.forEach((exItem, idx) => {
      pg.ensureSpace(exRowH, (p) => {
        drawContinuationBanner(
          p,
          `${fullName} — Girdiği Tüm Sınavlar (Devam)`,
          `No: ${studentNo} • Sınıf: ${className}`
        );
        drawSimpleTableHeader(p.ctx, p.margin, p.y, examCols, exHdrH);
        p.y += exHdrH;
      });

      const ctx = pg.ctx;
      ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : slateBg;
      ctx.fillRect(pg.margin, pg.y, pg.contentW, exRowH);
      ctx.strokeStyle = borderClr;
      ctx.lineWidth = 0.4;
      ctx.strokeRect(pg.margin, pg.y, pg.contentW, exRowH);

      const scMap = parseJsonSafe(exItem.section_scores, {});
      let cx = pg.margin;

      // 0: Tarih
      ctx.fillStyle = textMuted;
      drawFittedText(ctx, formatDateTr(exItem.exam_date), cx + examCols[0].w / 2, pg.y + 14, examCols[0].w - 6, 7.6, false, 5.8, 'center');
      cx += examCols[0].w;

      // 1: Sınav Adı
      ctx.fillStyle = navy;
      drawFittedText(ctx, String(exItem.exam_name || '-'), cx + 6, pg.y + 14, examCols[1].w - 10, 7.8, true, 5.8, 'left');
      cx += examCols[1].w;

      // 2..2+nSubj-1: Ders Netleri
      for (let sIdx = 0; sIdx < nSubj; sIdx += 1) {
        const col = examCols[2 + sIdx];
        const sc = scMap && typeof scMap === 'object' ? scMap[col.secKey] : null;
        if (sc && typeof sc === 'object' && sc.net !== undefined && sc.net !== null) {
          ctx.fillStyle = navy;
          drawFittedText(ctx, Number(sc.net).toFixed(2), cx + col.w / 2, pg.y + 14, col.w - 4, 7.8, true, 5.6, 'center');
        } else {
          ctx.fillStyle = textMuted;
          drawFittedText(ctx, '-', cx + col.w / 2, pg.y + 14, col.w - 4, 7.8, false, 5.6, 'center');
        }
        cx += col.w;
      }

      const idxDyb = 2 + nSubj;
      // D / Y / B
      ctx.fillStyle = navy;
      drawFittedText(
        ctx,
        `${exItem.total_correct ?? 0}/${exItem.total_wrong ?? 0}/${exItem.total_empty ?? 0}`,
        cx + examCols[idxDyb].w / 2,
        pg.y + 14,
        examCols[idxDyb].w - 4,
        7.5,
        false,
        5.5,
        'center'
      );
      cx += examCols[idxDyb].w;

      // Top. Net
      ctx.fillStyle = navy;
      drawFittedText(
        ctx,
        Number(exItem.total_net ?? 0).toFixed(2),
        cx + examCols[idxDyb + 1].w / 2,
        pg.y + 14,
        examCols[idxDyb + 1].w - 4,
        8.0,
        true,
        5.8,
        'center'
      );
      cx += examCols[idxDyb + 1].w;

      // LGS Puan
      ctx.fillStyle = indigo;
      drawFittedText(
        ctx,
        Number(exItem.lgs_score ?? 100).toFixed(2),
        cx + examCols[idxDyb + 2].w / 2,
        pg.y + 14,
        examCols[idxDyb + 2].w - 4,
        8.2,
        true,
        6.0,
        'center'
      );
      cx += examCols[idxDyb + 2].w;

      // Dilim %
      const pct = Number(exItem.percentile_estimate ?? 99.99);
      ctx.fillStyle = pct <= 10 ? green : navy;
      drawFittedText(
        ctx,
        `%${pct.toFixed(2)}`,
        cx + examCols[idxDyb + 3].w / 2,
        pg.y + 14,
        examCols[idxDyb + 3].w - 4,
        7.6,
        true,
        5.6,
        'center'
      );

      pg.y += exRowH;
    });
  }

  return pg.finish();
}
