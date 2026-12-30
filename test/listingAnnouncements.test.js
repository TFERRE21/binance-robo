'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {kind,officialTime,parse,fromList,fromHtml,splitLatest,articleText,createCalendar}=require('../backend/services/listingAnnouncements');
const now=Date.UTC(2030,0,1,12),code='a'.repeat(32),old='b'.repeat(32),other='c'.repeat(32);
const newTitle='Binance Will List ExampleCoin (EXMP) with Seed Tag Applied';
const item={code,title:newTitle,publishedAt:now-3600000};
const body='Binance will list ExampleCoin (EXMP) and open trading for the following spot trading pairs at 2030-01-02 10:00 (UTC). New Spot Trading Pairs: EXMP/USDT, EXMP/USDC. Withdrawals will open at 2030-01-03 10:00 (UTC).';
const expected=Date.UTC(2030,0,2,10);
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
 const c=createCalendar({fetcher:f,now:()=>clock});
 const [a,b]=await Promise.all([c.get(),c.get()]);assert.deepEqual(a,b);assert.equal(count,3);assert.equal(a.status,'ok');assert.deepEqual(a.upcoming.map(x=>x.symbol),['AHD','EXMP']);
 await c.get();assert.equal(count,3);
 clock+=6*60000;fail=true;const stale=await c.get();assert.equal(stale.status,'stale');assert.equal(stale.updatedAt,now);assert.equal(stale.upcoming.length,2);
 const unavailable=await createCalendar({fetcher:f,now:()=>clock}).get();assert.equal(unavailable.status,'unavailable');assert.deepEqual(unavailable.upcoming,[]);
});
test('partial source failure never invents a trading time',async()=>{
 const c=createCalendar({now:()=>now,fetcher:async url=>url.includes('list/query')?{ok:true,text:async()=>JSON.stringify({data:{catalogs:[{catalogId:48,articles:[{code,title:newTitle,releaseDate:now}]}]}})}:{ok:false,status:429}});
 const d=await c.get();assert.equal(d.status,'partial');assert.equal(d.upcoming[0].status,'unconfirmed');assert.equal(d.upcoming[0].scheduledAt,null);
});
test('calendar is private, separate from orders, linked from responsive UI in Brasília time',()=>{
 const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
 assert.match(read('backend/routes/listingLab.js'),/router\.use\(auth,[\s\S]*owner\.owner[\s\S]*router\.get\('\/upcoming'/);
 assert.match(read('publico/admin-listagens.html'),/id="upcoming"[\s\S]*Próximas listagens Spot/);
 assert.match(read('publico/js/admin-listagens.js'),/America\/Sao_Paulo/);
 assert.match(read('publico/js/admin-listagens.js'),/api\('\/upcoming'\)/);
});
