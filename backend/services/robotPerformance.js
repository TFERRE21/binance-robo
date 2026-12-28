const numeric=v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;
const PERIODS=[1,7,30,90];
function parseDays(value,fallback=30){const d=Number(value);return PERIODS.includes(d)?d:fallback;}
function feeRate(value){const n=numeric(value);return n!==null&&n>=0&&n<=2?n:0.1;}
function estimateTrade(r,fee=.1){
  const gross=numeric(r.result_usdt),q=numeric(r.quantity),buy=numeric(r.buy_price),sell=numeric(r.close_price);
  if(String(r.status).toUpperCase()!=='CLOSED'||gross===null||!(q>0)||!(buy>0)||!(sell>0))return {estimatedFee:null,estimatedNet:null,estimatedReturn:null};
  const cost=q*buy,estimatedFee=q*(buy+sell)*feeRate(fee)/100;
  return {estimatedFee,estimatedNet:gross-estimatedFee,estimatedReturn:(gross-estimatedFee)*100/cost};
}
function mapMetric(r,fee=.1){
  const count=Number(r.closed_count||0),known=Number(r.known_count||0),wins=Number(r.wins||0),losses=Number(r.losses||0);
  const rated=Number(r.rated_count||0),cost=numeric(r.cost_usdt),ratedPnl=numeric(r.rated_pnl);
  const feeSample=Number(r.fee_count||0),feeVolume=numeric(r.fee_volume),feePnl=numeric(r.fee_pnl),feeCost=numeric(r.fee_cost);
  const estimatedFee=feeSample&&feeVolume!==null?feeVolume*feeRate(fee)/100:count===0?0:null;
  const estimatedNet=estimatedFee!==null&&feePnl!==null?feePnl-estimatedFee:count===0?0:null;
  return {feeSample,feeUnknown:count-feeSample,estimatedFee,estimatedNet,estimatedReturn:feeCost>0&&estimatedNet!==null?estimatedNet/feeCost*100:null,closed:count,known,unknown:count-known,wins,losses,breakeven:known-wins-losses,
    grossPnl:known?numeric(r.gross_pnl):count===0?0:null,
    winRate:known?wins*100/known:null,capitalCost:cost,
    grossReturn:cost>0&&ratedPnl!==null&&rated>0?ratedPnl/cost*100:null,
    returnSample:rated,open:Number(r.open_count||0)};
}
function csvCell(value){
  let s=value==null?'':String(value);
  // Campos de texto de contas não podem virar fórmulas ao abrir no Excel.
  if(typeof value==='string'&&/^[\s]*[=+\-@]/.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
}
function reportCsv(rows,fee=.1){
  const cols=['ID','Conta','Robô','Moeda','Status','Abertura (UTC)','Fechamento (UTC)','Quantidade','Preço compra','Preço venda','Resultado bruto (USDT)','Taxa estimada por lado (%)','Taxas estimadas (USDT)','Resultado líquido estimado (USDT)','Retorno líquido estimado (%)','Motivo'];
  const toDate=v=>v?new Date(v).toISOString():'';
  return '\uFEFF'+[cols.map(csvCell).join(';'),...rows.map(r=>{const est=estimateTrade(r,fee);return [r.id,r.account_name,r.robot_id,r.symbol,r.status,toDate(r.opened_at),toDate(r.closed_at),numeric(r.quantity),numeric(r.buy_price),numeric(r.close_price),numeric(r.result_usdt),feeRate(fee),est.estimatedFee,est.estimatedNet,est.estimatedReturn,r.close_reason].map(csvCell).join(';');})].join('\r\n');
}
// Reutilizado nas consultas de períodos e por robô. Somente operações registradas como fechadas.
const feeEligible="UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL AND o.quantity>0 AND o.buy_price>0 AND o.close_price>0";
const metricsSql=`
  COUNT(*) FILTER (WHERE o.id IS NOT NULL AND UPPER(o.status)='CLOSED')::int AS closed_count,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL)::int AS known_count,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt>0)::int AS wins,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt<0)::int AS losses,
  SUM(o.result_usdt) FILTER (WHERE UPPER(o.status)='CLOSED') AS gross_pnl,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL AND o.quantity>0 AND o.buy_price>0)::int AS rated_count,
  SUM(o.quantity*o.buy_price) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL AND o.quantity>0 AND o.buy_price>0) AS cost_usdt,
  SUM(o.result_usdt) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL AND o.quantity>0 AND o.buy_price>0) AS rated_pnl,
  COUNT(*) FILTER (WHERE ${feeEligible})::int AS fee_count,
  SUM(o.quantity*(o.buy_price+o.close_price)) FILTER (WHERE ${feeEligible}) AS fee_volume,
  SUM(o.result_usdt) FILTER (WHERE ${feeEligible}) AS fee_pnl,
  SUM(o.quantity*o.buy_price) FILTER (WHERE ${feeEligible}) AS fee_cost,
  COUNT(*) FILTER (WHERE UPPER(o.status)='OPEN')::int AS open_count`;
module.exports={parseDays,mapMetric,reportCsv,metricsSql,feeRate,estimateTrade};
