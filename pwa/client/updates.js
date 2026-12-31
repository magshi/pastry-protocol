// Compare the running client to a tiny same-origin, uncached release marker.
// A suspended Home Screen window may resume without a navigation.
let updateCheck=null,availableBuild="",reloading=false;
const updateGuard="croissant.reload.v1";
function updateStatus(message){
 $("buildStatus").textContent=message;
}
function offerUpdate(manual=false){
 if(!availableBuild||reloading||document.hidden||!navigator.onLine)return;
 const unsafe=busy||unresolved.size||document.querySelector("dialog[open]:not(#setup)")||
  document.querySelector(".entry textarea")?.value;
 if(unsafe||(!manual&&($("setup").open||$("receipt").textContent||$("week").open||$("journal").open))){
  updateStatus(unsafe?"Update available. Finish any entry and check pending saves before updating.":"Update available. Reload when you’re ready.");
  $("updateBtn").textContent="Update app";
  return;
 }
 // At most one automatic navigation to a release in this window, even
 // if a network intermediary serves an older document during rollout.
 try{
  if(!manual&&sessionStorage.getItem(updateGuard)===availableBuild){
   updateStatus("Update available. Tap Update app to retry.");
   $("updateBtn").textContent="Update app";
   return;
  }
  sessionStorage.setItem(updateGuard,availableBuild);
 }catch{
  if(!manual){
   updateStatus("Update available. Tap Update app.");
   $("updateBtn").textContent="Update app";
   return;
  }
 }
 reloading=true;
 location.replace("/?build="+availableBuild);
}
async function checkBuild(manual=false){
 if(document.hidden||reloading)return;
 if(manual)updateStatus("Checking for updates…");
 if(!updateCheck){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),5000);
  updateCheck=fetch("/version.json",{cache:"no-store",redirect:"error",signal:controller.signal})
   .then(async response=>{
    if(!response.ok)throw Error();
    const {build}=await response.json();
    if(typeof build!=="string"||!/^[a-f0-9]{16}$/.test(build))throw Error();
    return build;
   }).finally(()=>{clearTimeout(timer);updateCheck=null});
 }
 try{
  const build=await updateCheck;
  availableBuild=build===appBuild?"":build;
  $("updateNotice").hidden=!availableBuild;
  if(availableBuild)offerUpdate(manual);
  else{
   $("updateBtn").textContent="Check for updates";
   updateStatus("Up to date · "+appBuild.slice(0,8));
   try{sessionStorage.removeItem(updateGuard)}catch{}
  }
 }catch{
  availableBuild="";
  $("updateNotice").hidden=true;
  $("updateBtn").textContent="Check for updates";
  updateStatus("Couldn’t check for updates. Try again when connected.");
 }
}
