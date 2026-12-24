const shell=/*SHELL*/[]
const version=/*VERSION*/""
const metadata='trailcritters-metadata'

async function releaseJSON(cache,path,valid){
 const cached=await cache.match(path)
 if(cached){
  const data=await cached.json().catch(()=>undefined)
  if(valid(data))return data
 }
 const response=await fetch(path)
 if(!response.ok)throw Error('Release asset unavailable')
 const data=await response.clone().json()
 if(!valid(data))throw Error('Invalid release asset')
 await cache.put(path,response)
 return data
}

self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(version)
  await cache.addAll(shell.map(path=>new Request(path,{cache:'reload'})))
  await self.skipWaiting()
 })())
})
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const previous=(await caches.keys()).filter(name=>/^tc-[a-f0-9]{16}$/.test(name)&&name!==version)
 // Keep the last shell's hashed chunks available to tabs that are still open.
 previous.pop()
 await Promise.all(previous.map(name=>caches.delete(name)))
 await self.clients.claim()
 // The first navigation may have fetched metadata before this worker took control.
 for(const client of await self.clients.matchAll())client.postMessage('warm')
})()))
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url)
 if(event.request.method!=='GET')return
 const path=url.pathname
 const remote=url.origin!==location.origin
 const localThumbnail=!remote&&/^\/(?:data|species-photos-v1)\/[a-z0-9-]+\/photo-\d+\.webp$/.test(path)
 if(localThumbnail||remote){
  if(localThumbnail||(event.request.destination==='image'&&!url.hostname.endsWith('openfreemap.org'))){
   event.respondWith((async()=>{
    const cache=await caches.open('tc-thumbnails-v1')
    const hit=await cache.match(event.request)
    if(hit)return hit
    const response=await fetch(event.request)
    if(localThumbnail ? response.ok&&response.headers.get('Content-Type')?.includes('image/webp')
                      : response.ok||response.type==='opaque'){
     const keys=await cache.keys()
     if(keys.length>=100)await cache.delete(keys[0])
     await cache.put(event.request,response.clone()).catch(()=>{})
    }
    return response
   })())
  }
  return
 }
 if(path==='/data/current.json'||path==='/data/baseline.json'||path==='/data/overture.json'){
  event.respondWith((async()=>{
   const cache=await caches.open(metadata)
   try{
    const response=await fetch(event.request,{cache:'no-store'})
    if(!response.ok)throw Error('Catalog unavailable')
    const {release}=await response.clone().json()
    if(typeof release!=='string'||!/^[a-z0-9-]+$/.test(release))throw Error('Invalid release ID')
    const base='/data/'+release+'/'
    const pointer=await response.clone().json()
    // Builds name a slim copy of meta.json without the publication file hashes.
    const client=typeof pointer.clientMeta==='string'&&pointer.clientMeta.startsWith('/client-meta-v1/'+release+'/')
    const data=await releaseJSON(cache,client?pointer.clientMeta:base+'meta.json',data=>
     data?.schema===1&&data.release===release&&typeof data.aliases==='string'&&data.aliases.length>0)
    // Renamed ids are only needed for old links and life lists: keep them for offline use without waiting.
    event.waitUntil(releaseJSON(cache,base+data.aliases,data=>data?.trail&&data.species).catch(()=>{}))
    await cache.put(event.request,response.clone())
    return response
   }catch{return await cache.match(event.request,{ignoreVary:true})||Response.error()}
  })())
 }else if((path.startsWith('/terrain/')&&path.endsWith('.bin'))||/^\/data\/[a-z0-9-]+\/sections-\d+\.json$/.test(path)
  ||/^\/trail-context-v[12]\/[a-z0-9-]+\/(?:(?:detail-)?\d+|areas)\.json$/.test(path)){
  event.respondWith((async()=>{
   // Overture context is release-addressed, like sections, and both are small.
   const cache=await caches.open(path.endsWith('.bin')?'trailcritters-terrain-v4'
    :path.startsWith('/trail-context-')?'trailcritters-context-v1':'trailcritters-sections-v1')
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
 }else if((path.startsWith('/assets/')&&path.endsWith('.woff2'))||/^\/art\/(day|night)(-overview)?\.webp$/.test(path)){
  event.respondWith((async()=>{
   const cache=await caches.open(version)
   const hit=await cache.match(event.request)
   if(hit)return hit
   const response=await fetch(event.request)
   if(response.ok&&/^(image|font)\//.test(response.headers.get('Content-Type')||''))
    await cache.put(event.request,response.clone()).catch(()=>{})
   return response
  })())
 }else if(event.request.mode==='navigate'){
  event.respondWith((async()=>{
   try{
    const response=await fetch(event.request,{cache:'no-cache'})
    if(response.ok)return response
   }catch{/* Serve the installed shell when the connection is unavailable. */}
   return await caches.match('/',{cacheName:version,ignoreVary:true})||Response.error()
  })())
 }else if(path.startsWith('/assets/')||path.endsWith('/meta.json')||path.endsWith('/aliases.json')||shell.includes(path)){
  event.respondWith(caches.match(event.request,{ignoreVary:true}).then(hit=>hit||fetch(event.request)))
 }
})
