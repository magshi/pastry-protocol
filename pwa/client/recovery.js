// Record only the entry type and Pacific day, never its value or remark text.
// Mark before sending so an interrupted tab reload can also show the warning.
const kinds={am_preshot:"Morning pre-shot",pm_preshot:"Evening pre-shot",
 am_insulin:"Morning insulin",pm_insulin:"Evening insulin",mid_cycle:"Mid-cycle reading",remarks:"Remark"};
let unresolved=new Map();
function recoveryKey(){return "croissant.pending.v1."+scope}
function restoreWarnings(){
 unresolved=new Map();
 try{
  const saved=JSON.parse(sessionStorage.getItem(recoveryKey()));
  for(const action of Object.keys(kinds)){
   if(/^\d{4}-\d{2}-\d{2}$/.test(saved?.[action]))unresolved.set(action,saved[action]);
  }
 }catch{}
 renderWarnings();
}
function persistWarnings(){
 try{
  if(unresolved.size)sessionStorage.setItem(recoveryKey(),JSON.stringify(Object.fromEntries(unresolved)));
  else sessionStorage.removeItem(recoveryKey());
 }catch{}
}
function renderWarnings(){
 const panel=$("recovery");
 panel.hidden=!unresolved.size;
 $("pendingList").textContent=Array.from(unresolved,([action,day])=>kinds[action]+" · "+day).join("\n");
}
function acknowledgeWarnings(){
 if(busy)return;
 unresolved.clear();
 persistWarnings();
 renderWarnings();
}
function needsReview(action){
 if(!unresolved.has(action))return false;
 $("recovery").scrollIntoView({block:"center"});
 $("pendingList").focus();
 return true;
}
function definitive(action,result){
 if(result.success)return true;
 // A remark ID may have been reserved even if the append failed.
 if(result.already_recorded)return action!=="remarks";
 // Treat unfamiliar failures as ambiguous, even over HTTP 200.
 return /^(?:Not saved|Nothing saved|Sheet busy|Too many requests|Unauthorized request|Unknown action|Invalid |No row for |No tab named |Could not open the spreadsheet|The sheet date changed|Mid-cycle confirmation expired|The reading or target changed|It is |The remarks cell |Duplicate date )/i.test(result.message);
}
async function submitOnce(action,value,extra,day){
 if(unresolved.has(action))return null;
 if(!navigator.onLine)throw Error("Offline. Nothing was sent.");
 unresolved.set(action,day);
 persistWarnings();
 let result;
 try{
  result=await request(extra?.occurred_at?"backdate":action,value,config,extra);
 }catch{
  // A dropped response cannot establish whether Google wrote the entry.
 }
 if(result&&definitive(action,result))unresolved.delete(action);
 persistWarnings();
 renderWarnings();
 return unresolved.has(action)?null:result;
}
