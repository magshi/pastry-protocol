const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const state={SIRI_TOKEN:'s',PWA_TOKEN:'w',API_TOKEN:'old'};
const props={getProperty:k=>state[k],setProperty:(k,v)=>state[k]=v};
const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>props},Utilities:{formatDate:()=> '3:00 PM'},SpreadsheetApp:{flush(){}},ContentService:{MimeType:{JSON:'json'},createTextOutput:t=>({setMimeType:()=>JSON.parse(t)})}});
vm.runInContext(require('node:fs').readFileSync('Code.gs','utf8'),ctx);
test('independent revocation, missing tokens rejected',()=>{
 assert.equal(ctx.clientFor('s',props),'siri'); assert.equal(ctx.clientFor('w',props),'pwa');
 delete state.API_TOKEN; for(const v of ['old',null,undefined,'']) assert.equal(ctx.clientFor(v,props),'');
});
test('separate rate windows',()=>{
 for(let i=0;i<60;i++)assert.ok(ctx.admit(props,'pwa',60000));
 assert.ok(!ctx.admit(props,'pwa',60000));assert.ok(ctx.admit(props,'siri',60000));assert.ok(ctx.admit(props,'pwa',120000));
});
test('today returns both cycles without remarks',()=>{
 const values=Array.from({length:31},(_,i)=>String(i+1));
 const r=ctx.todayStatus({values,date:'2026-01-01'});
 assert.equal(r.cycles.am.glucose,'2');assert.equal(r.cycles.pm.readings[10],'29');assert.ok(!JSON.stringify(r).includes('"31"'));
});
test('remark replay blocked and prior text preserved',()=>{
 let value='Prior';const row={sheet:{getRange:()=>({isPartOfMerge:()=>false,getFormula:()=>'',getValue:()=>value,setValue:v=>value=v})}};
 const save=()=>ctx.appendRemark(row,'Lunch',new Date(),'0123456789abcdef');
 assert.ok(save().success);assert.ok(save().already_recorded);assert.equal(value,'Prior\n3:00 PM: Lunch');
});
