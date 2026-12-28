// Histórico privado, independente do serviço de push. Nenhum segredo de API é armazenado.
const db = require('./db');
let cleanupAt=0;
async function ensureSchema(){
  await db.query(`CREATE TABLE IF NOT EXISTS notification_inbox (
    id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, event_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ,
    push_state TEXT NOT NULL DEFAULT 'pending',
    UNIQUE(user_id,event_key)
  )`);
  await db.query(`ALTER TABLE notification_inbox ADD COLUMN IF NOT EXISTS email_state TEXT NOT NULL DEFAULT 'not_requested';
    ALTER TABLE notification_inbox ADD COLUMN IF NOT EXISTS whatsapp_state TEXT NOT NULL DEFAULT 'not_requested';
    ALTER TABLE notification_inbox ADD COLUMN IF NOT EXISTS native_state TEXT NOT NULL DEFAULT 'not_requested'`);
  await db.query('CREATE INDEX IF NOT EXISTS notification_inbox_user_latest ON notification_inbox(user_id,created_at DESC,id DESC)');
  await cleanup();
}
async function cleanup(){
  if(Date.now()-cleanupAt<3600000)return;
  cleanupAt=Date.now();
  try{await db.query("DELETE FROM notification_inbox WHERE created_at<NOW()-INTERVAL '30 days'");}
  catch(error){cleanupAt=0;console.warn('[INBOX] limpeza indisponível',error.message);}
}
async function add(userId,kind,payload,eventKey=null){
  await cleanup();
  const r=await db.query(`INSERT INTO notification_inbox(user_id,kind,title,body,event_key)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,event_key) DO UPDATE SET event_key=EXCLUDED.event_key
    RETURNING id`,[userId,kind,String(payload.title||'CriptoPro').slice(0,180),String(payload.body||'').slice(0,8000),eventKey]);
  return r.rows[0]?.id||null;
}
async function outcome(userId,id,result){
  if(!id)return;
  const state=result?.sent?'accepted':result?.reason==='push_disabled'?'disabled':result?.reason==='no_active_push_subscription'?'no_device':result?.reason==='push_not_configured'?'unavailable':'failed';
  await db.query('UPDATE notification_inbox SET push_state=$3 WHERE user_id=$1 AND id=$2',[userId,id,state]);
}
async function channelOutcome(userId,id,results){
  if(!id)return;
  const state=channel=>!results?.[channel]?null:results[channel].sent?'accepted':results[channel].reason||'failed';
  await db.query(`UPDATE notification_inbox SET email_state=CASE WHEN $3='rate_limited_or_duplicate' AND email_state='accepted' THEN email_state ELSE COALESCE($3,email_state) END,whatsapp_state=CASE WHEN $4='rate_limited_or_duplicate' AND whatsapp_state='accepted' THEN whatsapp_state ELSE COALESCE($4,whatsapp_state) END,native_state=CASE WHEN $5='rate_limited_or_duplicate' AND native_state='accepted' THEN native_state ELSE COALESCE($5,native_state) END
    WHERE user_id=$1 AND id=$2`,[userId,id,state('email'),state('whatsapp'),state('native')]);
}
async function list(userId,countOnly=false){
  const r=countOnly?{rows:[]}:await db.query(`SELECT id,kind,title,body,created_at,read_at,push_state,email_state,whatsapp_state,native_state FROM notification_inbox
    WHERE user_id=$1 AND created_at>NOW()-INTERVAL '30 days' ORDER BY created_at DESC,id DESC LIMIT 100`,[userId]);
  const count=await db.query(`SELECT COUNT(*)::int AS unread FROM notification_inbox WHERE user_id=$1 AND read_at IS NULL AND created_at>NOW()-INTERVAL '30 days'`,[userId]);
  return {items:r.rows,unread:Number(count.rows[0]?.unread||0)};
}
async function markRead(userId){
  await db.query('UPDATE notification_inbox SET read_at=NOW() WHERE user_id=$1 AND read_at IS NULL',[userId]);
}
module.exports={ensureSchema,add,outcome,channelOutcome,list,markRead};
