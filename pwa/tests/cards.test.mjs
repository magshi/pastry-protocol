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
