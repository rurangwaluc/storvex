'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWeb05FlutterwaveTransport } = require('./marketplaceWeb05FlutterwaveTransport');
const { createWeb05TrustedProviderReviewRuntime } = require('./marketplaceWeb05TrustedProviderReviewRuntime');
const SECRET = 'FLWSECK_LOCAL_TEST_123456789';
const auth = { Authorization: `Bearer ${SECRET}` };
const req = { method: 'GET', url:'https://api.flutterwave.com/v3/refunds/987654',headers:auth };
function response(data, { code = 200, type = 'application/json', length } = {}) {
  const bytes = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));
  const stream = new ReadableStream({start(c){c.enqueue(bytes);c.close();}});
  return { ok: code >= 200 && code < 300, headers:{get(n){return n==='content-type'?type:n==='content-length'?length:null;}},body:stream };
}
const good = {status:'success',data:{id:987654,transaction_id:123456,flw_ref:'ref-987',amount_refunded:5000,status:'completed-momo'}};
const expected = {kind:'REFUND',tenantId:'t1',recordId:'r1',provider:'FLUTTERWAVE',currency:'RWF',status:'AWAITING_PROVIDER_CHECK',providerTransactionId:'123456',providerRefundId:'987654',providerRefundReference:'ref-987',amount:'5000'};
function run(over = {}) {return createWeb05TrustedProviderReviewRuntime({enabled:true, loadExpected:async()=>expected,secretKey:SECRET,fetchImpl:async()=>response(good),...over});}
test('network review succeeds but cannot authorize posting or money release',async()=>{const r=await run().review('REFUND','t1','r1');assert.equal(r.amount,'5000');assert.equal(r.postingAuthorized,false);assert.equal(r.releaseAuthorized,false);});
test('disabled by default',()=>assert.throws(()=>createWeb05TrustedProviderReviewRuntime(),/WEB05_REVIEW_DISABLED/));
test('database expected loader required',()=>assert.throws(()=>run({loadExpected:null}),/WEB05_DB_LOADER_REQUIRED/));
test('secret required',()=>assert.throws(()=>run({secretKey:'bad'}),/WEB05_SECRET_REQUIRED/));
test('invalid caller request rejected',async()=>assert.rejects(run().review('REFUND','t1','../evil'),/WEB05_REVIEW_INPUT_INVALID/));
test('cross-tenant expected rejected',async()=>assert.rejects(run({loadExpected:async()=>({...expected,tenantId:'t2'})}).review('REFUND','t1','r1'),/WEB05_EXPECTED_NOT_TRUSTED/));
test('transport fixes URL and headers and disables redirects',async()=>{let seen; const tr=createWeb05FlutterwaveTransport({fetchImpl:async(u,o)=>{seen={u,o};return response(good);}});await tr(req);assert.equal(seen.o.method,'GET');assert.equal(seen.o.redirect,'error');assert.equal(seen.o.cache,'no-store');assert.deepEqual(Object.keys(seen.o.headers).sort(),['Accept','Authorization']);});
for(const bad of ['http://api.flutterwave.com/v3/refunds/1','https://evil.example/v3/refunds/1','https://api.flutterwave.com/v3/refunds/1?next=evil','https://api.flutterwave.com/v3/transactions/1','https://api.flutterwave.com/v3/refunds/../../x','https://api.flutterwave.com/v3/transfers/1'])test(`endpoint denied: ${bad}`,async()=>assert.rejects(createWeb05FlutterwaveTransport({fetchImpl:async()=>response(good)})({...req,url:bad}),/WEB05_ENDPOINT_FORBIDDEN/));
test('bad bearer denied',async()=>assert.rejects(createWeb05FlutterwaveTransport({fetchImpl:async()=>response(good)})({...req,headers:{Authorization:'Bearer fake'}}),/WEB05_BEARER_INVALID/));
test('http error denied',async()=>assert.rejects(createWeb05FlutterwaveTransport({fetchImpl:async()=>response(good,{code:401})})(req),/WEB05_PROVIDER_HTTP_REJECTED/));
test('non-JSON denied',async()=>assert.rejects(createWeb05FlutterwaveTransport({fetchImpl:async()=>response(good,{type:'text/html'})})(req),/WEB05_PROVIDER_CONTENT_TYPE/));
test('declared oversized response denied',async()=>assert.rejects(createWeb05FlutterwaveTransport({fetchImpl:async()=>response(good,{length:'999999'})})(req),/WEB05_RESPONSE_TOO_LARGE/));
test('stream oversized response denied',async()=>{const tr=createWeb05FlutterwaveTransport({fetchImpl:async()=>response('x'.repeat(2000)),maxBytes:1024});await assert.rejects(tr(req),/WEB05_RESPONSE_TOO_LARGE/);});
test('malformed JSON denied',async()=>assert.rejects(createWeb05FlutterwaveTransport({fetchImpl:async()=>response('{oops')})(req),/WEB05_PROVIDER_JSON_INVALID/));
test('provider network failure denied',async()=>assert.rejects(createWeb05FlutterwaveTransport({fetchImpl:async()=>{throw Error('network');}})(req),/WEB05_PROVIDER_NETWORK_FAILED/));
test('wrong refund status denied after GET',async()=>assert.rejects(run({fetchImpl:async()=>response({...good,data:{...good.data,status:'completed'}})}).review('REFUND','t1','r1'),/WEB05_REFUND_NOT_FINALLY_PAID/));
