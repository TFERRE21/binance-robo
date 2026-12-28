'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),Module=require('node:module');
const dbPath=require.resolve('../backend/services/db');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{}};
const actual=require('../backend/services/accountSecurity');
test('enrollment route reuses pending key, prevents expired resume and validates before enabling',async()=>{
  const expiry=new Date(Date.now()+300000),sid='00000000-0000-4000-8000-000000000001',key='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const row={user:{active:true,password_hash:'hash',email:null},security:{pending_secret:'encrypted',pending_session:sid,pending_expires:expiry}};
  const calls=[],routes={};
  const c={query:async(sql,args)=>{calls.push([sql,args]);return {rows:[{pending_expires:expiry}]};}};
  const db={query:async(sql,args)=>{calls.push([sql,args]);return {rows:sql.includes('cp_account_security')?[{enabled:false,remaining:0,pending_expiry:expiry}]:[]};}};
  const s={...actual,ensure:async()=>{},transaction:fn=>fn(c),lockedUser:async()=>row,activeSession:async()=>true,limit:()=>()=>{},decrypt:()=>key,encrypt:()=> 'new-encrypted',secret:()=>key,revokeOthers:async()=>{},recoveryCodes:()=>['TEST-ONLY']};
  const router={use(){},get(p,...f){routes['GET '+p]=f.at(-1);},post(p,...f){routes['POST '+p]=f.at(-1);},delete(){}};
  const load=Module._load;
  Module._load=function(name,...rest){
    const stubs={'express':{Router:()=>router},'bcryptjs':{compare:async(p)=>p==='test-password'},'../services/db':db,'../middleware/auth':()=>{},'../services/accountSecurity':s,'../services/securityActivity':{record:async()=>{}},'../services/mfaQr':{matrix:()=>null}};
    return Object.hasOwn(stubs,name)?stubs[name]:load.call(this,name,...rest);
  };
  try{
    require('../backend/routes/accountSecurity');
    async function invoke(route,body={},session=sid){
      const result={statusCode:200,status(n){this.statusCode=n;return this;},json(d){this.data=d;return this;}};
      await routes[route]({user:{id:1,sid:session},body,get:()=>''},result);return result;
    }
    const meta=await invoke('GET /');
    assert.equal(meta.data.pendingExpiresAt,expiry.getTime());assert.equal(meta.data.secret,undefined);
    assert.deepEqual(calls[0][1],[1,sid]);calls.length=0;
    const resumed=await invoke('POST /setup',{password:'test-password',resumeOnly:true});
    assert.equal(resumed.data.secret,key);assert.equal(resumed.data.pendingExpiresAt,expiry.getTime());assert.equal(calls.length,0);
    assert.equal((await invoke('POST /setup',{password:'wrong',resumeOnly:true})).statusCode,400);
    assert.equal((await invoke('POST /setup',{password:'test-password',resumeOnly:true},'different')).data.code,'SETUP_EXPIRED');
    row.security.pending_expires=new Date(Date.now()-1);
    assert.equal((await invoke('POST /setup',{password:'test-password',resumeOnly:true})).data.code,'SETUP_EXPIRED');assert.equal(calls.length,0);
    assert.equal((await invoke('POST /setup',{password:'test-password'})).data.success,true);assert.match(calls[0][0],/UPDATE.*pending_secret/);calls.length=0;
    row.security.pending_expires=expiry;
    assert.equal((await invoke('POST /enable',{password:'test-password',code:'abc'})).data.code,'INVALID_CODE');assert.equal(calls.length,0);
    const code=actual.otp(key,Math.floor(Date.now()/30000));
    assert.equal((await invoke('POST /enable',{password:'wrong',code})).statusCode,400);assert.equal(calls.length,0);
    assert.equal((await invoke('POST /enable',{password:'test-password',code},'different')).data.code,'SETUP_EXPIRED');assert.equal(calls.length,0);
    assert.equal((await invoke('POST /enable',{password:'test-password',code})).data.success,true);assert.match(calls[0][0],/SET mfa_secret=pending_secret/);
  }finally{Module._load=load;}
});
test('confirmation appears for resumed enrollment and activates only on successful server confirmation',async()=>{
 const html=fs.readFileSync('publico/index.html','utf8'),js=fs.readFileSync('publico/js/security-center.js','utf8');
 const els=new Map(),requests=[],expiry=Date.now()+300000;
 const element=()=>({hidden:false,disabled:false,value:'',textContent:'',children:[],listeners:{},classList:{toggle(){}},addEventListener(n,fn){this.listeners[n]=fn;},replaceChildren(...x){this.children=x;},append(...x){this.children.push(...x);},focus(){},scrollIntoView(){},querySelectorAll(){return [];},getContext(){return {fillRect(){}};}});
 for(const m of html.matchAll(/id="([^"]+)"/g))els.set(m[1],element());
 let activated=false,failCode=true;
 const fetch=async(url,opts)=>{const body=opts.body?JSON.parse(opts.body):null;requests.push({url,body});let data={success:true};
  if(url.endsWith('/activity'))data.events=[];
  else if(url.endsWith('/enable')){if(failCode){data={success:false,code:'INVALID_CODE',message:'Código inválido.'};failCode=false;}else{activated=true;data.codes=['TEST-ONLY'];}}
  else if(url.endsWith('/setup')){data={...data,pendingExpiresAt:expiry,pendingRemainingMs:300000,secret:'TEST-KEY',qr:Array(21).fill('1'.repeat(21))};}
  else data={...data,enabled:activated,legacy:false,sessions:[],recoveryRemaining:activated?1:0,pendingExpiresAt:activated?null:expiry,pendingRemainingMs:activated?0:300000};
  return {ok:data.success,json:async()=>data};
 };
 vm.runInNewContext(js,{document:{getElementById:id=>els.get(id),createElement:element},window:{},localStorage:{getItem:()=> 'test-token'},fetch,setInterval:()=>1,clearInterval:()=>{},confirm:()=>true});
 const get=id=>els.get(id),submit=()=>get('cpMfaActivationForm').listeners.submit({preventDefault(){}});
 await new Promise(setImmediate);
 assert.equal(get('cpMfaInstructions').hidden,false);assert.equal(get('cpMfaBadge').textContent,'Aguardando confirmação');
 assert.equal(requests.some(r=>r.url.endsWith('/setup')),false);
 get('cpSecurityPassword').value='test-password';
 await get('cpMfaShowQr').listeners.click();
 assert.equal(requests.find(r=>r.url.endsWith('/setup')).body.resumeOnly,true);
 assert.equal(get('cpMfaQrContent').hidden,false);
 get('cpMfaActivationCode').value='123';await submit();
 assert.equal(requests.some(r=>r.url.endsWith('/enable')),false);
 get('cpMfaActivationCode').value='012345';await submit();
 assert.equal(get('cpMfaBadge').textContent,'Aguardando confirmação');assert.equal(get('cpMfaActivationCode').value,'');
 get('cpMfaActivationCode').value='012345';await submit();
 assert.equal(requests.filter(r=>r.url.endsWith('/enable')).at(-1).body.code,'012345');
 assert.equal(get('cpMfaBadge').textContent,'2FA ativado');assert.equal(get('cpMfaInstructions').hidden,true);
 assert.equal(get('cpMfaSecret').textContent,'');assert.equal(get('cpSecurityPassword').value,'');assert.equal(get('cpRecoveryBox').hidden,false);
});
