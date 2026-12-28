"use strict";
// Process-local safety guard for the public pre-login support chat. It limits
// upstream cost and concurrent requests without trusting spoofable IP headers.
// A shared edge limiter is still required for multi-instance deployment.
function createSupportChatGuard({maxChars=1000,maxPerMinute=60,maxConcurrent=4,now=Date.now}={}){
  let active=0;
  const arrivals=[];
  function acquire(value){
    if(typeof value!=="string"||!value.trim())return {ok:false,status:400,message:"Informe uma mensagem."};
    if(value.length>maxChars)return {ok:false,status:400,message:"A mensagem deve ter até "+maxChars+" caracteres."};
    const time=now();
    while(arrivals.length&&arrivals[0]<=time-60000)arrivals.shift();
    if(active>=maxConcurrent||arrivals.length>=maxPerMinute){
      return {ok:false,status:429,retryAfter:arrivals.length>=maxPerMinute?Math.max(1,Math.ceil((arrivals[0]+60000-time)/1000)):5,message:"O atendimento está ocupado. Aguarde alguns instantes e tente novamente."};
    }
    active++;arrivals.push(time);
    let released=false;
    return {ok:true,message:value.trim(),release(){if(!released){released=true;active--;}}};
  }
  return {acquire};
}
module.exports={createSupportChatGuard};
