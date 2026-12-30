'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../publico/js/position-chart-orders.js'),'utf8');
const settle=()=>new Promise(r=>setImmediate(r));
function setup(side,overrides={}){
  const els=new Map(),requests=[],lines=[];let click,refreshed=0,current=true;
  const el=id=>{
    if(!els.has(id))els.set(id,{value:'',hidden:false,disabled:false,checked:false,open:false,dataset:{},classList:{toggle(){}},setAttribute(){},addEventListener(){},showModal(){this.open=true;},close(){this.open=false;}});
    return els.get(id);
  };
  const doc={getElementById:el,createElement:()=>el('dialog'),body:{append(){}}};
  const ctx=vm.createContext({document:doc,window:{},URLSearchParams,console});
  vm.runInContext(source,ctx);
  const chart={subscribeClick(fn){click=fn;},unsubscribeClick(fn){if(click===fn)click=null;}};
  const series={coordinateToPrice:()=>.000003946,createPriceLine(options){const line={options,applyOptions(next){this.options=next;}};lines.push(line);return line;},removePriceLine(line){lines.splice(lines.indexOf(line),1);}};
  const attachment={accountId:'7',symbol:'PEPEUSDT',priceFormat:{precision:8,minMove:.00000001},chart,series,
    isCurrent:()=>current,currentPrice:()=>.00000384,fx:()=>5.7,refresh:()=>{refreshed++;},
    request:async(url,opt)=>{
      requests.push({url,body:opt.body?JSON.parse(opt.body):null});
      if(overrides.request){const result=await overrides.request(url,opt);if(result)return result;}
      if(url.includes('balances?'))return {success:true,tradeEnabled:true,accountName:'Conta de teste',balances:{quote:'500',base:'100000000'}};
      if(url.includes('order-options?'))return {success:true,options:{accountName:'Conta de teste',available:['LIMIT'],free:'100000000',locked:'0',step:'1',baseAsset:'PEPE',robotRunning:false}};
      if(url.endsWith('spot-market/preview'))return {success:true,preview:{id:'buy-preview',expiresIn:90,accountName:'Conta de teste',price:'0.00000395',quantity:'10000000',budget:'39.5',last:'0.00000384',base:'PEPE'}};
      if(url.endsWith('order-preview'))return {success:true,preview:{id:'sell-preview',expiresIn:120,accountName:'Conta de teste',params:{price:'0.00000395',quantity:'10000000'},price:'0.00000384',estimated:'39.5',baseAsset:'PEPE'}};
      if(url.endsWith('spot-market/confirm'))return {success:true,order:{id:'buy-preview',orderId:'123',state:'OPEN'}};
      if(url.endsWith('order-submit'))return {success:true,orderId:'456',status:'NEW'};
      throw Error('Unexpected route '+url);
    }};
  ctx.window.cpChartOrders.attach(attachment);
  return {els,el,ctx,attachment,requests,lines,clicked:()=>click?.({point:{y:135}}),start:()=>el(side==='BUY'?'operationChartBuy':'operationChartSell').onclick(),review:()=>el('cpChartOrderForm').onsubmit({preventDefault(){}}),invalidate:()=>{current=false;},refreshed:()=>refreshed};
}
for(const side of ['BUY','SELL'])test(side+' chart selects exact micro-price; explicit consent and one real submission endpoint',async()=>{
  const x=setup(side);x.clicked();assert.equal(x.requests.length,0);
  x.start();x.clicked();await settle();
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
test('account/chart changes invalidate a preview and prevent submission',async()=>{
  const x=setup('SELL');x.start();x.clicked();await settle();x.el('cpChartOrderQty').value='10000000';await x.review();
  x.el('cpChartOrderConsent').checked=true;x.invalidate();await x.el('cpChartOrderConfirm').onclick();
  assert.equal(x.requests.length,2);
  x.ctx.window.cpChartOrders.detach();assert.equal(x.lines.length,0);assert.equal(x.el('operationChartBuy').disabled,true);
});
test('cancel selection never queries or sends orders',async()=>{
  const x=setup('BUY');x.start();x.el('operationChartCancelPick').onclick();x.clicked();await settle();assert.equal(x.requests.length,0);
});
test('sell with locked balance blocks the form without touching other orders',async()=>{
  const x=setup('SELL',{request:async url=>url.includes('order-options?')?{success:true,options:{available:['LIMIT'],free:'0',locked:'100',baseAsset:'PEPE'}}:null});
  x.start();x.clicked();await settle();assert.equal(x.el('cpChartOrderForm').hidden,true);
  assert.match(x.el('cpChartOrderMessage').textContent,/Sem saldo livre/);assert.equal(x.requests.length,1);
});
test('ambiguous submission response is not retried',async()=>{
  const x=setup('BUY',{request:async url=>{if(url.endsWith('/confirm'))throw Error('Conexão interrompida');}});
  x.start();x.clicked();await settle();x.el('cpChartOrderQty').value='10000000';await x.review();
  x.el('cpChartOrderConsent').checked=true;await x.el('cpChartOrderConfirm').onclick();
  assert.match(x.el('cpChartOrderMessage').textContent,/Confira as ordens/);
  await x.el('cpChartOrderConfirm').onclick();assert.equal(x.requests.length,3);assert.equal(x.refreshed(),0);
});
