/* Service worker do app "Partner · Lista de Presença Biométrica".
   Usa prefixo próprio de cache e só atua dentro da própria pasta (scope),
   para não interferir em outros apps publicados no mesmo domínio. */
const PREFIXO = 'partner-lista-presenca-biometria-';
const VERSAO = PREFIXO + 'v8';
const ARQUIVOS = ['./', './index.html', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-192.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png', './icons/logo-lista-presenca.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // Remove apenas versões antigas DESTE app (nunca caches de outros apps).
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIXO) && k !== VERSAO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  // Bibliotecas do Firebase (gstatic): guardadas para abrir o app mesmo sem internet.
  if(url.host === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')){
    e.respondWith(caches.match(req).then(m => m || fetch(req).then(r => { if(r.ok){ const c = r.clone(); caches.open(VERSAO).then(x => x.put(req, c)); } return r; })));
    return;
  }
  if(url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if(req.mode === 'navigate'){
    // Página: tenta a rede primeiro (sempre a versão mais nova); sem internet, usa o cache.
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSAO).then(x => x.put('./index.html', c)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(req).then(m => m || fetch(req).then(r => {
    if(r.ok){ const c = r.clone(); caches.open(VERSAO).then(x => x.put(req, c)); }
    return r;
  })));
});
