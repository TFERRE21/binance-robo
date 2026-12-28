'use strict';
// Native PDF 1.4 with standard fonts. No third-party rendering, remote data or filesystem writes.
const num=(v,d=2)=>v!=null&&Number.isFinite(Number(v))?Number(v).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const complete=r=>r.closed>0&&r.feeUnknown===0&&r.estimatedNet!=null&&Number.isFinite(Number(r.estimatedNet));
const signed=r=>complete(r)?r.estimatedNet:null;
const ret=r=>complete(r)?r.estimatedReturn:null;
const fx=(v,rate)=>v!=null&&rate!=null&&Number.isFinite(Number(rate))&&Number(rate)>0?Number(v)*Number(rate):null;
const scopeName={binance:'Binance · robôs reais','external-live':'Outras corretoras · real','external-paper':'Outras corretoras · simulação'};
const clean=v=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').replace(/[—–]/g,'-').replace(/[^\x20-\xff]/g,'?');
const hex=v=>Buffer.from(clean(v),'latin1').toString('hex');
function report(d){
 const pages=[],W=595,H=842;let commands=[],y=0;
 const color=(r,g,b)=>[r,g,b].map(x=>(x/255).toFixed(4)).join(' ');
 const ink=color(24,38,56),muted=color(83,100,119),gold=color(191,147,32),light=color(239,242,247);
 const text=(x,y,value,size=10,bold=false,c=ink)=>commands.push(c+' rg BT /'+(bold?'F2':'F1')+' '+size+' Tf 1 0 0 1 '+x+' '+y+' Tm <'+hex(value)+'> Tj ET');
 const rect=(x,y,w,h,c)=>commands.push(c+' rg '+x+' '+y+' '+w+' '+h+' re f');
 const newPage=()=>{
  if(commands.length)pages.push(commands.join('\n'));commands=[];
  rect(0,H-84,W,84,ink);text(36,H-35,'CriptoPro',23,true,color(255,255,255));text(36,H-58,'Relatório mensal · '+d.month+' · '+scopeName[d.scope],11,false,color(255,255,255));rect(0,H-88,W,4,gold);
  text(36,27,'CriptoPro · Histórico registrado, não previsão de retorno',8,false,muted);text(513,27,'Pág. '+(pages.length+1),8,false,muted);y=H-112;
 };
 function room(height){if(y-height<47)newPage();}
 function line(value,{size=10,bold=false,c=ink}={}){room(size+8);text(36,y,value,size,bold,c);y-=size+7;}
 function paragraph(value){const words=clean(value).split(/\s+/);let lineBuffer='';for(const word of words){if((lineBuffer+' '+word).length>96&&lineBuffer){line(lineBuffer,{size:10,c:muted});lineBuffer='';}lineBuffer+=(lineBuffer?' ':'')+word;}if(lineBuffer)line(lineBuffer,{size:10,c:muted});}
 function heading(v){room(45);y-=10;line(v,{size:14,bold:true});}
 function table(headers,rows,widths){
  const x0=36;let first=true;
  function header(){rect(x0,y-5,523,23,light);let x=x0+5;headers.forEach((h,i)=>{text(x,y+2,h,9,true);x+=widths[i];});y-=24;}
  room(40);header();for(const row of rows){if(y-22<49){newPage();header();first=true;}if(!first)rect(x0,y-4,523,1,light);first=false;let x=x0+5;row.forEach((v,i)=>{const s=clean(v),max=Math.max(4,Math.floor((widths[i]-8)/4.7));text(x,y,s.length>max?s.slice(0,max-1)+'…':s,9);x+=widths[i];});y-=20;}
 }
 const t=d.total,net=signed(t),isNative=d.scope==='binance';
 newPage();line('Competência: '+d.month+' · Brasília',{size:12,bold:true});line('Gerado: '+new Date(d.asOf).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),{c:muted});
 paragraph(d.coverage);if(isNative)paragraph('Taxa estimada por lado: '+num(d.feePercent)+'%. O relatório não substitui os comprovantes da corretora.');
 paragraph('Conversão para R$ pela cotação no momento da consulta: '+(d.brlRate!=null?'R$ '+num(d.brlRate,4)+' por USDT.':'indisponível.')+' Não é câmbio histórico.');
 heading('Resumo do mês');line('Operações encerradas: '+t.closed+' · Com resultado registrado: '+t.known);
 line('Resultado completo: '+num(net)+' USDT   |   R$ '+num(fx(net,d.brlRate))+'   |   '+num(ret(t))+'%');
 line('Ganhos: '+t.wins+'   |   Perdas: '+t.losses+'   |   Registros incompletos: '+t.unknown);
 if(t.closed&&!complete(t))paragraph('Resultado líquido/registrado indisponível ou parcial. Registros incompletos não são tratados como lucro zero.');
 if(d.goal){const value=d.goal.currency==='BRL'?fx(net,d.brlRate):net;line('Meta: '+num(d.goal.target)+' '+d.goal.currency+'  |  Progresso: '+(value!=null?num(value/d.goal.target*100)+'%':'indisponível'));}else line('Meta mensal não cadastrada.',{c:muted});
 heading('Resultado diário');table(['Data','Fechadas','USDT','R$ estimado','Retorno (%)'],d.daily.map(r=>[r.day,String(r.closed),num(signed(r)),num(fx(signed(r),d.brlRate)),num(ret(r))]),[96,79,117,124,107]);
 if(!d.daily.length)line('Sem operações encerradas no período.',{c:muted});
 heading('Robôs com resultado completo');table(['Corretora / conta / robô','Fechadas','USDT','Retorno (%)'],d.ranking.map(r=>[r.exchange+' / '+r.accountName+' / '+r.robotId,String(r.closed),num(r.estimatedNet),num(r.estimatedReturn)]),[250,77,105,91]);
 if(!d.ranking.length)line('Nenhum robô com dados completos.',{c:muted});
 line(d.unranked.length+' robô(s) não incluídos no ranking por resultado incompleto.',{size:9,c:muted});
 pages.push(commands.join('\n'));
 const objects=[null,'<< /Type /Catalog /Pages 2 0 R >>',null,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
 const kids=[];for(const content of pages){const pageId=objects.length,streamId=pageId+1;kids.push(pageId+' 0 R');objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+streamId+' 0 R >>','<< /Length '+Buffer.byteLength(content,'latin1')+' >>\nstream\n'+content+'\nendstream');}
 objects[2]='<< /Type /Pages /Count '+kids.length+' /Kids ['+kids.join(' ')+'] >>';
 let out='%PDF-1.4\n%âãÏÓ\n';const offsets=[0];for(let i=1;i<objects.length;i++){offsets.push(Buffer.byteLength(out,'latin1'));out+=i+' 0 obj\n'+objects[i]+'\nendobj\n';}
 const xref=Buffer.byteLength(out,'latin1');out+='xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return Buffer.from(out,'latin1');
}
module.exports={report,complete,signed,fx,scopeName};
