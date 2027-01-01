import {inflateSync} from 'node:zlib';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import app from '../scripts/test-worker.mjs';
import vm from 'node:vm';
const origin='https://croissant.example';
const endpoint='https://script.google.com/macros/s/test-deployment/exec';
function req(body,headers={}){return new Request(origin+'/api/log',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,'oai-authenticated-user-id':'mock-owner',...headers},body:JSON.stringify(body)})}
const objects=new Map();
const env={PWA_TOKEN:'mock',CONNECTION_KEY:'ab'.repeat(32),BUCKET:{
 list:async()=>({objects:[{key:name}],truncated:false}),
 put:async(k,v)=>objects.set(k,v),delete:async k=>objects.delete(k),
 get:async k=>objects.has(k)?{arrayBuffer:async()=>objects.get(k).buffer}:null
}};
const worker={fetch:r=>app.fetch(r,env)};
// Simulate a connection saved by the previous release.
const encode=s=>new TextEncoder().encode(s);
const key=await crypto.subtle.importKey('raw',new Uint8Array(32).fill(171),'AES-GCM',false,['encrypt']);
const name='connection/v1/mock-owner',iv=crypto.getRandomValues(new Uint8Array(12));
const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(name)},key,encode(JSON.stringify({endpoint,token:'retired'})));
objects.set(name,new Uint8Array([...iv,...new Uint8Array(cipher)]));
const oldScope=Array.from(iv).join('-'),scope='app-'+oldScope;
test('settings are read only and existing connections cannot be replaced or deleted',async()=>{
 const html=await (await worker.fetch(new Request(origin))).text();
 assert.doesNotMatch(html,/connectForm|forgetBtn|type="password"/);
 assert.match(html,/lastSync/);
 for(const action of ['connect','disconnect'])assert.equal((await worker.fetch(req({action,scope}))).status,400);
 assert.equal(objects.size,1);
});
test('runtime override is limited to its designated owner',async()=>{
 const secrets={PWA_OWNER_ID:'mock-owner',PWA_EXEC_URL:endpoint,PWA_TOKEN:'mock'};
 for(const user of ['mock-owner','other']){
 const result=await (await app.fetch(req({action:'connection_status',cache:true},{'oai-authenticated-user-id':user}),secrets)).json();
 assert.equal(result.success,user==='mock-owner');
 assert.ok(!JSON.stringify(result).includes('mock'));
 }
});
const expected_date='2026-12-30';
test('app routes, manifest, script syntax and icons',async()=>{
 const html=await worker.fetch(new Request(origin));assert.equal(html.status,200);
 const source=await html.text();for(const action of ['am_preshot','am_insulin','pm_preshot','pm_insulin','mid_cycle','remarks'])assert.ok(source.includes(action));
 const app=await worker.fetch(new Request(origin+'/app.js'));new vm.Script(await app.text());
 const m=await (await worker.fetch(new Request(origin+'/manifest.webmanifest'))).json();assert.equal(m.display,'standalone');
 for(const icon of m.icons){const r=await worker.fetch(new Request(origin+icon.src));assert.equal(r.headers.get('Content-Type'),'image/png');const b=new Uint8Array(await r.arrayBuffer());assert.equal(b[0],137)}
});
test('API rejects unauthenticated requests, bad origins, arbitrary destinations and invalid actions',async()=>{
 const body={action:'am_insulin',value:2.25};
 for(const request of [req(body,{'oai-authenticated-user-id':''}),req(body,{Origin:'https://evil.example'}),req({...body,endpoint:'https://example.com'}),req({...body,action:'invalid'}),req({...body,value:-2})])assert.ok((await worker.fetch(request)).status>=400);
});
test('proxy posts the exact logger contract; redirect is a GET without token; preserves duplicate refusal',async()=>{
 const original=globalThis.fetch;const calls=[];
 globalThis.fetch=async (url,opts)=>{calls.push([url,opts]);return calls.length===1?new Response(null,{status:302,headers:{Location:'https://script.googleusercontent.com/macros/echo?key=mock'}}):Response.json({success:false,message:'Already recorded',already_recorded:true})};
 try{
 const response=await worker.fetch(req({scope,expected_date,action:'pm_insulin',value:2.25}));assert.equal(response.status,200);
 assert.deepEqual(JSON.parse(calls[0][1].body),{token:'mock',expected_date,action:'pm_insulin',value:2.25});assert.equal(calls[1][1].method,'GET');assert.equal(calls[1][1].body,undefined);
 assert.deepEqual(await response.json(),{success:false,message:'Already recorded',already_recorded:true});
 }finally{globalThis.fetch=original}
});
const preview={success:true,message:'Save to AM plus 6?',measured_at:'2026-12-29T21:00:00.000Z',confirmation:'a'.repeat(43)+'='};
const base={scope,expected_date};
test('mid-cycle preview and commit forward only expected fields and preserve confirmation',async()=>{
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async (_url,opts)=>{calls.push(JSON.parse(opts.body));return Response.json(calls.length===1?preview:{success:true,message:'Saved.'})};
 try{
  const result=await (await worker.fetch(req({...base,action:'mid_cycle',value:269,stage:'preview',confirmation:'do-not-forward'}))).json();
  assert.equal(result.measured_at,preview.measured_at);assert.equal(result.confirmation,preview.confirmation);
  const saved=await (await worker.fetch(req({...base,action:'mid_cycle',value:269,stage:'commit',measured_at:result.measured_at,confirmation:result.confirmation}))).json();
  assert.equal(saved.success,true);
  assert.deepEqual(calls,[{token:'mock',action:'mid_cycle',value:269,stage:'preview'},{token:'mock',action:'mid_cycle',value:269,stage:'commit',measured_at:preview.measured_at,confirmation:preview.confirmation}]);
 }finally{globalThis.fetch=original}
});
test('mid-cycle rejects missing stage, malformed confirmation and decimal reading',async()=>{
 for(const fields of [{value:269},{value:269,stage:'commit'},{value:269,stage:'commit',measured_at:preview.measured_at,confirmation:'bad'},{value:269.5,stage:'preview'}]){
  assert.equal((await worker.fetch(req({...base,action:'mid_cycle',...fields}))).status,400);
 }
});
test('mid-cycle invalid preview fails closed; backend refusal is preserved',async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async()=>Response.json({success:true,message:'Missing signature'});
  assert.equal((await worker.fetch(req({...base,action:'mid_cycle',value:269,stage:'preview'}))).status,502);
  globalThis.fetch=async()=>Response.json({success:false,message:'Already recorded',already_recorded:true});
  const r=await (await worker.fetch(req({...base,action:'mid_cycle',value:269,stage:'preview'}))).json();
  assert.deepEqual(r,{success:false,message:'Already recorded',already_recorded:true});
 }finally{globalThis.fetch=original}
});
test('remarks accepts text only, preserves multiline content, and forwards no unrelated properties',async()=>{
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async (_url,opts)=>{calls.push(JSON.parse(opts.body));return Response.json({success:true,message:'Remark saved for today.'})};
 try{
  for(const value of ['', '  ', 300, 'x'.repeat(2001)])assert.equal((await worker.fetch(req({...base,action:'remarks',value}))).status,400);
  const r=await (await worker.fetch(req({...base,action:'remarks',request_id:'0123456789abcdef',value:'  Ate breakfast.\nMedication given.  ',stage:'commit'}))).json();
  assert.equal(r.success,true);assert.deepEqual(calls,[{token:'mock',expected_date,action:'remarks',request_id:'0123456789abcdef',value:'Ate breakfast.\nMedication given.'}]);
 }finally{globalThis.fetch=original}
});
test('clears legacy storage and never persists new credentials',async()=>{
 const js=await (await worker.fetch(new Request(origin+'/app.js'))).text();
 assert.match(js,/localStorage.removeItem/);assert.deepEqual(js.match(/localStorage\.(?:getItem|setItem)\([^;\n}]+/g),
  ['localStorage.getItem(snapshotKey))','localStorage.setItem(snapshotKey,JSON.stringify(saved))']);
});
test('today forwards cycle data and an optional vial date',async()=>{
 const old=globalThis.fetch;
 try{
 const cycle={glucose:'101',dose:'',time:'',readings:Array(11).fill(''),secret:'ignored'};
 globalThis.fetch=async()=>Response.json({success:true,message:'ok',date:'2026-12-29',vialOpened:'2026-12-01',cycles:{am:cycle,pm:cycle}});
 const response=await worker.fetch(req({...base,action:'today'}));
 const data=await response.json();assert.equal(data.cycles.am.glucose,'101');assert.equal(data.cycles.pm.secret,undefined);assert.equal(data.vialOpened,'2026-12-01');
 }finally{globalThis.fetch=old}
});

test('dashboard projection strips unexpected properties and rejects partial cycles',async()=>{
 const old=globalThis.fetch;
 const cycle={glucose:'',dose:'',time:'',readings:Array(11).fill('')};
 try{
   globalThis.fetch=async(_,options)=>{
     assert.equal(JSON.parse(options.body).summary,true);
     return Response.json({success:true,message:'ok',cycles:{am:cycle,pm:cycle},
       glucose:{success:true,message:'record',token:'private'}});
   };
   const read=()=>worker.fetch(req({action:'today'}));
   assert.deepEqual((await (await read()).json()).glucose,{success:true,message:'record'});
   cycle.readings.pop();
   assert.equal((await read()).status,502);
 }finally{globalThis.fetch=old}
});
test('week requires seven or fourteen consecutive dates and omits unknown fields',async()=>{
 const old=globalThis.fetch;
 try{
  const days=Array.from({length:7},(_,n)=>({date:'2026-12-'+(30-n),missing:true,secret:'ignored'}));
  globalThis.fetch=async()=>Response.json({success:true,message:'ok',date:'2026-12-30',days,remarks:'today'});
  const read=()=>worker.fetch(req({action:'care_week'}));
  const r=await (await read()).json();
  assert.equal(r.remarks,'today');
  assert.equal(r.days.length,7);
  assert.equal(r.days[0].secret,undefined);
  const longer=()=>worker.fetch(req({action:'care_week',days:14}));
  assert.equal((await (await longer()).json()).days.length,7);
  for(let n=7;n<14;n++)days.push({date:'2026-12-'+(30-n),missing:true});
  assert.equal((await read()).status,502);
  assert.equal((await (await longer()).json()).days.length,14);
  days[13].date=days[12].date;
  assert.equal((await longer()).status,502);
  days.length=7;
  days[2].date=days[1].date;
  assert.equal((await read()).status,502);
 }finally{globalThis.fetch=old}
});
test('stale tabs cannot write to using a replacement connection',async()=>{
 const old=globalThis.fetch;
 let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error()};
 try{
  for(const action of ['am_insulin','mid_cycle','remarks','today']){
   const r=await worker.fetch(req({action,scope:'other',value:1,expected_date}));
   assert.equal(r.status,409);
  }
  for(const body of [{scope},{expected_date},{scope,expected_date:'yesterday'}]){
   assert.equal((await worker.fetch(req({...body,action:'am_insulin',value:1}))).status,409);
  }
  assert.equal(calls,0);
 }finally{globalThis.fetch=old}
});
test('masked deployment ID is available without the token or URL',async()=>{
 const info=await (await worker.fetch(req({action:'connection_status',cache:true}))).json();
 assert.equal(info.deploymentTail,'ployment');
 assert.deepEqual(Object.keys(info).sort(),['deploymentTail','message','scope','success']);
});
test('encrypted connection survives reload, is isolated, and detects corruption',async()=>{
 const bytes=[...objects.values()][0];
 assert.ok(!new TextDecoder().decode(bytes).includes('mock'));
 const status=async user=>(await app.fetch(req({action:'connection_status'},{'oai-authenticated-user-id':user}),env)).json();
 assert.deepEqual(await status('mock-owner'),{success:true,message:'Connected'});
 assert.equal((await status('other')).success,false);
 assert.equal((await worker.fetch(req({action:'last_glucose',endpoint}))).status,400);
 bytes[16]^=1;
 assert.equal((await worker.fetch(req({action:'connection_status'}))).status,503);

});

test('private manifest uses same-origin credentials and remains available',async()=>{
 const url='https://example.org/';
 const page=await (await worker.fetch(new Request(url))).text();
 const link=page.match(/<link rel="manifest"[^>]*>/)?.[0];
 assert.match(link,/crossorigin="use-credentials"/);
 assert.match(link,/href="\/manifest.webmanifest"/);
 const manifest=await worker.fetch(new Request(url+'manifest.webmanifest'));
 assert.equal(manifest.status,200);
 assert.ok((await manifest.json()).name);
});

test('journal header pairs portrait and date above a decorative sprig',async()=>{
 const html=await (await app.fetch(new Request(origin+'/'),env)).text();
 assert.match(html,/src="\/hero.jpg" width="300" height="350"/);
 assert.match(html,/<div class="journalTitle"><h1>Croissant<\/h1><div class="dayline"><span id="date">/);
 assert.match(html,/<div class="sprig" aria-hidden="true">/);
 assert.doesNotMatch(html,/user-scalable=no|maximum-scale=1/);
 const jpeg=Buffer.from(await (await app.fetch(new Request(origin+'/hero.jpg'),env)).arrayBuffer());
 const frame=jpeg.indexOf(Buffer.from([0xff,0xc0]));
 assert.ok(frame>=0,'expected baseline JPEG');
 assert.equal(jpeg.readUInt16BE(frame+5),350);
 assert.equal(jpeg.readUInt16BE(frame+7),300);
});

test('token-only secret uses the sole encrypted destination and never falls back on rejection',async()=>{
 const original=globalThis.fetch;
 const bytes=new Uint8Array([...iv,...new Uint8Array(cipher)]);
 let listing={objects:[{key:name}],truncated:false};
 const local={PWA_TOKEN:'mock-app',CONNECTION_KEY:env.CONNECTION_KEY,BUCKET:{
  get:async k=>k===name?{arrayBuffer:async()=>bytes.buffer}:null,
  list:async opts=>{assert.deepEqual(opts,{prefix:'connection/v1/',limit:2});return listing}
 }};
 const status=async (cfg=local,headers={})=>app.fetch(req({action:'connection_status',cache:true},headers),cfg);
 const calls=[];
 globalThis.fetch=async(url,opts)=>{
  calls.push([url,JSON.parse(opts.body)]);
  return Response.json({success:false,message:'Unauthorized request.'});
 };
 try{
  const state=await (await status()).json();
  assert.equal(state.success,true);
  assert.equal(state.scope,scope);
  assert.ok(!JSON.stringify(state).includes('mock-app'));
  assert.equal((await (await status(local,{'oai-authenticated-user-id':'other'})).json()).success,false);
  for(const part of [{PWA_OWNER_ID:'mock-owner'},{PWA_EXEC_URL:endpoint},{PWA_TOKEN:''},{PWA_TOKEN:' '},{PWA_EXEC_URL:''}]){
   assert.equal((await status({...local,...part})).status,503);
  }
  assert.equal((await app.fetch(req({action:'am_insulin',scope:oldScope,value:1,expected_date}),local)).status,409);
  const read=()=>app.fetch(req({action:'care_week',scope:state.scope}),local);
  assert.equal((await (await read()).json()).success,false);
  assert.deepEqual(calls,[[endpoint,{action:'care_week',token:'mock-app'}]]);
  listing.truncated=true;
  assert.equal((await read()).status,503);
  listing.truncated=false;listing.objects.push({key:'connection/v1/other'});
  assert.equal((await read()).status,503);
  assert.equal(calls.length,1);
  const {PWA_TOKEN,...legacy}=local;
  assert.equal((await status(legacy)).status,503);
  assert.equal((await app.fetch(req({action:'today'}),legacy)).status,503);
  assert.equal(calls.length,1);
 }finally{globalThis.fetch=original}
});

test('latest readings appear once inside Glucose history before the range controls',async()=>{
 const page=await (await worker.fetch(new Request(origin))).text();
 const history=page.match(/<details id="week"[^>]*>(.*?)<\/details>/s)?.[1];
 assert.ok(history);
 const start=history.indexOf('</summary>');
 const end=history.indexOf('id="range"');
 assert.ok(start>=0&&end>start);
 for(const id of ['bgStat','doseStat']){
  const marker='id="'+id+'"';
  assert.equal(page.split(marker).length,2);
  assert.ok(history.slice(start,end).includes(marker));
 }
});

test('journal dividers are decorative and the browser favicon is a separate RGBA PNG',async()=>{
 const page=await (await worker.fetch(new Request(origin))).text();
 assert.equal(page.match(/<div class="sprig" aria-hidden="true">/g).length,1);
 assert.equal(page.match(/<div class="hairline" aria-hidden="true">/g).length,6);
 assert.match(page,/class="accent stem" aria-hidden="true">[^]*?<\/svg><\/div><div class="cycle pm">/);
 assert.match(page,/class="accent sparkle" aria-hidden="true">[^]*?<\/svg><\/div><div class="actions">/);
 assert.ok(page.includes('</details><div class="hairline" aria-hidden="true"></div><details'));
 assert.match(page,/rel="apple-touch-icon" href="\/croissant-twilight-192.png"/);
 assert.match(page,/rel="icon" type="image\/png" sizes="64x64" href="\/croissant-face-v2.png"/);
 for(const path of ['/croissant.png','/croissant-face-v2.png']){
  const res=await worker.fetch(new Request(origin+path));
  assert.equal(res.headers.get('content-type'),'image/png');
  const png=Buffer.from(await res.arrayBuffer());
  assert.equal(png.readUInt32BE(16),64);
  assert.equal(png.readUInt32BE(20),64);
  assert.equal(png[25],6);
 }
});

test('request timing separates setup and Google without exposing request data',async t=>{
 const timed={fetch:r=>app.fetch(r,{PWA_OWNER_ID:"mock-owner",PWA_EXEC_URL:endpoint,PWA_TOKEN:"mock"})};
 const status=await timed.fetch(req({action:'connection_status'}));
 assert.match(status.headers.get('server-timing'),/^connection;dur=\d+$/);
 t.mock.method(globalThis,'fetch',async()=>Response.json({success:false,message:'test'}));
 const result=await timed.fetch(req({action:'today'}));
 assert.match(result.headers.get('server-timing'),/^connection;dur=\d+, google;dur=\d+, body;dur=\d+$/);
});

function assertTransparentCorner(png){
 const blocks=[];
 for(let i=8;i<png.length;){
  const n=png.readUInt32BE(i);
  if(png.toString('ascii',i+4,i+8)==='IDAT')blocks.push(png.subarray(i+8,i+8+n));
  i+=n+12;
 }
 // All PNG filters leave the first pixel of the first row unchanged.
 assert.equal(png[24],8);
 assert.equal(inflateSync(Buffer.concat(blocks))[4],0);
}

test('ICO fallback embeds the same transparent cat as the versioned tab icon',async()=>{
 const res=await worker.fetch(new Request(origin+'/favicon.ico'));
 assert.equal(res.headers.get('content-type'),'image/x-icon');
 const ico=Buffer.from(await res.arrayBuffer());
 const png=Buffer.from(await (await worker.fetch(new Request(origin+'/croissant-face-v2.png'))).arrayBuffer());
 assert.equal(ico.readUInt16LE(2),1);
 assert.equal(ico.readUInt16LE(4),1);
 assert.equal(ico.readUInt32LE(14),png.length);
 assert.deepEqual(ico.subarray(ico.readUInt32LE(18)),png);
 assertTransparentCorner(png);
});

test('Home Screen and manifest use the Twilight photograph at both declared sizes',async()=>{
 const get=path=>worker.fetch(new Request(origin+path));
 const page=await (await get('/')).text();
 const manifest=await (await get('/manifest.webmanifest')).json();
 assert.deepEqual(manifest.icons.map(icon=>icon.src),['/croissant-twilight-192.png','/croissant-twilight-512.png']);
 assert.ok(page.includes('rel="apple-touch-icon" href="'+manifest.icons[0].src+'"'));
 for(const icon of manifest.icons){
  const response=await get(icon.src);
  const png=Buffer.from(await response.arrayBuffer());
  assert.equal(response.headers.get('content-type'),'image/png');
  assert.equal(png.readUInt32BE(16)+'x'+png.readUInt32BE(20),icon.sizes);
  assert.equal(png[24],8);
  assert.equal(png[25],2);
  const legacy=await get(icon.src.replace("twilight","home"));
  assert.deepEqual(Buffer.from(await legacy.arrayBuffer()),png);
 }
});

test('month proxy limits the requested range and projects only known chart fields',async t=>{
 const local={PWA_OWNER_ID:'mock-owner',PWA_EXEC_URL:endpoint,PWA_TOKEN:'mock'};
 const cycle={glucose:'202',time:'',dose:'',readings:Array(11).fill('')};
 const days=Array.from({length:30},(_,n)=>({date:new Date(Date.UTC(2026,0,1-n)).toISOString().slice(0,10),cycles:{am:cycle,pm:cycle}}));
 days[0].vialOpened=true;
 days[0].logged={am:[Date.parse('2026-01-01T15:00Z'),'private',...Array(10).fill(null)],private:'private'};
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  calls.push(JSON.parse(opts.body).days);
  return Response.json({success:true,date:days[0].date,days,remarks:'',message:'ok'});
 });
 const read=days=>app.fetch(req({action:'care_week',days}),local);
 const r=await (await read(30)).json();
 assert.equal(r.days.length,30);assert.equal(r.days[0].vialOpened,true);
 assert.equal(r.days[0].logged.am[0],Date.parse('2026-01-01T15:00Z'));
 assert.ok(!JSON.stringify(r).includes('private'));
 assert.equal((await read(14)).status,502);
 assert.equal((await read(31)).status,502);
 assert.deepEqual(calls,[30,14,undefined]);
 days[29].date=days[28].date;
 assert.equal((await read(30)).status,502);
});
test('repeat readings are projected without private fields, malformed rows fail closed',async t=>{
 const local={PWA_OWNER_ID:'mock-owner',PWA_EXEC_URL:endpoint,PWA_TOKEN:'mock'};
 const cycle={glucose:'',time:'',dose:'',readings:Array(11).fill('')};
 const days=Array.from({length:7},(_,n)=>({date:new Date(Date.UTC(2026,0,1-n)).toISOString().slice(0,10),cycles:{am:cycle,pm:cycle}}));
 const extra={key:'pm',hour:6,minutes:350,value:145,at:Date.parse('2026-01-01T09:00Z')};
 days[1].extra=[{...extra,secret:'private'}];
 t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,date:days[0].date,days,remarks:'',message:'ok'}));
 const read=()=>app.fetch(req({action:'care_week'}),local);
 assert.deepEqual((await (await read()).json()).days[1].extra,[extra]);
 days[1].extra[0].hour=1;
 assert.equal((await read()).status,502);
});

test('repeats cannot be doubled or attached to an unrelated date',async t=>{
 const local={PWA_OWNER_ID:'mock-owner',PWA_EXEC_URL:endpoint,PWA_TOKEN:'mock'};
 const cycle={glucose:'',time:'',dose:'',readings:Array(11).fill('')};
 const days=Array.from({length:7},(_,n)=>({date:new Date(Date.UTC(2026,0,1-n)).toISOString().slice(0,10),cycles:{am:cycle,pm:cycle}}));
 const item={key:'pm',hour:6,minutes:350,value:145,at:Date.parse('2026-01-01T09:00Z')};
 t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,date:days[0].date,days,remarks:'',message:'ok'}));
 const read=()=>app.fetch(req({action:'care_week'}),local);
 days[1].extra=[item,item];
 assert.equal((await read()).status,502);
 days[1].extra=[];days[4].extra=[item];
 assert.equal((await read()).status,502);
});

test('per-day remarks are opt-in, validated and restricted to report reads',async t=>{
 const local={PWA_OWNER_ID:'mock-owner',PWA_EXEC_URL:endpoint,PWA_TOKEN:'mock'};
 const cycle={glucose:'',time:'',dose:'',readings:Array(11).fill('')};
 const days=Array.from({length:7},(_,n)=>({date:new Date(Date.UTC(2026,0,1-n)).toISOString().slice(0,10),cycles:{am:cycle,pm:cycle},remarks:'<b>plain text</b>'}));
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  calls.push(JSON.parse(opts.body).report);
  return Response.json({success:true,report:true,date:days[0].date,days,remarks:'',message:'ok'});
 });
 const read=report=>app.fetch(req({action:'care_week',report}),local);
 assert.equal((await (await read('true')).json()).days[1].remarks,undefined);
 assert.equal((await (await read(true)).json()).days[1].remarks,days[1].remarks);
 assert.deepEqual(calls,[undefined,true]);
 days[3].remarks=null;
 assert.equal((await read(true)).status,502);
});

test('dashboard diagnostics allow only a release version and recognized layout',async t=>{
 const local={PWA_OWNER_ID:'mock-owner',PWA_EXEC_URL:endpoint,PWA_TOKEN:'mock'};
 const cycle={glucose:'',dose:'',time:'',readings:Array(11).fill('')};
 let diagnostics={version:'2.2.0',layout:'compact',secret:'excluded'};
 t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,message:'ok',date:'2027-01-01',cycles:{am:cycle,pm:cycle},diagnostics}));
 const read=async()=> (await (await app.fetch(req({action:'today'}),local)).json()).diagnostics;
 assert.deepEqual(await read(),{version:'2.2.0',layout:'compact'});
 for(const bad of [undefined,{layout:'full',version:'https://example.org'},{layout:'other',version:'2.2.0'}]){
  diagnostics=bad;assert.equal(await read(),undefined);
 }
});
