/*! Copyright (c) 2026 DarkPoesidon. Abraneh: https://github.com/DarkPoesidon/Abraneh. PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
const CACHE_NAME = 'chapar-messenger-1.16.1';
const ASSETS_TO_CACHE = [
  "/",
  "/index.html",
  "/style.css",
  "/chapar.css",
  "/desk.css",
  "/themes.css",
  "/hub.css",
  "/suite.css",
  "/accounts.js",
  "/themes.js",
  "/i18n.js",
  "/updates.js",
  "/extras.js",
  "/security.js",
  "/device.js",
  "/call-quality.js",
  "/calls.js",
  "/player.js",
  "/vault.js",
  "/transfers.js",
  "/stream.js",
  "/media.js",
  "/album.js",
  "/editor.js",
  "/studio.js",
  "/live.js",
  "/app.js",
  "/manifest.json",
  "/icon.svg",
  "/fonts/Vazir-Variable.woff2"
];
const OPTIONAL_ASSETS = [
  "/bots.js",
  "/social.js",
  "/motion.js",
  "/chapar-pack.png",
  "/express.js",
  "/metrics.js",
  "/hub.js",
  "/resources.js",
  "/library.js",
  "/music.js",
  "/secure.bundle.js",
  "/admin.js",
  "/backup.js",
  "/english.js",
  "/workbench.js",
  "/desk.js",
  "/desk-core.js",
  "/writer.js",
  "/paper.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable.png"
];
const SHELL_VERSION=CACHE_NAME.replace('chapar-messenger-','');
function updatePolicy(patch){return new Promise((resolve,reject)=>{const request=indexedDB.open('chapar-update-policy',1);request.onupgradeneeded=()=>request.result.createObjectStore('policy');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,transaction=db.transaction('policy',patch?'readwrite':'readonly'),store=transaction.objectStore('policy'),read=store.get('current');let value;read.onsuccess=()=>{value={...(read.result||{}),...(patch||{})};if(patch)store.put(value,'current');};transaction.oncomplete=()=>{db.close();resolve(value||{});};transaction.onerror=()=>{db.close();reject(transaction.error);};};});}
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const policy=await updatePolicy();
    // Refusing installation, rather than only waiting, preserves "not now" even
    // after every tab closes. A future manual approval allows the retry.
    if(policy.activeVersion&&policy.activeVersion!==SHELL_VERSION&&policy.mode!=='automatic'&&policy.approvedVersion!==SHELL_VERSION)throw new Error('Update approval required');
    const cache=await caches.open(CACHE_NAME);
    await cache.addAll(ASSETS_TO_CACHE.map(path=>new Request(new URL(path,self.location.origin),{cache:'reload'})));
    const document=await cache.match('/');
    if(!document||(await document.text()).indexOf(`<meta name="chapar-version" content="${SHELL_VERSION}">`)===-1){await caches.delete(CACHE_NAME);throw new Error('Incomplete versioned application shell');}
    if(policy.approvedVersion===SHELL_VERSION||policy.mode==='automatic')await self.skipWaiting();
  })());
});
self.addEventListener('message',event=>{
  if(event.data?.type==='GET_VERSION')event.ports?.[0]?.postMessage({version:SHELL_VERSION});
  if(event.data?.type==='ACTIVATE_UPDATE')event.waitUntil((async()=>{const policy=await updatePolicy();if(policy.approvedVersion===SHELL_VERSION||policy.mode==='automatic')await self.skipWaiting();})());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    updatePolicy({activeVersion:SHELL_VERSION,approvedVersion:''}).then(()=>caches.keys()).then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key.startsWith('chapar-messenger-')) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Do not cache API or WebSocket requests
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) {
    return;
  }

  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Keep the complete approved shell together until the next version is accepted.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const optional = OPTIONAL_ASSETS.includes(url.pathname);
      if (ASSETS_TO_CACHE.includes(url.pathname) || optional) {
        const approved = await cache.match(url.pathname);
        if (approved) return approved;
      }
      try {
        const response = await fetch(event.request);
        if (optional && response.ok) {
          // Static-asset-first routes may bypass the Worker response headers.
          let version = response.headers.get('X-Chapar-Version');
          if (!version) {
            const current = await fetch('/api/app/version', {cache:'no-store'});
            if (current.ok) version = (await current.json()).version;
          }
          if (version !== SHELL_VERSION) {
            return new Response('Update Chapar before opening this tool.', {status:409});
          }
        }
        if (response.ok && (optional || ASSETS_TO_CACHE.includes(url.pathname))) {
          await cache.put(url.pathname, response.clone());
        }
        if (response.ok) return response;
        return await cache.match(event.request) || response;
      } catch {
        return await cache.match(event.request) || new Response('اتصال اینترنت برقرار نیست.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })()
  );
});

// Chapar 1.15: with several accounts on this device, a notification names the account it is for
// and opens in that account. The page keeps only labels here, never tokens.
function accountLabels(){return new Promise(resolve=>{try{const request=indexedDB.open('chapar-shell',1);request.onupgradeneeded=()=>request.result.createObjectStore('accounts');request.onerror=()=>resolve([]);request.onsuccess=()=>{const db=request.result;try{const read=db.transaction('accounts','readonly').objectStore('accounts').get('list');read.onsuccess=()=>{db.close();resolve(Array.isArray(read.result)?read.result:[]);};read.onerror=()=>{db.close();resolve([]);};}catch{db.close();resolve([]);}};}catch{resolve([]);}});}
self.addEventListener('push', event => {
  let payload={}; try { payload=event.data?.json()||{}; } catch { /* Show a generic notification for malformed payloads. */ }
  const chatId=typeof payload.chatId==='string'&&/^[a-zA-Z0-9_-]+$/.test(payload.chatId)?payload.chatId:'';
  const account=typeof payload.to==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(payload.to)?payload.to:'';
  if(payload.kind==='call'&&(!Number.isFinite(payload.expiresAt)||payload.expiresAt<=Date.now()))return;
  event.waitUntil((async()=>{
    const labels=account?await accountLabels():[];
    const label=labels.length>1?labels.find(row=>row.id===account)?.label:'';
    const title=(typeof payload.title==='string'?payload.title:'پیام تازه')+(label?' · '+String(label).slice(0,40):'');
    await self.registration.showNotification(title, {
      body:typeof payload.body==='string'?payload.body:'یک پیام تازه دریافت کردید.',
      tag:(payload.kind==='update'?'chapar-update':payload.kind==='call'?'call-'+chatId:'chat-'+chatId)+(account&&payload.kind!=='update'?':'+account:''),icon:'/icon.svg',badge:'/icon.svg',dir:'rtl',lang:'fa',data:{chatId,account,kind:['update','secure','call'].includes(payload.kind)?payload.kind:'chat'},
      ...(payload.kind==='call'?{requireInteraction:true,renotify:true,vibrate:[800,400,800,400,800,400,800]}:{})
    });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();const chatId=event.notification.data?.chatId;
  if(event.notification.data?.kind==='call'){event.waitUntil((async()=>{const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const client of windows)if(new URL(client.url).origin===self.location.origin){await client.focus();client.postMessage({type:'incoming-call'});return;}await self.clients.openWindow('/?call=1');})());return;}
  if(event.notification.data?.kind==='secure'){event.waitUntil((async()=>{const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const client of windows)if(new URL(client.url).origin===self.location.origin){await client.focus();client.postMessage({type:'open-secure',threadId:chatId});return;}await self.clients.openWindow('/?secure='+encodeURIComponent(chatId||''));})());return;}
  if(event.notification.data?.kind==='update'){event.waitUntil((async()=>{const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const client of windows)if(new URL(client.url).origin===self.location.origin){await client.focus();client.postMessage({type:'open-updates'});return;}await self.clients.openWindow('/?updates=1');})());return;}
  if(typeof chatId!=='string'||!/^[a-zA-Z0-9_-]+$/.test(chatId))return;
  const account=typeof event.notification.data?.account==='string'?event.notification.data.account:'';
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const client of windows) if(new URL(client.url).origin===self.location.origin) { await client.focus();client.postMessage({type:'open-chat',chatId,account});return; }
    await self.clients.openWindow('/?chat='+encodeURIComponent(chatId)+(account?'&account='+encodeURIComponent(account):''));
  })());
});
