import {clientSource} from "../scripts/bundle.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import app from '../scripts/test-worker.mjs';
const get = path => app.fetch(new Request('https://example.org'+path));
const code = clientSource('period','themes');
test('Pacific portraits switch at 6, noon, 17 and 22 in winter and summer',()=>{
  const period = vm.runInNewContext(clientSource('period')+'journalPeriod');
  for(const [month,offset] of [[0,8],[6,7]]){
    for(const [hour,before,after] of [[6,'night','morning'],[12,'morning','afternoon'],[17,'afternoon','evening'],[22,'evening','night'],[24,'night','night']]){
      const time=Date.UTC(2026,month,15,hour+offset);
      assert.equal(period(new Date(time-1)),before);
      assert.equal(period(new Date(time)),after);
    }
  }
});
test('initial markup and all four WebP images are available without a sheet',async()=>{
  const html=await (await get('/')).text();
  const period=html.match(/data-period="(\w+)"/)[1];
  assert.ok(html.includes('srcset="/journal-'+period+'.webp"'));
  for(const name of ['morning','afternoon','evening','night']){
    const response=await get('/journal-'+name+'.webp');
    assert.equal(response.headers.get('content-type'),'image/webp');
    assert.equal(Buffer.from(await response.arrayBuffer()).toString('ascii',8,12),'WEBP');
  }
  assert.equal((await get('/journal-unknown.webp')).status,404);
});
test('returning to a form defers the change until close',()=>{
  const events={},scene={},meta={},dataset={period:'evening'};
  let open=true;
  const document={hidden:true,documentElement:{dataset},addEventListener:(k,f)=>events[k]=f,
    querySelector:q=>q==='dialog[open]'?open:meta};
  const ctx=vm.createContext({document,$:()=>scene,Date:class extends Date{constructor(){super('2026-01-01T08:00Z')}}});
  vm.runInContext(code,ctx);
  document.hidden=false;
  ctx.syncScene();
  assert.equal(dataset.period,'evening');
  open=false;
  events.close();
  assert.equal(dataset.period,'night');
  assert.equal(scene.srcset,'/journal-night.webp');
  assert.equal(meta.content,'#030d1e');
});

test('text and form controls retain readable contrast in all four palettes',async()=>{
 const css=await (await get('/style.css')).text();
 const vars=block=>Object.fromEntries([...block.matchAll(/--([a-z]+):#([a-f0-9]{6})/g)].map(m=>m.slice(1)));
 function lum(hex){
  const parts=hex.match(/../g).map(p=>parseInt(p,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return parts[0]*.2126+parts[1]*.7152+parts[2]*.0722;
 }
 for(const theme of ['morning','afternoon','evening','night']){
  const palette=vars(css.split('}')[0]);
  for(const rule of css.split('}')){
   if(rule.includes('[data-period="'+theme+'"]{'))Object.assign(palette,vars(rule));
  }
  assert.equal('#'+palette.paper,vm.runInNewContext(clientSource('period')+'paper.'+theme));
  for(const bg of [palette.paper,palette.panel||'301d2b']){
   for(const fg of ['ink','rose','muted','gold']){
    assert.ok((lum(palette[fg])+.05)/(lum(bg)+.05)>=4.5,theme+' '+fg);
   }
  }
 }
});
