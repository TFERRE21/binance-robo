'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {signedQuery,requestSigned}=require('../backend/services/binanceSignedRequest');
const dust=require('../backend/services/smallBalances');
const now=()=>1770000000000;
const params={targetAsset:'USDT',accountType:'SPOT',asset:'GRAM,ERA,NEIRO,PEPE',clientId:'abc123'};
const expected='targetAsset=USDT&accountType=SPOT&asset=GRAM%2CERA%2CNEIRO%2CPEPE&clientId=abc123&timestamp=1770000000000&signature=1ab74da5db292a1bd46a6de715340d4875c46e7960f2aef183149b0da53c4556';
function mockHttp(response,status=200){
 const requests=[];
 const transport={request(options,callback){
   const record={options,body:''};requests.push(record);
   const req=new EventEmitter();
   req.write=v=>{record.body+=String(v);};
   req.end=v=>{if(v)req.write(v);queueMicrotask(()=>{const res=new EventEmitter();res.statusCode=status;callback(res);res.emit('data',JSON.stringify(response));res.emit('end');});};
   req.destroy=e=>req.emit('error',e);
   return req;
 }};
 return {transport,requests};
}
test('4 asset dust payload is encoded once and signed over exact bytes',()=>{
 assert.equal(signedQuery(dust.DUST_CONVERT,'test-secret',params,now()),expected);
 assert.equal(new URLSearchParams(expected).get('asset'),params.asset);
 assert.equal(new URLSearchParams(expected).get('recvWindow'),null);
});
test('POST sends only the signed query; does not write a form body',async()=>{
 const {transport,requests}=mockHttp({transferResult:[]});
 const result=await requestSigned('POST',dust.DUST_CONVERT,'dummy-key','test-secret',params,{transport,now});
 assert.deepEqual(result,{transferResult:[]});
 assert.equal(requests.length,1);
 assert.equal(requests[0].options.hostname,'api.binance.com');
 assert.equal(requests[0].options.method,'POST');
 assert.equal(requests[0].options.path,dust.DUST_CONVERT+'?'+expected);
 assert.equal(requests[0].options.headers['Content-Length'],'0');
 assert.equal(requests[0].body,'');
 assert.equal(requests[0].options.headers['X-MBX-APIKEY'],'dummy-key');
 assert.ok(!requests[0].options.path.includes('test-secret'));
});
test('query encodes special characters, avoids duplicate signing fields, and preserves GET/Convert compatibility',async()=>{
 const {transport,requests}=mockHttp({orderStatus:'SUCCESS'});
 await requestSigned('GET',dust.STATUS,'dummy-key','test-secret',{quoteId:'a+b/= &ç',signature:'wrong',timestamp:1,recvWindow:1},{transport,now});
 const query=requests[0].options.path.split('?')[1],decoded=new URLSearchParams(query);
 assert.match(query,/quoteId=a%2Bb%2F%3D%20%26%C3%A7/);
 assert.equal(decoded.get('quoteId'),'a+b/= &ç');
 assert.deepEqual(decoded.getAll('timestamp'),[String(now())]);
 assert.deepEqual(decoded.getAll('recvWindow'),['10000']);
 assert.equal(decoded.getAll('signature').length,1);
});
test('signature rejection is surfaced without retrying the POST',async()=>{
 for(const status of [400,200]){
   const {transport,requests}=mockHttp({code:-1022,msg:'Signature for this request is not valid.'},status);
   await assert.rejects(requestSigned('POST',dust.DUST_CONVERT,'dummy-key','test-secret',params,{transport,now}),e=>e.binanceCode===-1022&&e.statusCode===status);
   assert.equal(requests.length,1);
 }
 assert.match(dust.publicReason({binanceCode:-1022}),/Assinatura.*-1022/);
});
test('definitely rejected Convert acceptance does not create false success or retry',async()=>{
 const old={asset:'GRAM',free:'1',method:'CONVERT',toAmount:0.9};
 let accepts=0,statusChecks=0;
 const result=await dust.executeOne({old,accountInfo:{balances:[{asset:'GRAM',free:'1',locked:'0'}]},prices:{GRAMUSDT:'1'},protectedAssets:new Set(),post:async path=>{
   if(path===dust.QUOTE)return {quoteId:'test',fromAmount:'1',toAmount:'0.9',validTimestamp:Date.now()+1000};
   accepts++;
   throw Object.assign(Error('invalid signature'),{binanceCode:-1022,statusCode:400});
 },get:async()=>{statusChecks++;throw Error('not found');}});
 assert.equal(result.status,'REJECTED');assert.equal(accepts,1);assert.equal(statusChecks,0);
});
