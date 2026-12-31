const db=require('./db'),crypto=require('node:crypto');
let schema;
function ensure(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_portfolio_history(
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,scope_key TEXT NOT NULL,
    day DATE NOT NULL,observed_at TIMESTAMPTZ NOT NULL,total_usdt NUMERIC NOT NULL,total_brl NUMERIC,
    PRIMARY KEY(user_id,scope_key,day)
  ); ALTER TABLE cp_portfolio_history ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'observed'`).catch(e=>{schema=null;throw e;});return schema;
}
function scopeKey(accounts,{legacySpot=false}={}){
  const active=accounts.filter(a=>a.active);
  const identity=active.map(a=>[a.exchange,a.id,crypto.createHash('sha256').update(String(a.api_key_encrypted||a.credentials_encrypted||'')).digest('hex')]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  // Keep old Spot values and adjustments under the old hash. Never compare
  // the first consolidated balance to a historical Spot-only balance.
  const versioned=!legacySpot&&active.some(a=>a.exchange==='binance')?['binance-wallet-total-v1',identity]:identity;
  return crypto.createHash('sha256').update(JSON.stringify(versioned)).digest('hex');
}
async function saveAndRead(userId,p,rawAccounts=p.accounts){
  await ensure();const scope=scopeKey(rawAccounts);
  if(p.complete&&p.activeCount>0&&Number.isFinite(p.totalUsdt)){
    // Max one sample per local day and account set. Keep the latest successfully observed value.
    await db.query(`INSERT INTO cp_portfolio_history(user_id,scope_key,day,observed_at,total_usdt,total_brl)
      VALUES($1,$2,($3::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date,$3,$4,$5)
      ON CONFLICT(user_id,scope_key,day) DO UPDATE SET observed_at=EXCLUDED.observed_at,total_usdt=EXCLUDED.total_usdt,total_brl=EXCLUDED.total_brl,source='observed'
      WHERE cp_portfolio_history.observed_at < EXCLUDED.observed_at`,[userId,scope,p.generatedAt,p.totalUsdt,Number.isFinite(p.totalBrl)?p.totalBrl:null]);
  }
  // Each valid account keeps its own series even if another API failed.
  const samples=p.accounts.filter(a=>a.active&&a.read&&a.complete&&Number.isFinite(a.totalUsdt)).map(a=>{
    const raw=rawAccounts.find(r=>String(r.id)===String(a.id)&&r.exchange===a.exchange&&r.active);
    return raw?{scope:scopeKey([raw]),usdt:a.totalUsdt,brl:Number.isFinite(a.totalBrl)?a.totalBrl:null}:null;
  }).filter(Boolean).filter(a=>a.scope!==scope||!p.complete);
  // Retain independent Spot observations for the historical Spot view/import.
  for(const a of p.accounts.filter(a=>a.exchange==='binance'&&a.active&&a.read&&a.spotComplete&&Number.isFinite(a.spotTotalUsdt))){
    const raw=rawAccounts.find(r=>r.exchange===a.exchange&&String(r.id)===String(a.id)&&r.active);
    if(raw)samples.push({scope:scopeKey([raw],{legacySpot:true}),usdt:a.spotTotalUsdt,brl:Number.isFinite(p.brlRate)?a.spotTotalUsdt*p.brlRate:null});
  }
  if(samples.length){
    await db.query(`INSERT INTO cp_portfolio_history(user_id,scope_key,day,observed_at,total_usdt,total_brl,source)
      SELECT $1,x.scope,($2::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date,$2,x.usdt,x.brl,'observed' FROM jsonb_to_recordset($3::jsonb) AS x(scope text,usdt numeric,brl numeric)
      ON CONFLICT(user_id,scope_key,day) DO UPDATE SET observed_at=EXCLUDED.observed_at,total_usdt=EXCLUDED.total_usdt,total_brl=EXCLUDED.total_brl,source='observed'
      WHERE cp_portfolio_history.observed_at<EXCLUDED.observed_at`,[userId,p.generatedAt,JSON.stringify(samples)]);
  }
  return (await db.query(`SELECT TO_CHAR(day,'YYYY-MM-DD') AS day,observed_at,total_usdt::float8 AS "totalUsdt",total_brl::float8 AS "totalBrl"
    FROM cp_portfolio_history WHERE user_id=$1 AND scope_key=$2 AND day>=(NOW() AT TIME ZONE 'America/Sao_Paulo')::date-89 ORDER BY day`,[userId,scope])).rows;
}
module.exports={ensure,scopeKey,saveAndRead};
