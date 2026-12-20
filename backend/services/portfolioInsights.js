// Consultas exclusivamente de leitura. Todos os saldos Spot são avaliados em USDT.
const {pairRate,assetRate,calculateBalances}=require('./notificationSummary');
function timeout(promise,ms=12000){
  let timer;
  return Promise.race([Promise.resolve(promise),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error('timeout'),{code:'TIMEOUT'})),ms);})]).finally(()=>clearTimeout(timer));
}
function connectionIssue(error){
  if(error?.safe)return error.message;
  const code=String(error?.code||error?.binanceCode||error?.statusCode||'');
  if(['-2015','-2014','401','403'].includes(code))return 'Credenciais ou IP não autorizado';
  if(code==='-1021')return 'Horário do servidor fora de sincronização';
  if(['429','418','-1003'].includes(code))return 'Limite da corretora; aguarde';
  if(code==='TIMEOUT')return 'Tempo de consulta excedido';
  return 'Consulta à corretora indisponível';
}
// Disponibilidade pode não ser retornada por corretoras de margem/unificadas.
// Um saldo negativo é dívida em moeda e não deve ser transformado em zero.
function calculateNormalized(rows,prices){
  if(!Array.isArray(rows))throw Error('Resposta de saldo inválida.');
  const assets=[],unpriced=[];let total=0,freeEquivalent=0,freeUsdt=0,freeKnown=true,known=0;
  for(const a of rows){
    const rate=assetRate(prices,a.asset),value=rate===null?null:a.total*rate;
    if(value===null&&a.total!==0)unpriced.push(a.asset);else if(value!==null){known++;total+=value;}
    if(a.free===null||rate===null&&a.free!==0)freeKnown=false;
    else if(rate!==null)freeEquivalent+=a.free*rate;
    if(a.asset==='USDT'&&a.free!==null)freeUsdt+=a.free;
    assets.push({...a,valueUsdt:value});
  }
  return {totalUsdt:known||!unpriced.length?total:null,freeUsdt:freeKnown?freeUsdt:null,freeEquivalent:freeKnown?freeEquivalent:null,assets,unpriced,complete:unpriced.length===0};
}
async function buildPortfolio({accounts,readInfo,readPrices,readExchangePrices=async()=>({}),now=Date.now()}){
  const active=accounts.filter(a=>a.active===true);
  const exchangeNames=[...new Set(active.map(a=>a.exchange||'binance'))];
  let prices={},quoteAvailable=false;const localPrices=new Map();
  if(active.length){
    const responses=await Promise.allSettled([timeout(Promise.resolve().then(readPrices)),...exchangeNames.filter(e=>e!=='binance').map(e=>timeout(Promise.resolve().then(()=>readExchangePrices(e))).then(p=>[e,p]))]);
    const first=responses[0];if(first.status==='fulfilled'&&first.value&&typeof first.value==='object'&&!Array.isArray(first.value))prices=first.value;
    quoteAvailable=Object.keys(prices).length>0;
    responses.slice(1).forEach(r=>{if(r.status==='fulfilled'&&r.value[1]&&typeof r.value[1]==='object'){localPrices.set(...r.value);if(Object.keys(r.value[1]).length)quoteAvailable=true;}});
  }
  const brlRate=pairRate(prices,'USDT','BRL')||null;
  const result=[];
  for(let i=0;i<accounts.length;i+=5){
    result.push(...await Promise.all(accounts.slice(i,i+5).map(async a=>{
      const exchange=a.exchange||'binance';
      const base={id:String(a.id),externalId:a.externalId||null,exchange,scope:a.scope||'Spot Binance',tradeEnabled:exchange==='binance',name:a.name||exchange,active:a.active===true,read:false,issue:null,canTrade:null,totalUsdt:null,freeUsdt:null,freeEquivalent:null,totalBrl:null,assets:[],unpriced:[],complete:false};
      if(!base.active)return {...base,issue:'API desativada'};
      try{
        const info=await timeout(Promise.resolve().then(()=>readInfo(a)));
        const quotes={...prices,...localPrices.get(exchange)};
        const b=Array.isArray(info?.normalized)?calculateNormalized(info.normalized,quotes):calculateBalances(info?.balances,quotes);
        return {...base,...b,read:true,totalBrl:b.totalUsdt!==null&&brlRate!==null?b.totalUsdt*brlRate:null,canTrade:exchange==='binance'&&typeof info.canTrade==='boolean'?info.canTrade:null,issue:b.complete?null:'Existem ativos sem cotação'};
      }catch(error){return {...base,issue:connectionIssue(error)};}
    })));
  }
  const checked=result.filter(a=>a.read),valued=checked.filter(a=>a.totalUsdt!==null);
  const complete=active.length>0&&checked.length===active.length&&checked.every(a=>a.complete);
  const totalUsdt=valued.length?valued.reduce((n,a)=>n+a.totalUsdt,0):null;
  const map=new Map();
  for(const account of checked)for(const item of account.assets){
    let a=map.get(item.asset);
    if(!a){a={asset:item.asset,total:0,free:0,locked:0,valueUsdt:0,knownValue:false,complete:true,accounts:0};map.set(item.asset,a);}
    a.total+=item.total;a.free=a.free===null||item.free==null?null:a.free+item.free;a.locked=a.locked===null||item.locked==null?null:a.locked+item.locked;a.accounts++;
    if(item.valueUsdt===null)a.complete=false;else{a.knownValue=true;a.valueUsdt+=item.valueUsdt;}
  }
  const assets=[...map.values()].map(({knownValue,...a})=>({...a,valueUsdt:knownValue?a.valueUsdt:null})).sort((a,b)=>(b.valueUsdt??-1)-(a.valueUsdt??-1)||a.asset.localeCompare(b.asset));
  const allFree=checked.length>0&&checked.length===active.length&&checked.every(a=>a.freeUsdt!==null);
  const allFreeEquiv=checked.length>0&&checked.length===active.length&&checked.every(a=>a.freeEquivalent!==null);
  return {generatedAt:new Date(now).toISOString(),scope:'Saldos de moeda nas contas consultadas; não inclui patrimônio total de derivativos',accountCount:accounts.length,activeCount:active.length,readCount:checked.length,complete,quoteAvailable,brlRate,totalUsdt,totalBrl:totalUsdt!==null&&brlRate!==null?totalUsdt*brlRate:null,freeUsdt:allFree?checked.reduce((n,a)=>n+a.freeUsdt,0):null,freeEquivalent:allFreeEquiv?checked.reduce((n,a)=>n+a.freeEquivalent,0):null,assets,accounts:result};
}
module.exports={buildPortfolio,connectionIssue,calculateNormalized};
