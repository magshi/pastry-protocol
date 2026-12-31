import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import app from '../scripts/test-worker.mjs';
import {clientSource} from '../scripts/bundle.mjs';

const current='0123456789abcdef',next='abcdef0123456789';
function fixture(){
 const el={},loads=[],store=new Map(),calls=[];
 const c=vm.createContext({
  appBuild:current,busy:false,unresolved:new Map(),$:id=>el[id]??={},
  location:{replace:url=>loads.push(url)},document:{hidden:false,querySelector:()=>null,querySelectorAll:()=>[]},
  navigator:{onLine:true},setTimeout,clearTimeout,AbortController,queueMicrotask,
  sessionStorage:{setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)},
  fetch:async(url,opts)=>{calls.push({url,opts});return Response.json({build:next})}
 });
 vm.runInContext(clientSource('api','updates'),c);
 return {c,el,loads,store,calls};
}
test('release marker matches versioned UI resources and contains no connection details',async()=>{
 const get=path=>app.fetch(new Request('https://example.org'+path),{CARE_SHEET_ID:'private-test-sheet-id-12345'});
 const r=await get('/version.json');
 assert.equal(r.headers.get('cache-control'),'no-store');
 const data=await r.json(),{build}=data;
 assert.deepEqual(Object.keys(data),['build']);
 assert.match(build,/^[0-9a-f]{16}$/);
 const page=await (await get('/?build='+build)).text();
 for(const resource of ['app.js','style.css']){
  const url='/'+resource+'?v='+build;
  assert.ok(page.includes(url));assert.equal((await get(url)).status,200);
 }
 const code=await (await get('/app.js?v='+build)).text();
 assert.ok(code.includes('const appBuild="'+build+'"'));
 assert.ok(code.includes('visibilitychange')&&code.includes('pageshow'));
});
test('concurrent resume checks use one request and one automatic replacement',async()=>{
 const {c,calls,loads}=fixture();
 await Promise.all([c.checkBuild(),c.checkBuild()]);
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'/version.json');assert.equal(calls[0].opts.cache,'no-store');
 assert.deepEqual(loads,['/?build='+next]);
});
test('defer until a busy refresh finishes',async()=>{
 const {c,loads}=fixture();
 c.setBusy(true);await c.checkBuild();assert.equal(loads.length,0);
 c.setBusy(false);await Promise.resolve();assert.equal(loads.length,1);
});
test('no navigation during an open form, unsaved remark, pending save or offline state',async()=>{
 for(const state of ['dialog','draft','pending','offline','hidden']){
  const {c,loads}=fixture();
  c.document.querySelector=q=>q.startsWith('dialog')?state==='dialog':{value:state==='draft'?'draft':''};
  if(state==='pending')c.unresolved.set('am_insulin','today');
  if(state==='offline')c.navigator.onLine=false;
  if(state==='hidden')c.document.hidden=true;
  await c.checkBuild();await c.checkBuild(true);
  assert.deepEqual(loads,[],state);
 }
});
test('history, receipts, blocked storage and stale shells require deliberate reload',async()=>{
 for(const state of ['history','receipt','blocked','stale']){
  const {c,el,loads,store}=fixture();
  if(state==='history')el.week={open:true};
  if(state==='receipt')el.receipt={textContent:'Saved'};
  if(state==='blocked')c.sessionStorage=null;
  if(state==='stale')store.set('croissant.reload.v1',next);
  await c.checkBuild();assert.equal(loads.length,0);assert.equal(el.updateNotice.hidden,false);
  await c.checkBuild(true);assert.deepEqual(loads,['/?build='+next]);
 }
});
test('unchanged client, offline errors, expired sessions and invalid markers leave the page intact',async()=>{
 const {c,loads}=fixture();
 for(const response of [()=>Response.json({build:current}),()=>{throw Error()},()=>new Response('login',{status:401}),()=>Response.json({build:'https://example.test'})]){
  c.fetch=async()=>response();
  await c.checkBuild(true);
 }
 assert.equal(loads.length,0);
});
