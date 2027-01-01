const options=document.querySelectorAll("#range button");
options.forEach((btn,index)=>btn.onclick=()=>{
 period=[7,14,30][index];
 options.forEach(x=>x.setAttribute("aria-pressed",String(x===btn)));
 loadWeek();
});
$("week").addEventListener("toggle",loadWeek);
$("settingsBtn").addEventListener("click",()=>{
 $("setup").showModal();
});
$("journal").addEventListener("toggle",loadJournal);
$("clearSaved").onclick=()=>{invalidate();$("setupStatus").textContent="Saved dashboard cleared. The next successful refresh will save a new copy."};
$("done").onclick=()=>$("setup").close();
$("syncBtn").addEventListener("click",()=>config?refresh():restore());
$("refresh").addEventListener("click",refresh);
$("diagBuild").textContent=appBuild.slice(0,8);
$("buildStatus").textContent="Build "+appBuild.slice(0,8);
$("updateBtn").onclick=()=>checkBuild(true);
$("updateNotice").onclick=()=>$("setup").showModal();
document.addEventListener("visibilitychange",()=>{
 resetTiming();
 visibilityChanged();
 if(!document.hidden)checkBuild();
});
window.addEventListener("pageshow",event=>{if(event.persisted){resetTiming();checkBuild();updateClock(true)}});
window.addEventListener("online",()=>{checkBuild();updateClock(true)});
setInterval(()=>{if(!document.hidden)checkBuild()},300000);
checkBuild();
restore();
window.addEventListener("offline",resetTiming);
setInterval(()=>{updateClock();tickTiming()},30000);
if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"}).catch(()=>{});
