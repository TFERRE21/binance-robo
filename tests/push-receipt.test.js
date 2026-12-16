const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const dbPath=require.resolve('../backend/services/db');
const queries=[];
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{query:async(sql,params)=>{queries.push({sql,params});return {rows:[]};}}};
const receipts=require('../backend/services/pushReceipt');
const id='12345678-1234-1234-1234-123456789abc';
const token='a'.repeat(64);

test('receipt token is random, stored hashed, and scoped to the user and subscription',async()=>{
 const r=await receipts.create(2,3);
 assert.match(r.id,/^[0-9a-f-]{36}$/);assert.match(r.token,/^[0-9a-f]{64}$/);assert.notEqual(r.token,token);
 const insert=queries.findLast(q=>q.sql.includes('INSERT INTO notification_push_receipts'));
 assert.deepEqual(insert.params,[r.id,2,3,crypto.createHash('sha256').update(r.token).digest('hex')]);
 assert.equal(await receipts.acknowledge({id,token:'bad',stage:'displayed'}),false);
 assert.equal(await receipts.acknowledge({id,token,stage:'displayed'}),true);
 const update=queries.at(-1);assert.match(update.sql,/token_hash=\$2/);assert.equal(update.params[1],crypto.createHash('sha256').update(token).digest('hex'));
});
test('provider accepted is not the same as browser received or displayed',()=>{
 const row={id,created_at:'now',accepted_at:'now',token_hash:'never expose'};
 assert.equal(receipts.publicReceipt(row).phase,'accepted');
 assert.equal(receipts.publicReceipt({...row,received_at:'now'}).phase,'received');
 assert.equal(receipts.publicReceipt({...row,received_at:'now',display_error:'NotAllowedError'}).phase,'display_failed');
 assert.equal(receipts.publicReceipt({...row,received_at:'now',displayed_at:'now'}).phase,'displayed');
 assert(!('token_hash' in receipts.publicReceipt(row)));
});
async function simulatePush(show){
 const events={},acks=[],notifications=[];
 const self={location:{origin:'https://criptoprobot.com.br'},registration:{showNotification:async(title,options)=>{notifications.push({title,options});return show(notifications.length);}},addEventListener:(name,f)=>events[name]=f};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../publico/sw.js'),'utf8'),{self,URL,fetch:async(url,options)=>{acks.push(JSON.parse(options.body));return {ok:true};},console});
 let lifetime;
 events.push({data:{json:()=>({title:'Teste',body:'Mensagem',receipt:{id,token}})},waitUntil:p=>lifetime=p});
 await lifetime;return {acks,notifications};
}
test('service worker confirms receipt and successful notification creation',async()=>{
 const {acks,notifications}=await simulatePush(()=>Promise.resolve());
 assert.equal(notifications.length,1);assert.deepEqual(acks.map(a=>a.stage),['received','displayed']);
});
test('service worker retries minimal notification and records actual display error',async()=>{
 const e=new Error('permission');e.name='NotAllowedError';
 const result=await simulatePush(()=>Promise.reject(e));
 assert.equal(result.notifications.length,2);
 assert.deepEqual(result.acks.map(a=>a.stage),['received','failed']);
 assert.equal(result.acks[1].error,'NotAllowedError');
});

test('offline fallback only handles same origin page navigation and never caches user data',async()=>{
 const events={},cached=[];
 const self={location:{origin:'https://criptoprobot.com.br'},addEventListener:(name,fn)=>events[name]=fn};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../publico/sw.js'),'utf8'),{self,URL,Response,fetch:async()=>{throw Error('offline');},caches:{match:async key=>{cached.push(key);return new Response('offline');}}});
 let result;
 const emit=(url,mode)=>events.fetch({request:{url,method:'GET',mode},respondWith:p=>result=p});
 emit('https://criptoprobot.com.br/api/notifications/inbox','cors');
 assert.equal(result,undefined);
 emit('https://criptoprobot.com.br/index.html','navigate');
 assert.equal(await (await result).text(),'offline');
 assert.deepEqual(cached,['/offline.html']);
});
