'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {build,readout,priceLine}=require('../publico/js/chart-trade-markers');
const {createTrader}=require('../backend/services/spotMarketOrders');
const T=1798131600;
test('trade markers are small, grouped by actual candle and side, and show weighted price outside the candles',()=>{
 const rows=[{time:T},{time:T+900},{time:T+2700}];
 const fill=(id,side,time,price,quantity)=>({id,side,time:time*1000,price,quantity});
 const fills=[fill('a','BUY',T+1,'0.001','1'),fill('b','BUY',T+2,'0.003','3'),fill('c','SELL',T+3,'0.004','2'),fill('a','BUY',T+1,'0.001','1'),fill('d','SELL',T+1805,'0.006','1'),fill('e','BUY',T-1,'0.001','1'),fill('f','SELL',T+3600,'0.006','1'),fill('g','BUY',T+900,'0','1'),fill('h','SELL',T+900,'0.002','2')];
 const x=build(fills,rows,'15m');
 assert.equal(x.visible.length,4);assert.deepEqual(x.markers.map(m=>[m.time,m.shape,m.text]),[[T,'arrowUp','2'],[T,'arrowDown',''],[T+900,'arrowDown','']]);
 assert.equal(x.byTime.get(T)[0].price,.0025);assert.equal(x.byTime.get(T)[1].price,'0.004');
 assert.match(readout(x,T,'USDT',String),/média pond.*0\.0025 USDT.*Venda executada.*0\.004 USDT/);
 assert.equal(readout(x,T+2700,'USDT',String),'');
 assert.ok(x.markers.every(m=>m.size===0.8&&m.color.startsWith('rgba')));
});
test('price lines preserve exact level, title and visibility with a thinner transparent color',()=>{
 const o=priceLine({price:0.00000394,color:'#15966c',title:'COMPRA',lineWidth:2,lineStyle:2,axisLabelVisible:true});
 assert.equal(o.price,.00000394);assert.equal(o.title,'COMPRA');assert.equal(o.lineWidth,1);assert.equal(o.color,'rgba(21,150,108,0.56)');assert.equal(o.axisLabelColor,'rgba(21,150,108,0.76)');assert.equal(o.axisLabelVisible,true);
});
test('Binance open order read returns both sides of real limit orders, excludes stops and closed orders, never writes',async()=>{
 const row={symbol:'XRPUSDT',type:'LIMIT',status:'NEW',price:'0.7565',origQty:'10',executedQty:'0'};
 const raw=[{...row,orderId:1,side:'BUY'},{...row,orderId:2,side:'SELL',status:'PARTIALLY_FILLED',executedQty:'2'},{...row,orderId:3,side:'SELL',type:'STOP_LOSS'},{...row,orderId:4,side:'SELL',status:'FILLED'},{...row,orderId:5,side:'SELL',symbol:'ETHUSDT'}];
 let requests=0;
 const trader=createTrader('binance',{key:'test-key',secret:'test-secret'},{fetcher:async(url,opts)=>{
   requests++;assert.equal(opts.method,'GET');assert.equal(new URL(url).pathname,'/api/v3/openOrders');assert.equal(new URL(url).searchParams.get('symbol'),'XRPUSDT');return {ok:true,status:200,json:async()=>raw};
 }});
 const x=await trader.openBuys('XRPUSDT');
 assert.equal(requests,1);assert.equal(x.orders.length,1);assert.equal(x.orders[0].id,'1');assert.equal(x.sellOrders.length,1);assert.equal(x.sellOrders[0].id,'2');assert.equal(x.sellOrders[0].remaining,'8');assert.equal(x.partial,true);
});
