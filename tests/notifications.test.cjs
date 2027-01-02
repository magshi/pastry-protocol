const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const crypto=require('node:crypto');
const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../Code.gs'),'utf8');
const b64=b=>Buffer.from(b).toString('base64url');
function setup(){
 const map=new Map([['TIMEZONE','UTC']]);
 const props={getProperty:k=>map.get(k),setProperty:(k,v)=>map.set(k,v),deleteProperty:k=>map.delete(k)};
 const sandbox=vm.createContext({
   PropertiesService:{getScriptProperties:()=>props},
   ContentService:{createTextOutput:s=>({setMimeType:()=>JSON.parse(s)}),MimeType:{JSON:'json'}},
   LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
   Utilities:{
     formatDate:(d,z,f)=>f==='H'?d.getUTCHours():d.toISOString().slice(0,f==='yyyy-MM-dd'?10:16),
     newBlob:s=>({getBytes:()=>Array.from(Buffer.from(s))}),
     base64EncodeWebSafe:b64,base64DecodeWebSafe:s=>Array.from(Buffer.from(s,'base64url')),
     getUuid:crypto.randomUUID
   }
 });
 vm.runInContext(source,sandbox);
 return {sandbox,props,map};
}
const settings={before:30,mark:true,mid:6,late:30,vial:28};
const receiver=crypto.createECDH('prime256v1');
const publicKey=receiver.generateKeys(),auth=crypto.randomBytes(16);
const sub={endpoint:'https://web.push.apple.com/example',keys:{auth:b64(auth),p256dh:b64(publicKey)}};
const seed=b64(crypto.randomBytes(64));

test('Apps Script packet verifies and decrypts with independent Node Web Push receiver',()=>{
 const {sandbox:s}=setup();
 const keys=s.pushKeys_(seed);
 const packet=s.pushPacket_(keys,sub,'Glucose · test','mid',100000,'uuid');
 assert.equal(packet.followRedirects,false);
 const [token,k]=packet.headers.Authorization.slice(8).split(', k=');
 const [head,claims,signature]=token.split('.');
 assert.equal(JSON.parse(Buffer.from(claims,'base64url')).aud,'https://web.push.apple.com');
 const raw=Buffer.from(k,'base64url');
 const key=crypto.createPublicKey({format:'jwk',key:{kty:'EC',crv:'P-256',x:b64(raw.subarray(1,33)),y:b64(raw.subarray(33))}});
 assert.ok(crypto.verify('sha256',Buffer.from(head+'.'+claims),{key,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')));
 const buf=Buffer.from(packet.payload),salt=buf.subarray(0,16),sender=buf.subarray(21,86);
 assert.equal(buf.readUInt32BE(16),4096);
 const ikm=crypto.hkdfSync('sha256',receiver.computeSecret(sender),auth,Buffer.concat([Buffer.from('WebPush: info\0'),publicKey,sender]),32);
 const derive=(type,len)=>crypto.hkdfSync('sha256',ikm,salt,'Content-Encoding: '+type+'\0',len);
 const decipher=crypto.createDecipheriv('aes-128-gcm',derive('aes128gcm',16),derive('nonce',12));
 decipher.setAuthTag(buf.subarray(-16));
 const clear=Buffer.concat([decipher.update(buf.subarray(86,-16)),decipher.final()]);
 assert.equal(clear.at(-1),2);
 assert.deepEqual(JSON.parse(clear.subarray(0,-1)),{body:'Glucose · test',kind:'mid',expires:400000});
});
test('late injection moves all times across midnight, skip or uncertainty pauses, vial independent',()=>{
 const {sandbox:s}=setup();
 const time=new Date('2026-12-31T22:15Z'),last={time,valid:true};
 const due=(minutes,event=last,since=0)=>Array.from(s.dueReminders_({settings,since},event,'2026-12-04',new Date(+time+minutes*60000)),r=>r.kind);
 assert.deepEqual(due(360),['mid']);
 assert.deepEqual(due(690),['vial','before']);
 assert.deepEqual(due(725),['vial','mark']);
 assert.deepEqual(due(750),['vial','late']);
 assert.deepEqual(due(762),['vial']);
 assert.deepEqual(due(720,last,+time+721*60000),['vial']);
 for(const event of [null,{...last,skip:true},{...last,valid:false}])assert.deepEqual(due(720,event),['vial']);
});
test('enrollment is private, validates destination, reserves a single alert, disable stops clock reads',()=>{
 const {sandbox:s,map,props}=setup();
 const call=p=>s.notificationSettings_(props,p);
 assert.equal(call({operation:'status',seed}).success,false);
 map.set('REMINDER_CLOCK','installed');
 const status=call({operation:'status',seed});
 assert.equal(status.seed,undefined);
 const enable={operation:'enable',subscription:sub,settings,publicKey:status.publicKey};
 assert.equal(call({...enable,subscription:{...sub,endpoint:'https://web.push.apple.com.example.org/abc'}}).success,false);
 assert.equal(call(enable).success,true);
 assert.equal(call({operation:'status'}).other,true);
 assert.equal(call({operation:'disable'}).success,false);
 const d=JSON.parse(map.get('REMINDER_DEVICE'));d.since=0;map.set('REMINDER_DEVICE',JSON.stringify(d));
 let count=0;
 s.SpreadsheetApp={openById:()=>({})};s.spreadsheetId=()=>1;
 s.history=(_,now)=>[{date:s.day(now)}];
 const start=new Date(Date.now()-720*60000);
 s.events=()=>[{time:start,valid:true}];
 s.UrlFetchApp={fetch:()=>{count++;return {getResponseCode:()=>201}}};
 s.checkReminders();s.checkReminders();
 assert.equal(count,1);
 assert.equal(call({operation:'disable',receiver:sub.endpoint}).success,true);
 s.history=()=>assert.fail();s.checkReminders();
});
