// CriptoPro: ativação independente do cache/manifesto para o Web Push.
const CACHE="criptopro-v6";
self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
self.addEventListener("activate",event=>event.waitUntil(
  caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("criptopro-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())
));
self.addEventListener("push",event=>{
  let data={title:"CriptoPro",body:"Novo alerta. Abra o painel para consultar.",url:"/index.html"};
  try{if(event.data)data={...data,...event.data.json()};}catch(_){}
  const options={body:String(data.body||"Abra seu painel."),icon:"/favicon.ico",badge:"/favicon.ico",
    tag:String(data.tag||"criptopro-"+Date.now()),renotify:true,timestamp:Date.now(),
    data:{url:"/index.html"}};
  try{const target=new URL(data.url||"/index.html",self.location.origin);if(target.origin===self.location.origin)options.data.url=target.href;}catch(_){}
  event.waitUntil(self.registration.showNotification(String(data.title||"CriptoPro"),options));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const url=event.notification.data?.url||"/index.html";
  event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(async list=>{
    for(const client of list){if("focus" in client){await client.navigate(url);return client.focus();}}
    return clients.openWindow(url);
  }));
});
// Nunca servir dados autenticados ou páginas operacionais de um cache antigo.
