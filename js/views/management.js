import { api } from '../api.js';
import { escapeHtml, formatDate, openModal, showToast, state } from '../app.js';

export async function renderManagement(container) {
  const [schoolsRes, classesRes] = await Promise.allSettled([
    api.getSchools(),
    api.getClasses(),
  ]);
  const schools = schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value) ? schoolsRes.value : [];
  const classes = classesRes.status === 'fulfilled' && Array.isArray(classesRes.value) ? classesRes.value : [];
  state.schools = schools;
  state.classes = classes;

  container.innerHTML = `
    <div class="view-stack">
      <div class="segmented-tabs">
        <button type="button" class="seg-btn ${state.managementSubTab === 'students' ? 'active' : ''}" data-mgmt-tab="students">👩‍🎓 Öğrenciler</button>
        <button type="button" class="seg-btn ${state.managementSubTab === 'classes' ? 'active' : ''}" data-mgmt-tab="classes">🏫 Sınıflar</button>
        <button type="button" class="seg-btn ${state.managementSubTab === 'schools' ? 'active' : ''}" data-mgmt-tab="schools">🏛️ Okullar</button>
      </div>
      <div id="mgmt-content"></div>
    </div>
  `;

  container.querySelectorAll('[data-mgmt-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.managementSubTab = btn.dataset.mgmtTab;
      renderManagement(container);
    });
  });

  const sub = document.getElementById('mgmt-content');
  if (state.managementSubTab === 'schools') {
    await renderSchoolsTab(sub, schools, () => renderManagement(container));
  } else if (state.managementSubTab === 'classes') {
    await renderClassesTab(sub, schools, classes, () => renderManagement(container));
  } else {
    await renderStudentsTab(sub, schools, classes);
  }
}

async function renderSchoolsTab(container, schools, refresh) {
  container.innerHTML = `
    <div class="view-stack">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Yeni Okul Ekle</h2>
        </div>
        <form id="school-form" class="form-grid form-grid-3">
          <div class="field">
            <label for="school-name">Okul Adı *</label>
            <input id="school-name" class="input" type="text" required placeholder="Örn: Atatürk Ortaokulu" />
          </div>
          <div class="field">
            <label for="school-city">İl</label>
            <input id="school-city" class="input" type="text" placeholder="Örn: Ankara" />
          </div>
          <div class="field">
            <label for="school-district">İlçe</label>
            <input id="school-district" class="input" type="text" placeholder="Örn: Çankaya" />
          </div>
          <div>
            <button type="submit" class="btn btn-primary">Okul Ekle</button>
          </div>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Kayıtlı Okullar (${schools.length})</h2>
        </div>
        ${
          schools.length === 0
            ? `<div class="empty-state"><p>Henüz okul kaydı yok.</p></div>`
            : `<div class="list-stack">
                ${schools
                  .map(
                    (s) => `
                  <div class="list-item">
                    <div class="list-item-main">
                      <div class="list-item-title">${escapeHtml(s.name)}</div>
                      <div class="list-item-meta">${escapeHtml([s.district, s.city].filter(Boolean).join(' / ') || 'Konum belirtilmedi')}</div>
                    </div>
                    <button type="button" class="btn btn-danger-soft btn-sm" data-del-school="${s.id}">Sil</button>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      </section>
    </div>
  `;

  document.getElementById('school-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('school-name').value.trim();
    const city = document.getElementById('school-city').value.trim();
    const district = document.getElementById('school-district').value.trim();
    if (!name) return;
    try {
      await api.createSchool({ name, city, district });
      showToast('Okul eklendi', 'success');
      refresh();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  container.querySelectorAll('[data-del-school]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Bu okulu ve bağlı sınıfları silmek istediğinize emin misiniz?')) return;
      try {
        await api.deleteSchool(btn.dataset.delSchool);
        showToast('Okul silindi', 'success');
        refresh();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

async function renderClassesTab(container, schools, classes, refresh) {
  let filterSchoolId = '';
  const renderList = () => {
    const filtered = filterSchoolId
      ? classes.filter((c) => String(c.school_id) === String(filterSchoolId))
      : classes;
    const listWrap = document.getElementById('class-list-wrap');
    if (!listWrap) return;
    if (filtered.length === 0) {
      listWrap.innerHTML = `<div class="empty-state"><p>Kayıtlı sınıf bulunamadı.</p></div>`;
      return;
    }
    listWrap.innerHTML = `<div class="list-stack">
      ${filtered
        .map(
          (c) => `
        <div class="list-item">
          <div class="list-item-main">
            <div class="list-item-title">${escapeHtml(c.name)} <span class="badge">${escapeHtml(c.grade || 8)}. Sınıf</span></div>
            <div class="list-item-meta">${escapeHtml(c.school_name || `Okul #${c.school_id}`)}</div>
          </div>
          <button type="button" class="btn btn-danger-soft btn-sm" data-del-class="${c.id}">Sil</button>
        </div>`
        )
        .join('')}
    </div>`;

    listWrap.querySelectorAll('[data-del-class]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Bu sınıfı silmek istediğinize emin misiniz?')) return;
        try {
          await api.deleteClass(btn.dataset.delClass);
          showToast('Sınıf silindi', 'success');
          refresh();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  };

  container.innerHTML = `
    <div class="view-stack">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Yeni Sınıf / Şube Ekle</h2>
        </div>
        ${
          schools.length === 0
            ? `<div class="empty-state"><p>Önce "Okullar" sekmesinden bir okul ekleyin.</p></div>`
            : `<form id="class-form" class="form-grid form-grid-3">
                <div class="field">
                  <label for="class-school">Okul *</label>
                  <select id="class-school" class="select" required>
                    ${schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="class-name">Sınıf / Şube Adı *</label>
                  <input id="class-name" class="input" type="text" required placeholder="Örn: 8-A" />
                </div>
                <div class="field">
                  <label for="class-grade">Seviye</label>
                  <select id="class-grade" class="select">
                    <option value="8" selected>8. Sınıf (LGS)</option>
                    <option value="7">7. Sınıf</option>
                    <option value="6">6. Sınıf</option>
                    <option value="5">5. Sınıf</option>
                  </select>
                </div>
                <div>
                  <button type="submit" class="btn btn-primary">Sınıf Ekle</button>
                </div>
              </form>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Sınıflar (${classes.length})</h2>
          <select id="class-filter-school" class="select" style="max-width: 210px; min-height: 36px;">
            <option value="">Tüm Okullar</option>
            ${schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div id="class-list-wrap"></div>
      </section>
    </div>
  `;

  renderList();

  document.getElementById('class-filter-school')?.addEventListener('change', (e) => {
    filterSchoolId = e.target.value;
    renderList();
  });

  document.getElementById('class-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const school_id = Number(document.getElementById('class-school').value);
    const name = document.getElementById('class-name').value.trim();
    const grade = Number(document.getElementById('class-grade').value);
    if (!name || !school_id) return;
    try {
      await api.createClass({ school_id, name, grade });
      showToast('Sınıf eklendi', 'success');
      refresh();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function renderStudentsTab(container, schools, classes) {
  let filterSchool = '';
  let filterClass = '';
  let searchQuery = '';

  container.innerHTML = `
    <div class="view-stack">
      <!-- Tekli ve Toplu Ekleme Butonları -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Öğrenci İşlemleri</h2>
            <p class="card-subtitle">Öğrenciye tıklayarak LGS gelişim grafiğini görüntüleyin</p>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-primary btn-sm" id="open-single-student">+ Tek Öğrenci</button>
            <button type="button" class="btn btn-soft btn-sm" id="open-bulk-student">📄 CSV / Toplu Ekle</button>
          </div>
        </div>

        <div class="form-grid form-grid-3">
          <div class="field">
            <label for="st-filter-school">Okul Filtresi</label>
            <select id="st-filter-school" class="select">
              <option value="">Tüm Okullar</option>
              ${schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="st-filter-class">Sınıf Filtresi</label>
            <select id="st-filter-class" class="select">
              <option value="">Tüm Sınıflar</option>
              ${classes.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.school_name || '')})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="st-search">Ara (Ad, Soyad, No)</label>
            <input id="st-search" class="input" type="search" placeholder="Örn: 1042 veya Ahmet" />
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Öğrenci Listesi <span id="student-count-badge" class="badge badge-primary">0</span></h2>
        </div>
        <div id="students-list-wrap">
          <div class="loading-state"><div class="spinner"></div></div>
        </div>
      </section>
    </div>
  `;

  async function loadStudents() {
    const wrap = document.getElementById('students-list-wrap');
    const badge = document.getElementById('student-count-badge');
    if (!wrap) return;
    try {
      const students = await api.getStudents({
        school_id: filterSchool,
        class_id: filterClass,
        search: searchQuery,
      });
      if (badge) badge.textContent = String(students.length);

      if (students.length === 0) {
        wrap.innerHTML = `<div class="empty-state"><p>Kriterlere uyan öğrenci bulunamadı.</p></div>`;
        return;
      }

      wrap.innerHTML = `<div class="list-stack">
        ${students
          .map(
            (st) => `
          <div class="list-item clickable" data-student-id="${st.id}">
            <div class="list-item-main">
              <div class="list-item-title">
                <span class="badge badge-secondary">#${escapeHtml(st.student_no)}</span>
                ${escapeHtml(st.first_name)} ${escapeHtml(st.last_name)}
              </div>
              <div class="list-item-meta">
                <span>${escapeHtml(st.school_name || '')}</span>
                <span>•</span>
                <span>${escapeHtml(st.class_name || '')}</span>
              </div>
            </div>
            <div class="btn-row">
              <span class="badge badge-primary">Gelişim →</span>
              <button type="button" class="btn btn-danger-soft btn-sm" data-del-student="${st.id}" title="Öğrenciyi Sil">Sil</button>
            </div>
          </div>`
          )
          .join('')}
      </div>`;

      wrap.querySelectorAll('[data-student-id]').forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('[data-del-student]')) return;
          openStudentProfileModal(Number(row.dataset.studentId));
        });
      });

      wrap.querySelectorAll('[data-del-student]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm('Bu öğrenciyi silmek istediğinize emin misiniz?')) return;
          try {
            await api.deleteStudent(btn.dataset.delStudent);
            showToast('Öğrenci silindi', 'success');
            loadStudents();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      wrap.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
    }
  }

  let searchTimer = null;
  document.getElementById('st-filter-school')?.addEventListener('change', (e) => {
    filterSchool = e.target.value;
    const classSel = document.getElementById('st-filter-class');
    if (classSel) {
      const relevant = filterSchool
        ? classes.filter((c) => String(c.school_id) === String(filterSchool))
        : classes;
      classSel.innerHTML = `<option value="">Tüm Sınıflar</option>${relevant
        .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
        .join('')}`;
      filterClass = '';
    }
    loadStudents();
  });

  document.getElementById('st-filter-class')?.addEventListener('change', (e) => {
    filterClass = e.target.value;
    loadStudents();
  });

  document.getElementById('st-search')?.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadStudents, 260);
  });

  document.getElementById('open-single-student')?.addEventListener('click', () => {
    if (schools.length === 0 || classes.length === 0) {
      showToast('Öğrenci eklemek için önce okul ve sınıf tanımlayın', 'warning');
      return;
    }
    openSingleStudentModal(schools, classes, loadStudents);
  });

  document.getElementById('open-bulk-student')?.addEventListener('click', () => {
    if (schools.length === 0 || classes.length === 0) {
      showToast('Toplu ekleme için önce okul ve sınıf tanımlayın', 'warning');
      return;
    }
    openBulkStudentModal(schools, classes, loadStudents);
  });

  await loadStudents();
}

function populateClassSelect(schoolSelect, classSelect, classes) {
  const sid = schoolSelect.value;
  const filtered = classes.filter((c) => String(c.school_id) === String(sid));
  classSelect.innerHTML = filtered.length
    ? filtered.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')
    : `<option value="">Bu okulda sınıf yok</option>`;
}

function openSingleStudentModal(schools, classes, onDone) {
  const html = `
    <form id="single-student-form" class="form-grid">
      <div class="field">
        <label for="ms-school">Okul *</label>
        <select id="ms-school" class="select" required>
          ${schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="ms-class">Sınıf *</label>
        <select id="ms-class" class="select" required></select>
      </div>
      <div class="field">
        <label for="ms-no">Öğrenci Numarası *</label>
        <input id="ms-no" class="input" type="text" required placeholder="Örn: 10245" />
      </div>
      <div class="form-grid form-grid-2">
        <div class="field">
          <label for="ms-first">Ad *</label>
          <input id="ms-first" class="input" type="text" required placeholder="Örn: Zeynep" />
        </div>
        <div class="field">
          <label for="ms-last">Soyad *</label>
          <input id="ms-last" class="input" type="text" required placeholder="Örn: Yılmaz" />
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">Öğrenciyi Kaydet</button>
    </form>
  `;

  openModal('Yeni Öğrenci Ekle', html, (body) => {
    const sSel = body.querySelector('#ms-school');
    const cSel = body.querySelector('#ms-class');
    populateClassSelect(sSel, cSel, classes);
    sSel.addEventListener('change', () => populateClassSelect(sSel, cSel, classes));

    body.querySelector('#single-student-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const school_id = Number(sSel.value);
      const class_id = Number(cSel.value);
      const student_no = body.querySelector('#ms-no').value.trim();
      const first_name = body.querySelector('#ms-first').value.trim();
      const last_name = body.querySelector('#ms-last').value.trim();
      if (!class_id) {
        showToast('Lütfen geçerli bir sınıf seçin', 'warning');
        return;
      }
      try {
        await api.createStudent({ school_id, class_id, student_no, first_name, last_name });
        showToast('Öğrenci kaydedildi', 'success');
        document.getElementById('modal-close')?.click();
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function parseBulkStudentLines(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed = [];
  for (const line of lines) {
    const parts = line.split(/[;,\t]+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    // Başlık satırını atla
    if (/^(no|numara|ogrenci|student)/i.test(parts[0]) && !/^\d+$/.test(parts[0])) continue;
    const student_no = parts[0];
    let first_name = parts[1];
    let last_name = parts.slice(2).join(' ');
    if (!last_name && first_name.includes(' ')) {
      const words = first_name.split(/\s+/);
      last_name = words.pop();
      first_name = words.join(' ');
    }
    if (student_no && first_name) {
      parsed.push({ student_no, first_name, last_name: last_name || '-' });
    }
  }
  return parsed;
}

function openBulkStudentModal(schools, classes, onDone) {
  const html = `
    <div class="view-stack">
      <div class="form-grid form-grid-2">
        <div class="field">
          <label for="bulk-school">Okul *</label>
          <select id="bulk-school" class="select">
            ${schools.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="bulk-class">Sınıf *</label>
          <select id="bulk-class" class="select"></select>
        </div>
      </div>

      <div class="field">
        <label for="bulk-csv-file">CSV Dosyası Seç (İsteğe Bağlı)</label>
        <input id="bulk-csv-file" class="input" type="file" accept=".csv,.txt,text/csv,text/plain" />
      </div>

      <div class="field">
        <label for="bulk-text">Öğrenci Listesi (Her satıra: <code>Numara,Ad,Soyad</code>)</label>
        <textarea id="bulk-text" class="textarea" rows="6" placeholder="1001,Ali,Demir&#10;1002,Ayşe,Kaya&#10;1003,Mehmet,Öz"></textarea>
      </div>

      <div id="bulk-preview" class="badge badge-primary">0 öğrenci algılandı</div>

      <button type="button" id="bulk-submit-btn" class="btn btn-primary btn-block">Toplu Öğrenci Aktar</button>
    </div>
  `;

  openModal('Toplu Öğrenci Ekle (CSV / Metin)', html, (body) => {
    const sSel = body.querySelector('#bulk-school');
    const cSel = body.querySelector('#bulk-class');
    const ta = body.querySelector('#bulk-text');
    const fileInput = body.querySelector('#bulk-csv-file');
    const preview = body.querySelector('#bulk-preview');
    const submitBtn = body.querySelector('#bulk-submit-btn');

    populateClassSelect(sSel, cSel, classes);
    sSel.addEventListener('change', () => populateClassSelect(sSel, cSel, classes));

    const updatePreview = () => {
      const list = parseBulkStudentLines(ta.value);
      preview.textContent = `${list.length} öğrenci aktarıma hazır`;
      return list;
    };

    ta.addEventListener('input', updatePreview);

    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const content = await file.text();
      ta.value = content;
      updatePreview();
    });

    submitBtn.addEventListener('click', async () => {
      const students = updatePreview();
      const school_id = Number(sSel.value);
      const class_id = Number(cSel.value);
      if (!class_id) {
        showToast('Lütfen hedef sınıf seçin', 'warning');
        return;
      }
      if (students.length === 0) {
        showToast('Geçerli öğrenci satırı bulunamadı', 'warning');
        return;
      }
      submitBtn.disabled = true;
      try {
        const res = await api.bulkCreateStudents({ school_id, class_id, students });
        const added = res?.created ?? res?.inserted ?? students.length;
        showToast(`${added} öğrenci eklendi`, 'success');
        document.getElementById('modal-close')?.click();
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });
  });
}

const STUDENT_PROFILE_SUBJECTS = [
  { key: 'turkce', short: 'TR', name: 'Türkçe', aliases: ['turkce', 'turk'] },
  { key: 'inkilap', short: 'İNK', name: 'T.C. İnkılap', aliases: ['inkilap', 'tc_inkilap', 't_c_inkilap', 'tarih'] },
  { key: 'din', short: 'DİN', name: 'Din Kültürü', aliases: ['din', 'din_kulturu', 'dkab'] },
  { key: 'ingilizce', short: 'İNG', name: 'İngilizce', aliases: ['ingilizce', 'ing', 'yabanci_dil'] },
  { key: 'matematik', short: 'MAT', name: 'Matematik', aliases: ['matematik', 'mat'] },
  { key: 'fen', short: 'FEN', name: 'Fen Bilimleri', aliases: ['fen', 'fen_bilimleri', 'fen_bilgisi'] },
];

function findStudentSectionScore(secScores, subj) {
  if (!secScores || typeof secScores !== 'object') return null;
  if (secScores[subj.key] && typeof secScores[subj.key] === 'object') {
    return secScores[subj.key];
  }
  const aliases = subj.aliases || [subj.key];
  for (const [k, v] of Object.entries(secScores)) {
    if (!v || typeof v !== 'object') continue;
    const normK = String(k).toLocaleLowerCase('tr-TR').replace(/[^a-z0-9]/g, '_');
    const normName = String(v.name || '')
      .toLocaleLowerCase('tr-TR')
      .replace(/ö/g, 'o')
      .replace(/ü/g, 'u')
      .replace(/ı/g, 'i')
      .replace(/ş/g, 's')
      .replace(/ğ/g, 'g')
      .replace(/ç/g, 'c')
      .replace(/[^a-z0-9]/g, '_');
    if (aliases.some((a) => normK.includes(a) || normName.includes(a))) {
      return v;
    }
  }
  return null;
}

async function openStudentProfileModal(studentId) {
  openModal('Öğrenci LGS Gelişim Profili', `<div class="loading-state"><div class="spinner"></div><p>Profil yükleniyor...</p></div>`);
  const bodyEl = document.getElementById('modal-body');
  try {
    const data = await api.getStudentReport(studentId);
    const student = data.student || data;
    const history = Array.isArray(data.results)
      ? data.results
      : Array.isArray(data.exams)
      ? data.exams
      : Array.isArray(data.history)
      ? data.history
      : [];

    const avgScore =
      data.average_lgs_score ??
      (history.length
        ? (history.reduce((a, r) => a + Number(r.lgs_score || 0), 0) / history.length).toFixed(2)
        : '—');
    const latestScore = history.length ? Number(history[history.length - 1].lgs_score || 0).toFixed(2) : '—';
    const bestScore = history.length
      ? Math.max(...history.map((r) => Number(r.lgs_score || 0))).toFixed(2)
      : '—';

    // Ders bazlı ortalamalar
    const sectionStats = computeStudentSectionAverages(data, history);

    bodyEl.innerHTML = `
      <div class="view-stack">
        <div class="list-item" style="flex-wrap:wrap;">
          <div class="list-item-main">
            <div class="list-item-title">${escapeHtml(student.first_name || '')} ${escapeHtml(student.last_name || student.student_name || '')}</div>
            <div class="list-item-meta">
              <span>No: <strong>${escapeHtml(student.student_no || '')}</strong></span>
              <span>•</span>
              <span>${escapeHtml(student.school_name || '')} ${escapeHtml(student.class_name || '')}</span>
            </div>
          </div>
          <div class="btn-row">
            <span class="badge badge-primary">${history.length} Sınav</span>
            <button type="button" id="stu-all-exams-pdf-btn" class="btn btn-primary btn-sm">
              📄 Tüm Sınavlar Ek Raporu (PDF İndir)
            </button>
          </div>
        </div>

        <div class="grid-3">
          <div class="kpi-card">
            <span class="kpi-label">Son LGS Puanı</span>
            <span class="kpi-value kpi-accent">${latestScore}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Ortalama Puan</span>
            <span class="kpi-value">${avgScore}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">En Yüksek</span>
            <span class="kpi-value">${bestScore}</span>
          </div>
        </div>

        <div class="card" style="padding: 12px;">
          <h3 class="card-title" style="font-size:0.92rem; margin-bottom:8px;">📈 LGS Puan Trendi</h3>
          ${renderLgsTrendSvg(history)}
        </div>

        ${
          sectionStats.length > 0
            ? `<div class="card" style="padding: 12px;">
                <h3 class="card-title" style="font-size:0.92rem; margin-bottom:8px;">📚 Ders Bazlı Ortalama Başarı</h3>
                <div class="list-stack">
                  ${sectionStats
                    .map(
                      (sec) => `
                    <div>
                      <div style="display:flex; justify-content:space-between; font-size:0.82rem; margin-bottom:4px;">
                        <strong>${escapeHtml(sec.name)}</strong>
                        <span>${sec.avgNet.toFixed(2)} Net (${sec.pct.toFixed(0)}%)</span>
                      </div>
                      <div class="progress-track">
                        <div class="progress-fill" style="width:${Math.min(100, Math.max(0, sec.pct))}%"></div>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }

        <div class="card" style="padding: 12px;">
          <div class="card-header" style="margin-bottom:8px;">
            <h3 class="card-title" style="font-size:0.92rem;">📋 Girdiği Tüm Sınavlar Ek Raporu</h3>
            <span class="badge badge-secondary">Kronolojik</span>
          </div>
          ${
            history.length === 0
              ? `<div class="empty-state" style="padding:12px;"><p>Bu öğrenci için henüz sınav okuması kaydedilmemiş.</p></div>`
              : `<div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Tarih</th>
                        <th>Sınav Adı</th>
                        ${STUDENT_PROFILE_SUBJECTS.map((s) => `<th title="${escapeHtml(s.name)}">${escapeHtml(s.short)}</th>`).join('')}
                        <th>D/Y/B</th>
                        <th>Top. Net</th>
                        <th>LGS Puan</th>
                        <th>Dilim</th>
                        <th>Karne</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${history
                        .map((r) => {
                          const resId = r.id || r.result_id;
                          const secScores = r.section_scores || {};
                          const pct = Number(r.percentile_estimate ?? r.percentile ?? 0).toFixed(2);
                          const dateStr = formatDate(r.exam_date || r.created_at);
                          const subjCells = STUDENT_PROFILE_SUBJECTS.map((subj) => {
                            const sc = findStudentSectionScore(secScores, subj);
                            if (!sc) return `<td><span style="color:var(--text-muted);">—</span></td>`;
                            return `<td><strong>${Number(sc.net ?? 0).toFixed(2)}</strong></td>`;
                          }).join('');
                          return `
                            <tr>
                              <td style="white-space:nowrap;">${escapeHtml(dateStr)}</td>
                              <td>
                                <div class="exam-title-inline" style="font-size:0.84rem;">
                                  <span>${escapeHtml(r.exam_name || `Sınav #${r.exam_id}`)}</span>
                                  <span class="exam-date-pill">📅 ${escapeHtml(dateStr)}</span>
                                </div>
                              </td>
                              ${subjCells}
                              <td style="white-space:nowrap;">${r.total_correct ?? 0}/${r.total_wrong ?? 0}/${r.total_empty ?? 0}</td>
                              <td><strong>${Number(r.total_net || 0).toFixed(2)}</strong></td>
                              <td><strong style="color:var(--primary);">${Number(r.lgs_score || 0).toFixed(2)}</strong></td>
                              <td>%${pct}</td>
                              <td>
                                ${
                                  resId
                                    ? `<button type="button" class="btn btn-soft btn-sm" data-stu-res-pdf="${resId}">PDF</button>`
                                    : '—'
                                }
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>

        <div>
          <h3 class="card-title" style="font-size:0.92rem; margin-bottom:8px;">🗂️ Sınav Geçmişi</h3>
          ${
            history.length === 0
              ? `<div class="empty-state"><p>Bu öğrenci için henüz sınav okuması kaydedilmemiş.</p></div>`
              : `<div class="list-stack">
                  ${[...history]
                    .reverse()
                    .map((r) => {
                      const resId = r.id || r.result_id;
                      const dateStr = formatDate(r.exam_date || r.created_at);
                      return `
                        <div class="list-item">
                          <div class="list-item-main">
                            <div class="exam-title-inline">
                              <span>${escapeHtml(r.exam_name || `Sınav #${r.exam_id}`)}</span>
                              <span class="exam-date-pill">📅 ${escapeHtml(dateStr)}</span>
                            </div>
                            <div class="list-item-meta">
                              <span>D:${r.total_correct ?? 0} Y:${r.total_wrong ?? 0} B:${r.total_empty ?? 0}</span>
                              <span>•</span>
                              <strong>${Number(r.total_net || 0).toFixed(2)} Net</strong>
                            </div>
                          </div>
                          <div style="text-align:right;">
                            <div style="font-weight:800; color:var(--primary); font-size:1rem;">${Number(r.lgs_score || 0).toFixed(2)}</div>
                            ${
                              resId
                                ? `<button type="button" class="btn btn-outline btn-sm" style="margin-top:4px;" data-stu-res-pdf="${resId}">Karne PDF</button>`
                                : ''
                            }
                          </div>
                        </div>`;
                    })
                    .join('')}
                </div>`
          }
        </div>
      </div>
    `;

    bodyEl.querySelector('#stu-all-exams-pdf-btn')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const prev = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'PDF Hazırlanıyor...';
      try {
        await api.downloadStudentAllExamsPdf(studentId);
        showToast('Tüm sınavlar ek raporu PDF indirildi', 'success');
      } catch (err) {
        showToast(err.message || 'PDF raporu indirilemedi', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    });

    bodyEl.querySelectorAll('[data-stu-res-pdf]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const resId = Number(btn.dataset.stuResPdf);
        const prev = btn.textContent;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          await api.downloadResultPdf(resId);
          showToast('Karne PDF indirildi', 'success');
        } catch (err) {
          showToast(err.message || 'Karne PDF oluşturulamadı', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = prev;
        }
      });
    });
  } catch (err) {
    bodyEl.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
  }
}

function computeStudentSectionAverages(data, history) {
  if (Array.isArray(data.section_averages) && data.section_averages.length > 0) {
    return data.section_averages.map((s) => ({
      name: s.name || s.key,
      avgNet: Number(s.avg_net ?? s.net ?? 0),
      pct: Number(s.success_rate ?? s.percentage ?? (s.question_count ? (s.avg_net / s.question_count) * 100 : 0)),
    }));
  }
  const map = new Map();
  for (const r of history) {
    const sections = r.section_scores || {};
    Object.values(sections).forEach((sec) => {
      if (!sec) return;
      const key = sec.key || sec.name;
      if (!map.has(key)) {
        map.set(key, { name: sec.name || key, totalNet: 0, totalQ: 0, count: 0 });
      }
      const acc = map.get(key);
      acc.totalNet += Number(sec.net || 0);
      acc.totalQ += Number(sec.question_count || 0);
      acc.count += 1;
    });
  }
  return Array.from(map.values()).map((a) => ({
    name: a.name,
    avgNet: a.count ? a.totalNet / a.count : 0,
    pct: a.totalQ ? Math.max(0, (a.totalNet / a.totalQ) * 100) : 0,
  }));
}

function renderLgsTrendSvg(history) {
  if (!history || history.length === 0) {
    return `<div class="empty-state" style="padding:14px;"><p>Grafik için en az 1 sınav sonucu gerekir.</p></div>`;
  }
  const pts = history.slice(-10);
  const W = 520;
  const H = 190;
  const padL = 40;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const scores = pts.map((p) => Number(p.lgs_score || 0));
  const minY = Math.max(100, Math.floor(Math.min(...scores, 200) / 50) * 50);
  const maxY = 500;

  const coords = pts.map((p, idx) => {
    const x = pts.length === 1 ? padL + plotW / 2 : padL + (idx / (pts.length - 1)) * plotW;
    const val = Math.min(maxY, Math.max(minY, Number(p.lgs_score || 0)));
    const y = padT + plotH - ((val - minY) / (maxY - minY || 1)) * plotH;
    return { x, y, val, label: (p.exam_name || `S${idx + 1}`).slice(0, 10) };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `M ${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} L ${coords
          .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
          .join(' L ')} L ${coords[coords.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  const yTicks = [minY, Math.round((minY + maxY) / 2), maxY];

  return `
    <svg class="svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="LGS Puan Trendi">
      <defs>
        <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0d9488" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="#0d9488" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      ${yTicks
        .map((t) => {
          const y = padT + plotH - ((t - minY) / (maxY - minY || 1)) * plotH;
          return `
            <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.12" stroke-dasharray="4 4"/>
            <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="currentColor" opacity="0.65">${t}</text>
          `;
        })
        .join('')}
      ${areaPath ? `<path d="${areaPath}" fill="url(#trendFill)"/>` : ''}
      ${
        coords.length > 1
          ? `<polyline fill="none" stroke="#0d9488" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${polyline}"/>`
          : ''
      }
      ${coords
        .map(
          (c) => `
          <circle cx="${c.x}" cy="${c.y}" r="5" fill="#0d9488" stroke="#ffffff" stroke-width="2"/>
          <text x="${c.x}" y="${c.y - 9}" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">${c.val.toFixed(0)}</text>
          <text x="${c.x}" y="${H - 10}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.7">${escapeHtml(c.label)}</text>
        `
        )
        .join('')}
    </svg>
  `;
}
