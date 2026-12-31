'use strict';
const {monthRange}=require('./controlRules');
const finite=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
function dayKey(ms){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(ms));return ['year','month','day'].map(k=>p.find(x=>x.type===k).value).join('-');}
function shiftDay(day,offset){return new Date(Date.parse(day+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);}
function prevDay(day){return shiftDay(day,-1);}
// Compare endpoints only inside a single valuation scope. Missing endpoints
// may shorten the 7-day interval, but must never create a made-up daily gain.
function periodVariation(samples,start,end,{exact=false}={}){
 const rows=samples.filter(s=>s.day>=prevDay(start)&&s.day<=end&&finite(s.totalUsdt)!==null).sort((a,b)=>a.day.localeCompare(b.day));
 const first=exact?rows.find(r=>r.day===prevDay(start)):rows[0],last=exact?rows.find(r=>r.day===end):rows.at(-1);
 if(!first||!last||first.day>=last.day)return null;
 const a=finite(first.totalUsdt),b=finite(last.totalUsdt),ar=finite(first.totalBrl),br=finite(last.totalBrl),change=b-a,changeBrl=ar!==null&&br!==null?br-ar:null;
 return {start,end,from:first.day,to:last.day,change,changeBrl,percent:a>0?change/a*100:null,percentBrl:changeBrl!==null&&ar>0?changeBrl/ar*100:null,complete:first.day===prevDay(start)&&last.day===end};
}
function recentChanges(samples,today){
 const yesterday=prevDay(today);
 return {yesterday:periodVariation(samples,yesterday,yesterday,{exact:true}),week:periodVariation(samples,shiftDay(today,-7),yesterday)};
}
// The historical scope can be used only before the first consolidated day.
// Excluding today even when consolidated has not yet returned avoids showing
// the same day as a purported consolidated result.
function historicalCutoff(today,firstConsolidatedDay){
 return firstConsolidatedDay&&firstConsolidatedDay<today?firstConsolidatedDay:today;
}
function makeCalendar(month,samples,flows=[],now=Date.now()){
 const {start,next,days}=monthRange(month),today=dayKey(now),map=new Map(samples.map(s=>[s.day,s])),adjustments=new Map(flows.map(f=>[f.day,f])),daily=[];
 for(let n=1;n<=days;n++){
  const day=month+'-'+String(n).padStart(2,'0');if(day>today)break;
  const current=map.get(day);if(!current)continue;
  const previous=map.get(prevDay(day)),usdt=finite(current.totalUsdt),brl=finite(current.totalBrl),last=finite(previous?.totalUsdt),lastBrl=finite(previous?.totalBrl);
  const change=usdt!==null&&last!==null?usdt-last:null,changeBrl=brl!==null&&lastBrl!==null?brl-lastBrl:null;
  // Bind the optional net external flow statement to the exact observations it describes.
  const f=adjustments.get(day),validFlow=previous&&day<today&&f&&new Date(f.startAt).getTime()===new Date(previous.observedAt).getTime()&&new Date(f.endAt).getTime()===new Date(current.observedAt).getTime()?finite(f.netUsdt):null;
  const adjusted=change!==null&&validFlow!==null?change-validFlow:null,fx=usdt!==null&&usdt>0&&brl!==null?brl/usdt:null;
  daily.push({day,observedAt:current.observedAt,source:current.source||'observed',totalUsdt:usdt,totalBrl:brl,previousAt:previous?.observedAt||null,previousSource:previous?.source||null,change,changeBrl,percent:change!==null&&last>0?change/last*100:null,percentBrl:changeBrl!==null&&lastBrl>0?changeBrl/lastBrl*100:null,flow:validFlow,adjusted,adjustedBrl:adjusted!==null&&fx!==null?adjusted*fx:null});
 }
 const latest=daily.at(-1)||null,opening=map.get(prevDay(start))||daily[0]||null,baselineDay=opening?.day||null;
 const first=finite(opening?.totalUsdt),firstBrl=finite(opening?.totalBrl),end=latest?.totalUsdt??null,endBrl=latest?.totalBrl??null;
 // A single observation is a baseline, never a zero result.
 const comparable=latest&&baselineDay&&baselineDay!==latest.day&&first!==null&&end!==null;
 const monthChange=comparable?end-first:null,monthChangeBrl=comparable&&firstBrl!==null&&endBrl!==null?endBrl-firstBrl:null;
 const complete=!!latest&&baselineDay===prevDay(start)&&daily.length===Math.round((Date.parse(latest.day)-Date.parse(start))/86400000)+1;
 const fullyAdjusted=complete&&daily.every(d=>d.adjusted!==null);
 return {month,days,today,daily,latest,baselineDay,monthChange,monthChangeBrl,monthPercent:monthChange!==null&&first>0?monthChange/first*100:null,monthPercentBrl:monthChangeBrl!==null&&firstBrl>0?monthChangeBrl/firstBrl*100:null,monthAdjusted:fullyAdjusted?daily.reduce((n,d)=>n+d.adjusted,0):null,completeThroughLatest:complete,todayEntry:daily.find(d=>d.day===today)||null};
}
module.exports={finite,dayKey,shiftDay,prevDay,makeCalendar,periodVariation,recentChanges,historicalCutoff};
