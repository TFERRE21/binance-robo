"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const html=fs.readFileSync(path.join(__dirname,"../publico/index.html"),"utf8");
const code=html.slice(html.indexOf("let operationPositionsAccount="),html.indexOf("async function loadBtcChart("));
const t=1798131600000;
function data(symbol,interval,price){
  return {success:true,symbol,interval,rows:[[t,price,price,price,price,"50"]],updatedAt:t};
}
function setup(fetcher){
  const cards=["PEPEUSDT","ETHUSDT"].map(symbol=>({getAttribute:()=>symbol,hidden:false}));
  const els=new Map(),charts=[],sockets=[];
  const getElementById=id=>{
    if(!els.has(id))els.set(id,{textContent:"",innerHTML:"",dataset:{},clientHeight:480});
    return els.get(id);
  };
  class Socket{constructor(url){this.url=url;sockets.push(this);}close(){this.closed=true;}}
  const ctx=vm.createContext({
    selectedAccountId:"7",operationChartSymbol:"",operationChartInterval:"15m",operationTVChart:null,operationSocket:null,operationCurrentPriceLine:null,operationEntryPriceLine:null,operationTakeProfitLines:[],usdBrl:5.7,usdBrlSource:"binance",
    document:{getElementById,querySelectorAll:()=>cards},WebSocket:Socket,URLSearchParams,cpChartFills:require("../publico/js/chart-trade-markers"),
    escapeHtml:String,moneyUSDT:x=>"US$ "+x.toFixed(2),moneyBRL:x=>"R$ "+x.toFixed(2),percent:x=>x.toFixed(2)+"%",console:{warn(){}},
    closeSocket:ws=>ws?.close(),refreshPositionMarketVariations:async()=>{},
    tvRows:rows=>rows.map(r=>({time:r[0]/1000,open:+r[1],high:+r[2],low:+r[3],close:+r[4]})),
    tvVolumes:rows=>rows.map(r=>({time:r[0]/1000,value:+r[5]})),
    apiFetch:fetcher,
    makeTVChart:()=>{
      const c={candleData:[],updates:[],lines:[]};
      const series={applyOptions:o=>c.options=o,setData:d=>c.candleData=d,update:d=>c.updates.push(d),setMarkers:d=>c.markers=d,createPriceLine:o=>{const line={opts:o,applyOptions(n){this.opts=n}};c.lines.push(line);return line;},removePriceLine:line=>{c.lines=c.lines.filter(x=>x!==line)}};
      const chart={remove:()=>c.removed=true,timeScale:()=>({fitContent(){},setVisibleLogicalRange(){}}),subscribeCrosshairMove(fn){c.crosshair=fn}};
      c.bundle={chart,candles:series,volume:{setData(){},update(){}}};charts.push(c);return c.bundle;
    }
  });
  vm.runInContext(code,ctx);
  vm.runInContext(`operationPositionData.set("PEPEUSDT",{symbol:"PEPEUSDT",totalQuantity:100000,averageEntry:.0000038,priceTickSize:"0.00000001",sellOrders:[{orderId:1,stopPrice:.000004,price:0,trailingDelta:200}]});operationPositionData.set("ETHUSDT",{symbol:"ETHUSDT",totalQuantity:1,averageEntry:1900,priceTickSize:"0.01000000",sellOrders:[]})`,ctx);
  return {ctx,cards,els,charts,sockets};
}
const typicalFetch=async(url)=>{
  if(url.includes("/fills"))return {};
  const u=new URL(url,"https://x.example");
  const symbol=u.searchParams.get("symbol"),interval=u.searchParams.get("interval");
  return data(symbol,interval,symbol==="PEPEUSDT"?"0.00000394":"2000.11");
};
test("selection shows exactly the corresponding position and market chart, preserves PEPE precision",async()=>{
  const {ctx,cards,els,charts,sockets}=setup(typicalFetch);
  await ctx.refreshOpenOperationChartFromCards();
  assert.equal(cards[0].hidden,false);assert.equal(cards[1].hidden,true);
  assert.equal(els.get("operationChartSelector").disabled,false);
  assert.equal(els.get("operationChartTitle").textContent,"PEPE / USDT");
  assert.equal(charts[0].options.priceFormat.precision,8);
  assert.match(els.get("operationChartPrice").innerHTML,/0\.00000394/);
  assert.ok(charts[0].lines.some(line=>line.opts.title==="ATIVAÇÃO TRAILING"));
  await ctx.loadOpenOperationChart("ETHUSDT");
  assert.equal(cards[0].hidden,true);assert.equal(cards[1].hidden,false);
  assert.equal(els.get("operationChartTitle").textContent,"ETH / USDT");
  assert.ok(charts[0].removed);assert.ok(sockets[0].closed);assert.match(sockets[1].url,/ethusdt@kline_15m/);
});
test("late responses cannot replace a newer pair or an account's graph",async()=>{
  let finish;
  const {ctx,els,charts}=setup(url=>url.includes("symbol=PEPEUSDT")?new Promise(r=>{finish=r}):typicalFetch(url));
  const initial=ctx.loadOpenOperationChart("PEPEUSDT");
  await ctx.loadOpenOperationChart("ETHUSDT");
  finish(data("PEPEUSDT","15m","0.00000394"));await initial;
  assert.equal(charts.length,1);assert.equal(els.get("operationChartTitle").textContent,"ETH / USDT");
  ctx.resetOperationAccount("8");ctx.selectedAccountId="8";
  assert.ok(charts[0].removed);assert.equal(els.get("operationChartPrice").textContent,"—");
});
test("actual incoming candle updates price and volume; wrong pair does not",async()=>{
  const {ctx,charts,sockets,els}=setup(typicalFetch);
  await ctx.loadOpenOperationChart("PEPEUSDT");
  const ws=sockets[0],payload={s:"PEPEUSDT",i:"15m",t,o:"0.00000394",h:"0.00000400",l:"0.00000390",c:"0.00000399",v:"100"};
  ws.onmessage({data:JSON.stringify({k:{...payload,s:"ETHUSDT"}})});
  assert.equal(charts[0].updates.length,0);
  ws.onmessage({data:JSON.stringify({k:payload})});
  assert.equal(charts[0].updates.length,1);
  assert.equal(charts[0].updates[0].close,.00000399);
  assert.match(els.get("operationChartPrice").innerHTML,/0\.00000399/);
  assert.match(els.get("operationChartStatus").textContent,/Ao vivo/);
});
test("REST fallback refreshes actual bars when WebSocket not delivering",async()=>{
  let n=0;
  const {ctx,charts,els}=setup(async(url)=>{
    if(url.includes("/fills"))return {};
    return data("PEPEUSDT","15m",++n===1?"0.00000394":"0.00000400");
  });
  await ctx.loadOpenOperationChart("PEPEUSDT");await ctx.refreshOperationCandles();
  assert.equal(charts[0].updates.at(-1).close,.000004);
  assert.match(els.get("operationChartStatus").textContent,/consulta Binance/);
});


test("position chart metrics show live mark, gross BRL P/L, ROI and small unit BRL without rounding away",async()=>{
 const {ctx,els,charts}=setup(typicalFetch);
 await ctx.loadOpenOperationChart("PEPEUSDT");
 assert.equal(els.get("operationChartMetrics").hidden,false);
 assert.equal(els.get("operationMetricPnl").textContent,"+R$ 0,08");
 assert.match(els.get("operationMetricPnlDetail").textContent,/\+3,68%/);
 assert.match(els.get("operationChartPrice").innerHTML,/R\$ 0,000022458 por unidade/);
 assert.match(els.get("operationMetricValue").textContent,/R\$ 2,25/);
 assert.match(charts[0].lines.find(l=>l.opts.title.startsWith("ATUAL")).opts.title,/\+3,68%/);
 assert.match(els.get("operationMetricOrderDetail").textContent,/Sem limite elegível/);
 ctx.resetOperationAccount("8");
 assert.equal(els.get("operationChartMetrics").hidden,true);
 assert.equal(els.get("operationChartEstimateNote").hidden,true);
});
test("nearest active limit projects only unfilled quantity; triggered orders and unknown quantities do not imply proceeds",()=>{
 const {ctx}=setup(typicalFetch);
 const f=ctx.operationChartFinancials({averageEntry:100,totalQuantity:4},90);
 assert.equal(f.pnl,-40);assert.equal(f.roi,-10);assert.ok(Math.abs(f.toEntry-11.111111)<1e-5);
 const op={sellOrders:[
  {price:91,origQty:4,executedQty:0,type:"STOP_LOSS_LIMIT",status:"NEW",stopPrice:92},
  {price:110,origQty:3,executedQty:1,type:"LIMIT",status:"PARTIALLY_FILLED"},
  {price:120,origQty:4,executedQty:0,type:"LIMIT",status:"NEW"},
  {price:95,origQty:4,executedQty:0,type:"LIMIT",status:"FILLED"}
 ]};
 const sale=ctx.operationChartSale(op,90,f);
 assert.equal(sale.limit,110);assert.equal(sale.pnl,20);assert.equal(sale.partial,true);assert.ok(Math.abs(sale.roi-10)<1e-8);
 assert.equal(ctx.operationChartSale({sellOrders:[{price:110,origQty:4,type:"LIMIT",status:"NEW"}]},90,f).pnl,null);
 assert.equal(ctx.operationChartSale({sellOrders:[{price:110,origQty:5,executedQty:0,type:"LIMIT",status:"NEW"}]},90,f).pnl,null);
 assert.equal(ctx.operationChartSale({sellOrders:[{price:110,origQty:1,executedQty:0,robotTarget:true}]},90,f).robot,true);
 assert.equal(ctx.operationChartFinancials({averageEntry:null,totalQuantity:4},90).pnl,null);
 assert.equal(ctx.operationChartFinancials({averageEntry:100,totalQuantity:null},90).value,null);
});
test("crosshair reads hypothetical mark at historical close using current quantity without altering live results; unknown FX is explicit",async()=>{
 const {ctx,els,charts}=setup(typicalFetch);
 await ctx.loadOpenOperationChart("ETHUSDT");
 const pnl=els.get("operationMetricPnl").textContent;
 const {candles,volume}=charts[0].bundle;
 charts[0].crosshair({seriesData:new Map([[candles,{open:1800,high:1850,low:1750,close:1800}],[volume,{value:50}]])});
 assert.equal(els.get("operationChartCandlePnl").hidden,false);
 assert.match(els.get("operationChartCandlePnl").textContent,/−R\$ 570,00 · −5,26% \(posição atual\)/);
 assert.equal(els.get("operationMetricPnl").textContent,pnl);
 charts[0].crosshair({seriesData:new Map()});
 assert.equal(els.get("operationChartCandlePnl").hidden,true);
 ctx.usdBrlSource="fallback";
 ctx.updateOperationChartLive({symbol:"ETHUSDT",averageEntry:1900,totalQuantity:1,sellOrders:[]});
 assert.match(els.get("operationMetricPnl").textContent,/USDT/);
 assert.match(els.get("operationChartEstimateNote").textContent,/Câmbio BRL indisponível/);
 assert.doesNotMatch(els.get("operationChartPrice").innerHTML,/R\$ [\d]/);
});
test("loss and recovery target use different denominators, sale preview stays separate from actual market",async()=>{
 const {ctx,els}=setup(typicalFetch);
 await ctx.loadOpenOperationChart("ETHUSDT");
 ctx.updateOperationChartLive({symbol:"ETHUSDT",averageEntry:2100,totalQuantity:4,sellOrders:[{price:2200,origQty:3,executedQty:1,type:"LIMIT",status:"PARTIALLY_FILLED"}]});
 assert.match(els.get("operationMetricPnl").textContent,/−R\$ 2\.277,49/);
 assert.match(els.get("operationMetricPnlDetail").textContent,/−4,76%/);
 assert.equal(els.get("operationMetricEntryLabel").textContent,"Para voltar à entrada");
 assert.match(els.get("operationMetricEntry").textContent,/\+4,99%/);
 assert.equal(els.get("operationMetricOrder").textContent,"+R$ 1.140,00");
 assert.match(els.get("operationMetricOrderDetail").textContent,/do lote/);
});

test("FX refresh labels fallback and keeps last real quote when the provider fails",async()=>{
 const fn=html.slice(html.indexOf("async function loadExchangeRate()"),html.indexOf("function updateCurrencyDisplays("));
 const ctx=vm.createContext({usdBrl:0,usdBrlSource:"unavailable",fetch:async()=>{throw Error("offline")}});
 vm.runInContext(fn,ctx);
 await ctx.loadExchangeRate();assert.equal(ctx.usdBrlSource,"fallback");
 ctx.fetch=async(url)=>({ok:true,json:async()=>url.includes("binance")?{price:"5.71"}:{rates:{BRL:5.7}}});
 await ctx.loadExchangeRate();assert.equal(ctx.usdBrl,5.71);assert.equal(ctx.usdBrlSource,"binance");
 ctx.fetch=async()=>{throw Error("offline")};
 await ctx.loadExchangeRate();assert.equal(ctx.usdBrl,5.71);assert.equal(ctx.usdBrlSource,"last-binance");
});

test("chart marks confirmed open buy limits, preserves sell lines, removes closed buy lines on refresh",async()=>{
  const {ctx,charts}=setup(typicalFetch);
  await ctx.loadOpenOperationChart("PEPEUSDT");
  ctx.updateOperationChartLive({symbol:"PEPEUSDT",totalQuantity:100000,averageEntry:.0000038,buyOrders:[{orderId:71,price:.0000037}],sellOrders:[{orderId:72,price:.0000042}]});
  assert.equal(charts[0].lines.find(x=>x.opts.title.startsWith("COMPRA ABERTA")).opts.price,.0000037);
  assert.equal(charts[0].lines.find(x=>x.opts.title.startsWith("VENDA")).opts.price,.0000042);
  ctx.updateOperationChartLive({symbol:"PEPEUSDT",totalQuantity:100000,averageEntry:.0000038,buyOrders:[],sellOrders:[{orderId:72,price:.0000042}]});
  assert.equal(charts[0].lines.some(x=>x.opts.title.startsWith("COMPRA ABERTA")),false);
  assert.equal(charts[0].lines.some(x=>x.opts.title.startsWith("VENDA")),true);
});

test("Open positions graph identifies the same estimated cost reference and uses the shared invested amount",async()=>{
 const {ctx,els,charts}=setup(typicalFetch);
 vm.runInContext('Object.assign(operationPositionData.get("ETHUSDT"),{averageEntry:1900,spotCostInvested:"1900",spotCostMethod:"LATEST_BUY_MATCH"})',ctx);
 await ctx.loadOpenOperationChart("ETHUSDT");
 assert.match(els.get("operationChartEstimateNote").textContent,/Custo estimado pela última compra/);
 assert.ok(charts[0].lines.some(l=>l.opts.title==="ENTRADA MÉDIA EST."));
 const f=ctx.operationChartFinancials({totalQuantity:2,averageEntry:1900,spotCostInvested:"3800.01",spotCostMethod:"NEAR_MATCH"},2000);
 assert.equal(f.cost,3800.01);
 assert.match(html,/data-live-cost-note/);
});

test("Open positions use real execution entry for display and fee-adjusted invested for live and target P/L",async()=>{
 const {ctx,els,charts}=setup(typicalFetch);
 vm.runInContext('Object.assign(operationPositionData.get("ETHUSDT"),{averageEntry:1901,spotExecutionAverage:"1900",spotCostInvested:"1901",spotCostMethod:"LATEST_BUY_MATCH"})',ctx);
 await ctx.loadOpenOperationChart("ETHUSDT");
 assert.ok(charts[0].lines.some(l=>l.opts.title==="COMPRA EXECUTADA"&&l.opts.price===1900));
 assert.match(els.get("operationChartEstimateNote").textContent,/Custo unitário c\/ taxas/);
 const f=ctx.operationChartFinancials({totalQuantity:1,averageEntry:1901,spotExecutionAverage:"1900",spotCostInvested:"1901"},2000);
 assert.equal(f.entry,1900);assert.equal(f.cost,1901);assert.equal(f.pnl,99);
 const sale=ctx.operationChartSale({sellOrders:[{price:2000,origQty:1,executedQty:0,type:"LIMIT",status:"NEW"}]},1900,f);
 assert.equal(sale.pnl,99);
});

test("positions use the authenticated account/pair fills, display actual execution details, and never mark pending orders",async()=>{
 const ids=[];
 const {ctx,charts,els}=setup(async url=>{
   if(!url.includes("/fills"))return typicalFetch(url);
   const p=new URL(url,"https://example.test").searchParams;ids.push([p.get("accountId"),p.get("symbol"),p.get("exchange")]);
   return {success:true,accountId:"7",symbol:"PEPEUSDT",exchange:"binance",fills:[
     {id:"1",side:"BUY",time:t+2000,price:"0.00000393",quantity:"1000"},
     {id:"2",side:"SELL",time:t+3000,price:"0.00000394",quantity:"1000"},
     {id:"3",side:"BUY",time:t-3000,price:"0.00000380",quantity:"1000"}
   ]};
 });
 await ctx.loadOpenOperationChart("PEPEUSDT");await Promise.resolve();
 assert.deepEqual(ids,[["7","PEPEUSDT","binance"]]);
 assert.equal(charts[0].markers.length,2);
 assert.equal(charts[0].markers[0].shape,"arrowUp");
 assert.equal(charts[0].markers[1].shape,"arrowDown");
 assert.match(els.get("operationFillStatus").textContent,/1 compra.*1 venda/);
 const c=charts[0].bundle.candles;
 charts[0].crosshair({time:t/1000,seriesData:new Map([[c,{open:.00000393,high:.00000394,low:.00000393,close:.00000394}]])});
 assert.match(els.get("operationFillReadout").textContent,/0,00000393 USDT.*0,00000394 USDT/);
 assert.equal(charts[0].lines[0].opts.lineWidth,1);
 assert.match(charts[0].lines[0].opts.axisLabelColor,/rgba\(/);
});
test("late fills from another selected currency never leak into the newer chart",async()=>{
 let finish;
 const {ctx,charts}=setup(async url=>{
   if(!url.includes("/fills"))return typicalFetch(url);
   const symbol=new URL(url,"https://example.test").searchParams.get("symbol");
   if(symbol==="PEPEUSDT")return new Promise(r=>finish=r);
   return {success:true,exchange:"binance",accountId:"7",symbol,fills:[]};
 });
 await ctx.loadOpenOperationChart("PEPEUSDT");await ctx.loadOpenOperationChart("ETHUSDT");
 finish({success:true,exchange:"binance",accountId:"7",symbol:"PEPEUSDT",fills:[{id:"1",side:"BUY",time:t+100,price:"0.0000039",quantity:"100"}]});
 await Promise.resolve();
 assert.equal(charts[1].markers.length,0);
});
