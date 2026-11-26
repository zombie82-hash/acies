/* Acies — 서비스 워커 (오프라인 실행)
   ⚠ 배포용 파일(html·css·js·이미지)을 바꾸면 아래 VERSION 을 올려라.
     올리지 않으면 이미 설치한 사용자는 옛 파일을 계속 쓴다. */
const VERSION = 'acies-v1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/rules.js', 'js/ai.js', 'js/art.js', 'js/archive.js', 'js/selftest.js', 'js/uicheck.js', 'js/app.js',
  'images/terrain-lake.jpg', 'images/terrain-plains.jpg',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'images/art/webp/marshal.webp', 'images/art/webp/general.webp', 'images/art/webp/colonel.webp',
  'images/art/webp/major.webp', 'images/art/webp/captain.webp', 'images/art/webp/lieutenant.webp',
  'images/art/webp/sergeant.webp', 'images/art/webp/engineer.webp', 'images/art/webp/scout.webp',
  'images/art/webp/spy.webp', 'images/art/webp/flag.webp', 'images/art/webp/bomb.webp', 'images/art/webp/veil.webp'
];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c =>
    /* 한 파일이 없어도 설치가 통째로 실패하지 않게 하나씩 넣는다 */
    Promise.all(SHELL.map(u => c.add(u).catch(() => null)))
  ).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* 글꼴 — 있으면 즉시, 뒤에서 갱신. 오프라인이면 캐시된 글꼴로 그린다. */
  if (FONT_HOSTS.indexOf(url.hostname) >= 0) {
    e.respondWith(caches.open(VERSION).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })));
    return;
  }
  if (url.origin !== location.origin) return;

  /* 화면 이동(html) — 네트워크 우선, 실패하면 캐시. 새 버전이 곧바로 보인다. */
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => {
      if (r.ok) caches.open(VERSION).then(c => c.put('index.html', r.clone()));
      return r;
    }).catch(() => caches.match('index.html').then(r => r || caches.match('./'))));
    return;
  }

  /* 나머지 — 캐시 우선. 없으면 받아서 넣는다. */
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok) caches.open(VERSION).then(c => c.put(req, r.clone()));
    return r;
  })));
});
