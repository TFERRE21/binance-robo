'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {kind,officialTime,parse,fromList,fromHtml,splitLatest,articleText,createCalendar}=require('../backend/services/listingAnnouncements');
const now=Date.UTC(2030,0,1,12),code='a'.repeat(32),old='b'.repeat(32),other='c'.repeat(32);
const newTitle='Binance Will List ExampleCoin (EXMP) with Seed Tag Applied';
const item={code,title:newTitle,publishedAt:now-3600000};
const body='Binance will list ExampleCoin (EXMP) and open trading for the following spot trading pairs at 2030-01-02 10:00 (UTC). New Spot Trading Pairs: EXMP/USDT, EXMP/USDC. Withdrawals will open at 2030-01-03 10:00 (UTC).';
const expected=Date.UTC(2030,0,2,10);
const emptyMarket={catalog:async()=>[],firstBinanceCandle:async()=>{throw Error('No candle');}};
test('new token calendar uses trading time, not publication, withdrawal or announcement time',()=>{
 const [x]=parse(item,body,now);
 assert.equal(x.scheduledAt,expected);assert.equal(x.status,'scheduled');assert.equal(x.symbol,'EXMP');assert.deepEqual(x.pairs,['EXMP/USDT','EXMP/USDC']);assert.equal(x.publishedAt,item.publishedAt);
 assert.equal(officialTime('Published on 2030-01-01 01:00 (UTC). Withdrawals will open at 2030-01-03 10:00 (UTC).'),null);
 assert.equal(officialTime('Open trading at 2030-02-30 10:00 (UTC).'),null);
 assert.equal(officialTime('Open trading for the following spot pairs at 2030-01-02 18:00 (UTC+8).'),expected);
 assert.equal(officialTime('Open trading at 2030-01-02 10:00.'),null);
 assert.equal(officialTime('The new trading start time for ExampleCoin (EXMP) will be 2030-01-02 10:00 (UTC).'),expected);
});
test('keeps postponed or cancelled as latest state; never resurrects an old date',()=>{
 const original=parse({...item,code:old},body,now)[0];
 const postponed=parse({...item,title:'ExampleCoin (EXMP) Listing Will Be Postponed'},body,now)[0];
 assert.equal(postponed.status,'postponed');assert.equal(postponed.scheduledAt,null);
 assert.deepEqual(splitLatest([postponed,original],now).upcoming,[postponed]);
 const resumed=parse({...item,title:'Binance Will Resume Listing of ExampleCoin (EXMP)'},'The new trading start time for ExampleCoin (EXMP) will be 2030-01-02 10:00 (UTC). New Spot Trading Pairs: EXMP/USDT.',now)[0];
 assert.equal(splitLatest([resumed,postponed,original],now).upcoming[0].status,'scheduled');
 const canceled=parse({...item,title:'Binance Will Cancel Listing of ExampleCoin (EXMP)'},body,now)[0];
 assert.equal(canceled.status,'cancelled');assert.equal(canceled.scheduledAt,null);
 assert.equal(splitLatest([original],expected+1000).recent[0].symbol,'EXMP');
});
test('filters Futures, Alpha, existing trading pairs and non-listing announcements',()=>{
 for(const title of ['Binance Futures Will List ExampleCoin (EXMP)','Binance Alpha Will List ExampleCoin (EXMP)','Binance Adds New EXMP Spot Trading Pairs','Binance Will Add EXMP on Earn, Buy Crypto, Convert, VIP Loan, Margin & Futures','Binance Will Delist ExampleCoin (EXMP)'])assert.equal(kind(title),null,title);
 assert.equal(kind(newTitle),'new');
 assert.equal(parse({...item,title:'Binance Will List RWUSD and Introduce RWUSD Zero Trading Fee Promotion'},'Binance will list RWUSD and open trading at 2030-01-02 10:00 (UTC). RWUSD/USDT.',now)[0].symbol,'RWUSD');
 const [unknown]=parse(item,'No confirmed trading date has been set.',now);assert.equal(unknown.status,'unconfirmed');assert.equal(unknown.scheduledAt,null);
});
test('CMS and public HTML fallback accept validated announcement links; rich text is parsed as text',()=>{
 assert.deepEqual(fromList({data:{catalogs:[{catalogId:48,articles:[{code,title:newTitle,releaseDate:now}]}]}}),[{code,title:newTitle,publishedAt:now}]);
 assert.deepEqual(fromHtml('<a href="/en/support/announcement/detail/'+code+'">'+newTitle+'</a>'),[{code,title:newTitle,publishedAt:null}]);
 assert.throws(()=>fromHtml('<a href="https://evil.com/en/support/announcement/detail/'+code+'">'+newTitle+'</a>'));
 assert.match(articleText(JSON.stringify({children:[{text:'Open trading at '},{text:'2030-01-02 10:00 (UTC)'}]})),/2030-01-02 10:00/);
});
test('calendar caches, deduplicates concurrent refresh, distinguishes stale and unavailable; sorts future by time',async()=>{
 let clock=now,count=0,fail=false;
 const f=async url=>{
  count++;if(fail)return {ok:false,status:429};
  if(url.includes('list/query'))return {ok:true,text:async()=>JSON.stringify({data:{catalogs:[{catalogId:48,articles:[{code,title:newTitle,releaseDate:now},{code:other,title:'Binance Will List Ahead (AHD) with Seed Tag Applied',releaseDate:now-1}]}]}})};
  const b=url.includes(other)?'Binance will list Ahead (AHD) and open trading for spot pairs at 2030-01-01 15:00 (UTC). AHD/USDT.':body;
  return {ok:true,text:async()=>JSON.stringify({data:{body:b}})};
 };
 const c=createCalendar({fetcher:f,now:()=>clock,market:emptyMarket});
 const [a,b]=await Promise.all([c.get(),c.get()]);assert.deepEqual(a,b);assert.equal(count,3);assert.equal(a.status,'ok');assert.deepEqual(a.upcoming.map(x=>x.symbol),['AHD','EXMP']);
 await c.get();assert.equal(count,3);
 clock+=6*60000;fail=true;const stale=await c.get();assert.equal(stale.status,'stale');assert.equal(stale.updatedAt,now);assert.equal(stale.upcoming.length,2);
 const unavailable=await createCalendar({fetcher:f,now:()=>clock,market:emptyMarket}).get();assert.equal(unavailable.status,'unavailable');assert.deepEqual(unavailable.upcoming,[]);
});
test('partial source failure never invents a trading time',async()=>{
 const c=createCalendar({now:()=>now,market:emptyMarket,fetcher:async url=>url.includes('list/query')?{ok:true,text:async()=>JSON.stringify({data:{catalogs:[{catalogId:48,articles:[{code,title:newTitle,releaseDate:now}]}]}})}:{ok:false,status:429}});
 const d=await c.get();assert.equal(d.status,'partial');assert.equal(d.upcoming[0].status,'unconfirmed');assert.equal(d.upcoming[0].scheduledAt,null);
});
test('active Spot pairs override missing or elapsed announcement time, even if over seven days old',async()=>{
 const first=now-29*86400000;
 const catalog=[{id:'MONUSDT',base:'MON',quote:'USDT',ticker:{last:'0.009379',change:1.5}},{id:'MONUSDC',base:'MON',quote:'USDC',ticker:{last:'0.0094'}},{id:'PREDICTUSDT',base:'PREDICT',quote:'USDT',ticker:{last:'0.70',change:-6.59}},{id:'USDTBRL',base:'USDT',quote:'BRL',ticker:{last:'5.72'}},{id:'XMONUSDT',base:'XMON',quote:'USDT'}];
 const ann=[{code,title:'Binance Will List Monad (MON)',releaseDate:now-29*86400000},{code:other,title:'Binance Will List Predict (PREDICT)',releaseDate:now-3600000},{code:old,title:'Binance Will List ExampleCoin (EXMP)',releaseDate:now}];
 const fetcher=async url=>url.includes('list/query')?{ok:true,text:async()=>JSON.stringify({data:{articles:ann}})}:{ok:true,text:async()=>JSON.stringify({data:{body:'No verified date or trading pairs have been set.'}})};
 const seen=[];
 const c=createCalendar({fetcher,now:()=>now,market:{catalog:async()=>catalog,firstBinanceCandle:async id=>{seen.push(id);if(id==='MONUSDT')return first;throw Error('unavailable');}}});
 const d=await c.get();
 assert.equal(d.marketStatus,'ok');assert.equal(d.marketUpdatedAt,now);assert.deepEqual(d.upcoming.map(x=>x.symbol),['EXMP']);
 assert.equal(d.recent.length,2);
 const mon=d.recent.find(x=>x.symbol==='MON'),predict=d.recent.find(x=>x.symbol==='PREDICT');
 assert.equal(mon.status,'listed');assert.equal(mon.listedAt,first);assert.equal(mon.listedAtSource,'first_candle');assert.equal(mon.marketPair,'MON/USDT');assert.deepEqual(mon.tradingPairs,['MON/USDT','MON/USDC']);assert.equal(mon.change24h,1.5);assert.ok(Math.abs(mon.priceBrl-0.009379*5.72)<1e-12);
 assert.equal(predict.status,'listed');assert.equal(predict.listedAt,null);assert.equal(predict.change24h,-6.59);
 assert.deepEqual(seen.sort(),['MONUSDT','PREDICTUSDT']);
});
test('market failure does not resurrect confirmed listings; halted pairs remain historical',async()=>{
 let clock=now,mode='active',cmsFail=false;
 const publicMarket={catalog:async()=>{if(mode==='fail')throw Error('unavailable');return mode==='active'?[{id:'EXMPUSDT',base:'EXMP',quote:'USDT',ticker:{last:'1'}}]:[];},firstBinanceCandle:async()=>now-60000};
 const fetcher=async url=>cmsFail?{ok:false,status:429}:url.includes('list/query')?{ok:true,text:async()=>JSON.stringify({data:{articles:[{code,title:newTitle,releaseDate:now}]}})}:{ok:true,text:async()=>JSON.stringify({data:{body:'No verified date or trading pairs have been set.'}})};
 const c=createCalendar({fetcher,now:()=>clock,market:publicMarket});
 const initial=await c.get();assert.equal(initial.recent[0].status,'listed');
 clock+=6*60000;mode='fail';const stale=await c.get();assert.equal(stale.marketStatus,'stale');assert.equal(stale.marketUpdatedAt,now);assert.equal(stale.recent[0].marketStatus,'stale');assert.equal(stale.recent[0].status,'listed');assert.equal(stale.upcoming.length,0);
 clock+=2*60000;mode='halt';const halted=await c.get();assert.equal(halted.recent[0].status,'inactive');assert.equal(halted.recent[0].price,undefined);assert.equal(halted.upcoming.length,0);
 clock+=6*60000;mode='active';cmsFail=true;const resumed=await c.get();assert.equal(resumed.status,'stale');assert.equal(resumed.marketStatus,'ok');assert.equal(resumed.recent[0].status,'listed');assert.equal(resumed.marketUpdatedAt,clock);
});
test('scheduled announcement is reclassified when Spot opens even during an announcement outage',async()=>{
 let clock=now,open=false,fail=false;
 const c=createCalendar({now:()=>clock,market:{catalog:async()=>open?[{id:'EXMPUSDT',base:'EXMP',quote:'USDT'}]:[],firstBinanceCandle:async()=>{throw Error('unavailable');}},fetcher:async url=>fail?{ok:false,status:429}:url.includes('list/query')?{ok:true,text:async()=>JSON.stringify({data:{articles:[{code,title:newTitle,releaseDate:now}]}})}:{ok:true,text:async()=>JSON.stringify({data:{body}})}});
 assert.equal((await c.get()).upcoming[0].status,'scheduled');
 clock=expected+60000;open=true;fail=true;
 const d=await c.get();assert.equal(d.status,'stale');assert.equal(d.marketStatus,'ok');assert.deepEqual(d.upcoming,[]);assert.equal(d.recent[0].status,'listed');assert.equal(d.recent[0].listedAt,expected);assert.equal(d.recent[0].listedAtSource,'announced');
});
test('calendar is private, separate from orders, linked from responsive UI in Brasília time',()=>{
 const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
 assert.match(read('backend/routes/listingLab.js'),/router\.use\(auth,[\s\S]*owner\.owner[\s\S]*router\.get\('\/upcoming'/);
 assert.match(read('publico/admin-listagens.html'),/id="upcoming"[\s\S]*Próximas listagens Spot/);
 assert.match(read('publico/js/admin-listagens.js'),/America\/Sao_Paulo/);
 assert.match(read('publico/js/admin-listagens.js'),/api\('\/upcoming'\)/);
});
