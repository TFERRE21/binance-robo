'use strict';
const db=require('./db'),crypto=require('node:crypto'),{validateAlert,alertReached}=require('./controlRules');
const {createMarketData}=require('./spotMarketData'),market=createMarketData();
const {accessStateSql}=require('./accessPolicy'),{ensureTrialRegistry}=require('./trialRegistry');
const {connectionIssue}=require('./portfolioInsights');const accounts=require('./exchangeAccounts');
const notice=require('./notificationService');
const safe=(message,status=400)=>Object.assign(Error(message),{safe:true,status});
let schema,priceBusy=false,accountBusy=false,priceTimer,accountTimer;
const PRICE_INTERVAL_MS=15000;
function ensure(){if(!schema)schema=db.query(`
 CREATE TABLE IF NOT EXISTS cp_price_alerts(
  id UUID PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,symbol TEXT NOT NULL,direction TEXT NOT NULL CHECK(direction IN ('above','below')),target NUMERIC NOT NULL CHECK(target>0),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),checked_at TIMESTAMPTZ,last_price NUMERIC,triggered_at TIMESTAMPTZ);
 ALTER TABLE cp_price_alerts ADD COLUMN IF NOT EXISTS delivery_started_at TIMESTAMPTZ;
 CREATE INDEX IF NOT EXISTS cp_price_alerts_due ON cp_price_alerts(checked_at) WHERE triggered_at IS NULL;
 CREATE INDEX IF NOT EXISTS cp_price_alerts_owner ON cp_price_alerts(user_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS cp_api_monitor(
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,account_id BIGINT NOT NULL,account_version TIMESTAMPTZ NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL,status TEXT NOT NULL,issue TEXT,failures INTEGER NOT NULL DEFAULT 0,can_trade BOOLEAN,last_ok TIMESTAMPTZ,PRIMARY KEY(user_id,kind,account_id));
 `).catch(e=>{schema=null;throw e;});return schema;}
const ruleView=r=>({id:r.id,symbol:r.symbol,direction:r.direction,target:Number(r.target),createdAt:r.created_at,checkedAt:r.checked_at,price:r.last_price==null?null:Number(r.last_price),triggeredAt:r.triggered_at,pushState:r.push_state??null,nativeState:r.native_state??null});
async function list(user){
 await Promise.all([ensure(),notice.ensureSchema()]);
 const rows=(await db.query(`SELECT a.*,n.push_state,n.native_state FROM cp_price_alerts a
 LEFT JOIN notification_inbox n ON n.user_id=a.user_id AND n.event_key='price:'||a.id::text
 WHERE a.user_id=$1 ORDER BY a.triggered_at IS NOT NULL,a.created_at DESC LIMIT 100`,[user])).rows;
 return rows.map(ruleView);
}
async function create(user,b){await ensure();const a=validateAlert(b);const p=await market.market('binance',a.symbol);if(p.quote!=='USDT')throw safe('Par Spot USDT não disponível.');const c=await db.connect();
 try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['price-alert:'+user]);const existing=(await c.query('SELECT * FROM cp_price_alerts WHERE user_id=$1 AND symbol=$2 AND direction=$3 AND target=$4 AND triggered_at IS NULL LIMIT 1',[user,a.symbol,a.direction,a.target])).rows[0];
 if(existing){await c.query('COMMIT');return ruleView(existing);}
 const count=(await c.query('SELECT COUNT(*)::int AS total FROM cp_price_alerts WHERE user_id=$1',[user])).rows[0].total;if(count>=50)throw safe('Você tem 50 regras registradas. Exclua uma regra antiga antes de criar outra.');
 const row=(await c.query('INSERT INTO cp_price_alerts(id,user_id,symbol,direction,target) VALUES($1,$2,$3,$4,$5) RETURNING *',[crypto.randomUUID(),user,a.symbol,a.direction,a.target])).rows[0];await c.query('COMMIT');return ruleView(row);
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}
async function remove(user,id){await ensure();if(!/^[a-f0-9-]{36}$/i.test(id))throw safe('Alerta inválido.');return (await db.query('DELETE FROM cp_price_alerts WHERE user_id=$1 AND id=$2',[user,id])).rowCount===1;}
const allAccounts=`SELECT a.user_id,a.id,'binance' AS kind,'binance' AS exchange,a.name,a.active,a.updated_at AS version,a.api_key_encrypted,a.api_secret_encrypted,NULL::text AS credentials_encrypted FROM binance_accounts a
 UNION ALL SELECT a.user_id,a.id,'external',a.exchange,a.name,a.active,a.updated_at,NULL,NULL,a.credentials_encrypted FROM external_exchange_accounts a`;
const allowed=`(${accessStateSql('u')}) IN ('PLANO_ATIVO','TESTE_GRATIS')`;
async function monitor(user){
 await ensure();await accounts.ensureSchema();const rows=(await db.query(`WITH a AS (${allAccounts}) SELECT a.id,a.name,a.kind,a.exchange,a.active,m.checked_at,m.last_ok,m.status,m.issue,m.failures,m.can_trade,m.account_version=a.version AS current
 FROM a LEFT JOIN cp_api_monitor m ON m.user_id=a.user_id AND m.kind=a.kind AND m.account_id=a.id WHERE a.user_id=$1 ORDER BY a.kind,a.id`,[user])).rows;
 return rows.map(r=>({id:String(r.id),name:r.name,kind:r.kind,exchange:r.exchange,active:r.active,status:!r.active?'inactive':!r.current?'waiting':Date.now()-Date.parse(r.checked_at)>90*60000?'stale':r.status,
 checkedAt:r.current?r.checked_at:null,lastOk:r.current?r.last_ok:null,issue:r.current?r.issue:null,failures:r.current?r.failures:0,canTrade:r.current?r.can_trade:null}));
}
async function inboxEvent(q,user,key,title,body){
 await q.query(`INSERT INTO notification_inbox(user_id,kind,title,body,event_key,push_state) VALUES($1,'market',$2,$3,$4,'pending') ON CONFLICT(user_id,event_key) DO NOTHING`,[user,title,body,key]);
}
function deliver(user,key,title,body){
 // Existing market notification preferences apply to device delivery. Inbox record is durable even if disabled or the process stops.
 void notice.notifyUser(user,'market',title,body,{eventKey:key,tag:key}).then(r=>{if(!r)return db.query("UPDATE notification_inbox SET push_state='disabled' WHERE user_id=$1 AND event_key=$2 AND push_state='pending'",[user,key]);}).catch(()=>{});
}
async function evaluatePrices(q){
 const due=(await q.query(`SELECT a.* FROM cp_price_alerts a JOIN users u ON u.id=a.user_id WHERE a.triggered_at IS NULL AND ${allowed} AND (a.checked_at IS NULL OR a.checked_at<NOW()-INTERVAL '12 seconds') ORDER BY a.checked_at NULLS FIRST,a.created_at LIMIT 300`)).rows;
 if(!due.length)return;
 const quotes=new Map((await market.catalog('binance')).map(x=>[x.id,Number(x.ticker?.last)]));
 for(const a of due){
  const price=quotes.get(a.symbol),valid=Number.isFinite(price)&&price>0;
  if(valid&&alertReached(a,price)){
   const key='price:'+a.id,title='Preço alvo atingido · '+a.symbol,body=a.symbol+' · alvo '+a.target+' USDT ('+(a.direction==='above'?'≥':'≤')+') · preço observado '+price.toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:18})+' USDT. Nenhuma ordem foi enviada.';
   await q.query('BEGIN');try{const r=await q.query(`UPDATE cp_price_alerts SET triggered_at=NOW(),checked_at=NOW(),last_price=$3 WHERE id=$1 AND user_id=$2 AND triggered_at IS NULL RETURNING id`,[a.id,a.user_id,price]);
   if(r.rowCount)await inboxEvent(q,a.user_id,key,title,body);await q.query('COMMIT');
   }catch(e){await q.query('ROLLBACK').catch(()=>{});throw e;}
  }else await q.query('UPDATE cp_price_alerts SET checked_at=NOW(),last_price=$3 WHERE id=$1 AND user_id=$2 AND triggered_at IS NULL',[a.id,a.user_id,valid?price:null]);
 }
}
async function dispatchPrices(q){
 // Recover only jobs that were not claimed. A crash after calling a provider is ambiguous;
 // do not automatically issue another push for the same price alert.
 await q.query(`UPDATE notification_inbox n SET push_state='unknown' FROM cp_price_alerts a
 WHERE n.user_id=a.user_id AND n.event_key='price:'||a.id::text AND n.push_state='sending'
 AND a.delivery_started_at<NOW()-INTERVAL '10 minutes'`);
 const rows=(await q.query(`SELECT n.user_id,n.event_key,n.title,n.body,a.id
 FROM notification_inbox n JOIN cp_price_alerts a ON n.user_id=a.user_id AND n.event_key='price:'||a.id::text
 JOIN users u ON u.id=a.user_id WHERE n.push_state='pending' AND a.triggered_at IS NOT NULL AND ${allowed}
 ORDER BY n.created_at LIMIT 30`)).rows;
 for(const r of rows){
  await q.query('BEGIN');let claimed=false;
  try{
   const a=await q.query('UPDATE cp_price_alerts SET delivery_started_at=NOW() WHERE user_id=$1 AND id=$2 AND delivery_started_at IS NULL RETURNING id',[r.user_id,r.id]);
   if(a.rowCount)claimed=(await q.query("UPDATE notification_inbox SET push_state='sending' WHERE user_id=$1 AND event_key=$2 AND push_state='pending' RETURNING id",[r.user_id,r.event_key])).rowCount===1;
   await q.query('COMMIT');
  }catch(e){await q.query('ROLLBACK').catch(()=>{});throw e;}
  if(!claimed)continue;
  void notice.notifyUser(r.user_id,'market',r.title,r.body,{eventKey:r.event_key,tag:r.event_key,url:'/mercado.html#cpChartAlerts',priceAlert:true}).then(result=>{
   if(!result)return db.query("UPDATE notification_inbox SET push_state='disabled' WHERE user_id=$1 AND event_key=$2 AND push_state='sending'",[r.user_id,r.event_key]);
  }).catch(()=>db.query("UPDATE notification_inbox SET push_state='unknown' WHERE user_id=$1 AND event_key=$2 AND push_state='sending'",[r.user_id,r.event_key]).catch(()=>{}));
 }
}
async function readAccount(a){
 if(a.kind==='external'){const r=await accounts.read(a);if(!Array.isArray(r.normalized))throw Error('Resposta de saldo incompleta.');return null;}
 const {decrypt}=require('./cryptoService'),Binance=require('binance-api-node').default;
 const work=Binance({apiKey:decrypt(a.api_key_encrypted),apiSecret:decrypt(a.api_secret_encrypted),recvWindow:10000}).accountInfo();
 // The read-only provider call is bounded for monitoring; never use its response to place an order.
 let t;const info=await Promise.race([work,new Promise((_,reject)=>{t=setTimeout(()=>reject(Object.assign(Error('timeout'),{code:'TIMEOUT'})),12000);})]).finally(()=>clearTimeout(t));
 if(!Array.isArray(info.balances))throw Error('Resposta de saldo incompleta.');return typeof info.canTrade==='boolean'?info.canTrade:null;
}
function classify(previous,ok){
 const failures=ok?0:Math.min(100000,Number(previous?.failures||0)+1);
 const status=ok?'ok':failures>=2?'failed':'attention';
 return {failures,status,notify:status==='failed'&&previous?.status!=='failed'?'failed':ok&&previous?.status==='failed'?'recovered':null};
}
async function evaluateAccounts(q){
 const due=(await q.query(`WITH a AS (${allAccounts}) SELECT a.*,CASE WHEN m.account_version=a.version THEN m.failures ELSE 0 END AS failures,CASE WHEN m.account_version=a.version THEN m.status END AS status
 FROM a JOIN users u ON u.id=a.user_id LEFT JOIN cp_api_monitor m ON m.user_id=a.user_id AND m.kind=a.kind AND m.account_id=a.id
 WHERE a.active AND ${allowed} AND (m.checked_at IS NULL OR m.account_version IS DISTINCT FROM a.version OR m.checked_at<NOW()-INTERVAL '30 minutes')
 ORDER BY m.checked_at NULLS FIRST,a.user_id,a.kind,a.id LIMIT 6`)).rows;
 const observations=await Promise.all(due.map(async a=>{try{return {a,ok:true,canTrade:await readAccount(a)};}catch(e){return {a,ok:false,canTrade:null,issue:connectionIssue(e)};}}));
 for(const o of observations){
 const a=o.a,status=classify(a,o.ok),key='api:'+a.kind+':'+a.id+':'+crypto.randomUUID();
 const title=status.notify==='recovered'?'Conexão da API voltou':'API com falhas consecutivas';
 const body=a.exchange.toUpperCase()+' · '+String(a.name).slice(0,80)+(status.notify==='recovered'?' · leitura confirmada novamente.':' · duas ou mais consultas não confirmadas. Confira Minhas APIs e a saúde operacional.');
 await q.query('BEGIN');try{
 const row=await q.query(`INSERT INTO cp_api_monitor(user_id,kind,account_id,account_version,checked_at,status,issue,failures,can_trade,last_ok)
 VALUES($1,$2,$3,$4,NOW(),$5,$6,$7,$8,CASE WHEN $5='ok' THEN NOW() END)
 ON CONFLICT(user_id,kind,account_id) DO UPDATE SET account_version=EXCLUDED.account_version,checked_at=NOW(),status=EXCLUDED.status,issue=EXCLUDED.issue,failures=EXCLUDED.failures,can_trade=EXCLUDED.can_trade,last_ok=CASE WHEN EXCLUDED.status='ok' THEN NOW() WHEN cp_api_monitor.account_version=EXCLUDED.account_version THEN cp_api_monitor.last_ok END RETURNING account_id`,[a.user_id,a.kind,a.id,a.version,status.status,o.issue||null,status.failures,o.canTrade]);
 if(row.rowCount&&status.notify)await inboxEvent(q,a.user_id,key,title,body);await q.query('COMMIT');if(row.rowCount&&status.notify)deliver(a.user_id,key,title,body);
 }catch(e){await q.query('ROLLBACK').catch(()=>{});throw e;}
 }
}
async function tickPrices(){if(priceBusy)return;priceBusy=true;let q,locked=false;
 try{await ensure();await ensureTrialRegistry();await notice.ensureSchema();
 q=await db.connect();locked=(await q.query("SELECT pg_try_advisory_lock(hashtext('cp-proactive-alerts')) AS yes")).rows[0].yes;if(!locked)return;
 try{await evaluatePrices(q);}catch(_){console.warn('[PRICE ALERTS] consulta indisponível.');}
 try{await dispatchPrices(q);}catch(_){console.warn('[PRICE ALERTS] envio pendente.');}
 }catch(_){console.warn('[PRICE ALERTS] aguardando banco/configuração.');}finally{if(q){if(locked)await q.query("SELECT pg_advisory_unlock(hashtext('cp-proactive-alerts'))").catch(()=>{});q.release();}priceBusy=false;}
}
async function tickAccounts(){if(accountBusy)return;accountBusy=true;let q,locked=false;
 try{await ensure();await accounts.ensureSchema();await ensureTrialRegistry();await notice.ensureSchema();
 q=await db.connect();locked=(await q.query("SELECT pg_try_advisory_lock(hashtext('cp-proactive-account-monitor')) AS yes")).rows[0].yes;if(!locked)return;
 await evaluateAccounts(q);
 }catch(_){console.warn('[API MONITOR] consulta indisponível.');}finally{if(q){if(locked)await q.query("SELECT pg_advisory_unlock(hashtext('cp-proactive-account-monitor'))").catch(()=>{});q.release();}accountBusy=false;}
}
function run(){if(priceTimer)return priceTimer;priceTimer=setInterval(tickPrices,PRICE_INTERVAL_MS).unref();accountTimer=setInterval(tickAccounts,60000).unref();return priceTimer;}
module.exports={ensure,list,create,remove,monitor,classify,run};
