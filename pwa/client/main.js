const options=document.querySelectorAll("#range button");
options.forEach((btn,index)=>btn.onclick=()=>{
 period=index?14:7;
 options.forEach(x=>x.setAttribute("aria-pressed",String(x===btn)));
 loadWeek();
});
$("week").addEventListener("toggle",loadWeek);
document.addEventListener("visibilitychange",()=>{if(document.hidden)clearWeek()});
$("settingsBtn").addEventListener("click",()=>{
 $("setup").showModal();
});
$("journal").addEventListener("toggle",loadJournal);
document.addEventListener("visibilitychange",()=>{if(document.hidden)clearJournal()});
$("clearSaved").onclick=()=>{invalidate();$("setupStatus").textContent="Saved dashboard cleared. The next successful refresh will save a new copy."};
$("done").onclick=()=>$("setup").close();
$("syncBtn").addEventListener("click",()=>config?refresh():restore());
$("refresh").addEventListener("click",refresh);document.addEventListener("visibilitychange",()=>{if(!document.hidden&&config&&!busy)refresh()});restore();setInterval(()=>{syncScene();if(currentDay!==clockDay()&&!busy){currentDay=clockDay();invalidate();$("doseStat").textContent="…";$("bgStat").textContent="…";$("receipt").textContent="";showCycles(null);refresh()}else elapsed();$("date").textContent=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",weekday:"long",month:"long",day:"numeric"}).format(new Date())},30000);
if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js").catch(()=>{});
