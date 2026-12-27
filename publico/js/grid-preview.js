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
  // Classifies capital compatibility only, never expected market returns or trading permission.
  // Keep the real engine's reserves: 2% capital, >=1% buy fee buffer, 2% base
  // reduction in the estimated sale. Integer increments avoid false positives on minimums.
  const SCALE=10n**18n;
  function decimal(value){
    const v=String(value);
    if(!/^\d+(?:\.\d{1,18})?$/.test(v))throw Error('Filtro de negociação indisponível.');
    const [a,b='']=v.split('.');return BigInt(a)*SCALE+BigInt(b.padEnd(18,'0'));
  }
  function quantize(value,increment){
    if(!Number.isFinite(value)||value<=0||increment<=0n)throw Error('Quantidade ou preço não negociável.');
    const v=decimal(value.toFixed(18));return v-v%increment;
  }
  const asNumber=v=>Number(String(v/SCALE)+'.'+String(v%SCALE).padStart(18,'0'));
  const result=(status,reason)=>({status,reason});
  function capitalFor(free,requested){
    if(free===null||free===undefined||free===''||!Number.isFinite(Number(free))||Number(free)<0)return null;
    if(!Number.isFinite(requested)||requested<0)return null;
    try{const freeCents=decimal(String(free))/(SCALE/100n);
      return Math.min(Number(freeCents)/100,requested,1000000);
    }catch(_){return null;}
  }
  function affordability(c,p,capital,price=Number(p?.price)){
    if(!p||capital===null||!Number.isFinite(capital))return result('unknown','Saldo ou dados de mercado não confirmados.');
    if(capital<10)return result('insufficient','Capital disponível abaixo do mínimo de 10 USDT do grid.');
    if(!Number.isInteger(c.grids)||c.grids<2||c.grids>20)return result('insufficient','Grid real aceita de 2 a 20 níveis.');
    if(p.limit===false)return result('insufficient','Par sem ordens limite Spot.');
    if(p.limit!==true||!Number.isFinite(price)||price<=0||!p.tick||!p.step||p.minQty==null||p.minCost==null)return result('unknown','Cotação ou filtros Binance não confirmados.');
    const e=estimate({...c,capital,stopPrice:0,targetPrice:0,trail:0},price);
    if(e.error||e.outside||e.slots.length!==c.grids)return result('insufficient',e.error||'Faixa de preços incompatível com a cotação.');
    try{
      const tick=decimal(p.tick),step=decimal(p.step),minQty=decimal(p.minQty),maxQty=decimal(p.maxQty||'0'),minPrice=decimal(p.minPrice||'0'),maxPrice=decimal(p.maxPrice||'0'),minCost=decimal(p.minCost),maxCost=decimal(p.maxCost||'0'),fee=c.fee/100;
      const cap=capital*.98/c.grids;
      const bounds=(x,min,max)=>x>=min&&(!max||x<=max);
      for(const slot of e.slots){
        const low=quantize(slot.low,tick),high=quantize(slot.high,tick);
        if(low<=0n||high<=low||asNumber(high)/asNumber(low)<=(1+fee)/(1-fee))return result('insufficient','Espaçamento insuficiente após arredondamento de preços.');
        const buy=quantize(cap/asNumber(low)/(1+Math.max(fee,.01)),step);
        if(buy<=0n)return result('insufficient','Capital por grid abaixo da quantidade mínima.');
        const sell=quantize(asNumber(buy)*.98,step);
        if(sell<=0n)return result('insufficient','Capital por grid abaixo da quantidade mínima.');
        if(!bounds(low,minPrice,maxPrice)||!bounds(high,minPrice,maxPrice))return result('insufficient','Faixa fora dos limites de preço da Binance.');
        if(!bounds(buy,minQty,maxQty)||!bounds(sell,minQty,maxQty))return result('insufficient','Quantidade por grid fora dos limites da Binance.');
        const buyCost=(buy*low+SCALE-1n)/SCALE,sellCost=sell*high/SCALE;
        if(!bounds(buyCost,minCost,maxCost)||!bounds(sellCost,minCost,maxCost))return result('insufficient','Valor por ordem fora dos limites Binance (mínimo '+asNumber(minCost)+' USDT).');
      }
      return result('eligible','Capital compatível com os limites estimados de compra e venda.');
    }catch(_){return result('unknown','Não foi possível validar todos os incrementos e filtros.');}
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
  function topGainers(classified,onlyCompatible=false){
    return classified.filter(({p,fit})=>Number.isFinite(p.change)&&p.change>0&&Number.isFinite(Number(p.price))&&Number(p.price)>0&&(!onlyCompatible||fit.status==='eligible'))
      .sort((a,b)=>b.p.change-a.p.change||a.p.base.localeCompare(b.p.base)).slice(0,6);
  }
  // Read-only attribution using the same cash, cost and net quantity as the real engine.
  // A completed slot's residual dust is moved to the session, not attributed to
  // a level; the aggregate portfolio and per-level totals can therefore differ.
  function levelResult(slot,price){
    const num=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
    const budget=num(slot?.budget),cash=num(slot?.cash),qty=num(slot?.qty),cost=num(slot?.cost),mark=num(price),order=slot?.order;
    const knownStatuses=['NEW','PENDING_CANCEL','PARTIALLY_FILLED','FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED'];
    const partial=!!order&&(['PARTIALLY_FILLED','FILLED'].includes(order.status)||num(order.filled)>0);
    const uncertain=!!order&&(!order.id||!knownStatuses.includes(order.status));
    const pending=partial||uncertain;
    const unknown={value:null,roi:null,openValue:null,openRoi:null,state:'unknown',pending,partial};
    if(budget===null||budget<=0||cash===null||cash< -1e-7||qty===null||qty<0||(qty>0&&(mark===null||mark<=0)))return unknown;
    const hasPosition=qty>0,epsilon=Math.max(1e-10,budget*1e-12);
    const reconciled=hasPosition||Math.abs(cash-budget)>epsilon||num(slot?.lastOrder?.filled)>0;
    if(!reconciled)return {...unknown,state:pending?'pending':'waiting'};
    const raw=cash+qty*(mark??0)-budget,roi=100*raw/budget;
    if(!Number.isFinite(raw)||!Number.isFinite(roi))return unknown;
    const value=Math.abs(raw)<=epsilon?0:raw;
    let openValue=null,openRoi=null;
    if(hasPosition&&cost!==null&&cost>0){
      openValue=qty*mark-cost;openRoi=100*openValue/cost;
      if(!Number.isFinite(openValue)||!Number.isFinite(openRoi)){openValue=null;openRoi=null;}
      else if(Math.abs(openValue)<=Math.max(1e-10,cost*1e-12)){openValue=0;openRoi=0;}
    }
    return {value,roi:value===0?0:roi,openValue,openRoi,state:hasPosition?'open':'closed',pending,partial};
  }
  // Read-only view of the real session journal. Forecast quantities are deliberately
  // estimates before exchange lot rounding; order quantities/IDs come from the journal.
  function realOrderRows(s){
    if(s?.config?.mode!=='real'||!Array.isArray(s.slots))return [];
    const valid=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0;
    const price=s.price,fee=s.config.fee,running=s.status==='RUNNING';
    const states={NEW:['open','Aberta na Binance'],PARTIALLY_FILLED:['partial','Parcialmente executada'],PENDING_CANCEL:['open','Cancelamento pendente'],FILLED:['filled','Executada · conciliando'],CANCELED:['terminal','Cancelada'],EXPIRED:['terminal','Expirada'],EXPIRED_IN_MATCH:['terminal','Expirada'],REJECTED:['terminal','Recusada']};
    return s.slots.map((slot,i)=>{
      const o=slot.order||null,last=slot.lastOrder||null;
      const side=o?.side||(slot.phase==='WAIT_SELL'?'SELL':'BUY'),buyPrice=slot.buyPrice??slot.low,sellPrice=slot.sellPrice??slot.high;
      const limit=o?.price??(side==='SELL'?sellPrice:buyPrice);
      let kind='inactive',status=s.status==='STOPPING'?'Encerrando':s.status==='REVIEW'?'Em revisão · sem novos envios':'Inativa',quantity=null,filled=null,estimated=false;
      if(o){
        [kind,status]=o.id?(states[o.status]||['pending','Status não reconhecido · confira Binance']):['pending','Envio sem confirmação'];
        quantity=valid(o.quantity)?o.quantity:null;
        filled=valid(o.filled)?o.filled:kind==='filled'?quantity:o.id&&o.status==='NEW'?0:null;
      }else if(running){
        kind='planned';
        status=side==='SELL'?'Venda prevista · aguardando envio':!valid(price)||Number(price)<=0?'Aguardando cotação':Number(price)>Number(buyPrice)?'Compra prevista · aguardando envio':'Aguardando preço acima do nível';
        if(valid(limit)&&Number(limit)>0&&valid(fee)&&valid(slot.qty)&&valid(slot.cash)&&valid(slot.budget)){
          const q=side==='SELL'?Number(slot.qty)*.99:Math.min(Number(slot.cash),Number(slot.budget))/Number(limit)/(1+Math.max(Number(fee),.01));
          if(q>0&&Number.isFinite(q)){quantity=q;estimated=true;}
        }
      }
      const amount=valid(limit)&&quantity!==null?Number(limit)*Number(quantity):null;
      const previous=last?{id:last.id,side:last.side,status:states[last.status]?.[1]?.replace(' · conciliando','')||'Status não reconhecido',kind:states[last.status]?.[0]||'pending',filled:valid(last.filled)?last.filled:null}:null;
      return {index:Number.isInteger(slot.index)?slot.index:i,buyPrice,sellPrice,side,kind,status,quantity,filled,estimated,limit,amount,orderId:o?.id||null,clientId:o?.clientId||null,previous,result:s.exit?{value:null,roi:null,openValue:null,openRoi:null,state:'global-exit',pending:false,partial:false}:levelResult(slot,price)};
    }).sort((a,b)=>b.index-a.index);
  }
  return {estimate,normalizeCandles,capitalFor,affordability,topGainers,realOrderRows,levelResult};
});
