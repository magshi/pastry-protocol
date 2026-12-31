import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../scripts/test-worker.mjs';
const id='fake-sheet-for-testing-only';
async function home(value,headers={'oai-authenticated-user-id':'test'}){
 const response=await app.fetch(new Request('https://example.org/',{headers}),{CARE_SHEET_ID:value});
 assert.equal(response.headers.get('Cache-Control'),'no-store');
 return response.text();
}
test('signed in home links directly to Sheets without exposing credentials',async()=>{
 const page=await home(id);
 assert.match(page,/<dialog id="setup"[^]*?Open spreadsheet<\/a>[^]*?<\/dialog>/);
 assert.equal(page.match(/Open spreadsheet/g)?.length,1);
 assert.ok(page.includes('href="https://docs.google.com/spreadsheets/d/'+id+'/edit" target="_blank" rel="noopener noreferrer">Open spreadsheet</a>'));
});
test('omit link for missing identity, missing config or invalid ID',async()=>{
 for(const page of [await home(id,{}),await home(undefined),await home(id+'"/bad')])assert.ok(!page.includes('Open spreadsheet'));
});
test('configured owner restriction also applies to the sheet link',async()=>{
 for(const viewer of ['owner','different']){
  const page=await app.fetch(new Request('https://example.org/',{headers:{'oai-authenticated-user-id':viewer}}),
   {CARE_SHEET_ID:id,PWA_OWNER_ID:'owner'});
  assert.equal((await page.text()).includes(id),viewer==='owner');
 }
});
