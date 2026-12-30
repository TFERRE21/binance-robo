'use strict';
// Pure rules shared by public-data simulation and the journaled real grid.
const {dayKey}=require('./walletCalendarRules');
const {safe}=require('./spotMarketData'),adaptive=require('./pepeAdaptive'),range=require('./pepeRange');
const SYMBOL='PEPEUSDT',SPAN=300,WARMUP=120;
const owner=(id,env=process.env)=>!!String(env.ADMIN_USER_ID||'').trim()&&String(id)===String(env.ADMIN_USER_ID).trim();
const canReal=(id,env=process.env)=>owner(id,env)&&env.ADMIN_PEPE_REAL_ENABLED!=='false';
function num(v,name,min,max,integer=false){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v)))throw safe(name+' inválido.');return v;}
function settings(b={}){
 const c={symbol:require('./gridSpot').symbol(b.symbol||SYMBOL),currency:b.currency,initial:num(b.initial,'Capital inicial',1,1000000),reserve:num(b.reserve,'Reserva',1,1000000),drop:num(b.drop,'Queda para liberar reserva (%)',.5,40),down:num(b.down,'Faixa inferior (%)',1,50),up:num(b.up,'Faixa superior (%)',1,50),grids:num(b.grids,'Grades',4,20,true),fee:num(b.fee,'Taxa estimada (%)',.01,1),target:num(b.target,'Meta diária (%)',.1,10),stop:b.stop===0?0:num(b.stop,'Limite de perda total (%)',.1,50),maxAtr:num(b.maxAtr,'ATR máximo (%)',.1,15),rsiMin:num(b.rsiMin,'RSI mínimo',1,90),rsiMax:num(b.rsiMax,'RSI máximo',10,99),trend:b.trend};
 if(!['BRL','USDT'].includes(c.currency)||!['not-bearish','bullish','any'].includes(c.trend)||c.drop>=c.down||c.rsiMin>=c.rsiMax||c.initial+c.reserve>1000000)throw safe('Confira moeda, faixa, queda, filtros e capital total.');
 if(b.adaptive===true){c.adaptive=true;c.protectMin=num(b.protectMin??.2,'Margem de proteção (%)',.05,2);}
 else if(b.adaptive!==undefined&&b.adaptive!==false)throw safe('Modo adaptativo inválido.');
 if(b.dynamicRange===true){if(!range.valid(b.rangeInterval))throw safe('Período da faixa dinâmica inválido.');c.dynamicRange=true;c.rangeInterval=b.rangeInterval;}
 else if(b.dynamicRange!==undefined&&b.dynamicRange!==false)throw safe('Faixa dinâmica inválida.');
 if(b.rotation===true){c.rotation=true;c.rotationMinCap=num(b.rotationMinCap??1e9,'Capitalização mínima (USD)',1e9,1e12);}
 else if(b.rotation!==undefined&&b.rotation!==false)throw safe('Rotação inválida.');
 return c;
}
function config(b,fx){
 const c=settings(b),rate=c.currency==='BRL'?fx:1;
 if(!Number.isFinite(rate)||rate<=0)throw safe('Cotação BRL indisponível; use USDT ou tente novamente.',503);
 return {mode:'real',symbol:c.symbol,capital:(c.initial+c.reserve)/rate,down:c.down,up:c.up,grids:c.grids,fee:c.fee,stop:c.stop,target:0,trail:0,trailStart:0,rangeMode:'percent',lab:{settings:c,initial:c.initial/rate,reserve:c.reserve/rate,fx:c.currency==='BRL'?rate:null}};
}
const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;
function ema(a,n){let v=mean(a.slice(0,n));for(const x of a.slice(n))v+=(x-v)*2/(n+1);return v;}
function study(rows,time){
 const end=Math.floor(time/1000),c=rows.filter(b=>Number.isInteger(b.time)&&b.time+SPAN<=end).slice(-WARMUP);
 if(c.length<WARMUP||end-c.at(-1).time>SPAN*2||c.some((b,i)=>!['open','high','low','close'].every(k=>Number.isFinite(Number(b[k]))&&Number(b[k])>0)||Number(b.high)<Math.max(Number(b.open),Number(b.close),Number(b.low))||Number(b.low)>Math.min(Number(b.open),Number(b.close))||(i&&b.time-c[i-1].time!==SPAN)))throw safe('Histórico do par de 5 min incompleto ou desatualizado.',503);
 const p=c.map(b=>Number(b.close)),last=p.at(-1),fast=ema(p,9),slow=ema(p,21),g=[],l=[],tr=[];
 for(let i=1;i<c.length;i++){const d=p[i]-p[i-1],h=Number(c[i].high),lo=Number(c[i].low);g.push(Math.max(0,d));l.push(Math.max(0,-d));tr.push(Math.max(h-lo,Math.abs(h-p[i-1]),Math.abs(lo-p[i-1])));}
 function w(a){let v=mean(a.slice(0,14));for(const x of a.slice(14))v=(v*13+x)/14;return v;}
 const gain=w(g),loss=w(l),rsi=loss===0?gain===0?50:100:100-100/(1+gain/loss),atr=w(tr)/last*100,recent=c.slice(-48),prior=c.slice(-21,-1),vol=Number(c.at(-1).volume),volBase=mean(prior.map(b=>Number(b.volume)));
 return {at:(c.at(-1).time+SPAN)*1000,last,ema9:fast,ema21:slow,rsi,atr,trend:fast>slow*1.001?'bullish':fast<slow*.999?'bearish':'neutral',support:Math.min(...recent.map(b=>Number(b.low))),resistance:Math.max(...recent.map(b=>Number(b.high))),volumeRatio:volBase>0&&Number.isFinite(vol)?vol/volBase:null};
}
function gate(c,a,time){
 if(!a||!Number.isFinite(a.at)||a.at>time||time-a.at>SPAN*1000||![a.rsi,a.atr].every(Number.isFinite))return 'Aguardando candles fechados recentes';
 if(a.rsi<c.rsiMin||a.rsi>c.rsiMax)return 'RSI fora da faixa configurada';
 if(a.atr>c.maxAtr)return 'Volatilidade (ATR) acima do limite';
 if(c.trend==='bullish'&&a.trend!=='bullish'||c.trend==='not-bearish'&&a.trend==='bearish')return 'Tendência não atende ao filtro';
 return null;
}
function budgets(c,slots,start){
 const trigger=start*(1-c.lab.settings.drop/100),groups=slots.map(x=>x.low<trigger?'reserve':'initial'),initial=groups.filter(x=>x==='initial').length,reserve=groups.length-initial;
 if(!initial||!reserve)throw safe('A queda deve separar pelo menos uma grade inicial e uma grade de reserva. Ajuste faixa, queda ou quantidade.');
 return {trigger,groups,budgets:groups.map(g=>g==='initial'?c.lab.initial*.98/initial:c.lab.reserve*.98/reserve)};
}
function update(s,a,time){
 if(!s.config.lab)return null;
 const cfg=s.config.lab.settings,l=s.lab;
 l.study=a||null;adaptive.update(s,a,time);l.buyBlocked=gate(cfg,a,time);
 if(l.defense?.buyPaused)l.buyBlocked=l.defense.reason;
 if(!l.released&&s.price<=l.trigger&&!l.buyBlocked){l.released=true;l.releasedAt=time;}
 const day=dayKey(time);if(l.day!==day){l.day=day;l.dayStart=s.equity;l.dayStartedAt=time;}
 l.dayReturn=l.dayStart>0?(s.equity/l.dayStart-1)*100:null;
 return l.dayReturn!==null&&l.dayReturn>=cfg.target?'DAILY_TARGET':null;
}
const eligible=(s,x)=>!s.config.lab||(!s.rotation?.pauseBuys&&!s.lab.buyBlocked&&(!range.enabled(s)||!['unavailable','canceling'].includes(s.lab.range?.status))&&(x.tranche!=='reserve'||s.lab.released));
function qualification(s,c,now=Date.now()){
 // Requires actual time observed in a paper session, not merely elapsed wall clock or historical replay.
 return !!s&&!s.archivedAt&&!s.rotation&&!c.rotation&&s.mode==='paper'&&['RUNNING','STOPPED','DAILY_TARGET','STOP_LOSS'].includes(s.status)&&JSON.stringify(settings(s.config.lab.settings))===JSON.stringify(c)&&s.observations>=60&&s.observedMs>=1800000&&now-s.lastTime<86400000&&s.lastTime<=now&&s.buys>(s.qualificationBuys||0);
}
module.exports={SYMBOL,SPAN,WARMUP,owner,canReal,settings,config,study,gate,budgets,update,eligible,qualification};
