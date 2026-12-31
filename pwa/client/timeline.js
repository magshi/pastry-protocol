// The dashboard supplies today's verified pre-shot times. History adds
// remarks and yesterday's PM cycle only while the journal is expanded.
let journalData=null, journalRevision=0;
function clearJournal(){
 journalRevision++;
 journalData=null;
 $("timeline").textContent="";
}
function clockMinutes(text){
 const m=/^(0?[1-9]|1[0-2]):([0-5]\d)(?::[0-5]\d)? (AM|PM)$/i.exec(text);
 return m ? (+m[1]%12+(m[3].toUpperCase()==="PM"?12:0))*60 + +m[2] : null;
}
function clockLabel(t){
 return (Math.floor(t/60)%12||12)+":"+String(t%60).padStart(2,"0")+(t<720?" AM":" PM");
}
function journalClock(now){
 const zone=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",hourCycle:"h23",
   year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
 function pacific(ms){
  const p=Object.fromEntries(zone.formatToParts(ms).map(x=>[x.type,x.value]));
  return {date:p.year+"-"+p.month+"-"+p.day,at:Number(p.hour)*60+Number(p.minute)};
 }
 // Round-trip both Pacific offsets. Never pick a nonexistent or ambiguous shot.
 function shotInstant(date,minute){
  const base=Date.parse(date+"T00:00:00Z")+minute*60000;
  const possible=[7,8].map(h=>base+h*3600000).filter(ms=>{
   const local=pacific(ms);
   return local.date===date&&local.at===minute;
  });
  return possible.length===1&&possible[0]<=now?possible[0]:null;
 }
 return {pacific,shotInstant};
}
function timelineRows(data,history,now=Date.now()){
 const rows=[],day=data.date;
 const add=(at,label,value,estimated=false)=>rows.push({at,label,value,estimated});
 const {pacific,shotInstant}=journalClock(now);
 const latest=data.glucose?.success && /^Last glucose reading was (\d+) at (AM|PM) plus (\d+), logged at (\d{1,2})(?::(\d\d))? (AM|PM) today\./.exec(data.glucose.message);
 function cycle(c,key,date){
  const current=date===day,am=key==="am",name=am?"Morning":"Evening";
  const dose=c.dose.trim(),time=c.time.trim(),t=clockMinutes(time);
  const valid=t!==null&&(t<720)===am&&/^\d+(?:\.\d+)?$/.test(dose)&&Number(dose)>0;
  const base=valid?shotInstant(date,t):null;
  const reading=v=>/^\d+$/.test(v)&&+v>0?v+" mg/dL":"Check sheet";
  if(current){
   if(c.glucose)add(clockMinutes(c.glucoseTime),name+" pre-shot",reading(c.glucose));
   if(dose||time){
    const skipped=!time&&/^(skip|0)$/i.test(dose);
    add(valid?t:null,valid?"Insulin":name+" insulin",valid?dose+(+dose===1?" unit":" units"):skipped?"Skipped":"Check sheet");
   }
  }
  c.readings.forEach((v,i)=>{
   if(!v)return;
   const hour=i+1,label="Mid-cycle · "+key.toUpperCase()+" +"+hour;
   const ms=base===null?null:base+hour*3600000;
   const approx=ms===null?null:pacific(ms);
   const sheetDay=history?.days.find(d=>d.date===date);
   const stamp=sheetDay?.logged?.[key]?.[hour];
   if(stamp){
    const local=pacific(stamp);
    if(local.date===day)add(local.at,label,reading(v));
    return;
   }
   // A summary may refer to a repeat with the same value as the first test.
   const exact=!sheetDay?.extra&&latest&&latest[1]===v&&latest[2]===key.toUpperCase()&&+latest[3]===hour
    ?clockMinutes(latest[4]+":"+(latest[5]||"00")+" "+latest[6]):null;
   // A rounded +hour can straddle midnight. Only match a logged summary
   // when it falls within the same shot window.
   const logged=exact===null?null:shotInstant(day,exact);
   if(logged!==null&&ms!==null&&Math.abs(logged-ms)<=31*60000){
    add(exact,label,reading(v));
   }else if(approx?.date===day&&ms<=now)add(approx.at,label,reading(v),true);
   else if(current)add(null,label,reading(v));
  });
 }
 for(const key of ["am","pm"])cycle(data.cycles[key],key,day);
 const prior=history?.days[1];
 if(prior?.cycles)cycle(prior.cycles.pm,"pm",prior.date);
 for(const d of history?.days.slice(0,2)||[]){
  for(const r of d.extra||[]){
   const local=pacific(r.at);
   if(local.date===day)add(local.at,"Mid-cycle · "+r.key.toUpperCase()+" +"+r.hour, r.value+" mg/dL");
  }
 }
 let note;
 for(const line of (history?.remarks||"").split(/\r?\n/)){
  const m=/^((?:0?[1-9]|1[0-2]):[0-5]\d [AP]M):\s*(.*)$/i.exec(line);
  if(m||!note){
   if(!line.trim())continue;
   note={at:m?clockMinutes(m[1]):null,label:"Remark",value:m?m[2]:line};
   rows.push(note);
  }else note.value+="\n"+line;
 }
 return rows.sort((a,b)=>(a.at??1440)-(b.at??1440));
}
function drawJournal(data,history){
 const box=$("timeline"),rows=timelineRows(data,history);
 box.replaceChildren();
 for(const timed of [true,false]){
  const list=element("ol",undefined,"events");
  for(const event of rows){
   if((event.at!==null)!==timed)continue;
   const item=element("li",undefined,event.estimated?"estimated":"");
   const clock=element("span",timed?clockLabel(event.at):"","eventTime");
   if(event.estimated)clock.append(element("small","Estimated"));
   const body=element("div");
   body.append(element("span",event.label,"eventLabel"),element(event.label==="Remark"?"em":"span",event.value,"eventValue"));
   item.append(clock,body);
   list.append(item);
  }
  if(!list.childElementCount)continue;
  if(!timed)box.append(element("h3","Time unavailable"));
  box.append(list);
 }
 if(!rows.length&&history)box.textContent="No entries recorded today.";
}
async function loadJournal(){
 const revision=++journalRevision,data=journalData;
 $("timeline").textContent="";
 if(!data||!$("journal").open||document.hidden)return;
 const current=()=>revision===journalRevision&&data.date===clockDay()&&!document.hidden&&$("journal").open;
 if(!current())return;
 const status=$("today");
 try{
  drawJournal(data);
  status.textContent="Checking repeat readings, remarks and overnight entries…";
  const r=await readHistory(7,true);
  if(!current())return;
  if(!r.success||r.date!==data.date||!r.days[0]?.cycles)throw Error();
  if(["am","pm"].some(k=>["dose","glucose","time","readings"].some(field=>
    JSON.stringify(r.days[0].cycles[k][field])!==JSON.stringify(data.cycles[k][field])))){
   $("timeline").textContent="";
   status.textContent="The sheet changed. Refresh to see today’s entries.";
   return;
  }
  drawJournal(data,r);
  status.textContent=r.days[1]?.missing?"Yesterday’s evening cycle unavailable.":"";
 }catch{
  if(current())status.textContent="Timeline incomplete. Refresh or check the sheet.";
 }
}
