'use strict';
const db=require('./db'),real=require('./gridSpotReal'),rules=require('./pepeLabRules'),paper=require('./pepeLabPaper'),{market,latest}=require('./pepeLabStudy'),{safe}=require('./spotMarketData'),crypto=require('node:crypto');
const adaptive=require('./pepeAdaptive'),range=require('./pepeRange'),{MAX_ACTIVE}=require('./gridPortfolio');
const rotation=require('./pepeRotation'),{sharedMarketAssetInfo}=require('./marketAssetInfo');
const symbol=v=>require('./gridSpot').symbol(v||rules.SYMBOL);
let schema,busy=false;
function assertOwner(id){if(!rules.owner(id))throw safe('Laboratório exclusivo do administrador.',403);}
function ensure(){if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_pepe_lab_paper(
 id UUID PRIMARY KEY,user_id BIGINT NOT NULL,state JSONB NOT NULL,status TEXT NOT NULL,revision BIGINT NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE INDEX IF NOT EXISTS cp_lab_paper_user_active ON cp_pepe_lab_paper(user_id) WHERE status='RUNNING';
 DROP INDEX IF EXISTS cp_pepe_lab_active;`).catch(e=>{schema=null;throw e;});return schema;}
async function context(raw){
 const c=rules.settings(raw),[p,t,fx]=await Promise.all([market.market('binance',c.symbol),market.ticker('binance',c.symbol,{fresh:true}),market.ticker('binance','USDTBRL',{fresh:true}).then(x=>Number(x.last)).catch(()=>null)]);
 const price=Number(t.last);if(!(price>0&&Number.isFinite(price)))throw safe('Cotação do par indisponível.',503);
 const body=rules.config(c,fx),config={...real.realConfig({...body,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}),lab:body.lab};
 delete config.accountId;return {c,p,t,fx,price,body,config};
}
async function rotationMarket(){
 const catalog=(await market.catalog('binance')).filter(p=>p.quote==='USDT');
 const info=await sharedMarketAssetInfo.getAssets(catalog);
 return {catalog,info};
}
async function rotationPlan(config,scan,candidate,time){
 const k=candidate.symbol,c={...config, symbol:k,lab:{...config.lab,settings:{...config.lab.settings,symbol:k}}};
 const [p,t]=await Promise.all([market.market('binance',k),market.ticker('binance',k,{fresh:true})]);
 const price=Number(t.last);
 if(!rotation.assess([{...p,ticker:t}],scan.info,c.lab.settings,Date.now()).result.get(k)?.eligible||!(price>0&&Number.isFinite(price)))throw safe('O par perdeu elegibilidade durante a conferência.',409);
 return real.plan(c,p,price,time);
}
async function selectOpportunity(raw){
 const c=rules.settings(raw),scan=await rotationMarket(),screen=rotation.assess(scan.catalog,scan.info,c,Date.now());
 if(!screen.valid)throw safe('Capitalização atual indisponível. Aguarde a atualização da CoinGecko.',503);
 if(!screen.candidates.length)throw safe('Nenhum par Spot favorável com a capitalização mínima e os parâmetros escolhidos.',409);
 const rate=await market.ticker('binance','USDTBRL',{fresh:true}).then(x=>Number(x.last)).catch(()=>null),body=rules.config(c,rate);
 const config={...real.realConfig({...body,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}),lab:body.lab};
 delete config.accountId;
 // Verify the best ranked candidates against recent candles and the market radar.
 let checked=0;
 for(const next of screen.candidates.slice(0,8)){try{
  checked++;
  const a=await latest({symbol:next.symbol,adaptive:true,rangeInterval:c.dynamicRange?c.rangeInterval:null}),time=Date.now();
  if(rules.gate(c,a,time)||a.market?.level!=='normal'||c.dynamicRange&&!a.range)continue;
  const plan=await rotationPlan(config,scan,next,time);
  return {plan,analysis:a,opportunity:{symbol:next.symbol,cap:next.cap,quality:next.quality,checked,eligible:screen.candidates.length,at:time}};
 }catch(_){}}
 throw safe('Nenhum dos '+checked+' melhores pares conferidos passou pela análise recente do mercado, pelos filtros e pelos mínimos de negociação. Aguarde novas oportunidades.',409);
}
async function opportunity(id,raw){
 assertOwner(id);
 const result=await selectOpportunity({...raw,rotation:true,rotationMinCap:raw.rotationMinCap??1e9});
 return {opportunity:result.opportunity,analysis:result.analysis};
}
async function startRotation(raw){
 const {plan,analysis,opportunity}=await selectOpportunity(raw),time=plan.startedAt;
 const s=rotation.init(paper.initialize(plan,time),time,plan.config.symbol);
 s.lab.preAnalysis=opportunity;rules.update(s,analysis,time);
 return s;
}
async function rotatePaper(s,scan,candidate,time){
 if(!candidate||s.status!=='RUNNING')return s;
 if(s.lastTime!==time||Date.now()-time>30000){s.rotation.status='unavailable';s.rotation.reason='Cotação de saída precisa ser atualizada.';return s;}
 const exit=rotation.previewExit(s,s.price,time);s.rotation.exitPnl=exit.pnl;s.rotation.inventoryPnl=exit.exitProfit;
 if(!exit.allowed){s.rotation.status='waiting_profit';return s;}
 // No extra funding: use only the simulated net proceeds, including the reserve.
 const config=structuredClone(s.config),ratio=config.lab.initial/(config.lab.initial+config.lab.reserve);
 config.capital=exit.closed.equity;config.lab.initial=config.capital*ratio;config.lab.reserve=config.capital*(1-ratio);
 // Preserve original portfolio and daily stop thresholds across symbol changes.
 if(config.capital<=0||(s.config.stop>0&&exit.closed.roi<=-s.config.stop)||exit.closed.lab.dayStart>0&&100*(config.capital/exit.closed.lab.dayStart-1)>=s.config.lab.settings.target){s.rotation.status='risk_limit';return s;}
 try{
  const a=await latest({symbol:candidate.symbol,adaptive:true,rangeInterval:range.interval(s)});
  if(rules.gate(config.lab.settings,a,Date.now())||a.market?.level!=='normal'||range.enabled(s)&&!a.range){s.rotation.status='candidate_blocked';return s;}
  const plan=await rotationPlan(config,scan,candidate,time);
  return rotation.transition(s,exit,plan,time,candidate);
 }catch(_){s.rotation.status='candidate_blocked';return s;}
}
const view=r=>({id:r.id,...r.state});
async function list(id){
 assertOwner(id);await ensure();const [p,r,accounts]=await Promise.all([db.query("SELECT id,state FROM cp_pepe_lab_paper WHERE user_id=$1 AND NOT (state ? 'archivedAt') ORDER BY (status='RUNNING') DESC,created_at DESC LIMIT 25",[id]),real.list(id),db.query('SELECT id,name FROM binance_accounts WHERE user_id=$1 AND active ORDER BY id',[id])]);
 return {paper:p.rows.map(view),real:r.filter(s=>s.config.lab),accounts:accounts.rows,realAllowed:rules.canReal(id),minimumForwardMinutes:30};
}
async function startPaper(id,raw){
 assertOwner(id);await ensure();let s;if(raw.rotation===true)s=await startRotation(raw);else{const {p,price,config}=await context(raw),a=await latest({symbol:config.symbol,adaptive:adaptive.enabled({config}),rangeInterval:range.interval({config})}).catch(()=>null),time=Date.now();
 s=paper.initialize(real.plan(config,p,price,time),time);rules.update(s,a,time);
 }
 // No order at time zero. Worker observes actual prices before placing virtual orders.
 const uuid=crypto.randomUUID();
 const conn=await db.connect();
 try{await conn.query('BEGIN');await conn.query('SELECT pg_advisory_xact_lock(hashtext($1))',['lab-paper:'+id]);
 const count=await conn.query("SELECT COUNT(*)::int AS n FROM cp_pepe_lab_paper WHERE user_id=$1 AND status='RUNNING'",[id]);if(count.rows[0].n>=MAX_ACTIVE)throw safe('Limite de '+MAX_ACTIVE+' simulações simultâneas do laboratório.',409);
 await conn.query('INSERT INTO cp_pepe_lab_paper(id,user_id,state,status) VALUES($1,$2,$3,$4)',[uuid,id,JSON.stringify(s),s.status]);await conn.query('COMMIT');
 return {id:uuid,...s};}catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function resetPaper(id,confirmation){
 assertOwner(id);if(confirmation!=='ZERAR SIMULACOES')throw safe('Confirme o reinício das simulações.');
 await ensure();const conn=await db.connect();
 try{
  await conn.query('BEGIN');
  await conn.query('SELECT pg_advisory_xact_lock(hashtext($1))',['lab-paper:'+id]);
  const rows=(await conn.query("SELECT id,state FROM cp_pepe_lab_paper WHERE user_id=$1 AND NOT (state ? 'archivedAt') FOR UPDATE",[id])).rows;
  const time=Date.now();
  for(const row of rows){
   const s=['RUNNING','REVIEW'].includes(row.state.status)?paper.close(row.state,'RESET',row.state.price,row.state.lastTime,false):row.state;
   s.archivedAt=time;
   await conn.query('UPDATE cp_pepe_lab_paper SET state=$3,status=$4,revision=revision+1 WHERE id=$1 AND user_id=$2',[row.id,id,JSON.stringify(s),s.status]);
  }
  await conn.query('COMMIT');return {archived:rows.length};
 }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function stopPaper(id,uuid){
 assertOwner(id);await ensure();const conn=await db.connect();
 try{await conn.query('BEGIN');const r=(await conn.query('SELECT state FROM cp_pepe_lab_paper WHERE id=$1 AND user_id=$2 FOR UPDATE',[uuid,id])).rows[0];if(!r)throw safe('Simulação não encontrada.',404);
 const s=['RUNNING','REVIEW'].includes(r.state.status)?paper.close(r.state,'STOPPED',r.state.price,r.state.lastTime,false):r.state;
 await conn.query('UPDATE cp_pepe_lab_paper SET state=$3,status=$4,revision=revision+1 WHERE id=$1 AND user_id=$2',[uuid,id,JSON.stringify(s),s.status]);await conn.query('COMMIT');return {id:uuid,...s};
 }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
// Explicit migration of a running virtual session only. Existing orders/inventory stay recorded.
async function configureRange(id,uuid,raw){
 assertOwner(id);await ensure();if(!range.valid(raw.rangeInterval))throw safe('Período inválido.');
 const conn=await db.connect();
 try{await conn.query('BEGIN');const r=(await conn.query('SELECT state FROM cp_pepe_lab_paper WHERE id=$1 AND user_id=$2 FOR UPDATE',[uuid,id])).rows[0];
 if(!r||r.state.status!=='RUNNING')throw safe('Selecione uma simulação em execução.',409);
 const s=r.state,c=s.config.lab.settings,p=await market.market('binance',s.config.symbol);if(c.dynamicRange!==true||c.rangeInterval!==raw.rangeInterval){
 s.config.lab.settings=rules.settings({...c,dynamicRange:true,rangeInterval:raw.rangeInterval});s.lab.rangeFilters=range.filters(p);s.lab.range=null;s.observations=0;s.observedMs=0;s.qualificationBuys=s.buys;
 adaptive.append(s,'RANGE_ENABLED',Date.now(),{reason:'Faixa dinâmica · '+raw.rangeInterval+' · qualificação reiniciada'});
 await conn.query('UPDATE cp_pepe_lab_paper SET state=$3,revision=revision+1 WHERE id=$1 AND user_id=$2',[uuid,id,JSON.stringify(s)]);
 }await conn.query('COMMIT');return {id:uuid,...s};
 }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function suggest(id,raw){
 assertOwner(id);
 const [ctx,a]=await Promise.all([context(raw),latest({symbol:symbol(raw.symbol),adaptive:true})]);
 if(a.market.level==='unavailable')throw safe('Dados de mercado insuficientes para gerar estratégia.',503);
 const suggested=adaptive.safeParams(ctx.c,a);if(!suggested)throw safe('Volatilidade indisponível.',503);
 for(const grids of [...new Set([suggested.grids,6,4,8,10])]){
  try{
   const c=rules.settings({...suggested,grids}),body=rules.config(c,ctx.fx),config={...ctx.config,...real.realConfig({...body,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}),lab:body.lab};
   real.plan(config,ctx.p,ctx.price,Date.now());return {settings:c,analysis:a,price:ctx.price};
  }catch(_){}
 }
 throw safe('Capital insuficiente para a grade automática respeitar os mínimos da Binance. Ajuste o capital.');
}
async function backtest(id,raw){
 assertOwner(id);if(raw.rotation===true)throw safe('Rotação automática disponível somente na simulação ao vivo (não no backtest de um único par).');if(raw.dynamicRange===true&&raw.rangeInterval!=='5m')throw safe('Teste histórico da faixa dinâmica disponível em 5m. Na simulação ao vivo, todos os períodos estão disponíveis.');const {p,config,fx}=await context(raw),hours=raw.hours===72?72:24,n=hours*12,pairs=adaptive.enabled({config})?adaptive.pairsFor(config.symbol):[config.symbol],all=await Promise.all(pairs.map(k=>market.binanceHistory(k,'5m',n+rules.WARMUP))),rows=all[0];
 if(all.some(series=>series.length!==rows.length||series.some((b,i)=>b.time!==rows[i].time)))throw safe('Históricos de mercado não alinhados.',422);
 if(rows.length!==n+rules.WARMUP)throw safe('Histórico incompleto.',422);
 const first=rows[rules.WARMUP-1],time=(first.time+rules.SPAN)*1000;
 const observations=rows.slice(rules.WARMUP).map((b,k)=>{const i=k+rules.WARMUP,at=(b.time+rules.SPAN)*1000;const analysis=rules.study(rows.slice(i-rules.WARMUP+1,i+1),at);
 if(range.enabled({config}))analysis.range=range.snapshot(rows.slice(i-rules.WARMUP+1,i+1),'5m',at);
 if(adaptive.enabled({config}))analysis.market=adaptive.signal(Object.fromEntries(pairs.map((k,j)=>[k,adaptive.features(all[j].slice(i-6,i+1),at,300)])),at,300,config.symbol);
 return {price:Number(b.close),at,analysis};});
 function simulate(target){
  const c=structuredClone(config);c.lab.settings.target=target;
  let s=paper.initialize(real.plan(c,p,Number(first.close),time),time);
  for(const b of observations){if(s.status!=='RUNNING')break;s=paper.step(s,b.price,b.at,b.analysis);}
  if(s.status==='RUNNING')s.status='BACKTEST_END';return s;
 }
 const s=simulate(config.lab.settings.target),comparison=[...new Set([3,5,config.lab.settings.target])].sort((a,b)=>a-b).map(target=>{const r=target===config.lab.settings.target?s:simulate(target);return {target,status:r.status,roi:r.roi,pnl:r.pnl,drawdown:r.drawdown,cycles:r.completedGridCycles,lastTime:r.lastTime};});
 return {state:s,comparison,fx,hours,source:'Candles fechados de 5 min; defesa aproximada (ao vivo: 1 min + cotação). Sem fila de ordens ou dados intrabar.'};
}
async function startReal(id,raw){
 assertOwner(id);if(!rules.canReal(id)||!['ATIVAR GRID REAL',...(symbol(raw.symbol)===rules.SYMBOL?['ATIVAR PEPE REAL']:[])].includes(raw.confirmation))throw safe('Confirme explicitamente a ativação real do laboratório.',403);
 const c=rules.settings(raw);if(c.rotation)throw safe('Rotação automática disponível somente na simulação ao vivo nesta versão.',409);await ensure();const rows=(await db.query('SELECT state FROM cp_pepe_lab_paper WHERE user_id=$1 AND NOT (state ? \'archivedAt\') AND state->\'config\'->>\'symbol\'=$2 ORDER BY created_at DESC LIMIT 25',[id,c.symbol])).rows;
 if(!rows.some(r=>rules.qualification(r.state,c)))throw safe('Teste estes mesmos parâmetros em simulação por pelo menos 30 minutos observados, com uma compra virtual. Não basta um backtest.',409);
 const {body}=await context(c);
 const a=await latest({symbol:c.symbol,adaptive:true,rangeInterval:c.dynamicRange?c.rangeInterval:null});
 const blocked=rules.gate(c,a,Date.now())||(a.market?.level!=='normal'?a.market?.reason||'Radar indisponível':null);
 if(blocked||c.dynamicRange&&!a.range)throw safe('Pré-análise ainda não aprovada: '+(blocked||'faixa dinâmica indisponível'),409);
 return real.start(id,{...body,accountId:String(raw.accountId||''),confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'},{labConfig:body.lab});
}
async function stopReal(id,uuid,confirmation){
 assertOwner(id);if(confirmation!=='ENCERRAR GRID REAL')throw safe('Confirme o cancelamento.');
 if(!(await real.list(id)).some(s=>s.id===uuid&&s.config.lab))throw safe('Sessão do laboratório não encontrada.',404);
 return real.stop(id,uuid,confirmation);
}
async function pairs(id){assertOwner(id);return {pairs:await require('./gridSpotStore').pairs()};}
async function analysis(id,raw){assertOwner(id);const k=symbol(raw);const [a,t,fx,bars]=await Promise.all([latest({symbol:k,adaptive:true}),market.ticker('binance',k,{fresh:true}),market.ticker('binance','USDTBRL',{fresh:true}).then(x=>Number(x.last)).catch(()=>null),market.binanceHistory(k,'5m',rules.WARMUP)]);return {symbol:k,analysis:a,price:Number(t.last),change:t.change,fx,bars:bars.map(b=>({time:(b.time+rules.SPAN)*1000,open:Number(b.open),high:Number(b.high),low:Number(b.low),close:Number(b.close),volume:Number(b.volume)})),asOf:Date.now()};}
async function chart(id,k,raw){
 assertOwner(id);if(!range.valid(k))throw safe('Período inválido.');const asset=symbol(raw);
 const rows=await range.history(market,k,rules.WARMUP,asset),time=Date.now(),window=range.snapshot(rows,k,time);
 if(!window)throw safe('Histórico do gráfico indisponível.',503);
 return {symbol:asset,interval:k,range:window,bars:rows.map(b=>({time:(b.time+range.PERIODS[k])*1000,open:+b.open,high:+b.high,low:+b.low,close:+b.close,volume:+b.volume})),asOf:time};
}
async function tick(){
 if(busy)return;busy=true;
 try{
  await ensure();const rows=(await db.query("SELECT id,user_id,state,revision FROM cp_pepe_lab_paper WHERE status='RUNNING' ORDER BY created_at")).rows;if(!rows.length)return;
  const quotes=new Map();let scanPromise;
  for(const r of rows){try{
   const k=r.state.config.symbol;
   if(!quotes.has(k))quotes.set(k,market.ticker('binance',k,{fresh:true}).catch(()=>null));
   const t=await quotes.get(k);if(!t||!(Number(t.last)>0&&Number.isFinite(Number(t.last))))continue;
   const a=await latest({symbol:k,adaptive:adaptive.enabled(r.state),rangeInterval:range.interval(r.state)}).catch(()=>null),time=Date.now();
   let s;
   if(!rules.owner(r.user_id))s=paper.close(r.state,'ACCESS_EXPIRED',r.state.price,r.state.lastTime,false);
   else{
    const state=r.state;let scan,candidate;
    if(state.rotation&&time-state.rotation.lastCheckedAt>=rotation.CHECK_MS){
     if(!scanPromise)scanPromise=rotationMarket().catch(()=>({catalog:[],info:null}));
     scan=await scanPromise;candidate=rotation.observe(state,rotation.assess(scan.catalog,scan.info,state.config.lab.settings,Date.now()),Date.now());rotation.pause(state);
    }
    s=paper.step(state,Number(t.last),time,a);
    if(candidate&&s.status==='RUNNING')s=await rotatePaper(s,scan,candidate,time);
   }
   await db.query("UPDATE cp_pepe_lab_paper SET state=$2,status=$3,revision=revision+1 WHERE id=$1 AND revision=$4 AND status='RUNNING'",[r.id,JSON.stringify(s),s.status,r.revision]);
  }catch(_){console.warn('[GRID LAB] Sessão aguardando dados.');}}
 }catch(_){console.warn('[PEPE LAB] Dados de simulação temporariamente indisponíveis.');}finally{busy=false;}
}
function run(){return setInterval(tick,15000).unref();}
module.exports={pairs,list,opportunity,resetPaper,startPaper,stopPaper,startReal,stopReal,backtest,analysis,chart,configureRange,suggest,run};
