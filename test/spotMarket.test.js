const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeMarkets,normalizeTicker,normalizeCandles,normalizeBook,createMarketData}=require('../backend/services/spotMarketData');
const {validateBuy,orderPayload,normalizeStatus,executionAverageFromTotals,normalizeBinancePosition,readBinancePositionCost,createTrader}=require('../backend/services/spotMarketOrders');
const exs=['binance','bybit','okx','kucoin','bitget'];
const raw={
  binance:{symbols:[{symbol:'ETHBTC',baseAsset:'ETH',quoteAsset:'BTC',status:'TRADING',isSpotTradingAllowed:true,orderTypes:['LIMIT','MARKET'],quoteOrderQtyMarketAllowed:true,quoteAssetPrecision:8,filters:[{filterType:'LOT_SIZE',stepSize:'0.001',minQty:'0.001',maxQty:'1000'},{filterType:'PRICE_FILTER',tickSize:'0.000001',minPrice:'0.000001',maxPrice:'1000'},{filterType:'MIN_NOTIONAL',minNotional:'0.0001',applyToMarket:true}]}]},
  bybit:{list:[{symbol:'ETHBTC',baseCoin:'ETH',quoteCoin:'BTC',status:'Trading',lotSizeFilter:{basePrecision:'0.001',quotePrecision:'0.000001',minOrderQty:'0.001',minOrderAmt:'0.0001',maxLimitOrderQty:'1000'},priceFilter:{tickSize:'0.000001'}}]},
  okx:[{instId:'ETH-BTC',baseCcy:'ETH',quoteCcy:'BTC',instType:'SPOT',state:'live',lotSz:'0.001',tickSz:'0.000001',minSz:'0.001',maxLmtSz:'1000'}],
  kucoin:[{symbol:'ETH-BTC',baseCurrency:'ETH',quoteCurrency:'BTC',enableTrading:true,baseIncrement:'0.001',quoteIncrement:'0.000001',priceIncrement:'0.000001',minFunds:'0.0001',baseMinSize:'0.001',baseMaxSize:'1000'}],
  bitget:[{symbol:'ETHBTC',baseCoin:'ETH',quoteCoin:'BTC',status:'online',pricePrecision:'6',quantityPrecision:'3',quotePrecision:'6',minTradeAmount:'0.001',maxTradeAmount:'1000'}]
};
test('all five catalog adapters preserve non-USDT pairs and per-venue exact symbols',()=>{
  for(const ex of exs){const [m]=normalizeMarkets(ex,raw[ex]);assert.equal(m.base,'ETH');assert.equal(m.quote,'BTC');assert.equal(m.id,['okx','kucoin'].includes(ex)?'ETH-BTC':'ETHBTC');assert.equal(m.tick,'0.000001');assert.equal(m.step,'0.001');assert.equal(m.limit,true);assert.equal(m.market,true);}
});
test('Binance nontrading or disabled Spot markets excluded, market purchase support checked',()=>{
 const m=raw.binance.symbols[0];assert.equal(normalizeMarkets('binance',{symbols:[{...m,status:'BREAK'},{...m,isSpotTradingAllowed:false}]}).length,0);
 assert.equal(normalizeMarkets('binance',{symbols:[{...m,quoteOrderQtyMarketAllowed:false} ]})[0].market,false);
});
test('candles use real quote precision, correct KuCoin field order and reject invalid rows',()=>{
 const regular=[['1700000120000','0.00000388','0.00000399','0.00000380','0.00000391','1234'],['1700000060000','0.00000382','0.00000390','0.00000380','0.00000388','122']];
 for(const ex of exs){const src=ex==='kucoin'?regular.map(x=>[String(Number(x[0])/1000),x[1],x[4],x[2],x[3],x[5]]):regular;const r=normalizeCandles(ex,ex==='bybit'?{list:src}:src);assert.equal(r[0].time,1700000060);assert.equal(r[1].close,'0.00000391');assert.equal(r[1].high,'0.00000399');}
 assert.throws(()=>normalizeCandles('binance',[[1700000000000,'1','1','2','1','3']]),/Candles/);
});
test('books sorted correctly, positive actual order levels only',()=>{
 const book={asks:[['30','1'],['20','2'],['1','0']],bids:[['10','1'],['15','2']]};
 for(const ex of exs){const b=normalizeBook(ex,ex==='bybit'?{a:book.asks,b:book.bids}:ex==='okx'?[book]:book);assert.deepEqual(b.asks.map(x=>x[0]),['20','30']);assert.equal(b.bids[0][0],'15');}
});
test('market and limit validation all exchanges uses native quote currency, never base spend',()=>{
 for(const ex of exs){const m=normalizeMarkets(ex,raw[ex])[0];const market=validateBuy(m,{type:'MARKET',budget:'0.01'},'0.02','0.05');assert.equal(market.budget,'0.01');assert.equal(market.quantity,'0.2');assert.equal(market.quote,'BTC');const limit=validateBuy(m,{type:'LIMIT',price:'0.045',quantity:'0.2'},'0.02','0.05');assert.equal(limit.budget,'0.009');assert.equal(limit.quantity,'0.2');assert.throws(()=>validateBuy(m,{type:'MARKET',budget:'0.021'},'0.02','0.05'),/insuficiente/);assert.throws(()=>validateBuy(m,{type:'LIMIT',price:'0.0450001',quantity:'0.2'},'0.02','0.05'),/incremento/);assert.throws(()=>validateBuy(m,{type:'LIMIT',price:'0.045',quantity:'0.2001'},'0.02','0.05'),/incremento/);}
});
test('order payloads use native quote amount for MARKET and base quantity for LIMIT; no leverage',()=>{
 const id='cpb'+'a'.repeat(28);
 for(const ex of exs){const m=normalizeMarkets(ex,raw[ex])[0],v=validateBuy(m,{type:'MARKET',budget:'0.01'},'0.02','0.05'),[path,b]=orderPayload(ex,v,id);
 assert.match(path,/order/i);assert.equal(b.quoteOrderQty??b.qty??b.sz??b.funds??b.size,'0.01');assert.equal(b.symbol??b.instId,m.id);if(ex==='bybit')assert.equal(b.isLeverage,0);if(ex==='okx')assert.equal(b.tdMode,'cash');const [,l]=orderPayload(ex,validateBuy(m,{type:'LIMIT',price:'0.045',quantity:'0.2'},'0.02','0.05'),id);assert.equal(l.quantity??l.qty??l.sz??l.size,'0.2');}
});
test('timeout or duplicate after POST is ambiguous and never retried',async()=>{
 let calls=0;const t=createTrader('binance',{key:'test-key',secret:'test-secret'},{fetcher:async()=>{calls++;throw Error('timeout');}});
 const v=validateBuy(normalizeMarkets('binance',raw.binance)[0],{type:'MARKET',budget:'0.01'},'0.02','0.05');
 await assert.rejects(()=>t.place(v,'cpb'+'a'.repeat(28)),e=>e.unknown===true);assert.equal(calls,1);
 const dup=createTrader('binance',{key:'x',secret:'y'},{fetcher:async()=>({ok:false,status:400,json:async()=>({code:-2010,msg:'Duplicate order sent.'})})});
 await assert.rejects(()=>dup.place(v,'cpb'+'b'.repeat(28)),e=>e.unknown===true);
});
test('ack is not a fill, lookup validates owner-generated ID, side and exact pair',async()=>{
 const id='cpb'+'a'.repeat(28),v=validateBuy(normalizeMarkets('binance',raw.binance)[0],{type:'MARKET',budget:'0.01'},'0.02','0.05');
 let calls=0;const t=createTrader('binance',{key:'fake',secret:'fake'},{fetcher:async(url,options)=>{calls++;assert.equal(new URL(url).hostname,'api.binance.com');assert.equal(options.method,'POST');return {ok:true,status:200,json:async()=>({symbol:'ETHBTC',orderId:123,clientOrderId:id})};}});
 assert.deepEqual(await t.place(v,id),{orderId:'123',state:'ACCEPTED'});assert.equal(calls,1);
 const d={clientOrderId:id,symbol:'ETHBTC',side:'BUY',orderId:123,status:'FILLED',executedQty:'0.2',cummulativeQuoteQty:'0.01'};
 assert.equal(normalizeStatus('binance',d,id,'ETHBTC').state,'FILLED');assert.equal(normalizeStatus('binance',{...d,side:'SELL'},id,'ETHBTC'),null);assert.equal(normalizeStatus('binance',{...d,symbol:'ETHUSDT'},id,'ETHBTC'),null);
});
test('public market data fetches only known hosts and valid catalog pairs, partial data does not fabricate',async()=>{
 const urls=[];const fetcher=async url=>{const u=new URL(url);urls.push(u);assert.equal(u.hostname,'api.binance.com');const p=u.pathname;
 const d=p.endsWith('exchangeInfo')?raw.binance:p.endsWith('ticker/24hr')?(u.searchParams.has('symbol')?{symbol:'ETHBTC',lastPrice:'0.05',priceChangePercent:'1.25'}:[{symbol:'ETHBTC',lastPrice:'0.05',priceChangePercent:'1.25'}]):p.endsWith('klines')?[[1700000000000,'0.05','0.06','0.04','0.05','1']]:p.endsWith('depth')?{asks:[['0.05','2']],bids:[['0.04','1']]}:null;
 return {ok:d!==null,status:d!==null?200:503,json:async()=>d};};
 const service=createMarketData({fetcher});
 const [a,b]=await Promise.all([service.catalog('binance'),service.catalog('binance')]);assert.equal(a[0].ticker.change,1.25);assert.deepEqual(a,b);assert.equal(urls.filter(x=>x.pathname.endsWith('exchangeInfo')).length,1);
 const snapshot=await service.snapshot('binance','ETHBTC','15m');assert.equal(snapshot.candles[0].close,'0.05');assert.equal(snapshot.trades,null);assert.equal(snapshot.book.asks[0][0],'0.05');
 const fresh=await service.ticker('binance','ETHBTC',{fresh:true});assert.equal(fresh.last,'0.05');assert.ok(urls.some(x=>x.searchParams.get('symbol')==='ETHBTC'&&x.pathname.endsWith('ticker/24hr')));
 await assert.rejects(()=>service.snapshot('binance','BADPAIR','15m'),/não disponível/);await assert.rejects(()=>service.snapshot('binance','ETHBTC','1x'),/Período/);
});
test('unknown ticker values do not get zero or green percent',()=>{const t=normalizeTicker('binance',[{symbol:'ETHBTC',lastPrice:'0.05'}]).get('ETHBTC');assert.equal(t.change,null);assert.equal(t.volume,null);});

test('Binance private execution history uses signed GET only with the exact symbol and returns actual fills, not orders',async()=>{
 const requests=[],now=1700000000000;
 const raw=[
   {symbol:'ETHBTC',id:11,time:now-1000,isBuyer:false,price:'0.05',qty:'1.25'},
   {symbol:'ETHBTC',id:10,time:now-2000,isBuyer:true,price:'0.04',qty:'2'},
   {symbol:'ETHBTC',id:10,time:now-2000,isBuyer:true,price:'0.04',qty:'2'},
   {symbol:'BTCUSDT',id:12,time:now-1500,isBuyer:true,price:'100',qty:'1'},
   {symbol:'ETHBTC',id:13,time:now,isBuyer:true,price:'0.04',qty:'0'},
   {symbol:'ETHBTC',id:14,time:now,side:'BUY',price:'0.04',qty:'2'}
 ];
 const trader=createTrader('binance',{key:'test-key',secret:'test-secret'},{now:()=>now,fetcher:async(url,opts)=>{requests.push({url:new URL(url),opts});return {ok:true,status:200,json:async()=>raw};}});
 const d=await trader.fills('ETHBTC');
 assert.equal(requests.length,1);const {url,opts}=requests[0];
 assert.equal(url.pathname,'/api/v3/myTrades');assert.equal(url.searchParams.get('symbol'),'ETHBTC');assert.equal(url.searchParams.get('limit'),'1000');
 assert.ok(url.searchParams.get('signature'));assert.equal(opts.method,'GET');assert.equal(opts.headers['X-MBX-APIKEY'],'test-key');
 assert.deepEqual(d.fills,[{id:'10',time:now-2000,side:'BUY',price:'0.04',quantity:'2'},{id:'11',time:now-1000,side:'SELL',price:'0.05',quantity:'1.25'}]);
 assert.equal(d.partial,true);assert.equal(d.limited,false);assert.equal(d.updatedAt,now);
 await assert.rejects(()=>trader.fills('ETHBTC/INVALID'),/Binance Spot/);assert.equal(requests.length,1);
});

test('Binance open buys use signed read-only exact-symbol request, with only live limit buys and remaining quantity',async()=>{
 const calls=[],symbol='ETHBTC',now=1700000000000;
 const order=(id,over={})=>({symbol,orderId:id,side:'BUY',type:'LIMIT',status:'NEW',price:'0.05000000',origQty:'10',executedQty:'0',...over});
 const data=[order(1),order(2,{status:'PARTIALLY_FILLED',executedQty:'2.125'}),order(3,{side:'SELL'}),order(4,{type:'MARKET'}),order(5,{status:'FILLED',executedQty:'10'}),order(6,{symbol:'BTCUSDT'}),order(7,{status:'PARTIALLY_FILLED',executedQty:'10'}),order(8,{type:'LIMIT_MAKER',price:'0.04'})];
 const t=createTrader('binance',{key:'test-key',secret:'test-secret'},{now:()=>now,fetcher:async(url,opts)=>{calls.push({url:new URL(url),opts});return {ok:true,status:200,json:async()=>data};}});
 const result=await t.openBuys(symbol);
 assert.equal(calls.length,1);assert.equal(calls[0].url.pathname,'/api/v3/openOrders');assert.equal(calls[0].url.searchParams.get('symbol'),symbol);
 assert.ok(calls[0].url.searchParams.get('signature'));assert.equal(calls[0].opts.method,'GET');
 assert.deepEqual(result.orders,[{id:'1',price:'0.05',quantity:'10',filled:'0',remaining:'10',state:'OPEN'},{id:'2',price:'0.05',quantity:'10',filled:'2.125',remaining:'7.875',state:'PARTIAL'},{id:'8',price:'0.04',quantity:'10',filled:'0',remaining:'10',state:'OPEN'}]);
 assert.equal(result.partial,true);assert.equal(result.updatedAt,now);
 await assert.rejects(()=>t.openBuys('ETHBTC/INVALID'),/Binance Spot/);assert.equal(calls.length,1);
});

const posMarket={id:'XRPUSDT',base:'XRP',quote:'USDT'};
const posTrade=(id,isBuyer,qty,quoteQty,commission='0',commissionAsset='USDT')=>({id,symbol:'XRPUSDT',time:1700000000000+id,isBuyer,qty,quoteQty,commission,commissionAsset});
test('position weighted cost includes acquisition fees, locked quantity and reduces cost proportionally for partial sales',()=>{
 const trades=[posTrade(1,true,'100','50','1','XRP'),posTrade(2,true,'101','70','2','USDT'),posTrade(3,false,'50','40')];
 // 200 XRP acquired for 122 USDT, 50 sold: 150 remaining at 0.61 USDT.
 const d=normalizeBinancePosition(posMarket,{free:'100',locked:'50'},[...trades].reverse());
 assert.deepEqual(d,{free:'100',locked:'50',quantity:'150',averageEntry:'0.61',executionAverage:'0.597014925373134328',invested:'91.5',thirdAssetFees:false,historyLimited:false,costStatus:'ESTIMATED'});
 const next=normalizeBinancePosition(posMarket,{free:'5',locked:'0'},[...trades,posTrade(4,false,'150','100'),posTrade(5,true,'5','4','0.01','BNB')]);
 assert.equal(next.averageEntry,'0.8');assert.equal(next.invested,'4');assert.equal(next.thirdAssetFees,true);
});
test('position never invents acquisition cost for deposits, missing trades, incomplete inventory or malformed fees',()=>{
 const b={free:'115',locked:'0'},tr=[posTrade(1,true,'100','70')];
 for(const history of [tr,[],null,[posTrade(1,false,'1','1'),...tr],[{...posTrade(1,true,'115','70'),commission:'bad'}]]){
   const d=normalizeBinancePosition(posMarket,b,history);assert.equal(d.quantity,'115');assert.equal(d.averageEntry,null);assert.equal(d.invested,null);assert.equal(d.costStatus,'UNAVAILABLE');
 }
 assert.equal(normalizeBinancePosition(posMarket,{free:'0',locked:'0'},tr).costStatus,'EMPTY');
});
test('position trader signs only GET account and exact trade history; never counts Simple Earn, orders, or other assets',async()=>{
 const calls=[],clock=1700000100000;
 const trader=createTrader('binance',{key:'test',secret:'test'},{now:()=>clock,fetcher:async(url,opts)=>{
   const u=new URL(url);calls.push(u.pathname);assert.equal(opts.method,'GET');assert.ok(u.searchParams.has('signature'));
   if(u.pathname==='/api/v3/account')return {ok:true,status:200,json:async()=>({accountType:'SPOT',canTrade:false,balances:[{asset:'LDXRP',free:'5000',locked:'0'},{asset:'XRP',free:'100',locked:'50'},{asset:'USDT',free:'2000',locked:'100'}]})};
   assert.equal(u.pathname,'/api/v3/myTrades');assert.equal(u.searchParams.get('symbol'),'XRPUSDT');assert.equal(u.searchParams.get('limit'),'1000');
   return {ok:true,status:200,json:async()=>[posTrade(1,true,'150','105')]};
 }});
 const d=await trader.position(posMarket);assert.equal(d.quantity,'150');assert.equal(d.invested,'105');assert.equal(d.averageEntry,'0.7');assert.equal(d.updatedAt,clock);assert.deepEqual(calls,['/api/v3/account','/api/v3/myTrades']);
});
test('position keeps confirmed holdings if trade history fails; for zero Spot balance does not fetch history',async()=>{
 let calls=[],empty=false;
 const trader=createTrader('binance',{key:'test',secret:'test'},{fetcher:async(url)=>{
   const path=new URL(url).pathname;calls.push(path);
   if(path==='/api/v3/account')return {ok:true,status:200,json:async()=>({accountType:'SPOT',balances:[{asset:'LDXRP',free:'1000',locked:'0'},...(empty?[]:[{asset:'XRP',free:'1',locked:'5'}])]})};
   throw Error('history unreachable');
 }});
 const d=await trader.position(posMarket);assert.equal(d.quantity,'6');assert.equal(d.historyError,true);assert.equal(d.averageEntry,null);
 empty=true;calls=[];assert.equal((await trader.position(posMarket)).costStatus,'EMPTY');assert.deepEqual(calls,['/api/v3/account']);
});

test('recent executed XRP buy reconciles 997.5015 net units after an earlier unmatched sale',()=>{
 const trades=[posTrade(1,false,'2000','1500'),posTrade(2,true,'998.5','743.38325','0.9985','XRP')];
 const d=normalizeBinancePosition(posMarket,{free:'997.5015',locked:'0'},trades);
 assert.equal(d.costStatus,'ESTIMATED');assert.equal(d.costMethod,'RECENT_CYCLE');assert.equal(d.invested,'743.38325');assert.equal(d.reconstructedQuantity,'997.5015');assert.equal(d.differencePct,'0');
 assert.ok(Math.abs(Number(d.averageEntry)-743.38325/997.5015)<1e-12);assert.equal(d.executionAverage,'0.7445');
});
test('shared display calculation preserves position screen 1% tolerance with explicit estimate and actual quantity',()=>{
 const tr=[posTrade(1,true,'100','70')];
 for(const [free,expected] of [['100.01','70.007'],['99.5','69.65']]){
   const d=normalizeBinancePosition(posMarket,{free,locked:'0'},tr);
   assert.equal(d.costStatus,'ESTIMATED');assert.equal(d.costMethod,'NEAR_MATCH');assert.equal(d.reconstructedQuantity,'100');assert.equal(d.averageEntry,'0.7');assert.equal(d.invested,expected);assert.ok(Number(d.differencePct)>0&&Number(d.differencePct)<=1);
 }
 const d=normalizeBinancePosition(posMarket,{free:'110',locked:'0'},tr);
 assert.equal(d.costStatus,'UNAVAILABLE');assert.equal(d.invested,null);assert.equal(d.averageEntry,null);assert.equal(d.lastPurchase.averageEntry,'0.7');assert.equal(d.lastPurchase.invested,'70');
});
test('fallback latest purchase aggregates actual fills but never assigns unknown holdings their cost',()=>{
 const orders=[{...posTrade(1,true,'50','35'),orderId:5},{...posTrade(2,true,'20','15','0.02','XRP'),orderId:7},{...posTrade(3,true,'80','60','0.08','XRP'),orderId:7}];
 const d=normalizeBinancePosition(posMarket,{free:'300',locked:'0'},orders);
 assert.equal(d.costStatus,'UNAVAILABLE');assert.equal(d.averageEntry,null);assert.equal(d.invested,null);assert.equal(d.lastPurchase.quantity,'99.9');assert.equal(d.lastPurchase.invested,'75');assert.equal(d.lastPurchase.time,orders[2].time);
});
test('both display paths use the same read-only calculator and the actual Binance account and symbol',async()=>{
 const tr=[posTrade(1,false,'100','70'),posTrade(2,true,'100','80')],balance={free:'90',locked:'10'};
 const fromPanel=await readBinancePositionCost(posMarket,balance,async symbol=>{assert.equal(symbol,'XRPUSDT');return tr;});
 const trader=createTrader('binance',{key:'test',secret:'test'},{now:()=>1700000100000,fetcher:async(url,opts)=>{
   const u=new URL(url);assert.equal(opts.method,'GET');if(u.pathname==='/api/v3/account')return {ok:true,status:200,json:async()=>({accountType:'SPOT',balances:[{asset:'XRP',...balance}]})};
   assert.equal(u.pathname,'/api/v3/myTrades');assert.equal(u.searchParams.get('symbol'),'XRPUSDT');return {ok:true,status:200,json:async()=>tr};
 }});
 const {updatedAt,...fromMarket}=await trader.position(posMarket);
 assert.deepEqual(fromMarket,fromPanel);
 const panelSource=require('node:fs').readFileSync(require.resolve('../backend/routes/panel'),'utf8');
 assert.match(panelSource,/spotCost = await require\("\.\.\/services\/spotMarketOrders"\)\.readBinancePositionCost/);
 assert.match(panelSource,/const entry=await calcularPrecoMedio\(c\.client,c\.symbol,total,c\.market\)/);
});

test('a final actual order with net units exactly matching the balance recovers a labeled latest-buy estimate despite old unmatched inventory',()=>{
 const old={...posTrade(1,true,'250','200'),orderId:1};
 const fills=[{...posTrade(2,true,'498.5','371.13325','0.4985','XRP'),orderId:2},{...posTrade(3,true,'500','372.25','0.5','XRP'),orderId:2}];
 const d=normalizeBinancePosition(posMarket,{free:'997.5015',locked:'0'},[old,...fills]);
 assert.equal(d.costMethod,'LATEST_BUY_MATCH');assert.equal(d.costStatus,'ESTIMATED');assert.equal(d.executionAverage,'0.7445');assert.equal(d.invested,'743.38325');assert.equal(d.reconstructedQuantity,'997.5015');assert.equal(d.differencePct,'0');assert.ok(Number(d.historyDifferencePct)>1);
 const later=normalizeBinancePosition(posMarket,{free:'997.5015',locked:'0'},[old,...fills,posTrade(4,false,'50','40')]);
 assert.equal(later.costStatus,'UNAVAILABLE');assert.equal(later.invested,null);assert.equal(later.lastPurchase.invested,'743.38325');
 const interleaved=normalizeBinancePosition(posMarket,{free:'997.5015',locked:'0'},[old,fills[0],{...posTrade(3,true,'20','14'),orderId:3},{...fills[1],id:4,time:fills[1].time+1}]);
 assert.equal(interleaved.costStatus,'UNAVAILABLE');
});

test('real XRP execution price is not raised by base or quote fees, including after partial sales',()=>{
 const buy={...posTrade(1,true,'998.5','743.38325','0.9985','XRP'),price:'0.74450000'};
 const d=normalizeBinancePosition(posMarket,{free:'997.5015',locked:'0'},[buy]);
 assert.equal(d.executionAverage,'0.7445');assert.equal(d.averageEntry,'0.745245245245245245');assert.equal(d.invested,'743.38325');
 const partial=normalizeBinancePosition(posMarket,{free:'497.5015',locked:'0'},[buy,{...posTrade(2,false,'500','375'),price:'0.75'}]);
 assert.equal(partial.executionAverage,'0.7445');assert.ok(Number(partial.averageEntry)>Number(partial.executionAverage));
 const quoteFee=normalizeBinancePosition(posMarket,{free:'100',locked:'0'},[{...posTrade(1,true,'100','74.45','0.07445','USDT'),price:'0.7445'}]);
 assert.equal(quoteFee.executionAverage,'0.7445');assert.equal(quoteFee.averageEntry,'0.7452445');assert.equal(quoteFee.invested,'74.52445');
});
test('multiple execution prices are weighted by gross filled quantity, not commission or requested order limit',()=>{
 const fills=[{...posTrade(1,true,'100','74.4','0.1','XRP'),price:'0.744',orderId:10},{...posTrade(2,true,'300','223.5','0.2235','USDT'),price:'0.745',orderId:10}];
 const d=normalizeBinancePosition(posMarket,{free:'399.9',locked:'0'},fills);
 assert.equal(d.executionAverage,'0.74475');assert.equal(d.invested,'298.1235');assert.ok(Number(d.averageEntry)>.74475);
 const unknown=normalizeBinancePosition(posMarket,{free:'1000',locked:'0'},fills);
 assert.equal(unknown.executionAverage,null);assert.equal(unknown.lastPurchase.executionAverage,'0.74475');assert.equal(unknown.lastPurchase.executedQuantity,'400');
 const rounded=normalizeBinancePosition(posMarket,{free:'3',locked:'0'},[{...posTrade(1,true,'3','0.33333333'),price:'0.111111111'}]);
 assert.equal(rounded.executionAverage,'0.111111111');assert.equal(rounded.invested,'0.33333333');
});
test('orders expose actual executed weighted price from confirmed totals, never requested amount or zero fills',()=>{
 assert.equal(executionAverageFromTotals('998.5','743.38325'),'0.7445');
 assert.equal(executionAverageFromTotals('400','297.9'),'0.74475');
 for(const [qty,spent] of [['0','743.38'],['998.5',null],['998.5','0'],[null,'100'],['bad','1']])assert.equal(executionAverageFromTotals(qty,spent),null);
 const source=require('node:fs').readFileSync(require.resolve('../backend/routes/spotMarket'),'utf8');
 assert.match(source,/executionAverage:executionAverageFromTotals\(r\.filled,r\.spent\)/);
});
