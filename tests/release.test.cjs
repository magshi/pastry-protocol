const test=require('node:test');
const assert=require('node:assert/strict');
const sensitive=require('../scripts/check-secrets.cjs');
test('private paths and credentials are flagged without real fixtures',()=>{
 for(const name of ['.clasp.json','pwa/.openai/hosting.json','backup.csv','.env.local'])assert.ok(sensitive(name,''));
 for(const body of ['PWA_TOKEN: "'+'x'.repeat(40)+'"', 'https://script.google.com/macros/s/'+'x'.repeat(50)+'/exec'])assert.ok(sensitive('demo',body));
 assert.ok(!sensitive('.clasp.example.json','"scriptId": "REPLACE_WITH_YOUR_SCRIPT_ID"'));
});
