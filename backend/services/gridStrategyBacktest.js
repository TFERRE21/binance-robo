'use strict';
// This module has no access to accounts, order APIs, database or real grid execution.
const grid=require('./gridSpot'),{safe,INTERVALS}=require('./spotMarketData');
const PERIODS=Object.freeze({'24h':{interval:'5m',count:289},'7d':{interval:'15m',count:673},'30d':{interval:'1h',count:721},'90d':{interval:'4h',count:541}});
function input(body={}){
 if(!body||typeof body!=='object'||Array.isArray(body)||(body.mode!==undefined&&body.mode!=='paper'))throw safe('Somente simulação histórica.');
 const currency=body.currency,period=body.period;if(!['BRL','USDT'].includes(currency)||!Object.hasOwn(PERIODS,period))throw safe('Selecione moeda do investimento e período.');
 const amount=body.amount;if(typeof amount!=='number'||!Number.isFinite(amount)||amount<=0||amount>10000000)throw safe('Informe um investimento virtual válido.');
 if(body.autoGrids!==undefined&&typeof body.autoGrids!=='boolean')throw safe('Configuração de grades inválida.');
 const options={symbol:grid.symbol(body.symbol),rangeMode:body.rangeMode==='price'?'price':'percent',rangeLow:body.rangeLow,rangeHigh:body.rangeHigh,down:body.down,up:body.up,grids:body.grids,fee:body.fee,stop:body.stop??0,target:body.target??0};
 return {currency,period,amount,autoGrids:body.autoGrids===true,options};
}
function setup(request,fx,min=0,max=0){
 const capital=request.currency==='BRL'?request.amount/fx:request.amount;
 const make=grids=>grid.config({...request.options,grids,mode:'paper',capital,trail:0,trailStart:0});
 if(!request.autoGrids)return make(request.options.grids);
 // Start from the illustrative default and reduce the number of levels only as needed for funding and fee spacing.
 let lastError;for(let n=8;n>=2;n--){try{const c=make(n),cost=c.capital/n/(1+c.fee);if(min>0&&cost<min)continue;if(max>0&&cost>max)continue;return c;}catch(e){if(!e.safe)throw e;lastError=e;}}
 if(lastError)throw lastError;
 throw safe('O capital virtual não comporta pelo menos 2 grids nos limites atuais de ordem. Aumente o capital ou ajuste a configuração.');
}
function positive(x){return x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))&&Number(x)>0;}
function run(c,bars,interval){
 const step=INTERVALS[interval];if(!step||bars.length<2||bars.some((b,i)=>!Number.isSafeInteger(b.time)||!['open','high','low','close'].every(k=>positive(b[k]))||Number(b.high)<Math.max(Number(b.open),Number(b.close),Number(b.low))||Number(b.low)>Math.min(Number(b.open),Number(b.close))||(i>0&&b.time-bars[i-1].time!==step)))throw safe('Histórico inválido ou com lacunas.',422);
 // Start exactly at first closed bar price. OHLC is presented for context, not used to invent intrabar path.
 const chart=bars.map(b=>({time:(b.time+step)*1000,open:Number(b.open),high:Number(b.high),low:Number(b.low),close:Number(b.close)}));
 const first=chart[0];let s=grid.init(c,first.close,first.time);s.eventLimit=250;
 const series=[],trades=[],markers=[];let count=0;
 function capture(){
  series.push({time:s.lastTime,equity:s.equity,price:s.price,roi:s.roi});
  const added=s.tradeCount-count;
  if(added>0){if(added>s.events.length)throw Error('Inconsistent simulation events');const events=s.events.slice(-added);trades.push(...events);if(trades.length>500)trades.splice(0,trades.length-500);
   for(const side of ['BUY','SELL']){const group=events.filter(e=>e.side===side);if(group.length)markers.push({time:s.lastTime,side,count:group.length,price:group.reduce((sum,e)=>sum+e.price,0)/group.length});}
   count=s.tradeCount;}
 }
 capture();
 for(const b of chart.slice(1)){if(s.status!=='RUNNING')break;s=grid.advance(s,b.close,b.time);capture();}
 if(s.status==='RUNNING'){s.status='BACKTEST_END';s.endedAt=s.lastTime;}
 const finalExitFee=s.base*s.price*c.fee;
 // Price chart intentionally retains full requested window even after a virtual stop; equity ends at stop.
 return {state:{...s,events:undefined,points:undefined,slots:undefined,eventLimit:undefined},chart,series,trades,markers,finalExitFee,feesIncludingVirtualExit:s.fees+finalExitFee,from:chart[0].time,to:chart.at(-1).time,observations:chart.length,interval};
}
async function context(request,market){
 const period=PERIODS[request.period],p=await market.market('binance',request.options.symbol);
 if(p.quote!=='USDT'||p.limit!==true)throw safe('Selecione um par Spot USDT com ordens limite disponíveis.');
 const fx=await market.ticker('binance','USDTBRL').then(t=>positive(t.last)?Number(t.last):null).catch(()=>null);
 if(request.currency==='BRL'&&fx===null)throw safe('Cotação USDT/BRL indisponível. Tente novamente ou informe o capital em USDT.',503);
 return {period,fx,min:Number(p.minCost||0),max:Number(p.maxCost||0)};
}
function checkedSetup(request,fx,min,max){
 const config=setup(request,fx,min,max),perGrid=config.capital/config.grids/(1+config.fee);
 if(min>0&&perGrid<min)throw safe('Capital por grid abaixo do mínimo atual da Binance ('+min+' USDT). Reduza as grades ou aumente o capital virtual.');
 if(max>0&&perGrid>max)throw safe('Capital por grid acima do máximo atual da Binance. Aumente as grades ou reduza o capital virtual.');
 return config;
}
async function simulate(body,market){
 const request=input(body),{period,fx,min,max}=await context(request,market),config=checkedSetup(request,fx,min,max);
 const bars=await market.binanceHistory(config.symbol,period.interval,period.count);
 if(bars.length!==period.count)throw safe('Histórico incompleto. Escolha outro período.',422);
 const result=run(config,bars,period.interval);
 return {...result,request:{currency:request.currency,amount:request.amount,period:request.period,autoGrids:request.autoGrids},brlRate:fx,orderMin:min>0?min:null,source:'Binance Spot · candles fechados'};
}
// Same closed price window, capital, fees and stop/target; each variation runs independently.
async function compare(body,market){
 const req=input(body);
 if(!req.autoGrids&&(!Number.isInteger(req.options.grids)||req.options.grids<2||req.options.grids>20))throw safe('Comparação disponível para 2 a 20 grids.');
 const {period,fx,min,max}=await context(req,market),base=req.options;
 const variants=[['Atual',req],['Menos grids',{...req,autoGrids:false,options:{...base,grids:4}}],['Mais grids',{...req,autoGrids:false,options:{...base,grids:12}}]];
 if(base.rangeMode==='percent')for(const width of [3,10])variants.push(['Faixa ±'+width+'%',{...req,options:{...base,down:width,up:width}}]);
 const bars=await market.binanceHistory(base.symbol,period.interval,period.count);
 if(bars.length!==period.count)throw safe('Histórico incompleto. Escolha outro período.',422);
 const seen=new Set(),results=[];
 for(const [label,variant] of variants){
  try{
   const c=checkedSetup(variant,fx,min,max),key=JSON.stringify(c);
   if(seen.has(key))continue;seen.add(key);
   const d=run(c,bars,period.interval),s=d.state;
   results.push({label,valid:true,config:{grids:c.grids,down:c.down,up:c.up,rangeMode:c.rangeMode,rangeLow:c.rangeLow,rangeHigh:c.rangeHigh},capital:c.capital,pnl:s.pnl,roi:s.roi,drawdown:s.drawdown,cycles:s.completedGridCycles,fees:d.feesIncludingVirtualExit,status:s.status,lastTime:s.lastTime});
  }catch(e){if(!e.safe)throw e;results.push({label,valid:false,reason:e.message});}
 }
 return {symbol:base.symbol,brlRate:fx,from:(bars[0].time+INTERVALS[period.interval])*1000,to:(bars.at(-1).time+INTERVALS[period.interval])*1000,observations:bars.length,results};
}
module.exports={PERIODS,input,setup,run,simulate,compare};
