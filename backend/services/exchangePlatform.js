'use strict';
// Demo units only. No live adapter, keys, external transfers or orders are implemented.
const SCALE=100000000n, CENT=1000000n, MAX=1000000n*SCALE;
const ACTIONS=['BUY','SELL','SWAP','FUND','WITHDRAW','SEND','RECEIVE'];
const fail=(message,status=400)=>Object.assign(new Error(message),{safe:true,status});
const asset=a=>typeof a==='string'&&/^[\p{L}\p{N}]{1,30}$/u.test(a);
function units(value,code){
  if(typeof value!=='string'||!/^\d{1,7}(\.\d{1,8})?$/.test(value))throw fail('Informe um valor positivo com precisão válida.');
  const [whole,frac='']=value.split('.');
  if(code==='BRL'&&frac.length>2)throw fail('Digite até dois centavos decimais.');
  const n=BigInt(whole)*SCALE+BigInt(frac.padEnd(8,'0'));
  if(n<=0n||n>MAX)throw fail('Valor fora do limite do ambiente de testes.');
  return n;
}
function decimal(n){n=BigInt(n);return String(n/SCALE)+'.'+String(n%SCALE).padStart(8,'0');}
function feeBps(raw=process.env.EXCHANGE_DEMO_FEE_BPS??'50'){
  if(!/^\d{1,3}$/.test(String(raw))||Number(raw)>500)throw fail('Taxa de demonstração inválida no servidor.',503);
  return Number(raw);
}
function priceUnits(value){
  if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>1e9)throw fail('Cotação indicativa indisponível.',503);
  const n=BigInt(Math.floor(value*1e8));if(n<=0n)throw fail('Cotação abaixo da precisão disponível.',503);return n;
}
const floorCent=n=>n/CENT*CENT;
function quote(input,prices,bps=50){
  const {action,from,to,amount}=input||{};
  if(!ACTIONS.includes(action))throw fail('Operação inválida.');
  if(!asset(from)||!asset(to))throw fail('Moeda inválida.');
  const b=feeBps(bps),valid=a=>a==='BRL'||Object.hasOwn(prices,a);
  if(!valid(from)||!valid(to))throw fail('Ativo sem cotação de referência.');
  if((action==='BUY'&&!(from==='BRL'&&to!=='BRL'))||
     (action==='SELL'&&!(from!=='BRL'&&to==='BRL'))||
     (action==='SWAP'&&(from==='BRL'||to==='BRL'||from===to))||
     (['FUND','WITHDRAW'].includes(action)&&(from!=='BRL'||to!=='BRL'))||
     (['SEND','RECEIVE'].includes(action)&&(from==='BRL'||from!==to)))throw fail('Moedas incompatíveis com a operação.');
  const n=units(amount,from),settle=a=>a==='BRL'?SCALE:priceUnits(prices[a]);
  let debit=null,credit=null,volume=0n,fee=0n;
  if(['BUY','SELL','SWAP'].includes(action)){
    volume=floorCent(n*settle(from)/SCALE);
    fee=(volume*BigInt(b)+10000n*CENT-1n)/(10000n*CENT)*CENT;
    if(volume<CENT*5n||volume<=fee)throw fail('Valor muito pequeno para a operação de demonstração.');
    const net=volume-fee;
    const out=to==='BRL'?net:net*SCALE/settle(to);
    if(out<=0n)throw fail('Quantidade calculada abaixo da precisão.');
    debit={asset:from,units:String(n)};credit={asset:to,units:String(out)};
  }else if(['FUND','RECEIVE'].includes(action))credit={asset:to,units:String(n)};
  else debit={asset:from,units:String(n)};
  return {mode:'DEMO',action,debit,credit,amount:decimal(n),from,to,volumeUnits:String(volume),feeUnits:String(fee),feeBps:b,source:['BUY','SELL','SWAP'].includes(action)?'Binance · referência pública, não é oferta executável':null};
}
function present(q){
  const show=x=>x?{asset:x.asset,amount:decimal(x.units)}:null;
  return {mode:'DEMO',action:q.action,from:q.from,to:q.to,amount:q.amount,debit:show(q.debit),credit:show(q.credit),volumeBrl:decimal(q.volumeUnits),feeBrl:decimal(q.feeUnits),feeBps:q.feeBps,source:q.source};
}
function applyBalances(balances,q){
  const next={...balances};
  if(q.debit){const {asset,units}=q.debit,n=BigInt(next[asset]??0)-BigInt(units);if(n<0n)throw fail('Saldo virtual insuficiente.',409);next[asset]=String(n);}
  if(q.credit){const {asset,units}=q.credit,n=BigInt(next[asset]??0)+BigInt(units);if(n>MAX*100n)throw fail('Limite da carteira virtual atingido.',409);next[asset]=String(n);}
  return next;
}
// Deliberately not configurable by any env switch or client request. Real support
// requires a separately reviewed adapter, user KYC, authenticated settlement and reconciliation.
function realStatus(){return {mode:'REAL',enabled:false,provider:null,reason:'Aguardando contrato e integração de parceiro financeiro; nenhuma movimentação real disponível.',capabilities:{buy:false,sell:false,swap:false,deposit:false,withdraw:false,send:false,receive:false,grid:false,robots:false}};}
module.exports={ACTIONS,fail,asset,units,decimal,feeBps,quote,present,applyBalances,realStatus};
