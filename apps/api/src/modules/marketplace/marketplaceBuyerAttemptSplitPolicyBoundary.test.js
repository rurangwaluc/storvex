"use strict";
const test=require('node:test');
const a=require('node:assert/strict');
const {reserveBuyerAttemptReview}=require('./marketplaceBuyerAttemptCustodyBoundary');
const crypto=require('node:crypto');
const common={buyerId:'buyer_001',sessionId:'session_001',orderId:'order_001',idempotencyKey:'idempotency_123456',
  restrictedDb:{roleVerified:true,canPostFinancials:false,canTransfer:false},hmacSecret:'x'.repeat(64)};
function custody(params){return {intentId:params[0],attemptId:params[1],reference:params[2],buyerId:params[3],orderId:params[5],tenantId:'tenant_1',
  provider:'FLUTTERWAVE',currency:'RWF',countryCode:'RW',status:'PENDING',intentStatus:'PROCESSING',
  checkoutAuthorized:true,authority:'RESTRICTED_POSTGRES_BUYER_CHECKOUT',durable:true,buyerAuthorized:true,
  sessionRevalidatedUnderLock:true,policySnapshotApproved:true,stockReserved:true,financialOperationsEnabled:false,
  collectionMode:'PLATFORM_COLLECTED',split:null,subaccounts:null,customer:{email:'buyer@example.test'},
  paymentVerified:false,ledgerPosted:false,postingAuthorized:false,releaseAuthorized:false,payoutAuthorized:false,amount:'125000'};}
const approved={commissionPolicyId:'approved_policy_v2',commissionRateBps:300,commissionBaseAmount:'100000',
  commissionBaseKind:'ITEM_SUBTOTAL',policyStatus:'APPROVED',policyApproved:true,sellerBearsProviderFee:true};
async function invoke(extra,requireSplitPolicy=true){return reserveBuyerAttemptReview({...common,requireSplitPolicy,
  runRestricted:async(_db,{params})=>[{custody:{...custody(params),...extra}}]});}
test('rejects missing attested policy when split is required',async()=>{
  await a.rejects(invoke({}),/BUYER_ATTEMPT_CUSTODY_UNAVAILABLE/);
});
test('preserves verified 3 percent policy from restricted custody only',async()=>{
  const r=await invoke(approved);
  a.equal(r.commissionRateBps,300);a.equal(r.commissionBaseAmount,'100000');
  a.equal(r.commissionPolicyId,'approved_policy_v2');a.equal(r.policyApproved,true);
  a.equal(r.financialOperationsEnabled,false);a.equal(r.payoutAuthorized,false);
});
test('rejects unapproved, 5 percent, and over-gross policy evidence',async()=>{
  for(const change of [{policyApproved:false},{commissionRateBps:500},{commissionBaseAmount:'125001'},
    {sellerBearsProviderFee:false},{policyStatus:'DRAFT'}])
    await a.rejects(invoke({...approved,...change}),/BUYER_ATTEMPT_CUSTODY_UNAVAILABLE/);
});
test('legacy non-split custody stays compatible',async()=>{
  const r=await invoke({},false);a.equal(r.commissionPolicyId,undefined);
});
