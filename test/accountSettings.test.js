"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const page=fs.readFileSync(require("node:path").join(__dirname,"../publico/index.html"),"utf8");
const code=fs.readFileSync(require("node:path").join(__dirname,"../publico/js/account-settings.js"),"utf8");
const prefs={push_enabled:false,buy_alert:true,sell_alert:false,market_alert:true,email_enabled:false,whatsapp_enabled:false};
const items=[
 {kind:"buy",title:"Compra PEPE",body:"Execução de compra",read_at:null,created_at:"2026-12-28T09:00:00Z",push_state:"no_device"},
 {kind:"sell",title:"Venda BTC",body:"Ordem conciliada",read_at:"2026-12-28T09:00:00Z",created_at:"2026-12-28T09:00:00Z"},
 {kind:"summary_test",title:"Teste de resumo",body:"Resumo",read_at:null,created_at:"2026-12-28T09:00:00Z"}
];
function fixture({failPrefs=false,failProfile=false}={}){
 const els=new Map(),calls=[],events=new Map(),badge={hidden:true};
 function node(){return {textContent:"",value:"",checked:false,disabled:false,hidden:false,children:[],scrollTop:0,handlers:{},addEventListener(n,f){this.handlers[n]=f;},append(...args){this.children.push(...args);},replaceChildren(f){this.children=[...f.children];}};}
 const get=id=>{if(!els.has(id))els.set(id,node());return els.get(id);};
 get("cpInboxKind").value="all";
 const ctx=vm.createContext({
  localStorage:{getItem:()=>"token-do-teste"},window:{isSecureContext:false},navigator:{},location:{hash:""},console,
  document:{readyState:"complete",hidden:false,getElementById:get,querySelectorAll:()=>[badge],createDocumentFragment:node,createElement:node,addEventListener:(k,f)=>events.set(k,f)},
  fetch:async(url,options={})=>{
   calls.push({url,options});
   const ok=d=>({ok:true,json:async()=>({success:true,...d})});
   const fail=()=>({ok:false,json:async()=>({success:false,message:"Indisponível"})});
   if(url==="/api/notifications/preferences"){
    if(options.method==="PUT")return ok({});
    return failPrefs?fail():ok({preferences:prefs,channels:{email:true,whatsapp:false,native:false}});
   }
   if(url==="/api/auth/me"){
    return failProfile?fail():ok({user:{name:"Usuário teste",email:"teste@example.com",active:true,whatsapp:"5599999999999"}});
   }
   if(url==="/api/auth/me/phone")return ok({user:{whatsapp:JSON.parse(options.body).whatsapp}});
   if(url==="/api/notifications/inbox")return ok({unread:items.filter(i=>!i.read_at).length,items});
   if(url==="/api/notifications/inbox/read")return ok({});
   if(url==="/api/notifications/test")return ok({message:"Registrado na central"});
   throw Error("unexpected "+url);
  },setInterval(){},setTimeout
 });
 vm.runInContext(code,ctx);
 const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
 return {get,calls,ctx,badge,flush,setPrefsOk:()=>{failPrefs=false;},setProfileOk:()=>{failProfile=false;}};
}
test("notification and inbox anchors are nested under the account section and old notification links remain valid",()=>{
 const start=page.indexOf('<section id="accountPhoneCard"'),end=page.indexOf("</main>",start);
 const account=page.slice(start,end);
 assert.match(account,/<section id="notificationsCard"/);assert.match(account,/<section class="cp-inbox" id="notificationInbox"/);
 assert.match(page,/href="\/index\.html\?pagina=conta" data-nav="accountPhoneCard"/);
 assert.match(page,/account-settings\.js\?v=/);
});
test("account preferences cannot be overwritten until read succeeds; retry and explicit save use the authenticated data",async()=>{
 const f=fixture({failPrefs:true});await f.flush();
 assert.equal(f.get("saveNotificationButton").disabled,true);
 assert.equal(f.get("reloadNotificationButton").hidden,false);
 await f.get("saveNotificationButton").handlers.click();
 assert.equal(f.calls.filter(c=>c.options.method==="PUT").length,0);
 f.setPrefsOk();await f.get("reloadNotificationButton").handlers.click();
 assert.equal(f.get("notifyPush").checked,false);assert.equal(f.get("notifyBuy").checked,true);
 assert.equal(f.get("cpWhatsappTest").disabled,true);
 f.get("notifySell").checked=true;
 await f.get("saveNotificationButton").handlers.click();
 const put=f.calls.find(c=>c.url==="/api/notifications/preferences"&&c.options.method==="PUT");
 assert.deepEqual(JSON.parse(put.options.body),{pushEnabled:false,whatsappEnabled:false,emailEnabled:false,buyAlert:true,sellAlert:true,marketAlert:true});
 assert.equal(put.options.headers.Authorization,"Bearer token-do-teste");
});
test("inbox filters by accent-insensitive search, unread and type without changing saved notifications or global badge",async()=>{
 const f=fixture();await f.flush();
 assert.equal(f.badge.textContent,"2");assert.equal(f.get("cpInboxList").children.length,3);
 f.get("cpInboxSearch").value="execucao";f.get("cpInboxSearch").handlers.input();
 assert.equal(f.get("cpInboxList").children.length,1);assert.equal(f.get("cpInboxList").children[0].children[0].textContent,"Compra PEPE");
 f.get("cpInboxSearch").value="";f.get("cpInboxOnlyUnread").checked=true;f.get("cpInboxOnlyUnread").handlers.change();
 assert.equal(f.get("cpInboxList").children.length,2);
 f.get("cpInboxKind").value="test";f.get("cpInboxKind").handlers.change();
 assert.equal(f.get("cpInboxList").children[0].children[0].textContent,"Teste de resumo");
 assert.equal(f.badge.textContent,"2");
 assert.equal(f.calls.filter(c=>c.options.method==="POST"||c.options.method==="PUT").length,0);
 f.get("notificationsTopButton").handlers.click();assert.equal(f.ctx.location.hash,"notificationInbox");
});
test("profile waits for authenticated read before enabling phone edits, and handles explicit removal",async()=>{
 const f=fixture({failProfile:true});await f.flush();
 assert.equal(f.get("accountPhone").disabled,true);
 assert.equal(f.get("reloadAccountPhone").hidden,false);
 await f.get("accountPhoneForm").handlers.submit({preventDefault(){}});
 assert.equal(f.calls.filter(c=>c.url==="/api/auth/me/phone").length,0);
 f.setProfileOk();await f.get("reloadAccountPhone").handlers.click();
 assert.equal(f.get("cpAccountName").textContent,"Usuário teste");assert.equal(f.get("accountPhone").disabled,false);
 f.get("accountPhone").value="";f.get("accountPhoneForm").handlers.submit({preventDefault(){}});await f.flush();
 const call=f.calls.find(c=>c.url==="/api/auth/me/phone");assert.deepEqual(JSON.parse(call.options.body),{whatsapp:""});
});
