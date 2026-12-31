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
  draw("text",{x:center,y:175,"text-anchor":"middle"},historyDate(day.date));
  let prev;
  const dots=[];
  day.points.forEach((point,j)=>{
   if(!point.value){prev=null;return}
   const cx=center+width*.78*((j+.5)/day.points.length-.5),cy=y(point.value);
   if(prev)draw("line",{x1:prev.cx,y1:prev.cy,x2:cx,y2:cy,stroke:"#907080"});
   prev={cx,cy};
   dots.push({cx,cy,r:3.5,stroke:point.hour?"#00615e":"#903254","stroke-width":1.7,fill:point.hour?"white":"#903254"});
  });
  dots.forEach(attrs=>draw("circle",attrs));
 });
 return svg;
}

function vetTable(days){
 const table=element("table"),head=table.createTHead().insertRow(),body=table.createTBody();
 for(const name of ["Date","AM pre-shot","AM dose","Mid-cycle","PM pre-shot","PM dose"])head.append(element("th",name));
 for(const day of days){
  const row=body.insertRow();
  row.append(element("th",historyDate(day.date)));
  if(day.missing){
   const cell=row.insertCell();
   cell.colSpan=5;
   cell.textContent="Sheet row unavailable";
   continue;
  }
  function cell(lines){
   const td=row.insertCell();
   td.dataset.label=head.cells[td.cellIndex].textContent;
   if(!lines.length)td.textContent="—";
   for(const [value,time] of lines){
    const line=element("div",value);
    if(time)line.append(element("small",time));
    td.append(line);
   }
  }
  for(const [i,key] of ["am","pm"].entries()){
   const pre=day.points.find(p=>p.key===key&&!p.hour);
   cell(pre?[[pre.value||pre.raw+" · Check sheet",pre.at?pre.when:""]]:[]);
   const shot=day.shots[i];
   cell([[shot.state,shot.time]]);
   if(!i)cell(day.points.filter(p=>p.hour).map(p=>[p.label+" · "+(p.value||p.raw+" · Check sheet"),p.when]));
  }
 }
 return table;
}

function vetPreview(source){
 const days=historyDays(source),report=element("article",undefined,"vetPaper");
 const full=d=>historyDate(d.date)+", "+d.date.slice(0,4);
 for(let i=0;i<days.length;i+=7){
  const batch=days.slice(i,i+7),page=element("section",undefined,"vetPage");
  const heading=element("div",undefined,"vetHead"),image=element("img");
  image.src="/portrait-192.png";image.alt="";
  const title=element("div"),dates=element("div",full(batch[0])+" – "+full(batch.at(-1)));
  title.append(element("small","VET VISIT  /  GLUCOSE JOURNAL"),element("h2","Croissant"));
  dates.append(element("small","Pacific time · Lantus · Section "+(i/7+1)+" of "+Math.ceil(days.length/7)));
  heading.append(image,title,dates);
  const chart=element("div",undefined,"vetScroll");
  chart.append(vetPlot(batch));
  const record=element("div",undefined,"vetScroll");
  record.append(vetTable(batch));
  page.append(heading,element("h3","Glucose · mg/dL"),element("p","●  Pre-shot      ○  Mid-cycle","vetKey"),chart,
   element("p","Tests in cycle order, spaced evenly within each sheet date. Overnight tests stay with the PM cycle."),
   element("h3","Daily record"),element("p","Glucose in mg/dL · Insulin in units · A dash means blank. Logged times may differ from test times. Est. uses shot time."),record,
   element("h3","Notes for the visit"),element("p","No notes included.","vetEmpty"));
  for(const day of batch){
   const raw=source.find(d=>d.date===day.date);
   for(const note of day.events)page.append(element("p",historyDate(day.date)+" · "+note,"vetEvent"));
   if(raw.remarks?.trim())page.append(element("p",historyDate(day.date)+" · "+raw.remarks,"vetRemark"));
  }
  page.append(element("p","Croissant  /  Care journal · Review against the sheet before sharing.","vetFoot"));
  report.append(page);
 }
 return report;
}
