'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../publico/js/position-chart-orders.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../publico/index.html'),'utf8');
const settle=()=>new Promise(r=>setImmediate(r));
function setup(overrides={}){
  const els=new Map(),requests=[],lines=[],copied=[],listeners={};let click,move,refreshed=0,current=true,raw=.000003946,lastY=135;
  const el=id=>{
    if(!els.has(id))els.set(id,{value:'',hidden:id==='operationChartOrderMenu'||id==='operationChartOrderPlus',disabled:false,checked:false,open:false,dataset:{},clientHeight:380,offsetHeight:290,style:{setProperty(name,value){this[name]=value;}},setAttribute(name,value){this[name]=value;},addEventListener(){},contains(target){return target===this;},focus(){},showModal(){this.open=true;},close(){this.open=false;}});
    return els.get(id);
  };
  const doc={getElementById:el,createElement:()=>el('dialog'),body:{append(){}},addEventListener(name,fn){listeners[name]=fn;}};
  const ctx=vm.createContext({document:doc,window:{},navigator:{clipboard:{writeText:async p=>{copied.push(p);}}},URLSearchParams,console});
  vm.runInContext(source,ctx);
  const chart={priceScale:()=>({width:()=>92}),subscribeClick(fn){click=fn;},unsubscribeClick(fn){if(click===fn)click=null;},subscribeCrosshairMove(fn){move=fn;},unsubscribeCrosshairMove(fn){if(move===fn)move=null;}};
  const series={coordinateToPrice:()=>raw,priceToCoordinate:()=>lastY,createPriceLine(options){const line={options,applyOptions(next){this.options=next;}};lines.push(line);return line;},removePriceLine(line){lines.splice(lines.indexOf(line),1);}};
  const attachment={accountId:'7',symbol:'PEPEUSDT',priceFormat:{precision:8,minMove:.00000001},chart,series,
    isCurrent:()=>current,currentPrice:()=>.00000384,fx:()=>5.7,refresh:()=>{refreshed++;},
    request:async(url,opt)=>{
      const body=opt.body?JSON.parse(opt.body):null;requests.push({url,body});
      if(overrides.request){const result=await overrides.request(url,opt);if(result)return result;}
      if(url.includes('balances?'))return {success:true,tradeEnabled:true,accountName:'Conta de teste',balances:{quote:'500',base:'100000000'},rules:{step:'1',minQty:'1',maxQty:'1000000000',minCost:'5'}};
      if(url.includes('order-options?'))return {success:true,options:{accountName:'Conta de teste',available:['LIMIT','STOP_MARKET'],free:'100000000',locked:'0',step:'1',baseAsset:'PEPE',robotRunning:false}};
      if(url.endsWith('spot-market/preview'))return {success:true,preview:{id:'buy-preview',expiresIn:90,accountName:'Conta de teste',price:'0.00000395',quantity:'10000000',budget:'39.5',last:'0.00000384',base:'PEPE'}};
      if(url.endsWith('order-preview'))return {success:true,preview:{id:'sell-preview',expiresIn:120,accountName:'Conta de teste',params:{...(body.type==='STOP_MARKET'?{stopPrice:body.stopPrice}:{price:body.price}),quantity:'10000000'},price:'0.00000384',estimated:body.type==='STOP_MARKET'?'37.1':'39.5',baseAsset:'PEPE'}};
      if(url.endsWith('spot-market/confirm'))return {success:true,order:{id:'buy-preview',orderId:'123',state:'OPEN'}};
      if(url.endsWith('order-submit'))return {success:true,orderId:'456',status:'NEW'};
      if(url.endsWith('/controls/alerts'))return {success:true,alert:{id:'alert-1'}};
      throw Error('Unexpected route '+url);
    }};
  ctx.window.cpChartOrders.attach(attachment);
  const hover=(p=.000003946,y=135)=>{raw=p;lastY=y;move?.({point:{x:200,y}});};
  const tap=(p=.000003946,y=135)=>{raw=p;lastY=y;click?.({point:{x:200,y}});};
  const plus=()=>el('operationChartOrderPlus').onclick();
  const choose=side=>el(side==='BUY'?'operationChartMenuBuy':side==='STOP'?'operationChartMenuStop':'operationChartMenuSell').onclick();
  const start=(side,p=.000003946)=>{hover(p);plus();choose(side);};
  return {els,el,ctx,attachment,requests,lines,copied,listeners,hover,tap,plus,choose,start,review:()=>el('cpChartOrderForm').onsubmit({preventDefault(){}}),invalidate:()=>{current=false;},refreshed:()=>refreshed,leave:()=>move?.({})};
}
test('Chart page has a floating plus and menu, not a trade toolbar above the graph',()=>{
  assert.match(html,/id="operationChartOrderHost"[\s\S]*id="operationChartTV"[\s\S]*id="operationChartOrderPlus"[\s\S]*id="operationChartOrderMenu"[\s\S]*id="operationChartMenuBuy"/);
  assert.doesNotMatch(html,/id="operationChartOrderTools"|id="operationChartBuy"|id="operationChartSell"/);
});
test('Hover moves + to selected price; opening menu freezes selection and does not request orders',()=>{
  const x=setup();assert.equal(x.el('operationChartOrderPlus').hidden,false);
  x.hover(.000003946,123);
  assert.equal(x.el('operationChartOrderPrice').textContent,'0,00000395');assert.equal(x.el('operationChartOrderPlus').style.top,'123px');
  assert.equal(x.el('operationChartOrderHost').style['--cp-chart-axis-width'],'92px');
  x.leave();assert.equal(x.el('operationChartOrderPlus').hidden,false);
  x.plus();assert.equal(x.el('operationChartOrderMenu').hidden,false);
  assert.equal(x.el('operationChartOrderMenuPrice').textContent,'0,00000395 USDT');
  assert.equal(x.el('operationChartOrderLine').hidden,false);
  assert.equal(x.el('operationChartMenuStop').hidden,true);
  x.hover(.00000371,260);
  assert.equal(x.el('operationChartOrderPrice').textContent,'0,00000395');
  assert.equal(x.requests.length,0);
  x.listeners.keydown({key:'Escape',preventDefault(){}});
  assert.equal(x.el('operationChartOrderMenu').hidden,true);assert.equal(x.el('operationChartOrderLine').hidden,true);
});
test('Touch/click selects a level without opening an order and positions the menu within chart',()=>{
  const x=setup();x.tap(.00000371,300);assert.equal(x.el('operationChartOrderPrice').textContent,'0,00000371');
  assert.equal(x.el('operationChartOrderMenu').hidden,true);x.plus();
  assert.equal(x.el('operationChartMenuStop').hidden,false);
  const top=parseInt(x.el('operationChartOrderMenu').style.top);assert.ok(top>=4&&top+290<=380);
  assert.equal(x.requests.length,0);
  x.listeners.pointerdown({target:{}});assert.equal(x.el('operationChartOrderMenu').hidden,true);
});
for(const side of ['BUY','SELL'])test(side+' menu selects exact micro-price; explicit consent and one real submission endpoint',async()=>{
  const x=setup();x.hover();assert.equal(x.requests.length,0);x.plus();assert.equal(x.requests.length,0);x.choose(side);await settle();
  assert.equal(x.el('cpChartOrderPrice').value,'0.00000395');
  assert.equal(x.requests.length,1);assert.equal(x.requests[0].body,null);
  assert.match(x.lines[0].options.title,/PRÉVIA/);
  x.el('cpChartOrderQty').value='10000000';
  await x.review();
  assert.equal(x.requests.length,2);assert.equal(x.requests[1].body.type,'LIMIT');
  assert.equal(x.requests[1].body.price,'0.00000395');assert.equal(x.requests[1].body.accountId,'7');assert.equal(x.requests[1].body.symbol,'PEPEUSDT');
  assert.match(x.el('cpChartOrderSummary').textContent,/39,5 USDT/);
  if(side==='BUY')assert.match(x.el('cpChartOrderSummary').textContent,/execução imediata/);
  await x.el('cpChartOrderConfirm').onclick();assert.equal(x.requests.length,2);
  x.el('cpChartOrderConsent').checked=true;x.el('cpChartOrderConsent').onchange();
  const first=x.el('cpChartOrderConfirm').onclick(),second=x.el('cpChartOrderConfirm').onclick();await Promise.all([first,second]);
  assert.equal(x.requests.length,3);
  assert.equal(x.requests[2].body.confirmation,side==='BUY'?'CONFIRMAR COMPRA REAL':'CONFIRMAR ORDEM REAL');
  assert.equal(x.requests[2].body.previewId,side==='BUY'?'buy-preview':'sell-preview');
  assert.match(x.el('cpChartOrderMessage').textContent,/ABERTA/);assert.equal(x.lines.length,0);assert.equal(x.refreshed(),1);
});
test('Sell stop is contextual below market, passes a trigger not a limit and requires consent',async()=>{
  const x=setup();x.start('STOP',.00000371);await settle();assert.match(x.el('cpChartOrderPriceLabel').textContent,/disparo/);assert.equal(x.el('cpChartOrderPrice').value,'0.00000371');assert.match(x.lines[0].options.title,/VENDA STOP/);
  x.el('cpChartOrderQty').value='10000000';await x.review();
  assert.equal(x.requests[1].body.type,'STOP_MARKET');assert.equal(x.requests[1].body.stopPrice,'0.00000371');assert.equal(x.requests[1].body.price,undefined);
  assert.match(x.el('cpChartOrderSummary').textContent,/preço final não é garantido/);
  await x.el('cpChartOrderConfirm').onclick();assert.equal(x.requests.length,2);
  x.el('cpChartOrderConsent').checked=true;await x.el('cpChartOrderConfirm').onclick();assert.equal(x.requests.length,3);assert.equal(x.requests[2].body.previewId,'sell-preview');
});
test('Stop cannot be selected above market even if invoked programmatically',()=>{
  const x=setup();x.hover();x.plus();x.choose('STOP');assert.equal(x.requests.length,0);assert.match(x.el('operationChartMenuStatus').textContent,/abaixo/);
});
test('Sell slider uses only free balance, floors each percentage and performs no trade',async()=>{
  const x=setup({request:async url=>url.includes('order-options?')?{success:true,options:{accountName:'Conta de teste',available:['LIMIT'],free:'194294333.18',locked:'800000000',step:'1.00',maxQty:'1000000000',minQty:'1',minNotional:'5',baseAsset:'PEPE',robotRunning:false}}:null});
  x.start('SELL');await settle();
  assert.equal(x.el('cpChartOrderSizing').hidden,false);
  assert.equal(x.el('cpChartOrderRange').disabled,false);
  assert.match(x.el('cpChartOrderMaximum').textContent,/194\.294\.333 PEPE/);
  for(const [percent,quantity] of [[25,'48573583'],[50,'97147166'],[75,'145720749'],[100,'194294333']]){
    x.el('cpChartOrderPct'+percent).onclick();
    assert.equal(x.el('cpChartOrderQty').value,quantity);
    assert.equal(x.el('cpChartOrderRange').value,String(percent));
    assert.equal(x.el('cpChartOrderPercent').textContent,percent+'%');
    assert.equal(x.el('cpChartOrderPct'+percent)['aria-pressed'],'true');
  }
  assert.match(x.el('cpChartOrderEstimate').textContent,/USDT.*R\$/);
  x.el('cpChartOrderRange').value='37';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderRange',value:'37'}});
  assert.equal(x.el('cpChartOrderQty').value,'71888903');
  assert.equal(x.el('cpChartOrderPercent').textContent,'37%');
  x.el('cpChartOrderQty').value='97147166';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderQty'}});
  assert.equal(x.el('cpChartOrderRange').value,'50');
  x.el('cpChartOrderQty').value='194294334';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderQty'}});
  assert.match(x.el('cpChartOrderSizingNote').textContent,/acima do máximo/);
  assert.equal(x.el('cpChartOrderPercent').textContent,'>100%');
  x.el('cpChartOrderPct0').onclick();assert.equal(x.el('cpChartOrderQty').value,'0');assert.equal(x.requests.length,1);
});
test('Buy slider derives quantity from quote balance and recalculates when selected price changes',async()=>{
  const x=setup();x.start('BUY');await settle();
  assert.equal(x.el('cpChartOrderSizing').hidden,false);
  x.el('cpChartOrderPct100').onclick();
  assert.equal(x.el('cpChartOrderQty').value,'126582278');
  x.el('cpChartOrderPrice').value='0.000004';
  x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderPrice'}});
  assert.equal(x.el('cpChartOrderQty').value,'125000000');
  assert.equal(x.el('cpChartOrderPercent').textContent,'100%');
  x.el('cpChartOrderPct50').onclick();assert.equal(x.el('cpChartOrderQty').value,'62500000');
  x.el('cpChartOrderQty').value='10000000';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderQty'}});
  x.el('cpChartOrderPrice').value='0.000005';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderPrice'}});
  assert.equal(x.el('cpChartOrderQty').value,'10000000');
  assert.equal(x.requests.length,1);
});
test('Percentage honors both the single-order maximum quantity and maximum notional, preserving decimal step',async()=>{
  const x=setup({request:async url=>url.includes('order-options?')?{success:true,options:{accountName:'Teste',available:['LIMIT'],free:'10000000.1234',locked:'0',step:'0.005',maxQty:'123456.789',maxNotional:'0.4',baseAsset:'PEPE'}}:null});
  x.start('SELL');await settle();
  x.el('cpChartOrderPct100').onclick();
  // At 0.00000395 USDT, 0.4 USDT caps the order below maxQty.
  assert.equal(x.el('cpChartOrderQty').value,'101265.82');
  x.el('cpChartOrderPct25').onclick();
  assert.equal(x.el('cpChartOrderQty').value,'25316.455');
  assert.equal(x.requests.length,1);
});
test('Locked or sub-lot balance cannot be converted into a selectable quantity',async()=>{
  const x=setup({request:async url=>url.includes('order-options?')?{success:true,options:{accountName:'Teste',available:['LIMIT'],free:'0.18',locked:'99999',step:'1',baseAsset:'PEPE'}}:null});
  x.start('SELL');await settle();
  assert.equal(x.el('cpChartOrderSizing').hidden,false);
  assert.equal(x.el('cpChartOrderRange').disabled,true);
  x.el('cpChartOrderPct100').onclick();
  assert.equal(x.el('cpChartOrderQty').value,'');
  assert.match(x.el('cpChartOrderSizingNote').textContent,/Saldo livre insuficiente/);
  assert.equal(x.requests.length,1);
});
test('Review sends the chosen percentage quantity for validation, not a real sale',async()=>{
  const x=setup({request:async url=>url.includes('order-options?')?{success:true,options:{accountName:'Teste',available:['LIMIT'],free:'194294333.18',locked:'0',step:'1',baseAsset:'PEPE'}}:null});
  x.start('SELL');await settle();x.el('cpChartOrderPct100').onclick();
  assert.equal(x.requests.length,1);
  await x.review();
  assert.equal(x.requests.length,2);
  assert.equal(x.requests[1].body.quantity,'194294333');
  assert.match(x.requests[1].url,/order-preview$/);
  assert.equal(x.el('cpChartOrderConfirm').disabled,true);
  assert.equal(x.requests.some(r=>r.url.endsWith('order-submit')),false);
});
test('Copy and reference lines do not call order APIs; alert uses only the dedicated price alert route',async()=>{
  const x=setup();x.hover(.00000371);x.plus();await x.el('operationChartMenuCopy').onclick();assert.deepEqual(x.copied,['0.00000371']);
  x.el('operationChartMenuDraw').onclick();assert.equal(x.lines.length,1);assert.equal(x.lines[0].options.title,'REFERÊNCIA');
  x.el('operationChartMenuDraw').onclick();assert.equal(x.lines.length,0);assert.equal(x.requests.length,0);
  await x.el('operationChartMenuAlert').onclick();assert.equal(x.requests.length,1);
  assert.equal(x.requests[0].url,'/api/panel/controls/alerts');assert.deepEqual(x.requests[0].body,{symbol:'PEPEUSDT',direction:'below',target:'0.00000371'});
  assert.match(x.el('operationChartMenuStatus').textContent,/criado/);
});
test('Account/chart changes invalidate a preview and prevent submission',async()=>{
  const x=setup();x.start('SELL');await settle();x.el('cpChartOrderQty').value='10000000';await x.review();
  x.el('cpChartOrderConsent').checked=true;x.invalidate();await x.el('cpChartOrderConfirm').onclick();
  assert.equal(x.requests.length,2);
  x.ctx.window.cpChartOrders.detach();assert.equal(x.lines.length,0);assert.equal(x.el('operationChartOrderPlus').disabled,true);assert.equal(x.el('operationChartOrderPlus').hidden,true);
});
test('Sell with locked balance opens calculation only without touching other orders',async()=>{
  const x=setup({request:async url=>url.includes('order-options?')?{success:true,options:{available:['LIMIT'],free:'0',locked:'100',step:'1',baseAsset:'PEPE'}}:null});
  x.start('SELL');await settle();assert.equal(x.el('cpChartOrderForm').hidden,false);
  assert.match(x.el('cpChartOrderBalance').textContent,/Sem saldo livre/);assert.match(x.el('cpChartOrderBalance').textContent,/SIMULAÇÃO/);
  assert.equal(x.el('cpChartOrderReview').hidden,true);assert.equal(x.el('cpChartOrderRealMode').disabled,true);
  x.el('cpChartOrderQty').value='10000000';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderQty'}});
  assert.equal(x.el('cpChartOrderTotal').value,'39.5');assert.match(x.el('cpChartOrderEstimate').textContent,/Total simulado/);
  await x.review();x.el('cpChartOrderConsent').checked=true;await x.el('cpChartOrderConfirm').onclick();
  assert.equal(x.requests.length,1);assert.match(x.el('cpChartOrderMessage').textContent,/Somente simulação/);
});
test('Ambiguous submission response is not retried',async()=>{
  const x=setup({request:async url=>{if(url.endsWith('/confirm'))throw Error('Conexão interrompida');}});
  x.start('BUY');await settle();x.el('cpChartOrderQty').value='10000000';await x.review();
  x.el('cpChartOrderConsent').checked=true;await x.el('cpChartOrderConfirm').onclick();
  assert.match(x.el('cpChartOrderMessage').textContent,/Confira as ordens/);
  await x.el('cpChartOrderConfirm').onclick();assert.equal(x.requests.length,3);assert.equal(x.refreshed(),0);
});

test('Market quick buy supports native quote currency and the selected permitted exchange',async()=>{
  const x=setup({request:async(url)=>{
    if(url.includes('balances?'))return {success:true,tradeEnabled:true,accountName:'Conta OKX',balances:{quote:'0.02'},rules:{step:'0.001',minQty:'0.001',minCost:'0.0001'}};
    return null;
  }});
  Object.assign(x.attachment,{exchange:'okx',exchangeName:'OKX',symbol:'ETH-BTC',base:'ETH',quote:'BTC',priceFormat:{precision:6,minMove:0.000001},currentPrice:()=>.05,allowAlert:false,canTrade:(side)=>side==='BUY'});
  x.ctx.window.cpChartOrders.attach(x.attachment);
  x.hover(.045,120);x.plus();
  assert.equal(x.el('operationChartOrderMenuPrice').textContent,'0,045000 BTC');
  assert.equal(x.el('operationChartMenuSell').disabled,true);
  assert.equal(x.el('operationChartMenuAlert').hidden,true);
  x.choose('SELL');assert.equal(x.requests.length,0);
  x.plus();assert.equal(x.ctx.window.cpChartOrders.openAt('SELL',.045),false);
  assert.equal(x.ctx.window.cpChartOrders.openAt('BUY',.045),true);await settle();
  assert.match(x.requests[0].url,/exchange=okx/);
  assert.equal(x.el('cpChartOrderAsset').textContent,'ETH');assert.match(x.el('cpChartOrderPriceLabel').textContent,/BTC/);
  x.el('cpChartOrderPct100').onclick();assert.equal(x.el('cpChartOrderQty').value,'0.444');
  assert.match(x.el('cpChartOrderEstimate').textContent,/BTC/);assert.equal(x.requests.length,1);
});
test('Market direct action cannot open an order without an eligible account and never submits by itself',async()=>{
  const x=setup();
  x.attachment.canTrade=()=>false;x.ctx.window.cpChartOrders.attach(x.attachment);
  assert.equal(x.ctx.window.cpChartOrders.openAt('BUY',.0000039),false);assert.equal(x.requests.length,0);
  x.attachment.canTrade=()=>true;
  assert.equal(x.ctx.window.cpChartOrders.openAt('SELL',.0000039),true);await settle();
  assert.equal(x.requests.length,1);assert.match(x.requests[0].url,/order-options/);
  assert.equal(x.ctx.window.cpChartOrders.openAt('BUY',.0000039),false);
  assert.equal(x.requests.length,1);
});

test('Floating price line displays signed percentage before opening any order, including live quote changes',()=>{
  const x=setup();let last=944.8;
  Object.assign(x.attachment,{symbol:'BNBUSDT',base:'BNB',quote:'USDT',priceFormat:{precision:1,minMove:.1},currentPrice:()=>last});
  x.ctx.window.cpChartOrders.attach(x.attachment);
  const percent=x.el('operationChartOrderPercent');
  assert.equal(percent.textContent,'0,00%');assert.equal(percent.dataset.direction,'flat');
  x.hover(850.2,135);
  assert.equal(x.el('operationChartOrderPrice').textContent,'850,2');
  assert.equal(percent.textContent,'-10,01%');assert.equal(percent.dataset.direction,'down');
  assert.match(x.el('operationChartOrderPlus')['aria-label'],/-10,01% em relação ao preço atual/);
  x.tap(1000,145);assert.equal(percent.textContent,'+5,84%');assert.equal(percent.dataset.direction,'up');
  x.plus();last=1000;x.ctx.window.cpChartOrders.refreshPrice();
  assert.equal(percent.textContent,'0,00%');
  assert.equal(x.el('operationChartOrderDistance').textContent,'0,00% do preço atual');
  last=1100;x.ctx.window.cpChartOrders.refreshPrice();
  assert.equal(percent.textContent,'-9,09%');assert.equal(percent.dataset.direction,'down');
  assert.equal(x.el('operationChartOrderPrice').textContent,'1000,0');
  last=null;x.ctx.window.cpChartOrders.refreshPrice();
  assert.equal(percent.textContent,'—');assert.equal(percent.dataset.direction,'flat');
  assert.equal(x.requests.length,0);
});
test('Percentage uses selected rounded tick for micro-price pairs and no misleading signed zero',()=>{
  const x=setup();x.hover(.000003946);
  assert.equal(x.el('operationChartOrderPercent').textContent,'+2,86%');
  x.attachment.currentPrice=()=>.00000395001;x.ctx.window.cpChartOrders.refreshPrice();
  assert.equal(x.el('operationChartOrderPercent').textContent,'0,00%');
  assert.equal(x.el('operationChartOrderPercent').dataset.direction,'flat');
});
test('Both Spot and positions pages include the visible percentage label',()=>{
  for(const page of [html,fs.readFileSync(path.join(__dirname,'../publico/mercado.html'),'utf8')]){
    assert.match(page,/id="operationChartOrderPrice"[\s\S]*id="operationChartOrderPercent"/);
  }
});

test('Persisted price alert lines are separate from order lines, match the selected pair, and disappear after trigger or deletion',()=>{
  const x=setup(),api=x.ctx.window.cpChartOrders;
  const old={id:'a',symbol:'PEPEUSDT',direction:'above',target:.000004};
  const other={id:'b',symbol:'BTCUSDT',direction:'below',target:50000};
  const hit={id:'c',symbol:'PEPEUSDT',direction:'below',target:.0000037,triggeredAt:'2026-12-30T10:00:00Z'};
  api.setPriceAlerts([old,other,hit]);
  assert.equal(x.lines.length,1);assert.equal(x.lines[0].options.title,'ALERTA ↑');assert.equal(x.lines[0].options.price,.000004);
  api.setPriceAlerts([old,other,hit]);assert.equal(x.lines.length,1);
  api.setPriceAlerts([{...old,triggeredAt:'2026-12-30T10:00:00Z'},other]);assert.equal(x.lines.length,0);
  api.setPriceAlerts([old,other]);assert.equal(x.lines.length,1);api.detach();assert.equal(x.lines.length,0);
  api.attach({...x.attachment,symbol:'BTCUSDT'});assert.equal(x.lines.length,1);assert.equal(x.lines[0].options.title,'ALERTA ↓');
  api.attach({...x.attachment,exchange:'okx',symbol:'PEPEUSDT'});assert.equal(x.lines.length,0);
});
test('Creating an alert immediately displays its saved mark and refreshes the board without placing an order',async()=>{
  const x=setup();let reload=0;x.ctx.window.cpPriceAlerts={reload:()=>{reload++;}};
  x.hover(.00000371);x.plus();await x.el('operationChartMenuAlert').onclick();
  assert.equal(reload,1);assert.equal(x.lines.length,1);assert.equal(x.lines[0].options.price,.00000371);
  assert.equal(x.lines[0].options.title,'ALERTA ↓');assert.equal(x.requests.length,1);
  assert.equal(x.requests[0].body.target,'0.00000371');
});

test('simulation uses editable hypothetical quantity or total, optional virtual balance percentages and gross entry result without any API calls',async()=>{
  const x=setup();x.attachment.canTrade=()=>false;x.attachment.quantityStep='1';
  assert.equal(x.ctx.window.cpChartOrders.openSimulation('SELL',.000004),true);
  assert.equal(x.requests.length,0);assert.equal(x.el('cpChartOrderForm').hidden,false);assert.equal(x.el('cpChartOrderReview').hidden,true);
  x.el('cpChartOrderTotal').value='40';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderTotal'}});
  assert.equal(x.el('cpChartOrderQty').value,'10000000');
  x.el('cpChartOrderPrice').value='0.000005';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderPrice'}});
  assert.equal(x.el('cpChartOrderQty').value,'8000000');assert.equal(x.el('cpChartOrderTotal').value,'40');
  x.el('cpChartOrderSimBalance').value='10000000';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderSimBalance'}});
  x.el('cpChartOrderPct50').onclick();assert.equal(x.el('cpChartOrderQty').value,'5000000');assert.equal(x.el('cpChartOrderTotal').value,'25');
  x.el('cpChartOrderEntry').value='0.000004';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderEntry'}});
  assert.equal(x.el('cpChartOrderProfit').hidden,false);assert.match(x.el('cpChartOrderProfit').textContent,/25,00%/);
  assert.match(x.el('cpChartOrderProfit').textContent,/5 USDT/);
  x.el('cpChartOrderPrice').value='0.000003';x.el('cpChartOrderForm').oninput({target:{id:'cpChartOrderPrice'}});
  assert.equal(x.el('cpChartOrderProfit').dataset.direction,'negative');assert.match(x.el('cpChartOrderProfit').textContent,/-25,00%/);
  await x.review();await x.el('cpChartOrderConfirm').onclick();assert.equal(x.requests.length,0);
  assert.match(x.lines[0].options.title,/SIMULAÇÃO/);x.el('cpChartOrderClose').onclick();assert.equal(x.lines.length,0);
});
test('buy with zero quote balance or an options failure falls back to local calculations, never real review',async()=>{
  const x=setup({request:async url=>url.includes('balances?')?{success:true,tradeEnabled:true,balances:{quote:'0'},rules:{step:'1'}}:null});
  x.start('BUY');await settle();assert.equal(x.el('cpChartOrderForm').hidden,false);assert.equal(x.el('cpChartOrderRealMode').disabled,true);
  x.el('cpChartOrderQty').value='10000000';await x.review();assert.equal(x.requests.length,1);
  const y=setup({request:async url=>{if(url.includes('order-options?'))throw Error('API indisponível');}});
  y.start('SELL');await settle();assert.equal(y.el('cpChartOrderForm').hidden,false);assert.match(y.el('cpChartOrderBalance').textContent,/API indisponível/);
  await y.review();assert.equal(y.requests.length,1);
});
test('switching from real preview to simulation invalidates authorization; switching back requires fresh input and review',async()=>{
  const x=setup();x.start('SELL');await settle();x.el('cpChartOrderQty').value='10000000';await x.review();
  assert.equal(x.requests.length,2);assert.equal(x.el('cpChartOrderConfirmRow').hidden,false);
  x.el('cpChartOrderSimMode').onclick();assert.equal(x.el('cpChartOrderConfirmRow').hidden,true);assert.equal(x.el('cpChartOrderReview').hidden,true);
  x.el('cpChartOrderConsent').checked=true;await x.el('cpChartOrderConfirm').onclick();await x.review();assert.equal(x.requests.length,2);
  x.el('cpChartOrderRealMode').onclick();assert.equal(x.el('cpChartOrderQty').value,'');assert.equal(x.el('cpChartOrderTotal').value,'');
  assert.equal(x.el('cpChartOrderConsent').checked,false);assert.equal(x.el('cpChartOrderReview').hidden,false);
  await x.el('cpChartOrderConfirm').onclick();assert.equal(x.requests.length,2);
});
