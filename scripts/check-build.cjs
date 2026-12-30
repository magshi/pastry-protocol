// Run the packaging smoke test in isolation, even with a private checkout.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const cwd=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pastry-'));
try {
 for(const dir of ['scripts','worker','.openai'])fs.mkdirSync(path.join(cwd,dir));
 for(const file of ['scripts/build.sh','scripts/validate-artifact.mjs','worker/index.js'])
   fs.copyFileSync('pwa/'+file,path.join(cwd,file));
 fs.copyFileSync('pwa/.openai/hosting.example.json',path.join(cwd,'.openai/hosting.json'));
 execFileSync('bash',['scripts/build.sh'],{cwd,stdio:'inherit'});
 execFileSync(process.execPath,['scripts/validate-artifact.mjs'],{cwd,stdio:'inherit'});
} finally {fs.rmSync(cwd,{recursive:true,force:true})}
