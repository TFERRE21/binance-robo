'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PERIODS,input,setup,run,simulate}=require('../backend/services/gridStrategyBacktest'),{createMarketData,INTERVALS}=require('../backend/services/spotMarketData');
const sample={mode:'paper',currency:'USDT',amount:100,period:'24h',symbol:'BTCUSDT',rangeMode:'percent',down:10,up:10,grids:4,fee:.1,stop:0,target:0};
function bars(closes,step=300,start=1700000100){return closes.map((close,i)=>({time:start+i*step,open:close,high:close*1.01,low:close*.99,close,volume:10}));}
test('paper-only configuration rejects real mode, invalid inputs and preserves amount in BRL',()=>{
 assert.throws(()=>input({...sample,mode:'real'}),/simulação/);assert.throws(()=>input({...sample,period:'2d'}));assert.throws(()=>input({...sample,amount:'10'}));assert.throws(()=>input({...sample,autoGrids:'yes'}));
 const c=setup(input({...sample,currency:'BRL',amount:500}),5);assert.equal(c.capital,100);assert.equal(c.mode,'paper');
});
test('auto grades adapt to capital/minimum without modifying range or fee',()=>{
 const c=setup(input({...sample,amount:18,autoGrids:true}),null,5);assert.equal(c.grids,3);assert.equal(c.down,10);assert.equal(c.fee,.001);
 assert.throws(()=>setup(input({...sample,amount:10,autoGrids:true}),null,5),/capital/i);
 const manual=setup(input({...sample,amount:18,autoGrids:false}),null,5);assert.equal(manual.grids,4);
});
test('actual samples, complete chart, separately accounted grid and equity P/L, estimated exit fees',()=>{
 const c=setup(input(sample)),rows=bars([100,94,100,107,98]);
 const d=run(c,rows,'5m'),s=d.state;
 assert.equal(d.chart.length,5);assert.equal(d.series.length,5);assert.equal(d.observations,5);assert.equal(d.from,(rows[0].time+300)*1000);assert.equal(d.to,(rows.at(-1).time+300)*1000);
 assert.equal(s.status,'BACKTEST_END');assert.ok(s.completedGridCycles>0);assert.ok(s.gridProfit>0);assert.ok(d.feesIncludingVirtualExit>=s.fees);assert.equal(d.trades.length,s.tradeCount);assert.equal(d.markers.reduce((n,m)=>n+m.count,0),s.tradeCount);
 assert.equal(s.pnl,s.equity-c.capital);assert.ok(Math.abs(s.equity-(s.cash+s.base*s.price*(1-c.fee)))<1e-8);assert.equal(d.finalExitFee,s.base*s.price*c.fee);
 const highLowOnly=bars([100,100]);highLowOnly[1].high=150;highLowOnly[1].low=50;
 const flat=run(c,highLowOnly,'5m');assert.equal(flat.state.sells,0);assert.equal(flat.state.completedGridCycles,0);
});
test('stop halts virtual profit series while the full public chart is preserved and gaps rejected',()=>{
 const c=setup(input({...sample,stop:1})),rows=bars([100,85,110,105]),d=run(c,rows,'5m');
 assert.equal(d.state.status,'STOP_LOSS');assert.equal(d.chart.length,4);assert.equal(d.series.length,2);assert.equal(d.state.base,0);assert.ok(d.state.pnl<0);
 assert.throws(()=>run(c,[rows[0],rows[2]],'5m'),/lacunas/);
});
test('all requested periods represent exact durations using closed sample endpoints',()=>{
 for(const [key,seconds] of Object.entries({'24h':86400,'7d':7*86400,'30d':30*86400,'90d':90*86400}))assert.equal((PERIODS[key].count-1)*INTERVALS[PERIODS[key].interval],seconds);
});
test('market history sends fixed bounded Binance public query, preserves more than 180 and rejects missing candles',async()=>{
 const now=1700000345000,step=300000,end=Math.floor(now/step)*step,count=PERIODS['24h'].count;
 let url;const make=(missing=false)=>createMarketData({now:()=>now,fetcher:async u=>{url=new URL(u);const start=Number(url.searchParams.get('startTime'));return {ok:true,json:async()=>Array.from({length:missing?count-1:count},(_,i)=>[start+i*step,'100','101','99','100','1'])};}});
 const market=make(),rows=await market.binanceHistory('BTCUSDT','5m',count);
 assert.equal(url.origin,'https://api.binance.com');assert.equal(url.pathname,'/api/v3/klines');assert.equal(Number(url.searchParams.get('endTime')),end-1);assert.equal(Number(url.searchParams.get('limit')),count);assert.equal(rows.length,count);assert.equal(rows.at(-1).time*1000+step,end);
 await assert.rejects(()=>make(true).binanceHistory('BTCUSDT','5m',count),/incompleto/);
 await assert.rejects(()=>market.binanceHistory('BTCUSDT','5m',1001));
});
test('simulator reads market only; currency quote unavailable fails BRL but not USDT',async()=>{
 const calls=[],market={market:async(ex,id)=>{calls.push(['market',ex,id]);return {quote:'USDT',limit:true,minCost:'5'};},ticker:async()=>({last:'5'}),binanceHistory:async(id,interval,count)=>{calls.push(['history',id,interval,count]);return bars(Array.from({length:count},(_,i)=>100+Math.sin(i/4)*8),INTERVALS[interval]);}};
 const d=await simulate({...sample,currency:'BRL',amount:500,autoGrids:true},market);assert.equal(d.state.config.capital,100);assert.equal(d.brlRate,5);assert.equal(d.request.autoGrids,true);assert.equal(d.state.config.grids,8);assert.equal(d.interval,'5m');assert.equal(d.observations,289);
 market.ticker=async()=>{throw Error('no data');};
 await assert.rejects(()=>simulate({...sample,currency:'BRL'},market),/USDT\/BRL/);
 assert.equal((await simulate(sample,market)).brlRate,null);
 await assert.rejects(()=>simulate({...sample,amount:10,grids:8},market),/mínimo/);
});
test('large virtual runs retain only recent trades while counts and chart markers remain exact',()=>{
 const c=setup(input({...sample,capital:10000,amount:10000,grids:100,fee:0,down:20,up:20})),d=run(c,bars(Array.from({length:80},(_,i)=>i===0?100:i%2?78:122)),'5m');
 assert.ok(d.state.tradeCount>500);assert.equal(d.trades.length,500);assert.equal(d.markers.reduce((n,m)=>n+m.count,0),d.state.tradeCount);assert.equal(d.series.length,80);
});
test('inline tester uses dedicated authenticated paper endpoint, no sessions or real orders',()=>{
 const html=fs.readFileSync('publico/index.html','utf8'),js=fs.readFileSync('publico/js/grid-strategy-simulator.js','utf8'),routes=fs.readFileSync('backend/routes/controlCenter.js','utf8');
 assert.match(html,/id="cpGridSelect"/);assert.match(html,/id="cpGridTestForm"/);assert.match(html,/id="cpGridTestChart"/);assert.match(html,/grid-strategy-simulator.js/);assert.match(js,/request\('\/grid-backtest',v\)/);assert.match(js,/mode:'paper'/);assert.doesNotMatch(js,/\/start|\/real-access|\/orders/);assert.match(routes,/router.use\(auth\)/);assert.match(routes,/router.post\('\/grid-backtest'/);
});
test('inline frontend submits paper parameters, renders totals and can change strategy without leaking orders',async()=>{
 const vm=require('node:vm'),html=fs.readFileSync('publico/index.html','utf8'),src=fs.readFileSync('publico/js/grid-strategy-simulator.js','utf8');
 const els=new Map(),classes=()=>({add(){},remove(){},toggle(){}}),ctx=new Proxy({},{get:(_t,k)=>typeof k==='string'?(()=>{}):undefined,set:()=>true});
 function element(tag='div'){return {tag,children:[],style:{},dataset:{},classList:classes(),hidden:false,value:'',disabled:false,append(...x){this.children.push(...x);},replaceChildren(...x){this.children=x;},addEventListener(k,fn){this[k]=fn;},setAttribute(k,v){this[k]=v;},querySelector(k){return this.children.find(x=>x.tag===k);},closest(){return element();},scrollIntoView(){},getContext(){return ctx;},getBoundingClientRect(){return {left:0,width:680};},clientWidth:680,checkValidity(){return true;},reportValidity(){return true;}};}
 for(const [,id] of html.matchAll(/id="([^"]+)"/g))els.set(id,element());
 const vals={cpGridAmount:500,cpGridCurrency:'BRL',cpGridSymbol:'BTCUSDT',cpGridPeriod:'24h',cpGridRangeMode:'percent',cpGridDown:5,cpGridUp:5,cpGridCount:8,cpGridFee:.1,cpGridStop:0,cpGridTarget:0};for(const [k,v] of Object.entries(vals))els.get(k).value=String(v);els.get('cpGridAuto').checked=true;
 const d=await simulate({...sample,currency:'BRL',amount:500,down:5,up:5,autoGrids:true},{market:async()=>({quote:'USDT',limit:true,minCost:5}),ticker:async()=>({last:'5'}),binanceHistory:async(_s,interval,count)=>bars(Array.from({length:count},(_,i)=>100+3*Math.sin(i/4)),INTERVALS[interval])});
 const calls=[],doc={getElementById:id=>els.get(id),querySelectorAll:()=>[],createElement:element,documentElement:{}};
 vm.runInNewContext(src,{document:doc,window:{cpDashboardPage:'testes',devicePixelRatio:1,addEventListener(){}},localStorage:{getItem:()=> 'fixture'},fetch:async(path,opt)=>{calls.push({path,opt});return {ok:true,json:async()=>path.endsWith('/grid-pairs')?{success:true,pairs:[]}:{success:true,...d}};},Option:function(t,v){return {t,v};},getComputedStyle:()=>({getPropertyValue:()=>''}),Intl,Date,Math,Number,Array,Object,Error,Map});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(els.get('cpGridTest').hidden,false);assert.equal(els.get('cpEmaTest').hidden,true);
 await els.get('cpGridTestForm').submit({preventDefault(){}});
 assert.equal(els.get('cpGridTestResult').hidden,false);assert.equal(els.get('cpGridResultMain').children.length,3);assert.match(els.get('cpGridTestStatus').textContent,/concluída/);assert.ok(els.get('cpGridTestChart').width>0);
 const b=JSON.parse(calls.find(x=>x.path.endsWith('/grid-backtest')).opt.body);assert.equal(b.mode,'paper');assert.equal(b.amount,500);assert.equal(b.currency,'BRL');assert.equal(b.autoGrids,true);
 els.get('cpGridAmount').value='100';els.get('cpGridTestForm').input();assert.equal(els.get('cpGridTestResult').hidden,true);assert.ok(calls.every(x=>x.path.startsWith('/api/panel/controls/grid-')));
});
