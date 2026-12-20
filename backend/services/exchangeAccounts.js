const db=require('./db');
const crypto=require('node:crypto');
const {encrypt,decrypt}=require('./cryptoService');
const {CATALOG,readExchange}=require('./exchangeAdapters');
const LIMIT=10;
const events=new (require('node:events').EventEmitter)();
let schema;
function ensureSchema(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS external_exchange_accounts(
    id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exchange TEXT NOT NULL CHECK(exchange IN ('bybit','okx','kucoin','bitget')),
    name TEXT NOT NULL,credentials_encrypted TEXT NOT NULL,key_fingerprint TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(user_id,exchange,key_fingerprint));
    CREATE INDEX IF NOT EXISTS external_exchange_accounts_user ON external_exchange_accounts(user_id,id)`).catch(e=>{schema=null;throw e;});
  return schema;
}
const publicFields='id,exchange,name,active,created_at,updated_at';
function publicAccount(a){return {id:String(a.id),exchange:a.exchange,exchangeName:CATALOG[a.exchange]?.name,scope:CATALOG[a.exchange]?.scope,tradeEnabled:false,tradeSupported:true,name:a.name,active:a.active,createdAt:a.created_at,updatedAt:a.updated_at};}
async function list(userId){await ensureSchema();return (await db.query('SELECT '+publicFields+' FROM external_exchange_accounts WHERE user_id=$1 ORDER BY id',[userId])).rows.map(publicAccount);}
async function portfolioAccounts(userId){await ensureSchema();return (await db.query('SELECT id,exchange,name,active,credentials_encrypted FROM external_exchange_accounts WHERE user_id=$1 ORDER BY id',[userId])).rows.map(a=>({...a,id:'external:'+a.id,externalId:String(a.id),scope:CATALOG[a.exchange]?.scope}));}
function fingerprint(key){return crypto.createHash('sha256').update(key).digest('hex');}
async function get(userId,id){await ensureSchema();return (await db.query('SELECT id,exchange,name,active,credentials_encrypted FROM external_exchange_accounts WHERE user_id=$1 AND id=$2',[userId,id])).rows[0]||null;}
async function read(account){const c=JSON.parse(decrypt(account.credentials_encrypted));return readExchange(account.exchange,c);}
async function create(userId,exchange,name,creds){
  await ensureSchema();
  // Validate connection before writing a key; never return credentials or provider response.
  await readExchange(exchange,creds);
  const client=await db.connect();
  try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['external-exchange:'+userId]);
    const count=(await client.query('SELECT COUNT(*)::int AS total FROM external_exchange_accounts WHERE user_id=$1',[userId])).rows[0].total;
    if(count>=LIMIT)throw Object.assign(new Error('Limite técnico de '+LIMIT+' APIs adicionais por conta.'),{safe:true});
    const row=(await client.query('INSERT INTO external_exchange_accounts(user_id,exchange,name,credentials_encrypted,key_fingerprint) VALUES($1,$2,$3,$4,$5) RETURNING '+publicFields,[userId,exchange,name,encrypt(JSON.stringify(creds)),fingerprint(creds.key)])).rows[0];
    await client.query('COMMIT');events.emit('change',userId);return publicAccount(row);
  }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')throw Object.assign(new Error('Esta API já está vinculada à sua conta.'),{safe:true});throw e;}finally{client.release();}
}
async function update(userId,id,name,active,creds){
  const current=await get(userId,id);if(!current)return null;
  if(creds)await readExchange(current.exchange,creds);
  try{
    const r=await db.query('UPDATE external_exchange_accounts SET name=COALESCE($3,name),active=COALESCE($4::boolean,active),credentials_encrypted=COALESCE($5,credentials_encrypted),key_fingerprint=COALESCE($6,key_fingerprint),trade_uid=CASE WHEN $5::text IS NOT NULL THEN NULL ELSE trade_uid END,updated_at=NOW() WHERE user_id=$1 AND id=$2 RETURNING '+publicFields,[userId,id,name,active,creds?encrypt(JSON.stringify(creds)):null,creds?fingerprint(creds.key):null]);
    if(r.rows.length)events.emit('change',userId);return r.rows.length?publicAccount(r.rows[0]):null;
  }catch(e){if(e.code==='23505')throw Object.assign(new Error('Esta API já está vinculada à sua conta.'),{safe:true});throw e;}
}
async function remove(userId,id){await ensureSchema();const removed=(await db.query('DELETE FROM external_exchange_accounts WHERE user_id=$1 AND id=$2',[userId,id])).rowCount>0;if(removed)events.emit('change',userId);return removed;}
module.exports={ensureSchema,list,portfolioAccounts,get,read,create,update,remove,LIMIT,events};
