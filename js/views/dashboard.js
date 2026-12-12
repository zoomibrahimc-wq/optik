import { api } from '../api.js';
import { escapeHtml, formatDate, navigateTo, showToast } from '../app.js';

export async function renderDashboard(container) {
  const [schoolsRes, classesRes, studentsRes, templatesRes, examsRes, healthRes] =
    await Promise.allSettled([
      api.getSchools(),
      api.getClasses(),
      api.getStudents(),
      api.getTemplates(),
      api.getExams(),
      api.health(),
    ]);

  const schools = schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value) ? schoolsRes.value : [];
  const classes = classesRes.status === 'fulfilled' && Array.isArray(classesRes.value) ? classesRes.value : [];
  const students = studentsRes.status === 'fulfilled' && Array.isArray(studentsRes.value) ? studentsRes.value : [];
  const templates = templatesRes.status === 'fulfilled' && Array.isArray(templatesRes.value) ? templatesRes.value : [];
  const exams = examsRes.status === 'fulfilled' && Array.isArray(examsRes.value) ? examsRes.value : [];
  const health = healthRes.status === 'fulfilled' && healthRes.value ? healthRes.value : {};

  const totalScans =
    health.total_scans ??
    health.results_count ??
    exams.reduce((acc, ex) => acc + (Number(ex.result_count || ex.scan_count || 0)), 0);

  const recentExams = exams.slice(0, 5);

  container.innerHTML = `
    <div class="view-stack">
      <!-- Özet KPI Kartları -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Genel Durum</h2>
            <p class="card-subtitle">Cihaz içi çevrimdışı kurum, form ve optik okuma istatistikleri</p>
          </div>
          <span class="badge badge-success">📱 Çevrimdışı Hazır</span>
        </div>
        <div class="grid-3">
          <div class="kpi-card">
            <span class="kpi-label">Okullar</span>
            <span class="kpi-value">${schools.length}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Sınıflar</span>
            <span class="kpi-value">${classes.length}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Öğrenciler</span>
            <span class="kpi-value kpi-accent">${students.length}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Optik Formlar</span>
            <span class="kpi-value">${templates.length}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Sınavlar</span>
            <span class="kpi-value">${exams.length}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Okunan Kağıt</span>
            <span class="kpi-value kpi-accent">${totalScans}</span>
          </div>
        </div>
      </section>

      <!-- Hızlı Başlangıç -->
      <section>
        <div class="quick-actions">
          <button type="button" class="action-tile" id="qa-scan">
            <div class="action-tile-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                <circle cx="12" cy="13" r="4"></circle>
              </svg>
            </div>
            <div class="action-tile-title">Hızlı Optik Oku</div>
            <div class="action-tile-desc">Canlı kamera veya fotoğrafla form oku</div>
          </button>

          <button type="button" class="action-tile" id="qa-exam">
            <div class="action-tile-icon" style="background: var(--secondary-soft); color: var(--secondary);">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
              </svg>
            </div>
            <div class="action-tile-title">Sınav &amp; Anahtar</div>
            <div class="action-tile-desc">Sınav aç, PDF/görselden cevap gir</div>
          </button>

          <button type="button" class="action-tile" id="qa-template">
            <div class="action-tile-icon" style="background: var(--warning-soft); color: var(--warning);">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <rect x="4" y="2" width="16" height="20" rx="2"></rect>
                <circle cx="9" cy="8" r="1.5" fill="currentColor"></circle>
                <circle cx="15" cy="13" r="1.5" fill="currentColor"></circle>
              </svg>
            </div>
            <div class="action-tile-title">Optik Form Üret</div>
            <div class="action-tile-desc">LGS PDF üret veya hazır form kalibre et</div>
          </button>

          <button type="button" class="action-tile" id="qa-students">
            <div class="action-tile-icon" style="background: var(--success-soft); color: var(--success);">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                <circle cx="8.5" cy="7" r="4"></circle>
                <line x1="20" y1="8" x2="20" y2="14"></line>
                <line x1="23" y1="11" x2="17" y2="11"></line>
              </svg>
            </div>
            <div class="action-tile-title">Öğrenci Yönetimi</div>
            <div class="action-tile-desc">CSV ile toplu aktar, gelişim grafiği gör</div>
          </button>
        </div>
      </section>

      <!-- Son Sınavlar -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Son Sınavlar</h2>
            <p class="card-subtitle">Hızlı okuma ve analiz kısayolları</p>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="dash-all-exams">Tümü</button>
        </div>
        ${
          recentExams.length === 0
            ? `<div class="empty-state">
                <p>Henüz sınav oluşturulmamış.</p>
                <button type="button" class="btn btn-primary btn-sm" id="dash-create-exam-btn">İlk Sınavı Oluştur</button>
              </div>`
            : `<div class="list-stack">
                ${recentExams
                  .map(
                    (ex) => `
                  <div class="list-item">
                    <div class="list-item-main">
                      <div class="list-item-title">${escapeHtml(ex.name)}</div>
                      <div class="list-item-meta">
                        <span>${escapeHtml(formatDate(ex.exam_date))}</span>
                        <span>•</span>
                        <span>${escapeHtml(ex.template_name || 'Optik Şablon')}</span>
                      </div>
                    </div>
                    <div class="btn-row">
                      <button type="button" class="btn btn-primary btn-sm" data-scan-exam="${ex.id}">Oku</button>
                      <button type="button" class="btn btn-outline btn-sm" data-report-exam="${ex.id}">Rapor</button>
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      </section>

      <!-- Veri Yedekleme & Sıfırlama -->
      <section class="card offline-backup-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">💾 Veri Yedekleme &amp; Sıfırlama</h2>
            <p class="card-subtitle">Tüm veriler cihazınızda (IndexedDB) saklanır; JSON yedek alıp başka cihaza taşıyabilirsiniz</p>
          </div>
        </div>
        <div class="offline-backup-actions">
          <button type="button" class="btn btn-primary btn-sm" id="dash-export-backup">
            📥 Yedeği İndir (JSON)
          </button>
          <label class="btn btn-soft btn-sm" style="cursor:pointer;">
            📤 Yedekten Yükle
            <input type="file" id="dash-import-backup" accept="application/json,.json" class="hidden" />
          </label>
          <button type="button" class="btn btn-danger-soft btn-sm" id="dash-reset-data">
            🗑️ Tüm Verileri Sıfırla
          </button>
        </div>
        <p class="offline-backup-note" style="margin-top:8px;">
          İpucu: Veriler tarayıcınızın yerel belleğinde tutulur; cihaz değiştirmeden önce JSON yedeği indirmeniz önerilir.
        </p>
      </section>
    </div>
  `;

  document.getElementById('qa-scan')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'scanner' })
  );
  document.getElementById('qa-exam')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'exams' })
  );
  document.getElementById('qa-template')?.addEventListener('click', () =>
    navigateTo('templates', { templatesSubTab: 'generator' })
  );
  document.getElementById('qa-students')?.addEventListener('click', () =>
    navigateTo('management', { managementSubTab: 'students' })
  );
  document.getElementById('dash-all-exams')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'exams' })
  );
  document.getElementById('dash-create-exam-btn')?.addEventListener('click', () =>
    navigateTo('exams-scan', { examsScanSubTab: 'exams' })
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
        selectedReportExamId: Number(btn.dataset.reportExam),
      });
    });
  });

  document.getElementById('dash-export-backup')?.addEventListener('click', async () => {
    try {
      await api.exportBackup();
      showToast('JSON yedeği indirildi!', 'success');
    } catch (err) {
      showToast(err.message || 'Yedek alınamadı', 'error');
    }
  });

  document.getElementById('dash-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await api.importBackup(file);
      showToast('Yedek başarıyla yüklendi!', 'success');
      await renderDashboard(container);
    } catch (err) {
      showToast(err.message || 'Yedek dosyası okunamadı', 'error');
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('dash-reset-data')?.addEventListener('click', async () => {
    if (!confirm('Tüm okullar, öğrenciler, şablonlar, sınavlar ve sonuçlar kalıcı olarak silinecek. Emin misiniz?')) {
      return;
    }
    try {
      await api.resetAllData();
      showToast('Tüm yerel veriler sıfırlandı', 'success');
      await renderDashboard(container);
    } catch (err) {
      showToast(err.message || 'Veriler sıfırlanamadı', 'error');
    }
  });
}
