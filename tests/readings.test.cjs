const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const source=require('node:fs').readFileSync('Code.gs','utf8');

function fixture(){
 const table=[],values=Array(31).fill(''),notes=Array(31).fill('');
 const f={table,values,notes,formula:'',created:false};
 const sheet={
  getLastRow:()=>table.length,
  getRange:()=>({setNumberFormat(){},getValues:()=>table,setValues:r=>table.push(...r.map(row=>Array.from(row)))}),
  setFrozenRows(){},setColumnWidth(){},
  appendRow(r){if(f.error)throw Error('unavailable');table.push(r)}
 };
 const ss={getSheetByName:name=>{assert.equal(name,'Readings');return f.created?sheet:null},
  insertSheet:name=>{assert.equal(name,'Readings');assert.equal(f.created,false);f.created=true;return sheet}};
 const annual={getSheetId:()=>1,getRange:(n,col)=>({
  isPartOfMerge:()=>false,getFormulas:()=>[[f.formula]],isBlank:()=>!values[col-1]&&!f.formula,getFormula:()=>f.formula,getDisplayValue:()=>values[col-1],
  getNote:()=>notes[col-1],setNote:v=>notes[col-1]=v,setValue:v=>values[col-1]=String(v)
 })};
 values[16]='2';values[17]='7:00 PM';
 const ctx=vm.createContext({
  SpreadsheetApp:{flush(){}},PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})},
  Utilities:{formatDate:(d,z,format)=>format==='m'?'10':'1:10 AM'},
  ContentService:{MimeType:{JSON:'json'},createTextOutput:t=>({setMimeType:()=>JSON.parse(t)})}
 });
 vm.runInContext(source,ctx);
 const row={sheet:annual,date:'2026-12-31',number:371,values,notes};
 ctx.history=()=>[{...row}];
 ctx.day=()=> '2027-01-01';
 ctx.shotTime=(_,t)=>t?new Date('2027-01-01T03:00Z'):null;
 ctx.signature=(_,payload)=>payload;
 const date=m=>new Date(Date.parse('2027-01-01T09:00Z')+60000*m);
 f.preview=(value,m=0)=>ctx.midCycle(ss,date(m),{stage:'preview',value},'mock');
 f.commit=(value,p)=>ctx.midCycle(ss,new Date(Date.parse(p.measured_at)+1000),
  {stage:'commit',value,measured_at:p.measured_at,confirmation:p.confirmation},'mock');
 f.save=(v,m)=>f.commit(v,f.preview(v,m));
 f.last=()=>ctx.lastGlucose(ss,date(20));
 f.week=()=>ctx.careWeek(ss,date(20),30).days[1];
 f.pre=()=>ctx.writeGlucose(row,16,212,'Evening pre-shot',date(0),'preshot',ss,'2026-12-31 PM');
 return f;
}
test('first save creates the tab, repeat retains annual number and note, latest and history include repeat once',()=>{
 const f=fixture(),first=f.preview(160);
 assert.equal(f.created,false);
 assert.ok(f.commit(160,first).success);
 const note=f.notes[23];
 const second=f.preview(130,10);
 assert.match(second.message,/already contains 160.*130.*separate/);
 assert.equal(f.table.length,2);
 assert.ok(f.commit(130,second).success);
 assert.equal(f.commit(130,second).already_recorded,true);
 assert.equal(f.table.length,3);
 assert.equal(f.notes[23],note);assert.equal(f.values[23],'160');
 assert.equal(f.table[2].slice(1,6).join(),'130,2026-12-31 PM,6,370,Additional');
 assert.match(f.last().message,/130 at PM plus 6, logged at/);
 assert.equal(f.week().extra.length,1);
 assert.equal(f.week().extra[0].value,130);
 assert.equal(f.week().cycles.pm.readings[5],'160');
 assert.equal(f.week().logged.pm[6],Date.parse(first.measured_at));
});
test('a fresh confirmed identical retest is distinct, concurrent previews are invalidated',()=>{
 const f=fixture();f.save(122,0);
 const a=f.preview(122,4),b=f.preview(121,5);
 assert.ok(f.commit(122,a).success);
 assert.throws(()=>f.commit(121,b),/changed/);
 assert.equal(f.week().extra.length,1);
});
test('manual numeric original, changed cell, formulas, text and conflicting tab',()=>{
 const f=fixture();f.values[23]='190';
 const p=f.preview(141);
 f.values[23]='188';assert.throws(()=>f.commit(141,p),/changed/);
 f.formula='=188';assert.equal(f.preview(141).success,false);
 f.formula='';f.values[23]='HI';assert.equal(f.preview(141).success,false);
 assert.equal(f.created,false);
 f.values[23]='190';f.save(141,-10);assert.match(f.last().message,/141 at PM plus 6/);
 f.table[0][0]='Other';assert.throws(()=>f.preview(142),/headers/);
 assert.equal(f.table.length,2);
});
test('pre-shot mirror failure reports saved original, retries cannot overwrite',()=>{
 const f=fixture();f.error=true;
 const r=f.pre();assert.ok(r.success);assert.match(r.message,/unconfirmed/);
 assert.equal(f.values[15],'212');assert.equal(f.pre().already_recorded,true);
 assert.equal(f.table.length,1);
});
test('repeat write failure does not replace the annual reading',()=>{
 const f=fixture();f.save(155,0);f.error=true;
 assert.throws(()=>f.save(142,5),/unavailable/);
 assert.equal(f.values[23],'155');assert.equal(f.week().extra.length,0);
});
