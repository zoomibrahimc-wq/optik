import { api } from '../api.js';
import {
  escapeHtml,
  navigateTo,
  openModal,
  registerCleanup,
  showToast,
  state,
} from '../app.js';

export async function renderTemplates(container) {
  container.innerHTML = `
    <div class="view-stack">
      <div class="segmented-tabs">
        <button type="button" class="seg-btn ${state.templatesSubTab === 'generator' ? 'active' : ''}" data-tpl-tab="generator">
          📄 LGS &amp; Özel Form Üret
        </button>
        <button type="button" class="seg-btn ${state.templatesSubTab === 'calibration' ? 'active' : ''}" data-tpl-tab="calibration">
          🎯 Hazır Optik Kalibrasyon
        </button>
      </div>
      <div id="templates-content"></div>
    </div>
  `;

  container.querySelectorAll('[data-tpl-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.templatesSubTab = btn.dataset.tplTab;
      renderTemplates(container);
    });
  });

  const sub = document.getElementById('templates-content');
  if (state.templatesSubTab === 'calibration') {
    await renderCalibrationWizard(sub);
  } else {
    await renderFormGenerator(sub);
  }
}

// ============================================================================
// ALT SEKME A: LGS & ÖZEL OPTİK FORM ÜRETİCİ (CANLI ÖNİZLEME + A4 1-2-4-6)
// ============================================================================

const PRESET_INFO = {
  lgs_sozel: 'Türkçe (20), T.C. İnkılap (10), Din Kültürü (10), İngilizce (10) — Toplam 50 Soru',
  lgs_sayisal: 'Matematik (20), Fen Bilimleri (20) — Toplam 40 Soru',
  lgs_tam: 'LGS Sözel + Sayısal (Türkçe 20, İnkılap 10, Din 10, İng 10, Mat 20, Fen 20) — Toplam 90 Soru',
  custom: 'Kendi ders adlarınızı, soru sayılarını, şık sayısını (4/5) ve katsayıları belirleyin.',
};

const PRESET_SECTIONS = {
  lgs_sozel: [
    { name: 'Türkçe', question_count: 20, choices_count: 4, coefficient: 4.0 },
    { name: 'T.C. İnkılap', question_count: 10, choices_count: 4, coefficient: 1.0 },
    { name: 'Din Kültürü', question_count: 10, choices_count: 4, coefficient: 1.0 },
    { name: 'İngilizce', question_count: 10, choices_count: 4, coefficient: 1.0 },
  ],
  lgs_sayisal: [
    { name: 'Matematik', question_count: 20, choices_count: 4, coefficient: 4.0 },
    { name: 'Fen Bilimleri', question_count: 20, choices_count: 4, coefficient: 4.0 },
  ],
  lgs_tam: [
    { name: 'Türkçe', question_count: 20, choices_count: 4, coefficient: 4.0 },
    { name: 'T.C. İnkılap', question_count: 10, choices_count: 4, coefficient: 1.0 },
    { name: 'Din Kültürü', question_count: 10, choices_count: 4, coefficient: 1.0 },
    { name: 'İngilizce', question_count: 10, choices_count: 4, coefficient: 1.0 },
    { name: 'Matematik', question_count: 20, choices_count: 4, coefficient: 4.0 },
    { name: 'Fen Bilimleri', question_count: 20, choices_count: 4, coefficient: 4.0 },
  ],
};

const A4_LAYOUT_OPTIONS = [
  { value: 1, label: '1 Form', sub: 'Tam A4 (1x1)', cols: 1, rows: 1, landscape: false },
  { value: 2, label: '2 Form', sub: '2x1 Yatay', cols: 2, rows: 1, landscape: true },
  { value: 4, label: '4 Form', sub: '2x2 Dikey', cols: 2, rows: 2, landscape: false },
  { value: 6, label: '6 Form', sub: '3x2 Yatay', cols: 3, rows: 2, landscape: true },
];

let activePreviewBlobUrl = null;
let lastCreatedTemplate = null;

function revokeActivePreviewBlob() {
  if (activePreviewBlobUrl) {
    try {
      URL.revokeObjectURL(activePreviewBlobUrl);
    } catch (_) {
      // ignore
    }
    activePreviewBlobUrl = null;
  }
}

function getA4LayoutMeta(formsPerPage) {
  return A4_LAYOUT_OPTIONS.find((o) => o.value === Number(formsPerPage)) || A4_LAYOUT_OPTIONS[0];
}

async function renderFormGenerator(container) {
  let templates = [];
  try {
    templates = await api.getTemplates();
    state.templates = templates;
  } catch (err) {
    showToast(err.message, 'error');
  }

  let selectedType = 'lgs_tam';
  let formsPerPage = 1;
  let customSections = [
    { name: 'Türkçe', question_count: 20, choices_count: 4, coefficient: 4.0 },
    { name: 'Matematik', question_count: 20, choices_count: 4, coefficient: 4.0 },
  ];

  registerCleanup(() => {
    revokeActivePreviewBlob();
  });

  container.innerHTML = `
    <div class="view-stack">
      <div id="tpl-success-banner-wrap">
        ${lastCreatedTemplate ? renderSuccessBanner(lastCreatedTemplate) : ''}
      </div>

      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap:14px; align-items:start;">
        <!-- Sol: Form Ayarları -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">LGS &amp; Özel Optik Form Üretici</h2>
              <p class="card-subtitle">4 köşe hizalama kareli, A4 1/2/4/6 çoklu basıma hazır PDF oluşturun</p>
            </div>
          </div>

          <form id="tpl-gen-form" class="form-grid">
            <div class="form-grid form-grid-2">
              <div class="field">
                <label for="tpl-name">Form Adı *</label>
                <input id="tpl-name" class="input" type="text" required placeholder="Örn: 8. Sınıf LGS Deneme-1" />
              </div>
              <div class="field">
                <label for="tpl-school-title">Form Üst Başlığı (Okul / Kurum)</label>
                <input id="tpl-school-title" class="input" type="text" value="Genel LGS Deneme Sınavı" />
              </div>
            </div>

            <div class="form-grid form-grid-2">
              <div class="field">
                <label for="tpl-type">Optik Form Türü</label>
                <select id="tpl-type" class="select">
                  <option value="lgs_sozel">LGS Sözel (20 Tr, 10 İnk, 10 Din, 10 İng)</option>
                  <option value="lgs_sayisal">LGS Sayısal (20 Mat, 20 Fen)</option>
                  <option value="lgs_tam" selected>LGS Sözel + Sayısal (90 Soru)</option>
                  <option value="custom">Diğer (Özel Ders &amp; Soru Sayısı)</option>
                </select>
              </div>
              <div class="field">
                <label for="tpl-digits">Öğrenci No Hane Sayısı</label>
                <select id="tpl-digits" class="select">
                  <option value="4">4 Haneli</option>
                  <option value="5" selected>5 Haneli (Önerilen)</option>
                  <option value="6">6 Haneli</option>
                  <option value="8">8 Haneli</option>
                </select>
              </div>
            </div>

            <!-- Sayfa Başına Form (A4) Seçicisi -->
            <div class="field">
              <label>Sayfa Başına Form (A4 Kağıt Düzeni)</label>
              <div id="tpl-fpp-grid" style="display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:6px;">
                ${A4_LAYOUT_OPTIONS.map(
                  (opt) => `
                    <button
                      type="button"
                      class="a4-fpp-btn ${opt.value === formsPerPage ? 'active' : ''}"
                      data-fpp="${opt.value}"
                      style="border:1.5px solid ${opt.value === formsPerPage ? 'var(--primary)' : 'var(--border-strong)'}; background:${
                        opt.value === formsPerPage ? 'var(--primary-soft)' : 'var(--bg-elevated)'
                      }; color:${opt.value === formsPerPage ? 'var(--primary)' : 'var(--text-primary)'}; border-radius:10px; padding:8px 6px; text-align:center; cursor:pointer; display:flex; flex-direction:column; align-items:center; gap:3px; transition:all 0.15s ease;"
                    >
                      <span style="font-weight:800; font-size:0.84rem;">${opt.label}</span>
                      <span style="font-size:0.68rem; color:var(--text-muted); font-weight:600;">${opt.sub}</span>
                    </button>
                  `
                ).join('')}
              </div>
            </div>

            <div id="tpl-type-desc" class="badge badge-primary" style="white-space:normal; padding:8px 12px; border-radius:10px;">
              ${escapeHtml(PRESET_INFO[selectedType])}
            </div>

            <div id="custom-sections-box" class="hidden">
              <div class="divider"></div>
              <div class="card-header" style="margin-bottom:8px;">
                <h3 class="card-title" style="font-size:0.92rem;">Özel Ders Bölümleri</h3>
                <button type="button" id="add-custom-sec" class="btn btn-soft btn-sm">+ Ders Ekle</button>
              </div>
              <div id="custom-sections-list" class="list-stack"></div>
            </div>

            <div class="btn-row" style="margin-top:4px;">
              <button type="button" id="tpl-preview-pdf-btn" class="btn btn-outline" style="flex:1; min-width:160px;">
                👁️ Gerçek PDF Önizle
              </button>
              <button type="submit" id="tpl-gen-btn" class="btn btn-primary btn-lg" style="flex:1.4; min-width:190px;">
                🖨️ PDF Üret &amp; Kaydet
              </button>
            </div>
          </form>
        </section>

        <!-- Sağ / Alt: Canlı A4 Önizleme -->
        <section class="card a4-preview-card">
          <div class="card-header" style="margin-bottom:8px;">
            <div>
              <h2 class="card-title">Canlı A4 Önizleme</h2>
              <p class="card-subtitle" id="a4-preview-meta">A4 Dikey • 1x1 • 1 Form/Sayfa</p>
            </div>
            <span id="a4-preview-qcount" class="badge badge-primary">90 Soru</span>
          </div>
          <div id="a4-live-preview-stage" class="a4-preview-stage" style="display:flex; justify-content:center; align-items:center; padding:10px; background:var(--bg-elevated); border-radius:14px; border:1px dashed var(--border-strong);"></div>
          <div style="margin-top:8px; font-size:0.74rem; color:var(--text-muted); text-align:center;">
            ✂ Kesikli çizgiler çoklu baskıda makas/giyotin kesim hatlarını gösterir
          </div>
        </section>
      </div>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Kayıtlı Optik Form Şablonları (${templates.length})</h2>
            <p class="card-subtitle">PDF indirin veya doğrudan yeni sınav oluşturun</p>
          </div>
        </div>
        <div id="templates-list-wrap">
          ${renderTemplatesList(templates)}
        </div>
      </section>
    </div>
  `;

  const nameInput = document.getElementById('tpl-name');
  const schoolInput = document.getElementById('tpl-school-title');
  const typeSel = document.getElementById('tpl-type');
  const digitsSel = document.getElementById('tpl-digits');
  const descEl = document.getElementById('tpl-type-desc');
  const customBox = document.getElementById('custom-sections-box');
  const customList = document.getElementById('custom-sections-list');
  const previewStage = document.getElementById('a4-live-preview-stage');
  const previewMeta = document.getElementById('a4-preview-meta');
  const previewQCount = document.getElementById('a4-preview-qcount');

  function getActiveSections() {
    if (selectedType === 'custom') {
      return customSections.map((s) => ({
        name: (s.name || '').trim() || 'Ders',
        question_count: Math.max(1, Math.min(100, Number(s.question_count) || 10)),
        choices_count: Number(s.choices_count) || 4,
        coefficient: Number(s.coefficient) || 1.0,
      }));
    }
    return PRESET_SECTIONS[selectedType] || PRESET_SECTIONS.lgs_tam;
  }

  function buildFormPayload(forPreview = false) {
    const rawName = nameInput?.value.trim() || '';
    const payload = {
      name: rawName || (forPreview ? 'Örnek Optik Form' : ''),
      template_type: selectedType,
      school_name: schoolInput?.value.trim() || 'Genel LGS Deneme Sınavı',
      student_no_digits: Number(digitsSel?.value || 5),
      forms_per_page: formsPerPage,
    };
    if (selectedType === 'custom') {
      payload.custom_sections = getActiveSections();
    }
    return payload;
  }

  function updateLivePreview() {
    const sections = getActiveSections();
    const totalQ = sections.reduce((sum, s) => sum + Number(s.question_count || 0), 0);
    const meta = getA4LayoutMeta(formsPerPage);
    if (previewMeta) {
      previewMeta.textContent = `A4 ${meta.landscape ? 'Yatay' : 'Dikey'} • ${meta.cols}x${meta.rows} • ${meta.value} Form/Sayfa`;
    }
    if (previewQCount) {
      previewQCount.textContent = `${totalQ} Soru`;
    }
    if (previewStage) {
      previewStage.innerHTML = buildA4LivePreviewHtml({
        formName: nameInput?.value.trim() || 'Örnek LGS Optik Form',
        schoolName: schoolInput?.value.trim() || 'Genel LGS Deneme Sınavı',
        studentDigits: Number(digitsSel?.value || 5),
        formsPerPage,
        sections,
      });
    }
  }

  function renderCustomRows() {
    customList.innerHTML = customSections
      .map(
        (sec, idx) => `
      <div class="ak-section-card" data-sec-idx="${idx}" style="margin-bottom:0;">
        <div class="form-grid form-grid-2">
          <div class="field">
            <label>Ders Adı</label>
            <input class="input cs-name" type="text" value="${escapeHtml(sec.name)}" required />
          </div>
          <div class="form-grid form-grid-3">
            <div class="field">
              <label>Soru</label>
              <input class="input cs-count" type="number" min="1" max="100" value="${sec.question_count}" />
            </div>
            <div class="field">
              <label>Şık</label>
              <select class="select cs-choices">
                <option value="4" ${sec.choices_count === 4 ? 'selected' : ''}>4 (A-D)</option>
                <option value="5" ${sec.choices_count === 5 ? 'selected' : ''}>5 (A-E)</option>
              </select>
            </div>
            <div class="field">
              <label>Katsayı</label>
              <input class="input cs-coef" type="number" step="0.1" min="0.1" max="20" value="${sec.coefficient}" />
            </div>
          </div>
        </div>
        ${
          customSections.length > 1
            ? `<div style="margin-top:8px; text-align:right;">
                <button type="button" class="btn btn-danger-soft btn-sm cs-remove">Dersi Kaldır</button>
              </div>`
            : ''
        }
      </div>`
      )
      .join('');

    customList.querySelectorAll('[data-sec-idx]').forEach((row) => {
      const idx = Number(row.dataset.secIdx);
      row.querySelector('.cs-name').addEventListener('input', (e) => {
        customSections[idx].name = e.target.value;
        updateLivePreview();
      });
      row.querySelector('.cs-count').addEventListener('input', (e) => {
        customSections[idx].question_count = Number(e.target.value || 10);
        updateLivePreview();
      });
      row.querySelector('.cs-choices').addEventListener('change', (e) => {
        customSections[idx].choices_count = Number(e.target.value);
        updateLivePreview();
      });
      row.querySelector('.cs-coef').addEventListener('input', (e) => {
        customSections[idx].coefficient = Number(e.target.value || 1);
      });
      row.querySelector('.cs-remove')?.addEventListener('click', () => {
        customSections.splice(idx, 1);
        renderCustomRows();
        updateLivePreview();
      });
    });
  }

  renderCustomRows();
  updateLivePreview();
  bindBannerActions(container);

  nameInput?.addEventListener('input', updateLivePreview);
  schoolInput?.addEventListener('input', updateLivePreview);
  digitsSel?.addEventListener('change', updateLivePreview);

  typeSel?.addEventListener('change', () => {
    selectedType = typeSel.value;
    descEl.textContent = PRESET_INFO[selectedType] || '';
    customBox.classList.toggle('hidden', selectedType !== 'custom');
    updateLivePreview();
  });

  document.querySelectorAll('[data-fpp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      formsPerPage = Number(btn.dataset.fpp) || 1;
      document.querySelectorAll('[data-fpp]').forEach((b) => {
        const isAct = Number(b.dataset.fpp) === formsPerPage;
        b.classList.toggle('active', isAct);
        b.style.borderColor = isAct ? 'var(--primary)' : 'var(--border-strong)';
        b.style.background = isAct ? 'var(--primary-soft)' : 'var(--bg-elevated)';
        b.style.color = isAct ? 'var(--primary)' : 'var(--text-primary)';
      });
      updateLivePreview();
    });
  });

  document.getElementById('add-custom-sec')?.addEventListener('click', () => {
    customSections.push({ name: `Ders ${customSections.length + 1}`, question_count: 10, choices_count: 4, coefficient: 1.0 });
    renderCustomRows();
    updateLivePreview();
  });

  // Gerçek PDF Önizle Modalı
  document.getElementById('tpl-preview-pdf-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('tpl-preview-pdf-btn');
    if (typeof api.previewTemplatePdf !== 'function') {
      showToast('PDF önizleme uç noktası henüz hazır değil.', 'error');
      return;
    }
    const payload = buildFormPayload(true);
    btn.disabled = true;
    const origText = btn.innerHTML;
    btn.innerHTML = '⏳ PDF Hazırlanıyor...';
    try {
      const blob = await api.previewTemplatePdf(payload);
      openPdfPreviewModal(blob, payload.name || 'optik_form', payload.forms_per_page);
    } catch (err) {
      showToast(err.message || 'PDF önizleme oluşturulamadı', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = origText;
    }
  });

  // Şablon Üret & Kaydet
  document.getElementById('tpl-gen-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('tpl-gen-btn');
    const payload = buildFormPayload(false);
    if (!payload.name) {
      showToast('Lütfen form adı girin', 'warning');
      return;
    }

    btn.disabled = true;
    const origText = btn.innerHTML;
    btn.innerHTML = '⏳ Üretiliyor...';
    try {
      const created = await api.generateTemplate(payload);
      lastCreatedTemplate = created;
      showToast('Optik form PDF oluşturuldu!', 'success');
      await renderFormGenerator(container);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = origText;
    }
  });

  bindTemplateListActions(container, () => renderFormGenerator(container));
}

function renderSuccessBanner(created) {
  if (!created || !created.id) return '';
  const fpp = Number(created.layout_json?.forms_per_page || 1);
  return `
    <div id="tpl-created-banner" class="card success-banner" style="border:2px solid var(--success); background:var(--success-soft); padding:14px 16px;">
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;">
        <div style="min-width:220px; flex:1;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="font-size:1rem; color:var(--text-primary);">✅ "${escapeHtml(created.name)}" Formu Hazır!</strong>
            <span class="badge badge-success">${fpp} Form / A4</span>
          </div>
          <p style="margin:4px 0 0 0; font-size:0.82rem; color:var(--text-secondary);">
            PDF dosyasını indirip yazdırabilir veya hemen bu şablonla yeni bir sınav oluşturabilirsiniz.
          </p>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-primary" data-dl-tpl-pdf="${created.id}">
            ⬇️ PDF İndir
          </button>
          <button type="button" class="btn btn-secondary" data-create-exam-tpl="${created.id}">
            📝 Bu Şablonla Sınav Oluştur
          </button>
          <button type="button" class="btn btn-outline btn-sm" id="dismiss-created-banner" title="Kapat">✕</button>
        </div>
      </div>
    </div>
  `;
}

function bindBannerActions(container) {
  document.getElementById('dismiss-created-banner')?.addEventListener('click', () => {
    lastCreatedTemplate = null;
    const wrap = document.getElementById('tpl-success-banner-wrap');
    if (wrap) wrap.innerHTML = '';
  });
  container.querySelectorAll('[data-create-exam-tpl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pendingTemplateId = Number(btn.dataset.createExamTpl);
      navigateTo('exams-scan', { examsScanSubTab: 'exams' });
    });
  });
  container.querySelectorAll('#tpl-created-banner [data-dl-tpl-pdf]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tplId = Number(btn.dataset.dlTplPdf);
      btn.disabled = true;
      try {
        await api.downloadTemplatePdf(tplId);
        showToast('Optik form PDF indirildi', 'success');
      } catch (err) {
        showToast(err.message || 'PDF oluşturulamadı', 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function buildA4LivePreviewHtml({ formName, schoolName, studentDigits, formsPerPage, sections }) {
  const meta = getA4LayoutMeta(formsPerPage);
  const aspectRatio = meta.landscape ? '297 / 210' : '210 / 297';
  const maxWidth = meta.landscape ? '430px' : '320px';
  const compact = formsPerPage >= 4;

  const renderSingleCell = () => {
    const digitsCols = Math.min(10, Math.max(3, Number(studentDigits || 5)));
    const secHtml = sections
      .map((s) => {
        const qCount = Number(s.question_count || 10);
        const choices = Number(s.choices_count || 4);
        const previewRows = Math.min(compact ? 4 : 6, qCount);
        const rowsHtml = Array.from({ length: previewRows }, (_, r) => {
          const dots = Array.from(
            { length: choices },
            () => `<span style="width:${compact ? 4 : 5}px; height:${compact ? 4 : 5}px; border-radius:50%; border:1px solid #475569; display:inline-block;"></span>`
          ).join('');
          return `<div style="display:flex; align-items:center; gap:2px; font-size:${compact ? '5.5px' : '6.5px'}; color:#475569;">
            <span style="min-width:${compact ? '7px' : '9px'}; text-align:right;">${r + 1}</span>${dots}
          </div>`;
        }).join('');

        return `
          <div style="border:1px solid #cbd5e1; border-radius:3px; padding:${compact ? '2px 3px' : '3px 4px'}; background:#f8fafc; min-width:0;">
            <div style="font-weight:800; font-size:${compact ? '5.5px' : '6.8px'}; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; border-bottom:1px solid #e2e8f0; margin-bottom:2px; padding-bottom:1px;">
              ${escapeHtml(s.name)} <span style="color:#0d9488;">(1-${qCount})</span>
            </div>
            <div style="display:flex; flex-direction:column; gap:1.5px;">${rowsHtml}</div>
          </div>
        `;
      })
      .join('');

    const digitGridHtml = Array.from(
      { length: digitsCols },
      () => `<div style="display:flex; flex-direction:column; gap:1px;">
        ${Array.from({ length: compact ? 4 : 5 }, () => `<span style="width:${compact ? 3.5 : 4.5}px; height:${compact ? 3.5 : 4.5}px; border-radius:50%; border:1px solid #64748b; display:block;"></span>`).join('')}
      </div>`
    ).join('');

    return `
      <div class="a4-mini-form" style="position:relative; width:100%; height:100%; background:#ffffff; color:#0f172a; padding:${compact ? '7px' : '10px'}; display:flex; flex-direction:column; gap:${compact ? '3px' : '5px'}; overflow:hidden; box-sizing:border-box;">
        <!-- 6 Hizalama Noktası (4 Köşe + 2 Orta Kenar) -->
        <span style="position:absolute; top:3px; left:3px; width:${compact ? 4 : 6}px; height:${compact ? 4 : 6}px; background:#0f172a;"></span>
        <span style="position:absolute; top:3px; right:3px; width:${compact ? 4 : 6}px; height:${compact ? 4 : 6}px; background:#0f172a;"></span>
        <span style="position:absolute; top:50%; left:3px; transform:translateY(-50%); width:${compact ? 4 : 6}px; height:${compact ? 4 : 6}px; background:#0f172a;"></span>
        <span style="position:absolute; top:50%; right:3px; transform:translateY(-50%); width:${compact ? 4 : 6}px; height:${compact ? 4 : 6}px; background:#0f172a;"></span>
        <span style="position:absolute; bottom:3px; left:3px; width:${compact ? 4 : 6}px; height:${compact ? 4 : 6}px; background:#0f172a;"></span>
        <span style="position:absolute; bottom:3px; right:3px; width:${compact ? 4 : 6}px; height:${compact ? 4 : 6}px; background:#0f172a;"></span>

        <!-- Üst Başlık -->
        <div style="text-align:center; padding:0 8px;">
          <div style="font-size:${compact ? '6px' : '8px'}; font-weight:800; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
            ${escapeHtml(schoolName)}
          </div>
          <div style="font-size:${compact ? '5.5px' : '7px'}; font-weight:600; color:#0d9488; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
            ${escapeHtml(formName)}
          </div>
        </div>

        <!-- Öğrenci No & Kitapçık -->
        <div style="display:flex; justify-content:space-between; align-items:center; gap:4px; border:1px solid #cbd5e1; border-radius:3px; padding:${compact ? '2px 4px' : '3px 5px'}; background:#ffffff;">
          <div>
            <div style="font-size:${compact ? '5px' : '6px'}; font-weight:700; color:#334155;">ÖĞRENCİ NO (${digitsCols})</div>
            <div style="display:flex; gap:2px; margin-top:1px;">${digitGridHtml}</div>
          </div>
          <div style="text-align:center;">
            <div style="font-size:${compact ? '5px' : '6px'}; font-weight:700; color:#334155;">KİTAPÇIK</div>
            <div style="display:flex; gap:3px; justify-content:center; margin-top:2px; font-size:${compact ? '5.5px' : '6.5px'}; font-weight:800; color:#0f172a;">
              <span style="border:1px solid #334155; border-radius:50%; padding:0 2.5px;">A</span>
              <span style="border:1px solid #334155; border-radius:50%; padding:0 2.5px;">B</span>
            </div>
          </div>
        </div>

        <!-- Ders Blokları -->
        <div style="flex:1; display:grid; grid-template-columns:repeat(${sections.length > 2 ? (compact ? 2 : 3) : Math.max(1, sections.length)}, minmax(0, 1fr)); gap:${compact ? '2.5px' : '4px'}; align-content:start; overflow:hidden;">
          ${secHtml}
        </div>
      </div>
    `;
  };

  const cells = Array.from({ length: meta.value }, (_, idx) => {
    const colIdx = idx % meta.cols;
    const rowIdx = Math.floor(idx / meta.cols);
    const borderRight = colIdx < meta.cols - 1 ? '1.5px dashed #ef4444' : 'none';
    const borderBottom = rowIdx < meta.rows - 1 ? '1.5px dashed #ef4444' : 'none';
    return `<div style="position:relative; border-right:${borderRight}; border-bottom:${borderBottom}; overflow:hidden;">${renderSingleCell()}</div>`;
  }).join('');

  // Makas ikonları kesim çizgilerinin üzerinde
  const cutIcons = [];
  for (let c = 1; c < meta.cols; c++) {
    cutIcons.push(
      `<span style="position:absolute; top:2px; left:${(c * 100) / meta.cols}%; transform:translateX(-50%); background:#ffffff; color:#ef4444; font-size:11px; line-height:1; padding:0 2px; z-index:4; pointer-events:none;">✂</span>`
    );
  }
  for (let r = 1; r < meta.rows; r++) {
    cutIcons.push(
      `<span style="position:absolute; left:3px; top:${(r * 100) / meta.rows}%; transform:translateY(-50%); background:#ffffff; color:#ef4444; font-size:11px; line-height:1; padding:0 2px; z-index:4; pointer-events:none;">✂</span>`
    );
  }

  return `
    <div
      class="a4-preview-sheet"
      style="position:relative; width:100%; max-width:${maxWidth}; aspect-ratio:${aspectRatio}; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 8px 24px rgba(15,23,42,0.14); display:grid; grid-template-columns:repeat(${meta.cols}, minmax(0, 1fr)); grid-template-rows:repeat(${meta.rows}, minmax(0, 1fr)); overflow:hidden;"
    >
      ${cutIcons.join('')}
      ${cells}
    </div>
  `;
}

function openPdfPreviewModal(blob, filename, formsPerPage = 1) {
  revokeActivePreviewBlob();
  activePreviewBlobUrl = URL.createObjectURL(blob);
  const safeName = (filename || 'optik_form').replace(/[^a-zA-Z0-9_-]+/g, '_');

  const html = `
    <div class="view-stack">
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
        <span class="badge badge-primary">${Number(formsPerPage || 1)} Form / A4 Sayfa</span>
        <div class="btn-row">
          <a class="btn btn-primary" href="${activePreviewBlobUrl}" download="${escapeHtml(safeName)}.pdf">
            ⬇️ PDF İndir
          </a>
          <a class="btn btn-outline btn-sm" href="${activePreviewBlobUrl}" target="_blank" rel="noopener">
            ↗️ Yeni Sekmede Aç
          </a>
        </div>
      </div>
      <iframe
        src="${activePreviewBlobUrl}"
        title="Optik Form PDF Önizleme"
        class="pdf-preview-iframe"
        style="width:100%; height:66dvh; border:1px solid var(--border-strong); border-radius:12px; background:#ffffff;"
      ></iframe>
      <p style="margin:0; font-size:0.78rem; color:var(--text-muted); text-align:center;">
        Mobil tarayıcınızda önizleme görünmezse yukarıdaki <strong>PDF İndir</strong> veya <strong>Yeni Sekmede Aç</strong> butonunu kullanın.
      </p>
    </div>
  `;
  openModal('👁️ Gerçek PDF Önizleme', html);
}

function renderTemplatesList(templates) {
  if (!templates || templates.length === 0) {
    return `<div class="empty-state"><p>Henüz kayıtlı optik şablon yok.</p></div>`;
  }
  return `<div class="list-stack">
    ${templates
      .map((t) => {
        const sections = Array.isArray(t.sections_json) ? t.sections_json : [];
        const totalQ = sections.reduce((acc, s) => acc + Number(s.question_count || 0), 0);
        const fpp = Number(t.layout_json?.forms_per_page || 1);
        const fppMeta = getA4LayoutMeta(fpp);
        const modeBadge =
          t.mode === 'generic_calibrated'
            ? `<span class="badge badge-warning">Hazır Kalibrasyon</span>`
            : `<span class="badge badge-primary">Üretilen PDF</span>`;
        const fppBadge =
          t.mode !== 'generic_calibrated'
            ? `<span class="badge badge-secondary">${fpp} Form/A4 (${fppMeta.sub})</span>`
            : '';

        return `
          <div class="list-item" style="flex-wrap:wrap;">
            <div class="list-item-main" style="min-width:200px;">
              <div class="list-item-title">${escapeHtml(t.name)} ${modeBadge} ${fppBadge}</div>
              <div class="list-item-meta">
                <span>${totalQ} Soru</span>
                <span>•</span>
                <span>${sections.map((s) => `${escapeHtml(s.name)} (${s.question_count})`).join(', ') || escapeHtml(t.template_type)}</span>
              </div>
            </div>
            <div class="btn-row">
              ${
                t.mode !== 'generic_calibrated'
                  ? `<button type="button" class="btn btn-primary btn-sm" data-dl-tpl-pdf="${t.id}">⬇️ PDF İndir</button>`
                  : ''
              }
              <button type="button" class="btn btn-soft btn-sm" data-create-exam-tpl="${t.id}">📝 Sınav Oluştur</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-del-tpl="${t.id}">Sil</button>
            </div>
          </div>
        `;
      })
      .join('')}
  </div>`;
}

function bindTemplateListActions(container, refresh) {
  container.querySelectorAll('#templates-list-wrap [data-dl-tpl-pdf]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tplId = Number(btn.dataset.dlTplPdf);
      btn.disabled = true;
      try {
        await api.downloadTemplatePdf(tplId);
        showToast('Optik form PDF indirildi', 'success');
      } catch (err) {
        showToast(err.message || 'PDF oluşturulamadı', 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
  container.querySelectorAll('[data-del-tpl]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Bu optik şablonu silmek istediğinize emin misiniz?')) return;
      try {
        await api.deleteTemplate(btn.dataset.delTpl);
        showToast('Şablon silindi', 'success');
        refresh();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

// ============================================================================
// ALT SEKME B: SÜPER PRATİK HAZIR OPTİK KALİBRASYON SİHİRBAZI
// ============================================================================

const QUICK_CHIPS = [
  { id: 'turkce_20', label: 'Türkçe (20)', type: 'section', name: 'Türkçe', questionCount: 20, choicesCount: 4, coefficient: 4.0 },
  { id: 'turkce_25', label: 'Türkçe (25)', type: 'section', name: 'Türkçe', questionCount: 25, choicesCount: 4, coefficient: 4.0 },
  { id: 'inkilap_10', label: 'İnkılap (10)', type: 'section', name: 'T.C. İnkılap', questionCount: 10, choicesCount: 4, coefficient: 1.0 },
  { id: 'din_10', label: 'Din (10)', type: 'section', name: 'Din Kültürü', questionCount: 10, choicesCount: 4, coefficient: 1.0 },
  { id: 'ingilizce_10', label: 'İngilizce (10)', type: 'section', name: 'İngilizce', questionCount: 10, choicesCount: 4, coefficient: 1.0 },
  { id: 'matematik_20', label: 'Matematik (20)', type: 'section', name: 'Matematik', questionCount: 20, choicesCount: 4, coefficient: 4.0 },
  { id: 'fen_20', label: 'Fen (20)', type: 'section', name: 'Fen Bilimleri', questionCount: 20, choicesCount: 4, coefficient: 4.0 },
  { id: 'student_no_10', label: 'TC / Öğr No (10x10)', type: 'student_no', digits: 10, digitOrder: '0-9' },
  { id: 'booklet_ab', label: 'Kitapçık (A/B)', type: 'booklet', values: ['A', 'B'], direction: 'horizontal' },
];

const LGS_SEQUENCE = [
  { name: 'Türkçe', questionCount: 20, choicesCount: 4, coefficient: 4.0 },
  { name: 'T.C. İnkılap', questionCount: 10, choicesCount: 4, coefficient: 1.0 },
  { name: 'Din Kültürü', questionCount: 10, choicesCount: 4, coefficient: 1.0 },
  { name: 'İngilizce', questionCount: 10, choicesCount: 4, coefficient: 1.0 },
  { name: 'Matematik', questionCount: 20, choicesCount: 4, coefficient: 4.0 },
  { name: 'Fen Bilimleri', questionCount: 20, choicesCount: 4, coefficient: 4.0 },
];

async function renderCalibrationWizard(container) {
  const calibState = {
    referenceId: null,
    imgWidth: 1000,
    imgHeight: 1414,
    imageObj: null,
    detectedGrids: [],
    mode: 'three_point', // 'three_point' | 'box'
    zoom: 1,
    panMode: false,
    threePts: [], // [{x, y}, ...] in [0..1]
    aimPt: null, // current pointer norm coord for 3x loupe
    isAiming: false,
    blocks: [], // { id, rect, affineFrame, config, label, summary, snappedLayout }
    pendingBlock: null, // active preview block before adding
    selectedBlockIdx: null, // index in blocks[] when editing existing block
    dragAction: null,
  };

  let nextId = 1;

  container.innerHTML = `
    <div class="view-stack">
      <!-- Adım 1: Boş Optik Fotoğrafı Yükle -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">1. Boş Hazır Optik Formu Yükle</h2>
            <p class="card-subtitle">Kırtasiye veya kurumunuza ait boş (veya örnek işaretli) formun fotoğrafını seçin</p>
          </div>
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label for="calib-file-input">Fotoğraf Seç / Kamera ile Çek</label>
            <input id="calib-file-input" class="input" type="file" accept="image/*" />
          </div>
          <div class="field">
            <label for="calib-tpl-name">Kalibre Edilen Şablon Adı *</label>
            <input id="calib-tpl-name" class="input" type="text" placeholder="Örn: Kırtasiye 90 Soru Optik" />
          </div>
        </div>
      </section>

      <!-- Adım 2: Süper Pratik Kalibrasyon Alanı -->
      <section id="calib-workspace" class="card hidden">
        <div class="card-header">
          <div>
            <h2 class="card-title">2. Baloncukları Hızla Hizalayın</h2>
            <p class="card-subtitle">3 Nokta ile kağıt yamuk olsa bile tek seferde milimetrik yerleştirin</p>
          </div>
          <span id="calib-grid-badge" class="badge badge-secondary">0 blok tanımlı</span>
        </div>

        <!-- Tek Tıkla Hızlı Ders Çipleri -->
        <div style="margin-bottom:10px;">
          <div style="font-size:0.78rem; font-weight:700; color:var(--text-secondary); margin-bottom:6px;">
            ⚡ Tek Tıkla Hızlı Alan Seçimi:
          </div>
          <div id="calib-quick-chips" class="chip-row" style="display:flex; flex-wrap:wrap; gap:6px;">
            ${QUICK_CHIPS.map(
              (ch, i) => `
                <button
                  type="button"
                  class="subject-chip ${i === 0 ? 'active' : ''}"
                  data-chip-id="${ch.id}"
                >${escapeHtml(ch.label)}</button>
              `
            ).join('')}
          </div>
        </div>

        <!-- Alan Ayarları Paneli (Her zaman erişilebilir, kompakt) -->
        <div id="calib-block-editor" class="ak-section-card" style="margin-bottom:10px;">
          <div class="form-grid form-grid-2">
            <div class="field">
              <label for="cb-type">Alan Tipi</label>
              <select id="cb-type" class="select">
                <option value="section" selected>Ders Soru Bloğu</option>
                <option value="student_no">Öğrenci Numarası / TC</option>
                <option value="booklet">Kitapçık Türü (A/B)</option>
              </select>
            </div>
            <div class="field" id="cb-name-wrap">
              <label for="cb-name">Ders Adı</label>
              <input id="cb-name" class="input" type="text" value="Türkçe" placeholder="Örn: Matematik" />
            </div>
          </div>

          <div id="cb-section-opts" class="form-grid form-grid-3" style="margin-top:8px;">
            <div class="field">
              <label for="cb-start">Başlangıç Soru</label>
              <input id="cb-start" class="input" type="number" min="1" max="200" value="1" />
            </div>
            <div class="field">
              <label for="cb-count">Soru Sayısı</label>
              <input id="cb-count" class="input" type="number" min="1" max="100" value="20" />
            </div>
            <div class="field">
              <label for="cb-choices">Şık Sayısı</label>
              <select id="cb-choices" class="select">
                <option value="4" selected>4 Şık (A-D)</option>
                <option value="5">5 Şık (A-E)</option>
              </select>
            </div>
            <div class="field">
              <label for="cb-cols">Kutu İçi Sütun</label>
              <input id="cb-cols" class="input" type="number" min="1" max="5" value="1" />
            </div>
            <div class="field">
              <label for="cb-coef">LGS Katsayı</label>
              <input id="cb-coef" class="input" type="number" step="0.1" min="0.1" max="20" value="4.0" />
            </div>
            <div class="field">
              <label for="cb-radius">Baloncuk Çapı</label>
              <input id="cb-radius" class="input" type="number" step="0.04" min="0.18" max="0.75" value="0.38" />
            </div>
          </div>

          <div id="cb-student-opts" class="form-grid form-grid-2 hidden" style="margin-top:8px;">
            <div class="field">
              <label for="cb-digits">Hane Sayısı (Sütun)</label>
              <input id="cb-digits" class="input" type="number" min="2" max="12" value="10" />
            </div>
            <div class="field">
              <label for="cb-st-rows">Rakam Aralığı</label>
              <select id="cb-st-rows" class="select">
                <option value="0-9" selected>0 - 9 (10 Satır)</option>
                <option value="1-0">1 - 9, 0 (10 Satır)</option>
              </select>
            </div>
          </div>

          <div id="cb-booklet-opts" class="form-grid form-grid-2 hidden" style="margin-top:8px;">
            <div class="field">
              <label for="cb-booklet-vals">Seçenekler</label>
              <select id="cb-booklet-vals" class="select">
                <option value="A,B" selected>A, B</option>
                <option value="A,B,C,D">A, B, C, D</option>
              </select>
            </div>
            <div class="field">
              <label for="cb-booklet-dir">Dizilim</label>
              <select id="cb-booklet-dir" class="select">
                <option value="horizontal" selected>Yatay (Yan Yana)</option>
                <option value="vertical">Dikey (Alt Alta)</option>
              </select>
            </div>
          </div>
        </div>

        <!-- Kalibrasyon Mod Seçici -->
        <div class="segmented-tabs" style="margin-bottom:10px;">
          <button type="button" class="seg-btn active" data-calib-mode="three_point">
            🎯 3 Nokta ile Hizala (Önerilen)
          </button>
          <button type="button" class="seg-btn" data-calib-mode="box">
            ⬜ Kutu Çiz / Taşı / Boyutlandır
          </button>
        </div>

        <!-- 3 Nokta Rehber Banner -->
        <div id="calib-step-guide" class="calib-step-guide" style="border:1.5px solid var(--primary); background:var(--primary-soft); border-radius:12px; padding:10px 12px; margin-bottom:10px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
          <div style="display:flex; align-items:center; gap:8px; flex:1; min-width:220px;">
            <span id="calib-step-pill" class="badge badge-primary" style="background:var(--primary); color:#fff; font-size:0.78rem;">1 / 3</span>
            <span id="calib-step-text" style="font-size:0.84rem; font-weight:700; color:var(--text-primary);"></span>
          </div>
          <button type="button" id="calib-reset-pts" class="btn btn-outline btn-sm">↺ Noktaları Sıfırla</button>
        </div>

        <!-- Zoom & Kaydır Çubuğu -->
        <div class="calib-zoom-bar" style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
          <div class="btn-row">
            <button type="button" id="calib-zoom-in" class="btn btn-outline btn-sm">🔍+</button>
            <button type="button" id="calib-zoom-out" class="btn btn-outline btn-sm">🔍-</button>
            <button type="button" id="calib-zoom-fit" class="btn btn-outline btn-sm">Sığdır</button>
            <span id="calib-zoom-label" class="badge badge-secondary">100%</span>
          </div>
          <div class="btn-row">
            <button type="button" id="calib-pan-toggle" class="btn btn-outline btn-sm">✋ Kaydır: Kapalı</button>
          </div>
        </div>

        <!-- Canvas + Sabit Üst-Sağ 3x Büyüteç (Loupe) -->
        <div style="position:relative;">
          <div id="calib-canvas-wrap" class="calib-canvas-viewport" style="overflow:auto; max-height:72dvh;">
            <canvas id="calib-canvas" class="calib-canvas"></canvas>
          </div>
          <canvas
            id="calib-loupe"
            width="136"
            height="136"
            class="calib-loupe hidden"
            style="position:absolute; top:10px; right:10px; border-radius:50%; border:3px solid #14b8a6; box-shadow:0 8px 24px rgba(0,0,0,0.45); background:#0f172a; pointer-events:none; z-index:10;"
          ></canvas>
        </div>

        <!-- Aktif / Seçili Blok Hızlı Aksiyon & İnce Ayar (Nudge) Çubuğu -->
        <div id="calib-active-bar" class="ak-section-card hidden" style="margin-top:12px; border:1.5px solid var(--primary);">
          <div class="card-header" style="margin-bottom:8px;">
            <div>
              <strong id="calib-active-title" style="font-size:0.94rem;">Aktif Blok</strong>
              <p class="card-subtitle" style="margin:0;">1px kaydırın veya otomatik mıknatısla gerçek dairelere kilitleyin</p>
            </div>
            <button type="button" id="calib-clear-active" class="btn btn-outline btn-sm">Vazgeç</button>
          </div>

          <!-- İnce Ayar (Nudge) ve Boyut Çubuğu -->
          <div class="calib-nudge-bar" style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; padding:8px; background:var(--bg-surface); border:1px solid var(--border-color); border-radius:10px; margin-bottom:10px;">
            <div class="nudge-pad" style="gap:4px;">
              <span style="font-size:0.74rem; font-weight:700; color:var(--text-muted); margin-right:2px;">Kaydır:</span>
              <button type="button" class="nudge-btn" data-nudge="-1,0" title="1px Sola">←</button>
              <button type="button" class="nudge-btn" data-nudge="0,-1" title="1px Yukarı">↑</button>
              <button type="button" class="nudge-btn" data-nudge="0,1" title="1px Aşağı">↓</button>
              <button type="button" class="nudge-btn" data-nudge="1,0" title="1px Sağa">→</button>
            </div>
            <div class="nudge-pad" style="flex-wrap:wrap; gap:4px;">
              <button type="button" class="nudge-btn" data-scale-w="-2">Genişlik -</button>
              <button type="button" class="nudge-btn" data-scale-w="2">Genişlik +</button>
              <button type="button" class="nudge-btn" data-scale-h="-2">Yükseklik -</button>
              <button type="button" class="nudge-btn" data-scale-h="2">Yükseklik +</button>
              <button type="button" class="nudge-btn" data-scale-r="-0.03">Çap -</button>
              <button type="button" class="nudge-btn" data-scale-r="0.03">Çap +</button>
            </div>
          </div>

          <div class="btn-row">
            <button type="button" id="calib-snap-btn" class="btn btn-secondary" style="flex:1; min-width:170px;">
              🧲 Baloncuklara Oturt (Otomatik Snap)
            </button>
            <button type="button" id="calib-commit-btn" class="btn btn-primary" style="flex:1; min-width:170px;">
              ✓ Bu Bloğu Ekle
            </button>
          </div>
        </div>

        <!-- Pratik Hızlandırıcılar: Yanına Kopyala & Şimdi Test Oku -->
        <div class="btn-row" style="margin-top:12px;">
          <button type="button" id="calib-copy-next-btn" class="btn btn-soft" style="flex:1; min-width:180px;">
            ➡️ Yanına Kopyala (Sıradaki Ders)
          </button>
          <button type="button" id="calib-test-read-btn" class="btn btn-warning-soft" style="flex:1; min-width:180px;">
            ✅ Şimdi Test Oku
          </button>
        </div>

        <div class="divider"></div>
        <h3 class="card-title" style="font-size:0.92rem; margin-bottom:8px;">Tanımlanan Bloklar (Düzenlemek için tıklayın)</h3>
        <div id="calib-blocks-list" class="list-stack"></div>

        <button type="button" id="calib-save-btn" class="btn btn-primary btn-lg btn-block" style="margin-top:14px;">
          💾 Kalibrasyonu Şablon Olarak Kaydet
        </button>
      </section>
    </div>
  `;

  const fileInput = document.getElementById('calib-file-input');
  const workspace = document.getElementById('calib-workspace');
  const canvasWrap = document.getElementById('calib-canvas-wrap');
  const canvas = document.getElementById('calib-canvas');
  const ctx = canvas.getContext('2d');
  const loupeCanvas = document.getElementById('calib-loupe');
  const activeBar = document.getElementById('calib-active-bar');
  const activeTitle = document.getElementById('calib-active-title');
  const commitBtn = document.getElementById('calib-commit-btn');

  const cbType = document.getElementById('cb-type');
  const cbNameWrap = document.getElementById('cb-name-wrap');
  const cbSecOpts = document.getElementById('cb-section-opts');
  const cbStOpts = document.getElementById('cb-student-opts');
  const cbBkOpts = document.getElementById('cb-booklet-opts');

  function readCurrentEditorConfig() {
    const type = cbType.value;
    if (type === 'student_no') {
      return {
        type,
        digits: Math.max(2, Math.min(12, Number(document.getElementById('cb-digits').value) || 10)),
        digitOrder: document.getElementById('cb-st-rows').value,
        radiusScale: Number(document.getElementById('cb-radius').value) || 0.36,
      };
    }
    if (type === 'booklet') {
      return {
        type,
        values: document.getElementById('cb-booklet-vals').value.split(','),
        direction: document.getElementById('cb-booklet-dir').value,
        radiusScale: Number(document.getElementById('cb-radius').value) || 0.36,
      };
    }
    return {
      type: 'section',
      name: document.getElementById('cb-name').value.trim() || 'Ders',
      startNumber: Math.max(1, Number(document.getElementById('cb-start').value) || 1),
      questionCount: Math.max(1, Number(document.getElementById('cb-count').value) || 20),
      choicesCount: Number(document.getElementById('cb-choices').value) || 4,
      cols: Math.max(1, Math.min(5, Number(document.getElementById('cb-cols').value) || 1)),
      coefficient: Number(document.getElementById('cb-coef').value) || 1.0,
      radiusScale: Number(document.getElementById('cb-radius').value) || 0.38,
    };
  }

  function applyConfigToEditor(cfg) {
    cbType.value = cfg.type;
    if (cfg.type === 'section') {
      document.getElementById('cb-name').value = cfg.name || 'Ders';
      document.getElementById('cb-start').value = String(cfg.startNumber || 1);
      document.getElementById('cb-count').value = String(cfg.questionCount || 20);
      document.getElementById('cb-choices').value = String(cfg.choicesCount || 4);
      document.getElementById('cb-cols').value = String(cfg.cols || 1);
      document.getElementById('cb-coef').value = String(cfg.coefficient || 1.0);
      document.getElementById('cb-radius').value = String(cfg.radiusScale || 0.38);
    } else if (cfg.type === 'student_no') {
      document.getElementById('cb-digits').value = String(cfg.digits || 10);
      document.getElementById('cb-st-rows').value = cfg.digitOrder || '0-9';
    } else if (cfg.type === 'booklet') {
      document.getElementById('cb-booklet-vals').value = (cfg.values || ['A', 'B']).join(',');
      document.getElementById('cb-booklet-dir').value = cfg.direction || 'horizontal';
    }
    syncEditorVisibility(false);
  }

  function getActiveBlockRef() {
    if (calibState.pendingBlock) return { block: calibState.pendingBlock, isPending: true };
    if (
      calibState.selectedBlockIdx !== null &&
      calibState.blocks[calibState.selectedBlockIdx]
    ) {
      return { block: calibState.blocks[calibState.selectedBlockIdx], isPending: false };
    }
    return null;
  }

  function formatBlockTitleAndSummary(cfg) {
    const label =
      cfg.type === 'student_no'
        ? `Öğrenci No (${cfg.digits} Hane)`
        : cfg.type === 'booklet'
        ? `Kitapçık (${cfg.values.join('/')})`
        : `${cfg.name} (${cfg.startNumber}-${cfg.startNumber + cfg.questionCount - 1})`;
    const summary =
      cfg.type === 'section'
        ? `${cfg.questionCount} soru • ${cfg.choicesCount} şık • Katsayı ${cfg.coefficient}`
        : cfg.type === 'student_no'
        ? `${cfg.digits} sütun × 10 rakam`
        : `${cfg.values.length} seçenek (${cfg.direction === 'vertical' ? 'Dikey' : 'Yatay'})`;
    return { label, summary };
  }

  function syncActiveBarUI() {
    const ref = getActiveBlockRef();
    if (!ref) {
      activeBar.classList.add('hidden');
      return;
    }
    activeBar.classList.remove('hidden');
    const { label } = formatBlockTitleAndSummary(ref.block.config);
    activeTitle.textContent = ref.isPending ? `Önizleme: ${label}` : `Seçili Blok: ${label}`;
    commitBtn.classList.toggle('hidden', !ref.isPending);
  }

  function syncStepGuide() {
    const guide = document.getElementById('calib-step-guide');
    const pill = document.getElementById('calib-step-pill');
    const text = document.getElementById('calib-step-text');
    if (!guide || !pill || !text) return;

    if (calibState.mode !== 'three_point') {
      guide.classList.add('hidden');
      return;
    }
    guide.classList.remove('hidden');

    const cfg = readCurrentEditorConfig();
    const { rows, cols } = getBlockGridDims(cfg);
    const is1D = rows === 1 || cols === 1;
    const totalSteps = is1D ? 2 : 3;
    const cur = calibState.threePts.length;

    if (calibState.pendingBlock) {
      pill.textContent = 'Hazır';
      text.textContent = 'Baloncuklar yerleştirildi! Aşağıdan ince ayar/snap yapıp "✓ Bu Bloğu Ekle"ye basın.';
      return;
    }

    pill.textContent = `${Math.min(cur + 1, totalSteps)} / ${totalSteps}`;
    if (cur === 0) {
      if (cfg.type === 'booklet') {
        text.textContent =
          cfg.direction === 'vertical'
            ? '1. Adım: En üst kitapçık baloncuğunun (A) tam ortasına dokunun'
            : '1. Adım: En sol kitapçık baloncuğunun (A) tam ortasına dokunun';
      } else {
        text.textContent = '1. Adım: İlk sorunun (veya ilk sütunun) en sol-üst baloncuğunun (A veya 0) tam ortasına dokunun';
      }
    } else if (cur === 1) {
      if (cfg.type === 'booklet') {
        text.textContent =
          cfg.direction === 'vertical'
            ? '2. Adım: En alt kitapçık baloncuğunun tam ortasına dokunun'
            : '2. Adım: En sağ kitapçık baloncuğunun tam ortasına dokunun';
      } else {
        text.textContent = '2. Adım: Aynı satırın en sağ baloncuğunun (D/E veya son hane) tam ortasına dokunun';
      }
    } else {
      text.textContent = '3. Adım: Son satırın en sol baloncuğunun tam ortasına dokunun';
    }
  }

  function syncEditorVisibility(updateActiveBlock = true) {
    const t = cbType.value;
    cbNameWrap.classList.toggle('hidden', t !== 'section');
    cbSecOpts.classList.toggle('hidden', t !== 'section');
    cbStOpts.classList.toggle('hidden', t !== 'student_no');
    cbBkOpts.classList.toggle('hidden', t !== 'booklet');

    if (updateActiveBlock) {
      const ref = getActiveBlockRef();
      if (ref) {
        ref.block.config = readCurrentEditorConfig();
        ref.block.snappedLayout = null;
        if (ref.block.affineFrame) {
          const bubbles = computeBubblesForBlock(ref.block, ref.block.config, calibState.imgWidth, calibState.imgHeight);
          ref.block.rect = computeRectFromBubbles(bubbles, calibState.imgWidth, calibState.imgHeight);
        }
        const { label, summary } = formatBlockTitleAndSummary(ref.block.config);
        ref.block.label = label;
        ref.block.summary = summary;
        if (!ref.isPending) renderBlocksList();
        syncActiveBarUI();
      }
    }
    syncStepGuide();
    redrawCanvas();
  }

  cbType.addEventListener('change', () => syncEditorVisibility(true));
  [
    'cb-name',
    'cb-start',
    'cb-count',
    'cb-choices',
    'cb-cols',
    'cb-coef',
    'cb-radius',
    'cb-digits',
    'cb-st-rows',
    'cb-booklet-vals',
    'cb-booklet-dir',
  ].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => syncEditorVisibility(true));
    document.getElementById(id)?.addEventListener('change', () => syncEditorVisibility(true));
  });

  // Hızlı Ders Çipleri
  document.querySelectorAll('[data-chip-id]').forEach((chipBtn) => {
    chipBtn.addEventListener('click', () => {
      const chip = QUICK_CHIPS.find((c) => c.id === chipBtn.dataset.chipId);
      if (!chip) return;
      document.querySelectorAll('[data-chip-id]').forEach((b) => {
        const active = b === chipBtn;
        b.classList.toggle('active', active);
      });

      const cfg =
        chip.type === 'section'
          ? {
              type: 'section',
              name: chip.name,
              startNumber: 1,
              questionCount: chip.questionCount,
              choicesCount: chip.choicesCount,
              cols: 1,
              coefficient: chip.coefficient,
              radiusScale: Number(document.getElementById('cb-radius')?.value) || 0.38,
            }
          : chip.type === 'student_no'
          ? {
              type: 'student_no',
              digits: chip.digits,
              digitOrder: chip.digitOrder,
              radiusScale: 0.36,
            }
          : {
              type: 'booklet',
              values: chip.values,
              direction: chip.direction,
              radiusScale: 0.36,
            };

      calibState.threePts = [];
      calibState.selectedBlockIdx = null;
      applyConfigToEditor(cfg);
      if (calibState.pendingBlock) {
        calibState.pendingBlock.config = cfg;
        calibState.pendingBlock.snappedLayout = null;
      }
      syncActiveBarUI();
      syncStepGuide();
      renderBlocksList();
      redrawCanvas();
      showToast(`${chip.label} seçildi — 3 noktaya dokunun veya kutu çizin`, 'info', 2000);
    });
  });

  // Mod geçişi (3 Nokta vs Kutu Çiz/Taşı/Boyutlandır)
  document.querySelectorAll('[data-calib-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      calibState.mode = btn.dataset.calibMode;
      document.querySelectorAll('[data-calib-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.calibMode === calibState.mode);
      });
      calibState.threePts = [];
      calibState.dragAction = null;
      updateCanvasCursorAndTouch();
      syncStepGuide();
      redrawCanvas();
    });
  });

  document.getElementById('calib-reset-pts')?.addEventListener('click', () => {
    calibState.threePts = [];
    calibState.pendingBlock = null;
    syncActiveBarUI();
    syncStepGuide();
    redrawCanvas();
  });

  // Zoom & Pan kontrolleri
  function applyZoom(newZoom) {
    calibState.zoom = Math.max(1, Math.min(3.5, Number(newZoom.toFixed(2))));
    canvas.style.width = `${calibState.zoom * 100}%`;
    const lbl = document.getElementById('calib-zoom-label');
    if (lbl) lbl.textContent = `${Math.round(calibState.zoom * 100)}%`;
    if (calibState.zoom === 1) {
      calibState.panMode = false;
      updatePanButtonUI();
    }
    updateCanvasCursorAndTouch();
  }

  function updatePanButtonUI() {
    const panBtn = document.getElementById('calib-pan-toggle');
    if (!panBtn) return;
    panBtn.textContent = calibState.panMode ? '✋ Kaydır: Açık' : '✋ Kaydır: Kapalı';
    panBtn.classList.toggle('btn-primary', calibState.panMode);
    panBtn.classList.toggle('btn-outline', !calibState.panMode);
  }

  function updateCanvasCursorAndTouch() {
    if (calibState.panMode) {
      canvas.style.touchAction = 'pan-x pan-y';
      canvas.style.cursor = 'grab';
    } else {
      canvas.style.touchAction = 'none';
      canvas.style.cursor = calibState.mode === 'three_point' ? 'crosshair' : 'default';
    }
  }

  document.getElementById('calib-zoom-in')?.addEventListener('click', () => applyZoom(calibState.zoom + 0.4));
  document.getElementById('calib-zoom-out')?.addEventListener('click', () => applyZoom(calibState.zoom - 0.4));
  document.getElementById('calib-zoom-fit')?.addEventListener('click', () => {
    applyZoom(1);
    canvasWrap.scrollTop = 0;
    canvasWrap.scrollLeft = 0;
  });
  document.getElementById('calib-pan-toggle')?.addEventListener('click', () => {
    calibState.panMode = !calibState.panMode;
    updatePanButtonUI();
    updateCanvasCursorAndTouch();
  });

  // İnce Ayar (Nudge) & Boyut butonları
  document.querySelectorAll('[data-nudge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ref = getActiveBlockRef();
      if (!ref) return;
      const [pxX, pxY] = btn.dataset.nudge.split(',').map(Number);
      const dx = pxX / calibState.imgWidth;
      const dy = pxY / calibState.imgHeight;
      translateBlock(ref.block, dx, dy);
      redrawCanvas();
    });
  });

  document.querySelectorAll('[data-scale-w]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ref = getActiveBlockRef();
      if (!ref) return;
      const dw = Number(btn.dataset.scaleW) / calibState.imgWidth;
      adjustBlockScale(ref.block, dw, 0);
      redrawCanvas();
    });
  });

  document.querySelectorAll('[data-scale-h]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ref = getActiveBlockRef();
      if (!ref) return;
      const dh = Number(btn.dataset.scaleH) / calibState.imgHeight;
      adjustBlockScale(ref.block, 0, dh);
      redrawCanvas();
    });
  });

  document.querySelectorAll('[data-scale-r]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ref = getActiveBlockRef();
      if (!ref) return;
      const dr = Number(btn.dataset.scaleR);
      const nextR = Math.max(0.18, Math.min(0.75, Number((ref.block.config.radiusScale || 0.38) + dr)));
      ref.block.config.radiusScale = Number(nextR.toFixed(2));
      document.getElementById('cb-radius').value = String(ref.block.config.radiusScale);
      if (ref.block.snappedLayout) {
        updateSnappedRadius(ref.block, ref.block.config.radiusScale);
      }
      redrawCanvas();
    });
  });

  document.getElementById('calib-clear-active')?.addEventListener('click', () => {
    calibState.pendingBlock = null;
    calibState.selectedBlockIdx = null;
    calibState.threePts = [];
    syncActiveBarUI();
    syncStepGuide();
    renderBlocksList();
    redrawCanvas();
  });

  // Blok Ekleme (Önizlemeden kalıcı listeye)
  document.getElementById('calib-commit-btn')?.addEventListener('click', () => {
    if (!calibState.pendingBlock) return;
    const blk = calibState.pendingBlock;
    const { label, summary } = formatBlockTitleAndSummary(blk.config);
    blk.label = label;
    blk.summary = summary;
    calibState.blocks.push(blk);
    calibState.pendingBlock = null;
    calibState.selectedBlockIdx = calibState.blocks.length - 1;
    calibState.threePts = [];

    syncActiveBarUI();
    syncStepGuide();
    renderBlocksList();
    redrawCanvas();
    showToast(`${label} eklendi`, 'success');
  });

  // 🧲 Baloncuklara Oturt (Otomatik Snap)
  document.getElementById('calib-snap-btn')?.addEventListener('click', async () => {
    const ref = getActiveBlockRef();
    if (!ref || !calibState.referenceId) {
      showToast('Önce bir alan tanımlayın veya seçin', 'warning');
      return;
    }
    if (typeof api.snapGenericGrid !== 'function') {
      showToast('Otomatik snap uç noktası henüz hazır değil', 'error');
      return;
    }
    const snapBtn = document.getElementById('calib-snap-btn');
    snapBtn.disabled = true;
    const orig = snapBtn.innerHTML;
    snapBtn.innerHTML = '⏳ Baloncuklar Taranıyor...';
    try {
      const payloadBlock = blockToSnapPayload(ref.block, calibState.imgWidth, calibState.imgHeight, 1);
      const res = await api.snapGenericGrid(calibState.referenceId, payloadBlock);
      if (res && res.block_layout) {
        applySnapResultToBlock(ref.block, res.block_layout, calibState.imgWidth, calibState.imgHeight);
        redrawCanvas();
        const cnt = res.snapped_count ?? '?';
        const shift = Number(res.avg_shift_px || 0).toFixed(1);
        showToast(`🧲 ${cnt} baloncuk gerçek daire merkezine oturtuldu (ort. ${shift} px)`, 'success');
      } else {
        showToast('Snap yanıtı boş döndü', 'warning');
      }
    } catch (err) {
      showToast(err.message || 'Baloncuklara oturtma başarısız', 'error');
    } finally {
      snapBtn.disabled = false;
      snapBtn.innerHTML = orig;
    }
  });

  // ➡️ Yanına Kopyala (Sıradaki Ders)
  document.getElementById('calib-copy-next-btn')?.addEventListener('click', () => {
    const sourceBlock =
      (calibState.pendingBlock?.config?.type === 'section' ? calibState.pendingBlock : null) ||
      (calibState.selectedBlockIdx !== null && calibState.blocks[calibState.selectedBlockIdx]?.config?.type === 'section'
        ? calibState.blocks[calibState.selectedBlockIdx]
        : null) ||
      [...calibState.blocks].reverse().find((b) => b.config.type === 'section');

    if (!sourceBlock) {
      showToast('Önce en az bir ders bloğu tanımlayın', 'warning');
      return;
    }

    // Eğer kopyalanan kaynak henüz pending ise önce ekle
    if (sourceBlock === calibState.pendingBlock) {
      const { label, summary } = formatBlockTitleAndSummary(sourceBlock.config);
      sourceBlock.label = label;
      sourceBlock.summary = summary;
      calibState.blocks.push(sourceBlock);
      calibState.pendingBlock = null;
    }

    // Sıradaki LGS dersini bul
    const curNameNorm = (sourceBlock.config.name || '').toLowerCase();
    let seqIdx = LGS_SEQUENCE.findIndex((s) => curNameNorm.includes(s.name.toLowerCase().slice(0, 4)));
    if (seqIdx === -1) seqIdx = 0;
    const nextSpec = LGS_SEQUENCE[(seqIdx + 1) % LGS_SEQUENCE.length];

    const colGap = Math.max(0.025, sourceBlock.rect.w * 0.25);
    const shiftX = sourceBlock.rect.w + colGap;
    const clampedShiftX = Math.min(shiftX, Math.max(0, 0.98 - (sourceBlock.rect.x + sourceBlock.rect.w)));

    const newCfg = {
      type: 'section',
      name: nextSpec.name,
      startNumber: 1,
      questionCount: nextSpec.questionCount,
      choicesCount: nextSpec.choicesCount,
      cols: sourceBlock.config.cols || 1,
      coefficient: nextSpec.coefficient,
      radiusScale: sourceBlock.config.radiusScale || 0.38,
    };

    const newBlock = cloneSectionBlockShifted(
      sourceBlock,
      newCfg,
      clampedShiftX > 0.005 ? clampedShiftX : 0.04,
      0
    );
    const { label, summary } = formatBlockTitleAndSummary(newCfg);
    newBlock.label = label;
    newBlock.summary = summary;

    calibState.blocks.push(newBlock);
    calibState.selectedBlockIdx = calibState.blocks.length - 1;
    calibState.pendingBlock = null;
    calibState.threePts = [];

    applyConfigToEditor(newCfg);
    syncActiveBarUI();
    syncStepGuide();
    renderBlocksList();
    redrawCanvas();
    showToast(`➡️ ${label} sağa kopyalandı! Gerekirse ok tuşları veya Snap ile hizalayın.`, 'success');
  });

  // ✅ Şimdi Test Oku
  document.getElementById('calib-test-read-btn')?.addEventListener('click', async () => {
    if (!calibState.referenceId) {
      showToast('Önce referans form fotoğrafı yükleyin', 'warning');
      return;
    }
    const allBlocks = [
      ...calibState.blocks,
      ...(calibState.pendingBlock ? [calibState.pendingBlock] : []),
    ];
    if (!allBlocks.some((b) => b.config.type === 'section')) {
      showToast('Test okuması için en az bir ders bloğu tanımlayın', 'warning');
      return;
    }
    if (typeof api.testReadCalibration !== 'function') {
      showToast('Test okuma uç noktası henüz hazır değil', 'error');
      return;
    }

    const btn = document.getElementById('calib-test-read-btn');
    btn.disabled = true;
    const orig = btn.innerHTML;
    btn.innerHTML = '⏳ Okunuyor...';
    try {
      const layout_json = buildCalibratedLayoutJson({
        ...calibState,
        blocks: allBlocks,
      });
      const res = await api.testReadCalibration(calibState.referenceId, layout_json);
      openTestReadModal(res);
    } catch (err) {
      showToast(err.message || 'Test okuma başarısız', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  });

  // Canvas Çizim & Büyüteç
  function redrawCanvas() {
    if (!calibState.imageObj) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(calibState.imageObj, 0, 0, w, h);

    // Backend detected_grids önerileri
    calibState.detectedGrids.forEach((g) => {
      const rx = normalizeCoord(g.x, calibState.imgWidth);
      const ry = normalizeCoord(g.y, calibState.imgHeight);
      const rw = normalizeCoord(g.w ?? g.width, calibState.imgWidth);
      const rh = normalizeCoord(g.h ?? g.height, calibState.imgHeight);
      if (rw <= 0 || rh <= 0) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(rx * w, ry * h, rw * w, rh * h);
      ctx.restore();
    });

    // Kayıtlı bloklar
    calibState.blocks.forEach((blk, idx) => {
      const isSelected = idx === calibState.selectedBlockIdx;
      drawBlockOverlay(
        ctx,
        w,
        h,
        blk,
        isSelected ? '#2563eb' : '#16a34a',
        blk.label,
        isSelected && calibState.mode === 'box'
      );
    });

    // Önizleme bloğu
    if (calibState.pendingBlock) {
      const { label } = formatBlockTitleAndSummary(calibState.pendingBlock.config);
      drawBlockOverlay(
        ctx,
        w,
        h,
        calibState.pendingBlock,
        '#f59e0b',
        `${label} (Önizleme)`,
        calibState.mode === 'box'
      );
    }

    // 3 Nokta işaretleri
    if (calibState.mode === 'three_point' && calibState.threePts.length > 0) {
      calibState.threePts.forEach((pt, idx) => {
        const px = pt.x * w;
        const py = pt.y * h;
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.fillStyle = '#e11d48';
        ctx.beginPath();
        ctx.arc(px, py, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), px, py + 0.5);
        ctx.restore();
      });
    }

    // 3x Büyüteç (Loupe) güncelle
    if (calibState.aimPt && !calibState.panMode) {
      const showLoupe =
        (calibState.mode === 'three_point' && !calibState.pendingBlock) ||
        (calibState.mode === 'box' && calibState.dragAction?.kind === 'resize');
      if (showLoupe) {
        loupeCanvas.classList.remove('hidden');
        drawMagnifierLoupe(loupeCanvas, calibState.imageObj, calibState.aimPt);
      } else {
        loupeCanvas.classList.add('hidden');
      }
    } else {
      loupeCanvas.classList.add('hidden');
    }
  }

  function drawBlockOverlay(ctx2d, cw, ch, blk, color, label, showHandles) {
    const rect = blk.rect;
    const x = rect.x * cw;
    const y = rect.y * ch;
    const rw = rect.w * cw;
    const rh = rect.h * ch;

    ctx2d.save();
    ctx2d.strokeStyle = color;
    ctx2d.lineWidth = showHandles ? 2.8 : 2.2;
    ctx2d.fillStyle = `${color}1f`;
    ctx2d.fillRect(x, y, rw, rh);
    ctx2d.strokeRect(x, y, rw, rh);

    // Etiket
    ctx2d.fillStyle = color;
    const tagW = Math.min(Math.max(rw, 110), Math.max(85, label.length * 7.5 + 16));
    ctx2d.fillRect(x, Math.max(0, y - 20), tagW, 20);
    ctx2d.fillStyle = '#ffffff';
    ctx2d.font = 'bold 11.5px sans-serif';
    ctx2d.fillText(label, x + 6, Math.max(14, y - 6));

    // Baloncuk merkezlerini ve dairelerini çiz
    const bubbles = computeBubblesForBlock(blk, blk.config, cw, ch);
    const minDim = Math.min(cw, ch);
    ctx2d.strokeStyle = blk.snappedLayout ? '#059669' : color;
    ctx2d.lineWidth = 1.6;
    bubbles.forEach((b) => {
      const bx = b.x * cw;
      const by = b.y * ch;
      const br = Math.max(2.5, b.r * minDim);
      ctx2d.beginPath();
      ctx2d.arc(bx, by, br, 0, Math.PI * 2);
      ctx2d.stroke();
    });

    // 4 köşe tutamacı
    if (showHandles) {
      const hs = 10;
      const corners = [
        [x, y],
        [x + rw, y],
        [x + rw, y + rh],
        [x, y + rh],
      ];
      corners.forEach(([cx, cy]) => {
        ctx2d.fillStyle = '#ffffff';
        ctx2d.strokeStyle = color;
        ctx2d.lineWidth = 2.5;
        ctx2d.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
        ctx2d.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
      });
    }
    ctx2d.restore();
  }

  function renderBlocksList() {
    const listEl = document.getElementById('calib-blocks-list');
    const badge = document.getElementById('calib-grid-badge');
    if (badge) badge.textContent = `${calibState.blocks.length} blok tanımlı`;

    if (calibState.blocks.length === 0) {
      listEl.innerHTML = `<div class="empty-state" style="padding:12px;"><p>Henüz blok eklenmedi. 3 noktaya dokunun veya kutu çizin.</p></div>`;
      return;
    }

    listEl.innerHTML = calibState.blocks
      .map((b, i) => {
        const isSel = i === calibState.selectedBlockIdx;
        return `
          <div class="list-item clickable ${isSel ? 'selected' : ''}" data-sel-blk="${i}" style="${
            isSel ? 'border-color:var(--secondary); background:var(--secondary-soft);' : ''
          }">
            <div class="list-item-main">
              <div class="list-item-title">
                ${escapeHtml(b.label)}
                ${b.snappedLayout ? '<span class="badge badge-success">🧲 Snap</span>' : ''}
              </div>
              <div class="list-item-meta">${escapeHtml(b.summary)}</div>
            </div>
            <button type="button" class="btn btn-danger-soft btn-sm" data-rm-blk="${i}">Sil</button>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-sel-blk]').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('[data-rm-blk]')) return;
        const idx = Number(item.dataset.selBlk);
        calibState.selectedBlockIdx = idx;
        calibState.pendingBlock = null;
        applyConfigToEditor(calibState.blocks[idx].config);
        syncActiveBarUI();
        renderBlocksList();
        redrawCanvas();
      });
    });

    listEl.querySelectorAll('[data-rm-blk]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.rmBlk);
        calibState.blocks.splice(idx, 1);
        if (calibState.selectedBlockIdx === idx) calibState.selectedBlockIdx = null;
        else if (calibState.selectedBlockIdx > idx) calibState.selectedBlockIdx -= 1;
        syncActiveBarUI();
        renderBlocksList();
        redrawCanvas();
      });
    });
  }

  // Canvas Pointer Etkileşimleri
  function getCanvasNormPoint(evt) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height));
    return { x, y };
  }

  function findCornerHandle(pt, rect) {
    const tolX = 16 / canvas.getBoundingClientRect().width;
    const tolY = 16 / canvas.getBoundingClientRect().height;
    const corners = [
      { name: 'tl', x: rect.x, y: rect.y },
      { name: 'tr', x: rect.x + rect.w, y: rect.y },
      { name: 'br', x: rect.x + rect.w, y: rect.y + rect.h },
      { name: 'bl', x: rect.x, y: rect.y + rect.h },
    ];
    return corners.find((c) => Math.abs(pt.x - c.x) <= tolX && Math.abs(pt.y - c.y) <= tolY)?.name || null;
  }

  function isPointInRect(pt, r) {
    return pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!calibState.imageObj || calibState.panMode) return;
    const pt = getCanvasNormPoint(e);
    calibState.aimPt = pt;

    if (calibState.mode === 'three_point') {
      if (calibState.pendingBlock) return;
      canvas.setPointerCapture(e.pointerId);
      calibState.isAiming = true;
      redrawCanvas();
      return;
    }

    // Kutu Çiz / Taşı / Boyutlandır modu
    canvas.setPointerCapture(e.pointerId);
    const activeRef = getActiveBlockRef();
    if (activeRef) {
      const corner = findCornerHandle(pt, activeRef.block.rect);
      if (corner) {
        calibState.dragAction = {
          kind: 'resize',
          corner,
          origRect: { ...activeRef.block.rect },
          target: activeRef.block,
        };
        redrawCanvas();
        return;
      }
      if (isPointInRect(pt, activeRef.block.rect)) {
        calibState.dragAction = {
          kind: 'move',
          lastPt: pt,
          target: activeRef.block,
        };
        return;
      }
    }

    // Başka bir kayıtlı bloğa tıklandı mı?
    const hitIdx = [...calibState.blocks].reverse().findIndex((b) => isPointInRect(pt, b.rect));
    if (hitIdx !== -1) {
      const realIdx = calibState.blocks.length - 1 - hitIdx;
      calibState.selectedBlockIdx = realIdx;
      calibState.pendingBlock = null;
      applyConfigToEditor(calibState.blocks[realIdx].config);
      syncActiveBarUI();
      renderBlocksList();
      calibState.dragAction = {
        kind: 'move',
        lastPt: pt,
        target: calibState.blocks[realIdx],
      };
      redrawCanvas();
      return;
    }

    // Yeni kutu çizimi başlat
    calibState.selectedBlockIdx = null;
    calibState.dragAction = {
      kind: 'draw',
      startPt: pt,
    };
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!calibState.imageObj || calibState.panMode) return;
    const pt = getCanvasNormPoint(e);
    calibState.aimPt = pt;

    if (calibState.mode === 'three_point') {
      if (!calibState.pendingBlock) redrawCanvas();
      return;
    }

    const act = calibState.dragAction;
    if (!act) return;

    if (act.kind === 'draw') {
      const cfg = readCurrentEditorConfig();
      const rect = {
        x: Math.min(act.startPt.x, pt.x),
        y: Math.min(act.startPt.y, pt.y),
        w: Math.abs(pt.x - act.startPt.x),
        h: Math.abs(pt.y - act.startPt.y),
      };
      calibState.pendingBlock = { id: nextId, rect, affineFrame: null, config: cfg, snappedLayout: null };
      redrawCanvas();
    } else if (act.kind === 'move') {
      const dx = pt.x - act.lastPt.x;
      const dy = pt.y - act.lastPt.y;
      translateBlock(act.target, dx, dy);
      act.lastPt = pt;
      redrawCanvas();
    } else if (act.kind === 'resize') {
      const r = { ...act.origRect };
      if (act.corner === 'tl') {
        const nx = Math.min(pt.x, r.x + r.w - 0.02);
        const ny = Math.min(pt.y, r.y + r.h - 0.02);
        r.w = r.x + r.w - nx;
        r.h = r.y + r.h - ny;
        r.x = nx;
        r.y = ny;
      } else if (act.corner === 'tr') {
        const ny = Math.min(pt.y, r.y + r.h - 0.02);
        r.w = Math.max(0.02, pt.x - r.x);
        r.h = r.y + r.h - ny;
        r.y = ny;
      } else if (act.corner === 'br') {
        r.w = Math.max(0.02, pt.x - r.x);
        r.h = Math.max(0.02, pt.y - r.y);
      } else if (act.corner === 'bl') {
        const nx = Math.min(pt.x, r.x + r.w - 0.02);
        r.w = r.x + r.w - nx;
        r.x = nx;
        r.h = Math.max(0.02, pt.y - r.y);
      }
      resizeBlockByRect(act.target, r);
      redrawCanvas();
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!calibState.imageObj || calibState.panMode) return;
    const pt = getCanvasNormPoint(e);

    if (calibState.mode === 'three_point') {
      if (!calibState.isAiming) return;
      calibState.isAiming = false;
      if (calibState.pendingBlock) return;

      calibState.threePts.push(pt);
      const cfg = readCurrentEditorConfig();
      const { rows, cols } = getBlockGridDims(cfg);
      const needed = rows === 1 || cols === 1 ? 2 : 3;

      if (calibState.threePts.length >= needed) {
        const block = buildBlockFromThreePoints(
          nextId++,
          calibState.threePts,
          cfg,
          calibState.imgWidth,
          calibState.imgHeight
        );
        calibState.pendingBlock = block;
        calibState.selectedBlockIdx = null;
        calibState.aimPt = null;
        syncActiveBarUI();
        syncStepGuide();
        redrawCanvas();
        showToast('Baloncuklar yerleştirildi! Gerekirse Snap veya ✓ Ekle ile onaylayın.', 'success', 2600);
      } else {
        syncStepGuide();
        redrawCanvas();
      }
      return;
    }

    const act = calibState.dragAction;
    calibState.dragAction = null;
    if (!act) return;

    if (act.kind === 'draw') {
      const dx = Math.abs(pt.x - act.startPt.x);
      const dy = Math.abs(pt.y - act.startPt.y);
      if (dx < 0.015 && dy < 0.015) {
        // Öneri kutusuna dokunulduysa seç
        const hit = calibState.detectedGrids.find((g) => {
          const rx = normalizeCoord(g.x, calibState.imgWidth);
          const ry = normalizeCoord(g.y, calibState.imgHeight);
          const rw = normalizeCoord(g.w ?? g.width, calibState.imgWidth);
          const rh = normalizeCoord(g.h ?? g.height, calibState.imgHeight);
          return pt.x >= rx && pt.x <= rx + rw && pt.y >= ry && pt.y <= ry + rh;
        });
        if (hit) {
          const rect = {
            x: normalizeCoord(hit.x, calibState.imgWidth),
            y: normalizeCoord(hit.y, calibState.imgHeight),
            w: normalizeCoord(hit.w ?? hit.width, calibState.imgWidth),
            h: normalizeCoord(hit.h ?? hit.height, calibState.imgHeight),
          };
          calibState.pendingBlock = {
            id: nextId++,
            rect,
            affineFrame: null,
            config: readCurrentEditorConfig(),
            snappedLayout: null,
          };
        } else {
          calibState.pendingBlock = null;
        }
      } else if (calibState.pendingBlock && calibState.pendingBlock.rect.w > 0.02 && calibState.pendingBlock.rect.h > 0.02) {
        calibState.pendingBlock.id = nextId++;
      } else {
        calibState.pendingBlock = null;
      }
      syncActiveBarUI();
      redrawCanvas();
    }
  });

  canvas.addEventListener('pointerleave', () => {
    if (!calibState.isAiming && !calibState.dragAction) {
      calibState.aimPt = null;
      loupeCanvas.classList.add('hidden');
    }
  });

  // Referans Form Fotoğrafı Yükleme
  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    showToast('Referans optik form analiz ediliyor...', 'info');
    try {
      const res = await api.uploadGenericReference(file);
      calibState.referenceId = res.reference_id;
      calibState.imgWidth = res.width || 1000;
      calibState.imgHeight = res.height || 1414;
      calibState.detectedGrids = Array.isArray(res.detected_grids) ? res.detected_grids : [];
      calibState.blocks = [];
      calibState.pendingBlock = null;
      calibState.selectedBlockIdx = null;
      calibState.threePts = [];
      applyZoom(1);

      const img = new Image();
      img.onload = () => {
        calibState.imageObj = img;
        const maxW = 1200;
        const scale = Math.min(1, maxW / img.naturalWidth);
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        workspace.classList.remove('hidden');
        updateCanvasCursorAndTouch();
        syncActiveBarUI();
        syncStepGuide();
        renderBlocksList();
        redrawCanvas();
        showToast(
          calibState.detectedGrids.length
            ? `Form yüklendi! ${calibState.detectedGrids.length} alan önerisi bulundu. 3 nokta ile hemen hizalayın.`
            : 'Form yüklendi! Hızlı ders seçip 3 noktaya dokunun.',
          'success'
        );
      };
      const src = res.preview_b64.startsWith('data:')
        ? res.preview_b64
        : `data:image/jpeg;base64,${res.preview_b64}`;
      img.src = src;
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Kalibrasyonu Kaydet
  document.getElementById('calib-save-btn')?.addEventListener('click', async () => {
    const name = document.getElementById('calib-tpl-name').value.trim();
    if (!calibState.referenceId) {
      showToast('Önce boş optik form görseli yükleyin', 'warning');
      return;
    }
    if (!name) {
      showToast('Lütfen şablon için bir ad girin', 'warning');
      return;
    }
    const allBlocks = [
      ...calibState.blocks,
      ...(calibState.pendingBlock ? [calibState.pendingBlock] : []),
    ];
    if (!allBlocks.some((b) => b.config.type === 'section')) {
      showToast('En az bir ders soru bloğu tanımlamalısınız', 'warning');
      return;
    }

    const layout_json = buildCalibratedLayoutJson({ ...calibState, blocks: allBlocks });
    try {
      const saved = await api.saveGenericTemplate({
        name,
        reference_id: calibState.referenceId,
        layout_json,
      });
      showToast('Hazır optik kalibrasyonu kaydedildi!', 'success');
      if (saved?.id) state.pendingTemplateId = saved.id;
      lastCreatedTemplate = null;
      state.templatesSubTab = 'generator';
      await renderTemplates(container.parentElement || container);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// ============================================================================
// GEOMETRİ, 3-NOKTA BİLİNEER İNTERPOLASYON, BÜYÜTEÇ VE SNAP YARDIMCILARI
// ============================================================================

function normalizeCoord(val, total) {
  const n = Number(val || 0);
  return n > 1 ? n / (total || 1) : n;
}

function getBlockGridDims(config) {
  if (config.type === 'student_no') {
    return { cols: config.digits || 5, rows: 10 };
  }
  if (config.type === 'booklet') {
    const len = (config.values || ['A', 'B']).length;
    return config.direction === 'vertical' ? { cols: 1, rows: len } : { cols: len, rows: 1 };
  }
  const qCount = config.questionCount || 20;
  const subCols = config.cols || 1;
  const qPerCol = Math.ceil(qCount / subCols);
  return { cols: subCols * (config.choicesCount || 4), rows: qPerCol };
}

function buildBlockFromThreePoints(id, pts, config, imgW, imgH) {
  const { rows, cols } = getBlockGridDims(config);
  const p1 = pts[0];
  const p2 = pts[1];
  let uVec;
  let vVec;

  if (rows === 1 && cols > 1) {
    uVec = { x: p2.x - p1.x, y: p2.y - p1.y };
    const stepPx = Math.hypot(uVec.x * imgW, uVec.y * imgH) / Math.max(1, cols - 1);
    vVec = { x: 0, y: stepPx / imgH };
  } else if (cols === 1 && rows > 1) {
    vVec = { x: p2.x - p1.x, y: p2.y - p1.y };
    const stepPx = Math.hypot(vVec.x * imgW, vVec.y * imgH) / Math.max(1, rows - 1);
    uVec = { x: stepPx / imgW, y: 0 };
  } else {
    const p3 = pts[2] || p1;
    uVec = { x: p2.x - p1.x, y: p2.y - p1.y };
    vVec = { x: p3.x - p1.x, y: p3.y - p1.y };
  }

  const affineFrame = {
    origin: { x: p1.x, y: p1.y },
    uVec,
    vVec,
  };
  const tempBlock = { id, affineFrame, rect: null, config, snappedLayout: null };
  const bubbles = computeBubblesForBlock(tempBlock, config, imgW, imgH);
  tempBlock.rect = computeRectFromBubbles(bubbles, imgW, imgH);
  return tempBlock;
}

function computeRectFromBubbles(bubbles, imgW, imgH) {
  if (!bubbles || bubbles.length === 0) return { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
  const minDim = Math.min(imgW, imgH);
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  bubbles.forEach((b) => {
    const rx = (b.r * minDim) / imgW;
    const ry = (b.r * minDim) / imgH;
    minX = Math.min(minX, b.x - rx * 1.35);
    minY = Math.min(minY, b.y - ry * 1.35);
    maxX = Math.max(maxX, b.x + rx * 1.35);
    maxY = Math.max(maxY, b.y + ry * 1.35);
  });
  return {
    x: Math.max(0, minX),
    y: Math.max(0, minY),
    w: Math.max(0.02, Math.min(1, maxX) - Math.max(0, minX)),
    h: Math.max(0.02, Math.min(1, maxY) - Math.max(0, minY)),
  };
}

function computeBubblesForBlock(blkOrRect, config, imgW = 1000, imgH = 1414) {
  const isBlockObj = blkOrRect && typeof blkOrRect === 'object' && ('config' in blkOrRect || 'affineFrame' in blkOrRect || 'snappedLayout' in blkOrRect);
  const blk = isBlockObj ? blkOrRect : { rect: blkOrRect };

  if (blk.snappedLayout) {
    const out = [];
    if (config.type === 'student_no' && Array.isArray(blk.snappedLayout.columns)) {
      blk.snappedLayout.columns.forEach((colArr, cIdx) => {
        colArr.forEach((b) => out.push({ col: cIdx, value: b.value, x: b.x, y: b.y, r: b.r }));
      });
      return out;
    }
    if (config.type === 'booklet' && Array.isArray(blk.snappedLayout.options)) {
      blk.snappedLayout.options.forEach((b) => out.push({ value: b.value, x: b.x, y: b.y, r: b.r }));
      return out;
    }
    if (config.type === 'section' && Array.isArray(blk.snappedLayout.questions)) {
      blk.snappedLayout.questions.forEach((q) => {
        (q.bubbles || []).forEach((b) =>
          out.push({ number: q.number, choice: b.choice, x: b.x, y: b.y, r: b.r })
        );
      });
      return out;
    }
  }

  const minDim = Math.min(imgW, imgH);

  // 3-Nokta Bilineer Çerçeve varsa eğik/yamuk kağıtta bile eksiksiz interpolasyon yap
  if (blk.affineFrame) {
    const { origin, uVec, vVec } = blk.affineFrame;
    const bubbles = [];

    if (config.type === 'student_no') {
      const cols = config.digits || 5;
      const rows = 10;
      const order =
        config.digitOrder === '1-0'
          ? ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']
          : ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
      const stepX = Math.hypot(uVec.x * imgW, uVec.y * imgH) / Math.max(1, cols - 1);
      const stepY = Math.hypot(vVec.x * imgW, vVec.y * imgH) / Math.max(1, rows - 1);
      const r = (Math.min(stepX, stepY) * (config.radiusScale || 0.36)) / minDim;

      for (let c = 0; c < cols; c++) {
        const u = cols > 1 ? c / (cols - 1) : 0;
        for (let row = 0; row < rows; row++) {
          const v = row / (rows - 1);
          bubbles.push({
            col: c,
            value: order[row],
            x: origin.x + u * uVec.x + v * vVec.x,
            y: origin.y + u * uVec.y + v * vVec.y,
            r,
          });
        }
      }
      return bubbles;
    }

    if (config.type === 'booklet') {
      const vals = config.values || ['A', 'B'];
      const n = vals.length;
      const horiz = config.direction !== 'vertical';
      const spanPx = horiz
        ? Math.hypot(uVec.x * imgW, uVec.y * imgH)
        : Math.hypot(vVec.x * imgW, vVec.y * imgH);
      const stepPx = spanPx / Math.max(1, n - 1);
      const r = (stepPx * (config.radiusScale || 0.36)) / minDim;
      vals.forEach((val, idx) => {
        const t = n > 1 ? idx / (n - 1) : 0;
        bubbles.push({
          value: val,
          x: origin.x + (horiz ? t * uVec.x : 0),
          y: origin.y + (horiz ? t * uVec.y : t * vVec.y),
          r,
        });
      });
      return bubbles;
    }

    // Ders soru bloğu (tek veya çok sütunlu)
    const qCount = config.questionCount;
    const subCols = config.cols || 1;
    const qPerCol = Math.ceil(qCount / subCols);
    const choices = ['A', 'B', 'C', 'D', 'E'].slice(0, config.choicesCount || 4);
    const gap = 1.4; // Çok sütunlu blokta soru numarası boşluğu
    const maxSlot = (subCols - 1) * (choices.length + gap) + (choices.length - 1);
    const stepX = Math.hypot(uVec.x * imgW, uVec.y * imgH) / Math.max(1, maxSlot);
    const stepY = qPerCol > 1 ? Math.hypot(vVec.x * imgW, vVec.y * imgH) / (qPerCol - 1) : stepX;
    const r = (Math.min(stepX, stepY) * (config.radiusScale || 0.38)) / minDim;

    for (let i = 0; i < qCount; i++) {
      const colIdx = Math.floor(i / qPerCol);
      const rowIdx = i % qPerCol;
      const v = qPerCol > 1 ? rowIdx / (qPerCol - 1) : 0;
      const qNum = config.startNumber + i;
      choices.forEach((ch, cIdx) => {
        const slot = colIdx * (choices.length + gap) + cIdx;
        const u = maxSlot > 0 ? slot / maxSlot : 0;
        bubbles.push({
          number: qNum,
          choice: ch,
          x: origin.x + u * uVec.x + v * vVec.x,
          y: origin.y + u * uVec.y + v * vVec.y,
          r,
        });
      });
    }
    return bubbles;
  }

  // Klasik Kutu (Rect) tabanlı hesaplama
  const rect = blk.rect;
  const bubbles = [];
  if (config.type === 'student_no') {
    const cols = config.digits;
    const rows = 10;
    const cellW = rect.w / cols;
    const cellH = rect.h / rows;
    const r = (Math.min(cellW * imgW, cellH * imgH) * (config.radiusScale || 0.36)) / minDim;
    const order =
      config.digitOrder === '1-0'
        ? ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']
        : ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    for (let c = 0; c < cols; c++) {
      for (let row = 0; row < rows; row++) {
        bubbles.push({
          col: c,
          value: order[row],
          x: rect.x + (c + 0.5) * cellW,
          y: rect.y + (row + 0.5) * cellH,
          r,
        });
      }
    }
    return bubbles;
  }

  if (config.type === 'booklet') {
    const vals = config.values || ['A', 'B'];
    const n = vals.length;
    const horiz = config.direction !== 'vertical';
    const cellW = horiz ? rect.w / n : rect.w;
    const cellH = horiz ? rect.h : rect.h / n;
    const r = (Math.min(cellW * imgW, cellH * imgH) * (config.radiusScale || 0.36)) / minDim;
    vals.forEach((val, idx) => {
      bubbles.push({
        value: val,
        x: rect.x + (horiz ? (idx + 0.5) * cellW : 0.5 * cellW),
        y: rect.y + (horiz ? 0.5 * cellH : (idx + 0.5) * cellH),
        r,
      });
    });
    return bubbles;
  }

  const qCount = config.questionCount;
  const cols = config.cols || 1;
  const qPerCol = Math.ceil(qCount / cols);
  const choices = ['A', 'B', 'C', 'D', 'E'].slice(0, config.choicesCount || 4);
  const subColW = rect.w / cols;
  const cellW = subColW / choices.length;
  const cellH = rect.h / qPerCol;
  const r = (Math.min(cellW * imgW, cellH * imgH) * (config.radiusScale || 0.38)) / minDim;

  for (let i = 0; i < qCount; i++) {
    const colIdx = Math.floor(i / qPerCol);
    const rowIdx = i % qPerCol;
    const qNum = config.startNumber + i;
    choices.forEach((ch, cIdx) => {
      bubbles.push({
        number: qNum,
        choice: ch,
        x: rect.x + colIdx * subColW + (cIdx + 0.5) * cellW,
        y: rect.y + (rowIdx + 0.5) * cellH,
        r,
      });
    });
  }
  return bubbles;
}

function translateBlock(blk, dx, dy) {
  if (blk.rect) {
    blk.rect.x = Math.max(0, Math.min(1 - blk.rect.w, blk.rect.x + dx));
    blk.rect.y = Math.max(0, Math.min(1 - blk.rect.h, blk.rect.y + dy));
  }
  if (blk.affineFrame) {
    blk.affineFrame.origin.x += dx;
    blk.affineFrame.origin.y += dy;
  }
  if (blk.snappedLayout) {
    shiftSnappedLayout(blk.snappedLayout, dx, dy);
  }
}

function shiftSnappedLayout(layout, dx, dy) {
  if (Array.isArray(layout.questions)) {
    layout.questions.forEach((q) =>
      (q.bubbles || []).forEach((b) => {
        b.x += dx;
        b.y += dy;
      })
    );
  }
  if (Array.isArray(layout.columns)) {
    layout.columns.forEach((col) =>
      col.forEach((b) => {
        b.x += dx;
        b.y += dy;
      })
    );
  }
  if (Array.isArray(layout.options)) {
    layout.options.forEach((b) => {
      b.x += dx;
      b.y += dy;
    });
  }
}

function updateSnappedRadius(blk, radiusScale) {
  const ratio = radiusScale / 0.38;
  const layout = blk.snappedLayout;
  if (!layout) return;
  const applyR = (b) => {
    if (!b._baseR) b._baseR = b.r;
    b.r = Number((b._baseR * ratio).toFixed(5));
  };
  layout.questions?.forEach((q) => q.bubbles?.forEach(applyR));
  layout.columns?.forEach((c) => c.forEach(applyR));
  layout.options?.forEach(applyR);
}

function resizeBlockByRect(blk, newRect) {
  const oldRect = blk.rect;
  if (blk.affineFrame && oldRect && oldRect.w > 0 && oldRect.h > 0) {
    const sx = newRect.w / oldRect.w;
    const sy = newRect.h / oldRect.h;
    const relOx = (blk.affineFrame.origin.x - oldRect.x) / oldRect.w;
    const relOy = (blk.affineFrame.origin.y - oldRect.y) / oldRect.h;
    blk.affineFrame.origin.x = newRect.x + relOx * newRect.w;
    blk.affineFrame.origin.y = newRect.y + relOy * newRect.h;
    blk.affineFrame.uVec.x *= sx;
    blk.affineFrame.uVec.y *= sy;
    blk.affineFrame.vVec.x *= sx;
    blk.affineFrame.vVec.y *= sy;
  }
  blk.rect = { ...newRect };
  blk.snappedLayout = null;
}

function adjustBlockScale(blk, dw, dh) {
  const r = blk.rect;
  const nextW = Math.max(0.02, r.w + dw);
  const nextH = Math.max(0.02, r.h + dh);
  resizeBlockByRect(blk, { x: r.x, y: r.y, w: nextW, h: nextH });
}

function cloneSectionBlockShifted(sourceBlock, newCfg, dx, dy) {
  const srcQ = sourceBlock.config.questionCount || 20;
  const dstQ = newCfg.questionCount || 20;
  const srcSubCols = sourceBlock.config.cols || 1;
  const dstSubCols = newCfg.cols || 1;
  const srcRows = Math.max(1, Math.ceil(srcQ / srcSubCols));
  const dstRows = Math.max(1, Math.ceil(dstQ / dstSubCols));
  const rowScale = srcRows > 1 && dstRows > 1 ? (dstRows - 1) / (srcRows - 1) : dstRows / srcRows;

  if (sourceBlock.affineFrame) {
    const af = sourceBlock.affineFrame;
    const newAf = {
      origin: { x: af.origin.x + dx, y: af.origin.y + dy },
      uVec: { ...af.uVec },
      vVec: { x: af.vVec.x * rowScale, y: af.vVec.y * rowScale },
    };
    const temp = { affineFrame: newAf, rect: null, config: newCfg, snappedLayout: null };
    const bubbles = computeBubblesForBlock(temp, newCfg, 1000, 1414);
    temp.rect = computeRectFromBubbles(bubbles, 1000, 1414);
    return temp;
  }

  const r = sourceBlock.rect;
  return {
    rect: {
      x: Math.max(0, Math.min(0.95, r.x + dx)),
      y: Math.max(0, Math.min(0.95, r.y + dy)),
      w: r.w,
      h: Math.max(0.03, r.h * (dstRows / srcRows)),
    },
    affineFrame: null,
    config: newCfg,
    snappedLayout: null,
  };
}

function drawMagnifierLoupe(loupeCanvas, imageObj, normPt) {
  const lctx = loupeCanvas.getContext('2d');
  const lw = loupeCanvas.width;
  const lh = loupeCanvas.height;
  lctx.clearRect(0, 0, lw, lh);

  const imgW = imageObj.naturalWidth;
  const imgH = imageObj.naturalHeight;
  const cx = normPt.x * imgW;
  const cy = normPt.y * imgH;
  const cropW = imgW / 6.5; // ~3x+ zoom in loupe window
  const cropH = (cropW * lh) / lw;

  lctx.save();
  lctx.beginPath();
  lctx.arc(lw / 2, lh / 2, lw / 2, 0, Math.PI * 2);
  lctx.clip();

  lctx.fillStyle = '#0f172a';
  lctx.fillRect(0, 0, lw, lh);

  lctx.drawImage(
    imageObj,
    cx - cropW / 2,
    cy - cropH / 2,
    cropW,
    cropH,
    0,
    0,
    lw,
    lh
  );

  // Artı nişangah
  lctx.strokeStyle = 'rgba(20, 184, 166, 0.9)';
  lctx.lineWidth = 1.5;
  lctx.beginPath();
  lctx.moveTo(lw / 2, 0);
  lctx.lineTo(lw / 2, lh);
  lctx.moveTo(0, lh / 2);
  lctx.lineTo(lw, lh / 2);
  lctx.stroke();

  lctx.strokeStyle = '#ef4444';
  lctx.lineWidth = 2;
  lctx.beginPath();
  lctx.arc(lw / 2, lh / 2, 7, 0, Math.PI * 2);
  lctx.stroke();

  lctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  lctx.fillRect(lw / 2 - 18, lh - 20, 36, 16);
  lctx.fillStyle = '#ffffff';
  lctx.font = 'bold 10px sans-serif';
  lctx.textAlign = 'center';
  lctx.fillText('3x', lw / 2, lh - 8);
  lctx.restore();
}

function blockToSnapPayload(blk, imgW, imgH, idx) {
  const bubbles = computeBubblesForBlock(blk, blk.config, imgW, imgH);
  if (blk.config.type === 'student_no') {
    const cols = Array.from({ length: blk.config.digits }, () => []);
    bubbles.forEach((b) => {
      cols[b.col].push({
        value: b.value,
        x: Number(b.x.toFixed(5)),
        y: Number(b.y.toFixed(5)),
        r: Number(b.r.toFixed(5)),
      });
    });
    return { digits: blk.config.digits, columns: cols };
  }
  if (blk.config.type === 'booklet') {
    return {
      options: bubbles.map((b) => ({
        value: b.value,
        x: Number(b.x.toFixed(5)),
        y: Number(b.y.toFixed(5)),
        r: Number(b.r.toFixed(5)),
      })),
    };
  }
  const choices = ['A', 'B', 'C', 'D', 'E'].slice(0, blk.config.choicesCount);
  const qGrouped = new Map();
  bubbles.forEach((b) => {
    if (!qGrouped.has(b.number)) qGrouped.set(b.number, []);
    qGrouped.get(b.number).push({
      choice: b.choice,
      x: Number(b.x.toFixed(5)),
      y: Number(b.y.toFixed(5)),
      r: Number(b.r.toFixed(5)),
    });
  });
  const questions = [];
  qGrouped.forEach((qBubbles, qNumber) => {
    questions.push({ number: qNumber, bubbles: qBubbles });
  });
  questions.sort((a, b) => a.number - b.number);
  return {
    key: slugifyKey(blk.config.name, idx),
    name: blk.config.name,
    coefficient: Number(blk.config.coefficient || 1.0),
    question_count: questions.length,
    choices,
    questions,
  };
}

function applySnapResultToBlock(blk, snappedLayout, imgW, imgH) {
  blk.snappedLayout = snappedLayout;
  const bubbles = computeBubblesForBlock(blk, blk.config, imgW, imgH);
  if (bubbles.length > 0) {
    blk.rect = computeRectFromBubbles(bubbles, imgW, imgH);
  }
}

function openTestReadModal(res) {
  const confPct = Math.round(Number(res.confidence_score || 0) * 100);
  const answers = res.answers || {};
  const lowConf = Array.isArray(res.low_confidence_questions) ? res.low_confidence_questions : [];

  const imgSrc = res.debug_overlay_b64
    ? res.debug_overlay_b64.startsWith('data:')
      ? res.debug_overlay_b64
      : `data:image/jpeg;base64,${res.debug_overlay_b64}`
    : '';

  const sectionsHtml = Object.entries(answers)
    .map(([secKey, qMap]) => {
      const entries = Object.entries(qMap || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
      const pills = entries
        .map(([qNum, ans]) => {
          const isEmpty = !ans || ans === 'EMPTY';
          const isMulti = ans === 'MULTI';
          const bg = isMulti
            ? 'var(--danger-soft)'
            : isEmpty
            ? 'var(--bg-subtle)'
            : 'var(--success-soft)';
          const col = isMulti
            ? 'var(--danger)'
            : isEmpty
            ? 'var(--text-muted)'
            : 'var(--success)';
          return `<span style="display:inline-flex; align-items:center; gap:3px; padding:3px 7px; border-radius:8px; background:${bg}; color:${col}; font-size:0.75rem; font-weight:700;">${escapeHtml(qNum)}: ${
            isEmpty ? '—' : isMulti ? 'ÇİFT' : escapeHtml(ans)
          }</span>`;
        })
        .join('');
      return `
        <div class="ak-section-card" style="margin-bottom:8px;">
          <div style="font-weight:800; font-size:0.86rem; margin-bottom:6px; text-transform:uppercase;">
            ${escapeHtml(secKey)} (${entries.length} Soru)
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:5px;">${pills || '<span style="font-size:0.8rem;color:var(--text-muted);">Cevap yok</span>'}</div>
        </div>
      `;
    })
    .join('');

  const html = `
    <div class="view-stack">
      <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
        <span class="badge ${confPct >= 80 ? 'badge-success' : 'badge-warning'}">Güven: %${confPct}</span>
        <span class="badge badge-primary">Öğrenci No: ${escapeHtml(res.detected_student_no || 'Okunmadı')}</span>
        <span class="badge badge-secondary">Kitapçık: ${escapeHtml(res.booklet || 'A')}</span>
      </div>

      ${
        imgSrc
          ? `<img src="${imgSrc}" alt="Test Okuma Önizlemesi" class="debug-preview-img" style="max-height:42dvh;" />`
          : ''
      }

      ${
        lowConf.length > 0
          ? `<div class="suspect-card">
              <strong style="font-size:0.84rem;">⚠️ ${lowConf.length} soruda düşük güven / belirsiz işaretleme</strong>
              <span style="font-size:0.78rem; color:var(--text-secondary);">Boş formda hafif gölge veya harf baskısı varsa normaldir; kırmızı/yeşil halkaları kontrol edin.</span>
            </div>`
          : ''
      }

      <div>
        <h3 class="card-title" style="font-size:0.92rem; margin-bottom:8px;">Okunan Cevaplar</h3>
        ${sectionsHtml || '<div class="empty-state"><p>Bölüm bulunamadı.</p></div>'}
      </div>
    </div>
  `;

  openModal('✅ Kalibrasyon Test Okuma Sonucu', html);
}

function slugifyKey(name, fallbackIdx) {
  const map = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', Ö: 'o', Ş: 's', Ü: 'u' };
  const clean = (name || '')
    .split('')
    .map((ch) => map[ch] || ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return clean || `ders_${fallbackIdx}`;
}

function buildCalibratedLayoutJson(calibState) {
  let student_no = { digits: 5, columns: [] };
  let booklet = { options: [] };
  const sectionsMap = new Map();

  calibState.blocks.forEach((blk, idx) => {
    const bubbles = computeBubblesForBlock(blk, blk.config, calibState.imgWidth, calibState.imgHeight);
    if (blk.config.type === 'student_no') {
      const cols = Array.from({ length: blk.config.digits }, () => []);
      bubbles.forEach((b) => {
        cols[b.col].push({
          value: b.value,
          x: Number(b.x.toFixed(5)),
          y: Number(b.y.toFixed(5)),
          r: Number(b.r.toFixed(5)),
        });
      });
      student_no = { digits: blk.config.digits, columns: cols };
    } else if (blk.config.type === 'booklet') {
      booklet = {
        options: bubbles.map((b) => ({
          value: b.value,
          x: Number(b.x.toFixed(5)),
          y: Number(b.y.toFixed(5)),
          r: Number(b.r.toFixed(5)),
        })),
      };
    } else {
      const key = slugifyKey(blk.config.name, idx + 1);
      const choices = ['A', 'B', 'C', 'D', 'E'].slice(0, blk.config.choicesCount);
      if (!sectionsMap.has(key)) {
        sectionsMap.set(key, {
          key,
          name: blk.config.name,
          coefficient: Number(blk.config.coefficient || 1.0),
          question_count: 0,
          choices,
          questions: [],
        });
      }
      const sec = sectionsMap.get(key);
      const qGrouped = new Map();
      bubbles.forEach((b) => {
        if (!qGrouped.has(b.number)) qGrouped.set(b.number, []);
        qGrouped.get(b.number).push({
          choice: b.choice,
          x: Number(b.x.toFixed(5)),
          y: Number(b.y.toFixed(5)),
          r: Number(b.r.toFixed(5)),
        });
      });
      qGrouped.forEach((qBubbles, qNumber) => {
        sec.questions.push({ number: qNumber, bubbles: qBubbles });
      });
      sec.questions.sort((a, b) => a.number - b.number);
      sec.question_count = sec.questions.length;
    }
  });

  return {
    version: 1,
    template_type: 'generic_calibrated',
    page_size: {
      width_px: Math.round(calibState.imgWidth),
      height_px: Math.round(calibState.imgHeight),
    },
    markers: {
      type: 'feature_reference',
      corners: [
        [0.03, 0.03],
        [0.97, 0.03],
        [0.97, 0.97],
        [0.03, 0.97],
      ],
    },
    student_no,
    booklet,
    sections: Array.from(sectionsMap.values()),
  };
}
