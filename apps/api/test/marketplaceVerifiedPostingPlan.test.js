"use strict";
const test=require("node:test");const assert=require("node:assert/strict");
const {requireVerifiedPaymentPlan:plan}=require("../src/modules/marketplace/marketplaceVerifiedPostingPlan");
const make=()=>({expected:{tenantId:"tenant_A",reference:"reference_123456",providerTransactionId:"1234",provider:"FLUTTERWAVE",collectionMode:"PLATFORM_COLLECTED",countryCode:"RW",currency:"RWF",amount:"10000",financialOperationsEnabled:false,intentStatus:"PENDING"},provider:{independentlyVerified:true,status:"successful",id:"1234",tx_ref:"reference_123456",currency:"RWF",amount:"10000"},quarantine:{status:"QUARANTINED",disposition:"NEW",credited:false,posted:false,settled:false},policy:{approved:true,tenantId:"tenant_A",countryCode:"RW",currency:"RWF",policyReference:"policy_1",commissionableAmount:"10000",rateBps:500,providerFee:"100"}});
test("balanced plan, no posting authority",()=>{const r=plan(make());assert.equal(r.journal.totalDebits,"10000");assert.equal(r.journal.totalCredits,"10000");assert.equal(r.allocation.commissionAmount,"500");assert.equal(r.allocation.providerFee,"100");assert.equal(r.allocation.sellerProceeds,"9400");assert.equal(r.postingAuthorized,false);});
test("duplicated verified event still creates only non-posting plan",()=>{const x=make();x.quarantine.disposition="DUPLICATE";assert.equal(plan(x).postingAuthorized,false);});
for(const [name,field,change] of [
["tenant mismatch","policy",{tenantId:"tenant_B"}],
["unapproved policy","policy",{approved:false}],
["provider amount mismatch","provider",{amount:"9999"}],
["unverified provider","provider",{independentlyVerified:false}],
["provider reference mismatch","provider",{tx_ref:"another_reference"}],
["currency mismatch","provider",{currency:"UGX"}],
["attempted live activation","expected",{financialOperationsEnabled:true}],
["untrusted quarantine","quarantine",{posted:true}],
["out of scope seller collected","expected",{collectionMode:"SELLER_COLLECTED"}],
["unactivated market","expected",{countryCode:"UG"}],
]) test(name,()=>{const x=make();Object.assign(x[field],change);assert.throws(()=>plan(x));});
test("reject commission exceeding gross",()=>{const x=make();x.policy.rateBps=10000;x.policy.providerFee="1";assert.throws(()=>plan(x));});
