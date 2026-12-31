'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../publico/js/spot-market.js'),'utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
function setup(){
 const now=1700000000000;
 const state={exchange:'binance',pair:{id:'XRPUSDT',quote:'USDT'},quote:{last:'0.7377'},lastSnapshot:now-1000,lowCatalogAt:now-5000,lowCatalogError:false,pairs:[{id:'XRPUSDT',quote:'USDT',ticker:{last:'0.7380'}},{id:'DOGEUSDT',quote:'USDT',ticker:{last:'0.0450'}}]};
 const ctx={state};vm.createContext(ctx);
 vm.runInContext(part('  function opportunityQuoteDistance(','  function updateOpportunityQuoteRow(')+'\nthis.functions={opportunityQuoteDistance,activeTargetQuote};',ctx);
 return {now,state,...ctx.functions};
}
test('remaining drop uses current price, not target price',()=>{
 const {opportunityQuoteDistance:f}=setup();
 assert.equal(f('90','100').percent,10);
 assert.ok(Math.abs(f('0.7323','0.7377').percent-0.732005)<0.00001);
 assert.equal(f('100','100').reached,true);
 assert.equal(f('100','99').percent,0);
 assert.equal(f('0.00000001','0.00000002').percent,50);
 for(const price of [undefined,null,'',0,-1,'bad',Infinity])assert.equal(f('1',price),null);
});
test('each active pair uses the freshest valid Binance market quote, not the selected chart of another coin',()=>{
 const {state,now,activeTargetQuote:q}=setup();
 assert.equal(q('XRPUSDT',now).last,'0.7377');
 assert.equal(q('DOGEUSDT',now).last,'0.0450');
 state.lowCatalogAt=now;assert.equal(q('XRPUSDT',now).last,'0.7380');
 state.lowCatalogError=true;assert.equal(q('DOGEUSDT',now),null);
 assert.equal(q('XRPUSDT',now).last,'0.7377');
 assert.equal(q('XRPUSDT',now+61000),null);
 state.exchange='bybit';assert.equal(q('XRPUSDT',now),null);
});
test('active row only, quote refresh is read-only and target status remains separate',()=>{
 assert.match(source,/if\(g.state==='ARMED'&&!g.winner\)activeOpportunityQuoteRow\(line,t\)/);
 assert.match(source,/function refreshOpportunityQuotes\(\)/);
 assert.match(source,/Cotação no alvo ou abaixo. A execução ainda precisa ser confirmada/);
 assert.match(source,/refreshOpportunityQuotes\(\);void loadSnapshot\(\)/);
});
