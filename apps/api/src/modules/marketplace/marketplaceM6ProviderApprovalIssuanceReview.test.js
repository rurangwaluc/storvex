'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {reviewM6ProviderApproval:run}=require('./marketplaceM6ProviderApprovalIssuanceReview');
const {initiateGuardedM6Checkout}=require('./marketplaceM6GuardedProviderOrchestrator');
const core={reference:'svx_live_m6_approval_review_00001',tenantId:'27f6b58b-6b89-4aa4-a68e-fa7b21bec8de',orderId:'fbc021f9-eedc-4d52-a411-afb94ebda3b3',intentId:'svx_int_m6_approval_00001',attemptId:'svx_att_m6_approval_00001'};
const custody={...core,source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',sellerBearsProviderFee:true,policyApproved:true,stockReserved:true,idempotencyReserved:true,payoutAuthorized:false,financialReleaseAuthorized:false};
function args(patch={}) {const verified=async k=>({...k,verified:true,evidenceId:'evidence_isolated_123456'});return {reference:core.reference,readCommittedCustody:async()=>({...custody}),verifySellerOwner:verified,verifyMerchantAccount:verified,verifyWebhookReadiness:verified,verifyRecoveryReadiness:verified,verifyFinancialPolicy:verified,recordReviewedEvidence:async ({core:c,status})=>({...c,committed:true,status}),...patch};}
test('complete independent checks produce non-authorizing review only',async()=>{const r=await run(args());assert.equal(r.reviewRecorded,true);assert.equal(r.providerCheckoutAuthorized,false);assert.equal(r.source,'M6_NON_AUTHORIZING_APPROVAL_REVIEW');});
test('review cannot be passed as trusted orchestrator approval',async()=>{const r=await run(args());let transports=0;await assert.rejects(initiateGuardedM6Checkout({reference:core.reference,loadAuthorization:async()=>r,store:{claim:async()=>{},confirm:async()=>{},quarantine:async()=>{}},transport:async()=>{transports++;}}),/M6_PROVIDER_APPROVAL_DENIED/);assert.equal(transports,0);});
test('missing verifier denied',async()=>{await assert.rejects(run(args({verifyWebhookReadiness:undefined})),/NOT_AUTHORIZED/);});
test('missing custody denied',async()=>{await assert.rejects(run(args({readCommittedCustody:async()=>null})),/NOT_AUTHORIZED/);});
test('synthetic tenant identifier denied',async()=>{await assert.rejects(run(args({readCommittedCustody:async()=>({...custody,tenantId:'m2_accept_tenant_a'})})),/NOT_AUTHORIZED/);});
test('incorrect commission denied',async()=>{await assert.rejects(run(args({readCommittedCustody:async()=>({...custody,commissionRateBps:500})})),/NOT_AUTHORIZED/);});
test('seller owner evidence mismatch denied',async()=>{await assert.rejects(run(args({verifySellerOwner:async()=>({...core,tenantId:'wrong',verified:true,evidenceId:'evidence_isolated_123456'})})),/NOT_AUTHORIZED/);});
test('unverified merchant approval denied',async()=>{await assert.rejects(run(args({verifyMerchantAccount:async()=>({...core,verified:false,evidenceId:'evidence_isolated_123456'})})),/NOT_AUTHORIZED/);});
test('unverified webhook denied',async()=>{await assert.rejects(run(args({verifyWebhookReadiness:async()=>({...core,verified:false,evidenceId:'evidence_isolated_123456'})})),/NOT_AUTHORIZED/);});
test('unverified recovery denied',async()=>{await assert.rejects(run(args({verifyRecoveryReadiness:async()=>({...core,verified:false,evidenceId:'evidence_isolated_123456'})})),/NOT_AUTHORIZED/);});
test('unverified financial policy denied',async()=>{await assert.rejects(run(args({verifyFinancialPolicy:async()=>({...core,verified:false,evidenceId:'evidence_isolated_123456'})})),/NOT_AUTHORIZED/);});
test('no committed review record denied',async()=>{await assert.rejects(run(args({recordReviewedEvidence:async()=>({...core,committed:false,status:'REVIEWED_NOT_APPROVED'})})),/NOT_AUTHORIZED/);});
