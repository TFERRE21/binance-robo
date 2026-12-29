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
  assert.match(js,/GridPairs\.compare/);
  assert.match(js,/\/api\/panel\/spot-market\/assets\?exchange=binance/);
  assert.match(js,/loadPairs\(\);\},60000/);
 }
 assert.match(read('backend/services/gridSpotStore.js'),/volume:p\.ticker\?\.volume\?\?null/);
});
