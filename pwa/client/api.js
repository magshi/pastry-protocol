let refreshPending=false;
function setBusy(on){
 if(!on && refreshPending){
   refreshPending=false;
   if(!document.hidden && config)queueMicrotask(refresh);
 }
 busy=on;document.body?.classList.toggle("syncing",on);document.querySelectorAll("button").forEach(b=>{if(b.id!=="settingsBtn"&&b.id!=="done"&&!b.closest("#confirm,#midConfirm"))b.disabled=on})}
async function request(action,value,cfg=config,extra={},deadline=Infinity){
 if(!cfg)throw Error("Sheet connection unavailable.");
 if(!navigator.onLine)throw Error("Offline. Nothing was sent.");
 const reading=["connection_status","today","last_glucose","last_insulin","care_week"].includes(action);
 const controller=new AbortController();
 const remaining=Math.min(reading?12000:45000,deadline-Date.now());
 const timeout=reading?"The connection timed out. Try refreshing.":"Timed out. The result is unknown. Verify before retrying.";
 if(remaining<=0)throw Error(timeout);
 let timer;
 const limit=new Promise((_,reject)=>{
  timer=setTimeout(()=>{reject(Error(timeout));controller.abort()},remaining);
 });
 try{return await Promise.race([limit,send()])}finally{clearTimeout(timer)}
 async function send(){
 try{
  const response=await fetch("/api/log",{
   method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
   signal:controller.signal,
   body:JSON.stringify({...(action==="connection_status"?{}:{scope}),action,...(value===undefined?{}:{value}),...extra})
  });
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
