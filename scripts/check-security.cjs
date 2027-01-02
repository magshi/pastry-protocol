// Dependency-free policy checks. These supplement review, not a YAML parser
// or a guarantee against a change that also edits this checker.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const read=file=>fs.readFileSync(file,'utf8');
const json=file=>JSON.parse(read(file));
function workflow(text){
  assert.match(text,/^permissions:\n  contents: read\njobs:/m,'Require explicit read-only workflow permissions');
  assert.doesNotMatch(text,/pull_request_target|workflow_run|self-hosted|(?<!-)\bsecrets\s*[.[]|write-all|:\s*write\b|persist-credentials:\s*true|id-token:|\.clasprc|clasp:|github\.token/i,'CI must stay unprivileged');
  const actions=text.split('\n').filter(s=>/\buses\s*:/.test(s));
  assert.ok(actions.length>0);
  for(const action of actions)
    assert.match(action,/^\s*- uses: actions\/(checkout|setup-node)@[0-9a-f]{40}(?:\s+#.*)?$/,'Review action source and pin full SHA');
  const checkout=actions.filter(a=>a.includes('actions/checkout@')).length;
  assert.ok(checkout>0);
  assert.equal((text.match(/persist-credentials: false/g)||[]).length,checkout);
  for(const required of ['node scripts/check-secrets.cjs --history','npm run verify','node scripts/check-advisories.cjs','node build.mjs','git diff --exit-code --quiet -- ../Code.gs'])
    assert.ok(text.includes(required),'Missing required CI step '+required);
}
function dependencies(pkg,lock){
  assert.equal(lock.lockfileVersion,3);
  for(const field of ['dependencies','devDependencies','optionalDependencies']){
    assert.deepEqual(pkg[field]||{},lock.packages[''][field]||{},'Lockfile out of sync');
    for(const [name,version] of Object.entries(pkg[field]||{})){
      assert.match(version,/^\d+\.\d+\.\d+$/,'Pin direct dependencies');
      assert.equal(lock.packages['node_modules/'+name]?.version,version);
    }
  }
  for(const [key,p] of Object.entries(lock.packages)){
    if(!key)continue;
    assert.match(p.resolved||'',/^https:\/\/registry\.npmjs\.org\/[a-z0-9@_./+-]+\.tgz$/i,'Unreviewed package source');
    assert.match(p.integrity||'',/^sha512-[A-Za-z0-9+/]{86}==$/,'Missing SHA-512 integrity');
    assert.ok(!p.hasInstallScript||key==='node_modules/esbuild','Review new install script');
  }
}
function check(){
  assert.deepEqual(fs.readdirSync('.github/workflows'),['test.yml'],'Review new workflow privileges');
  workflow(read('.github/workflows/test.yml'));
  for(const prefix of ['','push/'])dependencies(json(prefix+'package.json'),json(prefix+'package-lock.json'));
  const scripts=json('package.json').scripts;
  assert.equal(scripts['clasp:release'],'node scripts/clasp-release.cjs release');
  assert.ok(!scripts['clasp:deploy']&&!scripts['clasp:push']);
  for(const pkg of [json('package.json'),json('push/package.json'),json('pwa/package.json')]){
    for(const hook of ['preinstall','install','postinstall','prepare','pretest','preverify','preclasp:release','postclasp:release'])
      assert.ok(!pkg.scripts?.[hook],'Review lifecycle script '+hook);
  }
  const app=json('pwa/package.json');
  assert.ok(!app.dependencies&&!app.devDependencies,'Review new PWA dependencies');
  assert.match(read('scripts/clasp-release.cjs'),/run\('npm',\['run','verify'\],root,true\)/);
  assert.deepEqual(read('.claspignore').trim().split(/\r?\n/),['**/**','!Code.gs','!appsscript.json']);
  console.log('Release, workflow and dependency policy checks passed.');
}
module.exports={workflow,dependencies};
if(require.main===module)check();
