import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {clientSource} from '../scripts/bundle.mjs';

function fixture(request){
 const el={},store=new Map();
 const c=vm.createContext({config:true,scope:'demo',busy:false,navigator:{onLine:true},
  sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
  $:id=>el[id]??={},request});
 vm.runInContext(clientSource('recovery'),c);
 return {c,store,el};
}
test('timeout leaves one warning through reload without resending or saving values',async()=>{
 let calls=0;
 const {c,el,store}=fixture(async()=>{calls++;throw Error('timeout')});
 const send=()=>c.submitOnce('am_insulin',1.25,{},'2026-12-30');
 assert.equal(await send(),null);
 assert.equal(el.recovery.hidden,false);
 assert.equal([...store.values()][0],'{"am_insulin":"2026-12-30"}');
 c.scope='other';c.restoreWarnings();assert.equal(el.recovery.hidden,true);
 c.scope='demo';c.restoreWarnings();assert.match(el.pendingList.textContent,/Morning insulin/);
 assert.equal(await send(),null);
 assert.equal(calls,1);
 c.acknowledgeWarnings();
 assert.equal(store.size,0);
 assert.equal(calls,1);
});
test('ambiguous Apps Script and duplicate remark replies stay unconfirmed',async()=>{
 for(const reply of [{success:false,message:'Unable to complete the request.'},
  {success:false,message:'Could not verify the saved remark.'},{success:false,already_recorded:true}]){
  const {c,store}=fixture(async()=>reply);
  assert.equal(await c.submitOnce('remarks','private text',{},'2026-12-30'),null);
  assert.doesNotMatch([...store.values()][0],/private text/);
 }
});
test('offline, confirmed, duplicate and rejected requests do not leave pending warnings',async()=>{
 for(const reply of [{success:true},{success:false,already_recorded:true},{success:false,message:'Sheet busy.'}]){
  const {c,store}=fixture(async()=>reply);
  const send=()=>c.submitOnce('pm_preshot',200,{},'2026-12-30');
  c.navigator.onLine=false;
  await assert.rejects(send(),/Nothing was sent/);
  c.navigator.onLine=true;
  assert.equal(await send(),reply);
  assert.equal(store.size,0);
 }
});
test('blocked session storage still prevents a blind retry',async()=>{
 let calls=0;
 const {c}=fixture(async()=>{calls++;throw Error()});
 c.sessionStorage=null;
 for(let i=0;i<2;i++)await c.submitOnce('mid_cycle',201,{},'2026-12-30');
 assert.equal(calls,1);
});
test('a form opened before January 1 cannot log a new day by accident',async()=>{
 let day='2026-12-31',submit,status;
 const form={dataset:{},querySelector:()=>({value:'123',focus(){}}),addEventListener:(name,fn)=>submit=fn};
 const c=vm.createContext({clockDay:()=>day,needsReview:()=>false,busy:false,setStatus:(_,s)=>status=s,
  document:{querySelectorAll:()=>[form]}});
 // Run the opening and submission handlers without rendering unrelated dialogs.
 const source=clientSource('forms');
 vm.runInContext(source.slice(0,source.indexOf('function bind'))+source.slice(source.indexOf('document.querySelectorAll(".entry")')),c);
 for(const action of ['am_preshot','pm_insulin','remarks']){
  form.dataset.action=action;day='2026-12-31';
  c.toggleForm({showModal(){}},form);
  day='2027-01-01';status='';
  await submit({preventDefault(){}});
  assert.match(status,/date changed/);
 }
});
