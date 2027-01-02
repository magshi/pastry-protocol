let refreshPending=false;
function setBusy(on){
 if(!on && refreshPending){
   refreshPending=false;
   if(!document.hidden && config)queueMicrotask(refresh);
 }else if(!on&&typeof offerUpdate==="function"&&availableBuild){
   queueMicrotask(()=>offerUpdate());
 }
 busy=on;document.body?.classList.toggle("syncing",on);document.querySelectorAll("button").forEach(b=>{if(b.id!=="settingsBtn"&&b.id!=="done"&&!b.closest(".weekChart")&&!b.closest("#confirm,#midConfirm,#alerts"))b.disabled=on})}
async function request(action,value,cfg=config,extra={},deadline=Infinity){
 if(!cfg)throw Error("Sheet connection unavailable.");
 if(!navigator.onLine)throw Error("Offline. Nothing was sent.");
 const reading=["connection_status","today","last_glucose","last_insulin","care_week"].includes(action);
 const controller=new AbortController();
 const remaining=Math.min(reading?12000:45000,deadline-Date.now());
 const timeout=reading?"The connection timed out. Try refreshing.":"Timed out. The result is unknown. Verify before retrying.";
 if(remaining<=0)throw Error(timeout);
 const started=Date.now();
 let timer,serverTiming="",outcome="incomplete";
 const limit=new Promise((_,reject)=>{
  timer=setTimeout(()=>{reject(Error(timeout));controller.abort()},remaining);
 });
 try{
  const data=await Promise.race([limit,send()]);
  outcome=data.success?"":"unsuccessful";
  return data;
 }finally{
  clearTimeout(timer);
  try{reportTiming(action,extra.stage,Date.now()-started,serverTiming,controller.signal.aborted?"timeout":outcome)}catch{}
 }
 async function send(){
 try{
  const response=await fetch("/api/log",{
   method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
   signal:controller.signal,
   body:JSON.stringify({...(action==="connection_status"?{}:{scope}),action,...(value===undefined?{}:{value}),...extra})
  });
  serverTiming=response.headers?.get?.("Server-Timing")||"";
  if(response.redirected||response.status===401)throw Error("Please reopen the app and sign in again.");
  const data=await response.json();
  if(!response.ok||typeof data?.success!=="boolean")throw Error(data?.message||"Could not verify the result.");
  return data;
 }catch(e){
  if(controller.signal.aborted)throw Error(reading?"The connection timed out. Reload to try again.":"Timed out. The result is unknown. Verify before retrying.");
  if(e instanceof SyntaxError)throw Error("Could not verify the response. Reopen the app and sign in again.");
  throw e;
 }
 }
}

// Keep only the latest durations per category in this page. Never store payloads.
function reportTiming(action,stage,total,header,outcome){
 const category=({connection_status:"Connection",today:"Dashboard",care_week:"History",
  last_glucose:"Glucose summary",last_insulin:"Insulin summary"})[action]||
  (stage==="preview"?"Preview":"Save");
 const panel=document.getElementById("timings");
 if(!panel)return;
 const parts=Object.fromEntries([...header.matchAll(/(?:^|,\s*)(connection|google|redirect|body);dur=(\d+)\b/g)].map(m=>[m[1],Number(m[2])]));
 const seconds=ms=>(ms/1000).toFixed(2)+" s";
 const items=[category+" · "+seconds(Math.max(0,total))];
 if(outcome)items.push(outcome);
 if("connection" in parts)items.push("setup "+seconds(parts.connection));
 if("google" in parts)items.push("Google "+seconds(parts.google+(parts.redirect||0)+(parts.body||0)));
 const row=[...panel.children].find(el=>el.dataset.category===category)||document.createElement("p");
 row.dataset.category=category;
 row.className="small";
 row.textContent=items.join(" · ");
 panel.prepend(row);
}
