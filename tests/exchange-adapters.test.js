const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {CATALOG,validateCredentials,signedRequest,normalize,readExchange,readPrices}=require('../backend/services/exchangeAdapters');
const {buildPortfolio}=require('../backend/services/portfolioInsights');
const c={key:'sample',secret:'test-secret',passphrase:'pass'},stamp=1700000000123;
const signature=(s,encoding='base64')=>crypto.createHmac('sha256',c.secret).update(s).digest(encoding);
test('only fixed HTTPS destinations and signed read requests are allowed',()=>{
 assert.deepEqual(Object.keys(CATALOG),['bybit','okx','kucoin','bitget']);
 for(const ex of Object.keys(CATALOG)){
  const req=signedRequest(ex,c,stamp);assert.equal(req.options.method,'GET');assert.equal(req.options.redirect,'error');assert.match(req.url,/^https:\/\//);assert(!req.url.includes(c.secret));assert(!req.url.includes(c.key));
 }
 assert.throws(()=>signedRequest('https://bad.example',c,stamp));
 assert.throws(()=>validateCredentials('__proto__',{apiKey:'x',apiSecret:'y'}));
 assert.throws(()=>validateCredentials('okx',{apiKey:'x',apiSecret:'y'}),/Passphrase/);
 const b=signedRequest('bybit',c,stamp);assert.equal(b.options.headers['X-BAPI-SIGN'],signature(stamp+c.key+'5000accountType=UNIFIED','hex'));
 const o=signedRequest('okx',c,stamp);assert.equal(o.options.headers['OK-ACCESS-SIGN'],signature(new Date(stamp).toISOString()+'GET/api/v5/account/balance'));
 const k=signedRequest('kucoin',c,stamp);assert.equal(k.options.headers['KC-API-SIGN'],signature(stamp+'GET/api/v1/accounts?type=trade'));assert.equal(k.options.headers['KC-API-PASSPHRASE'],signature(c.passphrase));
 const g=signedRequest('bitget',c,stamp);assert.equal(g.options.headers['ACCESS-SIGN'],signature(stamp+'GET/api/v2/spot/account/assets?assetType=hold_only'));
});
test('live API payload shapes normalize without fabricating spendable balances',()=>{
 assert.deepEqual(normalize('bybit',{retCode:0,result:{list:[{coin:[{coin:'USDT',walletBalance:'10',spotBorrow:'15'}]}]}}),[{asset:'USDT',total:-5,free:null,locked:null}]);
 assert.deepEqual(normalize('okx',{code:'0',data:[{details:[{ccy:'BTC',cashBal:'0.5'}]}]}),[{asset:'BTC',total:.5,free:null,locked:null}]);
 assert.deepEqual(normalize('kucoin',{code:'200000',data:[{type:'trade',currency:'ETH',balance:'2',available:'1.5',holds:'.5'},{type:'main',currency:'ETH',balance:'99'}]}),[{asset:'ETH',total:2,free:1.5,locked:.5}]);
 assert.deepEqual(normalize('bitget',{code:'00000',data:[{coin:'usdt',available:'10',frozen:'2',locked:'3'}]}),[{asset:'USDT',total:15,free:10,locked:5}]);
 assert.throws(()=>normalize('bybit',{retCode:0,result:{list:[{coin:[{coin:'BTC',walletBalance:'10'}]}]}}));
 assert.throws(()=>normalize('okx',{code:'50111',data:[]}));
});
test('credentials and provider details never appear in rejected connection error',async()=>{
 await assert.rejects(readExchange('okx',c,{fetcher:async()=>({ok:true,json:async()=>({code:'50111',msg:c.secret})})}),e=>e.safe&&!e.message.includes(c.secret));
 const p=await readPrices('okx',async()=>({ok:true,json:async()=>({code:'0',data:[{instId:'XYZ-USDT',last:'7'}]})}));assert.equal(p.XYZUSDT,7);
});
test('multi-exchange balances preserve debts, unknown availability, and locally quoted assets',async()=>{
 const accounts=[{id:1,name:'B',exchange:'binance',active:true},{id:'external:1',name:'O',exchange:'okx',active:true,externalId:'1'},{id:'external:2',name:'K',exchange:'kucoin',active:true,externalId:'2'}];
 const p=await buildPortfolio({accounts,readPrices:async()=>({BTCUSDT:100,USDTBRL:5}),readExchangePrices:async e=>e==='kucoin'?{XYZUSDT:10}:{},
 readInfo:async a=>a.exchange==='binance'?{balances:[{asset:'USDT',free:'20',locked:'0'}]}:a.exchange==='okx'?{normalized:[{asset:'USDT',total:-5,free:null,locked:null}]}:{normalized:[{asset:'XYZ',total:2,free:1,locked:1}]}});
 assert.equal(p.totalUsdt,35);assert.equal(p.totalBrl,175);assert.equal(p.freeUsdt,null);assert.equal(p.complete,true);assert.equal(p.assets.find(a=>a.asset==='USDT').free,null);assert.equal(p.accounts[1].tradeEnabled,false);assert.equal(p.accounts[0].tradeEnabled,true);assert.equal(new Set(p.accounts.map(a=>a.id)).size,3);
});
test('unpriced assets and failures cannot erase valid balances or become false zeros',async()=>{
 const p=await buildPortfolio({accounts:[{id:1,name:'valid',active:true},{id:2,name:'bad',active:true},{id:3,name:'external',exchange:'bitget',active:true}],readPrices:async()=>({}),readInfo:async a=>{if(a.id===1)return {balances:[{asset:'USDT',free:'8',locked:'0'}]};if(a.id===2)throw Error();return {normalized:[{asset:'UNPRICED',total:9,free:9,locked:0}]};}});
 assert.equal(p.totalUsdt,8);assert.equal(p.complete,false);assert.equal(p.accounts[1].totalUsdt,null);assert.equal(p.assets.find(a=>a.asset==='UNPRICED').valueUsdt,null);
});
