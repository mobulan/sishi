// Only cache the public app shell. A page under the same origin (or a failed
// navigation) must never replace the offline portfolio entry point.
const root=new URL('./',self.location.href)
const build='__SISHI_BUILD__'
const prefix='sishi-pwa:'+root.pathname+':'
const version=prefix+build
const files=['./','./index.html','./icon.svg','./app.webmanifest','./icon-180.png','./icon-192.png','./icon-512.png','./maskable.png']
const home=new URL('index.html',root).href
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cache=await caches.open(version)
  await cache.addAll(files.map(f=>new Request(new URL(f,root),{cache:'reload'})))
  await self.skipWaiting()
})()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const name of await caches.keys()){
    if(name===version)continue
    if(name.startsWith(prefix)||(/^sishi-[0-9a-f]{14}$/.test(name)&&await (await caches.open(name)).match(home)))
      await caches.delete(name)
  }
  await self.clients.claim()
})()))
self.addEventListener('message',e=>{
  if(e.data==='sishi-build')e.source?.postMessage({type:'sishi-build',build})
})
async function navigate(request){
  let response
  try{response=await fetch(request,{cache:'no-cache'})}catch{/* Offline. */}
  if(response?.ok){
    if(!response.redirected&&response.headers.get('content-type')?.includes('text/html')){
      try{await (await caches.open(version)).put(home,response.clone())}catch{/* Storage pressure must not block the online page. */}
    }
    return response
  }
  const cache=await caches.open(version)
  return (await cache.match(home))||(await cache.match(root.href))||response||Response.error()
}
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return
  const url=new URL(e.request.url)
  if(url.origin!==root.origin)return
  if(e.request.mode==='navigate'){
    if(url.pathname===root.pathname||url.pathname===root.pathname+'index.html')e.respondWith(navigate(e.request))
    return
  }
  e.respondWith(caches.open(version).then(c=>c.match(e.request)).then(res=>res||fetch(e.request)))
})
