function compact(id,msg){
 const bg=id==="lastGlucose";
 const m=bg?msg.match(/^(?:Last glucose reading was ([0-9]+) at |Her latest recorded glucose by estimated cycle order was ([0-9]+), )(.+)$/i):
 msg.match(/^(?:Croissant['’]s )?last (?:recorded )?insulin was ([0-9.]+) units at (.+)$/i);
 if(!m)return null;
 const number=bg?m[1]||m[2]:m[1];
 if(!(Number(number)>0&&Number.isFinite(Number(number))))return null;
 const raw=bg?m[3]:m[2];
 const clock=raw.match(/(?:^|logged at )([0-9]{1,2}:[0-9]{2} [AP]M) today[.]$/i);
 const detail=raw.replace(/Morning pre-shot/i,"AM pre-shot").replace(/Evening pre-shot/i,"PM pre-shot")
  .replace(" plus "," +").replace(/ today, logged at /,", logged at ").replace(", logged at "," · ")
  .replace(", around "," · ~").replace(/ today[.]$/,"").replace(/[.]$/,"");
 return {number:String(Number(number)),detail,clock:clock?.[1]};
}
function ageText(clock,now){
 const m=clock.match(/^([0-9]{1,2}):([0-9]{2}) (AM|PM)$/);
 if(!m||+m[1]<1||+m[1]>12||+m[2]>59)return "";
 const pac=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",hourCycle:"h23",hour:"2-digit",minute:"2-digit",timeZoneName:"shortOffset"});
 const parts=t=>Object.fromEntries(pac.formatToParts(t).map(x=>[x.type,x.value]));
 const p=parts(now),minutes=(Number(m[1])%12+(m[3]==="PM"?12:0))*60+Number(m[2]);
 const age=Number(p.hour)*60+Number(p.minute)-minutes;
 if(age<0||parts(now-age*60000).timeZoneName!==p.timeZoneName)return "";
 // The repeated hour on a fall-back day has two possible timestamps.
 if(minutes<120&&parts(now-(age-60)*60000).hour===parts(now-age*60000).hour)return "";
 if(minutes<120&&parts(now-(age+60)*60000).hour===parts(now-age*60000).hour)return "";
 return age===0?"Just now":(age>=60?Math.floor(age/60)+"h ":"")+age%60+"m ago";
}
function elapsed(){
 for(const node of document.querySelectorAll(".stats [data-clock]")){
  node.textContent=node.dataset.day===clockDay()?ageText(node.dataset.clock,Date.now()):"";
 }
}
function summary(id,msg){
 const bg=id==="lastGlucose",o=$(bg?"bgStat":"doseStat"),data=compact(id,msg);
 o.textContent="";
 if(!data){o.textContent=msg==="…"?"":msg;return}
 const detail=element("small",bg&&data.clock?data.clock:data.detail);
 o.append(element("strong",data.number),element("em",bg?" mg/dL":" units"),detail);
 if(!bg&&data.clock){
  detail.className="clock";
  const age=element("span",ageText(data.clock,Date.now()),"age");
  age.dataset.clock=data.clock;age.dataset.day=clockDay();detail.append(age);
 }
}
