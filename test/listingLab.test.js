'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
require.cache[require.resolve('../backend/services/db')]={exports:{query(){throw Error('No database in test');}}};
const rules=require('../backend/services/listingRules'),market=require('../backend/services/listingMarket'),real=require('../backend/services/gridSpotReal'),{createMarketData}=require('../backend/services/spotMarketData');
const raw={currency:'USDT',capital:1000,days:7,correction:10,rebound:2,target:5,trailing:true,activation:5,keep:50,stop:8,fee:.1,volume:1000000};
const time=1800000000000,first=time-2*3600000;
const bars=[100,105,110,106,101,97,94,90,89,90,91,93].map((v,i)=>({time:time/1000-(12-i)*300,open:v,high:v+1,low:v-1,close:v}));
const candidate={symbol:'NEWUSDT',ready:true,ask:93,bid:92.98,listedAt:first,correction:20,rebound:5,volume:2e6};
test('new listings: correction and two completed recovering candles, no old asset or illiquid signal',()=>{
 assert.equal(rules.assess(bars,{last:'93',volume:'2000000'},first,raw,time).ready,true);
 assert.equal(rules.assess(bars,{last:'93',volume:'2000000'},time-8*rules.DAY,raw,time).ready,false);
 assert.equal(rules.assess(bars,{last:'93',volume:'100'},first,raw,time).ready,false);
 assert.equal(rules.assess(bars,{last:'103',volume:'2000000'},first,raw,time).ready,false);
 assert.equal(rules.assess(bars.slice(0,-1),{last:'91',volume:'2000000'},first,raw,time).ready,false);
 assert.equal(rules.assess(bars.map((b,i)=>i===11?{...b,close:90}:b),{last:'90',volume:'2000000'},first,raw,time).ready,false);
});
test('paper waits for signal and a subsequent executable quote, then protects gains progressively',()=>{
 const s=rules.create(rules.config(raw,5.7,'paper'),time);
 rules.paperStep(s,null,null,time+15000);assert.equal(s.buys,0);assert.equal(s.config.symbol,rules.AUTO);
 rules.paperStep(s,candidate,null,time+30000);assert.equal(s.buys,0);assert.equal(s.listing.stage,'ENTRY_PENDING');
 rules.paperStep(s,candidate,{ask:93,bid:92.98},time+45000);assert.equal(s.buys,1);
 const x=s.slots[0],atRoi=p=>(s.config.capital*(1+p/100)-x.cash)/(x.qty*(1-s.config.fee));
 for(let i=1;i<=120;i++)rules.paperStep(s,null,{bid:atRoi(1)},time+45000+i*15000);
 rules.paperStep(s,null,{bid:atRoi(5.01)},time+1860000);assert.ok(s.listing.protectedRoi>2.5&&s.listing.protectedRoi<2.51);
 rules.paperStep(s,null,{bid:atRoi(10.01)},time+1875000);assert.ok(s.listing.protectedRoi>5);
 const peak=s.listing.protectedRoi;
 rules.paperStep(s,null,{bid:atRoi(7)},time+1890000);assert.equal(s.listing.protectedRoi,peak);assert.equal(s.sells,0);
 rules.paperStep(s,null,{bid:atRoi(4.5)},time+1905000);assert.equal(s.status,'PROFIT_PROTECTION');assert.equal(s.sells,1);
 assert.equal(rules.qualify(s,raw,time+1905000),true);assert.equal(rules.qualify(s,{...raw,target:6},time+1905000),false);
});
test('optional stop, fixed target, and monotonic protection decisions',()=>{
 const s=rules.create(rules.config({...raw,stop:0},5.7,'paper'),time);s.roi=-30;assert.equal(rules.protect(s),null);
 s.roi=5;assert.equal(rules.protect(s),null);assert.equal(s.listing.protectedRoi,2.5);
 s.roi=10;rules.protect(s);assert.equal(s.listing.protectedRoi,5);s.roi=7;rules.protect(s);assert.equal(s.listing.protectedRoi,5);s.roi=4;assert.equal(rules.protect(s),'PROFIT_PROTECTION');
 const f=rules.create(rules.config({...raw,trailing:false},5.7,'paper'),time);f.roi=5;assert.equal(rules.protect(f),'TAKE_PROFIT');f.roi=-8;assert.equal(rules.protect(f),'STOP_LOSS');
 assert.throws(()=>rules.config({...raw,currency:'BRL'},null,'paper'),/Câmbio/);
});
test('first candle uses public Binance history with explicit start time',async()=>{
 let request;const m=createMarketData({fetcher:async u=>{request=new URL(u);return {ok:true,json:async()=>[[first,'1','2','.5','1','100']]};}});
 assert.equal(await m.firstBinanceCandle('NEWUSDT'),first);assert.equal(request.searchParams.get('startTime'),'0');assert.equal(request.searchParams.get('limit'),'1');assert.equal(request.searchParams.get('interval'),'1m');
});
test('real monitor waits, journals bounded IOC purchase, reconciles actual fill, and places a native protective sell',async()=>{
 const prev=process.env.ADMIN_USER_ID;process.env.ADMIN_USER_ID='7';const origO=market.opportunity,origQ=market.quote;
 const s=rules.create({...rules.config(raw,5.7,'real'),accountId:'47'},time);s.fingerprint='test';const row={id:'session',user_id:7,account_id:47,state:s};
 const p={id:'NEWUSDT',base:'NEW',quote:'USDT',limit:true,marketSell:true,stopMarket:true,tick:'0.01',step:'0.001',minQty:'0.001',maxQty:'100000',minCost:'5',minPrice:'0.01',maxPrice:'10000000'};
 let signal=null,submitted=[],records=[],order,fillQty='0',fillCost='0';
 market.opportunity=async()=>signal;market.quote=async()=>({bid:92.98,ask:93,price:93,spread:.02});
 const client={accountInfo:async()=>({canTrade:true,balances:[{asset:'USDT',free:'1000'},{asset:'NEW',free:'100'}]}),openOrders:async()=>[],order:async params=>{
  const j=records.at(-1).slots[0].order;assert.equal(j.clientId,params.newClientOrderId);submitted.push(params);
  order={symbol:params.symbol,side:params.side,clientOrderId:params.newClientOrderId,orderId:String(submitted.length),status:'NEW',origQty:params.quantity,price:params.price,stopPrice:params.stopPrice,executedQty:'0',cummulativeQuoteQty:'0'};
  return order;
 },getOrder:async()=>order,myTrades:async()=>[{orderId:'1',qty:fillQty,quoteQty:fillCost,commission:'.001'.replace(/^\./,'0.'),commissionAsset:'NEW',isBuyer:true}]};
 const deps={getAccount:async()=>({fingerprint:'test',client,permissions:async()=>({enableSpotAndMarginTrading:true})}),marketData:{market:async()=>p,ticker:async()=>({last:'93'})},access:async()=>({access_state:'PLANO_ATIVO'}),isEnabled:async()=>true,persist:async(_q,_r,v)=>records.push(structuredClone(v)),checkRisk:async()=>null,readActive:async()=>[row]};
 try{await real.poll(null,row,deps);assert.equal(submitted.length,0);
 signal=candidate;await real.poll(null,row,deps);assert.equal(submitted[0].side,'BUY');assert.equal(submitted[0].timeInForce,'IOC');assert.equal(s.buys,0);
 fillQty=order.origQty;fillCost=(Number(fillQty)*Number(order.price)).toFixed(8);order={...order,status:'FILLED',executedQty:fillQty,cummulativeQuoteQty:fillCost};
 await real.poll(null,row,deps);assert.equal(s.buys,1);assert.equal(submitted[1].side,'SELL');assert.equal(submitted[1].type,'STOP_LOSS');assert.ok(+submitted[1].stopPrice<93);assert.ok(+submitted[1].quantity<+fillQty);assert.equal(s.slots[0].order.status,'NEW');
 }finally{market.opportunity=origO;market.quote=origQ;if(prev===undefined)delete process.env.ADMIN_USER_ID;else process.env.ADMIN_USER_ID=prev;}
});
test('admin-only API and UI separate from public grid',()=>{
 const root=path.join(__dirname,'..');const read=p=>fs.readFileSync(path.join(root,p),'utf8');
 assert.match(read('backend/routes/listingLab.js'),/router\.use\(auth,[\s\S]*owner\.owner/);
 assert.match(read('backend/services/gridSpotReal.js'),/state->'config' \? 'listing'/);
 assert.match(read('publico/admin.html'),/href="\/admin-listagens\.html"/);
 assert.match(read('publico/admin-listagens.html'),/id="stopEnabled"/);
 assert.match(read('publico/js/admin-listagens.js'),/ATIVAR LISTAGENS REAL/);
});
