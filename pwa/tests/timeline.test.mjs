import {clientSource} from "../scripts/bundle.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const code=clientSource('reads','timeline');
const ctx=vm.createContext({});
vm.runInContext(code,ctx);
const blank=()=>({glucose:'',dose:'',time:'',readings:Array(11).fill('')});
const data=()=>({date:'2026-12-30',cycles:{am:blank(),pm:blank()}});
const now=Date.parse('2026-12-31T01:00Z');
test('order by Pacific time, retain multiline notes, and distinguish estimates from recorded times',()=>{
 const d=data(),c=d.cycles.am;
 Object.assign(c,{dose:'2',time:'7:30 AM',glucose:'216',glucoseTime:'7:22 AM'});
 c.readings[5]='178';c.readings[8]='191';
 d.glucose={success:true,message:'Last glucose reading was 191 at AM plus 9, logged at 4:19 PM today.'};
 const rows=ctx.timelineRows(d,{days:[],remarks:'8:05 AM: Ate breakfast\nSecond line\n1:45 PM: <b>Nap</b>'},now);
 assert.deepEqual(Array.from(rows,r=>r.at),[442,450,485,810,825,979]);
 assert.equal(rows[2].value,'Ate breakfast\nSecond line');
 assert.equal(rows[4].value,'<b>Nap</b>');
 assert.equal(rows[3].estimated,true);
 assert.equal(rows[5].estimated,false);
});
test('no made-up times for pre-shots, skips, incomplete doses, future estimates or manual notes',()=>{
 const d=data();
 Object.assign(d.cycles.am,{glucose:'200',dose:'skip'});
 d.cycles.am.readings[2]='90';
 d.cycles.pm.dose='2';
 let rows=ctx.timelineRows(d,{days:[],remarks:'handwritten'},now);
 assert.ok(rows.every(r=>r.at===null));
 assert.ok(rows.some(r=>r.value==='Skipped'));
 assert.ok(rows.some(r=>r.value==='Check sheet'));
 Object.assign(d.cycles.pm,{time:'7:30 PM'});
 d.cycles.pm.readings[9]='101';
 assert.equal(ctx.timelineRows(d,null,now).find(r=>r.label==='Mid-cycle · PM +10').at,null);
});
test('yesterday’s PM cycle crosses midnight, new year and daylight saving changes',()=>{
 for(const [date,prior,expected] of [['2027-01-01','2026-12-31',150],['2026-03-08','2026-03-07',210],['2026-11-01','2026-10-31',90]]){
  const pm={...blank(),dose:'2',time:'7:30 PM'};
  pm.readings[0]='123';pm.readings[6]='150';
  const rows=ctx.timelineRows({...data(),date},{days:[{}, {date:prior,cycles:{pm}}]},Date.parse(date+'T18:00Z'));
  assert.equal(rows.length,1);
  assert.equal(rows[0].at,expected);
  assert.equal(rows[0].estimated,true);
 }
});
test('closed journal makes no requests, ignores late responses and flags changed records',async()=>{
 const el={journal:{open:false},timeline:{},today:{}},d=data();
 let resolve,calls=0,draws=0;
 const c=vm.createContext({config:true,scope:'demo',$:id=>el[id],document:{},clockDay:()=>d.date,d,
  request:()=>{calls++;return new Promise(r=>resolve=r)}});
 vm.runInContext(code+';journalData=d',c);
 c.drawJournal=()=>draws++;
 await c.loadJournal();assert.equal(calls,0);
 el.journal.open=true;
 const first=c.loadJournal();
 el.journal.open=false;await c.loadJournal();
 resolve({success:true,date:d.date,days:[d]});await first;
 assert.equal(draws,1);
 el.journal.open=true;
 const second=c.loadJournal(),other=data();other.cycles.am.dose='1';
 resolve({success:true,date:d.date,days:[other]});await second;
 assert.match(el.today.textContent,/sheet changed/);
 const third=c.loadJournal();resolve({success:false});await third;
 assert.match(el.today.textContent,/incomplete/);
});
test('a repeat after midnight appears today without moving its original across midnight',()=>{
 const pm=blank();pm.readings[4]='121';
 const old={date:'2026-12-29',cycles:{pm},logged:{pm:{5:Date.parse('2026-12-30T07:55Z')}},
  extra:[{key:'pm',hour:5,value:121,at:Date.parse('2026-12-30T08:05Z')}]};
 const rows=ctx.timelineRows(data(),{days:[data(),old]},now);
 assert.equal(rows.length,1);assert.equal(rows[0].at,5);assert.equal(rows[0].estimated,false);
});
