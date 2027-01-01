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
 resetTiming();
 $("vial").hidden=true;
 try{await updateDashboard()}catch{
  resetTiming();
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
 if(today&&r.insulin?.success&&$("recovery").hidden){
  shotSnapshot={row:r,checked:start};
  paintTiming();
 }
 const complete=!!(today&&g.success&&i.success);
 diagnostics(complete?"Verified":today?"Partial":"Unverified",today?r:null);
 $("retryActions").hidden=complete;
 $("setupStatus").textContent=complete?"Connected":([r,g,i].find(x=>x.unreachable)?.message||(!r.success?r.message:"Some entries couldn’t be verified. Check the sheet."));
 if(complete)$("lastSync").textContent="Last successful sync · "+new Date().toLocaleString("en-US",{timeZone:"America/Los_Angeles",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" PT";
 notice.textContent=!today?(fresh&&old?"Saved view · Last updated "+stamp+" PT. ":"")+"Couldn’t verify today’s entries. Check the sheet before logging.":!g.success||!i.success?"Some records couldn’t be verified. Check the sheet.":"";
}

// Only the insulin summary from the same verified dashboard read can
// establish the last event. Never use a cache or a skip's previous shot.
let shotSnapshot=null;
function shotTiming(row,now){
 const summary=row?.insulin;
 if(!row?.success||!summary?.success||typeof summary.message!=="string")return null;
 const {pacific,shotInstant}=journalClock(now);
 if(pacific(now).date!==row.date)return null;
 const cycles=row.cycles;
 if(!["pm","am"].every(k=>typeof cycles?.[k]?.dose==="string"&&typeof cycles[k].time==="string"))return null;
 const key=["pm","am"].find(k=>cycles[k].dose.trim()||cycles[k].time.trim());
 const skip=summary.message.match(/^Latest insulin entry: (morning|evening) cycle (today|yesterday) was skipped\.(?: |$)/);
 if(skip){
  const period=skip[1]==="morning"?"am":"pm";
  if(skip[2]==="today"){
   if(key!==period||cycles[key].time.trim()||!/^(skip|0+(?:\.0+)?)$/i.test(cycles[key].dose.trim()))return null;
  }else if(key)return null;
  return {skip:(period==="am"?"Morning":"Evening")+" shot skipped · "+skip[2]};
 }
 const shot=summary.message.match(/^Last recorded insulin was (\d*\.?\d+) units at (\d{1,2}:\d{2}(?::\d{2})? ([AP]M)) (today|yesterday)\.$/i);
 if(!shot||!(Number(shot[1])>0&&Number.isFinite(Number(shot[1]))))return null;
 const minute=clockMinutes(shot[2]),period=shot[3].toUpperCase();
 if(minute===null)return null;
 let date=row.date;
 if(shot[4].toLowerCase()==="today"){
  if(key!==period.toLowerCase()||clockMinutes(cycles[key].time.trim())!==minute||
     Number(cycles[key].dose)!==Number(shot[1]))return null;
 }else{
  if(key)return null;
  date=new Date(Date.parse(date+"T00:00:00Z")-86400000).toISOString().slice(0,10);
 }
 const at=shotInstant(date,minute);
 if(at===null)return null;
 const elapsed=Math.floor((now-at)/60000);
 if(elapsed>=1440)return null;
 const duration=m=>(m>=60?Math.floor(m/60)+"h ":"")+m%60+"m";
 const cycle=period+" +"+(elapsed%30===0?elapsed/60:duration(elapsed));
 const remaining=720-elapsed;
 const target=clockLabel(pacific(at+720*60000).at);
 return {cycle,value:remaining===0?target:duration(Math.abs(remaining)),
  label:remaining>0?"Until "+target+" shot":remaining===0?"12h mark":"Past 12h · "+target};
}
function paintTiming(now=Date.now()){
 const box=$("shotTiming");
 box.hidden=true;
 if(!shotSnapshot||!$("recovery").hidden)return;
 const timing=shotTiming(shotSnapshot.row,now);
 if(!timing)return;
 $("skipTiming").hidden=!timing.skip;
 $("shotPair").hidden=!!timing.skip;
 $("skipTiming").textContent=timing.skip||"";
 $("cycleAge").textContent=timing.cycle||"";
 $("shotInterval").textContent=timing.value||"";
 $("intervalLabel").textContent=timing.label||"";
 box.hidden=false;
}
function resetTiming(){
 shotSnapshot=null;
 $("shotTiming").hidden=true;
}
function tickTiming(){
 if(!shotSnapshot||document.hidden)return;
 const now=Date.now();
 if(!navigator.onLine||now<shotSnapshot.checked){resetTiming();return}
 // Recheck external edits (including Siri) while Today stays open.
 if(now-shotSnapshot.checked>=300000){
  $("shotTiming").hidden=true;
  if(!busy&&config&&!$("week").open&&!$("journal").open&&!document.querySelector("dialog[open]"))refresh();
  return;
 }
 paintTiming(now);
}
