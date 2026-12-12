import { api } from '../api.js';
import { escapeHtml, formatDate, navigateTo, openModal, showToast, state } from '../app.js';

export async function renderExams(container) {
  const [examsRes, templatesRes, schoolsRes] = await Promise.allSettled([
    api.getExams(),
    api.getTemplates(),
    api.getSchools(),
  ]);

  const exams = examsRes.status === 'fulfilled' && Array.isArray(examsRes.value) ? examsRes.value : [];
  const templates = templatesRes.status === 'fulfilled' && Array.isArray(templatesRes.value) ? templatesRes.value : [];
  const schools = schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value) ? schoolsRes.value : [];

  state.exams = exams;
  state.templates = templates;
  state.schools = schools;

  const today = new Date().toISOString().slice(0, 10);

  container.innerHTML = `
    <div class="view-stack">
      <div class="quick-nav-bar">
        <button type="button" class="btn btn-outline btn-sm" id="ex-nav-templates">
          ← Şablonlara Dön
        </button>
        <button type="button" class="btn btn-soft btn-sm" id="ex-nav-scanner">
          📷 Tarayıcıya Geç →
        </button>
      </div>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Yeni Sınav Oluştur</h2>
            <p class="card-subtitle">Şablon seçtiğinizde dersler ve soru sayıları otomatik yüklenir</p>
          </div>
        </div>
        ${
          templates.length === 0
            ? `<div class="empty-state">
                <p>Sınav oluşturmak için önce bir optik form şablonu oluşturmalısınız.</p>
                <button type="button" class="btn btn-primary btn-sm" id="ex-goto-tpl">Optik Form Oluştur</button>
              </div>`
            : `<form id="exam-create-form" class="form-grid">
                <div class="form-grid form-grid-2">
                  <div class="field">
                    <label for="ex-name">Sınav Adı *</label>
                    <input id="ex-name" class="input" type="text" required placeholder="Örn: 1. LGS Genel Deneme" />
                  </div>
                  <div class="field">
                    <label for="ex-date">Sınav Tarihi</label>
                    <input id="ex-date" class="input" type="date" value="${today}" />
                  </div>
                </div>
                <div class="form-grid form-grid-2">
                  <div class="field">
                    <label for="ex-template">Optik Form Şablonu *</label>
                    <select id="ex-template" class="select" required>
                      ${templates
                        .map(
                          (t) =>
                            `<option value="${t.id}">${escapeHtml(t.name)} (${
                              t.mode === 'generic_calibrated' ? 'Hazır Kalibre' : 'Üretilen PDF'
                            })</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                  <div class="field">
                    <label for="ex-school">Okul (İsteğe Bağlı)</label>
                    <select id="ex-school" class="select">
                      <option value="">Tüm Okullar / Genel</option>
                      ${schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                    </select>
                  </div>
                </div>

                <div id="ex-tpl-preview" class="badge badge-primary" style="white-space:normal; padding:8px 12px; border-radius:10px;"></div>

                <button type="submit" class="btn btn-primary btn-block">Sınavı Oluştur ve Cevap Anahtarına Geç</button>
              </form>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Sınavlar (${exams.length})</h2>
            <p class="card-subtitle">Cevap anahtarını düzenleyin veya doğrudan optik okumaya geçin</p>
          </div>
        </div>
        ${
          exams.length === 0
            ? `<div class="empty-state"><p>Henüz kayıtlı sınav yok.</p></div>`
            : `<div class="list-stack">
                ${exams
                  .map((ex) => {
                    const hasKey = hasAnyAnswerKey(ex.answer_key_json);
                    return `
                      <div class="list-item">
                        <div class="list-item-main">
                          <div class="list-item-title">
                            ${escapeHtml(ex.name)}
                            ${
                              hasKey
                                ? `<span class="badge badge-success">Anahtar Hazır</span>`
                                : `<span class="badge badge-warning">Anahtar Boş</span>`
                            }
                          </div>
                          <div class="list-item-meta">
                            <span>${escapeHtml(formatDate(ex.exam_date))}</span>
                            <span>•</span>
                            <span>${escapeHtml(ex.template_name || '')}</span>
                            ${ex.school_name ? `<span>• ${escapeHtml(ex.school_name)}</span>` : ''}
                          </div>
                        </div>
                        <div class="btn-row">
                          <button type="button" class="btn btn-soft btn-sm" data-ak-exam="${ex.id}">🔑 Cevap Anahtarı</button>
                          <button type="button" class="btn btn-primary btn-sm" data-scan-exam="${ex.id}">📷 Oku</button>
                          <button type="button" class="btn btn-outline btn-sm" data-rep-exam="${ex.id}">📊 Rapor</button>
                          <button type="button" class="btn btn-danger-soft btn-sm" data-del-exam="${ex.id}">Sil</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>
    </div>
  `;

  document.getElementById('ex-nav-templates')?.addEventListener('click', () =>
    navigateTo('templates', { templatesSubTab: 'generator' })
  );

  document.getElementById('ex-nav-scanner')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'scanner' })
  );

  document.getElementById('ex-goto-tpl')?.addEventListener('click', () =>
    navigateTo('templates', { templatesSubTab: 'generator' })
  );

  const tplSelect = document.getElementById('ex-template');
  const tplPreview = document.getElementById('ex-tpl-preview');
  const updateTplPreview = () => {
    if (!tplSelect || !tplPreview) return;
    const tpl = templates.find((t) => String(t.id) === String(tplSelect.value));
    if (!tpl) return;
    const secs = Array.isArray(tpl.sections_json) ? tpl.sections_json : [];
    const total = secs.reduce((a, s) => a + Number(s.question_count || 0), 0);
    tplPreview.textContent = `Toplam ${total} soru • Dersler: ${secs
      .map((s) => `${s.name} (${s.question_count})`)
      .join(', ')}`;
  };
  updateTplPreview();
  tplSelect?.addEventListener('change', updateTplPreview);

  document.getElementById('exam-create-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('ex-name').value.trim();
    const exam_date = document.getElementById('ex-date').value || today;
    const template_id = Number(document.getElementById('ex-template').value);
    const schoolVal = document.getElementById('ex-school').value;
    const school_id = schoolVal ? Number(schoolVal) : null;
    if (!name || !template_id) return;
    try {
      const created = await api.createExam({ name, template_id, school_id, exam_date });
      showToast('Sınav oluşturuldu! Şimdi cevap anahtarını girebilirsiniz.', 'success');
      await renderExams(container);
      if (created?.id) openAnswerKeyEditor(created.id, () => renderExams(container));
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  container.querySelectorAll('[data-ak-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openAnswerKeyEditor(Number(btn.dataset.akExam), () => renderExams(container));
    });
  });

  container.querySelectorAll('[data-scan-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('exams-scan', {
        examsScanSubTab: 'scanner',
        selectedExamId: Number(btn.dataset.scanExam),
      });
    });
  });

  container.querySelectorAll('[data-rep-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('reports', { selectedReportExamId: Number(btn.dataset.repExam) });
    });
  });

  container.querySelectorAll('[data-del-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Bu sınavı ve okuma sonuçlarını silmek istediğinize emin misiniz?')) return;
      try {
        await api.deleteExam(btn.dataset.delExam);
        showToast('Sınav silindi', 'success');
        renderExams(container);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  if (state.pendingAnswerKeyExamId) {
    const id = state.pendingAnswerKeyExamId;
    state.pendingAnswerKeyExamId = null;
    openAnswerKeyEditor(id, () => renderExams(container));
  }
}

function hasAnyAnswerKey(ak) {
  if (!ak || typeof ak !== 'object') return false;
  return Object.values(ak).some((val) => {
    if (typeof val === 'string') return val.trim().length > 0;
    if (val && typeof val === 'object') return hasAnyAnswerKey(val);
    return false;
  });
}

function getAllBookletKeys(keysObj) {
  const base = ['A', 'B'];
  if (!keysObj || typeof keysObj !== 'object') return base;
  const extras = Object.keys(keysObj)
    .filter((k) => /^[C-E]$/.test(k))
    .sort();
  return [...base, ...extras];
}

function countBookletAnswers(bookletObj, sections) {
  if (!bookletObj || typeof bookletObj !== 'object') return 0;
  return sections.reduce((sum, sec) => {
    const secMap = bookletObj[sec.key];
    return sum + (secMap && typeof secMap === 'object' ? Object.keys(secMap).length : 0);
  }, 0);
}

function normalizeAnswerKeyStructure(rawKey, sections) {
  const result = { A: {}, B: {} };
  const initBooklet = (bk) => {
    if (!result[bk]) result[bk] = {};
    sections.forEach((s) => {
      if (!result[bk][s.key]) result[bk][s.key] = {};
    });
  };
  initBooklet('A');
  initBooklet('B');

  if (!rawKey || typeof rawKey !== 'object') return result;

  const bookletKeysInRaw = Object.keys(rawKey).filter(
    (k) => /^[A-E]$/.test(k) && rawKey[k] && typeof rawKey[k] === 'object'
  );

  if (bookletKeysInRaw.length > 0) {
    bookletKeysInRaw.forEach((bk) => {
      initBooklet(bk);
      const src = rawKey[bk] || {};
      sections.forEach((s) => {
        const secMap = src[s.key] || {};
        Object.entries(secMap).forEach(([qNum, ans]) => {
          if (ans) result[bk][s.key][String(qNum)] = String(ans).toUpperCase();
        });
      });
    });
  } else {
    // Tek kitapçıklı düz {section_key: {"1":"A"}} formatı -> A'ya koy
    sections.forEach((s) => {
      const secMap = rawKey[s.key] || {};
      Object.entries(secMap).forEach(([qNum, ans]) => {
        if (ans) result.A[s.key][String(qNum)] = String(ans).toUpperCase();
      });
    });
  }
  return result;
}

let activeAkKeyHandler = null;

function detachAkKeyHandler() {
  if (activeAkKeyHandler) {
    document.removeEventListener('keydown', activeAkKeyHandler);
    activeAkKeyHandler = null;
  }
}

async function openAnswerKeyEditor(examId, onSaved) {
  detachAkKeyHandler();
  openModal('Cevap Anahtarı Düzenleyici', `<div class="loading-state"><div class="spinner"></div><p>Sınav bilgileri yükleniyor...</p></div>`);
  const bodyEl = document.getElementById('modal-body');

  let exam;
  try {
    exam = await api.getExam(examId);
  } catch (err) {
    bodyEl.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
    return;
  }

  let sections = Array.isArray(exam.sections) && exam.sections.length ? exam.sections : [];
  if (sections.length === 0 && exam.template_id) {
    try {
      const tpl = await api.getTemplate(exam.template_id);
      sections = tpl.sections_json || tpl.layout_json?.sections || [];
    } catch (_) {
      sections = [];
    }
  }

  const allSlots = [];
  sections.forEach((sec) => {
    const choices =
      Array.isArray(sec.choices) && sec.choices.length
        ? sec.choices
        : ['A', 'B', 'C', 'D', 'E'].slice(0, Number(sec.choices_count || 4));
    getSectionQuestionNumbers(sec).forEach((qNum) => {
      allSlots.push({
        secKey: sec.key,
        secName: sec.name,
        qNum: String(qNum),
        choices,
      });
    });
  });

  const totalQuestions = allSlots.length;
  const akState = {
    activeBooklet: 'A',
    keys: normalizeAnswerKeyStructure(exam.answer_key_json, sections),
    quickKeyEnabled: true,
    activeSlotIdx: 0,
    lastWarnings: [],
  };

  function ensureNonEmptyActiveBooklet() {
    if (countBookletAnswers(akState.keys[akState.activeBooklet], sections) > 0) return;
    const firstNonEmpty = getAllBookletKeys(akState.keys).find(
      (bk) => countBookletAnswers(akState.keys[bk], sections) > 0
    );
    if (firstNonEmpty) {
      akState.activeBooklet = firstNonEmpty;
      akState.activeSlotIdx = 0;
    }
  }
  ensureNonEmptyActiveBooklet();

  function updateBookletCountsInDom() {
    const bk = akState.activeBooklet;
    const count = countBookletAnswers(akState.keys[bk], sections);
    const tabBtn = bodyEl.querySelector(`[data-bk="${CSS.escape(bk)}"]`);
    if (tabBtn) {
      tabBtn.textContent = `${bk} Kitapçığı (${count}/${totalQuestions})`;
    }
    const summaryBadge = bodyEl.querySelector(`[data-bk-summary="${CSS.escape(bk)}"]`);
    if (summaryBadge) {
      summaryBadge.textContent = `${bk}: ${count}/${totalQuestions}`;
      summaryBadge.classList.remove('badge-success', 'badge-primary', 'badge-warning');
      summaryBadge.classList.add(
        totalQuestions > 0 && count === totalQuestions
          ? 'badge-success'
          : count > 0
            ? 'badge-primary'
            : 'badge-warning'
      );
    }
  }

  function updateActiveRowHighlight(shouldScroll = false) {
    const rows = bodyEl.querySelectorAll('.ak-question-row[data-slot-idx]');
    rows.forEach((r) => {
      const isActive = akState.quickKeyEnabled && Number(r.dataset.slotIdx) === akState.activeSlotIdx;
      r.classList.toggle('ak-active-row', isActive);
      if (isActive && shouldScroll) {
        r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
    const activeBadge = bodyEl.querySelector('#ak-active-slot-badge');
    const slot = allSlots[akState.activeSlotIdx];
    if (activeBadge) {
      if (akState.quickKeyEnabled && slot) {
        activeBadge.textContent = `Aktif: ${slot.secName} #${slot.qNum}`;
        activeBadge.classList.remove('hidden');
      } else {
        activeBadge.classList.add('hidden');
      }
    }
  }

  function applyAnswerInDom(slotIdx, choice) {
    const slot = allSlots[slotIdx];
    if (!slot) return;
    if (!akState.keys[akState.activeBooklet][slot.secKey]) {
      akState.keys[akState.activeBooklet][slot.secKey] = {};
    }
    const secMap = akState.keys[akState.activeBooklet][slot.secKey];
    if (choice === '') {
      delete secMap[slot.qNum];
    } else {
      secMap[slot.qNum] = choice;
    }

    const row = bodyEl.querySelector(`.ak-question-row[data-slot-idx="${slotIdx}"]`);
    if (row) {
      row.querySelectorAll('.bubble-btn[data-ch]').forEach((btn) => {
        if (btn.dataset.ch === '') return;
        btn.classList.toggle('selected', btn.dataset.ch === choice);
      });
      const group = row.querySelector('.bubble-group');
      let clearBtn = row.querySelector('.bubble-btn.clear-btn');
      if (choice && !clearBtn && group) {
        clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'bubble-btn clear-btn';
        clearBtn.dataset.sec = slot.secKey;
        clearBtn.dataset.q = slot.qNum;
        clearBtn.dataset.ch = '';
        clearBtn.dataset.slotIdx = String(slotIdx);
        clearBtn.textContent = 'Temizle';
        clearBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          applyAnswerInDom(slotIdx, '');
        });
        group.appendChild(clearBtn);
      } else if (!choice && clearBtn) {
        clearBtn.remove();
      }
    }

    const countBadge = bodyEl.querySelector(`[data-sec-count="${CSS.escape(slot.secKey)}"]`);
    if (countBadge) {
      const totalInSec = Number(countBadge.dataset.secTotal || 0);
      countBadge.textContent = `${Object.keys(secMap).length} / ${totalInSec}`;
    }
    updateBookletCountsInDom();
  }

  function attachKeyHandler() {
    detachAkKeyHandler();
    activeAkKeyHandler = (e) => {
      const modal = document.getElementById('app-modal');
      if (!modal || modal.classList.contains('hidden') || !bodyEl.isConnected) {
        detachAkKeyHandler();
        return;
      }
      if (!akState.quickKeyEnabled || allSlots.length === 0) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const keyUpper = e.key.toUpperCase();
      const slot = allSlots[akState.activeSlotIdx];
      if (!slot) return;

      if (['A', 'B', 'C', 'D', 'E'].includes(keyUpper)) {
        if (!slot.choices.includes(keyUpper)) {
          showToast(`Bu soruda ${keyUpper} şıkkı yok`, 'warning', 1800);
          return;
        }
        e.preventDefault();
        applyAnswerInDom(akState.activeSlotIdx, keyUpper);
        if (akState.activeSlotIdx < allSlots.length - 1) {
          akState.activeSlotIdx += 1;
        }
        updateActiveRowHighlight(true);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        applyAnswerInDom(akState.activeSlotIdx, '');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        akState.activeSlotIdx = Math.min(allSlots.length - 1, akState.activeSlotIdx + 1);
        updateActiveRowHighlight(true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        akState.activeSlotIdx = Math.max(0, akState.activeSlotIdx - 1);
        updateActiveRowHighlight(true);
      }
    };
    document.addEventListener('keydown', activeAkKeyHandler);
  }

  function renderEditor() {
    if (!akState.keys[akState.activeBooklet]) {
      akState.keys[akState.activeBooklet] = {};
      sections.forEach((s) => {
        akState.keys[akState.activeBooklet][s.key] = {};
      });
    }
    const currentBookletKeys = akState.keys[akState.activeBooklet];
    const bookletKeys = getAllBookletKeys(akState.keys);
    let slotCursor = 0;

    bodyEl.innerHTML = `
      <div class="view-stack">
        <div class="list-item" style="padding:10px 12px;">
          <div class="list-item-main">
            <div class="list-item-title">${escapeHtml(exam.name)}</div>
            <div class="list-item-meta">${sections.map((s) => `${escapeHtml(s.name)} (${s.question_count})`).join(' • ')}</div>
          </div>
        </div>

        <!-- Kitapçık Seçimi -->
        <div class="segmented-tabs">
          ${bookletKeys
            .map((bk) => {
              const cnt = countBookletAnswers(akState.keys[bk], sections);
              return `<button type="button" class="seg-btn ${akState.activeBooklet === bk ? 'active' : ''}" data-bk="${bk}">${bk} Kitapçığı (${cnt}/${totalQuestions})</button>`;
            })
            .join('')}
        </div>

        <div id="ak-booklet-summary" style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
          <span style="font-size:0.82rem; color:var(--text-muted, #64748b);">Yüklenen sorular:</span>
          ${bookletKeys
            .map((bk) => {
              const cnt = countBookletAnswers(akState.keys[bk], sections);
              const badgeCls =
                totalQuestions > 0 && cnt === totalQuestions
                  ? 'badge-success'
                  : cnt > 0
                    ? 'badge-primary'
                    : 'badge-warning';
              return `<span class="badge ${badgeCls}" data-bk-summary="${bk}">${bk}: ${cnt}/${totalQuestions}</span>`;
            })
            .join('')}
        </div>

        ${
          akState.lastWarnings.length > 0
            ? `<div class="ak-section-card" style="border-color:rgba(245,158,11,0.45); background:rgba(245,158,11,0.08); padding:8px 12px; font-size:0.82rem;">
                ${akState.lastWarnings.map((w) => `<div>⚠️ ${escapeHtml(w)}</div>`).join('')}
              </div>`
            : ''
        }

        <!-- Yöntem 2: PDF veya Görselden Otomatik Çıkarma -->
        <div class="ak-section-card">
          <div class="card-header" style="margin-bottom:8px;">
            <h3 class="card-title" style="font-size:0.9rem;">⚡ Yöntem 2: PDF veya Görselden Otomatik Oku</h3>
          </div>
          <div class="form-grid form-grid-2">
            <label class="btn btn-soft btn-sm" style="cursor:pointer;">
              📄 Cevap Anahtarı PDF Yükle
              <input id="ak-pdf-input" type="file" accept="application/pdf,.pdf" class="hidden" />
            </label>
            <label class="btn btn-soft btn-sm" style="cursor:pointer;">
              📷 İşaretli Optik / Görsel Yükle
              <input id="ak-img-input" type="file" accept="image/*" class="hidden" />
            </label>
          </div>
          <p class="card-subtitle" style="margin-top:6px;">Yüklenen cevaplar aşağıdaki gridde önizlenir; düzenleyip kaydedebilirsiniz.</p>
        </div>

        <!-- Hızlı Metin Yapıştırma -->
        <div class="ak-section-card">
          <div class="card-header" style="margin-bottom:6px;">
            <h3 class="card-title" style="font-size:0.9rem;">📋 Hızlı Metin Yapıştır (${akState.activeBooklet} Kitapçığı)</h3>
            <button type="button" id="ak-copy-a-to-b" class="btn btn-outline btn-sm">A'yı B'ye Kopyala</button>
          </div>
          <div style="display:flex; gap:8px;">
            <input id="ak-quick-text" class="input" type="text" placeholder="Örn: 1-A 2-B 3-C veya ABCDABCD..." />
            <button type="button" id="ak-quick-apply" class="btn btn-secondary btn-sm">Uygula</button>
          </div>
        </div>

        <!-- Klavye Hızlı Giriş Çubuğu -->
        <div class="ak-kbd-bar">
          <label class="ak-kbd-toggle-label">
            <input type="checkbox" id="ak-kbd-toggle" ${akState.quickKeyEnabled ? 'checked' : ''} />
            <span>⌨️ Klavye Hızlı Giriş (A-E)</span>
          </label>
          <div class="ak-kbd-meta">
            <span id="ak-active-slot-badge" class="badge badge-primary ${akState.quickKeyEnabled ? '' : 'hidden'}"></span>
            <span class="ak-kbd-hint">A-E bas → sonraki soruya geç • ↑/↓ gezin • Backspace sil</span>
          </div>
        </div>

        <!-- Yöntem 1: Derslere Ayrılmış Baloncuk Gridi -->
        <div id="ak-grid-wrap">
          ${sections
            .map((sec) => {
              const choices = Array.isArray(sec.choices) && sec.choices.length
                ? sec.choices
                : ['A', 'B', 'C', 'D', 'E'].slice(0, Number(sec.choices_count || 4));
              const qNumbers = getSectionQuestionNumbers(sec);
              const secMap = currentBookletKeys[sec.key] || {};
              return `
                <div class="ak-section-card">
                  <div class="card-header" style="margin-bottom:8px;">
                    <h4 class="card-title" style="font-size:0.92rem;">${escapeHtml(sec.name)}</h4>
                    <span class="badge badge-primary" data-sec-count="${escapeHtml(sec.key)}" data-sec-total="${qNumbers.length}">${Object.keys(secMap).length} / ${qNumbers.length}</span>
                  </div>
                  ${qNumbers
                    .map((qNum) => {
                      const idx = slotCursor++;
                      const selected = secMap[String(qNum)] || '';
                      const isActive = akState.quickKeyEnabled && idx === akState.activeSlotIdx;
                      return `
                        <div class="ak-question-row ${isActive ? 'ak-active-row' : ''}" data-slot-idx="${idx}">
                          <span class="ak-q-num">${qNum}.</span>
                          <div class="bubble-group">
                            ${choices
                              .map(
                                (ch) => `
                              <button type="button" class="bubble-btn ${selected === ch ? 'selected' : ''}" data-sec="${escapeHtml(sec.key)}" data-q="${qNum}" data-ch="${ch}" data-slot-idx="${idx}">${ch}</button>
                            `
                              )
                              .join('')}
                            ${
                              selected
                                ? `<button type="button" class="bubble-btn clear-btn" data-sec="${escapeHtml(sec.key)}" data-q="${qNum}" data-ch="" data-slot-idx="${idx}">Temizle</button>`
                                : ''
                            }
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

        <button type="button" id="ak-save-btn" class="btn btn-primary btn-lg btn-block">
          💾 Cevap Anahtarını Kaydet
        </button>
      </div>
    `;

    updateActiveRowHighlight(false);

    bodyEl.querySelector('#ak-kbd-toggle')?.addEventListener('change', (e) => {
      akState.quickKeyEnabled = Boolean(e.target.checked);
      updateActiveRowHighlight(false);
    });

    bodyEl.querySelectorAll('.ak-question-row[data-slot-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        akState.activeSlotIdx = Number(row.dataset.slotIdx);
        updateActiveRowHighlight(false);
      });
    });

    bodyEl.querySelectorAll('[data-bk]').forEach((btn) => {
      btn.addEventListener('click', () => {
        akState.activeBooklet = btn.dataset.bk;
        akState.activeSlotIdx = 0;
        renderEditor();
      });
    });

    bodyEl.querySelectorAll('.bubble-btn[data-sec]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const idx = Number(btn.dataset.slotIdx);
        const ch = btn.dataset.ch;
        akState.activeSlotIdx = idx;
        applyAnswerInDom(idx, ch);
        if (akState.quickKeyEnabled && ch !== '' && idx < allSlots.length - 1) {
          akState.activeSlotIdx = idx + 1;
          updateActiveRowHighlight(true);
        } else {
          updateActiveRowHighlight(false);
        }
      });
    });

    bodyEl.querySelector('#ak-copy-a-to-b')?.addEventListener('click', () => {
      akState.keys.B = JSON.parse(JSON.stringify(akState.keys.A));
      showToast('A kitapçığı B kitapçığına kopyalandı', 'success');
      if (akState.activeBooklet === 'B') renderEditor();
    });

    bodyEl.querySelector('#ak-quick-apply')?.addEventListener('click', () => {
      const text = bodyEl.querySelector('#ak-quick-text').value.trim();
      if (!text) return;
      const applied = applyQuickAnswerText(text, sections, akState.keys[akState.activeBooklet]);
      showToast(`${applied} soru cevabı uygulandı`, applied > 0 ? 'success' : 'warning');
      renderEditor();
    });

    async function persistAnswerKey() {
      const savedExam = await api.updateAnswerKey(exam.id, akState.keys);
      const updatedKey = savedExam?.answer_key_json || JSON.parse(JSON.stringify(akState.keys));
      exam.answer_key_json = updatedKey;
      if (Array.isArray(state.exams)) {
        const idx = state.exams.findIndex((item) => String(item.id) === String(exam.id));
        if (idx >= 0) {
          state.exams[idx] = { ...state.exams[idx], answer_key_json: updatedKey };
        }
      }
      return updatedKey;
    }

    async function handleParsedResponse(res) {
      const rawCount = res?.parsed_count ?? res?.parse_count;
      const parsedCount = Number.isFinite(Number(rawCount))
        ? Number(rawCount)
        : countParsedFromResponse(res, sections);

      mergeParsedAnswerKey(res, sections, akState);
      ensureNonEmptyActiveBooklet();
      akState.lastWarnings = Array.isArray(res?.warnings) ? res.warnings : [];
      renderEditor();

      if (parsedCount > 0) {
        await persistAnswerKey();
        if (onSaved) onSaved();
        showToast(`${parsedCount} soru ayrıştırıldı ve otomatik kaydedildi`, 'success');
      } else {
        const warnMsg = akState.lastWarnings[0] || 'Dosyadan geçerli cevap anahtarı ayrıştırılamadı.';
        showToast(warnMsg, 'warning', 4500);
      }
    }

    bodyEl.querySelector('#ak-pdf-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      showToast('PDF cevap anahtarı çözümleniyor...', 'info');
      try {
        const res = await api.parseAnswerKeyPdf(examId, file);
        await handleParsedResponse(res);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    });

    bodyEl.querySelector('#ak-img-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      showToast('Görsel / işaretli optik okunuyor...', 'info');
      try {
        const res = await api.parseAnswerKeyImage(examId, file);
        await handleParsedResponse(res);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    });

    bodyEl.querySelector('#ak-save-btn')?.addEventListener('click', async () => {
      const btn = bodyEl.querySelector('#ak-save-btn');
      btn.disabled = true;
      try {
        await persistAnswerKey();
        showToast('Cevap anahtarı kaydedildi!', 'success');
        detachAkKeyHandler();
        document.getElementById('modal-close')?.click();
        if (onSaved) onSaved();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  attachKeyHandler();
  renderEditor();
}

function getSectionQuestionNumbers(sec) {
  if (Array.isArray(sec.questions) && sec.questions.length > 0) {
    return sec.questions.map((q) => Number(q.number));
  }
  const start = Number(sec.start_number || 1);
  const count = Number(sec.question_count || 10);
  return Array.from({ length: count }, (_, i) => start + i);
}

function applyQuickAnswerText(rawText, sections, targetBookletObj) {
  // 1) "1-A 2-B 3:C" veya "1A 2B" formatı
  const pairMatches = [...rawText.toUpperCase().matchAll(/(\d+)\s*[-:. )]?\s*([A-E])/g)];
  const orderedSlots = [];
  sections.forEach((sec) => {
    getSectionQuestionNumbers(sec).forEach((qNum) => {
      orderedSlots.push({ secKey: sec.key, qNum: String(qNum) });
    });
  });

  if (pairMatches.length >= 2 && /\d/.test(rawText)) {
    let count = 0;
    pairMatches.forEach((m) => {
      const qNumStr = String(Number(m[1]));
      const ans = m[2];
      // İlk eşleşen ders bölümüne veya genel sıraya yaz
      const targetSlot =
        orderedSlots.find((s) => s.qNum === qNumStr && !targetBookletObj[s.secKey]?.[qNumStr]) ||
        orderedSlots.find((s) => s.qNum === qNumStr);
      if (targetSlot) {
        if (!targetBookletObj[targetSlot.secKey]) targetBookletObj[targetSlot.secKey] = {};
        targetBookletObj[targetSlot.secKey][targetSlot.qNum] = ans;
        count++;
      }
    });
    return count;
  }

  // 2) Sadece harf dizisi: "ABCDABCD..."
  const letters = rawText.toUpperCase().replace(/[^A-E]/g, '').split('');
  let count = 0;
  letters.forEach((ch, idx) => {
    const slot = orderedSlots[idx];
    if (!slot) return;
    if (!targetBookletObj[slot.secKey]) targetBookletObj[slot.secKey] = {};
    targetBookletObj[slot.secKey][slot.qNum] = ch;
    count++;
  });
  return count;
}

function countParsedFromResponse(res, sections) {
  const raw = res?.answer_key || res?.parsed_answer_key || res?.answers || {};
  const normalized = normalizeAnswerKeyStructure(raw, sections);
  return getAllBookletKeys(normalized).reduce(
    (sum, bk) => sum + countBookletAnswers(normalized[bk], sections),
    0
  );
}

function mergeParsedAnswerKey(res, sections, akState) {
  const raw = res?.answer_key || res?.parsed_answer_key || res?.answers || res || {};
  const normalized = normalizeAnswerKeyStructure(raw, sections);

  const rawBooklets = Object.keys(raw).filter(
    (k) => /^[A-E]$/.test(k) && raw[k] && typeof raw[k] === 'object'
  );

  // Eğer backend tek kitapçıklı düz nesne döndürdüyse ve A'ya düştüyse, aktif kitapçığa aktar
  if (rawBooklets.length === 0 && akState.activeBooklet !== 'A') {
    const targetBk = akState.activeBooklet;
    if (!akState.keys[targetBk]) akState.keys[targetBk] = {};
    sections.forEach((sec) => {
      const incoming = normalized.A?.[sec.key];
      if (incoming && Object.keys(incoming).length > 0) {
        akState.keys[targetBk][sec.key] = { ...(akState.keys[targetBk][sec.key] || {}), ...incoming };
      }
    });
    return;
  }

  getAllBookletKeys(normalized).forEach((bk) => {
    if (!akState.keys[bk]) akState.keys[bk] = {};
    sections.forEach((sec) => {
      if (!akState.keys[bk][sec.key]) akState.keys[bk][sec.key] = {};
      const incoming = normalized[bk]?.[sec.key];
      if (incoming && Object.keys(incoming).length > 0) {
        akState.keys[bk][sec.key] = { ...akState.keys[bk][sec.key], ...incoming };
      }
    });
  });
}
