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
