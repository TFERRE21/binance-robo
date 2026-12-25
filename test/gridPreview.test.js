'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {estimate,normalizeCandles,capitalFor,affordability,topGainers}=require('../publico/js/grid-preview');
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
 const html=read('publico/grid-spot.html'),calls=[];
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
 const values={gsCapital:500,gsDown:5,gsUp:5,gsGrids:8,gsFee:.1,gsStop:5,gsTarget:5,gsTrail:0,gsTrailStart:3,gsStopPrice:0,gsTargetPrice:0,gsRangeMode:'percent',gsInterval:'1h'};
 for(const [id,val] of Object.entries(values))elements.get(id).value=String(val);
 const buttons={};
 for(const [attr,key] of [['data-capital','capital'],['data-range','range'],['data-series','series'],['data-run-mode','runMode'],['data-market-interval','marketInterval']]){
   buttons['['+attr+']']=[...html.matchAll(new RegExp(attr+'="([^"]+)"','g'))].map(m=>{const b=new Element();b.dataset[key]=m[1];return b;});
 }
 const model=engine.init(engine.config(c),50000,Date.now()-1000),session={id:'test-session',...model};
 const document={getElementById:id=>elements.get(id),querySelectorAll:selector=>buttons[selector]||[],createElement:()=>new Element(),documentElement:{},hidden:false};
 const context={document,window:{devicePixelRatio:1},localStorage:{getItem:()=> 'fake-test-token'},location:{replace(){throw Error('Unexpected login');}},
  GridPreview:{estimate,normalizeCandles,capitalFor,affordability,topGainers},Option:function(label,value){this.label=label;this.value=value;this.dataset={};},ResizeObserver:class{observe(){}},MutationObserver:class{observe(){}},
  AbortSignal,Date,Intl,URL,setInterval(){},confirm:()=>true,
  fetch:async(url,options)=>{const body=options.body?JSON.parse(options.body):null;calls.push({url,body});let data;
   if(url.includes('/quote?')){const symbol=new URL(url,'https://example.test').searchParams.get('symbol');data={quote:{symbol,price:symbol==='ETHUSDT'?2500:50000,time:Date.now(),change:1.2},brl:5.5};}
   else if(url.endsWith('/pairs'))data={pairs:[{symbol:'BTCUSDT',base:'BTC',price:'50000',change:1.2,limit:true,tick:'0.01',step:'0.00001',minQty:'0.00001',minCost:'5'},{symbol:'ETHUSDT',base:'ETH',price:'2500',change:4.5,limit:true,tick:'0.01',step:'0.0001',minQty:'0.0001',minCost:'5'},{symbol:'PEPEUSDT',base:'PEPE',price:'0.000005',change:8,limit:true,tick:'0.00000001',step:'1',minQty:'1',minCost:'100'}]};
   else if(url.endsWith('/accounts'))data={accounts:[{id:'9',name:'Sergio'},{id:'10',name:'Outra'}],realEnabled:false,canEnableReal:true};
   else if(url.includes('/account-status?'))data={name:url.includes('accountId=10')?'Outra':'Sergio',free:'72.609999',canTrade:true,enabled:false,canEnableReal:true,robotState:{activeRobotIds:url.includes('accountId=10')?['5']:[],engineRunning:false,openPositions:5}};
   else if(url.endsWith('/real-access'))data={name:'Sergio',free:'72.609999',canTrade:true,enabled:true,canEnableReal:false};
   else if(url.endsWith('/sessions'))data={sessions:[]};
   else if(url.includes('/candles?'))data={rows:[[Date.now()-3600000,'50000','51000','49000','50500','1']]};
   else if(url.endsWith('/backtest'))data={state:model,from:model.startedAt,to:model.lastTime,observations:1};
   else if(url.endsWith('/start'))data={session};
   else throw Error('Unexpected '+url);return {ok:true,status:200,json:async()=>({success:true,...data})};
  }};
 vm.runInNewContext(read('publico/js/grid-spot.js'),context);
 const flush=()=>new Promise(resolve=>setImmediate(resolve));await flush();
 const get=id=>elements.get(id),click=(selector,key,value)=>buttons[selector].find(b=>b.dataset[key]===value).events.click();
 assert.match(get('gsPreviewLower').textContent,/47\.500/);
 assert.match(get('gsWalletBalance').textContent,/72,61/);
 assert.match(get('gsFitSummary').textContent,/2 pares compatíveis com 72,60 USDT/);
 assert.equal(get('gsPair').children[0].dataset.fit,'eligible');
 assert.equal(get('gsPair').children.at(-1).dataset.fit,'insufficient');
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
 assert.equal(get('gsStart').disabled,true);assert.equal(get('gsStopBot').hidden,false);
 assert.match(get('gsAccountStatus').textContent,/Sergio/);
 get('gsPair').value='ETHUSDT';get('gsPair').events.change();await flush();assert.equal(get('gsPairTitle').textContent,'ETH/USDT');assert.match(get('gsPrice').textContent,/2\.500/);assert.ok(calls.some(x=>x.url.includes('candles?symbol=ETHUSDT')));
 click('[data-run-mode]','runMode','real');await flush();assert.equal(get('gsStart').disabled,true);assert.match(get('gsRunHint').textContent,/Libere o modo real/);
 assert.equal(get('gsRealAccess').hidden,false);assert.equal(get('gsEnableReal').disabled,false);assert.match(get('gsRobotState').textContent,/Nenhum robô ativo.*5 posições/);
 get('gsUseBalance').events.click();get('gsGrids').value='4';get('gsForm').events.input({target:{id:'gsGrids',value:'4'}});
 get('gsEnableReal').events.click();await flush();
 const activation=calls.find(x=>x.url.endsWith('/real-access'));assert.deepEqual(activation.body,{accountId:'9',confirmation:'LIBERAR GRID REAL'});
 assert.equal(get('gsRealAccess').hidden,true);assert.equal(get('gsStart').disabled,false);
 assert.equal(calls.filter(x=>x.url.endsWith('/start')).length,1,'Activation does not submit any real orders');
 get('gsAccount').value='10';get('gsAccount').events.change();await flush();
 assert.equal(get('gsStart').disabled,true);assert.equal(get('gsRealAccess').hidden,false);assert.match(get('gsRealAccessNote').textContent,/Outra/);assert.match(get('gsRobotState').textContent,/#5/);
 const reads=calls.filter(x=>x.url.includes('/account-status?')).length;get('gsRefreshAccount').events.click();await flush();assert.equal(calls.filter(x=>x.url.includes('/account-status?')).length,reads+1);
});
