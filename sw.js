/* Tabbypad Markdown service worker.
 *
 * Keeps the app usable offline: precache the shell on install, then serve
 * network-first with a cache fallback so a deployment is picked up as soon as
 * the visitor is online. Every entry is relative, so the same file works at a
 * domain root and under a GitHub Pages project path.
 */

const CACHE_VERSION = 'tabbypad-markdown-v2';

const CACHE_FILES = [
    './',
    './index.html',
    './manifest.json',
    './css/bootstrap.min.css',
    './css/style.css',
    './css/markdown.css',
    './img/icon.svg',
    './img/icon-maskable.svg',
    './js/app.js',
    './js/render.mjs',
    './js/vendor/markdown-it.esm.min.mjs',
    './js/vendor/auto-animate.es.mjs',
    './js/vendor/jquery-3.5.1.slim.min.js',
    './js/vendor/popper.min.js',
    './js/vendor/bootstrap.min.js',
    './js/vendor/jszip.min.js'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            .then(function (cache) {
                return cache.addAll(CACHE_FILES);
            })
            .then(function () {
                return self.skipWaiting();
            })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (keys) {
                return Promise.all(keys.map(function (key) {
                    if (key !== CACHE_VERSION) {
                        return caches.delete(key);
                    }
                    return Promise.resolve();
                }));
            })
            .then(function () {
                return self.clients.claim();
            })
    );
});

self.addEventListener('fetch', function (event) {
    if (event.request.method !== 'GET') {
        return;
    }

    event.respondWith(
        fetch(event.request)
            .then(function (response) {
                if (response && response.status === 200 && response.type === 'basic') {
                    const copy = response.clone();
                    caches.open(CACHE_VERSION).then(function (cache) {
                        cache.put(event.request, copy);
                    }).catch(function () {
                        /* A cache write failure must never break the response. */
                    });
                }
                return response;
            })
            .catch(function () {
                return caches.match(event.request).then(function (cached) {
                    if (cached) {
                        return cached;
                    }
                    if (event.request.mode === 'navigate') {
                        return caches.match('./index.html');
                    }
                    return Response.error();
                });
            })
    );
});
