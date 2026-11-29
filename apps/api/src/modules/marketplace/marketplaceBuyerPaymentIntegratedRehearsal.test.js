"use strict";
// Integration rehearsal through existing BE-06, BE-07, BE-08 code.
// Never a substitute for approved SQL execution, live provider collection or HTTP authorization.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createSandboxCheckout } = require("./marketplaceFlutterwaveSandboxAdapter");
const { verifyAndQuarantine } = require("./marketplaceFlutterwaveWebhookVerification");
const { requireVerifiedPaymentPlan } = require("./marketplaceVerifiedPostingPlan");
const { executeVerifiedPosting } = require("./marketplaceVerifiedPostingExecutor");
const { assertBuyerPaymentInitiation } = require("./marketplaceBuyerPaymentInitiationGuard");

const env = { NODE_ENV:"development", STORVEX_MARKETPLACE_FLW_SANDBOX:"true",
  STORVEX_MARKETPLACE_FLW_TEST_SECRET:"FLWSECK_TEST-reviewOnly12345",
  STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH:"reviewOnlyWebhookHash1234567890" };
const intent = {tenantId:"tenant1", provider:"FLUTTERWAVE",status:"PENDING",reference:"buyerPaymentReview0001",
  amount:125000,currency:"RWF",country:"RW",collectionMode:"PLATFORM_COLLECTED"};
const context = {serverAuthorized:true,reviewOnly:true,financialOperationsEnabled:false,tenantId:"tenant1",country:"RW"};
const customer = {email:"review@example.test"};
const redirectUrl="https://storvex.rw/marketplace/payment/return";
function response(body){return {ok:true,async json(){return body}};}
function rawEvent(id=9876,ref=intent.reference){return Buffer.from(JSON.stringify({event:"charge.completed",data:{id,tx_ref:ref}}));}
function checkBalanced(plan){
 assert.equal(plan.journal.totalDebits,plan.journal.totalCredits);
 assert.equal(plan.journal.totalDebits,"125000");
 assert.equal(plan.allocation.commissionAmount,"6250");
 assert.equal(plan.allocation.sellerProceeds,"118750");
 assert.equal(plan.postingAuthorized,false);
}
const expected={tenantId:"tenant1",reference:intent.reference,providerTransactionId:"9876",provider:"FLUTTERWAVE",collectionMode:"PLATFORM_COLLECTED",countryCode:"RW",currency:"RWF",financialOperationsEnabled:false,intentStatus:"PENDING",amount:"125000"};
const provider={independentlyVerified:true,status:"successful",id:"9876",tx_ref:intent.reference,currency:"RWF",amount:"125000"};
const quarantine={status:"QUARANTINED",disposition:"NEW",credited:false,posted:false,settled:false};
const policy={approved:true,tenantId:"tenant1",currency:"RWF",countryCode:"RW",policyReference:"policyApproved01",rateBps:500,commissionableAmount:"125000",providerFee:"0"};
// Fee=0 here is an explicit synthetic accounting-fixture assumption, NOT a real Flutterwave fee.
// Real provider fee must be independently verified before financial release.

test("TEST checkout link only: no payment or posting authority",async()=>{
 let calls=0;
 const result=await createSandboxCheckout({env,intent,context,customer,redirectUrl,transport:async(url,options)=>{
   calls++;assert.match(url,/api.flutterwave.com\/v3\/payments/);const b=JSON.parse(options.body);
   assert.equal(b.amount,125000);assert.equal(b.currency,"RWF");assert.equal(b.tx_ref,intent.reference);
   assert.equal(b.split,undefined);assert.equal(b.subaccounts,undefined);
   return response({status:"success",data:{link:"https://checkout-v2.dev-flutterwave.com/pay/reviewOnly"}});
 }});
 assert.equal(calls,1);assert.equal(result.verified,false);assert.equal(result.status,"PENDING");assert.ok(result.checkoutUrl);
});
test("TEST adapter rejects client-controlled splits",async()=>{
 let called=false;
 await assert.rejects(createSandboxCheckout({env,intent:{...intent,split:[1]},context,customer,redirectUrl,
 transport:async()=>{called=true;throw Error("should not call")}}),/MARKETPLACE_FLW_CONTRACT_DENIED/);
 assert.equal(called,false);
});
test("TEST adapter rejects unapproved market",async()=>{
 await assert.rejects(createSandboxCheckout({env,intent:{...intent,country:"KE",currency:"KES"},context:{...context,country:"KE"},customer,redirectUrl,
 transport:async()=>{throw Error("should not call")}}),/MARKETPLACE_FLW_MARKET_NOT_ENABLED/);
});
test("WEBHOOK independently verifies and quarantines, never credits",async()=>{
 let writes=0;
 const outcome=await verifyAndQuarantine({headers:{"verif-hash":env.STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH},rawBody:rawEvent(),env,
 loadExpected:async()=>({tenantId:"tenant1",country:"RW",currency:"RWF",amount:125000,financialOperationsEnabled:false,status:"PENDING",provider:"FLUTTERWAVE",reference:intent.reference}),
 verifyProvider:async()=>({id:9876,tx_ref:intent.reference,currency:"RWF",status:"successful",amount:125000}),
 recordQuarantine:async()=>{writes++;return {persisted:true,disposition:"NEW"}}});
 assert.equal(writes,1);assert.deepEqual(outcome,{status:"QUARANTINED",disposition:"NEW",credited:false,posted:false,settled:false});
});
test("WEBHOOK provider amount mismatch denies before write",async()=>{
 let writes=0;
 await assert.rejects(verifyAndQuarantine({headers:{"verif-hash":env.STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH},rawBody:rawEvent(),env,
 loadExpected:async()=>({tenantId:"tenant1",country:"RW",currency:"RWF",amount:125000,financialOperationsEnabled:false,status:"PENDING",provider:"FLUTTERWAVE",reference:intent.reference}),
 verifyProvider:async()=>({id:9876,tx_ref:intent.reference,currency:"RWF",status:"successful",amount:124999}),
 recordQuarantine:async()=>{writes++;return {persisted:true,disposition:"NEW"}}}),/BE07_PROVIDER_MISMATCH/);
 assert.equal(writes,0);
});
test("BE-08 reviewed 5% split is exact and balanced, never posting authority",()=>{
 checkBalanced(requireVerifiedPaymentPlan({expected,provider,quarantine,policy}));
});
test("BE-08 refuses mismatched verified payment",()=>{
 assert.throws(()=>requireVerifiedPaymentPlan({expected,provider:{...provider,amount:"125001"},quarantine,policy}),/BE08_AMOUNT_MISMATCH/);
});
test("buyer initiation enforces 5pct approved seller fee policy",()=>{
 const buyer={id:"buyer1",active:true};
 const session={buyerId:"buyer1",active:true,revoked:false};
 const order={id:"order1",tenantId:"tenant1",buyerId:"buyer1",status:"CONFIRMED",paymentVerified:false,refunded:false,cancelled:false,currency:"RWF",totalAmount:"125000"};
 const review={orderId:"order1",tenantId:"tenant1",buyerId:"buyer1",serverConfirmed:true,stockReserved:true,expired:false,countryCode:"RW",currency:"RWF",amount:"125000"};
 const p={approved:true,tenantId:"tenant1",countryCode:"RW",currency:"RWF",rateBps:500,sellerBearsProviderFee:true,approvedSnapshotMatches:true};
 const controls={source:"TRUSTED_SERVER_TRANSACTION",releaseAuthorized:false,financialOperationsEnabled:false,providerCheckoutAuthorized:false};
 const result=assertBuyerPaymentInitiation({buyer,session,order,review,policy:p,controls});
 assert.equal(result.checkoutAuthorized,false);
 assert.throws(()=>assertBuyerPaymentInitiation({buyer,session,order,review,policy:{...p,rateBps:250},controls}),/BUYER_PAYMENT_POLICY_DENIED/);
});
test("BE-08 refuses unapproved policy",()=>{
 assert.throws(()=>requireVerifiedPaymentPlan({expected,provider,quarantine,policy:{...policy,approved:false}}),/BE08_UNTRUSTED_EVIDENCE/);
});
test("BE-08 restricted executor rejects normal app transaction before query",async()=>{
 let queries=0;
 await assert.rejects(executeVerifiedPosting({tx:{$queryRaw(){queries++}},tenantId:"tenant1",verifiedTransactionId:"verified1",executionContext:{source:"TRUSTED_BACKEND_WORKER",liveFinancialOperations:false}}),/BE08_EXECUTOR_UNAUTHORIZED/);
 assert.equal(queries,0);
});
test("BE-08 restricted executor SQL failure remains fail-closed",async()=>{
 await assert.rejects(executeVerifiedPosting({tx:{__marketplaceRestrictedPostingExecutor:true,$queryRaw(){throw Error("SQL absent")}},tenantId:"tenant1",verifiedTransactionId:"verified1",executionContext:{source:"TRUSTED_BACKEND_WORKER",liveFinancialOperations:false}}),/BE08_POSTING_REJECTED/);
});
