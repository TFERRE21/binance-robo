'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {estimate,normalizeCandles,capitalFor,affordability,topGainers,realOrderRows,levelResult}=require('../publico/js/grid-preview');
const engine=require('../backend/services/gridSpot');
const c={mode:'paper',rangeMode:'percent',capital:500,down:5,up:5,grids:8,fee:.1,stop:5,target:5,trail:0,trailStart:3,stopPrice:0,targetPrice:0};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7);
test('preview uses same arithmetic slots, capital and initial sides as the paper engine',()=>{
 const p=estimate(c,49719.99),s=engine.init(engine.config(c),49719.99,1000);
 close(p.lower,s.lower);close(p.upper,s.upper);close(p.perGrid,c.capital/c.grids);
 assert.equal(p.slots.length,8);assert.equal(p.error,'');close(p.marker,50);
 for(let i=0;i<c.grids;i++){close(p.slots[i].low,s.slots[i].low);close(p.slots[i].high,s.slots[i].high);assert.equal(p.slots[i].side,s.slots[i].qty?'SELL':'BUY');}
});
test('fee warning mirrors backend rejection and has no fake price when quote unavailable',()=>{
 const invalid={...c,down:.5,up:.5,grids:80,fee:1};
 assert.match(estimate(invalid,100).error,/taxas/);assert.throws(()=>engine.config(invalid));
 const p=estimate(c,null);assert.equal(p.lower,null);assert.equal(p.marker,null);assert.equal(p.slots.length,0);assert.ok(p.minYield>0);
});
test('fixed range outside spot price and missing capital are handled explicitly',()=>{
 const p=estimate({...c,rangeMode:'price',rangeLow:50000,rangeHigh:55000},49000);
 assert.equal(p.outside,true);assert.equal(p.marker,0);
 assert.ok(estimate({...c,capital:0},50000).error);
 assert.ok(estimate({...c,grids:2.5},50000).error);
});
test('market candles are normalized, sorted, de-duplicated, and reject impossible OHLC',()=>{
 const valid=(t,o='100',h='105',l='95',cl='101')=>[t,o,h,l,cl,'10'];
 const rows=[valid(3000),valid(2000),valid(2000,'101','106','98','105'),valid(4000,'100','90','95','101'),valid(5000,'none')];
 const b=normalizeCandles(rows);assert.deepEqual(b.map(x=>x.time),[2000,3000]);assert.equal(b[0].close,105);
 assert.equal(normalizeCandles(Array.from({length:200},(_,i)=>valid(i+1))).length,96);
});
test('top gainers use valid positive market changes, stable ties, and optional confirmed affordability',()=>{
 const row=(base,change,status='eligible',price='1')=>({p:{base,symbol:base+'USDT',change,price},fit:{status}});
 const pairs=[row('Z',5),row('A',5),row('B',9,'insufficient'),row('C',20,'unknown'),row('D',0),row('E',-3),row('F',null),row('G',40,'eligible',null),row('H',3),row('I',2),row('J',1)];
 assert.deepEqual(topGainers(pairs).map(x=>x.p.base),['C','B','A','Z','H','I']);
 assert.deepEqual(topGainers(pairs,true).map(x=>x.p.base),['A','Z','H','I','J']);
 assert.equal(pairs[0].p.base,'Z');assert.deepEqual(topGainers([row('X',-1),row('Y',null)]),[]);
});
test('real order journal distinguishes planned, open, partial, unconfirmed and reconciled orders without inventing fills',()=>{
 const slot=(index,props={})=>({index,low:2.3,high:2.4,buyPrice:'2.3001',sellPrice:'2.4002',cash:12,budget:12,qty:0,phase:'WAIT_BUY',order:null,...props});
 const s={config:{mode:'real',fee:.001},status:'RUNNING',price:2.35,slots:[
  slot(0),slot(1,{buyPrice:'2.5001'}),
  slot(2,{order:{id:'123',side:'BUY',status:'NEW',price:'2.3001',quantity:'5.10000000'}}),
  slot(3,{order:{id:'124',side:'BUY',status:'PARTIALLY_FILLED',price:'2.3001',quantity:'5.1',filled:'1.25'}}),
  slot(4,{order:{clientId:'local',side:'BUY',status:'SENDING',price:'2.3001',quantity:'5.1'}}),
  slot(5,{order:{id:'125',side:'SELL',status:'FILLED',price:'2.4002',quantity:'5.1'}}),
  slot(6,{phase:'WAIT_SELL',qty:4,cash:0,lastOrder:{id:'126',side:'BUY',status:'FILLED',filled:4.01}}),
  slot(7,{order:{id:'127',side:'BUY',status:'PARTIALLY_FILLED',price:'2.3001',quantity:'5.1'}})
 ]};
 const rows=realOrderRows(s),get=i=>rows.find(x=>x.index===i);
 assert.deepEqual(rows.map(r=>r.index),[7,6,5,4,3,2,1,0]);
 assert.equal(get(0).kind,'planned');assert.equal(get(0).estimated,true);assert.equal(get(0).filled,null);assert.equal(get(0).buyPrice,'2.3001');
 close(get(0).quantity,12/2.3001/1.01);assert.match(get(1).status,/Aguardando preço/);
 assert.equal(get(2).kind,'open');assert.equal(get(2).filled,0);assert.equal(get(2).quantity,'5.10000000');assert.equal(get(2).estimated,false);
 assert.equal(get(3).filled,'1.25');assert.equal(get(3).kind,'partial');assert.equal(get(4).filled,null);assert.equal(get(4).orderId,null);assert.equal(get(4).kind,'pending');
 assert.equal(get(5).filled,'5.1');assert.match(get(5).status,/conciliando/);assert.equal(get(6).side,'SELL');close(get(6).quantity,3.96);assert.equal(get(6).previous.filled,4.01);assert.equal(get(6).previous.status,'Executada');
 assert.equal(get(7).filled,null,'Missing partial amount remains unconfirmed');
 const review=realOrderRows({...s,status:'REVIEW'});assert.equal(review.find(r=>r.index===0).kind,'inactive');assert.equal(review.find(r=>r.index===0).quantity,null);
 assert.equal(review.find(r=>r.index===3).kind,'partial');assert.equal(realOrderRows({...s,config:{mode:'paper'}}).length,0);
});
test('new configuration preserves all JS IDs and uses selected pair and authenticated grid API',()=>{
 const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 const html=read('publico/grid-spot.html'),js=read('publico/js/grid-spot.js');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(ids.length,new Set(ids).size);
 for(const [,id] of js.matchAll(/(?:\$|put|money|color)\('([^']+)'/g))assert.ok(ids.includes(id),'Missing '+id);
 assert.match(html,/id="gsAdvanced"/);assert.doesNotMatch(html,/<details[^>]+id="gsAdvanced"[^>]+open/);
 assert.match(html,/data-run-mode="history"/);assert.match(html,/data-market-interval="1h"/);
 assert.match(js,/mode:'paper'/);assert.match(js,/\/candles\?symbol=.+encodeURIComponent\(symbol\)/);
 assert.doesNotMatch(js,/\/api\/binance|\/order\b|api_secret/);
 assert.match(html,/id="gsStart"[^>]*disabled/);
});
test('UI controls update the preview, load selected market data and submit paper configuration by default',async()=>{
 const vm=require('node:vm'),read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 const html=read('publico/grid-spot.html'),calls=[];let activated=false;
 class Element{
  constructor(value=''){this.value=value;this.dataset={};this.style={};this.events={};this.children=[];this.classList={toggle(){}};this.hidden=false;this.disabled=false;}
  addEventListener(name,fn){this.events[name]=fn;}
  setAttribute(name,value){this[name]=value;}
  replaceChildren(...v){this.children=v;}
  append(...v){this.children.push(...v);}
  add(v){this.children.push(v);}
  insertRow(){const row=new Element();row.cells=[];row.insertCell=()=>{const cell=new Element();row.cells.push(cell);return cell;};this.children.push(row);return row;}
  reportValidity(){return true;}
  contains(){return false;}
  getBoundingClientRect(){return {width:0,height:0,left:0};}
 }
 const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
 const values={gsPairSort:'cap',gsCapital:500,gsDown:5,gsUp:5,gsGrids:8,gsFee:.1,gsStop:5,gsTarget:5,gsTrail:0,gsTrailStart:3,gsStopPrice:0,gsTargetPrice:0,gsRangeMode:'percent',gsInterval:'1h'};
 for(const [id,val] of Object.entries(values))elements.get(id).value=String(val);
 const buttons={};
 for(const [attr,key] of [['data-capital','capital'],['data-range','range'],['data-series','series'],['data-run-mode','runMode'],['data-market-interval','marketInterval']]){
   buttons['['+attr+']']=[...html.matchAll(new RegExp(attr+'="([^"]+)"','g'))].map(m=>{const b=new Element();b.dataset[key]=m[1];return b;});
 }
 const model=engine.init(engine.config(c),50000,Date.now()-1000),session={id:'test-session',...model};
 const realSlot=(index,props={})=>({index,low:2500.125,high:2600.125,buyPrice:'2500.125',sellPrice:'2600.125',budget:20,cash:20,qty:0,phase:'WAIT_BUY',order:null,...props});
 const realSession={...model,id:'real-session',accountName:'Sergio',config:{...model.config,mode:'real',symbol:'ETHUSDT',accountId:'9'},price:2540,slots:[realSlot(0,{phase:'WAIT_SELL',qty:.003,cash:12.5,cost:7.5,lastOrder:{id:'900',side:'BUY',status:'FILLED',filled:.0031}}),realSlot(1,{order:{id:'901',side:'BUY',status:'PARTIALLY_FILLED',quantity:'.006',price:'2500.125',filled:'.002'}}),realSlot(2)],events:[{side:'BUY',reason:'GRID',time:Date.now(),price:2500.125,qty:.0031,fee:.01,profit:null,orderId:'900'}],tradeCount:1,buys:1,sells:0};
 const document={getElementById:id=>elements.get(id),querySelectorAll:selector=>buttons[selector]||[],createElement:()=>new Element(),documentElement:{},hidden:false};
 const context={document,window:{devicePixelRatio:1},localStorage:{getItem:()=> 'fake-test-token'},location:{replace(){throw Error('Unexpected login');}},
  GridPreview:{estimate,normalizeCandles,capitalFor,affordability,topGainers,realOrderRows},Option:function(label,value){this.label=label;this.value=value;this.dataset={};},ResizeObserver:class{observe(){}},MutationObserver:class{observe(){}},
  AbortSignal,Date,Intl,URL,setInterval(){},confirm:()=>true,
  fetch:async(url,options)=>{const body=options.body?JSON.parse(options.body):null;calls.push({url,body});let data;
   if(url.includes('/quote?')){const symbol=new URL(url,'https://example.test').searchParams.get('symbol');data={quote:{symbol,price:symbol==='ETHUSDT'?2500:50000,time:Date.now(),change:1.2},brl:5.5};}
   else if(url.endsWith('/pairs'))data={pairs:[{symbol:'BTCUSDT',base:'BTC',price:'50000',high:'52000',low:'48000',volume:'8000000',change:1.2,limit:true,tick:'0.01',step:'0.00001',minQty:'0.00001',minCost:'5'},{symbol:'ETHUSDT',base:'ETH',price:'2500',high:'2600',low:'2380',volume:'2000000',change:4.5,limit:true,tick:'0.01',step:'0.0001',minQty:'0.0001',minCost:'5'},{symbol:'PEPEUSDT',base:'PEPE',price:'0.000005',high:'0.0000051',low:'0.0000044',volume:'150000',change:8,limit:true,tick:'0.00000001',step:'1',minQty:'1',minCost:'100'}]};
   else if(url.includes('/spot-market/assets?'))data={status:'ok',updatedAt:Date.now(),source:'CoinGecko',assets:[{symbol:'BTC',name:'Bitcoin',marketCap:1000000000000,rank:1},{symbol:'ETH',name:'Ethereum',marketCap:200000000000,rank:2},{symbol:'PEPE',name:'Pepe',marketCap:1000000000,rank:58}]};
   else if(url.endsWith('/accounts'))data={accounts:[{id:'9',name:'Sergio'},{id:'10',name:'Outra'}],realEnabled:false,canEnableReal:true};
   else if(url.includes('/account-status?'))data={name:url.includes('accountId=10')?'Outra':'Sergio',free:'72.609999',available:'72.609999',reserved:0,canTrade:true,enabled:activated&&!url.includes('accountId=10'),canEnableReal:!activated||url.includes('accountId=10'),robotState:{activeRobotIds:url.includes('accountId=10')?['5']:[],engineRunning:false,openPositions:5}};
   else if(url.endsWith('/real-access')){activated=true;data={name:'Sergio',free:'72.609999',canTrade:true,enabled:true,canEnableReal:false};}
   else if(url.endsWith('/sessions'))data={sessions:[]};
   else if(url.includes('/candles?'))data={rows:[[Date.now()-3600000,'50000','51000','49000','50500','1']]};
   else if(url.endsWith('/backtest'))data={state:model,from:model.startedAt,to:model.lastTime,observations:1};
   else if(url.endsWith('/start'))data={session:body.mode==='real'?realSession:session};
   else throw Error('Unexpected '+url);return {ok:true,status:200,json:async()=>({success:true,...data})};
  }};
 vm.runInNewContext(read('publico/js/grid-pairs.js'),context);vm.runInNewContext(read('publico/js/grid-portfolio.js'),context);vm.runInNewContext(read('publico/js/grid-spot.js'),context);
 const flush=()=>new Promise(resolve=>setImmediate(resolve));await flush();
 const get=id=>elements.get(id),click=(selector,key,value)=>buttons[selector].find(b=>b.dataset[key]===value).events.click();
 assert.match(get('gsPreviewLower').textContent,/47\.500/);
 assert.match(get('gsWalletBalance').textContent,/72,61/);
 assert.match(get('gsFitSummary').textContent,/2 pares compatíveis com 72,60 USDT/);
 assert.equal(get('gsPair').children[0].dataset.fit,'eligible');
 assert.equal(get('gsPair').children.at(-1).dataset.fit,'insufficient');
 assert.deepEqual(Array.from(get('gsPair').children,x=>x.value),['BTCUSDT','ETHUSDT','PEPEUSDT']);
 assert.match(get('gsPair').children[0].label,/#1 BTC\/USDT · ▲ \+1,20%/);
 assert.match(get('gsPairMarket').textContent,/Rank global #1/);
 assert.match(get('gsPairTrend').textContent,/Alta em 24h/);
 assert.equal(get('gsGridQuality').dataset.quality,'favorable');assert.match(get('gsGridQualityLabel').textContent,/Favorável ao grid/);
 assert.equal(get('gsPair').children[0].dataset.quality,'favorable');assert.equal(get('gsPair').children[1].dataset.quality,'caution');
 get('gsOnlyGrid').checked=true;get('gsOnlyGrid').events.change();
 assert.deepEqual(Array.from(get('gsPair').children,x=>x.value),['BTCUSDT']);
 assert.equal(get('gsHighlights').children[0].dataset.symbol,'BTCUSDT');assert.match(get('gsHighlightsTitle').textContent,/Favoráveis/);
 get('gsOnlyGrid').checked=false;get('gsOnlyGrid').events.change();
 get('gsHighlightSort').value='grid';get('gsHighlightSort').events.change();
 assert.deepEqual(Array.from(get('gsHighlights').children,x=>x.dataset.symbol),['BTCUSDT']);
 get('gsHighlightSort').value='up';get('gsHighlightSort').events.change();
 get('gsPairSort').value='grid';get('gsPairSort').events.change();assert.deepEqual(Array.from(get('gsPair').children,x=>x.value),['BTCUSDT','ETHUSDT','PEPEUSDT']);
 assert.equal(calls.filter(x=>x.body).length,0,'Grid quality filters must not submit orders or start sessions');
 get('gsPairSort').value='up';get('gsPairSort').events.change();
 assert.deepEqual(Array.from(get('gsPair').children,x=>x.value),['PEPEUSDT','ETHUSDT','BTCUSDT']);
 assert.equal(get('gsPair').value,'BTCUSDT','Sorting must not switch the selected trading pair');
 get('gsPairSearch').value='Ethereum';get('gsPairSearch').events.input();
 assert.deepEqual(Array.from(get('gsPair').children,x=>x.value),['BTCUSDT','ETHUSDT'],'Keep current position even when search filters it out');
 get('gsPairSearch').value='';get('gsPairSort').value='cap';get('gsPairSort').events.change();
 const cards=()=>get('gsHighlights').children;
 assert.deepEqual(Array.from(cards(),x=>x.dataset.symbol),['PEPEUSDT','ETHUSDT','BTCUSDT']);
 assert.equal(cards()[0].dataset.fit,'insufficient');assert.equal(cards()[1].dataset.fit,'eligible');assert.equal(cards()[1].children[1].textContent,'+4,50%');
 get('gsOnlyAffordable').checked=true;get('gsOnlyAffordable').events.change();assert.equal(get('gsPair').children.length,2);
 assert.deepEqual(Array.from(cards(),x=>x.dataset.symbol),['ETHUSDT','BTCUSDT']);
 cards()[0].events.click();await flush();assert.equal(get('gsPairTitle').textContent,'ETH/USDT');assert.equal(cards()[0]['aria-pressed'],'true');
 cards()[1].events.click();await flush();assert.equal(get('gsPairTitle').textContent,'BTC/USDT');
 get('gsOnlyAffordable').checked=false;get('gsOnlyAffordable').events.change();
 get('gsUseBalance').events.click();assert.equal(get('gsCapital').value,'72.60');
 click('[data-capital]','capital','1000');assert.equal(get('gsCapital').value,'1000');assert.match(get('gsPerGrid').textContent,/125,00/);
 click('[data-range]','range','10');assert.equal(get('gsDown').value,'10');assert.match(get('gsPreviewLower').textContent,/45\.000/);
 get('gsGridPlus').events.click();assert.equal(Number(get('gsGrids').value),9);
 get('gsGridSlider').value='20';get('gsForm').events.input({target:{id:'gsGridSlider',value:'20'}});assert.equal(get('gsGrids').value,'20');assert.match(get('gsFitSummary').textContent,/0 pares compatíveis/);
 get('gsOnlyAffordable').checked=true;get('gsOnlyAffordable').events.change();assert.match(cards()[0].textContent,/Nenhuma alta/);
 get('gsOnlyAffordable').checked=false;get('gsOnlyAffordable').events.change();
 click('[data-market-interval]','marketInterval','4h');await flush();assert.ok(calls.some(x=>x.url.includes('interval=4h')));
 click('[data-run-mode]','runMode','history');assert.equal(get('gsStart').hidden,true);assert.equal(get('gsBacktest').hidden,false);
 get('gsBacktest').events.click();await flush();const backtest=calls.find(x=>x.url.endsWith('/backtest'));assert.equal(backtest.body.mode,'paper');assert.equal(backtest.body.symbol,'BTCUSDT');assert.equal(backtest.body.grids,20);
 click('[data-run-mode]','runMode','live');assert.equal(get('gsStart').hidden,false);assert.equal(get('gsBacktest').hidden,true);
 get('gsForm').events.submit({preventDefault(){}});await flush();const live=calls.find(x=>x.url.endsWith('/start'));assert.equal(live.body.mode,'paper');assert.equal(live.body.capital,1000);
 assert.equal(get('gsStart').disabled,false,'Another simulation can be started');assert.equal(get('gsStopBot').hidden,false);
 assert.match(get('gsAccountStatus').textContent,/Sergio/);
 get('gsPair').value='ETHUSDT';get('gsPair').events.change();await flush();assert.equal(get('gsPairTitle').textContent,'ETH/USDT');assert.match(get('gsPrice').textContent,/2\.500/);assert.ok(calls.some(x=>x.url.includes('candles?symbol=ETHUSDT')));
 click('[data-run-mode]','runMode','real');await flush();assert.equal(get('gsStart').disabled,true);assert.match(get('gsRunHint').textContent,/Libere o modo real/);
 assert.equal(get('gsRealAccess').hidden,false);assert.equal(get('gsEnableReal').disabled,false);assert.match(get('gsRobotState').textContent,/Nenhum robô ativo.*5 posições/);
 get('gsUseBalance').events.click();get('gsGrids').value='4';get('gsForm').events.input({target:{id:'gsGrids',value:'4'}});
 get('gsEnableReal').events.click();await flush();
 const activation=calls.find(x=>x.url.endsWith('/real-access'));assert.deepEqual(activation.body,{accountId:'9',confirmation:'LIBERAR GRID REAL'});
 assert.equal(get('gsRealAccess').hidden,true);assert.equal(get('gsStart').disabled,false);
 assert.equal(calls.filter(x=>x.url.endsWith('/start')).length,1,'Activation does not submit any real orders');
 assert.equal(get('gsRealOrders').hidden,true);
 get('gsForm').events.submit({preventDefault(){}});await flush();
 assert.equal(get('gsRealOrders').hidden,false);assert.equal(get('gsOrdersPlanned').textContent,'2');assert.equal(get('gsOrdersOpen').textContent,'1');assert.equal(get('gsOrdersPartial').textContent,'1');assert.equal(get('gsOrdersExecuted').textContent,'1');
 const orderRows=get('gsOrderRows').children;assert.equal(orderRows.length,3);
 assert.equal(orderRows[0].cells[1].children[0].textContent,'—');
 assert.match(orderRows[1].cells[1].children[1].textContent,/Aguardando conciliação/);
 assert.equal(orderRows[2].cells[1].children[0].textContent.replace(/ /g,' '),'+R$ 0,66');
 assert.equal(orderRows[2].cells[1].children[1].textContent,'+0,60%');
 assert.match(orderRows[2].cells[1].children[3].textContent,/Em aberto:.*1,60%/);
 assert.equal(orderRows[1].cells[2].children[0].textContent,'2.500,125 USDT');
 assert.match(orderRows[1].cells[4].children[1].textContent,/Parcialmente/);assert.match(orderRows[1].cells[4].children[2].textContent,/901/);
 assert.match(orderRows[1].cells[6].children[0].textContent,/0,002 ETH/);assert.match(orderRows[2].cells[7].children[3].textContent,/900/);
 assert.match(get('gsEvents').children[0].cells[2].textContent,/900/);
 click('[data-series]','series','market');await flush();assert.equal(get('gsRealOrders').hidden,false);
 assert.equal(get('gsStart').disabled,true,'Duplicate real symbol in same account cannot start');
 get('gsPair').value='BTCUSDT';get('gsPair').events.change();await flush();assert.equal(get('gsStart').disabled,false,'Different real pair is permitted with available funds');
 get('gsAccount').value='10';get('gsAccount').events.change();await flush();
 assert.equal(get('gsStart').disabled,true);assert.equal(get('gsRealAccess').hidden,false);assert.match(get('gsRealAccessNote').textContent,/Outra/);assert.match(get('gsRobotState').textContent,/#5/);
 const reads=calls.filter(x=>x.url.includes('/account-status?')).length;get('gsRefreshAccount').events.click();await flush();assert.equal(calls.filter(x=>x.url.includes('/account-status?')).length,reads+1);
});

test('per-level result uses only reconciled balance and actual price; capital ROI and open-position ROI differ',()=>{
 const b={budget:20,cash:12,qty:2,cost:8,lastOrder:{side:'BUY',filled:2,status:'FILLED'}};
 const gain=levelResult(b,5);close(gain.value,2);close(gain.roi,10);close(gain.openValue,2);close(gain.openRoi,25);assert.equal(gain.state,'open');
 const loss=levelResult(b,3);close(loss.value,-2);close(loss.roi,-10);close(loss.openValue,-2);close(loss.openRoi,-25);
 const priorCycle=levelResult({...b,cash:13},3);close(priorCycle.value,-1);close(priorCycle.openValue,-2);
 const closed=levelResult({budget:20,cash:20.4,qty:0,cost:0,lastOrder:{side:'SELL',filled:2}},null);
 close(closed.value,.4);close(closed.roi,2);assert.equal(closed.openValue,null);assert.equal(closed.state,'closed');
 const idle=levelResult({budget:20,cash:20,qty:0,cost:0,order:{id:'1',status:'NEW',filled:'0'}},4);
 assert.equal(idle.state,'waiting');assert.equal(idle.value,null);
 const partial=levelResult({budget:20,cash:20,qty:0,cost:0,order:{id:'1',status:'PARTIALLY_FILLED',filled:1}},4);
 assert.equal(partial.state,'pending');assert.equal(partial.value,null);assert.equal(partial.partial,true);
 const partialSell=levelResult({...b,order:{id:'2',status:'PARTIALLY_FILLED',filled:1}},5);
 close(partialSell.value,2);assert.equal(partialSell.pending,true);assert.equal(partialSell.partial,true);
 const unknown=levelResult({...b,order:{status:'SENDING'}},5);assert.equal(unknown.pending,true);
 assert.equal(levelResult(b,null).value,null);assert.equal(levelResult({...b,budget:0},5).value,null);
 assert.equal(levelResult({...b,cash:null},5).value,null);assert.equal(levelResult({...b,cost:null},5).openRoi,null);
});
test('grid-level totals exclude unattributed dust, consistent with the session accounting',()=>{
 const state={config:{mode:'real'},price:4,slots:[{budget:10,cash:10.3,qty:0,cost:0},{budget:10,cash:2,qty:2.1,cost:8}],dust:.1,reserve:.4};
 const total=realOrderRows(state).reduce((sum,r)=>sum+(r.result.value??0),0);
 close(total,.7);close(total+state.dust*state.price,1.1);
});

test('global protection moves inventory out of slots; never report that transfer as a per-level loss',()=>{
 const state={config:{mode:'real'},status:'STOPPING',price:4,slots:[{budget:10,cash:2,qty:0,cost:0,lastOrder:{side:'BUY',filled:2}}],exit:{qty:2,cost:8,cash:0}};
 const row=realOrderRows(state)[0];assert.equal(row.result.state,'global-exit');assert.equal(row.result.value,null);assert.equal(row.result.roi,null);
});
