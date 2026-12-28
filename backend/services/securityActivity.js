'use strict';
const crypto=require('node:crypto'),db=require('./db');
const COOKIE='cp_browser',MAX_AGE=90*24*60*60*1000;
const validBrowser=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validNative=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function browser(raw,native){
 if(validNative(native))return {key:'app:'+native,kind:'app',cookie:null};
 const value=String(raw||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
 const id=validBrowser(value)?value:crypto.randomBytes(32).toString('hex');
 return {key:'web:'+id,kind:'browser',cookie:id};
}
const fingerprint=k=>crypto.createHash('sha256').update(k).digest('hex');
const TITLES={LOGIN:'Acesso confirmado',NEW_DEVICE:'Novo navegador ou aplicativo',MFA_FAILED:'Segundo fator não confirmado',MFA_ENABLED:'2FA ativado',MFA_DISABLED:'2FA desativado',RECOVERY_RENEWED:'Códigos de recuperação renovados',SESSIONS_REVOKED:'Outras sessões encerradas',SESSION_REVOKED:'Sessão encerrada',PASSWORD_RESET:'Senha redefinida',PHONE_UPDATED:'Telefone atualizado',RISK_UPDATED:'Limites de risco atualizados',LOGOUT:'Saída da conta'};
let schema;
function ensure(){if(!schema)schema=db.query(`
 CREATE TABLE IF NOT EXISTS cp_security_devices(user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,fingerprint TEXT NOT NULL,first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_id,fingerprint));
 CREATE TABLE IF NOT EXISTS cp_security_events(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,device TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE INDEX IF NOT EXISTS cp_security_events_recent ON cp_security_events(user_id,created_at DESC,id DESC)
 `).catch(e=>{schema=null;throw e;});return schema;}
async function record(c,user,kind,device){
 if(!Object.hasOwn(TITLES,kind))throw Error('Invalid activity type');
 await c.query('INSERT INTO cp_security_events(user_id,kind,device) VALUES($1,$2,$3)',[user,kind,String(device||'Dispositivo').slice(0,80)]);
}
async function login(c,user,identity,device){
 const hash=fingerprint(identity.key);
 // The user row is already locked by the login transaction. Recognition is informational only.
 const added=await c.query('INSERT INTO cp_security_devices(user_id,fingerprint) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING fingerprint',[user,hash]);
 await c.query('UPDATE cp_security_devices SET last_seen=NOW() WHERE user_id=$1 AND fingerprint=$2',[user,hash]);
 const isNew=added.rowCount===1;
 await record(c,user,isNew?'NEW_DEVICE':'LOGIN',device);
 return isNew;
}
let lastCleanup=0;
async function list(user){await ensure();if(Date.now()-lastCleanup>3600000){lastCleanup=Date.now();void Promise.all([db.query("DELETE FROM cp_security_events WHERE created_at<NOW()-INTERVAL '90 days'"),db.query("DELETE FROM cp_security_devices WHERE last_seen<NOW()-INTERVAL '90 days'")]).catch(()=>{lastCleanup=0;});}
 const r=await db.query("SELECT kind,device,created_at FROM cp_security_events WHERE user_id=$1 AND created_at>NOW()-INTERVAL '90 days' ORDER BY created_at DESC,id DESC LIMIT 100",[user]);
 return r.rows.filter(x=>Object.hasOwn(TITLES,x.kind)).map(x=>({title:TITLES[x.kind],kind:x.kind,device:x.device,createdAt:x.created_at}));
}
async function notifyNewDevice(user,device){
 // Informational email, independently throttled. No tokens, exact location, or credentials.
 const s=require('./accountSecurity');
 if(!await s.takeLimit('new-device-email:'+user.id,1,3600))return;
 await require('./emailService').enviarEmail({to:user.email,subject:'CriptoPro · Novo acesso à conta',text:'Um login foi confirmado em um navegador ou aplicativo ainda não reconhecido: '+device+'. Se foi você, não é necessário fazer nada. Se não reconhece, acesse diretamente o CriptoPro, confira Minha conta > Segurança, encerre outras sessões e altere a senha. Nunca compartilhe códigos de verificação.'});
}
function setCookie(res,identity){
 if(identity.cookie)res.cookie(COOKIE,identity.cookie,{httpOnly:true,secure:true,sameSite:'lax',maxAge:MAX_AGE,path:'/api/auth/login'});
}
module.exports={ensure,record,login,list,browser,fingerprint,notifyNewDevice,setCookie,TITLES};
