'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../publico/mercado.html'),'utf8');
const code=fs.readFileSync(path.join(__dirname,'../publico/js/spot-market.js'),'utf8');
const setup=(fetchOverride)=>{
  const els=new Map(),store=new Map(),calls=[],requests=[],navigation=[];
  const node=id=>{
    if(!els.has(id))els.set(id,{value:'',checked:false,open:false,disabled:false,dataset:{},textContent:'',children:[],style:{},querySelectorAll:()=>[],replaceChildren(...a){this.children=a;},append(...a){this.children.push(...a);},events:{},addEventListener(name,fn){this.events[name]=fn;},setAttribute(){},scrollIntoView(){navigation.push(['scroll',id]);},focus(){}});
    return els.get(id);
  };
  const win={cpChartOrders:{attach(c){calls.push(['attach',c]);this.current=c;},detach(){calls.push(['detach']);this.current=null;},openAt(side,price){calls.push(['open',side,price]);return true;},openSimulation(side,price){calls.push(['simulation',side,price]);return true;}}};
  const context=vm.createContext({document:{getElementById:node,createElement:tag=>node('generated-'+Math.random()),createDocumentFragment:()=>node('frag-'+Math.random())},localStorage:{getItem:k=>k==='token'?'test':store.get(k),setItem:(k,v)=>store.set(k,v)},window:win,URLSearchParams,AbortSignal,console,fetch:async(url,opts)=>{requests.push({url,opts});return fetchOverride?fetchOverride(url,opts):{ok:true,json:async()=>({success:true})};}});
  // Expose the actual closure internals without starting its background network timers.
  const cut=code.indexOf("  $('smExchange').addEventListener");
  assert.ok(cut>0);vm.runInContext(code.slice(0,cut)+'\nwindow.testApi={state,tradeReady,simulationReady,bindChartOrders,quickOrder,quickSimulation,setView,radarSignals,requestPanel,topNearLowPairs,nearLowRows,renderNearLows,openNearLow,renderRadar,setWorkspacePanel,revealOpportunitySettings,fillMarkers,renderChartFills,loadChartFills,loadChartOpenBuys,renderOpenBuys,openBuyAutoscale,renderLow24h,clearLow24hLine,low24hLevel,loadLowWindows,lowLevel,markLowTarget,loadNearLowSignals,loadPosition,renderPosition,positionFinancials,loadHistory,opp,addOpportunityTarget,chooseLinkedOrder,armOpportunity,loadEligibleOrders,loadOpportunities,syncOpportunityAccount,cancelOpportunityTarget,usableFunding,openCapitalEditor,saveOpportunityCapital,stubNavigation(fn){selectPair=p=>fn(p.id);renderPairs=()=>{};renderTape=()=>{};}};\n})();',context);
  const a=win.testApi,s=a.state;
  Object.assign(s,{account:'7',accounts:[{id:'7',exchange:'binance'}],exchanges:[{id:'binance',tradeEnabled:true}],pair:{id:'PEPEUSDT',base:'PEPE',quote:'USDT',tick:'0.00000001',limit:true,stopMarket:true},chart:{},candles:{},chartKey:'binance:PEPEUSDT:15m',chartData:[{}],lastSnapshot:Date.now(),freshChart:true,quote:{last:'0.00000382'}});
  return {a,s,calls,win,store,node,requests,navigation};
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
  assert.deepEqual(cards,['sm-card sm-chart-card','smTradePanel','smOpportunityPanel','cpChartAlerts']);
});

const lowPair=(id,last,low,quote='USDT',volume='20')=>({id,base:id,quote,ticker:{last,low,volume}});
const ranked=(x,pairs)=>{x.s.assetStatus='ok';x.s.assets=new Map(pairs.map((p,i)=>[p.base,{marketCap:1e9-i*1e6,name:p.base}]));};
test('24h low scan includes exact low and 1% boundary, sorts all eligible USDT pairs and rejects missing or inconsistent data',()=>{
  const x=setup();
  const pairs=[lowPair('OUT','101.00001','100'),lowPair('EDGE','101','100'),lowPair('LOW','0.0000038','0.0000038'),lowPair('HALF','0.000003819','0.0000038'),lowPair('MISSING','1',null),lowPair('ZERO','1','0'),lowPair('BAD','2','NaN'),lowPair('BELOW','99','100'),lowPair('NONFIN','Infinity','2'),lowPair('OTHER','100','100','BTC'),lowPair('ALSOLOW','10','10','USDT','100'),{id:'NONE',quote:'USDT'}];
  ranked(x,pairs);const rows=x.a.nearLowRows(pairs);
  assert.deepEqual(Array.from(rows,r=>r.p.id),['ALSOLOW','LOW','HALF','EDGE']);
  assert.equal(rows[1].distance,0);assert.ok(Math.abs(rows[2].distance-0.5)<1e-10);assert.ok(Math.abs(rows[3].distance-1)<1e-10);
});
test('near-low list follows the buy radar, paginates all matches and clears old results when quotes fail',()=>{
  const radar=html.indexOf('id="smRadarRows"'),low=html.indexOf('id="smNearLowRows"'),market=html.indexOf('<div class="sm-market-grid">');
  assert.ok(radar<low&&low<market);
  const x=setup();x.s.lowCatalogAt=Date.now();x.s.pairs=Array.from({length:8},(_,i)=>lowPair('P'+i,'100','100'));ranked(x,x.s.pairs);
  x.a.renderNearLows();assert.equal(x.node('smNearLowRows').children.length,6);assert.equal(x.node('smNearLowPage').textContent,'1 / 2');
  assert.equal(x.node('smNearLowNext').disabled,false);assert.match(x.node('smNearLowStatus').textContent,/8 de 8/);
  x.s.lowPage=1;x.a.renderNearLows();assert.equal(x.node('smNearLowRows').children.length,2);assert.equal(x.node('smNearLowNext').disabled,true);
  x.s.lowCatalogError=true;x.a.renderNearLows();assert.equal(x.node('smNearLowRows').children.length,0);assert.match(x.node('smNearLowStatus').textContent,/indisponíveis/);
});
test('near-low actions select the exact current pair and open only the chart or purchase panel; stale exchange or price is rejected',()=>{
  const x=setup();x.s.lowCatalogAt=Date.now();x.s.pairs=[{...lowPair('PEPEUSDT','100','100'),base:'PEPE'}];ranked(x,x.s.pairs);x.a.stubNavigation(id=>x.navigation.push(['select',id]));
  x.a.renderNearLows();const buttons=x.node('smNearLowRows').children[0].children[2].children;
  buttons[0].events.click();buttons[1].events.click();
  assert.deepEqual(x.navigation,[['select','PEPEUSDT'],['scroll','smChart'],['select','PEPEUSDT'],['scroll','smTradePanel']]);assert.equal(x.calls.length,0);assert.equal(x.requests.length,0);
  x.s.pairs[0].ticker.last='102';buttons[1].events.click();assert.equal(x.navigation.length,4);
  x.s.pairs[0].ticker.last='100';x.s.catalogEpoch++;buttons[0].events.click();assert.equal(x.navigation.length,4);
});

test('market ticker scrolls three times slower while retaining pause and reduced motion',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../publico/css/spot-market.css'),'utf8');
  assert.match(css,/animation:sm-tape-scroll 195s linear infinite/);
  assert.match(css,/\.sm-tape-track\.sm-tape-paused\{animation-play-state:paused\}/);
  assert.match(css,/prefers-reduced-motion:reduce\)\{\.sm-tape-track\.sm-tape-moving\{animation:none\}/);
});

test('select 30 verified largest eligible USDT assets BEFORE applying low threshold, never backfill with small caps or volume',()=>{
  const x=setup(),large=Array.from({length:35},(_,i)=>lowPair('COIN'+i,i<3?'103':'100','100'));
  const excluded=['USDT','USDC','U','BFUSD','EURI','TUSD','WBTC','STETH','NEWUSD'].map(id=>lowPair(id,'100','100'));
  const noMeta=lowPair('UNKNOWN','100','100','USDT','999999999999');
  const wrongQuote=lowPair('EURPAIR','100','100','EUR');
  const pairs=[...excluded,wrongQuote,...large,noMeta];ranked(x,pairs.slice(0,-1));
  assert.deepEqual(Array.from(x.a.topNearLowPairs(pairs),p=>p.id),large.slice(0,30).map(p=>p.id));
  const rows=x.a.nearLowRows(pairs);
  assert.equal(rows.length,27);assert.ok(rows.every(r=>large.slice(3,30).some(p=>p.id===r.p.id)));
  assert.ok(!rows.some(r=>r.p.id==='COIN30'||r.p.id==='UNKNOWN'));
});
test('ranking unavailable hides near-low list rather than silently using all coins or volume',()=>{
  const x=setup();x.s.lowCatalogAt=Date.now();x.s.pairs=[lowPair('BTC','100','100')];ranked(x,x.s.pairs);
  x.a.renderNearLows();assert.equal(x.node('smNearLowRows').children.length,1);
  x.s.assetStatus='unavailable';x.a.renderNearLows();
  assert.equal(x.node('smNearLowRows').children.length,0);assert.match(x.node('smNearLowStatus').textContent,/Ranking de capitalização indisponível/);
  x.s.assetStatus='stale';x.s.assetUpdatedAt=Date.now()-1800000;x.a.renderNearLows();
  assert.equal(x.node('smNearLowRows').children.length,1);assert.match(x.node('smNearLowStatus').textContent,/Ranking anterior/);
});

const fill=(id,time,side,price='2',quantity='1')=>({id,time,side,price,quantity});
test('actual buy and sell markers use the containing candle only, group multiple fills by side, reject gaps and remap intervals',()=>{
 const x=setup(),candles=[{time:1000},{time:1900},{time:3700}];
 const fills=[fill('1',1000000,'BUY','2','1'),fill('2',1001000,'BUY','4','3'),fill('3',1899999,'SELL','3','1'),fill('4',1900000,'SELL','5','1'),fill('5',3000000,'BUY'),fill('6',4600000,'SELL'),fill('7',999999,'BUY'),fill('8',1002000,'SELL','2','0')];
 const r=x.a.fillMarkers(fills,candles,'15m');
 assert.equal(r.visible.length,4);assert.equal(r.markers.length,3);
 assert.deepEqual(Array.from(r.markers,m=>[m.time,m.shape,m.position]),[[1000,'arrowUp','belowBar'],[1000,'arrowDown','aboveBar'],[1900,'arrowDown','aboveBar']]);
 assert.match(r.markers[0].text,/Compra ≈ 3.5 \(2\)/);assert.equal(r.markers[1].text,'Venda 3');
 const short=x.a.fillMarkers(fills,[{time:1000},{time:1060}],'1m');
 assert.equal(short.visible.length,2);assert.equal(short.markers.length,1);
});
test('private fills are scoped to selected account/pair; delayed previous-account response cannot paint chart',async()=>{
 const pending=[];const x=setup((url)=>new Promise(resolve=>pending.push({url,resolve})));
 x.node('smShowFills').checked=true;x.s.chartData=[{time:1000}];const markers=[];
 x.s.candles.setMarkers=m=>markers.push(Array.from(m));
 const account7=x.a.loadChartFills(true);assert.match(pending[0].url,/accountId=7/);
 x.s.accounts.push({id:'8',exchange:'binance'});x.s.account='8';
 const account8=x.a.loadChartFills(true);assert.match(pending[1].url,/accountId=8/);
 const response=(accountId,side)=>({ok:true,json:async()=>({success:true,exchange:'binance',symbol:'PEPEUSDT',accountId,updatedAt:Date.now(),fills:[fill('1',1001000,side)]})});
 pending[1].resolve(response('8','SELL'));await account8;
 assert.equal(markers.at(-1)[0].shape,'arrowDown');assert.match(x.node('smFillStatus').textContent,/1 vendas/);
 pending[0].resolve(response('7','BUY'));await account7;assert.equal(markers.at(-1)[0].shape,'arrowDown');
 x.s.pair={...x.s.pair,id:'BTCUSDT'};x.a.renderChartFills();assert.equal(markers.at(-1).length,0);
 assert.equal(x.node('smFillDetails').hidden,true);
 assert.equal(x.requests.every(r=>r.opts.method==='GET'),true);
});

test('market simulation is available without a trading API, but rejects stale quotes and does not open a real order',()=>{
  const x=setup();x.s.account='';
  assert.equal(x.a.tradeReady('SELL'),false);assert.equal(x.a.simulationReady(),true);
  assert.equal(x.a.quickSimulation('SELL'),true);assert.deepEqual(x.calls.at(-1),['simulation','SELL','0.00000382']);
  assert.equal(x.requests.length,0);assert.equal(x.a.quickOrder('SELL'),false);
  x.s.lastSnapshot=Date.now()-21000;assert.equal(x.a.quickSimulation('BUY'),false);
  assert.match(html,/id="smSimBuy"/);assert.match(html,/id="smSimSell"/);
});

function mockOrderLines(x){
  const lines=[];
  x.s.candles.createPriceLine=options=>{const line={options,applyOptions(o){this.options=o;}};lines.push(line);return line;};
  x.s.candles.removePriceLine=line=>{const i=lines.indexOf(line);if(i>=0)lines.splice(i,1);};
  x.node('smShowOpenBuys').checked=true;
  return lines;
}
const openBuy=(id,price,remaining='100',state='OPEN')=>({id,price,remaining,state});
const openBuyResponse=(accountId,orders)=>({ok:true,json:async()=>({success:true,exchange:'binance',symbol:'PEPEUSDT',accountId,orders,updatedAt:Date.now()})});
test('confirmed active buys draw dashed separate lines, group same level, include distant limit in autoscale and clear on fill/cancel',async()=>{
 let orders=[openBuy('1','0.00000350','100'),openBuy('2','0.00000350','50'),openBuy('3','0.00000365','10','PARTIAL')];
 const x=setup(()=>openBuyResponse('7',orders)),lines=mockOrderLines(x);
 await x.a.loadChartOpenBuys(true);
 assert.equal(lines.length,2);assert.equal(lines[0].options.price,.0000035);assert.match(lines[0].options.title,/COMPRAS ABERTAS \(2\)/);
 assert.equal(lines[1].options.lineStyle,2);assert.match(lines[1].options.title,/COMPRA PARCIAL · 10 PEPE/);
 const scale=x.a.openBuyAutoscale(()=>({priceRange:{minValue:.00000375,maxValue:.000004}}));
 assert.equal(scale.priceRange.minValue,.0000035);assert.equal(scale.priceRange.maxValue,.000004);
 assert.match(x.node('smOpenBuyStatus').textContent,/3 compra/);
 orders=[];await x.a.loadChartOpenBuys(true);assert.equal(lines.length,0);assert.match(x.node('smOpenBuyStatus').textContent,/Nenhuma compra limite aberta/);
 assert.equal(x.requests.every(r=>r.opts.method==='GET'),true);
});
test('open buy lines cannot leak after account switch, and hide when toggled or when data fails',async()=>{
 const pending=[];const x=setup(url=>new Promise(resolve=>pending.push({url,resolve})));const lines=mockOrderLines(x);
 const a=x.a.loadChartOpenBuys(true);assert.match(pending[0].url,/accountId=7/);
 x.s.accounts.push({id:'8',exchange:'binance'});x.s.account='8';const b=x.a.loadChartOpenBuys(true);
 pending[1].resolve(openBuyResponse('8',[openBuy('2','0.0000038')]));await b;assert.equal(lines.length,1);
 pending[0].resolve(openBuyResponse('7',[openBuy('1','0.0000032')]));await a;assert.equal(lines.length,1);assert.equal(lines[0].options.price,.0000038);
 x.node('smShowOpenBuys').checked=false;x.a.renderOpenBuys();assert.equal(lines.length,0);
 x.node('smShowOpenBuys').checked=true;x.a.renderOpenBuys();assert.equal(lines.length,1);
 const err=x.a.loadChartOpenBuys(true);pending[2].resolve({ok:false,json:async()=>({success:false,message:'indisponível'})});await err;assert.equal(lines.length,0);
 assert.match(x.node('smOpenBuyStatus').textContent,/indisponíveis/);
});
test('history displays requested per-unit limit, total, quantity requested and executed in separate cells and a chart shortcut',async()=>{
 const o={id:'order1',symbol:'XRPUSDT',state:'OPEN',createdAt:'2026-12-30T16:02:11Z',orderId:'16039133146',filled:'0',preview:{base:'XRP',quote:'USDT',type:'LIMIT',price:'0.75',budget:'743.25',quantity:'991'}};
 const x=setup(()=>({ok:true,json:async()=>({success:true,orders:[o]})}));
 await x.a.loadHistory();const row=x.node('smHistory').children[0],cells=row.children;
 assert.equal(cells.length,10);assert.equal(cells[3].textContent,'0.75 USDT');assert.equal(cells[4].textContent,'743.25 USDT');assert.equal(cells[5].textContent,'991 XRP');assert.equal(cells[6].textContent,'0 XRP');
 assert.equal(cells[9].children[0].textContent,'Ver gráfico');assert.match(html,/<th>Preço por unidade · executado \/ solicitado<\/th>/);
});

test('24h minimum uses exchange ticker rather than candle low; shows price and distance, updates one line and scales to it',()=>{
 const x=setup(),lines=mockOrderLines(x);
 x.node('smShowLow24h').checked=true;
 x.s.quote={last:'0.00000382',low:'0.00000370'};x.s.chartData=[{low:.00000375}];
 x.a.renderLow24h();assert.equal(lines.length,1);assert.equal(lines[0].options.price,.00000370);assert.equal(lines[0].options.title,'MÍNIMA 24H · -3.14%');
 assert.match(x.node('smLow24hStatus').textContent,/0\.0000037 USDT/);assert.match(x.node('smLow24hStatus').textContent,/\+3\.24% acima da mínima/);
 const scale=x.a.openBuyAutoscale(()=>({priceRange:{minValue:.00000375,maxValue:.000004}}));assert.equal(scale.priceRange.minValue,.0000037);
 const line=lines[0];x.s.quote.low='0.00000365';x.a.renderLow24h();assert.equal(lines.length,1);assert.equal(lines[0],line);assert.equal(line.options.price,.00000365);
 x.node('smShowLow24h').checked=false;x.a.renderLow24h();assert.equal(lines.length,0);
 assert.equal(x.a.openBuyAutoscale(()=>({priceRange:{minValue:.00000375,maxValue:.000004}})).priceRange.minValue,.00000375);
 assert.match(html,/id="smShowLow24h" checked/);
});
test('24h minimum does not require an account and clears on unavailable data or another pair',()=>{
 const x=setup(),lines=mockOrderLines(x);x.node('smShowLow24h').checked=true;x.s.account='';x.s.quote={last:'0.00000382',low:'0.0000037'};
 x.a.renderLow24h();assert.equal(lines.length,1);
 for(const low of [null,'0','invalid','0.00000399']){x.s.quote.low=low;x.a.renderLow24h();assert.equal(lines.length,0);assert.match(x.node('smLow24hStatus').textContent,/indisponível/);}
 x.s.quote.low='0.00000382';x.a.renderLow24h();assert.equal(lines.length,1);assert.match(x.node('smLow24hStatus').textContent,/Preço atual na mínima/);
 x.s.pair={id:'BTCUSDT',base:'BTC',quote:'USDT'};x.s.quote=null;x.a.renderLow24h();assert.equal(lines.length,0);
 x.s.quote={last:'49000',low:'47700'};x.a.renderLow24h();assert.equal(lines.length,0);
 x.s.chartKey='binance:BTCUSDT:15m';x.a.renderLow24h();assert.equal(lines[0].options.price,47700);
 x.a.clearLow24hLine();assert.equal(lines.length,0);
});

test('chart opportunity action keeps the exact clicked price, lets user select reserved capital and requires cancellation consent',async()=>{
 const linked={symbol:'XRPUSDT',orderId:'123',clientId:'cpb'+'a'.repeat(28),price:'0.74',quantity:'1000',reserved:'740',filled:'0',spent:'0',status:'NEW'};
 const x=setup((url,opt)=>({ok:true,json:async()=>url.includes('eligible-orders')?{success:true,orders:[linked]}:opt.method==='POST'?{success:true,group:{id:'g',state:'ARMED',targets:[{symbol:'PEPEUSDT',price:'0.00000370'}],linkedOrder:linked,budget:'740',expiresAt:Date.now()+3600000}}:{success:true,groups:[]}}));
 x.a.bindChartOrders();const attachment=x.win.cpChartOrders.current;
 assert.ok(typeof attachment.addOpportunityTarget==='function');assert.match(html,/Compra por primeiro alvo<small>Adicionar este preço ao grupo/);
 attachment.addOpportunityTarget('0.00000370');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(x.a.opp.draft[0].price,'0.00000370');assert.ok(x.requests.every(r=>r.opts.method==='GET'));
 x.node('smOpportunityLinked').value='XRPUSDT:123';x.a.chooseLinkedOrder();
 assert.equal(x.node('smOpportunityBudget').value,'740');assert.equal(x.a.opp.linked.orderId,'123');
 await x.a.loadOpportunities();
 x.node('smOpportunityConsent').checked=true;
 await x.a.armOpportunity({preventDefault(){}});assert.ok(x.requests.every(r=>r.opts.method==='GET'));
 x.node('smOpportunityCancelConsent').checked=true;
 await x.a.armOpportunity({preventDefault(){}});
 const posts=x.requests.filter(r=>r.opts.method==='POST');assert.equal(posts.length,1);
 const payload=JSON.parse(posts[0].opts.body);
 assert.equal(payload.linkedOrder.orderId,'123');assert.equal(payload.linkedOrder.price,'0.74');assert.equal(payload.cancelConfirmation,'AUTORIZAR CANCELAMENTO DA ORDEM VINCULADA');assert.equal(payload.targets[0].price,'0.00000370');assert.equal(payload.budget,'740');
});

test('active group accepts more than ten new chart targets after explicit confirmation and retains the same group',async()=>{
 const g={id:'g-existing',state:'ARMED',budget:'743.38',targets:[{symbol:'BTCUSDT',price:'47767.52'}],linkedOrder:{symbol:'XRPUSDT',orderId:'111',price:'0.742'},expiresAt:new Date(Date.now()+3600000).toISOString()};
 const added=[];
 const x=setup((url,opt)=>({ok:true,json:async()=>{
   if(opt.method==='POST'){const body=JSON.parse(opt.body);added.push(...body.targets);g.targets.push(...body.targets);return {success:true,group:{...g}};}
   return {success:true,groups:[{...g,targets:[...g.targets]}]};
 }}));
 await x.a.loadOpportunities();assert.equal(x.a.opp.groups[0].id,'g-existing');
 assert.equal(x.node('smOpportunityCreateFields').hidden,true);
 for(let i=0;i<20;i++)x.a.addOpportunityTarget({id:'ASSET'+i+'USDT',base:'ASSET'+i,quote:'USDT'},'1');
 assert.equal(x.a.opp.draft.length,20);assert.equal(x.a.opp.draftGroup,'g-existing');
 assert.equal(x.node('smOpportunityArm').textContent,'Confirmar novos alvos no grupo ativo');
 await x.a.armOpportunity({preventDefault(){}});assert.equal(added.length,0);
 x.node('smOpportunityConsent').checked=true;await x.a.armOpportunity({preventDefault(){}});
 assert.equal(added.length,20);assert.equal(x.a.opp.groups[0].id,'g-existing');assert.equal(x.a.opp.groups[0].budget,'743.38');
 const posts=x.requests.filter(r=>r.opts.method==='POST');assert.equal(posts.length,1);assert.match(posts[0].url,/opportunities\/g-existing\/targets$/);assert.equal(JSON.parse(posts[0].opts.body).confirmation,'ADICIONAR ALVOS AO GRUPO ATIVO');
 assert.equal(JSON.parse(posts[0].opts.body).budget,undefined);
});
test('pending addition cannot turn into a new group when existing group finishes before confirmation',async()=>{
 let g={id:'active',state:'ARMED',budget:'740',targets:[{symbol:'BTCUSDT',price:'48000'}],expiresAt:new Date(Date.now()+3600000).toISOString()};
 const x=setup(()=>({ok:true,json:async()=>({success:true,groups:[{...g}]})}));
 await x.a.loadOpportunities();x.a.addOpportunityTarget({id:'PEPEUSDT',quote:'USDT'},'0.0000037');assert.equal(x.a.opp.draft.length,1);
 g={...g,state:'FILLED'};await x.a.loadOpportunities();assert.equal(x.a.opp.draft.length,0);assert.equal(x.a.opp.draftGroup,null);assert.equal(x.node('smOpportunityConsent').checked,false);
 await x.a.armOpportunity({preventDefault(){}});assert.ok(x.requests.every(r=>r.opts.method==='GET'));
});

test('zero free balance shows reserved USDT and auto-selects the single eligible buy without authorizing cancellation',async()=>{
 const linked={symbol:'XRPUSDT',orderId:'123',clientId:'cpb'+'a'.repeat(28),price:'0.74',quantity:'1000',reserved:'740',filled:'0',spent:'0',status:'NEW'};
 const x=setup((url,opt)=>({ok:true,json:async()=>url.includes('eligible-orders')?{success:true,orders:[linked],funding:{free:'0',locked:'740',total:'740'},ordersAvailable:true}:{success:true,groups:[]}}));
 await x.a.loadOpportunities();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(x.a.opp.linked.orderId,'123');assert.equal(x.node('smFundingFree').textContent,'0 USDT');assert.equal(x.node('smFundingLocked').textContent,'740 USDT');assert.equal(x.node('smFundingUsable').textContent,'740 USDT');assert.equal(x.node('smOpportunityBudget').value,'740');
 assert.equal(x.node('smOpportunityCancelConsent').checked,false);assert.equal(x.node('smOpportunityConsent').checked,false);
 x.a.addOpportunityTarget({id:'BTCUSDT',quote:'USDT'},'48000');
 x.node('smOpportunityConsent').checked=true;await x.a.armOpportunity({preventDefault(){}});assert.ok(x.requests.every(r=>r.opts.method==='GET'));
 x.node('smOpportunityLinked').value='';x.a.chooseLinkedOrder();assert.equal(x.a.opp.linked,null);assert.equal(x.node('smFundingUsable').textContent,'0 USDT');assert.equal(x.node('smOpportunityBudget').value,'0');
});
test('only selected reserved amount is usable with multiple open purchases; unrelated reserves remain unavailable',async()=>{
 const orders=[{symbol:'XRPUSDT',orderId:'123',clientId:'a',price:'0.74',quantity:'1000',reserved:'740',filled:'0',spent:'0',status:'NEW'},{symbol:'ETHUSDT',orderId:'124',clientId:'b',price:'100',quantity:'2',reserved:'200',filled:'0',spent:'0',status:'NEW'}];
 const x=setup(url=>({ok:true,json:async()=>url.includes('eligible-orders')?{success:true,orders,funding:{free:'10.005',locked:'940',total:'950.005'}}:{success:true,groups:[]}}));
 await x.a.loadOpportunities();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(x.a.opp.linked,null);assert.equal(x.a.usableFunding(),'10.005');
 x.node('smOpportunityLinked').value='XRPUSDT:123';x.a.chooseLinkedOrder();assert.equal(x.a.usableFunding(),'750.005');assert.equal(x.node('smOpportunityBudget').value,'750.005');assert.equal(x.node('smFundingTotal').textContent,'950.005 USDT');
});
test('individual target cancel calls only symbol-specific route and leaves linked order and other targets active',async()=>{
 let g={id:'g',state:'ARMED',budget:'740',targets:[{symbol:'BTCUSDT',price:'48000'},{symbol:'ETHUSDT',price:'1550'}],linkedOrder:{symbol:'XRPUSDT',orderId:'123',price:'0.74'},expiresAt:new Date(Date.now()+3600000).toISOString()};
 const x=setup((url,opt)=>({ok:true,json:async()=>{
   if(opt.method==='POST'){assert.match(url,/opportunities\/g\/targets\/ETHUSDT\/cancel$/);g={...g,targets:[g.targets[0]],cancelledTargets:[{symbol:'ETHUSDT',price:'1550',cancelledAt:new Date().toISOString()}]};return {success:true,group:g};}
   return {success:true,groups:[g]};
 }}));
 await x.a.loadOpportunities();await x.a.cancelOpportunityTarget('g','ETHUSDT');
 assert.equal(x.a.opp.groups[0].state,'ARMED');assert.equal(x.a.opp.groups[0].targets.length,1);assert.equal(x.a.opp.groups[0].targets[0].symbol,'BTCUSDT');assert.equal(x.a.opp.groups[0].linkedOrder.orderId,'123');assert.equal(x.a.opp.groups[0].cancelledTargets[0].symbol,'ETHUSDT');
 assert.equal(x.requests.filter(r=>r.opts.method==='POST').length,1);
});

test('active group capital can be edited using selected reserve with explicit confirmations, without changing targets',async()=>{
 const linked={symbol:'XRPUSDT',orderId:'123',clientId:'cpb'+'a'.repeat(28),price:'0.74',quantity:'1000',reserved:'740',filled:'0',spent:'0',status:'NEW'};
 let g={id:'g',state:'ARMED',budget:'740',targets:[{symbol:'PEPEUSDT',price:'0.0000037'}],linkedOrder:linked,expiresAt:new Date(Date.now()+3600000).toISOString()};
 const x=setup((url,opt)=>({ok:true,json:async()=>{
   if(opt.method==='POST'){assert.match(url,/opportunities\/g\/funding$/);const b=JSON.parse(opt.body);assert.equal(b.budget,'750');assert.equal(b.autoCancelConfirmation,'AUTORIZAR VINCULO AUTOMATICO DE UMA COMPRA');assert.equal(b.linkedOrder.orderId,'123');assert.equal(b.expectedFunding.budget,'740');g={...g,budget:b.budget,autoLink:true};return {success:true,group:g};}
   return url.includes('eligible-orders')?{success:true,orders:[linked],funding:{free:'10',locked:'740',total:'750'},ordersAvailable:true}:{success:true,groups:[g]};
 }}));
 await x.a.loadOpportunities();x.a.openCapitalEditor();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(x.a.opp.fundingGroup,'g');assert.equal(x.a.usableFunding(),'750');assert.equal(x.node('smOpportunityBudget').value,'740');
 x.node('smOpportunityBudget').value='750';x.node('smOpportunityAutoLink').checked=true;
 await x.a.saveOpportunityCapital();assert.ok(x.requests.every(r=>r.opts.method==='GET'));
 x.node('smOpportunityCancelConsent').checked=true;x.node('smOpportunityFundingConsent').checked=true;
 await x.a.saveOpportunityCapital();assert.equal(x.requests.filter(r=>r.opts.method==='POST').length,1);assert.equal(x.a.opp.groups[0].budget,'750');assert.equal(x.a.opp.groups[0].targets[0].symbol,'PEPEUSDT');
});

test('multi-window chart shows independent lines, dates and relative percentages, combines coincident prices and scales to visible windows',()=>{
 const x=setup(),lines=mockOrderLines(x),at=Date.now();
 x.s.quote={last:'0.00000382',low:'0.00000370'};
 x.s.lowWindows.set('PEPEUSDT',{levels:{48:{low:'0.0000036',updatedAt:at,source:'rolling'},72:{low:'0.0000036',updatedAt:at,source:'rolling'},168:{low:'0.0000034',updatedAt:at,source:'rolling'}}});
 for(const h of [24,48,72,168])x.node('smShowLow'+h+'h').checked=true;
 x.a.renderLow24h();assert.equal(lines.length,3);
 assert.match(lines.find(l=>l.options.price===.0000036).options.title,/48H\/72H/);
 assert.match(x.node('smLow168hStatus').textContent,/0.0000034 USDT/);
 assert.equal(x.a.openBuyAutoscale(()=>({priceRange:{minValue:.00000375,maxValue:.000004}})).priceRange.minValue,.0000034);
 x.node('smShowLow168h').checked=false;x.a.renderLow24h();assert.equal(lines.length,2);
 assert.equal(x.a.openBuyAutoscale(()=>({priceRange:{minValue:.00000375,maxValue:.000004}})).priceRange.minValue,.0000036);
 x.s.lowWindows.get('PEPEUSDT').levels[48].updatedAt=at-301000;x.s.lowWindows.get('PEPEUSDT').levels[72].updatedAt=at-301000;x.a.renderLow24h();
 assert.equal(lines.length,1);assert.match(x.node('smLow48hStatus').textContent,/indisponível/);
 x.a.clearLow24hLine();assert.equal(lines.length,0);
});
test('radar matches any selected period per coin without duplicates, discards expired data and preserves cap universe',()=>{
 const x=setup(),at=Date.now();
 const p=lowPair('BTC','100',null),q=lowPair('ETH','100','99.5'),r=lowPair('SOL','100','97');
 x.s.pairs=[p,q,r];ranked(x,x.s.pairs);x.s.lowCatalogAt=at;
 x.s.lowWindows.set('BTC',{levels:{48:{low:'99.5',updatedAt:at,source:'rolling'},72:{low:'99.2',updatedAt:at,source:'rolling'}}});
 x.s.lowWindows.set('SOL',{levels:{168:{low:'100',updatedAt:at-301000,source:'rolling'}}});
 const rows=x.a.nearLowRows(x.s.pairs);assert.equal(rows.length,2);assert.equal(rows.find(v=>v.p.id==='BTC').levels.length,2);
 x.s.lowPeriod='72';assert.deepEqual(Array.from(x.a.nearLowRows(x.s.pairs),v=>v.p.id),['BTC']);
 x.s.lowPeriod='168';assert.equal(x.a.nearLowRows(x.s.pairs).length,0);
 x.s.lowPeriod='all';x.a.renderNearLows();assert.match(x.node('smNearLowStatus').textContent,/Cobertura/);
});
test('one minimum is copied into an editable first-target draft, never sent as a real order',async()=>{
 const x=setup(()=>({ok:true,json:async()=>({success:true,orders:[],groups:[]})}));
 x.s.quote={last:'0.00000382',low:'0.0000037'};x.s.lowWindows.set('PEPEUSDT',{levels:{72:{low:'0.0000036',updatedAt:Date.now(),source:'rolling'}}});
 x.a.markLowTarget(72);await new Promise(resolve=>setImmediate(resolve));assert.equal(x.a.opp.draft[0].price,'0.0000036');
 assert.equal(x.a.opp.draft[0].symbol,'PEPEUSDT');assert.equal(x.node('smOpportunityConsent').checked,false);assert.ok(x.requests.every(r=>r.opts.method==='GET'));
});
test('window responses from a prior exchange are ignored and cache retains exact pair only',async()=>{
 let resolve;
 const x=setup(()=>new Promise(r=>resolve=r));const p=x.a.loadLowWindows();
 assert.match(x.requests[0].url,/low-windows/);assert.match(x.requests[0].url,/PEPEUSDT/);
 x.s.exchange='bybit';x.s.catalogEpoch++;x.s.lowWindowRequest=null;
 resolve({ok:true,json:async()=>({success:true,rows:[{symbol:'PEPEUSDT',levels:{48:{low:'0.0000036',updatedAt:Date.now()}}}]})});await p;
 assert.equal(x.s.lowWindows.size,0);
});

const positionResponse=(accountId,symbol,base,position)=>({ok:true,json:async()=>({success:true,exchange:'binance',symbol,base,quote:'USDT',accountId,position:{updatedAt:Date.now(),...position}})});
test('Market personal position summary is above chart controls; quote updates valuation and profit, line follows true average',async()=>{
 const pos={quantity:'1000',free:'700',locked:'300',averageEntry:'0.7',invested:'700',costStatus:'ESTIMATED'};
 const x=setup(()=>positionResponse('7','XRPUSDT','XRP',pos)),lines=mockOrderLines(x);
 x.s.pair={id:'XRPUSDT',base:'XRP',quote:'USDT'};x.s.chartKey='binance:XRPUSDT:15m';x.s.quote={last:'0.75'};x.s.lastSnapshot=Date.now();x.s.rates={USDT:{rate:5.7}};x.s.rateAt=Date.now();x.node('smShowPositionEntry').checked=true;
 await x.a.loadPosition(true);
 assert.equal(x.node('smPositionMetrics').hidden,false);assert.match(x.node('smPositionTitle').textContent,/XRP/);
 assert.match(x.node('smPositionQuantity').textContent,/Bloqueado: 300/);assert.equal(x.node('smPositionEntry').textContent,'0.7 USDT');
 assert.match(x.node('smPositionCost').textContent,/700,00 USDT/);assert.match(x.node('smPositionValue').textContent,/750,00 USDT/);
 assert.match(x.node('smPositionPnl').textContent,/50,00 USDT · \+7.14%/);assert.equal(x.node('smPositionPnlCard').dataset.tone,'positive');
 assert.equal(lines.length,1);assert.equal(lines[0].options.price,.7);assert.match(lines[0].options.title,/\+7.14%/);
 assert.equal(x.a.openBuyAutoscale(()=>({priceRange:{minValue:.72,maxValue:.8}})).priceRange.minValue,.7);
 x.s.quote={last:'0.65'};x.a.renderPosition();assert.match(x.node('smPositionPnl').textContent,/-50,00 USDT/);assert.equal(x.node('smPositionPnlCard').dataset.tone,'negative');assert.equal(lines.length,1);assert.match(lines[0].options.title,/-7.14%/);
 x.node('smShowPositionEntry').checked=false;x.a.renderPosition();assert.equal(lines.length,0);assert.equal(x.requests.length,1);assert.equal(x.requests[0].opts.method,'GET');
 assert.ok(html.indexOf('id="smPositionMetrics"')<html.indexOf('id="smPeriods"'));
});
test('Market position preserves confirmed value when cost cannot be established, hides stale price, removes holdings after account switch',async()=>{
 let pos={quantity:'1000',free:'1000',locked:'0',averageEntry:null,invested:null,costStatus:'UNAVAILABLE'};
 const x=setup(()=>positionResponse('7','PEPEUSDT','PEPE',pos)),lines=mockOrderLines(x);x.node('smShowPositionEntry').checked=true;
 await x.a.loadPosition(true);assert.equal(x.node('smPositionMetrics').hidden,false);assert.notEqual(x.node('smPositionValue').textContent,'—');assert.equal(x.node('smPositionCost').textContent,'—');assert.equal(x.node('smPositionPnl').textContent,'—');assert.match(x.node('smPositionStatus').textContent,/não concilia/);assert.equal(lines.length,0);
 x.s.quote=null;x.a.renderPosition();assert.equal(x.node('smPositionValue').textContent,'—');
 x.s.account='8';x.a.renderPosition();assert.equal(x.node('smPositionMetrics').hidden,true);assert.equal(x.node('smPositionQuantity').textContent,'—');assert.equal(x.s.positionData,null);
});
test('a stale private response cannot display holdings for a different account or pair; empty balance clears the chart immediately',async()=>{
 let resolve;
 const x=setup(()=>new Promise(r=>resolve=r)),lines=mockOrderLines(x);const first=x.a.loadPosition();
 x.s.pair={id:'XRPUSDT',base:'XRP',quote:'USDT'};x.s.chartKey='binance:XRPUSDT:15m';x.a.renderPosition();
 resolve(positionResponse('7','PEPEUSDT','PEPE',{quantity:'1',free:'1',locked:'0',costStatus:'ESTIMATED',averageEntry:'0.0000038',invested:'0.0000038'}));
 await first;assert.equal(x.s.positionData,null);assert.equal(x.node('smPositionMetrics').hidden,true);assert.equal(lines.length,0);
 const next=x.a.loadPosition(true);resolve(positionResponse('7','XRPUSDT','XRP',{quantity:'0',free:'0',locked:'0',costStatus:'EMPTY'}));await next;
 assert.match(x.node('smPositionStatus').textContent,/Nenhum saldo de XRP/);assert.equal(x.node('smPositionMetrics').hidden,true);
});

test('workspace launches with discovery collapsed; selecting each panel keeps chart and order entry intact',()=>{
  const x=setup();
  for(const id of ['smOverviewPanel','smRadarPanel','smNearLowPanel'])assert.match(html,new RegExp('id="'+id+'"[^>]* hidden'));
  x.a.setWorkspacePanel('trade');
  for(const id of ['smOverviewPanel','smRadarPanel','smNearLowPanel'])assert.equal(x.node(id).hidden,true);
  for(const [key,id] of [['radar','smRadarPanel'],['lows','smNearLowPanel'],['overview','smOverviewPanel']]){
    x.a.setWorkspacePanel(key);
    for(const panel of ['smOverviewPanel','smRadarPanel','smNearLowPanel'])assert.equal(x.node(panel).hidden,panel!==id);
    assert.equal(x.s.workspacePanel,key);
  }
  x.a.revealOpportunitySettings();assert.equal(x.node('smOpportunitySettings').open,true);assert.equal(x.s.workspacePanel,'trade');
  assert.match(html,/<details class="sm-chart-disclosure" id="smIndicatorSettings">/);
  assert.match(html,/<details class="sm-chart-disclosure" id="smMinimumSettings">/);
  for(const id of ['smShowLow24h','smShowLow48h','smShowLow72h','smShowLow168h','smShowFills','smShowOpenBuys','smMaToggle'])assert.match(html,new RegExp('id="'+id+'"[^>]* checked'));
  assert.equal(x.requests.length,0);
});
test('buy radar paginates all fresh favorable signals and exposes their count',()=>{
  const x=setup();const rows=Array.from({length:9},(_,i)=>({symbol:'P'+i,base:'P'+i,quote:'USDT',favorable:true,rsi:55,last:'1',expiresAt:Date.now()+10000}));
  x.s.pairs=rows.map(r=>({id:r.symbol}));x.s.radar={rows,analyzed:9,checked:9,updatedAt:Date.now()};
  x.a.renderRadar();assert.equal(x.node('smRadarCount').textContent,9);assert.equal(x.node('smRadarRows').children.length,6);
  x.s.radarPage=1;x.a.renderRadar();assert.equal(x.node('smRadarRows').children.length,3);assert.equal(x.node('smRadarNext').disabled,true);
  assert.equal(x.node('smRadarRows').children[0].children[0].children[0].textContent,'P6/USDT');
});
test('compact low cards combine equal prices but retain every matching time window',()=>{
  const x=setup(),p=lowPair('BTC','100.5','100');x.s.pairs=[p];ranked(x,[p]);x.s.lowCatalogAt=Date.now();
  x.s.lowWindows.set(p.id,{levels:{48:{low:'100.0',source:'rolling',updatedAt:Date.now()},72:{low:'100',source:'rolling',updatedAt:Date.now()},168:{low:'99.8',source:'hourly',updatedAt:Date.now()}}});
  x.a.renderNearLows();const stats=x.node('smNearLowRows').children[0].children[1];
  const labels=stats.children.filter(n=>n.className==='sm-low-price-row').map(n=>n.children[0].textContent);
  assert.equal(labels.length,2);assert.match(labels[0],/24h \/ 48h \/ 72h/);assert.match(labels[1],/7 dias \(aprox\.\)/);
});

test('Market displays a clearly labeled estimated cost, P/L and chart entry for a near-reconciled balance',async()=>{
 const pos={quantity:'1000',free:'1000',locked:'0',averageEntry:'0.7',invested:'700',costStatus:'ESTIMATED',costMethod:'NEAR_MATCH',differencePct:'0.05',reconstructedQuantity:'999.5'};
 const x=setup(()=>positionResponse('7','XRPUSDT','XRP',pos)),lines=mockOrderLines(x);
 x.s.pair={id:'XRPUSDT',base:'XRP',quote:'USDT'};x.s.chartKey='binance:XRPUSDT:15m';x.s.quote={last:'0.75'};x.s.lastSnapshot=Date.now();x.node('smShowPositionEntry').checked=true;
 await x.a.loadPosition(true);
 assert.match(x.node('smPositionEntryLabel').textContent,/Custo médio estimado/);
 assert.match(x.node('smPositionCostLabel').textContent,/estimado/);
 assert.match(x.node('smPositionPnl').textContent,/50,00 USDT/);
 assert.match(x.node('smPositionStatus').textContent,/0,05% \(limite 1%\)/);
 assert.match(lines[0].options.title,/CUSTO MÉDIO EST\./);
});
test('Market shows last confirmed purchase as a separate reference without inventing total cost or P/L',async()=>{
 const pos={quantity:'1000',free:'1000',locked:'0',averageEntry:null,invested:null,costStatus:'UNAVAILABLE',lastPurchase:{quantity:'100',averageEntry:'0.7445',invested:'74.45'}};
 const x=setup(()=>positionResponse('7','XRPUSDT','XRP',pos)),lines=mockOrderLines(x);
 x.s.pair={id:'XRPUSDT',base:'XRP',quote:'USDT'};x.s.chartKey='binance:XRPUSDT:15m';x.s.quote={last:'0.75'};x.s.lastSnapshot=Date.now();x.node('smShowPositionEntry').checked=true;
 await x.a.loadPosition(true);
 assert.match(x.node('smPositionStatus').textContent,/Última compra executada: 0.7445 USDT/);
 assert.match(x.node('smPositionStatus').textContent,/não custo de toda a posição/);
 assert.equal(x.node('smPositionCost').textContent,'—');assert.equal(x.node('smPositionPnl').textContent,'—');assert.equal(lines.length,0);
});

test('Market explains a latest-buy balance match is an estimate, with actual net quantity and chart reference',async()=>{
 const pos={quantity:'997.5015',free:'997.5015',locked:'0',averageEntry:'0.745245245245245245',executionAverage:'0.7445',invested:'743.38325',costStatus:'ESTIMATED',costMethod:'LATEST_BUY_MATCH',differencePct:'0',reconstructedQuantity:'997.5015',historyDifferencePct:'25'};
 const x=setup(()=>positionResponse('7','XRPUSDT','XRP',pos)),lines=mockOrderLines(x);
 x.s.pair={id:'XRPUSDT',base:'XRP',quote:'USDT'};x.s.chartKey='binance:XRPUSDT:15m';x.s.quote={last:'0.7428'};x.s.lastSnapshot=Date.now();x.node('smShowPositionEntry').checked=true;
 await x.a.loadPosition(true);
 assert.match(x.node('smPositionStatus').textContent,/última compra executada/);assert.match(x.node('smPositionStatus').textContent,/histórico completo não concilia/);
 assert.match(x.node('smPositionPnlLabel').textContent,/estimado/);assert.match(x.node('smPositionPnl').textContent,/-2,44 USDT/);assert.match(lines[0].options.title,/COMPRA EXECUTADA/);assert.equal(lines[0].options.price,.7445);assert.equal(x.node('smPositionEntry').textContent,'0.7445 USDT');assert.match(x.node('smPositionUnitCost').textContent,/0\.745245/);
});

test('XRP screenshot: actual 0.7445 execution appears on card and chart; actual net P/L still includes acquisition fee',async()=>{
 const pos={quantity:'997.5015',free:'997.5015',locked:'0',averageEntry:'0.745245245245245245',executionAverage:'0.7445',invested:'743.38325',costStatus:'ESTIMATED',costMethod:'LATEST_BUY_MATCH',differencePct:'0',reconstructedQuantity:'997.5015'};
 const o={id:'order1',symbol:'XRPUSDT',state:'FILLED',createdAt:'2026-12-30T16:02:11Z',orderId:'16039133146',filled:'998.5',spent:'743.38325',executionAverage:'0.7445',preview:{base:'XRP',quote:'USDT',type:'LIMIT',price:'0.7445',budget:'743.38325',quantity:'998.5'}};
 const x=setup(url=>url.includes('/orders?')?{ok:true,json:async()=>({success:true,orders:[o]})}:positionResponse('7','XRPUSDT','XRP',pos)),lines=mockOrderLines(x);
 x.s.pair={id:'XRPUSDT',base:'XRP',quote:'USDT'};x.s.chartKey='binance:XRPUSDT:15m';x.s.quote={last:'0.7481'};x.s.lastSnapshot=Date.now();x.node('smShowPositionEntry').checked=true;
 await x.a.loadPosition(true);await x.a.loadHistory();
 assert.equal(x.node('smPositionEntry').textContent,'0.7445 USDT');
 assert.match(x.node('smPositionUnitCost').textContent,/0\.745245/);
 assert.match(x.node('smPositionPnl').textContent,/2,85 USDT · \+0.38%/);
 assert.equal(lines[0].options.price,.7445);
 assert.match(lines[0].options.title,/COMPRA EXECUTADA · P\/L/);
 const cells=x.node('smHistory').children[0].children;
 assert.equal(cells[3].textContent,'0.7445 USDT');assert.equal(cells[4].textContent,'743.38325 USDT');
 // Price improvement must never silently show the requested limit as the fill.
 o.preview.price='0.75';o.preview.budget='748.875';await x.a.loadHistory();
 const changed=x.node('smHistory').children[0].children;
 assert.equal(changed[3].textContent,'0.7445 USDT');assert.match(changed[3].children[1].textContent,/Limite 0.75 USDT/);
 assert.equal(changed[4].textContent,'743.38325 USDT');assert.match(changed[4].children[1].textContent,/Solicitado 748.875 USDT/);
});
