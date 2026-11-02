'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {plan}=require('../src/modules/marketplace/marketplaceBE10DryRunPlanner');
const base={tenantId:'t1',settlementReference:'s1',idempotencyKey:'key1',countryCode:'RW',currency:'RWF',
 items:[{tenantId:'t1',transactionId:'tx1',currency:'RWF',authoritativeSellerPayable:'9500',reservedSettlements:'1000',proposedAmount:'8000'}],
 kyc:{verified:true,sellerActive:true,destinationVerified:true},
 ledger:{reconciled:true,posted:true},provider:{eligible:true,methodApproved:true},
 controls:{manualReviewCleared:true,noHold:true,noDispute:true,noRefundConflict:true}};
function make(changes){return plan({...base,...changes});}
test('eligible simulation never permits approval or transfer',()=>{let x=make();assert.equal(x.total,'8000');assert.equal(x.status,'DRY_RUN_ELIGIBLE');assert.equal(x.payoutAuthorized,false);assert.equal(x.providerTransferAuthorized,false);assert.equal(x.settlementApprovalAuthorized,false);assert.equal(x.requiresProtectedDbRevalidation,true);});
test('KYC and risk blocks require intervention',()=>{let x=make({kyc:{...base.kyc,verified:false},controls:{...base.controls,noHold:false}});assert.equal(x.status,'MANUAL_INTERVENTION_REQUIRED');assert.deepEqual(x.blockers,['SELLER_KYC','NO_SETTLEMENT_HOLD']);});
test('cross tenant item fails closed',()=>assert.throws(()=>make({items:[{...base.items[0],tenantId:'t2'}]}),/BE10_TENANT_DENIED/));
test('over allocation fails',()=>assert.throws(()=>make({items:[{...base.items[0],proposedAmount:'8501'}]}),/BE10_EXCEEDS_SELLER_PAYABLE/));
test('duplicate transaction fails',()=>assert.throws(()=>make({items:[base.items[0],base.items[0]]}),/BE10_DUPLICATE_TRANSACTION/));
test('incorrect currencies fail',()=>assert.throws(()=>make({currency:'USD'}),/BE10_MARKET_DISABLED/));
test('unknown evidence cannot be treated as approval',()=>assert.throws(()=>make({kyc:{...base.kyc,verified:'yes'}}),/BE10_EVIDENCE_MISSING/));
test('noninteger and overflow fail',()=>{for(const n of ['0.1','01','-1','9223372036854775808'])assert.throws(()=>make({items:[{...base.items[0],proposedAmount:n}]}));});
test('missing controls fail',()=>assert.throws(()=>make({controls:null}),/BE10_EVIDENCE_MISSING/));
test('item currency mismatch fails',()=>assert.throws(()=>make({items:[{...base.items[0],currency:'UGX'}]}),/BE10_CURRENCY_MISMATCH/));
