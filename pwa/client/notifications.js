// One private receiver. Loading settings never prompts for system permissions.
;(()=>{
 const panel=$("alerts"), allow=$("alert-allow"), group=$("alertTypes");
 const defaults={before:30,mark:true,late:30,mid:0,vial:28};
 const fields=Object.keys(defaults);
 let manager,sub,state,working=false,dirty=false;
 function show(message){
   $("alertStatus").textContent=message;
   panel.scrollTop=0;
 }
 function paint(){
   const blocked=working||!state;
   allow.disabled=blocked;
   group.disabled=blocked||!allow.checked;
   for(const name of fields){
     const timing=$("time-"+name);
     if(timing)timing.disabled=!$("alert-"+name).checked;
   }
   $("alertClose").disabled=working;
   $("alertStop").hidden=!state?.other;
   $("alertStop").disabled=blocked;
   $("alertSave").disabled=blocked||!dirty;
   $("alertTest").disabled=blocked||dirty||!state?.enabled;
 }
 function populate(){
   allow.checked=!!state?.enabled;
   for(const name of fields){
     const value=(state?.settings||defaults)[name];
     $("alert-"+name).checked=!!value;
     const timing=$("time-"+name);
     if(timing)timing.value=String(value||defaults[name]||6);
   }
   dirty=false;
   paint();
 }
 async function call(operation,extra={}){
   const result=await request("notifications",undefined,config,{operation,receiver:sub?.endpoint||"",...extra});
   if(!result.success)throw Error(result.message==="Unknown action."?
     "Update Apps Script and run installReminderClock to set up reminders.":result.message);
   return result;
 }
 async function run(task){
   if(working)return;
   working=true;
   paint();
   try{await task()}catch(e){show(e.name==="NotAllowedError"?"Allow notifications in device settings, then reopen Notifications.":e.message||"Reopen Notifications to verify your settings.")}
   finally{working=false;paint()}
 }
 $("alertOpen").onclick=()=>run(async()=>{
   state=null;
   sub=null;
   populate();
   panel.showModal();
   show("Checking notification settings…");
   if(navigator.standalone===false&&!matchMedia("(display-mode: standalone)").matches)
     return show("Add Croissant to your Home Screen in Safari, then open it from there.");
   if(!("Notification" in window)||!("serviceWorker" in navigator)||!("PushManager" in window))
     return show("Web Push is unavailable here. On iPhone, open Croissant from the Home Screen.");
   let timer;
   try{
     const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>{
       timer=setTimeout(()=>reject(Error("Reopen Croissant to finish loading notifications.")),8000);
     })]);
     manager=registration.pushManager;
   }finally{clearTimeout(timer)}
   sub=await manager.getSubscription();
   state=await call("status");
   populate();
   show(Notification.permission==="denied"?"Notifications are blocked in device settings.":
     state.other?"Another device receives reminders. Only one device can be connected.":
     state.delivery==="failed"?"The last delivery failed. Check permission and send a test.":"");
 });
 panel.onchange=()=>{dirty=true;paint()};
 panel.oncancel=e=>{if(working||(dirty&&!window.confirm("Discard unsaved reminder changes?")))e.preventDefault()};
 $("alertClose").onclick=()=>{if(!dirty||window.confirm("Discard unsaved reminder changes?"))panel.close()};
 $("alertStop").onclick=()=>run(async()=>{
   if(!window.confirm("Stop reminders on the other device?"))return;
   const result=await call("disable",{allDevices:true});
   state.other=false;
   populate();
   show(result.message);
 });
 $("alertSave").onclick=()=>run(async()=>{
   if(!allow.checked){
     if(state.enabled)await call("disable");
     state.enabled=false;
     state.settings=null;
     populate();
     show("Reminders are off on this device.");
     if(sub){await sub.unsubscribe();sub=null}
     return;
   }
   const settings={};
   for(const name of fields){
     const on=$("alert-"+name).checked;
     settings[name]=name==="mark"?on:on?Number($("time-"+name).value):0;
   }
   if(!Object.values(settings).some(Boolean))return show("Choose a reminder or turn off notifications.");
   if(state.other&&!window.confirm("Move reminders here and stop sending them to the other device?"))return;
   // Request permission directly from the Save tap, before any network call.
   if(Notification.permission!=="granted"&&await Notification.requestPermission()!=="granted")
     return show("Permission was not granted. Check notification access in device settings.");
   show("Saving reminders…");
   const key=Uint8Array.from(atob(state.publicKey.replaceAll("-","+").replaceAll("_","/")+"="),c=>c.charCodeAt(0));
   const previous=sub?.options?.applicationServerKey;
   if(previous&&String(new Uint8Array(previous))!==String(key)){await sub.unsubscribe();sub=null}
   if(!sub)sub=await manager.subscribe({userVisibleOnly:true,applicationServerKey:key});
   const result=await call("enable",{subscription:sub.toJSON(),settings,publicKey:state.publicKey,replace:state.other});
   state={...state,enabled:true,other:false,settings};
   populate();
   show(result.message);
 });
 $("alertTest").onclick=()=>run(async()=>{
   show("Sending test…");
   show((await call("test")).message);
 });
})();
navigator.serviceWorker?.addEventListener("message",event=>{
 if(event.data==="check-care-log"&&config&&!busy&&!document.querySelector("dialog[open]"))refresh();
});
