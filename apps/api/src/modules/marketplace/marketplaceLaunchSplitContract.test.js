'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {makeLaunchSplitInstruction:plan}=require('./marketplaceLaunchSplitContract');
const custody=()=>({source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',provider:'FLUTTERWAVE',countryCode:'RW',currency:'RWF',collectionMode:'PLATFORM_COLLECTED',reference:'svx_test_ref_123456',tenantId:'tenant_A',commissionPolicyId:'policy_v2',policyApproved:true,policyStatus:'APPROVED',commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',sellerBearsProviderFee:true,stockReserved:true,financialOperationsEnabled:false,postingAuthorized:false,payoutAuthorized:false,paymentVerified:false,amount:'125000',commissionBaseAmount:'100000'});
const seller=()=>({source:'RESTRICTED_POSTGRES_TENANT_OWNERSHIP',tenantId:'tenant_A',provider:'FLUTTERWAVE',countryCode:'RW',currency:'RWF',status:'VERIFIED',providerSubaccountId:'RS_A8EB7D4D9C66C0B1C75014EE67D4D663'});
test('3% commission excludes delivery and creates a flat split instruction',()=>{const p=plan({custody:custody(),sellerSubaccount:seller()});assert.equal(p.platformCommission,'3000');assert.equal(p.amount,'125000');assert.deepEqual(p.subaccounts,[{id:seller().providerSubaccountId,transaction_charge_type:'flat',transaction_charge:'3000'}]);assert.equal(p.sellerSettlementAmount,null);assert.equal(p.providerFeeAmount,null);assert.equal(p.payoutAuthorized,false);});
test('RWF commission rounds half up without floating point',()=>{const c=custody();c.amount='17';c.commissionBaseAmount='17';assert.equal(plan({custody:c,sellerSubaccount:seller()}).platformCommission,'1');});
for(const [name,change] of [
 ['5% is not the launch rate',c=>{c.commissionRateBps=500}],
 ['unapproved rate',c=>{c.policyStatus='DRAFT'}],
 ['browser custody',c=>{c.source='BROWSER'}],
 ['posting activation',c=>{c.postingAuthorized=true}],
 ['payout activation',c=>{c.payoutAuthorized=true}],
 ['not reserved',c=>{c.stockReserved=false}],
 ['buyer fee policy',c=>{c.sellerBearsProviderFee=false}],
 ['unverified payment state',c=>{c.paymentVerified=true}],
 ['wrong country',c=>{c.countryCode='KE'}],
 ['wrong currency',c=>{c.currency='USD'}],
 ['overstated subtotal',c=>{c.commissionBaseAmount='125001'}],
 ['fractional money',c=>{c.commissionBaseAmount='100.50'}],
 ['negative money',c=>{c.amount='-10'}],
 ['unsafe amount',c=>{c.amount='9223372036854775808'}],
]) test('rejects '+name,()=>{const c=custody();change(c);assert.throws(()=>plan({custody:c,sellerSubaccount:seller()}),/SVX_SPLIT_CONTRACT_DENIED/);});
for(const [name,change] of [
 ['tenant mismatch',s=>{s.tenantId='tenant_B'}],
 ['unverified seller',s=>{s.status='DRAFT'}],
 ['browser-controlled subaccount',s=>{s.source='BROWSER'}],
 ['unapproved subaccount identifier',s=>{s.providerSubaccountId='RS_bad'}],
 ['wrong country',s=>{s.countryCode='KE'}],
]) test('rejects '+name,()=>{const s=seller();change(s);assert.throws(()=>plan({custody:custody(),sellerSubaccount:s}),/SVX_SPLIT_CONTRACT_DENIED/);});
