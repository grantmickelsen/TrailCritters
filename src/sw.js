const shell=/*SHELL*/[]
const version='tc-'+shell.filter(p=>p.endsWith('.js')).join('-')
const metadata='trailcritters-metadata'
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(version).then(cache=>cache.addAll(shell)))
})
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const name of await caches.keys())if(name.startsWith('tc-')&&name!==version&&name!=='tc-thumbnails-v1')await caches.delete(name)
 await self.clients.claim()
 // The first navigation may have fetched metadata before this worker took control.
 for(const client of await self.clients.matchAll())client.postMessage('warm')
})()))
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url)
 if(event.request.method!=='GET')return
 if(url.origin!==location.origin){
  if(event.request.destination==='image'&&!url.hostname.endsWith('openfreemap.org')){
   event.respondWith((async()=>{
    const cache=await caches.open('tc-thumbnails-v1')
    const hit=await cache.match(event.request)
    if(hit)return hit
    const response=await fetch(event.request)
    if(response.ok||response.type==='opaque'){
     const keys=await cache.keys()
     if(keys.length>=100)await cache.delete(keys[0])
     await cache.put(event.request,response.clone()).catch(()=>{})
    }
    return response
   })())
  }
  return
 }
 const path=url.pathname
 if(path==='/data/current.json'||path==='/data/baseline.json'){
  event.respondWith((async()=>{
   const cache=await caches.open(metadata)
   try{
    const response=await fetch(event.request,{cache:'no-store'})
    const {release}=await response.clone().json()
    const base='/data/'+release+'/'
    const meta=await fetch(base+'meta.json')
    const data=await meta.clone().json()
    if(!meta.ok||data.schema!==1||data.release!==release)throw Error()
    const aliases=await fetch(base+data.aliases)
    if(!aliases.ok)throw Error()
    await aliases.clone().json()
    await cache.put(base+'meta.json',meta)
    await cache.put(base+data.aliases,aliases)
    await cache.put(event.request,response.clone())
    return response
   }catch{return await cache.match(event.request,{ignoreVary:true})||Response.error()}
  })())
 }else if(path.startsWith('/terrain/')&&path.endsWith('.bin')){
  event.respondWith((async()=>{
   const cache=await caches.open('trailcritters-terrain-v4')
   const hit=await cache.match(event.request)
   if(hit)return hit
   let response
   try{response=await fetch(event.request)}
   catch{return await caches.match(event.request)||Response.error()}
   if(response.ok&&!response.headers.get('Content-Type')?.includes('text/html')){
    const keys=await cache.keys()
    if(keys.length>=24)await cache.delete(keys[0])
    await cache.put(event.request,response.clone()).catch(()=>{})
   }
   return response
  })())
 }else if(path.endsWith('/meta.json')||path.endsWith('/aliases.json')||shell.includes(path)||event.request.mode==='navigate'){
  event.respondWith(caches.match(event.request.mode==='navigate'?'/':event.request,{ignoreVary:true}).then(hit=>hit||fetch(event.request)))
 }
})
