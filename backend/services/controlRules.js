'use strict';
// Pure rules; intentionally no broker credentials, database or side effects.
const number=v=>typeof v==='number'||(typeof v==='string'&&v.trim()!=='')?Number(v):null;
const fail=message=>Object.assign(Error(message),{safe:true,status:400});
function bounded(v,min,max,label){const n=number(v);if(n===null||!Number.isFinite(n)||n<min||n>max)throw fail(label+' inválido.');return n;}
function cap(v,label){if(v===null||v===''||v===0||v==='0')return null;return bounded(v,.01,1e9,label);}
function validateRisk(b){if(typeof b?.paused!=='boolean')throw fail('Informe se as novas compras estão pausadas.');const maxEntry=cap(b.maxEntry,'Valor máximo por ordem'),maxExposure=cap(b.maxExposure,'Exposição máxima');if(maxEntry!==null&&maxExposure!==null&&maxEntry>maxExposure)throw fail('O limite por ordem não pode superar o limite de exposição.');return {paused:b.paused,maxEntry,maxExposure,...(Object.hasOwn(b,'maxDailyLoss')?{maxDailyLoss:cap(b.maxDailyLoss,'Limite de perda diária')}: {})};}
function riskReason(policy,amount,exposure){
  if(!policy)return null;
  if(policy.paused===true)return 'Proteção de risco: novas compras automatizadas pausadas.';
  if(policy.maxEntry!=null&&(!(Number.isFinite(amount)&&amount>0)||amount>Number(policy.maxEntry)+1e-8))return 'Proteção de risco: valor da compra acima do limite por ordem ou inválido.';
  if(policy.maxExposure!=null&&(!(Number.isFinite(exposure)&&exposure>=0&&Number.isFinite(amount)&&amount>0)||exposure+amount>Number(policy.maxExposure)+1e-8))return 'Proteção de risco: exposição registrada acima do limite ou não confirmada.';
  return null;
}
function dailyRiskReason(limit,day){
 if(limit==null)return null;
 if(!day||day.unknown>0||!Number.isFinite(day.result))return 'Proteção de risco: resultado diário não confirmado; novas compras aguardando.';
 if(day.result<=-Number(limit))return 'Proteção de risco: limite de perda diária registrada atingido.';
 return null;
}
function validateGoal(b){const currency=String(b?.currency||'');if(!['BRL','USDT'].includes(currency))throw fail('Moeda da meta inválida.');return {currency,target:bounded(b.target,.01,1e9,'Meta mensal')};}
function validateAlert(b){const symbol=String(b?.symbol||'').trim().toUpperCase();if(!/^[A-Z0-9]{2,25}USDT$/.test(symbol))throw fail('Informe um par Spot com USDT, por exemplo BTCUSDT.');const direction=b.direction;if(!['above','below'].includes(direction))throw fail('Condição do alerta inválida.');return {symbol,direction,target:bounded(b.target,1e-12,1e10,'Preço alvo')};}
function alertReached(rule,price){const p=number(price),t=number(rule.target);return p!==null&&t!==null&&Number.isFinite(p)&&Number.isFinite(t)&&p>0&&t>0&&(rule.direction==='above'?p>=t:rule.direction==='below'?p<=t:false);}
function monthRange(value){if(typeof value!=='string'||!/^20\d\d-(0[1-9]|1[0-2])$/.test(value))throw fail('Mês inválido.');const [y,m]=value.split('-').map(Number);return {month:value,start:value+'-01',next:new Date(Date.UTC(y,m,1)).toISOString().slice(0,10),days:new Date(Date.UTC(y,m,0)).getUTCDate()};}
function localMonth(now=new Date()){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(now);return parts.find(x=>x.type==='year').value+'-'+parts.find(x=>x.type==='month').value;}
function safeRank(robots){return robots.filter(r=>r.closed>0&&r.feeUnknown===0&&Number.isFinite(r.estimatedNet)).slice().sort((a,b)=>b.estimatedNet-a.estimatedNet||b.closed-a.closed);}
function commission(base,rate){const cents=Math.round(bounded(base,.01,1e7,'Pagamento')*100),pct=bounded(rate,.01,100,'Percentual');return Math.round(cents*pct/100)/100;}
module.exports={bounded,validateRisk,riskReason,dailyRiskReason,validateGoal,validateAlert,alertReached,monthRange,localMonth,safeRank,commission};
