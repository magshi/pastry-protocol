// Offline checks for the credential formats used here. Never print matches.
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:64*1024*1024});
function sensitive(path,body,historyBlob=''){
  // PR #53 used a synthetic sheet ID. Remove only that literal from the
  // original test blob during history scans. Keep scanning the rest.
  if(path==='pwa/tests/updates.test.mjs' && historyBlob==='0e0a59ade5742b7b2cd76401e4fb48a23e17d871')
    body=body.replace("private-test-sheet-id-12345","mock");
  return /(^|\/)(\.clasp(rc)?\.json|\.env(\..+)?|hosting\.json|target\.json|\.npmrc|(?:credentials|client_secret|service-account)[^/]*\.json|[^/]*\.(?:csv|tsv|xlsx|pem|p12|key|har|log|tar\.gz))$/i.test(path)
    || /(?:script\.google\.com\/macros\/s\/|docs\.google\.com\/spreadsheets\/d\/)[\w-]{25,}/.test(body)
    || /(?:ya29\.|(?:^|[^A-Za-z0-9+/])1\/\/|GOCSPX-)[A-Za-z0-9._~-]{24,}/.test(body)
    || /https:\/\/(?:web\.push\.apple\.com\/|fcm\.googleapis\.com\/(?:fcm\/send|wp)\/|updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/)[\w=-]{32,}/.test(body)
    || /(?:refresh_token|access_token|client_secret|REMINDER_SEED|deploymentId|PWA_OWNER_ID)["']?\s*[:=]\s*["'][\w./=-]{20,}/i.test(body)
    || /(?:SIRI_TOKEN|PWA_TOKEN|API_TOKEN|CONNECTION_KEY|SPREADSHEET_ID|CARE_SHEET_ID|token|scriptId)["']?\s*[:=,]\s*["'](?!REPLACE_WITH_)[\w-]{20,}/i.test(body)
    || /\b(?:github_pat_[\w]{30,}|gh[pousr]_\w{30,}|AIza[\w-]{35}|AKIA[A-Z0-9]{16})\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|["'][a-fA-F0-9]{64}["']/.test(body);
}
module.exports=sensitive;
if(require.main===module){
 const seen=new Set();
 const history=process.argv.includes('--history');
 if(history&&git('rev-parse','--is-shallow-repository').trim()==='true')throw Error('Fetch full history first');
 const refs=history?git('rev-list','--all').trim().split('\n'):[null];
 for(const ref of refs){
   const entries=ref?git('ls-tree','-rz',ref):git('ls-files','-z');
   for(const entry of entries.split('\0').filter(Boolean)){
     const idx=entry.indexOf('\t');
     const path=ref?entry.slice(idx+1):entry;
     const sha=ref?entry.slice(0,idx).split(' ')[2]:'';
     if(seen.has(path+sha))continue;
     seen.add(path+sha);
     const body=ref?git('cat-file','blob',sha):readFileSync(path,'utf8');
     if(sensitive(path,body,sha)){
       console.error('Review possible private material',JSON.stringify(path),ref||'working tree');
       process.exitCode=1;
     }
   }
 }
 console.log('Checked',seen.size,'file versions.');
}
