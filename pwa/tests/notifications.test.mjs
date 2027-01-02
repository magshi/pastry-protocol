import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import worker from '../scripts/test-worker.mjs';
import {clientSource} from '../scripts/bundle.mjs';
test('notifications require owner and current scope, ignore user seed and project public fields only',async t=>{
 const env={PWA_OWNER_ID:'owner',PWA_EXEC_URL:'https://script.google.com/macros/s/mock/exec',PWA_TOKEN:'mock'};
 const post=(data,user='owner')=>worker.fetch(new Request('https://example.org/api/log',{
   method:'POST',headers:{Origin:'https://example.org','Content-Type':'application/json','oai-authenticated-user-id':user},
   body:JSON.stringify(data)
 }),env);
 const {scope}=await (await post({action:'connection_status',cache:true})).json();
 const input={action:'notifications',operation:'status',seed:'untrusted'};
 assert.equal((await post(input)).status,409);
 assert.equal((await post({...input,scope},'other')).status,409);
 const publicKey='B'+'A'.repeat(86);
 let payload;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
   payload=JSON.parse(init.body);
   return Response.json({success:true,message:'Ready.',seed:payload.seed,subscription:{},publicKey});
 });
 const result=await (await post({...input,scope})).json();
 assert.match(payload.seed,/^[\w-]{86}$/);
 assert.equal(result.publicKey,publicKey);
 assert.equal(result.seed,undefined);
 assert.equal(result.subscription,undefined);
});
test('push shows a visible alert, avoids expired details and opens the log',async()=>{
 const events={},shown=[];
 let opened;
 const self={addEventListener:(k,f)=>events[k]=f,registration:{showNotification:(title,data)=>shown.push([title,data.body])},
   clients:{matchAll:async()=>[],openWindow:url=>opened=url}};
 vm.runInNewContext(clientSource('sw'),{self});
 const push=(kind,body,expires=Date.now()+60000)=>events.push({data:{json:()=>({kind,body,expires})},waitUntil(){}});
 for(const [kind,title] of Object.entries({before:'Upcoming shot',mark:'12-hour mark',late:'No shot logged',vial:'Vial age',unknown:'Care reminder'})){
   push(kind,'Example');
   assert.deepEqual(shown.pop(),[title,'Example']);
 }
 push('test','Test notification. Reminders are connected.');
 push('mid','Mid-cycle glucose reminder · +6 hours.');
 push('late','Expired',0);
 assert.deepEqual(shown,[
   ['Test notification','Reminders are connected.'],
   ['Mid-cycle glucose','+6 hours.'],
   ['Care reminder','Open Croissant to check the latest log.']
 ]);
 let task;
 events.notificationclick({notification:{close(){}},waitUntil:p=>task=p});
 await task;
 assert.equal(opened,'/');
});
test('permission follows explicit opt-in, enrolled device can test and disable',async()=>{
 const elements={},$=id=>elements[id]??={showModal(){}};
 const actions=[];
 const manager={getSubscription:async()=>null,subscribe:async()=>({endpoint:'mock',toJSON:()=>({}),unsubscribe:async()=>actions.push('unsubscribe')})};
 const Notification={permission:'default',requestPermission:async()=>{actions.push('permission');return 'granted'}};
 const request=async(a,v,c,p)=>{
   actions.push(p.operation);
   if(p.operation==='enable')assert.equal(p.settings.before,30);
   return {success:true,publicKey:'B'+'A'.repeat(86)};
 };
 vm.runInNewContext(clientSource('notifications'),{$,request,config:{},atob,setTimeout,clearTimeout,Notification,
   navigator:{serviceWorker:{addEventListener(){},ready:Promise.resolve({pushManager:manager})}},
   window:{Notification,PushManager:{}}});
 await $('alertOpen').onclick();
 assert.deepEqual(actions,['status']);
 assert.equal($('alert-allow').checked,false);
 for(const checked of [true,false]){
   $('alert-allow').checked=checked;
   $('alerts').onchange();
   await $('alertSave').onclick();
   if(checked)await $('alertTest').onclick();
 }
 assert.deepEqual(actions,['status','permission','enable','test','disable','unsubscribe']);
});
