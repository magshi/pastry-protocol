function showCycles(r,state="loading"){
 for(const k of ["am","pm"]){
 const c=r?.cycles?.[k];
 const verified=state==="fresh";
 const skipped=/^skip$/i.test(c?.dose)||c?.dose==="0";
 const shot=Number(c?.dose)>0&&/^(?:0?[1-9]|1[0-2]):[0-5][0-9](?::[0-5][0-9])? [AP]M$/i.test(c.time)&&c.time.toLowerCase().endsWith(k);
 for(const j of [0,1]){
 const btn=$(k+j),out=$(k+j+"value");
 const v=j?c?.dose:c?.glucose;
 const occupied=!!v||!!(j&&c?.time);
 btn.hidden=!verified||occupied;out.hidden=!btn.hidden;
 out.textContent="";
 if(btn.hidden){
   const field=j?"Insulin":"Pre-shot";
   out.append(element("small",field));
   if(!occupied){
     out.append(element("strong",state==="loading"?"":"Unverified","uncertain"));
   }else if(j&&skipped&&!c.time){
     out.append(element("strong","Skipped"));
   }else if(j?shot:Number.isInteger(Number(v))&&Number(v)>0){
     const value=element("strong",j?String(Number(v)):v);
     value.append(element("em",j?" units":" mg/dL"));
     out.append(value);
     const time=j?c.time:c.glucoseTime;
     if(time)out.append(element("small",j?time:"Logged "+time));
   }else{
     out.append(element("strong","Check sheet","uncertain"));
   }
   if(occupied&&state==="stale")out.append(element("small","Saved view"));
   const f=document.querySelector('[data-action="'+k+(j?'_insulin':'_preshot')+'"]');if(!f?.dataset?.earlier&&(state==="stale"||(occupied&&verified)))f.closest?.("dialog")?.close()
 }
 }
 }
}
