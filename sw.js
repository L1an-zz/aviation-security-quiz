const CACHE = 'security-quiz-v4';
const SHELL = [
  './index.html',
  './styles.css',
  './app.js',
  './image-ui.js',
  './image-quiz.js',
  './quiz-core.js',
  './storage.js',
];

async function store(cache, request, response) {
  if (!response || !response.ok || response.type !== 'basic' || response.redirected) return;
  try {
    await cache.put(request, response.clone());
  } catch {
    // A response the cache cannot keep still has to reach the page.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (url) => {
      try {
        const response = await fetch(url);
        await store(cache, url, response);
      } catch {
        // Skip a shell file the network did not return.
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  await store(cache, request, response);
  return response;
}

async function fromNetwork(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    await store(cache, request, response);
    return response;
  } catch (error) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (path.includes('/image-bank/') || path.endsWith('/image-bank.js') || path.endsWith('/questions-single.js') || path.endsWith('/questions-multi.js') || path.endsWith('/questions-judge.js')) {
    event.respondWith(fromCache(request));
    return;
  }
  if (path.endsWith('.js') || path.endsWith('.css') || request.mode === 'navigate' || path.endsWith('.html') || path.endsWith('/')) {
    event.respondWith(fromNetwork(request));
  }
});
