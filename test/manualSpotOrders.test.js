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
test("reject oversell, fractional lot, invalid tick, wrong stop, unsupported delta and reached target",()=>{
  assert.throws(()=>order("LIMIT",{quantity:"100000001",price:"0.0000042"}),/insuficiente/);
  assert.throws(()=>order("LIMIT",{quantity:"123456.5",price:"0.0000042"}),/incremento/);
  assert.throws(()=>order("LIMIT",{price:"0.000004201"}),/incremento/);
  assert.throws(()=>order("STOP_MARKET",{stopPrice:"0.0000042"}),/abaixo/);
  assert.throws(()=>order("TRAILING_PROFIT",{activationPrice:"0.0000042",trailingPercent:"6"}),/Variação permitida/);
  assert.throws(()=>order("TRAILING_PROFIT",{activationPrice:tick,trailingPercent:"3"}),/meta já foi atingida/);
  assert.throws(()=>order("TWAP"),/não suportado/);
});
