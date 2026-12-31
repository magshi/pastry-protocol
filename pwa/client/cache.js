const snapshotKey="croissant.summary.v2";
let scope="";
function invalidate(){try{localStorage.removeItem(snapshotKey)}catch{}}
function recent(x,now,day,id){
 return !!id&&x?.scope===id&&x.day===day&&Number.isFinite(x.at)&&now>=x.at&&now-x.at<86400000;
}
function cached(){
 try{
  const x=JSON.parse(localStorage.getItem(snapshotKey));
  if(recent(x,Date.now(),clockDay(),scope) &&
     ["lastGlucose","lastInsulin"].every(k=>x[k]===undefined||typeof x[k]==="string") &&
     (!x.today || (x.today.date===x.day && ["am","pm"].every(k=>{
       const c=x.today.cycles?.[k];
       return c && ["glucose","dose","time","glucoseTime"].every(field=>typeof c[field]==="string");
     }))))return x;
  invalidate();
 }catch{}
}
function saveSnapshot(x){
 // Never persist the API response, notes, credentials, or history.
 const {day,scope,at,lastGlucose,lastInsulin}=x;
 const saved={day,scope,at,lastGlucose,lastInsulin};
 if(x.today){
  const cycles={};
  for(const k of ["am","pm"]){
   const {glucose="",dose="",time="",glucoseTime=""}=x.today.cycles[k];
   cycles[k]={glucose,dose,time,glucoseTime};
  }
  saved.today={date:day,cycles};
 }
 try{localStorage.setItem(snapshotKey,JSON.stringify(saved))}catch{}
}
function vialLabel(opened,day){
 if(!opened||opened>day)return "";
 const start=new Date(opened+"T00:00:00Z");
 if(!Number.isFinite(+start)||start.toISOString().slice(0,10)!==opened)return "";
 const age=(Date.parse(day+"T00:00:00Z")-start.getTime())/86400000;
 if(!Number.isInteger(age)||age<0)return "";
 if(age===0)return "Lantus vial · Opened today";
 const date=start.toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC",...(day.slice(0,4)!==opened.slice(0,4)?{year:"numeric"}:{})});
 return "Lantus vial · "+age+(age===1?" day":" days")+" old · Opened "+date;
}
