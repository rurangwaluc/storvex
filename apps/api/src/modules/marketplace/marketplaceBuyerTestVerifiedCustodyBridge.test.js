'use strict';
const test=require('node:test'); const assert=require('node:assert/strict');
const {createBuyerVerifiedTestCustodyBridge:create}=require('./marketplaceBuyerTestVerifiedCustodyBridge');
const {readVerifiedTestCharge:read}=require('./marketplaceBuyerFlutterwaveTestVerifiedRead');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-12345678'};
const e={source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',tenantId:'tenant1',attemptId:'attempt1',intentId:'intent1',provider:'FLUTTERWAVE',countryCode:'RW',currency:'RWF',intentStatus:'PROCESSING',attemptStatus:'PENDING',reference:'svx_test_ref_1234',transactionId:'123456',amount:'125000',providerFeeVerified:false,postingAuthorized:false,payoutAuthorized:false,stockReserved:true,policyApproved:true,commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',commissionPolicyId:'policy1',commissionBaseAmount:'120000',approvedFeeBearer:'SELLER'};
const verified={provider:'FLUTTERWAVE',reference:e.reference,providerTransactionId:e.transactionId,amount:e.amount,currency:'RWF',providerPaymentVerified:true,providerFeeVerified:true,providerFeeAmount:'2500',providerSettlementAmount:'122500',financialPostingAuthorized:false,payoutAuthorized:false,ledgerPosted:false};
const bridge=(opts={})=>create({enabled:true,env,loadExpected:async()=>e,verify:async()=>verified,runRestrictedTransaction:async fn=>fn({stageVerifiedBuyerEvidence:async()=>({disposition:'NEW',financialPostingAuthorized:false,payoutAuthorized:false,custodyCommitted:true})}),...opts});
test('verified charge stages through restricted transaction and does not post',async()=>{let seen;let txCount=0;const b=bridge({runRestrictedTransaction:async fn=>{txCount++;return fn({stageVerifiedBuyerEvidence:async x=>{seen=x;return {disposition:'NEW',financialPostingAuthorized:false,payoutAuthorized:false,custodyCommitted:true};}})}});const result=await b.verifyAndStage({tenantId:'tenant1',attemptId:'attempt1'});assert.equal(txCount,1);assert.equal(seen.providerFeeAmount,'2500');assert.equal(seen.financialPostingAuthorized,false);assert.equal(result.providerFeeReconciled,true)});
test('missing fee quarantined and does not invent 0',async()=>{let seen;const b=bridge({verify:async()=>({...verified,providerFeeVerified:false,providerFeeAmount:null}),runRestrictedTransaction:async fn=>fn({stageVerifiedBuyerEvidence:async x=>{seen=x;return {disposition:'NEW',financialPostingAuthorized:false,payoutAuthorized:false,custodyCommitted:true}}})});const r=await b.verifyAndStage({tenantId:'tenant1',attemptId:'attempt1'});assert.equal(seen.providerFeeAmount,null);assert.equal(r.providerFeeReconciled,false)});
test('rejects financial posting authority forged by writer',async()=>{await assert.rejects(()=>bridge({runRestrictedTransaction:async fn=>fn({stageVerifiedBuyerEvidence:async()=>({disposition:'NEW',financialPostingAuthorized:true,payoutAuthorized:false,custodyCommitted:true})})}).verifyAndStage({tenantId:'tenant1',attemptId:'attempt1'}),/DENIED/)});
test('rejects custody changed between read and write',async()=>{let count=0;await assert.rejects(()=>bridge({loadExpected:async()=>++count===1?e:{...e,amount:'125001'}}).verifyAndStage({tenantId:'tenant1',attemptId:'attempt1'}),/DENIED/)});
test('rejects provider response mismatch',async()=>{await assert.rejects(()=>bridge({verify:async()=>({...verified,reference:'fake'})}).verifyAndStage({tenantId:'tenant1',attemptId:'attempt1'}),/DENIED/)});
test('disabled and production modes do not resolve provider',async()=>{for(const options of [{enabled:false},{env:{...env,NODE_ENV:'production'}},{env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}}])assert.throws(()=>create({enabled:true,loadExpected:async()=>e,runRestrictedTransaction:async()=>{},verify:async()=>verified,...options}),/DENIED/)});
test('rejects browser-supplied financial fields and malformed IDs',async()=>{await assert.rejects(()=>bridge().verifyAndStage({tenantId:'tenant1',attemptId:'bad !',amount:'2'}),/DENIED/)});
const fetchData={id:123456,tx_ref:e.reference,amount:125000,currency:'RWF',status:'successful',app_fee:2500,merchant_fee:0,charged_amount:125000,amount_settled:122500};
const fetcher=data=>async()=>({ok:true,headers:{get:()=> 'application/json'},text:async()=>JSON.stringify({status:'success',data})});
test('auth provider fee + settlement reconcile exactly',async()=>{const r=await read({expected:e,env,fetchImpl:fetcher(fetchData)});assert.equal(r.providerFeeVerified,true);assert.equal(r.providerFeeAmount,'2500');assert.equal(r.providerSettlementAmount,'122500')});
for(const [name,change] of Object.entries({missing:{app_fee:undefined},fractional:{app_fee:2.5},settlement:{amount_settled:122501},charged:{charged_amount:125001},merchant:{merchant_fee:1}}))test('no trusted fee for '+name,async()=>{const r=await read({expected:e,env,fetchImpl:fetcher({...fetchData,...change})});assert.equal(r.providerFeeVerified,false);assert.equal(r.providerFeeAmount,null);assert.equal(r.financialPostingAuthorized,false)});


test('unapproved 5 percent admission denied', async () => {
  const b = bridge({
    loadExpected: async () => ({
      ...e,
      commissionRateBps: 500
    })
  });

  await assert.rejects(
    b.verifyAndStage({
      tenantId: 'tenant1',
      attemptId: 'attempt1'
    }),
    /SVX_BUYER_VERIFIED_CUSTODY_DENIED/
  );
});
