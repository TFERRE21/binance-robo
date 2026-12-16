const {test}=require('node:test');
const assert=require('node:assert/strict');
const {assetRate,calculateBalances,buildSummary,formatNotificationSummary}=require('../backend/services/notificationSummary');
const mockClient=(balances,prices)=>({accountInfo:async()=>({balances}),prices:async()=>prices,dailyStats:async()=>({priceChangePercent:'1.5'})});
const now=Date.parse('2026-12-16T11:00:00Z');
test('prices all supported currencies, free/locked, inverse and bridge pairs, and LD assets',()=>{
 const prices={BTCUSDT:90000,ETHBTC:.03,USDTBRL:5,BNBUSDT:600};
 assert.equal(assetRate(prices,'BRL'),.2);
 assert.equal(assetRate(prices,'ETH'),2700);
 assert.equal(assetRate(prices,'LDBNB'),600);
 const d=calculateBalances([{asset:'BRL',free:'50',locked:'0'},{asset:'ETH',free:'1',locked:'0.5'},{asset:'USDT',free:'20',locked:'10'}],prices);
 assert.equal(d.totalUsdt,4090);assert.equal(d.freeEquivalent,2730);assert.equal(d.freeUsdt,20);assert.equal(d.complete,true);
});
test('missing BRL conversion does not drop balance; price failure does not fabricate zeros',async()=>{
 const a=await buildSummary({accounts:[{id:1,name:'Conta'}],robots:[],operations:[],makeClient:async()=>mockClient([{asset:'USDT',free:'45',locked:'5'}],{}),now});
 assert.equal(a.totalUsdt,50);assert.equal(a.totalBrl,null);assert.equal(a.accountsRead,1);assert.match(formatNotificationSummary(a),/50,00/);
 const b=await buildSummary({accounts:[{id:1,name:'Conta'}],operations:null,makeClient:async()=>{throw Error('API invalid')},now});
 assert.equal(b.totalUsdt,null);assert.equal(b.unrealized,null);assert.equal(b.openCount,null);const msg=formatNotificationSummary(b);assert.match(msg,/Saldo indisponível/);assert.doesNotMatch(msg,/US\$\s*0,00/);
});
test('missing and partial quotes are explicit and account failures do not erase good accounts',async()=>{
 const a=await buildSummary({accounts:[{id:1,name:'Conta válida'},{id:2,name:'Conta indisponível'}],operations:[{account_id:1,symbol:'BTCUSDT',status:'OPEN',quantity:'0.01',buy_price:'80000',opened_at:'2026-12-15T21:00:00Z'}],makeClient:async account=>{if(account.id===2)throw Error();return mockClient([{asset:'USDT',free:'100',locked:'0'},{asset:'BTC',free:'0.01',locked:'0'},{asset:'ZZZ',free:'5',locked:'0'}],{BTCUSDT:90000,USDTBRL:5});},now});
 assert.equal(a.totalUsdt,1000);assert.equal(a.totalBrl,5000);assert.equal(a.unrealized,100);assert.equal(a.openCount,1);assert.equal(a.balanceComplete,false);assert.match(formatNotificationSummary(a),/parcial/);assert.match(formatNotificationSummary(a),/ativos sem cotação/);
});
test('genuinely empty account can report zero without conflating unavailable data',async()=>{
 const a=await buildSummary({accounts:[{id:1,name:'Vazia'}],operations:[],makeClient:async()=>mockClient([],{USDTBRL:5}),now});
 assert.equal(a.totalUsdt,0);assert.equal(a.balanceComplete,true);assert.equal(a.unrealized,0);
});
