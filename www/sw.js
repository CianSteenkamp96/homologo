// Keeps the browser version working offline. The Pages workflow replaces BUILD on every deploy.
const CACHE = 'homologo-BUILD';
const FILES = [
  './', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/config.js', 'js/drive.js', 'js/model.js', 'js/native.js', 'js/store.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  ...['spectral-latin-400', 'spectral-latin-500', 'spectral-latin-ext-400', 'spectral-latin-ext-500', 'figtree-latin-400', 'figtree-latin-600', 'figtree-latin-ext-400', 'figtree-latin-ext-600'].map((f) => `fonts/${f}-normal.woff2`),
];

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()),
));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('homologo-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit ?? fetch(e.request)));
});
