import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import worker from '../worker/index.js';
const js=await (await worker.fetch(new Request('https://example.org/app.js'))).text();
const ctx=vm.createContext({});
vm.runInContext(js.slice(js.indexOf('function compact('),js.indexOf('function elapsed(')),ctx);
test('compact cards support existing and new spoken responses',()=>{
 const bg=ctx.compact('lastGlucose','Her latest recorded glucose by estimated cycle order was 123, Morning pre-shot today, logged at 7:24 AM today.');
 assert.equal(bg.detail,'AM pre-shot · 7:24 AM');
 assert.equal(ctx.ageText(bg.clock,Date.parse('2026-12-30T17:02:00Z')),'1h 38m ago');
 for(const prefix of ["Croissant's last","Last"]){
  const shot=ctx.compact('lastInsulin',prefix+' recorded insulin was 2.50 units at 7:29 AM today.');
  assert.equal(shot.number,'2.5');
  assert.equal(shot.detail,'7:29 AM');
 }
});
test('estimates, older readings and skipped doses never receive invented ages',()=>{
 const estimated=ctx.compact('lastGlucose','Last glucose reading was 123 at AM plus 6, around 1 PM today.');
 assert.equal(estimated.detail,'AM +6 · ~1 PM');
 assert.equal(estimated.clock,undefined);
 const past=ctx.compact('lastInsulin','Last recorded insulin was 1 units at 7:29 PM yesterday.');
 assert.match(past.detail,/yesterday/);
 assert.equal(past.clock,undefined);
 assert.equal(ctx.compact('lastInsulin','Latest insulin entry: morning cycle today was skipped.'),null);
 assert.equal(ctx.ageText('1:30 AM',Date.parse('2026-11-01T09:50:00Z')),'');
});
test('only confirmed blank fields offer an add button',()=>{
 const nodes={};
 const c=vm.createContext({$:id=>nodes[id]??={append(){},setAttribute(){}},
  document:{querySelector:()=>({})},element:()=>({append(){}})});
 vm.runInContext(js.slice(js.indexOf('function showCycles'),js.indexOf('function compact')),c);
 const row={cycles:{am:{glucose:'123',dose:'1.25',time:'7:15 AM'},pm:{glucose:'185',dose:'',time:''}}};
 const buttons=()=>['am0','am1','pm0','pm1'].filter(id=>!nodes[id].hidden);
 c.showCycles(null);
 assert.deepEqual(buttons(),[]);
 c.showCycles(row,'fresh');
 assert.deepEqual(buttons(),['pm1']);
 assert.equal(nodes.am1value.hidden,false);
 assert.equal(nodes.amtick,undefined);
 c.showCycles(row,'stale');
 assert.deepEqual(buttons(),[]);
 assert.equal(nodes.am0value.hidden,false);
 row.cycles.pm.time='7:30 PM';
 c.showCycles(row,'fresh');
 assert.deepEqual(buttons(),[]);
 assert.equal(nodes.pm1value.hidden,false);
});

test('dashboard typography includes values, timestamps, and controls in the serif family',async()=>{
 const css=await (await worker.fetch(new Request('https://example.org/style.css'))).text();
 assert.match(css,/Baskerville,.*Georgia,.*serif/);
 assert.doesNotMatch(css,/system-ui|sans-serif/);
 assert.match(css,/button,input,textarea\{font:inherit/);
 const html=await (await worker.fetch(new Request('https://example.org/'))).text();
 assert.match(html,/<dialog id="setup"[^]*?id="vial"[^]*?<\/dialog>/);
 assert.match(html,/<div class="actions">.*Log mid-cycle.*Add remark<\/button><\/div>/);
});

test('only verified insulin times get a live age and estimates retain their qualifier',()=>{
 const output={};
 const el=(tag,textContent,className)=>({tag,textContent,className,dataset:{},children:[],append(...items){this.children.push(...items)}});
 const c=vm.createContext({$:id=>output[id]=el('output'),clockDay:()=>'2026-12-30',element:el});
 vm.runInContext(js.slice(js.indexOf('function compact('),js.indexOf('let weekRevision')),c);
 c.summary('lastGlucose','Last glucose reading was 219 at AM plus 6, logged at 1:30 PM today.');
 const detail=output.bgStat.children[2];
 assert.equal(detail.textContent,'1:30 PM');
 assert.equal(detail.children.length,0);
 c.summary('lastGlucose','Last glucose reading was 219 at AM plus 6, around 1 PM today.');
 assert.equal(output.bgStat.children[2].textContent,'AM +6 · ~1 PM');
 c.summary('lastInsulin','Last recorded insulin was 2.50 units at 7:29 AM today.');
 const clock=output.doseStat.children[2];
 assert.equal(clock.textContent,'7:29 AM');
 assert.equal(clock.children[0].dataset.clock,'7:29 AM');
});
