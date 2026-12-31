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
