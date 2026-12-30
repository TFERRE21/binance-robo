const test=require("node:test");
const assert=require("node:assert/strict");
const {validate,profitActivation,marketDetails}=require("../backend/services/manualSpotOrders");
const market={symbol:"PEPEUSDT",status:"TRADING",isSpotTradingAllowed:true,baseAsset:"PEPE",quoteAsset:"USDT",ocoAllowed:true,allowTrailingStop:true,orderTypes:["LIMIT","MARKET","STOP_LOSS","STOP_LOSS_LIMIT","TAKE_PROFIT","LIMIT_MAKER"],filters:[
  {filterType:"LOT_SIZE",minQty:"1",maxQty:"1000000000",stepSize:"1"},
  {filterType:"PRICE_FILTER",minPrice:"0.00000001",maxPrice:"1",tickSize:"0.00000001"},
  {filterType:"MIN_NOTIONAL",minNotional:"1",applyToMarket:true},
  {filterType:"TRAILING_DELTA",minTrailingAboveDelta:100,maxTrailingAboveDelta:500,minTrailingBelowDelta:50,maxTrailingBelowDelta:1000}]};
const bal={free:"100000000",locked:"50000000"};
const tick="0.00000400";
const order=(type,input={})=>validate(market,bal,tick,{type,quantity:"100000000",...input});
test("all supported native types, full decimals",()=>{
  assert.equal(order("LIMIT",{price:"0.00000420"}).params.price,"0.0000042");
  assert.equal(order("MARKET").params.type,"MARKET");
  assert.equal(order("STOP_LIMIT",{stopPrice:"0.0000038",price:"0.0000037"}).params.type,"STOP_LOSS_LIMIT");
  assert.equal(order("STOP_MARKET",{stopPrice:"0.0000038"}).params.type,"STOP_LOSS");
  assert.equal(order("TRAILING_STOP",{trailingPercent:"3"}).params.trailingDelta,"300");
  const o=order("OCO",{takeProfit:"0.0000045",stopPrice:"0.0000038",price:"0.0000037"});
  assert.equal(o.path,"/api/v3/orderList/oco");
  assert.equal(o.params.aboveType,"LIMIT_MAKER");
});
test("R$100 on selected quantity; native TAKE_PROFIT trailing activation",()=>{
  const price=profitActivation(market,{quantity:"100000000",target:"100",targetMode:"BRL"},"0.000004","5");
  assert.equal(price,"0.0000042");
  const o=order("TRAILING_PROFIT",{activationPrice:price,trailingPercent:"3"});
  assert.equal(o.params.type,"TAKE_PROFIT");assert.equal(o.params.stopPrice,price);assert.equal(o.params.trailingDelta,"300");
  assert.ok(marketDetails(market,bal,tick).available.includes("TRAILING_PROFIT"));
});
test("percentage target rounds up to tick",()=>{
  assert.equal(profitActivation(market,{quantity:"100000000",target:"2.13",targetMode:"PERCENT"},"0.000004",null),"0.00000409");
});
test("manual order metadata exposes lot limits and max notional only when applicable",()=>{
  const n={filterType:"NOTIONAL",minNotional:"5",maxNotional:"30",applyMinToMarket:true,applyMaxToMarket:false};
  const m={...market,filters:[...market.filters,n]};
  const info=marketDetails(m,bal,tick);
  assert.equal(info.free,bal.free);
  assert.equal(info.locked,bal.locked);
  assert.equal(info.step,"1");
  assert.equal(info.maxQty,"1000000000");
  assert.equal(info.maxNotional,"30");
  assert.equal(info.maxMarketNotional,"0");
  assert.equal(marketDetails({...m,filters:[...market.filters,{...n,applyMaxToMarket:true}]},bal,tick).maxMarketNotional,"30");
});
test("reject oversell, fractional lot, invalid tick, wrong stop, unsupported delta and reached target",()=>{
  assert.throws(()=>order("LIMIT",{quantity:"100000001",price:"0.0000042"}),/insuficiente/);
  assert.throws(()=>order("LIMIT",{quantity:"123456.5",price:"0.0000042"}),/incremento/);
  assert.throws(()=>order("LIMIT",{price:"0.000004201"}),/incremento/);
  assert.throws(()=>order("STOP_MARKET",{stopPrice:"0.0000042"}),/abaixo/);
  assert.throws(()=>order("TRAILING_PROFIT",{activationPrice:"0.0000042",trailingPercent:"6"}),/Variação permitida/);
  assert.throws(()=>order("TRAILING_PROFIT",{activationPrice:tick,trailingPercent:"3"}),/meta já foi atingida/);
  assert.throws(()=>order("TWAP"),/não suportado/);
});

const {profitProjection,saleFeeEstimate}=require("../backend/services/manualSpotOrders");
test("PEPE snapshot: 2% retreat displays actual gross profit, fee and net in BRL",()=>{
  const p=profitProjection({quantity:"187412944",entry:"0.000003883883883801",activationPrice:"0.00000408",trailingDelta:"200",fee:{rate:"0.001",source:"configured"},fx:"5.6511"});
  assert.equal(Number(p.brl.grossAtActivation).toFixed(2),"207.70");
  assert.equal(Number(p.brl.retreatLoss).toFixed(2),"86.42");
  assert.equal(Number(p.brl.grossAfterRetreat).toFixed(2),"121.28");
  assert.equal(Number(p.brl.sellFee).toFixed(2),"4.23");
  assert.equal(Number(p.brl.netAfterRetreat).toFixed(2),"117.05");
  assert.equal(p.exitPrice,"0.0000039984");
});
test("negative net remains negative, no currency conversion if unavailable",()=>{
  const p=profitProjection({quantity:"100000000",entry:"0.000004",activationPrice:"0.00000401",trailingDelta:"300",fee:{rate:"0.001",source:"configured"},fx:null});
  assert.equal(p.brl,null);
  assert.equal(p.quote.grossAtActivation,"1");
  assert.equal(p.quote.grossAfterRetreat,"-11.03");
  assert.equal(p.quote.netAfterRetreat,"-11.41897");
});
test("commission estimate includes standard, special and tax taker+seller, without assuming discounts",()=>{
  const pair={standardCommission:{taker:"0.001",seller:"0.0001"},specialCommission:{taker:"0.0002",seller:"0"},taxCommission:{taker:"0.0003",seller:"0.0001"}};
  assert.deepEqual(saleFeeEstimate(pair,null,"0.005"),{rate:"0.0017",source:"symbol"});
  assert.deepEqual(saleFeeEstimate(null,{commissionRates:{taker:"0.00075",seller:"0"}},"0.001"),{rate:"0.00075",source:"account"});
  assert.deepEqual(saleFeeEstimate(null,null,"0.002"),{rate:"0.002",source:"configured"});
  assert.deepEqual(saleFeeEstimate(null,null,"invalid"),{rate:"0.001",source:"configured"});
});
