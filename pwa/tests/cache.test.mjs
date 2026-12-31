import {clientSource} from "../scripts/bundle.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const code=clientSource('reads','cache','timeline','dashboard');
test('cache requires same connection, date and age under a day',()=>{
 const c=vm.createContext({});vm.runInContext(code,c);
 const x={at:100,day:'day',scope:'abc'};
 assert.ok(c.recent(x,110,'day','abc'));
 for(const args of [[99,'day','abc'],[86400100,'day','abc'],[110,'other','abc'],[110,'day','xyz'],[110,'day','']])assert.ok(!c.recent(x,...args));
});
test('reload shows saved values until reads settle, then reports unsupported today',async()=>{
 let stored,fail=false;
 const el={},cycle={readings:[],dose:'2',time:'7:30 AM',glucose:'123'};
 const c=vm.createContext({clearWeek(){},clockDay:()=>'day',$:id=>el[id]??={},summary(){},showCycles(){},
 localStorage:{getItem:()=>stored,setItem:(_,s)=>stored=s,removeItem:()=>stored=null},
 request:async a=>a==='today'?(fail?{success:false,message:'Unknown action.'}:{success:true,date:'day',cycles:{am:cycle,pm:cycle}}):{success:true,message:a,token:'secret'}});
 vm.runInContext(code+';scope="id"',c);
 const first=c.refreshInside();assert.match(el.notice.textContent,/Checking/);await first;
 assert.ok(!stored.includes('secret'));fail=true;
 const next=c.refreshInside();assert.match(el.notice.textContent,/Last updated/);assert.equal(el.lastGlucose.textContent,'last_glucose');
 await next;assert.match(el.notice.textContent,/Couldn’t verify/);assert.ok(!JSON.parse(stored).today);
});
test('one read refreshes a modern dashboard, including a failed summary',async()=>{
 const calls=[],el={},cycle={readings:Array(11).fill(''),glucose:'',dose:'',time:''};
 const c=vm.createContext({clearWeek(){},clockDay:()=>'day',$:id=>el[id]??={},summary(){},showCycles(){},
 request:async a=>{calls.push(a);return {success:true,date:'day',cycles:{am:cycle,pm:cycle},
 glucose:{success:true,message:'reading'},insulin:{success:false,message:'check'}}}});
 vm.runInContext(code,c);await c.refreshInside();
 assert.deepEqual(calls,['today']);
 assert.equal(el.lastGlucose.textContent,'reading');
 assert.equal(el.lastInsulin.textContent,'check');
 assert.match(el.notice.textContent,/verified/);
});
test('legacy reads share a deadline and stop after timeout',async()=>{
 const deadlines=[],el={};
 const c=vm.createContext({clearWeek(){},clockDay:()=>'day',$:id=>el[id]??={},summary(){},showCycles(){},
 request:async(a,v,cfg,extra,deadline)=>{
  deadlines.push(deadline);
  if(a==='today')return {success:false,message:'Unknown action.'};
  throw Error('Request timed out');
 }});
 vm.runInContext(code,c);await c.refreshInside();
 assert.equal(deadlines.length,2);
 assert.ok(Number.isFinite(deadlines[0]));
 assert.equal(deadlines[0],deadlines[1]);
 assert.match(el.setupStatus.textContent,/timed out/);
});
test('a failed dashboard read stops summary and history fan-out',async()=>{
 for(const message of ['Sheet busy. Refresh in a moment.','Unable to complete the request.','Unauthorized request.']){
  const calls=[],el={week:{open:true}};
  const c=vm.createContext({clearWeek(){},clockDay:()=>'day',$:id=>el[id]??={},summary(){},showCycles(){},
   loadWeek:()=>calls.push('history'),request:async a=>{calls.push(a);return {success:false,message}}});
  vm.runInContext(code,c);await c.refreshInside();
  assert.deepEqual(calls,['today']);
  assert.equal(el.setupStatus.textContent,message);
  assert.equal(el.retryActions.hidden,false);
  assert.match(el.weekState.textContent,/paused/);
 }
});
test('a failed render clears previously actionable fields',async()=>{
 const el={},states=[];
 const c=vm.createContext({clearWeek(){},clockDay:()=>'day',$:id=>el[id]??={},
  summary(){throw Error('unexpected response')},showCycles:(_,state)=>states.push(state)});
 vm.runInContext(code,c);await c.refreshInside();
 assert.deepEqual(states,['stale']);
 assert.equal(el.retryActions.hidden,false);
 assert.match(el.setupStatus.textContent,/display/);
});
test('a new browser session restores only safe dashboard fields after matching the connection',()=>{
 let stored;
 const storage={getItem:()=>stored,setItem:(_,s)=>stored=s,removeItem:()=>stored=null};
 const open=id=>{
  const ctx=vm.createContext({localStorage:storage,clockDay:()=>'2026-12-30'});
  vm.runInContext(code+';scope='+JSON.stringify(id),ctx);
  return ctx;
 };
 const cycle={dose:'2',glucose:'120',remarks:'sensitive',readings:['sensitive'],token:'sensitive'};
 open('one').saveSnapshot({day:'2026-12-30',scope:'one',at:Date.now()-3600000,token:'sensitive',endpoint:'sensitive',
   today:{cycles:{am:cycle,pm:cycle},note:'sensitive'},lastInsulin:'recent'});
 assert.doesNotMatch(stored,/sensitive|remarks|token|readings|endpoint/);
 assert.equal(open('one').cached().today.cycles.am.glucose,'120');
 assert.equal(open('two').cached(),undefined);
 assert.equal(stored,null);
});
test('blocked storage does not prevent loading the fresh dashboard',async()=>{
 const el={},c=vm.createContext({localStorage:{getItem(){throw Error()},setItem(){throw Error()}},
  clearWeek(){},clockDay:()=>'day',$:id=>el[id]??={},summary(){},showCycles(){},
  request:async()=>({success:true,date:'day',cycles:{am:{readings:[]},pm:{readings:[]}},
    glucose:{success:true,message:'fresh'},insulin:{success:true,message:'dose'}})});
 vm.runInContext(code+';scope="id"',c);
 await c.refreshInside();
 assert.equal(el.lastGlucose.textContent,'fresh');
 assert.equal(el.setupStatus.textContent,'Connected');
});
test('vial age uses elapsed calendar days across DST and year boundaries',()=>{
 const c=vm.createContext({});vm.runInContext(code,c);
 assert.equal(c.vialLabel('2026-01-01','2026-01-01'),'Lantus vial · Opened today');
 assert.match(c.vialLabel('2026-12-31','2027-01-01'),/1 day old · Opened Dec 31, 2026/);
 assert.match(c.vialLabel('2026-03-07','2026-03-09'),/2 days old/);
 for(const date of [null,undefined,'2026-02-31','2027-01-01'])assert.equal(c.vialLabel(date,'2026-12-30'),'');
});
test('vial age is visible only after a verified current-day refresh',async()=>{
 let fail=false;
 const el={},cycle={readings:[]},c=vm.createContext({clearWeek(){},clockDay:()=>'2026-12-30',$:id=>el[id]??={},summary(){},showCycles(){},
  request:async()=>fail?{success:false,message:'Sheet busy.'}:{success:true,date:'2026-12-30',vialOpened:'2026-12-17',
   cycles:{am:cycle,pm:cycle},glucose:{success:true,message:'ok'},insulin:{success:true,message:'ok'}}});
 vm.runInContext(code,c);
 await c.refreshInside();
 assert.equal(el.vial.hidden,false);
 assert.match(el.vial.textContent,/13 days old/);
 fail=true;await c.refreshInside();
 assert.equal(el.vial.hidden,true);
});

test('history distinguishes access, timeout and date errors without echoing sheet content',async()=>{
 const el={week:{open:true},weekState:{},weekData:{replaceChildren(){}}};
 const c=vm.createContext({$:id=>el[id],config:true,scope:'demo',clockDay:()=>'2026-01-01',document:{hidden:false},navigator:{onLine:true}});
 vm.runInContext(clientSource('reads','history'),c);
 for(const [response,expected] of [
  [{success:false,message:'Unknown action.'},/PWA_TOKEN/],
  [Error('The connection timed out. Try refreshing.'),/too long/],
  [{success:true,date:'2025-12-31'},/date/],
  [{success:false,message:'private details'},/^Recent entries unavailable\. Check the spreadsheet\.$/]
 ]){
  c.request=async()=>{if(response instanceof Error)throw response;return response};
  await c.loadWeek();
  assert.match(el.weekState.textContent,expected);
 }
});

test('diagnostics use only the fresh read, never a cache or prior layout on failure',async()=>{
 const el={},calls=[],cycle={readings:Array(11).fill(''),dose:'',time:'',glucose:''};
 let stored;
 const success={success:true,message:'ok'};
 const response={...success,date:'2027-01-01',cycles:{am:cycle,pm:cycle},glucose:success,insulin:success,
  diagnostics:{version:'2.2.0',layout:'compact'}};
 const c=vm.createContext({clearWeek(){},clockDay:()=>response.date,$:id=>el[id]??={},summary(){},showCycles(){},
  localStorage:{getItem:()=>stored,setItem:(_,s)=>stored=s,removeItem:()=>stored=null},
  request:async action=>{calls.push(action);return response}});
 vm.runInContext(code+';scope="mock"',c);
 await c.refreshInside();
 assert.equal(el.diagHealth.textContent,'Verified');
 assert.equal(el.diagVersion.textContent,'v2.2.0');
 assert.equal(el.diagLayout.textContent,'2027 · Compact');
 assert.equal(el.diagTimes.textContent,'Units cell notes');
 assert.ok(!stored.includes('compact'));
 const sync=el.lastSync.textContent;
 response.diagnostics.layout='full';response.insulin={success:false,message:'check'};
 await c.refreshInside();
 assert.equal(el.diagHealth.textContent,'Partial');
 assert.equal(el.diagTimes.textContent,'Time columns');
 delete response.diagnostics;
 await c.refreshInside();
 assert.equal(el.diagVersion.textContent,'Not reported');
 assert.match(el.diagHint.textContent,/Update/);
 response.success=false;response.message='Sheet busy.';
 const pending=c.refreshInside();
 assert.equal(el.diagHealth.textContent,'Checking…');
 await pending;
 assert.equal(el.diagLayout.textContent,'Unverified');
 assert.equal(el.diagHealth.textContent,'Unverified');
 assert.equal(el.lastSync.textContent,sync);
 assert.deepEqual(calls,Array(4).fill('today'));
});
