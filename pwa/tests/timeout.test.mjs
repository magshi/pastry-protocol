import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import app from '../worker/index.js';
const js=await (await app.fetch(new Request('https://example.org/app.js'))).text();
test('stalled refresh leaves Settings accessible and releases save controls on timeout',async()=>{
 const gear={id:'settingsBtn',disabled:false},save={id:'connectBtn',closest:()=>null};
 let expire,calls=0;
 const ctx=vm.createContext({AbortController,navigator:{onLine:true},busy:false,config:true,scope:'test',
  document:{querySelectorAll:()=>[gear,save]},
  setTimeout(fn){expire=fn},clearTimeout(){},
  fetch:(_,opts)=>new Promise((_,reject)=>{
    calls++;opts.signal.addEventListener('abort',()=>reject(Error('abort')));
  })
 });
 vm.runInContext(js.slice(js.indexOf('function setBusy'),js.indexOf('function toggleForm')),ctx);
 ctx.setBusy(true);
 const pending=ctx.request('today').finally(()=>ctx.setBusy(false));
 assert.equal(gear.disabled,false);assert.equal(save.disabled,true);
 expire();await assert.rejects(pending,/timed out/);
 assert.equal(save.disabled,false);assert.equal(calls,1);
});
test('a hung response body cannot keep Settings checking or repaint after timeout',async()=>{
 const el={},timers=new Map(),calls=[];
 let finish;
 const c=vm.createContext({config:true,busy:false,AbortController,navigator:{onLine:true},
  document:{querySelectorAll:()=>[]},clearWeek(){},clockDay:()=>'day',
  $:id=>el[id]??={},summary(){},showCycles(){},
  setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)},
  fetch:async(_,opts)=>{
   calls.push(JSON.parse(opts.body).action);
   return {ok:true,json:()=>new Promise(resolve=>{finish=resolve})};
  }});
 vm.runInContext(js.slice(js.indexOf('function setBusy'),js.indexOf('function toggleForm'))+
 js.slice(js.indexOf('const snapshotKey'),js.indexOf('$("settingsBtn").add')),c);
 const pending=c.refresh();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(el.setupStatus.textContent,/Checking/);
 assert.equal(c.busy,true);
 for(const fn of timers.keys())fn();
 await pending;
 assert.equal(c.busy,false);
 assert.match(el.setupStatus.textContent,/timed out/);
 assert.equal(el.retryActions.hidden,false);
 finish({success:true,message:'late'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(el.setupStatus.textContent,/timed out/);
 assert.deepEqual(calls,['today']);
});
