let weekRevision=0,period=7;
function clearWeek(){
 weekRevision++;
 $("weekData").replaceChildren();
 $("weekState").textContent="";
}
const historyFormats=[false,true].map(full=>new Intl.DateTimeFormat("en-US",{
 timeZone:"UTC",month:"short",day:"numeric",...(full?{weekday:"long"}:{})
}));
function historyDate(iso,full=false){
 return historyFormats[full?1:0].format(new Date(iso+"T12:00:00Z"));
}

// Each column belongs to a sheet date. Do not move late PM readings
// to the next column, interpolate a missing shot or infer a skipped dose.
function historyDays(source,now=Date.now()){
 const {pacific,shotInstant}=journalClock(now);
 let previous=null;
 return source.slice().reverse().map(d=>{
  const day={date:d.date,missing:d.missing,points:[],shots:[],events:[]};
  if(d.missing){previous=null;return day}
  if(d.vialOpened)day.events.push("New vial");
  for(const key of ["am","pm"]){
   const c=d.cycles[key],label=key.toUpperCase(),dose=c.dose.trim(),time=c.time.trim();
   const minutes=clockMinutes(time);
   const valid=minutes!==null&&(minutes<720)===(key==="am")&&/^(?:\d+\.?\d*|\.\d+)$/.test(dose)&&Number.isFinite(+dose)&&+dose>0;
   const start=valid?shotInstant(d.date,minutes):null;
   const state=start!==null?dose:!dose&&!time?"—":!time&&/^(skip|0(?:\.0+)?)$/i.test(dose)?"Skipped":"Check sheet";
   const shot={state,time:start!==null?time:"",label};
   if(start!==null&&previous!==null&&previous!==+dose){
    day.events.push(label+" dose changed");
    shot.changed=true;
   }
   previous=start===null?null:+dose;
   day.shots.push(shot);
   [c.glucose,...c.readings].forEach((value,h)=>{
    if(!value.trim())return;
    const number=Number(value);
    const numeric=/^\d+$/.test(value.trim())&&Number.isSafeInteger(number)&&number>0;
    const at=d.logged?.[key]?.[h];
    const estimate=h&&start!==null?start+h*3600000:null;
    const logged=Number.isSafeInteger(at)&&at>0&&at<=now;
    const stamp=logged?at:estimate;
    let when="Time unknown";
    if(numeric&&stamp!==null&&stamp<=now){
     const local=pacific(stamp);
     when=(logged?"Logged ":"Est. ")+clockLabel(local.at)+(local.date===d.date?"":" · "+historyDate(local.date));
    }
    const fraction=logged&&start!==null&&h ? Math.min(h+.5,Math.max(h-.5,(at-start)/3600000)):h;
    day.points.push({at:logged?at:0,hour:h,key,label:label+(h?" +"+h:" pre-shot"),when,
     value:numeric?number:null,raw:value,slot:((key==="pm"?12:0)+fraction+1)/25});
   });
   for(const r of d.extra||[]){
    if(r.key!==key)continue;
    const local=pacific(r.at);
    day.points.push({at:r.at,hour:r.hour,key,label:label+" +"+r.hour,
     when:"Logged "+clockLabel(local.at)+(local.date===d.date?"":" · "+historyDate(local.date)),
     value:r.value,slot:((key==="pm"?12:0)+r.minutes/60+1)/25});
   }
  }
  day.points.sort((a,b)=>a.key.localeCompare(b.key)||a.hour-b.hour||a.at-b.at);
  return day;
 });
}

function weekChart(source,remarks){
 const days=historyDays(source),n=days.length;
 const wrap=element("div",undefined,"weekChart");
 const legend=element("div",undefined,"chartLegend");
 legend.append(element("span","mg/dL"),element("span","Pre-shot","preKey"),element("span","Mid-cycle","midKey"));
 wrap.append(element("p",historyDate(days[0].date)+" – "+historyDate(days[n-1].date),"small"),legend);
 const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
 const left=35,width=352,step=(width-left)/n;
 const x=(i,slot=.5)=>left+(i+slot)*step;
 svg.setAttribute("viewBox","0 0 356 279");
 svg.setAttribute("aria-label","Glucose in cycle order and insulin by sheet date");
 function draw(tag,attrs,text){
  const node=document.createElementNS(svg.namespaceURI,tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
  if(text!==undefined)node.textContent=text;
  svg.append(node);
  return node;
 }
 const words=(x,y,t,anchor="middle",cls="")=>draw("text",{x,y,"text-anchor":anchor,class:cls},t);
 const focus=draw("rect",{width:step,height:278,y:0,rx:4,class:"selectedColumn"});
 const values=days.flatMap(d=>d.points.map(p=>p.value).filter(Boolean));
 const high=Math.max(100,...values),low=Math.min(...values,high-100);
 const tick=Math.max(25,Math.ceil((high-low)/125)*25);
 const bottom=Math.max(0,Math.floor(low/tick)*tick);
 const top=Math.ceil(high/tick)*tick;
 const y=v=>163-150*(v-bottom)/(top-bottom);
 if(!values.length)words(176,90,"No numeric readings in this range");
 else for(let v=bottom;v<=top;v+=tick){
  words(29,y(v)+4,v,"end");
  draw("line",{x1:left,x2:width,y1:y(v),y2:y(v),class:"gridLine"});
 }
 words(0,216,"Insulin","start","doseTitle");
 const units=words(width,216,"Units per shot","end");
 for(let j=0;j<2;j++)words(0,244+j*24,j?"PM":"AM","start");
 const doses=days.flatMap(d=>d.shots.filter(s=>s.time).map(s=>+s.state));
 const minDose=Math.min(...doses),maxDose=Math.max(...doses);
 const offset=v=>maxDose===minDose?4:8*(v-minDose)/(maxDose-minDose);
 const targets=[],marks=[];
 days.forEach((day,i)=>{
  const name=historyDate(day.date);
  if(n===7||i===0||i===n-1||(n-1-i)%(n===14?3:6)===0&&i>1)
   words(x(i),188,Number(day.date.slice(-2)));
  if(day.events.length)draw("circle",{cx:x(i),cy:197,r:2.3,class:"eventDot"});
  for(let j=0;j<2;j++){
   const shot=day.shots[j],b=244+j*24;
   const label=day.missing?"?":shot.time?shot.state:shot.state==="Skipped"?"Skip":shot.state==="—"?"—":"!";
   if(n===7)words(x(i),b,label.length>5?"…":label,"middle",shot?.changed?"changed":"dose");
   else if(shot?.time)draw("rect",{x:x(i,0)+1,y:b-3-offset(+shot.state),width:step-2,height:4,rx:2,class:shot.changed?"eventDot":"recordedDose"});
   else if(n===14||label!=="—")words(x(i),b,label==="Skip"?"S":label);
  }
  let prev;
  day.points.forEach((p,j)=>{
   if(!p.value){prev=null;return}
   const cx=x(i,p.slot),cy=y(p.value);
   if(n===7&&prev)draw("line",{x1:prev.cx,y1:prev.cy,x2:cx,y2:cy,class:"readingLine"});
   prev={cx,cy};
   marks.push({cx,cy,i,j,mid:p.hour>0});
  });
  const target=draw("rect",{x:x(i,0),y:0,width:step,height:278,fill:"transparent",role:"button",tabindex:"0","aria-label":name+(day.missing?", row unavailable":"")});
  targets.push(target);
  target.onclick=e=>{
   const matrix=svg.getScreenCTM();
   if(!e.detail||!matrix)return select(i);
   const hit=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
   let nearest=null,distance=12;
   for(const m of marks){
    const dist=Math.hypot(m.cx-hit.x,m.cy-hit.y);
    if(dist<distance){distance=dist;nearest=m}
   }
   if(nearest)select(nearest.i,nearest.j);
   else select(i);
  };
  target.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();select(i)}};
 });
 const radius=n===7?4.5:n===14?3.3:2;
 for(const m of marks)draw("circle",{cx:m.cx,cy:m.cy,r:radius,class:m.mid?"midDot":"preDot"});
 const ring=draw("circle",{r:radius+3,class:"pointRing"});
 const events=element("div",undefined,"chartEvents");
 days.forEach((d,i)=>{
  for(const event of d.events){
   const btn=element("button",historyDate(d.date)+" · "+event);
   btn.onclick=()=>select(i);
   events.append(btn);
  }
 });
 const nav=element("div",undefined,"historyNav"),title=element("h3");
 const detail=element("div",undefined,"historyDetail");
 title.setAttribute("aria-live","polite");
 const back=element("button","‹"),next=element("button","›");
 back.setAttribute("aria-label","Previous day");
 next.setAttribute("aria-label","Next day");
 nav.append(title,back,next);
 wrap.append(svg,events,nav,detail);
 function select(i,j=-1){
  if(i<0||i>=n)return;
  const day=days[i];
  focus.setAttribute("x",x(i,0));
  targets.forEach((el,k)=>el.setAttribute("aria-pressed",String(i===k)));
  const mark=marks.find(m=>m.i===i&&m.j===j);
  ring.setAttribute("visibility",mark?"visible":"hidden");
  if(mark){ring.setAttribute("cx",mark.cx);ring.setAttribute("cy",mark.cy)}
  title.textContent=historyDate(day.date,true);
  back.disabled=i===0;next.disabled=i===n-1;
  back.onclick=()=>select(i-1);next.onclick=()=>select(i+1);
  detail.replaceChildren();
  if(n!==7)units.textContent=day.missing?"Row unavailable":day.shots.map(s=>
   s.label+" "+(s.time?s.state+" U":s.state)).join("  ·  ");
  if(day.missing){detail.append(element("p","Sheet row unavailable."));return}
  if(!day.points.length)detail.append(element("p","No glucose readings recorded.","small"));
  day.points.forEach((p,k)=>{
   const row=element("button",undefined,"readingRow");
   row.setAttribute("aria-pressed",String(j===k));
   row.append(element("span",p.when,"small"),element("span",p.label,p.hour?"midKey":"preKey"),
    element("span",p.value?p.value+" mg/dL":p.raw+" · Check sheet"));
   row.onclick=()=>{select(i,k);detail.querySelectorAll("button")[k].focus({preventScroll:true})};
   detail.append(row);
  });
  for(const shot of day.shots){
   detail.append(element("p",shot.label+" insulin · "+shot.state+(shot.time?(+shot.state===1?" unit":" units")+" at "+shot.time:""),"small"));
  }
  if(i===n-1&&remarks)detail.append(element("strong","Today’s remarks"),element("p",remarks,"historyRemarks"));
 }
 select(n-1);
 wrap.append(element("p","Sheet dates · Overnight readings stay with their PM cycle. Est. means estimated from shot time. A dash means blank, S means skipped, ? means unavailable and ! means check the sheet.","small"));
 return wrap;
}
async function loadWeek(){
 clearWeek();
 if(!$("week").open||!config||document.hidden)return;
 const version=weekRevision,day=clockDay();
 $("weekState").textContent="Reading the sheet…";
 try{
  const r=await readHistory(period);
  if(version!==weekRevision)return;
  if(!r.success)throw Error(r.message);
  if(r.date!==day||day!==clockDay())throw Error("History date mismatch");
  const box=$("weekData");
  box.append(weekChart(r.days,r.remarks));
  if(typeof reportButton==="function")box.prepend(reportButton(r.days.length,version));
  $("weekState").textContent="";
  if(r.days.length<period){
   $("weekState").textContent="Showing "+r.days.length+" days. Update Apps Script for "+period+" days.";
   period=r.days.length;
   options.forEach((x,i)=>x.setAttribute("aria-pressed",String([7,14,30][i]===period)));
  }
 }catch(error){
  if(version!==weekRevision)return;
  $("weekData").replaceChildren();
  // Only display known guidance. Raw responses can include private sheet data.
  const reason=String(error?.message||"");
  $("weekState").textContent=
   /^Unknown action[.]?$/i.test(reason)?"History needs a dedicated app connection. Check PWA_TOKEN and the Apps Script version.":
   /^Unauthorized request/i.test(reason)?"History couldn’t verify the app’s token. Check the connection in Settings.":
   /sign in again/i.test(reason)?"Reopen the app and sign in again to view history.":
   /timed out/i.test(reason)?"History took too long to load. Tap the date range to retry.":
   /^Too many requests/.test(reason)?"Wait a minute, then tap the date range to retry.":
   /^Sheet busy/.test(reason)?"The sheet is busy. Tap the date range to retry.":
   reason==="History date mismatch"?"The sheet date doesn’t match today. Refresh before checking history.":
   !navigator.onLine?"History needs an internet connection.":
   "Recent entries unavailable. Check the spreadsheet.";
 }
}
