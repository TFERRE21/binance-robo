'use strict';
// Paper-only fixed arithmetic Spot grid. No keys, private APIs or order endpoints.
// Prices sampled from public market data; fills are modeled, never exchange executions.
const {validSymbol}=require('./spotMarketData');
const fail=message=>Object.assign(new Error(message),{safe:true,status:400});
function numeric(v,name,min,max,integer=false){
  if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v)))throw fail(name+' inválido.');
  return v;
}
function symbol(v='BTCUSDT'){
  if(typeof v!=='string'||!validSymbol(v)||!v.endsWith('USDT')||v==='USDT')throw fail('Selecione um par Spot com USDT.');
  return v;
}
function config(body={}){
  if(body.mode!=='paper')throw fail('Somente simulação está disponível nesta versão.');
  const c={mode:'paper',symbol:symbol(body.symbol),rangeMode:body.rangeMode==='price'?'price':'percent',capital:numeric(body.capital,'Capital virtual',10,1000000),
    down:numeric(body.down,'Faixa inferior (%)',0.5,50),up:numeric(body.up,'Faixa superior (%)',0.5,100),
    grids:numeric(body.grids,'Quantidade de grids',2,100,true),fee:numeric(body.fee,'Taxa por operação (%)',0,1)/100,
    stop:numeric(body.stop,'Stop loss (%)',0,99),target:numeric(body.target,'Meta de lucro (%)',0,500),
    trail:numeric(body.trail,'Recuo de proteção (%)',0,50),trailStart:numeric(body.trailStart,'Ativação da proteção (%)',0,500),
    stopPrice:numeric(body.stopPrice??0,'Preço de stop',0,100000000),targetPrice:numeric(body.targetPrice??0,'Preço de take profit',0,100000000)};
  if(c.trail>0&&c.trailStart<=0)throw fail('Defina lucro de ativação positivo para usar proteção de recuo.');
  if(c.rangeMode==='price'){
    c.rangeLow=numeric(body.rangeLow,'Preço mínimo',1e-12,100000000);
    c.rangeHigh=numeric(body.rangeHigh,'Preço máximo',1e-12,100000000);
    if(c.rangeLow>=c.rangeHigh)throw fail('Preço mínimo deve ser menor que o máximo.');
    checkSpacing(c.rangeLow,c.rangeHigh,c.grids,c.fee);
  }else checkSpacing(100-c.down,100+c.up,c.grids,c.fee);
  return c;
}
function checkSpacing(lower,upper,grids,fee){
  const step=(upper-lower)/grids;
  if(1+step/(upper-step)<=(1+fee)/(1-fee))throw fail('Espaçamento insuficiente para cobrir as duas taxas estimadas por ciclo.');
}
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>0;
function priceCheck(price,time){if(!positive(price)||!Number.isSafeInteger(time)||time<=0)throw fail('Cotação inválida.');}
function event(s,side,reason,price,qty,fee,time,profit=null){
  s.tradeCount++;if(side==='BUY')s.buys++;else s.sells++;
  s.events.push({side,reason,price,qty,fee,time,profit});if(s.events.length>(s.eventLimit||150))s.events.shift();
}
function mark(s,price,time){
  s.price=price;s.lastTime=time;
  s.base=s.slots.reduce((sum,x)=>sum+(x.qty||0),0);
  s.equity=s.cash+s.base*price*(1-s.config.fee);
  s.pnl=s.equity-s.config.capital;
  s.roi=100*s.pnl/s.config.capital;
  s.peak=Math.max(s.peak,s.equity);
  s.drawdown=Math.max(s.drawdown,100*(s.peak-s.equity)/s.peak);
  s.buyHold=s.config.capital/(s.startPrice*(1+s.config.fee))*price*(1-s.config.fee)-s.config.capital;
  if(s.points.at(-1)?.time===time)s.points.pop();s.points.push({time,price,equity:s.equity});if(s.points.length>180)s.points.shift();
}
function buy(s,slot,price,time,initial=false){
  // Each slot has exactly one independent capital allocation. No borrowed funds.
  const cost=slot.budget,qty=cost/(price*(1+s.config.fee)),fee=qty*price*s.config.fee;
  if(s.cash+1e-8<cost)return;
  s.cash-=cost;s.fees+=fee;slot.qty=qty;slot.cost=cost;slot.initial=initial;
  event(s,'BUY',initial?'INITIAL':'GRID',price,qty,fee,time);
}
function sell(s,slot,price,time,reason){
  const qty=slot.qty;if(!qty)return;
  const fee=qty*price*s.config.fee,proceeds=qty*price-fee,pnl=proceeds-slot.cost;
  s.cash+=proceeds;s.fees+=fee;s.realized+=pnl;
  if(reason==='GRID'){s.cycles++;if(!slot.initial){s.gridProfit+=pnl;s.completedGridCycles++;}}
  event(s,'SELL',reason,price,qty,fee,time,pnl);
  slot.qty=0;slot.cost=0;slot.initial=false;
}
function init(c,price,time){
  priceCheck(price,time);
  if(c.stopPrice>0&&c.stopPrice>=price)throw fail('Preço de stop deve ser inferior ao preço inicial.');
  if(c.targetPrice>0&&c.targetPrice<=price)throw fail('Preço de take profit deve ser superior ao preço inicial.');
  const lower=c.rangeMode==='price'?c.rangeLow:price*(1-c.down/100),upper=c.rangeMode==='price'?c.rangeHigh:price*(1+c.up/100),step=(upper-lower)/c.grids;
  if(price<=lower||price>=upper)throw fail('O preço inicial deve estar dentro da faixa do grid.');
  const s={config:c,status:'RUNNING',startPrice:price,startedAt:time,lastTime:time,lower,upper,
    price,cash:c.capital,base:0,equity:c.capital,pnl:0,roi:0,peak:c.capital,drawdown:0,
    fees:0,realized:0,gridProfit:0,cycles:0,completedGridCycles:0,buyHold:0,tradeCount:0,buys:0,sells:0,events:[],points:[],slots:[]};
  for(let i=0;i<c.grids;i++){
    const slot={low:lower+i*step,high:lower+(i+1)*step,budget:c.capital/c.grids,qty:0,cost:0,initial:false};
    s.slots.push(slot);
    // Virtual initial base inventory supports sell orders strictly above start.
    if(slot.high>price&&slot.low>=price-step*1e-8)buy(s,slot,price,time,true);
  }
  mark(s,price,time);return s;
}
function finish(s,reason,price,time){
  for(const slot of s.slots)sell(s,slot,price,time,reason);
  s.status=reason;s.endedAt=time;
  mark(s,price,time);return s;
}
function advance(state,price,time){
  priceCheck(price,time);
  const s=structuredClone(state);
  if(s.status!=='RUNNING'||time<=s.lastTime)return s;
  const previous=s.price;
  // Fill only limits crossed between sampled prices. No intrabar price path is invented.
  if(price<previous){
    for(const slot of [...s.slots].reverse())if(!slot.qty&&previous>=slot.low&&price<=slot.low)buy(s,slot,slot.low,time);
  }else if(price>previous){
    for(const slot of s.slots)if(slot.qty&&previous<=slot.high&&price>=slot.high)sell(s,slot,slot.high,time,'GRID');
  }
  mark(s,price,time);
  const {stop,target,trail,trailStart,capital}=s.config;
  if((stop>0&&s.roi<=-stop)||(s.config.stopPrice>0&&price<=s.config.stopPrice))return finish(s,'STOP_LOSS',price,time);
  if((target>0&&s.roi>=target)||(s.config.targetPrice>0&&price>=s.config.targetPrice))return finish(s,'TAKE_PROFIT',price,time);
  if(trail>0&&100*(s.peak-capital)/capital>=trailStart&&100*(s.peak-s.equity)/s.peak>=trail)return finish(s,'TRAILING_STOP',price,time);
  return s;
}
function stop(state,time=Date.now()){
  const s=structuredClone(state);if(s.status!=='RUNNING')return s;
  // Pause at last observed price, no made-up execution on manual stop.
  s.status='STOPPED';s.endedAt=time;return s;
}
function backtest(c,candles){
  const valid=candles.filter(x=>Number.isSafeInteger(x.time)&&positive(Number(x.close))).sort((a,b)=>a.time-b.time);
  if(valid.length<2)throw fail('Histórico insuficiente para simular.');
  let s=init(c,Number(valid[0].close),valid[0].time*1000);
  for(const bar of valid.slice(1)){
    s=advance(s,Number(bar.close),bar.time*1000);
    if(s.status!=='RUNNING')break;
  }
  if(s.status==='RUNNING'){s.status='BACKTEST_END';s.endedAt=s.lastTime;}
  return s;
}
module.exports={symbol,config,init,advance,stop,backtest};
