// FCM HTTP v1: as credenciais da conta de serviço existem APENAS no servidor.
const crypto=require('node:crypto');
const db=require('./db');
const {canOperate,getUserAccess}=require('./accessPolicy');
let tokenCache=null,tokenPromise=null;
function credentials(){
  try{const c=JSON.parse(process.env.FCM_SERVICE_ACCOUNT_JSON||'{}');
    return /^[a-z0-9][a-z0-9-]{3,62}$/.test(c.project_id||'')&&typeof c.private_key==='string'&&typeof c.client_email==='string'?c:null;
  }catch(_){return null;}
}
function configured(){return !!credentials();}
async function ensureSchema(){
  await db.query(`CREATE TABLE IF NOT EXISTS native_push_devices(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await db.query('CREATE INDEX IF NOT EXISTS native_push_devices_user ON native_push_devices(user_id,updated_at DESC)');
}
function validToken(t){return typeof t==='string'&&t.length>=30&&t.length<=4096&&/^[A-Za-z0-9_:.\-]+$/.test(t);}
async function register(userId,token){
  if(!configured())throw Error('FCM ainda não configurado no servidor.');
  if(!validToken(token))throw Error('Identificador Android inválido.');
  if(!canOperate(await getUserAccess(userId)))throw Error('É necessário um plano ativo ou teste vigente.');
  await db.query(`INSERT INTO native_push_devices(user_id,token) VALUES($1,$2)
    ON CONFLICT(token) DO UPDATE SET user_id=EXCLUDED.user_id,updated_at=NOW()`,[userId,token]);
  await db.query(`DELETE FROM native_push_devices WHERE user_id=$1 AND id NOT IN
    (SELECT id FROM native_push_devices WHERE user_id=$1 ORDER BY updated_at DESC,id DESC LIMIT 10)`,[userId]);
  await db.query(`INSERT INTO notification_preferences (user_id,push_enabled) VALUES($1,true)
    ON CONFLICT(user_id) DO UPDATE SET push_enabled=true,updated_at=NOW()`,[userId]);
}
async function remove(userId,token){if(validToken(token))await db.query('DELETE FROM native_push_devices WHERE user_id=$1 AND token=$2',[userId,token]);}
async function status(userId){const r=await db.query("SELECT COUNT(*)::int AS devices FROM native_push_devices WHERE user_id=$1 AND updated_at>NOW()-INTERVAL '60 days'",[userId]);return {configured:configured(),devices:r.rows[0]?.devices||0};}
function makeAssertion(c,now=Math.floor(Date.now()/1000)){
  const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const input=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:c.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600});
  return input+'.'+crypto.sign('RSA-SHA256',Buffer.from(input),c.private_key).toString('base64url');
}
async function accessToken(c){
  if(tokenCache?.project===c.project_id&&tokenCache.until>Date.now())return tokenCache.value;
  if(tokenPromise)return tokenPromise;
  tokenPromise=(async()=>{
    const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:makeAssertion(c)}),signal:AbortSignal.timeout(15000)});
    const d=await response.json();if(!response.ok||!d.access_token)throw Error('FCM OAuth indisponível');
    tokenCache={project:c.project_id,value:d.access_token,until:Date.now()+Math.max(0,Number(d.expires_in||3600)-120)*1000};return d.access_token;
  })().finally(()=>{tokenPromise=null;});
  return tokenPromise;
}
async function send(userId,kind,{token=null,payload=null}={}){
  const c=credentials();if(!c)return {sent:false,reason:'not_configured'};
  if(!canOperate(await getUserAccess(userId)))return {sent:false,reason:'disabled'};
  const pref=await db.query('SELECT push_enabled FROM notification_preferences WHERE user_id=$1',[userId]);
  if(pref.rows[0]?.push_enabled===false)return {sent:false,reason:'disabled'};
  const devices=(await db.query("SELECT id,token FROM native_push_devices WHERE user_id=$1 AND ($2::text IS NULL OR token=$2) AND updated_at>NOW()-INTERVAL '60 days' ORDER BY updated_at DESC LIMIT 10",[userId,token])).rows;
  if(!devices.length)return {sent:false,reason:'no_device'};
  const access=await accessToken(c);let count=0;
  for(const device of devices){
    try{
      const details=kind==='market'&&payload&&typeof payload.title==='string'&&typeof payload.body==='string';
      const title=details?payload.title.slice(0,180):kind==='test'?'CriptoPro · Teste Android':'CriptoPro · Nova notificação';
      const body=details?payload.body.slice(0,400):'Abra o aplicativo para consultar a central de notificações.';
      const response=await fetch('https://fcm.googleapis.com/v1/projects/'+c.project_id+'/messages:send',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({message:{token:device.token,notification:{title,body},android:{priority:'high',ttl:'3600s',notification:{channel_id:'criptopro_alerts',visibility:'PRIVATE'}}}}),signal:AbortSignal.timeout(15000)});
      const d=await response.json().catch(()=>({}));if(response.ok&&d.name)count++;
      else if(d.error?.details?.some(x=>x.errorCode==='UNREGISTERED')||d.error?.status==='NOT_FOUND')await db.query('DELETE FROM native_push_devices WHERE id=$1 AND user_id=$2 AND token=$3',[device.id,userId,device.token]);
    }catch(_){}
  }
  return {sent:count>0,count,reason:count?null:'provider_error'};
}
module.exports={ensureSchema,configured,register,remove,status,send,validToken,makeAssertion};
