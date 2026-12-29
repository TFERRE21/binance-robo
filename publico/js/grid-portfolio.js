(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GridPortfolio=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const active=s=>s.config?.mode==='real'?['RUNNING','STOPPING','REVIEW'].includes(s.status):s.status==='RUNNING';
 const sum=(rows,k)=>rows.reduce((a,s)=>a+(typeof s[k]==='number'&&Number.isFinite(s[k])?s[k]:0),0);
 const mode=s=>s.config?.mode==='real'?'real':'paper';
 function totals(rows){const open=rows.filter(active),capital=open.reduce((a,s)=>a+Number(s.config.capital||0),0),pnl=sum(open,'pnl');return {count:open.length,capital,pnl,realized:sum(open,'realized'),roi:capital?100*pnl/capital:0};}
 const num=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
 const cash=(v,fx)=>Number.isFinite(v)&&fx>0?(v*fx).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'R$ —';
 const percent=v=>(v>0?'+':'')+num(v)+'%';
 const statuses={RUNNING:'Em execução',STOPPING:'Encerrando',REVIEW:'Requer conferência'};
 function render(node,rows,{selected,fx,onSelect,disabled=false,modeFilter=null}={}){
  node.replaceChildren();const list=rows.filter(active).filter(s=>!modeFilter||mode(s)===modeFilter);
  const el=(tag,t,cls)=>{const x=document.createElement(tag);x.textContent=t||'';if(cls)x.className=cls;return x;};
  if(!list.length){node.append(el('p','Nenhum grid ativo neste modo.','gp-muted'));return;}
  for(const kind of ['real','paper']){
   const group=list.filter(s=>mode(s)===kind);if(!group.length)continue;
   const total=totals(group),section=el('section','','gp-mode'),head=el('div','','gp-head');
   head.append(el('strong',(kind==='real'?'Real':'Simulação')+' · '+total.count+' ativo(s)'),el('span','Capital: '+cash(total.capital,fx)+' · '+num(total.capital)+' USDT','gp-muted'),el('strong',cash(total.pnl,fx)+' · '+percent(total.roi),total.pnl>0?'gp-positive':total.pnl<0?'gp-negative':''),el('span','Realizado: '+cash(total.realized,fx),'gp-muted'));
   const cards=el('div','','gp-cards');
   for(const s of group){
    const card=el('button','','gp-card');card.type='button';card.disabled=disabled;card.setAttribute('aria-pressed',String(s.id===selected));card.onclick=()=>onSelect?.(s.id);
    card.append(el('b',s.config.symbol.replace(/USDT$/,'/USDT')),el('small',(s.accountName?s.accountName+' · ':'')+(s.config.lab?'Laboratório · ':'')+(statuses[s.status]||s.status),'gp-muted'),el('strong',cash(s.pnl,fx)+' · '+percent(s.roi),s.pnl>0?'gp-positive':s.pnl<0?'gp-negative':''),el('small','Capital: '+cash(s.config.capital,fx)+' · '+num(s.config.capital)+' USDT','gp-muted'));
    cards.append(card);
   }
   section.append(head,cards);node.append(section);
  }
 }
 return {active,mode,totals,render};
});
