import { api } from './api.js';
import { renderDashboard } from './views/dashboard.js';
import { renderManagement } from './views/management.js';
import { renderTemplates } from './views/templates.js';
import { renderExams } from './views/exams.js';
import { renderScanner } from './views/scanner.js';
import { renderReports } from './views/reports.js';

export const state = {
  activeTab: 'dashboard',
  examsScanSubTab: 'scanner', // 'exams' | 'scanner'
  managementSubTab: 'students', // 'students' | 'classes' | 'schools'
  templatesSubTab: 'generator', // 'generator' | 'calibration'
  selectedExamId: null,
  selectedReportExamId: null,
  pendingAnswerKeyExamId: null,
  schools: [],
  classes: [],
  templates: [],
  exams: [],
};

export const navHistory = [];

let activeCleanup = null;
let navInitialized = false;
let currentHistoryDepth = 0;

function createNavSnapshot() {
  return {
    tab: state.activeTab,
    examsScanSubTab: state.examsScanSubTab,
    managementSubTab: state.managementSubTab,
    templatesSubTab: state.templatesSubTab,
    selectedExamId: state.selectedExamId,
    selectedReportExamId: state.selectedReportExamId,
  };
}

function snapshotsEqual(a, b) {
  if (!a || !b) return false;
  return (
    a.tab === b.tab &&
    a.examsScanSubTab === b.examsScanSubTab &&
    a.managementSubTab === b.managementSubTab &&
    a.templatesSubTab === b.templatesSubTab &&
    a.selectedExamId === b.selectedExamId &&
    a.selectedReportExamId === b.selectedReportExamId
  );
}

export function updateHeaderBackButton() {
  const backBtn = document.getElementById('header-back-btn');
  if (backBtn) {
    backBtn.classList.toggle('hidden', state.activeTab === 'dashboard');
  }
}

export function goBack() {
  if (navHistory.length > 0 && currentHistoryDepth > 0 && window.history.state?.lgsNav) {
    window.history.back();
    return;
  }
  if (navHistory.length > 0) {
    const prev = navHistory.pop();
    navigateTo(prev.tab, { ...prev, _fromHistory: true });
    return;
  }
  if (state.activeTab !== 'dashboard') {
    navigateTo('dashboard', { _fromHistory: true });
  }
}

export function registerCleanup(fn) {
  activeCleanup = typeof fn === 'function' ? fn : null;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr).slice(0, 10);
  return d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function showToast(message, type = 'info', durationMs = 3400) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-6px)';
    el.style.transition = 'all 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, durationMs);
}

export function openModal(title, content, onMount = null) {
  const modal = document.getElementById('app-modal');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  if (!modal || !titleEl || !bodyEl) return;

  titleEl.textContent = title;
  if (typeof content === 'string') {
    bodyEl.innerHTML = content;
  } else if (content instanceof HTMLElement) {
    bodyEl.innerHTML = '';
    bodyEl.appendChild(content);
  }
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  if (typeof onMount === 'function') {
    onMount(bodyEl);
  }
}

export function closeModal() {
  const modal = document.getElementById('app-modal');
  const bodyEl = document.getElementById('modal-body');
  if (!modal) return;
  modal.classList.add('hidden');
  if (bodyEl) bodyEl.innerHTML = '';
  document.body.style.overflow = '';
}

const TAB_META = {
  dashboard: { title: 'LGS Optik', subtitle: 'Akıllı Sınav & OMR Sistemi' },
  management: { title: 'Okul & Öğrenciler', subtitle: 'Kayıt, Toplu Ekleme & Gelişim' },
  templates: { title: 'Optik Formlar', subtitle: 'LGS Üretici & Kalibrasyon' },
  'exams-scan': { title: 'Sınav & Optik Oku', subtitle: 'Cevap Anahtarı & Canlı Tarama' },
  reports: { title: 'Sınav Raporları', subtitle: 'LGS Puanı, Analiz & Karne' },
};

export async function navigateTo(tab, options = {}) {
  const prevSnapshot = createNavSnapshot();

  if (activeCleanup) {
    try {
      activeCleanup();
    } catch (_) {
      // ignore cleanup error
    }
    activeCleanup = null;
  }

  if (options.examsScanSubTab) state.examsScanSubTab = options.examsScanSubTab;
  if (options.managementSubTab) state.managementSubTab = options.managementSubTab;
  if (options.templatesSubTab) state.templatesSubTab = options.templatesSubTab;
  if (options.selectedExamId !== undefined) state.selectedExamId = options.selectedExamId;
  if (options.selectedReportExamId !== undefined) state.selectedReportExamId = options.selectedReportExamId;
  if (options.pendingAnswerKeyExamId !== undefined) state.pendingAnswerKeyExamId = options.pendingAnswerKeyExamId;

  state.activeTab = tab;

  const nextSnapshot = createNavSnapshot();
  if (navInitialized && !options._fromHistory && !snapshotsEqual(prevSnapshot, nextSnapshot)) {
    navHistory.push(prevSnapshot);
    if (navHistory.length > 50) navHistory.shift();
    currentHistoryDepth += 1;
    try {
      window.history.pushState(
        { lgsNav: true, depth: currentHistoryDepth, snapshot: nextSnapshot },
        ''
      );
    } catch (_) {
      // ignore history push errors in restricted contexts
    }
  }

  updateHeaderBackButton();

  // Alt navigasyon aktif sınıfı
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  // Üst başlık
  const meta = TAB_META[tab] || TAB_META.dashboard;
  const titleEl = document.getElementById('header-title');
  const subEl = document.getElementById('header-subtitle');
  if (titleEl) titleEl.textContent = meta.title;
  if (subEl) subEl.textContent = meta.subtitle;

  const mainEl = document.getElementById('app-main');
  if (!mainEl) return;

  mainEl.innerHTML = `<div class="loading-state"><div class="spinner"></div><p>Yükleniyor...</p></div>`;

  try {
    if (tab === 'dashboard') {
      await renderDashboard(mainEl);
    } else if (tab === 'management') {
      await renderManagement(mainEl);
    } else if (tab === 'templates') {
      await renderTemplates(mainEl);
    } else if (tab === 'exams-scan') {
      await renderExamsAndScannerShell(mainEl);
    } else if (tab === 'reports') {
      await renderReports(mainEl);
    }
  } catch (err) {
    mainEl.innerHTML = `
      <div class="card">
        <div class="empty-state">
          <strong>Bir sorun oluştu</strong>
          <p>${escapeHtml(err.message || 'Sayfa yüklenemedi')}</p>
          <button class="btn btn-primary btn-sm" id="retry-view-btn" type="button">Tekrar Dene</button>
        </div>
      </div>`;
    const retryBtn = document.getElementById('retry-view-btn');
    if (retryBtn) retryBtn.addEventListener('click', () => navigateTo(tab));
  }
}

async function renderExamsAndScannerShell(container) {
  container.innerHTML = `
    <div class="view-stack">
      <div class="segmented-tabs" role="tablist">
        <button type="button" class="seg-btn ${state.examsScanSubTab === 'scanner' ? 'active' : ''}" data-subtab="scanner">
          📷 Canlı Optik Oku
        </button>
        <button type="button" class="seg-btn ${state.examsScanSubTab === 'exams' ? 'active' : ''}" data-subtab="exams">
          📝 Sınavlar &amp; Cevap Anahtarı
        </button>
      </div>
      <div id="exams-scan-content"></div>
    </div>
  `;

  container.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.subtab;
      if (next === state.examsScanSubTab) return;
      navigateTo('exams-scan', { examsScanSubTab: next });
    });
  });

  const subContainer = document.getElementById('exams-scan-content');
  if (state.examsScanSubTab === 'exams') {
    await renderExams(subContainer);
  } else {
    await renderScanner(subContainer);
  }
}

function initTheme() {
  const saved = localStorage.getItem('lgs_theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  const toggleBtn = document.getElementById('theme-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      const next = current === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('lgs_theme', next);
    });
  }
}

async function checkOfflineStatus() {
  const pill = document.getElementById('api-status');
  if (!pill) return;
  const textEl = pill.querySelector('.status-text');
  try {
    await api.health();
  } catch (_) {
    // Yerel IndexedDB başlatma hatası olsa bile offline kabuk hazır
  }
  pill.className = 'status-pill status-online';
  if (textEl) textEl.textContent = '📱 Çevrimdışı Hazır';
}

function initModalEvents() {
  const modal = document.getElementById('app-modal');
  const closeBtn = document.getElementById('modal-close');
  const backCloseBtn = document.getElementById('modal-back-close');
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (backCloseBtn) backCloseBtn.addEventListener('click', closeModal);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      closeModal();
    }
  });
}

function initHistoryNavigation() {
  const backBtn = document.getElementById('header-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', goBack);
  }

  try {
    window.history.replaceState(
      { lgsNav: true, depth: 0, snapshot: createNavSnapshot() },
      ''
    );
  } catch (_) {
    // ignore
  }
  navInitialized = true;

  window.addEventListener('popstate', (e) => {
    const st = e.state;
    closeModal();
    if (st && st.lgsNav && st.snapshot) {
      const targetDepth = Number(st.depth || 0);
      if (targetDepth < currentHistoryDepth) {
        navHistory.pop();
      } else if (targetDepth > currentHistoryDepth) {
        navHistory.push(createNavSnapshot());
      }
      currentHistoryDepth = targetDepth;
      navigateTo(st.snapshot.tab, { ...st.snapshot, _fromHistory: true });
      return;
    }
    if (state.activeTab !== 'dashboard') {
      navHistory.length = 0;
      currentHistoryDepth = 0;
      navigateTo('dashboard', { _fromHistory: true });
    }
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => null);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initModalEvents();
  initHistoryNavigation();
  registerServiceWorker();

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo(btn.dataset.tab);
    });
  });

  checkOfflineStatus();
  navigateTo('dashboard', { _fromHistory: true });
});
