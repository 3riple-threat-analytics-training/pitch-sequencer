const CACHE_NAME='pitchseq-v96';
// Dec 15 (launch prep): the app's own files are network first, so the first open after an
// update runs the new code; fixed-version libraries are cache first; everything else (Firebase,
// sign-in, saves) is never touched by this service worker.

// The app's own files, saved at install for offline use. Fetched with cache:'reload' so the
// browser's normal cache can't hand the service worker an old copy.
const APP_FILES=[
  './','./index.html','./print.html','./report.html','./css/styles.css',
  './js/firebase.js','./js/ml.js','./js/card-reference.js','./js/data.js','./js/config.js',
  './js/pitches.js','./js/zones.js','./js/storage.js','./js/sim.js','./js/app.js?v=2',
  './js/stats.js','./js/consent.js','./manifest.json',
  './icons/icon-192.png','./icons/icon-512.png','./icons/icon-180.png'
];
// Libraries whose address includes a fixed version: safe to serve from the saved copy.
const LIB_PREFIXES=[
  'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/',
  'https://cdn.jsdelivr.net/npm/three@0.128.0/',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/',
  'https://www.gstatic.com/firebasejs/10.7.1/',
  'https://fonts.googleapis.com/css2',
  'https://fonts.gstatic.com/'
];
const NET_WAIT_MS=3000; // on a very slow connection, fall back to the saved copy after 3 s

self.addEventListener('install',event=>{
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache=>Promise.allSettled(APP_FILES.map(f=>
      fetch(new Request(f,{cache:'reload'})).then(r=>{if(r.ok) return cache.put(f,r);})
    ))).then(()=>self.skipWaiting())
  );
});

// Delete every older cache (this also removes Firebase responses saved by earlier versions).
self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys().then(keys=>Promise.all(
      keys.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k))
    )).then(()=>self.clients.claim())
  );
});

function saveCopy(request,response){
  if(response&&response.ok&&response.type!=='opaque'){
    const copy=response.clone();
    caches.open(CACHE_NAME).then(cache=>cache.put(request,copy));
  }
  return response;
}
// Network first: a fresh copy when online; the saved copy when offline or after NET_WAIT_MS.
function networkFirst(request){
  const fromNet=fetch(request,{cache:'no-cache'}).then(r=>saveCopy(request,r));
  const timer=new Promise(resolve=>setTimeout(resolve,NET_WAIT_MS));
  return Promise.race([fromNet,timer.then(()=>caches.match(request))])
    .then(r=>r||fromNet)
    .catch(()=>caches.match(request).then(r=>r||
      (request.mode==='navigate'?caches.match('./index.html'):undefined)));
}
// Cache first: for fixed-version libraries only.
function cacheFirst(request){
  return caches.match(request).then(r=>r||fetch(request).then(n=>saveCopy(request,n)));
}

self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET') return;
  const url=req.url;
  if(url.startsWith(self.location.origin)){event.respondWith(networkFirst(req));return;}
  if(LIB_PREFIXES.some(p=>url.startsWith(p))){event.respondWith(cacheFirst(req));return;}
  // Anything else (Firestore, sign-in, other sites): not handled; the browser fetches it as usual.
});
