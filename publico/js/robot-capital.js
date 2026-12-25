/* Shared Spot capital allocation: used by the engine and configuration preview. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.RobotCapital=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const FEE_BUFFER=0.01;
  const positive=v=>Number.isFinite(Number(v))?Math.max(0,Number(v)):0;
  function floor(value,precision=8){
    const p=Number.isInteger(precision)?Math.max(0,Math.min(8,precision)):8;
    const factor=10**p;
    return Math.floor(positive(value)*factor)/factor;
  }
  function spotBalances(balances){
    const sum=(asset,field)=>(balances||[]).filter(b=>String(b.asset||'').toUpperCase()===asset).reduce((total,b)=>total+positive(b[field]),0);
    return {freeUsdt:sum('USDT','free'),lockedUsdt:sum('USDT','locked'),ldUsdt:sum('LDUSDT','free')+sum('LDUSDT','locked')};
  }
  function allocate({freeUsdt,reservedOtherUsdt=0,openExposure=0,openCount=0,operations,entryPercent,capitalLimit,precision=8}){
    const free=positive(freeUsdt),reserved=positive(reservedOtherUsdt),exposure=positive(openExposure);
    const count=Number.isInteger(Number(operations))&&Number(operations)>0?Number(operations):0;
    const opened=Math.floor(positive(openCount));
    const eligible=Math.max(0,free-reserved);
    const capital=Math.min(eligible+exposure,capitalLimit==null?Infinity:positive(capitalLimit));
    const rate=Math.min(1-FEE_BUFFER,positive(entryPercent)/100);
    const feeReserve=capital*FEE_BUFFER;
    const budget=floor(capital*rate,precision);
    const retained=Math.max(0,capital-budget);
    const perOperation=count?floor(budget/count,precision):0;
    const remaining=Math.max(0,budget-exposure);
    const available=Math.max(0,eligible-retained);
    const nextOrder=count>opened?floor(Math.min(perOperation,remaining,available),precision):0;
    return {freeUsdt:free,reservedOtherUsdt:reserved,eligibleUsdt:eligible,openExposure:exposure,openCount:opened,operations:count,capital,budget,feeReserve,retained,perOperation,nextOrder};
  }
  return {FEE_BUFFER,spotBalances,allocate,floor};
});
