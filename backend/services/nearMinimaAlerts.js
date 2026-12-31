'use strict';
const crypto=require('node:crypto');
const WINDOWS=[24,48,72,168],INTERVAL=120000,COOLDOWN=6*3600000;
const EXCLUDED=new Set('U USDT USDC USDS USDE SUSDE SUSDS USDD USD1 DAI SDAI TUSD FDUSD BFUSD BUSD USDP PYUSD GUSD FRAX FXSUSD FUSD SUSD USDX USDG USDF USDB USDU USDY USDR USDM USDTB USDL USDT0 USDQ USDZ USDJ XUSD XUSDT EUR EURI EURC EURT AEUR EURS EURX BRL BRZ GBP JPY TRY RUB AUD MXN CAD CHF CNY CNH HKD SGD IDR UAH PLN UST USTC XDAI MIM LUSD BOLD CUSD CEUR CRVUSD GHO DOLA RUSD USR AUSD OUSD USN DEUSD SDEUSD USDD USDDOLD TRUSD USDD2 BUIDL PAXG XAUT WBTC BTCB CBBTC TBTC LBTC FBTC SOLVBTC WEETH EETH STETH WSTETH RETH CBETH BETH WBETH WETH WBNB WSOL JITOSOL MSOL BNSOL BBSOL STSOL'.split(' '));
function selectTopPairs(pairs,ranking,now=Date.now()){
 if(!['ok','partial','stale'].includes(ranking?.status)||!ranking.updatedAt||now-ranking.updatedAt>7200000||ranking.updatedAt>now+60000)return [];
 const assets=new Map((ranking.assets||[]).map(a=>[a.symbol,a]));
 const eligible=pairs.filter(p=>{
  const a=assets.get(p.base),s=p.base;
  return p.quote==='USDT'&&a&&Number.isSafeInteger(a.rank)&&a.rank>=1&&a.rank<=30&&Number.isFinite(a.marketCap)&&a.marketCap>0&&!EXCLUDED.has(s)&&!/^(?:[A-Z0-9]{0,6}(?:USD|EUR)[A-Z0-9]{0,6})$/.test(s)&&!/\b(?:stablecoin|wrapped|bridged|tokenized (?:gold|dollar|euro))\b/i.test(a.name||'');
 }).sort((a,b)=>assets.get(a.base).rank-assets.get(b.base).rank||a.id.localeCompare(b.id));
 const seen=new Set(),ranks=new Set();
 return eligible.filter(p=>{const r=assets.get(p.base).rank;if(seen.has(p.base)||ranks.has(r))return false;seen.add(p.base);ranks.add(r);return true;});
}
function observe(pair,levels,now=Date.now()){
 const price=Number(pair.ticker?.last),valid=[];
 if(!Number.isFinite(price)||price<=0)return null;
 for(const hours of WINDOWS){
  const level=hours===24?{low:pair.ticker?.low,updatedAt:now}:levels?.[hours],low=Number(level?.low);
  if(!Number.isFinite(low)||low<=0||!Number.isFinite(level?.updatedAt)||now-level.updatedAt>300000||level.updatedAt>now+60000||price<low)continue;
  valid.push({hours,low,distance:(price-low)/low*100});
 }
 if(!valid.length)return null;
 return {symbol:pair.id,price,near:valid.filter(l=>l.distance<=1+1e-9),rearm:valid.length===4&&valid.every(l=>l.distance>=1.5)};
}
function transition(previous,observations,now=Date.now()){
 const seen={...previous},hits=[];
 for(const o of observations.filter(Boolean)){
  const old=seen[o.symbol]||{};
  if(o.near.length){
   if(!old.near&&(!old.lastAlertAt||now-old.lastAlertAt>=COOLDOWN)){hits.push(o);seen[o.symbol]={near:true,lastAlertAt:now,touchedAt:now};}
   else seen[o.symbol]={near:true,lastAlertAt:old.lastAlertAt||0,touchedAt:now};
  }else if(o.rearm)seen[o.symbol]={near:false,lastAlertAt:old.lastAlertAt||0,touchedAt:now};
 }
 for(const [symbol,v] of Object.entries(seen))if(now-(v.touchedAt||0)>7*86400000)delete seen[symbol];
 return {seen,hits};
}
const fmt=n=>Number(n).toLocaleString('pt-BR',{maximumFractionDigits:18});
function payload(hits){
 const lines=hits.map(o=>o.symbol.replace(/USDT$/,'/USDT')+' · '+fmt(o.price)+' USDT · '+o.near.map(l=>(l.hours===168?'7d':l.hours+'h')+' +'+l.distance.toFixed(2).replace('.',',')+'%').join(' / '));
 return {title:'CriptoPro · '+hits.length+(hits.length===1?' moeda perto da mínima':' moedas perto das mínimas'),body:lines.join('\n'),url:'/mercado.html#smNearLowPanel'};
}
let schema,market,scan,timer,busy=false;
function services(){return {db:require('./db'),notice:require('./notificationService'),native:require('./nativePush'),inbox:require('./notificationInbox')};}
async function ensure(){
 const {db,notice}=services();
 if(!schema)schema=(async()=>{await notice.ensureSchema();await db.query(`CREATE TABLE IF NOT EXISTS cp_near_low_preferences (
 user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,enabled BOOLEAN NOT NULL DEFAULT FALSE,seen JSONB NOT NULL DEFAULT '{}',
 last_checked_at TIMESTAMPTZ,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);await db.query('ALTER TABLE cp_near_low_preferences ADD COLUMN IF NOT EXISTS last_test_at TIMESTAMPTZ');})().catch(e=>{schema=null;throw e;});
 return schema;
}
async function status(userId){
 await ensure();const {db,notice,native}=services();
 const [row,pref,web,mobile]=await Promise.all([db.query('SELECT enabled,last_checked_at FROM cp_near_low_preferences WHERE user_id=$1',[userId]),notice.getPreferences(userId),notice.pushStatus(userId),native.status(userId)]);
 return {enabled:row.rows[0]?.enabled===true,lastCheckedAt:row.rows[0]?.last_checked_at||null,marketEnabled:pref?.market_alert===true,pushEnabled:pref?.push_enabled===true,webDevices:web.configured?web.devices:0,nativeDevices:mobile.configured?mobile.devices:0};
}
async function setEnabled(userId,enabled){
 if(typeof enabled!=='boolean')throw Object.assign(Error('Informe se deseja ativar ou desativar.'),{status:400});
 await ensure();const {db}=services();
 await db.query(`INSERT INTO cp_near_low_preferences(user_id,enabled) VALUES($1,$2)
 ON CONFLICT(user_id) DO UPDATE SET enabled=$2,updated_at=NOW(),seen=CASE WHEN cp_near_low_preferences.enabled=$2 THEN cp_near_low_preferences.seen ELSE '{}'::jsonb END,last_checked_at=CASE WHEN cp_near_low_preferences.enabled=$2 THEN cp_near_low_preferences.last_checked_at ELSE NULL END`,[userId,enabled]);
 return status(userId);
}
// Exercise the same rule and delivery path as the live monitor, using a
// clearly fictional quote rather than an actual market recommendation.
function testPayload(now=Date.now()){
 const sample={id:'DEMOUSDT',ticker:{last:100.50,low:100}};
 const hit=transition({},[observe(sample,{},now)],now).hits[0];
 if(!hit)throw Error('Regra de proximidade falhou no teste.');
 const data=payload([hit]);
 return {...data,title:'CriptoPro · TESTE de alerta de mínima',body:'Amostra fictícia: '+data.body+' · Teste de entrega. Nenhuma operação foi executada.',tag:'near-low-test-'+now};
}
async function deliver(id,item,data,{notice,native,inbox},canSend){
 const [web,mobile]=canSend?await Promise.all([notice.sendPush(id,data).catch(()=>({sent:false,reason:'provider_error'})),native.send(id,'market',{payload:data}).catch(()=>({sent:false,reason:'provider_error'}))]):[{sent:false,reason:'push_disabled'},{sent:false,reason:'disabled'}];
 await Promise.allSettled([inbox.outcome(id,item,web),inbox.channelOutcome(id,item,{native:mobile})]);
 return {web,mobile};
}
async function sendTest(userId){
 await ensure();
 const svc=services(),{db,notice,inbox}=svc;
 const pref=await notice.getPreferences(userId);
 if(!pref?.market_alert||!pref?.push_enabled)throw Object.assign(Error('Habilite os alertas de mercado e as notificações push em Minha conta.'),{status:400});
 // Atomically reserve one test per minute, across processes. No opt-in
 // preference or market alert history is changed by the test.
 const reserved=await db.query(`INSERT INTO cp_near_low_preferences(user_id,last_test_at) VALUES($1,NOW())
 ON CONFLICT(user_id) DO UPDATE SET last_test_at=NOW() WHERE cp_near_low_preferences.last_test_at IS NULL OR cp_near_low_preferences.last_test_at<NOW()-INTERVAL '1 minute'
 RETURNING user_id`,[userId]);
 if(!reserved.rows.length)throw Object.assign(Error('Aguarde um minuto para repetir o teste.'),{status:429});
 const data=testPayload(),item=await inbox.add(userId,'test',data,'near-low-test:'+crypto.randomUUID());
 const {web,mobile}=await deliver(userId,item,data,svc,true);
 const webCount=web.sent?Number(web.count||1):0,nativeCount=mobile.sent?Number(mobile.count||1):0;
 return {success:webCount+nativeCount>0,webCount,nativeCount,webReason:web.reason||null,nativeReason:mobile.reason||null,inboxSaved:!!item,receiptIds:web.receipts||[]};
}
async function tick(){
 if(busy)return;busy=true;let conn,locked=false;
 try{
  await ensure();const {db,notice,native,inbox}=services();
  await require('./trialRegistry').ensureTrialRegistry();
  const allowed="("+require('./accessPolicy').accessStateSql('u')+") IN ('PLANO_ATIVO','TESTE_GRATIS')";
  conn=await db.connect();locked=(await conn.query('SELECT pg_try_advisory_lock(72954125) AS locked')).rows[0].locked;if(!locked)return;
  // Never retry an ambiguous send after a crash: the provider may have received it.
  await conn.query("UPDATE notification_inbox SET push_state='failed',native_state=CASE WHEN native_state='pending' THEN 'unknown' ELSE native_state END WHERE event_key LIKE 'near-low:%' AND push_state='sending' AND created_at<NOW()-INTERVAL '15 minutes'");
  const users=(await conn.query(`SELECT p.user_id FROM cp_near_low_preferences p JOIN users u ON u.id=p.user_id
  LEFT JOIN notification_preferences n ON n.user_id=p.user_id WHERE p.enabled AND COALESCE(n.market_alert,true) AND COALESCE(n.push_enabled,true) AND ${allowed} ORDER BY p.last_checked_at NULLS FIRST LIMIT 250`)).rows;
  if(!users.length)return;
  if(!market){market=require('./spotMarketData').createMarketData();scan=require('./marketLowWindows').createLowWindows(market);}
  const pairs=await market.catalog('binance'),rank=await require('./marketAssetInfo').sharedMarketAssetInfo.getAssets(pairs);
  const eligible=selectTopPairs(pairs,rank);if(!eligible.length)return;
  const lows=await scan('binance',eligible.map(p=>p.id)),byId=new Map(lows.rows.map(r=>[r.symbol,r.levels]));
  // Refresh current prices after the longer rolling-window requests.
  const fresh=new Map((await market.catalog('binance')).map(p=>[p.id,p]));
  const at=Date.now(),observations=eligible.map(p=>fresh.has(p.id)?observe(fresh.get(p.id),byId.get(p.id),at):null).filter(Boolean);
  if(!observations.length)return;
  const jobs=[];
  for(const {user_id:id} of users){
   await conn.query('BEGIN');
   try{
    const row=(await conn.query(`SELECT p.seen FROM cp_near_low_preferences p JOIN users u ON u.id=p.user_id LEFT JOIN notification_preferences n ON n.user_id=p.user_id WHERE p.user_id=$1 AND p.enabled AND COALESCE(n.market_alert,true) AND COALESCE(n.push_enabled,true) AND ${allowed} FOR UPDATE OF p`,[id])).rows[0];
    if(!row){await conn.query('ROLLBACK');continue;}
    const next=transition(row.seen,observations,at);let job;
    if(next.hits.length){
     const data=payload(next.hits),item=(await conn.query(`INSERT INTO notification_inbox(user_id,kind,title,body,event_key,push_state,native_state) VALUES($1,'market',$2,$3,$4,'sending','pending') RETURNING id`,[id,data.title,data.body,'near-low:'+crypto.randomUUID()])).rows[0];
     job={id,item:item.id,data};
    }
    await conn.query('UPDATE cp_near_low_preferences SET seen=$2::jsonb,last_checked_at=NOW() WHERE user_id=$1',[id,JSON.stringify(next.seen)]);
    await conn.query('COMMIT');if(job)jobs.push(job);
   }catch(e){await conn.query('ROLLBACK');console.warn('[NEAR MINIMA] registro indisponível',e.message);}
  }
  for(let i=0;i<jobs.length;i+=5)await Promise.allSettled(jobs.slice(i,i+5).map(async({id,item,data})=>{
   const enabled=(await db.query('SELECT enabled FROM cp_near_low_preferences WHERE user_id=$1',[id])).rows[0]?.enabled;
   const pref=await notice.getPreferences(id);
   const canSend=enabled&&pref?.market_alert&&pref?.push_enabled;
   await deliver(id,item,data,{notice,native,inbox},canSend);
  }));
 }catch(e){console.warn('[NEAR MINIMA] consulta indisponível',e.message);}
 finally{if(conn){if(locked)await conn.query('SELECT pg_advisory_unlock(72954125)').catch(()=>{});conn.release();}busy=false;}
}
function run(){if(!timer)timer=setInterval(tick,INTERVAL).unref();return timer;}
module.exports={selectTopPairs,observe,transition,payload,testPayload,status,setEnabled,sendTest,run,tick};
