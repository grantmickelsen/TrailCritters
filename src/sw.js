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
 const path=url.pathname
 const remote=url.origin!==location.origin
 const localThumbnail=!remote&&/^\/data\/[a-z0-9-]+\/photo-\d+\.webp$/.test(path)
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
    const data=await releaseJSON(cache,base+'meta.json',data=>
     data?.schema===1&&data.release===release&&typeof data.aliases==='string'&&data.aliases.length>0)
    await releaseJSON(cache,base+data.aliases,data=>data?.trail&&data.species)
    await cache.put(event.request,response.clone())
    return response
   }catch{return await cache.match(event.request,{ignoreVary:true})||Response.error()}
  })())
 }else if((path.startsWith('/terrain/')&&path.endsWith('.bin'))||/^\/data\/[a-z0-9-]+\/sections-\d+\.json$/.test(path)){
  event.respondWith((async()=>{
    const cache=await caches.open(path.endsWith('.bin')?'trailcritters-terrain-v4':'trailcritters-sections-v1')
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
 }else if(path.endsWith('/meta.json')||path.endsWith('/aliases.json')||shell.includes(path)||event.request.mode==='navigate'){
  event.respondWith(caches.match(event.request.mode==='navigate'?'/':event.request,{ignoreVary:true}).then(hit=>hit||fetch(event.request)))
 }
})
