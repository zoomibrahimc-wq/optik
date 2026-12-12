import { api } from '../api.js';
import { closeModal, escapeHtml, formatDate, navigateTo, openModal, registerCleanup, showToast, state } from '../app.js';

function stripStudentNoNoise(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[?_\-\s]+|[?_\-\s]+$/g, '');
}

function matchStudentBucketClient(candidates, cleaned) {
  if (!Array.isArray(candidates) || candidates.length === 0 || !cleaned) return null;

  const cleanedLower = cleaned.toLowerCase();
  const exact = candidates.find((s) => String(s.student_no || '').trim().toLowerCase() === cleanedLower);
  if (exact) return exact;

  const hasWildcard = cleaned.includes('?') || cleaned.includes('_');
  if (!hasWildcard) {
    const digitsOnly = cleaned.replace(/\D/g, '');
    if (digitsOnly) {
      const targetNum = digitsOnly.replace(/^0+/, '') || '0';
      const numericMatches = candidates.filter((s) => {
        const sDigits = String(s.student_no || '')
          .trim()
          .replace(/\D/g, '');
        return sDigits && (sDigits.replace(/^0+/, '') || '0') === targetNum;
      });
      if (numericMatches.length > 0) return numericMatches[0];
    }
    return null;
  }

  const patternChars = cleaned.replace(/_/g, '?').replace(/[^0-9?]/g, '');
  const knownDigits = (patternChars.match(/[0-9]/g) || []).length;
  if (patternChars.includes('?') && knownDigits >= 2 && patternChars.length >= 2) {
    const regexStr =
      '^' +
      patternChars
        .split('')
        .map((ch) => (ch === '?' ? '[0-9]' : ch))
        .join('') +
      '$';
    const regex = new RegExp(regexStr);
    const wildMatches = candidates.filter((s) => {
      const sDigits = String(s.student_no || '')
        .trim()
        .replace(/\D/g, '');
      if (!sDigits) return false;
      if (regex.test(sDigits)) return true;
      if (sDigits.length < patternChars.length) {
        return regex.test(sDigits.padStart(patternChars.length, '0'));
      }
      return false;
    });
    if (wildMatches.length === 1) return wildMatches[0];
  }

  return null;
}

function findMatchingStudent(studentsList, rawNo, schoolId = null) {
  const cleaned = stripStudentNoNoise(rawNo);
  if (!cleaned || !Array.isArray(studentsList) || studentsList.length === 0) return null;
  if (schoolId !== null && schoolId !== undefined) {
    const schoolBucket = studentsList.filter((s) => Number(s.school_id) === Number(schoolId));
    const hit = matchStudentBucketClient(schoolBucket, cleaned);
    if (hit) return hit;
  }
  return matchStudentBucketClient(studentsList, cleaned);
}

function detectScannerSessionRole(ex) {
  const st = String(ex?.session_type || '').toLowerCase();
  if (st === 'sozel' || st === 'sayisal') return st;
  const hay = `${ex?.template_type || ''} ${ex?.name || ''}`.toLocaleLowerCase('tr-TR');
  if (hay.includes('sözel') || hay.includes('sozel')) return 'sozel';
  if (hay.includes('sayısal') || hay.includes('sayisal')) return 'sayisal';
  return 'single';
}

export async function renderScanner(container) {
  const [examsRes, studentsRes] = await Promise.allSettled([
    api.getExams(),
    api.getStudents(),
  ]);

  const exams = examsRes.status === 'fulfilled' && Array.isArray(examsRes.value) ? examsRes.value : [];
  const students = studentsRes.status === 'fulfilled' && Array.isArray(studentsRes.value) ? studentsRes.value : [];

  if (exams.length === 0) {
    container.innerHTML = `
      <section class="card">
        <div class="empty-state">
          <strong>Henüz Sınav Yok</strong>
          <p>Optik okuma yapabilmek için önce bir sınav oluşturup cevap anahtarını tanımlayın.</p>
          <button type="button" class="btn btn-primary" id="sc-goto-exams">Sınav Oluştur</button>
        </div>
      </section>`;
    document.getElementById('sc-goto-exams')?.addEventListener('click', () =>
      navigateTo('exams-scan', { examsScanSubTab: 'exams' })
    );
    return;
  }

  let selectedExamId =
    state.selectedExamId && exams.some((e) => Number(e.id) === Number(state.selectedExamId))
      ? Number(state.selectedExamId)
      : Number(exams[0].id);

  let currentExam = exams.find((e) => Number(e.id) === selectedExamId) || exams[0];
  let scanMode = currentExam.template_mode === 'generic_calibrated' ? 'generic_calibrated' : 'live_template';

  const camState = {
    stream: null,
    autoScan: false,
    intervalId: null,
    inFlight: false,
    captureCanvas: document.createElement('canvas'),
  };

  let lastScanResult = null;
  let editableAnswers = {};
  let selectedStudentId = '';
  let detectedStudentNo = '';
  let selectedBooklet = 'A';
  let showAllAnswers = false;
  let committedResult = null;
  let autoMatchedByNo = false;
  const scannedStudentIds = new Set();
  let scannedTotalCount = 0;

  function stopCamera() {
    if (camState.intervalId) {
      clearInterval(camState.intervalId);
      camState.intervalId = null;
    }
    camState.autoScan = false;
    if (camState.stream) {
      camState.stream.getTracks().forEach((t) => t.stop());
      camState.stream = null;
    }
  }

  registerCleanup(stopCamera);

  container.innerHTML = `
    <div class="view-stack">
      <!-- Sınav ve Okuma Modu Seçimi -->
      <section class="card">
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="sc-exam-select">Aktif Sınav</label>
            <select id="sc-exam-select" class="select">
              ${exams
                .map(
                  (ex) =>
                    `<option value="${ex.id}" ${Number(ex.id) === selectedExamId ? 'selected' : ''}>${escapeHtml(ex.name)} • ${escapeHtml(formatDate(ex.exam_date))} (${
                      ex.template_mode === 'generic_calibrated'
                        ? 'Hazır Form'
                        : `A4 ${Number(ex.template_forms_per_page || 1)}'li`
                    })</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="field">
            <label>Okuma Modu</label>
            <div class="segmented-tabs" style="padding:3px;">
              <button type="button" class="seg-btn ${scanMode === 'live_template' ? 'active' : ''}" data-scan-mode="live_template">
                📷 Canlı Kamera
              </button>
              <button type="button" class="seg-btn ${scanMode === 'generic_calibrated' ? 'active' : ''}" data-scan-mode="generic_calibrated">
                🎯 Hazır Optik
              </button>
            </div>
          </div>
        </div>

        <div id="sc-session-toggle-wrap"></div>
        <div id="sc-scanned-progress" style="margin-top:8px;"></div>
      </section>

      <!-- Kamera & Dosya Okuma Alanı -->
      <section class="card" id="sc-capture-card">
        <div class="card-header">
          <div>
            <h2 class="card-title" id="sc-mode-title">
              ${scanMode === 'live_template' ? 'Mod 1: Canlı Kamera (4 Köşe İşaretli)' : 'Mod 2: Hazır Kalibre Optik Oku'}
            </h2>
            <p class="card-subtitle" id="sc-mode-desc">
              ${
                scanMode === 'live_template'
                  ? 'Formun 4 köşe siyah karesini rehber çerçeveye hizalayın'
                  : 'Kalibre edilmiş hazır optik formun net fotoğrafını çekin veya yükleyin'
              }
            </p>
          </div>
        </div>

        <!-- Canlı Kamera Görüntüsü -->
        <div class="camera-viewport" id="sc-viewport">
          <video id="sc-video" class="camera-video" autoplay playsinline muted></video>
          <div class="camera-overlay">
            <div class="guide-frame">
              <div class="guide-corner tl"></div>
              <div class="guide-corner tr"></div>
              <div class="guide-corner bl"></div>
              <div class="guide-corner br"></div>
              <div id="sc-laser" class="scan-laser hidden"></div>
            </div>
            <div class="camera-hud-top">
              <span id="sc-hud-status" class="hud-pill">Kamera kapalı</span>
              <span id="sc-hud-exam-name" class="hud-pill">${escapeHtml(currentExam.name).slice(0, 22)} • ${escapeHtml(formatDate(currentExam.exam_date))}</span>
            </div>
            <div class="camera-hud-bottom">
              <span class="hud-pill">4 köşeyi çerçeveye sığdırın</span>
            </div>
          </div>
          <div id="sc-cam-placeholder" class="camera-placeholder">
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
              <circle cx="12" cy="13" r="4"></circle>
            </svg>
            <strong>Canlı Kamera Hazır</strong>
            <span style="font-size:0.82rem; opacity:0.85;">Kamerayı başlatabilir veya doğrudan fotoğraf yükleyebilirsiniz.</span>
            <button type="button" id="sc-start-cam-btn" class="btn btn-primary">Kamerayı Başlat</button>
          </div>
        </div>

        <!-- Kamera Kontrolleri & Her Zaman Aktif Fallback -->
        <div class="view-stack" style="margin-top:12px;">
          <div id="sc-auto-row" class="switch-row ${scanMode === 'live_template' ? '' : 'hidden'}">
            <div>
              <strong style="font-size:0.9rem;">Otomatik Canlı Tara (900ms)</strong>
              <div style="font-size:0.76rem; color:var(--text-muted);">Form algılandığında otomatik okur ve duraklar</div>
            </div>
            <label class="switch">
              <input type="checkbox" id="sc-auto-toggle" />
              <span class="switch-slider"></span>
            </label>
          </div>

          <div class="form-grid form-grid-2">
            <button type="button" id="sc-snap-btn" class="btn btn-primary btn-lg" disabled>
              📸 Tek Kare Yakala &amp; Oku
            </button>
            <label class="btn btn-soft btn-lg" style="cursor:pointer; text-align:center;">
              🖼️ Fotoğraftan Yükle / Çek
              <input id="sc-file-fallback" type="file" accept="image/*" capture="environment" class="hidden" />
            </label>
          </div>
        </div>
      </section>

      <!-- Okuma Sonucu, Düzeltme & Kaydet Paneli -->
      <section id="sc-result-panel" class="hidden"></section>

      <!-- Kaydedilen Sonuç Özeti -->
      <section id="sc-commit-panel" class="hidden"></section>
    </div>
  `;

  const videoEl = document.getElementById('sc-video');
  const placeholderEl = document.getElementById('sc-cam-placeholder');
  const hudStatusEl = document.getElementById('sc-hud-status');
  const laserEl = document.getElementById('sc-laser');
  const snapBtn = document.getElementById('sc-snap-btn');
  const autoToggle = document.getElementById('sc-auto-toggle');
  const autoRow = document.getElementById('sc-auto-row');
  const resultPanel = document.getElementById('sc-result-panel');
  const commitPanel = document.getElementById('sc-commit-panel');

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Tarayıcı canlı kamera API desteklemiyor; Fotoğraftan Yükle butonunu kullanın.', 'warning');
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });
      camState.stream = stream;
      videoEl.srcObject = stream;
      await videoEl.play();
      placeholderEl.classList.add('hidden');
      snapBtn.disabled = false;
      hudStatusEl.textContent = 'Kamera Aktif';
      hudStatusEl.classList.remove('scanning');
    } catch (err) {
      showToast('Kamera açılamadı: İzin verin veya Fotoğraftan Yükle kullanın.', 'warning');
    }
  }

  function setAutoScan(enabled) {
    if (camState.intervalId) {
      clearInterval(camState.intervalId);
      camState.intervalId = null;
    }
    camState.autoScan = enabled;
    autoToggle.checked = enabled;
    laserEl.classList.toggle('hidden', !enabled);

    if (enabled) {
      if (!camState.stream) {
        startCamera().then(() => {
          if (camState.stream) startAutoLoop();
          else setAutoScan(false);
        });
      } else {
        startAutoLoop();
      }
    } else {
      hudStatusEl.textContent = camState.stream ? 'Kamera Aktif' : 'Kamera kapalı';
      hudStatusEl.classList.remove('scanning');
    }
  }

  function startAutoLoop() {
    hudStatusEl.textContent = 'Canlı Tarama Açık...';
    hudStatusEl.classList.add('scanning');
    camState.intervalId = setInterval(() => {
      if (!camState.autoScan || camState.inFlight || !camState.stream) return;
      captureAndSend(true);
    }, 900);
  }

  async function captureAndSend(isAuto = false) {
    if (!videoEl.videoWidth || !videoEl.videoHeight) return;
    const canvas = camState.captureCanvas;
    const maxW = 1280;
    const scale = Math.min(1, maxW / videoEl.videoWidth);
    canvas.width = Math.round(videoEl.videoWidth * scale);
    canvas.height = Math.round(videoEl.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    if (!blob) return;
    await sendImageForScan(blob, 'camera_frame.jpg', isAuto);
  }

  async function sendImageForScan(fileOrBlob, filename, isAuto = false) {
    if (camState.inFlight) return;
    camState.inFlight = true;
    if (!isAuto) {
      hudStatusEl.textContent = 'Okunuyor...';
      snapBtn.disabled = true;
    }

    try {
      const res =
        scanMode === 'generic_calibrated'
          ? await api.scanGeneric(selectedExamId, fileOrBlob, filename)
          : await api.scanLive(selectedExamId, fileOrBlob, filename);

      if (!res || res.ok === false) {
        if (!isAuto) {
          showToast(res?.message || 'Form hizalanamadı. Işık ve 4 köşeyi kontrol edin.', 'warning');
        }
        return;
      }

      // Başarılı okuma: otomatik taramayı duraklat ve sonucu göster
      if (isAuto) {
        setAutoScan(false);
        playBeep();
      }
      applyScanResponse(res);
      showToast('Optik form başarıyla okundu!', 'success');
    } catch (err) {
      if (!isAuto) showToast(err.message, 'error');
    } finally {
      camState.inFlight = false;
      if (camState.stream) snapBtn.disabled = false;
      if (!camState.autoScan) {
        hudStatusEl.textContent = camState.stream ? 'Kamera Aktif' : 'Kamera kapalı';
      }
    }
  }

  function renderScannedProgressBar() {
    const progEl = document.getElementById('sc-scanned-progress');
    if (!progEl) return;
    progEl.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding:6px 10px; border-radius:10px; background:var(--surface-soft, rgba(148,163,184,0.12)); font-size:0.8rem;">
        <span>📋 <strong>Bu Sınavda Okunan:</strong> ${scannedTotalCount} Kağıt • <strong>${scannedStudentIds.size}</strong> / ${students.length} Öğrenci Okundu</span>
        ${
          scannedStudentIds.size > 0
            ? `<span class="badge badge-success">✅ ${scannedStudentIds.size} Okundu</span>`
            : `<span class="badge badge-secondary">Henüz okuma yok</span>`
        }
      </div>
    `;
  }

  function buildStudentSelectOptionsHtml() {
    const formatOpt = (st, isDone) => {
      const prefix = isDone ? '✅ ' : '';
      const suffix = isDone ? ' — Okundu' : '';
      return `<option value="${st.id}" ${String(st.id) === String(selectedStudentId) ? 'selected' : ''}>${prefix}#${escapeHtml(st.student_no)} - ${escapeHtml(st.first_name)} ${escapeHtml(st.last_name)} (${escapeHtml(st.class_name || '')})${suffix}</option>`;
    };

    const baseOpt = `<option value="" ${!selectedStudentId ? 'selected' : ''}>-- Misafir / Eşleşmedi --</option>`;
    if (scannedStudentIds.size === 0) {
      return `${baseOpt}${students.map((st) => formatOpt(st, false)).join('')}`;
    }

    const unscanned = students.filter((st) => !scannedStudentIds.has(Number(st.id)));
    const scanned = students.filter((st) => scannedStudentIds.has(Number(st.id)));
    return `
      ${baseOpt}
      ${
        unscanned.length
          ? `<optgroup label="Okunmamış Öğrenciler (${unscanned.length})">${unscanned.map((st) => formatOpt(st, false)).join('')}</optgroup>`
          : ''
      }
      ${
        scanned.length
          ? `<optgroup label="✅ Okundu (${scanned.length})">${scanned.map((st) => formatOpt(st, true)).join('')}</optgroup>`
          : ''
      }
    `;
  }

  function updateStudentStatusNotice() {
    const statusEl = resultPanel.querySelector('#res-student-status');
    if (!statusEl) return;
    if (!selectedStudentId) {
      statusEl.innerHTML = `<span style="color:var(--text-muted);">ℹ️ Öğrenci seçilmedi — listeden seçebilir veya daha sonra Raporlar'dan atayabilirsiniz.</span>`;
      return;
    }
    if (scannedStudentIds.has(Number(selectedStudentId))) {
      statusEl.innerHTML = `<span style="color:var(--warning); font-weight:600;">⚠️ Bu öğrencinin kağıdı bu sınavda daha önce okutuldu (kaydederseniz önceki okuma güncellenir).</span>`;
      return;
    }
    if (autoMatchedByNo) {
      statusEl.innerHTML = `<span style="color:var(--success); font-weight:600;">✓ Öğrenci numarasından otomatik eşleştirildi</span>`;
      return;
    }
    statusEl.innerHTML = `<span style="color:var(--success); font-weight:600;">✓ Öğrenci seçili</span>`;
  }

  async function refreshScannedStatus(examId) {
    try {
      const report = await api.getExamReport(examId);
      if (Number(examId) !== Number(selectedExamId)) return;
      scannedStudentIds.clear();
      const rankings = Array.isArray(report?.rankings) ? report.rankings : [];
      scannedTotalCount = rankings.length;
      rankings.forEach((r) => {
        if (r.student_id !== null && r.student_id !== undefined) {
          scannedStudentIds.add(Number(r.student_id));
        }
      });
    } catch (_) {
      if (Number(examId) !== Number(selectedExamId)) return;
      scannedStudentIds.clear();
      scannedTotalCount = 0;
    }
    renderScannedProgressBar();
    const selEl = resultPanel.querySelector('#res-student-select');
    if (selEl && !resultPanel.classList.contains('hidden')) {
      selEl.innerHTML = buildStudentSelectOptionsHtml();
      selEl.value = selectedStudentId;
      updateStudentStatusNotice();
    }
  }

  function applyScanResponse(res) {
    lastScanResult = res;
    committedResult = null;
    commitPanel.classList.add('hidden');
    editableAnswers = JSON.parse(JSON.stringify(res.answers || {}));
    detectedStudentNo = res.detected_student_no || '';
    selectedBooklet = (res.booklet || 'A').toUpperCase();
    autoMatchedByNo = false;

    if (res.matched_student?.id) {
      selectedStudentId = String(res.matched_student.id);
      autoMatchedByNo = true;
    } else if (detectedStudentNo) {
      const found = findMatchingStudent(students, detectedStudentNo, currentExam?.school_id);
      selectedStudentId = found ? String(found.id) : '';
      autoMatchedByNo = Boolean(found);
    } else {
      selectedStudentId = '';
    }

    renderScanResultPanel();
    resultPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderScanResultPanel() {
    if (!lastScanResult) return;
    resultPanel.classList.remove('hidden');

    const suspects = Array.isArray(lastScanResult.low_confidence_questions)
      ? lastScanResult.low_confidence_questions
      : [];

    // MULTI veya ? olan soruları da şüpheli listesine dahil et (çift eklemeden)
    const suspectKeys = new Set(suspects.map((s) => `${s.section_key}:${s.question_number}`));
    const extraMulti = [];
    Object.entries(editableAnswers).forEach(([secKey, qMap]) => {
      Object.entries(qMap || {}).forEach(([qNum, val]) => {
        const norm = normalizeAnswerValue(val);
        if ((norm === 'MULTI' || val === '?') && !suspectKeys.has(`${secKey}:${qNum}`)) {
          extraMulti.push({
            section_key: secKey,
            section_name: getSectionName(secKey),
            question_number: Number(qNum),
            detected: val,
            reason: 'Çift / belirsiz işaretleme',
          });
        }
      });
    });
    const allSuspects = [...suspects, ...extraMulti];

    const keyInfo = resolveAnswerKeyForBooklet(currentExam?.answer_key_json, selectedBooklet);
    const liveStats = computeLiveStats(editableAnswers, keyInfo.resolvedMap, keyInfo.hasBookletKey);
    const legendHtml = buildLegendHtml(liveStats, keyInfo, selectedBooklet);

    const confPct = Math.round(Number(lastScanResult.confidence_score ?? 1) * 100);
    const confBadgeClass = confPct >= 85 ? 'badge-success' : confPct >= 65 ? 'badge-warning' : 'badge-danger';

    const overlaySrc = lastScanResult.debug_overlay_b64
      ? lastScanResult.debug_overlay_b64.startsWith('data:')
        ? lastScanResult.debug_overlay_b64
        : `data:image/jpeg;base64,${lastScanResult.debug_overlay_b64}`
      : '';
    const warpedSrc = lastScanResult.warped_image_b64
      ? lastScanResult.warped_image_b64.startsWith('data:')
        ? lastScanResult.warped_image_b64
        : `data:image/jpeg;base64,${lastScanResult.warped_image_b64}`
      : '';
    const hasLiveCanvas = Boolean(warpedSrc && lastScanResult.layout_json?.sections?.length);

    resultPanel.className = 'card';
    resultPanel.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">Okuma Sonucu &amp; Kontrol</h2>
          <p class="card-subtitle">${escapeHtml(lastScanResult.message || 'Kontrol edip öğrenci verisine kaydedin')}</p>
        </div>
        <span class="badge ${confBadgeClass}">Güven: %${confPct}</span>
      </div>

      <div class="view-stack">
        ${legendHtml}

        ${
          hasLiveCanvas || overlaySrc
            ? `<div class="debug-preview-wrap">
                <div class="debug-preview-toolbar">
                  <span class="debug-preview-hint">Baloncukları net incelemek için görsele tıklayın veya büyütün</span>
                  <button type="button" id="sc-open-zoom-btn" class="btn btn-soft btn-sm">
                    🔍 Tam Ekran Büyüt &amp; İncele
                  </button>
                </div>
                ${
                  hasLiveCanvas
                    ? `<canvas id="sc-preview-canvas" class="debug-preview-img" title="Tam ekran büyüt &amp; incele"></canvas>`
                    : `<img src="${overlaySrc}" alt="Hizalanmış Optik Önizleme" id="sc-preview-img" class="debug-preview-img" title="Tam ekran büyüt &amp; incele" />`
                }
              </div>`
            : ''
        }

        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="res-student-no">Tespit Edilen Öğrenci No</label>
            <input id="res-student-no" class="input" type="text" value="${escapeHtml(detectedStudentNo)}" placeholder="Örn: 10245" />
          </div>
          <div class="field">
            <label for="res-student-select">Eşleşen Öğrenci (Düzenlenebilir)</label>
            <select id="res-student-select" class="select">
              ${buildStudentSelectOptionsHtml()}
            </select>
            <div id="res-student-status" style="margin-top:5px; font-size:0.78rem;"></div>
          </div>
        </div>

        <div class="field">
          <label>Kitapçık Türü</label>
          <div class="segmented-tabs" style="max-width:240px;">
            <button type="button" class="seg-btn ${selectedBooklet === 'A' ? 'active' : ''}" data-res-bk="A">A Kitapçığı</button>
            <button type="button" class="seg-btn ${selectedBooklet === 'B' ? 'active' : ''}" data-res-bk="B">B Kitapçığı</button>
          </div>
        </div>

        ${
          allSuspects.length > 0
            ? `<div class="view-stack">
                <h3 class="card-title" style="font-size:0.95rem; color:var(--warning);">
                  ⚠️ Şüpheli / Çift İşaretli Sorular (${allSuspects.length})
                </h3>
                ${allSuspects
                  .map((item) => {
                    const qKey = String(item.question_number);
                    const rawVal = editableAnswers[item.section_key]?.[qKey] ?? '';
                    const currentVal = normalizeAnswerValue(rawVal);
                    const choices = getSectionChoices(item.section_key);
                    const rowState = liveStats.rowStates[item.section_key]?.[qKey];
                    return `
                      <div class="suspect-card">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
                          <strong>${escapeHtml(item.section_name || getSectionName(item.section_key))} • Soru ${item.question_number}</strong>
                          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                            ${
                              rowState?.badgeText
                                ? `<span class="correct-hint-badge ${rowState.badgeClass}">${escapeHtml(rowState.badgeText)}</span>`
                                : ''
                            }
                            <span class="badge badge-warning">${escapeHtml(item.reason || item.detected || 'Kontrol')}</span>
                          </div>
                        </div>
                        <div class="bubble-group">
                          ${choices
                            .map((ch) => {
                              const isSelected = currentVal === ch;
                              const isHint = !isSelected && rowState?.correctChoice === ch;
                              return `
                            <button type="button" class="bubble-btn ${isSelected ? 'selected' : ''} ${isHint ? 'is-correct-hint' : ''}" data-fix-sec="${escapeHtml(item.section_key)}" data-fix-q="${item.question_number}" data-fix-ch="${ch}">${ch}</button>
                          `;
                            })
                            .join('')}
                          <button type="button" class="bubble-btn clear-btn ${currentVal === '' ? 'selected' : ''}" data-fix-sec="${escapeHtml(item.section_key)}" data-fix-q="${item.question_number}" data-fix-ch="">Boş</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
            : `<div class="badge badge-success" style="padding:9px 12px; border-radius:10px;">
                ✓ Tüm sorular net şekilde okundu, şüpheli işaretleme yok.
              </div>`
        }

        <button type="button" id="toggle-all-answers" class="btn btn-outline btn-sm">
          ${showAllAnswers ? '▲ Tüm Cevapları Gizle' : '▼ Tüm Cevapları İncele / Düzenle'}
        </button>

        <div id="all-answers-box" class="${showAllAnswers ? '' : 'hidden'}">
          ${Object.entries(editableAnswers)
            .map(([secKey, qMap]) => {
              const choices = getSectionChoices(secKey);
              const qNums = Object.keys(qMap || {}).sort((a, b) => Number(a) - Number(b));
              return `
                <div class="ak-section-card">
                  <div class="card-header" style="margin-bottom:6px;">
                    <h4 class="card-title" style="font-size:0.9rem;">${escapeHtml(getSectionName(secKey))}</h4>
                  </div>
                  ${qNums
                    .map((qNum) => {
                      const normVal = normalizeAnswerValue(qMap[qNum]);
                      const rowState = liveStats.rowStates[secKey]?.[String(qNum)] || {};
                      return `
                        <div class="ak-question-row ${rowState.rowClass || ''}">
                          <div class="ak-q-meta">
                            <span class="ak-q-num">${qNum}.</span>
                            ${
                              rowState.badgeText
                                ? `<span class="correct-hint-badge ${rowState.badgeClass || ''}">${escapeHtml(rowState.badgeText)}</span>`
                                : ''
                            }
                          </div>
                          <div class="bubble-group">
                            ${choices
                              .map((ch) => {
                                const isSelected = normVal === ch;
                                const isHint = !isSelected && rowState.correctChoice === ch;
                                return `<button type="button" class="bubble-btn ${isSelected ? 'selected' : ''} ${isHint ? 'is-correct-hint' : ''}" data-fix-sec="${escapeHtml(secKey)}" data-fix-q="${qNum}" data-fix-ch="${ch}">${ch}</button>`;
                              })
                              .join('')}
                            <button type="button" class="bubble-btn clear-btn ${normVal === '' ? 'selected' : ''}" data-fix-sec="${escapeHtml(secKey)}" data-fix-q="${qNum}" data-fix-ch="">Boş</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              `;
            })
            .join('')}
        </div>

        <button type="button" id="sc-commit-btn" class="btn btn-primary btn-lg btn-block">
          ✅ Hesapla &amp; Öğrenci Verisine Kaydet
        </button>
      </div>
    `;

    if (hasLiveCanvas) {
      const previewCanvas = resultPanel.querySelector('#sc-preview-canvas');
      if (previewCanvas) {
        renderLiveColoredCanvas(previewCanvas, warpedSrc, lastScanResult.layout_json, liveStats, editableAnswers);
        const openZoom = () => {
          const liveUrl = previewCanvas.toDataURL('image/jpeg', 0.92);
          openPreviewZoomModal(liveUrl || overlaySrc, legendHtml);
        };
        resultPanel.querySelector('#sc-open-zoom-btn')?.addEventListener('click', openZoom);
        previewCanvas.addEventListener('click', openZoom);
      }
    } else if (overlaySrc) {
      const openZoom = () => openPreviewZoomModal(overlaySrc, legendHtml);
      resultPanel.querySelector('#sc-open-zoom-btn')?.addEventListener('click', openZoom);
      resultPanel.querySelector('#sc-preview-img')?.addEventListener('click', openZoom);
    }

    updateStudentStatusNotice();

    resultPanel.querySelector('#res-student-no')?.addEventListener('input', (e) => {
      detectedStudentNo = e.target.value.trim();
      const found = findMatchingStudent(students, detectedStudentNo, currentExam?.school_id);
      if (found) {
        selectedStudentId = String(found.id);
        autoMatchedByNo = true;
        const sel = resultPanel.querySelector('#res-student-select');
        if (sel) sel.value = selectedStudentId;
      }
      updateStudentStatusNotice();
    });

    resultPanel.querySelector('#res-student-select')?.addEventListener('change', (e) => {
      selectedStudentId = e.target.value;
      autoMatchedByNo = false;
      updateStudentStatusNotice();
    });

    resultPanel.querySelectorAll('[data-res-bk]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedBooklet = btn.dataset.resBk;
        renderScanResultPanel();
      });
    });

    resultPanel.querySelectorAll('[data-fix-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const secKey = btn.dataset.fixSec;
        const q = btn.dataset.fixQ;
        const ch = btn.dataset.fixCh;
        if (!editableAnswers[secKey]) editableAnswers[secKey] = {};
        editableAnswers[secKey][q] = ch;
        renderScanResultPanel();
      });
    });

    resultPanel.querySelector('#toggle-all-answers')?.addEventListener('click', () => {
      showAllAnswers = !showAllAnswers;
      renderScanResultPanel();
    });

    resultPanel.querySelector('#sc-commit-btn')?.addEventListener('click', async () => {
      if (!selectedStudentId) {
        const proceedGuest = window.confirm(
          "Öğrenci seçmediniz! Yine de 'Misafir' olarak kaydetmek istiyor musunuz?\n(İptal derseniz listeden öğrenci seçebilirsiniz; Tamam derseniz daha sonra Raporlar'dan da atayabilirsiniz.)"
        );
        if (!proceedGuest) {
          resultPanel.querySelector('#res-student-select')?.focus();
          return;
        }
      }
      const btn = resultPanel.querySelector('#sc-commit-btn');
      btn.disabled = true;
      try {
        const payload = {
          exam_id: selectedExamId,
          student_id: selectedStudentId ? Number(selectedStudentId) : null,
          detected_student_no: detectedStudentNo,
          booklet: selectedBooklet,
          answers: editableAnswers,
          scan_mode: scanMode,
          confidence_score: Number(lastScanResult.confidence_score ?? 1.0),
        };
        committedResult = await api.commitScan(payload);
        if (committedResult?.student_id !== null && committedResult?.student_id !== undefined) {
          scannedStudentIds.add(Number(committedResult.student_id));
        }
        refreshScannedStatus(selectedExamId);
        showToast('Sonuç hesaplandı ve kaydedildi!', 'success');
        renderCommittedResult();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  function renderCommittedResult() {
    if (!committedResult) return;
    commitPanel.classList.remove('hidden');
    commitPanel.className = 'card';
    const secs = Object.values(committedResult.section_scores || {});
    commitPanel.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">🎉 Kaydedilen LGS Puanı</h2>
          <p class="card-subtitle">${escapeHtml(committedResult.student_name || `Öğrenci No: ${committedResult.detected_student_no || '—'}`)}</p>
        </div>
        <span class="badge badge-success">Kaydedildi</span>
      </div>

      <div class="grid-3" style="margin-bottom:12px;">
        <div class="kpi-card">
          <span class="kpi-label">LGS Puanı</span>
          <span class="kpi-value kpi-accent">${Number(committedResult.lgs_score || 0).toFixed(2)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Toplam Net</span>
          <span class="kpi-value">${Number(committedResult.total_net || 0).toFixed(2)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Tahmini Dilim</span>
          <span class="kpi-value">%${Number(committedResult.percentile_estimate || 0).toFixed(2)}</span>
        </div>
      </div>

      <div class="badge badge-secondary" style="margin-bottom:10px;">
        Doğru: ${committedResult.total_correct ?? 0} • Yanlış: ${committedResult.total_wrong ?? 0} • Boş: ${committedResult.total_empty ?? 0}
      </div>

      ${
        secs.length
          ? `<div class="table-scroll" style="margin-bottom:12px;">
              <table class="data-table">
                <thead>
                  <tr><th>Ders</th><th>D</th><th>Y</th><th>B</th><th>Net</th></tr>
                </thead>
                <tbody>
                  ${secs
                    .map(
                      (s) => `
                    <tr>
                      <td><strong>${escapeHtml(s.name)}</strong></td>
                      <td>${s.correct}</td>
                      <td>${s.wrong}</td>
                      <td>${s.empty}</td>
                      <td><strong>${Number(s.net || 0).toFixed(2)}</strong></td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : ''
      }

      <div class="btn-row">
        <button type="button" id="sc-next-sheet" class="btn btn-primary btn-block">📷 Sonraki Kağıda Geç</button>
        ${
          (committedResult.student_id === null || committedResult.student_id === undefined) && committedResult.id
            ? `<button type="button" id="sc-quick-assign-btn" class="btn btn-soft btn-block">👤 Şimdi Öğrenci Ata</button>`
            : ''
        }
        ${
          committedResult.id
            ? `<button type="button" id="sc-download-karne-pdf" class="btn btn-outline btn-block">📄 Öğrenci Karne PDF İndir</button>`
            : ''
        }
      </div>
    `;

    commitPanel.querySelector('#sc-quick-assign-btn')?.addEventListener('click', () => {
      const modalHtml = `
        <div class="view-stack">
          <div class="field">
            <label for="qa-stu-search">Öğrenci Ara</label>
            <input id="qa-stu-search" class="input" type="text" placeholder="İsim veya öğrenci no ara..." />
          </div>
          <div class="field">
            <label for="qa-stu-select">Öğrenci Seç</label>
            <select id="qa-stu-select" class="select">${buildStudentSelectOptionsHtml()}</select>
          </div>
          <button type="button" id="qa-save-btn" class="btn btn-primary btn-block">💾 Öğrenciye Ata</button>
        </div>
      `;
      openModal('Okunan Sonuca Öğrenci Ata', modalHtml, (bodyEl) => {
        const searchEl = bodyEl.querySelector('#qa-stu-search');
        const selEl = bodyEl.querySelector('#qa-stu-select');
        const saveBtn = bodyEl.querySelector('#qa-save-btn');
        searchEl?.addEventListener('input', () => {
          const q = searchEl.value.trim().toLocaleLowerCase('tr-TR');
          const curVal = selEl.value;
          const matched = students.filter((st) => {
            if (!q) return true;
            return `${st.student_no || ''} ${st.first_name || ''} ${st.last_name || ''} ${st.class_name || ''}`
              .toLocaleLowerCase('tr-TR')
              .includes(q);
          });
          selEl.innerHTML = `<option value="">-- Öğrenci Seçin --</option>${matched
            .map((st) => {
              const isDone = scannedStudentIds.has(Number(st.id));
              return `<option value="${st.id}" ${String(st.id) === String(curVal) ? 'selected' : ''}>${isDone ? '✅ ' : ''}#${escapeHtml(st.student_no)} - ${escapeHtml(st.first_name)} ${escapeHtml(st.last_name)}${isDone ? ' — Okundu' : ''}</option>`;
            })
            .join('')}`;
        });

        saveBtn?.addEventListener('click', async () => {
          if (!selEl.value) {
            showToast('Lütfen bir öğrenci seçin', 'warning');
            return;
          }
          const targetSid = Number(selEl.value);
          saveBtn.disabled = true;
          try {
            let updated;
            try {
              updated = await api.updateExamResult(committedResult.id, { student_id: targetSid });
            } catch (err) {
              if (String(err?.message || '').toLowerCase().includes('zaten kayıtlı')) {
                const okReplace = window.confirm(
                  'Bu öğrencinin bu sınavda zaten kayıtlı bir sonucu var. Eski sonucun üzerine yazılsın mı?'
                );
                if (!okReplace) throw err;
                updated = await api.updateExamResult(committedResult.id, {
                  student_id: targetSid,
                  replace_existing: true,
                });
              } else {
                throw err;
              }
            }
            committedResult = updated;
            if (updated?.student_id != null) {
              scannedStudentIds.add(Number(updated.student_id));
            }
            refreshScannedStatus(selectedExamId);
            closeModal();
            showToast('Öğrenci başarıyla atandı!', 'success');
            renderCommittedResult();
          } catch (err) {
            showToast(err.message || 'Öğrenci atanamadı', 'error');
          } finally {
            saveBtn.disabled = false;
          }
        });
      });
    });

    commitPanel.querySelector('#sc-download-karne-pdf')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      const prev = btn.textContent;
      btn.textContent = 'PDF Hazırlanıyor...';
      try {
        await api.downloadResultPdf(committedResult.id);
        showToast('Karne PDF indirildi', 'success');
      } catch (err) {
        showToast(err.message || 'Karne PDF indirilemedi', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    });

    commitPanel.querySelector('#sc-next-sheet')?.addEventListener('click', () => {
      lastScanResult = null;
      committedResult = null;
      resultPanel.classList.add('hidden');
      commitPanel.classList.add('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    commitPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function getSectionName(secKey) {
    const sec = (currentExam.sections || []).find((s) => s.key === secKey);
    return sec?.name || secKey;
  }

  function getSectionChoices(secKey) {
    const sec = (currentExam.sections || []).find((s) => s.key === secKey);
    if (Array.isArray(sec?.choices) && sec.choices.length) return sec.choices;
    return ['A', 'B', 'C', 'D'];
  }

  function switchActiveExam(nextExamId, resetResults = false) {
    selectedExamId = Number(nextExamId);
    state.selectedExamId = selectedExamId;
    currentExam = exams.find((ex) => Number(ex.id) === selectedExamId) || exams[0];
    const selEl = document.getElementById('sc-exam-select');
    if (selEl && Number(selEl.value) !== selectedExamId) {
      selEl.value = String(selectedExamId);
    }
    const hudExamEl = document.getElementById('sc-hud-exam-name');
    if (hudExamEl) {
      hudExamEl.textContent = `${String(currentExam.name || '').slice(0, 22)} • ${formatDate(currentExam.exam_date)}`;
    }
    const autoMode = currentExam.template_mode === 'generic_calibrated' ? 'generic_calibrated' : 'live_template';
    setScanMode(autoMode);
    renderSessionToggleBar();
    refreshScannedStatus(selectedExamId);
    if (resetResults) {
      lastScanResult = null;
      committedResult = null;
      resultPanel.classList.add('hidden');
      commitPanel.classList.add('hidden');
    } else if (lastScanResult) {
      renderScanResultPanel();
    }
  }

  function renderSessionToggleBar() {
    const wrap = document.getElementById('sc-session-toggle-wrap');
    if (!wrap) return;
    const gid = currentExam?.exam_group_id ? String(currentExam.exam_group_id) : '';
    const siblings = gid ? exams.filter((ex) => String(ex.exam_group_id || '') === gid) : [];
    const soz = siblings.find((ex) => detectScannerSessionRole(ex) === 'sozel');
    const say = siblings.find((ex) => detectScannerSessionRole(ex) === 'sayisal');
    const hasPair = Boolean(gid && soz && say);
    const isGenerated = currentExam && currentExam.template_mode !== 'generic_calibrated';

    if (!hasPair && !isGenerated) {
      wrap.innerHTML = '';
      return;
    }

    const isSoz = hasPair && Number(currentExam.id) === Number(soz.id);
    const isSay = hasPair && Number(currentExam.id) === Number(say.id);
    const curFpp = Number(currentExam?.template_forms_per_page || 1);

    wrap.innerHTML = `
      ${
        hasPair
          ? `<div class="session-toggle-bar">
              <span class="session-toggle-label">2 Oturumlu LGS Oturum Geçişi:</span>
              <div class="segmented-tabs" style="padding:3px;">
                <button type="button" class="seg-btn ${isSoz ? 'active' : ''}" data-session-exam="${soz.id}">
                  📘 Sözel Oturumu Oku
                </button>
                <button type="button" class="seg-btn ${isSay ? 'active' : ''}" data-session-exam="${say.id}">
                  📐 Sayısal Oturumu Oku
                </button>
              </div>
            </div>`
          : ''
      }
      ${
        isGenerated
          ? `<div class="session-toggle-bar" style="${hasPair ? 'margin-top:8px;' : ''}">
              <span class="session-toggle-label">📄 A4 Form Formatı:</span>
              <div class="segmented-tabs" style="padding:3px;">
                ${[1, 2, 4, 6]
                  .map(
                    (fpp) =>
                      `<button type="button" class="seg-btn ${curFpp === fpp ? 'active' : ''}" data-fpp-switch="${fpp}">${fpp}'li</button>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }
    `;

    wrap.querySelectorAll('[data-session-exam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = Number(btn.dataset.sessionExam);
        if (targetId === selectedExamId) return;
        switchActiveExam(targetId, true);
        showToast(
          targetId === Number(soz.id)
            ? 'Sözel oturumu seçildi — kağıtları okuyabilirsiniz'
            : 'Sayısal oturumu seçildi — kağıtları okuyabilirsiniz',
          'info',
          2200
        );
      });
    });

    wrap.querySelectorAll('[data-fpp-switch]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetFpp = Number(btn.dataset.fppSwitch);
        if (targetFpp === Number(currentExam?.template_forms_per_page || 1)) return;
        btn.disabled = true;
        try {
          const updated = await api.updateExamFormsPerPage(currentExam.id, targetFpp);
          const idx = exams.findIndex((ex) => Number(ex.id) === Number(currentExam.id));
          if (idx >= 0) exams[idx] = updated;
          currentExam = updated;
          const opt = document.querySelector(`#sc-exam-select option[value="${updated.id}"]`);
          if (opt) {
            opt.textContent = `${updated.name} • ${formatDate(updated.exam_date)} (A4 ${Number(
              updated.template_forms_per_page || targetFpp
            )}'li)`;
          }
          renderSessionToggleBar();
          showToast(`Form formatı A4 ${targetFpp}'li olarak güncellendi!`, 'success');
        } catch (err) {
          showToast(err.message || 'Form formatı güncellenemedi', 'error');
          btn.disabled = false;
        }
      });
    });
  }

  renderSessionToggleBar();
  refreshScannedStatus(selectedExamId);

  // Olay dinleyicileri
  document.getElementById('sc-exam-select')?.addEventListener('change', (e) => {
    switchActiveExam(Number(e.target.value), false);
  });

  function setScanMode(mode) {
    scanMode = mode;
    container.querySelectorAll('[data-scan-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.scanMode === mode);
    });
    const titleEl = document.getElementById('sc-mode-title');
    const descEl = document.getElementById('sc-mode-desc');
    if (mode === 'live_template') {
      titleEl.textContent = 'Mod 1: Canlı Kamera (4 Köşe İşaretli)';
      descEl.textContent = 'Formun 4 köşe siyah karesini rehber çerçeveye hizalayın';
      autoRow.classList.remove('hidden');
    } else {
      titleEl.textContent = 'Mod 2: Hazır Kalibre Optik Oku';
      descEl.textContent = 'Kalibre edilmiş hazır optik formun net fotoğrafını çekin veya yükleyin';
      autoRow.classList.add('hidden');
      setAutoScan(false);
    }
  }

  container.querySelectorAll('[data-scan-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setScanMode(btn.dataset.scanMode));
  });

  document.getElementById('sc-start-cam-btn')?.addEventListener('click', startCamera);
  autoToggle?.addEventListener('change', (e) => setAutoScan(e.target.checked));
  snapBtn?.addEventListener('click', () => captureAndSend(false));

  document.getElementById('sc-file-fallback')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await sendImageForScan(file, file.name, false);
    e.target.value = '';
  });
}

function normalizeAnswerValue(raw) {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim().toUpperCase();
  if (!s || s === 'EMPTY' || s === 'BOS' || s === '-') return '';
  if (s === 'MULTI' || s === '?' || s.length > 1) return 'MULTI';
  return s;
}

function countAnswerEntries(secMap) {
  if (!secMap || typeof secMap !== 'object') return 0;
  let count = 0;
  Object.values(secMap).forEach((qMap) => {
    if (!qMap || typeof qMap !== 'object') return;
    Object.values(qMap).forEach((ans) => {
      if (ans !== null && ans !== undefined && String(ans).trim() !== '') {
        count += 1;
      }
    });
  });
  return count;
}

function resolveAnswerKeyForBooklet(answerKey, booklet = 'A') {
  if (!answerKey || typeof answerKey !== 'object') {
    return { resolvedMap: {}, hasExamKey: false, hasBookletKey: false };
  }

  let isBookletKeyed = false;
  for (const [k, v] of Object.entries(answerKey)) {
    const upperK = String(k).trim().toUpperCase();
    if (['A', 'B', 'C', 'D'].includes(upperK) && v && typeof v === 'object') {
      const vals = Object.values(v);
      if (vals.length === 0 || vals.some((inner) => inner && typeof inner === 'object')) {
        isBookletKeyed = true;
        break;
      }
    }
  }

  if (isBookletKeyed) {
    const hasExamKey = Object.values(answerKey).some((bkMap) => countAnswerEntries(bkMap) > 0);
    const bk = String(booklet || 'A').trim().toUpperCase();
    let matched = answerKey[bk];
    if (!matched || typeof matched !== 'object') {
      for (const [k, v] of Object.entries(answerKey)) {
        if (String(k).trim().toUpperCase() === bk && v && typeof v === 'object') {
          matched = v;
          break;
        }
      }
    }
    const resolvedMap = matched && typeof matched === 'object' ? matched : {};
    const hasBookletKey = countAnswerEntries(resolvedMap) > 0;
    return { resolvedMap, hasExamKey, hasBookletKey };
  }

  const hasExamKey = countAnswerEntries(answerKey) > 0;
  return { resolvedMap: answerKey, hasExamKey, hasBookletKey: hasExamKey };
}

function computeLiveStats(answersObj, resolvedMap, hasBookletKey) {
  let correct = 0;
  let wrong = 0;
  let empty = 0;
  let multi = 0;
  let marked = 0;
  const rowStates = {};

  Object.entries(answersObj || {}).forEach(([secKey, qMap]) => {
    rowStates[secKey] = {};
    const secKeyMap = resolvedMap?.[secKey] || {};
    Object.entries(qMap || {}).forEach(([qNum, rawVal]) => {
      const qStr = String(qNum);
      const normVal = normalizeAnswerValue(rawVal);

      if (!hasBookletKey) {
        if (normVal === '') {
          empty += 1;
          rowStates[secKey][qStr] = {
            normVal,
            correctChoice: '',
            status: 'empty',
            rowClass: '',
            badgeClass: '',
            badgeText: '',
          };
        } else if (normVal === 'MULTI') {
          multi += 1;
          rowStates[secKey][qStr] = {
            normVal,
            correctChoice: '',
            status: 'multi',
            rowClass: 'ak-q-multi',
            badgeClass: 'is-multi',
            badgeText: '⚠ Çift',
          };
        } else {
          marked += 1;
          rowStates[secKey][qStr] = {
            normVal,
            correctChoice: '',
            status: 'marked',
            rowClass: '',
            badgeClass: '',
            badgeText: '',
          };
        }
        return;
      }

      const rawCorrect = secKeyMap[qStr] ?? secKeyMap[Number(qNum)] ?? '';
      const correctChoice = String(rawCorrect || '').trim().toUpperCase();

      if (normVal === '') {
        empty += 1;
        rowStates[secKey][qStr] = {
          normVal,
          correctChoice,
          status: 'empty',
          rowClass: 'ak-q-empty',
          badgeClass: 'is-empty',
          badgeText: correctChoice ? `○ Boş (Doğru: ${correctChoice})` : '○ Boş',
        };
      } else if (normVal === 'MULTI') {
        multi += 1;
        rowStates[secKey][qStr] = {
          normVal,
          correctChoice,
          status: 'multi',
          rowClass: 'ak-q-multi',
          badgeClass: 'is-multi',
          badgeText: correctChoice ? `⚠ Çift (Doğru: ${correctChoice})` : '⚠ Çift',
        };
      } else if (correctChoice === 'IPTAL' || correctChoice === '*') {
        correct += 1;
        rowStates[secKey][qStr] = {
          normVal,
          correctChoice,
          status: 'correct',
          rowClass: 'ak-q-correct',
          badgeClass: 'is-correct',
          badgeText: '✓ Doğru (İptal)',
        };
      } else if (!correctChoice) {
        marked += 1;
        rowStates[secKey][qStr] = {
          normVal,
          correctChoice: '',
          status: 'unkeyed',
          rowClass: '',
          badgeClass: '',
          badgeText: '',
        };
      } else if (normVal === correctChoice) {
        correct += 1;
        rowStates[secKey][qStr] = {
          normVal,
          correctChoice,
          status: 'correct',
          rowClass: 'ak-q-correct',
          badgeClass: 'is-correct',
          badgeText: '✓ Doğru',
        };
      } else {
        wrong += 1;
        rowStates[secKey][qStr] = {
          normVal,
          correctChoice,
          status: 'wrong',
          rowClass: 'ak-q-wrong',
          badgeClass: 'is-wrong',
          badgeText: `✗ Yanlış (Doğru: ${correctChoice})`,
        };
      }
    });
  });

  return { correct, wrong, empty, multi, marked, rowStates };
}

function buildLegendHtml(stats, keyInfo, booklet) {
  if (!keyInfo.hasBookletKey) {
    const infoMsg = keyInfo.hasExamKey
      ? `ℹ️ ${escapeHtml(booklet)} kitapçığı için cevap anahtarı tanımlı değil; yalnızca işaretlenenler gösteriliyor`
      : 'ℹ️ Sınavda cevap anahtarı tanımlı değil; yalnızca işaretlenenler gösteriliyor';
    return `
      <div class="scan-legend-bar" id="sc-legend-bar">
        <span class="legend-chip is-info">${infoMsg}</span>
        <span class="legend-chip is-green">🟢 İşaretli: <strong>${stats.marked}</strong></span>
        <span class="legend-chip is-amber">🟡 Boş: <strong>${stats.empty}</strong></span>
        ${stats.multi > 0 ? `<span class="legend-chip is-purple">🟣 Çift: <strong>${stats.multi}</strong></span>` : ''}
      </div>
    `;
  }

  return `
    <div class="scan-legend-bar" id="sc-legend-bar">
      <span class="legend-chip is-green">🟢 Doğru: <strong>${stats.correct}</strong></span>
      <span class="legend-chip is-red">🔴 Yanlış: <strong>${stats.wrong}</strong></span>
      <span class="legend-chip is-amber">🟡 Boş: <strong>${stats.empty}</strong></span>
      <span class="legend-chip is-purple">🟣 Çift: <strong>${stats.multi}</strong></span>
      <span class="legend-chip is-blue">🔵 Doğru Şık</span>
    </div>
  `;
}

function openPreviewZoomModal(imageSrc, legendHtml) {
  const modalHtml = `
    <div class="zoom-modal-shell">
      <div class="zoom-controls" id="zoom-controls">
        <button type="button" class="btn btn-sm btn-outline is-active" data-zoom-mode="fit">Sığdır</button>
        <button type="button" class="btn btn-sm btn-outline" data-zoom-scale="1">100%</button>
        <button type="button" class="btn btn-sm btn-outline" data-zoom-scale="1.5">150%</button>
        <button type="button" class="btn btn-sm btn-outline" data-zoom-scale="2">200%</button>
        <button type="button" class="btn btn-sm btn-outline" data-zoom-scale="3">300%</button>
        <button type="button" class="btn btn-sm btn-soft" data-zoom-step="-0.5" title="Uzaklaştır">🔍-</button>
        <button type="button" class="btn btn-sm btn-soft" data-zoom-step="0.5" title="Yakınlaştır">🔍+</button>
        <span class="badge badge-primary" id="zoom-level-badge" style="margin-left:auto;">Sığdır</span>
      </div>
      ${legendHtml || ''}
      <div class="zoom-lightbox-wrap" id="zoom-lightbox-wrap">
        <img src="${imageSrc}" alt="Tam Ekran Optik Önizleme" class="zoom-lightbox-img is-fit" id="zoom-lightbox-img" draggable="false" />
      </div>
      <div class="debug-preview-hint">
        İpucu: Yakınlaştırdıktan sonra parmakla veya fareyle sürükleyip formdaki tüm baloncukları netçe inceleyebilirsiniz. Görsele çift tıklayarak hızlıca %200 yakınlaştırabilirsiniz.
      </div>
    </div>
  `;

  openModal('Optik Form Önizleme & Yakınlaştırıcı', modalHtml, (bodyEl) => {
    const wrap = bodyEl.querySelector('#zoom-lightbox-wrap');
    const img = bodyEl.querySelector('#zoom-lightbox-img');
    const levelBadge = bodyEl.querySelector('#zoom-level-badge');
    const controls = bodyEl.querySelector('#zoom-controls');
    if (!wrap || !img || !controls) return;

    let zoomMode = 'fit';
    let zoomScale = 1;

    function applyZoom(nextMode, nextScale) {
      const prevScrollW = wrap.scrollWidth || 1;
      const prevScrollH = wrap.scrollHeight || 1;
      const centerXRatio = (wrap.scrollLeft + wrap.clientWidth / 2) / prevScrollW;
      const centerYRatio = (wrap.scrollTop + wrap.clientHeight / 2) / prevScrollH;

      zoomMode = nextMode;
      zoomScale = Math.max(1, Math.min(4, Number(nextScale) || 1));

      if (zoomMode === 'fit') {
        img.classList.add('is-fit');
        img.style.width = '';
        wrap.classList.remove('is-pannable');
        if (levelBadge) levelBadge.textContent = 'Sığdır';
      } else {
        img.classList.remove('is-fit');
        img.style.width = `${Math.round(zoomScale * 100)}%`;
        wrap.classList.add('is-pannable');
        if (levelBadge) levelBadge.textContent = `%${Math.round(zoomScale * 100)}`;

        requestAnimationFrame(() => {
          const targetLeft = Math.max(0, wrap.scrollWidth * centerXRatio - wrap.clientWidth / 2);
          const targetTop = Math.max(0, wrap.scrollHeight * centerYRatio - wrap.clientHeight / 2);
          wrap.scrollTo({ left: targetLeft, top: targetTop });
        });
      }

      controls.querySelectorAll('[data-zoom-mode]').forEach((b) => {
        b.classList.toggle('is-active', zoomMode === b.dataset.zoomMode);
      });
      controls.querySelectorAll('[data-zoom-scale]').forEach((b) => {
        const s = Number(b.dataset.zoomScale);
        b.classList.toggle('is-active', zoomMode === 'scale' && Math.abs(zoomScale - s) < 0.01);
      });
    }

    controls.querySelectorAll('[data-zoom-mode="fit"]').forEach((btn) => {
      btn.addEventListener('click', () => applyZoom('fit', 1));
    });

    controls.querySelectorAll('[data-zoom-scale]').forEach((btn) => {
      btn.addEventListener('click', () => applyZoom('scale', Number(btn.dataset.zoomScale)));
    });

    controls.querySelectorAll('[data-zoom-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.zoomStep);
        if (delta > 0) {
          if (zoomMode === 'fit') {
            applyZoom('scale', 1.5);
          } else {
            applyZoom('scale', Math.min(4, zoomScale + delta));
          }
        } else {
          if (zoomMode === 'fit') return;
          if (zoomScale + delta < 1) {
            applyZoom('fit', 1);
          } else {
            applyZoom('scale', zoomScale + delta);
          }
        }
      });
    });

    img.addEventListener('dblclick', () => {
      if (zoomMode === 'fit') {
        applyZoom('scale', 2);
      } else {
        applyZoom('fit', 1);
      }
    });

    // Masaüstünde fare ile sürükleyerek kaydırma (dokunmatik cihazlarda yerel kaydırma korunur)
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startScrollLeft = 0;
    let startScrollTop = 0;

    wrap.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || zoomMode === 'fit') return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startScrollLeft = wrap.scrollLeft;
      startScrollTop = wrap.scrollTop;
      wrap.classList.add('is-panning');
      wrap.setPointerCapture(e.pointerId);
    });

    wrap.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      wrap.scrollLeft = startScrollLeft - dx;
      wrap.scrollTop = startScrollTop - dy;
    });

    const stopDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      wrap.classList.remove('is-panning');
      try {
        if (e?.pointerId !== undefined) wrap.releasePointerCapture(e.pointerId);
      } catch (_) {
        // ignore
      }
    };

    wrap.addEventListener('pointerup', stopDrag);
    wrap.addEventListener('pointercancel', stopDrag);
  });
}

function renderLiveColoredCanvas(canvasEl, warpedSrc, layoutJson, liveStats, editableAnswers) {
  const img = new Image();
  img.onload = () => {
    const w = img.naturalWidth || 1000;
    const h = img.naturalHeight || 1414;
    canvasEl.width = w;
    canvasEl.height = h;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const scaleR = Math.min(w, h);
    const drawCircle = (cx, cy, rPx, stroke, fillAlphaColor = null, lineW = 3, drawX = false) => {
      ctx.save();
      if (fillAlphaColor) {
        ctx.beginPath();
        ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
        ctx.fillStyle = fillAlphaColor;
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineW;
      ctx.stroke();
      if (drawX) {
        const d = Math.max(3, rPx * 0.5);
        ctx.beginPath();
        ctx.moveTo(cx - d, cy - d);
        ctx.lineTo(cx + d, cy + d);
        ctx.moveTo(cx - d, cy + d);
        ctx.lineTo(cx + d, cy - d);
        ctx.lineWidth = Math.max(2, lineW * 0.75);
        ctx.stroke();
      }
      ctx.restore();
    };

    const sections = Array.isArray(layoutJson?.sections) ? layoutJson.sections : [];
    sections.forEach((sec) => {
      const secKey = String(sec.key || '');
      const secStates = liveStats?.rowStates?.[secKey] || {};
      const secEdits = editableAnswers?.[secKey] || {};
      (sec.questions || []).forEach((q) => {
        const qStr = String(q.number);
        const state = secStates[qStr];
        const rawVal = secEdits[qStr] ?? '';
        const normVal = normalizeAnswerValue(rawVal);
        const correctChoice = state?.correctChoice || '';
        const status = state?.status || '';

        (q.bubbles || []).forEach((b) => {
          const ch = String(b.choice || '').trim().toUpperCase();
          const cx = Number(b.x) * w;
          const cy = Number(b.y) * h;
          const rPx = Math.max(3, Number(b.r) * scaleR);
          const thick = Math.max(3, Math.round(rPx * 0.26));

          if (correctChoice) {
            if (status === 'correct') {
              if (ch === normVal) {
                drawCircle(cx, cy, rPx, '#22c55e', 'rgba(34, 197, 94, 0.42)', thick);
              } else {
                drawCircle(cx, cy, rPx, 'rgba(148, 163, 184, 0.55)', null, 1);
              }
            } else if (status === 'wrong') {
              if (ch === normVal) {
                drawCircle(cx, cy, rPx, '#dc2626', 'rgba(220, 38, 38, 0.42)', thick, true);
              } else if (ch === correctChoice) {
                drawCircle(cx, cy, rPx, '#2563eb', 'rgba(37, 99, 235, 0.24)', thick);
              } else {
                drawCircle(cx, cy, rPx, 'rgba(148, 163, 184, 0.55)', null, 1);
              }
            } else if (status === 'empty') {
              if (ch === correctChoice) {
                drawCircle(cx, cy, rPx, '#f59e0b', 'rgba(245, 158, 11, 0.42)', thick);
              } else {
                drawCircle(cx, cy, rPx, 'rgba(148, 163, 184, 0.55)', null, 1);
              }
            } else if (status === 'multi') {
              if (ch === correctChoice) {
                drawCircle(cx, cy, rPx, '#2563eb', 'rgba(147, 51, 234, 0.35)', thick);
              } else {
                drawCircle(cx, cy, rPx, 'rgba(147, 51, 234, 0.7)', null, 2);
              }
            }
          } else {
            if (normVal === 'MULTI') {
              drawCircle(cx, cy, rPx, '#9333ea', 'rgba(147, 51, 234, 0.25)', 2);
            } else if (ch === normVal && normVal !== '') {
              drawCircle(cx, cy, rPx, '#22c55e', 'rgba(34, 197, 94, 0.38)', thick);
            } else {
              drawCircle(cx, cy, rPx, 'rgba(148, 163, 184, 0.55)', null, 1);
            }
          }
        });
      });
    });
  };
  img.src = warpedSrc;
}

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.11);
  } catch (_) {
    // ignore audio errors
  }
}
