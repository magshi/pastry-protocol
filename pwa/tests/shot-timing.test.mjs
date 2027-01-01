import {clientSource} from '../scripts/bundle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const code=clientSource('timeline','dashboard');
const c=vm.createContext({});
vm.runInContext(code,c);
function row(clock='7:30 AM',when='today',date='2027-01-01'){
 const cycles={am:{dose:'',time:''},pm:{dose:'',time:''}};
 if(when==='today')cycles[clock.slice(-2).toLowerCase()]={dose:'2.50',time:clock};
 return {date,cycles,success:true,insulin:{success:true,message:'Last recorded insulin was 2.5 units at '+clock+' '+when+'.'}};
}
const at=(r,iso)=>c.shotTiming(r,Date.parse(iso));
test('actual shot time drives both sides before, at and past 12 hours',()=>{
 const r=row();
 const t=at(r,'2027-01-01T16:00:00-08:00');
 assert.equal(t.cycle,'AM +8.5');
 assert.equal(t.value,'3h 30m');
 assert.equal(t.label,'Until 7:30 PM shot');
 assert.equal(at(r,'2027-01-01T19:29:58-08:00').value,'1m');
 assert.equal(at(r,'2027-01-01T19:30:00-08:00').label,'12h mark');
 const late=at(r,'2027-01-01T20:14:00-08:00');
 assert.equal(late.value,'44m');
 assert.equal(late.cycle,'AM +12h 44m');
 assert.equal(late.label,'Past 12h · 7:30 PM');
 const next=at(row('8:15 PM'),'2027-01-01T20:15:00-08:00');
 assert.equal(next.label,'Until 8:15 AM shot');
 assert.equal(next.cycle,'PM +0');
});
test('previous PM survives New Year and runs late into the morning',()=>{
 const r=row('8:15 PM','yesterday');
 assert.equal(at(r,'2027-01-01T00:15:00-08:00').cycle,'PM +4');
 assert.equal(at(r,'2027-01-01T09:00:00-08:00').value,'45m');
 assert.equal(at(r,'2027-01-01T21:00:00-08:00'),null);
});
test('today and overnight skips never reuse the previous injection',()=>{
 const r=row('7:30 PM','yesterday');
 for(const day of ['yesterday','today']){
  r.insulin.message='Latest insulin entry: evening cycle '+day+' was skipped. Previous recorded shot: 2.5 units at 7:30 AM today.';
  if(day==='today')r.cycles.pm.dose='SKIP';
  const result=at(r,'2027-01-01T20:00:00-08:00');
  assert.equal(result.skip,'Evening shot skipped · '+day);
  assert.equal(result.cycle,undefined);
  assert.equal(result.value,undefined);
 }
 r.cycles.pm.time='7:30 PM';
 assert.equal(at(r,'2027-01-01T20:00:00-08:00'),null);
});
test('DST uses elapsed hours and rejects ambiguous or nonexistent shots',()=>{
 for(const [date,offset,target] of [['2027-03-14','-07:00','8:30 AM'],['2027-11-07','-08:00','6:30 AM']]){
  const time=date+'T04:00:00'+offset;
  assert.equal(at(row('7:30 PM','yesterday',date),time).label,'Until '+target+' shot');
  assert.equal(at(row(offset==='-07:00'?'2:15 AM':'1:15 AM','today',date),time),null);
 }
});
test('fail closed for missing, contradictory, future and unrecognized records',()=>{
 const now='2027-01-01T13:00:00-08:00';
 for(const change of [r=>r.success=false,r=>r.insulin.success=false,r=>r.insulin.message='unknown',
  r=>r.cycles.pm.dose='skip',r=>r.cycles.am.dose='0',r=>r.cycles.am.time='',r=>r.date='2026-12-31']){
  const r=row();change(r);assert.equal(at(r,now),null);
 }
 assert.equal(at(row('2:30 PM'),now),null);
});
test('only fresh reads show timing and failed refreshes or unresolved saves hide it',async()=>{
 const nodes={recovery:{hidden:true}},$=id=>nodes[id]??={};
 const now=Date.parse('2027-01-01T16:00:00-08:00');
 const response={...row(),glucose:{success:true,message:'reading'}};
 for(const cycle of Object.values(response.cycles))cycle.readings=[];
 const ctx=vm.createContext({$,Date:class extends Date{static now(){return now}},
  request:async()=>response,summary(){},showCycles(){},resetHistoryReads(){},clearWeek(){},
  cached:()=>null,vialLabel:()=>'',scope:'',clockDay:()=>response.date,invalidate(){}});
 vm.runInContext(code,ctx);
 await ctx.refreshInside();
 assert.equal(nodes.shotTiming.hidden,false);
 assert.equal(nodes.cycleAge.textContent,'AM +8.5');
 nodes.recovery.hidden=false;
 await ctx.refreshInside();
 assert.equal(nodes.shotTiming.hidden,true);
 nodes.recovery.hidden=true;
 await ctx.refreshInside();
 assert.equal(nodes.shotTiming.hidden,false);
 ctx.request=async()=>{throw Error('offline')};
 const pending=ctx.refreshInside();
 assert.equal(nodes.shotTiming.hidden,true);
 await pending;
 assert.equal(nodes.shotTiming.hidden,true);
});
