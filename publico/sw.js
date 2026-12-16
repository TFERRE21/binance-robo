// CriptoPro · Web Push v8 + tela offline pública.
const CACHE="criptopro-v8";
self.addEventListener("install",event=>event.waitUntil(
  caches.open(CACHE).then(cache=>Promise.allSettled([
    cache.add(new Request("/offline.html",{cache:"reload"})),
    cache.add("/icons/criptopro-192.png")
  ])).catch(()=>{}).then(()=>self.skipWaiting())
));
// Rede primeiro para navegação: nunca persistir páginas autenticadas, saldos ou APIs.
self.addEventListener("fetch",event=>{
  const req=event.request;
  if(req.method!=="GET"||new URL(req.url).origin!==self.location.origin)return;
  if(req.mode==="navigate"&&!new URL(req.url).pathname.startsWith("/api/")){
    event.respondWith(fetch(req).catch(async()=>await caches.match("/offline.html")||new Response("CriptoPro: sem conexão. Tente novamente.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}})));
  }else if(new URL(req.url).pathname==="/icons/criptopro-192.png"){
    event.respondWith(fetch(req).catch(()=>caches.match("/icons/criptopro-192.png")));
  }
});
self.addEventListener("activate",event=>event.waitUntil(
  caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("criptopro-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())
));
async function acknowledge(receipt,stage,error){
  if(!receipt?.id||!receipt?.token)return;
  try{
    await fetch("/api/notifications/push/receipt",{
      method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
      body:JSON.stringify({id:receipt.id,token:receipt.token,stage,error}),
      credentials:"omit"
    });
  }catch(_){}
}
async function showPush(event){
  let data={title:"CriptoPro",body:"Novo alerta. Abra o painel para consultar.",url:"/index.html"};
  try{if(event.data)data={...data,...event.data.json()};}catch(_){}
  const receipt=data.receipt;
  const received=acknowledge(receipt,"received");
  const target={url:"/index.html"};
  try{const url=new URL(data.url||"/index.html",self.location.origin);if(url.origin===self.location.origin)target.url=url.href;}catch(_){}
  const title=String(data.title||"CriptoPro");
  const body=String(data.body||"Abra seu painel.");
  const tag=String(data.tag||"criptopro-"+Date.now());
  let error=null;
  try{
    await self.registration.showNotification(title,{
      body,icon:"/icons/criptopro-192.png",badge:"/icons/criptopro-badge.png",
      tag,timestamp:Date.now(),data:target
    });
  }catch(first){
    // Navegadores com restrição a opções de aparência recebem uma versão mínima.
    try{await self.registration.showNotification(title,{body,tag,data:target});}
    catch(second){error=second?.name||first?.name||"UnknownError";}
  }
  await Promise.allSettled([received,acknowledge(receipt,error?"failed":"displayed",error)]);
}
self.addEventListener("push",event=>event.waitUntil(showPush(event)));
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  let url="/index.html";
  try{const target=new URL(event.notification.data?.url||url,self.location.origin);if(target.origin===self.location.origin)url=target.href;}catch(_){}
  event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(async list=>{
    for(const client of list){if("focus" in client){await client.navigate(url);return client.focus();}}
    return clients.openWindow(url);
  }));
});
