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

const {layoutRail,paneHeight,attachRail,disposeRail,setRailCursor,createLine,removeLine}=require('../publico/js/chart-trade-markers');
test('left labels avoid overlap, retain actual price y, and prioritize the selected price on a small screen',()=>{
 const xs=[{title:'MIN 24H',y:100,height:23},{title:'MIN 48H',y:102,height:23},{title:'MIN 7D',y:103,height:23},{title:'Preço',y:101,height:36,priority:100}];
 const x=layoutRail(xs,200);
 assert.equal(x.placed.length,4);assert.deepEqual(x.placed.map(r=>r.y),[100,101,102,103]);
 assert.ok(x.placed.every((r,i)=>r.top>=0&&r.top+r.height<=200&&(!i||r.top>=x.placed[i-1].top+x.placed[i-1].height+3)));
 assert.equal(x.hidden.length,0);
 const mobile=layoutRail(xs.map(x=>({...x,y:x.y-60})),90);assert.ok(mobile.placed.some(r=>r.title==='Preço'));assert.ok(mobile.hidden.length>0);
 assert.equal(layoutRail([{y:-1,height:20},{y:201,height:20}],200).placed.length,0);
 assert.equal(paneHeight({timeScale:()=>({height:()=>27})},{clientHeight:350}),323);
});
test('rail keeps native horizontal prices exact, removes native titles only when attached, and follows changed scale',()=>{
 const oldRAF=global.requestAnimationFrame,oldCAF=global.cancelAnimationFrame;
 let callbacks=new Map(),n=0;
 global.requestAnimationFrame=fn=>{callbacks.set(++n,fn);return n;};
 global.cancelAnimationFrame=id=>callbacks.delete(id);
 function step(now){const callbacksNow=[...callbacks.values()];callbacks.clear();callbacksNow.forEach(fn=>fn(now));}
 function element(){return {children:[],style:{setProperty(k,v){this[k]=v;}},classList:{add(){}},attrs:{},setAttribute(k,v){this.attrs[k]=v;},append(...nodes){nodes.forEach(x=>{x.parent=this;this.children.push(x);});},replaceChildren(...nodes){this.children=nodes;},remove(){if(this.parent)this.parent.children=this.parent.children.filter(e=>e!==this);},offsetHeight:22,clientWidth:150,hidden:false};}
 const host=Object.assign(element(),{isConnected:true,clientWidth:720,clientHeight:350,ownerDocument:{createElement:element,createElementNS:element}});
 let shift=0,removed=null;const lines=[];
 const series={priceToCoordinate:p=>p+shift,createPriceLine(o){const l={opts:o,applyOptions(o){this.opts={...this.opts,...o}}};lines.push(l);return l;},removePriceLine:l=>{removed=l;}};
 let inspect=null;const chart={timeScale:()=>({height:()=>25}),subscribeCrosshairMove:fn=>{inspect=fn;},unsubscribeCrosshairMove:fn=>{if(inspect===fn)inspect=null;}};host.dataset={};
 try{
  attachRail(series,chart,host);const rail=host.children[0],svg=rail.children[0];
  const line=createLine(series,{price:100,title:'COMPRA EXECUTADA',color:'#15805e',axisLabelVisible:true});
  assert.equal(lines[0].opts.title,'');assert.equal(lines[0].opts.price,100);assert.equal(lines[0].opts.axisLabelVisible,true);
  const cursor=element();setRailCursor(series,()=>({node:cursor,y:101+shift,height:34,color:'#c69b2e',title:'Preço selecionado'}));
  step(60);assert.equal(svg.children.length,2);assert.match(svg.children[0].attrs.d,/100 H 141$/);
  inspect({point:{x:85,y:100}});assert.equal(host.dataset.cpChartInspecting,'true');inspect({point:{x:250,y:100}});assert.equal(host.dataset.cpChartInspecting,'false');
  shift=50;step(120);assert.match(svg.children[0].attrs.d,/150 H 141$/);
  line.applyOptions({price:120,title:'VENDA ABERTA'});step(180);assert.equal(lines[0].opts.price,120);assert.equal(lines[0].opts.title,'');assert.equal(rail.children[2].textContent,'VENDA ABERTA');
  removeLine(series,line);step(240);assert.equal(removed,lines[0]);assert.equal(svg.children.length,1);
  disposeRail(series);assert.equal(host.children.length,0);assert.equal(callbacks.size,0);assert.equal(inspect,null);assert.equal(host.dataset.cpChartInspecting,undefined);
 }finally{
  disposeRail(series);global.requestAnimationFrame=oldRAF;global.cancelAnimationFrame=oldCAF;
 }
 const fallback=createLine(series,{price:90,title:'REFERÊNCIA'});assert.equal(fallback.opts.title,'REFERÊNCIA');
});

test('left overlay leaves the candle plot at full width and does not consume pointer gestures',()=>{
 const css=require('node:fs').readFileSync(require('node:path').join(__dirname,'../publico/css/position-chart-orders.css'),'utf8');
 assert.match(css,/#operationChartOrderHost #operationChartTV,#operationChartOrderHost #smChart\{width:100%;margin-left:0\}/);
 assert.match(css,/\.cp-chart-level-rail\{[^}]*pointer-events:none;[^}]*background:transparent;[^}]*border:0/);
 assert.match(css,/\.cp-chart-level-tag\{[^}]*width:max-content;[^}]*pointer-events:none/);
 assert.match(css,/data-cp-chart-inspecting="true"[^}]+opacity:\.16/);
});
