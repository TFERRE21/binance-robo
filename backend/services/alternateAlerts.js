// Canais complementares, sempre opt-in. Não expõe valores financeiros para e-mails/telefones não verificados.
const db=require('./db'),crypto=require('node:crypto');
const {enviarEmail}=require('./emailService');
const {getUserAccess,canOperate}=require('./accessPolicy');
const native=require('./nativePush');
async function ensureSchema(){
  await db.query(`ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS email_enabled BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS whatsapp_opted_in_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS notification_channel_runs(user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,event_key TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_id,channel,event_key))`);
  await db.query('CREATE INDEX IF NOT EXISTS notification_channel_runs_user ON notification_channel_runs(user_id,channel,created_at DESC)');
  await native.ensureSchema();
}
function whatsappConfigured(){return Boolean(process.env.WHATSAPP_ACCESS_TOKEN&&process.env.WHATSAPP_PHONE_NUMBER_ID&&process.env.WHATSAPP_TEMPLATE_NAME);}
function configuration(){return {email:Boolean(process.env.RESEND_API_KEY),whatsapp:whatsappConfigured(),native:native.configured()};}
let cleanupAt=0;
async function claim(userId,channel,eventKey,isTest){
  if(Date.now()-cleanupAt>3600000){cleanupAt=Date.now();await db.query("DELETE FROM notification_channel_runs WHERE created_at<NOW()-INTERVAL '7 days'").catch(()=>{cleanupAt=0;});}
  // Serializa por usuário/canal para limitar custos e impedir testes repetidos.
  const client=await db.connect();
  try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[String(userId)+':'+channel]);
    const r=await client.query(`INSERT INTO notification_channel_runs(user_id,channel,event_key)
      SELECT $1,$2,$3 WHERE (SELECT COUNT(*) FROM notification_channel_runs WHERE user_id=$1 AND channel=$2 AND created_at>NOW()-INTERVAL '24 hours')<60
      AND (NOT $4::boolean OR NOT EXISTS(SELECT 1 FROM notification_channel_runs WHERE user_id=$1 AND channel=$2 AND event_key LIKE 'test:%' AND created_at>NOW()-INTERVAL '1 minute'))
      ON CONFLICT DO NOTHING RETURNING event_key`,[userId,channel,eventKey,isTest]);
    await client.query('COMMIT');return r.rows.length>0;
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
function mailText(kind){
  const labels={summary:'Resumo do dia',buy:'Compra registrada',sell:'Venda registrada',market:'Alerta de mercado',test:'Teste de notificação'};
  return {title:'CriptoPro | '+(labels[kind]||'Nova notificação'),body:'Há uma atualização disponível na sua central de notificações do CriptoPro. Acesse sua conta para consultar os detalhes.'};
}
async function sendEmail(userId,kind,eventKey,pref){
  if(!pref.email_enabled)return {sent:false,reason:'disabled'};
  if(!process.env.RESEND_API_KEY)return {sent:false,reason:'not_configured'};
  const email=String(pref.email||'').trim();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return {sent:false,reason:'no_destination'};
  const copy=mailText(kind),link='https://criptoprobot.com.br/index.html#notificationInbox';
  const response=await enviarEmail({to:email,subject:copy.title,text:copy.body+'\n\n'+link+'\n\nEquipe CriptoPro',
    html:'<html lang="pt-BR"><body><p>'+copy.body+'</p><p><a href="'+link+'">Acessar central de notificações</a></p><p>Equipe CriptoPro</p></body></html>',
    idempotencyKey:'alert-'+crypto.createHash('sha256').update(userId+':'+eventKey).digest('hex')});
  return {sent:!!response?.id,reason:response?.id?null:'provider_error'};
}
async function sendWhatsapp(kind,pref){
  if(!pref.whatsapp_enabled||!pref.whatsapp_opted_in_at)return {sent:false,reason:'disabled'};
  if(!whatsappConfigured())return {sent:false,reason:'not_configured'};
  const number=String(pref.whatsapp||'').replace(/\D/g,'');if(!/^[1-9]\d{9,14}$/.test(number))return {sent:false,reason:'no_destination'};
  const copy=mailText(kind);
  // Exige um modelo Meta aprovado com dois parâmetros de texto; nunca envia texto livre fora da janela permitida.
  const url='https://graph.facebook.com/'+(process.env.WHATSAPP_GRAPH_VERSION||'v23.0')+'/'+encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID)+'/messages';
  const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+process.env.WHATSAPP_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:number,type:'template',template:{name:process.env.WHATSAPP_TEMPLATE_NAME,language:{code:process.env.WHATSAPP_TEMPLATE_LANGUAGE||'pt_BR'},components:[{type:'body',parameters:[{type:'text',text:copy.title},{type:'text',text:copy.body+' https://criptoprobot.com.br/index.html#notificationInbox'}]}]}}),signal:AbortSignal.timeout(15000)});
  const d=await response.json().catch(()=>({}));return {sent:response.ok&&!!d.messages?.[0]?.id,reason:response.ok&&d.messages?.[0]?.id?null:'provider_error'};
}
async function send(userId,kind,eventKey,{only=null,deviceToken=null,nativePayload=null}={}){
  if(!canOperate(await getUserAccess(userId)))return {};
  const r=await db.query(`SELECT u.email,u.whatsapp,COALESCE(p.email_enabled,false) AS email_enabled,
    COALESCE(p.whatsapp_enabled,false) AS whatsapp_enabled,p.whatsapp_opted_in_at,COALESCE(p.push_enabled,true) AS push_enabled
    FROM users u LEFT JOIN notification_preferences p ON p.user_id=u.id WHERE u.id=$1`,[userId]);
  const p=r.rows[0];if(!p)return {};
  const channels=only?[only]:['email','whatsapp','native'];const output={};
  await Promise.all(channels.map(async channel=>{
    try{
      const enabled=channel==='email'?p.email_enabled:channel==='whatsapp'?(p.whatsapp_enabled&&p.whatsapp_opted_in_at):channel==='native'?p.push_enabled:false;
      if(!enabled){output[channel]={sent:false,reason:'disabled'};return;}
      if(!configuration()[channel]){output[channel]={sent:false,reason:'not_configured'};return;}
      if(!await claim(userId,channel,eventKey,kind==='test')){output[channel]={sent:false,reason:'rate_limited_or_duplicate'};return;}
      output[channel]=channel==='email'?await sendEmail(userId,kind,eventKey,p):channel==='whatsapp'?await sendWhatsapp(kind,p):await native.send(userId,kind,{token:deviceToken,payload:nativePayload});
    }catch(error){console.warn('[ALERTAS] canal',channel,'falha',error?.statusCode||error?.name||'erro');output[channel]={sent:false,reason:'provider_error'};}
  }));
  return output;
}
module.exports={ensureSchema,configuration,send,mailText};
