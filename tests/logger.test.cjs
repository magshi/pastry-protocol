const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname,'..','Code.gs'),'utf8');
function context(props = {}) {
  const ctx = vm.createContext({
    PropertiesService: {getScriptProperties:()=>({getProperty:k=>props[k]||null})},
    ContentService: {MimeType:{JSON:'json'},createTextOutput:body=>({setMimeType:()=>JSON.parse(body)})},
    console
  });
  vm.runInContext(source,ctx);
  return expression=>vm.runInContext(expression,ctx);
}
test('configuration is read from script properties',()=>{
  const run=context({SPREADSHEET_ID:'example-id',TIMEZONE:'America/New_York'});
  assert.equal(run('spreadsheetId()'),'example-id');
  assert.equal(run('timezone()'),'America/New_York');
});
test('missing spreadsheet configuration fails closed',()=>{
  assert.throws(()=>context()('spreadsheetId()'),/Configure SPREADSHEET_ID/);
});
test('unauthenticated requests cannot reach spreadsheet services',()=>{
  const run=context({API_TOKEN:'fictional-secret'});
  const result=run("doPost({postData:{contents:JSON.stringify({token:'fictional-secret',action:'last_insulin'})}})");
  assert.equal(result.success,false);
  assert.match(result.message,/Unauthorized/);
});
test('glucose requires positive whole numbers',()=>{
  const run=context();
  assert.equal(run('glucose(123)'),123);
  for(const input of ['0','-1','1.5','null','true','""']) assert.throws(()=>run('glucose('+input+')'));
});
test('fractional insulin doses accepted; malformed values rejected',()=>{
  const run=context();
  assert.equal(run('positive(1.25,"dose")'),1.25);
  for(const input of ['0','-1','null','true','"0x10"','"1e3"']) assert.throws(()=>run('positive('+input+',"dose")'));
});
test('previous day handles year and leap boundaries',()=>{
  const run=context();
  assert.equal(run('previousDay("2027-01-01")'),'2026-12-31');
  assert.equal(run('previousDay("2028-03-01")'),'2028-02-29');
});
test('stale record warning threshold',()=>{
  const run=context();
  assert.equal(run('ageWarning(new Date(0),new Date(86399999))'),'');
  assert.match(run('ageWarning(new Date(0),new Date(86400000))'),/1 day old/);
});
test('skip and occupied-dose descriptions are clear',()=>{
  const run=context();
  assert.equal(run('describeInsulin("SKIP","")'),'marked as skipped');
  assert.equal(run('describeInsulin("1.25","7:00 AM")'),'1.25 units at 7:00 AM');
});
test('overview falls back for missing readings and keeps incomplete insulin distinct from missing glucose',()=>{
 const run=context();
 const data=run(`
 let calls=0;
 day=()=> '2027-01-01';
 history=()=>{calls++;const values=Array(31).fill('');values[2]='2';values[30]='private text';return [{values,date:day()}]};
 const output=overview({getSheetByName:()=>null},new Date());
 ({calls,output})`);
 assert.equal(data.calls,2);
 assert.equal(data.output.success,true);
 assert.equal(data.output.glucose.success,false);
 assert.match(data.output.insulin.message,/incomplete/);
 assert.ok(!JSON.stringify(data).includes('private text'));
 assert.throws(()=>run('history=()=>[];overview({getSheetByName:()=>null},new Date())'),/annual tab/);
});
test('ignore adjacent-year padding and refuse duplicate dates',()=>{
 const run=context();
 run(`const dates=['2027-01-01','2026-01-01'];
 yearSheet=()=>({getLastRow:()=>8,getRange:()=>({getValues:()=>dates.map(d=>[d]),getDisplayValues:()=>dates.map(d=>[d])})});
 cellDay=d=>d;`);
 assert.equal(run('rowsForYear({},2027).length'),1);
 assert.throws(()=>run('dates[1]=dates[0];rowsForYear({},2027)'),/Duplicate date/);
});
test('care week crosses January 1 and only includes remarks from today',()=>{
 const run=context();
 const result=run(`
 day=()=> '2027-01-01';
 history=()=>['2027-01-01','2026-12-31'].map((date,i)=>{
  const values=Array(31).fill('');values[30]=i?'older note':'current note';values[28]='123';
  return {date,values};
 });
 careWeek({getSheetByName:()=>null},new Date())`);
 assert.equal(result.days.length,7);
 const twoWeeks=run('careWeek({getSheetByName:()=>null},new Date(),14)');
 assert.equal(twoWeeks.days.length,14);
 assert.equal(twoWeeks.days[13].date,'2026-12-19');
 assert.equal(run('careWeek({getSheetByName:()=>null},new Date(),30)').days[29].date,'2026-12-03');
 assert.equal(run('careWeek({getSheetByName:()=>null},new Date(),31)').days.length,7);
 assert.equal(result.days[1].date,'2026-12-31');
 assert.equal(result.days[1].cycles.pm.readings[10],'123');
 assert.equal(result.days[2].missing,true);
 assert.equal(result.remarks,'current note');
 assert.ok(!JSON.stringify(result).includes('older note'));
 const report=run('careWeek({getSheetByName:()=>null},new Date(),7,true)');
 assert.equal(report.report,true);
 assert.equal(report.days[1].remarks,'older note');
 assert.equal(report.days[2].remarks,undefined);
});
test('a request crossing sheet midnight releases the lock without accessing a row',()=>{
 const run=context({PWA_TOKEN:'test',SPREADSHEET_ID:'mock'});
 const result=run(`
 let released=false;
 LockService={getScriptLock:()=>({tryLock(){return true},hasLock:()=>true,releaseLock(){released=true}})};
 admit=()=>true;
 SpreadsheetApp={openById:()=>({})};
 day=()=> '2027-01-01';
 const outcome=handleRequest({postData:{contents:JSON.stringify({
  token:'test',action:'am_insulin',value:1,expected_date:'2026-12-31'
 })}},()=>{});
 ({outcome,released})`);
 assert.equal(result.outcome.success,false);
 assert.match(result.outcome.message,/date changed/);
 assert.equal(result.released,true);
});
test('overview shows a pre-shot time only from a matching note',()=>{
 const run=context();
 const times=run(`
 const date='2026-12-30',at=new Date('2026-12-30T15:24:00Z');
 day=()=>date;
 Utilities={formatDate:(d,z,f)=>f==='a'?'AM':'7:24 AM'};
 const values=Array(31).fill(''),notes=Array(31).fill('');
 const row={date,values,notes};
 values[1]='123';values[15]='234';
 notes[1]=readingNote(row,2,123,at,'preshot');
 history=()=>[row];
 const now=new Date('2026-12-30T17:00:00Z');
 const first=overview({getSheetByName:()=>null},now).preshotTimes;
 values[1]='124';
 [first,overview({getSheetByName:()=>null},now).preshotTimes]`);
 assert.deepEqual(Array.from(times),[{am:'7:24 AM'},{}]);
});
test('read raw dates only and resolve the sheet timezone once per tab',()=>{
 const run=context();
 const result=run(`
 let lookups=0,rawWidth=0;
 const dates=['2026-01-02','2026-01-01'];
 const sheet={getLastRow:()=>8,getRange:(r,c,n,w)=>({
   getValues(){rawWidth=w;return dates.map(d=>[new Date(d)])},
   getDisplayValues:()=>dates.map(d=>[d,'123'])
 })};
 yearSheet=()=>sheet;
 Utilities={formatDate:(d,z)=>z==='UTC'?d.toISOString().slice(0,10):''};
 const rows=rowsForYear({getSpreadsheetTimeZone(){lookups++;return 'UTC'}},2026);
 ({lookups,rawWidth,rows})`);
 assert.equal(result.lookups,1);
 assert.equal(result.rawWidth,1);
 assert.equal(result.rows[1].values[1],'123');
});
test('sparse glucose history retains overnight readings and avoids parsing old cycles',()=>{
 const run=context();
 const result=run(`
 const make=(date,col)=>{const values=Array(31).fill('');if(col)values[col-1]=col+'';return {date,values}};
 let parsed=[];
 shotTime=(date,text)=>{if(!text)return null;parsed.push(date);return new Date(date+(text.includes('PM')?'T21:00Z':'T07:00Z'))};
 glucoseMessage=x=>x.label;
 const out=glucoseSummary([make('2027-02-01'),make('2027-01-01',2),make('2026-12-31',29),make('2026-01-01',2)],new Date('2027-02-01'));
 ({parsed,out})`);
 assert.equal(result.out.message,'PM plus 11');
 assert.equal(result.parsed.length,2);
});
test('latest insulin scan preserves skipped cycles and stops at the preceding shot',()=>{
 const run=context();
 const result=run(`
 const values=Array(31).fill('');values[16]='SKIP';values[2]='2';values[3]='7:00 AM';
 shotTime=(date,text)=>text?new Date(0):null;
 events([{values,date:'2027-01-02'},{get values(){throw Error('too far')}}],new Date(),true)`);
 assert.equal(result.length,2);
 assert.ok(result[0].skip && result[1].valid);
});
test('dashboard reads seven rows of values and notes and skips the older tab',()=>{
 const run=context();
 const r=run(`
 day=()=> '2026-12-30';
 cellDay=d=>d;
 const dates=Array.from({length:31},(_,i)=>['2026-12-'+String(i+1).padStart(2,'0')]);
 const reads=[],tabs=[];
 yearSheet=(_,year)=>{tabs.push(year);return {getLastRow:()=>37,getRange:(first,col,count,width)=>{
  const grid=dates.slice(first-7,first-7+count);
  return {getValues:()=>grid,getDisplayValues:()=>{
    if(width===1)return grid;
    reads.push(['values',first,count]);
    return grid.map(([date])=>{const v=Array(31).fill('');v[0]=date;v[1]='120';v[2]='1';return v});
   },getNotes:()=>{reads.push(['notes',first,count]);return grid.map(([date])=>[date])}};
 }}};
 const rows=dashboardHistory({},new Date());
 JSON.stringify({tabs,reads,size:rows.length,note:rows[0].notes[0],date:rows[0].values[0]})`);
 assert.deepEqual(JSON.parse(r),{tabs:[2026],reads:[['values',30,7],['notes',30,7]],size:7,note:'2026-12-30',date:'2026-12-30'});
 assert.throws(()=>run('dates[1]=dates[0];dashboardHistory({},new Date())'),/Duplicate date/);
});
test('January window reads both years and caps history at the requested dates',()=>{
 const run=context();
 const r=run(`
 day=()=> '2027-01-02';
 const calls=[];
 rowsForYear=(_,year,required,notes,window)=>{calls.push([year,notes,window.from,window.to]);return []};
 history({},new Date(),false,14);
 JSON.stringify(calls)`);
 assert.deepEqual(JSON.parse(r),[2027,2026].map(y=>[y,false,'2026-12-20','2027-01-02']));
});
test('sparse and skip-only recent records fall back to full history',()=>{
 for(const [dose,date] of [['SKIP','2027-01-02'],['0','2027-01-02'],['2','2026-12-27']]){
  const run=context();
  const r=run(`
   day=()=> '2027-01-02';
   const values=Array(31).fill('');values[2]='${dose}';
   const bg=Array(31).fill('');bg[1]='127';
   history=(_,now,notes,days)=>days?[{date:day(),values},{date:'${date}',values:bg}]:['full'];
   dashboardHistory({},new Date())[0]`);
  assert.equal(r,'full');
 }
});
test('vial banners use the next physical row, ignore remarks and reject missing dates',()=>{
 const run=context();
 run(`
 cellDay=d=>/^\\d{4}-\\d{2}-\\d{2}$/.test(d)?d:'';
 const marker=['','NEW LANTUS VIAL OPENED'];
 const rows=[marker,['2026-04-01'],['',' New  Lantus vial opened! '],['2026-07-01'],
  ['2026-08-01','', 'new vial'],marker,['2026-12-31']];
 const opened=()=>vialStart(rows,null,'UTC','2026-12-30')`);
 assert.equal(run('opened()'),'2026-07-01');
 assert.equal(run("rows.push(marker,[''],['2026-11-01']);opened()"),null);
 assert.equal(run("vialStart([['','New vial for PM shot'],['2026-01-01']],null,'UTC','2026-12-30')"),'');
});
test('dashboard reuses the date scan for vial markers, with older year fallback',()=>{
 const run=context();
 run(`
 const dates=[['','NEW LANTUS VIAL OPENED'],['2026-12-20','100'],['2026-12-30','125']];
 const ss={getSpreadsheetTimeZone:()=> 'UTC'};
 day=()=> '2026-12-30';
 cellDay=d=>d;
 const widths=[];
 yearSheet=(_,year)=>({getLastRow:()=>9,getRange:(first,col,count,width)=>{
  widths.push(width);
  const grid=year===2026?dates:[['','NEW LANTUS VIAL OPENED'],['2025-12-30','130']];
  return {getValues:()=>grid,getDisplayValues:()=>width===2?grid:[Array(31).fill('')],getNotes:()=>[[]]};
 }});
 const readVial=()=>{const vial={opened:''};history(ss,new Date(),true,7,vial);return vial.opened}`);
 assert.equal(run('readVial()'),'2026-12-20');
 assert.equal(run('widths.join()'),'2,31');
 assert.equal(run("dates[0][1]='';readVial()"),'2025-12-30');
});

test('month history projects verified timestamps and multiple vial dates without private notes',()=>{
 const run=context();
 const r=run(`
 day=()=> '2027-01-01';
 const v=Array(31).fill(''),notes=Array(31).fill('');
 v[23]='178';
 notes[23]='secret\\nSiri Logger v2: '+JSON.stringify({at:'2027-01-01T08:35:00Z',date:'2026-12-31',col:24,value:178,kind:'mid_cycle'});
 const openings=[];
 cellDay=d=>d;
 vialStart([['','NEW LANTUS VIAL OPENED'],['2026-12-31'],['','new lantus vial opened'],['2027-01-01']],null,'UTC','2027-01-01',openings);
 history=(_,now,includeNotes,count,vial)=>{
  if(!includeNotes||count!==30)throw Error('window');
  vial.openings=openings;
  return ['2027-01-01','2026-12-31'].map(date=>({date,values:v,notes}));
 };
 careWeek({getSheetByName:()=>null},new Date('2027-01-01T19:00:00Z'),30)`);
 assert.equal(r.days.length,30);
 assert.ok(r.days[0].vialOpened&&r.days[1].vialOpened);
 assert.equal(r.days[1].logged.pm[6],Date.parse('2027-01-01T08:35:00Z'));
 assert.equal(r.days[0].logged.pm[6],null);
 assert.ok(!JSON.stringify(r).includes('secret'));
});

test('Siri and app contending for one insulin slot cannot both record it',()=>{
 const run=context({PWA_TOKEN:'app',SIRI_TOKEN:'voice',SPREADSHEET_ID:'mock'});
 const result=run(`
 let locked=false,writes=0,overlap;
 const slot=['',''];
 LockService={getScriptLock:()=>{let held=false;return {
   tryLock(){if(locked)return false;held=locked=true;return true},
   hasLock:()=>held,releaseLock(){held=locked=false}
 }}};
 admit=()=>true;
 SpreadsheetApp={openById:()=>({}),flush(){}};
 day=()=> '2027-01-01';
 Utilities={formatDate:(_,zone,f)=>f==='H'?'7':f==='m'?'30':'7:30 AM'};
 shotTime=()=>new Date(1);
 const submit=token=>handleRequest({postData:{contents:JSON.stringify({
  token,action:'am_insulin',value:1,expected_date:day()
 })}},()=>{});
 findRow=()=>({number:7,sheet:{getRange:()=>({
   isPartOfMerge:()=>false,getFormulas:()=>[['','']],isBlank:()=>!slot[0],getNumberFormat:()=>'h:mm AM/PM',getDisplayValues:()=>[slot],
   setValues(){writes++;overlap=submit('voice');slot[0]='1';slot[1]='7:30 AM'}
 })}});
 const app=submit('app'),retry=submit('voice');
 ({app,overlap,retry,writes,locked})`);
 assert.ok(result.app.success);assert.match(result.overlap.message,/Sheet busy/);
 assert.equal(result.retry.already_recorded,true);
 assert.equal(result.writes,1);assert.equal(result.locked,false);
});
test('partial layouts mixing weight and missing times are rejected',()=>{
 const run=context();
 run(`
 const hours=Array.from({length:11},(_,i)=>'+'+(i+1));
 const header=['Date','AMPS','Units',...hours,'PMPS','Units',...hours,'Weight (lbs)','Remarks'];
 const sheet={getMaxColumns:()=>header.length,getRange:()=>({getDisplayValues:()=>[header]})};
 const ss={getSheetByName:name=>name==='2027'?sheet:null};
 `);
 assert.throws(()=>run('yearSheet(ss,2027)'),/layout/);
 run("header.splice(3,0,'Time')");
 assert.throws(()=>run('yearSheet(ss,2027)'),/layout/);
 run("header.splice(17,0,'Time')");
 assert.ok(run("yearSheet(ss,2027)===sheet"));
});
