function setupServiceWorker(cacheName, files) {
  const shellPaths = new Set(files.map(({ url }) => url));

  self.addEventListener('install', (event) => {
    // Hashes keep the offline page and its assets on the same build during deploys.
    const requests = files.map(({ url, integrity }) => new Request(url, {
      cache: 'reload',
      integrity,
    }));
    event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(requests)));
  });

  self.addEventListener('message', (event) => {
    if (event.data?.type === 'SKIP_WAITING') {
      event.waitUntil(self.skipWaiting());
    }
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
      const names = await caches.keys();
      const currentIndex = names.indexOf(cacheName);
      // Caches are listed in creation order, so a newer worker can still finish installing.
      const olderCaches = currentIndex === -1 ? [] : names.slice(0, currentIndex);
      await Promise.all(olderCaches
        .filter((name) => name.startsWith('finance-shell-'))
        .map((name) => caches.delete(name)));
      await self.clients.claim();
    })());
  });

  async function matchShell(path) {
    try {
      const cache = await caches.open(cacheName);
      return await cache.match(path);
    } catch {
      return undefined;
    }
  }

  async function fetchHome(request) {
    try {
      return await fetch(request);
    } catch {
      return (await matchShell('/index.html')) ?? Response.error();
    }
  }

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;

    if (request.mode === 'navigate') {
      if (url.pathname === '/' || url.pathname === '/index.html') {
        event.respondWith(fetchHome(request));
      }
      return;
    }

    if (shellPaths.has(url.pathname)) {
      event.respondWith(matchShell(url.pathname).then((response) => response ?? fetch(request)));
    }
  });
}
