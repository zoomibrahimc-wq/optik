const CACHE_NAME = 'lgs-optik-offline-v6';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-192-maskable.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png',
  './js/api.js',
  './js/app.js',
  './js/engine/local_db.js',
  './js/engine/presets.js',
  './js/engine/lgs_calculator.js',
  './js/engine/omr_engine.js',
  './js/engine/qr_mini.js',
  './js/engine/pdf_generator.js',
  './js/engine/answer_key_parser.js',
  './js/views/dashboard.js',
  './js/views/backup.js',
  './js/views/management.js',
  './js/views/templates.js',
  './js/views/exams.js',
  './js/views/scanner.js',
  './js/views/reports.js',
];

const CDN_ASSETS = [
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(SHELL_ASSETS).catch(() => null);
      await Promise.all(
        CDN_ASSETS.map(async (url) => {
          try {
            const resp = await fetch(url, { mode: 'cors' });
            if (resp && resp.ok) {
              await cache.put(url, resp.clone());
            }
          } catch (_) {
            // CDN önbellekleme ilk çevrimiçi açılışta tekrar denenir
          }
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isAllowedCdn = CDN_ASSETS.includes(request.url);

  if (!isSameOrigin && !isAllowedCdn) {
    return;
  }

  // CDN kütüphaneleri için cache-first (hızlı ve tamamen offline)
  if (isAllowedCdn) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((resp) => {
            if (resp && resp.ok) {
              const copy = resp.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => null);
            }
            return resp;
          })
          .catch(() => caches.match(request));
      })
    );
    return;
  }

  // App shell dosyaları için network-first, çevrimdışı ise cache fallback
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => null);
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return caches.match('./index.html');
      })
  );
});
