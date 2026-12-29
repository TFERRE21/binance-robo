'use strict';
// Deterministic, explainable defense. Public prices only; no order APIs.
const PAIRS=['PEPEUSDT','BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT'];
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const positive=v=>finite(v)&&v>0;
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const pct=(v,b)=>100*(v/b-1);
function features(rows,time,span=60,quote=null){
 if(quote!==null&&!positive(quote))return null;
 const end=Math.floor(time/1000),c=(rows||[]).filter(r=>Number.isInteger(r.time)&&r.time+span<=end).slice(-7);
 if(c.length!==7||end-c.at(-1).time>=span*3||c.some((r,i)=>!positive(Number(r.close))||i&&r.time-c[i-1].time!==span))return null;
 const values=c.map(r=>Number(r.close)),last=values.at(-1),price=positive(quote)?quote:last;
 return {at:(c.at(-1).time+span)*1000,price,one:pct(price,values.at(-2)),three:pct(price,values.at(-4)),five:pct(price,values.at(-6)),live:pct(price,last)};
}
const pairsFor=(symbol=PAIRS[0])=>[...new Set([symbol,...PAIRS.slice(1)])];
function signal(feat,time,span=60,symbol=PAIRS[0]){
 const names=pairsFor(symbol),pairs=Object.fromEntries(names.map(k=>[k,feat?.[k]||null])),fresh=x=>x&&[x.one,x.three,x.five,x.live,x.at].every(finite)&&x.at<=time&&time-x.at<=span*2000;
 if(!names.every(k=>fresh(pairs[k])))return {level:'unavailable',at:time,span,reason:'Dados do par, BTC ou mercado incompletos.',pepe:pairs[symbol],btc:pairs.BTCUSDT,breadth:null,average:null};
 const pepe=pairs[symbol],btc=pairs.BTCUSDT,alts=PAIRS.slice(2).map(k=>pairs[k]),breadth=alts.filter(x=>x.three<-.35).length,average=alts.reduce((n,x)=>n+x.three,0)/alts.length;
 // For 5-min historical replay, widen thresholds to avoid calling the longer interval 1 minute.
 const scale=span===60?1:Math.sqrt(span/60),warnings=[];
 if(btc.one<=-.40*scale||btc.three<=-.75*scale||btc.live<=-.30*scale)warnings.push('BTC em queda rápida');
 if(pepe.one<=-1.20*scale||pepe.three<=-2*scale||pepe.live<=-.90*scale)warnings.push(symbol.replace(/USDT$/,'')+' em queda rápida');
 if(breadth>=2&&average<=-.65*scale)warnings.push('Pressão de venda em ETH, SOL e BNB');
 const caution=!warnings.length&&(btc.three<=-.30*scale||pepe.three<=-.8*scale||breadth>=2&&average<=-.35*scale);
 return {level:warnings.length?'defense':caution?'caution':'normal',at:time,span,reason:warnings.join(' · ')||(caution?'Força de compra diminuindo':'Sem gatilho de queda rápida'),pepe,btc,breadth,average};
}
function append(s,kind,time,extra={}){
 if(!s.lab)return;
 const a=s.lab.actions||(s.lab.actions=[]);
 a.push({kind,time,...extra});if(a.length>120)a.shift();
}
function enabled(s){return s.config.lab?.settings?.adaptive===true;}
function update(s,analysis,time){
 if(!enabled(s))return;
 const l=s.lab,m=analysis?.market,previous=l.defense?.level;
 const valid=m&&finite(m.at)&&m.at<=time&&time-m.at<=60000&&['normal','caution','defense','unavailable'].includes(m.level);
 // Historical input is delivered at the observation time. No live data inserted in replay.
 const level=valid?m.level:'unavailable',reason=valid?m.reason:'Aguardando análise de mercado atualizada';
 if(level==='defense')l.defenseUntil=time+120000;
 const holding=level==='normal'||level==='caution'?time<(l.defenseUntil||0):false;
 const effective=holding?'cooldown':level;
 l.defense={level:effective,reason:holding?'Aguardando confirmação de recuperação do mercado':reason,at:valid?m.at:null,buyPaused:effective!=='normal',reprice:level==='defense',market:valid?m:null};
 if(previous!==effective)append(s,'SIGNAL',time,{level:effective,reason:l.defense.reason});
}
// Protective limit is never below the remaining estimated cost basis + fee/rounding buffer.
// It is an attempt at a profitable exit, NOT a guarantee of execution or net profit.
function target(s,slot,tick){
 if(!enabled(s)||!s.lab.defense?.reprice||!positive(s.price)||!positive(slot.qty)||!positive(slot.cost)||!positive(Number(tick)))return null;
 const step=Number(tick),old=Number(slot.order?.side==='SELL'?slot.order.price:slot.sellPrice);
 if(!positive(old))return null;
 const fee=Math.max(s.config.fee,.001)+.001,margin=s.config.lab.settings.protectMin/100;
 // Conservatively include the entire valued fees in other assets; never assume those fees are zero if unknown.
 const other=s.otherFeeValue??0;if(!finite(other)||other<0)return null;
 const floor=(slot.cost/slot.qty+other/(slot.qty*.99))*(1+margin)/(1-fee);
 // Keep a limit near the quote, but above the minimum. Use ceil to avoid undercutting cost.
 const minTicks=Math.ceil(floor/step+1e-9),nearTicks=Math.floor(s.price*.999/step),ticks=Math.max(minTicks,nearTicks);
 const value=ticks*step;
 if(!Number.isSafeInteger(ticks)||!positive(value)||value>s.price||value>=old-step/2||value<floor)return null;
 const precision=String(tick).includes('.')?String(tick).split('.')[1].length:0;
 const available=slot.qty-(slot.order?.side==='SELL'?Number(slot.order.filled||0):0),lot=Number(s.lab.lotStep||1);
 if(!positive(available)||!positive(lot)||Math.floor(available*.98/lot)*lot*value<Number(s.lab.minCost||0))return null;
 return value.toFixed(Math.min(18,precision));
}
function safeParams(settings,analysis){
 const atr=analysis?.atr;if(!positive(atr))return null;
 const pressure=analysis.market?.level!=='normal',down=Math.round(clamp(atr*(pressure?12:9),8,30)*10)/10,up=Math.round(clamp(atr*6,4,18)*10)/10;
 return {...settings,adaptive:true,protectMin:settings.protectMin??.2,down,up,drop:Math.round(down*.45*10)/10,grids:pressure?6:8,maxAtr:Math.round(clamp(atr*1.6,1,8)*10)/10,rsiMin:30,rsiMax:65,trend:pressure?'bullish':'not-bearish'};
}
module.exports={PAIRS,pairsFor,features,signal,append,enabled,update,target,safeParams};
