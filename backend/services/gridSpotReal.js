'use strict';
// Buy-first arithmetic LIMIT grid. Every submitted order is journaled before network I/O.
// No initial market purchase or synthetic fills. Optional, explicitly confirmed market exit.
const crypto=require('node:crypto'),db=require('./db'),grid=require('./gridSpot');
const {decrypt}=require('./cryptoService'),Binance=require('binance-api-node').default;
const {signedGet}=require('./binanceSignedRequest');
const {canOperate,getUserAccess}=require('./accessPolicy');
const {validateBuy}=require('./spotMarketOrders');
const {createMarketData,safe,validSymbol}=require('./spotMarketData'),market=createMarketData();
const portfolio=require('./gridPortfolio'),{ACTIVE,MAX_ACTIVE}=portfolio;
const listingRules=require('./listingRules'),listingMarket=require('./listingMarket');
const lab=require('./pepeLabRules'),adaptive=require('./pepeAdaptive'),range=require('./pepeRange');
const enabled=()=>process.env.GRID_SPOT_REAL_ENABLED==='true';
// An explicit server setting is authoritative. With no setting, only the configured
// administrator may opt in an account they own; never enable all users implicitly.
function canSelfEnable(userId,env=process.env){
  const admin=String(env.ADMIN_USER_ID||'').trim(),setting=String(env.GRID_SPOT_REAL_ENABLED||'').trim();
  return setting===''&&!!admin&&String(userId)===admin;
}
async function enabledForAccount(userId,accountId,a,q=db){
  if(enabled())return true;
  if(!canSelfEnable(userId))return false;
  await ensure();
  const grant=(await q.query('SELECT fingerprint FROM grid_spot_real_access WHERE user_id=$1 AND account_id=$2',[userId,accountId])).rows[0];
  return !!grant&&grant.fingerprint===a.fingerprint;
}
let schema,working=false;
function ensure(){
  if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS grid_spot_real_sessions(
    id UUID PRIMARY KEY,user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,
    state JSONB NOT NULL,status TEXT NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS grid_spot_real_active_pair ON grid_spot_real_sessions(user_id,account_id,(state->'config'->>'symbol'))
    WHERE status IN ('RUNNING','STOPPING','REVIEW');
  DROP INDEX IF EXISTS grid_spot_real_active;
  CREATE INDEX IF NOT EXISTS grid_spot_real_account ON grid_spot_real_sessions(user_id,account_id,status);
  CREATE TABLE IF NOT EXISTS grid_spot_real_access(
    user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,fingerprint TEXT NOT NULL,
    enabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_id,account_id)
  );`).catch(e=>{schema=null;throw e;});
  return schema;
}
async function hasActive(userId,accountId,q=db){
  await ensure();return (await q.query("SELECT 1 FROM grid_spot_real_sessions WHERE user_id=$1 AND account_id=$2 AND status=ANY($3::text[]) LIMIT 1",[userId,accountId,ACTIVE])).rowCount>0;
}
async function locked(userId,fn){
  const conn=await db.connect(),key='robot-start:'+userId;let acquired=false;
  try{acquired=(await conn.query('SELECT pg_try_advisory_lock(hashtext($1)) AS yes',[key])).rows[0].yes;
    if(!acquired)throw safe('Conta ocupada. Aguarde e tente novamente.',409);return await fn(conn);}
  finally{if(acquired)await conn.query('SELECT pg_advisory_unlock(hashtext($1))',[key]).catch(()=>{});conn.release();}
}
async function account(q,userId,id){
  const a=(await q.query('SELECT id,name,active,api_key_encrypted,api_secret_encrypted FROM binance_accounts WHERE user_id=$1 AND id=$2',[userId,id])).rows[0];
  if(!a?.active)throw safe('Conta Binance ativa não encontrada.',404);
  const apiKey=decrypt(a.api_key_encrypted),apiSecret=decrypt(a.api_secret_encrypted);
  return {name:a.name,fingerprint:crypto.createHash('sha256').update(apiKey+'\0'+apiSecret).digest('hex'),client:Binance({apiKey,apiSecret,recvWindow:10000}),permissions:()=>signedGet('/sapi/v1/account/apiRestrictions',apiKey,apiSecret,{})};
}
const n=x=>Number(x);
const dec=x=>{const z=String(x);if(!/^\d+(?:\.\d{1,18})?$/.test(z))throw safe('Precisão do par indisponível.');const [a,b='']=z.split('.');return BigInt(a)*10n**18n+BigInt(b.padEnd(18,'0'));};
const text=x=>{let f=(x%10n**18n).toString().padStart(18,'0').replace(/0+$/,'');return String(x/10n**18n)+(f?'.'+f:'');};
const floor=(v,step)=>{if(!Number.isFinite(v)||v<=0)throw safe('Quantidade ou preço não negociável.');const x=dec(v.toFixed(18)),d=dec(step);if(d<=0n)throw safe('Incremento inválido.');return text(x-x%d);};
function idString(v){if(typeof v==='number'&&!Number.isSafeInteger(v))throw safe('Identificador de ordem não verificável.');const s=String(v);if(!/^\d{1,20}$/.test(s))throw safe('Identificador de ordem ausente.');return s;}
function realConfig(body){
  if(body.mode!=='real'||body.confirmation!=='INICIAR GRID REAL'||!/^\d{1,10}$/.test(String(body.accountId||'')))throw safe('Confirme a negociação real e a conta Binance.');
  if([body.stopPrice,body.targetPrice,body.trail].some(x=>n(x||0)!==0))throw safe('No modo real, use apenas proteção percentual do patrimônio.');
  if((n(body.stop||0)!==0||n(body.target||0)!==0)&&body.protectionConfirmation!=='AUTORIZAR VENDA AUTOMATICA DO GRID')throw safe('Confirme a venda automática da moeda adquirida pelo grid.');
  const c=grid.config({...body,mode:'paper'});
  if(c.grids>20)throw safe('Grid real: use até 20 níveis nesta versão.');
  return {...c,mode:'real',accountId:String(body.accountId)};
}
function plan(c,p,price,time){
  if(!p.limit||p.quote!=='USDT')throw safe('O par não aceita ordens limite com USDT.');
  if(protectedGrid(c)&&!p.marketSell)throw safe('O par não permite saída automática a mercado.');
  const base=grid.init({...c,mode:'paper'},price,time);
  const split=c.lab?lab.budgets(c,base.slots,price):null;
  const slots=base.slots.map((s,i)=>{
    const budget=split?split.budgets[i]:c.capital/c.grids*.98; // reserve 2% of total
    const low=floor(s.low,p.tick),high=floor(s.high,p.tick);
    if(n(high)<=n(low)||n(high)/n(low)<=((1+c.fee)/(1-c.fee)))throw safe('Grades muito próximas após aplicar o incremento de preço.');
    const quantity=floor(budget/n(low)/(1+Math.max(c.fee,.01)),p.step);
    validateBuy(p,{type:'LIMIT',quantity,price:low},String(c.capital),floor(price,p.tick));
    if(n(floor(n(quantity)*.98,p.step))*n(high)<n(p.minCost||0))throw safe('Capital por grid insuficiente após descontos de taxas e arredondamento.');
    return {index:i,...(split?{tranche:split.groups[i],originalSellPrice:high}:{}),low:n(low),high:n(high),buyPrice:low,sellPrice:high,budget,cash:budget,qty:0,cost:0,phase:'WAIT_BUY',order:null};
  });
  return {config:c,status:'RUNNING',startedAt:time,lastTime:time,startPrice:price,lower:base.lower,upper:base.upper,price,
    slots,...(split?{lab:{trigger:split.trigger,released:false,day:require('./walletCalendarRules').dayKey(time),dayStart:c.capital,dayStartedAt:time,dayReturn:0,lotStep:p.step,tick:p.tick,minCost:p.minCost,rangeFilters:range.filters(p),actions:[],buyBlocked:'Aguardando análise',study:null}}:{}),events:[],points:[],buys:0,sells:0,tradeCount:0,cycles:0,completedGridCycles:0,realized:0,gridProfit:0,
    fees:0,otherFees:{},...(split?{realizedBreakdown:{gain:0,loss:0},dustCost:0}:{}),cash:c.capital,base:0,equity:c.capital,roi:0,pnl:0,peak:c.capital,drawdown:0,reserve:c.capital-slots.reduce((n,x)=>n+x.budget,0),dust:0};
}
const protectedGrid=c=>c.stop>0||c.target>0||c.lab?.settings?.target>0||!!c.listing;
function mark(s,price,time){
  s.price=price;s.lastTime=time;
  s.cash=s.reserve+s.slots.reduce((a,x)=>a+x.cash,0)+(s.exit?.cash||0);s.base=s.dust+s.slots.reduce((a,x)=>a+x.qty,0)+(s.exit?.qty||0);
  s.equity=s.cash+s.base*price*(protectedGrid(s.config)?1-Math.max(s.config.fee,.001):1)-(s.otherFeeValue||0);s.pnl=s.equity-s.config.capital;s.roi=100*s.pnl/s.config.capital;
  s.peak=Math.max(s.peak,s.equity);s.drawdown=Math.max(s.drawdown,100*(s.peak-s.equity)/s.peak);
  s.points.push({time,price,equity:s.equity});if(s.points.length>180)s.points.shift();
}
function summarizeTrades(order,trades,base){
  const id=idString(order.orderId),match=trades.filter(t=>idString(t.orderId)===id);
  let qty=0n,quote=0n,baseFee=0n,quoteFee=0n;const other={};
  for(const t of match){
    if(t.isBuyer!== (order.side==='BUY'))throw safe('Execução com lado divergente.');
    qty+=dec(t.qty);quote+=dec(t.quoteQty);const fee=dec(t.commission);
    if(t.commissionAsset===base)baseFee+=fee;else if(t.commissionAsset==='USDT')quoteFee+=fee;
    else{if(!/^[\p{L}\p{N}]{1,30}$/u.test(t.commissionAsset))throw safe('Taxa sem ativo identificável.');other[t.commissionAsset]=(other[t.commissionAsset]||0)+n(text(fee));}
  }
  if(qty!==dec(order.executedQty)||quote!==dec(order.cummulativeQuoteQty))throw safe('Histórico de execuções incompleto; nenhuma nova ordem será enviada.');
  return {qty:n(text(qty)),quote:n(text(quote)),baseFee:n(text(baseFee)),quoteFee:n(text(quoteFee)),other};
}
function settle(s,slot,order,trades,reason='GRID'){
  const real=slot.order,side=real.side,base=s.config.symbol.slice(0,-4),f=summarizeTrades(order,trades,base);
  if(f.qty>0){
    if(side==='BUY'&&(f.qty<=f.baseFee||f.quote+f.quoteFee>slot.cash+1e-7))throw safe('Execução acima do capital do grid.');
    if(side==='SELL'&&f.qty+f.baseFee>slot.qty+1e-10)throw safe('Execução acima da moeda adquirida pelo grid.');
    for(const [asset,fee] of Object.entries(f.other))s.otherFees[asset]=(s.otherFees[asset]||0)+fee;
    s.fees+=f.quoteFee+f.baseFee*(f.quote/f.qty);
    let profit=null;
    if(side==='BUY'){
      const cost=f.quote+f.quoteFee,received=f.qty-f.baseFee;
      if(received<=0||cost>slot.cash+1e-7)throw safe('Execução acima do capital do grid.');
      slot.cash-=cost;slot.cost=cost;slot.qty=received;s.buys++;
    }else{
      const sold=f.qty+f.baseFee;
      if(sold>slot.qty+1e-10)throw safe('Execução acima da moeda adquirida pelo grid.');
      const basis=slot.cost*Math.min(1,sold/slot.qty);
      profit=f.quote-f.quoteFee-basis;slot.cash+=f.quote-f.quoteFee;
      slot.qty=Math.max(0,slot.qty-sold);slot.cost-=basis;s.sells++;s.realized+=profit;
      if(s.realizedBreakdown){if(profit>=0)s.realizedBreakdown.gain+=profit;else s.realizedBreakdown.loss+=profit;}
      if(order.status==='FILLED'&&reason==='GRID'){s.cycles++;s.completedGridCycles++;s.gridProfit+=profit;}
    }
    s.events.push({side,reason,price:f.quote/f.qty,qty:f.qty,fee:f.quoteFee+f.baseFee*(f.quote/f.qty),otherFees:f.other,profit,time:Date.now(),orderId:idString(order.orderId)});
    s.tradeCount++;if(s.events.length>150)s.events.shift();
  }
  slot.lastOrder={id:idString(order.orderId),side,status:order.status,filled:f.qty};slot.order=null;
  if(side==='SELL'&&order.status==='FILLED'&&['GRID','ADAPTIVE_EXIT'].includes(reason)){s.dust+=slot.qty;if(s.dustCost!==undefined)s.dustCost+=slot.cost;slot.qty=0;slot.cost=0;if(slot.originalSellPrice)slot.sellPrice=slot.originalSellPrice;slot.lastRepriceAt=null;}
  slot.phase=slot.qty>0?'WAIT_SELL':'WAIT_BUY';
}
const terminal=new Set(['FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED']);
function verified(order,slot,symbol){
  if(!order||order.symbol!==symbol||order.side!==slot.order.side||
      (slot.order.id?String(order.orderId)!==slot.order.id:String(order.clientOrderId)!==slot.order.clientId))throw safe('Ordem não conciliada.');
  if(order.origQty!==undefined&&dec(order.origQty)!==dec(slot.order.quantity)||!['MARKET','STOP_LOSS'].includes(slot.order.type)&&order.price!==undefined&&dec(order.price)!==dec(slot.order.price)||slot.order.type==='STOP_LOSS'&&order.stopPrice!==undefined&&dec(order.stopPrice)!==dec(slot.order.stopPrice))throw safe('Parâmetros da ordem divergentes.');
  return idString(order.orderId);
}
async function write(q,row,s){await q.query('UPDATE grid_spot_real_sessions SET state=$2,status=$3,updated_at=NOW() WHERE id=$1',[row.id,JSON.stringify(s),s.status]);}
function view(row){const {fingerprint,walletUid,...s}=row.state;return {id:row.id,...s};}
async function list(userId,{listing=false}={}){
  await ensure();return (await db.query("SELECT id,state FROM grid_spot_real_sessions WHERE user_id=$1 AND (state->'config' ? 'listing')=$3 ORDER BY (status=ANY($2::text[])) DESC,created_at DESC LIMIT 20",[userId,ACTIVE,listing])).rows.map(view);
}
// A historical OPEN position is not an active engine. Do not change those
// records or their orders: the buy-first grid uses only its own confirmed fills.
async function robotUsage(q,userId,accountId,isRunning=(u,a)=>require('./robotEngine').hasRunningAccount(u,a)){
  const {rows}=await q.query(`SELECT
    ARRAY(SELECT robot_id FROM robot_configs WHERE user_id=$1 AND account_id=$2 AND running=true ORDER BY robot_id) AS running_ids,
    (SELECT COUNT(*)::int FROM robot_operations WHERE user_id=$1 AND account_id=$2 AND UPPER(status)='OPEN') AS open_positions`,[userId,accountId]);
  const r=rows[0];
  if(!Array.isArray(r?.running_ids)||!Number.isInteger(Number(r.open_positions))||Number(r.open_positions)<0)throw safe('Não foi possível verificar os robôs desta conta.',503);
  return {activeRobotIds:r.running_ids.map(String),engineRunning:!!isRunning(userId,accountId),openPositions:Number(r.open_positions)};
}
function assertRobotIdle(usage){
  if(usage.activeRobotIds.length)throw safe('Robô(s) '+usage.activeRobotIds.map(id=>'#'+id).join(', ')+' ainda ligado(s) nesta API. Desligue em Meus robôs e atualize a situação.',409);
  if(usage.engineRunning)throw safe('O motor de um robô desta API ainda está encerrando. Aguarde alguns segundos e atualize a situação.',409);
}
async function assertNoConflictingOrders(orders,p,marketData=market){
  if(!Array.isArray(orders))throw safe('Não foi possível confirmar as ordens abertas na Binance.',503);
  const symbols=[...new Set(orders.map(o=>o?.symbol))];
  if(symbols.some(s=>!validSymbol(s)))throw safe('A Binance retornou uma ordem sem par identificável. Confira as ordens antes de iniciar.',409);
  const conflicts=[];
  for(const symbol of symbols){
    if(symbol===p.id){conflicts.push(symbol);continue;}
    // Query exchange metadata instead of guessing quote/base from symbol text.
    let other;try{other=await marketData.market('binance',symbol);}catch(_){throw safe('Não foi possível identificar os ativos da ordem '+symbol+'. Confira a Binance antes de iniciar.',409);}
    if(!other?.base||!other?.quote)throw safe('Não foi possível identificar os ativos da ordem '+symbol+'.',409);
    if(other.base===p.base||other.quote===p.base)conflicts.push(symbol);
  }
  if(conflicts.length)throw safe('Ordens abertas na Binance utilizam '+p.base+' ('+conflicts.slice(0,5).join(', ')+(conflicts.length>5?'…':'')+'). Escolha outro par ou confira essas ordens antes de iniciar. Nenhuma ordem foi cancelada.',409);
  // Other assets are independent; any USDT already reserved is excluded from free balance.
  return {unrelatedOrders:orders.length};
}
async function accountStatus(userId,accountId){
  await ensure();const a=await account(db,userId,accountId);const [info,permissions,rows]=await Promise.all([a.client.accountInfo(),a.permissions().catch(()=>null),portfolio.activeRows(db,userId)]);const orders=await a.client.openOrders();
  if(!Array.isArray(info.balances))throw safe('Saldo Spot não pôde ser confirmado.',502);
  const free=String(info.balances.find(b=>b.asset==='USDT')?.free??'0');dec(free);
  const [allowed,usage]=await Promise.all([enabledForAccount(userId,accountId,a),robotUsage(db,userId,accountId)]);
  const alloc=portfolio.allocation(rows,accountId,a.fingerprint,info.uid,free,orders);
  return {name:a.name,free,available:String(alloc.available),reserved:alloc.reserved,activeGrids:alloc.peers.length,activeSymbols:alloc.peers.map(r=>r.state.config.symbol),totalActive:rows.length,maxActive:MAX_ACTIVE,robotState:usage,canTrade:info.canTrade===true&&permissions?.enableSpotAndMarginTrading===true,permissionsKnown:permissions!==null,enabled:allowed,canEnableReal:!allowed&&canSelfEnable(userId),updatedAt:Date.now()};
}
async function enableAccount(userId,body,{getAccount=account,runLocked=locked,ensureSchema=ensure}={}){
  if(!canSelfEnable(userId))throw safe('Liberação restrita ao administrador e à configuração do servidor.',403);
  const accountId=String(body.accountId||'');
  if(!/^\d{1,10}$/.test(accountId)||body.confirmation!=='LIBERAR GRID REAL')throw safe('Confirme a liberação para a conta Binance selecionada.');
  await ensureSchema();
  return runLocked(userId,async q=>{
    const a=await getAccount(q,userId,accountId);
    // Read-only preflight: no orders, no wallet movement, no credential exposure.
    const [info,permissions]=await Promise.all([a.client.accountInfo(),a.permissions()]);
    if(info.canTrade!==true||permissions?.enableSpotAndMarginTrading!==true)throw safe('A API precisa ter permissão de negociação Spot.');
    if(!Array.isArray(info.balances))throw safe('Saldo Spot não pôde ser confirmado.',502);
    const free=String(info.balances.find(b=>b.asset==='USDT')?.free??'0');dec(free);
    await q.query('INSERT INTO grid_spot_real_access(user_id,account_id,fingerprint) VALUES($1,$2,$3) ON CONFLICT(user_id,account_id) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,enabled_at=NOW()',[userId,accountId,a.fingerprint]);
    return {name:a.name,enabled:true,canEnableReal:false,canTrade:true,permissionsKnown:true,free,updatedAt:Date.now()};
  });
}
async function start(userId,body,{ensureSchema=ensure,getAccess=getUserAccess,runLocked=locked,readUsage=robotUsage,getAccount=account,marketData=market,checkEnabled=enabledForAccount,labConfig=null,readActive=portfolio.activeRows}={}){
  if(!enabled()&&!canSelfEnable(userId))throw safe('Grid real ainda não liberado no servidor. Solicite ativação após teste.',403);
  await ensureSchema();const c=realConfig(body);
  if(labConfig){if(!lab.canReal(userId)||c.symbol!==(labConfig.settings?.symbol||lab.SYMBOL)||!labConfig.settings)throw safe('Laboratório privado não autorizado.',403);c.lab=labConfig;}
  if(!canOperate(await getAccess(userId)))throw safe('Plano ativo ou teste válido necessário.',403);
  return runLocked(userId,async q=>{
    const rows=await readActive(q,userId);
    const usage=await readUsage(q,userId,c.accountId);
    assertRobotIdle(usage);
    const a=await getAccount(q,userId,c.accountId);
    if(!await checkEnabled(userId,c.accountId,a,q))throw safe('Libere o modo real para esta conta Binance antes de iniciar.',403);
    const [info,p,t,permissions]=await Promise.all([a.client.accountInfo(),marketData.market('binance',c.symbol),marketData.ticker('binance',c.symbol,{fresh:true}),a.permissions()]);
    const orders=await a.client.openOrders();
    if(info.canTrade!==true||permissions.enableSpotAndMarginTrading!==true||n(info.balances.find(b=>b.asset==='USDT')?.free||0)<c.capital)throw safe('Saldo USDT livre insuficiente ou API sem permissão Spot.');
    if(c.lab&&(permissions.enableWithdrawals===true||permissions.enableInternalTransfer===true||permissions.permitsUniversalTransfer===true))throw safe('Use API dedicada à negociação Spot, sem saque ou transferência.');
    const alloc=portfolio.allocation(rows,c.accountId,a.fingerprint,info.uid,info.balances.find(b=>b.asset==='USDT')?.free||'0',orders);
    portfolio.assertStart(rows,alloc,c.symbol,c.capital);
    await assertNoConflictingOrders(orders,p,marketData);
    const s=plan(c,p,n(t.last),Date.now()),id=crypto.randomUUID();s.accountName=a.name;s.fingerprint=a.fingerprint;if(info.uid!=null)s.walletUid=String(info.uid);mark(s,n(t.last),Date.now());
    await q.query('INSERT INTO grid_spot_real_sessions(id,user_id,account_id,state,status) VALUES($1,$2,$3,$4,$5)',[id,userId,c.accountId,JSON.stringify(s),s.status]);
    return view({id,state:s});
  });
}
// Register a single automatic listing monitor using the same account lock and
// capital reservation as real grids. Registration never sends an exchange order.
async function startListing(userId,raw){
  if(!lab.canReal(userId)||process.env.ADMIN_LISTING_REAL_ENABLED==='false'||raw.confirmation!=='ATIVAR LISTAGENS REAL')throw safe('Confirme a autorização real do robô de listagens.',403);
  if(!enabled()&&!canSelfEnable(userId))throw safe('Negociação real ainda não liberada.',403);
  const accountId=String(raw.accountId||'');
  if(!/^\d{1,10}$/.test(accountId))throw safe('Selecione a conta Binance.');
  const c=listingRules.config(raw,await listingMarket.fx(),'real');
  c.accountId=accountId;
  if(!canOperate(await getUserAccess(userId)))throw safe('Plano ativo ou teste válido necessário.',403);
  await ensure();
  return locked(userId,async q=>{
    const rows=await portfolio.activeRows(q,userId);
    assertRobotIdle(await robotUsage(q,userId,accountId));
    const a=await account(q,userId,accountId);
    if(!await enabledForAccount(userId,accountId,a,q))throw safe('Autorize a negociação real nesta conta Binance.',403);
    const [info,permissions,orders]=await Promise.all([a.client.accountInfo(),a.permissions(),a.client.openOrders()]);
    if(info.canTrade!==true||permissions.enableSpotAndMarginTrading!==true||permissions.enableWithdrawals===true||permissions.enableInternalTransfer===true||permissions.permitsUniversalTransfer===true)throw safe('Use API Spot dedicada, sem permissões de saque ou transferência.');
    const alloc=portfolio.allocation(rows,accountId,a.fingerprint,info.uid,info.balances.find(b=>b.asset==='USDT')?.free||'0',orders);
    portfolio.assertStart(rows,alloc,listingRules.AUTO,c.capital);
    if(alloc.peers.some(r=>r.state.config.listing))throw safe('Já existe um monitor de listagens nesta conta.',409);
    const s=listingRules.create(c,Date.now()),id=crypto.randomUUID();
    s.accountName=a.name;s.fingerprint=a.fingerprint;if(info.uid!=null)s.walletUid=String(info.uid);
    await q.query('INSERT INTO grid_spot_real_sessions(id,user_id,account_id,state,status) VALUES($1,$2,$3,$4,$5)',[id,userId,accountId,JSON.stringify(s),s.status]);
    return view({id,state:s});
  });
}

async function stop(userId,id,confirmation,{listing=false}={}){
  if(confirmation!=='ENCERRAR GRID REAL')throw safe('Confirme o cancelamento das ordens do grid.');
  await ensure();return locked(userId,async q=>{
    const row=(await q.query('SELECT * FROM grid_spot_real_sessions WHERE id=$1 AND user_id=$2',[id,userId])).rows[0];
    if(!row||!!row.state.config.listing!==listing)throw safe('Estratégia não encontrada.',404);
    const s=row.state;if(ACTIVE.includes(s.status)){s.status='STOPPING';s.manualStop=true;s.note='Cancelamento solicitado. Aguarde confirmação da Binance.';await write(q,row,s);}
    return view(row);
  });
}
// Snapshot confirmed partial fills without mutating the durable per-order ledger.
async function riskMark(s,price,time,partials,marketData){
  const shadow=structuredClone(s);
  for(const {index,order,trades} of partials)settle(shadow,shadow.slots[index],order,trades);
  let value=0;
  if(protectedGrid(s.config))for(const [asset,fee] of Object.entries(shadow.otherFees)){
    const t=await marketData.ticker('binance',asset+'USDT',{fresh:true}),rate=n(t.last);
    if(!Number.isFinite(rate)||rate<=0)throw safe('Taxas em outro ativo não puderam ser avaliadas. Confira a Binance.');
    value+=fee*rate;
  }
  shadow.otherFeeValue=value;mark(shadow,price,time);
  for(const k of ['price','lastTime','cash','base','equity','pnl','roi','peak','drawdown','points','otherFeeValue'])s[k]=shadow[k];
}
function riskReason(s){
  if(s.config.stop>0&&s.roi<=-s.config.stop)return 'STOP_LOSS';
  if(s.config.target>0&&s.roi>=s.config.target)return 'TAKE_PROFIT';
  return null;
}
function exitQuantity(p,owned,price){
  if(!p.marketSell)throw safe('Venda a mercado indisponível. Confira o saldo do grid na Binance.');
  // Respect both LOT_SIZE and MARKET_LOT_SIZE, including non-multiple increments.
  const a=dec(p.step),b=dec(p.marketStep||'0');
  const gcd=(x,y)=>y===0n?x:gcd(y,x%y);
  const step=b>0n?a/gcd(a,b)*b:a;
  if(step<=0n)throw safe('Incremento de venda indisponível.');
  const max=Math.min(...[p.maxQty,p.marketMaxQty].map(n).filter(x=>x>0),p.maxMarketCost>0?n(p.maxMarketCost)/price:Infinity);
  const amount=Math.min(owned*.99,max); // retain fee buffer, never sell other wallet holdings
  if(amount<=0)return '0';
  const qty=floor(amount,text(step)),v=n(qty);
  if(v<Math.max(n(p.minQty||0),n(p.marketMinQty||0))||v*price<n(p.minMarketCost||p.minCost||0))return '0';
  return qty;
}
async function protectExit(q,row,s,a,marketData,persist){
  const symbol=s.config.symbol;
  if(!s.exit){
    s.exit={qty:s.dust+s.slots.reduce((v,x)=>v+x.qty,0),cost:(s.dustCost||0)+s.slots.reduce((v,x)=>v+x.cost,0),cash:0,order:null,attempts:0};
    s.dust=0;if(s.dustCost!==undefined)s.dustCost=0;for(const slot of s.slots){slot.qty=0;slot.cost=0;slot.phase='WAIT_BUY';}
    await persist(q,row,s);
  }
  const exit=s.exit;
  if(exit.order){
    const order=await a.client.getOrder({symbol,...(exit.order.id?{orderId:exit.order.id}:{origClientOrderId:exit.order.clientId})});
    exit.order.id=verified(order,exit,symbol);exit.order.status=order.status;exit.order.filled=order.executedQty;
    await persist(q,row,s);
    if(!terminal.has(order.status))return;
    const trades=n(order.executedQty)>0?await a.client.myTrades({symbol,orderId:exit.order.id,limit:1000}):[];
    settle(s,exit,order,trades,s.exitReason);
    await persist(q,row,s);
    if(order.status!=='FILLED')throw safe('Saída automática não executada integralmente. Confira o saldo restante na Binance.');
  }
  // Manual stop after a failed exit only reconciles; never sends another sale.
  if(s.manualStop){s.status='STOPPED';s.endedAt=Date.now();mark(s,s.price,Date.now());s.note='Encerrado manualmente; eventual saldo remanescente permanece na Spot.';await persist(q,row,s);return;}
  const [p,t,info]=await Promise.all([marketData.market('binance',symbol),marketData.ticker('binance',symbol,{fresh:true}),a.client.accountInfo()]);
  const price=n(t.last);if(!Number.isFinite(price)||price<=0||info.canTrade!==true)throw safe('Cotação ou permissão Spot indisponível.');
  await riskMark(s,price,Date.now(),[],marketData);
  const qty=exitQuantity(p,exit.qty,price);
  if(n(qty)===0){
    s.status=s.exitReason;s.endedAt=Date.now();
    s.note=exit.qty>0?'Proteção encerrada; saldo residual abaixo do limite de venda com reserva de taxa permanece na Spot.':'Proteção encerrada; ordens conciliadas.';
    await persist(q,row,s);return;
  }
  if(exit.attempts>=4)throw safe('Saldo remanescente exige conferência manual. Não haverá novo envio.');
  const free=n(info.balances.find(b=>b.asset===p.base)?.free||0);
  if(free+1e-10<exit.qty)throw safe('Saldo livre menor que a quantidade do grid. Confira a carteira; nenhuma nova venda enviada.');
  const clientId='cpg'+crypto.randomBytes(15).toString('hex');
  exit.attempts++;exit.order={clientId,side:'SELL',type:'MARKET',quantity:qty,status:'SENDING'};
  s.note='Proteção acionada. Venda a mercado registrada; aguardando confirmação da Binance.';
  await persist(q,row,s);
  const response=await a.client.order({symbol,side:'SELL',type:'MARKET',quantity:qty,newClientOrderId:clientId,newOrderRespType:'RESULT'});
  exit.order.id=verified(response,exit,symbol);exit.order.status=response.status;await persist(q,row,s);
}
async function pollListing(q,row,{getAccount,marketData,access,isEnabled,persist,checkRisk,readActive}){
  const s=row.state,l=s.listing,c=s.config.listing.settings,x=s.slots[0];
  const a=await getAccount(q,row.user_id,row.account_id);
  if(a.fingerprint!==s.fingerprint)throw safe('Credencial alterada. Confira as ordens na Binance original.');
  const allowed=lab.canReal(row.user_id)&&process.env.ADMIN_LISTING_REAL_ENABLED!=='false'&&await isEnabled(row.user_id,row.account_id,a,q)&&canOperate(await access(row.user_id));
  let symbol=s.config.symbol;
  // Reconcile any previously submitted order, including uncertain POSTs, before deciding.
  if(x.order){
    const journal=x.order;
    let order=await a.client.getOrder({symbol,...(journal.id?{orderId:journal.id}:{origClientOrderId:journal.clientId})});
    journal.id=verified(order,x,symbol);journal.status=order.status;journal.filled=order.executedQty;if(journal.type==='STOP_LOSS'&&order.status==='NEW')l.lastConfirmedStop=journal.stopPrice;await persist(q,row,s);
    if((s.status==='STOPPING'||journal.cancelIntent)&&!terminal.has(order.status)){
      try{await a.client.cancelOrder({symbol,orderId:journal.id});}catch(_){}
      order=await a.client.getOrder({symbol,orderId:journal.id});verified(order,x,symbol);
      if(!terminal.has(order.status))throw safe('Cancelamento da ordem de listagem ainda não confirmado.');
    }
    if(terminal.has(order.status)){
      const trades=n(order.executedQty)>0?await a.client.myTrades({symbol,orderId:journal.id,limit:1000}):[];
      const wasSell=journal.side==='SELL';
      settle(s,x,order,trades,wasSell?'LISTING_EXIT':'CORRECTION');
      if(wasSell&&n(order.executedQty)>0){
        if(s.status!=='STOPPING'){s.status='STOPPING';s.exitReason=journal.reason||'PROFIT_PROTECTION';}
      }else if(wasSell&&!journal.cancelIntent&&s.status==='RUNNING'){
        s.status='REVIEW';s.note='Ordem de venda cancelada ou recusada. Confira o saldo na Binance.';
      }else if(!wasSell&&!s.buys&&s.status==='RUNNING'){
        if(order.status==='EXPIRED'){s.config.symbol=listingRules.AUTO;l.stage='SCANNING';}
        else{s.status='REVIEW';s.note='Compra sem execução; confira a ordem antes de iniciar outra.';}
      }
      await persist(q,row,s);
    }else if(!['NEW','PARTIALLY_FILLED','PENDING_CANCEL'].includes(order.status))throw safe('Estado da ordem de listagem não reconhecido.');
    else if(journal.side==='BUY')return;
  }
  if(s.status==='STOPPING'){
    if(x.order)return;
    if(s.exitReason&&!s.manualStop||s.exit)return protectExit(q,row,s,a,marketData,persist);
    s.status='STOPPED';l.stage='DONE';s.endedAt=Date.now();s.note='Robô encerrado; eventual moeda adquirida permanece na Spot.';await persist(q,row,s);return;
  }
  if(s.status!=='RUNNING')return;
  if(!allowed){
    // Preserve an exchange-held protective order if access expires; forbid further submissions.
    s.status='REVIEW';s.note='Acesso a novas ordens encerrado. Confira a posição e a proteção existente na Binance.';await persist(q,row,s);return;
  }
  if(!s.buys){
    const peers=await readActive(q,row.user_id),others=peers.filter(r=>String(r.id)!==String(row.id)&&portfolio.sameAccount(r,row.account_id,a.fingerprint,s.walletUid));
    const candidate=await listingMarket.opportunity(c,null,others.map(r=>r.state.config.symbol));
    s.lastTime=Date.now();l.stage='SCANNING';
    if(!candidate){l.reason='Aguardando nova listagem com correção e recuperação confirmadas';await persist(q,row,s);return;}
    symbol=candidate.symbol;
    const [p,info,orders,permissions]=await Promise.all([marketData.market('binance',symbol),a.client.accountInfo(),a.client.openOrders(),a.permissions()]);
    if(!p.stopMarket||!p.marketSell||info.canTrade!==true||permissions.enableSpotAndMarginTrading!==true||permissions.enableWithdrawals===true||permissions.enableInternalTransfer===true||permissions.permitsUniversalTransfer===true)throw safe('Par ou API sem proteção Spot compatível.');
    await assertNoConflictingOrders(orders,p,marketData);
    const free=info.balances.find(b=>b.asset==='USDT')?.free||'0',alloc=portfolio.allocation(others,row.account_id,a.fingerprint,info.uid,free,orders);
    if(alloc.peers.some(r=>r.state.config.symbol===symbol)||alloc.available<s.config.capital){l.reason='Saldo reservado ou par já usado nesta conta';await persist(q,row,s);return;}
    const live=await listingMarket.quote(symbol);
    if(live.spread>.5||live.ask>candidate.ask*1.005||live.ask<candidate.bid*.99){l.reason='Cotação mudou durante a análise';await persist(q,row,s);return;}
    // IOC with a bounded purchase price: an unfilled remainder expires at the exchange.
    const limit=floor(Math.min(live.ask*1.002,candidate.ask*1.005),p.tick);
    const qty=floor(x.cash*.99/n(limit)/(1+Math.max(s.config.fee,.01)),p.step);
    validateBuy(p,{type:'LIMIT',quantity:qty,price:limit},String(alloc.available),floor(live.price,p.tick));
    const denied=await checkRisk(row.user_id,'binance',row.account_id,n(qty)*n(limit),{q,gridCapital:s.config.capital+alloc.capital});
    if(denied){l.reason=denied;await persist(q,row,s);return;}
    s.config.symbol=symbol;s.price=live.price;s.startPrice=live.price;l.signal=candidate;l.stage='ENTRY_PENDING';x.buyPrice=limit;
    x.order={clientId:'cpl'+crypto.randomBytes(15).toString('hex'),side:'BUY',type:'LIMIT',price:limit,quantity:qty,status:'SENDING'};
    await persist(q,row,s);
    const response=await a.client.order({symbol,side:'BUY',type:'LIMIT',timeInForce:'IOC',quantity:qty,price:limit,newClientOrderId:x.order.clientId,newOrderRespType:'RESULT'});
    x.order.id=verified(response,x,symbol);x.order.status=response.status;await persist(q,row,s);
    return;
  }
  const [p,t]=await Promise.all([marketData.market('binance',symbol),marketData.ticker('binance',symbol,{fresh:true})]);
  const price=n(t.last);if(!(price>0))throw safe('Cotação de saída indisponível.');
  // Include partial fills and estimated exit fees in the return calculation.
  const partials=[];
  if(x.order&&n(x.order.filled)>0){const order=await a.client.getOrder({symbol,orderId:x.order.id});verified(order,x,symbol);partials.push({index:0,order,trades:await a.client.myTrades({symbol,orderId:x.order.id,limit:1000})});}
  await riskMark(s,price,Date.now(),partials,marketData);
  const reason=listingRules.protect(s);l.floorPrice=listingRules.floorPrice(s);l.targetPrice=listingRules.targetPrice(s);l.stage=l.protectedRoi!==null?'PROTECTED':'HOLDING';
  if(reason){
    s.status='STOPPING';s.exitReason=reason;l.stage='EXIT_PENDING';await persist(q,row,s);return;
  }
  // Native STOP_LOSS keeps the last acknowledged protective trigger at Binance.
  // In fixed-target mode with stop disabled, place a LIMIT sell. A dynamic target
  // leaves room for gains to grow until the profit lock is activated.
  const stopPrice=l.floorPrice>0?floor(Math.max(l.floorPrice,n(l.lastConfirmedStop||0)),p.tick):null;
  const target=!c.trailing&&l.targetPrice>0?floor(l.targetPrice,p.tick):null;
  if(x.order){
    if(x.order.type==='STOP_LOSS'&&stopPrice&&n(stopPrice)>n(x.order.stopPrice)+n(p.tick)*.5&&Date.now()-(l.repricedAt||0)>=30000&&n(x.order.filled||0)===0){
      x.order.cancelIntent={kind:'LISTING_RAISE_STOP',reason:'Elevação da proteção de lucro',time:Date.now()};l.repricedAt=Date.now();
      await persist(q,row,s);
      // Cancellation is reconciled at the start of the next poll before a replacement.
    }else await persist(q,row,s);
    return;
  }
  if(!stopPrice&&!target){await persist(q,row,s);return;}
  if(stopPrice&&n(stopPrice)>=price){s.status='STOPPING';s.exitReason=l.protectedRoi!==null?'PROFIT_PROTECTION':'STOP_LOSS';await persist(q,row,s);return;}
  const qty=exitQuantity(p,x.qty,price),info=await a.client.accountInfo();
  if(n(qty)<=0||n(info.balances.find(b=>b.asset===p.base)?.free||0)<x.qty)throw safe('Saldo ou quantidade de proteção insuficiente. Confira a Binance.');
  const type=stopPrice?'STOP_LOSS':'LIMIT';
  x.sellPrice=stopPrice||target;
  x.order={clientId:'cpl'+crypto.randomBytes(15).toString('hex'),side:'SELL',type,quantity:qty,status:'SENDING',
    ...(stopPrice?{stopPrice,reason:l.protectedRoi!==null?'PROFIT_PROTECTION':'STOP_LOSS'}:{price:target,reason:'TAKE_PROFIT'})};
  await persist(q,row,s);
  const response=await a.client.order({symbol,side:'SELL',type,quantity:qty,...(stopPrice?{stopPrice}:{price:target,timeInForce:'GTC'}),newClientOrderId:x.order.clientId,newOrderRespType:'RESULT'});
  x.order.id=verified(response,x,symbol);x.order.status=response.status;if(stopPrice&&response.status==='NEW')l.lastConfirmedStop=stopPrice;l.repricedAt=Date.now();await persist(q,row,s);
}

async function poll(q,row,{getAccount=account,marketData=market,access=getUserAccess,isEnabled=enabledForAccount,persist=write,checkRisk=require('./accountRisk').check,readStudy=require('./pepeLabStudy').latest,readActive=portfolio.activeRows}={}){
  const s=row.state;
  if(s.config.listing)return pollListing(q,row,{getAccount,marketData,access,isEnabled,persist,checkRisk,readActive});
  const symbol=s.config.symbol,a=await getAccount(q,row.user_id,row.account_id);
  if(a.fingerprint!==s.fingerprint)throw safe('Credencial alterada. Confira as ordens na conta Binance original.');
  if(s.status==='RUNNING'&&((s.config.lab&&!lab.canReal(row.user_id))||!await isEnabled(row.user_id,row.account_id,a,q)||!canOperate(await access(row.user_id)))){s.status='STOPPING';s.note='Acesso encerrado. Cancelando somente ordens do grid.';await persist(q,row,s);}
  // Reconcile known and uncertain orders before any new order. Never repeat an uncertain POST.
  const partials=[];
  for(const slot of s.slots.filter(x=>x.order)){
    let order=await a.client.getOrder({symbol,...(slot.order.id?{orderId:slot.order.id}:{origClientOrderId:slot.order.clientId})});
    slot.order.id=verified(order,slot,symbol);slot.order.status=order.status;slot.order.filled=order.executedQty;
    await persist(q,row,s);
    if((s.status==='STOPPING'||slot.order.cancelIntent)&&!terminal.has(order.status)){
      try{await a.client.cancelOrder({symbol,orderId:slot.order.id});}catch(_){}
      order=await a.client.getOrder({symbol,orderId:slot.order.id});verified(order,slot,symbol);
      if(!terminal.has(order.status))throw safe('Cancelamento ainda não confirmado. Confira a Binance.');
    }
    if(terminal.has(order.status)){
      const trades=n(order.executedQty)>0?await a.client.myTrades({symbol,orderId:slot.order.id,limit:1000}):[];
      // External cancellation of a grid order stops new submissions until a user reviews.
      const intent=slot.order.cancelIntent,reason=slot.order.protection?'ADAPTIVE_EXIT':'GRID';
      if(s.status==='RUNNING'&&order.status!=='FILLED'&&!(intent&&order.status==='CANCELED')){s.status='REVIEW';s.note='Ordem cancelada, expirada ou recusada. Encerre o grid e consulte a Binance.';}
      settle(s,slot,order,trades,reason);
      if(intent)adaptive.append(s,'CANCEL_CONFIRMED',Date.now(),{slot:slot.index,side:order.side,status:order.status,reason:intent.reason});
    }else if(!['NEW','PARTIALLY_FILLED','PENDING_CANCEL'].includes(order.status))throw safe('Estado da ordem não reconhecido.');
    else if(protectedGrid(s.config)&&n(order.executedQty)>0)partials.push({index:s.slots.indexOf(slot),order,trades:await a.client.myTrades({symbol,orderId:slot.order.id,limit:1000})});
    await persist(q,row,s);
  }
  if(s.status==='STOPPING'){
    if(s.slots.every(x=>!x.order)&&(s.exitReason&&!s.manualStop||s.exit))return protectExit(q,row,s,a,marketData,persist);
    if(s.slots.every(x=>!x.order)){mark(s,s.price,s.lastTime);s.status='STOPPED';s.endedAt=Date.now();s.note='Ordens do grid encerradas. Moedas adquiridas permanecem na Spot.';await persist(q,row,s);}return;
  }
  if(s.status!=='RUNNING')return;
  const [p,t,info]=await Promise.all([marketData.market('binance',symbol),marketData.ticker('binance',symbol,{fresh:true}),a.client.accountInfo()]);
  if(info.canTrade!==true)throw safe('Permissão Spot indisponível.');
  const price=n(t.last);if(!Number.isFinite(price)||price<=0)throw safe('Cotação inválida.');
  if(protectedGrid(s.config)){
    await riskMark(s,price,Date.now(),partials,marketData);
    const reason=riskReason(s)||(s.config.lab?lab.update(s,await readStudy({symbol,adaptive:adaptive.enabled(s),rangeInterval:range.interval(s)}).catch(()=>null),Date.now()):null);if(reason){s.exitReason=reason;s.status='STOPPING';s.note='Proteção global acionada; cancelando ordens antes de vender somente o saldo do grid.';await persist(q,row,s);return;}
  }else mark(s,price,Date.now());
  await persist(q,row,s);
  // Adaptive changes only apply to explicitly enabled new lab sessions. Journal cancellation
  // intent before network I/O. Reconcile every fill before replacing, including partials.
  if(adaptive.enabled(s)||range.enabled(s)){
    const time=Date.now(),changes=[];
    if(adaptive.enabled(s))for(const slot of s.slots.filter(x=>x.order)){
      if(slot.order.side==='BUY'&&s.lab.defense?.buyPaused)changes.push({slot,kind:'PAUSE_BUY',reason:s.lab.defense.reason});
      else if(slot.order.side==='SELL'&&(!slot.lastRepriceAt||time-slot.lastRepriceAt>=30000)){
        const next=adaptive.target(s,slot,p.tick);
        if(next)changes.push({slot,kind:'REPRICE_SELL',reason:s.lab.defense.reason,next});
      }
    }
    if(!changes.length&&range.enabled(s)){changes.push(...range.adjust(s,s.lab.study,time,range.filters(p)));await persist(q,row,s);}
    if(changes.length){
      for(const {slot,kind,reason,next} of changes){
        slot.order.cancelIntent={kind,reason,time};adaptive.append(s,kind,time,{slot:slot.index,reason,from:slot.order.price,to:next||null});
      }
      await persist(q,row,s);
      for(const {slot} of changes){
        const orderId=slot.order.id;if(!orderId)throw safe('Ordem sem identificação; confira a Binance antes de alterar.');
        // Cancellation is never assumed successful from its HTTP response.
        try{await a.client.cancelOrder({symbol,orderId});}catch(_){}
        const order=await a.client.getOrder({symbol,orderId});verified(order,slot,symbol);
        if(!terminal.has(order.status))throw safe('Cancelamento adaptativo sem confirmação. Confira a Binance.');
        if(!['CANCELED','FILLED'].includes(order.status))throw safe('Ordem adaptativa retornou estado inesperado.');
        const trades=n(order.executedQty)>0?await a.client.myTrades({symbol,orderId,limit:1000}):[];
        const reason=slot.order.protection?'ADAPTIVE_EXIT':'GRID',intent=slot.order.cancelIntent;
        settle(s,slot,order,trades,reason);
        adaptive.append(s,'CANCEL_CONFIRMED',Date.now(),{slot:slot.index,side:order.side,status:order.status,reason:intent.reason});
        await persist(q,row,s);
      }
      // Wait for a fresh price, free balance and fully reconciled state on the next poll.
      return;
    }
  }
  // Submit at most one order per poll. Sells have priority and are limited to verified net purchases.
  const slot=s.slots.find(x=>x.phase==='WAIT_SELL'&&!x.order)||[...s.slots].reverse().find(x=>x.phase==='WAIT_BUY'&&!x.order&&price>x.low&&lab.eligible(s,x));
  if(!slot)return;
  const sell=slot.phase==='WAIT_SELL',asset=sell?p.base:'USDT',free=info.balances.find(b=>b.asset===asset)?.free||'0';
  const side=sell?'SELL':'BUY',next=sell?adaptive.target(s,slot,p.tick):null,limit=sell?(next||slot.sellPrice):slot.buyPrice;
  const protection=sell&&adaptive.enabled(s)&&Number(limit)<Number(slot.originalSellPrice||slot.high);
  // Keep a small base reserve for fees and a fixed per-slot budget; never spend another slot's cash.
  const qty=floor(sell?slot.qty*.99:Math.min(slot.cash,slot.budget)/n(limit)/(1+Math.max(s.config.fee,.01)),p.step);
  if(sell){
    if(!p.limit||n(qty)>n(free)||n(qty)<n(p.minQty||0)||n(p.maxQty||0)>0&&n(qty)>n(p.maxQty)||n(qty)*n(limit)<n(p.minCost||0)||n(p.maxCost||0)>0&&n(qty)*n(limit)>n(p.maxCost)||n(p.minPrice||0)>0&&n(limit)<n(p.minPrice)||n(p.maxPrice||0)>0&&n(limit)>n(p.maxPrice)||dec(limit)%dec(p.tick))throw safe('Saldo ou filtros da ordem de venda alterados. Confira manualmente.');
  }else{
    // Under the same per-user lock as registration: protect other grids' still-free
    // cash if the wallet balance was reduced outside CriptoPro.
    let totalCapital=n(s.config.capital),available=free;
    if(q){
      const rows=(await readActive(q,row.user_id)).filter(r=>String(r.id)!==String(row.id));
      const peers=rows.filter(r=>portfolio.sameAccount(r,row.account_id,a.fingerprint,info.uid||s.walletUid));
      if(peers.length){
        const orders=await a.client.openOrders();
        const alloc=portfolio.allocation(peers,row.account_id,a.fingerprint,info.uid||s.walletUid,free,orders);
        available=String(alloc.available);totalCapital+=alloc.capital;
        if(n(qty)*n(limit)*(1+Math.max(s.config.fee,.01))>alloc.available+1e-8){s.note='Proteção de risco: saldo livre reservado por outros grids; compra aguardando.';await persist(q,row,s);return;}
      }
    }
    validateBuy(p,{type:'LIMIT',quantity:qty,price:limit},available,floor(price,p.tick));
    let denied;try{denied=await checkRisk(row.user_id,'binance',row.account_id,n(qty)*n(limit),{q,gridCapital:totalCapital});}catch(_){denied='Proteção de risco indisponível: novas compras aguardando.';}
    if(denied){s.note=denied;await persist(q,row,s);return;}
    if(String(s.note||'').startsWith('Proteção de risco'))s.note='';
  }
  const clientId='cpg'+crypto.randomBytes(15).toString('hex');
  const previousLimit=slot.sellPrice;
  if(next){adaptive.append(s,'SELL_SENDING',Date.now(),{slot:slot.index,from:previousLimit,to:limit,reason:s.lab.defense.reason});slot.sellPrice=limit;slot.lastRepriceAt=Date.now();}
  slot.order={clientId,side,quantity:qty,price:limit,status:'SENDING',...(protection?{protection:true}:{})};
  await persist(q,row,s); // durable before POST; failure leaves an identifiable uncertain order.
  const response=await a.client.order({symbol,side,type:'LIMIT',timeInForce:'GTC',quantity:qty,price:limit,newClientOrderId:clientId,newOrderRespType:'RESULT'});
  slot.order.id=verified(response,slot,symbol);slot.order.status=response.status;
  if(next&&['NEW','PARTIALLY_FILLED','FILLED'].includes(response.status))adaptive.append(s,'SELL_ADJUSTED',Date.now(),{slot:slot.index,from:previousLimit,to:limit,status:response.status,orderId:slot.order.id});
  await persist(q,row,s);
}
async function tick(){
  if(working)return;working=true;
  try{
    await ensure();const rows=(await db.query("SELECT * FROM grid_spot_real_sessions WHERE status IN ('RUNNING','STOPPING') ORDER BY updated_at LIMIT 20")).rows;
    for(const r of rows){
      // REVIEW is user-action only; do not re-submit or spin on unknown orders.
      if(r.status==='REVIEW')continue;
      try{await locked(r.user_id,async q=>{
        const row=(await q.query('SELECT * FROM grid_spot_real_sessions WHERE id=$1',[r.id])).rows[0];
        if(!row||!['RUNNING','STOPPING'].includes(row.status))return;
        try{await poll(q,row);}catch(e){row.state.status='REVIEW';row.state.note=e.safe?e.message:'Comunicação sem confirmação. Confira as ordens na Binance; não foi feito reenvio.';await write(q,row,row.state);}
      });}catch(_){/* busy: next tick */}
    }
  }catch(_){console.warn('[GRID REAL] Aguardando banco de dados.');}finally{working=false;}
}
function run(){tick();return setInterval(tick,15000).unref();}
module.exports={startListing,enabled,canSelfEnable,enabledForAccount,enableAccount,robotUsage,assertRobotIdle,assertNoConflictingOrders,ensure,hasActive,realConfig,plan,summarizeTrades,settle,mark,verified,poll,list,start,stop,run,accountStatus};
