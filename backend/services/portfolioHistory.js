const db=require('./db'),crypto=require('node:crypto');
let schema;
function ensure(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_portfolio_history(
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,scope_key TEXT NOT NULL,
    day DATE NOT NULL,observed_at TIMESTAMPTZ NOT NULL,total_usdt NUMERIC NOT NULL,total_brl NUMERIC,
    PRIMARY KEY(user_id,scope_key,day)
  )`).catch(e=>{schema=null;throw e;});return schema;
}
function scopeKey(accounts){
  return crypto.createHash('sha256').update(JSON.stringify(accounts.filter(a=>a.active).map(a=>[a.exchange,a.id,crypto.createHash('sha256').update(String(a.api_key_encrypted||a.credentials_encrypted||'')).digest('hex')]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))).digest('hex');
}
async function saveAndRead(userId,p,rawAccounts=p.accounts){
  await ensure();const scope=scopeKey(rawAccounts);
  if(p.complete&&p.activeCount>0&&Number.isFinite(p.totalUsdt)){
    // Max one sample per local day and account set. Keep the latest successfully observed value.
    await db.query(`INSERT INTO cp_portfolio_history(user_id,scope_key,day,observed_at,total_usdt,total_brl)
      VALUES($1,$2,($3::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date,$3,$4,$5)
      ON CONFLICT(user_id,scope_key,day) DO UPDATE SET observed_at=EXCLUDED.observed_at,total_usdt=EXCLUDED.total_usdt,total_brl=EXCLUDED.total_brl
      WHERE cp_portfolio_history.observed_at < EXCLUDED.observed_at`,[userId,scope,p.generatedAt,p.totalUsdt,Number.isFinite(p.totalBrl)?p.totalBrl:null]);
  }
  return (await db.query(`SELECT TO_CHAR(day,'YYYY-MM-DD') AS day,observed_at,total_usdt::float8 AS "totalUsdt",total_brl::float8 AS "totalBrl"
    FROM cp_portfolio_history WHERE user_id=$1 AND scope_key=$2 AND day>=(NOW() AT TIME ZONE 'America/Sao_Paulo')::date-89 ORDER BY day`,[userId,scope])).rows;
}
module.exports={scopeKey,saveAndRead};
