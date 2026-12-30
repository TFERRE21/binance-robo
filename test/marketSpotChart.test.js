'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../publico/mercado.html'),'utf8');
const code=fs.readFileSync(path.join(__dirname,'../publico/js/spot-market.js'),'utf8');
const setup=()=>{
  const els=new Map(),store=new Map(),calls=[],requests=[];
  const node=id=>{
    if(!els.has(id))els.set(id,{value:'',checked:false,open:false,disabled:false,dataset:{},textContent:'',children:[],style:{},querySelectorAll:()=>[],replaceChildren(...a){this.children=a;},append(...a){this.children.push(...a);},addEventListener(){},setAttribute(){},scrollIntoView(){},focus(){}});
    return els.get(id);
  };
  const win={cpChartOrders:{attach(c){calls.push(['attach',c]);this.current=c;},detach(){calls.push(['detach']);this.current=null;},openAt(side,price){calls.push(['open',side,price]);return true;}}};
  const context=vm.createContext({document:{getElementById:node,createElement:tag=>node('generated-'+Math.random()),createDocumentFragment:()=>node('frag-'+Math.random())},localStorage:{getItem:k=>k==='token'?'test':store.get(k),setItem:(k,v)=>store.set(k,v)},window:win,URLSearchParams,AbortSignal,console,fetch:async(url,opts)=>{requests.push({url,opts});return {ok:true,json:async()=>({success:true})};}});
  // Expose the actual closure internals without starting its background network timers.
  const cut=code.indexOf("  $('smExchange').addEventListener");
  assert.ok(cut>0);vm.runInContext(code.slice(0,cut)+'\nwindow.testApi={state,tradeReady,bindChartOrders,quickOrder,setView,radarSignals,requestPanel};\n})();',context);
  const a=win.testApi,s=a.state;
  Object.assign(s,{account:'7',accounts:[{id:'7',exchange:'binance'}],exchanges:[{id:'binance',tradeEnabled:true}],pair:{id:'PEPEUSDT',base:'PEPE',quote:'USDT',tick:'0.00000001',limit:true,stopMarket:true},chart:{},candles:{},chartKey:'binance:PEPEUSDT:15m',chartData:[{}],lastSnapshot:Date.now(),freshChart:true,quote:{last:'0.00000382'}});
  return {a,s,calls,win,store,node,requests};
};
test('Spot page loads shared chart order component before market code with no duplicate ids',()=>{
  assert.ok(html.indexOf('/js/position-chart-orders.js')<html.indexOf('/js/spot-market.js'));
  for(const id of ['operationChartOrderHost','operationChartOrderPlus','operationChartOrderMenu','operationChartMenuBuy','operationChartMenuSell','smRadarRows','smOnlyRadar','smView','smQuickBuy','smQuickSell'])assert.match(html,new RegExp('id="'+id+'"'));
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
  assert.match(code,/smRadarRefresh'\)\.addEventListener/);
  assert.match(code,/buy\.addEventListener\('click',\(\)=>radarPair\(r,true\)\)/);
});
test('Market binds the shared chart to an exact pair and account and prevents stale selections',()=>{
  const x=setup();x.a.bindChartOrders();const old=x.win.cpChartOrders.current;
  assert.equal(old.symbol,'PEPEUSDT');assert.equal(old.accountId,'7');assert.equal(old.priceFormat.precision,8);
  assert.ok(old.isCurrent());assert.ok(old.canTrade('BUY'));assert.ok(old.canTrade('SELL'));
  assert.equal(x.a.quickOrder('BUY'),true);assert.deepEqual(x.calls.at(-1),['open','BUY','0.00000382']);
  x.s.account='8';assert.equal(old.isCurrent(),false);assert.equal(old.canTrade('SELL'),false);assert.equal(x.a.quickOrder('SELL'),false);
  x.s.account='7';x.s.freshChart=false;assert.equal(x.a.quickOrder('BUY'),false);
});
test('Market request adapter passes the correct authenticated route and view keeps local preferences',async()=>{
  const x=setup();
  await x.a.requestPanel('/api/panel/manual/order-options?accountId=7&symbol=PEPEUSDT');
  assert.equal(x.requests[0].url,'/api/panel/manual/order-options?accountId=7&symbol=PEPEUSDT');
  assert.equal(x.requests[0].opts.headers.Authorization,'Bearer test');
  x.a.setView('focus');assert.equal(x.node('spotMarketSection').dataset.view,'focus');assert.equal(x.store.get('cp_spot_view'),'focus');
  x.a.setView('invalid');assert.equal(x.node('spotMarketSection').dataset.view,'full');
  x.s.radar={rows:[{symbol:'A',favorable:true,expiresAt:Date.now()+5000},{symbol:'B',favorable:true,expiresAt:Date.now()-5000},{symbol:'C',favorable:false,expiresAt:Date.now()+5000}]};
  assert.deepEqual(Array.from(x.a.radarSignals(),x=>x.symbol),['A']);
});

test('Spot trade panel sits immediately below the chart and before price alerts',()=>{
  const main=html.slice(html.indexOf('<div class="sm-main-column">'),html.indexOf('<aside class="sm-depth-column">'));
  const cards=[...main.matchAll(/<article class="([^"]+)"(?: id="([^"]+)")?/g)].map(m=>m[2]||m[1]);
  assert.deepEqual(cards,['sm-card sm-chart-card','smTradePanel','cpChartAlerts']);
});
