import {clientSource} from '../scripts/bundle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

for (const days of [7,14,30]) test('open journal shares the '+days+'-day chart read and retries after failure',async()=>{
  const el={week:{open:true},journal:{open:true},weekData:{replaceChildren(){}}};
  const calls=[],cycle={readings:[]},summary={success:true,message:'ok'};
  const ctx=vm.createContext({
    config:true,document:{hidden:false},clockDay:()=>'2026-12-30',$:id=>el[id]??={},
    summary(){},showCycles(){},localStorage:{},navigator:{onLine:true},
    request:async (action,value,config,extra)=>{
      calls.push(action==='today'?action:extra.days);
      if(action==='today')return {success:true,date:'2026-12-30',cycles:{am:cycle,pm:cycle},glucose:summary,insulin:summary};
      return {success:false,message:'Sheet busy.'};
    }
  });
  vm.runInContext(clientSource('reads','history','cache','timeline','dashboard')+';period='+days,ctx);
  ctx.drawJournal=()=>{};
  await ctx.refreshInside();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['today',days]);
  assert.match(el.today.textContent,/Timeline incomplete/);
  assert.match(el.weekState.textContent,/sheet is busy/);
  await ctx.loadJournal();
  assert.deepEqual(calls,['today',days,7]);
});

test('a superseded read cannot clear its replacement or leak across accounts or days',async()=>{
  const finish=[];
  let day=1;
  const ctx=vm.createContext({scope:'a',clockDay:()=>day,config:true,request:()=>new Promise(r=>finish.push(r))});
  vm.runInContext(clientSource('reads'),ctx);
  const old=ctx.readHistory(7);
  ctx.resetHistoryReads();
  const current=ctx.readHistory(7);
  assert.notEqual(old,current);
  finish[0]();await old;
  assert.equal(ctx.readHistory(7),current);
  ctx.scope='b';
  const next=ctx.readHistory(7);
  assert.notEqual(next,current);
  day++;
  assert.notEqual(ctx.readHistory(7),next);
  finish.forEach(resolve=>resolve());
  await current;
  assert.equal(finish.length,4);
});

test('resume over midnight schedules one read after a busy operation',async()=>{
  let refreshes=0,invalidations=0;
  const ctx=vm.createContext({
    config:true,busy:false,queueMicrotask,currentDay:'yesterday',clockDay:()=>'today',
    document:{hidden:true,querySelectorAll:()=>[]},$:()=>({}),journalDate:()=>'Today',
    invalidate(){invalidations++},refresh(){refreshes++},syncScene(){},elapsed(){},
    showCycles(){},clearWeek(){},clearJournal(){},resetHistoryReads(){}
  });
  vm.runInContext(clientSource('api','lifecycle'),ctx);
  ctx.setBusy(true);
  ctx.visibilityChanged();
  ctx.updateClock();
  assert.equal(invalidations,0);
  ctx.document.hidden=false;
  ctx.visibilityChanged();
  ctx.updateClock();
  assert.equal(invalidations,1);
  assert.equal(refreshes,0);
  ctx.setBusy(false);
  await Promise.resolve();
  assert.equal(refreshes,1);
  ctx.updateClock();
  assert.equal(refreshes,1);
});

test('rapid chart changes share one read and return only the requested window',async()=>{
 let calls=0,finish;
 const c=vm.createContext({scope:'a',clockDay:()=>1,config:true,
  request:()=>{calls++;return new Promise(resolve=>finish=resolve)}});
 vm.runInContext(clientSource('reads'),c);
 const chart=c.readHistory(30),week=c.readHistory(7),journal=c.readHistory(7,true),fortnight=c.readHistory(14);
 assert.equal(calls,1);
 finish({success:true,days:Array.from({length:30},(_,i)=>i)});
 assert.equal((await week).days.at(-1),6);
 assert.equal((await fortnight).days.length,14);
 assert.equal((await chart).days.length,30);
 assert.equal((await journal).days.length,30);
 const fresh=c.readHistory(7);
 assert.equal(calls,2);
 finish({success:false,message:'Offline'});
 assert.equal((await fresh).success,false);
});

test('a late December response cannot replace January history',async()=>{
 let finish,day='2026-12-31';
 const el={week:{open:true},weekState:{},weekData:{replaceChildren(){},append(v){this.value=v}}};
 const ctx=vm.createContext({$:id=>el[id],document:{hidden:false},config:true,clockDay:()=>day,
  readHistory:()=>new Promise(r=>finish=r)});
 vm.runInContext(clientSource('history'),ctx);
 ctx.weekChart=days=>days[0];
 const stale=ctx.loadWeek(),old=finish;
 day='2027-01-01';
 const next=ctx.loadWeek();
 finish({success:true,date:day,days:Array(7).fill('new')});await next;
 old({success:true,date:'2026-12-31',days:Array(7).fill('stale')});await stale;
 assert.equal(el.weekData.value,'new');
});
