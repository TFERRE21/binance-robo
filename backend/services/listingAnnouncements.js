'use strict';
// Read-only announcement calendar. It is deliberately independent of the order engine.
const ORIGIN='https://www.binance.com',SOURCE=ORIGIN+'/en/support/announcement/list/48';
const LIST='/bapi/apex/v1/public/apex/cms/article/list/query?type=1&pageNo=1&pageSize=50&catalogId=48';
const DAY=86400000,TTL=5*60000,RETRY=60000,MAX_BYTES=4*1024*1024;
const codeOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/i.test(v);
const link=code=>ORIGIN+'/en/support/announcement/detail/'+code;
function textOnly(value){
 return String(value??'').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,' ')
  .replace(/<!--[\s\S]*?-->/g,' ').replace(/<\/?(?:p|div|li|br|h[1-6]|tr|td|section|article)\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,' ')
  .replace(/&(?:nbsp|#160|#xA0);/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&apos;|&#39;/gi,"'").replace(/&#(\d{1,6});/g,(_,x)=>+x<=0x10ffff?String.fromCodePoint(+x):' ')
  .replace(/[\u200b-\u200f\ufeff]/g,'').replace(/[\t\r ]+/g,' ').replace(/\n\s*\n+/g,'\n').trim();
}
function kind(title){
 const t=String(title||'');
 // Only new coin listing announcements; not Futures, Alpha, Convert, bStocks, margin, delisting, or existing-pair promotions.
 if(/\b(?:futures|perpetual|margin|alpha|convert|bstocks?|delist(?:ing)?|trading pairs|tokenized securities|cease support)\b/i.test(t))return null;
 if(/\blist(?:ing)?\b/i.test(t)&&/\b(?:cancel(?:led|ed|ation)?|will not list)\b/i.test(t))return 'cancelled';
 if(/\blist(?:ing)?\b/i.test(t)&&/\b(?:postpon(?:e|ed|ement)|delay(?:ed)?)\b/i.test(t))return 'postponed';
 if(/\b(?:resume|reschedule)\b.*\blist(?:ing)?\b|\blisting\b.*\b(?:resumed|rescheduled)\b/i.test(t))return 'resumed';
 if(/\bBinance\s+(?:Will\s+List|Lists)\b/i.test(t))return 'new';
 return null;
}
function symbols(title){
 const t=String(title||''),found=[...t.matchAll(/\(([A-Z0-9][A-Z0-9._-]{0,24})\)/g)].map(m=>m[1]);
 if(!found.length){const m=t.match(/\b(?:Will List|Lists|Resume Listing of|Postpone Listing of|Cancel Listing of)\s+([A-Z0-9][A-Z0-9._-]{1,24})(?=\s|$)/);if(m)found.push(m[1]);}
 return [...new Set(found.filter(v=>!['UTC','BRT','SPOT','BNB','USDT','USDC'].includes(v)))];
}
function officialTime(text){
 // Accept only an explicit date, time and UTC designation in a trading-start sentence.
 const dt=/(20\d{2})[-/](\d{2})[-/](\d{2})[ T]+(\d{2}):(\d{2})(?::(\d{2}))?\s*(?:\(\s*)?UTC(?:\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?)?\s*\)?/i;
 const flat=String(text||'').replace(/\s+/g,' ');
 // No date is taken from a title, publication, deposits, withdrawals, airdrops or bot activation.
 const contexts=[
  /\b(?:new\s+)?(?:spot\s+)?trading\s+start\s+time\b[^.。;]{0,220}/gi,
  /\b(?:open|opens|opening|start|starts|commence|commences|resume|resumes)\s+(?:spot\s+)?trading\b[^.。;]{0,220}/gi,
  /\b(?:spot\s+)?trading\s+(?:for\b[^.。;]{0,100}\s+)?(?:will\s+)?(?:open|begin|start|resume|commence)\b[^.。;]{0,160}/gi,
  /\bBinance\s+will\s+list\b[^.。;]{0,220}/gi
 ];
 for(const pattern of contexts){
  for(const hit of flat.matchAll(pattern)){
   const s=hit[0],m=dt.exec(s);
   if(!m)continue;
   const prefix=s.slice(0,m.index);
   // A lookahead may have reached a different event after the actual listing sentence.
   if(/\b(?:withdrawals?|deposits?|airdrop|(?:spot\s+)?algo orders|trading bots|copy trading|futures|margin)\b/i.test(prefix))continue;
   const [,ys,mos,ds,hs,mis,ss,sign,oh,om]=m,y=+ys,mo=+mos,d=+ds,h=+hs,mi=+mis,sec=+(ss||0),offH=+(oh||0),offM=+(om||0);
   if(h>23||mi>59||sec>59||offH>14||offM>59)continue;
   const t=Date.UTC(y,mo-1,d,h,mi,sec),check=new Date(t);
   if(check.getUTCFullYear()!==y||check.getUTCMonth()!==mo-1||check.getUTCDate()!==d)continue;
   return t-(sign==='-'?-1:1)*(offH*60+offM)*60000;
  }
 }
 return null;
}
function articleText(d){
 // Binance CMS sometimes provides structured rich text in a serialized JSON body.
 const parts=[];
 function walk(v,depth=0){
  if(depth>12||v==null||parts.length>10000)return;
  if(typeof v==='string'){
   const t=v.trim();if(!t)return;
   if((t[0]==='{'||t[0]==='[')&&t.length<MAX_BYTES){try{walk(JSON.parse(t),depth+1);return;}catch(_){}}
   parts.push(textOnly(t));return;
  }
  if(Array.isArray(v)){for(const child of v)walk(child,depth+1);return;}
  if(typeof v==='object'){
   if(typeof v.text==='string'){walk(v.text,depth+1);return;}
   for(const k of ['body','content','children','value','articleContent','data'])if(Object.hasOwn(v,k))walk(v[k],depth+1);
  }
 }
 walk(d);return parts.join(' ').replace(/\s+/g,' ').trim();
}
function parse(item,body,now){
 const type=kind(item.title),names=symbols(item.title);if(!type||!names.length)return [];
 const plain=articleText(body),headline=textOnly(item.title).slice(0,260);
 const revisionPostponed=type==='new'&&/\b(?:listing|trading start time)\b[^.。;]{0,100}\b(?:has been|is|will be)\s+(?:postponed|delayed)\b/i.test(plain);
 const effective=revisionPostponed?'postponed':type;
 const time=effective==='postponed'||effective==='cancelled'?null:officialTime(plain);
 const published=Number.isFinite(item.publishedAt)?item.publishedAt:null;
 return names.map(symbol=>{
  const pairs=[...new Set([...plain.matchAll(/\b([A-Z0-9][A-Z0-9._-]{0,24})\s*\/\s*([A-Z0-9]{2,10})\b/g)].filter(m=>m[1]===symbol).map(m=>m[1]+'/'+m[2]))];
  const status=effective==='cancelled'?'cancelled':effective==='postponed'?'postponed':time==null?'unconfirmed':time>now?'scheduled':'elapsed';
  return {symbol,title:headline,pairs,scheduledAt:time,publishedAt:published,status,url:link(item.code)};
 });
}
function fromList(payload){
 const catalogs=payload?.data?.catalogs,cat=Array.isArray(catalogs)?catalogs.find(c=>Number(c.catalogId)===48):null;
 const arr=cat?.articles??payload?.data?.articles;
 if(!Array.isArray(arr))throw Error('Invalid Binance announcement catalog');
 return arr.filter(a=>codeOk(a.code)&&typeof a.title==='string').map(a=>({code:a.code,title:textOnly(a.title),publishedAt:Number.isFinite(Number(a.releaseDate))&&Number(a.releaseDate)>0?Number(a.releaseDate):null}));
}
function fromHtml(html){
 const result=new Map();
 for(const m of String(html).matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi)){
  const u=m[1].match(/^(?:https:\/\/www\.binance\.com)?\/en\/support\/announcement\/(?:detail\/)?(?:[a-z0-9-]*-)?([a-f0-9]{32})(?:[?#].*)?$/i);
  const title=textOnly(m[2]);
  if(u&&title&&!result.has(u[1]))result.set(u[1],{code:u[1],title,publishedAt:null});
 }
 if(!result.size)throw Error('Announcement list not available');
 return [...result.values()];
}
function splitLatest(items,now){
 // Newer postponement/cancellation/reinstatement replaces any old date for that token.
 const all=new Map();
 for(const item of items)if(!all.has(item.symbol))all.set(item.symbol,item);
 const upcoming=[],recent=[];
 for(const raw of all.values()){
  const item=raw.status==='scheduled'&&raw.scheduledAt<=now?{...raw,status:'elapsed'}:raw;
  if(item.status==='scheduled')upcoming.push(item);
  else if(item.status==='elapsed'){
   if(item.scheduledAt>=now-7*DAY)recent.push(item);
  }else if(item.publishedAt==null||item.publishedAt>=now-30*DAY)upcoming.push(item);
 }
 upcoming.sort((a,b)=>(a.scheduledAt??Infinity)-(b.scheduledAt??Infinity)||(b.publishedAt||0)-(a.publishedAt||0));
 recent.sort((a,b)=>b.scheduledAt-a.scheduledAt);
 return {upcoming,recent};
}
function createCalendar({fetcher=fetch,now=()=>Date.now()}={}){
 let cached=null,lastAttempt=0,pending=null;
 async function request(url,accept){
  const res=await fetcher(url,{headers:{Accept:accept,'Accept-Language':'en-US,en;q=0.9',lang:'en',Referer:SOURCE},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw Object.assign(Error('Binance response unavailable'),{status:res.status});
  if(Number(res.headers?.get?.('content-length'))>MAX_BYTES)throw Error('Announcement response too large');
  const t=await res.text();if(Buffer.byteLength(t)>MAX_BYTES)throw Error('Announcement response too large');return t;
 }
 async function list(){
  try{return fromList(JSON.parse(await request(ORIGIN+LIST,'application/json')));}
  catch(e){
   if([403,418,429].includes(e.status))throw e;
   return fromHtml(await request(SOURCE,'text/html'));
  }
 }
 async function detail(item){
  // The canonical public detail page is a fallback when the CMS response format changes.
  try{
   const d=JSON.parse(await request(ORIGIN+'/bapi/composite/v1/public/cms/article/detail/query?articleCode='+item.code,'application/json'));
   const body=d?.data?.body??d?.data?.content??d?.data?.articleContent??d?.data;
   if(articleText(body).length>30)return body;
  }catch(e){if([403,418,429].includes(e.status))throw e;}
  const html=await request(link(item.code),'text/html');
  // Parse only the article when available; otherwise limit to visible HTML,
  // excluding navigation, scripts and the related/latest article list.
  const block=html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1]||html;
  const plain=textOnly(block).split(/\b(?:Latest Articles|Related Articles|Recommended Articles)\b/i)[0];
  if(plain.length<30)throw Error('Missing announcement body');
  return plain;
 }
 async function refresh(){
  const at=now(),raw=await list();
  const relevant=raw.filter(a=>kind(a.title)&&symbols(a.title).length);
  // The official list is newest-first. Release times are used where available.
  relevant.sort((a,b)=>a.publishedAt!=null&&b.publishedAt!=null?b.publishedAt-a.publishedAt:0);
  let partial=relevant.length>20;const parsed=[];
  // Keep request bursts bounded, including for multiple administrators/tabs.
  for(let i=0;i<Math.min(20,relevant.length);i+=4){
   const chunk=relevant.slice(i,Math.min(i+4,20));
   const results=await Promise.all(chunk.map(async a=>{
    if(['postponed','cancelled'].includes(kind(a.title)))return parse(a,'',at);
    try{return parse(a,await detail(a),at);}catch(_){partial=true;return parse(a,'',at);}
   }));parsed.push(...results.flat());
  }
  return {status:partial?'partial':'ok',updatedAt:at,source:SOURCE,rows:parsed};
 }
 function view(snapshot,status=snapshot.status){return {status,updatedAt:snapshot.updatedAt,source:SOURCE,...splitLatest(snapshot.rows,now())};}
 async function get(){
  if(cached&&now()-cached.updatedAt<TTL)return view(cached);
  if(pending)return pending;
  if(lastAttempt&&now()-lastAttempt<RETRY)return cached?view(cached,'stale'):{status:'unavailable',updatedAt:null,source:SOURCE,upcoming:[],recent:[]};
  lastAttempt=now();
  pending=refresh().then(s=>{cached=s;return view(s);}).catch(()=>cached?view(cached,'stale'):{status:'unavailable',updatedAt:null,source:SOURCE,upcoming:[],recent:[]}).finally(()=>{pending=null;});
  return pending;
 }
 return {get};
}
const calendar=createCalendar();
module.exports={get:calendar.get,createCalendar,officialTime,kind,symbols,parse,fromList,fromHtml,splitLatest,articleText};
