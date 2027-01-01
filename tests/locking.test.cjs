const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync('Code.gs','utf8');
function simulate(action,{slot='PWA_TOKEN',busy=false,failOpen=false,failRead=false,limited=false}={}){
 const log=[],trace=[];
 let held=false;
 const lock={tryLock(ms){trace.push(ms);return held=!busy},hasLock:()=>held,releaseLock(){trace.push('release');held=false}};
 const ctx=vm.createContext({
  LockService:{getScriptLock:()=>lock},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>({[slot]:'mock',SPREADSHEET_ID:'test'})[k]})},
  ContentService:{MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>({getContent:()=>s})})},
  console:{log:m=>log.push(JSON.parse(m))},
  SpreadsheetApp:{openById(){trace.push(held?'exclusive':'concurrent');if(failOpen)throw Error('private');return {}}}
 });
 vm.runInContext(source,ctx);
 ctx.admit=()=>{trace.push(held?'guarded':'unsafe');return !limited};
 ctx.day=()=> '2026-12-30';
 ctx.overview=ctx.lastInsulin=ctx.lastGlucose=ctx.careWeek=ctx.midCycle=ctx.appendRemark=ctx.writeGlucose=()=>{
   trace.push(held?'locked handler':'free handler');
   if(failRead)throw Error('private');
   return ctx.reply(true,'done');
 };
 ctx.findRow=()=>({});
 const response=ctx.doPost({postData:{contents:JSON.stringify({action,summary:true,token:'mock',value:123})}});
 return {trace,log,result:JSON.parse(response.getContent())};
}
test('rate admission stays atomic and all read paths release before opening Sheets',()=>{
 for(const action of ['today','last_glucose','last_insulin','care_week']){
  assert.deepEqual(simulate(action).trace,[1500,'guarded','release','concurrent','free handler']);
 }
 assert.deepEqual(simulate('today',{limited:true}).trace,[1500,'guarded','release']);
});
test('record handlers retain the lock and blocked requests never access Sheets',()=>{
 for(const action of ['mid_cycle','remarks','am_preshot']){
  assert.deepEqual(simulate(action).trace,[10000,'guarded','exclusive','locked handler','release']);
 }
 for(const action of ['today','pm_insulin']){
  const r=simulate(action,{busy:true});
  assert.equal(r.trace.length,1);
  assert.equal(r.result.success,false);
  assert.match(r.result.message,/busy/);
  assert.equal(r.log[0].stage,'lock');
 }
});
test('diagnostics identify the failing phase without raw exceptions or record data',()=>{
 for(const [action,options,stage] of [['today',{failOpen:true},'open'],['today',{failRead:true},'read'],['remarks',{failRead:true},'record']]){
  const {log,result}=simulate(action,options);
  assert.equal(log[0].stage,stage);
  assert.deepEqual(Object.keys(log[0]).sort(),['action','client','elapsedMs','stage','success']);
  assert.equal(result.success,false);
  assert.doesNotMatch(JSON.stringify({log,result}),/private|mock/);
  if(stage==='record')assert.match(result.message,/Check the spreadsheet before retrying/);
 }
});

test('only the app credential can read history even when the dashboard loads',()=>{
 for(const slot of ['PWA_TOKEN','API_TOKEN','SIRI_TOKEN']){
  const dashboard=simulate('today',{slot});
  assert.equal(dashboard.result.success,slot!=='API_TOKEN');
  if(slot==='API_TOKEN')assert.deepEqual(dashboard.trace,[]);
  const history=simulate('care_week',{slot});
  assert.equal(history.result.success,slot==='PWA_TOKEN');
  if(slot!=='PWA_TOKEN')assert.ok(!history.trace.includes('free handler'));
 }
});
