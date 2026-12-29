
const VERSION = 'v2';
const CACHE_NAME = 'carte-edpm-' + VERSION;

const FILES_TO_CACHE = [
  './',
  './carte-arretes.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

// Installation
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(FILES_TO_CACHE))
      .then(() => self.skipWaiting())
  );
});

// Activation et nettoyage des anciennes versions
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key =>
            key.startsWith('carte-edpm-') &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// Création d'une réponse partielle pour les lecteurs PDF
async function reponsePDF(response, range) {
  const data = await response.arrayBuffer();
  const total = data.byteLength;

  const match = range.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return response;

  let debut;
  let fin;

  if (match[1] === '') {
    const suffixe = Number(match[2]);
    debut = Math.max(total - suffixe, 0);
    fin = total - 1;
  } else {
    debut = Number(match[1]);
    fin = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  }

  if (debut >= total || debut > fin) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` }
    });
  }

  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  headers.set('Content-Type', 'application/pdf');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', `bytes ${debut}-${fin}/${total}`);
  headers.set('Content-Length', String(fin - debut + 1));

  return new Response(data.slice(debut, fin + 1), {
    status: 206,
    statusText: 'Partial Content',
    headers
  });
}

// Gestion des PDF
async function gererPDF(request) {
  const url = new URL(request.url);
  const cache = await caches.open(CACHE_NAME);
  const cle = new Request(url.href);

  const range = request.headers.get('Range');

  let copie = await cache.match(cle);

  if (copie) {
    return range ? reponsePDF(copie, range) : copie;
  }

  try {
    const headers = new Headers(request.headers);
    headers.delete('Range');
    headers.delete('If-Range');

    const requeteComplete = new Request(url.href, {
      method: 'GET',
      headers,
      credentials: 'same-origin'
    });

    const response = await fetch(requeteComplete);

    if (response.status === 200) {
      try {
        await cache.put(cle, response.clone());
      } catch (e) {
        console.warn('Mise en cache PDF impossible', e);
      }

      return range ? reponsePDF(response, range) : response;
    }

    return response;

  } catch (error) {
    copie = await cache.match(cle);

    if (copie) {
      return range ? reponsePDF(copie, range) : copie;
    }

    return new Response('PDF indisponible hors connexion.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

// Gestion générale des requêtes
self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;

  // PDF du dépôt GitHub
  if (url.pathname.toLowerCase().endsWith('.pdf')) {
    event.respondWith(gererPDF(request));
    return;
  }

  // Autres fichiers de la carte
  event.respondWith(
    fetch(request)
      .then(async response => {
        if (response.ok && response.status === 200) {
          const cache = await caches.open(CACHE_NAME);
          try {
            await cache.put(request, response.clone());
          } catch (e) {
            console.warn('Mise en cache impossible', e);
          }
        }
        return response;
      })
      .catch(async () => {
        const copie = await caches.match(request);
        return copie || new Response('Contenu indisponible hors connexion.', {
          status: 503
        });
      })
  );
});
