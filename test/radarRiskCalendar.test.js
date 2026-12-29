'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const radar=require('../backend/services/gridRadar'),bt=require('../backend/services/gridStrategyBacktest'),rules=require('../backend/services/controlRules'),calendar=require('../publico/js/calendar-insights');
const pair={id:'TESTUSDT',base:'TEST',quote:'USDT',tick:'0.01',step:'0.001',minQty:'0.001',minCost:'5',maxQty:'1000000',minPrice:'0.01',maxPrice:'1000000',limit:true,ticker:{last:'100',high:'110',low:'90',change:-4,volume:'2000000'}};
const body={currency:'USDT',amount:100,grids:8,width:5,fee:.1};
test('Radar uses public market data, validates capital against current filters and does not mistake gains for compatibility',async()=>{
 const market={catalog:async()=>[pair,{...pair,id:'UNKNOWNUSDT',ticker:null},{...pair,id:'EXPENSIVEUSDT',minCost:'100'},{...pair,id:'NOUSDC',quote:'USDC'},{...pair,id:'BLOCKEDUSDT',limit:false}],ticker:async()=>({last:'5'})};
 const r=await radar.scan(body,market);
 assert.equal(r.rows.length,3);assert.equal(r.rows[0].fit,'eligible');assert.equal(r.rows[0].change,-4);assert.equal(r.rows[0].range24h,(110/90-1)*100);assert.equal(r.rows[0].volume,2000000);
 assert.equal(r.rows[0].quality.kind,'caution');assert.equal(r.rows[1].quality.kind,'unknown');assert.equal(r.rows[1].fit,'unknown');assert.equal(r.rows[1].price,null);assert.equal(r.rows[2].fit,'insufficient');assert.equal(r.capital,100);
 assert.equal((await radar.scan({...body,currency:'BRL',amount:500},market)).capital,100);
 await assert.rejects(()=>radar.scan({...body,grids:21},market),/grids/);
 await assert.rejects(()=>radar.scan({...body,currency:'BRL'},{...market,ticker:async()=>{throw Error();}}),/Cotação/);
 await assert.rejects(()=>radar.scan(body,{...market,catalog:async()=>[{...pair,ticker:null}]}),/indisponíveis/);
});
test('grid comparison uses one identical closed sample and capital, with unavailable variants explicitly reported',async()=>{
 const calls=[],market={market:async()=>({quote:'USDT',limit:true,minCost:'5'}),ticker:async()=>({last:'5'}),binanceHistory:async(id,interval,count)=>{calls.push([id,interval,count]);return Array.from({length:count},(_,i)=>{const p=100+Math.sin(i/5)*7;return {time:1700000100+i*300,open:p,high:p*1.01,low:p*.99,close:p};});}};
 const req={mode:'paper',symbol:'TESTUSDT',currency:'BRL',amount:500,period:'24h',rangeMode:'percent',down:5,up:5,grids:8,autoGrids:false,fee:.1,stop:0,target:0};
 const r=await bt.compare(req,market);assert.equal(calls.length,1);assert.equal(r.observations,289);assert.equal(r.brlRate,5);
 assert.ok(r.results.length>=3);for(const x of r.results.filter(x=>x.valid)){assert.equal(x.capital,100);assert.ok(Number.isFinite(x.pnl));assert.equal(x.lastTime,r.to);assert.ok(x.fees>=0);}
 const invalid=await bt.compare({...req,amount:100},market);assert.ok(invalid.results.some(v=>!v.valid));
 await assert.rejects(()=>bt.compare({...req,mode:'real'},market),/Somente simulação/);
 await assert.rejects(()=>bt.compare({...req,grids:100},market),/2 a 20/);
});
test('daily loss bound is opt-in, inclusive and blocks unknown results rather than fabricating zero',()=>{
 assert.equal(rules.validateRisk({paused:false,maxEntry:null,maxExposure:null,maxDailyLoss:'20'}).maxDailyLoss,20);
 assert.equal(rules.validateRisk({paused:false,maxEntry:null,maxExposure:null,maxDailyLoss:''}).maxDailyLoss,null);
 assert.throws(()=>rules.validateRisk({paused:false,maxEntry:null,maxExposure:null,maxDailyLoss:-10}));
 assert.equal(rules.dailyRiskReason(null,null),null);
 assert.equal(rules.dailyRiskReason(20,{unknown:0,result:-19.99}),null);
 assert.match(rules.dailyRiskReason(20,{unknown:0,result:-20}),/atingido/);
 assert.match(rules.dailyRiskReason(20,{unknown:1,result:50}),/não confirmado/);
 assert.match(rules.dailyRiskReason(20,{unknown:0,result:null}),/não confirmado/);
});
const dbPath=require.resolve('../backend/services/db'),db={query:async()=>({rows:[]})};
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:db};
const risk=require('../backend/services/accountRisk');
test('daily protection is scoped to the account and Brazilian day, never queries other sources or changes existing orders',async()=>{
 const calls=[];let limit='20',unknown=0,result='-20',fail=false,paused=false;
 const q={query:async(sql,args)=>{
  calls.push({sql,args});
  if(sql.includes('FROM cp_account_risk'))return {rows:[{paused,max_daily_loss:limit}]};
  if(sql.includes('COUNT(*)::int AS closed')){if(fail)throw Error('offline');return {rows:[{closed:1,unknown,result}]};}
  throw Error('Unexpected query');
 }};
 assert.match(await risk.check(12,'binance','3',10,{q}),/atingido/);assert.match(calls[1].sql,/America\/Sao_Paulo/);assert.deepEqual(calls[1].args,[12,'3']);
 result='-10';assert.equal(await risk.check(12,'binance','3',10,{q,gridCapital:100}),null);
 unknown=1;assert.match(await risk.check(12,'external','3',10,{q}),/não confirmado/);assert.match(calls.at(-1).sql,/o.mode='live'/);assert.match(calls.at(-1).sql,/external_robot_positions/);
 unknown=0;fail=true;assert.match(await risk.check(12,'binance','3',10,{q}),/indisponível/);
 limit=null;const before=calls.length;assert.equal(await risk.check(12,'binance','3',10,{q}),null);assert.equal(calls.length,before+1);
 paused=true;assert.match(await risk.check(12,'binance','3',10,{q}),/pausadas/);
 assert.ok(calls.every(c=>!(/UPDATE|INSERT|DELETE/.test(c.sql))));
});
test('calendar honors missing results, distinguishes days not operations and exports non-fabricated daily data',()=>{
 const daily=[{day:'2026-12-01',closed:3,known:3,feeUnknown:0,estimatedNet:4,estimatedReturn:5,estimatedFee:.2},{day:'2026-12-02',closed:2,known:2,feeUnknown:0,estimatedNet:-2,estimatedReturn:-1.5,estimatedFee:.1},{day:'2026-12-03',closed:3,known:2,feeUnknown:1,estimatedNet:99},{day:'2026-12-04',closed:1,known:1,feeUnknown:0,estimatedNet:0}];
 const h=calendar.highlights(daily);assert.equal(h.positive,1);assert.equal(h.negative,1);assert.equal(h.flat,1);assert.equal(h.partial,1);assert.equal(h.best.day,daily[0].day);assert.equal(h.worst.day,daily[1].day);
 const csv=calendar.csv({scope:'binance',daily,brlRate:5});assert.ok(csv.startsWith('\uFEFF'));assert.match(csv,/"2026-12-01";"binance";"3";"3";"4";"20"/);assert.match(csv,/"2026-12-03";"binance";"3";"2";"";"";"";"";"5";"Incompleto"/);assert.ok(!csv.includes('"99"'));
});
test('new screens use authenticated read-only endpoints, limits require user save and radar opens virtual simulator',()=>{
 const read=p=>fs.readFileSync(p,'utf8'),routes=read('backend/routes/controlCenter.js'),html=read('publico/index.html'),js=read('publico/js/grid-radar.js'),btjs=read('publico/js/grid-strategy-simulator.js');
 assert.match(routes,/router.use\(auth\)/);assert.match(routes,/router.post\('\/grid-radar'/);assert.match(routes,/router.post\('\/grid-compare'/);assert.match(routes,/router.get\('\/risk\/:kind\/:id\/daily'/);
 assert.match(html,/id="cpGridRadar" data-cp-pages="radar"/);assert.match(html,/id="cpRiskDailyLoss"/);assert.match(html,/id="cpCalCsv"/);
 assert.match(js,/pagina=testes&/);assert.doesNotMatch(js,/\/start|\/orders|\/real-access/);assert.match(btjs,/request\('\/grid-compare',v\)/);
});
test('Radar screen renders compatible cards, switches filters, and passes parameters only to test page',async()=>{
 const vm=require('node:vm'),html=fs.readFileSync('publico/index.html','utf8'),src=fs.readFileSync('publico/js/grid-radar.js','utf8'),els=new Map();
 function node(tag='div'){return {tag,children:[],value:'',checked:false,hidden:false,disabled:false,classList:{toggle(){}},append(...x){this.children.push(...x);},replaceChildren(...x){this.children=x;},addEventListener(k,v){this[k]=v;},checkValidity(){return true;}};}
 for(const [,id] of html.matchAll(/id="([^"]+)"/g))els.set(id,node());
 const get=id=>els.get(id);for(const [k,v] of Object.entries({cpRadarAmount:500,cpRadarCurrency:'BRL',cpRadarCount:8,cpRadarWidth:5,cpRadarFee:.1,cpRadarSort:'volume'}))get(k).value=String(v);
 get('cpRadarOnly').checked=true;
 const fixture=await radar.scan({...body,currency:'BRL',amount:500},{catalog:async()=>[pair,{...pair,id:'OTHERUSDT',base:'OTHER',minCost:'100',ticker:{last:'100',high:'103',low:'97',change:-1,volume:'2000000'}}],ticker:async()=>({last:'5'})});
 let url,payload;
 vm.runInNewContext(src,{window:{cpDashboardPage:'radar'},document:{createElement:node,getElementById:get},localStorage:{getItem:()=> 'test'},URLSearchParams,fetch:async(u,o)=>{url=u;payload=JSON.parse(o.body);return {ok:true,json:async()=>({success:true,...fixture})};}});
 await get('cpRadarForm').submit({preventDefault(){}});
 assert.equal(url,'/api/panel/controls/grid-radar');assert.equal(payload.amount,500);assert.equal(get('cpRadarResults').hidden,false);
 const cards=get('cpRadarCards');assert.equal(cards.children.length,1);
 const a=cards.children[0].children.find(x=>x.tag==='a');assert.match(a.href,/pagina=testes&grid=TESTUSDT&amount=500/);
 get('cpRadarOnly').checked=false;get('cpRadarOnly').change();assert.equal(cards.children.length,2);
 get('cpRadarOnlyGrid').checked=true;get('cpRadarOnlyGrid').change();assert.equal(cards.children.length,1);
 assert.match(cards.children[0].children.find(x=>x.tag==='a').href,/grid=OTHERUSDT/);
 get('cpRadarAmount').value='30';get('cpRadarForm').input();assert.equal(get('cpRadarResults').hidden,true);
});
