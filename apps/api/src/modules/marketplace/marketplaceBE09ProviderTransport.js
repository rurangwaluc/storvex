"use strict";
// Dedicated read-only transport for a trusted backend worker. Never exposed as an API route.
const { request } = require('node:https');
const { URL } = require('node:url');
const ORIGIN = 'https://api.flutterwave.com';
function reject(code){const e = new Error(code); e.code=code; throw e;}
function createReadOnlyTransport({timeoutMs=10000,maxBytes=262144}={}){
  if (!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>30000||!Number.isInteger(maxBytes)||maxBytes<1024||maxBytes>1048576) reject('BE09_HTTP_CONFIGURATION_INVALID');
  return async function transport(spec){
    if (!spec||spec.method!=='GET'||typeof spec.url!=='string')reject('BE09_HTTP_METHOD_DENIED');
    const url=new URL(spec.url);
    if(url.origin!==ORIGIN||!/^\/v3\/(refunds\/[0-9]+|chargebacks)$/.test(url.pathname))reject('BE09_HTTP_DESTINATION_DENIED');
    if(url.pathname==='/v3/chargebacks' && ([...url.searchParams.keys()].some(x=>!['id','currency'].includes(x))||!/^\d+$/.test(url.searchParams.get('id')||'')||url.searchParams.get('currency')!=='RWF'))reject('BE09_HTTP_QUERY_DENIED');
    if(url.pathname.startsWith('/v3/refunds/') && url.search)reject('BE09_HTTP_QUERY_DENIED');
    const auth=spec.headers?.Authorization;
    if(typeof auth!=='string'||!/^Bearer FLWSECK_[^\s]+$/.test(auth))reject('BE09_HTTP_AUTH_MISSING');
    return new Promise((resolve,rejectPromise)=>{
      const req=request(url,{method:'GET',headers:{Authorization:auth,Accept:'application/json'},timeout:timeoutMs,agent:false},res=>{
        if(res.statusCode!==200){res.resume();rejectPromise(new Error('BE09_HTTP_STATUS_DENIED'));return;}
        if(!/application\/json/i.test(String(res.headers['content-type']||''))){res.resume();rejectPromise(new Error('BE09_HTTP_CONTENT_TYPE_DENIED'));return;}
        let count=0;const chunks=[];
        res.on('data',chunk=>{count+=chunk.length;if(count>maxBytes){req.destroy(new Error('BE09_HTTP_RESPONSE_TOO_LARGE'));return;}chunks.push(chunk);});
        res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{rejectPromise(new Error('BE09_HTTP_INVALID_JSON'));}});
        res.on('error',rejectPromise);
      });
      req.on('timeout',()=>req.destroy(new Error('BE09_HTTP_TIMEOUT')));
      req.on('error',rejectPromise);req.end();
    });
  };
}
module.exports=Object.freeze({createReadOnlyTransport});
