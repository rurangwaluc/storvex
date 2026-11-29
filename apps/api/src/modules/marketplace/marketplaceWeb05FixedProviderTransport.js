"use strict";
/* Strict, read-only Flutterwave transport for the WEB-05 internal worker.
 * Never mount as an HTTP handler. Disabled unless explicitly injected.
 */
const ROOT = 'https://api.flutterwave.com/v3/';
const ALLOWED = /^(transactions\/[1-9][0-9]{0,18}\/verify|transfers\/[1-9][0-9]{0,18})$/;
const KEY = /^Bearer FLWSECK_[A-Za-z0-9_-]{12,}$/;
function fail() { throw new Error('WEB05_PROVIDER_GET_FAILED'); }
function createWeb05FixedProviderTransport({enabled=false,fetchImpl=globalThis.fetch,timeoutMs=5500}={}) {
  return async function transport(request) {
    if(enabled!==true || typeof fetchImpl!=='function' ||
       !Number.isInteger(timeoutMs) || timeoutMs<500 || timeoutMs>7500) fail();
    if(!request || request.method!=='GET' || typeof request.url!=='string' ||
       !request.url.startsWith(ROOT) || !ALLOWED.test(request.url.slice(ROOT.length)) ||
       !request.headers || !KEY.test(request.headers.Authorization || '') ||
       request.headers.Accept !== 'application/json') fail();
    const ac = new AbortController();
    const timer = setTimeout(()=>ac.abort(),timeoutMs);
    try {
      const response = await fetchImpl(request.url, {
        method:'GET', redirect:'error', signal:ac.signal,
        headers: {Authorization:request.headers.Authorization,Accept:'application/json'},
      });
      if(response?.status!==200 || !response.headers ||
         !/application\/json/i.test(response.headers.get('content-type')||'')) fail();
      const length=Number(response.headers.get('content-length'));
      if(Number.isFinite(length) && length>131072) fail();
      // Bound the in-memory response size even if Content-Length is absent.
      const body=await response.text();
      if(typeof body!=='string' || Buffer.byteLength(body,'utf8')>131072) fail();
      const parsed=JSON.parse(body);
      if(!parsed || typeof parsed!=='object' || Array.isArray(parsed)) fail();
      return parsed;
    } catch { fail(); }
    finally { clearTimeout(timer); }
  };
}
module.exports=Object.freeze({createWeb05FixedProviderTransport});
