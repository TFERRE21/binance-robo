const express=require('express'),bcrypt=require('bcryptjs'),db=require('../services/db'),auth=require('../middleware/auth'),s=require('../services/accountSecurity');
const router=express.Router(),activity=require('../services/securityActivity');
const event=(c,req,kind)=>activity.record(c,req.user.id,kind,s.deviceName(req.get('user-agent')));
router.use(auth);
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
function notice(email,action){
  if(!email)return;
  void require('../services/emailService').enviarEmail({to:email,subject:'CriptoPro · Alteração na segurança da conta',
    text:'A autenticação em duas etapas da sua conta foi '+action+'. Se você não reconhece a alteração, acesse o CriptoPro diretamente e procure o suporte. Nunca compartilhe códigos ou chaves.'}).catch(()=>console.warn('[ACCOUNT SECURITY] Aviso por e-mail não entregue.'));
}
const reply=(res,status,message,code)=>res.status(status).json({success:false,message,...(code?{code}:{})});
const validPassword=(body,user)=>typeof body.password==='string'&&body.password.length<=1024&&bcrypt.compare(body.password,user.password_hash);
const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){console.error('[ACCOUNT SECURITY]',e.code||e.name);reply(res,503,'Segurança da conta indisponível. Tente novamente.');}};
router.get('/',wrap(async(req,res)=>{
  await s.ensure();
  const [sec,sessions]=await Promise.all([db.query(`SELECT mfa_secret IS NOT NULL AS enabled,cardinality(recovery_hashes) AS remaining,
 CASE WHEN mfa_secret IS NULL AND pending_secret IS NOT NULL AND pending_session=$2::uuid AND pending_expires>NOW() THEN pending_expires END AS pending_expiry
 FROM cp_account_security WHERE user_id=$1`,[req.user.id,req.user.sid||null]),db.query(`SELECT id,device,created_at,last_seen,expires_at FROM cp_auth_sessions
  WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>NOW() ORDER BY last_seen DESC LIMIT 100`,[req.user.id])]);
  const pendingExpiresAt=new Date(sec.rows[0]?.pending_expiry||0).getTime()||0,pendingRemainingMs=Math.max(0,pendingExpiresAt-Date.now());
  res.json({success:true,enabled:sec.rows[0]?.enabled===true,recoveryRemaining:sec.rows[0]?.remaining||0,legacy:!req.user.sid,pendingExpiresAt:pendingRemainingMs>0?pendingExpiresAt:null,pendingRemainingMs,sessions:sessions.rows.map(r=>({...r,current:r.id===req.user.sid}))});
}));
router.get('/activity',s.limit('security-activity',30,60),wrap(async(req,res)=>{res.json({success:true,events:await activity.list(req.user.id)});}));
router.post('/setup',s.limit('mfa-setup',5,900),wrap(async(req,res)=>{
  if(!req.user.sid)return reply(res,409,'Entre novamente para configurar a segurança.');
  const result=await s.transaction(async c=>{
    const row=await s.lockedUser(c,req.user.id);
    if(!row?.user.active||!await s.activeSession(c,req.user.id,req.user.sid)||!await validPassword(req.body,row.user))return {error:'Senha inválida.'};
    if(row.security.mfa_secret)return {error:'Autenticação já está ativa.',code:'SETUP_EXPIRED'};
    let expiry=s.pendingExpiry(row.security,req.user.sid),secret;
    if(expiry!==null){
      // Refreshing/reopening the original QR must not replace the authenticator key.
      secret=s.decrypt(row.security.pending_secret);
    }else{
      if(req.body?.resumeOnly===true)return {error:'Configuração expirada. Inicie uma nova configuração.',code:'SETUP_EXPIRED'};
      secret=s.secret();
      const updated=await c.query("UPDATE cp_account_security SET pending_secret=$2,pending_session=$3,pending_expires=NOW()+INTERVAL '10 minutes' WHERE user_id=$1 RETURNING pending_expires",[req.user.id,s.encrypt(secret),req.user.sid]);
      expiry=new Date(updated.rows[0].pending_expires).getTime();
    }
    let qr=null;try{qr=require('../services/mfaQr').matrix(secret,row.user.email);}catch(_){/* manual TOTP setup remains available */}
    return {secret,qr,pendingExpiresAt:expiry,pendingRemainingMs:Math.max(0,expiry-Date.now())};
  });
  if(result.error)return reply(res,400,result.error,result.code);res.json({success:true,...result});
}));
router.post('/cancel-setup',s.limit('mfa-cancel-setup',8,900),wrap(async(req,res)=>{
  if(!req.user.sid)return reply(res,409,'Entre novamente para configurar a segurança.');
  const cancelled=await s.transaction(async c=>{
    const row=await s.lockedUser(c,req.user.id);
    if(!row?.user.active||!await s.activeSession(c,req.user.id,req.user.sid))return false;
    await c.query(`UPDATE cp_account_security SET pending_secret=NULL,pending_session=NULL,pending_expires=NULL WHERE user_id=$1 AND pending_session=$2 AND mfa_secret IS NULL`,[req.user.id,req.user.sid]);
    return true;
  });
  if(!cancelled)return reply(res,401,'Sessão encerrada.');res.json({success:true});
}));
router.post('/enable',s.limit('mfa-enable',8,900),wrap(async(req,res)=>{
  if(!req.user.sid)return reply(res,409,'Entre novamente para configurar a segurança.');
  const result=await s.transaction(async c=>{
    const row=await s.lockedUser(c,req.user.id);
    if(!row?.user.active||!await s.activeSession(c,req.user.id,req.user.sid)||!await validPassword(req.body,row.user))return {error:'Senha inválida.'};
    const a=row.security;
    if(s.pendingExpiry(a,req.user.sid)===null)return {error:'Configuração expirada ou já ativa. Atualize e inicie novamente, se necessário.',code:'SETUP_EXPIRED'};
    const step=s.matchStep(s.decrypt(a.pending_secret),req.body?.code);
    if(step===null)return {error:'Código inválido. Confira o código atual e o relógio do celular.',code:'INVALID_CODE'};
    const codes=s.recoveryCodes();
    await c.query('UPDATE cp_account_security SET mfa_secret=pending_secret,last_step=$2,recovery_hashes=$3 WHERE user_id=$1',[req.user.id,step,codes.map(v=>s.sha(s.normalizeCode(v)))]);
    await s.revokeOthers(c,req.user.id,req.user.sid);
    await event(c,req,'MFA_ENABLED');
    return {codes,email:row.user.email};
  });
  if(result.error)return reply(res,400,result.error,result.code);notice(result.email,'ativada');res.json({success:true,codes:result.codes});
}));
router.post('/disable',s.limit('mfa-disable',8,900),wrap(async(req,res)=>{
  const result=await s.transaction(async c=>{
    const row=await s.lockedUser(c,req.user.id);
    if(!row?.user.active||!await s.activeSession(c,req.user.id,req.user.sid)||!row.security.mfa_secret||!await validPassword(req.body,row.user)||!await s.validateFactor(c,row.security,req.body.code))return false;
    await c.query("UPDATE cp_account_security SET mfa_secret=NULL,last_step=-1,recovery_hashes='{}' WHERE user_id=$1",[req.user.id]);
    await s.revokeOthers(c,req.user.id,req.user.sid);await event(c,req,'MFA_DISABLED');return {email:row.user.email};
  });
  if(!result)return reply(res,400,'Senha ou código inválido.');notice(result.email,'desativada');res.json({success:true});
}));
router.post('/recovery-codes',s.limit('mfa-recovery',6,900),wrap(async(req,res)=>{
  const result=await s.transaction(async c=>{
    const row=await s.lockedUser(c,req.user.id);
    if(!row?.user.active||!await s.activeSession(c,req.user.id,req.user.sid)||!row.security.mfa_secret||!await validPassword(req.body,row.user)||!await s.validateFactor(c,row.security,req.body.code))return null;
    const codes=s.recoveryCodes();
    await c.query('UPDATE cp_account_security SET recovery_hashes=$2 WHERE user_id=$1',[req.user.id,codes.map(v=>s.sha(s.normalizeCode(v)))]);
    await event(c,req,'RECOVERY_RENEWED');
    return {codes,email:row.user.email};
  });
  if(!result)return reply(res,400,'Senha ou código inválido.');
  res.json({success:true,codes:result.codes});
}));
router.post('/revoke-others',s.limit('session-revoke-all',8,900),wrap(async(req,res)=>{
  if(!req.user.sid)return reply(res,409,'Entre novamente para gerenciar sessões.');
  const ok=await s.transaction(async c=>{await s.lockedUser(c,req.user.id);if(!await s.activeSession(c,req.user.id,req.user.sid))return false;await s.revokeOthers(c,req.user.id,req.user.sid);await event(c,req,'SESSIONS_REVOKED');return true;});
  if(!ok)return reply(res,401,'Sessão encerrada.');
  res.json({success:true});
}));
router.delete('/sessions/:id',s.limit('session-revoke',30,900),wrap(async(req,res)=>{
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(req.params.id))return reply(res,400,'Sessão inválida.');
  if(req.params.id===req.user.sid)return reply(res,400,'Use Sair para encerrar esta sessão.');
  const r=await s.transaction(async c=>{const result=await c.query('UPDATE cp_auth_sessions SET revoked_at=NOW() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id',[req.params.id,req.user.id]);if(result.rowCount)await event(c,req,'SESSION_REVOKED');return result;});
  if(!r.rows.length)return reply(res,404,'Sessão não encontrada.');res.json({success:true});
}));
router.post('/logout',wrap(async(req,res)=>{
  if(req.user.sid)await s.transaction(async c=>{const r=await c.query('UPDATE cp_auth_sessions SET revoked_at=NOW() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL',[req.user.sid,req.user.id]);if(r.rowCount)await event(c,req,'LOGOUT');});
  res.json({success:true});
}));
module.exports=router;
