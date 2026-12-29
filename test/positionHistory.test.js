'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),H=require('../backend/services/positionHistory');
const end=Date.parse('2026-12-29T12:00:00Z'),start=end-H.WINDOW,p={symbol:'PEPEUSDT',base:'PEPE',quote:'USDT'};
let seq=0;
function t(isBuyer,qty,quoteQty,time,fee=0,feeAsset='USDT',orderId=null){
 const id=String(++seq);return {symbol:p.symbol,id,orderId:orderId||id,isBuyer,qty:String(qty),price:String(quoteQty/qty),quoteQty:String(quoteQty),commission:String(fee),commissionAsset:feeAsset,time};
}
test('realized result includes purchases before 15 days, separates unsold purchases and deduplicates fills',()=>{
 const before=t(true,100,100,start-1000,1,'USDT'),sell=t(false,50,60,start+1,0.5,'USDT'),unsold=t(true,50,40,start+2);
 const r=H.tradeLedger([sell,before,sell,unsold],p,start,end).rows;
 assert.equal(r.length,2);const s=H.summarize(r);assert.equal(s.buys,1);assert.equal(s.sells,1);assert.equal(s.net,9);assert.equal(s.gain,9);assert.equal(s.loss,0);
});
test('loss, gains and weighted ROI across symbols; no sum of open principal',()=>{
 const a=H.tradeLedger([t(true,100,100,start-1),t(false,50,40,start+1),t(false,50,70,start+2)],p,start,end).rows;
 const s=H.summarize(a);assert.equal(s.gain,20);assert.equal(s.loss,-10);assert.equal(s.net,10);assert.equal(s.roi,10);
});
test('base fee reduces inventory; quote fee reduces proceeds; third currency flagged',()=>{
 const rows=H.tradeLedger([t(true,100,100,start-1,1,'PEPE'),t(false,49,60,start+1,1,'PEPE'),t(false,49,50,start+2,.01,'BNB')],p,start,end).rows;
 assert.ok(Math.abs(rows[0].pnl-(60-100*50/99))<1e-10);assert.equal(rows[1].otherFee,true);assert.equal(H.summarize(rows).otherFeeOrders,1);
});
test('unknown and truncated cost never counted as profit; other quote stays separate',()=>{
 const sale=t(false,2,100,start+1),purchase=t(true,2,90,start-1);
 assert.equal(H.summarize(H.tradeLedger([sale],p,start,end).rows).net,null);
 assert.equal(H.summarize(H.tradeLedger([purchase,sale],p,start,end,{truncated:true}).rows).net,null);
 const other={...p,quote:'BTC'};assert.equal(H.summarize(H.tradeLedger([purchase,sale],other,start,end).rows).net,null);
 assert.equal(H.tradeLedger([purchase,t(false,3,100,end+1)],p,start,end).rows.length,0);
});
test('combines partial fills per order; all or no cost per sale',()=>{
 const rows=H.tradeLedger([t(true,10,10,start-1),t(false,5,6,start+1,0,'USDT','17'),t(false,10,20,start+2,0,'USDT','17')],p,start,end).rows;
 assert.equal(rows.length,1);assert.equal(rows[0].fills,2);assert.equal(rows[0].qty,15);assert.equal(rows[0].pnl,null);
});
test('discovery includes closed historical coins, current balances, open orders, and explicit pair',()=>{
 const markets=new Map([['ETHUSDT',{}],['PEPEUSDT',{}]]);
 const list=H.discover({balances:[{asset:'ETH',free:'1',locked:'0'},{asset:'USDT',free:'1',locked:'0'}],orders:[{symbol:'BTCUSDT'}],known:['PEPEUSDT','XAUTUSDT','BTCUSDT'],extra:'SOLUSDT',markets});
 assert.deepEqual(list,['SOLUSDT','BTCUSDT','ETHUSDT','PEPEUSDT','XAUTUSDT']);
});
test('pending shows remaining after partial, avoids duplicated journal order and excludes virtual sessions',()=>{
 const markets=new Map([[p.symbol,p]]);
 const open=H.openRows([{symbol:p.symbol,orderId:'12',side:'SELL',status:'PARTIALLY_FILLED',origQty:'10',executedQty:'4',price:'2',time:end}],markets);
 assert.equal(open[0].qty,6);assert.equal(open[0].value,12);
 const robots=[{status:'OPEN',symbol:p.symbol,tp_order_id:'12',tp_price:'2',quantity:'10'}];
 const grid={status:'RUNNING',state:{config:{mode:'real',symbol:p.symbol},slots:[{index:0,order:{id:'12',side:'SELL',price:'2',quantity:'10'}},{index:1,phase:'WAIT_BUY',buyPrice:'1',budget:10,cash:10},{index:2,phase:'WAIT_BUY',buyPrice:'0.9',budget:10,cash:10,tranche:'reserve'}]}};
 const virtual=structuredClone(grid);virtual.state.config.mode='paper';
 const planned=H.plannedRows(robots,[grid,virtual],open,markets);
 assert.equal(planned.length,2);assert.equal(planned[0].status,'PLANNED');assert.equal(planned[1].status,'RESERVED');
});
test('unconfirmed orders are not reported as executed or confirmed open',()=>{
 const g={status:'RUNNING',state:{config:{mode:'real',symbol:p.symbol},slots:[{index:1,order:{side:'BUY',status:'SENDING',price:'1',quantity:'2'}}]}};
 assert.equal(H.plannedRows([],[g],[],new Map())[0].status,'UNCONFIRMED');
});
