"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateM4FinancialEvidence: check } = require("./marketplaceM4FinancialEvidenceContract");
const good = Object.freeze({
 source:"RESTRICTED_POSTGRES_VERIFIED_LEDGER_READ",tenantId:"test_tenant",requestId:"order_004",
 currency:"RWF",countryCode:"RW",paymentVerified:true,providerPaymentVerified:true,
 providerFeeVerified:true,feeBearer:"SELLER",commissionPolicyApproved:true,
 commissionRateBps:300,commissionBaseKind:"ITEM_SUBTOTAL",ledgerPosted:true,ledgerBalanced:true,
 tenantIsolationVerified:true,noDuplicatePostingVerified:true,refundDisputeReconciled:true,
 settlementReconciled:true,accountRegistryVerified:true,financialReleaseAuthorized:false,
 payoutAuthorized:false,grossAmount:"125000",commissionBaseAmount:"125000",
 platformCommissionAmount:"3750",providerFeeAmount:"4750",
 sellerEntitlementAmount:"116500",providerSettlementAmount:"120250"
});
function result(input=good, tenant="test_tenant", request="order_004") {return check(input,tenant,request);}
test("verified M3 amounts permit INTERNAL review only, never monetary release",()=>{
 const r=result();assert.equal(r.acceptedForInternalReview,true);
 assert.equal(r.authoritativeEvidenceVerified,false);
 assert.equal(r.canDisplayMoney,false);assert.equal(r.canRequestPayout,false);
 assert.equal(r.canApproveSettlement,false);assert.equal(JSON.stringify(r).includes("125000"),false);
});
for(const [name,changes] of Object.entries({
 foreignTenant:{tenantId:"other"},foreignOrder:{requestId:"other"},untrustedSource:{source:"BROWSER"},
 missingFeeProof:{providerFeeVerified:false},wrongFeeBearer:{feeBearer:"PLATFORM"},
 old5PercentPolicy:{commissionRateBps:500},wrongBase:{commissionBaseKind:"TOTAL_WITH_DELIVERY"},
 unposted:{ledgerPosted:false},unbalanced:{ledgerBalanced:false},duplicatePosting:{noDuplicatePostingVerified:false},
 disputed:{refundDisputeReconciled:false},unreconciledSettlement:{settlementReconciled:false},
 payoutEnabled:{payoutAuthorized:true},releaseEnabled:{financialReleaseAuthorized:true},
 wrongCommission:{platformCommissionAmount:"6250"},wrongProviderFee:{providerFeeAmount:"0"},
 wrongEntitlement:{sellerEntitlementAmount:"120000"},wrongProviderSettlement:{providerSettlementAmount:"120251"},
 roundingMismatch:{commissionBaseAmount:"10001",platformCommissionAmount:"300"},
 malformedMoney:{grossAmount:"125000.00"},negativeMoney:{providerFeeAmount:"-1"},
 oversizedMoney:{grossAmount:"99999999999999999999999999999999"}
})) {
 test("fail closed: "+name,()=>assert.equal(result({...good,...changes}).acceptedForInternalReview,false));
}
test("fails closed when owner tenant or request mismatch",()=>{
 assert.equal(result(good,"other").acceptedForInternalReview,false);
 assert.equal(result(good,"test_tenant","other").acceptedForInternalReview,false);
});
test("fails closed on absent evidence",()=>assert.equal(result(null).acceptedForInternalReview,false));
