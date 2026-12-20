// Adapters de consulta: nenhuma função deste arquivo cria ordens, transfere ou saca.
const crypto=require('node:crypto');
const CATALOG={
  bybit:{name:'Bybit',passphrase:false,scope:'Carteira unificada (UTA); saldo de moeda líquido de empréstimo Spot, sem P/L de derivativos'},
  okx:{name:'OKX',passphrase:true,scope:'Saldo em moeda da conta de negociação; sem P/L de derivativos'},
  kucoin:{name:'KuCoin',passphrase:true,scope:'Conta Spot de negociação (trade)'},
  bitget:{name:'Bitget',passphrase:true,scope:'Conta Spot clássica'}
};
const hmac=(secret,value,encoding='base64')=>crypto.createHmac('sha256',secret).update(value).digest(encoding);
const malformed=()=>Object.assign(new Error('Resposta da corretora incompleta'),{code:'BAD_RESPONSE'});
const number=v=>v==null||v===''?null:Number.isFinite(Number(v))?Number(v):null;
function row(asset,total,free=null,locked=null){
  if(typeof asset!=='string'||!asset.trim()||asset.length>40||number(total)===null)throw malformed();
  return {asset:asset.toUpperCase(),total:number(total),free:number(free),locked:number(locked)};
}
function payloadArray(v){if(!Array.isArray(v))throw malformed();return v;}
function requireSecret(v,name,max=1024){if(typeof v!=='string'||!v.trim()||v.length>max||/[\r\n]/.test(v))throw new Error(name+' inválido.');return v.trim();}
function validateCredentials(exchange,body){
  const spec=Object.hasOwn(CATALOG,exchange)?CATALOG[exchange]:null;if(!spec)throw new Error('Corretora não suportada.');
  return {key:requireSecret(body?.apiKey,'API Key'),secret:requireSecret(body?.apiSecret,'API Secret'),passphrase:spec.passphrase?requireSecret(body?.passphrase,'Passphrase'):null};
}
// Destinos, paths e métodos são fixos. Redirecionamento é proibido para não enviar segredos a terceiros.
function signedRequest(exchange,c,now=Date.now()){
  const ts=String(now);let url,headers={Accept:'application/json','Content-Type':'application/json'};
  if(exchange==='bybit'){
    const query='accountType=UNIFIED',window='5000';
    url='https://api.bybit.com/v5/account/wallet-balance?'+query;
    Object.assign(headers,{'X-BAPI-API-KEY':c.key,'X-BAPI-TIMESTAMP':ts,'X-BAPI-RECV-WINDOW':window,'X-BAPI-SIGN':hmac(c.secret,ts+c.key+window+query,'hex')});
  }else if(exchange==='okx'){
    const path='/api/v5/account/balance',stamp=new Date(now).toISOString();
    url='https://www.okx.com'+path;
    Object.assign(headers,{'OK-ACCESS-KEY':c.key,'OK-ACCESS-TIMESTAMP':stamp,'OK-ACCESS-PASSPHRASE':c.passphrase,'OK-ACCESS-SIGN':hmac(c.secret,stamp+'GET'+path)});
  }else if(exchange==='kucoin'){
    const path='/api/v1/accounts?type=trade';url='https://api.kucoin.com'+path;
    Object.assign(headers,{'KC-API-KEY':c.key,'KC-API-TIMESTAMP':ts,'KC-API-PASSPHRASE':hmac(c.secret,c.passphrase),'KC-API-KEY-VERSION':'2','KC-API-SIGN':hmac(c.secret,ts+'GET'+path)});
  }else if(exchange==='bitget'){
    const path='/api/v2/spot/account/assets?assetType=hold_only';url='https://api.bitget.com'+path;
    Object.assign(headers,{'ACCESS-KEY':c.key,'ACCESS-TIMESTAMP':ts,'ACCESS-PASSPHRASE':c.passphrase,'ACCESS-SIGN':hmac(c.secret,ts+'GET'+path)});
  }else throw new Error('Corretora não suportada.');
  return {url,options:{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(12000)}};
}
function normalize(exchange,d){
  let rows;
  switch(exchange){
    case 'bybit': {
      if(Number(d?.retCode)!==0)throw Object.assign(new Error('Consulta recusada'),{code:String(d?.retCode||'REJECTED')});
      const accounts=payloadArray(d.result?.list);
      if(!accounts.length)throw malformed();
      rows=accounts.flatMap(a=>payloadArray(a.coin).map(b=>{
        // UTA: walletBalance bruto inclui spotBorrow na API atual. Não se infere disponibilidade de margem.
        const wallet=number(b.walletBalance),borrow=number(b.spotBorrow);
        if(wallet===null||borrow===null||borrow<0)throw malformed();
        return row(b.coin,wallet-borrow);
      }));break;
    }
    case 'okx': {
      if(String(d?.code)!=='0')throw Object.assign(new Error('Consulta recusada'),{code:String(d?.code||'REJECTED')});
      const accounts=payloadArray(d.data);if(!accounts.length)throw malformed();
      rows=accounts.flatMap(a=>payloadArray(a.details).map(b=>{
        // cashBal é saldo da moeda; não corresponde à equity (eq) nem ao patrimônio de margem.
        return row(b.ccy,b.cashBal);
      }));break;
    }
    case 'kucoin': {
      if(String(d?.code)!=='200000')throw Object.assign(new Error('Consulta recusada'),{code:String(d?.code||'REJECTED')});
      rows=payloadArray(d.data).filter(a=>a.type==='trade').map(b=>{
        const total=number(b.balance),free=number(b.available),held=number(b.holds);
        if(total===null||free===null||held===null||total<0||free<0||held<0)throw malformed();
        return row(b.currency,total,free,held);
      });break;
    }
    case 'bitget': {
      if(String(d?.code)!=='00000')throw Object.assign(new Error('Consulta recusada'),{code:String(d?.code||'REJECTED')});
      rows=payloadArray(d.data).map(b=>{
        const free=number(b.available),frozen=number(b.frozen),locked=number(b.locked);
        if(free===null||frozen===null||locked===null||free<0||frozen<0||locked<0)throw malformed();
        return row(b.coin,free+frozen+locked,free,frozen+locked);
      });break;
    }
    default:throw new Error('Corretora não suportada.');
  }
  return rows.filter(a=>a.total!==0||a.free>0||a.locked>0);
}
function errorMessage(error){
  const c=String(error?.code||error?.statusCode||'');
  if(['401','403','10003','10004','10005','10010','50103','50105','50111','50113','400003','400004','400005','400006','40009','40012','40014'].includes(c))return 'Credenciais, passphrase, permissões ou IP não autorizado.';
  if(['429','10006','50011','429000','40015'].includes(c))return 'Limite da corretora. Tente novamente em instantes.';
  if(['10002','50102','400002','40005'].includes(c))return 'Relógio do servidor fora de sincronização.';
  if(c==='BAD_RESPONSE')return 'Resposta da corretora incompleta ou tipo de conta incompatível.';
  if(error?.name==='TimeoutError'||error?.name==='AbortError')return 'Tempo de consulta excedido.';
  return 'Não foi possível consultar a corretora. Confira o tipo de conta e a API de leitura.';
}
async function readExchange(exchange,credentials,{fetcher=fetch,now=Date.now()}={}){
  try{
    const {url,options}=signedRequest(exchange,credentials,now);
    const response=await fetcher(url,options);
    if(!response.ok)throw Object.assign(new Error('Consulta recusada'),{statusCode:response.status});
    const data=await response.json();
    return {normalized:normalize(exchange,data),scope:CATALOG[exchange].scope,canTrade:null};
  }catch(error){throw Object.assign(new Error(errorMessage(error)),{code:'EXCHANGE_READ_FAILED',safe:true});}
}
const QUOTE_URLS={
  bybit:'https://api.bybit.com/v5/market/tickers?category=spot',
  okx:'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
  kucoin:'https://api.kucoin.com/api/v1/market/allTickers',
  bitget:'https://api.bitget.com/api/v2/spot/market/tickers'
};
async function readPrices(exchange,fetcher=fetch){
  if(!Object.hasOwn(QUOTE_URLS,exchange))return {};
  const r=await fetcher(QUOTE_URLS[exchange],{redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Cotação indisponível');
  const d=await r.json();
  const rows=exchange==='bybit'&&Number(d.retCode)===0?d.result?.list:
    exchange==='okx'&&String(d.code)==='0'?d.data:
    exchange==='kucoin'&&String(d.code)==='200000'?d.data?.ticker:
    exchange==='bitget'&&String(d.code)==='00000'?d.data:null;
  if(!Array.isArray(rows))throw Error('Cotação indisponível');
  const prices=Object.create(null);
  for(const x of rows){
    const symbol=String(x.instId||x.symbol||'').replaceAll('-','').toUpperCase();
    const price=number(x.lastPrice??x.last??x.lastPr);
    if(/^[A-Z0-9]{2,50}$/.test(symbol)&&price>0)prices[symbol]=price;
  }
  return prices;
}
module.exports={CATALOG,validateCredentials,signedRequest,normalize,readExchange,readPrices,errorMessage};
