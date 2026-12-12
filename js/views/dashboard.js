import { api } from '../api.js';
import { escapeHtml, formatDate, navigateTo, state } from '../app.js';

function stripSessionSuffix(name) {
  return String(name || '')
    .replace(/\s*\((Sözel|Sayısal|Sozel|Sayisal)\)\s*$/i, '')
    .trim();
}

function detectSessionRole(ex) {
  const st = String(ex.session_type || '').toLowerCase();
  if (st === 'sozel' || st === 'sayisal') return st;
  const hay = `${ex.template_type || ''} ${ex.name || ''}`.toLocaleLowerCase('tr-TR');
  if (hay.includes('sözel') || hay.includes('sozel')) return 'sozel';
  if (hay.includes('sayısal') || hay.includes('sayisal')) return 'sayisal';
  return 'single';
}

function buildDashboardExamEntries(exams) {
  const entries = [];
  const groupMap = new Map();

  for (const ex of exams) {
    const gid = ex.exam_group_id ? String(ex.exam_group_id) : '';
    if (!gid) {
      entries.push({ kind: 'single', exam: ex });
      continue;
    }

    let grp = groupMap.get(gid);
    if (!grp) {
      grp = {
        kind: 'group',
        groupId: gid,
        title: stripSessionSuffix(ex.name) || ex.name,
        examDate: ex.exam_date,
        schoolName: ex.school_name || '',
        sozelExam: null,
        sayisalExam: null,
        items: [],
      };
      groupMap.set(gid, grp);
      entries.push(grp);
    }

    grp.items.push(ex);
    const role = detectSessionRole(ex);
    if (role === 'sozel' && !grp.sozelExam) {
      grp.sozelExam = ex;
    } else if (role === 'sayisal' && !grp.sayisalExam) {
      grp.sayisalExam = ex;
    }
    if (!grp.examDate && ex.exam_date) grp.examDate = ex.exam_date;
    if (!grp.schoolName && ex.school_name) grp.schoolName = ex.school_name;
  }

  return entries;
}

export async function renderDashboard(container) {
  let exams = [];
  try {
    const res = await api.getExams();
    if (Array.isArray(res)) {
      exams = res;
      state.exams = res;
    }
  } catch (_) {
    exams = Array.isArray(state.exams) ? state.exams : [];
  }

  const entries = buildDashboardExamEntries(exams);

  container.innerHTML = `
    <div class="view-stack">
      <!-- Hızlı Aksiyonlar (2 Ana Kart) -->
      <section class="home-quick-actions">
        <button type="button" class="home-action-tile is-primary" id="qa-create-exam">
          <div class="action-tile-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </div>
          <div class="action-tile-title">➕ Test Oluştur</div>
          <div class="action-tile-desc">2 oturumlu LGS denemesi veya tekli sınav aç</div>
        </button>

        <button type="button" class="home-action-tile is-secondary" id="qa-scan">
          <div class="action-tile-icon" style="background: var(--secondary-soft); color: var(--secondary);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
              <circle cx="12" cy="13" r="4"></circle>
            </svg>
          </div>
          <div class="action-tile-title">📷 Hızlı Optik Oku</div>
          <div class="action-tile-desc">Canlı kamera veya fotoğrafla form oku</div>
        </button>
      </section>

      <!-- Yapılan Testler -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">📋 Yapılan Testler</h2>
            <p class="card-subtitle">Kayıtlı denemeler, okuma sayıları ve hızlı raporlar</p>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="dash-all-exams">Yönetim</button>
        </div>

        ${
          entries.length === 0
            ? `<div class="empty-state">
                <p>Henüz test oluşturulmamış.</p>
                <button type="button" class="btn btn-primary btn-sm" id="dash-create-exam-btn">➕ İlk Testi Oluştur</button>
              </div>`
            : `<div class="list-stack">
                ${entries
                  .map((entry) => {
                    if (entry.kind === 'group' && (entry.sozelExam || entry.sayisalExam)) {
                      const soz = entry.sozelExam;
                      const say = entry.sayisalExam;
                      const sozCnt = Number(soz?.result_count ?? soz?.scan_count ?? 0);
                      const sayCnt = Number(say?.result_count ?? say?.scan_count ?? 0);
                      return `
                        <div class="exam-group-card is-paired">
                          <div class="exam-group-head">
                            <div class="list-item-main">
                              <div class="exam-title-inline">
                                <span>${escapeHtml(entry.title)}</span>
                                <span class="exam-date-pill">📅 ${escapeHtml(formatDate(entry.examDate))}</span>
                                <span class="badge badge-primary">2 Oturumlu LGS</span>
                              </div>
                              <div class="list-item-meta">
                                <span>Sözel: <strong>${sozCnt}</strong></span>
                                <span>|</span>
                                <span>Sayısal: <strong>${sayCnt}</strong></span>
                                ${entry.schoolName ? `<span>• ${escapeHtml(entry.schoolName)}</span>` : ''}
                              </div>
                            </div>
                          </div>
                          <div class="btn-row">
                            ${
                              soz
                                ? `<button type="button" class="btn btn-primary btn-sm" data-scan-exam="${soz.id}">📘 Sözel Oku</button>`
                                : ''
                            }
                            ${
                              say
                                ? `<button type="button" class="btn btn-secondary btn-sm" data-scan-exam="${say.id}">📐 Sayısal Oku</button>`
                                : ''
                            }
                            ${
                              soz && say
                                ? `<button type="button" class="btn btn-outline btn-sm" data-combined-sozel="${soz.id}" data-combined-sayisal="${say.id}">📊 Birleşik Rapor</button>`
                                : `<button type="button" class="btn btn-outline btn-sm" data-report-exam="${(soz || say).id}">📊 Rapor</button>`
                            }
                          </div>
                        </div>
                      `;
                    }

                    const ex = entry.kind === 'single' ? entry.exam : entry.items[0];
                    if (!ex) return '';
                    const scanCnt = Number(ex.result_count ?? ex.scan_count ?? 0);
                    return `
                      <div class="list-item">
                        <div class="list-item-main">
                          <div class="exam-title-inline">
                            <span>${escapeHtml(ex.name)}</span>
                            <span class="exam-date-pill">📅 ${escapeHtml(formatDate(ex.exam_date))}</span>
                          </div>
                          <div class="list-item-meta">
                            <span>${escapeHtml(ex.template_name || 'Optik Şablon')}</span>
                            <span>•</span>
                            <span>Okuma: <strong>${scanCnt}</strong></span>
                            ${ex.school_name ? `<span>• ${escapeHtml(ex.school_name)}</span>` : ''}
                          </div>
                        </div>
                        <div class="btn-row">
                          <button type="button" class="btn btn-primary btn-sm" data-scan-exam="${ex.id}">📷 Oku</button>
                          <button type="button" class="btn btn-outline btn-sm" data-report-exam="${ex.id}">📊 Rapor</button>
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

  document.getElementById('qa-create-exam')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'exams', focusCreateExam: true })
  );
  document.getElementById('qa-scan')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'scanner' })
  );
  document.getElementById('dash-all-exams')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'exams' })
  );
  document.getElementById('dash-create-exam-btn')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'exams', focusCreateExam: true })
  );

  container.querySelectorAll('[data-scan-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('exams-scan', {
        examsScanSubTab: 'scanner',
        selectedExamId: Number(btn.dataset.scanExam),
      });
    });
  });

  container.querySelectorAll('[data-report-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('reports', {
        reportsSubTab: 'single',
        selectedReportExamId: Number(btn.dataset.reportExam),
      });
    });
  });

  container.querySelectorAll('[data-combined-sozel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo('reports', {
        reportsSubTab: 'combined',
        combinedSozelExamId: Number(btn.dataset.combinedSozel),
        combinedSayisalExamId: Number(btn.dataset.combinedSayisal),
      });
    });
  });
}
