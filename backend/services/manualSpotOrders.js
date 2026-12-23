"use strict";
const crypto = require("crypto");
const https = require("https");

const SCALE = 10n ** 18n;
const TYPES = ["LIMIT", "MARKET", "STOP_LIMIT", "STOP_MARKET", "TRAILING_STOP", "TRAILING_PROFIT", "OCO"];
function invalid(message, status = 400) { return Object.assign(new Error(message), { status, safe: true }); }
function decimal(value, label) {
  const s = String(value ?? "").trim().replace(",", ".");
  if (!/^\d{1,24}(?:\.\d{1,18})?$/.test(s)) throw invalid(label + ": informe um número decimal válido.");
  const [a,b=""] = s.split(".");
  return BigInt(a)*SCALE + BigInt(b.padEnd(18,"0"));
}
function str(n) {
  const fraction = String(n % SCALE).padStart(18,"0").replace(/0+$/,"");
  return String(n/SCALE) + (fraction ? "."+fraction : "");
}
function filter(market,type){return (market.filters||[]).find(f=>f.filterType===type);}
function positive(v,label){ const n=decimal(v,label); if(n<=0n)throw invalid(label+" deve ser maior que zero."); return n; }
function bounds(n,f,min,max,step,label) {
  if(!f)return;
  const lo=decimal(f[min]||"0",label), hi=decimal(f[max]||"0",label), tick=decimal(f[step]||"0",label);
  if(lo && n<lo) throw invalid(label+" mínimo: "+str(lo)+".");
  if(hi && n>hi) throw invalid(label+" máximo: "+str(hi)+".");
  if(tick && n%tick!==0n) throw invalid(label+" deve respeitar o incremento de "+str(tick)+".");
}
function quantityForPercent(free,step,percent,max){
  const f=decimal(free,"Saldo"), s=decimal(step,"Incremento");
  let q=f*BigInt(percent)/100n;
  if(max && decimal(max,"Máximo")>0n && q>decimal(max,"Máximo"))q=decimal(max,"Máximo");
  return str(s>0n ? q-q%s : q);
}
function validate(market, balance, ticker, input) {
  if(!market || market.status!=="TRADING" || market.isSpotTradingAllowed===false)throw invalid("Mercado Spot indisponível.");
  const type=String(input.type||"");
  if(!TYPES.includes(type))throw invalid("Tipo de ordem não suportado.");
  const supported=market.orderTypes||[];
  const needed={LIMIT:["LIMIT"],MARKET:["MARKET"],STOP_LIMIT:["STOP_LOSS_LIMIT"],STOP_MARKET:["STOP_LOSS"],TRAILING_STOP:["STOP_LOSS"],TRAILING_PROFIT:["TAKE_PROFIT"],OCO:["LIMIT_MAKER","STOP_LOSS_LIMIT"]}[type];
  if(!needed.every(t=>supported.includes(t)) || (type==="OCO" && market.ocoAllowed!==true) ||
     (["TRAILING_STOP","TRAILING_PROFIT"].includes(type) && (!filter(market,"TRAILING_DELTA") || market.allowTrailingStop===false)))
    throw invalid("A Binance não disponibiliza esse tipo para este par.");
  const lot=filter(market,"LOT_SIZE");
  if(!lot) throw invalid("Regras de quantidade indisponíveis.");
  const qty=positive(input.quantity,"Quantidade");
  if(qty>decimal(balance.free||"0","Saldo disponível"))throw invalid("Saldo Spot livre insuficiente. Ordens existentes não serão canceladas.");
  bounds(qty,lot,"minQty","maxQty","stepSize","Quantidade");
  if(type==="MARKET")bounds(qty,filter(market,"MARKET_LOT_SIZE"),"minQty","maxQty","stepSize","Quantidade a mercado");
  const last=positive(ticker,"Preço atual");
  const priceFilter=filter(market,"PRICE_FILTER");
  if(!priceFilter)throw invalid("Regras de preço indisponíveis.");
  const price=(value,label)=>{ const p=positive(value,label); bounds(p,priceFilter,"minPrice","maxPrice","tickSize",label); return p; };
  let p,stop,above,delta;
  if(["LIMIT","STOP_LIMIT","OCO"].includes(type))p=price(input.price,type==="OCO"?"Preço limite do stop":"Preço limite");
  if(["STOP_LIMIT","STOP_MARKET","OCO"].includes(type)) {
    stop=price(input.stopPrice,"Preço de disparo");
    if(stop>=last)throw invalid("Para stop de venda, o disparo precisa estar abaixo do preço atual.");
    if(p!==undefined && p>stop)throw invalid("O preço limite do stop de venda deve ser menor ou igual ao disparo.");
  }
  if(type==="OCO"){
    above=price(input.takeProfit,"Preço alvo");
    if(above<=last)throw invalid("No OCO de venda, o preço alvo deve estar acima do preço atual.");
  }
  if(["TRAILING_STOP","TRAILING_PROFIT"].includes(type)){
    delta=decimal(input.trailingPercent,"Variação (%)")*100n;
    if(delta%SCALE!==0n)throw invalid("Use no máximo duas casas decimais na variação.");
    delta/=SCALE;
    const f=filter(market,"TRAILING_DELTA");
    const min=type==="TRAILING_PROFIT"?f.minTrailingAboveDelta:f.minTrailingBelowDelta;
    const max=type==="TRAILING_PROFIT"?f.maxTrailingAboveDelta:f.maxTrailingBelowDelta;
    if(delta<BigInt(min)||delta>BigInt(max))throw invalid("Variação permitida: "+(Number(min)/100)+"% a "+(Number(max)/100)+"%.");
    if(type==="TRAILING_PROFIT"){
      stop=price(input.activationPrice,"Preço de ativação");
      if(stop<=last)throw invalid("A meta já foi atingida pelo preço atual. Use Trailing Stop imediato e confirme uma nova ordem.");
    }
  }
  function notional(priceValue,marketOrder){
    const amount=qty*priceValue/SCALE;
    const min=filter(market,"MIN_NOTIONAL"), n=filter(market,"NOTIONAL");
    for(const f of [min,n].filter(Boolean)){
      if(!marketOrder || f.applyToMarket===true || f.applyMinToMarket===true){
        if(amount<decimal(f.minNotional||"0","Valor mínimo"))throw invalid("Valor estimado abaixo do mínimo de "+f.minNotional+" "+market.quoteAsset+".");
      }
      if(f.maxNotional && (!marketOrder || f.applyMaxToMarket===true) && amount>decimal(f.maxNotional,"Valor máximo"))throw invalid("Valor estimado acima do máximo permitido.");
    }
    return str(amount);
  }
  const estimated=notional(p??stop??last,["MARKET","STOP_MARKET","TRAILING_STOP","TRAILING_PROFIT"].includes(type));
  if(above)notional(above,false);
  const params={symbol:market.symbol,side:"SELL",quantity:str(qty),newOrderRespType:"ACK"};
  let path="/api/v3/order";
  if(type==="LIMIT")Object.assign(params,{type:"LIMIT",price:str(p),timeInForce:"GTC"});
  if(type==="MARKET")params.type="MARKET";
  if(type==="STOP_LIMIT")Object.assign(params,{type:"STOP_LOSS_LIMIT",price:str(p),stopPrice:str(stop),timeInForce:"GTC"});
  if(type==="STOP_MARKET")Object.assign(params,{type:"STOP_LOSS",stopPrice:str(stop)});
  if(type==="TRAILING_STOP")Object.assign(params,{type:"STOP_LOSS",trailingDelta:String(delta)});
  if(type==="TRAILING_PROFIT")Object.assign(params,{type:"TAKE_PROFIT",stopPrice:str(stop),trailingDelta:String(delta)});
  if(type==="OCO"){
    path="/api/v3/orderList/oco";
    Object.assign(params,{aboveType:"LIMIT_MAKER",abovePrice:str(above),belowType:"STOP_LOSS_LIMIT",belowPrice:str(p),belowStopPrice:str(stop),belowTimeInForce:"GTC"});
  }
  return {path,params,type,estimated,quoteAsset:market.quoteAsset,baseAsset:market.baseAsset,price:str(last)};
}
function profitActivation(market,input,entry,fx){
  const avg=positive(entry,"Preço médio"), qty=positive(input.quantity,"Quantidade");
  const target=positive(input.target,"Meta de lucro");
  const tick=positive(filter(market,"PRICE_FILTER")?.tickSize,"Incremento de preço");
  let extra;
  if(input.targetMode==="PERCENT")extra=(avg*target+100n*SCALE-1n)/(100n*SCALE);
  else if(input.targetMode==="BRL"){
    const rate=positive(fx,"Cotação USDT/BRL");
    // Convert target BRL to quote price per unit, rounding up.
    extra=(target*SCALE*SCALE+rate*qty-1n)/(rate*qty);
  }else throw invalid("Selecione meta em reais ou percentual.");
  const raw=avg+extra, activation=((raw+tick-1n)/tick)*tick;
  return str(activation);
}
function marketDetails(market,balance,ticker) {
  const l=filter(market,"LOT_SIZE"), p=filter(market,"PRICE_FILTER"), m=filter(market,"MARKET_LOT_SIZE");
  const available=TYPES.filter(t=>{
    const types=market.orderTypes||[];
    return t==="OCO" ? market.ocoAllowed===true && types.includes("LIMIT_MAKER") && types.includes("STOP_LOSS_LIMIT") :
      ["TRAILING_STOP","TRAILING_PROFIT"].includes(t) ? types.includes(t==="TRAILING_PROFIT"?"TAKE_PROFIT":"STOP_LOSS") && market.allowTrailingStop!==false && !!filter(market,"TRAILING_DELTA") :
      types.includes(({STOP_LIMIT:"STOP_LOSS_LIMIT",STOP_MARKET:"STOP_LOSS"})[t]||t);
  });
  return {symbol:market.symbol,baseAsset:market.baseAsset,quoteAsset:market.quoteAsset,free:balance.free||"0",locked:balance.locked||"0",
    ticker,step:l?.stepSize||"0",maxQty:l?.maxQty||"0",marketStep:m?.stepSize||"0",marketMax:m?.maxQty||"0",
    tick:p?.tickSize||"0",minQty:l?.minQty||"0",minNotional:filter(market,"NOTIONAL")?.minNotional||filter(market,"MIN_NOTIONAL")?.minNotional||"0",available};
}
// Binance Spot signed POST; never retries. Credentials never leave the server.
function signedOrder(apiKey,apiSecret,path,params) {
  return new Promise((resolve,reject)=>{
    const data=new URLSearchParams({...params,timestamp:String(Date.now()),recvWindow:"5000"}).toString();
    const body=data+"&signature="+crypto.createHmac("sha256",apiSecret).update(data).digest("hex");
    const req=https.request({hostname:"api.binance.com",path,method:"POST",timeout:15000,
      headers:{"X-MBX-APIKEY":apiKey,"Content-Type":"application/x-www-form-urlencoded","Content-Length":Buffer.byteLength(body)}},res=>{
      let raw="";
      res.on("data",d=>raw+=d);
      res.on("error",reject);
      res.on("end",()=>{
        let result;
        try{result=JSON.parse(raw);}catch{return reject(new Error("Resposta não confirmada"));}
        if(res.statusCode>=200&&res.statusCode<300&&result&&(result.orderId!==undefined||result.orderListId!==undefined))return resolve(result);
        // Binance -1006/-1007 and 5xx leave execution status unknown.
        if(!result||res.statusCode>=500||[-1006,-1007].includes(result.code))return reject(new Error("Resposta não confirmada"));
        reject(invalid("Binance recusou a ordem (código "+String(result.code||res.statusCode)+"). Revise saldo, preço e limites.",400));
      });
    });
    req.on("timeout",()=>req.destroy(new Error("Tempo limite")));
    req.on("error",reject);req.end(body);
  });
}
module.exports={validate,marketDetails,quantityForPercent,signedOrder,invalid,profitActivation};
