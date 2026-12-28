const crypto=require('node:crypto');
const db=require('./db');
const {encrypt,decrypt}=require('./cryptoService');
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function base32(bytes){
  let bits=0,value=0,out='';
  for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(value>>bits)&31];}}
  if(bits)out+=alphabet[(value<<(5-bits))&31];return out;
}
function unbase32(s){
  let bits=0,value=0;const out=[];
  for(const c of s){const i=alphabet.indexOf(c);if(i<0)throw Error('Invalid secret');value=(value<<5)|i;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}
  return Buffer.from(out);
}
function otp(secret,step){
  const data=Buffer.alloc(8);data.writeBigUInt64BE(BigInt(step));
  const hash=crypto.createHmac('sha1',unbase32(secret)).update(data).digest(),offset=hash[hash.length-1]&15;
  return String((hash.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
function matchStep(secret,code,last=-1,now=Date.now()){
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
  const current=Math.floor(now/30000);
  for(const step of [current,current-1,current+1]){
    if(step<0||step<=Number(last??-1))continue;
    if(crypto.timingSafeEqual(Buffer.from(otp(secret,step)),Buffer.from(code)))return step;
  }return null;
}
// A pending enrollment belongs to the session that authenticated with the password.
function pendingExpiry(a,sid,now=Date.now()){
  if(!sid||!a||a.mfa_secret||!a.pending_secret||a.pending_session!==sid)return null;
  const expires=new Date(a.pending_expires||0).getTime();
  return Number.isFinite(expires)&&expires>now?expires:null;
}
const normalizeCode=value=>String(value??'').trim().replace(/-/g,'').toUpperCase();
function recoveryCodes(){return Array.from({length:10},()=>crypto.randomBytes(10).toString('hex').toUpperCase().match(/.{1,5}/g).join('-'));}
let schema;
function ensure(){
  if(!schema)schema=db.query(`
    CREATE TABLE IF NOT EXISTS cp_account_security(
      user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      mfa_secret TEXT, last_step BIGINT NOT NULL DEFAULT -1, recovery_hashes TEXT[] NOT NULL DEFAULT '{}',
      pending_secret TEXT, pending_session UUID, pending_expires TIMESTAMPTZ,
      revoked_before TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS cp_auth_sessions(
      id UUID PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),expires_at TIMESTAMPTZ NOT NULL,revoked_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS cp_auth_sessions_user ON cp_auth_sessions(user_id,expires_at);
    CREATE TABLE IF NOT EXISTS cp_auth_limits(key TEXT PRIMARY KEY, window_start TIMESTAMPTZ NOT NULL, attempts INTEGER NOT NULL);
  `).then(()=>require('./securityActivity').ensure()).catch(e=>{schema=null;throw e;});
  return schema;
}
async function transaction(fn){
  await ensure();const c=await db.connect();
  try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}
  catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function lockedUser(c,userId){
  const user=(await c.query('SELECT id,name,email,password_hash,whatsapp,active FROM users WHERE id=$1 FOR UPDATE',[userId])).rows[0];
  if(!user)return null;
  await c.query('INSERT INTO cp_account_security(user_id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
  const security=(await c.query('SELECT * FROM cp_account_security WHERE user_id=$1 FOR UPDATE',[userId])).rows[0];
  return {user,security};
}
function deviceName(ua){
  const s=String(ua||'').slice(0,500);
  const os=/Android/i.test(s)?'Android':/iPhone|iPad/i.test(s)?'iOS':/Windows/i.test(s)?'Windows':/Macintosh/i.test(s)?'macOS':/Linux/i.test(s)?'Linux':'Dispositivo';
  const browser=/Edg\//.test(s)?'Edge':/Firefox\//.test(s)?'Firefox':/Chrome\//.test(s)?'Chrome':/Safari\//.test(s)?'Safari':'Navegador/app';
  return os+' · '+browser;
}
async function issueSession(c,user,ua){
  const sid=crypto.randomUUID();
  await c.query("INSERT INTO cp_auth_sessions(id,user_id,device,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '7 days')",[sid,user.id,deviceName(ua)]);
  return require("jsonwebtoken").sign({id:user.id,name:user.name,email:user.email,sid},process.env.JWT_SECRET,{expiresIn:'7d',algorithm:'HS256'});
}
function legacyAllowed(row,decoded){
  return !row?.mfa_secret&&(!row?.revoked_before||(Number.isFinite(decoded.iat)&&decoded.iat*1000>new Date(row.revoked_before).getTime()));
}
async function checkSession(decoded){
  await ensure();const id=decoded.id||decoded.userId;
  if(!decoded.sid){
    const r=(await db.query('SELECT mfa_secret IS NOT NULL AS mfa_secret,revoked_before FROM cp_account_security WHERE user_id=$1',[id])).rows[0];
    return legacyAllowed(r,decoded);
  }
  if(typeof decoded.sid!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(decoded.sid))return false;
  const result=await db.query(`WITH seen AS (
    UPDATE cp_auth_sessions SET last_seen=NOW() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()
      AND last_seen<NOW()-INTERVAL '5 minutes' RETURNING id
    ) SELECT EXISTS(SELECT 1 FROM cp_auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()) AS valid`,[decoded.sid,id]);
  return result.rows[0]?.valid===true;
}
async function activeSession(c,userId,sid){
  if(!sid)return false;
  return (await c.query('SELECT 1 FROM cp_auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()',[sid,userId])).rows.length===1;
}
async function revokeOthers(c,id,keep=null){
  await c.query(`UPDATE cp_account_security SET revoked_before=NOW(),pending_secret=NULL,pending_session=NULL,pending_expires=NULL WHERE user_id=$1`,[id]);
  await c.query('UPDATE cp_auth_sessions SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id<>$2::uuid)',[id,keep]);
}
async function validateFactor(c,security,code){
  const normalized=normalizeCode(code);
  if(!security.mfa_secret)return true;
  const step=matchStep(decrypt(security.mfa_secret),normalized,security.last_step);
  if(step!==null){await c.query('UPDATE cp_account_security SET last_step=$2 WHERE user_id=$1',[security.user_id,step]);return true;}
  if(!/^[0-9A-F]{20}$/.test(normalized))return false;
  const hash=sha(normalized),hashes=security.recovery_hashes||[];
  if(!hashes.includes(hash))return false;
  await c.query('UPDATE cp_account_security SET recovery_hashes=array_remove(recovery_hashes,$2) WHERE user_id=$1',[security.user_id,hash]);return true;
}
let lastCleanup=0;
async function takeLimit(key,max,seconds){
  await ensure();
  // Shared, atomic counter even when multiple Node processes are serving requests.
  const bucket=sha(key);
  const r=await db.query(`INSERT INTO cp_auth_limits(key,window_start,attempts) VALUES($1,NOW(),1)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN cp_auth_limits.window_start<=NOW()-$2::int*INTERVAL '1 second' THEN 1 ELSE LEAST(cp_auth_limits.attempts+1,$3::int+1) END,
    window_start=CASE WHEN cp_auth_limits.window_start<=NOW()-$2::int*INTERVAL '1 second' THEN NOW() ELSE cp_auth_limits.window_start END RETURNING attempts`,[bucket,seconds,max]);
  if(Date.now()-lastCleanup>3600000){lastCleanup=Date.now();db.query("DELETE FROM cp_auth_limits WHERE window_start<NOW()-INTERVAL '1 day'").catch(()=>{});db.query("DELETE FROM cp_auth_sessions WHERE expires_at<NOW()-INTERVAL '30 days'").catch(()=>{});}
  return Number(r.rows[0].attempts)<=max;
}
function limit(action,max,seconds,globalMax=180){
  return async(req,res,next)=>{
    try{
      const identity=req.user?.id??(action==='reset'?sha(String(req.body?.token||'').slice(0,256)):String(req.body?.email||'').trim().toLowerCase().slice(0,254));
      if(!await takeLimit(action+':global',globalMax,60)||!await takeLimit(action+':'+identity,max,seconds)){
        res.set('Retry-After',String(seconds));return res.status(429).json({success:false,message:'Muitas tentativas. Aguarde e tente novamente.'});
      }next();
    }catch(e){res.status(503).json({success:false,message:'Verificação de segurança indisponível. Tente novamente.'});}
  };
}
module.exports={pendingExpiry,ensure,transaction,lockedUser,issueSession,checkSession,activeSession,revokeOthers,validateFactor,takeLimit,limit,base32,otp,matchStep,recoveryCodes,normalizeCode,sha,deviceName,legacyAllowed,encrypt,decrypt,secret:()=>base32(crypto.randomBytes(20))};
