// Keep "Now" live until save. Explicit times use the sheet zone even when travelling.
function pacificInput(ms){
 const {date,at}=journalClock(ms).pacific(ms);
 return date+"T"+String(Math.floor(at/60)).padStart(2,"0")+":"+String(at%60).padStart(2,"0");
}
function earlierEntry(action,local,now=Date.now()){
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local))throw Error("Choose a date and time.");
 const [date,time]=local.split("T");
 const [h,m]=time.split(":").map(Number);
 const at=journalClock(now).shotInstant(date,h*60+m);
 if(at===null||pacificInput(at)!==local)throw Error("Choose a past Pacific time outside the daylight saving gap or repeated hour.");
 if((action.startsWith("am_")&&h>=12)||(action.startsWith("pm_")&&h<12))
   throw Error("Choose the "+(h<12?"morning":"evening")+" form for that time.");
 const occurred_at=new Date(at).toISOString();
 return {entry:action,event_date:date,occurred_at,...(action.endsWith("_insulin")?{confirmed_at:occurred_at}:{})};
}
function addEntryTime(form){
 const action=form.dataset.action;
 const name=action==="remarks"?"Occurred at":action.endsWith("insulin")?"Given at":"Measured at";
 const container=element("div",undefined,"entryTime");
 const button=element("button",name+" · Now  ›");
 button.type="button";
 const picker=element("input");
 picker.type="datetime-local";
 picker.setAttribute("aria-label",name+" (Pacific time)");
 picker.hidden=true;
 const reset=element("button","Use now");
 reset.type="button";
 reset.hidden=true;
 const label=element("span",name+" · Pacific time","small");
 label.hidden=true;
 container.append(button,label,picker,reset);
 form.querySelector('[type="submit"]').before(container);
 const edit=required=>{
   form.dataset.earlier="yes";
   button.hidden=true;
   picker.hidden=label.hidden=false;
   reset.hidden=required;
   picker.required=true;
   picker.max=pacificInput(Date.now());
   picker.value=required?"":picker.max;
 };
 const clear=()=>{
   delete form.dataset.earlier;
   button.hidden=false;
   picker.hidden=reset.hidden=label.hidden=true;
   picker.required=false;
   picker.value="";
 };
 button.onclick=()=>{edit(false);picker.focus()};
 reset.onclick=clear;
 form.prepareTime=required=>required?edit(true):clear();
}
function bindEarlierEntries(){
 const menu=$("earlierMenu");
 $("earlierOpen").onclick=()=>menu.showModal();
 $("earlierCancel").onclick=()=>menu.close();
 for(const action of Object.keys(kinds)){
   const button=element("button",kinds[action]);
   button.type="button";
   button.onclick=()=>{
     const form=document.querySelector('[data-action="'+action+'"]');
     menu.close();
     toggleForm(form.closest("dialog"),form,true);
   };
   $("earlierChoices").append(button);
 }
}
