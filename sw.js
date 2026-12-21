const CACHE_NAME = 'francais-tutor-v2-shell-2';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './assets/icon.svg',
  './src/config.js',
  './src/seed.js',
  './src/french.js',
  './src/srs.js',
  './src/db.js',
  './src/app.js',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  // Never cache Supabase REST/Auth API calls
  if (url.hostname.endsWith('.supabase.co')) {
    return;
  }
  // Network-first for same-origin shell so updates deploy quickly, fallback to cache offline
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then(res => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
          return res;
        })
        .catch(() => caches.match(request)),
    );
  }
});
