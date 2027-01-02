// Read a fresh snapshot only on demand. clearWeek discards it on hide,
// refresh, date rollover, range change and before writes.
function reportButton(count,revision){
 const group=element("div"),open=element("button","Vet report · "+count+" days","vetOpen");
 const status=element("p",undefined,"small");
 status.setAttribute("role","status");
 group.append(open,status);
 open.onclick=async()=>{
  if(busy||open.disabled)return;
  const date=clockDay();
  open.disabled=true;
  status.textContent="Checking readings and remarks…";
  try{
   const r=await request("care_week",undefined,config,{days:count,report:true});
   if(revision!==weekRevision||document.hidden)return;
   if(!r.success||date!==clockDay()||r.date!==date||r.days.length!==count)throw Error();
   if(r.report!==true){
    status.textContent="Update Apps Script to enable the full vet report.";
    return;
   }
   const preview=vetPreview(r.days);
   const back=element("button","‹ History"),print=element("button","Print / Save PDF");
   const toolbar=element("div",undefined,"sectionhead");
   toolbar.append(back,print);
   const label=element("label"),toggle=element("input");
   toggle.type="checkbox";
   toggle.checked=true;
   label.append(toggle," Include sheet remarks");
   toggle.onchange=()=>preview.querySelectorAll(".vetRemark").forEach(node=>node.hidden=!toggle.checked);
   back.onclick=()=>{
    group.replaceChildren(open,status);
    open.focus();
   };
   print.onclick=()=>{
    if(revision!==weekRevision||date!==clockDay()||busy||unresolved.size){
     status.textContent="Check any unconfirmed saves and refresh history before printing.";
     return;
    }
    window.print();
   };
   status.textContent="";
   group.replaceChildren(toolbar,label,status,preview);
   back.focus();
   group.scrollIntoView({block:"start"});
  }catch{
   status.textContent="Couldn’t verify the report. Refresh history and try again.";
  }finally{open.disabled=false}
 };
 return group;
}

function vetPlot(days){
 const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
 svg.setAttribute("viewBox","0 0 640 186");
 svg.setAttribute("aria-label","Glucose by sheet date. All values follow in the daily record.");
 svg.setAttribute("role","img");
 function draw(tag,attrs,text){
  const node=document.createElementNS(svg.namespaceURI,tag);
  for(const [name,value] of Object.entries(attrs))node.setAttribute(name,value);
  if(text!==undefined)node.textContent=text;
  svg.append(node);
 }
 const values=days.flatMap(d=>d.points.map(p=>p.value).filter(Boolean));
 if(!values.length)return element("p","No numeric readings recorded.");
 const high=Math.max(...values),low=Math.min(...values);
 const step=Math.max(25,Math.ceil((high-low)/100)*25);
 const base=Math.max(0,Math.floor(low/step)*step-step);
 const ticks=Math.max(3,Math.ceil((high-base)/step));
 const y=v=>151-(v-base)*136/(ticks*step);
 for(let i=0;i<=ticks;i++){
  const v=base+i*step;
  draw("line",{x1:38,x2:638,y1:y(v),y2:y(v),stroke:"#dfd4d2"});
  draw("text",{x:32,y:y(v)+4,"text-anchor":"end"},v);
 }
 days.forEach((day,i)=>{
  const width=600/days.length,center=38+(i+.5)*width;
  if(days.length<=7||i===0||i===days.length-1||(days.length-1-i)%(days.length===14?2:4)===0&&i>1)draw("text",{x:center,y:175,"text-anchor":"middle"},historyDate(day.date));
  let prev;
  const dots=[];
  day.points.forEach((point,j)=>{
   if(!point.value){prev=null;return}
   const cx=center+width*.78*((j+.5)/day.points.length-.5),cy=y(point.value);
   if(prev)draw("line",{x1:prev.cx,y1:prev.cy,x2:cx,y2:cy,stroke:"#907080"});
   prev={cx,cy};
   dots.push({cx,cy,r:days.length>14?1.9:3.5,stroke:point.hour?"#00615e":"#903254","stroke-width":1.7,fill:point.hour?"white":"#903254"});
  });
  dots.forEach(attrs=>draw("circle",attrs));
 });
 return svg;
}

const reportBands=["<50","50–99","100–199","200–299","300–399","400–499","≥500"];
function reportBand(value){
 if(!Number.isSafeInteger(value)||value<=0)return "";
 return "band"+[50,100,200,300,400,500].filter(bound=>value>=bound).length;
}
function reportStats(days){
 const readings=days.flatMap(d=>d.points.map(p=>p.value).filter(Boolean)).sort((a,b)=>a-b);
 const n=readings.length;
 const median=n?(readings[Math.floor((n-1)/2)]+readings[Math.floor(n/2)])/2:null;
 const last=days.flatMap(d=>d.shots.filter(s=>s.time).map(s=>({date:d.date,...s}))).at(-1);
 return {n,median,range:n?readings[0]+"–"+readings[n-1]:"—",last};
}

function vetTable(days){
 const table=element("table"),head=table.createTHead().insertRow(),body=table.createTBody();
 for(const name of ["Date","AM pre","Units","AM mid","PM pre","Units","PM mid"])head.append(element("th",name));
 for(const day of days){
  const row=body.insertRow();
  if(day.events.includes("New vial"))row.className="vialStart";
  row.append(element("th",historyDate(day.date)));
  if(day.missing){
   const cell=row.insertCell();
   cell.colSpan=6;
   cell.textContent="Sheet row unavailable";
   continue;
  }
  for(const [i,key] of ["am","pm"].entries()){
   const points=day.points.filter(p=>p.key===key);
   const shot=day.shots[i];
   const pre=row.insertCell(),dose=row.insertCell(),mid=row.insertCell();
   function readings(td,list){
    if(!list.length)td.textContent="—";
    for(const p of list){
     const line=element("div",undefined,"vetTest");
     if(p.hour)line.append(element("small","+"+p.hour+" "));
     line.append(element("span",p.value||p.raw+" · Check sheet",reportBand(p.value)));
     if(p.at||p.hour)line.append(element("small",p.when,"vetTime"));
     td.append(line);
    }
   }
   readings(pre,points.filter(p=>!p.hour));
   dose.append(element(shot.changed?"strong":"span",shot.state,shot.changed?"doseChange":""));
   if(shot.time)dose.append(element("small",shot.time,"vetTime"));
   readings(mid,points.filter(p=>p.hour));
  }
 }
 return table;
}
function vetPreview(source){
 const days=historyDays(source),report=element("article",undefined,"vetPaper");
 const full=d=>historyDate(d.date)+", "+d.date.slice(0,4);
 const range=full(days[0])+" – "+full(days.at(-1));
 const page=element("section",undefined,"vetPage");
 const heading=element("div",undefined,"vetHead"),image=element("img");
 image.src="/portrait-192.png";image.alt="";
 const title=element("div"),dates=element("div",range);
 title.append(element("small","VET VISIT  /  GLUCOSE JOURNAL"),element("h2","Croissant"));
 dates.append(element("small","Pacific time · Lantus · "+days.length+" days"));
 heading.append(image,title,dates);
 const {n,median,range:span,last}=reportStats(days);
 const summary=element("div",undefined,"vetStats");
 for(const [label,value] of [["Numeric tests",n],["Range · mg/dL",span],["Median · mg/dL",median??"—"],["Last recorded dose",last?last.state+" U · "+historyDate(last.date)+" "+last.label:"—"]]){
  const item=element("div",label);
  item.append(element("strong",value));
  summary.append(item);
 }
 const key=element("div",undefined,"vetBands");
 reportBands.forEach((text,i)=>key.append(element("span",text,"band"+i)));
 const record=element("div",undefined,"vetScroll");
 record.append(vetTable(days));
 page.append(heading,summary,element("h3","Daily glucose · mg/dL"),key,
  element("p","Pre = pre-shot · Mid = cycle hour (+) · Bold dose = change · Teal line = new vial · — = blank"),
  record);
 const details=element("section",undefined,"vetPage vetDetails");
 if(days.length>7)details.append(element("h3","Croissant · "+range));
 const chart=element("div",undefined,"vetScroll");
 chart.append(vetPlot(days));
 details.append(element("h3","Glucose · mg/dL"),element("p","●  Pre-shot      ○  Mid-cycle","vetKey"),chart,
  element("p","Tests in cycle order within sheet dates. Overnight tests stay with the PM cycle. Times reflect entered measurements or the time logged. Est. uses shot time."),
  element("h3","Notes for the visit"),element("p","No notes included.","vetEmpty"));
 for(const day of days){
  const raw=source.find(d=>d.date===day.date);
  for(const note of day.events)details.append(element("p",historyDate(day.date)+" · "+note,"vetEvent"));
  if(raw.remarks?.trim())details.append(element("p",historyDate(day.date)+" · "+raw.remarks,"vetRemark"));
 }
 if(days.length>7){
  details.append(element("h3","Times · Pacific"));
  for(const day of days){
   const lines=[];
   for(const [i,cycle] of ["am","pm"].entries()){
    const shot=day.shots[i];
    if(shot?.time)lines.push(shot.label+" "+shot.state+" U at "+shot.time);
    for(const p of day.points.filter(p=>p.key===cycle&&(p.at||p.hour))){
     lines.push(p.label+" · "+(p.value||p.raw)+" ("+p.when+")");
    }
   }
   if(lines.length)details.append(element("p",historyDate(day.date)+"   "+lines.join("  /  "),"vetLog"));
  }
 }
 details.append(element("p","Croissant  /  Care journal · Review against the sheet before sharing.","vetFoot"));
 if(days.length>7)report.append(page,details);
 else {page.append(details);report.append(page)}
 return report;
}
