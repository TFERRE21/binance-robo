/* Pure sizing for the Spot buy form. Never submits orders. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.cpSpotAllocation=api;
})(globalThis,function(){
  'use strict';
  const SCALE=10n**18n;
  function units(value){
    const s=String(value??'').trim().replace(',','.');
    if(!/^\d{1,30}(?:\.\d{1,18})?$/.test(s))return null;
    const [a,b='']=s.split('.');
    return BigInt(a)*SCALE+BigInt(b.padEnd(18,'0'));
  }
  function text(n){
    const f=String(n%SCALE).padStart(18,'0').replace(/0+$/,'');
    return String(n/SCALE)+(f?'.'+f:'');
  }
  const floor=(n,step)=>step>0n?n-n%step:n;
  const cap=(n,max)=>max>0n&&n>max?max:n;
  const min=(n,bound)=>bound>0n&&n<bound;
  const cost=(price,qty)=>(price*qty+SCALE-1n)/SCALE;
  function context({type,pair,balance,price,last}){
    const free=units(balance);
    if(!pair||free===null||!['MARKET','LIMIT'].includes(type)||!pair[type==='LIMIT'?'limit':'market'])return {error:'Consulte o saldo disponível para usar a barra.'};
    if(free===0n)return {error:'Não há saldo livre para comprar.'};
    const step=units(pair.step);
    if(!(step>0n))return {error:'Incremento de quantidade indisponível.'};
    if(type==='MARKET'){
      const quoteStep=pair.quoteStep==null?1n:units(pair.quoteStep);
      if(quoteStep===null)return {error:'Incremento de valor indisponível.'};
      return {free,step,quoteStep,last:units(last),pair,market:true};
    }
    const p=units(price),tick=units(pair.tick);
    if(!(p>0n))return {error:'Informe o preço limite para usar a barra.'};
    if((tick>0n&&p%tick!==0n)||min(p,units(pair.minPrice))||cap(p,units(pair.maxPrice))!==p)return {error:'Ajuste o preço limite aos incrementos e limites da corretora.'};
    return {free,step,price:p,pair,market:false};
  }
  function select(input,pct){
    const c=context(input);
    if(c.error)return c;
    if(!Number.isInteger(pct)||pct<0||pct>100)return {error:'Percentual inválido.'};
    const {free,step,pair}=c;
    const target=free*BigInt(pct)/100n;
    let value,used;
    if(c.market){
      let available=cap(target,units(pair.maxMarketCost));
      if(c.last>0n&&units(pair.marketMaxQty)>0n)available=cap(available,units(pair.marketMaxQty)*c.last/SCALE);
      used=value=floor(available,c.quoteStep);
    }else{
      const available=cap(target,units(pair.maxCost));
      value=floor(cap(available*SCALE/c.price,units(pair.maxQty)),step);
      used=cost(c.price,value);
    }
    return {value:text(value),used:text(used),adjusted:used!==target};
  }
  function describe(input,value){
    const c=context(input);
    if(c.error)return c;
    const n=units(value);
    const used=n===null?0n:c.market?n:cost(c.price,n);
    let warning='';
    if(n!==null&&n>0n){
      if(used>c.free)warning='Valor acima do saldo disponível.';
      else if(c.market){
        const qty=c.last>0n?floor(n*SCALE/c.last,c.step):null;
        if(min(n,units(c.pair.minMarketCost))||(qty!==null&&(qty===0n||min(qty,units(c.pair.marketMinQty||c.pair.minQty)))))warning='Abaixo do mínimo negociável.';
      }else if(min(n,units(c.pair.minQty))||min(used,units(c.pair.minCost)))warning='Abaixo do mínimo negociável.';
    }else if(n===0n)warning='Ajuste o percentual ou informe um valor acima de zero.';
    const basis=Number((used*1000n+c.free/2n)/c.free)/10;
    return {used:text(used),percent:basis,warning};
  }
  return {context,select,describe};
});
