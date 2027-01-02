// Keep OAuth in a named local clasp profile. Never push from the checkout.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {isDeepStrictEqual} = require('node:util');
const {createInterface} = require('node:readline/promises');
const root = path.resolve(__dirname, '..');
const executable = path.join(root, 'node_modules/.bin/clasp');
const config = path.join(os.homedir(), '.config/pastry-protocol/target.json');
const names = ['Code.gs','appsscript.json'];
const clean = s => s.replace(/\r\n/g,'\n').trimEnd();
const read = file => fs.readFileSync(file,'utf8');
const check = (ok, message) => { if (!ok) throw new Error(message); };
const valid = id => typeof id === 'string' && /^[\w-]{20,200}$/.test(id);
function claspFailure(operation,result) {
  // clasp writes CLI errors to stderr even in JSON mode. Never dump stdout
  // (deployment data), the command arguments, or the full process result.
  const detail = result.stderr?.trim() || result.error?.message || result.signal;
  const reason = detail
    ?.replace(/\x1b\[[0-9;]*m/g,'')
    .replace(/https?:\/\/\S+/gi,'[URL]')
    .replace(/\bBearer\s+\S+/gi,'Bearer [redacted]')
    .replace(/(["']?(?:access_token|refresh_token|id_token|client_secret|authorization|api_token|pwa_token|siri_token|code_verifier)["']?\s*[:=]\s*)["']?[^"'\s,}]+["']?/gi,'$1[redacted]')
    .replace(/[\w.-]{30,}/g,'[redacted]')
    .slice(0,2000);
  return 'clasp '+operation+' failed.'+(reason ? '\n'+reason : ' No diagnostic output. Check the Apps Script API, account and project.');
}
function run(cmd,args,cwd,interactive=false) {
  const result = spawnSync(cmd,args,{cwd,encoding:'utf8',stdio:interactive?'inherit':'pipe'});
  if (result.status!==0) {
    if (cmd===executable) {
      const operation = args.find(a=>['push','pull','login','list-deployments','create-version','update-deployment','show-file-status'].includes(a));
      throw new Error(claspFailure(operation,result));
    }
    throw new Error(cmd+' failed. Check the checkout and installed dependencies.');
  }
  return result.stdout?.trim();
}
const git = (...args) => run('git',args,root);
function clasp(dir,...args) {
  const login = args[0]==='login';
  const output = run(executable,['--user','pastry-protocol',...(login?[]:['--json']),...args],dir,login);
  if (!login) return JSON.parse(output);
}
function workspace(scriptId,work) {
  check(valid(scriptId),'Invalid Script ID. Copy it from Project Settings.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'pastry-'));
  try {
    fs.writeFileSync(path.join(dir,'.clasp.json'),JSON.stringify({scriptId,rootDir:'.',scriptExtensions:['gs']}));
    return work(dir);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
function onlyProjectFiles(files) {
  check(isDeepStrictEqual([...files].sort(),names),'Expected only Code.gs and appsscript.json. Review the project before continuing.');
}
function pull(id,version) {
  return workspace(id, dir=>{
    onlyProjectFiles(clasp(dir,'pull',...(version?['--versionNumber',String(version)]:[])).pulledFiles);
    return {code:clean(read(path.join(dir,names[0]))),manifest:JSON.parse(read(path.join(dir,names[1])))};
  });
}
function select(list,id) {
  check(valid(id),'Invalid deployment ID.');
  const entry = list.find(d=>d.deploymentId===id);
  check(Number.isInteger(entry?.versionNumber)&&entry.versionNumber>0,'Existing numbered deployment not found. Check the web app URL.');
  return entry.versionNumber;
}
function release({deploymentId},code,api,setup=false) {
  const previous = select(api.list(),deploymentId);
  const live = api.pull(previous);
  const head = api.pull();
  check(isDeepStrictEqual(live,head),'Google has unpublished changes. Compare them in Apps Script first.');
  const version = source => source.match(/^const SCRIPT_RELEASE\s*=\s*['"](\d+\.\d+\.\d+)['"]/m)?.[1];
  check(version(code)&&version(live.code),'Missing Pastry Protocol release marker.');
  // Ignore one empty starter function only when comparing Google with Git.
  // Editor drift, staged uploads and numbered versions still use strict checks.
  const deployed = live.code.replace(/^function myFunction\(\) \{[ \t\n]*\}[ \t]*\n(?:[ \t]*\n)*/, '');
  if (live.code===code || deployed===code) return 'Verified version '+previous+'. Code is current. Nothing was deployed.';
  check(!setup,'The deployed code differs from this checkout. Compare Code.gs before setup.');
  check(api.reviewed(deployed),'Deployed Code.gs differs from Git history. Review it before pushing.');
  check(version(code)!==version(live.code),'Bump SCRIPT_RELEASE before deploying changed code.');
  const next = {code,manifest:live.manifest};
  const label = 'Pastry Protocol '+version(code);
  console.log('Previous Google version '+previous+'. Keep this number for rollback.');
  check(isDeepStrictEqual(api.pull(),head),'Editor changed during preflight. Review Google before retrying.');
  api.push(next);
  check(isDeepStrictEqual(api.pull(),next),'Upload verification failed. Check the unpublished project.');
  const n = api.create(label);
  check(Number.isInteger(n)&&n>previous&&isDeepStrictEqual(api.pull(n),next),'Version verification failed. Deployment stopped.');
  check(select(api.list(),deploymentId)===previous,'Deployment changed during release. Review Google versions.');
  api.update(deploymentId,n,label);
  check(select(api.list(),deploymentId)===n,'Could not confirm the live deployment. Check Manage deployments.');
  return 'Verified '+label+' on Google version '+n+'. Check Settings → Diagnostics and Siri last glucose.';
}
function client(scriptId) {
  const invoke = (...args)=>workspace(scriptId,dir=>clasp(dir,...args));
  return {
    list:()=>invoke('list-deployments'),
    pull:n=>pull(scriptId,n),
    reviewed:source=>git('log','--format=%H','--','Code.gs').split('\n').some(sha=>
      clean(git('show',sha+':Code.gs'))===source),
    push:({code,manifest})=>workspace(scriptId,dir=>{
      fs.writeFileSync(path.join(dir,names[0]),code+'\n');
      fs.writeFileSync(path.join(dir,names[1]),JSON.stringify(manifest,null,2)+'\n');
      onlyProjectFiles(clasp(dir,'show-file-status').filesToPush);
      clasp(dir,'push','--force'); // Staged from the verified Google manifest.
    }),
    create:label=>invoke('create-version',label).versionNumber,
    update:(id,n,label)=>invoke('update-deployment',id,'--versionNumber',String(n),'--description',label)
  };
}
async function main() {
  process.umask(0o077);
  const setup = process.argv[2]==='setup';
  check(setup||process.argv[2]==='release','Use clasp:setup or clasp:release.');
  check(fs.existsSync(executable),'Run npm ci --ignore-scripts first.');
  const code = clean(read(path.join(root,'Code.gs')));
  if (setup) {
    const rl = createInterface({input:process.stdin,output:process.stdout});
    try {
      const scriptId = (await rl.question('Apps Script → Project Settings → Script ID: ')).trim();
      workspace(scriptId,dir=>{
        const oauthScopes = ['script.projects','script.deployments','script.webapp.deploy','userinfo.email']
          .map(name=>'https://www.googleapis.com/auth/'+name);
        fs.writeFileSync(path.join(dir,names[1]),JSON.stringify({oauthScopes}));
        clasp(dir,'login','--use-project-scopes');
      });
      const url = (await rl.question('Existing web app URL ending in /exec (Manage deployments): ')).trim();
      const deploymentId = url.match(/^https:\/\/script\.google\.com\/macros\/s\/([\w-]+)\/exec$/)?.[1];
      check(valid(deploymentId),'Paste the existing web app URL ending in /exec.');
      const target = {scriptId,deploymentId};
      console.log(release(target,code,client(scriptId),true));
      fs.mkdirSync(path.dirname(config),{recursive:true,mode:0o700});
      const temp = config+'.'+process.pid;
      fs.writeFileSync(temp,JSON.stringify(target),{flag:'wx',mode:0o600});
      fs.renameSync(temp,config);
      console.log('Saved the verified target locally. Next time run npm run clasp:release.');
    } finally { rl.close(); }
  } else {
    check(fs.existsSync(config),'Run npm run clasp:setup first.');
    const target = JSON.parse(read(config));
    check(valid(target.scriptId)&&valid(target.deploymentId),'Run npm run clasp:setup again.');
    check(git('branch','--show-current')==='main'&&!git('status','--porcelain'),'Start on a clean main branch.');
    const sha = git('rev-parse','HEAD');
    git('fetch','origin','main');
    check(sha===git('rev-parse','FETCH_HEAD'),'Update main with git pull --ff-only, then retry.');
    run('npm',['run','verify'],root,true);
    check(sha===git('rev-parse','HEAD')&&!git('status','--porcelain')&&clean(git('show','HEAD:Code.gs'))===code,'Checkout changed while testing.');
    console.log(release(target,code,client(target.scriptId)));
  }
}
module.exports = {release,onlyProjectFiles,select,claspFailure};
if (require.main===module) main().catch(err=>{
  console.error(err instanceof SyntaxError?'Invalid JSON from clasp or local settings. Check the installation.':err.message);
  process.exitCode=1;
});
