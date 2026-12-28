// Dedicated storage and order lifecycle for non-Binance Spot robots.
// Never retries a POST after an ambiguous outcome; reconciles by client ID.
const db=require('./db'), crypto=require('node:crypto');
const accountService=require('./exchangeAccounts'),{decrypt}=require('./cryptoService');
const {createSpot,decimal}=require('./externalSpot');
const {getUserAccess,canOperate}=require('./accessPolicy');
const {safe,validateConfig,intervals,liveAllowed,budget,settleBuy,settleSell}=require('./externalRobotPolicy');
const {strategies:S,ensureSchema:ensureNative}=require('./robotEngine');
const {getMarketIntelligence}=require('./marketIntelligence');
const notice=require('./notificationService');
const number=x=>Number(x)||0, id=()=>crypto.randomBytes(15).toString('hex');
const pending="('BUY_PENDING','OPEN','TP_PENDING','STOP_PENDING','REVIEW')";
let schema,timer,busy=false;
const scanning=new Set();
const logError=e=>console.warn('[EXTERNAL ROBOTS]',e.safe?e.message:'Falha interna; consulte os logs do servidor.');
function ensure(){
  if(!schema)schema=(async()=>{
    await accountService.ensureSchema();await ensureNative();
    await db.query(`
      ALTER TABLE external_exchange_accounts ADD COLUMN IF NOT EXISTS trade_uid TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS external_trade_uid ON external_exchange_accounts(exchange,trade_uid) WHERE trade_uid IS NOT NULL;
      CREATE TABLE IF NOT EXISTS external_robot_configs(
        user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,robot_id INTEGER NOT NULL,
        strategy TEXT NOT NULL,mode TEXT NOT NULL CHECK(mode IN ('paper','live')),capital NUMERIC NOT NULL,
        entry_percent NUMERIC NOT NULL,take_profit NUMERIC NOT NULL,stop_loss NUMERIC NOT NULL,
        max_operations INTEGER NOT NULL,max_coins INTEGER NOT NULL,interval TEXT NOT NULL,
        running BOOLEAN NOT NULL DEFAULT FALSE,next_scan_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        message TEXT NOT NULL DEFAULT 'Configurado',updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY(user_id,account_id,robot_id)
      );
      CREATE TABLE IF NOT EXISTS external_robot_positions(
        id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,robot_id INTEGER NOT NULL,
        mode TEXT NOT NULL,symbol TEXT NOT NULL,status TEXT NOT NULL,
        buy_client_id TEXT NOT NULL UNIQUE,exit_client_id TEXT UNIQUE,exit_type TEXT,
        stop_requested BOOLEAN NOT NULL DEFAULT FALSE,requested_value NUMERIC NOT NULL,
        tp_percent NUMERIC NOT NULL,sl_percent NUMERIC NOT NULL,
        quantity NUMERIC NOT NULL DEFAULT 0,remaining NUMERIC NOT NULL DEFAULT 0,
        buy_price NUMERIC NOT NULL DEFAULT 0,spent NUMERIC NOT NULL DEFAULT 0,proceeds NUMERIC NOT NULL DEFAULT 0,
        opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),closed_at TIMESTAMPTZ,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        message TEXT NOT NULL DEFAULT 'Aguardando confirmação'
      );
      CREATE UNIQUE INDEX IF NOT EXISTS external_robot_one_symbol ON external_robot_positions(user_id,account_id,symbol)
        WHERE status IN ('BUY_PENDING','OPEN','TP_PENDING','STOP_PENDING','REVIEW');
      CREATE INDEX IF NOT EXISTS external_robot_active ON external_robot_positions(user_id,account_id,robot_id,status);
    `);
  })().catch(e=>{schema=null;throw e;});
  return schema;
}
async function account(userId,accountId){
  const a=await accountService.get(userId,accountId);
  if(!a)throw safe('API não encontrada.');
  return a;
}
function spot(a){return createSpot(a.exchange,JSON.parse(decrypt(a.credentials_encrypted)));}
async function config(q,u,a,r){return (await q.query('SELECT * FROM external_robot_configs WHERE user_id=$1 AND account_id=$2 AND robot_id=$3',[u,a,r])).rows[0]||null;}
async function openPositions(q,u,a,r){return (await q.query(`SELECT * FROM external_robot_positions WHERE user_id=$1 AND account_id=$2 AND robot_id=$3 AND status IN ${pending} ORDER BY id`,[u,a,r])).rows;}
async function hasExposure(q,u,a){return (await q.query(`SELECT EXISTS(SELECT 1 FROM external_robot_positions WHERE user_id=$1 AND account_id=$2 AND status IN ${pending}) AS yes`,[u,a])).rows[0].yes;}
async function mutationGuard(q,u,a){
  const r=await q.query(`SELECT EXISTS(SELECT 1 FROM external_robot_configs WHERE user_id=$1 AND account_id=$2 AND running) OR EXISTS(SELECT 1 FROM external_robot_positions WHERE user_id=$1 AND account_id=$2 AND status IN ${pending}) AS busy`,[u,a]);
  if(r.rows[0].busy)throw safe('Pare os robôs e encerre/regularize as posições antes de desativar, trocar credenciais ou excluir esta API.');
}
async function locked(userId,accountId,fn,{tryOnly=false}={}){
  // Same lock is used for the runner, start/stop and credential mutations.
  const c=await db.connect(),k='external-spot:'+String(userId)+':'+String(accountId);
  let acquired=false;
  try{
    acquired=(await c.query('SELECT pg_try_advisory_lock(hashtext($1)) AS yes',[k])).rows[0].yes;
    if(!acquired){if(tryOnly)return;throw safe('Robô consultando a corretora; aguarde alguns segundos e tente novamente.');}
    return await fn(c);
  }finally{if(acquired)await c.query('SELECT pg_advisory_unlock(hashtext($1))',[k]).catch(()=>{});c.release();}
}
async function save(u,a,r,body){
  await ensure();const rules=await S.getUserPlanRules(u),v=validateConfig(body,rules,r);
  return locked(u,a,async q=>{
    const api=await account(u,a);if(!api.active)throw safe('API desativada.');
    const old=await config(q,u,a,r);
    if(old?.running||(await openPositions(q,u,a,r)).length)throw safe('Pare o robô e regularize as posições antes de alterar a configuração.');
    await q.query(`INSERT INTO external_robot_configs(user_id,account_id,robot_id,strategy,mode,capital,entry_percent,take_profit,stop_loss,max_operations,max_coins,interval)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(user_id,account_id,robot_id) DO UPDATE SET strategy=EXCLUDED.strategy,mode=EXCLUDED.mode,capital=EXCLUDED.capital,entry_percent=EXCLUDED.entry_percent,take_profit=EXCLUDED.take_profit,stop_loss=EXCLUDED.stop_loss,max_operations=EXCLUDED.max_operations,max_coins=EXCLUDED.max_coins,interval=EXCLUDED.interval,updated_at=NOW(),message='Configurado'`,
      [u,a,r,v.strategy,v.mode,v.capital,v.entryPercent,v.takeProfit,v.stopLoss,v.maxOperations,v.maxCoins,v.interval]);
    return status(u,a);
  });
}
async function start(u,a,r,accepted){
  await ensure();if(accepted!==true)throw safe('Confirme os riscos e a autorização para o modo selecionado.');
  if(!canOperate(await getUserAccess(u)))throw safe('Teste encerrado ou plano vencido.');
  return locked(u,a,async q=>{
    const api=await account(u,a),c=await config(q,u,a,r),rules=await S.getUserPlanRules(u);
    if(!api.active||!c||!rules)throw safe('Configure uma API ativa e um robô disponível no plano.');
    validateConfig({strategy:c.strategy,mode:c.mode,capital:c.capital,entryPercent:c.entry_percent,takeProfit:c.take_profit,stopLoss:c.stop_loss,maxOperations:c.max_operations,maxCoins:c.max_coins,interval:c.interval},rules,r);
    if(c.running)return status(u,a);
    if(c.mode==='live'){
      const uid=await spot(api).permissions(),hash=crypto.createHash('sha256').update(uid).digest('hex');
      try{await q.query('UPDATE external_exchange_accounts SET trade_uid=$3 WHERE user_id=$1 AND id=$2',[u,a,hash]);}
      catch(e){if(e.code==='23505')throw safe('Esta conta de negociação já está vinculada a uma API CriptoPro.');throw e;}
    }
    // Serialize external starts per user; include native robots in the quota.
    await q.query('BEGIN');
    try{
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))',['robot-start:'+u]);
      const count=(await q.query(`SELECT
        (SELECT COUNT(DISTINCT robot_id) FROM robot_configs WHERE user_id=$1 AND running)
        +(SELECT COUNT(*) FROM external_robot_configs WHERE user_id=$1 AND running) AS total`,[u])).rows[0].total;
      if(number(count)>=rules.maxRobots)throw safe('Limite de robôs ativos do seu plano atingido, incluindo Binance.');
      await q.query("UPDATE external_robot_configs SET running=TRUE,next_scan_at=NOW(),message='Aguardando análise',updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND robot_id=$3",[u,a,r]);
      await q.query('COMMIT');
    }catch(e){await q.query('ROLLBACK').catch(()=>{});throw e;}
    return status(u,a);
  });
}
async function stop(u,a,r){
  await ensure();await account(u,a);
  // Stop new entries immediately; pending orders and open positions are still reconciled.
  await db.query("UPDATE external_robot_configs SET running=FALSE,message='Parado para novas entradas; posições existentes continuam monitoradas',updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND robot_id=$3",[u,a,r]);
  return status(u,a);
}
async function manualReview(u,a,positionId,accepted){
  await ensure();await account(u,a);
  if(accepted!==true)throw safe('Confirme que verificou o saldo e todas as ordens na corretora.');
  return locked(u,a,async q=>{
    const p=(await q.query(`SELECT * FROM external_robot_positions WHERE id=$1 AND user_id=$2 AND account_id=$3 AND status IN ${pending}`,[positionId,u,a])).rows[0];
    if(!p)throw safe('Posição não encontrada ou já encerrada.');
    const c=await config(q,u,a,p.robot_id);if(c?.running)throw safe('Pare o robô antes de regularizar a posição.');
    // No order is sent or cancelled here. User explicitly attests exchange-side resolution.
    await patch(q,p,{status:'MANUAL',closed_at:new Date(),message:'Regularizado manualmente pelo titular; resultado não calculado.'});
    return status(u,a);
  });
}
async function status(u,a){
  await ensure();const api=await account(u,a),rules=await S.getUserPlanRules(u);
  const [c,p]=await Promise.all([
    db.query('SELECT * FROM external_robot_configs WHERE user_id=$1 AND account_id=$2 ORDER BY robot_id',[u,a]),
    db.query('SELECT id,robot_id,mode,symbol,status,quantity,remaining,buy_price,spent,proceeds,tp_percent,sl_percent,buy_client_id,exit_client_id,opened_at,closed_at,message FROM external_robot_positions WHERE user_id=$1 AND account_id=$2 ORDER BY id DESC LIMIT 100',[u,a])
  ]);
  return {exchange:api.exchange,active:api.active,liveAvailable:liveAllowed(),maxRobots:rules?.maxRobots||0,maxOperations:rules?.maxOperations||0,maxCoins:rules?.maxCoins||0,stopLoss:!!rules?.stopLoss,configs:c.rows,positions:p.rows};
}
async function message(q,c,m){await q.query('UPDATE external_robot_configs SET message=$4,updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND robot_id=$3',[c.user_id,c.account_id,c.robot_id,m]);}
async function patch(q,p,fields){
  // Only trusted internal column names, never request keys.
  const keys=Object.keys(fields);await q.query('UPDATE external_robot_positions SET '+keys.map((k,i)=>k+'=$'+(i+2)).join(',')+',updated_at=NOW() WHERE id=$1',[p.id,...keys.map(k=>fields[k])]);
  Object.assign(p,fields);
}
function notify(p,title,body,type){notice.notifyUser(p.user_id,type,title,body,{url:'/index.html',tag:'external-'+p.id+'-'+type}).catch(()=>{});}
async function market(q,client,c){
  const version=c.strategy,profile=S.strategyInfo(version);
  const intelligence=await getMarketIntelligence().catch(()=>null);
  if(!intelligence||intelligence.regime==='CRASH'||intelligence.allowNewEntries===false)return [];
  const m=await S.marketFilter(client);
  if(m.error)return [];
  if(profile.mode==='volume'){m.favoravel=true;m.score=Math.max(0,m.score);}
  m.intelligence=intelligence;
  if(!m.favoravel||m.score<profile.marketMinScore)return [];
  const info=await client.exchangeInfo();
  let pairs;
  if(profile.mode==='marketcap'){
    const response=await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false',{headers:{'User-Agent':'CriptoPro/1.0'},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw safe('Ranking de capitalização indisponível.');
    const coins=await response.json();if(!Array.isArray(coins))throw safe('Ranking de capitalização indisponível.');
    const available=new Set(info.symbols.map(x=>x.symbol));
    pairs=[...new Set(coins.map(x=>String(x.symbol||'').toUpperCase()+'USDT').filter(x=>available.has(x)))].slice(0,Number(c.max_coins)*2).map(symbol=>({symbol}));
  }
  else{
    const eligible=new Set(info.symbols.map(x=>x.symbol));
    pairs=(await client.dailyStats()).filter(x=>eligible.has(x.symbol)).sort((a,b)=>b.quoteVolume-a.quoteVolume).slice(0,Number(c.max_coins));
  }
  const cutoff=new Date();cutoff.setMonth(cutoff.getMonth()-3);
  const approved=[];
  let analyzed=0;
  for(const p of pairs){
    if(analyzed>=number(c.max_coins))break;
    const current=await config(q,c.user_id,c.account_id,c.robot_id);if(!current?.running)break;
    try{
      const base=p.symbol.slice(0,-4);if(S.isStable(base)||S.isLeveraged(base)||S.BLOCKED.has(base))continue;
      const hist=await client.candles({symbol:p.symbol,interval:'1d',limit:120});
      if(!(hist[0]?.openTime>0&&hist[0].openTime<cutoff.getTime()))continue;
      analyzed++;
      const setup=await S.analyze(client,p.symbol,m,c.interval,version);
      if(setup.valid)approved.push({...setup,symbol:p.symbol});
    }catch(_){/* invalid or unavailable market data: never enter */}
  }
  return approved.sort((a,b)=>b.score-a.score);
}
async function sendBuy(q,client,c,setup,slots){
  const existing=await openPositions(q,c.user_id,c.account_id,c.robot_id);
  if(existing.length>=c.max_operations||existing.some(p=>['BUY_PENDING','REVIEW'].includes(p.status)))return;
  if((await q.query(`SELECT 1 FROM external_robot_positions WHERE user_id=$1 AND account_id=$2 AND symbol=$3 AND status IN ${pending}`,[c.user_id,c.account_id,setup.symbol])).rowCount)return;
  const m=(await client.exchangeInfo()).symbols.find(x=>x.symbol===setup.symbol);if(!m)return;
  const exposure=existing.reduce((s,p)=>s+Math.max(number(p.spent),number(p.requested_value)),0);
  const free=c.mode==='paper'?Math.max(0,number(c.capital)-exposure):await client.free('USDT');
  const amount=decimal(budget(number(c.capital),exposure,free,number(c.entry_percent),slots),m.quoteStep);
  const price=number((await client.prices({symbol:setup.symbol}))[setup.symbol]);
  if(!(price>0&&Number(amount)>=Math.max(number(m.minCost),6)&&Number(amount)/price>=number(m.minQty)))return;
  if(number(m.maxQty)>0&&Number(amount)/price>number(m.maxQty))return;
  if(!canOperate(await getUserAccess(c.user_id))||!(await config(q,c.user_id,c.account_id,c.robot_id))?.running)return;
  if(c.mode==='live'&&!liveAllowed())return;
  if(c.mode==='live'){const denied=await require('./accountRisk').check(c.user_id,'external',c.account_id,Number(amount),{q});if(denied){await message(q,c,denied);return;}}
  const buyId=id(),tp=c.strategy==='rapido'?S.quickTakeProfit(setup):number(c.take_profit);
  const p=(await q.query(`INSERT INTO external_robot_positions(user_id,account_id,robot_id,mode,symbol,status,buy_client_id,requested_value,tp_percent,sl_percent)
    VALUES($1,$2,$3,$4,$5,'BUY_PENDING',$6,$7,$8,$9) RETURNING *`,[c.user_id,c.account_id,c.robot_id,c.mode,setup.symbol,buyId,amount,tp,c.stop_loss])).rows[0];
  // The insert committed before the network call. A lost response is never a reason to resubmit.
  if(c.mode==='paper'){
    const qty=number(decimal(Number(amount)/price,m.step)),cost=qty*price;
    if(!(qty>0)){await patch(q,p,{status:'REJECTED',message:'Simulação abaixo da quantidade mínima'});return;}
    await patch(q,p,{status:'OPEN',quantity:qty*.999,remaining:qty*.999,buy_price:price,spent:cost,message:'Compra simulada'});
  }else{
    if(!liveAllowed()||!canOperate(await getUserAccess(c.user_id))||!(await config(q,c.user_id,c.account_id,c.robot_id))?.running){await patch(q,p,{status:'REJECTED',closed_at:new Date(),message:'Entrada cancelada antes do envio'});return;}
    try{await client.order({symbol:p.symbol,side:'BUY',amount,id:buyId});}
    catch(e){await patch(q,p,{message:'Compra não confirmada; aguardando conciliação, sem reenviar'});}
  }
}
async function finish(q,p,reason){
  await patch(q,p,{status:'CLOSED',closed_at:new Date(),message:reason,exit_client_id:null});
  if(p.mode==='live')notify(p,'Venda Spot confirmada',p.symbol+' · '+reason+' · resultado registrado em USDT (taxas em outros ativos não incluídas).','sell');
}
async function sendExit(q,client,p,kind,price){
  const m=(await client.exchangeInfo()).symbols.find(x=>x.symbol===p.symbol);if(!m)throw safe('Par não disponível; posição precisa de revisão.');
  const free=await client.free(p.symbol.slice(0,-4));
  // Never sell other holdings: cap by this position and available Spot balance.
  const qty=decimal(Math.min(number(p.remaining),free),m.step);
  const limit=kind==='TP',target=decimal(number(p.buy_price)*(1+number(p.tp_percent)/100),m.tick);
  if(!(number(qty)>0&&number(qty)>=number(m.minQty)&&number(qty)*(limit?number(target):price)>=number(m.minCost))){
    await patch(q,p,{status:'REVIEW',message:'Saldo restante ou valor abaixo do mínimo; verifique na corretora.'});return;
  }
  const max=number(limit?m.maxLimit:m.maxQty);if(max>0&&number(qty)>max){await patch(q,p,{status:'REVIEW',message:'Quantidade excede o máximo da corretora.'});return;}
  const exit=id();await patch(q,p,{status:limit?'TP_PENDING':'STOP_PENDING',exit_type:kind,exit_client_id:exit,message:limit?'Ordem de Take Profit em conciliação':'Venda de Stop Loss em conciliação'});
  try{await client.order({symbol:p.symbol,side:'SELL',type:limit?'LIMIT':'MARKET',amount:qty,price:target,id:exit});}
  catch(_){await patch(q,p,{message:'Venda não confirmada; aguardando conciliação sem reenviar.'});}
}
async function reconcile(q,client,p){
  if(p.status==='REVIEW')return;
  if(p.status==='BUY_PENDING'){
    const o=await client.lookup(p.symbol,'BUY',p.buy_client_id),fill=settleBuy(o);if(!fill)return;
    if(fill.status==='REJECTED'){await patch(q,p,{status:'REJECTED',closed_at:new Date(),message:'Compra encerrada sem execução.'});return;}
    await patch(q,p,{status:'OPEN',quantity:fill.quantity,remaining:fill.quantity,buy_price:fill.price,spent:fill.spent,message:'Compra confirmada; preparando Take Profit'});
    notify(p,'Compra Spot confirmada',p.symbol+' · '+fill.quantity+' · '+fill.spent.toFixed(2)+' USDT','buy');
  }
  const price=number((await client.prices({symbol:p.symbol}))[p.symbol]);if(!(price>0))return;
  const stop=number(p.sl_percent)>0&&price<=number(p.buy_price)*(1-number(p.sl_percent)/100);
  if(p.mode==='paper'){
    if(stop||price>=number(p.buy_price)*(1+number(p.tp_percent)/100)){
      await patch(q,p,{remaining:0,proceeds:number(p.remaining)*price*.999});await finish(q,p,stop?'Stop Loss simulado':'Take Profit simulado');
    }
    return;
  }
  if(p.status==='TP_PENDING'||p.status==='STOP_PENDING'){
    const o=await client.lookup(p.symbol,'SELL',p.exit_client_id);if(!o)return;
    if(o.state==='open'){
      if(p.status==='TP_PENDING'&&(stop||p.stop_requested)){
        if(!p.stop_requested)await patch(q,p,{stop_requested:true,message:'Stop acionado; cancelando somente o Take Profit desta posição'});
        await client.cancel(p.symbol,p.exit_client_id);
      }else if(p.status==='TP_PENDING'&&p.message!=='Take Profit confirmado na corretora'){await patch(q,p,{message:'Take Profit confirmado na corretora'});}
      return;
    }
    const f=settleSell(o,p);if(!f)return;
    const kind=p.exit_type;
    await patch(q,p,{...f,status:'OPEN',exit_client_id:null,exit_type:null,message:'Venda conciliada'});
    if(f.remaining<=Math.max(1e-12,number(p.quantity)*1e-9)){await finish(q,p,kind==='TP'?'Take Profit executado':'Stop Loss executado');return;}
    // Residual below the market's tradeable increment is not a new sale.
    const m=(await client.exchangeInfo()).symbols.find(x=>x.symbol===p.symbol);
    if(o.qty>0&&m&&(f.remaining<number(m.step)||f.remaining<number(m.minQty)||f.remaining*price<number(m.minCost))){
      await finish(q,p,(kind==='TP'?'Take Profit':'Stop Loss')+' executado; resíduo abaixo do mínimo permanece na carteira.');return;
    }
    if(kind==='STOP'||p.stop_requested||stop){await patch(q,p,{stop_requested:true});await sendExit(q,client,p,'STOP',price);return;}
  }
  if(p.status==='OPEN'){
    if(stop||p.stop_requested){await patch(q,p,{stop_requested:true});await sendExit(q,client,p,'STOP',price);}
    else await sendExit(q,client,p,'TP',price);
  }
}
async function tickAccount(u,a){
  await locked(u,a,async q=>{
    const api=await account(u,a);if(!api.active)return;
    const client=spot(api);
    const configs=(await q.query('SELECT * FROM external_robot_configs WHERE user_id=$1 AND account_id=$2 ORDER BY robot_id',[u,a])).rows;
    for(const c of configs){
      try{
        let positions=await openPositions(q,u,a,c.robot_id);
        for(const p of positions){try{await reconcile(q,client,p);}catch(e){await patch(q,p,{message:e.safe?e.message:'Falha na conciliação; nenhuma ordem duplicada será enviada.'});}}
        if(!c.running)continue;
        if(!canOperate(await getUserAccess(u))){await q.query("UPDATE external_robot_configs SET running=false,message='Plano vencido: novas entradas bloqueadas' WHERE user_id=$1 AND account_id=$2 AND robot_id=$3",[u,a,c.robot_id]);continue;}
        const rules=await S.getUserPlanRules(u);
        if(!rules||c.robot_id>rules.maxRobots||number(c.max_operations)>rules.maxOperations||number(c.max_coins)>rules.maxCoins||S.strategyLevel(c.strategy)>rules.strategyLevel||(number(c.stop_loss)>0&&!rules.stopLoss)){await message(q,c,'Configuração excede o plano atual; entradas bloqueadas.');continue;}
        if(c.mode==='live'&&!liveAllowed()){await message(q,c,'Operação real não liberada; somente monitoramento das posições.');continue;}
        if(new Date(c.next_scan_at).getTime()>Date.now())continue;
        positions=await openPositions(q,u,a,c.robot_id);
        if(positions.length>=number(c.max_operations)||positions.some(p=>p.status==='REVIEW'||p.status==='BUY_PENDING'||p.status==='STOP_PENDING')){await message(q,c,'Aguardando posições abertas/conciliação.');continue;}
        const key=u+':'+a+':'+c.robot_id;
        if(scanning.has(key)||scanning.size>=2)continue;
        await q.query('UPDATE external_robot_configs SET next_scan_at=$4 WHERE user_id=$1 AND account_id=$2 AND robot_id=$3',[u,a,c.robot_id,new Date(Date.now()+intervals[c.interval])]);
        scanning.add(key);
        // Slow public-data analysis runs outside the position lock. Re-check all
        // permissions and state before actually placing an order.
        scanJob(u,a,c,api,positions.length).catch(logError).finally(()=>scanning.delete(key));
      }catch(e){await message(q,c,e.safe?e.message:'Falha de consulta; nenhuma entrada enviada.');}
    }
  },{tryOnly:true});
}
async function scanJob(u,a,c,api,openCount){
  const client=spot(api);
  const approved=await market(db,client,c);
  await locked(u,a,async q=>{
    const current=await config(q,u,a,c.robot_id),fresh=await account(u,a);
    if(!fresh.active||!current?.running||['mode','strategy','capital','entry_percent','take_profit','stop_loss','max_operations','max_coins','interval'].some(k=>String(current[k])!==String(c[k]))||!canOperate(await getUserAccess(u)))return;
    const rules=await S.getUserPlanRules(u);
    if(!rules||current.robot_id>rules.maxRobots||number(current.max_operations)>rules.maxOperations||number(current.max_coins)>rules.maxCoins||S.strategyLevel(current.strategy)>rules.strategyLevel||(number(current.stop_loss)>0&&!rules.stopLoss))return;
    const newClient=spot(fresh);
    if(current.mode==='live'){if(!liveAllowed())return;await newClient.permissions();}
    const currentPositions=await openPositions(q,u,a,current.robot_id);
    const slots=Math.max(0,Math.min(number(current.max_operations)-currentPositions.length,current.strategy==='rapido'?S.quickOperationLimit(approved,number(current.max_operations),number(current.capital)):number(current.max_operations)));
    await message(q,current,approved.length+' oportunidades aprovadas; '+slots+' vagas de operação.');
    for(const setup of approved.slice(0,slots)){await sendBuy(q,newClient,current,setup,slots);}
  },{tryOnly:true});
}
async function tick(){
  if(busy)return;busy=true;
  try{
    await ensure();
    const {rows}=await db.query(`SELECT DISTINCT user_id,account_id FROM external_robot_configs WHERE running
      UNION SELECT DISTINCT user_id,account_id FROM external_robot_positions WHERE status IN ${pending}`);
    // Bounded concurrency; a slow exchange does not block every other user.
    for(let i=0;i<rows.length;i+=2)await Promise.all(rows.slice(i,i+2).map(x=>tickAccount(x.user_id,x.account_id).catch(logError)));
  }catch(e){logError(e);}finally{busy=false;}
}
function run(){if(timer)return;timer=setInterval(tick,15000);timer.unref?.();tick();}
module.exports={ensure,save,start,stop,status,run,locked,mutationGuard,hasExposure,manualReview};
