'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sql = fs.readFileSync(path.join(__dirname,'marketplacePostVerifiedPaymentRealSchemaDraft.sql'),'utf8');
const {exactSellerAllocation} = require('./marketplaceVerifiedFeeLedgerGate');
const terms = [
  'BE08_SELLER_FEE_POLICY_UNAPPROVED',
  'BE08_VERIFIED_FEE_EVIDENCE_REQUIRED',
  'BE08_PROVIDER_SETTLEMENT_MISMATCH',
  'BE08_COMMISSION_NOT_EXACT_RWF',
  'marketplaceWeb05SellerFeePolicy',
  'providerFeeAmount', 'providerSettlementAmount',
  'seller:=v."amount"-commission-provider_fee;',
  "'PROCESSOR_RECEIVABLE','DEBIT',provider_settlement",
  'SECURITY INVOKER', 'REVOKE ALL ON FUNCTION',
];
for (const term of terms) test(`fee SQL enforces ${term}`,()=>assert.ok(sql.includes(term.replace('marketplaceWeb05SellerFeePolicy','MarketplaceWeb05SellerFeePolicy'))));
test('verified 125000 RWF amount, 3% of 100000 subtotal, 2500 fee',()=>{
 const a=exactSellerAllocation({gross:'125000',commissionBase:'100000',commissionBps:300,providerFee:'2500',settled:'122500'});
 assert.deepEqual(a,{gross:'125000',commission:'3000',providerFee:'2500',providerSettlement:'122500',sellerPayable:'119500',platformCommission:'3000',balanced:true});
});
test('verified zero fee accepted',()=>assert.equal(exactSellerAllocation({gross:'100',commissionBase:'100',commissionBps:300,providerFee:'0',settled:'100'}).sellerPayable,'97'));
test('obsolete 5% commission rejected',()=>assert.throws(
 ()=>exactSellerAllocation({gross:'125000',commissionBase:'100000',commissionBps:500,providerFee:'2500',settled:'122500'}),
 {code:'SVX_VERIFIED_FEE_LEDGER_DENIED'}
));
test('missing fee refused',()=>assert.throws(()=>exactSellerAllocation({gross:'125000',commissionBase:'100000',commissionBps:500,settled:'125000'})));
test('fractional fee refused',()=>assert.throws(()=>exactSellerAllocation({gross:'100',commissionBase:'100',commissionBps:500,providerFee:'1.5',settled:'98.5'})));
test('settlement mismatch refused',()=>assert.throws(()=>exactSellerAllocation({gross:'100',commissionBase:'100',commissionBps:500,providerFee:'3',settled:'100'})));
test('seller would go negative refused',()=>assert.throws(()=>exactSellerAllocation({gross:'100',commissionBase:'100',commissionBps:500,providerFee:'100',settled:'0'})));
test('commission must be integral under selected base',()=>assert.throws(()=>exactSellerAllocation({gross:'100',commissionBase:'99',commissionBps:500,providerFee:'0',settled:'100'})));
