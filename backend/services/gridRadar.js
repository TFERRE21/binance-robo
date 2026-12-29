'use strict';
// Public quotation screening. No credentials, orders, or forward-looking return score.
const {safe}=require('./spotMarketData');
const preview=require('../../publico/js/grid-preview'),{screen}=require('../../publico/js/grid-pairs');
function number(v){return v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;}
function input(b={}){
 const {currency,amount,grids,width,fee}=b;
 if(!['BRL','USDT'].includes(currency)||typeof amount!=='number'||!Number.isFinite(amount)||amount<=0||amount>1000000||
   !Number.isInteger(grids)||grids<2||grids>20||typeof width!=='number'||!Number.isFinite(width)||width<.5||width>50||
   typeof fee!=='number'||!Number.isFinite(fee)||fee<0||fee>1)throw safe('Confira o capital, moeda, faixa, taxa e quantidade de grids (2 a 20).');
 return {currency,amount,grids,width,fee};
}
function classify(p,c,capital){
 const t=p.ticker||{},price=number(t.last),high=number(t.high),low=number(t.low),change=number(t.change),volume=number(t.volume);
 const range=high!==null&&low!==null&&low>0&&high>=low?(high/low-1)*100:null;
 const fit=preview.affordability(c,p,capital,price);
 return {symbol:p.id,base:p.base,price,change,range24h:range,volume:volume!==null&&volume>=0?volume:null,high,low,
  quality:screen({price,high,low,change,volume,limit:p.limit},c),minOrder:number(p.minCost),lower:price>0?price*(1-c.down/100):null,upper:price>0?price*(1+c.up/100):null,fit:fit.status,reason:fit.reason};
}
async function scan(body,market){
 const q=input(body),[catalog,fx]=await Promise.all([market.catalog('binance'),market.ticker('binance','USDTBRL').then(t=>{const x=number(t.last);return x>0?x:null;}).catch(()=>null)]);
 if(q.currency==='BRL'&&fx===null)throw safe('Cotação USDT/BRL indisponível. Informe o capital em USDT ou consulte novamente.',503);
 const capital=q.currency==='BRL'?q.amount/fx:q.amount;
 if(!Number.isFinite(capital)||capital>1000000)throw safe('Capital acima do limite de análise de 1.000.000 USDT.');
 const c={mode:'paper',rangeMode:'percent',capital,grids:q.grids,down:q.width,up:q.width,fee:q.fee};
 const rows=catalog.filter(p=>p.quote==='USDT'&&p.limit===true).map(p=>classify(p,c,capital));
 if(!rows.length||!rows.some(r=>r.price>0))throw safe('Cotações Spot indisponíveis. Tente novamente.',503);
 return {settings:q,capital,brlRate:fx,asOf:new Date().toISOString(),rows};
}
module.exports={input,classify,scan};
