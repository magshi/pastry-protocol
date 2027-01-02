const {test} = require('node:test');
const assert = require('node:assert/strict');
const {release,onlyProjectFiles,select,claspFailure} = require('../scripts/clasp-release.cjs');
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

const starter = 'function myFunction() {\n\n}\n';
test('one empty starter allows setup and a no-op release without a push',()=>{
  for(const setup of [true,false]){
    const api=fake();
    api.live.code=starter+old;
    assert.match(release(target,old,api,setup),/Nothing was deployed/);
    assert.deepEqual(api.writes,[]);
  }
});
test('the next release checks the old code against history without the starter',()=>{
  const api=fake();
  api.live.code=starter+old;
  api.reviewed=source=>source===old;
  release(target,next,api);
  assert.equal(api.pull().code,next);
  assert.deepEqual(api.writes,['push','version',[deploymentId,6]]);
});
test('reject nonempty, repeated or misplaced placeholders and unrelated edits',()=>{
  for(const source of ['function myFunction() { return 1; }\n'+old,
    'function myFunction() { /* keep */ }\n'+old,starter+starter+old,
    old+'\n'+starter,starter+old+'\nrun();',starter+old.replace(' = ', '=')]){
    const api=fake();
    api.live.code=source;
    api.reviewed=value=>value===old;
    assert.throws(()=>release(target,old,api,true),/differs/);
    assert.throws(()=>release(target,next,api),/Git history/);
    assert.deepEqual(api.writes,[]);
  }
});
test('a starter added only in the editor still counts as unpublished',()=>{
  const api=fake();
  api.pull=n=>n?api.live:{...api.live,code:starter+old};
  assert.throws(()=>release(target,old,api,true),/unpublished/);
  assert.deepEqual(api.writes,[]);
});

test('clasp reports the original multiline Google diagnostic and source location',()=>{
  const detail = 'Syntax error: Unexpected token: ILLEGAL\nLine 829, file Code.gs';
  assert.equal(claspFailure('push',{stderr:'\n'+detail+'\n'}),'clasp push failed.\n'+detail);
});
test('failure output excludes credentials, deployment URLs and captured stdout',()=>{
  const stderr = '403 Forbidden\nBearer private-value\nrefresh_token=private-value\nhttps://example.org/private-value\n'+'x'.repeat(50);
  const message = claspFailure('pull',{stderr,stdout:'private-output'});
  assert.match(message,/403 Forbidden/);
  assert.doesNotMatch(message,/private|https|x{30}/);
  assert.match(claspFailure('push',{error:{message:'spawn ENOENT'}}),/ENOENT/);
  assert.match(claspFailure('push',{stderr:'',stdout:'private-output'}),/No diagnostic output/);
});
test('a failed upload never creates a version or updates the deployment',()=>{
  const api=fake();
  api.push=()=>{throw new Error(claspFailure('push',{stderr:'Rejected at line 42'}))};
  assert.throws(()=>release(target,next,api),/Rejected at line 42/);
  assert.deepEqual(api.writes,[]);
});
