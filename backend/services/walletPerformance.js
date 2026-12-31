'use strict';
const {dayKey,prevDay,finite}=require('./walletCalendarRules'),{safe}=require('./spotMarketData');
function startOf(period,today){
 if(period==='month')return today.slice(0,7)+'-01';
 if(period==='year')return today.slice(0,4)+'-01-01';
 if(period==='week'){const d=new Date(today+'T00:00:00Z'),offset=(d.getUTCDay()+6)%7;return new Date(d.getTime()-offset*86400000).toISOString().slice(0,10);}
 throw safe('Período inválido.');
}
function calculate(rows,start,today){
 const available=rows.filter(x=>x.day>=prevDay(start)&&x.day<=today).sort((a,b)=>a.day.localeCompare(b.day)),latest=available.filter(x=>x.day>=start).at(-1)||null,base=available[0]||null;
 const comparable=latest&&base&&base.day<latest.day;
 const a=finite(base?.totalUsdt),b=finite(latest?.totalUsdt),ar=finite(base?.totalBrl),br=finite(latest?.totalBrl);
 const delta=comparable&&a!==null&&b!==null?b-a:null,deltaBrl=comparable&&ar!==null&&br!==null?br-ar:null;
 return {from:base?.day||null,to:latest?.day||null,asOf:latest?.observedAt||null,totalUsdt:b,totalBrl:br,delta,deltaBrl,percent:delta!==null&&a>0?100*delta/a:null,percentBrl:deltaBrl!==null&&ar>0?100*deltaBrl/ar:null,complete:!!latest&&base?.day===prevDay(start)&&latest.day===today&&available.length===Math.round((Date.parse(today)-Date.parse(start))/86400000)+2,series:available.map(x=>({day:x.day,usdt:x.totalUsdt,brl:x.totalBrl}))};
}
async function report(user,period,now=Date.now()){
 const today=dayKey(now),start=startOf(period,today),wallet=require('./walletCalendar'),db=require('./db');await wallet.ensure();
 const scopes=(await wallet.scopes(user)).filter(s=>!s.legacySpot);
 if(!scopes.length)return {period,start,today,accounts:[],total:null};
 const rows=(await db.query(`SELECT scope_key,TO_CHAR(day,'YYYY-MM-DD') AS day,observed_at AS "observedAt",total_usdt::float8 AS "totalUsdt",total_brl::float8 AS "totalBrl" FROM cp_portfolio_history WHERE user_id=$1 AND scope_key=ANY($2::text[]) AND day BETWEEN $3::date AND $4::date ORDER BY day`,[user,[...new Set(scopes.map(x=>x.key))],prevDay(start),today])).rows;
 const group=s=>({id:s.id,name:s.name,exchange:s.exchange,coverage:s.coverage,...calculate(rows.filter(x=>x.scope_key===s.key),start,today)});
 return {period,start,today,total:group(scopes[0]),accounts:scopes.slice(1).map(s=>{const {series,...r}=group(s);return r;})};
}
module.exports={report,calculate,startOf};
