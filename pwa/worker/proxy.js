const writes=new Set(["am_preshot","pm_preshot","am_insulin","pm_insulin","mid_cycle","remarks"]);
const reads=new Set(["last_glucose","last_insulin","today","care_week"]);
function validPreview(p){
 return typeof p.measured_at==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(p.measured_at)&&Number.isFinite(Date.parse(p.measured_at))&&typeof p.confirmation==="string"&&/^[A-Za-z0-9_-]{43}=?$/.test(p.confirmation);
}
function projectCycles(source){
 const cycles={};
 for(const k of ["am","pm"]){
   const {glucose,dose,time,readings}=source[k];
   if(!Array.isArray(readings)||readings.length!==11||
      ![glucose,dose,time,...readings].every(v=>typeof v==="string"))throw Error();
   cycles[k]={glucose,dose,time,readings};
 }
 return cycles;
}
async function proxy(request,env){
  const timing=[];
  async function measure(name,operation){
    const start=Date.now();
    try{return await operation()}
    finally{timing.push(name+";dur="+Math.max(0,Date.now()-start))}
  }
  const response=await handleLog(request,env,measure);
  if(timing.length)response.headers.set("Server-Timing",timing.join(", "));
  return response;
}
async function handleLog(request,env,measure){
  if(!request.headers.get("oai-authenticated-user-id"))return err("Sign in to open your private logger.",401);
  if(request.headers.get("Origin")!==new URL(request.url).origin)return err("Invalid request origin.",403);
  if(request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json")return err("Invalid request format.");
  let p;try{const body=await request.text();if(body.length>16384)return err("Request too large.",413);p=JSON.parse(body)}catch{return err("Invalid request.")}
  if(!p||typeof p!=="object"||Array.isArray(p))return err("Invalid request.");
  if("endpoint" in p||"token" in p||p.action==="connect"||p.action==="disconnect")
    return err("Connection settings are managed on the server.");
  const historical=p.action==="backdate";
  if(historical){
    if(!writes.has(p.entry)||typeof p.occurred_at!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(p.occurred_at)||
       !(Date.parse(p.occurred_at)<=Date.now())||typeof p.event_date!=="string"||!/^\d{4}-\d\d-\d\d$/.test(p.event_date))
      return err("Invalid historical entry.");
    if(p.entry.endsWith("_insulin")&&p.confirmed_at!==p.occurred_at)return err("Confirm the injection time.");
    p.action=p.entry;
  }else if(p.occurred_at!==undefined)return err("Use the backdate action.");
  try{
    const saved=await measure("connection",()=>connection(env,request.headers.get("oai-authenticated-user-id")));
    if(p.action==="connection_status")return json({
      ...(saved&&p.cache===true?{scope:saved.scope,deploymentTail:new URL(saved.endpoint).pathname.split("/")[3].slice(-8)}:{}),
      success:!!saved,message:saved?"Connected":"Setup required"
    });
    if(!saved)return err("No connection for this account.",409);
    if((writes.has(p.action)||p.action==="notifications"||p.scope!==undefined)&&p.scope!==saved.scope)
      return err("The connection changed. Reload the app and check the sheet.",409);
    p={...p,...saved};
  }catch{return err("Connection unavailable. Try refreshing.",503)}
  const url=endpoint(p.endpoint);if(!url||typeof p.token!=="string"||p.token.length===0||p.token.length>512)return err("Invalid connection.");
  if(p.action!=="notifications"&&!writes.has(p.action)&&!reads.has(p.action))return err("Unknown action.");
  if(p.action==="remarks"){
    if(typeof p.value!=="string"||!p.value.trim()||p.value.trim().length>2000)return err("Remark must contain 1 to 2000 characters.");
  }else if(writes.has(p.action)&&(!Number.isFinite(p.value)||p.value<=0||((p.action.endsWith("preshot")||p.action==="mid_cycle")&&!Number.isSafeInteger(p.value))))return err("Invalid reading or dose.");
  const payload={token:p.token,action:p.action,...(writes.has(p.action)?{value:p.action==="remarks"?p.value.trim():p.value}:{})};
  if(historical){
    payload.action="backdate";
    payload.entry=p.action;
    payload.occurred_at=p.occurred_at;
    payload.event_date=p.event_date;
    if(p.action.endsWith("_insulin"))payload.confirmed_at=p.confirmed_at;
    if(p.action==="mid_cycle"&&p.stage==="commit"){
      if(!Number.isSafeInteger(p.preview_at)||p.measured_at!==p.occurred_at)return err("Invalid historical confirmation.");
      payload.preview_at=p.preview_at;
    }
  }
  if(p.action==="notifications"){
    if(!env.PWA_TOKEN||!["status","enable","disable","test"].includes(p.operation))return err("Notifications unavailable.");
    payload.operation=p.operation;
    if(typeof p.receiver==="string")payload.receiver=p.receiver;
    if(p.operation==="status"){
      const bytes=crypto.getRandomValues(new Uint8Array(64));
      payload.seed=btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
    }
    if(p.operation==="enable"){
      payload.subscription=p.subscription;
      payload.publicKey=p.publicKey;
      payload.settings=p.settings;
      payload.replace=p.replace===true;
    }
    if(p.operation==="disable")payload.allDevices=p.allDevices===true;
  }
  if(p.action==="today")payload.summary=true;
  if(p.action==="care_week"&&p.report===true)payload.report=true;
  if(p.action==="care_week"&&[14,30].includes(p.days))payload.days=p.days;
  if(writes.has(p.action)&&p.action!=="mid_cycle"){
    if(typeof p.expected_date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(p.expected_date))
      return err("Reload the app to verify the date.",409);
    payload.expected_date=p.expected_date;
  }
  if(p.action==="remarks"){
    if(typeof p.request_id!=="string"||!/^[a-zA-Z0-9_-]{16,80}$/.test(p.request_id))return err("Missing remark ID.");
    payload.request_id=p.request_id;
  }
  if(p.action==="mid_cycle"){
    if(p.stage!=="preview"&&p.stage!=="commit")return err("Mid-cycle readings require preview and confirmation.");
    payload.stage=p.stage;
    if(p.stage==="commit"){
      if(!validPreview(p))return err("Invalid mid-cycle confirmation. Start a new preview.");
      payload.measured_at=p.measured_at;payload.confirmation=p.confirmation;
    }
  }
  try{
    let upstream=await measure("google",()=>fetch(url.href,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"manual",signal:AbortSignal.timeout(20000)}));
    if([302,303].includes(upstream.status)){
      const location=upstream.headers.get("Location");if(!location)return err("Google returned an unexpected response. Check the sheet before retrying.",502);
      const target=new URL(location,url);if(target.origin!=="https://script.googleusercontent.com"||target.username||target.password)return err("Google returned an unexpected redirect. Check your deployment settings.",502);
      upstream=await measure("redirect",()=>fetch(target.href,{method:"GET",redirect:"manual",signal:AbortSignal.timeout(20000)}));
    }
    if(!upstream.ok)return err("Google did not return a successful response. Check the sheet before retrying.",502);
    const r=await measure("body",()=>upstream.json());if(typeof r.success!=="boolean"||typeof r.message!=="string")return err("Unexpected Apps Script response. Check the sheet before retrying.",502);
    const result={success:r.success,message:r.message.slice(0,2000),already_recorded:r.already_recorded===true};
    if(p.action==="notifications"&&p.operation==="status"&&r.success){
      if(!/^B[A-Za-z0-9_-]{86}$/.test(r.publicKey))return err("Invalid notification configuration.",502);
      result.publicKey=r.publicKey;
      result.enabled=r.enabled===true;
      result.other=r.other===true;
      result.delivery=r.delivery==="failed"?"failed":"";
      if(result.enabled){
        const {before,mark,late,mid,vial}=r.settings;
        result.settings={before,mark,late,mid,vial};
      }
    }
    if(p.action==="mid_cycle"&&p.stage==="preview"&&r.success){
      if(!validPreview(r))return err("Apps Script returned an invalid mid-cycle preview. Nothing was committed.",502);
      if(historical){
        if(!Number.isSafeInteger(r.preview_at)||r.measured_at!==p.occurred_at)return err("Invalid historical preview.",502);
        result.preview_at=r.preview_at;
      }
      result.measured_at=r.measured_at;result.confirmation=r.confirmation;
    }
    if(p.action==="today"&&r.success){
      result.date=r.date;
      // Older deployments omit this. Never forward arbitrary metadata.
      const info=r.diagnostics;
      if(typeof info?.version==="string"&&/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(info.version)
          &&["full","compact"].includes(info.layout)){
        result.diagnostics={version:info.version,layout:info.layout};
      }
      if(typeof r.vialOpened==="string" && /^\d{4}-\d{2}-\d{2}$/.test(r.vialOpened) && r.vialOpened<=r.date)
        result.vialOpened=r.vialOpened;
      result.cycles=projectCycles(r.cycles);
      for(const k of ["am","pm"]){
        const stamp=r.preshotTimes?.[k];
        if(typeof stamp==="string"&&/^(?:[1-9]|1[0-2]):[0-5][0-9] [AP]M$/.test(stamp))
          result.cycles[k].glucoseTime=stamp;
      }
      for(const field of ["glucose","insulin"]){
        const summary=r[field];
        if(typeof summary?.success==="boolean"&&typeof summary.message==="string"){
          result[field]={success:summary.success,message:summary.message.slice(0,2000)};
        }
      }
    }
    if(p.action==="care_week"&&r.success){
      if(!Array.isArray(r.days)||![7,14,30].includes(r.days.length)||r.days.length>(payload.days||7)||typeof r.remarks!=="string"||r.remarks.length>50000||
         !/^\d{4}-\d{2}-\d{2}$/.test(r.date))return err("Incomplete week.",502);
      result.date=r.date;
      const report=payload.report===true&&r.report===true;
      if(report)result.report=true;
      const localDate=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"});
      result.days=r.days.map((d,n)=>{
        const date=new Date(Date.parse(r.date+"T12:00:00Z")-n*86400000).toISOString().slice(0,10);
        if(d.date!==date)throw Error();
        if(d.missing===true)return {date,missing:true};
        const result={date,cycles:projectCycles(d.cycles),vialOpened:d.vialOpened===true};
        if(report){
          if(typeof d.remarks!=="string"||d.remarks.length>50000)throw Error();
          result.remarks=d.remarks;
        }
        if(d.extra!==undefined){
          if(!Array.isArray(d.extra))throw Error();
          const seen=new Set();
          const tomorrow=new Date(Date.parse(date+"T12:00Z")+86400000).toISOString().slice(0,10);
          result.extra=d.extra.map(({key,hour,value,at,minutes})=>{
            if(!["am","pm"].includes(key)||!Number.isInteger(hour)||hour<1||hour>11||
               !Number.isSafeInteger(value)||value<=0||!Number.isSafeInteger(at)||at<=0||at>Date.now()||
               !Number.isInteger(minutes)||Math.round(minutes/60)!==hour)throw Error();
            const logged=localDate.format(at);
            if((logged!==date&&logged!==tomorrow)||seen.has(key+at))throw Error();
            seen.add(key+at);
            return {key,hour,value,at,minutes};
          });
        }
        if(d.logged){
          result.logged={};
          for(const key of ["am","pm"]){
            const times=d.logged[key];
            if(!Array.isArray(times)||times.length!==12)continue;
            result.logged[key]=times.map(t=>Number.isSafeInteger(t)&&t>0&&t<=Date.now()?t:null);
          }
        }
        return result;
      });
      result.remarks=r.remarks;
    }
    return json(result);
  }catch{return err("Could not verify the Apps Script response. Check the sheet before retrying.",502)}
}
