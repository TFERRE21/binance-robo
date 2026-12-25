'use strict';
const crypto=require('node:crypto');
const https=require('node:https');

// Serialize once, sign the exact encoded octets, and put those same octets in
// the request target. Binance accepts signed query parameters for POST as well
// as GET; using a single location avoids form-body normalization by gateways.
const encode=value=>encodeURIComponent(String(value)).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const DUST_PATHS=new Set(['/sapi/v1/asset/dust-convert/convert','/sapi/v1/asset/dust-convert/query-convertible-assets']);
function signedQuery(path,secret,params={},timestamp=Date.now()){
  if(!Number.isSafeInteger(timestamp)||timestamp<=0)throw Error('Timestamp Binance inválido.');
  const fields=Object.entries(params).filter(([key,value])=>!['timestamp','recvWindow','signature'].includes(key)&&value!==undefined&&value!==null);
  if(fields.some(([,value])=>!['string','number','boolean'].includes(typeof value)))throw Error('Parâmetro Binance inválido.');
  // The two dust endpoints document timestamp, but not recvWindow.
  // Keep their payload limited to supported fields plus the signature.
  if(!DUST_PATHS.has(path))fields.push(['recvWindow','10000']);
  fields.push(['timestamp',String(timestamp)]);
  const payload=fields.map(([key,value])=>encode(key)+'='+encode(value)).join('&');
  const signature=crypto.createHmac('sha256',secret).update(payload,'utf8').digest('hex');
  return payload+'&signature='+signature;
}
function requestSigned(method,path,apiKey,apiSecret,params={},options={}){
  if(!['GET','POST'].includes(method)||!/^\/sapi\/v[1-9]\d*\/[a-zA-Z0-9/_-]+$/.test(path))return Promise.reject(Error('Endpoint assinado Binance inválido.'));
  const transport=options.transport||https;
  const now=options.now||Date.now;
  return new Promise((resolve,reject)=>{
    const query=signedQuery(path,apiSecret,params,now());
    const headers={'X-MBX-APIKEY':apiKey,'Accept':'application/json'};
    if(method==='POST'){
      headers['Content-Type']='application/x-www-form-urlencoded';
      headers['Content-Length']='0';
    }
    const req=transport.request({hostname:'api.binance.com',path:path+'?'+query,method,headers,timeout:15000},res=>{
      let body='';
      res.setEncoding?.('utf8');
      res.on('data',chunk=>body+=chunk);
      res.on('error',reject);
      res.on('end',()=>{
        let data;
        try{data=JSON.parse(body);}catch{
          return reject(Object.assign(Error('Resposta inválida da Binance.'),{statusCode:res.statusCode}));
        }
        const code=Number(data?.code);
        // Never let a Binance negative error code appear as a successful response.
        if(res.statusCode>=200&&res.statusCode<300&&!(Number.isFinite(code)&&code<0))return resolve(data);
        const err=Object.assign(Error(typeof data?.msg==='string'?data.msg:'Erro HTTP Binance '+res.statusCode),
          {binanceCode:Number.isFinite(code)?code:undefined,statusCode:res.statusCode});
        reject(err);
      });
    });
    req.on('timeout',()=>req.destroy(Error('Tempo esgotado ao conectar à Binance.')));
    req.on('error',reject);
    req.end();
  });
}
const signedPost=(path,key,secret,params)=>requestSigned('POST',path,key,secret,params);
const signedGet=(path,key,secret,params)=>requestSigned('GET',path,key,secret,params);
module.exports={signedQuery,requestSigned,signedPost,signedGet};
