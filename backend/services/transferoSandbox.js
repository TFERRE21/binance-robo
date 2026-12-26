'use strict';

// Only onboarding diagnostics. This module cannot reach the production host,
// create accounts, move funds, query account balances or submit any orders.
const ORIGIN='https://sandbox-api-baasic.transfero.com';
const TOKEN_PATH='/auth/token', PAIRS_PATH='/api/quote/v2.0/getpairs';
const CONFIG={
  client_id:'TRANSFERO_SANDBOX_CLIENT_ID',
  client_secret:'TRANSFERO_SANDBOX_CLIENT_SECRET',
  scope:'TRANSFERO_SANDBOX_SCOPE'
};
function credentials(env){
  const values=Object.fromEntries(Object.entries(CONFIG).map(([k,v])=>[k,typeof env[v]==='string'?env[v].trim():'']));
  const missing=Object.keys(CONFIG).filter(k=>!values[k]||values[k].length>4096).map(k=>CONFIG[k]);
  return {values,missing};
}
function createTransferoSandbox({env=process.env,fetcher=globalThis.fetch,now=()=>Date.now()}={}){
  let last=null,active=null,attemptAt=null;
  function status(){
    const {missing}=credentials(env);
    return {provider:'Transfero',environment:'SANDBOX',configured:missing.length===0,missing,
      realEnabled:false,readOnly:true,lastCheck:missing.length===0?last:null,
      contact:'https://transfero.com/pt/contato',docs:'https://docs.transfero.com/reference/getting-started-with-baasic-api'};
  }
  function result(stage,ok,message,authenticated=false){
    return {stage,ok,message,authenticated,pairsReadable:stage==='PAIRS_OK',checkedAt:new Date(now()).toISOString(),realEnabled:false};
  }
  async function run(values){
    let token;
    try{
      // OAuth client_credentials, form-encoded as required by the OAuth 2.0 token request standard.
      // Endpoint and required fields follow the Transfero BaaSiC public reference.
      const response=await fetcher(ORIGIN+TOKEN_PATH,{method:'POST',redirect:'error',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},signal:AbortSignal.timeout(10000),body:new URLSearchParams({grant_type:'client_credentials',...values})});
      if(!response.ok)return result('AUTH_REJECTED',false,'Autenticação de teste recusada (HTTP '+response.status+'). Confirme as credenciais, escopo e formato com a Transfero.');
      const t=await response.json();
      if(typeof t?.access_token!=='string'||!t.access_token||t.access_token.length>16384||/[\r\n]/.test(t.access_token)||String(t.token_type||'').toLowerCase()!=='bearer')
        return result('AUTH_INVALID_RESPONSE',false,'Resposta de autenticação inesperada. Confirme a especificação do ambiente com o parceiro.');
      token=t.access_token;
    }catch(_){return result('AUTH_UNAVAILABLE',false,'Não foi possível acessar a autenticação de teste. Verifique rede e disponibilidade do parceiro.');}
    try{
      const response=await fetcher(ORIGIN+PAIRS_PATH,{method:'GET',redirect:'error',headers:{Accept:'application/json',Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
      if(!response.ok)return result('PAIRS_REJECTED',false,'Autenticação válida, mas consulta de pares recusada (HTTP '+response.status+'). Solicite liberação de escopo ao parceiro.',true);
      // A successful HTTP response isn't enough: reject invalid JSON, empty/null
      // bodies and explicit error envelopes. Do not expose or assume a pair schema.
      const pairs=await response.json();
      if(!pairs||typeof pairs!=='object'||(!Array.isArray(pairs)&&(pairs.error||pairs.success===false||pairs.errors||Object.keys(pairs).length===0)))
        return result('PAIRS_INVALID_RESPONSE',false,'Autenticação válida, mas o catálogo retornou um formato não confirmado.',true);
      return result('PAIRS_OK',true,'Autenticação de teste e consulta de catálogo responderam com sucesso. A disponibilidade de pares e execução ainda precisam de validação contratual.',true);
    }catch(_){return result('PAIRS_UNAVAILABLE',false,'Autenticação válida, mas não foi possível consultar o catálogo de teste.',true);}
  }
  async function check(){
    const {values,missing}=credentials(env);
    if(missing.length)return result('CONFIG_MISSING',false,'Aguardando credenciais empresariais do ambiente de teste. Configure apenas no servidor.');
    if(active)return active;
    if(attemptAt!==null&&now()-attemptAt<30000&&last)return last;
    attemptAt=now();
    active=run(values).then(r=>{last=r;return r;}).finally(()=>{active=null;});
    return active;
  }
  return {status,check};
}
module.exports={createTransferoSandbox,ORIGIN,TOKEN_PATH,PAIRS_PATH,CONFIG};
