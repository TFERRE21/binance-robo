'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const G=require('../publico/js/grid-pairs');
const p=(base,change,volume)=>({base,symbol:base+'USDT',change,volume});
const rows=[p('PEPE',-3,99),p('XYZ',null,9),p('SOL',8,8),p('ETH',-1,7),p('BTC',1,6),p('AAA',0,5)];
const assets=new Map([['BTC',{name:'Bitcoin',marketCap:900,rank:1}],['ETH',{name:'Ethereum',marketCap:500,rank:2}],['SOL',{name:'Solana',marketCap:200,rank:6}],['PEPE',{name:'Pepe',marketCap:null,rank:15}]]);
const sorted=(sort,recent=true)=>[...rows].sort((a,b)=>G.compare(a,b,assets,sort,recent)).map(x=>x.base);
test('default is real market capitalization, not alphabetical, price or trading volume; unranked use volume',()=>{
 assert.deepEqual(sorted('cap'),['BTC','ETH','SOL','PEPE','XYZ','AAA']);
 assert.deepEqual(sorted('cap',false),['BTC','ETH','SOL','AAA','PEPE','XYZ']);
 assert.equal(rows[0].base,'PEPE');
 assert.match(G.optionLabel(rows[4],assets),/^#1 BTC\/USDT · ▲ \+1,00%$/);
 assert.match(G.optionLabel(rows[0],assets),/^PEPE\/USDT · ▼ −3,00%$/);
 assert.match(G.capLabel(rows[0],assets),/não disponível/);
});
test('sorting gainers and losers preserves valid zero, omits unknown and stale variation',()=>{
 assert.deepEqual(sorted('up'),['SOL','BTC','AAA','ETH','PEPE','XYZ']);
 assert.deepEqual(sorted('down'),['PEPE','ETH','AAA','BTC','SOL','XYZ']);
 assert.deepEqual(sorted('up',false),['AAA','BTC','ETH','PEPE','SOL','XYZ']);
 assert.deepEqual(G.trend(p('A',null)),{kind:'unknown',text:'—',label:'Variação 24h indisponível'});
 assert.equal(G.trend(p('A',0)).kind,'flat');
 assert.equal(G.trend(p('A',-.00001)).text,'▼ −<0,01%');
 assert.equal(G.trend(p('A',2),false).kind,'unknown');
 assert.ok(G.matches(rows[3],'Ethereum',assets));
 assert.ok(G.matches(rows[4],'btc / usdt',assets));
 assert.equal(G.matches(rows[2],'bitcoin',assets),false);
});
test('capitalization metadata expires and partial and stale data are labeled',()=>{
 const now=Date.now(),d={status:'partial',updatedAt:now-60,assets:[{symbol:'BTC',marketCap:1,rank:1}]};
 assert.equal(G.assetsFrom(d,now).size,1);
 assert.match(G.status(d,G.assetsFrom(d,now),now),/CoinGecko/);
 const stale={...d,status:'stale',updatedAt:now-3600000};
 assert.match(G.status(stale,G.assetsFrom(stale,now),now),/dados anteriores/);
 const expired={...d,updatedAt:now-86400001};assert.equal(G.assetsFrom(expired,now).size,0);
 assert.match(G.status(expired,G.assetsFrom(expired,now),now),/indisponível.*volume 24h/);
 assert.equal(G.assetsFrom({...d,status:'unavailable'},now).size,0);
});
test('both screens load market ranking helper, offer the same sorting and use existing authorized read endpoint',()=>{
 const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 for(const [file,id] of [['grid-spot','gsPairSort'],['admin-pepe','labPairSort']]){
  const html=read('publico/'+file+'.html'),js=read('publico/js/'+file+'.js');
  assert.ok(html.indexOf('/js/grid-pairs.js')<html.indexOf('/js/'+file+'.js'));
  assert.match(html,new RegExp('id="'+id+'"'));
  assert.match(js,/GridPairs\.compare/);assert.match(js,/GridPairs\.screen/);assert.match(html,/Mostrar só os favoráveis ao Grid/);
  assert.match(js,/\/api\/panel\/spot-market\/assets\?exchange=binance/);
  assert.match(js,/loadPairs\(\);\},60000/);
 }
 assert.match(read('backend/services/gridSpotStore.js'),/volume:p\.ticker\?\.volume\?\?null/);
});
const qualityPair={base:'TEST',symbol:'TESTUSDT',price:100,high:103,low:97,change:-1,volume:2000000,limit:true};
const config={rangeMode:'percent',down:5,up:5,grids:8,fee:.1};
test('grid triage distinguishes bounded amplitude from price gains and does not claim cycles',()=>{
 const q=G.screen(qualityPair,config);
 assert.equal(q.kind,'favorable','a modest negative change can meet the neutral grid screen');
 assert.ok(Math.abs(q.range-(103/97-1)*100)<1e-9);assert.ok(q.covered>2);assert.ok(q.net>0);assert.ok(q.drift<.45);
 assert.match(G.qualityMetrics(q),/Amplitude 24h.*espaçamentos cobertos.*margem teórica/);
 assert.equal(G.screen({...qualityPair,price:104.9,high:105,low:99,change:5.5},config).kind,'unfavorable');
 assert.equal(G.screen({...qualityPair,high:100.2,low:99.9,change:0},config).kind,'unfavorable','small amplitude not suitable for the configured spacing');
 assert.equal(G.screen({...qualityPair,high:110,low:90},config).kind,'caution','broad movement exceeds the configured range');
 assert.equal(G.screen({...qualityPair,volume:249999},config).kind,'unfavorable');
 assert.equal(G.screen({...qualityPair,volume:999999},config).kind,'caution');
 assert.equal(G.screen(qualityPair,{...config,down:50,up:50,grids:2}).kind,'unfavorable','same market can be unsuitable with overly wide spacing');
 assert.equal(G.screen(qualityPair,{...config,down:1,up:1,grids:100,fee:.1}).kind,'unfavorable','two fees exceed theoretical spacing');
 assert.equal(G.screen(qualityPair,{...config,rangeMode:'price',rangeLow:102,rangeHigh:110}).kind,'unfavorable');
 assert.equal(G.screen(qualityPair,{...config,rangeMode:'price',rangeLow:95,rangeHigh:105},true,false).kind,'unknown','absolute ranges apply only to selected asset');
});
test('grid triage does not classify stale, inconsistent or missing data or forbidden limit orders as favorable',()=>{
 for(const x of [{high:null},{low:105},{price:null},{change:null},{change:90},{volume:null},{volume:-1},{limit:undefined}])assert.equal(G.screen({...qualityPair,...x},config).kind,'unknown');
 assert.equal(G.screen(qualityPair,config,false).kind,'unknown');
 assert.equal(G.screen({...qualityPair,limit:false},config).kind,'unfavorable');
 assert.equal(G.screen(qualityPair,{...config,grids:0}).kind,'unknown');
 assert.equal(G.screen(qualityPair,{...config,fee:NaN}).kind,'unknown');
 assert.deepEqual(['unknown','unfavorable','favorable','caution'].map(kind=>({kind})).sort(G.qualityCompare).map(x=>x.kind),['favorable','caution','unfavorable','unknown']);
});
