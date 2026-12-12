import { api } from '../api.js';
import { escapeHtml, formatDate, navigateTo, openModal, showToast, state } from '../app.js';

export async function renderReports(container) {
  let exams = [];
  try {
    exams = await api.getExams();
    state.exams = exams;
  } catch (err) {
    showToast(err.message, 'error');
  }

  if (exams.length === 0) {
    container.innerHTML = `
      <section class="card">
        <div class="empty-state">
          <strong>Henüz Sınav Yok</strong>
          <p>Raporları görüntülemek için önce bir sınav oluşturup optik form okutun.</p>
          <button type="button" class="btn btn-primary" id="rep-goto-exams">Sınavlara Git</button>
        </div>
      </section>`;
    document.getElementById('rep-goto-exams')?.addEventListener('click', () =>
      navigateTo('exams-scan', { examsScanSubTab: 'exams' })
    );
    return;
  }

  const activeSubTab = state.reportsSubTab === 'combined' ? 'combined' : 'single';
  state.reportsSubTab = activeSubTab;

  container.innerHTML = `
    <div class="view-stack">
      <div class="segmented-tabs" role="tablist" aria-label="Rapor Türü">
        <button type="button" class="seg-btn ${activeSubTab === 'single' ? 'active' : ''}" data-rep-tab="single">
          📊 Tek Sınav Raporu
        </button>
        <button type="button" class="seg-btn ${activeSubTab === 'combined' ? 'active' : ''}" data-rep-tab="combined">
          🔗 Sözel + Sayısal Birleşik LGS
        </button>
      </div>
      <div id="rep-tab-panel"></div>
    </div>
  `;

  const panelEl = document.getElementById('rep-tab-panel');
  const tabBtns = container.querySelectorAll('[data-rep-tab]');

  async function switchTab(tab) {
    state.reportsSubTab = tab;
    tabBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.repTab === tab);
    });
    if (tab === 'combined') {
      await renderCombinedReportTab(panelEl, exams);
    } else {
      await renderSingleReportTab(panelEl, exams);
    }
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.repTab;
      if (next !== state.reportsSubTab) {
        switchTab(next);
      }
    });
  });

  await switchTab(activeSubTab);
}

/* ==========================================================================
   Tek Sınav Raporu Sekmesi
   ========================================================================== */

async function renderSingleReportTab(container, exams) {
  let selectedExamId =
    state.selectedReportExamId && exams.some((e) => Number(e.id) === Number(state.selectedReportExamId))
      ? Number(state.selectedReportExamId)
      : Number(exams[0].id);

  container.innerHTML = `
    <div class="view-stack">
      <section class="card">
        <div class="form-grid form-grid-2" style="align-items:end;">
          <div class="field">
            <label for="rep-exam-select">Raporlanacak Sınav</label>
            <select id="rep-exam-select" class="select">
              ${exams
                .map(
                  (ex) =>
                    `<option value="${ex.id}" ${Number(ex.id) === selectedExamId ? 'selected' : ''}>${escapeHtml(ex.name)} (${escapeHtml(formatDate(ex.exam_date))})</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="btn-row">
            <button type="button" id="rep-csv-btn" class="btn btn-soft btn-block">
              📥 CSV Dışa Aktar
            </button>
          </div>
        </div>
      </section>

      <div id="rep-body">
        <div class="loading-state"><div class="spinner"></div><p>Rapor hesaplanıyor...</p></div>
      </div>
    </div>
  `;

  const selectEl = document.getElementById('rep-exam-select');
  const csvBtn = document.getElementById('rep-csv-btn');
  const bodyEl = document.getElementById('rep-body');

  csvBtn?.addEventListener('click', async () => {
    const examId = Number(selectEl.value);
    if (typeof api.downloadExamCsv === 'function') {
      await runWithButtonBusy(csvBtn, 'Hazırlanıyor...', async () => {
        await api.downloadExamCsv(examId);
        showToast('Sınav CSV dosyası indirildi', 'success');
      });
    } else if (typeof api.getExamCsvUrl === 'function') {
      window.open(api.getExamCsvUrl(examId), '_blank', 'noopener');
    }
  });

  async function loadExamReport(examId) {
    state.selectedReportExamId = examId;
    bodyEl.innerHTML = `<div class="loading-state"><div class="spinner"></div><p>Rapor yükleniyor...</p></div>`;

    try {
      const report = await api.getExamReport(examId);
      renderSingleReportContent(bodyEl, report, examId);
    } catch (err) {
      bodyEl.innerHTML = `
        <section class="card">
          <div class="empty-state">
            <p>${escapeHtml(err.message)}</p>
          </div>
        </section>`;
    }
  }

  selectEl.addEventListener('change', () => {
    loadExamReport(Number(selectEl.value));
  });

  await loadExamReport(selectedExamId);
}

function renderSingleReportContent(container, report, examId) {
  const sortedResults = sortRankings(extractRankings(report));
  if (sortedResults.length === 0) {
    container.innerHTML = `
      <section class="card">
        <div class="empty-state">
          <strong>Bu sınav için henüz okunmuş kağıt yok</strong>
          <p>Canlı kamera veya fotoğrafla form okutup kaydettikten sonra analizler burada oluşur.</p>
          <button type="button" class="btn btn-primary" id="rep-start-scan">📷 Optik Okumaya Başla</button>
        </div>
      </section>`;
    document.getElementById('rep-start-scan')?.addEventListener('click', () =>
      navigateTo('exams-scan', { examsScanSubTab: 'scanner', selectedExamId: examId })
    );
    return;
  }

  const summary = report.summary || report.exam_summary || {};
  const scoringMode = summary.scoring_mode || report.scoring_mode || 'reference_sd';
  const participantCount = summary.participant_count ?? summary.total_students ?? sortedResults.length;
  const avgLgs =
    summary.avg_lgs_score ??
    summary.average_lgs_score ??
    sortedResults.reduce((acc, r) => acc + Number(r.lgs_score || 0), 0) / sortedResults.length;
  const maxLgs =
    summary.max_lgs_score ??
    summary.highest_lgs_score ??
    Math.max(...sortedResults.map((r) => Number(r.lgs_score || 0)));
  const avgNet =
    summary.avg_total_net ??
    summary.average_total_net ??
    summary.avg_net ??
    sortedResults.reduce((acc, r) => acc + Number(r.total_net || 0), 0) / sortedResults.length;

  const sectionAverages = extractSectionAverages(report, sortedResults);
  const classAverages = Array.isArray(report.class_averages) ? report.class_averages : [];
  const itemAnalysis = extractItemAnalysis(report);

  container.innerHTML = `
    <div class="view-stack">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Genel LGS Sınav Özeti</h2>
            <p class="card-subtitle">${escapeHtml(report.exam?.name || summary.exam_name || report.exam_name || '')}</p>
          </div>
          <div class="badge-row">
            <span class="badge badge-secondary">Taban 180 – Tavan 500</span>
            ${renderScoringModeBadge(scoringMode)}
            <span class="badge badge-primary">${participantCount} Katılımcı</span>
          </div>
        </div>
        <div class="grid-2 grid-4-desktop">
          <div class="kpi-card">
            <span class="kpi-label">Katılımcı</span>
            <span class="kpi-value">${participantCount}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Ortalama LGS</span>
            <span class="kpi-value kpi-accent">${Number(avgLgs).toFixed(2)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">En Yüksek LGS</span>
            <span class="kpi-value">${Number(maxLgs).toFixed(2)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Ortalama Net</span>
            <span class="kpi-value">${Number(avgNet).toFixed(2)}</span>
          </div>
        </div>
      </section>

      ${renderSectionStatsTableCard(sectionAverages, scoringMode)}

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Ders Bazlı Ortalama Net Grafiği</h2>
            <p class="card-subtitle">Tüm katılımcıların derslere göre ortalama netleri</p>
          </div>
        </div>
        ${renderSectionNetBarSvg(sectionAverages)}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Öğrenci Sıralama &amp; Puan Tablosu</h2>
            <p class="card-subtitle">Ders bazlı Z-Puanı / SP detayı ve karne PDF için satırdaki butonları kullanın</p>
          </div>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Öğrenci</th>
                <th>No</th>
                <th>Sınıf</th>
                <th>Kit.</th>
                <th>D</th>
                <th>Y</th>
                <th>B</th>
                <th>Top. Net</th>
                <th>LGS Puan</th>
                <th>Dilim</th>
                <th>Detay / Karne</th>
              </tr>
            </thead>
            <tbody>
              ${sortedResults
                .map((r, idx) => {
                  const resId = r.result_id || r.id;
                  const studentName = resolveStudentName(r, idx);
                  const stNo = r.student_no || r.detected_student_no || '—';
                  const pct = Number(r.percentile_estimate ?? r.percentile ?? 0).toFixed(2);
                  return `
                    <tr>
                      <td><strong>${r.rank ?? idx + 1}</strong></td>
                      <td><strong>${escapeHtml(studentName)}</strong></td>
                      <td>${escapeHtml(stNo)}</td>
                      <td>${escapeHtml(r.class_name || '—')}</td>
                      <td><span class="badge">${escapeHtml(r.booklet || 'A')}</span></td>
                      <td style="color:var(--success); font-weight:700;">${r.total_correct ?? 0}</td>
                      <td style="color:var(--danger); font-weight:700;">${r.total_wrong ?? 0}</td>
                      <td>${r.total_empty ?? 0}</td>
                      <td><strong>${Number(r.total_net || 0).toFixed(2)}</strong></td>
                      <td><strong style="color:var(--primary);">${Number(r.lgs_score || 0).toFixed(2)}</strong></td>
                      <td>%${pct}</td>
                      <td>
                        <div class="table-action-row">
                          <button type="button" class="btn btn-outline btn-sm" data-single-detail="${idx}">Detay</button>
                          ${
                            resId
                              ? `<button type="button" class="btn btn-soft btn-sm" data-single-pdf="${resId}">PDF</button>`
                              : ''
                          }
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      ${renderClassAveragesCard(classAverages, sectionAverages)}
      ${renderItemAnalysisCard(itemAnalysis)}
    </div>
  `;

  container.querySelectorAll('[data-single-detail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.singleDetail);
      const r = sortedResults[idx];
      if (!r) return;
      const resId = r.result_id || r.id;
      openStudentDetailModal({
        studentRow: r,
        rankIndex: r.rank ?? idx + 1,
        sectionAverages,
        scoringMode,
        isCombined: false,
        onDownloadPdf: resId ? () => triggerSingleResultPdf(resId) : null,
      });
    });
  });

  container.querySelectorAll('[data-single-pdf]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const resId = Number(btn.dataset.singlePdf);
      await runWithButtonBusy(btn, '...', () => triggerSingleResultPdf(resId));
    });
  });
}

async function triggerSingleResultPdf(resultId) {
  if (typeof api.downloadResultPdf === 'function') {
    await api.downloadResultPdf(resultId);
    showToast('Karne PDF indirildi', 'success');
  } else if (typeof api.getResultPdfUrl === 'function') {
    window.open(api.getResultPdfUrl(resultId), '_blank', 'noopener');
  }
}

/* ==========================================================================
   Sözel + Sayısal Birleşik LGS Sekmesi
   ========================================================================== */

function classifyExamSession(exam) {
  const haystack = `${exam.template_type || ''} ${exam.name || ''}`.toLocaleLowerCase('tr-TR');
  const norm = haystack
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ç/g, 'c');

  if (norm.includes('sozel') && !norm.includes('sayisal')) return 'sozel';
  if (norm.includes('sayisal') && !norm.includes('sozel')) return 'sayisal';

  const sections = Array.isArray(exam.sections) ? exam.sections : [];
  if (sections.length > 0) {
    const keys = sections.map((s) => String(s.key || '').toLowerCase());
    const hasSozel = keys.some((k) => ['turkce', 'inkilap', 'din', 'ingilizce'].includes(k));
    const hasSayisal = keys.some((k) => ['matematik', 'fen'].includes(k));
    if (hasSozel && !hasSayisal) return 'sozel';
    if (hasSayisal && !hasSozel) return 'sayisal';
  }
  return null;
}

async function renderCombinedReportTab(container, exams) {
  const sozelDefault =
    (state.combinedSozelExamId && exams.some((e) => Number(e.id) === Number(state.combinedSozelExamId))
      ? Number(state.combinedSozelExamId)
      : null) ??
    exams.find((e) => classifyExamSession(e) === 'sozel')?.id ??
    exams[0].id;

  const sayisalDefault =
    (state.combinedSayisalExamId && exams.some((e) => Number(e.id) === Number(state.combinedSayisalExamId))
      ? Number(state.combinedSayisalExamId)
      : null) ??
    exams.find((e) => classifyExamSession(e) === 'sayisal' && Number(e.id) !== Number(sozelDefault))?.id ??
    exams.find((e) => Number(e.id) !== Number(sozelDefault))?.id ??
    exams[0].id;

  const sozelOrdered = [
    ...exams.filter((e) => classifyExamSession(e) === 'sozel'),
    ...exams.filter((e) => classifyExamSession(e) !== 'sozel'),
  ];
  const sayisalOrdered = [
    ...exams.filter((e) => classifyExamSession(e) === 'sayisal'),
    ...exams.filter((e) => classifyExamSession(e) !== 'sayisal'),
  ];

  container.innerHTML = `
    <div class="view-stack">
      <section class="card combined-selector-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Sözel + Sayısal Birleşik LGS Hesaplama</h2>
            <p class="card-subtitle">İki oturumu öğrenci bazında eşleştirip 180–500 standart sapmalı tam LGS puanı hesaplayın.</p>
          </div>
          <span class="badge badge-secondary">Taban 180 – Tavan 500</span>
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="comb-sozel-select">📘 Sözel Sınavı Seç</label>
            <select id="comb-sozel-select" class="select">
              ${sozelOrdered
                .map(
                  (ex) =>
                    `<option value="${ex.id}" ${Number(ex.id) === Number(sozelDefault) ? 'selected' : ''}>${escapeHtml(ex.name)} (${escapeHtml(formatDate(ex.exam_date))})</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="comb-sayisal-select">📐 Sayısal Sınavı Seç</label>
            <select id="comb-sayisal-select" class="select">
              ${sayisalOrdered
                .map(
                  (ex) =>
                    `<option value="${ex.id}" ${Number(ex.id) === Number(sayisalDefault) ? 'selected' : ''}>${escapeHtml(ex.name)} (${escapeHtml(formatDate(ex.exam_date))})</option>`
                )
                .join('')}
            </select>
          </div>
        </div>

        <div class="btn-row" style="margin-top:12px;">
          <button type="button" id="comb-calc-btn" class="btn btn-primary">
            🔗 Birleşik LGS Raporu Hesapla
          </button>
          <button type="button" id="comb-csv-btn" class="btn btn-soft">
            📥 Birleşik CSV İndir
          </button>
        </div>
      </section>

      <div id="comb-body">
        <div class="empty-state card">
          <strong>Birleşik Rapor Hazır</strong>
          <p>Sözel ve Sayısal sınavlarını seçip "Birleşik LGS Raporu Hesapla" butonuna basın.</p>
        </div>
      </div>
    </div>
  `;

  const sozelSel = document.getElementById('comb-sozel-select');
  const sayisalSel = document.getElementById('comb-sayisal-select');
  const calcBtn = document.getElementById('comb-calc-btn');
  const csvBtn = document.getElementById('comb-csv-btn');
  const bodyEl = document.getElementById('comb-body');

  async function calculateCombined() {
    const sozelId = Number(sozelSel.value);
    const sayisalId = Number(sayisalSel.value);
    state.combinedSozelExamId = sozelId;
    state.combinedSayisalExamId = sayisalId;

    if (sozelId === sayisalId && exams.length > 1) {
      showToast('Farklı bir Sözel ve Sayısal sınav seçmeniz önerilir.', 'warning');
    }

    bodyEl.innerHTML = `<div class="loading-state"><div class="spinner"></div><p>Birleşik LGS raporu hesaplanıyor...</p></div>`;
    try {
      const report = await api.getCombinedExamReport(sozelId, sayisalId);
      renderCombinedReportContent(bodyEl, report, sozelId, sayisalId);
    } catch (err) {
      bodyEl.innerHTML = `
        <section class="card">
          <div class="empty-state">
            <strong>Birleşik Rapor Hesaplanamadı</strong>
            <p>${escapeHtml(err.message)}</p>
          </div>
        </section>`;
    }
  }

  calcBtn?.addEventListener('click', () => runWithButtonBusy(calcBtn, 'Hesaplanıyor...', calculateCombined));

  csvBtn?.addEventListener('click', async () => {
    const sozelId = Number(sozelSel.value);
    const sayisalId = Number(sayisalSel.value);
    await runWithButtonBusy(csvBtn, 'İndiriliyor...', async () => {
      await api.downloadCombinedCsv(sozelId, sayisalId);
      showToast('Birleşik LGS CSV indirildi', 'success');
    });
  });

  if (Number(sozelDefault) !== Number(sayisalDefault)) {
    await calculateCombined();
  }
}

function renderCombinedReportContent(container, report, sozelId, sayisalId) {
  const sortedResults = sortRankings(extractRankings(report));
  if (sortedResults.length === 0) {
    container.innerHTML = `
      <section class="card">
        <div class="empty-state">
          <strong>Birleştirilecek Okunmuş Form Bulunamadı</strong>
          <p>Seçilen Sözel ve Sayısal sınavlarında kayıtlı öğrenci sonucu bulunmuyor.</p>
        </div>
      </section>`;
    return;
  }

  const summary = report.summary || report.exam_summary || {};
  const scoringMode = summary.scoring_mode || report.scoring_mode || 'reference_sd';
  const participantCount = summary.participant_count ?? summary.total_students ?? sortedResults.length;
  const fullAttendanceCount =
    summary.full_attendance_count ??
    summary.full_participation_count ??
    sortedResults.filter((r) => isFullAttendance(r)).length;

  const avgLgs =
    summary.avg_lgs_score ??
    summary.average_lgs_score ??
    sortedResults.reduce((acc, r) => acc + Number(r.lgs_score || 0), 0) / sortedResults.length;
  const maxLgs =
    summary.max_lgs_score ??
    summary.highest_lgs_score ??
    Math.max(...sortedResults.map((r) => Number(r.lgs_score || 0)));

  const sozelNets = sortedResults.map((r) => r.sozel_net).filter((v) => v !== null && v !== undefined);
  const sayisalNets = sortedResults.map((r) => r.sayisal_net).filter((v) => v !== null && v !== undefined);
  const avgSozelNet =
    summary.avg_sozel_net ??
    summary.average_sozel_net ??
    (sozelNets.length ? sozelNets.reduce((a, b) => a + Number(b), 0) / sozelNets.length : 0);
  const avgSayisalNet =
    summary.avg_sayisal_net ??
    summary.average_sayisal_net ??
    (sayisalNets.length ? sayisalNets.reduce((a, b) => a + Number(b), 0) / sayisalNets.length : 0);

  const sectionAverages = extractSectionAverages(report, sortedResults);
  const classAverages = Array.isArray(report.class_averages) ? report.class_averages : [];
  const itemAnalysis = extractItemAnalysis(report);

  container.innerHTML = `
    <div class="view-stack">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Birleşik LGS Sınav Özeti</h2>
            <p class="card-subtitle">${escapeHtml(summary.exam_name || report.exam_name || 'Sözel + Sayısal Tam LGS')}</p>
          </div>
          <div class="badge-row">
            <span class="badge badge-secondary">Taban 180 – Tavan 500</span>
            ${renderScoringModeBadge(scoringMode)}
            <span class="badge badge-attendance-full">${fullAttendanceCount} / ${participantCount} Tam Katılım</span>
          </div>
        </div>
        <div class="grid-2 grid-5-desktop">
          <div class="kpi-card">
            <span class="kpi-label">Katılımcı / Tam Katılım</span>
            <span class="kpi-value">${participantCount} <span class="kpi-sub">/ ${fullAttendanceCount}</span></span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Ortalama LGS (180-500)</span>
            <span class="kpi-value kpi-accent">${Number(avgLgs).toFixed(2)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">En Yüksek LGS</span>
            <span class="kpi-value">${Number(maxLgs).toFixed(2)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Ort. Sözel Net</span>
            <span class="kpi-value">${Number(avgSozelNet).toFixed(2)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Ort. Sayısal Net</span>
            <span class="kpi-value">${Number(avgSayisalNet).toFixed(2)}</span>
          </div>
        </div>
      </section>

      ${renderSectionStatsTableCard(sectionAverages, scoringMode)}

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Ders Bazlı Ortalama Net Grafiği</h2>
            <p class="card-subtitle">6 LGS dersinin birleşik ortalama net dağılımı</p>
          </div>
        </div>
        ${renderSectionNetBarSvg(sectionAverages)}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Birleşik Öğrenci Sıralaması</h2>
            <p class="card-subtitle">Sözel + Sayısal oturumları birleştirilmiş 180–500 LGS başarı sırası</p>
          </div>
          <button type="button" id="comb-inline-csv-btn" class="btn btn-soft btn-sm">📥 Birleşik CSV İndir</button>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Öğrenci</th>
                <th>Katılım</th>
                <th>Sözel Net</th>
                <th>Sayısal Net</th>
                <th>Top. Net</th>
                <th>LGS Puanı</th>
                <th>Dilim</th>
                <th>Detay / Karne PDF</th>
              </tr>
            </thead>
            <tbody>
              ${sortedResults
                .map((r, idx) => {
                  const studentName = resolveStudentName(r, idx);
                  const stNo = r.student_no || r.detected_student_no || '';
                  const subMeta = [stNo, r.class_name].filter((v) => v && v !== '—').join(' • ');
                  const attLabel = resolveAttendanceLabel(r);
                  const full = isFullAttendance(r);
                  const sozelDisp =
                    r.sozel_net !== null && r.sozel_net !== undefined ? Number(r.sozel_net).toFixed(2) : '—';
                  const sayisalDisp =
                    r.sayisal_net !== null && r.sayisal_net !== undefined ? Number(r.sayisal_net).toFixed(2) : '—';
                  const pct = Number(r.percentile_estimate ?? r.percentile ?? 0).toFixed(2);
                  const studentKey = resolveStudentKey(r);

                  return `
                    <tr>
                      <td><strong>${r.rank ?? idx + 1}</strong></td>
                      <td>
                        <strong>${escapeHtml(studentName)}</strong>
                        ${subMeta ? `<div class="table-subtext">${escapeHtml(subMeta)}</div>` : ''}
                      </td>
                      <td>
                        <span class="badge ${full ? 'badge-attendance-full' : 'badge-attendance-partial'}">
                          ${escapeHtml(attLabel)}
                        </span>
                      </td>
                      <td>${sozelDisp}</td>
                      <td>${sayisalDisp}</td>
                      <td><strong>${Number(r.total_net || 0).toFixed(2)}</strong></td>
                      <td><strong style="color:var(--primary);">${Number(r.lgs_score || 0).toFixed(2)}</strong></td>
                      <td>%${pct}</td>
                      <td>
                        <div class="table-action-row">
                          <button type="button" class="btn btn-outline btn-sm" data-comb-detail="${idx}">Detay</button>
                          <button type="button" class="btn btn-soft btn-sm" data-comb-pdf="${escapeHtml(studentKey)}">Karne PDF</button>
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      ${renderClassAveragesCard(classAverages, sectionAverages)}
      ${renderItemAnalysisCard(itemAnalysis, 'Birleşik Madde Analizi (Soru Başarı Oranları)')}
    </div>
  `;

  document.getElementById('comb-inline-csv-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    await runWithButtonBusy(btn, 'İndiriliyor...', async () => {
      await api.downloadCombinedCsv(sozelId, sayisalId);
      showToast('Birleşik LGS CSV indirildi', 'success');
    });
  });

  container.querySelectorAll('[data-comb-detail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.combDetail);
      const r = sortedResults[idx];
      if (!r) return;
      const studentKey = resolveStudentKey(r);
      openStudentDetailModal({
        studentRow: r,
        rankIndex: r.rank ?? idx + 1,
        sectionAverages,
        scoringMode,
        isCombined: true,
        onDownloadPdf: () => triggerCombinedStudentPdf(sozelId, sayisalId, studentKey),
      });
    });
  });

  container.querySelectorAll('[data-comb-pdf]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const studentKey = btn.dataset.combPdf;
      await runWithButtonBusy(btn, '...', () => triggerCombinedStudentPdf(sozelId, sayisalId, studentKey));
    });
  });
}

async function triggerCombinedStudentPdf(sozelId, sayisalId, studentKey) {
  await api.downloadCombinedStudentPdf(sozelId, sayisalId, studentKey);
  showToast('Birleşik LGS karne PDF indirildi', 'success');
}

/* ==========================================================================
   Paylaşılan Kartlar & Öğrenci Standart Sapma / Z-SP Detay Modalı
   ========================================================================== */

function renderScoringModeBadge(scoringMode) {
  const isGroup = scoringMode === 'group_sd';
  return `<span class="badge ${isGroup ? 'badge-primary' : 'badge-warning'}">${
    isGroup ? 'Grup Standart Sapmalı' : 'MEB Referans Sapmalı'
  }</span>`;
}

function renderSectionStatsTableCard(sectionAverages, scoringMode) {
  if (!sectionAverages || sectionAverages.length === 0) return '';

  return `
    <section class="card sd-table-card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Ders Bazlı Standart Sapma (σ) &amp; 1 Net Değeri</h2>
          <p class="card-subtitle">
            ${
              scoringMode === 'group_sd'
                ? 'Katılımcı dağılımından hesaplanan ortalama (μ), standart sapma (σ) ve 1 net puan karşılığı'
                : 'Katılım yetersiz veya sapma düşük olduğu için MEB referans ortalaması ve standart sapması uygulanıyor'
            }
          </p>
        </div>
        ${renderScoringModeBadge(scoringMode)}
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Ders</th>
              <th>Katsayı</th>
              <th>Ort. Net (μ)</th>
              <th>Std Sapma (σ)</th>
              <th>1 Net Puanı</th>
              <th>Başarı %</th>
            </tr>
          </thead>
          <tbody>
            ${sectionAverages
              .map((s) => {
                const oneNetStr =
                  s.pointPerNet !== null && s.pointPerNet !== undefined
                    ? `<span class="sd-highlight">+${Number(s.pointPerNet).toFixed(2)} p</span>`
                    : '—';
                const pct = Math.min(100, Math.max(0, Number(s.successRate || 0)));
                return `
                  <tr>
                    <td><strong>${escapeHtml(s.name)}</strong></td>
                    <td>${Number(s.coefficient || 1).toFixed(1)}x</td>
                    <td><strong>${Number(s.meanNet ?? s.avgNet ?? 0).toFixed(2)}</strong></td>
                    <td>${Number(s.stdDev || 0).toFixed(2)}</td>
                    <td>${oneNetStr}</td>
                    <td>%${pct.toFixed(1)}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderClassAveragesCard(classAverages, sectionAverages) {
  if (!Array.isArray(classAverages) || classAverages.length === 0) return '';

  return `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Sınıf Ortalamaları</h2>
          <p class="card-subtitle">Sınıflara göre LGS puan ve net karşılaştırması</p>
        </div>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Sınıf</th>
              <th>Öğrenci</th>
              <th>Ort. LGS</th>
              <th>En Yüksek</th>
              <th>Ort. Net</th>
              ${sectionAverages.map((s) => `<th>${escapeHtml(s.name)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${classAverages
              .map((c) => {
                const secNets = c.section_avg_nets || {};
                return `
                  <tr>
                    <td><strong>${escapeHtml(c.class_name || 'Sınıfsız')}</strong></td>
                    <td>${c.student_count ?? 0}</td>
                    <td><strong style="color:var(--primary);">${Number(c.avg_lgs_score || 0).toFixed(2)}</strong></td>
                    <td>${Number(c.max_lgs_score || 0).toFixed(2)}</td>
                    <td><strong>${Number(c.avg_total_net || 0).toFixed(2)}</strong></td>
                    ${sectionAverages
                      .map((s) => {
                        const val = secNets[s.key];
                        return `<td>${val !== undefined && val !== null ? Number(val).toFixed(2) : '—'}</td>`;
                      })
                      .join('')}
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderItemAnalysisCard(itemAnalysis, title = 'Madde Analizi (Soru Başarı Oranları)') {
  return `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(title)}</h2>
          <p class="card-subtitle">Her sorunun doğru yanıtlanma yüzdesi</p>
        </div>
      </div>
      ${
        !itemAnalysis || itemAnalysis.length === 0
          ? `<div class="empty-state" style="padding:12px;"><p>Madde analizi verisi bulunamadı (cevap anahtarı tanımlı olduğundan emin olun).</p></div>`
          : `<div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Ders</th>
                    <th>Soru</th>
                    <th>Cevap</th>
                    <th>Doğru</th>
                    <th>Yanlış</th>
                    <th>Boş</th>
                    <th style="min-width:130px;">Başarı %</th>
                  </tr>
                </thead>
                <tbody>
                  ${itemAnalysis
                    .map((item) => {
                      const rate = Number(item.correct_rate ?? item.success_rate ?? item.percentage ?? 0);
                      const pctVal =
                        rate <= 1 && rate > 0 && item.correct_rate !== undefined && !item.is_percent ? rate * 100 : rate;
                      const cleanPct = Math.min(100, Math.max(0, pctVal));
                      const barColor =
                        cleanPct >= 70 ? 'var(--success)' : cleanPct >= 40 ? 'var(--primary)' : 'var(--danger)';
                      return `
                        <tr>
                          <td>${escapeHtml(item.section_name || item.section_key || '')}</td>
                          <td><strong>${item.question_number ?? item.number}</strong></td>
                          <td><span class="badge badge-primary">${escapeHtml(item.correct_choice || item.correct_answer || item.answer || '—')}</span></td>
                          <td>${item.correct_count ?? 0}</td>
                          <td>${item.wrong_count ?? 0}</td>
                          <td>${item.empty_count ?? 0}</td>
                          <td>
                            <div style="display:flex; align-items:center; gap:8px;">
                              <div class="progress-track" style="flex:1;">
                                <div class="progress-fill" style="width:${cleanPct.toFixed(0)}%; background:${barColor};"></div>
                              </div>
                              <span style="font-weight:700; min-width:38px;">%${cleanPct.toFixed(0)}</span>
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>
  `;
}

function openStudentDetailModal({ studentRow, rankIndex, sectionAverages, scoringMode, isCombined, onDownloadPdf }) {
  const studentName = resolveStudentName(studentRow, (rankIndex || 1) - 1);
  const stNo = studentRow.student_no || studentRow.detected_student_no || '—';
  const className = studentRow.class_name || '—';
  const pct = Number(studentRow.percentile_estimate ?? studentRow.percentile ?? 0).toFixed(2);
  const secScores = studentRow.section_scores || {};

  // Bölüm sırasını sectionAverages ile hizala; eksik kalan anahtarları da ekle
  const avgByKey = new Map(sectionAverages.map((s) => [s.key, s]));
  const orderedKeys = [];
  sectionAverages.forEach((s) => {
    if (s.key && !orderedKeys.includes(s.key)) orderedKeys.push(s.key);
  });
  Object.keys(secScores).forEach((k) => {
    if (!orderedKeys.includes(k)) orderedKeys.push(k);
  });

  const rowsHtml = orderedKeys
    .map((key) => {
      const sc = secScores[key];
      const avgInfo = avgByKey.get(key);
      if (!sc && !avgInfo) return '';
      const name = sc?.name || avgInfo?.name || key;
      const correct = sc?.correct ?? 0;
      const wrong = sc?.wrong ?? 0;
      const net = Number(sc?.net ?? 0);
      const mean = Number(sc?.mean ?? avgInfo?.meanNet ?? avgInfo?.avgNet ?? 0);
      const std = Number(sc?.std ?? avgInfo?.stdDev ?? 0);
      const zScore =
        sc?.z_score !== undefined && sc?.z_score !== null
          ? Number(sc.z_score)
          : std > 0
          ? (Math.max(0, net) - mean) / std
          : 0;
      const sp =
        sc?.sp !== undefined && sc?.sp !== null ? Number(sc.sp) : 50.0 + 10.0 * zScore;
      const contrib = Number(sc?.weighted_contribution ?? 0);
      const zClass = zScore > 0.005 ? 'z-pos' : zScore < -0.005 ? 'z-neg' : '';
      const zSign = zScore > 0 ? '+' : '';

      return `
        <tr>
          <td><strong>${escapeHtml(name)}</strong></td>
          <td style="color:var(--success); font-weight:700;">${correct}</td>
          <td style="color:var(--danger); font-weight:700;">${wrong}</td>
          <td><strong>${net.toFixed(2)}</strong></td>
          <td>${mean.toFixed(2)}</td>
          <td>${std.toFixed(2)}</td>
          <td><span class="${zClass}">${zSign}${zScore.toFixed(2)}</span></td>
          <td><strong>${sp.toFixed(2)}</strong></td>
          <td><span class="sd-highlight">+${contrib.toFixed(2)}</span></td>
        </tr>
      `;
    })
    .filter(Boolean)
    .join('');

  const attLabel = isCombined ? resolveAttendanceLabel(studentRow) : null;
  const fullAtt = isCombined ? isFullAttendance(studentRow) : true;

  const html = `
    <div class="view-stack">
      <div class="detail-modal-header">
        <div>
          <div class="detail-student-name">${escapeHtml(studentName)}</div>
          <div class="card-subtitle">
            No: ${escapeHtml(stNo)} • Sınıf: ${escapeHtml(className)} • Sıra: #${rankIndex}
            ${!isCombined ? ` • Kitapçık: ${escapeHtml(studentRow.booklet || 'A')}` : ''}
          </div>
        </div>
        <div class="badge-row">
          <span class="badge badge-secondary">Taban 180 – Tavan 500</span>
          ${renderScoringModeBadge(scoringMode)}
          ${
            attLabel
              ? `<span class="badge ${fullAtt ? 'badge-attendance-full' : 'badge-attendance-partial'}">${escapeHtml(attLabel)}</span>`
              : ''
          }
        </div>
      </div>

      <div class="detail-modal-kpis">
        <div class="kpi-card">
          <span class="kpi-label">LGS Puanı</span>
          <span class="kpi-value kpi-accent">${Number(studentRow.lgs_score || 0).toFixed(2)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Yüzdelik Dilim</span>
          <span class="kpi-value">%${pct}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Toplam Net</span>
          <span class="kpi-value">${Number(studentRow.total_net || 0).toFixed(2)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">D / Y / B</span>
          <span class="kpi-value" style="font-size:1.15rem;">
            ${studentRow.total_correct ?? 0} / ${studentRow.total_wrong ?? 0} / ${studentRow.total_empty ?? 0}
          </span>
        </div>
      </div>

      <div class="table-scroll">
        <table class="data-table sd-detail-table">
          <thead>
            <tr>
              <th>Ders</th>
              <th>Doğru</th>
              <th>Yanlış</th>
              <th>Net</th>
              <th>Grup Ort.</th>
              <th>Std Sapma</th>
              <th>Z-Puanı</th>
              <th>Standart Puan (SP)</th>
              <th>LGS Puan Katkısı</th>
            </tr>
          </thead>
          <tbody>
            ${
              rowsHtml ||
              `<tr><td colspan="9" style="text-align:center;">Ders bazlı puan ayrıntısı bulunamadı.</td></tr>`
            }
          </tbody>
        </table>
      </div>

      <div class="btn-row" style="justify-content:flex-end;">
        ${
          onDownloadPdf
            ? `<button type="button" id="modal-download-pdf-btn" class="btn btn-primary">📄 Karne PDF İndir</button>`
            : ''
        }
      </div>
    </div>
  `;

  openModal(`${studentName} — Standart Sapma & LGS Detayı`, html, (bodyEl) => {
    const pdfBtn = bodyEl.querySelector('#modal-download-pdf-btn');
    if (pdfBtn && onDownloadPdf) {
      pdfBtn.addEventListener('click', () =>
        runWithButtonBusy(pdfBtn, 'PDF Hazırlanıyor...', onDownloadPdf)
      );
    }
  });
}

/* ==========================================================================
   Veri Çıkarma ve Yardımcı Fonksiyonlar
   ========================================================================== */

function extractRankings(report) {
  if (Array.isArray(report?.rankings)) return report.rankings;
  if (Array.isArray(report?.results)) return report.results;
  if (Array.isArray(report?.students)) return report.students;
  return [];
}

function sortRankings(results) {
  return [...results].sort((a, b) => Number(b.lgs_score || 0) - Number(a.lgs_score || 0));
}

function resolveStudentName(r, idx) {
  return (
    r.student_name ||
    [r.first_name, r.last_name].filter(Boolean).join(' ') ||
    `Öğrenci #${r.detected_student_no || r.student_no || idx + 1}`
  );
}

function resolveStudentKey(r) {
  if (r.student_key) return String(r.student_key);
  if (r.student_id !== undefined && r.student_id !== null) return `id:${r.student_id}`;
  return `no:${r.student_no || r.detected_student_no || r.result_id || ''}`;
}

function resolveAttendanceLabel(r) {
  if (r.attendance_status) return r.attendance_status;
  const hasSozel = r.sozel_net !== null && r.sozel_net !== undefined;
  const hasSayisal = r.sayisal_net !== null && r.sayisal_net !== undefined;
  if (hasSozel && hasSayisal) return 'Tam Katılım';
  if (hasSozel) return 'Sadece Sözel';
  if (hasSayisal) return 'Sadece Sayısal';
  return 'Kısmi Katılım';
}

function isFullAttendance(r) {
  const lbl = resolveAttendanceLabel(r).toLocaleLowerCase('tr-TR');
  return lbl.includes('tam');
}

function computeSampleStdFromResults(results, key) {
  const vals = results
    .map((r) => r.section_scores?.[key])
    .filter((sc) => sc && sc.net !== undefined)
    .map((sc) => Math.max(0, Number(sc.net || 0)));
  if (vals.length < 2) return 0;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / vals.length;
  return Math.sqrt(variance);
}

function extractPointPerNetFromResults(results, key) {
  for (const r of results) {
    const sc = r.section_scores?.[key];
    if (sc && sc.point_per_net !== undefined && sc.point_per_net !== null) {
      return Number(sc.point_per_net);
    }
  }
  return null;
}

function extractSectionAverages(report, results) {
  const mapEntry = (key, s) => {
    const secKey = s.key || key || s.name;
    const avgNet = Number(s.avg_net ?? s.average_net ?? s.mean_net ?? s.net ?? 0);
    const meanNet = Number(s.mean_net ?? s.avg_net ?? s.average_net ?? s.net ?? 0);
    const maxQ = Number(s.question_count || 20);
    const stdDev =
      s.std_dev !== undefined && s.std_dev !== null
        ? Number(s.std_dev)
        : s.std !== undefined && s.std !== null
        ? Number(s.std)
        : computeSampleStdFromResults(results, secKey);
    const pointPerNet =
      s.point_per_net !== undefined && s.point_per_net !== null
        ? Number(s.point_per_net)
        : extractPointPerNetFromResults(results, secKey);
    const successRate =
      s.success_rate !== undefined && s.success_rate !== null
        ? Number(s.success_rate)
        : maxQ > 0
        ? (Math.max(0, avgNet) / maxQ) * 100
        : 0;

    return {
      key: secKey,
      name: s.name || s.section_name || secKey,
      coefficient: Number(s.coefficient ?? 1.0),
      avgNet,
      meanNet,
      stdDev,
      pointPerNet,
      successRate,
      maxQ,
    };
  };

  if (Array.isArray(report.section_averages) && report.section_averages.length > 0) {
    return report.section_averages.map((s) => mapEntry(s.key, s));
  }
  if (report.section_averages && typeof report.section_averages === 'object') {
    return Object.entries(report.section_averages).map(([k, s]) => mapEntry(k, s));
  }

  const accMap = new Map();
  results.forEach((r) => {
    const secs = r.section_scores || {};
    Object.entries(secs).forEach(([k, s]) => {
      if (!s) return;
      const key = s.key || k || s.name;
      if (!accMap.has(key)) {
        accMap.set(key, {
          key,
          name: s.name || key,
          coefficient: Number(s.coefficient ?? 1.0),
          totalNet: 0,
          count: 0,
          maxQ: Number(s.question_count || 20),
          stdDev: s.std ?? null,
          pointPerNet: s.point_per_net ?? null,
        });
      }
      const entry = accMap.get(key);
      entry.totalNet += Number(s.net || 0);
      entry.count += 1;
    });
  });

  return Array.from(accMap.values()).map((a) => {
    const avg = a.count ? a.totalNet / a.count : 0;
    return {
      key: a.key,
      name: a.name,
      coefficient: a.coefficient,
      avgNet: avg,
      meanNet: avg,
      stdDev: a.stdDev !== null ? Number(a.stdDev) : computeSampleStdFromResults(results, a.key),
      pointPerNet: a.pointPerNet !== null ? Number(a.pointPerNet) : null,
      successRate: a.maxQ > 0 ? (Math.max(0, avg) / a.maxQ) * 100 : 0,
      maxQ: a.maxQ,
    };
  });
}

function extractItemAnalysis(report) {
  if (Array.isArray(report.item_analysis)) return report.item_analysis;
  if (Array.isArray(report.question_analysis)) return report.question_analysis;
  if (report.item_analysis && typeof report.item_analysis === 'object') {
    const flat = [];
    Object.entries(report.item_analysis).forEach(([secKey, items]) => {
      if (Array.isArray(items)) {
        items.forEach((it) => flat.push({ section_key: secKey, ...it }));
      }
    });
    return flat;
  }
  return [];
}

function renderSectionNetBarSvg(sectionAverages) {
  if (!sectionAverages || sectionAverages.length === 0) {
    return `<div class="empty-state" style="padding:12px;"><p>Ders net verisi bulunamadı.</p></div>`;
  }

  const W = 540;
  const rowH = 38;
  const padL = 128;
  const padR = 54;
  const padT = 10;
  const H = padT + sectionAverages.length * rowH + 12;
  const barAreaW = W - padL - padR;

  const palette = ['#0d9488', '#2563eb', '#7c3aed', '#d97706', '#16a34a', '#db2777'];

  return `
    <svg class="svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ders Bazlı Ortalama Net Grafiği">
      ${sectionAverages
        .map((s, idx) => {
          const y = padT + idx * rowH;
          const maxQ = Math.max(1, s.maxQ || 20);
          const ratio = Math.min(1, Math.max(0, s.avgNet / maxQ));
          const bw = Math.max(4, ratio * barAreaW);
          const color = palette[idx % palette.length];
          const label = (s.name || '').slice(0, 16);
          return `
            <text x="${padL - 8}" y="${y + 20}" text-anchor="end" font-size="12" font-weight="600" fill="currentColor">${escapeHtml(label)}</text>
            <rect x="${padL}" y="${y + 7}" width="${barAreaW}" height="18" rx="9" fill="currentColor" fill-opacity="0.09"/>
            <rect x="${padL}" y="${y + 7}" width="${bw.toFixed(1)}" height="18" rx="9" fill="${color}"/>
            <text x="${padL + barAreaW + 8}" y="${y + 20}" text-anchor="start" font-size="12" font-weight="700" fill="currentColor">${s.avgNet.toFixed(2)}</text>
          `;
        })
        .join('')}
    </svg>
  `;
}

async function runWithButtonBusy(btn, busyText, fn) {
  if (!btn) return fn();
  const prevText = btn.textContent;
  btn.disabled = true;
  btn.textContent = busyText;
  try {
    return await fn();
  } catch (err) {
    showToast(err.message || 'İşlem başarısız oldu', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = prevText;
  }
}
