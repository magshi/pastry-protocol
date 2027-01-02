import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import worker from '../scripts/test-worker.mjs';
import {clientSource} from '../scripts/bundle.mjs';

const ui=vm.createContext({});
vm.runInContext(clientSource('timeline','backdate'),ui);
const now=Date.parse('2027-01-02T20:15Z');
test('Pacific events resolve across years and reject wrong half, future, DST gap and fold',()=>{
 const previous=ui.earlierEntry('pm_insulin','2026-12-31T22:15',now);
 assert.equal(previous.occurred_at,'2027-01-01T06:15:00.000Z');
 assert.equal(previous.confirmed_at,previous.occurred_at);
 assert.equal(previous.event_date,'2026-12-31');
 assert.throws(()=>ui.earlierEntry('am_preshot','2026-12-31T22:15',now),/evening/);
 for(const time of ['2027-01-02T12:16','2026-03-08T02:30','2026-11-01T01:05','2026-02-30T07:00'])
   assert.throws(()=>ui.earlierEntry('remarks',time,now));
});
test('proxy requires scope and an explicit action, preserves event metadata and blocks skips',async t=>{
 const origin='https://example.org',env={PWA_OWNER_ID:'owner',PWA_EXEC_URL:'https://script.google.com/macros/s/mock/exec',PWA_TOKEN:'mock'};
 const post=body=>worker.fetch(new Request(origin+'/api/log',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','oai-authenticated-user-id':'owner'},body:JSON.stringify(body)}),env);
 const {scope}=await (await post({action:'connection_status',cache:true})).json();
 const data={action:'backdate',value:1,expected_date:'2025-12-12',scope,...ui.earlierEntry('am_insulin','2025-12-11T08:05',now)};
 let sent;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
   sent=JSON.parse(init.body);
   return Response.json({success:true,message:'ok',preview_at:123,measured_at:sent.occurred_at,confirmation:'a'.repeat(43)});
 });
 for(const change of [{scope:null},{action:'am_insulin'},{entry:'am_skip'},{confirmed_at:null},{occurred_at:'invalid'}])
   assert.ok(!(await post({...data,...change})).ok);
 assert.equal(sent,undefined);
 assert.ok((await post(data)).ok);
 assert.equal(sent.action,'backdate');
 assert.equal(sent.confirmed_at,data.occurred_at);
 const mid={...data,entry:'mid_cycle',stage:'preview'};
 const preview=await (await post(mid)).json();
 assert.equal(preview.preview_at,123);
 assert.ok((await post({...mid,...preview,stage:'commit'})).ok);
 assert.equal(sent.preview_at,123);
 assert.equal(sent.measured_at,data.occurred_at);
});
test('historical insulin requires explicit confirmation and older backends cannot save it as now',async()=>{
 const earlier=ui.pacificInput(Date.now()-86400000);
 const action=Number(earlier.slice(11,13))<12?'am_insulin':'pm_insulin';
 let submit,asked,sent,notice,approved=false;
 const value={value:'1.25'},picker={value:earlier};
 const form={dataset:{action,earlier:'yes',openedDay:'today'},querySelector:q=>q.startsWith('[type')?picker:value,addEventListener:(name,fn)=>submit=fn};
 const version={textContent:'v2.4.0'};
 const c=vm.createContext({clockDay:()=>'today',busy:false,needsReview:()=>false,document:{querySelectorAll:()=>[form]},
   $:id=>id==='diagVersion'?version:{},setStatus:(el,message)=>notice=message,setBusy(){},resetHistoryReads(){},clearWeek(){},resetTiming(){},invalidate(){},
   confirmDose:async(cycle,dose,when)=>{asked=when;return approved},
   submitOnce:async(a,v,extra)=>{sent=extra;return {success:false,message:'Not saved.'}}
 });
 const forms=clientSource('forms');
 vm.runInContext(clientSource('timeline','backdate')+'\n'+forms.slice(forms.indexOf('document.querySelectorAll(".entry")')),c);
 const save=()=>submit({preventDefault(){}});
 await save();
 assert.match(notice,/2.5.0/);
 assert.equal(asked,undefined);
 version.textContent='v2.5.0';
 await save();
 assert.ok(asked.includes(earlier.slice(0,10)));
 assert.equal(sent,undefined);
 approved=true;
 await save();
 assert.equal(sent.occurred_at,sent.confirmed_at);
 assert.equal(sent.event_date,earlier.slice(0,10));
});
