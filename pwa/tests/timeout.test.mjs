import {clientSource} from "../scripts/bundle.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
test('stalled refresh leaves Settings accessible and releases save controls on timeout',async()=>{
 const gear={id:'settingsBtn',disabled:false},save={id:'syncBtn',closest:()=>null};
 let expire,calls=0;
 const ctx=vm.createContext({AbortController,navigator:{onLine:true},busy:false,config:true,scope:'test',
  document:{querySelectorAll:()=>[gear,save]},
  setTimeout(fn){expire=fn},clearTimeout(){},
  fetch:(_,opts)=>new Promise((_,reject)=>{
    calls++;opts.signal.addEventListener('abort',()=>reject(Error('abort')));
  })
 });
 vm.runInContext(clientSource('api'),ctx);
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
 vm.runInContext(clientSource('api')+
 clientSource('reads','cache','timeline','dashboard'),c);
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

test('timings show a bounded breakdown without echoing arbitrary headers or record values',()=>{
 const panel={children:[],prepend(el){this.children=[el,...this.children.filter(x=>x!==el)]}};
 const c=vm.createContext({document:{getElementById:()=>panel,createElement:()=>({dataset:{}})}});
 vm.runInContext(clientSource('api'),c);
 c.reportTiming('today',null,3500,'connection;dur=50, google;dur=2900, redirect;dur=100, body;dur=10, private;dur=1','');
 assert.equal(panel.children[0].textContent,'Dashboard · 3.50 s · setup 0.05 s · Google 3.01 s');
 c.reportTiming('today',null,12000,'','timeout');
 assert.equal(panel.children.length,1);
 assert.equal(panel.children[0].textContent,'Dashboard · 12.00 s · timeout');
});
