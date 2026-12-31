'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {select,describe}=require('../publico/js/spot-order-allocation');
const pair={id:'ZECUSDT',base:'ZEC',quote:'USDT',market:true,limit:true,step:'0.001',tick:'0.1',quoteStep:'0.00000001',minCost:'5',minMarketCost:'5'};
const input={type:'LIMIT',pair,balance:'763.45340648',price:'1066.5',last:'1066.5'};
test('limit allocation never exceeds the requested quote balance and obeys lot size',()=>{
  assert.deepEqual(select(input,100),{value:'0.715',used:'762.5475',adjusted:true});
  const half=select(input,50);
  assert.deepEqual(half,{value:'0.357',used:'380.7405',adjusted:true});
  assert.equal(select({...input,price:'1100'},50).value,'0.347');
  assert.equal(describe(input,half.value).percent,49.9);
  assert.equal(select(input,0).value,'0');
});
test('market allocation uses precise quote units',()=>{
  const market={...input,type:'MARKET'};
  assert.equal(select(market,25).value,'190.86335162');
  assert.equal(select(market,100).value,'763.45340648');
  assert.equal(select({...market,balance:'0.101',pair:{...pair,quoteStep:'0.01'}},100).value,'0.1');
});
test('maximum quantity and notional never require rounding upward',()=>{
  assert.equal(select({...input,pair:{...pair,maxQty:'0.21'}},100).value,'0.21');
  assert.equal(select({...input,pair:{...pair,maxCost:'100'}},100).value,'0.093');
  assert.equal(select({...input,type:'MARKET',pair:{...pair,maxMarketCost:'50'}},100).value,'50');
  assert.equal(select({...input,type:'MARKET',pair:{...pair,marketMaxQty:'0.1'}},100).value,'106.65');
});
test('very small-priced assets, lot sizing and full precision are handled',()=>{
  const p={...input,pair:{...pair,step:'1',tick:'0.00000001'},price:'0.00000371',balance:'0.00001'};
  assert.equal(select(p,100).value,'2');
  assert.equal(select(p,100).used,'0.00000742');
  assert.equal(select({...p,balance:'0.000000000000000001',price:'0.00000001'},100).value,'0');
  const exact={...input,pair:{...pair,tick:'0.000000000000000001',step:'0.000000000000000001'},price:'0.999999999999999999',balance:'1'};
  assert.equal(select(exact,100).used,'1');
});
test('unavailable balances and invalid limit prices are not silently guessed',()=>{
  for(const c of [{...input,balance:null},{...input,balance:'0'},{...input,price:''},{...input,price:'1066.55'},{...input,pair:{...pair,minPrice:'1200'}},{...input,pair:{...pair,maxPrice:'1000'}}])assert.ok(select(c,50).error);
  assert.ok(select(input,101).error);
  assert.ok(describe(input,'1').warning.includes('saldo'));
  assert.ok(describe(input,'0.001').warning.includes('mínimo'));
});
test('allocation is shared by both purchase forms, slider only edits draft, and purchase confirmation remains separate',()=>{
  const page=fs.readFileSync(path.join(__dirname,'../publico/mercado.html'),'utf8'),js=fs.readFileSync(path.join(__dirname,'../publico/js/spot-market.js'),'utf8');
  const marketFields=page.indexOf('id="smMarketFields"'),limitFields=page.indexOf('id="smLimitFields"'),range=page.indexOf('id="smAllocationRange"');
  assert.ok(marketFields<limitFields&&limitFields<range&&range<page.indexOf('id="smPreview"'));
  assert.match(page,/type="range" id="smAllocationRange" min="0" max="100" step="1"/);
  assert.match(js,/smAllocationRange'\)\.addEventListener\('input',e=>percentBudget\(e\.target\.value\)\)/);
  const draft=js.slice(js.indexOf('  function percentBudget('),js.indexOf('  function chartOptions('));
  assert.doesNotMatch(draft,/\b(?:fetch|api|confirmBuy)\(/);
  assert.match(draft,/invalidatePreview\(\);updateEstimate\(\)/);
  assert.match(js,/api\('\/confirm','POST'/);
});
