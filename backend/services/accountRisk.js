'use strict';
const db=require('./db'),{validateRisk,riskReason}=require('./controlRules');
let schema;
function ensure(){if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_account_risk (
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('binance','external')),account_id BIGINT NOT NULL,
 paused BOOLEAN NOT NULL DEFAULT FALSE,max_entry NUMERIC,max_exposure NUMERIC,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_id,kind,account_id),
 CHECK(max_entry IS NULL OR max_entry>0),CHECK(max_exposure IS NULL OR max_exposure>0))`).catch(e=>{schema=null;throw e;});return schema;}
const view=r=>({paused:r?.paused===true,maxEntry:r?.max_entry==null?null:Number(r.max_entry),maxExposure:r?.max_exposure==null?null:Number(r.max_exposure),updatedAt:r?.updated_at||null});
async function get(userId,kind,accountId,q=db){await ensure();return view((await q.query('SELECT paused,max_entry,max_exposure,updated_at FROM cp_account_risk WHERE user_id=$1 AND kind=$2 AND account_id=$3',[userId,kind,accountId])).rows[0]);}
async function accountList(userId){await ensure();await require('./exchangeAccounts').ensureSchema();return (await db.query(`WITH a AS (SELECT id,'binance' AS kind,'Binance' AS exchange,name,active FROM binance_accounts WHERE user_id=$1
 UNION ALL SELECT id,'external',exchange,name,active FROM external_exchange_accounts WHERE user_id=$1)
 SELECT a.*,r.paused,r.max_entry,r.max_exposure,r.updated_at FROM a LEFT JOIN cp_account_risk r ON r.user_id=$1 AND r.kind=a.kind AND r.account_id=a.id ORDER BY a.kind,a.id`,[userId])).rows.map(r=>({id:String(r.id),kind:r.kind,exchange:r.exchange,name:r.name,active:r.active,...view(r)}));}
async function save(userId,kind,id,b,q=db){await ensure();if(!['binance','external'].includes(kind)||!/^\d{1,18}$/.test(id))throw Object.assign(Error('Conta inválida.'),{safe:true,status:400});const r=validateRisk(b);const table=kind==='binance'?'binance_accounts':'external_exchange_accounts';
 if(kind==='external')await require('./exchangeAccounts').ensureSchema();
 const record=(await q.query(`INSERT INTO cp_account_risk(user_id,kind,account_id,paused,max_entry,max_exposure) SELECT $1,$2,id,$4,$5,$6 FROM ${table} WHERE user_id=$1 AND id=$3
 ON CONFLICT(user_id,kind,account_id) DO UPDATE SET paused=EXCLUDED.paused,max_entry=EXCLUDED.max_entry,max_exposure=EXCLUDED.max_exposure,updated_at=NOW() RETURNING *`,[userId,kind,id,r.paused,r.maxEntry,r.maxExposure])).rows[0];
 if(!record)throw Object.assign(Error('Conta não encontrada.'),{safe:true,status:404});return view(record);}
async function recordedExposure(kind,userId,id,q){
 if(kind==='binance'){
 const r=(await q.query(`SELECT COUNT(*) FILTER(WHERE quantity IS NULL OR buy_price IS NULL OR quantity<=0 OR buy_price<=0)::int AS unknown,COALESCE(SUM(quantity*buy_price),0) AS cost FROM robot_operations WHERE user_id=$1 AND account_id=$2 AND UPPER(status)='OPEN'`,[userId,id])).rows[0];return Number(r.unknown)>0?NaN:Number(r.cost);}
 const r=(await q.query(`SELECT COALESCE(SUM(GREATEST(requested_value,spent)),0) AS cost FROM external_robot_positions WHERE user_id=$1 AND account_id=$2 AND mode='live' AND status IN ('BUY_PENDING','OPEN','TP_PENDING','STOP_PENDING','REVIEW')`,[userId,id])).rows[0];return Number(r.cost);
}
async function check(userId,kind,id,amount,{q=db,gridCapital=null}={}){
 const p=await get(userId,kind,id,q);
 if(gridCapital!==null){ // Grid reserves its entire configured budget, including unfilled slots.
   const r=riskReason({...p,maxExposure:null},amount,0);if(r)return r;
   if(p.maxExposure!==null&&(!Number.isFinite(gridCapital)||gridCapital>p.maxExposure+1e-8))return 'Proteção de risco: capital total do grid acima do limite da conta.';
   return null;
 }
 if(p.paused||p.maxExposure===null)return riskReason(p,amount,0);
 return riskReason(p,amount,await recordedExposure(kind,userId,id,q));
}
module.exports={ensure,get,accountList,save,check,view};
