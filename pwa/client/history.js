let weekRevision=0,period=7;
function clearWeek(){
 weekRevision++;
 $("weekData").replaceChildren();
 $("weekState").textContent="";
}
function weekChart(days){
 const wrap=element("div",undefined,"weekChart");
 const values=days.flatMap(d=>d.missing?[]:["am","pm"].map(k=>Number(d.cycles[k].glucose))).filter(n=>Number.isSafeInteger(n)&&n>0);
 if(!values.length)return element("p","No numeric pre-shot readings for this period.","small");
 const max=Math.ceil(Math.max(...values)/50)*50;
 const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
 const width=40+days.length*44;svg.setAttribute("viewBox","0 0 "+width+" 152");svg.setAttribute("width",width);svg.setAttribute("aria-label","Daily pre-shot glucose in mg/dL");
 function draw(tag,attrs,text){
  const node=document.createElementNS(svg.namespaceURI,tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
  if(text!==undefined)node.textContent=text;
  svg.append(node);return node;
 }
 const scroll=element("div",undefined,"plot");
 const selection=element("output",undefined,"selectedDay");
 selection.setAttribute("aria-live","polite");
 for(const y of [12,58,104])draw("line",{x1:37,x2:width,y1:y,y2:y,stroke:"#92657d","stroke-width":0.7,"stroke-dasharray":"3 4"});
 draw("text",{x:0,y:62},String(max/2));
 draw("text",{x:0,y:16},String(max));draw("text",{x:0,y:108},"0");
 days.slice().reverse().forEach((d,j)=>{
  const x=62+j*44;
  const date=new Date(d.date+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
  const target=draw("rect",{x:x-22,y:0,width:44,height:150,fill:"transparent",rx:8});
  target.setAttribute("tabindex","0");target.setAttribute("role","button");
  target.setAttribute("aria-label",date+" · "+dayText(d));
  function select(){
   for(const t of svg.querySelectorAll("[role=button]"))t.setAttribute("aria-pressed",String(t===target));
   selection.textContent=date+" · "+(d.missing?"Row unavailable":["am","pm"].map(k=>k.toUpperCase()+" "+(d.cycles[k].glucose||"—")).join("   ·   "));
  }
  target.onclick=select;
  target.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();select()}};
  if(j===days.length-1)select();
  draw("text",{x,y:134,"text-anchor":"middle"},String(Number(d.date.slice(-2))));
  if(d.missing)return;
  for(const k of ["am","pm"]){
   const n=Number(d.cycles[k].glucose);
   if(!Number.isSafeInteger(n)||n<=0)continue;
   const y=104-92*n/max;
   if(k==="am")draw("circle",{cx:x-5,cy:y,r:4,fill:"#ffd58b"});
   else draw("rect",{x:x+1,y:y-4,width:8,height:8,fill:"#f3b9cc"});
  }
 });
 scroll.append(svg);requestAnimationFrame(()=>{scroll.scrollLeft=scroll.scrollWidth});
 wrap.append(element("h3","Pre-shot glucose"),element("p","● Morning   ■ Evening   ·   mg/dL","legend"),scroll,selection);
 return wrap;
}
function dayText(d){
 if(d.missing)return "Sheet row unavailable";
 return ["am","pm"].map(k=>{
   const c=d.cycles[k];
   const dose=c.dose.trim(),clock=c.time.trim();
   const skip=/^skip$/i.test(dose)||dose==="0";
   const shot=skip&&!clock?"Skipped":!dose&&!clock?"—":
     !skip&&Number(dose)>0&&/^(?:0?[1-9]|1[0-2]):[0-5][0-9](?::[0-5][0-9])? [ap]m$/i.test(clock)&&clock.toLowerCase().endsWith(k)?dose+" units at "+clock:"Check sheet";
   const items=c.readings.map((v,j)=>v?"+"+(j+1)+"  "+v:"").filter(Boolean);
   return k.toUpperCase()+" pre-shot "+(c.glucose||"—")+"   ·   Insulin "+shot+(items.length?" · "+items.join(" · "):"");
 }).join(String.fromCharCode(10));
}
async function loadWeek(){
 clearWeek();
 if(!$("week").open||!config||document.hidden)return;
 const version=weekRevision,day=clockDay();
 $("weekState").textContent="Reading the sheet…";
 try{
  const r=await request("care_week",undefined,config,{days:period});
  if(version!==weekRevision)return;
  if(!r.success)throw Error(r.message);
  if(r.date!==day||day!==clockDay())throw Error("History date mismatch");
  const box=$("weekData");
  box.append(weekChart(r.days),element("p","Sheet dates, newest first. A dash means there’s no entry. Overnight readings stay with the evening cycle.","small"));
  for(const d of r.days){
   const name=new Date(d.date+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric",timeZone:"UTC"});
   const row=element("div",undefined,"weekRow");
   row.append(element("strong",name),element("p",dayText(d)));
   if(d.date===day&&r.remarks)row.append(element("strong","Today’s remarks"),element("p",r.remarks));
   box.append(document.querySelector("#range + .hairline").cloneNode(true),row);
  }
  $("weekState").textContent=r.days.length<period?"Showing 7 days. Update Apps Script for 14 days.":"";
  if(r.days.length<period){
   period=7;
   options.forEach((x,i)=>x.setAttribute("aria-pressed",String(i===0)));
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
