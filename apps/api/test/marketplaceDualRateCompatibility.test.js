"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const lib=path.join(__dirname,'../src/modules/marketplace');
const {exactSellerAllocation}=require(path.join(lib,'marketplaceVerifiedFeeLedgerGate'));
const {assertBuyerPaymentInitiation}=require(path.join(lib,'marketplaceBuyerPaymentInitiationGuard'));
const {inspectVerifiedPaymentForLedger}=require(path.join(lib,'marketplaceBuyerPaymentTransactionCoordinator'));
const allocation=(rate,base='100000',gross='125000',fee='2500')=>exactSellerAllocation({gross,commissionBase:base,commissionBps:rate,providerFee:fee,settled:String(BigInt(gross)-BigInt(fee))});
for (const [rate,commission,seller] of [[300,'3000','119500'],[500,'5000','117500']]) {
 test(`${rate} bps exact seller allocation / provider fee`,()=>{
  const x=allocation(rate);
  assert.equal(x.platformCommission,commission);
  assert.equal(x.sellerPayable,seller);
  assert.equal(x.balanced,true);
 });
 test(`${rate} bps verifies externally supplied approved commission`,()=>{
  const x=inspectVerifiedPaymentForLedger({
   expected:{financialOperationsEnabled:false,providerCheckoutAuthorized:false,tenantId:'tenant_123456789',orderId:'order_123456789',reference:'ref_123456789012',currency:'RWF',amount:'125000'},
   provider:{tenantId:'tenant_123456789',orderId:'order_123456789',reference:'ref_123456789012',currency:'RWF',amount:'125000',independentlyVerified:true,status:'successful',provider:'FLUTTERWAVE',verifiedTransactionId:'123456'},
   policy:{approved:true,tenantId:'tenant_123456789',rateBps:rate,snapshotMatches:true,sellerBearsProviderFee:true,commissionBase:'100000',approvedCommission:commission}
  });
  assert.equal(x.commission,commission);
  assert.equal(x.postingAuthorized,false);
 });
}
test('3% RWF half-up rounding stays exact',()=>{
 const x=allocation(300,'150','200','0');
 assert.equal(x.commission,'5');
});
test('invalid commission rates fail closed',()=>{
 for(const rate of [0,250,400,600,null,undefined,'300']) assert.throws(()=>allocation(rate),/SVX_VERIFIED_FEE_LEDGER_DENIED/);
});
test('provider fee cannot exceed gross and settlement must be verified',()=>{
 assert.throws(()=>allocation(300,'100000','125000','125001'));
 assert.throws(()=>exactSellerAllocation({gross:'125000',commissionBase:'100000',commissionBps:300,providerFee:'2500',settled:'125000'}));
});
test('review rejects forged approved commission',()=>{
 assert.throws(()=>inspectVerifiedPaymentForLedger({
 expected:{financialOperationsEnabled:false,providerCheckoutAuthorized:false,tenantId:'tenant_123456789',orderId:'order_123456789',reference:'ref_123456789012',currency:'RWF',amount:'125000'},
 provider:{tenantId:'tenant_123456789',orderId:'order_123456789',reference:'ref_123456789012',currency:'RWF',amount:'125000',independentlyVerified:true,status:'successful',provider:'FLUTTERWAVE',verifiedTransactionId:'123456'},
 policy:{approved:true,tenantId:'tenant_123456789',rateBps:300,snapshotMatches:true,sellerBearsProviderFee:true,commissionBase:'100000',approvedCommission:'5000'}
 }));
});
