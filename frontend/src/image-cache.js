// Cache only mailbox MIME parts. Never fetch sender-controlled URLs here.
const name="xmail-mime-images-v1";
const pending=new Map();
let revision=0;
let writes=Promise.resolve();
function serialize(action) {
  writes=writes.then(action).catch(()=>{});
  return writes;
}
export function clearImages(){
  revision++;
  pending.clear();
  return serialize(()=>caches.delete(name));
}
export async function imageBytes(){
  try {
    const cache=await caches.open(name);
    const entries=await cache.matchAll();
    return entries.reduce((sum,res)=>sum+Number(res.headers.get("X-Size")),0);
  } catch {return 0;}
}
export async function cachedImage(identity,limitMB,load){
  if (!globalThis.caches || !limitMB) return load();
  const version=revision;
  const url=new URL("/_xmail_preview/"+encodeURIComponent(JSON.stringify(identity)),location.origin).href;
  if (pending.has(url)) return pending.get(url);
  const task=(async()=>{
    try {
      const match=await (await caches.open(name)).match(url);
      if (match) return await match.blob();
    } catch { /* Fall back to the attachment endpoint. */ }
    const blob=await load();
    const limit=limitMB*1048576;
    if (blob.size && blob.size<=Math.min(limit,15*1048576)) {
      void serialize(async()=>{
        if (version!==revision) return;
        const cache=await caches.open(name);
        const entries=await cache.matchAll();
        let size=entries.reduce((sum,res)=>sum+Number(res.headers.get("X-Size")),blob.size);
        if (size>limit) {
          const keys=await cache.keys();
          for(let i=0;i<keys.length && size>limit;i++){
            await cache.delete(keys[i]);
            size-=Number(entries[i].headers.get("X-Size"));
          }
        }
        await cache.put(url,new Response(blob,{headers:{"X-Size":String(blob.size)}}));
      });
    }
    return blob;
  })();
  pending.set(url,task);
  try {return await task;} finally {if(pending.get(url)===task) pending.delete(url);}
}
