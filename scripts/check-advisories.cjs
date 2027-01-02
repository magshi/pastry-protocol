// Only compare advisory IDs for unchanged tooling on push/PR. Scheduled,
// manual and local checks report the entire backlog as failures.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const baseline=new Map([
  ['zod@3.25.76',['GHSA-mrhx-c7xc-m3w5']],
  ['glob@10.5.0',['GHSA-3g3m-2fjr-6pw4','GHSA-ph72-6qx5-m2gq','GHSA-w4g8-mp59-hhc3']],
  ['minimatch@9.0.9',['GHSA-g3hv-75wg-m249','GHSA-c859-jr93-m5j4']]
]);
function review(report,lock,compare=false){
  if(report.error||report.auditReportVersion!==2||!report.vulnerabilities||
    !Number.isInteger(report.metadata?.vulnerabilities?.total))throw Error('Incomplete npm audit. Check registry access.');
  const findings=[];
  for(const [name,item] of Object.entries(report.vulnerabilities)){
    // npm also lists parents such as clasp. Count their underlying advisories once.
    for(const advisory of item.via){
      if(typeof advisory==='string'){
        if(!Object.hasOwn(report.vulnerabilities,advisory))throw Error('Incomplete advisory chain');
        continue;
      }
      const id=advisory.url?.match(/\/(GHSA-[a-z0-9-]+)$/i)?.[1]||'unidentified';
      const prior=compare&&item.nodes.length>0&&item.nodes.every(node=>
        baseline.get(name+'@'+lock.packages[node]?.version)?.includes(id));
      findings.push({id,block:!prior||advisory.severity==='critical'});
    }
  }
  if(!findings.length&&report.metadata.vulnerabilities.total)throw Error('Unrecognized audit results');
  return findings;
}
function check(){
  let failed=false;
  for(const cwd of ['.','push']){
    const result=spawnSync('npm',['audit','--json','--package-lock-only','--ignore-scripts','--include=dev',
      '--registry=https://registry.npmjs.org/'],{cwd,encoding:'utf8',timeout:90000});
    if(![0,1].includes(result.status))throw Error('npm audit did not complete');
    let report;
    try{report=JSON.parse(result.stdout)}catch{throw Error('Invalid npm audit response')}
    const lock=JSON.parse(fs.readFileSync(cwd+'/package-lock.json','utf8'));
    const compare=cwd==='.'&&['push','pull_request'].includes(process.env.GITHUB_EVENT_NAME);
    const findings=review(report,lock,compare);
    if(result.status!==0&&!findings.length)throw Error('Unexpected audit exit status');
    console.log(cwd,findings.length,'underlying advisories');
    for(const {id,block} of findings){
      console.log((block?'::error::':'::warning::')+cwd+' '+id+(block?' requires review':' remains open in release tooling'));
      if(block)failed=true;
    }
  }
  if(failed)process.exitCode=1;
}
module.exports={review};
if(require.main===module)check();
