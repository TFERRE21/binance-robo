'use strict';
// Attribution at registration. Commissions are records reviewed by administration,
// never money balances, transfers, credits on subscription or automatic payouts.
const db=require('./db'),crypto=require('node:crypto'),{commission,bounded}=require('./controlRules');
const safe=(message,status=400)=>Object.assign(Error(message),{safe:true,status});
let schema;
function ensure(){if(!schema)schema=db.query(`
 CREATE TABLE IF NOT EXISTS cp_referral_codes(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,code TEXT UNIQUE NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS cp_referrals(id BIGSERIAL PRIMARY KEY,referrer_id BIGINT REFERENCES users(id) ON DELETE SET NULL,referred_id BIGINT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),CHECK(referrer_id<>referred_id));
 CREATE INDEX IF NOT EXISTS cp_referrals_referrer ON cp_referrals(referrer_id);
 CREATE TABLE IF NOT EXISTS cp_referral_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled BOOLEAN NOT NULL DEFAULT FALSE,rate NUMERIC NOT NULL DEFAULT 0 CHECK(rate>=0 AND rate<=100),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 INSERT INTO cp_referral_settings(id) VALUES(1) ON CONFLICT DO NOTHING;
 CREATE TABLE IF NOT EXISTS cp_referral_commissions(
  id BIGSERIAL PRIMARY KEY,referral_id BIGINT UNIQUE NOT NULL REFERENCES cp_referrals(id),provider TEXT NOT NULL,payment_ref TEXT NOT NULL,
  base_brl NUMERIC(12,2) NOT NULL CHECK(base_brl>0),rate NUMERIC NOT NULL CHECK(rate>0 AND rate<=100),amount_brl NUMERIC(12,2) NOT NULL CHECK(amount_brl>0),
  status TEXT NOT NULL CHECK(status IN ('PENDING','APPROVED','REJECTED','PAID')),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),reviewed_by BIGINT,UNIQUE(provider,payment_ref));
 `).catch(e=>{schema=null;throw e;});return schema;}
const validCode=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
async function register(q,user,ref){if(!validCode(ref))return false;
 const r=await q.query(`INSERT INTO cp_referrals(referrer_id,referred_id)
 SELECT c.user_id,$2 FROM cp_referral_codes c JOIN users u ON u.id=c.user_id AND u.active
 JOIN trial_email_registry t ON t.first_user_id=$2 AND t.email_key=LOWER(BTRIM($3))
 WHERE c.code=$1 AND c.user_id<>$2 ON CONFLICT(referred_id) DO NOTHING`,[ref,user.id,user.email]);return r.rowCount===1;
}
async function settings(q=db){const r=(await q.query('SELECT enabled,rate FROM cp_referral_settings WHERE id=1')).rows[0];return {enabled:r?.enabled===true,rate:Number(r?.rate||0)};}
async function updateSettings(b){await ensure();if(typeof b.enabled!=='boolean')throw safe('Informe se o programa está habilitado.');const rate=bounded(b.rate,0,100,'Percentual de comissão');if(b.enabled&&rate<=0)throw safe('Defina um percentual positivo antes de ativar.');await db.query('UPDATE cp_referral_settings SET enabled=$1,rate=$2,updated_at=NOW() WHERE id=1',[b.enabled,rate]);return {enabled:b.enabled,rate};}
async function userSummary(user){await ensure();const code=(await db.query(`INSERT INTO cp_referral_codes(user_id,code) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET user_id=EXCLUDED.user_id RETURNING code`,[user,crypto.randomBytes(12).toString('hex')])).rows[0].code;
 const [cfg,refs,ledger]=await Promise.all([settings(),db.query(`SELECT COUNT(*)::int AS registrations,COUNT(*) FILTER(WHERE EXISTS(SELECT 1 FROM subscriptions s WHERE s.user_id=r.referred_id AND s.status='ACTIVE' AND s.started_at IS NOT NULL AND UPPER(COALESCE(s.payment_provider,'')) IN ('STRIPE','ASAAS') AND (s.expires_at IS NULL OR s.expires_at>NOW())))::int AS active_paid FROM cp_referrals r WHERE r.referrer_id=$1`,[user]),db.query(`SELECT c.id,c.amount_brl,c.status,c.created_at,c.updated_at FROM cp_referral_commissions c JOIN cp_referrals r ON r.id=c.referral_id WHERE r.referrer_id=$1 ORDER BY c.created_at DESC LIMIT 100`,[user])]);
 const totals=(await db.query(`SELECT status,SUM(c.amount_brl) AS total FROM cp_referral_commissions c JOIN cp_referrals r ON r.id=c.referral_id WHERE r.referrer_id=$1 GROUP BY status`,[user])).rows;
 return {code,program:cfg,registrations:Number(refs.rows[0].registrations),activePaid:Number(refs.rows[0].active_paid),totals:Object.fromEntries(totals.map(x=>[x.status,Number(x.total)])),ledger:ledger.rows};
}
async function adminList(){await ensure();return {program:await settings(),rows:(await db.query(`SELECT r.id,r.created_at,COALESCE(ref.name,'Conta removida') AS referrer,COALESCE(usr.name,'Conta removida') AS referred,usr.email AS referred_email,c.id AS commission_id,c.provider,c.payment_ref,c.base_brl,c.rate,c.amount_brl,c.status,
 EXISTS(SELECT 1 FROM subscriptions s WHERE s.user_id=r.referred_id AND s.started_at IS NOT NULL AND UPPER(COALESCE(s.payment_provider,'')) IN ('STRIPE','ASAAS') AND s.external_payment_id IS NOT NULL) AS has_payment_record
 FROM cp_referrals r LEFT JOIN users ref ON ref.id=r.referrer_id LEFT JOIN users usr ON usr.id=r.referred_id LEFT JOIN cp_referral_commissions c ON c.referral_id=r.id ORDER BY r.created_at DESC LIMIT 300`)).rows};}
async function record(referralId,b,admin){await ensure();if(!/^\d{1,18}$/.test(String(referralId)))throw safe('Indicação inválida.');const provider=String(b?.provider||'').toUpperCase(),paymentRef=String(b?.paymentRef||'').trim();if(!['STRIPE','ASAAS'].includes(provider)||!/^[-A-Za-z0-9_:.]{5,150}$/.test(paymentRef)||b.confirmation!=='CONFIRMEI PAGAMENTO REAL')throw safe('Confirme o comprovante real no provedor, em BRL, antes de registrar.');const base=Math.round(bounded(b.amount,.01,1e7,'Valor efetivamente recebido')*100)/100;
 const q=await db.connect();try{await q.query('BEGIN');const cfg=await settings(q);if(!cfg.enabled||!(cfg.rate>0))throw safe('Ative o programa e defina a taxa primeiro.');const valid=await q.query(`SELECT r.id FROM cp_referrals r JOIN users u ON u.id=r.referred_id WHERE r.id=$1 AND u.active AND EXISTS(SELECT 1 FROM subscriptions s WHERE s.user_id=r.referred_id AND s.started_at IS NOT NULL AND s.status IN ('ACTIVE','EXPIRED','CANCELLED') AND UPPER(COALESCE(s.payment_provider,''))=$2 AND s.external_payment_id IS NOT NULL) FOR UPDATE OF r`,[referralId,provider]);if(!valid.rowCount)throw safe('Não há registro de assinatura paga deste provedor para a indicação. Confira o cadastro.');
 const amount=commission(base,cfg.rate);if(amount<=0)throw safe('Comissão arredondada a zero.');const row=(await q.query(`INSERT INTO cp_referral_commissions(referral_id,provider,payment_ref,base_brl,rate,amount_brl,status,reviewed_by)
 VALUES($1,$2,$3,$4,$5,$6,'PENDING',$7) RETURNING id`,[referralId,provider,paymentRef,base,cfg.rate,amount,admin])).rows[0];await q.query('COMMIT');return row;
 }catch(e){await q.query('ROLLBACK').catch(()=>{});if(e.code==='23505')throw safe('Já existe comissão para a indicação ou o comprovante.',409);throw e;}finally{q.release();}
}
async function review(id,status,admin,confirmation){await ensure();if(!/^\d{1,18}$/.test(String(id))||!['APPROVED','REJECTED','PAID'].includes(status))throw safe('Ação inválida.');if(status==='PAID'&&confirmation!=='CONFIRMEI PAGAMENTO EXTERNO')throw safe('Confirme a quitação realizada fora do CriptoPro. Nenhuma transferência será enviada.');const allowed=status==='PAID'?['APPROVED']:status==='APPROVED'?['PENDING']:['PENDING','APPROVED'];
 const r=await db.query('UPDATE cp_referral_commissions SET status=$2,reviewed_by=$3,updated_at=NOW() WHERE id=$1 AND status=ANY($4::text[]) RETURNING id',[id,status,admin,allowed]);if(!r.rowCount)throw safe('Estado da comissão não permite esta ação.',409);}
module.exports={ensure,validCode,register,settings,updateSettings,userSummary,adminList,record,review};
