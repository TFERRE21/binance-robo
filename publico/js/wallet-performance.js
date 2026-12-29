(function(){
 'use strict';if(window.cpDashboardPage!=='planejamento')return;
 const $=id=>document.getElementById(id),period=$('cpPerformancePeriod'),status=$('cpWalletPerfStatus'),metrics=$('cpWalletPerfMetrics'),accounts=$('cpPerformanceAccounts'),canvas=$('cpPerformanceChart');if(!period)return;
 const el=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text??'';if(cls)n.className=cls;return n;};
 const fmt=(n,c)=>n==null?'—':Number(n).toLocaleString('pt-BR',{style:'currency',currency:c==='BRL'?'BRL':'USD'}),pct=n=>n==null?'—':(n>0?'+':'')+n.toFixed(2).replace('.',',')+'%',sign=n=>n>0?'pnl-positive':n<0?'pnl-negative':'',amount=(n,c)=>n==null?'—':c==='BRL'?fmt(n,c):Number(n).toLocaleString('pt-BR',{maximumFractionDigits:2})+' USDT';
 function metric(label,value,sub,tone){const n=el('div','','cp-insight-metric');n.append(el('span',label),el('strong',value,tone),el('small',sub));return n;}
 let revision=0,last=null;
 function chart(s){const usable=s.filter(x=>x.brl!==null);canvas.hidden=usable.length<2;if(canvas.hidden)return;const w=canvas.clientWidth||500,h=150,dpr=devicePixelRatio||1;canvas.width=w*dpr;canvas.height=h*dpr;const c=canvas.getContext('2d');c.scale(dpr,dpr);
  const values=usable.map(x=>x.brl),lo=Math.min(...values),hi=Math.max(...values),span=hi-lo||1,t0=Date.parse(usable[0].day),t1=Date.parse(usable.at(-1).day),x=d=>12+(Date.parse(d)-t0)/(t1-t0||1)*(w-24),y=v=>16+(hi-v)/span*(h-45);
  c.strokeStyle='#15866e';c.lineWidth=2;c.beginPath();let previous=null;for(const r of usable){if(!previous||Date.parse(r.day)-Date.parse(previous.day)!==86400000)c.moveTo(x(r.day),y(r.brl));else c.lineTo(x(r.day),y(r.brl));c.fillStyle='#15866e';c.fillRect(x(r.day)-1,y(r.brl)-1,2,2);previous=r;}c.stroke();c.font='11px system-ui';c.fillStyle=getComputedStyle(canvas).color;c.fillText(usable[0].day.slice(5),12,h-8);const label=usable.at(-1).day.slice(5);c.fillText(label,w-c.measureText(label).width-12,h-8);
 }
 async function load(){const r=++revision;status.textContent='Consultando histórico…';metrics.replaceChildren();accounts.replaceChildren();canvas.hidden=true;try{const res=await fetch('/api/panel/controls/wallet-performance?period='+period.value,{headers:{Authorization:'Bearer '+localStorage.getItem('token')},cache:'no-store'}),d=await res.json();if(r!==revision)return;if(!res.ok||!d.success)throw Error(d.message||'Consulta indisponível.');if(!d.total){status.textContent='Nenhuma API ativa.';return;}
 const t=d.total;status.textContent=(t.from&&t.to?'Registros de '+t.from+' a '+t.to:'Sem histórico comparável')+(t.complete?'':' · cobertura parcial. Não são estimados dias sem dados.');
 metrics.append(metric('Patrimônio consolidado',amount(t.totalBrl,'BRL'),amount(t.totalUsdt,'USDT')),metric('Variação no período',amount(t.deltaBrl,'BRL'),amount(t.delta,'USDT'),sign(t.deltaBrl??t.delta)),metric('Variação percentual',pct(t.percentBrl),pct(t.percent)+' em USDT',sign(t.percentBrl??t.percent)));
 last=t.series;chart(last);
 for(const a of d.accounts){const row=el('div','','cp-wallet-performance-row');const name=el('div');name.append(el('b',a.exchange.toUpperCase()+' · '+a.name),el('small',a.from&&a.to?a.from+' a '+a.to:'Sem histórico'));row.append(name,metric('Saldo',amount(a.totalBrl,'BRL'),amount(a.totalUsdt,'USDT')),metric('Variação',amount(a.deltaBrl,'BRL'),pct(a.percentBrl)+' em R$',sign(a.deltaBrl??a.delta)),el('small',a.complete?'Cobertura completa':'Parcial'));accounts.append(row);}
 }catch(e){if(r===revision)status.textContent=e.message;}}
 period.onchange=load;window.addEventListener('resize',()=>{if(last&&!canvas.hidden)chart(last);});load();
})();
