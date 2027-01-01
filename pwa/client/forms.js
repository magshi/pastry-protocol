function toggleForm(dialog,f){
  if(busy||needsReview(f.dataset.action))return;
  f.querySelector(".status").textContent="";
  f.dataset.openedDay=clockDay();
  dialog.showModal();
  f.querySelector("input,textarea").focus();
 }
function bind(btn,f,title){
 const dialog=element("dialog",undefined,"sheet");
 const cancel=element("button","Cancel","cancel");
 cancel.type="button";
 dialog.setAttribute("aria-label",title);
 f.before(dialog);
 dialog.append(element("h2",title),f,cancel);
 btn.setAttribute("aria-haspopup","dialog");
 btn.onclick=()=>toggleForm(dialog,f);
 cancel.onclick=()=>dialog.close();
 dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault()});
 dialog.addEventListener("close",()=>{
  if(f.dataset.action!=="remarks")f.reset();
 });
}
for(const [i,k] of ["am","pm"].entries()){
 const box=document.querySelector("."+k);
 const pair=element("div",undefined,"pair");
 box.querySelector(".cycleheader").after(pair);
 box.querySelectorAll("form").forEach((f,j)=>{
   const label=j?"Insulin":"Pre-shot";
   const title=(i?"Evening":"Morning")+" "+label.toLowerCase();
   const btn=element("button"),out=element("span");
   btn.append(element("small",label),element("span","+ Add","addValue"));
   btn.setAttribute("aria-label","Add "+title);
   btn.id=k+j;out.id=k+j+"value";out.hidden=true;
   pair.append(btn,out);bind(btn,f,title);
 })
}
for(const [action,id,title] of [["mid_cycle","openmid","Mid-cycle glucose"],["remarks","opennote","Add a remark"]]){
 const form=document.querySelector('[data-action="'+action+'"]');
 bind($(id),form,title);
 if(action==="remarks")form.closest("dialog").classList.add("remarks");
}
$("retry").addEventListener("click",refresh);
const sheetLink=document.querySelector(".sheet-link");
if(sheetLink)for(const id of ["sheetSlot","checkLink"])$(id).append(sheetLink.cloneNode(true));
$("checkSave").onclick=refresh;
$("reviewed").onclick=acknowledgeWarnings;
for(const btn of document.querySelectorAll("#topics button")){
 btn.onclick=()=>{
  const input=$("remark");
  const next=input.value+(input.value.trim()?String.fromCharCode(10):"")+btn.textContent+": ";
  if(next.length<=input.maxLength)input.value=next;
  input.focus();
 };
}
function confirmDose(cycle,value){return new Promise(resolve=>{const d=$("confirm");$("confirmText").textContent="Record "+value+" units of "+cycle+" insulin, given now?";d.returnValue="cancel";d.addEventListener("close",()=>resolve(d.returnValue==="confirm"),{once:true});d.showModal()})}
function confirmMid(message){return new Promise(resolve=>{const d=$("midConfirm");$("midConfirmText").textContent=message;d.returnValue="cancel";d.addEventListener("close",()=>resolve(d.returnValue==="confirm"),{once:true});d.showModal()})}
$("midCancel").addEventListener("click",()=>$("midConfirm").close("cancel"));
$("midSave").addEventListener("click",()=>$("midConfirm").close("confirm"));
document.querySelectorAll(".entry").forEach(form=>form.addEventListener("submit",async e=>{
 e.preventDefault();if(busy)return;
 const action=form.dataset.action,input=form.querySelector("input,textarea"),status=form.querySelector(".status"),raw=input.value.trim(),insulin=action.endsWith("insulin"),remark=action==="remarks",mid=action==="mid_cycle",value=remark?raw:Number(raw),cycle=action.startsWith("am")?"morning":"evening";
 if(needsReview(action))return;
 const entryDay=clockDay();
 if(!mid&&form.dataset.openedDay!==entryDay){
  setStatus(status,"The date changed. Close and reopen this form to log for today.",false);
  return;
 }
 if(remark){if(!raw||raw.length>2000){setStatus(status,"Enter a remark of 1–2,000 characters.",false);return}}
 else if(!(insulin?/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/:/^[0-9]+$/).test(raw)||!Number.isFinite(value)||value<=0||(!insulin&&!Number.isSafeInteger(value))){setStatus(status,"Enter a valid positive "+(insulin?"dose.":"whole-number glucose reading."),false);return}
 $("receipt").textContent="";setBusy(true);input.disabled=true;
 try{
  if(insulin&&!(await confirmDose(cycle,value)))return;
  if(!mid&&clockDay()!==entryDay){setStatus(status,"The date changed. Review the entry and try again.",false);return}
  let r;
  const save=extra=>submitOnce(action,value,extra,entryDay);
  if(mid){
   setStatus(status,"Finding the right cycle…",true);
   let preview;
   try{preview=await request(action,value,config,{stage:"preview"})}
   catch{setStatus(status,"Couldn’t load the preview. No reading was submitted.",false);return}
   if(!preview.success){setStatus(status,preview.message,false);return}
   if(typeof preview.measured_at!=="string"||typeof preview.confirmation!=="string"){setStatus(status,"The script did not return a valid preview. Nothing was committed.",false);return}
   if(!(await confirmMid(preview.message))){setStatus(status,"Canceled. No reading saved.",true);return}
   setStatus(status,"Saving…",true);
   resetHistoryReads();clearWeek();invalidate();r=await save({stage:"commit",measured_at:preview.measured_at,confirmation:preview.confirmation});
  }else{resetHistoryReads();clearWeek();setStatus(status,"Saving…",true);if(remark){
    if(!pendingRemark||pendingRemark.value!==value||pendingRemark.day!==entryDay)pendingRemark={value,day:entryDay,id:crypto.randomUUID()};
    r=await save({request_id:pendingRemark.id,expected_date:entryDay});
    if(!r||r.success)pendingRemark=null;
   }else {
    if(insulin)resetTiming();
    invalidate();r=await save({expected_date:entryDay})
   }}
  if(!r){
   form.closest("dialog").close();
   needsReview(action);
   await refreshInside();
   return;
  }
  if(remark&&!r.success&&/^Unknown action/i.test(r.message)){setStatus(status,"Update Apps Script to enable remarks.",false);return}
  setStatus(status,r.success||r.already_recorded||r.message.startsWith("Not saved")?r.message:"Not saved. "+r.message,r.success);
  if(r.success||(!remark&&r.already_recorded)){
   setStatus($("receipt"),r.message,r.success);
   input.value="";
   form.closest("dialog").close();
   if(!remark)await refreshInside();
   else {
    resetHistoryReads();
    if($("week").open)loadWeek();
    if($("journal").open)loadJournal();
   }
  }
 }catch(e){setStatus(status,e.message,false)}
 finally{input.disabled=false;setBusy(false);if($("week").open&&!$("weekState").textContent&&!$("weekData").childElementCount)loadWeek()}
}));
