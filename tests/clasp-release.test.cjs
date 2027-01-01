const {test} = require('node:test');
const assert = require('node:assert/strict');
const {release,onlyProjectFiles,select} = require('../scripts/clasp-release.cjs');
const deploymentId = 'd'.repeat(30);
const target = {deploymentId};
const old = "const SCRIPT_RELEASE = '2.2.0';";
const next = "const SCRIPT_RELEASE = '2.3.0';";
function fake(){
  const live = {code:old,manifest:{webapp:{access:'mock'},timeZone:'America/Los_Angeles'}};
  let head = live, versionNumber = 5;
  const writes = [];
  return {
    writes,live,
    list:()=>[{deploymentId,versionNumber}],
    pull:n=>n===5?live:head,
    reviewed:()=>true,
    push:value=>{ writes.push('push'); head=value; },
    create:()=>{ writes.push('version'); return 6; },
    update:(id,n)=>{ writes.push([id,n]); versionNumber=n; }
  };
}
test('setup checks the active version and never publishes',()=>{
  const api=fake();
  assert.match(release(target,old,api,true),/Nothing was deployed/);
  assert.throws(()=>release(target,next,api,true),/differs/);
  assert.deepEqual(api.writes,[]);
});
test('only the selected existing numbered deployment can be updated',()=>{
  assert.throws(()=>select([{deploymentId}],deploymentId));
  assert.throws(()=>select(fake().list(),'x'.repeat(30)));
  assert.throws(()=>onlyProjectFiles(['Code.gs','appsscript.json','extra.gs']));
  onlyProjectFiles(['appsscript.json','Code.gs']);
});
test('release keeps the Google manifest and verifies the published version',()=>{
  const api=fake();
  assert.match(release(target,next,api),/Google version 6/);
  assert.deepEqual(api.pull(),{code:next,manifest:api.live.manifest});
  assert.deepEqual(api.writes,['push','version',[deploymentId,6]]);
});
test('unpublished edits, unknown code and unchanged release markers block uploads',()=>{
  const api=fake();
  assert.throws(()=>release(target,next,{...api,pull:n=>n?api.live:{...api.live,manifest:{}}}),/unpublished/);
  assert.throws(()=>release(target,next,{...api,reviewed:()=>false}),/Git history/);
  assert.throws(()=>release(target,old+' // edit',api),/Bump/);
  assert.deepEqual(api.writes,[]);
});
test('a mismatched upload or immutable version cannot go live',()=>{
  for(const mismatch of ['head','version']){
    const api=fake();
    const pull=n=>api.writes.length && (mismatch==='head'?!n:n===6)?api.live:api.pull(n);
    assert.throws(()=>release(target,next,{...api,pull}),/verification failed/);
    assert.deepEqual(api.writes,mismatch==='head'?['push']:['push','version']);
  }
});
test('a concurrent deployment stops the switch',()=>{
  const api=fake();
  const list=()=>api.writes.length?[{deploymentId,versionNumber:8}]:api.list();
  assert.throws(()=>release(target,next,{...api,list}),/changed during release/);
  assert.deepEqual(api.writes,['push','version']);
});
test('editor changes during preflight block the push',()=>{
  const api=fake();
  let reads=0;
  const pull=()=>++reads===3?{code:'new edit'}:api.live;
  assert.throws(()=>release(target,next,{...api,pull}),/Editor changed/);
  assert.deepEqual(api.writes,[]);
});
