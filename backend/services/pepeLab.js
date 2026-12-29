'use strict';
const db=require('./db'),real=require('./gridSpotReal'),rules=require('./pepeLabRules'),paper=require('./pepeLabPaper'),{market,latest}=require('./pepeLabStudy'),{safe}=require('./spotMarketData'),crypto=require('node:crypto');
const adaptive=require('./pepeAdaptive'),range=require('./pepeRange');
let schema,busy=false;
function assertOwner(id){if(!rules.owner(id))throw safe('Laboratório exclusivo do administrador.',403);}
function ensure(){if(!schema)schema=db.query(`CREATE TABLE IF NOT EXISTS cp_pepe_lab_paper(
 id UUID PRIMARY KEY,user_id BIGINT NOT NULL,state JSONB NOT NULL,status TEXT NOT NULL,revision BIGINT NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE UNIQUE INDEX IF NOT EXISTS cp_pepe_lab_active ON cp_pepe_lab_paper(user_id) WHERE status='RUNNING';`).catch(e=>{schema=null;throw e;});return schema;}
async function context(raw){
 const c=rules.settings(raw),[p,t,fx]=await Promise.all([market.market('binance',rules.SYMBOL),market.ticker('binance',rules.SYMBOL,{fresh:true}),market.ticker('binance','USDTBRL').then(x=>Number(x.last)).catch(()=>null)]);
 const price=Number(t.last);if(!(price>0&&Number.isFinite(price)))throw safe('Cotação PEPE indisponível.',503);
 const body=rules.config(c,fx),config={...real.realConfig({...body,accountId:'1',confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'}),lab:body.lab};
 delete config.accountId;return {c,p,t,fx,price,body,config};
}
const view=r=>({id:r.id,...r.state});
async function list(id){
 assertOwner(id);await ensure();const [p,r,accounts]=await Promise.all([db.query('SELECT id,state FROM cp_pepe_lab_paper WHERE user_id=$1 ORDER BY created_at DESC LIMIT 12',[id]),real.list(id),db.query('SELECT id,name FROM binance_accounts WHERE user_id=$1 AND active ORDER BY id',[id])]);
 return {paper:p.rows.map(view),real:r.filter(s=>s.config.lab),accounts:accounts.rows,realAllowed:rules.canReal(id),minimumForwardMinutes:30};
}
async function startPaper(id,raw){
 assertOwner(id);await ensure();const {p,price,config}=await context(raw),time=Date.now();let s=paper.initialize(real.plan(config,p,price,time),time);
 // No order at time zero. Worker observes actual prices before placing virtual orders.
 const uuid=crypto.randomUUID();
 try{await db.query('INSERT INTO cp_pepe_lab_paper(id,user_id,state,status) VALUES($1,$2,$3,$4)',[uuid,id,JSON.stringify(s),s.status]);}catch(e){if(e.code==='23505')throw safe('Já existe uma simulação PEPE ativa.',409);throw e;}
 return {id:uuid,...s};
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
 const p=await market.market('binance',rules.SYMBOL),conn=await db.connect();
 try{await conn.query('BEGIN');const r=(await conn.query('SELECT state FROM cp_pepe_lab_paper WHERE id=$1 AND user_id=$2 FOR UPDATE',[uuid,id])).rows[0];
 if(!r||r.state.status!=='RUNNING')throw safe('Selecione uma simulação em execução.',409);
 const s=r.state,c=s.config.lab.settings;if(c.dynamicRange!==true||c.rangeInterval!==raw.rangeInterval){
 s.config.lab.settings=rules.settings({...c,dynamicRange:true,rangeInterval:raw.rangeInterval});s.lab.rangeFilters=range.filters(p);s.lab.range=null;s.observations=0;s.observedMs=0;s.qualificationBuys=s.buys;
 adaptive.append(s,'RANGE_ENABLED',Date.now(),{reason:'Faixa dinâmica · '+raw.rangeInterval+' · qualificação reiniciada'});
 await conn.query('UPDATE cp_pepe_lab_paper SET state=$3,revision=revision+1 WHERE id=$1 AND user_id=$2',[uuid,id,JSON.stringify(s)]);
 }await conn.query('COMMIT');return {id:uuid,...s};
 }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}finally{conn.release();}
}
async function suggest(id,raw){
 assertOwner(id);
 const [ctx,a]=await Promise.all([context(raw),latest({adaptive:true})]);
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
 assertOwner(id);if(raw.dynamicRange===true&&raw.rangeInterval!=='5m')throw safe('Teste histórico da faixa dinâmica disponível em 5m. Na simulação ao vivo, todos os períodos estão disponíveis.');const {p,config,fx}=await context(raw),hours=raw.hours===72?72:24,n=hours*12,all=await Promise.all((adaptive.enabled({config})?adaptive.PAIRS:[rules.SYMBOL]).map(k=>market.binanceHistory(k,'5m',n+rules.WARMUP))),rows=all[0];
 if(all.some(series=>series.length!==rows.length||series.some((b,i)=>b.time!==rows[i].time)))throw safe('Históricos de mercado não alinhados.',422);
 if(rows.length!==n+rules.WARMUP)throw safe('Histórico incompleto.',422);
 const first=rows[rules.WARMUP-1],time=(first.time+rules.SPAN)*1000;
 const observations=rows.slice(rules.WARMUP).map((b,k)=>{const i=k+rules.WARMUP,at=(b.time+rules.SPAN)*1000;const analysis=rules.study(rows.slice(i-rules.WARMUP+1,i+1),at);
 if(range.enabled({config}))analysis.range=range.snapshot(rows.slice(i-rules.WARMUP+1,i+1),'5m',at);
 if(adaptive.enabled({config}))analysis.market=adaptive.signal(Object.fromEntries(adaptive.PAIRS.map((k,j)=>[k,adaptive.features(all[j].slice(i-6,i+1),at,300)])),at,300);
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
 assertOwner(id);if(!rules.canReal(id)||raw.confirmation!=='ATIVAR PEPE REAL')throw safe('Confirme explicitamente a ativação real do laboratório.',403);
 const c=rules.settings(raw);await ensure();const r=(await db.query('SELECT state FROM cp_pepe_lab_paper WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',[id])).rows[0];
 if(!rules.qualification(r?.state,c))throw safe('Teste estes mesmos parâmetros em simulação por pelo menos 30 minutos observados, com uma compra virtual. Não basta um backtest.',409);
 const {body}=await context(c);
 return real.start(id,{...body,accountId:String(raw.accountId||''),confirmation:'INICIAR GRID REAL',protectionConfirmation:'AUTORIZAR VENDA AUTOMATICA DO GRID'},{labConfig:body.lab});
}
async function stopReal(id,uuid,confirmation){
 assertOwner(id);if(confirmation!=='ENCERRAR GRID REAL')throw safe('Confirme o cancelamento.');
 if(!(await real.list(id)).some(s=>s.id===uuid&&s.config.lab))throw safe('Sessão do laboratório não encontrada.',404);
 return real.stop(id,uuid,confirmation);
}
async function analysis(id){assertOwner(id);const [a,t,fx,bars]=await Promise.all([latest({adaptive:true}),market.ticker('binance',rules.SYMBOL,{fresh:true}),market.ticker('binance','USDTBRL').then(x=>Number(x.last)).catch(()=>null),market.binanceHistory(rules.SYMBOL,'5m',rules.WARMUP)]);return {analysis:a,price:Number(t.last),change:t.change,fx,bars:bars.map(b=>({time:(b.time+rules.SPAN)*1000,open:Number(b.open),high:Number(b.high),low:Number(b.low),close:Number(b.close),volume:Number(b.volume)})),asOf:Date.now()};}
async function chart(id,k){
 assertOwner(id);if(!range.valid(k))throw safe('Período inválido.');
 const rows=await range.history(market,k,rules.WARMUP),time=Date.now(),window=range.snapshot(rows,k,time);
 if(!window)throw safe('Histórico do gráfico indisponível.',503);
 return {interval:k,range:window,bars:rows.map(b=>({time:(b.time+range.PERIODS[k])*1000,open:+b.open,high:+b.high,low:+b.low,close:+b.close,volume:+b.volume})),asOf:time};
}
async function tick(){
 if(busy)return;busy=true;
 try{
  await ensure();const rows=(await db.query("SELECT id,user_id,state,revision FROM cp_pepe_lab_paper WHERE status='RUNNING' LIMIT 5")).rows;if(!rows.length)return;
  const t=await market.ticker('binance',rules.SYMBOL,{fresh:true});
  for(const r of rows){
   const a=await latest({adaptive:adaptive.enabled(r.state),rangeInterval:range.interval(r.state)}).catch(()=>null),time=Date.now();
   const s=rules.owner(r.user_id)?paper.step(r.state,Number(t.last),time,a):paper.close(r.state,'ACCESS_EXPIRED',r.state.price,r.state.lastTime,false);
   await db.query("UPDATE cp_pepe_lab_paper SET state=$2,status=$3,revision=revision+1 WHERE id=$1 AND revision=$4 AND status='RUNNING'",[r.id,JSON.stringify(s),s.status,r.revision]);
  }
 }catch(_){console.warn('[PEPE LAB] Dados de simulação temporariamente indisponíveis.');}finally{busy=false;}
}
function run(){return setInterval(tick,15000).unref();}
module.exports={list,startPaper,stopPaper,startReal,stopReal,backtest,analysis,chart,configureRange,suggest,run};
