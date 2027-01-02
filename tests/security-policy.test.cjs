const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const policy=require('../scripts/check-security.cjs');
const {review}=require('../scripts/check-advisories.cjs');
const sensitive=require('../scripts/check-secrets.cjs');
test('release policy rejects workflow privilege changes, unpinned refs and disabled gates',()=>{
 const text=fs.readFileSync(path.join(__dirname,'../.github/workflows/test.yml'),'utf8');
 policy.workflow(text);
 for(const [a,b] of [['contents: read','contents: write'],['pull_request:','pull_request_target:'],
  ['ubuntu-latest','self-hosted'],['persist-credentials: false','persist-credentials: true'],
  ['npm run verify','echo ok'],[/checkout@[a-f0-9]+/,'checkout@main'],['node build.mjs','echo secrets.TEST']])
   assert.throws(()=>policy.workflow(text.replace(a,b)));
});
test('review lockfile sources, integrity, lifecycle scripts and direct pins',()=>{
 const pkg=require('../push/package.json'),lock=require('../push/package-lock.json');
 policy.dependencies(pkg,lock);
 for(const change of [{resolved:'file:local'},{integrity:''},{hasInstallScript:true}]){
   const copy=structuredClone(lock);
   Object.assign(copy.packages['node_modules/@noble/curves'],change);
   assert.throws(()=>policy.dependencies(pkg,copy));
 }
});
test('common private exports and synthetic credential markers are caught',()=>{
 for(const file of ['.env.local','target.json','private/.clasprc.json','report.xlsx','settings.har','client_secret_fake.json'])
   assert.equal(sensitive(file,''),true);
 for(const prefix of ['ya29.','1//','GOCSPX-','https://web.push.apple.com/','REMINDER_SEED="','refresh_token="'])
   assert.equal(sensitive('fixture',prefix+'x'.repeat(40)+'"'),true);
 assert.equal(sensitive('asset.js','A'.repeat(40)+'1//'+'B'.repeat(40)),false);
 assert.equal(sensitive('fixture','token: '+'1//'+'B'.repeat(40)),true);
 assert.equal(sensitive('guide.md','Configure REMINDER_SEED in Script Properties.'),false);
});
test('full advisory checks block the backlog and PR checks reject new advisories or versions',()=>{
 const lock={packages:{zod:{version:'3.25.76'}}};
 const advisory={url:'https://github.com/advisories/GHSA-mrhx-c7xc-m3w5',severity:'high'};
 const report={auditReportVersion:2,metadata:{vulnerabilities:{total:1}},vulnerabilities:{zod:{nodes:['zod'],via:[advisory]}}};
 assert.ok(review(report,lock)[0].block);
 assert.equal(review(report,lock,true)[0].block,false);
 for(const change of [{severity:'critical'},{url:'unknown'}]){
   const copy=structuredClone(report);
   Object.assign(copy.vulnerabilities.zod.via[0],change);
   assert.ok(review(copy,lock,true)[0].block);
 }
 lock.packages.zod.version='4.0.0';
 assert.ok(review(report,lock,true)[0].block);
 assert.throws(()=>review({},lock));
});
