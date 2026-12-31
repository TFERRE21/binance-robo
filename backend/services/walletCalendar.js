'use strict';
const db=require('./db'),history=require('./portfolioHistory'),reader=require('./portfolioReader'),{monthRange,localMonth,validateGoal}=require('./controlRules'),{finite,dayKey,prevDay,makeCalendar,recentChanges,historicalCutoff}=require('./walletCalendarRules');
const safe=(message,status=400)=>Object.assign(Error(message),{safe:true,status});
let schema;
function ensure(){if(!schema)schema=history.ensure().then(()=>db.query(`CREATE TABLE IF NOT EXISTS cp_wallet_goals(
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,scope_key TEXT NOT NULL,month DATE NOT NULL,currency TEXT NOT NULL CHECK(currency IN ('BRL','USDT')),target NUMERIC NOT NULL CHECK(target>0),PRIMARY KEY(user_id,scope_key,month));
 CREATE TABLE IF NOT EXISTS cp_wallet_flows(user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,scope_key TEXT NOT NULL,day DATE NOT NULL,start_at TIMESTAMPTZ NOT NULL,end_at TIMESTAMPTZ NOT NULL,net_usdt NUMERIC NOT NULL,PRIMARY KEY(user_id,scope_key,day));
 CREATE TABLE IF NOT EXISTS cp_wallet_collection(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,attempted_at TIMESTAMPTZ NOT NULL)`)).catch(e=>{schema=null;throw e;});return schema;}
const idFor=a=>a.exchange==='binance'?'binance:'+a.id:String(a.id);
async function scopes(user){
 const raw=(await reader.rawAccounts(user)).filter(a=>a.active===true);
 const individual=raw.map(a=>({id:idFor(a),name:a.name||a.exchange,exchange:a.exchange,coverage:a.scope,raw:[a],key:history.scopeKey([a])}));
 const oldSpot=raw.filter(a=>a.exchange==='binance').map(a=>({id:'binance-spot:'+a.id,name:(a.name||a.exchange)+' (Spot · histórico anterior)',exchange:'binance',coverage:'Somente saldos Spot retornados pela API; histórico separado do patrimônio consolidado.',raw:[a],key:history.scopeKey([a],{legacySpot:true}),legacySpot:true,canImport:true}));
 const oldAll=raw.length>1&&oldSpot.length?[{id:'legacy-all',name:'Todas as APIs (histórico anterior)',exchange:'all',coverage:'Histórico anterior à consolidação Binance. Somente registros anteriores; não recebe novas leituras.',raw,key:history.scopeKey(raw,{legacySpot:true}),legacySpot:true,archived:true}]:[];
 return raw.length?[{id:'all',name:'Todas as APIs ativas',exchange:'all',coverage:'Carteiras consolidadas Binance e saldos consultados das demais corretoras.',raw,key:history.scopeKey(raw)},...individual,...oldSpot,...oldAll]:[];
}
const publicScope=({id,name,exchange,coverage,legacySpot,canImport,archived})=>({id,name,exchange,coverage,legacySpot:!!legacySpot,canImport:!!canImport,archived:!!archived});
async function selected(user,id){const list=await scopes(user),scope=list.find(a=>a.id===id);if(!scope)throw safe('Conta ativa não encontrada.',404);return scope;}
async function calendar(user,month=localMonth(),id='all',refresh=false){
 const m=monthRange(month);await ensure();
 const list=await scopes(user),scope=list.find(a=>a.id===id)||null;
 if(!scope){if(!list.length)return {...makeCalendar(month,[]),scopes:[],scope:null,goal:null,refreshStatus:'none'};throw safe('Selecione uma API ativa.',404);}
 let refreshStatus=null;
 if(refresh&&!scope.archived){try{const p=await reader.portfolio(user);const checked=scope.raw.every(a=>p.accounts.some(x=>String(x.id)===String(a.id)&&x.exchange===a.exchange&&x.read&&(scope.legacySpot?x.spotComplete&&Number.isFinite(x.spotTotalUsdt):x.complete&&Number.isFinite(x.totalUsdt))));refreshStatus=checked&&p.history!==null?'ok':'partial';}catch(_){refreshStatus='unavailable';}}
 const now=Date.now(),today=dayKey(now);
 // For the default consolidated view, also retrieve the old comparable Spot
 // series under its original hash. The two scopes are never joined in a
 // calculation or written back as a single balance series.
 const legacy=scope.legacySpot?null:list.find(s=>s.legacySpot&&s.key===history.scopeKey(scope.raw,{legacySpot:true}));
 const [samples,flows,goal,first]=await Promise.all([
  db.query(`SELECT TO_CHAR(day,'YYYY-MM-DD') AS day,observed_at AS "observedAt",total_usdt::float8 AS "totalUsdt",total_brl::float8 AS "totalBrl",source FROM cp_portfolio_history WHERE user_id=$1 AND scope_key=$2 AND day>=$3::date-8 AND day<$4::date ORDER BY day`,[user,scope.key,m.start,m.next]),
  db.query(`SELECT TO_CHAR(day,'YYYY-MM-DD') AS day,start_at AS "startAt",end_at AS "endAt",net_usdt::float8 AS "netUsdt" FROM cp_wallet_flows WHERE user_id=$1 AND scope_key=$2 AND day>=$3 AND day<$4`,[user,scope.key,m.start,m.next]),
  db.query('SELECT currency,target::float8 AS target FROM cp_wallet_goals WHERE user_id=$1 AND scope_key=$2 AND month=$3',[user,scope.key,m.start]),
  legacy?db.query(`SELECT TO_CHAR(MIN(day),'YYYY-MM-DD') AS day FROM cp_portfolio_history WHERE user_id=$1 AND scope_key=$2`,[user,scope.key]):Promise.resolve({rows:[]})
 ]);
 let historical=null;
 if(legacy){
  const cutoff=historicalCutoff(today,first.rows[0]?.day);
  const [oldSamples,oldFlows]=await Promise.all([
   db.query(`SELECT TO_CHAR(day,'YYYY-MM-DD') AS day,observed_at AS "observedAt",total_usdt::float8 AS "totalUsdt",total_brl::float8 AS "totalBrl",source FROM cp_portfolio_history WHERE user_id=$1 AND scope_key=$2 AND day>=$3::date-8 AND day<$4::date AND day<$5::date ORDER BY day`,[user,legacy.key,m.start,m.next,cutoff]),
   db.query(`SELECT TO_CHAR(day,'YYYY-MM-DD') AS day,start_at AS "startAt",end_at AS "endAt",net_usdt::float8 AS "netUsdt" FROM cp_wallet_flows WHERE user_id=$1 AND scope_key=$2 AND day>=$3 AND day<$4 AND day<$5::date`,[user,legacy.key,m.start,m.next,cutoff])
  ]);
  const old=makeCalendar(month,oldSamples.rows,oldFlows.rows,now);
  historical={...old,scope:publicScope(legacy),cutoff,recent:month===today.slice(0,7)?recentChanges(oldSamples.rows,today):null};
 }
 return {...makeCalendar(month,samples.rows,flows.rows,now),scope:publicScope(scope),scopes:list.map(publicScope),goal:goal.rows[0]||null,refreshStatus,recent:month===today.slice(0,7)?recentChanges(samples.rows,today):null,historical};
}
async function saveGoal(user,b){await ensure();const m=monthRange(b.month),s=await selected(user,b.scope),g=validateGoal(b);await db.query(`INSERT INTO cp_wallet_goals(user_id,scope_key,month,currency,target) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,scope_key,month) DO UPDATE SET currency=EXCLUDED.currency,target=EXCLUDED.target`,[user,s.key,m.start,g.currency,g.target]);return g;}
async function removeGoal(user,month,id){await ensure();const s=await selected(user,id);await db.query('DELETE FROM cp_wallet_goals WHERE user_id=$1 AND scope_key=$2 AND month=$3',[user,s.key,monthRange(month).start]);}
async function saveFlow(user,b){
 const day=String(b.day||''),value=b.netUsdt;
 if(!/^20\d\d-\d\d-\d\d$/.test(day)||day>=dayKey(Date.now())||typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1e9)throw safe('Informe uma movimentação líquida válida para um dia encerrado.');
 await ensure();const s=await selected(user,b.scope),d=await calendar(user,day.slice(0,7),b.scope),r=d.daily.find(x=>x.day===day);
 if(!r||r.change===null||!r.previousAt||new Date(r.previousAt).getTime()!==Date.parse(b.startAt)||new Date(r.observedAt).getTime()!==Date.parse(b.endAt))throw safe('Os registros de saldo mudaram ou estão incompletos. Consulte novamente.',409);
 await db.query(`INSERT INTO cp_wallet_flows(user_id,scope_key,day,start_at,end_at,net_usdt) VALUES($1,$2,$3,$4,$5,$6)
 ON CONFLICT(user_id,scope_key,day) DO UPDATE SET start_at=EXCLUDED.start_at,end_at=EXCLUDED.end_at,net_usdt=EXCLUDED.net_usdt`,[user,s.key,day,r.previousAt,r.observedAt,value]);
}
async function removeFlow(user,id,day){await ensure();const s=await selected(user,id);if(!/^20\d\d-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day)))throw safe('Dia inválido.');await db.query('DELETE FROM cp_wallet_flows WHERE user_id=$1 AND scope_key=$2 AND day=$3',[user,s.key,day]);}
const HOUR=3600000;
function snapshots(response,now=Date.now()){
 if(Number(response?.code)!==200||!Array.isArray(response.snapshotVos))throw safe('Histórico diário não retornado pela Binance.',503);
 return response.snapshotVos.filter(x=>String(x.type).toLowerCase()==='spot'&&Number.isSafeInteger(x.updateTime)&&x.updateTime<=now&&x.updateTime>=now-30*86400000&&finite(x.data?.totalAssetOfBtc)!==null&&finite(x.data.totalAssetOfBtc)>=0).map(x=>({time:x.updateTime,btc:finite(x.data.totalAssetOfBtc)})).sort((a,b)=>a.time-b.time);
}
function quoteAt(rows,time){
 if(!Array.isArray(rows))return null;
 const candidates=rows.filter(x=>Array.isArray(x)&&Number.isSafeInteger(x[6])&&x[6]<=time&&time-x[6]<=HOUR+1000&&finite(x[4])>0).sort((a,b)=>b[6]-a[6]);
 return candidates.length?finite(candidates[0][4]):null;
}
function historicalSamples(snap,btcRows,brlRows){
 const days=new Map();for(const s of snap){
  const btc=quoteAt(btcRows,s.time),fx=quoteAt(brlRows,s.time);if(btc===null&&s.btc!==0)continue;
  const total=s.btc===0?0:s.btc*btc;if(!Number.isFinite(total))continue;
  const day=dayKey(s.time);days.set(day,{day,time:new Date(s.time).toISOString(),usdt:total,brl:fx!==null?total*fx:null});
 }
 return [...days.values()];
}
async function publicHistory(symbol,start,end){
 const p=new URLSearchParams({symbol,interval:'1h',startTime:String(start),endTime:String(end),limit:'1000'});
 const r=await fetch('https://api.binance.com/api/v3/klines?'+p,{signal:AbortSignal.timeout(10000),redirect:'error'});
 if(!r.ok)throw safe('Cotação histórica indisponível.',503);const data=await r.json();if(!Array.isArray(data))throw safe('Cotação histórica inválida.',503);return data;
}
async function importBinance(user,id){
 await ensure();const s=await selected(user,id);
 if(!s.canImport||s.exchange!=='binance'||s.raw.length!==1)throw safe('Selecione o histórico Spot da conta Binance. A Binance não disponibiliza este histórico de todas as carteiras neste endpoint.');
 const a=s.raw[0],{decrypt}=require('./cryptoService'),{signedGet}=require('./binanceSignedRequest'),now=Date.now();
 const response=await signedGet('/sapi/v1/accountSnapshot',decrypt(a.api_key_encrypted),decrypt(a.api_secret_encrypted),{type:'SPOT',startTime:now-29*86400000,endTime:now,limit:30});
 const snap=snapshots(response,now);if(!snap.length)return {imported:0,available:0};
 const start=Math.floor(snap[0].time/HOUR)*HOUR-HOUR,end=snap.at(-1).time;
 const [btc,brl]=await Promise.all([publicHistory('BTCUSDT',start,end),publicHistory('USDTBRL',start,end).catch(()=>[])]);
 const rows=historicalSamples(snap,btc,brl);
 const r=await db.query(`INSERT INTO cp_portfolio_history(user_id,scope_key,day,observed_at,total_usdt,total_brl,source)
 SELECT $1,$2,x.day::date,x.time::timestamptz,x.usdt,x.brl,'binance_snapshot' FROM jsonb_to_recordset($3::jsonb) AS x(day text,time text,usdt numeric,brl numeric)
 ON CONFLICT(user_id,scope_key,day) DO NOTHING`,[user,s.key,JSON.stringify(rows)]);
 return {imported:r.rowCount,available:snap.length,valued:rows.length};
}
let timer,busy=false;
async function tick(){
 if(busy)return;busy=true;let q,locked=false;
 try{
  await ensure();await require('./exchangeAccounts').ensureSchema();await require('./trialRegistry').ensureTrialRegistry();
  const {accessStateSql}=require('./accessPolicy');
  q=await db.connect();locked=(await q.query("SELECT pg_try_advisory_lock(hashtext('cp-wallet-collection')) AS yes")).rows[0].yes;if(!locked)return;
  const due=(await q.query(`SELECT u.id FROM users u LEFT JOIN cp_wallet_collection w ON w.user_id=u.id
   WHERE (${accessStateSql('u')}) IN ('PLANO_ATIVO','TESTE_GRATIS') AND (w.attempted_at IS NULL OR w.attempted_at<NOW()-INTERVAL '30 minutes')
   AND (EXISTS(SELECT 1 FROM binance_accounts a WHERE a.user_id=u.id AND a.active) OR EXISTS(SELECT 1 FROM external_exchange_accounts a WHERE a.user_id=u.id AND a.active))
   ORDER BY w.attempted_at NULLS FIRST,u.id LIMIT 4`)).rows;
  for(const u of due)await q.query('INSERT INTO cp_wallet_collection(user_id,attempted_at) VALUES($1,NOW()) ON CONFLICT(user_id) DO UPDATE SET attempted_at=NOW()',[u.id]);
  await Promise.allSettled(due.map(u=>reader.portfolio(u.id)));
 }catch(_){console.warn('[WALLET CALENDAR] coleta temporariamente indisponível.');}finally{if(q){if(locked)await q.query("SELECT pg_advisory_unlock(hashtext('cp-wallet-collection'))").catch(()=>{});q.release();}busy=false;}
}
function run(){if(timer)return timer;timer=setInterval(tick,120000).unref();return timer;}
module.exports={ensure,scopes,calendar,saveGoal,removeGoal,saveFlow,removeFlow,importBinance,snapshots,quoteAt,historicalSamples,run};
