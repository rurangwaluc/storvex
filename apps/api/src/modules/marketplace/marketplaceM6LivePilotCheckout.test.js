"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const {pilotCheckoutContract,createLivePilotCheckout}=require('./marketplaceM6LivePilotCheckout');
const tenant='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';
const env={NODE_ENV:'production',STORVEX_M6_LIVE_PILOT_ENABLED:'true',FLUTTERWAVE_LIVE_ENABLED:'true',STORVEX_M6_LIVE_PILOT_TENANT_ID:tenant,STORVEX_MARKETPLACE_FLW_LIVE_SECRET:'FLWSECK-fixture_not_a_real_key'};
const trusted={source:'RESTRICTED_SERVER_DB_TRANSACTION',tenantId:tenant,orderId:'fbc021f9-eedc-4d52-a411-afb94ebda3b3',ownerAuthorized:true,tenantActive:true,providerAccountApproved:true,webhookReady:true,recoveryReady:true,idempotencyReserved:true,checkoutReviewApproved:true,policyApproved:true,commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',sellerBearsProviderFee:true,currency:'RWF',countryCode:'RW',paymentVerified:false,payoutAuthorized:false,autoSettlementAuthorized:false,financialReleaseAuthorized:false,reference:'svx_live_pilot_order_00001',amount:'1000',splitInstruction:null,subaccounts:null};
const customer={email:'test@example.invalid'};
const redirectUrl='https://storvex.rw/marketplace/payment/return';
const args={env,trusted,customer,redirectUrl};
test('valid trusted contract returns no browser split',()=>{const p=pilotCheckoutContract(args);assert.equal(p.amount,1000);assert.equal(p.subaccounts,undefined);});
for(const [name,override] of [
 ['disabled flag',{env:{...env,STORVEX_M6_LIVE_PILOT_ENABLED:'false'}}],
 ['wrong tenant',{trusted:{...trusted,tenantId:'00000000-0000-4000-8000-000000000001'}}],
 ['non-owner',{trusted:{...trusted,ownerAuthorized:false}}],
 ['unapproved provider',{trusted:{...trusted,providerAccountApproved:false}}],
 ['unready webhook',{trusted:{...trusted,webhookReady:false}}],
 ['unreserved idempotency',{trusted:{...trusted,idempotencyReserved:false}}],
 ['wrong commission',{trusted:{...trusted,commissionRateBps:500}}],
 ['browser controlled split',{trusted:{...trusted,splitInstruction:{}}}],
 ['payout enabled',{trusted:{...trusted,payoutAuthorized:true}}],
 ['untrusted provenance',{trusted:{...trusted,source:'BROWSER'}}],
 ['bad redirect',{redirectUrl:'https://example.com/return'}],
 ['TEST key',{env:{...env,STORVEX_MARKETPLACE_FLW_LIVE_SECRET:'FLWSECK_TEST-fixture123'}}]
])test(`fail closed: ${name}`,()=>assert.throws(()=>pilotCheckoutContract({...args,...override}),/M6_LIVE_/));
test('mock checkout confirms only URL, never paid state',async()=>{
 let seen;const result=await createLivePilotCheckout({...args,transport:async(url,options)=>{
 seen={url,options};return {ok:true,json:async()=>({status:'success',data:{link:'https://checkout.flutterwave.com/v3/hosted/pay/flwlnk-fixture'}})};
 }});
 assert.equal(seen.url,'https://api.flutterwave.com/v3/payments');
 assert.equal(JSON.parse(seen.options.body).amount,1000);
 assert.equal(JSON.parse(seen.options.body).subaccounts,undefined);
 assert.equal(result.paymentVerified,false);assert.equal(result.payoutAuthorized,false);
});
test('provider non-checkout URL rejected',async()=>assert.rejects(createLivePilotCheckout({...args,transport:async()=>({ok:true,json:async()=>({status:'success',data:{link:'https://attacker.invalid/steal'}})})}),/M6_LIVE_PROVIDER_RESPONSE_INVALID/));
test('no transport means no network',async()=>assert.rejects(createLivePilotCheckout(args),/M6_LIVE_TRANSPORT_UNAVAILABLE/));
