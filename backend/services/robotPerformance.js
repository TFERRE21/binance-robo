const numeric=v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;
const PERIODS=[1,7,30,90];
function parseDays(value,fallback=30){const d=Number(value);return PERIODS.includes(d)?d:fallback;}
function mapMetric(r){
  const count=Number(r.closed_count||0),known=Number(r.known_count||0),wins=Number(r.wins||0),losses=Number(r.losses||0);
  const rated=Number(r.rated_count||0),cost=numeric(r.cost_usdt),ratedPnl=numeric(r.rated_pnl);
  return {closed:count,known,unknown:count-known,wins,losses,breakeven:known-wins-losses,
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
function reportCsv(rows){
  const cols=['ID','Conta','Robô','Moeda','Status','Abertura (UTC)','Fechamento (UTC)','Quantidade','Preço compra','Preço venda','Resultado bruto (USDT)','Motivo'];
  const toDate=v=>v?new Date(v).toISOString():'';
  return '\uFEFF'+[cols.map(csvCell).join(';'),...rows.map(r=>[r.id,r.account_name,r.robot_id,r.symbol,r.status,toDate(r.opened_at),toDate(r.closed_at),numeric(r.quantity),numeric(r.buy_price),numeric(r.close_price),numeric(r.result_usdt),r.close_reason].map(csvCell).join(';'))].join('\r\n');
}
// Reutilizado nas consultas de períodos e por robô. Somente operações registradas como fechadas.
const metricsSql=`
  COUNT(*) FILTER (WHERE o.id IS NOT NULL AND UPPER(o.status)='CLOSED')::int AS closed_count,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL)::int AS known_count,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt>0)::int AS wins,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt<0)::int AS losses,
  SUM(o.result_usdt) FILTER (WHERE UPPER(o.status)='CLOSED') AS gross_pnl,
  COUNT(*) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL AND o.quantity>0 AND o.buy_price>0)::int AS rated_count,
  SUM(o.quantity*o.buy_price) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL AND o.quantity>0 AND o.buy_price>0) AS cost_usdt,
  SUM(o.result_usdt) FILTER (WHERE UPPER(o.status)='CLOSED' AND o.result_usdt IS NOT NULL AND o.quantity>0 AND o.buy_price>0) AS rated_pnl,
  COUNT(*) FILTER (WHERE UPPER(o.status)='OPEN')::int AS open_count`;
module.exports={parseDays,mapMetric,reportCsv,metricsSql};
