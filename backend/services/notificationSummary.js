// Resumo de notificações: somente consultas, nunca executa ordens.
const number=v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;
const positive=v=>number(v)>0?Number(v):null;
const roundCurrency=(v,currency)=>v==null||!Number.isFinite(v)?"indisponível":new Intl.NumberFormat('pt-BR',{style:'currency',currency}).format(v);
const signed=v=>v==null||!Number.isFinite(v)?"indisponível":(v>0?'+':v<0?'−':'')+roundCurrency(Math.abs(v),'USD');

function pairRate(prices,base,quote){
  if(base===quote)return 1;
  return positive(prices?.[base+quote])||(positive(prices?.[quote+base])?1/Number(prices[quote+base]):null);
}
function assetRate(prices,asset){
  if(asset==='USDT')return 1;
  const direct=pairRate(prices,asset,'USDT');
  if(direct)return direct;
  for(const bridge of ['BTC','ETH','BNB','USDC','FDUSD','BRL']){
    if(bridge===asset)continue;
    const a=pairRate(prices,asset,bridge),b=pairRate(prices,bridge,'USDT');
    if(a&&b)return a*b;
  }
  return asset.startsWith('LD')&&asset.length>2?assetRate(prices,asset.slice(2)):null;
}
function calculateBalances(balances,prices){
  if(!Array.isArray(balances))throw new Error('Saldo não retornado pela Binance.');
  let total=0,free=0,freeUsdt=0;const assets=[],unpriced=[];
  for(const b of balances){
    const asset=String(b.asset||'').toUpperCase();
    const f=number(b.free),l=number(b.locked);
    if(!asset||f==null||l==null||f<0||l<0)throw new Error('Resposta de saldo inválida.');
    if(f+l<=0)continue;
    if(asset==='USDT')freeUsdt+=f;
    const rate=assetRate(prices,asset);
    if(rate==null){unpriced.push(asset);assets.push({asset,total:f+l,valueUsdt:null,free:f,locked:l});continue;}
    total+=(f+l)*rate;free+=f*rate;
    assets.push({asset,total:f+l,valueUsdt:(f+l)*rate,free:f,locked:l});
  }
  const complete=unpriced.length===0;
  // Zero somente quando todos os ativos foram lidos e avaliados.
  const anyKnown=assets.some(a=>a.valueUsdt!==null);
  return {totalUsdt:complete||anyKnown?total:null,freeUsdt,freeEquivalent:complete||anyKnown?free:null,assets:assets.sort((a,b)=>(b.valueUsdt??-1)-(a.valueUsdt??-1)),unpriced,complete};
}
function timed(promise,ms=12000){
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Tempo de consulta excedido')),ms);})]).finally(()=>clearTimeout(timer));
}
async function readAccount(account,makeClient){
  const base={id:String(account.id),name:account.name||'Binance',balance:null,prices:{},btc24h:null,eth24h:null,rate:null,issue:null};
  try{
    const client=await makeClient(account);
    const [info,prices,btc,eth]=await Promise.allSettled([
      timed(Promise.resolve().then(()=>client.accountInfo())),
      timed(Promise.resolve().then(()=>client.prices())),
      timed(Promise.resolve().then(()=>client.dailyStats({symbol:'BTCUSDT'}))),
      timed(Promise.resolve().then(()=>client.dailyStats({symbol:'ETHUSDT'})))
    ]);
    if(prices.status==='fulfilled' && prices.value && typeof prices.value==='object')base.prices=prices.value;
    base.rate=pairRate(base.prices,'USDT','BRL');
    if(!base.rate){const usdc=pairRate(base.prices,'USDT','USDC'),brl=pairRate(base.prices,'USDC','BRL');if(usdc&&brl)base.rate=usdc*brl;}
    if(btc.status==='fulfilled')base.btc24h=number(btc.value?.priceChangePercent);
    if(eth.status==='fulfilled')base.eth24h=number(eth.value?.priceChangePercent);
    if(info.status==='fulfilled'){
      try{base.balance=calculateBalances(info.value?.balances,base.prices);}catch(_){}
    }
    if(!base.balance)base.issue='Saldo indisponível';
    else if(!base.balance.complete)base.issue='Cotação indisponível para alguns ativos';
    else if(!base.rate)base.issue='Cotação BRL indisponível';
  }catch(_){base.issue='API indisponível';}
  return base;
}
async function buildSummary({userName,plan,robots=[],accounts=[],operations=null,makeClient,now=Date.now()}){
  // Uma falha numa conta não invalida os valores de outra.
  const results=[];
  for(let i=0;i<accounts.length;i+=3)results.push(...await Promise.all(accounts.slice(i,i+3).map(account=>readAccount(account,makeClient))));
  const byId=new Map(results.map(a=>[a.id,a]));
  const read=results.filter(a=>a.balance),valued=read.filter(a=>a.balance.totalUsdt!==null);
  const balanceComplete=read.length===accounts.length&&read.every(a=>a.balance.complete);
  const totalUsdt=valued.length?valued.reduce((s,a)=>s+a.balance.totalUsdt,0):null;
  const freeEquivalent=valued.length?valued.reduce((s,a)=>s+a.balance.freeEquivalent,0):null;
  const freeUsdt=read.length?read.reduce((s,a)=>s+a.balance.freeUsdt,0):null;
  const rate=results.find(a=>a.rate)?.rate??null;
  const totalBrl=totalUsdt!=null&&rate!=null?totalUsdt*rate:null;
  const hasOps=Array.isArray(operations);
  let realized24h=hasOps?0:null,realized7d=hasOps?0:null,closed24h=hasOps?0:null,wins24h=0,losses24h=0,buys24h=hasOps?0:null,sells24h=hasOps?0:null,realizedUnknown24h=0,realizedUnknown7d=0;
  const open=[];
  for(const op of operations||[]){
    const a=byId.get(String(op.account_id));if(!a)continue;
    const opened=op.opened_at?Date.parse(op.opened_at):0,closed=op.closed_at?Date.parse(op.closed_at):0;
    if(opened>=now-86400000)buys24h++;
    const result=number(op.result_usdt);
    if(closed>=now-86400000){sells24h++;if(result!==null){realized24h+=result;closed24h++;if(result>0)wins24h++;if(result<0)losses24h++;}else realizedUnknown24h++;}
    if(closed>=now-7*86400000){if(result!==null)realized7d+=result;else realizedUnknown7d++;}
    if(String(op.status).toUpperCase()!=='OPEN')continue;
    const symbol=String(op.symbol||'').toUpperCase(),quantity=positive(op.quantity),buyPrice=positive(op.buy_price);
    const currentPrice=positive(a.prices[symbol]);
    const invested=quantity&&buyPrice?quantity*buyPrice:null;
    const currentValue=quantity&&currentPrice?quantity*currentPrice:null;
    open.push({symbol,account:a.name,robotId:Number(op.robot_id||1),quantity,buyPrice,currentPrice,invested,currentValue,pnlUsdt:invested!==null&&currentValue!==null?currentValue-invested:null});
  }
  if(realizedUnknown24h&&closed24h===0)realized24h=null;
  if(realizedUnknown7d&&realized7d===0)realized7d=null;
  const knownOpen=open.filter(o=>o.pnlUsdt!==null);
  const unrealized=hasOps?(open.length===0?0:knownOpen.length?knownOpen.reduce((s,o)=>s+o.pnlUsdt,0):null):null;
  return {userName,plan,robots,accounts:results.map(a=>({id:a.id,name:a.name,issue:a.issue,totalUsdt:a.balance?.totalUsdt??null,freeUsdt:a.balance?.freeUsdt??null,unpriced:a.balance?.unpriced||[]})),
    totalUsdt,totalBrl,freeEquivalent,freeUsdt,balanceComplete,accountCount:accounts.length,accountsRead:read.length,unpricedCount:read.reduce((s,a)=>s+a.balance.unpriced.length,0),operationsAvailable:hasOps,open,openCount:hasOps?open.length:null,unrealized,unrealizedComplete:hasOps&&knownOpen.length===open.length,realized24h,realized7d,realizedUnknown24h,realizedUnknown7d,closed24h,wins24h,losses24h,buys24h,sells24h,market:{btc24h:results.find(a=>a.btc24h!==null)?.btc24h??null,eth24h:results.find(a=>a.eth24h!==null)?.eth24h??null},generatedAt:new Date(now).toISOString()};
}
function formatNotificationSummary(r,{teste=false}={}){
  const money=v=>roundCurrency(v,'USD'),partial=r.balanceComplete?'':' (parcial)';
  const pct=v=>v==null?'n/d':(v>=0?'+':'')+v.toFixed(2)+'%';
  const active=r.robots.filter(x=>x.running).length;
  const l=[];
  if(r.accountCount===0)l.push('Nenhuma API Binance cadastrada.');
  else if(!r.accountsRead)l.push('⚠️ Saldo indisponível: não foi possível consultar as APIs.');
  else l.push('💰 Patrimônio Binance: '+money(r.totalUsdt)+(r.totalUsdt!==null?partial:'')+(r.totalBrl!==null?' · '+roundCurrency(r.totalBrl,'BRL'):''));
  l.push('🤖 Robôs: '+active+'/'+r.robots.length+' ativos · Abertas: '+(r.openCount??'n/d'));
  l.push('📈 Realizado 24h: '+signed(r.realized24h)+(r.realizedUnknown24h?' (parcial)':'')+' · P/L aberto: '+signed(r.unrealized)+(r.unrealized!==null&&!r.unrealizedComplete?' (parcial)':''));
  if(r.accountsRead)l.push('💵 Livre (equiv.): '+money(r.freeEquivalent)+partial+' · USDT livre: '+money(r.freeUsdt));
  if(r.accountCount&&(!r.balanceComplete||r.totalBrl===null))l.push('⚠️ APIs consultadas: '+r.accountsRead+'/'+r.accountCount+(r.unpricedCount?' · '+r.unpricedCount+' ativos sem cotação':'')+(r.totalBrl===null?' · BRL indisponível':''));
  if(!r.operationsAvailable)l.push('⚠️ Histórico de operações indisponível.');
  else l.push('7 dias realizados: '+signed(r.realized7d)+(r.realizedUnknown7d?' (parcial)':'')+' · Compras/vendas 24h: '+r.buys24h+'/'+r.sells24h);
  for(const a of r.accounts.slice(0,4))l.push('🏦 '+String(a.name).slice(0,35)+': '+money(a.totalUsdt)+(a.issue?' · '+a.issue:''));
  for(const o of r.open.slice(0,4))l.push('🪙 '+o.symbol+' · '+signed(o.pnlUsdt));
  if(r.external){
    const extra=r.external;
    l.push('Outras corretoras: '+(extra.totalUsdt==null?'saldo indisponível':money(extra.totalUsdt)+(extra.complete?'':' (parcial)'))+' · '+extra.readCount+'/'+extra.activeCount+' APIs lidas · saldo em moedas, não equity de derivativos');
    for(const a of extra.accounts.filter(a=>a.active).slice(0,4))l.push(String(a.exchange).toUpperCase()+' · '+String(a.name).slice(0,30)+': '+money(a.totalUsdt)+(a.issue?' · '+a.issue:''));
  }
  if(r.externalUnavailable)l.push('Outras corretoras: consulta indisponível.');
  l.push('BTC '+pct(r.market.btc24h)+' · ETH '+pct(r.market.eth24h));
  l.push('Plano: '+r.plan+' · '+new Date(r.generatedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+(teste?' · Teste':''));
  return l.join('\n');
}
module.exports={pairRate,assetRate,calculateBalances,buildSummary,formatNotificationSummary};
