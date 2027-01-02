const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const crypto=require('node:crypto');
const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../Code.gs'),'utf8');
const zone='America/Los_Angeles';
const instant='2026-12-31T15:35:00.000Z';
const entry={action:'backdate',entry:'am_insulin',event_date:'2026-12-31',occurred_at:instant,confirmed_at:instant,value:2};
function formatDate(d,timeZone,pattern){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(d);
 const a=Object.fromEntries(parts.map(p=>[p.type,p.value]));
 const date=a.year+'-'+a.month+'-'+a.day,clock=a.hour+':'+a.minute+' '+a.dayPeriod;
 return {'yyyy-MM-dd':date,'h:mm a':clock,a:a.dayPeriod,H:String(Number(a.hour)%12+(a.dayPeriod==='PM'?12:0)),m:String(+a.minute),'MMMM d':'December 3'}[pattern]||date+' '+clock;
}
function fixture(compact=false){
 const props={TIMEZONE:zone,PWA_TOKEN:'mock',SIRI_TOKEN:'shortcut',SPREADSHEET_ID:'mock'};
 const cell={data:['',''],note:'Keep this',getNote(){return this.note},setNote(n){this.note=n},isPartOfMerge:()=>false,
   getFormulas:()=>[['','']],getNumberFormat:()=>'',getFormula:()=>'',isBlank(){return !this.data[0]},
   getValue(){return this.data[0]},setValue(x){this.data[0]=x},setValues([xs]){this.data=xs.map(x=>String(x).replace(/^'/,''))},
   getDisplayValues(){return [this.data]},getDisplayValue(){return String(this.data[0])}};
 const row={date:entry.event_date,values:Array(31).fill(''),notes:Array(31).fill(''),compact,number:12,sheet:{getRange:()=>cell,getSheetId:()=>12}};
 const ctx=vm.createContext({Utilities:{formatDate,base64EncodeWebSafe:b=>b.toString('base64url'),
    computeHmacSha256Signature:(v,k)=>crypto.createHmac('sha256',k).update(v).digest()},
   PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v})},
   LockService:{getScriptLock:()=>({tryLock:()=>true,hasLock:()=>true,releaseLock(){}})},
   ContentService:{MimeType:{JSON:'json'},createTextOutput:v=>({setMimeType:()=>JSON.parse(v)})},
   SpreadsheetApp:{openById:()=>({}),flush(){}},Date:class extends Date{constructor(...args){super(...(args.length?args:['2027-01-02T19:00Z']))}}});
 vm.runInContext(source,ctx);
 ctx.rowsForYear=()=>[row];
 const call=params=>ctx.handleRequest({postData:{contents:JSON.stringify({token:'mock',...params})}},()=>{});
 return {ctx,cell,call,row};
}
for(const compact of [false,true])test('prior year insulin saves event time and separate audit time, preserves notes and refuses replacement '+compact,()=>{
 const {cell,call}=fixture(compact);
 const result=call(entry);
 assert.equal(result.success,true,result.message);
 assert.match(result.message,/7:35 AM.*2026-12-31/);
 assert.match(cell.note,/Keep this\n/);
 assert.match(cell.note,/recorded 2027-01-02/);
 if(compact)assert.match(cell.note,/shot: 2026-12-31 AM 2 U at 7:35 AM/);
 else assert.equal(cell.data[1],'7:35 AM');
 assert.equal(call({...entry,value:3}).success,false);
 assert.equal(Number(cell.getValue()),2);
});
test('reject future, wrong cycle, missing confirmation, mismatched date, ambiguous hour, PWA skip and shortcut insulin',()=>{
 const {call,cell}=fixture();
 for(const change of [{entry:'pm_insulin'},{confirmed_at:null},{event_date:'2027-01-01'},{token:'shortcut'},
   {entry:'am_skip'},...['2027-01-04T15:00:00.000Z','2026-11-01T08:30:00.000Z'].map(occurred_at=>({occurred_at,confirmed_at:occurred_at,event_date:occurred_at.slice(0,10)}))]){
   assert.equal(call({...entry,...change}).success,false);
 }
 assert.ok(cell.isBlank());
 assert.equal(call({...entry,entry:'am_skip',token:'shortcut'}).success,true);
 assert.deepEqual(Array.from(cell.data),['SKIP','']);
});
test('historical remarks stay on the event day and retries do not append twice',()=>{
 const {call,cell}=fixture();
 const req={...entry,entry:'remarks',value:'Breakfast',request_id:'mock-remark-123456789'};
 assert.equal(call(req).success,true);
 assert.equal(call(req).already_recorded,true);
 assert.equal(cell.getValue(),'7:35 AM: Breakfast');
});
test('backdated glucose uses measurement for ordering and receipt for audit',()=>{
 const {call,cell,ctx}=fixture();
 let copy;
 ctx.readingLog=()=>({sheet:{appendRow:r=>copy=r}});
 assert.equal(call({...entry,entry:'am_preshot',value:120}).success,true);
 assert.equal(copy[6],Date.parse(instant));
 assert.ok(+copy[0]>copy[6]);
 assert.match(cell.note,/Measured 2026-12-31 7:35 AM/);
 assert.equal(call({...entry,entry:'am_preshot',value:121}).success,false);
 assert.equal(cell.getValue(),120);
});
test('overnight reading stays with prior PM despite subsequent injection, expires by preview age, revalidates',()=>{
 const {ctx,row,cell}=fixture();
 const now=new Date('2027-01-02T17:00Z'),at=new Date('2027-01-01T09:00Z');
 const morning={...row,date:'2027-01-01',values:Array(31).fill('')};
 morning.values[2]='2';morning.values[3]='8:00 AM';
 row.values[16]='2';row.values[17]='8:00 PM';
 ctx.history=()=>[morning,row];
 ctx.shotTime=(date,clock)=>new Date(clock==='8:00 PM'?'2027-01-01T04:00Z':'2027-01-01T16:00Z');
 const log={rows:[],sheet:{appendRow:r=>log.rows.push(r)}};
 ctx.readingLog=()=>log;
 const preview=ctx.midCycle({},now,{stage:'preview',value:150},'mock',at);
 assert.match(preview.message,/2026-12-31 PM.*PM plus 5/);
 const commit={...preview,value:150,stage:'commit'};
 const save=(time=now)=>ctx.midCycle({},time,commit,'mock',at);
 assert.throws(()=>save(new Date(+now+300001)),/expired/);
 row.values[16]='3';
 assert.throws(()=>save(),/changed/);
 row.values[16]='SKIP';
 assert.throws(()=>save(),/skips/);
 row.values[16]='2';
 assert.ok(cell.isBlank());
 assert.equal(save().success,true);
 assert.equal(save().success,false);
 assert.equal(log.rows.length,1);
});
test('clock-based language and no retroactive reminders after a late save',()=>{
 const {ctx,row}=fixture();
 const time=new Date(instant);
 const device={since:0,settings:{before:30,mid:6,mark:true,late:30,vial:28}};
 const due=m=>ctx.dueReminders_(device,{time,valid:true,cycle:'am',row},null,new Date(+time+m*60000));
 assert.match(due(360)[0].body,/\+6 glucose check.*7:35 AM/);
 assert.match(due(694)[0].body,/7:35 PM/);
 assert.match(due(721)[0].body,/12 hours and 1 minute.*morning shot at 7:35 AM/);
 assert.match(due(753)[0].body,/evening shot.*12 hours and 33 minutes/);
 row.notes[2]=ctx.entryAudit_(time,new Date(+time+695*60000));
 assert.equal(due(696).length,0);
 assert.equal(due(720).length,1);
});
