const crypto=require('node:crypto');
const db=require('./db');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN=/^[0-9a-f]{64}$/i;
const ERROR_CODES=new Set(['NotAllowedError','InvalidStateError','TypeError','AbortError','UnknownError','SecurityError']);
let cleanupAt=0;

async function ensureSchema(){
  await db.query(`CREATE TABLE IF NOT EXISTS notification_push_receipts(
    id UUID PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subscription_id BIGINT NOT NULL, token_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    accepted_at TIMESTAMPTZ,received_at TIMESTAMPTZ,displayed_at TIMESTAMPTZ,
    provider_status INTEGER, provider_error TEXT, display_error TEXT
  )`);
  await db.query('CREATE INDEX IF NOT EXISTS notification_push_receipts_user_device ON notification_push_receipts(user_id,subscription_id,created_at DESC)');
  await cleanup();
}
async function cleanup(){
  if(Date.now()-cleanupAt<3600000)return;
  cleanupAt=Date.now();
  try{await db.query("DELETE FROM notification_push_receipts WHERE created_at<NOW()-INTERVAL '7 days'");}
  catch(e){cleanupAt=0;console.warn('[PUSH] limpeza de comprovantes indisponível',e.message);}
}
async function create(userId,subscriptionId){
  await cleanup();
  const id=crypto.randomUUID(),token=crypto.randomBytes(32).toString('hex');
  await db.query('INSERT INTO notification_push_receipts(id,user_id,subscription_id,token_hash) VALUES($1,$2,$3,$4)',[id,userId,subscriptionId,hash(token)]);
  return {id,token};
}
async function providerResult(id,{status=null,error=null}={}){
  await db.query(`UPDATE notification_push_receipts SET provider_status=$2,provider_error=$3,
    accepted_at=CASE WHEN $3::text IS NULL THEN COALESCE(accepted_at,NOW()) ELSE accepted_at END
    WHERE id=$1`,[id,status,error]);
}
function validAck(input){
  return UUID.test(String(input?.id||''))&&TOKEN.test(String(input?.token||''))&&['received','displayed','failed'].includes(input?.stage);
}
async function acknowledge(input){
  if(!validAck(input))return false;
  const error=ERROR_CODES.has(input.error)?input.error:'UnknownError';
  // A posse do nonce de uso restrito prova acesso ao payload específico.
  // Nenhum JWT, endereço de push nem detalhes de conta saem para o cliente.
  await db.query(`UPDATE notification_push_receipts SET received_at=COALESCE(received_at,NOW()),
    displayed_at=CASE WHEN $3='displayed' THEN COALESCE(displayed_at,NOW()) ELSE displayed_at END,
    display_error=CASE WHEN $3='displayed' THEN NULL WHEN $3='failed' AND displayed_at IS NULL THEN $4 ELSE display_error END
    WHERE id=$1 AND token_hash=$2 AND created_at>NOW()-INTERVAL '24 hours'`,
    [input.id,hash(input.token),input.stage,error]);
  return true;
}
function publicReceipt(row){
  if(!row)return null;
  const phase=row.displayed_at?'displayed':row.display_error?'display_failed':row.received_at?'received':row.accepted_at?'accepted':row.provider_error?'provider_failed':'pending';
  return {id:row.id,phase,createdAt:row.created_at,acceptedAt:row.accepted_at,receivedAt:row.received_at,displayedAt:row.displayed_at,
    providerStatus:row.provider_status,reason:row.display_error||row.provider_error||null};
}
async function get(userId,id){
  if(!UUID.test(String(id||'')))return null;
  const r=await db.query('SELECT id,created_at,accepted_at,received_at,displayed_at,provider_status,provider_error,display_error FROM notification_push_receipts WHERE user_id=$1 AND id=$2',[userId,id]);
  return publicReceipt(r.rows[0]);
}
async function latest(userId,endpoint){
  if(typeof endpoint!=='string'||!endpoint)return null;
  const r=await db.query(`SELECT r.id,r.created_at,r.accepted_at,r.received_at,r.displayed_at,r.provider_status,r.provider_error,r.display_error
    FROM notification_push_receipts r JOIN push_subscriptions s ON s.id=r.subscription_id
    WHERE r.user_id=$1 AND s.user_id=$1 AND s.endpoint=$2 ORDER BY r.created_at DESC LIMIT 1`,[userId,endpoint]);
  return publicReceipt(r.rows[0]);
}
module.exports={ensureSchema,create,providerResult,acknowledge,get,latest,validAck,publicReceipt};
