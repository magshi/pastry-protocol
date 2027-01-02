self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));self.addEventListener("fetch",e=>{if(e.request.mode==="navigate"){e.respondWith(fetch(e.request,{cache:"no-store"}).catch(()=>new Response("<!doctype html><meta name=viewport content='width=device-width, initial-scale=1'><title>Offline</title><h1>You're offline</h1><p>No entries can be saved offline. Reopen Croissant when connected.</p>",{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}})))}})
const reminderTitles=new Map([
 ["before","Upcoming shot"],
 ["mark","12-hour mark"],
 ["late","No shot logged"],
 ["mid","Mid-cycle glucose"],
 ["vial","Vial age"],
 ["test","Test notification"]
]);
self.addEventListener("push",event=>{
 let data;
 try{data=event.data.json()}catch{}
 const fresh=data?.expires>Date.now()&&typeof data.body==="string";
 const title=(fresh&&reminderTitles.get(data.kind))||"Care reminder";
 let body=fresh?data.body:"Open Croissant to check the latest log.";
 // Avoid repeating the title in messages sent by Apps Script 2.4.
 if(fresh&&data.kind==="test")body=body.replace(/^Test notification[.] /,"");
 if(fresh&&data.kind==="mid")body=body.replace(/^Mid-cycle glucose reminder · /,"");
 event.waitUntil(self.registration.showNotification(title,{
   body,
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
