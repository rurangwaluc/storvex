'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createWeb05CustodyLedgerBridge} = require('./marketplaceWeb05CustodyLedgerBridge');
const KEY = 'FLWSECK_LOCAL_TEST_123456789';
const refund = Object.freeze({kind:'REFUND',tenantId:'tenant1',recordId:'refund1',refundId:'refund1',
  provider:'FLUTTERWAVE',currency:'RWF',status:'AWAITING_PROVIDER_CHECK',transactionId:'transaction1',
  providerTransactionId:'123456',providerRefundId:'987654',providerRefundReference:'flw-ref-987',
  amount:'5000',policyId:'policy1',commissionRateBps:300,policyStatus:'APPROVED'});
const fee = Object.freeze({kind:'FEE',tenantId:'tenant1',recordId:'transaction1',provider:'FLUTTERWAVE',
  currency:'RWF',status:'AWAITING_PROVIDER_CHECK',transactionId:'transaction1',providerTransactionId:'123456',
  reference:'checkout-1',amount:'5000',approvedFeeBearer:'SELLER',policyId:'policy1',commissionRateBps:300,policyStatus:'APPROVED'});
const refundResponse = {status:'success',data:{id:987654,transaction_id:123456,flw_ref:'flw-ref-987',amount_refunded:5000,status:'completed-momo'}};
const feeResponse = {status:'success',data:{id:123456,tx_ref:'checkout-1',currency:'RWF',status:'successful',amount:5000,app_fee:50}};
function response(value){const bytes=Buffer.from(JSON.stringify(value));return {ok:true,headers:{get(k){return k==='content-type'?'application/json':null;}},body:new ReadableStream({start(c){c.enqueue(bytes);c.close();}})};}
function setup(kind='REFUND', options={}) {
  let reads=0, requests=0, transactions=0; const sql=[]; const e=kind==='REFUND'?refund:fee;
  const loadExpected=async ({tx})=>{reads++;return tx && options.changed ? {...e,amount:'9000'} : (options.expected || e);};
  const fetchImpl=async()=>{requests++;return response(options.providerResponse || (kind==='REFUND'?refundResponse:feeResponse));};
  const runRestrictedTransaction=async callback=>{transactions++;const tx={$queryRaw:async (strings,...values)=>{
    sql.push({statement:strings.join('?'),values});
    if(options.failStage && sql.length===1) throw Error('database denied');
    if(options.failPoster && sql.length===2) throw Error('poster denied');
    return sql.length===1 ? [{staged:values[1]}] : [{posted:'POSTED'}];
  }}; return callback(tx);};
  return {obj:createWeb05CustodyLedgerBridge({enabled:true,allowPrivatePosting:true,loadExpected,secretKey:KEY,fetchImpl,runRestrictedTransaction}),
    sql,counts:()=>({reads,requests,transactions})};
}
test('disabled by default',()=>assert.throws(()=>createWeb05CustodyLedgerBridge(),/WEB05_BRIDGE_DISABLED/));
test('requires restricted transaction boundary',()=>assert.throws(()=>createWeb05CustodyLedgerBridge({enabled:true,allowPrivatePosting:true}),/WEB05_BRIDGE_DB_BOUNDARY_REQUIRED/));
test('full refund reviewed then staged and posted atomically',async()=>{
  const s=setup();const result=await s.obj.verifyStageAndPost('REFUND','tenant1','refund1');
  assert.equal(result.custodyPersisted,true); assert.equal(result.journalPosted,true);
  assert.equal(result.releaseAuthorized,false);assert.equal(result.payoutAuthorized,false);
  assert.equal(s.sql.length,2);assert.match(s.sql[0].statement,/marketplaceWeb05StagePrivateCustody/);
  assert.match(s.sql[1].statement,/marketplaceWeb05PostPrivateAdjustment/);
  assert.equal(s.sql[0].values[6],5000n);assert.equal(s.sql[0].values[7],null);
  assert.equal(s.sql[1].values[2],'refund1');assert.deepEqual(s.counts(),{reads:3,requests:1,transactions:1});
});
test('provider fee reviewed and passed to private SQL transaction',async()=>{
 const s=setup('FEE');const result=await s.obj.verifyStageAndPost('FEE','tenant1','transaction1');
 assert.equal(result.journalPosted,true);assert.equal(s.sql[0].values[6],50n);assert.equal(s.sql[0].values[7],'SELLER');
 assert.equal(s.sql[1].values[2],s.sql[0].values[1]);
});
test('rejects caller-provided provider response (no public argument)',()=>{
 const s=setup();assert.deepEqual(Object.keys(s.obj),['verifyStageAndPost']);
});
test('rejects malformed input before any network or DB',async()=>{
 const s=setup();await assert.rejects(s.obj.verifyStageAndPost('REFUND','tenant1','../evil'),/WEB05_BRIDGE_INPUT_INVALID/);
 assert.deepEqual(s.counts(),{reads:0,requests:0,transactions:0});
});
test('cross tenant expected denied',async()=>{
 const s=setup('REFUND',{expected:{...refund,tenantId:'other'}});await assert.rejects(s.obj.verifyStageAndPost('REFUND','tenant1','refund1'),/WEB05_BRIDGE_EXPECTED_UNTRUSTED/);
 assert.equal(s.counts().requests,0);
});
test('missing approved fee bearer denied',async()=>{
 const s=setup('FEE',{expected:{...fee,approvedFeeBearer:null}});await assert.rejects(s.obj.verifyStageAndPost('FEE','tenant1','transaction1'),/WEB05_BRIDGE_SELLER_FEE_POLICY_REQUIRED/);
 assert.equal(s.counts().requests,0);
});
test('unapproved commission policy denied before provider request',async()=>{
 const s=setup('REFUND',{expected:{...refund,policyStatus:'DRAFT'}});await assert.rejects(s.obj.verifyStageAndPost('REFUND','tenant1','refund1'),/WEB05_BRIDGE_EXPECTED_UNTRUSTED/);
 assert.equal(s.counts().requests,0);
});
test('completed refund does not stage custody',async()=>{
 const s=setup('REFUND',{providerResponse:{...refundResponse,data:{...refundResponse.data,status:'completed'}}});
 await assert.rejects(s.obj.verifyStageAndPost('REFUND','tenant1','refund1'),/WEB05_REFUND_NOT_FINALLY_PAID/);
 assert.equal(s.sql.length,0);assert.equal(s.counts().transactions,0);
});
test('changed expected amount during provider GET blocks SQL',async()=>{
 const s=setup('REFUND',{changed:true});await assert.rejects(s.obj.verifyStageAndPost('REFUND','tenant1','refund1'),/WEB05_BRIDGE_EXPECTED_CHANGED/);
 assert.equal(s.sql.length,0);
});
test('tampered provider fee rejected',async()=>{
 const s=setup('FEE',{providerResponse:{...feeResponse,data:{...feeResponse.data,amount:9000}}});
 await assert.rejects(s.obj.verifyStageAndPost('FEE','tenant1','transaction1'),/WEB05_FEE_AMOUNT_MISMATCH/);
 assert.equal(s.sql.length,0);
});
test('private custody permission failure never invokes poster',async()=>{
 const s=setup('REFUND',{failStage:true});await assert.rejects(s.obj.verifyStageAndPost('REFUND','tenant1','refund1'),/database denied/);
 assert.equal(s.sql.length,1);
});
test('poster failure propagates for transaction rollback',async()=>{
 const s=setup('FEE',{failPoster:true});await assert.rejects(s.obj.verifyStageAndPost('FEE','tenant1','transaction1'),/poster denied/);
 assert.equal(s.sql.length,2);
});
test('missing fee cannot be interpreted as zero',async()=>{
 const s=setup('FEE',{providerResponse:{...feeResponse,data:{...feeResponse.data,app_fee:undefined}}});
 await assert.rejects(s.obj.verifyStageAndPost('FEE','tenant1','transaction1'),/WEB05_AMOUNT_INVALID/);
 assert.equal(s.sql.length,0);
});

test('platform-borne fee denied before provider GET and database transaction',async()=>{
 const s=setup('FEE',{expected:{...fee,approvedFeeBearer:'PLATFORM'}});
 await assert.rejects(s.obj.verifyStageAndPost('FEE','tenant1','transaction1'),/WEB05_BRIDGE_SELLER_FEE_POLICY_REQUIRED/);
 assert.deepEqual(s.counts(),{reads:1,requests:0,transactions:0});
});
test('untrusted or absent fee bearer cannot fall through',async()=>{
 for(const bearer of [undefined,'BUYER','',false]){
  const s=setup('FEE',{expected:{...fee,approvedFeeBearer:bearer}});
  await assert.rejects(s.obj.verifyStageAndPost('FEE','tenant1','transaction1'),/WEB05_BRIDGE_SELLER_FEE_POLICY_REQUIRED/);
  assert.equal(s.counts().requests,0);assert.equal(s.sql.length,0);
 }
});


test('legacy 5pct refund policy cannot enter current posting bridge',async()=>{
  const s=setup('REFUND',{
    expected:{...refund,commissionRateBps:500}
  });
  await assert.rejects(
    s.obj.verifyStageAndPost('REFUND','tenant1','refund1'),
    /WEB05_BRIDGE_EXPECTED_UNTRUSTED/
  );
  assert.equal(s.counts().requests,0);
  assert.equal(s.counts().transactions,0);
});

test('legacy 5pct fee policy cannot enter current posting bridge',async()=>{
  const s=setup('FEE',{
    expected:{...fee,commissionRateBps:500}
  });
  await assert.rejects(
    s.obj.verifyStageAndPost('FEE','tenant1','transaction1'),
    /WEB05_BRIDGE_EXPECTED_UNTRUSTED/
  );
  assert.equal(s.counts().requests,0);
  assert.equal(s.counts().transactions,0);
});
