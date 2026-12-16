const {test}=require('node:test');
const assert=require('node:assert/strict');
const dbPath=require.resolve('../backend/services/db');
const queries=[];
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{query:async(sql,params)=>{
  queries.push({sql,params});
  if(sql.includes('RETURNING id'))return {rows:[{id:7}]};
  if(sql.includes('COUNT(*)'))return {rows:[{unread:1}]};
  return {rows:[]};
}}};
const inbox=require('../backend/services/notificationInbox');
test('inbox stores alerts even without an active push subscription, with a unique summary key',async()=>{
  await inbox.ensureSchema();
  assert.equal(await inbox.add(12,'summary',{title:'Resumo',body:'Saldo indisponível'},'summary:2026-12-16 08:00'),7);
  const insert=queries.findLast(q=>q.sql.includes('INSERT INTO notification_inbox'));
  assert.match(insert.sql,/ON CONFLICT\(user_id,event_key\)/);
  assert.deepEqual(insert.params,[12,'summary','Resumo','Saldo indisponível','summary:2026-12-16 08:00']);
  await inbox.outcome(12,7,{sent:false,reason:'no_active_push_subscription'});
  assert.deepEqual(queries.at(-1).params,[12,7,'no_device']);
  await inbox.outcome(12,7,{sent:true});
  assert.deepEqual(queries.at(-1).params,[12,7,'accepted']);
});
test('inbox read and list queries are scoped to the authenticated user',async()=>{
  const result=await inbox.list(23);
  assert.equal(result.unread,1);
  assert(queries.slice(-2).every(q=>q.sql.includes('user_id=$1')&&q.params[0]===23));
  await inbox.markRead(23);
  assert.match(queries.at(-1).sql,/WHERE user_id=\$1/);
  assert.deepEqual(queries.at(-1).params,[23]);
});
