'use strict';
// Forward-only virtual rotation. No access to accounts or order APIs.
const pairs=require('../../publico/js/grid-pairs'),paper=require('./pepeLabPaper'),{dayKey}=require('./walletCalendarRules');
const CHECK_MS=60000,COOLDOWN=30*60000,CONFIRM=3,MAX_DAILY=3,CAP_TTL=30*60000;
const EXCLUDED=new Set(['USDT','USDC','DAI','FDUSD','TUSD','USDP','USDE','USD1','PYUSD','USDS','EUR','EURC','EURI','BRL','PAXG','XAUT','WBTC','WETH','STETH','WSTETH','BETH','WBETH','BNSOL']);
function assess(catalog,info,c,time){
 const valid=['ok','partial'].includes(info?.status)&&Number.isFinite(info.updatedAt)&&time>=info.updatedAt&&time-info.updatedAt<CAP_TTL;
 const assets=valid?pairs.assetsFrom(info,time):new Map(),result=new Map();
 for(const p of catalog){
  const a=assets.get(p.base),cap=a?.marketCap;
  const quality=pairs.screen({price:p.ticker?.last,high:p.ticker?.high,low:p.ticker?.low,change:p.ticker?.change,volume:p.ticker?.volume,limit:p.limit},{...c,rangeMode:'percent'},true);
  const known=Number.isFinite(cap)&&cap>0,eligible=valid&&known&&cap>c.rotationMinCap&&!EXCLUDED.has(p.base)&&p.quote==='USDT'&&p.marketSell===true&&quality.kind==='favorable';
  result.set(p.id,{symbol:p.id,cap:known?cap:null,quality,eligible,known,reason:!valid||!known?'Capitalização sem confirmação':cap<=c.rotationMinCap?'Capitalização abaixo do mínimo':EXCLUDED.has(p.base)?'Ativo excluído':quality.reason});
 }
 return {valid,result,candidates:[...result.values()].filter(x=>x.eligible).sort((a,b)=>Math.min(b.quality.covered,6)-Math.min(a.quality.covered,6)||a.quality.drift-b.quality.drift||b.quality.volume-a.quality.volume||b.cap-a.cap||a.symbol.localeCompare(b.symbol))};
}
function init(s,time,selected){
 s.rotation={initialSymbol:selected,cycleStartedAt:time,cycleCapital:s.config.capital,cycleFees:0,cycleRealized:0,lastCheckedAt:0,bad:0,candidate:null,confirmations:0,day:dayKey(time),daily:0,total:0,pauseBuys:false,status:'monitoring',reason:'Monitorando a triagem de mercado',history:[],equityPoints:[]};
 return s;
}
function observe(s,screen,time){
 const r=s.rotation;if(!r||time-r.lastCheckedAt<CHECK_MS)return null;
 // Require consecutive fresh observations, not merely elapsed time.
 if(r.lastCheckedAt&&time-r.lastCheckedAt>CHECK_MS*3){r.bad=0;r.confirmations=0;r.candidate=null;}
 r.lastCheckedAt=time;if(r.day!==dayKey(time)){r.day=dayKey(time);r.daily=0;}
 const current=screen.result.get(s.config.symbol),candidate=screen.candidates.find(x=>x.symbol!==s.config.symbol);
 r.cap=current?.cap??null;r.quality=current?.quality?.kind||'unknown';r.candidateCap=candidate?.cap??null;
 const unknown=!screen.valid||!current?.known||current.quality.kind==='unknown';
 if(unknown){r.bad=0;r.confirmations=0;r.candidate=null;r.pauseBuys=true;r.status='unavailable';r.reason='Aguardando dados recentes de capitalização e mercado.';return null;}
 if(current.eligible){r.bad=0;r.confirmations=0;r.candidate=null;r.pauseBuys=false;r.status='monitoring';r.reason='Par atual continua favorável.';return null;}
 r.pauseBuys=true;r.bad=Math.min(CONFIRM,r.bad+1);r.reason=current.reason;
 if(candidate&&candidate.symbol===r.candidate)r.confirmations=Math.min(CONFIRM,r.confirmations+1);else{r.candidate=candidate?.symbol||null;r.confirmations=candidate?1:0;}
 if(!candidate){r.status='no_candidate';return null;}
 if(r.bad<CONFIRM||r.confirmations<CONFIRM){r.status='confirming';return null;}
 if(time-r.cycleStartedAt<COOLDOWN||r.daily>=MAX_DAILY){r.status='cooldown';return null;}
 r.status='ready';return candidate;
}
function pause(s){if(s.rotation?.pauseBuys){for(const x of s.slots)if(x.order?.side==='BUY')x.order=null;}}
function previewExit(s,price,time){
 const closed=paper.close(structuredClone(s),'ROTATED',price,time,true),r=s.rotation;
 const pnl=closed.equity-r.cycleCapital;
 // Require BOTH net cycle performance and net sale of remaining inventory >= 0.
 const exitProfit=closed.realized-s.realized;
 return {closed,pnl,exitProfit,allowed:pnl>=0&&exitProfit>=0};
}
function transition(s,exit,plan,time,candidate){
 if(!exit.allowed||s.status!=='RUNNING')return s;
 const old=exit.closed,r=s.rotation,capital=s.config.capital;
 const next=paper.initialize(plan,time);
 // Preserve the original portfolio denominator, limits, realized totals and day baseline.
 next.config.capital=capital;next.startedAt=s.startedAt;next.pnl=next.equity-capital;next.roi=next.pnl/capital*100;
 for(const k of ['buys','sells','tradeCount','cycles','completedGridCycles','realized','gridProfit','fees','observations','observedMs'])next[k]=old[k];
 next.realizedBreakdown=old.realizedBreakdown;next.peak=Math.max(old.peak,next.equity);next.drawdown=Math.max(old.drawdown,100*(next.peak-next.equity)/next.peak);
 for(const k of ['day','dayStart','dayStartedAt'])next.lab[k]=old.lab[k];
 next.lab.dayReturn=100*(next.equity/next.lab.dayStart-1);
 const history=[...r.history,{from:s.config.symbol,to:candidate.symbol,at:time,pnl:exit.pnl,exitProfit:exit.exitProfit,fees:old.fees-r.cycleFees,capital:next.equity,marketCap:candidate.cap,reason:r.reason,executions:old.events.length}].slice(-100);
 const equityPoints=[...r.equityPoints,...old.points].map(p=>({time:p.time,equity:p.equity})).slice(-720);
 next.rotation={...r,cycleStartedAt:time,cycleCapital:next.equity,cycleFees:next.fees,cycleRealized:next.realized,bad:0,confirmations:0,candidate:null,candidateCap:null,cap:candidate.cap,quality:'favorable',pauseBuys:false,status:'monitoring',reason:'Troca virtual concluída; saldo reinvestido.',daily:r.daily+1,total:r.total+1,history,equityPoints};
 return next;
}
module.exports={CHECK_MS,COOLDOWN,CONFIRM,MAX_DAILY,assess,init,observe,pause,previewExit,transition};
