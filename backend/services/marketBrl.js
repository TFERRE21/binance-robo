'use strict';
// Convert displayed estimates, never change the amount/price sent to exchanges.
const BRIDGES=['USDT','USDC','USD','BTC','ETH','EUR','BNB'];
function buildRates(primary,binance=[],exchange='binance'){
  const graph=new Map();
  function add(a,b,rate,source){if(!graph.has(a))graph.set(a,new Map());if(!graph.get(a).has(b))graph.get(a).set(b,{rate,source});}
  for(const [list,source] of [[primary,exchange],[binance,'binance']])for(const p of list||[]){const n=Number(p.ticker?.last);if(!Number.isFinite(n)||n<=0)continue;add(p.base,p.quote,n,source);add(p.quote,p.base,1/n,source);}
  const result=Object.create(null);result.BRL={rate:1,source:'BRL'};
  for(const a of graph.keys()){
    if(a==='BRL')continue;
    const first=graph.get(a),direct=first.get('BRL');
    if(direct){result[a]=direct;continue;}
    for(const bridge of BRIDGES){
      if(a===bridge)continue;const b=first.get(bridge),c=graph.get(bridge)?.get('BRL');if(!b||!c)continue;
      const rate=b.rate*c.rate;if(Number.isFinite(rate)&&rate>0){result[a]={rate,source:b.source===c.source?b.source:b.source+' + '+c.source};break;}
    }
  }
  return result;
}
module.exports={buildRates};
