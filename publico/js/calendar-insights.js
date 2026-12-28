(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CalendarInsights=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const result=x=>x&&Number(x.closed)>0&&x.feeUnknown===0&&Number.isFinite(x.estimatedNet)?x.estimatedNet:null;
 function highlights(rows){
  const known=rows.filter(r=>result(r)!==null),best=known.filter(r=>result(r)>0).sort((a,b)=>result(b)-result(a))[0]||null,worst=known.filter(r=>result(r)<0).sort((a,b)=>result(a)-result(b))[0]||null;
  return {positive:known.filter(r=>result(r)>0).length,negative:known.filter(r=>result(r)<0).length,flat:known.filter(r=>result(r)===0).length,partial:rows.length-known.length,best,worst};
 }
 function csv(data){
  const native=data.scope==='binance',fx=Number.isFinite(data.brlRate)?data.brlRate:null;
  const cell=v=>'"'+(v==null?'':String(v).replace(/"/g,'""'))+'"',n=v=>v!=null&&Number.isFinite(v)?String(v).replace('.',','):'';
  const header=['Data (Brasília)','Origem','Operações fechadas','Com resultado registrado',native?'Resultado líquido estimado (USDT)':'Resultado registrado (USDT)','Resultado convertido (BRL; câmbio atual)','Retorno sobre custo (%)','Taxas estimadas (USDT)','Câmbio atual BRL/USDT','Cobertura'];
  const rows=data.daily.map(r=>{const v=result(r);return [r.day,data.scope,r.closed,r.known,n(v),n(v===null||fx===null?null:v*fx),n(v===null?null:r.estimatedReturn),n(native&&v!==null?r.estimatedFee:null),n(fx),v===null?'Incompleto':'Completo no registro'];});
  return '\uFEFF'+[header,...rows].map(row=>row.map(cell).join(';')).join('\r\n');
 }
 return {result,highlights,csv};
});
