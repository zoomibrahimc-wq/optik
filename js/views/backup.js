import { api } from '../api.js';
import { escapeHtml, navigateTo, showToast, state } from '../app.js';

export async function renderBackup(container) {
  const [schoolsRes, studentsRes, templatesRes, examsRes] = await Promise.allSettled([
    api.getSchools(),
    api.getStudents(),
    api.getTemplates(),
    api.getExams(),
  ]);

  const schoolsCount = schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value) ? schoolsRes.value.length : 0;
  const studentsCount = studentsRes.status === 'fulfilled' && Array.isArray(studentsRes.value) ? studentsRes.value.length : 0;
  const templatesCount = templatesRes.status === 'fulfilled' && Array.isArray(templatesRes.value) ? templatesRes.value.length : 0;
  const examsCount = examsRes.status === 'fulfilled' && Array.isArray(examsRes.value) ? examsRes.value.length : 0;

  container.innerHTML = `
    <div class="view-stack">
      <section class="card offline-backup-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">💾 Veri Yedekleme &amp; Geri Yükleme</h2>
            <p class="card-subtitle">Tüm okullar, sınıflar, öğrenciler, optik şablonlar, sınavlar ve sonuçları JSON olarak dışa/içe aktarın.</p>
          </div>
          <span class="badge badge-primary">JSON Yedek</span>
        </div>

        <div class="grid-2 grid-4-desktop" style="margin-bottom:14px;">
          <div class="kpi-card">
            <span class="kpi-label">Okullar</span>
            <span class="kpi-value">${schoolsCount}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Öğrenciler</span>
            <span class="kpi-value">${studentsCount}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Optik Şablonlar</span>
            <span class="kpi-value">${templatesCount}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Sınavlar</span>
            <span class="kpi-value">${examsCount}</span>
          </div>
        </div>

        <div class="offline-backup-actions">
          <button type="button" id="bk-export-btn" class="btn btn-primary">
            📥 JSON Yedeği İndir
          </button>
          <label class="btn btn-soft" style="cursor:pointer;">
            📤 Yedekten Yükle (JSON)
            <input id="bk-import-input" type="file" accept=".json,application/json" class="hidden" />
          </label>
        </div>
        <p class="offline-backup-note" style="margin-top:10px;">
          İpucu: Veriler cihazınızın yerel belleğinde (IndexedDB) tutulur; yedekten yükleme seçilen JSON dosyasını veritabanına geri yükler.
        </p>
      </section>

      <section class="card backup-zone-danger">
        <div class="card-header">
          <div>
            <h2 class="card-title" style="color:var(--danger);">🗑️ Tüm Verileri Sıfırla</h2>
            <p class="card-subtitle">Sistemdeki tüm okullar, öğrenciler, şablonlar, sınavlar ve okunmuş kağıtlar kalıcı olarak silinir.</p>
          </div>
          <span class="badge badge-danger">Geri Alınamaz</span>
        </div>

        <div class="btn-row">
          <button type="button" id="bk-reset-btn" class="btn btn-danger-soft">
            🗑️ Tüm Verileri Sıfırla
          </button>
        </div>
      </section>

      <div id="bk-status-box" class="hidden"></div>
    </div>
  `;

  const exportBtn = document.getElementById('bk-export-btn');
  const importInput = document.getElementById('bk-import-input');
  const resetBtn = document.getElementById('bk-reset-btn');
  const statusBox = document.getElementById('bk-status-box');

  function showStatus(msg, badgeClass = 'badge-success') {
    if (!statusBox) return;
    statusBox.className = 'card';
    statusBox.innerHTML = `<span class="badge ${badgeClass}" style="white-space:normal; padding:8px 12px; border-radius:10px;">${escapeHtml(msg)}</span>`;
  }

  exportBtn?.addEventListener('click', async () => {
    exportBtn.disabled = true;
    const prev = exportBtn.textContent;
    exportBtn.textContent = 'Hazırlanıyor...';
    try {
      await api.exportBackup();
      showToast('JSON yedeği indirildi', 'success');
      showStatus('JSON yedek dosyası başarıyla oluşturuldu ve indirildi.', 'badge-success');
    } catch (err) {
      showToast(err.message || 'Yedek indirilemedi', 'error');
      showStatus(err.message || 'Yedek indirilemedi', 'badge-danger');
    } finally {
      exportBtn.disabled = false;
      exportBtn.textContent = prev;
    }
  });

  importInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm(`"${file.name}" yedeğini geri yüklemek istediğinize emin misiniz? Mevcut verilerin üzerine yazılabilir.`)) {
      e.target.value = '';
      return;
    }
    try {
      const res = await api.importBackup(file);
      state.schools = [];
      state.classes = [];
      state.templates = [];
      state.exams = [];
      state.selectedExamId = null;
      state.selectedReportExamId = null;
      state.combinedSozelExamId = null;
      state.combinedSayisalExamId = null;
      showToast('Yedek başarıyla geri yüklendi!', 'success');
      await renderBackup(container);
      const box = document.getElementById('bk-status-box');
      if (box) {
        const counts = res?.restored || res?.counts || {};
        const detail = Object.keys(counts).length
          ? ` (${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ')})`
          : '';
        box.className = 'card';
        box.innerHTML = `<span class="badge badge-success" style="white-space:normal; padding:8px 12px; border-radius:10px;">Yedek geri yüklendi${escapeHtml(detail)}</span>`;
      }
    } catch (err) {
      showToast(err.message || 'Yedek geri yüklenemedi', 'error');
      showStatus(err.message || 'Yedek geri yüklenemedi', 'badge-danger');
    } finally {
      e.target.value = '';
    }
  });

  resetBtn?.addEventListener('click', async () => {
    if (!confirm('DİKKAT: Tüm okullar, öğrenciler, optik formlar, sınavlar ve sonuçlar kalıcı olarak silinecek. Devam etmek istiyor musunuz?')) {
      return;
    }
    if (!confirm('Son onay: Gerçekten tüm verileri sıfırlamak istediğinize emin misiniz?')) {
      return;
    }
    resetBtn.disabled = true;
    try {
      await api.resetAllData();
      state.schools = [];
      state.classes = [];
      state.templates = [];
      state.exams = [];
      state.selectedExamId = null;
      state.selectedReportExamId = null;
      state.combinedSozelExamId = null;
      state.combinedSayisalExamId = null;
      showToast('Tüm veriler sıfırlandı', 'success');
      navigateTo('dashboard', { _fromHistory: true });
    } catch (err) {
      showToast(err.message || 'Sıfırlama başarısız', 'error');
      resetBtn.disabled = false;
    }
  });
}
