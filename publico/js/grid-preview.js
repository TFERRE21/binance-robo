/* Pure view model for the Grid Spot configuration panel. No private trading API. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GridPreview=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  function estimate(c,price){
    const fixed=c.rangeMode==='price',lower=fixed?c.rangeLow:Number.isFinite(price)&&price>0?price*(1-c.down/100):null,
      upper=fixed?c.rangeHigh:Number.isFinite(price)&&price>0?price*(1+c.up/100):null;
    const rangeValid=Number.isFinite(lower)&&Number.isFinite(upper)&&lower>0&&upper>lower;
    const countValid=Number.isInteger(c.grids)&&c.grids>=2&&c.grids<=100;
    const capitalValid=Number.isFinite(c.capital)&&c.capital>=10&&c.capital<=1000000;
    const feesValid=Number.isFinite(c.fee)&&c.fee>=0&&c.fee<=1;
    const percentValid=fixed||(c.down>=.5&&c.down<=50&&c.up>=.5&&c.up<=100);
    const step=rangeValid&&countValid?(upper-lower)/c.grids:null,fee=c.fee/100;
    // Percentage spacing can be checked without a quote, exactly as the engine does.
    const basis=fixed?lower:100-c.down,top=fixed?upper:100+c.up;
    const width=countValid&&percentValid&&Number.isFinite(basis)&&basis>0&&Number.isFinite(top)&&top>basis?(top-basis)/c.grids:null;
    const net=den=>((1+width/den)*(1-fee)/(1+fee)-1)*100;
    const minYield=width!==null&&feesValid?net(top-width):null,maxYield=width!==null&&feesValid?net(basis):null;
    const outside=rangeValid&&Number.isFinite(price)&&price>0&&(price<=lower||price>=upper);
    let error='';
    if(!capitalValid)error='Investimento virtual entre 10 e 1.000.000 USDT.';
    else if(!countValid)error='Informe de 2 a 100 grids inteiros.';
    else if(!feesValid)error='Taxa de 0% a 1% por ordem.';
    else if(!percentValid||fixed&&!rangeValid)error='Informe uma faixa de preço válida.';
    else if(minYield!==null&&minYield<=0)error='Espaçamento insuficiente para cobrir as duas taxas por ciclo.';
    else if(c.trail>0&&c.trailStart<=0)error='Informe um lucro de ativação positivo para proteção de recuo.';
    const slots=[];
    if(step!==null&&rangeValid)for(let i=0;i<c.grids;i++){
      const low=lower+i*step,high=lower+(i+1)*step;
      slots.push({low,high,side:Number.isFinite(price)&&price>0?(high>price&&low>=price-step*1e-8?'SELL':'BUY'):null});
    }
    return {lower,upper,step,perGrid:capitalValid&&countValid?c.capital/c.grids:null,minYield,maxYield,outside,error,slots,
      marker:rangeValid&&Number.isFinite(price)&&price>0?Math.max(0,Math.min(100,(price-lower)/(upper-lower)*100)):null};
  }
  function normalizeCandles(rows){
    if(!Array.isArray(rows))return [];
    const result=new Map();
    for(const row of rows){
      if(!Array.isArray(row)||row.length<5)continue;
      const [time,open,high,low,close]=row.slice(0,5).map(Number);
      if(!Number.isSafeInteger(time)||time<=0||![open,high,low,close].every(v=>Number.isFinite(v)&&v>0)||high<Math.max(open,close,low)||low>Math.min(open,close))continue;
      result.set(time,{time,open,high,low,close});
    }
    return [...result.values()].sort((a,b)=>a.time-b.time).slice(-96);
  }
  return {estimate,normalizeCandles};
});
