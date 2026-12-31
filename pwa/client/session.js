const $=id=>document.getElementById(id);
const key="croissant-connection-v1";
let deploymentTail="", config=null, busy=false, pendingRemark=null;
function setStatus(el, message, good){el.textContent=message;el.className="status "+(good?"ok":"error")}
function clockDay(){return new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())}
function journalDate(){return new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",weekday:"long",month:"long",day:"numeric"}).format(new Date())}
function render(){ $("date").textContent=journalDate();$("connection").textContent=config?"Connection saved"+(deploymentTail?" · Deployment …"+deploymentTail:""):"Not connected";$("log").hidden=!config;$("offline").hidden=!!config; }
async function restore(){
 if(busy)return;
 $("setupStatus").textContent="Checking connection…";
 try{localStorage.removeItem(key)}catch{}
 setBusy(true);
 try{const state=await request("connection_status",undefined,true,{cache:true});config=state.success;deploymentTail=state.deploymentTail||"";scope=state.scope||"";if(!config){invalidate();setStatus($("setupStatus"),"No saved connection for this account.",false)}}
 catch(e){setStatus($("setupStatus"),e.message,false)}
 finally{render();setBusy(false)}
 if(config){restoreWarnings();refresh()}
}
function element(tag,text,cls){
 const el=document.createElement(tag);
 if(text!==undefined)el.textContent=text;
 if(cls)el.className=cls;
 return el;
}
let currentDay=clockDay();
