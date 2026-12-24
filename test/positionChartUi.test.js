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
    selectedAccountId:"7",operationChartSymbol:"",operationChartInterval:"15m",operationTVChart:null,operationSocket:null,operationCurrentPriceLine:null,operationEntryPriceLine:null,operationTakeProfitLines:[],usdBrl:5.7,
    document:{getElementById,querySelectorAll:()=>cards},WebSocket:Socket,
    escapeHtml:String,moneyUSDT:x=>"US$ "+x.toFixed(2),moneyBRL:x=>"R$ "+x.toFixed(2),percent:x=>x.toFixed(2)+"%",console:{warn(){}},
    closeSocket:ws=>ws?.close(),refreshPositionMarketVariations:async()=>{},
    tvRows:rows=>rows.map(r=>({time:r[0]/1000,open:+r[1],high:+r[2],low:+r[3],close:+r[4]})),
    tvVolumes:rows=>rows.map(r=>({time:r[0]/1000,value:+r[5]})),
    apiFetch:fetcher,
    makeTVChart:()=>{
      const c={candleData:[],updates:[],lines:[]};
      const series={applyOptions:o=>c.options=o,setData:d=>c.candleData=d,update:d=>c.updates.push(d),setMarkers:d=>c.markers=d,createPriceLine:o=>{const line={opts:o,applyOptions(n){this.opts=n}};c.lines.push(line);return line;},removePriceLine:line=>{c.lines=c.lines.filter(x=>x!==line)}};
      const chart={remove:()=>c.removed=true,timeScale:()=>({fitContent(){},setVisibleLogicalRange(){}}),subscribeCrosshairMove(){}};
      c.bundle={chart,candles:series,volume:{setData(){},update(){}}};charts.push(c);return c.bundle;
    }
  });
  vm.runInContext(code,ctx);
  vm.runInContext(`operationPositionData.set("PEPEUSDT",{symbol:"PEPEUSDT",totalQuantity:100000,averageEntry:.0000038,priceTickSize:"0.00000001",sellOrders:[{orderId:1,stopPrice:.000004,price:0,trailingDelta:200}]});operationPositionData.set("ETHUSDT",{symbol:"ETHUSDT",totalQuantity:1,averageEntry:1900,priceTickSize:"0.01000000",sellOrders:[]})`,ctx);
  return {ctx,cards,els,charts,sockets};
}
const typicalFetch=async(url)=>{
  if(url.includes("/trade-info"))return {};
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
    if(url.includes("/trade-info"))return {};
    return data("PEPEUSDT","15m",++n===1?"0.00000394":"0.00000400");
  });
  await ctx.loadOpenOperationChart("PEPEUSDT");await ctx.refreshOperationCandles();
  assert.equal(charts[0].updates.at(-1).close,.000004);
  assert.match(els.get("operationChartStatus").textContent,/consulta Binance/);
});
