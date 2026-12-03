/*
 * Fallback Cross-Origin Isolation Service Worker for static hosts that do not
 * allow setting COOP/COEP HTTP response headers directly.
 * Inspired by coi-serviceworker (MIT).
 */
if (typeof window === 'undefined') {
  self.addEventListener('install', () => {
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
  });

  self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') {
      return;
    }

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.status === 0) {
            return response;
          }
          const newHeaders = new Headers(response.headers);
          newHeaders.set('Cross-Origin-Embedder-Policy', 'require-corp');
          newHeaders.set('Cross-Origin-Opener-Policy', 'same-origin');
          newHeaders.set('Cross-Origin-Resource-Policy', 'same-origin');

          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: newHeaders,
          });
        })
        .catch((err) => {
          console.error('[coi-serviceworker] fetch failed:', err);
          throw err;
        }),
    );
  });
} else if (!window.crossOriginIsolated && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('/coi-serviceworker.js')
    .then((registration) => {
      if (registration.active && !navigator.serviceWorker.controller) {
        window.location.reload();
      }
    })
    .catch((err) => {
      console.warn('[coi-serviceworker] registration failed:', err);
    });
}
