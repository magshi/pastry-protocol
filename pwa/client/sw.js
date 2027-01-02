self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));self.addEventListener("fetch",e=>{if(e.request.mode==="navigate"){e.respondWith(fetch(e.request,{cache:"no-store"}).catch(()=>new Response("<!doctype html><meta name=viewport content='width=device-width, initial-scale=1'><title>Offline</title><h1>You're offline</h1><p>No entries can be saved offline. Reopen Croissant when connected.</p>",{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}})))}})
self.addEventListener("push",event=>{
 let data;
 try{data=event.data.json()}catch{}
 const fresh=data?.expires>Date.now()&&typeof data.body==="string";
 event.waitUntil(self.registration.showNotification("Croissant",{
   body:fresh?data.body:"Open Croissant to check the latest log.",
   tag:"care-"+(fresh?data.kind:"log"),icon:"/croissant-twilight-192.png"
 }));
});
self.addEventListener("notificationclick",event=>{
 event.notification.close();
 event.waitUntil((async()=>{
   const windows=await self.clients.matchAll({type:"window"});
   const client=windows.find(w=>new URL(w.url).origin===self.location.origin);
   if(!client)return self.clients.openWindow("/");
   await client.focus();
   client.postMessage("check-care-log");
 })());
});
