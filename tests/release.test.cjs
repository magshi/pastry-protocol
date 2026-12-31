const test=require('node:test');
const assert=require('node:assert/strict');
const sensitive=require('../scripts/check-secrets.cjs');
test('private paths and credentials are flagged without real fixtures',()=>{
 for(const name of ['.clasp.json','pwa/.openai/hosting.json','backup.csv','.env.local'])assert.ok(sensitive(name,''));
 for(const body of ['PWA_TOKEN: "'+'x'.repeat(40)+'"', 'https://script.google.com/macros/s/'+'x'.repeat(50)+'/exec'])assert.ok(sensitive('demo',body));
 assert.ok(!sensitive('.clasp.example.json','"scriptId": "REPLACE_WITH_YOUR_SCRIPT_ID"'));
});
test('only the original updates fixture in history gets the sheet ID exception',()=>{
 const path='pwa/tests/updates.test.mjs',blob='0e0a59ade5742b7b2cd76401e4fb48a23e17d871';
 const field=value=>"CARE_SHEET_ID:'"+value+"'";
 const fixture=field('private-test-sheet-id-12345');
 assert.equal(sensitive(path,fixture,blob),false);
 assert.ok(sensitive(path,fixture));
 assert.ok(sensitive(path,fixture,'changed'));
 assert.ok(sensitive('other',fixture,blob));
 assert.ok(sensitive(path,fixture+'\n'+field('x'.repeat(25)),blob));
});
