'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {reviewBuyerPayment,inspectVerifiedPaymentForLedger}=require('./marketplaceBuyerPaymentTransactionCoordinator');
const orderId='order_123456789012';
const base=()=>({buyer:{id:'buyer_123',active:true},session:{buyerId:'buyer_123',active:true,revoked:false},
 order:{id:orderId,tenantId:'tenant_123',buyerId:'buyer_123',status:'CONFIRMED',paymentVerified:false,refunded:false,cancelled:false,currency:'RWF',totalAmount:'125000'},
 review:{orderId,tenantId:'tenant_123',buyerId:'buyer_123',serverConfirmed:true,stockReserved:true,expired:false,countryCode:'RW',currency:'RWF',amount:'125000'},
 policy:{approved:true,tenantId:'tenant_123',countryCode:'RW',currency:'RWF',rateBps:500,sellerBearsProviderFee:true,approvedSnapshotMatches:true},
 controls:{source:'TRUSTED_SERVER_TRANSACTION',releaseAuthorized:false,financialOperationsEnabled:false,providerCheckoutAuthorized:false}});
const run=(input=base(),tx={restrictedBuyerPaymentTransaction:true})=>reviewBuyerPayment({buyerSessionToken:'test_session',orderId,withRestrictedTransaction:async fn=>fn(tx),loadLockedEvidence:async()=>input});
test('trusted buyer review stays non-posting, no checkout',async()=>{const r=await run();assert.equal(r.amount,'125000');assert.equal(r.checkoutUrl,null);assert.equal(r.postingAuthorized,false)});
test('wrong buyer denied',async()=>assert.rejects(run({...base(),buyer:{id:'someone_else',active:true}})));
test('tenant mismatch denied',async()=>assert.rejects(run({...base(),review:{...base().review,tenantId:'other'}})));
test('revoked session denied',async()=>assert.rejects(run({...base(),session:{...base().session,revoked:true}})));
test('client amount tamper denied',async()=>assert.rejects(run({...base(),review:{...base().review,amount:'1'}})));
test('unreserved stock denied',async()=>assert.rejects(run({...base(),review:{...base().review,stockReserved:false}})));
test('unrestricted transaction denied',async()=>assert.rejects(run(base(),{restrictedBuyerPaymentTransaction:false})));
test('no transaction dependency denied',async()=>assert.rejects(reviewBuyerPayment({orderId,buyerSessionToken:'token'})));
test('does not call loader before transaction is checked',async()=>{let called=false;await assert.rejects(reviewBuyerPayment({orderId,buyerSessionToken:'token',withRestrictedTransaction:async fn=>fn({}),loadLockedEvidence:async()=>{called=true;return base()}}));assert.equal(called,false)});
const verified=()=>({expected:{financialOperationsEnabled:false,providerCheckoutAuthorized:false,tenantId:'tenant_123',orderId,reference:'ref_123456789012',currency:'RWF',amount:'125000'},provider:{tenantId:'tenant_123',orderId,reference:'ref_123456789012',currency:'RWF',amount:'125000',independentlyVerified:true,status:'successful',provider:'FLUTTERWAVE',verifiedTransactionId:'123456'},policy:{approved:true,tenantId:'tenant_123',rateBps:500,snapshotMatches:true,sellerBearsProviderFee:true,commissionBase:'125000',approvedCommission:'6250'}});
test('verified evidence only yields review not money posting',()=>{const r=inspectVerifiedPaymentForLedger(verified());assert.equal(r.commission,'6250');assert.equal(r.sellerBeforeProviderFee,'118750');assert.equal(r.providerFee,null);assert.equal(r.postingAuthorized,false)});
test('provider order mismatch denied',()=>assert.throws(()=>inspectVerifiedPaymentForLedger({...verified(),provider:{...verified().provider,orderId:'other'}})));
test('provider tenant mismatch denied',()=>assert.throws(()=>inspectVerifiedPaymentForLedger({...verified(),provider:{...verified().provider,tenantId:'other'}})));
test('provider amount mismatch denied',()=>assert.throws(()=>inspectVerifiedPaymentForLedger({...verified(),provider:{...verified().provider,amount:'125001'}})));
test('webhook-only evidence denied',()=>assert.throws(()=>inspectVerifiedPaymentForLedger({...verified(),provider:{...verified().provider,independentlyVerified:false}})));
test('unapproved commission denied',()=>assert.throws(()=>inspectVerifiedPaymentForLedger({...verified(),policy:{...verified().policy,approvedCommission:'6000'}})));
test('unapproved seller fee rule denied',()=>assert.throws(()=>inspectVerifiedPaymentForLedger({...verified(),policy:{...verified().policy,sellerBearsProviderFee:false}})));
test('unapproved financial operations denied',()=>assert.throws(()=>inspectVerifiedPaymentForLedger({...verified(),expected:{...verified().expected,financialOperationsEnabled:true}})));
