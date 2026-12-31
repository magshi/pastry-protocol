const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const source=readFileSync('Code.gs','utf8');

function fixture(){
 const writes=[];
 const values=Array(31).fill('');
 values[16]='1.25';values[17]='7:00 PM';
 const cell={isPartOfMerge:()=>false,getFormula:()=>"",isBlank:()=>!values[23],getDisplayValue:()=>values[23]};
 const sheet={getSheetId:()=>7,getRange:(r,c)=>{
   assert.deepEqual([r,c],[371,24]);
   return cell;
 }};
 const row={sheet,values,date:'2026-12-31',number:371};
 const now=new Date('2027-01-01T09:00:00Z');
 const ctx=vm.createContext({
   ContentService:{MimeType:{JSON:'json'},createTextOutput:t=>({setMimeType:()=>JSON.parse(t)})},
   PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})},
   Utilities:{formatDate:()=> '1:00 AM'}
 });
 vm.runInContext(source,ctx);
 ctx.history=()=>[row];
 ctx.day=()=> '2027-01-01';
 ctx.shotTime=()=>new Date('2027-01-01T03:00:00Z');
 ctx.signature=(_,payload)=>payload;
 ctx.writeGlucose=(target,col,value)=>{writes.push([target.date,col,value]);return {success:true}};
 const preview=ctx.midCycle({getSheetByName:()=>null},now,{stage:'preview',value:140},'mock');
 assert.match(preview.message,/PM plus 6/);
 assert.equal(writes.length,0);
 const commit=(offset=1000,value=140)=>ctx.midCycle({getSheetByName:()=>null},new Date(+now+offset),{
  stage:'commit',value,measured_at:preview.measured_at,confirmation:preview.confirmation
 },'mock');
 return {commit,writes,values};
}
test('January 1 overnight commit targets December 31 PM +6',()=>{
 const {commit,writes}=fixture();
 assert.ok(commit().success);
 assert.deepEqual(writes,[['2026-12-31',24,140]]);
});
test('expired, future and changed previews cannot write',()=>{
 const {commit,writes,values}=fixture();
 for(const offset of [-1,300001])assert.throws(()=>commit(offset),/expired/);
 assert.throws(()=>commit(1000,141),/changed/);
 values[16]='2';
 assert.throws(()=>commit(),/changed/);
 values[16]='SKIP';
 assert.throws(()=>commit(),/No recent/);
 assert.equal(writes.length,0);
});
test('manual entry after preview wins, including identical values',()=>{
 const {commit,writes,values}=fixture();
 values[23]='140';
 assert.equal(commit().already_recorded,true);
 values[23]='150';
 assert.throws(()=>commit(),/changed/);
 assert.equal(writes.length,0);
});
