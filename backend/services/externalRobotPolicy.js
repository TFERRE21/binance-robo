const safe=message=>Object.assign(Error(message),{safe:true});
const number=(v,min,max,label,integer=false)=>{
  const x=Number(v);
  if(v===null||v===''||!Number.isFinite(x)||x<min||x>max||integer&&!Number.isInteger(x))throw safe(label+' inválido.');
  return x;
};
const versions=['basico','medio','premium','avancado','elite'];
const intervals={'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'1h30':5400000,'2h':7200000,'2h30':9000000};
const liveAllowed=()=>String(process.env.EXTERNAL_SPOT_LIVE||'').toLowerCase()==='true';
function validateConfig(body,plan,robotId){
  robotId=number(robotId,1,5,'Robô',true);
  if(!plan||robotId>plan.maxRobots)throw safe('Robô não disponível no seu plano.');
  const strategy=body.strategy==='rapido'?'rapido':versions[robotId-1];
  if((strategy==='rapido'?2:robotId)>plan.strategyLevel)throw safe('Estratégia não disponível no seu plano.');
  if(!Object.hasOwn(intervals,body.interval))throw safe('Intervalo inválido.');
  const mode=body.mode==='live'?'live':body.mode==='paper'?'paper':null;
  if(!mode)throw safe('Selecione simulação ou real.');
  if(mode==='live'&&!liveAllowed())throw safe('Operações reais multicorretoras ainda não liberadas pelo administrador.');
  const stop=number(body.stopLoss,0,99,'Stop Loss');
  if(stop>0&&!plan.stopLoss)throw safe('Stop Loss não disponível no seu plano.');
  return {robotId,strategy,mode,interval:body.interval,capital:number(body.capital,1,1000000,'Capital USDT'),entryPercent:number(body.entryPercent,.01,100,'Entrada percentual'),takeProfit:number(body.takeProfit,.01,100,'Take Profit'),stopLoss:stop,maxOperations:number(body.maxOperations,1,plan.maxOperations,'Operações',true),maxCoins:number(body.maxCoins,1,plan.maxCoins,'Moedas',true)};
}
// Capital configured is a hard concurrent exposure cap, including unresolved buys.
function budget(capital,invested,free,entryPercent,slots){
  return Math.max(0,Math.min(capital-invested,free)*entryPercent/100/Math.max(1,slots)*.995);
}
function settleBuy(order){
  if(!order||order.state==='open')return null;
  if(order.qty===0)return {status:'REJECTED',quantity:0,spent:0,price:0};
  if(order.qty<=order.baseFee||order.cost<=0)throw safe('Compra sem quantidade líquida confirmada.');
  return {status:'OPEN',quantity:order.qty-order.baseFee,spent:order.cost+order.quoteFee,price:order.cost/order.qty};
}
function settleSell(order,position){
  if(!order||order.state==='open')return null;
  const remaining=Number(position.remaining),sold=order.qty+order.baseFee;
  if(sold>remaining+Math.max(1e-12,remaining*1e-9))throw safe('Venda maior que a quantidade registrada; revisão necessária.');
  return {remaining:Math.max(0,remaining-sold),proceeds:Number(position.proceeds)+order.cost-order.quoteFee};
}
module.exports={safe,validateConfig,versions,intervals,liveAllowed,budget,settleBuy,settleSell};
