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
document.addEventListener("visibilitychange",visibilityChanged);
restore();
setInterval(()=>updateClock(),30000);
if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js").catch(()=>{});
