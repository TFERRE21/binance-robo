'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'publico/js/spot-market.js'),'utf8');
const page=fs.readFileSync(path.join(root,'publico/mercado.html'),'utf8');
const constants=source.slice(source.indexOf('  const PAGE='),source.indexOf('  state.assets=new Map()'));
const logic=source.slice(source.indexOf('  function lowLevel('),source.indexOf('  async function loadRadar('));
function setup(){
 const nodes=new Map(),calls=[];
 function el(tag,cls='',text=''){return {tag,cls,textContent:String(text),children:[],append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},addEventListener(){}};}
 function $(id){if(!nodes.has(id))nodes.set(id,el('div'));return nodes.get(id);}
 const now=Date.now(),state={assetStatus:'ok',assets:new Map(),assetUpdatedAt:now,lowCatalogAt:now,lowCatalogError:false,catalogEpoch:1,exchange:'binance',lowPage:0,lowPeriod:'all',pairs:[],pair:null,lowWindows:new Map(),lowSignals:new Map()};
 const box={state,$,el,renderLow24h:()=>{},renderOpportunityPicker:()=>{},show:(id,text)=>$(id).textContent=String(text),meta:p=>state.assets.get(p.base)||{},fmt:String,compact:String,pct:v=>v.toFixed(2)+'%',brlNode:()=>el('small','','BRL'),time:()=> '12:34:56',qs:o=>new URLSearchParams(o).toString(),api:async(url)=>{calls.push(url);return {rows:[]};}};
 vm.createContext(box);
 vm.runInContext(constants+logic+'\nthis.apiFns={topNearLowPairs,nearLowRows,renderNearLows,loadLowWindows,loadNearLowSignals};',box);
 function add(base,rank,{quote='USDT',cap=1e9,name=base,last=100.5,low=100,id=base+quote}={}){
  const p={base,quote,id,ticker:{last,low,volume:1e6}};
  state.pairs.push(p);state.assets.set(base,{rank,marketCap:cap,name});return p;
 }
 function ids(rows){return Array.from(rows,x=>x.id);}
 return {state,add,nodes,calls,ids,...box.apiFns,$};
}
test('global Top 30 does not backfill excluded assets with rank 31 or lower',()=>{
 const x=setup();
 x.add('BTC',1);x.add('ETH',2);x.add('USDT',3,{quote:'USDC'});x.add('USDC',4);x.add('BNB',5);x.add('HYPE',9,{quote:'USDC'});
 x.add('ZEC',10);x.add('SUSDE',22);x.add('WBTC',24);x.add('AVAX',30);
 for(const [symbol,rank] of [['HBAR',38],['JST',58],['ALGO',62],['WLD',66],['OTHER',31]])x.add(symbol,rank,{cap:1e12});
 assert.deepEqual(x.ids(x.topNearLowPairs(x.state.pairs)),['BTCUSDT','ETHUSDT','BNBUSDT','ZECUSDT','AVAXUSDT']);
});
test('missing, invalid or unverified ranks are excluded even with high capitalization',()=>{
 const x=setup();
 x.add('BTC',1);x.add('ABSENT',null);x.add('ZERO',0);x.add('FRACTION',2.5);x.add('TEXT','7');x.add('MISSINGCAP',8,{cap:null});x.add('NEGATIVE',-2);x.add('DUPLICATE',1,{cap:1});
 x.add('WRAP',6,{name:'Wrapped Ether'});x.add('NEWPEG',7,{name:'Example Stablecoin'});x.add('EURNEW',12);
 assert.deepEqual(x.ids(x.topNearLowPairs(x.state.pairs)),['BTCUSDT']);
 for(const status of ['loading','unavailable']){x.state.assetStatus=status;assert.equal(x.topNearLowPairs(x.state.pairs).length,0);}
});
test('minima rows preserve closest-first sorting, threshold and window selection',()=>{
 const x=setup(),now=Date.now();
 x.add('BTC',1,{last:101});x.add('ETH',2,{last:100.2});x.add('SOL',7,{last:105});x.add('OTHER',31,{last:100});
 x.state.lowWindows.set('SOLUSDT',{levels:{48:{low:104.7,updatedAt:now,source:'minute'}}});
 assert.deepEqual(Array.from(x.nearLowRows(x.state.pairs),r=>r.p.id),['ETHUSDT','SOLUSDT','BTCUSDT']);
 x.state.lowPeriod='48';assert.deepEqual(Array.from(x.nearLowRows(x.state.pairs),r=>r.p.id),['SOLUSDT']);
});
test('card labels, coverage, rank freshness and reaction highlighting reflect the strict selection',()=>{
 const x=setup();
 x.add('TRX',9);x.add('WLD',66,{last:100});x.add('BTC',1,{last:105});
 x.state.lowSignals.set('TRXUSDT',{metric:{expiresAt:Date.now()+60000,rsi:42,trend:'Lateral',reaction:true,favorable:false}});
 x.state.assetStatus='stale';x.renderNearLows();
 const status=x.$('smNearLowStatus').textContent;
 assert.match(status,/1 próximas das mínimas · 2\/30 elegíveis no ranking global/);
 assert.match(status,/CoinGecko:.*ranking anterior/);
 assert.match(status,/24h: 2\/2/);
 const cards=x.$('smNearLowRows').children;assert.equal(cards.length,1);
 assert.equal(cards[0].children[0].children[0].textContent,'#9 · TRX/USDT');
 const signal=cards[0].children[1].children.at(-1);assert.match(signal.textContent,/Reação de alta/);assert.match(signal.cls,/sm-green/);
});
test('zero matches or unavailable ranking never present false coverage or lower-ranked cards',()=>{
 const x=setup();x.add('WLD',66);
 x.renderNearLows();assert.match(x.$('smNearLowStatus').textContent,/0\/30 elegíveis/);assert.equal(x.$('smNearLowCount').textContent,'0');
 assert.match(x.$('smNearLowRows').children[0].textContent,/Não usamos moedas abaixo/);
 x.state.assetStatus='unavailable';x.renderNearLows();assert.match(x.$('smNearLowStatus').textContent,/indisponível/);assert.equal(x.$('smNearLowCount').textContent,'—');
});
test('historical minima and signal requests scan eligible pairs only; selected chart remains independently supported',async()=>{
 const x=setup();x.add('BTC',1);x.add('JST',58);x.add('USDC',4);x.state.pair=x.add('ALGO',62);
 await x.loadLowWindows(true);
 assert.match(x.calls[0],/symbols=BTCUSDT%2CALGOUSDT/);
 assert.ok(!x.calls[0].includes('JST')&&!x.calls[0].includes('USDCUSDT'));
 assert.ok(x.calls.some(q=>q.startsWith('/low-signals?')&&q.includes('symbols=BTCUSDT')&&!q.includes('ALGO')));
});
test('visible title and criteria clearly explain no backfill',()=>{
 assert.match(page,/Top 30 mundial · próximas das mínimas/);
 assert.match(page,/posições 1 a 30 do ranking global/);
 assert.match(page,/não são preenchidas com ativos de posição 31/);
 assert.match(page,/spot-market\.js\?v=[^"]+/);
});

test('near-low cards keep individual window rows even at the same exact minimum',()=>{
 const x=setup();
 x.add('TRX',9,{last:100.5,low:100});
 const record={low:'100',updatedAt:Date.now(),source:'rolling'};
 x.state.lowWindows.set('TRXUSDT',{levels:{48:record,72:record,168:record}});
 x.renderNearLows();
 const rows=x.$('smNearLowRows').children[0].children[1].children.filter(n=>n.cls==='sm-low-price-row');
 assert.deepEqual(rows.map(n=>n.children[0].textContent.split(' · ')[0]),['Mínima 24h','Mínima 48h','Mínima 72h','Mínima 7 dias']);
 assert.ok(rows.every(n=>n.children[1].textContent==='100 USDT'));
});
