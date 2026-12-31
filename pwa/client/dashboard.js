function paint(id,msg){$(id).textContent=msg;summary(id,msg)}
async function refresh(){
 if(busy||!config)return;
 setBusy(true);
 try{await refreshInside()}finally{setBusy(false)}
}
// Only the current network response can verify a layout. Never infer it
// from the year, the saved connection or the cached dashboard.
function diagnostics(state,response){
 const info=response?.diagnostics;
 const verified=state==="Verified"||state==="Partial";
 $("diagHealth").textContent=state;
 $("diagVersion").textContent=info?"v"+info.version:verified?"Not reported":"Unverified";
 $("diagLayout").textContent=info?response.date.slice(0,4)+" · "+(info.layout==="compact"?"Compact":"Full"):"Unverified";
 $("diagTimes").textContent=info?(info.layout==="compact"?"Units cell notes":"Time columns"):"Unverified";
 $("diagHint").textContent=state==="Checking…"?"Reading the sheet…":
  !verified?"Refresh to verify the sheet. Saved data can’t confirm its layout.":
  !info?"Update the existing Apps Script deployment to show its version and layout.":
  state==="Partial"?"Today’s row loaded. Check the sheet for unavailable summaries.":
  "Today’s row and both summaries loaded. This check reads only.";
}
async function refreshInside(){
 $("vial").hidden=true;
 try{await updateDashboard()}catch{
  diagnostics("Unverified");
  clearJournal();
  invalidate();
  showCycles(null,"stale");
  $("today").textContent="Unverified";
  $("setupStatus").textContent="Couldn’t display the dashboard. Try refreshing.";
  $("notice").textContent="Couldn’t verify today’s entries. Check the sheet before logging.";
  $("retryActions").hidden=false;
 }
}
async function updateDashboard(){
 diagnostics("Checking…");
 resetHistoryReads();
 clearJournal();
 clearWeek();
 $("setupStatus").textContent="Checking the sheet…";
 const day=clockDay(), start=Date.now(), old=cached();
 const stamp=old?new Date(old.at).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/Los_Angeles"}):"";
 const notice=$("notice");
 $("retryActions").hidden=true;
 notice.textContent=old?"Last updated "+stamp+" PT · Checking the sheet…":"Checking the sheet…";
 const ids=["lastGlucose","lastInsulin"];
 for(const id of ids)paint(id,old?.[id]||"…");
 showCycles(old?.today||null);
 $("today").textContent="Checking today’s entries…";
 const read=async action=>{try{return await request(action,undefined,true,{},start+12000)}catch(e){return {success:false,unreachable:true,message:e.message||"Could not reach the sheet."}}};
 const r=await read("today");
 // Older scripts and missing annual rows can still supply individual summaries.
 const fallback=r.success||/^Unknown action[.]?$|^No row for |^No tab named /i.test(r.message);
 const g=fallback?(r.glucose||await read("last_glucose")):r;
 const i=fallback?(r.insulin||(g.unreachable?g:await read("last_insulin"))):r;
 const fresh=day===clockDay();
 const today=fresh&&r.success&&r.date===day&&["am","pm"].every(k=>Array.isArray(r.cycles?.[k]?.readings));
 const snapshot={day,scope,at:start};
 if(today){
  snapshot.today={date:r.date,cycles:r.cycles};
  $("vial").textContent=vialLabel(r.vialOpened,day);
  $("vial").hidden=!$("vial").textContent;
  showCycles(snapshot.today,"fresh");
  journalData={...snapshot.today,glucose:g};
  $("today").textContent="";
 }else{
  showCycles(fresh&&old?.today||null,"stale");
  $("today").textContent=r.success?"Check the sheet date and timezone.":r.message;
 }
 for(const [id,result] of [[ids[0],g],[ids[1],i]]){
  paint(id,fresh?(!result.success&&!today&&old?.[id]||result.message):"Refresh required");
  if(fresh&&result.success)snapshot[id]=result.message;
 }
 if(!fresh)invalidate();
 if(scope&&fresh&&(today||g.success||i.success)){
  saveSnapshot(snapshot);
 }
 if($("week").open){
  if(r.success&&!g.unreachable&&!i.unreachable)loadWeek();
  else $("weekState").textContent="History paused. Refresh to try again.";
 }
 if(today&&$("journal").open)loadJournal();
 const complete=!!(today&&g.success&&i.success);
 diagnostics(complete?"Verified":today?"Partial":"Unverified",today?r:null);
 $("retryActions").hidden=complete;
 $("setupStatus").textContent=complete?"Connected":([r,g,i].find(x=>x.unreachable)?.message||(!r.success?r.message:"Some entries couldn’t be verified. Check the sheet."));
 if(complete)$("lastSync").textContent="Last successful sync · "+new Date().toLocaleString("en-US",{timeZone:"America/Los_Angeles",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" PT";
 notice.textContent=!today?(fresh&&old?"Saved view · Last updated "+stamp+" PT. ":"")+"Couldn’t verify today’s entries. Check the sheet before logging.":!g.success||!i.success?"Some records couldn’t be verified. Check the sheet.":"";
}
