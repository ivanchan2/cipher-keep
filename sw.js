// 離線快取控制核心
// 快取空間由整個網域共用（例如同一個 GitHub Pages 帳號下的其他專案），只能操作此前綴的快取
const CACHE_PREFIX = 'cipherkeep-offline-cache-';
const CACHE_NAME = `${CACHE_PREFIX}v20`;

// 本地核心檔案：必須全部快取成功，否則放棄這次安裝，繼續使用舊版
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './tailwind.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-32.png',
  './icons/icon.svg'
];

// 外部樣式與字型：只影響外觀，下載失敗不阻礙安裝
const ASSETS_TO_CACHE = [
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
  // Font Awesome 圖示字型檔（CSS 內以相對路徑引用，需預先快取，否則離線時圖示會消失）
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-solid-900.woff2',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-regular-400.woff2',
  'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Noto+Sans+TC:wght@300;400;500;700&display=swap'
];

// 安裝階段：下載並預先快取核心資源
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // cache: 'reload' 略過瀏覽器的 HTTP 暫存，避免把舊版檔案存進新版快取
      const freshRequest = (url) => new Request(url, { cache: 'reload' });

      // 任一核心檔案失敗就會中止安裝，舊版 Service Worker 與舊快取維持不變
      await cache.addAll(CORE_ASSETS.map(freshRequest));

      await Promise.allSettled(
        ASSETS_TO_CACHE.map((url) => {
          return cache.add(freshRequest(url)).catch((err) => {
            console.warn(`[PWA sw.js] 無法快取資源: ${url}`, err);
          });
        })
      );
    }).then(() => {
      // 讓 Service Worker 立即接管，不需等待重整
      return self.skipWaiting();
    })
  );
});

// 激活階段：清理 CipherKeep 自己的舊版本快取
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache.startsWith(CACHE_PREFIX) && cache !== CACHE_NAME) {
            console.log('[PWA sw.js] 清除過期快取庫:', cache);
            return caches.delete(cache);
          }
        })
      );
    }).then(() => {
      // 讓當前已開啟的網頁立即被 Service Worker 控制
      return self.clients.claim();
    })
  );
});

// 只查詢目前版本的快取，避免讀到同網域其他專案的內容
function matchOwnCache(request) {
  return caches.open(CACHE_NAME).then((cache) => cache.match(request));
}

// 攔截請求階段：完美支援離線存取
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    matchOwnCache(event.request).then((cachedResponse) => {
      // 1. 如果快取庫裡有配對檔案，立即返回 (Offline First / 離線優先)
      if (cachedResponse) {
        return cachedResponse;
      }

      // 2. 如果沒有，發起網路請求，並動態快取新下載的資源
      return fetch(event.request).then((networkResponse) => {
        // 同網域 (basic) 與支援 CORS 的 CDN 資源 (cors，例如 Google Fonts 字型檔) 都加入快取
        const cacheable = networkResponse && networkResponse.status === 200 &&
          (networkResponse.type === 'basic' || networkResponse.type === 'cors');
        if (!cacheable) {
          return networkResponse;
        }

        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache);
        });

        return networkResponse;
      }).catch(() => {
        // 3. 斷網時的終極兜底：若使用者在完全斷網下訪問其他變體路徑，直接返回快取的 index.html
        if (event.request.mode === 'navigate') {
          return matchOwnCache('./index.html').then((res) => res || Response.error());
        }
        return Response.error();
      });
    })
  );
});