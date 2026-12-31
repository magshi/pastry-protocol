const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const source=require('node:fs').readFileSync('Code.gs','utf8');
const hours=Array.from({length:11},(_,i)=>'+ '+(i+1));
function annual(date,compact){
 const header=compact?['Date','AMPS','Units',...hours,'PMPS','Units',...hours,'Remarks']:
 ['Date','AMPS','Units','Time',...hours,'PMPS','Units','Time',...hours,'Weight (lbs)','Remarks'];
 const cells=header.map(()=>''),notes=cells.slice(),formulas=cells.slice(),merged=new Set(),writes=[];
 cells[0]=date;
 return {cells,notes,formulas,merged,writes,header,getLastRow:()=>7,getMaxColumns:()=>header.length,getSheetId:()=>compact?2:1,
  getRange(r,c,n=1,w=1){
   assert.ok([6,7].includes(r)&&n===1&&c>0&&c+w-1<=header.length);
   const i=c-1,part=a=>[a.slice(i,i+w)];
   const put=values=>{
    assert.equal(r,7);assert.equal(values.length,w);
    for(let j=0;j<w;j++){
     assert.ok(!formulas[i+j]&&!merged.has(i+j));
     writes.push(c+j);cells[i+j]=values[j];
    }
   };
   return {getDisplayValues:()=>part((r===6?header:cells).map(String)),getValues:()=>part(cells),
    getNotes:()=>part(notes),getNote:()=>notes[i],setNote:v=>notes[i]=v,
    getFormulas:()=>part(formulas),getFormula:()=>formulas[i],isPartOfMerge:()=>part(cells)[0].some((_,j)=>merged.has(i+j)),
    getValue:()=>cells[i],getDisplayValue:()=>String(cells[i]),setValue:v=>put([v]),setValues:v=>put(v[0]),
    isBlank:()=>part(cells)[0].every(v=>v===''),getNumberFormat:()=>'h:mm AM/PM'};
  }};
}
function fixture(){
 const old=annual('2026-12-31',false),fresh=annual('2027-01-01',true);
 const ss={getSheetByName:n=>({'2026':old,'2027':fresh}[n]||null)};
 const props={PWA_TOKEN:'app',SIRI_TOKEN:'voice',SPREADSHEET_ID:'mock'};
 const ctx=vm.createContext({
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v})},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){},hasLock:()=>true})},
  SpreadsheetApp:{openById:()=>ss,flush(){}},
  ContentService:{MimeType:{JSON:'json'},createTextOutput:t=>({setMimeType:()=>JSON.parse(t)})}
 });
 vm.runInContext(source,ctx);
 ctx.cellDay=v=>v;
 ctx.day=()=>fresh.cells[0];
 ctx.Utilities={formatDate:(_,z,f)=>f==='H'?'7':f==='m'?'30':ctx.clock};
 ctx.clock='7:30 AM';
 ctx.shotTime=(day,t)=>!t||!t.startsWith('7:30')?null:new Date(Date.parse(day+'T15:30Z')+(t.endsWith('AM')?0:43200000));
 ctx.readingLog=()=>({rows:[]});
 ctx.appendReading=()=>{};
 ctx.signature=(_,payload)=>payload;
 const send=(action,value,token='app')=>ctx.handleRequest({postData:{contents:JSON.stringify({token,action,value})}},()=>{});
 return {old,fresh,ctx,ss,send};
}
test('compact tab uses only Units and preserves notes, both +1s, and year boundary history',()=>{
 const {fresh,old,send,ctx,ss}=fixture();
 fresh.notes[2]='Group note';fresh.cells[3]='121';fresh.cells[16]='177';
 old.cells[17]='7:30 PM';old.cells[16]=2;old.cells[30]='Older note';
 assert.ok(send('am_insulin',2.25).success);
 ctx.clock='7:30 PM';
 assert.ok(send('pm_insulin',2,'voice').success);
 assert.deepEqual(fresh.writes,[3,16]);
 assert.match(fresh.notes[2],/^Group note\n.*7:30 AM$/);
 const current=send('today');
 assert.equal(current.cycles.am.time,'7:30 AM');assert.equal(current.cycles.pm.time,'7:30 PM');
 assert.equal(current.cycles.am.readings[0],'121');assert.equal(current.cycles.pm.readings[0],'177');
 const report=ctx.careWeek(ss,new Date('2027-01-02T06:00Z'),7,true);
 assert.equal(report.days[1].cycles.pm.time,'7:30 PM');
 assert.equal(report.days[1].remarks,'Older note');
 assert.equal(report.days[0].cycles.am.dose,'2.25');
 assert.deepEqual(old.writes,[]);
});
test('compact pre-shots and remarks target B, O and AB, preserve AA and existing text',()=>{
 const {fresh,send}=fixture();
 fresh.cells[26]='142';fresh.cells[27]='Prior';
 assert.ok(send('am_preshot',166).success);assert.ok(send('pm_preshot',181).success);
 assert.ok(send('remarks','New').success);
 assert.deepEqual(fresh.writes,[2,15,28]);assert.equal(fresh.cells[26],'142');
 assert.match(fresh.cells[27],/^Prior\n7:30 AM: New$/);
 assert.equal(send('today').cycles.pm.glucose,'181');
 assert.match(fresh.notes[14],/"col":15,/);
});
test('compact SKIP does not clear +1, and manual, changed or copied doses cannot supply a shot time',()=>{
 const {fresh,send,ctx,ss}=fixture();
 fresh.cells[3]='130';assert.ok(send('am_skip',undefined,'voice').success);
 assert.equal(fresh.cells[3],'130');assert.equal(fresh.notes[2],'');
 fresh.cells[15]=2;
 const now=new Date('2027-01-02T07:00Z');
 for(const note of ['', 'Pastry Protocol shot: 2027-01-01 PM 1 U at 7:30 PM',
  'Pastry Protocol shot: 2026-12-31 PM 2 U at 7:30 PM','Pastry Protocol shot: 2027-01-01 AM 2 U at 7:30 AM']){
  fresh.notes[15]=note;
  assert.throws(()=>ctx.midTarget(ss,now,now),/No recent complete/);
 }
 assert.equal(send('pm_insulin',2).success,false);
 assert.deepEqual(fresh.writes,[3]);
});
test('blank-looking formulas, merged destinations and unexpected headers prevent annual writes',()=>{
 for(const [action,index,value] of [['am_preshot',1,180],['pm_insulin',15,2],['remarks',27,'note']]){
  const {fresh,send,ctx}=fixture();ctx.clock='7:30 PM';
  fresh.formulas[index]='=""';assert.match(send(action,value).message,/formula/);
  fresh.formulas[index]='';fresh.merged.add(index);assert.match(send(action,value).message,/merged/);
  fresh.merged.clear();fresh.header[3]='+2';assert.match(send(action,value).message,/layout/);
  assert.deepEqual(fresh.writes,[]);
 }
});
test('overnight preview and confirmation use the physical column on each layout, with separate repeats',()=>{
 for(const [date,col] of [['2026-12-31',24],['2027-01-01',22]]){
  const {old,fresh,ctx,ss,send}=fixture();
  const sheet=date===old.cells[0]?old:fresh;
  if(sheet===old){old.cells[16]=2;old.cells[17]='7:30 PM'}
  else {ctx.clock='7:30 PM';assert.ok(send('pm_insulin',2).success)}
  const now=new Date(Date.parse(date+'T15:30Z')+18*3600000);
  ctx.day=()=>now.toISOString().slice(0,10);
  const log=[];
  ctx.appendReading=(_,at,v,cycle,hour,minutes,type)=>log.push([v,cycle,hour,type]);
  function record(at,value){
   const preview=ctx.midCycle(ss,at,{stage:'preview',value},'mock');
   assert.match(preview.message,/PM plus 6/);
   const {measured_at,confirmation}=preview;
   assert.ok(ctx.midCycle(ss,at,{stage:'commit',value,measured_at,confirmation},'mock').success);
  }
  record(now,145);record(new Date(+now+300000),132);
  assert.equal(sheet.cells[col-1],145);
  assert.ok(sheet.notes[col-1].includes('"col":'+col+','));
  assert.deepEqual(log,[[145,date+' PM',6,'Annual'],[132,date+' PM',6,'Additional']]);
  assert.equal(sheet.writes.filter(c=>c===col).length,1);
 }
});
test('a stale shot note blocks reuse and a second dose cannot overwrite the first',()=>{
 const {fresh,send,ctx}=fixture();
 ctx.shotTime=()=>new Date(0);
 assert.ok(send('am_insulin',2).success);
 assert.equal(send('am_insulin',2).already_recorded,true);
 assert.equal(send('am_insulin',1).success,false);
 fresh.cells[2]='';
 assert.match(send('am_insulin',1).message,/existing shot note/);
 assert.deepEqual(fresh.writes,[3]);
});
test('legacy dose and time stay numeric, even a blank-displaying time formula blocks the pair',()=>{
 const {old,ctx,send}=fixture();
 ctx.day=()=>old.cells[0];
 old.formulas[3]='=""';
 assert.match(send('am_insulin',2).message,/formula/);
 assert.deepEqual(old.writes,[]);
 old.formulas[3]='';
 assert.ok(send('am_insulin',2).success);
 assert.deepEqual(old.writes,[3,4]);
 assert.equal(old.cells[3],450/1440);
});
test('dashboard reports the current verified layout across the year boundary without writing',()=>{
 const {ctx,ss,old,fresh}=fixture();
 for(const [tab,layout] of [[old,'full'],[fresh,'compact']]){
  ctx.day=()=>tab.cells[0];
  const result=ctx.overview(ss,new Date(tab.cells[0]+'T20:00Z'));
  assert.deepEqual(result.diagnostics,{version:vm.runInContext('SCRIPT_RELEASE',ctx),layout});
  assert.deepEqual(tab.writes,[]);
 }
});
